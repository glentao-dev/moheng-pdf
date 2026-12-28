"""统一适配层：本机 OCR、格式导出/导入、版本打印与资源管理器定位。"""
from __future__ import annotations

from pathlib import Path
from typing import Any
from uuid import uuid4
import json
import os
import re
import shutil
import subprocess
import sys

from .core import DocumentError, DocumentStore, safe_name
from . import ocr as ocr_mod
from . import ofd as ofd_mod
from . import tooldiscovery

EXPORT_FORMATS = [
    {"id": "ofd", "name": "OFD 版式文档", "hint": "按页保真封装为 OFD（GB/T 33190），可在 WPS / 福昕等 OFD 阅读器中打开"},
    {"id": "docx", "name": "Word 文档", "hint": "文字/表格/图片流式重排，可编辑"},
    {"id": "xlsx", "name": "Excel 表格", "hint": "有边框表格提取，否则逐页文本"},
    {"id": "pptx", "name": "PowerPoint 幻灯片", "hint": "每页一张高清图，视觉保真"},
    {"id": "txt", "name": "纯文本 TXT", "hint": "当前 PDF 的文本层"},
    {"id": "md", "name": "Markdown", "hint": "标题与段落结构"},
    {"id": "html", "name": "HTML 网页", "hint": "保留基础段落样式"},
    {"id": "png", "name": "PNG 图片", "hint": "指定页或全部页，按 DPI 输出"},
    {"id": "jpg", "name": "JPG 图片", "hint": "指定页或全部页，按 DPI 输出"},
    {"id": "svg", "name": "SVG 矢量图", "hint": "单页输出；多页产生逐页文件"},
    {"id": "dxf", "name": "DXF CAD", "hint": "矢量线条/曲线/文字近似"},
    {"id": "json", "name": "JSON 文本索引", "hint": "元数据、目录、逐页全文"},
]


def engine_script() -> Path:
    env = os.environ.get("MOHPDF_ENGINE", "").strip()
    candidates = [Path(env)] if env else []
    here = Path(__file__).resolve()
    candidates += [here.parents[1] / "engine" / "mohpdf_engine.py",
                   here.parents[2] / "engine" / "mohpdf_engine.py",
                   here.parents[2] / "source" / "engine" / "mohpdf_engine.py",
                   here.parents[2] / "v1-engine" / "mohpdf_engine.py",
                   Path.cwd() / "engine" / "mohpdf_engine.py"]
    for p in candidates:
        if p.is_file():
            return p
    raise DocumentError("缺少格式引擎 engine/mohpdf_engine.py；请保持发行目录完整")


def run_engine(args: list[str], timeout: int = 300) -> dict:
    script = engine_script()
    env = os.environ.copy()
    env["PYTHONUTF8"] = "1"
    env["PYTHONIOENCODING"] = "utf-8"
    env.setdefault("MOHPDF_APP_DIR", str(script.parent.parent))
    extra = {"creationflags": getattr(subprocess, "CREATE_NO_WINDOW", 0)} if os.name == "nt" else {}
    try:
        proc = subprocess.run([sys.executable, str(script), *args], input=None, capture_output=True,
                              timeout=timeout, env=env, **extra)
    except subprocess.TimeoutExpired as exc:
        raise DocumentError(f"格式引擎超时（{timeout} 秒）") from exc
    stdout = proc.stdout.decode("utf-8", "replace")
    stderr = proc.stderr.decode("utf-8", "replace")
    parsed = None
    for line in reversed(stdout.splitlines()):
        line = line.strip()
        if line.startswith("{"):
            try:
                parsed = json.loads(line)
                break
            except ValueError:
                continue
    if proc.returncode == 0 and parsed and parsed.get("ok") is not False:
        return parsed
    if parsed and parsed.get("error"):
        raise DocumentError(str(parsed["error"]))
    for line in reversed(stderr.splitlines()):
        if line.startswith("{"):
            try:
                err = json.loads(line)
                if err.get("error"):
                    raise DocumentError(str(err["error"]))
            except ValueError:
                pass
    raise DocumentError("格式引擎失败：" + (stderr or stdout).strip()[-500:])


