"""跨平台/PWA/触控资源的轻量回归，不依赖浏览器和外部网络。"""
from __future__ import annotations

from pathlib import Path
import json
import tempfile
import unittest
from unittest.mock import patch

from PIL import Image

from backend import __version__, adapters, core, server


ROOT = Path(__file__).resolve().parents[1]


class PwaAssetTests(unittest.TestCase):
    def test_version_and_multiplatform_entrypoints(self):
        self.assertEqual(__version__, "6.4.0")
        for rel in ("mohpdf.py", "requirements.txt", "scripts/run.sh", "scripts/run.bat", "scripts/run-lan.sh", "scripts/run-lan.bat", "compose.yaml", "docker/Dockerfile", "LICENSE", "THIRD_PARTY_NOTICES.md"):
            self.assertTrue((ROOT / rel).is_file(), rel)
        self.assertIn("backend.server", (ROOT / "mohpdf.py").read_text(encoding="utf-8"))

    def test_manifest_icons_and_mobile_shell_assets(self):
        manifest = json.loads((ROOT / "ui/manifest.webmanifest").read_text(encoding="utf-8"))
        self.assertEqual(manifest["display"], "standalone")
        self.assertEqual(manifest["theme_color"], "#142a3b")
        self.assertEqual(manifest["orientation"], "any")
        self.assertGreaterEqual(len(manifest["icons"]), 3)
        sizes = set()
        for icon in manifest["icons"]:
            path = ROOT / "ui" / icon["src"].lstrip("/")
            self.assertTrue(path.is_file(), str(path))
            with Image.open(path) as im:
                self.assertEqual(f"{im.width}x{im.height}", icon["sizes"])
                sizes.add(icon["sizes"])
        self.assertTrue({"192x192", "512x512"} <= sizes)
        self.assertTrue(any(i.get("purpose") == "maskable" for i in manifest["icons"]))
        index = (ROOT / "ui/index.html").read_text(encoding="utf-8")
        for marker in ("manifest.webmanifest", "apple-touch-icon", "mobile.css", "mobile.js", "viewport-fit=cover", "theme-color"):
            self.assertIn(marker, index)
        sw = (ROOT / "ui/service-worker.js").read_text(encoding="utf-8")
        self.assertIn("url.pathname.startsWith('/api/')", sw)
        self.assertIn("mohpdf-shell-6.4.0", sw)

    def test_mobile_touch_and_safe_area_rules_present(self):
        css = (ROOT / "ui/mobile.css").read_text(encoding="utf-8")
        for marker in ("--app-h", "env(safe-area-inset-top", ".touch-bar", "max-width:640px", "max-height:540px", "pointer:coarse", "height:44px"):
            self.assertIn(marker, css)
        js = (ROOT / "ui/mobile.js").read_text(encoding="utf-8")
        for marker in ("visualViewport", "selectSpan", "data-touch", "touchstart", "touchend", "serviceWorker.register"):
            self.assertIn(marker, js)

    def test_server_health_reports_platform_capabilities_and_lan_shape(self):
        with tempfile.TemporaryDirectory() as td:
            httpd = server.build_server(ROOT, "127.0.0.1", 0, str(Path(td) / "data"))
            try:
                health = httpd.app.api("GET", "/api/health", {}, None, {})[1]
                self.assertEqual(health["version"], "6.4.0")
                self.assertEqual(health["capabilities"]["pwa"], True)
                self.assertIn("native_ocr", health["capabilities"])
                self.assertEqual(health["platform"], __import__("sys").platform)
                self.assertTrue(Path(httpd.app.ui / "mobile.js").is_file())
                self.assertEqual(httpd.app.translator.status()["cache"]["entries"], 0)
            finally:
                httpd.server_close()
            self.assertIsInstance(server.lan_urls(8787), list)
            for url in server.lan_urls(8787):
                self.assertTrue(url.startswith("http://") and url.endswith(":8787"))
                self.assertNotIn("127.0.0.1", url)

    def test_default_data_dir_falls_back_when_appdata_is_not_writable(self):
        """低完整性便携运行时无法写已有 AppData 时，应自动改用可写的包内目录。"""
        with tempfile.TemporaryDirectory() as td:
            root = Path(td)
            blocked = root / "blocked-appdata"
            blocked.write_text("a file, not a directory", encoding="utf-8")
            portable = root / "portable-runtime-data"
            with patch.dict(core.os.environ, {"MOHPDF_V2_DATA": ""}, clear=False), patch.object(core, "data_dir_candidates", return_value=[blocked, portable]):
                self.assertFalse(core._directory_writable(blocked))
                selected = core.default_data_dir()
                self.assertEqual(selected, portable)
                self.assertTrue(core._directory_writable(selected))
            with patch.dict(core.os.environ, {"MOHPDF_V2_DATA": str(root / "explicit")}, clear=False):
                self.assertEqual(core.default_data_dir(), root / "explicit")


if __name__ == "__main__":
    unittest.main()
