from __future__ import annotations

import asyncio
import base64
import io
import json
import re
from difflib import SequenceMatcher
from pathlib import Path
from typing import Any, Optional
from urllib.parse import parse_qs, urlparse

import httpx
import yt_dlp
from bs4 import BeautifulSoup
from mutagen.flac import FLAC, Picture
from mutagen.id3 import (
    APIC,
    COMM,
    ID3,
    ID3NoHeaderError,
    SYLT,
    TALB,
    TBPM,
    TCON,
    TDRC,
    TIT2,
    TPE1,
    TPE2,
    TPOS,
    TRCK,
    TSRC,
    TYER,
    USLT,
    WOAF,
)
from mutagen.mp4 import MP4, MP4Cover
from mutagen.oggopus import OggOpus
from mutagen.oggvorbis import OggVorbis
from mutagen.wave import WAVE
from PIL import Image

from .paths import RUNTIME_DIR

HEADERS = {
    "User-Agent": (
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
        "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
    ),
    "Accept-Language": "en-US,en;q=0.9,ro;q=0.8",
}

NOISE_PATTERNS = [
    r"\(\s*official\s*(music\s*)?video\s*\)",
    r"\[\s*official\s*(music\s*)?video\s*\]",
    r"\(\s*official\s*audio\s*\)",
    r"\[\s*official\s*audio\s*\]",
    r"\(\s*official\s*lyric(s)?\s*video\s*\)",
    r"\[\s*official\s*lyric(s)?\s*video\s*\]",
    r"\(\s*lyric(s)?(\s*video)?\s*\)",
    r"\[\s*lyric(s)?(\s*video)?\s*\]",
    r"\(\s*visualizer\s*\)",
    r"\[\s*visualizer\s*\]",
    r"\(\s*videoclip\s*oficial\s*\)",
    r"\[\s*videoclip\s*oficial\s*\]",
    r"\(\s*audio\s*oficial\s*\)",
    r"\[\s*4k(\s*remaster(ed)?)?\s*\]",
    r"\(\s*4k(\s*remaster(ed)?)?\s*\)",
    r"\[\s*hd\s*\]",
    r"\(\s*hd\s*\)",
    r"\(\s*hq\s*\)",
    r"\(\s*explicit\s*\)",
    r"\[\s*explicit\s*\]",
]


def detect_platform(raw: str) -> str:
    s = (raw or "").strip()
    if not s:
        return "unknown"
    low = s.lower()
    if low.startswith("spotify:") or "spotify.com/" in low or "spotify.link/" in low:
        return "spotify"
    if any(d in low for d in ("youtube.com/", "youtu.be/", "music.youtube.com/")):
        return "youtube"
    if "soundcloud.com/" in low:
        return "soundcloud"
    if "tiktok.com/" in low:
        return "tiktok"
    if "instagram.com/" in low or "instagr.am/" in low:
        return "instagram"
    if "music.apple.com/" in low:
        return "apple_music"
    if "deezer.com/" in low or "deezer.page.link/" in low:
        return "deezer"
    if "bandcamp.com/" in low:
        return "bandcamp"
    if "x.com/" in low or "twitter.com/" in low:
        return "twitter"
    if "twitch.tv/" in low:
        return "twitch"
    if "facebook.com/" in low or "fb.watch/" in low:
        return "facebook"
    if re.match(r"^https?://", low):
        return "url"
    return "search"


def clean_channel_name(channel: str) -> str:
    if not channel:
        return ""
    c = re.sub(r"\s*-\s*Topic$", "", channel, flags=re.IGNORECASE)
    c = re.sub(r"VEVO$", "", c, flags=re.IGNORECASE)
    c = re.sub(r"\s*Official$", "", c, flags=re.IGNORECASE)
    return c.strip() or channel.strip()


def parse_artist_title(raw_title: str, uploader: str = "") -> tuple[str, str]:
    cleaned = raw_title or ""
    for pat in NOISE_PATTERNS:
        cleaned = re.sub(pat, "", cleaned, flags=re.IGNORECASE)
    cleaned = re.sub(r"\s{2,}", " ", cleaned).strip()

    for sep in (" - ", " – ", " — ", " | "):
        if sep in cleaned:
            parts = cleaned.split(sep, 1)
            artist = parts[0].strip().strip('"“”')
            title = parts[1].strip().strip('"“”')
            if artist and title:
                return artist, title

    return clean_channel_name(uploader), cleaned.strip('"“”')


def _sim(a: str, b: str) -> float:
    a_norm = re.sub(r"[^a-z0-9\s]", "", (a or "").lower()).strip()
    b_norm = re.sub(r"[^a-z0-9\s]", "", (b or "").lower()).strip()
    if not a_norm or not b_norm:
        return 0.0
    if a_norm in b_norm or b_norm in a_norm:
        return 0.92
    return SequenceMatcher(None, a_norm, b_norm).ratio()


def upgrade_spotify_image(url: str) -> str:
    if not url:
        return ""
    return url.replace("ab67616d00001e02", "ab67616d0000b273").replace(
        "ab67616d00004851", "ab67616d0000b273"
    )


def upgrade_artwork_url(url: str, platform: str = "") -> str:
    if not url:
        return ""
    if "sndcdn.com" in url:
        return re.sub(r"-(large|t300x300|badge|small)\.", "-t500x500.", url)
    if "mzstatic.com" in url:
        return re.sub(r"/\d+x\d+bb\.", "/1000x1000bb.", url)
    return upgrade_spotify_image(url)


async def enrich_from_deezer(
    client: httpx.AsyncClient,
    artist: str,
    title: str,
    strict: bool = True,
) -> dict[str, Any]:
    if not title:
        return {}
    clean_artist = re.split(r",|&|feat\.?|ft\.?| x ", artist or "", maxsplit=1, flags=re.IGNORECASE)[0].strip()
    clean_title = re.sub(r"\s*\((feat|ft|with)[^)]*\)", "", title, flags=re.IGNORECASE).strip()

    queries = []
    if clean_artist:
        queries.append(f'artist:"{clean_artist}" track:"{clean_title}"')
        queries.append(f"{clean_artist} {clean_title}")
    else:
        queries.append(clean_title)

    for q in queries:
        try:
            resp = await client.get(
                "https://api.deezer.com/search",
                params={"q": q, "limit": 5},
                timeout=6.0,
            )
            data = resp.json().get("data") or []
            for item in data:
                dz_artist = item.get("artist", {}).get("name", "")
                dz_title = item.get("title", "")
                dz_short = item.get("title_short", dz_title)
                title_score = max(_sim(clean_title, dz_title), _sim(clean_title, dz_short))
                artist_score = _sim(clean_artist, dz_artist) if clean_artist else 0.85

                threshold = 0.72 if strict else 0.58
                if title_score >= threshold and artist_score >= (0.65 if strict else 0.5):
                    tid = item.get("id")
                    full = {}
                    genres: list[str] = []
                    if tid:
                        tr_resp = await client.get(f"https://api.deezer.com/track/{tid}", timeout=5.0)
                        if tr_resp.status_code == 200:
                            full = tr_resp.json()
                        alb_id = item.get("album", {}).get("id")
                        if alb_id:
                            al_resp = await client.get(f"https://api.deezer.com/album/{alb_id}", timeout=5.0)
                            if al_resp.status_code == 200:
                                al_json = al_resp.json()
                                genres = [
                                    g.get("name")
                                    for g in al_json.get("genres", {}).get("data", [])
                                    if g.get("name")
                                ]

                    contributors = [
                        c.get("name") for c in full.get("contributors", []) if c.get("name")
                    ]
                    cover_xl = (
                        item.get("album", {}).get("cover_xl")
                        or item.get("album", {}).get("cover_big")
                        or ""
                    )
                    release_date = full.get("release_date") or ""
                    return {
                        "matched": True,
                        "title": dz_title or title,
                        "artist": ", ".join(contributors) if contributors else dz_artist,
                        "album_artist": dz_artist,
                        "album": item.get("album", {}).get("title") or "",
                        "cover_xl": cover_xl,
                        "isrc": full.get("isrc") or item.get("isrc") or "",
                        "track_number": str(full.get("track_position") or ""),
                        "disc_number": str(full.get("disk_number") or ""),
                        "bpm": str(round(full["bpm"])) if full.get("bpm") else "",
                        "release_date": release_date,
                        "year": release_date[:4] if release_date else "",
                        "genre": ", ".join(genres[:2]) if genres else "",
                        "duration": item.get("duration") or 0,
                        "preview_url": item.get("preview") or "",
                    }
        except Exception:
            continue
    return {}


