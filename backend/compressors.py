"""无损多引擎 PDF 优化器。

参考公开文档与实现思路：
  * PyMuPDF: garbage collection / object streams / clean / deflate
  * pikepdf (embedded qpdf 12): --object-streams=generate, --recompress-flate, level 9
  * Zopfli: 对已做无损 Flate 编码的流再做一次更慢、通常更小的 DEFLATE 重编码

工业界工具（pdfsizeopt / minimalpdfcompress / Stirling-PDF）之所以能“极限”
压缩，关键是分类型、分引擎多次尝试并取最小，同时把降采样、JPEG 重编码、
JBIG2 符号编码等有损变换与无损变换严格分开。本模块只实现后者：
不降采样、不转色、不改文字、不删字形、不改图像像素。

每个候选结果必须对原稿逐页通过“渲染像素 + 文字层 + 图像解码像素 +
页码/旋转/书签/元数据/链接”一致性检查；最终候选再用第二 DPI 复核。
任何检查失败或体积没有严格变小的候选都会被丢弃，原工作副本保持不动。
"""
from __future__ import annotations

from hashlib import sha256
from pathlib import Path
import importlib.metadata
import os
import re
import shutil
import subprocess
import tempfile
import time
from typing import Any
import zlib
from difflib import SequenceMatcher

import pymupdf as fitz

from . import tooldiscovery

try:
    import pikepdf
    from pikepdf import settings as _qpdf_settings
except Exception:  # pragma: no cover - optional degradation is tested by mocking availability
    pikepdf = None  # type: ignore[assignment]
    _qpdf_settings = None

try:
    import zopfli.zlib as _zopfli_zlib
except Exception:  # pragma: no cover
    _zopfli_zlib = None


class CompressionError(ValueError):
    pass


MODES: dict[str, dict[str, Any]] = {
    "fast": {
        "id": "fast", "label": "快速无损", "lossless": True,
        "description": "PyMuPDF 清理冗余对象、合并/重写内容流、字体与无损图像 Flate 重压缩；速度优先。",
        "engines": ["pymupdf"],
    },
    "balanced": {
        "id": "balanced", "label": "无损深度", "lossless": True,
        "description": "PyMuPDF 与内嵌 libqpdf 12 交叉组合（qpdf Flate 等级 9、对象流、线性/冗余对象清理），每个候选逐一验真后取最小。",
        "engines": ["pymupdf", "libqpdf"],
    },
    "extreme": {
        "id": "extreme", "label": "无损极限", "lossless": True,
        "description": "在深度多引擎最优候选上，再用 Zopfli 对 Flate 流慢速重编码（受时间/体积预算约束），最终以双 DPI 像素、文字和图像复核；不改变清晰度。",
        "engines": ["pymupdf", "libqpdf", "zopfli"],
    },
}

# 6.0：面向用户的“压缩方案”。lossless 复用上面的无损多引擎；
# 其余方案走 Ghostscript pdfwrite，明确属于有损/重编码路径。
PROFILES: dict[str, dict[str, Any]] = {
    "lossless": {
        "id": "lossless", "label": "纯结构无损", "lossless": True, "mode": "extreme",
        "description": "PyMuPDF + libqpdf + Zopfli 多引擎取最小，双 DPI 像素/文字校验；不降采样、不改图像像素。",
    },
    "clarity": {
        "id": "clarity", "label": "保清晰度", "lossless": False, "dpi": 200, "jpegq": 90,
        "description": "保留 200 DPI 彩色/灰度图像与 90% JPEG 质量，适合需要打印或归档的扫描件。",
    },
    "balanced": {
        "id": "balanced", "label": "均衡", "lossless": False, "dpi": 150, "jpegq": 84,
        "description": "150 DPI 与 84% JPEG 质量，在屏幕阅读、邮件发送与体积之间取得均衡。",
    },
    "high": {
        "id": "high", "label": "高压缩", "lossless": False, "dpi": 120, "jpegq": 75,
        "description": "120 DPI 与 75% JPEG 质量，适合以在线阅读、检索为主的扫描文档。",
    },
    "extreme": {
        "id": "extreme", "label": "极限", "lossless": False, "dpi": 96, "jpegq": 64,
        "description": "96 DPI 与 64% JPEG 质量，体积优先；小字与细线可能出现模糊，重要文档应先试用。",
    },
    "target": {
        "id": "target", "label": "按目标百分比", "lossless": False, "dynamic": True,
        "description": "从高质量到低质量逐档尝试，尽量压到指定百分比以内；达不到时返回最接近且通过校验的结果并如实标记。",
    },
}


def _version(dist: str, fallback: str = "") -> str:
    try:
        return importlib.metadata.version(dist)
    except Exception:
        return fallback


