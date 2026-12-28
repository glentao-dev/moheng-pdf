"""墨衡 PDF 6.2 · 深度 CAD / 建筑工具箱。

按中望建筑功能树重新组织的本地 CAD 工具注册表：图层控制、几何修改、查询测量、
文字表格、标注符号、轴网墙柱、门窗房间、楼梯屋顶、场地布置、图块图案与防火示意。
所有操作都落到标准 DXF 实体/图层，由 ezdxf 读回；未复制任何商业 CAD 源码。
"""
from __future__ import annotations

from math import atan2, cos, degrees, hypot, radians, sin, tan, pi
from typing import Any, Callable
import json
import re

import ezdxf
from ezdxf import bbox as ezbbox
from ezdxf.enums import TextEntityAlignment
from ezdxf.math import Matrix44

from .cad import _layer_ensure, _parse_hex
from .core import DocumentError

TOOLS: dict[str, dict[str, Any]] = {}
_ORDER: list[str] = []


def _p(**kw):
    return kw


def tool(tid: str, group: str, label: str, hint: str = "", params: list[dict] | None = None,
         needs_selection: bool = False, select_result: bool = False, mutates: bool = True):
    def deco(fn: Callable[[dict], dict]):
        TOOLS[tid] = {"id": tid, "group": group, "label": label, "hint": hint, "params": params or [],
                      "needs_selection": bool(needs_selection), "select_result": bool(select_result), "mutates": bool(mutates), "fn": fn}
        _ORDER.append(tid)
        return fn
    return deco


def catalog() -> dict:
    groups: list[str] = []
    cmds = []
    for tid in _ORDER:
        t = TOOLS[tid]
        if t["group"] not in groups:
            groups.append(t["group"])
        cmds.append({k: t[k] for k in ("id", "group", "label", "hint", "params", "needs_selection", "select_result", "mutates")})
    return {"ok": True, "groups": groups, "commands": cmds, "count": len(cmds)}


def _n(p, k, d=0.0):
    try:
        return float(p.get(k, d))
    except (TypeError, ValueError):
        return float(d)


def _i(p, k, d=0):
    return max(-100000, min(100000, int(round(_n(p, k, d)))))


def _pt(text, default=(0.0, 0.0)):
    if isinstance(text, (list, tuple)) and len(text) >= 2:
        return float(text[0]), float(text[1])
    m = re.findall(r"-?\d+(?:\.\d+)?", str(text or ""))
    if len(m) >= 2:
        return float(m[0]), float(m[1])
    return float(default[0]), float(default[1])


def _pts(text):
    out = []
    for seg in re.split(r"[;\n]+", str(text or "")):
        p = re.findall(r"-?\d+(?:\.\d+)?", seg)
        if len(p) >= 2:
            out.append((float(p[0]), float(p[1])))
    return out


def _layer(doc, name, color=7):
    return _layer_ensure(doc, name, color)


def _text(msp, doc, text, x, y, h=2.5, layer="A-ANNO", rotation=0.0, align="left", color=7):
    _layer(doc, layer, color)
    ent = msp.add_text(str(text), dxfattribs={"layer": layer, "height": max(0.05, h), "rotation": rotation, "insert": (x, y)})
    if align == "center":
        ent.set_placement((x, y), align=TextEntityAlignment.MIDDLE_CENTER)
    return ent


def _line(msp, doc, a, b, layer="0", **attrib):
    _layer(doc, layer)
    return msp.add_line((float(a[0]), float(a[1])), (float(b[0]), float(b[1])), dxfattribs={"layer": layer, **attrib})


def _poly(msp, doc, pts, layer="0", closed=False, **attrib):
    _layer(doc, layer)
    return msp.add_lwpolyline([(float(x), float(y)) for x, y in pts], close=bool(closed), dxfattribs={"layer": layer, **attrib})


def _arc(msp, doc, c, r, a0, a1, layer="0"):
    _layer(doc, layer)
    return msp.add_arc((float(c[0]), float(c[1])), max(1e-6, abs(float(r))), float(a0), float(a1), dxfattribs={"layer": layer})


def _circle(msp, doc, c, r, layer="0"):
    _layer(doc, layer)
    return msp.add_circle((float(c[0]), float(c[1])), max(1e-6, abs(float(r))), dxfattribs={"layer": layer})


def _rotate_pt(p, origin, deg):
    a = radians(deg); c, s = cos(a), sin(a); x, y = p[0] - origin[0], p[1] - origin[1]
    return origin[0] + x * c - y * s, origin[1] + x * s + y * c


def _poly_area(pts):
    if len(pts) < 3:
        return 0.0
    return 0.5 * sum(pts[i][0] * pts[(i + 1) % len(pts)][1] - pts[(i + 1) % len(pts)][0] * pts[i][1] for i in range(len(pts)))


def _poly_centroid(pts):
    if not pts:
        return 0.0, 0.0
    a = _poly_area(pts)
    if abs(a) < 1e-9:
        return sum(p[0] for p in pts) / len(pts), sum(p[1] for p in pts) / len(pts)
    cx = cy = 0.0
    for i in range(len(pts)):
        x0, y0 = pts[i]; x1, y1 = pts[(i + 1) % len(pts)]; f = x0 * y1 - x1 * y0
        cx += (x0 + x1) * f; cy += (y0 + y1) * f
    return cx / (6 * a), cy / (6 * a)


def _poly_points(ent):
    if ent is None or ent.dxftype() != "LWPOLYLINE":
        return []
    return [(float(x), float(y)) for x, y in ent.get_points("xy")]


def _closed(ent):
    return ent is not None and ent.dxftype() == "LWPOLYLINE" and bool(ent.closed) and len(_poly_points(ent)) >= 3


def _bbox(ent):
    try:
        e = ezbbox.extents([ent], fast=True)
        return (float(e.extmin.x), float(e.extmin.y), float(e.extmax.x), float(e.extmax.y)) if e.has_data else None
    except Exception:
        return None


def _translate(ent, dx, dy):
    ent.transform(Matrix44.translate(dx, dy, 0))


def _copy_ent(msp, ent, matrix=None):
    dup = ent.copy(); msp.add_entity(dup)
    if matrix is not None:
        try:
            dup.transform(matrix)
        except Exception:
            pass
    return dup


def _ent_points_for_offset(ent):
    t = ent.dxftype()
    if t in ("LWPOLYLINE",):
        return _poly_points(ent)
    return []


def _offset_poly(pts, dist, closed=True):
    n = len(pts)
    if n < 2 or abs(dist) < 1e-9:
        return list(pts)
    sign = 1.0 if _poly_area(pts) >= 0 else -1.0
    edges = []
    count = n if closed else n - 1
    for i in range(count):
        a, b = pts[i], pts[(i + 1) % n]
        dx, dy = b[0] - a[0], b[1] - a[1]; ln = hypot(dx, dy) or 1.0
        # CCW 闭合曲线向外法线为 (dy,-dx)
        nx, ny = sign * dy / ln, -sign * dx / ln
        edges.append(((a[0] + nx * dist, a[1] + ny * dist), (b[0] + nx * dist, b[1] + ny * dist)))
    out = []
    for i in range(n):
        if closed:
            prev = edges[(i - 1) % count]; cur = edges[i]
        else:
            if i == 0:
                out.append(edges[0][0]); continue
            if i == n - 1:
                out.append(edges[-1][1]); continue
            prev = edges[i - 1]; cur = edges[i]
        inter = _line_inter(prev[0], prev[1], cur[0], cur[1], False)
        out.append(inter[0] if inter else cur[0])
    return out


def _line_inter(a, b, c, d, segments=True):
    rx, ry = b[0] - a[0], b[1] - a[1]; sx, sy = d[0] - c[0], d[1] - c[1]
    den = rx * sy - ry * sx
    if abs(den) < 1e-12:
        return None
    qx, qy = c[0] - a[0], c[1] - a[1]
    t = (qx * sy - qy * sx) / den; u = (qx * ry - qy * rx) / den
    if segments and not (-1e-8 <= t <= 1 + 1e-8 and -1e-8 <= u <= 1 + 1e-8):
        return None
    return (a[0] + rx * t, a[1] + ry * t), t, u


def _line_ends(ent):
    if ent.dxftype() == "LINE":
        s, e = ent.dxf.start, ent.dxf.end
        return (float(s.x), float(s.y)), (float(e.x), float(e.y))
    return None


def _set_line(ent, a, b):
    ent.dxf.start = (float(a[0]), float(a[1]), 0); ent.dxf.end = (float(b[0]), float(b[1]), 0)


def _sel(ctx, min_count=1):
    es = ctx["selected"]
    if len(es) < min_count:
        raise DocumentError(f"该工具需要先选择至少 {min_count} 个实体")
    return es


def _ret(handles=None, message="", result=None, meta=None, select_result=False):
    return {"handles": list(handles or []), "message": message, "result": result or {}, "meta": meta or {}, "select_result": select_result}


def _layer_state(doc):
    out = []
    for l in doc.layers:
        out.append({"name": str(l.dxf.name), "color": int(l.color), "rgb": list(l.rgb) if l.rgb is not None else None,
                    "linetype": str(getattr(l.dxf, "linetype", "Continuous")), "lineweight": int(getattr(l.dxf, "lineweight", -3)),
                    "on": l.is_on(), "frozen": l.is_frozen(), "locked": l.is_locked()})
    return out


def _apply_layer_state(doc, state, colors_only=False):
    n = 0
    for item in state or []:
        try:
            l = doc.layers.get(item["name"])
        except Exception:
            continue
        try:
            if item.get("rgb") is not None:
                l.rgb = tuple(item["rgb"])
            else:
                try: l.rgb = None
                except Exception: pass
                l.color = int(item.get("color", 7))
            if not colors_only:
                l.dxf.linetype = item.get("linetype", "Continuous"); l.dxf.lineweight = int(item.get("lineweight", -3))
                (l.on() if item.get("on", True) else l.off()); (l.thaw() if not item.get("frozen") else l.freeze()); (l.lock() if item.get("locked") else l.unlock())
            n += 1
        except Exception:
            continue
    return n


# ───────────────── 图层控制 ─────────────────
def _target_layer(ctx):
    L = ctx["params"].get("layer") or ctx.get("active_layer") or "0"
    return ctx["doc"].layers.get(L)


@tool("layer_off", "图层控制", "关闭图层", "关闭当前绘图层", [])
def t_layer_off(ctx):
    l = _target_layer(ctx); l.off(); return _ret([], f"已关闭图层 {l.dxf.name}")


@tool("layer_off_others", "图层控制", "关闭其它", "只保留当前图层可见", [])
def t_layer_off_others(ctx):
    doc = ctx["doc"]; cur = _target_layer(ctx).dxf.name
    for l in doc.layers:
        if l.dxf.name != cur and l.dxf.name != "0": l.off()
    return _ret([], f"已关闭除 {cur} 外的图层")


@tool("layer_on_all", "图层控制", "打开图层 / 图层全开", "打开全部图层", [])
def t_layer_on_all(ctx):
    for l in ctx["doc"].layers: l.on()
    return _ret([], "已打开全部图层")


@tool("layer_toggle", "图层控制", "开关切换", "切换当前图层开关", [])
def t_layer_toggle(ctx):
    l = _target_layer(ctx); (l.off() if l.is_on() else l.on()); return _ret([], f"图层 {l.dxf.name} → {'关' if not l.is_on() else '开'}")


@tool("layer_freeze", "图层控制", "冻结图层", "", [])
def t_layer_freeze(ctx):
    l = _target_layer(ctx); l.freeze(); return _ret([], f"已冻结 {l.dxf.name}")


@tool("layer_freeze_others", "图层控制", "冻结其它", "", [])
def t_layer_freeze_others(ctx):
    cur = _target_layer(ctx).dxf.name
    for l in ctx["doc"].layers:
        if l.dxf.name != cur and l.dxf.name != "0": l.freeze()
    return _ret([], f"已冻结除 {cur} 外的图层")


@tool("layer_thaw_all", "图层控制", "解冻图层 / 全部解冻", "", [])
def t_layer_thaw_all(ctx):
    for l in ctx["doc"].layers: l.thaw()
    return _ret([], "已解冻全部图层")


@tool("layer_lock", "图层控制", "锁定图层", "", [])
def t_layer_lock(ctx):
    l = _target_layer(ctx); l.lock(); return _ret([], f"已锁定 {l.dxf.name}")


@tool("layer_lock_others", "图层控制", "锁定其它", "", [])
def t_layer_lock_others(ctx):
    cur = _target_layer(ctx).dxf.name
    for l in ctx["doc"].layers:
        if l.dxf.name != cur and l.dxf.name != "0": l.lock()
    return _ret([], f"已锁定除 {cur} 外的图层")


