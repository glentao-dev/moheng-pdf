"""墨衡 PDF 5.6 · 文件中心整合能力回归：设置、批量打印、发票、打印模板、全文索引、动作向导、书签 / 注释 / 附件、文件夹浏览。"""
from __future__ import annotations

import json
import tempfile
import unittest
from pathlib import Path

import pymupdf as fitz

from backend import extras, server
from backend.core import DocumentStore, DocumentError

ROOT = Path(__file__).resolve().parents[1]
SAMPLE = ROOT / "samples" / "sample.pdf"


def _make_invoice(path: Path, number="12345678901234567890", amount="¥1,234.56", date="2026年12月20日"):
    doc = fitz.open()
    page = doc.new_page(width=595, height=842)
    text = (f"电子发票（普通发票）\n发票号码：{number}\n开票日期：{date}\n"
            f"购买方名称：甲方案卷有限公司\n销售方名称：乙方打印服务有限公司\n"
            f"项目名称 办公用品 数量 1 金额 1100.00\n价税合计（小写）{amount}\n")
    page.insert_textbox(fitz.Rect(36, 60, 560, 500), text, fontname="china-s", fontsize=12)
    doc.save(str(path))
    doc.close()


class Extras56Tests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(prefix="moh56-test-")
        self.root = Path(self.tmp.name)
        self.store = DocumentStore(self.root / "data")
        self.doc = self.store.open_external(SAMPLE)
        self.doc_id = self.doc["id"]

    def tearDown(self):
        self.tmp.cleanup()

    # ── 设置 ──
    def test_settings_roundtrip(self):
        s0 = extras.load_settings(self.store)
        self.assertEqual(s0["theme"], "light")
        self.assertEqual(s0["print"]["duplex"], "simplex")
        saved = extras.save_settings(self.store, {"theme": "dark", "accent": "#2563eb", "print": {"duplex": "long-edge", "copies": 3}})
        self.assertEqual(saved["theme"], "dark")
        self.assertEqual(saved["print"]["copies"], 3)
        self.assertEqual(saved["print"]["paper"], "auto")  # 保留默认键
        again = extras.load_settings(self.store)
        self.assertEqual(again["accent"], "#2563eb")

    # ── 批量打印 ──
    def test_batch_print_snapshots(self):
        res = extras.batch_print(self.store, [
            {"doc_id": self.doc_id, "pages": "1-2", "copies": 2},
            {"path": str(SAMPLE), "pages": "all", "copies": 1},
        ], {"dry_run": True})
        self.assertEqual(len([i for i in res["items"] if i["ok"]]), 2)
        self.assertEqual(res["total_pages"], 2 * 2 + 4)
        self.assertTrue(Path(res["combined"]).is_file())
        chk = fitz.open(res["combined"])
        self.assertEqual(chk.page_count, 8)
        chk.close()
        self.assertTrue(Path(res["items"][0]["snapshot"]).is_file())
        jobs = extras.print_jobs(self.store)["jobs"]
        self.assertTrue(jobs and jobs[0]["id"] == res["job_id"])
        # 一个坏文件不阻断其他文件
        res2 = extras.batch_print(self.store, [{"path": str(self.root / "missing.pdf")}, {"doc_id": self.doc_id}], {"dry_run": True})
        self.assertEqual(res2["items"][0]["ok"], False)
        self.assertEqual(res2["items"][1]["ok"], True)

    # ── 发票打印 ──
    def test_invoice_scan_and_export(self):
        inv = self.root / "发票A.pdf"
        _make_invoice(inv)
        inv2 = self.root / "发票B.pdf"
        _make_invoice(inv2, number="99990000111122223333", amount="¥89.00", date="2026-11-03")
        scan = extras.invoice_scan(self.store, [{"path": str(inv)}, {"path": str(inv2)}, {"path": str(SAMPLE)}])
        self.assertEqual(scan["count"], 3)
        row = scan["rows"][0]
        self.assertEqual(row["number"], "12345678901234567890")
        self.assertEqual(row["date"], "2026年12月20日")
        self.assertIn("甲方", row["buyer"])
        self.assertIn("乙方", row["seller"])
        self.assertAlmostEqual(row["amount"], 1234.56, places=2)
        self.assertAlmostEqual(scan["rows"][1]["amount"], 89.00, places=2)
        self.assertIsNone(scan["rows"][2]["amount"])
        self.assertAlmostEqual(scan["total"], 1323.56, places=2)
        exp = extras.invoice_export(self.store, scan["rows"])
        self.assertTrue(Path(exp["output"]).is_file())
        csv_text = Path(exp["output"]).read_text(encoding="utf-8-sig")
        self.assertIn("12345678901234567890", csv_text)
        self.assertIn("1323.56", csv_text)
        self.assertEqual(extras._parse_cn_amount("陆万捌仟玖佰元整"), 68900.0)
        self.assertEqual(extras._parse_cn_amount("壹仟贰佰叁拾肆元伍角陆分"), 1234.56)

    # ── 打印模板 ──
    def test_print_templates(self):
        for t in extras.PRINT_TEMPLATES:
            res = extras.generate_print_template(self.store, t["id"], "A4")
            p = Path(res["output"])
            self.assertTrue(p.is_file())
            d = fitz.open(str(p))
            self.assertEqual(d.page_count, 1)
            self.assertAlmostEqual(d[0].rect.width, 595.28, delta=1.0)
            pix = d[0].get_pixmap(dpi=30)
            non_white = sum(1 for i in range(0, len(pix.samples) - 2, 3) if pix.samples[i] < 245)
            self.assertGreater(non_white, 20, t["id"])
            d.close()
        with self.assertRaises(DocumentError):
            extras.generate_print_template(self.store, "nope")

    # ── 全文索引 ──
    def test_fulltext_index(self):
        res = extras.index_build(self.store, [self.doc_id])
        self.assertEqual(res["docs"], 1)
        self.assertEqual(res["pages"], 4)
        found = extras.index_search(self.store, "合成测试样张")
        self.assertGreaterEqual(found["total"], 1)
        self.assertEqual(found["hits"][0]["doc_id"], self.doc_id)
        self.assertIn("合成测试样张", found["hits"][0]["snippet"])
        # 过滤不存在的词
        self.assertEqual(extras.index_search(self.store, "绝对不存在的关键词XYZ")["total"], 0)
        st = extras.index_status(self.store)
        self.assertEqual(st["doc_count"], 1)
        self.assertEqual(st["page_count"], 4)
        removed = extras.index_remove(self.store, self.doc_id)
        self.assertEqual(removed["removed_pages"], 4)
        self.assertEqual(extras.index_status(self.store)["doc_count"], 0)
        with self.assertRaises(DocumentError):
            extras.index_search(self.store, "  ")

    # ── 动作向导 ──
    def test_action_wizard(self):
        outdir = self.store.exports_dir / "actions"
        for act in ("prepare", "web", "scrub", "accessible"):
            res = extras.run_action(self.store, act, self.doc_id)
            self.assertTrue(res["ok"])
            p = Path(res["output"])
            self.assertTrue(p.is_file(), act)
            d = fitz.open(str(p))
            self.assertEqual(d.page_count, 4)
            d.close()
        # 脱敏版元数据与批注被清除
        res = extras.run_action(self.store, "scrub", self.doc_id)
        d = fitz.open(res["output"])
        meta = d.metadata or {}
        self.assertFalse(meta.get("title"))
        d.close()
        # 可访问整理版设置语言与标题
        res = extras.run_action(self.store, "accessible", self.doc_id)
        d = fitz.open(res["output"])
        self.assertEqual((d.metadata or {}).get("title"), "sample.pdf")
        self.assertTrue(d.get_toc())
        d.close()
        # 归档：保存新版本并写入 archive
        before = len(self.store.meta(self.doc_id)["versions"])
        res = extras.run_action(self.store, "archive", self.doc_id)
        self.assertEqual(len(self.store.meta(self.doc_id)["versions"]), before + 1)
        self.assertTrue(Path(res["output"]).is_file())
        # 自定义动作
        settings = extras.load_settings(self.store)
        settings["customActions"] = [{"id": "my1", "name": "分发准备组合", "steps": ["prepare", "accessible"]}]
        extras.save_settings(self.store, {"customActions": settings["customActions"]})
        res = extras.run_action(self.store, "custom:my1", self.doc_id)
        self.assertEqual(len(res["outputs"]), 2)
        with self.assertRaises(DocumentError):
            extras.run_action(self.store, "unknown-action", self.doc_id)

    # ── 书签 / 注释 / 附件 ──
    def test_bookmarks_annotations_attachments(self):
        extras.add_bookmark(self.store, self.doc_id, "第2页重点", 2)
        info = self.store.info(self.doc_id)
        self.assertTrue(any(t["title"] == "第2页重点" and t["page"] == 2 for t in info["toc"]))
        # 注释
        r = extras.add_annotation(self.store, self.doc_id, 0, "请核对这一段数据")
        self.assertIn("注释", r["message"])
        anns = extras.list_annotations(self.store, self.doc_id)["annotations"]
        self.assertTrue(any("请核对这一段数据" in (a.get("content") or "") for a in anns))
        xref = next(a["xref"] for a in anns if "请核对这一段数据" in (a.get("content") or ""))
        extras.delete_annotation(self.store, self.doc_id, xref)
        self.assertEqual(len(extras.list_annotations(self.store, self.doc_id)["annotations"]), len(anns) - 1)
        # 附件
        att = self.root / "附件说明.txt"
        att.write_text("墨衡附件测试内容", encoding="utf-8")
        extras.add_attachment(self.store, self.doc_id, str(att))
        files = extras.list_attachments(self.store, self.doc_id)["attachments"]
        entry = next((f for f in files if f["filename"] == "附件说明.txt"), None)
        self.assertIsNotNone(entry)
        ex = extras.extract_attachment(self.store, self.doc_id, entry["name"])
        self.assertEqual(Path(ex["output"]).read_text(encoding="utf-8"), "墨衡附件测试内容")
        extras.delete_attachment(self.store, self.doc_id, entry["name"])
        self.assertEqual(extras.list_attachments(self.store, self.doc_id)["total"], 0)

    # ── 文件夹浏览 ──
    def test_browse_folder(self):
        res = extras.browse(self.store, str(self.root))
        self.assertEqual(res["path"], str(self.root.resolve()))
        names = {e["name"] for e in res["entries"]}
        self.assertIn("data", names)
        self.assertTrue(any(p["label"] == "导出目录" for p in res["places"]))
        # 默认位置存在
        res2 = extras.browse(self.store)
        self.assertTrue(Path(res2["path"]).is_dir())
        with self.assertRaises(DocumentError):
            extras.browse(self.store, str(self.root / "no-such-dir"))

    # ── HTTP 路由 ──
    def test_http_routes(self):
        with tempfile.TemporaryDirectory() as td:
            httpd = server.build_server(ROOT, "127.0.0.1", 0, str(Path(td) / "data"))
            try:
                app = httpd.app
                st, p, _ = app.api("GET", "/api/settings", {}, None, {})
                self.assertEqual(st, 200)
                self.assertIn("theme", p["settings"])
                st, p, _ = app.api("POST", "/api/settings", {}, {"theme": "sepia"}, {})
                self.assertEqual(p["settings"]["theme"], "sepia")
                st, p, _ = app.api("GET", "/api/print/templates", {}, None, {})
                self.assertEqual(len(p["templates"]), 6)
                st, p, _ = app.api("GET", "/api/actions", {}, None, {})
                self.assertEqual(len(p["actions"]), 6)
                st, p, _ = app.api("POST", "/api/index/build", {}, {"doc_ids": []}, {})
                self.assertEqual(st, 200)
                st, p, _ = app.api("POST", "/api/index/search", {}, {"query": "merge"}, {})
                self.assertEqual(st, 200)
                st, p, _ = app.api("POST", "/api/print/batch", {}, {"items": [{"path": str(SAMPLE)}], "options": {"dry_run": True}}, {})
                self.assertEqual(st, 200)
                self.assertTrue(p["ok"])
                app_doc = app.store.open_external(SAMPLE)
                app_doc_id = app_doc["id"]
                st, p, _ = app.api("GET", f"/api/docs/{app_doc_id}/annotations", {}, None, {})
                self.assertEqual(st, 200)
                st, p, _ = app.api("GET", f"/api/docs/{app_doc_id}/attachments", {}, None, {})
                self.assertEqual(st, 200)
                st, p, _ = app.api("POST", f"/api/docs/{app_doc_id}/bookmarks/add", {}, {"title": "首页", "page": 1}, {})
                self.assertEqual(st, 200)
                st, p, _ = app.api("GET", "/api/browse", {"path": [str(ROOT)]}, None, {})
                self.assertEqual(st, 200)
            finally:
                httpd.server_close()


if __name__ == "__main__":
    unittest.main()
