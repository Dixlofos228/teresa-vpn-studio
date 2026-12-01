"""Import a single public video rendition without transcoding the source."""

from contextlib import contextmanager
from dataclasses import dataclass
from pathlib import Path
import json
import math
import os
import re
import shutil
import subprocess
import sys
import tempfile
from urllib.error import HTTPError, URLError
from urllib.parse import parse_qs, urljoin, urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener


_LIMIT = 2 * 1024 ** 3
_DURATION_LIMIT = 12 * 60 * 60
_EXTENSIONS = {".mp4", ".webm", ".mov", ".m4v", ".mkv"}
_AUDIO_EXTENSIONS = {".m4a", ".webm", ".ogg", ".mp3", ".aac", ".flac", ".wav"}
_NATIVE_SPLIT_LIMIT = 1800
_PLATFORM_NAMES = {"youtube": "YouTube", "tiktok": "TikTok", "instagram": "Instagram", "twitch": "Twitch"}
_INSTAGRAM_HOSTS = {"instagram.com", "www.instagram.com", "m.instagram.com"}
_TIKTOK_HOSTS = {"tiktok.com", "www.tiktok.com", "m.tiktok.com"}
_TWITCH_HOSTS = {"twitch.tv", "www.twitch.tv", "m.twitch.tv", "go.twitch.tv"}
_YOUTUBE_HOSTS = {"youtube.com", "www.youtube.com", "m.youtube.com", "music.youtube.com"}
_BAD_URL_CHARS = re.compile(r"[\s\x00-\x1f\x7f\\]")
_VIDEO_ID = r"[a-zA-Z0-9_-]{11}"
_TOKEN = r"[a-zA-Z0-9_-]{3,120}"


class MediaImportError(RuntimeError):
    pass


@dataclass(frozen=True)
class Source:
    platform: str
    url: str
    extractors: str
    share: bool = False


@dataclass(frozen=True)
class DownloadedAsset:
    path: Path
    name: str
    platform: str
    title: str
    source_url: str
    watermark: str
    note: str
    author: str
    mode: str = "direct"

    def provenance(self):
        return {"platform": self.platform, "title": self.title, "source_url": self.source_url,
                "watermark": self.watermark, "note": self.note, "author": self.author,
                "mode": self.mode}


class _NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, request, file, code, message, headers, new_url):
        return None


def _bad_link():
    return MediaImportError(
        "Вставьте прямую ссылку на ролик TikTok, YouTube, Instagram или на клип либо запись Twitch."
    )


def validate_url(raw):
    """Normalize a recognized video URL and remove tracking and playlist parameters."""
    if not isinstance(raw, str):
        raise _bad_link()
    raw = raw.strip()
    if not raw or len(raw) > 2048 or _BAD_URL_CHARS.search(raw):
        raise _bad_link()
    try:
        parsed = urlsplit(raw)
        host = parsed.hostname
        if (parsed.scheme not in {"https", "http"} or not host or parsed.username is not None
                or parsed.password is not None or parsed.port is not None or parsed.netloc.lower() != host):
            raise _bad_link()
    except ValueError:
        raise _bad_link() from None
    path, query = parsed.path.rstrip("/"), parse_qs(parsed.query, max_num_fields=45) if parsed.query.count("&") < 45 else {}

    if host in _YOUTUBE_HOSTS or host in {"youtu.be", "www.youtu.be"}:
        watch_id = ""
        if host in {"youtu.be", "www.youtu.be"}:
            watch_id = path[1:] if path.startswith("/") else ""
        elif path == "/watch":
            watch_id = query.get("v", [""])[0]
        else:
            result = re.fullmatch(rf"/(?:shorts|embed|live)/({_VIDEO_ID})", path)
            watch_id = result[1] if result else ""
        if re.fullmatch(_VIDEO_ID, watch_id):
            return Source("youtube", "https://www.youtube.com/watch?v=" + watch_id, "youtube")

    if host in _TIKTOK_HOSTS:
        video = re.fullmatch(r"/@([A-Za-z0-9_.-]{1,36})/video/(\d{12,24})", path)
        if video:
            return Source("tiktok", f"https://www.tiktok.com/@{video[1]}/video/{video[2]}", "TikTok")
        short = re.fullmatch(rf"/t/({_TOKEN})", path)
        if short:
            return Source("tiktok", f"https://www.tiktok.com/t/{short[1]}/", r"vm\.tiktok,TikTok", True)
    if host in {"vm.tiktok.com", "vt.tiktok.com"} and re.fullmatch(rf"/{_TOKEN}", path):
        return Source("tiktok", f"https://{host}{path}/", r"vm\.tiktok,TikTok", True)

    if host in _INSTAGRAM_HOSTS:
        reel = re.fullmatch(rf"/(?:[a-zA-Z0-9_.]{{1,40}}/)?(reels?|p|tv)/({_TOKEN})", path)
        if reel and not path.startswith("/share/"):
            kind = "reel" if reel[1] == "reels" else reel[1]
            return Source("instagram", f"https://www.instagram.com/{kind}/{reel[2]}/", "Instagram")
        share = re.fullmatch(rf"/share/(?:reels?|p)/({_TOKEN})", path)
        if share:
            return Source("instagram", f"https://www.instagram.com{path}/", "Instagram", True)

    if host == "clips.twitch.tv" or host in _TWITCH_HOSTS:
        if host == "clips.twitch.tv":
            clip = query.get("clip", [""])[0] if path == "/embed" else path.rsplit("/", 1)[-1]
            if path.count("/") > 2:
                clip = ""
        else:
            match = re.fullmatch(rf"/(?:[a-zA-Z0-9_]{{1,36}}/)?clip/({_TOKEN})", path)
            clip = match[1] if match else ""
        if re.fullmatch(_TOKEN, clip):
            return Source("twitch", f"https://clips.twitch.tv/{clip}", "twitch:clips")
        if host != "clips.twitch.tv":
            vod = re.fullmatch(r"/(?:videos|[a-zA-Z0-9_]{1,36}/v(?:ideo)?)/(\d{1,18})", path)
            if vod:
                return Source("twitch", f"https://www.twitch.tv/videos/{vod[1]}", "twitch:vod")

    raise _bad_link()


