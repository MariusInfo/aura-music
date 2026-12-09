from __future__ import annotations

import threading
from typing import Any, Optional


class MiniPlayerWindowManager:
    """Manages an optional frameless Always-On-Top desktop Mini-Player window in pywebview."""

    def __init__(self) -> None:
        self._win: Any = None
        self._opening: bool = False
        self._close_requested: bool = False
        self._lock = threading.Lock()
        self._state: dict[str, Any] = {
            "title": "NOXTRIX",
            "artist": "Spotify",
            "cover": "",
            "playing": False,
            "liked": False,
            "can_like": False,
            "position_ms": 0,
            "duration_ms": 0,
            "engine": "spotify",
        }

    def is_desktop_available(self) -> bool:
        try:
            import webview

            return bool(getattr(webview, "windows", None))
        except Exception:
            return False

    def is_open(self) -> bool:
        with self._lock:
            return self._win is not None

    def update_state(self, patch: dict[str, Any]) -> dict[str, Any]:
        with self._lock:
            for k, v in (patch or {}).items():
                if k in self._state:
                    self._state[k] = v
            return dict(self._state)

    def get_state(self) -> dict[str, Any]:
        with self._lock:
            return {**self._state, "window_open": self._win is not None}

    def open_window(self, port: int = 8765) -> dict[str, Any]:
        if not self.is_desktop_available():
            return {"ok": False, "desktop": False, "reason": "not_desktop"}
        existing_win: Optional[Any] = None
        with self._lock:
            if self._win is not None:
                existing_win = self._win
            elif self._opening:
                return {"ok": True, "desktop": True, "already_open": True}
            else:
                self._opening = True
                self._close_requested = False

        if existing_win is not None:
            try:
                existing_win.restore()
                existing_win.show()
            except Exception:
                pass
            return {"ok": True, "desktop": True, "already_open": True}

        win: Optional[Any] = None
        try:
            import webview

            url = f"http://127.0.0.1:{int(port)}/miniplayer.html"
            win = webview.create_window(
                "NOXTRIX Mini-Player",
                url=url,
                width=356,
                height=126,
                resizable=False,
                frameless=True,
                easy_drag=True,
                on_top=True,
                background_color="#0b0f17",
                shadow=True,
            )

            def _on_closed() -> None:
                with self._lock:
                    if self._win is win:
                        self._win = None

            win.events.closed += _on_closed
        except Exception as exc:
            with self._lock:
                self._opening = False
                self._win = None
            return {"ok": False, "desktop": True, "reason": str(exc)}

        should_destroy = False
        with self._lock:
            self._opening = False
            if self._close_requested:
                should_destroy = True
                self._win = None
            else:
                self._win = win

        if should_destroy and win is not None:
            try:
                win.destroy()
            except Exception:
                pass
            return {"ok": False, "desktop": True, "reason": "closed_during_open"}

        return {"ok": True, "desktop": True}

    def close_window(self, restore_main: bool = False) -> dict[str, Any]:
        win_ref: Optional[Any] = None
        with self._lock:
            win_ref = self._win
            self._win = None
            if self._opening:
                self._close_requested = True
        if win_ref is not None:
            try:
                win_ref.destroy()
            except Exception:
                pass
        if restore_main:
            try:
                import webview

                other_windows = [w for w in (webview.windows or []) if w is not win_ref]
                if other_windows:
                    main_w = other_windows[0]
                    main_w.restore()
                    main_w.show()
            except Exception:
                pass
        return {"ok": True}


mini_player_manager = MiniPlayerWindowManager()
