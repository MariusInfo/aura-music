from __future__ import annotations

import ctypes
import os
import threading
from ctypes import wintypes
from typing import Callable, Optional

# Windows Taskbar Thumbnail Toolbar constants
THB_ICON = 0x00000002
THB_TOOLTIP = 0x00000004
THB_FLAGS = 0x00000008
THBF_ENABLED = 0x00000000

WM_COMMAND = 0x0111
WM_APPCOMMAND = 0x0319
THBN_CLICKED = 0x1800
GWLP_WNDPROC = -4

APPCOMMAND_MEDIA_NEXTTRACK = 11
APPCOMMAND_MEDIA_PREVIOUSTRACK = 12
APPCOMMAND_MEDIA_PLAY_PAUSE = 14
APPCOMMAND_MEDIA_PLAY = 46
APPCOMMAND_MEDIA_PAUSE = 47

BTN_ID_PREV = 1001
BTN_ID_TOGGLE = 1002
BTN_ID_NEXT = 1003


class _GUID(ctypes.Structure):
    _fields_ = [
        ("Data1", wintypes.DWORD),
        ("Data2", wintypes.WORD),
        ("Data3", wintypes.WORD),
        ("Data4", ctypes.c_ubyte * 8),
    ]


class _THUMBBUTTON(ctypes.Structure):
    _pack_ = 8
    _fields_ = [
        ("dwMask", wintypes.DWORD),
        ("iId", wintypes.UINT),
        ("iBitmap", wintypes.UINT),
        ("hIcon", wintypes.HANDLE),
        ("szTip", wintypes.WCHAR * 260),
        ("dwFlags", wintypes.DWORD),
    ]


_WNDPROC = ctypes.WINFUNCTYPE(
    ctypes.c_ssize_t,
    wintypes.HWND,
    wintypes.UINT,
    ctypes.c_size_t,
    ctypes.c_ssize_t,
)


def _create_media_hicon(kind: str) -> int:
    """Draw a crisp 24x24 antialiased white vector media icon using System.Drawing."""
    import System.Drawing  # type: ignore
    import System.Drawing.Drawing2D as Drawing2D  # type: ignore

    bmp = System.Drawing.Bitmap(24, 24)
    g = System.Drawing.Graphics.FromImage(bmp)
    g.SmoothingMode = Drawing2D.SmoothingMode.AntiAlias
    g.Clear(System.Drawing.Color.Transparent)
    brush = System.Drawing.SolidBrush(System.Drawing.Color.White)

    if kind == "prev":
        g.FillRectangle(brush, 4, 5, 3, 14)
        pts = System.Array[System.Drawing.Point]([
            System.Drawing.Point(19, 5),
            System.Drawing.Point(9, 12),
            System.Drawing.Point(19, 19),
        ])
        g.FillPolygon(brush, pts)
    elif kind == "next":
        pts = System.Array[System.Drawing.Point]([
            System.Drawing.Point(5, 5),
            System.Drawing.Point(15, 12),
            System.Drawing.Point(5, 19),
        ])
        g.FillPolygon(brush, pts)
        g.FillRectangle(brush, 17, 5, 3, 14)
    elif kind == "pause":
        g.FillRectangle(brush, 6, 4, 4, 16)
        g.FillRectangle(brush, 14, 4, 4, 16)
    else:  # play
        pts = System.Array[System.Drawing.Point]([
            System.Drawing.Point(7, 4),
            System.Drawing.Point(20, 12),
            System.Drawing.Point(7, 20),
        ])
        g.FillPolygon(brush, pts)

    g.Dispose()
    brush.Dispose()
    hicon = int(bmp.GetHicon().ToInt64())
    bmp.Dispose()
    return hicon


