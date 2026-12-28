"""墨衡 PDF 6.0 · 工具发现、六档压缩、Tesseract OCR、PDF/A 与批处理回归。"""
from __future__ import annotations

from pathlib import Path
import io
import shutil
import tempfile
import unittest

import pymupdf as fitz
from PIL import Image, ImageDraw, ImageFont

from backend import adapters, batch, compressors, layout, ocr, server, tooldiscovery
from backend.core import DocumentStore

ROOT = Path(__file__).resolve().parents[1]
SAMPLE = ROOT / "samples" / "sample.pdf"
GS = tooldiscovery.ghostscript()
TESS = tooldiscovery.tesseract()


def _font(size: int):
    for name in ("arial.ttf", "DejaVuSans.ttf", "segoeui.ttf"):
        try:
            return ImageFont.truetype(name, size)
        except OSError:
            continue
    return ImageFont.load_default()


def make_image_pdf(path: Path, pages: int = 3, noise: bool = True) -> Path:
    doc = fitz.open()
    for i in range(pages):
        if noise:
            img = Image.effect_noise((1200, 1600), 42).convert("RGB")
        else:
            img = Image.new("RGB", (1400, 560), "white")
        draw = ImageDraw.Draw(img)
        if noise:
            draw.rectangle((40, 40, 1160, 1550), outline=(40, 90, 130), width=8)
            draw.text((90, 120), f"MohPDF scan {i + 1}", fill=(20, 20, 20), font=_font(72))
            draw.text((90, 230), "Compression fixture 2026", fill=(30, 30, 30), font=_font(46))
        else:
            draw.text((60, 170), "MOHENG PDF 2026", fill=(0, 0, 0), font=_font(118))
        buf = io.BytesIO()
        img.save(buf, format="JPEG" if noise else "PNG", quality=96)
        page = doc.new_page(width=595, height=842 if noise else 238)
        page.insert_image(page.rect, stream=buf.getvalue())
        page.insert_text((42, 36 if noise else 30), f"MohPDF Compression Sample Page {i + 1}", fontsize=14)
    path.parent.mkdir(parents=True, exist_ok=True)
    doc.save(str(path))
    doc.close()
    return path


class ToolsAndProfilesTests(unittest.TestCase):
    def test_discovery_schema_and_no_hardcoded_desktop_path(self):
        st = tooldiscovery.status()
        self.assertTrue(st["ok"])
        self.assertTrue({"ghostscript", "tesseract", "libreoffice", "libredwg"} <= set(st["tools"]))
        self.assertNotIn("Desktop", (ROOT / "backend" / "layout.py").read_text(encoding="utf-8"))
        es = compressors.engine_status()
        self.assertEqual([p["id"] for p in es["profiles"]], ["lossless", "clarity", "balanced", "high", "extreme", "target"])
        self.assertIn("ghostscript", es)

    @unittest.skipUnless(GS.get("available"), "本机未配置 Ghostscript，跳过有损压缩集成")
    def test_lossy_profiles_and_target(self):
        with tempfile.TemporaryDirectory(prefix="moh60-compress-") as td:
            root = Path(td)
            src = make_image_pdf(root / "scan.pdf", pages=3, noise=True)
            before = src.stat().st_size
            r = compressors.optimize_pdf(src, root / "high.pdf", profile="high")
            self.assertTrue(r["applied"], r.get("message"))
            self.assertFalse(r["lossless"])
            self.assertTrue(r["verified"])
            self.assertLess((root / "high.pdf").stat().st_size, before)
            with fitz.open(root / "high.pdf") as d:
                self.assertEqual(d.page_count, 3)
                self.assertIn("Compression Sample", d[0].get_text())
            r2 = compressors.optimize_pdf(src, root / "target.pdf", profile="target", target_percent=60)
            self.assertTrue(r2["applied"], r2.get("message"))
            self.assertLessEqual(r2["after_bytes"], r2["target_bytes"])
            self.assertTrue(r2["target_reached"])
            r3 = compressors.optimize_pdf(src, root / "clarity.pdf", profile="clarity")
            self.assertIn("applied", r3)
            self.assertIn("pipeline", r3)

    def test_lossless_profile_delegates_to_verified_engine(self):
        with tempfile.TemporaryDirectory(prefix="moh60-lossless-") as td:
            out = Path(td) / "lossless.pdf"
            r = compressors.optimize_pdf(SAMPLE, out, profile="lossless")
            self.assertTrue(r["lossless"])
            self.assertTrue(r["verified"])
            if r["applied"]:
                self.assertEqual(out.stat().st_size, r["after_bytes"])

    @unittest.skipUnless(GS.get("available"), "本机未配置 Ghostscript，跳过 PDF/A 集成")
    def test_pdfa_file_conversion(self):
        with tempfile.TemporaryDirectory(prefix="moh60-pdfa-") as td:
            out = Path(td) / "archive.pdf"
            r = layout.convert_file_version(SAMPLE, out, "pdfa-2b")
            self.assertTrue(r["ok"])
            self.assertTrue(out.is_file())
            with fitz.open(out) as d:
                self.assertEqual(d.page_count, 4)
            import pikepdf
            with pikepdf.open(out) as pdf:
                self.assertIn("/OutputIntents", pdf.Root)


