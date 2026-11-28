from __future__ import annotations

import asyncio
import time
from typing import Any

import yt_dlp

from .metadata_engine import (
    analyze_spotify,
    clean_channel_name,
    fetch_spotify_track_covers_batch,
    parse_artist_title,
    search_youtube,
    upgrade_artwork_url,
)

EXPLORE_CHARTS: list[dict[str, Any]] = [
    # ==================== SPOTIFY OFFICIAL CHARTS ====================
    {
        "id": "sp_ro_top50",
        "platform": "spotify",
        "category": "romania",
        "title": "Top 50 — România",
        "subtitle": "Cele mai ascultate 50 de piese azi în România pe Spotify",
        "badge": "🇷🇴 #1 ROMÂNIA",
        "sticker_cls": "st-emerald",
        "accent": "#10b981",
        "kind": "spotify_playlist",
        "source": "https://open.spotify.com/playlist/37i9dQZEVXbNZbJ6TZelCq",
    },
    {
        "id": "sp_global_top50",
        "platform": "spotify",
        "category": "global",
        "title": "Top 50 — Global",
        "subtitle": "Clasamentul zilnic mondial al celor mai ascultate piese",
        "badge": "🌍 TOP GLOBAL",
        "sticker_cls": "st-cyan",
        "accent": "#06b6d4",
        "kind": "spotify_playlist",
        "source": "https://open.spotify.com/playlist/37i9dQZEVXbMDoHDwVN2tF",
    },
    {
        "id": "sp_ro_weekly",
        "platform": "spotify",
        "category": "romania",
        "title": "Top Songs România",
        "subtitle": "Hiturile săptămânii în România pe Spotify Charts",
        "badge": "🔥 WEEKLY RO",
        "sticker_cls": "st-amber",
        "accent": "#f59e0b",
        "kind": "spotify_playlist",
        "source": "https://open.spotify.com/playlist/37i9dQZEVXbMeCoUmQDLUW",
    },
    {
        "id": "sp_viral_hits",
        "platform": "spotify",
        "category": "viral",
        "title": "Viral Hits & TikTok",
        "subtitle": "Piesele care explodează acum pe TikTok, Reels și Shorts",
        "badge": "⚡ VIRAL HITS",
        "sticker_cls": "st-violet",
        "accent": "#a855f7",
        "kind": "spotify_playlist",
        "source": "https://open.spotify.com/playlist/37i9dQZF1DX2L0iB23Enbq",
    },
    {
        "id": "sp_todays_hits",
        "platform": "spotify",
        "category": "global",
        "title": "Today's Top Hits",
        "subtitle": "Cele mai mari lansări pop & mainstream din lume",
        "badge": "💎 SUPER HITS",
        "sticker_cls": "st-rose",
        "accent": "#f43f5e",
        "kind": "spotify_playlist",
        "source": "https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M",
    },
    {
        "id": "sp_rapcaviar",
        "platform": "spotify",
        "category": "hiphop",
        "title": "RapCaviar • Trap & Hip-Hop",
        "subtitle": "Cele mai tari piese Hip-Hop, Trap și Urban",
        "badge": "🎤 RAPCAVIAR",
        "sticker_cls": "st-indigo",
        "accent": "#6366f1",
        "kind": "spotify_playlist",
        "source": "https://open.spotify.com/playlist/37i9dQZF1DX0XUsuxWHRQd",
    },
    {
        "id": "sp_phonk",
        "platform": "spotify",
        "category": "phonk",
        "title": "Phonk & Drift Slowed",
        "subtitle": "Brazilian Phonk, Drift & Bass intens",
        "badge": "🏎️ PHONK",
        "sticker_cls": "st-violet",
        "accent": "#ec4899",
        "kind": "spotify_playlist",
        "source": "https://open.spotify.com/playlist/37i9dQZF1DWWY64wDtewQt",
    },
    {
        "id": "sp_mint",
        "platform": "spotify",
        "category": "dance",
        "title": "Mint • Dance & Club",
        "subtitle": "House, EDM, Afro House și piese de festival",
        "badge": "🎧 CLUB / EDM",
        "sticker_cls": "st-cyan",
        "accent": "#38bdf8",
        "kind": "spotify_playlist",
        "source": "https://open.spotify.com/playlist/37i9dQZF1DX4dyzvuaRJ0n",
    },
    {
        "id": "sp_beast",
        "platform": "spotify",
        "category": "gym",
        "title": "Beast Mode • Gym",
        "subtitle": "Adrenalină maximă pentru sală și gaming",
        "badge": "💪 WORKOUT",
        "sticker_cls": "st-amber",
        "accent": "#ea580c",
        "kind": "spotify_playlist",
        "source": "https://open.spotify.com/playlist/37i9dQZF1DX76Wlfdnj7AP",
    },

    # ==================== YOUTUBE TRENDING & CHARTS ====================
    {
        "id": "yt_ro_hits",
        "platform": "youtube",
        "category": "romania",
        "title": "Trending Hits România",
        "subtitle": "Cele mai noi și populare videoclipuri muzicale din România",
        "badge": "🇷🇴 YOUTUBE RO",
        "sticker_cls": "st-rose",
        "accent": "#f43f5e",
        "kind": "yt_playlist",
        "source": "https://www.youtube.com/playlist?list=PL81r2d3IJvXJh6OEBB7ggkQayRHPCR3oD",
    },
    {
        "id": "yt_ro_radio40",
        "platform": "youtube",
        "category": "romania",
        "title": "România Radio Top 40",
        "subtitle": "Cele mai difuzate 40 de hituri pe posturile radio din România",
        "badge": "📻 RADIO TOP 40",
        "sticker_cls": "st-amber",
        "accent": "#f59e0b",
        "kind": "yt_playlist",
        "source": "https://www.youtube.com/playlist?list=PL-VcBzZNV24QDu1CUnRqlYU3guKT_eFGY",
    },
    {
        "id": "yt_global_top",
        "platform": "youtube",
        "category": "global",
        "title": "YouTube Top 100 Songs",
        "subtitle": "Clasamentul oficial YouTube Charts al melodiilor globale",
        "badge": "🌍 YT CHARTS",
        "sticker_cls": "st-rose",
        "accent": "#e11d48",
        "kind": "yt_playlist",
        "source": "https://www.youtube.com/playlist?list=PL4fGSI1pDJn6puJdseH2Rt9sMvt9E2M4i",
    },
    {
        "id": "yt_global_mv",
        "platform": "youtube",
        "category": "global",
        "title": "Top 100 Videoclipuri 4K",
        "subtitle": "Cele mai vizionate videoclipuri muzicale din lume pe YouTube",
        "badge": "🎬 TOP VIDEOS",
        "sticker_cls": "st-cyan",
        "accent": "#06b6d4",
        "kind": "yt_playlist",
        "source": "https://www.youtube.com/playlist?list=PL4fGSI1pDJn5kI81J1fYWK5eZRl1zJ5kM",
    },
    {
        "id": "yt_ro_top100",
        "platform": "youtube",
        "category": "romania",
        "title": "România Top 100 Oficial",
        "subtitle": "Colecția celor mai ascultate piese românești pe YouTube",
        "badge": "🔥 TOP 100 RO",
        "sticker_cls": "st-indigo",
        "accent": "#6366f1",
        "kind": "yt_playlist",
        "source": "https://www.youtube.com/playlist?list=PL4tPz0lSXLKG0RCxObuUrbg61GtdJsPV_",
    },
    {
        "id": "yt_ro_live_search",
        "platform": "youtube",
        "category": "romania",
        "title": "În Tendințe România Acum",
        "subtitle": "Feed live cu videoclipurile muzicale lansate recent în România",
        "badge": "⚡ LIVE TRENDING",
        "sticker_cls": "st-emerald",
        "accent": "#10b981",
        "kind": "yt_search",
        "source": "muzica noua romania 2026 videoclip oficial trending",
    },
    {
        "id": "yt_tiktok_viral",
        "platform": "youtube",
        "category": "viral",
        "title": "TikTok Viral & Slowed",
        "subtitle": "Piese virale, remixuri Slowed+Reverb și hituri de pe TikTok",
        "badge": "🌙 TIKTOK VIRAL",
        "sticker_cls": "st-violet",
        "accent": "#a855f7",
        "kind": "yt_search",
        "source": "tiktok viral songs 2026 official audio",
    },
]

