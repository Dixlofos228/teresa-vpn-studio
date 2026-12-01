#!/usr/bin/env python3
"""Private project library and dispatch for the desktop IPC bridge."""

import json
import logging
import math
from pathlib import Path
import re
import shutil
from threading import Lock
from time import time
from uuid import uuid4
import xml.etree.ElementTree as ET

from analysis_tools import analyze
from engine import Engine
from publish import Publisher
import speech

ROOT = Path(__file__).resolve().parent
STATIC = ROOT / "static"
IDENT = re.compile(r"[a-f0-9]{32}\Z")
VIDEO = {".mp4", ".mov", ".m4v", ".webm", ".mkv"}
AUDIO = {".mp3", ".wav", ".flac", ".ogg", ".m4a", ".aac"}
IMAGES = {".png", ".jpg", ".jpeg", ".webp", ".gif", ".svg"}
MAX_FILE = 1024 ** 3 * 2
MIME = {".svg": "image/svg+xml", ".m4v": "video/mp4", ".mkv": "video/x-matroska",
        ".webm": "video/webm", ".js": "text/javascript; charset=utf-8",
        ".md": "text/plain; charset=utf-8", ".mjs": "text/javascript; charset=utf-8", ".sdvig": "application/json", ".ecproj": "application/octet-stream"}


class RequestError(ValueError):
    pass


def finite(value, *, low, high, name, default=None):
    if value is None:
        return default
    if isinstance(value, bool):
        raise RequestError(f"Проверьте параметр «{name}».")
    try:
        number = float(value)
    except (ValueError, TypeError, OverflowError) as exc:
        raise RequestError(f"Проверьте параметр «{name}».") from exc
    if not math.isfinite(number) or not low <= number <= high:
        raise RequestError(f"Параметр «{name}» должен быть от {low} до {high}.")
    return number


def read_store(path):
    with path.open(encoding="utf-8") as stream:
        return json.load(stream)


def write_store(path, value):
    temporary = path.with_suffix(".tmp")
    with temporary.open("w", encoding="utf-8") as stream:
        json.dump(value, stream, ensure_ascii=False)
    temporary.replace(path)


def unsigned_svg(path):
    if path.stat().st_size > 3 * 1024 ** 2:
        raise RequestError("SVG должен быть меньше 3 МБ.")
    data = path.read_text(encoding="utf-8-sig")
    if "<!doctype" in data.lower() or "<!entity" in data.lower():
        raise RequestError("SVG содержит внешние объявления.")
    try:
        root = ET.fromstring(data)
    except ET.ParseError as exc:
        raise RequestError("Не удалось прочитать SVG.") from exc
    if root.tag.rsplit("}", 1)[-1] != "svg":
        raise RequestError("Файл должен содержать SVG.")
    for node in root.iter():
        tag = node.tag.rsplit("}", 1)[-1].lower()
        if tag in {"script", "foreignobject", "iframe", "object", "embed"}:
            raise RequestError("SVG должен содержать только графику.")
        tokens = [node.text or ""] if tag == "style" else []
        for name, value in node.attrib.items():
            local = name.rsplit("}", 1)[-1].lower()
            if local.startswith("on") or (local in {"href", "src"} and not value.startswith("#")):
                raise RequestError("SVG содержит внешний ресурс или сценарий.")
            tokens.append(value)
        for token in tokens:
            if re.search(r"@import|url\(\s*['\"]?[^#\s]", token, re.IGNORECASE):
                raise RequestError("SVG содержит внешний ресурс.")


