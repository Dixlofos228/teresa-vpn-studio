#!/usr/bin/env python3
"""Stage the tested Linux runtime from explicit, already downloaded release components."""
import argparse
import ast
import hashlib
import json
from pathlib import Path
import shutil
import sys
import tempfile


def copy_dir(source, target, exclude=()):
    def ignore(folder, names):
        ignored = {"__pycache__", ".git", "direct_url.json", "_virtualenv.py", "_virtualenv.pth"}
        ignored.update(exclude)
        return [name for name in names if name in ignored or name.endswith((".pyc", ".pyo"))]
    shutil.copytree(source, target, ignore=ignore)


def digest(path):
    h = hashlib.sha256()
    with path.open("rb") as stream:
        for block in iter(lambda: stream.read(1 << 20), b""):
            h.update(block)
    return h.hexdigest()


def relocate_sysconfig(stdlib):
    # Tools such as uv rewrite CPython's build-time prefix at installation.
    # Resolve those strings from the running interpreter after the app is moved.
    for path in stdlib.glob("_sysconfigdata*.py"):
        source = path.read_text()
        assignment = next((item for item in ast.parse(source).body if isinstance(item, ast.Assign)
                           and any(isinstance(key, ast.Name) and key.id == "build_time_vars" for key in item.targets)), None)
        if assignment is None:
            continue
        values = ast.literal_eval(assignment.value)
        prefix = values.get("prefix")
        if not isinstance(prefix, str) or len(prefix) < 2:
            continue
        marker = "@SDVIG_PYTHON_PREFIX@"
        path.write_text(source.replace(prefix, marker) + "\nimport sys as _sys\n"
                        "build_time_vars = {k: (v.replace('" + marker + "', _sys.base_prefix) "
                        "if isinstance(v, str) else v) for k, v in build_time_vars.items()}\n")


def stage(args, out):
    if not (args.electron / "electron").is_file() or not (args.electron / "LICENSES.chromium.html").is_file():
        raise ValueError("Expected an extracted Linux Electron distribution.")
    if digest(args.ytdlp) != args.ytdlp_sha256.lower():
        raise ValueError("yt-dlp SHA-256 differs from the expected release digest.")
    if not (args.python / "lib" / "python3.12" / "LICENSE.txt").is_file():
        raise ValueError("A relocatable CPython 3.12 installation is required.")
    if not (args.site_packages / "faster_whisper").is_dir() or not (args.site_packages / "cv2").is_dir():
        raise ValueError("The Python environment must include the speech and vision requirements.")
    required_model = ["config.json", "model.bin", "tokenizer.json", "vocabulary.txt"]
    if not all((args.model / name).is_file() for name in required_model):
        raise ValueError("Pass a complete converted Whisper model directory.")
    copy_dir(args.electron, out)
    shutil.copyfile(args.ytdlp, out / "yt-dlp")
    (out / "yt-dlp").chmod(0o755)
    copy_dir(args.notices, out / "licenses")
    python = out / "python"
    (python / "bin").mkdir(parents=True)
    shutil.copy2(args.python / "bin" / "python3.12", python / "bin" / "python3.12")
    # Copy shared libraries, the standard library and original licenses. A clean
    # package set replaces the build interpreter's pip and its site configuration.
    copy_dir(args.python / "lib", python / "lib", {"site-packages", "pkgconfig"})
    relocate_sysconfig(python / "lib" / "python3.12")
    if (args.python / "share" / "terminfo").is_dir():
        copy_dir(args.python / "share" / "terminfo", python / "share" / "terminfo")
    if (args.python / "licenses").is_dir():
        copy_dir(args.python / "licenses", out / "licenses" / "python-standalone")
    site = python / "lib" / "python3.12" / "site-packages"
    copy_dir(args.site_packages, site)
    model = out / "whisper-base"
    model.mkdir()
    for name in required_model:
        shutil.copyfile(args.model / name, model / name)
    manifest = {"python_build": (args.python / "BUILD").read_text().strip() if (args.python / "BUILD").is_file() else None,
                "yt_dlp_sha256": args.ytdlp_sha256.lower(), "model_sha256": digest(model / "model.bin"),
                "wheels": sorted(p.name.removesuffix(".dist-info") for p in site.glob("*.dist-info"))}
    (out / "components.json").write_text(json.dumps(manifest, indent=2) + "\n")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ["electron", "ytdlp", "python", "site-packages", "model", "notices", "output"]:
        parser.add_argument("--" + name, type=Path, required=True)
    parser.add_argument("--ytdlp-sha256", required=True)
    args = parser.parse_args()
    target = args.output.resolve()
    if target.exists():
        parser.error("Choose a new output directory for this version.")
    target.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=target.parent, prefix=".stage-") as staging:
        assembled = Path(staging) / "runtime"
        stage(args, assembled)
        assembled.rename(target)


if __name__ == "__main__":
    main()
