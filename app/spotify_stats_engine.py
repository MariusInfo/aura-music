from __future__ import annotations

import asyncio
import datetime
import json
import os
import threading
import time
from collections import Counter, defaultdict
from pathlib import Path
from typing import Any, Optional

import httpx

from .database import aura_db, is_same_spotify_play, norm_artist_name
from .paths import RUNTIME_DIR

SPOTIFY_STATS_FILE = RUNTIME_DIR / "spotify_stats.json"

RO_MONTHS = [
    "",
    "Ianuarie",
    "Februarie",
    "Martie",
    "Aprilie",
    "Mai",
    "Iunie",
    "Iulie",
    "August",
    "Septembrie",
    "Octombrie",
    "Noiembrie",
    "Decembrie",
]
RO_MONTHS_SHORT = ["", "Ian", "Feb", "Mar", "Apr", "Mai", "Iun", "Iul", "Aug", "Sep", "Oct", "Noi", "Dec"]
RO_DAYS_FULL = ["Luni", "Marți", "Miercuri", "Joi", "Vineri", "Sâmbătă", "Duminică"]
RO_DAYS_SHORT = ["Lun", "Mar", "Mie", "Joi", "Vin", "Sâm", "Dum"]


def _parse_iso_ts(iso_str: str) -> Optional[float]:
    if not iso_str:
        return None
    try:
        s = iso_str.strip()
        if s.endswith("Z"):
            s = s[:-1] + "+00:00"
        dt = datetime.datetime.fromisoformat(s)
        return dt.timestamp()
    except Exception:
        return None


def _local_dt(ts: float) -> datetime.datetime:
    return datetime.datetime.fromtimestamp(ts)


def _iso_week_key(d: datetime.date) -> str:
    iso = d.isocalendar()
    return f"{iso.year}-W{iso.week:02d}"


def _week_bounds_from_key(week_key: str) -> tuple[datetime.date, datetime.date]:
    try:
        parts = week_key.split("-W")
        yr = int(parts[0])
        wk = int(parts[1])
        start = datetime.date.fromisocalendar(yr, wk, 1)
        end = start + datetime.timedelta(days=6)
        return start, end
    except Exception:
        today = datetime.date.today()
        start = today - datetime.timedelta(days=today.weekday())
        return start, start + datetime.timedelta(days=6)


def _month_bounds_from_key(month_key: str) -> tuple[datetime.date, datetime.date]:
    try:
        yr_s, mo_s = month_key.split("-")
        yr, mo = int(yr_s), int(mo_s)
        start = datetime.date(yr, mo, 1)
        if mo == 12:
            end = datetime.date(yr, 12, 31)
        else:
            end = datetime.date(yr, mo + 1, 1) - datetime.timedelta(days=1)
        return start, end
    except Exception:
        today = datetime.date.today()
        start = datetime.date(today.year, today.month, 1)
        if today.month == 12:
            end = datetime.date(today.year, 12, 31)
        else:
            end = datetime.date(today.year, today.month + 1, 1) - datetime.timedelta(days=1)
        return start, end


def _format_week_range(start: datetime.date, end: datetime.date) -> str:
    if start.month == end.month:
        return f"{start.day}–{end.day} {RO_MONTHS_SHORT[start.month]} {end.year}"
    return f"{start.day} {RO_MONTHS_SHORT[start.month]} – {end.day} {RO_MONTHS_SHORT[end.month]} {end.year}"


def _format_month_label(month_key: str) -> str:
    try:
        yr_s, mo_s = month_key.split("-")
        return f"{RO_MONTHS[int(mo_s)]} {int(yr_s)}"
    except Exception:
        today = datetime.date.today()
        return f"{RO_MONTHS[today.month]} {today.year}"


def _sanitize_archived_top_artists(doc: dict[str, Any]) -> dict[str, Any]:
    """Defensively deduplicate top_artists inside historical archived snapshots."""
    raw_list = doc.get("top_artists")
    if not isinstance(raw_list, list) or len(raw_list) < 2:
        return doc
    seen: dict[str, dict[str, Any]] = {}
    cleaned: list[dict[str, Any]] = []
    changed = False
    for a in raw_list:
        if not isinstance(a, dict):
            continue
        nk = norm_artist_name(a.get("name") or "") or str(a.get("id") or "")
        if not nk:
            continue
        if nk not in seen:
            item = dict(a)
            seen[nk] = item
            cleaned.append(item)
        else:
            changed = True
            ex = seen[nk]
            if not ex.get("id") and a.get("id"):
                ex["id"] = a["id"]
            if not ex.get("avatar") and a.get("avatar"):
                ex["avatar"] = a["avatar"]
            if not ex.get("genres") and a.get("genres"):
                ex["genres"] = a["genres"]
            if int(a.get("minutes") or 0) > int(ex.get("minutes") or 0):
                ex["minutes"] = a["minutes"]
            if int(a.get("plays") or 0) > int(ex.get("plays") or 0):
                ex["plays"] = a["plays"]
    if changed:
        cleaned.sort(key=lambda x: (int(x.get("minutes") or 0), int(x.get("plays") or 0)), reverse=True)
        for i, a in enumerate(cleaned, start=1):
            a["rank"] = i
        doc["top_artists"] = cleaned
        if cleaned:
            doc["top_artist"] = cleaned[0]
    return doc


def _default_stats_store() -> dict[str, Any]:
    return {
        "version": 1,
        "user_id": "",
        "last_sync_at": 0.0,
        "events": [],  # chronological list of Spotify-only play events (up to 15,000)
        "artists_cache": {},  # artist_id -> {id, name, avatar, genres, popularity}
        "spotify_top_cache": {
            "updated_at": 0.0,
            "short_term_artists": [],
            "short_term_tracks": [],
            "medium_term_artists": [],
            "medium_term_tracks": [],
            "long_term_artists": [],
            "long_term_tracks": [],
        },
    }


