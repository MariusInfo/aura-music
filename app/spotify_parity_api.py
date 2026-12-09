from __future__ import annotations

import asyncio
from typing import Any, Coroutine, NoReturn

from fastapi import APIRouter, HTTPException, Query, Request
from pydantic import BaseModel

from .converter_engine import manager
from .mini_player_window import mini_player_manager
from .spotify_oauth import spotify_session
from .spotify_stats_engine import spotify_stats_engine

router = APIRouter(prefix="/api/spotify", tags=["spotify-parity"])

_BG_TASKS: set[asyncio.Task[Any]] = set()


def spawn_spotify_bg_task(coro: Coroutine[Any, Any, Any]) -> asyncio.Task[Any]:
    task = asyncio.create_task(coro)
    _BG_TASKS.add(task)

    def _on_done(t: asyncio.Task[Any]) -> None:
        _BG_TASKS.discard(t)
        if not t.cancelled():
            try:
                t.exception()
            except Exception:
                pass

    task.add_done_callback(_on_done)
    return task


def raise_spotify_http_error(exc: Exception) -> NoReturn:
    if isinstance(exc, HTTPException):
        raise exc
    if isinstance(exc, PermissionError):
        raise HTTPException(status_code=401, detail=str(exc))
    if isinstance(exc, ValueError):
        raise HTTPException(status_code=400, detail=str(exc))
    msg = str(exc)
    if "(429)" in msg:
        raise HTTPException(status_code=429, detail=msg)
    if "(401)" in msg:
        raise HTTPException(status_code=401, detail=msg)
    raise HTTPException(status_code=400, detail=msg)


def _safe_put_nowait(q: asyncio.Queue[Any], item: dict[str, Any]) -> None:
    try:
        q.put_nowait(item)
    except asyncio.QueueFull:
        pass


class AlbumSaveRequest(BaseModel):
    album_id: str
    save: bool = True


class ArtistFollowRequest(BaseModel):
    artist_id: str
    follow: bool = True


@router.get("/home/rich")
async def api_spotify_home_rich(fresh: bool = Query(False)) -> dict[str, Any]:
    try:
        if fresh:
            spotify_session.invalidate_cache("home_rich")
        data = await spotify_session.get_cached_or_fetch(
            "home_rich",
            lambda: spotify_session.get_home_rich(),
            ttl=120.0,
            fresh=fresh,
        )
        if not ((data.get("diagnostics") or {}).get("rate_limited")):
            spawn_spotify_bg_task(spotify_stats_engine.sync_with_spotify(spotify_session, force=False))
        return data
    except Exception as exc:
        raise_spotify_http_error(exc)


@router.get("/whats-new")
async def api_spotify_whats_new(fresh: bool = Query(False)) -> dict[str, Any]:
    try:
        return await spotify_session.get_cached_or_fetch(
            "whats_new",
            lambda: spotify_session.get_whats_new(),
            ttl=120.0,
            fresh=fresh,
        )
    except Exception as exc:
        raise_spotify_http_error(exc)


@router.get("/library/albums")
async def api_spotify_saved_albums(
    limit: int = Query(30, ge=1, le=50),
    offset: int = Query(0, ge=0),
) -> dict[str, Any]:
    try:
        return {"albums": await spotify_session.get_saved_albums(limit=limit, offset=offset)}
    except Exception as exc:
        raise_spotify_http_error(exc)


@router.post("/album/save")
async def api_spotify_save_album(req: AlbumSaveRequest) -> dict[str, Any]:
    try:
        res = await spotify_session.toggle_save_album(req.album_id, req.save)
        spotify_session.invalidate_cache("home_rich")
        return res
    except Exception as exc:
        raise_spotify_http_error(exc)