@tool("layer_unlock_all", "图层控制", "解锁图层 / 全部解锁", "", [])
def t_layer_unlock_all(ctx):
    for l in ctx["doc"].layers: l.unlock()
    return _ret([], "已解锁全部图层")


@tool("layer_save", "图层控制", "图层状态保存", "保存当前图层开关/冻结/锁定/颜色状态，供图层恢复使用", [], mutates=False)
def t_layer_save(ctx):
    return _ret([], "图层状态已保存", meta={"layer_state": _layer_state(ctx["doc"])})


@tool("layer_restore", "图层控制", "图层恢复", "恢复上次保存的图层状态", [])
def t_layer_restore(ctx):
    state = ctx["meta"].get("layer_state")
    if not state: raise DocumentError("尚未保存图层状态，请先运行「图层状态保存」")
    n = _apply_layer_state(ctx["doc"], state); return _ret([], f"已恢复 {n} 个图层状态")


@tool("layer_merge", "图层控制", "合并图层", "把其他图层合并到当前图层（0 与 Defpoints 保留）",
      [_p(key="source", label="仅合并指定图层（留空=合并其他全部）", type="text", default="")])
def t_layer_merge(ctx):
    doc = ctx["doc"]; target = _target_layer(ctx).dxf.name; src = str(ctx["params"].get("source") or "").strip()
    sources = [src] if src else [l.dxf.name for l in doc.layers if l.dxf.name not in (target, "0", "Defpoints")]
    n = 0
    for s in sources:
        if s == target or s not in doc.layers or s in ("0", "Defpoints"): continue
        for ent in list(doc.modelspace()):
            try:
                if ent.dxf.layer == s: ent.dxf.layer = target; n += 1
            except Exception: pass
        try: doc.layers.remove(s)
        except Exception: pass
    return _ret([], f"已把 {n} 个实体合并到图层 {target}")


@tool("layer_mono", "图层控制", "图变单色 / 图层变单色", "将全部图层颜色改为黑墨色（ACI 7）", [])
def t_layer_mono(ctx):
    for l in ctx["doc"].layers:
        try: l.rgb = None; l.color = 7
        except Exception: pass
    return _ret([], "全部图层已改为单色")


@tool("layer_color_restore", "图层控制", "颜色恢复", "恢复上次保存的图层颜色", [])
def t_layer_color_restore(ctx):
    state = ctx["meta"].get("layer_state")
    if not state: raise DocumentError("尚未保存图层状态，请先运行「图层状态保存」")
    n = _apply_layer_state(ctx["doc"], state, colors_only=True); return _ret([], f"已恢复 {n} 个图层颜色")


# ───────────────── 几何修改 ─────────────────
@tool("mod_move", "修改工具", "移动", "按 Δx/Δy 平移选中实体", [_p(key="dx", label="Δx", type="number", default=100), _p(key="dy", label="Δy", type="number", default=0)], True)
def t_mod_move(ctx):
    es = _sel(ctx); dx, dy = _n(ctx["params"], "dx"), _n(ctx["params"], "dy")
    for e in es: _translate(e, dx, dy)
    return _ret([str(e.dxf.handle) for e in es], f"已移动 {len(es)} 个实体")


@tool("mod_copy", "修改工具", "复制", "", [_p(key="dx", label="Δx", type="number", default=100), _p(key="dy", label="Δy", type="number", default=0)], True, True)
def t_mod_copy(ctx):
    es = _sel(ctx); dx, dy = _n(ctx["params"], "dx"), _n(ctx["params"], "dy"); hs = []
    for e in es:
        d = _copy_ent(ctx["msp"], e, Matrix44.translate(dx, dy, 0)); hs.append(str(d.dxf.handle))
    return _ret(hs, f"已复制 {len(hs)} 个实体")


@tool("mod_rotate", "修改工具", "旋转", "", [_p(key="angle", label="角度 °", type="number", default=90)], True)
def t_mod_rotate(ctx):
    es = _sel(ctx); angle = radians(_n(ctx["params"], "angle", 90)); hs = []
    for e in es:
        bb = _bbox(e); cx, cy = ((bb[0] + bb[2]) / 2, (bb[1] + bb[3]) / 2) if bb else (0, 0)
        e.transform(Matrix44.chain(Matrix44.translate(-cx, -cy, 0), Matrix44.z_rotate(degrees(angle)), Matrix44.translate(cx, cy, 0))); hs.append(str(e.dxf.handle))
    return _ret(hs, f"已旋转 {len(hs)} 个实体")


@tool("mod_scale", "修改工具", "缩放", "", [_p(key="factor", label="比例", type="number", default=1.2)], True)
def t_mod_scale(ctx):
    es = _sel(ctx); f = _n(ctx["params"], "factor", 1.2)
    if f <= 0: raise DocumentError("比例必须大于 0")
    for e in es:
        bb = _bbox(e); cx, cy = ((bb[0] + bb[2]) / 2, (bb[1] + bb[3]) / 2) if bb else (0, 0)
        e.transform(Matrix44.chain(Matrix44.translate(-cx, -cy, 0), Matrix44.scale(f, f, f), Matrix44.translate(cx, cy, 0)))
    return _ret([str(e.dxf.handle) for e in es], f"已缩放 {len(es)} 个实体")


@tool("mod_mirror", "修改工具", "镜像", "", [_p(key="axis", label="镜像轴", type="select", default="vertical", options=[["vertical", "左右（竖轴）"], ["horizontal", "上下（横轴）"]])], True, True)
def t_mod_mirror(ctx):
    es = _sel(ctx); axis = str(ctx["params"].get("axis") or "vertical"); hs = []
    for e in es:
        bb = _bbox(e); cx, cy = ((bb[0] + bb[2]) / 2, (bb[1] + bb[3]) / 2) if bb else (0, 0)
        sx, sy = (-1, 1) if axis == "vertical" else (1, -1)
        d = _copy_ent(ctx["msp"], e, Matrix44.chain(Matrix44.translate(-cx, -cy, 0), Matrix44.scale(sx, sy, 1), Matrix44.translate(cx, cy, 0))); hs.append(str(d.dxf.handle))
    return _ret(hs, f"已镜像复制 {len(hs)} 个实体")


@tool("mod_offset", "修改工具", "偏移", "直线/圆/圆弧/多段线平行偏移复制", [_p(key="distance", label="偏移距离", type="number", default=100)], True, True)
def t_mod_offset(ctx):
    es = _sel(ctx); d = _n(ctx["params"], "distance", 100); msp = ctx["msp"]; hs = []
    if abs(d) < 1e-9: raise DocumentError("偏移距离不能为 0")
    for e in es:
        t = e.dxftype()
        if t == "LINE":
            a, b = _line_ends(e); dx, dy = b[0] - a[0], b[1] - a[1]; ln = hypot(dx, dy) or 1
            nx, ny = -dy / ln * d, dx / ln * d
            ne = _line(msp, ctx["doc"], (a[0] + nx, a[1] + ny), (b[0] + nx, b[1] + ny), e.dxf.layer)
        elif t == "CIRCLE":
            r = e.dxf.radius + d
            if r <= 0: raise DocumentError("偏移后半径 ≤ 0")
            ne = _circle(msp, ctx["doc"], _pt(e.dxf.center), r, e.dxf.layer)
        elif t == "ARC":
            r = e.dxf.radius + d
            if r <= 0: raise DocumentError("偏移后半径 ≤ 0")
            ne = _arc(msp, ctx["doc"], _pt(e.dxf.center), r, e.dxf.start_angle, e.dxf.end_angle, e.dxf.layer)
        elif t == "LWPOLYLINE":
            pts = _poly_points(e); ne = _poly(msp, ctx["doc"], _offset_poly(pts, d, bool(e.closed)), e.dxf.layer, bool(e.closed))
        else:
            continue
        hs.append(str(ne.dxf.handle))
    if not hs: raise DocumentError("当前选中实体的类型不支持偏移")
    return _ret(hs, f"已生成 {len(hs)} 个偏移副本")


@tool("mod_trim", "修改工具", "修剪（按交点）", "选中直线，以其他直线/多段线边为剪切边；pick_x/pick_y 指定保留侧，留空保留起点侧",
      [_p(key="pick_x", label="保留侧拾取 X（可空）", type="text", default=""), _p(key="pick_y", label="保留侧拾取 Y（可空）", type="text", default="")], True)
def t_mod_trim(ctx):
    es = _sel(ctx); msp = ctx["msp"]; all_lines = [e for e in msp if e.dxftype() == "LINE"]
    pick = None
    if str(ctx["params"].get("pick_x", "")).strip() and str(ctx["params"].get("pick_y", "")).strip(): pick = _pt(f"{ctx['params']['pick_x']},{ctx['params']['pick_y']}")
    changed = 0
    for target in es:
        if target.dxftype() != "LINE": continue
        a, b = _line_ends(target); rx, ry = b[0] - a[0], b[1] - a[1]; l2 = rx * rx + ry * ry or 1
        ts = []
        for other in all_lines:
            if other is target: continue
            inter = _line_inter(a, b, *_line_ends(other), True)
            if inter and 1e-7 < inter[1] < 1 - 1e-7: ts.append(inter[1])
        ts = sorted(set(round(t, 9) for t in ts))
        if not ts: continue
        if pick is not None:
            tp = ((pick[0] - a[0]) * rx + (pick[1] - a[1]) * ry) / l2; tp = max(0.0, min(1.0, tp))
            bounds = [0.0] + ts + [1.0]; lo, hi = 0.0, 1.0
            for j in range(len(bounds) - 1):
                if bounds[j] - 1e-9 <= tp <= bounds[j + 1] + 1e-9: lo, hi = bounds[j], bounds[j + 1]; break
        else: lo, hi = 0.0, ts[0]
        _set_line(target, (a[0] + rx * lo, a[1] + ry * lo), (a[0] + rx * hi, a[1] + ry * hi)); changed += 1
    if not changed: raise DocumentError("选中直线未找到可修剪交点")
    return _ret([str(e.dxf.handle) for e in es], f"已修剪 {changed} 条直线")


@tool("mod_extend", "修改工具", "延伸（到边界线）", "选中直线，延伸到最近的其他直线边界", [_p(key="which", label="延伸端", type="select", default="end", options=[["end", "终点"], ["start", "起点"]])], True)
def t_mod_extend(ctx):
    es = _sel(ctx); which = str(ctx["params"].get("which") or "end"); all_lines = [e for e in ctx["msp"] if e.dxftype() == "LINE"]; changed = 0
    for target in es:
        if target.dxftype() != "LINE": continue
        a, b = _line_ends(target)
        if which == "start": a, b = b, a
        best = None
        for other in all_lines:
            if other is target: continue
            inter = _line_inter(a, b, *_line_ends(other), False)
            if inter and inter[1] > 1 + 1e-7 and (best is None or inter[1] < best[1]): best = inter
        if best:
            if which == "start": _set_line(target, best[0], b)
            else: _set_line(target, a, best[0])
            changed += 1
    if not changed: raise DocumentError("选中直线未找到可延伸的边界交点")
    return _ret([str(e.dxf.handle) for e in es], f"已延伸 {changed} 条直线")


def _two_lines(ctx):
    es = [e for e in _sel(ctx) if e.dxftype() == "LINE"]
    if len(es) < 2: raise DocumentError("该工具需要选择两条直线")
    return es[0], es[1]


