"""墨衡 PDF 5.6 · 文件中心整合能力后端。

包含：偏好设置持久化、批量打印 / 发票打印 / 打印模板、全文索引（SQLite）、
动作向导、书签 / 注释 / 附件管理、本机文件夹浏览。
所有文档修改走 DocumentStore.mutate，不改动原稿与已保存版本。
"""
from __future__ import annotations

import csv
import io
import json
import os
import re
import shutil
import sqlite3
import subprocess
import sys
from datetime import datetime
from pathlib import Path
from uuid import uuid4

import pymupdf as fitz
from reportlab.pdfgen import canvas as rl_canvas
from reportlab.lib.pagesizes import A4, landscape as rl_landscape

from . import adapters
from .core import DocumentError, DocumentStore, safe_name

# ───────────────────────────── 偏好设置 ─────────────────────────────
DEFAULT_SETTINGS: dict = {
    # auto = 跟随操作系统 UI 语言；显式选择后写入 en-US / zh-CN / zh-TW / ja-JP。
    "language": "auto",
    "theme": "light",
    "accent": "#c8563b",
    "defaultZoom": "fit",
    "restoreSession": True,
    "confirmClose": True,
    "showDirtyDot": True,
    "autoSaveInterval": 0,
    "print": {
        "printer": "",
        "copies": 1,
        "duplex": "simplex",
        "paper": "auto",
        "orientation": "auto",
        "color_mode": "color",
        "content": "document",
        "scale_mode": "fit",
        "auto_rotate": True,
        "auto_center": True,
    },
    "index": {"autoIndexOnOpen": False},
    "customActions": [],
}

SUPPORTED_UI_LANGUAGES = ("zh-CN", "zh-TW", "en-US", "ja-JP")


def _normalize_ui_locale(raw: str | None) -> str:
    """把 Windows/BCP-47 语言标签归一到墨衡内置的四种界面语言。"""
    s = str(raw or "").strip().replace("_", "-").lower()
    if not s:
        return ""
    if s.startswith("zh"):
        return "zh-TW" if any(tag in s for tag in ("tw", "hk", "mo", "hant")) else "zh-CN"
    if s.startswith("ja"):
        return "ja-JP"
    if s.startswith("en"):
        return "en-US"
    return ""


def system_locale() -> str:
    """读取操作系统显示语言；环境变量 MOHPDF_SYSTEM_LOCALE 可用于测试/部署覆盖。"""
    override = os.environ.get("MOHPDF_SYSTEM_LOCALE", "").strip()
    if override:
        return override
    if os.name == "nt":
        try:
            import ctypes
            buf = ctypes.create_unicode_buffer(85)
            n = ctypes.windll.kernel32.GetUserDefaultLocaleName(buf, 85)
            if n and buf.value:
                return buf.value
        except Exception:
            pass
        try:
            # 常见 LANGID 回退（GetUserDefaultLocaleName 极旧系统不可用时）。
            import ctypes
            langid = ctypes.windll.kernel32.GetUserDefaultUILanguage() & 0x3FF
            return {0x04: "zh-CN", 0x11: "ja-JP", 0x09: "en-US"}.get(langid, "en-US")
        except Exception:
            pass
    for key in ("LANG", "LC_ALL", "LC_MESSAGES", "LANGUAGE"):
        val = os.environ.get(key, "").strip()
        if val:
            return val.split(".")[0].split(":")[0]
    try:
        import locale as _locale
        loc = _locale.getlocale()[0] or ""
        if loc:
            return loc.replace("_", "-")
    except Exception:
        pass
    return "en-US"


def resolve_ui_language(selection: str | None, sys_locale: str | None = None) -> str:
    sel = str(selection or "auto").strip()
    if sel in SUPPORTED_UI_LANGUAGES:
        return sel
    return _normalize_ui_locale(sys_locale or system_locale()) or "en-US"


def _deep_merge(base: dict, patch: dict) -> dict:
    out = dict(base)
    for k, v in (patch or {}).items():
        if isinstance(v, dict) and isinstance(out.get(k), dict):
            out[k] = _deep_merge(out[k], v)
        else:
            out[k] = v
    return out


def _settings_path(store: DocumentStore) -> Path:
    return store.root / "settings.json"


def load_settings(store: DocumentStore) -> dict:
    p = _settings_path(store)
    data: dict = {}
    if p.is_file():
        try:
            loaded = json.loads(p.read_text(encoding="utf-8"))
            if isinstance(loaded, dict):
                data = loaded
        except (OSError, ValueError):
            data = {}
    return _deep_merge(DEFAULT_SETTINGS, data)


def save_settings(store: DocumentStore, patch: dict) -> dict:
    if not isinstance(patch, dict):
        raise DocumentError("设置内容无效")
    merged = _deep_merge(load_settings(store), patch)
    lang = str(merged.get("language") or "auto")
    if lang not in ("auto",) + SUPPORTED_UI_LANGUAGES:
        merged["language"] = "auto"
    # 只保留已知键，避免脏数据无限膨胀
    clean = {k: merged.get(k) for k in DEFAULT_SETTINGS if k in merged}
    print_cfg = dict(DEFAULT_SETTINGS["print"])
    print_cfg.update(merged.get("print") or {})
    clean["print"] = print_cfg
    tmp = _settings_path(store).with_suffix(".tmp")
    tmp.write_text(json.dumps(clean, ensure_ascii=False, indent=2), encoding="utf-8")
    os.replace(tmp, _settings_path(store))
    return clean


