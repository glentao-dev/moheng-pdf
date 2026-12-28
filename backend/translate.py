"""墨衡 PDF 多语言翻译内核。

一个翻译服务，四种可切换的连接方式：
  * MyMemory 公共开放接口（开箱即用，无需密钥，文本会发送给该服务）；
  * LibreTranslate（自托管或公共实例）；
  * OpenAI 兼容 Chat Completions（Strata / Ollama / LM Studio / vLLM 等本地模型）；
  * DeepL（官方 API，需要密钥）。

所有提供商都经过同一套语言识别、长文分段、结果缓存和偏好保存逻辑。
网络请求在用户明确选择该提供商并提交文本后才发生；缓存只写入本机数据目录。
"""
from __future__ import annotations

from collections import OrderedDict
from copy import deepcopy
from datetime import datetime, timezone
import hashlib
import html as html_lib
import json
import os
from pathlib import Path
import re
import threading
import time
from typing import Any

import requests


MAX_TEXT_CHARS = 12000
MAX_BATCH_ITEMS = 50
MAX_BATCH_CHARS = 60000
MAX_CACHE_ENTRIES = 1500


class TranslationError(ValueError):
    """面向用户的翻译错误（内容无效、未配置或远端服务失败）。"""


LANGUAGES: list[dict[str, str]] = [
    {"code": "zh-CN", "name": "简体中文", "native": "简体中文", "english": "Chinese (Simplified)"},
    {"code": "zh-TW", "name": "繁体中文", "native": "繁體中文", "english": "Chinese (Traditional)"},
    {"code": "en", "name": "英语", "native": "English", "english": "English"},
    {"code": "ja", "name": "日语", "native": "日本語", "english": "Japanese"},
    {"code": "ko", "name": "韩语", "native": "한국어", "english": "Korean"},
    {"code": "fr", "name": "法语", "native": "Français", "english": "French"},
    {"code": "de", "name": "德语", "native": "Deutsch", "english": "German"},
    {"code": "es", "name": "西班牙语", "native": "Español", "english": "Spanish"},
    {"code": "pt", "name": "葡萄牙语", "native": "Português", "english": "Portuguese"},
    {"code": "it", "name": "意大利语", "native": "Italiano", "english": "Italian"},
    {"code": "nl", "name": "荷兰语", "native": "Nederlands", "english": "Dutch"},
    {"code": "ru", "name": "俄语", "native": "Русский", "english": "Russian"},
    {"code": "uk", "name": "乌克兰语", "native": "Українська", "english": "Ukrainian"},
    {"code": "pl", "name": "波兰语", "native": "Polski", "english": "Polish"},
    {"code": "cs", "name": "捷克语", "native": "Čeština", "english": "Czech"},
    {"code": "ro", "name": "罗马尼亚语", "native": "Română", "english": "Romanian"},
    {"code": "hu", "name": "匈牙利语", "native": "Magyar", "english": "Hungarian"},
    {"code": "el", "name": "希腊语", "native": "Ελληνικά", "english": "Greek"},
    {"code": "sv", "name": "瑞典语", "native": "Svenska", "english": "Swedish"},
    {"code": "da", "name": "丹麦语", "native": "Dansk", "english": "Danish"},
    {"code": "fi", "name": "芬兰语", "native": "Suomi", "english": "Finnish"},
    {"code": "no", "name": "挪威语", "native": "Norsk", "english": "Norwegian"},
    {"code": "tr", "name": "土耳其语", "native": "Türkçe", "english": "Turkish"},
    {"code": "ar", "name": "阿拉伯语", "native": "العربية", "english": "Arabic"},
    {"code": "he", "name": "希伯来语", "native": "עברית", "english": "Hebrew"},
    {"code": "fa", "name": "波斯语", "native": "فارسی", "english": "Persian"},
    {"code": "ur", "name": "乌尔都语", "native": "اردو", "english": "Urdu"},
    {"code": "hi", "name": "印地语", "native": "हिन्दी", "english": "Hindi"},
    {"code": "bn", "name": "孟加拉语", "native": "বাংলা", "english": "Bengali"},
    {"code": "ta", "name": "泰米尔语", "native": "தமிழ்", "english": "Tamil"},
    {"code": "th", "name": "泰语", "native": "ไทย", "english": "Thai"},
    {"code": "vi", "name": "越南语", "native": "Tiếng Việt", "english": "Vietnamese"},
    {"code": "id", "name": "印度尼西亚语", "native": "Bahasa Indonesia", "english": "Indonesian"},
    {"code": "ms", "name": "马来语", "native": "Bahasa Melayu", "english": "Malay"},
    {"code": "tl", "name": "菲律宾语", "native": "Filipino", "english": "Filipino"},
    {"code": "sw", "name": "斯瓦希里语", "native": "Kiswahili", "english": "Swahili"},
]
_LANG_BY_CODE = {x["code"]: x for x in LANGUAGES}
_LANG_ALIASES = {
    "zh": "zh-CN", "zh-cn": "zh-CN", "zh-hans": "zh-CN", "zh-sg": "zh-CN", "chinese": "zh-CN",
    "zh-tw": "zh-TW", "zh-hk": "zh-TW", "zh-hant": "zh-TW", "zh-mo": "zh-TW",
    "en-us": "en", "en-gb": "en", "eng": "en", "ja-jp": "ja", "jp": "ja", "ko-kr": "ko", "kr": "ko",
}
_NO_SPACE_TARGETS = {"zh-CN", "zh-TW", "ja", "ko", "th", "yue"}

