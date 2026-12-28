"""墨衡 PDF 6.3 · 照片/视频线稿矢量化 + 手机点击测量 → DXF。

本地 OpenCV Canny + 概率霍夫变换把照片/视频关键帧转成 CAD 线段；这是可核查的
描图/线稿辅助，不是生成式施工图出图或摄影测量级三维重建。手机标尺测量按用户
点击的角点与前两点已知距离换算毫米，生成可挤出的 A-FOOTPRINT 轮廓。
"""
from __future__ import annotations

from pathlib import Path
from typing import Any
from uuid import uuid4
import math
import shutil

import cv2
import numpy as np
import ezdxf

from .core import DocumentError


def _options(opt: dict | None) -> dict:
    o = opt if isinstance(opt, dict) else {}
    return {"max_dim": int(max(480, min(3000, o.get("max_dim", 1400) or 1400))),
            "canny1": float(o.get("canny1", 55) or 55), "canny2": float(o.get("canny2", 160) or 160),
            "threshold": int(max(10, min(400, o.get("threshold", 55) or 55))),
            "min_line_length": float(max(8, o.get("min_line_length", 45) or 45)),
            "max_line_gap": float(max(1, o.get("max_line_gap", 10) or 10)),
            "mm_per_px": float(max(0.0001, o.get("mm_per_px", 10) or 10)),
            "massing": bool(o.get("massing", True))}


def _read_cv(path: Path):
    data = np.fromfile(str(path), dtype=np.uint8)
    img = cv2.imdecode(data, cv2.IMREAD_COLOR)
    if img is None: raise DocumentError("图像读取失败：" + path.name)
    return img


def _prepare(img, opt):
    h, w = img.shape[:2]; scale = min(1.0, opt["max_dim"] / max(h, w)); nw, nh = max(1, int(round(w * scale))), max(1, int(round(h * scale)))
    if scale < 1.0: img = cv2.resize(img, (nw, nh), interpolation=cv2.INTER_AREA)
    return img, nw, nh, w, h, scale


def trace_pixels(img_bgr, opt):
    img, nw, nh, ow, oh, scale = _prepare(img_bgr, opt)
    gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
    gray = cv2.GaussianBlur(gray, (3, 3), 0)
    edges = cv2.Canny(gray, opt["canny1"], opt["canny2"], apertureSize=3, L2gradient=True)
    # 轻微膨胀，连接断开的轮廓。
    try: edges = cv2.dilate(edges, np.ones((2, 2), np.uint8), iterations=1)
    except Exception: pass
    raw = cv2.HoughLinesP(edges, 1, np.pi / 180, threshold=opt["threshold"], minLineLength=opt["min_line_length"], maxLineGap=opt["max_line_gap"])
    segs = []
    if raw is not None:
        for line in np.asarray(raw).reshape(-1, 4):
            x1, y1, x2, y2 = [float(v) for v in line]
            if math.hypot(x2 - x1, y2 - y1) < opt["min_line_length"] * 0.6: continue
            segs.append((x1, y1, x2, y2))
    # 端点量化去重（保留最长者优先）。
    segs.sort(key=lambda s: math.hypot(s[2]-s[0], s[3]-s[1]), reverse=True)
    seen = set(); kept = []
    for x1, y1, x2, y2 in segs:
        a = (int(round(x1 / 5.0)), int(round(y1 / 5.0))); b = (int(round(x2 / 5.0)), int(round(y2 / 5.0)))
        key = tuple(sorted((a, b)))
        if key in seen: continue
        seen.add(key); kept.append((x1, y1, x2, y2))
    return kept, {"width": nw, "height": nh, "original_width": ow, "original_height": oh, "scale": scale}


def _add_trace(doc, segs, info, opt, layer="AI-IMAGE-TRACE", x_offset=0.0, mm_per_px=None):
    m = doc.modelspace(); k = opt["mm_per_px"] if mm_per_px is None else mm_per_px; w = info["width"]; h = info["height"]
    if layer not in doc.layers: doc.layers.add(layer, color=4)
    n = 0
    for x1, y1, x2, y2 in segs:
        m.add_line((x_offset + x1 * k, (h - y1) * k), (x_offset + x2 * k, (h - y2) * k), dxfattribs={"layer": layer})
        n += 1
    return n, w * k, h * k