# ───────────────────────────── 打印中心 ─────────────────────────────
PAPERS_MM = {"A3": (297, 420), "A4": (210, 297), "A5": (148, 210), "B5": (176, 250), "LETTER": (215.9, 279.4), "LEGAL": (215.9, 355.6)}
DUPLEX_LABELS = {"simplex": "单面打印", "long-edge": "双面打印 · 长边翻转", "short-edge": "双面打印 · 短边翻转"}
ORIENT_LABELS = {"auto": "自动 · 横向/纵向", "portrait": "纵向", "landscape": "横向"}
SCALE_LABELS = {"fit": "适合打印边距", "shrink": "缩小至可打印区域", "none": "无缩放", "custom": "自定义比例"}
CONTENT_LABELS = {"document": "文档和标注", "document-only": "仅文档"}


def _parse_page_list(spec, count: int) -> list[int]:
    raw = str(spec or "").strip().lower()
    if not raw or raw == "all":
        return list(range(count))
    out: list[int] = []
    for token in raw.split(","):
        token = token.strip()
        if not token:
            continue
        try:
            if "-" in token:
                a, b = token.split("-", 1)
                s, e = int(a), int(b)
                if s > e:
                    s, e = e, s
                out.extend(range(max(0, s - 1), min(count, e)))
            else:
                n = int(token)
                if 1 <= n <= count:
                    out.append(n - 1)
        except ValueError as exc:
            raise DocumentError("页码范围格式无效，例如 all、2 或 1-3,5") from exc
    cleaned = sorted(set(i for i in out if 0 <= i < count))
    if not cleaned:
        raise DocumentError("页码范围没有选中任何有效页面")
    return cleaned


def _build_print_snapshot(source: Path, pages_spec, copies: int, out: Path) -> dict:
    src = fitz.open(str(source))
    dst = fitz.open()
    try:
        if src.needs_pass:
            raise DocumentError("文档受密码保护，无法打印快照")
        chosen = _parse_page_list(pages_spec, src.page_count)
        copies = max(1, min(99, int(copies or 1)))
        for _ in range(copies):
            for i in chosen:
                dst.insert_pdf(src, from_page=i, to_page=i)
        dst.save(str(out), garbage=3, deflate=True)
        return {"pages": len(chosen), "copies": copies, "logical_pages": len(chosen) * copies, "bytes": out.stat().st_size}
    finally:
        src.close()
        dst.close()


def _resolve_print_source(store: DocumentStore, item: dict) -> tuple[Path, str, str]:
    if item.get("doc_id"):
        doc_id = str(item["doc_id"])
        meta = store.meta(doc_id)
        return store.working(doc_id), str(meta.get("title") or "文档"), doc_id
    path = Path(str(item.get("path") or "")).expanduser()
    if not path.is_file():
        raise DocumentError(f"找不到要打印的文件：{path.name or path}")
    return path, path.name, ""


def batch_print(store: DocumentStore, items: list[dict], options: dict | None = None) -> dict:
    if not isinstance(items, list) or not items:
        raise DocumentError("批量打印清单为空，请先添加文件")
    options = options or {}
    stamp = datetime.now().strftime("%Y%m%d-%H%M%S")
    job_id = uuid4().hex[:8]
    job_dir = store.exports_dir / "print-jobs" / f"batch-{stamp}-{job_id}"
    job_dir.mkdir(parents=True, exist_ok=True)
    printer = str(options.get("printer") or "").strip()
    dry_run = bool(options.get("dry_run", True))
    results: list[dict] = []
    combined = fitz.open()
    try:
        for idx, item in enumerate(items[:200]):
            try:
                source, title, doc_id = _resolve_print_source(store, item)
                copies = item.get("copies") or options.get("copies") or 1
                snap = job_dir / f"{idx + 1:02d}-{safe_name(Path(title).stem, 'doc')}.pdf"
                info = _build_print_snapshot(source, item.get("pages") or options.get("pages") or "all", int(copies), snap)
                one = fitz.open(str(snap))
                try:
                    combined.insert_pdf(one)
                finally:
                    one.close()
                results.append({"ok": True, "index": idx + 1, "title": title, "doc_id": doc_id, "snapshot": str(snap.resolve()), **info})
            except Exception as exc:  # 单个文件失败不阻断批量任务
                results.append({"ok": False, "index": idx + 1, "title": str(item.get("title") or item.get("path") or item.get("doc_id") or ""), "error": str(exc)})
        ok_items = [r for r in results if r.get("ok")]
        combined_path = job_dir / "batch-all.pdf"
        if ok_items and combined.page_count:
            combined.save(str(combined_path), garbage=3, deflate=True)
        else:
            combined_path = None
    finally:
        combined.close()
    dispatched = False
    message = ""
    if not dry_run and ok_items:
        if not printer:
            raise DocumentError("请先选择打印机，或勾选「仅生成打印快照」")
        for r in ok_items:
            if os.name == "nt":
                try:
                    os.startfile(r["snapshot"], "printto", f'"{printer}"')  # type: ignore[attr-defined]
                    r["dispatched"] = True
                except OSError as exc:
                    r["error"] = f"提交打印队列失败：{exc}"
            else:
                lp = shutil.which("lp")
                if not lp:
                    raise DocumentError("当前系统没有 lp 命令")
                proc = subprocess.run([lp, "-d", printer, r["snapshot"]], capture_output=True, timeout=30)
                r["dispatched"] = proc.returncode == 0
                if proc.returncode != 0:
                    r["error"] = (proc.stderr or proc.stdout).decode("utf-8", "replace")[:200]
        dispatched = True
        message = f"已向打印队列提交 {len([r for r in ok_items if r.get('dispatched')])} 个打印任务"
    else:
        message = f"已生成 {len(ok_items)} 个打印快照（共 {sum(r.get('logical_pages', 0) for r in ok_items)} 页），未提交打印队列"
    job = {"id": job_id, "created_at": datetime.now().isoformat(timespec="seconds"), "printer": printer or "（默认/仅快照）",
           "options": options, "dry_run": dry_run, "combined": str(combined_path.resolve()) if combined_path else "", "items": results}
    jobs_file = store.exports_dir / "print-jobs" / "jobs.json"
    try:
        history = json.loads(jobs_file.read_text(encoding="utf-8")) if jobs_file.is_file() else []
    except (OSError, ValueError):
        history = []
    history.append(job)
    jobs_file.write_text(json.dumps(history[-40:], ensure_ascii=False, indent=2), encoding="utf-8")
    return {"ok": True, "job_id": job_id, "message": message, "dispatched": dispatched, "items": results,
            "combined": job["combined"], "total_pages": sum(r.get("logical_pages", 0) for r in ok_items)}


