"""墨衡 5.1 · 独立编辑审校模块（离线确定性规则引擎）
将本机 edit-template-cli（tpl）0.3.0 的 253 条审校规则完整嵌入：
  - 244 条正则规则直接编译执行
  - U04 / U08 两条特殊规则改写为等价 Python 正则
  - P15~P18、S01、S03、S04 七条函数规则在 Python 中实现
  - 另扩展 D01~D05 五条文档体例规则（标题层级、图表题注、章节编号、重复段落）
支持 Markdown/TXT/HTML、当前 PDF 文本、当前电子书文本；
输出问题位置、原文、建议、依据标准、差错折算与质量结论，并支持安全修订稿与报告。
"""  # noqa: D401 - 模块说明
from __future__ import annotations

import html as html_lib
import json
import re
import time
from datetime import datetime
from pathlib import Path
from typing import Any

RULES_FILE = Path(__file__).with_name("data") / "edit_rules.json"

STANDARDS = [
    {"id": "GB/T 15834—2011", "short": "标点符号用法", "kind": "国家标准"},
    {"id": "GB/T 15835—2011", "short": "出版物上数字用法", "kind": "国家标准"},
    {"id": "GB 3100~3102—1993", "short": "量和单位", "kind": "国家标准"},
    {"id": "GB/T 7714—2015", "short": "信息与文献 参考文献著录规则", "kind": "国家标准"},
    {"id": "CY/T 154—2017", "short": "中文出版物夹用英文的编辑规范", "kind": "行业标准"},
    {"id": "图书质量管理规定", "short": "图书质量管理规定（差错率判定）", "kind": "部门规章"},
    {"id": "GF 1001—2001", "short": "第一批异形词整理表", "kind": "语言文字规范"},
    {"id": "GB/T 14706—1993", "short": "校对符号及其用法", "kind": "国家标准"},
    {"id": "全国科技名词委规范词", "short": "科学技术名词审定规范", "kind": "术语规范"},
]

CATEGORIES = {
    "punct": {"id": "punct", "zh": "标点符号", "std": "GB/T 15834—2011", "weight": 0.1},
    "number": {"id": "number", "zh": "数字用法", "std": "GB/T 15835—2011", "weight": 0.1},
    "unit": {"id": "unit", "zh": "量和单位", "std": "GB 3100~3102—1993", "weight": 1.0},
    "cite": {"id": "cite", "zh": "参考文献", "std": "GB/T 7714—2015", "weight": 0.1},
    "latin": {"id": "latin", "zh": "中英混排", "std": "CY/T 154—2017", "weight": 0.5},
    "word": {"id": "word", "zh": "用字用词", "std": "通用规范汉字表 / 异形词表", "weight": 1.0},
    "term": {"id": "term", "zh": "术语规范", "std": "全国科技名词委规范词", "weight": 1.0},
    "structure": {"id": "structure", "zh": "结构体例", "std": "图书质量管理规定（格式类）", "weight": 0.1},
    "format": {"id": "format", "zh": "格式字符", "std": "图书质量管理规定（格式类）", "weight": 0.1},
    "style": {"id": "style", "zh": "表达优化", "std": "编辑惯例（不计差错）", "weight": 0.0},
}

LEVELS = {
    "error": {"id": "error", "zh": "差错", "rank": 2, "mark": "必然性差错，须改"},
    "warn": {"id": "warn", "zh": "疑误", "rank": 1, "mark": "高度疑似，建议核实"},
    "info": {"id": "info", "zh": "提示", "rank": 0, "mark": "规范提示，酌情处理"},
}

CAP = {"number": 1.0, "unit": 3.0, "latin": 1.5}
_RULE_CACHE: list[dict[str, Any]] | None = None
_U04 = r"(?<![\d.A-Za-z])(\d+(?:\.\d+)?)(kg|mg|km|cm|mm|mL|ml|L|Pa|kPa|MPa|kW|MW|Hz|kHz|MHz|dB|mol|min|h|s|t|g|m|W|V|A|K|J|N)(?![A-Za-z])"
_U08 = r"(?:温度|气温|高温|低温|加热至|冷却至)\s*(\d+(?:\.\d+)?)\s*度(?!C|摄氏)"
_FUNCTION_IDS = {"P15", "P16", "P17", "P18", "S01", "S03", "S04"}
_FULL2HALF = {ord(c): chr(ord(c) - 0xFEE0) for c in "０１２３４５６７８９ＡＢＣＤＥＦＧＨＩＪＫＬＭＮＯＰＱＲＳＴＵＶＷＸＹＺａｂｃｄｅｆｇｈｉｊｋｌｍｎｏｐｑｒｓｔｕｖｗｘｙｚ"}
_UNIT_CASE = {"KM": "km", "Kg": "kg", "KG": "kg", "ML": "mL", "Ml": "mL", "CM": "cm", "MM": "mm", "KW": "kW", "KPa": "kPa", "Mpa": "MPa", "HZ": "Hz", "hz": "Hz", "kv": "kV", "Kv": "kV", "MA": "mA", "mA": "mA"}
_HALF_PUNCT = {",": "，", ";": "；", ":": "：", "?": "？", "!": "！"}


