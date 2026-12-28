#!/usr/bin/env python3
"""墨衡 PDF 统一启动器（Windows / macOS / Linux）。"""
from __future__ import annotations

from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))


def main(argv=None) -> int:
    # Windows CI/管道默认可能是 cp1252/cp936；统一 UTF-8 让中文帮助与 JSON 在任何终端/重定向下稳定输出。
    for stream in (sys.stdout, sys.stderr):
        try:
            stream.reconfigure(encoding="utf-8", errors="replace")
        except Exception:
            pass
    args = list(sys.argv[1:] if argv is None else argv)
    headless = "--no-browser" in args or "--headless" in args
    args = [a for a in args if a not in ("--no-browser", "--headless")]
    if not headless and "--open-browser" not in args:
        args.append("--open-browser")
    from backend.server import main as server_main
    return server_main(args)


if __name__ == "__main__":
    raise SystemExit(main())
