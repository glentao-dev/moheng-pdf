"""墨衡 PDF 5.9 · 拼版与版本转换后端（参考 PDF Tool 工具集补齐的缺失功能）。

- n_up：一张纸上拼 2 / 4 / 6 / 8 / 9 页（A4 / A3，可设横纵向、页边距、中缝、裁切标记）
- booklet：骑马钉小册子（自动补 4 的倍数空白页，按折页顺序排成双面拼版）
- convert_pdf_version：用 pikepdf 另存为 PDF 1.4 / 1.5 / 1.6 / 1.7 / 2.0（可选压缩流）
- pdfa：检测到本机 Ghostscript 时执行 PDF/A-2b 转换
输出均为导出目录中的新文件，不改变当前工作副本与原件。
"""
from __future__ import annotations

import os
import shutil
import subprocess
import tempfile
from pathlib import Path

import pymupdf as fitz

from .core import DocumentError, DocumentStore
from . import tooldiscovery

MM = 72.0 / 25.4
PAPER_MM = {"A4": (210.0, 297.0), "A3": (297.0, 420.0), "A5": (148.0, 210.0), "LETTER": (215.9, 279.4)}
GRIDS = {2: (2, 1), 4: (2, 2), 6: (3, 2), 8: (4, 2), 9: (3, 3)}


def _crop_marks(page, cell: fitz.Rect, color=(0.25, 0.25, 0.25), width=0.5, length=6.0) -> None:
    x0, y0, x1, y1 = cell
    for px, py, dx, dy in ((x0, y0, -1, -1), (x1, y0, 1, -1), (x0, y1, -1, 1), (x1, y1, 1, 1)):
        page.draw_line((px + dx * 2, py), (px + dx * (2 + length), py), color=color, width=width)
        page.draw_line((px, py + dy * 2), (px, py + dy * (2 + length)), color=color, width=width)


