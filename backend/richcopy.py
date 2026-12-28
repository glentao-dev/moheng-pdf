"""墨衡 5.3 · 表格保真复制与图片区域复制。

设计参考：
- PyMuPDF 自带 find_tables()（https://github.com/pymupdf/PyMuPDF）；
- PyMuPDF PR #5085 的思路：没有表格线/边框等边缘来源的页面跳过昂贵的表格探测，
  避免普通文字页重复扫描；
- 复制结果同时提供 HTML <table>、TSV 纯文本与 PNG 图片，粘贴到 Word / Excel / WPS
  时优先使用 HTML/TSV 保持单元格、行列结构；区域没有表格时输出高分辨率 PNG。
"""
from __future__ import annotations

import base64
import html as html_lib
import re
from collections import Counter
from typing import Any

import pymupdf as fitz


def _has_table_edges(page) -> bool:
    """Cheap guard before find_tables(): most prose pages have no table edges."""
    try:
        drawings = page.get_drawings()
    except Exception:
        return True
    if len(drawings) < 4:
        return False
    edges = 0
    for drawing in drawings:
        items = drawing.get("items") or []
        for item in items:
            kind = item[0]
            if kind == "l":
                edges += 1
            elif kind == "re":
                rect = item[1]
                if rect.width > 4 or rect.height > 4:
                    edges += 1
        if edges >= 4:
            return True
    return edges >= 4


def _clean_matrix(matrix: list[list[Any]]) -> list[list[str]]:
    rows: list[list[str]] = []
    for row in matrix or []:
        cells = [re.sub(r"[ \t]+", " ", str(c if c is not None else "")).strip() for c in (row or [])]
        if cells:
            rows.append(cells)
    if not rows:
        return []
    width = max(len(r) for r in rows)
    for r in rows:
        r.extend([""] * (width - len(r)))
    return rows


def table_to_html(matrix: list[list[str]], page_no: int | None = None) -> str:
    if not matrix:
        return ""
    rows = []
    for ri, row in enumerate(matrix):
        tag = "th" if ri == 0 else "td"
        cells = "".join(f"<{tag} style=\"border:1px solid #999;padding:5px 8px;vertical-align:top\">{html_lib.escape(c).replace(chr(10), '<br>')}</{tag}>" for c in row)
        rows.append(f"<tr>{cells}</tr>")
    caption = f' data-page="{page_no}"' if page_no else ""
    return f'<table class="mohpdf-table" border="1" cellspacing="0" cellpadding="5" style="border-collapse:collapse;width:100%" {caption}>{"".join(rows)}</table>'


def table_to_tsv(matrix: list[list[str]]) -> str:
    return "\r\n".join("\t".join(re.sub(r"[\t\r\n]+", " ", c).strip() for c in row) for row in matrix)


def _prose_html(text: str) -> str:
    paragraphs = [p.strip() for p in re.split(r"\n\s*\n", text or "") if p.strip()]
    out: list[str] = []
    for para in paragraphs:
        lines = [html_lib.escape(line.strip()) for line in para.splitlines() if line.strip()]
        if lines:
            out.append("<p>" + "<br>".join(lines) + "</p>")
    return "".join(out)


def _extract_tables(page) -> list[dict[str, Any]]:
    if not _has_table_edges(page):
        return []
    tables: list[dict[str, Any]] = []
    try:
        finder = page.find_tables()
    except Exception:
        return tables
    for table in getattr(finder, "tables", []) or []:
        try:
            matrix = _clean_matrix(table.extract())
        except Exception:
            continue
        if not matrix or len(matrix) * len(matrix[0]) < 2:
            continue
        bbox = [float(v) for v in table.bbox]
        tables.append({"bbox": bbox, "matrix": matrix, "rows": len(matrix), "cols": len(matrix[0])})
    return tables


