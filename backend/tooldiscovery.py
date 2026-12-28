"""墨衡 PDF 6.0 · 本地外部工具统一发现层。

把 Ghostscript、Tesseract、LibreOffice、LibreDWG、OCRmyPDF 等可选外部程序
的查找集中到一处：环境变量优先，其次随包 ``vendor/tools``，最后才是系统 PATH。
业务模块不再各自硬编码开发机路径。
"""
from __future__ import annotations

from pathlib import Path
import os
import re
import shutil
import subprocess
from typing import Any


_NO_WINDOW = {"creationflags": getattr(subprocess, "CREATE_NO_WINDOW", 0)} if os.name == "nt" else {}


def _clean(value: str | os.PathLike | None) -> str:
    return str(value or "").strip().strip('"')


def _existing(path: str | os.PathLike | None) -> Path | None:
    p = Path(_clean(path)).expanduser()
    return p.resolve() if _clean(path) and p.is_file() else None


def _bundle_roots() -> list[Path]:
    roots: list[Path] = []
    override = _clean(os.environ.get("MOHPDF_TOOLS_DIR"))
    if override:
        roots.append(Path(override))
    here = Path(__file__).resolve()
    # app/backend/tooldiscovery.py → app/vendor/tools；源码开发布局：v5/vendor/tools
    roots += [here.parents[1] / "vendor" / "tools", here.parents[2] / "vendor" / "tools", Path.cwd() / "vendor" / "tools"]
    home = _clean(os.environ.get("MOHPDF_HOME") or os.environ.get("MOHPDF_APP_DIR"))
    if home:
        roots.append(Path(home) / "vendor" / "tools")
    seen: set[str] = set()
    out: list[Path] = []
    for root in roots:
        key = str(root).lower()
        if key not in seen:
            seen.add(key)
            out.append(root)
    return out


def _first_file(candidates: list[Path | str | None]) -> Path | None:
    for cand in candidates:
        p = _existing(cand)
        if p is not None:
            return p
    return None


def _version_line(exe: str | Path, args: list[str], timeout: int = 8) -> str:
    try:
        proc = subprocess.run([str(exe), *args], capture_output=True, timeout=timeout, **_NO_WINDOW)
        text = (proc.stdout + proc.stderr).decode("utf-8", "replace").strip()
        return text.splitlines()[0].strip() if text else ""
    except Exception:
        return ""


def ghostscript() -> dict[str, Any]:
    env = _clean(os.environ.get("MOHPDF_GS"))
    names = ["gswin64c.exe", "gswin32c.exe", "gs.exe", "gswin64c", "gswin32c", "gs"]
    cands: list[Path | str | None] = [env]
    if env:
        parent = Path(env).expanduser().parent
        cands += [parent / n for n in names]
    for root in _bundle_roots():
        cands += [root / "gs" / "bin" / n for n in names]
        cands += [root / "gs" / n for n in names]
        cands += [root / n for n in names]
    cands += [shutil.which(n) for n in names]
    path = _first_file(cands)
    if path is None:
        return {"available": False, "id": "ghostscript", "path": "", "version": "", "source": ""}
    source = "env:MOHPDF_GS" if env and Path(env).expanduser().resolve() == path else "bundled" if any(
        str(path).lower().startswith(str((r / "gs").resolve()).lower()) for r in _bundle_roots() if r.exists()
    ) else "path"
    return {"available": True, "id": "ghostscript", "path": str(path), "version": _version_line(path, ["--version"]), "source": source}


def _tessdata_dir(exe: Path, explicit: str = "") -> Path | None:
    cands = [Path(explicit).expanduser()] if _clean(explicit) else []
    cands += [exe.parent / "tessdata", exe.parent.parent / "tessdata", exe.parent / "share" / "tessdata"]
    for root in _bundle_roots():
        cands += [root / "tesseract" / "tessdata", root / "tessdata"]
    for cand in cands:
        if cand.is_dir() and (cand / "eng.traineddata").is_file():
            return cand.resolve()
    return None


