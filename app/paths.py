from __future__ import annotations

import os
import shutil
import sys
from pathlib import Path

IS_FROZEN = bool(getattr(sys, "frozen", False))
IS_PORTABLE = False

if IS_FROZEN:
    EXE_DIR = Path(sys.executable).resolve().parent
    MEI_DIR = Path(getattr(sys, "_MEIPASS", EXE_DIR))
    ASSET_ROOT = EXE_DIR if (EXE_DIR / "static").exists() else MEI_DIR

    if (EXE_DIR / ".portable").exists():
        IS_PORTABLE = True
        DATA_ROOT = EXE_DIR
        RUNTIME_DIR = DATA_ROOT / ".runtime"
        DEFAULT_DOWNLOAD_DIR = DATA_ROOT / "downloads"
    else:
        local_appdata = Path(os.environ.get("LOCALAPPDATA") or (Path.home() / "AppData" / "Local"))
        DATA_ROOT = local_appdata / "AuraMusic"
        legacy_root = local_appdata / "AuraStudioPro"
        if legacy_root.exists() and not DATA_ROOT.exists():
            try:
                shutil.copytree(legacy_root, DATA_ROOT, dirs_exist_ok=True)
            except Exception:
                pass
        RUNTIME_DIR = DATA_ROOT / ".runtime"
        DEFAULT_DOWNLOAD_DIR = Path.home() / "Downloads" / "Aura Music"

    if (EXE_DIR / ".runtime" / "bin").exists():
        BIN_DIR = EXE_DIR / ".runtime" / "bin"
    else:
        BIN_DIR = ASSET_ROOT / ".runtime" / "bin"
else:
    ASSET_ROOT = Path(__file__).resolve().parent.parent
    DATA_ROOT = ASSET_ROOT
    RUNTIME_DIR = DATA_ROOT / ".runtime"
    DEFAULT_DOWNLOAD_DIR = DATA_ROOT / "downloads"
    BIN_DIR = ASSET_ROOT / ".runtime" / "bin"

ROOT_DIR = DATA_ROOT
STATIC_DIR = ASSET_ROOT / "static"

if (ASSET_ROOT / "assets" / "icons" / "icon.ico").exists():
    ICO_PATH = ASSET_ROOT / "assets" / "icons" / "icon.ico"
elif (ASSET_ROOT / "assets" / "aura_music.ico").exists():
    ICO_PATH = ASSET_ROOT / "assets" / "aura_music.ico"
elif (ASSET_ROOT / ".runtime" / "aura_music.ico").exists():
    ICO_PATH = ASSET_ROOT / ".runtime" / "aura_music.ico"
elif (ASSET_ROOT / "assets" / "aura_studio.ico").exists():
    ICO_PATH = ASSET_ROOT / "assets" / "aura_studio.ico"
else:
    ICO_PATH = ASSET_ROOT / ".runtime" / "aura_studio.ico"

RUNTIME_DIR.mkdir(parents=True, exist_ok=True)
os.environ["PATH"] = f"{BIN_DIR}{os.pathsep}{os.environ.get('PATH', '')}"
