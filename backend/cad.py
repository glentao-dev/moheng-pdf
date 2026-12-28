"""墨衡 PDF 6.1 · 本地 CAD 编辑模块（DXF 全功能二维编辑 + DWG 导入）。

数据模型以 ezdxf（MIT）的 DXF 文档为中心：模型空间实体、图层、块、标注均由
原库读写；界面拿到简化图元 JSON 后在 Canvas 本地绘制与交互。DWG 通过
LibreDWG 转 DXF 后编辑；DWG 导出在可用转换器时尝试，否则明确返回转换器错误。
"""
from __future__ import annotations

from copy import deepcopy
from datetime import datetime, timezone
from hashlib import sha256
from pathlib import Path
from threading import RLock
from typing import Any, Callable
from uuid import uuid4
import json
import math
import os
import re
import shutil
import subprocess
import tempfile

import ezdxf
from ezdxf import colors as ezcolors
from ezdxf import bbox as ezbbox
from ezdxf import path as ezpath
from ezdxf.math import Matrix44

from . import tooldiscovery
from .core import DocumentError, atomic_json, safe_name, utcnow

_NO_WINDOW = {"creationflags": getattr(subprocess, "CREATE_NO_WINDOW", 0)} if os.name == "nt" else {}
_CAD_LAYERS = {
    "A-WALL": (7, 35), "A-DOOR": (30, 18), "A-WINDOW": (4, 25), "A-COLS": (1, 35),
    "A-ANNO": (2, 18), "A-DIMS": (3, 13), "A-WALL-CENTER": (8, 13),
}
_ARCH_LAYERS = set(_CAD_LAYERS) | {"A-WALL-CENTER"}


def _num(value, default=0.0) -> float:
    try:
        n = float(value)
        return n if math.isfinite(n) else float(default)
    except (TypeError, ValueError):
        return float(default)


def _pt(value, fallback=(0.0, 0.0)) -> tuple[float, float]:
    if isinstance(value, (list, tuple)) and len(value) >= 2:
        return _num(value[0], fallback[0]), _num(value[1], fallback[1])
    if isinstance(value, dict):
        return _num(value.get("x"), fallback[0]), _num(value.get("y"), fallback[1])
    return float(fallback[0]), float(fallback[1])


def _xy(value) -> list[float]:
    try:
        return [round(float(value[0]), 5), round(float(value[1]), 5)]
    except Exception:
        return [0.0, 0.0]


def _hex(rgb) -> str:
    try:
        r, g, b = [max(0, min(255, int(v))) for v in rgb[:3]]
        return f"#{r:02x}{g:02x}{b:02x}"
    except Exception:
        return "#222222"


_DXF_UNICODE_RE = re.compile(r"\\U\+([0-9A-Fa-f]{4})")


def _decode_dxf_unicode(value):
    if not isinstance(value, str) or "\\U+" not in value:
        return value
    return _DXF_UNICODE_RE.sub(lambda m: chr(int(m.group(1), 16)), value)


def _aci_hex(aci, default=7) -> str:
    try:
        c = int(aci)
        if c == 7:
            # ACI 7 在深色 CAD 里显示白色，在纸面/浅色工作台用黑墨显示。
            return "#222222"
        if c in (0, 256):
            c = default
        if c == 7:
            return "#222222"
        return _hex(ezcolors.aci2rgb(c))
    except Exception:
        return "#222222"


def _parse_hex(value: str | None) -> tuple[int, int, int] | None:
    if not value:
        return None
    s = str(value).strip()
    if s.lower() in ("bylayer", "layer", "auto"):
        return None
    m = re.fullmatch(r"#?([0-9a-fA-F]{6})", s)
    if not m:
        return None
    h = m.group(1)
    return int(h[0:2], 16), int(h[2:4], 16), int(h[4:6], 16)


def _layer_obj(doc, name: str):
    try:
        return doc.layers.get(name)
    except Exception:
        return None


def _entity_color(entity, layer) -> str:
    try:
        rgb = entity.rgb
        if rgb is not None:
            return _hex(rgb)
    except Exception:
        pass
    try:
        c = int(getattr(entity.dxf, "color", 256))
    except Exception:
        c = 256
    if c == 0:
        return "#222222"
    if c == 7:
        return "#222222"
    if c == 256 and layer is not None:
        try:
            lrgb = layer.rgb
            if lrgb is not None:
                return _hex(lrgb)
        except Exception:
            pass
        try:
            return _aci_hex(layer.dxf.color)
        except Exception:
            return "#222222"
    return _aci_hex(c, 7)


def _entity_linetype(entity, layer) -> str:
    try:
        lt = str(entity.dxf.linetype or "BYLAYER").upper()
    except Exception:
        lt = "BYLAYER"
    if lt == "BYLAYER" and layer is not None:
        try:
            lt = str(layer.dxf.linetype or "CONTINUOUS").upper()
        except Exception:
            lt = "CONTINUOUS"
    return lt


def _is_dashed(lt: str) -> bool:
    up = str(lt or "").upper()
    return any(k in up for k in ("DASH", "HIDDEN", "CENTER", "DOT", "PHANTOM"))


def _sample_arc(cx, cy, r, a0, a1, steps=20):
    a0 = float(a0) % 360.0
    a1 = float(a1) % 360.0
    if a1 <= a0:
        a1 += 360.0
    pts = []
    for i in range(steps + 1):
        a = math.radians(a0 + (a1 - a0) * i / steps)
        pts.append([cx + r * math.cos(a), cy + r * math.sin(a)])
    return pts


def _text_corners(x, y, text, height, rotation=0.0):
    lines = str(text or "").splitlines() or [""]
    w = max(1, max(len(line) for line in lines)) * height * 0.62
    h = height * max(1, len(lines)) * 1.25
    a = math.radians(float(rotation or 0.0))
    ca, sa = math.cos(a), math.sin(a)
    out = []
    for dx, dy in ((0, 0), (w, 0), (w, h), (0, h)):
        out.append([x + dx * ca - dy * sa, y + dx * sa + dy * ca])
    return out, w, h


