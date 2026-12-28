"""墨衡 5.3 新能力：表格保真复制、区域图片复制、直接修改 PDF 文字、EPUB DRM 提示与 AZW3 HUFF/CDIC。"""
from __future__ import annotations

import base64
import io
import tempfile
import unittest
import zipfile
from pathlib import Path

import pymupdf as fitz

from backend import adapters, pages, richcopy, server
from backend.core import DocumentStore
from backend.ebooks import EbookError, EbookLibrary


def _table_pdf(path: Path) -> None:
    doc = fitz.open()
    page = doc.new_page(width=595, height=842)
    page.insert_text((54, 55), "测试报告：表格保真复制", fontname="china-s", fontsize=16)
    rows = [["姓名", "部门", "金额"], ["张三", "编辑部", "1200"], ["李四", "技术部", "9800"], ["王五", "发行部", "560"]]
    x0, y0, widths, rh = 60, 100, [120, 140, 120], 32
    for ri, row in enumerate(rows):
        for ci, cell in enumerate(row):
            x = x0 + sum(widths[:ci])
            r = fitz.Rect(x, y0 + ri * rh, x + widths[ci], y0 + (ri + 1) * rh)
            page.draw_rect(r, color=(0, 0, 0), width=0.8)
            page.insert_textbox(r + (4, 6, -4, -4), cell, fontname="china-s", fontsize=12)
    doc.save(str(path))
    doc.close()


class RichCopyTests(unittest.TestCase):
    def test_table_html_tsv_and_region_smart_copy(self):
        with tempfile.TemporaryDirectory() as td:
            root = Path(td)
            pdf = root / "table.pdf"
            _table_pdf(pdf)
            store = DocumentStore(root / "data")
            doc = store.open_external(pdf)
            result = richcopy.rich_document(store, doc["id"], [0])
            self.assertEqual(result["table_count"], 1)
            self.assertIn("<table", result["html"])
            self.assertIn("<th", result["html"])
            self.assertIn("张三", result["html"])
            self.assertIn("姓名\t部门\t金额", result["tsv"])
            self.assertIn("李四\t技术部\t9800", result["tsv"])
            self.assertIn("测试报告：表格保真复制", result["text"])
            # Table cells must not be duplicated a second time as prose paragraphs.
            self.assertEqual(result["html"].count("张三"), 1)
            region = richcopy.copy_region(store, doc["id"], 0, [0.05, 0.10, 0.80, 0.36])
            self.assertEqual(region["kind"], "table")
            self.assertIn("张三", region["html"])
            self.assertIn("姓名\t部门\t金额", region["text"])
            self.assertIn("李四\t技术部\t9800", region["tsv"])
            self.assertTrue(base64.b64decode(region["png_base64"]).startswith(b"\x89PNG"))
            image_region = richcopy.copy_region(store, doc["id"], 0, [0.02, 0.70, 0.45, 0.93])
            self.assertEqual(image_region["kind"], "image")
            self.assertEqual(image_region["tables"], 0)
            self.assertGreater(image_region["width"], 50)

    def test_page_spec_range_parser(self):
        self.assertEqual(server._parse_page_spec("all", 4), [0, 1, 2, 3])
        self.assertEqual(server._parse_page_spec("2,4-5", 5), [1, 3, 4])
        with self.assertRaises(server.ApiError):
            server._parse_page_spec("9", 4)
        with self.assertRaises(server.ApiError):
            server._parse_page_spec("abc", 4)

    def test_blank_page_is_image_only(self):
        with tempfile.TemporaryDirectory() as td:
            root = Path(td)
            pdf = root / "blank.pdf"
            d = fitz.open(); d.new_page(); d.save(str(pdf)); d.close()
            store = DocumentStore(root / "data"); doc = store.open_external(pdf)
            r = richcopy.rich_document(store, doc["id"], [0])
            self.assertTrue(r["image_only"])
            self.assertEqual(r["html"], "")
            self.assertEqual(r["table_count"], 0)


