"""版本对比：文本+版面差异，把旧版标出来并附差异明细。

算法归属本项目：按页提取行与包围盒，用 difflib.SequenceMatcher 对齐；旧版上的
删除/替换/版式移动用不同颜色圈注，新版新增用蓝色编号标记，文末附完整明细。
扫描件先在当前文档中 OCR，再比较；本模块不改动旧版原稿或工作副本。
"""
from __future__ import annotations

from difflib import SequenceMatcher
from pathlib import Path
from typing import Any
from uuid import uuid4

import pymupdf as fitz

from .core import DocumentError, DocumentStore, utcnow

RED = (0.86, 0.20, 0.15)
AMBER = (0.91, 0.48, 0.06)
BLUE = (0.12, 0.38, 0.86)
PURPLE = (0.48, 0.27, 0.74)
INK = (0.12, 0.15, 0.20)
MUTED = (0.37, 0.42, 0.49)

LABELS = {"removed": "删除", "changed": "修改", "added": "新增", "layout": "位置/版式变化"}
COLORS = {"removed": RED, "changed": AMBER, "added": BLUE, "layout": PURPLE}


def _page_lines(doc) -> list[list[dict]]:
    result = []
    for page in doc:
        lines = []
        data = page.get_text("dict")
        for block in data.get("blocks", []):
            if block.get("type") != 0:
                continue
            for line in block.get("lines", []):
                text = "".join(span.get("text", "") for span in line.get("spans", []))
                if not text.strip():
                    continue
                bbox = [float(v) for v in line["bbox"]]
                lines.append({"text": text.strip(), "raw": text, "norm": " ".join(text.split()),
                              "bbox": bbox, "height": max(1.0, bbox[3] - bbox[1])})
        result.append(lines)
    return result


def _changed_regions(old_page, new_page, dpi: int = 56) -> list[list[float]]:
    """Return coarse regions whose rendered pixels changed on otherwise equal text pages.

    The text diff is intentionally independent from rasterisation. This auxiliary
    check catches replaced logos, stamps, scans and drawing-only edits that have no
    text-layer counterpart. It is only called when the text layer matches.
    """
    try:
        from PIL import Image, ImageChops
        if (old_page.rotation != 0 or new_page.rotation != 0
                or abs(old_page.rect.width - new_page.rect.width) > 0.5
                or abs(old_page.rect.height - new_page.rect.height) > 0.5):
            return []
        a = old_page.get_pixmap(dpi=dpi, colorspace=fitz.csRGB, alpha=False)
        b = new_page.get_pixmap(dpi=dpi, colorspace=fitz.csRGB, alpha=False)
        if (a.width, a.height) != (b.width, b.height) or not a.width or not a.height:
            return []
        ia = Image.frombytes("RGB", (a.width, a.height), a.samples)
        ib = Image.frombytes("RGB", (b.width, b.height), b.samples)
        # Ignore sub-threshold resampling noise, then group changed pixels on a
        # coarse grid so two distant stamps are reported as two regions. Compare
        # per channel: a blue stamp replaced by a red one can have nearly equal
        # luminance and would disappear in a naive grayscale comparison.
        dr, dg, db = ImageChops.difference(ia, ib).split()
        mask = ImageChops.lighter(ImageChops.lighter(dr, dg), db).point(lambda value: 255 if value > 32 else 0)
        gw = min(96, a.width)
        gh = max(1, round(gw * a.height / a.width))
        grid = mask.resize((gw, gh), Image.Resampling.BOX).point(lambda value: 255 if value > 8 else 0)
        cells = grid.load()
        seen: set[tuple[int, int]] = set()
        regions: list[list[float]] = []
        for gy in range(gh):
            for gx in range(gw):
                if not cells[gx, gy] or (gx, gy) in seen:
                    continue
                stack = [(gx, gy)]
                seen.add((gx, gy))
                minx = maxx = gx
                miny = maxy = gy
                count = 0
                while stack:
                    x, y = stack.pop()
                    count += 1
                    minx, maxx, miny, maxy = min(minx, x), max(maxx, x), min(miny, y), max(maxy, y)
                    for nx in range(max(0, x - 1), min(gw, x + 2)):
                        for ny in range(max(0, y - 1), min(gh, y + 2)):
                            if cells[nx, ny] and (nx, ny) not in seen:
                                seen.add((nx, ny))
                                stack.append((nx, ny))
                if count < 1:
                    continue
                sx, sy = a.width / gw, a.height / gh
                # Pixel -> page points; leave a small breathing margin.
                pad = 3.0
                regions.append([max(0.0, minx * sx * 72 / dpi - pad),
                                max(0.0, miny * sy * 72 / dpi - pad),
                                min(old_page.rect.width, (maxx + 1) * sx * 72 / dpi + pad),
                                min(old_page.rect.height, (maxy + 1) * sy * 72 / dpi + pad)])
        # Merge tiny adjacent fragments before creating separate annotations.
        merged: list[list[float]] = []
        for r in sorted(regions, key=lambda value: (value[1], value[0])):
            for m in merged:
                if not (r[2] < m[0] - 4 or r[0] > m[2] + 4 or r[3] < m[1] - 4 or r[1] > m[3] + 4):
                    m[:] = [min(m[0], r[0]), min(m[1], r[1]), max(m[2], r[2]), max(m[3], r[3])]
                    break
            else:
                merged.append(r)
        return merged[:24]
    except Exception:
        return []


