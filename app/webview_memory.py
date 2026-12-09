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


class _VM_COUNTERS_EX(ctypes.Structure):
    _fields_ = [
        ("PeakVirtualSize", ctypes.c_size_t),
        ("VirtualSize", ctypes.c_size_t),
        ("PageFaultCount", wintypes.ULONG),
        ("PeakWorkingSetSize", ctypes.c_size_t),
        ("WorkingSetSize", ctypes.c_size_t),
        ("QuotaPeakPagedPoolUsage", ctypes.c_size_t),
        ("QuotaPagedPoolUsage", ctypes.c_size_t),
        ("QuotaPeakNonPagedPoolUsage", ctypes.c_size_t),
        ("QuotaNonPagedPoolUsage", ctypes.c_size_t),
        ("PagefileUsage", ctypes.c_size_t),
        ("PeakPagefileUsage", ctypes.c_size_t),
        ("PrivateUsage", ctypes.c_size_t),
    ]


class _VM_COUNTERS_EX2(ctypes.Structure):
    _fields_ = [
        ("CountersEx", _VM_COUNTERS_EX),
        ("PrivateWorkingSetSize", ctypes.c_size_t),
        ("SharedCommitUsage", ctypes.c_uint64),
    ]


def apply_webview2_startup_flags(disable_hw_media_keys: bool = False) -> None:
    """Configure Edge WebView2 startup flags before webview.start() for lower RAM usage.

    When native WinRT SMTC is active (`disable_hw_media_keys=True`), appends
    `HardwareMediaKeyHandling` inside `--disable-features=...` so Edge WebView2 does
    not register a duplicate media card in Windows 11 Quick Settings.
    """
    if os.name != "nt":
        return
    base_args = _WEBVIEW2_LOW_MEM_ARGS
    if disable_hw_media_keys and "HardwareMediaKeyHandling" not in base_args:
        base_args = base_args.replace(
            "--disable-features=",
            "--disable-features=HardwareMediaKeyHandling,",
            1,
        )
    existing = os.environ.get("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS", "").strip()
    if "--num-raster-threads=" not in existing:
        merged = f"{existing} {base_args}".strip() if existing else base_args
    else:
        merged = existing
        if disable_hw_media_keys and "HardwareMediaKeyHandling" not in merged:
            if "--disable-features=" in merged:
                merged = merged.replace("--disable-features=", "--disable-features=HardwareMediaKeyHandling,", 1)
            else:
                merged = f"{merged} --disable-features=HardwareMediaKeyHandling".strip()
    os.environ["WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS"] = merged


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
        self._extra_browser_pids: dict[str, int] = {}
        self._preferred_low: bool = False
        self._minimized: bool = False
        self._lock = threading.Lock()
        self._k32 = _setup_win32_mem_funcs() if os.name == "nt" else None
        self._ntdll = ctypes.WinDLL("ntdll") if os.name == "nt" else None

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

    def register_extra_browser_pid(self, key: str, pid: int) -> None:
        """Register an additional child WebView2 BrowserProcessId (e.g., YouTube Lite)."""
        clean_key = str(key or "").strip()
        if not clean_key:
            return
        with self._lock:
            if int(pid or 0) > 0:
                self._extra_browser_pids[clean_key] = int(pid)
            else:
                self._extra_browser_pids.pop(clean_key, None)

    def unregister_extra_browser_pid(self, key: str) -> None:
        clean_key = str(key or "").strip()
        if not clean_key:
            return
        with self._lock:
            self._extra_browser_pids.pop(clean_key, None)

    def get_process_tree_ram_mb(self, root_pid: int) -> int:
        """Compute private working set (MB) for a specific process subtree (e.g., child WebView2)."""
        if os.name != "nt" or self._k32 is None or int(root_pid or 0) <= 0:
            return 0
        pids = _collect_process_tree_pids(self._k32, int(root_pid))
        total_bytes = 0
        for pid in pids:
            b = self._query_pid_private_ws_bytes(pid)
            if b > 0:
                total_bytes += b
        if total_bytes <= 0:
            return 0
        return max(1, int(round(total_bytes / (1024 * 1024))))

    def get_app_tree_pids(self) -> list[int]:
        if os.name != "nt" or self._k32 is None:
            return [os.getpid()]
        k32 = self._k32
        pids = list(_collect_process_tree_pids(k32, os.getpid()))
        seen = set(pids)
        roots: list[int] = []
        if self._browser_pid > 0:
            roots.append(self._browser_pid)
        with self._lock:
            for ep in self._extra_browser_pids.values():
                if ep > 0:
                    roots.append(ep)
        for root_pid in roots:
            if root_pid not in seen:
                for bpid in _collect_process_tree_pids(k32, root_pid):
                    if bpid not in seen:
                        seen.add(bpid)
                        pids.append(bpid)
        return pids

    def _query_pid_private_ws_bytes(self, pid: int) -> int:
        if os.name != "nt" or self._k32 is None or self._ntdll is None or pid <= 0:
            return 0
        hproc = self._k32.OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, False, int(pid))
        if not hproc:
            return 0
        try:
            vm = _VM_COUNTERS_EX2()
            ret_len = wintypes.ULONG(0)
            status = self._ntdll.NtQueryInformationProcess(
                wintypes.HANDLE(hproc),
                3,  # ProcessVmCounters
                ctypes.byref(vm),
                ctypes.sizeof(vm),
                ctypes.byref(ret_len),
            )
            if status == 0:
                priv = int(vm.PrivateWorkingSetSize)
                return priv if priv > 0 else int(vm.CountersEx.WorkingSetSize)
        except Exception:
            pass
        finally:
            try:
                self._k32.CloseHandle(hproc)
            except Exception:
                pass
        return 0

    def get_ram_stats(self) -> dict[str, int]:
        if os.name != "nt" or self._k32 is None:
            return {"ram_mb": 48, "python_mb": 48, "process_count": 1}
        pids = self.get_app_tree_pids()
        self_pid = os.getpid()
        total_bytes = 0
        py_bytes = 0
        alive_count = 0
        for pid in pids:
            b = self._query_pid_private_ws_bytes(pid)
            if b > 0:
                alive_count += 1
                total_bytes += b
                if pid == self_pid:
                    py_bytes = b
        total_mb = max(8, int(round(total_bytes / (1024 * 1024))))
        py_mb = max(4, int(round(py_bytes / (1024 * 1024))))
        return {
            "ram_mb": total_mb,
            "python_mb": py_mb,
            "process_count": max(1, alive_count),
        }

    def trim_process_tree_for_pid(self, root_pid: int) -> dict[str, int]:
        """EmptyWorkingSet / trim working set specifically for a child WebView2 process subtree."""
        if os.name != "nt" or self._k32 is None or int(root_pid or 0) <= 0:
            return {"trimmed_processes": 0, "root_pid": int(root_pid or 0)}

        k32 = self._k32
        trimmed = 0
        neg_one = ctypes.c_size_t(-1)
        psapi_empty = None
        try:
            psapi = ctypes.WinDLL("psapi", use_last_error=True)
            psapi.EmptyWorkingSet.argtypes = [wintypes.HANDLE]
            psapi.EmptyWorkingSet.restype = wintypes.BOOL
            psapi_empty = psapi.EmptyWorkingSet
        except Exception:
            psapi_empty = None

        for pid in _collect_process_tree_pids(k32, int(root_pid)):
            hproc = None
            try:
                hproc = k32.OpenProcess(PROCESS_SET_QUOTA | PROCESS_QUERY_LIMITED_INFORMATION, False, int(pid))
                if hproc:
                    ok = False
                    if psapi_empty is not None:
                        try:
                            ok = bool(psapi_empty(hproc))
                        except Exception:
                            ok = False
                    if not ok:
                        ok = bool(k32.SetProcessWorkingSetSize(hproc, neg_one, neg_one))
                    if ok:
                        trimmed += 1
            except Exception:
                pass
            finally:
                if hproc:
                    try:
                        k32.CloseHandle(hproc)
                    except Exception:
                        pass

        return {"trimmed_processes": trimmed, "root_pid": int(root_pid)}

    def trim_process_tree(self) -> dict[str, int]:
        if os.name != "nt" or self._k32 is None:
            return {"trimmed_processes": 0, "browser_pid": 0}

        k32 = self._k32
        trimmed = 0
        neg_one = ctypes.c_size_t(-1)

        # Trim current Python host + all child processes (WebView2, go-librespot, etc.)
        for pid in self.get_app_tree_pids():
            hproc = None
            try:
                hproc = k32.OpenProcess(PROCESS_SET_QUOTA | PROCESS_QUERY_LIMITED_INFORMATION, False, int(pid))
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

        return {"trimmed_processes": trimmed, "browser_pid": self._browser_pid}


webview_memory = WebViewMemoryManager()
