"""墨衡 PDF 5.7 · 全能套件后端：批注标注、表单控件、保护（密文 / 加密 / 马赛克）、电子签章、
辅助功能、文档管理（标签 / 星标 / 报销单 / 批量重命名）、PDF 录屏 GIF、论文查重、帮助与关于。

所有文档修改通过 DocumentStore.mutate 进入撤销链；加密、导出、录屏等副本写入导出目录，不覆盖原稿。
"""
from __future__ import annotations

import csv
import difflib
import io
import json
import os
import re
import shutil
from datetime import datetime
from pathlib import Path
from uuid import uuid4

import pymupdf as fitz
from PIL import Image

from . import extras, pageops
from . import pages as pg
from .core import DocumentError, DocumentStore, safe_name

SUITE_VERSION = "5.7.0"


def _rgb(color, default=(0.2, 0.2, 0.2)):
    return pageops._rgb(color, default)


def _hex_rgb(color, default=(0.2, 0.2, 0.2)):
    c = pageops._rgb(color, default)
    return tuple(int(v * 255) for v in c)


def _clamp(v, a, b):
    return max(a, min(b, v))


# ───────────────────────────── 1. 注释 / 批注标注 ─────────────────────────────
ANNOT_KINDS = [
    {"id": "highlight", "label": "高亮", "hint": "文本 / 区域高亮标注"},
    {"id": "underline", "label": "下划线", "hint": "下划线标注"},
    {"id": "strikeout", "label": "删除线", "hint": "删除线标注"},
    {"id": "squiggly", "label": "波浪线", "hint": "波浪下划线标注"},
    {"id": "note", "label": "备注（便签）", "hint": "页面上的便签图标，可写备注文字"},
    {"id": "freetext", "label": "文本框", "hint": "带边框的文本框标注"},
    {"id": "typewriter", "label": "打字机", "hint": "无边框直接在页面打字的标注"},
    {"id": "stamp", "label": "印章式标注", "hint": "红框大字印章式文字（如：已审阅）"},
    {"id": "line", "label": "直线", "hint": "两点直线"},
    {"id": "arrow", "label": "箭头", "hint": "带箭头的直线"},
    {"id": "measure", "label": "测量距离", "hint": "线段 + 自动标注长度（pt / mm）"},
    {"id": "rectangle", "label": "矩形", "hint": "矩形框"},
    {"id": "ellipse", "label": "椭圆", "hint": "椭圆 / 圆形框"},
    {"id": "ink", "label": "手绘", "hint": "自由手绘墨迹（铅笔）"},
]


def annot_add(store: DocumentStore, doc_id: str, opt: dict) -> dict:
    kind = str(opt.get("kind") or "highlight").lower()
    if kind not in {k["id"] for k in ANNOT_KINDS}:
        raise DocumentError(f"未知的注释类型：{kind}")
    page_index = int(opt.get("page") or 0)
    rect = opt.get("rect") if isinstance(opt.get("rect"), (list, tuple)) and len(opt.get("rect")) == 4 else [0.1, 0.1, 0.4, 0.14]
    x0, y0, x1, y1 = [float(v) for v in rect]
    if x1 < x0:
        x0, x1 = x1, x0
    if y1 < y0:
        y0, y1 = y1, y0
    text = str(opt.get("text") or "")
    color = _rgb(opt.get("color") or "#F59E0B", (0.96, 0.62, 0.04))
    fill = _rgb(opt.get("fill") or "", (1.0, 1.0, 1.0)) if opt.get("fill") else None
    opacity = _clamp(float(opt.get("opacity") if opt.get("opacity") is not None else 0.6), 0.05, 1.0)
    width = _clamp(float(opt.get("width") or 1.6), 0.2, 30.0)
    size = _clamp(float(opt.get("size") or 14.0), 5.0, 120.0)
    strokes = opt.get("strokes") or opt.get("points") or []
    title = "墨衡 PDF"

    def op(doc):
        if page_index < 0 or page_index >= doc.page_count:
            raise DocumentError("页码超出范围")
        page = doc[page_index]
        if page.rotation:
            page.remove_rotation()
        pw, ph = page.rect.width, page.rect.height
        R = fitz.Rect(x0 * pw, y0 * ph, x1 * pw, y1 * ph) & page.rect
        if R.width < 2 or R.height < 2:
            raise DocumentError("注释区域太小")
        a = None
        if kind in ("highlight", "underline", "strikeout", "squiggly"):
            adder = {"highlight": page.add_highlight_annot, "underline": page.add_underline_annot,
                     "strikeout": page.add_strikeout_annot, "squiggly": page.add_squiggly_annot}[kind]
            a = adder(R)
            a.set_colors(stroke=color)
            a.set_opacity(0.45 if kind == "highlight" and opt.get("opacity") is None else opacity)
            a.set_info(content=text or labels.get(kind, kind), title=title)
            a.update()
        elif kind == "note":
            a = page.add_text_annot((R.x0, R.y0), text or "备注", icon=str(opt.get("icon") or "Note"))
            a.set_colors(stroke=color)
            a.set_info(content=text or "备注", title=title)
            a.update()
        elif kind in ("freetext", "typewriter", "stamp"):
            t = text or ("已审阅" if kind == "stamp" else "")
            if not t.strip():
                raise DocumentError("请输入注释文字")
            kw = dict(fontsize=size if kind != "stamp" else _clamp(R.height * 0.5, 8, 72),
                      fontname="china-s" if pg.has_cjk(t) else "helv", text_color=color if kind != "stamp" else (0.85, 0.1, 0.1),
                      fill_color=fill, opacity=opacity, align=1 if kind == "stamp" else 0)
            border_w = 2.0 if kind == "stamp" else (1.0 if kind == "freetext" else 0)
            border_c = (0.85, 0.1, 0.1) if kind == "stamp" else (color if kind == "freetext" else None)
            try:
                a = page.add_freetext_annot(R, t, border_color=border_c, border_width=border_w, **kw)
            except ValueError:
                # 普通（非富文本）FreeText 不允许设置边框颜色：退化为无边框文本框
                a = page.add_freetext_annot(R, t, **kw)
            a.set_info(content=t, title=title)
            a.update()
        elif kind in ("line", "arrow", "measure"):
            a = page.add_line_annot((R.x0, R.y0), (R.x1, R.y1))
            a.set_colors(stroke=color)
            try:
                a.set_border(width=width)
            except Exception:
                pass
            if kind == "arrow":
                try:
                    a.set_line_ends(fitz.PDF_ANNOT_LE_NONE, fitz.PDF_ANNOT_LE_CLOSED_ARROW)
                    a.set_colors(stroke=color)
                except Exception:
                    pass
            if kind == "measure":
                dist = ((R.x1 - R.x0) ** 2 + (R.y1 - R.y0) ** 2) ** 0.5
                a.set_info(content=f"长度 {dist:.1f} pt ≈ {dist * 25.4 / 72:.1f} mm", title=title)
            a.update()
        elif kind in ("rectangle", "ellipse"):
            a = page.add_rect_annot(R) if kind == "rectangle" else page.add_circle_annot(R)
            a.set_colors(stroke=color, fill=fill)
            try:
                a.set_border(width=width)
            except Exception:
                pass
            a.set_opacity(opacity)
            a.update()
        elif kind == "ink":
            lines = []
            src = strokes
            if src and isinstance(src[0], (list, tuple)) and len(src[0]) == 2 and not isinstance(src[0][0], (list, tuple)):
                src = [src]
            for stroke in src[:80]:
                pts = []
                for p in stroke[:600]:
                    try:
                        pts.append((_clamp(float(p[0]), 0, 1) * pw, _clamp(float(p[1]), 0, 1) * ph))
                    except (TypeError, ValueError, IndexError):
                        continue
                if len(pts) >= 2:
                    lines.append(pts)
            if not lines:
                raise DocumentError("手绘至少需要一个包含两个点的笔画")
            a = page.add_ink_annot(lines)
            a.set_colors(stroke=color)
            try:
                a.set_border(width=width)
            except Exception:
                pass
            a.set_opacity(opacity)
            a.update()
    labels = {k["id"]: k["label"] for k in ANNOT_KINDS}
    store.mutate(doc_id, f"添加注释：{labels.get(kind, kind)}", op)
    return {"ok": True, "message": f"已添加「{labels.get(kind, kind)}」注释到第 {page_index + 1} 页", "document": store.info(doc_id)}


