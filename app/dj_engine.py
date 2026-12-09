from __future__ import annotations

import asyncio
import json
import math
import os
import struct
import subprocess
import threading
from pathlib import Path
from typing import Any

import httpx

from .audio_fx import FFMPEG_EXE
from .metadata_engine import HEADERS
from .paths import RUNTIME_DIR

DJ_LOCAL_CACHE_FILE = RUNTIME_DIR / "dj_local_cache.json"
DJ_SPOTIFY_CACHE_FILE = RUNTIME_DIR / "dj_spotify_cache.json"

# Official Camelot Wheel mapping (Pitch class 0=C .. 11=B)
_CAMELOT_MAJOR = ["8B", "3B", "10B", "5B", "12B", "7B", "2B", "9B", "4B", "11B", "6B", "1B"]
_CAMELOT_MINOR = ["5A", "12A", "7A", "2A", "9A", "4A", "11A", "6A", "1A", "8A", "3A", "10A"]
_NOTE_NAMES = ["C", "C#", "D", "Eb", "E", "F", "F#", "G", "Ab", "A", "Bb", "B"]

# Official DJ Camelot wheel badge palette (matching modern Spotify Mix / Rekordbox style)
CAMELOT_COLORS: dict[str, str] = {
    "1A": "#56d4c8", "1B": "#56d4c8",
    "2A": "#60d998", "2B": "#60d998",
    "3A": "#7ce374", "3B": "#7ce374",
    "4A": "#e9c46a", "4B": "#e9c46a",
    "5A": "#f4a261", "5B": "#f4a261",
    "6A": "#f08080", "6B": "#f08080",
    "7A": "#f279a6", "7B": "#f279a6",
    "8A": "#d883ff", "8B": "#d883ff",
    "9A": "#a28cff", "9B": "#a28cff",
    "10A": "#7ca8ff", "10B": "#7ca8ff",
    "11A": "#5cc4ff", "11B": "#5cc4ff",
    "12A": "#48d1e8", "12B": "#48d1e8",
}

# Krumhansl-Schmuckler tonal profiles
_MAJOR_PROFILE = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88]
_MINOR_PROFILE = [6.33, 2.68, 3.52, 5.38, 2.60, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17]


_CACHE_LOCK = threading.Lock()


def _load_cache(path: Path) -> dict[str, Any]:
    with _CACHE_LOCK:
        if path.exists():
            try:
                return json.loads(path.read_text(encoding="utf-8"))
            except Exception:
                pass
        return {}


def _save_cache(path: Path, data: dict[str, Any]) -> None:
    with _CACHE_LOCK:
        try:
            path.parent.mkdir(parents=True, exist_ok=True)
            tmp = path.with_name(f"{path.name}.tmp")
            tmp.write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")
            os.replace(tmp, path)
        except Exception:
            pass


def _merge_save_cache(path: Path, updates: dict[str, Any]) -> None:
    if not updates:
        return
    with _CACHE_LOCK:
        data: dict[str, Any] = {}
        if path.exists():
            try:
                loaded = json.loads(path.read_text(encoding="utf-8"))
                if isinstance(loaded, dict):
                    data = loaded
            except Exception:
                pass
        data.update(updates)
        try:
            path.parent.mkdir(parents=True, exist_ok=True)
            tmp = path.with_name(f"{path.name}.tmp")
            tmp.write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")
            os.replace(tmp, path)
        except Exception:
            pass


def camelot_sort_key(camelot: str) -> tuple[int, int]:
    s = (camelot or "").strip().upper()
    if len(s) >= 2 and s[:-1].isdigit() and s[-1] in ("A", "B"):
        return (int(s[:-1]), 0 if s[-1] == "A" else 1)
    return (99, 0)


def _pearson(a: list[float], b: list[float]) -> float:
    n = len(a)
    ma = sum(a) / n
    mb = sum(b) / n
    num = sum((x - ma) * (y - mb) for x, y in zip(a, b))
    da = math.sqrt(sum((x - ma) ** 2 for x in a))
    db = math.sqrt(sum((y - mb) ** 2 for y in b))
    return num / (da * db + 1e-9)


