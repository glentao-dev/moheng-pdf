"""墨衡 PDF 6.3 · 二维图纸到三维建筑体量（本地几何重建）。

按 CAD 图层语义（墙/柱/门窗/楼板/屋顶/建筑基底）把闭合多段线挤出为三维网格，
输出浏览器 Canvas 可渲染的 JSON，并导出 OBJ / STL / glTF 2.0。它是体量重建，
不做三维布尔开洞或结构计算；适合方案体量、碰撞初筛与下游建模。
"""
from __future__ import annotations

from pathlib import Path
from typing import Any
import base64
import json
import math
import struct

import ezdxf
from ezdxf import bbox as ezbbox

from .core import DocumentError, safe_name


PALETTE = {
    "wall": "#d8cfbf", "massing": "#cdbfa8", "column": "#b08a6a", "slab": "#8e918d",
    "door": "#84583b", "window": "#72b6d2", "roof": "#9b5040", "footprint": "#d8cfbf",
}


def _layer_kind(name: str) -> str:
    raw = str(name or "")
    s = raw.lower()
    if "wall" in s and ("center" in s or "中心" in raw):
        return "wall_center"
    if "墙" in raw or "wall" in s:
        return "wall"
    if "柱" in raw or "col" in s:
        return "column"
    if "门" in raw or "door" in s:
        return "door"
    if "窗" in raw or "window" in s:
        return "window"
    if "屋顶" in raw or "roof" in s:
        return "roof"
    if "楼板" in raw or "slab" in s or "floor" in s:
        return "slab"
    if "footprint" in s or "基底" in raw or "建筑轮廓" in raw:
        return "footprint"
    if "房间" in raw or "room" in s:
        return "room"
    return "other"


def _poly_pts(ent):
    try:
        if ent.dxftype() == "LWPOLYLINE":
            return [(float(x), float(y)) for x, y in ent.get_points("xy")]
        if ent.dxftype() in ("POLYLINE",):
            return [(float(v.dxf.location.x), float(v.dxf.location.y)) for v in ent.vertices]
        if ent.dxftype() == "CIRCLE":
            c, r = ent.dxf.center, float(ent.dxf.radius)
            return [(float(c.x) + r * math.cos(i * math.pi / 12), float(c.y) + r * math.sin(i * math.pi / 12)) for i in range(24)]
    except Exception:
        return []
    return []


def _closed(ent):
    t = ent.dxftype()
    if t == "CIRCLE":
        return True
    if t == "LWPOLYLINE":
        return bool(ent.closed)
    if t == "POLYLINE":
        return bool(ent.is_closed)
    return False


def _area(pts):
    if len(pts) < 3:
        return 0.0
    return 0.5 * sum(pts[i][0] * pts[(i + 1) % len(pts)][1] - pts[(i + 1) % len(pts)][0] * pts[i][1] for i in range(len(pts)))


def _clean_poly(pts):
    out = []
    for x, y in pts:
        if not out or math.hypot(x - out[-1][0], y - out[-1][1]) > 1e-7:
            out.append((float(x), float(y)))
    if len(out) > 1 and math.hypot(out[0][0] - out[-1][0], out[0][1] - out[-1][1]) < 1e-7:
        out.pop()
    return out


