"""墨衡 PDF 2.0 本地服务：同一套文档事务驱动桌面界面，并可由 CLI 调用。"""
from __future__ import annotations

from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, quote, unquote, urlsplit
from uuid import uuid4
import argparse
import json
import mimetypes
import os
import re
import shutil
import socket
import subprocess
import sys
import tempfile
import threading
import time
import traceback
import webbrowser

from . import __version__
from .core import DocumentError, DocumentStore, safe_name
from . import adapters, batch, cad, cad3d, cad_boq, cad_cli, cad_plot, cad_tools, compare, compressors, editorial, extensions, extras, layout, pages, pageops, richcopy, suite, tooldiscovery, toolkit
from .ai import AIError, AIService
from .ebooks import EbookLibrary, EbookError
from .scheduler import AdaptiveScheduler, ByteLRU
from .state import ReadingMemory
from .translate import TranslationService, TranslationError, PROVIDERS

ALLOWED_IMPORT = {".pdf", ".docx", ".doc", ".xlsx", ".xls", ".pptx", ".odt", ".ods", ".odp",
                  ".rtf", ".txt", ".md", ".markdown", ".html", ".htm", ".wps", ".png", ".jpg", ".jpeg", ".webp", ".bmp",
                   ".tif", ".tiff", ".gif", ".svg", ".dxf", ".dwg", ".csv", ".ofd",
                   ".mp4", ".mov", ".avi", ".mkv", ".webm", ".m4v", ".xlsm", ".json"}


class ApiError(Exception):
    def __init__(self, status: int, message: str):
        super().__init__(message)
        self.status = status


def as_int(value, default: int | None = None) -> int:
    try:
        return int(value)
    except (TypeError, ValueError):
        if default is None:
            raise ApiError(400, "页码或数值参数无效")
        return default


def read_text_pages(store: DocumentStore, doc_id: str, pages_arg: str = "all") -> dict:
    with store.opened(doc_id) as doc:
        total = doc.page_count
        chosen: list[int] = []
        if not pages_arg or pages_arg.lower() == "all":
            chosen = list(range(total))
        else:
            for token in pages_arg.split(","):
                token = token.strip()
                if not token:
                    continue
                if "-" in token:
                    a, b = token.split("-", 1)
                    chosen.extend(range(int(a) - 1, int(b)))
                else:
                    chosen.append(int(token) - 1)
        out = []
        for i in chosen:
            if i < 0 or i >= total:
                raise ApiError(400, "提取页码超出范围")
            p = doc[i]
            blocks = []
            for b in p.get_text("blocks", sort=True):
                if len(b) >= 7 and b[6] == 0 and str(b[4]).strip():
                    blocks.append({"x": b[0], "y": b[1], "text": str(b[4]).strip()})
            out.append({"index": i, "page": i + 1, "text": p.get_text("text", sort=True), "blocks": blocks})
        return {"doc_id": doc_id, "title": store.meta(doc_id)["title"], "page_count": total, "pages": out}


def _parse_page_spec(spec: str, total: int) -> list[int]:
    """Parse UI page ranges such as all / 2 / 1,3-5 into zero-based indices."""
    raw = (spec or "").strip().lower()
    if not raw or raw == "all":
        return list(range(total))
    chosen: list[int] = []
    for token in raw.split(","):
        token = token.strip()
        if not token:
            continue
        try:
            if "-" in token:
                a, b = token.split("-", 1)
                start, end = int(a), int(b)
                if start > end:
                    start, end = end, start
                for n in range(start, end + 1):
                    if 1 <= n <= total and (n - 1) not in chosen:
                        chosen.append(n - 1)
            else:
                n = int(token)
                if 1 <= n <= total and (n - 1) not in chosen:
                    chosen.append(n - 1)
        except ValueError:
            raise ApiError(400, "页码范围格式无效，例如 all、2 或 1,3-5")
    if not chosen:
        raise ApiError(400, "页码范围没有选中任何页面")
    return chosen


