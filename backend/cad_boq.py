"""墨衡 PDF 6.4 · CAD 工程量清单 / Excel 导入比对 / 设计说明及表格导出。

办公输出层与绘图核心解耦：读取 CAD working.dxf（优先调用建筑工程 CLI 的 jz dxf
图层统计），按图层语义生成图示工程量；Excel 导出包含导入说明、汇总与图层明细；
支持重新导入 xlsx/csv/json 清单，计算「图纸量 - 清单量」差异；Word 设计说明使用
固定列宽与显式中文字体，避免表格字体挤压变形。
"""
from __future__ import annotations

from datetime import datetime
from pathlib import Path
from typing import Any
import csv
import json
import math
import os
import re
import shutil
import subprocess
import tempfile
from uuid import uuid4

import ezdxf
from openpyxl import Workbook, load_workbook
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.utils import get_column_letter

from . import cad_cli
from .core import DocumentError, DocumentStore, atomic_json, safe_name, utcnow

FONT = "Microsoft YaHei"
MONO_FONT = "Consolas"
HEADER_FILL = PatternFill("solid", fgColor="DCEAF2")
TITLE_FILL = PatternFill("solid", fgColor="1F4E5A")
THIN = Side(style="thin", color="9FB1BA")
BORDER = Border(left=THIN, right=THIN, top=THIN, bottom=THIN)
WRAP_TOP = Alignment(wrap_text=True, vertical="center", horizontal="left")
WRAP_CENTER = Alignment(wrap_text=True, vertical="center", horizontal="center")
RIGHT = Alignment(wrap_text=True, vertical="center", horizontal="right")

BOQ_HEADERS = ["序号", "项目编码", "项目名称", "规格/来源图层", "单位", "图纸工程量", "计量方式", "综合单价", "合价", "备注", "工程量来源"]
BOQ_WIDTHS = [6, 12, 28, 24, 10, 14, 21, 14, 16, 34, 20]
IMPORT_ALIASES = {
    "code": ["项目编码", "编码", "清单编码", "项目编号", "编号"],
    "name": ["项目名称", "名称", "清单名称", "项目", "清单项目名称"],
    "unit": ["单位", "计量单位"],
    "quantity": ["工程量", "数量", "清单工程量", "图示工程量", "图纸工程量"],
    "unit_price": ["综合单价", "单价", "含税单价", "综合单价（元）"],
    "amount": ["合价", "金额", "总额", "合价（元）"],
    "remark": ["备注", "项目特征", "说明", "项目特征描述"],
    "source_layers": ["来源图层", "来源层", "图层", "规格/来源图层", "图层名", "来源图层列表"],
    "measure_basis": ["计量方式", "计量依据", "统计方式", "计量类型", "计量口径"],
}
IMPORT_HELP_LINES = [
    "墨衡 CAD · 工程量清单 Excel 导入说明",
    "",
    "一、一键出清单：在 CAD 模块点击「清单与设计说明」→「一键出工程量清单」，生成本工作簿；所有数量来自当前图纸几何与图层统计（图示量）。",
    "二、导入并对比：在同一面板点击「导入清单并对比」，选择修改后的 .xlsx / .csv / .json。程序会逐项比较「图纸量」与「导入清单量」，并生成差异对比 Excel。",
    "三、主要表头（第 2 行）：序号、项目编码、项目名称、规格/来源图层、单位、图纸工程量、计量方式、综合单价、合价、备注。可修改「图纸工程量」「综合单价」「备注」；建议保留「项目名称」「来源图层」「单位」「计量方式」用于正确匹配。",
    "四、计量方式：length=线长(m)；area=闭合面积(m²)；closed_regions=闭合区域数；block_or_closed=块引用或闭合区域数；circles=圆数量；item=有图元即计 1 项。",
    "五、表头别名：导入器兼容 名称/项目名称、单位/计量单位、工程量/数量、单价/综合单价、来源图层/图层、计量方式/计量依据 等。",
    "六、字体与版式：本工作簿统一使用 Microsoft YaHei，表头加粗、固定行高、自动换行、不启用缩小字体填充；保持字体/列宽可避免文字变形。",
    "七、计量口径提示：墙体/楼板/屋面按平面闭合多段线投影面积；门窗/柱按块或闭合区域数量；轴网/线条按线长。图纸工程量只做图示量辅助，不替代正式清单计价规范、扣减规则与专业复核。",
    "八、对比结果：差异 = 图纸量 - 导入清单量；差异率与金额差（×导入综合单价）；单位不一致或图纸未匹配的来源图层会明确标注。",
]


def normalize_unit(unit: Any) -> str:
    s = str(unit or "").strip().lower().replace(" ", "").replace("²", "2").replace("³", "3")
    s = s.replace("平方米", "m2").replace("立方米", "m3").replace("平米", "m2").replace("延长米", "m")
    if s in ("米", "m", "米(m)"): return "m"
    if s in ("m2", "m^2", "sqm"): return "m2"
    if s in ("m3", "m^3", "cubic"): return "m3"
    if s in ("个", "根", "樘", "株", "套", "项", "件", "处", "只", "张", "块"): return "count"
    return s or ""


def normalize_basis(value: Any) -> str:
    s = str(value or "").strip().lower()
    aliases = {"length": "length", "线长": "length", "长度": "length", "m": "length", "area": "area", "面积": "area", "闭合面积": "area", "m2": "area",
               "closed_regions": "closed_regions", "闭合区域数": "closed_regions", "闭合区域": "closed_regions", "count": "closed_regions",
               "block_or_closed": "block_or_closed", "块或闭合区域数": "block_or_closed", "门窗数量": "block_or_closed",
               "circles": "circles", "圆数量": "circles", "item": "item", "项": "item", "数量": "item"}
    return aliases.get(s, "")


