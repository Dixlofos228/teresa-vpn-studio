"""Find short-clip candidates and estimate the crop of a corner webcam."""

from bisect import bisect_left, bisect_right
from collections import defaultdict
from dataclasses import dataclass
import math
from pathlib import Path
import re
from statistics import median


WORD = re.compile(r"[^\W\d_]+", re.UNICODE)
HOOK = re.compile(
    r"^(?:а что если|что если|вот почему|почему|как|смотри|посмотри|"
    r"представь|никогда|оказывается|вы знали|впервые|"
    r"what if|here(?:’|')?s why|why|how|did you know|imagine|watch|never)\b",
    re.IGNORECASE,
)
PROFANITY = re.compile(
    r"(?:"
    r"(?:до|на|ни|по|о|за|в|при|вы|про|под)?ху[йеяиюё][а-яё]*|"
    r"(?:о|за|на|от|пере|по|под|при|про|вы|с|до|у|раз)?"
    r"[её]б(?:[ауёеияыо][а-яё]*|[лн][а-яё]+|[стш][а-яё]+)?|"
    r"(?:до|на|от|пере|по|под|при|про|за|рас|с|у|вы)?п[ие]зд[а-яё]*|"
    r"бля(?:д[а-яё]*|т[а-яё]*)?|"
    r"(?:мудак|муда[кч]|мудил|залуп|говн|п[ие]д[оа]р)[а-яё]*|"
    r"сук(?:а|и|у|ой|ам|ами)|"
    r"(?:mother)?fuck(?:s|ed|er|ers|ing)?|"
    r"bullshit|shit(?:s|ty|ting|head)?|bitch(?:es|y|ing)?|"
    r"asshole(?:s)?|cunt(?:s)?|dickhead(?:s)?"
    r")",
    re.IGNORECASE,
)


@dataclass(frozen=True)
class Cue:
    start: float
    end: float
    text: str
    words: tuple[str, ...]
    coarse_words: int
    hook: float


def _finite(value, fallback):
    try:
        number = float(value)
    except (TypeError, ValueError, OverflowError):
        return fallback
    return number if math.isfinite(number) else fallback


def _normalize_cues(captions, duration):
    cues = []
    for row in captions:
        if not isinstance(row, dict) or not isinstance(row.get("text"), str):
            continue
        start = _finite(row.get("start"), None)
        end = _finite(row.get("end"), None)
        if start is None or end is None:
            continue
        start = max(0.0, start)
        end = min(duration, end)
        text = " ".join(row["text"].split())
        words = tuple(WORD.findall(text.casefold()))
        if start >= end or not words:
            continue
        hook = (
            (1.25 if HOOK.search(text) else 0.0)
            + (0.55 if text.endswith(("?", "!")) else 0.0)
            + (0.3 if re.search(r"\b\d+\b", text) else 0.0)
            + min(len(words), 12) * 0.07
        )
        cues.append(Cue(start, end, text, words, sum(bool(PROFANITY.fullmatch(w)) for w in words), hook))
    return sorted(cues, key=lambda cue: cue.start)


def _candidate_starts(cues, duration, target):
    last_start = max(0.0, duration - target)
    stride = max(1.0, target / 3)
    starts = {0.0, last_start}
    starts.update(min(last_start, n * stride) for n in range(math.ceil(last_start / stride)))
    starts.update(min(last_start, max(0.0, cue.start - 0.14)) for cue in cues)
    return sorted(starts)


def _clip_end(start, duration, target, cue_ends):
    nominal = min(start + target, duration)
    min_length = min(duration - start, target * 0.86)
    max_adjust = min(5.0, target * 0.15)
    position = bisect_left(cue_ends, nominal)
    boundaries = cue_ends[max(0, position - 1):position + 1]
    natural = [
        end for end in boundaries
        if min_length <= end - start <= 180 and abs(end - nominal) <= max_adjust
    ]
    return min(natural, key=lambda end: abs(end - nominal)) if natural else nominal


def _highlight(start, end, cues):
    if not cues:
        return None, ""
    # A complete energetic phrase makes a better cold open than a fragment.
    inside = [cue for cue in cues if cue.start >= start and cue.end <= end]
    best = max(inside or cues, key=lambda cue: cue.hook)
    first = max(start, best.start - 0.07)
    last = min(end, min(first + 3.5, max(first + 1.25, best.end + 0.1)))
    return {"start": round(first, 3), "end": round(last, 3)}, best.text


