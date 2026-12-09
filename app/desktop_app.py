from __future__ import annotations

import ctypes
import os
import socket
import sys
import threading
import time
import urllib.request
from pathlib import Path

if not getattr(sys, "frozen", False):
    _dev_root = Path(__file__).resolve().parent.parent
    if str(_dev_root) not in sys.path:
        sys.path.insert(0, str(_dev_root))

from app.paths import BIN_DIR, ICO_PATH, RUNTIME_DIR  # noqa: E402

WINDOW_TITLE = "NOXTRIX"
APP_ID = "AuraMusic.Pro.DesktopSuite.2"

_SINGLE_INSTANCE_MUTEX_HANDLE = None
_SINGLE_INSTANCE_K32 = None


def release_single_instance_mutex() -> None:
    """Release the single-instance Windows mutex (used on shutdown and right before launching the interactive updater)."""
    global _SINGLE_INSTANCE_MUTEX_HANDLE, _SINGLE_INSTANCE_K32
    handle = _SINGLE_INSTANCE_MUTEX_HANDLE
    if not handle or os.name != "nt":
        return
    _SINGLE_INSTANCE_MUTEX_HANDLE = None
    try:
        k32_close = _SINGLE_INSTANCE_K32 or ctypes.windll.kernel32
        try:
            k32_close.ReleaseMutex(handle)
        except Exception:
            pass
        k32_close.CloseHandle(handle)
    except Exception:
        pass


def _is_port_free(port: int) -> bool:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        try:
            if os.name == "nt" and hasattr(socket, "SO_EXCLUSIVEADDRUSE"):
                s.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
            s.bind(("127.0.0.1", port))
            return True
        except OSError:
            return False


def find_free_port(preferred: int = 8765, wait_seconds: float = 4.0) -> int:
    """Prefer a fixed port so Edge WebView2 keeps the same origin (IndexedDB / Firebase Auth session)."""
    deadline = time.monotonic() + max(0.0, wait_seconds)
    while True:
        if _is_port_free(preferred):
            return preferred
        if time.monotonic() >= deadline:
            break
        time.sleep(0.1)

    # Deterministic fallback ports (instead of random ephemeral ports) so origin stays stable
    for fallback in (8766, 8767, 8768, 8769):
        if _is_port_free(fallback):
            return fallback

    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def _focus_existing_aura_window() -> bool:
    """If another Aura Music desktop window is already open, restore & bring it to the foreground."""
    if os.name != "nt":
        return False
    try:
        from ctypes import wintypes

        user32 = ctypes.windll.user32
        cur_pid = os.getpid()
        found_hwnd = 0

        EnumWindowsProc = ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)

        def _cb(hwnd, _lparam):
            nonlocal found_hwnd
            try:
                if not user32.IsWindowVisible(hwnd) and not user32.IsIconic(hwnd):
                    return True
                length = user32.GetWindowTextLengthW(hwnd)
                if length <= 0:
                    return True
                buf = ctypes.create_unicode_buffer(length + 1)
                user32.GetWindowTextW(hwnd, buf, length + 1)
                title = buf.value or ""
                if not title.upper().startswith(("NOXTRIX", "AURA MUSIC")):
                    return True
                pid = wintypes.DWORD(0)
                user32.GetWindowThreadProcessId(hwnd, ctypes.byref(pid))
                if int(pid.value) == cur_pid:
                    return True
                found_hwnd = int(hwnd)
                return False
            except Exception:
                return True

        user32.EnumWindows(EnumWindowsProc(_cb), 0)
        if not found_hwnd:
            return False

        SW_RESTORE = 9
        SW_SHOW = 5
        if user32.IsIconic(found_hwnd):
            user32.ShowWindow(found_hwnd, SW_RESTORE)
        else:
            user32.ShowWindow(found_hwnd, SW_SHOW)
        user32.SetForegroundWindow(found_hwnd)
        return True
    except Exception:
        return False


