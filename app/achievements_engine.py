from __future__ import annotations

import datetime
import hashlib
import json
import os
import threading
import time
from pathlib import Path
from typing import Any, Callable, Optional

from .database import aura_db
from .paths import RUNTIME_DIR

ACHIEVEMENTS_FILE = RUNTIME_DIR / "achievements.json"

# ============================================================================
# RARITY & RANK DEFINITIONS
# ============================================================================
RARITIES: dict[str, dict[str, Any]] = {
    "bronze":   {"label": "Bronz",    "order": 1, "color": "#d97706", "xp_mult": 1.0},
    "silver":   {"label": "Argint",   "order": 2, "color": "#cbd5e1", "xp_mult": 1.25},
    "gold":     {"label": "Aur",      "order": 3, "color": "#fbbf24", "xp_mult": 1.5},
    "platinum": {"label": "Platină",  "order": 4, "color": "#38bdf8", "xp_mult": 2.0},
    "mythic":   {"label": "Mitic",    "order": 5, "color": "#e879f9", "xp_mult": 3.0},
}

CATEGORIES: list[dict[str, str]] = [
    {"id": "all",       "label": "Toate",          "icon": "trophy"},
    {"id": "downloads", "label": "Convertor",      "icon": "download"},
    {"id": "player",    "label": "Music Player",   "icon": "disc"},
    {"id": "fx",        "label": "Studio Efecte",  "icon": "sparkles"},
    {"id": "stems",     "label": "Separare AI",    "icon": "scissors"},
    {"id": "social",    "label": "Spotify & Top",  "icon": "radio"},
    {"id": "mastery",   "label": "Măiestrie",      "icon": "flame"},
    {"id": "secret",    "label": "Secrete",        "icon": "eye"},
]

RANKS: list[dict[str, Any]] = [
    {"min_level": 1,  "id": "novice",     "title": "Novice Listener",   "tier": "bronze",   "color": "#94a3b8", "c1": [148, 163, 184], "c2": [100, 116, 139]},
    {"min_level": 3,  "id": "explorer",   "title": "Beat Explorer",     "tier": "bronze",   "color": "#38bdf8", "c1": [56, 189, 248],  "c2": [14, 165, 233]},
    {"min_level": 6,  "id": "collector",  "title": "Track Collector",   "tier": "silver",   "color": "#34d399", "c1": [52, 211, 153],  "c2": [16, 185, 129]},
    {"min_level": 10, "id": "hifi",       "title": "Hi-Fi Enthusiast",  "tier": "silver",   "color": "#818cf8", "c1": [129, 140, 248], "c2": [99, 102, 241]},
    {"min_level": 15, "id": "audiophile", "title": "Audiophile Pro",    "tier": "gold",     "color": "#c084fc", "c1": [192, 132, 252], "c2": [168, 85, 247]},
    {"min_level": 22, "id": "alchemist",  "title": "DSP Alchemist",     "tier": "gold",     "color": "#f472b6", "c1": [244, 114, 182], "c2": [217, 70, 239]},
    {"min_level": 30, "id": "architect",  "title": "AI Stem Architect", "tier": "platinum", "color": "#fbbf24", "c1": [251, 191, 36],  "c2": [245, 158, 11]},
    {"min_level": 40, "id": "virtuoso",   "title": "Harmonic Virtuoso", "tier": "platinum", "color": "#fb7185", "c1": [251, 113, 133], "c2": [244, 63, 94]},
    {"min_level": 50, "id": "master",     "title": "Master of Sound",   "tier": "platinum", "color": "#67e8f9", "c1": [103, 232, 249], "c2": [56, 189, 248]},
    {"min_level": 65, "id": "legend",     "title": "Aura Legend",       "tier": "mythic",   "color": "#e879f9", "c1": [232, 121, 249], "c2": [56, 189, 248]},
]

# ============================================================================
# 12 UNLOCKABLE THEMES & 16 PROFILE BADGES
# ============================================================================
REWARD_THEMES: list[dict[str, Any]] = [
    {
        "id": "reactive",
        "name": "Obsidian • Emerald (Implicit)",
        "desc": "Estetică Obsidian Monolith cu un singur accent Emerald curat și unitar în toată aplicația.",
        "c1": [16, 185, 129],
        "c2": [52, 211, 153],
        "prismatic": False,
        "req_label": "Disponibil din start",
        "req_type": "always",
    },
    {
        "id": "cyber_neon",
        "name": "Cyberpunk Neon",
        "desc": "Cyan electric & Magenta neon pentru nopți de studio.",
        "c1": [0, 242, 234],
        "c2": [255, 0, 128],
        "prismatic": False,
        "req_label": "Nivel 3 sau 5 realizări",
        "req_type": "level_or_count",
        "req_level": 3,
        "req_count": 5,
    },
    {
        "id": "gold_studio",
        "name": "24K Gold Mastering",
        "desc": "Aur cald de studio & chihlimbar — aspect premium audiofil.",
        "c1": [245, 158, 11],
        "c2": [251, 191, 36],
        "prismatic": False,
        "req_label": "Deblochează «Audiofil Pur» sau Nivel 6",
        "req_type": "ach_or_level",
        "req_ach": "dl_flac",
        "req_level": 6,
    },
    {
        "id": "sakura_lofi",
        "name": "Sakura Lo-Fi",
        "desc": "Roz cireș pastel & lavandă relaxantă de vinyl târziu.",
        "c1": [244, 114, 182],
        "c2": [192, 132, 252],
        "prismatic": False,
        "req_label": "Deblochează «Nostalgie Vinyl» sau Nivel 8",
        "req_type": "ach_or_level",
        "req_ach": "fx_lofi",
        "req_level": 8,
    },
    {
        "id": "emerald_lossless",
        "name": "Emerald Neural",
        "desc": "Smarald GPU & mentă fluorescentă inspirată din motorul AI.",
        "c1": [16, 185, 129],
        "c2": [45, 212, 191],
        "prismatic": False,
        "req_label": "Deblochează «Chirurg Audio AI» sau Nivel 10",
        "req_type": "ach_or_level",
        "req_ach": "st_first",
        "req_level": 10,
    },
    {
        "id": "crimson_vinyl",
        "name": "Crimson Vinyl",
        "desc": "Roșu rubin & coral fierbinte pentru sesiuni intense.",
        "c1": [244, 63, 94],
        "c2": [251, 146, 60],
        "prismatic": False,
        "req_label": "Deblochează «O Oră de Aura» sau Nivel 12",
        "req_type": "ach_or_level",
        "req_ach": "pl_time_1h",
        "req_level": 12,
    },
    {
        "id": "sunset_synthwave",
        "name": "Sunset Synthwave 80s",
        "desc": "Portocaliu retro-apocaliptic & magenta neon de sintetizator.",
        "c1": [249, 115, 22],
        "c2": [217, 70, 239],
        "prismatic": False,
        "req_label": "Nivel 15 sau 25 realizări",
        "req_type": "level_or_count",
        "req_level": 15,
        "req_count": 25,
    },
    {
        "id": "arctic_diamond",
        "name": "Arctic Diamond",
        "desc": "Albastru glaciar & argintiu cristalin ultra-curat.",
        "c1": [56, 189, 248],
        "c2": [165, 243, 252],
        "prismatic": False,
        "req_label": "Nivel 18 sau 35 realizări",
        "req_type": "level_or_count",
        "req_level": 18,
        "req_count": 35,
    },
    {
        "id": "royal_amethyst",
        "name": "Royal Amethyst",
        "desc": "Violet regal & plasmă fuchsia de studio DSP.",
        "c1": [168, 85, 247],
        "c2": [236, 72, 153],
        "prismatic": False,
        "req_label": "Deblochează «Inginer de Mastering» sau Nivel 22",
        "req_type": "ach_or_level",
        "req_ach": "fx_10",
        "req_level": 22,
    },
    {
        "id": "solar_flare",
        "name": "Solar Flare Overdrive",
        "desc": "Explozie solară de auriu incandescență & roșu vulcanic.",
        "c1": [250, 204, 21],
        "c2": [239, 68, 68],
        "prismatic": False,
        "req_label": "Deblochează «Săptămână de Foc» sau Nivel 26",
        "req_type": "ach_or_level",
        "req_ach": "ms_streak_7",
        "req_level": 26,
    },
    {
        "id": "obsidian_eclipse",
        "name": "Midnight Eclipse",
        "desc": "Indigo abisal & lumină selenară ultra-subtilă de noapte.",
        "c1": [99, 102, 241],
        "c2": [56, 189, 248],
        "prismatic": False,
        "req_label": "Deblochează «Ora Zero» sau 50 realizări",
        "req_type": "ach_or_count",
        "req_ach": "sec_midnight_drop",
        "req_count": 50,
    },
    {
        "id": "mythic_prismatic",
        "name": "Mythic Prismatic (Animat)",
        "desc": "Spectru aurora prismatic care pulsează lent prin toate culorile.",
        "c1": [232, 121, 249],
        "c2": [56, 189, 248],
        "prismatic": True,
        "req_label": "Nivel 30 sau «Jumătate spre Glorie» (60 trofee)",
        "req_type": "ach_or_level",
        "req_ach": "meta_half",
        "req_level": 30,
    },
]

REWARD_BADGES: list[dict[str, Any]] = [
    {"id": "listener",      "label": "Aura Listener",    "symbol": "♪", "color": "#94a3b8", "req_label": "Disponibil din start",             "req_type": "always"},
    {"id": "audiophile",    "label": "Audiofil 24-bit",  "symbol": "◆", "color": "#fbbf24", "req_label": "Deblochează «Audiofil Pur»",        "req_type": "ach", "req_ach": "dl_flac"},
    {"id": "ultra4k",       "label": "Ultra HD 4K",      "symbol": "◈", "color": "#fb7185", "req_label": "Deblochează «Cinema Ultra HD»",     "req_type": "ach", "req_ach": "dl_4k"},
    {"id": "alchemist",     "label": "DSP Alchemist",    "symbol": "✦", "color": "#e879f9", "req_label": "Deblochează «Alchimist Audio»",     "req_type": "ach", "req_ach": "fx_first"},
    {"id": "neural",        "label": "AI Neural",        "symbol": "⬡", "color": "#34d399", "req_label": "Deblochează «Chirurg Audio AI»",    "req_type": "ach", "req_ach": "st_first"},
    {"id": "dj_harmonic",   "label": "DJ Armonic",       "symbol": "◉", "color": "#38bdf8", "req_label": "Deblochează «DJ Armonic»",          "req_type": "ach", "req_ach": "pl_dj_mix"},
    {"id": "vinyl_master",  "label": "Vinyl Master",     "symbol": "◎", "color": "#f472b6", "req_label": "Deblochează «Nostalgie Vinyl»",     "req_type": "ach", "req_ach": "fx_lofi"},
    {"id": "chart_hunter",  "label": "Chart Hunter",     "symbol": "⚡", "color": "#fb923c", "req_label": "Deblochează «Vânător de Hituri»",   "req_type": "ach", "req_ach": "exp_dl_10"},
    {"id": "night_owl",     "label": "Night Owl",        "symbol": "☾", "color": "#818cf8", "req_label": "Deblochează «Pasăre de Noapte»",    "req_type": "ach", "req_ach": "sec_night_owl"},
    {"id": "midnight_ghost","label": "Midnight Ghost",   "symbol": "❖", "color": "#a78bfa", "req_label": "Deblochează «Ora Zero»",            "req_type": "ach", "req_ach": "sec_midnight_drop"},
    {"id": "remix_legend",  "label": "Remix Legend",     "symbol": "⬢", "color": "#2dd4bf", "req_label": "Deblochează «Remix Factory»",       "req_type": "ach", "req_ach": "st_remix_5"},
    {"id": "streak_fire",   "label": "Streak Master",    "symbol": "▲", "color": "#f97316", "req_label": "Deblochează «Săptămână de Foc»",    "req_type": "ach", "req_ach": "ms_streak_7"},
    {"id": "titan_5gb",     "label": "5 GB Titan",       "symbol": "⛨", "color": "#38bdf8", "req_label": "Deblochează «Titanul de 5 GB»",     "req_type": "ach", "req_ach": "dl_5gb"},
    {"id": "secret_pulse",  "label": "Secret Pulse",     "symbol": "✧", "color": "#c084fc", "req_label": "Deblochează «Aura Secret Pulse»",   "req_type": "ach", "req_ach": "sec_konami_vibe"},
    {"id": "olympus",       "label": "Aproape de Olimp", "symbol": "♛", "color": "#67e8f9", "req_label": "Deblochează 90 de realizări",       "req_type": "ach", "req_ach": "meta_90"},
    {"id": "aura_god",      "label": "Aura Legend",      "symbol": "★", "color": "#facc15", "req_label": "Deblochează «Zeul AUREI • 100%»",   "req_type": "ach", "req_ach": "meta_platinum"},
]

