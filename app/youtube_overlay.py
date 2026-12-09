from __future__ import annotations

import ctypes
import os
import threading
import time
from ctypes import wintypes
from typing import Any, Callable, Optional

# Win32 Styles & Layered Window Constants for True Click-Through Ghost Mode over WebView2
GWL_EXSTYLE = -20
WS_EX_TOPMOST = 0x00000008
WS_EX_TRANSPARENT = 0x00000020
WS_EX_TOOLWINDOW = 0x00000080
WS_EX_APPWINDOW = 0x00040000
WS_EX_LAYERED = 0x00080000
WS_EX_NOACTIVATE = 0x08000000

LWA_ALPHA = 0x00000002

HWND_TOPMOST = ctypes.c_void_p(-1)
SWP_NOSIZE = 0x0001
SWP_NOMOVE = 0x0002
SWP_NOACTIVATE = 0x0010
SWP_FRAMECHANGED = 0x0020
SWP_SHOWWINDOW = 0x0040
SWP_NOOWNERZORDER = 0x0200

SW_HIDE = 0
SW_SHOWNOACTIVATE = 4
SW_SHOW = 5

WM_NCLBUTTONDOWN = 0x00A1
HTCAPTION = 2
HTLEFT = 10
HTRIGHT = 11
HTTOP = 12
HTTOPLEFT = 13
HTTOPRIGHT = 14
HTBOTTOM = 15
HTBOTTOMLEFT = 16
HTBOTTOMRIGHT = 17

# Overlay geometry defaults & presets (16:9 video area)
OVERLAY_HEADER_HEIGHT = 28
OVERLAY_BORDER_PAD = 4
OVERLAY_MIN_W = 280
OVERLAY_MIN_H = 158
OVERLAY_MAX_W = 1920
OVERLAY_MAX_H = 1080
OVERLAY_DEFAULT_W = 512
OVERLAY_DEFAULT_H = 288
OVERLAY_DEFAULT_OPACITY = 95
OVERLAY_CORNER_MARGIN = 24

OVERLAY_PRESETS: dict[str, tuple[int, int]] = {
    "small": (384, 216),
    "medium": (512, 288),
    "large": (640, 360),
}

VALID_OVERLAY_CORNERS = ("top-left", "top-right", "bottom-left", "bottom-right")
OPACITY_QUICK_STEPS = (50, 75, 90, 100)


def clamp_overlay_size(width: Any, height: Any) -> tuple[int, int]:
    try:
        w = int(round(float(width)))
    except Exception:
        w = OVERLAY_DEFAULT_W
    try:
        h = int(round(float(height)))
    except Exception:
        h = OVERLAY_DEFAULT_H
    return (
        max(OVERLAY_MIN_W, min(OVERLAY_MAX_W, w)),
        max(OVERLAY_MIN_H, min(OVERLAY_MAX_H, h)),
    )


def clamp_overlay_opacity(opacity: Any) -> int:
    try:
        val = int(round(float(opacity)))
    except Exception:
        val = OVERLAY_DEFAULT_OPACITY
    return max(30, min(100, val))


def opacity_to_alpha_byte(opacity_pct: int) -> int:
    pct = clamp_overlay_opacity(opacity_pct)
    return max(76, min(255, int(round((pct / 100.0) * 255.0))))


def _build_win32_user32():
    """Return a dedicated ctypes user32 handle with explicit 64-bit safe prototypes."""
    u32 = ctypes.WinDLL("user32", use_last_error=True)
    is_64 = ctypes.sizeof(ctypes.c_void_p) == 8
    ptr_t = ctypes.c_ssize_t

    if is_64 and hasattr(u32, "GetWindowLongPtrW") and hasattr(u32, "SetWindowLongPtrW"):
        u32.GetWindowLongPtrW.argtypes = [wintypes.HWND, ctypes.c_int]
        u32.GetWindowLongPtrW.restype = ptr_t
        u32.SetWindowLongPtrW.argtypes = [wintypes.HWND, ctypes.c_int, ptr_t]
        u32.SetWindowLongPtrW.restype = ptr_t
    else:
        u32.GetWindowLongW.argtypes = [wintypes.HWND, ctypes.c_int]
        u32.GetWindowLongW.restype = ctypes.c_long
        u32.SetWindowLongW.argtypes = [wintypes.HWND, ctypes.c_int, ctypes.c_long]
        u32.SetWindowLongW.restype = ctypes.c_long

    u32.SetLayeredWindowAttributes.argtypes = [
        wintypes.HWND,
        wintypes.COLORREF,
        ctypes.c_ubyte,
        wintypes.DWORD,
    ]
    u32.SetLayeredWindowAttributes.restype = wintypes.BOOL

    u32.SetWindowPos.argtypes = [
        wintypes.HWND,
        ctypes.c_void_p,
        ctypes.c_int,
        ctypes.c_int,
        ctypes.c_int,
        ctypes.c_int,
        wintypes.UINT,
    ]
    u32.SetWindowPos.restype = wintypes.BOOL

    u32.ShowWindow.argtypes = [wintypes.HWND, ctypes.c_int]
    u32.ShowWindow.restype = wintypes.BOOL

    u32.ReleaseCapture.argtypes = []
    u32.ReleaseCapture.restype = wintypes.BOOL

    u32.SendMessageW.argtypes = [wintypes.HWND, wintypes.UINT, ctypes.c_size_t, ctypes.c_ssize_t]
    u32.SendMessageW.restype = ctypes.c_ssize_t

    u32.GetAsyncKeyState.argtypes = [ctypes.c_int]
    u32.GetAsyncKeyState.restype = ctypes.c_short
    return u32


_USER32_CACHE: Any = None


def _get_user32():
    global _USER32_CACHE
    if _USER32_CACHE is None:
        _USER32_CACHE = _build_win32_user32()
    return _USER32_CACHE


