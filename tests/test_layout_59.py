"""墨衡 PDF 5.9 · 多语言设置、拼版、PDF 版本转换、图片骑缝章回归。"""
from __future__ import annotations

import base64
import io
import tempfile
import unittest
from pathlib import Path

import pymupdf as fitz
from PIL import Image

from backend import extras, layout, server, suite
from backend.core import DocumentError, DocumentStore

ROOT = Path(__file__).resolve().parents[1]
SAMPLE = ROOT / "samples" / "sample.pdf"
MM = 72 / 25.4


def _img_data_url(color=(200, 30, 30), size=(120, 360)):
    img = Image.new("RGB", size, color)
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return "data:image/png;base64," + base64.b64encode(buf.getvalue()).decode("ascii")


class Layout59Tests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(prefix="moh59-test-")
        self.store = DocumentStore(Path(self.tmp.name) / "data")
        self.doc = self.store.open_external(SAMPLE)
        self.doc_id = self.doc["id"]

    def tearDown(self):
        self.tmp.cleanup()

    def test_settings_language_roundtrip(self):
        r = extras.save_settings(self.store, {"language": "en-US"})
        self.assertEqual(r["language"], "en-US")
        self.assertEqual(extras.load_settings(self.store)["language"], "en-US")
        r2 = extras.save_settings(self.store, {"language": "ja-JP"})
        self.assertEqual(r2["language"], "ja-JP")
        self.assertEqual(extras.load_settings(self.store)["theme"], "light")

    def test_impose_nup(self):
        r = layout.impose(self.store, self.doc_id, {"mode": "nup", "per_sheet": 4, "paper": "A4", "orientation": "auto", "margin_mm": 8, "gutter_mm": 4, "marks": True})
        self.assertTrue(Path(r["output"]).is_file())
        self.assertEqual(r["sheets"], 1)
        d = fitz.open(r["output"])
        try:
            self.assertEqual(d.page_count, 1)
            pg = d[0]
            self.assertAlmostEqual(pg.rect.width, 297 * MM, delta=1.5)
            self.assertAlmostEqual(pg.rect.height, 210 * MM, delta=1.5)
            self.assertGreater(len(pg.get_drawings()), 0)
            self.assertIn("sample", Path(r["output"]).name)
        finally:
            d.close()
        r2 = layout.impose(self.store, self.doc_id, {"mode": "nup", "per_sheet": 2, "paper": "A4", "orientation": "portrait", "compress": True})
        d2 = fitz.open(r2["output"])
        try:
            self.assertEqual(d2.page_count, 2)
            self.assertAlmostEqual(d2[0].rect.width, 210 * MM, delta=1.5)
        finally:
            d2.close()
        with self.assertRaises(DocumentError):
            layout.impose(self.store, self.doc_id, {"mode": "nup", "per_sheet": 3})

    def test_impose_booklet(self):
        r = layout.impose(self.store, self.doc_id, {"mode": "booklet", "paper": "A4", "margin_mm": 6, "gutter_mm": 3, "marks": True})
        self.assertTrue(Path(r["output"]).is_file())
        d = fitz.open(r["output"])
        try:
            self.assertEqual(d.page_count, 2)  # 4 页：1 张纸 双面
            self.assertAlmostEqual(d[0].rect.width, 297 * MM, delta=1.5)
        finally:
            d.close()
        # 6 页文档 → 补到 8 页 → 4 面
        docs = self.store.open_external(SAMPLE)["id"]
        r2 = layout.impose(self.store, docs, {"mode": "booklet"})
        self.assertEqual(r2["sheets"], 2)

    def test_convert_pdf_version(self):
        r = layout.convert_version(self.store, self.doc_id, {"version": "1.4", "compress": True})
        self.assertTrue(Path(r["output"]).is_file())
        self.assertIn("PDF1.4", r["output"])
        import pikepdf
        with pikepdf.open(r["output"]) as pdf:
            self.assertTrue(str(pdf.pdf_version).startswith("1.4"))
            self.assertEqual(len(pdf.pages), 4)
        r2 = layout.convert_version(self.store, self.doc_id, {"version": "2.0", "compress": False})
        with pikepdf.open(r2["output"]) as pdf:
            self.assertTrue(str(pdf.pdf_version).startswith("2.0") or str(pdf.pdf_version).startswith("2"))
        with self.assertRaises(DocumentError):
            layout.convert_version(self.store, self.doc_id, {"version": "9.9"})

    def test_image_seam(self):
        before = None
        with self.store.opened(self.doc_id) as d:
            before = len(d[0].get_images())
        r = suite.sign_seam(self.store, self.doc_id, {"image_data": _img_data_url(), "from_page": 1, "to_page": 3, "height_ratio": 0.3, "opacity": 0.8, "side": "right", "rotate": 90})
        self.assertIn("3 条", r["message"])
        with self.store.opened(self.doc_id) as d:
            self.assertGreater(len(d[0].get_images()), before)
        r2 = suite.sign_seam(self.store, self.doc_id, {"text": "骑缝章", "from_page": 1, "to_page": 2})
        self.assertIn("骑缝章", r2["message"])
        with self.assertRaises(DocumentError):
            suite.sign_seam(self.store, self.doc_id, {"image_data": "", "text": ""})

    def test_http_layout_routes(self):
        httpd = server.build_server(ROOT, "127.0.0.1", 0, str(Path(self.tmp.name) / "srv"))
        try:
            app = httpd.app
            d = app.store.open_external(SAMPLE)
            did = d["id"]
            st, p, _ = app.api("POST", f"/api/suite/docs/{did}/impose", {}, {"mode": "nup", "per_sheet": 4}, {})
            self.assertEqual(st, 200)
            self.assertTrue(p["ok"] and Path(p["output"]).is_file())
            st, p, _ = app.api("POST", f"/api/suite/docs/{did}/pdf-version", {}, {"version": "1.7"}, {})
            self.assertEqual(st, 200)
            self.assertTrue(Path(p["output"]).is_file())
            st, p, _ = app.api("POST", "/api/settings", {}, {"language": "zh-CN"}, {})
            self.assertEqual(st, 200)
            self.assertEqual(p["settings"]["language"], "zh-CN")
        finally:
            httpd.server_close()


if __name__ == "__main__":
    unittest.main()
