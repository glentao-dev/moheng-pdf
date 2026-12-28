"""当前 PDF 的页面模型：查看、选字几何、页面编辑、合并与文本叠加。"""
from __future__ import annotations

from pathlib import Path
from uuid import uuid4
from typing import Any
import os

import pymupdf as fitz

from .core import DocumentError, DocumentStore

# ── 字体方案：中文族优先使用系统字体（宋/黑/楷/仿宋/雅黑/等线），缺少时回退内置 CJK 字体。
# 每个真实字体文件固定使用一个别名（F0…F7），避免同一页复用别名造成字体串用。
_SYS_FONTS = {
    "song": {"regular": (r"C:\Windows\Fonts\simsun.ttc", "F0"), "bold": None},
    "hei": {"regular": (r"C:\Windows\Fonts\simhei.ttf", "F1"), "bold": None},
    "kai": {"regular": (r"C:\Windows\Fonts\simkai.ttf", "F2"), "bold": None},
    "fang": {"regular": (r"C:\Windows\Fonts\simfang.ttf", "F3"), "bold": None},
    "yahei": {"regular": (r"C:\Windows\Fonts\msyh.ttc", "F4"), "bold": (r"C:\Windows\Fonts\msyhbd.ttc", "F6")},
    "deng": {"regular": (r"C:\Windows\Fonts\Deng.ttf", "F5"), "bold": (r"C:\Windows\Fonts\Dengb.ttf", "F7")},
}
_LATIN_BUILTIN = {
    "helv": ("helv", "hebo", "heit", "hebi"),
    "tiro": ("tiro", "tibo", "tiit", "tibi"),
    "cour": ("cour", "cobo", "coit", "cobi"),
}
FONT_FAMILIES = [
    {"id": "song", "label": "宋体"},
    {"id": "hei", "label": "黑体"},
    {"id": "kai", "label": "楷体"},
    {"id": "fang", "label": "仿宋"},
    {"id": "yahei", "label": "微软雅黑"},
    {"id": "deng", "label": "等线"},
    {"id": "helv", "label": "西文无衬线 Helvetica"},
    {"id": "tiro", "label": "西文衬线 Times"},
    {"id": "cour", "label": "西文等宽 Courier"},
]


def has_cjk(text: str) -> bool:
    return any(ord(ch) >= 0x2E80 for ch in (text or ""))


def font_plan(family: str = "song", bold: bool = False, italic: bool = False, text: str = "") -> tuple[str, str | None, bool]:
    """返回 (fontname, fontfile_or_None, simulate_bold)。"""
    fam = (family or "song").strip().lower()
    if fam in _LATIN_BUILTIN:
        if has_cjk(text):
            fam = "hei"
        else:
            names = _LATIN_BUILTIN[fam]
            idx = (1 if bold else 0) + (2 if italic else 0)
            return names[idx], None, False
    if fam not in _SYS_FONTS:
        fam = "song"
    spec = _SYS_FONTS[fam]
    entry = None
    sim_bold = False
    if bold and spec.get("bold"):
        entry = spec["bold"]
    else:
        entry = spec["regular"]
        sim_bold = bool(bold)
    path, alias = entry
    if not path or not os.path.isfile(path):
        return ("china-ss" if fam == "hei" else "china-s"), None, False
    return alias, path, sim_bold


def measure_text(text: str, family: str = "song", bold: bool = False, italic: bool = False, size: float = 12.0) -> float:
    if not text:
        return 0.0
    alias, fontfile, _ = font_plan(family, bold, italic, text)
    try:
        f = fitz.Font(fontfile=fontfile) if fontfile else fitz.Font(alias)
        return float(f.text_length(text, fontsize=size))
    except Exception:
        return len(text) * size * 0.62


def _check_indices(indices: list[int], count: int, allow_empty: bool = False) -> list[int]:
    if not isinstance(indices, list):
        raise DocumentError("页索引应为数组")
    cleaned: list[int] = []
    for raw in indices:
        if isinstance(raw, bool) or not isinstance(raw, (int, float, str)):
            raise DocumentError("页索引包含无效值")
        try:
            i = int(raw)
        except (TypeError, ValueError) as exc:
            raise DocumentError("页索引应为整数") from exc
        if i != raw and not isinstance(raw, str):
            raise DocumentError("页索引应为整数")
        if i < 0 or i >= count:
            raise DocumentError(f"页索引越界：{raw}")
        if i not in cleaned:
            cleaned.append(i)
    if not cleaned and not allow_empty:
        raise DocumentError("请至少选择一页")
    return cleaned


