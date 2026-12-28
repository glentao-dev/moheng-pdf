"""文档会话、不可变版本、撤销与输出路径。

所有编辑都作用于 ``docs/<id>/working.pdf``。原稿另存不改；版本目录中的快照
只增不改。界面、HTTP API 与 CLI 共用这里的状态机，避免某个功能“另起炉灶”。
"""
from __future__ import annotations

from contextlib import contextmanager
from copy import deepcopy
from datetime import datetime, timezone
from hashlib import sha256
from pathlib import Path
from threading import RLock
from typing import Any, Callable
from uuid import uuid4
import json
import os
import re
import shutil
import sys
import tempfile
import time

import pymupdf as fitz


class DocumentError(RuntimeError):
    """可以直接展示给用户的文档错误。"""


def utcnow() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def file_hash(path: Path) -> str:
    h = sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()


def safe_name(name: str, fallback: str = "document.pdf") -> str:
    name = Path((name or "").replace("\\", "/")).name.strip().replace("\x00", "")
    name = re.sub(r'[<>:"/\\|?*\x00-\x1f]', "_", name).rstrip(". ")
    return name[:120] or fallback


def atomic_json(path: Path, value: Any) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(path.suffix + f".{uuid4().hex}.tmp")
    tmp.write_text(json.dumps(value, ensure_ascii=False, indent=2), encoding="utf-8")
    os.replace(tmp, path)


def _replace_when_unlocked(src: Path, dst: Path, timeout: float = 4.0) -> None:
    """Windows: a page render may briefly hold ``dst`` open. Retry the atomic
    swap for a few seconds instead of failing a user edit with WinError 5/32."""
    deadline = time.monotonic() + timeout
    while True:
        try:
            os.replace(src, dst)
            return
        except PermissionError:
            if os.name != "nt" or time.monotonic() >= deadline:
                raise
            time.sleep(0.04)


def _directory_writable(path: Path) -> bool:
    """实际创建并删除探针文件，不能只信 mkdir(exist_ok=True)。"""
    try:
        path.mkdir(parents=True, exist_ok=True)
        probe = path / f".mohpdf-write-{os.getpid()}-{uuid4().hex[:8]}.tmp"
        probe.write_bytes(b"ok")
        probe.unlink(missing_ok=True)
        return True
    except OSError:
        return False


def data_dir_candidates() -> list[Path]:
    """按优先级返回可写数据目录候选（便携包被低完整性进程启动时自动回退到包内）。"""
    out: list[Path] = []
    if sys.platform == "darwin":
        out.append(Path.home() / "Library" / "Application Support" / "MohPDF" / "v5")
    base = os.environ.get("LOCALAPPDATA") or os.environ.get("XDG_DATA_HOME")
    if base:
        out.append(Path(base) / "MohPDF" / "v5")
    if sys.platform != "darwin":
        out.append(Path(os.environ.get("XDG_DATA_HOME") or (Path.home() / ".local" / "share")) / "mohpdf" / "v5")
    out.append(Path.home() / ".mohpdf-v5")
    packaged = os.environ.get("MOHPDF_HOME") or os.environ.get("MOHPDF_APP_DIR")
    if packaged:
        # 便携 ZIP 被 Windows 附件/低完整性目录继承标签时，子进程可能无权写
        # 已存在的 AppData 目录，但解压目录本身可写；优先保持数据跟随便携包。
        out.append(Path(packaged) / "runtime-data")
    out.append(Path(tempfile.gettempdir()) / "MohPDF-v5")
    return out


def default_data_dir() -> Path:
    override = (os.environ.get("MOHPDF_V5_DATA") or os.environ.get("MOHPDF_V2_DATA") or "").strip()
    if override:
        return Path(override)
    candidates = data_dir_candidates()
    for candidate in candidates:
        if _directory_writable(candidate):
            return candidate
    return candidates[-1]


