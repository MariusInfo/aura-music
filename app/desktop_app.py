from __future__ import annotations

import ctypes
import os
import socket
import sys
import threading
import time
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))
BIN_DIR = ROOT / ".runtime" / "bin"
ICO_PATH = ROOT / ".runtime" / "aura_studio.ico"
os.environ["PATH"] = f"{BIN_DIR}{os.pathsep}{os.environ.get('PATH', '')}"

WINDOW_TITLE = "AURA STUDIO PRO — Convertor Universal • Music Player • AI Stems & Efecte"
APP_ID = "AuraStudio.Pro.DesktopConverter.2"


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
        # Apply custom .ico icon & Windows 11 native obsidian dark titlebar
        from webview.platforms import winforms
        import System.Drawing  # type: ignore

        forms = list(winforms.BrowserView.instances.values())
        if not forms:
            return
        form = forms[0]
        if ICO_PATH.exists():
            form.Icon = System.Drawing.Icon(str(ICO_PATH))

        hwnd = form.Handle.ToInt64()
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
    except Exception:
        pass


def start_backend(port: int) -> None:
    import uvicorn
    from app.server import app

    uvicorn.run(app, host="127.0.0.1", port=port, log_level="warning")


def wait_for_backend(port: int) -> None:
    url = f"http://127.0.0.1:{port}/api/health"
    for _ in range(60):
        try:
            with urllib.request.urlopen(url, timeout=0.6) as r:
                if r.status == 200:
                    return
        except Exception:
            time.sleep(0.1)


def main() -> None:
    log_path = ROOT / ".runtime" / "desktop.log"
    if sys.stdout is None or sys.stderr is None:
        lf = open(log_path, "a", encoding="utf-8")
        sys.stdout = lf
        sys.stderr = lf

    if os.name == "nt":
        try:
            ctypes.windll.shell32.SetCurrentProcessExplicitAppUserModelID(APP_ID)
        except Exception:
            pass

    port = find_free_port(8765)
    server_thread = threading.Thread(target=start_backend, args=(port,), daemon=True)
    server_thread.start()
    wait_for_backend(port)

    import webview

    win = webview.create_window(
        WINDOW_TITLE,
        url=f"http://127.0.0.1:{port}",
        width=1360,
        height=860,
        min_size=(1080, 700),
        background_color="#07090f",
        text_select=False,
    )
    win.events.shown += lambda: apply_windows_dark_chrome(win)
    webview.start(gui="edgechromium", debug=False)
    os._exit(0)


if __name__ == "__main__":
    main()
