from __future__ import annotations

import ctypes
import io
import math
import os
import sys
import threading
import time
from collections import OrderedDict
from ctypes import wintypes
from typing import Any, Optional

import numpy as np

from .smtc_controller import _decode_artwork_bytes_sync

# Win32 Styles & Layered Window Constants
WS_POPUP = 0x80000000
WS_EX_TOPMOST = 0x00000008
WS_EX_TRANSPARENT = 0x00000020
WS_EX_TOOLWINDOW = 0x00000080
WS_EX_LAYERED = 0x00080000
WS_EX_NOACTIVATE = 0x08000000

SW_HIDE = 0
SW_SHOWNOACTIVATE = 4

HWND_TOPMOST = ctypes.c_void_p(-1)
SWP_NOSIZE = 0x0001
SWP_NOMOVE = 0x0002
SWP_NOACTIVATE = 0x0010
SWP_SHOWWINDOW = 0x0040
SWP_NOOWNERZORDER = 0x0200

WM_TIMER = 0x0113
WM_DESTROY = 0x0002
WM_CLOSE = 0x0010
WM_USER = 0x0400
WM_HUD_SHOW = WM_USER + 201
WM_HUD_HIDE = WM_USER + 202
WM_HUD_QUIT = WM_USER + 203

BI_RGB = 0
DIB_RGB_COLORS = 0
AC_SRC_OVER = 0x00
AC_SRC_ALPHA = 0x01
ULW_ALPHA = 0x00000002
MONITOR_DEFAULTTONEAREST = 2

# Logical HUD geometry (scaled by monitor DPI)
CARD_W = 344
CARD_H = 86
SHADOW_PAD = 12
TOTAL_W = CARD_W + SHADOW_PAD * 2
TOTAL_H = CARD_H + SHADOW_PAD * 2
SCREEN_MARGIN = 20

FADE_IN_SEC = 0.15
FADE_OUT_SEC = 0.25
SLIDE_PX = 12

VALID_HUD_MODES = ("when_unfocused", "always", "hotkeys_only")
VALID_HUD_POSITIONS = ("top-right", "top-left", "bottom-right", "bottom-left")


class _POINT(ctypes.Structure):
    _fields_ = [("x", wintypes.LONG), ("y", wintypes.LONG)]


class _SIZE(ctypes.Structure):
    _fields_ = [("cx", wintypes.LONG), ("cy", wintypes.LONG)]


class _BLENDFUNCTION(ctypes.Structure):
    _fields_ = [
        ("BlendOp", ctypes.c_ubyte),
        ("BlendFlags", ctypes.c_ubyte),
        ("SourceConstantAlpha", ctypes.c_ubyte),
        ("AlphaFormat", ctypes.c_ubyte),
    ]


class _MONITORINFO(ctypes.Structure):
    _fields_ = [
        ("cbSize", wintypes.DWORD),
        ("rcMonitor", wintypes.RECT),
        ("rcWork", wintypes.RECT),
        ("dwFlags", wintypes.DWORD),
    ]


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


def _sanitize_text(text: str) -> str:
    """Keep BMP characters (Romanian diacritics, punctuation, symbols) and strip color emojis Pillow can't render."""
    if not text:
        return ""
    cleaned = "".join(ch for ch in str(text) if ord(ch) < 0x10000 and ord(ch) >= 32)
    return " ".join(cleaned.split()).strip()


def _truncate_text(draw, text: str, font, max_w: float) -> str:
    s = _sanitize_text(text)
    if not s or max_w <= 12:
        return ""
    if draw.textlength(s, font=font) <= max_w:
        return s
    ell = "…"
    ell_w = draw.textlength(ell, font=font)
    lo, hi = 0, len(s)
    while lo < hi:
        mid = (lo + hi + 1) // 2
        if draw.textlength(s[:mid], font=font) + ell_w <= max_w:
            lo = mid
        else:
            hi = mid - 1
    return (s[:lo].rstrip() + ell) if lo > 0 else ell


def _extract_accent_rgb(art_img) -> tuple[int, int, int]:
    """Extract a tasteful vibrant accent color from album art, blended toward Aura Emerald."""
    default = (16, 185, 129)
    if art_img is None:
        return default
    try:
        small = art_img.convert("RGB").resize((20, 20), 1)
        arr = np.asarray(small, dtype=np.float32).reshape(-1, 3)
        c_max = arr.max(axis=1)
        c_min = arr.min(axis=1)
        sat = (c_max - c_min) / (c_max + 1e-5)
        lum = 0.299 * arr[:, 0] + 0.587 * arr[:, 1] + 0.114 * arr[:, 2]
        mask = (sat > 0.24) & (lum > 45.0) & (lum < 225.0)
        if np.any(mask):
            cand = arr[mask]
            weights = sat[mask] * (1.0 - np.abs(lum[mask] - 135.0) / 140.0)
            best = cand[int(np.argmax(weights))]
            # Gently lift saturation/brightness and blend 35% Emerald for cohesive Aura theme
            r = int(best[0] * 0.65 + default[0] * 0.35)
            g = int(best[1] * 0.65 + default[1] * 0.35)
            b = int(best[2] * 0.65 + default[2] * 0.35)
            return (max(36, min(245, r)), max(48, min(245, g)), max(48, min(245, b)))
    except Exception:
        pass
    return default