_STOPWORDS: dict[str, set[str]] = {
    "en": set("the and of to in is that for with this you are was on as it be by not have from at or an we can will your".split()),
    "fr": set("le la les des une est et pour avec dans ce cette je vous nous pas sur qui bonjour merci du au aux".split()),
    "de": set("der die das und ist nicht mit für von zu den dem ein eine ich sie auf bitte danke auch als".split()),
    "es": set("el los las una que por para con en es del se un como hola gracias está este esta son más".split()),
    "pt": set("o os as uma que por para com em é do da dos das um não como olá obrigado está este esta são".split()),
    "it": set("il lo gli una che per con non sono del della questo questa ciao grazie è un come anche".split()),
    "nl": set("de het een en van is niet met voor op dat ik je wij zijn ook deze dit goed dank".split()),
    "tr": set("ve bir bu ile için değil ben sen de da çok ne nasıl teşekkürler merhaba olan".split()),
    "id": set("dan yang ini itu untuk dengan tidak dari dalam adalah saya anda akan pada juga bisa".split()),
    "ms": set("dan yang ini itu untuk dengan tidak dari dalam ialah saya anda akan pada juga boleh".split()),
    "vi": set("và của là không có những được một cho với tôi bạn này đó trong người xin chào cảm ơn".split()),
    "pl": set("i nie to jest się w na do z że jak dla że ten ta są być dzień dobry dziękuję".split()),
    "sv": set("och att det som en på är av för med inte jag du vi den här detta hej tack".split()),
    "no": set("og det er en et til av for ikke som med jeg du vi den her dette hei takk".split()),
    "da": set("og det er en et til af for ikke som med jeg du vi den her dette hej tak".split()),
    "fi": set("ja on ei se että oli olen sinä hän kanssa tämä kuin myös hyvää kiitos".split()),
    "cs": set("a je to se na že v do jsem není pro jak ten tato jsou dobrý den děkuji".split()),
    "ro": set("și este nu cu pentru care din pe la un o sunt acest această bună mulțumesc".split()),
    "hu": set("és nem az egy hogy van is meg ez te én ön köszönöm jó napot".split()),
}


def _now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def language_name(code: str) -> str:
    if code == "auto":
        return "自动检测"
    return _LANG_BY_CODE.get(code, {}).get("name", code or "未知")


def canonical_language(code: Any, allow_auto: bool = False) -> str:
    raw = str(code or "").strip()
    if allow_auto and raw.lower() in ("", "auto", "detect", "自动"):
        return "auto"
    key = raw.lower().replace("_", "-")
    if key in ("auto", "detect"):
        raise TranslationError("目标语言需要明确指定")
    code_out = _LANG_ALIASES.get(key, key)
    # Preserve the catalog casing for region variants.
    for item in LANGUAGES:
        if item["code"].lower() == code_out.lower():
            return item["code"]
    raise TranslationError(f"暂不支持的语言代码：{raw or '（空）'}")