_LYRICS_CACHE: dict[str, dict[str, str]] = {}
_LRC_TS_RE = re.compile(r"\[(\d{1,2}):(\d{2})(?:[.:](\d{1,3}))?\]")
_LRC_CREDIT_RE = re.compile(
    r"^\s*(?:作词|作曲|编曲|制作人|混音|母带|录音|和声|吉他|贝斯|鼓|弦乐|监制|出品|词|曲|Lyricist|Composer|Arranger|Producer|Mixed by|Mastered by)\s*[:：]",
    re.IGNORECASE,
)
_NOISE_BRACKETS_RE = re.compile(
    r"\s*[\(\[\{][^)\]\}]*?(?:feat\.?|ft\.?|with\s|from\s|official|video|audio|visualizer|lyric|remaster|hd|4k|hq|live\sat|version|edit)[^)\]\}]*?[\)\]\}]",
    re.IGNORECASE,
)
_VARIANT_WORDS = ("remix", "slowed", "sped up", "nightcore", "instrumental", "karaoke", "live", "8d", "cover", "acoustic")


def _has_synced_timestamps(lrc_text: str) -> bool:
    if not lrc_text:
        return False
    return len(_LRC_TS_RE.findall(lrc_text)) >= 3


def _normalize_and_clean_lrc(lrc_text: str) -> str:
    if not lrc_text:
        return ""
    cleaned_lines: list[str] = []
    for raw_ln in lrc_text.splitlines():
        ln = raw_ln.strip()
        if not ln:
            continue
        # Skip metadata tags like [ti:...], [ar:...], [al:...], [by:...], [offset:...]
        if re.match(r"^\[(?:ti|ar|al|by|offset|re|ve|length):", ln, re.IGNORECASE):
            continue
        matches = list(_LRC_TS_RE.finditer(ln))
        if not matches:
            continue
        lyric_body = _LRC_TS_RE.sub("", ln).strip()
        if not lyric_body or _LRC_CREDIT_RE.search(lyric_body):
            continue
        # Normalize [mm:ss:xx] -> [mm:ss.xx] for universal compatibility
        norm_tags = []
        for m in matches:
            mm = int(m.group(1))
            ss = int(m.group(2))
            frac = m.group(3)
            if frac:
                ms2 = frac[:2].ljust(2, "0")
                norm_tags.append(f"[{mm:02d}:{ss:02d}.{ms2}]")
            else:
                norm_tags.append(f"[{mm:02d}:{ss:02d}.00]")
        cleaned_lines.append("".join(norm_tags) + lyric_body)
    return "\n".join(cleaned_lines)


def _lrc_to_plain(lrc_text: str) -> str:
    lines: list[str] = []
    for raw_ln in (lrc_text or "").splitlines():
        txt = _LRC_TS_RE.sub("", raw_ln).strip()
        if txt and not _LRC_CREDIT_RE.search(txt) and not txt.startswith("["):
            lines.append(txt)
    return "\n".join(lines)


def _norm_tokens(s: str) -> str:
    s = (s or "").lower()
    s = re.sub(r"[^\w\s]", " ", s, flags=re.UNICODE)
    return re.sub(r"\s+", " ", s).strip()


def _clean_artist_and_title(artist: str, title: str) -> tuple[str, str, str]:
    raw_title = (title or "").strip()
    raw_artist = (artist or "").strip()
    raw_artist = re.sub(r"\s*-\s*Topic$", "", raw_artist, flags=re.IGNORECASE).strip()

    # If title looks like "Artist - Track" and artist is missing or a YouTube channel
    if " - " in raw_title and (not raw_artist or "vevo" in raw_artist.lower()):
        left, right = raw_title.split(" - ", 1)
        if not raw_artist or "vevo" in raw_artist.lower():
            raw_artist = left.strip()
        raw_title = right.strip()

    primary_artist = re.split(r",|&|;|/|\bfeat\.?\b|\bft\.?\b|\bx\b", raw_artist, maxsplit=1, flags=re.IGNORECASE)[0].strip()

    clean_title = _NOISE_BRACKETS_RE.sub("", raw_title).strip()
    clean_title = re.sub(r"\s+(?:feat\.?|ft\.?)\s+.*$", "", clean_title, flags=re.IGNORECASE).strip()
    clean_title = re.sub(r"\s+-\s+(?:Remastered|From\s|Single|Radio\sEdit).*$", "", clean_title, flags=re.IGNORECASE).strip()
    if not clean_title:
        clean_title = raw_title
    return primary_artist, clean_title, raw_title


def _score_lyrics_match(
    cand_title: str,
    cand_artist: str,
    cand_dur: float,
    has_synced: bool,
    target_clean_title: str,
    target_raw_title: str,
    target_artist: str,
    target_dur: Optional[int],
) -> float:
    score = 1000.0 if has_synced else 0.0
    nt_cand = _norm_tokens(cand_title)
    nt_target = _norm_tokens(target_clean_title)
    nt_raw = _norm_tokens(target_raw_title)

    if nt_cand == nt_target or nt_cand == nt_raw:
        score += 340.0
    elif nt_target and (nt_target in nt_cand or nt_cand in nt_target):
        score += 200.0
    else:
        t_words = set(nt_target.split())
        c_words = set(nt_cand.split())
        if t_words:
            overlap = len(t_words & c_words) / len(t_words)
            score += overlap * 180.0 - (1.0 - overlap) * 220.0

    # Penalize unwanted variants (remix, slowed, live, karaoke) if original song isn't that variant
    raw_low = f"{target_raw_title} {target_artist}".lower()
    cand_low = f"{cand_title} {cand_artist}".lower()
    for vw in _VARIANT_WORDS:
        if vw in cand_low and vw not in raw_low:
            score -= 380.0

    na_target = _norm_tokens(target_artist)
    na_cand = _norm_tokens(cand_artist)
    if na_target and na_cand:
        if na_target in na_cand or na_cand in na_target:
            score += 260.0
        else:
            a_words = set(na_target.split())
            ca_words = set(na_cand.split())
            if a_words & ca_words:
                score += 130.0
            else:
                score -= 140.0

    if target_dur and target_dur > 15 and cand_dur and cand_dur > 15:
        diff = abs(float(cand_dur) - float(target_dur))
        if diff <= 2.5:
            score += 260.0
        elif diff <= 5.5:
            score += 180.0
        elif diff <= 11.0:
            score += 65.0
        elif diff > 20.0:
            score -= min(450.0, diff * 10.0)

    return score


