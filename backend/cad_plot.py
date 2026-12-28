"""墨衡 PDF 6.1 · CAD 批量出图 / 打印管线。

复用 ezdxf 的 drawing add-on + PyMuPDF 矢量后端（MIT 开源参考）把 DXF/DWG
模型空间或图纸布局渲染为多页 PDF；批量任务逐文件隔离失败、可合并成一份
打印总集，并输出作业报告。最终物理打印复用现有 PDF 打印中心。
"""
from __future__ import annotations

from datetime import datetime
from pathlib import Path
from typing import Any
from uuid import uuid4
import json
import shutil
import tempfile
import time

import ezdxf
from ezdxf.addons.drawing import Frontend, RenderContext, config, layout
from ezdxf.addons.drawing.pymupdf import PyMuPdfBackend
from ezdxf import bbox as ezbbox
import pymupdf as fitz

from . import cad
from .core import DocumentError, DocumentStore, atomic_json, safe_name

PAPERS_MM = {"A4": (210.0, 297.0), "A3": (297.0, 420.0), "A2": (420.0, 594.0), "A1": (594.0, 841.0), "LETTER": (215.9, 279.4)}


def options() -> dict:
    return {"ok": True, "papers": list(PAPERS_MM.keys()), "orientations": ["auto", "portrait", "landscape"],
            "layout_modes": [{"id": "model", "label": "模型空间"}, {"id": "all", "label": "模型空间 + 所有布局"},
                             {"id": "papers", "label": "仅图纸布局（无布局时用模型空间）"}],
            "defaults": {"paper": "A3", "orientation": "auto", "margin_mm": 8, "colored": True, "lineweight_scaling": 1.0,
                         "layouts": "model", "merge": True},
            "tools": {"dwg2dxf": cad.tooldiscovery.dwg2dxf() if hasattr(cad, "tooldiscovery") else {}, "dxf2dwg": cad.tooldiscovery.dxf2dwg() if hasattr(cad, "tooldiscovery") else {}}}


def _load_dxf(src: Path, td: Path):
    ext = src.suffix.lower()
    if ext == ".dwg":
        tmp_dwg = td / "input.dwg"
        shutil.copyfile(src, tmp_dwg)
        dxf = td / "input.dxf"
        cad.convert_dwg_to_dxf(tmp_dwg, dxf)
        path = dxf
    elif ext == ".dxf":
        path = src
    else:
        raise DocumentError("CAD 出图仅支持 .dxf 与 .dwg 文件")
    try:
        return ezdxf.readfile(str(path))
    except Exception:
        doc, _ = ezdxf.recover.readfile(str(path))
        if doc is None:
            raise DocumentError("DXF 解析失败：" + src.name)
        return doc


def _layout_objects(doc, mode: str):
    mode = str(mode or "model").lower()
    items = [("Model", doc.modelspace())]
    papers = [(l.name, l) for l in doc.layouts if l.name.upper() != "MODEL"]
    if mode == "all":
        items += papers
    elif mode == "papers":
        items = papers or items
    return items


def _aspect(doc, obj) -> tuple[float, float]:
    try:
        name = getattr(obj, "name", "")
        if str(name).upper() != "MODEL":
            return float(obj.dxf.paper_width), float(obj.dxf.paper_height)
    except Exception:
        pass
    try:
        ext = ezbbox.extents(obj)
        if ext.has_data:
            return max(1e-6, ext.extmax.x - ext.extmin.x), max(1e-6, ext.extmax.y - ext.extmin.y)
    except Exception:
        pass
    return 420.0, 297.0