@router.get("/library/artists")
async def api_spotify_followed_artists(limit: int = Query(50, ge=1, le=50)) -> dict[str, Any]:
    try:
        artists = await spotify_session.get_followed_artists(limit=limit)
        if not artists:
            # Fallback to user's top artists if user-follow-read scope wasn't granted yet
            top_ar = await spotify_session.get_top_artists(time_range="medium_term", limit=24)
            artists = [
                {
                    "id": a["id"],
                    "name": a["name"],
                    "followers": a.get("followers", 0),
                    "genres": a.get("genres", [])[:3],
                    "popularity": a.get("popularity", 0),
                    "thumbnail": a.get("avatar", ""),
                    "cover_small": a.get("avatar", ""),
                    "uri": f"spotify:artist:{a['id']}",
                    "is_fallback": True,
                }
                for a in top_ar
                if a.get("id")
            ]
        return {"artists": artists}
    except Exception as exc:
        raise_spotify_http_error(exc)


@router.post("/artist/follow")
async def api_spotify_follow_artist(req: ArtistFollowRequest) -> dict[str, Any]:
    try:
        res = await spotify_session.toggle_follow_artist(req.artist_id, req.follow)
        spotify_session.invalidate_cache("whats_new")
        return res
    except Exception as exc:
        raise_spotify_http_error(exc)


@router.get("/artist/resolve")
async def api_spotify_resolve_artist(name: str = Query(..., min_length=1)) -> dict[str, Any]:
    try:
        res = await spotify_session.api_request("GET", "/search", params={"q": name.strip(), "type": "artist", "limit": 5})
        items = ((res.get("artists") or {}).get("items") or []) if isinstance(res, dict) else []
        low = name.strip().lower()
        exact = next((a for a in items if str(a.get("name") or "").strip().lower() == low), None)
        chosen = exact or (items[0] if items else None)
        if not chosen or not chosen.get("id"):
            return {"id": "", "name": name}
        return {"id": str(chosen["id"]), "name": str(chosen.get("name") or name)}
    except Exception as exc:
        raise_spotify_http_error(exc)


@router.get("/artist/{artist_id}/brief")
async def api_spotify_artist_brief(artist_id: str) -> dict[str, Any]:
    try:
        return await spotify_session.get_artist_brief(artist_id)
    except Exception as exc:
        raise_spotify_http_error(exc)


@router.get("/artist/{artist_id}/following")
async def api_spotify_artist_following(artist_id: str) -> dict[str, Any]:
    try:
        return {"following": await spotify_session.check_following_artist(artist_id)}
    except Exception:
        return {"following": False}


@router.get("/track/{track_id}/credits")
async def api_spotify_track_credits(track_id: str) -> dict[str, Any]:
    try:
        return await spotify_session.get_track_credits(track_id)
    except Exception as exc:
        raise_spotify_http_error(exc)


# ==================== PHASE 2: PLAYLIST CRUD & TRACK MANAGEMENT ====================
class PlaylistCreateRequest(BaseModel):
    name: str
    description: str = ""
    public: bool = False


class PlaylistUpdateRequest(BaseModel):
    name: str | None = None
    description: str | None = None
    public: bool | None = None


class PlaylistCoverRequest(BaseModel):
    image_base64: str


class PlaylistTracksRequest(BaseModel):
    uris: list[str]
    snapshot_id: str = ""


class PlaylistReorderRequest(BaseModel):
    range_start: int
    insert_before: int
    range_length: int = 1
    snapshot_id: str = ""


@router.post("/playlists/create")
async def api_spotify_create_playlist(req: PlaylistCreateRequest) -> dict[str, Any]:
    try:
        return await spotify_session.create_playlist(req.name, req.description, req.public)
    except Exception as exc:
        raise_spotify_http_error(exc)


@router.put("/playlists/{playlist_id}/details")
async def api_spotify_update_playlist_details(playlist_id: str, req: PlaylistUpdateRequest) -> dict[str, Any]:
    try:
        return await spotify_session.update_playlist_details(
            playlist_id, name=req.name, description=req.description, public=req.public
        )
    except Exception as exc:
        raise_spotify_http_error(exc)


@router.put("/playlists/{playlist_id}/image")
async def api_spotify_upload_playlist_cover(playlist_id: str, req: PlaylistCoverRequest) -> dict[str, Any]:
    try:
        return await spotify_session.upload_playlist_cover(playlist_id, req.image_base64)
    except Exception as exc:
        raise_spotify_http_error(exc)


