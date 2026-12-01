"""Local media metadata and lossless track assembly for the standalone editor."""

import json
import os
from pathlib import Path
import re
import shutil
import struct
import subprocess
import xml.etree.ElementTree as ET

ROOT = Path(__file__).resolve().parent


class EngineError(RuntimeError):
    pass


def image_size(path):
    with path.open("rb") as stream:
        h = stream.read(30)
        if h.startswith(b"\x89PNG\r\n\x1a\n"):
            return struct.unpack(">II", h[16:24])
        if h[:6] in (b"GIF87a", b"GIF89a"):
            return struct.unpack("<HH", h[6:10])
        if h[:4] == b"RIFF" and h[8:12] == b"WEBP":
            if h[12:16] == b"VP8X":
                return tuple(int.from_bytes(h[i:i+3], "little")+1 for i in (24, 27))
            if h[12:16] == b"VP8L":
                dimensions = int.from_bytes(h[21:25], "little")
                return (dimensions & 16383) + 1, ((dimensions >> 14) & 16383) + 1
            if h[12:16] == b"VP8 ":
                return tuple(x & 16383 for x in struct.unpack("<HH", h[26:30]))
        if h[:2] == b"\xff\xd8":
            stream.seek(2)
            while stream.read(1) == b"\xff":
                marker = stream.read(1)
                while marker == b"\xff":
                    marker = stream.read(1)
                if not marker or marker in (b"\xda", b"\xd9"):
                    break
                length = int.from_bytes(stream.read(2), "big")
                if length < 2:
                    break
                if 0xC0 <= marker[0] <= 0xCF and marker[0] not in (0xC4, 0xC8, 0xCC):
                    height, width = struct.unpack(">HH", stream.read(5)[1:])
                    return width, height
                stream.seek(length-2, 1)
    if path.suffix.lower() == ".svg":
        root = ET.parse(path).getroot()
        def px(name):
            val = re.fullmatch(r"\s*(\d+(?:\.\d+)?)(?:px)?\s*", root.get(name, ""))
            return float(val[1]) if val else 0
        width, height = px("width"), px("height")
        box = re.split(r"[\s,]+", root.get("viewBox", "").strip())
        if len(box) == 4:
            width, height = width or float(box[2]), height or float(box[3])
        return round(width or 300), round(height or 150)
    raise EngineError("Не удалось определить размер изображения.")


class Engine:
    def available(self):
        return bool(os.environ.get("SDVIG_NODE") or shutil.which("node"))

    def run(self, *args, timeout=45):
        node = os.environ.get("SDVIG_NODE") or shutil.which("node")
        if not node:
            raise EngineError("Не удалось запустить встроенный медиамодуль.")
        try:
            result = subprocess.run([node, str(ROOT / "media-tools.mjs"), *map(str, args)],
                                    capture_output=True, text=True, errors="replace", timeout=timeout,
                                    env={**os.environ, "ELECTRON_RUN_AS_NODE": "1"})
        except (OSError, subprocess.TimeoutExpired) as exc:
            raise EngineError("Не удалось обработать исходный файл.") from exc
        if result.returncode:
            raise EngineError(result.stderr.strip()[-450:] or "Исходный файл не читается.")
        return result.stdout

    def probe(self, file_path):
        path = Path(file_path)
        if path.suffix.lower() in (".gif", ".png", ".jpg", ".jpeg", ".webp", ".svg"):
            try:
                width, height = image_size(path)
            except (ValueError, struct.error, ET.ParseError) as exc:
                raise EngineError("Размер изображения не определён.") from exc
            if not (0 < width <= 100000 and 0 < height <= 100000):
                raise EngineError("Размер изображения не поддерживается.")
            return dict(width=width, height=height, still=True, duration=0, has_video=True, has_audio=False)
        return json.loads(self.run("probe", path))
