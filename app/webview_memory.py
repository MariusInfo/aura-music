from __future__ import annotations

import ctypes
import os
import threading
import time
from ctypes import wintypes
from typing import Optional

# Safe Chromium / Edge WebView2 flags that lower RAM without affecting Spotify Widevine DRM or EME.
_WEBVIEW2_LOW_MEM_ARGS = (
    "--num-raster-threads=1 "
    "--disk-cache-size=26214400 "
    "--media-cache-size=16777216 "
    "--js-flags=--max-old-space-size=192 "
    "--disable-background-networking "
    "--disable-features=ElasticOverscroll,Translate,OptimizationHints,MediaRouter,BackForwardCache"
)

TH32CS_SNAPPROCESS = 0x00000002
PROCESS_SET_QUOTA = 0x0100
PROCESS_QUERY_LIMITED_INFORMATION = 0x1000
INVALID_HANDLE_VALUE = ctypes.c_void_p(-1).value


class _PROCESSENTRY32W(ctypes.Structure):
    _fields_ = [
        ("dwSize", wintypes.DWORD),
        ("cntUsage", wintypes.DWORD),
        ("th32ProcessID", wintypes.DWORD),
        ("th32DefaultHeapID", ctypes.c_size_t),
        ("th32ModuleID", wintypes.DWORD),
        ("cntThreads", wintypes.DWORD),
        ("th32ParentProcessID", wintypes.DWORD),
        ("pcPriClassBase", wintypes.LONG),
        ("dwFlags", wintypes.DWORD),
        ("szExeFile", wintypes.WCHAR * 260),
    ]


def apply_webview2_startup_flags() -> None:
    """Configure Edge WebView2 startup flags before webview.start() for lower RAM usage."""
    if os.name != "nt":
        return
    existing = os.environ.get("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS", "").strip()
    if "--num-raster-threads=" not in existing:
        os.environ["WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS"] = (
            f"{existing} {_WEBVIEW2_LOW_MEM_ARGS}".strip() if existing else _WEBVIEW2_LOW_MEM_ARGS
        )


def _setup_win32_mem_funcs():
    k32 = ctypes.WinDLL("kernel32", use_last_error=True)

    k32.GetCurrentProcess.argtypes = []
    k32.GetCurrentProcess.restype = wintypes.HANDLE

    k32.OpenProcess.argtypes = [wintypes.DWORD, wintypes.BOOL, wintypes.DWORD]
    k32.OpenProcess.restype = wintypes.HANDLE

    k32.CloseHandle.argtypes = [wintypes.HANDLE]
    k32.CloseHandle.restype = wintypes.BOOL

    k32.SetProcessWorkingSetSize.argtypes = [wintypes.HANDLE, ctypes.c_size_t, ctypes.c_size_t]
    k32.SetProcessWorkingSetSize.restype = wintypes.BOOL

    k32.CreateToolhelp32Snapshot.argtypes = [wintypes.DWORD, wintypes.DWORD]
    k32.CreateToolhelp32Snapshot.restype = wintypes.HANDLE

    k32.Process32FirstW.argtypes = [wintypes.HANDLE, ctypes.POINTER(_PROCESSENTRY32W)]
    k32.Process32FirstW.restype = wintypes.BOOL

    k32.Process32NextW.argtypes = [wintypes.HANDLE, ctypes.POINTER(_PROCESSENTRY32W)]
    k32.Process32NextW.restype = wintypes.BOOL

    return k32


def _collect_process_tree_pids(k32, root_pid: int) -> list[int]:
    """Return root_pid and all descendant PIDs (only this app's own WebView2 tree)."""
    if root_pid <= 0:
        return []
    snap = k32.CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0)
    if not snap or snap == INVALID_HANDLE_VALUE:
        return [root_pid]

    children_map: dict[int, list[int]] = {}
    try:
        entry = _PROCESSENTRY32W()
        entry.dwSize = ctypes.sizeof(_PROCESSENTRY32W)
        if k32.Process32FirstW(snap, ctypes.byref(entry)):
            while True:
                children_map.setdefault(int(entry.th32ParentProcessID), []).append(int(entry.th32ProcessID))
                if not k32.Process32NextW(snap, ctypes.byref(entry)):
                    break
    finally:
        k32.CloseHandle(snap)

    out: list[int] = []
    seen: set[int] = set()
    stack = [root_pid]
    while stack:
        pid = stack.pop()
        if pid in seen:
            continue
        seen.add(pid)
        out.append(pid)
        for child in children_map.get(pid, ()):
            if child not in seen:
                stack.append(child)
    return out