_PDFCPU_CACHE: dict[str, str] = {}
_NO_WINDOW = {"creationflags": getattr(subprocess, "CREATE_NO_WINDOW", 0)} if os.name == "nt" else {}


def _pdfcpu_path() -> Path | None:
    candidates: list[Path] = []
    override = os.environ.get("MOHPDF_PDFCPU", "").strip()
    if override:
        candidates.append(Path(override))
    candidates.append(Path(__file__).resolve().parents[1] / "vendor" / "pdfcpu" / "pdfcpu.exe")
    for p in candidates:
        if p.is_file():
            return p
    return None


def _pdfcpu_version(path: Path) -> str:
    key = str(path)
    if key not in _PDFCPU_CACHE:
        try:
            proc = subprocess.run([str(path), "version"], capture_output=True, timeout=5, **_NO_WINDOW)
            text = (proc.stdout + proc.stderr).decode("utf-8", "replace")
            m = re.search(r"version:\s*([0-9][^\s]*)", text)
            _PDFCPU_CACHE[key] = m.group(1) if m else "available"
        except Exception:
            _PDFCPU_CACHE[key] = ""
    return _PDFCPU_CACHE[key]


def engine_status() -> dict[str, Any]:
    """返回可用于 UI/CLI/诊断的引擎版本与模式表。"""
    versions = {"pymupdf": str(getattr(fitz, "__version__", "") or ""), "libqpdf": "", "pikepdf": "", "zopfli": "", "pdfcpu": ""}
    if pikepdf is not None:
        versions["pikepdf"] = str(getattr(pikepdf, "__version__", ""))
        versions["libqpdf"] = str(getattr(pikepdf, "__libqpdf_version__", "") or "")
    if _zopfli_zlib is not None:
        versions["zopfli"] = _version("zopfli", "available")
    pdfcpu_exe = _pdfcpu_path()
    if pdfcpu_exe is not None:
        versions["pdfcpu"] = _pdfcpu_version(pdfcpu_exe)
    gs = tooldiscovery.ghostscript()
    return {
        "ok": True, "modes": [MODES[k] for k in ("fast", "balanced", "extreme")],
        "profiles": [PROFILES[k] for k in ("lossless", "clarity", "balanced", "high", "extreme", "target")],
        "versions": versions,
        "available": {"pymupdf": bool(versions["pymupdf"]), "qpdf": bool(versions["libqpdf"]), "zopfli": bool(versions["zopfli"]), "pdfcpu": bool(versions["pdfcpu"])},
        "ghostscript": gs,
        "lossless_guarantee": "only structural rewrites and lossless Flate/DEFLATE recompression; verified by decoded pixels and text",
    }


def _norm_metadata(meta: dict[str, Any] | None) -> dict[str, str]:
    return {str(k): str(v if v is not None else "") for k, v in (meta or {}).items() if k != "format"}


def _fingerprint(path: Path, dpi: int = 96) -> dict[str, Any]:
    """对 PDF 建立可比较的内容指纹；任何解码问题直接让候选失效。"""
    doc = fitz.open(str(path))
    try:
        if doc.needs_pass:
            raise CompressionError("文档受密码保护，无法执行无损验真")
        pages: list[dict[str, Any]] = []
        decoded_images: dict[int, tuple[Any, ...]] = {}
        for page in doc:
            pix = page.get_pixmap(dpi=dpi, colorspace=fitz.csRGB, alpha=False)
            imgs: list[tuple[Any, ...]] = []
            for info in page.get_images(full=True):
                xref = info[0]
                if xref not in decoded_images:
                    try:
                        pm = fitz.Pixmap(doc, xref)
                        decoded_images[xref] = (pm.width, pm.height, pm.n, bool(pm.alpha), sha256(pm.samples).hexdigest())
                    except Exception as exc:
                        decoded_images[xref] = ("unreadable", str(exc))
                imgs.append(decoded_images[xref])
            try:
                annots = sum(1 for _ in (page.annots() or []))
            except Exception:
                annots = -1
            try:
                widgets = sum(1 for _ in (page.widgets() or []))
            except Exception:
                widgets = -1
            rect = page.rect
            pages.append({
                "width": round(float(rect.width), 4), "height": round(float(rect.height), 4), "rotation": int(page.rotation),
                "pixel_sha256": sha256(pix.samples).hexdigest(),
                "text_sha256": sha256(page.get_text("text", sort=True).encode("utf-8", "surrogatepass")).hexdigest(),
                "text_chars": len(page.get_text("text", sort=True)),
                "images": imgs, "links": len(page.get_links()), "annots": annots, "widgets": widgets,
            })
        try:
            embeds = sorted(doc.embfile_names())
        except Exception:
            embeds = []
        return {"page_count": doc.page_count, "pages": pages, "toc": doc.get_toc(simple=True),
                "metadata": _norm_metadata(doc.metadata), "attachments": embeds, "dpi": dpi}
    finally:
        doc.close()


