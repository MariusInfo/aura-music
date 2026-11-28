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

    async def search_catalog(self, query: str) -> dict[str, Any]:
        d = await self.api_request(
            "GET",
            "/search",
            params={"q": query, "type": "track,playlist,album", "limit": 10},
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
        return {"tracks": tracks, "playlists": playlists, "albums": albums}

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
        params = {"device_id": device_id} if device_id else None
        body: dict[str, Any] = {}
        if context_uri:
            body["context_uri"] = context_uri
            if offset_uri:
                body["offset"] = {"uri": offset_uri}
        elif uris:
            body["uris"] = uris
        await self.api_request("PUT", "/me/player/play", params=params, json_body=body or None)
        return {"ok": True}

    async def transfer_device(self, device_id: str, play: bool = False) -> dict[str, Any]:
        await self.api_request(
            "PUT",
            "/me/player",
            json_body={"device_ids": [device_id], "play": play},
        )
        return {"ok": True}


spotify_session = SpotifySessionManager()