def apply_windows_dark_chrome(window) -> None:
    if os.name != "nt":
        return
    try:
        # Never touch WinForms properties (form.Icon, form.Handle) or Win32 subclassing
        # directly from pywebview's background `shown` thread — doing so causes a classic
        # cross-thread SendMessage + Python GIL deadlock (white titlebar / Not Responding).
        # Always marshal asynchronously onto the WinForms STA UI thread via BeginInvoke!
        from webview.platforms import winforms
        import System  # type: ignore

        form = None
        for _ in range(30):
            forms = list(winforms.BrowserView.instances.values())
            if forms and getattr(forms[0], "IsHandleCreated", False):
                form = forms[0]
                break
            time.sleep(0.05)

        if form is None or getattr(form, "IsDisposed", False):
            return

        def _apply_on_ui_thread() -> None:
            try:
                if getattr(form, "IsDisposed", False):
                    return
                hwnd = int(form.Handle.ToInt64())
                dwmapi = ctypes.windll.dwmapi

                # DWMWA_USE_IMMERSIVE_DARK_MODE = 20
                dark = ctypes.c_int(1)
                dwmapi.DwmSetWindowAttribute(
                    ctypes.c_void_p(hwnd), 20, ctypes.byref(dark), ctypes.sizeof(dark)
                )
                # DWMWA_CAPTION_COLOR = 35 (COLORREF 0x00BBGGRR -> #050608 => 0x00080605)
                caption_col = ctypes.c_int(0x00080605)
                dwmapi.DwmSetWindowAttribute(
                    ctypes.c_void_p(hwnd), 35, ctypes.byref(caption_col), ctypes.sizeof(caption_col)
                )

                # Attach native Windows Taskbar Hover Media Buttons, SMTC HWND Interop, Frameless Chrome & Low-RAM controller on STA UI thread
                from app.boot_splash import boot_splash
                from app.server import broadcast_media_command, broadcast_window_state
                from app.smtc_controller import smtc_controller
                from app.taskbar_media import taskbar_media
                from app.webview_memory import webview_memory
                from app.window_chrome import window_chrome
                from app.youtube_webview import youtube_controller
                boot_splash.attach_main_form(form)
                window_chrome.attach(form, broadcast_window_state)
                taskbar_media.attach(form, broadcast_media_command)
                smtc_controller.attach_window(hwnd)
                webview_memory.attach(form)
                youtube_controller.attach(form)
            except Exception:
                pass

        form.BeginInvoke(System.Action(_apply_on_ui_thread))
    except Exception:
        pass


def start_backend(port: int) -> None:
    import uvicorn
    from app.server import app

    uvicorn.run(app, host="127.0.0.1", port=port, log_level="warning")


def wait_for_backend(port: int) -> None:
    url = f"http://127.0.0.1:{port}/api/health"
    for _ in range(120):
        try:
            with urllib.request.urlopen(url, timeout=0.6) as r:
                if r.status == 200:
                    return
        except Exception:
            time.sleep(0.1)


