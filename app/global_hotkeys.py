from __future__ import annotations

import ctypes
import os
import threading
import time
from ctypes import wintypes
from typing import Any, Callable, Optional

# Win32 Hotkey Modifiers
MOD_ALT = 0x0001
MOD_CONTROL = 0x0002
MOD_SHIFT = 0x0004
MOD_WIN = 0x0008
MOD_NOREPEAT = 0x4000

WM_QUIT = 0x0012
WM_HOTKEY = 0x0312
WM_USER = 0x0400
WM_USER_RELOAD = WM_USER + 101
WM_USER_UNREGISTER = WM_USER + 102
PM_NOREMOVE = 0x0000

ACTION_ORDER = (
    "play_pause",
    "next_track",
    "prev_track",
    "vol_up",
    "vol_down",
    "mute_toggle",
    "like_track",
    "peek_hud",
    "yt_popout_toggle",
    "yt_overlay_lock_toggle",
    "yt_seek_back",
    "yt_seek_fwd",
)

REPEATABLE_ACTIONS = {"vol_up", "vol_down", "yt_seek_back", "yt_seek_fwd"}

DEFAULT_HOTKEYS: dict[str, str] = {
    "play_pause": "Ctrl+Alt+Space",
    "next_track": "Ctrl+Alt+Right",
    "prev_track": "Ctrl+Alt+Left",
    "vol_up": "Ctrl+Alt+Up",
    "vol_down": "Ctrl+Alt+Down",
    "mute_toggle": "Ctrl+Alt+M",
    "like_track": "Ctrl+Alt+L",
    "peek_hud": "Ctrl+Alt+H",
    "yt_popout_toggle": "Ctrl+Alt+P",
    "yt_overlay_lock_toggle": "Ctrl+Alt+G",
    "yt_seek_back": "Ctrl+Alt+J",
    "yt_seek_fwd": "Ctrl+Alt+K",
}

_MOD_MAP = {
    "ctrl": ("Ctrl", MOD_CONTROL),
    "control": ("Ctrl", MOD_CONTROL),
    "alt": ("Alt", MOD_ALT),
    "shift": ("Shift", MOD_SHIFT),
    "win": ("Win", MOD_WIN),
    "meta": ("Win", MOD_WIN),
    "super": ("Win", MOD_WIN),
}

_SPECIAL_VK: dict[str, tuple[int, str]] = {
    "space": (0x20, "Space"),
    "spacebar": (0x20, "Space"),
    "enter": (0x0D, "Enter"),
    "return": (0x0D, "Enter"),
    "tab": (0x09, "Tab"),
    "backspace": (0x08, "Backspace"),
    "insert": (0x2D, "Insert"),
    "ins": (0x2D, "Insert"),
    "delete": (0x2E, "Delete"),
    "del": (0x2E, "Delete"),
    "home": (0x24, "Home"),
    "end": (0x23, "End"),
    "pageup": (0x21, "PageUp"),
    "pgup": (0x21, "PageUp"),
    "pagedown": (0x22, "PageDown"),
    "pgdn": (0x22, "PageDown"),
    "left": (0x25, "Left"),
    "arrowleft": (0x25, "Left"),
    "up": (0x26, "Up"),
    "arrowup": (0x26, "Up"),
    "right": (0x27, "Right"),
    "arrowright": (0x27, "Right"),
    "down": (0x28, "Down"),
    "arrowdown": (0x28, "Down"),
    "plus": (0xBB, "+"),
    "=": (0xBB, "="),
    "equal": (0xBB, "="),
    "minus": (0xBD, "-"),
    "-": (0xBD, "-"),
    "[": (0xDB, "["),
    "]": (0xDD, "]"),
    ";": (0xBA, ";"),
    "'": (0xDE, "'"),
    ",": (0xBC, ","),
    ".": (0xBE, "."),
    "/": (0xBF, "/"),
    "\\": (0xDC, "\\"),
    "`": (0xC0, "`"),
    "numpad0": (0x60, "Numpad0"),
    "numpad1": (0x61, "Numpad1"),
    "numpad2": (0x62, "Numpad2"),
    "numpad3": (0x63, "Numpad3"),
    "numpad4": (0x64, "Numpad4"),
    "numpad5": (0x65, "Numpad5"),
    "numpad6": (0x66, "Numpad6"),
    "numpad7": (0x67, "Numpad7"),
    "numpad8": (0x68, "Numpad8"),
    "numpad9": (0x69, "Numpad9"),
    "numpadadd": (0x6B, "Numpad+"),
    "numpadsubtract": (0x6D, "Numpad-"),
    "numpadmultiply": (0x6A, "Numpad*"),
    "numpaddivide": (0x6F, "Numpad/"),
    "medianext": (0xB0, "MediaNext"),
    "mediatracknext": (0xB0, "MediaNext"),
    "mediaprev": (0xB1, "MediaPrev"),
    "mediatrackprevious": (0xB1, "MediaPrev"),
    "mediastop": (0xB2, "MediaStop"),
    "mediaplaypause": (0xB3, "MediaPlayPause"),
    "volumeup": (0xAF, "VolumeUp"),
    "volumedown": (0xAE, "VolumeDown"),
    "volumemute": (0xAD, "VolumeMute"),
}