def _wrap(text: str, max_width: float, fontsize: float) -> list[str]:
    """按估算字宽折行，供内置 CJK 字体写报告页。"""
    if not text:
        return [""]
    out: list[str] = []
    for paragraph in text.replace("\r", "").split("\n"):
        cur = ""
        width = 0.0
        for ch in paragraph:
            w = fontsize if ord(ch) > 0x2E80 else fontsize * 0.56
            if cur and width + w > max_width:
                out.append(cur)
                cur, width = "", 0.0
            cur += ch
            width += w
        out.append(cur)
    return out or [""]


def diff_documents(old_bytes: bytes, new_bytes: bytes) -> tuple[list[dict], dict, list[dict]]:
    old_doc = fitz.open("pdf", old_bytes)
    new_doc = fitz.open("pdf", new_bytes)
    try:
        old_pages = _page_lines(old_doc)
        new_pages = _page_lines(new_doc)
        changes: list[dict] = []
        pages_changed: set[int] = set()
        pages_with_text_edits: set[int] = set()
        marker = 0

        def add(kind: str, pno: int, old_item: dict | None, new_item: dict | None,
                anchor_y: float | None = None, **extra):
            nonlocal marker
            marker += 1
            rec = {"id": marker, "page": pno, "type": kind,
                   "label": LABELS[kind], "old_text": old_item["text"] if old_item else "",
                   "new_text": new_item["text"] if new_item else "",
                   "old_bbox": old_item["bbox"] if old_item else None,
                   "new_bbox": new_item["bbox"] if new_item else None, **extra}
            if anchor_y is not None:
                rec["anchor_y"] = anchor_y
            changes.append(rec)
            pages_changed.add(pno)
            if kind != "layout":
                pages_with_text_edits.add(pno)

        for pno in range(max(len(old_pages), len(new_pages))):
            # Whole-page additions/removals are one meaningful change, rather
            # than dozens of line-level diff entries caused by page shifting.
            if pno >= len(old_pages):
                text = " / ".join(x["text"] for x in new_pages[pno])[:140]
                add("added", pno, None, {"text": ("新版新增整页：" + text).strip("："), "bbox": None},
                    scope="page_added")
                continue
            if pno >= len(new_pages):
                add("removed", pno, {"text": "新版已删除整页（旧版此页的全部内容）",
                                     "bbox": [24.0, 24.0, max(80.0, old_doc[pno].rect.width - 24.0),
                                              max(80.0, old_doc[pno].rect.height - 24.0)]}, None,
                    scope="page_removed")
                continue
            old = old_pages[pno] if pno < len(old_pages) else []
            new = new_pages[pno] if pno < len(new_pages) else []
            opg, npg = old_doc[pno], new_doc[pno]
            old_fmt = (round(opg.rect.width, 1), round(opg.rect.height, 1), opg.rotation)
            new_fmt = (round(npg.rect.width, 1), round(npg.rect.height, 1), npg.rotation)
            if old_fmt != new_fmt:
                add("layout", pno,
                    {"text": f"旧页面：{old_fmt[0]:g} × {old_fmt[1]:g} pt，旋转 {old_fmt[2]}°",
                     "bbox": [2.0, 2.0, max(3.0, opg.rect.width - 2.0), max(3.0, opg.rect.height - 2.0)]},
                    {"text": f"新页面：{new_fmt[0]:g} × {new_fmt[1]:g} pt，旋转 {new_fmt[2]}°",
                     "bbox": None}, scope="page_format")
            matcher = SequenceMatcher(None, [x["norm"] for x in old], [x["norm"] for x in new], autojunk=False)
            layout_candidates: list[tuple[dict, dict]] = []

            for tag, i1, i2, j1, j2 in matcher.get_opcodes():
                if tag == "equal":
                    for k in range(i2 - i1):
                        a, b = old[i1 + k], new[j1 + k]
                        if any(abs(a["bbox"][n] - b["bbox"][n]) > 4.0 for n in range(4)):
                            layout_candidates.append((a, b))
                elif tag == "delete":
                    for a in old[i1:i2]:
                        add("removed", pno, a, None)
                elif tag == "insert":
                    anchor = old[i1]["bbox"][1] if i1 < len(old) else None
                    for b in new[j1:j2]:
                        add("added", pno, None, b, anchor_y=anchor)
                elif tag == "replace":
                    old_part, new_part = old[i1:i2], new[j1:j2]
                    for k in range(max(len(old_part), len(new_part))):
                        a = old_part[k] if k < len(old_part) else None
                        b = new_part[k] if k < len(new_part) else None
                        if a and b:
                            add("changed", pno, a, b)
                        elif a:
                            add("removed", pno, a, None)
                        else:
                            anchor = old[i1]["bbox"][1] if i1 < len(old) else None
                            add("added", pno, None, b, anchor_y=anchor)

            # Filter flow-induced displacement. Inserting one paragraph pushes
            # every following line by the same offset; those lines did not move
            # independently and should not flood the report as layout changes.
            flow_dy = None
            if layout_candidates and pno in pages_with_text_edits:
                bins: dict[int, list[float]] = {}
                for a, b in layout_candidates:
                    dy = b["bbox"][1] - a["bbox"][1]
                    if abs(dy) > 4.0:
                        bins.setdefault(round(dy / 6.0), []).append(dy)
                if bins:
                    best = max(bins.values(), key=len)
                    if len(best) >= 2 and len(best) >= 0.55 * sum(map(len, bins.values())):
                        flow_dy = sum(best) / len(best)
            for a, b in layout_candidates:
                dy = b["bbox"][1] - a["bbox"][1]
                dx = b["bbox"][0] - a["bbox"][0]
                if flow_dy is not None and abs(dy - flow_dy) <= 6.0 and abs(dx) <= 4.0:
                    continue
                add("layout", pno, a, b, scope="text_moved")

            # Graphics-only revision: only on pages with matching text layers,
            # so reflowed text does not masquerade as changed pictures.
            if pno not in pages_changed:
                for region in _changed_regions(opg, npg):
                    add("layout", pno,
                        {"text": "旧版此处图形/图像/印章内容出现变化", "bbox": region},
                        {"text": "新版此处像素不同（文本层未变化）", "bbox": None},
                        scope="visual")
        summary = {k: sum(1 for c in changes if c["type"] == k) for k in ("removed", "changed", "added", "layout")}
        summary["total"] = len(changes)
        summary["pages_with_changes"] = len(pages_changed)
        summary["old_pages"] = len(old_pages)
        summary["new_pages"] = len(new_pages)
        summary["identical"] = not changes
        return changes, summary, old_pages
    finally:
        old_doc.close()
        new_doc.close()