def print_jobs(store: DocumentStore) -> dict:
    jobs_file = store.exports_dir / "print-jobs" / "jobs.json"
    try:
        history = json.loads(jobs_file.read_text(encoding="utf-8")) if jobs_file.is_file() else []
    except (OSError, ValueError):
        history = []
    return {"jobs": list(reversed(history[-30:]))}


# ───────────────────────────── 发票打印（信息抽取） ─────────────────────────────
_CN_AMOUNT = re.compile(r"[¥￥]\s*([0-9][0-9,]*(?:\.[0-9]{1,2})?)")
_FEN = {"零": 0, "壹": 1, "贰": 2, "叁": 3, "肆": 4, "伍": 5, "陆": 6, "柒": 7, "捌": 8, "玖": 9}
_UNIT = {"拾": 10, "佰": 100, "仟": 1000, "万": 10000, "亿": 100000000}


def _parse_cn_amount(text: str) -> float | None:
    """解析大写金额（如 陆万捌仟玖佰元整 → 68900）。"""
    t = (text or "").replace("圆", "元").replace("整", "").replace("正", "").replace(" ", "")
    if "元" not in t and "角" not in t and "分" not in t:
        return None
    t = t.replace("人民币", "")
    total = 0.0
    section = 0
    number = 0
    for ch in t:
        if ch in _FEN:
            number = _FEN[ch]
        elif ch in _UNIT:
            unit = _UNIT[ch]
            if unit >= 10000:
                section = (section + number) * unit
                total += section
                section = 0
            else:
                section += (number or 1) * unit
            number = 0
        elif ch == "元":
            total += section + number
            section = 0
            number = 0
        elif ch == "角":
            total += number * 0.1
            number = 0
        elif ch == "分":
            total += number * 0.01
            number = 0
        elif ch not in _FEN and ch not in _UNIT and ch not in "元角分":
            continue
    total += section + number
    return round(total, 2) if total > 0 else None


def _invoice_one(path: Path) -> dict:
    row = {"name": path.name, "path": str(path.resolve()), "number": "", "date": "", "seller": "", "buyer": "", "amount": None, "note": ""}
    try:
        doc = fitz.open(str(path))
    except Exception as exc:
        row["note"] = f"无法打开：{exc}"
        return row
    try:
        text = ""
        for i in range(min(doc.page_count, 3)):
            text += "\n" + doc[i].get_text("text")
    finally:
        doc.close()
    compact = re.sub(r"[ \t]+", " ", text)
    if not compact.strip():
        row["note"] = "没有文字层（扫描件可先 OCR）"
        return row
    m = re.search(r"(?:发票号码|票据号码|发\s*票\s*号\s*码)\s*[：:]?\s*([0-9]{8,24})", compact)
    if m:
        row["number"] = m.group(1)
    m = re.search(r"(?:开票日期|开\s*票\s*日\s*期)\s*[：:]?\s*(\d{4}\s*年\s*\d{1,2}\s*月\s*\d{1,2}\s*日|\d{4}[-/.]\d{1,2}[-/.]\d{1,2})", compact)
    if m:
        row["date"] = re.sub(r"\s+", "", m.group(1))
    m = re.search(r"(?:销售方|销方|收款方)(?:名称)?\s*[：:]?\s*([^\n]{2,48})", compact)
    if m:
        row["seller"] = m.group(1).strip()[:40]
    m = re.search(r"(?:购买方|购方|付款方)(?:名称)?\s*[：:]?\s*([^\n]{2,48})", compact)
    if m:
        row["buyer"] = m.group(1).strip()[:40]
    amount = None
    # 先找“价税合计/小写”的金额
    m = re.search(r"(?:价税合计|小\s*写|合计金额|金额合计)[^\n0-9¥￥]{0,24}(?:[（(]小写[）)])?\s*[¥￥]?\s*([0-9][0-9,]*(?:\.[0-9]{1,2})?)", compact)
    if m:
        try:
            amount = float(m.group(1).replace(",", ""))
        except ValueError:
            amount = None
    if amount is None:
        vals = []
        for mm in _CN_AMOUNT.finditer(compact):
            try:
                vals.append(float(mm.group(1).replace(",", "")))
            except ValueError:
                pass
        if vals:
            amount = max(vals)
    if amount is None:
        # 大写金额
        m = re.search(r"(?:价税合计|大写)[^\n]{0,20}([零壹贰叁肆伍陆柒捌玖拾佰仟万亿元角分整正圆圆\s]{4,60})", compact)
        if m:
            amount = _parse_cn_amount(m.group(1))
    if amount is None:
        m = re.search(r"(?:小写|价税合计)[^\n]{0,24}", compact)
        if m:
            pass
    row["amount"] = round(amount, 2) if amount is not None else None
    if not row["number"] and not row["date"] and amount is None:
        row["note"] = "未识别到发票字段（非发票版式或扫描件）"
    return row