def _analyze_pcm_s16le(raw: bytes, sr: int = 8000) -> dict[str, Any]:
    n_samples = len(raw) // 2
    if n_samples < 4000:
        return {"bpm": 0, "camelot": "", "key": "", "color": "#94a3b8"}

    samples = struct.unpack(f"<{n_samples}h", raw[: n_samples * 2])

    # 1. Fast BPM detection via frame energy onset autocorrelation (hop = 200 samples -> 40 fps)
    hop = 200
    fps = sr / hop
    energies: list[float] = []
    for i in range(0, n_samples - hop, hop):
        acc = 0.0
        for j in range(i, i + hop, 4):
            v = samples[j] / 32768.0
            acc += v * v
        energies.append(math.sqrt(acc / (hop / 4)))

    flux = [max(0.0, energies[i] - energies[i - 1]) for i in range(1, len(energies))]
    # Lag range for 72..165 BPM
    min_lag = max(1, int(round(fps * 60.0 / 165.0)))
    max_lag = min(len(flux) // 2, int(round(fps * 60.0 / 72.0)))
    best_lag = int(round(fps * 60.0 / 120.0))
    best_corr = -1.0
    for lag in range(min_lag, max_lag + 1):
        c = 0.0
        limit = len(flux) - lag
        for i in range(0, limit, 2):
            c += flux[i] * flux[i + lag]
        if c > best_corr:
            best_corr = c
            best_lag = lag

    bpm = int(round(60.0 * fps / max(1, best_lag)))
    while bpm < 74:
        bpm *= 2
    while bpm > 168:
        bpm = round(bpm / 2)

    # 2. Fast Goertzel 12-pitch-class Chroma over 3 octaves (C3..B5)
    chroma = [0.0] * 12
    seg_len = min(n_samples, sr * 8)
    start_off = max(0, (n_samples - seg_len) // 2)
    step_s = 2
    eff_sr = sr / step_s
    seg = [samples[i] / 32768.0 for i in range(start_off, start_off + seg_len, step_s)]

    for pc in range(12):
        mag = 0.0
        for octave in (3, 4, 5):
            midi = (octave + 1) * 12 + pc
            freq = 440.0 * (2.0 ** ((midi - 69) / 12.0))
            if freq >= eff_sr * 0.45:
                continue
            w = 2.0 * math.pi * freq / eff_sr
            coeff = 2.0 * math.cos(w)
            s0 = 0.0
            s1 = 0.0
            s2 = 0.0
            for x in seg:
                s0 = x + coeff * s1 - s2
                s2 = s1
                s1 = s0
            power = s1 * s1 + s2 * s2 - coeff * s1 * s2
            mag += max(0.0, power)
        chroma[pc] = math.sqrt(mag)

    best_score = -99.0
    best_cam = "8A"
    best_key = "Am"
    for shift in range(12):
        rot = chroma[shift:] + chroma[:shift]
        sc_maj = _pearson(rot, _MAJOR_PROFILE)
        if sc_maj > best_score:
            best_score = sc_maj
            best_cam = _CAMELOT_MAJOR[shift]
            best_key = _NOTE_NAMES[shift]
        sc_min = _pearson(rot, _MINOR_PROFILE)
        if sc_min > best_score:
            best_score = sc_min
            best_cam = _CAMELOT_MINOR[shift]
            best_key = f"{_NOTE_NAMES[shift]}m"

    return {
        "bpm": int(bpm),
        "camelot": best_cam,
        "key": best_key,
        "color": CAMELOT_COLORS.get(best_cam, "#94a3b8"),
    }


def _analyze_audio_bytes_sync(audio_bytes: bytes, sr: int = 8000) -> dict[str, Any]:
    if not audio_bytes:
        return {"bpm": 0, "camelot": "", "key": "", "color": "#94a3b8"}
    creationflags = getattr(subprocess, "CREATE_NO_WINDOW", 0)
    cmd = [
        str(FFMPEG_EXE),
        "-v", "error",
        "-i", "pipe:0",
        "-vn",
        "-ac", "1",
        "-ar", str(sr),
        "-t", "30",
        "-f", "s16le",
        "pipe:1",
    ]
    try:
        proc = subprocess.run(
            cmd,
            input=audio_bytes,
            capture_output=True,
            creationflags=creationflags,
            timeout=18,
        )
        raw = proc.stdout or b""
    except (subprocess.TimeoutExpired, OSError):
        return {"bpm": 0, "camelot": "", "key": "", "color": "#94a3b8"}
    return _analyze_pcm_s16le(raw, sr=sr)


def analyze_local_dj_sync(file_path: Path) -> dict[str, Any]:
    """
    Lightweight, zero-heavy-ML BPM + Camelot Key analyzer using FFmpeg mono PCM.
    Uses ~2 MB RAM (pure Python + Goertzel pitch-class chroma + energy onset autocorrelation).
    """
    cache = _load_cache(DJ_LOCAL_CACHE_FILE)
    try:
        st = file_path.stat()
        ckey = f"{str(file_path).lower()}|{int(st.st_mtime)}|{st.st_size}"
    except Exception:
        return {"bpm": 0, "camelot": "", "key": "", "color": "#94a3b8"}

    if ckey in cache:
        return cache[ckey]

    sr = 8000
    creationflags = getattr(subprocess, "CREATE_NO_WINDOW", 0)
    cmd = [
        str(FFMPEG_EXE),
        "-v", "error",
        "-ss", "18",
        "-t", "36",
        "-i", str(file_path),
        "-vn",
        "-ac", "1",
        "-ar", str(sr),
        "-f", "s16le",
        "pipe:1",
    ]
    raw = b""
    try:
        proc = subprocess.run(cmd, capture_output=True, creationflags=creationflags, timeout=18)
        raw = proc.stdout or b""
        if len(raw) < sr * 4:
            # Retry from 0s for short tracks
            cmd[4] = "0"
            proc = subprocess.run(cmd, capture_output=True, creationflags=creationflags, timeout=18)
            raw = proc.stdout or b""
    except (subprocess.TimeoutExpired, OSError):
        return {"bpm": 0, "camelot": "", "key": "", "color": "#94a3b8"}

    result = _analyze_pcm_s16le(raw, sr=sr)
    if result.get("bpm") or result.get("camelot"):
        _merge_save_cache(DJ_LOCAL_CACHE_FILE, {ckey: result})
    return result


async def enrich_spotify_dj_batch(tracks: list[dict[str, Any]]) -> dict[str, dict[str, Any]]:
    """
    Fast parallel BPM & Camelot metadata enrichment for Spotify Live tracks via public Deezer API + 30s preview DSP + local cache.
    """
    cache = _load_cache(DJ_SPOTIFY_CACHE_FILE)
    out: dict[str, dict[str, Any]] = {}
    missing: list[dict[str, Any]] = []

    for tr in tracks[:50]:
        tid = str(tr.get("id") or "")
        if not tid:
            continue
        cached_rec = cache.get(tid)
        if isinstance(cached_rec, dict) and cached_rec.get("verified"):
            out[tid] = cached_rec
        else:
            missing.append(tr)

    if not missing:
        return out

    sem = asyncio.Semaphore(6)
    new_cache_entries: dict[str, dict[str, Any]] = {}
    async with httpx.AsyncClient(headers=HEADERS, follow_redirects=True, timeout=6.0) as client:
        async def _one(tr: dict[str, Any]) -> None:
            tid = str(tr.get("id") or "")
            artist = (tr.get("artist") or "").split(",")[0].strip()
            title = (tr.get("title") or "").strip()
            preview_url = str(tr.get("preview_url") or "").strip()
            async with sem:
                bpm = 0
                try:
                    q = f'artist:"{artist}" track:"{title}"' if artist else title
                    r = await client.get("https://api.deezer.com/search", params={"q": q, "limit": 2})
                    items = ((r.json() or {}).get("data") or []) if r.status_code == 200 else []
                    if not items and artist and title:
                        r_fb = await client.get("https://api.deezer.com/search", params={"q": f"{artist} {title}", "limit": 2})
                        if r_fb.status_code == 200:
                            items = (r_fb.json() or {}).get("data") or []
                    if items:
                        first = items[0]
                        if not preview_url and isinstance(first.get("preview"), str) and first["preview"].startswith("https://"):
                            preview_url = first["preview"]
                        dz_id = first.get("id")
                        if dz_id:
                            r2 = await client.get(f"https://api.deezer.com/track/{dz_id}")
                            if r2.status_code == 200:
                                d2 = r2.json() or {}
                                dz_bpm = int(round(float(d2.get("bpm") or 0)))
                                if 60 <= dz_bpm <= 210:
                                    bpm = dz_bpm
                                if not preview_url and isinstance(d2.get("preview"), str) and d2["preview"].startswith("https://"):
                                    preview_url = d2["preview"]
                except Exception:
                    pass

                camelot = ""
                key_name = ""
                color = "#94a3b8"
                if preview_url and (bpm <= 0 or not camelot):
                    try:
                        rp = await client.get(preview_url, timeout=7.0)
                        if rp.status_code == 200 and 4000 <= len(rp.content) <= 2_500_000:
                            dsp = await asyncio.to_thread(_analyze_audio_bytes_sync, rp.content)
                            if bpm <= 0 and 60 <= int(dsp.get("bpm") or 0) <= 210:
                                bpm = int(dsp["bpm"])
                            if dsp.get("camelot"):
                                camelot = str(dsp["camelot"])
                                key_name = str(dsp.get("key") or "")
                                color = str(dsp.get("color") or CAMELOT_COLORS.get(camelot, "#94a3b8"))
                    except Exception:
                        pass

                rec: dict[str, Any] = {
                    "bpm": bpm if 60 <= bpm <= 210 else 0,
                    "camelot": camelot,
                    "key": key_name,
                    "color": color,
                }
                out[tid] = rec
                if rec["bpm"] > 0 or rec["camelot"]:
                    new_cache_entries[tid] = {**rec, "verified": True}

        await asyncio.gather(*[_one(tr) for tr in missing])

    if new_cache_entries:
        _merge_save_cache(DJ_SPOTIFY_CACHE_FILE, new_cache_entries)
    return out