def _draw_markers(doc: fitz.Document, changes: list[dict]) -> None:
    old_page_count = doc.page_count
    counters: dict[tuple[int, str], int] = {}

    def add_note(page, point, message: str, title: str, color) -> None:
        try:
            annot = page.add_text_annot(point, message, icon="Comment")
            annot.set_info(title="墨衡PDF 对比", subject=title)
            annot.set_colors(stroke=color)
            # Keep the popup note in the PDF, but do not paint a large sticky
            # icon over the marked text. The coloured callouts carry the UI.
            annot.set_flags(fitz.PDF_ANNOT_IS_NO_VIEW)
            annot.update()
        except Exception:
            pass

    def tag(page, x: float, y: float, text: str, color, size: float = 7.2) -> None:
        """Small filled label with the built-in CJK font (white on accent)."""
        width = fitz.get_text_length(text, fontname="china-s", fontsize=size) + 8
        rect = fitz.Rect(x, y - size - 1.5, x + width, y + 2.5)
        page.draw_rect(rect, color=color, fill=color, width=0.4, fill_opacity=0.96)
        page.insert_text((x + 4, y), text, fontname="china-s", fontsize=size, color=(1, 1, 1))

    def inline_text(page, rect, text: str, color) -> None:
        """Write the new wording into the marked area when it is a single line."""
        snippet = " ".join(str(text or "").split())
        if not snippet:
            return
        size = max(5.6, min(8.4, rect.height - 3.2))
        max_width = max(6.0, rect.width - 5.0)
        shortened = False
        while snippet and fitz.get_text_length(snippet, fontname="china-s", fontsize=size) > max_width:
            snippet = snippet[:-1]
            shortened = True
        if not snippet:
            return
        if shortened:
            while snippet and fitz.get_text_length(snippet + "…", fontname="china-s", fontsize=size) > max_width:
                snippet = snippet[:-1]
            snippet += "…"
        baseline = rect.y0 + (rect.height + size * 0.72) / 2
        page.insert_text((rect.x0 + 2.5, baseline), snippet, fontname="china-s", fontsize=size, color=color)

    for c in changes:
        pno = c["page"]
        if pno >= old_page_count:
            continue
        page = doc[pno]
        w, h = page.rect.width, page.rect.height
        kind = c["type"]
        color = COLORS[kind]
        key = (pno, kind)
        counters[key] = counters.get(key, 0) + 1
        num = counters[key]
        scope = c.get("scope", "")
        old_bbox = c.get("old_bbox")
        if old_bbox:
            x0, y0, x1, y1 = c["old_bbox"]
            rect = fitz.Rect(max(0, x0 - 1.5), max(0, y0 - 1.2), min(w, x1 + 1.5), min(h, y1 + 1.2))
            if kind == "layout":
                if scope == "page_format":
                    page.draw_rect(rect, color=color, width=1.8, stroke_opacity=0.95)
                    tag(page, 10, 19, f"版式变化 {num} · 页面设置已改变", color, 8)
                    add_note(page, (12, rect.y1 - 44),
                             f"页面设置变化：\n{c.get('old_text', '')}\n{c.get('new_text', '')}", "版式变化", color)
                elif scope == "visual":
                    page.draw_rect(rect, color=color, width=1.25, dashes="[4 2] 0",
                                   stroke_opacity=0.95, fill=color, fill_opacity=0.09)
                    tx = max(6.0, min(rect.x0, w - 190.0))
                    ty = rect.y0 - 3 if rect.y0 > 17 else min(h - 5, rect.y1 + 10)
                    tag(page, tx, ty, f"图形差异 {num} · 文本相同但图像不同", color, 7.1)
                    add_note(page, (rect.x0, rect.y0),
                             "新版此区域的图形、图片或印章与旧版不同；此处标出的是旧版位置。", "图形差异", color)
                else:
                    page.draw_rect(rect, color=color, width=1.05, dashes="[3 2] 0",
                                   stroke_opacity=0.95, fill=color, fill_opacity=0.07)
                    tx = min(w - 86.0, max(4.0, rect.x0 + 1.0))
                    ty = rect.y0 - 2.5 if rect.y0 > 15 else min(h - 5, rect.y1 + 9.5)
                    tag(page, tx, ty, f"↔ 位置变化 {num}", color, 6.8)
                    add_note(page, (rect.x0, rect.y0),
                             f"版面位置发生变化（内容相同）：\n旧位置：{c.get('old_text', '')}\n新位置位于新版对应页。", "位置/版式变化", color)
            else:
                page.draw_rect(rect, color=color, width=1.0, stroke_opacity=0.95,
                               fill=color, fill_opacity=0.19)
                if kind in ("removed", "changed"):
                    mid = (rect.y0 + rect.y1) / 2
                    page.draw_line((rect.x0, mid), (rect.x1, mid), color=color, width=1.05)
                    label = f"{'− 删除' if kind == 'removed' else '~ 修改'} {num}"
                    if kind == "changed" and c.get("new_text"):
                        fresh = " ".join(str(c["new_text"]).split())
                        label += " · 新：" + fresh[:30] + ("…" if len(fresh) > 30 else "")
                    if kind == "removed" and scope == "page_removed":
                        label = f"− 整页被新版删除 {num}"
                        tag(page, 12, 20, label, color, 8.2)
                    else:
                        tw = fitz.get_text_length(label, fontname="china-s", fontsize=7.1) + 10
                        if x1 + tw + 5 < w:
                            tag(page, x1 + 4, max(9.0, y1 - 1.0), label, color, 7.1)
                        elif rect.y0 > 15:
                            tag(page, max(4.0, min(rect.x0, w - tw - 4.0)), rect.y0 - 2.5, label, color, 7.1)
                    add_note(page, (max(2, x0), y0),
                             ("新版删除了这段内容。\n" if kind == "removed" else "内容已修改。\n") +
                             f"旧：{c['old_text']}" + (f"\n新：{c['new_text']}" if c["new_text"] else ""),
                             "删除" if kind == "removed" else "文本修改", color)
                if kind == "changed" and c["new_text"]:
                    message = f"旧：{c['old_text']}\n新：{c['new_text']}"
                    # The change popup above already includes both values; keep
                    # only one annotation per changed line.
        else:
            if scope == "page_added":
                continue
            # 新增内容只存在于新版：把新版中的文本包围盒映射回旧版页面，
            # 用蓝色虚线框圈出对应区域，并注明该处只有新版才有内容。
            placed = False
            nb = c.get("new_bbox")
            label = f"＋ 新增 {num} · 仅新版有此内容"
            if nb and nb[2] - nb[0] > 3 and nb[3] - nb[1] > 3 and nb[0] < w - 4 and nb[1] < h - 4:
                rx0, ry0 = max(2.0, nb[0] - 2.0), max(2.0, nb[1] - 2.0)
                rx1, ry1 = min(w - 2.0, nb[2] + 2.0), min(h - 2.0, nb[3] + 2.0)
                if rx1 - rx0 > 3 and ry1 - ry0 > 3:
                    target = fitz.Rect(rx0, ry0, rx1, ry1)
                    page.draw_rect(target, color=BLUE, width=1.1, dashes="[4 2] 0",
                                   stroke_opacity=0.95, fill=BLUE, fill_opacity=0.075)
                    tw = fitz.get_text_length(label, fontname="china-s", fontsize=7.1) + 10
                    tx = max(4.0, min(rx0, w - tw - 3.0))
                    ty = ry0 - 3.0 if ry0 > 15 else min(h - 5.0, ry1 + 10.0)
                    tag(page, tx, ty, label, BLUE, 7.1)
                    inline_text(page, target, c.get("new_text", ""), BLUE)
                    add_note(page, (rx0, ry0), f"新版新增内容（旧版此处没有）：\n{c['new_text']}", "新增内容", BLUE)
                    placed = True
            if not placed:
                y = c.get("anchor_y")
                if y is None:
                    y = h - 32
                y = max(18.0, min(h - 12, float(y) + 6 * ((num - 1) % 3)))
                label = f"＋ 新增 {num}（见报告）"
                tw = fitz.get_text_length(label, fontname="china-s", fontsize=7.1) + 10
                x0 = max(8.0, w - tw - 12.0)
                tag(page, x0, y, label, BLUE, 7.1)
                add_note(page, (x0, y - 10), f"新版新增内容（旧版此处没有）：\n{c['new_text']}", "新增内容", BLUE)