# ============================================================================
# 120 ACHIEVEMENTS CATALOG (48 Original IDs Preserved + 72 Brand-New!)
# ============================================================================
ACHIEVEMENTS_CATALOG: list[dict[str, Any]] = [
    # ========================================================================
    # 1. CONVERTOR & DESCĂRCĂRI (28)
    # ========================================================================
    {"id": "dl_first", "cat": "downloads", "rarity": "bronze", "xp": 50,
     "title": "Primul Pas", "desc": "Finalizează prima descărcare sau conversie media.",
     "icon": "download", "stat": "downloads_total", "target": 1, "secret": False},
    {"id": "dl_10", "cat": "downloads", "rarity": "bronze", "xp": 100,
     "title": "Colecționar Începător", "desc": "Descarcă sau convertește 10 fișiere.",
     "icon": "layers", "stat": "downloads_total", "target": 10, "secret": False},
    {"id": "dl_25", "cat": "downloads", "rarity": "bronze", "xp": 140,
     "title": "Raftul Muzical", "desc": "Strânge 25 de fișiere descărcate prin Convertor.",
     "icon": "archive", "stat": "downloads_total", "target": 25, "secret": False},
    {"id": "dl_50", "cat": "downloads", "rarity": "silver", "xp": 250,
     "title": "Arhivist Digital", "desc": "Ajunge la 50 de fișiere salvate prin Convertor.",
     "icon": "archive", "stat": "downloads_total", "target": 50, "secret": False},
    {"id": "dl_150", "cat": "downloads", "rarity": "gold", "xp": 500,
     "title": "Bibliotecă Infinită", "desc": "Salvează 150 de piese sau videoclipuri în colecție.",
     "icon": "crown", "stat": "downloads_total", "target": 150, "secret": False},
    {"id": "dl_300", "cat": "downloads", "rarity": "platinum", "xp": 850,
     "title": "Mega Arhivist", "desc": "Finalizează 300 de descărcări și conversii media.",
     "icon": "crown", "stat": "downloads_total", "target": 300, "secret": False},
    {"id": "dl_500", "cat": "downloads", "rarity": "mythic", "xp": 1400,
     "title": "Arhiva Supremă", "desc": "Atinge borna legendară de 500 de fișiere convertite!",
     "icon": "trophy", "stat": "downloads_total", "target": 500, "secret": False},

    {"id": "dl_mp3_320", "cat": "downloads", "rarity": "bronze", "xp": 75,
     "title": "Clasic 320k", "desc": "Salvează prima piesă MP3 la calitate maximă 320 kbps.",
     "icon": "music", "stat": "downloads_mp3_320", "target": 1, "secret": False},
    {"id": "dl_flac", "cat": "downloads", "rarity": "silver", "xp": 175,
     "title": "Audiofil Pur", "desc": "Descarcă prima ta piesă în format Lossless (FLAC / WAV).",
     "icon": "gem", "stat": "downloads_lossless", "target": 1, "secret": False},
    {"id": "dl_flac_10", "cat": "downloads", "rarity": "silver", "xp": 225,
     "title": "Colecție Hi-Res", "desc": "Salvează 10 piese la calitate Lossless (FLAC / WAV).",
     "icon": "gem", "stat": "downloads_lossless", "target": 10, "secret": False},
    {"id": "dl_flac_25", "cat": "downloads", "rarity": "gold", "xp": 400,
     "title": "Maestru Lossless 24-bit", "desc": "Colecționează 25 de piese în calitate Lossless (FLAC / WAV).",
     "icon": "diamond", "stat": "downloads_lossless", "target": 25, "secret": False},
    {"id": "dl_flac_100", "cat": "downloads", "rarity": "platinum", "xp": 900,
     "title": "Templul Studio Master", "desc": "Colecționează 100 de fișiere audio Lossless fără pierderi!",
     "icon": "diamond", "stat": "downloads_lossless", "target": 100, "secret": False},
    {"id": "dl_wav", "cat": "downloads", "rarity": "silver", "xp": 150,
     "title": "Undă Pură WAV", "desc": "Exportă sau descarcă un fișier PCM WAV necomprimat.",
     "icon": "wave", "stat": "downloads_wav", "target": 1, "secret": False},
    {"id": "dl_alt_codec", "cat": "downloads", "rarity": "silver", "xp": 150,
     "title": "Codec Explorer", "desc": "Salvează audio în format modern OPUS, OGG sau M4A.",
     "icon": "sliders", "stat": "downloads_alt_codec", "target": 1, "secret": False},
    {"id": "dl_formats_4", "cat": "downloads", "rarity": "gold", "xp": 325,
     "title": "Poliglot Digital", "desc": "Convertește media în cel puțin 4 formate diferite.",
     "icon": "layers", "stat": "formats_distinct_count", "target": 4, "secret": False},

    {"id": "dl_video_first", "cat": "downloads", "rarity": "bronze", "xp": 75,
     "title": "Video Collector", "desc": "Descarcă primul videoclip în MP4, MKV sau WEBM.",
     "icon": "film", "stat": "downloads_video", "target": 1, "secret": False},
    {"id": "dl_4k", "cat": "downloads", "rarity": "silver", "xp": 200,
     "title": "Cinema Ultra HD", "desc": "Descarcă un videoclip la rezoluție 4K sau 8K (2160p+).",
     "icon": "film", "stat": "downloads_4k", "target": 1, "secret": False},
    {"id": "dl_4k_10", "cat": "downloads", "rarity": "gold", "xp": 450,
     "title": "Regizor Ultra HD", "desc": "Salvează 10 videoclipuri la rezoluție 4K sau 8K.",
     "icon": "award", "stat": "downloads_4k", "target": 10, "secret": False},

    {"id": "dl_batch", "cat": "downloads", "rarity": "silver", "xp": 200,
     "title": "Batch Master", "desc": "Pornește o descărcare de playlist sau album complet (3+ piese).",
     "icon": "list", "stat": "batch_downloads", "target": 1, "secret": False},
    {"id": "dl_batch_5", "cat": "downloads", "rarity": "gold", "xp": 375,
     "title": "Curator de Albume", "desc": "Descarcă 5 playlist-uri sau albume complete în paralel.",
     "icon": "list", "stat": "batch_downloads", "target": 5, "secret": False},
    {"id": "dl_multiplat", "cat": "downloads", "rarity": "gold", "xp": 350,
     "title": "Explorator Multi-Platformă", "desc": "Descarcă media de pe cel puțin 3 platforme diferite.",
     "icon": "globe", "stat": "platforms_count", "target": 3, "secret": False},
    {"id": "dl_5_plats", "cat": "downloads", "rarity": "platinum", "xp": 700,
     "title": "Cuceritorul Platformelor", "desc": "Descarcă media de pe 5 platforme diferite (YouTube, Spotify, TikTok etc.).",
     "icon": "globe", "stat": "platforms_count", "target": 5, "secret": False},

    {"id": "dl_trim", "cat": "downloads", "rarity": "silver", "xp": 175,
     "title": "Bisturiu Trim A/B", "desc": "Decupează un segment exact folosind Trim A/B la descărcare.",
     "icon": "scissors", "stat": "downloads_trimmed", "target": 1, "secret": False},
    {"id": "dl_loudnorm", "cat": "downloads", "rarity": "bronze", "xp": 100,
     "title": "Echilibru LUFS", "desc": "Activează normalizarea profesională Loudnorm (-14 LUFS) la o conversie.",
     "icon": "signal", "stat": "downloads_loudnorm", "target": 1, "secret": False},
    {"id": "dl_with_fx", "cat": "downloads", "rarity": "silver", "xp": 200,
     "title": "Conversie Alchimică", "desc": "Descarcă o piesă cu efecte DSP aplicate direct din Convertor.",
     "icon": "sparkles", "stat": "downloads_with_fx", "target": 1, "secret": False},
    {"id": "dl_local_master", "cat": "downloads", "rarity": "silver", "xp": 175,
     "title": "Mastering Local", "desc": "Încarcă și convertește/remasterizează un fișier media local din PC.",
     "icon": "harddrive", "stat": "downloads_local", "target": 1, "secret": False},
    {"id": "dl_gb", "cat": "downloads", "rarity": "platinum", "xp": 600,
     "title": "Gigabyte Club", "desc": "Procesează și salvează peste 1 GB (1024 MB) de conținut audio/video.",
     "icon": "harddrive", "stat": "total_mb_saved", "target": 1024, "secret": False},
    {"id": "dl_5gb", "cat": "downloads", "rarity": "mythic", "xp": 1150,
     "title": "Titanul de 5 GB", "desc": "Procesează și salvează peste 5 GB (5120 MB) de media în NOXTRIX!",
     "icon": "harddrive", "stat": "total_mb_saved", "target": 5120, "secret": False},

    # ========================================================================
    # 2. MUSIC PLAYER & ASCULTARE (20)
    # ========================================================================
    {"id": "pl_first", "cat": "player", "rarity": "bronze", "xp": 50,
     "title": "Press Play", "desc": "Redă prima melodie în NOXTRIX Player.",
     "icon": "play", "stat": "tracks_played", "target": 1, "secret": False},
    {"id": "pl_10_tracks", "cat": "player", "rarity": "bronze", "xp": 100,
     "title": "Warm-Up Session", "desc": "Ascultă 10 melodii în Music Player sau Spotify Live.",
     "icon": "music", "stat": "tracks_played", "target": 10, "secret": False},
    {"id": "pl_25_tracks", "cat": "player", "rarity": "silver", "xp": 160,
     "title": "Playlist Flow", "desc": "Ascultă 25 de melodii în aplicație.",
     "icon": "music", "stat": "tracks_played", "target": 25, "secret": False},
    {"id": "pl_100_tracks", "cat": "player", "rarity": "gold", "xp": 400,
     "title": "Meloman Dedicat", "desc": "Ascultă 100 de melodii în NOXTRIX.",
     "icon": "headphones", "stat": "tracks_played", "target": 100, "secret": False},
    {"id": "pl_250_tracks", "cat": "player", "rarity": "platinum", "xp": 700,
     "title": "Audio Addict", "desc": "Atinge 250 de piese redate în sesiunile tale.",
     "icon": "headphones", "stat": "tracks_played", "target": 250, "secret": False},
    {"id": "pl_500_tracks", "cat": "player", "rarity": "mythic", "xp": 1250,
     "title": "Legendă pe Repeat", "desc": "Redă 500 de melodii în NOXTRIX!",
     "icon": "crown", "stat": "tracks_played", "target": 500, "secret": False},

    {"id": "pl_time_15m", "cat": "player", "rarity": "bronze", "xp": 60,
     "title": "Primul Sfert de Oră", "desc": "Acumulează 15 minute de ascultare activă.",
     "icon": "clock", "stat": "listen_minutes", "target": 15, "secret": False},
    {"id": "pl_time_1h", "cat": "player", "rarity": "silver", "xp": 150,
     "title": "O Oră de Aura", "desc": "Acumulează 60 de minute de ascultare activă.",
     "icon": "clock", "stat": "listen_minutes", "target": 60, "secret": False},
    {"id": "pl_time_5h", "cat": "player", "rarity": "silver", "xp": 275,
     "title": "Sesiune Extinsă", "desc": "Acumulează 5 ore (300 min) de muzică ascultată.",
     "icon": "clock", "stat": "listen_minutes", "target": 300, "secret": False},
    {"id": "pl_time_10h", "cat": "player", "rarity": "gold", "xp": 450,
     "title": "Maraton Muzical", "desc": "Acumulează 10 ore (600 min) de ascultare în aplicație.",
     "icon": "zap", "stat": "listen_minutes", "target": 600, "secret": False},
    {"id": "pl_time_25h", "cat": "player", "rarity": "gold", "xp": 650,
     "title": "Radio Non-Stop", "desc": "Acumulează 25 de ore (1500 min) de redare audio.",
     "icon": "radio", "stat": "listen_minutes", "target": 1500, "secret": False},
    {"id": "pl_time_50h", "cat": "player", "rarity": "platinum", "xp": 950,
     "title": "Simfonie Eternă", "desc": "Acumulează 50 de ore (3000 min) de muzică ascultată.",
     "icon": "infinity", "stat": "listen_minutes", "target": 3000, "secret": False},
    {"id": "pl_time_100h", "cat": "player", "rarity": "mythic", "xp": 1600,
     "title": "Centurionul Sunetului", "desc": "Acumulează 100 de ore (6000 min) de ascultare pură!",
     "icon": "infinity", "stat": "listen_minutes", "target": 6000, "secret": False},

    {"id": "pl_karaoke", "cat": "player", "rarity": "silver", "xp": 175,
     "title": "Stea Karaoke", "desc": "Deschide versuri sincronizate (.lrc / Live) de 5 ori.",
     "icon": "mic", "stat": "lyrics_opened", "target": 5, "secret": False},
    {"id": "pl_karaoke_25", "cat": "player", "rarity": "gold", "xp": 350,
     "title": "Solist de Scenă", "desc": "Deschide versuri Karaoke de 25 de ori.",
     "icon": "mic", "stat": "lyrics_opened", "target": 25, "secret": False},
    {"id": "pl_dj_mix", "cat": "player", "rarity": "gold", "xp": 300,
     "title": "DJ Armonic", "desc": "Activează modul DJ Mix cu analiză BPM și Camelot Key.",
     "icon": "disc", "stat": "dj_mix_used", "target": 1, "secret": False},
    {"id": "pl_dj_5", "cat": "player", "rarity": "gold", "xp": 425,
     "title": "Resident DJ", "desc": "Folosește analiza și mixajul armonic DJ de 5 ori.",
     "icon": "disc", "stat": "dj_mix_used", "target": 5, "secret": False},
    {"id": "pl_dj_crossfade", "cat": "player", "rarity": "bronze", "xp": 100,
     "title": "Tranziție Lină", "desc": "Reglează durata Crossfade-ului DJ între piese.",
     "icon": "mix", "stat": "dj_crossfade_tweaks", "target": 1, "secret": False},
    {"id": "pl_folder_import", "cat": "player", "rarity": "bronze", "xp": 100,
     "title": "Librar Local", "desc": "Importă fișiere audio sau un folder din PC în Music Player.",
     "icon": "archive", "stat": "local_imports", "target": 1, "secret": False},
    {"id": "pl_shuffle_repeat", "cat": "player", "rarity": "bronze", "xp": 90,
     "title": "Control Total", "desc": "Folosește atât butonul Shuffle cât și Repeat în Player.",
     "icon": "sliders", "stat": "playback_modes_count", "target": 2, "secret": False},

    # ========================================================================
    # 3. STUDIO EFECTE DSP (16)
    # ========================================================================
    {"id": "fx_first", "cat": "fx", "rarity": "bronze", "xp": 75,
     "title": "Alchimist Audio", "desc": "Exportă prima piesă procesată în Studio Efecte DSP.",
     "icon": "sparkles", "stat": "fx_exports", "target": 1, "secret": False},
    {"id": "fx_10", "cat": "fx", "rarity": "gold", "xp": 350,
     "title": "Inginer de Mastering", "desc": "Finalizează 10 exporturi din Studio Efecte DSP.",
     "icon": "sliders", "stat": "fx_exports", "target": 10, "secret": False},
    {"id": "fx_25", "cat": "fx", "rarity": "platinum", "xp": 650,
     "title": "Producător de Studio", "desc": "Finalizează 25 de exporturi procesate în Studio Efecte.",
     "icon": "sliders", "stat": "fx_exports", "target": 25, "secret": False},
    {"id": "fx_50", "cat": "fx", "rarity": "mythic", "xp": 1150,
     "title": "Maestru DSP Absolut", "desc": "Exportă 50 de piese remasterizate cu efecte DSP!",
     "icon": "wand", "stat": "fx_exports", "target": 50, "secret": False},

    {"id": "fx_slowed", "cat": "fx", "rarity": "silver", "xp": 150,
     "title": "Slowed + Reverb Vibes", "desc": "Aplică sau exportă efectul Slowed + Reverb.",
     "icon": "moon", "stat": "fx_slowed_used", "target": 1, "secret": False},
    {"id": "fx_8d", "cat": "fx", "rarity": "silver", "xp": 150,
     "title": "Dimensiunea 8D", "desc": "Activează sau exportă modul 8D Spatial Audio.",
     "icon": "orbit", "stat": "fx_8d_used", "target": 1, "secret": False},
    {"id": "fx_nightcore", "cat": "fx", "rarity": "bronze", "xp": 100,
     "title": "Energie Nightcore", "desc": "Aplică sau exportă efectul Nightcore / Speed-Up.",
     "icon": "zap", "stat": "fx_nightcore_used", "target": 1, "secret": False},
    {"id": "fx_underwater", "cat": "fx", "rarity": "bronze", "xp": 100,
     "title": "Subacvatic Deep", "desc": "Aplică sau exportă efectul Underwater / Muffled.",
     "icon": "wave", "stat": "fx_underwater_used", "target": 1, "secret": False},
    {"id": "fx_lofi", "cat": "fx", "rarity": "silver", "xp": 150,
     "title": "Nostalgie Vinyl", "desc": "Aplică sau exportă textura caldă Lo-Fi Vinyl.",
     "icon": "disc", "stat": "fx_lofi_used", "target": 1, "secret": False},
    {"id": "fx_bass", "cat": "fx", "rarity": "bronze", "xp": 100,
     "title": "Subwoofer Tremor", "desc": "Activează Bass Boost sau profilul Bass HD.",
     "icon": "signal", "stat": "fx_bass_used", "target": 1, "secret": False},
    {"id": "fx_pitch", "cat": "fx", "rarity": "silver", "xp": 150,
     "title": "Pitch Shifter", "desc": "Modifică Pitch-ul unei melodii în semitonuri.",
     "icon": "sliders", "stat": "fx_pitch_used", "target": 1, "secret": False},
    {"id": "fx_eq_5band", "cat": "fx", "rarity": "silver", "xp": 150,
     "title": "Sculptor de Frecvențe", "desc": "Ajustează manual egalizatorul pe 5 benzi din Studio Efecte.",
     "icon": "mix", "stat": "fx_eq_used", "target": 1, "secret": False},

    {"id": "fx_preset", "cat": "fx", "rarity": "silver", "xp": 200,
     "title": "Sound Designer", "desc": "Creează și salvează primul tău preset DSP personalizat.",
     "icon": "wand", "stat": "fx_custom_presets", "target": 1, "secret": False},
    {"id": "fx_presets_5", "cat": "fx", "rarity": "gold", "xp": 375,
     "title": "Arhitect de Preseturi", "desc": "Creează 5 preseturi DSP personalizate.",
     "icon": "wand", "stat": "fx_custom_presets", "target": 5, "secret": False},
    {"id": "fx_live_profiles", "cat": "fx", "rarity": "silver", "xp": 175,
     "title": "Cameleonic Live", "desc": "Testează 4 profiluri diferite de redare Live Audio.",
     "icon": "wave", "stat": "live_profiles_count", "target": 4, "secret": False},
    {"id": "fx_all_profiles", "cat": "fx", "rarity": "gold", "xp": 300,
     "title": "Spectru Complet Live", "desc": "Testează toate cele 6 profiluri rapide de redare Live Audio.",
     "icon": "sparkles", "stat": "live_profiles_count", "target": 6, "secret": False},

    # ========================================================================
    # 4. SEPARARE VOCE AI GPU (12)
    # ========================================================================
    {"id": "st_first", "cat": "stems", "rarity": "silver", "xp": 150,
     "title": "Chirurg Audio AI", "desc": "Finalizează prima separare AI Voce / Instrumental.",
     "icon": "scissors", "stat": "stems_completed", "target": 1, "secret": False},
    {"id": "st_5", "cat": "stems", "rarity": "silver", "xp": 250,
     "title": "Tehnician Neural", "desc": "Finalizează 5 separări AI în Separare Voce AI.",
     "icon": "cpu", "stat": "stems_completed", "target": 5, "secret": False},
    {"id": "st_10", "cat": "stems", "rarity": "platinum", "xp": 550,
     "title": "Laborator Neural", "desc": "Finalizează 10 separări audio AI pe GPU/CPU.",
     "icon": "brain", "stat": "stems_completed", "target": 10, "secret": False},
    {"id": "st_25", "cat": "stems", "rarity": "mythic", "xp": 950,
     "title": "Director AI Audio", "desc": "Procesează 25 de piese prin rețelele neurale MDX-Net!",
     "icon": "brain", "stat": "stems_completed", "target": 25, "secret": False},

    {"id": "st_4stems", "cat": "stems", "rarity": "gold", "xp": 300,
     "title": "Full Band Producer", "desc": "Separă o piesă pe 4 canale AI (Vocals, Drums, Bass, Other).",
     "icon": "cpu", "stat": "stems_4ch_completed", "target": 1, "secret": False},
    {"id": "st_4stems_5", "cat": "stems", "rarity": "platinum", "xp": 650,
     "title": "Orchestră Demontată", "desc": "Finalizează 5 separări AI complete pe 4 canale.",
     "icon": "cpu", "stat": "stems_4ch_completed", "target": 5, "secret": False},
    {"id": "st_remix", "cat": "stems", "rarity": "gold", "xp": 300,
     "title": "Remix Master", "desc": "Exportă un mix personalizat din mixerul de canale AI.",
     "icon": "mix", "stat": "stems_mix_exports", "target": 1, "secret": False},
    {"id": "st_remix_5", "cat": "stems", "rarity": "gold", "xp": 475,
     "title": "Remix Factory", "desc": "Exportă 5 mixuri custom din mixerul de stems AI.",
     "icon": "mix", "stat": "stems_mix_exports", "target": 5, "secret": False},
    {"id": "st_single", "cat": "stems", "rarity": "bronze", "xp": 100,
     "title": "Izolare Pură", "desc": "Salvează un singur canal separat (ex. Acapella sau Instrumental).",
     "icon": "stem", "stat": "stems_single_saves", "target": 1, "secret": False},
    {"id": "st_single_5", "cat": "stems", "rarity": "silver", "xp": 250,
     "title": "Colecționar Acapella", "desc": "Salvează 5 canale individuale extrase prin AI.",
     "icon": "stem", "stat": "stems_single_saves", "target": 5, "secret": False},
    {"id": "st_solo_mute", "cat": "stems", "rarity": "bronze", "xp": 100,
     "title": "Consolă de Mixaj", "desc": "Folosește atât Solo cât și Mute în mixerul de canale AI.",
     "icon": "sliders", "stat": "stem_console_actions_count", "target": 2, "secret": False},
    {"id": "st_to_fx", "cat": "stems", "rarity": "silver", "xp": 175,
     "title": "Pipeline Pro AI → DSP", "desc": "Trimite un canal separat AI direct în Studio Efecte.",
     "icon": "sparkles", "stat": "stem_sent_to_fx", "target": 1, "secret": False},

    # ========================================================================
    # 5. SPOTIFY LIVE & EXPLORE (12)
    # ========================================================================
    {"id": "sp_connect", "cat": "social", "rarity": "silver", "xp": 150,
     "title": "Conectat Spotify Live", "desc": "Conectează contul tău oficial în secțiunea Spotify Live.",
     "icon": "radio", "stat": "spotify_connected", "target": 1, "secret": False},
    {"id": "sp_lossless", "cat": "social", "rarity": "gold", "xp": 350,
     "title": "Purist 24-bit Connect", "desc": "Folosește motorul Lossless 24-bit (Soloist) în Spotify Live.",
     "icon": "signal", "stat": "spotify_lossless_used", "target": 1, "secret": False},
    {"id": "sp_like", "cat": "social", "rarity": "bronze", "xp": 75,
     "title": "Curator de Hituri", "desc": "Apreciază 5 melodii direct din Spotify Live.",
     "icon": "heart", "stat": "spotify_likes", "target": 5, "secret": False},
    {"id": "sp_like_25", "cat": "social", "rarity": "gold", "xp": 300,
     "title": "Super Fan Spotify", "desc": "Apreciază 25 de melodii direct din Spotify Live.",
     "icon": "heart", "stat": "spotify_likes", "target": 25, "secret": False},
    {"id": "sp_queue_5", "cat": "social", "rarity": "silver", "xp": 150,
     "title": "Selector de Coadă", "desc": "Adaugă 5 melodii în coada de redare Spotify Live.",
     "icon": "list", "stat": "spotify_queue_adds", "target": 5, "secret": False},
    {"id": "sp_dsp_route", "cat": "social", "rarity": "gold", "xp": 300,
     "title": "Spotify × NOXTRIX DSP", "desc": "Redă o piesă Spotify Live prin efectele DSP Live ale NOXTRIX.",
     "icon": "sparkles", "stat": "spotify_dsp_routes", "target": 1, "secret": False},
    {"id": "sp_to_conv", "cat": "social", "rarity": "silver", "xp": 175,
     "title": "Pod Spotify → Studio", "desc": "Trimite o piesă din Spotify Live direct în Convertor.",
     "icon": "download", "stat": "spotify_to_converter", "target": 1, "secret": False},

    {"id": "exp_visit", "cat": "social", "rarity": "bronze", "xp": 75,
     "title": "Trend Hunter", "desc": "Explorează 3 clasamente diferite în Explore & Top.",
     "icon": "flame", "stat": "explore_charts_count", "target": 3, "secret": False},
    {"id": "exp_visit_8", "cat": "social", "rarity": "gold", "xp": 275,
     "title": "Global Chart Hopper", "desc": "Vizitează 8 clasamente diferite din Explore & Top.",
     "icon": "globe", "stat": "explore_charts_count", "target": 8, "secret": False},
    {"id": "exp_play_10", "cat": "social", "rarity": "bronze", "xp": 100,
     "title": "Descoperitor de Trenduri", "desc": "Ascultă 10 melodii direct din clasamentele Explore & Top.",
     "icon": "play", "stat": "explore_plays", "target": 10, "secret": False},
    {"id": "exp_dl", "cat": "social", "rarity": "silver", "xp": 175,
     "title": "Top Charts Collector", "desc": "Descarcă piese direct din clasamentele Explore & Top.",
     "icon": "trending", "stat": "explore_downloads", "target": 1, "secret": False},
    {"id": "exp_dl_10", "cat": "social", "rarity": "gold", "xp": 375,
     "title": "Vânător de Hituri #1", "desc": "Descarcă 10 piese sau loturi din Explore & Top.",
     "icon": "trending", "stat": "explore_downloads", "target": 10, "secret": False},

    # ========================================================================
    # 6. MĂIESTRIE, SESIUNI, MISIUNI & META (18)
    # ========================================================================
    {"id": "ms_streak_3", "cat": "mastery", "rarity": "silver", "xp": 150,
     "title": "Ritm Zilnic", "desc": "Folosește NOXTRIX 3 zile consecutive.",
     "icon": "flame", "stat": "best_streak", "target": 3, "secret": False},
    {"id": "ms_streak_7", "cat": "mastery", "rarity": "gold", "xp": 400,
     "title": "Săptămână de Foc", "desc": "Păstrează un streak activ de 7 zile consecutive.",
     "icon": "fire", "stat": "best_streak", "target": 7, "secret": False},
    {"id": "ms_streak_14", "cat": "mastery", "rarity": "gold", "xp": 600,
     "title": "Două Săptămâni de Ritm", "desc": "Atinge un streak activ de 14 zile la rând.",
     "icon": "fire", "stat": "best_streak", "target": 14, "secret": False},
    {"id": "ms_streak_30", "cat": "mastery", "rarity": "mythic", "xp": 1200,
     "title": "Devotament Absolut", "desc": "Atinge un streak legendar de 30 de zile la rând!",
     "icon": "sun", "stat": "best_streak", "target": 30, "secret": False},
    {"id": "ms_streak_60", "cat": "mastery", "rarity": "mythic", "xp": 1800,
     "title": "Flacără Neîntreruptă", "desc": "Menține un streak epic de 60 de zile consecutive!",
     "icon": "sun", "stat": "best_streak", "target": 60, "secret": False},

    {"id": "ms_all_views", "cat": "mastery", "rarity": "silver", "xp": 150,
     "title": "Tur Complet Aura", "desc": "Vizitează toate cele 9 secțiuni ale aplicației.",
     "icon": "compass", "stat": "views_visited_count", "target": 9, "secret": False},
    {"id": "ms_search_10", "cat": "mastery", "rarity": "bronze", "xp": 100,
     "title": "Vânător de Sunete", "desc": "Efectuează 10 căutări sau analize de link-uri.",
     "icon": "search", "stat": "searches_total", "target": 10, "secret": False},
    {"id": "ms_search_50", "cat": "mastery", "rarity": "silver", "xp": 225,
     "title": "Enciclopedie Muzicală", "desc": "Efectuează 50 de căutări sau analize de link-uri.",
     "icon": "search", "stat": "searches_total", "target": 50, "secret": False},
    {"id": "ms_search_200", "cat": "mastery", "rarity": "gold", "xp": 475,
     "title": "Radar Universal", "desc": "Efectuează 200 de căutări sau analize media.",
     "icon": "globe", "stat": "searches_total", "target": 200, "secret": False},

    {"id": "ms_quest_1", "cat": "mastery", "rarity": "bronze", "xp": 75,
     "title": "Prima Misiune", "desc": "Finalizează prima ta Misiune Zilnică.",
     "icon": "target", "stat": "daily_quests_completed", "target": 1, "secret": False},
    {"id": "ms_quest_5", "cat": "mastery", "rarity": "gold", "xp": 350,
     "title": "Vânător de Misiuni", "desc": "Finalizează 5 Misiuni Zilnice.",
     "icon": "target", "stat": "daily_quests_completed", "target": 5, "secret": False},
    {"id": "ms_quest_25", "cat": "mastery", "rarity": "platinum", "xp": 750,
     "title": "Mercenar al Sunetului", "desc": "Finalizează 25 de Misiuni Zilnice.",
     "icon": "target", "stat": "daily_quests_completed", "target": 25, "secret": False},
    {"id": "ms_chest_3", "cat": "mastery", "rarity": "gold", "xp": 400,
     "title": "Căutător de Comori", "desc": "Completează Cufărul Zilnic (3/3 misiuni) de 3 ori.",
     "icon": "award", "stat": "daily_chests_claimed", "target": 3, "secret": False},
    {"id": "ms_customizer", "cat": "mastery", "rarity": "bronze", "xp": 100,
     "title": "Stilist Aura", "desc": "Echipează o temă deblocată sau un titlu de profil din Recompense.",
     "icon": "sparkles", "stat": "rewards_equipped", "target": 1, "secret": False},

    {"id": "meta_15", "cat": "mastery", "rarity": "silver", "xp": 250,
     "title": "Colecționar de Trofee", "desc": "Deblochează 15 realizări din NOXTRIX.",
     "icon": "shield", "stat": "unlocked_non_meta_count", "target": 15, "secret": False},
    {"id": "meta_half", "cat": "mastery", "rarity": "platinum", "xp": 850,
     "title": "Jumătate spre Glorie", "desc": "Deblochează cel puțin 60 de realizări din NOXTRIX.",
     "icon": "shield", "stat": "unlocked_non_meta_count", "target": 60, "secret": False},
    {"id": "meta_90", "cat": "mastery", "rarity": "platinum", "xp": 1300,
     "title": "Aproape de Olimp", "desc": "Deblochează 90 de realizări din catalogul NOXTRIX.",
     "icon": "crown", "stat": "unlocked_non_meta_count", "target": 90, "secret": False},
    {"id": "meta_platinum", "cat": "mastery", "rarity": "mythic", "xp": 3500,
     "title": "Zeul AUREI • 100% Platină", "desc": "Deblochează toate celelalte realizări din aplicație!",
     "icon": "trophy", "stat": "unlocked_non_platinum_count", "target": 129, "secret": False},

    # ========================================================================
    # 7. SECRETE & EASTER EGGS (14)
    # ========================================================================
    {"id": "sec_night_owl", "cat": "secret", "rarity": "silver", "xp": 200,
     "title": "Pasăre de Noapte", "desc": "Ascultă sau descarcă muzică între orele 01:00 și 05:00.",
     "hint": "Muzica sună diferit când toată lumea doarme...",
     "icon": "moon", "stat": "night_owl_actions", "target": 1, "secret": True},
    {"id": "sec_early_bird", "cat": "secret", "rarity": "silver", "xp": 175,
     "title": "Matinal cu Cafea & Beat", "desc": "Ascultă sau descarcă muzică devreme, între 05:00 și 08:00.",
     "hint": "Răsăritul merge cel mai bine cu o piesă bună.",
     "icon": "sun", "stat": "early_bird_actions", "target": 1, "secret": True},
    {"id": "sec_midnight_drop", "cat": "secret", "rarity": "gold", "xp": 275,
     "title": "Ora Zero • Midnight Drop", "desc": "Ascultă sau descarcă muzică în prima oră după miezul nopții (00:00–01:00).",
     "hint": "Exact când ceasul bate 00:00...",
     "icon": "moon", "stat": "midnight_actions", "target": 1, "secret": True},
    {"id": "sec_weekend_vibe", "cat": "secret", "rarity": "bronze", "xp": 100,
     "title": "Weekend Vibes", "desc": "Bucură-te de o sesiune muzicală în weekend (Sâmbătă sau Duminică).",
     "hint": "Zilele libere au propriul lor soundtrack.",
     "icon": "music", "stat": "weekend_actions", "target": 1, "secret": True},
    {"id": "sec_eco_warrior", "cat": "secret", "rarity": "bronze", "xp": 100,
     "title": "Eco Warrior", "desc": "Activează modul Eco RAM pentru optimizarea memoriei.",
     "hint": "Frunza verde din bara de sus îți salvează RAM-ul.",
     "icon": "leaf", "stat": "eco_ram_toggles", "target": 1, "secret": True},
    {"id": "sec_power_user", "cat": "secret", "rarity": "silver", "xp": 150,
     "title": "Keyboard Ninja", "desc": "Folosește ambele scurtături rapide: Ctrl+K și Ctrl+B.",
     "hint": "Tastatura e mai rapidă decât mouse-ul (K + B).",
     "icon": "keyboard", "stat": "shortcuts_distinct_count", "target": 2, "secret": True},
    {"id": "sec_fullscreen", "cat": "secret", "rarity": "bronze", "xp": 90,
     "title": "Cinema Mode F11", "desc": "Comută aplicația în modul Full Screen pentru imersiune totală.",
     "hint": "Ecranul complet elimină orice distragere.",
     "icon": "film", "stat": "fullscreen_toggles", "target": 1, "secret": True},
    {"id": "sec_drag_drop", "cat": "secret", "rarity": "bronze", "xp": 100,
     "title": "Drop the Bass", "desc": "Încarcă fișiere trăgându-le prin Drag & Drop în fereastra NOXTRIX.",
     "hint": "Prinde un fișier din Explorer și lasă-l direct peste aplicație.",
     "icon": "download", "stat": "drag_drop_uses", "target": 1, "secret": True},
    {"id": "sec_artwork", "cat": "secret", "rarity": "bronze", "xp": 100,
     "title": "Colecționar de Coperte HD", "desc": "Salvează o copertă de album HD ca fișier separat.",
     "hint": "Uneori arta vizuală merită salvată separat.",
     "icon": "image", "stat": "artworks_saved", "target": 1, "secret": True},
    {"id": "sec_backup_pro", "cat": "secret", "rarity": "bronze", "xp": 100,
     "title": "Siguranța pe Primul Loc", "desc": "Exportă un backup JSON al progresului tău de realizări.",
     "hint": "Un adevărat colecționar își protejează trofeele.",
     "icon": "shield", "stat": "backups_exported", "target": 1, "secret": True},
    {"id": "sec_pin_showcase", "cat": "secret", "rarity": "silver", "xp": 150,
     "title": "Curator de Vitrină", "desc": "Fixează 3 trofee deblocate în Vitrina ta Pinned.",
     "hint": "Fiecare trofeu deblocat are un mic buton de pin...",
     "icon": "pin", "stat": "max_pinned_count", "target": 3, "secret": True},
    {"id": "sec_perfectionist", "cat": "secret", "rarity": "gold", "xp": 300,
     "title": "Perfecționistul", "desc": "Descarcă o piesă în FLAC sau 320kbps cu Loudnorm + Versuri activate.",
     "hint": "Calitate maximă, volum normalizat și versuri încorporate.",
     "icon": "award", "stat": "perfectionist_downloads", "target": 1, "secret": True},
    {"id": "sec_marathon_day", "cat": "secret", "rarity": "gold", "xp": 400,
     "title": "Furtună de Descărcări", "desc": "Finalizează cel puțin 10 descărcări într-o singură zi!",
     "hint": "Coada Turbo adoră zilele cu descărcări în serie.",
     "icon": "zap", "stat": "max_downloads_single_day", "target": 10, "secret": True},
    {"id": "sec_konami_vibe", "cat": "secret", "rarity": "mythic", "xp": 500,
     "title": "NOXTRIX Secret Pulse", "desc": "Ai descoperit pulsul secret apăsând de 7 ori pe sigla NOXTRIX!",
     "hint": "Simbolul din sigla NOXTRIX reacționează dacă insiști...",
     "icon": "star", "stat": "secret_pulse_unlocked", "target": 1, "secret": True},

    # ========================================================================
    # 8. AURA MUSIC v2.6.0 — LOSSLESS ANALYZER, HUD, YOUTUBE LITE & GHOST (10)
    # ========================================================================
    {"id": "v26_spectral_detective", "cat": "player", "rarity": "bronze", "xp": 110,
     "title": "Detectiv Spectral", "desc": "Rulează prima analiză în True Lossless Analyzer.",
     "icon": "wave", "stat": "analyzer_runs", "target": 1, "secret": False},
    {"id": "v26_fake_hunter", "cat": "player", "rarity": "gold", "xp": 280,
     "title": "Vânător de Fake-uri", "desc": "Detectează un fișier FAKE_LOSSLESS sau PADDED_HIRES (transcodare/upscale fals).",
     "icon": "shield", "stat": "analyzer_fakes_detected", "target": 1, "secret": False},
    {"id": "v26_true_hires", "cat": "player", "rarity": "silver", "xp": 200,
     "title": "Aur Curat 24-bit", "desc": "Verifică un fișier autentificat TRUE_HIRES în True Lossless Analyzer.",
     "icon": "gem", "stat": "analyzer_true_hires", "target": 1, "secret": False},
    {"id": "v26_shadow_control", "cat": "mastery", "rarity": "bronze", "xp": 110,
     "title": "Control Din Umbră", "desc": "Folosește pentru prima dată un Global Hotkey din afara aplicației.",
     "icon": "keyboard", "stat": "bg_hotkeys_used", "target": 1, "secret": False},
    {"id": "v26_hud_commander", "cat": "mastery", "rarity": "silver", "xp": 220,
     "title": "Comandant HUD", "desc": "Declanșează Gaming HUD Overlay de 25 de ori în timp ce Aura e în fundal.",
     "icon": "target", "stat": "hud_bg_triggers", "target": 25, "secret": False},
    {"id": "v26_youtube_zen", "cat": "social", "rarity": "bronze", "xp": 110,
     "title": "YouTube Zen", "desc": "Activează YouTube Lite cu tema Aura & De-Bloat activ.",
     "icon": "sparkles", "stat": "yt_zen_activated", "target": 1, "secret": False},
    {"id": "v26_ghost_mode", "cat": "mastery", "rarity": "silver", "xp": 200,
     "title": "Mod Fantomă (Ghost Mode)", "desc": "Activează YouTube Pop-Out Overlay și blochează-l în Mod Click-Through.",
     "icon": "eye", "stat": "yt_ghost_locked_uses", "target": 1, "secret": False},
    {"id": "v26_multitask_pro", "cat": "mastery", "rarity": "gold", "xp": 300,
     "title": "Multitasking Pro", "desc": "Controlează un clip din YouTube Ghost Overlay folosind hotkeys fără să-l deblochezi.",
     "icon": "zap", "stat": "yt_ghost_hotkey_controls", "target": 1, "secret": False},
    {"id": "v26_zero_ram_waste", "cat": "mastery", "rarity": "bronze", "xp": 110,
     "title": "Zero Risipă RAM", "desc": "Folosește Eliberează RAM sau Curăță Cache YouTube pentru optimizarea memoriei.",
     "icon": "leaf", "stat": "yt_ram_optimizations", "target": 1, "secret": False},
    {"id": "v26_architect", "cat": "mastery", "rarity": "platinum", "xp": 850,
     "title": "Arhitect Aura v2.6", "desc": "Deblochează cel puțin 5 dintre realizările noi (Analyzer, HUD, YouTube Lite & Ghost Overlay).",
     "icon": "crown", "stat": "v26_unlocked_count", "target": 5, "secret": False},
]