class EditPdfTextTests(unittest.TestCase):
    def test_replace_existing_text_and_undo_restore(self):
        with tempfile.TemporaryDirectory() as td:
            root = Path(td)
            pdf = root / "edit.pdf"
            d = fitz.open(); p = d.new_page(width=595, height=842)
            p.insert_text((60, 100), "旧文字：测试内容需要替换", fontname="china-s", fontsize=16)
            p.insert_text((60, 150), "保留的第二行", fontname="china-s", fontsize=12)
            d.save(str(pdf)); d.close()
            before_bytes = pdf.read_bytes()
            store = DocumentStore(root / "data"); doc = store.open_external(pdf)
            info = store.info(doc["id"]); ops = None
            span = next(s for s in pages.layout_page(store, doc["id"], 0)["spans"] if "旧文字" in s["text"])
            rect = [span["x"] / 100, span["y"] / 100, span["w"] / 100, span["h"] / 100]
            changed = pages.edit_text(store, doc["id"], 0, rect, "新文字：已经修改完成", size=14, color="#1F2937")
            self.assertTrue(changed["dirty"])
            self.assertEqual(changed["last_action"], "修改页面文字")
            after = store.info(doc["id"])
            text = pages.layout_page(store, doc["id"], 0)
            joined = "".join(s["text"] for s in text["spans"])
            self.assertIn("新文字", joined)
            self.assertIn("已经修改完成", joined)
            self.assertNotIn("旧文字", joined)
            self.assertIn("保留的第二行", joined)
            self.assertEqual(len(after["versions"]), 1)
            self.assertEqual(pdf.read_bytes(), before_bytes)
            undone = store.undo(doc["id"])
            text2 = pages.layout_page(store, doc["id"], 0)
            joined2 = "".join(s["text"] for s in text2["spans"])
            self.assertIn("旧文字", joined2)
            self.assertNotIn("新文字", joined2)

    def test_empty_text_deletes_only_selected_span(self):
        with tempfile.TemporaryDirectory() as td:
            root = Path(td); pdf = root / "delete.pdf"
            d = fitz.open(); p = d.new_page(width=595, height=842)
            p.insert_text((60, 100), "需要删除的文字", fontname="china-s", fontsize=15)
            p.insert_text((60, 150), "应当保留的文字", fontname="china-s", fontsize=12)
            d.save(str(pdf)); d.close()
            store = DocumentStore(root / "data"); doc = store.open_external(pdf)
            spans = pages.layout_page(store, doc["id"], 0)["spans"]
            sp = next(s for s in spans if "需要删除" in s["text"])
            pages.edit_text(store, doc["id"], 0, [sp["x"] / 100, sp["y"] / 100, sp["w"] / 100, sp["h"] / 100], "", size=15)
            joined = "".join(s["text"] for s in pages.layout_page(store, doc["id"], 0)["spans"])
            self.assertNotIn("需要删除", joined)
            self.assertIn("应当保留", joined)