def tesseract() -> dict[str, Any]:
    env = _clean(os.environ.get("MOHPDF_TESSERACT"))
    names = ["tesseract.exe", "tesseract"]
    cands: list[Path | str | None] = [env]
    if env:
        parent = Path(env).expanduser().parent
        cands += [parent / n for n in names]
    for root in _bundle_roots():
        cands += [root / "tesseract" / n for n in names]
        cands += [root / n for n in names]
    cands += [shutil.which(n) for n in names]
    exe = _first_file(cands)
    if exe is None:
        return {"available": False, "id": "tesseract", "path": "", "tessdata": "", "version": "", "languages": [], "source": ""}
    tessdata = _tessdata_dir(exe, _clean(os.environ.get("MOHPDF_TESSDATA")))
    languages: list[str] = []
    if tessdata is not None:
        languages = sorted(p.stem for p in tessdata.glob("*.traineddata"))
    source = "env:MOHPDF_TESSERACT" if env and Path(env).expanduser().resolve() == exe else "path" if shutil.which(exe.name) and Path(shutil.which(exe.name)).resolve() == exe else "bundled"
    raw_version = _version_line(exe, ["--version"])
    m = re.search(r"tesseract\s+(v?[0-9][^\s]*)", raw_version, re.I)
    version = m.group(1) if m else raw_version
    return {
        "available": tessdata is not None and "eng" in languages,
        "id": "tesseract", "path": str(exe), "tessdata": str(tessdata or ""),
        "version": version, "languages": languages, "source": source,
    }


def office() -> dict[str, Any]:
    env = _clean(os.environ.get("MOHPDF_SOFFICE"))
    cands: list[Path | str | None] = [env, shutil.which("soffice.com"), shutil.which("soffice")]
    for root in _bundle_roots():
        cands += [root / "libreoffice" / "program" / "soffice.com", root / "libreoffice" / "program" / "soffice.exe", root / "libreoffice" / "program" / "soffice"]
    exe = _first_file(cands)
    return {"available": exe is not None, "id": "libreoffice", "path": str(exe or ""), "version": _version_line(exe, ["--version"]) if exe else ""}


def dwg2dxf() -> dict[str, Any]:
    env = _clean(os.environ.get("MOHPDF_DWG2DXF"))
    cands: list[Path | str | None] = [env, shutil.which("dwg2dxf"), shutil.which("dwg2dxf.exe")]
    here = Path(__file__).resolve()
    libredwg_roots = [here.parents[1] / "vendor" / "libredwg", here.parents[2] / "vendor" / "libredwg"]
    for root in libredwg_roots + _bundle_roots():
        cands += [root / "dwg2dxf.exe", root / "libredwg" / "dwg2dxf.exe", root / "libredwg" / "dwg2dxf"]
    exe = _first_file(cands)
    return {"available": exe is not None, "id": "libredwg", "path": str(exe or ""), "version": ""}


def _libredwg_tool(exe_name: str, env_name: str) -> dict[str, Any]:
    env = _clean(os.environ.get(env_name))
    cands: list[Path | str | None] = [env, shutil.which(exe_name), shutil.which(exe_name + ".exe")]
    here = Path(__file__).resolve()
    for root in [here.parents[1] / "vendor" / "libredwg-write", here.parents[2] / "vendor" / "libredwg-write",
                 here.parents[1] / "vendor" / "libredwg", here.parents[2] / "vendor" / "libredwg"]:
        if root.is_dir():
            cands += [root / (exe_name + ".exe"), root / exe_name]
    exe = _first_file(cands)
    return {"available": exe is not None, "id": "libredwg-" + exe_name, "path": str(exe or ""), "version": ""}


def dxf2dwg() -> dict[str, Any]:
    return _libredwg_tool("dxf2dwg", "MOHPDF_DXF2DWG")


def dwgwrite() -> dict[str, Any]:
    return _libredwg_tool("dwgwrite", "MOHPDF_DWGWRITE")


def ocrmypdf() -> str | None:
    env = _clean(os.environ.get("MOHPDF_OCRMYPDF"))
    exe = _first_file([env, shutil.which("ocrmypdf")])
    return str(exe) if exe else None


def status() -> dict[str, Any]:
    gs, tess, off, dwg, dxf2, dwgw = ghostscript(), tesseract(), office(), dwg2dxf(), dxf2dwg(), dwgwrite()
    return {"ok": True, "tools": {"ghostscript": gs, "tesseract": tess, "libreoffice": off, "libredwg": dwg,
                                  "dxf2dwg": dxf2, "dwgwrite": dwgw},
            "roots": [str(p) for p in _bundle_roots() if p.is_dir()]}


def has_tool(name: str) -> bool:
    lookup = {"ghostscript": ghostscript, "gs": ghostscript, "tesseract": tesseract, "libreoffice": office, "soffice": office,
              "libredwg": dwg2dxf, "dwg2dxf": dwg2dxf, "dxf2dwg": dxf2dwg, "dwgwrite": dwgwrite}
    fn = lookup.get(name.lower())
    return bool(fn and fn().get("available"))


__all__ = ["ghostscript", "tesseract", "office", "dwg2dxf", "dxf2dwg", "dwgwrite", "ocrmypdf", "status", "has_tool"]
