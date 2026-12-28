"""墨衡 5.1 · 智编模型服务：本机模型发现 + 远程 OpenAI 兼容 API。
- 本机：探测 127.0.0.1 上常见的 OpenAI 兼容端点（Strata 8090 / 8080、Ollama 11434、LM Studio 1234）。
- 远程：任意 OpenAI 兼容 /v1/chat/completions 服务，内置 DeepSeek / OpenAI / OpenRouter 预设。
- API Key 只保存在本机数据目录，不通过 GET 返回、不写入日志。
"""
from __future__ import annotations

import json
import os
import socket
import time
import urllib.error
import urllib.request
from urllib.parse import urlparse
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path
from threading import RLock
from typing import Any

REMOTE_PRESETS = {
    "deepseek": {"label": "DeepSeek", "base_url": "https://api.deepseek.com/v1", "model": "deepseek-chat", "hint": "OpenAI 兼容；使用 DeepSeek API Key"},
    "openai": {"label": "OpenAI", "base_url": "https://api.openai.com/v1", "model": "gpt-4o-mini", "hint": "OpenAI API；也可填写兼容网关地址"},
    "openrouter": {"label": "OpenRouter", "base_url": "https://openrouter.ai/api/v1", "model": "openai/gpt-4o-mini", "hint": "OpenRouter 聚合 API"},
    "custom": {"label": "自定义兼容接口", "base_url": "", "model": "", "hint": "填写任何 OpenAI 兼容的 base_url，例如 http://192.168.1.10:8000/v1"},
}

LOCAL_DEFAULT_BASES = [
    "http://127.0.0.1:8090/v1",
    "http://127.0.0.1:8080/v1",
    "http://127.0.0.1:11434/v1",
    "http://127.0.0.1:1234/v1",
]

TASKS = {
    "polish": ("润色文稿", "润色以下文稿：保留事实、术语、数字、引文与原有结构，修正标点、语法、搭配和表达，使语言准确、简洁、连贯。只输出修订后的全文，不要解释修改过程。"),
    "summary": ("提炼摘要", "为以下文稿写摘要：先用 3 条要点概括核心内容，再给一段 150-250 字的摘要；不得编造原文没有的信息。"),
    "proofread": ("审读意见", "按出版编校标准审读以下文稿，列出最重要的问题与修改建议。按【差错】【疑误】【润色建议】分类，每条给出原文依据与改法，最后给出总体评价。"),
    "expand": ("扩写内容", "在不改变原意、事实与结构的前提下扩写以下文稿，补充必要的解释、过渡和例证；不要编造数据或引文。"),
    "continue": ("续写后文", "顺着以下文稿的语气、视角和结构续写 2-3 段，保持术语、人物、数字与事实一致，不重复原文。"),
    "titles": ("标题建议", "为以下文稿拟 6 个准确、克制、有信息量的标题，并各用一句话说明取舍理由。"),
    "custom": ("自定义指令", "请按用户的自定义指令处理以下文稿，保持原文事实与术语准确。"),
}


class AIError(RuntimeError):
    pass


def _is_loopback(base_url: str) -> bool:
    try:
        host = urlparse(base_url).hostname or ""
    except Exception:
        return False
    return host in ("127.0.0.1", "localhost", "::1")


def normalize_base(base_url: str) -> str:
    value = (base_url or "").strip().rstrip("/")
    if not value:
        return ""
    if "://" not in value:
        value = "http://" + value
    try:
        parsed = urlparse(value)
    except Exception:
        return ""
    if parsed.scheme not in ("http", "https") or not parsed.netloc:
        return ""
    # A user-typed complete endpoint is normalised back to its API root.
    for suffix in ("/chat/completions", "/completions"):
        if value.endswith(suffix):
            value = value[: -len(suffix)].rstrip("/")
            break
    path = urlparse(value).path.rstrip("/")
    if not path:
        value += "/v1"
    return value