def classify_layer(layer: str) -> dict[str, str]:
    raw = str(layer or "0"); s = raw.lower()
    if ("center" in s or "中心" in raw) and ("墙" in raw or "wall" in s):
        return {"name": "墙体中心线", "unit": "m", "basis": "length", "category": "wall_center"}
    if "anno" in s or "文字" in raw or "table" in s or "text" in s:
        return {"name": "文字与标注", "unit": "项", "basis": "item", "category": "annotation"}
    if "门窗" in raw or ("门" in raw and "窗" in raw) or ("door" in s and "window" in s):
        return {"name": "门窗", "unit": "樘", "basis": "block_or_closed", "category": "door_window"}
    if "门" in raw or "door" in s: return {"name": "门", "unit": "樘", "basis": "block_or_closed", "category": "door"}
    if "窗" in raw or "window" in s: return {"name": "窗", "unit": "樘", "basis": "block_or_closed", "category": "window"}
    if "墙" in raw or "wall" in s: return {"name": "墙体（平面投影面积）", "unit": "m²", "basis": "area", "category": "wall"}
    if "柱" in raw or "col" in s: return {"name": "柱", "unit": "根", "basis": "closed_regions", "category": "column"}
    if "屋顶" in raw or "roof" in s: return {"name": "屋面", "unit": "m²", "basis": "area", "category": "roof"}
    if "楼板" in raw or "slab" in s or "floor" in s: return {"name": "楼板", "unit": "m²", "basis": "area", "category": "slab"}
    if "footprint" in s or "基底" in raw or "建筑轮廓" in raw: return {"name": "建筑基底", "unit": "m²", "basis": "area", "category": "footprint"}
    if "房间" in raw or "room" in s: return {"name": "房间面积", "unit": "m²", "basis": "area", "category": "room"}
    if "楼梯" in raw or "stair" in s: return {"name": "楼梯", "unit": "项", "basis": "item", "category": "stair"}
    if "dim" in s or "标注" in raw or "尺寸" in raw: return {"name": "尺寸标注", "unit": "项", "basis": "item", "category": "dimension"}
    if "axis" in s or "轴" in raw: return {"name": "轴网", "unit": "m", "basis": "length", "category": "axis"}
    if "redline" in s or "红线" in raw: return {"name": "用地红线", "unit": "m", "basis": "length", "category": "redline"}
    if "setback" in s or "退界" in raw or "退让" in raw: return {"name": "退界线", "unit": "m", "basis": "length", "category": "setback"}
    if "park" in s or "车位" in raw: return {"name": "停车位", "unit": "项", "basis": "item", "category": "parking"}
    if "tree" in s or "树" in raw: return {"name": "乔木", "unit": "株", "basis": "circles", "category": "tree"}
    if "fire-equip" in s or "灭火" in raw: return {"name": "消防器材", "unit": "个", "basis": "circles", "category": "fire_equipment"}
    if "fire" in s or "防火" in raw: return {"name": "消防设施", "unit": "项", "basis": "item", "category": "fire"}
    if "hatch" in s or "填充" in raw: return {"name": "填充面积", "unit": "m²", "basis": "area", "category": "hatch"}
    if "beam" in s or "梁" in raw: return {"name": "梁", "unit": "项", "basis": "item", "category": "beam"}
    return {"name": "线条/其他", "unit": "m", "basis": "length", "category": "line"}


def quantity_from_stat(stat: dict, basis: str) -> float:
    basis = normalize_basis(basis) or str(stat.get("_basis") or "length")
    try:
        if basis == "length": return float(stat.get("lengthM") or 0.0)
        if basis == "area": return float(stat.get("closedAreaM2") or 0.0)
        if basis == "closed_regions": return float(stat.get("closedRegions") or 0.0)
        if basis == "block_or_closed": return float(max(int(stat.get("blockRefs") or 0), int(stat.get("closedRegions") or 0)))
        if basis == "circles": return float((stat.get("types") or {}).get("CIRCLE", 0))
        if basis == "item": return 1.0 if int(stat.get("entities") or 0) > 0 else 0.0
    except Exception:
        return 0.0
    return 0.0


def _fallback_layers(dxf_path: Path) -> list[dict]:
    """建筑 CLI 不可用时的本地几何兜底统计（米/平方米）。"""
    try: doc = ezdxf.readfile(str(dxf_path))
    except Exception: doc, _ = ezdxf.recover.readfile(str(dxf_path))
    units = int(getattr(doc, "units", 0) or 0)
    scale = {0: 0.001, 1: 0.0254, 2: 0.3048, 4: 0.001, 5: 0.01, 6: 1.0}.get(units, 0.001)
    layers: dict[str, dict] = {}
    def get(layer):
        return layers.setdefault(layer, {"layer": layer, "entities": 0, "types": {}, "lengthM": 0.0, "closedAreaM2": 0.0, "closedRegions": 0, "blockRefs": 0, "texts": 0})
    for e in doc.modelspace():
        layer = str(getattr(e.dxf, "layer", "0") or "0"); st = get(layer); t = e.dxftype(); st["entities"] += 1; st["types"][t] = st["types"].get(t, 0) + 1
        try:
            if t == "LINE":
                a, b = e.dxf.start, e.dxf.end; st["lengthM"] += math.hypot(b.x - a.x, b.y - a.y) * scale
            elif t == "CIRCLE":
                st["lengthM"] += 2 * math.pi * float(e.dxf.radius) * scale
            elif t == "ARC":
                st["lengthM"] += math.radians(abs(float(e.dxf.end_angle) - float(e.dxf.start_angle))) * float(e.dxf.radius) * scale
            elif t == "LWPOLYLINE":
                pts = [(float(x), float(y)) for x, y in e.get_points("xy")]
                if len(pts) >= 2:
                    st["lengthM"] += sum(math.hypot(pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1]) for i in range(len(pts) - 1)) * scale
                    if e.closed:
                        st["lengthM"] += math.hypot(pts[0][0] - pts[-1][0], pts[0][1] - pts[-1][1]) * scale
                        st["closedAreaM2"] += abs(sum(pts[i][0] * pts[(i + 1) % len(pts)][1] - pts[(i + 1) % len(pts)][0] * pts[i][1] for i in range(len(pts)))) / 2 * scale * scale
                        st["closedRegions"] += 1
            elif t == "INSERT": st["blockRefs"] += 1
            elif t in ("TEXT", "MTEXT"): st["texts"] += 1
        except Exception: pass
    return list(layers.values())


def _layer_stats(store: DocumentStore, dxf_path: Path, title: str) -> tuple[list[dict], str, dict]:
    try:
        take = cad_cli.takeoff(store, dxf_path, title)
        layers = take["summary"].get("layers") or []
        return layers, "建筑工程 CLI · jz dxf", take["summary"]
    except Exception as exc:
        layers = _fallback_layers(dxf_path)
        return layers, "墨衡本地 ezdxf 统计（建筑 CLI 不可用：" + str(exc)[:160] + "）", {"layers": layers, "warnings": [str(exc)[:200]]}


