"""Regression tests for version comparison and old-copy annotation markings."""
from __future__ import annotations

import os
from pathlib import Path
import unittest

import pymupdf as fitz

from backend.compare import _append_report, _draw_markers, diff_documents


def _make(pages):
    doc = fitz.open()
    for lines in pages:
        page = doc.new_page(width=595, height=842)
        for x, y, text, size in lines:
            page.insert_text((x, y), text, fontname="china-s", fontsize=size, color=(0.1, 0.1, 0.1))
    return doc


def _pages(version: str):
    old = [
        [(50, 80, "对比测试 · 第1页", 16), (50, 130, "第一段：原文内容保持不变。", 11),
         (50, 170, "第二段：这一行位置也不变。", 11), (50, 210, "第三段：第三段同样保留。", 11)],
        [(50, 80, "金额条款", 15), (50, 160, "合同金额：人民币壹佰万元。", 12)],
        [(50, 80, "删除场景", 15), (50, 140, "此段只存在于旧版本，应被删除。", 12),
         (50, 210, "删除行之后的尾注保持不变。", 12)],
        [(50, 80, "新增场景", 15), (50, 140, "第一行基础说明。", 12), (50, 220, "最后一行页脚保持不变。", 12)],
        [(50, 80, "位置移动场景", 15), (50, 200, "这一行会整体移到下面，但文字完全相同。", 12),
         (50, 300, "用来参照的固定一行。", 12)],
        [(50, 80, "图像变化场景", 15), (50, 140, "文字完全一致，只有图形发生变化。", 12)],
        [(50, 80, "完全相同文字页", 15), (50, 160, "这一页的文本层完全相同。", 12)],
        [(50, 80, "版本尾页", 15), (50, 140, "两版都有的收尾说明。", 12)],
    ]
    new = [
        [(50, 80, "对比测试 · 第1页", 16), (50, 108, "新增前言：这一行是新版插入的说明。", 11),
         (50, 160, "第一段：原文内容保持不变。", 11), (50, 200, "第二段：这一行位置也不变。", 11),
         (50, 240, "第三段：第三段同样保留。", 11)],
        [(50, 80, "金额条款", 15), (50, 160, "合同金额：人民币贰佰万元。", 12)],
        [(50, 80, "删除场景", 15), (50, 210, "删除行之后的尾注保持不变。", 12)],
        [(50, 80, "新增场景", 15), (50, 140, "第一行基础说明。", 12),
         (50, 185, "新增验收条款：本行仅在新版出现。", 12), (50, 220, "最后一行页脚保持不变。", 12)],
        [(50, 80, "位置移动场景", 15), (50, 280, "这一行会整体移到下面，但文字完全相同。", 12),
         (50, 300, "用来参照的固定一行。", 12)],
        [(50, 80, "图像变化场景", 15), (50, 140, "文字完全一致，只有图形发生变化。", 12)],
        [(50, 80, "完全相同文字页", 15), (50, 160, "这一页的文本层完全相同。", 12)],
        [(50, 80, "版本尾页", 18), (50, 140, "两版都有的收尾说明。", 12)],
    ]
    if version == "new":
        new[7][0] = (50, 80, "版本尾页（新样式）", 15)
    return old if version == "old" else new


class CompareTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        old = _make(_pages("old"))
        new = _make(_pages("new"))
        # Page 6: only the colour changes; blue and red have similar luminance.
        old[5].draw_rect(fitz.Rect(150, 380, 280, 460), color=(0.1, 0.3, 0.8), fill=(0.1, 0.3, 0.8), width=1)
        new[5].draw_rect(fitz.Rect(150, 380, 280, 460), color=(0.86, 0.15, 0.1), fill=(0.86, 0.15, 0.1), width=1)
        # Page 7: identical text, new version adds stamps in two separated regions.
        new[6].draw_rect(fitz.Rect(400, 80, 480, 130), color=(0.8, 0.1, 0.1), fill=(0.8, 0.1, 0.1), width=1)
        new[6].draw_rect(fitz.Rect(80, 620, 180, 680), color=(0.8, 0.1, 0.1), fill=(0.8, 0.1, 0.1), width=1)
        cls.old_bytes = old.tobytes()
        cls.new_bytes = new.tobytes()
        old.close()
        new.close()
        cls.changes, cls.summary, _ = diff_documents(cls.old_bytes, cls.new_bytes)

    def test_exactly_the_expected_semantic_changes(self):
        summary = self.summary
        self.assertEqual(summary["added"], 2)
        self.assertEqual(summary["removed"], 1)
        self.assertEqual(summary["changed"], 2)
        self.assertGreaterEqual(summary["layout"], 2)
        self.assertEqual(summary["total"], len(self.changes))

    def test_inserted_preamble_shifts_no_fake_layout_noise(self):
        page0 = [c for c in self.changes if c["page"] == 0]
        self.assertEqual([c["type"] for c in page0], ["added"])
        self.assertIn("新增前言", page0[0]["new_text"])

    def test_added_has_new_region_and_moved_has_old_region(self):
        added = [c for c in self.changes if c["type"] == "added"]
        self.assertTrue(all(c["new_bbox"] for c in added))
        self.assertTrue(added[1]["new_bbox"][1] > 150)
        moved = [c for c in self.changes if c.get("scope") == "text_moved"]
        self.assertEqual(len(moved), 1)
        self.assertEqual(moved[0]["old_text"], moved[0]["new_text"])

    def test_visual_difference_is_detected_even_for_similar_luminance(self):
        visual = [c for c in self.changes if c.get("scope") == "visual"]
        self.assertGreaterEqual(len(visual), 3)
        on_page5 = [c for c in visual if c["page"] == 5]
        self.assertEqual(len(on_page5), 1)
        r = on_page5[0]["old_bbox"]
        self.assertTrue(120 < r[0] < 170 and 350 < r[1] < 400 and 260 < r[2] < 300)
        self.assertGreaterEqual(len([c for c in visual if c["page"] == 6]), 2)

    def test_rotation_only_is_a_page_layout_change(self):
        doc = fitz.open("pdf", self.old_bytes)
        doc[6].set_rotation(90)
        rotated = doc.tobytes()
        doc.close()
        changes, summary, _ = diff_documents(self.old_bytes, rotated)
        self.assertEqual(len(changes), 1)
        self.assertEqual(changes[0]["scope"], "page_format")
        self.assertIn("旋转 90°", changes[0]["new_text"])

    def test_whole_page_added_and_removed(self):
        a = fitz.open()
        b = fitz.open()
        for doc, text in ((a, "仅旧版第一页"), (b, "新版第一页"), (b, "新版新增整页文字")):
            p = doc.new_page(width=595, height=842)
            p.insert_text((50, 80), text, fontname="china-s", fontsize=15)
        ab, bb = a.tobytes(), b.tobytes()
        a.close(); b.close()
        changes, summary, _ = diff_documents(ab, bb)
        scopes = sorted(c.get("scope") or c["type"] for c in changes)
        self.assertIn("page_added", scopes)
        changes2, _, _ = diff_documents(bb, ab)
        self.assertTrue(any(c.get("scope") == "page_removed" for c in changes2))

    def test_mark_old_copy_and_report_visually(self):
        marked = fitz.open("pdf", self.old_bytes)
        _draw_markers(marked, self.changes)
        _append_report(marked, self.changes, self.summary, "旧版合同", "新版合同", 8)
        self.assertEqual(len(marked), 9)
        # Every edit kind is visibly represented and carries an annotation.
        annotations = sum(len(list(page.annots() or [])) for page in marked)
        self.assertGreaterEqual(annotations, 6)
        drawings_p1 = len(marked[0].get_drawings())
        self.assertGreaterEqual(drawings_p1, 2)
        added_text = marked[0].get_text()
        self.assertIn("仅新版有此内容", added_text)
        notes = [a.info.get("content", "") for a in marked[0].annots()]
        self.assertTrue(any("新版新增内容" in note for note in notes))
        report = marked[-1].get_text()
        self.assertIn("文件对比报告", report)
        self.assertIn("新增验收条款", report)
        self.assertIn("图形", report)
        target = os.environ.get("MOHPDF_COMPARE_ARTIFACTS")
        if target:
            folder = Path(target)
            folder.mkdir(parents=True, exist_ok=True)
            marked.save(folder / "diff-marked-old.pdf")
            for i in (0, 1, 2, 3, 4, 5, len(marked) - 1):
                marked[i].get_pixmap(dpi=100).save(str(folder / f"diff-p{i + 1}.png"))
        marked.close()


if __name__ == "__main__":
    unittest.main(verbosity=2)