@tool("mod_fillet", "修改工具", "倒圆角", "两条直线圆角（半径）", [_p(key="radius", label="圆角半径", type="number", default=100)], True, True)
def t_mod_fillet(ctx):
    a1, a2 = _two_lines(ctx); r = _n(ctx["params"], "radius", 100)
    p1, p2 = _line_ends(a1); q1, q2 = _line_ends(a2); inter = _line_inter(p1, p2, q1, q2, False)
    if not inter: raise DocumentError("两条直线平行或重合，无法倒圆角")
    p = inter[0]; far1 = p1 if hypot(p1[0]-p[0], p1[1]-p[1]) > hypot(p2[0]-p[0], p2[1]-p[1]) else p2
    far2 = q1 if hypot(q1[0]-p[0], q1[1]-p[1]) > hypot(q2[0]-p[0], q2[1]-p[1]) else q2
    u1 = ((far1[0]-p[0]) / (hypot(far1[0]-p[0], far1[1]-p[1]) or 1), (far1[1]-p[1]) / (hypot(far1[0]-p[0], far1[1]-p[1]) or 1))
    u2 = ((far2[0]-p[0]) / (hypot(far2[0]-p[0], far2[1]-p[1]) or 1), (far2[1]-p[1]) / (hypot(far2[0]-p[0], far2[1]-p[1]) or 1))
    cosang = max(-1.0, min(1.0, u1[0]*u2[0] + u1[1]*u2[1])); theta = math.acos(cosang) if False else __import__("math").acos(cosang)
    if theta < 1e-5 or abs(pi - theta) < 1e-5: raise DocumentError("两条直线夹角不足以倒圆角")
    tanlen = r / tan(theta / 2.0)
    t1 = (p[0] + u1[0]*tanlen, p[1] + u1[1]*tanlen); t2 = (p[0] + u2[0]*tanlen, p[1] + u2[1]*tanlen)
    bx, by = u1[0]+u2[0], u1[1]+u2[1]; bl = hypot(bx, by) or 1
    center = (p[0] + bx / bl * (r / sin(theta / 2.0)), p[1] + by / bl * (r / sin(theta / 2.0)))
    _set_line(a1, far1, t1); _set_line(a2, far2, t2)
    ao = math.atan2(t1[1]-center[1], t1[0]-center[0]); ae = math.atan2(t2[1]-center[1], t2[0]-center[0])
    # 选择较短弧方向
    if (ae - ao) % (2*pi) > pi: arc = _arc(ctx["msp"], ctx["doc"], center, r, degrees(ae) % 360, degrees(ao) % 360, a1.dxf.layer)
    else: arc = _arc(ctx["msp"], ctx["doc"], center, r, degrees(ao) % 360, degrees(ae) % 360, a1.dxf.layer)
    return _ret([str(arc.dxf.handle)], f"已倒圆角 R={r:g}，圆弧句柄 {arc.dxf.handle}")


@tool("mod_chamfer", "修改工具", "倒斜角", "两条直线倒角（距离 d1,d2）", [_p(key="d1", label="第一边距离", type="number", default=100), _p(key="d2", label="第二边距离", type="number", default=100)], True, True)
def t_mod_chamfer(ctx):
    a1, a2 = _two_lines(ctx); d1, d2 = _n(ctx["params"], "d1", 100), _n(ctx["params"], "d2", 100)
    p1, p2 = _line_ends(a1); q1, q2 = _line_ends(a2); inter = _line_inter(p1, p2, q1, q2, False)
    if not inter: raise DocumentError("两条直线平行或重合，无法倒斜角")
    p = inter[0]
    far1 = p1 if hypot(p1[0]-p[0], p1[1]-p[1]) > hypot(p2[0]-p[0], p2[1]-p[1]) else p2
    far2 = q1 if hypot(q1[0]-p[0], q1[1]-p[1]) > hypot(q2[0]-p[0], q2[1]-p[1]) else q2
    u1 = ((far1[0]-p[0]) / (hypot(far1[0]-p[0], far1[1]-p[1]) or 1), (far1[1]-p[1]) / (hypot(far1[0]-p[0], far1[1]-p[1]) or 1))
    u2 = ((far2[0]-p[0]) / (hypot(far2[0]-p[0], far2[1]-p[1]) or 1), (far2[1]-p[1]) / (hypot(far2[0]-p[0], far2[1]-p[1]) or 1))
    t1 = (p[0]+u1[0]*d1, p[1]+u1[1]*d1); t2 = (p[0]+u2[0]*d2, p[1]+u2[1]*d2)
    _set_line(a1, far1, t1); _set_line(a2, far2, t2); ne = _line(ctx["msp"], ctx["doc"], t1, t2, a1.dxf.layer)
    return _ret([str(ne.dxf.handle)], "已生成倒斜角")


@tool("mod_explode", "修改工具", "分解对象", "分解块/标注/多段线为组成实体（原子对象销毁）", [], True, True)
def t_mod_explode(ctx):
    es = _sel(ctx); msp = ctx["msp"]; hs = []
    for e in es:
        try: children = list(e.virtual_entities())
        except Exception as exc: raise DocumentError("该实体不支持分解：" + str(exc))
        for c in children: msp.add_entity(c); hs.append(str(c.dxf.handle))
        e.destroy()
    return _ret(hs, f"已分解为 {len(hs)} 个实体")


@tool("mod_array_rect", "修改工具", "矩形阵列", "", [_p(key="rows", label="行数", type="number", default=2), _p(key="cols", label="列数", type="number", default=3), _p(key="row_spacing", label="行间距", type="number", default=1000), _p(key="col_spacing", label="列间距", type="number", default=1000)], True, True)
def t_mod_array_rect(ctx):
    es = _sel(ctx); rows, cols = max(1, _i(ctx["params"], "rows", 2)), max(1, _i(ctx["params"], "cols", 3)); rs, cs = _n(ctx["params"], "row_spacing", 1000), _n(ctx["params"], "col_spacing", 1000); hs = []
    for e in es:
        for r in range(rows):
            for c in range(cols):
                if r == 0 and c == 0: continue
                d = _copy_ent(ctx["msp"], e, Matrix44.translate(c * cs, r * rs, 0)); hs.append(str(d.dxf.handle))
    return _ret(hs, f"已创建矩形阵列 {rows}×{cols}，新增 {len(hs)} 个副本")


@tool("mod_array_polar", "修改工具", "环形阵列", "", [_p(key="count", label="数量", type="number", default=6), _p(key="angle", label="总角度 °", type="number", default=360), _p(key="cx", label="中心 X", type="number", default=0), _p(key="cy", label="中心 Y", type="number", default=0)], True, True)
def t_mod_array_polar(ctx):
    es = _sel(ctx); count = max(2, _i(ctx["params"], "count", 6)); total = _n(ctx["params"], "angle", 360); cx, cy = _n(ctx["params"], "cx"), _n(ctx["params"], "cy"); hs = []
    step = total / (count if abs(total - 360) < 1e-6 else max(1, count - 1))
    for e in es:
        for i in range(1, count):
            m = Matrix44.chain(Matrix44.translate(-cx, -cy, 0), Matrix44.z_rotate(i * step), Matrix44.translate(cx, cy, 0))
            d = _copy_ent(ctx["msp"], e, m); hs.append(str(d.dxf.handle))
    return _ret(hs, f"已创建环形阵列 {count} 份")


@tool("mod_join", "修改工具", "连接线段 / 线变复线", "把首尾相接的多条直线合并为一条多段线", [], True, True)
def t_mod_join(ctx):
    es = [e for e in _sel(ctx) if e.dxftype() == "LINE"]
    if len(es) < 2: raise DocumentError("至少选择两条直线")
    p0, p1 = _line_ends(es[0]); pts = [p0, p1]; used = {str(es[0].dxf.handle)}; cur = p1; changed = True
    while changed and len(used) < len(es):
        changed = False
        for e in es:
            h = str(e.dxf.handle)
            if h in used: continue
            a, b = _line_ends(e)
            if hypot(a[0]-cur[0], a[1]-cur[1]) < 1e-4: pts.append(b); cur = b; used.add(h); changed = True; break
            if hypot(b[0]-cur[0], b[1]-cur[1]) < 1e-4: pts.append(a); cur = a; used.add(h); changed = True; break
    if len(pts) < 3: raise DocumentError("所选直线未首尾相接")
    closed = hypot(pts[0][0]-pts[-1][0], pts[0][1]-pts[-1][1]) < 1e-4
    if closed: pts.pop()
    layer = es[0].dxf.layer; new = _poly(ctx["msp"], ctx["doc"], pts, layer, closed)
    for e in es:
        if str(e.dxf.handle) in used: e.destroy()
    return _ret([str(new.dxf.handle)], f"已连接 {len(used)} 条直线为多段线")


@tool("mod_reverse", "修改工具", "反向", "反转选中多段线/圆弧方向", [], True)
def t_mod_reverse(ctx):
    es = _sel(ctx); n = 0
    for e in es:
        if e.dxftype() == "LWPOLYLINE":
            e.set_points(list(reversed(_poly_points(e))), format="xy"); n += 1
        elif e.dxftype() == "ARC":
            e.dxf.start_angle, e.dxf.end_angle = e.dxf.end_angle, e.dxf.start_angle; n += 1
    return _ret([str(e.dxf.handle) for e in es], f"已反转 {n} 个对象")


def _sig(e):
    t = e.dxftype()
    try:
        if t == "LINE":
            a, b = _line_ends(e); return ("LINE", tuple(sorted((tuple(round(v, 5) for v in a), tuple(round(v, 5) for v in b)))))
        if t == "CIRCLE": return ("CIRCLE", tuple(round(v, 5) for v in _pt(e.dxf.center)), round(e.dxf.radius, 5))
        if t == "LWPOLYLINE": return ("LWPOLYLINE", tuple((round(x, 5), round(y, 5)) for x, y in _poly_points(e)), bool(e.closed))
    except Exception: return None
    return None


@tool("mod_dedupe", "修改工具", "消除重线", "删除选中或全部实体中的完全重复直线/圆/多段线", [])
def t_mod_dedupe(ctx):
    msp = ctx["msp"]; scope = ctx["params"].get("_selected") or [e for e in msp]; seen = set(); n = 0
    for e in scope:
        sig = _sig(e)
        if sig is None: continue
        if sig in seen: e.destroy(); n += 1
        else: seen.add(sig)
    return _ret([], f"已删除 {n} 个重复对象")


@tool("mod_linetype_toggle", "修改工具", "虚实变换", "选中实体在 DASHED 与 Continuous 之间切换", [], True)
def t_mod_linetype_toggle(ctx):
    es = _sel(ctx); n = 0
    for e in es:
        cur = str(getattr(e.dxf, "linetype", "BYLAYER")).upper()
        e.dxf.linetype = "Continuous" if "DASH" in cur else "DASHED"; n += 1
    return _ret([str(e.dxf.handle) for e in es], f"已切换 {n} 个实体虚实线")


@tool("mod_lineweight", "修改工具", "加粗曲线 / 线宽", "设置选中实体线宽（1/100 mm，-3 为默认）", [_p(key="lineweight", label="线宽", type="select", default="35", options=[["-3", "默认"], ["13", "0.13mm"], ["18", "0.18mm"], ["25", "0.25mm"], ["35", "0.35mm"], ["50", "0.50mm"], ["70", "0.70mm"], ["100", "1.00mm"]])], True)
def t_mod_lineweight(ctx):
    es = _sel(ctx); lw = int(_n(ctx["params"], "lineweight", 35))
    for e in es:
        try: e.dxf.lineweight = lw
        except Exception: pass
    return _ret([str(e.dxf.handle) for e in es], f"已设置 {len(es)} 个实体线宽")


@tool("mod_parallel", "修改工具", "平行", "把选中的其他直线绕各自中点旋转到与第一条直线平行", [], True)
def t_mod_parallel(ctx):
    es = [e for e in _sel(ctx) if e.dxftype() == "LINE"]
    if len(es) < 2: raise DocumentError("至少选择两条直线")
    a, b = _line_ends(es[0]); base = degrees(atan2(b[1]-a[1], b[0]-a[0])); n = 0
    for e in es[1:]:
        p, q = _line_ends(e); ang = degrees(atan2(q[1]-p[1], q[0]-p[0])); delta = base - ang; p0, q0 = _rotate_pt(p, p, delta), _rotate_pt(q, p, delta)
        # 围绕中点旋转
        cx, cy = (p[0]+q[0])/2, (p[1]+q[1])/2; _set_line(e, _rotate_pt(p, (cx, cy), delta), _rotate_pt(q, (cx, cy), delta)); n += 1
    return _ret([str(e.dxf.handle) for e in es], f"已使 {n} 条直线平行")


def _selected_bbox(es):
    boxes = [_bbox(e) for e in es]; boxes = [b for b in boxes if b]
    if not boxes: raise DocumentError("选中实体缺少有效边界")
    return min(b[0] for b in boxes), min(b[1] for b in boxes), max(b[2] for b in boxes), max(b[3] for b in boxes)


@tool("mod_align", "修改工具", "对齐", "按边界框对齐选中实体", [_p(key="mode", label="对齐方式", type="select", default="left", options=[["left", "水平齐左"], ["center", "水平居中"], ["right", "水平齐右"], ["top", "垂直齐顶"], ["middle", "垂直居中"], ["bottom", "垂直齐底"]])], True)
def t_mod_align(ctx):
    es = _sel(ctx); mode = str(ctx["params"].get("mode") or "left"); B = _selected_bbox(es); target = (B[0]+B[2])/2 if mode == "center" else B[2] if mode == "right" else B[0] if mode == "left" else (B[1]+B[3])/2 if mode == "middle" else B[3] if mode == "top" else B[1]
    for e in es:
        bb = _bbox(e)
        if not bb: continue
        if mode == "left": _translate(e, target-bb[0], 0)
        elif mode == "right": _translate(e, target-bb[2], 0)
        elif mode == "center": _translate(e, target-(bb[0]+bb[2])/2, 0)
        elif mode == "bottom": _translate(e, 0, target-bb[1])
        elif mode == "top": _translate(e, 0, target-bb[3])
        elif mode == "middle": _translate(e, 0, target-(bb[1]+bb[3])/2)
    return _ret([str(e.dxf.handle) for e in es], f"已对齐 {len(es)} 个实体")