def detect_language(text: str) -> str:
    """轻量脚本统计 + 常见拉丁语功能词识别，不依赖额外模型。"""
    sample = str(text or "")[:6000]
    counts = {"han": 0, "kana": 0, "hangul": 0, "latin": 0, "cyrillic": 0, "arabic": 0,
              "hebrew": 0, "greek": 0, "devanagari": 0, "bengali": 0, "tamil": 0, "thai": 0}
    for ch in sample:
        o = ord(ch)
        if 0x3040 <= o <= 0x30FF or 0x31F0 <= o <= 0x31FF:
            counts["kana"] += 1
        elif 0xAC00 <= o <= 0xD7AF or 0x1100 <= o <= 0x11FF:
            counts["hangul"] += 1
        elif 0x4E00 <= o <= 0x9FFF or 0x3400 <= o <= 0x4DBF:
            counts["han"] += 1
        elif ("A" <= ch <= "Z") or ("a" <= ch <= "z") or 0x00C0 <= o <= 0x024F:
            counts["latin"] += 1
        elif 0x0400 <= o <= 0x052F:
            counts["cyrillic"] += 1
        elif 0x0600 <= o <= 0x06FF or 0x0750 <= o <= 0x077F:
            counts["arabic"] += 1
        elif 0x0590 <= o <= 0x05FF:
            counts["hebrew"] += 1
        elif 0x0370 <= o <= 0x03FF:
            counts["greek"] += 1
        elif 0x0900 <= o <= 0x097F:
            counts["devanagari"] += 1
        elif 0x0980 <= o <= 0x09FF:
            counts["bengali"] += 1
        elif 0x0B80 <= o <= 0x0BFF:
            counts["tamil"] += 1
        elif 0x0E00 <= o <= 0x0E7F:
            counts["thai"] += 1
    if counts["kana"] >= 1:
        return "ja"
    if counts["hangul"] >= 1:
        return "ko"
    if counts["han"] >= 1:
        return "zh-CN"
    for key, lang in (("cyrillic", "ru"), ("greek", "el"), ("hebrew", "he"), ("thai", "th"),
                      ("devanagari", "hi"), ("bengali", "bn"), ("tamil", "ta")):
        if counts[key] >= 1:
            if key == "cyrillic" and re.search(r"[іїєґІЇЄҐ]", sample):
                return "uk"
            return lang
    if counts["arabic"] >= 1:
        if re.search(r"[ٹڈڑںے]", sample):
            return "ur"
        if re.search(r"[پچژگکگ]", sample):
            return "fa"
        return "ar"
    if counts["latin"] >= 1:
        normalized = sample.lower().replace("’", "'")
        if re.search(r"[ãõ]", normalized):
            return "pt"
        if re.search(r"[ñ¿¡]", normalized):
            return "es"
        if re.search(r"[äöüß]", normalized):
            return "de"
        if re.search(r"[àâçèêëîïôùûüÿœ]", normalized):
            return "fr"
        if re.search(r"[ğışİ]", normalized):
            return "tr"
        if re.search(r"[ơưđạảấầẩẫậắằẳẵặẹẻẽếềểễệỉịọỏốồổỗộớờởỡợụủứừửữựỳỵỷỹ]", normalized):
            return "vi"
        words = re.findall(r"[a-zà-ÿğışçöü]+", normalized)
        scores: dict[str, float] = {}
        for lang, words_set in _STOPWORDS.items():
            scores[lang] = sum(1 for w in words if w in words_set)
        if words:
            best = max(scores, key=lambda k: scores[k])
            if scores[best] > 0:
                return best
        return "en"
    return "en"


def _provider_join(target: str) -> str:
    return "" if target in _NO_SPACE_TARGETS else " "