def _prims_bbox(prims: list[dict]) -> list[float] | None:
    xs: list[float] = []
    ys: list[float] = []
    for p in prims:
        k = p.get("kind")
        if k == "line":
            xs += [p["x1"], p["x2"]]
            ys += [p["y1"], p["y2"]]
        elif k == "polyline":
            for x, y in p.get("points") or []:
                xs.append(x)
                ys.append(y)
        elif k == "circle":
            xs += [p["cx"] - p["r"], p["cx"] + p["r"]]
            ys += [p["cy"] - p["r"], p["cy"] + p["r"]]
        elif k == "arc":
            pts = _sample_arc(p["cx"], p["cy"], p["r"], p["start"], p["end"], 24)
            xs += [q[0] for q in pts]
            ys += [q[1] for q in pts]
        elif k == "text":
            corners, _, _ = _text_corners(p["x"], p["y"], p.get("text", ""), p.get("height", 2.5), p.get("rotation", 0))
            xs += [q[0] for q in corners]
            ys += [q[1] for q in corners]
        elif k in ("point", "bbox"):
            xs += [p.get("x0", p.get("x", 0)), p.get("x1", p.get("x", 0))]
            ys += [p.get("y0", p.get("y", 0)), p.get("y1", p.get("y", 0))]
    if not xs or not ys:
        return None
    return [min(xs), min(ys), max(xs), max(ys)]


def _entity_prims(entity, doc, layer_name: str, depth: int = 0, inherited_layer: str | None = None) -> list[dict]:
    if depth > 5:
        return []
    try:
        dxftype = entity.dxftype()
    except Exception:
        return []
    try:
        own_layer = str(getattr(entity.dxf, "layer", "0") or "0")
    except Exception:
        own_layer = "0"
    layer_name = inherited_layer if inherited_layer and own_layer in ("0", "") else (own_layer or layer_name or "0")
    layer = _layer_obj(doc, layer_name)
    color = _entity_color(entity, layer)
    dashed = _is_dashed(_entity_linetype(entity, layer))
    base = {"color": color, "dashed": dashed}
    prims: list[dict] = []

    def add(kind, **kw):
        data = dict(base)
        data.update({"kind": kind, **kw})
        prims.append(data)

    try:
        if dxftype == "LINE":
            s, e = entity.dxf.start, entity.dxf.end
            add("line", x1=float(s.x), y1=float(s.y), x2=float(e.x), y2=float(e.y))
        elif dxftype == "LWPOLYLINE":
            pts = [[float(x), float(y)] for x, y in entity.get_points("xy")]
            if len(pts) >= 2:
                add("polyline", points=pts, closed=bool(entity.closed))
        elif dxftype == "POLYLINE":
            pts = [[float(v.dxf.location.x), float(v.dxf.location.y)] for v in entity.vertices]
            if len(pts) >= 2:
                add("polyline", points=pts, closed=bool(entity.is_closed))
        elif dxftype == "CIRCLE":
            c, r = entity.dxf.center, float(entity.dxf.radius)
            add("circle", cx=float(c.x), cy=float(c.y), r=r)
        elif dxftype == "ARC":
            c, r = entity.dxf.center, float(entity.dxf.radius)
            add("arc", cx=float(c.x), cy=float(c.y), r=r, start=float(entity.dxf.start_angle), end=float(entity.dxf.end_angle))
        elif dxftype == "TEXT":
            ins = entity.dxf.insert
            text = entity.plain_text() if hasattr(entity, "plain_text") else str(getattr(entity.dxf, "text", "") or "")
            add("text", x=float(ins.x), y=float(ins.y), text=text, height=float(getattr(entity.dxf, "height", 2.5) or 2.5), rotation=float(getattr(entity.dxf, "rotation", 0) or 0))
        elif dxftype == "MTEXT":
            ins = entity.dxf.insert
            text = entity.plain_text() if hasattr(entity, "plain_text") else str(entity.text or "")
            try:
                rot = float(entity.get_rotation())
            except Exception:
                rot = 0.0
            add("text", x=float(ins.x), y=float(ins.y), text=text, height=float(getattr(entity.dxf, "char_height", 2.5) or 2.5), rotation=rot)
        elif dxftype == "POINT":
            loc = entity.dxf.location
            add("point", x=float(loc.x), y=float(loc.y))
        elif dxftype in ("SOLID", "TRACE", "3DFACE"):
            verts = [entity.dxf.vtx0, entity.dxf.vtx1, entity.dxf.vtx2]
            if dxftype == "3DFACE":
                verts.append(entity.dxf.vtx3)
            pts = [[float(v.x), float(v.y)] for v in verts]
            add("polyline", points=pts, closed=True)
        elif dxftype in ("ELLIPSE", "SPLINE"):
            p = ezpath.make_path(entity)
            pts = [[float(v.x), float(v.y)] for v in p.flattening(0.5)]
            if len(pts) >= 2:
                add("polyline", points=pts, closed=False)
        elif dxftype == "HATCH":
            try:
                for hp in ezpath.from_hatch(entity):
                    pts = [[float(v.x), float(v.y)] for v in hp.flattening(0.5)]
                    if len(pts) >= 2:
                        add("polyline", points=pts, closed=True)
            except Exception:
                pass
        elif dxftype in ("INSERT", "DIMENSION", "LEADER", "MLEADER", "ARC_DIMENSION", "LARGE_RADIAL_DIMENSION"):
            try:
                for child in entity.virtual_entities():
                    prims.extend(_entity_prims(child, doc, layer_name, depth + 1, layer_name))
            except Exception:
                pass
    except Exception:
        prims = []
    if not prims:
        try:
            ext = ezbbox.extents([entity], fast=False)
            if ext.has_data:
                add("bbox", x0=float(ext.extmin.x), y0=float(ext.extmin.y), x1=float(ext.extmax.x), y1=float(ext.extmax.y))
        except Exception:
            pass
    return prims


def _entity_label(entity) -> str:
    t = entity.dxftype()
    try:
        if t == "TEXT":
            return str(getattr(entity.dxf, "text", "") or "")[:80]
        if t == "MTEXT":
            return str(entity.plain_text() or "")[:80]
        if t == "LINE":
            s, e = entity.dxf.start, entity.dxf.end
            return f"({s.x:.1f}, {s.y:.1f}) → ({e.x:.1f}, {e.y:.1f})"
        if t == "CIRCLE":
            return f"R={entity.dxf.radius:g}"
        if t == "ARC":
            return f"R={entity.dxf.radius:g} · {entity.dxf.start_angle:g}°–{entity.dxf.end_angle:g}°"
        if t == "LWPOLYLINE":
            return f"{len(entity)} vertices" + (" · closed" if entity.closed else "")
        if t == "DIMENSION":
            try:
                return f"{float(entity.get_measurement()):.2f}"
            except Exception:
                return "DIMENSION"
    except Exception:
        pass
    return t


