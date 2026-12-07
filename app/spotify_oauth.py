from __future__ import annotations

import base64
import hashlib
import json
import secrets
import time
import webbrowser
from typing import Any, Optional
from urllib.parse import urlencode

import httpx

from .paths import RUNTIME_DIR

SPOTIFY_AUTH_FILE = RUNTIME_DIR / "spotify_auth.json"
SPOTIFY_AUTH_URL = "https://accounts.spotify.com/authorize"
SPOTIFY_TOKEN_URL = "https://accounts.spotify.com/api/token"
SPOTIFY_API_BASE = "https://api.spotify.com/v1"

SPOTIFY_SCOPES = " ".join(
    [
        "streaming",
        "user-read-email",
        "user-read-private",
        "user-library-read",
        "user-library-modify",
        "user-follow-read",
        "user-follow-modify",
        "playlist-read-private",
        "playlist-read-collaborative",
        "playlist-modify-private",
        "playlist-modify-public",
        "ugc-image-upload",
        "user-read-playback-state",
        "user-modify-playback-state",
        "user-read-recently-played",
        "user-top-read",
    ]
)


def _b64url(raw: bytes) -> str:
    return base64.urlsafe_b64encode(raw).rstrip(b"=").decode("ascii")


def _pkce_pair() -> tuple[str, str]:
    verifier = _b64url(secrets.token_bytes(48))
    challenge = _b64url(hashlib.sha256(verifier.encode("ascii")).digest())
    return verifier, challenge


def _upgrade_spotify_image_url(url: str) -> str:
    """Upgrade tiny 60px/64px Spotify CDN thumbnail URLs so artwork is never pixelated."""
    u = str(url or "").strip()
    if not u:
        return ""
    if "mosaic.scdn.co/60/" in u:
        return u.replace("mosaic.scdn.co/60/", "mosaic.scdn.co/300/")
    if "i.scdn.co/image/ab67616d00004851" in u:
        return u.replace("ab67616d00004851", "ab67616d00001e02")
    return u


def _pick_spotify_images(images: Any, fallback: str = "") -> tuple[str, str]:
    """Return (cover_hd, cover_medium) — 640px for HD cards and ~300px for compact tiles, never 64x64."""
    valid = [im for im in (images or []) if isinstance(im, dict) and im.get("url")]
    if not valid:
        fb = _upgrade_spotify_image_url(fallback)
        return fb, fb
    ordered = sorted(valid, key=lambda im: int(im.get("width") or 640), reverse=True)
    cover_hd = str(ordered[0].get("url") or "")
    med_tier = [im for im in ordered if 220 <= int(im.get("width") or 0) <= 420]
    if med_tier:
        cover_med = str(med_tier[0].get("url") or cover_hd)
    else:
        decent = [im for im in ordered if int(im.get("width") or 640) >= 200]
        cover_med = str(decent[-1].get("url") or cover_hd) if decent else cover_hd
    return _upgrade_spotify_image_url(cover_hd), _upgrade_spotify_image_url(cover_med)


def _normalize_track(tr: dict[str, Any], index: int = 1, added_at: str = "") -> Optional[dict[str, Any]]:
    if not tr or not isinstance(tr, dict):
        return None
    if tr.get("is_local"):
        return None
    tid = str(tr.get("id") or "")
    uri = str(tr.get("uri") or "")
    if not tid and not uri:
        return None
    album = tr.get("album") or {}
    images = album.get("images") or []
    cover_hd, cover_sm = _pick_spotify_images(images)
    artists_meta = [
        {"id": str(a.get("id") or ""), "name": str(a.get("name") or "")}
        for a in (tr.get("artists") or [])
        if isinstance(a, dict) and a.get("name")
    ]
    artists = [a["name"] for a in artists_meta]
    artist_str = ", ".join(artists) or "Unknown Artist"
    rel_date = str(album.get("release_date") or "")
    rel_year = int(rel_date[:4]) if len(rel_date) >= 4 and rel_date[:4].isdigit() else None
    dur_ms = int(tr.get("duration_ms") or 0)
    return {
        "index": index,
        "id": tid,
        "uri": uri or f"spotify:track:{tid}",
        "source_url": f"https://open.spotify.com/track/{tid}" if tid else "",
        "title": str(tr.get("name") or "Unknown Track"),
        "artist": artist_str,
        "artists_meta": artists_meta,
        "album": str(album.get("name") or ""),
        "album_id": str(album.get("id") or ""),
        "album_type": str(album.get("album_type") or ""),
        "label": str(album.get("label") or ""),
        "release_date": rel_date,
        "release_year": rel_year,
        "year": rel_date[:4] if len(rel_date) >= 4 else "",
        "disc_number": int(tr.get("disc_number") or 1),
        "track_number": int(tr.get("track_number") or index),
        "added_at": str(added_at or ""),
        "duration_ms": dur_ms,
        "duration": round(dur_ms / 1000),
        "explicit": bool(tr.get("explicit")),
        "popularity": int(tr.get("popularity") or 0),
        "preview_url": str(tr.get("preview_url") or ""),
        "isrc": str((tr.get("external_ids") or {}).get("isrc") or ""),
        "thumbnail": cover_hd or cover_sm,
        "cover_square": cover_hd or cover_sm,
        "cover_small": cover_sm or cover_hd,
        "cover_enriched": True,
    }