_CHART_CACHE: dict[str, tuple[float, dict[str, Any]]] = {}
_CACHE_TTL_SEC = 900.0  # 15 minutes


def get_explore_catalog() -> list[dict[str, Any]]:
    return [
        {
            "id": c["id"],
            "platform": c["platform"],
            "category": c["category"],
            "title": c["title"],
            "subtitle": c["subtitle"],
            "badge": c["badge"],
            "sticker_cls": c["sticker_cls"],
            "accent": c["accent"],
            "source_url": c["source"] if c["source"].startswith("http") else "",
        }
        for c in EXPLORE_CHARTS
    ]


def _extract_yt_chart_fast_sync(playlist_url: str, max_items: int = 50) -> dict[str, Any]:
    opts: dict[str, Any] = {
        "quiet": True,
        "no_warnings": True,
        "skip_download": True,
        "extract_flat": "in_playlist",
        "playlistend": max_items,
    }
    with yt_dlp.YoutubeDL(opts) as ydl:
        info = ydl.extract_info(playlist_url, download=False)

    entries = info.get("entries") or []
    tracks: list[dict[str, Any]] = []
    rank = 0
    for ent in entries:
        if not ent:
            continue
        vid = str(ent.get("id") or "")
        raw_title = (ent.get("title") or "").strip()
        if not raw_title or raw_title in ("[Deleted video]", "[Private video]"):
            continue
        rank += 1
        up = ent.get("uploader") or ent.get("channel") or info.get("uploader") or ""
        art, clean_t = parse_artist_title(raw_title, up)
        thumbs = ent.get("thumbnails") or []
        th_url = (
            upgrade_artwork_url(thumbs[-1]["url"], "youtube")
            if thumbs
            else (f"https://i.ytimg.com/vi/{vid}/hqdefault.jpg" if vid else "")
        )
        e_url = ent.get("webpage_url") or ent.get("url") or ""
        if not str(e_url).startswith("http") and vid:
            e_url = f"https://www.youtube.com/watch?v={vid}"
        tracks.append(
            {
                "index": rank,
                "id": vid,
                "platform": "youtube",
                "source_url": e_url,
                "title": clean_t or raw_title,
                "artist": art or clean_channel_name(up) or "YouTube",
                "album": info.get("title") or "",
                "duration": int(ent.get("duration") or 0),
                "view_count": int(ent.get("view_count") or 0),
                "explicit": False,
                "preview_url": "",
                "thumbnail": th_url,
                "cover_enriched": True,
            }
        )

    hero_cover = tracks[0]["thumbnail"] if tracks else ""
    return {
        "title": info.get("title") or "YouTube Chart",
        "cover": hero_cover,
        "tracks": tracks,
    }