class App:
    def __init__(self, root: Path, data_dir: str | None = None):
        self.root = Path(root).resolve()
        self.ui = self.root / "ui"
        self.store = DocumentStore(data_dir)
        self.cad = cad.CadStore(self.store.root)
        self.last_seen = time.monotonic()
        self.memory = ReadingMemory(self.store.root / "reading-state.json")
        self.ebooks = EbookLibrary(self.store.root / "ebooks")
        self.scheduler = AdaptiveScheduler()
        self.page_cache = ByteLRU(int(self.scheduler.plan().get("cache_budget_mb", 64)) * 1024 * 1024)
        self.rich_cache = ByteLRU(12 * 1024 * 1024)
        self.translator = TranslationService(self.store.root / "translation")
        self.ai = AIService(self.store.root / "ai")

    def performance(self) -> dict:
        plan = self.scheduler.plan()
        self.page_cache.configure(int(plan["cache_budget_mb"]) * 1024 * 1024)
        telemetry = self.scheduler.telemetry()
        cpu = float(telemetry.get("cpu_percent") or 0)
        mem = float(telemetry.get("used_percent") or 0)
        gpu = telemetry.get("gpu") or {}
        gu = gpu.get("utilization") if gpu.get("available") else None
        load = max(cpu, mem, float(gu or 0))
        level = "light" if load < 55 else "balanced" if load < 82 else "heavy"
        return {"ok": True, "telemetry": telemetry, "plan": plan, "scheduler": self.scheduler.status(),
                "page_cache": self.page_cache.stats(), "load": level,
                 "capabilities": {"ebook_extensions": sorted(set([".epub", ".mobi", ".azw", ".azw3", ".fb2", ".fbz", ".txt", ".md", ".markdown", ".html", ".htm", ".xhtml", ".cbz"])),
                                 "memory_persistent": True, "pdf_tools": ["inspect", "metadata", "search", "page_numbers", "compress"],
                                 "translation_providers": list(PROVIDERS.keys())}}

    def api(self, method: str, path: str, query: dict, body, headers) -> tuple[int, object, str]:
        """返回 status, payload, content_type。二进制直接用 payload bytes 返回。"""
        s = self.store
        self.last_seen = time.monotonic()
        # ── 墨衡 5.7 · 全能套件接口（批注 / 表单 / 保护 / 签章 / 辅助 / 文档管理 / 录屏 / 查重 / 关于）──
        # ── 墨衡 5.8 · 扩展机制（安装 / 启停 / 新建 / 前端资源 / 后端扩展路由）──
        if path.startswith("/api/extensions"):
            try:
                if path == "/api/extensions" and method == "GET":
                    return 200, extensions.list_extensions(s), "application/json"
                if path == "/api/extensions/install" and method == "POST":
                    return 200, extensions.install_extension(s, str(body.get("path") or "")), "application/json"
                if path == "/api/extensions/toggle" and method == "POST":
                    return 200, extensions.toggle_extension(s, str(body.get("id") or ""), bool(body.get("enabled", True))), "application/json"
                if path == "/api/extensions/remove" and method == "POST":
                    return 200, extensions.remove_extension(s, str(body.get("id") or "")), "application/json"
                if path == "/api/extensions/create" and method == "POST":
                    return 200, extensions.create_extension(s, body if isinstance(body, dict) else {}), "application/json"
                mf = re.match(r"^/api/extensions/([a-z0-9][a-z0-9_-]{1,40})/file/(.+)$", path)
                if mf and method == "GET":
                    data, ct = extensions.read_asset(s, mf.group(1), unquote(mf.group(2)))
                    return 200, data, ct
            except DocumentError as exc:
                raise ApiError(400, str(exc)) from exc
            raise ApiError(404, "扩展接口不存在")
        # ── 墨衡 6.1 · CAD 编辑与批量出图接口 ──
        if path.startswith("/api/cad"):
            try:
                if path == "/api/cad/catalog" and method == "GET":
                    return 200, cad.catalog(), "application/json"
                if path == "/api/cad/docs" and method == "GET":
                    return 200, self.cad.list_docs(), "application/json"
                if path == "/api/cad/tools" and method == "GET":
                    return 200, cad_tools.catalog(), "application/json"
                if path == "/api/cad/new" and method == "POST":
                    return 200, self.cad.new_doc(str(body.get("title") or "未命名图纸"), str(body.get("template") or "metric")), "application/json"
                if path == "/api/cad/open" and method == "POST":
                    return 200, self.cad.open_path(str(body.get("path") or ""), body.get("title") or None), "application/json"
                if path == "/api/cad/plot/options" and method == "GET":
                    return 200, cad_plot.options(), "application/json"
                if path == "/api/cad/plot/run" and method == "POST":
                    return 200, cad_plot.run_batch(s, body if isinstance(body, dict) else {}), "application/json"
                if path == "/api/cad/plot/jobs" and method == "GET":
                    return 200, cad_plot.list_jobs(s, as_int(query.get("limit", ["20"])[0], 20)), "application/json"
                if path == "/api/cad/cli/status" and method == "GET":
                    return 200, {"ok": True, "cli": str(cad_cli.find_jz_cli() or ""), "node": shutil.which("node") or ""}, "application/json"
                if path == "/api/cad/vision/image" and method == "POST":
                    from . import cad_vision
                    src = str(body.get("path") or "").strip()
                    if not Path(src).is_file(): raise DocumentError("照片文件不存在")
                    doc, trace = cad_vision.vectorize_image_to_doc(src, body.get("options") or {})
                    created = self.cad.create_from_doc(doc, str(body.get("title") or (Path(src).stem + "-照片描图")), "image", src)
                    return 200, {"ok": True, "document": created["document"], "trace": trace}, "application/json"
                if path == "/api/cad/vision/video" and method == "POST":
                    from . import cad_vision
                    src = str(body.get("path") or "").strip()
                    if not Path(src).is_file(): raise DocumentError("视频文件不存在")
                    kdir = s.exports_dir / "cad-vision" / uuid4().hex[:12]
                    doc, trace = cad_vision.vectorize_video_to_doc(src, kdir, body.get("options") or {})
                    created = self.cad.create_from_doc(doc, str(body.get("title") or (Path(src).stem + "-视频描图")), "video", src)
                    return 200, {"ok": True, "document": created["document"], "trace": trace}, "application/json"
                if path == "/api/cad/vision/mobile" and method == "POST":
                    from . import cad_vision
                    doc, metrics = cad_vision.mobile_footprint_doc(body.get("points") or [], body.get("options") or {})
                    created = self.cad.create_from_doc(doc, str(body.get("title") or "手机现场测量"), "mobile-measure")
                    return 200, {"ok": True, "document": created["document"], "measure": metrics}, "application/json"
                mcad = re.match(r"^/api/cad/docs/([a-f0-9]{12})(?:/(.*))?$", path)
                if mcad:
                    did, sub = mcad.group(1), (mcad.group(2) or "").strip("/")
                    if method == "GET" and sub in ("", "scene"):
                        return 200, self.cad.scene(did), "application/json"
                    if method == "POST" and sub == "undo":
                        return 200, self.cad.undo(did), "application/json"
                    if method == "POST" and sub == "redo":
                        return 200, self.cad.redo(did), "application/json"
                    if method == "POST" and sub == "layer":
                        b = body if isinstance(body, dict) else {}
                        res = self.cad.layer_op(did, str(b.get("action") or ""), b)
                        return 200, {**res, "scene": self.cad.scene(did)}, "application/json"
                    if method == "POST" and sub == "entity":
                        res = self.cad.add_entity(did, body if isinstance(body, dict) else {})
                        return 200, {**res, "scene": self.cad.scene(did)}, "application/json"
                    if method == "POST" and sub == "entity/update":
                        b = body if isinstance(body, dict) else {}
                        res = self.cad.update_entity(did, str(b.get("handle") or ""), b.get("changes") or {})
                        return 200, {**res, "scene": self.cad.scene(did)}, "application/json"
                    if method == "POST" and sub == "delete":
                        b = body if isinstance(body, dict) else {}
                        res = self.cad.delete_entities(did, b.get("handles") or [])
                        return 200, {**res, "scene": self.cad.scene(did)}, "application/json"
                    if method == "POST" and sub == "transform":
                        res = self.cad.transform_entities(did, body if isinstance(body, dict) else {})
                        return 200, {**res, "scene": self.cad.scene(did)}, "application/json"
                    if method == "POST" and sub == "tool":
                        b = body if isinstance(body, dict) else {}
                        return 200, self.cad.run_tool(did, str(b.get("tool") or ""), b), "application/json"
                    if method == "GET" and sub == "model3d":
                        opts = {k: query.get(k, [None])[0] for k in ("wall_height", "column_height", "roof", "roof_height", "slab", "slab_thickness") if query.get(k, [None])[0] not in (None, "")}
                        return 200, cad3d.build_model_from_path(self.cad._working(did), opts), "application/json"
                    if method == "POST" and sub == "model3d/export":
                        b = body if isinstance(body, dict) else {}
                        opts = b.get("options") if isinstance(b.get("options"), dict) else {}
                        model = cad3d.build_model_from_path(self.cad._working(did), opts)
                        meta = self.cad._meta(did); stem = Path(str(meta.get("title") or "model")).stem
                        res = cad3d.export_model(model, str(b.get("format") or "gltf"), s.exports_dir / "model3d", stem + "-3d-" + time.strftime("%Y%m%d-%H%M%S"))
                        res["stats"] = model["stats"]
                        return 200, res, "application/json"
                    if method == "POST" and sub == "jz/takeoff":
                        meta = self.cad._meta(did)
                        return 200, cad_cli.takeoff(s, self.cad._working(did), str(meta.get("title") or "drawing")), "application/json"
                    if method == "POST" and sub == "jz/compare":
                        b = body if isinstance(body, dict) else {}
                        a_meta = self.cad._meta(did); a_w = self.cad._working(did)
                        other = str(b.get("other_id") or "").strip()
                        if other:
                            b_meta = self.cad._meta(other); b_w = self.cad._working(other); b_title = str(b_meta.get("title") or other)
                        else:
                            b_raw = str(b.get("other_path") or "").strip().strip('"')
                            b_w = Path(b_raw).expanduser()
                            if not b_w.is_file(): raise DocumentError("对比图纸路径不存在")
                            b_title = b_w.name
                        return 200, cad_cli.compare(s, a_w, str(a_meta.get("title") or did), b_w, b_title), "application/json"
                    if method == "GET" and sub == "boq":
                        meta = self.cad._meta(did)
                        return 200, cad_boq.build_boq(s, self.cad._working(did), str(meta.get("title") or did), None), "application/json"
                    if method == "POST" and sub == "boq/export":
                        b = body if isinstance(body, dict) else {}
                        meta = self.cad._meta(did)
                        return 200, cad_boq.export_boq(s, self.cad._working(did), str(meta.get("title") or did), b.get("project_name") or None), "application/json"
                    if method == "POST" and sub == "boq/compare":
                        b = body if isinstance(body, dict) else {}
                        src = str(b.get("path") or "").strip().strip('"')
                        if not Path(src).is_file(): raise DocumentError("导入清单文件不存在")
                        meta = self.cad._meta(did); title = str(meta.get("title") or did)
                        drawing = cad_boq.build_boq(s, self.cad._working(did), title, b.get("project_name") or None)
                        cmp = cad_boq.compare_boq(s, drawing, Path(src), b.get("project_name") or None)
                        cmp["export"] = cad_boq.export_compare(s, cmp, drawing)
                        return 200, cmp, "application/json"
                    if method == "POST" and sub == "design-notes":
                        b = body if isinstance(body, dict) else {}
                        meta = self.cad._meta(did)
                        return 200, cad_boq.export_design_notes(s, self.cad._working(did), str(meta.get("title") or did), b.get("project_name") or None), "application/json"
                    if method == "POST" and sub == "export":
                        b = body if isinstance(body, dict) else {}
                        return 200, self.cad.export_doc(did, b.get("target") or None, str(b.get("format") or "dxf")), "application/json"
                raise ApiError(404, "CAD 接口不存在")
            except (DocumentError, ValueError, TypeError) as exc:
                raise ApiError(400, str(exc)) from exc
        if path.startswith("/api/ext/"):
            try:
                res = extensions.dispatch_backend(self, s, path, method, query, body, headers)
            except DocumentError as exc:
                raise ApiError(400, str(exc)) from exc
            if res is None:
                raise ApiError(404, "扩展后端路由不存在（扩展未启用或未注册该路径）")
            return 200, res if isinstance(res, dict) else {"ok": True, "result": res}, "application/json"
        if path.startswith("/api/suite/"):
            try:
                if path.startswith("/api/suite/docs/"):
                    ms = re.match(r"^/api/suite/docs/([a-f0-9]{12})/(.*)$", path)
                    if not ms:
                        raise ApiError(404, "接口不存在")
                    sub_s = ms.group(2).strip("/")
                    if sub_s == "impose" and method == "POST":
                        return 200, layout.impose(s, ms.group(1), body if isinstance(body, dict) else {}), "application/json"
                    if sub_s == "pdf-version" and method == "POST":
                        return 200, layout.convert_version(s, ms.group(1), body if isinstance(body, dict) else {}), "application/json"
                    res = suite.doc_op(s, ms.group(1), sub_s, method, body)
                    if res is None:
                        raise ApiError(404, "接口不存在或方法不匹配")
                    return 200, res, "application/json"
                res = suite.global_op(s, path, method, query, body)
                if res is None:
                    raise ApiError(404, "接口不存在或方法不匹配")
                return 200, res, "application/json"
            except DocumentError as exc:
                raise ApiError(400, str(exc)) from exc
        if path == "/api/ai/status" and method == "GET":
            return 200, self.ai.public_settings(), "application/json"
        if path == "/api/ai/scan" and method == "POST":
            endpoints = self.ai.scan_local(True)
            return 200, {"ok": True, "endpoints": endpoints, "scanned_at": self.ai.scanned_at}, "application/json"
        if path == "/api/ai/settings" and method == "POST":
            try:
                return 200, self.ai.save_settings(body), "application/json"
            except AIError as exc:
                raise ApiError(400, str(exc)) from exc
        if path == "/api/ai/models" and method == "POST":
            try:
                return 200, self.ai.list_models(body), "application/json"
            except AIError as exc:
                raise ApiError(502, str(exc)) from exc
        if path == "/api/ai/test" and method == "POST":
            try:
                return 200, self.ai.test(body), "application/json"
            except AIError as exc:
                raise ApiError(502, str(exc)) from exc
        if path == "/api/ai/chat" and method == "POST":
            try:
                return 200, self.ai.chat(body), "application/json"
            except AIError as exc:
                raise ApiError(502, str(exc)) from exc
        if path == "/api/editorial/rules" and method == "GET":
            cats = [c.strip() for c in query.get("cats", [""])[0].split(",") if c.strip()]
            return 200, editorial.rule_catalog(categories=cats or None, level=query.get("level", [""])[0] or None, text=query.get("q", [""])[0]), "application/json"
        if path == "/api/editorial/review" and method == "POST":
            try:
                text, meta = editorial.extract_text(self.store, self.ebooks, body)
                cats = body.get("cats") or body.get("categories")
                if isinstance(cats, str):
                    cats = [c.strip() for c in cats.split(",") if c.strip()]
                min_level = str(body.get("min_level") or "info")
                style = bool(body.get("style", True))
                result = editorial.review_text(text, meta, categories=cats if isinstance(cats, list) and cats else None, min_level=min_level, style=style)
                return 200, result, "application/json"
            except (DocumentError, EbookError, ValueError) as exc:
                raise ApiError(400, str(exc)) from exc
        if path == "/api/editorial/extract" and method == "POST":
            try:
                text, meta = editorial.extract_text(self.store, self.ebooks, body)
                original_chars = len(text)
                try:
                    limit = int(body.get("limit") or 0)
                except (TypeError, ValueError):
                    limit = 0
                if limit > 0 and len(text) > limit:
                    text = text[:limit]
                    meta = {**meta, "truncated": True, "original_chars": original_chars}
                public_meta = {k: v for k, v in meta.items() if k not in ("ranges", "chapter_titles")}
                return 200, {"ok": True, "text": text, "chars": len(text), "original_chars": original_chars, "meta": public_meta}, "application/json"
            except (DocumentError, EbookError, ValueError) as exc:
                raise ApiError(400, str(exc)) from exc
        if path == "/api/editorial/fix" and method == "POST":
            try:
                text, meta = editorial.extract_text(self.store, self.ebooks, body)
                cats = body.get("cats") or body.get("categories")
                if isinstance(cats, str):
                    cats = [c.strip() for c in cats.split(",") if c.strip()]
                min_level = str(body.get("min_level") or "info")
                style = bool(body.get("style", True))
                fixed = editorial.apply_safe_fixes(text, categories=cats if isinstance(cats, list) and cats else None, min_level=min_level, style=style)
                after = editorial.review_text(fixed["fixed_text"], meta, categories=cats if isinstance(cats, list) and cats else None, min_level=min_level, style=style)
                fixed.update({"title": meta.get("title") or "未命名文稿", "source_label": meta.get("source_label") or "", "after": {"issues": after["issues"], "by_level": after["by_level"], "score": after["score"], "verdict": after["verdict"], "summary": after["summary"]}})
                return 200, fixed, "application/json"
            except (DocumentError, EbookError, ValueError) as exc:
                raise ApiError(400, str(exc)) from exc
        if path == "/api/editorial/report" and method == "POST":
            try:
                text, meta = editorial.extract_text(self.store, self.ebooks, body)
                cats = body.get("cats") or body.get("categories")
                if isinstance(cats, str):
                    cats = [c.strip() for c in cats.split(",") if c.strip()]
                result = editorial.review_text(text, meta, categories=cats if isinstance(cats, list) and cats else None, min_level=str(body.get("min_level") or "info"), style=bool(body.get("style", True)))
                markdown = editorial.report_markdown(result)
                stem = safe_name(str(meta.get("title") or "审校报告"), "审校报告.pdf")
                stem = re.sub(r"\.[A-Za-z0-9]{1,8}$", "", stem) or "审校报告"
                stamp = time.strftime("%Y%m%d-%H%M%S")
                out_dir = s.exports_dir
                out_dir.mkdir(parents=True, exist_ok=True)
                md_path = out_dir / f"审校报告-{stem}-{stamp}.md"
                json_path = out_dir / f"审校报告-{stem}-{stamp}.json"
                md_path.write_text(markdown, encoding="utf-8")
                json_path.write_text(json.dumps(result, ensure_ascii=False, indent=2), encoding="utf-8")
                return 200, {"ok": True, "file": str(md_path), "json_file": str(json_path), "bytes": md_path.stat().st_size, "summary": result["summary"]}, "application/json"
            except (DocumentError, EbookError, ValueError) as exc:
                raise ApiError(400, str(exc)) from exc
        if path == "/api/recent-locations" and method == "GET":
            locations = []
            for d in s.list_docs():
                path_value = str(d.get("original_path") or "")
                note = "原始地址"
                if not path_value or not Path(path_value).is_file():
                    path_value = str(d.get("working") or "")
                    note = "本地工作副本"
                locations.append({"kind": "doc", "id": d.get("id", ""), "title": d.get("title", ""), "path": path_value, "exists": bool(path_value and Path(path_value).is_file()), "updated_at": d.get("updated_at") or d.get("opened_at") or "", "label": "PDF 文档", "detail": f"{d.get('page_count', '')} 页", "note": note})
            for b in self.ebooks.list_books():
                path_value = str(b.get("source_path") or "")
                note = "原始地址"
                if not path_value:
                    fallback = self.ebooks.root / b["id"] / ("source" + str(b.get("ext") or ""))
                    if fallback.is_file():
                        path_value = str(fallback)
                        note = "本地书库副本"
                locations.append({"kind": "ebook", "id": b.get("id", ""), "title": b.get("title", ""), "path": path_value, "exists": bool(path_value and Path(path_value).is_file()), "updated_at": b.get("updated_at") or "", "label": b.get("format") or "电子书", "detail": f"{len(b.get('chapters') or [])} 章", "note": note})
            locations.sort(key=lambda x: str(x.get("updated_at") or ""), reverse=True)
            return 200, {"ok": True, "locations": locations[:60], "total": len(locations)}, "application/json"
        if path == "/api/ping" and method in ("GET", "POST"):
            return 200, {"ok": True, "version": __version__}, "application/json"
        if path == "/api/health" and method == "GET":
            try:
                eng = str(adapters.engine_script())
            except DocumentError:
                eng = ""
            tools_info = tooldiscovery.status()["tools"]
            return 200, {"ok": True, "version": __version__, "engine": eng, "python": sys.executable,
                         "data_root": str(s.root), "exports": str(s.exports_dir), "pid": os.getpid(),
                         "platform": sys.platform, "capabilities": {
                             "native_ocr": os.name == "nt", "print_backend": "win32" if os.name == "nt" else "cups",
                             "file_reveal": "explorer" if os.name == "nt" else ("finder" if sys.platform == "darwin" else "xdg-open"),
                             "browser_window": "none", "desktop_window": "webview2-native", "pwa": True,
                             "languages": ["zh-CN", "zh-TW", "en-US", "ja-JP"],
                             "batch": True, "compression_profiles": list(compressors.PROFILES.keys()),
                             "tesseract": bool(tools_info["tesseract"].get("available")),
                             "ghostscript": bool(tools_info["ghostscript"].get("available")),
                             "cad": True, "cad_edit": True, "cad_batch_plot": True,
                             "system_locale": extras.system_locale(),
                         }}, "application/json"
        if path == "/api/formats" and method == "GET":
            return 200, {"formats": adapters.EXPORT_FORMATS,
                         "import_extensions": sorted(ALLOWED_IMPORT)}, "application/json"
        if path == "/api/page-setup/catalog" and method == "GET":
            return 200, pageops.catalog(), "application/json"
        # ── 墨衡 5.6 · 文件中心整合能力 ──
        if path == "/api/settings" and method == "GET":
            settings = extras.load_settings(s)
            sys_locale = extras.system_locale()
            return 200, {"ok": True, "settings": settings, "system_locale": sys_locale,
                         "resolved_language": extras.resolve_ui_language(settings.get("language"), sys_locale),
                         "supported_languages": list(extras.SUPPORTED_UI_LANGUAGES)}, "application/json"
        if path == "/api/settings" and method == "POST":
            settings = extras.save_settings(s, body if isinstance(body, dict) else {})
            sys_locale = extras.system_locale()
            return 200, {"ok": True, "settings": settings, "system_locale": sys_locale,
                         "resolved_language": extras.resolve_ui_language(settings.get("language"), sys_locale),
                         "supported_languages": list(extras.SUPPORTED_UI_LANGUAGES)}, "application/json"
        if path == "/api/browse" and method == "GET":
            try:
                return 200, extras.browse(s, query.get("path", [""])[0] or None), "application/json"
            except DocumentError as exc:
                raise ApiError(400, str(exc)) from exc
        if path == "/api/print/batch" and method == "POST":
            try:
                return 200, extras.batch_print(s, body.get("items") or [], body.get("options") or {}), "application/json"
            except DocumentError as exc:
                raise ApiError(400, str(exc)) from exc
        if path == "/api/print/jobs" and method == "GET":
            return 200, {"ok": True, **extras.print_jobs(s)}, "application/json"
        if path == "/api/invoice/scan" and method == "POST":
            try:
                return 200, extras.invoice_scan(s, body.get("files") or []), "application/json"
            except DocumentError as exc:
                raise ApiError(400, str(exc)) from exc
        if path == "/api/invoice/export" and method == "POST":
            try:
                return 200, extras.invoice_export(s, body.get("rows") or [], body.get("target") or None), "application/json"
            except DocumentError as exc:
                raise ApiError(400, str(exc)) from exc
        if path == "/api/print/templates" and method == "GET":
            return 200, {"ok": True, "templates": extras.PRINT_TEMPLATES}, "application/json"
        if path == "/api/print/templates/generate" and method == "POST":
            try:
                return 200, extras.generate_print_template(s, str(body.get("template") or "lined"), str(body.get("size") or "A4"),
                                                           str(body.get("orientation") or "portrait"), body.get("target") or None), "application/json"
            except DocumentError as exc:
                raise ApiError(400, str(exc)) from exc
        if path == "/api/index/status" and method == "GET":
            return 200, extras.index_status(s), "application/json"
        if path == "/api/index/build" and method == "POST":
            try:
                return 200, extras.index_build(s, body.get("doc_ids") or None), "application/json"
            except DocumentError as exc:
                raise ApiError(400, str(exc)) from exc
        if path == "/api/index/search" and method == "POST":
            try:
                return 200, extras.index_search(s, str(body.get("query") or ""), body.get("doc_id") or None, int(body.get("limit") or 60)), "application/json"
            except DocumentError as exc:
                raise ApiError(400, str(exc)) from exc
        if path == "/api/index/remove" and method == "POST":
            try:
                return 200, extras.index_remove(s, str(body.get("doc_id") or "")), "application/json"
            except DocumentError as exc:
                raise ApiError(400, str(exc)) from exc
        if path == "/api/actions" and method == "GET":
            return 200, {"ok": True, **extras.actions_catalog(s)}, "application/json"
        if path == "/api/actions/run" and method == "POST":
            try:
                return 200, extras.run_action(s, str(body.get("action") or ""), str(body.get("doc_id") or ""), body.get("options") or {}), "application/json"
            except DocumentError as exc:
                raise ApiError(400, str(exc)) from exc
        if path == "/api/uploads" and method == "POST":
            name = safe_name(query.get("name", ["asset.png"])[0])
            if Path(name).suffix.lower() not in ALLOWED_IMPORT:
                raise ApiError(400, "暂不支持该文件类型：" + Path(name).suffix)
            data = body if isinstance(body, bytes) else b""
            if not data:
                raise ApiError(400, "上传内容为空")
            if len(data) > 300 * 1024 * 1024:
                raise ApiError(413, "单文件超过 300 MB 上限")
            staged = s.upload_bytes(name, data)
            return 200, {"ok": True, "path": str(staged), "name": name, "bytes": len(data)}, "application/json"
        if path == "/api/printers" and method == "GET":
            return 200, {"printers": adapters.printers()}, "application/json"
        if path == "/api/performance" and method == "GET":
            return 200, self.performance(), "application/json"
        if path == "/api/compress/engines" and method == "GET":
            return 200, compressors.engine_status(), "application/json"
        if path == "/api/tools/status" and method == "GET":
            return 200, tooldiscovery.status(), "application/json"
        if path == "/api/batch/options" and method == "GET":
            return 200, batch.options(), "application/json"
        if path == "/api/batch/run" and method == "POST":
            try:
                return 200, batch.run_batch(s, body if isinstance(body, dict) else {}), "application/json"
            except (DocumentError, compressors.CompressionError) as exc:
                raise ApiError(400, str(exc)) from exc
        if path == "/api/batch/jobs" and method == "GET":
            try:
                return 200, batch.list_jobs(s, as_int(query.get("limit", ["20"])[0], 20)), "application/json"
            except (DocumentError, ValueError) as exc:
                raise ApiError(400, str(exc)) from exc
        if path == "/api/performance/mode" and method == "POST":
            try:
                self.scheduler.set_mode(str(body.get("mode") or "auto"))
            except ValueError as exc:
                raise ApiError(400, str(exc)) from exc
            return 200, self.performance(), "application/json"
        if path == "/api/performance/cache/clear" and method == "POST":
            self.page_cache.clear()
            return 200, self.performance(), "application/json"
        if path == "/api/translate/status" and method == "GET":
            return 200, self.translator.status(), "application/json"
        if path == "/api/translate/settings" and method == "POST":
            try:
                return 200, self.translator.save_settings(body), "application/json"
            except TranslationError as exc:
                raise ApiError(400, str(exc)) from exc
        if path == "/api/translate/cache/clear" and method == "POST":
            return 200, self.translator.clear_cache(), "application/json"
        if path == "/api/translate" and method == "POST":
            try:
                return 200, self.translator.translate(body.get("text"), body.get("source", "auto"), body.get("target", "zh-CN")), "application/json"
            except TranslationError as exc:
                raise ApiError(400, str(exc)) from exc
        if path == "/api/translate/batch" and method == "POST":
            try:
                return 200, self.translator.batch(body.get("texts"), body.get("source", "auto"), body.get("target", "zh-CN")), "application/json"
            except TranslationError as exc:
                raise ApiError(400, str(exc)) from exc
        if path == "/api/ebooks" and method == "GET":
            return 200, {"books": self.ebooks.list_books(), "extensions": sorted(set([".epub", ".mobi", ".azw", ".azw3", ".fb2", ".fbz", ".txt", ".md", ".markdown", ".html", ".htm", ".xhtml", ".cbz"]))}, "application/json"
        if path == "/api/ebooks/import" and method == "POST":
            name = safe_name(query.get("name", ["book.epub"])[0], "book.epub")
            data = body if isinstance(body, bytes) else b""
            try:
                book = self.ebooks.import_bytes(name, data)
            except EbookError as exc:
                raise ApiError(400, str(exc)) from exc
            return 200, {"ok": True, "book": book}, "application/json"
        if path == "/api/ebooks/open" and method == "POST":
            target = str(body.get("path") or "").strip().strip('"')
            if not target:
                raise ApiError(400, "请给出本机电子书路径")
            try:
                book = self.ebooks.import_path(target)
            except EbookError as exc:
                raise ApiError(400, str(exc)) from exc
            return 200, {"ok": True, "book": book}, "application/json"
        mr = re.match(r"^/api/reading-state/([A-Za-z0-9_.:-]{1,180})$", path)
        if mr:
            key = mr.group(1)
            try:
                if method == "GET":
                    return 200, {"key": key, "state": self.memory.get(key)}, "application/json"
                if method == "POST":
                    value = body.get("state") if isinstance(body, dict) and "state" in body else body
                    return 200, {"ok": True, "key": key, "state": self.memory.put(key, value)}, "application/json"
                if method == "DELETE":
                    return 200, {"ok": True, "deleted": self.memory.delete(key)}, "application/json"
            except ValueError as exc:
                raise ApiError(400, str(exc)) from exc
        me = re.match(r"^/api/ebooks/([a-f0-9]{12})(?:/(.*))?$", path)
        if me:
            book_id, sub = me.group(1), (me.group(2) or "").strip("/")
            try:
                if method == "GET" and sub == "":
                    return 200, self.ebooks.get(book_id), "application/json"
                if method == "GET" and sub == "cover":
                    data, ct = self.ebooks.cover(book_id)
                    return 200, data, ct
                if method == "GET" and sub.startswith("assets/"):
                    data, ct = self.ebooks.asset(book_id, sub[len("assets/"):])
                    return 200, data, ct
                mc = re.fullmatch(r"chapter/(\d+)", sub)
                if method == "GET" and mc:
                    return 200, self.ebooks.chapter(book_id, int(mc.group(1))), "application/json"
                if method == "POST" and sub == "delete":
                    return 200, {"ok": True, "deleted": self.ebooks.delete(book_id)}, "application/json"
            except EbookError as exc:
                raise ApiError(404, str(exc)) from exc
            raise ApiError(404, "电子书接口不存在")
        if path == "/api/docs" and method == "GET":
            return 200, {"docs": s.list_docs()}, "application/json"
        if path == "/api/docs/new" and method == "POST":
            d = s.create_blank(str(body.get("title") or "未命名文档"), str(body.get("size") or "A4"))
            return 200, {"ok": True, "document": s.info(d["id"])}, "application/json"
        if path == "/api/docs/open" and method == "POST":
            target = str(body.get("path") or "").strip().strip('"')
            if not target:
                raise ApiError(400, "请给出本机文件路径")
            p = Path(target).expanduser()
            if not p.exists() and "\\" in target:
                try:
                    alt = Path(target.replace("\\", "/")).expanduser()
                    if alt.exists():
                        p = alt
                except OSError:
                    pass
            if not p.exists():
                raise ApiError(404, "路径不存在：" + target)
            result_docs = []
            files = [p] if p.is_file() else [x for x in sorted(p.iterdir()) if x.is_file() and x.suffix.lower() in ALLOWED_IMPORT]
            if not files:
                raise ApiError(400, "目录中没有支持的文件")
            for item in files[:60]:
                if item.suffix.lower() not in ALLOWED_IMPORT:
                    if len(files) == 1:
                        raise ApiError(400, "暂不支持该文件类型：" + item.suffix)
                    continue
                meta = adapters.import_document(s, item)
                result_docs.append(s.info(meta["id"]))
            return 200, {"ok": True, "documents": result_docs, "document": result_docs[0]}, "application/json"
        if path == "/api/docs/upload" and method == "POST":
            name = safe_name(query.get("name", ["upload.pdf"])[0])
            if Path(name).suffix.lower() not in ALLOWED_IMPORT:
                raise ApiError(400, "暂不支持该文件类型：" + Path(name).suffix)
            data = body if isinstance(body, bytes) else b""
            if not data:
                raise ApiError(400, "上传内容为空")
            if len(data) > 500 * 1024 * 1024:
                raise ApiError(413, "单文件超过 500 MB 上限")
            staged = s.upload_bytes(name, data)
            try:
                meta = adapters.import_document(s, staged, display_name=name)
            finally:
                staged.unlink(missing_ok=True)
            return 200, {"ok": True, "document": s.info(meta["id"])}, "application/json"
        if path == "/api/reveal" and method == "POST":
            adapters.reveal(str(body.get("path") or ""))
            return 200, {"ok": True}, "application/json"
        if path == "/api/print" and method == "POST":
            return 200, adapters.print_document(s, str(body.get("id") or ""), body.get("printer"),
                                                 body.get("copies", 1), body.get("pages") or None,
                                                 bool(body.get("dry_run", False))), "application/json"
        if path == "/api/merge" and method == "POST":
            d = pages.merge(s, body.get("items") or [], str(body.get("title") or "合并文档"))
            return 200, {"ok": True, "document": s.info(d["id"])}, "application/json"
        if path == "/api/compare" and method == "POST":
            # A comparison is expressed in terms of two peer documents, so it
            # belongs at the collection level (the docs/{old}/compare route
            # below remains as a backwards-compatible alias).
            old_id, new_id = str(body.get("old_id") or ""), str(body.get("new_id") or "")
            if not re.fullmatch(r"[a-f0-9]{12}", old_id) or not re.fullmatch(r"[a-f0-9]{12}", new_id):
                raise ApiError(400, "请选择新旧两份文档")
            if old_id == new_id:
                raise ApiError(400, "旧版和新版需要是两份不同的文档")
            res = compare.compare_documents(s, old_id, new_id, body.get("title") or None)
            res["annotated_doc"] = s.info(res["annotated_doc"]["id"])
            return 200, {"ok": True, **res}, "application/json"

        m = re.match(r"^/api/docs/([a-f0-9]{12})(?:/(.*))?$", path)
        if not m:
            raise ApiError(404, "接口不存在")
        doc_id, sub = m.group(1), (m.group(2) or "").strip("/")
        seg = sub.split("/") if sub else []

        if method == "GET" and sub == "":
            return 200, s.info(doc_id), "application/json"
        if method == "GET" and sub == "download":
            data = s.working(doc_id).read_bytes()
            return 200, data, "application/pdf"
        if method == "GET" and len(seg) == 2 and seg[0] in {"page", "thumb"}:
            index = as_int(seg[1])
            # Include mutable state in the cache key so edited/undo versions never reuse stale pixels.
            dmeta = s.meta(doc_id)
            rev = f"{dmeta.get('updated_at','')}:{len(dmeta.get('undo', []))}:{dmeta.get('saved_sha','')[:12]}"
            dpi = as_int(query.get("dpi", [110 if seg[0] == "page" else 40])[0])
            key = (doc_id, seg[0], index, dpi, rev)
            prefetched = query.get("prefetch", ["0"])[0] in ("1", "true")
            cached = self.page_cache.get(key) if not prefetched else None
            if cached is not None:
                return 200, cached, "image/png"
            with self.scheduler.slot(priority=9 if prefetched else 0, label=f"{seg[0]}:{index}"):
                cached = self.page_cache.get(key)
                if cached is None:
                    cached = pages.render_png(s, doc_id, index, dpi)
                    self.page_cache.put(key, cached, len(cached) + 256)
            return 200, cached, "image/png"
        if method == "GET" and sub == "layout":
            return 200, pages.layout_page(s, doc_id, as_int(query.get("index", [0])[0])), "application/json"
        if method == "GET" and sub == "text":
            return 200, read_text_pages(s, doc_id, query.get("pages", ["all"])[0]), "application/json"
        if method == "GET" and sub == "rich":
            spec = query.get("pages", ["all"])[0]
            dmeta = s.meta(doc_id)
            rev = f"{dmeta.get('updated_at','')}:{len(dmeta.get('undo', []))}:{dmeta.get('saved_sha','')[:12]}"
            cache_key = ("rich", doc_id, str(spec), rev)
            cached = self.rich_cache.get(cache_key)
            if cached is not None:
                return 200, json.loads(cached.decode("utf-8")), "application/json"
            total = int(s.info(doc_id).get("page_count") or 0)
            indices = _parse_page_spec(str(spec), total)
            result = richcopy.rich_document(s, doc_id, indices)
            encoded = json.dumps(result, ensure_ascii=False).encode("utf-8")
            self.rich_cache.put(cache_key, encoded, len(encoded) + 128)
            return 200, result, "application/json"
        if method == "POST" and sub == "clip":
            try:
                index = as_int(body.get("page", 0))
                result = richcopy.copy_region(s, doc_id, index, body.get("rect"), dpi=int(body.get("dpi") or 200))
                return 200, result, "application/json"
            except (ValueError, DocumentError) as exc:
                raise ApiError(400, str(exc)) from exc
        if method == "POST" and sub == "text/edit":
            try:
                index = as_int(body.get("page", 0))
                pages.edit_text(s, doc_id, index, body.get("rect"), str(body.get("text") or ""), size=body.get("size"),
                                color=str(body.get("color") or "#1F2937"), font=str(body.get("font") or "song"),
                                bold=bool(body.get("bold")), italic=bool(body.get("italic")),
                                underline=bool(body.get("underline")), rotate=as_int(body.get("rotate", 0), 0))
                return 200, {"ok": True, "document": s.info(doc_id)}, "application/json"
            except (DocumentError, ValueError) as exc:
                raise ApiError(400, str(exc)) from exc
        if method == "POST" and sub == "page-setup":
            try:
                return 200, pageops.apply(s, doc_id, body), "application/json"
            except (DocumentError, ValueError, TypeError) as exc:
                raise ApiError(400, str(exc)) from exc
        if method == "GET" and sub == "watermarks":
            return 200, {"ok": True, **pageops.list_watermarks(s, doc_id)}, "application/json"
        if method == "GET" and sub == "annotations":
            return 200, extras.list_annotations(s, doc_id), "application/json"
        if method == "POST" and sub == "annotations/add":
            try:
                return 200, extras.add_annotation(s, doc_id, as_int(body.get("page", 0)), str(body.get("text") or ""),
                                                  float(body.get("x", 0.80)), float(body.get("y", 0.06))), "application/json"
            except (DocumentError, ValueError) as exc:
                raise ApiError(400, str(exc)) from exc
        if method == "POST" and sub == "annotations/delete":
            try:
                return 200, extras.delete_annotation(s, doc_id, as_int(body.get("xref", 0))), "application/json"
            except DocumentError as exc:
                raise ApiError(400, str(exc)) from exc
        if method == "GET" and sub == "attachments":
            return 200, extras.list_attachments(s, doc_id), "application/json"
        if method == "POST" and sub == "attachments/add":
            try:
                return 200, extras.add_attachment(s, doc_id, str(body.get("path") or "")), "application/json"
            except DocumentError as exc:
                raise ApiError(400, str(exc)) from exc
        if method == "POST" and sub == "attachments/extract":
            try:
                return 200, extras.extract_attachment(s, doc_id, str(body.get("name") or "")), "application/json"
            except DocumentError as exc:
                raise ApiError(400, str(exc)) from exc
        if method == "POST" and sub == "attachments/delete":
            try:
                return 200, extras.delete_attachment(s, doc_id, str(body.get("name") or "")), "application/json"
            except DocumentError as exc:
                raise ApiError(400, str(exc)) from exc
        if method == "POST" and sub == "bookmarks/add":
            try:
                return 200, extras.add_bookmark(s, doc_id, str(body.get("title") or ""), as_int(body.get("page", 1), 1)), "application/json"
            except DocumentError as exc:
                raise ApiError(400, str(exc)) from exc
        if method == "POST" and sub == "bookmarks/replace":
            try:
                return 200, extras.replace_bookmarks(s, doc_id, body.get("toc") or []), "application/json"
            except DocumentError as exc:
                raise ApiError(400, str(exc)) from exc
        if method == "GET" and sub == "objects":
            try:
                return 200, {"ok": True, **pageops.list_objects(s, doc_id, as_int(query.get("page", ["0"])[0]))}, "application/json"
            except (DocumentError, ValueError) as exc:
                raise ApiError(400, str(exc)) from exc
        if method == "POST" and sub == "object":
            try:
                return 200, {"ok": True, **pageops.op_object(s, doc_id, body)}, "application/json"
            except (DocumentError, ValueError, TypeError) as exc:
                raise ApiError(400, str(exc)) from exc
        if method == "POST" and sub == "highlight":
            try:
                return 200, {"ok": True, **pageops.op_highlight(s, doc_id, body)}, "application/json"
            except (DocumentError, ValueError, TypeError) as exc:
                raise ApiError(400, str(exc)) from exc
        if method == "POST" and sub == "close":
            s.close(doc_id)
            return 200, {"ok": True}, "application/json"
        if method == "POST" and sub == "save":
            return 200, {"ok": True, "saved": s.save_version(doc_id, str(body.get("label") or ""), body.get("target") or None,
                                                                    force_new=bool(body.get("force_new")))}, "application/json"
        if method == "GET" and sub == "tools/inspect":
            return 200, toolkit.inspect_pdf(s, doc_id), "application/json"
        if method == "POST" and sub == "tools/metadata":
            return 200, {"ok": True, **toolkit.update_metadata(s, doc_id, body.get("fields") if isinstance(body.get("fields"), dict) else body)}, "application/json"
        if method == "POST" and sub == "tools/search":
            return 200, {"ok": True, **toolkit.search_pdf(s, doc_id, str(body.get("query") or ""), body.get("options") or {})}, "application/json"
        if method == "POST" and sub == "tools/page-numbers":
            return 200, {"ok": True, **toolkit.add_page_numbers(s, doc_id, body.get("options") if isinstance(body.get("options"), dict) else body)}, "application/json"
        if method == "POST" and sub == "tools/compress":
            return 200, {"ok": True, **toolkit.compress_pdf(s, doc_id, str(body.get("mode") or "fast"),
                                                              save_version=bool(body.get("save_version")),
                                                              label=str(body.get("label") or ""),
                                                              target=body.get("target") or None,
                                                              export_copy=bool(body.get("export_copy")),
                                                              profile=str(body.get("profile") or ""),
                                                              target_percent=body.get("target_percent"))}, "application/json"
        if method == "POST" and sub == "undo":
            s.undo(doc_id)
            return 200, {"ok": True, "document": s.info(doc_id)}, "application/json"
        if method == "POST" and sub == "restore":
            s.restore_version(doc_id, as_int(body.get("number")))
            return 200, {"ok": True, "document": s.info(doc_id)}, "application/json"
        if method == "POST" and sub == "ocr":
            try:
                return 200, adapters.ocr_current(s, doc_id, body.get("pages") or None, as_int(body.get("dpi", 200), 200),
                                                 engine=str(body.get("engine") or "auto"), lang=body.get("lang") or None), "application/json"
            except DocumentError as exc:
                raise ApiError(400, str(exc)) from exc
        if method == "POST" and sub == "export":
            if body.get("version") not in (None, "", "latest", "working", "current"):
                return 200, adapters.export_version(s, doc_id, str(body.get("format") or "pdf"),
                                                    body.get("version"), body.get("pages") or None,
                                                    as_int(body.get("dpi", 150), 150), body.get("target") or None), "application/json"
            return 200, adapters.export_current(s, doc_id, str(body.get("format") or "docx"),
                                                 body.get("pages") or None, as_int(body.get("dpi", 150), 150),
                                                 body.get("folder") or None, body.get("target") or None), "application/json"
        if method == "POST" and sub.startswith("pages/"):
            action = sub[len("pages/"):]
            if action == "reorder":
                pages.reorder(s, doc_id, [as_int(x) for x in body.get("order", [])])
            elif action == "delete":
                pages.delete_pages(s, doc_id, [as_int(x) for x in body.get("pages", [])])
            elif action == "rotate":
                pages.rotate_pages(s, doc_id, [as_int(x) for x in body.get("pages", [])], as_int(body.get("angle", 90)))
            elif action == "duplicate":
                pages.duplicate_pages(s, doc_id, [as_int(x) for x in body.get("pages", [])])
            elif action == "blank":
                pages.insert_blank(s, doc_id, as_int(body.get("after", 0)), float(body.get("width") or 595), float(body.get("height") or 842))
            elif action == "extract":
                result = pages.extract_pages(s, doc_id, [as_int(x) for x in body.get("pages", [])], body.get("folder") or None)
                return 200, {"ok": True, **result}, "application/json"
            elif action == "insert":
                pages.insert_pages(s, doc_id, str(body.get("source_id") or ""), [as_int(x) for x in body["pages"]] if body.get("pages") is not None else None, as_int(body.get("position", 0)))
            elif action == "revert":
                raise ApiError(404, "未知页面操作")
            else:
                raise ApiError(404, "未知页面操作")
            return 200, {"ok": True, "document": s.info(doc_id)}, "application/json"
        if method == "POST" and sub == "text/add":
            pages.add_text(s, doc_id, as_int(body.get("page", 0)), float(body.get("x", 0.1)), float(body.get("y", 0.1)),
                           str(body.get("text") or ""), float(body.get("size", 14)), str(body.get("color") or "#B23A2B"),
                           font=str(body.get("font") or "song"), bold=bool(body.get("bold")), italic=bool(body.get("italic")),
                           underline=bool(body.get("underline")), rotate=as_int(body.get("rotate", 0), 0),
                           align=str(body.get("align") or "left"),
                           line_height=float(body.get("line_height") or 1.45))
            return 200, {"ok": True, "document": s.info(doc_id)}, "application/json"
        if method == "POST" and sub == "merge":
            d = pages.merge(s, body.get("items") or [], str(body.get("title") or "合并文档"))
            return 200, {"ok": True, "document": s.info(d["id"])}, "application/json"
        if method == "POST" and sub == "compare":
            res = compare.compare_documents(s, doc_id, str(body.get("other_id") or ""), body.get("title") or None)
            # convert annotated doc public->info
            res["annotated_doc"] = s.info(res["annotated_doc"]["id"])
            return 200, {"ok": True, **res}, "application/json"
        raise ApiError(404, "接口不存在或方法不匹配")


