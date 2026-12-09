from __future__ import annotations

import json
import sqlite3
import threading
import time
from pathlib import Path
from typing import Any, Optional

from .paths import RUNTIME_DIR

DB_FILE = RUNTIME_DIR / "aura_music.db"
DEFAULT_GUEST_UID = "local_guest"


def norm_artist_name(name: str) -> str:
    return " ".join(str(name or "").strip().casefold().split())


def is_same_spotify_play(ev_a: dict[str, Any], ev_b: dict[str, Any]) -> bool:
    """Return True if two Spotify play records represent the same playback event.

    Bridges Aura's live scrobbler (fires ~25s after track start, source='aura_live')
    with Spotify's /me/player/recently-played (fires at track end, source='spotify_sync').
    """
    tid_a = str(ev_a.get("track_id") or "").strip()
    tid_b = str(ev_b.get("track_id") or "").strip()
    if tid_a and tid_b:
        if tid_a != tid_b:
            return False
    else:
        title_a = str(ev_a.get("title") or "").strip().casefold()
        title_b = str(ev_b.get("title") or "").strip().casefold()
        if not title_a or title_a != title_b:
            return False
        art_a = norm_artist_name(str(ev_a.get("artist") or "").split(",")[0])
        art_b = norm_artist_name(str(ev_b.get("artist") or "").split(",")[0])
        if art_a and art_b and art_a != art_b:
            return False

    ts_a = float(ev_a.get("ts") or 0.0)
    ts_b = float(ev_b.get("ts") or 0.0)
    src_a = str(ev_a.get("source") or "spotify_sync")
    src_b = str(ev_b.get("source") or "spotify_sync")
    dur_ms = max(int(ev_a.get("duration_ms") or 0), int(ev_b.get("duration_ms") or 0), 180000)
    dur_s = min(max(dur_ms / 1000.0, 30.0), 1200.0)

    # Both official Spotify recently-played timestamps: exact played_at -> narrow tolerance
    if src_a == "spotify_sync" and src_b == "spotify_sync":
        return abs(ts_a - ts_b) <= 30.0

    # Cross-source: aura_live (~start+25s) paired with spotify_sync (played_at = track end)
    if (src_a == "aura_live" and src_b == "spotify_sync") or (src_a == "spotify_sync" and src_b == "aura_live"):
        t_live = ts_a if src_a == "aura_live" else ts_b
        t_sync = ts_b if src_a == "aura_live" else ts_a
        dt = t_sync - t_live
        return -30.0 <= dt <= max(120.0, dur_s + 90.0)

    # Same-source aura_live
    if src_a == "aura_live" and src_b == "aura_live":
        return abs(ts_a - ts_b) <= max(60.0, min(dur_s * 0.75, 180.0))

    # Fallback for legacy cloud_sync without explicit source
    return abs(ts_a - ts_b) <= max(95.0, min(dur_s + 60.0, 420.0))