def _triangulate(pts):
    """Ear clipping；返回顶点索引三角形，支持简单凹多边形。"""
    n = len(pts)
    if n < 3:
        return []
    orient = 1.0 if _area(pts) >= 0 else -1.0
    idx = list(range(n))
    tris = []
    guard = 0
    def cross(a, b, c):
        return ((pts[b][0] - pts[a][0]) * (pts[c][1] - pts[a][1]) - (pts[b][1] - pts[a][1]) * (pts[c][0] - pts[a][0])) * orient
    def inside(p, a, b, c):
        d1 = ((pts[b][0]-pts[a][0])*(pts[p][1]-pts[a][1]) - (pts[b][1]-pts[a][1])*(pts[p][0]-pts[a][0])) * orient
        d2 = ((pts[c][0]-pts[b][0])*(pts[p][1]-pts[b][1]) - (pts[c][1]-pts[b][1])*(pts[p][0]-pts[b][0])) * orient
        d3 = ((pts[a][0]-pts[c][0])*(pts[p][1]-pts[c][1]) - (pts[a][1]-pts[c][1])*(pts[p][0]-pts[c][0])) * orient
        return d1 >= -1e-9 and d2 >= -1e-9 and d3 >= -1e-9
    while len(idx) > 3 and guard < n * n + 10:
        guard += 1
        ear = False
        for k in range(len(idx)):
            ia, ib, ic = idx[k - 1], idx[k], idx[(k + 1) % len(idx)]
            if cross(ia, ib, ic) <= 1e-9:
                continue
            if any(inside(j, ia, ib, ic) for j in idx if j not in (ia, ib, ic)):
                continue
            tris.append((ia, ib, ic)); idx.pop(k); ear = True; break
        if not ear:
            break
    if len(idx) == 3:
        tris.append((idx[0], idx[1], idx[2]))
    elif len(idx) > 3:
        for k in range(1, len(idx) - 1):
            tris.append((idx[0], idx[k], idx[k + 1]))
    return tris


def _add_prism(meshes, name, kind, layer, pts, z0, z1, color=None, cap=True):
    pts = _clean_poly(pts)
    if len(pts) < 3 or abs(_area(pts)) < 1e-7:
        return
    n = len(pts)
    verts = [[round(x, 4), round(y, 4), float(z0)] for x, y in pts] + [[round(x, 4), round(y, 4), float(z1)] for x, y in pts]
    faces = []
    for i in range(n):
        j = (i + 1) % n
        faces.append([i, j, j + n]); faces.append([i, j + n, i + n])
    if cap:
        top = _triangulate(pts)
        for a, b, c in top:
            faces.append([a + n, b + n, c + n]); faces.append([c, b, a])
    meshes.append({"name": name, "kind": kind, "layer": layer, "color": color or PALETTE.get(kind, "#b9b1a5"),
                   "vertices": verts, "faces": faces})


def _pyramid(meshes, name, kind, layer, pts, z0, height, color=None):
    pts = _clean_poly(pts)
    if len(pts) < 3:
        return
    cx = sum(p[0] for p in pts) / len(pts); cy = sum(p[1] for p in pts) / len(pts); n = len(pts)
    verts = [[round(x, 4), round(y, 4), float(z0)] for x, y in pts] + [[round(cx, 4), round(cy, 4), float(z0 + height)]]
    faces = [[i, (i + 1) % n, n] for i in range(n)]
    meshes.append({"name": name, "kind": kind, "layer": layer, "color": color or PALETTE.get(kind, "#9b5040"),
                   "vertices": verts, "faces": faces})