def main() -> None:
    RUNTIME_DIR.mkdir(parents=True, exist_ok=True)
    log_path = RUNTIME_DIR / "desktop.log"
    if sys.stdout is None or sys.stderr is None:
        lf = open(log_path, "a", encoding="utf-8")
        sys.stdout = lf
        sys.stderr = lf

    is_self_test = "--self-test" in sys.argv
    global _SINGLE_INSTANCE_MUTEX_HANDLE, _SINGLE_INSTANCE_K32
    _mutex_handle = None
    _k32 = None
    if os.name == "nt":
        try:
            from ctypes import wintypes

            ctypes.windll.shell32.SetCurrentProcessExplicitAppUserModelID(APP_ID)
            if not is_self_test:
                k32 = ctypes.WinDLL("kernel32", use_last_error=True)
                k32.CreateMutexW.argtypes = [wintypes.LPVOID, wintypes.BOOL, wintypes.LPCWSTR]
                k32.CreateMutexW.restype = wintypes.HANDLE
                k32.WaitForSingleObject.argtypes = [wintypes.HANDLE, wintypes.DWORD]
                k32.WaitForSingleObject.restype = wintypes.DWORD
                k32.ReleaseMutex.argtypes = [wintypes.HANDLE]
                k32.ReleaseMutex.restype = wintypes.BOOL
                k32.CloseHandle.argtypes = [wintypes.HANDLE]
                k32.CloseHandle.restype = wintypes.BOOL
                _k32 = k32
                _SINGLE_INSTANCE_K32 = k32

                ERROR_ALREADY_EXISTS = 183
                WAIT_OBJECT_0 = 0x00000000
                WAIT_ABANDONED = 0x00000080
                _mutex_handle = k32.CreateMutexW(None, True, "AuraMusicSingleInstanceMutex")
                _SINGLE_INSTANCE_MUTEX_HANDLE = _mutex_handle
                last_err = ctypes.get_last_error()
                if _mutex_handle and last_err == ERROR_ALREADY_EXISTS:
                    # Either another Aura Music window is open (bring it to front instead of spawning
                    # a duplicate on a random port that loses WebView2 Firebase IndexedDB auth), OR
                    # a closing instance is still finishing teardown (wait briefly for it to exit).
                    wait_deadline = time.monotonic() + 4.0
                    acquired = False
                    while time.monotonic() < wait_deadline:
                        if _focus_existing_aura_window():
                            try:
                                k32.CloseHandle(_mutex_handle)
                            except Exception:
                                pass
                            os._exit(0)
                        wr = k32.WaitForSingleObject(_mutex_handle, 100)
                        if wr in (WAIT_OBJECT_0, WAIT_ABANDONED):
                            acquired = True
                            break
                    if not acquired and _focus_existing_aura_window():
                        try:
                            k32.CloseHandle(_mutex_handle)
                        except Exception:
                            pass
                        os._exit(0)
        except Exception:
            pass

    from app.boot_splash import boot_splash
    from app.version import APP_VERSION

    if not is_self_test:
        # Show instant Fortnite / EAC-style native Win32 splash BEFORE backend/WebView2 boot!
        boot_splash.start(APP_VERSION)
        boot_splash.set_progress(18, "Se pornesc serviciile locale...")

    port = find_free_port(8765, wait_seconds=0.0 if is_self_test else 4.0)
    server_thread = threading.Thread(target=start_backend, args=(port,), daemon=True)
    server_thread.start()
    wait_for_backend(port)
    if not is_self_test:
        boot_splash.set_progress(42, "Se încarcă configurația...")

    if is_self_test:
        import onnxruntime  # noqa: F401
        import webview as _wv  # noqa: F401
        import yt_dlp  # noqa: F401
        import json as _json
        from app.gaming_hud import gaming_hud, render_hud_card_rgba
        from app.global_hotkeys import global_hotkeys, parse_hotkey_string
        from app.smtc_controller import smtc_controller
        from app.youtube_overlay import OVERLAY_PRESETS, compute_corner_position
        from app.youtube_webview import youtube_controller

        with urllib.request.urlopen(f"http://127.0.0.1:{port}/api/health", timeout=3.0) as r:
            assert r.status == 200
        with urllib.request.urlopen(f"http://127.0.0.1:{port}/api/db/status", timeout=3.0) as r:
            assert r.status == 200
        with urllib.request.urlopen(f"http://127.0.0.1:{port}/api/achievements", timeout=3.0) as r:
            assert r.status == 200
        with urllib.request.urlopen(f"http://127.0.0.1:{port}/api/native/status", timeout=3.0) as r:
            assert r.status == 200
        with urllib.request.urlopen(f"http://127.0.0.1:{port}/api/native/settings", timeout=3.0) as r:
            assert r.status == 200
        with urllib.request.urlopen(f"http://127.0.0.1:{port}/api/youtube/status", timeout=3.0) as r:
            assert r.status == 200
            yt_st = _json.loads(r.read().decode("utf-8"))
            assert yt_st.get("loaded") is False, f"YouTube must stay lazy (0 MB) at boot: {yt_st}"
        with urllib.request.urlopen(f"http://127.0.0.1:{port}/api/youtube/settings", timeout=3.0) as r:
            assert r.status == 200
        with urllib.request.urlopen(f"http://127.0.0.1:{port}/", timeout=3.0) as r:
            assert r.status == 200
        mods, vk, canon = parse_hotkey_string("Ctrl+Alt+Space")
        assert mods > 0 and vk == 0x20 and canon == "Ctrl+Alt+Space"
        hud_img = render_hud_card_rgba(
            {"title": "Aura Self-Test", "artist": "Lossless 24-bit", "badge": "FLAC", "is_playing": True, "progress": 0.45},
            scale=1.0,
        )
        assert hud_img.mode == "RGBA" and hud_img.width > 300 and hud_img.height > 80
        assert (BIN_DIR / "ffmpeg.exe").exists(), f"Missing ffmpeg in {BIN_DIR}"
        youtube_controller.shutdown()
        global_hotkeys.shutdown()
        gaming_hud.shutdown()
        smtc_controller.shutdown()
        (RUNTIME_DIR / "selftest_ok.txt").write_text("SELF_TEST_OK\n", encoding="utf-8")
        print("SELF_TEST_OK")
        os._exit(0)

    import webview
    from app.gaming_hud import gaming_hud
    from app.global_hotkeys import global_hotkeys
    from app.smtc_controller import smtc_controller
    from app.webview_memory import apply_webview2_startup_flags

    # Apply low-memory Chromium flags for WebView2 before runtime creation (Widevine-safe).
    # Disable Edge WebView2 HardwareMediaKeyHandling ONLY when native WinRT SMTC succeeded
    # so Windows 11 Quick Settings never shows duplicate media cards.
    apply_webview2_startup_flags(disable_hw_media_keys=smtc_controller.is_winrt_active())

    # Store Edge WebView2 cache inside LOCALAPPDATA runtime (never inside install dir!) so updates never lock DLLs
    wv_storage = RUNTIME_DIR / "webview2"
    wv_storage.mkdir(parents=True, exist_ok=True)
    boot_splash.set_progress(62, "Se pregătește interfața...")

    win = webview.create_window(
        WINDOW_TITLE,
        url=f"http://127.0.0.1:{port}",
        width=1360,
        height=860,
        min_size=(1080, 700),
        background_color="#050608",
        frameless=True,
        easy_drag=False,
        shadow=True,
        text_select=False,
        hidden=True,
    )
    boot_splash.attach_main_window(win)

    def _on_main_shown() -> None:
        apply_windows_dark_chrome(win)
        boot_splash.set_progress(76, "Se încarcă biblioteca...")
        # Safety net: guarantee window always reveals even if offline or slow network
        boot_splash.start_safety_watchdog(timeout_sec=9.0)

    win.events.shown += _on_main_shown
    webview.start(
        gui="edgechromium",
        debug=False,
        private_mode=False,
        storage_path=str(wv_storage),
        icon=str(ICO_PATH) if ICO_PATH.exists() else None,
    )
    boot_splash.force_close()
    try:
        from app.youtube_webview import youtube_controller

        youtube_controller.shutdown()
        global_hotkeys.shutdown()
        gaming_hud.shutdown()
        smtc_controller.shutdown()
    except Exception:
        pass
    release_single_instance_mutex()
    os._exit(0)


if __name__ == "__main__":
    main()
