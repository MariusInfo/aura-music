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
    """Pre-render a soft Gaussian highlight streak for silky bar shimmer."""
    from PIL import Image, ImageDraw

    sp = Image.new("RGBA", (width, height), (0, 0, 0, 0))
    sd = ImageDraw.Draw(sp, "RGBA")
    mid = (width - 1) / 2.0
    for x in range(width):
        d = abs(x - mid) / max(1.0, mid)
        a = int(135 * math.exp(-3.6 * d * d))
        if a > 0:
            sd.line([(x, 0), (x, height)], fill=(236, 253, 245, a))
    return sp


def _make_pulse_dot_sprite():
    """Pre-render a 2x antialiased glowing emerald status dot."""
    from PIL import Image, ImageDraw, ImageFilter

    sz = 36
    im = Image.new("RGBA", (sz, sz), (0, 0, 0, 0))
    ImageDraw.Draw(im, "RGBA").ellipse([7, 7, sz - 7, sz - 7], fill=(29, 185, 84, 155))
    im = im.filter(ImageFilter.GaussianBlur(radius=4))
    core = Image.new("RGBA", (sz, sz), (0, 0, 0, 0))
    ImageDraw.Draw(core, "RGBA").ellipse([12, 12, sz - 12, sz - 12], fill=(110, 231, 183, 255))
    im = Image.alpha_composite(im, core)
    return im.resize((18, 18), Image.Resampling.LANCZOS)


def _make_bar_gradient(width: int, height: int):
    """Pre-render a smooth emerald-to-mint horizontal gradient strip for the progress bar."""
    from PIL import Image, ImageDraw

    grad = Image.new("RGBA", (max(1, width), max(1, height)), (0, 0, 0, 0))
    gd = ImageDraw.Draw(grad, "RGBA")
    c_start = (29, 185, 84)     # Spotify Emerald #1db954
    c_mid = (52, 211, 153)      # Mint Emerald #34d399
    c_end = (110, 231, 183)     # Bright Mint #6ee7b7
    denom = max(1, width - 1)
    for x in range(width):
        t = x / denom
        if t < 0.72:
            r, g, b = _lerp_color(c_start, c_mid, t / 0.72)
        else:
            r, g, b = _lerp_color(c_mid, c_end, (t - 0.72) / 0.28)
        gd.line([(x, 0), (x, height)], fill=(r, g, b, 255))
    return grad