def plot_file(src: str | Path, out: str | Path, opt: dict | None = None) -> dict:
    """把一份 DXF/DWG 出图为 PDF。opt 支持 paper/orientation/margin_mm/colored/lineweight_scaling/layouts。"""
    opt = opt if isinstance(opt, dict) else {}
    src, out = Path(src), Path(out)
    if not src.is_file():
        raise DocumentError("图纸不存在：" + src.name)
    paper = str(opt.get("paper") or "A3").upper()
    if paper not in PAPERS_MM:
        paper = "A3"
    margin = max(0.0, min(60.0, float(opt.get("margin_mm") if opt.get("margin_mm") is not None else 8.0))) * (72.0 / 25.4) / (72.0 / 25.4)
    # ezdxf layout.Margins 使用毫米单位（与 Page 相同）。
    margin_mm = max(0.0, min(60.0, margin))
    colored = bool(opt.get("colored", True))
    lw_scale = max(0.2, min(3.0, float(opt.get("lineweight_scaling") if opt.get("lineweight_scaling") is not None else 1.0)))
    orientation = str(opt.get("orientation") or "auto").lower()
    mode = str(opt.get("layouts") or "model").lower()
    td = Path(tempfile.mkdtemp(prefix="mohpdf-cadplot-"))
    try:
        doc = _load_dxf(src, td)
        objs = _layout_objects(doc, mode)
        merged = fitz.open()
        page_info = []
        try:
            for name, obj in objs:
                aw, ah = _aspect(doc, obj)
                orient = orientation
                if orient not in ("portrait", "landscape"):
                    orient = "landscape" if aw >= ah else "portrait"
                w, h = PAPERS_MM[paper]
                if orient == "landscape":
                    w, h = h, w
                backend = PyMuPdfBackend()
                cfg = config.Configuration(
                    background_policy=config.BackgroundPolicy.WHITE,
                    color_policy=config.ColorPolicy.COLOR if colored else config.ColorPolicy.BLACK,
                    lineweight_scaling=lw_scale,
                    min_lineweight=0.05,
                    hatch_policy=config.HatchPolicy.NORMAL,
                    show_defpoints=False,
                )
                try:
                    ctx = RenderContext(doc)
                    Frontend(ctx, backend, config=cfg).draw_layout(obj, finalize=True)
                    page = layout.Page(w, h, layout.Units.mm, layout.Margins.all(margin_mm))
                    data = backend.get_pdf_bytes(page, settings=layout.Settings(fit_page=True))
                    part = fitz.open(stream=data, filetype="pdf")
                    try:
                        merged.insert_pdf(part)
                        page_info.append({"layout": name, "paper": paper, "orientation": orient, "margin_mm": margin_mm})
                    finally:
                        part.close()
                except Exception as exc:
                    # 空布局/仅视口布局可能没有可绘制内容：仍保留一张纸，避免批量任务漏页。
                    blank = fitz.open()
                    try:
                        pg = blank.new_page(width=w * 72 / 25.4, height=h * 72 / 25.4)
                        pg.insert_text((22, 26), f"{src.name} / {name}", fontsize=9, color=(0.35, 0.35, 0.35))
                        merged.insert_pdf(blank)
                        page_info.append({"layout": name, "paper": paper, "orientation": orient, "empty": True, "detail": str(exc)[:200]})
                    finally:
                        blank.close()
            if merged.page_count == 0:
                raise DocumentError("未生成任何图纸页面")
            out.parent.mkdir(parents=True, exist_ok=True)
            tmp = out.with_name(out.stem + ".tmp.pdf")
            merged.save(str(tmp), garbage=3, deflate=True)
            merged.close()
            import os
            os.replace(tmp, out)
        finally:
            try:
                merged.close()
            except Exception:
                pass
        return {"ok": True, "output": str(out.resolve()), "bytes": out.stat().st_size, "pages": len(page_info),
                "page_info": page_info, "engine": "ezdxf → PyMuPDF", "paper": paper,
                "orientation": orientation, "layouts": mode}
    finally:
        shutil.rmtree(td, ignore_errors=True)


def _unique_pdf(out_dir: Path, stem: str, reserved: set[str]) -> Path:
    name = safe_name(stem + "-出图.pdf").replace(".pdf.pdf", ".pdf")
    if not name.lower().endswith(".pdf"):
        name += ".pdf"
    p = out_dir / name
    n = 2
    while p.exists() or str(p).lower() in reserved:
        p = out_dir / f"{Path(name).stem}-{n}.pdf"
        n += 1
    reserved.add(str(p).lower())
    return p


