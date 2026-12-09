from __future__ import annotations

import asyncio
import base64
import ctypes
import io
import os
import sys
import threading
import time
import uuid
from collections import OrderedDict
from ctypes import wintypes
from datetime import timedelta
from pathlib import Path
from typing import Any, Callable, Optional
from urllib.parse import parse_qs, unquote, urlparse

import httpx

ARTWORK_CACHE_MAX = 10
TIMELINE_THROTTLE_SEC = 4.0
SEEK_JUMP_THRESHOLD_MS = 2500

# Official WinRT COM Interop IIDs for Win32 Desktop SMTC (Windows 10/11)
_IID_SMTC_INTEROP = uuid.UUID("ddb0472d-c911-4a1f-86d9-dc3d71a95f5a")
_IID_SMTC = uuid.UUID("99fa3ff4-1742-42a6-902e-087d41f965ec")
_WINRT_CAPSULE_NAME = b"winrt.interface"


class _COMGUID(ctypes.Structure):
    _fields_ = [
        ("Data1", wintypes.DWORD),
        ("Data2", wintypes.WORD),
        ("Data3", wintypes.WORD),
        ("Data4", ctypes.c_ubyte * 8),
    ]


def _uuid_to_comguid(u: uuid.UUID) -> _COMGUID:
    g = _COMGUID()
    ctypes.memmove(ctypes.byref(g), u.bytes_le, 16)
    return g


def _acquire_smtc_for_window(hwnd: int, wm_mod: Any) -> Any:
    """
    Bind native Windows 10/11 SystemMediaTransportControls directly to Aura Music's
    top-level desktop HWND via ISystemMediaTransportControlsInterop::GetForWindow.
    This is the official Win32 Desktop SMTC API used by Chromium/Edge & Spotify so
    Quick Settings, Lock Screen, Bluetooth headsets & hardware media keys always show
    the Aura Music card (even when audio plays via Soloist 24-bit CLI or WebAudio).
    """
    if os.name != "nt" or not hwnd:
        return None
    import winrt.runtime.interop as winterop  # type: ignore

    interop_cap = winterop.get_activation_factory(wm_mod.SystemMediaTransportControls, _IID_SMTC_INTEROP)
    interop_ptr = winterop.interface_pointer(interop_cap)
    if not interop_ptr:
        return None

    # ISystemMediaTransportControlsInterop inherits IInspectable (vtable slots 0..5),
    # so slot 6 is GetForWindow(this, HWND appWindow, REFIID riid, void** mediaTransportControl).
    vtbl = ctypes.cast(interop_ptr, ctypes.POINTER(ctypes.POINTER(ctypes.c_void_p))).contents
    get_for_window_fn = ctypes.WINFUNCTYPE(
        ctypes.c_long,
        ctypes.c_void_p,
        wintypes.HWND,
        ctypes.POINTER(_COMGUID),
        ctypes.POINTER(ctypes.c_void_p),
    )(vtbl[6])

    guid_smtc = _uuid_to_comguid(_IID_SMTC)
    smtc_ptr = ctypes.c_void_p()
    hr = int(get_for_window_fn(interop_ptr, wintypes.HWND(int(hwnd)), ctypes.byref(guid_smtc), ctypes.byref(smtc_ptr)))
    if hr != 0 or not smtc_ptr.value:
        raise OSError(f"ISystemMediaTransportControlsInterop::GetForWindow failed (HRESULT=0x{hr & 0xFFFFFFFF:08X})")

    # Inspect COM refcount before & after wrap_interface so we transfer ownership cleanly
    # with zero leaks and zero ctypes destructor callbacks at interpreter exit.
    smtc_vtbl = ctypes.cast(smtc_ptr.value, ctypes.POINTER(ctypes.POINTER(ctypes.c_void_p))).contents
    add_ref = ctypes.WINFUNCTYPE(ctypes.c_ulong, ctypes.c_void_p)(smtc_vtbl[1])
    release = ctypes.WINFUNCTYPE(ctypes.c_ulong, ctypes.c_void_p)(smtc_vtbl[2])

    rc_before = int(add_ref(smtc_ptr.value)) - 1
    release(smtc_ptr.value)

    pycapsule_new = ctypes.pythonapi.PyCapsule_New
    pycapsule_new.argtypes = [ctypes.c_void_p, ctypes.c_char_p, ctypes.c_void_p]
    pycapsule_new.restype = ctypes.py_object

    cap = pycapsule_new(smtc_ptr.value, _WINRT_CAPSULE_NAME, None)
    try:
        smtc_obj = winterop.wrap_interface(cap, wm_mod.SystemMediaTransportControls)
    except Exception:
        release(smtc_ptr.value)
        raise
    finally:
        del cap

    rc_after = int(add_ref(smtc_ptr.value)) - 1
    release(smtc_ptr.value)
    if rc_after > rc_before:
        # wrap_interface called AddRef expecting a capsule destructor to drop the original ref
        release(smtc_ptr.value)

    return smtc_obj