def _compare_fingerprints(original: dict[str, Any], candidate: dict[str, Any]) -> tuple[bool, str]:
    if original["page_count"] != candidate["page_count"]:
        return False, f"页数变化：{original['page_count']} → {candidate['page_count']}"
    if original["toc"] != candidate["toc"]:
        return False, "书签/目录不一致"
    if original["metadata"] != candidate["metadata"]:
        return False, "文档元数据不一致"
    if original["attachments"] != candidate["attachments"]:
        return False, "附件列表不一致"
    for idx, (a, b) in enumerate(zip(original["pages"], candidate["pages"]), 1):
        if a["pixel_sha256"] != b["pixel_sha256"]:
            return False, f"第 {idx} 页渲染像素不一致（{original['dpi']} DPI）"
        if a["width"] != b["width"] or a["height"] != b["height"] or a["rotation"] != b["rotation"]:
            return False, f"第 {idx} 页尺寸/旋转变化"
        if a["text_sha256"] != b["text_sha256"]:
            return False, f"第 {idx} 页文字层不一致"
        if a["images"] != b["images"]:
            return False, f"第 {idx} 页嵌入图像解码像素/尺寸变化"
        if a["links"] != b["links"] or a["annots"] != b["annots"] or a["widgets"] != b["widgets"]:
            return False, f"第 {idx} 页链接/批注/表单数量变化"
    return True, "像素、文字、图像、版面与文档结构全部一致"


def _write_mupdf(src: Path, dst: Path) -> None:
    doc = fitz.open(str(src))
    try:
        if doc.needs_pass:
            raise CompressionError("加密文档不作为多引擎候选")
        for page in doc:
            page.clean_contents()
        doc.save(str(dst), garbage=4, deflate=True, deflate_images=True, deflate_fonts=True,
                 clean=True, use_objstms=1, compression_effort=100)
    finally:
        doc.close()


def _write_qpdf(src: Path, dst: Path) -> None:
    if pikepdf is None or _qpdf_settings is None:
        raise CompressionError("当前运行环境未加载 pikepdf/libqpdf")
    previous = _qpdf_settings.set_flate_compression_level(9)
    try:
        with pikepdf.open(str(src)) as pdf:
            pdf.remove_unreferenced_resources()
            pdf.save(str(dst), object_stream_mode=pikepdf.ObjectStreamMode.generate,
                     compress_streams=True, recompress_flate=True, preserve_pdfa=True)
    finally:
        _qpdf_settings.set_flate_compression_level(previous)  # type: ignore[arg-type]


def _write_zopfli(src: Path, dst: Path, budget_seconds: float, max_plain_bytes: int) -> dict[str, Any]:
    """对现有 Flate 流做无损 Zopfli 重编码，保留原 DecodeParms（含 PNG predictor）。"""
    if _zopfli_zlib is None:
        raise CompressionError("当前运行环境未加载 zopfli")
    if pikepdf is None:
        raise CompressionError("Zopfli 深度流优化需要 pikepdf 重写 PDF 对象")
    started = time.monotonic()
    inspected = 0
    rewritten = 0
    skipped_budget = 0
    skipped_size = 0
    gross_saved = 0
    with pikepdf.open(str(src)) as pdf:
        for obj in pdf.objects:
            if time.monotonic() - started >= budget_seconds:
                skipped_budget += 1
                continue
            try:
                if not isinstance(obj, pikepdf.Stream):
                    continue
                sd = obj.stream_dict
                kind = str(sd.get("/Type", ""))
                # qpdf rebuilds these containers itself; never hand-edit them.
                if kind in ("/ObjStm", "/XRef"):
                    continue
                filt = sd.get("/Filter")
                if not (isinstance(filt, pikepdf.Name) and str(filt) == "/FlateDecode"):
                    continue
                raw = bytes(obj.read_raw_bytes())
                inspected += 1
                try:
                    plain = zlib.decompress(raw)
                except zlib.error:
                    continue
                if len(plain) > max_plain_bytes:
                    skipped_size += 1
                    continue
                # More search iterations for small streams; large image streams
                # get a smaller but still effective budget to keep the UI usable.
                if len(plain) <= 16 * 1024:
                    iterations = 15
                elif len(plain) <= 128 * 1024:
                    iterations = 10
                elif len(plain) <= 512 * 1024:
                    iterations = 6
                else:
                    iterations = 3
                candidate = _zopfli_zlib.compress(plain, numiterations=iterations)
                zlib.decompress(candidate)  # sanity check: valid zlib/DEFLATE stream
                if len(candidate) >= len(raw):
                    continue
                obj.write(candidate, filter=pikepdf.Name.FlateDecode,
                          decode_parms=sd.get("/DecodeParms"), type_check=False)
                rewritten += 1
                gross_saved += len(raw) - len(candidate)
            except Exception:
                # A non-conforming/unusual stream is simply left byte-for-byte
                # as qpdf/PyMuPDF wrote it; other streams can still be improved.
                continue
        if rewritten == 0:
            raise CompressionError("当前候选没有可通过 Zopfli 进一步缩小的标准 Flate 流")
        pdf.save(str(dst), object_stream_mode=pikepdf.ObjectStreamMode.generate,
                 compress_streams=True, recompress_flate=False, preserve_pdfa=True)
    return {"rewritten_streams": rewritten, "inspected_streams": inspected, "skipped_budget": skipped_budget,
            "skipped_size": skipped_size, "gross_saved_bytes": gross_saved,
            "seconds": round(time.monotonic() - started, 3)}