def _resolve_share(source):
    opener = build_opener(_NoRedirect())
    for _ in range(5):
        if not source.share:
            return source
        request = Request(source.url, headers={
            "User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36",
            "Accept": "text/html",
        })
        try:
            with opener.open(request, timeout=10):
                if source.platform == "tiktok":
                    # Some TikTok pages expose the canonical link in HTML. The service-specific extractor
                    # handles that path without falling through to yt-dlp's generic URL extractor.
                    return source
                raise MediaImportError("Instagram не перенаправил на ролик. Скопируйте ссылку из адресной строки.")
        except HTTPError as exc:
            with exc:
                if exc.code in {301, 302, 303, 307, 308} and exc.headers.get("Location"):
                    target = urljoin(source.url, exc.headers["Location"])
                    try:
                        redirected = validate_url(target)
                    except MediaImportError:
                        raise MediaImportError("Откройте короткую ссылку и скопируйте адрес самого ролика.") from None
                    if redirected.platform != source.platform or redirected.url == source.url:
                        raise MediaImportError("Короткая ссылка ведёт на недоступный адрес.")
                    source = redirected
                    continue
            raise MediaImportError(f"{_PLATFORM_NAMES[source.platform]} не открыл короткую ссылку. Попробуйте прямую ссылку на ролик.") from None
        except (URLError, TimeoutError, OSError):
            raise MediaImportError("Не удалось открыть короткую ссылку. Проверьте соединение или вставьте прямой адрес.") from None
    raise MediaImportError("Не удалось раскрыть короткую ссылку на ролик.")


def _selector(source, role, allow_marked):
    # One rendition, with video and audio multiplexed by the provider. No plus operator or postprocessor.
    transport = '[protocol~="^(https?|m3u8_native|m3u8)$"][filesize<=?%d][filesize_approx<=?%d]' % (_LIMIT, _LIMIT)
    clean = ['[format_note!*=?watermarked][format_id!^=download]']
    if source.platform != "tiktok":
        clean = [""]
    elif allow_marked:
        clean.append("")
    camera = ['[format_id!^=portrait]', ""] if role == "webcam" else [""]
    types = ('[ext=mp4][vcodec~="^(h264|avc1)"]', '[ext=mp4]', '[ext=webm]', '[ext=mov]')
    return "/".join("b" + kind + transport + mark + framing
                    for mark in clean for framing in camera for kind in types)


def _clean_title(value, default):
    if not isinstance(value, str) or not value:
        return default
    text = re.sub(r"[\x00-\x1f\x7f/\\:*?\"<>|\u202a-\u202e\u2066-\u2069]", " ", value)
    return " ".join(text.split()).strip(" .")[:110] or default