@router.delete("/playlists/{playlist_id}")
async def api_spotify_unfollow_playlist(playlist_id: str) -> dict[str, Any]:
    try:
        return await spotify_session.unfollow_playlist(playlist_id)
    except Exception as exc:
        raise_spotify_http_error(exc)


@router.post("/playlists/{playlist_id}/tracks")
async def api_spotify_playlist_add_tracks(playlist_id: str, req: PlaylistTracksRequest) -> dict[str, Any]:
    try:
        return await spotify_session.add_tracks_to_playlist(playlist_id, req.uris)
    except Exception as exc:
        raise_spotify_http_error(exc)


@router.delete("/playlists/{playlist_id}/tracks")
async def api_spotify_playlist_remove_tracks(playlist_id: str, req: PlaylistTracksRequest) -> dict[str, Any]:
    try:
        return await spotify_session.remove_tracks_from_playlist(playlist_id, req.uris, req.snapshot_id)
    except Exception as exc:
        raise_spotify_http_error(exc)


@router.put("/playlists/{playlist_id}/tracks/reorder")
async def api_spotify_playlist_reorder_tracks(playlist_id: str, req: PlaylistReorderRequest) -> dict[str, Any]:
    try:
        return await spotify_session.reorder_playlist_tracks(
            playlist_id,
            range_start=req.range_start,
            insert_before=req.insert_before,
            range_length=req.range_length,
            snapshot_id=req.snapshot_id,
        )
    except Exception as exc:
        raise_spotify_http_error(exc)


# ==================== PHASE 3: MINI-PLAYER (ALWAYS ON TOP) ====================
class MiniPlayerStateUpdate(BaseModel):
    title: str = ""
    artist: str = ""
    cover: str = ""
    playing: bool = False
    liked: bool = False
    can_like: bool = False
    position_ms: int = 0
    duration_ms: int = 0
    engine: str = "spotify"


class MiniPlayerCommand(BaseModel):
    action: str
    value: Any = None


@router.post("/miniplayer/open")
async def api_miniplayer_open(request: Request) -> dict[str, Any]:
    port = request.url.port or 8765
    return await asyncio.to_thread(mini_player_manager.open_window, port)


@router.post("/miniplayer/close")
async def api_miniplayer_close(restore: bool = Query(False)) -> dict[str, Any]:
    return await asyncio.to_thread(mini_player_manager.close_window, restore)


@router.get("/miniplayer/state")
async def api_miniplayer_get_state() -> dict[str, Any]:
    return mini_player_manager.get_state()


@router.post("/miniplayer/state")
async def api_miniplayer_set_state(req: MiniPlayerStateUpdate) -> dict[str, Any]:
    return mini_player_manager.update_state(req.model_dump())


@router.post("/miniplayer/cmd")
async def api_miniplayer_cmd(req: MiniPlayerCommand) -> dict[str, Any]:
    if manager._loop:
        msg = {"type": "miniplayer_cmd", "action": req.action, "value": req.value}
        for q in list(manager.subscribers):
            manager._loop.call_soon_threadsafe(_safe_put_nowait, q, msg)
    return {"ok": True}


# ==================== PHASE 5: HYBRID RADIO & AUTOPLAY ====================
class RadioRequest(BaseModel):
    seed_track_id: str = ""
    seed_artist_id: str = ""
    seed_artist_name: str = ""
    seed_title: str = ""
    exclude_ids: list[str] = []
    limit: int = 15


@router.post("/radio")
async def api_spotify_radio(req: RadioRequest) -> dict[str, Any]:
    try:
        return await spotify_session.generate_hybrid_radio(
            seed_track_id=req.seed_track_id,
            seed_artist_id=req.seed_artist_id,
            seed_artist_name=req.seed_artist_name,
            seed_title=req.seed_title,
            exclude_ids=req.exclude_ids,
            limit=req.limit,
        )
    except Exception as exc:
        raise_spotify_http_error(exc)