def _write_pdfcpu(src: Path, dst: Path) -> dict[str, Any]:
    exe = _pdfcpu_path()
    if exe is None:
        raise CompressionError("未发现随包/配置的 pdfcpu.exe")
    proc = subprocess.run([str(exe), "optimize", "-c", "disable", "-o", "-q", str(src), str(dst)],
                          capture_output=True, timeout=120, **_NO_WINDOW)
    if proc.returncode != 0 or not dst.is_file() or dst.stat().st_size == 0:
        detail = (proc.stderr + proc.stdout).decode("utf-8", "replace").strip().splitlines()
        raise CompressionError("pdfcpu optimize 未产出有效结果：" + (detail[-1][:180] if detail else f"exit {proc.returncode}"))
    return {"writer": "pdfcpu", "version": _pdfcpu_version(exe), "operation": "optimize (redundant resources removed losslessly)"}


def _lossy_fingerprint(path: Path) -> dict[str, Any]:
    """有损压缩的语义校验指纹：页数与几何、规范化文字、链接与批注。"""
    doc = fitz.open(str(path))
    try:
        if doc.needs_pass:
            raise CompressionError("文档受密码保护，无法执行压缩校验")
        pages: list[dict[str, Any]] = []
        for page in doc:
            text = re.sub(r"\s+", " ", page.get_text("text", sort=True)).strip()
            try:
                annots = sum(1 for _ in (page.annots() or []))
            except Exception:
                annots = -1
            try:
                widgets = sum(1 for _ in (page.widgets() or []))
            except Exception:
                widgets = -1
            pages.append({"width": round(float(page.rect.width), 2), "height": round(float(page.rect.height), 2),
                          "rotation": int(page.rotation), "text": text, "links": len(page.get_links()),
                          "annots": annots, "widgets": widgets})
        return {"page_count": doc.page_count, "pages": pages, "title": str((doc.metadata or {}).get("title") or "")}
    finally:
        doc.close()


def _compare_lossy(original: dict[str, Any], candidate: dict[str, Any]) -> tuple[bool, float, str]:
    if original["page_count"] != candidate["page_count"]:
        return False, 0.0, f"页数变化：{original['page_count']} → {candidate['page_count']}"
    total = 0.0
    for idx, (a, b) in enumerate(zip(original["pages"], candidate["pages"]), 1):
        if abs(a["width"] - b["width"]) > 1.5 or abs(a["height"] - b["height"]) > 1.5 or a["rotation"] != b["rotation"]:
            return False, 0.0, f"第 {idx} 页尺寸或旋转变化"
        if a["links"] and b["links"] < a["links"]:
            return False, 0.0, f"第 {idx} 页超链接数量减少"
        if a["annots"] > b["annots"] or a["widgets"] > b["widgets"]:
            return False, 0.0, f"第 {idx} 页批注或表单数量减少"
        if a["text"] or b["text"]:
            if a["text"] == b["text"]:
                ratio = 1.0
            elif not a["text"] or not b["text"]:
                ratio = 0.0
            else:
                ratio = SequenceMatcher(None, a["text"], b["text"], autojunk=False).ratio()
            total += ratio
            if ratio < 0.97:
                return False, total / max(1, idx), f"第 {idx} 页可提取文字变化超过 3%"
        else:
            total += 1.0
    avg = total / max(1, original["page_count"])
    return True, round(avg, 4), "页数、尺寸、旋转、超链接、批注/表单数量与可提取文字相似度全部通过"