def invoice_scan(store: DocumentStore, items: list[dict]) -> dict:
    if not isinstance(items, list) or not items:
        raise DocumentError("请先添加要打印的发票文件（PDF）")
    rows = []
    for item in items[:200]:
        raw = item.get("path") if isinstance(item, dict) else item
        if not raw:
            continue
        path = Path(str(raw)).expanduser()
        if not path.is_file():
            rows.append({"name": path.name, "path": str(path), "number": "", "date": "", "seller": "", "buyer": "", "amount": None, "note": "文件不存在"})
            continue
        rows.append(_invoice_one(path))
    total = round(sum(float(r["amount"]) for r in rows if r.get("amount") is not None), 2)
    return {"ok": True, "rows": rows, "total": total, "count": len(rows)}


def invoice_export(store: DocumentStore, rows: list[dict], target: str | None = None) -> dict:
    if not isinstance(rows, list):
        raise DocumentError("导出行数据无效")
    explicit = Path(str(target)).expanduser() if target else None
    out = explicit if explicit is not None else store.output_path(None, f"发票汇总-{datetime.now():%Y%m%d-%H%M%S}.csv", suffix=".csv")
    if out.exists() and out.is_dir():
        out = out / f"发票汇总-{datetime.now():%H%M%S}.csv"
    out.parent.mkdir(parents=True, exist_ok=True)
    buf = io.StringIO()
    writer = csv.writer(buf)
    writer.writerow(["序号", "文件名", "发票号码", "开票日期", "购买方", "销售方", "金额", "备注"])
    total = 0.0
    for i, r in enumerate(rows, 1):
        amount = r.get("amount")
        if isinstance(amount, (int, float)):
            total += float(amount)
        writer.writerow([i, r.get("name") or "", r.get("number") or "", r.get("date") or "", r.get("buyer") or "", r.get("seller") or "",
                         "" if amount is None else f"{float(amount):.2f}", r.get("note") or ""])
    writer.writerow(["", "合计", "", "", "", "", f"{total:.2f}", ""])
    out.write_bytes(b"\xef\xbb\xbf" + buf.getvalue().encode("utf-8"))
    return {"ok": True, "output": str(out.resolve()), "total": round(total, 2), "bytes": out.stat().st_size}


# ───────────────────────────── 打印模板 ─────────────────────────────
PRINT_TEMPLATES = [
    {"id": "letter", "label": "信纸", "hint": "横线信纸：头部留白 + 等距书写线"},
    {"id": "grid", "label": "方格", "hint": "等距方格稿纸"},
    {"id": "cornell", "label": "康奈尔", "hint": "提示栏 / 主笔记区 / 底部总结"},
    {"id": "lined", "label": "单行", "hint": "简洁单行横线"},
    {"id": "dots", "label": "点阵", "hint": "等距点阵，适合手账与草图"},
    {"id": "blank", "label": "空白", "hint": "带页边距的空白信纸"},
]


def generate_print_template(store: DocumentStore, template: str, size: str = "A4", orientation: str = "portrait", target: str | None = None) -> dict:
    tid = str(template or "lined").lower()
    known = {t["id"] for t in PRINT_TEMPLATES}
    if tid not in known:
        raise DocumentError(f"未知的打印模板：{template}")
    key = str(size or "A4").upper()
    w_mm, h_mm = PAPERS_MM.get(key, PAPERS_MM["A4"])
    pw, ph = w_mm * 72 / 25.4, h_mm * 72 / 25.4
    if str(orientation).lower() == "landscape":
        pw, ph = max(pw, ph), min(pw, ph)
    out = Path(str(target)).expanduser() if target else store.output_path(None, f"打印模板-{tid}-{key}.pdf", suffix=".pdf")
    out.parent.mkdir(parents=True, exist_ok=True)
    c = rl_canvas.Canvas(str(out), pagesize=(pw, ph))
    ink = (0.72, 0.72, 0.72)
    dark = (0.35, 0.35, 0.35)
    m = 56.0
    if tid in ("letter", "lined"):
        top = ph - m - (36 if tid == "letter" else 20)
        c.setStrokeColor(ink)
        c.setLineWidth(0.6)
        step = 30
        y = top
        while y >= m:
            c.line(m, y, pw - m, y)
            y -= step
        if tid == "letter":
            c.setStrokeColor(dark)
            c.setLineWidth(1)
            c.line(m, ph - m - 6, pw - m, ph - m - 6)
            c.setFont("Helvetica", 9)
            c.setFillColor(dark)
            c.drawString(m, ph - m + 8, "Date: ______________        No. ______________")
    elif tid == "grid":
        step = 20
        c.setStrokeColor(ink)
        c.setLineWidth(0.4)
        x = m
        while x <= pw - m + 0.1:
            c.line(x, m, x, ph - m)
            x += step
        y = m
        while y <= ph - m + 0.1:
            c.line(m, y, pw - m, y)
            y += step
    elif tid == "cornell":
        cue = 150.0
        summary = 130.0
        c.setStrokeColor(dark)
        c.setLineWidth(1.1)
        c.line(m + cue, m + summary, m + cue, ph - m)
        c.line(m, m + summary, pw - m, m + summary)
        c.setStrokeColor(ink)
        c.setLineWidth(0.4)
        y = ph - m - 24
        while y > m + summary:
            c.line(m + cue + 12, y, pw - m, y)
            c.line(m, y, m + cue - 6, y)
            y -= 24
        c.setFont("Helvetica", 9)
        c.setFillColor(dark)
        c.drawString(m, ph - m + 8, "CUE")
        c.drawString(m + cue + 12, ph - m + 8, "NOTES")
        c.drawString(m, m + summary + 8, "SUMMARY")
    elif tid == "dots":
        step = 20
        c.setFillColor(ink)
        y = m
        while y <= ph - m + 0.1:
            x = m
            while x <= pw - m + 0.1:
                c.circle(x, y, 0.9, stroke=0, fill=1)
                x += step
            y += step
    else:  # blank
        c.setStrokeColor(ink)
        c.setLineWidth(0.5)
        c.rect(m, m, pw - 2 * m, ph - 2 * m)
    c.showPage()
    c.save()
    return {"ok": True, "output": str(out.resolve()), "template": tid, "size": key, "bytes": out.stat().st_size}


