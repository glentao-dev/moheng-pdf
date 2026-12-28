"""Independent artifact-level checks after the browser E2E driver has finished."""
from __future__ import annotations

import json
import sys
from pathlib import Path

import pymupdf as fitz
from docx import Document
from PIL import Image, ImageStat


def main(base: str) -> int:
    root = Path(base)
    out = root / "out"
    checks = {}

    with fitz.open(out / "sample-v2.pdf") as pdf:
        assert pdf.page_count == 4
        assert pdf[0].rotation == 90
        text = pdf[0].get_text()
        assert "审阅批注" in text and "V2" in text
        checks["saved-version-pdf"] = {
            "pages": pdf.page_count, "page1_rotation": pdf[0].rotation,
            "has_added_note": True, "bytes": (out / "sample-v2.pdf").stat().st_size,
        }

    docx = Document(out / "sample-v2.docx")
    chunks = [p.text for p in docx.paragraphs]
    for table in docx.tables:
        for row in table.rows:
            chunks.extend(cell.text for cell in row.cells)
    docx_text = "\n".join(chunks)
    assert "审阅批注" in docx_text and "墨衡" in docx_text and "V2" in docx_text
    checks["export-docx"] = {
        "paragraphs": len(docx.paragraphs), "tables": len(docx.tables),
        "contains_added_note": True,
    }

    txt = (out / "sample-v2.txt").read_text(encoding="utf-8")
    assert "审阅批注" in txt and "V2" in txt and "第 1 页正文" in txt
    checks["export-txt"] = {"chars": len(txt), "contains_added_note": True}

    pngs = {}
    for p in sorted((out / "pages-png").glob("*.png")):
        with Image.open(p) as im:
            im.load()
            stat = ImageStat.Stat(im.convert("RGB"))
            assert min(stat.stddev) > 5, "rendered page should not be blank"
            pngs[p.name] = {"pixels": list(im.size), "mode": im.mode, "stddev": [round(x, 1) for x in stat.stddev]}
    assert len(pngs) == 2 and pngs["working-p1.png"]["pixels"][0] > pngs["working-p1.png"]["pixels"][1]
    checks["export-png-pages"] = pngs

    with fitz.open(out / "sample-v2-print.pdf") as printed:
        assert printed.page_count == 4  # two source pages x two copies
        assert printed[0].rotation == 90 and "审阅批注" in printed[0].get_text()
        assert printed[0].get_text() == printed[2].get_text()
        assert printed[1].get_text() == printed[3].get_text()
        checks["print-snapshot"] = {"pages": printed.page_count, "copies": 2, "range": "1-2", "copiesMatch": True}

    annotated = root / "fixtures" / "compare-marked-old.pdf"
    with fitz.open(annotated) as marked:
        assert marked.page_count == 5
        first = marked[0]
        assert first.rotation == 0 and "第 1 页正文" in first.get_text()
        notes = list(first.annots() or [])
        contents = "\n".join(a.info.get("content", "") for a in notes)
        assert len(notes) >= 2 and "图形" not in contents
        report = marked[-1].get_text()
        for phrase in ("文件对比报告", "位置/版式变化", "新增", "审阅批注"):
            assert phrase in report, phrase
        first.get_pixmap(dpi=130).save(out / "compare-marked-page1.png")
        marked[-1].get_pixmap(dpi=130).save(out / "compare-report-page5.png")
        checks["annotated-old-and-report"] = {
            "pages": marked.page_count, "oldPageStillRotated": False,
            "oldPageAnnotations": len(notes), "reportContainsAddedAndLayout": True,
            "bytes": annotated.stat().st_size,
        }

    result = {"ok": True, "base": str(root), "checks": checks}
    (root / "artifact-check.json").write_text(json.dumps(result, ensure_ascii=False, indent=2), encoding="utf-8")
    print(json.dumps(result, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1] if len(sys.argv) > 1 else "C:/mohpdf-v2-e2e"))