@tool("mod_distribute", "修改工具", "等间距 / 分布", "在两端实体之间等间距分布选中实体", [_p(key="direction", label="方向", type="select", default="horizontal", options=[["horizontal", "水平"], ["vertical", "垂直"]])], True)
def t_mod_distribute(ctx):
    es = _sel(ctx); direction = str(ctx["params"].get("direction") or "horizontal")
    if len(es) < 3: raise DocumentError("至少选择 3 个实体")
    info = []
    for e in es:
        bb = _bbox(e)
        if bb: info.append((e, bb, (bb[0]+bb[2])/2 if direction == "horizontal" else (bb[1]+bb[3])/2))
    info.sort(key=lambda x: x[2])
    first, last = info[0], info[-1]
    if direction == "horizontal":
        total_gap = (last[1][0] - first[1][2]) - sum((x[1][2]-x[1][0]) for x in info[1:-1]); gap = total_gap / max(1, len(info) - 1); cursor = first[1][2] + gap
        for e, bb, _ in info[1:-1]: _translate(e, cursor-bb[0], 0); cursor += (bb[2]-bb[0]) + gap
    else:
        total_gap = (last[1][1] - first[1][3]) - sum((x[1][3]-x[1][1]) for x in info[1:-1]); gap = total_gap / max(1, len(info) - 1); cursor = first[1][3] + gap
        for e, bb, _ in info[1:-1]: _translate(e, 0, cursor-bb[1]); cursor += (bb[3]-bb[1]) + gap
    return _ret([str(e.dxf.handle) for e in es], f"已等间距分布 {len(es)} 个实体")


@tool("mod_draw_rect", "修改工具", "矩形 / 画矩形", "", [_p(key="x1", label="X1", type="number", default=0), _p(key="y1", label="Y1", type="number", default=0), _p(key="x2", label="X2", type="number", default=1000), _p(key="y2", label="Y2", type="number", default=600)], False, True)
def t_mod_draw_rect(ctx):
    p = ctx["params"]; x1, y1, x2, y2 = _n(p, "x1"), _n(p, "y1"), _n(p, "x2", 1000), _n(p, "y2", 600)
    e = _poly(ctx["msp"], ctx["doc"], [(x1, y1), (x2, y1), (x2, y2), (x1, y2)], ctx.get("active_layer") or "0", True)
    return _ret([str(e.dxf.handle)], "已绘制矩形")


@tool("mod_draw_beam", "修改工具", "绘制梁", "生成梁轮廓与文字标注", [_p(key="x", label="起点 X", type="number", default=0), _p(key="y", label="起点 Y", type="number", default=0), _p(key="width", label="长度", type="number", default=3000), _p(key="depth", label="梁宽", type="number", default=300), _p(key="label", label="梁编号", type="text", default="KL1")], False, True)
def t_mod_draw_beam(ctx):
    p = ctx["params"]; x, y, w, d = _n(p, "x"), _n(p, "y"), _n(p, "width", 3000), _n(p, "depth", 300)
    e = _poly(ctx["msp"], ctx["doc"], [(x, y), (x+w, y), (x+w, y+d), (x, y+d)], "A-BEAM", True)
    t = _text(ctx["msp"], ctx["doc"], p.get("label") or "KL1", x+w/2, y+d+80, max(80, d*0.35), "A-BEAM", align="center")
    return _ret([str(e.dxf.handle), str(t.dxf.handle)], "已绘制梁")


# ───────────────── 查询、文字与表格 ─────────────────
def _all_scope(ctx):
    return ctx["selected"] or list(ctx["msp"])


@tool("q_query", "查询与测量", "对象查询 / 长度统计", "统计选中实体（无选择则全图）的类型、线长、闭合面积和边界", [], mutates=False)
def t_q_query(ctx):
    es = _all_scope(ctx); counts = {}; length = 0.0; area = 0.0; perimeter = 0.0
    for e in es:
        t = e.dxftype(); counts[t] = counts.get(t, 0) + 1
        try:
            if t == "LINE": a, b = _line_ends(e); length += hypot(b[0]-a[0], b[1]-a[1])
            elif t in ("CIRCLE", "ARC"): length += (2*pi*e.dxf.radius if t == "CIRCLE" else abs(e.dxf.end_angle-e.dxf.start_angle) % 360 * pi/180 * e.dxf.radius)
            elif _closed(e):
                pts = _poly_points(e); a = abs(_poly_area(pts)); area += a; perimeter += sum(hypot(pts[(i+1)%len(pts)][0]-pts[i][0], pts[(i+1)%len(pts)][1]-pts[i][1]) for i in range(len(pts)))
        except Exception: pass
    bb = _selected_bbox(es) if es else None
    res = {"entities": len(es), "counts": counts, "length": round(length, 4), "closed_area": round(area, 4), "closed_perimeter": round(perimeter, 4), "bbox": [round(v, 3) for v in bb] if bb else None}
    return _ret([], f"共 {len(es)} 个实体，线长合计 {length:.2f}，闭合面积合计 {area:.2f}", result=res)


@tool("q_select", "查询与测量", "按类型/图层选择", "选择符合条件的全部实体并回传选择集", [_p(key="type", label="实体类型（留空=不限）", type="text", default=""), _p(key="layer", label="图层（留空=不限）", type="text", default="")], mutates=False)
def t_q_select(ctx):
    typ, layer = str(ctx["params"].get("type") or "").upper(), str(ctx["params"].get("layer") or "")
    hs = [str(e.dxf.handle) for e in ctx["msp"] if (not typ or e.dxftype() == typ) and (not layer or e.dxf.layer == layer)]
    return _ret(hs, f"已匹配 {len(hs)} 个实体（已在画布选中）", select_result=True)


@tool("q_measure_area", "查询与测量", "测量边界 / 面积统计", "计算选中闭合多段线的面积与周长；可生成面积标注", [_p(key="label", label="在图形中写入面积文字", type="checkbox", default=True), _p(key="layer", label="标注图层", type="text", default="A-AREA")], True)
def t_q_measure_area(ctx):
    es = _sel(ctx); p = ctx["params"]; total = 0.0; hs = []
    for e in es:
        if not _closed(e): continue
        pts = _poly_points(e); a = abs(_poly_area(pts)); per = sum(hypot(pts[(i+1)%len(pts)][0]-pts[i][0], pts[(i+1)%len(pts)][1]-pts[i][1]) for i in range(len(pts))); total += a
        if p.get("label", True):
            cx, cy = _poly_centroid(pts); t = _text(ctx["msp"], ctx["doc"], f"A={a:.2f} m²  P={per:.2f} m", cx, cy, 120, str(p.get("layer") or "A-AREA"), align="center"); hs.append(str(t.dxf.handle))
    if not hs and total == 0: raise DocumentError("请选择闭合多段线")
    return _ret(hs, f"闭合区域总面积 {total:.2f} m²", result={"area": round(total, 4)})


@tool("q_text_replace", "文字表格", "查找替换 / 改块内字", "在模型空间与块定义的全部单行/多行文字中替换文本", [_p(key="find", label="查找", type="text", default=""), _p(key="replace", label="替换为", type="text", default="")])
def t_q_text_replace(ctx):
    find, rep = str(ctx["params"].get("find") or ""), str(ctx["params"].get("replace") or ""); n = 0
    if not find: raise DocumentError("查找内容为空")
    def walk(entities):
        nonlocal n
        for e in entities:
            try:
                if e.dxftype() == "TEXT":
                    v = str(e.dxf.text); e.dxf.text = v.replace(find, rep); n += (1 if v != e.dxf.text else 0)
                elif e.dxftype() == "MTEXT":
                    v = e.text; e.text = v.replace(find, rep); n += (1 if v != e.text else 0)
            except Exception: pass
    walk(ctx["msp"])
    for b in ctx["doc"].blocks: walk(b)
    return _ret([], f"已替换 {n} 处文字")


@tool("q_text_height", "文字表格", "统一字高", "设置选中文字字高；未选择则设置全图文字", [_p(key="height", label="字高", type="number", default=180)], False)
def t_q_text_height(ctx):
    h = max(0.05, _n(ctx["params"], "height", 180)); es = [e for e in _all_scope(ctx) if e.dxftype() in ("TEXT", "MTEXT")]; n = 0
    for e in es:
        try:
            if e.dxftype() == "TEXT": e.dxf.height = h
            else: e.dxf.char_height = h
            n += 1
        except Exception: pass
    return _ret([str(e.dxf.handle) for e in es], f"已统一 {n} 处文字字高")


@tool("q_text_style", "文字表格", "文字样式", "创建/设置当前文字样式", [_p(key="name", label="样式名", type="text", default="MOH-CN"), _p(key="font", label="字体文件", type="text", default="simhei.ttf"), _p(key="height", label="基准字高", type="number", default=2.5)])
def t_q_text_style(ctx):
    name = str(ctx["params"].get("name") or "MOH-CN"); font = str(ctx["params"].get("font") or "simhei.ttf")
    try:
        st = ctx["doc"].styles.get(name) if name in ctx["doc"].styles else ctx["doc"].styles.add(name, font=font)
        try: st.dxf.height = max(0.05, _n(ctx["params"], "height", 2.5))
        except Exception: pass
    except Exception as exc: raise DocumentError("文字样式创建失败：" + str(exc))
    ctx["doc"].header["$TEXTSTYLE"] = name; return _ret([], f"当前文字样式：{name}")


@tool("q_dim_style", "文字表格", "尺寸样式", "创建/设置当前标注样式", [_p(key="name", label="样式名", type="text", default="MOH-100"), _p(key="text_height", label="文字高", type="number", default=2.5), _p(key="arrow", label="箭头大小", type="number", default=2.5), _p(key="scale", label="全局比例", type="number", default=100)])
def t_q_dim_style(ctx):
    name = str(ctx["params"].get("name") or "MOH-100")
    try:
        st = ctx["doc"].dimstyles.get(name) if name in ctx["doc"].dimstyles else ctx["doc"].dimstyles.new(name)
        st.dxf.dimtxt = _n(ctx["params"], "text_height", 2.5); st.dxf.dimasz = _n(ctx["params"], "arrow", 2.5); st.dxf.dimscale = _n(ctx["params"], "scale", 100)
    except Exception as exc: raise DocumentError("尺寸样式创建失败：" + str(exc))
    ctx["doc"].header["$DIMSTYLE"] = name; return _ret([], f"当前标注样式：{name}")


@tool("q_table", "文字表格", "新建表格", "按 CSV 行创建 DXF 表格（网格线+文字）", [_p(key="x", label="左下角 X", type="number", default=0), _p(key="y", label="左下角 Y", type="number", default=0), _p(key="col_width", label="列宽", type="number", default=1600), _p(key="row_height", label="行高", type="number", default=500), _p(key="text_height", label="字高", type="number", default=140), _p(key="data", label="数据（每行一条，逗号/制表符分列）", type="textarea", default="编号,名称,数量\n1,门,2\n2,窗,1")], False, True)
def t_q_table(ctx):
    p = ctx["params"]; x, y, cw, rh, th = _n(p, "x"), _n(p, "y"), max(1, _n(p, "col_width", 1600)), max(1, _n(p, "row_height", 500)), max(0.1, _n(p, "text_height", 140))
    rows = [re.split(r"[,\t]", line.strip()) for line in str(p.get("data") or "").splitlines() if line.strip()]
    if not rows: raise DocumentError("表格数据为空")
    cols = max(len(r) for r in rows); hs = []; layer = "A-TABLE"
    for i in range(cols + 1): hs.append(str(_line(ctx["msp"], ctx["doc"], (x + i*cw, y), (x + i*cw, y + rh*len(rows)), layer).dxf.handle))
    for j in range(len(rows) + 1): hs.append(str(_line(ctx["msp"], ctx["doc"], (x, y + j*rh), (x + cols*cw, y + j*rh), layer).dxf.handle))
    for j, row in enumerate(reversed(rows)):
        for i, val in enumerate(row):
            hs.append(str(_text(ctx["msp"], ctx["doc"], val, x + i*cw + cw/2, y + j*rh + rh/2 - th*0.35, th, layer, align="center").dxf.handle))
    return _ret(hs, f"已创建 {len(rows)}×{cols} 表格")