class WebViewMemoryManager:
    """Manages native CoreWebView2 MemoryUsageTargetLevel and safe working-set trimming."""

    def __init__(self) -> None:
        self._form = None
        self._webview = None
        self._browser_pid: int = 0
        self._preferred_low: bool = False
        self._minimized: bool = False
        self._lock = threading.Lock()
        self._k32 = _setup_win32_mem_funcs() if os.name == "nt" else None

    def attach(self, form) -> None:
        """Attach on the WinForms STA UI thread."""
        if os.name != "nt" or form is None:
            return
        try:
            if getattr(form, "IsDisposed", False):
                return
            self._form = form
            browser = getattr(form, "browser", None)
            wv = getattr(browser, "webview", None) if browser is not None else getattr(form, "webview", None)
            self._webview = wv

            if wv is not None:
                self._capture_browser_pid_on_ui()
                try:
                    wv.CoreWebView2InitializationCompleted += self._on_wv2_ready
                except Exception:
                    pass

            try:
                form.Resize += self._on_form_resize
            except Exception:
                pass
        except Exception:
            pass

    def _capture_browser_pid_on_ui(self) -> None:
        try:
            core = getattr(self._webview, "CoreWebView2", None) if self._webview is not None else None
            if core is not None:
                pid = int(core.BrowserProcessId)
                if pid > 0:
                    self._browser_pid = pid
        except Exception:
            pass

    def _on_wv2_ready(self, sender, args) -> None:
        self._capture_browser_pid_on_ui()
        self._apply_target_level_on_ui()

    def _on_form_resize(self, sender, args) -> None:
        try:
            import System.Windows.Forms as WinForms  # type: ignore

            is_min = sender.WindowState == WinForms.FormWindowState.Minimized
            if is_min == self._minimized:
                return
            self._minimized = is_min
            self._apply_target_level_on_ui()
            if is_min:
                threading.Thread(target=self._delayed_trim, args=(1.2,), daemon=True).start()
        except Exception:
            pass

    def _delayed_trim(self, delay_sec: float) -> None:
        time.sleep(delay_sec)
        if self._minimized or self._preferred_low:
            self.trim_process_tree()

    def _apply_target_level_on_ui(self) -> None:
        try:
            if self._webview is None:
                return
            core = getattr(self._webview, "CoreWebView2", None)
            if core is None:
                return
            self._capture_browser_pid_on_ui()
            from Microsoft.Web.WebView2.Core import CoreWebView2MemoryUsageTargetLevel  # type: ignore

            want_low = bool(self._preferred_low or self._minimized)
            level = (
                CoreWebView2MemoryUsageTargetLevel.Low
                if want_low
                else CoreWebView2MemoryUsageTargetLevel.Normal
            )
            core.MemoryUsageTargetLevel = level
        except Exception:
            pass

    def set_low_memory(self, low: bool, trim: bool = False) -> None:
        if os.name != "nt":
            return
        with self._lock:
            self._preferred_low = bool(low)
        try:
            if self._form is not None and not getattr(self._form, "IsDisposed", False):
                if getattr(self._form, "IsHandleCreated", False):
                    import System  # type: ignore

                    self._form.BeginInvoke(System.Action(self._apply_target_level_on_ui))
        except Exception:
            pass
        if trim:
            threading.Thread(target=self._delayed_trim, args=(0.6,), daemon=True).start()

    def trim_process_tree(self) -> dict[str, int]:
        if os.name != "nt" or self._k32 is None:
            return {"trimmed_processes": 0, "browser_pid": 0}

        k32 = self._k32
        trimmed = 0
        neg_one = ctypes.c_size_t(-1)

        # 1. Trim current Python host process working set (64-bit safe HANDLE & size_t)
        try:
            hcur = k32.GetCurrentProcess()
            if k32.SetProcessWorkingSetSize(hcur, neg_one, neg_one):
                trimmed += 1
        except Exception:
            pass

        # 2. Trim only THIS app's own Edge WebView2 process tree
        browser_pid = self._browser_pid
        if browser_pid > 0:
            for pid in _collect_process_tree_pids(k32, browser_pid):
                hproc = None
                try:
                    hproc = k32.OpenProcess(PROCESS_SET_QUOTA | PROCESS_QUERY_LIMITED_INFORMATION, False, pid)
                    if hproc:
                        if k32.SetProcessWorkingSetSize(hproc, neg_one, neg_one):
                            trimmed += 1
                except Exception:
                    pass
                finally:
                    if hproc:
                        try:
                            k32.CloseHandle(hproc)
                        except Exception:
                            pass

        return {"trimmed_processes": trimmed, "browser_pid": browser_pid}


webview_memory = WebViewMemoryManager()
