"""Mobile acquisition uses yt-dlp in-process and Android's MP4 container muxer."""
import json
from pathlib import Path
from yt_dlp import YoutubeDL
from yt_dlp.utils import DownloadError, ExtractorError
from media_import import (validate_url, _resolve_share, _selector, _split_formats, _watermark,
                          _provider_error, _clean_title, _needs_container_proxy, _LIMIT, _DURATION_LIMIT)


def acquire(raw, role, allow_marked, private_dir):
    from studio.sdvig.mobile import AndroidMedia
    source = validate_url(raw)
    if role not in ('main', 'secondary', 'webcam') or role == 'webcam' and source.platform != 'twitch':
        raise ValueError('На дорожку камеры можно добавить клип или запись Twitch.')
    if source.share:
        source = _resolve_share(source)
    directory = Path(private_dir)
    options = {
        'quiet': True, 'no_warnings': True, 'cachedir': False, 'noplaylist': True,
        'socket_timeout': 18, 'retries': 2, 'fragment_retries': 2, 'max_filesize': _LIMIT,
        'fixup': 'never', 'hls_prefer_native': True, 'allowed_extractors': source.extractors.split(','),
        'outtmpl': str(directory / 'clip.%(ext)s'),
        'match_filter': lambda info, *, incomplete=False: 'Выберите сохранённый ролик.' if
            info.get('is_live') or (info.get('duration') or 0) > _DURATION_LIMIT else None,
    }
    try:
        # Explicit format selection on the transfer pass permits split-only sources.
        with YoutubeDL({**options, 'ignore_no_formats_error': True, 'format': 'b/bv/ba'}) as probe:
            info = probe.extract_info(source.url, download=False)
            if info and info.get('entries'):
                info = next((i for i in info['entries'] if i and i.get('formats')), None)
        if not info or not info.get('formats') or info.get('is_live') or (info.get('duration') or 0) > _DURATION_LIMIT:
            raise ValueError('Площадка не предложила сохранённую видеозапись.')
        def transfer(fmt, stem):
            out = directory / (stem + '.%(ext)s')
            with YoutubeDL({**options, 'format': fmt, 'outtmpl': str(out)}) as ydl:
                item = ydl.process_ie_result(dict(info), download=True)
            choices = [f for f in directory.glob(stem + '.*') if f.suffix in
                       {'.mp4', '.m4a', '.mov', '.mkv', '.m4v', '.webm', '.ogg', '.aac'}]
            if len(choices) != 1 or not 0 < choices[0].stat().st_size <= _LIMIT:
                raise ValueError('Площадка не передала файл полностью или он превышает 2 ГБ.')
            return choices[0], item
        try:
            path, rendition = transfer(_selector(source, role, allow_marked), 'combined')
            audio = None
        except (DownloadError, ExtractorError) as exc:
            if 'requested format' not in str(exc).lower():
                raise
            video, sound = _split_formats(source, role, info, allow_marked)
            if not video:
                raise
            path, rendition = transfer(video['format_id'], 'video')
            audio = transfer(sound['format_id'], 'audio')[0] if sound else None
        if audio or _needs_container_proxy(path):
            if path.stat().st_size + (audio.stat().st_size if audio else 0) > _LIMIT:
                raise ValueError('Выберите видеозапись меньше 2 ГБ.')
            output = directory / 'joined.mp4'
            AndroidMedia.mux(str(path), str(audio) if audio else '', str(output))
            path = output
        marking, note = _watermark(source, rendition)
        if marking == 'marked_variant' and not allow_marked:
            raise ValueError('TikTok предложил только копию с меткой.')
        title = _clean_title(info.get('title'), 'Ролик')
        return json.dumps({'file': str(path), 'name': title + path.suffix, 'source': {
            'platform': source.platform, 'source_url': source.url, 'title': title, 'note': note,
            'watermark': marking, 'author': _clean_title(info.get('uploader') or info.get('channel'), '')
        }}, ensure_ascii=False)
    except (DownloadError, ExtractorError) as exc:
        raise ValueError(_provider_error(source.platform, str(exc), allow_marked)) from None