# ───────────────── 标注符号 ─────────────────
@tool("an_coord", "标注符号", "坐标标注 / 生坐标表", "在指定点绘制坐标十字与 X/Y 标注", [_p(key="x", label="X", type="number", default=0), _p(key="y", label="Y", type="number", default=0), _p(key="layer", label="图层", type="text", default="A-ANNO-COORD")], False, True)
def t_an_coord(ctx):
    p = ctx["params"]; x, y = _n(p, "x"), _n(p, "y"); layer = str(p.get("layer") or "A-ANNO-COORD"); msp = ctx["msp"]; doc = ctx["doc"]
    h = []
    h.append(_line(msp, doc, (x-120, y), (x+120, y), layer).dxf.handle); h.append(_line(msp, doc, (x, y-120), (x, y+120), layer).dxf.handle)
    h.append(_circle(msp, doc, (x, y), 70, layer).dxf.handle)
    h.append(_text(msp, doc, f"X={x:.3f}  Y={y:.3f}", x + 160, y + 60, 110, layer).dxf.handle)
    return _ret([str(v) for v in h], "已生成坐标标注")


@tool("an_level", "标注符号", "标高标注 / 标高检查", "", [_p(key="x", label="X", type="number", default=0), _p(key="y", label="Y", type="number", default=0), _p(key="value", label="标高值", type="text", default="±0.000")], False, True)
def t_an_level(ctx):
    p = ctx["params"]; x, y = _n(p, "x"), _n(p, "y"); layer = "A-ANNO-LEVEL"; msp = ctx["msp"]; doc = ctx["doc"]; hs = []
    hs.append(_poly(msp, doc, [(x, y), (x-100, y-150), (x+100, y-150)], layer, True).dxf.handle)
    hs.append(_line(msp, doc, (x+100, y-75), (x+900, y-75), layer).dxf.handle)
    hs.append(_text(msp, doc, str(p.get("value") or "±0.000"), x+130, y-30, 130, layer).dxf.handle)
    return _ret([str(v) for v in hs], "已生成标高标注")


@tool("an_callout", "标注符号", "箭头引注 / 引出标注", "", [_p(key="x", label="X", type="number", default=0), _p(key="y", label="Y", type="number", default=0), _p(key="dx", label="引线 Δx", type="number", default=1200), _p(key="dy", label="引线 Δy", type="number", default=700), _p(key="text", label="文字", type="text", default="详见说明")], False, True)
def t_an_callout(ctx):
    p = ctx["params"]; x, y = _n(p, "x"), _n(p, "y"); dx, dy = _n(p, "dx", 1200), _n(p, "dy", 700); layer = "A-ANNO-LEADER"; msp = ctx["msp"]; doc = ctx["doc"]
    hs = [_line(msp, doc, (x, y), (x+dx, y+dy), layer), _line(msp, doc, (x+dx, y+dy), (x+dx+2800, y+dy), layer),
          _poly(msp, doc, [(x, y), (x+120, y+50), (x+45, y+140)], layer, True),
          _text(msp, doc, str(p.get("text") or "详见说明"), x+dx+60, y+dy+120, 120, layer)]
    return _ret([str(v.dxf.handle) for v in hs], "已生成引出标注")


@tool("an_cloud", "标注符号", "绘制云线 / 加折断线", "生成修订云线矩形", [_p(key="x", label="X", type="number", default=0), _p(key="y", label="Y", type="number", default=0), _p(key="width", label="宽", type="number", default=2000), _p(key="height", label="高", type="number", default=1000)], False, True)
def t_an_cloud(ctx):
    p = ctx["params"]; x, y, w, h = _n(p, "x"), _n(p, "y"), max(1, _n(p, "width", 2000)), max(1, _n(p, "height", 1000)); layer = "A-ANNO-CLOUD"
    ent = ctx["msp"].add_lwpolyline([(x, y, 0, 0.55), (x+w, y, 0, 0.55), (x+w, y+h, 0, 0.55), (x, y+h, 0, 0.55)], format="xyb", close=True, dxfattribs={"layer": layer})
    return _ret([str(ent.dxf.handle)], "已生成修订云线")


@tool("an_break", "标注符号", "加折断线", "", [_p(key="x1", label="起点 X", type="number", default=0), _p(key="y1", label="起点 Y", type="number", default=0), _p(key="x2", label="终点 X", type="number", default=3000), _p(key="y2", label="终点 Y", type="number", default=0)], False, True)
def t_an_break(ctx):
    p = ctx["params"]; a = _pt(f"{p.get('x1',0)},{p.get('y1',0)}"); b = _pt(f"{p.get('x2',3000)},{p.get('y2',0)}")
    dx, dy = b[0]-a[0], b[1]-a[1]; ln = hypot(dx, dy) or 1; ux, uy = dx/ln, dy/ln; nx, ny = -uy, ux; s = max(20, ln*0.02)
    ts = [0.38, 0.42, 0.46, 0.5, 0.54, 0.58]; offs = [0, s, -s, 0, s, -s, 0]
    pts = [(a[0]+dx*t+nx*offs[i], a[1]+dy*t+ny*offs[i]) for i, t in enumerate(ts)]
    pts = [a] + pts + [b]; ent = _poly(ctx["msp"], ctx["doc"], pts, "A-ANNO-BREAK", False)
    return _ret([str(ent.dxf.handle)], "已生成折断线")


@tool("an_sym_axis", "标注符号", "画对称轴", "", [_p(key="x1", label="X1", type="number", default=0), _p(key="y1", label="Y1", type="number", default=0), _p(key="x2", label="X2", type="number", default=3000), _p(key="y2", label="Y2", type="number", default=0)], False, True)
def t_an_sym_axis(ctx):
    p = ctx["params"]; a = _pt(f"{p.get('x1',0)},{p.get('y1',0)}"); b = _pt(f"{p.get('x2',3000)},{p.get('y2',0)}"); layer = "A-ANNO-SYM"
    e = _line(ctx["msp"], ctx["doc"], a, b, layer, linetype="CENTER"); t = _text(ctx["msp"], ctx["doc"], "SYM", (a[0]+b[0])/2, (a[1]+b[1])/2 + 100, 110, layer, align="center")
    return _ret([str(e.dxf.handle), str(t.dxf.handle)], "已生成对称轴")


@tool("an_north", "标注符号", "画指北针", "", [_p(key="x", label="X", type="number", default=0), _p(key="y", label="Y", type="number", default=0), _p(key="size", label="大小", type="number", default=900)], False, True)
def t_an_north(ctx):
    p = ctx["params"]; x, y, s = _n(p, "x"), _n(p, "y"), max(10, _n(p, "size", 900)); layer = "A-ANNO-NORTH"; msp = ctx["msp"]; doc = ctx["doc"]
    hs = [_circle(msp, doc, (x, y), s/2, layer), _poly(msp, doc, [(x, y+s*0.55), (x-s*0.18, y-s*0.15), (x, y-s*0.32)], layer, True), _line(msp, doc, (x, y-s*0.32), (x+s*0.18, y-s*0.15), layer), _text(msp, doc, "N", x, y+s*0.62, s*0.18, layer, align="center")]
    return _ret([str(v.dxf.handle) for v in hs], "已生成指北针")


@tool("an_windrose", "标注符号", "风玫瑰 / 总图例", "", [_p(key="x", label="X", type="number", default=0), _p(key="y", label="Y", type="number", default=0), _p(key="size", label="半径", type="number", default=1200)], False, True)
def t_an_windrose(ctx):
    p = ctx["params"]; x, y, s = _n(p, "x"), _n(p, "y"), max(10, _n(p, "size", 1200)); layer = "A-ANNO-WIND"; msp = ctx["msp"]; doc = ctx["doc"]
    pts = []
    for i in range(16):
        a = i * pi / 8; r = s if i % 4 == 0 else (s*0.62 if i % 2 == 0 else s*0.28); pts.append((x + r*cos(a), y + r*sin(a)))
    hs = [_poly(msp, doc, pts, layer, True), _circle(msp, doc, (x, y), s*0.08, layer)]
    for lbl, dx, dy in (("N", 0, 1), ("E", 1, 0), ("S", 0, -1), ("W", -1, 0)):
        hs.append(_text(msp, doc, lbl, x+dx*s*1.12, y+dy*s*1.12, s*0.13, layer, align="center"))
    return _ret([str(v.dxf.handle) for v in hs], "已生成风玫瑰")


@tool("an_index", "标注符号", "索引图名 / 剖切索引", "圆形索引符号与文字", [_p(key="x", label="X", type="number", default=0), _p(key="y", label="Y", type="number", default=0), _p(key="label", label="编号", type="text", default="1")], False, True)
def t_an_index(ctx):
    p = ctx["params"]; x, y = _n(p, "x"), _n(p, "y"); layer = "A-ANNO-INDEX"; hs = [_circle(ctx["msp"], ctx["doc"], (x, y), 180, layer), _line(ctx["msp"], ctx["doc"], (x-420, y), (x+420, y), layer), _text(ctx["msp"], ctx["doc"], str(p.get("label") or "1"), x, y+40, 150, layer, align="center")]
    return _ret([str(v.dxf.handle) for v in hs], "已生成索引符号")


@tool("an_radius", "标注符号", "半径 / 直径标注", "在圆或圆弧上生成半径/直径引线标注", [_p(key="mode", label="类型", type="select", default="radius", options=[["radius", "半径 R"], ["diameter", "直径 Φ"]]), _p(key="angle", label="引线角度 °", type="number", default=45)], True, True)
def t_an_radius(ctx):
    p = ctx["params"]; mode = str(p.get("mode") or "radius"); ang = radians(_n(p, "angle", 45)); hs = []
    for e in _sel(ctx):
        if e.dxftype() not in ("CIRCLE", "ARC"): continue
        c = _pt(e.dxf.center); r = float(e.dxf.radius); q = (c[0]+r*cos(ang), c[1]+r*sin(ang)); outer = (c[0]+r*1.35*cos(ang), c[1]+r*1.35*sin(ang))
        txt = f"{'Φ' if mode == 'diameter' else 'R'}{r*2 if mode == 'diameter' else r:.0f}"
        hs += [_line(ctx["msp"], ctx["doc"], c, q, "A-DIMS"), _line(ctx["msp"], ctx["doc"], q, outer, "A-DIMS"), _text(ctx["msp"], ctx["doc"], txt, outer[0]+60, outer[1]+30, 120, "A-DIMS")]
    if not hs: raise DocumentError("请选择圆或圆弧")
    return _ret([str(v.dxf.handle) for v in hs], "已生成半径/直径标注")


@tool("an_angle", "标注符号", "角度标注", "对两条选定直线生成角度弧与角度值", [], True, True)
def t_an_angle(ctx):
    a1, a2 = _two_lines(ctx); p1, p2 = _line_ends(a1); q1, q2 = _line_ends(a2); inter = _line_inter(p1, p2, q1, q2, False)
    if not inter: raise DocumentError("两条直线平行")
    p = inter[0]; a0 = degrees(atan2(p2[1]-p1[1], p2[0]-p1[0])); a1d = degrees(atan2(q2[1]-q1[1], q2[0]-q1[0])); diff = abs((a1d-a0+180)%360-180)
    e = _arc(ctx["msp"], ctx["doc"], p, 600, a0, a1d, "A-DIMS"); t = _text(ctx["msp"], ctx["doc"], f"{diff:.1f}°", p[0]+750*cos(radians((a0+a1d)/2)), p[1]+750*sin(radians((a0+a1d)/2)), 120, "A-DIMS")
    return _ret([str(e.dxf.handle), str(t.dxf.handle)], f"角度 {diff:.1f}°")


@tool("an_bboxdim", "标注符号", "外包尺寸 / 快速标注", "为选中实体整体外包框添加上下、左右线性标注", [], True, True)
def t_an_bboxdim(ctx):
    es = _sel(ctx); x0, y0, x1, y1 = _selected_bbox(es); msp = ctx["msp"]; doc = ctx["doc"]
    d1 = msp.add_linear_dim(base=((x0+x1)/2, y1+300), p1=(x0, y1), p2=(x1, y1), dxfattribs={"layer": "A-DIMS"}); d1.render()
    d2 = msp.add_linear_dim(base=((x0-300, (y0+y1)/2)), p1=(x0, y0), p2=(x0, y1), angle=90, dxfattribs={"layer": "A-DIMS"}); d2.render()
    return _ret([str(d1.dimension.dxf.handle), str(d2.dimension.dxf.handle)], "已生成外包尺寸标注")


# ───────────────── 轴网、柱子、房间、楼梯、屋顶 ─────────────────
def _grid_params(p):
    return (max(1, min(80, _i(p, "x_count", 3))), max(1.0, _n(p, "x_spacing", 3000)), _n(p, "x0", 0),
            max(1, min(80, _i(p, "y_count", 3))), max(1.0, _n(p, "y_spacing", 3000)), _n(p, "y0", 0),
            max(50.0, _n(p, "bubble_r", 320)))


