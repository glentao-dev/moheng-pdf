"""墨衡 PDF 5.5 · 页面设置与页面级编辑（页码、页序穿插、水印、页眉页脚、页面大小、裁剪、背景、插入文件、对象编辑、标亮）。

所有修改都走 DocumentStore.mutate：写入当前工作副本的撤销链，原稿与历史版本保持不动。
"""
from __future__ import annotations

from datetime import datetime
from pathlib import Path
from uuid import uuid4
import base64
import io
import math
import os
import shutil

import pymupdf as fitz
from PIL import Image

from . import adapters
from . import pages as pg
from .core import DocumentError, DocumentStore

MM = 72.0 / 25.4
PAGE_SIZES_MM: dict[str, tuple[float, float]] = {
    "A0": (841.0, 1189.0), "A1": (594.0, 841.0), "A2": (420.0, 594.0), "A3": (297.0, 420.0),
    "A4": (210.0, 297.0), "A5": (148.0, 210.0), "A6": (105.0, 148.0),
    "B4": (250.0, 353.0), "B5": (176.0, 250.0), "B6": (125.0, 176.0), "16K": (185.0, 260.0),
    "LETTER": (215.9, 279.4), "LEGAL": (215.9, 355.6), "TABLOID": (279.4, 431.8),
}
PAGE_SIZE_LIST = [{"id": k, "label": k, "width_mm": v[0], "height_mm": v[1]} for k, v in PAGE_SIZES_MM.items()]
PAGE_SIZE_LIST.append({"id": "CUSTOM", "label": "自定义尺寸", "width_mm": 210, "height_mm": 297})


# ───────────────────────────── 基础工具 ─────────────────────────────
def _clamp(v: float, a: float, b: float) -> float:
    return max(a, min(b, v))


def _rgb(color, default=(0.2, 0.2, 0.2)) -> tuple[float, float, float]:
    col = str(color or "").strip().lstrip("#")
    if len(col) == 3:
        col = "".join(c * 2 for c in col)
    if len(col) != 6:
        return default
    try:
        return tuple(int(col[i:i + 2], 16) / 255.0 for i in (0, 2, 4))
    except ValueError:
        return default


def _parse_pages(spec, count: int) -> list[int]:
    """页码规格：None/''/'all' → 全部；'1-3,5' 为 1 起始；列表视为 0 起始索引。"""
    if spec is None or spec == "" or (isinstance(spec, str) and spec.strip().lower() == "all"):
        return list(range(count))
    out: list[int] = []
    if isinstance(spec, (list, tuple)):
        for raw in spec:
            try:
                i = int(raw)
            except (TypeError, ValueError):
                continue
            if 0 <= i < count and i not in out:
                out.append(i)
        return sorted(out)
    text = str(spec).strip().lower()
    for token in text.split(","):
        token = token.strip()
        if not token:
            continue
        try:
            if "-" in token:
                a, b = token.split("-", 1)
                s, e = int(a), int(b)
                if s > e:
                    s, e = e, s
                for n in range(max(1, s), min(count, e) + 1):
                    if (n - 1) not in out:
                        out.append(n - 1)
            else:
                n = int(token)
                if 1 <= n <= count and (n - 1) not in out:
                    out.append(n - 1)
        except ValueError as exc:
            raise DocumentError("页码范围格式无效，例如 all、2 或 1,3-5") from exc
    return sorted(out)


def _derive(page):
    if page.rotation:
        page.remove_rotation()


def _draw_text(page, x: float, baseline: float, text: str, *, size: float = 10.0, color=(0.2, 0.2, 0.2),
               font: str = "song", bold: bool = False, italic: bool = False, align: str = "left",
               opacity: float = 1.0, pivot: fitz.Point | None = None, matrix: fitz.Matrix | None = None) -> float:
    if not text:
        return 0.0
    tw = pg.measure_text(text, font, bold, italic, size)
    if align == "center":
        x -= tw / 2.0
    elif align == "right":
        x -= tw
    fontname, fontfile, sim_bold = pg.font_plan(font, bold, italic, text)
    kw: dict = dict(fontname=fontname, fontsize=size, color=color, overlay=True, fill_opacity=opacity)
    if fontfile:
        kw["fontfile"] = fontfile
    if sim_bold:
        kw["render_mode"] = 2
        kw["border_width"] = max(0.02, min(0.12, size * 0.004))
        kw["stroke_opacity"] = opacity
    if matrix is not None and pivot is not None:
        kw["morph"] = (pivot, matrix)
    page.insert_text(fitz.Point(x, baseline), text, **kw)
    return tw


