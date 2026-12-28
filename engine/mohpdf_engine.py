#!/usr/bin/env python3
"""墨衡 PDF 跨格式引擎。

Rust 内核通过子进程调用本文件；每个子命令成功时向 stdout 输出一行 JSON，
失败时向 stderr 输出可读错误并以非零状态退出。所有写操作均保留输入文件。
"""
from __future__ import annotations

import argparse
import importlib
import io
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import time
from pathlib import Path
from typing import Any

# Windows 便携运行时的 gettempdir() 偶尔回退到当前工作目录；若安装目录含中文，
# LibreOffice 的用户配置会写进该 Unicode 路径并在启动阶段卡住。把本进程的
# 所有临时文件落到解释器旁的纯 ASCII 可写目录（位于本机硬链接缓存内）。
if os.name == "nt":
    _temp_probe = Path(tempfile.gettempdir())
    if not str(_temp_probe).isascii():
        # LibreOffice 的用户配置若落在 Unicode 临时目录会在启动阶段卡住。
        # 依次寻找纯 ASCII 且真实可写的位置；不能只看可执行文件所在目录，
        # 因为便携包本身也可能安装在含中文的路径。
        _public = os.environ.get("PUBLIC") or r"C:\Users\Public"
        _local = os.environ.get("LOCALAPPDATA") or ""
        _candidates = [
            Path(sys.executable).resolve().parent / "mohpdf-tmp",
            Path(_local) / "MohPDF" / "tmp" if _local else None,
            Path(_public) / "Documents" / "MohPDF" / "tmp",
            Path(os.environ.get("ProgramData") or r"C:\ProgramData") / "MohPDF" / "tmp",
        ]
        for _candidate in _candidates:
            if _candidate is None or not str(_candidate).isascii():
                continue
            try:
                _candidate.mkdir(parents=True, exist_ok=True)
                _probe = _candidate / f"write-{os.getpid()}.tmp"
                _probe.write_bytes(b"ok")
                _probe.unlink()
                tempfile.tempdir = str(_candidate)
                break
            except OSError:
                continue

APP_DIR = Path(os.environ.get("MOHPDF_APP_DIR") or Path(__file__).resolve().parent.parent)
IMAGE_EXTS = {".png", ".jpg", ".jpeg", ".webp", ".bmp", ".tif", ".tiff", ".gif"}
OFFICE_EXTS = {".doc", ".docx", ".odt", ".rtf", ".txt", ".md", ".markdown", ".wps", ".xls", ".xlsx", ".ods", ".csv", ".ppt", ".pptx", ".odp", ".html", ".htm"}
CAD_EXTS = {".dxf", ".dwg"}


class UserError(RuntimeError):
    pass


def emit(payload: dict[str, Any]) -> None:
    print(json.dumps(payload, ensure_ascii=False))


def need_module(name: str, pip_name: str | None = None):
    try:
        return importlib.import_module(name)
    except Exception as exc:
        raise UserError(
            f"格式适配器 {name} 尚未安装（{exc}）。请运行 pip install {pip_name or name}。"
        ) from exc


def fitz():
    return need_module("pymupdf")


def parse_pages(spec: str | None, total: int) -> list[int]:
    if not spec or spec.strip().lower() in {"all", "*"}:
        return list(range(1, total + 1))
    out: list[int] = []
    for part in spec.split(","):
        part = part.strip()
        if not part:
            continue
        if "-" in part:
            a, b = part.split("-", 1)
            out.extend(range(int(a), int(b) + 1))
        else:
            out.append(int(part))
    result = sorted({p for p in out if 1 <= p <= total})
    if not result:
        raise UserError(f"页码不在 1..{total} 范围内：{spec}")
    return result


def open_pdf(path: Path, password: str | None = None):
    if not path.exists():
        raise UserError(f"输入不存在：{path}")
    f = fitz()
    doc = f.open(str(path))
    if doc.needs_pass:
        if not password or not doc.authenticate(password):
            doc.close()
            raise UserError("PDF 已加密，请提供正确密码")
    return doc


def save_pdf(doc, out: Path, **kwargs) -> None:
    """先写临时 PDF 再替换，避免源文件打开时被改写。"""
    out.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp = tempfile.mkstemp(prefix="mohpdf-", suffix=".pdf", dir=str(out.parent))
    os.close(fd)
    try:
        opts = {"garbage": 3, "deflate": True}
        opts.update(kwargs)
        doc.save(tmp, **opts)
        os.replace(tmp, out)
    finally:
        if os.path.exists(tmp):
            os.unlink(tmp)


def split_inputs(raw: str) -> list[Path]:
    parts = [p for p in raw.split(";") if p] if ";" in raw else [raw]
    out: list[Path] = []
    for p in parts:
        path = Path(p)
        if not path.exists():
            raise UserError(f"输入不存在：{path}")
        out.append(path)
    return out


# --------------------------------------------------------------------------- 引擎探测


def find_soffice() -> str | None:
    env = os.environ.get("MOHPDF_SOFFICE")
    candidates = [
        env,
        str(APP_DIR / "vendor" / "libreoffice" / "program" / "soffice.com"),
        str(APP_DIR / "vendor" / "libreoffice" / "program" / "soffice.exe"),
        str(APP_DIR / "vendor" / "libreoffice" / "soffice.com"),
        r"C:\Users\<user>\dsh-cli\tools\libreoffice\26.8.3\program\soffice.com",
        r"C:\Program Files\LibreOffice\program\soffice.com",
        r"C:\Program Files\LibreOffice\program\soffice.exe",
        shutil.which("soffice"),
    ]
    for c in candidates:
        if c and Path(c).exists():
            return str(Path(c))
    return None


def find_dwg2dxf() -> str | None:
    env = os.environ.get("MOHPDF_DWG2DXF")
    candidates = [
        env,
        str(APP_DIR / "vendor" / "libredwg" / "dwg2dxf.exe"),
        str(APP_DIR / "vendor" / "dwg2dxf.exe"),
        r"C:\Users\<user>\Documents\deepseek-harness\建筑工程工作区\工程算量招投标工具箱\vendor\libredwg\dwg2dxf.exe",
        shutil.which("dwg2dxf"),
    ]
    for c in candidates:
        if c and Path(c).exists():
            return str(Path(c))
    return None


