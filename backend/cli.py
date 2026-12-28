"""墨衡 PDF 2.0 命令行：与桌面界面操作同一个文档会话与版本状态。"""
from __future__ import annotations

from pathlib import Path
import argparse
import json
import os
import sys

from . import __version__
from .core import DocumentError, DocumentStore
from . import adapters, compare, pages, toolkit
from .translate import TranslationService, PROVIDERS


def emit(value) -> None:
    sys.stdout.write(json.dumps(value, ensure_ascii=False, indent=2) + "\n")


def page_indices(expr: str) -> list[int]:
    out: list[int] = []
    for token in expr.split(","):
        token = token.strip()
        if not token:
            continue
        if "-" in token:
            a, b = token.split("-", 1)
            out.extend(range(int(a), int(b) + 1))
        else:
            out.append(int(token))
    return out


def one_based(expr: str) -> list[int]:
    return [x - 1 for x in page_indices(expr)]


def build_parser() -> argparse.ArgumentParser:
    root = argparse.ArgumentParser(prog="mohpdf", description=f"墨衡 PDF {__version__} · 本地文档工作台")
    root.add_argument("--data-dir", default=None, help="会话与版本存储目录（也可用 MOHPDF_V2_DATA）")
    root.add_argument("--version", action="version", version=__version__)
    sub = root.add_subparsers(dest="cmd", required=True)

    def doccmd(name: str, help_text: str):
        p = sub.add_parser(name, help=help_text)
        p.add_argument("doc")
        return p

    sub.add_parser("health", help="检查运行时、引擎和数据目录")
    sub.add_parser("docs", help="列出当前打开的文档会话")
    p = sub.add_parser("open", help="打开 PDF 或其他支持格式（自动转成 PDF 会话）")
    p.add_argument("path")
    p = sub.add_parser("new", help="新建空白 PDF")
    p.add_argument("title", nargs="?", default="未命名文档")
    p.add_argument("--size", default="A4")
    p = doccmd("info", "文档页数、会话、版本")
    p.add_argument("--json", action="store_true", help="打印完整元数据")
    p = doccmd("render", "渲染页面为 PNG")
    p.add_argument("--page", type=int, default=1)
    p.add_argument("--out", required=True)
    p.add_argument("--dpi", type=int, default=144)
    p = doccmd("text", "读取文本层")
    p.add_argument("--pages", default="all")
    p.add_argument("--out")
    p = doccmd("layout", "读取页面选字几何框")
    p.add_argument("--page", type=int, default=1)
    p = doccmd("save", "当前修改保存为新版本")
    p.add_argument("--label", default="")
    p.add_argument("--out", help="同时另存到指定路径")
    p = doccmd("versions", "列出版本")
    p = doccmd("restore", "恢复历史版本到当前工作副本（可撤销）")
    p.add_argument("number", type=int)
    p = doccmd("undo", "撤销最近一次编辑")
    p = doccmd("extract", "提取页为新 PDF")
    p.add_argument("--pages", required=True)
    p.add_argument("--folder")
    p = doccmd("ocr", "对当前文档生成可搜索文字层并写回")
    p.add_argument("--pages")
    p.add_argument("--dpi", type=int, default=200)
    p = doccmd("export", "把当前文档导出成其他格式")
    p.add_argument("format")
    p.add_argument("--pages")
    p.add_argument("--dpi", type=int, default=150)
    p.add_argument("--folder")
    p = doccmd("print", "保存打印快照并提交给系统打印机")
    p.add_argument("--printer", default=None)
    p.add_argument("--copies", type=int, default=1)
    p.add_argument("--pages")
    p.add_argument("--dry-run", action="store_true")
    p = doccmd("reveal", "在文件资源管理器定位文档工作副本或输出")
    sub.add_parser("printers", help="列出本机打印机")
    p = sub.add_parser("reorder", help="按新顺序重排全部页面（0 基索引，CLI 上使用 1 基页号）")
    p.add_argument("doc")
    p.add_argument("--order", required=True, help="例如 3,1,2；必须是所有页面的排列")
    p = sub.add_parser("delete", help="删除选中页")
    p.add_argument("doc")
    p.add_argument("--pages", required=True)
    p = sub.add_parser("rotate", help="旋转选中页")
    p.add_argument("doc")
    p.add_argument("--pages", required=True)
    p.add_argument("--angle", type=int, default=90)
    p = sub.add_parser("duplicate", help="把选中页复制到文末")
    p.add_argument("doc")
    p.add_argument("--pages", required=True)
    p = sub.add_parser("insert-blank", help="插入空白页")
    p.add_argument("doc")
    p.add_argument("--after", type=int, default=0, help="插入到第几页之后（0=文首）")
    p.add_argument("--width", type=float, default=595)
    p.add_argument("--height", type=float, default=842)
    p = sub.add_parser("insert-pages", help="从另一已打开文档插入选页")
    p.add_argument("doc")
    p.add_argument("--source", required=True)
    p.add_argument("--pages", default="all")
    p.add_argument("--position", type=int, default=0, help="插入到第几页之后（0=文首）")
    p = sub.add_parser("add-text", help="在当前页上叠加文字")
    p.add_argument("doc")
    p.add_argument("--page", type=int, default=1)
    p.add_argument("--x", type=float, default=10, help="左边距，页面宽度百分比")
    p.add_argument("--y", type=float, default=10, help="上边距，页面高度百分比")
    p.add_argument("--size", type=float, default=16)
    p.add_argument("--color", default="#B23A2B")
    p.add_argument("--text", required=True)
    p = sub.add_parser("merge", help="按清单合并成新的可编辑文档，支持重复页与页序")
    p.add_argument("--title", default="合并文档")
    p.add_argument("--output", help="另存合并结果到指定 PDF 路径")
    p.add_argument("items", nargs="+", help="ID:页号(1基，逗号分隔，all=全部)，可多次出现同一文档")
    p = sub.add_parser("compare", help="差异标注在旧版 PDF 上；结果为新会话")
    p.add_argument("old")
    p.add_argument("new")
    p.add_argument("--title")
    p.add_argument("--out", help="另存标注版旧文档")
    p = sub.add_parser("translate", help="多语言翻译：输入文本或翻译 PDF 会话的某一页")
    p.add_argument("text", nargs="?", help="直接翻译的文字；省略时需同时给出 --doc")
    p.add_argument("--source", "--from", dest="source", default="auto", help="源语言代码，默认 auto 自动识别")
    p.add_argument("--target", "-t", default="zh-CN", help="目标语言代码，默认 zh-CN")
    p.add_argument("--doc", help="从当前 PDF 会话提取文字（未给 text 时）")
    p.add_argument("--page", type=int, default=1, help="配合 --doc 的页码，默认第 1 页")
    p.add_argument("--provider", choices=sorted(PROVIDERS), help="临时切换并保存翻译提供商")
    p.add_argument("--out", help="把译文写入 UTF-8 文本文件")
    p = sub.add_parser("compress", help="无损优化当前工作副本并保存为递增版本（默认极限模式）")
    p.add_argument("doc")
    p.add_argument("--mode", choices=["fast", "balanced", "extreme"], default="extreme")
    p.add_argument("--label", default="", help="新版本说明；缺省按模式命名")
    p.add_argument("--out", help="压缩结果另存为的外部 PDF 路径；同时保存内部版本")
    p.add_argument("--no-save", action="store_true", help="只应用到可撤销工作副本，不固化新版本")
    p.add_argument("--no-export", action="store_true", help="只保存内部版本，不自动复制到导出目录")
    return root