def annot_export(store: DocumentStore, doc_id: str, fmt: str = "json") -> dict:
    anns = extras.list_annotations(store, doc_id)["annotations"]
    meta = store.meta(doc_id)
    folder = store.exports_dir / "annotations"
    folder.mkdir(parents=True, exist_ok=True)
    stem = Path(str(meta.get("title") or "文档")).stem
    stamp = datetime.now().strftime("%Y%m%d-%H%M%S")
    if str(fmt).lower() == "csv":
        out = folder / f"{stem}-注释汇总-{stamp}.csv"
        with out.open("w", encoding="utf-8-sig", newline="") as f:
            w = csv.writer(f)
            w.writerow(["序号", "页码", "类型", "作者", "内容", "x", "y", "宽", "高"])
            for i, a in enumerate(anns, 1):
                r = a.get("rect") or [0, 0, 0, 0]
                w.writerow([i, a.get("page", 0) + 1, a.get("type", ""), a.get("author", ""), a.get("content", ""), r[0], r[1], r[2], r[3]])
    else:
        out = folder / f"{stem}-注释汇总-{stamp}.json"
        out.write_text(json.dumps({"title": meta.get("title"), "exported_at": stamp, "annotations": anns}, ensure_ascii=False, indent=2), encoding="utf-8")
    return {"ok": True, "output": str(out.resolve()), "count": len(anns), "message": f"已导出 {len(anns)} 条注释到 {out.name}"}


def annot_clear(store: DocumentStore, doc_id: str) -> dict:
    def op(doc):
        n = 0
        for page in doc:
            for a in list(page.annots() or []):
                if a.type[1] in ("Widget", "Sig", "Link"):
                    continue
                page.delete_annot(a)
                n += 1
        if not n:
            raise DocumentError("当前文档没有可清除的注释")

    store.mutate(doc_id, "清除全部注释", op)
    return {"ok": True, "message": "已清除当前文档中的全部注释（可撤销）", "document": store.info(doc_id)}


# ───────────────────────────── 2. 表单控件 ─────────────────────────────
FIELD_KINDS = {"text": fitz.PDF_WIDGET_TYPE_TEXT, "checkbox": fitz.PDF_WIDGET_TYPE_CHECKBOX, "combobox": fitz.PDF_WIDGET_TYPE_COMBOBOX,
               "listbox": fitz.PDF_WIDGET_TYPE_LISTBOX, "button": fitz.PDF_WIDGET_TYPE_BUTTON, "radio": fitz.PDF_WIDGET_TYPE_RADIOBUTTON}


def list_fields(store: DocumentStore, doc_id: str) -> dict:
    fields = []
    with store.opened(doc_id) as doc:
        for i, page in enumerate(doc):
            pw, ph = page.rect.width, page.rect.height
            try:
                widgets = list(page.widgets() or [])
            except Exception:
                widgets = []
            for w in widgets:
                r = fitz.Rect(w.rect) * page.rotation_matrix
                try:
                    ftype = w.field_type_string
                except Exception:
                    ftype = str(w.field_type)
                fields.append({"page": i, "xref": w.xref, "name": str(w.field_name or ""), "type": ftype,
                               "value": str(w.field_value if w.field_value is not None else ""),
                               "rect": [round(r.x0 / pw, 4), round(r.y0 / ph, 4), round((r.x1 - r.x0) / pw, 4), round((r.y1 - r.y0) / ph, 4)]})
    return {"ok": True, "fields": fields, "total": len(fields)}


def add_field(store: DocumentStore, doc_id: str, opt: dict) -> dict:
    kind = str(opt.get("kind") or "text").lower()
    if kind not in FIELD_KINDS:
        raise DocumentError(f"未知的表单控件类型：{kind}")
    page_index = int(opt.get("page") or 0)
    rect = opt.get("rect") if isinstance(opt.get("rect"), (list, tuple)) and len(opt.get("rect")) == 4 else [0.1, 0.1, 0.45, 0.16]
    x0, y0, x1, y1 = [float(v) for v in rect]
    if x1 <= x0 or y1 <= y0:
        raise DocumentError("表单控件区域无效")
    name = str(opt.get("name") or f"field_{uuid4().hex[:4]}").strip()[:64]
    value = str(opt.get("value") or "")
    options = [str(x) for x in (opt.get("options") or []) if str(x).strip()]
    fontsize = _clamp(float(opt.get("fontsize") or 11.0), 6.0, 72.0)
    text_color = _rgb(opt.get("text_color") or "#1F2937")
    fill_color = _rgb(opt.get("fill_color") or "#FFFFFF")
    border_color = _rgb(opt.get("border_color") or "#3B82F6")

    def op(doc):
        if page_index < 0 or page_index >= doc.page_count:
            raise DocumentError("页码超出范围")
        page = doc[page_index]
        if page.rotation:
            page.remove_rotation()
        pw, ph = page.rect.width, page.rect.height
        w = fitz.Widget()
        w.field_name = name
        w.field_type = FIELD_KINDS[kind]
        w.rect = fitz.Rect(x0 * pw, y0 * ph, x1 * pw, y1 * ph)
        w.text_fontsize = fontsize
        w.text_color = text_color
        w.fill_color = fill_color
        w.border_color = border_color
        w.border_width = 1
        if kind in ("text", "combobox", "listbox", "button"):
            w.field_value = value if kind != "button" else (value or "按钮")
        elif kind == "checkbox":
            w.field_value = value if value in ("Yes", "Off", "On", "True", "False") else ("Yes" if value.lower() in ("1", "true", "on", "yes", "勾选", "是") or not value else "Off")
        elif kind == "radio":
            w.field_value = value or "Yes"
        if kind in ("combobox", "listbox"):
            if not options:
                raise DocumentError("下拉 / 列表框需要至少一个选项")
            w.choice_values = options
            if value and value in options:
                w.field_value = value
        page.add_widget(w)

    store.mutate(doc_id, f"添加表单控件：{name}", op)
    return {"ok": True, "message": f"已添加表单控件「{name}」（{kind}）到第 {page_index + 1} 页", "document": store.info(doc_id)}


def fill_field(store: DocumentStore, doc_id: str, opt: dict) -> dict:
    target_name = str(opt.get("name") or "")
    target_xref = opt.get("xref")
    value = opt.get("value")
    values = opt.get("values") if isinstance(opt.get("values"), dict) else None
    if not values and not target_name and target_xref is None:
        raise DocumentError("请指定要填写的字段")

    def op(doc):
        touched = 0
        for page in doc:
            for w in list(page.widgets() or []):
                hit = False
                if values is not None:
                    if str(w.field_name or "") in values:
                        val = values[str(w.field_name)]
                        hit = True
                    else:
                        continue
                elif target_xref is not None:
                    hit = int(w.xref) == int(target_xref)
                    val = value
                else:
                    hit = str(w.field_name or "") == target_name
                    val = value
                if not hit:
                    continue
                if isinstance(val, bool):
                    w.field_value = "Yes" if val else "Off"
                else:
                    w.field_value = "" if val is None else str(val)
                w.update()
                touched += 1
        if not touched:
            raise DocumentError("没有找到匹配的表单字段")

    store.mutate(doc_id, "填写表单字段", op)
    return {"ok": True, "message": "已填写表单字段", "document": store.info(doc_id)}


def reset_fields(store: DocumentStore, doc_id: str) -> dict:
    def op(doc):
        changed = 0
        for page in doc:
            for w in list(page.widgets() or []):
                try:
                    is_cb = int(w.field_type) == int(fitz.PDF_WIDGET_TYPE_CHECKBOX)
                    w.field_value = "Off" if is_cb else ""
                    try:
                        w.update()
                    except Exception:
                        pass
                    # PyMuPDF 的 update() 对空字符串不会回写 /V，这里直接清理字段值字典项
                    try:
                        doc.xref_set_key(w.xref, "V", "/Off" if is_cb else "()")
                        pk, pv = doc.xref_get_key(w.xref, "Parent")
                        if pk == "xref":
                            px = int(str(pv).split()[0])
                            doc.xref_set_key(px, "V", "/Off" if is_cb else "()")
                    except Exception:
                        pass
                    changed += 1
                except Exception:
                    pass
        if not changed:
            raise DocumentError("当前文档没有可重置的表单字段")

    store.mutate(doc_id, "重置表单", op)
    return {"ok": True, "message": "已重置全部表单字段", "document": store.info(doc_id)}


