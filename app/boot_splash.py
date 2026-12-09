from __future__ import annotations

import ctypes
import math
import os
import threading
import time
from ctypes import wintypes
from pathlib import Path
from typing import Any, Optional

from .paths import ASSET_ROOT, ICO_PATH
from .version import APP_VERSION

# Win32 Constants
WS_POPUP = 0x80000000
WS_VISIBLE = 0x10000000
WS_EX_TOPMOST = 0x00000008
WS_EX_TOOLWINDOW = 0x00000080
WS_EX_LAYERED = 0x00080000
LWA_ALPHA = 0x00000002

WM_PAINT = 0x000F
WM_TIMER = 0x0113
WM_DESTROY = 0x0002
WM_CLOSE = 0x0010
WM_USER_CLOSE = 0x0400 + 42

BI_RGB = 0
DIB_RGB_COLORS = 0
SM_CXSCREEN = 0
SM_CYSCREEN = 1

SPLASH_W = 580
SPLASH_H = 312


class _WNDCLASSEXW(ctypes.Structure):
    _fields_ = [
        ("cbSize", wintypes.UINT),
        ("style", wintypes.UINT),
        ("lpfnWndProc", ctypes.WINFUNCTYPE(ctypes.c_ssize_t, wintypes.HWND, wintypes.UINT, ctypes.c_size_t, ctypes.c_ssize_t)),
        ("cbClsExtra", ctypes.c_int),
        ("cbWndExtra", ctypes.c_int),
        ("hInstance", wintypes.HINSTANCE),
        ("hIcon", wintypes.HICON),
        ("hCursor", wintypes.HICON),
        ("hbrBackground", wintypes.HBRUSH),
        ("lpszMenuName", wintypes.LPCWSTR),
        ("lpszClassName", wintypes.LPCWSTR),
        ("hIconSm", wintypes.HICON),
    ]


class _PAINTSTRUCT(ctypes.Structure):
    _fields_ = [
        ("hdc", wintypes.HDC),
        ("fErase", wintypes.BOOL),
        ("rcPaint", wintypes.RECT),
        ("fRestore", wintypes.BOOL),
        ("fIncUpdate", wintypes.BOOL),
        ("rgbReserved", ctypes.c_byte * 32),
    ]


class _BITMAPINFOHEADER(ctypes.Structure):
    _fields_ = [
        ("biSize", wintypes.DWORD),
        ("biWidth", wintypes.LONG),
        ("biHeight", wintypes.LONG),
        ("biPlanes", wintypes.WORD),
        ("biBitCount", wintypes.WORD),
        ("biCompression", wintypes.DWORD),
        ("biSizeImage", wintypes.DWORD),
        ("biXPelsPerMeter", wintypes.LONG),
        ("biYPelsPerMeter", wintypes.LONG),
        ("biClrUsed", wintypes.DWORD),
        ("biClrImportant", wintypes.DWORD),
    ]


class _BITMAPINFO(ctypes.Structure):
    _fields_ = [
        ("bmiHeader", _BITMAPINFOHEADER),
        ("bmiColors", wintypes.DWORD * 3),
    ]


def _load_font(size: int, bold: bool = False, semibold: bool = False):
    from PIL import ImageFont

    if bold:
        candidates = ["C:/Windows/Fonts/segoeuib.ttf", "C:/Windows/Fonts/arialbd.ttf"]
    elif semibold:
        candidates = ["C:/Windows/Fonts/seguisb.ttf", "C:/Windows/Fonts/segoeui.ttf", "C:/Windows/Fonts/arial.ttf"]
    else:
        candidates = ["C:/Windows/Fonts/segoeui.ttf", "C:/Windows/Fonts/seguisb.ttf", "C:/Windows/Fonts/arial.ttf"]
    for fp in candidates:
        if os.path.exists(fp):
            try:
                return ImageFont.truetype(fp, size)
            except Exception:
                pass
    return ImageFont.load_default()