def doctor() -> dict[str, Any]:
    mods = ["pymupdf", "PIL", "docx", "openpyxl", "pptx", "ezdxf", "pdf2docx", "pypdf", "reportlab"]
    modules: dict[str, bool] = {}
    versions: dict[str, str] = {}
    for m in mods:
        try:
            mod = __import__(m)
            modules[m] = True
            versions[m] = str(getattr(mod, "__version__", getattr(mod, "version", "")))
        except Exception:
            modules[m] = False
    if modules.get("pymupdf"):
        versions["pymupdf"] = str(fitz().VersionBind)
    return {
        "ok": modules.get("pymupdf") and modules.get("PIL"),
        "python": sys.version.split()[0],
        "app_dir": str(APP_DIR),
        "modules": modules,
        "versions": versions,
        "soffice": find_soffice(),
        "dwg2dxf": find_dwg2dxf(),
    }


# --------------------------------------------------------------------------- 基础格式转换


def lo_convert(src: Path, out: Path, timeout: int = 240) -> dict[str, Any]:
    soffice = find_soffice()
    if not soffice:
        raise UserError("未找到 LibreOffice，可设置环境变量 MOHPDF_SOFFICE 指向 soffice.com")
    out.parent.mkdir(parents=True, exist_ok=True)
    profile = Path(tempfile.mkdtemp(prefix="mohpdf-lo-profile-"))
    with tempfile.TemporaryDirectory(prefix="mohpdf-lo-out-") as td:
        exe = [soffice]
        if soffice.lower().endswith((".cmd", ".bat")):
            exe = ["cmd", "/c", soffice]
        profile_uri = "file:///" + str(profile).replace("\\", "/")
        cmd = exe + [
            f"-env:UserInstallation={profile_uri}",
            "--headless", "--nologo", "--nofirststartwizard", "--norestore",
            "--convert-to", "pdf", "--outdir", td, str(src),
        ]
        try:
            if os.name == "nt":
                # 便携 Python 位于含中文/空格的路径时，直接 CreateProcess 调
                # soffice.com 会让 LibreOffice 卡在启动阶段。改由系统 PowerShell
                # 的 Start-Process 启动；脚本用 UTF-8 BOM 落盘，参数逐个引用。
                def psq(value: str) -> str:
                    return "'" + value.replace("'", "''") + "'"
                ps_args = ",".join(psq(a) for a in cmd[1:])
                ps_text = "\n".join([
                    "$ErrorActionPreference = 'Stop'",
                    f"$loExe = {psq(exe[0])}",
                    f"$loArgs = @({ps_args})",
                    "$quoted = ($loArgs | ForEach-Object { '\"' + ($_ -replace '\"', '\\\"') + '\"' }) -join ' '",
                    "$p = Start-Process -FilePath $loExe -ArgumentList $quoted -WindowStyle Hidden -Wait -PassThru",
                    "exit 0",
                ])
                launcher = profile / "mohpdf-launch.ps1"
                launcher.write_text(ps_text, encoding="utf-8-sig")
                ps_exe = Path(os.environ.get("SystemRoot", r"C:\Windows")) / "System32/WindowsPowerShell/v1.0/powershell.exe"
                proc = subprocess.run(
                    [str(ps_exe), "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", str(launcher)],
                    capture_output=True, timeout=timeout,
                )
                returncode = proc.returncode
            else:
                proc = subprocess.run(cmd, capture_output=True, timeout=timeout)
                returncode = proc.returncode
        except subprocess.TimeoutExpired as exc:
            raise UserError("LibreOffice 转换超时") from exc
        finally:
            shutil.rmtree(profile, ignore_errors=True)
        pdfs = list(Path(td).glob("*.pdf"))
        if returncode != 0 or not pdfs:
            err = proc.stderr.decode("utf-8", "replace").strip() or proc.stdout.decode("utf-8", "replace").strip()
            raise UserError(f"LibreOffice 未能转换 {src.name}：{err[:400]}")
        shutil.move(str(pdfs[0]), str(out))
    return {"output": str(out), "engine": "LibreOffice", "bytes": out.stat().st_size}


def images_to_pdf(paths: list[Path], out: Path, dpi: int = 120) -> dict[str, Any]:
    f = fitz()
    Image = need_module("PIL.Image")
    ImageOps = need_module("PIL.ImageOps")
    doc = f.open()
    with tempfile.TemporaryDirectory(prefix="mohpdf-img-") as td:
        for idx, p in enumerate(paths, 1):
            try:
                im = Image.open(p)
                im = ImageOps.exif_transpose(im)
                if im.mode in ("RGBA", "LA") or "transparency" in im.info:
                    rgba = im.convert("RGBA")
                    bg = Image.new("RGB", rgba.size, (255, 255, 255))
                    bg.paste(rgba, mask=rgba.getchannel("A"))
                    im = bg
                else:
                    im = im.convert("RGB")
                tmp = Path(td) / f"{idx:05d}.png"
                im.save(tmp, "PNG")
                w, h = im.width * 72.0 / dpi, im.height * 72.0 / dpi
                page = doc.new_page(width=w, height=h)
                page.insert_image(page.rect, filename=str(tmp), keep_proportion=False)
            except Exception as exc:
                doc.close()
                raise UserError(f"图片 {p.name} 读取失败：{exc}") from exc
    save_pdf(doc, out)
    doc.close()
    return {"output": str(out), "pages": len(paths), "engine": "PyMuPDF + Pillow"}