async def _search_lrclib_candidates(
    client: httpx.AsyncClient,
    primary_artist: str,
    clean_title: str,
    raw_title: str,
    album: str,
    duration: Optional[int],
) -> tuple[str, str]:
    all_items: list[dict[str, Any]] = []

    # 1. Exact /api/get when artist + duration exist
    if primary_artist and clean_title and duration and duration > 15:
        try:
            g_params: dict[str, Any] = {
                "artist_name": primary_artist,
                "track_name": clean_title,
                "duration": int(duration),
            }
            if album:
                g_params["album_name"] = album
            gr = await client.get("https://lrclib.net/api/get", params=g_params, timeout=4.2)
            if gr.status_code == 200:
                gd = gr.json()
                if isinstance(gd, dict) and (gd.get("syncedLyrics") or gd.get("plainLyrics")):
                    all_items.append(gd)
        except Exception:
            pass

    # 2. Structured /api/search with cleaned title
    queries: list[dict[str, Any]] = []
    if primary_artist:
        queries.append({"track_name": clean_title, "artist_name": primary_artist})
    queries.append({"q": f"{primary_artist} {clean_title}".strip()})
    if clean_title.lower() != raw_title.lower() and primary_artist:
        queries.append({"track_name": raw_title, "artist_name": primary_artist})

    for qp in queries:
        # Stop early if we already found a high-confidence synced match!
        if any(_has_synced_timestamps(it.get("syncedLyrics") or "") for it in all_items):
            break
        try:
            resp = await client.get("https://lrclib.net/api/search", params=qp, timeout=4.8)
            if resp.status_code == 200:
                arr = resp.json()
                if isinstance(arr, list):
                    all_items.extend(arr)
        except Exception:
            continue

    if not all_items:
        return "", ""

    best_synced = ""
    best_synced_score = -9999.0
    best_plain = ""
    best_plain_score = -9999.0

    for it in all_items:
        raw_sync = it.get("syncedLyrics") or ""
        norm_sync = _normalize_and_clean_lrc(raw_sync) if _has_synced_timestamps(raw_sync) else ""
        has_sync = _has_synced_timestamps(norm_sync)
        sc = _score_lyrics_match(
            cand_title=str(it.get("trackName") or it.get("name") or ""),
            cand_artist=str(it.get("artistName") or ""),
            cand_dur=float(it.get("duration") or 0),
            has_synced=has_sync,
            target_clean_title=clean_title,
            target_raw_title=raw_title,
            target_artist=primary_artist,
            target_dur=duration,
        )
        if has_sync and sc > best_synced_score:
            best_synced_score = sc
            best_synced = norm_sync
        plain_txt = (it.get("plainLyrics") or "").strip() or (_lrc_to_plain(norm_sync) if norm_sync else "")
        if plain_txt and sc > best_plain_score:
            best_plain_score = sc
            best_plain = plain_txt

    if best_synced and best_synced_score >= 1120.0:
        return best_synced, best_plain or _lrc_to_plain(best_synced)
    return "", best_plain if best_plain_score >= 120.0 else ""


async def _search_netease_synced_lrc(
    client: httpx.AsyncClient,
    primary_artist: str,
    clean_title: str,
    raw_title: str,
    duration: Optional[int],
) -> tuple[str, str]:
    kw = f"{primary_artist} {clean_title}".strip()
    if not kw:
        return "", ""
    ne_headers = {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
        "Referer": "https://music.163.com/",
    }
    try:
        r = await client.post(
            "https://music.163.com/api/cloudsearch/pc",
            data={"s": kw, "type": 1, "limit": 8, "offset": 0},
            headers=ne_headers,
            timeout=5.2,
        )
        if r.status_code != 200:
            return "", ""
        songs = ((r.json().get("result") or {}).get("songs")) or []
        if not isinstance(songs, list) or not songs:
            return "", ""

        scored_songs: list[tuple[float, dict[str, Any]]] = []
        for sg in songs:
            sg_title = str(sg.get("name") or "")
            ar_list = sg.get("ar") or sg.get("artists") or []
            sg_artist = ", ".join(str(a.get("name") or "") for a in ar_list if isinstance(a, dict))
            sg_dur = float(sg.get("dt") or sg.get("duration") or 0) / 1000.0
            sc = _score_lyrics_match(
                cand_title=sg_title,
                cand_artist=sg_artist,
                cand_dur=sg_dur,
                has_synced=True,
                target_clean_title=clean_title,
                target_raw_title=raw_title,
                target_artist=primary_artist,
                target_dur=duration,
            )
            if sc >= 1120.0 and sg.get("id"):
                scored_songs.append((sc, sg))

        scored_songs.sort(key=lambda x: x[0], reverse=True)
        best_plain_fallback = ""

        for _, sg in scored_songs[:3]:
            sid = sg["id"]
            lr = await client.get(
                f"https://music.163.com/api/song/lyric?os=pc&id={sid}&lv=-1&kv=-1",
                headers=ne_headers,
                timeout=4.5,
            )
            if lr.status_code != 200:
                continue
            raw_lrc = ((lr.json().get("lrc") or {}).get("lyric")) or ""
            if not raw_lrc:
                continue
            norm_sync = _normalize_and_clean_lrc(raw_lrc)
            if _has_synced_timestamps(norm_sync):
                return norm_sync, _lrc_to_plain(norm_sync)
            if not best_plain_fallback:
                best_plain_fallback = _lrc_to_plain(raw_lrc)

        return "", best_plain_fallback
    except Exception:
        return "", ""


async def fetch_lyrics(
    client: httpx.AsyncClient,
    artist: str,
    title: str,
    album: str = "",
    duration: Optional[int] = None,
) -> dict[str, str]:
    if not title:
        return {"plain": "", "synced": "", "source": ""}

    primary_artist, clean_title, raw_title = _clean_artist_and_title(artist, title)
    dur_bucket = int(round((duration or 0) / 3.0) * 3) if duration else 0
    cache_key = f"{_norm_tokens(primary_artist)}|{_norm_tokens(clean_title)}|{dur_bucket}"
    cached = _LYRICS_CACHE.get(cache_key)
    if cached and (cached.get("synced") or cached.get("plain")):
        return cached

    # Stage 1: LRCLIB (Exact + Cleaned + Fuzzy, strictly preferring real synced .lrc!)
    lrc_synced, lrc_plain = await _search_lrclib_candidates(
        client, primary_artist, clean_title, raw_title, album, duration
    )
    if lrc_synced:
        out = {"plain": lrc_plain or _lrc_to_plain(lrc_synced), "synced": lrc_synced, "source": "LRCLIB"}
        if len(_LYRICS_CACHE) > 400:
            _LYRICS_CACHE.clear()
        _LYRICS_CACHE[cache_key] = out
        return out

    # Stage 2: NetEase Cloud Music LRC API (Real millisecond-synced Karaoke database)
    ne_synced, ne_plain = await _search_netease_synced_lrc(
        client, primary_artist, clean_title, raw_title, duration
    )
    if ne_synced:
        out = {"plain": lrc_plain or ne_plain or _lrc_to_plain(ne_synced), "synced": ne_synced, "source": "NetEase LRC"}
        if len(_LYRICS_CACHE) > 400:
            _LYRICS_CACHE.clear()
        _LYRICS_CACHE[cache_key] = out
        return out

    final_plain = lrc_plain or ne_plain or ""
    out = {"plain": final_plain, "synced": "", "source": "Text" if final_plain else ""}
    if final_plain:
        _LYRICS_CACHE[cache_key] = out
    return out


_SPOTIFY_COVER_CACHE: dict[str, str] = {}


async def fetch_spotify_track_covers_batch(
    track_ids: list[str],
    concurrency: int = 12,
) -> dict[str, str]:
    """Fetch individual HD album covers for Spotify track IDs via official oEmbed."""
    out: dict[str, str] = {}
    missing: list[str] = []
    for tid in track_ids:
        t = (tid or "").strip()
        if not t or len(t) != 22:
            continue
        if t in _SPOTIFY_COVER_CACHE:
            out[t] = _SPOTIFY_COVER_CACHE[t]
        elif t not in missing:
            missing.append(t)

    if not missing:
        return out

    sem = asyncio.Semaphore(max(1, concurrency))
    async with httpx.AsyncClient(headers=HEADERS, follow_redirects=True, timeout=6.5) as client:
        async def _one(tid: str) -> None:
            async with sem:
                try:
                    r = await client.get(
                        "https://open.spotify.com/oembed",
                        params={"url": f"https://open.spotify.com/track/{tid}"},
                    )
                    if r.status_code == 200:
                        raw = (r.json() or {}).get("thumbnail_url") or ""
                        if raw:
                            hd = upgrade_spotify_image(raw)
                            _SPOTIFY_COVER_CACHE[tid] = hd
                            out[tid] = hd
                except Exception:
                    pass

        await asyncio.gather(*[_one(tid) for tid in missing])
    return out


def parse_spotify_url(raw: str) -> tuple[str, str]:
    s = raw.strip()
    if s.startswith("spotify:"):
        parts = s.split(":")
        if len(parts) >= 3:
            return parts[1], parts[2]
    parsed = urlparse(s)
    segments = [seg for seg in parsed.path.split("/") if seg and not seg.startswith("intl-")]
    if len(segments) >= 2 and segments[0] in ("track", "album", "playlist", "artist"):
        return segments[0], segments[1]
    raise ValueError("Link-ul Spotify nu este recunoscut (folosește track, album, artist sau playlist).")


