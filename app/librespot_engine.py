from __future__ import annotations

import asyncio
import atexit
import ctypes
import json
import os
import subprocess
import time
import urllib.request
import zipfile
from pathlib import Path
from typing import Any, Optional

import websockets

from .paths import BIN_DIR, RUNTIME_DIR

SOLOIST_WIN_URL = "https://soloist-builds.spotifycdn.com/soloist_release_windows_x86_64.zip"

SOLOIST_ROOT = RUNTIME_DIR / "soloist"
SOLOIST_BIN_DIR = SOLOIST_ROOT / "bin"
SOLOIST_DATA_DIR = SOLOIST_ROOT / "data"
SOLOIST_CACHE_DIR = SOLOIST_ROOT / "cache"
SOLOIST_KEY_MARKER = SOLOIST_ROOT / "key_configured.json"
SOLOIST_PAIRED_MARKER = SOLOIST_ROOT / "paired_session.json"
SOLOIST_LOG = SOLOIST_ROOT / "soloist.log"

DEVICE_NAME = "Aura Lossless 24-bit"
SOLOIST_DASHBOARD_URL = "https://developer.spotify.com/dashboard/soloist"


def _get_soloist_exe_path() -> Path:
    exe_name = "soloist.exe" if os.name == "nt" else "soloist"
    runtime_exe = SOLOIST_BIN_DIR / exe_name
    if runtime_exe.exists():
        return runtime_exe
    bundled_exe = BIN_DIR / exe_name
    if bundled_exe.exists():
        return bundled_exe
    return runtime_exe


def _get_pid_ram_mb(pid: int) -> int:
    if os.name != "nt" or pid <= 0:
        return 0
    try:
        from .webview_memory import webview_memory

        b = webview_memory._query_pid_private_ws_bytes(int(pid))
        if b > 0:
            return max(1, int(round(b / (1024 * 1024))))
    except Exception:
        pass
    return 24


class _WinJobGuard:
    """Binds child daemon processes to a Win32 Job Object so OS auto-kills them if Aura exits."""

    def __init__(self) -> None:
        self._handle = None
        if os.name != "nt":
            return
        try:
            kernel32 = ctypes.windll.kernel32
            kernel32.CreateJobObjectW.restype = ctypes.c_void_p
            h_job = kernel32.CreateJobObjectW(None, None)
            if not h_job:
                return

            class JOBOBJECT_BASIC_LIMIT_INFORMATION(ctypes.Structure):
                _fields_ = [
                    ("PerProcessUserTimeLimit", ctypes.c_int64),
                    ("PerJobUserTimeLimit", ctypes.c_int64),
                    ("LimitFlags", ctypes.c_uint32),
                    ("MinimumWorkingSetSize", ctypes.c_size_t),
                    ("MaximumWorkingSetSize", ctypes.c_size_t),
                    ("ActiveProcessLimit", ctypes.c_uint32),
                    ("Affinity", ctypes.c_size_t),
                    ("PriorityClass", ctypes.c_uint32),
                    ("SchedulingClass", ctypes.c_uint32),
                ]

            class IO_COUNTERS(ctypes.Structure):
                _fields_ = [
                    ("ReadOperationCount", ctypes.c_uint64),
                    ("WriteOperationCount", ctypes.c_uint64),
                    ("OtherOperationCount", ctypes.c_uint64),
                    ("ReadTransferCount", ctypes.c_uint64),
                    ("WriteTransferCount", ctypes.c_uint64),
                    ("OtherTransferCount", ctypes.c_uint64),
                ]

            class JOBOBJECT_EXTENDED_LIMIT_INFORMATION(ctypes.Structure):
                _fields_ = [
                    ("BasicLimitInformation", JOBOBJECT_BASIC_LIMIT_INFORMATION),
                    ("IoInfo", IO_COUNTERS),
                    ("ProcessMemoryLimit", ctypes.c_size_t),
                    ("JobMemoryLimit", ctypes.c_size_t),
                    ("PeakProcessMemoryUsed", ctypes.c_size_t),
                    ("PeakJobMemoryUsed", ctypes.c_size_t),
                ]

            JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE = 0x00002000
            JobObjectExtendedLimitInformation = 9

            info = JOBOBJECT_EXTENDED_LIMIT_INFORMATION()
            info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
            ok = kernel32.SetInformationJobObject(
                ctypes.c_void_p(h_job),
                JobObjectExtendedLimitInformation,
                ctypes.byref(info),
                ctypes.sizeof(info),
            )
            if ok:
                self._handle = h_job
            else:
                kernel32.CloseHandle(ctypes.c_void_p(h_job))
        except Exception:
            self._handle = None

    def assign(self, pid: int) -> None:
        if os.name != "nt" or not self._handle or pid <= 0:
            return
        try:
            PROCESS_SET_QUOTA = 0x0100
            PROCESS_TERMINATE = 0x0001
            kernel32 = ctypes.windll.kernel32
            h_proc = kernel32.OpenProcess(PROCESS_SET_QUOTA | PROCESS_TERMINATE, False, int(pid))
            if h_proc:
                try:
                    kernel32.AssignProcessToJobObject(ctypes.c_void_p(self._handle), ctypes.c_void_p(h_proc))
                finally:
                    kernel32.CloseHandle(ctypes.c_void_p(h_proc))
        except Exception:
            pass