def vectorize_image_to_doc(image_path: str | Path, options: dict | None = None):
    path = Path(image_path); opt = _options(options); img = _read_cv(path); segs, info = trace_pixels(img, opt)
    doc = ezdxf.new("R2018", setup=True); doc.units = 4; doc.header["$INSUNITS"] = 4
    n, w, h = _add_trace(doc, segs, info, opt)
    if opt["massing"]:
        # 以检测线包围盒近似建筑基底，供 2D→3D 体量预览使用（不是精确轮廓识别）。
        m = doc.modelspace()
        if "A-FOOTPRINT" not in doc.layers: doc.layers.add("A-FOOTPRINT", color=30)
        if n:
            xs = [p[0] for p in (e.dxf.start for e in m if e.dxftype() == "LINE")] + [p[0] for p in (e.dxf.end for e in m if e.dxftype() == "LINE")]
            ys = [p[1] for p in (e.dxf.start for e in m if e.dxftype() == "LINE")] + [p[1] for p in (e.dxf.end for e in m if e.dxftype() == "LINE")]
            x0, x1, y0, y1 = min(xs), max(xs), min(ys), max(ys); pad = max(20.0, max(x1-x0, y1-y0) * 0.04)
        else:
            x0, y0, x1, y1, pad = 0.0, 0.0, w, h, 0.0
        m.add_lwpolyline([(x0-pad, y0-pad), (x1+pad, y0-pad), (x1+pad, y1+pad), (x0-pad, y1+pad)], close=True, dxfattribs={"layer": "A-FOOTPRINT"})
    return doc, {"engine": "OpenCV Canny + HoughLinesP", "lines": n, **info, "mm_per_px": opt["mm_per_px"], "width_mm": w, "height_mm": h, "massing": opt["massing"]}


def vectorize_video_to_doc(video_path: str | Path, keyframe_dir: str | Path, options: dict | None = None):
    path = Path(video_path); opt = _options(options); cap = cv2.VideoCapture(str(path))
    if not cap.isOpened(): raise DocumentError("视频打开失败：" + path.name)
    total = int(cap.get(cv2.CAP_PROP_FRAME_COUNT) or 0); fps = float(cap.get(cv2.CAP_PROP_FPS) or 0)
    if total <= 0:
        # 部分编码器帧数不可靠：顺序读取收集帧。
        frames = []
        while True:
            ok, fr = cap.read()
            if not ok: break
            frames.append(fr)
            if len(frames) >= 240: break
        total = len(frames)
    else: frames = None
    max_frames = int(max(1, min(12, opt.pop("max_frames", 6) or 6))) if hasattr(opt, "pop") else 6
    # _options 不含 max_frames，单独取值。
    raw_opt = options if isinstance(options, dict) else {}
    max_frames = int(max(1, min(12, raw_opt.get("max_frames", 6) or 6)))
    count = min(total, max_frames) if total > 0 else 0
    if count <= 0: cap.release(); raise DocumentError("视频没有可读取帧")
    indices = sorted(set(int(round(i * (total - 1) / max(1, count - 1))) for i in range(count))) if count > 1 else [0]
    doc = ezdxf.new("R2018", setup=True); doc.units = 4; doc.header["$INSUNITS"] = 4; msp = doc.modelspace()
    kd = Path(keyframe_dir); kd.mkdir(parents=True, exist_ok=True)
    frames_out = []; cursor_x = 0.0; max_h = 0.0; first_stats = None
    for idx, frame_no in enumerate(indices):
        if frames is not None: frame = frames[min(frame_no, len(frames) - 1)]
        else:
            cap.set(cv2.CAP_PROP_POS_FRAMES, frame_no); ok, frame = cap.read()
            if not ok: continue
        segs, info = trace_pixels(frame, opt); layer = f"AI-VID-{idx+1:02d}-TRACE"
        if layer not in doc.layers: doc.layers.add(layer, color=4)
        n, w, h = _add_trace(doc, segs, info, opt, layer=layer, x_offset=cursor_x)
        if "AI-VID-LABEL" not in doc.layers: doc.layers.add("AI-VID-LABEL", color=2)
        msp.add_text(f"FRAME {idx+1} · #{frame_no}", dxfattribs={"height": max(30.0, h * 0.035), "insert": (cursor_x, h + max(20.0, h * 0.04)), "layer": "AI-VID-LABEL"})
        img_name = f"frame-{idx+1:03d}.png"; kp = kd / img_name
        # 支持中文路径：imencode + tofile。
        ok_enc, buf = cv2.imencode(".png", frame)
        if ok_enc: buf.tofile(str(kp))
        frames_out.append({"index": idx + 1, "frame": frame_no, "layer": layer, "lines": n, "keyframe": str(kp.resolve())})
        if first_stats is None:
            first_stats = {"width": info["width"], "height": info["height"], "mm_per_px": opt["mm_per_px"], "width_mm": w, "height_mm": h, "lines": n}
            if opt["massing"]:
                if "A-FOOTPRINT" not in doc.layers: doc.layers.add("A-FOOTPRINT", color=30)
                msp.add_lwpolyline([(0, 0), (w, 0), (w, h), (0, h)], close=True, dxfattribs={"layer": "A-FOOTPRINT"})
        cursor_x += w + max(300.0, w * 0.1); max_h = max(max_h, h)
    cap.release()
    if not frames_out: raise DocumentError("视频关键帧提取失败")
    return doc, {"engine": "OpenCV VideoCapture + Canny + HoughLinesP", "frames": frames_out, "fps": fps, "total_frames": total,
                 "primary": first_stats, "mm_per_px": opt["mm_per_px"], "massing": opt["massing"], "width_mm": cursor_x, "height_mm": max_h}


