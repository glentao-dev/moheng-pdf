"""墨衡 PDF 6.0 · 本地可搜索 OCR 适配器（Tesseract 优先，Windows OCR 回退）。

只添加不可见文字层，保留原始扫描图；所有识别都在本机完成。
"""
from __future__ import annotations

from pathlib import Path
from typing import Any
import os
import re
import subprocess
import tempfile

import pymupdf as fitz

from . import tooldiscovery
from .core import DocumentError

_NO_WINDOW = {"creationflags": getattr(subprocess, "CREATE_NO_WINDOW", 0)} if os.name == "nt" else {}
_CJK = r"\u3000-\u303f\u3400-\u9fff\uf900-\ufaff\uff00-\uffef"


def _parse_pages(spec: str | None, total: int) -> list[int]:
    raw = str(spec or "all").strip().lower()
    if not raw or raw == "all":
        return list(range(1, total + 1))
    picked: list[int] = []
    for token in raw.split(","):
        token = token.strip()
        if not token:
            continue
        try:
            if "-" in token:
                a, b = [int(x) for x in token.split("-", 1)]
                if a > b:
                    a, b = b, a
                seq = range(a, b + 1)
            else:
                seq = [int(token)]
        except ValueError as exc:
            raise DocumentError("OCR 页码范围格式无效，例如 1-3,5") from exc
        for n in seq:
            if 1 <= n <= total and n not in picked:
                picked.append(n)
    if not picked:
        raise DocumentError("OCR 页码范围没有选中任何页面")
    return picked


def _clean_ocr_text(text: str) -> str:
    text = re.sub(r"\s+", " ", text).strip()
    text = re.sub(rf"(?<=[{_CJK}])\s+(?=[{_CJK}])", "", text)
    text = re.sub(rf"\s+(?=[{_CJK}])|(?<=[{_CJK}])\s+", "", text)
    # Tesseract 偶尔把短英文单词/数字逐字拆开。
    for _ in range(2):
        text = re.sub(r"(?<![A-Za-z0-9])([A-Za-z0-9])\s+(?=[A-Za-z0-9](?![A-Za-z0-9]))", r"\1", text)
    return text


def _font_name(lang: str) -> str:
    if "jpn" in lang or "japan" in lang:
        return "japan"
    if "kor" in lang or "korea" in lang:
        return "korea"
    if "chi_tra" in lang or "cht" in lang:
        return "china-t"
    if "chi_sim" in lang or "chinese" in lang:
        return "china-s"
    return "china-s" if any(k in lang for k in ("chi", "jpn", "kor")) else "helv"


def _resolve_languages(langs: str | None, available: list[str]) -> str:
    requested = [x.strip() for x in str(langs or "chi_sim+eng").replace(",", "+").split("+") if x.strip()]
    usable = [x for x in requested if x in available]
    if not usable:
        usable = ["chi_sim", "eng"] if "chi_sim" in available else (["eng"] if "eng" in available else available[:1])
    if not usable:
        raise DocumentError("Tesseract 缺少可用语言包（至少需要 eng.traineddata）")
    return "+".join(usable)


