from __future__ import annotations

import asyncio
import json
import os
import re
import subprocess
import time
import uuid
from pathlib import Path
from typing import Any, Optional

import httpx
import yt_dlp

from .audio_fx import (
    build_ffmpeg_fx_args,
    describe_fx_suffix,
    extract_existing_metadata_and_cover,
    normalize_fx_params,
)
from .metadata_engine import (
    HEADERS,
    analyze_apple_music,
    analyze_deezer,
    analyze_spotify,
    embed_rich_metadata,
    prepare_cover_jpeg,
)

from .database import aura_db
from .paths import BIN_DIR, DEFAULT_DOWNLOAD_DIR, ROOT_DIR, RUNTIME_DIR

FFMPEG_EXE = BIN_DIR / "ffmpeg.exe"
HISTORY_FILE = RUNTIME_DIR / "history.json"
SETTINGS_FILE = RUNTIME_DIR / "settings.json"
COOKIES_TXT_FILE = RUNTIME_DIR / "cookies.txt"

_PREVIEW_STREAM_CACHE: dict[str, tuple[float, str, dict[str, str]]] = {}


class JobCancelledError(Exception):
    pass


def sanitize_filename(name: str) -> str:
    cleaned = re.sub(r'[<>:"/\\|?*\x00-\x1f]', "", name or "")
    cleaned = re.sub(r"\s{2,}", " ", cleaned).strip().rstrip(".")
    return cleaned[:160] or "media_output"


def load_settings() -> dict[str, Any]:
    DEFAULT_DOWNLOAD_DIR.mkdir(parents=True, exist_ok=True)
    defaults = {
        "output_dir": str(DEFAULT_DOWNLOAD_DIR),
        "save_artwork_file": False,
        "embed_lyrics": True,
        "save_lrc_file": False,
        "square_cover_for_audio": True,
        "default_mode": "audio",
        "default_audio_format": "mp3",
        "default_audio_quality": "192",
        "default_video_format": "mp4",
        "default_video_quality": "1080",
        "sample_rate": "auto",
        "channels": "2",
        "fps_limit": "60",
        "video_audio_bitrate": "256",
        "loudnorm": False,
        "subfolder_mode": "collection",
        "filename_template": "artist_title",
        "generate_m3u": True,
        "skip_existing": True,
        "max_concurrent": 2,
        "cookies_browser": "none",
        "subtitles_mode": "none",
    }
    if SETTINGS_FILE.exists():
        try:
            saved = json.loads(SETTINGS_FILE.read_text(encoding="utf-8"))
            defaults.update(saved)
        except Exception:
            pass
    return defaults


def save_settings(new_settings: dict[str, Any]) -> dict[str, Any]:
    current = load_settings()
    current.update(new_settings)
    Path(current["output_dir"]).mkdir(parents=True, exist_ok=True)
    SETTINGS_FILE.parent.mkdir(parents=True, exist_ok=True)
    SETTINGS_FILE.write_text(json.dumps(current, indent=2, ensure_ascii=False), encoding="utf-8")
    return current


def load_history() -> list[dict[str, Any]]:
    try:
        aura_db.migrate_legacy_json_if_needed()
        db_items = aura_db.list_conversions(limit=300, include_deleted_from_disk=False)
        valid = []
        for it in db_items:
            fp = it.get("file_path") or ""
            if fp and Path(fp).exists():
                valid.append(it)
            elif fp:
                # Keep permanent DB statistics intact, only flag missing local disk file
                aura_db.mark_conversion_deleted_from_disk(fp)
        return valid[:250]
    except Exception:
        pass
    if HISTORY_FILE.exists():
        try:
            items = json.loads(HISTORY_FILE.read_text(encoding="utf-8"))
            if isinstance(items, list):
                valid = [
                    it for it in items
                    if it.get("file_path") and Path(it["file_path"]).exists()
                ]
                return valid[:250]
        except Exception:
            pass
    return []


def remove_history_by_path(file_path: str) -> None:
    try:
        # Permanent DB log retains the conversion count & MB; only flag disk deletion
        aura_db.mark_conversion_deleted_from_disk(file_path)
    except Exception:
        pass
    if not HISTORY_FILE.exists():
        return
    try:
        target_norm = str(Path(file_path)).lower()
        items = json.loads(HISTORY_FILE.read_text(encoding="utf-8"))
        if isinstance(items, list):
            kept = [
                it for it in items
                if str(Path(it.get("file_path", ""))).lower() != target_norm
            ]
            HISTORY_FILE.write_text(json.dumps(kept, indent=2, ensure_ascii=False), encoding="utf-8")
    except Exception:
        pass


def append_history(entry: dict[str, Any]) -> None:
    try:
        aura_db.record_conversion(entry, deleted_from_disk=False)
    except Exception:
        pass
    # Un-exclude newly saved file from Music Player if it was previously removed
    excl_file = ROOT_DIR / ".runtime" / "player_excluded.json"
    if excl_file.exists() and entry.get("file_path"):
        try:
            target_norm = str(Path(entry["file_path"])).lower()
            excl = json.loads(excl_file.read_text(encoding="utf-8"))
            if isinstance(excl, list):
                excl = [x for x in excl if str(Path(x)).lower() != target_norm]
                excl_file.write_text(json.dumps(excl, indent=2, ensure_ascii=False), encoding="utf-8")
        except Exception:
            pass


def match_spotify_on_youtube_sync(
    artist: str,
    title: str,
    target_duration: int = 0,
    isrc: str = "",
) -> str:
    primary_artist = re.split(r",|&", artist or "", maxsplit=1)[0].strip()
    queries = []
    if isrc:
        queries.append(f'ytsearch5:"{isrc}"')
    if artist:
        queries.append(f"ytsearch8:{artist} - {title} Topic")
        queries.append(f"ytsearch8:{primary_artist} - {title} Official Audio")
    else:
        queries.append(f"ytsearch8:{title} Official Audio")

    opts = {
        "quiet": True,
        "no_warnings": True,
        "extract_flat": True,
        "skip_download": True,
    }

    avoid_words = ("live", "karaoke", "cover", "8d", "nightcore", "slowed", "reverb", "instrumental", "reaction")
    title_low = (title or "").lower()
    artist_low = (primary_artist or "").lower()

    candidates: list[tuple[float, str]] = []
    seen_ids: set[str] = set()

    with yt_dlp.YoutubeDL(opts) as ydl:
        for q in queries:
            try:
                res = ydl.extract_info(q, download=False)
                entries = res.get("entries") or []
            except Exception:
                continue

            for ent in entries:
                if not ent:
                    continue
                vid = ent.get("id") or ""
                if not vid or vid in seen_ids:
                    continue
                seen_ids.add(vid)

                c_title = (ent.get("title") or "").lower()
                c_chan = (ent.get("channel") or ent.get("uploader") or "").lower()
                c_dur = int(ent.get("duration") or 0)

                if c_dur and (c_dur < 30 or c_dur > 1800):
                    continue

                score = 0.0
                if "- topic" in c_chan:
                    score += 45.0
                elif artist_low and artist_low in c_chan:
                    score += 25.0
                if "official audio" in c_title or "provided to youtube" in (ent.get("description") or "").lower():
                    score += 22.0
                if "official video" in c_title or "music video" in c_title:
                    score -= 10.0

                clean_song = re.sub(r"[^a-z0-9\s]", "", title_low).strip()
                if clean_song and clean_song in re.sub(r"[^a-z0-9\s]", "", c_title):
                    score += 30.0
                if artist_low and (artist_low in c_title or artist_low in c_chan):
                    score += 20.0

                for w in avoid_words:
                    if w in c_title and w not in title_low:
                        score -= 40.0

                if target_duration > 0 and c_dur > 0:
                    diff = abs(c_dur - target_duration)
                    if diff <= 2:
                        score += 45.0
                    elif diff <= 5:
                        score += 30.0
                    elif diff <= 12:
                        score += 10.0
                    else:
                        score -= min(60.0, diff * 1.5)

                url = ent.get("url") or f"https://www.youtube.com/watch?v={vid}"
                if not url.startswith("http"):
                    url = f"https://www.youtube.com/watch?v={vid}"
                candidates.append((score, url))

            if candidates and max(c[0] for c in candidates) >= 115.0:
                break

    if not candidates:
        raise RuntimeError(f"Nu s-a găsit stream audio pentru '{artist} - {title}'.")

    candidates.sort(key=lambda x: x[0], reverse=True)
    return candidates[0][1]


