"""Undoable PDF utilities that act on the current document, not on copies elsewhere."""
from __future__ import annotations

from datetime import datetime
from pathlib import Path
import re
from uuid import uuid4
from typing import Any

import pymupdf as fitz

from .core import DocumentError, DocumentStore, safe_name
from .pages import _check_indices
from . import compressors


META_FIELDS = ("title", "author", "subject", "keywords", "creator", "producer")
POSITIONS = ("bottom-center", "bottom-right", "bottom-left", "top-center", "top-right", "top-left")


def inspect_pdf(store: DocumentStore, doc_id: str) -> dict[str, Any]:
    p = store.working(doc_id)
    with store.opened(doc_id) as doc:
        meta = doc.metadata or {}
        total_images = sum(len(page.get_images(full=True)) for page in doc)
        total_links = sum(len(page.get_links()) for page in doc)
        toc = doc.get_toc(simple=True)
        info = store.info(doc_id)
        return {"document": info, "metadata": {k: str(meta.get(k) or "") for k in META_FIELDS},
                "size_bytes": p.stat().st_size, "page_count": doc.page_count, "images": total_images,
                "links": total_links, "bookmarks": len(toc), "encrypted": bool(doc.is_encrypted),
                "format": str(doc.metadata.get("format") or "PDF 1.7")}


def update_metadata(store: DocumentStore, doc_id: str, fields: dict[str, Any]) -> dict[str, Any]:
    if not isinstance(fields, dict):
        raise DocumentError("元数据应为对象")
    patch = {k: str(fields[k]).strip()[:4096] for k in META_FIELDS if k in fields}
    if not patch:
        raise DocumentError("请至少填写一项文档属性")

    def op(doc: fitz.Document) -> None:
        current = doc.metadata or {}
        meta = {k: str(current.get(k) or "") for k in META_FIELDS}
        meta.update(patch)
        doc.set_metadata(meta)

    store.mutate(doc_id, "更新文档属性", op)
    return inspect_pdf(store, doc_id)


def search_pdf(store: DocumentStore, doc_id: str, query: str, options: dict[str, Any] | None = None) -> dict[str, Any]:
    query = str(query or "").strip()
    if not query:
        raise DocumentError("请输入要搜索的文字")
    if len(query) > 300:
        raise DocumentError("搜索词过长")
    options = options or {}
    flags = fitz.TEXT_DEHYPHENATE
    if not options.get("ignore_case", True):
        flags |= fitz.TEXT_PRESERVE_LIGATURES  # no ignore-case; matching remains literal
    hits: list[dict[str, Any]] = []
    per_page_limit = 200
    with store.opened(doc_id) as doc:
        for pno in range(doc.page_count):
            page = doc[pno]
            rects = page.search_for(query, flags=flags)
            if not rects:
                continue
            # Build a short contextual line from the page's plain text.
            plain = " ".join(page.get_text("text").split())
            snippet = ""
            if plain:
                pos = plain.find(query) if options.get("ignore_case", True) else plain.lower().find(query.lower())
                if pos < 0:
                    pos = plain.lower().find(query.lower())
                if pos >= 0:
                    a, b = max(0, pos - 36), min(len(plain), pos + len(query) + 56)
                    snippet = ("…" if a else "") + plain[a:b] + ("…" if b < len(plain) else "")
            for rect in rects[:per_page_limit]:
                w, h = page.rect.width, page.rect.height
                hits.append({"page": pno, "rect": [round(rect.x0, 2), round(rect.y0, 2), round(rect.x1, 2), round(rect.y1, 2)],
                             "box": [round(rect.x0 / w, 5), round(rect.y0 / h, 5), round(rect.x1 / w, 5), round(rect.y1 / h, 5)],
                             "snippet": snippet})
            if len(hits) >= 2000:
                break
    counts: dict[int, int] = {}
    for hit in hits:
        counts[hit["page"]] = counts.get(hit["page"], 0) + 1
    return {"query": query, "hits": hits, "total": len(hits), "pages": [{"page": p, "count": c} for p, c in sorted(counts.items())]}


def _fmt_numbers(fmt: str, n: int, total: int) -> str:
    return fmt.replace("{n}", str(n)).replace("{total}", str(total))


