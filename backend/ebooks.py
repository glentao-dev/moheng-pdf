"""Native local e-book library.

Opens books in place (no companion reader, no upload) and normalises every
format to safe chapter HTML plus ordinary local image assets. Supported:
EPUB, FB2/FBZ, MOBI/AZW/AZW3 (PalmDOC), TXT, Markdown, HTML and CBZ.
"""
from __future__ import annotations

from datetime import datetime, timezone
import base64
import hashlib
import html as html_lib
import io
import json
import mimetypes
import os
from pathlib import Path
import posixpath
import re
import struct
import threading
from typing import Any, Callable
from urllib.parse import unquote, urlsplit
from uuid import uuid4
import zipfile

from lxml import etree, html


BOOK_EXTENSIONS = [".epub", ".mobi", ".azw", ".azw3", ".fb2", ".fbz", ".txt", ".md", ".markdown", ".html", ".htm", ".xhtml", ".cbz"]
_FORMAT_LABELS = {".epub": "EPUB", ".mobi": "MOBI", ".azw": "Kindle AZW", ".azw3": "Kindle AZW3 / KF8",
                  ".fb2": "FictionBook 2", ".fbz": "FictionBook ZIP", ".txt": "纯文本", ".md": "Markdown",
                  ".markdown": "Markdown", ".html": "HTML", ".htm": "HTML", ".xhtml": "XHTML", ".cbz": "漫画包 CBZ"}
_ALLOWED = {"p", "div", "span", "br", "hr", "h1", "h2", "h3", "h4", "h5", "h6", "blockquote", "pre", "code",
            "em", "strong", "b", "i", "u", "s", "sub", "sup", "ul", "ol", "li", "img", "a", "table", "thead",
            "tbody", "tfoot", "tr", "td", "th", "caption", "figure", "figcaption", "section", "article", "aside",
            "header", "footer", "small", "mark", "del", "ins", "dl", "dt", "dd"}
DROP = {"script", "style", "iframe", "object", "embed", "form", "input", "button", "textarea", "select", "option",
        "link", "meta", "title", "base", "noscript", "template", "svg", "math", "audio", "video", "source", "canvas"}
_STYLE_OK = {"color", "background-color", "font-weight", "font-style", "text-align", "text-decoration", "vertical-align"}
_MIME = {".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp",
         ".bmp": "image/bmp", ".svg": "image/svg+xml", ".avif": "image/avif"}
_HEADING = re.compile(r"^\s*(?:(?:第\s*[0-9零〇一二三四五六七八九十百千万两]+\s*[章节回卷部篇集])(?:[\s:：·、\-—].*)?|(?:序章|楔子|引子|尾声|后记|终章|番外)(?:[\s:：·、\-—].*)?|[Cc]hapter\s+\d+.*)\s*$")


def _html_root(raw: bytes):
    """Parse an XHTML/HTML chapter while honouring its declared encoding.

    EPUB chapters routinely start with an XML declaration. lxml rejects that
    declaration on a decoded string and its HTML parser guesses latin-1 when
    handed UTF-8 XML bytes, so detect the declared encoding, decode explicitly
    and remove only the leading declaration before HTML recovery parsing.
    """
    encoding = "utf-8"
    m = re.match(rb"\s*<\?xml[^>]*\bencoding\s*=\s*[\"']([A-Za-z0-9._-]+)[\"']", raw[:512], re.I)
    if m:
        encoding = m.group(1).decode("ascii")
    try:
        text = raw.decode(encoding, errors="replace")
    except LookupError:
        text = raw.decode("utf-8", errors="replace")
    text = re.sub(r"^\s*<\?xml[^>]*\?>", "", text, count=1, flags=re.I)
    return html.fromstring(text)


class EbookError(ValueError):
    pass


def _now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def _atomic_json(path: Path, obj: Any) -> None:
    tmp = path.with_name(path.name + ".tmp")
    tmp.write_text(json.dumps(obj, ensure_ascii=False), encoding="utf-8")
    os.replace(tmp, path)


def _local(tag: Any) -> str:
    return tag.rsplit("}", 1)[-1].lower() if isinstance(tag, str) else ""


def _decode(raw: bytes) -> str:
    for bom, enc in ((b"\xef\xbb\xbf", "utf-8-sig"), (b"\xff\xfe", "utf-16"), (b"\xfe\xff", "utf-16")):
        if raw.startswith(bom):
            return raw.decode(enc, errors="replace")
    m = re.search(br'charset\s*=\s*["\']?\s*([A-Za-z0-9_-]+)', raw[:8192], re.I)
    candidates = [m.group(1).decode("ascii")] if m else []
    candidates += ["utf-8", "gb18030", "big5"]
    for enc in candidates:
        try:
            return raw.decode(enc)
        except (UnicodeDecodeError, LookupError):
            continue
    return raw.decode("utf-8", errors="replace")


def _extension(data: bytes, hint: str = "") -> str:
    if data[:8] == b"\x89PNG\r\n\x1a\n":
        return ".png"
    if data[:3] == b"\xff\xd8\xff":
        return ".jpg"
    if data[:6] in (b"GIF87a", b"GIF89a"):
        return ".gif"
    if data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return ".webp"
    if data[:2] == b"BM":
        return ".bmp"
    ext = Path(hint).suffix.lower()
    if ext in _MIME:
        return ext
    test = html_lib.unescape(data[:500].decode("utf-8", errors="ignore")).lower()
    if "<svg" in test:
        return ".svg"
    return ".img"


