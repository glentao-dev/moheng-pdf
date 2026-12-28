"""墨衡 PDF 6.0 · 跨文件批处理中心。

把参考办公工具箱常见的「批量压缩 / 版本归档 / PDF-A / OCR」统一成单一
作业管线：一次提交多个 PDF、逐项隔离失败、生成机器可读报告，不改写输入。
"""
from __future__ import annotations

from datetime import datetime
from pathlib import Path
from typing import Any, Callable
from uuid import uuid4
import json
import time

from . import adapters, compressors, layout, tooldiscovery
from .core import DocumentError, atomic_json, DocumentStore, safe_name


ACTIONS: list[dict[str, Any]] = [
    {"id": "compress", "label": "压缩 PDF", "description": "六档压缩方案：无损 / 保清晰度 / 均衡 / 高压缩 / 极限 / 目标百分比。",
     "options": ["profile", "target_percent"], "needs_pdf": True},
    {"id": "pdf-version", "label": "PDF 版本归档", "description": "另存为 PDF 1.4–2.0，可选流压缩；用于归档与兼容性。",
     "options": ["version", "compress"], "needs_pdf": True},
    {"id": "pdfa", "label": "PDF/A-2b 归档", "description": "调用本机 Ghostscript 生成 PDF/A-2b 副本，供长期归档。",
     "options": [], "needs_pdf": True},
    {"id": "ocr", "label": "批量 OCR", "description": "Tesseract 优先、Windows OCR 回退，为每个 PDF 另存可搜索副本。",
     "options": ["engine", "lang", "pages", "dpi"], "needs_pdf": True},
]


def options() -> dict[str, Any]:
    return {"ok": True, "actions": ACTIONS,
            "profiles": [compressors.PROFILES[k] for k in ("lossless", "clarity", "balanced", "high", "extreme", "target")],
            "versions": ["1.4", "1.5", "1.6", "1.7", "2.0", "pdfa-2b"],
            "tools": tooldiscovery.status()["tools"]}


def _unique_path(out_dir: Path, stem: str, suffix: str, reserved: set[str]) -> Path:
    base = safe_name(stem + suffix, "document.pdf")
    if not base.lower().endswith(".pdf"):
        base += ".pdf"
    p = out_dir / base
    n = 2
    while p.exists() or str(p).lower() in reserved:
        p = out_dir / f"{Path(base).stem}-{n}.pdf"
        n += 1
    reserved.add(str(p).lower())
    return p


def _run_compress(src: Path, out: Path, opt: dict[str, Any]) -> dict[str, Any]:
    profile = str(opt.get("profile") or "lossless").strip().lower()
    if profile not in compressors.PROFILES:
        raise DocumentError("未知压缩方案：" + profile)
    target = opt.get("target_percent")
    res = compressors.optimize_pdf(src, out, profile=profile, target_percent=target)
    if not res.get("applied"):
        out.unlink(missing_ok=True)
    res["output"] = str(out.resolve()) if out.is_file() else ""
    res["bytes_before"] = src.stat().st_size
    res["bytes_after"] = res.get("after_bytes", src.stat().st_size)
    return res


def _run_version(src: Path, out: Path, opt: dict[str, Any]) -> dict[str, Any]:
    version = str(opt.get("version") or "1.7").lower()
    if version == "pdfa-2b":
        raise DocumentError("请选择「PDF/A-2b 归档」动作")
    res = layout.convert_file_version(src, out, version, bool(opt.get("compress", True)))
    res["bytes_before"] = src.stat().st_size
    res["bytes_after"] = out.stat().st_size
    return res


def _run_pdfa(src: Path, out: Path, opt: dict[str, Any]) -> dict[str, Any]:
    res = layout.convert_file_version(src, out, "pdfa-2b", False)
    res["bytes_before"] = src.stat().st_size
    res["bytes_after"] = out.stat().st_size
    return res


def _run_ocr(src: Path, out: Path, opt: dict[str, Any]) -> dict[str, Any]:
    res = adapters.ocr_pdf_file(src, out, pages=(str(opt.get("pages") or "").strip() or None),
                                dpi=int(opt.get("dpi") or 220), engine=str(opt.get("engine") or "auto"),
                                lang=(str(opt.get("lang") or "").strip() or None))
    res["bytes_before"] = src.stat().st_size
    res["bytes_after"] = out.stat().st_size
    return res


_HANDLERS: dict[str, Callable[[Path, Path, dict[str, Any]], dict[str, Any]]] = {
    "compress": _run_compress, "pdf-version": _run_version, "pdfa": _run_pdfa, "ocr": _run_ocr,
}