V26_BASE_ACH_IDS = (
    "v26_spectral_detective",
    "v26_fake_hunter",
    "v26_true_hires",
    "v26_shadow_control",
    "v26_hud_commander",
    "v26_youtube_zen",
    "v26_ghost_mode",
    "v26_multitask_pro",
    "v26_zero_ram_waste",
)

# Keep Platinum 100% target dynamically synced to exact catalog size
for _ach_item in ACHIEVEMENTS_CATALOG:
    if _ach_item["id"] == "meta_platinum":
        _ach_item["target"] = len(ACHIEVEMENTS_CATALOG) - 1
        break

ACHIEVEMENTS_BY_ID: dict[str, dict[str, Any]] = {a["id"]: a for a in ACHIEVEMENTS_CATALOG}

# ============================================================================
# 16 DAILY QUESTS POOL (3 deterministic quests chosen per calendar day)
# ============================================================================
DAILY_QUEST_POOL: list[dict[str, Any]] = [
    {"id": "dq_play_3",      "title": "Sesiune de Ascultare",     "desc": "Redă 3 melodii astăzi în Music Player sau Spotify.",     "metric": "plays",          "target": 3,  "xp": 75,  "icon": "play"},
    {"id": "dq_play_8",      "title": "Mini Maraton Zilnic",      "desc": "Redă 8 melodii diferite pe parcursul zilei.",            "metric": "plays",          "target": 8,  "xp": 120, "icon": "headphones"},
    {"id": "dq_listen_10",   "title": "10 Minute de Vibe",        "desc": "Ascultă 10 minute de muzică astăzi.",                    "metric": "listen_minutes", "target": 10, "xp": 90,  "icon": "clock"},
    {"id": "dq_listen_25",   "title": "Focus Muzical 25m",        "desc": "Acumulează 25 de minute de ascultare astăzi.",           "metric": "listen_minutes", "target": 25, "xp": 140, "icon": "clock"},
    {"id": "dq_dl_2",        "title": "Conversie Rapidă",         "desc": "Descarcă sau convertește 2 piese astăzi.",               "metric": "downloads",      "target": 2,  "xp": 110, "icon": "download"},
    {"id": "dq_dl_5",        "title": "Colector Activ",           "desc": "Salvează 5 fișiere media astăzi.",                       "metric": "downloads",      "target": 5,  "xp": 160, "icon": "layers"},
    {"id": "dq_lossless_1",  "title": "Calitate Studio Azi",      "desc": "Descarcă o piesă în FLAC sau WAV Lossless astăzi.",      "metric": "lossless",       "target": 1,  "xp": 115, "icon": "gem"},
    {"id": "dq_search_2",    "title": "Cercetaș Muzical",         "desc": "Caută sau analizează 2 piese/link-uri astăzi.",          "metric": "searches",       "target": 2,  "xp": 65,  "icon": "search"},
    {"id": "dq_search_5",    "title": "Explorator Curios",        "desc": "Efectuează 5 căutări sau analize de link-uri azi.",      "metric": "searches",       "target": 5,  "xp": 100, "icon": "search"},
    {"id": "dq_explore_1",   "title": "La Curent cu Topurile",    "desc": "Verifică un clasament în Explore & Top.",                "metric": "explore",        "target": 1,  "xp": 60,  "icon": "flame"},
    {"id": "dq_explore_3",   "title": "Turul Clasamentelor",      "desc": "Deschide 3 clasamente în Explore & Top azi.",            "metric": "explore",        "target": 3,  "xp": 95,  "icon": "trending"},
    {"id": "dq_fx_or_prof",  "title": "Experiment Audio",         "desc": "Schimbă un profil Live Audio sau aplică un efect DSP.",  "metric": "audio_tweak",    "target": 1,  "xp": 70,  "icon": "sparkles"},
    {"id": "dq_fx_tweak_3",  "title": "Laborator de Sunet",       "desc": "Testează 3 efecte DSP sau profiluri audio azi.",         "metric": "audio_tweak",    "target": 3,  "xp": 110, "icon": "sliders"},
    {"id": "dq_lyrics_1",    "title": "Moment Karaoke",           "desc": "Deschide versurile sincronizate la o melodie.",          "metric": "lyrics",         "target": 1,  "xp": 70,  "icon": "mic"},
    {"id": "dq_views_4",     "title": "Tur de Studio",            "desc": "Navighează prin 4 secțiuni diferite azi.",               "metric": "views",          "target": 4,  "xp": 60,  "icon": "compass"},
    {"id": "dq_views_7",     "title": "Inspectare Completă",      "desc": "Vizitează 7 secțiuni diferite ale NOXTRIX azi.",      "metric": "views",          "target": 7,  "xp": 100, "icon": "compass"},
]