def flatten_fields(store: DocumentStore, doc_id: str) -> dict:
    def op(doc):
        has = any(len(list(page.widgets() or [])) > 0 for page in doc)
        if not has:
            raise DocumentError("当前文档没有表单字段可扁平化")
        doc.bake(widgets=True, annots=False)

    store.mutate(doc_id, "扁平化表单", op)
    return {"ok": True, "message": "已将表单字段扁平化为页面内容（不可再填写）", "document": store.info(doc_id)}


def export_fields(store: DocumentStore, doc_id: str) -> dict:
    data = list_fields(store, doc_id)["fields"]
    folder = store.exports_dir / "forms"
    folder.mkdir(parents=True, exist_ok=True)
    stem = Path(str(store.meta(doc_id).get("title") or "文档")).stem
    out = folder / f"{stem}-表单字段-{datetime.now():%Y%m%d-%H%M%S}.csv"
    with out.open("w", encoding="utf-8-sig", newline="") as f:
        w = csv.writer(f)
        w.writerow(["页码", "字段名", "类型", "当前值", "x", "y", "宽", "高"])
        for fld in data:
            r = fld["rect"]
            w.writerow([fld["page"] + 1, fld["name"], fld["type"], fld["value"], r[0], r[1], r[2], r[3]])
    return {"ok": True, "output": str(out.resolve()), "count": len(data), "message": f"已导出 {len(data)} 个表单字段"}


# ───────────────────────────── 3. 保护：密文 / 加密 / 马赛克 / 密码 ─────────────────────────────
def redact_op(store: DocumentStore, doc_id: str, opt: dict) -> dict:
    action = str(opt.get("action") or "mark").lower()
    page_index = int(opt.get("page") or 0)
    rect = opt.get("rect") if isinstance(opt.get("rect"), (list, tuple)) and len(opt.get("rect")) == 4 else None
    fill = _rgb(opt.get("fill") or "#000000")

    if action == "mark":
        if rect is None:
            raise DocumentError("请提供要标记为密文的区域")
        x0, y0, x1, y1 = [float(v) for v in rect]

        def op(doc):
            if page_index < 0 or page_index >= doc.page_count:
                raise DocumentError("页码超出范围")
            page = doc[page_index]
            if page.rotation:
                page.remove_rotation()
            pw, ph = page.rect.width, page.rect.height
            r = fitz.Rect(x0 * pw, y0 * ph, x1 * pw, y1 * ph) & page.rect
            if r.width < 2 or r.height < 2:
                raise DocumentError("密文区域太小")
            page.add_redact_annot(r, fill=fill)

        store.mutate(doc_id, "标记为密文", op)
        return {"ok": True, "message": f"已在第 {page_index + 1} 页标记一处密文（应用后才会真正移除内容）", "document": store.info(doc_id)}
    if action == "apply":
        def op(doc):
            n = 0
            for page in doc:
                reds = [a for a in (page.annots() or []) if a.type[1] == "Redact"]
                if reds:
                    page.apply_redactions(images=fitz.PDF_REDACT_IMAGE_REMOVE, graphics=fitz.PDF_REDACT_LINE_ART_REMOVE_IF_TOUCHED,
                                          text=fitz.PDF_REDACT_TEXT_REMOVE)
                    n += len(reds)
            if not n:
                raise DocumentError("没有待应用的密文标记，请先「标记为密文」")

        store.mutate(doc_id, "应用密文（永久移除）", op)
        return {"ok": True, "message": "已应用全部密文标记：对应内容已从工作副本中永久移除（可撤销）", "document": store.info(doc_id)}
    if action == "clear":
        def op(doc):
            n = 0
            for page in doc:
                for a in list(page.annots() or []):
                    if a.type[1] == "Redact":
                        page.delete_annot(a)
                        n += 1
            if not n:
                raise DocumentError("没有密文标记可清除")

        store.mutate(doc_id, "清除密文标记", op)
        return {"ok": True, "message": "已清除所有密文标记", "document": store.info(doc_id)}
    raise DocumentError("未知密文操作")


def mosaic_op(store: DocumentStore, doc_id: str, opt: dict) -> dict:
    page_index = int(opt.get("page") or 0)
    rect = opt.get("rect") if isinstance(opt.get("rect"), (list, tuple)) and len(opt.get("rect")) == 4 else None
    if rect is None:
        raise DocumentError("请提供马赛克区域")
    x0, y0, x1, y1 = [float(v) for v in rect]
    blocks = int(_clamp(int(opt.get("blocks") or 14), 3, 80))

    def op(doc):
        if page_index < 0 or page_index >= doc.page_count:
            raise DocumentError("页码超出范围")
        page = doc[page_index]
        if page.rotation:
            page.remove_rotation()
        pw, ph = page.rect.width, page.rect.height
        r = fitz.Rect(x0 * pw, y0 * ph, x1 * pw, y1 * ph) & page.rect
        if r.width < 4 or r.height < 4:
            raise DocumentError("马赛克区域太小")
        pix = page.get_pixmap(clip=r, matrix=fitz.Matrix(2, 2), alpha=False)
        img = Image.frombytes("RGB", (pix.width, pix.height), pix.samples)
        small = img.resize((blocks, max(2, int(blocks * img.height / max(1, img.width)))), Image.BILINEAR)
        big = small.resize(img.size, Image.NEAREST)
        buf = io.BytesIO()
        big.save(buf, format="PNG")
        page.add_redact_annot(r, fill=(1, 1, 1))
        page.apply_redactions(images=fitz.PDF_REDACT_IMAGE_REMOVE, graphics=fitz.PDF_REDACT_LINE_ART_REMOVE_IF_TOUCHED,
                              text=fitz.PDF_REDACT_TEXT_REMOVE)
        page.insert_image(r, stream=buf.getvalue(), keep_proportion=False, overlay=True)

    store.mutate(doc_id, "添加马赛克（移除原始内容）", op)
    return {"ok": True, "message": f"已对第 {page_index + 1} 页区域添加马赛克（原始内容已移除，可撤销）", "document": store.info(doc_id)}


def _permissions_mask(opt: dict) -> int:
    mask = fitz.PDF_PERM_ACCESSIBILITY
    if opt.get("allow_print", True):
        mask |= fitz.PDF_PERM_PRINT | fitz.PDF_PERM_PRINT_HQ
    if opt.get("allow_copy", False):
        mask |= fitz.PDF_PERM_COPY
    if opt.get("allow_modify", False):
        mask |= fitz.PDF_PERM_MODIFY
    if opt.get("allow_annotate", True):
        mask |= fitz.PDF_PERM_ANNOTATE
    if opt.get("allow_form", True):
        mask |= fitz.PDF_PERM_FORM
    return mask


def encrypt_copy(store: DocumentStore, doc_id: str, opt: dict) -> dict:
    user_pw = str(opt.get("user_password") or "")
    owner_pw = str(opt.get("owner_password") or user_pw)
    if not user_pw and not owner_pw:
        raise DocumentError("请至少设置用户密码或所有者密码")
    target = str(opt.get("target") or "")
    meta = store.meta(doc_id)
    stem = Path(str(meta.get("title") or "文档")).stem
    folder = store.exports_dir / "protected"
    folder.mkdir(parents=True, exist_ok=True)
    out = Path(target).expanduser() if target else folder / f"{stem}-加密副本-{datetime.now():%Y%m%d-%H%M%S}.pdf"
    out.parent.mkdir(parents=True, exist_ok=True)
    doc = store.open_pdf(store.working(doc_id))
    try:
        doc.save(str(out), encryption=fitz.PDF_ENCRYPT_AES_256, user_pw=user_pw, owner_pw=owner_pw,
                 permissions=_permissions_mask(opt), garbage=3, deflate=True)
    finally:
        doc.close()
    return {"ok": True, "output": str(out.resolve()), "message": f"已生成 AES-256 加密副本：{out.name}（原文档与工作副本保持不加密）"}