def _run_ghostscript(src: Path, dst: Path, dpi: int, jpegq: int, timeout: int = 240) -> dict[str, Any]:
    tool = tooldiscovery.ghostscript()
    if not tool.get("available"):
        raise CompressionError("未检测到 Ghostscript（gswin64c / gs）；请随包放置于 app/vendor/tools/gs，或设置 MOHPDF_GS")
    exe = tool["path"]
    dpi = int(max(48, min(400, dpi)))
    jpegq = int(max(40, min(95, jpegq)))
    args = [
        exe, "-dBATCH", "-dNOPAUSE", "-dQUIET", "-dSAFER", "-sDEVICE=pdfwrite", "-dCompatibilityLevel=1.7",
        "-dPDFSETTINGS=/ebook", "-dDetectDuplicateImages=true", "-dCompressFonts=true",
        "-dDownsampleColorImages=true", "-dColorImageDownsampleType=/Bicubic",
        f"-dColorImageResolution={dpi}", "-dColorImageDownsampleThreshold=1.1",
        "-dDownsampleGrayImages=true", "-dGrayImageDownsampleType=/Bicubic",
        f"-dGrayImageResolution={dpi}", "-dGrayImageDownsampleThreshold=1.1",
        "-dDownsampleMonoImages=true", "-dMonoImageDownsampleType=/Bicubic",
        f"-dMonoImageResolution={max(300, dpi * 2)}", "-dMonoImageDownsampleThreshold=1.1",
        "-dAutoFilterColorImages=false", "-dColorImageFilter=/DCTEncode",
        "-dAutoFilterGrayImages=false", "-dGrayImageFilter=/DCTEncode", f"-dJPEGQ={jpegq}",
        f"-sOutputFile={dst}", str(src),
    ]
    try:
        proc = subprocess.run(args, capture_output=True, timeout=timeout, **_NO_WINDOW)
    except subprocess.TimeoutExpired as exc:
        dst.unlink(missing_ok=True)
        raise CompressionError(f"Ghostscript 压缩超时（{timeout} 秒）") from exc
    if proc.returncode != 0 or not dst.is_file() or dst.stat().st_size == 0:
        dst.unlink(missing_ok=True)
        detail = (proc.stderr or proc.stdout or b"").decode("utf-8", "replace").strip().splitlines()
        raise CompressionError("Ghostscript 压缩失败：" + (detail[-1][:240] if detail else f"exit {proc.returncode}"))
    return {"writer": "ghostscript-pdfwrite", "version": tool.get("version") or "", "dpi": dpi, "jpeg_quality": jpegq}


def _lossy_result(before: int, after: int, profile: str, target_bytes: int | None, best: dict[str, Any], pipeline: list[dict[str, Any]]) -> dict[str, Any]:
    applied = after < before and bool(best.get("ok"))
    saved = before - after if applied else 0
    pct = round(saved / before * 100, 2) if before and applied else 0.0
    reached = target_bytes is None or (applied and after <= target_bytes)
    result: dict[str, Any] = {
        "mode": "profile:" + profile, "profile": profile, "profile_info": PROFILES[profile], "modes": PROFILES[profile],
        "before_bytes": before, "after_bytes": after if applied else before, "saved_bytes": saved,
        "saved_percent": pct, "ratio": round((after if applied else before) / before, 4) if before else 1.0,
        "applied": applied, "lossless": False, "verified": bool(best.get("ok")),
        "winner": best.get("name", "ghostscript-pdfwrite") if applied else "",
        "engine_versions": {"ghostscript": (pipeline[0].get("detail", {}).get("version") if pipeline else "")},
        "pipeline": pipeline, "verification": best.get("verification", {}),
    }
    if target_bytes is not None:
        result["target_percent"] = round(target_bytes / before * 100, 2) if before else 0.0
        result["target_bytes"] = target_bytes
        result["target_reached"] = bool(reached)
    if not applied:
        result["message"] = best.get("reason") or "没有找到既严格变小又通过语义校验的有损压缩候选，已保留原文件"
    elif target_bytes is not None and not reached:
        result["message"] = f"未达到目标 {result['target_percent']:.1f}%，已采用当前最小的 {pct:.2f}% 结果（同页数、文字相似度 {best.get('similarity', 0):.2%}）"
    else:
        result["message"] = f"已按「{PROFILES[profile]['label']}」压缩 {pct:.2f}%，页数/文字/链接与批注校验通过"
    return result