def mobile_footprint_doc(points: list[list[float]], options: dict | None = None):
    """把手机/桌面点击的像素点按标尺换算为毫米并生成 A-FOOTPRINT。"""
    opt = options if isinstance(options, dict) else {}
    pts = [(float(p[0]), float(p[1])) for p in (points or []) if isinstance(p, (list, tuple)) and len(p) >= 2]
    if len(pts) < 2: raise DocumentError("至少需要点击 2 个点")
    known_mm = float(opt.get("known_distance_mm") or 0); known_px = float(opt.get("known_pixels") or 0)
    if known_mm <= 0 or known_px <= 1e-6:
        scale = float(opt.get("mm_per_px") or 0)
        if scale <= 0: raise DocumentError("请填写前两点的已知距离（mm）或 mm/px 比例")
    else:
        scale = known_mm / known_px
    h = float(opt.get("image_height") or max(p[1] for p in pts) + 1.0)
    world = [(x * scale, (h - y) * scale) for x, y in pts]
    doc = ezdxf.new("R2018", setup=True); doc.units = 4; doc.header["$INSUNITS"] = 4; msp = doc.modelspace()
    for name, color in (("A-FOOTPRINT", 30), ("A-ANNO-POINT", 2), ("A-ANNO-MEASURE", 3)):
        doc.layers.add(name, color=color)
    closed = len(world) >= 3
    msp.add_lwpolyline(world, close=closed, dxfattribs={"layer": "A-FOOTPRINT"})
    for i, (x, y) in enumerate(world):
        msp.add_circle((x, y), max(scale * 3.0, 12.0), dxfattribs={"layer": "A-ANNO-POINT"})
        if i > 0:
            prev = world[i - 1]
            msp.add_text(f"{math.hypot(x-prev[0], y-prev[1]):.0f}", dxfattribs={"height": 110, "insert": ((x+prev[0])/2, (y+prev[1])/2 + 80), "layer": "A-ANNO-MEASURE"})
    perimeter = sum(math.hypot(world[(i+1) % len(world)][0]-world[i][0], world[(i+1) % len(world)][1]-world[i][1]) for i in range(len(world) if closed else len(world)-1))
    area = abs(sum(world[i][0]*world[(i+1) % len(world)][1] - world[(i+1) % len(world)][0]*world[i][1] for i in range(len(world))) / 2.0) / 1e6 if closed else 0.0
    cx = sum(p[0] for p in world) / len(world); cy = sum(p[1] for p in world) / len(world)
    msp.add_text(f"现场测量  P={perimeter/1000:.2f}m  A={area:.2f}m²", dxfattribs={"height": max(100.0, perimeter*0.025), "insert": (cx, cy), "layer": "A-ANNO-MEASURE"})
    return doc, {"scale_mm_per_px": scale, "points": len(world), "closed": closed, "perimeter_m": round(perimeter / 1000.0, 4), "area_m2": round(area, 4),
                 "bbox": [round(min(p[0] for p in world), 2), round(min(p[1] for p in world), 2), round(max(p[0] for p in world), 2), round(max(p[1] for p in world), 2)]}


__all__ = ["vectorize_image_to_doc", "vectorize_video_to_doc", "mobile_footprint_doc"]
