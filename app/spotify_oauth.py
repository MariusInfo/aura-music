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
        "playlist-read-private",
        "playlist-read-collaborative",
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


def _normalize_track(tr: dict[str, Any], index: int = 1) -> Optional[dict[str, Any]]:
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
    cover_hd = images[0].get("url", "") if images else ""
    cover_sm = images[-1].get("url", "") if images else cover_hd
    artists = [a.get("name") for a in (tr.get("artists") or []) if a.get("name")]
    artist_str = ", ".join(artists) or "Unknown Artist"
    rel_date = str(album.get("release_date") or "")
    dur_ms = int(tr.get("duration_ms") or 0)
    return {
        "index": index,
        "id": tid,
        "uri": uri or f"spotify:track:{tid}",
        "source_url": f"https://open.spotify.com/track/{tid}" if tid else "",
        "title": str(tr.get("name") or "Unknown Track"),
        "artist": artist_str,
        "album": str(album.get("name") or ""),
        "year": rel_date[:4] if len(rel_date) >= 4 else "",
        "duration_ms": dur_ms,
        "duration": round(dur_ms / 1000),
        "explicit": bool(tr.get("explicit")),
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
        self.data: dict[str, Any] = self._load()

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
                # Spotify 2026 Web API renamed playlist.tracks -> playlist.items
                pl_contents = pl.get("items") if isinstance(pl.get("items"), dict) else (pl.get("tracks") or {})
                total_cnt = int((pl_contents or {}).get("total") or 0)
                out.append(
                    {
                        "id": pl.get("id") or "",
                        "name": pl.get("name") or "Playlist",
                        "description": pl.get("description") or "",
                        "owner": (pl.get("owner") or {}).get("display_name") or "",
                        "total_tracks": total_cnt,
                        "public": bool(pl.get("public")),
                        "thumbnail": imgs[0].get("url", "") if imgs else "",
                        "cover_small": imgs[-1].get("url", "") if imgs else "",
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
                tr = _normalize_track(raw_tr, idx)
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
        return {
            "platform": "spotify",
            "content_type": "playlist",
            "id": meta.get("id") or playlist_id,
            "uri": meta.get("uri") or f"spotify:playlist:{playlist_id}",
            "source_url": (meta.get("external_urls") or {}).get("spotify")
            or f"https://open.spotify.com/playlist/{playlist_id}",
            "title": meta.get("name") or "Spotify Playlist",
            "artist": (meta.get("owner") or {}).get("display_name") or "Spotify",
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
            tr = _normalize_track((item or {}).get("track"), i)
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
            imgs = ar.get("images") or []
            genres = [g for g in (ar.get("genres") or []) if g]
            followers = int(((ar.get("followers") or {}).get("total")) or 0)
            artists.append(
                {
                    "id": ar.get("id") or "",
                    "name": ar.get("name") or "Artist",
                    "genres": genres[:2],
                    "followers": followers,
                    "thumbnail": imgs[0].get("url", "") if imgs else "",
                    "cover_small": imgs[-1].get("url", "") if imgs else "",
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
            imgs = pl.get("images") or []
            pl_contents = pl.get("items") if isinstance(pl.get("items"), dict) else (pl.get("tracks") or {})
            playlists.append(
                {
                    "id": pl.get("id") or "",
                    "name": pl.get("name") or "Playlist",
                    "owner": (pl.get("owner") or {}).get("display_name") or "",
                    "total_tracks": int((pl_contents or {}).get("total") or 0),
                    "thumbnail": imgs[0].get("url", "") if imgs else "",
                    "cover_small": imgs[-1].get("url", "") if imgs else "",
                    "uri": pl.get("uri") or "",
                }
            )
        albums: list[dict[str, Any]] = []
        for al in (d.get("albums") or {}).get("items") or []:
            if not al:
                continue
            imgs = al.get("images") or []
            arts = ", ".join(a.get("name") for a in (al.get("artists") or []) if a.get("name"))
            albums.append(
                {
                    "id": al.get("id") or "",
                    "name": al.get("name") or "Album",
                    "artist": arts,
                    "year": str(al.get("release_date") or "")[:4],
                    "total_tracks": int(al.get("total_tracks") or 0),
                    "thumbnail": imgs[0].get("url", "") if imgs else "",
                    "cover_small": imgs[-1].get("url", "") if imgs else "",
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
            imgs = pl.get("images") or []
            owner_obj = pl.get("owner") or {}
            pl_contents = pl.get("items") if isinstance(pl.get("items"), dict) else (pl.get("tracks") or {})
            items_list.append(
                {
                    "id": pl.get("id") or "",
                    "name": pl.get("name") or "Playlist",
                    "owner": owner_obj.get("display_name") or "",
                    "owner_id": owner_obj.get("id") or "",
                    "total_tracks": int((pl_contents or {}).get("total") or 0),
                    "thumbnail": imgs[0].get("url", "") if imgs else "",
                    "cover_small": imgs[-1].get("url", "") if imgs else "",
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
        cover = imgs[0].get("url", "") if imgs else ""
        artist_name = meta.get("name") or "Artist"
        followers = int(((meta.get("followers") or {}).get("total")) or 0)
        genres = [g for g in (meta.get("genres") or []) if g][:3]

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

        # Strictly fetch ONLY releases published by this artist (album,single — NO appears_on compilations!) + official/creator playlists
        tasks = [
            self.api_request("GET", f"/artists/{artist_id}/albums", params={"include_groups": "album,single", "limit": 10, "offset": 0}),
            self.api_request("GET", f"/artists/{artist_id}/albums", params={"include_groups": "album,single", "limit": 10, "offset": 10}),
            self.api_request("GET", "/search", params={"q": f"This Is {artist_name}", "type": "playlist", "limit": 10, "offset": 0}),
            self.api_request("GET", "/search", params={"q": artist_name, "type": "playlist", "limit": 10, "offset": 0}),
            _fetch_monthly_listeners(),
            self.api_request("GET", "/search", params={"q": artist_name, "type": "track", "limit": 10, "offset": 0}),
            self.api_request("GET", "/search", params={"q": artist_name, "type": "track", "limit": 10, "offset": 10}),
        ]
        results = await _aio.gather(*tasks, return_exceptions=True)

        al_d0 = results[0] if isinstance(results[0], dict) else {}
        al_d1 = results[1] if isinstance(results[1], dict) else {}
        pl_d0 = results[2] if isinstance(results[2], dict) else {}
        pl_d1 = results[3] if isinstance(results[3], dict) else {}
        listeners_label = results[4] if isinstance(results[4], str) else ""
        search_pages = [r for r in results[5:] if isinstance(r, dict)]

        total_releases = int(al_d0.get("total") or 0)
        raw_releases = [*(al_d0.get("items") or []), *(al_d1.get("items") or [])]
        target_low = artist_name.strip().lower()

        albums: list[dict[str, Any]] = []
        seen_al_ids: set[str] = set()
        for al in raw_releases:
            if not al or not al.get("id"):
                continue
            # Ensure this release is actually published by the artist (primary artist list contains artist_id)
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
            al_type = str(al.get("album_type") or al.get("album_group") or "album").lower()
            albums.append(
                {
                    "id": aid_str,
                    "name": str(al.get("name") or "Album"),
                    "artist": artist_name,
                    "year": str(al.get("release_date") or "")[:4],
                    "album_group": "single" if al_type == "single" else "album",
                    "thumbnail": al_imgs[0].get("url", "") if al_imgs else "",
                    "cover_small": al_imgs[-1].get("url", "") if al_imgs else "",
                    "uri": al.get("uri") or "",
                    "_images_raw": al_imgs,
                }
            )

        # Keep ONLY playlists published by the Artist themselves OR Official Spotify editorial playlists!
        playlists: list[dict[str, Any]] = []
        seen_pl_ids: set[str] = set()
        for pd in (pl_d0, pl_d1):
            chunk, _ = self._extract_playlist_items(pd.get("playlists") if isinstance(pd, dict) else None)
            for p in chunk:
                if p["id"] in seen_pl_ids:
                    continue
                ow_id = str(p.get("owner_id") or "").strip().lower()
                ow_name = str(p.get("owner") or "").strip().lower()
                is_official_spotify = ow_id == "spotify" or ow_name == "spotify"
                is_creator_owned = ow_name == target_low
                if is_official_spotify or is_creator_owned:
                    seen_pl_ids.add(p["id"])
                    playlists.append(p)

        tracks: list[dict[str, Any]] = []
        seen_ids: set[str] = set()
        for sp_page in search_pages:
            for raw in (sp_page.get("tracks") or {}).get("items") or []:
                if not isinstance(raw, dict):
                    continue
                raw_artists = raw.get("artists") or []
                # Lead artist check: first artist or album artist must be this creator!
                lead_artist = raw_artists[0] if raw_artists and isinstance(raw_artists[0], dict) else {}
                is_lead = (
                    str(lead_artist.get("id") or "") == artist_id
                    or str(lead_artist.get("name") or "").strip().lower() == target_low
                )
                if not is_lead:
                    continue
                tr = _normalize_track(raw, len(tracks) + 1)
                if tr and tr["id"] not in seen_ids:
                    seen_ids.add(tr["id"])
                    tracks.append(tr)

        # Pull full tracklists from the artist's first 10 official published albums/singles right away!
        initial_albums_for_tracks = albums[:10]
        if initial_albums_for_tracks:
            al_track_pages = await _aio.gather(
                *[self.api_request("GET", f"/albums/{a['id']}/tracks", params={"limit": 50}) for a in initial_albums_for_tracks],
                return_exceptions=True,
            )
            for al_meta, tr_page in zip(initial_albums_for_tracks, al_track_pages):
                if not isinstance(tr_page, dict):
                    continue
                for raw in tr_page.get("items") or []:
                    if not isinstance(raw, dict):
                        continue
                    enriched = dict(raw)
                    enriched["album"] = {
                        "name": al_meta["name"],
                        "images": al_meta.get("_images_raw") or [],
                        "release_date": al_meta["year"],
                    }
                    tr = _normalize_track(enriched, len(tracks) + 1)
                    if tr and tr["id"] not in seen_ids:
                        seen_ids.add(tr["id"])
                        tracks.append(tr)

        clean_albums = [{k: v for k, v in a.items() if not k.startswith("_")} for a in albums]
        # Tracks for albums 10..19 haven't been fetched yet, so next discography offset starts at 10!
        return {
            "platform": "spotify",
            "content_type": "artist",
            "id": meta.get("id") or artist_id,
            "uri": meta.get("uri") or f"spotify:artist:{artist_id}",
            "source_url": (meta.get("external_urls") or {}).get("spotify") or f"https://open.spotify.com/artist/{artist_id}",
            "title": artist_name,
            "artist": artist_name,
            "followers": followers,
            "listeners_label": listeners_label,
            "genres": genres,
            "thumbnail": cover,
            "cover_square": cover,
            "cover_wide": cover,
            "duration": sum(t["duration"] for t in tracks),
            "audio_only": True,
            "tracks": tracks,
            "albums": clean_albums,
            "playlists": playlists,
            "discography_next_offset": 10,
            "has_more_discography": total_releases > 10,
            "total_releases": total_releases,
        }

    async def get_artist_discography_more(self, artist_id: str, album_offset: int = 10) -> dict[str, Any]:
        import asyncio as _aio

        meta_task = self.api_request("GET", f"/artists/{artist_id}")
        al_task = self.api_request(
            "GET",
            f"/artists/{artist_id}/albums",
            params={"include_groups": "album,single", "limit": 10, "offset": album_offset},
        )
        meta, al_d = await _aio.gather(meta_task, al_task)
        artist_name = (meta.get("name") or "Artist") if isinstance(meta, dict) else "Artist"
        target_low = artist_name.strip().lower()
        total_releases = int(al_d.get("total") or 0) if isinstance(al_d, dict) else 0
        raw_als = (al_d.get("items") or []) if isinstance(al_d, dict) else []

        albums_batch: list[dict[str, Any]] = []
        for al in raw_als:
            if not al or not al.get("id"):
                continue
            al_artists = al.get("artists") or []
            if al_artists and not any(
                str(a.get("id") or "") == artist_id or str(a.get("name") or "").strip().lower() == target_low
                for a in al_artists
                if isinstance(a, dict)
            ):
                continue
            al_imgs = al.get("images") or []
            al_type = str(al.get("album_type") or al.get("album_group") or "album").lower()
            albums_batch.append(
                {
                    "id": str(al["id"]),
                    "name": str(al.get("name") or "Album"),
                    "artist": artist_name,
                    "year": str(al.get("release_date") or "")[:4],
                    "album_group": "single" if al_type == "single" else "album",
                    "thumbnail": al_imgs[0].get("url", "") if al_imgs else "",
                    "cover_small": al_imgs[-1].get("url", "") if al_imgs else "",
                    "uri": al.get("uri") or "",
                    "_images_raw": al_imgs,
                }
            )

        tracks: list[dict[str, Any]] = []
        if albums_batch:
            tr_pages = await _aio.gather(
                *[self.api_request("GET", f"/albums/{a['id']}/tracks", params={"limit": 50}) for a in albums_batch],
                return_exceptions=True,
            )
            for al_meta, tr_page in zip(albums_batch, tr_pages):
                if not isinstance(tr_page, dict):
                    continue
                for raw in tr_page.get("items") or []:
                    if not isinstance(raw, dict):
                        continue
                    enriched = dict(raw)
                    enriched["album"] = {
                        "name": al_meta["name"],
                        "images": al_meta.get("_images_raw") or [],
                        "release_date": al_meta["year"],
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
        rel_year = str(meta.get("release_date") or "")[:4]
        album_artists = ", ".join(a.get("name") for a in (meta.get("artists") or []) if a.get("name"))
        tracks: list[dict[str, Any]] = []
        page = meta.get("tracks") or {}
        idx = 1
        while page:
            for raw in page.get("items") or []:
                if not isinstance(raw, dict):
                    continue
                enriched = dict(raw)
                enriched["album"] = {"name": album_name, "images": imgs, "release_date": rel_year}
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


spotify_session = SpotifySessionManager()
