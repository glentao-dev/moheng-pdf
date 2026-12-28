"""Adaptive local resource scheduling: observes real load, bounds work, reuses pages."""
from __future__ import annotations

from collections import OrderedDict
from contextlib import contextmanager
from datetime import datetime, timezone
import ctypes
import heapq
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import threading
import time
from typing import Any, Iterator


MODES = ("auto", "eco", "performance")


class WindowsLoadMonitor:
    """CPU and physical memory from Win32; zero third-party dependencies."""

    def __init__(self, ttl: float = 0.8):
        self.ttl = ttl
        self.physical = os.cpu_count() or 4
        self._last = 0.0
        self._value: dict[str, Any] = {}
        self._prev: tuple[int, int, int] | None = None
        self._lock = threading.Lock()
        self._win = sys.platform == "win32"
        if self._win:
            self._prime()

    def _cpu_times(self) -> tuple[int, int, int] | None:
        if not self._win:
            return None
        class FT(ctypes.Structure):
            _fields_ = [("low", ctypes.c_uint32), ("high", ctypes.c_uint32)]
        idle, kernel, user = FT(), FT(), FT()
        if not ctypes.windll.kernel32.GetSystemTimes(ctypes.byref(idle), ctypes.byref(kernel), ctypes.byref(user)):
            return None
        def val(t: Any) -> int:
            return (t.high << 32) + t.low
        return val(idle), val(kernel), val(user)

    def _prime(self) -> None:
        self._prev = self._cpu_times()

    def _memory(self) -> dict[str, float | int]:
        if not self._win:
            return {"total_mb": 0, "available_mb": 0, "used_percent": 0.0}
        class MS(ctypes.Structure):
            _fields_ = [("dwLength", ctypes.c_ulong), ("dwMemoryLoad", ctypes.c_ulong),
                        ("ullTotalPhys", ctypes.c_ulonglong), ("ullAvailPhys", ctypes.c_ulonglong),
                        ("ullTotalPageFile", ctypes.c_ulonglong), ("ullAvailPageFile", ctypes.c_ulonglong),
                        ("ullTotalVirtual", ctypes.c_ulonglong), ("ullAvailVirtual", ctypes.c_ulonglong),
                        ("ullAvailExtendedVirtual", ctypes.c_ulonglong)]
        st = MS()
        st.dwLength = ctypes.sizeof(MS)
        ok = ctypes.windll.kernel32.GlobalMemoryStatusEx(ctypes.byref(st))
        if not ok:
            return {"total_mb": 0, "available_mb": 0, "used_percent": 0.0}
        gb = 1024 * 1024
        return {"total_mb": round(st.ullTotalPhys / gb), "available_mb": round(st.ullAvailPhys / gb),
                "used_percent": round(st.dwMemoryLoad, 1)}

    def sample(self, force: bool = False) -> dict[str, Any]:
        now = time.monotonic()
        if not force and self._value and now - self._last < self.ttl:
            return dict(self._value)
        with self._lock:
            now = time.monotonic()
            if not force and self._value and now - self._last < self.ttl:
                return dict(self._value)
            cpu = 0.0
            if self._win:
                if self._prev is None:
                    self._prime()
                cur = self._cpu_times()
                if self._prev and cur and cur[0] - self._prev[0] >= 0:
                    idle_d = cur[0] - self._prev[0]
                    total_d = (cur[1] - self._prev[1]) + (cur[2] - self._prev[2])
                    if total_d > 0:
                        cpu = max(0.0, min(100.0, (1 - idle_d / total_d) * 100))
                self._prev = cur
            mem = self._memory()
            self._value = {"cpu_percent": round(cpu, 1), "cpu_count": self.physical, **mem}
            self._last = time.monotonic()
            return dict(self._value)