class SpotifySessionManager:
    def __init__(self) -> None:
        self._pending_state: str = ""
        self._pending_verifier: str = ""
        self._pending_redirect: str = ""
        self._pending_client_id: str = ""
        self._http_client: Optional[httpx.AsyncClient] = None
        self._boot_cache: dict[str, tuple[float, Any]] = {}
        self._inflight: dict[str, Any] = {}
        self.data: dict[str, Any] = self._load()

    def invalidate_cache(self, key: Optional[str] = None) -> None:
        if key is None:
            self._boot_cache.clear()
        else:
            self._boot_cache.pop(key, None)

    def get_cache(self, key: str, ttl: float = 90.0) -> Any:
        entry = self._boot_cache.get(key)
        if not entry:
            return None
        ts, val = entry
        if (time.monotonic() - ts) <= ttl:
            return val
        self._boot_cache.pop(key, None)
        return None

    def set_cache(self, key: str, val: Any) -> Any:
        self._boot_cache[key] = (time.monotonic(), val)
        return val

    async def get_cached_or_fetch(
        self,
        key: str,
        fetcher: Any,
        ttl: float = 90.0,
        fresh: bool = False,
    ) -> Any:
        """Single-flight cache helper: joins in-flight boot preload instead of firing duplicate Spotify calls."""
        import asyncio as _aio

        if not fresh:
            cached = self.get_cache(key, ttl=ttl)
            if cached is not None:
                return cached
            inflight = self._inflight.get(key)
            if inflight is not None and not inflight.done():
                return await _aio.shield(inflight)

        task = _aio.create_task(fetcher())
        self._inflight[key] = task
        try:
            res = await _aio.shield(task)
            self.set_cache(key, res)
            return res
        finally:
            if self._inflight.get(key) is task:
                self._inflight.pop(key, None)

    async def preload_boot_cache(self, progress_cb: Any = None) -> dict[str, Any]:
        """Pre-fetch Spotify playlists, Home Hub & What's New concurrently right at app startup."""
        import asyncio as _aio

        if not (self.data.get("access_token") and self.data.get("client_id")):
            return {"connected": False}
        if progress_cb:
            try:
                progress_cb(46, "Se conectează la contul tău Spotify Live...")
            except Exception:
                pass
        try:
            pls_res, home_res, wn_res = await _aio.gather(
                self.get_cached_or_fetch("playlists", lambda: self.get_playlists(limit=50), ttl=120.0),
                self.get_cached_or_fetch("home_rich", lambda: self.get_home_rich(), ttl=120.0),
                self.get_cached_or_fetch("whats_new", lambda: self.get_whats_new(), ttl=120.0),
                return_exceptions=True,
            )
            if progress_cb:
                try:
                    progress_cb(68, "Spotify Live pre-încărcat în memorie!")
                except Exception:
                    pass
            return {"connected": True, "playlists": isinstance(pls_res, list), "home": isinstance(home_res, dict)}
        except Exception:
            return {"connected": True, "error": True}

    def _client(self) -> httpx.AsyncClient:
        if self._http_client is None or self._http_client.is_closed:
            self._http_client = httpx.AsyncClient(
                timeout=15.0,
                limits=httpx.Limits(max_connections=8, max_keepalive_connections=4),
            )
        return self._http_client

    async def close(self) -> None:
        if self._http_client is not None and not self._http_client.is_closed:
            await self._http_client.aclose()
            self._http_client = None

    def _load(self) -> dict[str, Any]:
        if SPOTIFY_AUTH_FILE.exists():
            try:
                return json.loads(SPOTIFY_AUTH_FILE.read_text(encoding="utf-8"))
            except Exception:
                pass
        return {}

    def _save(self) -> None:
        SPOTIFY_AUTH_FILE.parent.mkdir(parents=True, exist_ok=True)
        SPOTIFY_AUTH_FILE.write_text(json.dumps(self.data, indent=2, ensure_ascii=False), encoding="utf-8")

    def get_public_status(self, redirect_uri: str = "http://127.0.0.1:8765/api/spotify/callback") -> dict[str, Any]:
        profile = self.data.get("profile") or {}
        connected = bool(self.data.get("access_token") and self.data.get("client_id"))
        product = str(profile.get("product") or "").lower()
        # In Spotify 2026 Dev Mode, /me may omit `product` (and Dev Mode already requires Premium);
        # only treat as Free when Spotify explicitly reports "free" / "open".
        is_premium = product not in ("free", "open")
        return {
            "connected": connected,
            "client_id": str(self.data.get("client_id") or ""),
            "redirect_uri": redirect_uri,
            "user": {
                "id": profile.get("id") or "",
                "display_name": profile.get("display_name") or profile.get("id") or "",
                "email": profile.get("email") or "",
                "product": product or "premium",
                "is_premium": is_premium,
                "avatar": (profile.get("images") or [{}])[0].get("url", "") if profile.get("images") else "",
                "country": profile.get("country") or "",
            }
            if connected
            else None,
        }

    def start_oauth(self, client_id: str, redirect_uri: str, open_browser: bool = True) -> dict[str, Any]:
        cid = (client_id or "").strip()
        if len(cid) < 16:
            raise ValueError("Introdu un Spotify Client ID valid (din Spotify Developer Dashboard).")
        verifier, challenge = _pkce_pair()
        state = secrets.token_urlsafe(24)
        self._pending_state = state
        self._pending_verifier = verifier
        self._pending_redirect = redirect_uri
        self._pending_client_id = cid

        # Remember Client ID immediately
        self.data["client_id"] = cid
        self._save()

        params = {
            "response_type": "code",
            "client_id": cid,
            "scope": SPOTIFY_SCOPES,
            "redirect_uri": redirect_uri,
            "state": state,
            "code_challenge_method": "S256",
            "code_challenge": challenge,
            "show_dialog": "true",
        }
        auth_url = f"{SPOTIFY_AUTH_URL}?{urlencode(params)}"
        if open_browser:
            try:
                webbrowser.open(auth_url)
            except Exception:
                pass
        return {"auth_url": auth_url, "redirect_uri": redirect_uri}

    async def handle_callback(self, code: str, state: str) -> dict[str, Any]:
        if not state or state != self._pending_state:
            raise ValueError("Parametrul OAuth state nu corespunde. Încearcă să te conectezi din nou.")
        if not code:
            raise ValueError("Codul de autorizare Spotify lipsește.")

        payload = {
            "grant_type": "authorization_code",
            "code": code,
            "redirect_uri": self._pending_redirect,
            "client_id": self._pending_client_id,
            "code_verifier": self._pending_verifier,
        }
        client = self._client()
        r = await client.post(SPOTIFY_TOKEN_URL, data=payload)
        if r.status_code != 200:
            raise RuntimeError(f"Spotify token error ({r.status_code}): {r.text[:240]}")
        tok = r.json()

        self.data.update(
            {
                "client_id": self._pending_client_id,
                "access_token": tok["access_token"],
                "refresh_token": tok.get("refresh_token") or self.data.get("refresh_token") or "",
                "expires_at": time.time() + int(tok.get("expires_in") or 3600),
                "scope": tok.get("scope") or SPOTIFY_SCOPES,
            }
        )
        self._save()
        await self.refresh_profile()
        return self.get_public_status(self._pending_redirect)

    def disconnect(self) -> None:
        self.invalidate_cache()
        saved_cid = self.data.get("client_id") or ""
        self.data = {"client_id": saved_cid} if saved_cid else {}
        self._save()

    async def get_valid_token(self) -> str:
        tok = self.data.get("access_token") or ""
        if not tok:
            raise PermissionError("Contul Spotify nu este conectat.")
        exp = float(self.data.get("expires_at") or 0)
        if time.time() >= exp - 240:
            await self._refresh_access_token()
        return str(self.data["access_token"])

    async def _refresh_access_token(self) -> None:
        rt = self.data.get("refresh_token") or ""
        cid = self.data.get("client_id") or ""
        if not rt or not cid:
            raise PermissionError("Sesiunea Spotify a expirat. Conectează-te din nou.")
        payload = {
            "grant_type": "refresh_token",
            "refresh_token": rt,
            "client_id": cid,
        }
        client = self._client()
        r = await client.post(SPOTIFY_TOKEN_URL, data=payload)
        if r.status_code != 200:
            raise PermissionError(f"Nu s-a putut reînnoi token-ul Spotify ({r.status_code}).")
        tok = r.json()
        self.data["access_token"] = tok["access_token"]
        if tok.get("refresh_token"):
            self.data["refresh_token"] = tok["refresh_token"]
        self.data["expires_at"] = time.time() + int(tok.get("expires_in") or 3600)
        self._save()

    async def api_request(
        self,
        method: str,
        path: str,
        params: Optional[dict[str, Any]] = None,
        json_body: Optional[dict[str, Any]] = None,
    ) -> Any:
        token = await self.get_valid_token()
        url = path if path.startswith("http") else f"{SPOTIFY_API_BASE}{path}"
        headers = {"Authorization": f"Bearer {token}"}
        client = self._client()
        r = await client.request(method, url, headers=headers, params=params, json=json_body)
        if r.status_code == 401:
            await self._refresh_access_token()
            headers["Authorization"] = f"Bearer {self.data['access_token']}"
            r = await client.request(method, url, headers=headers, params=params, json=json_body)
        if r.status_code == 204:
            return {"ok": True}
        if r.status_code >= 400:
            detail = r.text[:240]
            try:
                detail = (r.json().get("error") or {}).get("message") or detail
            except Exception:
                pass
            raise RuntimeError(f"Spotify API ({r.status_code}): {detail}")
        return r.json() if r.content else {"ok": True}

    async def refresh_profile(self) -> dict[str, Any]:
        prof = await self.api_request("GET", "/me")
        self.data["profile"] = prof
        self._save()
        return prof

    async def get_playlists(self, limit: int = 50) -> list[dict[str, Any]]:
        out: list[dict[str, Any]] = []
        offset = 0
        while offset < 150:
            d = await self.api_request("GET", "/me/playlists", params={"limit": min(50, limit), "offset": offset})
            items = d.get("items") or []
            for pl in items:
                if not pl:
                    continue
                imgs = pl.get("images") or []
                pl_hd, pl_med = _pick_spotify_images(imgs)
                # Spotify 2026 Web API renamed playlist.tracks -> playlist.items
                pl_contents = pl.get("items") if isinstance(pl.get("items"), dict) else (pl.get("tracks") or {})
                total_cnt = int((pl_contents or {}).get("total") or 0)
                out.append(
                    {
                        "id": pl.get("id") or "",
                        "name": pl.get("name") or "Playlist",
                        "description": pl.get("description") or "",
                        "owner": (pl.get("owner") or {}).get("display_name") or "",
                        "owner_id": (pl.get("owner") or {}).get("id") or "",
                        "total_tracks": total_cnt,
                        "public": bool(pl.get("public")),
                        "collaborative": bool(pl.get("collaborative")),
                        "snapshot_id": str(pl.get("snapshot_id") or ""),
                        "thumbnail": pl_hd,
                        "cover_small": pl_med,
                        "uri": pl.get("uri") or "",
                        "source_url": (pl.get("external_urls") or {}).get("spotify") or "",
                    }
                )
            if not d.get("next") or len(items) < 50:
                break
            offset += 50
        return out

    async def get_playlist_full(self, playlist_id: str, max_tracks: int = 400) -> dict[str, Any]:
        meta = await self.api_request("GET", f"/playlists/{playlist_id}")
        imgs = meta.get("images") or []
        cover = imgs[0].get("url", "") if imgs else ""
        tracks: list[dict[str, Any]] = []
        # Spotify 2026 Web API uses `items` paging object (with entry["item"]) instead of `tracks` (entry["track"])
        page = meta.get("items") if isinstance(meta.get("items"), dict) else (meta.get("tracks") or {})
        if not page or not isinstance(page.get("items"), list):
            try:
                page = await self.api_request("GET", f"/playlists/{playlist_id}/items", params={"limit": 100})
            except Exception:
                try:
                    page = await self.api_request("GET", f"/playlists/{playlist_id}/tracks", params={"limit": 100})
                except Exception:
                    page = {}

        idx = 1
        while page and len(tracks) < max_tracks:
            for entry in page.get("items") or []:
                if not isinstance(entry, dict):
                    continue
                raw_tr = entry.get("item") or entry.get("track")
                tr = _normalize_track(raw_tr, idx, added_at=str(entry.get("added_at") or ""))
                if tr:
                    tracks.append(tr)
                    idx += 1
                    if len(tracks) >= max_tracks:
                        break
            nxt = page.get("next")
            if not nxt or len(tracks) >= max_tracks:
                break
            page = await self.api_request("GET", nxt)

        total_obj = meta.get("items") if isinstance(meta.get("items"), dict) else (meta.get("tracks") or {})
        owner_obj = meta.get("owner") or {}
        return {
            "platform": "spotify",
            "content_type": "playlist",
            "id": meta.get("id") or playlist_id,
            "uri": meta.get("uri") or f"spotify:playlist:{playlist_id}",
            "source_url": (meta.get("external_urls") or {}).get("spotify")
            or f"https://open.spotify.com/playlist/{playlist_id}",
            "title": meta.get("name") or "Spotify Playlist",
            "artist": owner_obj.get("display_name") or "Spotify",
            "owner_id": owner_obj.get("id") or "",
            "public": bool(meta.get("public")),
            "collaborative": bool(meta.get("collaborative")),
            "snapshot_id": str(meta.get("snapshot_id") or ""),
            "description": meta.get("description") or "",
            "total_tracks": int((total_obj or {}).get("total") or len(tracks)),
            "thumbnail": cover,
            "cover_square": cover,
            "cover_wide": cover,
            "duration": sum(t["duration"] for t in tracks),
            "audio_only": True,
            "tracks": tracks,
        }

    async def get_liked_tracks(self, limit: int = 50, offset: int = 0) -> dict[str, Any]:
        d = await self.api_request("GET", "/me/tracks", params={"limit": min(50, limit), "offset": offset})
        tracks: list[dict[str, Any]] = []
        for i, item in enumerate(d.get("items") or [], start=offset + 1):
            tr = _normalize_track((item or {}).get("track"), i, added_at=str((item or {}).get("added_at") or ""))
            if tr:
                tr["liked"] = True
                tracks.append(tr)
        return {
            "total": int(d.get("total") or len(tracks)),
            "offset": offset,
            "limit": limit,
            "has_more": bool(d.get("next")),
            "tracks": tracks,
        }

    async def get_home_feed(self) -> dict[str, Any]:
        rec = await self.api_request("GET", "/me/player/recently-played", params={"limit": 24})
        recent_tracks: list[dict[str, Any]] = []
        seen: set[str] = set()
        for item in rec.get("items") or []:
            tr = _normalize_track((item or {}).get("track"), len(recent_tracks) + 1)
            if tr and tr["id"] not in seen:
                seen.add(tr["id"])
                recent_tracks.append(tr)

        top_tracks: list[dict[str, Any]] = []
        try:
            top = await self.api_request("GET", "/me/top/tracks", params={"limit": 20, "time_range": "short_term"})
            for i, raw in enumerate(top.get("items") or [], start=1):
                tr = _normalize_track(raw, i)
                if tr:
                    top_tracks.append(tr)
        except Exception:
            pass

        return {"recent": recent_tracks, "top": top_tracks}

    async def get_recently_played_detailed(self, limit: int = 50) -> list[dict[str, Any]]:
        """Return up to 50 recently played Spotify entries with exact played_at timestamps and artist IDs."""
        rec = await self.api_request("GET", "/me/player/recently-played", params={"limit": min(50, max(1, limit))})
        out: list[dict[str, Any]] = []
        for item in rec.get("items") or []:
            if not isinstance(item, dict):
                continue
            raw_tr = item.get("track") or {}
            tr = _normalize_track(raw_tr, len(out) + 1)
            if not tr:
                continue
            raw_artists = [
                {"id": str(a.get("id") or ""), "name": str(a.get("name") or "")}
                for a in (raw_tr.get("artists") or [])
                if isinstance(a, dict) and a.get("name")
            ]
            out.append(
                {
                    "played_at": str(item.get("played_at") or ""),
                    "track": tr,
                    "artists": raw_artists,
                    "popularity": int(raw_tr.get("popularity") or 0),
                }
            )
        return out

    async def get_top_artists(self, time_range: str = "short_term", limit: int = 30) -> list[dict[str, Any]]:
        tr_clean = time_range if time_range in ("short_term", "medium_term", "long_term") else "short_term"
        d = await self.api_request(
            "GET",
            "/me/top/artists",
            params={"time_range": tr_clean, "limit": min(50, max(1, limit))},
        )
        artists: list[dict[str, Any]] = []
        for idx, ar in enumerate(d.get("items") or [], start=1):
            if not isinstance(ar, dict) or not ar.get("name"):
                continue
            imgs = ar.get("images") or []
            artists.append(
                {
                    "rank": idx,
                    "id": str(ar.get("id") or ""),
                    "name": str(ar.get("name") or ""),
                    "avatar": imgs[0].get("url", "") if imgs else "",
                    "genres": [str(g) for g in (ar.get("genres") or []) if g],
                    "popularity": int(ar.get("popularity") or 0),
                    "followers": int(((ar.get("followers") or {}).get("total")) or 0),
                }
            )
        return artists

    async def get_top_tracks_detailed(self, time_range: str = "short_term", limit: int = 30) -> list[dict[str, Any]]:
        tr_clean = time_range if time_range in ("short_term", "medium_term", "long_term") else "short_term"
        d = await self.api_request(
            "GET",
            "/me/top/tracks",
            params={"time_range": tr_clean, "limit": min(50, max(1, limit))},
        )
        tracks: list[dict[str, Any]] = []
        for idx, raw_tr in enumerate(d.get("items") or [], start=1):
            tr = _normalize_track(raw_tr, idx)
            if not tr:
                continue
            tr["rank"] = idx
            tr["popularity"] = int(raw_tr.get("popularity") or 0)
            tr["artists_meta"] = [
                {"id": str(a.get("id") or ""), "name": str(a.get("name") or "")}
                for a in (raw_tr.get("artists") or [])
                if isinstance(a, dict) and a.get("name")
            ]
            tracks.append(tr)
        return tracks

    async def get_artists_batch(self, artist_ids: list[str]) -> dict[str, dict[str, Any]]:
        clean_ids = list(dict.fromkeys([str(aid).strip() for aid in artist_ids if aid and len(str(aid).strip()) >= 10]))[:50]
        if not clean_ids:
            return {}
        d = await self.api_request("GET", "/artists", params={"ids": ",".join(clean_ids)})
        out: dict[str, dict[str, Any]] = {}
        for ar in d.get("artists") or []:
            if not isinstance(ar, dict) or not ar.get("id"):
                continue
            imgs = ar.get("images") or []
            out[str(ar["id"])] = {
                "id": str(ar["id"]),
                "name": str(ar.get("name") or ""),
                "avatar": imgs[0].get("url", "") if imgs else "",
                "genres": [str(g) for g in (ar.get("genres") or []) if g],
                "popularity": int(ar.get("popularity") or 0),
            }
        return out

    async def search_catalog(self, query: str) -> dict[str, Any]:
        d = await self.api_request(
            "GET",
            "/search",
            params={"q": query, "type": "track,artist,playlist,album", "limit": 10},
        )
        artists: list[dict[str, Any]] = []
        for ar in (d.get("artists") or {}).get("items") or []:
            if not ar or not ar.get("id"):
                continue
            ar_hd, ar_med = _pick_spotify_images(ar.get("images") or [])
            genres = [g for g in (ar.get("genres") or []) if g]
            followers = int(((ar.get("followers") or {}).get("total")) or 0)
            artists.append(
                {
                    "id": ar.get("id") or "",
                    "name": ar.get("name") or "Artist",
                    "genres": genres[:2],
                    "followers": followers,
                    "thumbnail": ar_hd,
                    "cover_small": ar_med,
                    "uri": ar.get("uri") or "",
                }
            )
        tracks: list[dict[str, Any]] = []
        for i, raw in enumerate((d.get("tracks") or {}).get("items") or [], start=1):
            tr = _normalize_track(raw, i)
            if tr:
                tracks.append(tr)
        playlists: list[dict[str, Any]] = []
        for pl in (d.get("playlists") or {}).get("items") or []:
            if not pl:
                continue
            pl_hd, pl_med = _pick_spotify_images(pl.get("images") or [])
            pl_contents = pl.get("items") if isinstance(pl.get("items"), dict) else (pl.get("tracks") or {})
            playlists.append(
                {
                    "id": pl.get("id") or "",
                    "name": pl.get("name") or "Playlist",
                    "owner": (pl.get("owner") or {}).get("display_name") or "",
                    "total_tracks": int((pl_contents or {}).get("total") or 0),
                    "thumbnail": pl_hd,
                    "cover_small": pl_med,
                    "uri": pl.get("uri") or "",
                }
            )
        albums: list[dict[str, Any]] = []
        for al in (d.get("albums") or {}).get("items") or []:
            if not al:
                continue
            al_hd, al_med = _pick_spotify_images(al.get("images") or [])
            arts = ", ".join(a.get("name") for a in (al.get("artists") or []) if a.get("name"))
            albums.append(
                {
                    "id": al.get("id") or "",
                    "name": al.get("name") or "Album",
                    "artist": arts,
                    "year": str(al.get("release_date") or "")[:4],
                    "total_tracks": int(al.get("total_tracks") or 0),
                    "thumbnail": al_hd,
                    "cover_small": al_med,
                    "uri": al.get("uri") or "",
                }
            )
        return {"artists": artists, "tracks": tracks, "playlists": playlists, "albums": albums}

    def _extract_playlist_items(self, raw_pl_block: Any) -> tuple[list[dict[str, Any]], int]:
        items_list: list[dict[str, Any]] = []
        if not isinstance(raw_pl_block, dict):
            return items_list, 0
        total = int(raw_pl_block.get("total") or 0)
        for pl in raw_pl_block.get("items") or []:
            if not pl or not pl.get("id"):
                continue
            pl_hd, pl_med = _pick_spotify_images(pl.get("images") or [])
            owner_obj = pl.get("owner") or {}
            pl_contents = pl.get("items") if isinstance(pl.get("items"), dict) else (pl.get("tracks") or {})
            items_list.append(
                {
                    "id": pl.get("id") or "",
                    "name": pl.get("name") or "Playlist",
                    "owner": owner_obj.get("display_name") or "",
                    "owner_id": owner_obj.get("id") or "",
                    "total_tracks": int((pl_contents or {}).get("total") or 0),
                    "thumbnail": pl_hd,
                    "cover_small": pl_med,
                    "uri": pl.get("uri") or "",
                }
            )
        return items_list, total

    async def search_playlists_more(self, query: str, offset: int = 0) -> dict[str, Any]:
        import asyncio as _aio

        p0, p1 = await _aio.gather(
            self.api_request("GET", "/search", params={"q": query, "type": "playlist", "limit": 10, "offset": offset}),
            self.api_request("GET", "/search", params={"q": query, "type": "playlist", "limit": 10, "offset": offset + 10}),
            return_exceptions=True,
        )
        out: list[dict[str, Any]] = []
        seen: set[str] = set()
        total = 0
        for res in (p0, p1):
            if not isinstance(res, dict):
                continue
            chunk, tot = self._extract_playlist_items(res.get("playlists"))
            if tot > total:
                total = tot
            for p in chunk:
                if p["id"] not in seen:
                    seen.add(p["id"])
                    out.append(p)
        next_off = offset + 20
        return {"playlists": out, "next_offset": next_off, "has_more": total > next_off and len(out) > 0}

    async def get_artist_full(self, artist_id: str) -> dict[str, Any]:
        import asyncio as _aio
        import re as _re

        meta = await self.api_request("GET", f"/artists/{artist_id}")
        imgs = meta.get("images") or []
        cover, _ = _pick_spotify_images(imgs)
        artist_name = meta.get("name") or "Artist"
        followers = int(((meta.get("followers") or {}).get("total")) or 0)
        genres = [g for g in (meta.get("genres") or []) if g][:3]
        target_low = artist_name.strip().lower()

        async def _fetch_monthly_listeners() -> str:
            try:
                async with httpx.AsyncClient(
                    follow_redirects=True,
                    timeout=4.0,
                    headers={"User-Agent": "Mozilla/5.0"},
                ) as hc:
                    r = await hc.get(f"https://open.spotify.com/artist/{artist_id}")
                    m = _re.search(
                        r'<meta[^>]+name=["\']description["\'][^>]+content=["\']([^"\']+)["\']',
                        r.text,
                        _re.IGNORECASE,
                    )
                    if m:
                        desc = m.group(1)
                        lm = _re.search(r"([\d.,]+[KMB]?)\s+monthly\s+listeners", desc, _re.IGNORECASE)
                        if lm:
                            return f"{lm.group(1)} ascultători lunari"
            except Exception:
                pass
            return ""

        # Stage 1 (paced, zero dead 403/429 endpoints): Official artist albums via /search?q=artist:"..."
        # + track searches + official/creator playlists + monthly listeners + following state
        q_artist = f'artist:"{artist_name}"'
        stage1 = await _aio.gather(
            self.api_request("GET", "/search", params={"q": q_artist, "type": "album", "limit": 10, "offset": 0}),
            self.api_request("GET", "/search", params={"q": q_artist, "type": "album", "limit": 10, "offset": 10}),
            self.api_request("GET", "/search", params={"q": q_artist, "type": "album", "limit": 10, "offset": 20}),
            self.api_request("GET", "/search", params={"q": artist_name, "type": "track", "limit": 10, "offset": 0}),
            self.api_request("GET", "/search", params={"q": artist_name, "type": "track", "limit": 10, "offset": 10}),
            _fetch_monthly_listeners(),
            self.api_request("GET", "/me/following/contains", params={"type": "artist", "ids": artist_id}),
            return_exceptions=True,
        )

        al_s0 = stage1[0] if isinstance(stage1[0], dict) else {}
        al_s1 = stage1[1] if isinstance(stage1[1], dict) else {}
        al_s2 = stage1[2] if isinstance(stage1[2], dict) else {}
        search_pages = [r for r in stage1[3:5] if isinstance(r, dict)]
        listeners_label = stage1[5] if isinstance(stage1[5], str) else ""
        following_raw = stage1[6] if isinstance(stage1[6], list) else []
        is_following = bool(following_raw[0]) if following_raw else False

        # Stage 2: Official/Creator playlists + extra artist track search (never community spam!)
        stage2 = await _aio.gather(
            self.api_request("GET", "/search", params={"q": f"This Is {artist_name}", "type": "playlist", "limit": 10, "offset": 0}),
            self.api_request("GET", "/search", params={"q": artist_name, "type": "playlist", "limit": 10, "offset": 0}),
            self.api_request("GET", "/search", params={"q": f"{artist_name} complete", "type": "playlist", "limit": 10, "offset": 0}),
            self.api_request("GET", "/search", params={"q": q_artist, "type": "track", "limit": 10, "offset": 0}),
            return_exceptions=True,
        )
        pl_pages = [r for r in stage2[0:3] if isinstance(r, dict)]
        if isinstance(stage2[3], dict):
            search_pages.append(stage2[3])

        total_releases = int(((al_s0.get("albums") or {}).get("total")) or 0)
        raw_releases: list[dict[str, Any]] = []
        for al_pg in (al_s0, al_s1, al_s2):
            raw_releases.extend(((al_pg.get("albums") or {}).get("items")) or [])

        # Optional fallback to /artists/{id}/albums only if search yielded fewer than 3 releases
        if len(raw_releases) < 3:
            try:
                fb_al = await self.api_request(
                    "GET",
                    f"/artists/{artist_id}/albums",
                    params={"include_groups": "album,single", "limit": 10, "offset": 0},
                )
                if isinstance(fb_al, dict):
                    raw_releases.extend(fb_al.get("items") or [])
                    total_releases = max(total_releases, int(fb_al.get("total") or 0))
            except Exception:
                pass

        albums: list[dict[str, Any]] = []
        seen_al_ids: set[str] = set()
        for al in raw_releases:
            if not isinstance(al, dict) or not al.get("id"):
                continue
            # Strictly keep ONLY releases published by this artist (primary artist list contains artist_id or exact name)
            al_artists = al.get("artists") or []
            if al_artists and not any(
                str(a.get("id") or "") == artist_id or str(a.get("name") or "").strip().lower() == target_low
                for a in al_artists
                if isinstance(a, dict)
            ):
                continue
            aid_str = str(al["id"])
            if aid_str in seen_al_ids:
                continue
            seen_al_ids.add(aid_str)
            al_imgs = al.get("images") or []
            al_hd, al_med = _pick_spotify_images(al_imgs)
            al_type = str(al.get("album_type") or al.get("album_group") or "album").lower()
            al_arts_str = ", ".join(
                str(a.get("name") or "") for a in al_artists if isinstance(a, dict) and a.get("name")
            ) or artist_name
            albums.append(
                {
                    "id": aid_str,
                    "name": str(al.get("name") or "Album"),
                    "artist": al_arts_str,
                    "year": str(al.get("release_date") or "")[:4],
                    "release_date": str(al.get("release_date") or ""),
                    "total_tracks": int(al.get("total_tracks") or 0),
                    "album_group": "single" if al_type == "single" else "album",
                    "album_type": al_type,
                    "thumbnail": al_hd,
                    "cover_small": al_med,
                    "uri": al.get("uri") or f"spotify:album:{aid_str}",
                    "_images_raw": al_imgs,
                }
            )

        # Sort official releases newest first (albums + singles cleanly ordered!)
        albums.sort(key=lambda x: (x.get("release_date") or "", x.get("total_tracks") or 0), reverse=True)

        # Keep ONLY playlists published by the Artist themselves OR Official Spotify editorial playlists (zero community spam!)
        playlists: list[dict[str, Any]] = []
        seen_pl_ids: set[str] = set()
        for pd in pl_pages:
            chunk, _ = self._extract_playlist_items(pd.get("playlists") if isinstance(pd, dict) else None)
            for p in chunk:
                if p["id"] in seen_pl_ids:
                    continue
                ow_id = str(p.get("owner_id") or "").strip().lower()
                ow_name = str(p.get("owner") or "").strip().lower()
                is_official_spotify = ow_id == "spotify" or ow_name == "spotify"
                is_creator_owned = (
                    ow_id == artist_id.lower()
                    or ow_name == target_low
                    or ow_name == f"{target_low} official"
                    or ow_name == f"{target_low} music"
                )
                if is_official_spotify or is_creator_owned:
                    seen_pl_ids.add(p["id"])
                    playlists.append(p)

        # Collect tracks & Appears On releases from search pages
        tracks: list[dict[str, Any]] = []
        seen_ids: set[str] = set()
        appears_on: list[dict[str, Any]] = []
        seen_app_ids: set[str] = set(seen_al_ids)
        for sp_page in search_pages:
            for raw in (sp_page.get("tracks") or {}).get("items") or []:
                if not isinstance(raw, dict):
                    continue
                raw_artists = raw.get("artists") or []
                is_present = any(
                    isinstance(a, dict)
                    and (str(a.get("id") or "") == artist_id or str(a.get("name") or "").strip().lower() == target_low)
                    for a in raw_artists
                )
                if not is_present:
                    continue
                lead_artist = raw_artists[0] if raw_artists and isinstance(raw_artists[0], dict) else {}
                is_lead = (
                    str(lead_artist.get("id") or "") == artist_id
                    or str(lead_artist.get("name") or "").strip().lower() == target_low
                )
                tr = _normalize_track(raw, len(tracks) + 1)
                if tr and tr["id"] not in seen_ids:
                    seen_ids.add(tr["id"])
                    tracks.append(tr)
                # If artist is featured on another artist's album, record it under Appears On!
                raw_al = raw.get("album") if isinstance(raw.get("album"), dict) else {}
                raw_al_id = str(raw_al.get("id") or "")
                if not is_lead and raw_al_id and raw_al_id not in seen_app_ids:
                    seen_app_ids.add(raw_al_id)
                    a_imgs = raw_al.get("images") or []
                    a_hd, a_med = _pick_spotify_images(a_imgs)
                    a_arts = ", ".join(
                        str(a.get("name") or "")
                        for a in (raw_al.get("artists") or raw_artists)
                        if isinstance(a, dict) and a.get("name")
                    )
                    appears_on.append(
                        {
                            "id": raw_al_id,
                            "name": str(raw_al.get("name") or "Album"),
                            "artist": a_arts or artist_name,
                            "year": str(raw_al.get("release_date") or "")[:4],
                            "release_date": str(raw_al.get("release_date") or ""),
                            "total_tracks": int(raw_al.get("total_tracks") or 0),
                            "album_group": "appears_on",
                            "album_type": str(raw_al.get("album_type") or "album").lower(),
                            "thumbnail": a_hd,
                            "cover_small": a_med,
                            "uri": str(raw_al.get("uri") or f"spotify:album:{raw_al_id}"),
                        }
                    )

        # Pull full tracklists from top 8 official albums/singles in gentle batches of 4 (prioritize full albums first!)
        albums_prioritized = sorted(
            albums,
            key=lambda a: (0 if a["album_group"] == "album" else 1, -(a.get("total_tracks") or 0), a.get("release_date") or ""),
        )
        initial_albums_for_tracks = albums_prioritized[:8]
        for batch_start in range(0, len(initial_albums_for_tracks), 4):
            chunk_als = initial_albums_for_tracks[batch_start : batch_start + 4]
            al_track_pages = await _aio.gather(
                *[self.api_request("GET", f"/albums/{a['id']}/tracks", params={"limit": 50}) for a in chunk_als],
                return_exceptions=True,
            )
            for al_meta, tr_page in zip(chunk_als, al_track_pages):
                if not isinstance(tr_page, dict):
                    continue
                for raw in tr_page.get("items") or []:
                    if not isinstance(raw, dict):
                        continue
                    enriched = dict(raw)
                    enriched["album"] = {
                        "id": al_meta["id"],
                        "name": al_meta["name"],
                        "images": al_meta.get("_images_raw") or [],
                        "release_date": al_meta.get("release_date") or al_meta["year"],
                        "album_type": al_meta.get("album_type") or al_meta.get("album_group") or "album",
                    }
                    tr = _normalize_track(enriched, len(tracks) + 1)
                    if tr and tr["id"] not in seen_ids:
                        seen_ids.add(tr["id"])
                        tracks.append(tr)

        # Build Top 10 popular tracks (sorted by Spotify popularity descending, preserving search hits first)
        ranked = sorted(tracks, key=lambda t: (int(t.get("popularity") or 0), -int(t.get("index") or 0)), reverse=True)[:10]
        top_tracks: list[dict[str, Any]] = []
        for idx_t, t_item in enumerate(ranked, start=1):
            c_item = dict(t_item)
            c_item["index"] = idx_t
            top_tracks.append(c_item)

        # Related artists ("Fans also like"): fetch real collaborators individually via /artists/{cid} (HTTP 200 in Dev Mode!)
        related_artists: list[dict[str, Any]] = []
        seen_rel_ids: set[str] = {artist_id}
        collab_ids: list[str] = []
        for t_item in (top_tracks + tracks)[:80]:
            for am in t_item.get("artists_meta") or []:
                cid = str(am.get("id") or "")
                if cid and cid not in seen_rel_ids and cid not in collab_ids:
                    collab_ids.append(cid)
                    if len(collab_ids) >= 8:
                        break
            if len(collab_ids) >= 8:
                break

        if collab_ids:
            for c_start in range(0, len(collab_ids), 4):
                c_chunk = collab_ids[c_start : c_start + 4]
                c_res = await _aio.gather(
                    *[self.api_request("GET", f"/artists/{cid}") for cid in c_chunk],
                    return_exceptions=True,
                )
                for rel in c_res:
                    if not isinstance(rel, dict) or not rel.get("id") or str(rel["id"]) in seen_rel_ids:
                        continue
                    seen_rel_ids.add(str(rel["id"]))
                    r_hd, r_med = _pick_spotify_images(rel.get("images") or [])
                    related_artists.append(
                        {
                            "id": str(rel["id"]),
                            "name": str(rel.get("name") or "Artist"),
                            "followers": int(((rel.get("followers") or {}).get("total")) or 0),
                            "genres": [str(g) for g in (rel.get("genres") or []) if g][:2],
                            "thumbnail": r_hd,
                            "cover_small": r_med,
                            "uri": str(rel.get("uri") or f"spotify:artist:{rel['id']}"),
                        }
                    )

        # Fallback top-up via genre search if artist had very few collaborators
        if len(related_artists) < 6 and genres:
            try:
                sr = await self.api_request("GET", "/search", params={"q": f'genre:"{genres[0]}"', "type": "artist", "limit": 10})
                for rel in (sr.get("artists") or {}).get("items") or []:
                    if not isinstance(rel, dict) or not rel.get("id") or str(rel["id"]) in seen_rel_ids:
                        continue
                    seen_rel_ids.add(str(rel["id"]))
                    r_hd, r_med = _pick_spotify_images(rel.get("images") or [])
                    related_artists.append(
                        {
                            "id": str(rel["id"]),
                            "name": str(rel.get("name") or "Artist"),
                            "followers": int(((rel.get("followers") or {}).get("total")) or 0),
                            "genres": [str(g) for g in (rel.get("genres") or []) if g][:2],
                            "thumbnail": r_hd,
                            "cover_small": r_med,
                            "uri": str(rel.get("uri") or ""),
                        }
                    )
                    if len(related_artists) >= 10:
                        break
            except Exception:
                pass

        clean_albums = [{k: v for k, v in a.items() if not k.startswith("_")} for a in albums]
        return {
            "platform": "spotify",
            "content_type": "artist",
            "id": meta.get("id") or artist_id,
            "uri": meta.get("uri") or f"spotify:artist:{artist_id}",
            "source_url": (meta.get("external_urls") or {}).get("spotify") or f"https://open.spotify.com/artist/{artist_id}",
            "title": artist_name,
            "artist": artist_name,
            "followers": followers,
            "popularity": int(meta.get("popularity") or 0),
            "is_following": is_following,
            "listeners_label": listeners_label,
            "genres": genres,
            "thumbnail": cover,
            "cover_square": cover,
            "cover_wide": cover,
            "duration": sum(t["duration"] for t in tracks),
            "audio_only": True,
            "top_tracks": top_tracks,
            "tracks": tracks,
            "albums": clean_albums,
            "appears_on": appears_on,
            "related_artists": related_artists,
            "playlists": playlists,
            "discography_next_offset": 30,
            "has_more_discography": total_releases > 30,
            "total_releases": max(total_releases, len(clean_albums)),
        }

    async def get_artist_discography_more(self, artist_id: str, album_offset: int = 30) -> dict[str, Any]:
        import asyncio as _aio

        meta = await self.api_request("GET", f"/artists/{artist_id}")
        artist_name = (meta.get("name") or "Artist") if isinstance(meta, dict) else "Artist"
        target_low = artist_name.strip().lower()

        total_releases = 0
        raw_als: list[dict[str, Any]] = []
        try:
            al_s = await self.api_request(
                "GET",
                "/search",
                params={"q": f'artist:"{artist_name}"', "type": "album", "limit": 10, "offset": album_offset},
            )
            al_blk = (al_s.get("albums") or {}) if isinstance(al_s, dict) else {}
            total_releases = int(al_blk.get("total") or 0)
            raw_als = al_blk.get("items") or []
        except Exception:
            try:
                al_d = await self.api_request(
                    "GET",
                    f"/artists/{artist_id}/albums",
                    params={"include_groups": "album,single", "limit": 10, "offset": album_offset},
                )
                total_releases = int(al_d.get("total") or 0) if isinstance(al_d, dict) else 0
                raw_als = (al_d.get("items") or []) if isinstance(al_d, dict) else []
            except Exception:
                raw_als = []

        albums_batch: list[dict[str, Any]] = []
        for al in raw_als:
            if not isinstance(al, dict) or not al.get("id"):
                continue
            al_artists = al.get("artists") or []
            if al_artists and not any(
                str(a.get("id") or "") == artist_id or str(a.get("name") or "").strip().lower() == target_low
                for a in al_artists
                if isinstance(a, dict)
            ):
                continue
            al_imgs = al.get("images") or []
            al_hd, al_med = _pick_spotify_images(al_imgs)
            al_type = str(al.get("album_type") or al.get("album_group") or "album").lower()
            albums_batch.append(
                {
                    "id": str(al["id"]),
                    "name": str(al.get("name") or "Album"),
                    "artist": artist_name,
                    "year": str(al.get("release_date") or "")[:4],
                    "release_date": str(al.get("release_date") or ""),
                    "total_tracks": int(al.get("total_tracks") or 0),
                    "album_group": "single" if al_type == "single" else "album",
                    "album_type": al_type,
                    "thumbnail": al_hd,
                    "cover_small": al_med,
                    "uri": al.get("uri") or f"spotify:album:{al['id']}",
                    "_images_raw": al_imgs,
                }
            )

        tracks: list[dict[str, Any]] = []
        for b_start in range(0, len(albums_batch), 4):
            b_chunk = albums_batch[b_start : b_start + 4]
            tr_pages = await _aio.gather(
                *[self.api_request("GET", f"/albums/{a['id']}/tracks", params={"limit": 50}) for a in b_chunk],
                return_exceptions=True,
            )
            for al_meta, tr_page in zip(b_chunk, tr_pages):
                if not isinstance(tr_page, dict):
                    continue
                for raw in tr_page.get("items") or []:
                    if not isinstance(raw, dict):
                        continue
                    enriched = dict(raw)
                    enriched["album"] = {
                        "id": al_meta["id"],
                        "name": al_meta["name"],
                        "images": al_meta.get("_images_raw") or [],
                        "release_date": al_meta.get("release_date") or al_meta["year"],
                        "album_type": al_meta.get("album_type") or "album",
                    }
                    tr = _normalize_track(enriched, len(tracks) + 1)
                    if tr:
                        tracks.append(tr)

        clean_albums = [{k: v for k, v in a.items() if not k.startswith("_")} for a in albums_batch]
        next_off = album_offset + 10
        return {
            "tracks": tracks,
            "albums": clean_albums,
            "next_offset": next_off,
            "has_more": total_releases > next_off and len(albums_batch) > 0,
        }

    async def get_album_full(self, album_id: str) -> dict[str, Any]:
        meta = await self.api_request("GET", f"/albums/{album_id}")
        imgs = meta.get("images") or []
        cover = imgs[0].get("url", "") if imgs else ""
        album_name = meta.get("name") or "Album"
        rel_date = str(meta.get("release_date") or "")
        rel_year = rel_date[:4]
        album_type = str(meta.get("album_type") or "album").lower()
        label = str(meta.get("label") or "")
        copyrights = [
            {"text": str(c.get("text") or ""), "type": str(c.get("type") or "")}
            for c in (meta.get("copyrights") or [])
            if isinstance(c, dict) and c.get("text")
        ]
        artists_meta = [
            {"id": str(a.get("id") or ""), "name": str(a.get("name") or "")}
            for a in (meta.get("artists") or [])
            if isinstance(a, dict) and a.get("name")
        ]
        album_artists = ", ".join(a["name"] for a in artists_meta)
        is_saved = await self.check_saved_album(album_id)
        tracks: list[dict[str, Any]] = []
        page = meta.get("tracks") or {}
        idx = 1
        while page:
            for raw in page.get("items") or []:
                if not isinstance(raw, dict):
                    continue
                enriched = dict(raw)
                enriched["album"] = {
                    "id": meta.get("id") or album_id,
                    "name": album_name,
                    "images": imgs,
                    "release_date": rel_date,
                    "album_type": album_type,
                    "label": label,
                }
                tr = _normalize_track(enriched, idx)
                if tr:
                    tracks.append(tr)
                    idx += 1
            nxt = page.get("next")
            if not nxt or len(tracks) >= 200:
                break
            page = await self.api_request("GET", nxt)
        return {
            "platform": "spotify",
            "content_type": "album",
            "id": meta.get("id") or album_id,
            "uri": meta.get("uri") or f"spotify:album:{album_id}",
            "source_url": (meta.get("external_urls") or {}).get("spotify") or f"https://open.spotify.com/album/{album_id}",
            "title": album_name,
            "artist": album_artists or "Spotify",
            "artists_meta": artists_meta,
            "album_type": album_type,
            "release_date": rel_date,
            "year": rel_year,
            "total_tracks": int(meta.get("total_tracks") or len(tracks)),
            "label": label,
            "copyrights": copyrights,
            "popularity": int(meta.get("popularity") or 0),
            "is_saved": is_saved,
            "thumbnail": cover,
            "cover_square": cover,
            "cover_wide": cover,
            "duration": sum(t["duration"] for t in tracks),
            "audio_only": True,
            "tracks": tracks,
        }

    async def toggle_like(self, track_id: str, like: bool) -> dict[str, Any]:
        method = "PUT" if like else "DELETE"
        try:
            await self.api_request(method, "/me/library", params={"uris": f"spotify:track:{track_id}"})
        except Exception:
            await self.api_request(method, "/me/tracks", params={"ids": track_id})
        return {"ok": True, "liked": like}

    async def check_liked(self, track_id: str) -> bool:
        if not track_id:
            return False
        try:
            res = await self.api_request("GET", "/me/library/contains", params={"uris": f"spotify:track:{track_id}"})
            if isinstance(res, list) and res:
                return bool(res[0])
        except Exception:
            pass
        try:
            res2 = await self.api_request("GET", "/me/tracks/contains", params={"ids": track_id})
            if isinstance(res2, list) and res2:
                return bool(res2[0])
        except Exception:
            pass
        return False

    async def get_devices(self) -> list[dict[str, Any]]:
        d = await self.api_request("GET", "/me/player/devices")
        return list(d.get("devices") or [])

    async def get_queue(self) -> dict[str, Any]:
        d = await self.api_request("GET", "/me/player/queue")
        cur = _normalize_track(d.get("currently_playing"), 0) if d.get("currently_playing") else None
        nxt = []
        for i, raw in enumerate(d.get("queue") or [], start=1):
            tr = _normalize_track(raw, i)
            if tr:
                nxt.append(tr)
        return {"currently_playing": cur, "queue": nxt[:30]}

    async def add_to_queue(self, uri: str, device_id: str = "") -> dict[str, Any]:
        params: dict[str, Any] = {"uri": uri}
        if device_id:
            params["device_id"] = device_id
        await self.api_request("POST", "/me/player/queue", params=params)
        return {"ok": True}

    async def set_shuffle(self, state: bool, device_id: str = "") -> dict[str, Any]:
        params: dict[str, Any] = {"state": "true" if state else "false"}
        if device_id:
            params["device_id"] = device_id
        await self.api_request("PUT", "/me/player/shuffle", params=params)
        return {"ok": True, "shuffle": state}

    async def set_repeat(self, mode: str, device_id: str = "") -> dict[str, Any]:
        clean = mode if mode in ("off", "context", "track") else "off"
        params: dict[str, Any] = {"state": clean}
        if device_id:
            params["device_id"] = device_id
        await self.api_request("PUT", "/me/player/repeat", params=params)
        return {"ok": True, "repeat": clean}

    async def play_on_device(
        self,
        device_id: str = "",
        uris: Optional[list[str]] = None,
        context_uri: str = "",
        offset_uri: str = "",
    ) -> dict[str, Any]:
        import asyncio as _aio

        body: dict[str, Any] = {}
        if context_uri:
            body["context_uri"] = context_uri
            if offset_uri:
                body["offset"] = {"uri": offset_uri}
        elif uris:
            body["uris"] = uris

        target_dev = device_id
        params = {"device_id": target_dev} if target_dev else None
        try:
            await self.api_request("PUT", "/me/player/play", params=params, json_body=body or None)
            return {"ok": True}
        except Exception as exc:
            msg = str(exc)
            if "404" not in msg and "No active device" not in msg:
                raise

            # Auto-recover when Web Playback SDK device was just registered milliseconds ago
            if not target_dev:
                try:
                    devs = await self.get_devices()
                    aura_dev = next((d for d in devs if "aura" in str(d.get("name", "")).lower() and d.get("id")), None)
                    chosen = aura_dev or next((d for d in devs if d.get("id") and not d.get("is_restricted")), None)
                    if chosen:
                        target_dev = str(chosen["id"])
                except Exception:
                    pass

            if target_dev:
                try:
                    await self.transfer_device(target_dev, play=False)
                except Exception:
                    pass
                await _aio.sleep(0.45)
                await self.api_request(
                    "PUT",
                    "/me/player/play",
                    params={"device_id": target_dev},
                    json_body=body or None,
                )
                return {"ok": True}
            raise

    async def transfer_device(self, device_id: str, play: bool = False) -> dict[str, Any]:
        await self.api_request(
            "PUT",
            "/me/player",
            json_body={"device_ids": [device_id], "play": play},
        )
        return {"ok": True}

    async def create_wrapped_playlist(
        self,
        name: str,
        description: str,
        track_uris: list[str],
        public: bool = False,
    ) -> dict[str, Any]:
        """Create a Spotify playlist containing the user's Wrapped top tracks."""
        clean_uris = [str(u).strip() for u in (track_uris or []) if str(u).strip().startswith("spotify:track:")][:100]
        if not clean_uris:
            raise ValueError("Nu există piese valide pentru playlist.")
        prof = self.data.get("profile") or {}
        uid = str(prof.get("id") or "").strip()
        if not uid:
            prof = await self.refresh_profile()
            uid = str(prof.get("id") or "").strip()
        payload = {
            "name": (name or "Aura Music Wrapped")[:100],
            "description": (description or "Generat automat de Aura Music Dynamic Wrapped Engine")[:300],
            "public": bool(public),
        }
        try:
            created = await self.api_request("POST", "/me/playlists", json_body=payload)
        except Exception:
            if not uid:
                raise
            created = await self.api_request("POST", f"/users/{uid}/playlists", json_body=payload)
        pl_id = str(created.get("id") or "")
        if not pl_id:
            raise RuntimeError("Spotify nu a returnat ID-ul playlistului nou.")
        try:
            await self.api_request("POST", f"/playlists/{pl_id}/items", json_body={"uris": clean_uris})
        except Exception:
            await self.api_request("POST", f"/playlists/{pl_id}/tracks", json_body={"uris": clean_uris})
        return {
            "ok": True,
            "id": pl_id,
            "name": created.get("name") or payload["name"],
            "url": (created.get("external_urls") or {}).get("spotify") or f"https://open.spotify.com/playlist/{pl_id}",
            "total_tracks": len(clean_uris),
        }

    async def api_request_raw(
        self,
        method: str,
        path: str,
        content: bytes | str,
        content_type: str = "image/jpeg",
    ) -> dict[str, Any]:
        token = await self.get_valid_token()
        url = path if path.startswith("http") else f"{SPOTIFY_API_BASE}{path}"
        headers = {"Authorization": f"Bearer {token}", "Content-Type": content_type}
        raw_bytes = content.encode("ascii") if isinstance(content, str) else content
        client = self._client()
        r = await client.request(method, url, headers=headers, content=raw_bytes)
        if r.status_code == 401:
            await self._refresh_access_token()
            headers["Authorization"] = f"Bearer {self.data['access_token']}"
            r = await client.request(method, url, headers=headers, content=raw_bytes)
        if r.status_code >= 400:
            raise RuntimeError(f"Spotify API ({r.status_code}): {r.text[:240]}")
        return {"ok": True}

    async def get_saved_albums(self, limit: int = 30, offset: int = 0) -> list[dict[str, Any]]:
        d = await self.api_request("GET", "/me/albums", params={"limit": min(50, limit), "offset": offset})
        out: list[dict[str, Any]] = []
        for entry in d.get("items") or []:
            al = (entry or {}).get("album") or {}
            if not al or not al.get("id"):
                continue
            imgs = al.get("images") or []
            arts_meta = [
                {"id": str(a.get("id") or ""), "name": str(a.get("name") or "")}
                for a in (al.get("artists") or [])
                if isinstance(a, dict) and a.get("name")
            ]
            al_hd, al_med = _pick_spotify_images(imgs)
            out.append(
                {
                    "id": str(al["id"]),
                    "name": str(al.get("name") or "Album"),
                    "artist": ", ".join(a["name"] for a in arts_meta),
                    "artists_meta": arts_meta,
                    "album_type": str(al.get("album_type") or "album").lower(),
                    "year": str(al.get("release_date") or "")[:4],
                    "release_date": str(al.get("release_date") or ""),
                    "total_tracks": int(al.get("total_tracks") or 0),
                    "added_at": str((entry or {}).get("added_at") or ""),
                    "thumbnail": al_hd,
                    "cover_small": al_med,
                    "uri": str(al.get("uri") or f"spotify:album:{al['id']}"),
                }
            )
        return out

    async def check_saved_album(self, album_id: str) -> bool:
        if not album_id:
            return False
        try:
            res = await self.api_request("GET", "/me/albums/contains", params={"ids": album_id})
            if isinstance(res, list) and res:
                return bool(res[0])
        except Exception:
            pass
        return False

    async def toggle_save_album(self, album_id: str, save: bool) -> dict[str, Any]:
        method = "PUT" if save else "DELETE"
        try:
            await self.api_request(method, "/me/albums", params={"ids": album_id})
        except Exception:
            await self.api_request(method, "/me/library", params={"uris": f"spotify:album:{album_id}"})
        return {"ok": True, "saved": save}

    async def get_followed_artists(self, limit: int = 50) -> list[dict[str, Any]]:
        out: list[dict[str, Any]] = []
        try:
            d = await self.api_request("GET", "/me/following", params={"type": "artist", "limit": min(50, limit)})
            for ar in ((d.get("artists") or {}).get("items") or []):
                if not isinstance(ar, dict) or not ar.get("id"):
                    continue
                ar_hd, ar_med = _pick_spotify_images(ar.get("images") or [])
                out.append(
                    {
                        "id": str(ar["id"]),
                        "name": str(ar.get("name") or "Artist"),
                        "followers": int(((ar.get("followers") or {}).get("total")) or 0),
                        "genres": [str(g) for g in (ar.get("genres") or []) if g][:3],
                        "popularity": int(ar.get("popularity") or 0),
                        "thumbnail": ar_hd,
                        "cover_small": ar_med,
                        "uri": str(ar.get("uri") or f"spotify:artist:{ar['id']}"),
                    }
                )
        except Exception:
            pass
        return out

    async def check_following_artist(self, artist_id: str) -> bool:
        if not artist_id:
            return False
        try:
            res = await self.api_request("GET", "/me/following/contains", params={"type": "artist", "ids": artist_id})
            if isinstance(res, list) and res:
                return bool(res[0])
        except Exception:
            pass
        return False

    async def toggle_follow_artist(self, artist_id: str, follow: bool) -> dict[str, Any]:
        method = "PUT" if follow else "DELETE"
        await self.api_request(method, "/me/following", params={"type": "artist", "ids": artist_id})
        return {"ok": True, "following": follow}

    async def get_saved_shows(self, limit: int = 20) -> list[dict[str, Any]]:
        out: list[dict[str, Any]] = []
        try:
            d = await self.api_request("GET", "/me/shows", params={"limit": min(50, limit)})
            for entry in d.get("items") or []:
                sh = (entry or {}).get("show") or {}
                if not sh or not sh.get("id"):
                    continue
                sh_hd, sh_med = _pick_spotify_images(sh.get("images") or [])
                out.append(
                    {
                        "id": str(sh["id"]),
                        "name": str(sh.get("name") or "Podcast"),
                        "publisher": str(sh.get("publisher") or ""),
                        "description": str(sh.get("description") or "")[:180],
                        "total_episodes": int(sh.get("total_episodes") or 0),
                        "thumbnail": sh_hd,
                        "cover_small": sh_med,
                        "uri": str(sh.get("uri") or f"spotify:show:{sh['id']}"),
                    }
                )
        except Exception:
            pass
        return out

    async def get_home_rich(self) -> dict[str, Any]:
        import asyncio as _aio

        results = await _aio.gather(
            self.api_request("GET", "/me/player/recently-played", params={"limit": 30}),
            self.api_request("GET", "/me/top/tracks", params={"limit": 20, "time_range": "short_term"}),
            self.get_top_artists(time_range="short_term", limit=12),
            self.get_saved_albums(limit=14),
            self.get_playlists(limit=24),
            self.api_request("GET", "/browse/new-releases", params={"limit": 14}),
            self.get_saved_shows(limit=12),
            return_exceptions=True,
        )

        rec_raw = results[0] if isinstance(results[0], dict) else {}
        top_raw = results[1] if isinstance(results[1], dict) else {}
        top_artists = results[2] if isinstance(results[2], list) else []
        saved_albums = results[3] if isinstance(results[3], list) else []
        playlists = results[4] if isinstance(results[4], list) else []
        new_rel_raw = results[5] if isinstance(results[5], dict) else {}
        podcasts = results[6] if isinstance(results[6], list) else []

        recent_tracks: list[dict[str, Any]] = []
        seen_rec: set[str] = set()
        recent_albums_map: dict[str, dict[str, Any]] = {}
        for item in rec_raw.get("items") or []:
            raw_tr = (item or {}).get("track")
            tr = _normalize_track(raw_tr, len(recent_tracks) + 1, added_at=str((item or {}).get("played_at") or ""))
            if tr and tr["id"] not in seen_rec:
                seen_rec.add(tr["id"])
                recent_tracks.append(tr)
                if tr.get("album_id") and tr["album_id"] not in recent_albums_map:
                    recent_albums_map[tr["album_id"]] = {
                        "id": tr["album_id"],
                        "name": tr["album"] or tr["title"],
                        "artist": tr["artist"],
                        "year": tr.get("year") or "",
                        "thumbnail": tr["thumbnail"],
                        "cover_small": tr["cover_small"],
                        "uri": f"spotify:album:{tr['album_id']}",
                        "kind": "album",
                    }

        top_tracks: list[dict[str, Any]] = []
        for i, raw in enumerate(top_raw.get("items") or [], start=1):
            tr = _normalize_track(raw, i)
            if tr:
                top_tracks.append(tr)

        new_releases: list[dict[str, Any]] = []
        for al in ((new_rel_raw.get("albums") or {}).get("items") or []):
            if not isinstance(al, dict) or not al.get("id"):
                continue
            al_hd, al_med = _pick_spotify_images(al.get("images") or [])
            arts_meta = [
                {"id": str(a.get("id") or ""), "name": str(a.get("name") or "")}
                for a in (al.get("artists") or [])
                if isinstance(a, dict) and a.get("name")
            ]
            new_releases.append(
                {
                    "id": str(al["id"]),
                    "name": str(al.get("name") or "Lansare nouă"),
                    "artist": ", ".join(a["name"] for a in arts_meta),
                    "artists_meta": arts_meta,
                    "album_type": str(al.get("album_type") or "album").lower(),
                    "release_date": str(al.get("release_date") or ""),
                    "year": str(al.get("release_date") or "")[:4],
                    "thumbnail": al_hd,
                    "cover_small": al_med,
                    "uri": str(al.get("uri") or f"spotify:album:{al['id']}"),
                }
            )

        # Fallback for new releases when /browse/new-releases is restricted in Spotify Dev Mode
        if not new_releases and top_artists:
            sample_ids = [a["id"] for a in top_artists[:6] if a.get("id")]
            rel_pages = await _aio.gather(
                *[
                    self.api_request(
                        "GET",
                        f"/artists/{aid}/albums",
                        params={"include_groups": "album,single", "limit": 3},
                    )
                    for aid in sample_ids
                ],
                return_exceptions=True,
            )
            seen_nr: set[str] = set()
            for rp in rel_pages:
                if not isinstance(rp, dict):
                    continue
                for al in rp.get("items") or []:
                    if not isinstance(al, dict) or not al.get("id") or str(al["id"]) in seen_nr:
                        continue
                    seen_nr.add(str(al["id"]))
                    al_hd, al_med = _pick_spotify_images(al.get("images") or [])
                    arts_meta = [
                        {"id": str(a.get("id") or ""), "name": str(a.get("name") or "")}
                        for a in (al.get("artists") or [])
                        if isinstance(a, dict) and a.get("name")
                    ]
                    new_releases.append(
                        {
                            "id": str(al["id"]),
                            "name": str(al.get("name") or "Lansare"),
                            "artist": ", ".join(a["name"] for a in arts_meta),
                            "artists_meta": arts_meta,
                            "album_type": str(al.get("album_type") or "single").lower(),
                            "release_date": str(al.get("release_date") or ""),
                            "year": str(al.get("release_date") or "")[:4],
                            "thumbnail": al_hd,
                            "cover_small": al_med,
                            "uri": str(al.get("uri") or f"spotify:album:{al['id']}"),
                        }
                    )
            new_releases.sort(key=lambda x: x.get("release_date") or "", reverse=True)
            new_releases = new_releases[:14]

        # Build quick-access cards (Liked Songs + recent playlists/albums) with crisp 300px/HD artwork
        quick_items: list[dict[str, Any]] = [
            {
                "kind": "liked",
                "id": "liked",
                "name": "Melodii Apreciate",
                "sub": "Biblioteca ta",
                "thumbnail": recent_tracks[0]["thumbnail"] if recent_tracks else "",
                "uri": "",
            }
        ]
        for pl in playlists[:5]:
            quick_items.append(
                {
                    "kind": "playlist",
                    "id": pl["id"],
                    "name": pl["name"],
                    "sub": f"{pl['total_tracks']} piese",
                    "thumbnail": pl["thumbnail"] or pl["cover_small"],
                    "uri": pl["uri"],
                }
            )
        for al in list(recent_albums_map.values())[:3]:
            if len(quick_items) >= 8:
                break
            quick_items.append(
                {
                    "kind": "album",
                    "id": al["id"],
                    "name": al["name"],
                    "sub": al["artist"],
                    "thumbnail": al["thumbnail"] or al["cover_small"],
                    "uri": al["uri"],
                }
            )

        # Curated mixes / recommended playlists from user library + Spotify editorial searches
        mixes: list[dict[str, Any]] = []
        seen_mix: set[str] = set()
        for pl in playlists:
            ow = str(pl.get("owner") or "").lower()
            nm = str(pl.get("name") or "").lower()
            if ow == "spotify" or "mix" in nm or "discover" in nm or "radio" in nm or "radar" in nm:
                if pl["id"] not in seen_mix:
                    seen_mix.add(pl["id"])
                    mixes.append(pl)
        for pl in playlists:
            if len(mixes) >= 12:
                break
            if pl["id"] not in seen_mix:
                seen_mix.add(pl["id"])
                mixes.append(pl)

        return {
            "recent": recent_tracks,
            "top": top_tracks,
            "quick_grid": quick_items[:8],
            "top_artists": top_artists,
            "saved_albums": saved_albums,
            "mixes": mixes[:12],
            "new_releases": new_releases,
            "podcasts": podcasts,
        }

    async def get_whats_new(self) -> dict[str, Any]:
        import asyncio as _aio

        followed = await self.get_followed_artists(limit=24)
        source_mode = "followed"
        if not followed:
            top_ar = await self.get_top_artists(time_range="short_term", limit=14)
            followed = [
                {
                    "id": a["id"],
                    "name": a["name"],
                    "thumbnail": a.get("avatar") or "",
                }
                for a in top_ar
                if a.get("id")
            ]
            source_mode = "top_artists_fallback"

        sample = followed[:18]
        pages = await _aio.gather(
            *[
                self.api_request(
                    "GET",
                    f"/artists/{ar['id']}/albums",
                    params={"include_groups": "album,single", "limit": 4},
                )
                for ar in sample
            ],
            return_exceptions=True,
        )

        music_items: list[dict[str, Any]] = []
        seen: set[str] = set()
        for ar, page in zip(sample, pages):
            if not isinstance(page, dict):
                continue
            for al in page.get("items") or []:
                if not isinstance(al, dict) or not al.get("id"):
                    continue
                aid = str(al["id"])
                if aid in seen:
                    continue
                seen.add(aid)
                imgs = al.get("images") or []
                arts_meta = [
                    {"id": str(a.get("id") or ""), "name": str(a.get("name") or "")}
                    for a in (al.get("artists") or [])
                    if isinstance(a, dict) and a.get("name")
                ]
                al_hd, al_med = _pick_spotify_images(imgs, fallback=ar.get("thumbnail") or "")
                music_items.append(
                    {
                        "id": aid,
                        "kind": "music",
                        "album_type": str(al.get("album_type") or "single").lower(),
                        "name": str(al.get("name") or "Lansare nouă"),
                        "artist": ", ".join(a["name"] for a in arts_meta) or ar["name"],
                        "artist_id": ar["id"],
                        "artists_meta": arts_meta,
                        "release_date": str(al.get("release_date") or ""),
                        "total_tracks": int(al.get("total_tracks") or 1),
                        "thumbnail": al_hd,
                        "cover_small": al_med,
                        "uri": str(al.get("uri") or f"spotify:album:{aid}"),
                    }
                )
        music_items.sort(key=lambda x: x.get("release_date") or "", reverse=True)

        podcast_items: list[dict[str, Any]] = []
        shows = await self.get_saved_shows(limit=8)
        if shows:
            ep_pages = await _aio.gather(
                *[self.api_request("GET", f"/shows/{sh['id']}/episodes", params={"limit": 2}) for sh in shows[:6]],
                return_exceptions=True,
            )
            for sh, ep_page in zip(shows[:6], ep_pages):
                if not isinstance(ep_page, dict):
                    continue
                for ep in ep_page.get("items") or []:
                    if not isinstance(ep, dict) or not ep.get("id"):
                        continue
                    ep_hd, ep_med = _pick_spotify_images(ep.get("images") or [], fallback=sh["thumbnail"])
                    podcast_items.append(
                        {
                            "id": str(ep["id"]),
                            "kind": "podcast",
                            "album_type": "episode",
                            "name": str(ep.get("name") or "Episod"),
                            "artist": sh["name"],
                            "show_id": sh["id"],
                            "release_date": str(ep.get("release_date") or ""),
                            "duration_ms": int(ep.get("duration_ms") or 0),
                            "thumbnail": ep_hd,
                            "cover_small": ep_med,
                            "uri": str(ep.get("uri") or f"spotify:episode:{ep['id']}"),
                        }
                    )
            podcast_items.sort(key=lambda x: x.get("release_date") or "", reverse=True)

        latest_date = music_items[0]["release_date"] if music_items else (podcast_items[0]["release_date"] if podcast_items else "")
        return {
            "source": source_mode,
            "latest_date": latest_date,
            "music": music_items[:36],
            "podcasts": podcast_items[:20],
        }

    async def get_track_credits(self, track_id: str) -> dict[str, Any]:
        raw = await self.api_request("GET", f"/tracks/{track_id}")
        tr = _normalize_track(raw, 1) or {}
        album_id = tr.get("album_id") or ""
        label = ""
        copyrights: list[dict[str, str]] = []
        if album_id:
            try:
                al = await self.api_request("GET", f"/albums/{album_id}")
                label = str(al.get("label") or "")
                copyrights = [
                    {"text": str(c.get("text") or ""), "type": str(c.get("type") or "")}
                    for c in (al.get("copyrights") or [])
                    if isinstance(c, dict) and c.get("text")
                ]
            except Exception:
                pass
        bpm = None
        key_str = ""
        try:
            af = await self.api_request("GET", f"/audio-features/{track_id}")
            if isinstance(af, dict) and af.get("tempo"):
                bpm = round(float(af["tempo"]))
        except Exception:
            pass
        return {
            "track": tr,
            "label": label,
            "copyrights": copyrights,
            "bpm": bpm,
            "key": key_str,
            "isrc": tr.get("isrc") or "",
        }

    # ---------- PHASE 2: PLAYLIST CRUD, TRACK MANAGEMENT & COVER UPLOAD ----------
    async def create_playlist(
        self,
        name: str,
        description: str = "",
        public: bool = False,
    ) -> dict[str, Any]:
        clean_name = (name or "").strip()[:100]
        if not clean_name:
            raise ValueError("Numele playlist-ului nu poate fi gol.")
        prof = self.data.get("profile") or {}
        uid = str(prof.get("id") or "").strip()
        if not uid:
            prof = await self.refresh_profile()
            uid = str(prof.get("id") or "").strip()
        payload = {
            "name": clean_name,
            "description": (description or "").strip()[:300],
            "public": bool(public),
        }
        try:
            created = await self.api_request("POST", f"/users/{uid}/playlists", json_body=payload)
        except Exception:
            created = await self.api_request("POST", "/me/playlists", json_body=payload)
        pl_id = str(created.get("id") or "")
        self.invalidate_cache("playlists")
        self.invalidate_cache("home_rich")
        pl_hd, pl_med = _pick_spotify_images(created.get("images") or [])
        return {
            "ok": True,
            "id": pl_id,
            "name": created.get("name") or clean_name,
            "description": created.get("description") or payload["description"],
            "public": bool(created.get("public", public)),
            "owner": (created.get("owner") or {}).get("display_name") or prof.get("display_name") or "",
            "owner_id": (created.get("owner") or {}).get("id") or uid,
            "total_tracks": 0,
            "thumbnail": pl_hd,
            "cover_small": pl_med,
            "uri": created.get("uri") or f"spotify:playlist:{pl_id}",
            "source_url": (created.get("external_urls") or {}).get("spotify")
            or f"https://open.spotify.com/playlist/{pl_id}",
        }

    async def update_playlist_details(
        self,
        playlist_id: str,
        name: Optional[str] = None,
        description: Optional[str] = None,
        public: Optional[bool] = None,
    ) -> dict[str, Any]:
        body: dict[str, Any] = {}
        if name is not None and name.strip():
            body["name"] = name.strip()[:100]
        if description is not None:
            body["description"] = description.strip()[:300]
        if public is not None:
            body["public"] = bool(public)
        if not body:
            return {"ok": True}
        await self.api_request("PUT", f"/playlists/{playlist_id}", json_body=body)
        self.invalidate_cache("playlists")
        return {"ok": True, "id": playlist_id, **body}

    async def upload_playlist_cover(self, playlist_id: str, image_base64: str) -> dict[str, Any]:
        raw = (image_base64 or "").strip()
        if "," in raw:
            raw = raw.split(",", 1)[1].strip()
        if not raw:
            raise ValueError("Imaginea lipseste.")
        # Validate and ensure strict JPEG <= 256 KB base64 payload (Spotify hard limit)
        try:
            raw_bytes = base64.b64decode(raw)
        except Exception:
            raise ValueError("Format Base64 invalid pentru copertă.")

        if len(raw) > 255_000 or not raw_bytes.startswith(b"\xff\xd8"):
            # Server-side Pillow safety recompression to guaranteed JPEG under 256 KB
            from io import BytesIO
            from PIL import Image

            im = Image.open(BytesIO(raw_bytes)).convert("RGB")
            size = min(640, max(im.width, im.height))
            im.thumbnail((size, size))
            quality = 86
            b64_out = ""
            while quality >= 30:
                buf = BytesIO()
                im.save(buf, format="JPEG", quality=quality, optimize=True)
                b64_out = base64.b64encode(buf.getvalue()).decode("ascii")
                if len(b64_out) <= 250_000:
                    break
                quality -= 10
                if quality < 45 and size > 320:
                    size = 320
                    im.thumbnail((size, size))
            raw = b64_out

        if len(raw) > 256_000:
            raise ValueError("Imaginea depășește limita Spotify de 256 KB chiar și după compresie.")
        await self.api_request_raw("PUT", f"/playlists/{playlist_id}/images", raw, content_type="image/jpeg")
        self.invalidate_cache("playlists")
        self.invalidate_cache("home_rich")
        return {"ok": True, "bytes_b64": len(raw)}

    async def unfollow_playlist(self, playlist_id: str) -> dict[str, Any]:
        await self.api_request("DELETE", f"/playlists/{playlist_id}/followers")
        self.invalidate_cache("playlists")
        self.invalidate_cache("home_rich")
        return {"ok": True, "id": playlist_id}

    async def add_tracks_to_playlist(self, playlist_id: str, uris: list[str]) -> dict[str, Any]:
        clean_uris = [str(u).strip() for u in (uris or []) if str(u).strip().startswith("spotify:")]
        if not clean_uris:
            raise ValueError("Nicio piesă validă de adăugat.")
        added = 0
        last_snap = ""
        for i in range(0, len(clean_uris), 100):
            chunk = clean_uris[i : i + 100]
            try:
                res = await self.api_request("POST", f"/playlists/{playlist_id}/tracks", json_body={"uris": chunk})
            except Exception:
                res = await self.api_request("POST", f"/playlists/{playlist_id}/items", json_body={"uris": chunk})
            added += len(chunk)
            if isinstance(res, dict) and res.get("snapshot_id"):
                last_snap = str(res["snapshot_id"])
        self.invalidate_cache("playlists")
        return {"ok": True, "added": added, "snapshot_id": last_snap}

    async def remove_tracks_from_playlist(
        self,
        playlist_id: str,
        uris: list[str],
        snapshot_id: str = "",
    ) -> dict[str, Any]:
        clean_uris = [str(u).strip() for u in (uris or []) if str(u).strip().startswith("spotify:")]
        if not clean_uris:
            raise ValueError("Nicio piesă de eliminat.")
        last_snap = snapshot_id
        for i in range(0, len(clean_uris), 100):
            chunk = clean_uris[i : i + 100]
            body: dict[str, Any] = {"tracks": [{"uri": u} for u in chunk]}
            if last_snap:
                body["snapshot_id"] = last_snap
            try:
                res = await self.api_request("DELETE", f"/playlists/{playlist_id}/tracks", json_body=body)
            except Exception:
                alt_body: dict[str, Any] = {"items": [{"uri": u} for u in chunk]}
                if last_snap:
                    alt_body["snapshot_id"] = last_snap
                res = await self.api_request("DELETE", f"/playlists/{playlist_id}/items", json_body=alt_body)
            if isinstance(res, dict) and res.get("snapshot_id"):
                last_snap = str(res["snapshot_id"])
        self.invalidate_cache("playlists")
        return {"ok": True, "removed": len(clean_uris), "snapshot_id": last_snap}

    async def reorder_playlist_tracks(
        self,
        playlist_id: str,
        range_start: int,
        insert_before: int,
        range_length: int = 1,
        snapshot_id: str = "",
    ) -> dict[str, Any]:
        body: dict[str, Any] = {
            "range_start": int(range_start),
            "insert_before": int(insert_before),
            "range_length": max(1, int(range_length)),
        }
        if snapshot_id:
            body["snapshot_id"] = snapshot_id
        try:
            res = await self.api_request("PUT", f"/playlists/{playlist_id}/tracks", json_body=body)
        except Exception:
            res = await self.api_request("PUT", f"/playlists/{playlist_id}/items", json_body=body)
        return {
            "ok": True,
            "snapshot_id": str(res.get("snapshot_id") or "") if isinstance(res, dict) else "",
        }

    # ---------- PHASE 5: HYBRID RESILIENT AUTOPLAY & RADIO ENGINE ----------
    async def generate_hybrid_radio(
        self,
        seed_track_id: str = "",
        seed_artist_id: str = "",
        seed_artist_name: str = "",
        seed_title: str = "",
        exclude_ids: Optional[list[str]] = None,
        limit: int = 15,
    ) -> dict[str, Any]:
        import asyncio as _aio
        import random as _rnd

        target_n = max(5, min(30, int(limit or 15)))
        excluded: set[str] = {str(x).strip() for x in (exclude_ids or []) if x}
        if seed_track_id:
            excluded.add(str(seed_track_id).strip())

        pool: list[dict[str, Any]] = []
        seen: set[str] = set(excluded)
        engine_used = "spotify_recommendations"

        def _push_raw(raw_tr: Any) -> None:
            tr = _normalize_track(raw_tr, len(pool) + 1)
            if tr and tr["id"] and tr["id"] not in seen:
                seen.add(tr["id"])
                pool.append(tr)

        # Stage 1: Try official /v1/recommendations (works on Extended Quota apps)
        rec_params: dict[str, Any] = {"limit": min(25, target_n + 6)}
        if seed_track_id:
            rec_params["seed_tracks"] = seed_track_id
        if seed_artist_id:
            rec_params["seed_artists"] = seed_artist_id
        if seed_track_id or seed_artist_id:
            try:
                rec = await self.api_request("GET", "/recommendations", params=rec_params)
                for raw in (rec.get("tracks") or []):
                    _push_raw(raw)
            except Exception:
                pass

        # Stage 2: Intelligent Hybrid Fallback when /recommendations is 403/404 or returned too few tracks
        if len(pool) < target_n:
            engine_used = "hybrid_discovery" if not pool else "hybrid_mixed"
            artist_ids: list[str] = []
            artist_names: list[str] = []
            genres: list[str] = []
            seed_year: Optional[int] = None

            if seed_artist_id:
                artist_ids.append(seed_artist_id)
            if seed_artist_name:
                artist_names.append(seed_artist_name.split(",")[0].strip())

            # Inspect seed track to gather all artists, featured collaborators & release year
            if seed_track_id:
                try:
                    t_meta = await self.api_request("GET", f"/tracks/{seed_track_id}")
                    if isinstance(t_meta, dict):
                        for a in t_meta.get("artists") or []:
                            if isinstance(a, dict):
                                if a.get("id") and str(a["id"]) not in artist_ids:
                                    artist_ids.append(str(a["id"]))
                                if a.get("name") and str(a["name"]) not in artist_names:
                                    artist_names.append(str(a["name"]))
                        rel_d = str(((t_meta.get("album") or {}).get("release_date")) or "")
                        if len(rel_d) >= 4 and rel_d[:4].isdigit():
                            seed_year = int(rel_d[:4])
                except Exception:
                    pass

            # Resolve artist ID from name if missing
            if not artist_ids and artist_names:
                try:
                    sr = await self.api_request("GET", "/search", params={"q": artist_names[0], "type": "artist", "limit": 3})
                    items = ((sr.get("artists") or {}).get("items") or []) if isinstance(sr, dict) else []
                    if items and items[0].get("id"):
                        artist_ids.append(str(items[0]["id"]))
                        genres.extend([str(g) for g in (items[0].get("genres") or []) if g][:3])
                except Exception:
                    pass

            # Fetch artist metadata for genres
            if artist_ids and not genres:
                try:
                    batch = await self.get_artists_batch(artist_ids[:5])
                    for aid in artist_ids[:5]:
                        info = batch.get(aid) or {}
                        if info.get("name") and info["name"] not in artist_names:
                            artist_names.append(info["name"])
                        for g in info.get("genres") or []:
                            if g not in genres:
                                genres.append(g)
                except Exception:
                    pass

            # Parallel discovery queries: artist top tracks + artist searches + genre/era search
            queries = []
            for aid in artist_ids[:3]:
                queries.append(self.api_request("GET", f"/artists/{aid}/top-tracks", params={"market": "from_token"}))
            for aname in artist_names[:2]:
                queries.append(self.api_request("GET", "/search", params={"q": aname, "type": "track", "limit": 12}))
            if genres:
                g_q = f'genre:"{genres[0]}"'
                if seed_year and 1960 <= seed_year <= 2030:
                    g_q = f'{g_q} year:{max(1960, seed_year - 4)}-{seed_year + 2}'
                queries.append(self.api_request("GET", "/search", params={"q": g_q, "type": "track", "limit": 16}))
                if len(genres) > 1:
                    queries.append(self.api_request("GET", "/search", params={"q": f'genre:"{genres[1]}"', "type": "track", "limit": 12}))
            elif seed_title and artist_names:
                queries.append(self.api_request("GET", "/search", params={"q": f"{artist_names[0]} mix", "type": "track", "limit": 12}))

            res_list = await _aio.gather(*queries, return_exceptions=True)
            collab_ids: list[str] = []
            for res in res_list:
                if not isinstance(res, dict):
                    continue
                raw_tracks = res.get("tracks")
                if isinstance(raw_tracks, dict):
                    raw_tracks = raw_tracks.get("items") or []
                if not isinstance(raw_tracks, list):
                    continue
                for raw in raw_tracks:
                    _push_raw(raw)
                    if isinstance(raw, dict):
                        for a in raw.get("artists") or []:
                            cid = str((a or {}).get("id") or "")
                            if cid and cid not in artist_ids and cid not in collab_ids:
                                collab_ids.append(cid)

            # Pull collaborator top tracks for authentic variety!
            if collab_ids and len(pool) < target_n + 8:
                c_pages = await _aio.gather(
                    *[self.api_request("GET", f"/artists/{cid}/top-tracks", params={"market": "from_token"}) for cid in collab_ids[:4]],
                    return_exceptions=True,
                )
                for cp in c_pages:
                    if isinstance(cp, dict):
                        for raw in (cp.get("tracks") or [])[:5]:
                            _push_raw(raw)

            # If still sparse, blend with user's top tracks for taste cohesion
            if len(pool) < target_n:
                try:
                    top_u = await self.api_request("GET", "/me/top/tracks", params={"limit": 20, "time_range": "medium_term"})
                    for raw in (top_u.get("items") or []):
                        _push_raw(raw)
                except Exception:
                    pass

        # Smart interleaving: shuffle within artist buckets so the same artist never plays twice in a row!
        by_artist: dict[str, list[dict[str, Any]]] = {}
        for tr in pool:
            lead = (tr.get("artist") or "other").split(",")[0].strip().lower()
            by_artist.setdefault(lead, []).append(tr)
        for lst in by_artist.values():
            _rnd.shuffle(lst)
        artist_keys = list(by_artist.keys())
        _rnd.shuffle(artist_keys)

        interleaved: list[dict[str, Any]] = []
        while len(interleaved) < target_n and artist_keys:
            next_keys: list[str] = []
            for k in artist_keys:
                bucket = by_artist[k]
                if bucket:
                    interleaved.append(bucket.pop(0))
                    if len(interleaved) >= target_n:
                        break
                    if bucket:
                        next_keys.append(k)
            artist_keys = next_keys

        for idx, tr in enumerate(interleaved, start=1):
            tr["index"] = idx

        return {
            "ok": True,
            "engine": engine_used,
            "tracks": interleaved,
        }


spotify_session = SpotifySessionManager()