async def fetch_explore_chart(chart_id: str, force_refresh: bool = False) -> dict[str, Any]:
    spec = next((c for c in EXPLORE_CHARTS if c["id"] == chart_id), None)
    if not spec:
        spec = EXPLORE_CHARTS[0]
        chart_id = spec["id"]

    now = time.time()
    if not force_refresh and chart_id in _CHART_CACHE:
        ts, cached_payload = _CHART_CACHE[chart_id]
        if now - ts < _CACHE_TTL_SEC:
            return cached_payload

    kind = spec["kind"]
    tracks: list[dict[str, Any]] = []
    hero_cover = ""

    if kind == "spotify_playlist":
        sp_data = await analyze_spotify(spec["source"])
        raw_tracks = sp_data.get("tracks") or []
        # Enrich up to first 28 covers immediately for a crisp visual podium + top list
        need_ids = [
            tr["id"]
            for tr in raw_tracks[:28]
            if not tr.get("cover_enriched") and len(tr.get("id") or "") == 22
        ]
        if need_ids:
            cov_map = await fetch_spotify_track_covers_batch(need_ids, concurrency=14)
            for tr in raw_tracks:
                if tr.get("id") in cov_map:
                    tr["thumbnail"] = cov_map[tr["id"]]
                    tr["cover_enriched"] = True

        for idx, tr in enumerate(raw_tracks, start=1):
            tracks.append(
                {
                    "index": idx,
                    "id": tr.get("id") or f"sp-{idx}",
                    "platform": "spotify",
                    "source_url": tr.get("source_url") or spec["source"],
                    "title": tr.get("title") or f"Track {idx}",
                    "artist": tr.get("artist") or "Spotify",
                    "album": tr.get("album") or spec["title"],
                    "duration": int(tr.get("duration") or 0),
                    "explicit": bool(tr.get("explicit")),
                    "preview_url": tr.get("preview_url") or "",
                    "thumbnail": tr.get("thumbnail") or sp_data.get("thumbnail") or "",
                    "cover_enriched": bool(tr.get("cover_enriched")),
                }
            )
        hero_cover = (
            (tracks[0]["thumbnail"] if tracks else "")
            or sp_data.get("thumbnail")
            or ""
        )

    elif kind == "yt_playlist":
        yt_data = await asyncio.to_thread(_extract_yt_chart_fast_sync, spec["source"], 50)
        tracks = yt_data["tracks"]
        hero_cover = yt_data["cover"]

    elif kind == "yt_search":
        results = await search_youtube(spec["source"], limit=28)
        for idx, it in enumerate(results, start=1):
            art, clean_t = parse_artist_title(it.get("title") or "", it.get("channel") or "")
            tracks.append(
                {
                    "index": idx,
                    "id": it.get("id") or f"yts-{idx}",
                    "platform": "youtube",
                    "source_url": it.get("url") or "",
                    "title": clean_t or it.get("title") or f"Video {idx}",
                    "artist": art or clean_channel_name(it.get("channel") or "") or "YouTube",
                    "album": spec["title"],
                    "duration": int(it.get("duration") or 0),
                    "view_count": int(it.get("view_count") or 0),
                    "explicit": False,
                    "preview_url": "",
                    "thumbnail": it.get("thumbnail") or "",
                    "cover_enriched": True,
                }
            )
        hero_cover = tracks[0]["thumbnail"] if tracks else ""

    payload: dict[str, Any] = {
        "id": spec["id"],
        "platform": spec["platform"],
        "category": spec["category"],
        "title": spec["title"],
        "subtitle": spec["subtitle"],
        "badge": spec["badge"],
        "sticker_cls": spec["sticker_cls"],
        "accent": spec["accent"],
        "source_url": spec["source"] if spec["source"].startswith("http") else "",
        "cover": hero_cover,
        "updated_at": int(now),
        "count": len(tracks),
        "tracks": tracks,
    }
    if tracks:
        _CHART_CACHE[chart_id] = (now, payload)
    return payload
