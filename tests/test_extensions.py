from __future__ import annotations

import json
import tempfile
import threading
import time
import unittest
import zipfile
from pathlib import Path

import pymupdf as fitz

from backend.core import DocumentStore
from backend.ebooks import EbookError, EbookLibrary
from backend.scheduler import AdaptiveScheduler, ByteLRU
from backend.state import ReadingMemory
from backend import toolkit


class FakeMonitor:
    def __init__(self, cpu=10, used=30, avail=8000, total=16000):
        self.values = dict(cpu_percent=cpu, cpu_count=8, used_percent=used, available_mb=avail, total_mb=total)

    def sample(self):
        return dict(self.values)


class FakeGpu:
    def __init__(self, util=None):
        self.util = util

    def sample(self, fresh=False):
        return {"available": self.util is not None, "status": "ok" if self.util is not None else "counter-unavailable", "utilization": self.util}


class StateTests(unittest.TestCase):
    def test_memory_roundtrip_and_corrupt_file(self):
        with tempfile.TemporaryDirectory() as td:
            p = Path(td) / "state.json"
            m = ReadingMemory(p)
            self.assertIsNone(m.get("pdf:abc"))
            st = m.put("pdf:abc", {"page": 7, "zoom": 1.3, "fit": False})
            self.assertEqual(st["page"], 7)
            self.assertIn("_updated_at", st)
            self.assertEqual(ReadingMemory(p).get("pdf:abc")["zoom"], 1.3)
            with self.assertRaises(ValueError):
                m.put("../bad", {})
            self.assertTrue(m.delete("pdf:abc"))
            self.assertIsNone(m.get("pdf:abc"))
            p.write_text("{broken", encoding="utf-8")
            self.assertIsNone(ReadingMemory(p).get("pdf:abc"))

    def test_lru_evicts_least_recently_used(self):
        c = ByteLRU(10)
        c.put("a", b"1234", 4)
        c.put("b", b"5678", 4)
        self.assertEqual(c.get("a"), b"1234")
        c.put("c", b"0", 3)  # b is least recently used, evict b
        self.assertIsNone(c.get("b"))
        self.assertEqual(c.get("a"), b"1234")
        self.assertGreater(c.stats()["hits"], 0)
        c.configure(8)
        self.assertLessEqual(c.stats()["bytes"], 8)
        c.clear()
        self.assertEqual(c.stats()["entries"], 0)

    def test_scheduler_modes_load_and_slots(self):
        mon, gpu = FakeMonitor(), FakeGpu(None)
        s = AdaptiveScheduler(monitor=mon, gpu=gpu)
        s.set_mode("performance")
        self.assertEqual(s.plan()["worker_limit"], 4)
        s.set_mode("eco")
        self.assertEqual(s.plan()["worker_limit"], 1)
        self.assertLess(s.plan()["render_scale"], 1)
        self.assertFalse(s.plan()["prefetch_pages"])
        s.set_mode("auto")
        s._last_plan = 0
        mon.values.update(cpu_percent=95)
        self.assertEqual(s.plan(fresh=True)["worker_limit"], 1)
        mon.values.update(cpu_percent=10, used_percent=93, available_mb=500)
        p = s.plan(fresh=True)
        self.assertEqual(p["worker_limit"], 1)
        self.assertEqual(p["effective_mode"], "conservative")
        with self.assertRaises(ValueError):
            s.set_mode("nonsense")
        active, peak = 0, 0
        lock = threading.Lock()
        def job():
            nonlocal active, peak
            with s.slot(priority=0):
                with lock:
                    active += 1
                    peak = max(peak, active)
                time.sleep(0.03)
                with lock:
                    active -= 1
        threads = [threading.Thread(target=job) for _ in range(6)]
        for t in threads: t.start()
        for t in threads: t.join()
        self.assertEqual(peak, 1)