def _decode_artwork_bytes_sync(source: str) -> Optional[bytes]:
    """
    Resolve artwork from HTTP(S) URL, local /api/local/cover or /api/proxy-image URL,
    data URI, or local filesystem path into compact JPEG/PNG bytes (max 512x512).
    """
    src = (source or "").strip()
    if not src:
        return None

    raw: Optional[bytes] = None
    try:
        if src.startswith("data:image/") and "," in src:
            raw = base64.b64decode(src.split(",", 1)[1])
        elif src.startswith("/api/proxy-image") or "/api/proxy-image?" in src:
            parsed = urlparse(src)
            q_url = (parse_qs(parsed.query).get("url") or [""])[0]
            if q_url.startswith(("http://", "https://")):
                with httpx.Client(follow_redirects=True, timeout=5.0) as client:
                    resp = client.get(q_url)
                    if resp.status_code == 200 and resp.content:
                        raw = resp.content
        elif src.startswith("/api/local/cover") or "/api/local/cover?" in src:
            parsed = urlparse(src)
            q_path = unquote((parse_qs(parsed.query).get("path") or [""])[0])
            if q_path:
                fp = Path(q_path)
                if fp.exists() and fp.is_file():
                    from .audio_fx import extract_existing_metadata_and_cover

                    _, cov = extract_existing_metadata_and_cover(fp)
                    raw = cov
        elif src.startswith(("http://", "https://")):
            with httpx.Client(follow_redirects=True, timeout=5.0) as client:
                resp = client.get(src)
                if resp.status_code == 200 and resp.content:
                    raw = resp.content
        else:
            fp = Path(src)
            if fp.exists() and fp.is_file() and fp.stat().st_size <= 15 * 1024 * 1024:
                if fp.suffix.lower() in (".jpg", ".jpeg", ".png", ".webp", ".bmp"):
                    raw = fp.read_bytes()
                else:
                    from .audio_fx import extract_existing_metadata_and_cover

                    _, cov = extract_existing_metadata_and_cover(fp)
                    raw = cov
    except Exception:
        return None

    if not raw or len(raw) < 64 or len(raw) > 12 * 1024 * 1024:
        return None

    # Normalize & cap dimensions to 512x512 JPEG for snappy WinRT SMTC display and low RAM
    try:
        from PIL import Image

        with Image.open(io.BytesIO(raw)) as im:
            im = im.convert("RGB")
            if max(im.size) > 512:
                im.thumbnail((512, 512), Image.Resampling.LANCZOS)
            out = io.BytesIO()
            im.save(out, format="JPEG", quality=88, optimize=True)
            return out.getvalue()
    except Exception:
        return raw