def build_boq(store: DocumentStore, dxf_path: Path, title: str, project_name: str | None = None) -> dict:
    layers, engine, raw_summary = _layer_stats(store, dxf_path, title)
    items = []; idx = 0
    for st in layers:
        if int(st.get("entities") or 0) <= 0: continue
        layer = str(st.get("layer") or "0"); cls = classify_layer(layer); basis = cls["basis"]
        qty = round(quantity_from_stat(st, basis), 4)
        if basis in ("length", "area") and qty <= 0 and int(st.get("entities") or 0) > 0:
            # 没有可证明的长度/面积时，不编造数量，保留为 0 项并说明。
            qty = 0.0
        idx += 1
        items.append({"id": f"BOQ-{idx:03d}", "code": f"MO-{idx:03d}", "name": cls["name"], "category": cls["category"],
                      "source_layers": [layer], "spec": layer, "unit": cls["unit"], "quantity": qty, "measure_basis": basis,
                      "unit_price": None, "amount": None, "remark": f"图示量；来源图层 {layer}", "origin": engine})
    project = str(project_name or Path(title).stem or "未命名图纸")
    summary = {"project_name": project, "title": title, "item_count": len(items), "layer_count": len(layers),
               "by_unit": {}, "total_direct_cost": None, "engine": engine, "note": "按图层几何统计的图示工程量；正式清单计价需按规范、构造做法和扣减规则复核。"}
    by_unit: dict[str, dict] = {}
    for it in items:
        u = it["unit"]; d = by_unit.setdefault(u, {"unit": u, "items": 0, "quantity": 0.0}); d["items"] += 1; d["quantity"] = round(d["quantity"] + float(it["quantity"] or 0), 4)
    summary["by_unit"] = list(by_unit.values())
    return {"ok": True, "project_name": project, "title": title, "engine": engine, "generated_at": utcnow(),
            "source": str(dxf_path), "items": items, "layer_stats": layers, "raw_summary": raw_summary, "summary": summary}


def _style_cell(cell, font_size=10.5, bold=False, color="22313A", fill=None, align=None, mono=False):
    cell.font = Font(name=MONO_FONT if mono else FONT, size=font_size, bold=bold, color=color)
    if fill: cell.fill = fill
    cell.alignment = align or WRAP_CENTER
    cell.border = BORDER


def _setup_sheet(ws, widths, header_row=2, freeze="A3", landscape=True):
    for i, w in enumerate(widths, 1): ws.column_dimensions[get_column_letter(i)].width = w
    ws.freeze_panes = freeze
    ws.page_setup.orientation = "landscape" if landscape else "portrait"
    ws.page_setup.paperSize = ws.PAPERSIZE_A4
    ws.page_setup.fitToWidth = 1; ws.page_setup.fitToHeight = 0
    ws.sheet_properties.pageSetUpPr.fitToPage = True
    ws.print_title_rows = "1:2"


def _write_title(ws, title, ncols):
    ws.merge_cells(start_row=1, start_column=1, end_row=1, end_column=ncols)
    c = ws.cell(1, 1, title); c.font = Font(name=FONT, size=16, bold=True, color="FFFFFF"); c.fill = TITLE_FILL; c.alignment = Alignment(horizontal="left", vertical="center", indent=1)
    ws.row_dimensions[1].height = 34


def _write_header(ws, headers, row=2):
    for i, h in enumerate(headers, 1):
        c = ws.cell(row, i, h); _style_cell(c, font_size=11, bold=True, color="173B49", fill=HEADER_FILL)
    ws.row_dimensions[row].height = 30


def _write_help_sheet(ws, lines):
    ws.column_dimensions["A"].width = 118
    for i, line in enumerate(lines, 1):
        c = ws.cell(i, 1, line); c.font = Font(name=FONT, size=11 if i == 1 else 10.5, bold=(i == 1), color="FFFFFF" if i == 1 else "22313A")
        if i == 1: c.fill = TITLE_FILL
        c.alignment = Alignment(wrap_text=True, vertical="top"); c.border = BORDER if i > 1 else None
        ws.row_dimensions[i].height = 30 if i == 1 else (36 if len(line) > 55 else 24)
    ws.freeze_panes = "A2"


def _write_boq_sheet(ws, boq, title):
    _write_title(ws, f"{boq['project_name']} · 图纸工程量清单", len(BOQ_HEADERS))
    _write_header(ws, BOQ_HEADERS)
    for r, it in enumerate(boq["items"], 3):
        vals = [r - 2, it["code"], it["name"], it["spec"], it["unit"], it["quantity"], it["measure_basis"], it.get("unit_price"), it.get("amount"), it.get("remark"), it.get("origin")]
        for c, v in enumerate(vals, 1):
            cell = ws.cell(r, c, v); _style_cell(cell, font_size=10.5, align=(RIGHT if c == 6 else WRAP_TOP if c in (3, 4, 10, 11) else WRAP_CENTER), mono=(c == 6))
            if c == 6: cell.number_format = "0.0000"
            if c in (8, 9): cell.number_format = "#,##0.00"
        ws.row_dimensions[r].height = 30
    _setup_sheet(ws, BOQ_WIDTHS, header_row=2, freeze="A3", landscape=True)
    ws.auto_filter.ref = f"A2:K{max(2, len(boq['items']) + 2)}"
    ws.print_area = f"A1:K{max(3, len(boq['items']) + 2)}"


