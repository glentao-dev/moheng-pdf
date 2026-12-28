"""墨衡 PDF 示例扩展后端：/api/ext/sample-backend-stats/stats"""
from __future__ import annotations


def register(api):
    @api.route("GET", "stats", "返回当前文档页数、版本与首页可编辑文本块数量")
    def stats(ctx):
        store = ctx["store"]
        doc_id = str((ctx.get("query") or {}).get("doc_id", [""])[0] or "")
        if not doc_id:
            return {"ok": False, "error": "缺少 doc_id"}
        info = store.info(doc_id)
        pages = info.get("page_count") or 0
        text_blocks = 0
        try:
            with store.opened(doc_id) as doc:
                if doc.page_count:
                    data = doc[0].get_text("dict")
                    text_blocks = sum(1 for b in data.get("blocks", []) if b.get("type") == 0 and any(
                        span.get("text", "").strip() for line in b.get("lines", []) for span in line.get("spans", [])))
        except Exception:
            pass
        return {"ok": True, "ext": "sample-backend-stats", "title": info.get("title"), "pages": pages,
                "version": info.get("current_version"), "text_blocks": text_blocks}