def resolve_direct_audio_stream_sync(
    source_url: str,
    platform: str = "youtube",
    artist: str = "",
    title: str = "",
    duration: int = 0,
    isrc: str = "",
    force_refresh: bool = False,
) -> tuple[str, dict[str, str]]:
    """
    Resolves a direct playable audio URL + required HTTP headers for instant Live FX Preview
    on ANY platform (YouTube, SoundCloud, TikTok, Spotify, Deezer, Apple Music, Bandcamp, etc.).
    """
    cache_key = f"{platform}|{source_url}|{artist}|{title}"
    cached = None if force_refresh else _PREVIEW_STREAM_CACHE.get(cache_key)
    if cached and (time.time() - cached[0] < 900):
        return cached[1], cached[2]

    target = source_url
    if platform in ("spotify", "deezer", "apple_music") or any(
        d in source_url.lower() for d in ("spotify.com", "deezer.com", "music.apple.com")
    ):
        target = match_spotify_on_youtube_sync(artist, title, duration, isrc)

    cookies_browser = load_settings().get("cookies_browser") or "none"
    opts: dict[str, Any] = {
        "quiet": True,
        "no_warnings": True,
        "noplaylist": True,
        "skip_download": True,
        "format": "bestaudio[ext=m4a]/bestaudio[ext=webm]/bestaudio/best",
    }
    if COOKIES_TXT_FILE.exists() and COOKIES_TXT_FILE.stat().st_size > 20:
        opts["cookiefile"] = str(COOKIES_TXT_FILE)
    elif cookies_browser != "none":
        opts["cookiesfrombrowser"] = (cookies_browser,)

    try:
        with yt_dlp.YoutubeDL(opts) as ydl:
            info = ydl.extract_info(target, download=False)
    except Exception:
        if "cookiesfrombrowser" in opts:
            opts.pop("cookiesfrombrowser", None)
            with yt_dlp.YoutubeDL(opts) as ydl:
                info = ydl.extract_info(target, download=False)
        else:
            raise

    stream_url = info.get("url") or ""
    req_headers = dict(info.get("http_headers") or HEADERS)
    if not stream_url and info.get("formats"):
        audio_fmts = [
            f for f in info["formats"] if f.get("acodec") not in (None, "none") and f.get("url")
        ]
        if audio_fmts:
            chosen = audio_fmts[-1]
            stream_url = chosen["url"]
            req_headers = dict(chosen.get("http_headers") or req_headers)

    if not stream_url:
        raise RuntimeError("Nu s-a putut extrage stream-ul pentru previzualizare live.")

    _PREVIEW_STREAM_CACHE[cache_key] = (time.time(), stream_url, req_headers)
    return stream_url, req_headers


def _resolve_output_subfolder(
    base_dir: Path,
    subfolder_mode: str,
    meta: dict[str, Any],
    is_collection_item: bool = False,
) -> Path:
    artist = sanitize_filename(meta.get("album_artist") or meta.get("artist") or "")
    album = sanitize_filename(meta.get("collection_name") or meta.get("album") or "")
    if subfolder_mode == "artist_album" and artist:
        return base_dir / artist / (album if album else "Singles")
    if subfolder_mode == "artist" and artist:
        return base_dir / artist
    if subfolder_mode == "collection" and is_collection_item and album:
        return base_dir / album
    return base_dir


def _format_base_filename(
    template: str,
    artist: str,
    title: str,
    track_no: str,
) -> str:
    clean_t = title.strip() or "Media"
    clean_a = artist.strip()
    if template == "title_only" or not clean_a:
        return sanitize_filename(clean_t)
    if template == "index_artist_title":
        prefix = f"{int(track_no):02d}. " if track_no and track_no.isdigit() else ""
        if clean_a.lower() not in clean_t.lower():
            return sanitize_filename(f"{prefix}{clean_a} - {clean_t}")
        return sanitize_filename(f"{prefix}{clean_t}")
    # Default: artist_title
    if clean_a.lower() not in clean_t.lower():
        return sanitize_filename(f"{clean_a} - {clean_t}")
    return sanitize_filename(clean_t)


def append_to_m3u8(folder: Path, collection_title: str, track_path: Path, artist: str, title: str, duration: int) -> None:
    try:
        m3u_name = sanitize_filename(collection_title or folder.name) + ".m3u8"
        m3u_path = folder / m3u_name
        lines: list[str] = []
        if m3u_path.exists():
            lines = m3u_path.read_text(encoding="utf-8", errors="ignore").splitlines()
        else:
            lines = ["#EXTM3U"]
        rel_name = track_path.name
        if any(ln.strip() == rel_name for ln in lines):
            return
        disp = f"{artist} - {title}" if artist else title
        lines.append(f"#EXTINF:{int(duration or -1)},{disp}")
        lines.append(rel_name)
        m3u_path.write_text("\n".join(lines) + "\n", encoding="utf-8")
    except Exception:
        pass