def _draw_axis_grid(ctx, p, columns=False):
    nx, xs, x0, ny, ys, y0, br = _grid_params(p); msp = ctx["msp"]; doc = ctx["doc"]; hs = []
    top = y0 + (ny - 1) * ys; right = x0 + (nx - 1) * xs
    axis_layer = "A-AXIS"
    for i in range(nx):
        x = x0 + i * xs
        hs.append(_line(msp, doc, (x, y0 - br * 1.6), (x, top + br * 3.2), axis_layer, linetype="CENTER").dxf.handle)
        hs.append(_circle(msp, doc, (x, top + br * 3.3), br, axis_layer).dxf.handle)
        hs.append(_text(msp, doc, str(i + 1), x, top + br * 3.3, br * 0.7, axis_layer, align="center").dxf.handle)
    for j in range(ny):
        y = y0 + j * ys
        hs.append(_line(msp, doc, (x0 - br * 1.6, y), (right + br * 3.2, y), axis_layer, linetype="CENTER").dxf.handle)
        hs.append(_circle(msp, doc, (x0 - br * 3.3, y), br, axis_layer).dxf.handle)
        hs.append(_text(msp, doc, chr(65 + j), x0 - br * 3.3, y, br * 0.7, axis_layer, align="center").dxf.handle)
    if columns:
        cw = max(10.0, _n(p, "column_width", 500)); cd = max(10.0, _n(p, "column_depth", cw))
        for i in range(nx):
            for j in range(ny):
                cx, cy = x0 + i * xs, y0 + j * ys
                hs.append(_poly(msp, doc, [(cx-cw/2, cy-cd/2), (cx+cw/2, cy-cd/2), (cx+cw/2, cy+cd/2), (cx-cw/2, cy+cd/2)], "A-COLS", True).dxf.handle)
    return hs


@tool("arch_axis_grid", "轴网与柱", "绘制轴网", "按 X/Y 轴数与间距生成轴网、轴号圆圈与标注",
      [_p(key="x_count", label="纵向轴数（数字轴）", type="number", default=3), _p(key="x_spacing", label="纵向轴距", type="number", default=3000),
       _p(key="y_count", label="横向轴数（字母轴）", type="number", default=3), _p(key="y_spacing", label="横向轴距", type="number", default=3000),
       _p(key="x0", label="起点 X", type="number", default=0), _p(key="y0", label="起点 Y", type="number", default=0),
       _p(key="bubble_r", label="轴号圆半径", type="number", default=320)], False, True)
def t_arch_axis_grid(ctx):
    hs = _draw_axis_grid(ctx, ctx["params"]); return _ret([str(v) for v in hs], "轴网已生成")


@tool("arch_column_grid", "轴网与柱", "轴网布柱 / 标准柱", "在轴网全部交点生成矩形柱",
      [_p(key="x_count", label="纵向轴数", type="number", default=3), _p(key="x_spacing", label="纵向轴距", type="number", default=3000),
       _p(key="y_count", label="横向轴数", type="number", default=3), _p(key="y_spacing", label="横向轴距", type="number", default=3000),
       _p(key="x0", label="起点 X", type="number", default=0), _p(key="y0", label="起点 Y", type="number", default=0),
       _p(key="bubble_r", label="轴号圆半径", type="number", default=320),
       _p(key="column_width", label="柱宽", type="number", default=500), _p(key="column_depth", label="柱深", type="number", default=500)], False, True)
def t_arch_column_grid(ctx):
    hs = _draw_axis_grid(ctx, ctx["params"], columns=True); return _ret([str(v) for v in hs], "轴网与交点柱已生成")


@tool("arch_axis_single", "轴网与柱", "单轴绘制 / 绘制轴线", "单独绘制一条轴线、轴号圈和轴号",
      [_p(key="x1", label="起点 X", type="number", default=0), _p(key="y1", label="起点 Y", type="number", default=0),
       _p(key="x2", label="终点 X", type="number", default=0), _p(key="y2", label="终点 Y", type="number", default=3000),
       _p(key="label", label="轴号", type="text", default="1"), _p(key="bubble_r", label="轴号圆半径", type="number", default=320)], False, True)
def t_arch_axis_single(ctx):
    p = ctx["params"]; a = _pt(f"{p.get('x1',0)},{p.get('y1',0)}"); b = _pt(f"{p.get('x2',0)},{p.get('y2',3000)}"); br = max(50, _n(p, "bubble_r", 320))
    dx, dy = b[0]-a[0], b[1]-a[1]; ln = hypot(dx, dy) or 1; ux, uy = dx/ln, dy/ln; c = (b[0]+ux*br*1.5, b[1]+uy*br*1.5)
    hs = [_line(ctx["msp"], ctx["doc"], a, b, "A-AXIS", linetype="CENTER"), _circle(ctx["msp"], ctx["doc"], c, br, "A-AXIS"), _text(ctx["msp"], ctx["doc"], str(p.get("label") or "1"), c[0], c[1], br*0.7, "A-AXIS", align="center")]
    return _ret([str(v.dxf.handle) for v in hs], "已生成单条轴线")


def _room_entities(ctx):
    rooms = [e for e in _sel(ctx) if _closed(e)]
    if not rooms: raise DocumentError("请先在画布选择闭合多段线（房间轮廓）")
    return rooms


@tool("arch_room_label", "房间与统计", "搜索房间 / 房间标注", "为选中的闭合多段线生成房间面积文字（面积按图纸单位²，按 mm 图纸显示为 m²）",
      [_p(key="name", label="房间名称", type="text", default="房间"), _p(key="text_height", label="字高", type="number", default=160)], True)
def t_arch_room_label(ctx):
    p = ctx["params"]; rooms = _room_entities(ctx); hs = []; total = 0.0
    for e in rooms:
        pts = _poly_points(e); a = abs(_poly_area(pts)) / 1e6; total += a; cx, cy = _poly_centroid(pts)
        t = _text(ctx["msp"], ctx["doc"], f"{p.get('name') or '房间'}\nA={a:.2f} m²", cx, cy, max(10, _n(p, "text_height", 160)), "A-ANNO-ROOM", align="center"); hs.append(t.dxf.handle)
    return _ret([str(v) for v in hs], f"已标注 {len(rooms)} 个房间，总面积 {total:.2f} m²", result={"rooms": len(rooms), "area_m2": round(total, 3)})


@tool("arch_room_outline", "房间与统计", "房间轮廓 / 套内面积", "把选中闭合多段线复制到房间轮廓图层并标注面积", [_p(key="layer", label="轮廓图层", type="text", default="A-ROOM-OUTLINE")], True)
def t_arch_room_outline(ctx):
    rooms = _room_entities(ctx); layer = str(ctx["params"].get("layer") or "A-ROOM-OUTLINE"); hs = []
    for e in rooms:
        d = _poly(ctx["msp"], ctx["doc"], _poly_points(e), layer, True); hs.append(d.dxf.handle)
    return _ret([str(v) for v in hs], f"已复制 {len(rooms)} 个房间轮廓到 {layer}")


@tool("arch_arch_count", "房间与统计", "门窗表 / 面积统计", "统计各建筑图层的曲线/多段线数量、闭合面积与房间数量", [], False, mutates=False)
def t_arch_arch_count(ctx):
    layers = {}
    for e in ctx["msp"]:
        l = str(getattr(e.dxf, "layer", "0"))
        if not l.startswith("A-"): continue
        d = layers.setdefault(l, {"count": 0, "area_m2": 0.0}); d["count"] += 1
        if _closed(e): d["area_m2"] += abs(_poly_area(_poly_points(e))) / 1e6
    rows = [{"layer": k, "count": v["count"], "area_m2": round(v["area_m2"], 3)} for k, v in sorted(layers.items())]
    return _ret([], f"建筑图层统计：{len(rows)} 个图层", result={"layers": rows})


def _stair_treads(msp, doc, pts_fn, steps, origin, angle, layer):
    hs = []
    for i in range(1, steps):
        a, b = pts_fn(i / steps); a = _rotate_pt(a, origin, angle); b = _rotate_pt(b, origin, angle); hs.append(_line(msp, doc, a, b, layer).dxf.handle)
    return hs


@tool("arch_stair_straight", "楼梯与屋顶", "直线梯段 / 参数楼梯", "生成直线梯段轮廓、踏步线与上行文字",
      [_p(key="x", label="起点 X", type="number", default=0), _p(key="y", label="起点 Y", type="number", default=0),
       _p(key="width", label="梯段宽", type="number", default=1200), _p(key="run", label="梯段长", type="number", default=3000),
       _p(key="steps", label="踏步数", type="number", default=12), _p(key="angle", label="旋转 °", type="number", default=0)], False, True)
def t_arch_stair_straight(ctx):
    p = ctx["params"]; x, y, w, run = _n(p, "x"), _n(p, "y"), max(100, _n(p, "width", 1200)), max(100, _n(p, "run", 3000)); steps = max(2, min(200, _i(p, "steps", 12))); ang = _n(p, "angle", 0); origin = (x, y); layer = "A-STAIR"
    pts = [_rotate_pt(q, origin, ang) for q in [(x, y), (x+w, y), (x+w, y+run), (x, y+run)]]; hs = [_poly(ctx["msp"], ctx["doc"], pts, layer, True).dxf.handle]
    hs += _stair_treads(ctx["msp"], ctx["doc"], lambda t: ((x, y+t*run), (x+w, y+t*run)), steps, origin, ang, layer)
    txt = _rotate_pt((x+w/2, y+run+180), origin, ang); t = _text(ctx["msp"], ctx["doc"], "上 UP", txt[0], txt[1], 130, layer, rotation=ang, align="center"); hs.append(t.dxf.handle)
    return _ret([str(v) for v in hs], f"已生成直线梯段（{steps} 步）")


@tool("arch_stair_u", "楼梯与屋顶", "双跑楼梯 / 多跑楼梯", "生成双跑楼梯（两跑 + 休息平台 + 踏步）",
      [_p(key="x", label="起点 X", type="number", default=0), _p(key="y", label="起点 Y", type="number", default=0),
       _p(key="width", label="单跑宽", type="number", default=1200), _p(key="gap", label="梯井宽", type="number", default=200),
       _p(key="run", label="梯段长", type="number", default=2600), _p(key="landing", label="平台宽", type="number", default=1200),
       _p(key="steps", label="每跑步数", type="number", default=10), _p(key="angle", label="旋转 °", type="number", default=0)], False, True)
def t_arch_stair_u(ctx):
    p = ctx["params"]; x, y, w, gap, run, land = _n(p, "x"), _n(p, "y"), max(100, _n(p, "width", 1200)), max(0, _n(p, "gap", 200)), max(100, _n(p, "run", 2600)), max(100, _n(p, "landing", 1200)); steps = max(2, min(100, _i(p, "steps", 10))); ang = _n(p, "angle", 0); origin = (x, y); layer = "A-STAIR"
    total_w = 2*w + gap; depth = run + land
    pts = [_rotate_pt(q, origin, ang) for q in [(x, y), (x+total_w, y), (x+total_w, y+depth), (x, y+depth)]]; hs = [_poly(ctx["msp"], ctx["doc"], pts, layer, True).dxf.handle]
    # 休息平台与梯井分界
    for seg in [((x, y+depth), (x+total_w, y+depth)), ((x, y+run), (x+total_w, y+run)), ((x+w, y), (x+w, y+run)), ((x+w+gap, y), (x+w+gap, y+run))]:
        a, b = _rotate_pt(seg[0], origin, ang), _rotate_pt(seg[1], origin, ang); hs.append(_line(ctx["msp"], ctx["doc"], a, b, layer).dxf.handle)
    for i in range(1, steps):
        t = i / steps
        for seg in [((x, y+t*run), (x+w, y+t*run)), ((x+w+gap, y+t*run), (x+total_w, y+t*run))]:
            a, b = _rotate_pt(seg[0], origin, ang), _rotate_pt(seg[1], origin, ang); hs.append(_line(ctx["msp"], ctx["doc"], a, b, layer).dxf.handle)
    tpos = _rotate_pt((x+total_w/2, y+depth+180), origin, ang); t = _text(ctx["msp"], ctx["doc"], "上 UP", tpos[0], tpos[1], 130, layer, rotation=ang, align="center"); hs.append(t.dxf.handle)
    return _ret([str(v) for v in hs], f"已生成双跑楼梯（每跑 {steps} 步）")