class EbookLibrary:
    def __init__(self, root: str | Path):
        self.root = Path(root)
        self.root.mkdir(parents=True, exist_ok=True)
        self._lock = threading.RLock()
        self._chapter_cache: dict[str, dict[str, Any]] = {}
        self._chapter_order: list[str] = []

    def _dir(self, book_id: str) -> Path:
        if not re.fullmatch(r"[a-f0-9]{12}", book_id or ""):
            raise EbookError("电子书不存在")
        return self.root / book_id

    def _payload(self, book_id: str) -> dict[str, Any]:
        with self._lock:
            if book_id in self._chapter_cache:
                self._chapter_order.remove(book_id)
                self._chapter_order.append(book_id)
                return self._chapter_cache[book_id]
            p = self._dir(book_id) / "book.json"
            if not p.is_file():
                raise EbookError("电子书不存在")
            value = json.loads(p.read_text(encoding="utf-8"))
            self._chapter_cache[book_id] = value
            self._chapter_order.append(book_id)
            while len(self._chapter_order) > 5:
                old = self._chapter_order.pop(0)
                self._chapter_cache.pop(old, None)
            return value

    def _public(self, payload: dict[str, Any]) -> dict[str, Any]:
        out = {k: v for k, v in payload.items() if k != "chapters"}
        out["chapters"] = [{"index": i, "title": c.get("title", f"第 {i + 1} 节")} for i, c in enumerate(payload.get("chapters", []))]
        out["size_bytes"] = int(payload.get("size_bytes") or 0)
        return out

    def list_books(self) -> list[dict[str, Any]]:
        rows: list[dict[str, Any]] = []
        for p in self.root.glob("*/book.json"):
            try:
                data = self._payload(p.parent.name)
                rows.append(self._public(data))
            except Exception:
                continue
        return sorted(rows, key=lambda x: x.get("updated_at", ""), reverse=True)

    def get(self, book_id: str) -> dict[str, Any]:
        return self._public(self._payload(book_id))

    def chapter(self, book_id: str, index: int) -> dict[str, Any]:
        p = self._payload(book_id)
        chapters = p["chapters"]
        if index < 0 or index >= len(chapters):
            raise EbookError("章节超出范围")
        return {"book_id": book_id, "index": index, "count": len(chapters), "title": chapters[index].get("title", ""),
                "html": chapters[index].get("html", ""), "text": chapters[index].get("text", "")}

    def _asset_dir(self, book_id: str) -> Path:
        d = self._dir(book_id) / "assets"
        d.mkdir(parents=True, exist_ok=True)
        return d

    def _store_asset(self, book_id: str, data: bytes, hint: str = "") -> str:
        if not data or len(data) > 80 * 1024 * 1024:
            return ""
        ext = _extension(data, hint)
        name = hashlib.sha1(data).hexdigest()[:20] + ext
        target = self._asset_dir(book_id) / name
        if not target.exists():
            target.write_bytes(data)
        return name

    def _store_cover(self, book_id: str, data: bytes, hint: str = "") -> str:
        if not data:
            return ""
        ext = _extension(data, hint)
        if ext == ".img":
            ext = ".jpg"
        name = "cover" + ext
        (self._dir(book_id) / name).write_bytes(data)
        return name

    def asset(self, book_id: str, name: str) -> tuple[bytes, str]:
        if not re.fullmatch(r"[a-f0-9]{16,24}\.(png|jpg|jpeg|gif|webp|bmp|svg|avif|img)", name or ""):
            raise EbookError("资源不存在")
        p = self._asset_dir(book_id) / name
        if not p.is_file():
            raise EbookError("资源不存在")
        ext = p.suffix.lower()
        ct = _MIME.get(ext, mimetypes.guess_type(name)[0] or "application/octet-stream")
        return p.read_bytes(), ct

    def cover(self, book_id: str) -> tuple[bytes, str]:
        cover = self._payload(book_id).get("cover") or ""
        if not cover or not re.fullmatch(r"cover\.(png|jpg|jpeg|gif|webp|bmp|svg|avif)", cover):
            raise EbookError("没有封面")
        p = self._dir(book_id) / cover
        if not p.is_file():
            raise EbookError("没有封面")
        return p.read_bytes(), _MIME.get(p.suffix.lower(), "image/jpeg")

    def delete(self, book_id: str) -> bool:
        import shutil
        d = self._dir(book_id)
        if not (d / "book.json").is_file():
            return False
        with self._lock:
            self._chapter_cache.pop(book_id, None)
            try:
                self._chapter_order.remove(book_id)
            except ValueError:
                pass
            shutil.rmtree(d)
        return True

    def import_path(self, path: str | Path, display_name: str | None = None) -> dict[str, Any]:
        p = Path(path)
        if not p.is_file():
            raise EbookError("电子书文件不存在")
        return self._import(p.name, p.read_bytes(), display_name, source_path=str(p.resolve()))

    def import_bytes(self, name: str, data: bytes, display_name: str | None = None) -> dict[str, Any]:
        return self._import(name, data, display_name)

    def _import(self, name: str, data: bytes, display_name: str | None = None, source_path: str | None = None) -> dict[str, Any]:
        ext = Path(name).suffix.lower()
        if ext not in BOOK_EXTENSIONS:
            raise EbookError("暂不支持该电子书类型：" + ext)
        if not data or len(data) > 800 * 1024 * 1024:
            raise EbookError("电子书为空或超过 800 MB 上限")
        book_id = uuid4().hex[:12]
        d = self._dir(book_id)
        d.mkdir(parents=True, exist_ok=False)
        try:
            title, author, cover_data, chapters, cover_hint = self._parse(book_id, ext, data, Path(name).stem)
            if not chapters:
                raise EbookError("没有识别到可阅读的正文")
            cover = self._store_cover(book_id, cover_data, cover_hint) if cover_data else ""
            created = _now()
            payload = {"id": book_id, "title": title or Path(name).stem, "author": author or "未知作者",
                       "format": _FORMAT_LABELS.get(ext, ext.lstrip(".").upper()), "ext": ext, "filename": name,
                       "size_bytes": len(data), "created_at": created, "updated_at": created, "cover": cover,
                       "chapters": chapters}
            if source_path:
                payload["source_path"] = source_path
            (d / f"source{ext}").write_bytes(data)
            _atomic_json(d / "book.json", payload)
            return self._public(payload)
        except Exception:
            import shutil
            shutil.rmtree(d, ignore_errors=True)
            raise

    def _parse(self, book_id: str, ext: str, data: bytes, fallback: str) -> tuple[str, str, bytes | None, list[dict[str, str]], str]:
        if ext == ".epub":
            return self._parse_epub(book_id, data, fallback)
        if ext in (".fb2", ".fbz"):
            if ext == ".fbz":
                with zipfile.ZipFile(io.BytesIO(data)) as z:
                    names = [n for n in z.namelist() if n.lower().endswith(".fb2")]
                    if not names:
                        raise EbookError("FBZ 中没有 FB2 正文")
                    data = z.read(names[0])
            return self._parse_fb2(book_id, data, fallback)
        if ext in (".mobi", ".azw", ".azw3"):
            return self._parse_mobi(data, fallback)
        if ext == ".cbz":
            return self._parse_cbz(book_id, data, fallback)
        if ext in (".html", ".htm", ".xhtml"):
            raw = _decode(data)
            root = html.fromstring(raw)
            title = (root.xpath("string(//title)") or fallback).strip()
            body = root.find(".//body")
            if body is None:
                body = root
            return title, "", None, [{"title": "正文", "html": self._clean_fragment(book_id, body), "text": _text_of(body)}], ""
        text = _decode(data)
        if ext in (".md", ".markdown"):
            return self._parse_markdown(text, fallback)
        return self._parse_txt(text, fallback)

    # ------------------------------------------------------------------ cleaning
    def _clean_img_src(self, book_id: str, node: Any, resolver: Callable[[str], bytes | None] | None) -> None:
        src = node.get("src") or node.get("data-src") or node.get("{http://www.w3.org/1999/xlink}href") or ""
        if src.startswith(f"/api/ebooks/{book_id}/assets/"):
            return
        if not resolver or not src:
            node.drop_tree()
            return
        try:
            raw = resolver(src)
            if not raw:
                node.drop_tree()
                return
            name = self._store_asset(book_id, raw, src)
            if not name:
                node.drop_tree()
                return
            node.attrib.clear()
            node.set("src", f"/api/ebooks/{book_id}/assets/{name}")
            node.set("loading", "lazy")
            node.set("alt", "插图")
        except Exception:
            if node.getparent() is not None:
                node.drop_tree()

    def _clean_fragment(self, book_id: str, body: Any, resolver: Callable[[str], bytes | None] | None = None) -> str:
        for tag in list(body.iter()):
            if not isinstance(tag.tag, str):
                continue
            name = _local(tag.tag)
            if name in DROP:
                if tag is not body and tag.getparent() is not None:
                    tag.drop_tree()
                continue
            if name == "img" or name == "image":
                self._clean_img_src(book_id, tag, resolver)
                tag.tag = "img"
                continue
            if name not in _ALLOWED:
                if tag is not body and tag.getparent() is not None:
                    tag.drop_tag()
                continue
            tag.tag = name
            attrs = dict(tag.attrib)
            for k in list(tag.attrib):
                del tag.attrib[k]
            if name == "a":
                href = attrs.get("href", "")
                if re.match(r"^https?://", href, re.I):
                    tag.set("href", href)
                    tag.set("target", "_blank")
                    tag.set("rel", "noopener noreferrer")
            elif name in ("td", "th"):
                for k in ("colspan", "rowspan"):
                    if attrs.get(k, "").isdigit():
                        tag.set(k, attrs[k])
            if "style" in attrs:
                kept = []
                for part in attrs["style"].split(";"):
                    if ":" not in part:
                        continue
                    k, v = part.split(":", 1)
                    if k.strip().lower() in _STYLE_OK and not re.search(r"url\s*\(|expression|javascript", v, re.I):
                        kept.append(f"{k.strip().lower()}:{v.strip()[:60]}")
                if kept:
                    tag.set("style", ";".join(kept))
        parts: list[str] = []
        if body.text and body.text.strip():
            parts.append(html_lib.escape(body.text))
        for ch in body:
            if isinstance(ch.tag, str):
                parts.append(etree.tostring(ch, method="html", encoding="unicode", with_tail=True))
            elif ch.tail:
                parts.append(html_lib.escape(ch.tail))
        return "".join(parts).strip()

    def _parse_epub(self, book_id: str, data: bytes, fallback: str) -> tuple[str, str, bytes | None, list[dict[str, str]], str]:
        try:
            z = zipfile.ZipFile(io.BytesIO(data))
        except zipfile.BadZipFile as exc:
            raise EbookError("EPUB 文件包损坏") from exc
        with z:
            names = set(z.namelist())
            def read(name: str) -> bytes:
                if name not in names:
                    raise EbookError("EPUB 中缺少资源：" + name)
                return z.read(name)
            container_raw = read("META-INF/container.xml")
            try:
                container = etree.fromstring(container_raw)
            except etree.XMLSyntaxError as exc:
                if container_raw.lstrip()[:1] != b"<":
                    raise EbookError("该 EPUB 的容器已加密，或带有掌阅 / Adobe DRM 数字版权保护，当前仅支持无 DRM 的 EPUB") from exc
                # Some third-party EPUB packs wrap container.xml in comments or
                # BOMs; recover the OPF path with a tolerant HTML parser/regex
                # before rejecting the whole book.
                recovered = re.search(rb"full-path\s*=\s*[\"']([^\"']+)[\"']", container_raw)
                if recovered:
                    class _ContainerStub:
                        def xpath(self, _expr):
                            return [recovered.group(1).decode("utf-8", "replace")]
                    container = _ContainerStub()
                else:
                    raise EbookError("EPUB 容器清单损坏，无法定位 OPF") from exc
            rootfiles = container.xpath("//*[local-name()='rootfile']/@full-path")
            if not rootfiles:
                raise EbookError("EPUB 缺少 OPF 清单")
            opf_path = rootfiles[0]
            opf = etree.fromstring(read(opf_path))
            base = posixpath.dirname(opf_path)
            def resolve(href: str, start: str | None = None) -> str:
                path = unquote(urlsplit(href).path)
                if path.startswith("/"):
                    return path.lstrip("/")
                return posixpath.normpath(posixpath.join(start if start is not None else base, path)).lstrip("/")
            title_nodes = opf.xpath("//*[local-name()='metadata']/*[local-name()='title']")
            title = "".join(title_nodes[0].itertext()).strip() if title_nodes else fallback
            creators = ["".join(n.itertext()).strip() for n in opf.xpath("//*[local-name()='metadata']/*[local-name()='creator']")]
            author = " / ".join(x for x in creators if x)
            manifest: dict[str, dict[str, str]] = {}
            nav_path = ""
            ncx_path = ""
            cover_id = ""
            for item in opf.xpath("//*[local-name()='manifest']/*[local-name()='item']"):
                props = item.get("properties", "")
                info = {"href": item.get("href", ""), "path": resolve(item.get("href", "")), "type": item.get("media-type", ""), "props": props}
                manifest[item.get("id", "")] = info
                if "nav" in props.split():
                    nav_path = info["path"]
                if info["type"] == "application/x-dtbncx+xml":
                    ncx_path = info["path"]
                if "cover-image" in props.split():
                    cover_id = item.get("id", "")
            for meta in opf.xpath("//*[local-name()='metadata']/*[local-name()='meta']"):
                if meta.get("name") == "cover":
                    cover_id = meta.get("content", "")
            titles_by_path: dict[str, str] = {}
            # EPUB2 NCX
            if ncx_path and ncx_path in names:
                try:
                    ncx = etree.fromstring(read(ncx_path))
                    for pt in ncx.xpath("//*[local-name()='navPoint']"):
                        ts = pt.xpath("./*[local-name()='navLabel']/*[local-name()='text']")
                        cs = pt.xpath("./*[local-name()='content']/@src")
                        if ts and cs:
                            p = resolve(cs[0], posixpath.dirname(ncx_path))
                            titles_by_path.setdefault(p, " ".join("".join(ts[0].itertext()).split()))
                except Exception:
                    pass
            # EPUB3 navigation document
            if nav_path and nav_path in names:
                try:
                    navroot = _html_root(read(nav_path))
                    for a in navroot.xpath("//nav//a[@href]"):
                        txt = " ".join(a.text_content().split())
                        if txt:
                            titles_by_path.setdefault(resolve(a.get("href", ""), posixpath.dirname(nav_path)), txt)
                except Exception:
                    pass
            chapters: list[dict[str, str]] = []
            spine = opf.xpath("//*[local-name()='spine']/*[local-name()='itemref']")
            for ref in spine:
                item = manifest.get(ref.get("idref", ""))
                if not item or item["path"] not in names or item["type"] not in ("application/xhtml+xml", "text/html", "application/xml", ""):
                    continue
                if item.get("props") and "nav" in item.get("props", "").split():
                    continue
                raw = read(item["path"])
                try:
                    root = _html_root(raw)
                except Exception:
                    continue
                body = root.find(".//body")
                if body is None:
                    body = root
                chap_dir = posixpath.dirname(item["path"])
                def resolver(src: str, chap_dir: str = chap_dir) -> bytes | None:
                    if src.startswith("data:"):
                        try:
                            return base64.b64decode(src.split(",", 1)[1])
                        except Exception:
                            return None
                    p = resolve(src, chap_dir)
                    return z.read(p) if p in names else None
                h = body.xpath(".//*[self::h1 or self::h2 or self::h3 or self::h4]")
                heading = " ".join(h[0].text_content().split()) if h else ""
                ct = titles_by_path.get(item["path"], "")
                if not ct:
                    for k, v in titles_by_path.items():
                        if k.split("#")[0] == item["path"]:
                            ct = v
                            break
                ch_title = ct or heading or f"第 {len(chapters) + 1} 章"
                content = self._clean_fragment(book_id, body, resolver)
                plain = _text_of(body)
                if content and (plain or "<img" in content):
                    chapters.append({"title": ch_title[:120], "html": content, "text": plain[:5000]})
            cover_data = None
            cover_hint = ""
            if cover_id and cover_id in manifest:
                ci = manifest[cover_id]
                if ci["path"] not in names:
                    ci = next((v for k, v in manifest.items() if k == cover_id), ci)
                if ci["path"] in names:
                    cover_data = z.read(ci["path"])
                    cover_hint = ci["path"]
            if not cover_data:
                for k, v in manifest.items():
                    if "cover" in k.lower() and v["path"] in names and v["type"].startswith("image/"):
                        cover_data = z.read(v["path"])
                        cover_hint = v["path"]
                        break
            return title, author, cover_data, chapters, cover_hint

    # ------------------------------------------------------------------ FictionBook
    def _parse_fb2(self, book_id: str, data: bytes, fallback: str) -> tuple[str, str, bytes | None, list[dict[str, str]], str]:
        try:
            root = etree.fromstring(data)
        except etree.XMLSyntaxError as exc:
            raise EbookError("FB2  XML 解析失败") from exc
        bins: dict[str, bytes] = {}
        for b in root.xpath("//*[local-name()='binary']"):
            try:
                bins[b.get("id", "")] = base64.b64decode("".join((b.text or "").split()))
            except Exception:
                pass
        title_nodes = root.xpath("//*[local-name()='title-info']/*[local-name()='book-title']")
        title = " ".join("".join(title_nodes[0].itertext()).split()) if title_nodes else fallback
        authors = []
        for a in root.xpath("//*[local-name()='title-info']/*[local-name()='author']"):
            authors.append(" ".join("".join(x for x in (
                "".join(n.itertext()).strip() for n in a if _local(n.tag) in ("first-name", "middle-name", "last-name", "nickname"))).split()))
        author = ", ".join(x for x in authors if x)
        def resolver(src: str) -> bytes | None:
            return bins.get(src.lstrip("#"))
        def inline(node: Any) -> str:
            out = [html_lib.escape(node.text or "")]
            for ch in node:
                tag = _local(ch.tag)
                inner = inline(ch) if tag not in ("image",) else ""
                if tag == "image":
                    ref = ch.get("{http://www.w3.org/1999/xlink}href") or ch.get("href") or ""
                    raw = resolver(ref)
                    if raw:
                        name = self._store_asset(book_id, raw, ref)
                        out.append(f'<img src="/api/ebooks/{book_id}/assets/{name}" alt="插图" loading="lazy">')
                elif tag in ("emphasis", "i"):
                    out.append(f"<em>{inner}</em>")
                elif tag in ("strong", "b"):
                    out.append(f"<strong>{inner}</strong>")
                elif tag == "strikethrough":
                    out.append(f"<s>{inner}</s>")
                elif tag == "code":
                    out.append(f"<code>{inner}</code>")
                elif tag == "sub":
                    out.append(f"<sub>{inner}</sub>")
                elif tag == "sup":
                    out.append(f"<sup>{inner}</sup>")
                elif tag == "a":
                    out.append(f"<span>{inner}</span>")
                else:
                    out.append(inner)
                out.append(html_lib.escape(ch.tail or ""))
            return "".join(out)
        def section(node: Any, level: int) -> tuple[str, str]:
            head = ""
            bodies: list[str] = []
            for ch in node:
                tag = _local(ch.tag)
                if tag == "title":
                    txt = " ".join("".join(ch.itertext()).split())
                    if txt and not head:
                        head = txt
                        bodies.append(f"<h{min(6, level + 1)}>{html_lib.escape(txt)}</h{min(6, level + 1)}>")
                elif tag == "section":
                    subhead, subhtml = section(ch, level + 1)
                    bodies.append(subhtml)
                    if subhead and not head:
                        head = subhead
                elif tag in ("p", "subtitle"):
                    bodies.append(f"<p>{inline(ch)}</p>")
                elif tag in ("epigraph", "cite", "annotation"):
                    bodies.append(f'<blockquote class="fb-quote">{"".join(inline(p) + "<br>" for p in ([ch] if _local(ch.tag) == "p" else ch))}</blockquote>')
                elif tag in ("poem",):
                    for st in ch:
                        if _local(st.tag) == "stanza":
                            bodies.append("<blockquote class='fb-quote'>" + "".join(f"<p>{inline(v)}</p>" for v in st if _local(v.tag) == "v") + "</blockquote>")
                        elif _local(st.tag) == "title":
                            bodies.append(f"<h3>{''.join(st.itertext())}</h3>")
                        elif _local(st.tag) == "v":
                            bodies.append(f"<p>{inline(st)}</p>")
                elif tag == "table":
                    rows = []
                    for tr in ch.xpath(".//*[local-name()='tr']"):
                        rows.append("<tr>" + "".join(f"<td>{inline(c)}</td>" for c in tr if _local(c.tag) in ("td", "th")) + "</tr>")
                    bodies.append("<table>" + "".join(rows) + "</table>")
                elif tag == "image":
                    bodies.append(inline(_dummy_wrap(ch)) if False else "")
                    ref = ch.get("{http://www.w3.org/1999/xlink}href") or ch.get("href") or ""
                    raw = resolver(ref)
                    if raw:
                        name = self._store_asset(book_id, raw, ref)
                        bodies.append(f'<img src="/api/ebooks/{book_id}/assets/{name}" alt="插图" loading="lazy">')
                elif tag == "empty-line":
                    bodies.append("<br>")
            return head, "".join(bodies)
        chapters: list[dict[str, str]] = []
        for body in root.xpath("//*[local-name()='body']"):
            sections = [x for x in body if _local(x.tag) == "section"]
            if not sections:
                html_part = "".join(f"<p>{inline(x)}</p>" for x in body if _local(x.tag) == "p")
                if html_part:
                    chapters.append({"title": "正文", "html": html_part, "text": _text_of_html(html_part)[:5000]})
            for sec in sections:
                head, html_part = section(sec, 0)
                if html_part.strip():
                    chapters.append({"title": (head or f"第 {len(chapters) + 1} 章")[:120], "html": html_part, "text": _text_of_html(html_part)[:5000]})
        cover_data = None
        cover_hint = ""
        for img in root.xpath("//*[local-name()='coverpage']//*[local-name()='image']"):
            ref = img.get("{http://www.w3.org/1999/xlink}href") or img.get("href") or ""
            if ref.lstrip("#") in bins:
                cover_data = bins[ref.lstrip("#")]
                cover_hint = ref
                break
        return title, author, cover_data, chapters, cover_hint

    # ------------------------------------------------------------------ Markdown / TXT
    def _parse_markdown(self, text: str, fallback: str) -> tuple[str, str, bytes | None, list[dict[str, str]], str]:
        text = text.replace("\r\n", "\n").replace("\r", "\n")
        title = ""
        m = re.search(r"^#\s+(.+)$", text, re.M)
        if m:
            title = m.group(1).strip()
        # Split on real ATX headings outside fenced code blocks.  An empty
        # title heading followed immediately by a child heading is dropped,
        # while a title with lead-in text remains its own chapter.
        raw: list[tuple[str | None, list[str]]] = []
        current_title: str | None = None
        buf: list[str] = []
        in_fence = False
        for line in text.split("\n"):
            if re.match(r"^\s*```", line):
                in_fence = not in_fence
            hm = None if in_fence else re.match(r"^(#{1,2})\s+(.+?)\s*#*$", line)
            if hm:
                if current_title is not None or any(x.strip() for x in buf):
                    raw.append((current_title, buf))
                current_title = hm.group(2).strip()
                buf = []
            else:
                buf.append(line)
        if current_title is not None or any(x.strip() for x in buf):
            raw.append((current_title, buf))
        chunks = [(ttl or title or "全文", "\n".join(lines).strip())
                  for ttl, lines in raw if any(x.strip() for x in lines) or ttl]
        # Preserve headings without body (useful as an outline entry), but
        # avoid a leading empty book-title heading duplicating the book name.
        chunks = [(ttl, src) for ttl, src in chunks if src.strip()]
        if not chunks:
            chunks = [(title or "全文", text.strip())]
        chapters = []
        for i, (ttl, src) in enumerate(chunks):
            h = _markdown_to_html(src)
            chapters.append({"title": (ttl or f"第 {i + 1} 节")[:120], "html": h, "text": _text_of_html(h)[:5000]})
        return title or fallback, "", None, chapters, ""

    def _parse_txt(self, text: str, fallback: str) -> tuple[str, str, bytes | None, list[dict[str, str]], str]:
        text = text.replace("\r\n", "\n").replace("\r", "\n").lstrip("\ufeff")
        lines = text.split("\n")
        marks: list[tuple[int, str]] = []
        for i, line in enumerate(lines):
            s = line.strip()
            if s and len(s) <= 64 and _HEADING.match(s):
                marks.append((i, s))
        chunks: list[tuple[str, str]] = []
        if len(marks) >= 2:
            if any(x.strip() for x in lines[:marks[0][0]]):
                chunks.append(("卷首", "\n".join(lines[:marks[0][0]])))
            for j, (i, title) in enumerate(marks):
                end = marks[j + 1][0] if j + 1 < len(marks) else len(lines)
                chunks.append((title, "\n".join(lines[i + 1:end])))
        else:
            current: list[str] = []
            size = 0
            part = 1
            for line in lines:
                current.append(line)
                size += len(line) + 1
                if size >= 10000 and (not line.strip() or line.rstrip().endswith(("。", "！", "？", ".", "!", "?"))):
                    chunks.append((f"第 {part} 节", "\n".join(current)))
                    current, size, part = [], 0, part + 1
            if current and any(x.strip() for x in current):
                chunks.append((f"第 {part} 节", "\n".join(current)))
        if not chunks and text.strip():
            chunks = [("全文", text)]
        chapters: list[dict[str, str]] = []
        for ttl, src in chunks:
            paras = [p.strip() for p in re.split(r"\n\s*\n", src.strip()) if p.strip()]
            if len(paras) <= 1:
                paras = [p.strip() for p in src.splitlines() if p.strip()]
            h = "".join(f"<p>{html_lib.escape(p)}</p>" for p in paras)
            chapters.append({"title": (ttl or "正文")[:120], "html": h, "text": re.sub(r"\s+", " ", src).strip()[:5000]})
        title = marks[0][1] if len(marks) == 1 else fallback
        return title, "", None, chapters, ""

    # ------------------------------------------------------------------ MOBI / AZW
    def _parse_mobi(self, data: bytes, fallback: str) -> tuple[str, str, bytes | None, list[dict[str, str]], str]:
        if len(data) < 100 or data[60:68] != b"BOOKMOBI":
            raise EbookError("不是有效的 MOBI/AZW 文件")
        n = struct.unpack(">H", data[76:78])[0]
        if n < 2:
            raise EbookError("MOBI 记录表不完整")
        recs = []
        for i in range(n):
            off = 78 + i * 8
            if off + 8 > len(data):
                break
            a, _attr = struct.unpack(">II", data[off:off + 8])
            recs.append(a)
        recs.append(len(data))
        def rec(i: int) -> bytes:
            if i < 0 or i + 1 >= len(recs):
                return b""
            return data[recs[i]:recs[i + 1]]
        r0 = rec(0)
        if len(r0) < 16:
            raise EbookError("MOBI 文件头损坏")
        # PalmDOC record 0: compression, unused, text length, record count,
        # record size, encryption type.  The struct is 14 bytes; slicing 16
        # bytes here made every real-world MOBI/AZW3 fail with struct.error.
        comp, _unused, text_len, text_count, _rsize, encryption = struct.unpack(">HHIHHH", r0[:14])
        if encryption:
            raise EbookError("该电子书带有 DRM 加密，暂不支持解密阅读")
        huff_decoder = None
        if comp == 17480:
            # HUFF/CDIC is used by many KF8/AZW3 files.  The decoder is adapted
            # from the MIT-licensed bookport palm.py (see THIRD_PARTY_NOTICES).
            try:
                huff_offset, huff_count = struct.unpack(">II", r0[112:120])
                if huff_count < 1 or huff_offset < 1 or huff_offset + huff_count > n - 1:
                    raise ValueError("HUFF/CDIC 记录索引越界")
                huff_decoder = _HuffCdic(rec(huff_offset), [rec(huff_offset + j) for j in range(1, huff_count)])
            except Exception as exc:
                raise EbookError("MOBI 的 HUFF/CDIC 压缩字典损坏：" + str(exc)[:100]) from exc
        elif comp not in (1, 2):
            raise EbookError("该 MOBI 变体使用了未识别的压缩格式，请先转换为 EPUB 或 TXT")
        enc_code = struct.unpack(">I", r0[28:32])[0] if len(r0) >= 32 else 65001
        encoding = {1252: "cp1252", 0: "cp1252", 65001: "utf-8", 936: "gbk", 950: "big5", 932: "cp932", 949: "cp949"}.get(enc_code, "utf-8")
        title = fallback
        author = ""
        try:
            noff, nlen = struct.unpack(">II", r0[84:92])
            if 0 < noff < len(r0) and nlen < 4096:
                title = r0[noff:noff + nlen].decode(encoding, errors="replace").strip() or fallback
        except Exception:
            pass
        try:
            if r0[16:20] == b"MOBI":
                hlen = struct.unpack(">I", r0[20:24])[0]
                exth_flags = struct.unpack(">I", r0[128:132])[0]
                if exth_flags & 0x40:
                    p = 16 + hlen
                    if r0[p:p + 4] == b"EXTH":
                        count = struct.unpack(">I", r0[p + 8:p + 12])[0]
                        q = p + 12
                        for _ in range(min(count, 500)):
                            typ, ln = struct.unpack(">II", r0[q:q + 8])
                            val = r0[q + 8:q + ln]
                            if typ == 100 and not author:
                                author = val.decode(encoding, errors="replace").strip()
                            if typ == 503 and len(val) > 0:
                                title = val.decode(encoding, errors="replace").strip() or title
                            q += ln
                            if q + 8 > len(r0) or ln < 8:
                                break
        except Exception:
            pass
        extra = struct.unpack(">H", r0[242:244])[0] if len(r0) >= 244 else 0
        trailing_flags = extra >> 1
        parts: list[bytes] = []
        for i in range(1, min(text_count, n - 1) + 1):
            raw = rec(i)
            if trailing_flags:
                trailing = _mobi_trailing_size(raw, trailing_flags)
                if 0 < trailing < len(raw):
                    raw = raw[:-trailing]
            try:
                if comp == 1:
                    parts.append(raw)
                elif comp == 2:
                    parts.append(_palmdoc(raw))
                else:
                    parts.append(huff_decoder.decompress(raw))
            except Exception:
                parts.append(raw)
            if sum(len(x) for x in parts) >= text_len > 0:
                break
        rawtext = b"".join(parts)
        text = rawtext.decode(encoding, errors="replace").replace("\x00", "")
        if not text.strip():
            raise EbookError("MOBI 未提取到正文")
        # Page breaks delimit chapters in most Kindle books.
        segs = re.split(r"<mbp:pagebreak\s*/?>|<\?xml[^>]*\?>|<html[^>]*>|</html>|<body[^>]*>|</body>", text, flags=re.I)
        chapters: list[dict[str, str]] = []
        for seg in segs:
            if not seg or not re.sub(r"<[^>]+>", "", seg).strip() and "<img" not in seg.lower():
                continue
            try:
                wrapper = html.fromstring("<div>" + seg + "</div>")
            except Exception:
                wrapper = html.fromstring("<div>" + html_lib.escape(seg) + "</div>")
            h = wrapper.xpath(".//*[self::h1 or self::h2 or self::h3]")
            heading = " ".join(h[0].text_content().split()) if h else ""
            content = self._clean_fragment("", wrapper)
            plain = _text_of(wrapper)
            if content and plain.strip():
                chapters.append({"title": (heading or plain[:24] or f"第 {len(chapters) + 1} 章")[:120], "html": content, "text": plain[:5000]})
        if not chapters:
            chapters = [{"title": title, "html": "".join(f"<p>{html_lib.escape(x)}</p>" for x in re.split(r"\n+", text) if x.strip()), "text": text[:5000]}]
        return title, author, None, chapters, ""

    # ------------------------------------------------------------------ CBZ comics
    def _parse_cbz(self, book_id: str, data: bytes, fallback: str) -> tuple[str, str, bytes | None, list[dict[str, str]], str]:
        try:
            z = zipfile.ZipFile(io.BytesIO(data))
        except zipfile.BadZipFile as exc:
            raise EbookError("CBZ 漫画包损坏") from exc
        with z:
            files = sorted([n for n in z.namelist() if not n.endswith("/") and Path(n).suffix.lower() in (".jpg", ".jpeg", ".png", ".webp", ".gif", ".bmp", ".avif")], key=_natural_key)
            if not files:
                raise EbookError("CBZ 中没有图片页")
            cover_data = z.read(files[0])
            cover_hint = files[0]
            chunks: list[tuple[str, list[str]]] = []
            # Pack pages in groups of 12 so one chapter is a comfortable scroll.
            for i in range(0, len(files), 12):
                chunks.append((f"第 {i // 12 + 1} 卷 · 图 {i + 1}–{min(i + 12, len(files))}", files[i:i + 12]))
            chapters = []
            for ttl, group in chunks:
                imgs = []
                for name in group:
                    stored = self._store_asset(book_id, z.read(name), name)
                    imgs.append(f'<img src="/api/ebooks/{book_id}/assets/{stored}" alt="{html_lib.escape(Path(name).stem)}" loading="lazy">')
                h = '<div class="comic-strip">' + "".join(imgs) + "</div>"
                chapters.append({"title": ttl, "html": h, "text": "（图像页）"})
            return fallback, "", cover_data, chapters, cover_hint


