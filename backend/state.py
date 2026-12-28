"""Persistent, local-only reading memory for PDFs and e-books."""
from __future__ import annotations

from copy import deepcopy
from datetime import datetime, timezone
import json
import os
from pathlib import Path
import re
import threading
from typing import Any


KEY_RE = re.compile(r"^[A-Za-z0-9_.:-]{1,180}$")


def _now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


class ReadingMemory:
    """Small crash-safe JSON store. Writes are atomic; reads are defensive copies."""

    def __init__(self, path: str | Path):
        self.path = Path(path)
        self.path.parent.mkdir(parents=True, exist_ok=True)
        self._lock = threading.RLock()
        self._data: dict[str, dict[str, Any]] = {}
        self._load()

    def _load(self) -> None:
        if not self.path.exists():
            return
        try:
            value = json.loads(self.path.read_text(encoding="utf-8"))
            if isinstance(value, dict) and isinstance(value.get("items"), dict):
                self._data = {str(k): v for k, v in value["items"].items()
                              if KEY_RE.fullmatch(str(k)) and isinstance(v, dict)}
        except (OSError, ValueError, TypeError):
            # A damaged cache must never prevent the application from starting.
            self._data = {}

    def _flush(self) -> None:
        tmp = self.path.with_name(self.path.name + ".tmp")
        payload = {"version": 1, "updated_at": _now(), "items": self._data}
        data = json.dumps(payload, ensure_ascii=False, indent=2).encode("utf-8")
        tmp.write_bytes(data)
        os.replace(tmp, self.path)

    @staticmethod
    def _check_key(key: str) -> str:
        key = str(key or "")
        if not KEY_RE.fullmatch(key):
            raise ValueError("阅读记忆键名无效")
        return key

    def get(self, key: str) -> dict[str, Any] | None:
        with self._lock:
            value = self._data.get(self._check_key(key))
            return deepcopy(value) if value is not None else None

    def put(self, key: str, state: dict[str, Any]) -> dict[str, Any]:
        if not isinstance(state, dict):
            raise ValueError("阅读状态应为对象")
        key = self._check_key(key)
        value = deepcopy(state)
        value["_updated_at"] = _now()
        encoded = json.dumps(value, ensure_ascii=False)
        if len(encoded.encode("utf-8")) > 512 * 1024:
            raise ValueError("阅读状态过大")
        with self._lock:
            self._data[key] = value
            self._flush()
            return deepcopy(value)

    def delete(self, key: str) -> bool:
        with self._lock:
            existed = self._data.pop(self._check_key(key), None) is not None
            if existed:
                self._flush()
            return existed

    def list(self) -> list[dict[str, Any]]:
        with self._lock:
            rows = [{"key": k, **deepcopy(v)} for k, v in self._data.items()]
        return sorted(rows, key=lambda x: x.get("_updated_at", ""), reverse=True)