def make_handler(app: App):
    class Handler(BaseHTTPRequestHandler):
        server_version = "MohPDF/2.0"

        def log_message(self, fmt, *args):
            if os.environ.get("MOHPDF_V2_VERBOSE"):
                sys.stderr.write("[http] " + fmt % args + "\n")

        def _send(self, status: int, payload, ct: str):
            if isinstance(payload, (dict, list)):
                data = json.dumps(payload, ensure_ascii=False).encode("utf-8")
            elif isinstance(payload, bytes):
                data = payload
            else:
                data = str(payload).encode("utf-8")
            self.send_response(status)
            self.send_header("Content-Type", ct + ("; charset=utf-8" if ct.startswith("application/json") else ""))
            self.send_header("Content-Length", str(len(data)))
            self.send_header("Cache-Control", "no-store")
            self.send_header("X-Content-Type-Options", "nosniff")
            self.end_headers()
            try:
                self.wfile.write(data)
            except (BrokenPipeError, ConnectionResetError):
                pass

        def _static(self, rel: str):
            target = (app.ui / ("index.html" if not rel else rel)).resolve()
            if app.ui not in target.parents and target != app.ui:
                self._send(403, {"ok": False, "error": "forbidden"}, "application/json")
                return
            if not target.is_file():
                self._send(404, {"ok": False, "error": "not found"}, "application/json")
                return
            ct = mimetypes.guess_type(target.name)[0] or "application/octet-stream"
            if target.suffix == ".js":
                ct = "text/javascript"
            data = target.read_bytes()
            self.send_response(200)
            self.send_header("Content-Type", ct + ("; charset=utf-8" if ct.startswith(("text/", "application/javascript")) else ""))
            self.send_header("Content-Length", str(len(data)))
            self.send_header("Cache-Control", "no-cache")
            self.end_headers()
            self.wfile.write(data)

        def _handle(self, method: str):
            parsed = urlsplit(self.path)
            path = unquote(parsed.path)
            if not path.startswith("/api/"):
                if method != "GET":
                    self._send(405, {"ok": False, "error": "method"}, "application/json")
                    return
                self._static("" if path == "/" else path.lstrip("/"))
                return
            try:
                length = int(self.headers.get("Content-Length") or 0)
                if length > 550 * 1024 * 1024:
                    raise ApiError(413, "请求体过大")
                raw = self.rfile.read(length) if length else b""
                ctype = self.headers.get("Content-Type", "")
                if path in ("/api/docs/upload", "/api/ebooks/import", "/api/uploads"):
                    body = raw
                elif raw:
                    try:
                        body = json.loads(raw.decode("utf-8"))
                    except (ValueError, UnicodeDecodeError) as exc:
                        raise ApiError(400, "JSON 请求体无效") from exc
                    if not isinstance(body, dict):
                        raise ApiError(400, "JSON 应为对象")
                else:
                    body = {}
                q = parse_qs(parsed.query)
                status, payload, ct = app.api(method, path, q, body, self.headers)
                if ct == "application/pdf":
                    self.send_response(status)
                    self.send_header("Content-Type", "application/pdf")
                    self.send_header("Content-Disposition", "attachment; filename*=UTF-8''" + quote(safe_name(
                        app.store.meta(path.split('/')[3])["title"], "document.pdf")))
                    self.send_header("Content-Length", str(len(payload)))
                    self.send_header("Cache-Control", "no-store")
                    self.end_headers()
                    self.wfile.write(payload)
                elif ct.startswith("image/"):
                    self._send(status, payload, ct)
                else:
                    self._send(status, {"ok": True, **payload} if isinstance(payload, dict) and "ok" not in payload else payload, ct)
            except DocumentError as exc:
                self._send(400, {"ok": False, "error": str(exc)}, "application/json")
            except ApiError as exc:
                self._send(exc.status, {"ok": False, "error": str(exc)}, "application/json")
            except Exception as exc:
                traceback.print_exc()
                self._send(500, {"ok": False, "error": f"内部错误：{exc}"}, "application/json")

        def do_GET(self):
            self._handle("GET")

        def do_POST(self):
            self._handle("POST")

    return Handler