def _natural_key(s: str) -> list[Any]:
    return [int(t) if t.isdigit() else t.lower() for t in re.split(r"(\d+)", s)]


def _text_of(body: Any) -> str:
    try:
        return re.sub(r"[ \t]+", " ", " ".join(body.text_content().split()))
    except Exception:
        return ""


def _text_of_html(fragment: str) -> str:
    try:
        return " ".join(html.fromstring("<div>" + fragment + "</div>").text_content().split())
    except Exception:
        return re.sub(r"<[^>]+>", " ", fragment)


def _md_inline(s: str) -> str:
    out = html_lib.escape(s)
    out = re.sub(r"`([^`]+)`", r"<code>\1</code>", out)
    out = re.sub(r"\*\*([^*]+)\*\*", r"<strong>\1</strong>", out)
    out = re.sub(r"(?<!\*)\*([^*]+)\*(?!\*)", r"<em>\1</em>", out)
    out = re.sub(r"~~([^~]+)~~", r"<del>\1</del>", out)
    out = re.sub(r"!\[([^\]]*)\]\((https?://[^)\s]+)\)", r'<img alt="\1" src="\2">', out)
    out = re.sub(r"\[([^\]]+)\]\((https?://[^)\s]+)\)", r'<a href="\2" target="_blank" rel="noopener">\1</a>', out)
    return out


