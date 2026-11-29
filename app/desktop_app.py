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

WINDOW_TITLE = "AURA MUSIC — Convertor Universal • Music Player • Spotify Live • AI Stems & Efecte"
APP_ID = "AuraMusic.Pro.DesktopSuite.2"


def find_free_port(preferred: int = 8765) -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        if s.connect_ex(("127.0.0.1", preferred)) != 0:
            return preferred
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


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
                # DWMWA_CAPTION_COLOR = 35 (COLORREF 0x00BBGGRR -> #07090F => 0x000F0907)
                caption_col = ctypes.c_int(0x000F0907)
                dwmapi.DwmSetWindowAttribute(
                    ctypes.c_void_p(hwnd), 35, ctypes.byref(caption_col), ctypes.sizeof(caption_col)
                )

                # Attach native Windows Taskbar Hover Media Buttons, Frameless Chrome & Low-RAM controller on STA UI thread
                from app.server import broadcast_media_command, broadcast_window_state
                from app.taskbar_media import taskbar_media
                from app.webview_memory import webview_memory
                from app.window_chrome import window_chrome
                window_chrome.attach(form, broadcast_window_state)
                taskbar_media.attach(form, broadcast_media_command)
                webview_memory.attach(form)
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

    _mutex_handle = None
    if os.name == "nt":
        try:
            ctypes.windll.shell32.SetCurrentProcessExplicitAppUserModelID(APP_ID)
            # Named mutex so Inno Setup knows cleanly when Aura Music has fully exited during updates
            _mutex_handle = ctypes.windll.kernel32.CreateMutexW(None, False, "AuraMusicSingleInstanceMutex")
        except Exception:
            pass

    port = find_free_port(8765)
    server_thread = threading.Thread(target=start_backend, args=(port,), daemon=True)
    server_thread.start()
    wait_for_backend(port)

    if "--self-test" in sys.argv:
        import onnxruntime  # noqa: F401
        import webview as _wv  # noqa: F401
        import yt_dlp  # noqa: F401

        with urllib.request.urlopen(f"http://127.0.0.1:{port}/api/health", timeout=3.0) as r:
            assert r.status == 200
        with urllib.request.urlopen(f"http://127.0.0.1:{port}/api/db/status", timeout=3.0) as r:
            assert r.status == 200
        with urllib.request.urlopen(f"http://127.0.0.1:{port}/api/achievements", timeout=3.0) as r:
            assert r.status == 200
        with urllib.request.urlopen(f"http://127.0.0.1:{port}/", timeout=3.0) as r:
            assert r.status == 200
        assert (BIN_DIR / "ffmpeg.exe").exists(), f"Missing ffmpeg in {BIN_DIR}"
        (RUNTIME_DIR / "selftest_ok.txt").write_text("SELF_TEST_OK\n", encoding="utf-8")
        print("SELF_TEST_OK")
        os._exit(0)

    import webview
    from app.webview_memory import apply_webview2_startup_flags

    # Apply low-memory Chromium flags for WebView2 before runtime creation (Widevine-safe)
    apply_webview2_startup_flags()

    # Store Edge WebView2 cache inside LOCALAPPDATA runtime (never inside install dir!) so updates never lock DLLs
    wv_storage = RUNTIME_DIR / "webview2"
    wv_storage.mkdir(parents=True, exist_ok=True)

    win = webview.create_window(
        WINDOW_TITLE,
        url=f"http://127.0.0.1:{port}",
        width=1360,
        height=860,
        min_size=(1080, 700),
        background_color="#07090f",
        frameless=True,
        easy_drag=False,
        shadow=True,
        text_select=False,
    )
    win.events.shown += lambda: apply_windows_dark_chrome(win)
    webview.start(
        gui="edgechromium",
        debug=False,
        private_mode=False,
        storage_path=str(wv_storage),
        icon=str(ICO_PATH) if ICO_PATH.exists() else None,
    )
    if _mutex_handle and os.name == "nt":
        try:
            ctypes.windll.kernel32.CloseHandle(_mutex_handle)
        except Exception:
            pass
    os._exit(0)


if __name__ == "__main__":
    main()