class Studio:
    def __init__(self, data, port):
        self.data = data
        data.mkdir(parents=True, exist_ok=True, mode=0o700)
        self.uploads = data / "uploads"
        self.exports = data / "exports"
        self.uploads.mkdir(exist_ok=True)
        self.exports.mkdir(exist_ok=True)
        self.lock = Lock()
        self.engine = Engine()
        self.publisher = Publisher(data, base_url=f"http://127.0.0.1:{port}")
        for result in self.exports.glob("*/result.json"):
            try:
                previous = read_store(result)
                if previous.get("state") in {"queued", "running"}:
                    previous.update(state="failed", message="Экспорт прерван при остановке студии.")
                    write_store(result, previous)
            except (OSError, ValueError):
                logging.warning("Запись экспорта недоступна")

    def upload_info(self, asset_id):
        if not isinstance(asset_id, str) or not IDENT.fullmatch(asset_id):
            raise RequestError("Некорректный идентификатор файла.")
        try:
            record = read_store(self.uploads / asset_id / "meta.json")
        except FileNotFoundError as exc:
            for banner in read_store(STATIC / "media" / "banners" / "index.json"):
                if banner["id"] == asset_id:
                    return STATIC / banner["url"].lstrip("/"), banner
            raise RequestError("Файл проекта отсутствует в локальной студии.") from exc
        local_path = self.uploads / asset_id / ("source" + record["extension"])
        return local_path, record

    def cached_video(self, url, allow_marked):
        if not isinstance(url, str) or not url:
            return None
        for meta in sorted(self.uploads.glob("*/meta.json"), key=lambda path: path.stat().st_mtime, reverse=True):
            try:
                path, asset = self.upload_info(meta.parent.name)
                source = asset.get("source") or {}
                if (asset.get("kind") == "video" and source.get("source_url") == url
                        and (allow_marked or source.get("watermark") == "clean_variant") and path.is_file()):
                    return asset
            except (OSError, ValueError, KeyError):
                continue
        return None

    def ingest(self, stream, name, size):
        if not 0 < size <= MAX_FILE:
            raise RequestError("Допустимый размер файла — до 2 ГБ.")
        name = Path(name.replace("\\", "/")).name[:180]
        extension = Path(name).suffix.lower()
        if extension not in VIDEO | IMAGES | AUDIO:
            raise RequestError("Формат файла не поддерживается.")
        asset_id = uuid4().hex
        folder = self.uploads / asset_id
        folder.mkdir()
        source = folder / ("source" + extension)
        try:
            remaining = size
            with source.open("xb") as sink:
                while remaining:
                    part = stream.read(min(remaining, 1024 * 1024))
                    if not part:
                        raise RequestError("Загрузка прервана.")
                    sink.write(part)
                    remaining -= len(part)
            if extension == ".svg":
                unsigned_svg(source)
            metadata = self.engine.probe(source)
            result = {**metadata, "id": asset_id, "name": name, "extension": extension,
                      "bytes": size, "kind": "image" if extension in IMAGES else "audio" if extension in AUDIO else "video",
                      "url": f"/media/upload/{asset_id}"}
            write_store(folder / "meta.json", result)
        except Exception:
            shutil.rmtree(folder)
            raise
        return result

    def render_job(self, body):
        settings = body.get("settings", {})
        if not isinstance(settings, dict):
            raise RequestError("Некорректные настройки проекта.")
        media = body.get("media", {})
        if not isinstance(media, dict):
            raise RequestError("Некорректный список медиа.")
        paths = {}
        assets = {}
        for role in ("main", "secondary", "banner", "audio", "webcam"):
            if media.get(role):
                paths[role], asset = self.upload_info(media[role])
                assets[role] = asset
                if (role == "audio") != (asset["kind"] == "audio"):
                    raise RequestError("Файл не подходит для выбранной дорожки.")
        if "main" not in paths and body.get("demo"):
            paths["main"] = STATIC / "media" / "ridge.png"
        if "main" not in paths:
            raise RequestError("Добавьте основной ролик или изображение.")
        if settings.get("layout") not in (None, "full") and settings.get("secondary_enabled"):
            if settings.get("secondary_kind") == "clip" and "secondary" not in paths:
                raise RequestError("Загрузите второй клип или выберите анимацию.")
        if settings.get("banner_enabled") and "banner" not in paths:
            raise RequestError("Загрузите баннер или выключите его слой.")
        settings["duration"] = finite(settings.get("duration"), low=0.2, high=180,
                                      name="Длительность", default=14.0)
        settings["start"] = finite(settings.get("start"), low=0, high=43200,
                                   name="Начало", default=0.0)
        captions = settings.get("captions") or []
        if not isinstance(captions, list) or len(captions) > 500:
            raise RequestError("В проекте может быть до 500 реплик.")
        normalized = []
        for row in captions:
            if not isinstance(row, dict):
                raise RequestError("Проверьте формат субтитров.")
            first = finite(row.get("start"), low=0, high=43200, name="Начало реплики", default=0)
            last = finite(row.get("end"), low=0, high=43200, name="Конец реплики", default=0)
            text = str(row.get("text", "")).strip()
            if last > first:
                cue = {"start": first, "end": last, "text": text[:400]}
                times = row.get("word_times")
                if isinstance(times, list) and len(times) == len(cue["text"].split()) and times:
                    previous = 0.0
                    for pair in times:
                        if (not isinstance(pair, list) or len(pair) != 2
                                or any(type(t) not in (int, float) for t in pair)
                                or not (0 <= pair[0] < pair[1] <= 1 and pair[0] >= previous - .00001)):
                            break
                        previous = pair[1]
                    else:
                        cue["word_times"] = times
                normalized.append(cue)
        settings["captions"] = normalized
        job_id = uuid4().hex
        folder = self.exports / job_id
        folder.mkdir()
        path = folder / "result.json"
        name = str(body.get("name", "Ролик")).strip()[:100] or "Ролик"
        fps = int(finite(settings.get("fps"), low=15, high=60, name="Частота", default=30))
        width = 720 if str(settings.get("quality")) == "720" else 1080
        creator = str(body.get("creator") or "").strip()[:65]
        profane = body.get("profane") if isinstance(body.get("profane"), bool) else None
        document = {"schema": 3, "name": name, "creator": creator, "profane": profane, "media": assets,
                    "settings": settings, "demo": bool(body.get("demo"))}
        write_store(folder / "short.sdvig", document)
        only = bool(body.get("project_only"))
        job = {"id": job_id, "state": "done" if only else "queued", "message": "Готово" if only else "В очереди",
               "created": time(), "name": name, "format": "sdvig" if only else "mp4", "schema": 3,
               "creator": creator, "profane": profane, "has_banner": bool(settings.get("banner_enabled") and assets.get("banner")),
               "width": width, "height": width*16//9,
               "fps": fps, "duration": settings["duration"], "preview": False}
        write_store(path, job)
        return job

    def update_export(self, job_id, values):
        if not isinstance(job_id, str) or not IDENT.fullmatch(job_id):
            raise RequestError("Некорректный номер экспорта.")
        with self.lock:
            job = self.export(job_id)
            if job["state"] in ("done", "failed"):
                return job
            for key in ("state", "message", "progress", "preview", "duration"):
                if key in values:
                    job[key] = values[key]
            write_store(self.exports / job_id / "result.json", job)
            return job

    def export(self, asset_id):
        if not IDENT.fullmatch(asset_id):
            raise FileNotFoundError
        return read_store(self.exports / asset_id / "result.json")

    def all_exports(self):
        result = []
        for path in self.exports.glob("*/result.json"):
            try:
                result.append(read_store(path))
            except (ValueError, OSError):
                logging.warning("Запись экспорта недоступна")
        return sorted(result, key=lambda item: item["created"], reverse=True)[:100]