def layout_page(store: DocumentStore, doc_id: str, index: int) -> dict:
    with store.opened(doc_id) as doc:
        if index < 0 or index >= doc.page_count:
            raise DocumentError("页码超出范围")
        page = doc[index]
        rect = page.rect
        spans: list[dict[str, Any]] = []
        data = page.get_text("dict")
        for block in data.get("blocks", []):
            if block.get("type") != 0:
                continue
            for line in block.get("lines", []):
                direction = line.get("dir", (1, 0))
                for span in line.get("spans", []):
                    text = span.get("text", "")
                    if not text.strip():
                        continue
                    x0, y0, x1, y1 = span["bbox"]
                    x0 = max(0.0, min(rect.width, x0))
                    x1 = max(0.0, min(rect.width, x1))
                    y0 = max(0.0, min(rect.height, y0))
                    y1 = max(0.0, min(rect.height, y1))
                    if x1 - x0 < 0.15 or y1 - y0 < 0.15:
                        continue
                    spans.append({
                        "text": text,
                        "x": x0 / rect.width * 100, "y": y0 / rect.height * 100,
                        "w": (x1 - x0) / rect.width * 100, "h": (y1 - y0) / rect.height * 100,
                        "size": span.get("size", 10.0) / rect.width,
                        "horizontal": abs(direction[0]) > 0.99,
                    })
        spans.sort(key=lambda s: (round(s["y"], 2), s["x"]))
        return {"index": index, "page_count": doc.page_count, "width": rect.width, "height": rect.height,
                "rotation": page.rotation % 360, "spans": spans, "has_text": bool(spans)}


def render_png(store: DocumentStore, doc_id: str, index: int, dpi: int = 144) -> bytes:
    dpi = max(48, min(300, int(dpi)))
    with store.opened(doc_id) as doc:
        if index < 0 or index >= doc.page_count:
            raise DocumentError("页码超出范围")
        pix = doc[index].get_pixmap(dpi=dpi, alpha=False, colorspace=fitz.csRGB)
        return pix.tobytes("png")


def reorder(store: DocumentStore, doc_id: str, order: list[int]) -> dict:
    with store.opened(doc_id) as doc:
        count = doc.page_count
        clean = [int(i) for i in order]
        if len(clean) != count or sorted(clean) != list(range(count)):
            raise DocumentError("新顺序必须是全部页面索引的一个排列")
    return store.mutate(doc_id, "调整页面顺序", lambda doc: doc.select(clean))


def delete_pages(store: DocumentStore, doc_id: str, indices: list[int]) -> dict:
    with store.opened(doc_id) as doc:
        count = doc.page_count
        clean = _check_indices(indices, count)
        if len(clean) >= count:
            raise DocumentError("文档至少要保留一页")

    def op(doc):
        for i in sorted(clean, reverse=True):
            doc.delete_page(i)

    return store.mutate(doc_id, f"删除 {len(clean)} 页", op)


def rotate_pages(store: DocumentStore, doc_id: str, indices: list[int], angle: int) -> dict:
    if angle not in (-90, 90, 180, 270, -180, -270):
        raise DocumentError("旋转角度仅支持 90/180/270")
    with store.opened(doc_id) as doc:
        clean = _check_indices(indices, doc.page_count)

    def op(doc):
        for i in clean:
            page = doc[i]
            page.set_rotation((page.rotation + angle) % 360)

    return store.mutate(doc_id, f"旋转 {len(clean)} 页 {angle}°", op)


def duplicate_pages(store: DocumentStore, doc_id: str, indices: list[int]) -> dict:
    with store.opened(doc_id) as doc:
        clean = _check_indices(indices, doc.page_count)

    def op(doc):
        snapshot = fitz.open("pdf", doc.tobytes())
        try:
            for i in clean:
                doc.insert_pdf(snapshot, from_page=i, to_page=i)
        finally:
            snapshot.close()

    return store.mutate(doc_id, f"复制 {len(clean)} 页", op)