# ───────────────────────────── 全文索引（SQLite） ─────────────────────────────
def _idx_db(store: DocumentStore) -> Path:
    return store.root / "fulltext-index.db"


def _idx_conn(store: DocumentStore) -> sqlite3.Connection:
    conn = sqlite3.connect(str(_idx_db(store)), timeout=15)
    conn.execute("CREATE TABLE IF NOT EXISTS pages (doc_id TEXT, title TEXT, path TEXT, page INTEGER, text TEXT, indexed_at TEXT)")
    conn.execute("CREATE INDEX IF NOT EXISTS idx_pages_doc ON pages(doc_id)")
    conn.execute("CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT)")
    return conn


def index_status(store: DocumentStore) -> dict:
    conn = _idx_conn(store)
    try:
        rows = conn.execute("SELECT doc_id, title, COUNT(*) AS pages, MAX(indexed_at) AS updated_at FROM pages GROUP BY doc_id, title ORDER BY updated_at DESC").fetchall()
        docs = [{"doc_id": r[0], "title": r[1], "pages": r[2], "updated_at": r[3]} for r in rows]
        total_pages = sum(d["pages"] for d in docs)
    finally:
        conn.close()
    return {"ok": True, "docs": docs, "doc_count": len(docs), "page_count": total_pages, "exists": _idx_db(store).is_file()}


def index_build(store: DocumentStore, doc_ids: list[str] | None = None) -> dict:
    with store.lock:
        conn = _idx_conn(store)
        now = datetime.now().isoformat(timespec="seconds")
        docs_done = 0
        pages_done = 0
        skipped: list[dict] = []
        try:
            if doc_ids:
                targets = [(did, None) for did in doc_ids]
            else:
                targets = [(d["id"], None) for d in store.list_docs()]
            for did, _ in targets:
                try:
                    meta = store.meta(did)
                    doc = store.open_pdf(store.working(did))
                except Exception as exc:
                    skipped.append({"doc_id": did, "error": str(exc)})
                    continue
                try:
                    conn.execute("DELETE FROM pages WHERE doc_id = ?", (did,))
                    for i, page in enumerate(doc):
                        text = page.get_text("text") or ""
                        conn.execute("INSERT INTO pages (doc_id, title, path, page, text, indexed_at) VALUES (?,?,?,?,?,?)",
                                     (did, str(meta.get("title") or ""), str(meta.get("original_path") or ""), i, text[:200000], now))
                        pages_done += 1
                    conn.execute("INSERT OR REPLACE INTO meta (key, value) VALUES ('updated_at', ?)", (now,))
                    conn.commit()
                    docs_done += 1
                finally:
                    doc.close()
        finally:
            conn.close()
    return {"ok": True, "docs": docs_done, "pages": pages_done, "skipped": skipped, "message": f"已为 {docs_done} 个文档、{pages_done} 页建立全文索引"}


def index_search(store: DocumentStore, query: str, doc_id: str | None = None, limit: int = 60) -> dict:
    q = str(query or "").strip()
    if not q:
        raise DocumentError("请输入要搜索的关键字")
    conn = _idx_conn(store)
    try:
        like = "%" + q.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_") + "%"
        sql = "SELECT doc_id, title, page, text, indexed_at FROM pages WHERE text LIKE ? ESCAPE '\\'"
        params: list = [like]
        if doc_id:
            sql += " AND doc_id = ?"
            params.append(doc_id)
        sql += " ORDER BY doc_id, page LIMIT ?"
        params.append(max(1, min(200, int(limit or 60))))
        rows = conn.execute(sql, params).fetchall()
    finally:
        conn.close()
    hits = []
    for did, title, page, text, _at in rows:
        idx = (text or "").lower().find(q.lower())
        if idx < 0:
            idx = 0
        start = max(0, idx - 30)
        snippet = " ".join((text[start:start + len(q) + 90] or "").split())
        hits.append({"doc_id": did, "title": title, "page": int(page), "snippet": snippet})
    return {"ok": True, "query": q, "hits": hits, "total": len(hits)}