def _write_summary_sheet(ws, boq, xlsx_title):
    ws.column_dimensions["A"].width = 24; ws.column_dimensions["B"].width = 34; ws.column_dimensions["C"].width = 18; ws.column_dimensions["D"].width = 44
    rows = [("项目名称", boq["project_name"]), ("图纸名称", boq["title"]), ("生成时间", boq["generated_at"]), ("统计引擎", boq["engine"]),
            ("清单项数", boq["summary"]["item_count"]), ("图层数", boq["summary"]["layer_count"]), ("统计口径", boq["summary"]["note"])]
    ws.merge_cells("A1:D1"); c = ws.cell(1, 1, "汇总"); c.font = Font(name=FONT, size=16, bold=True, color="FFFFFF"); c.fill = TITLE_FILL; c.alignment = Alignment(horizontal="left", vertical="center", indent=1); ws.row_dimensions[1].height = 34
    for i, (k, v) in enumerate(rows, 2):
        a = ws.cell(i, 1, k); _style_cell(a, bold=True, fill=HEADER_FILL); b = ws.cell(i, 2, v); _style_cell(b, align=WRAP_TOP); ws.merge_cells(start_row=i, start_column=2, end_row=i, end_column=4); ws.row_dimensions[i].height = 24 if len(str(v)) < 35 else 38
    r = len(rows) + 3; ws.cell(r, 1, "按单位汇总"); ws.cell(r, 1).font = Font(name=FONT, size=12, bold=True, color="173B49")
    for j, h in enumerate(["单位", "项目数", "数量合计"], 1): _style_cell(ws.cell(r + 1, j, h), bold=True, fill=HEADER_FILL)
    for k, u in enumerate(boq["summary"]["by_unit"], r + 2):
        _style_cell(ws.cell(k, 1, u["unit"])); _style_cell(ws.cell(k, 2, u["items"])); _style_cell(ws.cell(k, 3, u["quantity"]))


def _write_layer_sheet(ws, boq):
    headers = ["图层", "实体数", "线长 m", "闭合面积 m²", "闭合区域数", "块引用数", "文字数", "主要实体类型"]
    _write_title(ws, "图层统计明细", len(headers)); _write_header(ws, headers)
    for r, st in enumerate(boq.get("layer_stats") or [], 3):
        types = st.get("types") or {}; tstr = "、".join(f"{k}×{v}" for k, v in types.items())
        vals = [st.get("layer"), st.get("entities", 0), st.get("lengthM", 0), st.get("closedAreaM2", 0), st.get("closedRegions", 0), st.get("blockRefs", 0), st.get("texts", 0), tstr]
        for c, v in enumerate(vals, 1):
            cell = ws.cell(r, c, v); _style_cell(cell, align=WRAP_TOP if c in (1, 8) else WRAP_CENTER, mono=c in (3, 4, 5, 6, 7))
            if c in (3, 4): cell.number_format = "0.0000"
        ws.row_dimensions[r].height = 26
    _setup_sheet(ws, [24, 10, 14, 16, 14, 12, 10, 46], freeze="A3", landscape=True)


def export_boq(store: DocumentStore, dxf_path: Path, title: str, project_name: str | None = None, output_dir: Path | None = None) -> dict:
    boq = build_boq(store, dxf_path, title, project_name)
    stamp = datetime.now().strftime("%Y%m%d-%H%M%S"); root = output_dir or (store.exports_dir / "cad-boq" / f"{safe_name(Path(title).stem, 'drawing')}-{stamp}-{uuid4().hex[:4]}")
    root.mkdir(parents=True, exist_ok=True); stem = safe_name(Path(title).stem, "drawing")
    xlsx = root / f"{stem}-工程量清单.xlsx"; jpath = root / "boq.json"
    wb = Workbook(); ws = wb.active; ws.title = "工程量清单"; _write_boq_sheet(ws, boq, title)
    _write_summary_sheet(wb.create_sheet("汇总"), boq, title)
    _write_layer_sheet(wb.create_sheet("图层明细"), boq)
    _write_help_sheet(wb.create_sheet("导入说明"), IMPORT_HELP_LINES)
    wb.save(str(xlsx))
    atomic_json(jpath, boq)
    boq["xlsx_path"] = str(xlsx.resolve()); boq["json_path"] = str(jpath.resolve()); boq["output_dir"] = str(root.resolve())
    boq["files"] = sorted(p.name for p in root.iterdir() if p.is_file())
    return boq


def _parse_num(v):
    if isinstance(v, (int, float)): return float(v)
    s = str(v or "").strip().replace(",", "").replace("，", "").replace(" ", "")
    if not s: return None
    try: return float(s)
    except ValueError: return None


def _split_layers(v):
    if isinstance(v, (list, tuple)): return [str(x).strip() for x in v if str(x).strip()]
    return [x.strip() for x in re.split(r"[|,，;；、/\\]+", str(v or "")) if x.strip()]


def _alias_lookup():
    return {re.sub(r"[\s*（）()\[\]【】:]", "", a): key for key, aliases in IMPORT_ALIASES.items() for a in aliases}


def _find_header(rows):
    alias = _alias_lookup()
    for ri, row in enumerate(rows[:16]):
        cols = {}
        for ci, val in enumerate(row):
            key = re.sub(r"[\s*（）()\[\]【】:]", "", str(val or ""))
            if not key: continue
            if key in alias: cols[alias[key]] = ci
            else:
                for k, aliases in IMPORT_ALIASES.items():
                    if k in cols: continue
                    if any(a in key or key in a for a in aliases if len(a) >= 2):
                        cols[k] = ci; break
        if ("quantity" in cols) and ("name" in cols or "source_layers" in cols):
            return ri, cols
    return None, None


def _rows_to_items(rows, hr, cols):
    items = []
    for ri, row in enumerate(rows[hr + 1:], hr + 2):
        def val(key):
            ci = cols.get(key); return row[ci] if ci is not None and ci < len(row) else None
        name = str(val("name") or "").strip(); layers = _split_layers(val("source_layers")); qty = _parse_num(val("quantity"))
        if not name and not layers and qty is None: continue
        if qty is None: qty = 0.0
        price = _parse_num(val("unit_price")); amount = _parse_num(val("amount"))
        if price is None and amount is not None and abs(qty) > 1e-9: price = amount / qty
        unit = str(val("unit") or "").strip(); basis = normalize_basis(val("measure_basis"))
        items.append({"row": ri, "code": str(val("code") or "").strip(), "name": name or (layers[0] if layers else "未命名清单项"),
                      "unit": unit, "quantity": float(qty), "unit_price": price, "amount": amount, "remark": str(val("remark") or "").strip(),
                      "source_layers": layers, "measure_basis": basis})
    if not items: raise DocumentError("表格中没有识别到清单数据行")
    return items