def _optimize_lossy(src: Path, dst: Path, profile: str, target_percent: float | None = None) -> dict[str, Any]:
    if profile not in PROFILES or PROFILES[profile].get("lossless"):
        raise CompressionError("未知的有损压缩方案：" + str(profile))
    started = time.monotonic()
    before = src.stat().st_size
    target_bytes: int | None = None
    if profile == "target":
        try:
            target_percent = float(target_percent)
        except (TypeError, ValueError) as exc:
            raise CompressionError("目标百分比必须是 1–95 的数字") from exc
        if not (1 <= target_percent <= 95):
            raise CompressionError("目标百分比应在 1–95 之间")
        target_bytes = max(1024, int(before * target_percent / 100.0))
        schedule = [(300, 90), (240, 88), (200, 86), (180, 84), (150, 84), (150, 78), (128, 76), (120, 74),
                    (110, 72), (100, 70), (96, 66), (88, 64), (80, 62), (72, 58), (64, 54), (56, 50), (48, 46)]
    else:
        info = PROFILES[profile]
        schedule = [(int(info["dpi"]), int(info["jpegq"]))]
    scratch = Path(tempfile.mkdtemp(prefix=".mohpdf-gs-", dir=str(dst.parent)))
    pipeline: list[dict[str, Any]] = []
    best: dict[str, Any] = {"ok": False, "reason": "未生成候选"}
    try:
        original = _lossy_fingerprint(src)
        for idx, (dpi, jpegq) in enumerate(schedule):
            cand = scratch / f"candidate-{idx:02d}-{dpi}dpi-q{jpegq}.pdf"
            t0 = time.monotonic()
            try:
                detail = _run_ghostscript(src, cand, dpi, jpegq, timeout=240 if idx < 2 else 150)
                size = cand.stat().st_size
                fp = _lossy_fingerprint(cand)
                ok, similarity, why = _compare_lossy(original, fp)
                pipeline.append({"engine": f"ghostscript-pdfwrite-{dpi}dpi-q{jpegq}", "accepted": bool(ok), "bytes": size,
                                 "seconds": round(time.monotonic() - t0, 3), "verified": bool(ok), "reason": why,
                                 "detail": detail, "similarity": similarity})
                if ok and size < before:
                    stable = scratch / f"accepted-{idx:02d}.pdf"
                    shutil.copyfile(cand, stable)
                    candidate = {"name": f"ghostscript-{dpi}dpi-q{jpegq}", "path": stable, "bytes": size, "ok": True,
                                 "similarity": similarity, "reason": why, "detail": detail,
                                 "verification": {"pages": original["page_count"], "text_similarity": similarity,
                                                  "mode": "lossy-recompress", "dpi": dpi, "jpeg_quality": jpegq,
                                                  "note": "页数/尺寸/旋转、超链接与批注/表单数量、可提取文字相似度已校验；图像像素因降采样/JPEG 重编码而变化。"}}
                    if not best.get("ok") or size < best["bytes"]:
                        best = candidate
                    if target_bytes is not None and size <= target_bytes:
                        best = candidate
                        break
                cand.unlink(missing_ok=True)
            except CompressionError as exc:
                pipeline.append({"engine": f"ghostscript-pdfwrite-{dpi}dpi-q{jpegq}", "accepted": False,
                                 "bytes": cand.stat().st_size if cand.exists() else 0,
                                 "seconds": round(time.monotonic() - t0, 3), "verified": False, "reason": str(exc)[:240], "detail": {"dpi": dpi, "jpeg_quality": jpegq}})
                cand.unlink(missing_ok=True)
        if best.get("ok"):
            dst.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(best["path"], dst)
            after = dst.stat().st_size
        else:
            after = before
            if pipeline and not best.get("reason"):
                best = {"ok": False, "reason": "所有候选都因体积未变小或语义校验未通过而被丢弃"}
        result = _lossy_result(before, after, profile, target_bytes, best, pipeline)
        result["seconds"] = round(time.monotonic() - started, 3)
        return result
    finally:
        shutil.rmtree(scratch, ignore_errors=True)