def _sample_bg(page, rect: fitz.Rect) -> tuple[float, float, float]:
    fill = (1.0, 1.0, 1.0)
    try:
        probe = page.get_pixmap(clip=rect, dpi=72, alpha=False)
        pixels = probe.samples
        counts: dict[tuple[int, int, int], int] = {}
        for i in range(0, len(pixels) - 2, 3):
            key = (pixels[i] // 8 * 8, pixels[i + 1] // 8 * 8, pixels[i + 2] // 8 * 8)
            counts[key] = counts.get(key, 0) + 1
        if counts:
            bg = max(counts, key=counts.get)
            fill = (bg[0] / 255.0, bg[1] / 255.0, bg[2] / 255.0)
    except Exception:
        pass
    return fill


def _decode_image(payload) -> Image.Image:
    raw = str(payload or "")
    if "," in raw and raw.strip().startswith("data:"):
        raw = raw.split(",", 1)[1]
    raw = "".join(raw.split())
    if not raw:
        raise DocumentError("缺少图片数据")
    try:
        img = Image.open(io.BytesIO(base64.b64decode(raw)))
        img.load()
        return img
    except Exception as exc:
        raise DocumentError(f"图片数据无法识别：{exc}") from exc


def _png_bytes(img: Image.Image, *, opacity: float = 1.0, rotate: float = 0.0, flatten: bool = False) -> bytes:
    im = img.convert("RGBA")
    if rotate:
        im = im.rotate(-float(rotate), expand=True, resample=Image.BICUBIC)
    if opacity < 0.999:
        alpha = im.getchannel("A").point(lambda v: int(v * opacity))
        im.putalpha(alpha)
    if flatten:
        white = Image.new("RGBA", im.size, (255, 255, 255, 255))
        im = Image.alpha_composite(white, im).convert("RGB")
    buf = io.BytesIO()
    im.save(buf, format="PNG")
    return buf.getvalue()


def _replace_with(doc, new_doc) -> None:
    for i in range(doc.page_count - 1, -1, -1):
        doc.delete_page(i)
    doc.insert_pdf(new_doc)


# ───────────────────────────── 1. 页码（含格式化页码） ─────────────────────────────
def _roman(n: int, upper: bool = True) -> str:
    if n <= 0:
        return str(n)
    vals = [(1000, "m"), (900, "cm"), (500, "d"), (400, "cd"), (100, "c"), (90, "xc"), (50, "l"),
            (40, "xl"), (10, "x"), (9, "ix"), (5, "v"), (4, "iv"), (1, "i")]
    out = []
    for v, s in vals:
        while n >= v:
            out.append(s)
            n -= v
    text = "".join(out)
    return text.upper() if upper else text


def _letter(n: int, upper: bool = True) -> str:
    if n <= 0:
        return str(n)
    # 1→A … 26→Z, 27→AA
    letters = []
    while n > 0:
        n, rem = divmod(n - 1, 26)
        letters.append(chr(65 + rem))
    text = "".join(reversed(letters))
    return text if upper else text.lower()


_CN_DIGITS = "零一二三四五六七八九"


def _chinese_number(n: int) -> str:
    if n <= 0:
        return str(n)
    if n < 10:
        return _CN_DIGITS[n]
    if n < 20:
        return "十" + (_CN_DIGITS[n - 10] if n % 10 else "")
    if n < 100:
        t, o = divmod(n, 10)
        return _CN_DIGITS[t] + "十" + (_CN_DIGITS[o] if o else "")
    if n < 1000:
        h, rem = divmod(n, 100)
        out = _CN_DIGITS[h] + "百"
        if rem == 0:
            return out
        if rem < 10:
            return out + "零" + _CN_DIGITS[rem]
        t, o = divmod(rem, 10)
        if t == 1 and rem < 20:
            pass
        return out + _CN_DIGITS[t] + "十" + (_CN_DIGITS[o] if o else "")
    if n < 10000:
        th, rem = divmod(n, 1000)
        out = _CN_DIGITS[th] + "千"
        if rem == 0:
            return out
        if rem < 100:
            return out + "零" + (_chinese_number(rem) if rem >= 10 else _CN_DIGITS[rem])
        return out + _chinese_number(rem)
    return str(n)


def format_number_value(n: int, style: str = "arabic") -> str:
    style = (style or "arabic").lower()
    if style == "roman-upper":
        return _roman(n, True)
    if style == "roman-lower":
        return _roman(n, False)
    if style == "letter-upper":
        return _letter(n, True)
    if style == "letter-lower":
        return _letter(n, False)
    if style == "chinese":
        return _chinese_number(n)
    return str(n)


NUMBER_STYLES = [
    {"id": "arabic", "label": "阿拉伯数字 1, 2, 3"},
    {"id": "chinese", "label": "中文数字 一, 二, 三"},
    {"id": "roman-upper", "label": "大写罗马数字 I, II, III"},
    {"id": "roman-lower", "label": "小写罗马数字 i, ii, iii"},
    {"id": "letter-upper", "label": "大写字母 A, B, C"},
    {"id": "letter-lower", "label": "小写字母 a, b, c"},
]
NUMBER_TEMPLATES = [
    {"id": "n", "label": "纯页码", "format": "{n}"},
    {"id": "cn", "label": "第 X 页", "format": "第 {n} 页"},
    {"id": "cn_total", "label": "第 X 页 / 共 Y 页", "format": "第 {n} 页 / 共 {total} 页"},
    {"id": "dash", "label": "- X -", "format": "- {n} -"},
    {"id": "slash", "label": "X / Y", "format": "{n} / {total}"},
    {"id": "custom", "label": "自定义格式…", "format": ""},
]
NUMBER_POSITIONS = [
    {"id": "bottom-center", "label": "页脚居中"}, {"id": "bottom-left", "label": "页脚左侧"}, {"id": "bottom-right", "label": "页脚右侧"},
    {"id": "top-center", "label": "页眉居中"}, {"id": "top-left", "label": "页眉左侧"}, {"id": "top-right", "label": "页眉右侧"},
]


def op_page_numbers(store: DocumentStore, doc_id: str, opt: dict) -> dict:
    with store.opened(doc_id) as doc:
        count = doc.page_count
    sel = _parse_pages(opt.get("pages"), count)
    if not sel:
        raise DocumentError("请选择要添加页码的页面范围")
    position = str(opt.get("position") or "bottom-center")
    if position not in {p["id"] for p in NUMBER_POSITIONS}:
        position = "bottom-center"
    style = str(opt.get("num_style") or "arabic")
    start = int(opt.get("start") or 1)
    start = max(0, min(99999, start))
    skip_first = bool(opt.get("skip_first"))
    pattern = str(opt.get("format") or "").strip()
    if not pattern:
        pattern = "{n}"
    if "{n}" not in pattern and "{page}" not in pattern and "{total}" not in pattern:
        raise DocumentError("页码格式需要包含 {n}（或 {page}）、{total} 等占位符")
    fmt = pattern.replace("{page}", "{n}")
    size = _clamp(float(opt.get("size") or 10.0), 5.0, 96.0)
    rgb = _rgb(opt.get("color") or "#555555", (0.33, 0.33, 0.33))
    font = str(opt.get("font") or "song")
    bold = bool(opt.get("bold"))
    margin_x = _clamp(float(opt.get("margin_x_mm") or 14.0), 0.0, 80.0) * MM
    margin_y = _clamp(float(opt.get("margin_y_mm") or 10.0), 0.0, 80.0) * MM
    targets = sel[1:] if (skip_first and len(sel) > 1) else sel
    if not targets:
        raise DocumentError("跳过后没有可编号的页面")
    total = start + len(targets) - 1

    def op(doc):
        for ordinal, idx in enumerate(targets):
            page = doc[idx]
            _derive(page)
            w, h = page.rect.width, page.rect.height
            number = start + ordinal
            label = (fmt.replace("{n}", format_number_value(number, style))
                        .replace("{total}", format_number_value(total, style)))
            if position.startswith("top"):
                baseline = margin_y + size
            else:
                baseline = h - margin_y
            if position.endswith("left"):
                x, align = margin_x, "left"
            elif position.endswith("right"):
                x, align = w - margin_x, "right"
            else:
                x, align = w / 2.0, "center"
            _draw_text(page, x, baseline, label, size=size, color=rgb, font=font, bold=bold, align=align)

    res = store.mutate(doc_id, f"添加页码（{len(targets)} 页 · 起始 {start}）", op)
    return {"message": f"已为 {len(targets)} 页添加页码（起始 {start}，格式 {pattern}）", "numbered": len(targets), "document": res}


# ───────────────────────────── 2. 逆页序 / 3. 交叉穿插 ─────────────────────────────
def compute_interleave(count: int, mode: str = "halves", piles: int = 2, back_reverse: bool = True,
                       reverse_tail: bool = False) -> list[int]:
    """返回新的页索引顺序（0 起始），count 页按指定规则编排：

    - halves：适用于双面文件单面扫描。前一半是各纸第 1 面（正面），后一半是同一沓纸翻面后扫到的第 2 面；
      back_reverse=True 表示翻面扫描后背面顺序与正面相反（常见于 ADF 双面转单面扫描），最终得到 正1,背1,正2,背2…；
    - piles：一次扫描了 k 个分堆（每堆连续扫描），按轮转把各堆第 i 页穿插为一份连续页序；reverse_tail 让第 2..k 堆逆序。
    """
    n = int(count)
    if n <= 0:
        return []
    mode = (mode or "halves").lower()
    if mode == "odd_even":
        # 扫描顺序为 奇数页在前、偶数页在后（或反之）：交叉还原为 1,2,3,…
        half = (n + 1) // 2
        front = list(range(half))
        back = list(range(half, n))
        if back_reverse:
            back = list(reversed(back))
        out: list[int] = []
        for i in range(max(len(front), len(back))):
            if i < len(front):
                out.append(front[i])
            if i < len(back):
                out.append(back[i])
        return out
    if mode == "piles":
        k = max(2, min(12, int(piles or 2)))
        k = min(k, n)
        chunk = int(math.ceil(n / k))
        stacks = [list(range(i * chunk, min(n, (i + 1) * chunk))) for i in range(k)]
        stacks = [s for s in stacks if s]
        if reverse_tail:
            stacks = [stacks[0]] + [list(reversed(s)) for s in stacks[1:]]
        out = []
        for i in range(max(len(s) for s in stacks)):
            for s in stacks:
                if i < len(s):
                    out.append(s[i])
        return out
    # halves (default)
    a = (n + 1) // 2
    front = list(range(a))
    back = list(range(a, n))
    if back_reverse:
        back = list(reversed(back))
    out = []
    for i in range(max(len(front), len(back))):
        if i < len(front):
            out.append(front[i])
        if i < len(back):
            out.append(back[i])
    return out


def op_reverse(store: DocumentStore, doc_id: str, opt: dict) -> dict:
    with store.opened(doc_id) as doc:
        count = doc.page_count
    sel = _parse_pages(opt.get("pages"), count)
    if len(sel) < 2:
        raise DocumentError("至少需要选择两页才能逆序")
    order = list(range(count))
    for a, b in zip(sel, reversed(sel)):
        order[a] = b

    def op(doc):
        doc.select(order)

    res = store.mutate(doc_id, f"逆页序编排（{len(sel)} 页）", op)
    return {"message": f"已把选中的 {len(sel)} 页按逆序重新编排", "order": order, "document": res}


def op_interleave(store: DocumentStore, doc_id: str, opt: dict) -> dict:
    with store.opened(doc_id) as doc:
        count = doc.page_count
    sel = _parse_pages(opt.get("pages"), count)
    nsel = len(sel)
    if nsel < 2:
        raise DocumentError("至少需要两页才能进行穿插/交叉合并")
    mode = str(opt.get("mode") or "halves")
    piles = int(opt.get("piles") or 2)
    back_reverse = bool(opt.get("back_reverse", True))
    reverse_tail = bool(opt.get("reverse_tail", True))
    local = compute_interleave(nsel, mode, piles, back_reverse, reverse_tail)
    order = list(range(count))
    for k, idx in enumerate(sel):
        order[idx] = sel[local[k]]
    preview = [i + 1 for i in order]

    def op(doc):
        doc.select(order)

    label = "交叉穿插成稿" if mode in ("halves", "odd_even") else f"{piles} 堆轮转穿插"
    res = store.mutate(doc_id, label, op)
    return {"message": f"已按「{label}」重排 {nsel} 页", "order": preview, "document": res}


# ───────────────────────────── 4. 水印 ─────────────────────────────
def _watermark_dir(store: DocumentStore, doc_id: str) -> Path:
    d = store._dir(doc_id) / "wm"
    d.mkdir(parents=True, exist_ok=True)
    return d


def list_watermarks(store: DocumentStore, doc_id: str) -> dict:
    meta = store.meta(doc_id)
    recs = meta.get("watermarks") or []
    return {"watermarks": [{"id": r.get("id"), "kind": r.get("kind"), "label": r.get("label"), "created_at": r.get("created_at")} for r in recs]}


def op_watermark(store: DocumentStore, doc_id: str, opt: dict) -> dict:
    with store.opened(doc_id) as doc:
        count = doc.page_count
    sel = _parse_pages(opt.get("pages"), count)
    if not sel:
        raise DocumentError("请选择要添加水印的页面范围")
    kind = str(opt.get("kind") or "text").lower()
    opacity = _clamp(float(opt.get("opacity", 0.16)), 0.02, 1.0)
    angle = _clamp(float(opt.get("angle", 30.0)), -180.0, 180.0)
    tile = bool(opt.get("tile", True))
    x_frac = _clamp(float(opt.get("x", 0.5)), 0.0, 1.0)
    y_frac = _clamp(float(opt.get("y", 0.5)), 0.0, 1.0)
    gap_x = float(opt.get("gap_x") or 0)
    gap_y = float(opt.get("gap_y") or 0)

    if kind == "image":
        img = _decode_image(opt.get("image_data"))
        png = _png_bytes(img, opacity=opacity, rotate=angle)
        iw, ih = img.size
        scale = _clamp(float(opt.get("scale") or 0.32), 0.02, 3.0)
        label = "图片水印"
    else:
        text = str(opt.get("text") or "内部资料").strip()
        if not text:
            raise DocumentError("请输入水印文字")
        if len(text) > 80:
            raise DocumentError("水印文字最多 80 字")
        fs = _clamp(float(opt.get("size") or 44.0), 8.0, 300.0)
        rgb = _rgb(opt.get("color") or "#9AA0A6", (0.6, 0.63, 0.66))
        font = str(opt.get("font") or "hei")
        bold = bool(opt.get("bold"))
        png = b""
        label = f"文字水印「{text[:12]}」"

    def op(doc):
        for idx in sel:
            page = doc[idx]
            _derive(page)
            w, h = page.rect.width, page.rect.height
            if kind == "image":
                tw = w * scale
                th = tw * ih / max(1, iw)
                if tile:
                    step_x = tw + max(gap_x, tw * 0.55)
                    step_y = th + max(gap_y, th * 0.55)
                    y = -th
                    while y < h + th:
                        x = -tw
                        while x < w + tw:
                            page.insert_image(fitz.Rect(x, y, x + tw, y + th), stream=png, overlay=True, keep_proportion=True)
                            x += step_x
                        y += step_y
                else:
                    cx, cy = w * x_frac, h * y_frac
                    r = fitz.Rect(cx - tw / 2, cy - th / 2, cx + tw / 2, cy + th / 2)
                    page.insert_image(r, stream=png, overlay=True, keep_proportion=True)
            else:
                tw = pg.measure_text(text, font, bold, False, fs)
                if not tile:
                    cx, cy = w * x_frac, h * y_frac
                    tx, by = cx - tw / 2.0, cy + fs * 0.35
                    _draw_text(page, tx, by, text, size=fs, color=rgb, font=font, bold=bold,
                               pivot=fitz.Point(cx, cy), matrix=fitz.Matrix(angle) if angle else None)
                else:
                    margin = math.hypot(w, h) / 2.0
                    step_x = max(tw * 1.9, gap_x + tw, 120.0)
                    step_y = max(fs * 4.2, gap_y + fs * 2.0, 90.0)
                    row = 0
                    cy = -margin
                    while cy <= h + margin:
                        offset = (step_x / 2.0) if (row % 2) else 0.0
                        cx = -margin + offset
                        while cx <= w + margin:
                            tx, by = cx - tw / 2.0, cy + fs * 0.35
                            _draw_text(page, tx, by, text, size=fs, color=rgb, font=font, bold=bold,
                                       pivot=fitz.Point(cx, cy), matrix=fitz.Matrix(angle) if angle else None)
                            cx += step_x
                        cy += step_y
                        row += 1

    before = _watermark_dir(store, doc_id) / f"before-{uuid4().hex[:12]}.pdf"
    shutil.copy2(store.working(doc_id), before)
    res = store.mutate(doc_id, f"添加{label}", op)
    meta = store.meta(doc_id)
    recs = meta.get("watermarks") or []
    recs.append({"id": uuid4().hex[:10], "before": before.name, "kind": kind, "label": label,
                 "created_at": datetime.now().isoformat(timespec="seconds"), "pages": len(sel)})
    meta["watermarks"] = recs[-12:]
    store._write(meta)
    return {"message": f"已为 {len(sel)} 页添加{label}（不透明度 {int(opacity * 100)}%）", "document": res}


def op_watermark_remove(store: DocumentStore, doc_id: str, opt: dict) -> dict:
    meta = store.meta(doc_id)
    recs = meta.get("watermarks") or []
    if not recs:
        raise DocumentError("没有可移除的水印记录（水印在添加之前就已存在）")
    rec = recs.pop()
    src = _watermark_dir(store, doc_id) / str(rec.get("before") or "")
    if not src.is_file():
        raise DocumentError("水印移除快照缺失，可用「撤销」逐步回退")
    store.apply_pdf_file(doc_id, f"移除{rec.get('label') or '水印'}", src)
    src.unlink(missing_ok=True)
    meta = store.meta(doc_id)
    meta["watermarks"] = recs
    store._write(meta)
    return {"message": f"已移除最近添加的{rec.get('label') or '水印'}", "document": store.public(doc_id)}


# ───────────────────────────── 5. 页眉页脚 ─────────────────────────────
def _fill_fields(tpl: str, page_no: int, total: int, title: str, date_text: str) -> str:
    if not tpl:
        return ""
    return (str(tpl).replace("{page}", str(page_no)).replace("{n}", str(page_no))
            .replace("{total}", str(total)).replace("{title}", title).replace("{date}", date_text))


def op_header_footer(store: DocumentStore, doc_id: str, opt: dict) -> dict:
    with store.opened(doc_id) as doc:
        count = doc.page_count
    sel = _parse_pages(opt.get("pages"), count)
    header = opt.get("header") if isinstance(opt.get("header"), dict) else {}
    footer = opt.get("footer") if isinstance(opt.get("footer"), dict) else {}
    title = str(store.meta(doc_id).get("title") or "")
    date_text = datetime.now().strftime("%Y-%m-%d")
    changed = 0

    def _cfg(part: dict, default_margin: float) -> dict:
        zones = {k: str(part.get(k) or "") for k in ("left", "center", "right")}
        return {
            "zones": zones,
            "size": _clamp(float(part.get("size") or 9.0), 5.0, 72.0),
            "color": _rgb(part.get("color") or "#555555", (0.33, 0.33, 0.33)),
            "font": str(part.get("font") or "song"),
            "bold": bool(part.get("bold")),
            "margin_mm": _clamp(float(part.get("margin_mm") if part.get("margin_mm") is not None else default_margin), 0.0, 80.0) * MM,
            "margin_x_mm": _clamp(float(part.get("margin_x_mm") or 14.0), 0.0, 80.0) * MM,
            "line": bool(part.get("line", False)),
            "enabled": any(v.strip() for v in zones.values()),
        }

    def op(doc):
        nonlocal changed
        for idx in sel:
            page = doc[idx]
            _derive(page)
            w, h = page.rect.width, page.rect.height
            hc, fc = _cfg(header, 10.0), _cfg(footer, 10.0)
            if hc["enabled"]:
                y_base = hc["margin_mm"] + hc["size"]
                for zone, align, x in (("left", "left", hc["margin_x_mm"]), ("center", "center", w / 2.0), ("right", "right", w - hc["margin_x_mm"])):
                    text = _fill_fields(hc["zones"][zone], idx + 1, count, title, date_text)
                    if text.strip():
                        _draw_text(page, x, y_base, text, size=hc["size"], color=hc["color"], font=hc["font"], bold=hc["bold"], align=align)
                if hc["line"]:
                    y_line = y_base + hc["size"] * 0.5
                    page.draw_line((hc["margin_x_mm"], y_line), (w - hc["margin_x_mm"], y_line), color=hc["color"], width=0.5, overlay=True)
                changed += 1
            if fc["enabled"]:
                y_base = h - fc["margin_mm"]
                for zone, align, x in (("left", "left", fc["margin_x_mm"]), ("center", "center", w / 2.0), ("right", "right", w - fc["margin_x_mm"])):
                    text = _fill_fields(fc["zones"][zone], idx + 1, count, title, date_text)
                    if text.strip():
                        _draw_text(page, x, y_base, text, size=fc["size"], color=fc["color"], font=fc["font"], bold=fc["bold"], align=align)
                if fc["line"]:
                    y_line = y_base - fc["size"] * 1.25
                    page.draw_line((fc["margin_x_mm"], y_line), (w - fc["margin_x_mm"], y_line), color=fc["color"], width=0.5, overlay=True)
                changed += 1

    if not changed_marker(header, footer):
        raise DocumentError("请至少填写页眉或页脚的一个字段")
    res = store.mutate(doc_id, "添加页眉页脚", op)
    return {"message": f"已为 {len(sel)} 页写入页眉/页脚（支持 {{page}}、{{total}}、{{title}}、{{date}} 占位符）", "document": res}


def changed_marker(header: dict, footer: dict) -> bool:
    for part in (header or {}, footer or {}):
        if any(str(part.get(k) or "").strip() for k in ("left", "center", "right")):
            return True
    return False


# ───────────────────────────── 6. 页面大小调节 ─────────────────────────────
def op_resize(store: DocumentStore, doc_id: str, opt: dict) -> dict:
    with store.opened(doc_id) as doc:
        count = doc.page_count
    sel = _parse_pages(opt.get("pages"), count)
    if not sel:
        raise DocumentError("请选择要调整大小的页面")
    size_id = str(opt.get("size") or "A4").upper()
    orientation = str(opt.get("orientation") or "auto").lower()
    fit_mode = str(opt.get("fit") or "contain").lower()
    if fit_mode not in ("contain", "stretch", "crop"):
        fit_mode = "contain"
    margin = _clamp(float(opt.get("margin_mm") or 0.0), 0.0, 60.0) * MM
    if size_id == "CUSTOM":
        try:
            w_mm = float(opt.get("width_mm") or 210.0)
            h_mm = float(opt.get("height_mm") or 297.0)
        except (TypeError, ValueError) as exc:
            raise DocumentError("自定义页面宽高应为数字（毫米）") from exc
    else:
        if size_id not in PAGE_SIZES_MM:
            raise DocumentError(f"未知的纸张尺寸：{size_id}")
        w_mm, h_mm = PAGE_SIZES_MM[size_id]
    w_mm = _clamp(w_mm, 20.0, 3000.0)
    h_mm = _clamp(h_mm, 20.0, 3000.0)
    base_w, base_h = (min(w_mm, h_mm), max(w_mm, h_mm))

    def op(doc):
        snap = fitz.open("pdf", doc.tobytes())
        out = fitz.open()
        try:
            for i in range(doc.page_count):
                if i not in sel:
                    out.insert_pdf(snap, from_page=i, to_page=i)
                    continue
                tmp = fitz.open()
                try:
                    tmp.insert_pdf(snap, from_page=i, to_page=i)
                    sp = tmp[0]
                    if sp.rotation:
                        sp.remove_rotation()
                    sw, sh = sp.rect.width, sp.rect.height
                    if orientation == "landscape":
                        tw, th = base_h * MM, base_w * MM
                    elif orientation == "portrait":
                        tw, th = base_w * MM, base_h * MM
                    else:
                        if sw > sh:
                            tw, th = base_h * MM, base_w * MM
                        else:
                            tw, th = base_w * MM, base_h * MM
                    np = out.new_page(width=tw, height=th)
                    area = fitz.Rect(margin, margin, tw - margin, th - margin)
                    if area.width < 10 or area.height < 10:
                        raise DocumentError("页边距过大，可用内容区域过小")
                    if fit_mode == "stretch":
                        np.show_pdf_page(area, tmp, 0, keep_proportion=False)
                    elif fit_mode == "crop":
                        ar = area.width / area.height
                        if sw / sh > ar:
                            cw = sh * ar
                            clip = fitz.Rect((sw - cw) / 2.0, 0, (sw + cw) / 2.0, sh)
                        else:
                            ch = sw / ar
                            clip = fitz.Rect(0, (sh - ch) / 2.0, sw, (sh + ch) / 2.0)
                        np.show_pdf_page(area, tmp, 0, clip=clip, keep_proportion=True)
                    else:
                        np.show_pdf_page(area, tmp, 0, keep_proportion=True)
                finally:
                    tmp.close()
            _replace_with(doc, out)
        finally:
            out.close()
            snap.close()

    label = f"{'自定义' if size_id == 'CUSTOM' else size_id} {w_mm:g}×{h_mm:g}mm"
    res = store.mutate(doc_id, f"调整页面大小（{label}）", op)
    return {"message": f"已将 {len(sel)} 页调整为 {label}（{'按比例适应' if fit_mode == 'contain' else '拉伸填满' if fit_mode == 'stretch' else '保持比例裁切'}）", "document": res}


# ───────────────────────────── 7. 裁剪页面 ─────────────────────────────
def op_crop(store: DocumentStore, doc_id: str, opt: dict) -> dict:
    with store.opened(doc_id) as doc:
        count = doc.page_count
    sel = _parse_pages(opt.get("pages"), count)
    if not sel:
        raise DocumentError("请选择要裁剪的页面")
    mode = str(opt.get("mode") or "cropbox").lower()
    reset = bool(opt.get("reset"))
    margins = opt.get("margins") if isinstance(opt.get("margins"), dict) else {}
    rect = opt.get("rect") if isinstance(opt.get("rect"), (list, tuple)) and len(opt.get("rect")) == 4 else None
    top = _clamp(float(margins.get("top", opt.get("top_mm", 0)) or 0), 0, 2000) * MM
    bottom = _clamp(float(margins.get("bottom", opt.get("bottom_mm", 0)) or 0), 0, 2000) * MM
    left = _clamp(float(margins.get("left", opt.get("left_mm", 0)) or 0), 0, 2000) * MM
    right = _clamp(float(margins.get("right", opt.get("right_mm", 0)) or 0), 0, 2000) * MM

    def _clip_for(page) -> fitz.Rect:
        w, h = page.rect.width, page.rect.height
        if rect is not None:
            x0, y0, x1, y1 = [float(v) for v in rect]
            if x1 <= x0 or y1 <= y0:
                raise DocumentError("裁剪区域坐标无效：需要左上角小于右下角")
            r = fitz.Rect(_clamp(x0, 0, 1) * w, _clamp(y0, 0, 1) * h, _clamp(x1, 0, 1) * w, _clamp(y1, 0, 1) * h)
        else:
            r = fitz.Rect(left, top, w - right, h - bottom)
        if r.width < 20 or r.height < 20:
            raise DocumentError("裁剪后的页面过小（至少 20 pt）")
        return r

    if mode == "permanent":
        def op(doc):
            snap = fitz.open("pdf", doc.tobytes())
            out = fitz.open()
            try:
                for i in range(doc.page_count):
                    if i not in sel or reset:
                        out.insert_pdf(snap, from_page=i, to_page=i)
                        continue
                    tmp = fitz.open()
                    try:
                        tmp.insert_pdf(snap, from_page=i, to_page=i)
                        sp = tmp[0]
                        if sp.rotation:
                            sp.remove_rotation()
                        clip = _clip_for(sp)
                        np = out.new_page(width=clip.width, height=clip.height)
                        np.show_pdf_page(np.rect, tmp, 0, clip=clip, keep_proportion=True)
                    finally:
                        tmp.close()
                _replace_with(doc, out)
            finally:
                out.close()
                snap.close()
    else:
        def op(doc):
            for i in sel:
                page = doc[i]
                _derive(page)
                if reset:
                    page.set_cropbox(page.mediabox)
                else:
                    page.set_cropbox(_clip_for(page))

    res = store.mutate(doc_id, "重置裁剪页面" if reset else ("永久裁剪页面" if mode == "permanent" else "裁剪页面（CropBox）"), op)
    return {"message": ("已恢复所选页的完整页面范围" if reset else f"已裁剪 {len(sel)} 页" + ("（永久裁掉框外内容）" if mode == "permanent" else "（仅设置显示区域）")), "document": res}


# ───────────────────────────── 8. 背景 ─────────────────────────────
def _gradient_png(c1: tuple[float, float, float], c2: tuple[float, float, float], angle: float, opacity: float = 1.0) -> bytes:
    size = 256
    rad = math.radians(angle)
    dx, dy = math.cos(rad), math.sin(rad)
    ext = abs(dx) + abs(dy)
    buf = bytearray(size * size * 3)
    pos = 0
    for y in range(size):
        fy = (y + 0.5) / size - 0.5
        for x in range(size):
            fx = (x + 0.5) / size - 0.5
            t = 0.5 + (fx * dx + fy * dy) / max(1e-6, ext)
            t = _clamp(t, 0.0, 1.0)
            for ch in (0, 1, 2):
                v = c1[ch] + (c2[ch] - c1[ch]) * t
                v = v * opacity + 1.0 * (1.0 - opacity)
                buf[pos] = int(_clamp(v, 0.0, 1.0) * 255)
                pos += 1
    img = Image.frombytes("RGB", (size, size), bytes(buf))
    out = io.BytesIO()
    img.save(out, format="PNG")
    return out.getvalue()


def op_background(store: DocumentStore, doc_id: str, opt: dict) -> dict:
    with store.opened(doc_id) as doc:
        count = doc.page_count
    sel = _parse_pages(opt.get("pages"), count)
    if not sel:
        raise DocumentError("请选择要设置背景的页面")
    kind = str(opt.get("kind") or "color").lower()
    opacity = _clamp(float(opt.get("opacity", 1.0)), 0.02, 1.0)
    if kind == "image":
        img = _decode_image(opt.get("image_data"))
        mode = str(opt.get("mode") or "fill").lower()
        scale = _clamp(float(opt.get("scale") or 1.0), 0.05, 5.0)
        png = _png_bytes(img, opacity=opacity, flatten=True)
        iw, ih = img.size
        label = "图片背景"
    elif kind == "gradient":
        c1 = _rgb(opt.get("color") or "#F7E9D0", (0.97, 0.91, 0.82))
        c2 = _rgb(opt.get("color2") or "#FDFBF6", (0.99, 0.98, 0.96))
        angle = float(opt.get("angle") if opt.get("angle") is not None else 135.0)
        png = _gradient_png(c1, c2, angle, opacity)
        label = "渐变背景"
    else:
        rgb = _rgb(opt.get("color") or "#FBF6EC", (0.98, 0.96, 0.92))
        png = b""
        label = "纯色背景"

    def op(doc):
        for idx in sel:
            page = doc[idx]
            _derive(page)
            w, h = page.rect.width, page.rect.height
            full = fitz.Rect(0, 0, w, h)
            if kind == "color":
                page.draw_rect(full, color=None, fill=rgb, fill_opacity=opacity, overlay=False)
            elif kind == "gradient":
                page.insert_image(full, stream=png, overlay=False, keep_proportion=False)
            else:
                if mode == "fill":
                    page.insert_image(full, stream=png, overlay=False, keep_proportion=False)
                elif mode == "contain":
                    page.insert_image(full, stream=png, overlay=False, keep_proportion=True)
                elif mode == "center":
                    nw = iw * 72.0 / 96.0 * scale
                    nh = ih * 72.0 / 96.0 * scale
                    nw = min(nw, w)
                    nh = nw * ih / max(1, iw)
                    r = fitz.Rect((w - nw) / 2.0, (h - nh) / 2.0, (w + nw) / 2.0, (h + nh) / 2.0)
                    page.insert_image(r, stream=png, overlay=False, keep_proportion=True)
                else:  # tile
                    tw = iw * 72.0 / 96.0 * scale
                    th = ih * 72.0 / 96.0 * scale
                    if tw < 4 or th < 4:
                        raise DocumentError("背景图片平铺尺寸过小")
                    y = 0.0
                    while y < h - 0.5:
                        x = 0.0
                        while x < w - 0.5:
                            page.insert_image(fitz.Rect(x, y, x + tw, y + th), stream=png, overlay=False, keep_proportion=True)
                            x += tw
                        y += th

    res = store.mutate(doc_id, f"设置{label}", op)
    return {"message": f"已为 {len(sel)} 页设置{label}" + ("（位于正文下方）" if kind != "color" else ""), "document": res}


# ───────────────────────────── 9. 插入文件（PDF / OFD / Office / 图片…） ─────────────────────────────
def _file_to_pdf_bytes(store: DocumentStore, path: Path) -> bytes:
    src = Path(path)
    if not src.is_file():
        raise DocumentError(f"找不到要插入的文件：{src.name}")
    suffix = src.suffix.lower()
    if suffix == ".pdf":
        return src.read_bytes()
    if suffix == ".ofd":
        from . import ofd as ofd_mod
        return ofd_mod.ofd_to_pdf_bytes(src)
    tmp = store.uploads_dir / f"insert-{uuid4().hex[:12]}.pdf"
    try:
        adapters.run_engine(["convert", "--input", str(src), "--output", str(tmp), "--to", "pdf"], timeout=300)
        if not tmp.is_file():
            raise DocumentError(f"「{src.name}」转换后没有生成 PDF")
        return tmp.read_bytes()
    finally:
        tmp.unlink(missing_ok=True)


def op_insert_files(store: DocumentStore, doc_id: str, opt: dict) -> dict:
    files = opt.get("files") or opt.get("paths") or []
    if isinstance(files, str):
        files = [files]
    if not files:
        raise DocumentError("请先选择要插入的文件")
    prepared: list[tuple[str, bytes]] = []
    for item in files[:40]:
        raw_path = item.get("path") if isinstance(item, dict) else item
        if not raw_path:
            continue
        path = Path(str(raw_path)).expanduser()
        try:
            data = _file_to_pdf_bytes(store, path)
        except DocumentError:
            raise
        except Exception as exc:
            raise DocumentError(f"「{path.name}」无法转换为 PDF：{exc}") from exc
        check = fitz.open("pdf", data)
        n = check.page_count
        check.close()
        if n < 1:
            raise DocumentError(f"「{path.name}」没有页面")
        prepared.append((path.name, data))
    if not prepared:
        raise DocumentError("没有可插入的有效文件")
    with store.opened(doc_id) as doc:
        count = doc.page_count
    pos_raw = opt.get("position")
    pos = None if pos_raw is None or pos_raw == "" else int(pos_raw)

    def op(doc):
        nonlocal pos
        p = doc.page_count if pos is None else max(0, min(int(pos), doc.page_count))
        for _name, data in prepared:
            src = fitz.open("pdf", data)
            try:
                doc.insert_pdf(src, start_at=p)
                p += src.page_count
            finally:
                src.close()

    total_pages = sum(fitz.open("pdf", data).page_count for _n, data in prepared)
    res = store.mutate(doc_id, f"插入 {len(prepared)} 个文件（{total_pages} 页）", op)
    return {"message": f"已插入 {len(prepared)} 个文件，共 {total_pages} 页（{'追加到文末' if pos is None else f'插入到第 {pos + 1} 页前'}）", "document": res}


# ───────────────────────────── 10. 页面对象（图片 / 矢量 / 文本块） ─────────────────────────────
def list_objects(store: DocumentStore, doc_id: str, page_index: int) -> dict:
    with store.opened(doc_id) as doc:
        if page_index < 0 or page_index >= doc.page_count:
            raise DocumentError("页码超出范围")
        page = doc[page_index]
        w, h = page.rect.width, page.rect.height
        mat = page.rotation_matrix
        items: list[dict] = []

        def _norm(rect) -> list[float] | None:
            r = fitz.Rect(rect) * mat
            x0 = _clamp(r.x0, 0, w)
            y0 = _clamp(r.y0, 0, h)
            x1 = _clamp(r.x1, 0, w)
            y1 = _clamp(r.y1, 0, h)
            if x1 - x0 < 3 or y1 - y0 < 3:
                return None
            return [x0 / w, y0 / h, (x1 - x0) / w, (y1 - y0) / h]

        try:
            for info in page.get_image_info(xrefs=True):
                rect = _norm(info.get("bbox") or (0, 0, 0, 0))
                if rect:
                    items.append({"kind": "image", "rect": rect, "kind_label": "图片",
                                  "label": f"图片 {int(info.get('width') or 0)}×{int(info.get('height') or 0)}"})
        except Exception:
            pass
        try:
            drawings = page.get_drawings()
            # 合并彼此相邻的矢量路径，避免一条线/一个色块都成为单独对象
            boxes: list[fitz.Rect] = []
            for d in drawings:
                r = fitz.Rect(d.get("rect") or (0, 0, 0, 0))
                if r.width * r.height < 4:
                    continue
                boxes.append(r)
            merged: list[fitz.Rect] = []
            for b in boxes:
                grown = fitz.Rect(b.x0 - 2, b.y0 - 2, b.x1 + 2, b.y1 + 2)
                hit = None
                for i, m in enumerate(merged):
                    if m.intersects(grown):
                        hit = i
                        break
                if hit is None:
                    merged.append(fitz.Rect(b))
                else:
                    merged[hit] = merged[hit] | b
            for m in merged[:60]:
                rect = _norm(m)
                if rect:
                    items.append({"kind": "drawing", "rect": rect, "kind_label": "矢量图形", "label": f"形状 {int(m.width)}×{int(m.height)}"})
        except Exception:
            pass
        try:
            # 文本块：除位置外带上可编辑的全文、估计字号、主色与粗体标记，供「就地编辑」使用。
            data = page.get_text("dict")
            for block in data.get("blocks", []):
                if block.get("type") != 0:
                    continue
                line_texts: list[str] = []
                sizes: list[float] = []
                colors: list[int] = []
                flags_all = 0
                for line in block.get("lines", []):
                    parts: list[str] = []
                    for span in line.get("spans", []):
                        t = str(span.get("text") or "")
                        if t.strip():
                            parts.append(t)
                            sizes.append(float(span.get("size") or 10.0))
                            colors.append(int(span.get("color") or 0))
                            flags_all |= int(span.get("flags") or 0)
                    line_text = "".join(parts).strip()
                    if line_text:
                        line_texts.append(line_text)
                block_text = "\n".join(line_texts).strip()
                if not block_text:
                    continue
                rect = _norm(block.get("bbox") or (0, 0, 0, 0))
                if not rect:
                    continue
                snippet = " ".join(block_text.split())[:26]
                # 以出现最多的颜色作为主色
                color_val = 0
                if colors:
                    color_val = max(set(colors), key=colors.count)
                item = {"kind": "text", "rect": rect, "kind_label": "文本块", "label": snippet,
                        "text": block_text, "color": f"#{color_val:06x}",
                        "size": round(max(sizes) if sizes else 10.0, 1), "bold": bool(flags_all & 16)}
                items.append(item)
        except Exception:
            pass
        return {"page": page_index, "page_count": doc.page_count, "width": w, "height": h,
                "rotation": page.rotation % 360, "objects": items[:180]}


def _edit_object_text(store: DocumentStore, doc_id: str, page_index: int, rect: list[float], opt: dict) -> dict:
    """就地编辑文本块：清除原区域文字（保留图片与矢量图形），按所选字体 / 字号 / 颜色 / 粗细 / 下划线 / 方向写入新内容。
    文字变多时可自动向下扩展区域（auto_expand），仍放不下时再逐步缩小字号；留空表示删除该文本块。"""
    x, y, w, h = [float(v) for v in rect]
    new_text = str(opt.get("text") or "").replace("\r", "").strip("\n")
    if len(new_text) > 20000:
        raise DocumentError("文本块内容过长（最多 20000 字）")
    rgb = _rgb(opt.get("color") or "#1F2937", (0.12, 0.16, 0.22))
    font = str(opt.get("font") or "song")
    bold = bool(opt.get("bold"))
    italic = bool(opt.get("italic"))
    underline = bool(opt.get("underline"))
    try:
        rotate = int(round(float(opt.get("rotate") or 0) / 90.0)) * 90 % 360
    except (TypeError, ValueError):
        rotate = 0
    align = {"left": 0, "center": 1, "right": 2, "justify": 3}.get(str(opt.get("align") or "left").lower(), 0)
    auto_expand = bool(opt.get("auto_expand", True))
    try:
        requested_size = float(opt.get("size")) if opt.get("size") not in (None, "") else None
    except (TypeError, ValueError):
        requested_size = None
    if requested_size is not None:
        requested_size = _clamp(requested_size, 5.0, 200.0)
    fontname, fontfile, sim_bold = pg.font_plan(font, bold, italic, new_text)

    def op(doc):
        if page_index < 0 or page_index >= doc.page_count:
            raise DocumentError("页码超出范围")
        page = doc[page_index]
        _derive(page)
        pw, ph = page.rect.width, page.rect.height
        target = fitz.Rect(x * pw, y * ph, (x + w) * pw, (y + h) * ph) & page.rect
        if target.width < 1 or target.height < 1:
            raise DocumentError("文本块区域落在页面之外")
        bg = _sample_bg(page, target)
        red = fitz.Rect(max(0.0, target.x0 - 1.0), max(0.0, target.y0 - 1.0),
                        min(pw, target.x1 + 1.0), min(ph, target.y1 + 1.0))
        page.add_redact_annot(red, fill=bg)
        page.apply_redactions(images=fitz.PDF_REDACT_IMAGE_NONE, graphics=fitz.PDF_REDACT_LINE_ART_NONE,
                              text=fitz.PDF_REDACT_TEXT_REMOVE)
        if not new_text.strip():
            return
        lines = new_text.split("\n")
        fs = requested_size or _clamp(target.height / max(1, len(lines)) / 1.28, 5.5, 96.0)
        fs = _clamp(fs, 5.0, 200.0)
        if rotate != 0:
            pivot = fitz.Point(target.x0, target.y0)
            matrix = fitz.Matrix(rotate)
            available = target.height if rotate in (90, 270) else target.width
            while fs > 5.0:
                widest = max(pg.measure_text(line, font, bold, italic, fs) for line in lines) or 1.0
                if widest <= max(available + 10.0, 24.0):
                    break
                fs *= 0.9
            for n, line in enumerate(lines):
                if not line:
                    continue
                kw: dict = dict(fontname=fontname, fontsize=fs, color=rgb, overlay=True, morph=(pivot, matrix))
                if fontfile:
                    kw["fontfile"] = fontfile
                if sim_bold:
                    kw["render_mode"] = 2
                    kw["border_width"] = max(0.02, min(0.12, fs * 0.004))
                sx = target.x0
                by = target.y0 + fs + n * fs * 1.25
                page.insert_text((sx, by), line, **kw)
                if underline:
                    tw = pg.measure_text(line, font, bold, italic, fs)
                    uy = by + fs * 0.16
                    page.draw_line((sx, uy), (sx + tw, uy), color=rgb, width=max(0.5, fs * 0.055),
                                   overlay=True, morph=(pivot, matrix))
            return
        max_bottom = ph - 6.0
        rr = fitz.Rect(target.x0, target.y0, min(pw - 6.0, target.x0 + max(target.width, 24.0)),
                       min(max_bottom, target.y1))
        placed = False
        attempts = 0
        while fs >= 5.0 and attempts < 260:
            attempts += 1
            est_lines = 0
            for line in lines:
                if not line:
                    est_lines += 1
                    continue
                tw = pg.measure_text(line, font, bold, italic, fs)
                est_lines += max(1, int(math.ceil(tw / max(1.0, rr.width - 2.0))))
            need_h = est_lines * fs * 1.24 + 4.0
            if auto_expand and need_h > rr.height:
                rr = fitz.Rect(rr.x0, rr.y0, rr.x1, min(max_bottom, rr.y0 + need_h + 2.0))
            kw = dict(fontname=fontname, fontsize=fs, color=rgb, overlay=True, lineheight=1.24, align=align)
            if fontfile:
                kw["fontfile"] = fontfile
            if sim_bold:
                kw["render_mode"] = 2
                kw["border_width"] = max(0.02, min(0.12, fs * 0.004))
            rc = page.insert_textbox(rr, new_text, **kw)
            if rc >= 0:
                placed = True
                if underline:
                    base_y = rr.y0 + fs * 1.0
                    for line in lines:
                        if line:
                            tw = min(rr.width, pg.measure_text(line, font, bold, italic, fs))
                            uy = base_y + fs * 0.16
                            if uy < rr.y1 + fs:
                                if align == 1:
                                    ux = rr.x0 + (rr.width - tw) / 2.0
                                elif align == 2:
                                    ux = rr.x1 - tw
                                else:
                                    ux = rr.x0
                                page.draw_line((ux, uy), (ux + tw, uy), color=rgb,
                                               width=max(0.5, fs * 0.055), overlay=True)
                        base_y += fs * 1.24
                break
            if auto_expand and rr.y1 < max_bottom - 0.5:
                rr = fitz.Rect(rr.x0, rr.y0, rr.x1, min(max_bottom, rr.y1 + max(fs * 1.4, 8.0)))
                continue
            fs *= 0.9
        if not placed:
            raise DocumentError("文本内容过长，无法放入当前文本块；可减小字号、缩短内容，或改用「打字」工具")

    store.mutate(doc_id, "编辑文本块内容", op)
    return {"message": "文本块已修改并写入工作副本，可撤销或保存版本", "document": store.info(doc_id)}


def op_object(store: DocumentStore, doc_id: str, opt: dict) -> dict:
    action = str(opt.get("action") or "").lower()
    if action not in ("delete", "move", "copy", "replace", "extract", "edit_text"):
        raise DocumentError("未知的对象操作")
    page_index = int(opt.get("page") or 0)
    rect = opt.get("rect")
    if not isinstance(rect, (list, tuple)) or len(rect) != 4:
        raise DocumentError("对象区域格式无效")
    x, y, w, h = [float(v) for v in rect]
    if w <= 0 or h <= 0:
        raise DocumentError("对象区域尺寸无效")

    if action == "extract":
        with store.opened(doc_id) as doc:
            if page_index < 0 or page_index >= doc.page_count:
                raise DocumentError("页码超出范围")
            page = doc[page_index]
            pw, ph = page.rect.width, page.rect.height
            r = fitz.Rect(x * pw, y * ph, (x + w) * pw, (y + h) * ph) & page.rect
            if r.width < 1 or r.height < 1:
                raise DocumentError("对象区域落在页面之外")
            pix = page.get_pixmap(clip=r, dpi=144, alpha=False)
            return {"png_base64": base64.b64encode(pix.tobytes("png")).decode("ascii"), "width": pix.width, "height": pix.height}

    if action == "edit_text":
        return _edit_object_text(store, doc_id, page_index, [x, y, w, h], opt)

    dx = float(opt.get("dx") or 0.0)
    dy = float(opt.get("dy") or 0.0)

    def op(doc):
        if page_index < 0 or page_index >= doc.page_count:
            raise DocumentError("页码超出范围")
        page = doc[page_index]
        _derive(page)
        pw, ph = page.rect.width, page.rect.height
        target = fitz.Rect(x * pw, y * ph, (x + w) * pw, (y + h) * ph) & page.rect
        if target.width < 1 or target.height < 1:
            raise DocumentError("对象区域落在页面之外")
        if action in ("move", "copy"):
            pix = page.get_pixmap(clip=target, dpi=144, alpha=False)
            png = pix.tobytes("png")
            if action == "move":
                bg = _sample_bg(page, target)
                page.add_redact_annot(target, fill=bg)
                page.apply_redactions(images=fitz.PDF_REDACT_IMAGE_REMOVE,
                                      graphics=fitz.PDF_REDACT_LINE_ART_REMOVE_IF_TOUCHED,
                                      text=fitz.PDF_REDACT_TEXT_NONE)
            nx0 = target.x0 + dx * pw
            ny0 = target.y0 + dy * ph
            new_rect = fitz.Rect(nx0, ny0, nx0 + target.width, ny0 + target.height)
            if action == "copy":
                new_rect = fitz.Rect(target.x1 - target.width + dx * pw, target.y1 - target.height + dy * ph,
                                     target.x1 + dx * pw, target.y1 + dy * ph)
            page.insert_image(new_rect, stream=png, overlay=True, keep_proportion=False)
        elif action == "replace":
            img = _decode_image(opt.get("image_data"))
            png = _png_bytes(img, flatten=False)
            bg = _sample_bg(page, target)
            page.add_redact_annot(target, fill=bg)
            page.apply_redactions(images=fitz.PDF_REDACT_IMAGE_REMOVE,
                                  graphics=fitz.PDF_REDACT_LINE_ART_REMOVE_IF_TOUCHED,
                                  text=fitz.PDF_REDACT_TEXT_NONE)
            page.insert_image(target, stream=png, overlay=True, keep_proportion=True)
        elif action == "delete":
            include_text = bool(opt.get("include_text"))
            page.add_redact_annot(target, fill=None)
            page.apply_redactions(images=fitz.PDF_REDACT_IMAGE_REMOVE,
                                  graphics=fitz.PDF_REDACT_LINE_ART_REMOVE_IF_TOUCHED,
                                  text=fitz.PDF_REDACT_TEXT_REMOVE if include_text else fitz.PDF_REDACT_TEXT_NONE)

    label = {"delete": "删除页面对象", "move": "移动页面对象", "copy": "复制页面对象", "replace": "替换页面对象"}[action]
    store.mutate(doc_id, label, op)
    msg = {"delete": "已删除该对象", "move": "已把对象移动到新位置", "copy": "已复制对象到新位置", "replace": "已用新图片替换对象"}[action]
    return {"message": msg, "document": store.info(doc_id)}


# ───────────────────────────── 11. 标亮（高亮 / 下划线 / 删除线） ─────────────────────────────
def op_highlight(store: DocumentStore, doc_id: str, opt: dict) -> dict:
    page_index = int(opt.get("page") or 0)
    rects = opt.get("rects")
    if not isinstance(rects, list) or not rects:
        rects = [opt.get("rect")]
    style = str(opt.get("style") or "highlight").lower()
    color = _rgb(opt.get("color") or "#FFE066", (1.0, 0.88, 0.40))
    opacity = _clamp(float(opt.get("opacity") if opt.get("opacity") is not None else 0.42), 0.05, 1.0)

    def op(doc):
        if page_index < 0 or page_index >= doc.page_count:
            raise DocumentError("页码超出范围")
        page = doc[page_index]
        _derive(page)
        pw, ph = page.rect.width, page.rect.height
        drawn = 0
        for rr in rects:
            if not isinstance(rr, (list, tuple)) or len(rr) != 4:
                continue
            x0, y0, x1, y1 = [float(v) for v in rr]
            if x1 <= x0 or y1 <= y0:
                continue
            r = fitz.Rect(x0 * pw, y0 * ph, x1 * pw, y1 * ph) & page.rect
            if r.width < 1 or r.height < 1:
                continue
            if style == "underline":
                page.draw_line((r.x0, r.y1), (r.x1, r.y1), color=color, width=max(0.8, r.height * 0.08), overlay=True)
            elif style == "strike":
                ym = (r.y0 + r.y1) / 2.0
                page.draw_line((r.x0, ym), (r.x1, ym), color=color, width=max(0.8, r.height * 0.06), overlay=True)
            else:
                page.draw_rect(r, color=None, fill=color, fill_opacity=opacity, overlay=True)
            drawn += 1
        if not drawn:
            raise DocumentError("标亮区域无效")

    store.mutate(doc_id, "标亮 / 高亮页面区域", op)
    return {"message": f"已在第 {page_index + 1} 页添加{'高亮' if style == 'highlight' else '下划线' if style == 'underline' else '删除线'}",
            "document": store.info(doc_id)}


# ───────────────────────────── 调度入口 ─────────────────────────────
HANDLERS = {
    "page_numbers": op_page_numbers,
    "reverse": op_reverse,
    "interleave": op_interleave,
    "watermark": op_watermark,
    "watermark_remove": op_watermark_remove,
    "header_footer": op_header_footer,
    "resize": op_resize,
    "crop": op_crop,
    "background": op_background,
    "insert_files": op_insert_files,
}


def apply(store: DocumentStore, doc_id: str, body: dict) -> dict:
    if not isinstance(body, dict):
        raise DocumentError("页面设置请求内容无效")
    op = str(body.get("op") or "").strip()
    fn = HANDLERS.get(op)
    if not fn:
        raise DocumentError(f"未知的页面设置操作：{op}")
    res = fn(store, doc_id, body)
    res["ok"] = True
    res["document"] = store.info(doc_id)
    return res


def catalog() -> dict:
    return {
        "page_sizes": PAGE_SIZE_LIST,
        "number_styles": NUMBER_STYLES,
        "number_templates": NUMBER_TEMPLATES,
        "number_positions": NUMBER_POSITIONS,
        "fonts": pg.FONT_FAMILIES,
    }