def build_server(root: Path, host: str, port: int, data_dir: str | None = None) -> ThreadingHTTPServer:
    app = App(root, data_dir)
    server = ThreadingHTTPServer((host, port), make_handler(app))
    server.daemon_threads = True
    server.app = app  # type: ignore[attr-defined]
    return server


def launch_app_window(url: str, root: Path) -> None:
    """用系统 Chromium 浏览器的独立应用窗口承载界面；各平台均回退默认浏览器/PWA。"""
    candidates: list[Path | None] = []
    override = os.environ.get("MOHPDF_BROWSER", "").strip() or os.environ.get("MSEdgeExe", "").strip()
    if override:
        candidates.append(Path(override))
    if sys.platform == "win32":
        candidates += [
            Path(os.environ.get("PROGRAMFILES(X86)", r"C:\Program Files (x86)")) / "Microsoft/Edge/Application/msedge.exe",
            Path(os.environ.get("PROGRAMFILES", r"C:\Program Files")) / "Microsoft/Edge/Application/msedge.exe",
            Path(os.environ.get("PROGRAMFILES", r"C:\Program Files")) / "Google/Chrome/Application/chrome.exe",
            Path(os.environ.get("LOCALAPPDATA", "")) / "Google/Chrome/Application/chrome.exe",
        ]
    elif sys.platform == "darwin":
        candidates += [Path("/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"),
                       Path("/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge"),
                       Path("/Applications/Chromium.app/Contents/MacOS/Chromium"),
                       Path("/Applications/Brave Browser.app/Contents/MacOS/Brave Browser")]
    else:
        for name in ("google-chrome", "chromium", "chromium-browser", "microsoft-edge", "microsoft-edge-stable", "brave-browser"):
            found = shutil.which(name)
            if found:
                candidates.append(Path(found))
    exe = next((p for p in candidates if p and p.is_file()), None)
    if exe:
        if sys.platform == "darwin":
            profiles = [Path.home() / "Library" / "Application Support" / "MohPDF" / "browser-profile"]
        elif os.name == "nt":
            profiles = [Path(os.environ.get("LOCALAPPDATA") or str(root)) / "MohPDF" / "v2" / "browser-profile"]
        else:
            profiles = [Path(os.environ.get("XDG_CONFIG_HOME") or str(Path.home() / ".config")) / "mohpdf" / "browser-profile"]
        # 便携包若由低完整性进程启动，标准 AppData 的已有 profile 可能只读；
        # 依次尝试包内 runtime-data 与系统临时目录，最后退回默认浏览器。
        profiles += [root / "runtime-data" / "browser-profile", Path(tempfile.gettempdir()) / "MohPDF-v2" / "browser-profile"]
        profile = None
        for candidate in profiles:
            try:
                candidate.mkdir(parents=True, exist_ok=True)
                probe = candidate / f".write-{os.getpid()}.tmp"
                probe.write_bytes(b"ok")
                probe.unlink(missing_ok=True)
                profile = candidate
                break
            except OSError:
                continue
        if profile is not None:
            args = [str(exe), f"--app={url}", f"--user-data-dir={profile}", "--no-first-run", "--no-default-browser-check",
                    "--window-size=1520,980", "--disable-features=msEdgeFirstRunExperience"]
            try:
                if os.name == "nt":
                    subprocess.Popen(args, creationflags=getattr(subprocess, "DETACHED_PROCESS", 0))
                else:
                    subprocess.Popen(args, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, start_new_session=True)
                return
            except OSError:
                pass
        webbrowser.open(url)
    else:
        webbrowser.open(url)