def _append_report(doc: fitz.Document, changes: list[dict], summary: dict, old_title: str, new_title: str,
                   old_page_count: int) -> None:
    width, height, margin = 595.0, 842.0, 42.0
    page = None
    y = 0.0

    def new_page(title: str = ""):
        nonlocal page, y
        page = doc.new_page(width=width, height=height)
        page.draw_rect(fitz.Rect(0, 0, width, 8), color=INK, fill=INK, width=0)
        if title:
            page.insert_text((margin, 46), title, fontname="china-s", fontsize=19, color=INK)
            y = 66.0
        else:
            y = 46.0

    def write(text: str, size: float = 9.5, color=INK, indent: float = 0.0, leading: float = 1.45):
        nonlocal page, y
        for line in _wrap(text, width - 2 * margin - indent, size):
            if y + size * leading > height - 42:
                new_page()
            page.insert_text((margin + indent, y), line, fontname="china-s", fontsize=size, color=color)
            y += size * leading

    new_page("墨衡 PDF · 文件对比报告")
    write(f"旧文档：{old_title}", 10.5, MUTED)
    write(f"新文档：{new_title}", 10.5, MUTED)
    write(f"生成时间：{utcnow()}", 9.0, MUTED)
    y += 8
    write("差异总览", 13, INK)
    if summary["identical"]:
        write("未发现文本或版面位置差异。", 11, BLUE)
    else:
        write(f"删除 {summary['removed']} 处  ·  修改 {summary['changed']} 处  ·  新增 {summary['added']} 处  ·  位置/版式变化 {summary['layout']} 处",
              10.5, INK)
        write(f"涉及旧版 {summary['pages_with_changes']} 页；旧版 {old_page_count} 页，新版 {summary['new_pages']} 页。",
              9.5, MUTED)
    y += 8
    # 图例
    lx = margin
    for kind in ("removed", "changed", "added", "layout"):
        color = COLORS[kind]
        page.draw_rect(fitz.Rect(lx, y - 8, lx + 10, y + 1), color=color, fill=color, width=0.5)
        text = LABELS[kind]
        page.insert_text((lx + 14, y), text, fontname="china-s", fontsize=9, color=color)
        lx += 84 if kind != "layout" else 130
    y += 9
    write("说明：旧版上的红=删除、橙=修改、蓝编号=新版新增、紫=位置/版式变化。修改处带批注气泡；扫描件请先 OCR 再比较。", 8.6, MUTED)
    y += 10
    write("差异明细", 13, INK)
    if not changes:
        write("两版一致，无需处理。", 10, MUTED)
    for c in changes:
        pno = c["page"] + 1
        color = COLORS[c["type"]]
        prefix = f"{pno:03d}  {c['type'][:1].upper()}{c['id']:03d}  [{LABELS[c['type']]}]  "
        if c["type"] == "added":
            if pno > old_page_count:
                prefix += f"新版第 {pno} 页（旧版没有对应页）"
            else:
                prefix += "旧版此处无对应文本"
            write(prefix, 9.2, color)
            write(f"＋ {c['new_text']}", 9.4, INK, indent=16)
        elif c["type"] == "layout":
            write(prefix, 9.2, color)
            write(c["old_text"], 9.4, INK, indent=16)
            if c["new_text"]:
                write(c["new_text"], 9.4, INK, indent=16)
        else:
            write(prefix, 9.2, color)
            write(f"− 旧：{c['old_text']}", 9.4, INK, indent=16)
            if c["new_text"]:
                write(f"＋ 新：{c['new_text']}", 9.4, INK, indent=16)
        y += 7
    page = None