def text_to_pdf(src: Path, out: Path) -> dict[str, Any]:
    f = fitz()
    text = src.read_text(encoding="utf-8-sig", errors="replace")
    # 轻量剥离常见 Markdown 标记，保证纯文本可读。
    if src.suffix.lower() == ".md":
        text = re.sub(r"^#{1,6}\s*", "", text, flags=re.M)
        text = re.sub(r"(\*\*|__|`)", "", text)
        text = re.sub(r"!\[([^\]]*)\]\([^)]*\)", r"[\1]", text)
        text = re.sub(r"\[([^\]]+)\]\(([^)]+)\)", r"\1 (\2)", text)
    lines: list[str] = []
    for para in text.replace("\r\n", "\n").replace("\r", "\n").split("\n"):
        if not para:
            lines.append("")
            continue
        cur = ""
        for ch in para:
            if len(cur) >= 74:
                lines.append(cur)
                cur = ""
            cur += ch
        if cur:
            lines.append(cur)
    font = f.Font("china-s")
    fs, leading = 10.5, 16.0
    w, h, margin = 595.0, 842.0, 52.0
    wrapped: list[str] = []
    for line in lines:
        if not line:
            wrapped.append("")
            continue
        cur = ""
        for ch in line:
            if font.text_length(cur + ch, fs) > w - 2 * margin and cur:
                wrapped.append(cur)
                cur = ch
            else:
                cur += ch
        wrapped.append(cur)
    per_page = max(1, int((h - 2 * margin) // leading))
    doc = f.open()
    title = src.stem
    for start in range(0, max(1, len(wrapped)), per_page):
        page = doc.new_page(width=w, height=h)
        y = margin + fs
        page.insert_text((margin, margin), title, fontname="china-s", fontsize=17, color=(0.12, 0.16, 0.22))
        y = margin + 34
        for line in wrapped[start:start + per_page]:
            if line:
                page.insert_text((margin, y), line, fontname="china-s", fontsize=fs, color=(0.1, 0.1, 0.1))
            y += leading
    save_pdf(doc, out)
    doc.close()
    return {"output": str(out), "engine": "PyMuPDF Story-free text layout"}


def dxf_to_pdf(src: Path, out: Path) -> dict[str, Any]:
    ezdxf = need_module("ezdxf")
    from ezdxf.addons.drawing import Frontend, RenderContext, layout, config
    from ezdxf.addons.drawing.pymupdf import PyMuPdfBackend
    try:
        doc = ezdxf.readfile(str(src))
    except Exception as exc:
        raise UserError(f"DXF 读取失败：{exc}") from exc
    backend = PyMuPdfBackend()
    config_ = config.Configuration(background_policy=config.BackgroundPolicy.WHITE,
                                    color_policy=config.ColorPolicy.COLOR,
                                    lineweight_scaling=1.2)
    ctx = RenderContext(doc)
    Frontend(ctx, backend, config=config_).draw_layout(doc.modelspace(), finalize=True)
    page = layout.Page(420, 297, layout.Units.mm, layout.Margins.all(8))
    data = backend.get_pdf_bytes(page, settings=layout.Settings(fit_page=True))
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_bytes(data)
    return {"output": str(out), "engine": "ezdxf → PyMuPDF", "bytes": len(data), "entities": len(doc.modelspace())}


def dwg_to_dxf(src: Path, out: Path) -> dict[str, Any]:
    exe = find_dwg2dxf()
    if not exe:
        raise UserError("未找到 LibreDWG 的 dwg2dxf.exe，可设置 MOHPDF_DWG2DXF")
    out.parent.mkdir(parents=True, exist_ok=True)
    if out.exists():
        out.unlink()
    proc = subprocess.run([exe, "-y", "-o", str(out), str(src)], capture_output=True, timeout=120)
    if proc.returncode != 0 or not out.exists():
        err = proc.stderr.decode("utf-8", "replace").strip() or proc.stdout.decode("utf-8", "replace").strip()
        raise UserError(f"LibreDWG 转换失败：{err[:400]}")
    return {"output": str(out), "engine": "LibreDWG"}


def to_pdf(inputs: list[Path], out: Path) -> dict[str, Any]:
    f = fitz()
    produced: list[tuple[Path, str]] = []
    tmpdir = Path(tempfile.mkdtemp(prefix="mohpdf-topdf-"))
    try:
        for idx, src in enumerate(inputs):
            ext = src.suffix.lower()
            target = tmpdir / f"{idx:04d}.pdf" if len(inputs) > 1 else out
            if ext == ".pdf":
                if len(inputs) == 1 and src.resolve() != out.resolve():
                    out.parent.mkdir(parents=True, exist_ok=True)
                    shutil.copy2(src, out)
                info = {"engine": "pass-through"}
            elif ext in IMAGE_EXTS:
                info = images_to_pdf([src], target)
            elif ext in OFFICE_EXTS:
                if ext in {".md", ".markdown"}:
                    info = text_to_pdf(src, target)
                elif ext == ".txt":
                    info = text_to_pdf(src, target)
                else:
                    info = lo_convert(src, target)
            elif ext == ".dxf":
                info = dxf_to_pdf(src, target)
            elif ext == ".dwg":
                dxf_tmp = tmpdir / f"{idx:04d}.dxf"
                dwg_to_dxf(src, dxf_tmp)
                info = dxf_to_pdf(dxf_tmp, target)
                info["engine"] = "LibreDWG → ezdxf → PyMuPDF"
            elif ext == ".svg":
                # SVG 交给 LibreOffice Draw；复杂滤镜依其 SVG 支持范围。
                info = lo_convert(src, target)
            else:
                raise UserError(f"暂未适配 {ext or '无扩展名'} → PDF")
            produced.append((target, info.get("engine", "unknown")))
        if len(inputs) > 1:
            merged = f.open()
            for p, _ in produced:
                part = open_pdf(p)
                merged.insert_pdf(part)
                part.close()
            save_pdf(merged, out)
            merged.close()
        return {"output": str(out), "inputs": len(inputs), "engine": " / ".join(sorted({e for _, e in produced}))}
    finally:
        shutil.rmtree(tmpdir, ignore_errors=True)


def pdf_to_images(src: Path, out: Path, pages_spec: str | None, dpi: int, fmt: str | None, password: str | None) -> dict[str, Any]:
    f = fitz()
    Image = need_module("PIL.Image")
    doc = open_pdf(src, password)
    pages = parse_pages(pages_spec, doc.page_count)
    ext = (fmt or (out.suffix.lstrip(".").lower() if out.suffix.lower() in IMAGE_EXTS else "png")).lower()
    if ext == "jpg":
        ext = "jpeg"
    explicit = out.suffix.lower() in IMAGE_EXTS and len(pages) == 1
    outdir = out.parent if explicit else out
    outdir.mkdir(parents=True, exist_ok=True)
    written: list[str] = []
    zoom = dpi / 72.0
    for n in pages:
        page = doc[n - 1]
        pix = page.get_pixmap(matrix=f.Matrix(zoom, zoom), alpha=False, colorspace=f.csRGB)
        dst = out if explicit else outdir / f"{src.stem}-p{n}.{ext}"
        if ext == "png":
            pix.save(str(dst))
        else:
            im = Image.frombytes("RGB", (pix.width, pix.height), pix.samples)
            if ext in {"jpeg", "jpg"}:
                im.save(dst, "JPEG", quality=90)
            else:
                im.save(dst, ext.upper())
        written.append(str(dst))
    doc.close()
    return {"output": str(out), "files": written, "count": len(written), "dpi": dpi, "format": ext, "engine": "PyMuPDF"}


def pdf_to_docx(src: Path, out: Path, password: str | None) -> dict[str, Any]:
    need_module("pdf2docx", "pdf2docx")
    from pdf2docx import Converter
    out.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix="mohpdf-docx-") as tmp:
        # pdf2docx drops the whole page when /Rotate or a rotated text matrix
        # is present (the common case right after a page edit). Re-materialize
        # each page in display orientation first; this retains real text,
        # tables and embedded images instead of silently losing page one.
        normalized_path = Path(tmp) / "display-oriented.pdf"
        converted_path = Path(tmp) / "converted.docx"
        doc = open_pdf(src, password)
        total = doc.page_count
        normalized = fitz().open()
        try:
            for index, page in enumerate(doc):
                dst = normalized.new_page(width=page.rect.width, height=page.rect.height)
                dst.show_pdf_page(dst.rect, doc, index, keep_proportion=False)
            normalized.save(str(normalized_path))
        finally:
            normalized.close()
            doc.close()
        cv = Converter(str(normalized_path))
        try:
            cv.convert(str(converted_path))
        finally:
            cv.close()
        if not converted_path.exists() or converted_path.stat().st_size < 1024:
            raise UserError("pdf2docx 未生成输出文件")
        shutil.copyfile(converted_path, out)
    return {"output": str(out), "pages": total, "editable": "flow-text", "quality_note": "按恢复文本/表格/图片流排版，旋转页已按显示方向归一化，复杂版式应人工校对", "engine": "pdf2docx + display-orientation normalization"}


def pdf_to_pptx(src: Path, out: Path, pages_spec: str | None, dpi: int, password: str | None) -> dict[str, Any]:
    f = fitz()
    pptx = need_module("pptx", "python-pptx")
    Image = need_module("PIL.Image")
    doc = open_pdf(src, password)
    pages = parse_pages(pages_spec, doc.page_count)
    first = doc[pages[0] - 1]
    prs = pptx.Presentation()
    prs.slide_width = pptx.util.Inches(first.rect.width / 72.0)
    prs.slide_height = pptx.util.Inches(first.rect.height / 72.0)
    blank = prs.slide_layouts[6]
    zoom = dpi / 72.0
    for n in pages:
        page = doc[n - 1]
        pix = page.get_pixmap(matrix=f.Matrix(zoom, zoom), alpha=False)
        img = Image.frombytes("RGB", (pix.width, pix.height), pix.samples)
        buf = io.BytesIO()
        img.save(buf, format="PNG")
        buf.seek(0)
        slide = prs.slides.add_slide(blank)
        slide.shapes.add_picture(buf, 0, 0, width=prs.slide_width, height=prs.slide_height)
    out.parent.mkdir(parents=True, exist_ok=True)
    prs.save(str(out))
    doc.close()
    return {"output": str(out), "slides": len(pages), "editable": False, "quality_note": "整页高清图像，文字为视觉保真而非可编辑文本框", "engine": "PyMuPDF + python-pptx"}


def pdf_to_xlsx(src: Path, out: Path, password: str | None) -> dict[str, Any]:
    doc = open_pdf(src, password)
    openpyxl = need_module("openpyxl")
    from openpyxl.styles import Font, PatternFill, Alignment
    from openpyxl.cell.cell import ILLEGAL_CHARACTERS_RE
    wb = openpyxl.Workbook()
    wb.remove(wb.active)
    count = 0
    for i in range(doc.page_count):
        page = doc[i]
        try:
            finder = page.find_tables()
            tables = finder.tables
        except Exception:
            tables = []
        for j, table in enumerate(tables, 1):
            data = table.extract()
            if not data:
                continue
            count += 1
            ws = wb.create_sheet(f"P{i + 1}-表{j}")
            for row in data:
                clean = [ILLEGAL_CHARACTERS_RE.sub("", "" if c is None else str(c)) for c in row]
                ws.append(clean)
            for cell in ws[1]:
                cell.font = Font(bold=True, color="FFFFFF")
                cell.fill = PatternFill("solid", fgColor="2F4B6E")
                cell.alignment = Alignment(horizontal="center", vertical="center")
            ws.freeze_panes = "A2"
            for col in ws.columns:
                width = min(48, max(10, max(len(str(c.value or "")) for c in col) + 2))
                ws.column_dimensions[col[0].column_letter].width = width
    if count == 0:
        ws = wb.create_sheet("提取文本")
        ws.append(["页", "文本（未检测到有边框表格，按页回退）"])
        for cell in ws[1]:
            cell.font = Font(bold=True)
        for i in range(doc.page_count):
            ws.append([i + 1, doc[i].get_text("text")])
        ws.column_dimensions["A"].width = 8
        ws.column_dimensions["B"].width = 100
    out.parent.mkdir(parents=True, exist_ok=True)
    wb.save(str(out))
    doc.close()
    return {"output": str(out), "tables": count, "fallback_text": count == 0, "quality_note": "仅检测有边框表格；无表格时回退为整页文本", "engine": "PyMuPDF + openpyxl"}


def pdf_to_textual(src: Path, out: Path, to: str, password: str | None) -> dict[str, Any]:
    f = fitz()
    doc = open_pdf(src, password)
    if to == "html":
        body = []
        for i in range(doc.page_count):
            body.append(f'<section data-page="{i + 1}">{doc[i].get_text("html")}</section>')
        html = "<!doctype html><meta charset='utf-8'><title>" + src.stem + "</title>" + "\n".join(body)
        out.write_text(html, encoding="utf-8")
        count = doc.page_count
    elif to == "md":
        parts = [f"# {src.stem}"]
        for i in range(doc.page_count):
            parts.append(f"\n## 第 {i + 1} 页\n\n" + doc[i].get_text("text").strip())
        out.write_text("\n".join(parts) + "\n", encoding="utf-8")
        count = doc.page_count
    else:
        parts = [doc[i].get_text("text") for i in range(doc.page_count)]
        out.write_text("\n\f\n".join(parts), encoding="utf-8")
        count = doc.page_count
    doc.close()
    return {"output": str(out), "pages": count, "engine": "PyMuPDF"}


def pdf_to_svg(src: Path, out: Path, pages_spec: str | None, password: str | None) -> dict[str, Any]:
    doc = open_pdf(src, password)
    pages = parse_pages(pages_spec, doc.page_count)
    if out.suffix.lower() == ".svg":
        out.parent.mkdir(parents=True, exist_ok=True)
        out.write_text(doc[pages[0] - 1].get_svg_image(text_as_path=False), encoding="utf-8")
        files = [str(out)]
    else:
        out.mkdir(parents=True, exist_ok=True)
        files = []
        for n in pages:
            dst = out / f"{src.stem}-p{n}.svg"
            dst.write_text(doc[n - 1].get_svg_image(text_as_path=False), encoding="utf-8")
            files.append(str(dst))
    doc.close()
    return {"output": str(out), "files": files, "engine": "PyMuPDF"}


def pdf_to_dxf(src: Path, out: Path, pages_spec: str | None, password: str | None) -> dict[str, Any]:
    ezdxf = need_module("ezdxf", "ezdxf")
    doc = open_pdf(src, password)
    pages = parse_pages(pages_spec, doc.page_count)
    cad = ezdxf.new("R2018", setup=True)
    msp = cad.modelspace()
    for layer, color in [("PDF_LINES", 7), ("PDF_FILLS", 8), ("PDF_TEXT", 3)]:
        if layer not in cad.layers:
            cad.layers.add(layer, color=color)
    count = 0
    offset = 0.0
    for n in pages:
        page = doc[n - 1]
        ph = page.rect.height
        def pt(p):
            return (float(p.x) - page.rect.x0 + offset, ph - (float(p.y) - page.rect.y0))
        for drawing in page.get_drawings():
            layer = "PDF_FILLS" if drawing.get("fill") is not None and drawing.get("color") is None else "PDF_LINES"
            attribs = {"layer": layer}
            for item in drawing.get("items", []):
                op = item[0]
                try:
                    if op == "l":
                        msp.add_line(pt(item[1]), pt(item[2]), dxfattribs=attribs)
                        count += 1
                    elif op == "re":
                        r = item[1]
                        pts = [pt(r.tl), pt(r.tr), pt(r.br), pt(r.bl)]
                        msp.add_lwpolyline(pts, close=True, dxfattribs=attribs)
                        count += 1
                    elif op == "qu":
                        q = item[1]
                        msp.add_lwpolyline([pt(q.ul), pt(q.ur), pt(q.lr), pt(q.ll)], close=True, dxfattribs=attribs)
                        count += 1
                    elif op == "c":
                        msp.add_spline([pt(item[1]), pt(item[2]), pt(item[3]), pt(item[4])], degree=3, dxfattribs=attribs)
                        count += 1
                except Exception:
                    continue
        for block in page.get_text("dict").get("blocks", []):
            for line in block.get("lines", []):
                for span in line.get("spans", []):
                    text = span.get("text", "").strip()
                    if not text:
                        continue
                    ox, oy = span.get("origin", (0, 0))
                    msp.add_text(text, height=max(2.0, float(span.get("size", 10))), dxfattribs={
                        "layer": "PDF_TEXT", "insert": (ox - page.rect.x0 + offset, ph - (oy - page.rect.y0)),
                    })
                    count += 1
        offset += page.rect.width + 40
    out.parent.mkdir(parents=True, exist_ok=True)
    cad.saveas(str(out))
    doc.close()
    return {"output": str(out), "entities": count, "pages": len(pages), "engine": "PyMuPDF → ezdxf",
            "quality_note": "矢量线条、曲线、矩形与文本转为 DXF 实体；扫描件需先 OCR；复杂填充/透明度按简化路径导出"}


# --------------------------------------------------------------------------- 页面加工


def watermark(args) -> dict[str, Any]:
    f = fitz()
    doc = open_pdf(Path(args.input), args.password)
    pages = parse_pages(args.pages, doc.page_count)
    color = tuple(int(args.color.lstrip("#")[i:i + 2], 16) / 255.0 for i in (0, 2, 4))
    for n in pages:
        page = doc[n - 1]
        rect = page.rect
        # insert_text 的 rotate 仅接受 90° 的整数倍；任意斜角改由文字矩阵旋转。
        angle = args.rotate % 360
        arbitrary_angle = angle not in {0, 90, 180, 270}
        if args.position == "tile":
            text = args.text
            for y in range(100, int(rect.height), 260):
                for x in range(30, int(rect.width), 250):
                    extra = ({"morph": (f.Point(x, y), f.Matrix(-angle)), "rotate": 0}
                             if arbitrary_angle else {"rotate": angle})
                    page.insert_text((x, y), text, fontname="china-s", fontsize=args.font_size,
                                     color=color, fill_opacity=args.opacity, **extra)
        else:
            tw = f.Font("china-s").text_length(args.text, args.font_size)
            if args.position == "top-left":
                x, y = 48, 70
            elif args.position == "top-right":
                x, y = rect.width - tw - 48, 70
            elif args.position == "bottom-left":
                x, y = 48, rect.height - 44
            elif args.position == "bottom-right":
                x, y = rect.width - tw - 48, rect.height - 44
            elif args.position == "center":
                x, y = (rect.width - tw) / 2, rect.height / 2
            else:
                x, y = (rect.width - tw) / 2, rect.height - 44
            point = f.Point(x + tw / 2, y - args.font_size / 2)
            if arbitrary_angle:
                page.insert_text((point.x - tw / 2, point.y + args.font_size / 3), args.text,
                                 fontname="china-s", fontsize=args.font_size, color=color,
                                 fill_opacity=args.opacity, rotate=0,
                                 morph=(point, f.Matrix(-angle)))
            elif angle:
                page.insert_text((point.x - tw / 2, point.y + args.font_size / 3), args.text,
                                 fontname="china-s", fontsize=args.font_size, color=color,
                                 fill_opacity=args.opacity, rotate=angle)
            else:
                page.insert_text((x, y), args.text, fontname="china-s", fontsize=args.font_size,
                                 color=color, fill_opacity=args.opacity)
    save_pdf(doc, Path(args.output))
    n = len(pages)
    doc.close()
    return {"output": args.output, "pages": n, "text": args.text, "engine": "PyMuPDF"}


def impose(args) -> dict[str, Any]:
    f = fitz()
    doc = open_pdf(Path(args.input), args.password)
    source_pages = doc.page_count
    out = f.open()
    margin, gap = args.margin * 72 / 25.4, args.gap * 72 / 25.4
    mode = args.mode
    if args.paper.lower() == "source":
        w, h = doc[0].rect.width, doc[0].rect.height
    else:
        papers = {"A4": (595.28, 841.89), "A3": (841.89, 1190.55), "A5": (419.53, 595.28), "LETTER": (612.0, 792.0)}
        w, h = papers.get(args.paper.upper(), (595.28, 841.89))
    rows, cols = args.rows, args.cols
    if mode == "booklet":
        cols, rows = 2, 1
        if args.orientation == "portrait":
            w, h = h, w
        elif w < h:
            w, h = h, w
    elif args.orientation == "landscape" and w < h:
        w, h = h, w
    elif args.orientation == "portrait" and w > h:
        w, h = h, w
    cell_w = (w - 2 * margin - (cols - 1) * gap) / cols
    cell_h = (h - 2 * margin - (rows - 1) * gap) / rows
    if cell_w <= 5 or cell_h <= 5:
        doc.close(); out.close()
        raise UserError("页边距/间距超过可用纸张空间")

    if mode == "booklet":
        n = source_pages
        while n % 4:
            n += 1
        order: list[list[int]] = []
        for i in range(n // 4):
            order.append([n - 2 * i, 1 + 2 * i])
            order.append([2 + 2 * i, n - 1 - 2 * i])
        sheets = order
    else:
        per_sheet = rows * cols
        seq = list(range(1, source_pages + 1))
        sheets = [seq[i:i + per_sheet] for i in range(0, len(seq), per_sheet)]

    for group in sheets:
        sheet = out.new_page(width=w, height=h)
        for idx, page_no in enumerate(group):
            r, c = divmod(idx, cols)
            x = margin + c * (cell_w + gap)
            y = margin + r * (cell_h + gap)
            target = f.Rect(x, y, x + cell_w, y + cell_h)
            if 1 <= page_no <= source_pages:
                # 保持纵横比居中
                sp = doc[page_no - 1].rect
                scale = min(target.width / sp.width, target.height / sp.height)
                dw, dh = sp.width * scale, sp.height * scale
                dest = f.Rect(target.x0 + (target.width - dw) / 2, target.y0 + (target.height - dh) / 2,
                              target.x0 + (target.width + dw) / 2, target.y0 + (target.height + dh) / 2)
                sheet.show_pdf_page(dest, doc, page_no - 1, keep_proportion=True)
            if args.marks:
                sheet.draw_rect(target, color=(0.65, 0.65, 0.65), width=0.4, overlay=True)
    save_pdf(out, Path(args.output))
    out.close()
    doc.close()
    return {"output": args.output, "sheets": len(sheets), "mode": mode, "source_pages": source_pages,
            "grid": f"{rows}x{cols}", "paper": args.paper, "engine": "PyMuPDF",
            "note": "booklet 按双面顺序输出连续单面页，打印时选短边翻转；输出前请按打印机做打样"}


def seal(args) -> dict[str, Any]:
    f = fitz()
    Image = need_module("PIL.Image")
    doc = open_pdf(Path(args.input), args.password)
    pages = parse_pages(args.pages, doc.page_count)
    seal_img = Image.open(args.seal).convert("RGBA")
    if args.seal_rotate:
        seal_img = seal_img.rotate(args.seal_rotate, expand=True, resample=Image.Resampling.BICUBIC)
    # 裁掉透明边缘，骑缝切片才能尽可能利用印章主体。
    bbox = seal_img.getchannel("A").getbbox()
    if bbox:
        seal_img = seal_img.crop(bbox)
    n = len(pages)
    height = args.height
    aspect = seal_img.width / max(1, seal_img.height)
    total_w = height * aspect
    # 每页切片宽度 = 整章宽 / 页数，但保留一定重叠以避免裁切白边。
    for i, pno in enumerate(pages):
        page = doc[pno - 1]
        x0 = int(round(i * seal_img.width / n))
        x1 = int(round((i + 1) * seal_img.width / n))
        if x1 <= x0:
            x1 = min(seal_img.width, x0 + 1)
        strip = seal_img.crop((x0, 0, x1, seal_img.height))
        buf = io.BytesIO()
        strip.save(buf, format="PNG")
        buf.seek(0)
        strip_w = total_w * (x1 - x0) / seal_img.width
        margin = args.margin
        if args.position in {"right", "left"}:
            cy = (page.rect.height - height) / 2
            if args.position == "right":
                rx0 = page.rect.width - strip_w - margin
            else:
                rx0 = margin
            rect = f.Rect(rx0, cy, rx0 + strip_w, cy + height)
        else:
            cx = (page.rect.width - total_w) / 2
            strip_h = height * (x1 - x0) / seal_img.width
            if args.position == "top":
                ry0 = margin
            else:
                ry0 = page.rect.height - strip_h - margin
            rect = f.Rect(cx + total_w * x0 / seal_img.width, ry0,
                          cx + total_w * x1 / seal_img.width, ry0 + strip_h)
        page.insert_image(rect, stream=buf.getvalue(), overlay=True, keep_proportion=False)
    save_pdf(doc, Path(args.output))
    doc.close()
    return {"output": args.output, "stamped_pages": n, "position": args.position,
            "edge_height_pt": height, "engine": "PyMuPDF", "note": "切片顺序按页码从第一页到最后一页"}


def ocr_searchable(args) -> dict[str, Any]:
    """Render each requested page locally and add an invisible OCR text layer.

    Recognition uses the Windows.Media.Ocr recognizer through the bundled
    PowerShell helper. No page image leaves this computer.
    """
    doc = open_pdf(Path(args.input), args.password)
    pages = parse_pages(args.pages, doc.page_count)
    script = (Path(args.ocr_cli) if getattr(args, "ocr_cli", "")
              else Path(__file__).resolve().parent / "mohpdf_winocr.ps1")
    if not script.exists():
        raise UserError(f"OCR 辅助脚本不存在：{script}")
    powershell = shutil.which("powershell.exe") or shutil.which("powershell")
    if not powershell:
        raise UserError("未找到 Windows PowerShell，无法启动本机 Windows OCR。")
    dpi = max(120, min(360, int(getattr(args, "dpi", 200))))
    added = 0
    languages: set[str] = set()
    for pno in pages:
        png_fd, png_path = tempfile.mkstemp(prefix="mohpdf-ocr-", suffix=".png")
        json_fd, jpath = tempfile.mkstemp(prefix="mohpdf-ocr-layout-", suffix=".json")
        os.close(png_fd)
        os.close(json_fd)
        try:
            page = doc[pno - 1]
            zoom = min(dpi / 72.0, 2400.0 / max(page.rect.width, page.rect.height, 1.0))
            pix = page.get_pixmap(matrix=fitz().Matrix(zoom, zoom), colorspace=fitz().csRGB, alpha=False)
            pix.save(png_path)
            cmd = [powershell, "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass",
                   "-File", str(script), "-Image", png_path, "-Out", jpath]
            proc = subprocess.run(cmd, capture_output=True, timeout=150,
                                  creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
            if proc.returncode != 0:
                raise UserError("Windows OCR 失败：" + proc.stderr.decode("utf-8", "replace")[-500:])
            layout = json.loads(Path(jpath).read_text(encoding="utf-8"))
            if not layout.get("ok"):
                raise UserError("Windows OCR 失败：" + str(layout.get("error", "未知错误")))
            languages.add(str(layout.get("engine", "")))
            sx = page.rect.width / max(1, layout["width"])
            sy = page.rect.height / max(1, layout["height"])
            for line in layout.get("lines", []):
                text = re.sub(r"\s+", " ", line.get("text", "")).strip()
                # Windows OCR often inserts one space between CJK glyphs.
                cjk = r"\u3000-\u303f\u3400-\u9fff\uff00-\uffef"
                text = re.sub(rf"(?<=[{cjk}])\s+(?=[{cjk}])", "", text)
                text = re.sub(rf"\s+(?=[{cjk}])|(?<=[{cjk}])\s+", "", text)
                # Join OCR letter-spacing in short Latin / numeric runs.
                for _ in range(3):
                    text = re.sub(r"(?<![A-Za-z0-9])([A-Za-z0-9])\s+(?=[A-Za-z0-9](?![A-Za-z0-9]))", r"\1", text)
                if not text:
                    continue
                x0, y0, x1, y1 = line["bbox"]
                fs = max(4.0, (y1 - y0) * sy * 0.78)
                # render_mode=3 仅写入不可见可搜索文本层，不遮挡扫描原图。
                page.insert_text((x0 * sx, y1 * sy - fs * 0.16), text, fontname="china-s",
                                 fontsize=fs, render_mode=3, overlay=True)
                added += 1
        finally:
            for tmp in (png_path, jpath):
                try:
                    os.unlink(tmp)
                except OSError:
                    pass
    save_pdf(doc, Path(args.output))
    doc.close()
    return {"output": args.output, "ocr_lines": added, "pages": len(pages),
            "engine": "Windows.Media.Ocr + PyMuPDF", "languages": sorted(x for x in languages if x)}


def protect(args) -> dict[str, Any]:
    doc = open_pdf(Path(args.input), args.password)
    auth = fitz().PDF_PERM_PRINT | fitz().PDF_PERM_COPY if args.allow_copy else fitz().PDF_PERM_PRINT
    doc.save(args.output, encryption=fitz().PDF_ENCRYPT_AES_256, owner_pw=args.owner_password,
             user_pw=args.user_password, permissions=auth, garbage=3, deflate=True)
    doc.close()
    return {"output": args.output, "encryption": "AES-256", "allow_copy": args.allow_copy}


def unlock(args) -> dict[str, Any]:
    doc = open_pdf(Path(args.input), args.password)
    save_pdf(doc, Path(args.output))
    doc.close()
    return {"output": args.output, "note": "仅用于本人拥有合法访问权限的文档"}


def redact(args) -> dict[str, Any]:
    doc = open_pdf(Path(args.input), args.password)
    pages = parse_pages(args.pages, doc.page_count)
    terms = [t for t in (args.terms or "").split("|") if t]
    rects = json.loads(args.rects) if args.rects else []
    hits = 0
    for pno in pages:
        page = doc[pno - 1]
        for term in terms:
            for r in page.search_for(term):
                page.add_redact_annot(r, fill=(0, 0, 0))
                hits += 1
        if isinstance(rects, dict):
            page_rects = rects.get(str(pno), [])
        else:
            page_rects = rects if pno == pages[0] else []
        for r in page_rects:
            page.add_redact_annot(fitz().Rect(*r), fill=(0, 0, 0))
            hits += 1
        if hits:
            page.apply_redactions(images=fitz().PDF_REDACT_IMAGE_PIXELS)
    if hits == 0:
        doc.close()
        raise UserError("指定页码未找到脱敏词或区域")
    save_pdf(doc, Path(args.output))
    doc.close()
    return {"output": args.output, "redactions": hits, "pages": len(pages), "note": "已应用像素级内容移除并写入黑框"}


def fill_form(args) -> dict[str, Any]:
    doc = open_pdf(Path(args.input), args.password)
    values = json.loads(args.values)
    names: list[str] = []
    for page in doc:
        for widget in page.widgets() or []:
            name = widget.field_name or ""
            if name in values:
                widget.field_value = values[name]
                widget.update()
                names.append(name)
    if not names:
        doc.close()
        raise UserError("没有匹配的表单字段")
    save_pdf(doc, Path(args.output))
    doc.close()
    return {"output": args.output, "filled": names}


def pdf_to_more(args) -> dict[str, Any]:
    doc = open_pdf(Path(args.input), args.password)
    # 附加元数据/全文搜索索引，供自动化脚本和二次开发消费。
    result = {"pages": [], "metadata": doc.metadata, "toc": doc.get_toc()}
    for i in range(doc.page_count):
        p = doc[i]
        result["pages"].append({"page": i + 1, "width": p.rect.width, "height": p.rect.height,
                                "text": p.get_text("text")})
    doc.close()
    out = Path(args.output)
    out.write_text(json.dumps(result, ensure_ascii=False, indent=2), encoding="utf-8")
    return {"output": str(out), "pages": len(result["pages"])}


# --------------------------------------------------------------------------- 通用入口


def convert(args) -> dict[str, Any]:
    p = Path(args.input)
    out = Path(args.output)
    src = p.suffix.lower().lstrip(".")
    to = args.to.lower().lstrip(".")
    if to in {"png", "jpg", "jpeg", "webp", "bmp", "tif", "tiff"}:
        return pdf_to_images(p, out, args.pages, args.dpi, to, args.password)
    if p.suffix.lower() in IMAGE_EXTS and to in {"png", "jpg", "jpeg", "webp", "bmp", "tif", "tiff"}:
        Image = need_module("PIL.Image")
        im = Image.open(p)
        out.parent.mkdir(parents=True, exist_ok=True)
        if to in {"jpg", "jpeg"}:
            im.convert("RGB").save(out, quality=92)
        else:
            im.save(out)
        return {"output": str(out), "engine": "Pillow"}
    if to == "pdf":
        if p.suffix.lower() == ".pdf":
            raise UserError("输入已是 PDF")
        return to_pdf([p], out)
    if p.suffix.lower() == ".pdf":
        if to == "docx":
            return pdf_to_docx(p, out, args.password)
        if to == "pptx":
            return pdf_to_pptx(p, out, args.pages, args.dpi, args.password)
        if to == "xlsx":
            return pdf_to_xlsx(p, out, args.password)
        if to in {"txt", "md", "html"}:
            return pdf_to_textual(p, out, to, args.password)
        if to == "svg":
            return pdf_to_svg(p, out, args.pages, args.password)
        if to == "dxf":
            return pdf_to_dxf(p, out, args.pages, args.password)
        if to == "json":
            return pdf_to_more(args)
        raise UserError(f"尚未适配 PDF → {to}")
    if src == "dwg" and to == "dxf":
        return dwg_to_dxf(p, out)
    if src == "dxf" and to == "dwg":
        raise UserError("DXF → DWG 需要 ODA 商业转换器；可用 LibreOffice 导出 PDF 或直接用 CAD 保存")
    raise UserError(f"尚未适配 {src} → {to}")


def parser() -> argparse.ArgumentParser:
    ap = argparse.ArgumentParser(prog="mohpdf-engine", description="墨衡 PDF 跨格式引擎")
    sub = ap.add_subparsers(dest="command", required=True)
    sub.add_parser("doctor")
    c = sub.add_parser("convert")
    c.add_argument("--input", required=True); c.add_argument("--output", required=True); c.add_argument("--to", required=True)
    c.add_argument("--pages"); c.add_argument("--dpi", type=int, default=150); c.add_argument("--password")
    c.set_defaults(func=convert)
    t = sub.add_parser("to-pdf")
    t.add_argument("--input", required=True); t.add_argument("--output", required=True)
    t.set_defaults(func=lambda a: to_pdf(split_inputs(a.input), Path(a.output)))
    im = sub.add_parser("images-to-pdf")
    im.add_argument("--input", required=True); im.add_argument("--output", required=True); im.add_argument("--dpi", type=int, default=120)
    im.set_defaults(func=lambda a: images_to_pdf(split_inputs(a.input), Path(a.output), a.dpi))
    w = sub.add_parser("watermark")
    w.add_argument("--input", required=True); w.add_argument("--output", required=True); w.add_argument("--text", required=True)
    w.add_argument("--pages"); w.add_argument("--font-size", type=float, default=42); w.add_argument("--opacity", type=float, default=0.22)
    w.add_argument("--rotate", type=int, default=0); w.add_argument("--color", default="#D1493B")
    w.add_argument("--position", default="center", choices=["center", "tile", "top-left", "top-right", "bottom-left", "bottom-right", "bottom-center"])
    w.add_argument("--password"); w.set_defaults(func=watermark)
    imp = sub.add_parser("impose")
    imp.add_argument("--input", required=True); imp.add_argument("--output", required=True)
    imp.add_argument("--mode", default="nup", choices=["nup", "booklet"]); imp.add_argument("--rows", type=int, default=2)
    imp.add_argument("--cols", type=int, default=2); imp.add_argument("--paper", default="A4"); imp.add_argument("--orientation", default="auto")
    imp.add_argument("--margin", type=float, default=8); imp.add_argument("--gap", type=float, default=4)
    imp.add_argument("--marks", action="store_true"); imp.add_argument("--password"); imp.set_defaults(func=impose)
    se = sub.add_parser("seal")
    se.add_argument("--input", required=True); se.add_argument("--output", required=True); se.add_argument("--seal", required=True)
    se.add_argument("--pages"); se.add_argument("--position", default="right", choices=["right", "left", "top", "bottom"])
    se.add_argument("--height", type=float, default=110); se.add_argument("--margin", type=float, default=8); se.add_argument("--seal-rotate", type=int, default=0)
    se.add_argument("--password"); se.set_defaults(func=seal)
    oc = sub.add_parser("ocr-searchable")
    oc.add_argument("--input", required=True); oc.add_argument("--output", required=True); oc.add_argument("--ocr-cli", default="")
    oc.add_argument("--dpi", type=int, default=200); oc.add_argument("--pages"); oc.add_argument("--password"); oc.set_defaults(func=ocr_searchable)
    pr = sub.add_parser("protect")
    pr.add_argument("--input", required=True); pr.add_argument("--output", required=True); pr.add_argument("--user-password", default="")
    pr.add_argument("--owner-password", default=""); pr.add_argument("--allow-copy", action="store_true"); pr.add_argument("--password"); pr.set_defaults(func=protect)
    un = sub.add_parser("unlock")
    un.add_argument("--input", required=True); un.add_argument("--output", required=True); un.add_argument("--password", required=True); un.set_defaults(func=unlock)
    rd = sub.add_parser("redact")
    rd.add_argument("--input", required=True); rd.add_argument("--output", required=True); rd.add_argument("--pages"); rd.add_argument("--terms", default="")
    rd.add_argument("--rects", default=""); rd.add_argument("--password"); rd.set_defaults(func=redact)
    ff = sub.add_parser("fill-form")
    ff.add_argument("--input", required=True); ff.add_argument("--output", required=True); ff.add_argument("--values", required=True); ff.add_argument("--password"); ff.set_defaults(func=fill_form)
    return ap


def main() -> int:
    ap = parser()
    args = ap.parse_args()
    try:
        if args.command == "doctor":
            emit(doctor())
            return 0
        started = time.time()
        result = args.func(args)
        if isinstance(result, dict):
            result.setdefault("ok", True)
            result.setdefault("elapsed_ms", int((time.time() - started) * 1000))
            emit(result)
        return 0
    except UserError as exc:
        print(json.dumps({"ok": False, "error": str(exc)}, ensure_ascii=False), file=sys.stderr)
        return 2
    except Exception as exc:
        print(json.dumps({"ok": False, "error": f"{type(exc).__name__}: {exc}"}, ensure_ascii=False), file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