def decrypt_copy(store: DocumentStore, src_path: str, password: str = "", target: str | None = None) -> dict:
    src = Path(str(src_path or "")).expanduser()
    if not src.is_file():
        raise DocumentError("找不到要解密的 PDF 文件")
    doc = fitz.open(str(src))
    try:
        if doc.needs_pass and not doc.authenticate(str(password or "")):
            raise DocumentError("密码不正确，无法解密该文件")
        folder = store.exports_dir / "protected"
        folder.mkdir(parents=True, exist_ok=True)
        out = Path(target).expanduser() if target else folder / f"{src.stem}-解密副本-{datetime.now():%H%m%S}.pdf"
        out.parent.mkdir(parents=True, exist_ok=True)
        doc.save(str(out), encryption=fitz.PDF_ENCRYPT_NONE, garbage=3, deflate=True)
    finally:
        doc.close()
    return {"ok": True, "output": str(out.resolve()), "message": f"已生成解密副本：{out.name}"}


def batch_protect(store: DocumentStore, opt: dict) -> dict:
    mode = str(opt.get("mode") or "encrypt")
    outputs = []
    errors = []
    if mode == "encrypt":
        for did in (opt.get("doc_ids") or []):
            try:
                outputs.append(encrypt_copy(store, str(did), opt))
            except Exception as exc:
                errors.append({"doc_id": did, "error": str(exc)})
    else:
        for item in (opt.get("paths") or []):
            try:
                outputs.append(decrypt_copy(store, str(item), str(opt.get("password") or "")))
            except Exception as exc:
                errors.append({"path": item, "error": str(exc)})
    return {"ok": True, "outputs": outputs, "errors": errors, "message": f"批量{'加密' if mode == 'encrypt' else '移除密码'}完成：成功 {len(outputs)} 个，失败 {len(errors)} 个"}


# ───────────────────────────── 4. 电子签章 ─────────────────────────────
def sign_add(store: DocumentStore, doc_id: str, opt: dict) -> dict:
    page_index = int(opt.get("page") or 0)
    rect = opt.get("rect") if isinstance(opt.get("rect"), (list, tuple)) and len(opt.get("rect")) == 4 else [0.62, 0.78, 0.90, 0.88]
    x0, y0, x1, y1 = [float(v) for v in rect]
    text = str(opt.get("text") or "").strip()
    name = str(opt.get("name") or "").strip()
    date_text = str(opt.get("date") or datetime.now().strftime("%Y-%m-%d"))
    image_data = opt.get("image_data")
    if not image_data and not (text or name):
        raise DocumentError("请上传手写签名图片，或填写签名文字 / 姓名")

    def op(doc):
        if page_index < 0 or page_index >= doc.page_count:
            raise DocumentError("页码超出范围")
        page = doc[page_index]
        if page.rotation:
            page.remove_rotation()
        pw, ph = page.rect.width, page.rect.height
        r = fitz.Rect(x0 * pw, y0 * ph, x1 * pw, y1 * ph) & page.rect
        if r.width < 10 or r.height < 8:
            raise DocumentError("签名区域太小")
        if image_data:
            img = pageops._decode_image(image_data)
            png = pageops._png_bytes(img, flatten=False)
            page.insert_image(r, stream=png, overlay=True, keep_proportion=True)
        else:
            display = text or name
            fontname, fontfile, sim_bold = pg.font_plan("kai", bold=False, italic=False, text=display)
            fs = _clamp(r.height * 0.62 if not date_text else r.height * 0.50, 8.0, 72.0)
            rect_text = fitz.Rect(r.x0, r.y0, r.x1, r.y1 - (fs * 0.55 if date_text else 0))
            kw = dict(fontname=fontname, fontsize=fs, color=(0.05, 0.12, 0.35), align=1, overlay=True)
            if fontfile:
                kw["fontfile"] = fontfile
            rc = page.insert_textbox(rect_text, display, **kw)
            if rc < 0:
                # 字体放不下时缩小再试
                for shrunk in (fs * 0.8, fs * 0.65, fs * 0.5):
                    kw["fontsize"] = shrunk
                    if page.insert_textbox(rect_text, display, **kw) >= 0:
                        break
            if date_text:
                try:
                    page.insert_textbox(fitz.Rect(r.x0, rect_text.y1, r.x1, r.y1), date_text, fontname="helv", fontsize=max(6.0, fs * 0.32),
                                        color=(0.3, 0.3, 0.3), align=1, overlay=True)
                except Exception:
                    pass

    store.mutate(doc_id, "添加手写 / 图片签名", op)
    return {"ok": True, "message": f"已在第 {page_index + 1} 页添加签名（写入当前工作副本，可撤销）", "document": store.info(doc_id)}


def sign_list(store: DocumentStore, doc_id: str) -> dict:
    fields = []
    with store.opened(doc_id) as doc:
        try:
            sigflags = int(doc.get_sigflags())
        except Exception:
            sigflags = 0
        for i, page in enumerate(doc):
            pw, ph = page.rect.width, page.rect.height
            for w in list(page.widgets() or []):
                if int(w.field_type) == int(fitz.PDF_WIDGET_TYPE_SIGNATURE):
                    signed = False
                    try:
                        kind, val = doc.xref_get_key(w.xref, "V")
                        signed = kind not in ("null", None) and str(val) not in ("null", "")
                    except Exception:
                        pass
                    r = fitz.Rect(w.rect) * page.rotation_matrix
                    fields.append({"page": i, "xref": w.xref, "name": str(w.field_name or ""), "signed": signed,
                                   "rect": [round(r.x0 / pw, 4), round(r.y0 / ph, 4), round((r.x1 - r.x0) / pw, 4), round((r.y1 - r.y0) / ph, 4)]})
    return {"ok": True, "sigflags": sigflags, "signature_fields": fields, "total": len(fields),
            "note": "本机可列出签名域并判断是否存在签名值；数字证书链与时间戳的权威验证请使用专业验签工具。"}


# ───────────────────────────── 5. 辅助功能 ─────────────────────────────
def accessibility_report(store: DocumentStore, doc_id: str) -> dict:
    meta = store.meta(doc_id)
    issues = []
    images_total = 0
    images_alt = 0
    widgets_total = 0
    links_total = 0
    with store.opened(doc_id) as doc:
        title = str((doc.metadata or {}).get("title") or "")
        try:
            lang = doc.xref_get_key(doc.pdf_catalog(), "Lang")[1] or ""
        except Exception:
            lang = ""
        try:
            marked = "Marked" in str(doc.xref_get_key(doc.pdf_catalog(), "MarkInfo")[1])
        except Exception:
            marked = False
        for page in doc:
            for img in page.get_images(full=True):
                xref = img[0]
                images_total += 1
                try:
                    kind, val = doc.xref_get_key(xref, "Alt")
                    if kind not in ("null", None) and str(val).strip():
                        images_alt += 1
                except Exception:
                    pass
            try:
                widgets_total += len(list(page.widgets() or []))
            except Exception:
                pass
            try:
                links_total += len(page.get_links())
            except Exception:
                pass
        if not title:
            issues.append({"severity": "中", "text": "文档缺少标题（Title 元数据）"})
        if not lang:
            issues.append({"severity": "中", "text": "文档未设置语言（/Lang）"})
        if not marked:
            issues.append({"severity": "中", "text": "未启用标记 PDF（/MarkInfo /Marked）"})
        if images_total and images_alt < images_total:
            issues.append({"severity": "中", "text": f"{images_total - images_alt} 张图片缺少替代文本（Alt）"})
        if widgets_total:
            issues.append({"severity": "提示", "text": f"包含 {widgets_total} 个表单控件，请确认字段名称与工具提示可读"})
        if not doc.get_toc():
            issues.append({"severity": "提示", "text": "文档没有书签目录，长文档建议添加"})
    max_issues = 8
    score = max(0, 100 - sum(14 if i["severity"] == "中" else 6 for i in issues))
    return {"ok": True, "score": score, "title": title, "language": lang.strip("()"), "marked": marked, "pages": len(store.public(doc_id).get("versions", [])) if False else None,
            "images": images_total, "images_with_alt": images_alt, "widgets": widgets_total, "links": links_total, "issues": issues[:max_issues]}