def add_page_numbers(store: DocumentStore, doc_id: str, options: dict[str, Any] | None = None) -> dict[str, Any]:
    options = options or {}
    start = int(options.get("start", 1))
    fmt = str(options.get("format") or "{n}")[:40]
    if "{n}" not in fmt:
        raise DocumentError("页码格式需要包含 {n} 或 {total} 占位符")
    position = str(options.get("position") or "bottom-center")
    if position not in POSITIONS:
        raise DocumentError("页码位置无效")
    size = min(36.0, max(6.0, float(options.get("font_size", 10))))
    margin = min(120.0, max(10.0, float(options.get("margin", 24))))
    skip_first = max(0, int(options.get("skip_first", 0)))
    with store.opened(doc_id) as doc:
        total_pages = doc.page_count
        pages_raw = options.get("pages")
        if pages_raw:
            idxs = _check_indices(pages_raw, total_pages, allow_empty=True)
        else:
            idxs = list(range(total_pages))
    applied = 0
    def op(doc: fitz.Document) -> None:
        nonlocal applied
        printed = 0
        for ordinal, pno in enumerate(idxs):
            if pno < skip_first:
                continue
            page = doc[pno]
            txt = _fmt_numbers(fmt, start + printed, total_pages)
            printed += 1
            tw = fitz.get_text_length(txt, fontname="helv", fontsize=size)
            w, h = page.rect.width, page.rect.height
            x = margin if position.endswith("left") else w - margin - tw if position.endswith("right") else (w - tw) / 2
            y = h - margin if position.startswith("bottom") else margin + size
            page.insert_text((max(2, x), max(size + 2, min(h - 2, y))), txt, fontname="helv", fontsize=size,
                             color=(0.29, 0.35, 0.40), overlay=True)
            applied += 1
        if not applied:
            raise DocumentError("所选页面都被跳过了")
    store.mutate(doc_id, "添加页码", op)
    info = store.info(doc_id)
    return {"document": info, "numbered": applied, "pages": [p + 1 for p in idxs if p >= skip_first],
            "message": f"已为 {applied} 页写入页码；可撤销，原件未修改"}


def compress_pdf(store: DocumentStore, doc_id: str, mode: str = "fast", *, save_version: bool = False,
                 label: str = "", target: str | None = None, export_copy: bool = False,
                 profile: str = "", target_percent: float | None = None) -> dict[str, Any]:
    """对当前工作副本做无损或有损压缩，可选保存版本并另存 PDF。

    ``mode`` 保留 5.x 的 fast / balanced / extreme 无损模式；``profile`` 是 6.0
    的统一压缩方案（lossless / clarity / balanced / high / extreme / target）。
    有损方案仅重编码图像/对象流，绝不静默覆盖原件，且逐页校验页数、文字、
    链接与批注/表单数量；结果写入可撤销工作副本，保存版本由调用方显式选择。
    """
    use_profile = str(profile or "").strip().lower()
    use_mode = str(mode or "fast").strip().lower()
    if use_profile:
        if use_profile not in compressors.PROFILES:
            raise DocumentError("未知压缩方案：" + use_profile)
        plan = compressors.PROFILES[use_profile]
        label_info = plan
        descr = plan["label"]
    else:
        if use_mode not in compressors.MODES:
            raise DocumentError("未知的无损压缩模式：" + str(mode))
        label_info = compressors.MODES[use_mode]
        descr = label_info["label"]
    working = store.working(doc_id)
    tmp = working.with_name("toolkit-compress-" + uuid4().hex[:8] + ".pdf")
    with store.lock:
        try:
            if use_profile:
                result = compressors.optimize_pdf(working, tmp, profile=use_profile, target_percent=target_percent)
            else:
                result = compressors.optimize_pdf(working, tmp, mode=use_mode)
            applied = bool(result.get("applied"))
            if applied:
                store.apply_pdf_file(doc_id, f"{descr}压缩优化", tmp)
            info = store.info(doc_id)
            saved = None
            export_path = None
            if save_version:
                snap_label = (label or f"{descr}压缩").strip()[:80]
                out_target = target or None
                if not out_target and export_copy:
                    stem = safe_name(Path(str(info.get("title") or "document.pdf")).stem, "document")
                    number = len(info.get("versions") or []) + 1
                    out_target = str(store.exports_dir / f"{stem}-{snap_label}-v{number:03d}.pdf")
                    # Never overwrite an earlier exported copy with the same name.
                    if Path(out_target).exists():
                        out_target = str(Path(out_target).with_name(f"{Path(out_target).stem}-{datetime.now():%H%M%S}.pdf"))
                saved = store.save_version(doc_id, snap_label, out_target, force_new=True)
                # save_version()'s embedded document is the compact public
                # record (no per-page geometry). The tool API contract used by
                # the workspace needs the full info() with pages/toc so the
                # reader sidebar can render right after a save-as.
                info = store.info(doc_id)
                export_path = saved.get("exported")
            result["document"] = info
            result["saved_version"] = ({k: saved.get(k) for k in ("number", "label", "bytes", "sha256", "exported", "full_path", "unchanged")}
                                       if saved else None)
            result["exported"] = export_path
            result["undone_steps"] = len(store.meta(doc_id).get("undo", []))
            label_text = descr
            if applied:
                verify = "双 DPI 像素/文字校验通过" if result.get("lossless") else "页数/文字/链接/批注语义校验通过（图像已重编码）"
                msg = (f"已按「{label_text}」压缩：{result['before_bytes']:,} → {result['after_bytes']:,} 字节"
                       f"（-{result['saved_percent']:.2f}%），{result.get('winner') or '引擎'}，{verify}")
            else:
                msg = str(result.get("message") or "当前文件未找到更小的压缩候选，工作副本保持原样")
            if saved:
                msg += f"；已保存为 v{saved['number']:03d}"
                if export_path:
                    msg += f" 并另存：{export_path}"
            else:
                msg += "；可撤销" if applied else ""
            result["message"] = msg
            return result
        except compressors.CompressionError as exc:
            raise DocumentError(str(exc)) from exc
        finally:
            tmp.unlink(missing_ok=True)
