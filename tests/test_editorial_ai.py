"""墨衡 5.1 新能力测试：真实 MOBI 头解析、独立编辑审校规则、模型路由。"""
from __future__ import annotations

import json
import struct
import tempfile
import threading
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

from backend import editorial
from backend.ai import AIError, AIService, normalize_base
from backend.ebooks import EbookLibrary


def _tiny_mobi(text: str = "<html><body><h1>第一章 开始</h1><p>按装完成后进行讨论。</p><mbp:pagebreak/><h1>第二章 继续</h1><p>图象与账号。</p></body></html>") -> bytes:
    raw = text.encode("utf-8")
    r0 = bytearray(244)
    # Real PalmDOC/MOBI record-0 header is a 14-byte struct.  The 5.0 bug
    # sliced 16 bytes and therefore failed on every real MOBI file.
    r0[0:14] = struct.pack(">HHIHHH", 1, 0, len(raw), 1, 4096, 0)
    r0[16:20] = b"MOBI"
    r0[20:24] = struct.pack(">I", 232)
    r0[28:32] = struct.pack(">I", 65001)
    header = bytearray(78)
    header[0:8] = b"TestBook"
    header[60:68] = b"BOOKMOBI"
    header[76:78] = struct.pack(">H", 2)
    rec0_off = 78 + 2 * 8
    rec1_off = rec0_off + len(r0)
    table = struct.pack(">II", rec0_off, 0) + struct.pack(">II", rec1_off, 0)
    return bytes(header) + table + bytes(r0) + raw


class MobiRegressionTests(unittest.TestCase):
    def test_real_mobi_header_layout_is_parsed_into_chapters(self):
        with tempfile.TemporaryDirectory() as td:
            lib = EbookLibrary(Path(td) / "ebooks")
            book = lib.import_bytes("我的测试书.mobi", _tiny_mobi())
            self.assertEqual(book["format"], "MOBI")
            self.assertEqual(book["ext"], ".mobi")
            self.assertEqual(book["title"], "我的测试书")
            self.assertGreaterEqual(len(book["chapters"]), 2)
            full = lib._payload(book["id"])
            plain = "\n".join(c.get("text", "") for c in full["chapters"])
            self.assertIn("按装完成后", plain)
            self.assertIn("图象与账号", plain)
            first = lib.chapter(book["id"], 0)
            self.assertIn("第一章", first["title"] + first["text"])

    def test_import_path_records_real_source_address(self):
        with tempfile.TemporaryDirectory() as td:
            root = Path(td)
            path = root / "sample.mobi"
            path.write_bytes(_tiny_mobi())
            lib = EbookLibrary(root / "ebooks")
            book = lib.import_path(path)
            self.assertEqual(book.get("source_path"), str(path.resolve()))
            self.assertEqual(book["chapters"][0]["title"][:3], "第一章")

    def test_invalid_mobi_is_rejected_cleanly(self):
        with tempfile.TemporaryDirectory() as td:
            lib = EbookLibrary(Path(td) / "ebooks")
            with self.assertRaises(Exception) as ctx:
                lib.import_bytes("broken.mobi", b"not a palm database")
            self.assertIn("MOBI", str(ctx.exception))


