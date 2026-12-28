"""多引擎无损压缩、验真回退与多版本另存的回归测试。"""
from __future__ import annotations

from hashlib import sha256
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

import pymupdf as fitz

from backend import compressors, toolkit
from backend.core import DocumentStore, file_hash


ROOT = Path(__file__).resolve().parents[1]
FIXTURES = ROOT / "samples"
if not (FIXTURES / "sample.pdf").is_file():
    FIXTURES = ROOT.parent / "samples"
SAMPLE = FIXTURES / "sample.pdf"


class CompressorTests(unittest.TestCase):
    def test_engines_status_reports_real_versions(self):
        st = compressors.engine_status()
        self.assertTrue(st["available"]["pymupdf"])
        self.assertTrue(st["available"]["qpdf"])
        self.assertTrue(st["available"]["zopfli"])
        self.assertTrue(st["versions"]["libqpdf"].startswith("12."))
        self.assertEqual([m["id"] for m in st["modes"]], ["fast", "balanced", "extreme"])
        self.assertTrue(all(m["lossless"] for m in st["modes"]))

    def test_fast_balanced_extreme_are_real_and_extreme_is_smallest(self):
        with tempfile.TemporaryDirectory() as td:
            root = Path(td)
            before = SAMPLE.stat().st_size
            results = {}
            for mode in ("fast", "balanced", "extreme"):
                out = root / f"{mode}.pdf"
                r = compressors.optimize_pdf(SAMPLE, out, mode=mode)
                results[mode] = r
                self.assertTrue(r["applied"], mode)
                self.assertTrue(r["verified"], mode)
                self.assertTrue(r["lossless"], mode)
                self.assertLess(out.stat().st_size, before)
                self.assertEqual(out.stat().st_size, r["after_bytes"])
                self.assertIn("pixel_identical", r["verification"])
            self.assertEqual(results["fast"]["winner"], "pymupdf")
            self.assertIn("qpdf", results["balanced"]["winner"])
            self.assertEqual(results["extreme"]["winner"], "zopfli-flate")
            self.assertLess(results["extreme"]["after_bytes"], results["balanced"]["after_bytes"])
            self.assertLess(results["balanced"]["after_bytes"], results["fast"]["after_bytes"])
            self.assertGreater(results["extreme"]["zopfli"]["rewritten_streams"], 0)
            self.assertEqual(results["extreme"]["verification"]["primary_dpi"], 96)
            self.assertEqual(results["extreme"]["verification"]["confirm_dpi"], 144)
            # Result is an ordinary, clean PDF that opens again without repair.
            with fitz.open(root / "extreme.pdf") as doc:
                self.assertEqual(doc.page_count, 4)
                self.assertFalse(doc.is_repaired)
                self.assertIn("合成测试样张", doc[0].get_text())

    def test_verification_rejects_visually_altered_candidate(self):
        with tempfile.TemporaryDirectory() as td:
            out = Path(td) / "should-not-exist.pdf"

            def lossy(src, dst):
                doc = fitz.open(str(src))
                # Same page count/text, but a big red block changes rendered pixels.
                doc[0].draw_rect(fitz.Rect(60, 60, 360, 180), color=(1, 0, 0), fill=(1, 0, 0), overlay=True)
                doc.save(str(dst), garbage=4, deflate=True, clean=True)
                doc.close()

            with patch.object(compressors, "_write_mupdf", side_effect=lossy):
                r = compressors.optimize_pdf(SAMPLE, out, mode="fast")
            self.assertFalse(r["applied"])
            self.assertFalse(out.exists())
            self.assertFalse(r["pipeline"][0]["accepted"])
            self.assertFalse(r["pipeline"][0]["verified"])
            self.assertIn("渲染像素不一致", r["pipeline"][0]["reason"])
            self.assertEqual(r["saved_bytes"], 0)
            self.assertIn("保留", r["message"])

    def test_unknown_mode_is_rejected(self):
        with tempfile.TemporaryDirectory() as td:
            with self.assertRaises(compressors.CompressionError):
                compressors.optimize_pdf(SAMPLE, Path(td) / "x.pdf", mode="magic")


class VersionAndSaveAsTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name)
        self.store = DocumentStore(self.root / "data")
        self.info = self.store.open_external(SAMPLE)
        self.did = self.info["id"]
        self.original_hash = sha256(SAMPLE.read_bytes()).hexdigest()
        self.v1_hash = self.info["versions"][0]["sha256"]

    def tearDown(self):
        self.tmp.cleanup()

    def test_force_new_creates_multiple_independent_versions_even_when_identical(self):
        self.assertEqual(len(self.store.info(self.did)["versions"]), 1)
        # Normal save is idempotent: no accidental duplicate when content is unchanged.
        same = self.store.save_version(self.did, "不变内容")
        self.assertTrue(same["unchanged"])
        self.assertEqual(len(self.store.info(self.did)["versions"]), 1)
        # Explicit milestone snapshot can capture the same bytes as a new independent version.
        v2 = self.store.save_version(self.did, "评审基线留档", force_new=True)
        self.assertEqual(v2["number"], 2)
        self.assertFalse(v2["unchanged"])
        self.assertEqual(v2["sha256"], self.v1_hash)
        self.assertEqual(len(self.store.info(self.did)["versions"]), 2)
        self.assertTrue(Path(v2["full_path"]).is_file())
        v1_snapshot = Path(v2["full_path"]).with_name("v0001.pdf")
        self.assertNotEqual(Path(v2["full_path"]), v1_snapshot)
        self.assertEqual(file_hash(v1_snapshot), file_hash(Path(v2["full_path"])))
        self.assertEqual(sha256(SAMPLE.read_bytes()).hexdigest(), self.original_hash)

    def test_lossless_extreme_save_as_creates_new_version_and_external_pdf(self):
        target = self.root / "exports" / "sample_lossless_extreme_final.pdf"
        before_working_hash = file_hash(self.store.working(self.did))
        res = toolkit.compress_pdf(self.store, self.did, mode="extreme", save_version=True,
                                   label="无损极限压缩另存", target=str(target))
        self.assertTrue(res["applied"])
        self.assertTrue(res["verified"])
        self.assertEqual(res["mode"], "extreme")
        self.assertEqual(res["winner"], "zopfli-flate")
        self.assertEqual(res["verification"]["primary_dpi"], 96)
        self.assertEqual(res["verification"]["confirm_dpi"], 144)
        self.assertEqual(res["document"]["current_version"], 2)
        self.assertFalse(res["document"]["dirty"])
        self.assertEqual(res["saved_version"]["number"], 2)
        self.assertEqual(res["exported"], str(target.resolve()))
        self.assertTrue(target.is_file())
        self.assertEqual(target.stat().st_size, res["after_bytes"])
        self.assertLess(res["after_bytes"], res["before_bytes"])
        # v001 stays the untouched uploaded original; new version and exported file are the compressed result.
        versions = self.store.info(self.did)["versions"]
        self.assertEqual(len(versions), 2)
        v1_path = Path(versions[0]["full_path"])
        self.assertEqual(file_hash(v1_path), before_working_hash)
        self.assertEqual(v1_path.stat().st_size, self.info["versions"][0]["bytes"])
        self.assertEqual(versions[1]["sha256"], file_hash(target))
        self.assertEqual(versions[1]["bytes"], target.stat().st_size)
        self.assertEqual(file_hash(self.store.working(self.did)), file_hash(target))
        self.assertEqual(sha256(SAMPLE.read_bytes()).hexdigest(), self.original_hash)
        # Restore v001 -> original bytes back in working copy; save as a new v003 branch.
        restored = self.store.restore_version(self.did, 1)
        self.assertTrue(restored["dirty"])
        self.assertEqual(file_hash(self.store.working(self.did)), before_working_hash)
        branched = self.store.save_version(self.did, "从原件分支", force_new=True)
        self.assertEqual(branched["number"], 3)
        self.assertEqual(branched["sha256"], before_working_hash)
        self.assertEqual(len(self.store.info(self.did)["versions"]), 3)

    def test_auto_export_and_no_gain_still_honors_explicit_snapshot(self):
        first = toolkit.compress_pdf(self.store, self.did, mode="balanced", save_version=True,
                                     label="无损深度", export_copy=True, target=None)
        self.assertTrue(first["applied"])
        self.assertEqual(first["saved_version"]["number"], 2)
        self.assertTrue(first["exported"])
        auto = Path(first["exported"])
        self.assertTrue(auto.is_file())
        # macOS /var -> /private/var and Windows runner 8.3 temp paths are
        # aliases; compare canonical paths rather than spelling.
        self.assertEqual(auto.parent.resolve(), self.store.exports_dir.resolve())
        self.assertIn("无损深度", auto.name)
        # Running a cheaper mode on an already deeply-optimized file finds no smaller candidate.
        second = toolkit.compress_pdf(self.store, self.did, mode="fast", save_version=True,
                                      label="里程碑原样留档", export_copy=True, target=None)
        self.assertFalse(second["applied"])
        self.assertTrue(second["verified"])
        self.assertEqual(second["saved_version"]["number"], 3)
        self.assertEqual(second["saved_version"]["bytes"], first["after_bytes"])
        self.assertTrue(second["exported"] and Path(second["exported"]).is_file())
        self.assertIn("已保存为 v003", second["message"])
        self.assertEqual(len(self.store.info(self.did)["versions"]), 3)

    def test_legacy_in_place_only_mode_remains_available(self):
        res = toolkit.compress_pdf(self.store, self.did)
        self.assertTrue(res["applied"])
        self.assertEqual(res["mode"], "fast")
        self.assertIsNone(res["saved_version"])
        self.assertTrue(res["document"]["dirty"])
        self.assertEqual(len(self.store.info(self.did)["versions"]), 1)
        undo_before = res["undone_steps"]
        self.assertGreaterEqual(undo_before, 1)


if __name__ == "__main__":
    unittest.main()