def _build_static_backdrop(version: str):
    """Pre-render a 2x supersampled AAA Obsidian + Aurora Emerald/Violet studio boot card."""
    from PIL import Image, ImageDraw, ImageFilter

    S = 2  # 2x supersampling for silky antialiased edges & typography
    w, h = SPLASH_W * S, SPLASH_H * S

    # 1. Deep Obsidian studio gradient background
    img = Image.new("RGBA", (w, h), (7, 9, 15, 255))
    bg_draw = ImageDraw.Draw(img, "RGBA")
    for y in range(h):
        t = y / max(1, h - 1)
        r, g, b = _lerp_color((8, 11, 19), (12, 17, 29), t)
        bg_draw.line([(0, y), (w, y)], fill=(r, g, b, 255))

    # 2. Cinematic soft Aurora glows (Violet/Indigo behind icon + Spotify Emerald right/bottom)
    glow = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    gd = ImageDraw.Draw(glow, "RGBA")
    gd.ellipse([-120, -140, 560, 480], fill=(124, 58, 237, 68))      # Aura Violet halo
    gd.ellipse([540, -160, 1260, 420], fill=(29, 185, 84, 56))      # Spotify Emerald top-right aura
    gd.ellipse([660, 260, 1280, 740], fill=(16, 185, 129, 44))      # Emerald bottom glow
    gd.ellipse([180, 260, 680, 660], fill=(56, 189, 248, 30))       # Subtle Cyan depth
    glow = glow.filter(ImageFilter.GaussianBlur(radius=96))
    img = Image.alpha_composite(img, glow)

    # 3. Subtle studio radial vignette + fine soft diagonal light sheen (properly alpha-composited!)
    fx = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    fd = ImageDraw.Draw(fx, "RGBA")
    # Soft top glass sheen bar
    fd.ellipse([140, -120, w - 140, 96], fill=(255, 255, 255, 16))
    # Decorative subtle diagonal studio accent ribbon on far right
    fd.polygon([(w - 300, 0), (w, 0), (w, 300), (w - 130, 300)], fill=(29, 185, 84, 14))
    fx = fx.filter(ImageFilter.GaussianBlur(radius=36))
    img = Image.alpha_composite(img, fx)

    # 4. Crisp subtle ambient audio waveform silhouette on far right (ultra-subtle background motif)
    wave_layer = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    wd = ImageDraw.Draw(wave_layer, "RGBA")
    heights = [28, 52, 92, 64, 118, 80, 44, 96, 56, 34]
    wx_start = w - 210
    wy_mid = 278
    for idx_b, bh in enumerate(heights):
        bx = wx_start + idx_b * 16
        alpha_b = 20 + (idx_b % 3) * 8
        wd.rounded_rectangle(
            [bx, wy_mid - bh // 2, bx + 7, wy_mid + bh // 2],
            radius=4,
            fill=(52, 211, 153, alpha_b),
        )
    img = Image.alpha_composite(img, wave_layer)

    # 5. Composite all UI elements cleanly via dedicated transparent overlay layers (true RGBA blending!)
    ui = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    draw = ImageDraw.Draw(ui, "RGBA")

    # Subtle outer studio frame border
    draw.rectangle([0, 0, w - 1, h - 1], outline=(52, 211, 153, 88), width=2)
    draw.rectangle([2, 2, w - 3, h - 3], outline=(255, 255, 255, 18), width=2)

    # 6. Top header badges (true dark frosted glass!)
    f_pill = _load_font(21, bold=True)
    left_txt = f"AURA ENGINE  v{version}"
    lw = int(draw.textlength(left_txt, font=f_pill))
    l_x0, l_y0, l_x1, l_y1 = 48, 42, 48 + lw + 64, 92
    draw.rounded_rectangle(
        [l_x0, l_y0, l_x1, l_y1],
        radius=25,
        fill=(29, 185, 84, 34),
        outline=(52, 211, 153, 105),
        width=2,
    )

    right_txt = "LOSSLESS 24-BIT  •  LIVE"
    rw = int(draw.textlength(right_txt, font=f_pill))
    r_x1 = w - 48
    r_x0 = r_x1 - rw - 44
    draw.rounded_rectangle(
        [r_x0, 42, r_x1, 92],
        radius=25,
        fill=(255, 255, 255, 16),
        outline=(255, 255, 255, 42),
        width=2,
    )
    img = Image.alpha_composite(img, ui)

    # Soft glow dot inside left pill + crisp header badge labels
    dot_glow = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    ImageDraw.Draw(dot_glow, "RGBA").ellipse([l_x0 + 18, l_y0 + 15, l_x0 + 38, l_y0 + 35], fill=(52, 211, 153, 190))
    dot_glow = dot_glow.filter(ImageFilter.GaussianBlur(radius=6))
    img = Image.alpha_composite(img, dot_glow)

    txt_top = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    td = ImageDraw.Draw(txt_top, "RGBA")
    td.ellipse([l_x0 + 22, l_y0 + 19, l_x0 + 34, l_y0 + 31], fill=(110, 231, 183, 255))
    td.text((l_x0 + 46, l_y0 + 11), left_txt, fill=(167, 243, 208, 255), font=f_pill)
    td.text((r_x0 + 22, 53), right_txt, fill=(203, 213, 225, 235), font=f_pill)
    img = Image.alpha_composite(img, txt_top)

    # 7. Center-left floating Aura Icon Orb with soft dual-tone halo
    orb_x, orb_y, orb_sz = 56, 174, 188
    orb_glow = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    ogd = ImageDraw.Draw(orb_glow, "RGBA")
    ogd.ellipse([orb_x - 26, orb_y - 26, orb_x + orb_sz + 26, orb_y + orb_sz + 26], fill=(139, 92, 246, 92))
    ogd.ellipse([orb_x + 20, orb_y + 20, orb_x + orb_sz + 32, orb_y + orb_sz + 32], fill=(29, 185, 84, 72))
    orb_glow = orb_glow.filter(ImageFilter.GaussianBlur(radius=30))
    img = Image.alpha_composite(img, orb_glow)

    orb_frame = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    ofd = ImageDraw.Draw(orb_frame, "RGBA")
    ofd.rounded_rectangle(
        [orb_x, orb_y, orb_x + orb_sz, orb_y + orb_sz],
        radius=46,
        fill=(14, 19, 34, 235),
        outline=(167, 139, 250, 128),
        width=3,
    )
    ofd.rounded_rectangle(
        [orb_x + 4, orb_y + 4, orb_x + orb_sz - 4, orb_y + orb_sz - 4],
        radius=42,
        outline=(255, 255, 255, 26),
        width=2,
    )
    img = Image.alpha_composite(img, orb_frame)

    icon_loaded = False
    for cand in (ICO_PATH, ASSET_ROOT / "assets" / "aura_music.ico", ASSET_ROOT / "assets" / "aura_studio.ico"):
        if cand and Path(cand).exists():
            try:
                ic = Image.open(cand).convert("RGBA")
                ic = ic.resize((136, 136), Image.Resampling.LANCZOS)
                img.alpha_composite(ic, (orb_x + 26, orb_y + 26))
                icon_loaded = True
                break
            except Exception:
                pass
    if not icon_loaded:
        fb_layer = Image.new("RGBA", (w, h), (0, 0, 0, 0))
        fbd = ImageDraw.Draw(fb_layer, "RGBA")
        bars = [(orb_x + 46, 52), (orb_x + 74, 96), (orb_x + 102, 72), (orb_x + 130, 42)]
        for bx, bh in bars:
            fbd.rounded_rectangle(
                [bx, orb_y + orb_sz - 42 - bh, bx + 16, orb_y + orb_sz - 42],
                radius=8,
                fill=(52, 211, 153, 255),
            )
        img = Image.alpha_composite(img, fb_layer)

    # 8. Brand Title, Subtitle & Frosted Feature Chips (composited cleanly!)
    brand_layer = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    bd = ImageDraw.Draw(brand_layer, "RGBA")
    f_title = _load_font(70, bold=True)
    f_sub = _load_font(26, semibold=False)
    f_chip = _load_font(19, bold=True)

    tx = 282
    bd.text((tx, 184), "AURA MUSIC", fill=(0, 0, 0, 120), font=f_title)
    bd.text((tx, 180), "AURA MUSIC", fill=(248, 250, 252, 255), font=f_title)
    bd.text((tx + 2, 266), "Spotify Live  •  Lossless 24-bit  •  Studio DSP", fill=(148, 163, 184, 245), font=f_sub)

    chips = [
        ("SPOTIFY PRELOAD", (29, 185, 84, 38), (52, 211, 153, 110), (110, 231, 183, 255)),
        ("ECO RAM READY", (139, 92, 246, 40), (167, 139, 250, 110), (216, 180, 254, 255)),
    ]
    cx = tx + 2
    cy = 316
    for lbl, bg_c, bd_c, fg_c in chips:
        tw = int(bd.textlength(lbl, font=f_chip))
        cw = tw + 34
        bd.rounded_rectangle([cx, cy, cx + cw, cy + 40], radius=20, fill=bg_c, outline=bd_c, width=2)
        bd.text((cx + 17, cy + 8), lbl, fill=fg_c, font=f_chip)
        cx += cw + 14
    img = Image.alpha_composite(img, brand_layer)

    # 9. Clean dark translucent footer shelf (true alpha composite!)
    shelf_layer = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    sd = ImageDraw.Draw(shelf_layer, "RGBA")
    shelf_y = h - 156
    sd.rectangle([2, shelf_y, w - 3, h - 3], fill=(4, 6, 12, 135))
    sd.line([(48, shelf_y), (w - 48, shelf_y)], fill=(255, 255, 255, 24), width=2)
    img = Image.alpha_composite(img, shelf_layer)

    # Downsample 2x -> 1x with LANCZOS and convert to opaque RGB so ImageDraw(..., "RGBA") blends perfectly!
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
        self._status: str = "Se inițializează Aura Music..."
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
            self._status = "Se inițializează Aura Music Core..."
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
            self._status = "Gata! Bun venit în Aura Music"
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
        bx0, by0, bx1, by1 = 26, h - 30, w - 26, h - 22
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

        # Smooth 2x antialiased pulsing emerald indicator dot
        pulse_scale = 0.65 + 0.35 * (0.5 + 0.5 * math.sin(elapsed * 4.8))
        dot_a = self._pulse_dot.getchannel("A").point(lambda v: int(v * pulse_scale))
        frame.paste(self._pulse_dot, (21, h - 59), dot_a)

        # Status text + right-aligned emerald percentage
        draw.text((43, h - 59), status_txt, fill=(226, 232, 240, 248), font=self._f_status)
        pct_str = f"{pct_int}%"
        pw = int(draw.textlength(pct_str, font=self._f_pct))
        draw.text((w - 26 - pw, h - 59), pct_str, fill=(52, 211, 153, 255), font=self._f_pct)

        # Dark frosted progress track (TRUE RGBA translucency!)
        draw.rounded_rectangle(
            [bx0, by0, bx1, by1],
            radius=4,
            fill=(255, 255, 255, 18),
            outline=(255, 255, 255, 24),
            width=1,
        )

        # Smooth gradient progress fill + subtle emerald under-glow + soft Gaussian shimmer
        fill_w = max(10, int(bar_w * (cur / 100.0)))
        if fill_w > 0:
            draw.rounded_rectangle(
                [bx0 - 1, by0 - 2, bx0 + fill_w + 1, by1 + 2],
                radius=6,
                fill=(29, 185, 84, 42),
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
                "Aura Music — Pornire",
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