DAILY_BONUS_CHEST_XP = 150


# ============================================================================
# LEVELING MATH
# ============================================================================
def xp_needed_for_level(level: int) -> int:
    """XP required to advance from `level` to `level + 1`."""
    lv = max(1, int(level))
    return int(round(180 + (lv - 1) * 95 + ((lv - 1) ** 1.42) * 16))


def compute_level_info(total_xp: int) -> dict[str, Any]:
    xp = max(0, int(total_xp))
    level = 1
    rem = xp
    while level < 99:
        need = xp_needed_for_level(level)
        if rem < need:
            break
        rem -= need
        level += 1
    need_next = xp_needed_for_level(level)
    pct = round(min(100.0, (rem / need_next) * 100.0), 1) if need_next > 0 else 100.0

    rank = RANKS[0]
    for r in RANKS:
        if level >= r["min_level"]:
            rank = r
    next_rank = None
    for r in RANKS:
        if r["min_level"] > level:
            next_rank = r
            break

    return {
        "total_xp": xp,
        "level": level,
        "level_xp": rem,
        "level_xp_needed": need_next,
        "level_pct": pct,
        "rank": rank,
        "next_rank": next_rank,
    }


def _today_str() -> str:
    return datetime.date.today().isoformat()


def _pick_daily_quests(date_str: str) -> list[dict[str, Any]]:
    digest = hashlib.sha256(f"aura-daily-v2-{date_str}".encode("utf-8")).digest()
    chosen: list[dict[str, Any]] = []
    used_metrics: set[str] = set()
    pool_len = len(DAILY_QUEST_POOL)
    for b in digest:
        cand = DAILY_QUEST_POOL[b % pool_len]
        if cand["metric"] not in used_metrics:
            used_metrics.add(cand["metric"])
            chosen.append(dict(cand))
        if len(chosen) == 3:
            break
    return chosen