async def analyze_spotify(url: str) -> dict[str, Any]:
    async with httpx.AsyncClient(headers=HEADERS, follow_redirects=True) as client:
        if "spotify.link" in url:
            r_redir = await client.get(url, timeout=8.0)
            url = str(r_redir.url)

        kind, sp_id = parse_spotify_url(url)
        embed_url = f"https://open.spotify.com/embed/{kind}/{sp_id}"
        resp = await client.get(embed_url, timeout=10.0)
        if resp.status_code != 200:
            raise RuntimeError(f"Spotify a răspuns cu status {resp.status_code}.")

        soup = BeautifulSoup(resp.text, "html.parser")
        nd = soup.find("script", id="__NEXT_DATA__")
        if not nd or not nd.string:
            raise RuntimeError("Nu s-au putut extrage metadatele din pagina Spotify.")

        data = json.loads(nd.string)
        entity = (
            data.get("props", {})
            .get("pageProps", {})
            .get("state", {})
            .get("data", {})
            .get("entity", {})
        )
        if not entity:
            raise RuntimeError("Entitatea Spotify este goală sau privată.")

        images = entity.get("visualIdentity", {}).get("image") or []
        best_img = ""
        if images:
            best_img = max(images, key=lambda im: im.get("maxWidth") or 0).get("url", "")
            best_img = upgrade_spotify_image(best_img)

        if not best_img:
            try:
                oe = await client.get(
                    "https://open.spotify.com/oembed",
                    params={"url": f"https://open.spotify.com/{kind}/{sp_id}"},
                    timeout=5.0,
                )
                if oe.status_code == 200:
                    best_img = upgrade_spotify_image(oe.json().get("thumbnail_url", ""))
            except Exception:
                pass

        if kind == "track":
            title = entity.get("title") or entity.get("name") or "Unknown Track"
            artists_list = [a.get("name") for a in entity.get("artists", []) if a.get("name")]
            artist_str = ", ".join(artists_list) or entity.get("subtitle") or ""
            duration_s = round((entity.get("duration") or 0) / 1000)
            rel_iso = (entity.get("releaseDate") or {}).get("isoString") or ""
            rel_date = rel_iso[:10] if rel_iso else ""
            year = rel_date[:4] if rel_date else ""
            preview_url = (entity.get("audioPreview") or {}).get("url") or ""

            dz = await enrich_from_deezer(client, artist_str, title, strict=False)
            lyrics = await fetch_lyrics(
                client,
                artist_str,
                title,
                album=dz.get("album", ""),
                duration=duration_s,
            )

            cover_hd = dz.get("cover_xl") or best_img
            if not preview_url:
                preview_url = dz.get("preview_url") or ""

            return {
                "platform": "spotify",
                "content_type": "track",
                "id": sp_id,
                "source_url": f"https://open.spotify.com/track/{sp_id}",
                "title": title,
                "artist": artist_str,
                "album_artist": dz.get("album_artist") or (artists_list[0] if artists_list else artist_str),
                "album": dz.get("album") or title,
                "year": year or dz.get("year") or "",
                "release_date": rel_date or dz.get("release_date") or "",
                "genre": dz.get("genre") or "Pop / Music",
                "track_number": dz.get("track_number") or "1",
                "disc_number": dz.get("disc_number") or "1",
                "bpm": dz.get("bpm") or "",
                "isrc": dz.get("isrc") or "",
                "explicit": bool(entity.get("isExplicit")),
                "duration": duration_s,
                "thumbnail": cover_hd,
                "cover_square": cover_hd,
                "cover_wide": best_img or cover_hd,
                "preview_url": preview_url,
                "lyrics_plain": lyrics.get("plain", ""),
                "lyrics_synced": lyrics.get("synced", ""),
                "video_qualities": [],
                "subtitles": [],
                "audio_only": True,
                "tracks": [],
            }

        collection_title = entity.get("title") or entity.get("name") or "Spotify Collection"
        collection_sub = (entity.get("subtitle") or "").replace("\xa0", " ")
        rel_iso = (entity.get("releaseDate") or {}).get("isoString") or ""
        rel_date = rel_iso[:10] if rel_iso else ""
        year = rel_date[:4] if rel_date else ""

        raw_tracks = entity.get("trackList") or []
        tracks = []
        for idx, t in enumerate(raw_tracks, start=1):
            t_uri = t.get("uri") or ""
            t_id = t_uri.split(":")[-1] if ":" in t_uri else f"item-{idx}"
            t_title = t.get("title") or f"Track {idx}"
            t_artist = (t.get("subtitle") or collection_sub or "").replace("\xa0", " ").strip()
            t_dur = round((t.get("duration") or 0) / 1000)
            t_prev = (t.get("audioPreview") or {}).get("url") or ""
            tracks.append(
                {
                    "index": idx,
                    "id": t_id,
                    "source_url": f"https://open.spotify.com/track/{t_id}" if len(t_id) == 22 else url,
                    "title": t_title,
                    "artist": t_artist,
                    "album": collection_title if kind == "album" else "",
                    "year": year,
                    "track_number": str(idx),
                    "duration": t_dur,
                    "explicit": bool(t.get("isExplicit")),
                    "preview_url": t_prev,
                    "thumbnail": best_img,
                    "cover_enriched": kind == "album",
                }
            )

        # For Spotify playlists/artists, immediately fetch real individual album covers
        # for the first 18 visible tracks so every song displays its own cover right away!
        if kind != "album" and tracks:
            initial_ids = [tr["id"] for tr in tracks[:18] if len(tr.get("id") or "") == 22]
            if initial_ids:
                covers_map = await fetch_spotify_track_covers_batch(initial_ids, concurrency=12)
                for tr in tracks:
                    cid = tr.get("id") or ""
                    if cid in covers_map:
                        tr["thumbnail"] = covers_map[cid]
                        tr["cover_enriched"] = True

        return {
            "platform": "spotify",
            "content_type": kind,
            "id": sp_id,
            "source_url": f"https://open.spotify.com/{kind}/{sp_id}",
            "title": collection_title,
            "artist": collection_sub or "Spotify",
            "album_artist": collection_sub or "",
            "album": collection_title if kind == "album" else "",
            "year": year,
            "release_date": rel_date,
            "genre": "",
            "track_number": "",
            "disc_number": "1",
            "bpm": "",
            "isrc": "",
            "explicit": False,
            "duration": sum(t["duration"] for t in tracks),
            "thumbnail": best_img,
            "cover_square": best_img,
            "cover_wide": best_img,
            "preview_url": tracks[0]["preview_url"] if tracks else "",
            "lyrics_plain": "",
            "lyrics_synced": "",
            "video_qualities": [],
            "subtitles": [],
            "audio_only": True,
            "spotify_embed_capped": bool(kind == "playlist" and len(tracks) >= 100),
            "tracks": tracks,
        }