def _entity_props(entity) -> dict:
    """给前端属性面板回填的原始可编辑参数。"""
    t = entity.dxftype()
    try:
        if t == "LINE":
            return {"start": _xy(entity.dxf.start), "end": _xy(entity.dxf.end)}
        if t == "CIRCLE":
            return {"center": _xy(entity.dxf.center), "radius": float(entity.dxf.radius)}
        if t == "ARC":
            return {"center": _xy(entity.dxf.center), "radius": float(entity.dxf.radius),
                    "start_angle": float(entity.dxf.start_angle), "end_angle": float(entity.dxf.end_angle)}
        if t == "LWPOLYLINE":
            return {"points": [[round(float(x), 5), round(float(y), 5)] for x, y in entity.get_points("xy")], "closed": bool(entity.closed)}
        if t in ("TEXT", "MTEXT"):
            if t == "TEXT":
                return {"insert": _xy(entity.dxf.insert), "text": str(entity.plain_text() if hasattr(entity, "plain_text") else entity.dxf.text),
                        "height": float(entity.dxf.height), "rotation": float(getattr(entity.dxf, "rotation", 0) or 0)}
            return {"insert": _xy(entity.dxf.insert), "text": str(entity.plain_text()), "height": float(entity.dxf.char_height),
                    "rotation": float(entity.get_rotation()) if hasattr(entity, "get_rotation") else 0.0}
        if t == "POINT":
            return {"position": _xy(entity.dxf.location)}
    except Exception:
        return {}
    return {}


def _layer_info(layer) -> dict:
    try:
        rgb = layer.rgb
        color = _hex(rgb) if rgb is not None else _aci_hex(layer.dxf.color)
    except Exception:
        color = "#222222"
    try:
        lw = int(layer.dxf.lineweight)
    except Exception:
        lw = -3
    return {
        "name": str(layer.dxf.name),
        "color": color,
        "linetype": str(getattr(layer.dxf, "linetype", "Continuous") or "Continuous"),
        "lineweight": lw,
        "visible": bool(layer.is_on() and not layer.is_frozen()),
        "locked": bool(layer.is_locked()),
        "frozen": bool(layer.is_frozen()),
        "plot": bool(getattr(layer.dxf, "plot", 1)),
    }


def _layer_ensure(doc, name: str, color: int = 7):
    name = str(name or "0").strip()[:120] or "0"
    try:
        return doc.layers.get(name)
    except Exception:
        pass
    try:
        return doc.layers.add(name, color=int(color))
    except Exception:
        return doc.layers.get("0")


def _doc_meta_defaults(meta: dict) -> dict:
    return {
        "revision": int(meta.get("revision") or 1),
        "undo": list(meta.get("undo") or []),
        "redo": list(meta.get("redo") or []),
        "snapshot_seq": int(meta.get("snapshot_seq") or 0),
    }


def _run_converter(exe: Path, args: list[str], timeout: int = 180) -> tuple[bool, str]:
    try:
        proc = subprocess.run([str(exe), *args], capture_output=True, timeout=timeout, **_NO_WINDOW)
    except subprocess.TimeoutExpired:
        return False, f"{exe.name} 超时"
    except Exception as exc:
        return False, f"{exe.name} 启动失败：{exc}"
    text = (proc.stderr or proc.stdout or b"").decode("utf-8", "replace").strip()
    return proc.returncode == 0, text[-700:]


def convert_dwg_to_dxf(src: Path, dst: Path) -> dict:
    tool = tooldiscovery.dwg2dxf()
    if not tool.get("available"):
        raise DocumentError("未检测到 LibreDWG dwg2dxf；请放在 app/vendor/libredwg 或设置 MOHPDF_DWG2DXF")
    dst.parent.mkdir(parents=True, exist_ok=True)
    if dst.exists():
        dst.unlink()
    ok, msg = _run_converter(Path(tool["path"]), ["-y", "-o", str(dst), str(src)], timeout=240)
    if not ok or not dst.is_file() or dst.stat().st_size == 0:
        dst.unlink(missing_ok=True)
        raise DocumentError("DWG 读取失败：" + (msg or "LibreDWG 未生成 DXF"))
    return {"ok": True, "output": str(dst.resolve()), "engine": "LibreDWG dwg2dxf", "bytes": dst.stat().st_size}


def convert_dxf_to_dwg(src: Path, dst: Path) -> dict:
    dst.parent.mkdir(parents=True, exist_ok=True)
    errors: list[str] = []
    for label, tool, args in (
        ("dxf2dwg", tooldiscovery.dxf2dwg(), ["-y", "-o", str(dst), str(src)]),
        ("dwgwrite", tooldiscovery.dwgwrite(), ["--format", "DXF", "-y", "-o", str(dst), str(src)]),
    ):
        if not tool.get("available"):
            errors.append(f"{label}: 未检测到")
            continue
        dst.unlink(missing_ok=True)
        ok, msg = _run_converter(Path(tool["path"]), args, timeout=240)
        if ok and dst.is_file() and dst.stat().st_size > 0:
            return {"ok": True, "output": str(dst.resolve()), "engine": f"LibreDWG {label}", "bytes": dst.stat().st_size}
        errors.append(f"{label}: {msg or '未生成 DWG'}")
    dst.unlink(missing_ok=True)
    raise DocumentError("DWG 导出未成功（可先保存 DXF）：" + " | ".join(errors))


