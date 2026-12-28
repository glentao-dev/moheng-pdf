"""墨衡 PDF 5.8 · 扩展机制后端。

扩展包 = 一个文件夹（或 ZIP 包），含 manifest.json 与可选的前端 main.js、后端 backend.py。
- 内置扩展目录：<app>/extensions（随发行包分发）
- 用户扩展目录：<数据目录>/extensions（管理界面安装 / 新建）
- 启用状态：<数据目录>/extensions-state.json 的 disabled 列表

前端通过 GET /api/extensions/<id>/file/<相对路径> 读取 main.js，并在全局 MohExtensions 注册命令 / 按钮 / 面板。
后端扩展在 backend.py 里实现 register(api)，通过 api.route(method, sub_path, handler) 注册
/api/ext/<id>/<sub_path> 路由；handler(ctx) 接收 {store, app, query, body, headers} 并返回 dict 或 (status, dict)。
"""
from __future__ import annotations

import importlib.util
import json
import mimetypes
import os
import re
import shutil
import uuid
import zipfile
from datetime import datetime
from pathlib import Path
from typing import Any, Callable

from .core import DocumentError, DocumentStore

_ID_RE = re.compile(r"^[a-z0-9][a-z0-9_-]{1,40}$")


def builtin_dir() -> Path:
    return Path(__file__).resolve().parents[1] / "extensions"


def user_dir(store: DocumentStore) -> Path:
    d = store.root / "extensions"
    d.mkdir(parents=True, exist_ok=True)
    return d


def _state_path(store: DocumentStore) -> Path:
    return store.root / "extensions-state.json"


def load_state(store: DocumentStore) -> dict:
    p = _state_path(store)
    data: dict = {}
    if p.is_file():
        try:
            loaded = json.loads(p.read_text(encoding="utf-8"))
            if isinstance(loaded, dict):
                data = loaded
        except (OSError, ValueError):
            data = {}
    disabled = data.get("disabled")
    if not isinstance(disabled, list):
        disabled = []
    return {"disabled": [str(x) for x in disabled]}


def _save_state(store: DocumentStore, state: dict) -> None:
    p = _state_path(store)
    tmp = p.with_suffix(".tmp")
    tmp.write_text(json.dumps({"disabled": sorted(set(state.get("disabled") or []))}, ensure_ascii=False, indent=2), encoding="utf-8")
    os.replace(tmp, p)