async def analyze_deezer(url: str) -> dict[str, Any]:
    async with httpx.AsyncClient(headers=HEADERS, follow_redirects=True) as client:
        if "page.link" in url or "link.deezer.com" in url:
            r_redir = await client.get(url, timeout=8.0)
            url = str(r_redir.url)

        parsed = urlparse(url)
        segs = [s for s in parsed.path.split("/") if s and len(s) > 2 or s.isdigit()]
        # Find track / album / playlist + numeric ID
        m = re.search(r"/(track|album|playlist)/(\d+)", parsed.path)
        if not m:
            raise ValueError("Link-ul Deezer nu conține un ID valid de track, album sau playlist.")
        kind, dz_id = m.group(1), m.group(2)

        api_r = await client.get(f"https://api.deezer.com/{kind}/{dz_id}", timeout=8.0)
        if api_r.status_code != 200:
            raise RuntimeError("API-ul Deezer nu a putut fi accesat.")
        info = api_r.json()
        if info.get("error"):
            raise RuntimeError(f"Deezer: {info['error'].get('message', 'Conținut indisponibil')}")

        if kind == "track":
            title = info.get("title") or "Deezer Track"
            contributors = [c.get("name") for c in info.get("contributors", []) if c.get("name")]
            artist = ", ".join(contributors) or (info.get("artist") or {}).get("name") or ""
            alb_obj = info.get("album") or {}
            album = alb_obj.get("title") or ""
            cover_hd = alb_obj.get("cover_xl") or alb_obj.get("cover_big") or ""
            rel_date = info.get("release_date") or ""
            duration_s = int(info.get("duration") or 0)
            lyrics = await fetch_lyrics(client, artist, title, album=album, duration=duration_s)

            return {
                "platform": "deezer",
                "content_type": "track",
                "id": dz_id,
                "source_url": f"https://www.deezer.com/track/{dz_id}",
                "title": title,
                "artist": artist,
                "album_artist": (info.get("artist") or {}).get("name") or artist,
                "album": album,
                "year": rel_date[:4] if rel_date else "",
                "release_date": rel_date,
                "genre": "Music",
                "track_number": str(info.get("track_position") or "1"),
                "disc_number": str(info.get("disk_number") or "1"),
                "bpm": str(round(info["bpm"])) if info.get("bpm") else "",
                "isrc": info.get("isrc") or "",
                "explicit": bool(info.get("explicit_lyrics")),
                "duration": duration_s,
                "thumbnail": cover_hd,
                "cover_square": cover_hd,
                "cover_wide": cover_hd,
                "preview_url": info.get("preview") or "",
                "lyrics_plain": lyrics.get("plain", ""),
                "lyrics_synced": lyrics.get("synced", ""),
                "video_qualities": [],
                "subtitles": [],
                "audio_only": True,
                "tracks": [],
            }

        # Album or Playlist
        col_title = info.get("title") or "Deezer Collection"
        col_artist = (info.get("artist") or info.get("creator") or {}).get("name") or "Deezer"
        cover_hd = info.get("cover_xl") or info.get("picture_xl") or info.get("cover_big") or ""
        rel_date = info.get("release_date") or ""
        year = rel_date[:4] if rel_date else ""
        raw_tracks = (info.get("tracks") or {}).get("data") or []
        tracks = []
        for idx, t in enumerate(raw_tracks, start=1):
            tid = str(t.get("id") or "")
            t_cov = (t.get("album") or {}).get("cover_big") or cover_hd
            tracks.append(
                {
                    "index": idx,
                    "id": tid,
                    "source_url": f"https://www.deezer.com/track/{tid}",
                    "title": t.get("title") or f"Track {idx}",
                    "artist": (t.get("artist") or {}).get("name") or col_artist,
                    "album": col_title if kind == "album" else ((t.get("album") or {}).get("title") or ""),
                    "year": year,
                    "track_number": str(idx),
                    "isrc": t.get("isrc") or "",
                    "duration": int(t.get("duration") or 0),
                    "explicit": bool(t.get("explicit_lyrics")),
                    "preview_url": t.get("preview") or "",
                    "thumbnail": t_cov,
                }
            )

        return {
            "platform": "deezer",
            "content_type": kind,
            "id": dz_id,
            "source_url": f"https://www.deezer.com/{kind}/{dz_id}",
            "title": col_title,
            "artist": col_artist,
            "album_artist": col_artist,
            "album": col_title if kind == "album" else "",
            "year": year,
            "release_date": rel_date,
            "genre": "",
            "track_number": "",
            "disc_number": "1",
            "bpm": "",
            "isrc": "",
            "explicit": False,
            "duration": sum(t["duration"] for t in tracks),
            "thumbnail": cover_hd,
            "cover_square": cover_hd,
            "cover_wide": cover_hd,
            "preview_url": tracks[0]["preview_url"] if tracks else "",
            "lyrics_plain": "",
            "lyrics_synced": "",
            "video_qualities": [],
            "subtitles": [],
            "audio_only": True,
            "tracks": tracks,
        }


async def analyze_apple_music(url: str) -> dict[str, Any]:
    parsed = urlparse(url)
    qs = parse_qs(parsed.query)
    track_i = (qs.get("i") or [""])[0]
    nums = re.findall(r"/(\d{6,})", parsed.path)
    lookup_id = track_i or (nums[-1] if nums else "")

    async with httpx.AsyncClient(headers=HEADERS, follow_redirects=True) as client:
        if lookup_id:
            r = await client.get(
                "https://itunes.apple.com/lookup",
                params={"id": lookup_id, "entity": "song"},
                timeout=8.0,
            )
            results = (r.json() if r.status_code == 200 else {}).get("results") or []
            if results:
                if track_i or (len(results) == 1 and results[0].get("wrapperType") == "track"):
                    tr = next((x for x in results if str(x.get("trackId")) == str(lookup_id)), results[0])
                    title = tr.get("trackName") or "Apple Music Track"
                    artist = tr.get("artistName") or ""
                    album = tr.get("collectionName") or ""
                    art_hd = upgrade_artwork_url(tr.get("artworkUrl100") or "", "apple_music")
                    dur_s = round((tr.get("trackTimeMillis") or 0) / 1000)
                    rel_date = (tr.get("releaseDate") or "")[:10]
                    dz = await enrich_from_deezer(client, artist, title, strict=False)
                    lyrics = await fetch_lyrics(client, artist, title, album=album, duration=dur_s)

                    return {
                        "platform": "apple_music",
                        "content_type": "track",
                        "id": str(tr.get("trackId") or lookup_id),
                        "source_url": tr.get("trackViewUrl") or url,
                        "title": title,
                        "artist": artist,
                        "album_artist": tr.get("collectionArtistName") or artist,
                        "album": album,
                        "year": rel_date[:4] if rel_date else dz.get("year", ""),
                        "release_date": rel_date or dz.get("release_date", ""),
                        "genre": tr.get("primaryGenreName") or dz.get("genre") or "Music",
                        "track_number": str(tr.get("trackNumber") or "1"),
                        "disc_number": str(tr.get("discNumber") or "1"),
                        "bpm": dz.get("bpm") or "",
                        "isrc": dz.get("isrc") or "",
                        "explicit": tr.get("trackExplicitness") == "explicit",
                        "duration": dur_s,
                        "thumbnail": art_hd or dz.get("cover_xl") or "",
                        "cover_square": art_hd or dz.get("cover_xl") or "",
                        "cover_wide": art_hd or dz.get("cover_xl") or "",
                        "preview_url": tr.get("previewUrl") or dz.get("preview_url") or "",
                        "lyrics_plain": lyrics.get("plain", ""),
                        "lyrics_synced": lyrics.get("synced", ""),
                        "video_qualities": [],
                        "subtitles": [],
                        "audio_only": True,
                        "tracks": [],
                    }
                else:
                    # Album collection
                    col_info = results[0]
                    song_rows = [x for x in results[1:] if x.get("wrapperType") == "track"]
                    col_title = col_info.get("collectionName") or "Apple Music Album"
                    col_artist = col_info.get("artistName") or "Apple Music"
                    art_hd = upgrade_artwork_url(col_info.get("artworkUrl100") or "", "apple_music")
                    rel_date = (col_info.get("releaseDate") or "")[:10]
                    year = rel_date[:4] if rel_date else ""

                    tracks = []
                    for idx, s in enumerate(song_rows, start=1):
                        tid = str(s.get("trackId") or idx)
                        tracks.append(
                            {
                                "index": idx,
                                "id": tid,
                                "source_url": s.get("trackViewUrl") or f"{url}?i={tid}",
                                "title": s.get("trackName") or f"Track {idx}",
                                "artist": s.get("artistName") or col_artist,
                                "album": col_title,
                                "year": year,
                                "track_number": str(s.get("trackNumber") or idx),
                                "duration": round((s.get("trackTimeMillis") or 0) / 1000),
                                "explicit": s.get("trackExplicitness") == "explicit",
                                "preview_url": s.get("previewUrl") or "",
                                "thumbnail": upgrade_artwork_url(s.get("artworkUrl100") or "", "apple_music") or art_hd,
                            }
                        )

                    return {
                        "platform": "apple_music",
                        "content_type": "album",
                        "id": str(lookup_id),
                        "source_url": url,
                        "title": col_title,
                        "artist": col_artist,
                        "album_artist": col_artist,
                        "album": col_title,
                        "year": year,
                        "release_date": rel_date,
                        "genre": col_info.get("primaryGenreName") or "",
                        "track_number": "",
                        "disc_number": "1",
                        "bpm": "",
                        "isrc": "",
                        "explicit": False,
                        "duration": sum(t["duration"] for t in tracks),
                        "thumbnail": art_hd,
                        "cover_square": art_hd,
                        "cover_wide": art_hd,
                        "preview_url": tracks[0]["preview_url"] if tracks else "",
                        "lyrics_plain": "",
                        "lyrics_synced": "",
                        "video_qualities": [],
                        "subtitles": [],
                        "audio_only": True,
                        "tracks": tracks,
                    }

        raise RuntimeError("Nu s-au putut extrage detaliile din link-ul Apple Music.")