def _load_xlsx_rows(path: Path):
    try: wb = load_workbook(str(path), data_only=True, read_only=True)
    except Exception as exc: raise DocumentError("Excel 打开失败：" + str(exc))
    try:
        order = ["工程量清单", "导入清单", "BOQ"]
        names = [n for n in order if n in wb.sheetnames] + [n for n in wb.sheetnames if n not in order]
        last_err = None
        for name in names:
            ws = wb[name]; rows = [list(r) for r in ws.iter_rows(values_only=True)]
            hr, cols = _find_header(rows)
            if hr is not None:
                return name, _rows_to_items(rows, hr, cols)
        raise DocumentError("未找到清单表头：至少需要「项目名称/来源图层」与「工程量/数量」列（参考导出工作簿的『导入说明』）")
    finally:
        wb.close()


def _load_csv_rows(path: Path):
    raw = path.read_bytes()
    for enc in ("utf-8-sig", "gb18030", "utf-8"):
        try: text = raw.decode(enc); break
        except Exception: continue
    else: raise DocumentError("CSV 编码识别失败")
    rows = [row for row in csv.reader(text.splitlines())]
    hr, cols = _find_header(rows)
    if hr is None: raise DocumentError("CSV 未找到清单表头")
    return "CSV", _rows_to_items(rows, hr, cols)


def _import_xls_with_soffice(path: Path) -> Path:
    soffice = shutil.which("soffice") or shutil.which("soffice.com") or shutil.which("soffice.exe")
    if not soffice: raise DocumentError("导入 .xls 需要本机 LibreOffice（soffice）或先另存为 .xlsx")
    td = Path(tempfile.mkdtemp(prefix="mohpdf-boq-")); out = td / (path.stem + ".xlsx")
    proc = subprocess.run([soffice, "--headless", "--convert-to", "xlsx", "--outdir", str(td), str(path)], capture_output=True, timeout=120)
    if proc.returncode != 0 or not out.is_file():
        shutil.rmtree(td, ignore_errors=True); raise DocumentError("LibreOffice 转换 .xls 失败")
    return out


def read_boq_file(path: Path) -> dict:
    path = Path(path); ext = path.suffix.lower()
    if not path.is_file(): raise DocumentError("清单文件不存在")
    if ext in (".xlsx", ".xlsm", ".xltx"):
        sheet, items = _load_xlsx_rows(path)
        return {"ok": True, "file": str(path), "format": ext.lstrip("."), "sheet": sheet, "items": items}
    if ext == ".csv":
        sheet, items = _load_csv_rows(path); return {"ok": True, "file": str(path), "format": "csv", "sheet": "CSV", "items": items}
    if ext == ".json":
        try: data = json.loads(path.read_text(encoding="utf-8-sig"))
        except Exception as exc: raise DocumentError("JSON 清单解析失败：" + str(exc))
        raw = data.get("items") if isinstance(data, dict) else data
        if not isinstance(raw, list) or not raw: raise DocumentError("JSON 中未找到 items 数组")
        items = []
        for i, x in enumerate(raw, 1):
            if not isinstance(x, dict): continue
            qty = _parse_num(x.get("quantity", x.get("工程量", x.get("数量"))))
            if qty is None: qty = 0.0
            items.append({"row": i, "code": str(x.get("code") or ""), "name": str(x.get("name") or x.get("项目名称") or "未命名清单项"),
                          "unit": str(x.get("unit") or x.get("单位") or ""), "quantity": float(qty),
                          "unit_price": _parse_num(x.get("unit_price")), "amount": _parse_num(x.get("amount")),
                          "remark": str(x.get("remark") or ""), "source_layers": _split_layers(x.get("source_layers") or x.get("来源图层")),
                          "measure_basis": normalize_basis(x.get("measure_basis") or x.get("计量方式"))})
        if not items: raise DocumentError("JSON 清单为空")
        return {"ok": True, "file": str(path), "format": "json", "sheet": "JSON", "items": items}
    if ext == ".xls":
        conv = _import_xls_with_soffice(path)
        try:
            sheet, items = _load_xlsx_rows(conv); return {"ok": True, "file": str(path), "format": "xls", "sheet": sheet, "items": items}
        finally:
            shutil.rmtree(conv.parent, ignore_errors=True)
    raise DocumentError("清单导入支持 .xlsx / .xlsm / .xls / .csv / .json")


def _name_norm(name: str) -> str:
    s = unicodedata_normalize(name)
    return re.sub(r"[\s（）()·\-_/、,，]", "", s).lower()


def unicodedata_normalize(text: str) -> str:
    import unicodedata
    return unicodedata.normalize("NFKC", str(text or ""))


def _match_by_name(name: str, items: list[dict]) -> dict | None:
    n = _name_norm(name)
    if not n: return None
    exact = [it for it in items if _name_norm(it["name"]) == n]
    if len(exact) == 1: return exact[0]
    base = re.sub(r"（.*?）|\(.*?\)", "", n)
    base_match = [it for it in items if _name_norm(re.sub(r"（.*?）|\(.*?\)", "", it["name"])) == base]
    if len(base_match) == 1: return base_match[0]
    fuzzy = [it for it in items if n in _name_norm(it["name"]) or _name_norm(it["name"]) in n]
    return fuzzy[0] if len(fuzzy) == 1 else None