def get_window_ex_style(hwnd: int) -> int:
    if os.name != "nt" or not hwnd:
        return 0
    u32 = _get_user32()
    if ctypes.sizeof(ctypes.c_void_p) == 8 and hasattr(u32, "GetWindowLongPtrW"):
        return int(u32.GetWindowLongPtrW(wintypes.HWND(hwnd), GWL_EXSTYLE))
    return int(u32.GetWindowLongW(wintypes.HWND(hwnd), GWL_EXSTYLE))


def apply_ghost_window_styles(hwnd: int, locked: bool, opacity_pct: int) -> int:
    """Apply Win32 TopMost + Layered + optional Ghost Click-Through styles on an HWND.

    CRITICAL for WebView2 Click-Through on Windows:
    - Locked (Ghost): WS_EX_TOPMOST | WS_EX_TOOLWINDOW | WS_EX_LAYERED | WS_EX_TRANSPARENT | WS_EX_NOACTIVATE
      AND SetLayeredWindowAttributes(hwnd, 0, alpha_byte, LWA_ALPHA) MUST be invoked so DWM
      routes all mouse/wheel/click events through the child WebView2 Chrome_WidgetWin surface.
    - Unlocked (Edit): strips WS_EX_TRANSPARENT & WS_EX_NOACTIVATE, keeping WS_EX_TOPMOST | WS_EX_TOOLWINDOW | WS_EX_LAYERED.
    Returns the final applied GWL_EXSTYLE bitmask.
    """
    if os.name != "nt" or not hwnd:
        return 0
    u32 = _get_user32()
    is_64 = ctypes.sizeof(ctypes.c_void_p) == 8 and hasattr(u32, "SetWindowLongPtrW")

    cur_ex = get_window_ex_style(hwnd)
    base_ex = (cur_ex & ~WS_EX_APPWINDOW) | WS_EX_TOPMOST | WS_EX_TOOLWINDOW | WS_EX_LAYERED
    if locked:
        next_ex = base_ex | WS_EX_TRANSPARENT | WS_EX_NOACTIVATE
    else:
        next_ex = base_ex & ~(WS_EX_TRANSPARENT | WS_EX_NOACTIVATE)

    if is_64:
        u32.SetWindowLongPtrW(wintypes.HWND(hwnd), GWL_EXSTYLE, next_ex)
    else:
        u32.SetWindowLongW(wintypes.HWND(hwnd), GWL_EXSTYLE, next_ex)

    alpha_b = opacity_to_alpha_byte(opacity_pct)
    u32.SetLayeredWindowAttributes(wintypes.HWND(hwnd), 0, ctypes.c_ubyte(alpha_b), LWA_ALPHA)

    u32.SetWindowPos(
        wintypes.HWND(hwnd),
        HWND_TOPMOST,
        0,
        0,
        0,
        0,
        SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_FRAMECHANGED | SWP_NOOWNERZORDER,
    )
    return get_window_ex_style(hwnd)


def _apply_dwm_rounding(hwnd: int, round_corners: bool = True) -> None:
    if os.name != "nt" or not hwnd:
        return
    try:
        # DWMWA_WINDOW_CORNER_PREFERENCE = 33 (2 = DWMWCP_ROUND, 1 = DWMWCP_DONOTROUND)
        pref = ctypes.c_int(2 if round_corners else 1)
        ctypes.windll.dwmapi.DwmSetWindowAttribute(
            ctypes.c_void_p(hwnd),
            33,
            ctypes.byref(pref),
            ctypes.sizeof(pref),
        )
    except Exception:
        pass


def compute_corner_position(
    corner: str,
    work_rect: tuple[int, int, int, int],
    outer_w: int,
    outer_h: int,
    margin: int = OVERLAY_CORNER_MARGIN,
) -> tuple[int, int]:
    """Compute top-left (x, y) inside a monitor WorkingArea (left, top, right, bottom) for a named corner."""
    left, top, right, bottom = work_rect
    c = (corner or "bottom-right").strip().lower()
    if c == "top-left":
        x = left + margin
        y = top + margin
    elif c == "top-right":
        x = right - outer_w - margin
        y = top + margin
    elif c == "bottom-left":
        x = left + margin
        y = bottom - outer_h - margin
    else:  # bottom-right
        x = right - outer_w - margin
        y = bottom - outer_h - margin

    x = max(left, min(x, max(left, right - outer_w)))
    y = max(top, min(y, max(top, bottom - outer_h)))
    return int(x), int(y)