def _read_manifest(ext_root: Path) -> dict | None:
    mp = ext_root / "manifest.json"
    if not mp.is_file():
        return None
    try:
        data = json.loads(mp.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None
    if not isinstance(data, dict):
        return None
    ext_id = str(data.get("id") or ext_root.name)
    if not _ID_RE.match(ext_id):
        return None
    data["id"] = ext_id
    data.setdefault("name", ext_id)
    data.setdefault("version", "1.0.0")
    data.setdefault("description", "")
    data.setdefault("author", "")
    data.setdefault("main", "main.js")
    data.setdefault("backend", "backend.py")
    return data


def _scan(dir_path: Path, source: str) -> list[tuple[dict, Path]]:
    out: list[tuple[dict, Path]] = []
    if not dir_path.is_dir():
        return out
    for child in sorted(dir_path.iterdir(), key=lambda p: p.name.lower()):
        if not child.is_dir() or child.name.startswith("."):
            continue
        man = _read_manifest(child)
        if man:
            man["source"] = source
            out.append((man, child))
    return out


def _all_extensions(store: DocumentStore) -> dict[str, tuple[dict, Path]]:
    found: dict[str, tuple[dict, Path]] = {}
    for man, path in _scan(builtin_dir(), "builtin"):
        found[man["id"]] = (man, path)
    for man, path in _scan(user_dir(store), "user"):
        found[man["id"]] = (man, path)  # 用户扩展同 id 覆盖内置
    return found


def list_extensions(store: DocumentStore) -> dict:
    state = load_state(store)
    disabled = set(state["disabled"])
    exts = []
    for man, path in _all_extensions(store).values():
        ext_id = man["id"]
        main_rel = str(man.get("main") or "")
        backend_rel = str(man.get("backend") or "")
        exts.append({
            "id": ext_id, "name": man.get("name") or ext_id, "version": str(man.get("version") or "1.0.0"),
            "description": man.get("description") or "", "author": man.get("author") or "",
            "source": man.get("source"), "icon": man.get("icon") or "spark", "suiteTab": man.get("suiteTab") or "home",
            "enabled": ext_id not in disabled,
            "main": main_rel if main_rel and (path / main_rel).is_file() else "",
            "has_backend": bool(backend_rel) and (path / backend_rel).is_file(),
            "dir": str(path.resolve()),
        })
    exts.sort(key=lambda e: (0 if e["source"] == "user" else 1, e["name"].lower()))
    return {"ok": True, "extensions": exts, "builtin_dir": str(builtin_dir().resolve()), "user_dir": str(user_dir(store).resolve()),
            "api": {"frontend": "window.MohExtensions.register({id,name,commands:[{id,title,hint,group,run(ctx)}],ui:{title,render(el,ctx)},ribbon:[{suiteTab,label,icon,run(ctx)}]})",
                    "backend": "def register(api): api.route('GET', 'stats', handler)  →  /api/ext/<id>/stats"}}


def _find(store: DocumentStore, ext_id: str) -> tuple[dict, Path]:
    if not _ID_RE.match(str(ext_id or "")):
        raise DocumentError("扩展编号无效")
    item = _all_extensions(store).get(ext_id)
    if not item:
        raise DocumentError("找不到该扩展")
    return item


def toggle_extension(store: DocumentStore, ext_id: str, enabled: bool) -> dict:
    man, _path = _find(store, ext_id)
    state = load_state(store)
    disabled = set(state["disabled"])
    if enabled:
        disabled.discard(ext_id)
    else:
        disabled.add(ext_id)
    _save_state(store, {"disabled": list(disabled)})
    _drop_backend(ext_id)
    return {"ok": True, "id": ext_id, "enabled": bool(enabled), "message": f"已{'启用' if enabled else '停用'}扩展「{man.get('name')}」"}


def _safe_member(name: str) -> str:
    n = str(name or "").replace("\\", "/")
    while n.startswith("./"):
        n = n[2:]
    parts = [p for p in n.split("/") if p not in ("", ".")]
    if any(p == ".." for p in parts):
        raise DocumentError("扩展包内含非法路径")
    return "/".join(parts)


def install_extension(store: DocumentStore, zip_path: str) -> dict:
    src = Path(str(zip_path or "")).expanduser()
    if not src.is_file() or src.suffix.lower() != ".zip":
        raise DocumentError("请提供扩展 ZIP 包的路径")
    try:
        zf = zipfile.ZipFile(str(src))
    except zipfile.BadZipFile as exc:
        raise DocumentError("扩展包不是有效的 ZIP 文件") from exc
    with zf:
        names = [(info.filename, _safe_member(info.filename)) for info in zf.infolist() if not info.is_dir()]
        manifest_member = next((orig for orig, n in names if n.lower() == "manifest.json" or n.lower().endswith("/manifest.json")), None)
        if not manifest_member:
            raise DocumentError("扩展包缺少 manifest.json")
        prefix = ""
        norm_manifest = next(n for orig, n in names if orig == manifest_member)
        if "/" in norm_manifest:
            prefix = norm_manifest.rsplit("/", 1)[0] + "/"
        try:
            manifest = json.loads(zf.read(manifest_member).decode("utf-8"))
        except (ValueError, UnicodeDecodeError) as exc:
            raise DocumentError("manifest.json 不是有效的 JSON") from exc
        if not isinstance(manifest, dict):
            raise DocumentError("manifest.json 应为 JSON 对象")
        ext_id = str(manifest.get("id") or "").strip()
        if not _ID_RE.match(ext_id):
            raise DocumentError("扩展 id 只能使用小写字母、数字、连字符与下划线（2–41 位，以字母或数字开头）")
        target = user_dir(store) / ext_id
        if target.exists():
            shutil.rmtree(target, ignore_errors=True)
        target.mkdir(parents=True, exist_ok=True)
        total = 0
        for info in zf.infolist():
            if info.is_dir():
                continue
            rel = _safe_member(info.filename)
            if prefix:
                if not rel.startswith(prefix):
                    continue
                rel = rel[len(prefix):]
            if not rel:
                continue
            dest = (target / rel).resolve()
            if target.resolve() not in dest.parents and dest != target.resolve():
                raise DocumentError("扩展包内含非法路径")
            if total + info.file_size > 20 * 1024 * 1024:
                raise DocumentError("扩展包解压后超过 20 MB 上限")
            total += info.file_size
            dest.parent.mkdir(parents=True, exist_ok=True)
            dest.write_bytes(zf.read(info.filename))
    man = _read_manifest(target)
    if not man:
        raise DocumentError("扩展安装后 manifest.json 校验失败")
    _drop_backend(ext_id)
    return {"ok": True, "manifest": man, "message": f"已安装扩展「{man.get('name')}」"}


def remove_extension(store: DocumentStore, ext_id: str) -> dict:
    man, path = _find(store, ext_id)
    if man.get("source") != "user":
        raise DocumentError("内置扩展不能卸载；可以停用，或用同 id 的用户扩展覆盖它")
    target = (user_dir(store) / ext_id).resolve()
    if target.parent != user_dir(store).resolve():
        raise DocumentError("扩展路径异常")
    shutil.rmtree(target, ignore_errors=True)
    state = load_state(store)
    disabled = set(state["disabled"])
    disabled.discard(ext_id)
    _save_state(store, {"disabled": list(disabled)})
    _drop_backend(ext_id)
    return {"ok": True, "id": ext_id, "message": f"已移除扩展「{man.get('name')}」"}


_FRONTEND_TEMPLATE = """/* 墨衡 PDF 扩展示例：{name}
 * 保存后在「文件 → 扩展」或「套件 → 扩展」中重载扩展即可生效。
 * 扩展注册 API：
 *   MohExtensions.register({{ id, name, commands:[{{ id, title, hint, group, run(ctx) }}],
 *                            ui: {{ title, render(el, ctx) }}, ribbon: [{{ label, icon, run(ctx) }}] }})
 */
(function () {{
  'use strict';
  MohExtensions.register({{
    id: '{ext_id}',
    name: '{name}',
    commands: [
      {{
        id: 'hello', title: '{name}：页面统计', hint: '在弹窗中显示当前文档标题、页数、版本', group: '扩展',
        run: async function (ctx) {{
          var d = ctx.doc();
          if (!d) {{ ctx.toast('请先打开文档', 'error'); return; }}
          ctx.modal('{name}', '<p>文档：<b>' + ctx.esc(d.title) + '</b></p><p>页数：' + d.page_count + ' · 当前版本 v' + d.current_version + ' · ' + (d.dirty ? '有未保存修改' : '已保存') + '</p>');
        }}
      }}
    ],
    ribbon: [{{ suiteTab: 'home', label: '{name}', icon: 'spark', command: 'hello' }}],
    ui: {{
      title: '{name}',
      render: function (el, ctx) {{
        el.innerHTML = '<p>这是扩展「{name}」的自定义界面。你可以在 main.js 的 ui.render(el, ctx) 里用 ctx.api 调用后端（包括本扩展的 /api/ext/{ext_id}/… 接口）。</p><p>当前文档：' + ctx.esc(ctx.doc() ? ctx.doc().title : '未打开') + '</p>';
      }}
    }}
  }});
}})();
"""

_BACKEND_TEMPLATE = """\"\"\"墨衡 PDF 扩展后端示例：{name}
在 frontend 中可用 fetch('/api/ext/{ext_id}/stats') 调用这里注册的路由。
\"\"\"
from __future__ import annotations


def register(api):
    @api.route("GET", "stats", "返回当前文档页数与版本信息")
    def stats(ctx):
        doc_id = (ctx.get("query") or {}).get("doc_id", [""])[0]
        if not doc_id:
            return {{"ok": True, "ext": "{ext_id}", "message": "缺少 doc_id"}}
        info = ctx["store"].info(doc_id)
        return {{"ok": True, "ext": "{ext_id}", "title": info.get("title"), "pages": info.get("page_count"), "version": info.get("current_version")}}
"""


def _render_template(tpl: str, ext_id: str, name: str) -> str:
    """模板里用双花括号转义 Python format 的占位符；这里还原花括号并替换扩展 id / 名称。"""
    s = tpl.replace("{{", "{").replace("}}", "}")
    return s.replace("{ext_id}", ext_id).replace("{name}", name)


def create_extension(store: DocumentStore, opt: dict) -> dict:
    ext_id = str(opt.get("id") or "").strip().lower()
    if not _ID_RE.match(ext_id):
        raise DocumentError("扩展 id 只能使用小写字母、数字、连字符与下划线（2–41 位，以字母或数字开头）")
    if ext_id in _all_extensions(store):
        raise DocumentError("已存在同 id 的扩展，请换一个 id")
    name = str(opt.get("name") or ext_id).strip()[:80] or ext_id
    desc = str(opt.get("description") or "").strip()[:400]
    template = str(opt.get("template") or "frontend").lower()
    if template not in ("frontend", "fullstack"):
        template = "frontend"
    target = user_dir(store) / ext_id
    target.mkdir(parents=True, exist_ok=True)
    manifest = {"id": ext_id, "name": name, "version": "1.0.0", "description": desc, "author": "本地扩展",
                "main": "main.js", "icon": str(opt.get("icon") or "spark"), "suiteTab": str(opt.get("suiteTab") or "home")}
    if template == "fullstack":
        manifest["backend"] = "backend.py"
    (target / "manifest.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=2), encoding="utf-8")
    (target / "main.js").write_text(_render_template(_FRONTEND_TEMPLATE, ext_id, name.replace("'", "")), encoding="utf-8")
    if template == "fullstack":
        (target / "backend.py").write_text(_render_template(_BACKEND_TEMPLATE, ext_id, name.replace("\\", "").replace('"', "")), encoding="utf-8")
    readme = f"# {name}\n\n本地创建的墨衡 PDF 扩展。\n- manifest.json：扩展元信息\n- main.js：前端入口（MohExtensions.register）\n"
    if template == "fullstack":
        readme += "- backend.py：后端入口（register(api) → api.route(method, path, handler)）\n"
    readme += "\n保存后，在「文件 → 扩展」或「套件 → 扩展」点击「重载扩展」即可加载。\n"
    (target / "README.md").write_text(readme, encoding="utf-8")
    return {"ok": True, "manifest": manifest, "dir": str(target.resolve()),
            "message": f"已创建扩展「{name}」（{template}），可编辑 main.js 后在扩展管理中点「重载扩展」"}


def read_asset(store: DocumentStore, ext_id: str, rel: str) -> tuple[bytes, str]:
    man, path = _find(store, ext_id)
    rel = _safe_member(rel)
    if not rel:
        raise DocumentError("缺少文件路径")
    base = path.resolve()
    target = (base / rel).resolve()
    if base not in target.parents:
        raise DocumentError("文件路径越界")
    if not target.is_file():
        raise DocumentError("扩展文件不存在")
    ct = mimetypes.guess_type(target.name)[0] or "application/octet-stream"
    if target.suffix.lower() == ".js":
        ct = "text/javascript"
    elif target.suffix.lower() == ".json":
        ct = "application/json"
    elif target.suffix.lower() == ".css":
        ct = "text/css"
    return target.read_bytes(), ct


# ───────────────────────────── 后端扩展路由 ─────────────────────────────
_BACKENDS: dict[str, dict] = {}


def _drop_backend(ext_id: str) -> None:
    _BACKENDS.pop(str(ext_id), None)


class ExtBackendAPI:
    """传给扩展 backend.py 的 register(api) 的注册对象。"""

    def __init__(self, ext_id: str):
        self.ext_id = ext_id
        self.routes: list[tuple[str, str, Callable, str]] = []

    def route(self, method: str, path: str, handler: Callable | str | None = None, description: str = ""):
        """注册后端路由。支持两种写法：
        - api.route("GET", "stats", handler)
        - @api.route("GET", "stats", "说明") 装饰下面的 handler
        """
        sub = _safe_member(path).strip("/")
        desc = description
        if handler is None:
            handler_is_fn = None
        elif callable(handler):
            handler_is_fn = handler
        else:
            handler_is_fn = None
            if not desc:
                desc = str(handler)

        def deco(fn: Callable):
            self.routes.append((str(method or "GET").upper(), sub, fn, desc))
            return fn

        if handler_is_fn is not None:
            return deco(handler_is_fn)
        return deco


def _load_backend(store: DocumentStore, ext_id: str) -> dict | None:
    state = load_state(store)
    if ext_id in set(state["disabled"]):
        return None
    item = _all_extensions(store).get(ext_id)
    if not item:
        return None
    man, path = item
    rel = str(man.get("backend") or "")
    if not rel:
        return None
    bpath = (path / rel).resolve()
    if path.resolve() not in bpath.parents or not bpath.is_file():
        return None
    mtime = bpath.stat().st_mtime
    cached = _BACKENDS.get(ext_id)
    if cached and cached.get("mtime") == mtime and cached.get("path") == str(bpath):
        return cached
    mod_name = f"mohpdf_ext_{ext_id}_{uuid.uuid4().hex[:6]}"
    spec = importlib.util.spec_from_file_location(mod_name, str(bpath))
    if spec is None or spec.loader is None:
        raise DocumentError("无法加载扩展后端模块")
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    reg = getattr(mod, "register", None)
    if not callable(reg):
        raise DocumentError("扩展 backend.py 需要定义 register(api)")
    api = ExtBackendAPI(ext_id)
    reg(api)
    entry = {"mtime": mtime, "path": str(bpath), "routes": api.routes, "mod": mod}
    _BACKENDS[ext_id] = entry
    return entry


def dispatch_backend(app, store: DocumentStore, path: str, method: str, query: dict, body: Any, headers: dict) -> Any:
    m = re.match(r"^/api/ext/([a-z0-9][a-z0-9_-]{1,40})/(.*)$", path)
    if not m:
        return None
    ext_id, sub = m.group(1), m.group(2).strip("/")
    entry = _load_backend(store, ext_id)
    if not entry:
        return None
    for (rmethod, rsub, handler, _desc) in entry["routes"]:
        if rmethod == str(method).upper() and rsub == sub:
            ctx = {"store": store, "app": app, "query": query or {}, "body": body if isinstance(body, dict) else {}, "headers": headers or {}, "ext_id": ext_id}
            res = handler(ctx)
            if isinstance(res, tuple) and len(res) == 2:
                status, payload = res
                return payload
            return res
    return None