def _default_state() -> dict[str, Any]:
    today = _today_str()
    return {
        "version": 2,
        "created_at": time.time(),
        "updated_at": time.time(),
        "bonus_xp": 0,
        "unlocked": {},
        "recent_unlocks": [],
        "stats": {
            "downloads_total": 0,
            "downloads_mp3_320": 0,
            "downloads_lossless": 0,
            "downloads_wav": 0,
            "downloads_alt_codec": 0,
            "downloads_video": 0,
            "downloads_4k": 0,
            "downloads_trimmed": 0,
            "downloads_loudnorm": 0,
            "downloads_with_fx": 0,
            "downloads_local": 0,
            "batch_downloads": 0,
            "max_downloads_single_day": 0,
            "total_mb_saved": 0.0,
            "platforms": [],
            "formats": {},
            "tracks_played": 0,
            "listen_seconds": 0.0,
            "lyrics_opened": 0,
            "dj_mix_used": 0,
            "dj_crossfade_tweaks": 0,
            "local_imports": 0,
            "playback_modes": [],
            "fx_exports": 0,
            "fx_slowed_used": 0,
            "fx_8d_used": 0,
            "fx_nightcore_used": 0,
            "fx_underwater_used": 0,
            "fx_lofi_used": 0,
            "fx_bass_used": 0,
            "fx_pitch_used": 0,
            "fx_eq_used": 0,
            "fx_custom_presets": 0,
            "live_profiles": [],
            "stems_completed": 0,
            "stems_4ch_completed": 0,
            "stems_mix_exports": 0,
            "stems_single_saves": 0,
            "stem_console_actions": [],
            "stem_sent_to_fx": 0,
            "spotify_connected": 0,
            "spotify_lossless_used": 0,
            "spotify_likes": 0,
            "spotify_queue_adds": 0,
            "spotify_dsp_routes": 0,
            "spotify_to_converter": 0,
            "explore_charts": [],
            "explore_plays": 0,
            "explore_downloads": 0,
            "searches_total": 0,
            "views_visited": ["studio"],
            "daily_quests_completed": 0,
            "daily_chests_claimed": 0,
            "rewards_equipped": 0,
            "night_owl_actions": 0,
            "early_bird_actions": 0,
            "midnight_actions": 0,
            "weekend_actions": 0,
            "eco_ram_toggles": 0,
            "shortcuts_used": [],
            "fullscreen_toggles": 0,
            "drag_drop_uses": 0,
            "artworks_saved": 0,
            "backups_exported": 0,
            "max_pinned_count": 0,
            "perfectionist_downloads": 0,
            "secret_pulse_unlocked": 0,
            "analyzer_runs": 0,
            "analyzer_fakes_detected": 0,
            "analyzer_true_hires": 0,
            "bg_hotkeys_used": 0,
            "hud_bg_triggers": 0,
            "yt_zen_activated": 0,
            "yt_ghost_locked_uses": 0,
            "yt_ghost_hotkey_controls": 0,
            "yt_ram_optimizations": 0,
            "current_streak": 1,
            "best_streak": 1,
            "last_active_date": today,
            "activity_days": {today: 1},
        },
        "daily": {
            "date": today,
            "metrics": {
                "plays": 0,
                "listen_seconds": 0.0,
                "downloads": 0,
                "lossless": 0,
                "searches": 0,
                "explore": 0,
                "audio_tweak": 0,
                "lyrics": 0,
                "views": [],
            },
            "completed_ids": [],
            "bonus_claimed": False,
        },
        "preferences": {
            "equipped_theme": "reactive",
            "equipped_badge": "listener",
            "pinned_ids": [],
            "sound_style": "chime",
            "show_popups": True,
            "show_confetti": True,
        },
        "history_synced": False,
    }