class SpotifyStatsEngine:
    """Dedicated Spotify-only Listening Stats (Weekly Mobile Report + Monthly Spotify Wrapped)."""

    def __init__(self, path: Path = SPOTIFY_STATS_FILE) -> None:
        self.path = path
        self._use_db = (path == SPOTIFY_STATS_FILE)
        self._lock = threading.RLock()
        self._sync_lock = asyncio.Lock()
        self._dynamic_cache: dict[str, tuple[float, dict[str, Any]]] = {}
        self._data: dict[str, Any] = _default_stats_store()
        self._load()

    def _load(self) -> None:
        with self._lock:
            base = _default_stats_store()
            if self._use_db:
                try:
                    aura_db.migrate_legacy_json_if_needed()
                    if not aura_db.get_meta("spotify_plays_dedup_v2"):
                        aura_db.cleanup_duplicate_spotify_plays()
                        aura_db.set_meta("spotify_plays_dedup_v2", True)
                    base["events"] = aura_db.load_spotify_plays(limit=15000)
                    base["artists_cache"] = aura_db.load_spotify_artists_cache()
                    top_cache, last_sync, sp_uid = aura_db.load_spotify_top_cache()
                    base["last_sync_at"] = last_sync
                    base["user_id"] = sp_uid
                    if isinstance(top_cache, dict):
                        base["spotify_top_cache"].update(top_cache)
                except Exception:
                    pass
            elif self.path.exists():
                try:
                    raw = json.loads(self.path.read_text(encoding="utf-8"))
                    if isinstance(raw, dict):
                        base["user_id"] = str(raw.get("user_id") or "")
                        base["last_sync_at"] = float(raw.get("last_sync_at") or 0.0)
                        if isinstance(raw.get("events"), list):
                            base["events"] = raw["events"][-15000:]
                        if isinstance(raw.get("artists_cache"), dict):
                            base["artists_cache"] = raw["artists_cache"]
                        if isinstance(raw.get("spotify_top_cache"), dict):
                            base["spotify_top_cache"].update(raw["spotify_top_cache"])
                except Exception:
                    pass
            self._data = base
            if self._use_db and self._data["events"]:
                try:
                    snap_flag = f"spotify_snaps_clean_v2:{aura_db.active_uid}"
                    if not aura_db.get_meta(snap_flag):
                        self.refresh_snapshots_from_events()
                        aura_db.set_meta(snap_flag, True)
                except Exception:
                    pass

    def get_covered_periods(self) -> tuple[set[str], set[str]]:
        """Return (week_keys, month_keys) that have raw local plays for the active user."""
        with self._lock:
            week_keys: set[str] = set()
            month_keys: set[str] = set()
            for ev in self._data["events"]:
                ts = float(ev.get("ts") or 0.0)
                if ts <= 0:
                    continue
                d = _local_dt(ts).date()
                week_keys.add(_iso_week_key(d))
                month_keys.add(f"{d.year}-{d.month:02d}")
            return week_keys, month_keys

    def refresh_snapshots_from_events(self) -> None:
        """Recompute stored weekly & monthly snapshots for all periods covered by local raw plays."""
        with self._lock:
            if not self._use_db or not self._data["events"]:
                return
            week_keys, month_keys = self.get_covered_periods()
            for wk in sorted(week_keys):
                try:
                    self.get_weekly_report(week_key=wk)
                except Exception:
                    pass
            for mk in sorted(month_keys):
                try:
                    self.get_monthly_wrapped(month_key=mk)
                except Exception:
                    pass

    def clear_dynamic_cache(self) -> None:
        with self._lock:
            self._dynamic_cache.clear()

    def reload_for_active_uid(self) -> None:
        with self._lock:
            self._dynamic_cache.clear()
            self._load()

    def _save_unlocked(self) -> None:
        if self._use_db:
            aura_db.save_spotify_top_cache(
                self._data.get("spotify_top_cache") or {},
                float(self._data.get("last_sync_at") or 0.0),
                str(self._data.get("user_id") or ""),
            )
            return
        self.path.parent.mkdir(parents=True, exist_ok=True)
        tmp = self.path.with_suffix(".json.tmp")
        tmp.write_text(json.dumps(self._data, indent=2, ensure_ascii=False), encoding="utf-8")
        os.replace(tmp, self.path)

    def _find_matching_event_idx(self, candidate: dict[str, Any]) -> tuple[Optional[int], str]:
        """Find an existing in-memory event representing the same play as candidate.

        Prefers a matching 'spotify_sync' record if present, else the closest matching 'aura_live' record.
        """
        events = self._data["events"]
        cand_ts = float(candidate.get("ts") or 0.0)
        cand_dur_s = min(max(int(candidate.get("duration_ms") or 180000) / 1000.0, 30.0), 1200.0)
        max_span = max(450.0, cand_dur_s + 150.0)
        expected_dt = max(0.0, cand_dur_s - 25.0)

        best_live_idx: Optional[int] = None
        best_live_score: Optional[float] = None
        best_other_idx: Optional[int] = None

        for idx in range(len(events) - 1, -1, -1):
            ev = events[idx]
            ev_ts = float(ev.get("ts") or 0.0)
            if abs(cand_ts - ev_ts) > max_span:
                continue
            if not is_same_spotify_play(ev, candidate):
                continue
            src = str(ev.get("source") or "spotify_sync")
            if src == "spotify_sync":
                return idx, "spotify_sync"
            if src == "aura_live":
                score = abs((cand_ts - ev_ts) - expected_dt)
                if best_live_idx is None or score < (best_live_score or 1e9):
                    best_live_idx = idx
                    best_live_score = score
            elif best_other_idx is None:
                best_other_idx = idx

        if best_live_idx is not None:
            return best_live_idx, "aura_live"
        if best_other_idx is not None:
            return best_other_idx, str(events[best_other_idx].get("source") or "cloud_sync")
        return None, ""

    def _enrich_artists_meta_ids(self, artists_meta: list[dict[str, Any]]) -> list[dict[str, str]]:
        out: list[dict[str, str]] = []
        for a in artists_meta[:5]:
            if not isinstance(a, dict):
                continue
            aname = str(a.get("name") or "").strip()
            aid = str(a.get("id") or "").strip()
            if not aname:
                continue
            if not aid:
                info = self._lookup_artist_info("", aname)
                aid = str(info.get("id") or "").strip()
            out.append({"id": aid, "name": aname})
        return out

    def merge_remote_events(self, events: list[dict[str, Any]]) -> int:
        """Non-destructively import deduplicated Spotify play events from Firestore cloud."""
        if not isinstance(events, list) or not events:
            return 0
        added = 0
        upgraded = 0
        with self._lock:
            # Process official spotify_sync records before aura_live so richer records win cleanly
            ordered = sorted(
                (e for e in events if isinstance(e, dict)),
                key=lambda x: (0 if str(x.get("source") or "") == "spotify_sync" else 1, float(x.get("ts") or 0.0)),
            )
            for ev in ordered:
                ts = float(ev.get("ts") or 0.0)
                if ts <= 0:
                    continue
                tid = str(ev.get("track_id") or "").strip()
                title = str(ev.get("title") or "").strip()
                raw_artists = ev.get("artists") if isinstance(ev.get("artists"), list) else []
                artist_str = str(ev.get("artist") or "Unknown Artist")
                if not raw_artists and artist_str:
                    raw_artists = [{"id": "", "name": a.strip()} for a in artist_str.split(",") if a.strip()]
                clean_ev = {
                    "ts": round(ts, 2),
                    "track_id": tid,
                    "uri": str(ev.get("uri") or ""),
                    "title": title or "Unknown Track",
                    "artist": artist_str,
                    "artists": self._enrich_artists_meta_ids(raw_artists),
                    "album": str(ev.get("album") or ""),
                    "cover": str(ev.get("cover") or ""),
                    "duration_ms": int(ev.get("duration_ms") or 180000),
                    "listened_ms": int(ev.get("listened_ms") or ev.get("duration_ms") or 180000),
                    "popularity": int(ev.get("popularity") or 0),
                    "source": str(ev.get("source") or "cloud_sync"),
                }
                if self._use_db:
                    status = aura_db.upsert_or_dedup_spotify_play(clean_ev)
                    if status == "inserted":
                        added += 1
                    elif status == "upgraded":
                        upgraded += 1
                else:
                    match_idx, match_src = self._find_matching_event_idx(clean_ev)
                    if match_idx is not None:
                        if clean_ev["source"] == "spotify_sync" and match_src == "aura_live":
                            self._data["events"][match_idx] = clean_ev
                            upgraded += 1
                        continue
                    self._data["events"].append(clean_ev)
                    added += 1
            if added or upgraded:
                if self._use_db:
                    self._data["events"] = aura_db.load_spotify_plays(limit=15000)
                else:
                    self._data["events"].sort(key=lambda x: float(x.get("ts") or 0.0))
                    if len(self._data["events"]) > 15000:
                        self._data["events"] = self._data["events"][-15000:]
                    self._save_unlocked()
        return added

    def record_live_scrobble(self, payload: dict[str, Any]) -> dict[str, Any]:
        """Log a Spotify Live play directly from Aura Music's Spotify SDK / Lossless Soloist."""
        tid = str(payload.get("track_id") or payload.get("id") or "").strip()
        title = str(payload.get("title") or "").strip()
        artist = str(payload.get("artist") or "").strip()
        if not title and not tid:
            return {"recorded": False}

        ts = float(payload.get("ts") or time.time())
        dur_ms = int(payload.get("duration_ms") or (int(payload.get("duration") or 0) * 1000))
        listened_ms = int(payload.get("listened_ms") or dur_ms or 180000)
        listened_ms = max(15000, min(listened_ms, max(dur_ms or 600000, 600000)))
        artists_meta = payload.get("artists") if isinstance(payload.get("artists"), list) else []
        if not artists_meta and artist:
            artists_meta = [{"id": "", "name": a.strip()} for a in artist.split(",") if a.strip()]

        with self._lock:
            enriched_artists = self._enrich_artists_meta_ids(artists_meta)
            ev = {
                "ts": round(ts, 2),
                "track_id": tid,
                "uri": str(payload.get("uri") or (f"spotify:track:{tid}" if tid else "")),
                "title": title or "Unknown Track",
                "artist": artist or ", ".join(a.get("name", "") for a in enriched_artists) or "Unknown Artist",
                "artists": enriched_artists,
                "album": str(payload.get("album") or ""),
                "cover": str(payload.get("cover") or payload.get("thumbnail") or ""),
                "duration_ms": dur_ms or listened_ms,
                "listened_ms": listened_ms,
                "popularity": int(payload.get("popularity") or 0),
                "source": "aura_live",
            }
            match_idx, _ = self._find_matching_event_idx(ev)
            if match_idx is not None:
                return {"recorded": False, "duplicate": True}

            if self._use_db:
                status = aura_db.upsert_or_dedup_spotify_play(ev)
                if status == "duplicate":
                    return {"recorded": False, "duplicate": True}
            self._data["events"].append(ev)
            if len(self._data["events"]) > 15000:
                self._data["events"] = self._data["events"][-15000:]
            if not self._use_db:
                self._save_unlocked()
            return {"recorded": True, "total_events": len(self._data["events"])}

    async def sync_with_spotify(self, spotify_session: Any, force: bool = False) -> dict[str, Any]:
        """Pull official Spotify recently-played (up to 50) + short/medium term top artists & tracks + artist genres."""
        async with self._sync_lock:
            now = time.time()
            with self._lock:
                last_sync = float(self._data.get("last_sync_at") or 0.0)
                if not force and (now - last_sync) < 150.0 and self._data["spotify_top_cache"].get("short_term_tracks"):
                    return {"synced": False, "cached": True, "added": 0}

            status = spotify_session.get_public_status()
            if not status.get("connected"):
                return {"synced": False, "connected": False, "added": 0}

            user_id = str(((status.get("user") or {}).get("id")) or "")
            recent_items: list[dict[str, Any]] = []
            top_ar_short: list[dict[str, Any]] = []
            top_tr_short: list[dict[str, Any]] = []
            top_ar_med: list[dict[str, Any]] = []
            top_tr_med: list[dict[str, Any]] = []

            try:
                recent_items = await spotify_session.get_recently_played_detailed(limit=50)
            except Exception:
                pass
            try:
                top_ar_short = await spotify_session.get_top_artists(time_range="short_term", limit=50)
            except Exception:
                pass
            try:
                top_tr_short = await spotify_session.get_top_tracks_detailed(time_range="short_term", limit=50)
            except Exception:
                pass
            try:
                top_ar_med = await spotify_session.get_top_artists(time_range="medium_term", limit=50)
            except Exception:
                pass
            try:
                top_tr_med = await spotify_session.get_top_tracks_detailed(time_range="medium_term", limit=50)
            except Exception:
                pass

            # Collect unknown artist IDs from recently played & top tracks to enrich genres + avatars in 1 batch call
            with self._lock:
                known_artists = set(self._data["artists_cache"].keys())
            missing_ids: list[str] = []
            for it in recent_items:
                for a in it.get("artists") or []:
                    aid = str(a.get("id") or "")
                    if aid and aid not in known_artists:
                        missing_ids.append(aid)
            for tr in top_tr_short:
                for a in tr.get("artists_meta") or []:
                    aid = str(a.get("id") or "")
                    if aid and aid not in known_artists:
                        missing_ids.append(aid)

            enriched_batch: dict[str, dict[str, Any]] = {}
            if missing_ids:
                try:
                    enriched_batch = await spotify_session.get_artists_batch(missing_ids[:50])
                except Exception:
                    pass

            def _persist_sync_results() -> tuple[int, int, int]:
                added_cnt = 0
                upgraded_cnt = 0
                with self._lock:
                    if user_id:
                        self._data["user_id"] = user_id

                    cache = self._data["artists_cache"]

                    def _store_artist_with_id(aid: str, ar_info: dict[str, Any]) -> None:
                        if not aid:
                            return
                        existing = cache.get(aid) or {}
                        # Preserve any already-enriched genres from existing ID row or legacy name: row
                        merged_genres = list(ar_info.get("genres") or existing.get("genres") or [])
                        genre_checked = bool(ar_info.get("_genre_checked") or existing.get("_genre_checked"))
                        norm_n = norm_artist_name(ar_info.get("name") or existing.get("name") or "")
                        legacy_key = f"name:{norm_n}" if norm_n else ""
                        if legacy_key and legacy_key in cache:
                            leg = cache.pop(legacy_key)
                            if not merged_genres and leg.get("genres"):
                                merged_genres = list(leg["genres"])
                            if leg.get("_genre_checked"):
                                genre_checked = True
                        merged_info = {
                            "id": aid,
                            "name": ar_info.get("name") or existing.get("name") or "",
                            "avatar": ar_info.get("avatar") or existing.get("avatar") or "",
                            "genres": merged_genres,
                            "popularity": max(int(ar_info.get("popularity") or 0), int(existing.get("popularity") or 0)),
                            "_genre_checked": genre_checked,
                        }
                        cache[aid] = merged_info
                        if self._use_db:
                            aura_db.upsert_spotify_artist(aid, merged_info)

                    # Update artist cache (avatars + genres!)
                    for ar in top_ar_short + top_ar_med:
                        aid = str(ar.get("id") or "").strip()
                        if aid:
                            _store_artist_with_id(
                                aid,
                                {
                                    "id": aid,
                                    "name": ar.get("name") or "",
                                    "avatar": ar.get("avatar") or "",
                                    "genres": ar.get("genres") or [],
                                    "popularity": int(ar.get("popularity") or 0),
                                },
                            )
                    for aid, info in enriched_batch.items():
                        _store_artist_with_id(str(aid).strip(), info)

                    # Merge recently played events chronologically (upgrading any matching aura_live scrobble in-place!)
                    for it in reversed(recent_items):
                        ts = _parse_iso_ts(it.get("played_at") or "")
                        if not ts:
                            continue
                        tr = it.get("track") or {}
                        tid = str(tr.get("id") or "").strip()
                        title = str(tr.get("title") or "").strip()
                        dur_ms = int(tr.get("duration_ms") or (int(tr.get("duration") or 180) * 1000))
                        new_ev = {
                            "ts": round(ts, 2),
                            "track_id": tid,
                            "uri": str(tr.get("uri") or ""),
                            "title": title,
                            "artist": str(tr.get("artist") or ""),
                            "artists": it.get("artists") or [],
                            "album": str(tr.get("album") or ""),
                            "cover": str(tr.get("thumbnail") or ""),
                            "duration_ms": dur_ms,
                            "listened_ms": dur_ms,
                            "popularity": int(it.get("popularity") or 0),
                            "source": "spotify_sync",
                        }
                        match_idx, match_src = self._find_matching_event_idx(new_ev)
                        if match_idx is not None:
                            if match_src == "aura_live":
                                self._data["events"][match_idx] = new_ev
                                if self._use_db:
                                    aura_db.upsert_or_dedup_spotify_play(new_ev)
                                upgraded_cnt += 1
                            continue
                        self._data["events"].append(new_ev)
                        if self._use_db:
                            aura_db.upsert_or_dedup_spotify_play(new_ev)
                        added_cnt += 1

                    self._data["events"].sort(key=lambda x: float(x.get("ts") or 0.0))
                    if len(self._data["events"]) > 15000:
                        self._data["events"] = self._data["events"][-15000:]

                    if top_ar_short or top_tr_short:
                        prev_tc = self._data.get("spotify_top_cache") or {}
                        self._data["spotify_top_cache"] = {
                            "updated_at": now,
                            "short_term_artists": top_ar_short or prev_tc.get("short_term_artists", []),
                            "short_term_tracks": top_tr_short or prev_tc.get("short_term_tracks", []),
                            "medium_term_artists": top_ar_med or prev_tc.get("medium_term_artists", []),
                            "medium_term_tracks": top_tr_med or prev_tc.get("medium_term_tracks", []),
                            "long_term_artists": prev_tc.get("long_term_artists", []),
                            "long_term_tracks": prev_tc.get("long_term_tracks", []),
                        }

                    self._data["last_sync_at"] = now
                    self._save_unlocked()
                    return added_cnt, upgraded_cnt, len(self._data["events"])

            added, upgraded, total_events = await asyncio.to_thread(_persist_sync_results)

            # Enrich missing artist genres (Spotify 2026 Dev Mode omits `genres` on /artists & /me/top/artists)
            await self._enrich_missing_genres_async(limit=24)

            return {"synced": True, "added": added, "upgraded": upgraded, "total_events": total_events}

    async def _enrich_missing_genres_async(self, limit: int = 24) -> None:
        """Fetch real artist primary genres via iTunes Search API when Spotify Dev Mode returns empty genres."""
        candidates: list[tuple[str, str]] = []  # (cache_key, artist_name)
        seen_names: set[str] = set()
        with self._lock:
            cache = self._data["artists_cache"]
            # Map normalized artist name -> real Spotify ID key if already cached
            real_key_by_norm: dict[str, str] = {}
            for ck, cv in cache.items():
                if not ck.startswith("name:") and str(cv.get("id") or "").strip():
                    nn = norm_artist_name(cv.get("name") or "")
                    if nn:
                        real_key_by_norm[nn] = ck

            # Prioritize artists from recent events first, then top artists cache
            for ev in reversed(self._data["events"][-120:]):
                for a in (ev.get("artists") or [])[:2]:
                    aid = str(a.get("id") or "").strip()
                    aname = str(a.get("name") or "").strip()
                    if not aname:
                        continue
                    nn = norm_artist_name(aname)
                    key = aid or real_key_by_norm.get(nn) or f"name:{nn}"
                    info = cache.get(key)
                    if info and (info.get("genres") or info.get("_genre_checked")):
                        continue
                    if nn not in seen_names:
                        seen_names.add(nn)
                        candidates.append((key, aname))
            for key, info in list(cache.items()):
                if len(candidates) >= limit:
                    break
                aname = str(info.get("name") or "").strip()
                nn = norm_artist_name(aname)
                if key.startswith("name:") and nn in real_key_by_norm:
                    continue
                if aname and not info.get("genres") and not info.get("_genre_checked") and nn not in seen_names:
                    seen_names.add(nn)
                    candidates.append((key, aname))

        batch = candidates[:limit]
        if not batch:
            return

        sem = asyncio.Semaphore(6)

        async def _lookup_one(client: httpx.AsyncClient, key: str, name: str) -> tuple[str, str, list[str]]:
            async with sem:
                try:
                    r = await client.get(
                        "https://itunes.apple.com/search",
                        params={"term": name, "entity": "musicArtist", "limit": 3},
                        timeout=4.5,
                    )
                    if r.status_code == 200:
                        results = (r.json() or {}).get("results") or []
                        nl = name.lower()
                        best = next((x for x in results if str(x.get("artistName") or "").lower() == nl), results[0] if results else None)
                        if best and best.get("primaryGenreName"):
                            g = str(best["primaryGenreName"]).strip()
                            if g and g.lower() not in ("music", "muzică"):
                                return key, name, [g]
                except Exception:
                    pass
                return key, name, []

        try:
            async with httpx.AsyncClient(follow_redirects=True) as client:
                results = await asyncio.gather(*[_lookup_one(client, k, n) for k, n in batch])
        except Exception:
            return

        def _persist_enriched_genres() -> None:
            changed = False
            with self._lock:
                cache = self._data["artists_cache"]
                for key, name, genres in results:
                    cur = cache.get(key) or {"id": "" if key.startswith("name:") else key, "name": name, "avatar": "", "genres": [], "popularity": 0}
                    if genres:
                        cur["genres"] = genres
                    cur["_genre_checked"] = True
                    cache[key] = cur
                    if self._use_db:
                        aura_db.upsert_spotify_artist(key, cur)
                    changed = True
                if changed and not self._use_db:
                    self._save_unlocked()

        await asyncio.to_thread(_persist_enriched_genres)

    # ========================================================================
    # CORE ANALYTICS AGGREGATOR (SHARED BY WEEKLY REPORT & MONTHLY WRAPPED)
    # ========================================================================
    def _lookup_artist_info(self, aid: str, name: str) -> dict[str, Any]:
        cache = self._data["artists_cache"]
        norm = norm_artist_name(name)
        if aid and aid in cache:
            primary = dict(cache[aid])
            if not primary.get("genres") and norm:
                leg = cache.get(f"name:{norm}")
                if leg and leg.get("genres"):
                    primary["genres"] = list(leg["genres"])
            return primary

        # Fallback match by normalized name — always prefer real Spotify ID + avatar over 'name:' entries
        if norm:
            best: Optional[dict[str, Any]] = None
            best_score = (-1, -1, -1)
            merged_genres: list[str] = []
            for ck, v in cache.items():
                if norm_artist_name(v.get("name") or "") != norm:
                    continue
                if v.get("genres") and not merged_genres:
                    merged_genres = list(v["genres"])
                score = (
                    1 if (not ck.startswith("name:") and str(v.get("id") or "").strip()) else 0,
                    1 if str(v.get("avatar") or "").strip() else 0,
                    1 if v.get("genres") else 0,
                )
                if score > best_score:
                    best_score = score
                    best = v
            if best is not None:
                res = dict(best)
                if not res.get("genres") and merged_genres:
                    res["genres"] = merged_genres
                return res

        return {"id": aid, "name": name, "avatar": "", "genres": [], "popularity": 0}

    def _aggregate_events(self, events: list[dict[str, Any]]) -> dict[str, Any]:
        total_ms = 0
        artist_stats: dict[str, dict[str, Any]] = {}
        track_stats: dict[str, dict[str, Any]] = {}
        genre_counts: Counter[str] = Counter()
        weekday_ms = [0] * 7  # 0=Mon .. 6=Sun
        hour_ms = [0] * 24
        day_ms: defaultdict[str, int] = defaultdict(int)
        day_plays: defaultdict[str, int] = defaultdict(int)
        pop_vals: list[int] = []

        # Pre-pass: map normalized artist name -> real Spotify ID from any event that has one
        # so aura_live (without ID) and spotify_sync (with ID) ALWAYS merge into one artist entry.
        event_name_to_id: dict[str, str] = {}
        for ev in events:
            for a in (ev.get("artists") or [])[:5]:
                if not isinstance(a, dict):
                    continue
                aid = str(a.get("id") or "").strip()
                nn = norm_artist_name(a.get("name") or "")
                if aid and nn and nn not in event_name_to_id:
                    event_name_to_id[nn] = aid

        for ev in events:
            ts = float(ev.get("ts") or 0.0)
            if ts <= 0:
                continue
            lms = int(ev.get("listened_ms") or ev.get("duration_ms") or 180000)
            total_ms += lms
            dt = _local_dt(ts)
            weekday_ms[dt.weekday()] += lms
            hour_ms[dt.hour] += lms
            d_iso = dt.date().isoformat()
            day_ms[d_iso] += lms
            day_plays[d_iso] += 1
            if int(ev.get("popularity") or 0) > 0:
                pop_vals.append(int(ev["popularity"]))

            # Track aggregation
            tid = str(ev.get("track_id") or "")
            t_key = tid or f"{ev.get('title', '').lower()}|{ev.get('artist', '').lower()}"
            if t_key not in track_stats:
                track_stats[t_key] = {
                    "id": tid,
                    "uri": str(ev.get("uri") or (f"spotify:track:{tid}" if tid else "")),
                    "source_url": f"https://open.spotify.com/track/{tid}" if tid else "",
                    "title": str(ev.get("title") or "Unknown Track"),
                    "artist": str(ev.get("artist") or "Unknown Artist"),
                    "album": str(ev.get("album") or ""),
                    "cover": str(ev.get("cover") or ""),
                    "duration_ms": int(ev.get("duration_ms") or lms),
                    "plays": 0,
                    "ms": 0,
                    "first_ts": ts,
                }
            ts_obj = track_stats[t_key]
            ts_obj["plays"] += 1
            ts_obj["ms"] += lms
            if not ts_obj["cover"] and ev.get("cover"):
                ts_obj["cover"] = str(ev["cover"])
            if ts < ts_obj["first_ts"]:
                ts_obj["first_ts"] = ts

            # Artist aggregation (primary artist + featured artists, canonically unified by normalized name)
            raw_artists = ev.get("artists") or []
            if not raw_artists and ev.get("artist"):
                raw_artists = [{"id": "", "name": a.strip()} for a in str(ev["artist"]).split(",") if a.strip()]
            seen_in_event: set[str] = set()
            for idx_a, a in enumerate(raw_artists[:3]):
                if not isinstance(a, dict):
                    continue
                aname = str(a.get("name") or "").strip()
                aid = str(a.get("id") or "").strip()
                if not aname:
                    continue
                norm_raw = norm_artist_name(aname)
                effective_aid = aid or event_name_to_id.get(norm_raw, "")
                info = self._lookup_artist_info(effective_aid, aname)
                resolved_id = str(info.get("id") or effective_aid or "").strip()
                resolved_name = str(info.get("name") or aname).strip()
                akey = norm_artist_name(resolved_name) or resolved_id
                if not akey or akey in seen_in_event:
                    continue
                seen_in_event.add(akey)

                if akey not in artist_stats:
                    artist_stats[akey] = {
                        "id": resolved_id,
                        "name": resolved_name,
                        "avatar": info.get("avatar") or (str(ev.get("cover") or "") if idx_a == 0 else ""),
                        "genres": list(info.get("genres") or []),
                        "plays": 0,
                        "ms": 0,
                        "tracks": set(),
                    }
                ast = artist_stats[akey]
                if not ast["id"] and resolved_id:
                    ast["id"] = resolved_id
                if not ast["genres"] and info.get("genres"):
                    ast["genres"] = list(info["genres"])
                if info.get("avatar") and (not ast["avatar"] or ast["avatar"] == str(ev.get("cover") or "")):
                    ast["avatar"] = info["avatar"]
                ast["plays"] += 1
                ast["ms"] += lms if idx_a == 0 else int(lms * 0.5)
                ast["tracks"].add(t_key)
                if not ast["avatar"] and ev.get("cover"):
                    ast["avatar"] = str(ev["cover"])
                for g in ast["genres"][:4]:
                    genre_counts[g.title()] += 1

        top_artists = sorted(artist_stats.values(), key=lambda x: (x["ms"], x["plays"]), reverse=True)
        for i, a in enumerate(top_artists, start=1):
            a["rank"] = i
            a["minutes"] = max(1, round(a["ms"] / 60000))
            a["unique_tracks"] = len(a.pop("tracks"))

        top_tracks = sorted(track_stats.values(), key=lambda x: (x["plays"], x["ms"]), reverse=True)
        for i, t in enumerate(top_tracks, start=1):
            t["rank"] = i
            t["minutes"] = max(1, round(t["ms"] / 60000))

        total_minutes = round(total_ms / 60000)
        # Time-of-day buckets
        tod = {
            "morning": round(sum(hour_ms[6:12]) / 60000),     # 06-11
            "afternoon": round(sum(hour_ms[12:18]) / 60000),  # 12-17
            "evening": round(sum(hour_ms[18:22]) / 60000),    # 18-21
            "night": round((sum(hour_ms[22:24]) + sum(hour_ms[0:6])) / 60000),  # 22-05
        }
        peak_hour = max(range(24), key=lambda h: hour_ms[h]) if total_ms > 0 else 20
        peak_weekday = max(range(7), key=lambda w: weekday_ms[w]) if total_ms > 0 else 5

        peak_date_str = ""
        peak_date_min = 0
        if day_ms:
            peak_date_str = max(day_ms.keys(), key=lambda k: day_ms[k])
            peak_date_min = round(day_ms[peak_date_str] / 60000)

        top_genres = []
        tot_g = sum(genre_counts.values())
        for g_name, cnt in genre_counts.most_common(6):
            pct = round((cnt / tot_g) * 100) if tot_g else 0
            top_genres.append({"name": g_name, "count": cnt, "pct": pct})

        return {
            "total_ms": total_ms,
            "total_minutes": total_minutes,
            "total_plays": len(events),
            "unique_artists": len(artist_stats),
            "unique_tracks": len(track_stats),
            "active_days": len(day_ms),
            "top_artists": top_artists,
            "top_tracks": top_tracks,
            "top_genres": top_genres,
            "weekday_minutes": [round(m / 60000) for m in weekday_ms],
            "hour_minutes": [round(m / 60000) for m in hour_ms],
            "time_of_day": tod,
            "peak_hour": peak_hour,
            "peak_weekday": peak_weekday,
            "peak_date": peak_date_str,
            "peak_date_minutes": peak_date_min,
            "avg_popularity": round(sum(pop_vals) / len(pop_vals)) if pop_vals else 65,
            "day_minutes_map": {k: round(v / 60000) for k, v in day_ms.items()},
        }

    def _compute_personality(self, agg: dict[str, Any]) -> dict[str, Any]:
        """Spotify Wrapped-style Listening Personality archetype based on real listening behavior."""
        plays = max(1, agg["total_plays"])
        uniq_tr = max(1, agg["unique_tracks"])
        uniq_ar = max(1, agg["unique_artists"])
        repeat_ratio = plays / uniq_tr
        diversity = uniq_ar / plays
        tod = agg["time_of_day"]
        tot_tod = max(1, sum(tod.values()))
        night_pct = tod["night"] / tot_tod
        morning_pct = tod["morning"] / tot_tod
        avg_pop = agg.get("avg_popularity", 65)

        if night_pct >= 0.36:
            return {
                "code": "NIGH",
                "title": "Nocturnul Hipnotic",
                "badge": "LATE-NIGHT AUDIOPHILE",
                "desc": "Cele mai bune sesiuni ale tale încep după lăsarea serii. Îți place atmosfera deep și sunetul curat când orașul adoarme.",
                "traits": ["Nocturn", "Atmosferic", "Profund"],
                "color": "#a855f7",
            }
        if repeat_ratio >= 2.2:
            return {
                "code": "REPT",
                "title": "Maestrul pe Repeat",
                "badge": "OBSESSIVE REPLAYER",
                "desc": "Când găsești piesa perfectă, o trăiești la maximum! Ești fidel favoritelor tale și le asculți până le știi fiecare beat.",
                "traits": ["Fidel", "Pasionat", "Intens"],
                "color": "#f43f5e",
            }
        if diversity >= 0.62 and uniq_ar >= 10:
            return {
                "code": "EXPL",
                "title": "Exploratorul de Sunete",
                "badge": "SONIC NOMAD",
                "desc": "Sari cu ușurință între artiști și stiluri diferite. Biblioteca ta e mereu proaspătă, plină de descoperiri noi!",
                "traits": ["Curios", "Eclectic", "Fără granițe"],
                "color": "#06b6d4",
            }
        if avg_pop < 52:
            return {
                "code": "UNDR",
                "title": "Alchimistul Underground",
                "badge": "HIDDEN GEM HUNTER",
                "desc": "Nu te mulțumești cu topurile comerciale — cauți perle ascunse și artiști înainte să devină mainstream.",
                "traits": ["Original", "Selectiv", "Avant-Garde"],
                "color": "#10b981",
            }
        if morning_pct >= 0.34:
            return {
                "code": "SUNR",
                "title": "Energizatorul Matinal",
                "badge": "MORNING PULSE",
                "desc": "Îți începi zilele pe ritm! Muzica este cafeaua ta sonoră care îți dă energie de dimineață.",
                "traits": ["Energic", "Matinal", "Constant"],
                "color": "#f59e0b",
            }
        return {
            "code": "VIBE",
            "title": "Curatorul de Vibe-uri",
            "badge": "MASTER CURATOR",
            "desc": "Îmbini perfect hiturile preferate cu descoperiri proaspete. Știi exact ce melodie se potrivește fiecărui moment.",
            "traits": ["Echilibrat", "Versatil", "Rafa-Vibe"],
            "color": "#1db954",
        }

    # ========================================================================
    # 1. WEEKLY LISTENING REPORT (SPOTIFY MOBILE STYLE)
    # ========================================================================
    def get_weekly_report(self, week_key: Optional[str] = None) -> dict[str, Any]:
        with self._lock:
            today = datetime.date.today()
            cur_week_key = _iso_week_key(today)
            target_key = week_key or cur_week_key
            start_d, end_d = _week_bounds_from_key(target_key)
            prev_start_d = start_d - datetime.timedelta(days=7)
            prev_end_d = start_d - datetime.timedelta(days=1)

            start_ts = datetime.datetime.combine(start_d, datetime.time.min).timestamp()
            end_ts = datetime.datetime.combine(end_d, datetime.time.max).timestamp()
            prev_start_ts = datetime.datetime.combine(prev_start_d, datetime.time.min).timestamp()
            prev_end_ts = datetime.datetime.combine(prev_end_d, datetime.time.max).timestamp()

            all_events = self._data["events"]
            cur_events = [e for e in all_events if start_ts <= float(e.get("ts") or 0) <= end_ts]
            prev_events = [e for e in all_events if prev_start_ts <= float(e.get("ts") or 0) <= prev_end_ts]

            agg = self._aggregate_events(cur_events)
            prev_agg = self._aggregate_events(prev_events)

            # Rank movement vs previous week
            prev_ar_rank = {norm_artist_name(a["name"]): a["rank"] for a in prev_agg["top_artists"]}
            prev_tr_rank = {(t["id"] or t["title"].lower()): t["rank"] for t in prev_agg["top_tracks"]}
            for a in agg["top_artists"][:10]:
                pr = prev_ar_rank.get(norm_artist_name(a["name"]))
                a["delta"] = "NEW" if pr is None else (pr - a["rank"])
            for t in agg["top_tracks"][:10]:
                pr = prev_tr_rank.get(t["id"] or t["title"].lower())
                t["delta"] = "NEW" if pr is None else (pr - t["rank"])

            # Fallback gentle enrichment ONLY when this week has 0 logged plays yet (fresh install)
            using_spotify_fallback = False
            top_cache = self._data["spotify_top_cache"]
            if not cur_events and target_key == cur_week_key and (top_cache.get("short_term_artists") or top_cache.get("short_term_tracks")):
                using_spotify_fallback = True
                agg["top_artists"] = [
                    {
                        "rank": a.get("rank", i + 1),
                        "id": a.get("id", ""),
                        "name": a.get("name", ""),
                        "avatar": a.get("avatar", ""),
                        "genres": a.get("genres", []),
                        "plays": 0,
                        "minutes": 0,
                        "unique_tracks": 0,
                        "delta": "TOP",
                    }
                    for i, a in enumerate((top_cache.get("short_term_artists") or [])[:10])
                ]
                agg["top_tracks"] = [
                    {
                        "rank": t.get("rank", i + 1),
                        "id": t.get("id", ""),
                        "uri": t.get("uri", ""),
                        "source_url": t.get("source_url", ""),
                        "title": t.get("title", ""),
                        "artist": t.get("artist", ""),
                        "album": t.get("album", ""),
                        "cover": t.get("thumbnail", ""),
                        "duration_ms": t.get("duration_ms", 180000),
                        "plays": 0,
                        "minutes": 0,
                        "delta": "TOP",
                    }
                    for i, t in enumerate((top_cache.get("short_term_tracks") or [])[:10])
                ]
                g_cnt: Counter[str] = Counter()
                for a in top_cache.get("short_term_artists") or []:
                    for g in (a.get("genres") or [])[:3]:
                        g_cnt[g.title()] += 1
                tot_g = sum(g_cnt.values())
                agg["top_genres"] = [
                    {"name": gn, "count": c, "pct": round((c / tot_g) * 100) if tot_g else 0}
                    for gn, c in g_cnt.most_common(6)
                ]

            # Minutes comparison delta vs previous week
            cur_min = agg["total_minutes"]
            prev_min = prev_agg["total_minutes"]
            delta_pct = None
            if prev_min > 0:
                delta_pct = round(((cur_min - prev_min) / prev_min) * 100)

            # Build Spotify-Mobile-style Weekly Highlight / Milestone Card!
            highlight = self._build_weekly_highlight(agg, prev_agg, prev_ar_rank, using_spotify_fallback)

            # Build Daily Bars (Mon -> Sun)
            daily_bars = []
            max_day = max(agg["weekday_minutes"] or [1]) or 1
            for i in range(7):
                d_cur = start_d + datetime.timedelta(days=i)
                mins = agg["weekday_minutes"][i]
                daily_bars.append(
                    {
                        "day_short": RO_DAYS_SHORT[i],
                        "day_full": RO_DAYS_FULL[i],
                        "date": d_cur.isoformat(),
                        "minutes": mins,
                        "pct": round((mins / max_day) * 100) if mins > 0 else 0,
                        "is_peak": mins > 0 and i == agg["peak_weekday"],
                        "is_today": d_cur == today,
                    }
                )

            # Available weeks selector (always include current week + previous 3 weeks + any week with logged events or SQLite archive)
            week_keys_set = {cur_week_key}
            for w_off in range(1, 5):
                week_keys_set.add(_iso_week_key(today - datetime.timedelta(days=7 * w_off)))
            for ev in all_events:
                ts = float(ev.get("ts") or 0)
                if ts <= 0:
                    continue
                week_keys_set.add(_iso_week_key(_local_dt(ts).date()))
            if self._use_db:
                for snap in aura_db.list_weekly_snapshots(limit=52):
                    if snap.get("week_key"):
                        week_keys_set.add(str(snap["week_key"]))
            available_weeks = []
            for wk in sorted(week_keys_set, reverse=True)[:16]:
                ws, we = _week_bounds_from_key(wk)
                lbl = "Săptămâna aceasta" if wk == cur_week_key else (
                    "Săptămâna trecută" if wk == _iso_week_key(today - datetime.timedelta(days=7)) else _format_week_range(ws, we)
                )
                available_weeks.append({"key": wk, "label": lbl, "range": _format_week_range(ws, we)})

            if self._use_db and not cur_events and not using_spotify_fallback:
                archived = aura_db.get_weekly_snapshot(target_key)
                if isinstance(archived, dict) and archived.get("summary"):
                    _sanitize_archived_top_artists(archived)
                    archived["available_weeks"] = available_weeks
                    archived["from_archive"] = True
                    return archived

            report = {
                "week_key": target_key,
                "is_current_week": target_key == cur_week_key,
                "range_label": _format_week_range(start_d, end_d),
                "available_weeks": available_weeks,
                "last_sync_at": self._data.get("last_sync_at", 0.0),
                "using_spotify_fallback": using_spotify_fallback,
                "summary": {
                    "minutes": cur_min,
                    "prev_minutes": prev_min,
                    "delta_pct": delta_pct,
                    "plays": agg["total_plays"],
                    "unique_artists": agg["unique_artists"] or len(agg["top_artists"]),
                    "unique_tracks": agg["unique_tracks"] or len(agg["top_tracks"]),
                    "active_days": agg["active_days"],
                    "peak_day_name": RO_DAYS_FULL[agg["peak_weekday"]],
                    "peak_hour": agg["peak_hour"],
                },
                "highlight": highlight,
                "daily_bars": daily_bars,
                "time_of_day": agg["time_of_day"],
                "top_artist": agg["top_artists"][0] if agg["top_artists"] else None,
                "top_track": agg["top_tracks"][0] if agg["top_tracks"] else None,
                "top_artists": agg["top_artists"][:10],
                "top_tracks": agg["top_tracks"][:10],
                "top_genres": agg["top_genres"][:6],
            }
            if self._use_db and agg["total_plays"] > 0:
                try:
                    aura_db.save_weekly_snapshot(target_key, report)
                except Exception:
                    pass
            return report

    def _build_weekly_highlight(
        self,
        agg: dict[str, Any],
        prev_agg: dict[str, Any],
        prev_ar_rank: dict[str, int],
        using_fallback: bool,
    ) -> dict[str, Any]:
        if using_fallback:
            top_a = agg["top_artists"][0]["name"] if agg["top_artists"] else "Spotify"
            return {
                "kicker": "SPOTIFY WEEKLY SYNC",
                "title": f"Top Artist recent: {top_a}",
                "desc": "Pe măsură ce asculți pe telefon sau în Aura Spotify Live, raportul tău săptămânal înregistrează automat fiecare minut și trend zilnic.",
                "badge": "SYNC ACTIV",
                "accent": "#1db954",
            }
        top_tr = agg["top_tracks"][0] if agg["top_tracks"] else None
        top_ar = agg["top_artists"][0] if agg["top_artists"] else None
        if top_tr and top_tr["plays"] >= 4:
            return {
                "kicker": "OBSESIA SĂPTĂMÂNII",
                "title": f"«{top_tr['title']}» pe Repeat!",
                "desc": f"Ai ascultat această piesă de {top_tr['plays']} ori ({top_tr['minutes']} min) în această săptămână.",
                "badge": f"×{top_tr['plays']} REDĂRI",
                "accent": "#f43f5e",
            }
        if top_ar and norm_artist_name(top_ar["name"]) not in prev_ar_rank and prev_agg["total_plays"] > 0:
            return {
                "kicker": "NOUĂ DESCOPERIRE #1",
                "title": f"{top_ar['name']} a urcat direct pe #1!",
                "desc": f"Nu era în topul săptămânii trecute, iar acum domină cu {top_ar['minutes']} min ascultate.",
                "badge": "NEW #1",
                "accent": "#a855f7",
            }
        if agg["total_minutes"] > 0:
            pk = RO_DAYS_FULL[agg["peak_weekday"]]
            pk_min = agg["weekday_minutes"][agg["peak_weekday"]]
            return {
                "kicker": "ZIUA TA DE VÂRF",
                "title": f"{pk} a fost cea mai muzicală zi!",
                "desc": f"Ai acumulat {pk_min} minute ascultate {pk.lower()}, cu ora de vârf în jurul orei {agg['peak_hour']:02d}:00.",
                "badge": f"{pk_min} MIN",
                "accent": "#38bdf8",
            }
        return {
            "kicker": "RAPORT SĂPTĂMÂNAL SPOTIFY",
            "title": "Pregătit pentru muzica ta",
            "desc": "Ascultă pe Spotify (telefon sau NOXTRIX) și apasă Sincronizează pentru a genera raportul acestei săptămâni.",
            "badge": "GATA DE START",
            "accent": "#1db954",
        }

    # ========================================================================
    # 2. MONTHLY SPOTIFY WRAPPED (STORIES + DASHBOARD + SHAREABLE CARD)
    # ========================================================================
    def get_monthly_wrapped(self, month_key: Optional[str] = None) -> dict[str, Any]:
        with self._lock:
            today = datetime.date.today()
            cur_month_key = f"{today.year}-{today.month:02d}"
            target_key = month_key or cur_month_key
            start_d, end_d = _month_bounds_from_key(target_key)

            start_ts = datetime.datetime.combine(start_d, datetime.time.min).timestamp()
            end_ts = datetime.datetime.combine(end_d, datetime.time.max).timestamp()

            all_events = self._data["events"]
            mo_events = [e for e in all_events if start_ts <= float(e.get("ts") or 0) <= end_ts]
            agg = self._aggregate_events(mo_events)

            # For current month, if fewer than 12 local events exist yet, enrich top lists with Spotify's official
            # short_term (last 4 weeks!) Top Artists & Top Tracks so Monthly Wrapped is IMMEDIATELY rich & real!
            top_cache = self._data["spotify_top_cache"]
            blended_official = False
            if target_key == cur_month_key and len(mo_events) < 12 and (top_cache.get("short_term_artists") or top_cache.get("short_term_tracks")):
                blended_official = True
                # Keep logged minutes/plays exact, enrich top artists/tracks/genres with official 4-week Spotify top!
                existing_ar_names = {norm_artist_name(a["name"]) for a in agg["top_artists"]}
                for a in top_cache.get("short_term_artists") or []:
                    nk = norm_artist_name(a.get("name") or "")
                    if nk and nk not in existing_ar_names:
                        agg["top_artists"].append(
                            {
                                "rank": len(agg["top_artists"]) + 1,
                                "id": a.get("id", ""),
                                "name": a.get("name", ""),
                                "avatar": a.get("avatar", ""),
                                "genres": a.get("genres", []),
                                "plays": 0,
                                "minutes": 0,
                                "unique_tracks": 0,
                                "from_spotify_4w": True,
                            }
                        )
                        existing_ar_names.add(nk)
                existing_tr_ids = {t["id"] for t in agg["top_tracks"] if t.get("id")}
                for t in top_cache.get("short_term_tracks") or []:
                    if t.get("id") and t["id"] not in existing_tr_ids:
                        agg["top_tracks"].append(
                            {
                                "rank": len(agg["top_tracks"]) + 1,
                                "id": t.get("id", ""),
                                "uri": t.get("uri", ""),
                                "source_url": t.get("source_url", ""),
                                "title": t.get("title", ""),
                                "artist": t.get("artist", ""),
                                "album": t.get("album", ""),
                                "cover": t.get("thumbnail", ""),
                                "duration_ms": t.get("duration_ms", 180000),
                                "plays": 0,
                                "minutes": 0,
                                "from_spotify_4w": True,
                            }
                        )
                        existing_tr_ids.add(t["id"])
                if not agg["top_genres"]:
                    g_cnt: Counter[str] = Counter()
                    for a in top_cache.get("short_term_artists") or []:
                        for g in (a.get("genres") or [])[:3]:
                            g_cnt[g.title()] += 1
                    tot_g = sum(g_cnt.values())
                    agg["top_genres"] = [
                        {"name": gn, "count": c, "pct": round((c / tot_g) * 100) if tot_g else 0}
                        for gn, c in g_cnt.most_common(6)
                    ]

            personality = self._compute_personality(agg)

            # Fun Wrapped-style minute equivalents
            mins = agg["total_minutes"]
            if mins >= 600:
                fun_compare = f"Echivalentul a {round(mins / 120, 1)} filme de cinema sau {round(mins / 60, 1)} ore de concert live!"
            elif mins >= 120:
                fun_compare = f"Echivalentul a {round(mins / 45, 1)} albume complete ascultate cap-coadă!"
            elif mins > 0:
                fun_compare = f"{mins} minute pure de Spotify înregistrate luna aceasta — continuă să asculți pentru un Wrapped și mai mare!"
            else:
                fun_compare = "Sincronizat cu Topul tău Spotify din ultimele 4 săptămâni!"

            # Available months selector (include archived SQLite wrapped months too!)
            month_keys = {cur_month_key}
            # Add previous month relative to the 1st of the current month
            prev_m_date = datetime.date(today.year, today.month, 1) - datetime.timedelta(days=1)
            month_keys.add(f"{prev_m_date.year}-{prev_m_date.month:02d}")
            for ev in all_events:
                ts = float(ev.get("ts") or 0)
                if ts <= 0:
                    continue
                d_ev = _local_dt(ts).date()
                month_keys.add(f"{d_ev.year}-{d_ev.month:02d}")
            if self._use_db:
                for snap in aura_db.list_monthly_wrapped_snapshots(limit=36):
                    if snap.get("month_key"):
                        month_keys.add(str(snap["month_key"]))
            available_months = [
                {"key": mk, "label": _format_month_label(mk), "is_current": mk == cur_month_key}
                for mk in sorted(month_keys, reverse=True)[:18]
            ]

            if self._use_db and not mo_events and not blended_official:
                archived = aura_db.get_monthly_wrapped_snapshot(target_key)
                if isinstance(archived, dict) and archived.get("summary"):
                    _sanitize_archived_top_artists(archived)
                    archived["available_months"] = available_months
                    archived["from_archive"] = True
                    return archived

            # Daily heatmap for the month
            num_days = (end_d - start_d).days + 1
            month_calendar = []
            for day_i in range(num_days):
                dc = start_d + datetime.timedelta(days=day_i)
                diso = dc.isoformat()
                month_calendar.append({"date": diso, "day": dc.day, "minutes": agg["day_minutes_map"].get(diso, 0)})

            top_artist = agg["top_artists"][0] if agg["top_artists"] else None
            top_track = agg["top_tracks"][0] if agg["top_tracks"] else None
            top_genre = agg["top_genres"][0]["name"] if agg["top_genres"] else "Eclectic Mix"

            # Artist dominance share
            top_artist_share_pct = 0
            if top_artist and agg["total_minutes"] > 0 and top_artist.get("minutes", 0) > 0:
                top_artist_share_pct = min(100, round((top_artist["minutes"] / agg["total_minutes"]) * 100))

            wrapped = {
                "month_key": target_key,
                "month_label": _format_month_label(target_key),
                "is_current_month": target_key == cur_month_key,
                "available_months": available_months,
                "blended_official_4w": blended_official,
                "last_sync_at": self._data.get("last_sync_at", 0.0),
                "summary": {
                    "minutes": mins,
                    "hours": round(mins / 60.0, 1),
                    "plays": agg["total_plays"],
                    "unique_artists": max(agg["unique_artists"], len(agg["top_artists"])),
                    "unique_tracks": max(agg["unique_tracks"], len(agg["top_tracks"])),
                    "active_days": agg["active_days"],
                    "peak_day_name": RO_DAYS_FULL[agg["peak_weekday"]],
                    "peak_date": agg["peak_date"],
                    "peak_date_minutes": agg["peak_date_minutes"],
                    "peak_hour": agg["peak_hour"],
                    "top_genre": top_genre,
                    "top_artist_share_pct": top_artist_share_pct,
                    "fun_compare": fun_compare,
                },
                "personality": personality,
                "weekday_bars": [
                    {"day_short": RO_DAYS_SHORT[i], "day_full": RO_DAYS_FULL[i], "minutes": agg["weekday_minutes"][i]}
                    for i in range(7)
                ],
                "time_of_day": agg["time_of_day"],
                "month_calendar": month_calendar,
                "top_artist": top_artist,
                "top_track": top_track,
                "top_artists": agg["top_artists"][:10],
                "top_tracks": agg["top_tracks"][:10],
                "top_genres": agg["top_genres"][:6],
            }
            if self._use_db and (agg["total_plays"] > 0 or agg["top_artists"]):
                try:
                    aura_db.save_monthly_wrapped_snapshot(target_key, wrapped)
                except Exception:
                    pass
            return wrapped

    # ========================================================================
    # 3. DYNAMIC PROCEDURAL WRAPPED ENGINE DATASET (STABLE SPOTIFY ENDPOINTS)
    # ========================================================================
    async def get_dynamic_wrapped_dataset(
        self,
        spotify_session: Any,
        time_range: str = "short_term",
        force: bool = False,
    ) -> dict[str, Any]:
        """Fetch rich 50-track / 50-artist / 50-recent dataset using ONLY stable Spotify endpoints.

        Never calls restricted /audio-features. Enriches empty Dev Mode genres from local cache + iTunes.
        """
        tr_clean = time_range if time_range in ("short_term", "medium_term", "long_term") else "short_term"
        now = time.time()
        with self._lock:
            cached_entry = self._dynamic_cache.get(tr_clean)
        if not force and cached_entry and (now - cached_entry[0]) < 150.0:
            return cached_entry[1]

        status = spotify_session.get_public_status() if spotify_session else {"connected": False, "user": None}
        connected = bool(status.get("connected"))

        top_tracks: list[dict[str, Any]] = []
        top_artists: list[dict[str, Any]] = []
        recent_items: list[dict[str, Any]] = []
        playlists: list[dict[str, Any]] = []
        compare_tracks: list[dict[str, Any]] = []
        compare_range = "long_term" if tr_clean != "long_term" else "short_term"

        if connected:
            results = await asyncio.gather(
                spotify_session.get_top_tracks_detailed(time_range=tr_clean, limit=50),
                spotify_session.get_top_artists(time_range=tr_clean, limit=50),
                spotify_session.get_recently_played_detailed(limit=50),
                spotify_session.get_playlists(limit=20),
                spotify_session.get_top_tracks_detailed(time_range=compare_range, limit=30),
                return_exceptions=True,
            )
            if isinstance(results[0], list):
                top_tracks = results[0]
            if isinstance(results[1], list):
                top_artists = results[1]
            if isinstance(results[2], list):
                recent_items = results[2]
            if isinstance(results[3], list):
                playlists = results[3][:20]
            if isinstance(results[4], list):
                compare_tracks = results[4][:30]

            # Persist fetched top lists into cache + artist cache for genre enrichment
            def _persist_dynamic_top_lists() -> None:
                with self._lock:
                    tc = self._data.get("spotify_top_cache") or {}
                    if top_tracks:
                        tc[f"{tr_clean}_tracks"] = top_tracks
                    if top_artists:
                        tc[f"{tr_clean}_artists"] = top_artists
                    tc["updated_at"] = now
                    self._data["spotify_top_cache"] = tc

                    acache = self._data["artists_cache"]
                    for ar in top_artists:
                        aid = str(ar.get("id") or "").strip()
                        if not aid:
                            continue
                        ex = acache.get(aid) or {}
                        merged_g = list(ar.get("genres") or ex.get("genres") or [])
                        acache[aid] = {
                            "id": aid,
                            "name": ar.get("name") or ex.get("name") or "",
                            "avatar": ar.get("avatar") or ex.get("avatar") or "",
                            "genres": merged_g,
                            "popularity": max(int(ar.get("popularity") or 0), int(ex.get("popularity") or 0)),
                            "_genre_checked": bool(ex.get("_genre_checked")),
                        }
                        if self._use_db:
                            try:
                                aura_db.upsert_spotify_artist(aid, acache[aid])
                            except Exception:
                                pass
                    self._save_unlocked()

            await asyncio.to_thread(_persist_dynamic_top_lists)

            # Enrich any missing artist genres (Spotify 2026 Dev Mode omits genres)
            try:
                await self._enrich_missing_genres_async(limit=30)
            except Exception:
                pass

        # Fallback to cached top lists & local event aggregation off the event loop
        def _hydrate_dynamic_dataset() -> dict[str, Any]:
            loc_top_tracks = top_tracks
            loc_top_artists = top_artists
            loc_recent_items = list(recent_items)
            with self._lock:
                tc = self._data.get("spotify_top_cache") or {}
                if not loc_top_tracks:
                    loc_top_tracks = list(tc.get(f"{tr_clean}_tracks") or tc.get("short_term_tracks") or [])
                if not loc_top_artists:
                    loc_top_artists = list(tc.get(f"{tr_clean}_artists") or tc.get("short_term_artists") or [])

                # Hydrate enriched genres & avatars back onto top_artists
                hydrated_artists: list[dict[str, Any]] = []
                for idx, ar in enumerate(loc_top_artists, start=1):
                    aid = str(ar.get("id") or "")
                    aname = str(ar.get("name") or "")
                    info = self._lookup_artist_info(aid, aname)
                    genres = list(ar.get("genres") or info.get("genres") or [])
                    hydrated_artists.append(
                        {
                            "rank": int(ar.get("rank") or idx),
                            "id": aid or str(info.get("id") or ""),
                            "name": aname,
                            "avatar": str(ar.get("avatar") or info.get("avatar") or ""),
                            "genres": genres,
                            "popularity": int(ar.get("popularity") or info.get("popularity") or 0),
                            "followers": int(ar.get("followers") or 0),
                        }
                    )

                # Hydrate local listening events filtered by time_range window for biological clock + minutes
                days_window = 31 if tr_clean == "short_term" else (183 if tr_clean == "medium_term" else 3650)
                cutoff_ts = now - days_window * 86400.0
                window_events = [e for e in self._data["events"] if float(e.get("ts") or 0.0) >= cutoff_ts]
                local_agg = self._aggregate_events(window_events)

                # Also build recent_items fallback from local events if Spotify recently-played was empty
                if not loc_recent_items and window_events:
                    for ev in reversed(window_events[-50:]):
                        ts_v = float(ev.get("ts") or 0.0)
                        iso = datetime.datetime.fromtimestamp(ts_v, tz=datetime.timezone.utc).isoformat() if ts_v > 0 else ""
                        loc_recent_items.append(
                            {
                                "played_at": iso,
                                "track": {
                                    "id": str(ev.get("track_id") or ""),
                                    "uri": str(ev.get("uri") or ""),
                                    "title": str(ev.get("title") or ""),
                                    "artist": str(ev.get("artist") or ""),
                                    "album": str(ev.get("album") or ""),
                                    "thumbnail": str(ev.get("cover") or ""),
                                    "duration_ms": int(ev.get("duration_ms") or 180000),
                                    "popularity": int(ev.get("popularity") or 0),
                                },
                                "artists": ev.get("artists") or [],
                                "popularity": int(ev.get("popularity") or 0),
                            }
                        )

                # Map local play counts onto top_tracks and top_artists for extra richness
                local_tr_plays = {(t.get("id") or t.get("title", "").lower()): t for t in local_agg["top_tracks"]}
                local_ar_plays = {norm_artist_name(a.get("name") or ""): a for a in local_agg["top_artists"]}

                hydrated_tracks: list[dict[str, Any]] = []
                for idx, t in enumerate(loc_top_tracks, start=1):
                    tid = str(t.get("id") or "")
                    tname = str(t.get("title") or "")
                    lmatch = local_tr_plays.get(tid) or local_tr_plays.get(tname.lower())
                    rel_date = str(t.get("release_date") or t.get("year") or "")
                    rel_year = t.get("release_year")
                    if rel_year is None and len(rel_date) >= 4 and rel_date[:4].isdigit():
                        rel_year = int(rel_date[:4])
                    hydrated_tracks.append(
                        {
                            "rank": int(t.get("rank") or idx),
                            "id": tid,
                            "uri": str(t.get("uri") or (f"spotify:track:{tid}" if tid else "")),
                            "title": tname,
                            "artist": str(t.get("artist") or "Unknown Artist"),
                            "artists_meta": t.get("artists_meta") or [],
                            "album": str(t.get("album") or ""),
                            "album_id": str(t.get("album_id") or ""),
                            "release_date": rel_date,
                            "release_year": rel_year,
                            "duration_ms": int(t.get("duration_ms") or (int(t.get("duration") or 180) * 1000)),
                            "explicit": bool(t.get("explicit")),
                            "popularity": int(t.get("popularity") or 0),
                            "preview_url": str(t.get("preview_url") or ""),
                            "cover": str(t.get("cover") or t.get("thumbnail") or t.get("cover_square") or ""),
                            "local_plays": int(lmatch.get("plays") or 0) if lmatch else 0,
                            "local_minutes": int(lmatch.get("minutes") or 0) if lmatch else 0,
                        }
                    )

                for ar in hydrated_artists:
                    lm = local_ar_plays.get(norm_artist_name(ar["name"]))
                    ar["local_plays"] = int(lm.get("plays") or 0) if lm else 0
                    ar["local_minutes"] = int(lm.get("minutes") or 0) if lm else 0

                ds = {
                    "time_range": tr_clean,
                    "compare_range": compare_range,
                    "connected": connected,
                    "user": status.get("user"),
                    "top_tracks": hydrated_tracks[:50],
                    "compare_top_tracks": compare_tracks[:30],
                    "top_artists": hydrated_artists[:50],
                    "playlists": playlists[:20],
                    "recently_played": loc_recent_items[:50],
                    "local_summary": {
                        "total_minutes": local_agg["total_minutes"],
                        "total_plays": local_agg["total_plays"],
                        "active_days": local_agg["active_days"],
                        "peak_hour": local_agg["peak_hour"],
                        "peak_weekday": local_agg["peak_weekday"],
                        "peak_day_name": RO_DAYS_FULL[local_agg["peak_weekday"]],
                        "hour_minutes": local_agg["hour_minutes"],
                        "weekday_minutes": local_agg["weekday_minutes"],
                        "time_of_day": local_agg["time_of_day"],
                    },
                    "fetched_at": now,
                }
                self._dynamic_cache[tr_clean] = (now, ds)
                return ds

        return await asyncio.to_thread(_hydrate_dynamic_dataset)


spotify_stats_engine = SpotifyStatsEngine()
