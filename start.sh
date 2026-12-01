#!/usr/bin/env bash
set -eu
studio_dir="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
cd -- "$studio_dir"

if [[ "${1:-}" == --setup ]]; then
  shift
  if command -v uv >/dev/null 2>&1; then
    [[ -x .venv/bin/python ]] || uv venv --python 3.12 .venv
    uv pip install --python .venv/bin/python -r requirements-optional.txt
  else
    [[ -x .venv/bin/python ]] || python3.12 -m venv .venv
    .venv/bin/python -m pip install -r requirements-optional.txt
  fi
fi

if [[ -z "${SDVIG_PYTHON:-}" && -x "$studio_dir/runtime/python/bin/python3.12" ]]; then
  export SDVIG_PYTHON="$studio_dir/runtime/python/bin/python3.12"
fi
if [[ -z "${SDVIG_WHISPER_MODEL:-}" && -f "$studio_dir/runtime/whisper-base/model.bin" ]]; then
  export SDVIG_WHISPER_MODEL="$studio_dir/runtime/whisper-base"
fi
export PYTHONNOUSERSITE=1

if [[ -n "${SDVIG_ELECTRON:-}" ]]; then
  electron="$SDVIG_ELECTRON"
elif [[ -x "$studio_dir/runtime/electron" ]]; then
  electron="$studio_dir/runtime/electron"
else
  electron="$studio_dir/node_modules/.bin/electron"
  if [[ ! -x "$electron" ]]; then
    npm ci --no-audit --no-fund
  fi
fi
export PYTHONDONTWRITEBYTECODE=1
exec "$electron" "$studio_dir" "$@"