def run_batch(store: DocumentStore, payload: dict[str, Any]) -> dict[str, Any]:
    """同步执行一批 PDF 处理。单项失败被记录，不阻断其他文件。"""
    if not isinstance(payload, dict):
        raise DocumentError("批处理参数应为对象")
    action = str(payload.get("action") or "compress").strip().lower()
    if action not in _HANDLERS:
        raise DocumentError("未知批处理动作：" + action)
    raw_inputs = payload.get("inputs") or []
    if not isinstance(raw_inputs, list):
        raise DocumentError("inputs 应为 PDF 路径数组")
    inputs = [Path(str(x).strip().strip('"')).expanduser() for x in raw_inputs if str(x or "").strip()]
    if not inputs:
        raise DocumentError("请至少添加一个 PDF 文件")
    if len(inputs) > 200:
        raise DocumentError("单次批处理最多 200 个文件")
    opt = payload.get("options") if isinstance(payload.get("options"), dict) else {}
    if action == "compress":
        profile = str(opt.get("profile") or "lossless").strip().lower()
        if profile not in compressors.PROFILES:
            raise DocumentError("未知压缩方案：" + profile)
        if profile == "target":
            try:
                pct = float(opt.get("target_percent"))
            except (TypeError, ValueError) as exc:
                raise DocumentError("目标百分比应为 1–95 的数字") from exc
            if not (1 <= pct <= 95):
                raise DocumentError("目标百分比应在 1–95 之间")
    if action == "pdf-version" and str(opt.get("version") or "1.7").lower() not in ("1.4", "1.5", "1.6", "1.7", "2.0"):
        raise DocumentError("PDF 版本仅支持 1.4 / 1.5 / 1.6 / 1.7 / 2.0")
    out_raw = str(payload.get("out_dir") or "").strip()
    stamp = datetime.now().strftime("%Y%m%d-%H%M%S")
    job_id = f"batch-{stamp}-{uuid4().hex[:6]}"
    out_dir = Path(out_raw).expanduser().resolve() if out_raw else (store.exports_dir / "batch" / job_id)
    if out_dir.exists() and not out_dir.is_dir():
        raise DocumentError("输出目录指向了一个文件")
    out_dir.mkdir(parents=True, exist_ok=True)
    handler = _HANDLERS[action]
    suffixes = {"compress": "-" + (str(opt.get("profile") or "lossless")), "pdf-version": "-PDF" + str(opt.get("version") or "1.7"),
                "pdfa": "-PDFA-2b", "ocr": "-OCR"}
    reserved: set[str] = set()
    started = time.monotonic()
    results: list[dict[str, Any]] = []
    for raw in inputs:
        src = raw.resolve()
        item: dict[str, Any] = {"input": str(src), "ok": False}
        try:
            if not src.is_file():
                raise DocumentError("文件不存在")
            if src.suffix.lower() != ".pdf":
                raise DocumentError("批处理仅接受 .pdf 文件")
            out = _unique_path(out_dir, src.stem, suffixes[action], reserved)
            t0 = time.monotonic()
            try:
                res = handler(src, out, opt)
                if out.is_file() and out.stat().st_size >= 0:
                    res["output"] = str(out.resolve())
                res.update({"ok": True, "input": str(src), "output": str(out.resolve()) if out.is_file() else "",
                            "seconds": round(time.monotonic() - t0, 3)})
                item = res
            except Exception:
                out.unlink(missing_ok=True)
                raise
            item.setdefault("input_name", src.name)
        except Exception as exc:
            item.update({"ok": False, "error": str(exc)[:600], "input_name": src.name})
        results.append(item)
    ok_items = [r for r in results if r.get("ok")]
    failed = [r for r in results if not r.get("ok")]
    report = {
        "ok": True, "job_id": job_id, "action": action, "created_at": datetime.now().isoformat(timespec="seconds"),
        "output_dir": str(out_dir), "options": opt, "total": len(inputs), "succeeded": len(ok_items),
        "failed": len(failed), "applied": sum(1 for r in ok_items if r.get("applied", True)),
        "saved_bytes": sum(max(0, int(r.get("saved_bytes") or 0)) for r in ok_items),
        "seconds": round(time.monotonic() - started, 2), "results": results,
    }
    jobs_dir = store.exports_dir / "batch" / "jobs"
    jobs_dir.mkdir(parents=True, exist_ok=True)
    report_path = jobs_dir / f"{job_id}.json"
    report["report_path"] = str(report_path)
    atomic_json(report_path, report)
    # 控制历史目录体积：只保留最近 80 份作业记录。
    for old in sorted(jobs_dir.glob("batch-*.json"), key=lambda p: p.stat().st_mtime, reverse=True)[80:]:
        old.unlink(missing_ok=True)
    return report


def list_jobs(store: DocumentStore, limit: int = 20) -> dict[str, Any]:
    jobs_dir = store.exports_dir / "batch" / "jobs"
    items: list[dict[str, Any]] = []
    if jobs_dir.is_dir():
        for p in sorted(jobs_dir.glob("batch-*.json"), key=lambda x: x.stat().st_mtime, reverse=True)[:max(1, min(100, int(limit)))]:
            try:
                d = json.loads(p.read_text(encoding="utf-8"))
                items.append({k: d.get(k) for k in ("job_id", "action", "created_at", "total", "succeeded", "failed", "applied", "saved_bytes", "seconds", "output_dir", "report_path")})
            except Exception:
                continue
    return {"ok": True, "jobs": items}


__all__ = ["ACTIONS", "options", "run_batch", "list_jobs"]