def _watermark(source, meta):
    identifier = str(meta.get("format_id") or "").lower()
    note = str(meta.get("format_note") or "").lower()
    if "watermarked" in note or (source.platform == "tiktok" and identifier == "download"):
        return "marked_variant", "Площадка пометила этот вариант водяным знаком."
    if source.platform == "tiktok" and identifier and not identifier.startswith("download"):
        return "clean_variant", "Выбран поток воспроизведения TikTok без отметки платформенного водяного знака."
    return "source_unverified", "Загружен поток воспроизведения. Надписи, уже встроенные в изображение, сохраняются."


def _provider_error(platform, stderr, allow_marked):
    name = _PLATFORM_NAMES[platform]
    detail = stderr.lower()
    if "max-filesize" in detail or "file too large" in detail or "file size limit exceeded" in detail:
        return f"Ролик превышает лимит импорта {2} ГБ. Выберите более короткую запись."
    if "sign in" in detail or "login" in detail or "not a bot" in detail or "logged in" in detail or "403" in detail or "429" in detail:
        return f"{name} ограничил доступ к этому ролику. Откройте другой публичный ролик или добавьте сохранённый файл."
    if "requested format" in detail or "no video formats" in detail:
        if platform == "tiktok" and not allow_marked:
            return "TikTok не выдал совместимый поток без отметки водяного знака. Попробуйте прямую ссылку или загрузите исходник."
        return f"{name} не выдал совместимый видеопоток со звуком в одном файле. Попробуйте другой ролик или добавьте сохранённый файл."
    if "not available" in detail or "unavailable" in detail or "does not exist" in detail or "404" in detail or "private" in detail:
        return f"Ролик {name} недоступен по этой ссылке. Проверьте, что он открывается без входа в аккаунт."
    if "upcoming" in detail or "live stream" in detail or "match filter" in detail or "does not pass filter" in detail:
        return "Выберите сохранённую публичную запись до 12 часов."
    return f"Не удалось получить видео с {name}. Проверьте ссылку, соединение и версию yt-dlp."


def _metadata(text):
    for line in reversed(text.splitlines()):
        if not line.startswith("{"):
            continue
        try:
            value = json.loads(line)
        except json.JSONDecodeError:
            continue
        if not isinstance(value, dict):
            continue
        if value.get("_type") in {"playlist", "multi_video"}:
            entries = value.get("entries") or []
            return next((item for item in entries if isinstance(item, dict) and item.get("formats")), {})
        return value
    return {}


def _payload(folder, filename, extensions):
    files = [item for item in folder.glob(filename + ".*")
             if item.is_file() and not item.is_symlink() and item.suffix.lower() in extensions]
    return files[0] if len(files) == 1 else None


def _value(data, name, default=0):
    try:
        number = float(data.get(name) or default)
    except (TypeError, ValueError, OverflowError):
        return default
    return number if math.isfinite(number) else default


def _split_formats(source, role, metadata, allow_marked):
    """Find representable video-only and audio-only streams after a combined-file attempt."""
    formats = []
    for item in metadata.get("formats", []):
        if not isinstance(item, dict) or item.get("has_drm"):
            continue
        if item.get("protocol") not in {"http", "https", "m3u8_native", "m3u8"}:
            continue
        if not re.fullmatch(r"[A-Za-z0-9._-]{1,120}", str(item.get("format_id", ""))):
            continue
        if _value(item, "filesize", _value(item, "filesize_approx")) > _LIMIT:
            continue
        if source.platform == "tiktok" and not allow_marked:
            if str(item.get("format_id")).startswith("download") or _watermark(source, item)[0] == "marked_variant":
                continue
        formats.append(item)
    # Explicitly known audio-only items are kept separate from videos with blank codec metadata.
    videos = [item for item in formats if item.get("acodec") == "none"
              and item.get("vcodec") != "none" and "." + str(item.get("ext")) in _EXTENSIONS]
    sounds = [item for item in formats if item.get("vcodec") == "none"
              and item.get("acodec") != "none" and "." + str(item.get("ext")) in _AUDIO_EXTENSIONS]
    if not videos:
        return None, None

    def video_quality(item):
        height = _value(item, "height")
        width = _value(item, "width")
        return (
            role != "webcam" or not str(item.get("format_id")).startswith("portrait"),
            0 < min(width, height) <= 1080,
            str(item.get("vcodec") or "").startswith(("avc1", "h264")),
            item.get("protocol") in {"http", "https"},
            min(width, height), _value(item, "vbr", _value(item, "tbr")),
        )

    def sound_quality(item):
        return (
            item.get("protocol") in {"http", "https"},
            str(item.get("acodec") or "").startswith(("aac", "mp4a")),
            _value(item, "abr", _value(item, "tbr")),
        )

    return max(videos, key=video_quality), max(sounds, key=sound_quality, default=None)


