"""墨衡 PDF 5.5 · 页面设置（页码 / 页眉页脚 / 水印 / 背景 / 大小 / 裁剪 / 逆序穿插 / 插入文件 / 对象 / 标亮）与 OFD 往返回归。"""
from __future__ import annotations

import base64
import io
import tempfile
import unittest
from pathlib import Path

import pymupdf as fitz
from PIL import Image

from backend import adapters, ofd, pageops, pages, server
from backend.core import DocumentStore

ROOT = Path(__file__).resolve().parents[1]
SAMPLE = ROOT / "samples" / "sample.pdf"


def _png_data_url(color=(30, 120, 220), size=(80, 50)) -> str:
    img = Image.new("RGB", size, color)
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return "data:image/png;base64," + base64.b64encode(buf.getvalue()).decode("ascii")


class PageOps55Tests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(prefix="moh55-test-")
        self.store = DocumentStore(Path(self.tmp.name) / "data")
        self.doc = self.store.open_external(SAMPLE)
        self.doc_id = self.doc["id"]

    def tearDown(self):
        self.tmp.cleanup()

    def _text(self, index=0, doc_id=None) -> str:
        with self.store.opened(doc_id or self.doc_id) as d:
            return d[index].get_text()

    # ── 1. 页码 / 格式化页码 ─────────────────────────────
    def test_page_numbers_formats_and_start(self):
        res = pageops.apply(self.store, self.doc_id, {"op": "page_numbers", "pages": "all", "position": "bottom-center", "num_style": "chinese", "format": "第 {n} 页 / 共 {total} 页", "start": 3, "size": 11})
        self.assertEqual(res["numbered"], 4)
        self.assertIn("第 三 页 / 共 六 页", self._text(0).replace(" ", " "))
        self.assertIn("第 六 页", self._text(3))
        # 跳过第一页 + 罗马数字
        res = pageops.apply(self.store, self.doc_id, {"op": "page_numbers", "pages": "all", "position": "top-right", "num_style": "roman-upper", "format": "{n}", "start": 1, "skip_first": True})
        self.assertEqual(res["numbered"], 3)
        self.assertIn("II", self._text(2))
        # 字母
        res = pageops.apply(self.store, self.doc_id, {"op": "page_numbers", "pages": "2", "position": "bottom-right", "num_style": "letter-lower", "format": "({n})", "start": 1})
        self.assertEqual(res["numbered"], 1)

    def test_number_helpers(self):
        self.assertEqual(pageops.format_number_value(4, "roman-lower"), "iv")
        self.assertEqual(pageops.format_number_value(27, "letter-upper"), "AA")
        self.assertEqual(pageops.format_number_value(12, "chinese"), "十二")
        self.assertEqual(pageops.format_number_value(105, "chinese"), "一百零五")

    # ── 2. 逆页序 / 穿插 ─────────────────────────────────
    def test_reverse_and_interleave(self):
        self.assertEqual(pageops.compute_interleave(8, "halves", back_reverse=True), [0, 7, 1, 6, 2, 5, 3, 4])
        self.assertEqual(pageops.compute_interleave(8, "halves", back_reverse=False), [0, 4, 1, 5, 2, 6, 3, 7])
        self.assertEqual(pageops.compute_interleave(6, "piles", piles=3), [0, 2, 4, 1, 3, 5])
        self.assertEqual(pageops.compute_interleave(6, "piles", piles=3, reverse_tail=True), [0, 3, 5, 1, 2, 4])
        # 对真实 4 页文档：原页序下第 0 页含 “1 / 4”
        self.assertIn("样张 1/4", self._text(0))
        res = pageops.apply(self.store, self.doc_id, {"op": "reverse", "pages": "1-3"})
        self.assertEqual(res["order"], [2, 1, 0, 3])
        self.assertIn("样张 3/4", self._text(0))
        res = pageops.apply(self.store, self.doc_id, {"op": "interleave", "pages": "all", "mode": "halves", "back_reverse": True})
        # 当前页序 [3,2,1,4]：前两页 [3,2]，后两页逆序 [4,1] → 穿插为 [3,4,2,1]（按当前位置表示即 [1,4,2,3]）
        self.assertEqual(res["order"], [1, 4, 2, 3])
        self.assertIn("样张 4/4", self._text(1))

    # ── 3. 水印（文字 / 图片 / 移除） ─────────────────────
    def test_text_watermark_add_and_remove(self):
        before = fitz.open(stream=self.store.working(self.doc_id).read_bytes(), filetype="pdf")
        before_len = len(before[0].read_contents())
        before.close()
        res = pageops.apply(self.store, self.doc_id, {"op": "watermark", "kind": "text", "text": "内部资料", "angle": 30, "opacity": 0.2, "tile": True, "size": 40})
        self.assertIn("内部资料", res["message"])
        with self.store.opened(self.doc_id) as d:
            self.assertGreater(len(d[0].get_contents()), 0)
            delta = len(d[0].read_contents()) - before_len
            self.assertGreater(delta, 10)
            self.assertIn("内部资料", d[0].get_text())
        wm = pageops.list_watermarks(self.store, self.doc_id)["watermarks"]
        self.assertEqual(len(wm), 1)
        res2 = pageops.apply(self.store, self.doc_id, {"op": "watermark_remove"})
        self.assertIn("移除", res2["message"])
        self.assertEqual(len(pageops.list_watermarks(self.store, self.doc_id)["watermarks"]), 0)
        self.assertNotIn("内部资料", self._text(0))

    def test_image_watermark(self):
        pageops.apply(self.store, self.doc_id, {"op": "watermark", "kind": "image", "image_data": _png_data_url(), "scale": 0.2, "tile": False, "opacity": 0.5, "angle": 15})
        with self.store.opened(self.doc_id) as d:
            self.assertGreaterEqual(len(d[0].get_images()), 1)

    # ── 4. 页眉页脚 ──────────────────────────────────────
    def test_header_footer_fields(self):
        res = pageops.apply(self.store, self.doc_id, {"op": "header_footer", "pages": "all", "header": {"left": "页眉左", "center": "", "right": "{date}", "line": True, "size": 9}, "footer": {"left": "第 {page} 页", "center": "", "right": "共 {total} 页", "size": 9}})
        self.assertEqual(res["document"]["page_count"], 4)
        text = self._text(2)
        self.assertIn("页眉左", text)
        self.assertIn("第 3 页", text)
        self.assertIn("共 4 页", text)

    # ── 5. 页面大小 ──────────────────────────────────────
    def test_resize_contain_and_orientation(self):
        res = pageops.apply(self.store, self.doc_id, {"op": "resize", "size": "A5", "orientation": "auto", "fit": "contain", "pages": "all"})
        with self.store.opened(self.doc_id) as d:
            self.assertEqual(d.page_count, 4)
            for i in range(4):
                self.assertAlmostEqual(d[i].rect.width, 148 * 72 / 25.4, delta=0.6)
                self.assertAlmostEqual(d[i].rect.height, 210 * 72 / 25.4, delta=0.6)
            self.assertIn("样张 1/4", d[0].get_text())
        pageops.apply(self.store, self.doc_id, {"op": "resize", "size": "CUSTOM", "width_mm": 300, "height_mm": 100, "orientation": "landscape", "fit": "stretch", "pages": "1"})
        with self.store.opened(self.doc_id) as d:
            self.assertAlmostEqual(d[0].rect.width, 300 * 72 / 25.4, delta=0.6)
            self.assertAlmostEqual(d[0].rect.height, 100 * 72 / 25.4, delta=0.6)
            # 未选中的第 2 页仍是 A5
            self.assertAlmostEqual(d[1].rect.height, 210 * 72 / 25.4, delta=0.6)
        # 裁切模式
        pageops.apply(self.store, self.doc_id, {"op": "resize", "size": "A4", "fit": "crop", "pages": "2"})
        with self.store.opened(self.doc_id) as d:
            self.assertAlmostEqual(d[1].rect.width, 595, delta=1.5)

    # ── 6. 裁剪 ──────────────────────────────────────────
    def test_crop_cropbox_reset_and_permanent(self):
        pageops.apply(self.store, self.doc_id, {"op": "crop", "mode": "cropbox", "pages": "1", "margins": {"top": 20, "bottom": 15, "left": 10, "right": 12}})
        with self.store.opened(self.doc_id) as d:
            r = d[0].rect
            self.assertAlmostEqual(r.width, 595 - (10 + 12) * 72 / 25.4, delta=0.8)
            self.assertAlmostEqual(r.height, 842 - (20 + 15) * 72 / 25.4, delta=0.8)
            self.assertEqual(len(d[0].get_text().strip()), len(self._text(0).strip()))
        pageops.apply(self.store, self.doc_id, {"op": "crop", "mode": "cropbox", "pages": "1", "reset": True})
        with self.store.opened(self.doc_id) as d:
            self.assertAlmostEqual(d[0].rect.width, 595, delta=1.0)
            self.assertAlmostEqual(d[0].rect.height, 842, delta=1.0)
        pageops.apply(self.store, self.doc_id, {"op": "crop", "mode": "permanent", "pages": "1", "rect": [0.1, 0.1, 0.9, 0.9]})
        with self.store.opened(self.doc_id) as d:
            self.assertAlmostEqual(d[0].rect.width, 595 * 0.8, delta=0.8)
            self.assertAlmostEqual(d[0].rect.height, 842 * 0.8, delta=0.8)
        self.assertEqual(self.store.info(self.doc_id)["page_count"], 4)

    # ── 7. 背景 ──────────────────────────────────────────
    def test_background_color_gradient_image(self):
        before = self.store.working(self.doc_id).read_bytes()
        pageops.apply(self.store, self.doc_id, {"op": "background", "kind": "color", "color": "#FDE8C8", "pages": "all"})
        with self.store.opened(self.doc_id) as d:
            pix = d[0].get_pixmap(dpi=36)
            # 页面角落应呈暖色背景
            r, g, b = pix.pixel(2, 2)[:3]
            self.assertGreater(r, 240)
            self.assertGreater(g, 220)
            self.assertLess(b, 215)
        pageops.apply(self.store, self.doc_id, {"op": "background", "kind": "gradient", "color": "#F7E9D0", "color2": "#FFFFFF", "angle": 90, "opacity": 0.8})
        pageops.apply(self.store, self.doc_id, {"op": "background", "kind": "image", "image_data": _png_data_url(), "mode": "fill", "opacity": 0.5})
        with self.store.opened(self.doc_id) as d:
            self.assertGreaterEqual(len(d[0].get_images()), 1)
        self.assertNotEqual(before, self.store.working(self.doc_id).read_bytes())

    # ── 8. 打字 / 修改文字（字体族 / 粗细 / 下划线 / 方向） ──
    def test_add_text_and_edit_text_rich(self):
        pages.add_text(self.store, self.doc_id, 0, 0.1, 0.7, "楷体加粗测试", size=22, color="#1D4ED8", font="kai", bold=True, underline=True)
        self.assertIn("楷体加粗测试", self._text(0))
        pages.add_text(self.store, self.doc_id, 0, 0.85, 0.2, "竖排方向", size=18, color="#B91C1C", font="yahei", rotate=90)
        self.assertIn("竖排方向", self._text(0))
        # 改字：按版面定位第一页标题中的“合成测试样张”片段并替换
        layout = pages.layout_page(self.store, self.doc_id, 0)
        sp = next(s for s in layout["spans"] if "合成测试样张" in s["text"])
        rect = [sp["x"] / 100, sp["y"] / 100, sp["w"] / 100, sp["h"] / 100]
        pages.edit_text(self.store, self.doc_id, 0, rect, "替换后的标题 5.5", size=16, color="#111827", font="hei", bold=True, underline=True)
        t = self._text(0)
        self.assertIn("替换后的标题 5.5", t)
        self.assertNotIn("合成测试样张", t)
        with self.store.opened(self.doc_id) as d:
            fonts = {f[3] for f in d[0].get_fonts(full=True)}
            self.assertTrue(any("Kai" in n or "SimKai" in n or "Droid" in n for n in fonts))

    # ── 9. 标亮 ──────────────────────────────────────────
    def test_highlight_and_styles(self):
        n0 = len(self.store.meta(self.doc_id)["undo"])
        res = pageops.op_highlight(self.store, self.doc_id, {"page": 0, "rects": [[0.1, 0.3, 0.6, 0.34], [0.1, 0.36, 0.5, 0.385]], "style": "highlight", "color": "#FFE066", "opacity": 0.5})
        self.assertIn("高亮", res["message"])
        self.assertEqual(len(self.store.meta(self.doc_id)["undo"]), n0 + 1)
        pageops.op_highlight(self.store, self.doc_id, {"page": 0, "rect": [0.1, 0.3, 0.6, 0.34], "style": "underline", "color": "#EF4444"})
        pageops.op_highlight(self.store, self.doc_id, {"page": 0, "rect": [0.1, 0.3, 0.6, 0.34], "style": "strike", "color": "#EF4444"})
        with self.store.opened(self.doc_id) as d:
            pix = d[0].get_pixmap(dpi=72)
            # 标亮区域应出现明显的黄色叠加（存在大量 R、G 高而 B 偏低的像素）
            yellow = 0
            for y in range(int(0.30 * pix.height), int(0.34 * pix.height), 2):
                for x in range(int(0.10 * pix.width), int(0.60 * pix.width), 2):
                    r, g, b = pix.pixel(x, y)[:3]
                    if r > 235 and g > 215 and b < 190:
                        yellow += 1
            self.assertGreater(yellow, 30)

    # ── 10. 页面对象 ─────────────────────────────────────
    def test_list_objects_and_actions(self):
        objs = pageops.list_objects(self.store, self.doc_id, 0)["objects"]
        kinds = {o["kind"] for o in objs}
        self.assertIn("image", kinds)
        self.assertIn("text", kinds)
        img = next(o for o in objs if o["kind"] == "image")
        rc = img["rect"]
        ext = pageops.op_object(self.store, self.doc_id, {"action": "extract", "page": 0, "rect": rc})
        self.assertGreater(len(ext.get("png_base64", "")), 100)
        # 复制一份并偏移
        res = pageops.op_object(self.store, self.doc_id, {"action": "copy", "page": 0, "rect": rc, "dx": -0.12, "dy": 0.18})
        self.assertIn("复制", res["message"])
        with self.store.opened(self.doc_id) as d:
            self.assertGreaterEqual(len(d[0].get_image_info()), 2)
        # 删除一个对象区域（图片）
        res = pageops.op_object(self.store, self.doc_id, {"action": "delete", "page": 0, "rect": rc})
        self.assertIn("删除", res["message"])
        # 替换图片（区域）
        res = pageops.op_object(self.store, self.doc_id, {"action": "replace", "page": 0, "rect": rc, "image_data": _png_data_url((200, 60, 40))})
        self.assertIn("替换", res["message"])

    # ── 11. 插入文件 ─────────────────────────────────────
    def test_edit_text_block_inline(self):
        objs = pageops.list_objects(self.store, self.doc_id, 0)["objects"]
        texts = [o for o in objs if o["kind"] == "text"]
        self.assertTrue(texts)
        for o in texts:
            self.assertIn("text", o)
            self.assertTrue(o["text"].strip())
            self.assertGreater(o.get("size", 0), 0)
            self.assertRegex(o.get("color", ""), r"^#[0-9a-f]{6}$")
        block = max(texts, key=lambda o: len(o["text"]))
        old = block["text"]
        res = pageops.op_object(self.store, self.doc_id, {
            "action": "edit_text", "page": 0, "rect": block["rect"],
            "text": "就地编辑后的文本块内容\n第二行测试", "font": "hei", "size": 14,
            "color": "#1d4ed8", "bold": True, "underline": True,
        })
        self.assertIn("文本块已修改", res["message"])
        self.assertEqual(res["document"]["page_count"], 4)
        t = self._text(0)
        self.assertIn("就地编辑后的文本块内容", t)
        self.assertIn("第二行测试", t)
        first_line = old.splitlines()[0][:6]
        self.assertNotIn(first_line, t)
        objs2 = pageops.list_objects(self.store, self.doc_id, 0)["objects"]
        edited = next((o for o in objs2 if o["kind"] == "text" and "就地编辑后的文本块内容" in (o.get("text") or "")), None)
        self.assertIsNotNone(edited)
        # 留空 = 删除该文本块
        pageops.op_object(self.store, self.doc_id, {"action": "edit_text", "page": 0, "rect": edited["rect"], "text": ""})
        self.assertNotIn("就地编辑后的文本块内容", self._text(0))

    def test_insert_files_pdf(self):
        res = pageops.apply(self.store, self.doc_id, {"op": "insert_files", "files": [{"path": str(SAMPLE)}], "position": 1})
        self.assertEqual(res["document"]["page_count"], 8)
        self.assertIn("样张 1/4", self._text(1))
        self.assertIn("样张 4/4", self._text(4))
        # 追加到末尾
        res = pageops.apply(self.store, self.doc_id, {"op": "insert_files", "files": [str(SAMPLE)]})
        self.assertEqual(res["document"]["page_count"], 12)

    # ── 12. OFD 往返 ─────────────────────────────────────
    def test_ofd_roundtrip_and_export_import(self):
        data = ofd.pdf_to_ofd_bytes(self.store.working(self.doc_id).read_bytes())
        self.assertTrue(data[:2] == b"PK")
        roundtrip = ofd.ofd_to_pdf_bytes(data)
        rd = fitz.open(stream=roundtrip, filetype="pdf")
        try:
            self.assertEqual(rd.page_count, 4)
        finally:
            rd.close()
        out = Path(self.tmp.name) / "out.ofd"
        res = adapters.export_current(self.store, self.doc_id, "ofd", target=str(out))
        self.assertTrue(out.is_file() and out.stat().st_size > 1000)
        self.assertEqual(res["format"], "ofd")
        self.assertIn("ofd", {f["id"] for f in adapters.EXPORT_FORMATS})
        meta = adapters.import_document(self.store, out)
        info = self.store.info(meta["id"])
        self.assertEqual(info["page_count"], 4)
        self.assertIn(".ofd", server.ALLOWED_IMPORT)
        # 连续两次导出不会再因 ./test 目录冲突而失败
        res2 = adapters.export_current(self.store, self.doc_id, "ofd", target=str(Path(self.tmp.name) / "out2.ofd"))
        self.assertTrue(Path(res2["output"]).is_file())

    # ── 13. HTTP API 形状 ────────────────────────────────
    def test_http_endpoints(self):
        with tempfile.TemporaryDirectory() as td:
            httpd = server.build_server(ROOT, "127.0.0.1", 0, str(Path(td) / "data"))
            try:
                app = httpd.app
                status, payload, _ = app.api("GET", "/api/page-setup/catalog", {}, None, {})
                self.assertEqual(status, 200)
                self.assertTrue(payload["page_sizes"] and payload["fonts"] and payload["number_templates"])
                doc = app.store.open_external(SAMPLE)
                did = doc["id"]
                status, payload, _ = app.api("POST", f"/api/docs/{did}/page-setup", {}, {"op": "page_numbers", "format": "{n}", "pages": "all"}, {})
                self.assertEqual(status, 200)
                self.assertEqual(payload["document"]["page_count"], 4)
                status, payload, _ = app.api("GET", f"/api/docs/{did}/objects", {"page": ["0"]}, None, {})
                self.assertEqual(status, 200)
                self.assertTrue(payload["objects"])
                status, payload, _ = app.api("GET", f"/api/docs/{did}/watermarks", {}, None, {})
                self.assertEqual(status, 200)
                self.assertEqual(payload["watermarks"], [])
                status, payload, _ = app.api("POST", f"/api/docs/{did}/highlight", {}, {"page": 0, "rect": [0.1, 0.1, 0.4, 0.13]}, {})
                self.assertEqual(status, 200)
                self.assertIn("高亮", payload["message"])
            finally:
                httpd.server_close()


if __name__ == "__main__":
    unittest.main()