def _lerp_color(c0: tuple[int, int, int], c1: tuple[int, int, int], t: float) -> tuple[int, int, int]:
    t = max(0.0, min(1.0, t))
    return (
        int(c0[0] + (c1[0] - c0[0]) * t),
        int(c0[1] + (c1[1] - c0[1]) * t),
        int(c0[2] + (c1[2] - c0[2]) * t),
    )


def _make_shimmer_sprite(width: int, height: int):
    """Pre-render a soft warm highlight streak for silky bar shimmer."""
    from PIL import Image, ImageDraw

    sp = Image.new("RGBA", (width, height), (0, 0, 0, 0))
    sd = ImageDraw.Draw(sp, "RGBA")
    mid = (width - 1) / 2.0
    for x in range(width):
        d = abs(x - mid) / max(1.0, mid)
        a = int(125 * math.exp(-3.6 * d * d))
        if a > 0:
            sd.line([(x, 0), (x, height)], fill=(255, 240, 214, a))
    return sp


def _make_pulse_dot_sprite():
    """Pre-render a subtle 2x antialiased amber status dot."""
    from PIL import Image, ImageDraw, ImageFilter

    sz = 36
    im = Image.new("RGBA", (sz, sz), (0, 0, 0, 0))
    ImageDraw.Draw(im, "RGBA").ellipse([9, 9, sz - 9, sz - 9], fill=(255, 123, 0, 120))
    im = im.filter(ImageFilter.GaussianBlur(radius=4))
    core = Image.new("RGBA", (sz, sz), (0, 0, 0, 0))
    ImageDraw.Draw(core, "RGBA").ellipse([13, 13, sz - 13, sz - 13], fill=(255, 170, 0, 235))
    im = Image.alpha_composite(im, core)
    return im.resize((18, 18), Image.Resampling.LANCZOS)


def _make_bar_gradient(width: int, height: int):
    """Pre-render a sleek warm amber-gold horizontal gradient strip for the progress bar."""
    from PIL import Image, ImageDraw

    grad = Image.new("RGBA", (max(1, width), max(1, height)), (0, 0, 0, 0))
    gd = ImageDraw.Draw(grad, "RGBA")
    c_start = (255, 85, 0)      # NOXTRIX Amber #FF5500
    c_mid = (255, 123, 0)       # NOXTRIX Orange #FF7B00
    c_end = (255, 178, 56)      # Warm Gold #FFB238
    denom = max(1, width - 1)
    for x in range(width):
        t = x / denom
        if t < 0.70:
            r, g, b = _lerp_color(c_start, c_mid, t / 0.70)
        else:
            r, g, b = _lerp_color(c_mid, c_end, (t - 0.70) / 0.30)
        gd.line([(x, 0), (x, height)], fill=(r, g, b, 255))
    return grad