def lan_urls(port: int) -> list[str]:
    """返回同一局域网内可供手机/平板访问的本机 IPv4 URL。"""
    ips: set[str] = set()
    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        try:
            s.connect(("8.8.8.8", 80))
            addr = s.getsockname()[0]
            if addr and not addr.startswith("127."):
                ips.add(addr)
        finally:
            s.close()
    except OSError:
        pass
    try:
        for info in socket.getaddrinfo(socket.gethostname(), None, socket.AF_INET):
            addr = str(info[4][0])
            if addr and not addr.startswith("127.") and not addr.startswith("169.254."):
                ips.add(addr)
    except OSError:
        pass
    return [f"http://{ip}:{port}" for ip in sorted(ips)]


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description="墨衡 PDF 多端本地服务（Windows / macOS / Linux）")
    parser.add_argument("--root", default=os.environ.get("MOHPDF_HOME") or str(Path(__file__).resolve().parents[1]))
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--lan", action="store_true", help="监听 0.0.0.0，让同一局域网的手机/平板浏览器访问；仅在可信网络使用")
    parser.add_argument("--port", type=int, default=8787)
    parser.add_argument("--data-dir", default=None)
    parser.add_argument("--open-browser", action="store_true")
    parser.add_argument("--idle-exit", type=int, default=0,
                        help="无界面心跳超过此秒数后退出（0 表示常驻，供服务或测试使用）")
    parser.add_argument("--port-file", default=os.environ.get("MOHPDF_PORT_FILE", ""))
    args = parser.parse_args(argv)
    host = "0.0.0.0" if args.lan else args.host
    server = build_server(Path(args.root), host, args.port, args.data_dir)
    actual = server.server_address[1]
    local_host = "127.0.0.1" if host in ("0.0.0.0", "::") else host
    url = f"http://{local_host}:{actual}"
    lan = lan_urls(actual) if host in ("0.0.0.0", "::") else []
    if args.port_file:
        Path(args.port_file).write_text(str(actual), encoding="utf-8")
    print(json.dumps({"ok": True, "url": url, "lan": lan, "port": actual, "version": __version__}, ensure_ascii=False), flush=True)
    if args.open_browser:
        threading.Thread(target=lambda: (time.sleep(0.35), launch_app_window(url, Path(args.root))), daemon=True).start()
    if args.idle_exit > 0:
        def watch_idle() -> None:
            while args.idle_exit > 0:
                time.sleep(min(5, max(1, args.idle_exit / 4)))
                if time.monotonic() - server.app.last_seen > args.idle_exit:
                    server.shutdown()
                    return
        threading.Thread(target=watch_idle, daemon=True).start()
    try:
        server.serve_forever(poll_interval=0.25)
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