for _fn_i in range(1, 25):
    _SPECIAL_VK[f"f{_fn_i}"] = (0x6F + _fn_i, f"F{_fn_i}")

_MODLESS_ALLOWED_VK = set(range(0x70, 0x88)) | {0xAD, 0xAE, 0xAF, 0xB0, 0xB1, 0xB2, 0xB3}


def parse_hotkey_string(combo: str) -> tuple[int, int, str]:
    """
    Parse a human-readable hotkey string (e.g. 'Ctrl+Alt+Right', 'Alt+F9', 'Ctrl+Shift+L')
    into (win32_modifiers, vk_code, canonical_display_string).
    Raises ValueError on invalid or unsafe combinations.
    """
    raw = str(combo or "").strip()
    if not raw:
        raise ValueError("Combinația de taste este goală.")

    # Preserve '+' as final key when written like 'Ctrl+Alt++'
    tokens: list[str] = []
    if raw.endswith("++"):
        parts = raw[:-2].split("+")
        tokens = [p.strip() for p in parts if p.strip()] + ["plus"]
    else:
        tokens = [p.strip() for p in raw.split("+") if p.strip()]

    if not tokens:
        raise ValueError("Combinația de taste este invalidă.")

    mod_flags = 0
    mod_order: list[str] = []
    key_tokens: list[str] = []

    for tok in tokens:
        low = tok.lower()
        if low in _MOD_MAP:
            canon_mod, bit = _MOD_MAP[low]
            if not (mod_flags & bit):
                mod_flags |= bit
                mod_order.append(canon_mod)
        else:
            key_tokens.append(tok)

    if len(key_tokens) != 1:
        raise ValueError("Combinația trebuie să conțină exact o tastă principală (ex: Ctrl+Alt+Right).")

    key_raw = key_tokens[0]
    key_low = key_raw.lower()

    vk = 0
    canon_key = ""
    if key_low in _SPECIAL_VK:
        vk, canon_key = _SPECIAL_VK[key_low]
    elif len(key_raw) == 1 and key_raw.isascii() and key_raw.isalpha():
        canon_key = key_raw.upper()
        vk = ord(canon_key)
    elif len(key_raw) == 1 and key_raw.isascii() and key_raw.isdigit():
        canon_key = key_raw
        vk = ord(canon_key)
    else:
        raise ValueError(f"Tastă necunoscută sau nesuportată: '{key_raw}'.")

    if mod_flags == 0 and vk not in _MODLESS_ALLOWED_VK:
        raise ValueError("Folosește cel puțin un modificator (Ctrl, Alt sau Shift) pentru tastele obișnuite.")

    # Canonical modifier ordering: Ctrl + Alt + Shift + Win
    ordered_mods = [m for m in ("Ctrl", "Alt", "Shift", "Win") if m in mod_order]
    canonical = "+".join(ordered_mods + [canon_key])
    return mod_flags, vk, canonical