def _split_long_piece(piece: str, max_bytes: int) -> list[str]:
    """按 UTF-8 字节预算切分过长片段，优先在空白或标点后断开。"""
    out: list[str] = []
    rest = piece.strip()
    while rest:
        total = 0
        cut = 0
        for ch in rest:
            n = len(ch.encode("utf-8"))
            if cut > 0 and total + n > max_bytes:
                break
            total += n
            cut += 1
        if cut <= 0:
            cut = 1
        if cut < len(rest):
            window = rest[:cut]
            pos = max((window.rfind(c) for c in " \t,.;:，。；：、!?！？"), default=-1)
            if pos >= max(1, cut // 3):
                cut = pos + 1
        head, rest = rest[:cut].strip(), rest[cut:].lstrip()
        if head:
            out.append(head)
    return out


def _line_pieces(line: str, max_bytes: int) -> list[str]:
    """一行内先按句末标点分句，再按字节配额合包或硬切。"""
    line = line.strip()
    if not line:
        return []
    if len(line.encode("utf-8")) <= max_bytes:
        return [line]
    sentences = [s.strip() for s in re.split(r"(?<=[。！？!?；;])|(?<=\.)(?=\s)", line) if s.strip()]
    units: list[str] = []
    for sentence in sentences:
        if len(sentence.encode("utf-8")) <= max_bytes:
            units.append(sentence)
        else:
            units.extend(_split_long_piece(sentence, max_bytes))
    packed: list[str] = []
    buffer = ""
    for unit in units:
        candidate = (buffer + " " + unit).strip() if buffer else unit
        if buffer and len(candidate.encode("utf-8")) <= max_bytes:
            buffer = candidate
        else:
            if buffer:
                packed.append(buffer)
            buffer = unit
    if buffer:
        packed.append(buffer)
    return packed


class _Provider:
    id = ""
    label = ""
    description = ""
    local = False
    max_bytes = 3600
    default_endpoint = ""

    def ready(self, settings: dict[str, Any]) -> tuple[bool, str]:
        return True, ""

    def translate(self, text: str, source: str, target: str, settings: dict[str, Any]) -> str:
        raise NotImplementedError


class MyMemoryProvider(_Provider):
    id = "mymemory"
    label = "MyMemory 开放翻译"
    description = "免密钥即可使用，支持数十种语言；单次约 500 字节分段，公共接口有每日额度。"
    local = False
    max_bytes = 450
    endpoint = "https://api.mymemory.translated.net/get"

    def translate(self, text: str, source: str, target: str, settings: dict[str, Any]) -> str:
        params: dict[str, Any] = {"q": text, "langpair": f"{source}|{target}"}
        email = str(settings.get("mymemory_email") or "").strip()
        if email:
            params["de"] = email
        resp = None
        last_error: Exception | None = None
        # The public endpoint occasionally closes a connection mid-handshake.
        # A short bounded retry makes single selections resilient without
        # hammering the free service (and without retrying quota errors).
        for attempt in range(3):
            try:
                resp = requests.get(self.endpoint, params=params, timeout=(5, 22),
                                    headers={"User-Agent": "MohPDF/2.2 local document workbench"})
                break
            except requests.RequestException as exc:
                last_error = exc
                if attempt < 2:
                    time.sleep(0.45 * (attempt + 1))
        if resp is None:
            raise TranslationError("MyMemory 服务暂时不可达，请检查网络，或在翻译设置中改用本地模型 / 其他提供商。") from last_error
        if resp.status_code == 429:
            raise TranslationError("MyMemory 免费接口请求过于频繁或今日额度已用完，可稍后重试、填写联系邮箱或切换其他翻译提供商。")
        if resp.status_code != 200:
            raise TranslationError(f"MyMemory 返回 HTTP {resp.status_code}，当前未能取得译文。")
        try:
            data = resp.json()
        except ValueError as exc:
            raise TranslationError("MyMemory 返回了无法解析的内容。") from exc
        status = data.get("responseStatus")
        translated = str((data.get("responseData") or {}).get("translatedText") or "").strip()
        if data.get("quotaFinished"):
            raise TranslationError("MyMemory 今日免费翻译额度已用完，可填写联系邮箱提升额度或切换其他翻译提供商。")
        if str(status) not in ("200", "None") or not translated:
            detail = str(data.get("responseDetails") or "未返回译文")
            raise TranslationError("MyMemory 翻译未完成：" + detail[:180])
        if translated.upper().startswith("MYMEMORY WARNING") or translated.upper() == "QUERY LENGTH LIMIT EXCEEDED":
            raise TranslationError("MyMemory 拒绝了本次请求：额度、频率或文本长度受到限制。")
        return html_lib.unescape(translated)


class LibreTranslateProvider(_Provider):
    id = "libretranslate"
    label = "LibreTranslate"
    description = "可连接自托管实例或公共节点，支持 api_key；default_endpoint 可在本机离线部署。"
    local = False
    max_bytes = 2600
    default_endpoint = "http://127.0.0.1:5000"

    def ready(self, settings: dict[str, Any]) -> tuple[bool, str]:
        endpoint = str(settings.get("libre_endpoint") or "").strip()
        if not endpoint:
            return False, "请先填写 LibreTranslate 实例地址。"
        return True, ""

    @staticmethod
    def _code(code: str) -> str:
        return {"zh-CN": "zh", "zh-TW": "zt"}.get(code, code)

    def translate(self, text: str, source: str, target: str, settings: dict[str, Any]) -> str:
        endpoint = str(settings.get("libre_endpoint") or self.default_endpoint).rstrip("/")
        url = endpoint if endpoint.endswith("/translate") else endpoint + "/translate"
        payload: dict[str, Any] = {"q": text, "source": "auto" if source == "auto" else self._code(source),
                                   "target": self._code(target), "format": "text"}
        key = str(settings.get("libre_api_key") or "").strip()
        if key:
            payload["api_key"] = key
        try:
            resp = requests.post(url, json=payload, timeout=(4, 25))
        except requests.RequestException as exc:
            raise TranslationError("LibreTranslate 实例不可达，请检查地址与服务状态。") from exc
        if resp.status_code != 200:
            raise TranslationError(f"LibreTranslate 返回 HTTP {resp.status_code}，请检查语言对、节点权限或密钥。")
        try:
            translated = str(resp.json().get("translatedText") or "").strip()
        except ValueError as exc:
            raise TranslationError("LibreTranslate 返回了无法解析的内容。") from exc
        if not translated:
            raise TranslationError("LibreTranslate 未返回译文。")
        return translated


class OpenAICompatibleProvider(_Provider):
    id = "openai"
    label = "OpenAI 兼容 / 本地模型"
    description = "连接 Strata、Ollama、LM Studio、vLLM 等 /v1/chat/completions 接口；本地端点可离线翻译，文本不出本机。"
    local = True
    max_bytes = 5200
    default_endpoint = "http://127.0.0.1:8090/v1"

    def ready(self, settings: dict[str, Any]) -> tuple[bool, str]:
        endpoint = str(settings.get("openai_endpoint") or "").strip()
        model = str(settings.get("openai_model") or "").strip()
        if not endpoint:
            return False, "请填写 OpenAI 兼容端点地址，例如 http://127.0.0.1:8090/v1。"
        if not model:
            return False, "请填写本地或远端模型名称，例如 qwen2.5:7b。"
        return True, ""

    def translate(self, text: str, source: str, target: str, settings: dict[str, Any]) -> str:
        endpoint = str(settings.get("openai_endpoint") or self.default_endpoint).rstrip("/")
        url = endpoint if endpoint.endswith("/chat/completions") else endpoint + "/chat/completions"
        model = str(settings.get("openai_model") or "").strip()
        source_name = _LANG_BY_CODE.get(source, {}).get("english", source)
        target_name = _LANG_BY_CODE.get(target, {}).get("english", target)
        headers = {"Content-Type": "application/json"}
        key = str(settings.get("openai_api_key") or "").strip()
        if key:
            headers["Authorization"] = "Bearer " + key
        payload = {
            "model": model, "temperature": 0.2, "stream": False,
            "messages": [
                {"role": "system", "content": "You are a professional translator. Translate the user's text from "
                 f"{source_name} to {target_name}. Preserve meaning, tone and punctuation. Output only the translation "
                 "without notes, labels, explanations or surrounding quotation marks."},
                {"role": "user", "content": text},
            ],
        }
        try:
            resp = requests.post(url, headers=headers, json=payload, timeout=(5, 90))
        except requests.RequestException as exc:
            raise TranslationError("无法连接 OpenAI 兼容端点，请确认本地模型服务已启动且地址、模型名称正确。") from exc
        if resp.status_code == 401:
            raise TranslationError("OpenAI 兼容端点拒绝了密钥（HTTP 401），请检查翻译设置中的 API Key。")
        if resp.status_code == 404:
            raise TranslationError("OpenAI 兼容端点或模型不存在（HTTP 404），请检查端点地址与模型名称。")
        if resp.status_code != 200:
            raise TranslationError(f"OpenAI 兼容端点返回 HTTP {resp.status_code}，翻译未完成。")
        try:
            data = resp.json()
            content = data["choices"][0]["message"]["content"]
            if isinstance(content, list):
                content = "".join(str(x.get("text") or "") for x in content if isinstance(x, dict))
            translated = str(content or "").strip()
        except (ValueError, KeyError, IndexError, TypeError) as exc:
            raise TranslationError("OpenAI 兼容端点返回结构中没有可用译文。") from exc
        if not translated:
            raise TranslationError("模型未返回译文，请检查模型是否已加载。")
        return translated


class DeepLProvider(_Provider):
    id = "deepl"
    label = "DeepL"
    description = "使用 DeepL 官方 API，需要 API Key；Free 密钥以 :fx 结尾，会自动选择免费端点。"
    local = False
    max_bytes = 4800

    def ready(self, settings: dict[str, Any]) -> tuple[bool, str]:
        if not str(settings.get("deepl_api_key") or "").strip():
            return False, "请先在翻译设置中填写 DeepL API Key。"
        return True, ""

    @staticmethod
    def _target(code: str) -> str:
        return {"zh-CN": "ZH-HANS", "zh-TW": "ZH-HANT", "en": "EN-US", "pt": "PT-PT", "pt-BR": "PT-BR"}.get(code, code.upper())

    def translate(self, text: str, source: str, target: str, settings: dict[str, Any]) -> str:
        key = str(settings.get("deepl_api_key") or "").strip()
        endpoint = "https://api-free.deepl.com/v2/translate" if key.endswith(":fx") else "https://api.deepl.com/v2/translate"
        form: dict[str, Any] = {"text": text, "target_lang": self._target(target)}
        if source != "auto":
            form["source_lang"] = source.split("-")[0].upper()
        try:
            resp = requests.post(endpoint, data=form, headers={"Authorization": "DeepL-Auth-Key " + key}, timeout=(5, 35))
        except requests.RequestException as exc:
            raise TranslationError("DeepL 服务暂时不可达，请检查网络连接。") from exc
        if resp.status_code in (401, 403):
            raise TranslationError("DeepL 拒绝了密钥或当前套餐，请检查翻译设置中的 API Key。")
        if resp.status_code == 456:
            raise TranslationError("DeepL 本月翻译额度已用完。")
        if resp.status_code != 200:
            raise TranslationError(f"DeepL 返回 HTTP {resp.status_code}，翻译未完成。")
        try:
            translated = str(resp.json()["translations"][0]["text"]).strip()
        except (ValueError, KeyError, IndexError, TypeError) as exc:
            raise TranslationError("DeepL 返回结构中没有可用译文。") from exc
        if not translated:
            raise TranslationError("DeepL 未返回译文。")
        return translated


PROVIDERS: dict[str, _Provider] = {
    "mymemory": MyMemoryProvider(), "libretranslate": LibreTranslateProvider(),
    "openai": OpenAICompatibleProvider(), "deepl": DeepLProvider(),
}

DEFAULT_SETTINGS: dict[str, Any] = {
    "provider": "mymemory",
    "mymemory_email": "",
    "libre_endpoint": "http://127.0.0.1:5000",
    "libre_api_key": "",
    "openai_endpoint": "http://127.0.0.1:8090/v1",
    "openai_model": "",
    "openai_api_key": "",
    "deepl_api_key": "",
}
_SECRET_KEYS = ("libre_api_key", "openai_api_key", "deepl_api_key")
_PLAIN_KEYS = ("mymemory_email", "libre_endpoint", "openai_endpoint", "openai_model")


class TranslationService:
    def __init__(self, root: str | Path):
        self.dir = Path(root)
        self.dir.mkdir(parents=True, exist_ok=True)
        self.settings_path = self.dir / "translation-settings.json"
        self.cache_path = self.dir / "translation-cache.json"
        self._lock = threading.RLock()
        self._settings = deepcopy(DEFAULT_SETTINGS)
        self._cache: OrderedDict[str, dict[str, Any]] = OrderedDict()
        self._hits = 0
        self._misses = 0
        self._load()

    def _load(self) -> None:
        try:
            raw = json.loads(self.settings_path.read_text(encoding="utf-8"))
            if isinstance(raw, dict) and isinstance(raw.get("settings"), dict):
                raw = raw["settings"]
            if isinstance(raw, dict):
                for key in DEFAULT_SETTINGS:
                    if key in raw and isinstance(raw[key], str):
                        self._settings[key] = raw[key]
                if self._settings.get("provider") not in PROVIDERS:
                    self._settings["provider"] = "mymemory"
        except (OSError, ValueError, TypeError):
            pass
        try:
            raw = json.loads(self.cache_path.read_text(encoding="utf-8"))
            for key, value in (raw.get("items") or {}).items():
                if isinstance(value, dict) and isinstance(value.get("translation"), str):
                    self._cache[str(key)] = value
            while len(self._cache) > MAX_CACHE_ENTRIES:
                self._cache.popitem(last=False)
        except (OSError, ValueError, TypeError):
            pass

    @staticmethod
    def _atomic_json(path: Path, payload: dict[str, Any]) -> None:
        tmp = path.with_name(path.name + ".tmp")
        tmp.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
        os.replace(tmp, path)

    def _flush_settings(self) -> None:
        self._atomic_json(self.settings_path, {"version": 1, "updated_at": _now(), "settings": self._settings})

    def _flush_cache(self) -> None:
        self._atomic_json(self.cache_path, {"version": 1, "updated_at": _now(), "items": self._cache})

    def status(self) -> dict[str, Any]:
        with self._lock:
            settings = deepcopy(self._settings)
            hits, misses = self._hits, self._misses
            entries = len(self._cache)
        providers = []
        for pid, provider in PROVIDERS.items():
            ok, why = provider.ready(settings)
            providers.append({"id": pid, "label": provider.label, "description": provider.description,
                              "local": provider.local, "ready": ok, "reason": why,
                              "default_endpoint": provider.default_endpoint})
        selected = PROVIDERS[settings["provider"]]
        current_ok, current_why = selected.ready(settings)
        public_settings = {"provider": settings["provider"]}
        for key in _PLAIN_KEYS:
            public_settings[key] = settings.get(key, "")
        for key in _SECRET_KEYS:
            public_settings["has_" + key] = bool(settings.get(key))
        return {"ok": True, "provider": settings["provider"], "provider_label": selected.label, "ready": current_ok,
                "reason": current_why, "local": selected.local, "providers": providers,
                "languages": LANGUAGES, "default_target": "zh-CN", "settings": public_settings,
                "limits": {"max_chars": MAX_TEXT_CHARS, "batch_items": MAX_BATCH_ITEMS, "batch_chars": MAX_BATCH_CHARS},
                "cache": {"entries": entries, "max_entries": MAX_CACHE_ENTRIES, "hits": hits, "misses": misses}}

    def save_settings(self, patch: dict[str, Any]) -> dict[str, Any]:
        if not isinstance(patch, dict):
            raise TranslationError("翻译设置应为对象")
        with self._lock:
            new = deepcopy(self._settings)
            if "provider" in patch:
                pid = str(patch.get("provider") or "").strip()
                if pid not in PROVIDERS:
                    raise TranslationError("未知的翻译提供商")
                new["provider"] = pid
            for key in _PLAIN_KEYS:
                if key in patch:
                    value = str(patch.get(key) or "").strip()
                    if len(value) > 800:
                        raise TranslationError(f"设置项 {key} 过长")
                    if key.endswith("endpoint") and value and not re.match(r"^https?://", value, re.I):
                        raise TranslationError("翻译端点需要以 http:// 或 https:// 开头")
                    if key == "mymemory_email" and value and not re.fullmatch(r"[^@\s]+@[^@\s]+\.[^@\s]+", value):
                        raise TranslationError("联系邮箱格式无效")
                    new[key] = value
            clear_keys = patch.get("clear_keys") or []
            if isinstance(clear_keys, str):
                clear_keys = [clear_keys]
            for key in _SECRET_KEYS:
                if key in clear_keys:
                    new[key] = ""
                elif key in patch and patch[key] not in (None, ""):
                    value = str(patch[key]).strip()
                    if len(value) > 2000:
                        raise TranslationError("API Key 过长")
                    new[key] = value
            selected = PROVIDERS[new["provider"]]
            ok, why = selected.ready(new)
            if not ok:
                # Configuration may be saved while incomplete, but the user
                # sees exactly why translation is not yet ready.
                pass
            self._settings = new
            self._flush_settings()
        return self.status()

    def clear_cache(self) -> dict[str, Any]:
        with self._lock:
            self._cache.clear()
            self._hits = self._misses = 0
            self._flush_cache()
        return self.status()

    @staticmethod
    def _cache_key(provider: str, source: str, target: str, text: str) -> str:
        material = json.dumps([provider, source, target, text], ensure_ascii=False)
        return hashlib.sha256(material.encode("utf-8")).hexdigest()

    def _translate_long(self, provider: _Provider, text: str, source: str, target: str, settings: dict[str, Any]) -> str:
        limit = max(16, int(provider.max_bytes))
        # Models with a large context (local OpenAI-compatible endpoints,
        # DeepL, LibreTranslate) receive the whole paragraph/chapter in one
        # request whenever it fits, preserving context instead of translating
        # headings and paragraphs in isolation.
        if len(text.encode("utf-8")) <= limit:
            return provider.translate(text.strip(), source, target, settings).strip()
        chunks: list[str] = []
        buffer = ""
        for line in re.split(r"\r\n|\r|\n", text):
            line = line.strip()
            if not line:
                if buffer:
                    chunks.append(buffer)
                    buffer = ""
                continue
            units = [line] if len(line.encode("utf-8")) <= limit else _line_pieces(line, limit)
            for unit in units:
                candidate = buffer + "\n" + unit if buffer else unit
                if buffer and len(candidate.encode("utf-8")) > limit:
                    chunks.append(buffer)
                    buffer = unit
                else:
                    buffer = candidate
        if buffer:
            chunks.append(buffer)
        # Small free endpoints (MyMemory: 450 bytes) are packed into the
        # fewest safe requests; paragraph-sized chunks are rejoined with a
        # blank line so long translations remain readable.
        translations = [provider.translate(chunk, source, target, settings).strip() for chunk in chunks]
        return "\n\n".join(x for x in translations if x).strip()

    def translate(self, text: Any, source: Any = "auto", target: Any = "zh-CN") -> dict[str, Any]:
        if not isinstance(text, str):
            raise TranslationError("待翻译内容应为文本")
        if not text.strip():
            raise TranslationError("请输入或在当前文档里选择要翻译的文字")
        if len(text) > MAX_TEXT_CHARS:
            raise TranslationError(f"单次翻译最多 {MAX_TEXT_CHARS} 个字符；整章可分段翻译，或缩小选择范围。")
        src = canonical_language(source, allow_auto=True)
        tgt = canonical_language(target, allow_auto=False)
        detected = detect_language(text) if src == "auto" else src
        started = time.perf_counter()
        with self._lock:
            settings = deepcopy(self._settings)
        pid = settings["provider"]
        provider = PROVIDERS[pid]
        base = {"source": src, "detected_source": detected, "target": tgt, "target_name": language_name(tgt),
                "characters": len(text), "provider": pid, "provider_label": provider.label}
        if detected == tgt:
            return {**base, "translation": text, "cached": False, "identity": True,
                    "elapsed_ms": int((time.perf_counter() - started) * 1000)}
        ok, why = provider.ready(settings)
        if not ok:
            raise TranslationError("当前翻译提供商尚未就绪：" + why)
        cache_key = self._cache_key(pid, detected, tgt, text)
        with self._lock:
            hit = self._cache.get(cache_key)
            if hit:
                self._cache.move_to_end(cache_key)
                self._hits += 1
                return {**base, "translation": hit["translation"], "cached": True, "identity": False,
                        "elapsed_ms": int((time.perf_counter() - started) * 1000)}
            self._misses += 1
        translated = self._translate_long(provider, text, detected, tgt, settings)
        if not translated.strip():
            raise TranslationError("翻译服务返回了空译文，请重试或更换提供商。")
        elapsed = int((time.perf_counter() - started) * 1000)
        entry = {"translation": translated, "provider": pid, "source": detected, "target": tgt,
                 "characters": len(text), "created_at": _now()}
        with self._lock:
            self._cache[cache_key] = entry
            self._cache.move_to_end(cache_key)
            while len(self._cache) > MAX_CACHE_ENTRIES:
                self._cache.popitem(last=False)
            try:
                self._flush_cache()
            except OSError:
                pass
        return {**base, "translation": translated, "cached": False, "identity": False, "elapsed_ms": elapsed}

    def batch(self, texts: Any, source: Any = "auto", target: Any = "zh-CN") -> dict[str, Any]:
        if not isinstance(texts, list) or not texts or not all(isinstance(x, str) for x in texts):
            raise TranslationError("批量翻译需要非空的文本列表")
        if len(texts) > MAX_BATCH_ITEMS:
            raise TranslationError(f"单批最多翻译 {MAX_BATCH_ITEMS} 段")
        if sum(len(x) for x in texts) > MAX_BATCH_CHARS:
            raise TranslationError(f"单批文本总长度最多 {MAX_BATCH_CHARS} 个字符")
        items = []
        started = time.perf_counter()
        for index, text in enumerate(texts):
            try:
                res = self.translate(text, source, target)
            except TranslationError as exc:
                raise TranslationError(f"第 {index + 1} 段翻译失败：{exc}") from exc
            items.append({"index": index, "original": text, **res})
        return {"ok": True, "items": items, "count": len(items), "source": canonical_language(source, allow_auto=True),
                "target": canonical_language(target), "characters": sum(len(x) for x in texts),
                "elapsed_ms": int((time.perf_counter() - started) * 1000)}


__all__ = ["TranslationService", "TranslationError", "PROVIDERS", "LANGUAGES", "detect_language",
           "canonical_language", "language_name", "MAX_TEXT_CHARS", "MAX_BATCH_ITEMS", "MAX_BATCH_CHARS"]