@tool("arch_stair_spiral", "楼梯与屋顶", "圆弧梯段 / 螺旋楼梯", "按内外半径与起止角生成旋转楼梯",
      [_p(key="cx", label="圆心 X", type="number", default=0), _p(key="cy", label="圆心 Y", type="number", default=0),
       _p(key="inner_r", label="内半径", type="number", default=400), _p(key="outer_r", label="外半径", type="number", default=1600),
       _p(key="steps", label="踏步数", type="number", default=16), _p(key="start_angle", label="起始角 °", type="number", default=0),
       _p(key="end_angle", label="终止角 °", type="number", default=270)], False, True)
def t_arch_stair_spiral(ctx):
    p = ctx["params"]; c = (_n(p, "cx"), _n(p, "cy")); ri = max(10, _n(p, "inner_r", 400)); ro = max(ri+20, _n(p, "outer_r", 1600)); steps = max(3, min(100, _i(p, "steps", 16))); a0 = _n(p, "start_angle", 0); a1 = _n(p, "end_angle", 270); layer = "A-STAIR"
    hs = [_arc(ctx["msp"], ctx["doc"], c, ri, a0, a1, layer), _arc(ctx["msp"], ctx["doc"], c, ro, a0, a1, layer), _circle(ctx["msp"], ctx["doc"], c, ri*0.35, layer)]
    for i in range(steps + 1):
        a = radians(a0 + (a1-a0)*i/steps); hs.append(_line(ctx["msp"], ctx["doc"], (c[0]+ri*cos(a), c[1]+ri*sin(a)), (c[0]+ro*cos(a), c[1]+ro*sin(a)), layer).dxf.handle)
    return _ret([str(v) for v in hs], f"已生成螺旋梯段（{steps} 步）")


@tool("arch_elevator", "楼梯与屋顶", "电梯 / 自动扶梯", "生成电梯平面符号（井道、门、文字）",
      [_p(key="x", label="X", type="number", default=0), _p(key="y", label="Y", type="number", default=0),
       _p(key="width", label="宽", type="number", default=2000), _p(key="depth", label="深", type="number", default=2000)], False, True)
def t_arch_elevator(ctx):
    p = ctx["params"]; x, y, w, d = _n(p, "x"), _n(p, "y"), max(200, _n(p, "width", 2000)), max(200, _n(p, "depth", 2000)); layer = "A-STAIR"; hs = [_poly(ctx["msp"], ctx["doc"], [(x,y),(x+w,y),(x+w,y+d),(x,y+d)], layer, True), _poly(ctx["msp"], ctx["doc"], [(x+120,y+d-140),(x+w-120,y+d-140),(x+w-120,y+d),(x+120,y+d)], layer, True), _text(ctx["msp"], ctx["doc"], "电梯", x+w/2, y+d/2-60, max(80, min(w,d)*0.18), layer, align="center")]
    return _ret([str(v.dxf.handle) for v in hs], "已生成电梯平面")


@tool("arch_escalator", "楼梯与屋顶", "自动扶梯 / 坡道", "生成自动扶梯平面（两条边线 + 端线 + 文字）",
      [_p(key="x1", label="起点 X", type="number", default=0), _p(key="y1", label="起点 Y", type="number", default=0),
       _p(key="x2", label="终点 X", type="number", default=3000), _p(key="y2", label="终点 Y", type="number", default=0),
       _p(key="width", label="宽度", type="number", default=1000)], False, True)
def t_arch_escalator(ctx):
    p = ctx["params"]; a = _pt(f"{p.get('x1',0)},{p.get('y1',0)}"); b = _pt(f"{p.get('x2',3000)},{p.get('y2',0)}"); w = max(100, _n(p, "width", 1000)); dx, dy = b[0]-a[0], b[1]-a[1]; ln = hypot(dx, dy) or 1; nx, ny = -dy/ln*w/2, dx/ln*w/2; layer = "A-STAIR"
    pts = [(a[0]+nx,a[1]+ny),(b[0]+nx,b[1]+ny),(b[0]-nx,b[1]-ny),(a[0]-nx,a[1]-ny)]; hs = [_poly(ctx["msp"], ctx["doc"], pts, layer, True), _line(ctx["msp"], ctx["doc"], (a[0]+nx*0.4,a[1]+ny*0.4), (b[0]+nx*0.4,b[1]+ny*0.4), layer), _line(ctx["msp"], ctx["doc"], (a[0]-nx*0.4,a[1]-ny*0.4), (b[0]-nx*0.4,b[1]-ny*0.4), layer), _text(ctx["msp"], ctx["doc"], "自动扶梯", (a[0]+b[0])/2, (a[1]+b[1])/2+w*0.75, max(80,w*0.18), layer, align="center")]
    return _ret([str(v.dxf.handle) for v in hs], "已生成自动扶梯")


def _roof_rect(ctx, p):
    x, y, w, d = _n(p, "x"), _n(p, "y"), max(10, _n(p, "width", 4000)), max(10, _n(p, "depth", 3000)); layer = "A-ROOF"; msp = ctx["msp"]; doc = ctx["doc"]
    hs = [_poly(msp, doc, [(x,y),(x+w,y),(x+w,y+d),(x,y+d)], layer, True).dxf.handle]
    return x, y, w, d, layer, msp, doc, hs


@tool("arch_roof_gable", "楼梯与屋顶", "人字坡顶 / 任意坡顶", "矩形屋顶平面 + 屋脊线 + 坡向文字",
      [_p(key="x", label="X", type="number", default=0), _p(key="y", label="Y", type="number", default=0),
       _p(key="width", label="宽", type="number", default=4000), _p(key="depth", label="深", type="number", default=3000),
       _p(key="ridge_axis", label="屋脊方向", type="select", default="horizontal", options=[["horizontal", "水平屋脊"], ["vertical", "垂直屋脊"]])], False, True)
def t_arch_roof_gable(ctx):
    x, y, w, d, layer, msp, doc, hs = _roof_rect(ctx, ctx["params"]); axis = str(ctx["params"].get("ridge_axis") or "horizontal")
    if axis == "vertical": a, b, t = (x+w/2, y), (x+w/2, y+d), (x+w/2+300, y+d/2)
    else: a, b, t = (x, y+d/2), (x+w, y+d/2), (x+w/2, y+d/2+300)
    hs += [_line(msp, doc, a, b, layer).dxf.handle, _text(msp, doc, "人字坡顶", t[0], t[1], max(80, min(w,d)*0.05), layer, align="center").dxf.handle]
    return _ret([str(v) for v in hs], "已生成人字坡顶平面")


@tool("arch_roof_hip", "楼梯与屋顶", "矩形屋顶 / 攒尖屋顶", "矩形四坡屋顶：四角到屋脊/中心交线",
      [_p(key="x", label="X", type="number", default=0), _p(key="y", label="Y", type="number", default=0),
       _p(key="width", label="宽", type="number", default=4000), _p(key="depth", label="深", type="number", default=3000),
       _p(key="mode", label="形式", type="select", default="hip", options=[["hip", "四坡/矩形屋顶"], ["pyramid", "攒尖屋顶"]])], False, True)
def t_arch_roof_hip(ctx):
    p = ctx["params"]; x, y, w, d, layer, msp, doc, hs = _roof_rect(ctx, p); mode = str(p.get("mode") or "hip")
    if mode == "pyramid":
        c = (x+w/2, y+d/2); hs += [_line(msp, doc, q, c, layer).dxf.handle for q in [(x,y),(x+w,y),(x+w,y+d),(x,y+d)]]; label = "攒尖屋顶"
    else:
        rx0, rx1, ry = x+w*0.25, x+w*0.75, y+d/2; hs += [_line(msp, doc, (rx0,ry),(rx1,ry), layer).dxf.handle]
        hs += [_line(msp, doc, q, r, layer).dxf.handle for q, r in [((x,y),(rx0,ry)),((x+w,y),(rx1,ry)),((x+w,y+d),(rx1,ry)),((x,y+d),(rx0,ry))]]; label = "四坡屋顶"
    hs.append(_text(msp, doc, label, x+w/2, y+d/2, max(80, min(w,d)*0.045), layer, align="center").dxf.handle)
    return _ret([str(v) for v in hs], "已生成屋顶平面")


@tool("arch_roof_shed", "楼梯与屋顶", "单坡屋顶 / 搜屋顶线", "矩形屋面 + 坡向箭头",
      [_p(key="x", label="X", type="number", default=0), _p(key="y", label="Y", type="number", default=0),
       _p(key="width", label="宽", type="number", default=4000), _p(key="depth", label="深", type="number", default=3000)], False, True)
def t_arch_roof_shed(ctx):
    x, y, w, d, layer, msp, doc, hs = _roof_rect(ctx, ctx["params"]); hs += [_line(msp, doc, (x+w/2,y+d*0.2),(x+w/2,y+d*0.8),layer).dxf.handle, _poly(msp, doc, [(x+w/2,y+d*0.8),(x+w/2-160,y+d*0.8-280),(x+w/2+160,y+d*0.8-280)],layer,True).dxf.handle, _text(msp, doc, "坡度 i", x+w/2+220, y+d*0.55, max(80,w*0.025), layer).dxf.handle]
    return _ret([str(v) for v in hs], "已生成单坡屋顶")


# ───────────────── 场地、防火与图块图案 ─────────────────
@tool("site_parking", "场地布置", "车位布置 / 车位编号 / 车位统计", "生成一行车位矩形与编号",
      [_p(key="x", label="起点 X", type="number", default=0), _p(key="y", label="起点 Y", type="number", default=0),
       _p(key="count", label="车位数", type="number", default=6), _p(key="stall_width", label="车位宽", type="number", default=2500),
       _p(key="stall_depth", label="车位深", type="number", default=5000), _p(key="start_no", label="起始编号", type="number", default=1)], False, True)
def t_site_parking(ctx):
    p = ctx["params"]; x, y, n, sw, sd, no = _n(p, "x"), _n(p, "y"), max(1, min(200, _i(p, "count", 6))), max(200, _n(p, "stall_width", 2500)), max(200, _n(p, "stall_depth", 5000)), _i(p, "start_no", 1); layer = "A-SITE-PARK"; hs = []
    for k in range(n + 1): hs.append(_line(ctx["msp"], ctx["doc"], (x+k*sw, y), (x+k*sw, y+sd), layer).dxf.handle)
    hs += [_line(ctx["msp"], ctx["doc"], (x, y), (x+n*sw, y), layer).dxf.handle, _line(ctx["msp"], ctx["doc"], (x, y+sd), (x+n*sw, y+sd), layer).dxf.handle]
    for k in range(n): hs.append(_text(ctx["msp"], ctx["doc"], f"P{no+k}", x+k*sw+sw/2, y+sd/2, min(160, sw*0.06), layer, align="center").dxf.handle)
    return _ret([str(v) for v in hs], f"已生成 {n} 个车位")


@tool("site_trees", "场地布置", "成片布树 / 树名标注 / 树木统计", "按行列种植树木圆 + 十字树心 + 编号",
      [_p(key="x", label="起点 X", type="number", default=0), _p(key="y", label="起点 Y", type="number", default=0),
       _p(key="rows", label="行数", type="number", default=2), _p(key="cols", label="列数", type="number", default=5),
       _p(key="col_spacing", label="列距", type="number", default=5000), _p(key="row_spacing", label="行距", type="number", default=5000),
       _p(key="radius", label="树冠半径", type="number", default=1200), _p(key="label", label="树名", type="text", default="乔木")], False, True)
def t_site_trees(ctx):
    p = ctx["params"]; x, y = _n(p, "x"), _n(p, "y"); rows, cols = max(1, min(30, _i(p, "rows", 2))), max(1, min(50, _i(p, "cols", 5))); cs, rs = max(500, _n(p, "col_spacing", 5000)), max(500, _n(p, "row_spacing", 5000)); r = max(100, _n(p, "radius", 1200)); layer = "A-SITE-TREE"; hs = []; k = 0
    for j in range(rows):
        for i in range(cols):
            k += 1; cx, cy = x + i*cs, y + j*rs
            hs += [_circle(ctx["msp"], ctx["doc"], (cx, cy), r, layer).dxf.handle, _line(ctx["msp"], ctx["doc"], (cx-r*0.25, cy), (cx+r*0.25, cy), layer).dxf.handle, _line(ctx["msp"], ctx["doc"], (cx, cy-r*0.25), (cx, cy+r*0.25), layer).dxf.handle, _text(ctx["msp"], ctx["doc"], f"{p.get('label') or '乔木'}{k}", cx, cy-r*1.25, max(80, r*0.14), layer, align="center").dxf.handle]
    return _ret([str(v) for v in hs], f"已生成 {k} 棵树木符号")


@tool("site_redline", "场地布置", "场地红线 / 红线退让", "生成红线边界闭合多段线",
      [_p(key="x", label="X", type="number", default=0), _p(key="y", label="Y", type="number", default=0),
       _p(key="width", label="宽", type="number", default=30000), _p(key="depth", label="深", type="number", default=20000)], False, True)