def _try_public_instagram_og_sync(url: str) -> Optional[dict[str, Any]]:
    m = re.search(r"instagram\.com/(?:reels?|p|tv)/([A-Za-z0-9_-]+)", url)
    if not m:
        return None
    code = m.group(1)
    try:
        with httpx.Client(headers={"User-Agent": "TelegramBot (like TwitterBot)"}, follow_redirects=False, timeout=7.0) as c:
            r = c.get(f"https://eeinstagram.com/reel/{code}/")
            vids = re.findall(r'property="og:video"\s+content="([^"]+)"', r.text)
            if not vids:
                return None
            video_url = vids[0].replace("&amp;", "&")
            imgs = re.findall(r'property="og:image"\s+content="([^"]+)"', r.text)
            descs = re.findall(r'property="og:description"\s+content="([^"]+)"', r.text)
            tits = re.findall(r'property="og:title"\s+content="([^"]+)"', r.text)
            thumb = imgs[0].replace("&amp;", "&") if imgs else ""
            creator = tits[0].strip() if tits else "Instagram"
            caption = (descs[0].strip() if descs else "")[:90] or f"Instagram Reel {code}"
            return {
                "id": code,
                "title": caption,
                "uploader": creator,
                "webpage_url": video_url,
                "url": video_url,
                "thumbnail": thumb,
                "duration": 0,
                "formats": [{"url": video_url, "vcodec": "avc1", "acodec": "mp4a", "height": 1080, "fps": 30}],
            }
    except Exception:
        return None


def _extract_yt_sync(
    url: str,
    is_playlist_only: bool = False,
    cookies_browser: str = "",
) -> dict[str, Any]:
    clean_url = re.sub(r"instagram\.com/reels/", "instagram.com/reel/", url, flags=re.IGNORECASE)
    cookies_txt = RUNTIME_DIR / "cookies.txt"

    opts: dict[str, Any] = {
        "quiet": True,
        "no_warnings": True,
        "skip_download": True,
    }
    if cookies_txt.exists() and cookies_txt.stat().st_size > 20:
        opts["cookiefile"] = str(cookies_txt)
    elif cookies_browser and cookies_browser != "none":
        opts["cookiesfrombrowser"] = (cookies_browser,)

    if is_playlist_only:
        opts["extract_flat"] = "in_playlist"
        opts["playlistend"] = 500
    else:
        opts["noplaylist"] = True

    try:
        with yt_dlp.YoutubeDL(opts) as ydl:
            return ydl.extract_info(clean_url, download=False)
    except Exception as exc:
        err_low = str(exc).lower()
        # 1. If Chrome/Edge cookie DB is locked while browser is open, retry cleanly without cookiesfrombrowser
        if "cookiesfrombrowser" in opts and any(k in err_low for k in ("cookie", "database", "dpapi", "permission")):
            retry_opts = dict(opts)
            retry_opts.pop("cookiesfrombrowser", None)
            try:
                with yt_dlp.YoutubeDL(retry_opts) as ydl:
                    return ydl.extract_info(clean_url, download=False)
            except Exception as inner_exc:
                exc = inner_exc
                err_low = str(inner_exc).lower()

        # 2. Instagram-specific fallback & friendly Romanian login prompt
        if "instagram.com" in clean_url.lower():
            pub_ig = _try_public_instagram_og_sync(clean_url)
            if pub_ig:
                return pub_ig
            if any(k in err_low for k in ("empty media response", "login", "cookies", "not available", "inappropriate")):
                raise RuntimeError(
                    "[IG_AUTH] Instagram cere autentificare pentru acest Reel (iar Chrome/Edge blochează cookie-urile cât timp e deschis). "
                    "Apasă butonul «Conectează Instagram» din dreapta pentru conectare directă!"
                )
        raise exc


def _select_best_yt_thumbnail(info: dict[str, Any], platform: str = "youtube") -> tuple[str, str]:
    vid = info.get("id") or ""
    thumbs = info.get("thumbnails") or []
    best_wide = upgrade_artwork_url(info.get("thumbnail") or "", platform)
    best_square = ""

    for th in thumbs:
        u = upgrade_artwork_url(th.get("url") or "", platform)
        w = th.get("width") or 0
        h = th.get("height") or 0
        if w and h and abs(w - h) <= 6 and w >= 250:
            best_square = u

    if platform == "youtube" and vid and len(vid) == 11 and not best_wide:
        best_wide = f"https://i.ytimg.com/vi/{vid}/maxresdefault.jpg"
    if platform in ("soundcloud", "bandcamp") and best_wide and not best_square:
        best_square = best_wide

    return best_wide, best_square


def _extract_available_subtitles(info: dict[str, Any]) -> list[str]:
    subs = info.get("subtitles") or {}
    auto_subs = info.get("automatic_captions") or {}
    langs = list(subs.keys())
    for k in ("ro", "en", "es", "fr", "de", "it"):
        if k in auto_subs and k not in langs:
            langs.append(k)
    return langs[:12]


def _build_video_qualities(formats: list[dict[str, Any]], duration: int) -> list[dict[str, Any]]:
    best_audio_bytes = 0
    for f in formats:
        if f.get("acodec") not in (None, "none") and f.get("vcodec") in (None, "none"):
            sz = f.get("filesize") or f.get("filesize_approx") or 0
            if not sz and f.get("abr") and duration:
                sz = int((f["abr"] * 1000 / 8) * duration)
            best_audio_bytes = max(best_audio_bytes, sz)

    by_height: dict[int, dict[str, Any]] = {}
    for f in formats:
        vcodec = f.get("vcodec")
        height = f.get("height")
        if not vcodec or vcodec == "none" or not height:
            continue
        if height < 144:
            continue

        fps = int(round(f.get("fps") or 30))
        sz = f.get("filesize") or f.get("filesize_approx") or 0
        if not sz and f.get("tbr") and duration:
            sz = int((f["tbr"] * 1000 / 8) * duration)

        dynamic_range = f.get("dynamic_range") or "SDR"
        is_hdr = dynamic_range not in ("SDR", None, "")
        has_h264 = vcodec.startswith("avc1") or vcodec.startswith("h264")

        prev = by_height.get(height)
        score = (fps, 1 if is_hdr else 0, sz)
        if not prev or score > prev["_score"]:
            label_map = {
                4320: "8K Ultra HD",
                2160: "4K Ultra HD",
                1440: "2K QHD",
                1080: "1080p Full HD",
                720: "720p HD",
                480: "480p SD",
                360: "360p",
                240: "240p",
                144: "144p",
            }
            tag = label_map.get(height, f"{height}p")
            total_bytes = (sz + best_audio_bytes) if sz else 0
            by_height[height] = {
                "height": height,
                "label": tag,
                "fps": fps,
                "hdr": is_hdr,
                "vcodec": vcodec.split(".")[0],
                "has_h264": has_h264 or (prev["has_h264"] if prev else False),
                "filesize_mb": round(total_bytes / (1024 * 1024), 1) if total_bytes else None,
                "_score": score,
            }
        elif prev and has_h264:
            prev["has_h264"] = True

    result = sorted(by_height.values(), key=lambda x: x["height"], reverse=True)
    for item in result:
        item.pop("_score", None)
    return result