def _tesseract_lines(exe: Path, tessdata: Path, png: Path, base: Path, lang: str, psm: int, timeout: int) -> list[dict[str, Any]]:
    args = [str(exe), str(png), str(base), "-l", lang, "--tessdata-dir", str(tessdata), "--psm", str(psm), "tsv"]
    env = os.environ.copy()
    env.setdefault("OMP_THREAD_LIMIT", "1")
    try:
        proc = subprocess.run(args, capture_output=True, timeout=timeout, env=env, **_NO_WINDOW)
    except subprocess.TimeoutExpired as exc:
        raise DocumentError(f"Tesseract 识别超时（{timeout} 秒）") from exc
    tsv = base.with_suffix(".tsv")
    if proc.returncode != 0 or not tsv.is_file():
        detail = (proc.stderr or proc.stdout or b"").decode("utf-8", "replace").strip().splitlines()
        raise DocumentError("Tesseract 识别失败：" + (detail[-1][:240] if detail else f"exit {proc.returncode}"))
    text = tsv.read_text(encoding="utf-8", errors="replace")
    lines: dict[tuple[int, int, int, int], dict[str, Any]] = {}
    for row in text.splitlines()[1:]:
        cols = row.split("\t")
        if len(cols) < 12:
            continue
        try:
            level = int(cols[0])
            if level != 5:
                continue
            conf = float(cols[10])
            word = cols[11].strip()
            if not word or conf < 0:
                continue
            key = (int(cols[1]), int(cols[2]), int(cols[3]), int(cols[4]))
            x, y, w, h = [int(float(v)) for v in cols[6:10]]
            item = lines.setdefault(key, {"words": [], "x0": x, "y0": y, "x1": x + w, "y1": y + h})
            item["words"].append((x, word))
            item["x0"] = min(item["x0"], x)
            item["y0"] = min(item["y0"], y)
            item["x1"] = max(item["x1"], x + w)
            item["y1"] = max(item["y1"], y + h)
        except (ValueError, IndexError):
            continue
    out: list[dict[str, Any]] = []
    for key in sorted(lines, key=lambda k: (k[1], k[2], k[3])):
        item = lines[key]
        item["text"] = _clean_ocr_text(" ".join(w for _, w in sorted(item["words"])))
        if item["text"]:
            out.append(item)
    return out


def tesseract_pdf(src: str | Path, dst: str | Path, *, pages: str | None = None, dpi: int = 220,
                  lang: str | None = None, psm: int = 3, timeout_per_page: int = 150) -> dict[str, Any]:
    """用本机 Tesseract 为 PDF 写入不可见可搜索层，输出新文件。"""
    tool = tooldiscovery.tesseract()
    if not tool.get("available"):
        raise DocumentError("未检测到可用的 Tesseract 及语言包；请将 tesseract 放入 app/vendor/tools 或设置 MOHPDF_TESSERACT / MOHPDF_TESSDATA")
    exe, tessdata = Path(tool["path"]), Path(tool["tessdata"])
    use_lang = _resolve_languages(lang, list(tool.get("languages") or []))
    src, dst = Path(src), Path(dst)
    dst.parent.mkdir(parents=True, exist_ok=True)
    doc = fitz.open(str(src))
    added = 0
    chosen_pages: list[int] = []
    try:
        if doc.needs_pass:
            raise DocumentError("文档受密码保护，请先解锁后再 OCR")
        chosen = _parse_pages(pages, doc.page_count)
        dpi = max(120, min(400, int(dpi or 220)))
        for pno in chosen:
            page = doc[pno - 1]
            zoom = min(dpi / 72.0, 4200.0 / max(page.rect.width, page.rect.height, 1.0))
            pix = page.get_pixmap(matrix=fitz.Matrix(zoom, zoom), colorspace=fitz.csRGB, alpha=False)
            with tempfile.TemporaryDirectory(prefix="mohpdf-tess-") as td:
                png = Path(td) / "page.png"
                base = Path(td) / "ocr"
                pix.save(str(png))
                lines = _tesseract_lines(exe, tessdata, png, base, use_lang, psm, timeout_per_page)
            sx = page.rect.width / max(1, pix.width)
            sy = page.rect.height / max(1, pix.height)
            fontname = _font_name(use_lang)
            for line in lines:
                text = line["text"]
                x0, y0, x1, y1 = line["x0"], line["y0"], line["x1"], line["y1"]
                fs = max(4.0, (y1 - y0) * sy * 0.78)
                try:
                    page.insert_text((x0 * sx, y1 * sy - fs * 0.16), text, fontname=fontname,
                                     fontsize=fs, render_mode=3, overlay=True)
                    added += 1
                except Exception:
                    # 个别语言/字符超出内置字体覆盖范围时，整行跳过而不是破坏原图。
                    continue
            chosen_pages.append(pno)
        doc.save(str(dst), garbage=3, deflate=True)
    finally:
        doc.close()
    return {"ok": True, "output": str(dst.resolve()), "ocr_lines": added, "pages": len(chosen_pages),
            "engine": f"Tesseract + PyMuPDF", "languages": use_lang.split("+"), "dpi": dpi}


__all__ = ["tesseract_pdf"]