def _load_rules() -> list[dict[str, Any]]:
    global _RULE_CACHE
    if _RULE_CACHE is not None:
        return _RULE_CACHE
    raw = json.loads(RULES_FILE.read_text(encoding="utf-8"))
    rules: list[dict[str, Any]] = []
    for src in raw.get("rules", []):
        rule = dict(src)
        pattern = str(rule.get("pattern") or "")
        rule["engine"] = "function"
        rule["_re"] = None
        if pattern.startswith("/") and rule["id"] not in _FUNCTION_IDS:
            end = pattern.rfind("/")
            body = pattern[1:end] if end > 0 else ""
            flags_text = pattern[end + 1:] if end > 0 else ""
            if rule["id"] == "U04":
                body = _U04
            elif rule["id"] == "U08":
                body = _U08
            elif rule["id"] == "P03":
                # The vendored JS lookahead also reports the second half of a
                # valid Chinese ellipsis “……”; require no preceding ellipsis.
                body = r"\.{3,}|(?<!…)…(?!…)"
            flags = 0
            if "m" in flags_text:
                flags |= re.M
            if "i" in flags_text:
                flags |= re.I
            if "s" in flags_text:
                flags |= re.S
            try:
                rule["_re"] = re.compile(body, flags)
                rule["engine"] = "regex"
            except re.error:
                # A pattern unsupported by Python falls back to literal phrases
                # extracted from the title, so the catalog remains executable.
                hint = re.sub(r"[“”\"'《》]", "", rule.get("title", ""))
                phrases = [p.strip() for p in re.split(r"→|宜作|应作|改用|写做|写作", hint) if p.strip()]
                if phrases:
                    rule["_re"] = re.compile("|".join(re.escape(p) for p in phrases[:2]))
                    rule["engine"] = "regex-fallback"
        rules.append(rule)
    _RULE_CACHE = rules
    return rules


# ────────────────────────────── source extraction ──────────────────────────────
def extract_pdf_text(store, doc_id: str) -> tuple[str, list[tuple[int, int]], dict[str, Any]]:
    """Extract the latest working copy's text while keeping page boundaries."""
    meta = store.info(doc_id)
    pages: list[str] = []
    with store.opened(doc_id) as doc:
        for page in doc:
            pages.append(page.get_text("text", sort=True).strip())
    parts: list[str] = []
    ranges: list[tuple[int, int]] = []  # (start offset, 1-based page)
    offset = 0
    for i, text in enumerate(pages):
        if not text:
            continue
        if parts:
            offset += 2
        ranges.append((offset, i + 1))
        parts.append(text)
        offset += len(text)
    return "\n\n".join(parts), ranges, {"title": meta.get("title", ""), "page_count": meta.get("page_count", len(pages)), "pages": len(pages)}


def _html_to_plain(value: str) -> str:
    s = re.sub(r"<(?:script|style)[^>]*>.*?</(?:script|style)>", " ", value or "", flags=re.I | re.S)
    s = re.sub(r"</?(?:p|div|h[1-6]|li|tr|br|section|article|blockquote)[^>]*>", "\n", s, flags=re.I)
    s = re.sub(r"<[^>]+>", "", s)
    s = html_lib.unescape(s).replace("\xa0", " ")
    s = re.sub(r"[ \t]+\n", "\n", s)
    s = re.sub(r"\n{3,}", "\n\n", s)
    return s.strip()