def normalize_hotkeys_dict(raw: Optional[dict[str, Any]]) -> dict[str, str]:
    merged = dict(DEFAULT_HOTKEYS)
    if isinstance(raw, dict):
        for act in ACTION_ORDER:
            if act in raw:
                val = str(raw.get(act) or "").strip()
                if not val:
                    merged[act] = ""
                else:
                    try:
                        _, _, canon = parse_hotkey_string(val)
                        merged[act] = canon
                    except ValueError:
                        # Keep raw string so conflict/error reporter surfaces it cleanly
                        merged[act] = val
    return merged


class GlobalHotkeysManager:
    """
    Game-safe Windows global hotkeys powered strictly by Win32 RegisterHotKey/UnregisterHotKey
    on a dedicated daemon Win32 message-loop thread (zero low-level keyboard hooks).
    """

    def __init__(self) -> None:
        self._lock = threading.RLock()
        self._enabled: bool = True
        self._bindings: dict[str, str] = dict(DEFAULT_HOTKEYS)
        self._status: dict[str, dict[str, Any]] = {}
        self._id_to_action: dict[int, str] = {}
        self._registered_ids: set[int] = set()
        self._on_action: Optional[Callable[[str], None]] = None

        self._thread: Optional[threading.Thread] = None
        self._tid: int = 0
        self._running: bool = False
        self._ready_event = threading.Event()
        self._reload_done = threading.Event()
        self._last_fire_ts: dict[str, float] = {}
        self._post_user32 = None

    def _post_thread_msg(self, tid: int, msg: int) -> bool:
        if os.name != "nt" or not tid:
            return False
        if self._post_user32 is None:
            u32 = ctypes.WinDLL("user32", use_last_error=True)
            u32.PostThreadMessageW.argtypes = [wintypes.DWORD, wintypes.UINT, ctypes.c_size_t, ctypes.c_ssize_t]
            u32.PostThreadMessageW.restype = wintypes.BOOL
            self._post_user32 = u32
        return bool(self._post_user32.PostThreadMessageW(wintypes.DWORD(tid), wintypes.UINT(msg), 0, 0))

    def start(
        self,
        on_action: Callable[[str], None],
        bindings: Optional[dict[str, str]] = None,
        enabled: bool = True,
    ) -> dict[str, dict[str, Any]]:
        with self._lock:
            self._on_action = on_action
            self._enabled = bool(enabled)
            if bindings is not None:
                self._bindings = normalize_hotkeys_dict(bindings)
            if self._running:
                return self.apply_config(self._bindings, self._enabled)
            self._running = True
            self._ready_event.clear()
            self._reload_done.clear()

        if os.name != "nt":
            self._build_non_windows_status()
            return self.get_status()

        self._thread = threading.Thread(target=self._run_loop, name="AuraGlobalHotkeys", daemon=True)
        self._thread.start()
        self._ready_event.wait(timeout=2.0)
        self._reload_done.wait(timeout=1.5)
        return self.get_status()

    def set_callback(self, on_action: Callable[[str], None]) -> None:
        with self._lock:
            self._on_action = on_action

    def apply_config(
        self,
        bindings: Optional[dict[str, str]] = None,
        enabled: Optional[bool] = None,
    ) -> dict[str, dict[str, Any]]:
        with self._lock:
            if bindings is not None:
                self._bindings = normalize_hotkeys_dict(bindings)
            if enabled is not None:
                self._enabled = bool(enabled)
            tid = self._tid
            running = self._running

        if os.name != "nt":
            self._build_non_windows_status()
            return self.get_status()

        if not running or not tid:
            # Validate statically even if thread isn't started yet (e.g. unit test)
            self._validate_only_status()
            return self.get_status()

        self._reload_done.clear()
        try:
            self._post_thread_msg(tid, WM_USER_RELOAD)
            self._reload_done.wait(timeout=1.5)
        except Exception:
            pass
        return self.get_status()

    def get_status(self) -> dict[str, dict[str, Any]]:
        with self._lock:
            return {k: dict(v) for k, v in self._status.items()}

    def get_bindings(self) -> dict[str, str]:
        with self._lock:
            return dict(self._bindings)

    def _build_non_windows_status(self) -> None:
        with self._lock:
            out: dict[str, dict[str, Any]] = {}
            for act in ACTION_ORDER:
                combo = self._bindings.get(act, "")
                out[act] = {
                    "combo": combo,
                    "registered": False,
                    "conflict": False,
                    "error": "Disponibil doar pe Windows",
                }
            self._status = out

    def _validate_only_status(self) -> None:
        with self._lock:
            seen_keys: dict[tuple[int, int], str] = {}
            out: dict[str, dict[str, Any]] = {}
            for act in ACTION_ORDER:
                combo = (self._bindings.get(act) or "").strip()
                if not combo or not self._enabled:
                    out[act] = {"combo": combo, "registered": False, "conflict": False, "error": ""}
                    continue
                try:
                    mods, vk, canon = parse_hotkey_string(combo)
                    if (mods, vk) in seen_keys:
                        out[act] = {
                            "combo": canon,
                            "registered": False,
                            "conflict": True,
                            "error": f"Duplicat cu '{seen_keys[(mods, vk)]}'",
                        }
                    else:
                        seen_keys[(mods, vk)] = act
                        out[act] = {"combo": canon, "registered": False, "conflict": False, "error": ""}
                except ValueError as exc:
                    out[act] = {"combo": combo, "registered": False, "conflict": True, "error": str(exc)}
            self._status = out

    def _unregister_all_on_thread(self, user32) -> None:
        for hid in list(self._registered_ids):
            try:
                user32.UnregisterHotKey(None, hid)
            except Exception:
                pass
        self._registered_ids.clear()
        self._id_to_action.clear()

    def _reload_on_thread(self, user32) -> None:
        self._unregister_all_on_thread(user32)
        with self._lock:
            enabled = self._enabled
            bindings = dict(self._bindings)

        new_status: dict[str, dict[str, Any]] = {}
        seen_pairs: dict[tuple[int, int], str] = {}

        for idx, act in enumerate(ACTION_ORDER, start=1):
            combo = (bindings.get(act) or "").strip()
            if not enabled:
                new_status[act] = {"combo": combo, "registered": False, "conflict": False, "error": ""}
                continue
            if not combo:
                new_status[act] = {"combo": "", "registered": False, "conflict": False, "error": ""}
                continue

            try:
                mods, vk, canon = parse_hotkey_string(combo)
            except ValueError as exc:
                new_status[act] = {"combo": combo, "registered": False, "conflict": True, "error": str(exc)}
                continue

            if (mods, vk) in seen_pairs:
                new_status[act] = {
                    "combo": canon,
                    "registered": False,
                    "conflict": True,
                    "error": f"Combinație deja atribuită acțiunii '{seen_pairs[(mods, vk)]}'",
                }
                continue

            reg_mods = mods if act in REPEATABLE_ACTIONS else (mods | MOD_NOREPEAT)
            ok = bool(user32.RegisterHotKey(None, idx, wintypes.UINT(reg_mods), wintypes.UINT(vk)))
            if ok:
                self._registered_ids.add(idx)
                self._id_to_action[idx] = act
                seen_pairs[(mods, vk)] = act
                new_status[act] = {"combo": canon, "registered": True, "conflict": False, "error": ""}
            else:
                err_code = ctypes.get_last_error()
                new_status[act] = {
                    "combo": canon,
                    "registered": False,
                    "conflict": True,
                    "error": f"Ocupată de altă aplicație Windows (cod {err_code})",
                }

        with self._lock:
            self._status = new_status
        self._reload_done.set()

    def _run_loop(self) -> None:
        user32 = ctypes.WinDLL("user32", use_last_error=True)
        kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)

        user32.RegisterHotKey.argtypes = [wintypes.HWND, ctypes.c_int, wintypes.UINT, wintypes.UINT]
        user32.RegisterHotKey.restype = wintypes.BOOL
        user32.UnregisterHotKey.argtypes = [wintypes.HWND, ctypes.c_int]
        user32.UnregisterHotKey.restype = wintypes.BOOL
        user32.PeekMessageW.argtypes = [
            ctypes.POINTER(wintypes.MSG), wintypes.HWND, wintypes.UINT, wintypes.UINT, wintypes.UINT
        ]
        user32.PeekMessageW.restype = wintypes.BOOL
        user32.GetMessageW.argtypes = [ctypes.POINTER(wintypes.MSG), wintypes.HWND, wintypes.UINT, wintypes.UINT]
        user32.GetMessageW.restype = wintypes.BOOL
        user32.PostThreadMessageW.argtypes = [wintypes.DWORD, wintypes.UINT, ctypes.c_size_t, ctypes.c_ssize_t]
        user32.PostThreadMessageW.restype = wintypes.BOOL
        kernel32.GetCurrentThreadId.argtypes = []
        kernel32.GetCurrentThreadId.restype = wintypes.DWORD

        # Force message queue creation on this Win32 thread before exposing thread ID
        msg = wintypes.MSG()
        user32.PeekMessageW(ctypes.byref(msg), None, 0, 0, PM_NOREMOVE)
        self._tid = int(kernel32.GetCurrentThreadId())
        self._ready_event.set()

        try:
            self._reload_on_thread(user32)
            while True:
                ret = user32.GetMessageW(ctypes.byref(msg), None, 0, 0)
                if ret <= 0:
                    break
                if msg.message == WM_USER_RELOAD:
                    self._reload_on_thread(user32)
                elif msg.message == WM_USER_UNREGISTER:
                    self._unregister_all_on_thread(user32)
                    self._reload_done.set()
                elif msg.message == WM_HOTKEY:
                    hid = int(msg.wParam)
                    act = self._id_to_action.get(hid)
                    if act:
                        now = time.monotonic()
                        min_gap = 0.085 if act in REPEATABLE_ACTIONS else 0.14
                        if now - self._last_fire_ts.get(act, 0.0) >= min_gap:
                            self._last_fire_ts[act] = now
                            cb = self._on_action
                            if cb is not None:
                                threading.Thread(target=cb, args=(act,), daemon=True).start()
        finally:
            self._unregister_all_on_thread(user32)
            with self._lock:
                self._running = False
                self._tid = 0
            self._reload_done.set()

    def unregister_all(self) -> None:
        with self._lock:
            tid = self._tid
            running = self._running
        if os.name == "nt" and running and tid:
            self._reload_done.clear()
            try:
                self._post_thread_msg(tid, WM_USER_UNREGISTER)
                self._reload_done.wait(timeout=1.0)
            except Exception:
                pass

    def shutdown(self) -> None:
        with self._lock:
            tid = self._tid
            thread = self._thread
            running = self._running
        if os.name == "nt" and running and tid:
            try:
                self._post_thread_msg(tid, WM_QUIT)
            except Exception:
                pass
        if thread is not None and thread.is_alive() and thread is not threading.current_thread():
            thread.join(timeout=1.5)
        with self._lock:
            self._thread = None
            self._running = False
            self._tid = 0


global_hotkeys = GlobalHotkeysManager()