def is_rect_visible_on_screens(
    x: int,
    y: int,
    w: int,
    h: int,
    work_rects: list[tuple[int, int, int, int]],
) -> bool:
    """Return True if at least 80x60px of (x, y, w, h) lies within any connected monitor working area."""
    if not work_rects:
        return True
    rx1, ry1, rx2, ry2 = x, y, x + w, y + h
    min_w = min(80, max(20, w // 2))
    min_h = min(60, max(20, h // 2))
    for left, top, right, bottom in work_rects:
        ix = min(rx2, right) - max(rx1, left)
        iy = min(ry2, bottom) - max(ry1, top)
        if ix >= min_w and iy >= min_h:
            return True
    return False


class YouTubeOverlayWindow:
    """Frameless Always-On-Top WinForms host for YouTube Pop-Out Overlay with True Ghost Mode.

    IMPORTANT:
    - MUST be created and interacted with ONLY on the shared WinForms STA UI thread
      (same STA thread as Aura Music's main Form and the YouTube Child WebView2).
    - NEVER owns a second WebView2 instance: temporarily hosts the existing Child WebView2
      via WinForms control reparenting (0 MB extra RAM, zero video reload).
    - Unowned top-level window (Owner = None) so minimizing Aura Music NEVER hides the overlay.
    """

    def __init__(
        self,
        on_dock_requested: Callable[[], None],
        on_lock_toggled: Callable[[bool], None],
        on_config_changed: Callable[[dict[str, Any]], None],
    ) -> None:
        self._on_dock_requested = on_dock_requested
        self._on_lock_toggled = on_lock_toggled
        self._on_config_changed = on_config_changed

        self._form: Any = None
        self._hwnd: int = 0
        self._header_panel: Any = None
        self._title_lbl: Any = None
        self._video_host: Any = None
        self._hosted_wv: Any = None

        self._btn_s: Any = None
        self._btn_m: Any = None
        self._btn_l: Any = None
        self._btn_op_minus: Any = None
        self._btn_op_val: Any = None
        self._btn_op_plus: Any = None
        self._btn_lock: Any = None
        self._btn_dock: Any = None

        # Resize edge panels (visible only in unlocked mode)
        self._edge_strips: list[Any] = []
        self._suppress_layout_events: bool = False
        self._shift_resizing: bool = False
        self._shift_resize_origin: tuple[int, int, int, int, int, int, str] = (0, 0, 0, 0, 0, 0, "")

        # Logical video coordinates & visual state
        self._active: bool = False
        self._locked: bool = True
        self._opacity: int = OVERLAY_DEFAULT_OPACITY
        self._video_w: int = OVERLAY_DEFAULT_W
        self._video_h: int = OVERLAY_DEFAULT_H
        self._video_x: Optional[int] = None
        self._video_y: Optional[int] = None
        self._title_text: str = "YouTube Pop-Out"
        self._accent_rgb: tuple[int, int, int] = (16, 185, 129)

    # ------------------------------------------------------------------
    # Geometry helpers (UI Thread)
    # ------------------------------------------------------------------
    def _get_all_work_rects_on_ui(self) -> list[tuple[int, int, int, int]]:
        try:
            import System.Windows.Forms as WinForms  # type: ignore

            rects: list[tuple[int, int, int, int]] = []
            for scr in WinForms.Screen.AllScreens:
                wa = scr.WorkingArea
                rects.append((int(wa.Left), int(wa.Top), int(wa.Right), int(wa.Bottom)))
            return rects
        except Exception:
            return [(0, 0, 1920, 1040)]

    def _get_active_work_rect_on_ui(self, ref_form: Any = None) -> tuple[int, int, int, int]:
        try:
            import System.Drawing as Drawing  # type: ignore
            import System.Windows.Forms as WinForms  # type: ignore

            scr = None
            if self._form is not None and not getattr(self._form, "IsDisposed", False) and self._active:
                scr = WinForms.Screen.FromControl(self._form)
            elif self._video_x is not None and self._video_y is not None:
                scr = WinForms.Screen.FromPoint(Drawing.Point(int(self._video_x + 20), int(self._video_y + 20)))
            elif ref_form is not None and not getattr(ref_form, "IsDisposed", False):
                scr = WinForms.Screen.FromControl(ref_form)
            if scr is None:
                scr = WinForms.Screen.PrimaryScreen
            wa = scr.WorkingArea
            return (int(wa.Left), int(wa.Top), int(wa.Right), int(wa.Bottom))
        except Exception:
            return (0, 0, 1920, 1040)

    def _outer_metrics(self, locked: bool) -> tuple[int, int, int, int]:
        """Return (pad_left, pad_top, pad_right, pad_bottom) around the video rect."""
        if locked:
            return (0, 0, 0, 0)
        return (
            OVERLAY_BORDER_PAD,
            OVERLAY_BORDER_PAD + OVERLAY_HEADER_HEIGHT,
            OVERLAY_BORDER_PAD,
            OVERLAY_BORDER_PAD,
        )

    def _compute_outer_bounds(self, locked: bool, ref_form: Any = None) -> tuple[int, int, int, int]:
        pl, pt, pr, pb = self._outer_metrics(locked)
        outer_w = self._video_w + pl + pr
        outer_h = self._video_h + pt + pb

        work_rects = self._get_all_work_rects_on_ui()
        if self._video_x is None or self._video_y is None or not is_rect_visible_on_screens(
            self._video_x, self._video_y, self._video_w, self._video_h, work_rects
        ):
            wa = self._get_active_work_rect_on_ui(ref_form)
            vx, vy = compute_corner_position("bottom-right", wa, self._video_w, self._video_h)
            self._video_x = vx
            self._video_y = vy

        # Anchor video at (video_x, video_y) so Lock <-> Unlock never jumps the video content!
        ox = int(self._video_x - pl)
        oy = int(self._video_y - pt)

        # Keep unlocked header bar reachable inside monitor working area
        wa = self._get_active_work_rect_on_ui(ref_form)
        if not locked:
            if oy < wa[1]:
                oy = wa[1]
            if ox < wa[0]:
                ox = wa[0]
            if ox + outer_w > wa[2]:
                ox = max(wa[0], wa[2] - outer_w)
            if oy + outer_h > wa[3]:
                oy = max(wa[1], wa[3] - outer_h)

        return (ox, oy, outer_w, outer_h)

    # ------------------------------------------------------------------
    # Lazy WinForms Creation (UI Thread)
    # ------------------------------------------------------------------
    def _ensure_form_on_ui(self) -> Any:
        if self._form is not None and not getattr(self._form, "IsDisposed", False):
            return self._form

        import System.Drawing as Drawing  # type: ignore
        import System.Windows.Forms as WinForms  # type: ignore

        bg_obsidian = Drawing.Color.FromArgb(255, 7, 11, 18)
        bg_bar = Drawing.Color.FromArgb(255, 11, 16, 26)
        fg_primary = Drawing.Color.FromArgb(255, 241, 245, 249)
        fg_muted = Drawing.Color.FromArgb(255, 148, 163, 184)
        ar, ag, ab = self._accent_rgb
        col_accent = Drawing.Color.FromArgb(255, ar, ag, ab)
        col_btn_bg = Drawing.Color.FromArgb(255, 20, 28, 44)
        col_btn_hover = Drawing.Color.FromArgb(255, 32, 46, 70)

        form = WinForms.Form()
        form.Text = "Aura YouTube Overlay"
        form.FormBorderStyle = getattr(WinForms.FormBorderStyle, "None")
        form.StartPosition = WinForms.FormStartPosition.Manual
        form.TopMost = True
        form.ShowInTaskbar = False
        form.BackColor = bg_obsidian
        form.MinimumSize = Drawing.Size(OVERLAY_MIN_W, OVERLAY_MIN_H)
        form.KeyPreview = False

        # Paint subtle 1px Emerald border around unlocked frame
        def _on_form_paint(sender: Any, e: Any) -> None:
            if self._locked:
                return
            try:
                r, g, b = self._accent_rgb
                pen = Drawing.Pen(Drawing.Color.FromArgb(190, r, g, b), 1.0)
                try:
                    e.Graphics.DrawRectangle(pen, 0, 0, max(1, form.Width - 1), max(1, form.Height - 1))
                finally:
                    pen.Dispose()
            except Exception:
                pass

        form.Paint += _on_form_paint

        # Native compact 28px header bar (shown ONLY in unlocked mode)
        header = WinForms.Panel()
        header.BackColor = bg_bar
        header.Height = OVERLAY_HEADER_HEIGHT
        header.Visible = False

        def _make_flat_btn(
            text: str,
            width: int,
            on_click: Callable[[], None],
            fg: Any = fg_primary,
            bg: Any = col_btn_bg,
            tooltip_txt: str = "",
        ) -> Any:
            btn = WinForms.Button()
            btn.Text = text
            btn.Width = width
            btn.Height = 20
            btn.FlatStyle = WinForms.FlatStyle.Flat
            btn.FlatAppearance.BorderSize = 1
            btn.FlatAppearance.BorderColor = Drawing.Color.FromArgb(255, 36, 48, 68)
            btn.FlatAppearance.MouseOverBackColor = col_btn_hover
            btn.BackColor = bg
            btn.ForeColor = fg
            btn.Font = Drawing.Font("Segoe UI", 7.5, Drawing.FontStyle.Bold)
            btn.TabStop = False
            btn.Cursor = WinForms.Cursors.Hand
            btn.Padding = WinForms.Padding(0)
            btn.Margin = WinForms.Padding(0)
            btn.Click += lambda _s, _a: on_click()
            return btn

        # Drag title label
        title_lbl = WinForms.Label()
        title_lbl.Text = "● YouTube Pop-Out"
        title_lbl.ForeColor = fg_muted
        title_lbl.BackColor = bg_bar
        title_lbl.Font = Drawing.Font("Segoe UI Semibold", 8.0)
        title_lbl.TextAlign = Drawing.ContentAlignment.MiddleLeft
        title_lbl.AutoEllipsis = True
        title_lbl.Cursor = WinForms.Cursors.SizeAll

        def _start_drag(_s: Any, args: Any) -> None:
            if self._locked:
                return
            try:
                if args.Button == WinForms.MouseButtons.Left and self._hwnd:
                    u32 = _get_user32()
                    u32.ReleaseCapture()
                    u32.SendMessageW(wintypes.HWND(self._hwnd), WM_NCLBUTTONDOWN, HTCAPTION, 0)
            except Exception:
                pass

        header.MouseDown += _start_drag
        title_lbl.MouseDown += _start_drag

        # Buttons on header bar: S, M, L, -, 95%, +, Lock Ghost, Dock
        btn_s = _make_flat_btn("S", 22, lambda: self.apply_preset_on_ui("small"))
        btn_m = _make_flat_btn("M", 24, lambda: self.apply_preset_on_ui("medium"))
        btn_l = _make_flat_btn("L", 22, lambda: self.apply_preset_on_ui("large"))
        btn_op_minus = _make_flat_btn("-", 19, lambda: self.step_opacity_on_ui(-10))
        btn_op_val = _make_flat_btn(f"{self._opacity}%", 38, self._cycle_opacity_on_ui, fg=fg_muted)
        btn_op_plus = _make_flat_btn("+", 19, lambda: self.step_opacity_on_ui(10))
        btn_lock = _make_flat_btn(
            "Ghost",
            48,
            lambda: self._on_lock_toggled(True),
            fg=Drawing.Color.FromArgb(255, 6, 20, 14),
            bg=col_accent,
        )
        btn_dock = _make_flat_btn("Dock", 42, self._on_dock_requested)

        for ctrl in (title_lbl, btn_s, btn_m, btn_l, btn_op_minus, btn_op_val, btn_op_plus, btn_lock, btn_dock):
            header.Controls.Add(ctrl)

        # Video container panel (hosts the reparented WebView2)
        video_host = WinForms.Panel()
        video_host.BackColor = Drawing.Color.Black
        video_host.Margin = WinForms.Padding(0)
        video_host.Padding = WinForms.Padding(0)

        # 4px invisible resize strips (Left, Right, Top, Bottom + 4 Corners) shown ONLY when unlocked
        edge_specs = [
            ("left", HTLEFT, WinForms.Cursors.SizeWE),
            ("right", HTRIGHT, WinForms.Cursors.SizeWE),
            ("top", HTTOP, WinForms.Cursors.SizeNS),
            ("bottom", HTBOTTOM, WinForms.Cursors.SizeNS),
            ("tl", HTTOPLEFT, WinForms.Cursors.SizeNWSE),
            ("tr", HTTOPRIGHT, WinForms.Cursors.SizeNESW),
            ("bl", HTBOTTOMLEFT, WinForms.Cursors.SizeNESW),
            ("br", HTBOTTOMRIGHT, WinForms.Cursors.SizeNWSE),
        ]
        edge_strips: list[tuple[str, Any]] = []
        for edge_name, ht_code, cursor in edge_specs:
            strip = WinForms.Panel()
            strip.BackColor = bg_obsidian
            strip.Cursor = cursor
            strip.Visible = False

            def _make_edge_handlers(ename: str, ht: int, panel_ref: Any):
                def _md(_s: Any, args: Any) -> None:
                    if self._locked or args.Button != WinForms.MouseButtons.Left:
                        return
                    try:
                        # Check Shift key for smooth 16:9 locked-ratio resize
                        is_shift = bool((WinForms.Control.ModifierKeys & WinForms.Keys.Shift) == WinForms.Keys.Shift)
                        if is_shift and ename in ("br", "bl", "tr", "tl", "right", "left", "bottom", "top"):
                            pos = WinForms.Cursor.Position
                            b = form.Bounds
                            self._shift_resizing = True
                            self._shift_resize_origin = (
                                int(pos.X),
                                int(pos.Y),
                                int(b.X),
                                int(b.Y),
                                int(b.Width),
                                int(b.Height),
                                ename,
                            )
                            panel_ref.Capture = True
                            return
                        if self._hwnd:
                            u32 = _get_user32()
                            u32.ReleaseCapture()
                            u32.SendMessageW(wintypes.HWND(self._hwnd), WM_NCLBUTTONDOWN, ht, 0)
                    except Exception:
                        pass

                def _mm(_s: Any, args: Any) -> None:
                    if not self._shift_resizing:
                        return
                    try:
                        pos = WinForms.Cursor.Position
                        sx, sy, ox, oy, ow, oh, en = self._shift_resize_origin
                        dx = int(pos.X) - sx
                        dy = int(pos.Y) - sy
                        pl, pt, pr, pb = self._outer_metrics(False)
                        orig_vw = max(OVERLAY_MIN_W, ow - pl - pr)
                        if "left" in en or en in ("tl", "bl"):
                            new_vw = max(OVERLAY_MIN_W, min(OVERLAY_MAX_W, orig_vw - dx))
                        elif "right" in en or en in ("tr", "br"):
                            new_vw = max(OVERLAY_MIN_W, min(OVERLAY_MAX_W, orig_vw + dx))
                        else:
                            orig_vh = max(OVERLAY_MIN_H, oh - pt - pb)
                            delta_h = -dy if en == "top" else dy
                            new_vh = max(OVERLAY_MIN_H, min(OVERLAY_MAX_H, orig_vh + delta_h))
                            new_vw = max(OVERLAY_MIN_W, min(OVERLAY_MAX_W, int(round(new_vh * 16.0 / 9.0))))
                        new_vh = max(OVERLAY_MIN_H, min(OVERLAY_MAX_H, int(round(new_vw * 9.0 / 16.0))))
                        new_ow = new_vw + pl + pr
                        new_oh = new_vh + pt + pb
                        new_ox = (ox + ow - new_ow) if (en in ("left", "tl", "bl")) else ox
                        new_oy = (oy + oh - new_oh) if (en in ("top", "tl", "tr")) else oy
                        form.Bounds = Drawing.Rectangle(new_ox, new_oy, new_ow, new_oh)
                    except Exception:
                        pass

                def _mu(_s: Any, args: Any) -> None:
                    if self._shift_resizing:
                        self._shift_resizing = False
                        try:
                            panel_ref.Capture = False
                        except Exception:
                            pass
                        self._capture_and_notify_geometry_on_ui()

                return _md, _mm, _mu

            md_h, mm_h, mu_h = _make_edge_handlers(edge_name, ht_code, strip)
            strip.MouseDown += md_h
            strip.MouseMove += mm_h
            strip.MouseUp += mu_h
            form.Controls.Add(strip)
            edge_strips.append((edge_name, strip))

        form.Controls.Add(header)
        form.Controls.Add(video_host)

        # Keep layout synced on live resize & persist once drag/resize ends
        form.Resize += self._on_form_resize
        form.ResizeEnd += self._on_form_resize_end
        form.FormClosing += self._on_form_closing

        self._form = form
        self._header_panel = header
        self._title_lbl = title_lbl
        self._video_host = video_host
        self._btn_s = btn_s
        self._btn_m = btn_m
        self._btn_l = btn_l
        self._btn_op_minus = btn_op_minus
        self._btn_op_val = btn_op_val
        self._btn_op_plus = btn_op_plus
        self._btn_lock = btn_lock
        self._btn_dock = btn_dock
        self._edge_strips = edge_strips

        # Force native HWND creation off-screen before first show so Win32 styles apply cleanly
        _ = form.Handle
        self._hwnd = int(form.Handle.ToInt64())
        _apply_dwm_rounding(self._hwnd, round_corners=True)
        return form

    def _layout_children_on_ui(self) -> None:
        form = self._form
        if form is None or getattr(form, "IsDisposed", False):
            return
        import System.Drawing as Drawing  # type: ignore

        cw = max(1, int(form.ClientSize.Width))
        ch = max(1, int(form.ClientSize.Height))
        locked = self._locked
        pl, pt, pr, pb = self._outer_metrics(locked)

        # Header bar
        if self._header_panel is not None:
            self._header_panel.Visible = not locked
            if not locked:
                hx = pl
                hy = OVERLAY_BORDER_PAD
                hw = max(10, cw - pl - pr)
                self._header_panel.Bounds = Drawing.Rectangle(hx, hy, hw, OVERLAY_HEADER_HEIGHT)
                self._layout_header_buttons_on_ui(hw)

        # Video host fills exact interior (100% of form when locked!)
        vx = pl
        vy = pt
        vw = max(1, cw - pl - pr)
        vh = max(1, ch - pt - pb)
        if self._video_host is not None:
            self._video_host.Bounds = Drawing.Rectangle(vx, vy, vw, vh)

        # Ensure hosted WebView2 fills video_host completely
        wv = self._hosted_wv
        if wv is not None and not getattr(wv, "IsDisposed", False):
            try:
                rect = Drawing.Rectangle(0, 0, vw, vh)
                if wv.Bounds != rect:
                    wv.Bounds = rect
            except Exception:
                pass

        # Position 4px edge + 10px corner resize strips when unlocked
        pad = OVERLAY_BORDER_PAD
        csz = 10
        for edge_name, strip in self._edge_strips:
            strip.Visible = not locked
            if locked:
                continue
            if edge_name == "left":
                strip.Bounds = Drawing.Rectangle(0, csz, pad, max(1, ch - csz * 2))
            elif edge_name == "right":
                strip.Bounds = Drawing.Rectangle(max(0, cw - pad), csz, pad, max(1, ch - csz * 2))
            elif edge_name == "top":
                strip.Bounds = Drawing.Rectangle(csz, 0, max(1, cw - csz * 2), pad)
            elif edge_name == "bottom":
                strip.Bounds = Drawing.Rectangle(csz, max(0, ch - pad), max(1, cw - csz * 2), pad)
            elif edge_name == "tl":
                strip.Bounds = Drawing.Rectangle(0, 0, csz, csz)
            elif edge_name == "tr":
                strip.Bounds = Drawing.Rectangle(max(0, cw - csz), 0, csz, csz)
            elif edge_name == "bl":
                strip.Bounds = Drawing.Rectangle(0, max(0, ch - csz), csz, csz)
            elif edge_name == "br":
                strip.Bounds = Drawing.Rectangle(max(0, cw - csz), max(0, ch - csz), csz, csz)
            strip.BringToFront()

        try:
            form.Invalidate()
        except Exception:
            pass

    def _layout_header_buttons_on_ui(self, hw: int) -> None:
        import System.Drawing as Drawing  # type: ignore

        y = max(2, (OVERLAY_HEADER_HEIGHT - 20) // 2)
        gap = 3
        right_x = hw - 4

        # Place right-to-left: Dock, Ghost, +, %, -, L, M, S
        ordered = [
            self._btn_dock,
            self._btn_lock,
            self._btn_op_plus,
            self._btn_op_val,
            self._btn_op_minus,
            self._btn_l,
            self._btn_m,
            self._btn_s,
        ]
        # Hide S/M/L or +/- if window is very narrow (~280px) so Ghost & Dock always fit cleanly
        compact = hw < 340
        for btn in ordered:
            if btn is None:
                continue
            if compact and btn in (self._btn_s, self._btn_m, self._btn_l, self._btn_op_minus, self._btn_op_plus):
                btn.Visible = False
                continue
            btn.Visible = True
            bw = int(btn.Width)
            right_x -= bw
            btn.Location = Drawing.Point(max(4, right_x), y)
            right_x -= gap

        if self._title_lbl is not None:
            title_w = max(0, right_x - 8)
            self._title_lbl.Visible = title_w >= 46
            self._title_lbl.Bounds = Drawing.Rectangle(6, 2, title_w, OVERLAY_HEADER_HEIGHT - 4)
            self._title_lbl.Text = f"● {self._title_text}"

        self._refresh_header_styles_on_ui()

    def _refresh_header_styles_on_ui(self) -> None:
        try:
            import System.Drawing as Drawing  # type: ignore

            ar, ag, ab = self._accent_rgb
            col_accent = Drawing.Color.FromArgb(255, ar, ag, ab)
            col_dark_txt = Drawing.Color.FromArgb(255, 6, 18, 12)
            col_btn_bg = Drawing.Color.FromArgb(255, 20, 28, 44)
            col_btn_fg = Drawing.Color.FromArgb(255, 226, 232, 240)

            if self._btn_op_val is not None:
                self._btn_op_val.Text = f"{self._opacity}%"
            if self._btn_lock is not None:
                self._btn_lock.BackColor = col_accent
                self._btn_lock.ForeColor = col_dark_txt

            preset_map = (
                ("small", self._btn_s),
                ("medium", self._btn_m),
                ("large", self._btn_l),
            )
            for pname, btn in preset_map:
                if btn is None:
                    continue
                pw, ph = OVERLAY_PRESETS[pname]
                active = abs(self._video_w - pw) <= 6 and abs(self._video_h - ph) <= 6
                btn.BackColor = Drawing.Color.FromArgb(255, max(8, ar // 4), max(16, ag // 3), max(14, ab // 3)) if active else col_btn_bg
                btn.ForeColor = col_accent if active else col_btn_fg
                btn.FlatAppearance.BorderColor = col_accent if active else Drawing.Color.FromArgb(255, 36, 48, 68)
        except Exception:
            pass

    def _on_form_resize(self, sender: Any, args: Any) -> None:
        if self._suppress_layout_events:
            return
        self._layout_children_on_ui()

    def _on_form_resize_end(self, sender: Any, args: Any) -> None:
        if self._suppress_layout_events or not self._active:
            return
        self._capture_and_notify_geometry_on_ui()

    def _capture_and_notify_geometry_on_ui(self) -> None:
        form = self._form
        if form is None or getattr(form, "IsDisposed", False):
            return
        try:
            pl, pt, pr, pb = self._outer_metrics(self._locked)
            b = form.Bounds
            self._video_x = int(b.X) + pl
            self._video_y = int(b.Y) + pt
            self._video_w, self._video_h = clamp_overlay_size(int(b.Width) - pl - pr, int(b.Height) - pt - pb)
            self._refresh_header_styles_on_ui()
            self._on_config_changed(self.get_geometry_dict())
        except Exception:
            pass

    def _on_form_closing(self, sender: Any, args: Any) -> None:
        # Never destroy the overlay Form while it still hosts WebView2 — dock safely instead!
        if self._hosted_wv is not None:
            try:
                args.Cancel = True
            except Exception:
                pass
            try:
                self._on_dock_requested()
            except Exception:
                pass

    # ------------------------------------------------------------------
    # Public UI-Thread Lifecycle & Controls
    # ------------------------------------------------------------------
    def load_saved_config(self, cfg: dict[str, Any]) -> None:
        if not isinstance(cfg, dict):
            return
        if "yt_overlay_locked" in cfg and cfg["yt_overlay_locked"] is not None:
            self._locked = bool(cfg["yt_overlay_locked"])
        if "yt_overlay_opacity" in cfg and cfg["yt_overlay_opacity"] is not None:
            self._opacity = clamp_overlay_opacity(cfg["yt_overlay_opacity"])
        if "yt_overlay_width" in cfg or "yt_overlay_height" in cfg:
            w = cfg.get("yt_overlay_width", self._video_w)
            h = cfg.get("yt_overlay_height", self._video_h)
            self._video_w, self._video_h = clamp_overlay_size(w, h)
        if "yt_overlay_x" in cfg:
            xv = cfg.get("yt_overlay_x")
            self._video_x = int(xv) if xv is not None else None
        if "yt_overlay_y" in cfg:
            yv = cfg.get("yt_overlay_y")
            self._video_y = int(yv) if yv is not None else None

    def set_title_on_ui(self, title: str) -> None:
        clean = (title or "YouTube Pop-Out").strip()
        if len(clean) > 48:
            clean = clean[:47] + "…"
        self._title_text = clean or "YouTube Pop-Out"
        if self._title_lbl is not None and not getattr(self._title_lbl, "IsDisposed", False):
            try:
                self._title_lbl.Text = f"● {self._title_text}"
            except Exception:
                pass

    def set_accent_rgb_on_ui(self, accent_rgb: str) -> None:
        try:
            parts = [int(p.strip()) for p in str(accent_rgb or "").split(",")]
            if len(parts) == 3:
                self._accent_rgb = (
                    max(0, min(255, parts[0])),
                    max(0, min(255, parts[1])),
                    max(0, min(255, parts[2])),
                )
                if self._form is not None and not getattr(self._form, "IsDisposed", False):
                    self._refresh_header_styles_on_ui()
                    self._form.Invalidate()
        except Exception:
            pass

    def show_with_webview_on_ui(
        self,
        wv: Any,
        ref_form: Any = None,
        locked: Optional[bool] = None,
    ) -> dict[str, Any]:
        """Reparent existing Child WebView2 into YouTubeOverlayForm (0 MB extra RAM, zero reload)."""
        import System.Drawing as Drawing  # type: ignore
        import System.Windows.Forms as WinForms  # type: ignore

        form = self._ensure_form_on_ui()
        if locked is not None:
            self._locked = bool(locked)

        ox, oy, ow, oh = self._compute_outer_bounds(self._locked, ref_form=ref_form)

        self._suppress_layout_events = True
        try:
            form.Bounds = Drawing.Rectangle(ox, oy, ow, oh)
            self._hosted_wv = wv
            if wv is not None and not getattr(wv, "IsDisposed", False):
                wv.Dock = getattr(WinForms.DockStyle, "None")
                wv.Anchor = getattr(WinForms.AnchorStyles, "None")
                # Atomic WinForms reparent: Controls.Add moves wv directly without unparenting it!
                if wv.Parent is None or not wv.Parent.Equals(self._video_host):
                    self._video_host.Controls.Add(wv)
                wv.Visible = True
                wv.BringToFront()
            self._active = True
            self._layout_children_on_ui()
        finally:
            self._suppress_layout_events = False

        # Show without stealing focus (critical when triggered from a game via Ctrl+Alt+P!)
        # Note: WinForms' internal `form.Visible` MUST be True so WebView2's OnVisibleChanged keeps rendering.
        # Showing via SW_SHOWNOACTIVATE first with WS_EX_NOACTIVATE already set prevents focus steal,
        # then syncing `form.Visible = True` and re-applying Ghost styles guarantees DWM click-through.
        self._hwnd = int(form.Handle.ToInt64())
        apply_ghost_window_styles(self._hwnd, locked=self._locked, opacity_pct=self._opacity)
        u32 = _get_user32()
        u32.ShowWindow(wintypes.HWND(self._hwnd), SW_SHOWNOACTIVATE if self._locked else SW_SHOW)
        try:
            if not form.Visible:
                form.Visible = True
        except Exception:
            pass
        self._hwnd = int(form.Handle.ToInt64())
        apply_ghost_window_styles(self._hwnd, locked=self._locked, opacity_pct=self._opacity)
        u32.SetWindowPos(
            wintypes.HWND(self._hwnd),
            HWND_TOPMOST,
            ox,
            oy,
            ow,
            oh,
            SWP_NOACTIVATE | SWP_SHOWWINDOW | SWP_NOOWNERZORDER,
        )
        # Re-apply layered + transparent flags after SetWindowPos to guarantee DWM Ghost state
        apply_ghost_window_styles(self._hwnd, locked=self._locked, opacity_pct=self._opacity)

        # Ensure WebView2 matches final interior dimensions and is visible
        if wv is not None and not getattr(wv, "IsDisposed", False):
            try:
                wv.Visible = True
                wv.BringToFront()
            except Exception:
                pass
        self._layout_children_on_ui()
        return self.get_geometry_dict()

    def detach_webview_and_hide_on_ui(self, target_form: Any) -> None:
        """Reparent WebView2 cleanly back into Aura Music's main Form and hide the overlay Form."""
        import System.Windows.Forms as WinForms  # type: ignore

        wv = self._hosted_wv
        self._hosted_wv = None
        self._active = False

        if wv is not None and not getattr(wv, "IsDisposed", False):
            try:
                if target_form is not None and not getattr(target_form, "IsDisposed", False):
                    wv.Dock = getattr(WinForms.DockStyle, "None")
                    wv.Anchor = getattr(WinForms.AnchorStyles, "None")
                    if wv.Parent is None or not wv.Parent.Equals(target_form):
                        target_form.Controls.Add(wv)
                elif self._video_host is not None and not getattr(self._video_host, "IsDisposed", False):
                    self._video_host.Controls.Remove(wv)
            except Exception:
                pass

        if self._form is not None and not getattr(self._form, "IsDisposed", False):
            try:
                if self._hwnd:
                    _get_user32().ShowWindow(wintypes.HWND(self._hwnd), SW_HIDE)
                self._form.Visible = False
            except Exception:
                pass

    def set_locked_on_ui(self, locked: bool, ref_form: Any = None) -> dict[str, Any]:
        import System.Drawing as Drawing  # type: ignore

        self._locked = bool(locked)
        if not self._active or self._form is None or getattr(self._form, "IsDisposed", False):
            return self.get_geometry_dict()

        ox, oy, ow, oh = self._compute_outer_bounds(self._locked, ref_form=ref_form)
        self._suppress_layout_events = True
        try:
            self._form.Bounds = Drawing.Rectangle(ox, oy, ow, oh)
            self._layout_children_on_ui()
        finally:
            self._suppress_layout_events = False

        self._hwnd = int(self._form.Handle.ToInt64())
        apply_ghost_window_styles(self._hwnd, locked=self._locked, opacity_pct=self._opacity)
        _get_user32().SetWindowPos(
            wintypes.HWND(self._hwnd),
            HWND_TOPMOST,
            ox,
            oy,
            ow,
            oh,
            SWP_NOACTIVATE | SWP_NOOWNERZORDER,
        )
        self._layout_children_on_ui()
        return self.get_geometry_dict()

    def apply_config_on_ui(
        self,
        *,
        locked: Optional[bool] = None,
        opacity: Optional[int] = None,
        width: Optional[int] = None,
        height: Optional[int] = None,
        x: Optional[int] = None,
        y: Optional[int] = None,
        preset: Optional[str] = None,
        corner: Optional[str] = None,
        ref_form: Any = None,
    ) -> dict[str, Any]:
        import System.Drawing as Drawing  # type: ignore

        if preset:
            p = str(preset).strip().lower()
            if p in OVERLAY_PRESETS:
                self._video_w, self._video_h = OVERLAY_PRESETS[p]
        if width is not None or height is not None:
            self._video_w, self._video_h = clamp_overlay_size(
                width if width is not None else self._video_w,
                height if height is not None else self._video_h,
            )
        if opacity is not None:
            self._opacity = clamp_overlay_opacity(opacity)
        if locked is not None:
            self._locked = bool(locked)
        if corner and str(corner).strip().lower() in VALID_OVERLAY_CORNERS:
            wa = self._get_active_work_rect_on_ui(ref_form)
            pl, pt, pr, pb = self._outer_metrics(self._locked)
            ow = self._video_w + pl + pr
            oh = self._video_h + pt + pb
            cx, cy = compute_corner_position(str(corner).strip().lower(), wa, ow, oh)
            self._video_x = cx + pl
            self._video_y = cy + pt
        else:
            if x is not None:
                self._video_x = int(x)
            if y is not None:
                self._video_y = int(y)

        if self._active and self._form is not None and not getattr(self._form, "IsDisposed", False):
            ox, oy, ow, oh = self._compute_outer_bounds(self._locked, ref_form=ref_form)
            self._suppress_layout_events = True
            try:
                self._form.Bounds = Drawing.Rectangle(ox, oy, ow, oh)
                self._layout_children_on_ui()
            finally:
                self._suppress_layout_events = False
            self._hwnd = int(self._form.Handle.ToInt64())
            apply_ghost_window_styles(self._hwnd, locked=self._locked, opacity_pct=self._opacity)
            _get_user32().SetWindowPos(
                wintypes.HWND(self._hwnd),
                HWND_TOPMOST,
                ox,
                oy,
                ow,
                oh,
                SWP_NOACTIVATE | SWP_NOOWNERZORDER,
            )
            self._refresh_header_styles_on_ui()

        return self.get_geometry_dict()

    def apply_preset_on_ui(self, preset: str) -> None:
        geo = self.apply_config_on_ui(preset=preset)
        self._on_config_changed(geo)

    def step_opacity_on_ui(self, delta: int) -> None:
        next_op = clamp_overlay_opacity(self._opacity + int(delta))
        geo = self.apply_config_on_ui(opacity=next_op)
        self._on_config_changed(geo)

    def _cycle_opacity_on_ui(self) -> None:
        next_op = OPACITY_QUICK_STEPS[0]
        for st in OPACITY_QUICK_STEPS:
            if st > self._opacity:
                next_op = st
                break
        geo = self.apply_config_on_ui(opacity=next_op)
        self._on_config_changed(geo)

    def get_hwnd(self) -> int:
        return int(self._hwnd or 0)

    def get_geometry_dict(self) -> dict[str, Any]:
        return {
            "popout_active": bool(self._active),
            "overlay_locked": bool(self._locked),
            "overlay_opacity": int(self._opacity),
            "overlay_width": int(self._video_w),
            "overlay_height": int(self._video_h),
            "overlay_x": self._video_x,
            "overlay_y": self._video_y,
        }

    def dispose_on_ui(self, target_form: Any = None) -> None:
        """Detach WebView2 cleanly and dispose the overlay Form on app shutdown."""
        self.detach_webview_and_hide_on_ui(target_form)
        form = self._form
        self._form = None
        self._hwnd = 0
        self._edge_strips = []
        if form is not None and not getattr(form, "IsDisposed", False):
            try:
                form.FormClosing -= self._on_form_closing
            except Exception:
                pass
            try:
                form.Dispose()
            except Exception:
                pass