class DownloadManager:
    def __init__(self) -> None:
        self.jobs: dict[str, dict[str, Any]] = {}
        self.subscribers: set[asyncio.Queue] = set()
        self._active_workers = 0
        self._slot_cond: Optional[asyncio.Condition] = None
        self._loop: Optional[asyncio.AbstractEventLoop] = None
        self.cancel_flags: set[str] = set()
        self.pause_flags: set[str] = set()
        self.queue_paused: bool = False
        self.active_procs: dict[str, subprocess.Popen] = {}

    def _get_slot_cond(self) -> asyncio.Condition:
        if self._slot_cond is None:
            self._slot_cond = asyncio.Condition()
        return self._slot_cond

    async def _acquire_slot(self, job_id: str = "") -> None:
        cond = self._get_slot_cond()
        async with cond:
            while True:
                if job_id and (job_id in self.cancel_flags or job_id in self.pause_flags):
                    return
                limit = max(1, min(6, int(load_settings().get("max_concurrent") or 2)))
                if not self.queue_paused and self._active_workers < limit:
                    self._active_workers += 1
                    return
                await cond.wait()

    async def _release_slot(self) -> None:
        cond = self._get_slot_cond()
        async with cond:
            self._active_workers = max(0, self._active_workers - 1)
            cond.notify_all()

    async def notify_concurrency_changed(self) -> None:
        if self._slot_cond is not None:
            async with self._slot_cond:
                self._slot_cond.notify_all()

    def set_loop(self, loop: asyncio.AbstractEventLoop) -> None:
        self._loop = loop

    def subscribe(self) -> asyncio.Queue:
        q: asyncio.Queue = asyncio.Queue()
        self.subscribers.add(q)
        return q

    def unsubscribe(self, q: asyncio.Queue) -> None:
        self.subscribers.discard(q)

    def _safe_job_payload(self, job: dict[str, Any]) -> dict[str, Any]:
        return {k: v for k, v in job.items() if not k.startswith("_")}

    def _broadcast_sync(self, job: dict[str, Any]) -> None:
        if not self._loop:
            return
        payload = self._safe_job_payload(job)
        for q in list(self.subscribers):
            self._loop.call_soon_threadsafe(q.put_nowait, payload)

    async def broadcast(self, job: dict[str, Any]) -> None:
        payload = self._safe_job_payload(job)
        for q in list(self.subscribers):
            await q.put(payload)

    def create_job(self, req: dict[str, Any]) -> dict[str, Any]:
        settings = load_settings()
        job_id = uuid.uuid4().hex[:10]
        meta = dict(req.get("metadata") or {})
        fx_norm = normalize_fx_params(req.get("audio_fx"))
        # Apply global loudnorm setting if enabled by user
        if req.get("loudnorm") or (req.get("loudnorm") is None and settings.get("loudnorm")):
            fx_norm["loudnorm"] = True
            fx_norm["enabled"] = True

        job = {
            "id": job_id,
            "status": "queued",
            "stage": "În așteptare...",
            "progress": 0.0,
            "speed": "",
            "eta": "",
            "downloaded_mb": 0.0,
            "total_mb": 0.0,
            "platform": req.get("platform") or "youtube",
            "source_url": req.get("source_url") or "",
            "mode": req.get("mode") or "audio",
            "format": (req.get("format") or "mp3").lower(),
            "quality": str(req.get("quality") or "192"),
            "sample_rate": str(req.get("sample_rate") or "auto"),
            "channels": str(req.get("channels") or "2"),
            "fps_limit": str(req.get("fps_limit") or "60"),
            "video_audio_bitrate": str(req.get("video_audio_bitrate") or "256"),
            "h264_compat": bool(req.get("h264_compat", False)),
            "embed_metadata": bool(req.get("embed_metadata", True)),
            "save_artwork_file": bool(req.get("save_artwork_file", False)),
            "square_cover": bool(req.get("square_cover", True)),
            "embed_lyrics": bool(req.get("embed_lyrics", True)),
            "save_lrc_file": bool(req.get("save_lrc_file", settings.get("save_lrc_file", False))),
            "subtitles_mode": str(req.get("subtitles_mode") or settings.get("subtitles_mode") or "none"),
            "cookies_browser": str(req.get("cookies_browser") or settings.get("cookies_browser") or "none"),
            "subfolder_mode": str(req.get("subfolder_mode") or settings.get("subfolder_mode") or "collection"),
            "filename_template": str(req.get("filename_template") or settings.get("filename_template") or "artist_title"),
            "generate_m3u": bool(req.get("generate_m3u", settings.get("generate_m3u", True))),
            "skip_existing": bool(
                req["skip_existing"] if req.get("skip_existing") is not None else settings.get("skip_existing", True)
            ),
            "is_collection_item": bool(req.get("is_collection_item", False)),
            "trim_start": float(req["trim_start"]) if req.get("trim_start") is not None else None,
            "trim_end": float(req["trim_end"]) if req.get("trim_end") is not None else None,
            "audio_fx": fx_norm,
            "output_dir": req.get("output_dir") or settings["output_dir"],
            "metadata": meta,
            "title": meta.get("title") or "Media",
            "artist": meta.get("artist") or "",
            "thumbnail": meta.get("cover_square") or meta.get("thumbnail") or "",
            "file_path": "",
            "file_name": "",
            "artwork_file_path": "",
            "file_size_mb": 0.0,
            "error": "",
            "created_at": time.time(),
            "_raw_req": dict(req),
        }
        self.jobs[job_id] = job
        asyncio.create_task(self._run_job(job_id))
        return self._safe_job_payload(job)

    async def cancel_job(self, job_id: str) -> Optional[dict[str, Any]]:
        job = self.jobs.get(job_id)
        if not job:
            return None
        if job["status"] in ("completed", "error", "cancelled"):
            return self._safe_job_payload(job)

        self.pause_flags.discard(job_id)
        self.cancel_flags.add(job_id)
        proc = self.active_procs.pop(job_id, None)
        if proc and proc.poll() is None:
            try:
                proc.kill()
            except Exception:
                pass

        job["status"] = "cancelled"
        job["stage"] = "Anulat de utilizator"
        job["speed"] = ""
        job["eta"] = ""
        await self.notify_concurrency_changed()
        await self.broadcast(job)
        return self._safe_job_payload(job)

    async def pause_job(self, job_id: str) -> Optional[dict[str, Any]]:
        job = self.jobs.get(job_id)
        if not job:
            return None
        if job["status"] not in ("queued", "preparing", "downloading", "converting"):
            return self._safe_job_payload(job)

        self.pause_flags.add(job_id)
        self.cancel_flags.add(job_id)
        proc = self.active_procs.pop(job_id, None)
        if proc and proc.poll() is None:
            try:
                proc.kill()
            except Exception:
                pass

        job["status"] = "paused"
        job["stage"] = "În pauză"
        job["speed"] = ""
        job["eta"] = ""
        await self.notify_concurrency_changed()
        await self.broadcast(job)
        return self._safe_job_payload(job)

    async def resume_job(self, job_id: str) -> Optional[dict[str, Any]]:
        job = self.jobs.get(job_id)
        if not job:
            return None
        self.pause_flags.discard(job_id)
        self.cancel_flags.discard(job_id)
        if job["status"] == "paused":
            self.queue_paused = False
            job["status"] = "queued"
            job["stage"] = "În așteptare..."
            await self.broadcast(job)
            asyncio.create_task(self._run_job(job_id))
            await self.notify_concurrency_changed()
        return self._safe_job_payload(job)

    async def pause_all_jobs(self) -> int:
        self.queue_paused = True
        active_ids = [
            jid
            for jid, j in list(self.jobs.items())
            if j.get("status") in ("queued", "preparing", "downloading", "converting")
        ]
        for jid in active_ids:
            await self.pause_job(jid)
        return len(active_ids)

    async def resume_all_jobs(self) -> int:
        self.queue_paused = False
        paused_ids = [
            jid
            for jid, j in list(self.jobs.items())
            if j.get("status") == "paused"
        ]
        for jid in paused_ids:
            await self.resume_job(jid)
        await self.notify_concurrency_changed()
        return len(paused_ids)

    def remove_job(self, job_id: str) -> bool:
        job = self.jobs.get(job_id)
        if not job:
            return False
        if job.get("status") in ("completed", "error", "cancelled", "paused"):
            self.jobs.pop(job_id, None)
            self.cancel_flags.discard(job_id)
            self.pause_flags.discard(job_id)
            return True
        return False

    async def retry_job(self, job_id: str) -> Optional[dict[str, Any]]:
        old = self.jobs.get(job_id)
        if not old:
            return None
        raw_req = dict(old.get("_raw_req") or {})
        if not raw_req:
            raw_req = {
                "platform": old["platform"],
                "source_url": old["source_url"],
                "mode": old["mode"],
                "format": old["format"],
                "quality": old["quality"],
                "metadata": old.get("metadata") or {},
                "audio_fx": old.get("audio_fx"),
            }
        # Remove old failed/cancelled card and spawn fresh job
        self.jobs.pop(job_id, None)
        self.cancel_flags.discard(job_id)
        return self.create_job(raw_req)

    async def cancel_all_jobs(self) -> int:
        active_ids = [
            jid
            for jid, j in list(self.jobs.items())
            if j.get("status") in ("queued", "preparing", "downloading", "converting")
        ]
        for jid in active_ids:
            await self.cancel_job(jid)
        return len(active_ids)

    async def retry_failed_jobs(self) -> list[dict[str, Any]]:
        failed_ids = [
            jid
            for jid, j in list(self.jobs.items())
            if j.get("status") in ("error", "cancelled")
        ]
        created: list[dict[str, Any]] = []
        for jid in failed_ids:
            j = await self.retry_job(jid)
            if j:
                created.append(j)
        return created

    def _find_existing_output(self, job: dict[str, Any], meta: dict[str, Any]) -> Optional[Path]:
        try:
            root_out_dir = Path(job["output_dir"])
            out_dir = _resolve_output_subfolder(
                root_out_dir,
                job.get("subfolder_mode", "collection"),
                meta,
                bool(job.get("is_collection_item")),
            )
            if not out_dir.exists():
                return None
            artist = (meta.get("artist") or job.get("artist") or "").strip()
            title = (meta.get("title") or job.get("title") or "Media").strip()
            fx_cfg = normalize_fx_params(job.get("audio_fx"))
            fx_suffix = (
                describe_fx_suffix(fx_cfg)
                if (fx_cfg["enabled"] and fx_cfg["preset"] != "none" or (fx_cfg["enabled"] and not fx_cfg["loudnorm"]))
                else ""
            )
            if fx_cfg["enabled"] and fx_suffix and fx_suffix != "Normalized" and fx_suffix.lower() not in title.lower():
                title_for_file = f"{title} ({fx_suffix})"
            else:
                title_for_file = title

            base_human = _format_base_filename(
                job.get("filename_template", "artist_title"),
                artist,
                title_for_file,
                str(meta.get("track_number") or ""),
            )
            mode = job["mode"]
            fmt = (job["format"] or "mp3").lower().lstrip(".")
            qual = str(job["quality"])
            q_tag = (
                f"{qual}kbps"
                if (mode == "audio" and qual.isdigit())
                else (f"{qual}p" if (mode == "video" and qual.isdigit()) else qual)
            )
            ext = f".{fmt}"
            for cand in (
                out_dir / f"{base_human}{ext}",
                out_dir / f"{base_human} [{q_tag}]{ext}",
            ):
                if cand.exists() and cand.is_file() and cand.stat().st_size > 30_000:
                    return cand
        except Exception:
            pass
        return None

    def _run_ffmpeg_checked(self, job_id: str, cmd: list[str]) -> subprocess.CompletedProcess:
        if job_id in self.cancel_flags:
            raise JobCancelledError("Anulat de utilizator")
        creationflags = subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0
        proc = subprocess.Popen(
            cmd,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
            creationflags=creationflags,
        )
        self.active_procs[job_id] = proc
        try:
            stdout, stderr = proc.communicate()
        finally:
            self.active_procs.pop(job_id, None)
        if job_id in self.cancel_flags:
            raise JobCancelledError("Anulat de utilizator")
        return subprocess.CompletedProcess(cmd, proc.returncode, stdout, stderr)

    async def _run_job(self, job_id: str) -> None:
        job = self.jobs.get(job_id)
        if not job or job_id in self.cancel_flags or job_id in self.pause_flags:
            return

        await self._acquire_slot(job_id)
        if job_id in self.pause_flags or job["status"] == "paused":
            return
        if job_id in self.cancel_flags or job["status"] == "cancelled":
            return
        try:
            if job_id in self.cancel_flags or job["status"] == "cancelled":
                return
            try:
                meta = dict(job["metadata"] or {})

                # Smart Playlist Sync: skip tracks that already exist in the target folder!
                if job.get("skip_existing", True):
                    existing = self._find_existing_output(job, meta)
                    if existing:
                        size_mb = round(existing.stat().st_size / (1024 * 1024), 2)
                        job["file_path"] = str(existing)
                        job["file_name"] = existing.name
                        job["file_size_mb"] = size_mb
                        job["progress"] = 100.0
                        job["status"] = "completed"
                        job["skipped"] = True
                        job["stage"] = "Există deja (sărit — Sync)"
                        job["eta"] = ""
                        job["speed"] = ""
                        if job.get("is_collection_item") and job.get("generate_m3u", True) and job["mode"] == "audio":
                            col_name = meta.get("collection_name") or meta.get("album") or existing.parent.name
                            append_to_m3u8(
                                existing.parent,
                                col_name,
                                existing,
                                (meta.get("artist") or job.get("artist") or "").strip(),
                                (meta.get("title") or job.get("title") or existing.stem).strip(),
                                int(meta.get("duration") or 0),
                            )
                        await self.broadcast(job)
                        return

                job["status"] = "preparing"
                job["stage"] = "Se pregătește extracția..."
                job["progress"] = 3.0
                await self.broadcast(job)

                target_url = job["source_url"]
                plat = job["platform"]
                is_local = plat == "local" or (not target_url.startswith("http") and Path(target_url).exists())

                jpeg_bytes: Optional[bytes] = None

                if is_local:
                    src_local = Path(target_url)
                    if not src_local.exists():
                        raise RuntimeError(f"Fișierul local nu mai există: {target_url}")
                    _, existing_cover = await asyncio.to_thread(extract_existing_metadata_and_cover, src_local)
                    if existing_cover:
                        jpeg_bytes = await asyncio.to_thread(
                            prepare_cover_jpeg,
                            existing_cover,
                            job["mode"] == "audio" and job["square_cover"],
                        )
                elif plat in ("spotify", "deezer", "apple_music") or any(
                    d in target_url.lower() for d in ("spotify.com", "deezer.com", "music.apple.com")
                ):
                    if not meta.get("album") or not meta.get("isrc"):
                        try:
                            if plat == "spotify" or "spotify.com" in target_url:
                                full_info = await analyze_spotify(target_url)
                            elif plat == "deezer" or "deezer.com" in target_url:
                                full_info = await analyze_deezer(target_url)
                            else:
                                full_info = await analyze_apple_music(target_url)
                            if full_info.get("content_type") == "track":
                                for k, v in full_info.items():
                                    if v and not meta.get(k):
                                        meta[k] = v
                                if full_info.get("cover_square"):
                                    meta["cover_square"] = full_info["cover_square"]
                                    job["thumbnail"] = full_info["cover_square"]
                        except Exception:
                            pass

                    if job_id in self.cancel_flags:
                        raise JobCancelledError("Anulat de utilizator")

                    job["stage"] = f"Se potrivește piesa {plat.replace('_', ' ').title()}..."
                    job["progress"] = 8.0
                    await self.broadcast(job)

                    target_url = await asyncio.to_thread(
                        match_spotify_on_youtube_sync,
                        meta.get("artist") or job["artist"],
                        meta.get("title") or job["title"],
                        int(meta.get("duration") or 0),
                        meta.get("isrc") or "",
                    )

                cover_url = (
                    (meta.get("cover_square") or meta.get("thumbnail"))
                    if (job["mode"] == "audio" and job["square_cover"])
                    else (meta.get("cover_wide") or meta.get("thumbnail") or meta.get("cover_square"))
                )
                if not jpeg_bytes and cover_url and cover_url.startswith("http") and (
                    job["embed_metadata"] or job["save_artwork_file"]
                ):
                    try:
                        async with httpx.AsyncClient(headers=HEADERS, follow_redirects=True) as client:
                            img_r = await client.get(cover_url, timeout=10.0)
                            if img_r.status_code == 200 and img_r.content:
                                jpeg_bytes = await asyncio.to_thread(
                                    prepare_cover_jpeg,
                                    img_r.content,
                                    job["mode"] == "audio" and job["square_cover"],
                                )
                    except Exception:
                        jpeg_bytes = None

                if job_id in self.cancel_flags:
                    raise JobCancelledError("Anulat de utilizator")

                final_path = await asyncio.to_thread(
                    self._download_and_convert_sync,
                    job,
                    target_url,
                    meta,
                    jpeg_bytes,
                    is_local,
                )

                size_mb = round(final_path.stat().st_size / (1024 * 1024), 2) if final_path.exists() else 0.0
                job["file_path"] = str(final_path)
                job["file_name"] = final_path.name
                job["file_size_mb"] = size_mb
                job["progress"] = 100.0
                job["status"] = "completed"
                job["stage"] = "Finalizat complet!"
                job["eta"] = ""
                job["speed"] = ""
                await self.broadcast(job)

                append_history(
                    {
                        "id": job["id"],
                        "title": meta.get("title") or job["title"],
                        "artist": meta.get("artist") or job["artist"],
                        "album": meta.get("album") or "",
                        "duration": int(meta.get("duration") or 0),
                        "platform": job["platform"],
                        "mode": job["mode"],
                        "format": job["format"].upper(),
                        "quality": job["quality"],
                        "thumbnail": job["thumbnail"],
                        "file_path": str(final_path),
                        "file_name": final_path.name,
                        "artwork_file_path": job.get("artwork_file_path") or "",
                        "file_size_mb": size_mb,
                        "timestamp": time.time(),
                    }
                )
                try:
                    from .achievements_engine import achievements_engine
                    afx = job.get("audio_fx") or {}
                    has_loudnorm = bool(afx.get("loudnorm") or job.get("loudnorm"))
                    has_creative_fx = bool(
                        afx.get("enabled")
                        and (
                            float(afx.get("reverb") or 0) > 0
                            or abs(float(afx.get("speed") or 1.0) - 1.0) > 0.01
                            or float(afx.get("bass_boost") or 0) > 0
                            or float(afx.get("pan_8d") or 0) > 0
                            or float(afx.get("muffled") or 0) > 0
                            or float(afx.get("vinyl_crackle") or 0) > 0
                            or (afx.get("pitch_enabled") and abs(float(afx.get("pitch_semitones") or 0)) > 0.1)
                        )
                    )
                    is_trimmed = bool(
                        (job.get("trim_start") is not None and float(job["trim_start"]) > 0.2)
                        or (job.get("trim_end") is not None and float(job["trim_end"]) > 0)
                    )
                    achievements_engine.record_event(
                        "download_completed",
                        {
                            "format": job["format"],
                            "quality": job["quality"],
                            "platform": job["platform"],
                            "mode": job["mode"],
                            "file_size_mb": size_mb,
                            "loudnorm": has_loudnorm,
                            "embed_lyrics": bool(job.get("embed_lyrics", True)),
                            "trimmed": is_trimmed,
                            "has_fx": has_creative_fx,
                        },
                    )
                except Exception:
                    pass
            except JobCancelledError:
                if job_id in self.pause_flags:
                    job["status"] = "paused"
                    job["stage"] = "În pauză"
                else:
                    job["status"] = "cancelled"
                    job["stage"] = "Anulat de utilizator"
                job["speed"] = ""
                job["eta"] = ""
                await self.broadcast(job)
            except Exception as exc:
                if job_id in self.pause_flags:
                    job["status"] = "paused"
                    job["stage"] = "În pauză"
                elif job_id in self.cancel_flags:
                    job["status"] = "cancelled"
                    job["stage"] = "Anulat de utilizator"
                else:
                    job["status"] = "error"
                    job["stage"] = "Eroare la conversie"
                    job["error"] = str(exc)
                await self.broadcast(job)
            finally:
                self.cancel_flags.discard(job_id)
        finally:
            await self._release_slot()

    def _cleanup_temp_files(self, out_dir: Path, temp_stem: str) -> None:
        for f in out_dir.glob(f"{temp_stem}*"):
            try:
                f.unlink(missing_ok=True)
            except Exception:
                pass

    def _download_and_convert_sync(
        self,
        job: dict[str, Any],
        target_url: str,
        meta: dict[str, Any],
        jpeg_bytes: Optional[bytes],
        is_local: bool = False,
    ) -> Path:
        job_id = job["id"]
        root_out_dir = Path(job["output_dir"])
        out_dir = _resolve_output_subfolder(
            root_out_dir,
            job.get("subfolder_mode", "collection"),
            meta,
            bool(job.get("is_collection_item")),
        )
        out_dir.mkdir(parents=True, exist_ok=True)

        artist = (meta.get("artist") or "").strip()
        title = (meta.get("title") or job["title"] or "Media").strip()
        fx_cfg = normalize_fx_params(job.get("audio_fx"))
        fx_suffix = describe_fx_suffix(fx_cfg) if (fx_cfg["enabled"] and fx_cfg["preset"] != "none" or (fx_cfg["enabled"] and not fx_cfg["loudnorm"])) else ""
        if fx_cfg["enabled"] and fx_suffix and fx_suffix != "Normalized" and fx_suffix.lower() not in title.lower():
            title_for_file = f"{title} ({fx_suffix})"
            meta = dict(meta)
            meta["title"] = title_for_file
        else:
            title_for_file = title

        base_human = _format_base_filename(
            job.get("filename_template", "artist_title"),
            artist,
            title_for_file,
            str(meta.get("track_number") or ""),
        )

        temp_stem = f".tmp_{job_id}"
        raw_outtmpl = str(out_dir / f"{temp_stem}_raw.%(ext)s")

        mode = job["mode"]
        fmt = job["format"]
        qual = str(job["quality"])
        sample_rate = str(job.get("sample_rate") or "auto")
        channels = str(job.get("channels") or "2")
        fps_limit = str(job.get("fps_limit") or "60")
        v_abr = str(job.get("video_audio_bitrate") or "256")
        if v_abr not in ("96", "128", "192", "256", "320"):
            v_abr = "256"

        try:
            if is_local:
                raw_input = Path(target_url)
                job["status"] = "converting"
                job["stage"] = f"Conversie locală la {fmt.upper()} ({qual})..."
                job["progress"] = 45.0
                self._broadcast_sync(job)

                if mode == "audio":
                    target_ext = f".{fmt}"
                    converted_temp = out_dir / f"{temp_stem}_out{target_ext}"
                    ff_cmd = self._build_audio_ffmpeg_cmd(
                        raw_input, converted_temp, fmt, qual, sample_rate, channels, fx_cfg, job
                    )
                    proc = self._run_ffmpeg_checked(job_id, ff_cmd)
                    if proc.returncode != 0 or not converted_temp.exists():
                        raise RuntimeError(f"FFmpeg eroare: {(proc.stderr or '')[-240:]}")
                    temp_file = converted_temp
                    actual_ext = target_ext
                else:
                    container = fmt if fmt in ("mp4", "mkv", "webm") else "mp4"
                    actual_ext = f".{container}"
                    converted_temp = out_dir / f"{temp_stem}_out{actual_ext}"
                    v_codec = "libvpx-vp9" if container == "webm" else "libx264"
                    vf_parts = []
                    if qual.isdigit():
                        vf_parts.append(f"scale=-2:'min(ih,{int(qual)})'")
                    if fps_limit == "30":
                        vf_parts.append("fps=fps='min(source_fps,30)'")

                    v_trim_args: list[str] = []
                    vt_s = job.get("trim_start")
                    vt_e = job.get("trim_end")
                    if isinstance(vt_s, (int, float)) and vt_s > 0.05:
                        v_trim_args += ["-ss", f"{float(vt_s):.3f}"]
                    if isinstance(vt_e, (int, float)) and vt_e > 0.1 and (not vt_s or vt_e > vt_s + 0.2):
                        v_trim_args += ["-to", f"{float(vt_e):.3f}"]

                    if fx_cfg["enabled"]:
                        extra_in, filter_args = build_ffmpeg_fx_args(fx_cfg, target_sr=48000, channels=2)
                        raw_fc = filter_args[1]
                        if abs(fx_cfg["speed"] - 1.0) >= 0.01:
                            vf_parts.append(f"setpts={1.0 / fx_cfg['speed']:.5f}*PTS")
                        v_chain = ",".join(vf_parts) if vf_parts else "null"
                        combined_fc = f"[0:v]{v_chain}[outv];{raw_fc}"
                        v_cmd = (
                            [str(FFMPEG_EXE), "-y"] + v_trim_args + ["-i", str(raw_input)]
                            + extra_in
                            + ["-filter_complex", combined_fc, "-map", "[outv]", "-map", "[outa]"]
                            + ["-c:v", v_codec, "-preset", "veryfast", "-crf", "20"]
                            + (
                                ["-c:a", "libopus", "-b:a", f"{v_abr}k"]
                                if container == "webm"
                                else ["-c:a", "aac", "-b:a", f"{v_abr}k", "-movflags", "+faststart"]
                            )
                            + [str(converted_temp)]
                        )
                    else:
                        v_cmd = [str(FFMPEG_EXE), "-y"] + v_trim_args + ["-i", str(raw_input)]
                        if vf_parts or v_trim_args:
                            if vf_parts:
                                v_cmd += ["-vf", ",".join(vf_parts)]
                            v_cmd += ["-c:v", v_codec, "-preset", "veryfast", "-crf", "20"]
                        elif container == raw_input.suffix.lower().lstrip(".") and not job.get("h264_compat"):
                            v_cmd += ["-c:v", "copy"]
                        else:
                            v_cmd += ["-c:v", v_codec, "-preset", "veryfast", "-crf", "20"]
                        v_cmd += (
                            ["-c:a", "libopus", "-b:a", f"{v_abr}k"]
                            if container == "webm"
                            else ["-c:a", "aac", "-b:a", f"{v_abr}k"] + (["-movflags", "+faststart"] if container == "mp4" else [])
                        )
                        v_cmd.append(str(converted_temp))

                    proc = self._run_ffmpeg_checked(job_id, v_cmd)
                    if proc.returncode != 0 or not converted_temp.exists():
                        raise RuntimeError(f"FFmpeg video eroare: {(proc.stderr or '')[-240:]}")
                    temp_file = converted_temp
            else:
                # Online Download via yt-dlp
                last_emit = 0.0

                def progress_hook(d: dict[str, Any]) -> None:
                    nonlocal last_emit
                    if job_id in self.cancel_flags:
                        raise JobCancelledError("Anulat de utilizator")
                    now = time.monotonic()
                    status = d.get("status")
                    if status == "downloading":
                        if now - last_emit < 0.12:
                            return
                        last_emit = now
                        downloaded = d.get("downloaded_bytes") or 0
                        total = d.get("total_bytes") or d.get("total_bytes_estimate") or 0
                        spd = d.get("speed") or 0
                        eta_s = d.get("eta")

                        pct = (downloaded / total * 78.0 + 8.0) if total else min(82.0, job["progress"] + 2.0)
                        job["status"] = "downloading"
                        job["stage"] = "Se descarcă stream-ul..."
                        job["progress"] = round(min(86.0, max(job["progress"], pct)), 1)
                        job["downloaded_mb"] = round(downloaded / (1024 * 1024), 2)
                        job["total_mb"] = round(total / (1024 * 1024), 2) if total else 0.0
                        job["speed"] = f"{spd / (1024 * 1024):.1f} MB/s" if spd else ""
                        if isinstance(eta_s, (int, float)) and eta_s >= 0:
                            mins, secs = divmod(int(eta_s), 60)
                            job["eta"] = f"{mins}:{secs:02d}" if mins else f"{secs}s"
                        self._broadcast_sync(job)

                    elif status == "finished":
                        job["status"] = "converting"
                        job["stage"] = f"Se convertește la {fmt.upper()} ({qual})..."
                        job["progress"] = 89.0
                        job["speed"] = ""
                        job["eta"] = ""
                        self._broadcast_sync(job)

                ydl_opts: dict[str, Any] = {
                    "quiet": True,
                    "no_warnings": True,
                    "noplaylist": True,
                    "ffmpeg_location": str(BIN_DIR),
                    "outtmpl": raw_outtmpl,
                    "progress_hooks": [progress_hook],
                    "concurrent_fragment_downloads": 4,
                    "retries": 5,
                }
                cookies_browser = job.get("cookies_browser") or "none"
                if COOKIES_TXT_FILE.exists() and COOKIES_TXT_FILE.stat().st_size > 20:
                    ydl_opts["cookiefile"] = str(COOKIES_TXT_FILE)
                elif cookies_browser != "none":
                    ydl_opts["cookiesfrombrowser"] = (cookies_browser,)

                def _ydl_download_with_cookie_fallback(opts_dict: dict[str, Any]) -> None:
                    try:
                        with yt_dlp.YoutubeDL(opts_dict) as ydl:
                            ydl.download([target_url])
                    except JobCancelledError:
                        raise
                    except Exception as e:
                        if "cookiesfrombrowser" in opts_dict and ("cookie" in str(e).lower() or "database" in str(e).lower() or "permission" in str(e).lower()):
                            clean_opts = dict(opts_dict)
                            clean_opts.pop("cookiesfrombrowser", None)
                            with yt_dlp.YoutubeDL(clean_opts) as ydl:
                                ydl.download([target_url])
                        else:
                            raise

                if mode == "audio":
                    ydl_opts["format"] = "bestaudio/best"
                    _ydl_download_with_cookie_fallback(ydl_opts)

                    raw_files = sorted(out_dir.glob(f"{temp_stem}_raw.*"), key=lambda p: p.stat().st_mtime, reverse=True)
                    if not raw_files:
                        raise RuntimeError("Stream-ul audio brut nu a putut fi descărcat.")
                    raw_input = raw_files[0]

                    target_ext = f".{fmt}"
                    converted_temp = out_dir / f"{temp_stem}_out{target_ext}"
                    ff_cmd = self._build_audio_ffmpeg_cmd(
                        raw_input, converted_temp, fmt, qual, sample_rate, channels, fx_cfg, job
                    )
                    proc = self._run_ffmpeg_checked(job_id, ff_cmd)
                    for rf in raw_files:
                        rf.unlink(missing_ok=True)
                    if proc.returncode != 0 or not converted_temp.exists():
                        raise RuntimeError(f"FFmpeg eroare: {(proc.stderr or '')[-240:]}")

                    temp_file = converted_temp
                    actual_ext = target_ext
                else:
                    container = fmt if fmt in ("mp4", "mkv", "webm") else "mp4"
                    h_clause = f"[height<={int(qual)}]" if qual.isdigit() else ""
                    fps_clause = "[fps<=30]" if fps_limit == "30" else ""

                    if container == "webm":
                        ydl_opts["format"] = (
                            f"bestvideo{h_clause}{fps_clause}[ext=webm]+bestaudio[ext=webm]/"
                            f"bestvideo{h_clause}{fps_clause}+bestaudio/best{h_clause}/best"
                        )
                    elif job.get("h264_compat") and container == "mp4":
                        ydl_opts["format"] = (
                            f"bestvideo{h_clause}{fps_clause}[vcodec^=avc1]+bestaudio[acodec^=mp4a]/"
                            f"bestvideo{h_clause}{fps_clause}[vcodec^=avc1]+bestaudio/"
                            f"bestvideo{h_clause}{fps_clause}+bestaudio/best{h_clause}/best"
                        )
                    else:
                        ydl_opts["format"] = (
                            f"bestvideo{h_clause}{fps_clause}+bestaudio[acodec^=mp4a]/"
                            f"bestvideo{h_clause}{fps_clause}+bestaudio/"
                            f"best{h_clause}{fps_clause}/best{h_clause}/best"
                        )

                    ydl_opts["merge_output_format"] = container
                    if container == "mp4":
                        ydl_opts["postprocessor_args"] = {
                            "merger": ["-c:v", "copy", "-c:a", "aac", "-b:a", f"{v_abr}k", "-movflags", "+faststart"]
                        }

                    # Video Subtitles Support
                    sub_mode = job.get("subtitles_mode") or "none"
                    if sub_mode != "none":
                        ydl_opts["writesubtitles"] = True
                        ydl_opts["writeautomaticsub"] = True
                        ydl_opts["subtitleslangs"] = ["ro", "en"] if "ro" in sub_mode else ["en"]
                        ydl_opts["subtitlesformat"] = "srt/vtt/best"
                        if sub_mode.startswith("embed") and container in ("mp4", "mkv"):
                            ydl_opts.setdefault("postprocessors", []).append(
                                {"key": "FFmpegEmbedSubtitle", "already_have_subtitle": sub_mode == "srt_ro_en"}
                            )

                    _ydl_download_with_cookie_fallback(ydl_opts)

                    all_produced = sorted(
                        [p for p in out_dir.glob(f"{temp_stem}_raw.*") if p.suffix.lower() not in (".vtt", ".srt", ".ass")],
                        key=lambda p: p.stat().st_mtime,
                        reverse=True,
                    )
                    if not all_produced:
                        raise RuntimeError("Fișierul video nu a fost generat.")
                    temp_file = all_produced[0]
                    actual_ext = temp_file.suffix.lower() or f".{container}"
                    for extra in all_produced[1:]:
                        extra.unlink(missing_ok=True)

                    # Move any external .srt/.vtt subtitle files if srt mode requested
                    for sub_f in out_dir.glob(f"{temp_stem}_raw.*.srt"):
                        lang_part = sub_f.name.replace(f"{temp_stem}_raw", "")
                        if sub_mode == "srt_ro_en":
                            sub_f.replace(out_dir / f"{base_human}{lang_part}")
                        else:
                            sub_f.unlink(missing_ok=True)
                    for vtt_f in out_dir.glob(f"{temp_stem}_raw.*.vtt"):
                        if sub_mode == "srt_ro_en":
                            lang_part = vtt_f.name.replace(f"{temp_stem}_raw", "")
                            vtt_f.replace(out_dir / f"{base_human}{lang_part}")
                        else:
                            vtt_f.unlink(missing_ok=True)

                    if fx_cfg["enabled"]:
                        fx_v_suffix = describe_fx_suffix(fx_cfg)
                        job["stage"] = f"Se aplică efectele ({fx_v_suffix}) pe video..."
                        job["progress"] = 92.0
                        self._broadcast_sync(job)

                        fx_vid_out = out_dir / f"{temp_stem}_fx{actual_ext}"
                        extra_in, filter_args = build_ffmpeg_fx_args(fx_cfg, target_sr=48000, channels=2)
                        if abs(fx_cfg["speed"] - 1.0) >= 0.01:
                            pts_mult = 1.0 / fx_cfg["speed"]
                            raw_fc = filter_args[1]
                            combined_fc = f"[0:v]setpts={pts_mult:.5f}*PTS[outv];{raw_fc}"
                            v_codec = "libvpx-vp9" if actual_ext == ".webm" else "libx264"
                            v_cmd = (
                                [str(FFMPEG_EXE), "-y", "-i", str(temp_file)]
                                + extra_in
                                + ["-filter_complex", combined_fc, "-map", "[outv]", "-map", "[outa]"]
                                + ["-c:v", v_codec, "-preset", "veryfast", "-crf", "20"]
                                + (
                                    ["-c:a", "libopus", "-b:a", f"{v_abr}k"]
                                    if actual_ext == ".webm"
                                    else ["-c:a", "aac", "-b:a", f"{v_abr}k", "-movflags", "+faststart"]
                                )
                                + [str(fx_vid_out)]
                            )
                        else:
                            v_cmd = (
                                [str(FFMPEG_EXE), "-y", "-i", str(temp_file)]
                                + extra_in
                                + filter_args
                                + ["-map", "0:v:0", "-c:v", "copy"]
                                + (
                                    ["-c:a", "libopus", "-b:a", f"{v_abr}k"]
                                    if actual_ext == ".webm"
                                    else ["-c:a", "aac", "-b:a", f"{v_abr}k", "-movflags", "+faststart"]
                                )
                                + [str(fx_vid_out)]
                            )
                        pr_v = self._run_ffmpeg_checked(job_id, v_cmd)
                        if pr_v.returncode == 0 and fx_vid_out.exists():
                            temp_file.unlink(missing_ok=True)
                            temp_file = fx_vid_out

            q_tag = (
                f"{qual}kbps"
                if (mode == "audio" and qual.isdigit())
                else (f"{qual}p" if (mode == "video" and qual.isdigit()) else qual)
            )
            final_path = out_dir / f"{base_human} [{q_tag}]{actual_ext}"
            if not final_path.exists():
                clean_candidate = out_dir / f"{base_human}{actual_ext}"
                if not clean_candidate.exists():
                    final_path = clean_candidate

            counter = 2
            while final_path.exists():
                final_path = out_dir / f"{base_human} [{q_tag}] ({counter}){actual_ext}"
                counter += 1

            temp_file.replace(final_path)

            if job.get("embed_metadata", True):
                job["stage"] = "Se scriu Artwork-ul HD, Versurile & Detaliile..."
                job["progress"] = 96.0
                self._broadcast_sync(job)

                meta_to_write = dict(meta)
                if not job.get("embed_lyrics", True):
                    meta_to_write["lyrics_plain"] = ""
                    meta_to_write["lyrics_synced"] = ""
                try:
                    embed_rich_metadata(
                        final_path,
                        meta_to_write,
                        jpeg_bytes=jpeg_bytes,
                        save_lrc_file=bool(job.get("save_lrc_file", False)),
                    )
                except Exception:
                    pass

            if job.get("save_artwork_file") and jpeg_bytes:
                art_path = final_path.with_name(f"{final_path.stem} (Artwork HD).jpg")
                art_path.write_bytes(jpeg_bytes)
                job["artwork_file_path"] = str(art_path)

            if job.get("is_collection_item") and job.get("generate_m3u", True) and mode == "audio":
                col_name = meta.get("collection_name") or meta.get("album") or out_dir.name
                append_to_m3u8(out_dir, col_name, final_path, artist, title_for_file, int(meta.get("duration") or 0))

            return final_path
        except Exception:
            self._cleanup_temp_files(out_dir, temp_stem)
            raise

    def _build_audio_ffmpeg_cmd(
        self,
        raw_input: Path,
        converted_temp: Path,
        fmt: str,
        qual: str,
        sample_rate: str,
        channels: str,
        fx_cfg: dict[str, Any],
        job: dict[str, Any],
    ) -> list[str]:
        trim_in_args: list[str] = []
        t_start = job.get("trim_start")
        t_end = job.get("trim_end")
        if isinstance(t_start, (int, float)) and t_start > 0.05:
            trim_in_args += ["-ss", f"{float(t_start):.3f}"]
        if isinstance(t_end, (int, float)) and t_end > 0.1 and (not t_start or t_end > t_start + 0.2):
            trim_in_args += ["-to", f"{float(t_end):.3f}"]

        if fx_cfg["enabled"]:
            fx_suffix = describe_fx_suffix(fx_cfg)
            job["stage"] = f"Se aplică DSP ({fx_suffix}) + {fmt.upper()}..."
            job["progress"] = 92.0
            self._broadcast_sync(job)
            sr_int = int(sample_rate) if sample_rate in ("32000", "44100", "48000") else (
                44100 if (fmt in ("flac", "wav") and qual == "16bit") else 48000
            )
            ch_int = 1 if channels == "1" else 2
            extra_in, filter_args = build_ffmpeg_fx_args(fx_cfg, target_sr=sr_int, channels=ch_int)
            ff_cmd = [str(FFMPEG_EXE), "-y"] + trim_in_args + ["-i", str(raw_input)] + extra_in + filter_args + ["-vn"]
        else:
            ff_cmd = [str(FFMPEG_EXE), "-y"] + trim_in_args + ["-i", str(raw_input), "-vn"]
            if sample_rate in ("32000", "44100", "48000"):
                ff_cmd += ["-ar", sample_rate]
            if channels in ("1", "2"):
                ff_cmd += ["-ac", channels]

        if fmt == "mp3":
            ff_cmd += ["-c:a", "libmp3lame"]
            if qual.upper() == "V0":
                ff_cmd += ["-q:a", "0"]
            else:
                br = qual if qual in ("64", "96", "128", "160", "192", "256", "320") else "192"
                ff_cmd += ["-b:a", f"{br}k"]
        elif fmt == "m4a":
            br = qual if qual in ("64", "96", "128", "160", "192", "256", "320") else "256"
            ff_cmd += ["-c:a", "aac", "-b:a", f"{br}k"]
        elif fmt == "opus":
            br = qual if qual in ("64", "96", "128", "160", "192", "256", "320") else "160"
            ff_cmd += ["-c:a", "libopus", "-b:a", f"{br}k"]
        elif fmt == "ogg":
            ff_cmd += ["-c:a", "libvorbis"]
            if qual.upper() == "V0":
                ff_cmd += ["-q:a", "8"]
            else:
                br = qual if qual in ("64", "96", "128", "160", "192", "256", "320") else "192"
                ff_cmd += ["-b:a", f"{br}k"]
        elif fmt == "flac":
            ff_cmd += ["-c:a", "flac", "-compression_level", "8"]
            if qual == "16bit":
                ff_cmd += ["-sample_fmt", "s16"]
                if sample_rate == "auto" and not fx_cfg["enabled"]:
                    ff_cmd += ["-ar", "44100"]
            elif qual == "24bit":
                ff_cmd += ["-sample_fmt", "s32"]
                if sample_rate == "auto" and not fx_cfg["enabled"]:
                    ff_cmd += ["-ar", "48000"]
        elif fmt == "wav":
            if qual == "24bit":
                ff_cmd += ["-c:a", "pcm_s24le"]
                if sample_rate == "auto" and not fx_cfg["enabled"]:
                    ff_cmd += ["-ar", "48000"]
            else:
                ff_cmd += ["-c:a", "pcm_s16le"]
                if sample_rate == "auto" and not fx_cfg["enabled"]:
                    ff_cmd += ["-ar", "44100"]

        ff_cmd.append(str(converted_temp))
        return ff_cmd


manager = DownloadManager()