def compare_boq(store: DocumentStore, drawing_boq: dict, imported_path: Path, project_name: str | None = None) -> dict:
    imp = read_boq_file(imported_path); items = drawing_boq["items"]
    by_layer = {str(it["source_layers"][0]): it for it in items if it.get("source_layers")}
    raw_by_layer = {str(st.get("layer")): st for st in (drawing_boq.get("layer_stats") or [])}
    rows = []
    for i, it in enumerate(imp["items"], 1):
        basis = normalize_basis(it.get("measure_basis")); draw_item = None; matched_by = ""; draw_qty = None; draw_unit = ""; note = ""
        layers = it.get("source_layers") or []
        existing_layers = [l for l in layers if l in raw_by_layer]
        if existing_layers:
            matched_by = "source_layers"
            if not basis:
                basis = by_layer.get(existing_layers[0], {}).get("measure_basis") or classify_layer(existing_layers[0])["basis"]
            draw_qty = sum(quantity_from_stat(raw_by_layer[l], basis) for l in existing_layers)
            cls = classify_layer(existing_layers[0]); draw_item = by_layer.get(existing_layers[0]) or {"unit": cls["unit"], "name": cls["name"]}
            draw_unit = draw_item.get("unit") or cls["unit"]
            if len(existing_layers) < len(layers): note = "部分来源图层在图纸中不存在：" + "、".join(l for l in layers if l not in raw_by_layer)
        if draw_qty is None:
            di = _match_by_name(it["name"], items)
            if di is not None:
                draw_item = di; matched_by = "name"; draw_unit = di["unit"]
                b = basis or di["measure_basis"]
                l = (di.get("source_layers") or [None])[0]
                draw_qty = quantity_from_stat(raw_by_layer[l], b) if l in raw_by_layer else di["quantity"]
            elif existing_layers:
                # 图层存在但此前已有数值
                pass
        if draw_qty is None or draw_item is None:
            rows.append({"row": i, "code": it.get("code", ""), "name": it["name"], "source_layers": "、".join(layers), "unit": it.get("unit", ""),
                         "import_qty": it["quantity"], "drawing_qty": None, "diff": None, "diff_pct": None, "unit_price": it.get("unit_price"),
                         "diff_amount": None, "status": "未匹配", "matched_by": "", "remark": "图纸中未找到对应来源图层或同名清单项" + ("；" + note if note else "")})
            continue
        iu = normalize_unit(it.get("unit")); du = normalize_unit(draw_unit)
        price = it.get("unit_price")
        if iu and du and iu != du:
            rows.append({"row": i, "code": it.get("code", ""), "name": it["name"], "source_layers": "、".join(layers), "unit": it.get("unit", ""),
                         "import_qty": it["quantity"], "drawing_qty": round(draw_qty, 4), "diff": None, "diff_pct": None, "unit_price": price,
                         "diff_amount": None, "status": "单位不一致", "matched_by": matched_by, "remark": f"清单单位 {it.get('unit')} / 图纸单位 {draw_unit}" + ("；" + note if note else "")})
            continue
        diff = round(draw_qty - it["quantity"], 4); pct = round(diff / it["quantity"] * 100, 2) if abs(it["quantity"]) > 1e-9 else None
        status = "一致" if abs(diff) <= 0.005 else ("图纸量多于清单" if diff > 0 else "图纸量少于清单")
        diff_amount = round(diff * price, 2) if price is not None else None
        rows.append({"row": i, "code": it.get("code", ""), "name": it["name"], "source_layers": "、".join(layers) or (draw_item.get("spec") or ""), "unit": it.get("unit") or draw_unit,
                     "import_qty": round(it["quantity"], 4), "drawing_qty": round(draw_qty, 4), "diff": diff, "diff_pct": pct, "unit_price": price,
                     "diff_amount": diff_amount, "status": status, "matched_by": matched_by, "remark": it.get("remark", "") + ("；" + note if note else "")})
    counts = {}
    for r in rows: counts[r["status"]] = counts.get(r["status"], 0) + 1
    summary = {"project_name": project_name or drawing_boq.get("project_name"), "imported_file": str(imported_path), "imported_sheet": imp.get("sheet"),
               "item_count": len(rows), "status_counts": counts, "matched": sum(1 for r in rows if r["drawing_qty"] is not None),
               "total_abs_diff_amount": round(sum(abs(r["diff_amount"]) for r in rows if r.get("diff_amount") is not None), 2),
               "total_diff_amount": round(sum(r["diff_amount"] for r in rows if r.get("diff_amount") is not None), 2),
               "generated_at": utcnow(), "source": drawing_boq.get("source")}
    return {"ok": True, "summary": summary, "rows": rows, "imported": imp, "drawing_summary": drawing_boq["summary"]}


def _write_compare_sheet(ws, cmp, project):
    headers = ["序号", "项目编码", "清单项目名称", "来源图层", "单位", "导入清单量", "图纸量", "差异（图纸-清单）", "差异率%", "综合单价", "金额差异", "状态", "匹配方式", "备注"]
    widths = [6, 11, 26, 22, 9, 13, 13, 16, 11, 13, 14, 16, 14, 36]
    _write_title(ws, f"{project} · 清单与图纸量差异对比", len(headers)); _write_header(ws, headers)
    for r, x in enumerate(cmp["rows"], 3):
        vals = [r - 2, x.get("code"), x.get("name"), x.get("source_layers"), x.get("unit"), x.get("import_qty"), x.get("drawing_qty"), x.get("diff"), x.get("diff_pct"), x.get("unit_price"), x.get("diff_amount"), x.get("status"), x.get("matched_by"), x.get("remark")]
        for c, v in enumerate(vals, 1):
            cell = ws.cell(r, c, v); _style_cell(cell, align=WRAP_TOP if c in (3, 4, 14) else WRAP_CENTER, mono=c in (6, 7, 8, 9, 10, 11))
            if c in (6, 7, 8): cell.number_format = "0.0000"
            if c in (10, 11): cell.number_format = "#,##0.00"
            if c == 9: cell.number_format = "0.00"
            if c == 12 and v in ("一致",): cell.font = Font(name=FONT, size=10.5, bold=True, color="176D54")
            if c == 12 and v in ("图纸量多于清单", "图纸量少于清单", "单位不一致", "未匹配"): cell.font = Font(name=FONT, size=10.5, bold=True, color="B14A32")
        ws.row_dimensions[r].height = 30
    _setup_sheet(ws, widths, freeze="C3", landscape=True)
    ws.auto_filter.ref = f"A2:N{max(2, len(cmp['rows']) + 2)}"


