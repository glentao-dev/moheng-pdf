"""墨衡 PDF 6.1 · 系统语言默认、CAD 编辑、架构绘图助手与批量出图回归。"""
from __future__ import annotations

from pathlib import Path
import os
import shutil
import tempfile
import unittest
from unittest.mock import patch

import ezdxf
import pymupdf as fitz

from backend import cad, cad_plot, extras, server
from backend.core import DocumentError, DocumentStore

ROOT = Path(__file__).resolve().parents[1]
SAMPLE_DXF = ROOT / "samples" / "sample.dxf"
SAMPLE_DWG = ROOT / "samples" / "sample.dwg"


class LocaleDefaultTests(unittest.TestCase):
    def test_system_locale_resolution_and_auto_setting(self):
        self.assertEqual(extras.resolve_ui_language("auto", "en-US"), "en-US")
        self.assertEqual(extras.resolve_ui_language("auto", "zh-Hant-TW"), "zh-TW")
        self.assertEqual(extras.resolve_ui_language("auto", "ja-JP"), "ja-JP")
        self.assertEqual(extras.resolve_ui_language("auto", "fr-FR"), "en-US")
        self.assertEqual(extras.resolve_ui_language("zh-TW", "en-US"), "zh-TW")
        with tempfile.TemporaryDirectory(prefix="moh61-locale-") as td, patch.dict(os.environ, {"MOHPDF_SYSTEM_LOCALE": "en-US"}, clear=False):
            store = DocumentStore(Path(td) / "data")
            self.assertEqual(extras.load_settings(store)["language"], "auto")
            self.assertEqual(extras.system_locale(), "en-US")
            self.assertEqual(extras.resolve_ui_language(extras.load_settings(store)["language"]), "en-US")
            httpd = server.build_server(ROOT, "127.0.0.1", 0, str(Path(td) / "srv"))
            try:
                app = httpd.app
                st, p, _ = app.api("GET", "/api/settings", {}, None, {})
                self.assertEqual(st, 200)
                self.assertEqual(p["settings"]["language"], "auto")
                self.assertEqual(p["resolved_language"], "en-US")
                st, p, _ = app.api("POST", "/api/settings", {}, {"language": "ja-JP"}, {})
                self.assertEqual(p["resolved_language"], "ja-JP")
                st, p, _ = app.api("POST", "/api/settings", {}, {"language": "auto"}, {})
                self.assertEqual(p["resolved_language"], "en-US")
            finally:
                httpd.server_close()


class CadEditorTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(prefix="moh61-cad-")
        self.root = Path(self.tmp.name)
        self.store = DocumentStore(self.root / "data")
        self.cad = cad.CadStore(self.store.root)

    def tearDown(self):
        self.tmp.cleanup()

    def _doc_id(self, scene: dict) -> str:
        return scene["document"]["id"]

    def test_new_draw_update_transform_undo_redo_and_layers(self):
        scene = self.cad.new_doc("测试图纸")["document"]
        did = self._doc_id(scene)
        names = {l["name"] for l in scene["layers"]}
        self.assertTrue({"A-WALL", "A-DOOR", "A-WINDOW", "A-COLS", "A-DIMS"} <= names)
        self.assertEqual(scene["entity_total"], 0)
        r = self.cad.add_entity(did, {"kind": "line", "start": [0, 0], "end": [100, 0], "layer": "A-WALL", "color": "#ff0000"})
        hline = r["handles"][0]
        r = self.cad.add_entity(did, {"kind": "circle", "center": [50, 50], "radius": 20, "color": "#00aa00"})
        hcircle = r["handles"][0]
        r = self.cad.add_entity(did, {"kind": "rect", "x1": 0, "y1": 0, "x2": 30, "y2": 20})
        hrect = r["handles"][0]
        r = self.cad.add_entity(did, {"kind": "text", "insert": [10, 10], "text": "MOHENG CAD", "height": 4, "rotation": 15})
        htext = r["handles"][0]
        r = self.cad.add_entity(did, {"kind": "arc", "center": [0, 0], "radius": 30, "start_angle": 0, "end_angle": 90})
        self.assertEqual(len(self.cad.scene(did)["entities"]), 5)
        self.assertEqual(len([e for e in self.cad.scene(did)["entities"] if e["type"] == "LINE"]), 1)
        self.cad.update_entity(did, hline, {"start": [0, 0], "end": [200, 0], "color": "#0000ff"})
        self.cad.update_entity(did, hcircle, {"radius": 35})
        self.cad.update_entity(did, htext, {"text": "CAD 6.1", "height": 5, "rotation": 0})
        self.cad.update_entity(did, hrect, {"points": [[0, 0], [40, 0], [40, 25], [0, 25]]})
        self.cad.transform_entities(did, {"handles": [hline], "op": "move", "dx": 10, "dy": 20})
        self.cad.transform_entities(did, {"handles": [hcircle], "op": "rotate", "center": [0, 0], "angle": 90})
        rcopy = self.cad.transform_entities(did, {"handles": [hrect], "op": "copy", "dx": 100, "dy": 0})
        self.assertEqual(len(rcopy["handles"]), 1)
        rr = self.cad.add_entity(did, {"kind": "rect", "x1": 0, "y1": 0, "x2": 50, "y2": 20})
        self.cad.transform_entities(did, {"handles": rr["handles"], "op": "scale", "center": [0, 0], "factor": 2})
        self.cad.transform_entities(did, {"handles": rr["handles"], "op": "mirror", "center": [0, 0], "axis": "vertical"})
        before = self.cad.scene(did)["entity_total"]
        self.cad.delete_entities(did, [htext])
        self.assertEqual(self.cad.scene(did)["entity_total"], before - 1)
        self.cad.undo(did)
        self.assertEqual(self.cad.scene(did)["entity_total"], before)
        self.cad.redo(did)
        self.assertEqual(self.cad.scene(did)["entity_total"], before - 1)
        # Layer lifecycle
        self.cad.layer_op(did, "add", {"name": "MY_LAYER", "color": "#336699", "lineweight": 35, "linetype": "DASHED"})
        self.assertTrue(any(l["name"] == "MY_LAYER" for l in self.cad.scene(did)["layers"]))
        self.cad.update_entity(did, hcircle, {"layer": "MY_LAYER"})
        self.cad.layer_op(did, "update", {"name": "MY_LAYER", "new_name": "MY_LAYER2", "visible": False})
        l2 = next(l for l in self.cad.scene(did)["layers"] if l["name"] == "MY_LAYER2")
        self.assertFalse(l2["visible"])
        self.cad.layer_op(did, "delete", {"name": "MY_LAYER2"})
        self.assertTrue(any(e["id"] == hcircle and e["layer"] == "0" for e in self.cad.scene(did)["entities"]))
        with self.assertRaises(DocumentError):
            self.cad.add_entity(did, {"kind": "circle", "radius": -1})
        with self.assertRaises(DocumentError):
            self.cad.layer_op(did, "delete", {"name": "0"})

    def test_architecture_helpers_and_pdf_export(self):
        scene = self.cad.new_doc("建筑草图")["document"]
        did = self._doc_id(scene)
        self.cad.add_entity(did, {"kind": "wall", "start": [0, 0], "end": [4000, 0], "width": 200})
        self.cad.add_entity(did, {"kind": "wall", "start": [0, 0], "end": [0, 3000], "width": 200})
        self.cad.add_entity(did, {"kind": "door", "hinge": [600, 0], "swing": [1500, 0]})
        self.cad.add_entity(did, {"kind": "window", "start": [2200, 0], "end": [3200, 0], "thickness": 200})
        self.cad.add_entity(did, {"kind": "column", "position": [0, 3000], "width": 400, "depth": 400})
        self.cad.add_entity(did, {"kind": "dimension", "p1": [0, 0], "p2": [4000, 0], "base": [2000, -400]})
        self.cad.add_entity(did, {"kind": "text", "insert": [1500, 1500], "text": "客厅 4000×3000", "height": 180})
        s = self.cad.scene(did)
        self.assertGreaterEqual(s["entity_total"], 7)
        self.assertIn("LWPOLYLINE", s["counts"])
        self.assertIn("DIMENSION", s["counts"])
        dxf_out = self.root / "export" / "arch.dxf"
        r = self.cad.export_doc(did, str(dxf_out), "dxf")
        self.assertTrue(dxf_out.is_file())
        self.assertEqual(len(ezdxf.readfile(str(dxf_out)).modelspace()), s["entity_total"])
        pdf_out = self.root / "export" / "arch.pdf"
        r2 = cad_plot.plot_file(dxf_out, pdf_out, {"paper": "A3", "orientation": "auto", "colored": True, "layouts": "model"})
        self.assertTrue(pdf_out.is_file())
        self.assertEqual(r2["pages"], 1)
        with fitz.open(pdf_out) as d:
            self.assertEqual(d.page_count, 1)
            self.assertGreater(len(d[0].get_drawings()), 0)
        r3 = self.cad.export_doc(did, None, "pdf")
        self.assertTrue(Path(r3["output"]).is_file())

    def test_open_sample_dxf_and_http_routes(self):
        httpd = server.build_server(ROOT, "127.0.0.1", 0, str(self.root / "srv"))
        try:
            app = httpd.app
            st, p, _ = app.api("GET", "/api/cad/catalog", {}, None, {})
            self.assertEqual(st, 200)
            self.assertIn("wall", p["entity_types"])
            st, p, _ = app.api("POST", "/api/cad/open", {}, {"path": str(SAMPLE_DXF)}, {})
            self.assertEqual(st, 200)
            did = p["document"]["document"]["id"]
            self.assertEqual(p["document"]["entity_total"], 5)
            st, p, _ = app.api("POST", f"/api/cad/docs/{did}/entity", {}, {"kind": "line", "start": [0, 0], "end": [500, 500]}, {})
            self.assertEqual(st, 200)
            self.assertEqual(len(p["handles"]), 1)
            newh = p["handles"][0]
            st, p, _ = app.api("POST", f"/api/cad/docs/{did}/entity/update", {}, {"handle": newh, "changes": {"color": "#cc0000"}}, {})
            self.assertEqual(st, 200)
            st, p, _ = app.api("POST", f"/api/cad/docs/{did}/transform", {}, {"handles": [newh], "op": "move", "dx": 10, "dy": 20}, {})
            self.assertEqual(st, 200)
            st, p, _ = app.api("POST", f"/api/cad/docs/{did}/undo", {}, {}, {})
            self.assertEqual(st, 200)
            st, p, _ = app.api("GET", f"/api/cad/docs/{did}/scene", {}, None, {})
            self.assertEqual(p["entity_total"], 6)
            st, p, _ = app.api("POST", f"/api/cad/docs/{did}/delete", {}, {"handles": [newh]}, {})
            self.assertEqual(st, 200)
            self.assertEqual(p["scene"]["entity_total"], 5)
        finally:
            httpd.server_close()

    def test_dwg_import_edit_export_and_roundtrip(self):
        if not SAMPLE_DWG.is_file():
            self.skipTest("sample.dwg missing")
        r = self.cad.open_path(str(SAMPLE_DWG))
        scene = r["document"]
        did = self._doc_id(scene)
        self.assertGreaterEqual(scene["entity_total"], 10)
        self.assertTrue(scene["counts"].get("LWPOLYLINE", 0) >= 1)
        self.cad.add_entity(did, {"kind": "line", "start": [0, 0], "end": [1234, 567], "layer": "A-ANNO"})
        self.cad.add_entity(did, {"kind": "text", "insert": [100, 200], "text": "DWG EDIT 6.1", "height": 80})
        dwg_out = self.root / "edited.dwg"
        exp = self.cad.export_doc(did, str(dwg_out), "dwg")
        self.assertTrue(dwg_out.is_file())
        self.assertGreater(exp["bytes"], 1000)
        reopened = self.cad.open_path(str(dwg_out))["document"]
        self.assertGreaterEqual(reopened["entity_total"], scene["entity_total"] + 1)
        pdf_out = self.root / "edited.pdf"
        plot = cad_plot.plot_file(str(dwg_out), str(pdf_out), {"paper": "A3", "layouts": "model"})
        self.assertEqual(plot["pages"], 1)
        self.assertGreater(pdf_out.stat().st_size, 1000)

    def test_cad_batch_plot_merge_and_report(self):
        out_dir = self.root / "plots"
        r = cad_plot.run_batch(self.store, {"inputs": [str(SAMPLE_DXF), str(SAMPLE_DXF), str(self.root / "missing.dxf")],
                                            "labels": {str(SAMPLE_DXF): "示范平面图-A"},
                                            "out_dir": str(out_dir), "options": {"paper": "A4", "orientation": "landscape", "layouts": "model", "merge": True}})
        self.assertEqual(r["total"], 3)
        self.assertEqual(r["succeeded"], 2)
        self.assertEqual(r["failed"], 1)
        self.assertEqual(r["results"][0]["input_name"], "示范平面图-A")
        self.assertTrue(Path(r["merged"]).is_file())
        with fitz.open(r["merged"]) as d:
            self.assertGreaterEqual(d.page_count, 2)
        self.assertTrue(Path(r["report_path"]).is_file())
        jobs = cad_plot.list_jobs(self.store)
        self.assertEqual(jobs["jobs"][0]["job_id"], r["job_id"])
        with self.assertRaises(DocumentError):
            cad_plot.run_batch(self.store, {"inputs": [], "out_dir": str(out_dir)})


if __name__ == "__main__":
    unittest.main()