def build_model(doc, options: dict | None = None) -> dict:
    opt = options if isinstance(options, dict) else {}
    wall_h = max(200.0, float(opt.get("wall_height") if opt.get("wall_height") is not None else 3000.0))
    col_h = max(100.0, float(opt.get("column_height") if opt.get("column_height") is not None else wall_h))
    slab_t = max(10.0, float(opt.get("slab_thickness") if opt.get("slab_thickness") is not None else 150.0))
    roof_h = max(100.0, float(opt.get("roof_height") if opt.get("roof_height") is not None else 1500.0))
    roof_mode = str(opt.get("roof") or "auto").lower()
    slab_mode = str(opt.get("slab") or "auto").lower()
    door_h = min(wall_h * 0.75, 2100.0 if wall_h >= 2800 else wall_h * 0.72)
    win_z = min(900.0, wall_h * 0.28); win_h = min(1500.0, wall_h * 0.45)
    meshes = []
    walls, columns, doors, windows, roofs, slabs, footprints, rooms = [], [], [], [], [], [], [], []
    for ent in doc.modelspace():
        try:
            layer = str(getattr(ent.dxf, "layer", "0") or "0")
            kind = _layer_kind(layer)
            if kind == "other":
                continue
            pts = _poly_pts(ent)
            if kind == "wall" and _closed(ent):
                walls.append((layer, pts, ent.dxftype()))
            elif kind == "column" and _closed(ent):
                columns.append((layer, pts))
            elif kind == "door" and _closed(ent):
                doors.append((layer, pts))
            elif kind == "window" and _closed(ent):
                windows.append((layer, pts))
            elif kind == "roof" and _closed(ent):
                roofs.append((layer, pts))
            elif kind == "slab" and _closed(ent):
                slabs.append((layer, pts))
            elif kind == "footprint" and _closed(ent):
                footprints.append((layer, pts))
            elif kind == "room" and _closed(ent):
                rooms.append((layer, pts)); slabs.append((layer, pts))
        except Exception:
            continue
    if not walls and not footprints and not columns:
        # 没有专用建筑图层时，尝试把最大的闭合多段线作为建筑基底体量。
        cands = []
        for ent in doc.modelspace():
            if _closed(ent):
                pts = _poly_pts(ent)
                if len(pts) >= 3 and abs(_area(pts)) > 1.0:
                    cands.append((abs(_area(pts)), str(getattr(ent.dxf, "layer", "0")), pts))
        if cands:
            cands.sort(key=lambda x: x[0], reverse=True)
            footprints.append((cands[0][1], cands[0][2]))
    if not walls and not footprints and not columns:
        raise DocumentError("图纸中未找到可挤出的闭合墙体/柱/建筑基底；请先在图层 A-WALL/A-COLS/A-FOOTPRINT 绘制闭合多段线")
    for layer, pts, _ in walls:
        _add_prism(meshes, "Wall", "wall", layer, pts, 0.0, wall_h)
    for layer, pts in columns:
        _add_prism(meshes, "Column", "column", layer, pts, 0.0, col_h)
    for layer, pts in doors:
        _add_prism(meshes, "Door", "door", layer, pts, 0.0, door_h)
    for layer, pts in windows:
        _add_prism(meshes, "Window", "window", layer, pts, win_z, min(wall_h, win_z + win_h))
    if not walls and footprints:
        for layer, pts in footprints:
            _add_prism(meshes, "Massing", "massing", layer, pts, 0.0, wall_h)
    # 楼板：优先房间/楼板/基底轮廓，否则使用墙体外包矩形
    slab_polys = list(slabs) if (slabs or rooms) else []
    if not slab_polys and footprints:
        slab_polys = list(footprints)
    if slab_mode != "none" and slab_polys:
        for layer, pts in slab_polys[:80]:
            _add_prism(meshes, "Slab", "slab", layer, _offset_outline(pts, 150.0), -slab_t, 0.0)
    elif slab_mode != "none" and walls:
        bb = _walls_bbox(walls)
        if bb:
            x0, y0, x1, y1 = bb
            _add_prism(meshes, "Slab", "slab", "A-SLAB", [(x0-150,y0-150),(x1+150,y0-150),(x1+150,y1+150),(x0-150,y1+150)], -slab_t, 0.0)
    # 屋顶
    if roof_mode != "none":
        roof_polys = roofs or footprints or ([([p for _, p, _ in walls[:1]][0], _w[1]) for _w in []] if False else [])
        if not roof_polys and walls:
            bb = _walls_bbox(walls)
            if bb:
                x0, y0, x1, y1 = bb; roof_polys = [("A-ROOF", [(x0-250,y0-250),(x1+250,y0-250),(x1+250,y1+250),(x0-250,y1+250)])]
        for layer, pts in roof_polys[:60]:
            _pyramid(meshes, "Roof", "roof", layer, _offset_outline(pts, 250.0), wall_h, roof_h)
    if not meshes:
        raise DocumentError("没有可生成的三维网格")
    # 统计
    xs = [v[0] for m in meshes for v in m["vertices"]]; ys = [v[1] for m in meshes for v in m["vertices"]]; zs = [v[2] for m in meshes for v in m["vertices"]]
    stats = {"walls": len(walls), "columns": len(columns), "doors": len(doors), "windows": len(windows), "roofs": len(roofs or (footprints if roof_mode != "none" else [])),
             "slabs": len(slabs or rooms), "massing": 0 if walls else len(footprints), "meshes": len(meshes),
             "vertices": sum(len(m["vertices"]) for m in meshes), "triangles": sum(len(m["faces"]) for m in meshes),
             "wall_height": wall_h, "roof_height": roof_h, "slab_thickness": slab_t,
             "bbox": [round(min(xs), 2), round(min(ys), 2), round(min(zs), 2), round(max(xs), 2), round(max(ys), 2), round(max(zs), 2)],
             "note": "体量为图层挤出近似：门窗作为独立面板，不做布尔扣洞；复杂屋顶/幕墙为示意体量。"}
    return {"ok": True, "meshes": meshes, "stats": stats, "palette": PALETTE}