def export_compare(store: DocumentStore, cmp: dict, drawing_boq: dict, output_dir: Path | None = None) -> dict:
    stamp = datetime.now().strftime("%Y%m%d-%H%M%S"); stem = safe_name(Path(drawing_boq.get("title") or "drawing").stem, "drawing")
    root = output_dir or (store.exports_dir / "cad-boq" / f"compare-{stem}-{stamp}-{uuid4().hex[:4]}"); root.mkdir(parents=True, exist_ok=True)
    xlsx = root / f"{stem}-清单对比结果.xlsx"; jpath = root / "boq-compare.json"
    wb = Workbook(); ws = wb.active; ws.title = "对比结果"; _write_compare_sheet(ws, cmp, cmp["summary"]["project_name"] or "项目")
    sm = wb.create_sheet("汇总"); sm.column_dimensions["A"].width = 26; sm.column_dimensions["B"].width = 48
    sm.merge_cells("A1:B1"); c = sm.cell(1, 1, "清单/图纸对比汇总"); c.font = Font(name=FONT, size=16, bold=True, color="FFFFFF"); c.fill = TITLE_FILL; c.alignment = Alignment(vertical="center", indent=1)
    s = cmp["summary"]; lines = [("项目名称", s.get("project_name")), ("导入清单", s.get("imported_file")), ("导入工作表", s.get("imported_sheet")), ("清单项数", s.get("item_count")), ("已匹配", s.get("matched")),
                                 ("差异状态统计", "、".join(f"{k} {v} 项" for k, v in (s.get("status_counts") or {}).items())), ("金额差异合计", s.get("total_diff_amount")), ("金额差异绝对值合计", s.get("total_abs_diff_amount")), ("生成时间", s.get("generated_at"))]
    for i, (k, v) in enumerate(lines, 2):
        a = sm.cell(i, 1, k); _style_cell(a, bold=True, fill=HEADER_FILL); b = sm.cell(i, 2, v); _style_cell(b, align=WRAP_TOP); sm.row_dimensions[i].height = 28 if len(str(v)) < 50 else 42
    # 图纸清单与导入清单备查
    ws2 = wb.create_sheet("图纸清单"); _write_boq_sheet(ws2, drawing_boq, drawing_boq.get("title", ""))
    ws3 = wb.create_sheet("导入清单"); headers = ["序号", "项目名称", "来源图层", "单位", "导入清单量", "综合单价", "合价", "计量方式", "备注"]; _write_header(ws3, headers, 1); ws3.delete_rows(1)
    # 重新写导入清单简单表
    ws3.delete_rows(1, max(1, ws3.max_row)); ws3.append(headers)
    for c in range(1, len(headers) + 1): _style_cell(ws3.cell(1, c), bold=True, fill=HEADER_FILL)
    for i, it in enumerate(cmp["imported"]["items"], 2):
        vals = [i - 1, it["name"], "、".join(it.get("source_layers") or []), it.get("unit"), it.get("quantity"), it.get("unit_price"), it.get("amount"), it.get("measure_basis"), it.get("remark")]
        for c, v in enumerate(vals, 1):
            cell = ws3.cell(i, c, v); _style_cell(cell, align=WRAP_TOP if c in (2, 3, 9) else WRAP_CENTER); ws3.row_dimensions[i].height = 26
    _setup_sheet(ws3, [6, 28, 22, 10, 14, 14, 14, 14, 34], freeze="A2", landscape=True); ws3.print_title_rows = "1:1"
    _write_help_sheet(wb.create_sheet("导入说明"), IMPORT_HELP_LINES)
    wb.save(str(xlsx)); atomic_json(jpath, {"summary": cmp["summary"], "rows": cmp["rows"]})
    return {"xlsx_path": str(xlsx.resolve()), "json_path": str(jpath.resolve()), "output_dir": str(root.resolve()), "files": sorted(p.name for p in root.iterdir() if p.is_file())}


def _set_run_font(run, name="宋体", size=10.5, bold=False, color=None):
    from docx.shared import Pt
    from docx.oxml import OxmlElement
    from docx.oxml.ns import qn
    run.font.name = name; run.font.size = Pt(size); run.font.bold = bold
    if color: run.font.color.rgb = color
    rpr = run._element.get_or_add_rPr(); rf = rpr.rFonts
    if rf is None:
        rf = OxmlElement("w:rFonts"); rpr.insert(0, rf)
    for attr in ("w:ascii", "w:hAnsi", "w:eastAsia", "w:cs"): rf.set(qn(attr), name)


def _para(doc, text="", font="宋体", size=10.5, bold=False, align=None, space_after=4, color=None):
    from docx.shared import Pt
    p = doc.add_paragraph(); run = p.add_run(text); _set_run_font(run, font, size, bold, color)
    p.paragraph_format.space_after = Pt(space_after); p.paragraph_format.line_spacing = 1.25
    if align is not None: p.alignment = align
    return p


def _shade(cell, fill="DCEAF2"):
    from docx.oxml import OxmlElement
    tcPr = cell._tc.get_or_add_tcPr(); shd = OxmlElement("w:shd"); shd.set("{http://schemas.openxmlformats.org/wordprocessingml/2006/main}fill", fill); tcPr.append(shd)