class TaskbarMediaController:
    def __init__(self) -> None:
        self._form = None
        self._hwnd: int = 0
        self._com_ptr: Optional[ctypes.c_void_p] = None
        self._vtable = None
        self._icons: dict[str, int] = {}
        self._added: bool = False
        self._playing: bool = False
        self._on_action: Optional[Callable[[str], None]] = None
        self._old_wndproc: int = 0
        self._wndproc_ref = None
        self._wm_taskbar_created: int = 0

    def attach(self, form, on_action: Callable[[str], None]) -> None:
        if os.name != "nt" or form is None:
            return
        try:
            if getattr(form, "IsDisposed", False):
                return
            if getattr(form, "InvokeRequired", False):
                import System  # type: ignore
                form.BeginInvoke(System.Action(lambda: self.attach(form, on_action)))
                return

            self._form = form
            self._hwnd = int(form.Handle.ToInt64())
            self._on_action = on_action
            self._wm_taskbar_created = ctypes.windll.user32.RegisterWindowMessageW("TaskbarButtonCreated")

            for k in ("prev", "play", "pause", "next"):
                self._icons[k] = _create_media_hicon(k)

            self._init_com()
            if self._com_ptr and not self._old_wndproc:
                self._install_wndproc()
                self._add_buttons()
        except Exception:
            pass

    def _init_com(self) -> None:
        ole32 = ctypes.windll.ole32
        ole32.CoInitializeEx(None, 2)
        clsid = _GUID(
            0x56FDF344, 0xFD6D, 0x11D0,
            (ctypes.c_ubyte * 8)(0x95, 0x8A, 0x00, 0x60, 0x97, 0xC9, 0xA0, 0x90),
        )
        iid = _GUID(
            0xEA1AFB91, 0x9E28, 0x4B86,
            (ctypes.c_ubyte * 8)(0x90, 0xE9, 0x9E, 0x9F, 0x8A, 0x5E, 0xEF, 0xAF),
        )
        ptr = ctypes.c_void_p()
        hr = ole32.CoCreateInstance(ctypes.byref(clsid), None, 23, ctypes.byref(iid), ctypes.byref(ptr))
        if hr != 0 or not ptr.value:
            return
        vtable_addr = ctypes.c_void_p.from_address(ptr.value).value
        vtable = ctypes.cast(vtable_addr, ctypes.POINTER(ctypes.c_void_p))
        hr_init = ctypes.WINFUNCTYPE(ctypes.c_long, ctypes.c_void_p)(vtable[3])(ptr)
        if hr_init != 0:
            return
        self._com_ptr = ptr
        self._vtable = vtable

    def _build_buttons(self):
        arr = (_THUMBBUTTON * 3)()
        specs = [
            (BTN_ID_PREV, self._icons.get("prev", 0), "Anterioara"),
            (
                BTN_ID_TOGGLE,
                self._icons.get("pause" if self._playing else "play", 0),
                "Pauza" if self._playing else "Redare",
            ),
            (BTN_ID_NEXT, self._icons.get("next", 0), "Urmatoarea"),
        ]
        for idx, (bid, hicon, tip) in enumerate(specs):
            arr[idx].dwMask = THB_ICON | THB_TOOLTIP | THB_FLAGS
            arr[idx].iId = bid
            arr[idx].hIcon = hicon
            arr[idx].szTip = tip
            arr[idx].dwFlags = THBF_ENABLED
        return arr

    def _add_buttons(self) -> None:
        if not self._com_ptr or not self._vtable or not self._hwnd:
            return
        try:
            fn = ctypes.WINFUNCTYPE(
                ctypes.c_long, ctypes.c_void_p, wintypes.HWND, wintypes.UINT, ctypes.POINTER(_THUMBBUTTON)
            )(self._vtable[15])
            btns = self._build_buttons()
            hr = fn(self._com_ptr, self._hwnd, 3, btns)
            if hr == 0:
                self._added = True
        except Exception:
            pass

    def _update_buttons_on_ui(self) -> None:
        if not self._com_ptr or not self._vtable or not self._hwnd:
            return
        try:
            if not self._added:
                self._add_buttons()
                return
            fn = ctypes.WINFUNCTYPE(
                ctypes.c_long, ctypes.c_void_p, wintypes.HWND, wintypes.UINT, ctypes.POINTER(_THUMBBUTTON)
            )(self._vtable[16])
            btns = self._build_buttons()
            fn(self._com_ptr, self._hwnd, 3, btns)
        except Exception:
            pass

    def set_playing(self, playing: bool) -> None:
        self._playing = bool(playing)
        if not self._form:
            return
        try:
            if getattr(self._form, "IsDisposed", False) or not getattr(self._form, "IsHandleCreated", False):
                return
            import System  # type: ignore
            self._form.BeginInvoke(System.Action(self._update_buttons_on_ui))
        except Exception:
            pass

    def _install_wndproc(self) -> None:
        user32 = ctypes.windll.user32
        user32.CallWindowProcW.argtypes = [
            ctypes.c_void_p,
            wintypes.HWND,
            wintypes.UINT,
            ctypes.c_size_t,
            ctypes.c_ssize_t,
        ]
        user32.CallWindowProcW.restype = ctypes.c_ssize_t

        set_long = getattr(user32, "SetWindowLongPtrW", user32.SetWindowLongW)
        set_long.argtypes = [wintypes.HWND, ctypes.c_int, ctypes.c_void_p]
        set_long.restype = ctypes.c_void_p

        def _proc(hwnd, msg, wparam, lparam):
            if msg == WM_COMMAND and ((wparam >> 16) & 0xFFFF) == THBN_CLICKED:
                bid = wparam & 0xFFFF
                action = {BTN_ID_PREV: "prev", BTN_ID_TOGGLE: "toggle", BTN_ID_NEXT: "next"}.get(bid)
                if action and self._on_action:
                    cb = self._on_action
                    threading.Thread(target=cb, args=(action,), daemon=True).start()
                return 0
            if msg == WM_APPCOMMAND:
                cmd = (lparam >> 16) & 0x0FFF
                action = {
                    APPCOMMAND_MEDIA_PREVIOUSTRACK: "prev",
                    APPCOMMAND_MEDIA_NEXTTRACK: "next",
                    APPCOMMAND_MEDIA_PLAY_PAUSE: "toggle",
                    APPCOMMAND_MEDIA_PLAY: "play",
                    APPCOMMAND_MEDIA_PAUSE: "pause",
                }.get(cmd)
                if action and self._on_action:
                    cb = self._on_action
                    threading.Thread(target=cb, args=(action,), daemon=True).start()
                    return 1
            if self._wm_taskbar_created and msg == self._wm_taskbar_created:
                self._added = False
                self._add_buttons()
            return user32.CallWindowProcW(self._old_wndproc, hwnd, msg, wparam, lparam)

        self._wndproc_ref = _WNDPROC(_proc)
        fn_ptr = ctypes.cast(self._wndproc_ref, ctypes.c_void_p)
        old = set_long(self._hwnd, GWLP_WNDPROC, fn_ptr)
        self._old_wndproc = int(old or 0)


taskbar_media = TaskbarMediaController()