def _timespan_to_ms(ts_val: Any) -> int:
    if isinstance(ts_val, timedelta):
        return max(0, int(round(ts_val.total_seconds() * 1000.0)))
    dur = getattr(ts_val, "duration", None)
    if dur is not None:
        return max(0, int(dur // 10_000))
    try:
        return max(0, int(round(float(ts_val) * 1000.0)))
    except Exception:
        return 0


class NativeSmtcController:
    """
    Native Windows 10/11 System Media Transport Controls (SMTC) via modular PyWinRT.
    Provides single-source-of-truth Lock Screen, Quick Settings, Bluetooth headset & hardware
    media-key integration, with automatic silent fallback to browser navigator.mediaSession.
    """

    def __init__(self) -> None:
        self._lock = threading.RLock()
        self._mode: str = "fallback_mediasession"  # "winrt" | "fallback_mediasession"
        self._init_error: str = ""
        self._enabled: bool = True
        self._initialized: bool = False
        self._on_command: Optional[Callable[[str, Any], None]] = None

        # WinRT objects (owned by dedicated background asyncio worker thread)
        self._loop: Optional[asyncio.AbstractEventLoop] = None
        self._thread: Optional[threading.Thread] = None
        self._player: Any = None
        self._smtc: Any = None
        self._bound_hwnd: int = 0
        self._binding_kind: str = "none"  # "none" | "mediaplayer" | "hwnd_interop"
        self._btn_token: Any = None
        self._pos_token: Any = None
        self._winrt_mods: dict[str, Any] = {}
        self._active_thumb_stream: Any = None

        # LRU artwork bytes cache (max 10 images)
        self._artwork_cache: OrderedDict[str, bytes] = OrderedDict()

        # State diffing & timeline throttling
        self._last_meta_key: str = ""
        self._last_artwork_key: str = ""
        self._last_playing: Optional[bool] = None
        self._last_timeline_push: float = 0.0
        self._last_pos_ms: int = 0
        self._last_dur_ms: int = 0
        self._last_state: dict[str, Any] = {}

    def initialize(
        self,
        on_command: Optional[Callable[[str, Any], None]] = None,
        enabled: bool = True,
    ) -> bool:
        """
        Attempt native WinRT SMTC startup. Returns True if WinRT SMTC is active,
        False if falling back silently to browser navigator.mediaSession.
        """
        with self._lock:
            if on_command is not None:
                self._on_command = on_command
            self._enabled = bool(enabled)
            if self._initialized:
                if self._mode == "winrt":
                    self.set_enabled(self._enabled)
                    return True
                return False
            self._initialized = True

        if os.name != "nt":
            self._mode = "fallback_mediasession"
            self._init_error = "non_windows"
            return False

        try:
            import winrt.windows.foundation as wf  # type: ignore
            import winrt.windows.media as wm  # type: ignore
            import winrt.windows.media.playback as wmp  # type: ignore
            import winrt.windows.storage.streams as wss  # type: ignore

            self._winrt_mods = {
                "wf": wf,
                "wm": wm,
                "wmp": wmp,
                "wss": wss,
            }
        except Exception as exc:
            self._mode = "fallback_mediasession"
            self._init_error = f"winrt_unavailable: {exc}"
            return False

        ready = threading.Event()
        init_result = {"ok": False, "err": ""}

        def _worker() -> None:
            try:
                import winrt.runtime as wr  # type: ignore

                try:
                    wr.init_apartment(wr.MTA)
                except Exception:
                    pass
            except Exception:
                pass
            loop = asyncio.new_event_loop()
            asyncio.set_event_loop(loop)
            self._loop = loop
            try:
                self._setup_winrt_player_on_worker()
                init_result["ok"] = True
            except Exception as exc:
                init_result["ok"] = False
                init_result["err"] = str(exc)
            finally:
                ready.set()

            if init_result["ok"]:
                try:
                    loop.run_forever()
                finally:
                    try:
                        pending = asyncio.all_tasks(loop)
                        for task in pending:
                            task.cancel()
                        if pending:
                            loop.run_until_complete(asyncio.gather(*pending, return_exceptions=True))
                    except Exception:
                        pass
                    self._teardown_winrt_on_worker()
            try:
                loop.close()
            except Exception:
                pass
            self._loop = None

        self._thread = threading.Thread(target=_worker, name="AuraSmtcWinRT", daemon=True)
        self._thread.start()
        ready.wait(timeout=3.0)

        with self._lock:
            if init_result["ok"]:
                self._mode = "winrt"
                self._init_error = ""
                return True
            self._mode = "fallback_mediasession"
            self._init_error = init_result["err"] or "winrt_init_timeout"
            return False

    def _configure_smtc_object_on_worker(self, smtc: Any) -> None:
        wm = self._winrt_mods["wm"]
        # Register button & timeline callbacks BEFORE enabling SMTC (Windows 11 requirement)
        self._btn_token = smtc.add_button_pressed(self._on_winrt_button_pressed)
        try:
            self._pos_token = smtc.add_playback_position_change_requested(self._on_winrt_position_requested)
        except Exception:
            self._pos_token = None

        smtc.is_play_enabled = True
        smtc.is_pause_enabled = True
        smtc.is_next_enabled = True
        smtc.is_previous_enabled = True
        smtc.is_stop_enabled = True
        smtc.is_enabled = bool(self._enabled)
        smtc.playback_status = wm.MediaPlaybackStatus.CLOSED
        self._smtc = smtc

    def _setup_winrt_player_on_worker(self) -> None:
        wmp = self._winrt_mods["wmp"]

        player = wmp.MediaPlayer()
        # Disable automatic command manager so SMTC is 100% manually controlled by Aura Music
        player.command_manager.is_enabled = False
        smtc = player.system_media_transport_controls
        self._player = player
        self._binding_kind = "mediaplayer"
        self._configure_smtc_object_on_worker(smtc)

    def attach_window(self, hwnd: int) -> bool:
        """
        Upgrade native WinRT SMTC from headless MediaPlayer binding to official Win32 Desktop
        ISystemMediaTransportControlsInterop::GetForWindow(hwnd) bound to Aura Music's main window.
        Safe to call from the WinForms STA UI thread; executes asynchronously on the WinRT worker.
        """
        if os.name != "nt" or not hwnd:
            return False
        with self._lock:
            if self._mode != "winrt":
                return False
            loop = self._loop
            if loop is None or loop.is_closed():
                return False
            if self._bound_hwnd == int(hwnd) and self._binding_kind == "hwnd_interop":
                return True
            self._bound_hwnd = int(hwnd)

        def _do_attach() -> None:
            try:
                wm = self._winrt_mods.get("wm")
                if wm is None:
                    return
                new_smtc = _acquire_smtc_for_window(int(hwnd), wm)
                if new_smtc is None:
                    return
                # Tear down the temporary MediaPlayer SMTC cleanly before activating the HWND SMTC
                self._teardown_winrt_on_worker()
                self._binding_kind = "hwnd_interop"
                self._configure_smtc_object_on_worker(new_smtc)
                with self._lock:
                    last_st = dict(self._last_state)
                    self._last_meta_key = ""
                    self._last_artwork_key = ""
                    self._last_playing = None
                if last_st.get("title"):
                    asyncio.ensure_future(
                        self._apply_state_async(last_st, True, bool(last_st.get("artwork_url_or_path")), True, True)
                    )
            except Exception as exc:
                print(f"[SMTC] attach_window({hwnd}) fallback to MediaPlayer: {exc}", file=sys.stderr)

        try:
            loop.call_soon_threadsafe(_do_attach)
            return True
        except Exception:
            return False

    def _teardown_winrt_on_worker(self) -> None:
        try:
            if self._smtc is not None:
                if self._btn_token is not None:
                    try:
                        self._smtc.remove_button_pressed(self._btn_token)
                    except Exception:
                        pass
                if self._pos_token is not None:
                    try:
                        self._smtc.remove_playback_position_change_requested(self._pos_token)
                    except Exception:
                        pass
                try:
                    self._smtc.is_enabled = False
                except Exception:
                    pass
        except Exception:
            pass
        self._btn_token = None
        self._pos_token = None
        self._smtc = None
        self._active_thumb_stream = None

        if self._player is not None:
            try:
                if hasattr(self._player, "close"):
                    self._player.close()
                elif hasattr(self._player, "dispose"):
                    self._player.dispose()
            except Exception:
                pass
            self._player = None

    def _emit_command(self, action: str, value: Any = None) -> None:
        cb = self._on_command
        if cb is None:
            return
        try:
            threading.Thread(target=cb, args=(action, value), daemon=True).start()
        except Exception:
            pass

    def _on_winrt_button_pressed(self, _sender: Any, args: Any) -> None:
        try:
            wm = self._winrt_mods.get("wm")
            btn_enum = getattr(wm, "SystemMediaTransportControlsButton", None) if wm else None
            btn = getattr(args, "button", None)
            if btn_enum is not None:
                if btn == btn_enum.PLAY:
                    self._emit_command("play")
                elif btn == btn_enum.PAUSE:
                    self._emit_command("pause")
                elif btn == btn_enum.NEXT:
                    self._emit_command("next")
                elif btn == btn_enum.PREVIOUS:
                    self._emit_command("prev")
                elif btn == btn_enum.STOP:
                    self._emit_command("pause")
            else:
                # Numeric enum fallback: 0=Play, 1=Pause, 2=Stop, 6=Next, 7=Previous
                mapping = {0: "play", 1: "pause", 2: "pause", 6: "next", 7: "prev"}
                act = mapping.get(int(btn))
                if act:
                    self._emit_command(act)
        except Exception:
            pass

    def _on_winrt_position_requested(self, _sender: Any, args: Any) -> None:
        try:
            req = getattr(args, "requested_playback_position", None)
            if req is not None:
                pos_ms = _timespan_to_ms(req)
                self._emit_command("seek", pos_ms)
        except Exception:
            pass

    def set_command_callback(self, on_command: Callable[[str, Any], None]) -> None:
        with self._lock:
            self._on_command = on_command

    def is_winrt_active(self) -> bool:
        with self._lock:
            return self._mode == "winrt" and self._enabled

    def get_mode(self) -> str:
        with self._lock:
            return self._mode

    def get_status(self) -> dict[str, Any]:
        with self._lock:
            return {
                "mode": "winrt" if self._mode == "winrt" else "fallback",
                "raw_mode": self._mode,
                "binding": self._binding_kind,
                "hwnd_bound": bool(self._bound_hwnd and self._binding_kind == "hwnd_interop"),
                "enabled": bool(self._enabled),
                "active": bool(self._mode == "winrt" and self._enabled),
                "reason": self._init_error,
            }

    def set_enabled(self, enabled: bool) -> None:
        with self._lock:
            self._enabled = bool(enabled)
            loop = self._loop
            is_winrt = self._mode == "winrt"
            last_st = dict(self._last_state)
        if not is_winrt or loop is None or loop.is_closed():
            return

        def _toggle() -> None:
            if self._smtc is None:
                return
            try:
                self._smtc.is_enabled = bool(enabled)
                if not enabled:
                    wm = self._winrt_mods["wm"]
                    self._smtc.playback_status = wm.MediaPlaybackStatus.CLOSED
            except Exception:
                pass

        try:
            loop.call_soon_threadsafe(_toggle)
        except Exception:
            pass

        if enabled and last_st.get("title"):
            self._last_meta_key = ""
            self.update_state(**last_st)

    def _get_cached_artwork(self, key: str) -> Optional[bytes]:
        with self._lock:
            val = self._artwork_cache.get(key)
            if val is not None:
                self._artwork_cache.move_to_end(key)
            return val

    def _put_cached_artwork(self, key: str, data: bytes) -> None:
        with self._lock:
            self._artwork_cache[key] = data
            self._artwork_cache.move_to_end(key)
            while len(self._artwork_cache) > ARTWORK_CACHE_MAX:
                self._artwork_cache.popitem(last=False)

    def update_state(
        self,
        title: str = "",
        artist: str = "",
        album: str = "",
        artwork_url_or_path: str = "",
        is_playing: bool = False,
        position_ms: int = 0,
        duration_ms: int = 0,
        source_label: str = "",
    ) -> None:
        with self._lock:
            self._last_state = {
                "title": str(title or "").strip(),
                "artist": str(artist or "").strip(),
                "album": str(album or "").strip(),
                "artwork_url_or_path": str(artwork_url_or_path or "").strip(),
                "is_playing": bool(is_playing),
                "position_ms": max(0, int(position_ms or 0)),
                "duration_ms": max(0, int(duration_ms or 0)),
                "source_label": str(source_label or "").strip(),
            }
            if self._mode != "winrt" or not self._enabled:
                return
            loop = self._loop
            if loop is None or loop.is_closed():
                return

            st = dict(self._last_state)
            meta_key = f"{st['title']}|{st['artist']}|{st['album']}"
            art_key = st["artwork_url_or_path"]
            now = time.monotonic()

            meta_changed = meta_key != self._last_meta_key
            art_changed = art_key != self._last_artwork_key
            play_changed = st["is_playing"] != self._last_playing
            dur_changed = abs(st["duration_ms"] - self._last_dur_ms) > 1000
            expected_pos = self._last_pos_ms + (
                int((now - self._last_timeline_push) * 1000) if self._last_playing else 0
            )
            seek_jumped = abs(st["position_ms"] - expected_pos) >= SEEK_JUMP_THRESHOLD_MS
            timeline_due = (
                meta_changed
                or play_changed
                or dur_changed
                or seek_jumped
                or (now - self._last_timeline_push) >= TIMELINE_THROTTLE_SEC
            )

            if meta_changed:
                self._last_meta_key = meta_key
            if art_changed:
                self._last_artwork_key = art_key
            if play_changed:
                self._last_playing = st["is_playing"]
            if timeline_due:
                self._last_timeline_push = now
                self._last_pos_ms = st["position_ms"]
                self._last_dur_ms = st["duration_ms"]

        if not (meta_changed or art_changed or play_changed or timeline_due):
            return

        try:
            asyncio.run_coroutine_threadsafe(
                self._apply_state_async(st, meta_changed, art_changed, play_changed, timeline_due),
                loop,
            )
        except Exception:
            pass

    async def _apply_state_async(
        self,
        st: dict[str, Any],
        meta_changed: bool,
        art_changed: bool,
        play_changed: bool,
        timeline_due: bool,
    ) -> None:
        smtc = self._smtc
        if smtc is None or not self._enabled:
            return
        wm = self._winrt_mods["wm"]
        wss = self._winrt_mods["wss"]

        try:
            has_track = bool(st["title"]) and st["title"].lower() not in (
                "noxtrix",
                "aura music",
                "spotify",
                "spotify live",
                "spotify live sdk",
                "nicio melodie selectată",
                "nicio melodie selectata",
            )
            if play_changed or meta_changed:
                if not has_track:
                    smtc.playback_status = wm.MediaPlaybackStatus.STOPPED
                elif st["is_playing"]:
                    smtc.playback_status = wm.MediaPlaybackStatus.PLAYING
                else:
                    smtc.playback_status = wm.MediaPlaybackStatus.PAUSED

            if meta_changed or art_changed:
                updater = smtc.display_updater
                updater.type = wm.MediaPlaybackType.MUSIC
                mp = updater.music_properties
                mp.title = st["title"] or "NOXTRIX"
                mp.artist = st["artist"] or (st["source_label"] or "NOXTRIX")
                mp.album_title = st["album"] or st["source_label"] or "NOXTRIX"

                if art_changed:
                    art_src = st["artwork_url_or_path"]
                    if not art_src:
                        updater.thumbnail = None
                        self._active_thumb_stream = None
                    else:
                        img_bytes = self._get_cached_artwork(art_src)
                        if img_bytes is None:
                            img_bytes = await asyncio.to_thread(_decode_artwork_bytes_sync, art_src)
                            if img_bytes:
                                self._put_cached_artwork(art_src, img_bytes)
                        if img_bytes:
                            stream = wss.InMemoryRandomAccessStream()
                            writer = wss.DataWriter(stream)
                            writer.write_bytes(img_bytes)
                            await writer.store_async()
                            await writer.flush_async()
                            writer.detach_stream()
                            stream.seek(0)
                            self._active_thumb_stream = stream
                            updater.thumbnail = wss.RandomAccessStreamReference.create_from_stream(stream)
                        else:
                            updater.thumbnail = None
                            self._active_thumb_stream = None
                updater.update()

            if timeline_due and st["duration_ms"] > 0:
                tl = wm.SystemMediaTransportControlsTimelineProperties()
                dur_td = timedelta(milliseconds=st["duration_ms"])
                pos_td = timedelta(milliseconds=min(st["position_ms"], st["duration_ms"]))
                zero_td = timedelta(0)
                tl.start_time = zero_td
                tl.min_seek_time = zero_td
                tl.end_time = dur_td
                tl.max_seek_time = dur_td
                tl.position = pos_td
                smtc.update_timeline_properties(tl)
        except Exception as exc:
            print(f"[SMTC] _apply_state_async error: {exc}", file=sys.stderr)

    def shutdown(self) -> None:
        with self._lock:
            loop = self._loop
            thread = self._thread
            self._enabled = False
        if loop is not None and not loop.is_closed():
            try:
                loop.call_soon_threadsafe(loop.stop)
            except Exception:
                pass
        if thread is not None and thread.is_alive() and thread is not threading.current_thread():
            thread.join(timeout=1.5)
        with self._lock:
            self._thread = None
            self._artwork_cache.clear()


smtc_controller = NativeSmtcController()
