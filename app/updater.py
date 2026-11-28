from __future__ import annotations

import asyncio
import os
import subprocess
import sys
import tempfile
import time
from pathlib import Path
from typing import Any, Callable, Optional

import httpx

from .paths import IS_FROZEN, IS_PORTABLE
from .version import (
    APP_VERSION,
    RELEASES_API_URL,
    RELEASES_PAGE_URL,
    is_newer_version,
    normalize_version,
)


class AppUpdater:
    def __init__(self) -> None:
        self._broadcaster: Optional[Callable[[dict[str, Any]], None]] = None
        self._lock = asyncio.Lock()
        self.state: dict[str, Any] = {
            "current_version": APP_VERSION,
            "latest_version": APP_VERSION,
            "has_update": False,
            "status": "idle",  # idle | checking | up_to_date | available | downloading | installing | downloaded_portable | error
            "stage": "",
            "progress": 0.0,
            "asset_name": "",
            "asset_size_mb": 0.0,
            "download_url": "",
            "release_url": RELEASES_PAGE_URL,
            "release_notes": "",
            "is_frozen": IS_FROZEN,
            "is_portable": IS_PORTABLE,
            "can_auto_install": bool(IS_FROZEN and not IS_PORTABLE),
            "downloaded_path": "",
            "error": "",
            "checked_at": 0.0,
        }

    def set_broadcaster(self, cb: Callable[[dict[str, Any]], None]) -> None:
        self._broadcaster = cb

    def _emit(self) -> None:
        if self._broadcaster:
            try:
                self._broadcaster(dict(self.state))
            except Exception:
                pass

    def get_status(self) -> dict[str, Any]:
        return dict(self.state)

    async def check_for_updates(self) -> dict[str, Any]:
        if self.state["status"] in ("downloading", "installing"):
            return self.get_status()

        self.state["status"] = "checking"
        self.state["stage"] = "Se verifică GitHub Releases..."
        self.state["error"] = ""
        self._emit()

        headers = {
            "Accept": "application/vnd.github+json",
            "User-Agent": f"AuraStudioPro/{APP_VERSION}",
        }
        try:
            async with httpx.AsyncClient(follow_redirects=True, timeout=12.0, headers=headers) as client:
                r = await client.get(RELEASES_API_URL)
                if r.status_code == 404:
                    self.state.update(
                        {
                            "status": "up_to_date",
                            "stage": "Nu există încă un release mai nou.",
                            "has_update": False,
                            "checked_at": time.time(),
                        }
                    )
                    self._emit()
                    return self.get_status()
                r.raise_for_status()
                data = r.json()

            tag_raw = str(data.get("tag_name") or "").strip()
            latest_ver = normalize_version(tag_raw)
            has_upd = is_newer_version(latest_ver, APP_VERSION)
            assets = data.get("assets") or []

            setup_asset = None
            portable_asset = None
            for a in assets:
                nm = str(a.get("name") or "")
                low = nm.lower()
                if low.endswith(".exe") and "setup" in low:
                    setup_asset = a
                elif low.endswith(".zip") and "portable" in low:
                    portable_asset = a

            chosen = portable_asset if (IS_PORTABLE and portable_asset) else (setup_asset or portable_asset)
            dl_url = str((chosen or {}).get("browser_download_url") or "")
            asset_name = str((chosen or {}).get("name") or "")
            asset_size_mb = round(int((chosen or {}).get("size") or 0) / (1024 * 1024), 1)

            self.state.update(
                {
                    "latest_version": latest_ver,
                    "has_update": has_upd,
                    "status": "available" if has_upd else "up_to_date",
                    "stage": (
                        f"Versiunea v{latest_ver} este disponibilă!"
                        if has_upd
                        else f"Ești la zi (v{APP_VERSION})."
                    ),
                    "progress": 0.0,
                    "asset_name": asset_name,
                    "asset_size_mb": asset_size_mb,
                    "download_url": dl_url,
                    "release_url": str(data.get("html_url") or RELEASES_PAGE_URL),
                    "release_notes": str(data.get("body") or "").strip()[:1200],
                    "can_auto_install": bool(IS_FROZEN and not IS_PORTABLE and setup_asset),
                    "error": "",
                    "checked_at": time.time(),
                }
            )
            self._emit()
            return self.get_status()
        except Exception as exc:
            self.state.update(
                {
                    "status": "error",
                    "stage": "Nu s-au putut verifica actualizările.",
                    "error": str(exc),
                    "checked_at": time.time(),
                }
            )
            self._emit()
            return self.get_status()

    async def start_install(self) -> dict[str, Any]:
        if self.state["status"] in ("downloading", "installing"):
            return self.get_status()

        if not self.state.get("download_url") or not self.state.get("has_update"):
            await self.check_for_updates()
            if not self.state.get("has_update"):
                return self.get_status()

        if not self.state.get("download_url"):
            self.state.update(
                {
                    "status": "error",
                    "error": "Nu s-a găsit fișierul de instalare în ultimul Release.",
                }
            )
            self._emit()
            return self.get_status()

        asyncio.create_task(self._download_and_apply())
        return self.get_status()

    async def _download_and_apply(self) -> None:
        async with self._lock:
            dl_url = self.state["download_url"]
            asset_name = self.state["asset_name"] or "Aura-Studio-Pro-Setup.exe"
            latest_ver = self.state["latest_version"]

            self.state.update(
                {
                    "status": "downloading",
                    "stage": f"Se descarcă {asset_name}...",
                    "progress": 1.0,
                    "error": "",
                }
            )
            self._emit()

            try:
                if IS_PORTABLE or not IS_FROZEN:
                    dest_dir = Path.home() / "Downloads"
                    dest_dir.mkdir(parents=True, exist_ok=True)
                    stem = Path(asset_name).stem
                    suf = Path(asset_name).suffix or ".exe"
                    dest_file = dest_dir / f"{stem}-v{latest_ver}{suf}"
                else:
                    dest_dir = Path(tempfile.gettempdir()) / "AuraStudioUpdate"
                    dest_dir.mkdir(parents=True, exist_ok=True)
                    dest_file = dest_dir / asset_name

                part_file = dest_file.with_suffix(dest_file.suffix + ".part")
                headers = {"User-Agent": f"AuraStudioPro/{APP_VERSION}"}
                last_emit = 0.0

                async with httpx.AsyncClient(follow_redirects=True, timeout=None, headers=headers) as client:
                    async with client.stream("GET", dl_url) as resp:
                        resp.raise_for_status()
                        total = int(resp.headers.get("content-length") or 0)
                        done = 0
                        with open(part_file, "wb") as f:
                            async for chunk in resp.aiter_bytes(262144):
                                f.write(chunk)
                                done += len(chunk)
                                now = time.monotonic()
                                if now - last_emit >= 0.25:
                                    pct = round((done / total) * 100.0, 1) if total > 0 else 50.0
                                    mb_done = round(done / (1024 * 1024), 1)
                                    mb_tot = round(total / (1024 * 1024), 1) if total > 0 else self.state["asset_size_mb"]
                                    self.state["progress"] = min(99.0, pct)
                                    self.state["stage"] = f"Se descarcă v{latest_ver}: {mb_done} / {mb_tot} MB ({int(pct)}%)"
                                    self._emit()
                                    last_emit = now

                if total > 0 and part_file.stat().st_size < total:
                    part_file.unlink(missing_ok=True)
                    raise RuntimeError("Descărcarea a fost întreruptă incomplet.")
                if part_file.stat().st_size < 10_000_000:
                    part_file.unlink(missing_ok=True)
                    raise RuntimeError("Fișierul descărcat este invalid sau corupt.")

                part_file.replace(dest_file)

                # Portable or dev mode: reveal downloaded package in Explorer
                if not IS_FROZEN or IS_PORTABLE or not dest_file.name.lower().endswith(".exe"):
                    self.state.update(
                        {
                            "status": "downloaded_portable",
                            "progress": 100.0,
                            "downloaded_path": str(dest_file),
                            "stage": f"Actualizarea v{latest_ver} a fost descărcată în Downloads!",
                        }
                    )
                    self._emit()
                    if os.name == "nt":
                        subprocess.Popen(["explorer.exe", f"/select,{str(dest_file)}"])
                    return

                # Installed Windows .exe mode: hand off silently to Inno Setup and auto-restart
                exe_path = Path(sys.executable).resolve()
                install_dir = exe_path.parent
                pid = os.getpid()
                bat_path = dest_dir / "apply_update.bat"

                bat_content = (
                    "@echo off\r\n"
                    "setlocal\r\n"
                    f'set "TARGET_PID={pid}"\r\n'
                    "for /L %%i in (1,1,30) do (\r\n"
                    '  tasklist /FI "PID eq %TARGET_PID%" 2>NUL | find /I "%TARGET_PID%" >NUL\r\n'
                    "  if errorlevel 1 goto :run_setup\r\n"
                    "  ping 127.0.0.1 -n 2 >NUL\r\n"
                    ")\r\n"
                    ":run_setup\r\n"
                    f'start "" /wait "{dest_file}" /SILENT /SUPPRESSMSGBOXES /NORESTART /SP- /CLOSEAPPLICATIONS /DIR="{install_dir}"\r\n'
                    f'start "" "{exe_path}"\r\n'
                    f'del /f /q "{dest_file}" >NUL 2>&1\r\n'
                )
                bat_path.write_text(bat_content, encoding="utf-8")

                self.state.update(
                    {
                        "status": "installing",
                        "progress": 100.0,
                        "downloaded_path": str(dest_file),
                        "stage": f"Se instalează v{latest_ver}... aplicația va reporni automat.",
                    }
                )
                self._emit()
                await asyncio.sleep(0.75)

                flags = (
                    getattr(subprocess, "CREATE_NO_WINDOW", 0)
                    | getattr(subprocess, "DETACHED_PROCESS", 0)
                    | getattr(subprocess, "CREATE_NEW_PROCESS_GROUP", 0)
                )
                subprocess.Popen(
                    ["cmd.exe", "/c", str(bat_path)],
                    creationflags=flags,
                    close_fds=True,
                )
                await asyncio.sleep(0.25)
                os._exit(0)
            except Exception as exc:
                self.state.update(
                    {
                        "status": "error",
                        "stage": "Eroare la actualizare.",
                        "error": str(exc),
                    }
                )
                self._emit()


updater = AppUpdater()