def insert_blank(store: DocumentStore, doc_id: str, index: int, width: float = 595.0, height: float = 842.0) -> dict:
    width = max(100.0, min(5000.0, float(width)))
    height = max(100.0, min(5000.0, float(height)))

    def op(doc):
        pos = max(0, min(int(index), doc.page_count))
        doc.new_page(pno=pos, width=width, height=height)

    return store.mutate(doc_id, "插入空白页", op)


def extract_pages(store: DocumentStore, doc_id: str, indices: list[int], target: str | None = None) -> dict:
    with store.opened(doc_id) as doc:
        clean = _check_indices(indices, doc.page_count)
        output = store.output_path(target, f"{Path(store.meta(doc_id)['title']).stem}-提取页.pdf")
        new = fitz.open()
        try:
            for i in sorted(clean):
                new.insert_pdf(doc, from_page=i, to_page=i)
            new.save(str(output), garbage=3, deflate=True)
        finally:
            new.close()
    return {"output": str(output.resolve()), "pages": len(clean), "count": len(clean)}


def insert_pages(store: DocumentStore, doc_id: str, source_id: str, indices: list[int] | None, position: int) -> dict:
    """把另一个已打开文档的选中页，插入当前工作副本的指定位置。"""
    with store.opened(source_id) as source:
        selected = _check_indices(indices or list(range(source.page_count)), source.page_count)
        snapshot = fitz.open("pdf", source.tobytes())
    with store.opened(doc_id) as doc:
        pos = max(0, min(int(position), doc.page_count))

        def op(doc):
            try:
                for k, i in enumerate(selected):
                    doc.insert_pdf(snapshot, from_page=i, to_page=i, start_at=pos + k)
            finally:
                snapshot.close()

        result = store.mutate(doc_id, f"插入 {len(selected)} 页", op)
    return result


def add_text(store: DocumentStore, doc_id: str, index: int, x: float, y: float, text: str,
             size: float = 14.0, color: str = "#B23A2B", font: str = "song", bold: bool = False,
             italic: bool = False, underline: bool = False, rotate: int = 0, align: str = "left",
             line_height: float = 1.45) -> dict:
    """在页面上叠加（键入）文字：支持字体族、字号、颜色、粗体、下划线、对齐与 0/90/180/270° 方向。"""
    text = (text or "").strip()
    if not text:
        raise DocumentError("请输入要写入的文字")
    if len(text) > 2000:
        raise DocumentError("单次叠加文字最多 2000 字")
    size = max(5.0, min(200.0, float(size)))
    col = str(color or "#B23A2B").lstrip("#")
    if len(col) != 6:
        col = "B23A2B"
    try:
        rgb = tuple(int(col[i:i + 2], 16) / 255 for i in (0, 2, 4))
    except ValueError:
        rgb = (0.70, 0.23, 0.17)
    x = max(0.0, min(0.99, float(x)))
    y = max(0.01, min(0.99, float(y)))
    try:
        rotate = int(round(float(rotate or 0) / 90.0)) * 90 % 360
    except (TypeError, ValueError):
        rotate = 0
    align = align if align in ("left", "center", "right") else "left"
    line_height = max(1.0, min(3.0, float(line_height or 1.45)))
    lines = text.replace("\r", "").split("\n")
    fontname, fontfile, sim_bold = font_plan(font, bold, italic, text)

    def op(doc):
        if index < 0 or index >= doc.page_count:
            raise DocumentError("页码超出范围")
        page = doc[index]
        if page.rotation:
            page.remove_rotation()
        w, h = page.rect.width, page.rect.height
        pivot = fitz.Point(x * w, y * h)
        matrix = fitz.Matrix(rotate) if rotate else None
        base_y = min(h - 4.0, size + y * h)
        for n, line in enumerate(lines):
            if not line:
                continue
            tw = measure_text(line, font, bold, italic, size)
            sx = x * w
            if align == "center":
                sx -= tw / 2
            elif align == "right":
                sx -= tw
            sx = max(1.0, min(w - 4.0, sx))
            by = base_y + n * size * line_height
            kw: dict[str, Any] = dict(fontname=fontname, fontsize=size, color=rgb, overlay=True)
            if fontfile:
                kw["fontfile"] = fontfile
            if sim_bold:
                kw["render_mode"] = 2
                kw["border_width"] = max(0.02, min(0.12, size * 0.004))
            if matrix is not None:
                kw["morph"] = (pivot, matrix)
            page.insert_text((sx, by), line, **kw)
            if underline:
                uy = by + size * 0.16
                extra = {"color": rgb, "width": max(0.5, size * 0.055), "overlay": True}
                if matrix is not None:
                    extra["morph"] = (pivot, matrix)
                page.draw_line((sx, uy), (sx + tw, uy), **extra)

    return store.mutate(doc_id, "在页面上叠加文字", op)