async def analyze_youtube(
    url: str,
    platform_override: str = "",
    cookies_browser: str = "",
) -> dict[str, Any]:
    parsed = urlparse(url)
    plat = platform_override or detect_platform(url)
    if plat == "url":
        plat = "web"

    is_playlist_page = (
        ("playlist" in parsed.path and "v=" not in (parsed.query or ""))
        or ("/sets/" in parsed.path and plat == "soundcloud")
        or ("/album/" in parsed.path and plat == "bandcamp")
    )

    info = await asyncio.to_thread(_extract_yt_sync, url, is_playlist_page, cookies_browser)

    if info.get("_type") == "playlist" or is_playlist_page:
        entries = info.get("entries") or []
        tracks = []
        for idx, ent in enumerate(entries, start=1):
            if not ent:
                continue
            vid = ent.get("id") or ""
            e_title = ent.get("title") or f"Track {idx}"
            if e_title in ("[Deleted video]", "[Private video]"):
                continue
            e_up = ent.get("uploader") or ent.get("channel") or info.get("uploader") or ""
            art, clean_t = parse_artist_title(e_title, e_up)
            thumbs = ent.get("thumbnails") or []
            th_url = (
                upgrade_artwork_url(thumbs[-1]["url"], plat)
                if thumbs
                else (f"https://i.ytimg.com/vi/{vid}/hqdefault.jpg" if (plat == "youtube" and vid) else "")
            )
            e_url = ent.get("webpage_url") or ent.get("url") or ""
            if not str(e_url).startswith("http") and plat == "youtube" and vid:
                e_url = f"https://www.youtube.com/watch?v={vid}"
            tracks.append(
                {
                    "index": idx,
                    "id": str(vid),
                    "source_url": e_url or url,
                    "title": clean_t or e_title,
                    "raw_title": e_title,
                    "artist": art or clean_channel_name(e_up),
                    "album": info.get("title") or "",
                    "year": "",
                    "track_number": str(idx),
                    "duration": int(ent.get("duration") or 0),
                    "explicit": False,
                    "preview_url": "",
                    "thumbnail": th_url,
                }
            )

        pl_thumb = ""
        if info.get("thumbnails"):
            pl_thumb = upgrade_artwork_url(info["thumbnails"][-1].get("url", ""), plat)
        elif tracks:
            pl_thumb = tracks[0]["thumbnail"]

        is_audio_plat = plat in ("soundcloud", "bandcamp")
        return {
            "platform": plat,
            "content_type": "playlist",
            "id": str(info.get("id") or ""),
            "source_url": url,
            "title": info.get("title") or f"{plat.capitalize()} Playlist",
            "artist": clean_channel_name(info.get("uploader") or info.get("channel") or plat.capitalize()),
            "album_artist": clean_channel_name(info.get("uploader") or ""),
            "album": info.get("title") or "",
            "year": "",
            "release_date": "",
            "genre": "",
            "track_number": "",
            "disc_number": "1",
            "bpm": "",
            "isrc": "",
            "explicit": False,
            "duration": sum(t["duration"] for t in tracks),
            "thumbnail": pl_thumb,
            "cover_square": pl_thumb,
            "cover_wide": pl_thumb,
            "preview_url": "",
            "lyrics_plain": "",
            "lyrics_synced": "",
            "video_qualities": [],
            "subtitles": [],
            "audio_only": is_audio_plat,
            "tracks": tracks,
        }

    # Single Media Item (YouTube, SoundCloud, TikTok, Instagram, Bandcamp, X, Twitch, etc.)
    raw_title = info.get("title") or "Media"
    uploader = info.get("uploader") or info.get("channel") or info.get("creator") or ""
    yt_track = info.get("track") or ""
    yt_artist = info.get("artist") or info.get("creator") or ""
    yt_album = info.get("album") or ""
    duration = int(info.get("duration") or 0)

    parsed_artist, parsed_title = parse_artist_title(raw_title, uploader)
    artist = yt_artist or parsed_artist or clean_channel_name(uploader)
    title = yt_track or parsed_title or raw_title

    upload_date = info.get("upload_date") or ""
    rel_date = (
        f"{upload_date[:4]}-{upload_date[4:6]}-{upload_date[6:8]}"
        if len(upload_date) == 8
        else ""
    )
    year = str(info.get("release_year") or (upload_date[:4] if len(upload_date) >= 4 else ""))

    cover_wide, cover_square = _select_best_yt_thumbnail(info, plat)
    video_qualities = _build_video_qualities(info.get("formats") or [], duration)
    subtitles = _extract_available_subtitles(info)

    qs = parse_qs(parsed.query)
    embedded_list_id = (qs.get("list") or [""])[0].strip() if plat == "youtube" else ""
    embedded_playlist_url = (
        f"https://www.youtube.com/playlist?list={embedded_list_id}"
        if embedded_list_id and len(embedded_list_id) >= 8
        else ""
    )
    audio_only = len(video_qualities) == 0 or plat in ("soundcloud", "bandcamp")

    categories = [c.lower() for c in (info.get("categories") or [])]
    looks_like_music = (
        "music" in categories
        or bool(yt_track)
        or " - " in raw_title
        or "music.youtube.com" in url.lower()
        or plat in ("soundcloud", "bandcamp")
        or duration <= 540
    )

    dz: dict[str, Any] = {}
    lyrics: dict[str, str] = {"plain": "", "synced": ""}
    if looks_like_music:
        async with httpx.AsyncClient(headers=HEADERS, follow_redirects=True) as client:
            dz = await enrich_from_deezer(client, artist, title, strict=True)
            if dz.get("matched"):
                lyrics = await fetch_lyrics(
                    client,
                    dz.get("artist") or artist,
                    dz.get("title") or title,
                    album=dz.get("album", ""),
                    duration=duration,
                )
            elif "music" in categories or yt_track or " - " in raw_title or plat in ("soundcloud", "bandcamp"):
                lyrics = await fetch_lyrics(client, artist, title, duration=duration)

    final_square = dz.get("cover_xl") or cover_square or cover_wide
    final_album = yt_album or dz.get("album") or ""
    final_year = dz.get("year") or year
    final_rel = dz.get("release_date") or rel_date
    final_genre = info.get("genre") or dz.get("genre") or ("Music" if looks_like_music else "")

    max_abr = max(
        [
            round(f.get("abr") or 0)
            for f in (info.get("formats") or [])
            if f.get("acodec") not in (None, "none") and f.get("vcodec") in (None, "none")
        ]
        or [160]
    )

    return {
        "platform": plat,
        "content_type": "track" if audio_only else "video",
        "id": str(info.get("id") or ""),
        "source_url": info.get("webpage_url") or url,
        "playlist_url": embedded_playlist_url,
        "playlist_id": embedded_list_id,
        "raw_title": raw_title,
        "channel": uploader,
        "view_count": info.get("view_count") or 0,
        "like_count": info.get("like_count") or 0,
        "title": dz.get("title") if (yt_track and dz.get("title")) else title,
        "artist": dz.get("artist") if (yt_artist and dz.get("artist")) else artist,
        "album_artist": dz.get("album_artist") or artist,
        "album": final_album,
        "year": final_year,
        "release_date": final_rel,
        "genre": final_genre,
        "track_number": str(info.get("track_number") or dz.get("track_number") or ""),
        "disc_number": dz.get("disc_number") or "",
        "bpm": dz.get("bpm") or "",
        "isrc": dz.get("isrc") or "",
        "explicit": False,
        "duration": duration,
        "thumbnail": cover_wide or final_square,
        "cover_square": final_square,
        "cover_wide": cover_wide or final_square,
        "preview_url": dz.get("preview_url") or "",
        "lyrics_plain": lyrics.get("plain", ""),
        "lyrics_synced": lyrics.get("synced", ""),
        "video_qualities": video_qualities,
        "subtitles": subtitles,
        "max_source_abr": max_abr,
        "audio_only": audio_only,
        "music_enriched": bool(dz.get("matched")),
        "tracks": [],
    }


async def analyze_any_url(url: str, cookies_browser: str = "") -> dict[str, Any]:
    platform = detect_platform(url)
    if platform == "spotify":
        return await analyze_spotify(url)
    if platform == "deezer":
        return await analyze_deezer(url)
    if platform == "apple_music":
        return await analyze_apple_music(url)
    return await analyze_youtube(url, platform_override=platform, cookies_browser=cookies_browser)