def index_remove(store: DocumentStore, doc_id: str) -> dict:
    conn = _idx_conn(store)
    try:
        cur = conn.execute("DELETE FROM pages WHERE doc_id = ?", (doc_id,))
        conn.commit()
        return {"ok": True, "removed_pages": cur.rowcount}
    finally:
        conn.close()


# ───────────────────────────── 动作向导 ─────────────────────────────
ACTION_DEFS = [
    {"id": "prepare", "label": "准备分发", "hint": "另存一份经过清理与压缩的分发副本（保留原稿）"},
    {"id": "web", "label": "针对 Web 和移动设备优化", "hint": "逐页转为 JPEG 压缩的轻量 PDF，适合网页与移动端"},
    {"id": "scrub", "label": "发布敏感信息", "hint": "清除文档属性、批注与附件，生成脱敏副本"},
    {"id": "scan-optimize", "label": "优化扫描的文档", "hint": "对当前工作副本执行离线 OCR，生成可搜索文字层"},
    {"id": "archive", "label": "文件归档", "hint": "保存新版本并写入归档目录（带归档时间元数据）"},
    {"id": "accessible", "label": "设为可访问（PDF/UA-1 整理）", "hint": "设置文档语言与标题、补齐书签等可访问性基础整理（非权威 PDF/UA 认证）"},
]


def actions_catalog(store: DocumentStore) -> dict:
    settings = load_settings(store)
    return {"actions": ACTION_DEFS, "customActions": settings.get("customActions") or []}


def _action_output(store: DocumentStore, title: str, suffix: str) -> Path:
    folder = store.exports_dir / "actions"
    folder.mkdir(parents=True, exist_ok=True)
    stem = Path(title or "文档").stem
    return folder / f"{stem}-{suffix}.pdf"


def run_action(store: DocumentStore, action: str, doc_id: str, options: dict | None = None) -> dict:
    action = str(action or "").strip()
    if action.startswith("custom:"):
        cid = action.split(":", 1)[1]
        custom = next((c for c in (load_settings(store).get("customActions") or []) if c.get("id") == cid), None)
        if not custom:
            raise DocumentError("找不到该自定义动作")
        steps = [s for s in (custom.get("steps") or []) if s in {a["id"] for a in ACTION_DEFS}]
        if not steps:
            raise DocumentError("该自定义动作没有包含有效步骤")
        outputs = []
        for step in steps:
            outputs.append(run_action(store, step, doc_id, options))
        return {"ok": True, "message": f"自定义动作「{custom.get('name') or cid}」已执行 {len(outputs)} 步", "outputs": outputs}
    if action not in {a["id"] for a in ACTION_DEFS}:
        raise DocumentError(f"未知的动作：{action}")
    meta = store.meta(doc_id)
    title = str(meta.get("title") or "文档")
    working = store.working(doc_id)
    source = fitz.open(str(working))
    try:
        if source.needs_pass:
            raise DocumentError("文档受密码保护")
        if action == "prepare":
            out = _action_output(store, title, "分发版")
            source.save(str(out), garbage=4, deflate=True, clean=True)
            return {"ok": True, "message": f"已生成分发版副本：{out.name}", "output": str(out.resolve())}
        if action == "web":
            out = _action_output(store, title, "Web版")
            dst = fitz.open()
            try:
                for i in range(source.page_count):
                    pix = source[i].get_pixmap(dpi=110, alpha=False, colorspace=fitz.csRGB)
                    img = pix.tobytes("jpeg", jpg_quality=72)
                    np_ = dst.new_page(width=source[i].rect.width, height=source[i].rect.height)
                    np_.insert_image(np_.rect, stream=img)
                dst.save(str(out), garbage=3, deflate=True)
            finally:
                dst.close()
            return {"ok": True, "message": f"已生成 Web / 移动优化副本（{source.page_count} 页 JPEG 压缩）：{out.name}", "output": str(out.resolve())}
        if action == "scrub":
            out = _action_output(store, title, "脱敏版")
            for page in source:
                for annot in list(page.annots() or []):
                    page.delete_annot(annot)
            for name in list(source.embfile_names() or []):
                try:
                    source.embfile_del(name)
                except Exception:
                    pass
            source.set_metadata({})
            source.del_xml_metadata()
            source.save(str(out), garbage=4, deflate=True)
            return {"ok": True, "message": f"已生成脱敏副本（属性 / 批注 / 附件已清除）：{out.name}", "output": str(out.resolve())}
        if action == "accessible":
            source.set_metadata({"title": title, "subject": "可访问性整理", "creator": "墨衡 PDF", "producer": "墨衡 PDF"})
            try:
                source.xref_set_key(source.pdf_catalog(), "Lang", "(zh-CN)")
            except Exception:
                pass
            if not source.get_toc():
                source.set_toc([[1, title, 1]])
            out = _action_output(store, title, "可访问整理版")
            source.save(str(out), garbage=3, deflate=True)
            return {"ok": True, "message": f"已设置文档语言 zh-CN、标题与顶层书签，并另存：{out.name}（基础整理，非 PDF/UA 认证）", "output": str(out.resolve())}
    finally:
        source.close()
    if action == "scan-optimize":
        res = adapters.ocr_current(store, doc_id, None, 200)
        return {"ok": True, "message": f"已对当前文档工作副本完成 OCR（{res.get('ocr_lines', 0)} 行），可撤销或保存版本", "ocr_lines": res.get("ocr_lines", 0), "document": res.get("document")}
    if action == "archive":
        store.save_version(doc_id, "动作向导：归档", force_new=True)
        out = store.exports_dir / "archive" / f"{Path(title).stem}-{datetime.now():%Y%m%d-%H%M%S}.pdf"
        out.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(working, out)
        return {"ok": True, "message": f"已保存新版本并归档到：{out.name}", "output": str(out.resolve())}
    raise DocumentError("动作未实现")