def _markdown_to_html(md: str) -> str:
    lines = md.replace("\r", "").split("\n")
    out: list[str] = []
    i = 0
    in_code = False
    code: list[str] = []
    list_tag = ""
    para: list[str] = []
    def flush() -> None:
        nonlocal para
        if para:
            out.append("<p>" + "<br>".join(_md_inline(x) for x in para) + "</p>")
            para = []
    def close_list() -> None:
        nonlocal list_tag
        if list_tag:
            out.append(f"</{list_tag}>")
            list_tag = ""
    while i < len(lines):
        line = lines[i]
        if re.match(r"^\s*```", line):
            flush(); close_list()
            if in_code:
                out.append("<pre><code>" + html_lib.escape("\n".join(code)) + "</code></pre>")
                code = []
            in_code = not in_code
            i += 1
            continue
        if in_code:
            code.append(line); i += 1; continue
        if not line.strip():
            flush(); close_list(); i += 1; continue
        hm = re.match(r"^(#{1,6})\s+(.+?)\s*#*$", line)
        if hm:
            flush(); close_list()
            lev = len(hm.group(1))
            out.append(f"<h{lev}>{_md_inline(hm.group(2))}</h{lev}>"); i += 1; continue
        if re.match(r"^\s*([-*_])(\s*\1){2,}\s*$", line):
            flush(); close_list(); out.append("<hr>"); i += 1; continue
        if line.startswith(">"):
            flush(); close_list()
            q = []
            while i < len(lines) and lines[i].startswith(">"):
                q.append(_md_inline(lines[i][1:].strip())); i += 1
            out.append("<blockquote>" + "<br>".join(q) + "</blockquote>"); continue
        lm = re.match(r"^\s*([-+*])\s+(.+)$", line)
        om = re.match(r"^\s*(\d+)[.)]\s+(.+)$", line)
        if lm or om:
            flush()
            tag = "ol" if om else "ul"
            if list_tag != tag:
                close_list(); out.append(f"<{tag}>"); list_tag = tag
            out.append("<li>" + _md_inline((om or lm).group(2)) + "</li>"); i += 1; continue
        flush(); close_list(); para.append(line.strip()); i += 1
    flush(); close_list()
    if in_code:
        out.append("<pre><code>" + html_lib.escape("\n".join(code)) + "</code></pre>")
    return "".join(out)