def extract_ebook_text(lib, book_id: str) -> tuple[str, list[tuple[int, int]], dict[str, Any]]:
    payload = lib._payload(book_id)
    parts: list[str] = []
    ranges: list[tuple[int, int]] = []  # (start offset, chapter index)
    titles: list[str] = []
    offset = 0
    for i, ch in enumerate(payload.get("chapters", [])):
        raw = ch.get("html") or ""
        text = _html_to_plain(raw) if raw else str(ch.get("text") or "")
        if not text.strip():
            continue
        if parts:
            offset += 2
        ranges.append((offset, i))
        titles.append(ch.get("title") or f"第 {i + 1} 章")
        parts.append(text)
        offset += len(text)
    return "\n\n".join(parts), ranges, {"title": payload.get("title", ""), "author": payload.get("author", ""), "chapter_count": len(payload.get("chapters", [])), "chapter_titles": titles}


def extract_text(store, ebook_lib, body: dict[str, Any]) -> tuple[str, dict[str, Any]]:
    """Resolve a review/fix/AI source from current document, e-book, or pasted text."""
    doc_id = str(body.get("doc_id") or "").strip()
    ebook_id = str(body.get("ebook_id") or "").strip()
    if doc_id:
        text, ranges, meta = extract_pdf_text(store, doc_id)
        meta = {**meta, "source_kind": "pdf", "source_label": "当前 PDF 工作副本", "doc_id": doc_id, "ranges": ranges}
        return text, meta
    if ebook_id:
        text, ranges, meta = extract_ebook_text(ebook_lib, ebook_id)
        meta = {**meta, "source_kind": "ebook", "source_label": "当前电子书", "ebook_id": ebook_id, "ranges": ranges}
        return text, meta
    text = str(body.get("text") or "")
    meta = {"source_kind": "text", "source_label": "粘贴文本", "title": str(body.get("title") or "未命名文稿"), "ranges": []}
    return text, meta


# ────────────────────────────── text splitting ─────────────────────────────────
def _make_blocks(text: str) -> list[dict[str, Any]]:
    text = (text or "").replace("\r\n", "\n").replace("\r", "\n")
    lines: list[tuple[int, str, int]] = []
    pos = 0
    for li, raw_line in enumerate(text.split("\n")):
        lines.append((pos, raw_line, li))
        pos += len(raw_line) + 1
    blocks: list[dict[str, Any]] = []
    current: list[tuple[int, str, int]] = []
    in_fence = False

    def flush() -> None:
        nonlocal current
        if not current:
            return
        btext = "\n".join(x[1] for x in current)
        start = current[0][0]
        end = current[-1][0] + len(current[-1][1])
        blocks.append({"index": len(blocks), "kind": "paragraph", "level": 0, "text": btext, "start": start, "end": end, "line": current[0][2] + 1})
        current = []

    for off, line, li in lines:
        if re.match(r"^\s*(```|~~~)", line):
            flush()
            in_fence = not in_fence
            continue
        if in_fence:
            current.append((off, line, li))
            continue
        heading = re.match(r"^(#{1,6})\s+(.*?)(?:\s+#+\s*)?$", line)
        if heading:
            flush()
            blocks.append({"index": len(blocks), "kind": "heading", "level": len(heading.group(1)), "text": heading.group(2).strip(), "start": off + heading.start(2), "end": off + heading.end(2), "line": li + 1})
            continue
        if not line.strip():
            flush()
            continue
        if re.match(r"^\s*(?:[-*+]|\d+[.)])\s+", line) and current:
            flush()
        current.append((off, line, li))
    flush()
    return blocks


def _annotate(blocks: list[dict[str, Any]], meta: dict[str, Any]) -> None:
    ranges = meta.get("ranges") or []
    for block in blocks:
        if meta.get("source_kind") == "pdf" and ranges:
            page = ranges[0][1]
            for start, number in ranges:
                if start <= block["start"]:
                    page = number
                else:
                    break
            block["page"] = page
            block["loc_prefix"] = f"第 {page} 页 · "
        elif meta.get("source_kind") == "ebook" and ranges:
            idx = ranges[0][1]
            for start, number in ranges:
                if start <= block["start"]:
                    idx = number
                else:
                    break
            block["chapter"] = idx + 1
            titles = meta.get("chapter_titles") or []
            title = titles[idx] if idx < len(titles) else f"第 {idx + 1} 章"
            short = title if len(title) <= 16 else title[:15] + "…"
            block["loc_prefix"] = f"{short} · "