def export_design_notes(store: DocumentStore, dxf_path: Path, title: str, project_name: str | None = None) -> dict:
    from docx import Document
    from docx.shared import Cm, Pt
    from docx.enum.text import WD_ALIGN_PARAGRAPH
    from docx.enum.table import WD_TABLE_ALIGNMENT
    from docx.enum.section import WD_ORIENT
    from docx.oxml import OxmlElement
    from docx.oxml.ns import qn
    from docx.shared import RGBColor
    boq = export_boq(store, dxf_path, title, project_name)
    stamp = datetime.now().strftime("%Y%m%d-%H%M%S"); root = store.exports_dir / "design-notes" / f"{safe_name(Path(title).stem, 'drawing')}-{stamp}-{uuid4().hex[:4]}"; root.mkdir(parents=True, exist_ok=True)
    docx_path = root / f"{safe_name(Path(title).stem, 'drawing')}-设计说明及表格.docx"
    doc = Document()
    sec = doc.sections[0]; sec.page_width = Cm(21.0); sec.page_height = Cm(29.7); sec.orientation = WD_ORIENT.PORTRAIT
    sec.top_margin = Cm(2.0); sec.bottom_margin = Cm(2.0); sec.left_margin = Cm(2.1); sec.right_margin = Cm(2.1)
    normal = doc.styles["Normal"]; normal.font.name = "宋体"; normal.font.size = Pt(10.5)
    normal.element.rPr.rFonts.set(qn("w:eastAsia"), "宋体"); normal.paragraph_format.line_spacing = 1.25
    _para(doc, f"{boq['project_name']} · 设计说明及主要工程量表", font="微软雅黑", size=18, bold=True, align=WD_ALIGN_PARAGRAPH.CENTER, space_after=4, color=RGBColor(0x1B, 0x3A, 0x34))
    _para(doc, f"图纸：{title}    生成时间：{datetime.now():%Y-%m-%d %H:%M}", font="宋体", size=9, align=WD_ALIGN_PARAGRAPH.CENTER, space_after=10, color=RGBColor(0x60, 0x70, 0x69))
    _para(doc, "一、工程概况", font="微软雅黑", size=13, bold=True, space_after=4, color=RGBColor(0x17, 0x60, 0x50))
    rs = boq.get("raw_summary") or {}; layers = boq.get("layer_stats") or []
    ent = int(rs.get("entityCount") or sum(int(l.get("entities") or 0) for l in layers)); lc = int(rs.get("layerCount") or len(layers))
    _para(doc, f"本工程图纸《{title}》共 {ent} 个图元、{lc} 个图层；按图层几何统计形成 {boq['summary']['item_count']} 条图示工程量。工程量统计引擎：{boq['engine']}。")
    _para(doc, "二、主要工程量表", font="微软雅黑", size=13, bold=True, space_after=4, color=RGBColor(0x17, 0x60, 0x50))
    heads = ["序号", "项目名称", "来源图层", "单位", "数量", "备注"]
    table = doc.add_table(rows=1, cols=len(heads)); table.style = "Table Grid"; table.alignment = WD_TABLE_ALIGNMENT.CENTER; table.autofit = False
    tblPr = table._tbl.tblPr; layout = OxmlElement("w:tblLayout"); layout.set(qn("w:type"), "fixed"); tblPr.append(layout)
    widths = [Cm(0.9), Cm(4.6), Cm(2.9), Cm(1.25), Cm(1.9), Cm(3.1)]
    hdr = table.rows[0].cells
    for i, h in enumerate(heads):
        p = hdr[i].paragraphs[0]
        for r in list(p.runs): p._p.remove(r._r)
        p.alignment = WD_ALIGN_PARAGRAPH.CENTER; _set_run_font(p.add_run(h), "宋体", 9, True); _shade(hdr[i])
    for it in boq["items"]:
        cells = table.add_row().cells
        vals = [it["id"].replace("BOQ-", "").lstrip("0") or "0", it["name"], it["spec"], it["unit"], f"{float(it['quantity']):.4f}".rstrip("0").rstrip("."), it.get("remark") or ""]
        for i, v in enumerate(vals):
            p = cells[i].paragraphs[0]
            for r in list(p.runs): p._p.remove(r._r)
            p.alignment = WD_ALIGN_PARAGRAPH.CENTER if i in (0, 3, 4) else WD_ALIGN_PARAGRAPH.LEFT
            _set_run_font(p.add_run(str(v)), "宋体", 9)
    for row in table.rows:
        trPr = row._tr.get_or_add_trPr(); cant = OxmlElement("w:cantSplit"); trPr.append(cant)
        for i, cell in enumerate(row.cells):
            cell.width = widths[i]
            tcPr = cell._tc.get_or_add_tcPr(); tcW = tcPr.find(qn("w:tcW"))
            if tcW is None: tcW = OxmlElement("w:tcW"); tcPr.append(tcW)
            tcW.set(qn("w:w"), str(int(widths[i].twips if hasattr(widths[i], "twips") else widths[i].emu / 635))); tcW.set(qn("w:type"), "dxa")
            tcMar = OxmlElement("w:tcMar")
            for side in ("top", "bottom", "left", "right"):
                m = OxmlElement(f"w:{side}"); m.set(qn("w:w"), "70"); m.set(qn("w:type"), "dxa"); tcMar.append(m)
            tcPr.append(tcMar)
    _para(doc, "", size=4, space_after=0)
    _para(doc, "三、设计说明与计量口径", font="微软雅黑", size=13, bold=True, space_after=4, color=RGBColor(0x17, 0x60, 0x50))
    notes = [
        "1. 图纸尺寸单位为毫米（未另行说明时）；工程量统计单位为米、平方米、数量项（樘/根/株/项等），以表中标注为准。",
        "2. 墙体、楼板、屋面、房间、基底按闭合多段线的平面投影面积统计；门窗、柱按图块引用或闭合区域数量；轴网及线条按线长统计。",
        "3. 门窗、楼梯、屋顶、防火分区等为二维图示/体量示意，施工前应由建筑、结构、机电专业按现行国家、行业及地方规范复核构造做法、荷载、防火、无障碍与节能要求。",
        "4. 图纸工程量仅作为方案/初步设计阶段的图示量参考，不替代工程量清单计价规范中的项目特征、扣减规则、损耗、措施费与综合单价组价。",
        "5. 本说明由墨衡 PDF 的 CAD 模块基于当前 DXF 工作副本自动生成；修改图纸后应重新生成清单与说明，避免版次不一致。",
    ]
    for n in notes: _para(doc, n, font="宋体", size=10, space_after=3)
    _para(doc, "四、专业复核与签署", font="微软雅黑", size=13, bold=True, space_after=4, color=RGBColor(0x17, 0x60, 0x50))
    sign = doc.add_table(rows=2, cols=3); sign.style = "Table Grid"; sign.alignment = WD_TABLE_ALIGNMENT.CENTER; sign.autofit = False
    for i, label in enumerate(["编制：____________", "审核：____________", "批准：____________"]):
        p0 = sign.cell(0, i).paragraphs[0]
        for r in list(p0.runs): p0._p.remove(r._r)
        _set_run_font(p0.add_run(label), "宋体", 10)
        p1 = sign.cell(1, i).paragraphs[0]
        for r in list(p1.runs): p1._p.remove(r._r)
        _set_run_font(p1.add_run("日期：____年__月__日"), "宋体", 9.5)
    footer = sec.footer.paragraphs[0]; footer.alignment = WD_ALIGN_PARAGRAPH.CENTER; _set_run_font(footer.add_run(f"墨衡 PDF · 设计说明及主要工程量表 · {boq['project_name']}"), "宋体", 8, color=RGBColor(0x70, 0x7E, 0x78))
    doc.save(str(docx_path))
    return {"ok": True, "output_dir": str(root.resolve()), "docx_path": str(docx_path.resolve()), "xlsx_path": boq["xlsx_path"], "json_path": boq["json_path"],
            "project_name": boq["project_name"], "item_count": boq["summary"]["item_count"], "summary": boq["summary"]}


__all__ = ["build_boq", "export_boq", "read_boq_file", "compare_boq", "export_compare", "export_design_notes", "IMPORT_HELP_LINES"]