class OcrTests(unittest.TestCase):
    @unittest.skipUnless(TESS.get("available"), "本机未配置 Tesseract，跳过 OCR 集成")
    def test_tesseract_searchable_layer(self):
        with tempfile.TemporaryDirectory(prefix="moh60-ocr-") as td:
            root = Path(td)
            src = make_image_pdf(root / "words.pdf", pages=1, noise=False)
            out = root / "words-ocr.pdf"
            r = ocr.tesseract_pdf(src, out, lang="eng", dpi=300)
            self.assertTrue(out.is_file())
            self.assertGreaterEqual(r["ocr_lines"], 1)
            with fitz.open(out) as d:
                text = d[0].get_text().upper()
                self.assertIn("MOHENG", text)
                self.assertIn("2026", text)
                self.assertEqual(len(d[0].get_images()), 1)
            res = adapters.ocr_pdf_file(src, root / "via-adapter.pdf", engine="tesseract", lang="eng")
            self.assertIn("Tesseract", res["engine"])


class BatchTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(prefix="moh60-batch-")
        self.root = Path(self.tmp.name)
        self.store = DocumentStore(self.root / "data")
        self.a = self.root / "a.pdf"
        self.b = self.root / "b.pdf"
        shutil.copyfile(SAMPLE, self.a)
        shutil.copyfile(SAMPLE, self.b)

    def tearDown(self):
        self.tmp.cleanup()

    def test_batch_version_continues_after_failure(self):
        out_dir = self.root / "out"
        missing = self.root / "missing.pdf"
        r = batch.run_batch(self.store, {"action": "pdf-version", "inputs": [str(self.a), str(missing), str(self.b)],
                                         "out_dir": str(out_dir), "options": {"version": "1.4", "compress": True}})
        self.assertEqual(r["total"], 3)
        self.assertEqual(r["succeeded"], 2)
        self.assertEqual(r["failed"], 1)
        self.assertTrue(all(x["ok"] and Path(x["output"]).is_file() for x in r["results"] if x["ok"]))
        self.assertTrue(Path(r["report_path"]).is_file())
        jobs = batch.list_jobs(self.store)
        self.assertEqual(jobs["jobs"][0]["job_id"], r["job_id"])

    def test_batch_http_routes(self):
        httpd = server.build_server(ROOT, "127.0.0.1", 0, str(self.root / "srv"))
        try:
            app = httpd.app
            st, opts, _ = app.api("GET", "/api/batch/options", {}, None, {})
            self.assertEqual(st, 200)
            self.assertEqual(len(opts["profiles"]), 6)
            st, res, _ = app.api("POST", "/api/batch/run", {}, {"action": "pdf-version", "inputs": [str(self.a)],
                                                                "out_dir": str(self.root / "http-out"), "options": {"version": "1.7"}}, {})
            self.assertEqual(st, 200)
            self.assertEqual(res["succeeded"], 1)
            st, jobs, _ = app.api("GET", "/api/batch/jobs", {}, None, {})
            self.assertEqual(st, 200)
            self.assertGreaterEqual(len(jobs["jobs"]), 1)
        finally:
            httpd.server_close()


if __name__ == "__main__":
    unittest.main()