# ───────────────────────────── 书签 / 注释 / 附件 ─────────────────────────────
def add_bookmark(store: DocumentStore, doc_id: str, title: str, page_no: int) -> dict:
    title = str(title or "").strip()[:80]
    if not title:
        raise DocumentError("请输入书签标题")
    with store.opened(doc_id) as d:
        count = d.page_count
    target = max(1, min(int(page_no or 1), count))

    def op(doc):
        toc = [list(x) for x in doc.get_toc(simple=True)]
        toc.append([1, title, target])
        toc.sort(key=lambda x: (x[2], x[0]))
        doc.set_toc(toc)

    store.mutate(doc_id, f"添加书签「{title}」", op)
    return {"ok": True, "message": f"已添加书签「{title}」→ 第 {target} 页"}


def replace_bookmarks(store: DocumentStore, doc_id: str, toc: list) -> dict:
    if not isinstance(toc, list):
        raise DocumentError("书签目录格式无效")
    with store.opened(doc_id) as d:
        count = d.page_count
    clean: list[list] = []
    for item in toc[:3000]:
        if not isinstance(item, (list, tuple)) or len(item) < 3:
            continue
        try:
            lvl = max(1, min(6, int(item[0])))
            title = str(item[1] or "").strip()[:200] or "未命名"
            page_no = max(1, min(count, int(item[2])))
        except (TypeError, ValueError):
            continue
        clean.append([lvl, title, page_no])
    if not clean:
        raise DocumentError("没有有效的书签")

    def op(doc):
        doc.set_toc(clean)

    store.mutate(doc_id, f"自动创建 {len(clean)} 个书签", op)
    return {"ok": True, "message": f"已写入 {len(clean)} 个书签", "document": store.info(doc_id)}


def list_annotations(store: DocumentStore, doc_id: str) -> dict:
    out = []
    with store.opened(doc_id) as doc:
        for i, page in enumerate(doc):
            try:
                annots = list(page.annots() or [])
            except Exception:
                annots = []
            w, h = page.rect.width, page.rect.height
            for a in annots:
                info = a.info or {}
                r = fitz.Rect(a.rect) * page.rotation_matrix
                out.append({"page": i, "xref": a.xref, "type": a.type[1] if isinstance(a.type, (tuple, list)) else str(a.type),
                            "content": str(info.get("content") or ""), "author": str(info.get("title") or ""),
                            "created": str(info.get("creationDate") or ""),
                            "rect": [round(r.x0 / w, 4), round(r.y0 / h, 4), round((r.x1 - r.x0) / w, 4), round((r.y1 - r.y0) / h, 4)]})
    return {"ok": True, "annotations": out, "total": len(out)}


def add_annotation(store: DocumentStore, doc_id: str, page_index: int, text: str, x: float = 0.80, y: float = 0.06) -> dict:
    text = str(text or "").strip()
    if not text:
        raise DocumentError("请输入注释内容")
    if len(text) > 2000:
        raise DocumentError("注释内容最多 2000 字")

    def op(doc):
        if page_index < 0 or page_index >= doc.page_count:
            raise DocumentError("页码超出范围")
        page = doc[page_index]
        if page.rotation:
            page.remove_rotation()
        w, h = page.rect.width, page.rect.height
        page.add_text_annot(fitz.Point(max(4.0, min(w - 24.0, x * w)), max(4.0, min(h - 24.0, y * h))), text, icon="Note")

    store.mutate(doc_id, f"添加注释（第 {page_index + 1} 页）", op)
    return {"ok": True, "message": f"已添加注释到第 {page_index + 1} 页"}


def delete_annotation(store: DocumentStore, doc_id: str, xref: int) -> dict:
    def op(doc):
        removed = False
        for page in doc:
            for a in list(page.annots() or []):
                if int(a.xref) == int(xref):
                    page.delete_annot(a)
                    removed = True
        if not removed:
            raise DocumentError("找不到该注释（可能已被删除）")

    store.mutate(doc_id, "删除注释", op)
    return {"ok": True, "message": "已删除注释"}


def _decode_pdf_name(value) -> str:
    """PyMuPDF 对含中文的附件显示名按 Latin-1 返回 UTF-8 字节，这里恢复为正确文字。"""
    s = str(value or "")
    if not s or not any(ord(c) > 127 for c in s):
        return s
    try:
        return s.encode("latin-1").decode("utf-8")
    except (UnicodeEncodeError, UnicodeDecodeError):
        return s


def list_attachments(store: DocumentStore, doc_id: str) -> dict:
    files = []
    with store.opened(doc_id) as doc:
        try:
            names = list(doc.embfile_names() or [])
        except Exception:
            names = []
        for n in names:
            try:
                info = doc.embfile_info(n) or {}
            except Exception:
                info = {}
            files.append({"name": n, "filename": _decode_pdf_name(info.get("filename") or n), "desc": _decode_pdf_name(info.get("desc") or ""),
                          "size": int(info.get("length") or info.get("size") or 0)})
    return {"ok": True, "attachments": files, "total": len(files)}