# ────────────────────────────── matching helpers ───────────────────────────────
def _infer_pair_from_title(title: str) -> tuple[str, str] | None:
    t = (title or "").strip()
    for pat in (r"错别字：(.+?)\s*→\s*(.+)$", r"术语：(.+?)\s*宜作\s*(.+)$"):
        m = re.search(pat, t)
        if m:
            src, dst = m.group(1).strip().strip("“”\"'"), m.group(2).strip().strip("“”\"'")
            if src and dst and src != dst:
                return src, dst
    m = re.search(r"[“\"]([^”\"]+)[”\"]\s*(?:宜作|应作|→)\s*[“\"]?([^”\"，。；]+)[”\"]?", t)
    if m:
        src, dst = m.group(1).strip(), m.group(2).strip()
        if src and dst and src != dst:
            return src, dst
    m = re.search(r"^([^\s：:，。]+)\s*(?:宜作|应作|→)\s*([^\s，。]+)", t)
    if m:
        src, dst = m.group(1).strip(), m.group(2).strip()
        if src and dst and src != dst:
            return src, dst
    return None


def _suggest(rule: dict[str, Any], m: re.Match[str]) -> tuple[str, bool]:
    rid = rule.get("id")
    text = m.group(0)
    # Deterministic, reversible typo / terminology replacements.
    pair = _infer_pair_from_title(rule.get("title", ""))
    if pair:
        src, dst = pair
        if text == src:
            return dst, True
        if src in text and len(text) <= len(src) + 2:
            return text.replace(src, dst), True
    if rid == "P01":
        return (m.group(1) or "") + _HALF_PUNCT.get(m.group(2) or "", m.group(2) or ""), True
    if rid == "P02":
        return "（" + (m.group(1) or "") + "）", True
    if rid == "P03":
        return "……", True
    if rid == "P05":
        return m.group(1) or "", True
    if rid == "P06":
        return m.group(1) or "", True
    if rid == "P07":
        return text[:3], True
    if rid == "P10":
        return text[:-1] + "。", True
    if rid == "L04":
        return text.translate(_FULL2HALF), True
    if rid == "F02":
        return "", True
    if rid == "F03":
        return " ", True
    if rid == "U03":
        return _UNIT_CASE.get(text, _UNIT_CASE.get(text.lower(), text)), text in _UNIT_CASE or text.lower() in _UNIT_CASE
    if rid == "U04":
        return m.group(1) + " " + m.group(2), True
    if rid == "N02":
        return text[0] + "%", True
    if rid == "N06":
        return text.replace("·", "."), True
    if rid == "S01":
        stripped = text.rstrip("。，、；,.;")
        return stripped, stripped != text
    return "", False


def _mk(rule: dict[str, Any], block: dict[str, Any], index: int, match: str, suggest: str = "", fixable: bool = False, counted: bool = True) -> dict[str, Any]:
    cat = rule.get("cat", "structure")
    level = rule.get("level", "info")
    length = max(1, len(match))
    start_abs = block["start"] + max(0, index)
    before = block["text"][max(0, index - 22):index]
    after = block["text"][index + len(match):index + len(match) + 22]
    loc_prefix = block.get("loc_prefix") or ""
    return {
        "id": rule.get("id", ""), "cat": cat, "cat_zh": CATEGORIES.get(cat, {}).get("zh", cat),
        "level": level, "level_zh": LEVELS.get(level, {}).get("zh", level),
        "weight": float(rule.get("weight") if rule.get("weight") is not None else CATEGORIES.get(cat, {}).get("weight", 0.1)),
        "std": rule.get("std") or CATEGORIES.get(cat, {}).get("std", ""),
        "title": rule.get("title", ""), "hint": rule.get("hint", ""),
        "match": match, "suggest": suggest, "fixable": bool(fixable and suggest != match),
        "abs": start_abs, "length": length, "index": max(0, index), "block": block["index"],
        "kind": block.get("kind", "paragraph"), "line": block.get("line", 1),
        "page": block.get("page"), "chapter": block.get("chapter"),
        "loc": f"{loc_prefix}第 {block.get('line', 1)} 行",
        "context": before + "【" + match + "】" + after,
        "counted": counted and cat != "style",
    }