def accessibility_basic_tags(store: DocumentStore, doc_id: str) -> dict:
    title = str(store.meta(doc_id).get("title") or "文档")

    def op(doc):
        try:
            doc.xref_set_key(doc.pdf_catalog(), "Lang", "(zh-CN)")
        except Exception:
            pass
        try:
            doc.xref_set_key(doc.pdf_catalog(), "MarkInfo", "<</Marked true>>")
            doc.xref_set_key(doc.pdf_catalog(), "ViewerPreferences", "<</DisplayDocTitle true>>")
        except Exception:
            pass
        meta = dict(doc.metadata or {})
        meta["title"] = meta.get("title") or title
        try:
            doc.set_metadata({k: v for k, v in meta.items() if k in ("title", "author", "subject", "keywords", "creator", "producer", "creationDate", "modDate")})
        except Exception:
            pass

    store.mutate(doc_id, "设置语言并启用基础标记", op)
    return {"ok": True, "message": "已设置文档语言 zh-CN、启用 Marked 标记与显示文档标题（基础整理，非 PDF/UA 合规认证）", "document": store.info(doc_id)}


def set_image_alt(store: DocumentStore, doc_id: str, opt: dict) -> dict:
    alt = str(opt.get("alt") or "").strip()
    if not alt:
        raise DocumentError("请输入替代文本")
    page_index = int(opt.get("page") or 0)
    xref = opt.get("xref")
    if xref is None:
        raise DocumentError("请提供图片 xref")

    def op(doc):
        doc.xref_set_key(int(xref), "Alt", fitz.get_pdf_str(alt))

    store.mutate(doc_id, "设置图片替代文本", op)
    return {"ok": True, "message": f"已为图片设置替代文本（{alt[:24]}…）", "document": store.info(doc_id)}


def export_accessibility_report(store: DocumentStore, doc_id: str) -> dict:
    rep = accessibility_report(store, doc_id)
    folder = store.exports_dir / "accessibility"
    folder.mkdir(parents=True, exist_ok=True)
    stem = Path(str(store.meta(doc_id).get("title") or "文档")).stem
    out = folder / f"{stem}-辅助功能报告-{datetime.now():%Y%m%d-%H%M%S}.txt"
    lines = [f"《{stem}》辅助功能检查报告", f"时间：{datetime.now():%Y-%m-%d %H:%M:%S}", f"基础得分：{rep['score']} / 100",
             f"标题：{rep['title'] or '（未设置）'}", f"语言：{rep['language'] or '（未设置）'}", f"标记：{'已启用' if rep['marked'] else '未启用'}",
             f"图片：{rep['images']} 张，其中 {rep['images_with_alt']} 张有替代文本", f"表单控件：{rep['widgets']} 个；链接：{rep['links']} 个", "", "问题清单："]
    if rep["issues"]:
        for i, it in enumerate(rep["issues"], 1):
            lines.append(f"{i}. [{it['severity']}] {it['text']}")
    else:
        lines.append("未发现明显问题。")
    lines += ["", "说明：本报告为本机基于检查规则的辅助整理参考，不构成 PDF/UA 合规认证。"]
    out.write_text("\n".join(lines), encoding="utf-8")
    return {"ok": True, "output": str(out.resolve()), "score": rep["score"], "message": f"已导出辅助功能报告：{out.name}"}


def list_images_alt(store: DocumentStore, doc_id: str) -> dict:
    items = []
    with store.opened(doc_id) as doc:
        for i, page in enumerate(doc):
            for img in page.get_images(full=True):
                xref = img[0]
                alt = ""
                try:
                    kind, val = doc.xref_get_key(xref, "Alt")
                    if kind not in ("null", None):
                        alt = str(val).strip("()")
                        try:
                            if alt.startswith("\\376\\377") or "\\" in alt:
                                alt = fitz.get_pdf_str(alt)
                        except Exception:
                            pass
                except Exception:
                    pass
                items.append({"page": i, "xref": xref, "width": img[2], "height": img[3], "alt": alt})
            if len(items) >= 300:
                break
    return {"ok": True, "images": items, "total": len(items)}


# ───────────────────────────── 6. 文档管理：标签 / 星标 / 雷达 / 报销单 / 批量重命名 ─────────────────────────────
def _profiles_path(store: DocumentStore) -> Path:
    return store.root / "doc-profiles.json"


def load_profiles(store: DocumentStore) -> dict:
    p = _profiles_path(store)
    if p.is_file():
        try:
            data = json.loads(p.read_text(encoding="utf-8"))
            return data if isinstance(data, dict) else {}
        except (OSError, ValueError):
            return {}
    return {}


def save_profiles(store: DocumentStore, data: dict) -> None:
    tmp = _profiles_path(store).with_suffix(".tmp")
    tmp.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")
    os.replace(tmp, _profiles_path(store))


def set_profile(store: DocumentStore, opt: dict) -> dict:
    key = str(opt.get("doc_id") or opt.get("path") or "").strip()
    if not key:
        raise DocumentError("缺少文档标识")
    profiles = load_profiles(store)
    cur = profiles.get(key) or {}
    for k in ("tags", "category", "stars", "starred", "cabinet", "title"):
        if k in opt and opt.get(k) is not None:
            if k == "tags" and isinstance(opt.get(k), str):
                cur[k] = [t.strip() for t in opt[k].replace("，", ",").split(",") if t.strip()]
            else:
                cur[k] = opt.get(k)
    profiles[key] = cur
    save_profiles(store, profiles)
    return {"ok": True, "profile": cur, "profiles": profiles, "message": "已保存文档标签 / 分类 / 星标"}


def set_profiles_bulk(store: DocumentStore, opt: dict) -> dict:
    ids = opt.get("doc_ids") or []
    profiles = load_profiles(store)
    n = 0
    for did in ids:
        cur = profiles.get(str(did)) or {}
        if "category" in opt and opt.get("category") is not None:
            cur["category"] = opt.get("category")
        if "stars" in opt and opt.get("stars") is not None:
            cur["stars"] = opt.get("stars")
            cur["starred"] = bool(int(opt.get("stars") or 0) > 0)
        if "tags" in opt and opt.get("tags"):
            existing = list(cur.get("tags") or [])
            for t in (opt["tags"] if isinstance(opt["tags"], list) else str(opt["tags"]).split(",")):
                if str(t).strip() and str(t).strip() not in existing:
                    existing.append(str(t).strip())
            cur["tags"] = existing
        if "cabinet" in opt and opt.get("cabinet") is not None:
            cur["cabinet"] = opt.get("cabinet")
        profiles[str(did)] = cur
        n += 1
    save_profiles(store, profiles)
    return {"ok": True, "updated": n, "profiles": profiles, "message": f"已批量更新 {n} 个文档的标签属性"}


def radar(store: DocumentStore, query: str = "") -> dict:
    profiles = load_profiles(store)
    items = []
    seen = set()
    for d in store.list_docs():
        prof = profiles.get(d["id"]) or {}
        items.append({"doc_id": d["id"], "title": d.get("title") or "", "pages": d.get("page_count") or 0, "updated_at": d.get("updated_at") or "",
                      "is_open": True, "path": d.get("original_path") or "", "profile": prof})
        seen.add(d["id"])
    st = extras.index_status(store)
    for d in st.get("docs", []):
        if d["doc_id"] in seen:
            continue
        prof = profiles.get(d["doc_id"]) or {}
        items.append({"doc_id": d["doc_id"], "title": d.get("title") or "", "pages": d.get("pages") or 0, "updated_at": d.get("updated_at") or "",
                      "is_open": False, "path": prof.get("path") or "", "profile": prof})
    q = str(query or "").strip().lower()
    if q:
        def hay(it):
            p = it.get("profile") or {}
            return " ".join([str(it.get("title") or ""), " ".join(p.get("tags") or []), str(p.get("category") or ""), str(p.get("cabinet") or "")]).lower()
        items = [it for it in items if q in hay(it)]
    items.sort(key=lambda it: (0 if (it.get("profile") or {}).get("starred") else 1, str(it.get("updated_at") or "")), reverse=False)
    return {"ok": True, "items": items, "total": len(items)}