class GpuMonitor:
    """Background GPU counters. It observes the real adapter; it never fakes a GPU or VRAM total."""

    PS = (
        "$ProgressPreference='SilentlyContinue';"
        "$m=(Get-Counter '\\GPU Adapter Memory(*)\\Dedicated Usage' -ErrorAction SilentlyContinue).CounterSamples"
        "|Where-Object {$_.CookedValue -gt 0}|Measure-Object CookedValue -Maximum;"
        "$e=(Get-Counter '\\GPU Engine(*)\\Utilization Percentage' -ErrorAction SilentlyContinue).CounterSamples;"
        "$u=($e|Measure-Object CookedValue -Maximum);"
        "@{dedicated_used_mb=[math]::Round($m.Maximum/1MB,0);utilization=[math]::Round($u.Maximum,1);engine_count=@($e).Count}|ConvertTo-Json -Compress"
    )

    def __init__(self, interval: float = 18.0, enabled: bool = True):
        self.interval = interval
        self.enabled = enabled and sys.platform == "win32"
        self._lock = threading.Lock()
        self._value: dict[str, Any] = {"available": False, "status": "monitor-disabled" if not enabled else "warming",
                                       "utilization": None, "dedicated_used_mb": None, "engine_count": 0}
        self._stop = threading.Event()
        if self.enabled:
            threading.Thread(target=self._run, name="mohpdf-gpu-monitor", daemon=True).start()

    def _poll(self) -> None:
        exe = shutil.which("powershell") or shutil.which("powershell.exe")
        if not exe:
            self._set({"available": False, "status": "powershell-unavailable"})
            return
        try:
            cp = subprocess.run([exe, "-NoLogo", "-NoProfile", "-NonInteractive", "-Command", self.PS],
                                capture_output=True, timeout=8, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
            raw = cp.stdout.decode("utf-8", errors="replace").strip()
            if not raw:
                self._set({"available": False, "status": "no-gpu-counters"})
                return
            obj = json.loads(raw.splitlines()[-1])
            self._set({"available": True, "status": "ok", "utilization": float(obj.get("utilization") or 0),
                       "dedicated_used_mb": float(obj.get("dedicated_used_mb") or 0),
                       "engine_count": int(obj.get("engine_count") or 0)})
        except Exception as exc:  # counters vary across drivers/Windows editions
            self._set({"available": False, "status": "counter-unavailable", "detail": str(exc)[:100]})

    def _set(self, patch: dict[str, Any]) -> None:
        with self._lock:
            self._value = {**self._value, **patch, "sampled_at": datetime.now(timezone.utc).isoformat(timespec="seconds")}

    def _run(self) -> None:
        while not self._stop.is_set():
            self._poll()
            self._stop.wait(self.interval)

    def sample(self) -> dict[str, Any]:
        with self._lock:
            return dict(self._value)

    def close(self) -> None:
        self._stop.set()


class ByteLRU:
    """Thread-safe bounded page cache whose resident budget follows scheduler headroom."""

    def __init__(self, max_bytes: int):
        self._max = max(1, int(max_bytes))
        self._items: OrderedDict[Any, tuple[bytes, int]] = OrderedDict()
        self._bytes = 0
        self._lock = threading.RLock()
        self.hits = self.misses = self.evictions = self.skipped = 0

    def configure(self, max_bytes: int) -> None:
        with self._lock:
            self._max = max(1, int(max_bytes))
            self._evict()

    def get(self, key: Any) -> bytes | None:
        with self._lock:
            item = self._items.get(key)
            if item is None:
                self.misses += 1
                return None
            self._items.move_to_end(key)
            self.hits += 1
            return item[0]

    def put(self, key: Any, data: bytes, weight: int | None = None) -> None:
        weight = len(data) if weight is None else int(weight)
        if weight > self._max:
            with self._lock:
                self.skipped += 1
            return
        with self._lock:
            old = self._items.pop(key, None)
            if old is not None:
                self._bytes -= old[1]
            self._items[key] = (data, weight)
            self._bytes += weight
            self._evict()

    def _evict(self) -> None:
        while self._bytes > self._max and self._items:
            _k, (data, weight) = self._items.popitem(last=False)
            self._bytes -= weight
            self.evictions += 1

    def clear(self) -> None:
        with self._lock:
            self._items.clear()
            self._bytes = 0

    def stats(self) -> dict[str, Any]:
        with self._lock:
            total = self.hits + self.misses
            return {"entries": len(self._items), "bytes": self._bytes, "max_bytes": self._max,
                    "hits": self.hits, "misses": self.misses, "evictions": self.evictions,
                    "skipped": self.skipped, "hit_rate": round(self.hits / total, 3) if total else 0.0}


class AdaptiveScheduler:
    def __init__(self, monitor: Any | None = None, gpu: GpuMonitor | None = None, mode: str = "auto"):
        self.monitor = monitor or WindowsLoadMonitor()
        self.gpu = gpu if gpu is not None else GpuMonitor(enabled=not bool(os.environ.get("MOHPDF_DISABLE_GPU")))
        self.mode = mode if mode in MODES else "auto"
        self._cond = threading.Condition()
        self._heap: list[tuple[int, int, str]] = []
        self._seq = 0
        self.active = 0
        self.reason: list[str] = []
        self._plan_cache: dict[str, Any] | None = None
        self._plan_time = 0.0
        self._mode_at = time.monotonic()

    def set_mode(self, mode: str) -> str:
        if mode not in MODES:
            raise ValueError("调度模式应为 auto / eco / performance")
        with self._cond:
            self.mode = mode
            self._plan_cache = None
            self._mode_at = time.monotonic()
            self._cond.notify_all()
        return mode

    def _calculate(self) -> dict[str, Any]:
        t = self.monitor.sample()
        g = self.gpu.sample()
        cpu = float(t.get("cpu_percent") or 0)
        cores = int(t.get("cpu_count") or os.cpu_count() or 4)
        avail = int(t.get("available_mb") or 0)
        total = int(t.get("total_mb") or 0)
        mem_pct = float(t.get("used_percent") or 0)
        gu = g.get("utilization") if g.get("available") else None
        pressure: list[str] = []
        if cpu >= 82:
            pressure.append(f"CPU 已用 {cpu:.0f}%")
        if mem_pct >= 84 or (avail and avail < 900):
            pressure.append(f"可用内存仅 {avail / 1024:.1f} GB" if avail else f"内存已用 {mem_pct:.0f}%")
        if gu is not None and gu >= 88:
            pressure.append(f"GPU 繁忙 {gu:.0f}%")
        if self.mode == "eco":
            workers = 1
        elif self.mode == "performance":
            workers = min(4, max(1, cores // 2))
            if pressure:
                workers = max(1, workers - 1)
        else:
            if cpu < 38 and mem_pct < 72 and (gu is None or gu < 70):
                workers = min(4, max(2, cores // 2))
            elif cpu < 62 and mem_pct < 80:
                workers = min(3, max(1, cores // 3))
            elif cpu < 82 and mem_pct < 88:
                workers = 2
            else:
                workers = 1
        if mem_pct >= 90 or (avail and avail < 650):
            workers = 1
            pressure.append("内存进入保守区，限制并发")
        elif mem_pct >= 82 or (avail and avail < 1100):
            workers = min(workers, 2)
        if gu is not None and gu >= 88:
            workers = max(1, workers - 1)
        workers = max(1, min(workers, cores))
        prefetch = 1 if (workers >= 3 and not pressure and self.mode != "eco") else 0
        scale = 0.78 if pressure or self.mode == "eco" else 1.0
        max_dpi = 220 if scale < 1 else 280
        if total:
            budget = int(min(avail * 0.025, total * 0.035) * (0.55 if self.mode == "eco" else 1.0))
        else:
            budget = 96
        budget_mb = max(32, min(256, budget if pressure is not True else 32))
        if pressure:
            budget_mb = min(budget_mb, 64)
        if self.mode == "eco":
            budget_mb = min(budget_mb, 48)
        if self.mode == "performance":
            budget_mb = min(256, max(budget_mb, 128))
        reason: list[str] = []
        if self.mode == "auto":
            reason.append(f"CPU {cpu:.1f}% / {cores} 线程")
            if avail:
                reason.append(f"可用内存 {avail / 1024:.1f} GB")
            reason.append(f"GPU {gu:.1f}%" if gu is not None else "GPU 计数器待命，按 CPU/内存调度")
        elif self.mode == "eco":
            reason.extend(["节能模式：压低预取与缓存", f"CPU {cpu:.1f}%", f"可用内存 {avail / 1024:.1f} GB"] if avail else ["节能模式：压低预取与缓存"])
        else:
            reason.extend(["性能模式：提高并发上限", f"CPU {cpu:.1f}%", f"GPU {gu:.1f}%" if gu is not None else "GPU 计数器待命"])
        reason.extend(pressure)
        result = {"mode": self.mode, "effective_mode": "conservative" if pressure else ("eco" if self.mode == "eco" else "balanced"),
                  "worker_limit": workers, "prefetch_pages": prefetch, "max_dpi": max_dpi, "render_scale": scale,
                  "cache_budget_mb": budget_mb, "reasons": reason, "computed_at": datetime.now(timezone.utc).isoformat(timespec="seconds")}
        return result

    def plan(self, fresh: bool = False) -> dict[str, Any]:
        now = time.monotonic()
        if not fresh and self._plan_cache is not None and now - self._plan_time < 0.45:
            return dict(self._plan_cache)
        with self._cond:
            p = self._calculate()
            self._plan_cache = p
            self._plan_time = time.monotonic()
            self.reason = list(p["reasons"])
            return dict(p)

    def telemetry(self) -> dict[str, Any]:
        t = self.monitor.sample()
        g = self.gpu.sample()
        return {**t, "gpu": g, "process_pid": os.getpid(), "python": sys.version.split()[0]}

    @contextmanager
    def slot(self, priority: int = 5, label: str = "") -> Iterator[None]:
        """Priority gate: page viewing (0) jumps ahead of prefetch (9)."""
        with self._cond:
            entry = (priority, self._seq, label or f"task-{self._seq}")
            self._seq += 1
            heapq.heappush(self._heap, entry)
            try:
                while True:
                    limit = int((self.plan() or {}).get("worker_limit") or 1)
                    if self.active < limit and self._heap and self._heap[0][0] == entry[0] and self._heap[0][1] == entry[1]:
                        heapq.heappop(self._heap)
                        self.active += 1
                        break
                    self._cond.wait(timeout=0.25)
                yield
            finally:
                # If canceled while waiting, remove our entry; if granted, release slot.
                try:
                    self._heap.remove(entry)
                    heapq.heapify(self._heap)
                except ValueError:
                    self.active = max(0, self.active - 1)
                self._cond.notify_all()

    def status(self) -> dict[str, Any]:
        with self._cond:
            return {"active": self.active, "waiting": len(self._heap), "mode": self.mode}

    def close(self) -> None:
        try:
            self.gpu.close()
        except Exception:
            pass
