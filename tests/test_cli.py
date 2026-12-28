"""Black-box contract tests for the CLI and shared document transaction model."""
from __future__ import annotations

import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

import pymupdf as fitz
from backend import __version__


ROOT = Path(__file__).resolve().parents[1]
FIXTURES = ROOT / "samples"
if not (FIXTURES / "sample.pdf").is_file():
    # 兼容原 Windows 便携包中的 app/tests + sibling samples 布局。
    FIXTURES = ROOT.parent / "samples"


class CliTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(prefix="mohpdf-cli-")
        self.data = Path(self.tmp.name) / "data"
        self.out = Path(self.tmp.name) / "out"
        self.out.mkdir()
        self.env = os.environ.copy()
        self.env["PYTHONUTF8"] = "1"
        self.env["PYTHONPATH"] = str(ROOT) + os.pathsep + self.env.get("PYTHONPATH", "")

    def tearDown(self):
        self.tmp.cleanup()

    def cli(self, *args, ok=True, code=0):
        proc = subprocess.run([sys.executable, "-m", "backend.cli", "--data-dir", str(self.data), *map(str, args)],
                              cwd=str(ROOT), env=self.env, capture_output=True, timeout=180)
        text = proc.stdout.decode("utf-8", "replace")
        if ok:
            self.assertEqual(proc.returncode, code, msg=proc.stderr.decode("utf-8", "replace") + "\n" + text[-1500:])
            return json.loads(text)
        return proc.returncode, json.loads(text)

    def test_shared_document_workflow(self):
        health = self.cli("health")
        self.assertTrue(health["ok"])
        self.assertEqual(health["version"], __version__)
        self.assertTrue(Path(health["engine"]).is_file())

        sample = FIXTURES / "sample.pdf"
        old_hash = hashlib.sha256(sample.read_bytes()).hexdigest()
        opened = self.cli("open", sample)
        doc = opened["document"]
        doc_id = doc["id"]
        self.assertEqual(doc["page_count"], 4)
        self.assertEqual(len(self.cli("docs")["docs"]), 1)

        # Geometry, text, render, local text overlay, rotation and multi-version saves.
        layout = self.cli("layout", doc_id, "--page", "1")
        self.assertGreater(len(layout.get("spans", [])), 3)
        self.assertIn("合成测试样张", self.cli("text", doc_id, "--pages", "1")["pages"][0]["text"])
        rendered = self.out / "p1.png"
        self.cli("render", doc_id, "--page", "1", "--out", rendered, "--dpi", "96")
        self.assertTrue(rendered.read_bytes().startswith(b"\x89PNG"))
        before = self.cli("info", doc_id)
        self.assertFalse(before["dirty"])
        self.cli("add-text", doc_id, "--page", "1", "--x", "32", "--y", "24", "--size", "20", "--text", "CLI批注")
        mid = self.cli("info", doc_id)
        self.assertTrue(mid["dirty"])
        self.assertIn("叠加文字", mid["last_action"])
        self.cli("rotate", doc_id, "--pages", "2", "--angle", "90")
        exported_v2 = self.out / "v2.pdf"
        saved = self.cli("save", doc_id, "--label", "CLI验收版本", "--out", exported_v2)
        self.assertTrue(saved["saved"]["exported"])
        self.assertEqual(len(saved["document"]["versions"]), 2)
        self.assertFalse(saved["document"]["dirty"])
        self.assertTrue(exported_v2.exists())
        with fitz.open(exported_v2) as p:
            self.assertIn("CLI批注", p[0].get_text())
            self.assertEqual(p[1].rotation, 90)
        versions = self.cli("versions", doc_id)["versions"]
        self.assertEqual([v["number"] for v in versions], [1, 2])
        self.assertEqual(versions[1]["label"], "CLI验收版本")

        # Render/export read the edited working copy, never the original bytes.
        exported_txt = self.out / "from-edit.txt"
        self.assertTrue(self.cli("export", doc_id, "txt", "--pages", "1", "--folder", self.out)["ok"])
        # Export names are derived from the document title, so also prove the
        # annotation is present through a second version save in a fixed path.
        exported_v3 = self.out / "v3.pdf"
        self.cli("add-text", doc_id, "--page", "3", "--x", "20", "--y", "30", "--text", "第二个批注")
        self.cli("save", doc_id, "--label", "再次编辑", "--out", exported_v3)
        with fitz.open(exported_v3) as p:
            self.assertIn("第二个批注", p[2].get_text())

        # Restore is non-destructive: original version can be loaded back, then undo.
        restored = self.cli("restore", doc_id, "1")["document"]
        self.assertTrue(restored["dirty"])
        self.assertIn("恢复自版本 1", restored["last_action"])
        with fitz.open(restored["working"]) as p:
            self.assertNotIn("CLI批注", p[0].get_text())
            self.assertEqual(p[1].rotation, 0)
        self.cli("undo", doc_id)
        after_undo = self.cli("info", doc_id)
        self.assertEqual(after_undo["current_version"], 3)
        self.assertFalse(after_undo["dirty"])
        with fitz.open(after_undo["working"]) as p:
            self.assertIn("CLI批注", p[0].get_text())
            self.assertEqual(p[1].rotation, 90)

        # Extraction and assembly through the same persisted sessions.
        extracted = self.cli("extract", doc_id, "--pages", "1,3", "--folder", self.out)
        self.assertEqual(extracted["pages"], 2)
        self.assertTrue(Path(extracted["output"]).exists())
        another = self.cli("new", "附件", "--size", "A4")["document"]
        self.assertEqual(another["page_count"], 1)
        self.cli("add-text", another["id"], "--page", "1", "--y", "30", "--text", "附件里的一页")
        merged_file = self.out / "merged.pdf"
        merged = self.cli("merge", "--title", "CLI合并册", "--output", merged_file,
                          f"{doc_id}:4", f"{another['id']}:1", f"{doc_id}:3")
        self.assertEqual(merged["document"]["page_count"], 3)
        self.assertTrue(merged_file.exists())
        with fitz.open(merged_file) as p:
            self.assertIn("4/4", p[0].get_text())
            self.assertIn("附件里的一页", p[1].get_text())
            self.assertIn("3/4", p[2].get_text())
        arranged = self.cli("reorder", doc_id, "--order", "4,2,1,3")["document"]
        self.assertEqual(arranged["page_count"], 4)
        self.assertEqual(arranged["pages"][0]["width"], 595)
        self.assertEqual(arranged["pages"][0]["rotation"], 0)

        # Print preparation repeats pages/copies; test never sends a physical job.
        print_run = self.cli("print", doc_id, "--pages", "1-2", "--copies", "2", "--dry-run")
        self.assertFalse(print_run["dispatched"])
        self.assertEqual(print_run["page_count"], 4)
        with fitz.open(print_run["prepared"]) as p:
            self.assertEqual(len(p), 4)
            self.assertEqual(p[2].get_text(), p[0].get_text())

        # Old-copy annotation from CLI: A=original reopen, B=current edited version.
        old = self.cli("open", sample)["document"]
        annotated = self.out / "diff-old.pdf"
        diff = self.cli("compare", old["id"], doc_id, "--out", annotated)
        self.assertGreaterEqual(diff["summary"]["total"], 2)
        self.assertGreaterEqual(diff["summary"]["added"], 1)
        self.assertGreaterEqual(diff["summary"]["layout"], 1)
        self.assertTrue(annotated.exists())
        with fitz.open(annotated) as p:
            self.assertEqual(len(p), 5)
            self.assertIn("墨衡 PDF", p[0].get_text())
            self.assertIn("文件对比报告", p[-1].get_text())
        self.assertEqual(hashlib.sha256(old["working"] and Path(old["working"]).read_bytes()).hexdigest(), old_hash)
        # No command has changed the fixture on disk.
        self.assertEqual(hashlib.sha256(sample.read_bytes()).hexdigest(), old_hash)

        # Errors are structured, non-zero and UI-safe.
        rc, bad = self.cli("open", self.out / "missing.pdf", ok=False)
        self.assertEqual(rc, 2)
        self.assertFalse(bad["ok"])
        self.assertTrue(bad["error"])
        rc, bad = self.cli("render", doc_id, "--page", "999", "--out", self.out / "x.png", ok=False)
        self.assertEqual(rc, 2)
        self.assertFalse(bad["ok"])


if __name__ == "__main__":
    unittest.main(verbosity=2)