def run_batch(store: DocumentStore, payload: dict) -> dict:
    payload = payload if isinstance(payload, dict) else {}
    raw_inputs = payload.get("inputs") or []
    if not isinstance(raw_inputs, list):
        raise DocumentError("inputs 应为 DXF / DWG 路径数组")
    inputs = [Path(str(x).strip().strip('"')).expanduser() for x in raw_inputs if str(x or "").strip()]
    if not inputs:
        raise DocumentError("请至少添加一个 DXF 或 DWG 文件")
    if len(inputs) > 100:
        raise DocumentError("单次 CAD 批量出图最多 100 个文件")
    opt = payload.get("options") if isinstance(payload.get("options"), dict) else {}
    labels = payload.get("labels") if isinstance(payload.get("labels"), dict) else {}
    if str(opt.get("paper") or "A3").upper() not in PAPERS_MM:
        raise DocumentError("不支持的纸张规格")
    job_id = f"cadplot-{datetime.now():%Y%m%d-%H%M%S}-{uuid4().hex[:6]}"
    out_raw = str(payload.get("out_dir") or "").strip()
    out_dir = Path(out_raw).expanduser().resolve() if out_raw else store.exports_dir / "cad-batch" / job_id
    if out_dir.exists() and not out_dir.is_dir():
        raise DocumentError("输出目录指向了一个文件")
    out_dir.mkdir(parents=True, exist_ok=True)
    reserved: set[str] = set()
    started = time.monotonic()
    results: list[dict] = []
    for raw in inputs:
        src = raw.resolve()
        input_name = str(labels.get(str(raw)) or labels.get(str(src)) or src.name)
        item: dict[str, Any] = {"input": str(src), "input_name": input_name, "ok": False}
        try:
            if not src.is_file():
                raise DocumentError("文件不存在")
            if src.suffix.lower() not in (".dxf", ".dwg"):
                raise DocumentError("仅支持 DXF / DWG 图纸")
            out = _unique_pdf(out_dir, src.stem, reserved)
            t0 = time.monotonic()
            try:
                res = plot_file(src, out, opt)
            except Exception:
                out.unlink(missing_ok=True)
                raise
            item.update(res)
            item.update({"ok": True, "input": str(src), "output": str(out.resolve()), "seconds": round(time.monotonic() - t0, 3)})
        except Exception as exc:
            item.update({"ok": False, "error": str(exc)[:700]})
        results.append(item)
    ok_items = [r for r in results if r.get("ok")]
    merged_path = ""
    if bool(opt.get("merge", True)) and ok_items:
        merged_path = str((out_dir / f"CAD-批量出图-{datetime.now():%Y%m%d-%H%M%S}.pdf").resolve())
        m = fitz.open()
        try:
            for r in ok_items:
                with fitz.open(r["output"]) as part:
                    m.insert_pdf(part)
            m.save(merged_path, garbage=3, deflate=True)
        finally:
            m.close()
    report = {"ok": True, "job_id": job_id, "created_at": datetime.now().isoformat(timespec="seconds"), "output_dir": str(out_dir),
              "total": len(inputs), "succeeded": len(ok_items), "failed": len(results) - len(ok_items),
              "seconds": round(time.monotonic() - started, 2), "options": opt, "merged": merged_path, "results": results}
    jobs_dir = store.exports_dir / "cad-batch" / "jobs"
    jobs_dir.mkdir(parents=True, exist_ok=True)
    report_path = jobs_dir / f"{job_id}.json"
    report["report_path"] = str(report_path)
    atomic_json(report_path, report)
    return report


def list_jobs(store: DocumentStore, limit: int = 20) -> dict:
    jobs_dir = store.exports_dir / "cad-batch" / "jobs"
    items = []
    if jobs_dir.is_dir():
        for p in sorted(jobs_dir.glob("cadplot-*.json"), key=lambda x: x.stat().st_mtime, reverse=True)[:max(1, min(100, int(limit)))]:
            try:
                d = json.loads(p.read_text(encoding="utf-8"))
                items.append({k: d.get(k) for k in ("job_id", "created_at", "total", "succeeded", "failed", "seconds", "output_dir", "merged", "report_path")})
            except Exception:
                continue
    return {"ok": True, "jobs": items}


__all__ = ["PAPERS_MM", "options", "plot_file", "run_batch", "list_jobs"]