class DocumentStore:
    def __init__(self, root: str | Path | None = None):
        self.root = Path(root) if root else default_data_dir()
        self.docs_dir = self.root / "docs"
        self.exports_dir = self.root / "exports"
        self.uploads_dir = self.root / "uploads"
        for p in (self.docs_dir, self.exports_dir, self.uploads_dir):
            p.mkdir(parents=True, exist_ok=True)
        self.lock = RLock()

    # ------------------------------------------------------------------ 基础
    def _dir(self, doc_id: str) -> Path:
        if not re.fullmatch(r"[a-f0-9]{12}", doc_id or ""):
            raise DocumentError("无效的文档编号")
        return self.docs_dir / doc_id

    def _meta_path(self, doc_id: str) -> Path:
        return self._dir(doc_id) / "doc.json"

    def meta(self, doc_id: str) -> dict:
        p = self._meta_path(doc_id)
        if not p.exists():
            raise DocumentError("文档不存在，可能已被关闭")
        return json.loads(p.read_text(encoding="utf-8"))

    def _write(self, doc: dict) -> dict:
        atomic_json(self._meta_path(doc["id"]), doc)
        return doc

    def working(self, doc_id: str) -> Path:
        p = self._dir(doc_id) / "working.pdf"
        if not p.exists():
            raise DocumentError("工作副本缺失")
        return p

    def _version_path(self, doc: dict, rel: str) -> Path:
        base = self._dir(doc["id"]).resolve()
        p = (base / rel).resolve()
        if base not in p.parents:
            raise DocumentError("版本路径越界")
        return p

    @staticmethod
    def open_pdf(path: str | Path, password: str | None = None):
        try:
            doc = fitz.open(str(path))
        except Exception as exc:
            raise DocumentError(f"无法打开 PDF：{exc}") from exc
        if doc.needs_pass and not doc.authenticate(password or ""):
            doc.close()
            raise DocumentError("文档受密码保护；请先使用密码解锁副本或提供密码")
        return doc

    # ------------------------------------------------------------------ 打开
    def create_blank(self, title: str = "未命名文档", size: str = "A4") -> dict:
        """在当前会话存储里新建空白 PDF，随后与打开的文件走同一套版本流程。"""
        sizes = {"A4": (595, 842), "A3": (842, 1191), "LETTER": (612, 792),
                 "LANDSCAPE": (842, 595)}
        width, height = sizes.get((size or "A4").upper(), sizes["A4"])
        doc = fitz.open()
        doc.new_page(width=width, height=height)
        tmp = self.uploads_dir / f"blank-{uuid4().hex[:12]}.pdf"
        doc.save(str(tmp), garbage=3, deflate=True)
        doc.close()
        try:
            name = safe_name(title, "未命名文档")
            if not name.lower().endswith(".pdf"):
                name += ".pdf"
            return self.open_external(tmp, title=name)
        finally:
            tmp.unlink(missing_ok=True)

    def upload_bytes(self, name: str, data: bytes) -> Path:
        clean = safe_name(name)
        folder = self.uploads_dir / uuid4().hex[:12]
        folder.mkdir(parents=True, exist_ok=True)
        path = folder / clean
        path.write_bytes(data)
        return path

    def open_external(self, path: str | Path, title: str | None = None, password: str | None = None) -> dict:
        src = Path(path)
        if not src.is_file():
            raise DocumentError("找不到要打开的文件")
        doc = self.open_pdf(src, password)
        pages = doc.page_count
        doc.close()
        if pages < 1:
            raise DocumentError("文档没有页面")
        with self.lock:
            doc_id = uuid4().hex[:12]
            folder = self._dir(doc_id)
            (folder / "versions").mkdir(parents=True, exist_ok=True)
            (folder / "undo").mkdir(exist_ok=True)
            working = folder / "working.pdf"
            shutil.copy2(src, working)
            v1 = folder / "versions" / "v0001.pdf"
            shutil.copy2(src, v1)
            now = utcnow()
            meta = {
                "schema": 2, "id": doc_id, "title": title or src.name,
                "original_name": src.name, "original_path": str(src.resolve()),
                "created_at": now, "updated_at": now, "opened_at": now,
                "archived": False, "dirty": False, "saved_sha": file_hash(working),
                "undo": [],
                "versions": [{
                    "number": 1, "path": "versions/v0001.pdf", "label": "打开原件",
                    "created_at": now, "bytes": v1.stat().st_size, "sha256": file_hash(v1),
                }],
            }
            return self._write(meta)

    def list_docs(self, include_archived: bool = False) -> list[dict]:
        out = []
        for p in sorted(self.docs_dir.glob("*/doc.json"), key=lambda x: x.stat().st_mtime, reverse=True):
            try:
                d = json.loads(p.read_text(encoding="utf-8"))
                if include_archived or not d.get("archived"):
                    out.append(self._public(d))
            except (OSError, ValueError):
                continue
        return out

    def _public(self, d: dict) -> dict:
        pub = deepcopy(d)
        pub["working"] = str(self.working(d["id"]))
        pub["version_count"] = len(d["versions"])
        pub["current_version"] = d["versions"][-1]["number"]
        pub["can_undo"] = bool(d.get("undo"))
        try:
            probe = self.open_pdf(self.working(d["id"]))
            try:
                pub["page_count"] = probe.page_count
            finally:
                probe.close()
        except Exception:
            pub["page_count"] = 0
        for v in pub["versions"]:
            v["full_path"] = str(self._version_path(d, v["path"]))
        return pub

    def public(self, doc_id: str) -> dict:
        return self._public(self.meta(doc_id))

    def info(self, doc_id: str) -> dict:
        meta = self.meta(doc_id)
        doc = self.open_pdf(self.working(doc_id))
        try:
            pages = [{"index": i, "width": round(p.rect.width, 2), "height": round(p.rect.height, 2),
                      "rotation": p.rotation % 360} for i, p in enumerate(doc)]
            toc = doc.get_toc(simple=True)
            return {**self._public(meta), "pages": pages, "page_count": len(pages),
                    "toc": [{"level": l, "title": t, "page": pg} for l, t, pg in toc]}
        finally:
            doc.close()

    def close(self, doc_id: str) -> None:
        with self.lock:
            d = self.meta(doc_id)
            d["archived"] = True
            self._write(d)

    # ------------------------------------------------------------------ 事务
    def mutate(self, doc_id: str, label: str, fn: Callable[[fitz.Document], None]) -> dict:
        """在 working.pdf 上执行一次可撤销修改；失败时原工作副本不动。"""
        with self.lock:
            d = self.meta(doc_id)
            working = self.working(doc_id)
            tmp = working.with_name(f"mut-{uuid4().hex[:10]}.pdf")
            doc = self.open_pdf(working)
            try:
                fn(doc)
                doc.save(str(tmp), garbage=3, deflate=True)
            finally:
                doc.close()
            if not tmp.exists() or tmp.stat().st_size < 16:
                tmp.unlink(missing_ok=True)
                raise DocumentError("操作没有生成有效 PDF")
            backup_rel = f"undo/u{len(d['undo']) + 1:04d}-{uuid4().hex[:6]}.pdf"
            backup = self._dir(doc_id) / backup_rel
            backup.parent.mkdir(exist_ok=True)
            shutil.copy2(working, backup)
            try:
                _replace_when_unlocked(tmp, working)
            except OSError:
                tmp.unlink(missing_ok=True)
                raise
            d["undo"].append(backup_rel)
            d["undo"] = d["undo"][-30:]
            d["dirty"] = file_hash(working) != d["saved_sha"]
            d["updated_at"] = utcnow()
            d["last_action"] = label
            self._write(d)
            return self._public(d)

    def undo(self, doc_id: str) -> dict:
        with self.lock:
            d = self.meta(doc_id)
            if not d["undo"]:
                raise DocumentError("没有可以撤销的操作")
            rel = d["undo"].pop()
            src = self._version_path(d, rel)
            working = self.working(doc_id)
            tmp = working.with_name(f"undo-{uuid4().hex[:8]}.pdf")
            shutil.copy2(src, tmp)
            _replace_when_unlocked(tmp, working)
            src.unlink(missing_ok=True)
            d["dirty"] = file_hash(working) != d["saved_sha"]
            d["updated_at"] = utcnow()
            d["last_action"] = "撤销上一步"
            return self._write(d)

    def apply_pdf_file(self, doc_id: str, label: str, generated: str | Path) -> dict:
        """把引擎生成并校验过的完整 PDF 接纳为当前工作副本，可撤销。"""
        with self.lock:
            d = self.meta(doc_id)
            src = Path(generated)
            check = self.open_pdf(src)
            if check.page_count < 1:
                check.close()
                raise DocumentError("生成结果没有页面")
            check.close()
            working = self.working(doc_id)
            tmp = working.with_name(f"apply-{uuid4().hex[:8]}.pdf")
            shutil.copy2(src, tmp)
            backup_rel = f"undo/u{len(d['undo']) + 1:04d}-{uuid4().hex[:6]}.pdf"
            backup = self._dir(doc_id) / backup_rel
            backup.parent.mkdir(exist_ok=True)
            shutil.copy2(working, backup)
            _replace_when_unlocked(tmp, working)
            d["undo"].append(backup_rel)
            d["undo"] = d["undo"][-30:]
            d["dirty"] = file_hash(working) != d["saved_sha"]
            d["updated_at"] = utcnow()
            d["last_action"] = label
            self._write(d)
            return self._public(d)

    # ------------------------------------------------------------------ 版本
    def save_version(self, doc_id: str, label: str = "", target: str | None = None, force_new: bool = False) -> dict:
        with self.lock:
            d = self.meta(doc_id)
            working = self.working(doc_id)
            digest = file_hash(working)
            unchanged = digest == d["saved_sha"]
            if unchanged and not force_new:
                rec = deepcopy(d["versions"][-1])
            else:
                number = len(d["versions"]) + 1
                rel = f"versions/v{number:04d}.pdf"
                dest = self._dir(doc_id) / rel
                shutil.copy2(working, dest)
                now = utcnow()
                rec = {"number": number, "path": rel, "label": (label or f"保存版本 {number}").strip()[:80],
                       "created_at": now, "bytes": dest.stat().st_size, "sha256": file_hash(dest)}
                d["versions"].append(rec)
                d["saved_sha"] = digest
                d["dirty"] = False
                d["updated_at"] = now
                self._write(d)
            exported = None
            if target:
                t = Path(target)
                if t.exists() and t.is_dir():
                    t = t / f"{Path(d['title']).stem}-v{rec['number']:03d}.pdf"
                if not t.suffix:
                    t = t.with_suffix(".pdf")
                t.parent.mkdir(parents=True, exist_ok=True)
                shutil.copy2(self._version_path(d, rec["path"]), t)
                exported = str(t.resolve())
            result = deepcopy(rec)
            result["full_path"] = str(self._version_path(d, rec["path"]))
            result["unchanged"] = unchanged and not force_new
            result["exported"] = exported
            result["document"] = self._public(d)
            return result

    def restore_version(self, doc_id: str, number: int) -> dict:
        with self.lock:
            d = self.meta(doc_id)
            chosen = next((v for v in d["versions"] if v["number"] == int(number)), None)
            if not chosen:
                raise DocumentError("找不到该版本")
            src = self._version_path(d, chosen["path"])
            payload = src.read_bytes()
            # 用更直接、可验证的方式替换工作文件（仍保留撤销快照）。
            working = self.working(doc_id)
            tmp = working.with_name(f"restore-{uuid4().hex[:8]}.pdf")
            tmp.write_bytes(payload)
            check = self.open_pdf(tmp)
            check.close()
            backup_rel = f"undo/u{len(d['undo']) + 1:04d}-{uuid4().hex[:6]}.pdf"
            backup = self._dir(doc_id) / backup_rel
            backup.parent.mkdir(exist_ok=True)
            shutil.copy2(working, backup)
            _replace_when_unlocked(tmp, working)
            d["undo"].append(backup_rel)
            d["undo"] = d["undo"][-30:]
            d["dirty"] = file_hash(working) != d["saved_sha"]
            d["updated_at"] = utcnow()
            d["last_action"] = f"恢复自版本 {chosen['number']}"
            self._write(d)
            return self._public(d)

    # ------------------------------------------------------------------ 输出
    def export_copy(self, doc_id: str, name: str | None = None) -> Path:
        with self.lock:
            d = self.meta(doc_id)
            clean = safe_name(name or d["title"], "document.pdf")
            if not clean.lower().endswith(".pdf"):
                clean += ".pdf"
            dest = self.exports_dir / clean
            if dest.exists():
                dest = dest.with_name(f"{dest.stem}-{datetime.now():%H%M%S}{dest.suffix}")
            shutil.copy2(self.working(doc_id), dest)
            return dest

    def output_path(self, folder: str | None, filename: str, suffix: str = ".pdf") -> Path:
        if folder:
            base = Path(folder).expanduser()
            if not base.is_dir():
                raise DocumentError("输出目录不存在")
        else:
            base = self.exports_dir
        clean = safe_name(filename, "output" + suffix)
        if suffix and not clean.lower().endswith(suffix):
            clean += suffix
        p = base / clean
        if p.exists():
            p = p.with_name(f"{p.stem}-{datetime.now():%H%M%S}{p.suffix}")
        return p

    @contextmanager
    def opened(self, doc_id: str, write: bool = False):
        doc = self.open_pdf(self.working(doc_id))
        try:
            yield doc
        finally:
            doc.close()