def expense_sheet(store: DocumentStore, rows: list[dict], target: str | None = None) -> dict:
    if not rows:
        raise DocumentError("请先在发票识别结果中添加至少一张发票")
    try:
        from docx import Document as DocxDocument
        from docx.shared import Pt, Cm
        from docx.enum.text import WD_ALIGN_PARAGRAPH
    except Exception as exc:
        raise DocumentError(f"生成报销单需要 python-docx：{exc}") from exc
    folder = store.exports_dir / "expense"
    folder.mkdir(parents=True, exist_ok=True)
    out = Path(str(target)).expanduser() if target else folder / f"报销单-{datetime.now():%Y%m%d-%H%M%S}.docx"
    out.parent.mkdir(parents=True, exist_ok=True)
    doc = DocxDocument()
    h = doc.add_paragraph()
    h.alignment = WD_ALIGN_PARAGRAPH.CENTER
    run = h.add_run("费 用 报 销 单")
    run.bold = True
    run.font.size = Pt(20)
    info = doc.add_paragraph(f"报销日期：{datetime.now():%Y-%m-%d}        单位 / 部门：________________        报销人：________________")
    table = doc.add_table(rows=1, cols=6)
    table.style = "Table Grid"
    headers = ["序号", "发票 / 文件名", "开票日期", "销售方（收款方）", "金额（元）", "备注"]
    for i, text in enumerate(headers):
        cell = table.rows[0].cells[i]
        cell.text = text
    total = 0.0
    for idx, r in enumerate(rows, 1):
        amt = r.get("amount")
        if isinstance(amt, (int, float)):
            total += float(amt)
        cells = table.add_row().cells
        cells[0].text = str(idx)
        cells[1].text = str(r.get("name") or "")
        cells[2].text = str(r.get("date") or "")
        cells[3].text = str(r.get("seller") or r.get("buyer") or "")
        cells[4].text = "" if amt is None else f"{float(amt):.2f}"
        cells[5].text = str(r.get("number") or "")
    cells = table.add_row().cells
    cells[3].text = "合计"
    cells[4].text = f"{total:.2f}"
    doc.add_paragraph("")
    doc.add_paragraph("审批：________________        财务审核：________________        领款人签字：________________")
    doc.save(str(out))
    return {"ok": True, "output": str(out.resolve()), "total": round(total, 2), "count": len(rows), "message": f"已生成报销单（{len(rows)} 张票据，合计 ¥{total:.2f}）"}


def batch_rename(store: DocumentStore, items: list[dict]) -> dict:
    if not isinstance(items, list) or not items:
        raise DocumentError("批量重命名清单为空")
    plan = []
    for it in items[:500]:
        src = Path(str(it.get("path") or "")).expanduser()
        new_name = str(it.get("new_name") or "").strip()
        if not src.is_file():
            raise DocumentError(f"找不到文件：{src.name}")
        if not new_name or any(ch in new_name for ch in '\\/:*?"<>|') or new_name in (".", ".."):
            raise DocumentError(f"新文件名无效：{new_name}")
        dst = src.parent / new_name
        plan.append((src, dst))
    sources = {str(s.resolve()).lower() for s, _ in plan}
    for src, dst in plan:
        if dst == src:
            continue
        if dst.exists() and str(dst.resolve()).lower() not in sources:
            raise DocumentError(f"目标文件已存在：{dst.name}")
    done = []
    try:
        # 两阶段：先改为临时名，避免循环重命名冲突
        temps = []
        for i, (src, dst) in enumerate(plan):
            if dst == src:
                done.append({"from": str(src), "to": str(dst)})
                continue
            tmp = src.parent / f".mohrename-{uuid4().hex[:8]}"
            os.rename(src, tmp)
            temps.append((tmp, dst))
        for tmp, dst in temps:
            os.rename(tmp, dst)
            done.append({"from": str(tmp), "to": str(dst)})
    except Exception:
        for tmp, dst in temps:
            try:
                if tmp.exists() and not dst.exists():
                    os.rename(tmp, tmp.parent / tmp.name.replace(".mohrename-", "restore-"))
            except OSError:
                pass
        raise
    return {"ok": True, "renamed": done, "message": f"已重命名 {len(done)} 个文件"}


# ───────────────────────────── 7. 录屏（页面翻页 GIF / 页面快照） ─────────────────────────────
def flip_gif(store: DocumentStore, doc_id: str, opt: dict) -> dict:
    dpi = int(_clamp(int(opt.get("dpi") or 72), 36, 150))
    duration = int(_clamp(int(opt.get("ms") or 900), 200, 5000))
    limit = int(_clamp(int(opt.get("max_pages") or 30), 1, 200))
    folder = store.exports_dir / "screen-record"
    folder.mkdir(parents=True, exist_ok=True)
    stem = Path(str(store.meta(doc_id).get("title") or "文档")).stem
    out = folder / f"{stem}-翻页录屏-{datetime.now():%Y%m%d-%H%M%S}.gif"
    frames = []
    with store.opened(doc_id) as doc:
        total = doc.page_count
        for i in range(min(total, limit)):
            pix = doc[i].get_pixmap(dpi=dpi, alpha=False, colorspace=fitz.csRGB)
            frames.append(Image.frombytes("RGB", (pix.width, pix.height), pix.samples))
    if not frames:
        raise DocumentError("文档没有页面可录制")
    # 统一到第一帧尺寸，避免不同页面尺寸导致 GIF 失败
    w, h = frames[0].size
    norm = []
    for f in frames:
        if f.size != (w, h):
            canvas = Image.new("RGB", (w, h), (255, 255, 255))
            canvas.paste(f, (0, 0))
            norm.append(canvas)
        else:
            norm.append(f)
    norm[0].save(str(out), save_all=True, append_images=norm[1:], duration=duration, loop=0, optimize=False)
    return {"ok": True, "output": str(out.resolve()), "frames": len(frames), "bytes": out.stat().st_size,
            "message": f"已生成翻页录屏 GIF（{len(frames)} 帧，{duration} ms / 帧）：{out.name}"}


def page_snapshot(store: DocumentStore, doc_id: str, page_index: int, dpi: int = 150) -> dict:
    folder = store.exports_dir / "snapshots"
    folder.mkdir(parents=True, exist_ok=True)
    stem = Path(str(store.meta(doc_id).get("title") or "文档")).stem
    out = folder / f"{stem}-第{page_index + 1}页-截图-{datetime.now():%Y%m%d-%H%M%S}.png"
    with store.opened(doc_id) as doc:
        if page_index < 0 or page_index >= doc.page_count:
            raise DocumentError("页码超出范围")
        pix = doc[page_index].get_pixmap(dpi=int(_clamp(int(dpi or 150), 48, 300)), alpha=False, colorspace=fitz.csRGB)
        pix.save(str(out))
    return {"ok": True, "output": str(out.resolve()), "width": pix.width, "height": pix.height, "message": f"已保存第 {page_index + 1} 页截图：{out.name}"}


def recordings(store: DocumentStore) -> dict:
    items = []
    for kind, sub in (("翻页录屏 GIF", "screen-record"), ("截图", "snapshots")):
        d = store.exports_dir / sub
        if d.is_dir():
            for f in sorted(d.iterdir(), key=lambda p: p.stat().st_mtime, reverse=True)[:40]:
                if f.is_file():
                    items.append({"kind": kind, "name": f.name, "path": str(f.resolve()), "bytes": f.stat().st_size,
                                  "modified": datetime.fromtimestamp(f.stat().st_mtime).strftime("%Y-%m-%d %H:%M:%S")})
    return {"ok": True, "items": items, "total": len(items)}


# ───────────────────────────── 8. 论文工具（本地查重） ─────────────────────────────
def _split_sentences(text: str) -> list[str]:
    parts = re.split(r"[。！？!?；;\n\r]+", text or "")
    out = []
    for p in parts:
        s = re.sub(r"\s+", "", p)
        if len(s) >= 10:
            out.append(s)
    return out


def _history_path(store: DocumentStore) -> Path:
    return store.root / "plagiarism-history.json"