def _parse_soloist_entity(item: Optional[dict[str, Any]]) -> Optional[dict[str, Any]]:
    if not isinstance(item, dict):
        return None
    uri = str(item.get("uri") or "").strip()
    if not uri:
        return None
    dec = item.get("decorations") or {}
    ident = dec.get("identity") or {}
    title = str(ident.get("name") or "").strip()
    if not title:
        return None

    creators = dec.get("creators") or []
    artists: list[str] = []
    artists_meta: list[dict[str, str]] = []
    for c in creators:
        c_ent = (c.get("entity") if isinstance(c, dict) else None) or {}
        c_name = (((c_ent.get("decorations") or {}).get("identity") or {}).get("name") or "").strip()
        c_uri = str(c_ent.get("uri") or (c.get("uri") if isinstance(c, dict) else "") or "").strip()
        c_id = c_uri.split(":")[-1] if ":artist:" in c_uri else ""
        if c_name:
            artists.append(c_name)
            artists_meta.append({"id": c_id, "name": c_name})

    parent_ent = ((dec.get("parent") or {}).get("entity") if isinstance(dec.get("parent"), dict) else None) or {}
    album_name = (((parent_ent.get("decorations") or {}).get("identity") or {}).get("name") or "").strip()

    covers = ((dec.get("visual_identity") or {}).get("cover")) or []
    cover_url = ""
    if isinstance(covers, list) and covers:
        for pref_size in ("large", "xlarge", "default", "small"):
            for cv in covers:
                if isinstance(cv, dict) and cv.get("size") == pref_size and cv.get("url"):
                    cover_url = str(cv["url"])
                    break
            if cover_url:
                break
        if not cover_url and isinstance(covers[0], dict):
            cover_url = str(covers[0].get("url") or "")

    dur_ms = int(((dec.get("playback") or {}).get("duration_ms")) or 0)
    tid = uri.split(":")[-1] if ":track:" in uri else ""

    return {
        "id": tid,
        "uri": uri,
        "title": title,
        "artist": ", ".join(artists),
        "artists": artists_meta,
        "album": album_name,
        "cover": cover_url,
        "duration_ms": dur_ms,
        "duration": int(round(dur_ms / 1000)) if dur_ms else 0,
        "source_url": f"https://open.spotify.com/track/{tid}" if tid else "",
        "format": "FLAC_24BIT_LOSSLESS",
        "codec": "LOSSLESS 24-BIT",
        "bitrate": 1411,
        "sample_rate": 44100,
    }