def _function_issues(rule: dict[str, Any], block: dict[str, Any]) -> list[dict[str, Any]]:
    text = block["text"]
    rid = rule.get("id")
    out: list[dict[str, Any]] = []
    if rid in ("P15", "P16", "P17"):
        pairs = {
            "P15": [("《", "》"), ("〈", "〉")],
            "P16": [("“", "”"), ("‘", "’")],
            "P17": [("（", "）"), ("［", "］"), ("〔", "〕")],
        }[rid]
        for open_ch, close_ch in pairs:
            stack: list[int] = []
            bad = None
            for i, ch in enumerate(text):
                if ch == open_ch:
                    stack.append(i)
                elif ch == close_ch:
                    if stack:
                        stack.pop()
                    else:
                        bad = (i, ch)
                        break
            if bad is None and stack:
                bad = (stack[-1], open_ch)
            if bad is not None:
                idx, ch = bad
                out.append(_mk(rule, block, idx, ch, "", False))
                break
        return out
    if rid == "P18":
        t = text.strip()
        if block.get("kind") == "heading" or len(t) < 25 or re.match(r"^\s*(?:[-*+]|\d+[.)])\s+", text):
            return out
        if re.match(r"^(?:图|表|式)\s*\d", t):
            return out
        if not re.search(r"[。！？!?…][”’」』）】]*$", t):
            idx = max(0, len(text) - 1)
            out.append(_mk(rule, block, idx, text[-1] if text else "", "", False))
        return out
    if rid == "S01":
        if block.get("kind") != "heading":
            return out
        m = re.search(r"[。，、；,.;]+\s*$", text)
        if m:
            sug, fix = _suggest(rule, m)
            out.append(_mk(rule, block, m.start(), m.group(0), sug, fix))
        return out
    if rid == "S03":
        if block.get("kind") == "heading":
            return out
        for para in re.split(r"\n+", text):
            if len(re.sub(r"\s+", "", para)) > 400:
                out.append(_mk(rule, block, max(0, text.find(para)), para[:40], "", False))
        return out
    if rid == "S04":
        for m in re.finditer(r"[^。！？!?\n]+[。！？!?]?", text):
            if len(re.sub(r"\s+", "", m.group(0))) > 120:
                out.append(_mk(rule, block, m.start(), m.group(0)[:40], "", False))
        return out
    return out


def _doc_rules(blocks: list[dict[str, Any]]) -> list[dict[str, Any]]:
    issues: list[dict[str, Any]] = []
    base = {"cat": "structure", "level": "warn", "weight": 0.1, "std": CATEGORIES["structure"]["std"], "cat_zh": "结构体例", "level_zh": "疑误"}
    def push(rule_id: str, title: str, hint: str, block: dict[str, Any], match: str, level: str = "warn", suggest: str = "") -> None:
        r = {**base, "id": rule_id, "title": title, "hint": hint, "level": level}
        issues.append(_mk(r, block, 0, match, suggest, False))
    heads = [(b, i) for i, b in enumerate(blocks) if b.get("level")]
    for k in range(1, len(heads)):
        prev, _ = heads[k - 1]
        cur, _ = heads[k]
        if cur["level"] - prev["level"] > 1:
            push("D01", "标题层级跳跃", f"从 {prev['level']} 级直接到 {cur['level']} 级，应逐级递进。", cur, cur["text"][:40], "error")
    caps: list[str] = []
    for b in blocks:
        t = b["text"].strip()
        if len(t) <= 40 and not re.search(r"[。；]$", t):
            m = re.match(r"^(图|表|式)\s*([0-9]+(?:[.\-][0-9]+)?)", t)
            if m:
                caps.append(m.group(1) + m.group(2))
    seen: set[str] = set()
    for n in caps:
        if n in seen:
            first = next((b for b in blocks if re.match(r"^(图|表|式)\s*" + re.escape(n[1:]), b["text"].strip())), blocks[0] if blocks else {"index": 0, "text": "", "start": 0, "line": 1})
            push("D02", "图表编号重复", f"“{n}”出现多次，应重新编号。", first, n)
        seen.add(n)
    if caps and blocks:
        full = "\n".join(b["text"] for b in blocks)
        refs: set[str] = set()
        for m in re.finditer(r"如(图|表)\s*([0-9]+(?:[.\-][0-9]+)?)|见(图|表)\s*([0-9]+(?:[.\-][0-9]+)?)", full):
            refs.add((m.group(1) or m.group(3)) + (m.group(2) or m.group(4)))
        for ref in sorted(refs - set(caps)):
            push("D03", "正文引用图表未找到题注", f"正文提到“{ref}”，但未找到对应题注。", blocks[0], ref)
    full = "\n".join(b["text"] for b in blocks)
    forms: set[str] = set()
    if re.search(r"第[一二三四五六七八九十]+[章节]", full):
        forms.add("汉字章节")
    if re.search(r"第\s*\d+\s*[章节]", full):
        forms.add("阿拉伯章节")
    if len(forms) > 1:
        push("D04", "章节编号形式混用", "同一书稿中“第一章”与“第 1 章”不应混用。", blocks[0], "第一… / 第 1…")
    norm: dict[str, dict[str, Any]] = {}
    for b in blocks:
        t = re.sub(r"\s+", "", b["text"]).strip()
        if len(t) < 30:
            continue
        if t in norm:
            push("D05", "段落重复", "与前面段落内容完全相同，核对是否重复粘贴。", b, b["text"][:30], "info")
        else:
            norm[t] = b
    return issues