def import_document(store: DocumentStore, path: Path, display_name: str | None = None) -> dict:
    """PDF 直接建会话；其他支持格式先转成 PDF，再进入同一个文档模型。"""
    src = Path(path)
    if src.suffix.lower() == ".pdf":
        return store.open_external(src, title=display_name or src.name)
    if src.suffix.lower() == ".ofd":
        # OFD（GB/T 33190）先渲染为 PDF，再进入同一套阅读 / 编辑 / 版本流程。
        tmp_ofd = store.uploads_dir / f"ofd-{uuid4().hex[:12]}.pdf"
        try:
            tmp_ofd.write_bytes(ofd_mod.ofd_to_pdf_bytes(src))
        except RuntimeError as exc:
            tmp_ofd.unlink(missing_ok=True)
            raise DocumentError(str(exc)) from exc
        try:
            return store.open_external(tmp_ofd, title=display_name or src.name)
        finally:
            tmp_ofd.unlink(missing_ok=True)
    tmp_pdf = store.uploads_dir / f"import-{uuid4().hex[:12]}.pdf"
    run_engine(["convert", "--input", str(src), "--output", str(tmp_pdf), "--to", "pdf"], timeout=300)
    meta = store.open_external(tmp_pdf, title=(display_name or src.name) + "（已转PDF）")
    tmp_pdf.unlink(missing_ok=True)
    return meta


def ocr_pdf_file(src: Path, out: Path, pages: str | None = None, dpi: int = 200,
                 engine: str = "auto", lang: str | None = None) -> dict:
    """把一份 PDF 文件 OCR 到新文件；供当前文档写回与批处理共用。"""
    chosen = str(engine or "auto").lower()
    tess = tooldiscovery.tesseract()
    if chosen in ("auto", "tesseract") and tess.get("available"):
        return ocr_mod.tesseract_pdf(src, out, pages=pages, dpi=dpi, lang=lang)
    if chosen == "tesseract":
        raise DocumentError("未检测到可用的 Tesseract 及语言包；请将 tesseract 放入 app/vendor/tools 或设置 MOHPDF_TESSERACT / MOHPDF_TESSDATA")
    if os.name != "nt":
        ocrmypdf = tooldiscovery.ocrmypdf()
        if not ocrmypdf:
            raise DocumentError("当前系统未发现 Tesseract 或 OCRmyPDF；请随包放置 Tesseract，或安装 OCRmyPDF（含语言包）后重试。")
        if chosen == "windows":
            raise DocumentError("Windows.Media.Ocr 仅在 Windows 上可用；请选择 Tesseract 或 OCRmyPDF")
        args = [ocrmypdf, "--skip-text", "--output-type", "pdf"]
        if lang:
            args += ["-l", str(lang)]
        if pages:
            args += ["--pages", pages]
        args += [str(src), str(out)]
        try:
            proc = subprocess.run(args, capture_output=True, timeout=300)
            if proc.returncode != 0 or not out.is_file():
                raise DocumentError("OCRmyPDF 失败：" + proc.stderr.decode("utf-8", "replace")[-300:])
            return {"ok": True, "output": str(out.resolve()), "ocr_lines": 0, "pages": None, "engine": "OCRmyPDF"}
        finally:
            pass
    args = ["ocr-searchable", "--input", str(src), "--output", str(out)]
    if pages:
        args += ["--pages", pages]
    args += ["--dpi", str(max(120, min(320, int(dpi))))]
    result = run_engine(args, timeout=300)
    return {"ok": True, "output": str(out.resolve()), "ocr_lines": result.get("ocr_lines", 0),
            "pages": result.get("pages", 0), "engine": result.get("engine", "Windows.Media.Ocr")}


