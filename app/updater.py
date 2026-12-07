from __future__ import annotations

import asyncio
import os
import subprocess
import sys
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


def _get_windows_downloads_dir() -> Path:
    """Resolve the user's actual Windows Downloads folder (supports custom D:\\Downloads relocation)."""
    if os.name == "nt":
        try:
            import ctypes
            from ctypes import wintypes

            class _GUID(ctypes.Structure):
                _fields_ = [
                    ("Data1", wintypes.DWORD),
                    ("Data2", wintypes.WORD),
                    ("Data3", wintypes.WORD),
                    ("Data4", ctypes.c_ubyte * 8),
                ]

            # FOLDERID_Downloads = {374DE290-123F-4565-9164-39C4925E467B}
            fid = _GUID(
                0x374DE290,
                0x123F,
                0x4565,
                (ctypes.c_ubyte * 8)(0x91, 0x64, 0x39, 0xC4, 0x92, 0x5E, 0x46, 0x7B),
            )
            p_path = ctypes.c_wchar_p()
            shell32 = ctypes.windll.shell32
            ole32 = ctypes.windll.ole32
            hr = shell32.SHGetKnownFolderPath(ctypes.byref(fid), 0, None, ctypes.byref(p_path))
            if hr == 0 and p_path.value:
                res = Path(p_path.value)
                ole32.CoTaskMemFree(p_path)
                res.mkdir(parents=True, exist_ok=True)
                return res
        except Exception:
            pass
    dl = Path.home() / "Downloads"
    dl.mkdir(parents=True, exist_ok=True)
    return dl


def _release_app_mutex_if_held() -> None:
    """Release AuraMusicSingleInstanceMutex before launching Inno Setup so Setup never blocks on 'app is running'."""
    try:
        mod = sys.modules.get("app.desktop_app") or sys.modules.get("__main__")
        rel = getattr(mod, "release_single_instance_mutex", None)
        if callable(rel):
            rel()
    except Exception:
        pass


def _launch_installer_interactive(exe_file: Path) -> bool:
    """Launch Windows installer .exe interactively (normal Next -> Next -> Install wizard, UAC-aware)."""
    _release_app_mutex_if_held()
    if os.name == "nt":
        try:
            import ctypes

            # ShellExecuteW('open', ..., SW_SHOWNORMAL=1) respects UAC manifest & opens visible wizard!
            rc = ctypes.windll.shell32.ShellExecuteW(
                None,
                "open",
                str(exe_file),
                None,
                str(exe_file.parent),
                1,
            )
            if int(rc) > 32:
                return True
        except Exception:
            pass
        try:
            os.startfile(str(exe_file))
            return True
        except Exception:
            pass
    try:
        subprocess.Popen([str(exe_file)], cwd=str(exe_file.parent), close_fds=True)
        return True
    except Exception:
        return False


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
            "can_auto_install": True,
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
            "User-Agent": f"AuraMusic/{APP_VERSION}",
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
                    "can_auto_install": bool(setup_asset),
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

        # Fast-path: if the installer for this version is already downloaded in Downloads, launch it directly!
        existing_path_str = str(self.state.get("downloaded_path") or "").strip()
        if existing_path_str and self.state.get("status") == "downloaded_portable":
            existing_file = Path(existing_path_str)
            if existing_file.is_file() and existing_file.name.lower().endswith(".exe") and existing_file.stat().st_size >= 10_000_000:
                if _launch_installer_interactive(existing_file):
                    latest_ver = self.state.get("latest_version") or ""
                    self.state.update(
                        {
                            "status": "installing" if (IS_FROZEN and not IS_PORTABLE) else "downloaded_portable",
                            "progress": 100.0,
                            "stage": f"Installer-ul v{latest_ver} a pornit din Downloads! Urmează pașii Next → Install.",
                            "error": "",
                        }
                    )
                    self._emit()
                    if IS_FROZEN and not IS_PORTABLE:
                        asyncio.create_task(self._close_installed_app_soon())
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

        self.state.update(
            {
                "status": "downloading",
                "stage": f"Se pregătește descărcarea în Downloads (v{self.state['latest_version']})...",
                "progress": 1.0,
                "error": "",
            }
        )
        self._emit()
        asyncio.create_task(self._download_and_apply())
        return self.get_status()

    async def _close_installed_app_soon(self) -> None:
        """Close installed desktop app cleanly after launching installer so files aren't locked during setup."""
        await asyncio.sleep(0.85)
        import threading

        def _close_windows() -> None:
            try:
                import webview
                for w in list(getattr(webview, "windows", []) or []):
                    try:
                        w.destroy()
                    except Exception:
                        pass
            except Exception:
                pass

        threading.Thread(target=_close_windows, daemon=True).start()
        await asyncio.sleep(0.35)
        os._exit(0)

    async def _download_and_apply(self) -> None:
        async with self._lock:
            dl_url = self.state["download_url"]
            asset_name = self.state["asset_name"] or "Aura-Music-Pro-Setup.exe"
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
                # Always save update installer directly in the user's PC Downloads folder
                dest_dir = _get_windows_downloads_dir()
                stem = Path(asset_name).stem
                suf = Path(asset_name).suffix or ".exe"
                if latest_ver and latest_ver.lower() not in stem.lower():
                    dest_file = dest_dir / f"{stem}-v{latest_ver}{suf}"
                else:
                    dest_file = dest_dir / f"{stem}{suf}"

                part_file = dest_file.with_suffix(dest_file.suffix + ".part")
                headers = {"User-Agent": f"AuraMusic/{APP_VERSION}"}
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
                                    self.state["stage"] = f"Se descarcă în Downloads (v{latest_ver}): {mb_done} / {mb_tot} MB ({int(pct)}%)"
                                    self._emit()
                                    last_emit = now

                if total > 0 and part_file.stat().st_size < total:
                    part_file.unlink(missing_ok=True)
                    raise RuntimeError("Descărcarea a fost întreruptă incomplet.")
                if part_file.stat().st_size < 10_000_000:
                    part_file.unlink(missing_ok=True)
                    raise RuntimeError("Fișierul descărcat este invalid sau corupt.")

                try:
                    part_file.replace(dest_file)
                except PermissionError:
                    # If an older copy with the exact same name is still open in Downloads, save alongside it
                    alt_file = dest_file.with_name(f"{dest_file.stem}-{int(time.time())}{dest_file.suffix}")
                    part_file.replace(alt_file)
                    dest_file = alt_file

                # Non-.exe portable archive: reveal in Downloads via Explorer
                if not dest_file.name.lower().endswith(".exe"):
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

                # Interactive .exe installer (NO /SILENT!): launch normally so user clicks Next -> Next -> Install
                launched = _launch_installer_interactive(dest_file)
                if not launched:
                    if os.name == "nt":
                        subprocess.Popen(["explorer.exe", f"/select,{str(dest_file)}"])
                    raise RuntimeError(
                        f"Installer-ul a fost salvat în {dest_file}, dar nu a putut fi pornit automat. Deschide-l manual din Downloads."
                    )

                self.state.update(
                    {
                        "status": "installing" if (IS_FROZEN and not IS_PORTABLE) else "downloaded_portable",
                        "progress": 100.0,
                        "downloaded_path": str(dest_file),
                        "stage": f"Installer-ul v{latest_ver} a pornit din Downloads! Urmează pașii Next → Install.",
                    }
                )
                self._emit()

                # Close installed desktop app cleanly after launching installer so files aren't locked during setup
                if IS_FROZEN and not IS_PORTABLE:
                    await self._close_installed_app_soon()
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