def _clip_stats(start, end, cues, profanity_threshold):
    coverage_end = start
    coverage = 0.0
    words = []
    coarse_words = 0
    for cue in cues:
        cue_start = max(start, cue.start)
        cue_end = min(end, cue.end)
        coverage += max(0.0, cue_end - max(coverage_end, cue_start))
        coverage_end = max(coverage_end, cue_end)
        # Captions clipped at a boundary still contribute speech coverage. Charge
        # the full line for lexical stats only when most of it is in the clip.
        if cue_end - cue_start >= (cue.end - cue.start) / 2:
            words.extend(cue.words)
            coarse_words += cue.coarse_words

    length = end - start
    rate = len(words) / length
    diversity = len(set(words)) / max(1, len(words))
    initial = [cue.hook for cue in cues if cue.start < start + 3]
    opening = min(1.0, max(initial, default=0.0) / 2.6)
    score = None
    if words:
        score = round(
            40 * min(1.0, coverage / length)
            + 27 * min(1.0, rate / 2.6)
            + 18 * min(1.0, diversity / 0.62)
            + 15 * opening
        )
    intro, title = _highlight(start, end, cues)
    percent = 100 * coarse_words / len(words) if words else None
    return {
        "start": round(start, 3),
        "end": round(end, 3),
        "duration": round(length, 3),
        "score": score,
        "intro": intro,
        "profanity": {
            "flagged": percent > profanity_threshold if percent is not None else None,
            "count": coarse_words,
            "total": len(words),
            "percent": round(percent, 2) if percent is not None else None,
        },
        "captionCount": len(cues),
        "title": (title[:61].rstrip() + "…") if len(title) > 64 else title,
    }


def _in_window(cues, cue_starts, running_ends, start, end):
    first = bisect_right(running_ends, start)
    last = bisect_left(cue_starts, end)
    return [cue for cue in cues[first:last] if cue.end > start]


def _ranked_segments(cues, duration, target, limit, profanity_threshold):
    cue_starts = [cue.start for cue in cues]
    cue_ends = sorted(cue.end for cue in cues)
    running_ends = []
    for cue in cues:
        running_ends.append(max(cue.end, running_ends[-1] if running_ends else 0.0))
    candidates = []
    for start in _candidate_starts(cues, duration, target):
        end = _clip_end(start, duration, target, cue_ends)
        nearby = _in_window(cues, cue_starts, running_ends, start, end)
        candidates.append(_clip_stats(start, end, nearby, profanity_threshold))
    candidates.sort(key=lambda clip: (clip["score"] or 0, clip["captionCount"], -clip["start"]), reverse=True)

    selected = []
    for clip in candidates:
        if clip["score"] is None:
            continue
        overlap = max(
            (
                max(0.0, min(clip["end"], previous["end"]) - max(clip["start"], previous["start"]))
                / min(clip["duration"], previous["duration"])
                for previous in selected
            ),
            default=0.0,
        )
        if overlap <= 0.22:
            selected.append(clip)
        if len(selected) == limit:
            break
    return selected


def _timed_segments(duration, target, limit, profanity_threshold):
    # Spread suggestions across long sources even when speech could not be read.
    length = min(duration, target)
    count = min(limit, max(1, math.floor(duration / length)))
    spacing = (duration - length) / (count - 1) if count > 1 else 0.0
    return [
        _clip_stats(start, start + length, [], profanity_threshold)
        for start in (index * spacing for index in range(count))
    ]


def _webcam_crop(faces, ratio):
    # The classifier measures a face. A surrounding 16:9 crop is an estimate
    # and remains adjustable in the editor.
    cx = median(x + w / 2 for x, y, w, h in faces)
    cy = median(y + h / 2 for x, y, w, h in faces)
    face_w = median(w for x, y, w, h in faces)
    face_h = median(h for x, y, w, h in faces)
    width = min(0.42, max(0.13, face_w * 2.5, face_h * 2.1 * 16 / 9 / ratio))
    height = min(0.46, width * ratio * 9 / 16)
    x = max(0.0, min(1.0 - width, cx - width / 2))
    y = max(0.0, min(1.0 - height, cy - height * 0.42))
    return {name: round(value, 4) for name, value in zip(("x", "y", "w", "h"), (x, y, width, height))}