def _needs_container_proxy(path):
    if path.suffix.lower() != ".mp4":
        return False
    with path.open("rb") as stream:
        header = stream.read(4096)
    return any(header[offset] == header[offset + 188] == header[offset + 376] == 0x47
               for offset in range(max(0, min(len(header) - 376, 3720))))


def _assemble_native(video, audio, folder, video_meta, timeout):
    from engine import Engine, EngineError

    engine = Engine()
    output = folder / "source-ready.mp4"
    try:
        info = engine.probe(video)
        if info["duration"] > _NATIVE_SPLIT_LIMIT:
            raise MediaImportError("Для этого формата выберите фрагмент до 30 минут.")
        engine.run("remux", video, audio or "-", output, timeout=max(40, min(timeout, 1800)))
        ready = engine.probe(output)
        if not ready["has_video"] or (audio and not ready["has_audio"]):
            raise MediaImportError("В полученном файле отсутствует дорожка.")
        return output
    except EngineError as exc:
        raise MediaImportError(f"Не удалось соединить дорожки исходника. {exc}") from exc


class MediaImporter:
    def __init__(self, command=None, timeout=900):
        supplied = command or os.environ.get("SDVIG_YTDLP")
        if supplied:
            path = shutil.which(os.path.expanduser(os.fspath(supplied)))
            self.command = [os.path.abspath(path)] if path else []
        else:
            bundled = Path(__file__).resolve().parent / "runtime" / "yt-dlp"
            sibling = Path(sys.executable).with_name("yt-dlp")
            path = next((str(exe) for exe in (bundled, sibling) if exe.is_file() and os.access(exe, os.X_OK)), None)
            path = path or shutil.which("yt-dlp")
            self.command = [os.path.abspath(path)] if path else []
        self.timeout = timeout

    def available(self):
        return bool(self.command)

    def _run(self, folder, arguments, *, limit=_LIMIT, timeout=None):
        command = [
            *self.command, "--ignore-config", "--no-plugin-dirs", "--no-cache-dir", "--no-remote-components",
            "--no-playlist", "--playlist-items", "1", "--no-progress", "--downloader", "native",
            "--fixup", "never", "--abort-on-unavailable-fragments", "--socket-timeout", "14",
            "--retries", "1", "--fragment-retries", "1", "--max-filesize", str(limit), *arguments,
        ]
        environment = os.environ.copy()
        node = environment.get("SDVIG_NODE") or shutil.which("node")
        if node:
            command[1:1] = ["--js-runtimes", "node:" + node]
            if environment.get("SDVIG_NODE"):
                environment["ELECTRON_RUN_AS_NODE"] = "1"
        prlimit = shutil.which("prlimit")
        if prlimit:
            command = [prlimit, f"--fsize={limit}:{limit}", "--", *command]
        try:
            return subprocess.run(command, cwd=folder, env=environment, stdin=subprocess.DEVNULL,
                                  capture_output=True, text=True, errors="replace",
                                  timeout=timeout or self.timeout, check=False)
        except subprocess.TimeoutExpired:
            raise MediaImportError("Площадка слишком долго отдаёт файл. Выберите клип меньшей длительности.") from None
        except OSError:
            raise MediaImportError("Не удалось запустить yt-dlp. Проверьте путь к программе.") from None

    def _get_split(self, folder, source, extractor, role, allow_marked):
        probe = self._run(folder, ["--skip-download", "--dump-single-json", *extractor], timeout=90)
        metadata = _metadata(probe.stdout)
        if probe.returncode or not metadata:
            raise MediaImportError(_provider_error(source.platform, probe.stderr, allow_marked))
        video_meta, audio_meta = _split_formats(source, role, metadata, allow_marked)
        if not video_meta:
            raise MediaImportError(_provider_error(source.platform, "requested format", allow_marked))
        if audio_meta and _value(metadata, "duration") > _NATIVE_SPLIT_LIMIT:
            raise MediaImportError("Площадка отдала раздельные дорожки. Для импорта такого источника выберите фрагмент до 30 минут.")
        info = folder / "renditions.json"
        info.write_text(json.dumps(metadata, ensure_ascii=True, allow_nan=False), encoding="ascii")

        def transfer(rendition, name, extensions, cap):
            select = 'best*[format_id="' + rendition["format_id"] + '"]'
            result = self._run(folder, ["--no-simulate", "--load-info-json", str(info), "--format", select,
                                        "--output", str(folder / (name + ".%(ext)s"))], limit=cap)
            path = _payload(folder, name, extensions)
            if result.returncode or not path or not 0 < path.stat().st_size <= cap:
                error = _provider_error(source.platform, result.stderr, allow_marked)
                raise MediaImportError(error)
            return path

        video = transfer(video_meta, "provider-video", _EXTENSIONS, _LIMIT)
        info_metadata = {**metadata, **video_meta}
        if not audio_meta:
            if _needs_container_proxy(video):
                return _assemble_native(video, None, folder, info_metadata, self.timeout), info_metadata, "native_container"
            return video, info_metadata, "direct"
        remaining = _LIMIT - video.stat().st_size
        if remaining <= 0:
            raise MediaImportError("Суммарный размер видео и звука превышает 2 ГБ.")
        audio = transfer(audio_meta, "provider-audio", _AUDIO_EXTENSIONS, remaining)
        ready = _assemble_native(video, audio, folder, info_metadata, self.timeout)
        return ready, info_metadata, "native_split"

    @contextmanager
    def download(self, url, role="main", scratch_dir=None, allow_marked=False):
        """Yield a file in a private temporary directory and clean it after native ingestion."""
        if not isinstance(role, str) or role not in {"main", "secondary", "webcam"}:
            raise MediaImportError("Выберите дорожку для ролика.")
        source = validate_url(url)
        if role == "webcam" and source.platform != "twitch":
            raise MediaImportError("Для видеозаписи веб-камеры вставьте ссылку на клип или запись Twitch.")
        if not self.available():
            raise MediaImportError("Для импорта установите yt-dlp или задайте SDVIG_YTDLP в настройках запуска.")
        if source.share:
            source = _resolve_share(source)
        if scratch_dir is not None:
            scratch_dir = Path(scratch_dir).resolve()
            scratch_dir.mkdir(parents=True, exist_ok=True, mode=0o700)

        with tempfile.TemporaryDirectory(prefix="url-source-", dir=scratch_dir) as directory:
            folder = Path(directory).resolve()
            extractor = ["--match-filter", f"!is_live & duration <=? {_DURATION_LIMIT}",
                         "--use-extractors", source.extractors, "--", source.url]
            result = self._run(folder, [
                "--no-simulate", "--format", _selector(source, role, allow_marked),
                "--output", str(folder / "payload.%(ext)s"),
                "--print", "after_move:%(.{id,title,ext,filepath,format_id,format_note,duration,webpage_url,uploader,channel,creator,fps})j",
                *extractor,
            ])
            video = _payload(folder, "payload", _EXTENSIONS)
            metadata = _metadata(result.stdout)
            mode = "direct"
            if result.returncode and ("requested format" in result.stderr.lower() or "no video formats" in result.stderr.lower()):
                video, metadata, mode = self._get_split(folder, source, extractor, role, allow_marked)
            elif result.returncode or not video:
                raise MediaImportError(_provider_error(source.platform, result.stderr, allow_marked))
            elif _needs_container_proxy(video):
                video = _assemble_native(video, None, folder, metadata, self.timeout)
                mode = "native_container"
            if not 0 < video.stat().st_size <= _LIMIT:
                raise MediaImportError("Ролик превышает 2 ГБ или не загрузился полностью.")
            name = _PLATFORM_NAMES[source.platform]
            title = _clean_title(metadata.get("title"), f"Ролик {name}")
            author = _clean_title(metadata.get("creator") or metadata.get("channel") or metadata.get("uploader"), "")
            canonical = source.url
            if metadata.get("webpage_url"):
                try:
                    reported = validate_url(metadata["webpage_url"])
                    if reported.platform == source.platform and not reported.share:
                        canonical = reported.url
                except MediaImportError:
                    pass
            watermark, note = _watermark(source, metadata)
            if watermark == "marked_variant" and not allow_marked:
                raise MediaImportError("Площадка выдала вариант с водяным знаком. Попробуйте другой ролик или добавьте исходник.")
            if mode == "native_split":
                note += " Видео и звук соединены в редакторе."
            elif mode == "native_container":
                note += " Совместимый MP4 подготовлен в редакторе."
            yield DownloadedAsset(video, title + video.suffix.lower(), source.platform, title,
                                  canonical, watermark, note, author, mode)