def _build_static_backdrop(version: str):
    """Pre-render a 2x supersampled minimalist obsidian NOXTRIX boot splash."""
    from PIL import Image, ImageDraw, ImageFilter

    S = 2  # 2x supersampling for razor-sharp edges & logo rendering
    w, h = SPLASH_W * S, SPLASH_H * S

    # 1. Deep Obsidian dark surface
    img = Image.new("RGBA", (w, h), (7, 9, 14, 255))
    bg_draw = ImageDraw.Draw(img, "RGBA")
    for y in range(h):
        t = y / max(1, h - 1)
        r, g, b = _lerp_color((8, 10, 16), (12, 14, 22), t)
        bg_draw.line([(0, y), (w, y)], fill=(r, g, b, 255))

    # 2. Ultra-subtle centered warm amber depth behind wordmark
    glow = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    gd = ImageDraw.Draw(glow, "RGBA")
    gd.ellipse([w // 2 - 420, h // 2 - 220, w // 2 + 420, h // 2 + 120], fill=(255, 110, 0, 32))
    gd.ellipse([w // 2 - 260, h // 2 - 140, w // 2 + 260, h // 2 + 80], fill=(255, 140, 30, 20))
    glow = glow.filter(ImageFilter.GaussianBlur(radius=96))
    img = Image.alpha_composite(img, glow)

    # 3. Clean hairline outer frame border
    ui = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    draw = ImageDraw.Draw(ui, "RGBA")
    draw.rectangle([0, 0, w - 1, h - 1], outline=(255, 255, 255, 24), width=2)
    draw.rectangle([2, 2, w - 3, h - 3], outline=(255, 123, 0, 22), width=2)
    img = Image.alpha_composite(img, ui)

    # 4. Centered iconic NOXTRIX metallic glowing wordmark (pure, uncluttered hero)
    hero_center_y = int((h - 144) * 0.50)
    wm_loaded = False
    for cand in (
        ASSET_ROOT / "assets" / "icons" / "noxtrix-wordmark.png",
        ASSET_ROOT / "static" / "icons" / "noxtrix-wordmark.png",
    ):
        if cand.exists():
            try:
                wm = Image.open(cand).convert("RGBA")
                target_w = int(w * 0.72)
                target_h = max(1, int(round(wm.height * (target_w / max(1, wm.width)))))
                wm = wm.resize((target_w, target_h), Image.Resampling.LANCZOS)
                wx = (w - target_w) // 2
                wy = hero_center_y - target_h // 2
                img.alpha_composite(wm, (wx, wy))
                wm_loaded = True
                break
            except Exception:
                pass

    if not wm_loaded:
        fb_layer = Image.new("RGBA", (w, h), (0, 0, 0, 0))
        fbd = ImageDraw.Draw(fb_layer, "RGBA")
        f_title = _load_font(86, bold=True)
        tw = int(fbd.textlength("NOXTRIX", font=f_title))
        fbd.text(((w - tw) // 2, hero_center_y - 44), "NOXTRIX", fill=(230, 236, 245, 255), font=f_title)
        img = Image.alpha_composite(img, fb_layer)

    # 5. Subtle minimalist footer shelf
    shelf_layer = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    sd = ImageDraw.Draw(shelf_layer, "RGBA")
    shelf_y = h - 136
    sd.rectangle([2, shelf_y, w - 3, h - 3], fill=(6, 8, 13, 125))
    sd.line([(56, shelf_y), (w - 56, shelf_y)], fill=(255, 255, 255, 16), width=2)
    img = Image.alpha_composite(img, shelf_layer)

    # Downsample 2x -> 1x with LANCZOS and convert to opaque RGB
    return img.resize((SPLASH_W, SPLASH_H), Image.Resampling.LANCZOS).convert("RGB")


class NativeBootSplash:
    """Instant Fortnite / Easy Anti-Cheat style native Win32 boot splash screen."""

    def __init__(self) -> None:
        self._thread: Optional[threading.Thread] = None
        self._hwnd: int = 0
        self._lock = threading.Lock()
        self._running: bool = False
        self._closing: bool = False
        self._revealed: bool = False
        self._target_pct: float = 8.0
        self._display_pct: float = 4.0
        self._status: str = "Se inițializează..."
        self._version: str = APP_VERSION
        self._alpha: int = 255
        self._fade_out: bool = False
        self._main_win: Any = None
        self._main_form: Any = None
        self._backdrop = None
        self._bar_grad = None
        self._shimmer_sprite = None
        self._pulse_dot = None
        self._f_status = None
        self._f_pct = None
        self._t0: float = time.monotonic()
        self._wndproc_ref = None
        self._ready_event = threading.Event()
        self._watchdog_started = False

    def start(self, version: str = APP_VERSION) -> None:
        if os.name != "nt":
            return
        with self._lock:
            if self._running:
                return
            self._running = True
            self._closing = False
            self._revealed = False
            self._fade_out = False
            self._alpha = 255
            self._target_pct = 10.0
            self._display_pct = 4.0
            self._status = "Se inițializează..."
            self._version = version or APP_VERSION
            self._t0 = time.monotonic()
            self._ready_event.clear()

        self._thread = threading.Thread(target=self._run_win32_loop, name="AuraBootSplash", daemon=True)
        self._thread.start()
        # Wait up to 400ms so the splash is visible on screen before heavy imports begin
        self._ready_event.wait(timeout=0.40)

    def set_progress(self, pct: float, status: Optional[str] = None) -> None:
        with self._lock:
            p = max(0.0, min(100.0, float(pct)))
            if p > self._target_pct:
                self._target_pct = p
            if status:
                self._status = str(status)[:90]

    def attach_main_window(self, win: Any) -> None:
        with self._lock:
            self._main_win = win

    def attach_main_form(self, form: Any) -> None:
        with self._lock:
            self._main_form = form

    def start_safety_watchdog(self, timeout_sec: float = 7.5) -> None:
        with self._lock:
            if self._watchdog_started:
                return
            self._watchdog_started = True

        def _watch() -> None:
            deadline = time.monotonic() + max(2.0, timeout_sec)
            while time.monotonic() < deadline:
                if self._revealed:
                    return
                time.sleep(0.15)
            if not self._revealed:
                self.complete_and_reveal()

        threading.Thread(target=_watch, daemon=True).start()

    def _reveal_main_window(self) -> None:
        with self._lock:
            if self._revealed:
                return
            self._revealed = True
            win = self._main_win
            form = self._main_form

        revealed = False
        if form is not None:
            try:
                if not getattr(form, "IsDisposed", False):
                    import System  # type: ignore

                    def _show_form() -> None:
                        try:
                            if getattr(form, "IsDisposed", False):
                                return
                            form.Opacity = 1.0
                            form.Show()
                            form.Activate()
                            try:
                                hwnd = int(form.Handle.ToInt64())
                                ctypes.windll.user32.SetForegroundWindow(hwnd)
                            except Exception:
                                pass
                        except Exception:
                            pass

                    form.BeginInvoke(System.Action(_show_form))
                    revealed = True
            except Exception:
                pass

        if not revealed and win is not None:
            try:
                win.show()
            except Exception:
                pass

    def complete_and_reveal(self) -> None:
        with self._lock:
            if self._closing:
                return
            self._closing = True
            was_running = self._running
            self._target_pct = 100.0
            self._display_pct = 100.0
            self._status = "Pregătit"
        if not was_running:
            self._reveal_main_window()
            return

        def _finish() -> None:
            time.sleep(0.14)
            self._reveal_main_window()
            time.sleep(0.08)
            with self._lock:
                self._fade_out = True

        threading.Thread(target=_finish, daemon=True).start()

    def force_close(self) -> None:
        self._reveal_main_window()
        hwnd = self._hwnd
        if hwnd and os.name == "nt":
            try:
                ctypes.windll.user32.PostMessageW(hwnd, WM_USER_CLOSE, 0, 0)
            except Exception:
                pass

    def _render_frame_image(self):
        from PIL import Image, ImageDraw

        w, h = SPLASH_W, SPLASH_H
        bx0, by0, bx1, by1 = 28, h - 26, w - 28, h - 21
        bar_w = bx1 - bx0
        bar_h = by1 - by0

        if self._backdrop is None:
            self._backdrop = _build_static_backdrop(self._version)
            self._bar_grad = _make_bar_gradient(bar_w, bar_h)
            self._shimmer_sprite = _make_shimmer_sprite(76, bar_h)
            self._pulse_dot = _make_pulse_dot_sprite()
            self._f_status = _load_font(12, semibold=True)
            self._f_pct = _load_font(12, bold=True)

        frame = self._backdrop.copy()
        draw = ImageDraw.Draw(frame, "RGBA")

        with self._lock:
            tgt = self._target_pct
            cur = self._display_pct
            if cur < tgt:
                cur += max(0.5, (tgt - cur) * 0.18)
                if cur > tgt:
                    cur = tgt
            elif tgt < 95.0 and cur < min(94.0, tgt + 6.0):
                cur += 0.08
            self._display_pct = cur
            status_txt = self._status
            pct_int = int(round(min(100.0, max(0.0, cur))))

        elapsed = time.monotonic() - self._t0

        # Minimalist clean status text + right-aligned percentage
        draw.text((28, h - 50), status_txt, fill=(184, 194, 210, 238), font=self._f_status)
        pct_str = f"{pct_int}%"
        pw = int(draw.textlength(pct_str, font=self._f_pct))
        draw.text((w - 28 - pw, h - 50), pct_str, fill=(230, 236, 245, 235), font=self._f_pct)

        # Dark hairline progress track
        draw.rounded_rectangle(
            [bx0, by0, bx1, by1],
            radius=3,
            fill=(255, 255, 255, 16),
            outline=(255, 255, 255, 20),
            width=1,
        )

        # Smooth amber-gold progress fill + subtle under-glow + soft shimmer
        fill_w = max(8, int(bar_w * (cur / 100.0)))
        if fill_w > 0:
            draw.rounded_rectangle(
                [bx0 - 1, by0 - 2, bx0 + fill_w + 1, by1 + 2],
                radius=5,
                fill=(255, 115, 0, 38),
            )
            # 2x supersampled rounded bar mask for razor-sharp curved tips
            mask_2x = Image.new("L", (fill_w * 2, bar_h * 2), 0)
            ImageDraw.Draw(mask_2x).rounded_rectangle(
                [0, 0, fill_w * 2 - 1, bar_h * 2 - 1], radius=bar_h, fill=255
            )
            mask = mask_2x.resize((fill_w, bar_h), Image.Resampling.LANCZOS)

            bar_strip = self._bar_grad.crop((0, 0, fill_w, bar_h)).copy()
            if fill_w > 24 and self._shimmer_sprite is not None:
                sw_s = self._shimmer_sprite.width
                shim_x = int(((elapsed * 220) % (fill_w + sw_s + 40)) - sw_s)
                src_x = max(0, -shim_x)
                dst_x = max(0, shim_x)
                if dst_x < fill_w and src_x < sw_s:
                    bar_strip.alpha_composite(self._shimmer_sprite, dest=(dst_x, 0), source=(src_x, 0))

            frame.paste(bar_strip.convert("RGB"), (bx0, by0), mask)

        return frame

    def _render_frame_bgra(self) -> bytes:
        from PIL import Image

        frame = self._render_frame_image().convert("RGBA")
        r_c, g_c, b_c, a_c = frame.split()
        bgra = Image.merge("RGBA", (b_c, g_c, r_c, a_c))
        return bgra.tobytes()

    def _run_win32_loop(self) -> None:
        try:
            user32 = ctypes.windll.user32
            gdi32 = ctypes.windll.gdi32
            kernel32 = ctypes.windll.kernel32
            dwmapi = ctypes.windll.dwmapi

            WNDPROC = ctypes.WINFUNCTYPE(
                ctypes.c_ssize_t, wintypes.HWND, wintypes.UINT, ctypes.c_size_t, ctypes.c_ssize_t
            )

            bmi = _BITMAPINFO()
            bmi.bmiHeader.biSize = ctypes.sizeof(_BITMAPINFOHEADER)
            bmi.bmiHeader.biWidth = SPLASH_W
            bmi.bmiHeader.biHeight = -SPLASH_H  # negative = top-down DIB
            bmi.bmiHeader.biPlanes = 1
            bmi.bmiHeader.biBitCount = 32
            bmi.bmiHeader.biCompression = BI_RGB

            user32.DefWindowProcW.argtypes = [wintypes.HWND, wintypes.UINT, ctypes.c_size_t, ctypes.c_ssize_t]
            user32.DefWindowProcW.restype = ctypes.c_ssize_t
            kernel32.GetModuleHandleW.argtypes = [wintypes.LPCWSTR]
            kernel32.GetModuleHandleW.restype = wintypes.HINSTANCE
            user32.LoadCursorW.argtypes = [wintypes.HINSTANCE, ctypes.c_void_p]
            user32.LoadCursorW.restype = wintypes.HANDLE
            user32.RegisterClassExW.argtypes = [ctypes.POINTER(_WNDCLASSEXW)]
            user32.RegisterClassExW.restype = wintypes.ATOM
            user32.CreateWindowExW.argtypes = [
                wintypes.DWORD, wintypes.LPCWSTR, wintypes.LPCWSTR, wintypes.DWORD,
                ctypes.c_int, ctypes.c_int, ctypes.c_int, ctypes.c_int,
                wintypes.HWND, wintypes.HMENU, wintypes.HINSTANCE, wintypes.LPVOID,
            ]
            user32.CreateWindowExW.restype = wintypes.HWND
            user32.SetLayeredWindowAttributes.argtypes = [wintypes.HWND, wintypes.COLORREF, ctypes.c_ubyte, wintypes.DWORD]
            user32.SetLayeredWindowAttributes.restype = wintypes.BOOL
            user32.BeginPaint.argtypes = [wintypes.HWND, ctypes.POINTER(_PAINTSTRUCT)]
            user32.BeginPaint.restype = wintypes.HDC
            user32.EndPaint.argtypes = [wintypes.HWND, ctypes.POINTER(_PAINTSTRUCT)]
            user32.EndPaint.restype = wintypes.BOOL
            user32.SetTimer.argtypes = [wintypes.HWND, ctypes.c_size_t, wintypes.UINT, ctypes.c_void_p]
            user32.SetTimer.restype = ctypes.c_size_t
            user32.KillTimer.argtypes = [wintypes.HWND, ctypes.c_size_t]
            user32.KillTimer.restype = wintypes.BOOL
            user32.InvalidateRect.argtypes = [wintypes.HWND, ctypes.c_void_p, wintypes.BOOL]
            user32.InvalidateRect.restype = wintypes.BOOL
            user32.DestroyWindow.argtypes = [wintypes.HWND]
            user32.DestroyWindow.restype = wintypes.BOOL
            user32.PostMessageW.argtypes = [wintypes.HWND, wintypes.UINT, ctypes.c_size_t, ctypes.c_ssize_t]
            user32.PostMessageW.restype = wintypes.BOOL
            user32.ShowWindow.argtypes = [wintypes.HWND, ctypes.c_int]
            user32.ShowWindow.restype = wintypes.BOOL
            user32.UpdateWindow.argtypes = [wintypes.HWND]
            user32.UpdateWindow.restype = wintypes.BOOL
            gdi32.SetDIBitsToDevice.argtypes = [
                wintypes.HDC, ctypes.c_int, ctypes.c_int, wintypes.DWORD, wintypes.DWORD,
                ctypes.c_int, ctypes.c_int, wintypes.UINT, wintypes.UINT,
                ctypes.c_void_p, ctypes.POINTER(_BITMAPINFO), wintypes.UINT,
            ]
            gdi32.SetDIBitsToDevice.restype = ctypes.c_int

            def _wndproc(hwnd, msg, wparam, lparam):
                if msg == WM_PAINT:
                    ps = _PAINTSTRUCT()
                    hdc = user32.BeginPaint(hwnd, ctypes.byref(ps))
                    try:
                        raw_bytes = self._render_frame_bgra()
                        buf = ctypes.create_string_buffer(raw_bytes)
                        gdi32.SetDIBitsToDevice(
                            hdc,
                            0,
                            0,
                            SPLASH_W,
                            SPLASH_H,
                            0,
                            0,
                            0,
                            SPLASH_H,
                            buf,
                            ctypes.byref(bmi),
                            DIB_RGB_COLORS,
                        )
                    except Exception:
                        pass
                    finally:
                        user32.EndPaint(hwnd, ctypes.byref(ps))
                    return 0

                if msg == WM_TIMER:
                    if self._fade_out:
                        self._alpha = max(0, self._alpha - 32)
                        user32.SetLayeredWindowAttributes(hwnd, 0, self._alpha, LWA_ALPHA)
                        if self._alpha <= 0:
                            user32.KillTimer(hwnd, 1)
                            user32.DestroyWindow(hwnd)
                            return 0
                    user32.InvalidateRect(hwnd, None, False)
                    return 0

                if msg == WM_USER_CLOSE or msg == WM_CLOSE:
                    user32.KillTimer(hwnd, 1)
                    user32.DestroyWindow(hwnd)
                    return 0

                if msg == WM_DESTROY:
                    user32.PostQuitMessage(0)
                    return 0

                return user32.DefWindowProcW(hwnd, msg, wparam, lparam)

            self._wndproc_ref = WNDPROC(_wndproc)
            hinst = kernel32.GetModuleHandleW(None)
            cls_name = f"AuraMusicSplash_{os.getpid()}"

            wc = _WNDCLASSEXW()
            wc.cbSize = ctypes.sizeof(_WNDCLASSEXW)
            wc.lpfnWndProc = self._wndproc_ref
            wc.hInstance = hinst
            wc.lpszClassName = cls_name
            wc.hCursor = user32.LoadCursorW(None, ctypes.c_void_p(32512))  # IDC_ARROW
            user32.RegisterClassExW(ctypes.byref(wc))

            sw = user32.GetSystemMetrics(SM_CXSCREEN)
            sh = user32.GetSystemMetrics(SM_CYSCREEN)
            pos_x = max(0, (sw - SPLASH_W) // 2)
            pos_y = max(0, (sh - SPLASH_H) // 2)

            hwnd = user32.CreateWindowExW(
                WS_EX_TOPMOST | WS_EX_TOOLWINDOW | WS_EX_LAYERED,
                cls_name,
                "NOXTRIX — Pornire",
                WS_POPUP | WS_VISIBLE,
                pos_x,
                pos_y,
                SPLASH_W,
                SPLASH_H,
                None,
                None,
                hinst,
                None,
            )
            if not hwnd:
                self._ready_event.set()
                return

            self._hwnd = int(hwnd)
            user32.SetLayeredWindowAttributes(hwnd, 0, 255, LWA_ALPHA)

            # Native Windows 11 rounded corners + shadow
            try:
                pref = ctypes.c_int(2)  # DWMWCP_ROUND
                dwmapi.DwmSetWindowAttribute(ctypes.c_void_p(hwnd), 33, ctypes.byref(pref), ctypes.sizeof(pref))
            except Exception:
                pass

            user32.ShowWindow(hwnd, 5)  # SW_SHOW
            user32.UpdateWindow(hwnd)
            self._ready_event.set()

            # 30fps smooth animation timer
            user32.SetTimer(hwnd, 1, 33, None)

            msg_struct = wintypes.MSG()
            while user32.GetMessageW(ctypes.byref(msg_struct), None, 0, 0) > 0:
                user32.TranslateMessage(ctypes.byref(msg_struct))
                user32.DispatchMessageW(ctypes.byref(msg_struct))
        except Exception:
            self._ready_event.set()
        finally:
            with self._lock:
                self._hwnd = 0
                self._running = False
                self._backdrop = None  # Free splash image memory immediately after close!
                self._bar_grad = None
                self._shimmer_sprite = None
                self._pulse_dot = None


boot_splash = NativeBootSplash()