def t_site_redline(ctx):
    p = ctx["params"]; x, y, w, d = _n(p, "x"), _n(p, "y"), max(100, _n(p, "width", 30000)), max(100, _n(p, "depth", 20000)); e = _poly(ctx["msp"], ctx["doc"], [(x,y),(x+w,y),(x+w,y+d),(x,y+d)], "A-SITE-REDLINE", True)
    t = _text(ctx["msp"], ctx["doc"], "用地红线", x+w/2, y+d+400, max(200, min(w,d)*0.018), "A-SITE-REDLINE", align="center")
    return _ret([str(e.dxf.handle), str(t.dxf.handle)], "已生成场地红线")


@tool("site_setback", "场地布置", "红线退让 / 退界", "对闭合多段线向内偏移生成退线；未选择时按参数矩形生成",
      [_p(key="distance", label="退让距离", type="number", default=3000), _p(key="x", label="未选实体时的 X", type="number", default=0),
       _p(key="y", label="未选实体时的 Y", type="number", default=0), _p(key="width", label="宽", type="number", default=30000),
       _p(key="depth", label="深", type="number", default=20000)], False, True)
def t_site_setback(ctx):
    p = ctx["params"]; dist = max(1, _n(p, "distance", 3000)); polies = [e for e in ctx.get("selected", []) if _closed(e)]; hs = []
    if not polies:
        x, y, w, d = _n(p, "x"), _n(p, "y"), max(dist*2+100, _n(p, "width", 30000)), max(dist*2+100, _n(p, "depth", 20000)); inner = _offset_poly([(x,y),(x+w,y),(x+w,y+d),(x,y+d)], -dist, True)
    else:
        inner = None
    for e in (polies or [None]):
        pts = inner if e is None else _offset_poly(_poly_points(e), -dist, True)
        if len(pts) < 3: continue
        d = _poly(ctx["msp"], ctx["doc"], pts, "A-SITE-SETBACK", True); hs.append(d.dxf.handle)
    if not hs: raise DocumentError("退让距离过大，无法形成有效边界")
    return _ret([str(v) for v in hs], f"已生成退让线（{dist:g}）")


@tool("site_origin", "场地布置", "设坐标系 / 坐标标注", "在指定点设置坐标原点符号并标注 N/E",
      [_p(key="x", label="X", type="number", default=0), _p(key="y", label="Y", type="number", default=0)], False, True)
def t_site_origin(ctx):
    p = ctx["params"]; x, y = _n(p, "x"), _n(p, "y"); layer = "A-SITE-DATUM"; msp = ctx["msp"]; doc = ctx["doc"]
    hs = [_line(msp, doc, (x-600,y), (x+1500,y), layer), _line(msp, doc, (x,y-600), (x,y+1500), layer), _poly(msp, doc, [(x+1500,y),(x+1200,y+100),(x+1200,y-100)], layer, True), _poly(msp, doc, [(x,y+1500),(x-100,y+1200),(x+100,y+1200)], layer, True), _text(msp, doc, "坐标原点 (0,0)", x+200, y+180, 130, layer)]
    return _ret([str(v.dxf.handle) for v in hs], "已生成坐标原点标记")


@tool("site_extinguisher", "场地与防火", "局部灭火 / 灭火器布置", "布置灭火器圆形符号并标注",
      [_p(key="x", label="X", type="number", default=0), _p(key="y", label="Y", type="number", default=0),
       _p(key="count", label="数量", type="number", default=2), _p(key="spacing", label="间距", type="number", default=1200)], False, True)
def t_site_extinguisher(ctx):
    p = ctx["params"]; x, y, n, sp = _n(p, "x"), _n(p, "y"), max(1, min(50, _i(p, "count", 2))), max(200, _n(p, "spacing", 1200)); layer = "A-FIRE-EQUIP"; msp = ctx["msp"]; doc = ctx["doc"]; hs = []
    for k in range(n):
        cx = x + k * sp; hs += [_circle(msp, doc, (cx, y), 180, layer).dxf.handle, _line(msp, doc, (cx-95, y), (cx+95, y), layer).dxf.handle, _line(msp, doc, (cx, y-95), (cx, y+95), layer).dxf.handle, _text(msp, doc, "灭火器", cx, y-340, 100, layer, align="center").dxf.handle]
    return _ret([str(v) for v in hs], f"已布置 {n} 处灭火器")


@tool("site_exit", "场地与防火", "疏散出口 / 安全出口", "生成出口箭头与文字", [_p(key="x", label="X", type="number", default=0), _p(key="y", label="Y", type="number", default=0), _p(key="angle", label="方向 °", type="number", default=0)], False, True)
def t_site_exit(ctx):
    p = ctx["params"]; x, y, ang = _n(p, "x"), _n(p, "y"), _n(p, "angle", 0); layer = "A-FIRE-EXIT"
    pts = [_rotate_pt(q, (x, y), ang) for q in [(x-400,y),(x+300,y),(x+300,y+140),(x+650,y),(x+300,y-140),(x+300,y)]]; hs = [_poly(ctx["msp"], ctx["doc"], pts, layer, False), _text(ctx["msp"], ctx["doc"], "安全出口", x, y+350, 130, layer, align="center")]
    return _ret([str(v.dxf.handle) for v in hs], "已生成安全出口标识")


@tool("site_firezone", "场地与防火", "分区创建 / 防火分区", "生成防火分区边界矩形与名称面积文字",
      [_p(key="x", label="X", type="number", default=0), _p(key="y", label="Y", type="number", default=0),
       _p(key="width", label="宽", type="number", default=8000), _p(key="depth", label="深", type="number", default=6000),
       _p(key="name", label="分区名", type="text", default="防火分区1")], False, True)
def t_site_firezone(ctx):
    p = ctx["params"]; x, y, w, d = _n(p, "x"), _n(p, "y"), max(100, _n(p, "width", 8000)), max(100, _n(p, "depth", 6000)); layer = "A-FIRE-ZONE"
    e = ctx["msp"].add_lwpolyline([(x,y),(x+w,y),(x+w,y+d),(x,y+d)], close=True, dxfattribs={"layer": layer}); e.dxf.linetype = "DASHED"
    t = _text(ctx["msp"], ctx["doc"], f"{p.get('name') or '防火分区'}  {w*d/1e6:.1f} m²", x+w/2, y+d/2, max(120, min(w,d)*0.03), layer, align="center")
    return _ret([str(e.dxf.handle), str(t.dxf.handle)], "已生成防火分区")


@tool("blk_hatch", "图块与图案", "填充面积 / 图案填充", "在选中的闭合多段线内添加填充（SOLID / ANSI31 / ANSI37）",
      [_p(key="pattern", label="图案", type="select", default="SOLID", options=[["SOLID", "SOLID 实心"], ["ANSI31", "ANSI31 斜线"], ["ANSI37", "ANSI37 交叉线"], ["AR-CONC", "AR-CONC 混凝土"]]),
       _p(key="scale", label="图案比例", type="number", default=100), _p(key="color", label="ACI 颜色", type="number", default=8)], True, True)
def t_blk_hatch(ctx):
    p = ctx["params"]; es = _sel(ctx); pattern = str(p.get("pattern") or "SOLID").upper(); scale = max(0.01, _n(p, "scale", 100)); color = int(_n(p, "color", 8)); hs = []
    for e in es:
        if not _closed(e): continue
        h = ctx["msp"].add_hatch(color=color, dxfattribs={"layer": "A-HATCH"})
        h.paths.add_polyline_path(_poly_points(e), is_closed=True)
        if pattern != "SOLID":
            try: h.set_pattern_fill(pattern, scale=scale, angle=0)
            except Exception: h.set_pattern_fill("ANSI31", scale=scale, angle=0)
        hs.append(h.dxf.handle)
    if not hs: raise DocumentError("请选择闭合多段线作为填充边界")
    return _ret([str(v) for v in hs], f"已填充 {len(hs)} 个闭合区域")


@tool("blk_list", "图块与图案", "通用图库 / 动态图库 / 构件库", "列出当前图纸的块定义", [], False, mutates=False)
def t_blk_list(ctx):
    names = sorted({b.name for b in ctx["doc"].blocks if not b.name.startswith("*")})
    return _ret([], f"块定义 {len(names)} 个：" + "、".join(names[:20]), result={"blocks": names})


@tool("blk_insert", "图块与图案", "插入图块", "插入已有块定义（名称、位置、缩放、旋转）",
      [_p(key="name", label="块名", type="text", default=""), _p(key="x", label="X", type="number", default=0), _p(key="y", label="Y", type="number", default=0),
       _p(key="scale", label="缩放", type="number", default=1), _p(key="rotation", label="旋转 °", type="number", default=0)], False, True)
def t_blk_insert(ctx):
    p = ctx["params"]; name = str(p.get("name") or "").strip()
    if not name or name not in ctx["doc"].blocks: raise DocumentError("块定义不存在：" + name)
    ref = ctx["msp"].add_blockref(name, (_n(p, "x"), _n(p, "y")), dxfattribs={"xscale": _n(p, "scale", 1), "yscale": _n(p, "scale", 1), "rotation": _n(p, "rotation")})
    return _ret([str(ref.dxf.handle)], f"已插入图块 {name}")


@tool("blk_define", "图块与图案", "创建图块（选中对象→块）", "把选中实体收集为块定义并替换为一个块引用，便于复用",
      [_p(key="name", label="新块名", type="text", default="MOH_BLOCK")], True, True)
def t_blk_define(ctx):
    es = _sel(ctx); name = str(ctx["params"].get("name") or "MOH_BLOCK").strip() or "MOH_BLOCK"
    if name in ctx["doc"].blocks: raise DocumentError("块名已存在：" + name)
    blk = ctx["doc"].blocks.new(name=name)
    for e in es: blk.add_entity(e.copy())
    for e in es: e.destroy()
    ref = ctx["msp"].add_blockref(name, (0, 0)); return _ret([str(ref.dxf.handle)], f"已创建并插入图块 {name}（{len(es)} 个对象）")


@tool("blk_rename", "图块与图案", "图块改名", "重命名块定义（引用随之更新）", [_p(key="old", label="原块名", type="text", default=""), _p(key="new", label="新块名", type="text", default="")], False)
def t_blk_rename(ctx):
    old, new = str(ctx["params"].get("old") or "").strip(), str(ctx["params"].get("new") or "").strip()
    if not old or old not in ctx["doc"].blocks: raise DocumentError("原块名不存在")
    if not new or new in ctx["doc"].blocks: raise DocumentError("新块名无效或已存在")
    try: ctx["doc"].blocks.rename_block(old, new)
    except Exception as exc: raise DocumentError("块改名失败：" + str(exc))
    return _ret([], f"块 {old} 已改名为 {new}")


@tool("blk_replace_text", "图块与图案", "改块内字", "在全部块定义内查找替换文字", [_p(key="find", label="查找", type="text", default=""), _p(key="replace", label="替换为", type="text", default="")])
def t_blk_replace_text(ctx):
    find, rep = str(ctx["params"].get("find") or ""), str(ctx["params"].get("replace") or ""); n = 0
    if not find: raise DocumentError("查找内容为空")
    for b in ctx["doc"].blocks:
        for e in b:
            try:
                if e.dxftype() == "TEXT":
                    v = str(e.dxf.text); e.dxf.text = v.replace(find, rep); n += (1 if e.dxf.text != v else 0)
                elif e.dxftype() == "MTEXT":
                    v = e.text; e.text = v.replace(find, rep); n += (1 if e.text != v else 0)
            except Exception: pass
    return _ret([], f"块内文字已替换 {n} 处")


def run(ctx: dict) -> dict:
    """执行一条工具箱命令。ctx: doc,msp,selected,params,active_layer,meta。"""
    tid = str(ctx.get("tool") or "")
    if tid not in TOOLS: raise DocumentError("未知 CAD 工具：" + tid)
    t = TOOLS[tid]; params = ctx.get("params") if isinstance(ctx.get("params"), dict) else {}
    if t["needs_selection"] and not ctx.get("selected"): raise DocumentError("请先在画布选择实体")
    ctx = {**ctx, "params": params, "_selected": ctx.get("selected") or []}
    res = t["fn"](ctx)
    if not isinstance(res, dict): res = _ret(res or [])
    res.setdefault("handles", []); res.setdefault("message", ""); res.setdefault("result", {}); res.setdefault("meta", {})
    res["select_result"] = bool(res.get("select_result") or t["select_result"])
    return res


# 兼容 fillet 中 math 引用（顶部只导入 math 函数，这里补模块对象）。
import math as _math
globals()["math"] = _math