class SpotifySoloistManager:
    """Manages official Spotify Soloist headless WASAPI Lossless 24-bit/44.1kHz engine."""

    def __init__(self) -> None:
        self._proc: Optional[subprocess.Popen] = None
        self._log_fh = None
        self._ws_port: int = 0
        self._ws_conn: Any = None
        self._ws_task: Optional[asyncio.Task] = None
        self._queue_fill_task: Optional[asyncio.Task] = None
        self._lock = asyncio.Lock()
        self._queue_lock = asyncio.Lock()
        self._job_guard = _WinJobGuard()

        # Real-time state pushed by Soloist WebSocket events
        self._ws_connected: bool = False
        self._logged_in: bool = False
        self._is_active: bool = False
        self._status: str = "idle"  # idle | playing | paused | buffering
        self._item: Optional[dict[str, Any]] = None
        self._position_ms: int = 0
        self._pos_ts_ms: int = 0
        self._pos_speed: float = 0.0
        self._volume: int = 85
        self._shuffle: bool = False
        self._repeat_mode: str = "off"
        self._upcoming_queue: list[dict[str, Any]] = []
        self._queue_event: asyncio.Event = asyncio.Event()
        self._last_error: str = ""

        atexit.register(self.stop_sync)

    def is_installed(self) -> bool:
        p = _get_soloist_exe_path()
        return p.exists() and p.is_file()

    def has_api_key(self) -> bool:
        return SOLOIST_KEY_MARKER.exists() and (SOLOIST_DATA_DIR / "credentials").exists()

    def has_saved_credentials(self) -> bool:
        return self.has_api_key() and SOLOIST_PAIRED_MARKER.exists()

    def is_running(self) -> bool:
        return self._proc is not None and self._proc.poll() is None

    def _download_windows_soloist_sync(self) -> None:
        if os.name != "nt":
            raise RuntimeError("Descărcarea automată Soloist este configurată pentru Windows x64.")
        SOLOIST_BIN_DIR.mkdir(parents=True, exist_ok=True)
        zip_path = SOLOIST_BIN_DIR / "soloist_release_windows_x86_64.zip"
        req = urllib.request.Request(SOLOIST_WIN_URL, headers={"User-Agent": "Mozilla/5.0"})
        with urllib.request.urlopen(req, timeout=35) as resp, open(zip_path, "wb") as out_f:
            out_f.write(resp.read())
        try:
            with zipfile.ZipFile(zip_path, "r") as zf:
                zf.extractall(SOLOIST_BIN_DIR)
        finally:
            zip_path.unlink(missing_ok=True)

    async def ensure_binary(self, force_update: bool = False) -> None:
        if force_update or not self.is_installed():
            await asyncio.to_thread(self._download_windows_soloist_sync)

    async def set_api_key(self, api_key: str) -> dict[str, Any]:
        clean_key = (api_key or "").strip()
        if len(clean_key) < 12:
            raise ValueError("Cheia Spotify Soloist API pare prea scurtă. Copiaz-o complet din Spotify Developer Dashboard.")

        await self.ensure_binary(force_update=False)
        await self.stop()

        def _save_key_sync() -> None:
            SOLOIST_DATA_DIR.mkdir(parents=True, exist_ok=True)
            SOLOIST_CACHE_DIR.mkdir(parents=True, exist_ok=True)
            creationflags = getattr(subprocess, "CREATE_NO_WINDOW", 0)
            exe_p = _get_soloist_exe_path()
            res = subprocess.run(
                [str(exe_p), "setup-api-key", "--data-dir", str(SOLOIST_DATA_DIR)],
                input=clean_key + "\n",
                capture_output=True,
                text=True,
                timeout=10,
                creationflags=creationflags,
            )
            if res.returncode != 0:
                err_txt = (res.stderr or res.stdout or "Eroare la salvarea cheii Soloist.").strip()
                raise RuntimeError(err_txt)
            SOLOIST_KEY_MARKER.write_text(
                json.dumps({"configured": True, "updated_at": time.time()}),
                encoding="utf-8",
            )

        await asyncio.to_thread(_save_key_sync)
        self._last_error = ""
        return await self.start(open_pair_browser=False)

    def _current_interpolated_pos_ms(self) -> int:
        base = max(0, int(self._position_ms or 0))
        if self._status == "playing" and self._pos_speed > 0 and self._pos_ts_ms > 0:
            now_ms = int(time.time() * 1000)
            delta = max(0, now_ms - self._pos_ts_ms)
            est = base + int(round(delta * self._pos_speed))
            dur = int((self._item or {}).get("duration_ms") or 0)
            return min(dur, est) if dur > 0 else est
        return base

    def _handle_ws_event(self, ev: dict[str, Any]) -> None:
        etype = ev.get("type")
        if etype == "auth_state":
            was_logged = self._logged_in
            self._logged_in = bool(ev.get("logged_in"))
            self._is_active = bool(ev.get("is_active"))
            if self._logged_in:
                try:
                    SOLOIST_PAIRED_MARKER.write_text(
                        json.dumps({"paired": True, "ts": time.time()}),
                        encoding="utf-8",
                    )
                except Exception:
                    pass
                if not was_logged and self._ws_conn is not None:
                    asyncio.create_task(self._send_ws({"type": "command", "command": "get_state"}))
                    asyncio.create_task(self._send_ws({"type": "command", "command": "get_queue", "limit": 20}))

        elif etype == "playback_state":
            self._status = str(ev.get("status") or "idle")
            self._is_active = bool(ev.get("is_active", self._is_active))
            if ev.get("volume") is not None:
                self._volume = int(ev.get("volume") or 0)
            opts = ev.get("options") or {}
            if "shuffle" in opts:
                self._shuffle = bool(opts.get("shuffle"))
            if opts.get("repeat") in ("off", "context", "track"):
                self._repeat_mode = str(opts["repeat"])
            pos = ev.get("position") or {}
            if "position_ms" in pos:
                self._position_ms = int(pos.get("position_ms") or 0)
                self._pos_ts_ms = int(pos.get("timestamp_ms") or int(time.time() * 1000))
                self._pos_speed = float(pos.get("speed") if pos.get("speed") is not None else (1.0 if self._status == "playing" else 0.0))
            parsed_item = _parse_soloist_entity(ev.get("item"))
            if parsed_item:
                self._item = parsed_item

        elif etype == "track_changed":
            parsed_item = _parse_soloist_entity(ev.get("item"))
            if parsed_item:
                if not self._item or self._item.get("uri") != parsed_item.get("uri"):
                    self._position_ms = 0
                    self._pos_ts_ms = int(time.time() * 1000)
                self._item = parsed_item
            if self._ws_conn is not None:
                asyncio.create_task(self._send_ws({"type": "command", "command": "get_queue", "limit": 25}))

        elif etype == "playback_changed":
            new_st = str(ev.get("status") or "idle")
            # Freeze interpolated position before pausing
            if self._status == "playing" and new_st != "playing":
                self._position_ms = self._current_interpolated_pos_ms()
                self._pos_ts_ms = int(time.time() * 1000)
                self._pos_speed = 0.0
            elif new_st == "playing" and self._status != "playing":
                self._pos_ts_ms = int(time.time() * 1000)
                self._pos_speed = 1.0
            self._status = new_st

        elif etype == "position_sync":
            pos = ev.get("position") or {}
            self._position_ms = int(pos.get("position_ms") or 0)
            self._pos_ts_ms = int(pos.get("timestamp_ms") or int(time.time() * 1000))
            self._pos_speed = float(pos.get("speed") if pos.get("speed") is not None else 0.0)

        elif etype == "volume_changed":
            if ev.get("volume") is not None:
                self._volume = int(ev.get("volume") or 0)

        elif etype == "device_changed":
            self._is_active = bool(ev.get("is_active"))

        elif etype == "options_changed":
            opts = ev.get("options") or {}
            if "shuffle" in opts:
                self._shuffle = bool(opts.get("shuffle"))
            if opts.get("repeat") in ("off", "context", "track"):
                self._repeat_mode = str(opts["repeat"])

        elif etype in ("queue_changed", "command_result"):
            raw_upcoming = ev.get("upcoming")
            if raw_upcoming is None and isinstance(ev.get("data"), dict):
                raw_upcoming = ev["data"].get("upcoming")
            if raw_upcoming is None and etype == "queue_changed":
                raw_upcoming = ev.get("queue") or []
            if isinstance(raw_upcoming, list):
                q_out: list[dict[str, Any]] = []
                for entry in raw_upcoming[:30]:
                    ent = entry.get("item") if isinstance(entry, dict) and "item" in entry else entry
                    parsed = _parse_soloist_entity(ent)
                    if parsed:
                        q_out.append(
                            {
                                "id": parsed["id"],
                                "uri": parsed["uri"],
                                "title": parsed["title"],
                                "artist": parsed["artist"],
                                "thumbnail": parsed["cover"],
                                "cover_small": parsed["cover"],
                            }
                        )
                self._upcoming_queue = q_out
                self._queue_event.set()

        elif etype == "error":
            self._last_error = str(ev.get("message") or "")

    async def _send_ws(self, payload: dict[str, Any]) -> bool:
        conn = self._ws_conn
        if conn is None:
            return False
        try:
            await conn.send(json.dumps(payload))
            return True
        except Exception:
            return False

    async def _ws_listen_loop(self, port: int) -> None:
        url = f"ws://127.0.0.1:{port}"
        while self.is_running():
            try:
                async with websockets.connect(url, ping_interval=20, ping_timeout=10) as ws:
                    self._ws_conn = ws
                    self._ws_connected = True
                    await ws.send(json.dumps({"type": "command", "command": "get_auth_state"}))
                    async for raw_msg in ws:
                        try:
                            ev = json.loads(raw_msg)
                            if isinstance(ev, dict):
                                self._handle_ws_event(ev)
                        except Exception:
                            pass
            except asyncio.CancelledError:
                break
            except Exception:
                self._ws_connected = False
                self._ws_conn = None
                await asyncio.sleep(0.35)
        self._ws_connected = False
        self._ws_conn = None

    async def start(self, open_pair_browser: bool = False, _retried_expiry: bool = False) -> dict[str, Any]:
        await self.ensure_binary(force_update=False)
        if not self.has_api_key():
            return await self.get_status()

        needs_retry = False
        async with self._lock:
            if not self.is_running():
                SOLOIST_DATA_DIR.mkdir(parents=True, exist_ok=True)
                SOLOIST_CACHE_DIR.mkdir(parents=True, exist_ok=True)
                ws_port_file = SOLOIST_DATA_DIR / "ws.port"
                ws_port_file.unlink(missing_ok=True)

                try:
                    if self._log_fh:
                        self._log_fh.close()
                except Exception:
                    pass
                self._log_fh = open(SOLOIST_LOG, "w", encoding="utf-8")
                creationflags = getattr(subprocess, "CREATE_NO_WINDOW", 0)

                self._logged_in = False
                self._is_active = False
                self._status = "idle"
                self._last_error = ""

                exe_p = _get_soloist_exe_path()
                self._proc = subprocess.Popen(
                    [
                        str(exe_p),
                        "-n",
                        DEVICE_NAME,
                        "-D",
                        str(SOLOIST_DATA_DIR),
                        "-C",
                        str(SOLOIST_CACHE_DIR),
                        "-z",
                        "256",
                        "-i",
                        "85",
                        "-w",
                        "127.0.0.1:0",
                    ],
                    cwd=str(SOLOIST_ROOT),
                    stdout=self._log_fh,
                    stderr=subprocess.STDOUT,
                    creationflags=creationflags,
                )
                if self._proc.pid:
                    self._job_guard.assign(self._proc.pid)

                # Wait up to 4.5s for ws.port file
                ws_port = 0
                deadline = time.monotonic() + 4.5
                while time.monotonic() < deadline:
                    rc = self._proc.poll()
                    if rc is not None:
                        if self._log_fh:
                            try:
                                self._log_fh.close()
                            except Exception:
                                pass
                            self._log_fh = None
                        self._proc = None
                        if rc == 10 and not _retried_expiry:
                            # Official Soloist 90-day build expired -> release lock, auto-update & retry once!
                            needs_retry = True
                            break
                        log_tail = ""
                        try:
                            if SOLOIST_LOG.exists():
                                log_tail = SOLOIST_LOG.read_text(encoding="utf-8", errors="replace").strip()[-300:]
                        except Exception:
                            pass
                        self._last_error = log_tail or f"Soloist s-a oprit (cod {rc}). Verifică cheia API Soloist."
                        break
                    if ws_port_file.exists():
                        try:
                            txt = ws_port_file.read_text(encoding="utf-8").strip()
                            if txt.isdigit() and int(txt) > 0:
                                ws_port = int(txt)
                                break
                        except Exception:
                            pass
                    await asyncio.sleep(0.12)

                if ws_port > 0:
                    self._ws_port = ws_port
                    if self._ws_task and not self._ws_task.done():
                        self._ws_task.cancel()
                    self._ws_task = asyncio.create_task(self._ws_listen_loop(ws_port))

        if needs_retry:
            await self.ensure_binary(force_update=True)
            return await self.start(open_pair_browser=open_pair_browser, _retried_expiry=True)

        # Wait briefly for initial auth_state frame
        deadline_ws = time.monotonic() + 2.2
        while time.monotonic() < deadline_ws:
            if not self.is_running():
                break
            if self._ws_connected and (self._logged_in or not SOLOIST_PAIRED_MARKER.exists()):
                break
            await asyncio.sleep(0.12)

        return await self.get_status()

    def stop_sync(self) -> None:
        proc = self._proc
        self._proc = None
        if proc is not None and proc.poll() is None:
            try:
                proc.terminate()
                proc.wait(timeout=1.5)
            except Exception:
                try:
                    proc.kill()
                except Exception:
                    pass
        if self._log_fh:
            try:
                self._log_fh.close()
            except Exception:
                pass
            self._log_fh = None

    async def stop(self) -> dict[str, Any]:
        async with self._lock:
            if self._queue_fill_task and not self._queue_fill_task.done():
                self._queue_fill_task.cancel()
                self._queue_fill_task = None
            if self._ws_task and not self._ws_task.done():
                self._ws_task.cancel()
                self._ws_task = None
            if self._ws_conn is not None:
                try:
                    await self._ws_conn.close()
                except Exception:
                    pass
                self._ws_conn = None
            self._ws_connected = False
            self._logged_in = False
            self._is_active = False
            self._status = "idle"
            await asyncio.to_thread(self.stop_sync)
        return await self.get_status()

    async def reset_auth(self) -> dict[str, Any]:
        await self.stop()
        try:
            SOLOIST_PAIRED_MARKER.unlink(missing_ok=True)
        except Exception:
            pass
        return await self.get_status()

    def _read_device_id(self) -> str:
        dev_file = SOLOIST_DATA_DIR / ".device_id"
        if dev_file.exists():
            try:
                return dev_file.read_text(encoding="utf-8", errors="replace").strip()
            except Exception:
                pass
        return ""

    async def get_status(self) -> dict[str, Any]:
        installed = self.is_installed()
        has_key = self.has_api_key()
        has_creds = self.has_saved_credentials()
        running = self.is_running()
        ram_mb = _get_pid_ram_mb(self._proc.pid) if (running and self._proc and self._proc.pid) else 0
        dev_id = self._read_device_id()

        player_dict = None
        if running and self._logged_in:
            tr_copy = None
            if self._item:
                tr_copy = dict(self._item)
                tr_copy["position_ms"] = self._current_interpolated_pos_ms()
            playing = self._status == "playing"
            paused = self._status == "paused"
            stopped = self._status == "idle"
            player_dict = {
                "device_id": dev_id,
                "device_name": DEVICE_NAME,
                "stopped": stopped,
                "paused": paused or stopped,
                "playing": playing,
                "buffering": self._status == "buffering",
                "volume": self._volume,
                "volume_norm": round(self._volume / 100.0, 3),
                "shuffle": self._shuffle,
                "repeat_mode": self._repeat_mode,
                "is_active": self._is_active,
                "track": tr_copy,
            }

        return {
            "engine_type": "soloist_lossless",
            "installed": installed,
            "has_api_key": has_key,
            "has_saved_credentials": has_creds,
            "running": running,
            "playback_ready": bool(running and self._ws_connected and self._logged_in),
            "authenticated": bool(running and self._logged_in),
            "ram_mb": ram_mb,
            "port": self._ws_port,
            "device_id": dev_id,
            "device_name": DEVICE_NAME,
            "dashboard_url": SOLOIST_DASHBOARD_URL,
            "error": self._last_error,
            "player": player_dict,
        }

    async def _refresh_queue_delayed(self, delay_sec: float = 0.35) -> None:
        await asyncio.sleep(delay_sec)
        if self.is_running() and self._logged_in and self._ws_conn is not None:
            await self._send_ws({"type": "command", "command": "get_queue", "limit": 25})

    async def _resolve_connect_device_id(self, spotify_web_session: Any) -> str:
        if spotify_web_session is None:
            return self._read_device_id()
        try:
            devs = await spotify_web_session.get_devices()
            target = next((d for d in devs if d.get("name") == DEVICE_NAME and d.get("id")), None)
            if target:
                return str(target["id"])
        except Exception:
            pass
        return self._read_device_id()

    async def play(
        self,
        uris: Optional[list[str]] = None,
        context_uri: str = "",
        offset_uri: str = "",
        spotify_web_session: Any = None,
    ) -> dict[str, Any]:
        st = await self.get_status()
        if not st.get("running"):
            st = await self.start(open_pair_browser=False)
        if not st.get("authenticated"):
            raise RuntimeError(
                f"Selectează o singură dată dispozitivul '{DEVICE_NAME}' din Spotify (telefon sau open.spotify.com) pentru asociere Lossless!"
            )

        if self._queue_fill_task and not self._queue_fill_task.done():
            self._queue_fill_task.cancel()
            self._queue_fill_task = None

        # Clear stale cached queue immediately on playlist / track switch!
        self._upcoming_queue = []

        if not self._is_active:
            await self._send_ws({"type": "command", "command": "activate"})
            await asyncio.sleep(0.18)

        clean_uris = [u for u in (uris or []) if u and ":track:" in str(u)]

        # 1. Context URI (playlist / album / artist):
        # Use Spotify Web API play_on_device on the Soloist device so Spotify NATIVELY replaces
        # the full playback context & upcoming queue cleanly (zero stale tracks from prior playlists!).
        if context_uri:
            if spotify_web_session is not None:
                try:
                    dev_id = await self._resolve_connect_device_id(spotify_web_session)
                    if dev_id:
                        await spotify_web_session.play_on_device(
                            device_id=dev_id,
                            context_uri=context_uri,
                            offset_uri=offset_uri or "",
                        )
                        self._queue_fill_task = asyncio.create_task(self._refresh_queue_delayed(0.45))
                        return {"ok": True, "engine": "soloist_lossless"}
                except Exception:
                    pass
            # Direct WS fallback when Web API is unavailable
            await self._send_ws({"type": "command", "command": "play", "uri": offset_uri or context_uri})
            self._queue_fill_task = asyncio.create_task(self._refresh_queue_delayed(0.45))
            return {"ok": True, "engine": "soloist_lossless"}

        # 2. Track URIs list (Liked Songs, Search, Explore Top Charts, Queue click):
        # Prefer Spotify Web API play_on_device(uris=...) so Spotify replaces the context with the
        # exact 50-track list WITHOUT spamming persistent add_to_queue items that get stuck forever!
        if clean_uris:
            start_idx = 0
            if offset_uri and offset_uri in clean_uris:
                start_idx = clean_uris.index(offset_uri)
            ordered_uris = clean_uris[start_idx : start_idx + 50]
            if spotify_web_session is not None:
                try:
                    dev_id = await self._resolve_connect_device_id(spotify_web_session)
                    if dev_id:
                        await spotify_web_session.play_on_device(
                            device_id=dev_id,
                            uris=ordered_uris,
                        )
                        self._queue_fill_task = asyncio.create_task(self._refresh_queue_delayed(0.45))
                        return {"ok": True, "engine": "soloist_lossless"}
                except Exception:
                    pass
            # Direct WS fallback: play first track cleanly (no persistent add_to_queue spam!)
            ok = await self._send_ws({"type": "command", "command": "play", "uri": ordered_uris[0]})
            if not ok:
                raise RuntimeError("Conexiunea locală WebSocket către Spotify Soloist nu este activă.")
            self._queue_fill_task = asyncio.create_task(self._refresh_queue_delayed(0.45))
            return {"ok": True, "engine": "soloist_lossless"}

        # 3. Resume current
        await self._send_ws({"type": "command", "command": "play"})
        return {"ok": True, "engine": "soloist_lossless"}

    async def command(self, action: str, value: Any = None) -> dict[str, Any]:
        if not self.is_running() or not self._ws_connected:
            return {"ok": False, "detail": "Spotify Soloist nu rulează."}

        act = (action or "").strip().lower()
        if act == "playpause":
            cmd_name = "pause" if self._status == "playing" else "play"
            ok = await self._send_ws({"type": "command", "command": cmd_name})
        elif act == "pause":
            ok = await self._send_ws({"type": "command", "command": "pause"})
        elif act in ("resume", "play"):
            ok = await self._send_ws({"type": "command", "command": "play"})
        elif act == "next":
            ok = await self._send_ws({"type": "command", "command": "skip_next"})
        elif act == "prev":
            ok = await self._send_ws({"type": "command", "command": "skip_prev"})
        elif act == "seek":
            pos_ms = max(0, int(round(float(value or 0))))
            self._position_ms = pos_ms
            self._pos_ts_ms = int(time.time() * 1000)
            ok = await self._send_ws({"type": "command", "command": "seek", "position_ms": pos_ms})
        elif act == "volume":
            vol_int = max(0, min(100, int(round(float(value if value is not None else 85)))))
            self._volume = vol_int
            ok = await self._send_ws({"type": "command", "command": "set_volume", "volume": vol_int})
        elif act == "shuffle":
            en = bool(value)
            self._shuffle = en
            ok = await self._send_ws({"type": "command", "command": "set_shuffle", "enabled": en})
            if ok:
                asyncio.create_task(self._refresh_queue_delayed(0.35))
        elif act == "repeat":
            mode = str(value or "off").lower()
            self._repeat_mode = mode if mode in ("off", "context", "track") else "off"
            if mode == "track":
                await self._send_ws({"type": "command", "command": "set_repeat_context", "enabled": False})
                ok = await self._send_ws({"type": "command", "command": "set_repeat_track", "enabled": True})
            elif mode == "context":
                await self._send_ws({"type": "command", "command": "set_repeat_track", "enabled": False})
                ok = await self._send_ws({"type": "command", "command": "set_repeat_context", "enabled": True})
            else:
                await self._send_ws({"type": "command", "command": "set_repeat_track", "enabled": False})
                ok = await self._send_ws({"type": "command", "command": "set_repeat_context", "enabled": False})
        elif act == "add_to_queue":
            uri = str(value or "").strip()
            if not uri:
                return {"ok": False, "detail": "URI invalid pentru coadă."}
            if not self._is_active:
                await self._send_ws({"type": "command", "command": "activate"})
                await asyncio.sleep(0.15)
            ok = await self._send_ws({"type": "command", "command": "add_to_queue", "uri": uri})
            if ok:
                asyncio.create_task(self._refresh_queue_delayed(0.22))
        elif act == "activate":
            ok = await self._send_ws({"type": "command", "command": "activate"})
        else:
            raise ValueError(f"Comandă necunoscută: {act}")

        return {"ok": ok}

    async def get_queue(self) -> Optional[list[dict[str, Any]]]:
        if not self.is_running() or not self._logged_in or self._ws_conn is None:
            return None
        async with self._queue_lock:
            self._queue_event.clear()
            sent = await self._send_ws({"type": "command", "command": "get_queue", "limit": 25})
            if not sent:
                return None
            try:
                await asyncio.wait_for(self._queue_event.wait(), timeout=0.9)
                return list(self._upcoming_queue)
            except asyncio.TimeoutError:
                return list(self._upcoming_queue) if self._upcoming_queue else None


librespot_engine = SpotifySoloistManager()
