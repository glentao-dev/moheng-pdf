#!/usr/bin/env sh
# 让同一 Wi-Fi/局域网内的手机、平板打开墨衡 PDF（默认端口 8787）
set -eu
HERE=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
PY="${PYTHON:-python3}"
exec "$PY" "$HERE/mohpdf.py" --lan --port "${MOHPDF_PORT:-8787}" --data-dir "${MOHPDF_DATA:-$HOME/.mohpdf-v2}" "$@"
