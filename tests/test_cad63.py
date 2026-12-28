"""墨衡 PDF 6.3 · 2D→3D、照片/视频矢量化、移动测量、建筑CLI识图与比对回归。"""
from __future__ import annotations

from pathlib import Path
import base64
import json
import shutil
import tempfile
import unittest
from unittest.mock import patch

import cv2
import numpy as np
import ezdxf
import pymupdf as fitz

from backend import cad, cad3d, cad_cli, cad_vision, cad_tools, server
from backend.core import DocumentStore

ROOT = Path(__file__).resolve().parents[1]
SAMPLE_DXF = ROOT / "samples" / "sample.dxf"


class Cad63Tests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(prefix="moh63-")
        self.root = Path(self.tmp.name)
        self.store = DocumentStore(self.root / "data")
        self.cad = cad.CadStore(self.store.root)
        self.doc = self.cad.new_doc("体量测试")["document"]
        self.did = self.doc["document"]["id"]

    def tearDown(self):
        self.tmp.cleanup()

    def add(self, kind, **kw):
        return self.cad.add_entity(self.did, {"kind": kind, **kw})["handles"]

    def test_2d_to_3d_model_and_exports(self):
        self.add("wall", start=[0, 0], end=[6000, 0], width=200)
        self.add("wall", start=[0, 0], end=[0, 4000], width=200)
        self.add("column", position=[0, 0], width=500, depth=500)
        self.add("door", hinge=[1000, 0], swing=[1900, 0])
        self.add("window", start=[3000, 0], end=[4500, 0], thickness=200)
        self.add("rect", x1=500, y1=500, x2=5500, y2=3500, layer="A-ROOF")
        self.add("rect", x1=500, y1=500, x2=5500, y2=3500, layer="A-SLAB")
        model = cad3d.build_model_from_path(self.cad._working(self.did), {"wall_height": 3200, "roof_height": 1200, "slab_thickness": 150})
        self.assertTrue(model["ok"])
        kinds = [m["kind"] for m in model["meshes"]]
        self.assertIn("wall", kinds); self.assertIn("column", kinds); self.assertIn("roof", kinds); self.assertIn("slab", kinds)
        self.assertGreater(model["stats"]["triangles"], 20)
        self.assertAlmostEqual(model["stats"]["bbox"][5], 4400, delta=1.0)
        obj = cad3d.export_model(model, "obj", self.root / "out", "b"); self.assertTrue(Path(obj["output"]).is_file())
        stl = cad3d.export_model(model, "stl", self.root / "out", "b"); txt = Path(stl["output"]).read_text(encoding="utf-8"); self.assertIn("facet normal", txt)
        gl = cad3d.export_model(model, "gltf", self.root / "out", "b"); g = json.loads(Path(gl["output"]).read_text(encoding="utf-8"))
        self.assertEqual(g["asset"]["version"], "2.0"); self.assertGreater(len(g["meshes"][0]["primitives"]), 0)
        b64 = g["buffers"][0]["uri"].split(",", 1)[1]; self.assertGreater(len(base64.b64decode(b64)), 100)
        # 参数影响到高度
        m2 = cad3d.build_model_from_path(self.cad._working(self.did), {"wall_height": 4000, "roof": "none", "slab": "none"})
        self.assertNotIn("roof", [m["kind"] for m in m2["meshes"]])
        self.assertAlmostEqual(m2["stats"]["bbox"][5], 4000, delta=1.0)

    def test_photo_vectorize_massing_and_open(self):
        img = np.full((600, 800, 3), 255, np.uint8)
        cv2.rectangle(img, (100, 120), (650, 480), (0, 0, 0), 3)
        cv2.line(img, (120, 160), (620, 160), (0, 0, 0), 2); cv2.line(img, (380, 120), (380, 480), (0, 0, 0), 2)
        p = self.root / "现场照片.png"; cv2.imencode(".png", img)[1].tofile(str(p))
        doc, trace = cad_vision.vectorize_image_to_doc(p, {"massing": True, "min_line_length": 30, "threshold": 35})
        self.assertGreaterEqual(trace["lines"], 3)
        self.assertIn("A-FOOTPRINT", [l.dxf.name for l in doc.layers])
        created = self.cad.create_from_doc(doc, "照片描图", "image", str(p))
        did = created["document"]["document"]["id"]
        self.assertGreaterEqual(created["document"]["entity_total"], 4)
        model = cad3d.build_model_from_path(self.cad._working(did), {"wall_height": 3000})
        self.assertTrue(any(m["kind"] == "massing" for m in model["meshes"]))

    def test_video_keyframes_and_vectorize(self):
        p = self.root / "clip.mp4"
        vw = cv2.VideoWriter(str(p), cv2.VideoWriter_fourcc(*"mp4v"), 8.0, (480, 320))
        self.assertTrue(vw.isOpened())
        for i in range(16):
            frame = np.full((320, 480, 3), 245, np.uint8)
            cv2.rectangle(frame, (40 + i * 2, 40), (260 + i * 2, 220), (0, 0, 0), 2)
            cv2.line(frame, (60, 240), (420, 240), (0, 0, 0), 2)
            cv2.putText(frame, f"F{i}", (20, 30), cv2.FONT_HERSHEY_SIMPLEX, 0.8, (0, 0, 0), 2)
            vw.write(frame)
        vw.release()
        kd = self.root / "keyframes"
        doc, trace = cad_vision.vectorize_video_to_doc(p, kd, {"max_frames": 3, "min_line_length": 25, "threshold": 35, "massing": True})
        self.assertGreaterEqual(len(trace["frames"]), 2)
        self.assertTrue(all(Path(f["keyframe"]).is_file() for f in trace["frames"]))
        self.assertIn("A-FOOTPRINT", [l.dxf.name for l in doc.layers])
        layers = [l.dxf.name for l in doc.layers]
        self.assertTrue(any(x.startswith("AI-VID-") for x in layers))
        created = self.cad.create_from_doc(doc, "视频描图", "video"); self.assertGreater(created["document"]["entity_total"], 5)

    def test_mobile_tap_measurement_to_2d_3d(self):
        points = [[100, 100], [500, 100], [500, 400], [100, 400]]
        doc, metrics = cad_vision.mobile_footprint_doc(points, {"known_distance_mm": 4000, "known_pixels": 400, "image_height": 600})
        self.assertTrue(metrics["closed"])
        self.assertAlmostEqual(metrics["scale_mm_per_px"], 10.0, delta=1e-9)
        self.assertAlmostEqual(metrics["perimeter_m"], 14.0, delta=1e-3)
        self.assertAlmostEqual(metrics["area_m2"], 12.0, delta=1e-3)
        created = self.cad.create_from_doc(doc, "手机测量", "mobile-measure"); did = created["document"]["document"]["id"]
        model = cad3d.build_model_from_path(self.cad._working(did), {"wall_height": 2800})
        self.assertTrue(any(m["kind"] == "massing" for m in model["meshes"]))
        self.assertTrue(any(e.dxftype() == "LWPOLYLINE" and e.closed for e in doc.modelspace()))

    @unittest.skipUnless(cad_cli.find_jz_cli() is not None, "本机未发现建筑 CLI jz.mjs")
    def test_building_cli_takeoff_and_compare(self):
        api = cad_cli.takeoff(self.store, SAMPLE_DXF, "sample")
        self.assertEqual(api["summary"]["entityCount"], 5)
        self.assertAlmostEqual(api["summary"]["totalLengthM"], 801.758, delta=0.01)
        self.assertTrue(Path(api["report_path"]).is_file())
        # 第二版：加一条线并修改矩形
        d2 = ezdxf.readfile(str(SAMPLE_DXF)); m = d2.modelspace(); m.add_line((0, 0), (1000, 0)); p2 = self.root / "sample-v2.dxf"; d2.saveas(str(p2))
        cmp = cad_cli.compare(self.store, SAMPLE_DXF, "A", p2, "B")
        self.assertGreaterEqual(cmp["summary"]["geometry"]["added_entities"], 1)
        self.assertTrue(cmp["summary"]["boq"]["available"])
        self.assertAlmostEqual(cmp["summary"]["boq"]["delta"]["totalLengthM"], 1000.0, delta=0.01)
        self.assertTrue(Path(cmp["report_md"]).is_file()); self.assertIn("图纸工程量变化", Path(cmp["report_md"]).read_text(encoding="utf-8"))

    def test_http_3d_mobile_vision_and_cli_routes(self):
        httpd = server.build_server(ROOT, "127.0.0.1", 0, str(self.root / "srv"))
        try:
            app = httpd.app
            st, newdoc, _ = app.api("POST", "/api/cad/new", {}, {"title": "HTTP 3D"}, {})
            did = newdoc["document"]["document"]["id"]
            app.api("POST", f"/api/cad/docs/{did}/tool", {}, {"tool": "mod_draw_rect", "params": {"x1": 0, "y1": 0, "x2": 3000, "y2": 2000}}, {})
            app.api("POST", f"/api/cad/docs/{did}/layer", {}, {"action": "add", "name": "A-FOOTPRINT"}, {})
            # 直接把矩形改到 A-FOOTPRINT 形成体量基底
            scene = app.cad.scene(did); rect_id = [e["id"] for e in scene["entities"] if e["type"] == "LWPOLYLINE"][0]
            app.api("POST", f"/api/cad/docs/{did}/entity/update", {}, {"handle": rect_id, "changes": {"layer": "A-FOOTPRINT"}}, {})
            st, model, _ = app.api("GET", f"/api/cad/docs/{did}/model3d", {"wall_height": ["3200"], "roof": ["none"], "slab": ["none"]}, None, {})
            self.assertEqual(st, 200); self.assertGreater(model["stats"]["triangles"], 4)
            st, exp, _ = app.api("POST", f"/api/cad/docs/{did}/model3d/export", {}, {"format": "gltf", "options": {"wall_height": 3000, "roof": "none", "slab": "none"}}, {})
            self.assertEqual(st, 200); self.assertTrue(Path(exp["output"]).is_file())
            st, mob, _ = app.api("POST", "/api/cad/vision/mobile", {}, {"points": [[0, 0], [400, 0], [400, 300], [0, 300]], "options": {"known_distance_mm": 8000, "known_pixels": 400, "image_height": 400}}, {})
            self.assertEqual(st, 200); self.assertAlmostEqual(mob["measure"]["area_m2"], 48.0, delta=0.01)
            st, toolst, _ = app.api("GET", "/api/cad/cli/status", {}, None, {})
            self.assertEqual(st, 200); self.assertIn("ok", toolst)
        finally:
            httpd.server_close()


if __name__ == "__main__":
    unittest.main()