async def search_youtube(query: str, limit: int = 10) -> list[dict[str, Any]]:
    def _run():
        opts = {
            "quiet": True,
            "no_warnings": True,
            "extract_flat": True,
            "skip_download": True,
        }
        with yt_dlp.YoutubeDL(opts) as ydl:
            res = ydl.extract_info(f"ytsearch{limit}:{query}", download=False)
            return res.get("entries") or []

    entries = await asyncio.to_thread(_run)
    items = []
    for e in entries:
        if not e:
            continue
        vid = e.get("id") or ""
        thumbs = e.get("thumbnails") or []
        thumb = thumbs[-1].get("url") if thumbs else f"https://i.ytimg.com/vi/{vid}/hqdefault.jpg"
        items.append(
            {
                "id": vid,
                "url": e.get("url") or f"https://www.youtube.com/watch?v={vid}",
                "title": e.get("title") or "",
                "channel": e.get("channel") or e.get("uploader") or "",
                "duration": int(e.get("duration") or 0),
                "view_count": e.get("view_count") or 0,
                "thumbnail": thumb,
            }
        )
    return items


def prepare_cover_jpeg(raw_image_bytes: bytes, force_square: bool = False) -> bytes:
    img = Image.open(io.BytesIO(raw_image_bytes)).convert("RGB")
    w, h = img.size
    if force_square and abs(w - h) > 8:
        side = min(w, h)
        left = (w - side) // 2
        top = (h - side) // 2
        img = img.crop((left, top, left + side, top + side))
        if side < 1000:
            img = img.resize((1000, 1000), Image.Resampling.LANCZOS)
    elif max(w, h) > 1600:
        img.thumbnail((1600, 1600), Image.Resampling.LANCZOS)

    out = io.BytesIO()
    img.save(out, format="JPEG", quality=95, subsampling=0)
    return out.getvalue()


def embed_rich_metadata(
    file_path: Path,
    meta: dict[str, Any],
    jpeg_bytes: Optional[bytes] = None,
    save_lrc_file: bool = False,
) -> None:
    ext = file_path.suffix.lower()
    title = (meta.get("title") or "").strip()
    artist = (meta.get("artist") or "").strip()
    album_artist = (meta.get("album_artist") or artist).strip()
    album = (meta.get("album") or "").strip()
    year = (meta.get("year") or "").strip()
    release_date = (meta.get("release_date") or year).strip()
    genre = (meta.get("genre") or "").strip()
    track_number = (meta.get("track_number") or "").strip()
    disc_number = (meta.get("disc_number") or "").strip()
    bpm = (meta.get("bpm") or "").strip()
    isrc = (meta.get("isrc") or "").strip()
    lyrics_synced = (meta.get("lyrics_synced") or "").strip()
    lyrics = (lyrics_synced or meta.get("lyrics_plain") or "").strip()
    source_url = (meta.get("source_url") or "").strip()

    if save_lrc_file and lyrics_synced:
        try:
            file_path.with_suffix(".lrc").write_text(lyrics_synced, encoding="utf-8")
        except Exception:
            pass

    if ext == ".mp3":
        try:
            tags = ID3(str(file_path))
        except ID3NoHeaderError:
            tags = ID3()

        tags.delall("APIC")
        tags.delall("USLT")
        if title:
            tags["TIT2"] = TIT2(encoding=3, text=title)
        if artist:
            tags["TPE1"] = TPE1(encoding=3, text=artist)
        if album_artist:
            tags["TPE2"] = TPE2(encoding=3, text=album_artist)
        if album:
            tags["TALB"] = TALB(encoding=3, text=album)
        if year:
            tags["TYER"] = TYER(encoding=3, text=year[:4])
            tags["TDRC"] = TDRC(encoding=3, text=release_date or year[:4])
        if genre:
            tags["TCON"] = TCON(encoding=3, text=genre)
        if track_number:
            tags["TRCK"] = TRCK(encoding=3, text=track_number)
        if disc_number:
            tags["TPOS"] = TPOS(encoding=3, text=disc_number)
        if bpm:
            tags["TBPM"] = TBPM(encoding=3, text=bpm)
        if isrc:
            tags["TSRC"] = TSRC(encoding=3, text=isrc)
        if source_url:
            tags["WOAF"] = WOAF(url=source_url)
            tags["COMM"] = COMM(encoding=3, lang="eng", desc="Source", text=source_url)
        if lyrics:
            tags["USLT"] = USLT(encoding=3, lang="eng", desc="Lyrics", text=lyrics)
        if jpeg_bytes:
            tags["APIC"] = APIC(
                encoding=3,
                mime="image/jpeg",
                type=3,
                desc="Cover",
                data=jpeg_bytes,
            )
        tags.save(str(file_path), v2_version=3)

    elif ext in (".m4a", ".mp4"):
        mp4 = MP4(str(file_path))
        if mp4.tags is None:
            mp4.add_tags()
        if title:
            mp4.tags["\xa9nam"] = [title]
        if artist:
            mp4.tags["\xa9ART"] = [artist]
        if album_artist:
            mp4.tags["aART"] = [album_artist]
        if album:
            mp4.tags["\xa9alb"] = [album]
        if release_date or year:
            mp4.tags["\xa9day"] = [release_date or year]
        if genre:
            mp4.tags["\xa9gen"] = [genre]
        if lyrics:
            mp4.tags["\xa9lyr"] = [lyrics]
        if source_url:
            mp4.tags["\xa9cmt"] = [source_url]
        if track_number and track_number.isdigit():
            mp4.tags["trkn"] = [(int(track_number), 0)]
        if disc_number and disc_number.isdigit():
            mp4.tags["disk"] = [(int(disc_number), 0)]
        if jpeg_bytes:
            mp4.tags["covr"] = [MP4Cover(jpeg_bytes, imageformat=MP4Cover.FORMAT_JPEG)]
        mp4.save()

    elif ext == ".flac":
        fl = FLAC(str(file_path))
        if title:
            fl["TITLE"] = title
        if artist:
            fl["ARTIST"] = artist
        if album_artist:
            fl["ALBUMARTIST"] = album_artist
        if album:
            fl["ALBUM"] = album
        if release_date or year:
            fl["DATE"] = release_date or year
        if genre:
            fl["GENRE"] = genre
        if track_number:
            fl["TRACKNUMBER"] = track_number
        if disc_number:
            fl["DISCNUMBER"] = disc_number
        if isrc:
            fl["ISRC"] = isrc
        if lyrics:
            fl["LYRICS"] = lyrics
        if source_url:
            fl["COMMENT"] = source_url
        if jpeg_bytes:
            fl.clear_pictures()
            pic = Picture()
            pic.type = 3
            pic.mime = "image/jpeg"
            pic.desc = "Cover"
            img = Image.open(io.BytesIO(jpeg_bytes))
            pic.width, pic.height = img.size
            pic.depth = 24
            pic.data = jpeg_bytes
            fl.add_picture(pic)
        fl.save()

    elif ext in (".opus", ".ogg"):
        og = OggOpus(str(file_path)) if ext == ".opus" else OggVorbis(str(file_path))
        if title:
            og["TITLE"] = title
        if artist:
            og["ARTIST"] = artist
        if album_artist:
            og["ALBUMARTIST"] = album_artist
        if album:
            og["ALBUM"] = album
        if release_date or year:
            og["DATE"] = release_date or year
        if genre:
            og["GENRE"] = genre
        if track_number:
            og["TRACKNUMBER"] = track_number
        if isrc:
            og["ISRC"] = isrc
        if lyrics:
            og["LYRICS"] = lyrics
        if jpeg_bytes:
            pic = Picture()
            pic.type = 3
            pic.mime = "image/jpeg"
            pic.desc = "Cover"
            img = Image.open(io.BytesIO(jpeg_bytes))
            pic.width, pic.height = img.size
            pic.depth = 24
            pic.data = jpeg_bytes
            og["METADATA_BLOCK_PICTURE"] = [base64.b64encode(pic.write()).decode("ascii")]
        og.save()

    elif ext == ".wav":
        wv = WAVE(str(file_path))
        if wv.tags is None:
            wv.add_tags()
        if title:
            wv.tags["TIT2"] = TIT2(encoding=3, text=title)
        if artist:
            wv.tags["TPE1"] = TPE1(encoding=3, text=artist)
        if album:
            wv.tags["TALB"] = TALB(encoding=3, text=album)
        if year:
            wv.tags["TYER"] = TYER(encoding=3, text=year[:4])
        if jpeg_bytes:
            wv.tags["APIC"] = APIC(
                encoding=3,
                mime="image/jpeg",
                type=3,
                desc="Cover",
                data=jpeg_bytes,
            )
        wv.save()