def optimize_pdf(src: str | Path, dst: str | Path, mode: str = "extreme", *,
                 verify_dpi: int = 96, confirm_dpi: int = 144,
                 zopfli_budget_seconds: float = 24.0, zopfli_max_plain_bytes: int = 1_500_000,
                 profile: str | None = None, target_percent: float | None = None) -> dict[str, Any]:
    """多引擎无损优化，返回最佳且已验真的候选；调用方负责原子替换工作副本。

    输出文件只在找到严格更小且通过一致性检查的候选时写入 ``dst``。
    """
    src_path, dst_path = Path(src), Path(dst)
    if profile:
        if profile not in PROFILES:
            raise CompressionError("未知压缩方案：" + str(profile))
        if profile == "lossless":
            mode = str(PROFILES[profile].get("mode") or "extreme")
            profile = None
        else:
            dst_path.parent.mkdir(parents=True, exist_ok=True)
            return _optimize_lossy(src_path, dst_path, profile, target_percent=target_percent)
    if mode not in MODES:
        raise CompressionError("未知压缩模式：" + str(mode))
    src, dst = src_path, dst_path
    started = time.monotonic()
    before = src.stat().st_size
    scratch = Path(tempfile.mkdtemp(prefix=".mohpdf-opt-", dir=str(dst.parent)))
    pipeline: list[dict[str, Any]] = []
    accepted: list[dict[str, Any]] = []
    status = engine_status()

    try:
        if mode == "fast":
            cand = scratch / "mupdf-fast.pdf"
            pipeline_t0 = time.monotonic()
            try:
                _write_mupdf(src, cand)
                fp = _fingerprint(cand, verify_dpi)
                ok, why = _compare_fingerprints(_fingerprint(src, verify_dpi), fp)
                pipeline.append({"engine": "pymupdf", "accepted": ok, "bytes": cand.stat().st_size,
                                 "seconds": round(time.monotonic() - pipeline_t0, 3), "verified": ok, "reason": why})
                if ok:
                    accepted.append({"name": "pymupdf", "path": cand, "bytes": cand.stat().st_size, "details": {}})
            except Exception as exc:
                pipeline.append({"engine": "pymupdf", "accepted": False, "bytes": 0,
                                 "seconds": round(time.monotonic() - pipeline_t0, 3), "verified": False, "reason": str(exc)[:240]})
                cand.unlink(missing_ok=True)
        else:
            original_fp = _fingerprint(src, verify_dpi)

            def consider(label: str, source_for_candidate: Path, writer, suffix: str) -> Path | None:
                target = scratch / f"{len(pipeline) + 1:02d}-{suffix}.pdf"
                t0 = time.monotonic()
                try:
                    detail = writer(source_for_candidate, target) or {}
                    fp = _fingerprint(target, verify_dpi)
                    ok, why = _compare_fingerprints(original_fp, fp)
                    entry = {"engine": label, "accepted": bool(ok), "bytes": target.stat().st_size,
                             "seconds": round(time.monotonic() - t0, 3), "verified": bool(ok), "reason": why}
                    if detail:
                        entry["detail"] = detail
                    pipeline.append(entry)
                    if ok and target.stat().st_size < before:
                        # Keep a private copy because later candidates never
                        # overwrite it, but decouple from scratch cleanup.
                        stable = scratch / f"accepted-{len(accepted) + 1:02d}.pdf"
                        shutil.copyfile(target, stable)
                        accepted.append({"name": label, "path": stable, "bytes": stable.stat().st_size, "details": detail})
                    return target if ok else None
                except Exception as exc:
                    pipeline.append({"engine": label, "accepted": False, "bytes": target.stat().st_size if target.exists() else 0,
                                     "seconds": round(time.monotonic() - t0, 3), "verified": False, "reason": str(exc)[:240]})
                    target.unlink(missing_ok=True)
                    return None

            mu = consider("pymupdf-clean", src, lambda s, d: (_write_mupdf(s, d), {"writer": "pymupdf", "clean": True})[1], "mupdf")
            q1 = consider("qpdf-level9", src, lambda s, d: (_write_qpdf(s, d), {"writer": "pikepdf", "qpdf": status["versions"]["libqpdf"], "flate_level": 9})[1], "qpdf")
            if mu is not None:
                consider("pymupdf→qpdf-level9", mu, lambda s, d: (_write_qpdf(s, d), {"writer": "pikepdf", "qpdf": status["versions"]["libqpdf"], "flate_level": 9})[1], "mupdf-qpdf")
            if q1 is not None:
                mq = consider("qpdf→pymupdf-clean", q1, lambda s, d: (_write_mupdf(s, d), {"writer": "pymupdf", "clean": True})[1], "qpdf-mupdf")
                if mq is not None:
                    consider("qpdf→pymupdf→qpdf-level9", mq, lambda s, d: (_write_qpdf(s, d), {"writer": "pikepdf", "qpdf": status["versions"]["libqpdf"], "flate_level": 9})[1], "qpdf-mupdf-qpdf")
            if status["available"].get("pdfcpu"):
                # pdfcpu optimize removes unreferenced page resources/fonts.
                # It is only accepted when the same strict renderer/text/image
                # verification passes AND it is smaller than the baseline.
                consider("pdfcpu-optimize", src, _write_pdfcpu, "pdfcpu")
                if mu is not None:
                    consider("pymupdf→pdfcpu", mu, _write_pdfcpu, "mupdf-pdfcpu")
                if accepted:
                    lead = min(accepted, key=lambda c: c["bytes"])
                    p_best = consider("best→pdfcpu", lead["path"], _write_pdfcpu, "best-pdfcpu")
                    if p_best is not None:
                        consider("best→pdfcpu→qpdf-level9", p_best,
                                 lambda s, d: (_write_qpdf(s, d), {"writer": "pikepdf", "qpdf": status["versions"]["libqpdf"], "flate_level": 9})[1],
                                 "best-pdfcpu-qpdf")

        if not accepted:
            return {"mode": mode, "modes": MODES[mode], "before_bytes": before, "after_bytes": before, "saved_bytes": 0,
                    "saved_percent": 0.0, "applied": False, "lossless": True, "verified": True,
                    "engine_versions": status["versions"], "pipeline": pipeline,
                    "verification": {"pages": 0, "primary_dpi": verify_dpi, "confirm_dpi": confirm_dpi if mode != "fast" else verify_dpi},
                    "seconds": round(time.monotonic() - started, 3),
                    "message": "没有候选同时满足更小体积与一致性校验，已保留当前工作副本"}

        best = min(accepted, key=lambda c: c["bytes"])
        pre_zopfli = best
        if mode == "extreme" and _zopfli_zlib is not None and pikepdf is not None:
            zout = scratch / "zopfli-final.pdf"
            t0 = time.monotonic()
            try:
                detail = _write_zopfli(best["path"], zout, zopfli_budget_seconds, zopfli_max_plain_bytes)
                fpz = _fingerprint(zout, verify_dpi)
                okz, whyz = _compare_fingerprints(_fingerprint(src, verify_dpi), fpz)
                pipeline.append({"engine": "zopfli-flate", "accepted": bool(okz), "bytes": zout.stat().st_size,
                                 "seconds": round(time.monotonic() - t0, 3), "verified": bool(okz), "reason": whyz, "detail": detail})
                if okz and zout.stat().st_size < best["bytes"]:
                    stable = scratch / "accepted-zopfli.pdf"
                    shutil.copyfile(zout, stable)
                    zcand = {"name": "zopfli-flate", "path": stable, "bytes": stable.stat().st_size, "details": detail}
                    accepted.append(zcand)
                    best = zcand
            except Exception as exc:
                pipeline.append({"engine": "zopfli-flate", "accepted": False, "bytes": zout.stat().st_size if zout.exists() else 0,
                                 "seconds": round(time.monotonic() - t0, 3), "verified": False, "reason": str(exc)[:240]})
                zout.unlink(missing_ok=True)

        # Second-DPI confirmation for deep modes; fall back to an earlier
        # accepted candidate if the deepest pass is not perfectly identical.
        confirmation = {"pages": 0, "primary_dpi": verify_dpi, "confirm_dpi": verify_dpi, "pixel_identical": False, "text_identical": False, "images_identical": False}
        if mode == "fast":
            confirmation.update({"pages": _fingerprint(best["path"], verify_dpi)["page_count"], "pixel_identical": True, "text_identical": True, "images_identical": True})
        else:
            orig_hi = _fingerprint(src, confirm_dpi)
            while accepted:
                chosen = min(accepted, key=lambda c: c["bytes"])
                try:
                    hi_ok, hi_why = _compare_fingerprints(orig_hi, _fingerprint(chosen["path"], confirm_dpi))
                except Exception as exc:
                    hi_ok, hi_why = False, str(exc)
                if hi_ok:
                    best = chosen
                    confirmation.update({"pages": orig_hi["page_count"], "confirm_dpi": confirm_dpi,
                                         "pixel_identical": True, "text_identical": True, "images_identical": True, "images_and_links_identical": True,
                                         "result": f"{verify_dpi}/{confirm_dpi} DPI 全部页面像素哈希一致；文字、图像、版面、链接/批注/表单、目录/元数据/附件一致"})
                    break
                pipeline.append({"engine": "confirm-second-dpi:" + chosen["name"], "accepted": False, "bytes": chosen["bytes"],
                                 "seconds": 0.0, "verified": False, "reason": hi_why[:240]})
                accepted.remove(chosen)
            else:
                return {"mode": mode, "modes": MODES[mode], "before_bytes": before, "after_bytes": before, "saved_bytes": 0,
                        "saved_percent": 0.0, "applied": False, "lossless": True, "verified": False,
                        "engine_versions": status["versions"], "pipeline": pipeline, "verification": confirmation,
                        "seconds": round(time.monotonic() - started, 3), "message": "双 DPI 复核未通过，未应用任何压缩候选"}

        if best["bytes"] >= before:
            return {"mode": mode, "modes": MODES[mode], "before_bytes": before, "after_bytes": before, "saved_bytes": 0,
                    "saved_percent": 0.0, "applied": False, "lossless": True, "verified": True,
                    "engine_versions": status["versions"], "pipeline": pipeline, "verification": confirmation,
                    "seconds": round(time.monotonic() - started, 3), "message": "没有候选严格小于当前文件，已保留当前工作副本"}
        dst.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(best["path"], dst)
        after = dst.stat().st_size
        return {
            "mode": mode, "modes": MODES[mode], "winner": best["name"], "before_bytes": before, "after_bytes": after,
            "saved_bytes": before - after, "saved_percent": round((before - after) / before * 100, 2),
            "ratio": round(after / before, 4), "applied": True, "lossless": True, "verified": True,
            "engine_versions": status["versions"], "pipeline": pipeline, "verification": confirmation,
            "zopfli": best["details"] if best["name"] == "zopfli-flate" else None,
            "seconds": round(time.monotonic() - started, 3),
        }
    finally:
        shutil.rmtree(scratch, ignore_errors=True)


__all__ = ["MODES", "PROFILES", "CompressionError", "engine_status", "optimize_pdf"]