# ────────────────────────────── score & analyze ────────────────────────────────
def count_chars(text: str) -> int:
    s = text or ""
    return len(re.findall(r"[\u4e00-\u9fff]", s)) + len(re.findall(r"[A-Za-z]+", s)) + len(re.findall(r"\d", s))


def _round1(n: float) -> float:
    return round(float(n) + 1e-9, 1)


def fold_errors(issues: list[dict[str, Any]]) -> dict[str, Any]:
    by_cat: dict[str, dict[str, float]] = {}
    caps: dict[str, float] = {}
    same_char: dict[str, int] = {}
    total = 0.0
    for item in issues:
        if not item.get("counted", True):
            continue
        cat = item.get("cat", "structure")
        bucket = by_cat.setdefault(cat, {"n": 0, "w": 0.0})
        bucket["n"] += 1
        weight = float(item.get("weight", 0.1))
        if cat == "word" and item.get("level") == "error":
            key = item.get("match", "")
            same_char[key] = same_char.get(key, 0) + 1
            if same_char[key] > 4:
                weight = 0.0
        if cat in CAP:
            used = caps.get(cat, 0.0)
            if used >= CAP[cat]:
                weight = 0.0
            elif used + weight > CAP[cat]:
                weight = CAP[cat] - used
            caps[cat] = used + weight
        bucket["w"] = _round1(bucket["w"] + weight)
        total += weight
    return {"score": _round1(total), "by_cat": by_cat, "caps": caps}


def quality_of(score: float, chars: int) -> dict[str, Any]:
    n = max(1, chars or 1)
    rate = score / n * 10000.0
    verdict = "合格"
    if rate > 5:
        verdict = "严重不合格"
    elif rate > 1:
        verdict = "不合格"
    return {
        "errorRate": round(rate, 3), "errorRateText": f"万分之{rate:.2f}", "verdict": verdict,
        "standard": "差错率不超过 1/10000 为合格；1/10000～5/10000 为不合格；超过 5/10000 为严重不合格（《图书质量管理规定》第五条）",
        "chars": n, "score": _round1(score), "per10000": f"每万字约 {rate:.2f} 个差错",
    }


