"""墨衡 PDF 6.3 · 建筑工程 CLI 集成：识图/读图/清单生成/版本比对。

调用同机建筑 CLI（默认 ../建筑工程工作区/jz.mjs，可用 MOHPDF_JZ_CLI 覆盖）的
``dxf`` 读量链路，同时做 CAD 实体级差异分析。未安装该 CLI 时保留实体级比对
并明确返回清单缺口。
"""
from __future__ import annotations

from datetime import datetime
from pathlib import Path
from typing import Any
import json
import os
import re
import shutil
import subprocess
import tempfile
from uuid import uuid4

import ezdxf

from .cad import _decode_dxf_unicode
from .core import DocumentError, DocumentStore, atomic_json, safe_name, utcnow

_NO_WINDOW = {"creationflags": getattr(subprocess, "CREATE_NO_WINDOW", 0)} if os.name == "nt" else {}


def find_jz_cli() -> Path | None:
    env = os.environ.get("MOHPDF_JZ_CLI", "").strip().strip('"')
    cands: list[Path] = [Path(env)] if env else []
    here = Path(__file__).resolve()
    for p in list(here.parents)[:8]:
        cands += [p / "建筑工程工作区" / "jz.mjs", p.parent / "建筑工程工作区" / "jz.mjs"]
    for c in cands:
        if c.is_file():
            return c.resolve()
    return None


def _run_jz(dxf_path: Path, out_dir: Path, timeout: int = 180) -> dict:
    jz = find_jz_cli()
    if jz is None:
        return {"ok": False, "error": "未找到建筑 CLI（jz.mjs）；可设置 MOHPDF_JZ_CLI 指向其路径"}
    node = shutil.which("node") or shutil.which("node.exe")
    if not node:
        return {"ok": False, "error": "未找到 node，可执行程序不可用"}
    out_dir.mkdir(parents=True, exist_ok=True)
    try:
        proc = subprocess.run([node, str(jz), "dxf", str(dxf_path), "--out", str(out_dir)], capture_output=True, timeout=timeout, **_NO_WINDOW)
    except subprocess.TimeoutExpired:
        return {"ok": False, "error": "建筑 CLI 读图超时"}
    out = (proc.stdout or b"").decode("utf-8", "replace"); err = (proc.stderr or b"").decode("utf-8", "replace")
    jpath = out_dir / "dxf-工程量.json"
    if proc.returncode not in (0, 3) or not jpath.is_file():
        return {"ok": False, "error": ("建筑 CLI 读图失败：" + (err or out or f"exit {proc.returncode}"))[-700:], "stdout": out[-1200:], "stderr": err[-1200:]}
    try:
        data = json.loads(jpath.read_text(encoding="utf-8"))
    except Exception as exc:
        return {"ok": False, "error": "清单 JSON 解析失败：" + str(exc)}
    return {"ok": True, "data": data, "file": str(jpath), "stdout": out[-1200:], "returncode": proc.returncode,
            "files": sorted(p.name for p in out_dir.iterdir() if p.is_file())}


def takeoff(store: DocumentStore, working_dxf: Path, title: str = "drawing") -> dict:
    stamp = datetime.now().strftime("%Y%m%d-%H%M%S")
    out_dir = store.exports_dir / "cad-jz" / f"{safe_name(Path(title).stem, 'drawing')}-{stamp}-{uuid4().hex[:4]}"
    res = _run_jz(working_dxf, out_dir)
    if not res.get("ok"):
        raise DocumentError(res.get("error") or "建筑 CLI 识图失败")
    d = res["data"]
    summary = {k: d.get(k) for k in ("drawing", "dxfVersion", "unit", "scaleToMeter", "entityCount", "layerCount", "totalLengthM", "totalClosedAreaM2", "blockRefTotal", "textCount", "warnings")}
    summary["layers"] = d.get("layers") or []
    report = {"ok": True, "created_at": utcnow(), "output_dir": str(out_dir), "files": res["files"], "summary": summary,
              "source": str(working_dxf), "cli": str(find_jz_cli() or ""), "raw_file": res["file"]}
    rp = out_dir / "moheng-takeoff-summary.json"
    atomic_json(rp, report); report["report_path"] = str(rp)
    return report


def _sig(ent) -> tuple | None:
    try:
        r = lambda v: round(float(v), 3)
        t = ent.dxftype(); layer = _decode_dxf_unicode(str(getattr(ent.dxf, "layer", "0")))
        if t == "LINE":
            a, b = ent.dxf.start, ent.dxf.end
            pts = tuple(sorted(((r(a.x), r(a.y)), (r(b.x), r(b.y)))))
            return (t, layer, pts)
        if t == "CIRCLE":
            c = ent.dxf.center; return (t, layer, (r(c.x), r(c.y)), r(ent.dxf.radius))
        if t == "ARC":
            c = ent.dxf.center; return (t, layer, (r(c.x), r(c.y)), r(ent.dxf.radius), r(ent.dxf.start_angle), r(ent.dxf.end_angle))
        if t == "LWPOLYLINE":
            return (t, layer, bool(ent.closed), tuple((r(x), r(y)) for x, y in ent.get_points("xy")))
        if t == "TEXT":
            i = ent.dxf.insert; return (t, layer, _decode_dxf_unicode(str(ent.dxf.text)), (r(i.x), r(i.y)), r(ent.dxf.height))
        if t == "MTEXT":
            i = ent.dxf.insert; return (t, layer, _decode_dxf_unicode(str(ent.plain_text())), (r(i.x), r(i.y)), r(ent.dxf.char_height))
        if t == "INSERT":
            i = ent.dxf.insert; return (t, layer, str(ent.dxf.name), (r(i.x), r(i.y)))
        return (t, layer, len(list(ent.virtual_entities())) if hasattr(ent, "virtual_entities") else 0)
    except Exception:
        return None