def _draw_status_vector_icon(draw, kind: str, cx: int, cy: int, size: int, color: tuple[int, int, int, int]) -> None:
    """Draw razor-sharp 2x supersampled vector glyph (play, pause, heart, volume, mute) with zero font-emoji issues."""
    r = size / 2.0
    if kind == "pause":
        bw = max(2, int(size * 0.28))
        bh = int(size * 0.85)
        gap = max(2, int(size * 0.22))
        draw.rounded_rectangle([cx - gap - bw, cy - bh // 2, cx - gap, cy + bh // 2], radius=2, fill=color)
        draw.rounded_rectangle([cx + gap, cy - bh // 2, cx + gap + bw, cy + bh // 2], radius=2, fill=color)
    elif kind == "like":
        # Crisp vector heart
        pts = [
            (cx, cy + r * 0.85),
            (cx - r * 0.95, cy - r * 0.05),
            (cx - r * 0.52, cy - r * 0.72),
            (cx, cy - r * 0.25),
            (cx + r * 0.52, cy - r * 0.72),
            (cx + r * 0.95, cy - r * 0.05),
        ]
        draw.polygon(pts, fill=color)
        draw.ellipse([cx - r * 0.95, cy - r * 0.78, cx + r * 0.05, cy + r * 0.22], fill=color)
        draw.ellipse([cx - r * 0.05, cy - r * 0.78, cx + r * 0.95, cy + r * 0.22], fill=color)
    elif kind in ("volume", "mute"):
        # Speaker cone
        cone = [
            (cx - r * 0.85, cy - r * 0.32),
            (cx - r * 0.35, cy - r * 0.32),
            (cx + r * 0.12, cy - r * 0.78),
            (cx + r * 0.12, cy + r * 0.78),
            (cx - r * 0.35, cy + r * 0.32),
            (cx - r * 0.85, cy + r * 0.32),
        ]
        draw.polygon(cone, fill=color)
        if kind == "volume":
            draw.arc([cx - r * 0.05, cy - r * 0.52, cx + r * 0.65, cy + r * 0.52], -52, 52, fill=color, width=max(2, int(size * 0.13)))
            draw.arc([cx + r * 0.15, cy - r * 0.82, cx + r * 1.02, cy + r * 0.82], -52, 52, fill=color, width=max(2, int(size * 0.13)))
        else:
            w_l = max(2, int(size * 0.14))
            draw.line([(cx + r * 0.30, cy - r * 0.42), (cx + r * 0.92, cy + r * 0.42)], fill=color, width=w_l)
            draw.line([(cx + r * 0.92, cy - r * 0.42), (cx + r * 0.30, cy + r * 0.42)], fill=color, width=w_l)
    elif kind in ("lock", "unlock"):
        # Padlock body + shackle
        w_l = max(2, int(size * 0.14))
        body = [cx - r * 0.65, cy - r * 0.08, cx + r * 0.65, cy + r * 0.82]
        draw.rounded_rectangle(body, radius=max(2, int(size * 0.14)), fill=color)
        if kind == "lock":
            draw.arc([cx - r * 0.42, cy - r * 0.85, cx + r * 0.42, cy + r * 0.12], 180, 360, fill=color, width=w_l)
        else:
            draw.arc([cx - r * 0.42, cy - r * 0.92, cx + r * 0.42, cy + r * 0.05], 195, 330, fill=color, width=w_l)
    else:  # play
        pts = [
            (cx - r * 0.48, cy - r * 0.72),
            (cx + r * 0.78, cy),
            (cx - r * 0.48, cy + r * 0.72),
        ]
        draw.polygon(pts, fill=color)


def render_hud_card_rgba(
    payload: dict[str, Any],
    art_image: Any = None,
    scale: float = 1.0,
) -> Any:
    """
    Render a 2x supersampled Obsidian / Emerald Gaming HUD card as a crisp RGBA PIL.Image
    with transparent rounded corners and soft outer shadow (ready for UpdateLayeredWindow).
    """
    from PIL import Image, ImageDraw, ImageFilter

    sc = max(1.0, min(2.25, float(scale or 1.0)))
    out_w = int(round(TOTAL_W * sc))
    out_h = int(round(TOTAL_H * sc))

    # Render internally at 2x target resolution for silky antialiasing
    S = 2
    W = out_w * S
    H = out_h * S
    pad = int(round(SHADOW_PAD * sc * S))
    cw = W - pad * 2
    ch = H - pad * 2
    rad = int(round(14 * sc * S))

    kind = str(payload.get("kind") or "track").lower()  # "track" | "volume" | "like" | "pause" | "play"
    title = str(payload.get("title") or "NOXTRIX")
    artist = str(payload.get("artist") or "NOXTRIX")
    action_text = str(payload.get("action_text") or "")
    badge_text = _sanitize_text(str(payload.get("badge") or "")).upper()[:12]
    is_playing = bool(payload.get("is_playing", True))
    progress = max(0.0, min(1.0, float(payload.get("progress", 0.0))))
    bar_mode = str(payload.get("bar_mode") or ("volume" if kind == "volume" else "progress"))

    # Accent color selection
    if kind == "like":
        accent = (244, 63, 94) if payload.get("liked", True) else (148, 163, 184)
    elif kind == "lock":
        accent = (16, 185, 129)
    elif kind == "unlock":
        accent = (245, 158, 11)
    elif kind == "volume" and payload.get("muted"):
        accent = (245, 158, 11)
    elif kind == "volume":
        accent = (56, 189, 248)
    elif not is_playing and kind in ("pause", "track"):
        accent = (245, 158, 11)
    else:
        accent = _extract_accent_rgb(art_image)
    ar, ag, ab = accent

    canvas = Image.new("RGBA", (W, H), (0, 0, 0, 0))

    # 1. Soft outer drop shadow
    shadow = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    sd = ImageDraw.Draw(shadow, "RGBA")
    sh_off = int(round(3 * sc * S))
    sd.rounded_rectangle(
        [pad, pad + sh_off, pad + cw, pad + ch + sh_off],
        radius=rad,
        fill=(0, 0, 0, 148),
    )
    shadow = shadow.filter(ImageFilter.GaussianBlur(radius=max(6, int(round(8 * sc * S)))))
    canvas = Image.alpha_composite(canvas, shadow)

    # 2. Card base with Obsidian translucent backdrop + subtle accent aura clipped cleanly to rounded card
    card_layer = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    cd = ImageDraw.Draw(card_layer, "RGBA")
    cd.rounded_rectangle(
        [pad, pad, pad + cw, pad + ch],
        radius=rad,
        fill=(9, 13, 22, 236),
    )

    aura = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    ad = ImageDraw.Draw(aura, "RGBA")
    ad.ellipse(
        [pad - int(cw * 0.15), pad - int(ch * 0.55), pad + int(cw * 0.55), pad + int(ch * 1.15)],
        fill=(ar, ag, ab, 68),
    )
    ad.ellipse(
        [pad + int(cw * 0.52), pad - int(ch * 0.45), pad + int(cw * 1.15), pad + int(ch * 0.95)],
        fill=(16, 185, 129, 44),
    )
    aura = aura.filter(ImageFilter.GaussianBlur(radius=max(14, int(round(22 * sc * S)))))

    # Clip aura strictly inside the rounded card shape
    card_mask = Image.new("L", (W, H), 0)
    ImageDraw.Draw(card_mask).rounded_rectangle([pad, pad, pad + cw, pad + ch], radius=rad, fill=255)
    aura_clipped = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    aura_clipped.paste(aura, (0, 0), card_mask)
    card_layer = Image.alpha_composite(card_layer, aura_clipped)
    canvas = Image.alpha_composite(canvas, card_layer)

    # 3. Crisp accent glass border + subtle inner highlight
    border_layer = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    bd = ImageDraw.Draw(border_layer, "RGBA")
    bw = max(2, int(round(1.25 * sc * S)))
    bd.rounded_rectangle(
        [pad, pad, pad + cw, pad + ch],
        radius=rad,
        outline=(ar, ag, ab, 155),
        width=bw,
    )
    bd.rounded_rectangle(
        [pad + bw, pad + bw, pad + cw - bw, pad + ch - bw],
        radius=max(4, rad - bw),
        outline=(255, 255, 255, 26),
        width=max(1, int(round(1.0 * sc * S))),
    )
    canvas = Image.alpha_composite(canvas, border_layer)

    # 4. Left Square Rounded Artwork (60 x 60 logical px)
    art_sz = int(round(60 * sc * S))
    art_x = pad + int(round(13 * sc * S))
    art_y = pad + (ch - art_sz) // 2
    art_rad = int(round(10 * sc * S))

    if art_image is not None:
        try:
            art_sq = art_image.convert("RGBA")
            aw, ah = art_sq.size
            side = min(aw, ah)
            left = (aw - side) // 2
            top = (ah - side) // 2
            art_sq = art_sq.crop((left, top, left + side, top + side)).resize(
                (art_sz, art_sz), Image.Resampling.LANCZOS
            )
            amask = Image.new("L", (art_sz, art_sz), 0)
            ImageDraw.Draw(amask).rounded_rectangle([0, 0, art_sz - 1, art_sz - 1], radius=art_rad, fill=255)
            art_tile = Image.new("RGBA", (art_sz, art_sz), (0, 0, 0, 0))
            art_tile.paste(art_sq, (0, 0), amask)
            canvas.alpha_composite(art_tile, (art_x, art_y))
        except Exception:
            art_image = None

    if art_image is None:
        fb = Image.new("RGBA", (W, H), (0, 0, 0, 0))
        fbd = ImageDraw.Draw(fb, "RGBA")
        fbd.rounded_rectangle(
            [art_x, art_y, art_x + art_sz, art_y + art_sz],
            radius=art_rad,
            fill=(16, 24, 40, 245),
            outline=(ar, ag, ab, 140),
            width=max(2, int(round(1.2 * sc * S))),
        )
        # Signature Aura 4-bar emerald equalizer logo
        bar_heights = (0.34, 0.62, 0.46, 0.28)
        bw_eq = max(4, int(art_sz * 0.11))
        gap_eq = max(3, int(art_sz * 0.08))
        total_eq_w = len(bar_heights) * bw_eq + (len(bar_heights) - 1) * gap_eq
        bx0 = art_x + (art_sz - total_eq_w) // 2
        by_base = art_y + int(art_sz * 0.78)
        for i, frac in enumerate(bar_heights):
            bh_eq = int(art_sz * frac)
            bx = bx0 + i * (bw_eq + gap_eq)
            fbd.rounded_rectangle(
                [bx, by_base - bh_eq, bx + bw_eq, by_base],
                radius=bw_eq // 2,
                fill=(min(255, ar + 40), min(255, ag + 40), min(255, ab + 40), 255),
            )
        canvas = Image.alpha_composite(canvas, fb)

    # Subtle glass rim around artwork
    rim = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    ImageDraw.Draw(rim, "RGBA").rounded_rectangle(
        [art_x, art_y, art_x + art_sz, art_y + art_sz],
        radius=art_rad,
        outline=(255, 255, 255, 42),
        width=max(1, int(round(1.0 * sc * S))),
    )
    canvas = Image.alpha_composite(canvas, rim)

    # 5. Right Content Column (Title + Badge, Artist + Action, Progress / Volume Bar)
    ui = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    ud = ImageDraw.Draw(ui, "RGBA")

    text_x = art_x + art_sz + int(round(12 * sc * S))
    right_edge = pad + cw - int(round(14 * sc * S))
    avail_w = max(80, right_edge - text_x)

    f_title = _load_font(int(round(14 * sc * S)), bold=True)
    f_sub = _load_font(int(round(11.5 * sc * S)), semibold=False)
    f_badge = _load_font(int(round(9.5 * sc * S)), bold=True)

    # Top-right badge pill
    badge_w = 0
    top_y = art_y + int(round(1 * sc * S))
    if badge_text:
        tw_b = int(ud.textlength(badge_text, font=f_badge))
        b_pad_x = int(round(7 * sc * S))
        badge_h = int(round(18 * sc * S))
        badge_w = tw_b + b_pad_x * 2
        bx0 = right_edge - badge_w
        by0 = top_y + int(round(1 * sc * S))
        ud.rounded_rectangle(
            [bx0, by0, right_edge, by0 + badge_h],
            radius=int(round(6 * sc * S)),
            fill=(ar, ag, ab, 48),
            outline=(ar, ag, ab, 165),
            width=max(1, int(round(1.0 * sc * S))),
        )
        bright_fg = (min(255, ar + 95), min(255, ag + 95), min(255, ab + 95), 255)
        ud.text((bx0 + b_pad_x, by0 + int(round(2.5 * sc * S))), badge_text, fill=bright_fg, font=f_badge)

    title_max_w = avail_w - (badge_w + int(round(8 * sc * S)) if badge_w else 0)
    disp_title = _truncate_text(ud, title, f_title, title_max_w)
    ud.text((text_x, top_y), disp_title, fill=(248, 250, 252, 255), font=f_title)

    # Middle row: Artist + contextual action with crisp vector icon
    mid_y = top_y + int(round(22 * sc * S))
    ico_kind = (
        "lock"
        if kind == "lock"
        else (
            "unlock"
            if kind == "unlock"
            else (
                "mute"
                if (kind == "volume" and payload.get("muted"))
                else ("volume" if kind == "volume" else ("like" if kind == "like" else ("pause" if not is_playing else "play")))
            )
        )
    )
    ico_sz = int(round(10.5 * sc * S))
    ico_cx = text_x + ico_sz // 2
    ico_cy = mid_y + int(round(7.5 * sc * S))
    ico_col = (min(255, ar + 65), min(255, ag + 65), min(255, ab + 65), 255)
    _draw_status_vector_icon(ud, ico_kind, ico_cx, ico_cy, ico_sz, ico_col)

    sub_x = text_x + ico_sz + int(round(6 * sc * S))
    sub_max_w = max(50, right_edge - sub_x)
    sub_parts = []
    if action_text:
        sub_parts.append(_sanitize_text(action_text))
    if artist and _sanitize_text(artist).lower() not in _sanitize_text(action_text).lower():
        sub_parts.append(_sanitize_text(artist))
    sub_combined = " • ".join(p for p in sub_parts if p) or "NOXTRIX"
    disp_sub = _truncate_text(ud, sub_combined, f_sub, sub_max_w)
    ud.text((sub_x, mid_y), disp_sub, fill=(176, 192, 214, 248), font=f_sub)

    # Bottom thin Emerald/Accent progress or volume bar
    bar_h = max(6, int(round(4.5 * sc * S)))
    bar_y0 = art_y + art_sz - bar_h - int(round(2 * sc * S))
    bar_y1 = bar_y0 + bar_h
    bar_r = bar_h // 2
    ud.rounded_rectangle([text_x, bar_y0, right_edge, bar_y1], radius=bar_r, fill=(255, 255, 255, 28))

    fill_ratio = progress if bar_mode == "volume" else max(0.03 if is_playing else 0.0, progress)
    fill_w = int(round(avail_w * fill_ratio))
    if fill_w >= bar_h:
        bar_col = (56, 189, 248, 255) if (bar_mode == "volume" and not payload.get("muted")) else (
            (245, 158, 11, 255) if (bar_mode == "volume" and payload.get("muted")) else (52, 211, 153, 255)
        )
        ud.rounded_rectangle([text_x, bar_y0, text_x + fill_w, bar_y1], radius=bar_r, fill=bar_col)

    canvas = Image.alpha_composite(canvas, ui)
    return canvas.resize((out_w, out_h), Image.Resampling.LANCZOS)


def rgba_image_to_premultiplied_bgra(img) -> bytes:
    """Convert RGBA PIL.Image into Win32 UpdateLayeredWindow premultiplied-alpha BGRA bytes."""
    arr = np.asarray(img.convert("RGBA"), dtype=np.uint16)
    alpha = arr[:, :, 3:4]
    rgb_pre = (arr[:, :, :3] * alpha + 127) // 255
    bgra = np.empty_like(arr, dtype=np.uint8)
    bgra[:, :, 0] = rgb_pre[:, :, 2].astype(np.uint8)
    bgra[:, :, 1] = rgb_pre[:, :, 1].astype(np.uint8)
    bgra[:, :, 2] = rgb_pre[:, :, 0].astype(np.uint8)
    bgra[:, :, 3] = alpha[:, :, 0].astype(np.uint8)
    return bgra.tobytes()


def _build_dedicated_win32_apis():
    """
    Create isolated WinDLL instances with complete 64-bit-safe argtypes/restype for EVERY
    Win32/GDI/Shcore function used by GamingHudOverlay. Using dedicated WinDLL instances
    prevents cross-module argtypes collisions on ctypes.windll and eliminates 64-bit handle
    OverflowError (e.g. HBITMAP / HMONITOR / HWND with bit 63 set).
    """
    user32 = ctypes.WinDLL("user32", use_last_error=True)
    gdi32 = ctypes.WinDLL("gdi32", use_last_error=True)
    kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)

    user32.DefWindowProcW.argtypes = [wintypes.HWND, wintypes.UINT, ctypes.c_size_t, ctypes.c_ssize_t]
    user32.DefWindowProcW.restype = ctypes.c_ssize_t
    user32.RegisterClassExW.argtypes = [ctypes.POINTER(_WNDCLASSEXW)]
    user32.RegisterClassExW.restype = wintypes.ATOM
    user32.CreateWindowExW.argtypes = [
        wintypes.DWORD, wintypes.LPCWSTR, wintypes.LPCWSTR, wintypes.DWORD,
        ctypes.c_int, ctypes.c_int, ctypes.c_int, ctypes.c_int,
        wintypes.HWND, wintypes.HMENU, wintypes.HINSTANCE, wintypes.LPVOID,
    ]
    user32.CreateWindowExW.restype = wintypes.HWND
    user32.ShowWindow.argtypes = [wintypes.HWND, ctypes.c_int]
    user32.ShowWindow.restype = wintypes.BOOL
    user32.IsWindowVisible.argtypes = [wintypes.HWND]
    user32.IsWindowVisible.restype = wintypes.BOOL
    user32.SetWindowPos.argtypes = [
        wintypes.HWND, ctypes.c_void_p, ctypes.c_int, ctypes.c_int, ctypes.c_int, ctypes.c_int, wintypes.UINT
    ]
    user32.SetWindowPos.restype = wintypes.BOOL
    user32.SetTimer.argtypes = [wintypes.HWND, ctypes.c_size_t, wintypes.UINT, ctypes.c_void_p]
    user32.SetTimer.restype = ctypes.c_size_t
    user32.KillTimer.argtypes = [wintypes.HWND, ctypes.c_size_t]
    user32.KillTimer.restype = wintypes.BOOL
    user32.DestroyWindow.argtypes = [wintypes.HWND]
    user32.DestroyWindow.restype = wintypes.BOOL
    user32.PostMessageW.argtypes = [wintypes.HWND, wintypes.UINT, ctypes.c_size_t, ctypes.c_ssize_t]
    user32.PostMessageW.restype = wintypes.BOOL
    user32.PostQuitMessage.argtypes = [ctypes.c_int]
    user32.PostQuitMessage.restype = None
    user32.GetMessageW.argtypes = [ctypes.POINTER(wintypes.MSG), wintypes.HWND, wintypes.UINT, wintypes.UINT]
    user32.GetMessageW.restype = wintypes.BOOL
    user32.TranslateMessage.argtypes = [ctypes.POINTER(wintypes.MSG)]
    user32.TranslateMessage.restype = wintypes.BOOL
    user32.DispatchMessageW.argtypes = [ctypes.POINTER(wintypes.MSG)]
    user32.DispatchMessageW.restype = ctypes.c_ssize_t
    user32.GetDC.argtypes = [wintypes.HWND]
    user32.GetDC.restype = wintypes.HDC
    user32.ReleaseDC.argtypes = [wintypes.HWND, wintypes.HDC]
    user32.ReleaseDC.restype = ctypes.c_int
    user32.UpdateLayeredWindow.argtypes = [
        wintypes.HWND, wintypes.HDC, ctypes.POINTER(_POINT), ctypes.POINTER(_SIZE),
        wintypes.HDC, ctypes.POINTER(_POINT), wintypes.COLORREF, ctypes.POINTER(_BLENDFUNCTION), wintypes.DWORD
    ]
    user32.UpdateLayeredWindow.restype = wintypes.BOOL
    user32.GetForegroundWindow.argtypes = []
    user32.GetForegroundWindow.restype = wintypes.HWND
    user32.GetWindowThreadProcessId.argtypes = [wintypes.HWND, ctypes.POINTER(wintypes.DWORD)]
    user32.GetWindowThreadProcessId.restype = wintypes.DWORD
    user32.MonitorFromWindow.argtypes = [wintypes.HWND, wintypes.DWORD]
    user32.MonitorFromWindow.restype = wintypes.HMONITOR
    user32.MonitorFromPoint.argtypes = [_POINT, wintypes.DWORD]
    user32.MonitorFromPoint.restype = wintypes.HMONITOR
    user32.GetCursorPos.argtypes = [ctypes.POINTER(_POINT)]
    user32.GetCursorPos.restype = wintypes.BOOL
    user32.GetMonitorInfoW.argtypes = [wintypes.HMONITOR, ctypes.POINTER(_MONITORINFO)]
    user32.GetMonitorInfoW.restype = wintypes.BOOL
    user32.GetWindowRect.argtypes = [wintypes.HWND, ctypes.POINTER(wintypes.RECT)]
    user32.GetWindowRect.restype = wintypes.BOOL
    user32.GetSystemMetrics.argtypes = [ctypes.c_int]
    user32.GetSystemMetrics.restype = ctypes.c_int
    try:
        user32.GetDpiForWindow.argtypes = [wintypes.HWND]
        user32.GetDpiForWindow.restype = wintypes.UINT
    except Exception:
        pass

    gdi32.CreateCompatibleDC.argtypes = [wintypes.HDC]
    gdi32.CreateCompatibleDC.restype = wintypes.HDC
    gdi32.DeleteDC.argtypes = [wintypes.HDC]
    gdi32.DeleteDC.restype = wintypes.BOOL
    gdi32.CreateDIBSection.argtypes = [
        wintypes.HDC, ctypes.POINTER(_BITMAPINFO), wintypes.UINT,
        ctypes.POINTER(ctypes.c_void_p), wintypes.HANDLE, wintypes.DWORD
    ]
    gdi32.CreateDIBSection.restype = wintypes.HBITMAP
    gdi32.SelectObject.argtypes = [wintypes.HDC, wintypes.HGDIOBJ]
    gdi32.SelectObject.restype = wintypes.HGDIOBJ
    gdi32.DeleteObject.argtypes = [wintypes.HGDIOBJ]
    gdi32.DeleteObject.restype = wintypes.BOOL

    kernel32.GetModuleHandleW.argtypes = [wintypes.LPCWSTR]
    kernel32.GetModuleHandleW.restype = wintypes.HINSTANCE

    shcore = None
    try:
        shcore = ctypes.WinDLL("shcore", use_last_error=True)
        shcore.GetDpiForMonitor.argtypes = [
            wintypes.HMONITOR, ctypes.c_int, ctypes.POINTER(wintypes.UINT), ctypes.POINTER(wintypes.UINT)
        ]
        shcore.GetDpiForMonitor.restype = ctypes.c_long
    except Exception:
        shcore = None

    return user32, gdi32, kernel32, shcore


class GamingHudOverlay:
    """
    Ultra-lightweight native Win32 Click-Through, Zero-Focus-Steal Gaming HUD Overlay.
    Uses UpdateLayeredWindow with premultiplied 2x supersampled RGBA bitmaps, 60fps fade/slide,
    active-monitor DPI detection, and strict per-frame GDI handle cleanup (zero leaks).
    """

    def __init__(self) -> None:
        self._lock = threading.RLock()
        self._enabled: bool = True
        self._mode: str = "when_unfocused"   # "when_unfocused" | "always" | "hotkeys_only"
        self._position: str = "top-right"    # "top-right" | "top-left" | "bottom-right" | "bottom-left"
        self._duration_ms: int = 2800
        self._opacity: int = 94              # 60..100

        self._thread: Optional[threading.Thread] = None
        self._hwnd: int = 0
        self._running: bool = False
        self._ready_event = threading.Event()
        self._wndproc_ref = None
        self._apis: Optional[tuple[Any, Any, Any, Any]] = None
        self._last_error: str = ""
        self._last_blit_ok: bool = False
        self._last_blit_ts: float = 0.0

        # Current rendered bitmap state (Eco RAM: single active buffer + tiny 6-item thumb LRU)
        self._pending_payload: Optional[dict[str, Any]] = None
        self._frame_bgra: Optional[bytes] = None
        self._frame_w: int = TOTAL_W
        self._frame_h: int = TOTAL_H
        self._target_x: int = 0
        self._target_y: int = 0
        self._slide_sign_y: int = -1
        self._anim_phase: str = "hidden"  # "hidden" | "fade_in" | "hold" | "fade_out"
        self._phase_t0: float = 0.0
        self._current_alpha: float = 0.0
        self._last_track_key: str = ""
        self._art_lru: OrderedDict[str, Any] = OrderedDict()
        self._on_shown_cb: Optional[Any] = None

    def set_on_shown_callback(self, cb: Optional[Any]) -> None:
        with self._lock:
            self._on_shown_cb = cb

    def _get_apis(self):
        with self._lock:
            if self._apis is None:
                self._apis = _build_dedicated_win32_apis()
            return self._apis

    def start(self) -> bool:
        if os.name != "nt":
            return False
        with self._lock:
            if self._running:
                return True
            self._running = True
            self._ready_event.clear()
        self._thread = threading.Thread(target=self._run_win32_loop, name="AuraGamingHud", daemon=True)
        self._thread.start()
        self._ready_event.wait(timeout=2.0)
        return bool(self._hwnd)

    def configure(
        self,
        enabled: Optional[bool] = None,
        mode: Optional[str] = None,
        position: Optional[str] = None,
        duration_ms: Optional[int] = None,
        opacity: Optional[int] = None,
    ) -> dict[str, Any]:
        with self._lock:
            if enabled is not None:
                self._enabled = bool(enabled)
            if mode in VALID_HUD_MODES:
                self._mode = str(mode)
            if position in VALID_HUD_POSITIONS:
                self._position = str(position)
            if duration_ms is not None:
                self._duration_ms = max(1500, min(6000, int(duration_ms)))
            if opacity is not None:
                self._opacity = max(60, min(100, int(opacity)))
            return {
                "hud_enabled": self._enabled,
                "hud_mode": self._mode,
                "hud_position": self._position,
                "hud_duration_ms": self._duration_ms,
                "hud_opacity": self._opacity,
            }

    def is_ready(self) -> bool:
        return os.name == "nt" and bool(self._hwnd)

    def is_aura_foreground(self) -> bool:
        """Return True if the active Windows foreground window belongs to Aura Music (Python or WebView2)."""
        if os.name != "nt":
            return True
        try:
            user32, _, _, _ = self._get_apis()
            fg = user32.GetForegroundWindow()
            if not fg:
                return False
            fg_pid = wintypes.DWORD(0)
            user32.GetWindowThreadProcessId(fg, ctypes.byref(fg_pid))
            pid_val = int(fg_pid.value)
            if pid_val <= 0:
                return False
            if pid_val == os.getpid():
                return True
            try:
                from .webview_memory import webview_memory

                return pid_val in set(webview_memory.get_app_tree_pids())
            except Exception:
                return False
        except Exception:
            return False

    def show_if_eligible(
        self,
        payload: dict[str, Any],
        trigger: str = "track_change",  # "track_change" | "hotkey" | "peek" | "test"
    ) -> bool:
        """
        Evaluate user HUD rules (enabled, mode, foreground focus) and show/update HUD without stealing focus.
        """
        if os.name != "nt":
            return False

        with self._lock:
            enabled = self._enabled
            mode = self._mode

        if trigger != "test" and not enabled:
            return False

        if trigger == "track_change":
            if mode == "hotkeys_only":
                return False
            if mode == "when_unfocused" and self.is_aura_foreground():
                return False
            t_key = f"{payload.get('title', '')}|{payload.get('artist', '')}"
            if not payload.get("title") or t_key == self._last_track_key:
                return False
            self._last_track_key = t_key
        elif trigger == "hotkey":
            if mode == "when_unfocused" and self.is_aura_foreground():
                return False
        # trigger == "peek" or "test" always displays regardless of focus

        if not self._hwnd:
            if not self.start():
                return False

        # Prepare artwork & render bitmap on a background thread so callers never wait on HTTP artwork fetch
        cb = self._on_shown_cb
        if cb is not None and trigger != "test":
            try:
                in_bg = not self.is_aura_foreground()
                if in_bg:
                    threading.Thread(target=cb, args=(trigger,), daemon=True).start()
            except Exception:
                pass
        threading.Thread(target=self._prepare_and_post, args=(dict(payload),), daemon=True).start()
        return True

    def track_seen(self, title: str, artist: str) -> None:
        """Sync last seen track key without triggering a toast (used when Aura is focused or initial sync)."""
        if title:
            with self._lock:
                self._last_track_key = f"{title}|{artist}"

    def _get_cached_art_image(self, src: str) -> Any:
        from PIL import Image

        key = (src or "").strip()
        if not key:
            return None
        with self._lock:
            im = self._art_lru.get(key)
            if im is not None:
                self._art_lru.move_to_end(key)
                return im

        raw = _decode_artwork_bytes_sync(key)
        if not raw:
            return None
        try:
            with Image.open(io.BytesIO(raw)) as decoded:
                thumb = decoded.convert("RGBA")
                thumb.thumbnail((140, 140), Image.Resampling.LANCZOS)
                thumb_copy = thumb.copy()
        except Exception:
            return None

        with self._lock:
            self._art_lru[key] = thumb_copy
            self._art_lru.move_to_end(key)
            while len(self._art_lru) > 6:
                self._art_lru.popitem(last=False)
        return thumb_copy

    def _get_active_monitor_geometry(self) -> tuple[tuple[int, int, int, int], float]:
        """Return ((left, top, right, bottom), dpi_scale) of the active foreground monitor."""
        user32, _, _, shcore = self._get_apis()
        hmon = None
        fg = user32.GetForegroundWindow()
        if fg:
            hmon = user32.MonitorFromWindow(fg, MONITOR_DEFAULTTONEAREST)
        if not hmon:
            pt = _POINT()
            user32.GetCursorPos(ctypes.byref(pt))
            hmon = user32.MonitorFromPoint(pt, MONITOR_DEFAULTTONEAREST)

        mi = _MONITORINFO()
        mi.cbSize = ctypes.sizeof(_MONITORINFO)
        if hmon and user32.GetMonitorInfoW(hmon, ctypes.byref(mi)):
            rc_work = mi.rcWork
            rc_mon = mi.rcMonitor
            use_full = False
            if fg:
                fg_rect = wintypes.RECT()
                if user32.GetWindowRect(fg, ctypes.byref(fg_rect)):
                    if (
                        fg_rect.left <= rc_mon.left + 2
                        and fg_rect.top <= rc_mon.top + 2
                        and fg_rect.right >= rc_mon.right - 2
                        and fg_rect.bottom >= rc_mon.bottom - 2
                    ):
                        use_full = True
            r = rc_mon if use_full else rc_work
            rect = (int(r.left), int(r.top), int(r.right), int(r.bottom))
        else:
            rect = (0, 0, int(user32.GetSystemMetrics(0)), int(user32.GetSystemMetrics(1)))

        if rect[2] - rect[0] < 320 or rect[3] - rect[1] < 200:
            rect = (0, 0, max(1280, int(user32.GetSystemMetrics(0))), max(720, int(user32.GetSystemMetrics(1))))

        dpi_scale = 1.0
        try:
            dpi_x = wintypes.UINT(96)
            dpi_y = wintypes.UINT(96)
            if shcore is not None and hmon and shcore.GetDpiForMonitor(hmon, 0, ctypes.byref(dpi_x), ctypes.byref(dpi_y)) == 0:
                dpi_scale = max(1.0, min(2.25, float(dpi_x.value) / 96.0))
        except Exception:
            try:
                if self._hwnd and hasattr(user32, "GetDpiForWindow"):
                    dpi = int(user32.GetDpiForWindow(self._hwnd))
                    if dpi >= 96:
                        dpi_scale = max(1.0, min(2.25, float(dpi) / 96.0))
            except Exception:
                pass
        return rect, dpi_scale

    def _prepare_and_post(self, payload: dict[str, Any]) -> None:
        try:
            user32, _, _, _ = self._get_apis()
            art_src = str(payload.get("artwork") or "")
            art_img = self._get_cached_art_image(art_src) if art_src else None
            mon_rect, scale = self._get_active_monitor_geometry()
            rgba_img = render_hud_card_rgba(payload, art_image=art_img, scale=scale)
            bgra_bytes = rgba_image_to_premultiplied_bgra(rgba_img)
            w, h = rgba_img.size

            left, top, right, bottom = mon_rect
            margin = int(round(SCREEN_MARGIN * scale))
            pad_px = int(round(SHADOW_PAD * scale))
            with self._lock:
                pos = self._position
                if pos == "top-left":
                    tx = left + margin - pad_px
                    ty = top + margin - pad_px
                    slide_sign = -1
                elif pos == "bottom-left":
                    tx = left + margin - pad_px
                    ty = bottom - h - margin + pad_px
                    slide_sign = 1
                elif pos == "bottom-right":
                    tx = right - w - margin + pad_px
                    ty = bottom - h - margin + pad_px
                    slide_sign = 1
                else:  # top-right
                    tx = right - w - margin + pad_px
                    ty = top + margin - pad_px
                    slide_sign = -1

                self._pending_payload = {
                    "bgra": bgra_bytes,
                    "w": w,
                    "h": h,
                    "x": tx,
                    "y": ty,
                    "slide_sign": slide_sign,
                    "scale": scale,
                }
                hwnd = self._hwnd

            if hwnd:
                ok = user32.PostMessageW(wintypes.HWND(hwnd), WM_HUD_SHOW, 0, 0)
                if not ok:
                    err = ctypes.get_last_error()
                    self._last_error = f"PostMessageW failed (err={err})"
                    print(f"[GamingHUD] {self._last_error}", file=sys.stderr)
        except Exception as exc:
            self._last_error = str(exc)
            print(f"[GamingHUD] _prepare_and_post error: {exc}", file=sys.stderr)

    def _blit_layered(
        self,
        user32,
        gdi32,
        hwnd: int,
        bgra: bytes,
        w: int,
        h: int,
        x: int,
        y: int,
        alpha_byte: int,
    ) -> bool:
        """Blit premultiplied BGRA bytes via UpdateLayeredWindow and release every GDI handle immediately."""
        screen_dc = user32.GetDC(None)
        if not screen_dc:
            return False
        mem_dc = gdi32.CreateCompatibleDC(screen_dc)
        if not mem_dc:
            user32.ReleaseDC(None, screen_dc)
            return False

        hbmp = None
        old_bmp = None
        try:
            bmi = _BITMAPINFO()
            bmi.bmiHeader.biSize = ctypes.sizeof(_BITMAPINFOHEADER)
            bmi.bmiHeader.biWidth = w
            bmi.bmiHeader.biHeight = -h  # top-down DIB
            bmi.bmiHeader.biPlanes = 1
            bmi.bmiHeader.biBitCount = 32
            bmi.bmiHeader.biCompression = BI_RGB

            bits_ptr = ctypes.c_void_p()
            hbmp = gdi32.CreateDIBSection(
                mem_dc,
                ctypes.byref(bmi),
                DIB_RGB_COLORS,
                ctypes.byref(bits_ptr),
                None,
                0,
            )
            if not hbmp or not bits_ptr.value:
                self._last_error = f"CreateDIBSection failed (err={ctypes.get_last_error()})"
                print(f"[GamingHUD] {self._last_error}", file=sys.stderr)
                return False
            ctypes.memmove(bits_ptr.value, bgra, len(bgra))
            old_bmp = gdi32.SelectObject(mem_dc, hbmp)

            pt_dst = _POINT(int(x), int(y))
            pt_src = _POINT(0, 0)
            sz = _SIZE(int(w), int(h))
            blend = _BLENDFUNCTION(AC_SRC_OVER, 0, max(0, min(255, int(alpha_byte))), AC_SRC_ALPHA)

            ok = bool(
                user32.UpdateLayeredWindow(
                    wintypes.HWND(hwnd),
                    wintypes.HDC(screen_dc),
                    ctypes.byref(pt_dst),
                    ctypes.byref(sz),
                    wintypes.HDC(mem_dc),
                    ctypes.byref(pt_src),
                    wintypes.COLORREF(0),
                    ctypes.byref(blend),
                    wintypes.DWORD(ULW_ALPHA),
                )
            )
            self._last_blit_ok = ok
            if ok:
                self._last_blit_ts = time.monotonic()
            else:
                err = ctypes.get_last_error()
                self._last_error = f"UpdateLayeredWindow failed (err={err})"
                print(f"[GamingHUD] {self._last_error}", file=sys.stderr)
            return ok
        finally:
            if old_bmp:
                gdi32.SelectObject(mem_dc, old_bmp)
            if hbmp:
                gdi32.DeleteObject(hbmp)
            gdi32.DeleteDC(mem_dc)
            user32.ReleaseDC(None, screen_dc)

    def _run_win32_loop(self) -> None:
        try:
            user32, gdi32, kernel32, _ = self._get_apis()

            WNDPROC = ctypes.WINFUNCTYPE(
                ctypes.c_ssize_t, wintypes.HWND, wintypes.UINT, ctypes.c_size_t, ctypes.c_ssize_t
            )

            def _wndproc(hwnd, msg, wparam, lparam):
                if msg == WM_HUD_SHOW:
                    with self._lock:
                        p = self._pending_payload
                        self._pending_payload = None
                        max_alpha = int(round((self._opacity / 100.0) * 255))
                    if not p:
                        return 0

                    was_visible = self._anim_phase in ("fade_in", "hold")
                    self._frame_bgra = p["bgra"]
                    self._frame_w = p["w"]
                    self._frame_h = p["h"]
                    self._target_x = p["x"]
                    self._target_y = p["y"]
                    self._slide_sign_y = p["slide_sign"]
                    self._phase_t0 = time.monotonic()

                    if was_visible:
                        # Seamless in-place update without flicker when skipping/adjusting volume rapidly
                        self._anim_phase = "hold"
                        self._current_alpha = 1.0
                        user32.SetWindowPos(
                            hwnd, HWND_TOPMOST, 0, 0, 0, 0,
                            SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_NOOWNERZORDER
                        )
                        self._blit_layered(
                            user32, gdi32, hwnd, self._frame_bgra,
                            self._frame_w, self._frame_h, self._target_x, self._target_y, max_alpha
                        )
                    else:
                        self._anim_phase = "fade_in"
                        self._current_alpha = 0.08
                        start_y = self._target_y + self._slide_sign_y * SLIDE_PX
                        init_alpha = max(14, int(round(0.08 * max_alpha)))
                        # Show & raise HWND_TOPMOST first without stealing focus, then commit
                        # layered BGRA bitmap atomically via UpdateLayeredWindow so DWM never drops it.
                        user32.ShowWindow(hwnd, SW_SHOWNOACTIVATE)
                        user32.SetWindowPos(
                            hwnd, HWND_TOPMOST, self._target_x, start_y, self._frame_w, self._frame_h,
                            SWP_NOACTIVATE | SWP_SHOWWINDOW | SWP_NOOWNERZORDER
                        )
                        self._blit_layered(
                            user32, gdi32, hwnd, self._frame_bgra,
                            self._frame_w, self._frame_h, self._target_x, start_y, init_alpha
                        )
                    user32.SetTimer(hwnd, 1, 16, None)  # ~60fps smooth timer
                    return 0

                if msg == WM_TIMER:
                    if not self._frame_bgra or self._anim_phase == "hidden":
                        user32.KillTimer(hwnd, 1)
                        return 0
                    now = time.monotonic()
                    dt = now - self._phase_t0
                    with self._lock:
                        hold_sec = self._duration_ms / 1000.0
                        max_alpha = int(round((self._opacity / 100.0) * 255))

                    if self._anim_phase == "fade_in":
                        t = min(1.0, dt / FADE_IN_SEC)
                        ease = 1.0 - ((1.0 - t) ** 3)  # cubic ease-out
                        self._current_alpha = ease
                        y_cur = int(round(self._target_y + self._slide_sign_y * SLIDE_PX * (1.0 - ease)))
                        self._blit_layered(
                            user32, gdi32, hwnd, self._frame_bgra,
                            self._frame_w, self._frame_h, self._target_x, y_cur,
                            max(14, int(round(ease * max_alpha))),
                        )
                        if t >= 1.0:
                            self._anim_phase = "hold"
                            self._phase_t0 = now
                            user32.SetWindowPos(
                                hwnd, HWND_TOPMOST, 0, 0, 0, 0,
                                SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_NOOWNERZORDER
                            )
                            # Drop timer frequency during hold to save CPU (0% overhead!)
                            user32.SetTimer(hwnd, 1, max(100, int(hold_sec * 1000)), None)
                        return 0

                    if self._anim_phase == "hold":
                        if dt >= hold_sec:
                            self._anim_phase = "fade_out"
                            self._phase_t0 = now
                            user32.SetTimer(hwnd, 1, 16, None)
                        return 0

                    if self._anim_phase == "fade_out":
                        t = min(1.0, dt / FADE_OUT_SEC)
                        ease = (1.0 - t) ** 2
                        self._current_alpha = ease
                        y_cur = int(round(self._target_y + self._slide_sign_y * (SLIDE_PX * 0.6) * t))
                        alpha_b = int(round(ease * max_alpha))
                        if t >= 1.0 or alpha_b <= 1:
                            user32.KillTimer(hwnd, 1)
                            user32.ShowWindow(hwnd, SW_HIDE)
                            self._anim_phase = "hidden"
                            self._frame_bgra = None  # Free buffer immediately (Eco RAM)
                        else:
                            self._blit_layered(
                                user32, gdi32, hwnd, self._frame_bgra,
                                self._frame_w, self._frame_h, self._target_x, y_cur, alpha_b
                            )
                        return 0
                    return 0

                if msg == WM_HUD_HIDE:
                    user32.KillTimer(hwnd, 1)
                    user32.ShowWindow(hwnd, SW_HIDE)
                    self._anim_phase = "hidden"
                    self._frame_bgra = None
                    return 0

                if msg == WM_HUD_QUIT or msg == WM_CLOSE:
                    user32.KillTimer(hwnd, 1)
                    user32.DestroyWindow(hwnd)
                    return 0

                if msg == WM_DESTROY:
                    user32.PostQuitMessage(0)
                    return 0

                return user32.DefWindowProcW(hwnd, msg, wparam, lparam)

            self._wndproc_ref = WNDPROC(_wndproc)
            hinst = kernel32.GetModuleHandleW(None)
            cls_name = f"AuraGamingHudOverlay_{os.getpid()}_{id(self)}"

            wc = _WNDCLASSEXW()
            wc.cbSize = ctypes.sizeof(_WNDCLASSEXW)
            wc.lpfnWndProc = self._wndproc_ref
            wc.hInstance = hinst
            wc.lpszClassName = cls_name
            user32.RegisterClassExW(ctypes.byref(wc))

            ex_style = WS_EX_LAYERED | WS_EX_TRANSPARENT | WS_EX_TOPMOST | WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE
            hwnd = user32.CreateWindowExW(
                ex_style,
                cls_name,
                "Aura Gaming HUD",
                WS_POPUP,
                0,
                0,
                TOTAL_W,
                TOTAL_H,
                None,
                None,
                hinst,
                None,
            )
            if not hwnd:
                self._last_error = f"CreateWindowExW failed (err={ctypes.get_last_error()})"
                print(f"[GamingHUD] {self._last_error}", file=sys.stderr)
                self._ready_event.set()
                return

            self._hwnd = int(hwnd)
            self._ready_event.set()

            msg_struct = wintypes.MSG()
            while user32.GetMessageW(ctypes.byref(msg_struct), None, 0, 0) > 0:
                user32.TranslateMessage(ctypes.byref(msg_struct))
                user32.DispatchMessageW(ctypes.byref(msg_struct))
        except Exception as exc:
            self._last_error = str(exc)
            print(f"[GamingHUD] _run_win32_loop error: {exc}", file=sys.stderr)
            self._ready_event.set()
        finally:
            with self._lock:
                self._hwnd = 0
                self._running = False
                self._frame_bgra = None
                self._art_lru.clear()

    def get_diagnostics(self) -> dict[str, Any]:
        with self._lock:
            hwnd = self._hwnd
            phase = self._anim_phase
            last_err = self._last_error
            blit_ok = self._last_blit_ok
            tx, ty, fw, fh = self._target_x, self._target_y, self._frame_w, self._frame_h
        visible = False
        rect = None
        if os.name == "nt" and hwnd:
            try:
                user32, _, _, _ = self._get_apis()
                visible = bool(user32.IsWindowVisible(hwnd))
                r = wintypes.RECT()
                if user32.GetWindowRect(hwnd, ctypes.byref(r)):
                    rect = (int(r.left), int(r.top), int(r.right), int(r.bottom))
            except Exception:
                pass
        return {
            "hwnd": hwnd,
            "visible": visible,
            "phase": phase,
            "last_blit_ok": blit_ok,
            "last_error": last_err,
            "target": (tx, ty, fw, fh),
            "window_rect": rect,
        }

    def shutdown(self) -> None:
        with self._lock:
            hwnd = self._hwnd
            thread = self._thread
        if hwnd and os.name == "nt":
            try:
                user32, _, _, _ = self._get_apis()
                user32.PostMessageW(wintypes.HWND(hwnd), WM_HUD_QUIT, 0, 0)
            except Exception:
                pass
        if thread is not None and thread.is_alive() and thread is not threading.current_thread():
            thread.join(timeout=1.5)
        with self._lock:
            self._thread = None
            self._running = False
            self._hwnd = 0
            self._art_lru.clear()


gaming_hud = GamingHudOverlay()