class CadStore:
    def __init__(self, root: Path):
        self.root = Path(root)
        self.cad_root = self.root / "cad"
        self.docs_dir = self.cad_root / "docs"
        self.docs_dir.mkdir(parents=True, exist_ok=True)
        self.exports_dir = self.root / "exports"
        self.lock = RLock()
        self._cache: dict[str, tuple[int, dict]] = {}

    def _dir(self, doc_id: str) -> Path:
        if not re.fullmatch(r"[a-f0-9]{12}", str(doc_id or "")):
            raise DocumentError("CAD 文档编号无效")
        d = self.docs_dir / doc_id
        if not d.is_dir():
            raise DocumentError("CAD 文档不存在或已关闭")
        return d

    def _working(self, doc_id: str) -> Path:
        return self._dir(doc_id) / "working.dxf"

    def _meta(self, doc_id: str) -> dict:
        p = self._dir(doc_id) / "meta.json"
        if not p.is_file():
            raise DocumentError("CAD 文档元数据缺失")
        data = json.loads(p.read_text(encoding="utf-8"))
        data.update(_doc_meta_defaults(data))
        return data

    def _write_meta(self, doc_id: str, meta: dict) -> None:
        atomic_json(self._dir(doc_id) / "meta.json", meta)

    def _public_meta(self, meta: dict) -> dict:
        keys = ("id", "title", "original_path", "source_format", "created_at", "updated_at", "revision", "last_action")
        return {k: meta.get(k) for k in keys} | {"undo_depth": len(meta.get("undo") or []), "redo_depth": len(meta.get("redo") or []),
                                                   "working": str(self._working(meta["id"]))}

    def list_docs(self) -> dict:
        items = []
        for d in self.docs_dir.iterdir():
            if d.is_dir() and (d / "meta.json").is_file():
                try:
                    m = self._meta(d.name)
                    items.append(self._public_meta(m))
                except Exception:
                    continue
        items.sort(key=lambda x: str(x.get("updated_at") or ""), reverse=True)
        return {"ok": True, "docs": items}

    def _new_dir(self, title: str, source_format: str, original_path: str = "") -> tuple[str, dict]:
        doc_id = uuid4().hex[:12]
        d = self.docs_dir / doc_id
        (d / "undo").mkdir(parents=True, exist_ok=True)
        (d / "redo").mkdir(parents=True, exist_ok=True)
        meta = {"id": doc_id, "title": title, "original_path": original_path, "source_format": source_format,
                "created_at": utcnow(), "updated_at": utcnow(), "revision": 1, "undo": [], "redo": [],
                "snapshot_seq": 0, "last_action": "打开"}
        self._write_meta(doc_id, meta)
        return doc_id, meta

    def new_doc(self, title: str = "未命名图纸", template: str = "metric") -> dict:
        with self.lock:
            doc = ezdxf.new("R2018", setup=True)
            doc.units = 4
            doc.header["$INSUNITS"] = 4
            for name, (aci, lw) in _CAD_LAYERS.items():
                try:
                    if name not in doc.layers:
                        doc.layers.add(name, color=aci, lineweight=lw)
                except Exception:
                    pass
            doc_id, meta = self._new_dir(safe_name(title, "未命名图纸.dxf").replace(".dxf", "") + ".dxf", "dxf")
            doc.saveas(str(self._working(doc_id)))
            return {"ok": True, "document": self.scene(doc_id)}

    def create_from_doc(self, doc, title: str, source_format: str = "generated", original_path: str = "") -> dict:
        """把内存中的 ezdxf 文档（图像矢量化 / 手机测量 / 视频关键帧）落为可编辑 CAD 会话。"""
        with self.lock:
            doc_id, meta = self._new_dir(safe_name(title, "drawing.dxf"), source_format, original_path)
            self._save_doc(doc, self._working(doc_id))
            meta["last_action"] = "生成：" + source_format
            self._write_meta(doc_id, meta)
            return {"ok": True, "document": self.scene(doc_id)}

    def open_path(self, path: str, title: str | None = None) -> dict:
        src = Path(str(path or "").strip().strip('"')).expanduser()
        if not src.is_file():
            raise DocumentError("图纸文件不存在")
        ext = src.suffix.lower()
        if ext not in (".dxf", ".dwg"):
            raise DocumentError("CAD 编辑目前支持 .dxf 与 .dwg 文件")
        with self.lock:
            doc_id, meta = self._new_dir((title or src.name), ext.lstrip("."), str(src.resolve()))
            working = self._working(doc_id)
            if ext == ".dwg":
                # 先转 DXF 到会话目录（数据目录通常为 ASCII），再解析。
                dxf_tmp = self._dir(doc_id) / "source-from-dwg.dxf"
                convert_dwg_to_dxf(src, dxf_tmp)
                shutil.copyfile(dxf_tmp, working)
            else:
                shutil.copyfile(src, working)
            try:
                doc = self._load_file(working)
                doc.saveas(str(working))  # 规范化写回，同时验证可保存
            except Exception:
                shutil.rmtree(self._dir(doc_id), ignore_errors=True)
                raise
            meta["title"] = safe_name((title or src.name), src.name)
            meta["last_action"] = "打开 " + src.name
            self._write_meta(doc_id, meta)
            return {"ok": True, "document": self.scene(doc_id)}

    def _load_file(self, path: Path):
        def normalize(doc):
            # LibreDWG 写出的 DXF 中材料表可能以句柄/占位符形式回读，ezdxf 保存时要求 MATERIAL 对象。
            try:
                mat = doc.materials.get("ByLayer")
                if not hasattr(mat, "dxf"):
                    doc.materials.clear()
                    doc.materials.create_required_entries()
            except Exception:
                try:
                    doc.materials.clear()
                    doc.materials.create_required_entries()
                except Exception:
                    pass
            # LibreDWG 会把中文图层名/文字编码成 \U+XXXX 的 ASCII 转义；编辑前统一还原为 Unicode，
            # 同时更新实体对图层的引用，保证重命名后仍指向同一图层。
            rename_map = {}
            try:
                for layer in list(doc.layers):
                    old = str(layer.dxf.name)
                    new = _decode_dxf_unicode(old)
                    if new and new != old and new not in doc.layers:
                        try:
                            layer.rename(new)
                            rename_map[old] = new
                        except Exception:
                            pass
            except Exception:
                pass

            def decode_entities(entities):
                for ent in entities:
                    try:
                        if rename_map and getattr(ent.dxf, "layer", None) in rename_map:
                            ent.dxf.layer = rename_map[ent.dxf.layer]
                        t = ent.dxftype()
                        if t in ("TEXT", "ATTRIB", "ATTDEF"):
                            ent.dxf.text = _decode_dxf_unicode(getattr(ent.dxf, "text", ""))
                        elif t == "MTEXT":
                            ent.text = _decode_dxf_unicode(ent.text)
                        elif t == "DIMENSION" and ent.dxf.hasattr("text"):
                            ent.dxf.text = _decode_dxf_unicode(ent.dxf.text)
                        if hasattr(ent, "attribs"):
                            decode_entities(ent.attribs)
                    except Exception:
                        continue
            try:
                for layout in doc.layouts:
                    decode_entities(layout)
                for block in doc.blocks:
                    decode_entities(block)
            except Exception:
                pass
            return doc
        try:
            return normalize(ezdxf.readfile(str(path)))
        except Exception as first:
            try:
                doc, auditor = ezdxf.recover.readfile(str(path))
                if doc is not None:
                    return normalize(doc)
            except Exception:
                pass
            raise DocumentError(f"DXF 解析失败：{first}")

    def _load(self, doc_id: str):
        return self._load_file(self._working(doc_id))

    def _save_doc(self, doc, target: Path) -> None:
        tmp = target.with_name(target.stem + ".tmp.dxf")
        try:
            doc.saveas(str(tmp))
            os.replace(tmp, target)
        finally:
            tmp.unlink(missing_ok=True)

    def _commit(self, doc_id: str, doc, action: str) -> dict:
        meta = self._meta(doc_id)
        d = self._dir(doc_id)
        seq = int(meta.get("snapshot_seq") or 0) + 1
        snap = d / "undo" / f"u{seq:06d}.dxf"
        snap.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(d / "working.dxf", snap)
        try:
            self._save_doc(doc, d / "working.dxf")
        except Exception:
            snap.unlink(missing_ok=True)
            raise
        undo = list(meta.get("undo") or []) + [snap.name]
        while len(undo) > 30:
            old = undo.pop(0)
            (d / "undo" / old).unlink(missing_ok=True)
        for rf in (d / "redo").glob("*.dxf"):
            rf.unlink(missing_ok=True)
        meta.update({"undo": undo, "redo": [], "snapshot_seq": seq, "revision": int(meta.get("revision") or 1) + 1,
                     "updated_at": utcnow(), "last_action": action})
        self._write_meta(doc_id, meta)
        self._cache.pop(doc_id, None)
        return meta

    def _mutate(self, doc_id: str, action: str, fn: Callable):
        with self.lock:
            doc = self._load(doc_id)
            result = fn(doc)
            self._commit(doc_id, doc, action)
            out = {"ok": True, "handles": result if isinstance(result, list) else ([result] if result else []), "action": action}
            return out

    def undo(self, doc_id: str) -> dict:
        with self.lock:
            meta = self._meta(doc_id)
            undo = list(meta.get("undo") or [])
            if not undo:
                raise DocumentError("没有可撤销的 CAD 操作")
            d = self._dir(doc_id)
            name = undo.pop()
            seq = int(meta.get("snapshot_seq") or 0) + 1
            redo_file = d / "redo" / f"r{seq:06d}.dxf"
            redo_file.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(d / "working.dxf", redo_file)
            tmp = d / "working.tmp.dxf"
            shutil.copyfile(d / "undo" / name, tmp)
            os.replace(tmp, d / "working.dxf")
            (d / "undo" / name).unlink(missing_ok=True)
            meta.update({"undo": undo, "redo": list(meta.get("redo") or []) + [redo_file.name], "snapshot_seq": seq,
                         "revision": int(meta.get("revision") or 1) + 1, "updated_at": utcnow(), "last_action": "撤销"})
            self._write_meta(doc_id, meta)
            self._cache.pop(doc_id, None)
            return {"ok": True, "document": self.scene(doc_id)}

    def redo(self, doc_id: str) -> dict:
        with self.lock:
            meta = self._meta(doc_id)
            redo = list(meta.get("redo") or [])
            if not redo:
                raise DocumentError("没有可重做的 CAD 操作")
            d = self._dir(doc_id)
            name = redo.pop()
            seq = int(meta.get("snapshot_seq") or 0) + 1
            undo_file = d / "undo" / f"u{seq:06d}.dxf"
            undo_file.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(d / "working.dxf", undo_file)
            tmp = d / "working.tmp.dxf"
            shutil.copyfile(d / "redo" / name, tmp)
            os.replace(tmp, d / "working.dxf")
            (d / "redo" / name).unlink(missing_ok=True)
            meta.update({"redo": redo, "undo": list(meta.get("undo") or []) + [undo_file.name], "snapshot_seq": seq,
                         "revision": int(meta.get("revision") or 1) + 1, "updated_at": utcnow(), "last_action": "重做"})
            self._write_meta(doc_id, meta)
            self._cache.pop(doc_id, None)
            return {"ok": True, "document": self.scene(doc_id)}

    def scene(self, doc_id: str) -> dict:
        with self.lock:
            meta = self._meta(doc_id)
            rev = int(meta.get("revision") or 1)
            cached = self._cache.get(doc_id)
            if cached and cached[0] == rev:
                return cached[1]
            doc = self._load(doc_id)
            layers = [_layer_info(l) for l in doc.layers]
            layer_map = {l["name"]: l for l in layers}
            entities = []
            counts: dict[str, int] = {}
            ext = None
            for ent in doc.modelspace():
                try:
                    handle = str(ent.dxf.handle)
                    dxftype = ent.dxftype()
                    layer_name = str(getattr(ent.dxf, "layer", "0") or "0")
                    prims = _entity_prims(ent, doc, layer_name)
                    bb = _prims_bbox(prims)
                    lyr = layer_map.get(layer_name) or {}
                    counts[dxftype] = counts.get(dxftype, 0) + 1
                    cur = _entity_color(ent, _layer_obj(doc, layer_name))
                    item = {"id": handle, "type": dxftype, "layer": layer_name, "color": cur, "label": _entity_label(ent), "props": _entity_props(ent),
                            "prims": prims, "bbox": bb or [0, 0, 0, 0],
                            "visible": bool(lyr.get("visible", True)), "locked": bool(lyr.get("locked", False))}
                    entities.append(item)
                    if bb:
                        if ext is None:
                            ext = list(bb)
                        else:
                            ext = [min(ext[0], bb[0]), min(ext[1], bb[1]), max(ext[2], bb[2]), max(ext[3], bb[3])]
                except Exception:
                    continue
            if ext is None:
                ext = [-500.0, -350.0, 500.0, 350.0]
            if abs(ext[2] - ext[0]) < 1e-6:
                ext[0] -= 1; ext[2] += 1
            if abs(ext[3] - ext[1]) < 1e-6:
                ext[1] -= 1; ext[3] += 1
            data = {"ok": True, "document": self._public_meta(meta), "layers": layers, "entities": entities,
                    "counts": counts, "extents": ext, "entity_total": len(entities), "units": int(getattr(doc, "units", 0) or 0)}
            self._cache[doc_id] = (rev, data)
            return data

    # ── layers ──
    def layer_op(self, doc_id: str, action: str, body: dict) -> dict:
        action = str(action or "").lower()
        body = body if isinstance(body, dict) else {}

        def fn(doc):
            if action == "add":
                name = str(body.get("name") or "").strip()
                if not name:
                    raise DocumentError("图层名称不能为空")
                if name in doc.layers:
                    raise DocumentError("图层已存在：" + name)
                lw = int(body.get("lineweight", 25)) if body.get("lineweight") not in (None, "") else 25
                lw = -3 if lw < 0 else max(0, min(211, lw))
                lt = str(body.get("linetype") or "Continuous")
                try:
                    if lt not in doc.linetypes:
                        lt = "Continuous"
                except Exception:
                    lt = "Continuous"
                layer = doc.layers.add(name, color=int(body.get("aci", 7) or 7), linetype=lt, lineweight=lw)
                rgb = _parse_hex(body.get("color"))
                if rgb is not None:
                    try:
                        layer.rgb = rgb
                    except Exception:
                        pass
                return [name]
            name = str(body.get("name") or "").strip()
            if not name:
                raise DocumentError("缺少图层名称")
            layer = doc.layers.get(name)
            if action == "update":
                new_name = str(body.get("new_name") or "").strip()
                if new_name and new_name != name:
                    if new_name in doc.layers:
                        raise DocumentError("目标图层名称已存在")
                    try:
                        layer.rename(new_name)
                        name = new_name
                    except Exception as exc:
                        raise DocumentError("图层重命名失败：" + str(exc))
                if "color" in body:
                    rgb = _parse_hex(body.get("color"))
                    if rgb is not None:
                        layer.rgb = rgb
                    else:
                        try:
                            layer.rgb = None
                        except Exception:
                            pass
                        if body.get("aci") is not None:
                            layer.color = int(body.get("aci"))
                if "lineweight" in body and body.get("lineweight") not in (None, ""):
                    try:
                        layer.dxf.lineweight = max(-3, min(211, int(body.get("lineweight"))))
                    except Exception:
                        pass
                if "linetype" in body:
                    lt = str(body.get("linetype") or "Continuous")
                    try:
                        if lt in doc.linetypes:
                            layer.dxf.linetype = lt
                    except Exception:
                        pass
                for flag, on, off in (("visible", layer.on, layer.off), ("locked", layer.lock, layer.unlock), ("frozen", layer.freeze, layer.thaw)):
                    if flag in body:
                        try:
                            (on if body.get(flag) else off)()
                        except Exception:
                            pass
                return [name]
            if action == "delete":
                if name.lower() in ("0", "defpoints"):
                    raise DocumentError("系统图层不可删除：" + name)
                reassign = str(body.get("reassign") or "0")
                _layer_ensure(doc, reassign)
                for ent in list(doc.modelspace()):
                    try:
                        if ent.dxf.layer == name and hasattr(ent.dxf, "layer"):
                            ent.dxf.layer = reassign
                    except Exception:
                        pass
                try:
                    doc.layers.remove(name)
                except Exception as exc:
                    raise DocumentError("删除图层失败：" + str(exc))
                return [name]
            raise DocumentError("未知图层操作：" + action)

        return self._mutate(doc_id, "图层 " + action, fn)

    # ── entities ──
    def add_entity(self, doc_id: str, body: dict) -> dict:
        body = body if isinstance(body, dict) else {}
        kind = str(body.get("kind") or "line").lower()
        default_layer = {"wall": "A-WALL", "door": "A-DOOR", "window": "A-WINDOW", "column": "A-COLS", "dimension": "A-DIMS"}.get(kind, "0")
        layer_name = str(body.get("layer") or default_layer)
        attribs = {"layer": layer_name}
        rgb = _parse_hex(body.get("color"))
        if rgb is not None:
            attribs["true_color"] = ezcolors.rgb2int(rgb)

        def fn(doc):
            _layer_ensure(doc, layer_name, _CAD_LAYERS.get(layer_name, (7, 25))[0])
            msp = doc.modelspace()
            if kind == "line":
                x1, y1 = _pt(body.get("start")); x2, y2 = _pt(body.get("end"))
                if abs(x1 - x2) < 1e-9 and abs(y1 - y2) < 1e-9:
                    raise DocumentError("线段起终点重合")
                ent = msp.add_line((x1, y1), (x2, y2), dxfattribs=attribs)
            elif kind in ("polyline", "rect", "rectangle"):
                if kind in ("rect", "rectangle"):
                    x1, y1, x2, y2 = [_num(body.get(k)) for k in ("x1", "y1", "x2", "y2")]
                    if abs(x1 - x2) < 1e-9 or abs(y1 - y2) < 1e-9:
                        raise DocumentError("矩形宽高不能为 0")
                    pts = [(x1, y1), (x2, y1), (x2, y2), (x1, y2)]
                    ent = msp.add_lwpolyline(pts, close=True, dxfattribs=attribs)
                else:
                    pts = [_pt(p) for p in (body.get("points") or [])]
                    if len(pts) < 2:
                        raise DocumentError("多段线至少需要 2 个点")
                    ent = msp.add_lwpolyline(pts, close=bool(body.get("closed")), dxfattribs=attribs)
            elif kind == "circle":
                cx, cy = _pt(body.get("center")); r = _num(body.get("radius"))
                if r <= 0:
                    raise DocumentError("圆半径必须大于 0")
                ent = msp.add_circle((cx, cy), r, dxfattribs=attribs)
            elif kind == "arc":
                cx, cy = _pt(body.get("center")); r = _num(body.get("radius"))
                if r <= 0:
                    raise DocumentError("圆弧半径必须大于 0")
                ent = msp.add_arc((cx, cy), r, _num(body.get("start_angle")), _num(body.get("end_angle")), dxfattribs=attribs)
            elif kind in ("text", "mtext"):
                x, y = _pt(body.get("insert")); text = str(body.get("text") or "文字")
                h = max(0.05, _num(body.get("height"), 2.5)); rot = _num(body.get("rotation"), 0)
                if kind == "mtext":
                    ent = msp.add_mtext(text, dxfattribs={**attribs, "insert": (x, y), "char_height": h, "rotation": rot})
                else:
                    ent = msp.add_text(text, dxfattribs={**attribs, "insert": (x, y), "height": h, "rotation": rot})
            elif kind == "point":
                x, y = _pt(body.get("position") or body.get("insert"))
                ent = msp.add_point((x, y), dxfattribs=attribs)
            elif kind == "wall":
                x1, y1 = _pt(body.get("start")); x2, y2 = _pt(body.get("end"))
                dx, dy = x2 - x1, y2 - y1
                ln = math.hypot(dx, dy)
                if ln < 1e-9:
                    raise DocumentError("墙线起点与终点重合")
                thick = max(1.0, _num(body.get("width"), _num(body.get("thickness"), 200)))
                nx, ny = -dy / ln * thick / 2.0, dx / ln * thick / 2.0
                pts = [(x1 + nx, y1 + ny), (x2 + nx, y2 + ny), (x2 - nx, y2 - ny), (x1 - nx, y1 - ny)]
                ent = msp.add_lwpolyline(pts, close=True, dxfattribs=attribs)
                # 墙中心线放在辅助图层，便于后续捕捉/编辑。
                try:
                    _layer_ensure(doc, body.get("center_layer") or "A-WALL-CENTER", 8)
                    msp.add_line((x1, y1), (x2, y2), dxfattribs={"layer": body.get("center_layer") or "A-WALL-CENTER", "linetype": "CENTER"})
                except Exception:
                    pass
            elif kind == "door":
                hx, hy = _pt(body.get("hinge") or body.get("start")); sx, sy = _pt(body.get("swing") or body.get("end"))
                r = math.hypot(sx - hx, sy - hy)
                if r < 1e-9:
                    raise DocumentError("门扇宽度不能为 0")
                ang = math.degrees(math.atan2(sy - hy, sx - hx))
                thick = max(1.0, _num(body.get("thickness"), 40))
                nx, ny = -(sy - hy) / r * thick, (sx - hx) / r * thick
                leaf = msp.add_lwpolyline([(hx, hy), (sx, sy), (sx + nx, sy + ny), (hx + nx, hy + ny)], close=True, dxfattribs=attribs)
                arc_ent = msp.add_arc((hx, hy), r, ang, ang + _num(body.get("swing_angle"), 90), dxfattribs=attribs)
                return [leaf.dxf.handle, arc_ent.dxf.handle]
            elif kind == "window":
                x1, y1 = _pt(body.get("start")); x2, y2 = _pt(body.get("end"))
                dx, dy = x2 - x1, y2 - y1
                ln = math.hypot(dx, dy)
                if ln < 1e-9:
                    raise DocumentError("窗洞起点与终点重合")
                thick = max(1.0, _num(body.get("thickness"), 200))
                nx, ny = -dy / ln * thick / 2.0, dx / ln * thick / 2.0
                msp.add_line((x1 - nx, y1 - ny), (x2 - nx, y2 - ny), dxfattribs=attribs)
                msp.add_line((x1, y1), (x2, y2), dxfattribs=attribs)
                msp.add_line((x1 + nx, y1 + ny), (x2 + nx, y2 + ny), dxfattribs=attribs)
                ent = msp.add_line((x1 - nx, y1 - ny), (x1 + nx, y1 + ny), dxfattribs=attribs)
                # 窗端线必须存在，采用首尾各一条封闭线。
                msp.add_line((x2 - nx, y2 - ny), (x2 + nx, y2 + ny), dxfattribs=attribs)
            elif kind == "column":
                cx, cy = _pt(body.get("position") or body.get("center") or body.get("insert"))
                w = max(1.0, _num(body.get("width"), 400)); d = max(1.0, _num(body.get("depth"), w))
                if str(body.get("shape") or "rect").lower() == "round":
                    ent = msp.add_circle((cx, cy), w / 2.0, dxfattribs=attribs)
                else:
                    ent = msp.add_lwpolyline([(cx - w / 2, cy - d / 2), (cx + w / 2, cy - d / 2), (cx + w / 2, cy + d / 2), (cx - w / 2, cy + d / 2)], close=True, dxfattribs=attribs)
            elif kind == "dimension":
                p1 = _pt(body.get("p1")); p2 = _pt(body.get("p2")); base = _pt(body.get("base"), ((p1[0] + p2[0]) / 2, max(p1[1], p2[1]) + 10))
                dim = msp.add_linear_dim(base=base, p1=p1, p2=p2, dxfattribs={"layer": layer_name})
                dim.render()
                return [dim.dimension.dxf.handle]
            else:
                raise DocumentError("不支持的绘制类型：" + kind)
            return [ent.dxf.handle]

        return self._mutate(doc_id, "绘制 " + kind, fn)

    def _get_entity(self, doc, handle: str):
        try:
            ent = doc.entitydb.get(handle)
        except Exception:
            ent = None
        if ent is None:
            raise DocumentError("实体不存在：" + str(handle))
        return ent

    def update_entity(self, doc_id: str, handle: str, changes: dict) -> dict:
        changes = changes if isinstance(changes, dict) else {}

        def fn(doc):
            ent = self._get_entity(doc, str(handle))
            t = ent.dxftype()
            if "layer" in changes and changes.get("layer"):
                _layer_ensure(doc, str(changes["layer"]))
                ent.dxf.layer = str(changes["layer"])
            if "color" in changes:
                rgb = _parse_hex(changes.get("color"))
                try:
                    if rgb is None:
                        ent.dxf.color = 256
                        try:
                            ent.rgb = None
                        except Exception:
                            pass
                    else:
                        ent.rgb = rgb
                except Exception:
                    pass
            if "linetype" in changes and changes.get("linetype"):
                lt = str(changes["linetype"])
                try:
                    if lt.upper() in ("BYLAYER", "BYBLOCK") or lt in doc.linetypes:
                        ent.dxf.linetype = lt
                except Exception:
                    pass
            if t == "LINE":
                if "start" in changes:
                    x, y = _pt(changes["start"]); ent.dxf.start = (x, y, 0)
                if "end" in changes:
                    x, y = _pt(changes["end"]); ent.dxf.end = (x, y, 0)
                if math.hypot(ent.dxf.end.x - ent.dxf.start.x, ent.dxf.end.y - ent.dxf.start.y) < 1e-9:
                    raise DocumentError("线段起终点重合")
            elif t in ("CIRCLE", "ARC"):
                if "center" in changes:
                    x, y = _pt(changes["center"]); ent.dxf.center = (x, y, 0)
                if "radius" in changes:
                    r = _num(changes["radius"])
                    if r <= 0:
                        raise DocumentError("半径必须大于 0")
                    ent.dxf.radius = r
                if t == "ARC":
                    if "start_angle" in changes:
                        ent.dxf.start_angle = _num(changes["start_angle"])
                    if "end_angle" in changes:
                        ent.dxf.end_angle = _num(changes["end_angle"])
            elif t == "LWPOLYLINE":
                if "points" in changes:
                    pts = [_pt(p) for p in changes.get("points") or []]
                    if len(pts) < 2:
                        raise DocumentError("多段线至少需要 2 个点")
                    ent.set_points(pts, format="xy")
                if "closed" in changes:
                    ent.closed = bool(changes["closed"])
            elif t in ("TEXT", "MTEXT"):
                if "text" in changes:
                    txt = str(changes["text"] or "")
                    if t == "TEXT":
                        ent.dxf.text = txt
                    else:
                        ent.text = txt
                if "insert" in changes:
                    x, y = _pt(changes["insert"]); ent.dxf.insert = (x, y, 0)
                if t == "TEXT":
                    if "height" in changes:
                        ent.dxf.height = max(0.05, _num(changes["height"], 2.5))
                    if "rotation" in changes:
                        ent.dxf.rotation = _num(changes["rotation"])
                else:
                    if "height" in changes:
                        ent.dxf.char_height = max(0.05, _num(changes["height"], 2.5))
                    if "rotation" in changes:
                        try:
                            ent.dxf.rotation = _num(changes["rotation"])
                        except Exception:
                            pass
            return [str(handle)]

        return self._mutate(doc_id, "修改实体属性", fn)

    def delete_entities(self, doc_id: str, handles: list[str]) -> dict:
        handles = [str(h) for h in (handles or []) if str(h or "").strip()]
        if not handles:
            raise DocumentError("请选择要删除的实体")

        def fn(doc):
            deleted = []
            for h in handles:
                ent = self._get_entity(doc, h)
                try:
                    ent.destroy()
                    deleted.append(h)
                except Exception as exc:
                    raise DocumentError(f"删除实体 {h} 失败：{exc}")
            return deleted

        return self._mutate(doc_id, f"删除 {len(handles)} 个实体", fn)

    def transform_entities(self, doc_id: str, body: dict) -> dict:
        body = body if isinstance(body, dict) else {}
        handles = [str(h) for h in (body.get("handles") or []) if str(h or "").strip()]
        if not handles:
            raise DocumentError("请选择实体")
        op = str(body.get("op") or "move").lower()
        if op not in ("move", "rotate", "scale", "mirror", "copy"):
            raise DocumentError("未知变换：" + op)
        copy_op = op == "copy" or bool(body.get("copy"))
        base_op = "move" if op == "copy" else op
        if base_op == "move":
            dx, dy = _num(body.get("dx")), _num(body.get("dy"))
            matrix = Matrix44.translate(dx, dy, 0)
        elif base_op == "rotate":
            cx, cy = _pt(body.get("center")); ang = _num(body.get("angle"))
            matrix = Matrix44.chain(Matrix44.translate(-cx, -cy, 0), Matrix44.z_rotate(ang), Matrix44.translate(cx, cy, 0))
        elif base_op == "scale":
            cx, cy = _pt(body.get("center")); factor = _num(body.get("factor"), 1.0)
            if factor <= 0 or abs(factor - 1) < 1e-9:
                raise DocumentError("缩放比例必须大于 0 且不等于 1")
            matrix = Matrix44.chain(Matrix44.translate(-cx, -cy, 0), Matrix44.scale(factor, factor, factor), Matrix44.translate(cx, cy, 0))
        else:  # mirror
            cx, cy = _pt(body.get("center")); axis = str(body.get("axis") or "vertical").lower()
            # vertical 轴 = 以过 center 的竖线镜像（X 取反）；horizontal = 横线镜像（Y 取反）
            sx, sy = (-1, 1) if axis in ("vertical", "y", "x-axis") else (1, -1)
            matrix = Matrix44.chain(Matrix44.translate(-cx, -cy, 0), Matrix44.scale(sx, sy, 1), Matrix44.translate(cx, cy, 0))

        def fn(doc):
            out = []
            msp = doc.modelspace()
            for h in handles:
                ent = self._get_entity(doc, h)
                if copy_op:
                    dup = ent.copy()
                    msp.add_entity(dup)
                    try:
                        dup.transform(matrix)
                    except Exception:
                        pass
                    out.append(str(dup.dxf.handle))
                else:
                    ent.transform(matrix)
                    out.append(str(h))
            return out

        return self._mutate(doc_id, {"move": "移动", "rotate": "旋转", "scale": "缩放", "mirror": "镜像", "copy": "复制"}[op] + f" {len(handles)} 个实体", fn)

    def export_doc(self, doc_id: str, target: str | None = None, fmt: str = "dxf") -> dict:
        with self.lock:
            meta = self._meta(doc_id)
            fmt = str(fmt or Path(str(target or "")).suffix.lstrip(".") or "dxf").lower().lstrip(".")
            if fmt not in ("dxf", "dwg", "pdf"):
                raise DocumentError("CAD 另存格式支持 dxf / dwg / pdf")
            default_name = safe_name(Path(str(meta.get("title") or "drawing")).stem) + f"-{datetime.now():%Y%m%d-%H%M%S}.{fmt}"
            out = Path(str(target).strip().strip('"')).expanduser() if target else self.exports_dir / "cad" / default_name
            if out.is_dir():
                out = out / default_name
            out.parent.mkdir(parents=True, exist_ok=True)
            if fmt == "dxf":
                doc = self._load(doc_id)
                self._save_doc(doc, out)
            elif fmt == "dwg":
                tmp = self._dir(doc_id) / "export-tmp.dxf"
                doc = self._load(doc_id)
                self._save_doc(doc, tmp)
                try:
                    convert_dxf_to_dwg(tmp, out)
                finally:
                    tmp.unlink(missing_ok=True)
            else:
                from . import cad_plot
                cad_plot.plot_file(self._working(doc_id), out, {"paper": "A3", "orientation": "auto", "margin_mm": 8, "colored": True,
                                                                  "lineweight_scaling": 1.0, "layouts": "model"})
            return {"ok": True, "format": fmt, "output": str(out.resolve()), "bytes": out.stat().st_size if out.is_file() else 0}

    def run_tool(self, doc_id: str, tool_id: str, body: dict) -> dict:
        """执行 cad_tools 注册表中的深度 CAD 命令，并返回更新后的场景 JSON。"""
        from . import cad_tools
        body = body if isinstance(body, dict) else {}
        params = body.get("params") if isinstance(body.get("params"), dict) else {}
        selected_handles = [str(h) for h in (body.get("selected") or params.get("_selected") or []) if str(h or "").strip()]
        with self.lock:
            meta = self._meta(doc_id)
            doc = self._load(doc_id)
            selected = []
            for h in selected_handles:
                try:
                    ent = doc.entitydb.get(h)
                    if ent is not None and getattr(ent, "is_alive", True): selected.append(ent)
                except Exception:
                    pass
            active_layer = str(params.get("active_layer") or body.get("active_layer") or "0")
            if active_layer not in doc.layers:
                active_layer = "0"
            ctx = {"doc": doc, "msp": doc.modelspace(), "selected": selected, "params": params,
                   "active_layer": active_layer, "meta": meta, "tool": str(tool_id or "")}
            res = cad_tools.run(ctx)
            meta_patch = res.pop("meta", {}) or {}
            spec = cad_tools.TOOLS.get(str(tool_id)) or {}
            label = spec.get("label") or str(tool_id)
            # 性能：查询/列表/只写元数据等只读命令不落盘 DXF、不产生撤销快照。
            if spec.get("mutates", True):
                self._commit(doc_id, doc, "工具：" + label)
            if meta_patch:
                fresh = self._meta(doc_id)
                for key in ("layer_state",):
                    if key in meta_patch:
                        fresh[key] = meta_patch[key]
                self._write_meta(doc_id, fresh)
            scene = self.scene(doc_id)
            handles = [str(h) for h in (res.get("handles") or [])]
            return {"ok": True, "tool": str(tool_id), "label": label, "message": res.get("message") or label,
                    "result": res.get("result") or {}, "handles": handles,
                    "select_result": bool(res.get("select_result")), "scene": scene}


def catalog() -> dict:
    return {"ok": True, "tools": {"dwg2dxf": tooldiscovery.dwg2dxf(), "dxf2dwg": tooldiscovery.dxf2dwg(), "dwgwrite": tooldiscovery.dwgwrite()},
            "layers": [{"name": k, "aci": v[0], "lineweight": v[1]} for k, v in _CAD_LAYERS.items()],
            "entity_types": ["line", "polyline", "rect", "circle", "arc", "text", "mtext", "point", "wall", "door", "window", "column", "dimension"],
            "papers": ["A4", "A3", "A2", "A1", "LETTER"],
            "formats": ["dxf", "dwg", "pdf"]}


__all__ = ["CadStore", "catalog", "convert_dwg_to_dxf", "convert_dxf_to_dwg"]