def compare_documents(store: DocumentStore, old_id: str, new_id: str, title: str | None = None) -> dict:
    old_meta = store.meta(old_id)
    new_meta = store.meta(new_id)
    old_bytes = store.working(old_id).read_bytes()
    new_bytes = store.working(new_id).read_bytes()
    changes, summary, _ = diff_documents(old_bytes, new_bytes)
    annotated = fitz.open("pdf", old_bytes)
    try:
        old_count = annotated.page_count
        _draw_markers(annotated, changes)
        _append_report(annotated, changes, summary, old_meta["title"], new_meta["title"], old_count)
        tmp = store.uploads_dir / f"compare-{uuid4().hex[:12]}.pdf"
        annotated.save(str(tmp), garbage=3, deflate=True)
        marked_doc = store.open_external(tmp, title=title or f"{Path(old_meta['title']).stem}｜旧版标注")
        tmp.unlink(missing_ok=True)
        raw = store.meta(marked_doc["id"])
        raw["versions"][0]["label"] = "对比标注旧版"
        raw["last_action"] = f"对比 {new_meta['title']} 并标注旧版"
        store._write(raw)
    finally:
        annotated.close()
    kind_map = {"removed": "deleted", "changed": "modified", "added": "added", "layout": "moved"}
    summary["deleted"] = summary.get("removed", 0)
    summary["modified"] = summary.get("changed", 0)
    summary["moved"] = summary.get("layout", 0)
    differences = []
    for c in changes:
        kind = kind_map.get(c.get("type"), c.get("type", "changed"))
        if kind == "deleted":
            detail = "删除：" + str(c.get("old_text") or "")
        elif kind == "modified":
            detail = "旧：" + str(c.get("old_text") or "") + "　→　新：" + str(c.get("new_text") or "")
        elif kind == "added":
            detail = "新增：" + str(c.get("new_text") or "")
        else:
            detail = "版式移动：" + str(c.get("old_text") or "")
        differences.append({"page": c.get("page", 0), "kind": kind, "detail": detail,
                            "text": detail, "bbox": c.get("old_bbox"), "anchor_y": c.get("anchor_y"),
                            "scope": c.get("scope"), "old_text": c.get("old_text"), "new_text": c.get("new_text")})
    public_marked = store.public(marked_doc["id"])
    return {
        "ok": True, "old_id": old_id, "new_id": new_id,
        "old_title": old_meta["title"], "new_title": new_meta["title"],
        "summary": summary, "changes": changes, "generated_at": utcnow(),
        "annotated_doc": store.public(marked_doc["id"]),
        "note": "标注只写入新的旧版副本；旧工作副本与原始文件保持原样。",
        "total": len(changes),
        "changed_pages": sorted({int(c.get("page", 0)) for c in changes}),
        "differences": differences,
        "annotated_path": public_marked.get("working", ""),
        "created_at": utcnow(),
        "version_summary": {"deleted": summary.get("removed", 0), "modified": summary.get("changed", 0),
                            "added": summary.get("added", 0), "moved": summary.get("layout", 0)},
    }
