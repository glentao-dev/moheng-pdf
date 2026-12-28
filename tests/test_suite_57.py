"""墨衡 PDF 5.7 · 全能套件回归：批注、表单、保护（密文/马赛克/加密/解密）、签章、辅助功能、文档管理、录屏、查重、关于与 HTTP 路由。"""
from __future__ import annotations

import base64
import io
import tempfile
import unittest
from pathlib import Path

import pymupdf as fitz
from PIL import Image

from backend import extras, pageops, server, suite
from backend.core import DocumentError, DocumentStore

ROOT = Path(__file__).resolve().parents[1]
SAMPLE = ROOT / "samples" / "sample.pdf"


def _img_data_url(color=(200, 40, 40), size=(90, 40)):
    img = Image.new("RGB", size, color)
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return "data:image/png;base64," + base64.b64encode(buf.getvalue()).decode("ascii")


class Suite57Tests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(prefix="moh57-test-")
        self.root = Path(self.tmp.name)
        self.store = DocumentStore(self.root / "data")
        self.doc = self.store.open_external(SAMPLE)
        self.doc_id = self.doc["id"]

    def tearDown(self):
        self.tmp.cleanup()

    def _new_pdf(self, name: str, pages_text: list[str]) -> str:
        d = fitz.open()
        for text in pages_text:
            p = d.new_page(width=595, height=842)
            p.insert_textbox(fitz.Rect(30, 40, 560, 500), text, fontname="china-s", fontsize=13)
        path = self.root / name
        d.save(str(path))
        d.close()
        return self.store.open_external(path)["id"]

    # ── 1. 注释 ──
    def test_annotations_add_list_export_clear(self):
        kinds = ["highlight", "underline", "strikeout", "squiggly", "note", "freetext", "typewriter", "stamp", "line", "arrow", "measure", "rectangle", "ellipse"]
        for i, k in enumerate(kinds):
            y = 0.06 + (i % 6) * 0.07
            page = i // 6
            suite.annot_add(self.store, self.doc_id, {"kind": k, "page": page, "rect": [0.1, y, 0.45, y + 0.045], "text": f"批注{k}", "color": "#EF4444", "opacity": 0.5, "size": 11})
        suite.annot_add(self.store, self.doc_id, {"kind": "ink", "page": 0, "rect": [0.1, 0.3, 0.3, 0.4], "strokes": [[[0.1, 0.3], [0.2, 0.35], [0.3, 0.32]]], "color": "#2563EB"})
        anns = extras.list_annotations(self.store, self.doc_id)["annotations"]
        self.assertGreaterEqual(len(anns), len(kinds) + 1)
        types = {a["type"] for a in anns}
        self.assertIn("Highlight", types)
        self.assertIn("Ink", types)
        self.assertIn("FreeText", types)
        self.assertTrue(any("批注highlight" in (a.get("content") or "") for a in anns))
        j = suite.annot_export(self.store, self.doc_id, "json")
        self.assertTrue(Path(j["output"]).is_file())
        c = suite.annot_export(self.store, self.doc_id, "csv")
        self.assertTrue(Path(c["output"]).is_file())
        self.assertIn("批注highlight", Path(c["output"]).read_text(encoding="utf-8-sig"))
        suite.annot_clear(self.store, self.doc_id)
        self.assertEqual(len(extras.list_annotations(self.store, self.doc_id)["annotations"]), 0)
        with self.assertRaises(DocumentError):
            suite.annot_add(self.store, self.doc_id, {"kind": "nope", "page": 0})

    # ── 2. 表单控件 ──
    def test_form_fields_add_fill_reset_flatten(self):
        suite.add_field(self.store, self.doc_id, {"kind": "text", "page": 0, "rect": [0.1, 0.1, 0.5, 0.16], "name": "姓名", "value": "张三"})
        suite.add_field(self.store, self.doc_id, {"kind": "checkbox", "page": 0, "rect": [0.1, 0.2, 0.14, 0.23], "name": "同意", "value": "Yes"})
        suite.add_field(self.store, self.doc_id, {"kind": "combobox", "page": 0, "rect": [0.1, 0.3, 0.4, 0.35], "name": "部门", "options": ["技术部", "财务部"], "value": "财务部"})
        suite.add_field(self.store, self.doc_id, {"kind": "button", "page": 0, "rect": [0.1, 0.4, 0.3, 0.45], "name": "提交按钮", "value": "提交"})
        flds = suite.list_fields(self.store, self.doc_id)["fields"]
        names = {f["name"] for f in flds}
        self.assertTrue({"姓名", "同意", "部门", "提交按钮"} <= names)
        f = next(x for x in flds if x["name"] == "姓名")
        self.assertEqual(f["type"], "Text")
        self.assertEqual(f["value"], "张三")
        suite.fill_field(self.store, self.doc_id, {"values": {"姓名": "李四", "同意": "Off"}})
        flds2 = {f["name"]: f["value"] for f in suite.list_fields(self.store, self.doc_id)["fields"]}
        self.assertEqual(flds2["姓名"], "李四")
        self.assertEqual(flds2["同意"], "Off")
        suite.reset_fields(self.store, self.doc_id)
        flds3 = {f["name"]: f["value"] for f in suite.list_fields(self.store, self.doc_id)["fields"]}
        self.assertEqual(flds3["姓名"], "")
        exp = suite.export_fields(self.store, self.doc_id)
        self.assertTrue(Path(exp["output"]).is_file())
        self.assertIn("姓名", Path(exp["output"]).read_text(encoding="utf-8-sig"))
        suite.flatten_fields(self.store, self.doc_id)
        self.assertEqual(suite.list_fields(self.store, self.doc_id)["total"], 0)
        with self.assertRaises(DocumentError):
            suite.flatten_fields(self.store, self.doc_id)

    # ── 3. 保护 ──
    def test_redaction_mosaic_and_encryption(self):
        did = self._new_pdf("secret.pdf", ["机密内容ABC请勿外传\n第二行普通文字", "第二页内容"])
        suite.redact_op(self.store, did, {"action": "mark", "page": 0, "rect": [0.04, 0.03, 0.6, 0.10]})
        with self.store.opened(did) as d:
            self.assertIn("机密内容ABC", d[0].get_text())
        suite.redact_op(self.store, did, {"action": "apply"})
        with self.store.opened(did) as d:
            self.assertNotIn("机密内容ABC", d[0].get_text())
            self.assertIn("第二页内容", d[1].get_text())
        suite.mosaic_op(self.store, did, {"page": 1, "rect": [0.05, 0.05, 0.4, 0.2], "blocks": 8})
        with self.store.opened(did) as d:
            pix = d[1].get_pixmap(dpi=72)
            colors = {pix.pixel(x, y)[:3] for x in range(int(0.08 * pix.width), int(0.35 * pix.width), 3) for y in range(int(0.08 * pix.height), int(0.18 * pix.height), 3)}
            self.assertGreater(len(colors), 1)
        # 加密副本
        enc = suite.encrypt_copy(self.store, did, {"user_password": "pw123", "owner_password": "ow123", "allow_print": False, "allow_copy": False})
        self.assertTrue(Path(enc["output"]).is_file())
        with self.assertRaises(DocumentError):
            suite.decrypt_copy(self.store, enc["output"], "wrong")
        dec = suite.decrypt_copy(self.store, enc["output"], "pw123")
        self.assertTrue(Path(dec["output"]).is_file())
        d1 = fitz.open(enc["output"])
        self.assertTrue(d1.needs_pass)
        self.assertTrue(d1.authenticate("pw123"))
        d1.close()
        d2 = fitz.open(dec["output"])
        self.assertFalse(d2.needs_pass)
        d2.close()
        # 批量加密
        b = suite.batch_protect(self.store, {"mode": "encrypt", "doc_ids": [did], "user_password": "abc"})
        self.assertEqual(len(b["outputs"]), 1)
        self.assertEqual(len(b["errors"]), 0)

    # ── 4. 电子签章 ──
    def test_signature_text_and_image(self):
        suite.sign_add(self.store, self.doc_id, {"page": 0, "rect": [0.55, 0.75, 0.92, 0.87], "name": "张老师", "date": "2026-12-27"})
        with self.store.opened(self.doc_id) as d:
            self.assertIn("张老师", d[0].get_text())
            self.assertIn("2026-12-27", d[0].get_text())
        before = len(suite.list_fields(self.store, self.doc_id)["fields"])
        suite.sign_add(self.store, self.doc_id, {"page": 0, "rect": [0.55, 0.60, 0.80, 0.70], "image_data": _img_data_url()})
        with self.store.opened(self.doc_id) as d:
            self.assertGreaterEqual(len(d[0].get_images()), 1)
        sig = suite.sign_list(self.store, self.doc_id)
        self.assertIn("signature_fields", sig)
        self.assertEqual(sig["total"], 0)
        with self.assertRaises(DocumentError):
            suite.sign_add(self.store, self.doc_id, {"page": 0, "rect": [0.1, 0.1, 0.2, 0.2]})

    # ── 5. 辅助功能 ──
    def test_accessibility_report_and_alt(self):
        rep = suite.accessibility_report(self.store, self.doc_id)
        self.assertLessEqual(rep["score"], 100)
        self.assertGreater(rep["images"], 0)
        self.assertTrue(len(rep["issues"]) > 0)
        self.assertTrue(any("替代文本" in i["text"] or "语言" in i["text"] or "标题" in i["text"] for i in rep["issues"]))
        suite.accessibility_basic_tags(self.store, self.doc_id)
        rep2 = suite.accessibility_report(self.store, self.doc_id)
        self.assertEqual(rep2["language"], "zh-CN")
        self.assertTrue(rep2["marked"])
        with self.store.opened(self.doc_id) as d:
            xref = d[0].get_images(full=True)[0][0]
        suite.set_image_alt(self.store, self.doc_id, {"page": 0, "xref": xref, "alt": "合成测试示意图"})
        rep3 = suite.accessibility_report(self.store, self.doc_id)
        self.assertGreaterEqual(rep3["images_with_alt"], 1)
        exp = suite.export_accessibility_report(self.store, self.doc_id)
        self.assertTrue(Path(exp["output"]).is_file())
        self.assertIn("辅助功能检查报告", Path(exp["output"]).read_text(encoding="utf-8"))

    # ── 6. 文档管理 ──
    def test_profiles_radar_expense_rename(self):
        suite.set_profile(self.store, {"doc_id": self.doc_id, "tags": ["合同", "重点"], "category": "合同", "stars": 5, "cabinet": "2026项目"})
        r = suite.radar(self.store, "合同")
        self.assertEqual(r["total"], 1)
        self.assertEqual(r["items"][0]["profile"]["category"], "合同")
        self.assertEqual(suite.radar(self.store, "不存在的标签")["total"], 0)
        suite.set_profiles_bulk(self.store, {"doc_ids": [self.doc_id], "tags": ["归档"], "stars": 4})
        self.assertIn("归档", suite.load_profiles(self.store)[self.doc_id]["tags"])
        # 报销单
        inv = self.root / "发票.pdf"
        d = fitz.open(); p = d.new_page(width=595, height=842)
        p.insert_textbox(fitz.Rect(36, 60, 560, 500), "电子发票\n发票号码：12345678901234567890\n开票日期：2026年12月20日\n购买方名称：甲公司\n销售方名称：乙公司\n价税合计（小写）¥1,234.56\n", fontname="china-s", fontsize=12)
        d.save(str(inv)); d.close()
        rows = extras.invoice_scan(self.store, [{"path": str(inv)}])["rows"]
        exp = suite.expense_sheet(self.store, rows)
        self.assertTrue(Path(exp["output"]).is_file())
        self.assertEqual(exp["output"][-4:], "docx")
        from docx import Document as DocxDocument
        dt = DocxDocument(exp["output"])
        self.assertIn("费 用 报 销 单", dt.paragraphs[0].text)
        self.assertAlmostEqual(exp["total"], 1234.56, places=2)
        # 批量重命名（互换两个文件）
        a = self.root / "a.txt"; b = self.root / "b.txt"
        a.write_text("AAA", encoding="utf-8"); b.write_text("BBB", encoding="utf-8")
        res = suite.batch_rename(self.store, [{"path": str(a), "new_name": "b.txt"}, {"path": str(b), "new_name": "a.txt"}])
        self.assertEqual(len(res["renamed"]), 2)
        self.assertEqual(a.read_text(encoding="utf-8"), "BBB")
        self.assertEqual(b.read_text(encoding="utf-8"), "AAA")
        with self.assertRaises(DocumentError):
            suite.batch_rename(self.store, [{"path": str(a), "new_name": "bad/name.txt"}])

    # ── 7. 录屏 ──
    def test_pdf_flip_gif_and_snapshot(self):
        g = suite.flip_gif(self.store, self.doc_id, {"dpi": 40, "ms": 300, "max_pages": 2})
        self.assertTrue(Path(g["output"]).is_file())
        self.assertEqual(g["frames"], 2)
        im = Image.open(g["output"])
        self.assertEqual(getattr(im, "n_frames", 1), 2)
        s = suite.page_snapshot(self.store, self.doc_id, 1, 72)
        self.assertTrue(Path(s["output"]).is_file())
        self.assertEqual(Path(s["output"]).suffix, ".png")
        rec = suite.recordings(self.store)
        self.assertGreaterEqual(rec["total"], 2)
        self.assertTrue(any(r["kind"] == "翻页录屏 GIF" for r in rec["items"]))

    # ── 8. 论文查重 ──
    def test_plagiarism_check_and_history(self):
        para = "本段落用于验证本地论文查重功能是否能够识别相同的中文句子并计算重复比例。这是第二句用于比对的相似内容示例。"
        a = self._new_pdf("论文A.pdf", [para + "\n本文独创内容：实验数据记录于甲乙丙三组条件。"])
        b = self._new_pdf("论文B.pdf", [para + "\n另一篇文档的不同结尾。"])
        res = suite.plagiarism_check(self.store, a, [b])
        self.assertGreater(res["similarity"], 30)
        self.assertGreaterEqual(res["match_count"], 1)
        self.assertTrue(any("论文B" in c or "论文B.pdf" in c for c in res["compared"]))
        hist = suite.plagiarism_history(self.store)["history"]
        self.assertGreaterEqual(len(hist), 1)
        self.assertEqual(hist[0]["doc_id"], a)

    # ── 9. 关于 / 格式 / HTTP ──
    def test_about_format_block_and_http(self):
        ab = suite.about(self.store)
        self.assertIn("suite", ab["modules"])
        self.assertGreaterEqual(len(ab["capabilities"]), 8)
        objs = pageops.list_objects(self.store, self.doc_id, 0)["objects"]
        blk = next(o for o in objs if o["kind"] == "text" and "正文" in o["text"])
        res = suite.doc_op(self.store, self.doc_id, "format-block", "POST", {"page": 0, "rect": blk["rect"], "text": "格式面板替换后的正文", "font": "hei", "size": 14, "color": "#1d4ed8", "bold": True})
        self.assertIn("文本块已修改", res["message"])
        with self.store.opened(self.doc_id) as d:
            self.assertIn("格式面板替换后的正文", d[0].get_text())
        # HTTP
        with tempfile.TemporaryDirectory() as td:
            httpd = server.build_server(ROOT, "127.0.0.1", 0, str(Path(td) / "data"))
            try:
                app = httpd.app
                st, p, _ = app.api("GET", "/api/suite/about", {}, None, {})
                self.assertEqual(st, 200)
                self.assertTrue(p["ok"])
                st, p, _ = app.api("GET", "/api/suite/catalog", {}, None, {})
                self.assertEqual(len(p["annot_kinds"]), 14)
                d_ = app.store.open_external(SAMPLE); did = d_["id"]
                st, p, _ = app.api("POST", f"/api/suite/docs/{did}/annot", {}, {"kind": "highlight", "page": 0, "rect": [0.1, 0.1, 0.5, 0.14], "text": "接口测试"}, {})
                self.assertEqual(st, 200); self.assertTrue(p["ok"])
                st, p, _ = app.api("GET", f"/api/suite/docs/{did}/fields", {}, None, {})
                self.assertEqual(st, 200)
                st, p, _ = app.api("GET", "/api/suite/recordings", {}, None, {})
                self.assertEqual(st, 200)
            finally:
                httpd.server_close()


if __name__ == "__main__":
    unittest.main()