def page_rich(store, doc_id: str, index: int) -> dict[str, Any]:
    with store.opened(doc_id) as doc:
        if index < 0 or index >= doc.page_count:
            raise ValueError("页码超出范围")
        page = doc[index]
        rect = page.rect
        tables = _extract_tables(page)
        items: list[dict[str, Any]] = []
        for t in tables:
            items.append({"type": "table", "y": t["bbox"][1], "x": t["bbox"][0], "data": t})
        try:
            blocks = page.get_text("blocks", sort=True)
        except Exception:
            blocks = []
        for block in blocks:
            if len(block) < 7 or block[6] != 0:
                continue
            text = (block[4] or "").strip()
            if not text:
                continue
            bx0, by0, bx1, by1 = (float(block[0]), float(block[1]), float(block[2]), float(block[3]))
            cx, cy = (bx0 + bx1) / 2, (by0 + by1) / 2
            if any(t["bbox"][0] - 2 <= cx <= t["bbox"][2] + 2 and t["bbox"][1] - 2 <= cy <= t["bbox"][3] + 2 for t in tables):
                continue
            items.append({"type": "text", "y": by0, "x": bx0, "text": text})
        items.sort(key=lambda it: (round(it["y"], 1), round(it["x"], 1)))
        html_parts: list[str] = []
        plain_parts: list[str] = []
        tsv_parts: list[str] = []
        table_rows: list[dict[str, Any]] = []
        for it in items:
            if it["type"] == "table":
                data = it["data"]
                html_parts.append(table_to_html(data["matrix"], index + 1))
                tsv = table_to_tsv(data["matrix"])
                tsv_parts.append(tsv)
                plain_parts.append(tsv)
                table_rows.append({"page": index + 1, "bbox": data["bbox"], "rows": data["rows"], "cols": data["cols"], "html": table_to_html(data["matrix"], index + 1), "tsv": tsv})
            else:
                h = _prose_html(it["text"])
                if h:
                    html_parts.append(h)
                    plain_parts.append(it["text"])
        html = '<div class="mohpdf-rich-page" data-page="%d">%s</div>' % (index + 1, "".join(html_parts))
        text = "\n\n".join(plain_parts).strip()
        image_only = not bool(html_parts) and not bool(text)
        if image_only:
            html = ""
        return {
            "page": index + 1, "width": round(rect.width, 2), "height": round(rect.height, 2),
            "html": html, "text": text, "tsv": "\r\n\r\n".join(tsv_parts),
            "tables": table_rows, "table_count": len(table_rows), "has_text": bool(text),
            "image_only": image_only, "images": len(page.get_images(full=True)),
        }


def rich_document(store, doc_id: str, indices: list[int]) -> dict[str, Any]:
    meta = store.info(doc_id)
    pages: list[dict[str, Any]] = []
    html_sections: list[str] = []
    text_parts: list[str] = []
    tsv_parts: list[str] = []
    tables: list[dict[str, Any]] = []
    for i in indices:
        p = page_rich(store, doc_id, i)
        pages.append(p)
        if p["html"]:
            html_sections.append(p["html"])
        if p["text"]:
            text_parts.append(p["text"])
        if p["tsv"]:
            tsv_parts.append(p["tsv"])
        tables.extend(p["tables"])
    html = '<div class="mohpdf-rich-document">' + "".join(html_sections) + "</div>" if html_sections else ""
    return {
        "ok": True, "doc_id": doc_id, "title": meta.get("title", ""), "pages": pages,
        "page_numbers": [p["page"] for p in pages],
        "html": html, "text": "\n\n".join(text_parts), "tsv": "\r\n\r\n".join(tsv_parts),
        "tables": tables, "table_count": len(tables),
        "image_only": bool(pages) and all(p["image_only"] for p in pages),
    }


def copy_region(store, doc_id: str, index: int, rect_norm: list[float], dpi: int = 200) -> dict[str, Any]:
    if not isinstance(rect_norm, list) or len(rect_norm) != 4:
        raise ValueError("框选区域格式无效")
    x0, y0, x1, y1 = [max(0.0, min(1.0, float(v))) for v in rect_norm]
    if x1 - x0 < 0.006 or y1 - y0 < 0.006:
        raise ValueError("框选区域太小，请拖出更大的范围")
    with store.opened(doc_id) as doc:
        if index < 0 or index >= doc.page_count:
            raise ValueError("页码超出范围")
        page = doc[index]
        clip = fitz.Rect(x0 * page.rect.width, y0 * page.rect.height, x1 * page.rect.width, y1 * page.rect.height)
        pix = page.get_pixmap(clip=clip, dpi=max(96, min(300, int(dpi))), alpha=False)
        png = pix.tobytes("png")
        selected: list[dict[str, Any]] = []
        for t in _extract_tables(page):
            tb = t["bbox"]
            ix0, iy0, ix1, iy1 = max(tb[0], clip.x0), max(tb[1], clip.y0), min(tb[2], clip.x1), min(tb[3], clip.y1)
            overlap = max(0.0, ix1 - ix0) * max(0.0, iy1 - iy0)
            area = max(1.0, (tb[2] - tb[0]) * (tb[3] - tb[1]))
            cx, cy = (tb[0] + tb[2]) / 2, (tb[1] + tb[3]) / 2
            if overlap / area >= 0.45 or (clip.x0 <= cx <= clip.x1 and clip.y0 <= cy <= clip.y1):
                selected.append(t)
        if selected:
            html = "".join(table_to_html(t["matrix"], index + 1) for t in selected)
            tsv = "\r\n\r\n".join(table_to_tsv(t["matrix"]) for t in selected)
        else:
            html, tsv = "", ""
        return {
            "ok": True, "kind": "table" if selected else "image", "page": index + 1,
            "html": html, "text": tsv, "tsv": tsv, "tables": len(selected),
            "png_base64": base64.b64encode(png).decode("ascii"), "mime": "image/png",
            "width": pix.width, "height": pix.height, "bytes": len(png),
            "dpi": max(96, min(300, int(dpi))),
        }