class AchievementsEngine:
    def __init__(self, path: Path = ACHIEVEMENTS_FILE) -> None:
        self.path = path
        self._use_db = (path == ACHIEVEMENTS_FILE)
        self._lock = threading.RLock()
        self._broadcaster: Optional[Callable[[dict[str, Any]], None]] = None
        self._state: dict[str, Any] = _default_state()
        self._load()

    def set_broadcaster(self, cb: Callable[[dict[str, Any]], None]) -> None:
        self._broadcaster = cb

    def _emit_ws(self, payload: dict[str, Any]) -> None:
        if self._broadcaster:
            try:
                self._broadcaster(payload)
            except Exception:
                pass

    def _load(self) -> None:
        with self._lock:
            base = _default_state()
            raw = None
            if self._use_db:
                try:
                    aura_db.migrate_legacy_json_if_needed()
                    raw = aura_db.load_achievements_state()
                except Exception:
                    raw = None
            if raw is None and (not self._use_db or not aura_db.get_meta("legacy_json_migrated_v1")):
                if self.path.exists():
                    try:
                        raw = json.loads(self.path.read_text(encoding="utf-8"))
                    except Exception:
                        raw = None
            if isinstance(raw, dict):
                self._merge_state(base, raw)
            self._state = base
            self._touch_daily_and_streak(increment_activity=False)
            if self._use_db:
                # Only persist initial row if none existed yet, to avoid bumping dirty_rev on every boot
                if aura_db.load_achievements_state() is None:
                    self._save_unlocked()
            else:
                self._save_unlocked()

    def reload_for_active_uid(self, broadcast: bool = True) -> dict[str, Any]:
        with self._lock:
            self._load()
            snap = self._build_snapshot_unlocked()
        if broadcast:
            self._emit_ws(
                {
                    "type": "achievements_update",
                    "newly_unlocked": [],
                    "newly_completed_quests": [],
                    "level_up": None,
                    "snapshot": snap,
                }
            )
        return snap

    def get_raw_state(self) -> dict[str, Any]:
        with self._lock:
            return json.loads(json.dumps(self._state))

    def merge_remote_state(self, remote_raw: dict[str, Any], broadcast: bool = True) -> dict[str, Any]:
        """Non-destructive merge of cloud or guest achievements state into active user state."""
        if not isinstance(remote_raw, dict):
            return self.get_snapshot()
        list_stat_keys = {
            "platforms",
            "live_profiles",
            "explore_charts",
            "views_visited",
            "shortcuts_used",
            "playback_modes",
            "stem_console_actions",
        }
        dict_int_keys = {"formats", "activity_days"}
        with self._lock:
            loc = self._state
            loc_created = float(loc.get("created_at") or 0)
            rem_created = float(remote_raw.get("created_at") or 0)
            if rem_created > 0 and (loc_created <= 0 or rem_created < loc_created):
                loc["created_at"] = rem_created

            loc["bonus_xp"] = max(int(loc.get("bonus_xp") or 0), int(remote_raw.get("bonus_xp") or 0))
            loc["history_synced"] = bool(loc.get("history_synced") or remote_raw.get("history_synced"))

            # Union unlocked trophies keeping earliest unlock timestamp
            rem_un = remote_raw.get("unlocked")
            if isinstance(rem_un, dict):
                for aid, info in rem_un.items():
                    if aid not in ACHIEVEMENTS_BY_ID or not isinstance(info, dict):
                        continue
                    rem_at = float(info.get("at") or time.time())
                    if aid not in loc["unlocked"]:
                        loc["unlocked"][aid] = {"at": rem_at}
                    else:
                        loc_at = float(loc["unlocked"][aid].get("at") or rem_at)
                        loc["unlocked"][aid]["at"] = min(loc_at, rem_at)

            # Merge recent_unlocks by id
            recent_by_id: dict[str, dict[str, Any]] = {}
            for item in (loc.get("recent_unlocks") or []) + (remote_raw.get("recent_unlocks") or []):
                if isinstance(item, dict) and item.get("id") in ACHIEVEMENTS_BY_ID:
                    aid = item["id"]
                    prev = recent_by_id.get(aid)
                    if not prev or float(item.get("at") or 0) > float(prev.get("at") or 0):
                        recent_by_id[aid] = {
                            "id": aid,
                            "at": float(item.get("at") or time.time()),
                            "xp": int(item.get("xp") or ACHIEVEMENTS_BY_ID[aid]["xp"]),
                        }
            loc["recent_unlocks"] = sorted(recent_by_id.values(), key=lambda x: x["at"], reverse=True)[:50]

            # Merge stats non-destructively (max for numbers, union for sets/dicts)
            rem_stats = remote_raw.get("stats")
            if isinstance(rem_stats, dict):
                l_stats = loc["stats"]
                for sk, rv in rem_stats.items():
                    if sk not in l_stats:
                        continue
                    lv = l_stats[sk]
                    if sk in list_stat_keys:
                        merged_list = list(dict.fromkeys((lv if isinstance(lv, list) else []) + (rv if isinstance(rv, list) else [])))
                        l_stats[sk] = merged_list
                    elif sk in dict_int_keys:
                        ld = dict(lv) if isinstance(lv, dict) else {}
                        if isinstance(rv, dict):
                            for dk, dv in rv.items():
                                try:
                                    ld[str(dk)] = max(int(ld.get(str(dk), 0)), int(dv))
                                except Exception:
                                    pass
                        if sk == "activity_days" and len(ld) > 45:
                            for old_k in sorted(ld.keys())[:-45]:
                                ld.pop(old_k, None)
                        l_stats[sk] = ld
                    elif sk == "last_active_date":
                        if isinstance(rv, str) and rv > str(lv or ""):
                            l_stats[sk] = rv
                    elif isinstance(lv, (int, float)) and isinstance(rv, (int, float)):
                        if isinstance(lv, float) or isinstance(rv, float):
                            l_stats[sk] = round(max(float(lv), float(rv)), 2)
                        else:
                            l_stats[sk] = max(int(lv), int(rv))

            # Merge today's daily progress
            today = _today_str()
            rem_daily = remote_raw.get("daily")
            if isinstance(rem_daily, dict) and rem_daily.get("date") == today:
                if loc["daily"].get("date") != today:
                    loc["daily"]["date"] = today
                lm = loc["daily"]["metrics"]
                rm = rem_daily.get("metrics") if isinstance(rem_daily.get("metrics"), dict) else {}
                for mk, mv in rm.items():
                    if mk not in lm:
                        continue
                    if mk == "views":
                        lm["views"] = list(dict.fromkeys((lm.get("views") or []) + (mv if isinstance(mv, list) else [])))
                    elif isinstance(lm[mk], (int, float)) and isinstance(mv, (int, float)):
                        lm[mk] = max(lm[mk], mv)
                loc["daily"]["completed_ids"] = list(
                    dict.fromkeys((loc["daily"].get("completed_ids") or []) + (rem_daily.get("completed_ids") or []))
                )
                loc["daily"]["bonus_claimed"] = bool(loc["daily"].get("bonus_claimed") or rem_daily.get("bonus_claimed"))

            # Adopt newer preferences if remote is newer
            rem_prefs = remote_raw.get("preferences")
            if isinstance(rem_prefs, dict) and float(remote_raw.get("updated_at") or 0) > float(loc.get("updated_at") or 0):
                for pk, pv in rem_prefs.items():
                    if pk in loc["preferences"]:
                        loc["preferences"][pk] = pv

            self._touch_daily_and_streak(increment_activity=False)
            self._evaluate_all(silent=True)
            self._save_unlocked()
            snap = self._build_snapshot_unlocked()

        if broadcast:
            self._emit_ws(
                {
                    "type": "achievements_update",
                    "newly_unlocked": [],
                    "newly_completed_quests": [],
                    "level_up": None,
                    "snapshot": snap,
                }
            )
        return snap

    def _merge_state(self, base: dict[str, Any], raw: dict[str, Any]) -> None:
        for k in ("version", "created_at", "updated_at", "bonus_xp", "history_synced"):
            if k in raw:
                base[k] = raw[k]
        base["version"] = 2
        if isinstance(raw.get("unlocked"), dict):
            base["unlocked"] = {
                aid: v for aid, v in raw["unlocked"].items()
                if aid in ACHIEVEMENTS_BY_ID and isinstance(v, dict)
            }
        if isinstance(raw.get("recent_unlocks"), list):
            base["recent_unlocks"] = [
                r for r in raw["recent_unlocks"][:50]
                if isinstance(r, dict) and r.get("id") in ACHIEVEMENTS_BY_ID
            ]
        if isinstance(raw.get("stats"), dict):
            for sk, sv in raw["stats"].items():
                if sk in base["stats"]:
                    base["stats"][sk] = sv
        if isinstance(raw.get("daily"), dict):
            d_raw = raw["daily"]
            if d_raw.get("date") == _today_str():
                base["daily"]["date"] = d_raw["date"]
                if isinstance(d_raw.get("metrics"), dict):
                    for mk, mv in d_raw["metrics"].items():
                        if mk in base["daily"]["metrics"]:
                            base["daily"]["metrics"][mk] = mv
                if isinstance(d_raw.get("completed_ids"), list):
                    base["daily"]["completed_ids"] = list(dict.fromkeys(d_raw["completed_ids"]))
                base["daily"]["bonus_claimed"] = bool(d_raw.get("bonus_claimed", False))
        if isinstance(raw.get("preferences"), dict):
            for pk, pv in raw["preferences"].items():
                if pk in base["preferences"]:
                    base["preferences"][pk] = pv

    def _save_unlocked(self) -> None:
        self._state["updated_at"] = time.time()
        if self._use_db:
            aura_db.save_achievements_state(self._state)
            return
        self.path.parent.mkdir(parents=True, exist_ok=True)
        tmp = self.path.with_suffix(".json.tmp")
        tmp.write_text(json.dumps(self._state, indent=2, ensure_ascii=False), encoding="utf-8")
        os.replace(tmp, self.path)

    def _touch_daily_and_streak(self, increment_activity: bool = True) -> None:
        today = _today_str()
        stats = self._state["stats"]
        last = stats.get("last_active_date") or today
        if last != today:
            try:
                d_last = datetime.date.fromisoformat(last)
                d_now = datetime.date.fromisoformat(today)
                diff = (d_now - d_last).days
                if diff == 1:
                    stats["current_streak"] = int(stats.get("current_streak", 1)) + 1
                elif diff > 1:
                    stats["current_streak"] = 1
            except Exception:
                stats["current_streak"] = 1
            stats["best_streak"] = max(int(stats.get("best_streak", 1)), int(stats.get("current_streak", 1)))
            stats["last_active_date"] = today

        if self._state["daily"].get("date") != today:
            self._state["daily"] = {
                "date": today,
                "metrics": {
                    "plays": 0,
                    "listen_seconds": 0.0,
                    "downloads": 0,
                    "lossless": 0,
                    "searches": 0,
                    "explore": 0,
                    "audio_tweak": 0,
                    "lyrics": 0,
                    "views": [],
                },
                "completed_ids": [],
                "bonus_claimed": False,
            }

        act_days = stats.get("activity_days")
        if not isinstance(act_days, dict):
            act_days = {}
            stats["activity_days"] = act_days
        if increment_activity:
            act_days[today] = int(act_days.get(today, 0)) + 1
        elif today not in act_days:
            act_days[today] = 1
        if len(act_days) > 45:
            for old_k in sorted(act_days.keys())[:-45]:
                act_days.pop(old_k, None)

    def _derived_stat_value(self, stat_name: str) -> float:
        s = self._state["stats"]
        unlocked = self._state["unlocked"]
        if stat_name == "platforms_count":
            return len(set(s.get("platforms") or []))
        if stat_name == "formats_distinct_count":
            return len([k for k, v in (s.get("formats") or {}).items() if v and v > 0])
        if stat_name == "listen_minutes":
            return round(float(s.get("listen_seconds", 0.0)) / 60.0, 2)
        if stat_name == "live_profiles_count":
            return len(set(s.get("live_profiles") or []))
        if stat_name == "explore_charts_count":
            return len(set(s.get("explore_charts") or []))
        if stat_name == "views_visited_count":
            return len(set(s.get("views_visited") or []))
        if stat_name == "shortcuts_distinct_count":
            return len(set(s.get("shortcuts_used") or []))
        if stat_name == "playback_modes_count":
            return len(set(s.get("playback_modes") or []))
        if stat_name == "stem_console_actions_count":
            return len(set(s.get("stem_console_actions") or []))
        if stat_name == "unlocked_non_meta_count":
            return sum(1 for k in unlocked if k not in ("meta_15", "meta_half", "meta_90", "meta_platinum"))
        if stat_name == "unlocked_non_platinum_count":
            return sum(1 for k in unlocked if k != "meta_platinum")
        if stat_name == "v26_unlocked_count":
            return sum(1 for k in V26_BASE_ACH_IDS if k in unlocked)
        val = s.get(stat_name, 0)
        return float(val) if isinstance(val, (int, float)) else 0.0

    def _total_xp(self) -> int:
        ach_xp = sum(
            int(ACHIEVEMENTS_BY_ID[aid]["xp"])
            for aid in self._state["unlocked"]
            if aid in ACHIEVEMENTS_BY_ID
        )
        return ach_xp + int(self._state.get("bonus_xp", 0))

    def _is_reward_unlocked(self, rew: dict[str, Any], level: int, unlocked_count: int) -> bool:
        rt = rew.get("req_type", "always")
        if rt == "always":
            return True
        if rt == "ach":
            return rew.get("req_ach") in self._state["unlocked"]
        if rt == "level_or_count":
            return level >= int(rew.get("req_level", 99)) or unlocked_count >= int(rew.get("req_count", 999))
        if rt == "ach_or_level":
            return (rew.get("req_ach") in self._state["unlocked"]) or (level >= int(rew.get("req_level", 99)))
        if rt == "ach_or_count":
            return (rew.get("req_ach") in self._state["unlocked"]) or (unlocked_count >= int(rew.get("req_count", 999)))
        return False

    def _evaluate_all(self, silent: bool = False) -> tuple[list[dict[str, Any]], list[dict[str, Any]], Optional[dict[str, Any]]]:
        prev_level = compute_level_info(self._total_xp())["level"]
        newly_unlocked: list[dict[str, Any]] = []
        newly_completed_quests: list[dict[str, Any]] = []

        # 1) Daily quests evaluation
        daily = self._state["daily"]
        quests = _pick_daily_quests(daily["date"])
        metrics = daily["metrics"]
        for q in quests:
            qid = q["id"]
            if qid in daily["completed_ids"]:
                continue
            m_name = q["metric"]
            if m_name == "listen_minutes":
                cur = float(metrics.get("listen_seconds", 0.0)) / 60.0
            elif m_name == "views":
                cur = len(set(metrics.get("views") or []))
            else:
                cur = float(metrics.get(m_name, 0))
            if cur >= float(q["target"]):
                daily["completed_ids"].append(qid)
                self._state["bonus_xp"] = int(self._state.get("bonus_xp", 0)) + int(q["xp"])
                self._state["stats"]["daily_quests_completed"] = int(self._state["stats"].get("daily_quests_completed", 0)) + 1
                newly_completed_quests.append(q)

        if len(daily["completed_ids"]) >= 3 and not daily.get("bonus_claimed"):
            daily["bonus_claimed"] = True
            self._state["bonus_xp"] = int(self._state.get("bonus_xp", 0)) + DAILY_BONUS_CHEST_XP
            self._state["stats"]["daily_chests_claimed"] = int(self._state["stats"].get("daily_chests_claimed", 0)) + 1
            newly_completed_quests.append(
                {
                    "id": "dq_bonus_chest",
                    "title": "Cufărul Zilnic Complet (3/3)",
                    "desc": "Ai finalizat toate misiunile zilnice!",
                    "xp": DAILY_BONUS_CHEST_XP,
                    "icon": "trophy",
                    "is_bonus": True,
                }
            )

        # 2) Achievements evaluation (multi-pass so meta achievements cascade cleanly)
        now_ts = time.time()
        for _ in range(4):
            found_any = False
            for ach in ACHIEVEMENTS_CATALOG:
                aid = ach["id"]
                if aid in self._state["unlocked"]:
                    continue
                cur = self._derived_stat_value(ach["stat"])
                if cur >= float(ach["target"]):
                    self._state["unlocked"][aid] = {"at": now_ts}
                    self._state["recent_unlocks"].insert(0, {"id": aid, "at": now_ts, "xp": ach["xp"]})
                    self._state["recent_unlocks"] = self._state["recent_unlocks"][:50]
                    newly_unlocked.append(ach)
                    found_any = True
            if not found_any:
                break

        new_lvl_info = compute_level_info(self._total_xp())
        level_up: Optional[dict[str, Any]] = None
        if not silent and new_lvl_info["level"] > prev_level:
            level_up = {
                "from_level": prev_level,
                "to_level": new_lvl_info["level"],
                "rank": new_lvl_info["rank"],
            }

        return newly_unlocked, newly_completed_quests, level_up

    def _check_time_secrets(self) -> None:
        now = datetime.datetime.now()
        hour = now.hour
        s = self._state["stats"]
        if hour == 0:
            s["midnight_actions"] = int(s.get("midnight_actions", 0)) + 1
        elif 1 <= hour < 5:
            s["night_owl_actions"] = int(s.get("night_owl_actions", 0)) + 1
        elif 5 <= hour < 8:
            s["early_bird_actions"] = int(s.get("early_bird_actions", 0)) + 1
        if now.weekday() >= 5:
            s["weekend_actions"] = int(s.get("weekend_actions", 0)) + 1

    def _apply_fx_flags(self, preset: str, payload: dict[str, Any]) -> None:
        s = self._state["stats"]
        p = (preset or "").lower()
        if "slow" in p or payload.get("is_slowed"):
            s["fx_slowed_used"] = int(s.get("fx_slowed_used", 0)) + 1
        if "8d" in p or "spatial" in p or payload.get("is_8d"):
            s["fx_8d_used"] = int(s.get("fx_8d_used", 0)) + 1
        if "nightcore" in p or "speed" in p or payload.get("is_nightcore"):
            s["fx_nightcore_used"] = int(s.get("fx_nightcore_used", 0)) + 1
        if "underwater" in p or "muffle" in p or payload.get("is_underwater"):
            s["fx_underwater_used"] = int(s.get("fx_underwater_used", 0)) + 1
        if "lofi" in p or "vinyl" in p or payload.get("is_lofi"):
            s["fx_lofi_used"] = int(s.get("fx_lofi_used", 0)) + 1
        if "bass" in p or payload.get("is_bass"):
            s["fx_bass_used"] = int(s.get("fx_bass_used", 0)) + 1
        if payload.get("is_pitch"):
            s["fx_pitch_used"] = int(s.get("fx_pitch_used", 0)) + 1

    def record_event(self, event_type: str, payload: Optional[dict[str, Any]] = None, broadcast: bool = True) -> dict[str, Any]:
        payload = payload or {}
        with self._lock:
            self._touch_daily_and_streak(increment_activity=(event_type not in ("listen_seconds", "ping")))
            s = self._state["stats"]
            dm = self._state["daily"]["metrics"]

            if event_type == "download_completed":
                s["downloads_total"] = int(s.get("downloads_total", 0)) + 1
                dm["downloads"] = int(dm.get("downloads", 0)) + 1
                s["max_downloads_single_day"] = max(int(s.get("max_downloads_single_day", 0)), int(dm["downloads"]))

                fmt = str(payload.get("format") or "").upper()
                qual = str(payload.get("quality") or "").lower()
                plat = str(payload.get("platform") or "").lower()
                mode = str(payload.get("mode") or "audio").lower()
                sz = float(payload.get("file_size_mb") or 0.0)
                if sz > 0:
                    s["total_mb_saved"] = round(float(s.get("total_mb_saved", 0.0)) + sz, 2)
                if fmt:
                    fmts = s.get("formats") if isinstance(s.get("formats"), dict) else {}
                    fmts[fmt] = int(fmts.get(fmt, 0)) + 1
                    s["formats"] = fmts
                if fmt == "MP3" and "320" in qual:
                    s["downloads_mp3_320"] = int(s.get("downloads_mp3_320", 0)) + 1
                if fmt in ("FLAC", "WAV"):
                    s["downloads_lossless"] = int(s.get("downloads_lossless", 0)) + 1
                    dm["lossless"] = int(dm.get("lossless", 0)) + 1
                if fmt == "WAV":
                    s["downloads_wav"] = int(s.get("downloads_wav", 0)) + 1
                if fmt in ("OPUS", "OGG", "M4A"):
                    s["downloads_alt_codec"] = int(s.get("downloads_alt_codec", 0)) + 1
                if mode == "video":
                    s["downloads_video"] = int(s.get("downloads_video", 0)) + 1
                    if any(q in qual for q in ("2160", "4320", "4k", "8k")):
                        s["downloads_4k"] = int(s.get("downloads_4k", 0)) + 1
                if plat == "local":
                    s["downloads_local"] = int(s.get("downloads_local", 0)) + 1
                elif plat and plat not in ("fx", "stems"):
                    plats = list(s.get("platforms") or [])
                    if plat not in plats:
                        plats.append(plat)
                        s["platforms"] = plats
                if payload.get("trimmed"):
                    s["downloads_trimmed"] = int(s.get("downloads_trimmed", 0)) + 1
                if payload.get("loudnorm"):
                    s["downloads_loudnorm"] = int(s.get("downloads_loudnorm", 0)) + 1
                if payload.get("has_fx"):
                    s["downloads_with_fx"] = int(s.get("downloads_with_fx", 0)) + 1
                if payload.get("loudnorm") and payload.get("embed_lyrics") and (fmt in ("FLAC", "WAV") or "320" in qual):
                    s["perfectionist_downloads"] = int(s.get("perfectionist_downloads", 0)) + 1
                self._check_time_secrets()

            elif event_type == "batch_download":
                count = int(payload.get("count") or 1)
                if count >= 3:
                    s["batch_downloads"] = int(s.get("batch_downloads", 0)) + 1
                if payload.get("from_explore"):
                    s["explore_downloads"] = int(s.get("explore_downloads", 0)) + 1

            elif event_type == "explore_download":
                s["explore_downloads"] = int(s.get("explore_downloads", 0)) + 1

            elif event_type == "explore_play":
                s["explore_plays"] = int(s.get("explore_plays", 0)) + 1

            elif event_type == "play_track":
                s["tracks_played"] = int(s.get("tracks_played", 0)) + 1
                dm["plays"] = int(dm.get("plays", 0)) + 1
                self._check_time_secrets()

            elif event_type == "listen_seconds":
                sec = max(0.0, min(120.0, float(payload.get("seconds") or 0.0)))
                if sec > 0:
                    s["listen_seconds"] = round(float(s.get("listen_seconds", 0.0)) + sec, 1)
                    dm["listen_seconds"] = round(float(dm.get("listen_seconds", 0.0)) + sec, 1)
                    self._check_time_secrets()

            elif event_type == "karaoke_open":
                s["lyrics_opened"] = int(s.get("lyrics_opened", 0)) + 1
                dm["lyrics"] = int(dm.get("lyrics", 0)) + 1

            elif event_type == "dj_mix":
                s["dj_mix_used"] = int(s.get("dj_mix_used", 0)) + 1
                dm["audio_tweak"] = int(dm.get("audio_tweak", 0)) + 1

            elif event_type == "dj_crossfade":
                s["dj_crossfade_tweaks"] = int(s.get("dj_crossfade_tweaks", 0)) + 1
                dm["audio_tweak"] = int(dm.get("audio_tweak", 0)) + 1

            elif event_type == "local_import":
                s["local_imports"] = int(s.get("local_imports", 0)) + 1

            elif event_type == "playback_mode":
                mode_k = str(payload.get("mode") or "").lower()
                if mode_k in ("shuffle", "repeat"):
                    arr = list(s.get("playback_modes") or [])
                    if mode_k not in arr:
                        arr.append(mode_k)
                        s["playback_modes"] = arr

            elif event_type == "fx_export":
                cnt = max(1, int(payload.get("count") or 1))
                s["fx_exports"] = int(s.get("fx_exports", 0)) + cnt
                dm["downloads"] = int(dm.get("downloads", 0)) + cnt
                dm["audio_tweak"] = int(dm.get("audio_tweak", 0)) + 1
                sz = float(payload.get("file_size_mb") or 0.0)
                if sz > 0:
                    s["total_mb_saved"] = round(float(s.get("total_mb_saved", 0.0)) + sz, 2)
                self._apply_fx_flags(str(payload.get("preset") or ""), payload)

            elif event_type == "fx_preset_use":
                dm["audio_tweak"] = int(dm.get("audio_tweak", 0)) + 1
                self._apply_fx_flags(str(payload.get("preset") or ""), payload)

            elif event_type == "fx_pitch_use":
                s["fx_pitch_used"] = int(s.get("fx_pitch_used", 0)) + 1
                dm["audio_tweak"] = int(dm.get("audio_tweak", 0)) + 1

            elif event_type == "fx_eq_use":
                s["fx_eq_used"] = int(s.get("fx_eq_used", 0)) + 1
                dm["audio_tweak"] = int(dm.get("audio_tweak", 0)) + 1

            elif event_type == "fx_custom_preset":
                s["fx_custom_presets"] = int(s.get("fx_custom_presets", 0)) + 1
                dm["audio_tweak"] = int(dm.get("audio_tweak", 0)) + 1

            elif event_type == "live_profile":
                pid = str(payload.get("profile") or "").strip().lower()
                if pid:
                    profs = list(s.get("live_profiles") or [])
                    if pid not in profs:
                        profs.append(pid)
                        s["live_profiles"] = profs
                    self._apply_fx_flags(pid, payload)
                    dm["audio_tweak"] = int(dm.get("audio_tweak", 0)) + 1

            elif event_type == "stem_completed":
                s["stems_completed"] = int(s.get("stems_completed", 0)) + 1
                if str(payload.get("mode") or "") == "4stems" or int(payload.get("stem_count") or 0) >= 4:
                    s["stems_4ch_completed"] = int(s.get("stems_4ch_completed", 0)) + 1

            elif event_type == "stem_mix_export":
                s["stems_mix_exports"] = int(s.get("stems_mix_exports", 0)) + 1
                sz = float(payload.get("file_size_mb") or 0.0)
                if sz > 0:
                    s["total_mb_saved"] = round(float(s.get("total_mb_saved", 0.0)) + sz, 2)

            elif event_type == "stem_single_save":
                s["stems_single_saves"] = int(s.get("stems_single_saves", 0)) + 1
                sz = float(payload.get("file_size_mb") or 0.0)
                if sz > 0:
                    s["total_mb_saved"] = round(float(s.get("total_mb_saved", 0.0)) + sz, 2)

            elif event_type == "stem_console":
                act = str(payload.get("action") or "").lower()
                if act in ("solo", "mute"):
                    arr = list(s.get("stem_console_actions") or [])
                    if act not in arr:
                        arr.append(act)
                        s["stem_console_actions"] = arr

            elif event_type == "stem_to_fx":
                s["stem_sent_to_fx"] = int(s.get("stem_sent_to_fx", 0)) + 1

            elif event_type == "spotify_connect":
                s["spotify_connected"] = max(1, int(s.get("spotify_connected", 0)))

            elif event_type == "spotify_lossless":
                s["spotify_lossless_used"] = int(s.get("spotify_lossless_used", 0)) + 1

            elif event_type == "spotify_like":
                s["spotify_likes"] = int(s.get("spotify_likes", 0)) + 1

            elif event_type == "spotify_queue_add":
                s["spotify_queue_adds"] = int(s.get("spotify_queue_adds", 0)) + 1

            elif event_type == "spotify_dsp_route":
                s["spotify_dsp_routes"] = int(s.get("spotify_dsp_routes", 0)) + 1
                dm["audio_tweak"] = int(dm.get("audio_tweak", 0)) + 1

            elif event_type == "spotify_to_converter":
                s["spotify_to_converter"] = int(s.get("spotify_to_converter", 0)) + 1

            elif event_type == "explore_chart":
                cid = str(payload.get("chart_id") or "").strip()
                if cid:
                    charts = list(s.get("explore_charts") or [])
                    if cid not in charts:
                        charts.append(cid)
                        s["explore_charts"] = charts
                dm["explore"] = int(dm.get("explore", 0)) + 1

            elif event_type == "view_visit":
                view = str(payload.get("view") or "").strip().lower()
                if view:
                    vv = list(s.get("views_visited") or [])
                    if view not in vv:
                        vv.append(view)
                        s["views_visited"] = vv
                    dv = list(dm.get("views") or [])
                    if view not in dv:
                        dv.append(view)
                        dm["views"] = dv

            elif event_type == "search":
                s["searches_total"] = int(s.get("searches_total", 0)) + 1
                dm["searches"] = int(dm.get("searches", 0)) + 1

            elif event_type == "eco_ram":
                s["eco_ram_toggles"] = int(s.get("eco_ram_toggles", 0)) + 1

            elif event_type == "shortcut":
                sc = str(payload.get("key") or "").strip().lower()
                if sc in ("ctrl+k", "ctrl+b"):
                    scs = list(s.get("shortcuts_used") or [])
                    if sc not in scs:
                        scs.append(sc)
                        s["shortcuts_used"] = scs

            elif event_type == "fullscreen":
                s["fullscreen_toggles"] = int(s.get("fullscreen_toggles", 0)) + 1

            elif event_type == "drag_drop":
                s["drag_drop_uses"] = int(s.get("drag_drop_uses", 0)) + 1

            elif event_type == "artwork_saved":
                s["artworks_saved"] = int(s.get("artworks_saved", 0)) + 1

            elif event_type == "backup_exported":
                s["backups_exported"] = int(s.get("backups_exported", 0)) + 1

            elif event_type == "secret_pulse":
                s["secret_pulse_unlocked"] = 1

            elif event_type == "analyzer_completed":
                s["analyzer_runs"] = int(s.get("analyzer_runs", 0)) + 1
                verdict = str(payload.get("verdict") or "").strip().upper()
                if verdict in ("FAKE_LOSSLESS", "PADDED_HIRES"):
                    s["analyzer_fakes_detected"] = int(s.get("analyzer_fakes_detected", 0)) + 1
                elif verdict == "TRUE_HIRES":
                    s["analyzer_true_hires"] = int(s.get("analyzer_true_hires", 0)) + 1

            elif event_type == "bg_hotkey_used":
                s["bg_hotkeys_used"] = int(s.get("bg_hotkeys_used", 0)) + 1

            elif event_type == "hud_bg_shown":
                s["hud_bg_triggers"] = int(s.get("hud_bg_triggers", 0)) + 1

            elif event_type == "yt_zen_used":
                s["yt_zen_activated"] = int(s.get("yt_zen_activated", 0)) + 1

            elif event_type == "yt_ghost_locked":
                s["yt_ghost_locked_uses"] = int(s.get("yt_ghost_locked_uses", 0)) + 1

            elif event_type == "yt_ghost_hotkey_control":
                s["yt_ghost_hotkey_controls"] = int(s.get("yt_ghost_hotkey_controls", 0)) + 1

            elif event_type == "yt_ram_optimized":
                s["yt_ram_optimizations"] = int(s.get("yt_ram_optimizations", 0)) + 1

            newly_unlocked, newly_quests, level_up = self._evaluate_all(silent=False)
            self._save_unlocked()
            snap = self._build_snapshot_unlocked()

        result = {
            "newly_unlocked": newly_unlocked,
            "newly_completed_quests": newly_quests,
            "level_up": level_up,
            "snapshot": snap,
        }
        if broadcast and (
            newly_unlocked
            or newly_quests
            or level_up
            or event_type
            in ("download_completed", "stem_completed", "fx_export", "stem_mix_export", "stem_single_save", "artwork_saved")
        ):
            self._emit_ws(
                {
                    "type": "achievements_update",
                    "newly_unlocked": newly_unlocked,
                    "newly_completed_quests": newly_quests,
                    "level_up": level_up,
                    "snapshot": snap,
                }
            )
        return result

    def sync_from_history(self, history_items: list[dict[str, Any]], custom_presets_count: int = 0, force: bool = False) -> dict[str, Any]:
        """Credit user for existing downloaded files & custom presets without spamming live toasts."""
        with self._lock:
            if self._state.get("history_synced") and not force:
                return {"synced": False, "snapshot": self._build_snapshot_unlocked()}

            s = self._state["stats"]
            dl_count = 0
            mp3_320_count = 0
            lossless_count = 0
            wav_count = 0
            alt_codec_count = 0
            video_count = 0
            k4_count = 0
            local_dl_count = 0
            fx_count = 0
            stems_count = 0
            total_mb = 0.0
            plats = set(s.get("platforms") or [])
            fmts = dict(s.get("formats") or {})
            hist_fmts: dict[str, int] = {}

            for it in history_items or []:
                if not isinstance(it, dict):
                    continue
                plat = str(it.get("platform") or "").lower()
                fmt = str(it.get("format") or "").upper()
                qual = str(it.get("quality") or "").lower()
                mode = str(it.get("mode") or "audio").lower()
                sz = float(it.get("file_size_mb") or 0.0)
                total_mb += max(0.0, sz)
                if fmt:
                    hist_fmts[fmt] = hist_fmts.get(fmt, 0) + 1

                if plat == "fx":
                    fx_count += 1
                elif plat == "stems":
                    stems_count += 1
                else:
                    dl_count += 1
                    if plat == "local":
                        local_dl_count += 1
                    elif plat:
                        plats.add(plat)
                    if fmt == "MP3" and "320" in qual:
                        mp3_320_count += 1
                    if fmt in ("FLAC", "WAV"):
                        lossless_count += 1
                    if fmt == "WAV":
                        wav_count += 1
                    if fmt in ("OPUS", "OGG", "M4A"):
                        alt_codec_count += 1
                    if mode == "video":
                        video_count += 1
                        if any(q in qual for q in ("2160", "4320", "4k", "8k")):
                            k4_count += 1

            for k, v in hist_fmts.items():
                fmts[k] = max(int(fmts.get(k, 0)), v)
            s["formats"] = fmts

            s["downloads_total"] = max(int(s.get("downloads_total", 0)), dl_count)
            s["downloads_mp3_320"] = max(int(s.get("downloads_mp3_320", 0)), mp3_320_count)
            s["downloads_lossless"] = max(int(s.get("downloads_lossless", 0)), lossless_count)
            s["downloads_wav"] = max(int(s.get("downloads_wav", 0)), wav_count)
            s["downloads_alt_codec"] = max(int(s.get("downloads_alt_codec", 0)), alt_codec_count)
            s["downloads_video"] = max(int(s.get("downloads_video", 0)), video_count)
            s["downloads_4k"] = max(int(s.get("downloads_4k", 0)), k4_count)
            s["downloads_local"] = max(int(s.get("downloads_local", 0)), local_dl_count)
            s["fx_exports"] = max(int(s.get("fx_exports", 0)), fx_count)
            s["stems_completed"] = max(int(s.get("stems_completed", 0)), stems_count)
            s["total_mb_saved"] = round(max(float(s.get("total_mb_saved", 0.0)), total_mb), 2)
            s["platforms"] = sorted(plats)
            s["fx_custom_presets"] = max(int(s.get("fx_custom_presets", 0)), int(custom_presets_count))

            self._state["history_synced"] = True
            newly, _, _ = self._evaluate_all(silent=True)
            self._save_unlocked()
            snap = self._build_snapshot_unlocked()
            return {"synced": True, "newly_unlocked_count": len(newly), "snapshot": snap}

    def update_preferences(self, prefs: dict[str, Any]) -> dict[str, Any]:
        with self._lock:
            cur = self._state["preferences"]
            s = self._state["stats"]
            lvl_info = compute_level_info(self._total_xp())
            unlocked_cnt = len(self._state["unlocked"])

            if "equipped_theme" in prefs:
                tid = str(prefs["equipped_theme"])
                theme_obj = next((t for t in REWARD_THEMES if t["id"] == tid), None)
                if theme_obj and self._is_reward_unlocked(theme_obj, lvl_info["level"], unlocked_cnt):
                    cur["equipped_theme"] = tid
                    if tid != "reactive":
                        s["rewards_equipped"] = int(s.get("rewards_equipped", 0)) + 1

            if "equipped_badge" in prefs:
                bid = str(prefs["equipped_badge"])
                badge_obj = next((b for b in REWARD_BADGES if b["id"] == bid), None)
                if badge_obj and self._is_reward_unlocked(badge_obj, lvl_info["level"], unlocked_cnt):
                    cur["equipped_badge"] = bid
                    if bid != "listener":
                        s["rewards_equipped"] = int(s.get("rewards_equipped", 0)) + 1

            if "pinned_ids" in prefs and isinstance(prefs["pinned_ids"], list):
                valid_pins = [
                    str(pid) for pid in prefs["pinned_ids"]
                    if str(pid) in self._state["unlocked"]
                ][:3]
                cur["pinned_ids"] = valid_pins
                s["max_pinned_count"] = max(int(s.get("max_pinned_count", 0)), len(valid_pins))

            if "sound_style" in prefs and str(prefs["sound_style"]) in ("chime", "trophy", "arcade", "synth", "off"):
                cur["sound_style"] = str(prefs["sound_style"])

            if "show_popups" in prefs:
                cur["show_popups"] = bool(prefs["show_popups"])

            if "show_confetti" in prefs:
                cur["show_confetti"] = bool(prefs["show_confetti"])

            newly_unlocked, newly_quests, level_up = self._evaluate_all(silent=False)
            self._save_unlocked()
            snap = self._build_snapshot_unlocked()

        self._emit_ws(
            {
                "type": "achievements_update",
                "newly_unlocked": newly_unlocked,
                "newly_completed_quests": newly_quests,
                "level_up": level_up,
                "snapshot": snap,
            }
        )
        return snap

    def export_raw(self) -> dict[str, Any]:
        with self._lock:
            self.record_event("backup_exported", {}, broadcast=True)
            return json.loads(json.dumps(self._state))

    def import_raw(self, raw_data: dict[str, Any]) -> dict[str, Any]:
        if not isinstance(raw_data, dict) or "stats" not in raw_data or "unlocked" not in raw_data:
            raise ValueError("Fișier de backup invalid pentru realizările NOXTRIX.")
        with self._lock:
            base = _default_state()
            self._merge_state(base, raw_data)
            self._state = base
            self._touch_daily_and_streak(increment_activity=False)
            self._evaluate_all(silent=True)
            self._save_unlocked()
            snap = self._build_snapshot_unlocked()
        self._emit_ws({"type": "achievements_update", "newly_unlocked": [], "newly_completed_quests": [], "level_up": None, "snapshot": snap})
        return snap

    def reset_all(self) -> dict[str, Any]:
        with self._lock:
            self._state = _default_state()
            self._state["history_synced"] = True
            self._save_unlocked()
            snap = self._build_snapshot_unlocked()
        self._emit_ws({"type": "achievements_update", "newly_unlocked": [], "newly_completed_quests": [], "level_up": None, "snapshot": snap})
        return snap

    def _build_snapshot_unlocked(self) -> dict[str, Any]:
        self._touch_daily_and_streak(increment_activity=False)
        unlocked_map = self._state["unlocked"]
        total_xp = self._total_xp()
        lvl_info = compute_level_info(total_xp)
        unlocked_cnt = len(unlocked_map)
        total_cnt = len(ACHIEVEMENTS_CATALOG)

        rarity_counts = {r: {"unlocked": 0, "total": 0} for r in RARITIES}
        items_out: list[dict[str, Any]] = []
        for ach in ACHIEVEMENTS_CATALOG:
            aid = ach["id"]
            is_un = aid in unlocked_map
            r_key = ach["rarity"]
            rarity_counts[r_key]["total"] += 1
            if is_un:
                rarity_counts[r_key]["unlocked"] += 1

            cur = self._derived_stat_value(ach["stat"])
            target = float(ach["target"])
            pct = 100.0 if is_un else round(min(99.9, (cur / target) * 100.0), 1) if target > 0 else 0.0
            items_out.append(
                {
                    **ach,
                    "unlocked": is_un,
                    "unlocked_at": unlocked_map[aid]["at"] if is_un else None,
                    "progress": min(target, round(cur, 1)),
                    "pct": pct,
                }
            )

        daily = self._state["daily"]
        dm = daily["metrics"]
        daily_quests_out: list[dict[str, Any]] = []
        for q in _pick_daily_quests(daily["date"]):
            m_name = q["metric"]
            if m_name == "listen_minutes":
                cur = round(float(dm.get("listen_seconds", 0.0)) / 60.0, 1)
            elif m_name == "views":
                cur = len(set(dm.get("views") or []))
            else:
                cur = int(dm.get(m_name, 0))
            done = q["id"] in daily["completed_ids"]
            pct = 100.0 if done else round(min(100.0, (cur / float(q["target"])) * 100.0), 1)
            daily_quests_out.append(
                {
                    **q,
                    "progress": min(q["target"], cur),
                    "pct": pct,
                    "completed": done,
                }
            )

        themes_out = [
            {**t, "unlocked": self._is_reward_unlocked(t, lvl_info["level"], unlocked_cnt)}
            for t in REWARD_THEMES
        ]
        badges_out = [
            {**b, "unlocked": self._is_reward_unlocked(b, lvl_info["level"], unlocked_cnt)}
            for b in REWARD_BADGES
        ]

        today_d = datetime.date.today()
        act_days = self._state["stats"].get("activity_days") or {}
        heatmap = []
        for offset in range(13, -1, -1):
            d_str = (today_d - datetime.timedelta(days=offset)).isoformat()
            heatmap.append({"date": d_str, "count": int(act_days.get(d_str, 0))})

        prefs = dict(self._state["preferences"])
        active_theme = next((t for t in themes_out if t["id"] == prefs.get("equipped_theme") and t["unlocked"]), themes_out[0])
        active_badge = next((b for b in badges_out if b["id"] == prefs.get("equipped_badge") and b["unlocked"]), badges_out[0])

        return {
            "summary": {
                "unlocked_count": unlocked_cnt,
                "total_count": total_cnt,
                "completion_pct": round((unlocked_cnt / total_cnt) * 100.0, 1) if total_cnt else 0.0,
                "rarity_counts": rarity_counts,
                **lvl_info,
            },
            "categories": CATEGORIES,
            "rarities": RARITIES,
            "achievements": items_out,
            "daily": {
                "date": daily["date"],
                "quests": daily_quests_out,
                "completed_count": len(daily["completed_ids"]),
                "bonus_claimed": bool(daily.get("bonus_claimed")),
                "bonus_xp": DAILY_BONUS_CHEST_XP,
            },
            "rewards": {
                "themes": themes_out,
                "badges": badges_out,
                "active_theme": active_theme,
                "active_badge": active_badge,
            },
            "stats": {
                **self._state["stats"],
                "listen_minutes": round(float(self._state["stats"].get("listen_seconds", 0.0)) / 60.0, 1),
                "heatmap_14d": heatmap,
            },
            "recent_unlocks": [
                {
                    "id": ru["id"],
                    "at": ru["at"],
                    "xp": ru["xp"],
                    "title": ACHIEVEMENTS_BY_ID[ru["id"]]["title"],
                    "rarity": ACHIEVEMENTS_BY_ID[ru["id"]]["rarity"],
                    "icon": ACHIEVEMENTS_BY_ID[ru["id"]]["icon"],
                }
                for ru in self._state["recent_unlocks"][:15]
                if ru["id"] in ACHIEVEMENTS_BY_ID
            ],
            "preferences": prefs,
        }

    def get_snapshot(self) -> dict[str, Any]:
        with self._lock:
            return self._build_snapshot_unlocked()


achievements_engine = AchievementsEngine()
