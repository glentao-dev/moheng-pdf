"""墨衡 PDF 6.2 · 深度 CAD 工具箱注册表与代表性命令回归。"""
from __future__ import annotations

from pathlib import Path
import tempfile
import unittest

from backend import cad, cad_tools, server
from backend.core import DocumentError, DocumentStore

ROOT = Path(__file__).resolve().parents[1]


class CadTools62Tests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(prefix="moh62-tools-")
        self.root = Path(self.tmp.name)
        self.store = DocumentStore(self.root / "data")
        self.cad = cad.CadStore(self.store.root)
        self.doc = self.cad.new_doc("工具箱测试")["document"]
        self.did = self.doc["document"]["id"]

    def tearDown(self):
        self.tmp.cleanup()

    def run_tool(self, tid, params=None, selected=None, layer="0"):
        return self.cad.run_tool(self.did, tid, {"params": params or {}, "selected": selected or [], "active_layer": layer})

    def add(self, kind, **kw):
        return self.cad.add_entity(self.did, {"kind": kind, **kw})["handles"]

    def counts(self):
        return self.cad.scene(self.did)["counts"]

    def test_catalog_and_architecture_generators(self):
        cat = cad_tools.catalog()
        self.assertGreaterEqual(cat["count"], 80)
        for g in ("图层控制", "修改工具", "标注符号", "轴网与柱", "楼梯与屋顶", "场地布置", "图块与图案", "场地与防火"):
            self.assertIn(g, cat["groups"])
        self.assertTrue(self.run_tool("arch_axis_grid", {"x_count": 3, "y_count": 2})["ok"])
        self.assertTrue(self.run_tool("arch_column_grid", {"x_count": 2, "y_count": 2})["ok"])
        for tid in ("arch_stair_straight", "arch_stair_u", "arch_stair_spiral", "arch_elevator", "arch_escalator", "arch_roof_gable", "arch_roof_hip", "arch_roof_shed"):
            self.assertTrue(self.run_tool(tid)["ok"], tid)
        for tid in ("site_parking", "site_trees", "site_redline", "site_setback", "site_origin", "site_extinguisher", "site_exit", "site_firezone"):
            self.assertTrue(self.run_tool(tid)["ok"], tid)
        c = self.counts()
        self.assertGreaterEqual(c.get("LWPOLYLINE", 0), 10)
        self.assertGreaterEqual(c.get("TEXT", 0), 10)
        self.assertGreaterEqual(c.get("CIRCLE", 0), 10)
        self.assertIn("A-AXIS", [l["name"] for l in self.cad.scene(self.did)["layers"]])

    def test_modify_geometry_tools(self):
        # fillet
        f1 = self.add("line", start=[0, 0], end=[1000, 0]); f2 = self.add("line", start=[0, 0], end=[0, 1000])
        self.run_tool("mod_fillet", {"radius": 50}, f1 + f2)
        self.assertGreaterEqual(self.counts().get("ARC", 0), 1)
        # chamfer
        c1 = self.add("line", start=[2000, 0], end=[3000, 0]); c2 = self.add("line", start=[2000, 0], end=[2000, 1000])
        before_lines = self.counts().get("LINE", 0)
        self.run_tool("mod_chamfer", {"d1": 100, "d2": 100}, c1 + c2)
        self.assertEqual(self.counts().get("LINE", 0), before_lines + 1)
        # trim and extend
        target = self.add("line", start=[0, 2000], end=[1000, 2000]); self.add("line", start=[500, 1900], end=[500, 2100])
        self.run_tool("mod_trim", {"pick_x": 900, "pick_y": 2000}, target)
        ent = self.cad._load(self.did).entitydb.get(target[0])
        self.assertAlmostEqual(ent.dxf.start.x, 500, delta=0.01)
        target2 = self.add("line", start=[0, 3000], end=[300, 3000]); self.add("line", start=[500, 2800], end=[500, 3200])
        self.run_tool("mod_extend", {"which": "end"}, target2)
        ent2 = self.cad._load(self.did).entitydb.get(target2[0])
        self.assertAlmostEqual(ent2.dxf.end.x, 500, delta=0.01)
        # offset, array, join, reverse, lineweight, linetype, dedupe
        base = self.add("circle", center=[100, 100], radius=20)
        r = self.run_tool("mod_offset", {"distance": 10}, base); self.assertEqual(len(r["handles"]), 1)
        r = self.run_tool("mod_array_rect", {"rows": 2, "cols": 2, "row_spacing": 20, "col_spacing": 20}, base); self.assertEqual(len(r["handles"]), 3)
        r = self.run_tool("mod_array_polar", {"count": 4, "angle": 360, "cx": 0, "cy": 0}, base); self.assertEqual(len(r["handles"]), 3)
        l1 = self.add("line", start=[1000, 1000], end=[1100, 1000]); l2 = self.add("line", start=[1100, 1000], end=[1100, 1200]); l3 = self.add("line", start=[1100, 1200], end=[1000, 1200])
        r = self.run_tool("mod_join", {}, l1 + l2 + l3); self.assertEqual(len(r["handles"]), 1)
        self.run_tool("mod_reverse", {}, r["handles"])
        self.run_tool("mod_lineweight", {"lineweight": "35"}, base)
        self.run_tool("mod_linetype_toggle", {}, base)
        d1 = self.add("line", start=[1500, 1500], end=[1700, 1500]); d2 = self.add("line", start=[1700, 1500], end=[1500, 1500])
        self.run_tool("mod_dedupe", {}, d1 + d2)
        # align / distribute
        a1 = self.add("circle", center=[0, 500], radius=10); a2 = self.add("circle", center=[150, 650], radius=10); a3 = self.add("circle", center=[300, 800], radius=10)
        self.run_tool("mod_align", {"mode": "bottom"}, a1 + a2 + a3)
        self.run_tool("mod_distribute", {"direction": "horizontal"}, a1 + a2 + a3)
        # hatch on closed polyline
        self.run_tool("mod_draw_rect", {"x1": 4000, "y1": 0, "x2": 5000, "y2": 1000})
        rect = [e["id"] for e in self.cad.scene(self.did)["entities"] if e["type"] == "LWPOLYLINE" and e["bbox"][0] == 4000][0]
        r = self.run_tool("blk_hatch", {"pattern": "ANSI31", "scale": 50}, [rect]); self.assertEqual(len(r["handles"]), 1)
        self.assertGreaterEqual(self.counts().get("HATCH", 0), 1)

    def test_layers_queries_text_table_blocks_annotations(self):
        self.cad.layer_op(self.did, "add", {"name": "TMP_MERGE", "color": "#336699"})
        h = self.add("line", start=[0, 0], end=[100, 0], layer="TMP_MERGE")
        self.cad.layer_op(self.did, "update", {"name": "A-WALL", "visible": True})
        self.run_tool("layer_save")
        self.run_tool("layer_off_others", layer="A-WALL")
        self.assertFalse(next(l for l in self.cad.scene(self.did)["layers"] if l["name"] == "TMP_MERGE")["visible"])
        self.run_tool("layer_on_all"); self.run_tool("layer_mono"); self.run_tool("layer_color_restore")
        self.run_tool("layer_merge", {"source": "TMP_MERGE"}, layer="A-ANNO")
        self.assertFalse(any(l["name"] == "TMP_MERGE" for l in self.cad.scene(self.did)["layers"]))
        self.assertTrue(any(e["id"] == h[0] and e["layer"] == "A-ANNO" for e in self.cad.scene(self.did)["entities"]))
        self.run_tool("layer_restore")
        # text, table, style, replace
        self.assertTrue(self.run_tool("q_table", {"x": 0, "y": 0, "data": "编号,名称,数量\n1,门,2\n2,窗,1"})["ok"])
        self.run_tool("q_text_replace", {"find": "门", "replace": "门扇"})
        self.assertTrue(any("门扇" in e["label"] for e in self.cad.scene(self.did)["entities"] if e["type"] == "TEXT"))
        self.run_tool("q_text_height", {"height": 150}, [e["id"] for e in self.cad.scene(self.did)["entities"] if e["type"] == "TEXT"][:2])
        self.assertTrue(self.run_tool("q_text_style", {"name": "MOH-CN"})["ok"])
        self.assertTrue(self.run_tool("q_dim_style", {"name": "MOH-100"})["ok"])
        q = self.run_tool("q_query"); self.assertGreater(q["result"]["entities"], 5)
        s = self.run_tool("q_select", {"type": "TEXT"}); self.assertTrue(s["select_result"] and s["handles"])
        # room area
        room = self.add("rect", x1=0, y1=5000, x2=4000, y2=8000)
        r = self.run_tool("arch_room_label", {"name": "客厅"}, room); self.assertAlmostEqual(r["result"]["area_m2"], 12.0, delta=0.01)
        self.assertTrue(self.run_tool("arch_room_outline", {}, room)["ok"])
        self.assertTrue(self.run_tool("arch_arch_count")["ok"])
        # annotations
        for tid in ("an_coord", "an_level", "an_callout", "an_cloud", "an_break", "an_sym_axis", "an_north", "an_windrose", "an_index"):
            self.assertTrue(self.run_tool(tid)["ok"], tid)
        c = self.add("circle", center=[100, 100], radius=300)
        self.assertTrue(self.run_tool("an_radius", {"mode": "diameter"}, c)["ok"])
        l1 = self.add("line", start=[0, 9000], end=[1000, 9000]); l2 = self.add("line", start=[0, 9000], end=[800, 9600])
        self.assertTrue(self.run_tool("an_angle", {}, l1 + l2)["ok"])
        self.assertTrue(self.run_tool("an_bboxdim", {}, c)["ok"])
        # block define/list/insert/replace/rename
        self.assertTrue(self.run_tool("blk_define", {"name": "MOH_TEST_BLK"}, c)["ok"])
        lst = self.run_tool("blk_list"); self.assertIn("MOH_TEST_BLK", lst["result"]["blocks"])
        self.assertTrue(self.run_tool("blk_insert", {"name": "MOH_TEST_BLK", "x": 500, "y": 500})["ok"])
        self.assertTrue(self.run_tool("blk_rename", {"old": "MOH_TEST_BLK", "new": "MOH_RENAMED"})["ok"])
        self.assertTrue(self.run_tool("blk_replace_text", {"find": "门", "replace": "门"})["ok"])

    def test_http_toolbox_routes(self):
        httpd = server.build_server(ROOT, "127.0.0.1", 0, str(self.root / "srv"))
        try:
            app = httpd.app
            st, cat, _ = app.api("GET", "/api/cad/tools", {}, None, {})
            self.assertEqual(st, 200); self.assertGreaterEqual(cat["count"], 80)
            st, doc, _ = app.api("POST", "/api/cad/new", {}, {"title": "HTTP CAD"}, {})
            did = doc["document"]["document"]["id"]
            st, res, _ = app.api("POST", f"/api/cad/docs/{did}/tool", {}, {"tool": "arch_axis_grid", "params": {"x_count": 2, "y_count": 2}}, {})
            self.assertEqual(st, 200); self.assertGreater(res["scene"]["entity_total"], 4)
            st, res, _ = app.api("POST", f"/api/cad/docs/{did}/tool", {}, {"tool": "mod_draw_rect", "params": {"x1": 0, "y1": 0, "x2": 3000, "y2": 2000}}, {})
            self.assertEqual(st, 200)
        finally:
            httpd.server_close()


if __name__ == "__main__":
    unittest.main()