class OtherFormatsAuditTests(unittest.TestCase):
    def test_encrypted_epub_container_gives_actionable_drm_message(self):
        buf = io.BytesIO()
        with zipfile.ZipFile(buf, "w") as z:
            z.writestr("mimetype", "application/epub+zip")
            z.writestr("META-INF/container.xml", bytes(range(256)) * 2)
            z.writestr("META-INF/encryption.xml", "<encryption/>")
            z.writestr("META-INF/zhangyue-expansion.xml", "<zhangyue/>")
        with tempfile.TemporaryDirectory() as td:
            lib = EbookLibrary(Path(td) / "ebooks")
            with self.assertRaises(EbookError) as ctx:
                lib.import_bytes("protected.epub", buf.getvalue())
            self.assertIn("DRM", str(ctx.exception))

    def test_import_extensions_include_gif_wps_markdown(self):
        for ext in (".gif", ".wps", ".markdown", ".pdf"):
            self.assertIn(ext, server.ALLOWED_IMPORT)
        from backend.ebooks import BOOK_EXTENSIONS
        for ext in (".mobi", ".azw3", ".epub", ".fb2", ".cbz"):
            self.assertIn(ext, BOOK_EXTENSIONS)

    def test_real_azw3_huff_cdic_book_if_available(self):
        sample = Path(r"D:\电子书\电子书1\01-畅销书\2017当当年度好书榜单\健康养生\04轻断食.azw3")
        if not sample.is_file():
            self.skipTest("本机真实 AZW3 样例不在当前环境")
        with tempfile.TemporaryDirectory() as td:
            lib = EbookLibrary(Path(td) / "ebooks")
            book = lib.import_path(sample)
            self.assertEqual(book["format"], "Kindle AZW3 / KF8")
            self.assertGreaterEqual(len(book["chapters"]), 10)
            self.assertTrue(any("轻断食" in (c.get("title") or "") or "断食" in (c.get("text") or "") for c in lib._payload(book["id"])["chapters"]))


class ExportVersionTests(unittest.TestCase):
    def test_save_as_selects_historical_version_or_latest_and_multiple_formats(self):
        with tempfile.TemporaryDirectory() as td:
            root = Path(td)
            src = root / "report.pdf"
            d = fitz.open(); p = d.new_page(width=595, height=842)
            p.insert_text((60, 90), "VERSION-ONE 原始版", fontname="china-s", fontsize=15)
            d.save(str(src)); d.close()
            store = DocumentStore(root / "data"); doc = store.open_external(src); doc_id = doc["id"]
            # version 2 adds a visible overlay after saving version 1
            pages.add_text(store, doc_id, 0, 0.1, 0.25, "VERSION-TWO 第二版")
            store.save_version(doc_id, "第二版", force_new=True)
            # unsaved/working overlay after v2
            pages.add_text(store, doc_id, 0, 0.1, 0.35, "WORKING-UNSAVED 当前修改")
            self.assertEqual(store.info(doc_id)["current_version"], 2)
            self.assertTrue(store.info(doc_id)["dirty"])

            out_v1 = root / "out-v1.pdf"; out_latest = root / "out-working.pdf"
            r1 = adapters.export_version(store, doc_id, "pdf", 1, target=str(out_v1))
            rl = adapters.export_version(store, doc_id, "pdf", "latest", target=str(out_latest))
            t1 = fitz.open(str(out_v1))[0].get_text("text")
            tl = fitz.open(str(out_latest))[0].get_text("text")
            self.assertIn("VERSION-ONE", t1); self.assertNotIn("VERSION-TWO", t1); self.assertNotIn("WORKING-UNSAVED", t1)
            self.assertIn("VERSION-TWO", tl); self.assertIn("WORKING-UNSAVED", tl)
            self.assertEqual(r1["version"], 1); self.assertEqual(r1["format"], "pdf")

            txt_v1 = root / "out-v1.txt"; txt_latest = root / "out-working.txt"
            adapters.export_version(store, doc_id, "txt", 1, target=str(txt_v1))
            adapters.export_version(store, doc_id, "txt", "latest", target=str(txt_latest))
            s1 = txt_v1.read_text(encoding="utf-8", errors="replace"); sl = txt_latest.read_text(encoding="utf-8", errors="replace")
            self.assertIn("VERSION-ONE", s1); self.assertNotIn("VERSION-TWO", s1); self.assertNotIn("WORKING-UNSAVED", s1)
            self.assertIn("WORKING-UNSAVED", sl)
            # exporting never changes versions / working state
            info = store.info(doc_id)
            self.assertEqual(info["current_version"], 2); self.assertEqual(len(info["versions"]), 2); self.assertTrue(info["dirty"])
            with self.assertRaises(Exception):
                adapters.export_version(store, doc_id, "pdf", 99, target=str(root / "bad.pdf"))


if __name__ == "__main__":
    unittest.main()