class EditorialRuleTests(unittest.TestCase):
    def test_full_catalog_is_embedded_and_all_rules_executable(self):
        cat = editorial.rule_catalog()
        self.assertEqual(cat["count"], 253)
        self.assertEqual(cat["matched"], 253)
        self.assertEqual(len(cat["categories"]), 10)
        self.assertEqual(len(cat["standards"]), 9)
        rt = editorial.review_text("这是测试。")["rule_runtime"]
        self.assertEqual(rt["catalog"], 253)
        self.assertEqual(rt["regex"] + rt["function"] + rt["fallback"], 253)
        self.assertGreaterEqual(rt["regex"], 240)
        self.assertEqual(rt["document_level"], 5)

    def test_review_detects_punctuation_words_units_and_valid_ellipsis_is_clean(self):
        text = "按装完成后，我们进行讨论图象识别，数量20kg,测试.其它问题……等。\n"
        result = editorial.review_text(text, {"source_kind": "text", "source_label": "粘贴文本", "title": "测试稿"})
        ids = {r["id"] for r in result["rows"]}
        for expected in ("T001", "M001", "U04", "P10", "W01", "W12"):
            self.assertIn(expected, ids)
        self.assertNotIn("P03", ids)  # valid Chinese ellipsis "……" must not be flagged
        self.assertEqual(result["source_kind"], "text")
        self.assertEqual(result["issues"], len(result["rows"]))
        self.assertIn("verdict", result)
        self.assertIn(result["verdict"], ("合格", "不合格", "严重不合格"))

    def test_safe_fix_applies_deterministic_replacements_and_reduces_issues(self):
        text = "按装完成后，识别图象，数量20kg，其它问题见后文。\n"
        before = editorial.review_text(text)
        fixed = editorial.apply_safe_fixes(text)
        self.assertIn("安装", fixed["fixed_text"])
        self.assertIn("图像", fixed["fixed_text"])
        self.assertIn("20 kg", fixed["fixed_text"])
        self.assertIn("其他", fixed["fixed_text"])
        self.assertNotIn("按装", fixed["fixed_text"])
        self.assertGreater(fixed["applied"], 0)
        self.assertGreaterEqual(fixed["changes"][0]["loc"].find("行"), 0)
        after = editorial.review_text(fixed["fixed_text"])
        self.assertLessEqual(after["issues"], before["issues"])

    def test_document_level_rules_catch_heading_jump_and_duplicate_paragraphs(self):
        para = "这是用于检查重复段落的一条足够长的测试文字，包含标点与数字1234567890，确保长度条件满足。"
        text = "# 一级标题\n### 三级标题\n\n" + para + "\n\n" + para + "\n"
        result = editorial.review_text(text)
        ids = {r["id"] for r in result["rows"]}
        self.assertIn("D01", ids)
        self.assertIn("D05", ids)

    def test_report_markdown_contains_summary_and_rule_basis(self):
        result = editorial.review_text("按装完成后进行讨论。", {"title": "报告测试", "source_kind": "text", "source_label": "粘贴文本"})
        md = editorial.report_markdown(result)
        self.assertIn("# 审校报告 · 报告测试", md)
        self.assertIn("edit-template-cli 0.3.0", md)
        self.assertIn("T001", md)


class _MockHandler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    calls: list[dict] = []

    def log_message(self, *args):
        pass

    def _send(self, status: int, data: dict):
        raw = json.dumps(data, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)

    def do_GET(self):
        if self.path.endswith("/models"):
            if self.headers.get("Authorization") != "Bearer sk-test-secret-9999":
                return self._send(401, {"error": {"message": "bad key"}})
            return self._send(200, {"data": [{"id": "mock-chat"}, {"id": "mock-reasoner"}]})
        self._send(404, {"error": "not found"})

    def do_POST(self):
        length = int(self.headers.get("Content-Length") or 0)
        payload = json.loads(self.rfile.read(length).decode("utf-8"))
        type(self).calls.append({"path": self.path, "auth": self.headers.get("Authorization"), "payload": payload})
        if not self.path.endswith("/chat/completions"):
            return self._send(404, {"error": "not found"})
        if payload.get("model") == "reject-reasoning" and "reasoning_effort" in payload:
            return self._send(400, {"error": {"message": "reasoning_effort is not supported"}})
        self._send(200, {"model": payload.get("model"), "choices": [{"message": {"content": "模型回复：连接成功"}, "finish_reason": "stop"}], "usage": {"prompt_tokens": 12, "completion_tokens": 6}})


class AIServiceTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.httpd = ThreadingHTTPServer(("127.0.0.1", 0), _MockHandler)
        cls.port = cls.httpd.server_address[1]
        cls.thread = threading.Thread(target=cls.httpd.serve_forever, daemon=True)
        cls.thread.start()

    @classmethod
    def tearDownClass(cls):
        cls.httpd.shutdown()
        cls.httpd.server_close()

    def setUp(self):
        _MockHandler.calls = []

    def test_base_url_normalization(self):
        self.assertEqual(normalize_base("127.0.0.1:8090"), "http://127.0.0.1:8090/v1")
        self.assertEqual(normalize_base("https://api.deepseek.com/v1/chat/completions"), "https://api.deepseek.com/v1")
        self.assertEqual(normalize_base("http://localhost:8000/custom/v1/"), "http://localhost:8000/custom/v1")

    def test_remote_api_settings_are_masked_and_key_is_retained(self):
        with tempfile.TemporaryDirectory() as td:
            ai = AIService(Path(td) / "ai")
            public = ai.save_settings({"mode": "remote", "remote": {"preset": "custom", "base_url": f"http://127.0.0.1:{self.port}/v1", "model": "mock-chat", "api_key": "sk-test-secret-9999"}})
            self.assertTrue(public["settings"]["remote"]["has_key"])
            self.assertEqual(public["settings"]["remote"]["key_hint"], "••••9999")
            self.assertNotIn("sk-test-secret-9999", json.dumps(public, ensure_ascii=False))
            public2 = ai.save_settings({"mode": "remote", "remote": {"api_key": "", "model": "mock-chat"}})
            self.assertTrue(public2["settings"]["remote"]["has_key"])
            self.assertTrue((Path(td) / "ai" / "settings.json").is_file())

    def test_remote_openai_compatible_models_and_chat(self):
        with tempfile.TemporaryDirectory() as td:
            ai = AIService(Path(td) / "ai")
            base = f"http://127.0.0.1:{self.port}/v1"
            ai.save_settings({"mode": "remote", "remote": {"preset": "custom", "base_url": base, "model": "mock-chat", "api_key": "sk-test-secret-9999"}})
            models = ai.list_models({})
            self.assertTrue(models["ok"])
            self.assertIn("mock-chat", [m["id"] for m in models["models"]])
            result = ai.chat({"task": "titles", "text": "一段测试文稿。", "max_tokens": 64})
            self.assertTrue(result["ok"])
            self.assertEqual(result["content"], "模型回复：连接成功")
            self.assertEqual(result["provider"], "remote")
            call = _MockHandler.calls[-1]
            self.assertEqual(call["auth"], "Bearer sk-test-secret-9999")
            self.assertEqual(call["payload"]["model"], "mock-chat")
            self.assertIn("待处理文稿", call["payload"]["messages"][1]["content"])

    def test_local_endpoint_retries_without_reasoning_effort(self):
        with tempfile.TemporaryDirectory() as td:
            ai = AIService(Path(td) / "ai")
            base = f"http://127.0.0.1:{self.port}/v1"
            ai.save_settings({"mode": "local", "local": {"base_url": base, "model": "reject-reasoning"}})
            result = ai.chat({"messages": [{"role": "user", "content": "你好"}], "max_tokens": 64})
            self.assertTrue(result["ok"])
            self.assertEqual(result["content"], "模型回复：连接成功")
            self.assertGreaterEqual(len([c for c in _MockHandler.calls if c["path"].endswith("/chat/completions")]), 2)
            self.assertNotIn("reasoning_effort", _MockHandler.calls[-1]["payload"])

    def test_missing_remote_key_is_refused_before_network(self):
        with tempfile.TemporaryDirectory() as td:
            ai = AIService(Path(td) / "ai")
            ai.settings["mode"] = "remote"
            ai.settings["remote"].update({"base_url": "https://api.deepseek.com/v1", "model": "deepseek-chat", "api_key": ""})
            with self.assertRaises(AIError) as ctx:
                ai.chat({"messages": [{"role": "user", "content": "hello"}]})
            self.assertIn("API Key", str(ctx.exception))


if __name__ == "__main__":
    unittest.main()