def add_attachment(store: DocumentStore, doc_id: str, path: str) -> dict:
    src = Path(str(path or "")).expanduser()
    if not src.is_file():
        raise DocumentError("找不到附件文件")
    data = src.read_bytes()
    display = src.name

    def op(doc):
        try:
            existing = list(doc.embfile_names() or [])
        except Exception:
            existing = []
        # 同名附件先删除旧项（按显示文件名或键名匹配）
        for n in existing:
            try:
                info = doc.embfile_info(n) or {}
            except Exception:
                info = {}
            if n == display or _decode_pdf_name(info.get("filename")) == display:
                doc.embfile_del(n)
        # PDF 键名只用 ASCII；中文文件名通过 filename / ufilename 作为显示名保存
        safe_ascii = display.isascii() and all(ch.isalnum() or ch in "._-" for ch in display)
        key = display if safe_ascii else f"att-{uuid4().hex[:8]}{src.suffix}"
        doc.embfile_add(key, data, filename=display, ufilename=display, desc="")

    store.mutate(doc_id, f"添加附件「{display}」", op)
    return {"ok": True, "message": f"已把「{display}」作为附件嵌入当前文档（可撤销）"}


def extract_attachment(store: DocumentStore, doc_id: str, name: str) -> dict:
    with store.opened(doc_id) as doc:
        names = list(doc.embfile_names() or [])
        if name not in names:
            raise DocumentError("找不到该附件")
        data = doc.embfile_get(name)
    folder = store.exports_dir / "attachments"
    folder.mkdir(parents=True, exist_ok=True)
    out = folder / safe_name(Path(name).name, "attachment.bin")
    if out.exists():
        out = out.with_name(f"{out.stem}-{datetime.now():%H%M%S}{out.suffix}")
    out.write_bytes(bytes(data))
    return {"ok": True, "output": str(out.resolve()), "bytes": len(data), "message": f"已提取附件到 {out.name}"}


def delete_attachment(store: DocumentStore, doc_id: str, name: str) -> dict:
    def op(doc):
        names = list(doc.embfile_names() or [])
        if name not in names:
            raise DocumentError("找不到该附件")
        doc.embfile_del(name)

    store.mutate(doc_id, f"删除附件「{name}」", op)
    return {"ok": True, "message": f"已删除附件「{name}」"}


# ───────────────────────────── 本机文件 / 文件夹浏览 ─────────────────────────────
BROWSE_EXTS = {".pdf", ".ofd", ".docx", ".doc", ".xlsx", ".xls", ".pptx", ".odt", ".ods", ".odp", ".rtf", ".txt", ".md", ".markdown",
               ".html", ".htm", ".wps", ".png", ".jpg", ".jpeg", ".webp", ".bmp", ".tif", ".tiff", ".gif", ".svg", ".dxf", ".dwg", ".csv",
               ".epub", ".mobi", ".azw", ".azw3", ".fb2", ".fbz", ".cbz"}
DOC_OPEN_EXTS = {".pdf", ".ofd", ".docx", ".doc", ".xlsx", ".xls", ".pptx", ".odt", ".ods", ".odp", ".rtf", ".txt", ".md", ".markdown",
                 ".html", ".htm", ".wps", ".png", ".jpg", ".jpeg", ".webp", ".bmp", ".tif", ".tiff", ".gif", ".svg", ".dxf", ".dwg", ".csv"}


def _quick_places(store: DocumentStore) -> list[dict]:
    home = Path.home()
    places = []
    for label, cand in (("桌面", home / "Desktop"), ("文档", home / "Documents"), ("下载", home / "Downloads"), ("图片", home / "Pictures")):
        if cand.is_dir():
            places.append({"label": label, "path": str(cand)})
    places.append({"label": "导出目录", "path": str(store.exports_dir)})
    places.append({"label": "数据目录", "path": str(store.root)})
    places.append({"label": "程序目录", "path": str(Path(sys.executable).resolve().parent.parent)})
    # 去重
    seen = set()
    out = []
    for p in places:
        if p["path"] not in seen:
            seen.add(p["path"])
            out.append(p)
    return out


def browse(store: DocumentStore, path: str | None = None) -> dict:
    if path:
        p = Path(str(path)).expanduser()
        if not p.exists():
            raise DocumentError("路径不存在：" + str(p))
        if p.is_file():
            p = p.parent
    else:
        home = Path.home()
        cand = home / "Desktop"
        p = cand if cand.is_dir() else home
    p = p.resolve()
    entries = []
    try:
        children = sorted(p.iterdir(), key=lambda x: (not x.is_dir(), x.name.lower()))
    except OSError as exc:
        raise DocumentError(f"无法读取文件夹：{exc}") from exc
    for child in children:
        if child.name.startswith("."):
            continue
        try:
            is_dir = child.is_dir()
            stat = child.stat()
            ext = child.suffix.lower()
            if not is_dir and ext not in BROWSE_EXTS:
                continue
            entries.append({"name": child.name, "path": str(child), "is_dir": is_dir, "ext": ext,
                            "size": 0 if is_dir else stat.st_size, "modified": datetime.fromtimestamp(stat.st_mtime).strftime("%Y-%m-%d %H:%M"),
                            "openable": (not is_dir) and ext in DOC_OPEN_EXTS})
        except OSError:
            continue
    return {"ok": True, "path": str(p), "parent": str(p.parent) if p.parent != p else "", "places": _quick_places(store), "entries": entries[:500]}