def review_text(text: str, meta: dict[str, Any] | None = None, categories: list[str] | None = None, min_level: str = "info", style: bool = True) -> dict[str, Any]:
    t0 = time.perf_counter()
    meta = dict(meta or {})
    normalized = (text or "").replace("\r\n", "\n").replace("\r", "\n")
    blocks = _make_blocks(normalized)
    _annotate(blocks, meta)
    cat_set = set(categories) if categories else None
    min_rank = LEVELS.get(min_level, LEVELS["info"])["rank"]
    issues: list[dict[str, Any]] = []
    rules = _load_rules()
    for block in blocks:
        for rule in rules:
            cat = rule.get("cat")
            if cat_set is not None and cat not in cat_set:
                continue
            if cat == "style" and not style:
                continue
            if LEVELS.get(rule.get("level"), LEVELS["info"])["rank"] < min_rank:
                continue
            if rule["id"] in _FUNCTION_IDS:
                issues.extend(_function_issues(rule, block))
                continue
            rx = rule.get("_re")
            if rx is None:
                continue
            for count, m in enumerate(rx.finditer(block["text"])):
                if count >= 500:
                    break
                if m.end() <= m.start():
                    continue
                suggest, fixable = _suggest(rule, m)
                issues.append(_mk(rule, block, m.start(), m.group(0), suggest, fixable))
    issues.extend(_doc_rules(blocks))
    unique: list[dict[str, Any]] = []
    seen: set[tuple[int, str, int]] = set()
    for it in issues:
        key = (int(it["block"]), it["id"], int(it["abs"]))
        if key in seen:
            continue
        seen.add(key)
        unique.append(it)
    unique.sort(key=lambda x: (int(x["block"]), int(x["abs"]), -LEVELS.get(x["level"], LEVELS["info"])["rank"]))
    by_level = {"error": 0, "warn": 0, "info": 0}
    by_cat: dict[str, int] = {}
    for it in unique:
        by_level[it["level"]] = by_level.get(it["level"], 0) + 1
        by_cat[it["cat"]] = by_cat.get(it["cat"], 0) + 1
    fold = fold_errors(unique)
    chars = count_chars(normalized) or 1
    quality = quality_of(fold["score"], chars)
    rule_runtime = {
        "catalog": len(rules), "regex": sum(1 for r in rules if r["engine"] == "regex"),
        "function": sum(1 for r in rules if r["engine"] == "function"),
        "fallback": sum(1 for r in rules if r["engine"] == "regex-fallback"),
        "document_level": 5,
    }
    summary = (f"共 {len(unique)} 处（差错 {by_level['error']} / 疑误 {by_level['warn']} / 提示 {by_level['info']}），"
               f"差错折算 {fold['score']}，差错率 {quality['errorRateText']}，结论：{quality['verdict']}。")
    return {
        "ok": True, "engine": "moheng-editorial 5.1", "rules_source": "edit-template-cli 0.3.0 / tpl review rules",
        "rule_runtime": rule_runtime, "rule_count": len(rules),
        "chars": chars, "blocks": len(blocks), "pages": meta.get("page_count"), "chapters": meta.get("chapter_count"),
        "source": {k: v for k, v in meta.items() if k not in ("ranges", "chapter_titles")},
        "source_kind": meta.get("source_kind", "text"), "source_label": meta.get("source_label", "粘贴文本"), "title": meta.get("title") or "未命名文稿",
        "issues": len(unique), "by_level": by_level, "by_cat": by_cat, "score": fold["score"], "caps": fold["caps"],
        "error_rate": quality["errorRate"], "error_rate_text": quality["errorRateText"], "verdict": quality["verdict"], "quality": quality,
        "summary": summary, "categories": [{"id": k, "zh": v["zh"], "std": v["std"], "count": by_cat.get(k, 0)} for k, v in CATEGORIES.items()],
        "rows": unique[:5000], "rows_total": len(unique), "elapsed_ms": int((time.perf_counter() - t0) * 1000),
    }


def rule_catalog(categories: list[str] | None = None, level: str | None = None, text: str = "") -> dict[str, Any]:
    rules = _load_rules()
    cats = set(categories) if categories else None
    needle = (text or "").strip().lower()
    rows: list[dict[str, Any]] = []
    for r in rules:
        if cats is not None and r.get("cat") not in cats:
            continue
        if level and r.get("level") != level:
            continue
        hay = " ".join(str(r.get(k, "")) for k in ("id", "title", "hint", "catZh", "std")).lower()
        if needle and needle not in hay:
            continue
        rows.append({k: r.get(k) for k in ("id", "cat", "catZh", "level", "weight", "std", "title", "hint", "engine")})
    counts: dict[str, int] = {}
    for r in rules:
        counts[r.get("cat", "")] = counts.get(r.get("cat", ""), 0) + 1
    return {"ok": True, "source": "edit-template-cli 0.3.0 / tpl review rules", "count": len(rules), "total": len(rules),
            "matched": len(rows), "rules": rows, "by_cat": counts, "categories": [{"id": k, "zh": v["zh"], "std": v["std"], "count": counts.get(k, 0)} for k, v in CATEGORIES.items()],
            "standards": STANDARDS, "levels": [{"id": k, "zh": v["zh"], "mark": v["mark"]} for k, v in LEVELS.items()],
            "document_level_rules": [{"id": "D01", "title": "标题层级跳跃"}, {"id": "D02", "title": "图表编号重复"}, {"id": "D03", "title": "正文引用图表未找到题注"}, {"id": "D04", "title": "章节编号形式混用"}, {"id": "D05", "title": "段落重复"}]}


def apply_safe_fixes(text: str, categories: list[str] | None = None, min_level: str = "info", style: bool = True) -> dict[str, Any]:
    normalized = (text or "").replace("\r\n", "\n").replace("\r", "\n")
    result = review_text(normalized, {"source_kind": "text", "source_label": "粘贴文本"}, categories=categories, min_level=min_level, style=style)
    fixed = normalized
    applied = 0
    changes: list[dict[str, Any]] = []
    candidates = [r for r in result["rows"] if r.get("fixable") and r.get("suggest") is not None]
    candidates.sort(key=lambda x: int(x["abs"]), reverse=True)
    last_abs = len(fixed) + 1
    for it in candidates:
        at = int(it["abs"]); length = int(it["length"])
        if at < 0 or at + length > len(fixed) or at >= last_abs:
            continue
        if fixed[at:at + length] != it["match"]:
            continue
        fixed = fixed[:at] + it["suggest"] + fixed[at + length:]
        last_abs = at
        applied += 1
        if len(changes) < 300:
            changes.append({"id": it["id"], "title": it["title"], "before": it["match"], "after": it["suggest"], "loc": it["loc"]})
    changes.reverse()
    return {"ok": True, "fixed_text": fixed, "applied": applied, "changes": changes, "changed_chars": len(fixed) - len(normalized), "source_chars": len(normalized), "fixed_chars": len(fixed)}