def main(argv=None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)
    store = DocumentStore(args.data_dir)
    cmd = args.cmd
    try:
        if cmd == "health":
            try:
                eng = str(adapters.engine_script())
            except DocumentError:
                eng = ""
            emit({"ok": True, "version": __version__, "python": sys.executable, "engine": eng, "data_root": str(store.root)})
        elif cmd == "docs":
            emit({"ok": True, "docs": store.list_docs()})
        elif cmd == "open":
            emit({"ok": True, "document": store.info(adapters.import_document(store, Path(args.path))["id"])})
        elif cmd == "new":
            emit({"ok": True, "document": store.info(store.create_blank(args.title, args.size)["id"])})
        elif cmd == "info":
            info = store.info(args.doc)
            emit(info if args.json else {k: info[k] for k in ("id", "title", "page_count", "dirty", "version_count", "current_version", "last_action", "working") if k in info} | {"versions": info["versions"]})
        elif cmd == "render":
            out = Path(args.out).expanduser().resolve()
            out.parent.mkdir(parents=True, exist_ok=True)
            data = pages.render_png(store, args.doc, args.page - 1, args.dpi)
            out.write_bytes(data)
            emit({"ok": True, "output": str(out), "bytes": len(data)})
        elif cmd == "text":
            from .server import read_text_pages
            result = read_text_pages(store, args.doc, args.pages)
            if args.out:
                out = Path(args.out).expanduser().resolve()
                out.parent.mkdir(parents=True, exist_ok=True)
                out.write_text(json.dumps(result, ensure_ascii=False, indent=2), encoding="utf-8")
                emit({"ok": True, "output": str(out), "pages": len(result["pages"])})
            else:
                emit(result)
        elif cmd == "layout":
            emit(pages.layout_page(store, args.doc, args.page - 1))
        elif cmd == "save":
            res = store.save_version(args.doc, args.label, args.out)
            emit({"ok": True, "saved": {k: res[k] for k in ("number", "label", "unchanged", "exported", "full_path", "sha256")}, "document": res["document"]})
        elif cmd == "versions":
            emit({"ok": True, "title": store.meta(args.doc)["title"], "versions": store.public(args.doc)["versions"]})
        elif cmd == "restore":
            store.restore_version(args.doc, args.number)
            emit({"ok": True, "document": store.public(args.doc)})
        elif cmd == "undo":
            store.undo(args.doc)
            emit({"ok": True, "document": store.public(args.doc)})
        elif cmd == "reorder":
            order = one_based(args.order)
            pages.reorder(store, args.doc, order)
            emit({"ok": True, "document": store.info(args.doc)})
        elif cmd == "delete":
            pages.delete_pages(store, args.doc, one_based(args.pages))
            emit({"ok": True, "document": store.info(args.doc)})
        elif cmd == "rotate":
            pages.rotate_pages(store, args.doc, one_based(args.pages), args.angle)
            emit({"ok": True, "document": store.info(args.doc)})
        elif cmd == "duplicate":
            pages.duplicate_pages(store, args.doc, one_based(args.pages))
            emit({"ok": True, "document": store.info(args.doc)})
        elif cmd == "insert-blank":
            pages.insert_blank(store, args.doc, args.after, args.width, args.height)
            emit({"ok": True, "document": store.info(args.doc)})
        elif cmd == "extract":
            res = pages.extract_pages(store, args.doc, one_based(args.pages), args.folder)
            emit({"ok": True, **res})
        elif cmd == "insert-pages":
            indices = None if args.pages == "all" else one_based(args.pages)
            pages.insert_pages(store, args.doc, args.source, indices, args.position)
            emit({"ok": True, "document": store.info(args.doc)})
        elif cmd == "add-text":
            pages.add_text(store, args.doc, args.page - 1, args.x / 100, args.y / 100, args.text, args.size, args.color)
            emit({"ok": True, "document": store.info(args.doc)})
        elif cmd == "merge":
            items = []
            for token in args.items:
                if ":" not in token:
                    parser.error("合并项格式应为 ID:页号，例如 abcdef123456:1,3-4")
                doc_id, spec = token.split(":", 1)
                items.append({"doc_id": doc_id, "pages": None if spec == "all" else one_based(spec)})
            meta = pages.merge(store, items, args.title)
            exported = None
            if args.output:
                exported = str(store.save_version(meta["id"], "另存合并结果", args.output)["exported"])
            emit({"ok": True, "document": store.info(meta["id"]), "exported": exported})
        elif cmd == "compare":
            res = compare.compare_documents(store, args.old, args.new, args.title)
            doc = res["annotated_doc"]
            exported = None
            if args.out:
                exported = str(store.save_version(doc["id"], "另存标注版旧文档", args.out)["exported"])
            emit({"ok": True, **res, "annotated_doc": store.info(doc["id"]), "exported": exported})
        elif cmd == "translate":
            text = args.text
            if text is None and args.doc:
                from .server import read_text_pages
                raw = read_text_pages(store, args.doc, f"{max(1, args.page)}-{max(1, args.page)}")["pages"][0]["text"]
                text = " ".join(x.strip() for x in raw.splitlines() if x.strip())
            if not text or not str(text).strip():
                parser.error("translate 需要提供 text，或使用 --doc 指定有文字层的 PDF 会话")
            service = TranslationService(store.root / "translation")
            if args.provider:
                service.save_settings({"provider": args.provider})
            res = service.translate(text, args.source, args.target)
            if args.out:
                out = Path(args.out).expanduser().resolve()
                out.parent.mkdir(parents=True, exist_ok=True)
                out.write_text(res["translation"], encoding="utf-8")
                res["output"] = str(out)
            emit({"ok": True, **res})
        elif cmd == "compress":
            if args.no_save and args.out:
                parser.error("--out 需要保存版本；请不要同时使用 --no-save")
            res = toolkit.compress_pdf(store, args.doc, args.mode, save_version=not args.no_save,
                                       label=args.label, target=args.out,
                                       export_copy=not args.no_export)
            emit({"ok": True, **res})
        elif cmd == "ocr":
            emit(adapters.ocr_current(store, args.doc, args.pages, args.dpi))
        elif cmd == "export":
            emit(adapters.export_current(store, args.doc, args.format, args.pages, args.dpi, args.folder))
        elif cmd == "printers":
            emit({"ok": True, "printers": adapters.printers()})
        elif cmd == "print":
            emit(adapters.print_document(store, args.doc, args.printer, args.copies, args.pages, args.dry_run))
        elif cmd == "reveal":
            import re
            target = store.working(args.doc) if re.fullmatch(r"[a-f0-9]{12}", args.doc) else Path(args.doc)
            adapters.reveal(target)
            emit({"ok": True})
        return 0
    except (DocumentError, ValueError, OSError) as exc:
        emit({"ok": False, "error": str(exc)})
        return 2
    except KeyboardInterrupt:
        return 130


if __name__ == "__main__":
    raise SystemExit(main())