class EbookTests(unittest.TestCase):
    def _epub(self, td: Path) -> Path:
        from PIL import Image
        p = td / "sample.epub"
        with zipfile.ZipFile(p, "w") as z:
            z.writestr("mimetype", "application/epub+zip")
            z.writestr("META-INF/container.xml", '<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>')
            z.writestr("OEBPS/content.opf", '''<?xml version="1.0"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>合成之书</dc:title><dc:creator>墨衡测试</dc:creator><meta name="cover" content="cov"/></metadata><manifest><item id="b1" href="text/ch1.xhtml" media-type="application/xhtml+xml"/><item id="b2" href="text/ch2.xhtml" media-type="application/xhtml+xml"/><item id="im" href="img/pic.jpg" media-type="image/jpeg"/><item id="cov" href="img/cover.png" media-type="image/png"/></manifest><spine><itemref idref="b1"/><itemref idref="b2"/></spine></package>''')
            z.writestr("OEBPS/text/ch1.xhtml", '''<html xmlns="http://www.w3.org/1999/xhtml"><head><title>一章</title></head><body><script>globalThis.PWN=1</script><h1>第一章 初见</h1><p style="color:#333" onclick="evil()">这是第一段，有<strong>重点</strong>。</p><img src="../img/pic.jpg" onerror="evil()"/><img src="https://example.com/external.png"/><a href="javascript:evil()">bad</a></body></html>''')
            z.writestr("OEBPS/text/ch2.xhtml", '''<html xmlns="http://www.w3.org/1999/xhtml"><body><h1>第二章 再会</h1><p>这是第二段。</p></body></html>''')
            import io
            b = io.BytesIO(); Image.new("RGB", (40, 30), (30, 80, 140)).save(b, format="JPEG"); z.writestr("OEBPS/img/pic.jpg", b.getvalue())
            b = io.BytesIO(); Image.new("RGB", (24, 36), (200, 80, 40)).save(b, format="PNG"); z.writestr("OEBPS/img/cover.png", b.getvalue())
        return p

    def test_epub_sanitized_resources_and_delete(self):
        with tempfile.TemporaryDirectory() as td:
            root = Path(td)
            src = self._epub(root)
            lib = EbookLibrary(root / "lib")
            book = lib.import_path(str(src))
            self.assertEqual(book["title"], "合成之书")
            self.assertEqual(book["author"], "墨衡测试")
            self.assertEqual(len(book["chapters"]), 2)
            self.assertTrue(book["cover"])
            self.assertEqual(lib.list_books()[0]["id"], book["id"])
            c0 = lib.chapter(book["id"], 0)
            self.assertIn("第一章", c0["title"])
            html = c0["html"]
            self.assertNotIn("<script", html.lower())
            self.assertNotIn("onerror", html.lower())
            self.assertNotIn("onclick", html.lower())
            self.assertNotIn("javascript:", html.lower())
            self.assertIn(f"/api/ebooks/{book['id']}/assets/", html)
            self.assertNotIn("https://example.com", html)
            self.assertIn("第一段", c0["text"])
            # resource round-trip
            import re
            names = re.findall(r"/api/ebooks/[^/]+/assets/([A-Za-z0-9_.-]+)", html)
            self.assertTrue(names)
            data, ct = lib.asset(book["id"], names[0])
            self.assertTrue(ct.startswith("image/"))
            self.assertGreater(len(data), 30)
            cover, ct = lib.cover(book["id"])
            self.assertTrue(ct.startswith("image/"))
            self.assertTrue(lib.delete(book["id"]))
            with self.assertRaises(EbookError):
                lib.get(book["id"])

    def test_txt_markdown_fb2(self):
        with tempfile.TemporaryDirectory() as td:
            root = Path(td); lib = EbookLibrary(root / "lib")
            txt = root / "book.txt"
            txt.write_text("书名\n第一章 开始\n正文甲。\n第二章 继续\n正文乙。\n", encoding="utf-8-sig")
            b = lib.import_path(str(txt))
            self.assertEqual(len(b["chapters"]), 3)  # 卷首 + two chapters, no content dropped
            self.assertIn("正文乙", lib.chapter(b["id"], 2)["text"])
            md = root / "note.md"
            md.write_text("# 标题一\n前言段落。\n\n## 小节甲\n小节内容。\n\n## 小节乙\n更多内容。\n", encoding="utf-8")
            b = lib.import_path(str(md))
            self.assertEqual([c["title"] for c in b["chapters"]], ["标题一", "小节甲", "小节乙"])
            self.assertIn("小节内容", lib.chapter(b["id"], 1)["text"])
            self.assertIn("更多内容", lib.chapter(b["id"], 2)["text"])
            fb2 = root / "book.fb2"
            fb2.write_text('<?xml version="1.0" encoding="utf-8"?><FictionBook xmlns="http://www.gribuser.ru/xml/fictionbook/2.0"><description><title-info><book-title>FB书名</book-title><author><first-name>甲</first-name><last-name>乙</last-name></author></title-info></description><body><title><p>开篇</p></title><section><title><p>第一回</p></title><p>正文内容。</p></section><section><title><p>第二回</p></title><p>另一段。</p></section></body></FictionBook>', encoding="utf-8")
            b = lib.import_path(str(fb2))
            self.assertEqual(b["format"], "FictionBook 2")
            self.assertGreaterEqual(len(b["chapters"]), 2)
            self.assertTrue(any("另一段" in lib.chapter(b["id"], i)["text"] for i in range(len(b["chapters"]))))
            bad = root / "bad.epub"; bad.write_text("not zip", encoding="utf-8")
            with self.assertRaises(EbookError): lib.import_path(str(bad))


class PdfToolkitTests(unittest.TestCase):
    def test_search_metadata_numbers_compress_undo(self):
        with tempfile.TemporaryDirectory() as td:
            store = DocumentStore(td)
            info = store.create_blank("工具测试", "A4")
            did = info["id"]
            def fill(doc):
                for i in range(3):
                    doc[i if i < doc.page_count else 0]  # pages created below
            with store.opened(did, write=True) as d:
                for i in range(2): d.new_page(width=595, height=842)
                d[0].insert_text((72, 100), "alpha needle beta", fontsize=14)
                d[1].insert_text((72, 100), "Needle twice needle", fontsize=14)
                d.saveIncr()
            # create_blank gives one page; total now three
            r = toolkit.search_pdf(store, did, "needle")
            self.assertGreaterEqual(r["total"], 3)
            self.assertEqual([p["page"] for p in r["pages"]], [0, 1])
            m = toolkit.update_metadata(store, did, {"title": "新标题", "author": "甲"})
            self.assertEqual(m["metadata"]["title"], "新标题")
            self.assertEqual(m["metadata"]["author"], "甲")
            before = store.working(did).stat().st_size
            opts = {"start": 2, "format": "{n} / {total}", "position": "bottom-center", "skip_first": 1}
            r = toolkit.add_page_numbers(store, did, opts)
            self.assertEqual(r["numbered"], 2)
            p = store.working(did)
            with fitz.open(p) as doc:
                self.assertIn("2 / 3", doc[1].get_text())
                self.assertIn("3 / 3", doc[2].get_text())
            compressed = toolkit.compress_pdf(store, did)
            self.assertEqual(compressed["document"]["page_count"], 3)
            self.assertIn("title", compressed["document"])
            snap = store.meta(did)
            self.assertEqual(len(snap.get("undo", [])), 3)
            self.assertGreater(snap["undo_count"] if "undo_count" in snap else len(snap["undo"]), 0)
            toolkit.inspect_pdf(store, did)


if __name__ == "__main__":
    unittest.main()