def _md_escape(value: str) -> str:
    return str(value or "").replace("|", "\\|").replace("\r", " ").replace("\n", " ")


def report_markdown(result: dict[str, Any], meta: dict[str, Any] | None = None) -> str:
    meta = meta or {}
    L: list[str] = []
    L.append(f"# 审校报告 · {result.get('title') or '未命名文稿'}")
    L.append("")
    L.append(f"- 来源：{result.get('source_label', '')}（{result.get('source_kind', '')}）")
    if result.get("pages"):
        L.append(f"- 页数：{result['pages']}")
    if result.get("chapters"):
        L.append(f"- 章节：{result['chapters']}")
    L.append(f"- 字数（估算）：{result.get('chars', 0)}")
    L.append(f"- 生成时间：{datetime.now().strftime('%Y-%m-%d %H:%M:%S')}")
    L.append(f"- 规则库：{result.get('rule_count', 0)} 条 tpl 规则 + 5 条文档体例扩展（离线确定性引擎）")
    L.append("")
    L.append("## 结论")
    L.append("")
    L.append(f"**编校质量：{result.get('verdict', '')}**（差错折算 {result.get('score', 0)} / {result.get('chars', 0)} 字，差错率 {result.get('error_rate_text', '')}）")
    L.append("")
    L.append("> 判定依据：《图书质量管理规定》第五条——差错率不超过 1/10000 为合格，超过 1/10000 为不合格，超过 5/10000 为严重不合格。字数按正文字符估算，正式鉴定以版面字数为准。")
    L.append("")
    L.append("## 统计")
    L.append("")
    L.append("| 项目 | 数量 |")
    L.append("| --- | ---: |")
    by_level = result.get("by_level", {})
    L.append(f"| 问题合计 | {result.get('issues', 0)} |")
    L.append(f"| 差错（必改） | {by_level.get('error', 0)} |")
    L.append(f"| 疑误（宜核） | {by_level.get('warn', 0)} |")
    L.append(f"| 提示（参考） | {by_level.get('info', 0)} |")
    L.append("")
    cats = [c for c in result.get("categories", []) if c.get("count")]
    if cats:
        L.append("| 类别 | 数量 | 主要依据 |")
        L.append("| --- | ---: | --- |")
        for c in cats:
            L.append(f"| {c['zh']} | {c['count']} | {c.get('std', '')} |")
        L.append("")
    L.append("## 问题清单")
    L.append("")
    rows = result.get("rows", [])
    if not rows:
        L.append("未发现问题。")
    else:
        L.append("| # | 位置 | 级别 | 规则 | 原文 | 问题与建议 | 依据 |")
        L.append("| ---: | --- | --- | --- | --- | --- | --- |")
        for i, r in enumerate(rows[:1000], 1):
            sug = f" → **{_md_escape(r.get('suggest'))}**" if r.get("suggest") else ""
            L.append(f"| {i} | {_md_escape(r.get('loc'))} | {r.get('level_zh', '')} | {r.get('id')} {_md_escape(r.get('title'))} | `{_md_escape(r.get('match'))}` | {_md_escape(r.get('hint'))}{sug} | {_md_escape(r.get('std'))} |")
        if len(rows) > 1000:
            L.append(f"\n> 另有 {len(rows) - 1000} 条未列出，见 JSON。")
    L.append("")
    L.append("## 说明")
    L.append("")
    L.append("- 本报告由墨衡 5.1「编辑审校」独立模块离线生成；规则数据来自本机 edit-template-cli 0.3.0 的 tpl review rules，共 253 条。")
    L.append("- 安全修订只自动处理确定性错别字、异形词、规范术语、全半角与部分标点空格；语义、事实、知识性疑点仍须人工复核。")
    L.append("- 修改 PDF 原件前请人工确认；本模块不会自动改写原稿。")
    return "\n".join(L) + "\n"
