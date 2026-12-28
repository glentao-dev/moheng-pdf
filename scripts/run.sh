#!/usr/bin/env sh
# 墨衡 PDF · macOS / Linux 桌面启动（使用系统 Python，或 PYTHON=/path/to/python）
set -eu
HERE=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
PY="${PYTHON:-}"
if [ -z "$PY" ]; then
  if command -v python3 >/dev/null 2>&1; then PY=python3; else PY=python; fi
fi
exec "$PY" "$HERE/mohpdf.py" "$@"