class AIService:
    def __init__(self, root: str | Path):
        self.root = Path(root)
        self.root.mkdir(parents=True, exist_ok=True)
        self.path = self.root / "settings.json"
        self.lock = RLock()
        self.settings = self._defaults()
        self.last_scan: list[dict[str, Any]] = []
        self.scanned_at: float = 0.0
        self._load()

    @staticmethod
    def _defaults() -> dict[str, Any]:
        return {
            "mode": "local",
            "local": {"base_url": "", "model": ""},
            "remote": {"preset": "deepseek", "base_url": "", "model": "", "api_key": ""},
            "updated_at": "",
        }

    def _load(self) -> None:
        try:
            if self.path.is_file():
                data = json.loads(self.path.read_text(encoding="utf-8"))
                if isinstance(data, dict):
                    base = self._defaults()
                    base["mode"] = data.get("mode") if data.get("mode") in ("local", "remote") else "local"
                    for section in ("local", "remote"):
                        if isinstance(data.get(section), dict):
                            base[section].update({k: str(v or "") for k, v in data[section].items()})
                    base["updated_at"] = str(data.get("updated_at") or "")
                    self.settings = base
        except Exception:
            self.settings = self._defaults()

    def _save_file(self) -> None:
        tmp = self.path.with_suffix(".json.tmp")
        tmp.write_text(json.dumps(self.settings, ensure_ascii=False, indent=2), encoding="utf-8")
        os.replace(tmp, self.path)

    def public_settings(self) -> dict[str, Any]:
        with self.lock:
            s = json.loads(json.dumps(self.settings))
        key = s["remote"].pop("api_key", "")
        s["remote"]["has_key"] = bool(key)
        s["remote"]["key_hint"] = ("••••" + key[-4:]) if len(key) >= 4 else ("已保存" if key else "")
        s["tasks"] = [{"id": k, "label": v[0]} for k, v in TASKS.items()]
        s["presets"] = REMOTE_PRESETS
        return {"ok": True, "settings": s, "last_scan": self.last_scan, "scanned_at": self.scanned_at}

    def save_settings(self, body: dict[str, Any]) -> dict[str, Any]:
        if not isinstance(body, dict):
            raise AIError("设置格式无效")
        with self.lock:
            mode = str(body.get("mode") or self.settings.get("mode") or "local")
            if mode not in ("local", "remote"):
                raise AIError("模型来源应为 local 或 remote")
            self.settings["mode"] = mode
            for section in ("local", "remote"):
                incoming = body.get(section)
                if not isinstance(incoming, dict):
                    continue
                target = self.settings[section]
                for key in ("base_url", "model"):
                    if key in incoming:
                        val = str(incoming.get(key) or "").strip()
                        target[key] = normalize_base(val) if key == "base_url" and val else val[:500]
                if section == "remote":
                    if "preset" in incoming:
                        target["preset"] = str(incoming.get("preset") or "custom")[:40]
                    if incoming.get("clear_key") is True:
                        target["api_key"] = ""
                    elif str(incoming.get("api_key") or "").strip():
                        target["api_key"] = str(incoming.get("api_key")).strip()[:1000]
            self.settings["updated_at"] = time.strftime("%Y-%m-%dT%H:%M:%S")
            try:
                self._save_file()
            except OSError as exc:
                raise AIError(f"写入模型设置失败：{exc}") from exc
        return self.public_settings()

    # ── HTTP ───────────────────────────────────────────────────────
    @staticmethod
    def _request_json(base_url: str, path: str, api_key: str = "", payload: dict[str, Any] | None = None, timeout: float = 20.0) -> tuple[int, Any, float]:
        url = base_url.rstrip("/") + path
        headers = {"Accept": "application/json", "User-Agent": "MohengPDF/5.1 AI"}
        if payload is not None:
            headers["Content-Type"] = "application/json; charset=utf-8"
        if api_key:
            headers["Authorization"] = "Bearer " + api_key
        data = json.dumps(payload, ensure_ascii=False).encode("utf-8") if payload is not None else None
        req = urllib.request.Request(url, data=data, headers=headers, method="POST" if payload is not None else "GET")
        handlers = [urllib.request.ProxyHandler({})] if _is_loopback(base_url) else []
        opener = urllib.request.build_opener(*handlers)
        t0 = time.perf_counter()
        try:
            with opener.open(req, timeout=timeout) as resp:
                raw = resp.read()
                try:
                    parsed = json.loads(raw.decode("utf-8", "replace"))
                except Exception:
                    parsed = raw.decode("utf-8", "replace")
                return resp.status, parsed, (time.perf_counter() - t0) * 1000.0
        except urllib.error.HTTPError as exc:
            raw = b""
            try:
                raw = exc.read()
            except Exception:
                pass
            text = raw.decode("utf-8", "replace")
            return exc.code, text[:2000], (time.perf_counter() - t0) * 1000.0

    def _probe_local(self, base_url: str) -> dict[str, Any]:
        info: dict[str, Any] = {"base_url": base_url, "online": False, "models": [], "name": "", "error": ""}
        try:
            parsed = urlparse(base_url)
            info["name"] = f"{parsed.hostname}:{parsed.port or 80}"
        except Exception:
            info["name"] = base_url
        try:
            status, data, ms = self._request_json(base_url, "/models", api_key="lm-studio", timeout=1.6)
            if status == 200 and isinstance(data, dict):
                models: list[dict[str, Any]] = []
                for item in data.get("data") or []:
                    if not isinstance(item, dict):
                        continue
                    mid = str(item.get("id") or item.get("model") or "").strip()
                    if not mid:
                        continue
                    st = item.get("status")
                    state = st.get("value") if isinstance(st, dict) else item.get("state", "")
                    models.append({"id": mid, "state": str(state or ""), "context_length": item.get("context_length") or item.get("loaded_context_length") or item.get("max_context_length") or 0})
                info["models"] = models
                info["online"] = True
                info["latency_ms"] = round(ms, 1)
            else:
                info["error"] = str(data)[:220] if isinstance(data, str) else f"HTTP {status}"
        except Exception as exc:
            info["error"] = str(getattr(exc, "reason", exc))[:220]
        return info

    def _local_candidates(self) -> list[str]:
        raw: list[str] = []
        with self.lock:
            configured = self.settings["local"].get("base_url", "")
        if configured:
            raw.append(configured)
        env = os.environ.get("MOHPDF_LOCAL_AI_BASE") or os.environ.get("LM_STRATA_ENDPOINT")
        if env:
            raw.append(env)
        raw.extend(LOCAL_DEFAULT_BASES)
        out: list[str] = []
        for value in raw:
            norm = normalize_base(value)
            if norm and norm not in out:
                out.append(norm)
        return out

    def scan_local(self, force: bool = True) -> list[dict[str, Any]]:
        if not force and self.last_scan and time.time() - self.scanned_at < 15:
            return self.last_scan
        candidates = self._local_candidates()
        results: dict[str, dict[str, Any]] = {}
        with ThreadPoolExecutor(max_workers=min(6, max(1, len(candidates)))) as pool:
            futures = {pool.submit(self._probe_local, base): base for base in candidates}
            for future in as_completed(futures):
                base = futures[future]
                try:
                    results[base] = future.result()
                except Exception as exc:
                    results[base] = {"base_url": base, "online": False, "models": [], "name": base, "error": str(exc)[:200]}
        ordered = [results[b] for b in candidates if b in results]
        ordered.sort(key=lambda x: (not x["online"],))
        self.last_scan = ordered
        self.scanned_at = time.time()
        return ordered

    @staticmethod
    def _pick_model(models: list[dict[str, Any]]) -> str:
        ids = [m["id"] for m in models]
        for preferred in ("qwen4-35b-a3b-compact", "inkling-2-mini-sq-10"):
            if preferred in ids:
                return preferred
        for mid in ids:
            if "embed" not in mid.lower() and "rerank" not in mid.lower():
                return mid
        return ids[0] if ids else ""

    def _resolve(self, provider: str | None = None, override: dict[str, Any] | None = None) -> dict[str, str]:
        override = override or {}
        with self.lock:
            settings = json.loads(json.dumps(self.settings))
        mode = provider if provider in ("local", "remote") else settings.get("mode", "local")
        if mode == "local":
            base = normalize_base(str(override.get("base_url") or settings["local"].get("base_url") or ""))
            model = str(override.get("model") or settings["local"].get("model") or "").strip()
            if not base:
                scan = self.scan_local(force=False)
                online = [x for x in scan if x.get("online") and x.get("models")]
                if not online:
                    raise AIError("未发现可用的本机模型端点。请确认 Strata / Ollama / LM Studio 已启动，或在模型设置中填写本机地址。")
                best = online[0]
                base = best["base_url"]
                if not model:
                    model = self._pick_model(best["models"])
            if not model:
                status, data, _ = self._request_json(base, "/models", api_key="lm-studio", timeout=3.0)
                if status == 200 and isinstance(data, dict):
                    model = self._pick_model([{"id": str(x.get("id") or "")} for x in (data.get("data") or []) if isinstance(x, dict)])
            if not model:
                raise AIError("还没有选择本机模型，请先扫描本机模型端点并选择模型。")
            return {"mode": "local", "base_url": base, "model": model, "api_key": "lm-studio"}
        remote = settings["remote"]
        preset_id = str(override.get("preset") or remote.get("preset") or "custom")
        preset = REMOTE_PRESETS.get(preset_id, REMOTE_PRESETS["custom"])
        base = normalize_base(str(override.get("base_url") or remote.get("base_url") or preset.get("base_url") or ""))
        model = str(override.get("model") or remote.get("model") or preset.get("model") or "").strip()
        api_key = str(override.get("api_key") or remote.get("api_key") or "").strip()
        if not base:
            raise AIError("请先填写远程模型 API 地址（例如 https://api.deepseek.com/v1）。")
        if not model:
            raise AIError("请先填写远程模型名称。")
        if not api_key and not _is_loopback(base):
            raise AIError("请先在模型设置中填写远程 API Key。密钥只保存在本机。")
        return {"mode": "remote", "base_url": base, "model": model, "api_key": api_key}

    def list_models(self, body: dict[str, Any] | None = None) -> dict[str, Any]:
        body = body or {}
        provider = body.get("provider")
        with self.lock:
            mode = provider if provider in ("local", "remote") else self.settings.get("mode", "local")
            settings = json.loads(json.dumps(self.settings))
        if mode == "local":
            if body.get("base_url"):
                targets = [normalize_base(str(body["base_url"]))]
            else:
                targets = self._local_candidates()
            scans: list[dict[str, Any]] = []
            with ThreadPoolExecutor(max_workers=min(6, max(1, len(targets)))) as pool:
                for future in as_completed([pool.submit(self._probe_local, b) for b in targets]):
                    try:
                        scans.append(future.result())
                    except Exception:
                        pass
            online = [x for x in scans if x.get("online")]
            if not online:
                raise AIError("没有探测到可用的本机模型端点；请检查服务是否已启动。")
            first = online[0]
            return {"ok": True, "provider": "local", "base_url": first["base_url"], "model": self._pick_model(first["models"]), "models": first["models"], "endpoints": scans}
        remote = settings["remote"]
        preset = REMOTE_PRESETS.get(str(body.get("preset") or remote.get("preset") or "custom"), REMOTE_PRESETS["custom"])
        base = normalize_base(str(body.get("base_url") or remote.get("base_url") or preset.get("base_url") or ""))
        key = str(body.get("api_key") or remote.get("api_key") or "").strip()
        if not base:
            raise AIError("请先填写远程 API 地址。")
        if not key and not _is_loopback(base):
            raise AIError("请先填写远程 API Key。")
        status, data, ms = self._request_json(base, "/models", api_key=key, timeout=15.0)
        if status != 200 or not isinstance(data, dict):
            raise AIError(f"远程模型接口不可用（HTTP {status}）：{str(data)[:280]}")
        models = [{"id": str(x.get("id") or x.get("model") or "")} for x in (data.get("data") or []) if isinstance(x, dict)]
        models = [m for m in models if m["id"]]
        return {"ok": True, "provider": "remote", "base_url": base, "model": str(body.get("model") or remote.get("model") or preset.get("model") or (models[0]["id"] if models else "")), "models": models, "latency_ms": round(ms, 1)}

    def test(self, body: dict[str, Any] | None = None) -> dict[str, Any]:
        body = body or {}
        res = self.list_models(body)
        res["tested_at"] = time.strftime("%Y-%m-%dT%H:%M:%S")
        return res

    def build_messages(self, task: str, text: str, instruction: str = "", system: str = "") -> tuple[list[dict[str, str]], str, str]:
        task_id = task if task in TASKS else "custom"
        label, prompt = TASKS[task_id]
        custom = (instruction or "").strip()
        if task_id == "custom" and not custom:
            raise AIError("请填写自定义指令，例如：把这段文字改成更简洁的公文语体。")
        if task_id != "custom" and instruction:
            prompt += "\n补充要求：" + instruction
        system_text = system.strip() or (
            "你是墨衡 PDF 的中文编辑与出版助手。请遵守中文出版编校规范：标点准确、数字与量词规范、术语统一、事实与引文不改写、不编造来源。"
            "输出使用简体中文，除非用户另有要求；不要提及你是 AI。"
        )
        source = (text or "").strip()
        if len(source) > 16000:
            source = source[:16000] + "\n\n【说明：原文较长，以上为前 16000 字；请基于当前可见内容处理，并提示用户可分段处理余下部分。】"
        user = prompt
        if custom and task_id == "custom":
            user = custom + ("\n\n【待处理文稿】\n" + source if source else "")
        elif source:
            user += "\n\n【待处理文稿】\n" + source
        else:
            user += "\n\n（未提供文稿，请先给出简短说明或按指令直接回答。）"
        return ([{"role": "system", "content": system_text}, {"role": "user", "content": user}], task_id, label)

    def chat(self, body: dict[str, Any]) -> dict[str, Any]:
        if not isinstance(body, dict):
            raise AIError("请求格式无效")
        messages = body.get("messages")
        task_label = ""
        if not isinstance(messages, list) or not messages:
            messages, _task, task_label = self.build_messages(str(body.get("task") or "custom"), str(body.get("text") or ""), str(body.get("instruction") or ""), str(body.get("system") or ""))
        clean: list[dict[str, str]] = []
        for msg in messages[:24]:
            if isinstance(msg, dict) and msg.get("role") in ("system", "user", "assistant"):
                clean.append({"role": msg["role"], "content": str(msg.get("content") or "")[:24000]})
        if not clean:
            raise AIError("没有可发送的消息")
        target = self._resolve(body.get("provider"), body.get("override") if isinstance(body.get("override"), dict) else None)
        temperature = body.get("temperature", 0.3)
        try:
            temperature = max(0.0, min(1.5, float(temperature)))
        except Exception:
            temperature = 0.3
        try:
            max_tokens = max(128, min(4096, int(body.get("max_tokens") or 1800)))
        except Exception:
            max_tokens = 1800
        timeout = 240.0 if target["mode"] == "local" else 120.0
        base_body = {"model": target["model"], "messages": clean, "stream": False, "temperature": temperature, "max_tokens": max_tokens}
        last_err = ""
        t0 = time.perf_counter()
        for include_reasoning in (target["mode"] == "local", False):
            payload = dict(base_body)
            if include_reasoning:
                payload["reasoning_effort"] = "none"
            try:
                status, data, _ms = self._request_json(target["base_url"], "/chat/completions", api_key=target["api_key"], payload=payload, timeout=timeout)
            except (TimeoutError, socket.timeout) as exc:
                raise AIError(f"模型响应超时（{int(timeout)} 秒）：{exc}") from exc
            except Exception as exc:
                last_err = str(getattr(exc, "reason", exc))[:300]
                continue
            if status != 200:
                msg = str(data)[:500] if isinstance(data, str) else json.dumps(data, ensure_ascii=False)[:500]
                last_err = f"HTTP {status}：{msg}"
                if include_reasoning and status in (400, 422) and ("reasoning" in msg.lower() or "extra" in msg.lower() or "invalid" in msg.lower()):
                    continue
                break
            if not isinstance(data, dict):
                last_err = "服务端返回了非 JSON 内容"
                break
            choice = (data.get("choices") or [{}])[0] or {}
            message = choice.get("message") or {}
            content = message.get("content")
            if isinstance(content, list):
                content = "".join(str(part.get("text") or "") if isinstance(part, dict) else str(part) for part in content)
            content = str(content or "").strip()
            if not content:
                reasoning = message.get("reasoning_content") or ""
                last_err = ("模型只返回了推理内容，没有生成正文；请重试或改用非推理模式。" if reasoning else f"模型返回空内容（finish_reason={choice.get('finish_reason')}）")
                break
            usage = data.get("usage") or {}
            return {
                "ok": True, "content": content, "provider": target["mode"], "model": data.get("model") or target["model"],
                "base_url": target["base_url"], "task": task_label, "elapsed_ms": round((time.perf_counter() - t0) * 1000),
                "usage": {"prompt_tokens": usage.get("prompt_tokens", 0), "completion_tokens": usage.get("completion_tokens", 0)},
                "finish_reason": choice.get("finish_reason"),
            }
        elapsed = round((time.perf_counter() - t0) * 1000)
        if "timed out" in last_err.lower() or "超时" in last_err:
            raise AIError(f"模型在 {int(timeout)} 秒内没有响应（{last_err}）。本机模型首次加载可能需要 10–30 秒，可稍后重试。")
        raise AIError(f"模型调用未成功：{last_err or '未知错误'}（耗时 {elapsed} ms）")