class StudioRoutes:
    """Local operations. The bridge supplies response, file and JSON primitives."""

    def video_path(self, file_id):
        try:
            ready = self.studio.export(file_id)
        except (FileNotFoundError, TypeError):
            return None
        path = self.studio.exports / file_id / "short.mp4"
        return path if ready["state"] == "done" and path.is_file() else None

    def dispatch_local(self, path, query):
        studio = self.studio
        if self.command in {"GET", "HEAD"}:
            if path == "/api/capabilities":
                from media_import import MediaImporter
                return self.send_json({"engine": studio.engine.available(), "speech": speech.available(),
                                       "import": MediaImporter().available()})
            if path == "/api/exports":
                return self.send_json({"exports": studio.all_exports()})
            if path.startswith("/api/exports/"):
                return self.send_json(studio.export(path.removeprefix("/api/exports/")))
            if path.startswith("/api/publish/") and studio.publisher.handle_get(self, path, query):
                return
            if path.startswith("/media/upload/"):
                source, _ = studio.upload_info(path.removeprefix("/media/upload/"))
                return self.send_file(source)
            if path.startswith("/media/export/"):
                parts = path.split("/")
                if len(parts) != 5 or parts[4] not in {"short.sdvig", "short.ecproj", "short.mp4", "preview.png"}:
                    raise FileNotFoundError
                result = studio.export(parts[3])
                if result["state"] != "done":
                    raise FileNotFoundError
                target = studio.exports / parts[3] / parts[4]
                return self.send_file(target, parts[4] if "download" in query else None)
            if path == "/":
                return self.send_file(STATIC / "index.html")
            if path in {"/docs/platforms.md", "/docs/references.md", "/docs/physics-references.md",
                        "/docs/links.md", "/docs/design.md", "/docs/games.md", "/docs/android.md",
                        "/docs/linux-build.md", "/docs/reference-collection.md", "/docs/reference-videos.md", "/docs/photo-inserts.md", "/README.md"}:
                return self.send_file(ROOT / path.lstrip("/"))
            candidate = (STATIC / path.lstrip("/")).resolve()
            if candidate.is_relative_to(STATIC) and candidate.is_file():
                return self.send_file(candidate)
            raise FileNotFoundError

        body = self.json_body()
        if path == "/api/import-url":
            from media_import import MediaImporter, MediaImportError
            try:
                role = body.get("role", "main")
                if role == "secondary" and body.get("reuse") is True:
                    cached = studio.cached_video(body.get("url"), body.get("allow_marked") is True)
                    if cached:
                        return self.send_json({**cached, "cache_hit": True})
                with MediaImporter().download(body.get("url"), role=role, scratch_dir=studio.data,
                                              allow_marked=body.get("allow_marked") is True) as downloaded:
                    with downloaded.path.open("rb") as content:
                        asset = studio.ingest(content, downloaded.name, downloaded.path.stat().st_size)
                    asset["source"] = downloaded.provenance()
                    write_store(studio.uploads / asset["id"] / "meta.json", asset)
                    return self.send_json(asset, 201)
            except MediaImportError as exc:
                raise RequestError(str(exc)) from exc
        if path == "/api/exports":
            return self.send_json(studio.render_job(body), 202)
        if path.startswith("/api/publish/") and studio.publisher.handle_post(self, path, body):
            return
        if path in {"/api/transcribe", "/api/analyze"}:
            source, metadata = studio.upload_info(body.get("id"))
            if metadata["kind"] != "video":
                raise RequestError("Выберите видео для анализа.")
            language = body.get("language")
            if language not in (None, "ru", "en", "es", "uk", "de", "fr"):
                raise RequestError("Выберите язык для распознавания.")
            max_time = max(float(metadata.get("duration") or 0), 0.1)
            if path == "/api/transcribe":
                if not metadata.get("has_audio"):
                    raise RequestError("В файле нет звуковой дорожки.")
                start = finite(body.get("start"), low=0, high=max_time, name="Начало", default=0)
                duration = finite(body.get("duration"), low=0.09, high=180, name="Длительность", default=30)
                return self.send_json({"captions": speech.transcribe(source, language, start, duration)})
            target = finite(body.get("target"), low=1, high=180, name="Длина отрывка", default=30)
            captions = body.get("captions") or []
            if not isinstance(captions, list) or len(captions) > 20000:
                raise RequestError("Проверьте формат реплик для анализа.")
            recognition = None
            detect_only = body.get("detect_only") is True
            if not captions and not detect_only and metadata.get("has_audio") and speech.available():
                try:
                    captions = speech.transcribe(source, language)
                except Exception:
                    logging.warning("Speech recognition unavailable for clip analysis")
                    recognition = "Распознавание речи недоступно для этого файла."
            result = analyze(source, metadata, captions, target=target,
                             profanity_threshold=finite(body.get("profanity_threshold"), low=0,
                                                        high=100, name="Порог", default=15))
            return self.send_json(dict(result, captions=captions, recognition=recognition))
        raise FileNotFoundError