def _walls_bbox(walls):
    xs = [x for _, pts, _ in walls for x, y in pts]; ys = [y for _, pts, _ in walls for x, y in pts]
    if not xs or not ys:
        return None
    return min(xs), min(ys), max(xs), max(ys)


def _offset_outline(pts, d):
    """简单外扩：以质心缩放（适配矩形/凸体量）；不是结构级偏移。"""
    pts = _clean_poly(pts)
    if len(pts) < 3:
        return pts
    cx = sum(p[0] for p in pts) / len(pts); cy = sum(p[1] for p in pts) / len(pts)
    xs = [p[0] for p in pts]; ys = [p[1] for p in pts]; rx = max(1.0, (max(xs) - min(xs)) / 2); ry = max(1.0, (max(ys) - min(ys)) / 2)
    sx = (rx + d) / rx; sy = (ry + d) / ry
    return [(cx + (x - cx) * sx, cy + (y - cy) * sy) for x, y in pts]


def build_model_from_path(path: str | Path, options: dict | None = None) -> dict:
    path = Path(path)
    try:
        doc = ezdxf.readfile(str(path))
    except Exception as first:
        try:
            doc, _ = ezdxf.recover.readfile(str(path))
        except Exception:
            raise DocumentError("DXF 解析失败：" + str(first))
        if doc is None:
            raise DocumentError("DXF 解析失败：" + str(first))
    return build_model(doc, options)


def _iter_world(model):
    for mesh in model.get("meshes", []):
        vs = mesh.get("vertices") or []
        for face in mesh.get("faces") or []:
            yield mesh, [vs[i] for i in face]


def export_obj(model: dict, out: str | Path) -> dict:
    out = Path(out); out.parent.mkdir(parents=True, exist_ok=True); lines = ["# Moheng PDF CAD 2D->3D massing", "o MohPDF_Building"]
    base = 1
    for m in model.get("meshes", []):
        lines.append(f"g {m.get('name','mesh')}_{m.get('layer','0')}")
        for x, y, z in m["vertices"]:
            lines.append(f"v {x:.5f} {y:.5f} {z:.5f}")
        for f in m["faces"]:
            lines.append("f " + " ".join(str(base + i) for i in f))
        base += len(m["vertices"])
    out.write_text("\n".join(lines) + "\n", encoding="utf-8")
    return {"ok": True, "format": "obj", "output": str(out.resolve()), "bytes": out.stat().st_size, "triangles": model["stats"]["triangles"]}


def export_stl(model: dict, out: str | Path) -> dict:
    out = Path(out); out.parent.mkdir(parents=True, exist_ok=True); lines = ["solid MohPDF_Building"]
    n = 0
    for mesh, tri in _iter_world(model):
        if len(tri) != 3: continue
        a, b, c = tri
        ux, uy, uz = b[0]-a[0], b[1]-a[1], b[2]-a[2]; vx, vy, vz = c[0]-a[0], c[1]-a[1], c[2]-a[2]
        nx, ny, nz = uy*vz - uz*vy, uz*vx - ux*vz, ux*vy - uy*vx; ln = math.sqrt(nx*nx + ny*ny + nz*nz) or 1.0
        lines.append(f" facet normal {nx/ln:.6g} {ny/ln:.6g} {nz/ln:.6g}\n  outer loop")
        for p in tri: lines.append(f"   vertex {p[0]:.5f} {p[1]:.5f} {p[2]:.5f}")
        lines.append("  endloop\n endfacet"); n += 1
    lines.append(f"endsolid MohPDF_Building")
    out.write_text("\n".join(lines) + "\n", encoding="utf-8")
    return {"ok": True, "format": "stl", "output": str(out.resolve()), "bytes": out.stat().st_size, "triangles": n}


