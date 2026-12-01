"""Optional local speech recognition with caption timing relative to the selected clip."""

import os
from threading import Lock

_models = {}
_lock = Lock()


def available():
    try:
        from faster_whisper import WhisperModel
    except ImportError:
        return False
    return WhisperModel is not None


def _word_cue(chunk, start, duration):
    end_limit = duration if duration is not None else float("inf")
    words = []
    for item in chunk:
        word = item.word.strip()
        if not word:
            continue
        # Whisper can return a closing quote or a suffix in a separate interval
        # without a leading space. It belongs to the same on-screen word.
        if words and not item.word[0].isspace():
            words[-1]["text"] += word
            words[-1]["end"] = round(min(end_limit, item.end - start), 3)
        else:
            words.append({"text": word, "start": round(max(0, item.start - start), 3),
                          "end": round(min(end_limit, item.end - start), 3)})
    first = max(0, chunk[0].start - start)
    last = min(end_limit, max(first + 0.03, chunk[-1].end - start))
    text = "".join(item.word for item in chunk).strip()
    if text and last > first:
        return {"start": round(first, 3), "end": round(last, 3), "text": text, "words": words}


def transcribe(path, language=None, start=0, duration=None):
    try:
        from faster_whisper import WhisperModel
    except ImportError as exc:
        raise RuntimeError("Для распознавания установите faster-whisper (см. README).") from exc

    name = os.environ.get("SDVIG_WHISPER_MODEL", "base")
    with _lock:
        if name not in _models:
            _models[name] = WhisperModel(name, device="cpu", compute_type="int8")
        model = _models[name]
        interval = [start, start + duration] if duration is not None else ([start] if start else "0")
        segments, _ = model.transcribe(str(path), language=language, beam_size=4,
                                       word_timestamps=True, clip_timestamps=interval)
        items = []
        for segment in segments:
            words = segment.words or []
            chunk = []
            for word in words:
                if word.end <= start or (
                    duration is not None and word.start >= start + duration
                ):
                    continue
                chunk.append(word)
                text = "".join(item.word for item in chunk).strip()
                if len(text) >= 29 or text.endswith((".", "!", "?")) or word is words[-1]:
                    cue = _word_cue(chunk, start, duration)
                    if cue:
                        items.append(cue)
                    chunk = []
            if chunk:
                cue = _word_cue(chunk, start, duration)
                if cue:
                    items.append(cue)
            if not words and segment.text.strip():
                first = max(0, segment.start - start)
                last = segment.end - start
                if duration is not None:
                    last = min(duration, last)
                if last > first:
                    items.append({"start": round(first, 3), "end": round(last, 3),
                                  "text": segment.text.strip()})
    return items