def impose(store: DocumentStore, doc_id: str, opt: dict) -> dict:
    mode = str(opt.get("mode") or "nup").lower()
    if mode not in ("nup", "booklet"):
        raise DocumentError("拼版模式应为 nup（多合一）或 booklet（骑马钉小册子）")
    paper = str(opt.get("paper") or "A4").upper()
    if paper not in PAPER_MM:
        raise DocumentError(f"未知纸张：{paper}")
    pw_mm, ph_mm = PAPER_MM[paper]
    margin = max(0.0, float(opt.get("margin_mm") if opt.get("margin_mm") is not None else 8.0)) * MM
    gutter = max(0.0, float(opt.get("gutter_mm") if opt.get("gutter_mm") is not None else 4.0)) * MM
    marks = bool(opt.get("marks", False))
    orientation = str(opt.get("orientation") or "auto").lower()
    compress = bool(opt.get("compress", False))

    folder = store.exports_dir / "impose"
    folder.mkdir(parents=True, exist_ok=True)
    stem = Path(str(store.meta(doc_id).get("title") or "文档")).stem
    from datetime import datetime
    stamp = datetime.now().strftime("%Y%m%d-%H%M%S")
    out_path = folder / f"{stem}-{mode}-{stamp}.pdf"

    src = store.open_pdf(store.working(doc_id))
    try:
        if src.needs_pass:
            raise DocumentError("文档受密码保护，无法拼版")
        n = src.page_count
        if n == 0:
            raise DocumentError("文档没有页面")
        out = fitz.open()
        try:
            if mode == "nup":
                per = int(opt.get("per_sheet") or 4)
                if per not in GRIDS:
                    raise DocumentError("每张页数仅支持 2 / 4 / 6 / 8 / 9")
                cols, rows = GRIDS[per]
                if orientation == "portrait":
                    sw, sh = pw_mm * MM, ph_mm * MM
                elif orientation == "landscape":
                    sw, sh = ph_mm * MM, pw_mm * MM
                else:
                    if cols >= rows:
                        sw, sh = ph_mm * MM, pw_mm * MM
                    else:
                        sw, sh = pw_mm * MM, ph_mm * MM
                if orientation == "auto" and cols > rows and sw < sh:
                    sw, sh = sh, sw
                cw = (sw - 2 * margin - (cols - 1) * gutter) / cols
                ch = (sh - 2 * margin - (rows - 1) * gutter) / rows
                if cw < 30 or ch < 30:
                    raise DocumentError("页边距 / 中缝过大，可用单元格过小")
                for start in range(0, n, per):
                    page = out.new_page(width=sw, height=sh)
                    for k in range(per):
                        idx = start + k
                        if idx >= n:
                            break
                        col, row = k % cols, k // cols
                        if col >= cols or row >= rows:
                            continue
                        x0 = margin + col * (cw + gutter)
                        y0 = margin + row * (ch + gutter)
                        cell = fitz.Rect(x0, y0, x0 + cw, y0 + ch)
                        page.show_pdf_page(cell, src, idx, keep_proportion=True)
                        if marks:
                            _crop_marks(page, cell)
                sheets = out.page_count
            else:
                total = ((n + 3) // 4) * 4
                sheet_cnt = total // 4
                if orientation == "portrait":
                    sw, sh = pw_mm * MM, ph_mm * MM
                else:
                    sw, sh = ph_mm * MM, pw_mm * MM
                cw = (sw - 2 * margin - gutter) / 2
                ch = sh - 2 * margin
                if cw < 30 or ch < 30:
                    raise DocumentError("页边距 / 中缝过大，可用区域过小")

                def side(left_pno: int, right_pno: int):
                    page = out.new_page(width=sw, height=sh)
                    for cell_x, pno in ((margin, left_pno), (margin + cw + gutter, right_pno)):
                        cell = fitz.Rect(cell_x, margin, cell_x + cw, margin + ch)
                        if 1 <= pno <= n:
                            page.show_pdf_page(cell, src, pno - 1, keep_proportion=True)
                        if marks:
                            _crop_marks(page, cell)

                for i in range(sheet_cnt):
                    front_left = total - 2 * i
                    front_right = 1 + 2 * i
                    back_left = 2 + 2 * i
                    back_right = total - 1 - 2 * i
                    side(front_left, front_right)
                    side(back_left, back_right)
                sheets = out.page_count
            save_kw = dict(garbage=3, deflate=True)
            if compress:
                save_kw["deflate_images"] = True
                save_kw["deflate_fonts"] = True
                save_kw["clean"] = True
            out.save(str(out_path), **save_kw)
        finally:
            out.close()
    finally:
        src.close()
    if mode == "nup":
        msg = f"已完成 {int(opt.get('per_sheet') or 4)} 合 1 拼版：{n} 页 → {sheets} 张 {paper}（{'横向' if orientation in ('landscape','auto') else '纵向'}）"
    else:
        msg = f"已完成骑马钉小册子拼版：{n} 页 → {sheets} 面 {paper} 折页（自动补空白至 {((n + 3) // 4) * 4} 页）"
    return {"ok": True, "output": str(out_path.resolve()), "pages": n, "sheets": sheets, "mode": mode, "message": msg}


def find_ghostscript() -> str | None:
    tool = tooldiscovery.ghostscript()
    return str(tool.get("path") or "") or None


def convert_file_version(src: str | Path, dst: str | Path, version: str = "1.7", compress: bool = True) -> dict:
    """把任意 PDF 文件另存为指定 PDF 版本或 PDF/A-2b；不绑定文档会话，供批处理复用。"""
    ver = str(version or "1.7").lower()
    if ver not in ("1.4", "1.5", "1.6", "1.7", "2.0", "pdfa-2b"):
        raise DocumentError("目标版本仅支持 1.4 / 1.5 / 1.6 / 1.7 / 2.0 / pdfa-2b")
    src, dst = Path(src), Path(dst)
    dst.parent.mkdir(parents=True, exist_ok=True)
    if ver == "pdfa-2b":
        gs = find_ghostscript()
        if not gs:
            raise DocumentError("未检测到 Ghostscript（gswin64c.exe）；请随包放置于 app/vendor/tools/gs，或设置环境变量 MOHPDF_GS 后再试 PDF/A 转换")
        defs = Path(gs).resolve().parent.parent / "lib" / "PDFA_def.ps"
        gs_home = Path(gs).resolve().parent.parent
        icc_dir = gs_home / "iccprofiles"
        cmd = [gs, "-dBATCH", "-dNOPAUSE", "-dQUIET", "-sDEVICE=pdfwrite", "-dPDFA=2", "-dPDFACompatibilityPolicy=1",
               "-sColorConversionStrategy=RGB", "--permit-file-read=srgb.icc", "--permit-file-read=./srgb.icc", f"-sOutputFile={dst}"]
        # PDFA_def.ps 是 Ghostscript 的输入前缀文件（不是 -sPDFA_def 参数）。
        if defs.is_file():
            cmd.append(str(defs))
        cmd.append(str(src))
        # GS 的 PDFA_def.ps 用相对路径读取 srgb.icc；以 iccprofiles 为工作目录。
        proc = subprocess.run(cmd, capture_output=True, timeout=300, cwd=str(icc_dir if icc_dir.is_dir() else gs_home))
        if proc.returncode != 0 or not dst.is_file():
            dst.unlink(missing_ok=True)
            err = (proc.stderr or proc.stdout or b"").decode("utf-8", "replace").strip()[:300]
            raise DocumentError("Ghostscript 转换 PDF/A-2b 失败：" + err)
        return {"ok": True, "output": str(dst.resolve()), "version": "pdfa-2b", "pdf_a": "2b",
                "engine": "Ghostscript", "bytes": dst.stat().st_size}
    try:
        import pikepdf  # type: ignore
    except Exception as exc:
        raise DocumentError(f"转换 PDF 版本需要 pikepdf：{exc}") from exc
    try:
        with pikepdf.open(str(src)) as pdf:
            kwargs = {"force_version": ver, "compress_streams": bool(compress)}
            try:
                pdf.save(str(dst), **kwargs)
            except TypeError:
                pdf.save(str(dst), min_version=ver)
    except Exception as exc:
        dst.unlink(missing_ok=True)
        raise DocumentError(f"转换 PDF {ver} 失败：{exc}") from exc
    return {"ok": True, "output": str(dst.resolve()), "version": ver, "compress": bool(compress),
            "engine": "pikepdf/qpdf", "bytes": dst.stat().st_size}


def convert_version(store: DocumentStore, doc_id: str, opt: dict) -> dict:
    ver = str(opt.get("version") or "1.7").lower()
    if ver not in ("1.4", "1.5", "1.6", "1.7", "2.0", "pdfa-2b"):
        raise DocumentError("目标版本仅支持 1.4 / 1.5 / 1.6 / 1.7 / 2.0 / pdfa-2b")
    compress = bool(opt.get("compress", True))
    meta = store.meta(doc_id)
    stem = Path(str(meta.get("title") or "文档")).stem
    folder = store.exports_dir / "versions"
    folder.mkdir(parents=True, exist_ok=True)
    from datetime import datetime
    stamp = datetime.now().strftime("%Y%m%d-%H%M%S")
    out_path = folder / f"{stem}-PDF{ver}-{stamp}.pdf"
    working = store.working(doc_id)
    result = convert_file_version(working, out_path, ver, compress)
    result["message"] = (f"已用 Ghostscript 生成 PDF/A-2b 副本：{out_path.name}" if ver == "pdfa-2b"
                         else f"已另存为 PDF {ver} 副本：{out_path.name}" + ("（已压缩流）" if compress else ""))
    return result
