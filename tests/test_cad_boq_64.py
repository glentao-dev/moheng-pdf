"""墨衡 PDF 6.4 · 一键工程量清单/Excel导入比对/设计说明Word/只读工具性能优化回归。"""
from __future__ import annotations

from pathlib import Path
import tempfile
import unittest

from openpyxl import load_workbook
from docx import Document

from backend import cad, cad_boq, cad_tools, server
from backend.core import DocumentStore

ROOT = Path(__file__).resolve().parents[1]


class CadBoq64Tests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(prefix="moh64-")
        self.root = Path(self.tmp.name)
        self.store = DocumentStore(self.root / "data")
        self.cad = cad.CadStore(self.store.root)
        self.doc = self.cad.new_doc("办公楼方案")["document"]
        self.did = self.doc["document"]["id"]
        for kw in [
            dict(kind="rect", x1=0, y1=0, x2=6000, y2=200, layer="A-WALL"),
            dict(kind="rect", x1=0, y1=3800, x2=6000, y2=4000, layer="A-WALL"),
            dict(kind="rect", x1=0, y1=200, x2=200, y2=3800, layer="A-WALL"),
            dict(kind="rect", x1=5800, y1=200, x2=6000, y2=3800, layer="A-WALL"),
            dict(kind="column", position=[400, 400], width=450, depth=450, layer="A-COLS"),
            dict(kind="door", hinge=[500, 0], swing=[1400, 0]),
            dict(kind="rect", x1=500, y1=500, x2=5500, y2=3500, layer="A-SLAB"),
            dict(kind="rect", x1=0, y1=0, x2=6000, y2=4000, layer="A-ROOF"),
        ]:
            self.cad.add_entity(self.did, kw)

    def tearDown(self):
        self.tmp.cleanup()

    def test_boq_export_workbook_fonts_instructions_and_roundtrip(self):
        r = cad_boq.export_boq(self.store, self.cad._working(self.did), self.doc["document"]["title"], "办公楼方案")
        self.assertAlmostEqual(next(x["quantity"] for x in r["items"] if x["category"] == "wall"), 3.84, delta=0.01)
        self.assertEqual(next(x["quantity"] for x in r["items"] if x["category"] == "door"), 1.0)
        self.assertEqual(next(x["quantity"] for x in r["items"] if x["category"] == "column"), 1.0)
        xlsx = Path(r["xlsx_path"]); self.assertTrue(xlsx.is_file())
        wb = load_workbook(str(xlsx), data_only=True)
        try:
            self.assertEqual(wb.sheetnames, ["工程量清单", "汇总", "图层明细", "导入说明"])
            ws = wb["工程量清单"]
            self.assertEqual(ws["C2"].value, "项目名称"); self.assertEqual(ws["D2"].value, "规格/来源图层"); self.assertEqual(ws["F2"].value, "图纸工程量")
            self.assertEqual(ws["C2"].font.name, "Microsoft YaHei"); self.assertEqual(ws["C2"].font.size, 11)
            self.assertTrue(ws["C2"].font.bold); self.assertEqual(ws["C2"].alignment.horizontal, "center")
            data_font = ws["C3"].font; self.assertEqual(data_font.name, "Microsoft YaHei"); self.assertEqual(data_font.size, 10.5)
            self.assertFalse(bool(ws["C3"].alignment.shrink_to_fit))
            self.assertGreaterEqual(ws.column_dimensions["C"].width, 28)
            self.assertEqual(ws.freeze_panes, "A3")
            help_ws = wb["导入说明"]; help_text = "\n".join(str(c.value or "") for c in help_ws["A"])
            self.assertIn("Excel 导入说明", help_text); self.assertIn("项目名称", help_text); self.assertIn("综合单价", help_text); self.assertIn("计量方式", help_text)
            self.assertEqual(help_ws["A1"].font.name, "Microsoft YaHei")
        finally:
            wb.close()
        imp = cad_boq.read_boq_file(xlsx)
        self.assertTrue(imp["ok"]); self.assertEqual(len(imp["items"]), len(r["items"]))
        wall = next(x for x in imp["items"] if "墙体" in x["name"]); self.assertAlmostEqual(wall["quantity"], 3.84, delta=0.01); self.assertEqual(wall["source_layers"], ["A-WALL"])
        # 汇总与图层明细存在数据
        wb = load_workbook(str(xlsx), data_only=True)
        try:
            self.assertGreater(wb["汇总"].max_row, 6); self.assertGreaterEqual(wb["图层明细"].max_row, 3)
        finally:
            wb.close()

    def test_excel_import_compare_diff_unmatched_and_unit_mismatch(self):
        r = cad_boq.export_boq(self.store, self.cad._working(self.did), self.doc["document"]["title"], "办公楼方案")
        wb = load_workbook(r["xlsx_path"], data_only=True)
        ws = wb["工程量清单"]
        wall_row = next(row for row in range(3, ws.max_row + 1) if "墙体" in str(ws.cell(row, 3).value))
        old_q = float(ws.cell(wall_row, 6).value); ws.cell(wall_row, 6).value = old_q - 1.5; ws.cell(wall_row, 8).value = 100.0; ws.cell(wall_row, 9).value = (old_q - 1.5) * 100.0
        # 未匹配项 + 单位不一致项
        nr = ws.max_row + 1
        ws.cell(nr, 1, 99); ws.cell(nr, 2, "X-001"); ws.cell(nr, 3, "外立面幕墙"); ws.cell(nr, 4, "A-CURTAIN"); ws.cell(nr, 5, "m²"); ws.cell(nr, 6, 20); ws.cell(nr, 7, "area")
        nr += 1; ws.cell(nr, 1, 100); ws.cell(nr, 2, "X-002"); ws.cell(nr, 3, "门"); ws.cell(nr, 4, "A-DOOR"); ws.cell(nr, 5, "m"); ws.cell(nr, 6, 2); ws.cell(nr, 7, "block_or_closed")
        edited = self.root / "edited-boq.xlsx"; wb.save(str(edited)); wb.close()
        drawing = cad_boq.build_boq(self.store, self.cad._working(self.did), self.doc["document"]["title"], "办公楼方案")
        cmp = cad_boq.compare_boq(self.store, drawing, edited, "办公楼方案")
        wall = next(x for x in cmp["rows"] if "墙体" in x["name"])
        self.assertAlmostEqual(wall["diff"], 1.5, delta=0.01); self.assertAlmostEqual(wall["diff_amount"], 150.0, delta=0.5); self.assertEqual(wall["status"], "图纸量多于清单"); self.assertEqual(wall["matched_by"], "source_layers")
        self.assertEqual(cmp["summary"]["status_counts"].get("未匹配"), 1); self.assertEqual(cmp["summary"]["status_counts"].get("单位不一致"), 1)
        door = next(x for x in cmp["rows"] if x["name"] == "门" and x["unit"] == "m"); self.assertEqual(door["status"], "单位不一致")
        exp = cad_boq.export_compare(self.store, cmp, drawing)
        self.assertTrue(Path(exp["xlsx_path"]).is_file()); self.assertTrue(Path(exp["json_path"]).is_file())
        cwb = load_workbook(exp["xlsx_path"], data_only=True)
        try:
            self.assertEqual(cwb.sheetnames[0], "对比结果"); cws = cwb["对比结果"]; self.assertEqual(cws["C2"].value, "清单项目名称")
            self.assertEqual(cws["C2"].font.name, "Microsoft YaHei"); self.assertEqual(cws.freeze_panes, "C3")
            texts = [str(cws.cell(row, 12).value or "") for row in range(3, cws.max_row + 1)]
            self.assertIn("图纸量多于清单", texts); self.assertIn("未匹配", texts); self.assertIn("单位不一致", texts)
        finally:
            cwb.close()
        # CSV 与 JSON 导入也能识别
        csv_path = self.root / "清单.csv"
        csv_path.write_text("项目名称,来源图层,单位,工程量,计量方式\n门,A-DOOR,樘,1,block_or_closed\n", encoding="utf-8-sig")
        c2 = cad_boq.compare_boq(self.store, drawing, csv_path); self.assertEqual(c2["rows"][0]["status"], "一致")
        j = self.root / "清单.json"; j.write_text('{"items":[{"name":"柱","source_layers":["A-COLS"],"unit":"根","quantity":1,"measure_basis":"closed_regions"}]}', encoding="utf-8")
        c3 = cad_boq.compare_boq(self.store, drawing, j); self.assertEqual(c3["rows"][0]["status"], "一致")

    def test_design_notes_docx_fonts_fixed_table_and_content(self):
        r = cad_boq.export_design_notes(self.store, self.cad._working(self.did), self.doc["document"]["title"], "办公楼方案")
        docx_path = Path(r["docx_path"]); self.assertTrue(docx_path.is_file()); self.assertTrue(Path(r["xlsx_path"]).is_file())
        doc = Document(str(docx_path)); text = "\n".join(p.text for p in doc.paragraphs)
        self.assertIn("办公楼方案 · 设计说明及主要工程量表", text); self.assertIn("工程概况", text); self.assertIn("主要工程量表", text); self.assertIn("专业复核与签署", text); self.assertIn("不替代工程量清单计价规范", text)
        self.assertEqual(len(doc.tables), 2); table = doc.tables[0]; self.assertEqual(len(table.rows), r["item_count"] + 1); self.assertFalse(table.autofit)
        from docx.oxml.ns import qn
        tblPr = table._tbl.tblPr; layout = tblPr.find(qn("w:tblLayout")); self.assertIsNotNone(layout); self.assertEqual(layout.get(qn("w:type")), "fixed")
        hdr = table.rows[0].cells[0].paragraphs[0].runs[0]; self.assertEqual(hdr.font.name, "宋体"); self.assertTrue(hdr.font.bold)
        rf = hdr._element.rPr.rFonts; self.assertEqual(rf.get(qn("w:eastAsia")), "宋体"); self.assertEqual(rf.get(qn("w:ascii")), "宋体")
        body_run = table.rows[1].cells[1].paragraphs[0].runs[0]; self.assertEqual(body_run.font.size.pt, 9.0); self.assertEqual(body_run.font.name, "宋体")
        self.assertTrue(all(cell.width is not None for cell in table.rows[1].cells))
        for row in table.rows: self.assertIsNotNone(row._tr.trPr.find(qn("w:cantSplit")))
        self.assertEqual(doc.styles["Normal"].font.name, "宋体"); self.assertEqual(doc.styles["Normal"].font.size.pt, 10.5)

    def test_readonly_tools_skip_snapshot_and_revision(self):
        spec = cad_tools.TOOLS["q_query"]; self.assertFalse(spec["mutates"])
        before = self.cad.scene(self.did)["document"]; rev, undo = before["revision"], before["undo_depth"]
        self.cad.run_tool(self.did, "q_query", {"params": {}})
        self.cad.run_tool(self.did, "q_select", {"params": {"type": "LWPOLYLINE"}})
        self.cad.run_tool(self.did, "arch_arch_count", {"params": {}})
        self.cad.run_tool(self.did, "blk_list", {"params": {}})
        self.cad.run_tool(self.did, "layer_save", {"params": {}})
        after = self.cad.scene(self.did)["document"]
        self.assertEqual(after["revision"], rev); self.assertEqual(after["undo_depth"], undo)
        self.assertTrue(self.cad._meta(self.did).get("layer_state"))
        self.cad.run_tool(self.did, "layer_mono", {"params": {}})
        after2 = self.cad.scene(self.did)["document"]
        self.assertEqual(after2["revision"], rev + 1); self.assertEqual(after2["undo_depth"], undo + 1)

    def test_http_boq_routes(self):
        httpd = server.build_server(ROOT, "127.0.0.1", 0, str(self.root / "srv"))
        try:
            app = httpd.app
            st, newdoc, _ = app.api("POST", "/api/cad/new", {}, {"title": "HTTP 清单"}, {})
            did = newdoc["document"]["document"]["id"]
            app.api("POST", f"/api/cad/docs/{did}/entity", {}, {"kind": "rect", "x1": 0, "y1": 0, "x2": 4000, "y2": 200, "layer": "A-WALL"}, {})
            st, boq, _ = app.api("POST", f"/api/cad/docs/{did}/boq/export", {}, {"project_name": "HTTP 项目"}, {})
            self.assertEqual(st, 200); self.assertTrue(Path(boq["xlsx_path"]).is_file())
            st, cmp, _ = app.api("POST", f"/api/cad/docs/{did}/boq/compare", {}, {"path": boq["xlsx_path"]}, {})
            self.assertEqual(st, 200); self.assertEqual(cmp["summary"]["status_counts"].get("一致"), len(boq["items"])); self.assertTrue(Path(cmp["export"]["xlsx_path"]).is_file())
            st, notes, _ = app.api("POST", f"/api/cad/docs/{did}/design-notes", {}, {"project_name": "HTTP 项目"}, {})
            self.assertEqual(st, 200); self.assertTrue(Path(notes["docx_path"]).is_file())
            st, got, _ = app.api("GET", f"/api/cad/docs/{did}/boq", {}, None, {})
            self.assertEqual(st, 200); self.assertGreaterEqual(len(got["items"]), 1)
        finally:
            httpd.server_close()


if __name__ == "__main__":
    unittest.main()