class _HuffCdic:
    """Mobipocket HUFF/CDIC decompressor.

    Adapted with appreciation from bookport ``palm.py`` (MIT License,
    Copyright (c) 2026 Pure Tech, https://github.com/crisptech/bookport),
    itself informed by the public MobileRead format description.  Only the
    read/decompress half is needed here; records larger than 1 MB are rejected
    to keep malformed files from exhausting memory.
    """

    RECORD_LIMIT = 1024 * 1024

    def __init__(self, huff: bytes, cdics: list[bytes]):
        if len(huff) < 24 or huff[:4] != b"HUFF":
            raise ValueError("HUFF 记录头无效")
        off1, off2 = struct.unpack(">II", huff[8:16])
        if off1 + 1024 > len(huff) or off2 + 256 > len(huff):
            raise ValueError("HUFF 表偏移越界")
        self.dict1: list[tuple[int, int, int]] = []
        for value in struct.unpack(">256I", huff[off1:off1 + 1024]):
            codelen, term, maxcode = value & 0x1F, value & 0x80, value >> 8
            if codelen == 0:
                raise ValueError("HUFF 码长为 0")
            self.dict1.append((codelen, term, ((maxcode + 1) << (32 - codelen)) - 1))
        table = struct.unpack(">64I", huff[off2:off2 + 256])
        self.mincode = [0] * 33
        self.maxcode = [0] * 33
        for codelen in range(1, 33):
            self.mincode[codelen] = table[(codelen - 1) * 2] << (32 - codelen)
            self.maxcode[codelen] = ((table[(codelen - 1) * 2 + 1] + 1) << (32 - codelen)) - 1
        self.dictionary: list[list[Any]] = []
        for cdic in cdics:
            if len(cdic) < 16 or cdic[:4] != b"CDIC":
                raise ValueError("CDIC 记录头无效")
            phrases, bits = struct.unpack(">II", cdic[8:16])
            count = min(1 << bits, phrases - len(self.dictionary))
            if count <= 0 or 16 + count * 2 > len(cdic):
                raise ValueError("CDIC 短语数量无效")
            offsets = struct.unpack(f">{count}H", cdic[16:16 + count * 2])
            for off in offsets:
                if 16 + off + 2 > len(cdic):
                    raise ValueError("CDIC 短语偏移越界")
                blen = struct.unpack(">H", cdic[16 + off:18 + off])[0]
                start, end = 18 + off, 18 + off + (blen & 0x7FFF)
                if end > len(cdic):
                    raise ValueError("CDIC 短语内容越界")
                self.dictionary.append([cdic[start:end], bool(blen & 0x8000)])

    def decompress(self, data: bytes, depth: int = 0) -> bytes:
        if depth > 32:
            raise ValueError("HUFF/CDIC 递归层级过深")
        bitsleft = len(data) * 8
        padded = data + b"\0" * 8
        pos, n = 0, 32
        x = struct.unpack(">Q", padded[0:8])[0]
        out = bytearray()
        dict1, mincode, maxcode_t, dictionary = self.dict1, self.mincode, self.maxcode, self.dictionary
        while True:
            if n <= 0:
                pos += 4
                x = struct.unpack(">Q", padded[pos:pos + 8])[0]
                n += 32
            code = (x >> n) & 0xFFFFFFFF
            codelen, term, maxcode = dict1[code >> 24]
            if not term:
                while codelen < 32 and code < mincode[codelen]:
                    codelen += 1
                maxcode = maxcode_t[codelen]
            n -= codelen
            bitsleft -= codelen
            if bitsleft < 0:
                break
            idx = (maxcode - code) >> (32 - codelen)
            if idx < 0 or idx >= len(dictionary):
                raise ValueError("HUFF 码超出字典范围")
            entry = dictionary[idx]
            piece = entry[0]
            if not entry[1]:
                piece = self.decompress(piece, depth + 1)
                entry[0], entry[1] = piece, True
            out += piece
            if len(out) > self.RECORD_LIMIT:
                raise ValueError("HUFF/CDIC 单条记录展开超过 1 MB")
        return bytes(out)


def _palmdoc(data: bytes) -> bytes:
    out = bytearray()
    i = 0
    n = len(data)
    while i < n:
        c = data[i]; i += 1
        if c == 0:
            if i < n:
                out.append(data[i]); i += 1
        elif c <= 8:
            out.extend(data[i:i + c]); i += c
        elif c <= 0x7F:
            out.append(c)
        elif c <= 0xBF:
            if i >= n:
                break
            pair = (c << 8) | data[i]; i += 1
            dist = (pair >> 3) & 0x7FF
            length = (pair & 7) + 3
            if dist <= 0 or dist > len(out):
                continue
            for _ in range(length):
                out.append(out[-dist])
        else:
            out.append(32)
            out.append(c ^ 0x80)
    return bytes(out)


def _mobi_trailing_size(record: bytes, flags: int) -> int:
    size = 0
    flags = flags & 0x7FFF
    p = 0
    while flags:
        if flags & 1:
            shift = 0
            value = 0
            while p < len(record):
                b = record[p]; p += 1
                value |= (b & 0x7F) << shift
                if not (b & 0x80):
                    break
                shift += 7
            size += value
        flags >>= 1
    return size