class AuraDatabase:
    """
    Thread-safe local SQLite database (WAL mode) for Aura Music.
    Stores permanent conversion history, Spotify listening logs, archived weekly/monthly
    snapshots, achievements state, custom FX presets, settings, and multi-user profiles
    with bi-directional Firebase Firestore cloud sync support.
    """

    def __init__(self, db_path: Path = DB_FILE) -> None:
        self.db_path = db_path
        self._lock = threading.RLock()
        self._active_uid: str = DEFAULT_GUEST_UID
        self._dirty_rev: int = 0
        self._init_db()
        self._load_active_uid()

    def _connect(self) -> sqlite3.Connection:
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        conn = sqlite3.connect(str(self.db_path), timeout=30.0, check_same_thread=False)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA journal_mode=WAL;")
        conn.execute("PRAGMA synchronous=NORMAL;")
        conn.execute("PRAGMA foreign_keys=ON;")
        return conn

    def _init_db(self) -> None:
        with self._lock:
            conn = self._connect()
            try:
                conn.executescript(
                    """
                    CREATE TABLE IF NOT EXISTS kv_meta (
                        key TEXT PRIMARY KEY,
                        value TEXT NOT NULL,
                        updated_at REAL NOT NULL
                    );

                    CREATE TABLE IF NOT EXISTS user_profiles (
                        uid TEXT PRIMARY KEY,
                        email TEXT DEFAULT '',
                        display_name TEXT DEFAULT 'Guest',
                        photo_url TEXT DEFAULT '',
                        provider TEXT DEFAULT 'guest',
                        is_guest INTEGER DEFAULT 1,
                        created_at REAL NOT NULL,
                        last_sync_at REAL DEFAULT 0
                    );

                    CREATE TABLE IF NOT EXISTS conversions (
                        id TEXT NOT NULL,
                        uid TEXT NOT NULL,
                        title TEXT DEFAULT '',
                        artist TEXT DEFAULT '',
                        album TEXT DEFAULT '',
                        platform TEXT DEFAULT '',
                        mode TEXT DEFAULT 'audio',
                        format TEXT DEFAULT '',
                        quality TEXT DEFAULT '',
                        duration INTEGER DEFAULT 0,
                        thumbnail TEXT DEFAULT '',
                        file_path TEXT DEFAULT '',
                        file_name TEXT DEFAULT '',
                        artwork_file_path TEXT DEFAULT '',
                        file_size_mb REAL DEFAULT 0,
                        trimmed INTEGER DEFAULT 0,
                        loudnorm INTEGER DEFAULT 0,
                        has_fx INTEGER DEFAULT 0,
                        created_at REAL NOT NULL,
                        deleted_from_disk INTEGER DEFAULT 0,
                        PRIMARY KEY (uid, id)
                    );
                    CREATE INDEX IF NOT EXISTS idx_conv_uid_ts ON conversions (uid, created_at DESC);
                    CREATE INDEX IF NOT EXISTS idx_conv_uid_path ON conversions (uid, file_path);

                    CREATE TABLE IF NOT EXISTS achievements_store (
                        uid TEXT PRIMARY KEY,
                        state_json TEXT NOT NULL,
                        updated_at REAL NOT NULL
                    );

                    CREATE TABLE IF NOT EXISTS spotify_plays (
                        id INTEGER PRIMARY KEY AUTOINCREMENT,
                        uid TEXT NOT NULL,
                        ts REAL NOT NULL,
                        track_id TEXT DEFAULT '',
                        uri TEXT DEFAULT '',
                        title TEXT DEFAULT '',
                        artist TEXT DEFAULT '',
                        artists_json TEXT DEFAULT '[]',
                        album TEXT DEFAULT '',
                        cover TEXT DEFAULT '',
                        duration_ms INTEGER DEFAULT 0,
                        listened_ms INTEGER DEFAULT 0,
                        popularity INTEGER DEFAULT 0,
                        source TEXT DEFAULT 'spotify_sync'
                    );
                    CREATE INDEX IF NOT EXISTS idx_sp_plays_uid_ts ON spotify_plays (uid, ts DESC);
                    CREATE INDEX IF NOT EXISTS idx_sp_plays_dedup ON spotify_plays (uid, track_id, ts);

                    CREATE TABLE IF NOT EXISTS spotify_artists_cache (
                        artist_key TEXT PRIMARY KEY,
                        artist_id TEXT DEFAULT '',
                        name TEXT DEFAULT '',
                        avatar TEXT DEFAULT '',
                        genres_json TEXT DEFAULT '[]',
                        popularity INTEGER DEFAULT 0,
                        genre_checked INTEGER DEFAULT 0,
                        updated_at REAL NOT NULL
                    );

                    CREATE TABLE IF NOT EXISTS spotify_top_cache (
                        uid TEXT PRIMARY KEY,
                        cache_json TEXT NOT NULL,
                        last_sync_at REAL DEFAULT 0,
                        spotify_user_id TEXT DEFAULT ''
                    );

                    CREATE TABLE IF NOT EXISTS weekly_snapshots (
                        uid TEXT NOT NULL,
                        week_key TEXT NOT NULL,
                        range_label TEXT DEFAULT '',
                        minutes INTEGER DEFAULT 0,
                        plays INTEGER DEFAULT 0,
                        report_json TEXT NOT NULL,
                        updated_at REAL NOT NULL,
                        PRIMARY KEY (uid, week_key)
                    );

                    CREATE TABLE IF NOT EXISTS monthly_wrapped_snapshots (
                        uid TEXT NOT NULL,
                        month_key TEXT NOT NULL,
                        month_label TEXT DEFAULT '',
                        minutes INTEGER DEFAULT 0,
                        plays INTEGER DEFAULT 0,
                        wrapped_json TEXT NOT NULL,
                        updated_at REAL NOT NULL,
                        PRIMARY KEY (uid, month_key)
                    );

                    CREATE TABLE IF NOT EXISTS custom_fx_presets (
                        uid TEXT NOT NULL,
                        preset_id TEXT NOT NULL,
                        name TEXT NOT NULL,
                        fx_json TEXT NOT NULL,
                        created_at REAL NOT NULL,
                        PRIMARY KEY (uid, preset_id)
                    );
                    """
                )
                now = time.time()
                conn.execute(
                    """
                    INSERT OR IGNORE INTO user_profiles
                    (uid, email, display_name, photo_url, provider, is_guest, created_at, last_sync_at)
                    VALUES (?, '', 'Utilizator Local', '', 'guest', 1, ?, 0)
                    """,
                    (DEFAULT_GUEST_UID, now),
                )
                conn.commit()
            finally:
                conn.close()

    def _load_active_uid(self) -> None:
        val = self.get_meta("active_uid", DEFAULT_GUEST_UID)
        self._active_uid = str(val or DEFAULT_GUEST_UID).strip() or DEFAULT_GUEST_UID

    @property
    def active_uid(self) -> str:
        with self._lock:
            return self._active_uid

    @property
    def dirty_rev(self) -> int:
        with self._lock:
            return self._dirty_rev

    def mark_dirty(self) -> int:
        with self._lock:
            self._dirty_rev += 1
            return self._dirty_rev

    # ========================================================================
    # META KV & FIREBASE CONFIG STORAGE
    # ========================================================================
    def get_meta(self, key: str, default: Any = None) -> Any:
        with self._lock:
            conn = self._connect()
            try:
                row = conn.execute("SELECT value FROM kv_meta WHERE key = ?", (key,)).fetchone()
                if not row:
                    return default
                try:
                    return json.loads(row["value"])
                except Exception:
                    return row["value"]
            finally:
                conn.close()

    def set_meta(self, key: str, value: Any) -> None:
        with self._lock:
            conn = self._connect()
            try:
                conn.execute(
                    "INSERT INTO kv_meta (key, value, updated_at) VALUES (?, ?, ?) "
                    "ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at",
                    (key, json.dumps(value, ensure_ascii=False), time.time()),
                )
                conn.commit()
            finally:
                conn.close()

    def get_youtube_settings(self) -> dict[str, Any]:
        """Load persisted YouTube Lite settings from SQLite kv_meta with strict defaults."""
        defaults: dict[str, Any] = {
            "yt_background_play": False,
            "yt_disable_ambient_mode": True,
            "yt_disable_hover_preview": True,
            "yt_auto_unload_minutes": 15,
            "yt_aura_theme": True,
            "yt_accent_player": True,
            "yt_clean_ui": True,
            "yt_hide_endscreen": True,
            "yt_hide_shorts": False,
            "yt_compact_header": True,
            "yt_cinema_compact": False,
            "yt_audio_focus_mode": "auto_pause",
            "yt_bottom_bar_mode": "youtube_controls",
            "yt_overlay_auto_lock": True,
            "yt_overlay_locked": True,
            "yt_overlay_opacity": 95,
            "yt_overlay_width": 512,
            "yt_overlay_height": 288,
            "yt_overlay_x": None,
            "yt_overlay_y": None,
        }
        saved = self.get_meta("youtube_lite_settings", None)
        if isinstance(saved, dict):
            for bkey in (
                "yt_background_play",
                "yt_disable_ambient_mode",
                "yt_disable_hover_preview",
                "yt_aura_theme",
                "yt_accent_player",
                "yt_clean_ui",
                "yt_hide_endscreen",
                "yt_hide_shorts",
                "yt_compact_header",
                "yt_cinema_compact",
                "yt_overlay_auto_lock",
                "yt_overlay_locked",
            ):
                if bkey in saved and saved[bkey] is not None:
                    defaults[bkey] = bool(saved[bkey])
            if "yt_audio_focus_mode" in saved and saved["yt_audio_focus_mode"] in ("auto_pause", "ducking", "off"):
                defaults["yt_audio_focus_mode"] = str(saved["yt_audio_focus_mode"])
            if "yt_bottom_bar_mode" in saved and saved["yt_bottom_bar_mode"] in ("youtube_controls", "hidden"):
                defaults["yt_bottom_bar_mode"] = str(saved["yt_bottom_bar_mode"])
            if "yt_auto_unload_minutes" in saved and saved["yt_auto_unload_minutes"] is not None:
                try:
                    defaults["yt_auto_unload_minutes"] = max(0, min(240, int(saved["yt_auto_unload_minutes"])))
                except Exception:
                    pass
            if "yt_overlay_opacity" in saved and saved["yt_overlay_opacity"] is not None:
                try:
                    defaults["yt_overlay_opacity"] = max(30, min(100, int(saved["yt_overlay_opacity"])))
                except Exception:
                    pass
            if "yt_overlay_width" in saved and saved["yt_overlay_width"] is not None:
                try:
                    defaults["yt_overlay_width"] = max(280, min(1920, int(saved["yt_overlay_width"])))
                except Exception:
                    pass
            if "yt_overlay_height" in saved and saved["yt_overlay_height"] is not None:
                try:
                    defaults["yt_overlay_height"] = max(158, min(1080, int(saved["yt_overlay_height"])))
                except Exception:
                    pass
            for ckey in ("yt_overlay_x", "yt_overlay_y"):
                if ckey in saved:
                    val = saved[ckey]
                    if val is None:
                        defaults[ckey] = None
                    else:
                        try:
                            defaults[ckey] = int(val)
                        except Exception:
                            defaults[ckey] = None
        return defaults

    def save_youtube_settings(self, patch: dict[str, Any]) -> dict[str, Any]:
        """Persist YouTube Lite settings patch into SQLite kv_meta."""
        cur = self.get_youtube_settings()
        if isinstance(patch, dict):
            for bkey in (
                "yt_background_play",
                "yt_disable_ambient_mode",
                "yt_disable_hover_preview",
                "yt_aura_theme",
                "yt_accent_player",
                "yt_clean_ui",
                "yt_hide_endscreen",
                "yt_hide_shorts",
                "yt_compact_header",
                "yt_cinema_compact",
                "yt_overlay_auto_lock",
                "yt_overlay_locked",
            ):
                if bkey in patch and patch[bkey] is not None:
                    cur[bkey] = bool(patch[bkey])
            if "yt_audio_focus_mode" in patch and patch["yt_audio_focus_mode"] in ("auto_pause", "ducking", "off"):
                cur["yt_audio_focus_mode"] = str(patch["yt_audio_focus_mode"])
            if "yt_bottom_bar_mode" in patch and patch["yt_bottom_bar_mode"] in ("youtube_controls", "hidden"):
                cur["yt_bottom_bar_mode"] = str(patch["yt_bottom_bar_mode"])
            if "yt_auto_unload_minutes" in patch and patch["yt_auto_unload_minutes"] is not None:
                try:
                    cur["yt_auto_unload_minutes"] = max(0, min(240, int(patch["yt_auto_unload_minutes"])))
                except Exception:
                    pass
            if "yt_overlay_opacity" in patch and patch["yt_overlay_opacity"] is not None:
                try:
                    cur["yt_overlay_opacity"] = max(30, min(100, int(patch["yt_overlay_opacity"])))
                except Exception:
                    pass
            if "yt_overlay_width" in patch and patch["yt_overlay_width"] is not None:
                try:
                    cur["yt_overlay_width"] = max(280, min(1920, int(patch["yt_overlay_width"])))
                except Exception:
                    pass
            if "yt_overlay_height" in patch and patch["yt_overlay_height"] is not None:
                try:
                    cur["yt_overlay_height"] = max(158, min(1080, int(patch["yt_overlay_height"])))
                except Exception:
                    pass
            for ckey in ("yt_overlay_x", "yt_overlay_y"):
                if ckey in patch:
                    val = patch[ckey]
                    if val is None:
                        cur[ckey] = None
                    else:
                        try:
                            cur[ckey] = int(val)
                        except Exception:
                            pass
        self.set_meta("youtube_lite_settings", cur)
        return cur

    # ========================================================================
    # USER PROFILE & SESSION SWITCHING (MULTI-USER ON SAME PC)
    # ========================================================================
    def set_active_user(
        self,
        uid: str,
        email: str = "",
        display_name: str = "",
        photo_url: str = "",
        provider: str = "email",
        is_guest: bool = False,
    ) -> dict[str, Any]:
        clean_uid = (uid or DEFAULT_GUEST_UID).strip() or DEFAULT_GUEST_UID
        now = time.time()
        with self._lock:
            conn = self._connect()
            try:
                existing = conn.execute("SELECT * FROM user_profiles WHERE uid = ?", (clean_uid,)).fetchone()
                if existing:
                    conn.execute(
                        """
                        UPDATE user_profiles
                        SET email = COALESCE(NULLIF(?, ''), email),
                            display_name = COALESCE(NULLIF(?, ''), display_name),
                            photo_url = COALESCE(NULLIF(?, ''), photo_url),
                            provider = ?,
                            is_guest = ?
                        WHERE uid = ?
                        """,
                        (email, display_name, photo_url, provider, 1 if is_guest else 0, clean_uid),
                    )
                else:
                    conn.execute(
                        """
                        INSERT INTO user_profiles (uid, email, display_name, photo_url, provider, is_guest, created_at, last_sync_at)
                        VALUES (?, ?, ?, ?, ?, ?, ?, 0)
                        """,
                        (
                            clean_uid,
                            email,
                            display_name or ("Utilizator Local" if is_guest else "Aura User"),
                            photo_url,
                            provider,
                            1 if is_guest else 0,
                            now,
                        ),
                    )
                conn.commit()
            finally:
                conn.close()

            self._active_uid = clean_uid
            self.set_meta("active_uid", clean_uid)
            return self.get_user_profile(clean_uid)

    def get_user_profile(self, uid: Optional[str] = None) -> dict[str, Any]:
        target = uid or self.active_uid
        with self._lock:
            conn = self._connect()
            try:
                row = conn.execute("SELECT * FROM user_profiles WHERE uid = ?", (target,)).fetchone()
                if not row:
                    return {
                        "uid": target,
                        "email": "",
                        "display_name": "Utilizator Local",
                        "photo_url": "",
                        "provider": "guest",
                        "is_guest": target == DEFAULT_GUEST_UID,
                        "created_at": time.time(),
                        "last_sync_at": 0.0,
                    }
                return {
                    "uid": row["uid"],
                    "email": row["email"] or "",
                    "display_name": row["display_name"] or "Aura User",
                    "photo_url": row["photo_url"] or "",
                    "provider": row["provider"] or "guest",
                    "is_guest": bool(row["is_guest"]),
                    "created_at": float(row["created_at"] or 0),
                    "last_sync_at": float(row["last_sync_at"] or 0),
                }
            finally:
                conn.close()

    def touch_user_sync(self, uid: Optional[str] = None) -> float:
        target = uid or self.active_uid
        now = time.time()
        with self._lock:
            conn = self._connect()
            try:
                conn.execute("UPDATE user_profiles SET last_sync_at = ? WHERE uid = ?", (now, target))
                conn.commit()
            finally:
                conn.close()
        return now

    # ========================================================================
    # PERMANENT CONVERSIONS LOG (NEVER LOST EVEN IF FILE DELETED FROM DISK!)
    # ========================================================================
    def record_conversion(
        self,
        entry: dict[str, Any],
        uid: Optional[str] = None,
        deleted_from_disk: Optional[bool] = None,
    ) -> None:
        target = uid or self.active_uid
        cid = str(entry.get("id") or f"conv_{int(time.time() * 1000)}")
        ts = float(entry.get("timestamp") or entry.get("created_at") or time.time())
        if deleted_from_disk is None:
            is_del = 1 if entry.get("deleted_from_disk") else 0
        else:
            is_del = 1 if deleted_from_disk else 0
        with self._lock:
            conn = self._connect()
            try:
                conn.execute(
                    """
                    INSERT INTO conversions (
                        id, uid, title, artist, album, platform, mode, format, quality,
                        duration, thumbnail, file_path, file_name, artwork_file_path,
                        file_size_mb, trimmed, loudnorm, has_fx, created_at, deleted_from_disk
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    ON CONFLICT(uid, id) DO UPDATE SET
                        file_path=CASE WHEN excluded.file_path != '' THEN excluded.file_path ELSE file_path END,
                        file_name=CASE WHEN excluded.file_name != '' THEN excluded.file_name ELSE file_name END,
                        file_size_mb=MAX(file_size_mb, excluded.file_size_mb),
                        deleted_from_disk=MIN(deleted_from_disk, excluded.deleted_from_disk)
                    """,
                    (
                        cid,
                        target,
                        str(entry.get("title") or ""),
                        str(entry.get("artist") or ""),
                        str(entry.get("album") or ""),
                        str(entry.get("platform") or ""),
                        str(entry.get("mode") or "audio"),
                        str(entry.get("format") or "").upper(),
                        str(entry.get("quality") or ""),
                        int(entry.get("duration") or 0),
                        str(entry.get("thumbnail") or ""),
                        str(entry.get("file_path") or ""),
                        str(entry.get("file_name") or ""),
                        str(entry.get("artwork_file_path") or ""),
                        float(entry.get("file_size_mb") or 0.0),
                        1 if entry.get("trimmed") else 0,
                        1 if entry.get("loudnorm") else 0,
                        1 if entry.get("has_fx") else 0,
                        ts,
                        is_del,
                    ),
                )
                conn.commit()
            finally:
                conn.close()
            self.mark_dirty()

    def mark_conversion_deleted_from_disk(self, file_path: str, uid: Optional[str] = None) -> None:
        """Keep the permanent DB record & stats intact, only flag that the local disk file was removed."""
        if not file_path:
            return
        target = uid or self.active_uid
        norm = str(Path(file_path)).lower()
        with self._lock:
            conn = self._connect()
            try:
                rows = conn.execute("SELECT id, file_path FROM conversions WHERE uid = ?", (target,)).fetchall()
                for r in rows:
                    if str(Path(r["file_path"] or "")).lower() == norm:
                        conn.execute(
                            "UPDATE conversions SET deleted_from_disk = 1 WHERE uid = ? AND id = ?",
                            (target, r["id"]),
                        )
                conn.commit()
            finally:
                conn.close()

    def list_conversions(
        self,
        uid: Optional[str] = None,
        limit: int = 300,
        include_deleted_from_disk: bool = True,
    ) -> list[dict[str, Any]]:
        target = uid or self.active_uid
        with self._lock:
            conn = self._connect()
            try:
                q = "SELECT * FROM conversions WHERE uid = ?"
                if not include_deleted_from_disk:
                    q += " AND deleted_from_disk = 0"
                q += " ORDER BY created_at DESC LIMIT ?"
                rows = conn.execute(q, (target, limit)).fetchall()
                return [
                    {
                        "id": r["id"],
                        "title": r["title"],
                        "artist": r["artist"],
                        "album": r["album"],
                        "platform": r["platform"],
                        "mode": r["mode"],
                        "format": r["format"],
                        "quality": r["quality"],
                        "duration": r["duration"],
                        "thumbnail": r["thumbnail"],
                        "file_path": r["file_path"],
                        "file_name": r["file_name"],
                        "artwork_file_path": r["artwork_file_path"],
                        "file_size_mb": round(float(r["file_size_mb"] or 0.0), 2),
                        "trimmed": bool(r["trimmed"]),
                        "loudnorm": bool(r["loudnorm"]),
                        "has_fx": bool(r["has_fx"]),
                        "timestamp": float(r["created_at"] or 0.0),
                        "deleted_from_disk": bool(r["deleted_from_disk"]),
                    }
                    for r in rows
                ]
            finally:
                conn.close()

    # ========================================================================
    # ACHIEVEMENTS STATE PERSISTENCE (PER UID)
    # ========================================================================
    def load_achievements_state(self, uid: Optional[str] = None) -> Optional[dict[str, Any]]:
        target = uid or self.active_uid
        with self._lock:
            conn = self._connect()
            try:
                row = conn.execute("SELECT state_json FROM achievements_store WHERE uid = ?", (target,)).fetchone()
                if not row:
                    return None
                return json.loads(row["state_json"])
            except Exception:
                return None
            finally:
                conn.close()

    def save_achievements_state(self, state: dict[str, Any], uid: Optional[str] = None) -> None:
        target = uid or self.active_uid
        with self._lock:
            conn = self._connect()
            try:
                conn.execute(
                    "INSERT INTO achievements_store (uid, state_json, updated_at) VALUES (?, ?, ?) "
                    "ON CONFLICT(uid) DO UPDATE SET state_json=excluded.state_json, updated_at=excluded.updated_at",
                    (target, json.dumps(state, ensure_ascii=False), time.time()),
                )
                conn.commit()
            finally:
                conn.close()
            self.mark_dirty()

    # ========================================================================
    # SPOTIFY PLAYS, ARTISTS CACHE, TOP CACHE & ARCHIVED WEEKLY/MONTHLY SNAPSHOTS
    # ========================================================================
    def upsert_or_dedup_spotify_play(self, ev: dict[str, Any], uid: Optional[str] = None) -> str:
        """Insert a Spotify play, upgrade a matching aura_live scrobble to spotify_sync, or skip duplicate.

        Returns 'inserted', 'upgraded', or 'duplicate'.
        """
        target = uid or self.active_uid
        ts = float(ev.get("ts") or time.time())
        tid = str(ev.get("track_id") or "").strip()
        title = str(ev.get("title") or "").strip()
        artist = str(ev.get("artist") or "").strip()
        src = str(ev.get("source") or "spotify_sync")
        dur_ms = int(ev.get("duration_ms") or 0)
        listened_ms = int(ev.get("listened_ms") or dur_ms or 180000)
        dur_s = min(max((dur_ms or 180000) / 1000.0, 30.0), 1200.0)
        search_window = max(150.0, dur_s + 120.0)

        incoming_cmp = {
            "ts": ts,
            "track_id": tid,
            "title": title,
            "artist": artist,
            "duration_ms": dur_ms,
            "source": src,
        }

        with self._lock:
            conn = self._connect()
            try:
                candidates = conn.execute(
                    """
                    SELECT id, ts, track_id, title, artist, artists_json, duration_ms, source
                    FROM spotify_plays
                    WHERE uid = ?
                      AND ABS(ts - ?) <= ?
                      AND ((? != '' AND track_id = ?) OR (? != '' AND LOWER(title) = LOWER(?)))
                    ORDER BY ABS(ts - ?) ASC
                    """,
                    (target, ts, search_window, tid, tid, title, title, ts),
                ).fetchall()

                matched_sync = None
                matched_live_candidates: list[sqlite3.Row] = []
                matched_other = None
                for row in candidates:
                    cand_cmp = {
                        "ts": float(row["ts"]),
                        "track_id": row["track_id"] or "",
                        "title": row["title"] or "",
                        "artist": row["artist"] or "",
                        "duration_ms": int(row["duration_ms"] or 0),
                        "source": row["source"] or "spotify_sync",
                    }
                    if not is_same_spotify_play(cand_cmp, incoming_cmp):
                        continue
                    r_src = cand_cmp["source"]
                    if r_src == "spotify_sync":
                        if matched_sync is None:
                            matched_sync = row
                    elif r_src == "aura_live":
                        matched_live_candidates.append(row)
                    else:
                        if matched_other is None:
                            matched_other = row

                # If an official spotify_sync arrives and matches an earlier aura_live scrobble
                # (and no spotify_sync already covers it), upgrade the aura_live row in-place
                # so we preserve exact played_at, full artist IDs, album, and popularity.
                if src == "spotify_sync" and matched_sync is None and matched_live_candidates:
                    expected_dt = max(0.0, dur_s - 25.0)
                    best_live = min(
                        matched_live_candidates,
                        key=lambda r: abs((ts - float(r["ts"])) - expected_dt),
                    )
                    conn.execute(
                        """
                        UPDATE spotify_plays
                        SET ts = ?,
                            track_id = COALESCE(NULLIF(?, ''), track_id),
                            uri = COALESCE(NULLIF(?, ''), uri),
                            title = COALESCE(NULLIF(?, ''), title),
                            artist = COALESCE(NULLIF(?, ''), artist),
                            artists_json = CASE WHEN ? != '[]' THEN ? ELSE artists_json END,
                            album = COALESCE(NULLIF(?, ''), album),
                            cover = COALESCE(NULLIF(?, ''), cover),
                            duration_ms = CASE WHEN ? > 0 THEN ? ELSE duration_ms END,
                            listened_ms = CASE WHEN ? > 0 THEN ? ELSE listened_ms END,
                            popularity = MAX(popularity, ?),
                            source = 'spotify_sync'
                        WHERE id = ?
                        """,
                        (
                            round(ts, 2),
                            tid,
                            str(ev.get("uri") or ""),
                            title,
                            artist,
                            json.dumps(ev.get("artists") or [], ensure_ascii=False),
                            json.dumps(ev.get("artists") or [], ensure_ascii=False),
                            str(ev.get("album") or ""),
                            str(ev.get("cover") or ""),
                            dur_ms,
                            dur_ms,
                            listened_ms,
                            listened_ms,
                            int(ev.get("popularity") or 0),
                            int(best_live["id"]),
                        ),
                    )
                    conn.commit()
                    self.mark_dirty()
                    return "upgraded"

                if matched_sync is not None or matched_live_candidates or matched_other is not None:
                    return "duplicate"

                conn.execute(
                    """
                    INSERT INTO spotify_plays (
                        uid, ts, track_id, uri, title, artist, artists_json,
                        album, cover, duration_ms, listened_ms, popularity, source
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        target,
                        round(ts, 2),
                        tid,
                        str(ev.get("uri") or ""),
                        title,
                        artist,
                        json.dumps(ev.get("artists") or [], ensure_ascii=False),
                        str(ev.get("album") or ""),
                        str(ev.get("cover") or ""),
                        dur_ms,
                        listened_ms,
                        int(ev.get("popularity") or 0),
                        src,
                    ),
                )
                conn.commit()
            finally:
                conn.close()
            self.mark_dirty()
            return "inserted"

    def insert_spotify_play(self, ev: dict[str, Any], uid: Optional[str] = None) -> bool:
        return self.upsert_or_dedup_spotify_play(ev, uid=uid) == "inserted"

    def has_spotify_plays_in_range(
        self,
        since_ts: float,
        until_ts: float,
        uid: Optional[str] = None,
    ) -> bool:
        target = uid or self.active_uid
        with self._lock:
            conn = self._connect()
            try:
                row = conn.execute(
                    "SELECT 1 FROM spotify_plays WHERE uid = ? AND ts >= ? AND ts <= ? LIMIT 1",
                    (target, float(since_ts), float(until_ts)),
                ).fetchone()
                return row is not None
            finally:
                conn.close()

    def cleanup_duplicate_spotify_plays(self) -> dict[str, int]:
        """Deduplicate historical aura_live vs spotify_sync duplicates, backfill missing artist IDs,
        and merge redundant name:... artist cache rows. Safe and idempotent.
        """
        stats = {"deleted_plays": 0, "backfilled_plays": 0, "merged_cache": 0}
        with self._lock:
            conn = self._connect()
            try:
                # 1) Merge redundant 'name:<lower>' entries in spotify_artists_cache into real Spotify ID rows
                cache_rows = conn.execute("SELECT * FROM spotify_artists_cache").fetchall()
                real_by_norm: dict[str, sqlite3.Row] = {}
                name_key_rows: list[sqlite3.Row] = []
                for cr in cache_rows:
                    ckey = str(cr["artist_key"] or "")
                    cname_norm = norm_artist_name(cr["name"] or "")
                    if ckey.startswith("name:") or not str(cr["artist_id"] or "").strip():
                        name_key_rows.append(cr)
                    elif cname_norm:
                        prev = real_by_norm.get(cname_norm)
                        if prev is None or (not prev["avatar"] and cr["avatar"]):
                            real_by_norm[cname_norm] = cr

                for nr in name_key_rows:
                    cname_norm = norm_artist_name(nr["name"] or "")
                    real = real_by_norm.get(cname_norm)
                    if not real:
                        continue
                    try:
                        nr_genres = json.loads(nr["genres_json"] or "[]")
                    except Exception:
                        nr_genres = []
                    try:
                        real_genres = json.loads(real["genres_json"] or "[]")
                    except Exception:
                        real_genres = []
                    if nr_genres and not real_genres:
                        conn.execute(
                            "UPDATE spotify_artists_cache SET genres_json = ?, genre_checked = 1 WHERE artist_key = ?",
                            (json.dumps(nr_genres, ensure_ascii=False), real["artist_key"]),
                        )
                    conn.execute(
                        "DELETE FROM spotify_artists_cache WHERE artist_key = ?",
                        (nr["artist_key"],),
                    )
                    stats["merged_cache"] += 1

                # 2) Build global normalized artist name -> real Spotify artist ID map
                known_name_to_id: dict[str, str] = {
                    n: str(r["artist_id"]) for n, r in real_by_norm.items() if str(r["artist_id"] or "").strip()
                }
                for prow in conn.execute("SELECT artists_json FROM spotify_plays WHERE artists_json != '[]'").fetchall():
                    try:
                        alist = json.loads(prow["artists_json"] or "[]")
                    except Exception:
                        continue
                    for a in alist:
                        if isinstance(a, dict):
                            aid = str(a.get("id") or "").strip()
                            aname = norm_artist_name(a.get("name") or "")
                            if aid and aname and aname not in known_name_to_id:
                                known_name_to_id[aname] = aid

                # 3) Deduplicate spotify_plays per uid
                uids = [r["uid"] for r in conn.execute("SELECT DISTINCT uid FROM spotify_plays").fetchall()]
                for u in uids:
                    rows = conn.execute(
                        "SELECT id, ts, track_id, title, artist, artists_json, duration_ms, source "
                        "FROM spotify_plays WHERE uid = ? ORDER BY ts ASC, id ASC",
                        (u,),
                    ).fetchall()
                    recs = []
                    for r in rows:
                        try:
                            alist = json.loads(r["artists_json"] or "[]")
                        except Exception:
                            alist = []
                        recs.append(
                            {
                                "id": int(r["id"]),
                                "ts": float(r["ts"]),
                                "track_id": r["track_id"] or "",
                                "title": r["title"] or "",
                                "artist": r["artist"] or "",
                                "artists": alist if isinstance(alist, list) else [],
                                "duration_ms": int(r["duration_ms"] or 0),
                                "source": r["source"] or "spotify_sync",
                            }
                        )

                    sync_recs = [x for x in recs if x["source"] == "spotify_sync"]
                    live_recs = [x for x in recs if x["source"] == "aura_live"]
                    used_sync_ids: set[int] = set()
                    delete_ids: set[int] = set()

                    # 3a) 1-to-1 match each aura_live scrobble to its official spotify_sync counterpart
                    for lr in live_recs:
                        dur_s = min(max((lr["duration_ms"] or 180000) / 1000.0, 30.0), 1200.0)
                        expected_dt = max(0.0, dur_s - 25.0)
                        best_s = None
                        best_score = None
                        for sr in sync_recs:
                            if sr["id"] in used_sync_ids:
                                continue
                            if not is_same_spotify_play(lr, sr):
                                continue
                            score = abs((sr["ts"] - lr["ts"]) - expected_dt)
                            if best_s is None or score < best_score:
                                best_s = sr
                                best_score = score
                        if best_s is not None:
                            used_sync_ids.add(best_s["id"])
                            delete_ids.add(lr["id"])

                    # 3b) Same-source duplicate sweep among surviving records
                    kept: list[dict[str, Any]] = []
                    for r in recs:
                        if r["id"] in delete_ids:
                            continue
                        dup_idx = None
                        for idx in range(len(kept) - 1, -1, -1):
                            prev = kept[idx]
                            if r["ts"] - prev["ts"] > 450.0:
                                break
                            if is_same_spotify_play(prev, r):
                                dup_idx = idx
                                break
                        if dup_idx is not None:
                            prev = kept[dup_idx]
                            prev_rich = (
                                1 if prev["source"] == "spotify_sync" else 0,
                                sum(1 for a in prev["artists"] if isinstance(a, dict) and a.get("id")),
                            )
                            cur_rich = (
                                1 if r["source"] == "spotify_sync" else 0,
                                sum(1 for a in r["artists"] if isinstance(a, dict) and a.get("id")),
                            )
                            if cur_rich > prev_rich:
                                delete_ids.add(prev["id"])
                                kept[dup_idx] = r
                            else:
                                delete_ids.add(r["id"])
                        else:
                            kept.append(r)

                    if delete_ids:
                        conn.executemany("DELETE FROM spotify_plays WHERE id = ?", [(did,) for did in delete_ids])
                        stats["deleted_plays"] += len(delete_ids)

                    # 3c) Backfill missing Spotify artist IDs on surviving plays (e.g. unmatched aura_live)
                    for r in kept:
                        alist = r["artists"]
                        if not alist and r["artist"]:
                            alist = [{"id": "", "name": a.strip()} for a in r["artist"].split(",") if a.strip()]
                        changed = False
                        new_alist = []
                        for a in alist:
                            if not isinstance(a, dict):
                                continue
                            aname = str(a.get("name") or "").strip()
                            aid = str(a.get("id") or "").strip()
                            if not aname:
                                continue
                            if not aid:
                                found_id = known_name_to_id.get(norm_artist_name(aname), "")
                                if found_id:
                                    aid = found_id
                                    changed = True
                            new_alist.append({"id": aid, "name": aname})
                        if changed:
                            conn.execute(
                                "UPDATE spotify_plays SET artists_json = ? WHERE id = ?",
                                (json.dumps(new_alist, ensure_ascii=False), r["id"]),
                            )
                            stats["backfilled_plays"] += 1

                conn.commit()
            finally:
                conn.close()

            if stats["deleted_plays"] or stats["backfilled_plays"] or stats["merged_cache"]:
                self.mark_dirty()
            return stats

    def load_spotify_plays(
        self,
        uid: Optional[str] = None,
        since_ts: Optional[float] = None,
        until_ts: Optional[float] = None,
        limit: int = 20000,
    ) -> list[dict[str, Any]]:
        target = uid or self.active_uid
        with self._lock:
            conn = self._connect()
            try:
                clauses = ["uid = ?"]
                params: list[Any] = [target]
                if since_ts is not None:
                    clauses.append("ts >= ?")
                    params.append(float(since_ts))
                if until_ts is not None:
                    clauses.append("ts <= ?")
                    params.append(float(until_ts))
                params.append(limit)
                q = f"SELECT * FROM spotify_plays WHERE {' AND '.join(clauses)} ORDER BY ts ASC LIMIT ?"
                rows = conn.execute(q, params).fetchall()
                out = []
                for r in rows:
                    try:
                        artists = json.loads(r["artists_json"] or "[]")
                    except Exception:
                        artists = []
                    out.append(
                        {
                            "ts": float(r["ts"]),
                            "track_id": r["track_id"],
                            "uri": r["uri"],
                            "title": r["title"],
                            "artist": r["artist"],
                            "artists": artists,
                            "album": r["album"],
                            "cover": r["cover"],
                            "duration_ms": int(r["duration_ms"] or 0),
                            "listened_ms": int(r["listened_ms"] or 0),
                            "popularity": int(r["popularity"] or 0),
                            "source": r["source"] or "spotify_sync",
                        }
                    )
                return out
            finally:
                conn.close()

    def upsert_spotify_artist(self, key: str, info: dict[str, Any]) -> None:
        if not key:
            return
        with self._lock:
            conn = self._connect()
            try:
                conn.execute(
                    """
                    INSERT INTO spotify_artists_cache
                    (artist_key, artist_id, name, avatar, genres_json, popularity, genre_checked, updated_at)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                    ON CONFLICT(artist_key) DO UPDATE SET
                        artist_id = COALESCE(NULLIF(excluded.artist_id, ''), artist_id),
                        name = COALESCE(NULLIF(excluded.name, ''), name),
                        avatar = COALESCE(NULLIF(excluded.avatar, ''), avatar),
                        genres_json = CASE WHEN excluded.genres_json != '[]' THEN excluded.genres_json ELSE genres_json END,
                        popularity = MAX(popularity, excluded.popularity),
                        genre_checked = MAX(genre_checked, excluded.genre_checked),
                        updated_at = excluded.updated_at
                    """,
                    (
                        key,
                        str(info.get("id") or ""),
                        str(info.get("name") or ""),
                        str(info.get("avatar") or ""),
                        json.dumps(info.get("genres") or [], ensure_ascii=False),
                        int(info.get("popularity") or 0),
                        1 if info.get("_genre_checked") else 0,
                        time.time(),
                    ),
                )
                conn.commit()
            finally:
                conn.close()

    def load_spotify_artists_cache(self) -> dict[str, dict[str, Any]]:
        with self._lock:
            conn = self._connect()
            try:
                rows = conn.execute("SELECT * FROM spotify_artists_cache").fetchall()
                out: dict[str, dict[str, Any]] = {}
                for r in rows:
                    try:
                        genres = json.loads(r["genres_json"] or "[]")
                    except Exception:
                        genres = []
                    out[r["artist_key"]] = {
                        "id": r["artist_id"] or "",
                        "name": r["name"] or "",
                        "avatar": r["avatar"] or "",
                        "genres": genres,
                        "popularity": int(r["popularity"] or 0),
                        "_genre_checked": bool(r["genre_checked"]),
                    }
                return out
            finally:
                conn.close()

    def save_spotify_top_cache(
        self,
        cache: dict[str, Any],
        last_sync_at: float,
        spotify_user_id: str = "",
        uid: Optional[str] = None,
    ) -> None:
        target = uid or self.active_uid
        with self._lock:
            conn = self._connect()
            try:
                conn.execute(
                    "INSERT INTO spotify_top_cache (uid, cache_json, last_sync_at, spotify_user_id) VALUES (?, ?, ?, ?) "
                    "ON CONFLICT(uid) DO UPDATE SET cache_json=excluded.cache_json, last_sync_at=excluded.last_sync_at, "
                    "spotify_user_id=COALESCE(NULLIF(excluded.spotify_user_id, ''), spotify_user_id)",
                    (target, json.dumps(cache, ensure_ascii=False), float(last_sync_at), spotify_user_id),
                )
                conn.commit()
            finally:
                conn.close()

    def load_spotify_top_cache(self, uid: Optional[str] = None) -> tuple[dict[str, Any], float, str]:
        target = uid or self.active_uid
        with self._lock:
            conn = self._connect()
            try:
                row = conn.execute("SELECT * FROM spotify_top_cache WHERE uid = ?", (target,)).fetchone()
                if not row:
                    return ({}, 0.0, "")
                try:
                    c = json.loads(row["cache_json"] or "{}")
                except Exception:
                    c = {}
                return (c, float(row["last_sync_at"] or 0.0), str(row["spotify_user_id"] or ""))
            finally:
                conn.close()

    def save_weekly_snapshot(self, week_key: str, report: dict[str, Any], uid: Optional[str] = None) -> None:
        target = uid or self.active_uid
        s = report.get("summary") or {}
        mins = int(s.get("minutes") or 0)
        plays = int(s.get("plays") or 0)
        changed = False
        with self._lock:
            conn = self._connect()
            try:
                prev = conn.execute(
                    "SELECT minutes, plays FROM weekly_snapshots WHERE uid = ? AND week_key = ?",
                    (target, week_key),
                ).fetchone()
                if prev is None or int(prev["minutes"] or 0) != mins or int(prev["plays"] or 0) != plays:
                    changed = True
                conn.execute(
                    """
                    INSERT INTO weekly_snapshots (uid, week_key, range_label, minutes, plays, report_json, updated_at)
                    VALUES (?, ?, ?, ?, ?, ?, ?)
                    ON CONFLICT(uid, week_key) DO UPDATE SET
                        range_label=excluded.range_label,
                        minutes=excluded.minutes,
                        plays=excluded.plays,
                        report_json=excluded.report_json,
                        updated_at=excluded.updated_at
                    """,
                    (
                        target,
                        week_key,
                        str(report.get("range_label") or ""),
                        mins,
                        plays,
                        json.dumps(report, ensure_ascii=False),
                        time.time(),
                    ),
                )
                conn.commit()
            finally:
                conn.close()
            if changed:
                self.mark_dirty()

    def get_weekly_snapshot(self, week_key: str, uid: Optional[str] = None) -> Optional[dict[str, Any]]:
        target = uid or self.active_uid
        with self._lock:
            conn = self._connect()
            try:
                row = conn.execute(
                    "SELECT report_json FROM weekly_snapshots WHERE uid = ? AND week_key = ?",
                    (target, week_key),
                ).fetchone()
                if not row:
                    return None
                return json.loads(row["report_json"])
            except Exception:
                return None
            finally:
                conn.close()

    def list_weekly_snapshots(self, uid: Optional[str] = None, limit: int = 24) -> list[dict[str, Any]]:
        target = uid or self.active_uid
        with self._lock:
            conn = self._connect()
            try:
                rows = conn.execute(
                    "SELECT week_key, range_label, minutes, plays, report_json, updated_at "
                    "FROM weekly_snapshots WHERE uid = ? ORDER BY week_key DESC LIMIT ?",
                    (target, limit),
                ).fetchall()
                out = []
                for r in rows:
                    try:
                        rep = json.loads(r["report_json"])
                    except Exception:
                        rep = {}
                    out.append(
                        {
                            "week_key": r["week_key"],
                            "range_label": r["range_label"],
                            "minutes": int(r["minutes"] or 0),
                            "plays": int(r["plays"] or 0),
                            "report": rep,
                            "updated_at": float(r["updated_at"] or 0),
                        }
                    )
                return out
            finally:
                conn.close()

    def save_monthly_wrapped_snapshot(self, month_key: str, wrapped: dict[str, Any], uid: Optional[str] = None) -> None:
        target = uid or self.active_uid
        s = wrapped.get("summary") or {}
        mins = int(s.get("minutes") or 0)
        plays = int(s.get("plays") or 0)
        changed = False
        with self._lock:
            conn = self._connect()
            try:
                prev = conn.execute(
                    "SELECT minutes, plays FROM monthly_wrapped_snapshots WHERE uid = ? AND month_key = ?",
                    (target, month_key),
                ).fetchone()
                if prev is None or int(prev["minutes"] or 0) != mins or int(prev["plays"] or 0) != plays:
                    changed = True
                conn.execute(
                    """
                    INSERT INTO monthly_wrapped_snapshots (uid, month_key, month_label, minutes, plays, wrapped_json, updated_at)
                    VALUES (?, ?, ?, ?, ?, ?, ?)
                    ON CONFLICT(uid, month_key) DO UPDATE SET
                        month_label=excluded.month_label,
                        minutes=excluded.minutes,
                        plays=excluded.plays,
                        wrapped_json=excluded.wrapped_json,
                        updated_at=excluded.updated_at
                    """,
                    (
                        target,
                        month_key,
                        str(wrapped.get("month_label") or ""),
                        mins,
                        plays,
                        json.dumps(wrapped, ensure_ascii=False),
                        time.time(),
                    ),
                )
                conn.commit()
            finally:
                conn.close()
            if changed:
                self.mark_dirty()

    def get_monthly_wrapped_snapshot(self, month_key: str, uid: Optional[str] = None) -> Optional[dict[str, Any]]:
        target = uid or self.active_uid
        with self._lock:
            conn = self._connect()
            try:
                row = conn.execute(
                    "SELECT wrapped_json FROM monthly_wrapped_snapshots WHERE uid = ? AND month_key = ?",
                    (target, month_key),
                ).fetchone()
                if not row:
                    return None
                return json.loads(row["wrapped_json"])
            except Exception:
                return None
            finally:
                conn.close()

    def list_monthly_wrapped_snapshots(self, uid: Optional[str] = None, limit: int = 24) -> list[dict[str, Any]]:
        target = uid or self.active_uid
        with self._lock:
            conn = self._connect()
            try:
                rows = conn.execute(
                    "SELECT month_key, month_label, minutes, plays, wrapped_json, updated_at "
                    "FROM monthly_wrapped_snapshots WHERE uid = ? ORDER BY month_key DESC LIMIT ?",
                    (target, limit),
                ).fetchall()
                out = []
                for r in rows:
                    try:
                        wr = json.loads(r["wrapped_json"])
                    except Exception:
                        wr = {}
                    out.append(
                        {
                            "month_key": r["month_key"],
                            "month_label": r["month_label"],
                            "minutes": int(r["minutes"] or 0),
                            "plays": int(r["plays"] or 0),
                            "wrapped": wr,
                            "updated_at": float(r["updated_at"] or 0),
                        }
                    )
                return out
            finally:
                conn.close()

    # ========================================================================
    # CUSTOM FX PRESETS IN SQLITE
    # ========================================================================
    def save_fx_presets(self, presets: list[dict[str, Any]], uid: Optional[str] = None) -> None:
        target = uid or self.active_uid
        with self._lock:
            conn = self._connect()
            try:
                conn.execute("DELETE FROM custom_fx_presets WHERE uid = ?", (target,))
                now = time.time()
                for p in presets:
                    pid = str(p.get("id") or f"p_{int(now * 1000)}")
                    conn.execute(
                        "INSERT OR REPLACE INTO custom_fx_presets (uid, preset_id, name, fx_json, created_at) VALUES (?, ?, ?, ?, ?)",
                        (target, pid, str(p.get("name") or "Preset"), json.dumps(p.get("fx") or {}, ensure_ascii=False), now),
                    )
                conn.commit()
            finally:
                conn.close()
            self.mark_dirty()

    def load_fx_presets(self, uid: Optional[str] = None) -> list[dict[str, Any]]:
        target = uid or self.active_uid
        with self._lock:
            conn = self._connect()
            try:
                rows = conn.execute(
                    "SELECT preset_id, name, fx_json FROM custom_fx_presets WHERE uid = ? ORDER BY created_at ASC",
                    (target,),
                ).fetchall()
                out = []
                for r in rows:
                    try:
                        fx = json.loads(r["fx_json"] or "{}")
                    except Exception:
                        fx = {}
                    out.append({"id": r["preset_id"], "name": r["name"], "fx": fx})
                return out
            finally:
                conn.close()

    # ========================================================================
    # LEGACY JSON -> SQLITE AUTOMATIC MIGRATION (RUNS ONCE, ZERO DATA LOSS!)
    # ========================================================================
    def migrate_legacy_json_if_needed(self) -> dict[str, int]:
        if self.get_meta("legacy_json_migrated_v1"):
            return {"migrated": 0}
        counts = {"conversions": 0, "spotify_plays": 0, "artists": 0, "presets": 0, "achievements": 0}
        try:
            # 1) history.json -> conversions
            hist_p = RUNTIME_DIR / "history.json"
            if hist_p.exists():
                items = json.loads(hist_p.read_text(encoding="utf-8"))
                if isinstance(items, list):
                    for it in items:
                        if isinstance(it, dict):
                            self.record_conversion(it, uid=DEFAULT_GUEST_UID)
                            counts["conversions"] += 1

            # 2) achievements.json -> achievements_store
            ach_p = RUNTIME_DIR / "achievements.json"
            if ach_p.exists():
                raw_ach = json.loads(ach_p.read_text(encoding="utf-8"))
                if isinstance(raw_ach, dict) and not self.load_achievements_state(DEFAULT_GUEST_UID):
                    self.save_achievements_state(raw_ach, uid=DEFAULT_GUEST_UID)
                    counts["achievements"] = 1

            # 3) spotify_stats.json -> spotify_plays + artists_cache + top_cache
            sp_p = RUNTIME_DIR / "spotify_stats.json"
            if sp_p.exists():
                raw_sp = json.loads(sp_p.read_text(encoding="utf-8"))
                if isinstance(raw_sp, dict):
                    for ak, av in (raw_sp.get("artists_cache") or {}).items():
                        if isinstance(av, dict):
                            self.upsert_spotify_artist(ak, av)
                            counts["artists"] += 1
                    for ev in raw_sp.get("events") or []:
                        if isinstance(ev, dict):
                            if self.insert_spotify_play(ev, uid=DEFAULT_GUEST_UID):
                                counts["spotify_plays"] += 1
                    if raw_sp.get("spotify_top_cache"):
                        self.save_spotify_top_cache(
                            raw_sp["spotify_top_cache"],
                            float(raw_sp.get("last_sync_at") or 0.0),
                            str(raw_sp.get("user_id") or ""),
                            uid=DEFAULT_GUEST_UID,
                        )

            # 4) fx_presets.json -> custom_fx_presets
            fx_p = RUNTIME_DIR / "fx_presets.json"
            if fx_p.exists():
                raw_fx = json.loads(fx_p.read_text(encoding="utf-8"))
                if isinstance(raw_fx, list) and raw_fx:
                    self.save_fx_presets(raw_fx, uid=DEFAULT_GUEST_UID)
                    counts["presets"] = len(raw_fx)
        except Exception:
            pass

        self.set_meta("legacy_json_migrated_v1", True)
        return counts

    # ========================================================================
    # COPY GUEST DATA INTO NEWLY SIGNED-IN CLOUD UID (NON-DESTRUCTIVE UPGRADE!)
    # ========================================================================
    def merge_guest_into_uid(self, target_uid: str) -> None:
        if not target_uid or target_uid == DEFAULT_GUEST_UID:
            return
        # Merge conversions
        for c in self.list_conversions(uid=DEFAULT_GUEST_UID, limit=500):
            self.record_conversion(c, uid=target_uid)
        # Merge Spotify plays
        for ev in self.load_spotify_plays(uid=DEFAULT_GUEST_UID, limit=20000):
            self.insert_spotify_play(ev, uid=target_uid)
        # Merge top cache if target has none
        t_top, t_sync, _ = self.load_spotify_top_cache(target_uid)
        if not t_top:
            g_top, g_sync, g_spid = self.load_spotify_top_cache(DEFAULT_GUEST_UID)
            if g_top:
                self.save_spotify_top_cache(g_top, g_sync, g_spid, uid=target_uid)
        # Merge FX presets
        g_presets = self.load_fx_presets(DEFAULT_GUEST_UID)
        t_presets = self.load_fx_presets(target_uid)
        if g_presets:
            by_id = {p["id"]: p for p in t_presets}
            for p in g_presets:
                by_id.setdefault(p["id"], p)
            self.save_fx_presets(list(by_id.values()), uid=target_uid)
        # Merge archived weekly snapshots
        for wk in self.list_weekly_snapshots(uid=DEFAULT_GUEST_UID, limit=52):
            existing = self.get_weekly_snapshot(wk["week_key"], uid=target_uid)
            ex_plays = int(((existing or {}).get("summary") or {}).get("plays") or 0)
            if not existing or wk["plays"] > ex_plays:
                self.save_weekly_snapshot(wk["week_key"], wk["report"], uid=target_uid)
        # Merge archived monthly wrapped snapshots
        for mo in self.list_monthly_wrapped_snapshots(uid=DEFAULT_GUEST_UID, limit=36):
            existing = self.get_monthly_wrapped_snapshot(mo["month_key"], uid=target_uid)
            ex_plays = int(((existing or {}).get("summary") or {}).get("plays") or 0)
            if not existing or mo["plays"] > ex_plays:
                self.save_monthly_wrapped_snapshot(mo["month_key"], mo["wrapped"], uid=target_uid)

    # ========================================================================
    # VAULT TELEMETRY SUMMARY (FOR ACCOUNT & DATABASE MODAL)
    # ========================================================================
    def get_vault_stats(self, uid: Optional[str] = None) -> dict[str, Any]:
        target = uid or self.active_uid
        with self._lock:
            conn = self._connect()
            try:
                conv_row = conn.execute(
                    "SELECT COUNT(*) AS cnt, COALESCE(SUM(file_size_mb), 0) AS total_mb FROM conversions WHERE uid = ?",
                    (target,),
                ).fetchone()
                sp_cnt = conn.execute("SELECT COUNT(*) AS cnt, COALESCE(SUM(listened_ms), 0) AS ms FROM spotify_plays WHERE uid = ?", (target,)).fetchone()
                wk_cnt = conn.execute("SELECT COUNT(*) AS cnt FROM weekly_snapshots WHERE uid = ?", (target,)).fetchone()
                mo_cnt = conn.execute("SELECT COUNT(*) AS cnt FROM monthly_wrapped_snapshots WHERE uid = ?", (target,)).fetchone()
                fx_cnt = conn.execute("SELECT COUNT(*) AS cnt FROM custom_fx_presets WHERE uid = ?", (target,)).fetchone()
                db_kb = round(self.db_path.stat().st_size / 1024, 1) if self.db_path.exists() else 0.0
                return {
                    "uid": target,
                    "db_file": str(self.db_path),
                    "db_size_kb": db_kb,
                    "dirty_rev": self._dirty_rev,
                    "conversions_total": int(conv_row["cnt"] or 0),
                    "conversions_mb": round(float(conv_row["total_mb"] or 0.0), 1),
                    "spotify_plays_total": int(sp_cnt["cnt"] or 0),
                    "spotify_minutes_total": round(float(sp_cnt["ms"] or 0.0) / 60000.0),
                    "weekly_archives": int(wk_cnt["cnt"] or 0),
                    "monthly_archives": int(mo_cnt["cnt"] or 0),
                    "fx_presets_total": int(fx_cnt["cnt"] or 0),
                }
            finally:
                conn.close()


aura_db = AuraDatabase()