def ocr_current(store: DocumentStore, doc_id: str, pages: str | None = None, dpi: int = 200,
                engine: str = "auto", lang: str | None = None) -> dict:
    """识别当前工作副本并写回为可撤销的新工作状态；原稿及已保存版本不变。"""
    working = store.working(doc_id)
    out = store.uploads_dir / f"ocr-{uuid4().hex[:12]}.pdf"
    try:
        result = ocr_pdf_file(working, out, pages=pages, dpi=dpi, engine=engine, lang=lang)
        store.apply_pdf_file(doc_id, "识别当前文档（OCR可搜索层）", out)
        # OCR writes back to the working copy; the UI needs the same rich
        # document shape as /info (pages, page_count, toc), not just metadata.
        document = store.info(doc_id)
        result = {k: v for k, v in result.items() if k != "output"}
        return {"ok": True, "document": document, **result}
    finally:
        out.unlink(missing_ok=True)


def _export_pdf_source(store: DocumentStore, doc_id: str, source: Path, fmt: str, pages: str | None = None,
                       dpi: int = 150, folder: str | None = None, target: str | None = None) -> dict:
    fmt = fmt.lower().strip().lstrip(".")
    if fmt not in {x["id"] for x in EXPORT_FORMATS}:
        raise DocumentError(f"当前界面未提供导出为 {fmt}")
    doc = store.meta(doc_id)
    stem = Path(doc["title"]).stem
    source = Path(source)
    if fmt in {"png", "jpg", "jpeg"}:
        explicit = Path(str(target)).expanduser() if target else None
        if explicit is not None and explicit.exists() and explicit.is_file():
            explicit = explicit.parent
        if explicit is not None and explicit.suffix.lower() in {".png", ".jpg", ".jpeg", ".webp", ".tif", ".tiff", ".bmp"}:
            explicit = explicit.with_suffix("")
        outdir = explicit if explicit is not None else store.output_path(folder, f"{stem}-{fmt}-{len(doc['versions']) + 1}", suffix="")
        outdir.mkdir(parents=True, exist_ok=True)
        args = ["convert", "--input", str(source), "--output", str(outdir), "--to", fmt, "--dpi", str(int(dpi))]
        if pages:
            args += ["--pages", pages]
        res = run_engine(args, timeout=240)
        return {"ok": True, "format": fmt, "output": str(outdir.resolve()), "files": res.get("files", []),
                "target": str(outdir.resolve()), "count": len(res.get("files", [])), "result": res}
    explicit = Path(str(target)).expanduser() if target else None
    if explicit is not None and explicit.exists() and explicit.is_dir():
        explicit = explicit / f"{stem}.{fmt}"
    out = explicit if explicit is not None else store.output_path(folder, f"{stem}.{fmt}", suffix="." + fmt)
    out.parent.mkdir(parents=True, exist_ok=True)
    if fmt == "ofd":
        try:
            data = ofd_mod.pdf_to_ofd_bytes(source.read_bytes())
        except RuntimeError as exc:
            raise DocumentError(str(exc)) from exc
        out.write_bytes(data)
        return {"ok": True, "format": "ofd", "output": str(out.resolve()), "files": [str(out.resolve())],
                "target": str(out.resolve()), "count": 1, "bytes": len(data)}
    args = ["convert", "--input", str(source), "--output", str(out), "--to", fmt, "--dpi", str(int(dpi))]
    if pages:
        args += ["--pages", pages]
    res = run_engine(args, timeout=300)
    files = res.get("files") or [str(out)]
    if fmt == "svg" and out.suffix.lower() != ".svg":
        files = res.get("files", [])
    # 对 svg 多页目录、pdf2docx 等，把实际产物统一返回。
    if fmt != "svg" and out.exists():
        files = [str(out.resolve())]
    return {"ok": True, "format": fmt, "output": str(out.resolve()), "files": files,
            "target": str(out.resolve()), "result": res}


def export_current(store: DocumentStore, doc_id: str, fmt: str, pages: str | None = None,
                   dpi: int = 150, folder: str | None = None, target: str | None = None) -> dict:
    return _export_pdf_source(store, doc_id, store.working(doc_id), fmt, pages, dpi, folder, target)


