"""墨衡 PDF 5.8 · 扩展机制回归：内置扩展示例、启用 / 停用、新建模板、ZIP 安装（含路径安全）、卸载、前端资源读取、后端扩展路由。"""
from __future__ import annotations

import json
import tempfile
import unittest
import zipfile
from pathlib import Path

from backend import extensions, server
from backend.core import DocumentError, DocumentStore

ROOT = Path(__file__).resolve().parents[1]
SAMPLE = ROOT / "samples" / "sample.pdf"


class Extensions58Tests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(prefix="moh58-test-")
        self.root = Path(self.tmp.name)
        self.store = DocumentStore(self.root / "data")

    def tearDown(self):
        self.tmp.cleanup()

    def _zip(self, name: str, files: dict[str, str]) -> Path:
        path = self.root / name
        with zipfile.ZipFile(str(path), "w", zipfile.ZIP_DEFLATED) as zf:
            for rel, content in files.items():
                zf.writestr(rel, content)
        return path

    def test_builtin_extensions_present(self):
        res = extensions.list_extensions(self.store)
        ids = {e["id"] for e in res["extensions"]}
        self.assertIn("sample-page-report", ids)
        self.assertIn("sample-backend-stats", ids)
        page = next(e for e in res["extensions"] if e["id"] == "sample-page-report")
        self.assertEqual(page["source"], "builtin")
        self.assertTrue(page["enabled"])
        self.assertTrue(page["main"].endswith("main.js"))
        backend_ext = next(e for e in res["extensions"] if e["id"] == "sample-backend-stats")
        self.assertTrue(backend_ext["has_backend"])
        self.assertIn("builtin_dir", res)
        self.assertIn("user_dir", res)

    def test_toggle_and_backend_dispatch(self):
        doc = self.store.open_external(SAMPLE)
        did = doc["id"]
        # 默认启用：后端路由可调用
        res = server.build_server(ROOT, "127.0.0.1", 0, str(self.root / "srv-data"))
        try:
            app = res.app
            d2 = app.store.open_external(SAMPLE)
            did2 = d2["id"]
            st, payload, _ = app.api("GET", "/api/ext/sample-backend-stats/stats", {"doc_id": [did2]}, None, {})
            self.assertEqual(st, 200)
            self.assertEqual(payload["pages"], 4)
            self.assertGreaterEqual(payload["text_blocks"], 2)
            # 通过 App.api 的扩展接口启停（同一 app.store）
            st, payload, _ = app.api("POST", "/api/extensions/toggle", {}, {"id": "sample-backend-stats", "enabled": False}, {})
            self.assertEqual(st, 200)
            self.assertFalse(payload["enabled"])
            for e in app.api("GET", "/api/extensions", {}, None, {})[1]["extensions"]:
                if e["id"] == "sample-backend-stats":
                    self.assertFalse(e["enabled"])
            with self.assertRaises(server.ApiError):
                app.api("GET", "/api/ext/sample-backend-stats/stats", {"doc_id": [did2]}, None, {})
            app.api("POST", "/api/extensions/toggle", {}, {"id": "sample-backend-stats", "enabled": True}, {})
            st, payload, _ = app.api("GET", "/api/ext/sample-backend-stats/stats", {"doc_id": [did2]}, None, {})
            self.assertEqual(payload["pages"], 4)
            # 前端资源读取
            st, data, ct = app.api("GET", "/api/extensions/sample-page-report/file/main.js", {}, None, {})
            self.assertEqual(st, 200)
            self.assertIn("text/javascript", ct)
            self.assertIn(b"MohExtensions.register", data if isinstance(data, bytes) else bytes(data, "utf-8"))
        finally:
            res.server_close()

    def test_create_frontend_and_fullstack_extensions(self):
        r = extensions.create_extension(self.store, {"id": "my-tools", "name": "我的工具", "description": "测试", "template": "frontend"})
        self.assertTrue(Path(r["dir"], "manifest.json").is_file())
        self.assertTrue(Path(r["dir"], "main.js").is_file())
        self.assertIn("MohExtensions.register", (Path(r["dir"]) / "main.js").read_text(encoding="utf-8"))
        self.assertFalse((Path(r["dir"]) / "backend.py").exists())
        data, ct = extensions.read_asset(self.store, "my-tools", "main.js")
        self.assertIn("my-tools", data.decode("utf-8"))
        r2 = extensions.create_extension(self.store, {"id": "my-fullstack", "name": "前后端扩展", "template": "fullstack"})
        self.assertTrue(Path(r2["dir"], "backend.py").is_file())
        # 新建前后端扩展的后端模板路由可直接被调用
        server_ = server.build_server(ROOT, "127.0.0.1", 0, str(self.root / "srv2-data"))
        try:
            app = server_.app
            # 注意：该扩展创建在 self.store 的数据目录，而不是 app.store，故此处应 404——改为在同一 store 上创建验证
            ext = extensions.create_extension(app.store, {"id": "my-fullstack-2", "name": "前后端2", "template": "fullstack"})
            st, payload, _ = app.api("GET", "/api/ext/my-fullstack-2/stats", {}, None, {})
            self.assertEqual(st, 200)
            self.assertEqual(payload["ext"], "my-fullstack-2")
            self.assertTrue(payload["ok"])
        finally:
            server_.server_close()
        # 重复 id 与非法 id
        with self.assertRaises(DocumentError):
            extensions.create_extension(self.store, {"id": "my-tools", "name": "dup"})
        with self.assertRaises(DocumentError):
            extensions.create_extension(self.store, {"id": "Bad ID!", "name": "x"})

    def test_install_zip_and_remove(self):
        zp = self._zip("demo-ext.zip", {
            "demo-ext/manifest.json": json.dumps({"id": "demo-ext", "name": "压缩包扩展", "version": "0.2.0", "description": "zip install", "main": "main.js"}),
            "demo-ext/main.js": "MohExtensions.register({id:'demo-ext',name:'压缩包扩展'});",
            "demo-ext/assets/note.txt": "hello",
        })
        res = extensions.install_extension(self.store, str(zp))
        self.assertEqual(res["manifest"]["id"], "demo-ext")
        exts = {e["id"]: e for e in extensions.list_extensions(self.store)["extensions"]}
        self.assertIn("demo-ext", exts)
        self.assertEqual(exts["demo-ext"]["source"], "user")
        self.assertEqual(exts["demo-ext"]["name"], "压缩包扩展")
        self.assertEqual(extensions.read_asset(self.store, "demo-ext", "assets/note.txt")[0], b"hello")
        # 路径越界读取
        with self.assertRaises(DocumentError):
            extensions.read_asset(self.store, "demo-ext", "../demo-ext/manifest.json")
        removed = extensions.remove_extension(self.store, "demo-ext")
        self.assertIn("移除", removed["message"])
        self.assertNotIn("demo-ext", {e["id"] for e in extensions.list_extensions(self.store)["extensions"]})
        # 内置扩展不能卸载
        with self.assertRaises(DocumentError):
            extensions.remove_extension(self.store, "sample-page-report")

    def test_install_zip_safety(self):
        # 缺少 manifest
        bad1 = self._zip("bad1.zip", {"main.js": "x"})
        with self.assertRaises(DocumentError):
            extensions.install_extension(self.store, str(bad1))
        # 非法 id
        bad2 = self._zip("bad2.zip", {"manifest.json": json.dumps({"id": "Bad Id!", "name": "x"})})
        with self.assertRaises(DocumentError):
            extensions.install_extension(self.store, str(bad2))
        # 路径穿越
        bad3 = self.root / "bad3.zip"
        with zipfile.ZipFile(str(bad3), "w") as zf:
            zf.writestr("manifest.json", json.dumps({"id": "evil-ext", "name": "evil"}))
            zf.writestr("../outside.txt", "evil")
        with self.assertRaises(DocumentError):
            extensions.install_extension(self.store, str(bad3))
        self.assertFalse((self.root / "data" / "outside.txt").exists())
        # 不是 zip
        bad4 = self.root / "notzip.zip"
        bad4.write_text("not a zip", encoding="utf-8")
        with self.assertRaises(DocumentError):
            extensions.install_extension(self.store, str(bad4))

    def test_http_routes(self):
        httpd = server.build_server(ROOT, "127.0.0.1", 0, str(self.root / "srv3-data"))
        try:
            app = httpd.app
            st, payload, _ = app.api("GET", "/api/extensions", {}, None, {})
            self.assertEqual(st, 200)
            self.assertGreaterEqual(len(payload["extensions"]), 2)
            st, payload, _ = app.api("POST", "/api/extensions/create", {}, {"id": "api-made", "name": "接口创建的扩展", "template": "frontend"}, {})
            self.assertEqual(st, 200)
            self.assertEqual(payload["manifest"]["id"], "api-made")
            st, payload, _ = app.api("POST", "/api/extensions/toggle", {}, {"id": "api-made", "enabled": False}, {})
            self.assertFalse(payload["enabled"])
            st, payload, _ = app.api("POST", "/api/extensions/remove", {}, {"id": "api-made"}, {})
            self.assertEqual(st, 200)
            st, data, ct = app.api("GET", "/api/extensions/sample-page-report/file/main.js", {}, None, {})
            self.assertEqual(st, 200)
            self.assertIn("javascript", ct)
            # 未知扩展路由 404
            with self.assertRaises(server.ApiError):
                app.api("GET", "/api/ext/no-such-ext/stats", {}, None, {})
        finally:
            httpd.server_close()


if __name__ == "__main__":
    unittest.main()
