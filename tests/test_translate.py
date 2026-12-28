"""多语言翻译内核的离线单元测试：网络调用全部注入，不消耗公共额度。"""
from __future__ import annotations

import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

import requests

from backend.translate import (
    LANGUAGES, MAX_TEXT_CHARS, TranslationError, TranslationService,
    canonical_language, detect_language,
)


class FakeResponse:
    def __init__(self, payload, status_code=200):
        self._payload = payload
        self.status_code = status_code
        self.text = json.dumps(payload, ensure_ascii=False)

    def json(self):
        return self._payload


class LanguageTests(unittest.TestCase):
    def test_catalog_has_broad_language_coverage(self):
        self.assertGreaterEqual(len(LANGUAGES), 35)
        for code in ("zh-CN", "zh-TW", "en", "ja", "ko", "fr", "de", "es", "ar", "hi", "ru"):
            self.assertIn(code, {x["code"] for x in LANGUAGES})

    def test_canonical_aliases_and_validation(self):
        self.assertEqual(canonical_language("zh"), "zh-CN")
        self.assertEqual(canonical_language("EN-us"), "en")
        self.assertEqual(canonical_language("auto", allow_auto=True), "auto")
        self.assertEqual(canonical_language("ZH-HANT"), "zh-TW")
        with self.assertRaises(TranslationError):
            canonical_language("auto")
        with self.assertRaises(TranslationError):
            canonical_language("xx-unknown")

    def test_script_based_detection(self):
        samples = {
            "en": "Hello world. This is a local-first PDF reader.",
            "zh-CN": "这是一本用于本地阅读的电子书。",
            "ja": "これは日本語の文章です。",
            "ko": "이것은 한국어 문장입니다.",
            "ru": "Это русский текст для проверки.",
            "ar": "هذا نص عربي للاختبار.",
            "hi": "यह हिंदी में एक परीक्षण वाक्य है।",
            "th": "นี่คือข้อความภาษาไทยสำหรับทดสอบ",
            "el": "Αυτό είναι ένα ελληνικό κείμενο.",
            "he": "זהו טקסט בעברית לבדיקה.",
            "uk": "Це український текст для перевірки.",
        }
        for expected, text in samples.items():
            self.assertEqual(detect_language(text), expected, text)

    def test_latin_function_words(self):
        self.assertEqual(detect_language("Bonjour, ceci est une phrase en français avec le mot merci."), "fr")
        self.assertEqual(detect_language("Hola, este es un texto en español para probar la traducción."), "es")
        self.assertEqual(detect_language("Guten Tag, das ist ein deutscher Satz mit einem Wort für die Prüfung."), "de")
        self.assertEqual(detect_language("Olá, este é um texto em português para testar a tradução."), "pt")


class TranslationServiceTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.service = TranslationService(Path(self.tmp.name) / "translation")

    def tearDown(self):
        self.tmp.cleanup()

    def test_status_defaults_open_ready_and_sanitized(self):
        st = self.service.status()
        self.assertEqual(st["provider"], "mymemory")
        self.assertTrue(st["ready"])
        self.assertFalse(st["local"])
        self.assertEqual({p["id"] for p in st["providers"]}, {"mymemory", "libretranslate", "openai", "deepl"})
        self.assertEqual(st["default_target"], "zh-CN")
        self.assertEqual(st["settings"]["has_openai_api_key"], False)
        self.assertNotIn("openai_api_key", st["settings"])

    def test_mymemory_live_shape_and_cache_with_mocked_network(self):
        def fake_get(url, params=None, **kwargs):
            self.assertIn("mymemory", url)
            self.assertEqual(params["langpair"], "en|zh-CN")
            return FakeResponse({"responseStatus": 200, "responseData": {"translatedText": "你好，&quot;墨衡&quot;。"}})
        with patch("backend.translate.requests.get", side_effect=fake_get) as get:
            first = self.service.translate("Hello, MohPDF.", "auto", "zh-CN")
            self.assertEqual(first["translation"], '你好，"墨衡"。')
            self.assertEqual(first["detected_source"], "en")
            self.assertEqual(first["target"], "zh-CN")
            self.assertFalse(first["cached"])
            second = self.service.translate("Hello, MohPDF.", "auto", "zh-CN")
            self.assertTrue(second["cached"])
            self.assertEqual(second["translation"], first["translation"])
            self.assertEqual(get.call_count, 1)
        st = self.service.status()
        self.assertEqual(st["cache"]["hits"], 1)
        self.assertEqual(st["cache"]["misses"], 1)
        self.assertEqual(st["cache"]["entries"], 1)

    def test_identity_short_circuit_does_not_call_network(self):
        with patch("backend.translate.requests.get") as get:
            res = self.service.translate("这是中文。", "auto", "zh-CN")
            self.assertTrue(res["identity"])
            self.assertEqual(res["translation"], "这是中文。")
            self.assertEqual(res["detected_source"], "zh-CN")
            self.assertFalse(get.called)

    def test_long_text_is_segmented_by_utf8_budget_and_preserves_breaks(self):
        calls = []

        class FakeProvider:
            label = "测试分段器"
            max_bytes = 45

            def ready(self, settings):
                return True, ""

            def translate(self, text, source, target, settings):
                calls.append(text)
                return "[" + text[:4] + "]"

        from backend.translate import PROVIDERS, _Provider
        original = PROVIDERS["mymemory"]
        PROVIDERS["mymemory"] = FakeProvider()  # type: ignore[assignment]
        try:
            text = "Hello readers, this is a deliberately long sentence. It should become several safe pieces!\n\nSecond paragraph stays separate."
            res = self.service.translate(text, "en", "zh-CN")
            self.assertGreater(len(calls), 1)
            for chunk in calls:
                self.assertLessEqual(len(chunk.encode("utf-8")), 45)
            self.assertIn("\n\n", res["translation"])
            self.assertTrue(res["translation"].endswith("[" + calls[-1][:4] + "]"))
        finally:
            PROVIDERS["mymemory"] = original

    def test_provider_failures_are_actionable_and_not_cached(self):
        with patch("backend.translate.requests.get", return_value=FakeResponse({"quotaFinished": True, "responseData": {"translatedText": "x"}})):
            with self.assertRaisesRegex(TranslationError, "额度"):
                self.service.translate("Hello world.", "auto", "zh-CN")
        with patch("backend.translate.requests.get", return_value=FakeResponse({}, status_code=429)):
            with self.assertRaisesRegex(TranslationError, "频繁|额度"):
                self.service.translate("Hello world.", "auto", "zh-CN")
        with patch("backend.translate.requests.get", side_effect=requests.ConnectionError("offline")):
            with self.assertRaisesRegex(TranslationError, "不可达"):
                self.service.translate("Hello world.", "auto", "zh-CN")
        self.assertEqual(self.service.status()["cache"]["entries"], 0)

    def test_openai_compatible_settings_payload_cache_and_secret_sanitization(self):
        st = self.service.save_settings({"provider": "openai", "openai_endpoint": "http://127.0.0.1:9999/v1",
                                         "openai_model": "mohe-translator", "openai_api_key": "sk-local-secret"})
        self.assertEqual(st["provider"], "openai")
        self.assertTrue(st["ready"])
        self.assertTrue(st["settings"]["has_openai_api_key"])
        self.assertNotIn("sk-local-secret", json.dumps(st))
        response = FakeResponse({"choices": [{"message": {"content": "こんにちは、世界。"}}]})
        with patch("backend.translate.requests.post", return_value=response) as post:
            res = self.service.translate("Hello, world.", "auto", "ja")
            self.assertEqual(res["provider"], "openai")
            self.assertEqual(res["target_name"], "日语")
            self.assertEqual(res["translation"], "こんにちは、世界。")
            args, kwargs = post.call_args
            self.assertEqual(args[0], "http://127.0.0.1:9999/v1/chat/completions")
            self.assertEqual(kwargs["headers"]["Authorization"], "Bearer sk-local-secret")
            self.assertEqual(kwargs["json"]["model"], "mohe-translator")
            self.assertFalse(kwargs["json"]["stream"])
            self.assertIn("Japanese", kwargs["json"]["messages"][0]["content"])
            self.assertIn("Hello, world.", kwargs["json"]["messages"][1]["content"])
        # Settings and cache survive a new service instance (cold restart).
        again = TranslationService(Path(self.tmp.name) / "translation")
        st2 = again.status()
        self.assertEqual(st2["settings"]["openai_model"], "mohe-translator")
        self.assertTrue(st2["settings"]["has_openai_api_key"])
        self.assertEqual(st2["cache"]["entries"], 1)
        with patch("backend.translate.requests.post") as post:
            cached = again.translate("Hello, world.", "auto", "ja")
            self.assertTrue(cached["cached"])
            self.assertFalse(post.called)

    def test_unconfigured_provider_refuses_without_network(self):
        st = self.service.save_settings({"provider": "openai", "openai_model": "", "openai_endpoint": "http://127.0.0.1:9999/v1"})
        self.assertFalse(st["ready"])
        self.assertIn("模型", st["reason"])
        with patch("backend.translate.requests.post") as post:
            with self.assertRaisesRegex(TranslationError, "尚未就绪"):
                self.service.translate("Hello.", "en", "zh-CN")
            self.assertFalse(post.called)

    def test_libre_translate_adapter_and_secret_retention(self):
        self.service.save_settings({"provider": "libretranslate", "libre_endpoint": "http://127.0.0.1:7777",
                                    "libre_api_key": "libre-secret"})
        self.service.save_settings({"openai_model": "abc", "libre_api_key": ""})
        st = self.service.status()
        self.assertTrue(st["settings"]["has_libre_api_key"], "blank secret input keeps the saved key")
        with patch("backend.translate.requests.post", return_value=FakeResponse({"translatedText": "Bonjour le monde"})) as post:
            res = self.service.translate("Hello world", "en", "fr")
            self.assertEqual(res["translation"], "Bonjour le monde")
            args, kwargs = post.call_args
            self.assertEqual(args[0], "http://127.0.0.1:7777/translate")
            self.assertEqual(kwargs["json"]["source"], "en")
            self.assertEqual(kwargs["json"]["target"], "fr")
            self.assertEqual(kwargs["json"]["api_key"], "libre-secret")
        st = self.service.save_settings({"clear_keys": ["libre_api_key"]})
        self.assertFalse(st["settings"]["has_libre_api_key"])

    def test_deepl_adapter_target_mapping_and_endpoint_choice(self):
        self.service.save_settings({"provider": "deepl", "deepl_api_key": "dummy-key:fx"})
        with patch("backend.translate.requests.post", return_value=FakeResponse({"translations": [{"text": "世界，你好。"}]})) as post:
            res = self.service.translate("Hello, world.", "en", "zh-CN")
            self.assertEqual(res["translation"], "世界，你好。")
            args, kwargs = post.call_args
            self.assertEqual(args[0], "https://api-free.deepl.com/v2/translate")
            self.assertEqual(kwargs["headers"]["Authorization"], "DeepL-Auth-Key dummy-key:fx")
            self.assertEqual(kwargs["data"]["target_lang"], "ZH-HANS")
            self.assertEqual(kwargs["data"]["source_lang"], "EN")

    def test_validation_limits_batch_and_cache_clear(self):
        with self.assertRaises(TranslationError):
            self.service.translate("   ", "auto", "zh-CN")
        with self.assertRaises(TranslationError):
            self.service.translate("x" * (MAX_TEXT_CHARS + 1), "auto", "zh-CN")
        with self.assertRaises(TranslationError):
            self.service.batch([], "en", "zh-CN")
        with self.assertRaises(TranslationError):
            self.service.save_settings({"provider": "openai", "openai_endpoint": "file:///etc/passwd"})
        fake = lambda *a, **k: FakeResponse({"responseStatus": 200, "responseData": {"translatedText": "你好"}})
        with patch("backend.translate.requests.get", side_effect=fake):
            batch = self.service.batch(["Hello", "Good morning"], "auto", "zh-CN")
            self.assertEqual(batch["count"], 2)
            self.assertEqual([x["original"] for x in batch["items"]], ["Hello", "Good morning"])
            self.assertEqual({x["target"] for x in batch["items"]}, {"zh-CN"})
            self.assertGreaterEqual(self.service.status()["cache"]["entries"], 1)
        st = self.service.clear_cache()
        self.assertEqual(st["cache"]["entries"], 0)
        self.assertEqual(st["cache"]["hits"], 0)


if __name__ == "__main__":
    unittest.main()