def _load_dxf(path: Path):
    try:
        return ezdxf.readfile(str(path))
    except Exception:
        doc, _ = ezdxf.recover.readfile(str(path)); return doc


def geometry_diff(a_path: Path, b_path: Path) -> dict:
    da, db = _load_dxf(a_path), _load_dxf(b_path)
    def collect(doc):
        out = {}
        for e in doc.modelspace():
            s = _sig(e)
            if s is not None: out[s] = out.get(s, 0) + 1
        return out
    A, B = collect(da), collect(db)
    added = []; removed = []
    for s, n in B.items():
        diff = n - A.get(s, 0)
        if diff > 0: added += [{"type": s[0], "layer": s[1], "count": diff}]
    for s, n in A.items():
        diff = n - B.get(s, 0)
        if diff > 0: removed += [{"type": s[0], "layer": s[1], "count": diff}]
    def agg(items):
        out = {}
        for x in items:
            k = f"{x['type']} @ {x['layer']}"; out[k] = out.get(k, 0) + x["count"]
        return [{"signature": k, "count": v} for k, v in sorted(out.items(), key=lambda kv: -kv[1])[:20]]
    return {"added_entities": sum(x["count"] for x in added), "removed_entities": sum(x["count"] for x in removed),
            "added_by_type_layer": agg(added), "removed_by_type_layer": agg(removed),
            "same_signatures": sum(1 for s in A if s in B)}


def compare(store: DocumentStore, a_dxf: Path, a_title: str, b_dxf: Path, b_title: str) -> dict:
    stamp = datetime.now().strftime("%Y%m%d-%H%M%S")
    root = store.exports_dir / "cad-jz" / f"compare-{stamp}-{uuid4().hex[:4]}"
    root.mkdir(parents=True, exist_ok=True)
    gd = geometry_diff(a_dxf, b_dxf)
    ra, rb = _run_jz(a_dxf, root / "A"), _run_jz(b_dxf, root / "B")
    boq = {"available": bool(ra.get("ok") and rb.get("ok")), "error": ""}
    if boq["available"]:
        da, db = ra["data"], rb["data"]
        keys = ["entityCount", "layerCount", "totalLengthM", "totalClosedAreaM2", "blockRefTotal", "textCount"]
        boq["a"] = {k: da.get(k) for k in keys}; boq["b"] = {k: db.get(k) for k in keys}
        boq["delta"] = {k: round(float(db.get(k) or 0) - float(da.get(k) or 0), 4) for k in keys}
        la = {x.get("layer"): x for x in (da.get("layers") or [])}; lb = {x.get("layer"): x for x in (db.get("layers") or [])}
        boq["layer_delta"] = []
        for name in sorted(set(la) | set(lb)):
            x, y = la.get(name, {}), lb.get(name, {})
            d = {"layer": name, "entities": int(y.get("entities") or 0) - int(x.get("entities") or 0),
                 "lengthM": round(float(y.get("lengthM") or 0) - float(x.get("lengthM") or 0), 4),
                 "closedAreaM2": round(float(y.get("closedAreaM2") or 0) - float(x.get("closedAreaM2") or 0), 4)}
            if any(abs(v) > 1e-9 for v in (d["entities"], d["lengthM"], d["closedAreaM2"])): boq["layer_delta"].append(d)
    else:
        boq["error"] = ra.get("error") or rb.get("error") or "建筑 CLI 不可用"
    summary = {"a_title": a_title, "b_title": b_title, "geometry": gd, "boq": boq, "cli": str(find_jz_cli() or "")}
    jp = root / "compare-report.json"; mp = root / "compare-report.md"
    atomic_json(jp, {"ok": True, "created_at": utcnow(), **summary})
    lines = [f"# CAD 版本比对：{a_title} → {b_title}", "", f"- 新增实体：{gd['added_entities']}", f"- 删除实体：{gd['removed_entities']}", f"- 相同签名：{gd['same_signatures']}", ""]
    if boq["available"]:
        lines += ["## 图纸工程量变化（建筑 CLI）", "", "| 指标 | A | B | 变化 |", "|---|---:|---:|---:|"]
        for k in ("entityCount", "layerCount", "totalLengthM", "totalClosedAreaM2", "blockRefTotal", "textCount"):
            lines.append(f"| {k} | {boq['a'].get(k)} | {boq['b'].get(k)} | {boq['delta'].get(k):+} |")
        lines += ["", "## 图层变化", "", "| 图层 | 实体 Δ | 线长 Δ(m) | 闭合面积 Δ(m²) |", "|---|---:|---:|---:|"]
        for x in boq["layer_delta"]: lines.append(f"| {x['layer']} | {x['entities']:+d} | {x['lengthM']:+} | {x['closedAreaM2']:+} |")
    else: lines += ["", "清单比对未运行：" + boq["error"]]
    lines += ["", "## 实体变化（前 20 项）", ""]
    for x in gd["added_by_type_layer"]: lines.append(f"- 新增 {x['signature']} × {x['count']}")
    for x in gd["removed_by_type_layer"]: lines.append(f"- 删除 {x['signature']} × {x['count']}")
    mp.write_text("\n".join(lines) + "\n", encoding="utf-8")
    return {"ok": True, "summary": summary, "output_dir": str(root), "report_json": str(jp), "report_md": str(mp), "files": sorted(p.name for p in root.rglob("*") if p.is_file())[:40]}


__all__ = ["find_jz_cli", "takeoff", "compare", "geometry_diff"]