def export_version(store: DocumentStore, doc_id: str, fmt: str, version=None, pages: str | None = None,
                   dpi: int = 150, target: str | None = None) -> dict:
    """另存为指定版本为 PDF 或其他格式。version 为空/latest 用当前工作副本，
    否则取 versions 列表中的历史快照，不改变工作副本与当前版本。"""
    fmt = fmt.lower().strip().lstrip(".")
    is_latest = version in (None, "", "latest", "working", "current")
    if fmt == "pdf":
        doc = store.meta(doc_id)
        stem = Path(doc["title"]).stem
        number = None
        if is_latest:
            src = store.working(doc_id)
            default_name = f"{stem}-工作副本.pdf"
        else:
            try:
                number = int(version)
            except (TypeError, ValueError) as exc:
                raise DocumentError("版本号无效") from exc
            rec = next((v for v in doc.get("versions", []) if int(v.get("number", -1)) == number), None)
            if not rec:
                raise DocumentError("找不到该历史版本")
            src = store._version_path(doc, rec["path"])
            default_name = f"{stem}-v{number:03d}.pdf"
        explicit = Path(str(target)).expanduser() if target else None
        out = explicit if explicit is not None else store.output_path(None, default_name, suffix=".pdf")
        if out.exists() and out.is_dir():
            out = out / default_name
        out.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(src, out)
        result = {"ok": True, "format": "pdf", "output": str(out.resolve()), "files": [str(out.resolve())], "target": str(out.resolve()), "count": 1}
        if number is not None:
            result["version"] = number
        return result
    if is_latest:
        return export_current(store, doc_id, fmt, pages, dpi, None, target)
    if fmt not in {x["id"] for x in EXPORT_FORMATS}:
        raise DocumentError(f"当前界面未提供导出为 {fmt}")
    doc = store.meta(doc_id)
    try:
        number = int(version)
    except (TypeError, ValueError) as exc:
        raise DocumentError("版本号无效") from exc
    rec = next((v for v in doc.get("versions", []) if int(v.get("number", -1)) == number), None)
    if not rec:
        raise DocumentError("找不到该历史版本")
    src = store._version_path(doc, rec["path"])
    result = _export_pdf_source(store, doc_id, src, fmt, pages, dpi, None, target)
    result["version"] = number
    return result


def printers() -> list[dict]:
    """列出系统打印机：Windows 用 PowerShell/WMI，macOS/Linux 用 CUPS lpstat。"""
    if os.name != "nt":
        lpstat = shutil.which("lpstat")
        if not lpstat:
            return []
        try:
            proc = subprocess.run([lpstat, "-p"], capture_output=True, timeout=8)
            text = proc.stdout.decode("utf-8", "replace")
            names = [m.group(1) for line in text.splitlines() if (m := re.match(r"printer\s+(\S+)\s+", line))]
            default_name = ""
            try:
                d = subprocess.run([lpstat, "-d"], capture_output=True, timeout=5).stdout.decode("utf-8", "replace").strip()
                if ":" in d:
                    default_name = d.rsplit(":", 1)[1].strip()
            except Exception:
                pass
            return [{"name": name, "default": name == default_name or (not default_name and i == 0), "status": "CUPS"} for i, name in enumerate(names)]
        except Exception:
            return []
    if os.name != "nt":
        return []
    code = ("[Console]::OutputEncoding=[System.Text.UTF8Encoding]::new($false);"
            "Get-CimInstance Win32_Printer | Select-Object Name,Default,PrinterStatus | ConvertTo-Json -Compress")
    flags = getattr(subprocess, "CREATE_NO_WINDOW", 0)
    try:
        proc = subprocess.run(["powershell.exe", "-NoProfile", "-NonInteractive", "-Command", code],
                              capture_output=True, timeout=20, creationflags=flags)
        text = proc.stdout.decode("utf-8", "replace").strip()
        data = json.loads(text) if text else []
        if isinstance(data, dict):
            data = [data]
        return [{"name": str(x.get("Name", "")), "default": bool(x.get("Default")),
                 "status": str(x.get("PrinterStatus", ""))} for x in data if x.get("Name")]
    except Exception:
        return []