def _find_webcam(path, metadata, duration):
    if metadata.get("still") or not metadata.get("has_video", True):
        return None, None
    source_w = _finite(metadata.get("width"), 0)
    source_h = _finite(metadata.get("height"), 0)
    if source_w < source_h or source_w <= 0 or source_h <= 0:
        return None, "Автопоиск веб-камеры рассчитан на горизонтальную запись."
    try:
        import cv2

        classifier = cv2.CascadeClassifier
    except (ImportError, AttributeError):
        return None, "Для автопоиска веб-камеры нужен OpenCV 4 (opencv-python-headless<5)."

    classifier_path = str(Path(cv2.data.haarcascades) / "haarcascade_frontalface_default.xml")
    detector = classifier(classifier_path)
    if detector.empty():
        return None, "Классификатор лица OpenCV недоступен."

    capture = cv2.VideoCapture(str(path))
    if not capture.isOpened():
        capture.release()
        return None, "OpenCV не смог прочитать кадры исходника."
    samples = min(13, max(5, math.ceil(duration / 0.7)))
    by_corner = defaultdict(list)
    read_count = 0
    try:
        for index in range(samples):
            at = duration * (index + 0.5) / samples
            capture.set(cv2.CAP_PROP_POS_MSEC, at * 1000)
            ok, frame = capture.read()
            if not ok:
                continue
            read_count += 1
            gray = cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY)
            height, width = gray.shape
            scale = min(1.0, 880 / width)
            if scale < 1:
                gray = cv2.resize(gray, (round(width * scale), round(height * scale)), interpolation=cv2.INTER_AREA)
            height, width = gray.shape
            detection = {"scaleFactor": 1.08, "minNeighbors": 5, "minSize": (max(18, width // 44),) * 2}
            faces = detector.detectMultiScale(gray, **detection)
            if not len(faces):
                faces = detector.detectMultiScale(cv2.equalizeHist(gray), **detection)
            current = {}
            for fx, fy, fw, fh in faces:
                x, y = float(fx) / width, float(fy) / height
                w, h = float(fw) / width, float(fh) / height
                cx, cy = x + w / 2, y + h / 2
                if not (0.02 <= w <= 0.23 and 0.04 <= h <= 0.36):
                    continue
                if 0.30 < cx < 0.70 or 0.31 < cy < 0.69:
                    continue
                corner = ("left" if cx < 0.5 else "right", "top" if cy < 0.5 else "bottom")
                if corner not in current or w > current[corner][2]:
                    current[corner] = (x, y, w, h)
            for corner, face in current.items():
                by_corner[corner].append(face)
    except cv2.error:
        return None, "OpenCV не смог закончить анализ кадров исходника."
    finally:
        capture.release()

    if read_count < 3:
        return None, "OpenCV прочитал слишком мало кадров для поиска веб-камеры."
    faces = max(by_corner.values(), key=len, default=[])
    min_support = max(3, math.ceil(read_count * 0.55))
    if len(faces) >= min_support:
        center_x = median(x + w / 2 for x, y, w, h in faces)
        center_y = median(y + h / 2 for x, y, w, h in faces)
        stable_faces = [
            (x, y, w, h)
            for x, y, w, h in faces
            if abs(x + w / 2 - center_x) <= 0.055 and abs(y + h / 2 - center_y) <= 0.079
        ]
        if len(stable_faces) >= min_support:
            return {
                "box": _webcam_crop(stable_faces, source_w / source_h),
                "confidence": round(len(stable_faces) / read_count, 2),
                "method": "persistent-corner-face",
            }, "Рамка веб-камеры приблизительная. Проверьте её в предпросмотре."
    return None, "В углах кадра не найдено устойчивое лицо для автокадрирования."


def analyze(path, metadata, captions, *, target=30, limit=5, profanity_threshold=15):
    """Return source-time suggestions using timed text and optional webcam detection.

    Passing None for captions runs local speech recognition if the input has audio.
    Passing an empty list skips transcription. A missing score or profanity ratio
    means there was insufficient speech text to calculate it.
    """
    duration = _finite(metadata.get("duration"), 0)
    if duration < 0.001:
        raise ValueError("Анализ требует видео с известной длительностью.")
    target = min(180.0, max(1.0, _finite(target, 30)))
    limit = int(min(20, max(1, _finite(limit, 5))))
    profanity_threshold = min(100.0, max(0.0, _finite(profanity_threshold, 15)))
    diagnostics = []

    if captions is None and metadata.get("has_audio", True):
        try:
            from speech import transcribe

            captions = transcribe(path)
        except (ImportError, OSError, RuntimeError, ValueError):
            diagnostics.append("Локальное распознавание речи недоступно. Можно загрузить SRT или VTT.")
    if captions is not None and not isinstance(captions, (list, tuple)):
        raise ValueError("Для анализа нужен список субтитров.")
    cues = _normalize_cues(captions or [], duration)
    clips = _ranked_segments(cues, duration, target, limit, profanity_threshold) if cues else []
    if not clips:
        clips = _timed_segments(duration, target, limit, profanity_threshold)
        diagnostics.append("Без распознанной речи отрезки предложены по времени исходника.")

    for index, clip in enumerate(clips, start=1):
        if not clip["title"]:
            clip["title"] = f"Клип {index}"
    webcam, diagnostic = _find_webcam(path, metadata, duration)
    if diagnostic:
        diagnostics.append(diagnostic)
    return {"clips": clips, "webcam": webcam, "scoring": "heuristic", "diagnostics": diagnostics}