def export_gltf(model: dict, out: str | Path) -> dict:
    """glTF 2.0：单 mesh，多材质 primitive，COLOR_0 逐顶点颜色（内嵌缓冲）。"""
    out = Path(out); out.parent.mkdir(parents=True, exist_ok=True)
    by_color: dict[str, list] = {}
    for m in model.get("meshes", []):
        col = m.get("color") or "#b9b1a5"; by_color.setdefault(col, []).append(m)
    def rgb(hexc):
        s = str(hexc).lstrip("#"); return [int(s[i:i+2], 16) / 255.0 for i in (0, 2, 4)] if len(s) == 6 else [0.7, 0.65, 0.55]
    primitives = []; chunks = []; views = []; accessors = []; offset = 0; pos_min = [1e30, 1e30, 1e30]; pos_max = [-1e30, -1e30, -1e30]
    def add_view(data: bytes, target: int, stride: int | None = None):
        nonlocal offset
        while offset % 4: chunks.append(b"\x00"); offset += 1
        start = offset; chunks.append(data); offset += len(data)
        v = {"buffer": 0, "byteOffset": start, "byteLength": len(data), "target": target}
        if stride: v["byteStride"] = stride
        views.append(v); return len(views) - 1
    for hexc, meshes in by_color.items():
        verts = []; faces = []
        for m in meshes:
            base = len(verts); verts.extend(m["vertices"]); faces.extend([[base + i for i in f] for f in m["faces"]])
        if not faces: continue
        pos = b"".join(struct.pack("<fff", *v) for v in verts)
        col = rgb(hexc); cols = b"".join(struct.pack("<fff", *col) for _ in verts)
        idx = b"".join(struct.pack("<I", i) for f in faces for i in f)
        for v in verts:
            for k in range(3): pos_min[k] = min(pos_min[k], v[k]); pos_max[k] = max(pos_max[k], v[k])
        vp = add_view(pos, 34962); vc = add_view(cols, 34962); vi = add_view(idx, 34963)
        ap = len(accessors); accessors.append({"bufferView": vp, "componentType": 5126, "count": len(verts), "type": "VEC3", "min": [round(v, 4) for v in pos_min], "max": [round(v, 4) for v in pos_max]})
        ac = len(accessors); accessors.append({"bufferView": vc, "componentType": 5126, "count": len(verts), "type": "VEC3"})
        ai = len(accessors); accessors.append({"bufferView": vi, "componentType": 5125, "count": sum(len(f) for f in faces), "type": "SCALAR"})
        primitives.append({"attributes": {"POSITION": ap, "COLOR_0": ac}, "indices": ai, "mode": 4})
    buf = b"".join(chunks)
    gltf = {"asset": {"version": "2.0", "generator": "Moheng PDF CAD 3D 6.3"},
            "scene": 0, "scenes": [{"nodes": [0]}], "nodes": [{"mesh": 0, "name": "BuildingMassing"}],
            "meshes": [{"name": "BuildingMassing", "primitives": primitives}],
            "buffers": [{"byteLength": len(buf), "uri": "data:application/octet-stream;base64," + base64.b64encode(buf).decode("ascii")}],
            "bufferViews": views, "accessors": accessors}
    out.write_text(json.dumps(gltf, ensure_ascii=False), encoding="utf-8")
    return {"ok": True, "format": "gltf", "output": str(out.resolve()), "bytes": out.stat().st_size, "triangles": model["stats"]["triangles"]}


def export_model(model: dict, fmt: str, out_dir: str | Path, stem: str = "building-model") -> dict:
    fmt = str(fmt or "gltf").lower()
    if fmt not in ("obj", "stl", "gltf"): raise DocumentError("3D 导出格式支持 obj / stl / gltf")
    out_dir = Path(out_dir); out_dir.mkdir(parents=True, exist_ok=True)
    out = out_dir / f"{safe_name(stem, 'building')}.{fmt}"
    if fmt == "obj": return export_obj(model, out)
    if fmt == "stl": return export_stl(model, out)
    return export_gltf(model, out)


__all__ = ["build_model", "build_model_from_path", "export_model", "export_obj", "export_stl", "export_gltf"]