def print_document(store: DocumentStore, doc_id: str, printer: str | None = None, copies: int = 1,
                   pages: str | None = None, dry_run: bool = False) -> dict:
    """生成独立打印快照并通过操作系统打印处理器提交；不直接打开应用窗口。"""
    d = store.meta(doc_id)
    folder = store.exports_dir / "print-jobs"
    folder.mkdir(exist_ok=True)
    stamp = __import__("datetime").datetime.now().strftime("%Y%m%d-%H%M%S")
    snap = folder / f"{safe_name(Path(d['title']).stem)}-v{len(d['versions']):03d}-{stamp}.pdf"
    working = store.working(doc_id)
    copies = max(1, min(99, int(copies)))
    # 份数通过独立打印快照的重复页实现，不假定打印驱动支持 copies 参数。
    import pymupdf as fitz
    src = fitz.open(str(working))
    dst = fitz.open()
    try:
        selected: list[int] = []
        if pages:
            # 打印范围使用与导出相同的 1,3-5 语法。
            for token in pages.split(","):
                token = token.strip()
                if not token:
                    continue
                if "-" in token:
                    a, b = token.split("-", 1)
                    selected.extend(range(int(a) - 1, int(b)))
                else:
                    selected.append(int(token) - 1)
        else:
            selected = list(range(src.page_count))
        if not selected:
            raise DocumentError("未指定有效打印页")
        for _ in range(copies):
            for i in selected:
                if i < 0 or i >= src.page_count:
                    raise DocumentError("打印页码超出范围")
                dst.insert_pdf(src, from_page=i, to_page=i)
        logical_pages = copies * len(selected)
        dst.save(str(snap), garbage=3, deflate=True)
    finally:
        src.close()
        dst.close()
    available = printers()
    chosen = (printer or "").strip()
    if not chosen and available:
        default = next((p["name"] for p in available if p.get("default")), available[0]["name"])
        chosen = default
    base = {"ok": True, "prepared": str(snap.resolve()), "printer": chosen, "copies": copies,
            "available": available, "pages": pages or "全部",
            "page_count": logical_pages, "source_pages": len(selected),
            "bytes": snap.stat().st_size}
    if dry_run:
        return {**base, "dispatched": False, "dry_run": True,
                "message": "已生成独立打印快照（预检，未向打印机提交作业）"}
    if not available:
        raise DocumentError("系统没有可用打印机；可先保存版本或换台机器打印。")
    if not chosen:
        raise DocumentError("请选择打印机")
    try:
        if os.name == "nt":
            os.startfile(str(snap), "print" if not printer else "printto", None if not printer else f'"{chosen}"')
        else:
            lp = shutil.which("lp")
            if not lp:
                raise DocumentError("当前系统没有 CUPS lp 命令；打印快照已保存，可从系统打印对话框输出该 PDF。")
            proc = subprocess.run([lp, "-d", chosen, str(snap)], capture_output=True, timeout=30)
            if proc.returncode != 0:
                raise DocumentError("CUPS 打印提交失败：" + (proc.stderr or proc.stdout).decode("utf-8", "replace").strip()[:240])
    except OSError as exc:
        raise DocumentError(f"无法提交到系统打印队列：{exc}") from exc
    target = "Windows 打印处理器" if os.name == "nt" else "CUPS 打印队列"
    return {**base, "dispatched": True, "message": f"已交给{target}：{chosen}（快照含 {copies} 份，请到打印队列确认）"}


def reveal(path: str | Path) -> None:
    p = Path(path)
    if os.name == "nt":
        if p.is_file():
            subprocess.Popen(["explorer.exe", "/select,", str(p)])
        elif p.is_dir():
            os.startfile(str(p))
        else:
            raise DocumentError("路径不存在")
    elif sys.platform == "darwin":
        if not p.exists():
            raise DocumentError("路径不存在")
        subprocess.Popen(["open", "-R", str(p)] if p.is_file() else ["open", str(p)])
    else:
        if not p.exists():
            raise DocumentError("路径不存在")
        opener = shutil.which("xdg-open")
        if not opener:
            raise DocumentError("当前桌面环境没有 xdg-open；请手动打开所在文件夹：" + str(p if p.is_dir() else p.parent))
        subprocess.Popen([opener, str(p.parent if p.is_file() else p)], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