def plagiarism_check(store: DocumentStore, doc_id: str, other_ids: list[str] | None = None) -> dict:
    meta = store.meta(doc_id)

    def text_of(did):
        doc = store.open_pdf(store.working(did))
        try:
            return "\n".join(p.get_text("text") for p in doc)
        finally:
            doc.close()

    target_text = text_of(doc_id)
    target_sents = _split_sentences(target_text)
    if not target_sents:
        raise DocumentError("当前文档没有可比较的文字（扫描件请先 OCR）")
    ids = [i for i in (other_ids or []) if i and i != doc_id]
    if not ids:
        ids = [d["id"] for d in store.list_docs() if d["id"] != doc_id]
    compared = []
    matches = []
    matched_chars = 0
    for oid in ids:
        try:
            otitle = str(store.meta(oid).get("title") or oid)
            other_sents = _split_sentences(text_of(oid))
        except Exception:
            continue
        compared.append(otitle)
        if not other_sents:
            continue
        for s in target_sents:
            best = None
            best_ratio = 0.0
            for o in other_sents:
                if abs(len(o) - len(s)) > max(len(s), len(o)) * 0.6:
                    continue
                sm = difflib.SequenceMatcher(None, s, o)
                if sm.real_quick_ratio() < 0.75 or sm.quick_ratio() < 0.75:
                    continue
                r = sm.ratio()
                if r > best_ratio:
                    best_ratio = r
                    best = o
                if r >= 0.99:
                    break
            if best is not None and best_ratio >= 0.80:
                matches.append({"source": otitle, "sentence": s[:120], "matched": best[:120], "ratio": round(best_ratio, 3)})
                matched_chars += len(s)
            if len(matches) >= 120:
                break
        if len(matches) >= 120:
            break
    total_chars = sum(len(s) for s in target_sents)
    similarity = round(min(100.0, matched_chars / max(1, total_chars) * 100), 1)
    stamp = datetime.now().isoformat(timespec="seconds")
    hist = []
    hp = _history_path(store)
    if hp.is_file():
        try:
            hist = json.loads(hp.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            hist = []
    rec = {"at": stamp, "title": str(meta.get("title") or ""), "doc_id": doc_id, "similarity": similarity, "compared": compared,
           "match_count": len(matches), "sentences": len(target_sents)}
    hist.append(rec)
    hp.write_text(json.dumps(hist[-30:], ensure_ascii=False, indent=2), encoding="utf-8")
    return {"ok": True, "similarity": similarity, "matches": matches[:60], "match_count": len(matches),
            "sentences": len(target_sents), "compared": compared,
            "message": f"查重完成：与 {len(compared)} 个文档比较，文字重合度约 {similarity}%（{len(matches)} 处相似句子）"}


def plagiarism_history(store: DocumentStore) -> dict:
    hp = _history_path(store)
    hist = []
    if hp.is_file():
        try:
            hist = json.loads(hp.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            hist = []
    return {"ok": True, "history": list(reversed(hist))}


# ───────────────────────────── 9. 帮助 / 关于 / 格式面板 / 套件目录 ─────────────────────────────
def about(store: DocumentStore) -> dict:
    from . import __version__
    mods = []
    for name in ("core", "adapters", "pages", "pageops", "toolkit", "richcopy", "editorial", "ai", "translate", "ebooks", "compare", "extras", "suite", "ofd"):
        try:
            __import__(f"backend.{name}")
            mods.append(name)
        except Exception:
            pass
    return {"ok": True, "product": f"墨衡 PDF {__version__}", "version": __version__, "python": __import__("sys").version.split()[0],
            "pymupdf": getattr(fitz, "__version__", "") or str(fitz.VersionBind), "data_root": str(store.root), "exports": str(store.exports_dir),
            "modules": mods, "suite_version": SUITE_VERSION,
            "shortcuts": [["Ctrl+O", "打开文档"], ["Ctrl+S", "保存新版本"], ["Ctrl+P", "打印"], ["Ctrl+K", "命令面板"], ["Ctrl+,", "偏好设置"],
                          ["Ctrl+W", "关闭当前文件标签"], ["Ctrl+Tab", "切换文件标签"], ["Ctrl+Shift+F", "沉浸阅读"], ["Ctrl+Shift+B", "折叠侧栏"],
                          ["Ctrl+滚轮 / Ctrl+-", "缩放（页面工作区缩小到 70% 显示全部缩略图）"]],
            "capabilities": ["批注标注（高亮/下划线/删除线/波浪线/便签/文本框/打字机/印章/直线/箭头/测距/矩形/椭圆/手绘）", "表单控件（文本框/复选框/单选/下拉/列表框/按钮/填写/重置/扁平化/导出 CSV）",
                             "保护（密文标记与应用/清除、马赛克、AES-256 加密副本、解密副本、批量加密/移除密码）", "电子签章（手写文字签名/图片签名、签名域列表与签名值检测）",
                             "辅助功能（无障碍检查报告、基础标记与语言、图片替代文本）", "文档管理（标签/分类/星标/文件柜/文档雷达/报销单 DOCX/批量重命名）",
                             "录屏（翻页 GIF、页面截图、录制列表）", "论文查重（本地句子相似度、查重历史）", "AI 助手入口（复用本机/远程 AI 智编与翻译）"]}


def suite_catalog() -> dict:
    return {"ok": True, "annot_kinds": ANNOT_KINDS, "field_kinds": [
        {"id": "text", "label": "文本框"}, {"id": "checkbox", "label": "复选框"}, {"id": "radio", "label": "单选按钮"}, {"id": "combobox", "label": "下拉框"},
        {"id": "listbox", "label": "列表框"}, {"id": "button", "label": "按钮"}], "suite_version": SUITE_VERSION}


# ───────────────────────────── 10. 附加：页面图片 / 文档扁平化 / 骑缝章 ─────────────────────────────
def add_image_overlay(store: DocumentStore, doc_id: str, opt: dict) -> dict:
    image_data = opt.get("image_data")
    if not image_data:
        raise DocumentError("请选择要添加到页面的图片")
    page_index = int(opt.get("page") or 0)
    rect = opt.get("rect") if isinstance(opt.get("rect"), (list, tuple)) and len(opt.get("rect")) == 4 else [0.1, 0.1, 0.45, 0.35]
    x0, y0, x1, y1 = [float(v) for v in rect]
    img = pageops._decode_image(image_data)
    png = pageops._png_bytes(img, flatten=False)

    def op(doc):
        if page_index < 0 or page_index >= doc.page_count:
            raise DocumentError("页码超出范围")
        page = doc[page_index]
        if page.rotation:
            page.remove_rotation()
        pw, ph = page.rect.width, page.rect.height
        r = fitz.Rect(x0 * pw, y0 * ph, x1 * pw, y1 * ph) & page.rect
        if r.width < 4 or r.height < 4:
            raise DocumentError("图片区域太小")
        page.insert_image(r, stream=png, overlay=True, keep_proportion=bool(opt.get("keep_proportion", True)))

    store.mutate(doc_id, "在页面上添加图片", op)
    return {"ok": True, "message": f"已把图片添加到第 {page_index + 1} 页", "document": store.info(doc_id)}


def flatten_document(store: DocumentStore, doc_id: str, opt: dict) -> dict:
    flatten_annots = bool(opt.get("annots", True))
    flatten_widgets = bool(opt.get("widgets", True))
    if not flatten_annots and not flatten_widgets:
        raise DocumentError("至少选择扁平化注释或表单控件")

    def op(doc):
        doc.bake(annots=flatten_annots, widgets=flatten_widgets)

    store.mutate(doc_id, "扁平化文档（注释 / 表单转为页面内容）", op)
    return {"ok": True, "message": "已扁平化当前文档：注释与表单已合并进页面内容（可撤销）", "document": store.info(doc_id)}


def sign_seam(store: DocumentStore, doc_id: str, opt: dict) -> dict:
    start = max(1, int(opt.get("from_page") or 1))
    end = int(opt.get("to_page") or 0)
    image_data = opt.get("image_data")
    if image_data:
        # 图片骑缝章：把印章图片按页数垂直切条，逐页加盖在右侧或左侧边缘（可设高度占比 / 不透明度 / 方向 / 旋转）
        from PIL import Image as _PILImage
        import io as _io
        img = pageops._decode_image(image_data).convert("RGBA")
        opacity = _clamp(float(opt.get("opacity") if opt.get("opacity") is not None else 0.85), 0.05, 1.0)
        height_ratio = _clamp(float(opt.get("height_ratio") or 0.36), 0.05, 1.0)
        side = str(opt.get("side") or "right").lower()
        rotate = float(opt.get("rotate") or 0)
        if rotate:
            img = img.rotate(rotate, expand=True, resample=_PILImage.BICUBIC)
        max_splits = max(0, int(opt.get("max_splits") or 0))
        count_box = [0]
        last_box = [0]

        def op_img(doc):
            last = doc.page_count if not end else min(doc.page_count, end)
            count = last - start + 1
            if max_splits:
                count = min(count, max_splits)
            if count <= 0:
                raise DocumentError("骑缝章页码范围无效")
            count_box[0] = count
            last_box[0] = last
            iw, ih = img.size
            strip_w = iw / count
            for k in range(count):
                page = doc[start - 1 + k]
                if page.rotation:
                    page.remove_rotation()
                pw, ph = page.rect.width, page.rect.height
                left = int(round(k * strip_w))
                right = int(round((k + 1) * strip_w))
                strip = img.crop((max(0, left), 0, min(iw, max(left + 1, right)), ih))
                if opacity < 0.999:
                    alpha = strip.getchannel("A").point(lambda v: int(v * opacity))
                    strip.putalpha(alpha)
                buf = _io.BytesIO()
                strip.save(buf, format="PNG")
                target_h = ph * height_ratio
                target_w = target_h * strip.width / max(1, strip.height)
                max_w = pw * 0.22
                if target_w > max_w:
                    target_w = max_w
                y0 = (ph - target_h) / 2.0
                if side == "left":
                    x0 = max(2.0, pw * 0.02)
                else:
                    x0 = pw - target_w - max(2.0, pw * 0.02)
                page.insert_image(fitz.Rect(x0, y0, x0 + target_w, y0 + target_h), stream=buf.getvalue(), overlay=True, keep_proportion=False)

        store.mutate(doc_id, "添加图片骑缝章（按页切条）", op_img)
        return {"ok": True, "message": f"已把印章图片切为 {count_box[0]} 条并逐页加盖到第 {start}–{last_box[0]} 页{('左侧' if side == 'left' else '右侧')}（可撤销）", "document": store.info(doc_id)}
    text = str(opt.get("text") or opt.get("name") or "").strip()[:40]
    if not text:
        raise DocumentError("请输入骑缝章文字，或上传印章图片")
    color = _rgb(opt.get("color") or "#B91C1C", (0.72, 0.11, 0.11))

    def op(doc):
        last = doc.page_count if not end else min(doc.page_count, end)
        for i in range(start - 1, last):
            page = doc[i]
            if page.rotation:
                page.remove_rotation()
            pw, ph = page.rect.width, page.rect.height
            fs = _clamp(ph * 0.032, 10.0, 28.0)
            fontname, fontfile, sim_bold = pg.font_plan("hei", bold=True, italic=False, text=text)
            strip = fitz.Rect(pw - fs * 1.7, 0, pw - 2, ph)
            kw = dict(fontname=fontname, fontsize=fs, color=color, rotate=90, align=1, overlay=True)
            if fontfile:
                kw["fontfile"] = fontfile
            if sim_bold:
                kw["render_mode"] = 2
                kw["border_width"] = max(0.02, min(0.12, fs * 0.004))
            try:
                page.insert_textbox(strip, text, **kw)
            except Exception:
                pass

    store.mutate(doc_id, "添加骑缝章文字", op)
    return {"ok": True, "message": f"已在第 {start}–{end or '末'} 页右侧添加骑缝章文字（半章效果，可撤销）", "document": store.info(doc_id)}


# ───────────────────────────── 调度：直接供 server 调用 ─────────────────────────────
def doc_op(store: DocumentStore, doc_id: str, sub: str, method: str, body: dict) -> dict | None:
    """处理 /api/suite/docs/<id>/<sub> 下的操作，未匹配返回 None。"""
    body = body if isinstance(body, dict) else {}
    if sub == "annot" and method == "POST":
        return annot_add(store, doc_id, body)
    if sub == "annot/export" and method == "POST":
        return annot_export(store, doc_id, str(body.get("format") or "json"))
    if sub == "annot/clear" and method == "POST":
        return annot_clear(store, doc_id)
    if sub == "fields" and method == "GET":
        return list_fields(store, doc_id)
    if sub == "fields/add" and method == "POST":
        return add_field(store, doc_id, body)
    if sub == "fields/fill" and method == "POST":
        return fill_field(store, doc_id, body)
    if sub == "fields/reset" and method == "POST":
        return reset_fields(store, doc_id)
    if sub == "fields/flatten" and method == "POST":
        return flatten_fields(store, doc_id)
    if sub == "fields/export" and method == "POST":
        return export_fields(store, doc_id)
    if sub == "protect/redact" and method == "POST":
        return redact_op(store, doc_id, body)
    if sub == "protect/mosaic" and method == "POST":
        return mosaic_op(store, doc_id, body)
    if sub == "protect/encrypt" and method == "POST":
        return encrypt_copy(store, doc_id, body)
    if sub == "signature/add" and method == "POST":
        return sign_add(store, doc_id, body)
    if sub == "signature/list" and method == "GET":
        return sign_list(store, doc_id)
    if sub == "accessibility" and method == "GET":
        return accessibility_report(store, doc_id)
    if sub == "accessibility/tags" and method == "POST":
        return accessibility_basic_tags(store, doc_id)
    if sub == "accessibility/alt" and method == "POST":
        return set_image_alt(store, doc_id, body)
    if sub == "accessibility/export" and method == "POST":
        return export_accessibility_report(store, doc_id)
    if sub == "accessibility/images" and method == "GET":
        return list_images_alt(store, doc_id)
    if sub == "record-gif" and method == "POST":
        return flip_gif(store, doc_id, body)
    if sub == "snapshot" and method == "POST":
        return page_snapshot(store, doc_id, int(body.get("page") or 0), int(body.get("dpi") or 150))
    if sub == "plagiarism" and method == "POST":
        return plagiarism_check(store, doc_id, body.get("other_ids") or None)
    if sub == "format-block" and method == "POST":
        res = pageops.op_object(store, doc_id, {"action": "edit_text", "page": int(body.get("page") or 0), "rect": body.get("rect"),
                                                "text": str(body.get("text") or ""), "font": str(body.get("font") or "song"),
                                                "size": body.get("size"), "color": str(body.get("color") or "#1F2937"),
                                                "bold": bool(body.get("bold")), "italic": bool(body.get("italic")),
                                                "underline": bool(body.get("underline")), "align": str(body.get("align") or "left"),
                                                "rotate": int(body.get("rotate") or 0)})
        return {"ok": True, "message": res.get("message"), "document": res.get("document")}
    if sub == "image-add" and method == "POST":
        return add_image_overlay(store, doc_id, body)
    if sub == "flatten" and method == "POST":
        return flatten_document(store, doc_id, body)
    if sub == "sign/seam" and method == "POST":
        return sign_seam(store, doc_id, body)
    return None


def global_op(store: DocumentStore, path: str, method: str, query: dict, body: dict) -> dict | None:
    """处理 /api/suite/... 公共接口，未匹配返回 None。"""
    body = body if isinstance(body, dict) else {}
    if path == "/api/suite/catalog" and method == "GET":
        return suite_catalog()
    if path == "/api/suite/about" and method == "GET":
        return about(store)
    if path == "/api/suite/profiles" and method == "GET":
        return {"ok": True, "profiles": load_profiles(store)}
    if path == "/api/suite/profile" and method == "POST":
        return set_profile(store, body)
    if path == "/api/suite/profile/bulk" and method == "POST":
        return set_profiles_bulk(store, body)
    if path == "/api/suite/radar" and method == "GET":
        return radar(store, str(query.get("q", [""])[0] or ""))
    if path == "/api/suite/expense" and method == "POST":
        return expense_sheet(store, body.get("rows") or [], body.get("target") or None)
    if path == "/api/suite/rename" and method == "POST":
        return batch_rename(store, body.get("items") or [])
    if path == "/api/suite/recordings" and method == "GET":
        return recordings(store)
    if path == "/api/suite/plagiarism/history" and method == "GET":
        return plagiarism_history(store)
    if path == "/api/suite/batch-protect" and method == "POST":
        return batch_protect(store, body)
    if path == "/api/suite/decrypt" and method == "POST":
        return decrypt_copy(store, str(body.get("path") or ""), str(body.get("password") or ""), body.get("target") or None)
    return None