def edit_text(store: DocumentStore, doc_id: str, index: int, rect_norm: list[float], text: str,
              size: float | None = None, color: str = "#1F2937", font: str = "song", bold: bool = False,
              italic: bool = False, underline: bool = False, rotate: int = 0) -> dict:
    """真正替换页面中已有的一段文字：先按墨迹区域采样底色并重绘删除旧字，
    再写入新字（可留空删除）。支持字体族、粗体、下划线、字号、颜色与方向。
    修改进入工作副本与撤销链，原稿不改。"""
    if not isinstance(rect_norm, list) or len(rect_norm) != 4:
        raise DocumentError("文字区域格式无效")
    x, y, w, h = [float(v) for v in rect_norm]
    if w <= 0 or h <= 0:
        raise DocumentError("文字区域尺寸无效")
    new_text = str(text or "").strip()
    if len(new_text) > 2000:
        raise DocumentError("单段修改最多 2000 字")
    col = str(color or "#1F2937").lstrip("#")
    if len(col) != 6:
        col = "1F2937"
    try:
        rgb = tuple(int(col[i:i + 2], 16) / 255 for i in (0, 2, 4))
    except ValueError:
        rgb = (0.12, 0.16, 0.22)
    try:
        requested_size = float(size) if size is not None else None
    except (TypeError, ValueError):
        requested_size = None
    try:
        rotate = int(round(float(rotate or 0) / 90.0)) * 90 % 360
    except (TypeError, ValueError):
        rotate = 0
    fontname, fontfile, sim_bold = font_plan(font, bold, italic, new_text)
    stroke = max(0.02, (requested_size or 12.0) * 0.028)

    def op(doc):
        if index < 0 or index >= doc.page_count:
            raise DocumentError("页码超出范围")
        page = doc[index]
        if page.rotation:
            page.remove_rotation()
        pw, ph = page.rect.width, page.rect.height
        rect = fitz.Rect(x * pw, y * ph, (x + w) * pw, (y + h) * ph)
        rect = rect & page.rect
        if rect.width < 1 or rect.height < 1:
            raise DocumentError("文字区域落在页面之外")
        # Sample the dominant background colour so replacements blend into
        # white, tinted, or lightly shaded regions.
        fill = (1.0, 1.0, 1.0)
        try:
            probe = page.get_pixmap(clip=rect, dpi=72, alpha=False)
            pixels = probe.samples
            counts = {}
            for i in range(0, len(pixels) - 2, 3):
                key = (pixels[i] // 8 * 8, pixels[i + 1] // 8 * 8, pixels[i + 2] // 8 * 8)
                counts[key] = counts.get(key, 0) + 1
            if counts:
                bg = max(counts, key=counts.get)
                fill = (bg[0] / 255, bg[1] / 255, bg[2] / 255)
        except Exception:
            pass
        page.add_redact_annot(rect, fill=fill)
        page.apply_redactions(images=fitz.PDF_REDACT_IMAGE_NONE, graphics=fitz.PDF_REDACT_LINE_ART_NONE)
        if not new_text:
            return
        fs = requested_size or max(6.0, min(96.0, rect.height / 1.36))
        fs = max(5.5, min(200.0, fs))
        lines = new_text.splitlines() or [new_text]
        placed = False
        if rotate != 0:
            pivot = fitz.Point(rect.x0, rect.y0)
            matrix = fitz.Matrix(rotate)
            available = rect.height if rotate in (90, 270) else rect.width
            while fs >= 5.5:
                widest = max(measure_text(line, font, bold, italic, fs) for line in lines)
                if widest <= max(available, 20.0):
                    break
                fs *= 0.86
            for n, line in enumerate(lines):
                if not line:
                    continue
                kw: dict[str, Any] = dict(fontname=fontname, fontsize=fs, color=rgb, overlay=True,
                                          morph=(pivot, matrix))
                if fontfile:
                    kw["fontfile"] = fontfile
                if sim_bold:
                    kw["render_mode"] = 2
                    kw["border_width"] = max(0.02, min(0.12, fs * 0.004))
                sx = rect.x0
                by = rect.y0 + fs + n * fs * 1.18
                page.insert_text((sx, by), line, **kw)
                if underline:
                    tw = measure_text(line, font, bold, italic, fs)
                    uy = by + fs * 0.16
                    page.draw_line((sx, uy), (sx + tw, uy), color=rgb, width=max(0.5, fs * 0.055),
                                   overlay=True, morph=(pivot, matrix))
            return
        while fs >= 5.5 and not placed:
            nlines = max(1, new_text.count("\n") + 1)
            width_need = max(rect.width + 24, min(pw - rect.x0 - 6, max(rect.width * 1.15, len(max(lines, key=len)) * fs * 1.12 + 10)))
            height_need = max(rect.height + 4, nlines * fs * 1.45 + 4)
            rr = fitz.Rect(max(2.0, rect.x0 - 1.0), max(2.0, rect.y0 - 1.5), min(pw - 4.0, rect.x1 + max(36.0, width_need - rect.width)), min(ph - 4.0, rect.y1 + max(6.0, height_need - rect.height)))
            if rr.width < fs * 1.5:
                rr.x1 = min(pw - 4.0, rr.x0 + fs * 2)
            kw = dict(fontname=fontname, fontsize=fs, color=rgb, overlay=True, lineheight=1.18, align=0)
            if fontfile:
                kw["fontfile"] = fontfile
            if sim_bold:
                kw["render_mode"] = 2
                kw["border_width"] = max(0.02, min(0.12, fs * 0.004))
            rc = page.insert_textbox(rr, new_text, **kw)
            if rc >= 0:
                placed = True
                if underline:
                    for n, line in enumerate(lines):
                        if not line:
                            continue
                        tw = min(rr.width, measure_text(line, font, bold, italic, fs))
                        uy = rr.y0 + fs * 1.02 + n * fs * 1.18
                        if uy < rr.y1 + fs:
                            page.draw_line((rr.x0, uy), (rr.x0 + tw, uy), color=rgb,
                                           width=max(0.5, fs * 0.055), overlay=True)
            else:
                fs *= 0.86
        if not placed:
            raise DocumentError("替换文字过长，当前区域无法容纳；可缩短文字或改用叠加文字")

    return store.mutate(doc_id, "修改页面文字", op)


def merge(store: DocumentStore, items: list[dict], title: str = "合并文档", label: str = "合并生成") -> dict:
    """按界面给出的文档和页顺序拼合，结果是一个新的可继续编辑的会话。"""
    if not isinstance(items, list) or not items:
        raise DocumentError("合并清单为空，请先加入页面")
    merged = fitz.open()
    total = 0
    try:
        for item in items:
            doc_id = item.get("doc_id", "")
            with store.opened(doc_id) as source:
                # Two equivalent item shapes are supported: a source with a
                # multi-page selection (`pages: [0, 2]`), or one final-order
                # entry pointing to a single source page (`page: 2`). The
                # desktop assembly workbench emits one `page` item per slot,
                # so a repeated source page intentionally appears more than once.
                pages = item.get("pages")
                if pages is None and "page" in item:
                    pages = [item.get("page")]
                selected = _check_indices(pages if pages is not None else list(range(source.page_count)), source.page_count)
                # 同一来源文档可能重复出现；每次都从 fresh snapshot 取页。
                snapshot = fitz.open("pdf", source.tobytes())
                try:
                    for i in selected:
                        merged.insert_pdf(snapshot, from_page=i, to_page=i)
                        total += 1
                finally:
                    snapshot.close()
        if total == 0:
            raise DocumentError("合并结果没有页面")
        tmp = store.uploads_dir / f"merge-{uuid4().hex[:12]}.pdf"
        merged.save(str(tmp), garbage=3, deflate=True)
    finally:
        merged.close()
    meta = store.open_external(tmp, title=title or "合并文档")
    # 用明确的初始标签替代“打开原件”。
    raw = store.meta(meta["id"])
    raw["versions"][0]["label"] = label or "合并生成"
    raw["last_action"] = label or "合并生成"
    store._write(raw)
    return store.public(meta["id"])
