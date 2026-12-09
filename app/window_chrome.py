from __future__ import annotations

import ctypes
import os
from typing import Any, Callable, Optional


class WindowChromeController:
    """Native Windows 10/11 frameless window controller for pywebview (WinForms + Edge WebView2)."""

    def __init__(self) -> None:
        self._form: Any = None
        self._hwnd: int = 0
        self._maximized: bool = False
        self._fullscreen: bool = False
        self._pre_fs_bounds: tuple[int, int, int, int] = (100, 100, 1360, 860)
        self._cached_bounds: tuple[int, int, int, int] = (100, 100, 1360, 860)
        self._on_state_change: Optional[Callable[[dict[str, bool]], None]] = None

    def attach(self, form: Any, on_state_change: Optional[Callable[[dict[str, bool]], None]] = None) -> None:
        if os.name != "nt" or form is None:
            return
        try:
            if getattr(form, "IsDisposed", False):
                return
            if getattr(form, "InvokeRequired", False):
                import System  # type: ignore
                form.BeginInvoke(System.Action(lambda: self.attach(form, on_state_change)))
                return

            self._form = form
            self._hwnd = int(form.Handle.ToInt64())
            self._on_state_change = on_state_change

            # Enable native taskbar click-to-minimize and Win+Arrow Aero Snap styles on frameless Form
            user32 = ctypes.windll.user32
            GWL_STYLE = -16
            WS_MINIMIZEBOX = 0x00020000
            WS_MAXIMIZEBOX = 0x00010000
            WS_SYSMENU = 0x00080000
            cur_style = user32.GetWindowLongW(self._hwnd, GWL_STYLE)
            user32.SetWindowLongW(
                self._hwnd,
                GWL_STYLE,
                cur_style | WS_MINIMIZEBOX | WS_MAXIMIZEBOX | WS_SYSMENU,
            )

            self._sync_maximized_bounds()
            self._apply_corner_rounding(round_corners=True)
            self._cache_bounds()

            form.Resize += self._on_form_resize
            form.Move += self._on_form_move
        except Exception:
            pass

    def _emit_state(self) -> None:
        if self._on_state_change:
            try:
                self._on_state_change(
                    {"maximized": self._maximized, "fullscreen": self._fullscreen}
                )
            except Exception:
                pass

    def _sync_maximized_bounds(self) -> None:
        if not self._form or self._fullscreen:
            return
        try:
            import System.Drawing  # type: ignore
            import System.Windows.Forms as WinForms  # type: ignore

            scr = WinForms.Screen.FromControl(self._form)
            wa = scr.WorkingArea
            sb = scr.Bounds
            self._form.MaximizedBounds = System.Drawing.Rectangle(
                wa.X - sb.X,
                wa.Y - sb.Y,
                wa.Width,
                wa.Height,
            )
        except Exception:
            pass

    def _apply_corner_rounding(self, round_corners: bool) -> None:
        if os.name != "nt" or not self._hwnd:
            return
        try:
            # DWMWA_WINDOW_CORNER_PREFERENCE = 33 (2 = DWMWCP_ROUND, 1 = DWMWCP_DONOTROUND)
            pref = ctypes.c_int(2 if round_corners else 1)
            ctypes.windll.dwmapi.DwmSetWindowAttribute(
                ctypes.c_void_p(self._hwnd),
                33,
                ctypes.byref(pref),
                ctypes.sizeof(pref),
            )
        except Exception:
            pass

    def _cache_bounds(self) -> None:
        if not self._form:
            return
        try:
            b = self._form.Bounds
            self._cached_bounds = (int(b.X), int(b.Y), int(b.Width), int(b.Height))
        except Exception:
            pass

    def _on_form_move(self, sender: Any, args: Any) -> None:
        if not self._fullscreen:
            self._sync_maximized_bounds()
        if not self._maximized and not self._fullscreen:
            self._cache_bounds()

    def _on_form_resize(self, sender: Any, args: Any) -> None:
        if not self._form:
            return
        try:
            import System.Windows.Forms as WinForms  # type: ignore

            is_max = self._form.WindowState == WinForms.FormWindowState.Maximized
            if not is_max and not self._fullscreen and self._form.WindowState == WinForms.FormWindowState.Normal:
                self._cache_bounds()
            if is_max != self._maximized:
                self._maximized = is_max
                self._apply_corner_rounding(round_corners=not (is_max or self._fullscreen))
                self._emit_state()
        except Exception:
            pass

    def get_state(self) -> dict[str, Any]:
        x, y, w, h = self._cached_bounds
        return {
            "attached": bool(self._form is not None),
            "maximized": self._maximized,
            "fullscreen": self._fullscreen,
            "bounds": {"x": x, "y": y, "w": w, "h": h},
        }

    def minimize(self) -> None:
        if not self._form:
            return
        try:
            import System  # type: ignore
            import System.Windows.Forms as WinForms  # type: ignore

            def _do() -> None:
                if not getattr(self._form, "IsDisposed", False):
                    self._form.WindowState = WinForms.FormWindowState.Minimized

            self._form.BeginInvoke(System.Action(_do))
        except Exception:
            pass

    def toggle_maximize(self) -> None:
        if not self._form:
            return
        try:
            import System  # type: ignore
            import System.Windows.Forms as WinForms  # type: ignore

            def _do() -> None:
                if getattr(self._form, "IsDisposed", False):
                    return
                if self._fullscreen:
                    self._exit_fullscreen_on_ui()
                    return
                self._sync_maximized_bounds()
                if self._form.WindowState == WinForms.FormWindowState.Maximized:
                    self._form.WindowState = WinForms.FormWindowState.Normal
                else:
                    self._form.WindowState = WinForms.FormWindowState.Maximized

            self._form.BeginInvoke(System.Action(_do))
        except Exception:
            pass

    def _enter_fullscreen_on_ui(self) -> None:
        import System.Drawing  # type: ignore
        import System.Windows.Forms as WinForms  # type: ignore

        if self._fullscreen or getattr(self._form, "IsDisposed", False):
            return
        self._pre_fs_bounds = self._cached_bounds
        scr = WinForms.Screen.FromControl(self._form)
        sb = scr.Bounds
        self._fullscreen = True
        self._form.WindowState = WinForms.FormWindowState.Normal
        self._form.MaximizedBounds = System.Drawing.Rectangle(0, 0, sb.Width, sb.Height)
        self._form.Bounds = System.Drawing.Rectangle(sb.X, sb.Y, sb.Width, sb.Height)
        self._apply_corner_rounding(round_corners=False)
        self._emit_state()

    def _exit_fullscreen_on_ui(self) -> None:
        import System.Drawing  # type: ignore
        import System.Windows.Forms as WinForms  # type: ignore

        if not self._fullscreen or getattr(self._form, "IsDisposed", False):
            return
        self._fullscreen = False
        self._form.TopMost = False
        self._form.WindowState = WinForms.FormWindowState.Normal
        x, y, w, h = self._pre_fs_bounds
        self._form.Bounds = System.Drawing.Rectangle(x, y, w, h)
        self._sync_maximized_bounds()
        self._apply_corner_rounding(round_corners=True)
        self._emit_state()

    def enter_fullscreen(self) -> None:
        if not self._form:
            return
        try:
            if not getattr(self._form, "InvokeRequired", False):
                self._enter_fullscreen_on_ui()
                return
            import System  # type: ignore

            self._form.BeginInvoke(System.Action(self._enter_fullscreen_on_ui))
        except Exception:
            pass

    def exit_fullscreen(self) -> None:
        if not self._form:
            return
        try:
            if not getattr(self._form, "InvokeRequired", False):
                self._exit_fullscreen_on_ui()
                return
            import System  # type: ignore

            self._form.BeginInvoke(System.Action(self._exit_fullscreen_on_ui))
        except Exception:
            pass

    def toggle_fullscreen(self) -> None:
        if not self._form:
            return
        try:
            import System  # type: ignore

            def _do() -> None:
                if getattr(self._form, "IsDisposed", False):
                    return
                if not self._fullscreen:
                    self._enter_fullscreen_on_ui()
                else:
                    self._exit_fullscreen_on_ui()

            if not getattr(self._form, "InvokeRequired", False):
                _do()
            else:
                self._form.BeginInvoke(System.Action(_do))
        except Exception:
            pass

    def close(self) -> None:
        if not self._form:
            return
        try:
            import System  # type: ignore

            def _do() -> None:
                if not getattr(self._form, "IsDisposed", False):
                    self._form.Close()

            self._form.BeginInvoke(System.Action(_do))
        except Exception:
            pass

    def move_to(self, x: int, y: int, restore_if_max: bool = False) -> None:
        if not self._form or self._fullscreen:
            return
        try:
            import System  # type: ignore
            import System.Drawing  # type: ignore
            import System.Windows.Forms as WinForms  # type: ignore

            def _do() -> None:
                if getattr(self._form, "IsDisposed", False):
                    return
                if restore_if_max and self._form.WindowState == WinForms.FormWindowState.Maximized:
                    self._form.WindowState = WinForms.FormWindowState.Normal
                self._form.Location = System.Drawing.Point(int(x), int(y))
                b = self._form.Bounds
                self._cached_bounds = (int(b.X), int(b.Y), int(b.Width), int(b.Height))

            self._form.BeginInvoke(System.Action(_do))
        except Exception:
            pass

    def set_bounds(self, x: int, y: int, w: int, h: int) -> None:
        if not self._form or self._maximized or self._fullscreen:
            return
        try:
            import System  # type: ignore
            import System.Drawing  # type: ignore

            def _do() -> None:
                if getattr(self._form, "IsDisposed", False):
                    return
                min_s = self._form.MinimumSize
                nw = max(int(min_s.Width) or 960, int(w))
                nh = max(int(min_s.Height) or 640, int(h))
                self._form.Bounds = System.Drawing.Rectangle(int(x), int(y), nw, nh)
                self._cached_bounds = (int(x), int(y), nw, nh)

            self._form.BeginInvoke(System.Action(_do))
        except Exception:
            pass


window_chrome = WindowChromeController()
