from __future__ import annotations

import asyncio
import ctypes
import gc
import json
import os
import secrets
import shutil
import subprocess
import time
import webbrowser
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any, Optional

import httpx
from fastapi import Body, FastAPI, File, HTTPException, Query, Request, UploadFile, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, HTMLResponse, Response, StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from .achievements_engine import achievements_engine
from .boot_splash import boot_splash
from .database import DEFAULT_GUEST_UID, aura_db
from .audio_fx import (
    FFPROBE_EXE,
    delete_custom_fx_preset,
    ensure_reverb_ir,
    ensure_vinyl_loop,
    extract_existing_metadata_and_cover,
    extract_waveform_peaks,
    load_custom_fx_presets,
    probe_duration,
    render_local_fx_export,
    save_custom_fx_preset,
)
from .converter_engine import (
    COOKIES_TXT_FILE,
    HISTORY_FILE,
    ROOT_DIR,
    append_history,
    load_history,
    load_settings,
    manager,
    prepare_cover_jpeg,
    remove_history_by_path,
    resolve_direct_audio_stream_sync,
    sanitize_filename,
    save_settings,
)
from .metadata_engine import (
    HEADERS,
    analyze_any_url,
    detect_platform,
    fetch_lyrics,
    fetch_spotify_track_covers_batch,
    search_youtube,
)
from .dj_engine import analyze_local_dj_sync, enrich_spotify_dj_batch
from .librespot_engine import librespot_engine
from .paths import RUNTIME_DIR, STATIC_DIR
from .stem_engine import (
    export_custom_stem_mix_sync,
    get_active_compute_device,
    stem_manager,
    unload_stem_models,
)
from .spotify_oauth import spotify_session
from .spotify_parity_api import router as spotify_parity_router
from .spotify_stats_engine import spotify_stats_engine
from .taskbar_media import taskbar_media
from .updater import updater
from .version import APP_VERSION
from .wasapi_spectrum import wasapi_spectrum
from .webview_memory import webview_memory

STAGED_DIR = RUNTIME_DIR / "staged_inputs"
STEMS_CACHE_DIR = RUNTIME_DIR / "stems_cache"
PLAYER_TRACKS_FILE = RUNTIME_DIR / "player_tracks.json"
PLAYER_EXCLUDED_FILE = RUNTIME_DIR / "player_excluded.json"

AUDIO_EXTS = {".mp3", ".flac", ".wav", ".m4a", ".opus", ".ogg", ".aac", ".wma"}
VIDEO_EXTS = {".mp4", ".mkv", ".webm", ".mov", ".avi"}
MEDIA_EXTS = AUDIO_EXTS | VIDEO_EXTS

_COVER_MEM_CACHE: dict[str, bytes] = {}
_PROXY_IMG_CACHE: dict[str, tuple[bytes, str]] = {}
_PROXY_IMG_CACHE_MAX = 180
_IMAGE_PROXY_CLIENT: Optional[httpx.AsyncClient] = None


def _get_image_proxy_client() -> httpx.AsyncClient:
    global _IMAGE_PROXY_CLIENT
    if _IMAGE_PROXY_CLIENT is None or _IMAGE_PROXY_CLIENT.is_closed:
        _IMAGE_PROXY_CLIENT = httpx.AsyncClient(
            headers=HEADERS,
            follow_redirects=True,
            timeout=10.0,
            limits=httpx.Limits(max_connections=32, max_keepalive_connections=16),
        )
    return _IMAGE_PROXY_CLIENT


_COMPLETED_STEM_ACH_IDS: set[str] = set()


def _broadcast_achievements_update(payload: dict[str, Any]) -> None:
    if not manager._loop:
        return
    for q in list(manager.subscribers):
        manager._loop.call_soon_threadsafe(q.put_nowait, payload)


def _broadcast_stem_update(stem_job: dict[str, Any]) -> None:
    if stem_job.get("status") == "completed":
        jid = str(stem_job.get("id") or "")
        if jid and jid not in _COMPLETED_STEM_ACH_IDS:
            _COMPLETED_STEM_ACH_IDS.add(jid)
            try:
                achievements_engine.record_event(
                    "stem_completed",
                    {
                        "mode": stem_job.get("mode", "2stems"),
                        "stem_count": len(stem_job.get("stems") or []),
                    },
                )
            except Exception:
                pass
    if not manager._loop:
        return
    msg = {"type": "stem_update", "job": stem_job}
    for q in list(manager.subscribers):
        manager._loop.call_soon_threadsafe(q.put_nowait, msg)


def _broadcast_app_update(update_state: dict[str, Any]) -> None:
    if not manager._loop:
        return
    msg = {"type": "app_update", "update": update_state}
    for q in list(manager.subscribers):
        manager._loop.call_soon_threadsafe(q.put_nowait, msg)


def broadcast_media_command(action: str) -> None:
    """Broadcast native Windows Taskbar thumbnail button clicks (prev/toggle/next) to the UI."""
    if not manager._loop:
        return
    msg = {"type": "media_command", "action": action}
    for q in list(manager.subscribers):
        manager._loop.call_soon_threadsafe(q.put_nowait, msg)


def broadcast_window_state(win_state: Any) -> None:
    """Broadcast frameless window maximize/fullscreen changes to the UI."""
    if not manager._loop:
        return
    if isinstance(win_state, dict):
        msg = {"type": "window_state", **win_state}
    else:
        msg = {"type": "window_state", "maximized": bool(win_state), "fullscreen": False}
    for q in list(manager.subscribers):
        manager._loop.call_soon_threadsafe(q.put_nowait, msg)


@asynccontextmanager
async def lifespan(app: FastAPI):
    loop = asyncio.get_running_loop()
    manager.set_loop(loop)
    stem_manager.set_broadcaster(_broadcast_stem_update)
    updater.set_broadcaster(_broadcast_app_update)
    achievements_engine.set_broadcaster(_broadcast_achievements_update)
    load_settings()
    try:
        aura_db.migrate_legacy_json_if_needed()
        achievements_engine.reload_for_active_uid(broadcast=False)
        spotify_stats_engine.reload_for_active_uid()
        all_convs = aura_db.list_conversions(limit=500, include_deleted_from_disk=True)
        achievements_engine.sync_from_history(all_convs or load_history(), len(load_custom_fx_presets()), force=False)
    except Exception:
        pass
    STAGED_DIR.mkdir(parents=True, exist_ok=True)
    # Clean temporary AI stems cache & staged drag-drop files from previous sessions
    for tmp_dir in (STEMS_CACHE_DIR, STAGED_DIR):
        if tmp_dir.exists():
            shutil.rmtree(tmp_dir, ignore_errors=True)
        tmp_dir.mkdir(parents=True, exist_ok=True)
    # Kick off immediate background Spotify Live cache warm-up so Spotify tab is 100% ready before user clicks!
    asyncio.create_task(spotify_session.preload_boot_cache(boot_splash.set_progress))
    yield
    global _IMAGE_PROXY_CLIENT
    if _IMAGE_PROXY_CLIENT is not None and not _IMAGE_PROXY_CLIENT.is_closed:
        await _IMAGE_PROXY_CLIENT.aclose()
        _IMAGE_PROXY_CLIENT = None
    await librespot_engine.stop()
    await spotify_session.close()


app = FastAPI(title="Aura Music", lifespan=lifespan)
app.include_router(spotify_parity_router)
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.middleware("http")
async def allow_private_network_cors(request: Request, call_next):
    if request.method == "OPTIONS" and request.headers.get("access-control-request-private-network") == "true":
        return Response(
            status_code=204,
            headers={
                "Access-Control-Allow-Origin": "*",
                "Access-Control-Allow-Methods": "*",
                "Access-Control-Allow-Headers": "*",
                "Access-Control-Allow-Private-Network": "true",
            },
        )
    response = await call_next(request)
    response.headers["Access-Control-Allow-Private-Network"] = "true"
    if (
        request.url.path in (
            "/", "/index.html", "/miniplayer.html", "/styles.css", "/fullscreen_now.css", "/spotify_parity.css",
            "/app.js", "/spotify_live.js", "/spotify_wrapped.js", "/fullscreen_now.js", "/web_engine.js",
            "/spotify_context_menu.js", "/spotify_lyrics_view.js", "/spotify_miniplayer.js",
            "/audio_pro_engine.js", "/spotify_jam.js", "/firebase_config.js",
            "/firebase_cloud.js", "/firebase_social_service.js",
        )
        or request.url.path.startswith("/wrapped/")
    ):
        response.headers["Cache-Control"] = "no-store, no-cache, must-revalidate, max-age=0"
    return response


class AnalyzeRequest(BaseModel):
    query: str


class DownloadRequest(BaseModel):
    platform: str = "youtube"
    source_url: str
    mode: str = "audio"
    format: str = "mp3"
    quality: str = "192"
    sample_rate: str = "auto"
    channels: str = "2"
    fps_limit: str = "60"
    video_audio_bitrate: str = "256"
    h264_compat: bool = False
    embed_metadata: bool = True
    save_artwork_file: bool = False
    square_cover: bool = True
    embed_lyrics: bool = True
    save_lrc_file: Optional[bool] = None
    loudnorm: Optional[bool] = None
    subtitles_mode: Optional[str] = None
    cookies_browser: Optional[str] = None
    subfolder_mode: Optional[str] = None
    filename_template: Optional[str] = None
    generate_m3u: Optional[bool] = None
    skip_existing: Optional[bool] = None
    is_collection_item: bool = False
    trim_start: Optional[float] = None
    trim_end: Optional[float] = None
    audio_fx: Optional[dict[str, Any]] = None
    output_dir: Optional[str] = None
    metadata: dict[str, Any] = Field(default_factory=dict)


class BatchDownloadRequest(BaseModel):
    items: list[DownloadRequest]


class RevealRequest(BaseModel):
    path: str


class SettingsUpdateRequest(BaseModel):
    output_dir: Optional[str] = None
    save_artwork_file: Optional[bool] = None
    embed_lyrics: Optional[bool] = None
    save_lrc_file: Optional[bool] = None
    square_cover_for_audio: Optional[bool] = None
    default_mode: Optional[str] = None
    default_audio_format: Optional[str] = None
    default_audio_quality: Optional[str] = None
    default_video_format: Optional[str] = None
    default_video_quality: Optional[str] = None
    sample_rate: Optional[str] = None
    channels: Optional[str] = None
    fps_limit: Optional[str] = None
    video_audio_bitrate: Optional[str] = None
    loudnorm: Optional[bool] = None
    subfolder_mode: Optional[str] = None
    filename_template: Optional[str] = None
    generate_m3u: Optional[bool] = None
    skip_existing: Optional[bool] = None
    max_concurrent: Optional[int] = None
    cookies_browser: Optional[str] = None
    subtitles_mode: Optional[str] = None


class PlaylistCoversRequest(BaseModel):
    platform: str = "spotify"
    track_ids: list[str] = Field(default_factory=list)


class SpotifyLoginRequest(BaseModel):
    client_id: str
    redirect_uri: Optional[str] = None


class SpotifyPlayRequest(BaseModel):
    device_id: str = ""
    uris: list[str] = Field(default_factory=list)
    context_uri: str = ""
    offset_uri: str = ""


class SpotifyLikeRequest(BaseModel):
    track_id: str
    like: bool = True


class SpotifyTransferRequest(BaseModel):
    device_id: str
    play: bool = False


class SpotifyShuffleRequest(BaseModel):
    state: bool
    device_id: str = ""


class SpotifyRepeatRequest(BaseModel):
    mode: str = "off"
    device_id: str = ""


class SpotifyQueueAddRequest(BaseModel):
    uri: str
    device_id: str = ""


class LibrespotStartRequest(BaseModel):
    open_browser: bool = False


class LibrespotCommandRequest(BaseModel):
    action: str
    value: Any = None


class SoloistApiKeyRequest(BaseModel):
    api_key: str


class PlaybackStateRequest(BaseModel):
    playing: bool = False
    title: str = ""
    artist: str = ""


class DjAnalyzeLocalRequest(BaseModel):
    paths: list[str] = Field(default_factory=list)


class DjAnalyzeSpotifyRequest(BaseModel):
    tracks: list[dict[str, Any]] = Field(default_factory=list)


def _get_process_ram_mb() -> int:
    return webview_memory.get_ram_stats()["ram_mb"]


@app.get("/api/system/ram")
async def api_system_ram() -> dict[str, Any]:
    return {
        "ok": True,
        **webview_memory.get_ram_stats(),
        "low_memory": bool(webview_memory._preferred_low),
    }


@app.get("/api/health")
async def health() -> dict[str, Any]:
    return {
        "ok": True,
        "version": APP_VERSION,
        "settings": load_settings(),
        "ai_device": get_active_compute_device(),
        "ram_mb": _get_process_ram_mb(),
    }


@app.get("/api/app/version")
async def api_app_version() -> dict[str, Any]:
    return updater.get_status()


@app.get("/api/app/update-status")
async def api_app_update_status() -> dict[str, Any]:
    return updater.get_status()


@app.post("/api/app/check-update")
async def api_app_check_update() -> dict[str, Any]:
    return await updater.check_for_updates()


@app.post("/api/app/install-update")
async def api_app_install_update() -> dict[str, Any]:
    return await updater.start_install()


class BootProgressRequest(BaseModel):
    pct: float = 0.0
    status: str = ""


@app.post("/api/app/boot-progress")
async def api_app_boot_progress(req: BootProgressRequest) -> dict[str, Any]:
    boot_splash.set_progress(req.pct, req.status or None)
    return {"ok": True}


@app.post("/api/app/boot-ready")
async def api_app_boot_ready() -> dict[str, Any]:
    boot_splash.complete_and_reveal()
    return {"ok": True}


@app.post("/api/app/playback-state")
async def api_app_playback_state(req: PlaybackStateRequest) -> dict[str, Any]:
    taskbar_media.set_playing(req.playing)
    return {"ok": True}


class WindowControlRequest(BaseModel):
    action: str  # minimize | maximize | fullscreen | close


class WindowMoveRequest(BaseModel):
    x: int
    y: int
    restore_if_max: bool = False


class WindowBoundsRequest(BaseModel):
    x: int
    y: int
    w: int
    h: int


@app.get("/api/window/state")
async def api_window_state() -> dict[str, Any]:
    from .window_chrome import window_chrome
    return window_chrome.get_state()


@app.post("/api/window/control")
async def api_window_control(req: WindowControlRequest) -> dict[str, Any]:
    from .window_chrome import window_chrome
    act = (req.action or "").strip().lower()
    if act == "minimize":
        window_chrome.minimize()
    elif act in ("maximize", "toggle_maximize", "restore"):
        window_chrome.toggle_maximize()
    elif act in ("fullscreen", "toggle_fullscreen"):
        window_chrome.toggle_fullscreen()
    elif act == "close":
        window_chrome.close()
    return {"ok": True, **window_chrome.get_state()}


@app.post("/api/window/move")
async def api_window_move(req: WindowMoveRequest) -> dict[str, Any]:
    from .window_chrome import window_chrome
    window_chrome.move_to(req.x, req.y, req.restore_if_max)
    return {"ok": True}


@app.post("/api/window/bounds")
async def api_window_bounds(req: WindowBoundsRequest) -> dict[str, Any]:
    from .window_chrome import window_chrome
    window_chrome.set_bounds(req.x, req.y, req.w, req.h)
    return {"ok": True}


class TrimRamRequest(BaseModel):
    low_memory: Optional[bool] = None
    trim: bool = True


@app.post("/api/system/trim-ram")
async def api_system_trim_ram(req: Optional[TrimRamRequest] = Body(default=None)) -> dict[str, Any]:
    _COVER_MEM_CACHE.clear()
    _PROXY_IMG_CACHE.clear()
    unload_stem_models()
    gc.collect()
    if req is not None and req.low_memory is not None:
        webview_memory.set_low_memory(req.low_memory, trim=False)
    do_trim = True if req is None else bool(req.trim)
    stats = webview_memory.trim_process_tree() if do_trim else {"trimmed_processes": 0, "browser_pid": 0}
    return {"ok": True, "ram_mb": _get_process_ram_mb(), **stats}


@app.post("/api/dj/analyze-local")
async def api_dj_analyze_local(req: DjAnalyzeLocalRequest) -> dict[str, Any]:
    out: dict[str, Any] = {}
    for raw_p in req.paths[:30]:
        fp = Path(raw_p)
        if fp.exists() and fp.is_file():
            out[raw_p] = await asyncio.to_thread(analyze_local_dj_sync, fp)
    if out:
        achievements_engine.record_event("dj_mix", {"source": "local", "count": len(out)})
    return {"dj": out}


@app.post("/api/dj/analyze-spotify")
async def api_dj_analyze_spotify(req: DjAnalyzeSpotifyRequest) -> dict[str, Any]:
    res = await enrich_spotify_dj_batch(req.tracks)
    if res:
        achievements_engine.record_event("dj_mix", {"source": "spotify", "count": len(res)})
    return {"dj": res}


# ==================== OFFICIAL SPOTIFY LIVE (OAUTH PKCE + WEB API + SDK) ====================
def _spotify_redirect_uri(request: Request) -> str:
    port = request.url.port or 8765
    return f"http://127.0.0.1:{port}/api/spotify/callback"


@app.get("/api/spotify/status")
async def api_spotify_status(request: Request) -> dict[str, Any]:
    return spotify_session.get_public_status(_spotify_redirect_uri(request))


@app.post("/api/spotify/login")
async def api_spotify_login(req: SpotifyLoginRequest, request: Request) -> dict[str, Any]:
    redir = (req.redirect_uri or "").strip() or _spotify_redirect_uri(request)
    try:
        return spotify_session.start_oauth(req.client_id, redir, open_browser=True)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@app.get("/api/spotify/callback")
async def api_spotify_callback(
    code: str = Query(""),
    state: str = Query(""),
    error: str = Query(""),
):
    if error:
        return HTMLResponse(
            f"""<!doctype html><html lang="ro"><body style="background:#080a0f;color:#f8fafc;font-family:system-ui;display:grid;place-items:center;height:100vh;margin:0">
            <div style="text-align:center;max-width:440px;padding:32px;border-radius:16px;background:#10141f;border:1px solid #ef4444">
            <h2 style="color:#f87171;margin:0 0 10px">Autorizare anulată</h2>
            <p style="color:#94a3b8;font-size:14px">Spotify a returnat: {error}. Poți închide această pagină.</p>
            </div></body></html>""",
            status_code=400,
        )
    try:
        info = await spotify_session.handle_callback(code, state)
        achievements_engine.record_event("spotify_connect")
        uname = (info.get("user") or {}).get("display_name") or "Spotify"
        return HTMLResponse(
            f"""<!doctype html><html lang="ro"><body style="background:#080a0f;color:#f8fafc;font-family:system-ui;display:grid;place-items:center;height:100vh;margin:0">
            <div style="text-align:center;max-width:440px;padding:34px;border-radius:18px;background:#10141f;border:1px solid #1db954;box-shadow:0 0 40px rgba(29,185,84,0.22)">
            <h2 style="color:#34d399;margin:0 0 10px">Conectat la Spotify!</h2>
            <p style="color:#cbd5e1;font-size:14px;line-height:1.5">Bun venit, <strong>{uname}</strong>! Contul tău este conectat în <strong>Aura Music</strong>.<br>Poți închide această fereastră și reveni în aplicație.</p>
            <script>setTimeout(()=>window.close(), 1800);</script>
            </div></body></html>"""
        )
    except Exception as exc:
        return HTMLResponse(
            f"""<!doctype html><html lang="ro"><body style="background:#080a0f;color:#f8fafc;font-family:system-ui;display:grid;place-items:center;height:100vh;margin:0">
            <div style="text-align:center;max-width:460px;padding:32px;border-radius:16px;background:#10141f;border:1px solid #ef4444">
            <h2 style="color:#f87171;margin:0 0 10px">Eroare conectare Spotify</h2>
            <p style="color:#94a3b8;font-size:13px">{exc}</p>
            </div></body></html>""",
            status_code=400,
        )


@app.post("/api/spotify/disconnect")
async def api_spotify_disconnect() -> dict[str, Any]:
    await librespot_engine.reset_auth()
    spotify_session.disconnect()
    return {"ok": True}


@app.get("/api/spotify/token")
async def api_spotify_token() -> dict[str, Any]:
    try:
        tok = await spotify_session.get_valid_token()
        return {"access_token": tok}
    except Exception as exc:
        raise HTTPException(status_code=401, detail=str(exc))


@app.get("/api/spotify/home")
async def api_spotify_home() -> dict[str, Any]:
    try:
        data = await spotify_session.get_home_feed()
        asyncio.create_task(spotify_stats_engine.sync_with_spotify(spotify_session, force=False))
        return data
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@app.get("/api/spotify/playlists")
async def api_spotify_playlists(fresh: bool = Query(False)) -> dict[str, Any]:
    try:
        pls = await spotify_session.get_cached_or_fetch(
            "playlists",
            lambda: spotify_session.get_playlists(limit=50),
            ttl=120.0,
            fresh=fresh,
        )
        return {"playlists": pls}
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@app.get("/api/spotify/playlist/{playlist_id}")
async def api_spotify_playlist_detail(playlist_id: str) -> dict[str, Any]:
    try:
        return await spotify_session.get_playlist_full(playlist_id)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@app.get("/api/spotify/liked")
async def api_spotify_liked(offset: int = Query(0, ge=0), limit: int = Query(50, ge=1, le=50)) -> dict[str, Any]:
    try:
        return await spotify_session.get_liked_tracks(limit=limit, offset=offset)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@app.get("/api/spotify/search")
async def api_spotify_search(q: str = Query(..., min_length=1)) -> dict[str, Any]:
    try:
        return await spotify_session.search_catalog(q)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@app.post("/api/spotify/like")
async def api_spotify_like(req: SpotifyLikeRequest) -> dict[str, Any]:
    try:
        res = await spotify_session.toggle_like(req.track_id, req.like)
        if req.like:
            achievements_engine.record_event("spotify_like")
        return res
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@app.get("/api/spotify/like/check")
async def api_spotify_like_check(track_id: str = Query(..., min_length=1)) -> dict[str, Any]:
    try:
        return {"liked": await spotify_session.check_liked(track_id)}
    except Exception:
        return {"liked": False}


@app.get("/api/spotify/search/playlists")
async def api_spotify_search_playlists_more(
    q: str = Query(..., min_length=1),
    offset: int = Query(0, ge=0),
) -> dict[str, Any]:
    try:
        return await spotify_session.search_playlists_more(q, offset=offset)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@app.get("/api/spotify/artist/{artist_id}")
async def api_spotify_artist_detail(artist_id: str) -> dict[str, Any]:
    try:
        return await spotify_session.get_artist_full(artist_id)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@app.get("/api/spotify/artist/{artist_id}/discography")
async def api_spotify_artist_discography_more(
    artist_id: str,
    album_offset: int = Query(8, ge=0),
) -> dict[str, Any]:
    try:
        return await spotify_session.get_artist_discography_more(artist_id, album_offset=album_offset)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@app.post("/api/spotify/play")
async def api_spotify_play(req: SpotifyPlayRequest) -> dict[str, Any]:
    try:
        return await spotify_session.play_on_device(
            device_id=req.device_id,
            uris=req.uris or None,
            context_uri=req.context_uri,
            offset_uri=req.offset_uri,
        )
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@app.post("/api/spotify/transfer")
async def api_spotify_transfer(req: SpotifyTransferRequest) -> dict[str, Any]:
    try:
        return await spotify_session.transfer_device(req.device_id, req.play)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@app.get("/api/spotify/album/{album_id}")
async def api_spotify_album_detail(album_id: str) -> dict[str, Any]:
    try:
        return await spotify_session.get_album_full(album_id)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@app.get("/api/spotify/devices")
async def api_spotify_devices() -> dict[str, Any]:
    try:
        return {"devices": await spotify_session.get_devices()}
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@app.get("/api/spotify/queue")
async def api_spotify_queue() -> dict[str, Any]:
    if librespot_engine.is_running():
        local_q = await librespot_engine.get_queue()
        if local_q is not None and len(local_q) > 0:
            return {"queue": local_q, "source": "soloist"}
    try:
        res = await spotify_session.get_queue()
        if isinstance(res, dict) and res.get("queue"):
            return res
    except Exception:
        pass
    return {"queue": []}


@app.get("/api/spotify/librespot/status")
async def api_librespot_status() -> dict[str, Any]:
    return await librespot_engine.get_status()


@app.post("/api/spotify/librespot/start")
async def api_librespot_start(req: Optional[LibrespotStartRequest] = Body(default=None)) -> dict[str, Any]:
    try:
        open_br = bool(req.open_browser) if req is not None else False
        return await librespot_engine.start(open_pair_browser=open_br)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@app.post("/api/spotify/librespot/stop")
async def api_librespot_stop() -> dict[str, Any]:
    return await librespot_engine.stop()


@app.post("/api/spotify/librespot/play")
async def api_librespot_play(req: SpotifyPlayRequest) -> dict[str, Any]:
    try:
        res = await librespot_engine.play(
            uris=req.uris or None,
            context_uri=req.context_uri,
            offset_uri=req.offset_uri,
            spotify_web_session=spotify_session,
        )
        achievements_engine.record_event("spotify_lossless")
        return res
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@app.post("/api/spotify/librespot/command")
async def api_librespot_command(req: LibrespotCommandRequest) -> dict[str, Any]:
    try:
        return await librespot_engine.command(req.action, req.value)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@app.post("/api/spotify/librespot/api-key")
async def api_librespot_save_key(req: SoloistApiKeyRequest) -> dict[str, Any]:
    try:
        return await librespot_engine.set_api_key(req.api_key)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@app.post("/api/spotify/queue/add")
async def api_spotify_queue_add(req: SpotifyQueueAddRequest) -> dict[str, Any]:
    # Try active Soloist engine first (zero latency + auto-activates device), then Spotify Web API!
    if librespot_engine.is_running():
        try:
            sol_res = await librespot_engine.command("add_to_queue", req.uri)
            if sol_res and sol_res.get("ok"):
                achievements_engine.record_event("spotify_queue_add")
                return {"ok": True, "engine": "soloist_lossless"}
        except Exception:
            pass
    try:
        dev_id = req.device_id
        if not dev_id and librespot_engine.is_running():
            dev_id = await librespot_engine._resolve_connect_device_id(spotify_session)
        res = await spotify_session.add_to_queue(req.uri, dev_id)
        achievements_engine.record_event("spotify_queue_add")
        return res
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@app.post("/api/spotify/shuffle")
async def api_spotify_shuffle(req: SpotifyShuffleRequest) -> dict[str, Any]:
    try:
        return await spotify_session.set_shuffle(req.state, req.device_id)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@app.post("/api/spotify/repeat")
async def api_spotify_repeat(req: SpotifyRepeatRequest) -> dict[str, Any]:
    try:
        return await spotify_session.set_repeat(req.mode, req.device_id)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@app.get("/api/spotify/lyrics")
async def api_spotify_lyrics(
    artist: str = Query(""),
    title: str = Query(""),
    duration: int = Query(0),
) -> dict[str, Any]:
    async with httpx.AsyncClient(headers=HEADERS, follow_redirects=True) as client:
        return await fetch_lyrics(client, artist, title, duration=duration)


# ---------- SPOTIFY-ONLY WEEKLY REPORT & MONTHLY WRAPPED ----------
@app.post("/api/spotify/stats/sync")
async def api_spotify_stats_sync(force: bool = Query(False)) -> dict[str, Any]:
    try:
        return await spotify_stats_engine.sync_with_spotify(spotify_session, force=force)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@app.post("/api/spotify/stats/scrobble")
async def api_spotify_stats_scrobble(payload: dict[str, Any] = Body(...)) -> dict[str, Any]:
    return spotify_stats_engine.record_live_scrobble(payload)


@app.get("/api/spotify/stats/weekly")
async def api_spotify_stats_weekly(
    week: Optional[str] = Query(None),
    sync: bool = Query(True),
    force_sync: bool = Query(False),
) -> dict[str, Any]:
    if sync or force_sync:
        try:
            await spotify_stats_engine.sync_with_spotify(spotify_session, force=force_sync)
        except Exception:
            pass
    report = spotify_stats_engine.get_weekly_report(week_key=week)
    st = spotify_session.get_public_status()
    report["user"] = st.get("user")
    return report


@app.get("/api/spotify/stats/wrapped")
async def api_spotify_stats_wrapped(
    month: Optional[str] = Query(None),
    sync: bool = Query(True),
    force_sync: bool = Query(False),
) -> dict[str, Any]:
    if sync or force_sync:
        try:
            await spotify_stats_engine.sync_with_spotify(spotify_session, force=force_sync)
        except Exception:
            pass
    wrapped = spotify_stats_engine.get_monthly_wrapped(month_key=month)
    st = spotify_session.get_public_status()
    wrapped["user"] = st.get("user")
    return wrapped


@app.get("/api/spotify/wrapped/dataset")
async def api_spotify_wrapped_dataset(
    time_range: str = Query("short_term"),
    force_sync: bool = Query(False),
) -> dict[str, Any]:
    """Return the complete 50-track / 50-artist / 50-recently-played dataset for Dynamic Procedural Wrapped."""
    try:
        return await spotify_stats_engine.get_dynamic_wrapped_dataset(
            spotify_session,
            time_range=time_range,
            force=force_sync,
        )
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc))


class SaveWrappedPlaylistRequest(BaseModel):
    name: str = "Aura Music Wrapped"
    description: str = "Generat cu Aura Music Dynamic Wrapped Engine"
    uris: list[str] = []
    public: bool = False


@app.post("/api/spotify/wrapped/save-playlist")
async def api_spotify_wrapped_save_playlist(req: SaveWrappedPlaylistRequest) -> dict[str, Any]:
    """Create a Spotify playlist from the user's Wrapped top tracks."""
    try:
        return await spotify_session.create_wrapped_playlist(
            name=req.name,
            description=req.description,
            track_uris=req.uris,
            public=req.public,
        )
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc))


_WRAPPED_PREVIEW_CACHE: dict[str, tuple[float, str, str]] = {}
_ALLOWED_PREVIEW_HOSTS = (".dzcdn.net", ".mzstatic.com", ".scdn.co")


@app.get("/api/spotify/stats/preview-url")
async def api_spotify_wrapped_preview_url(
    artist: str = Query(""),
    title: str = Query(""),
) -> dict[str, Any]:
    """Fast 30s chorus preview resolver (Deezer + iTunes fallback) for Spotify Wrapped background music."""
    clean_t = (title or "").strip()
    clean_a = (artist or "").split(",")[0].strip()
    if not clean_t:
        return {"preview_url": "", "source": ""}
    cache_key = f"{clean_a.lower()}|{clean_t.lower()}"
    now = time.time()
    cached = _WRAPPED_PREVIEW_CACHE.get(cache_key)
    if cached and (now - cached[0]) < 900.0:
        raw_u, src = cached[1], cached[2]
        from urllib.parse import quote
        return {
            "preview_url": f"/api/spotify/stats/preview-audio?url={quote(raw_u, safe='')}" if raw_u else "",
            "source": src,
        }

    q = f"{clean_a} {clean_t}".strip()
    found_url = ""
    found_src = ""
    async with httpx.AsyncClient(headers=HEADERS, follow_redirects=True, timeout=5.0) as client:
        # 1) Deezer public search -> instant high-energy 30s chorus MP3s
        try:
            r = await client.get("https://api.deezer.com/search", params={"q": q, "limit": 4})
            if r.status_code == 200:
                items = (r.json() or {}).get("data") or []
                for it in items:
                    pu = str(it.get("preview") or "")
                    if pu.startswith("https://"):
                        found_url = pu
                        found_src = "deezer"
                        break
        except Exception:
            pass

        # 2) Fallback: iTunes Search API -> 30s AAC/M4A previews
        if not found_url:
            try:
                r2 = await client.get(
                    "https://itunes.apple.com/search",
                    params={"term": q, "entity": "song", "limit": 4},
                )
                if r2.status_code == 200:
                    items2 = (r2.json() or {}).get("results") or []
                    for it in items2:
                        pu = str(it.get("previewUrl") or "")
                        if pu.startswith("https://"):
                            found_url = pu
                            found_src = "itunes"
                            break
            except Exception:
                pass

    if len(_WRAPPED_PREVIEW_CACHE) > 200:
        _WRAPPED_PREVIEW_CACHE.clear()
    _WRAPPED_PREVIEW_CACHE[cache_key] = (now, found_url, found_src)
    from urllib.parse import quote
    return {
        "preview_url": f"/api/spotify/stats/preview-audio?url={quote(found_url, safe='')}" if found_url else "",
        "source": found_src,
    }


@app.get("/api/spotify/stats/preview-audio")
async def api_spotify_wrapped_preview_audio(url: str = Query(...)):
    """CORS-safe proxy for 30s Wrapped background previews so WebAudio AnalyserNode works cleanly."""
    from urllib.parse import urlparse
    parsed = urlparse(url)
    host = (parsed.hostname or "").lower()
    if parsed.scheme != "https" or not any(host.endswith(suf) for suf in _ALLOWED_PREVIEW_HOSTS):
        raise HTTPException(status_code=400, detail="URL preview nepermis.")
    try:
        client = _get_image_proxy_client()
        resp = await client.get(url, timeout=10.0)
        if resp.status_code != 200:
            raise HTTPException(status_code=404, detail="Preview indisponibil.")
        ctype = resp.headers.get("content-type", "audio/mpeg")
        return Response(
            content=resp.content,
            media_type=ctype,
            headers={
                "Access-Control-Allow-Origin": "*",
                "Cache-Control": "public, max-age=1800",
            },
        )
    except HTTPException:
        raise
    except Exception:
        raise HTTPException(status_code=502, detail="Eroare la încărcarea preview-ului audio.")


class SaveWrappedPosterRequest(BaseModel):
    data_url: str
    filename: str = "spotify-wrapped.png"


@app.post("/api/spotify/stats/save-poster")
async def api_spotify_save_wrapped_poster(req: SaveWrappedPosterRequest) -> dict[str, Any]:
    """Save generated Weekly Report / Monthly Wrapped PNG poster directly into the user's Aura Music Downloads folder."""
    import base64

    raw_url = (req.data_url or "").strip()
    if "," not in raw_url:
        raise HTTPException(status_code=400, detail="Imagine PNG invalidă.")
    b64_part = raw_url.split(",", 1)[1]
    try:
        png_bytes = base64.b64decode(b64_part)
    except Exception:
        raise HTTPException(status_code=400, detail="Nu s-a putut decoda imaginea PNG.")
    if len(png_bytes) < 128 or len(png_bytes) > 25 * 1024 * 1024:
        raise HTTPException(status_code=400, detail="Dimensiune imagine PNG invalidă.")

    out_dir = Path(load_settings()["output_dir"])
    out_dir.mkdir(parents=True, exist_ok=True)
    stem = sanitize_filename(Path(req.filename or "spotify-wrapped.png").stem) or "spotify-wrapped"
    dest = out_dir / f"{stem}.png"
    idx = 2
    while dest.exists():
        dest = out_dir / f"{stem} ({idx}).png"
        idx += 1
    dest.write_bytes(png_bytes)
    return {"ok": True, "path": str(dest), "file_name": dest.name, "folder": str(out_dir)}


@app.post("/api/analyze")
async def api_analyze(req: AnalyzeRequest) -> dict[str, Any]:
    raw = (req.query or "").strip()
    if not raw:
        raise HTTPException(status_code=400, detail="Introdu un link sau numele unei melodii.")

    # Check if user pasted a direct local file path
    if not raw.startswith(("http://", "https://", "spotify:")):
        maybe_local = Path(raw.strip('"'))
        if maybe_local.exists() and maybe_local.is_file():
            info = await asyncio.to_thread(_inspect_local_file_for_studio, maybe_local)
            return {"type": "media", "data": info}

    platform = detect_platform(raw)
    cookies_browser = load_settings().get("cookies_browser") or "none"
    try:
        if platform == "search":
            results = await search_youtube(raw, limit=10)
            achievements_engine.record_event("search", {"kind": "analyze_search"})
            return {"type": "search", "query": raw, "results": results}
        info = await analyze_any_url(raw, cookies_browser=cookies_browser)
        achievements_engine.record_event("search", {"kind": "analyze_url", "platform": platform})
        return {"type": "media", "data": info}
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@app.get("/api/search")
async def api_search(q: str = Query(..., min_length=1)) -> dict[str, Any]:
    results = await search_youtube(q, limit=10)
    achievements_engine.record_event("search", {"kind": "direct_search"})
    return {"results": results}


@app.get("/api/explore/catalog")
async def api_explore_catalog() -> dict[str, Any]:
    from .explore_engine import get_explore_catalog
    return {"charts": get_explore_catalog()}


@app.get("/api/explore/chart/{chart_id}")
async def api_explore_chart(chart_id: str, refresh: bool = Query(False)) -> dict[str, Any]:
    from .explore_engine import fetch_explore_chart
    try:
        data = await fetch_explore_chart(chart_id, force_refresh=refresh)
        achievements_engine.record_event("explore_chart", {"chart_id": chart_id})
        return data
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc))


# ---------- LIVE ONLINE PREVIEW STREAM (FOR REAL-TIME WEBAUDIO FX BEFORE DOWNLOAD) ----------
@app.get("/api/preview-stream")
async def api_preview_stream(
    request: Request,
    url: str = Query(...),
    platform: str = Query("youtube"),
    artist: str = Query(""),
    title: str = Query(""),
    duration: int = Query(0),
    isrc: str = Query(""),
):
    """
    Proxies the direct audio stream of ANY online song/video (YouTube, Spotify, SoundCloud,
    TikTok, Apple Music, Deezer, etc.) with Range support and CORS headers so the browser's
    WebAudio FX graph can apply live Slowed+Reverb, 8D, Underwater, Pitch, Bass & EQ!
    """
    async def _open_upstream(force_refresh: bool = False):
        direct_url, upstream_headers = await asyncio.to_thread(
            resolve_direct_audio_stream_sync,
            url,
            platform,
            artist,
            title,
            duration,
            isrc,
            force_refresh,
        )
        fwd_headers = dict(upstream_headers)
        if "range" in request.headers:
            fwd_headers["Range"] = request.headers["range"]
        c = httpx.AsyncClient(follow_redirects=True, timeout=30.0)
        req_up = c.build_request("GET", direct_url, headers=fwd_headers)
        resp_up = await c.send(req_up, stream=True)
        return c, resp_up

    try:
        client, resp_up = await _open_upstream(force_refresh=False)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc))

    if resp_up.status_code >= 400:
        await resp_up.aclose()
        await client.aclose()
        # Retry once with fresh extraction in case cached stream URL expired (403/410)
        try:
            client, resp_up = await _open_upstream(force_refresh=True)
        except Exception as exc:
            raise HTTPException(status_code=502, detail=str(exc))

    if resp_up.status_code >= 400:
        await resp_up.aclose()
        await client.aclose()
        raise HTTPException(status_code=502, detail="Stream-ul de previzualizare nu este disponibil momentan.")

    out_headers = {"Accept-Ranges": "bytes", "Access-Control-Allow-Origin": "*"}
    for h_name in ("content-length", "content-range", "content-type"):
        if h_name in resp_up.headers:
            out_headers[h_name] = resp_up.headers[h_name]

    async def _iter_body():
        try:
            async for chunk in resp_up.aiter_bytes(65536):
                yield chunk
        finally:
            await resp_up.aclose()
            await client.aclose()

    return StreamingResponse(
        _iter_body(),
        status_code=resp_up.status_code,
        media_type=resp_up.headers.get("content-type", "audio/mp4"),
        headers=out_headers,
    )


# ---------- LOCAL FILE CONVERTER & DRAG-AND-DROP STAGING ----------
def _probe_video_resolution(fp: Path) -> list[dict[str, Any]]:
    if fp.suffix.lower() not in VIDEO_EXTS:
        return []
    try:
        creationflags = getattr(subprocess, "CREATE_NO_WINDOW", 0)
        pr = subprocess.run(
            [
                str(FFPROBE_EXE),
                "-v",
                "error",
                "-select_streams",
                "v:0",
                "-show_entries",
                "stream=width,height,r_frame_rate,codec_name",
                "-of",
                "json",
                str(fp),
            ],
            capture_output=True,
            text=True,
            creationflags=creationflags,
            timeout=8,
        )
        streams = (json.loads(pr.stdout or "{}").get("streams")) or []
        if not streams:
            return []
        st = streams[0]
        h = int(st.get("height") or 0)
        if h < 144:
            return []
        r_fps = st.get("r_frame_rate") or "30/1"
        num, den = (r_fps.split("/") + ["1"])[:2]
        fps = int(round(float(num) / max(1.0, float(den))))
        vcodec = st.get("codec_name") or "h264"
        heights = [x for x in (2160, 1440, 1080, 720, 480, 360) if x <= h]
        if h not in heights:
            heights.insert(0, h)
        return [
            {
                "height": hv,
                "label": f"{hv}p",
                "fps": fps,
                "hdr": False,
                "vcodec": vcodec,
                "has_h264": True,
                "filesize_mb": None,
            }
            for hv in heights
        ]
    except Exception:
        return []


def _inspect_local_file_for_studio(fp: Path) -> dict[str, Any]:
    meta, cover_bytes = extract_existing_metadata_and_cover(fp)
    dur = int(round(probe_duration(fp)))
    v_quals = _probe_video_resolution(fp)
    is_video = fp.suffix.lower() in VIDEO_EXTS and len(v_quals) > 0
    cover_url = f"/api/local/cover?path={fp}" if cover_bytes else ""
    if cover_bytes:
        _COVER_MEM_CACHE[str(fp)] = cover_bytes

    return {
        "platform": "local",
        "content_type": "video" if is_video else "track",
        "id": fp.name,
        "source_url": str(fp),
        "local_path": str(fp),
        "title": meta.get("title") or fp.stem,
        "artist": meta.get("artist") or "Fișier Local",
        "album_artist": meta.get("artist") or "",
        "album": meta.get("album") or "",
        "year": meta.get("year") or "",
        "release_date": meta.get("year") or "",
        "genre": meta.get("genre") or "",
        "track_number": "",
        "disc_number": "1",
        "bpm": "",
        "isrc": "",
        "explicit": False,
        "duration": dur,
        "thumbnail": cover_url,
        "cover_square": cover_url,
        "cover_wide": cover_url,
        "preview_url": f"/api/stream?path={fp}",
        "lyrics_plain": meta.get("lyrics_plain") or "",
        "lyrics_synced": meta.get("lyrics_synced") or "",
        "video_qualities": v_quals,
        "subtitles": [],
        "audio_only": not is_video,
        "music_enriched": bool(cover_bytes),
        "tracks": [],
    }


@app.post("/api/local/stage-upload")
async def api_local_stage_upload(files: list[UploadFile] = File(...)) -> dict[str, Any]:
    """Accepts Drag & Drop files from WebView / Browser, stages them locally, and inspects metadata."""
    STAGED_DIR.mkdir(parents=True, exist_ok=True)
    staged_items = []
    for uf in files:
        safe_name = sanitize_filename(Path(uf.filename or "local_media").stem) + Path(uf.filename or ".mp3").suffix.lower()
        dest = STAGED_DIR / safe_name
        with open(dest, "wb") as out_f:
            while True:
                chunk = await uf.read(1024 * 256)
                if not chunk:
                    break
                out_f.write(chunk)
        info = await asyncio.to_thread(_inspect_local_file_for_studio, dest)
        wf = await asyncio.to_thread(extract_waveform_peaks, dest, 180)
        info["peaks"] = wf["peaks"]
        staged_items.append(info)
    return {"items": staged_items}


@app.post("/api/local/pick-for-studio")
async def api_local_pick_for_studio() -> dict[str, Any]:
    def _pick() -> str:
        ps_cmd = (
            "Add-Type -AssemblyName System.Windows.Forms; "
            "$d = New-Object System.Windows.Forms.OpenFileDialog; "
            "$d.Title = 'Alege un fișier audio sau video local pentru conversie / editare tag-uri'; "
            "$d.Filter = 'Fișiere Media (*.mp3;*.wav;*.flac;*.m4a;*.opus;*.ogg;*.mp4;*.mkv;*.webm;*.mov;*.avi)|*.mp3;*.wav;*.flac;*.m4a;*.opus;*.ogg;*.mp4;*.mkv;*.webm;*.mov;*.avi|Toate fișierele (*.*)|*.*'; "
            "$top = New-Object System.Windows.Forms.Form; $top.TopMost = $true; "
            "if ($d.ShowDialog($top) -eq [System.Windows.Forms.DialogResult]::OK) { Write-Output $d.FileName }"
        )
        creationflags = getattr(subprocess, "CREATE_NO_WINDOW", 0)
        res = subprocess.run(
            ["powershell", "-NoProfile", "-STA", "-Command", ps_cmd],
            capture_output=True,
            text=True,
            timeout=120,
            creationflags=creationflags,
        )
        return (res.stdout or "").strip()

    chosen = await asyncio.to_thread(_pick)
    if not chosen or not Path(chosen).exists():
        return {"item": None}
    info = await asyncio.to_thread(_inspect_local_file_for_studio, Path(chosen))
    return {"item": info}


@app.get("/api/local/cover")
async def api_local_cover(path: str = Query(...)):
    fp = Path(path)
    key = str(fp)
    if key in _COVER_MEM_CACHE:
        return Response(content=_COVER_MEM_CACHE[key], media_type="image/jpeg")
    if not fp.exists() or not fp.is_file():
        raise HTTPException(status_code=404, detail="Copertă indisponibilă")
    _, cov = await asyncio.to_thread(extract_existing_metadata_and_cover, fp)
    if not cov:
        raise HTTPException(status_code=404, detail="Fără copertă încorporată")
    if len(_COVER_MEM_CACHE) > 200:
        _COVER_MEM_CACHE.clear()
    _COVER_MEM_CACHE[key] = cov
    return Response(content=cov, media_type="image/jpeg", headers={"Cache-Control": "public, max-age=3600"})


# ---------- DOWNLOADS & QUEUE CONTROL ----------
@app.post("/api/download")
async def api_download(req: DownloadRequest) -> dict[str, Any]:
    job = manager.create_job(req.model_dump())
    return {"job": job}


@app.post("/api/playlist/enrich-covers")
async def api_playlist_enrich_covers(req: PlaylistCoversRequest) -> dict[str, Any]:
    if req.platform == "spotify" and req.track_ids:
        covers = await fetch_spotify_track_covers_batch(req.track_ids[:40], concurrency=12)
        return {"covers": covers}
    return {"covers": {}}


@app.post("/api/download-batch")
async def api_download_batch(req: BatchDownloadRequest) -> dict[str, Any]:
    created = [manager.create_job(item.model_dump()) for item in req.items]
    if len(created) >= 3:
        achievements_engine.record_event("batch_download", {"count": len(created)})
    return {"jobs": created}


@app.post("/api/jobs/cancel-all")
async def api_cancel_all_jobs() -> dict[str, Any]:
    count = await manager.cancel_all_jobs()
    return {"cancelled": count}


@app.post("/api/jobs/retry-failed")
async def api_retry_failed_jobs() -> dict[str, Any]:
    jobs = await manager.retry_failed_jobs()
    return {"jobs": jobs}


@app.get("/api/jobs")
async def api_jobs() -> dict[str, Any]:
    jobs = sorted(
        [manager._safe_job_payload(j) for j in manager.jobs.values()],
        key=lambda x: x["created_at"],
        reverse=True,
    )
    return {"jobs": jobs}


@app.post("/api/jobs/{job_id}/cancel")
async def api_cancel_job(job_id: str) -> dict[str, Any]:
    job = await manager.cancel_job(job_id)
    if not job:
        raise HTTPException(status_code=404, detail="Job-ul nu a fost găsit.")
    return {"job": job}


@app.post("/api/jobs/{job_id}/retry")
async def api_retry_job(job_id: str) -> dict[str, Any]:
    job = await manager.retry_job(job_id)
    if not job:
        raise HTTPException(status_code=404, detail="Job-ul nu a putut fi reîncercat.")
    return {"job": job}


@app.delete("/api/jobs")
async def api_clear_jobs() -> dict[str, Any]:
    manager.jobs = {
        jid: j
        for jid, j in manager.jobs.items()
        if j["status"] not in ("completed", "error", "cancelled")
    }
    return {"ok": True}


@app.get("/api/history")
async def api_history(scan: bool = Query(False)) -> dict[str, Any]:
    items = load_history()
    if scan:
        out_dir = Path(load_settings()["output_dir"])
        if out_dir.exists():
            known = {str(Path(it["file_path"])).lower() for it in items if it.get("file_path")}
            disk_files = sorted(
                [
                    p for p in out_dir.rglob("*")
                    if p.is_file()
                    and p.suffix.lower() in MEDIA_EXTS
                    and not p.name.startswith(".tmp_")
                    and "stems_cache" not in {pt.lower() for pt in p.parts}
                    and "staged_inputs" not in {pt.lower() for pt in p.parts}
                ],
                key=lambda x: x.stat().st_mtime,
                reverse=True,
            )
            for fp in disk_files[:200]:
                norm_p = str(fp).lower()
                if norm_p in known:
                    continue
                meta, cov = await asyncio.to_thread(extract_existing_metadata_and_cover, fp)
                if cov and len(_COVER_MEM_CACHE) < 200:
                    _COVER_MEM_CACHE[str(fp)] = cov
                is_stem = "stems" in {pt.lower() for pt in fp.parts}
                ext_up = fp.suffix.lstrip(".").upper()
                entry = {
                    "id": f"scan_{int(fp.stat().st_mtime)}_{fp.stem[:12]}",
                    "title": meta.get("title") or fp.stem,
                    "artist": meta.get("artist") or (fp.parent.name if fp.parent != out_dir else ""),
                    "album": meta.get("album") or "",
                    "platform": "stems" if is_stem else "local",
                    "mode": "video" if fp.suffix.lower() in VIDEO_EXTS else "audio",
                    "format": ext_up,
                    "quality": "Lossless" if ext_up in ("FLAC", "WAV") else ("Video" if fp.suffix.lower() in VIDEO_EXTS else "Hi-Fi"),
                    "thumbnail": f"/api/local/cover?path={fp}" if cov else "",
                    "file_path": str(fp),
                    "file_name": fp.name,
                    "artwork_file_path": "",
                    "file_size_mb": round(fp.stat().st_size / (1024 * 1024), 2),
                    "timestamp": fp.stat().st_mtime,
                }
                append_history(entry)
                known.add(norm_p)
            items = load_history()

    for it in items:
        fp = it.get("file_path")
        it["exists"] = bool(fp and Path(fp).exists())
        if it["exists"] and Path(fp).suffix.lower() in VIDEO_EXTS:
            it["is_video"] = True
    return {"history": items}


@app.delete("/api/history")
async def api_clear_history() -> dict[str, Any]:
    if HISTORY_FILE.exists():
        HISTORY_FILE.unlink()
    return {"ok": True}


@app.get("/api/settings")
async def api_get_settings() -> dict[str, Any]:
    s = load_settings()
    s["has_cookies_file"] = bool(COOKIES_TXT_FILE.exists() and COOKIES_TXT_FILE.stat().st_size > 20)
    return s


@app.post("/api/auth/instagram-login")
async def api_instagram_login() -> dict[str, Any]:
    """
    Opens a native WebView2 window inside Aura Music where the user logs into Instagram.
    Once `sessionid` cookie is detected, writes Netscape `.runtime/cookies.txt` and closes the popup.
    """
    def _run_webview_login() -> bool:
        try:
            import webview
            if not webview.windows:
                return False
        except Exception:
            return False

        login_win = webview.create_window(
            "Conectare Instagram — Aura Music",
            url="https://www.instagram.com/accounts/login/",
            width=460,
            height=680,
            resizable=True,
            background_color="#080a0f",
        )
        closed_flag = {"done": False}
        login_win.events.closed += lambda: closed_flag.update({"done": True})

        deadline = time.time() + 180.0
        saved_ok = False
        while time.time() < deadline and not closed_flag["done"]:
            time.sleep(1.1)
            if closed_flag["done"]:
                break
            try:
                raw_cookies = login_win.get_cookies() or []
                has_session = False
                lines = ["# Netscape HTTP Cookie File", "# Generated by Aura Music", ""]
                exp_ts = int(time.time()) + 86400 * 365
                for sc in raw_cookies:
                    for name, morsel in sc.items():
                        val = morsel.value or ""
                        if name == "sessionid" and len(val) > 6:
                            has_session = True
                        dom = morsel["domain"] or ".instagram.com"
                        if "instagram.com" in dom and not dom.startswith("."):
                            dom = "." + dom
                        inc_sub = "TRUE" if dom.startswith(".") else "FALSE"
                        path_v = morsel["path"] or "/"
                        sec_v = "TRUE" if morsel["secure"] else "FALSE"
                        lines.append(f"{dom}\t{inc_sub}\t{path_v}\t{sec_v}\t{exp_ts}\t{name}\t{val}")

                if has_session:
                    COOKIES_TXT_FILE.parent.mkdir(parents=True, exist_ok=True)
                    existing_other: list[str] = []
                    if COOKIES_TXT_FILE.exists():
                        existing_other = [
                            ln for ln in COOKIES_TXT_FILE.read_text(encoding="utf-8", errors="ignore").splitlines()
                            if ln and not ln.startswith("#") and "instagram.com" not in ln
                        ]
                    COOKIES_TXT_FILE.write_text("\n".join(lines + existing_other) + "\n", encoding="utf-8")
                    saved_ok = True
                    try:
                        login_win.destroy()
                    except Exception:
                        pass
                    break
            except Exception:
                continue

        return saved_ok

    connected = await asyncio.to_thread(_run_webview_login)
    return {
        "connected": connected,
        "has_cookies_file": bool(COOKIES_TXT_FILE.exists() and COOKIES_TXT_FILE.stat().st_size > 20),
    }


@app.post("/api/auth/import-cookies")
async def api_import_cookies_file() -> dict[str, Any]:
    def _pick_txt() -> str:
        ps_cmd = (
            "Add-Type -AssemblyName System.Windows.Forms; "
            "$d = New-Object System.Windows.Forms.OpenFileDialog; "
            "$d.Title = 'Alege fișierul cookies.txt (format Netscape)'; "
            "$d.Filter = 'Cookies Netscape (*.txt)|*.txt|Toate fișierele (*.*)|*.*'; "
            "$top = New-Object System.Windows.Forms.Form; $top.TopMost = $true; "
            "if ($d.ShowDialog($top) -eq [System.Windows.Forms.DialogResult]::OK) { Write-Output $d.FileName }"
        )
        creationflags = getattr(subprocess, "CREATE_NO_WINDOW", 0)
        res = subprocess.run(
            ["powershell", "-NoProfile", "-STA", "-Command", ps_cmd],
            capture_output=True,
            text=True,
            timeout=120,
            creationflags=creationflags,
        )
        return (res.stdout or "").strip()

    chosen = await asyncio.to_thread(_pick_txt)
    if chosen and Path(chosen).exists():
        COOKIES_TXT_FILE.parent.mkdir(parents=True, exist_ok=True)
        await asyncio.to_thread(shutil.copy2, Path(chosen), COOKIES_TXT_FILE)
    return {
        "imported": bool(chosen),
        "has_cookies_file": bool(COOKIES_TXT_FILE.exists() and COOKIES_TXT_FILE.stat().st_size > 20),
    }


@app.delete("/api/auth/cookies")
async def api_clear_cookies_file() -> dict[str, Any]:
    if COOKIES_TXT_FILE.exists():
        COOKIES_TXT_FILE.unlink(missing_ok=True)
    save_settings({"cookies_browser": "none"})
    return {"ok": True, "has_cookies_file": False}


@app.post("/api/settings")
async def api_update_settings(req: SettingsUpdateRequest) -> dict[str, Any]:
    updates = {k: v for k, v in req.model_dump().items() if v is not None}
    saved = save_settings(updates)
    if "max_concurrent" in updates:
        await manager.notify_concurrency_changed()
    return saved


@app.post("/api/pick-folder")
async def api_pick_folder() -> dict[str, Any]:
    current = load_settings()["output_dir"]

    def _open_dialog() -> str:
        ps_cmd = (
            "Add-Type -AssemblyName System.Windows.Forms; "
            "$f = New-Object System.Windows.Forms.FolderBrowserDialog; "
            "$f.Description = 'Alege folderul unde se vor salva melodiile și videoclipurile'; "
            f"$f.SelectedPath = '{current.replace(chr(39), chr(39)*2)}'; "
            "$f.ShowNewFolderButton = $true; "
            "$top = New-Object System.Windows.Forms.Form; $top.TopMost = $true; "
            "if ($f.ShowDialog($top) -eq [System.Windows.Forms.DialogResult]::OK) { Write-Output $f.SelectedPath }"
        )
        creationflags = getattr(subprocess, "CREATE_NO_WINDOW", 0)
        res = subprocess.run(
            ["powershell", "-NoProfile", "-STA", "-Command", ps_cmd],
            capture_output=True,
            text=True,
            timeout=120,
            creationflags=creationflags,
        )
        return (res.stdout or "").strip()

    chosen = await asyncio.to_thread(_open_dialog)
    if chosen:
        updated = save_settings({"output_dir": chosen})
        return {"chosen": chosen, "settings": updated}
    return {"chosen": "", "settings": load_settings()}


@app.post("/api/reveal")
async def api_reveal(req: RevealRequest) -> dict[str, Any]:
    target = Path(req.path)
    if target.exists():
        if target.is_file():
            subprocess.Popen(["explorer.exe", f"/select,{str(target)}"])
        else:
            subprocess.Popen(["explorer.exe", str(target)])
        return {"ok": True}
    parent = target.parent
    if parent.exists():
        subprocess.Popen(["explorer.exe", str(parent)])
        return {"ok": True}
    raise HTTPException(status_code=404, detail="Fișierul sau folderul nu mai există.")


@app.get("/api/stream")
async def api_stream_local_file(path: str = Query(...)):
    target = Path(path).resolve()
    if not target.exists() or not target.is_file():
        raise HTTPException(status_code=404, detail="Fișierul nu a fost găsit.")
    return FileResponse(str(target))


@app.get("/api/proxy-image")
async def api_proxy_image(url: str = Query(...)):
    if url.startswith("/api/"):
        # Local cover route passthrough
        q = url.split("path=", 1)[-1] if "path=" in url else ""
        if q:
            from urllib.parse import unquote
            return await api_local_cover(unquote(q))
    if not url.startswith(("http://", "https://")):
        raise HTTPException(status_code=400, detail="URL invalid")
    # Automatically upgrade any legacy cached 60px/64px Spotify thumbnails to crisp 300px/640px
    fetch_url = url
    if "mosaic.scdn.co/60/" in fetch_url:
        fetch_url = fetch_url.replace("mosaic.scdn.co/60/", "mosaic.scdn.co/300/")
    elif "i.scdn.co/image/ab67616d00004851" in fetch_url:
        fetch_url = fetch_url.replace("ab67616d00004851", "ab67616d0000b273")
    cached = _PROXY_IMG_CACHE.get(fetch_url)
    if cached is not None:
        return Response(
            content=cached[0],
            media_type=cached[1],
            headers={"Cache-Control": "public, max-age=86400"},
        )
    try:
        client = _get_image_proxy_client()
        resp = await client.get(fetch_url)
        if resp.status_code != 200 and fetch_url != url:
            resp = await client.get(url)
        if resp.status_code != 200:
            raise HTTPException(status_code=404, detail="Imagine indisponibilă")
        ctype = resp.headers.get("content-type", "image/jpeg")
        data = resp.content
        if len(data) <= 450_000:
            if len(_PROXY_IMG_CACHE) >= _PROXY_IMG_CACHE_MAX:
                _PROXY_IMG_CACHE.pop(next(iter(_PROXY_IMG_CACHE)), None)
            _PROXY_IMG_CACHE[fetch_url] = (data, ctype)
        return Response(
            content=data,
            media_type=ctype,
            headers={"Cache-Control": "public, max-age=86400"},
        )
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=502, detail=str(exc))


class SaveArtworkRequest(BaseModel):
    url: str
    title: str = "Artwork"
    square: bool = False


@app.post("/api/save-artwork")
async def api_save_artwork(req: SaveArtworkRequest) -> dict[str, Any]:
    out_dir = Path(load_settings()["output_dir"])
    out_dir.mkdir(parents=True, exist_ok=True)
    async with httpx.AsyncClient(headers=HEADERS, follow_redirects=True) as client:
        resp = await client.get(req.url, timeout=10.0)
        if resp.status_code != 200:
            raise HTTPException(status_code=404, detail="Artwork indisponibil.")
        jpeg = await asyncio.to_thread(prepare_cover_jpeg, resp.content, req.square)
        fname = sanitize_filename(f"{req.title} (Artwork HD)") + ".jpg"
        dest = out_dir / fname
        dest.write_bytes(jpeg)
        achievements_engine.record_event("artwork_saved")
        return {"ok": True, "path": str(dest), "file_name": fname}


# ---------- STUDIO EFECTE & CUSTOM PRESETS ----------
class FxExportItem(BaseModel):
    path: str
    custom_name: str = ""
    format: str = "mp3"
    quality: str = "320"
    fx: dict[str, Any] = Field(default_factory=dict)
    add_to_library: bool = True


class FxExportRequest(BaseModel):
    items: list[FxExportItem]


class CustomPresetRequest(BaseModel):
    name: str
    fx: dict[str, Any]


@app.get("/api/fx/reverb-ir")
async def api_fx_reverb_ir():
    ir_file = await asyncio.to_thread(ensure_reverb_ir)
    return FileResponse(str(ir_file), media_type="audio/wav")


@app.get("/api/fx/vinyl-loop")
async def api_fx_vinyl_loop():
    vin_file = await asyncio.to_thread(ensure_vinyl_loop)
    return FileResponse(str(vin_file), media_type="audio/wav")


@app.get("/api/fx/presets")
async def api_fx_get_presets() -> dict[str, Any]:
    return {"presets": load_custom_fx_presets()}


@app.post("/api/fx/presets")
async def api_fx_save_preset(req: CustomPresetRequest) -> dict[str, Any]:
    presets = save_custom_fx_preset(req.name, req.fx)
    achievements_engine.record_event("fx_custom_preset")
    return {"presets": presets}


@app.delete("/api/fx/presets/{preset_id}")
async def api_fx_delete_preset(preset_id: str) -> dict[str, Any]:
    presets = delete_custom_fx_preset(preset_id)
    return {"presets": presets}


@app.get("/api/fx/inspect")
async def api_fx_inspect(path: str = Query(...)) -> dict[str, Any]:
    fp = Path(path).resolve()
    if not fp.exists() or not fp.is_file():
        raise HTTPException(status_code=404, detail="Fișierul nu a fost găsit.")
    wf = await asyncio.to_thread(extract_waveform_peaks, fp, 190)
    meta, cov = await asyncio.to_thread(extract_existing_metadata_and_cover, fp)
    if cov:
        _COVER_MEM_CACHE[str(fp)] = cov
    return {
        "path": str(fp),
        "file_name": fp.name,
        "title": meta.get("title") or fp.stem,
        "artist": meta.get("artist") or "",
        "album": meta.get("album") or "",
        "cover_url": f"/api/local/cover?path={fp}" if cov else "",
        "lyrics_synced": meta.get("lyrics_synced") or "",
        "lyrics_plain": meta.get("lyrics_plain") or "",
        "duration": wf["duration"],
        "peaks": wf["peaks"],
    }


@app.post("/api/fx/pick-files")
async def api_fx_pick_files() -> dict[str, Any]:
    def _pick() -> list[str]:
        ps_cmd = (
            "Add-Type -AssemblyName System.Windows.Forms; "
            "$d = New-Object System.Windows.Forms.OpenFileDialog; "
            "$d.Title = 'Alege melodii sau fișiere audio/video'; "
            "$d.Filter = 'Fișiere Media (*.mp3;*.wav;*.flac;*.m4a;*.opus;*.ogg;*.mp4;*.mkv;*.webm)|*.mp3;*.wav;*.flac;*.m4a;*.opus;*.ogg;*.mp4;*.mkv;*.webm|Toate fișierele (*.*)|*.*'; "
            "$d.Multiselect = $true; "
            "$top = New-Object System.Windows.Forms.Form; $top.TopMost = $true; "
            "if ($d.ShowDialog($top) -eq [System.Windows.Forms.DialogResult]::OK) { $d.FileNames | ForEach-Object { Write-Output $_ } }"
        )
        creationflags = getattr(subprocess, "CREATE_NO_WINDOW", 0)
        res = subprocess.run(
            ["powershell", "-NoProfile", "-STA", "-Command", ps_cmd],
            capture_output=True,
            text=True,
            timeout=120,
            creationflags=creationflags,
        )
        return [ln.strip() for ln in (res.stdout or "").splitlines() if ln.strip()]

    paths = await asyncio.to_thread(_pick)
    tracks = []
    for p in paths:
        fp = Path(p)
        if fp.exists() and fp.is_file():
            wf = await asyncio.to_thread(extract_waveform_peaks, fp, 190)
            meta, cov = await asyncio.to_thread(extract_existing_metadata_and_cover, fp)
            if cov:
                _COVER_MEM_CACHE[str(fp)] = cov
            tracks.append(
                {
                    "path": str(fp),
                    "file_name": fp.name,
                    "title": meta.get("title") or fp.stem,
                    "artist": meta.get("artist") or "",
                    "cover_url": f"/api/local/cover?path={fp}" if cov else "",
                    "duration": wf["duration"],
                    "peaks": wf["peaks"],
                }
            )
    return {"tracks": tracks}


@app.post("/api/fx/export")
async def api_fx_export(req: FxExportRequest) -> dict[str, Any]:
    out_dir = Path(load_settings()["output_dir"])
    exported = []
    for item in req.items:
        src = Path(item.path)
        if not src.exists():
            raise HTTPException(status_code=404, detail=f"Fișier inexistent: {item.path}")
        result = await asyncio.to_thread(
            render_local_fx_export,
            src,
            out_dir,
            item.format,
            item.quality,
            item.fx,
            item.custom_name,
        )
        if item.add_to_library:
            append_history(
                {
                    "id": f"fx_{int(time.time()*1000)}",
                    "title": result["title"],
                    "artist": result["artist"],
                    "album": "Studio Efecte",
                    "platform": "fx",
                    "mode": "audio",
                    "format": result["format"],
                    "quality": result["quality"],
                    "thumbnail": f"/api/local/cover?path={result['file_path']}",
                    "file_path": result["file_path"],
                    "file_name": result["file_name"],
                    "artwork_file_path": "",
                    "file_size_mb": result["file_size_mb"],
                    "timestamp": time.time(),
                }
            )
        exported.append(result)
    if exported:
        total_mb = sum(float(x.get("file_size_mb") or 0.0) for x in exported)
        first_fx = req.items[0].fx if req.items else {}
        preset_str = str(first_fx.get("preset") or "")
        spd = float(first_fx.get("speed") or 1.0)
        is_slowed = spd <= 0.92 and float(first_fx.get("reverb") or 0.0) >= 15
        is_nightcore = spd >= 1.12
        is_8d = bool(first_fx.get("spatial_8d")) or float(first_fx.get("pan_8d") or 0.0) > 0
        is_underwater = float(first_fx.get("muffled") or 0.0) >= 20
        is_lofi = float(first_fx.get("vinyl_crackle") or 0.0) >= 10
        is_bass = float(first_fx.get("bass_boost") or 0.0) >= 15
        is_pitch = bool(first_fx.get("pitch_enabled")) and abs(float(first_fx.get("pitch_semitones") or 0.0)) >= 0.5
        achievements_engine.record_event(
            "fx_export",
            {
                "count": len(exported),
                "file_size_mb": total_mb,
                "preset": preset_str,
                "is_slowed": is_slowed,
                "is_nightcore": is_nightcore,
                "is_8d": is_8d,
                "is_underwater": is_underwater,
                "is_lofi": is_lofi,
                "is_bass": is_bass,
                "is_pitch": is_pitch,
            },
        )
    return {"exported": exported}


# ---------- AI STEM SPLITTER ENDPOINTS ----------
class StemSeparateRequest(BaseModel):
    path: str
    mode: str = "2stems"  # "2stems" (Voce + Instrumental) or "4stems" (Voce + Tobe + Bass + Other)
    output_format: str = "wav"


class StemExportMixRequest(BaseModel):
    stems: list[dict[str, Any]]
    base_title: str = "Aura Stem Mix"
    format: str = "mp3"
    quality: str = "320"
    fx: Optional[dict[str, Any]] = None
    source_path: str = ""
    add_to_library: bool = True


@app.post("/api/stems/separate")
async def api_stems_separate(req: StemSeparateRequest) -> dict[str, Any]:
    fp = Path(req.path)
    if not fp.exists() or not fp.is_file():
        raise HTTPException(status_code=404, detail="Fișierul sursă pentru separare AI nu există.")
    job = stem_manager.start_job(fp, mode=req.mode, output_format=req.output_format)
    return {"job": job}


@app.get("/api/stems/jobs")
async def api_stems_jobs() -> dict[str, Any]:
    jobs = sorted(stem_manager.jobs.values(), key=lambda x: x["created_at"], reverse=True)
    return {"jobs": jobs, "device": get_active_compute_device()}


@app.post("/api/stems/jobs/{job_id}/cancel")
async def api_stems_cancel(job_id: str) -> dict[str, Any]:
    job = stem_manager.cancel_job(job_id)
    if not job:
        raise HTTPException(status_code=404, detail="Job inexistent.")
    return {"job": job}


@app.post("/api/stems/export-mix")
async def api_stems_export_mix(req: StemExportMixRequest) -> dict[str, Any]:
    out_dir = Path(load_settings()["output_dir"])
    res = await asyncio.to_thread(
        export_custom_stem_mix_sync,
        req.stems,
        out_dir,
        req.base_title,
        req.format,
        req.quality,
        req.fx,
        req.source_path,
    )
    if req.add_to_library:
        append_history(
            {
                "id": f"stemmix_{int(time.time()*1000)}",
                "title": req.base_title,
                "artist": "AI Stem Studio",
                "album": "Stems",
                "platform": "stems",
                "mode": "audio",
                "format": req.format.upper(),
                "quality": req.quality,
                "thumbnail": f"/api/local/cover?path={res['file_path']}",
                "file_path": res["file_path"],
                "file_name": res["file_name"],
                "artwork_file_path": "",
                "file_size_mb": res["file_size_mb"],
                "timestamp": time.time(),
            }
        )
    achievements_engine.record_event("stem_mix_export", {"file_size_mb": float(res.get("file_size_mb") or 0.0)})
    return {"exported": res}


class SaveSingleStemRequest(BaseModel):
    stem_path: str
    add_to_library: bool = True


@app.post("/api/stems/save-single")
async def api_stems_save_single(req: SaveSingleStemRequest) -> dict[str, Any]:
    src = Path(req.stem_path)
    if not src.exists() or not src.is_file():
        raise HTTPException(status_code=404, detail="Fișierul canalului nu mai există.")
    out_dir = Path(load_settings()["output_dir"])
    out_dir.mkdir(parents=True, exist_ok=True)
    dest = out_dir / src.name
    c = 2
    while dest.exists():
        dest = out_dir / f"{src.stem} ({c}){src.suffix}"
        c += 1
    await asyncio.to_thread(shutil.copy2, src, dest)
    sz_mb = round(dest.stat().st_size / (1024 * 1024), 2)
    if req.add_to_library:
        meta, _ = await asyncio.to_thread(extract_existing_metadata_and_cover, dest)
        append_history(
            {
                "id": f"stem_{int(time.time()*1000)}",
                "title": meta.get("title") or dest.stem,
                "artist": meta.get("artist") or "AI Stems",
                "album": "AI Stems",
                "platform": "stems",
                "mode": "audio",
                "format": dest.suffix.lstrip(".").upper(),
                "quality": "Lossless" if dest.suffix.lower() in (".wav", ".flac") else "320",
                "thumbnail": f"/api/local/cover?path={dest}",
                "file_path": str(dest),
                "file_name": dest.name,
                "artwork_file_path": "",
                "file_size_mb": sz_mb,
                "timestamp": time.time(),
            }
        )
    achievements_engine.record_event("stem_single_save", {"file_size_mb": sz_mb})
    return {"file_path": str(dest), "file_name": dest.name}


# ---------- IN-APP MUSIC PLAYER LIBRARY, CLEANUP & FOLDER IMPORT ----------
def _load_json_list(file_p: Path) -> list[str]:
    if file_p.exists():
        try:
            arr = json.loads(file_p.read_text(encoding="utf-8"))
            if isinstance(arr, list):
                return [str(x) for x in arr]
        except Exception:
            pass
    return []


def _save_json_list(file_p: Path, paths: list[str]) -> None:
    file_p.parent.mkdir(parents=True, exist_ok=True)
    unique = list(dict.fromkeys(paths))
    file_p.write_text(json.dumps(unique, indent=2, ensure_ascii=False), encoding="utf-8")


def _load_extra_player_paths() -> list[str]:
    return _load_json_list(PLAYER_TRACKS_FILE)


def _save_extra_player_paths(paths: list[str]) -> None:
    _save_json_list(PLAYER_TRACKS_FILE, paths)


def _load_excluded_player_paths() -> set[str]:
    return {str(Path(x)).lower() for x in _load_json_list(PLAYER_EXCLUDED_FILE)}


def _add_excluded_player_path(path_str: str) -> None:
    cur = _load_json_list(PLAYER_EXCLUDED_FILE)
    cur.append(str(Path(path_str)))
    _save_json_list(PLAYER_EXCLUDED_FILE, cur)


class RemoveTrackRequest(BaseModel):
    path: str
    delete_file: bool = False


@app.post("/api/library/remove")
async def api_library_remove(req: RemoveTrackRequest) -> dict[str, Any]:
    fp = Path(req.path)
    norm_target = str(fp).lower()
    remove_history_by_path(str(fp))

    extra = [p for p in _load_extra_player_paths() if str(Path(p)).lower() != norm_target]
    _save_extra_player_paths(extra)
    _add_excluded_player_path(str(fp))
    _COVER_MEM_CACHE.pop(str(fp), None)

    if req.delete_file and fp.exists() and fp.is_file():
        try:
            fp.unlink(missing_ok=True)
            lrc = fp.with_suffix(".lrc")
            if lrc.exists():
                lrc.unlink(missing_ok=True)
        except Exception as exc:
            raise HTTPException(status_code=400, detail=f"Fișierul este în uz sau nu poate fi șters: {exc}")

    tracks = await asyncio.to_thread(_build_player_library_sync)
    return {"ok": True, "tracks": tracks, "history": load_history()}


@app.post("/api/player/clear")
async def api_player_clear() -> dict[str, Any]:
    current_tracks = await asyncio.to_thread(_build_player_library_sync)
    excl = _load_json_list(PLAYER_EXCLUDED_FILE)
    for t in current_tracks:
        excl.append(t["path"])
    _save_json_list(PLAYER_EXCLUDED_FILE, excl)
    _save_extra_player_paths([])
    return {"ok": True, "tracks": []}


def _build_player_library_sync() -> list[dict[str, Any]]:
    settings = load_settings()
    out_dir = Path(settings["output_dir"])
    history_items = load_history()
    history_map = {it.get("file_path"): it for it in history_items if it.get("file_path")}
    excluded = _load_excluded_player_paths()

    candidate_paths: list[Path] = []
    seen: set[str] = set()

    def _try_add(p: Path, ignore_excluded: bool = False) -> None:
        norm_k = str(p).lower()
        if norm_k in seen:
            return
        if not ignore_excluded and norm_k in excluded:
            return
        if not p.exists() or not p.is_file() or p.name.startswith(".tmp_"):
            return
        # Never auto-import Stems subfolders or runtime cache
        parts_low = {pt.lower() for pt in p.parts}
        if "stems" in parts_low or "stems_cache" in parts_low or "staged_inputs" in parts_low:
            return
        if p.suffix.lower() not in MEDIA_EXTS:
            return
        seen.add(norm_k)
        candidate_paths.append(p)

    # 1. Valid history items
    for fp_str in history_map:
        _try_add(Path(fp_str))

    # 2. Direct downloads inside output_dir (skip Stems)
    if out_dir.exists():
        all_local = sorted(
            [p for p in out_dir.rglob("*") if p.is_file() and p.suffix.lower() in MEDIA_EXTS],
            key=lambda x: x.stat().st_mtime,
            reverse=True,
        )
        for p in all_local[:250]:
            _try_add(p)

    # 3. User-imported external music files/folders
    for ext_str in _load_extra_player_paths():
        _try_add(Path(ext_str), ignore_excluded=True)

    tracks: list[dict[str, Any]] = []
    for p in candidate_paths[:400]:
        h_entry = history_map.get(str(p)) or {}
        meta, cov = extract_existing_metadata_and_cover(p)
        if cov and str(p) not in _COVER_MEM_CACHE and len(_COVER_MEM_CACHE) < 250:
            _COVER_MEM_CACHE[str(p)] = cov

        title = meta.get("title") or h_entry.get("title") or p.stem
        artist = meta.get("artist") or h_entry.get("artist") or ""
        album = meta.get("album") or h_entry.get("album") or (p.parent.name if p.parent != out_dir else "")
        dur = int(h_entry.get("duration") or 0) or int(round(probe_duration(p)))
        cover_url = (
            f"/api/local/cover?path={p}"
            if cov
            else (h_entry.get("thumbnail") or "")
        )
        tracks.append(
            {
                "path": str(p),
                "file_name": p.name,
                "title": title,
                "artist": artist,
                "album": album,
                "duration": dur,
                "format": p.suffix.lstrip(".").upper(),
                "is_video": p.suffix.lower() in VIDEO_EXTS,
                "cover_url": cover_url,
                "has_lyrics": bool(meta.get("lyrics_synced") or meta.get("lyrics_plain")),
                "lyrics_synced": meta.get("lyrics_synced") or "",
                "lyrics_plain": meta.get("lyrics_plain") or "",
                "file_size_mb": round(p.stat().st_size / (1024 * 1024), 2),
                "mtime": p.stat().st_mtime,
            }
        )
    return tracks


@app.get("/api/player/library")
async def api_player_library() -> dict[str, Any]:
    tracks = await asyncio.to_thread(_build_player_library_sync)
    return {"tracks": tracks}


@app.post("/api/player/add-files")
async def api_player_add_files() -> dict[str, Any]:
    res = await api_fx_pick_files()
    picked = [t["path"] for t in (res.get("tracks") or [])]
    if picked:
        cur = _load_extra_player_paths()
        _save_extra_player_paths(picked + cur)
        achievements_engine.record_event("local_import", {"count": len(picked)})
    tracks = await asyncio.to_thread(_build_player_library_sync)
    return {"added": len(picked), "tracks": tracks}


@app.post("/api/player/add-folder")
async def api_player_add_folder() -> dict[str, Any]:
    def _pick_dir() -> str:
        ps_cmd = (
            "Add-Type -AssemblyName System.Windows.Forms; "
            "$f = New-Object System.Windows.Forms.FolderBrowserDialog; "
            "$f.Description = 'Alege un folder cu muzică din PC pentru Aura Music Player'; "
            "$top = New-Object System.Windows.Forms.Form; $top.TopMost = $true; "
            "if ($f.ShowDialog($top) -eq [System.Windows.Forms.DialogResult]::OK) { Write-Output $f.SelectedPath }"
        )
        creationflags = getattr(subprocess, "CREATE_NO_WINDOW", 0)
        res = subprocess.run(
            ["powershell", "-NoProfile", "-STA", "-Command", ps_cmd],
            capture_output=True,
            text=True,
            timeout=120,
            creationflags=creationflags,
        )
        return (res.stdout or "").strip()

    chosen = await asyncio.to_thread(_pick_dir)
    added = 0
    if chosen and Path(chosen).exists():
        found = [
            str(p)
            for p in Path(chosen).rglob("*")
            if p.is_file() and p.suffix.lower() in MEDIA_EXTS
        ]
        if found:
            added = len(found)
            cur = _load_extra_player_paths()
            _save_extra_player_paths(found + cur)
            achievements_engine.record_event("local_import", {"count": added})
    tracks = await asyncio.to_thread(_build_player_library_sync)
    return {"added": added, "folder": chosen, "tracks": tracks}


# ==================== ACHIEVEMENTS, XP, DAILY QUESTS & REWARDS ====================
class AchievementEventRequest(BaseModel):
    event: str
    payload: dict[str, Any] = Field(default_factory=dict)


@app.get("/api/achievements")
async def api_get_achievements() -> dict[str, Any]:
    return achievements_engine.get_snapshot()


@app.post("/api/achievements/event")
async def api_record_achievement_event(req: AchievementEventRequest) -> dict[str, Any]:
    ev = (req.event or "").strip()
    if not ev:
        raise HTTPException(status_code=400, detail="Eveniment lipsă.")
    return achievements_engine.record_event(ev, req.payload, broadcast=False)


@app.post("/api/achievements/preferences")
async def api_update_achievement_prefs(prefs: dict[str, Any] = Body(...)) -> dict[str, Any]:
    return achievements_engine.update_preferences(prefs)


@app.post("/api/achievements/sync-history")
async def api_sync_achievements_history() -> dict[str, Any]:
    all_convs = aura_db.list_conversions(limit=500, include_deleted_from_disk=True)
    return achievements_engine.sync_from_history(all_convs or load_history(), len(load_custom_fx_presets()), force=True)


@app.get("/api/achievements/export")
async def api_export_achievements() -> dict[str, Any]:
    return {"backup": achievements_engine.export_raw()}


@app.post("/api/achievements/import")
async def api_import_achievements(body: dict[str, Any] = Body(...)) -> dict[str, Any]:
    raw = body.get("backup") if isinstance(body, dict) and "backup" in body else body
    try:
        return {"ok": True, "snapshot": achievements_engine.import_raw(raw)}
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@app.post("/api/achievements/reset")
async def api_reset_achievements() -> dict[str, Any]:
    return {"ok": True, "snapshot": achievements_engine.reset_all()}


# ==================== SQLITE DATABASE & FIREBASE CLOUD SYNC ====================
class FirebaseConfigRequest(BaseModel):
    apiKey: str = ""
    authDomain: str = ""
    projectId: str = ""
    storageBucket: str = ""
    messagingSenderId: str = ""
    appId: str = ""
    measurementId: str = ""
    databaseURL: str = ""
    clear: bool = False


class AuthSessionRequest(BaseModel):
    uid: str = DEFAULT_GUEST_UID
    email: str = ""
    display_name: str = ""
    photo_url: str = ""
    provider: str = "guest"
    is_guest: bool = True
    merge_guest: bool = True


def _fit_json_list(items: list[dict[str, Any]], max_chars: int) -> str:
    """Serialize a list to compact JSON safely staying under Firestore string-size caps."""
    cur = list(items)
    raw = json.dumps(cur, ensure_ascii=False, separators=(",", ":"))
    while len(raw) > max_chars and len(cur) > 1:
        cur = cur[: max(1, int(len(cur) * 0.75))]
        raw = json.dumps(cur, ensure_ascii=False, separators=(",", ":"))
    if len(raw) > max_chars:
        return "[]"
    return raw


def _build_cloud_bundle_for_uid(uid: str) -> dict[str, Any]:
    # Ensure current week & current month snapshots are freshly archived before exporting
    try:
        spotify_stats_engine.get_weekly_report()
        spotify_stats_engine.get_monthly_wrapped()
    except Exception:
        pass

    profile = aura_db.get_user_profile(uid)
    vault = aura_db.get_vault_stats(uid)
    ach_snap = achievements_engine.get_snapshot()
    ach_raw = achievements_engine.get_raw_state()
    ach_summary = ach_snap.get("summary") or {}
    ach_prefs = ach_snap.get("preferences") or {}

    provider = str(profile.get("provider") or "guest").lower()
    if provider not in ("guest", "email", "google"):
        provider = "email"

    profile_doc = {
        "uid": uid[:128],
        "displayName": str(profile.get("display_name") or "Aura User")[:80],
        "photoURL": str(profile.get("photo_url") or "")[:512],
        "provider": provider,
        "level": max(1, min(500, int(ach_summary.get("level") or 1))),
        "totalXp": max(0, min(10_000_000, int(ach_summary.get("total_xp") or 0))),
        "unlockedCount": max(0, min(500, int(ach_summary.get("unlocked_count") or 0))),
        "equippedTheme": str(ach_prefs.get("equipped_theme") or "reactive")[:40],
        "equippedBadge": str(ach_prefs.get("equipped_badge") or "listener")[:40],
        "totalConversions": max(0, min(1_000_000, int(vault.get("conversions_total") or 0))),
        "totalMbConverted": round(max(0.0, min(10_000_000.0, float(vault.get("conversions_mb") or 0.0))), 2),
        "spotifyMinutesTotal": max(0, min(10_000_000, int(vault.get("spotify_minutes_total") or 0))),
    }

    ach_json = json.dumps(ach_raw, ensure_ascii=False, separators=(",", ":"))
    if len(ach_json) > 240_000:
        trimmed_raw = dict(ach_raw)
        trimmed_raw["recent_unlocks"] = (ach_raw.get("recent_unlocks") or [])[:20]
        ach_json = json.dumps(trimmed_raw, ensure_ascii=False, separators=(",", ":"))[:245_000]
    achievements_doc = {
        "uid": uid[:128],
        "version": 2,
        "payloadJson": ach_json,
    }

    convs = aura_db.list_conversions(uid=uid, limit=400, include_deleted_from_disk=True)
    compact_convs = [
        {
            "id": c.get("id", ""),
            "title": str(c.get("title") or "")[:160],
            "artist": str(c.get("artist") or "")[:120],
            "album": str(c.get("album") or "")[:120],
            "platform": str(c.get("platform") or "")[:40],
            "mode": str(c.get("mode") or "audio")[:16],
            "format": str(c.get("format") or "")[:16],
            "quality": str(c.get("quality") or "")[:32],
            "duration": int(c.get("duration") or 0),
            "thumbnail": str(c.get("thumbnail") or "")[:300],
            "file_name": str(c.get("file_name") or "")[:180],
            "file_size_mb": round(float(c.get("file_size_mb") or 0.0), 2),
            "trimmed": bool(c.get("trimmed")),
            "loudnorm": bool(c.get("loudnorm")),
            "has_fx": bool(c.get("has_fx")),
            "timestamp": float(c.get("timestamp") or 0.0),
        }
        for c in convs
    ]
    presets = aura_db.load_fx_presets(uid=uid)
    conversions_doc = {
        "uid": uid[:128],
        "totalCount": max(0, min(1_000_000, int(vault.get("conversions_total") or len(compact_convs)))),
        "totalMb": round(max(0.0, min(10_000_000.0, float(vault.get("conversions_mb") or 0.0))), 2),
        "itemsJson": _fit_json_list(compact_convs, 430_000),
        "presetsJson": _fit_json_list(presets, 95_000),
    }

    weekly_docs: dict[str, dict[str, Any]] = {}
    for w in aura_db.list_weekly_snapshots(uid=uid, limit=16):
        wk = str(w.get("week_key") or "").strip()
        if not wk:
            continue
        rep_clean = dict(w.get("report") or {})
        rep_clean.pop("available_weeks", None)
        rep_json = json.dumps(rep_clean, ensure_ascii=False, separators=(",", ":"))
        if len(rep_json) > 195_000:
            rep_clean["top_artists"] = (rep_clean.get("top_artists") or [])[:5]
            rep_clean["top_tracks"] = (rep_clean.get("top_tracks") or [])[:5]
            rep_json = json.dumps(rep_clean, ensure_ascii=False, separators=(",", ":"))[:195_000]
        weekly_docs[wk] = {
            "uid": uid[:128],
            "weekKey": wk[:10],
            "rangeLabel": str(w.get("range_label") or "")[:64],
            "minutes": max(0, min(20_000, int(w.get("minutes") or 0))),
            "plays": max(0, min(50_000, int(w.get("plays") or 0))),
            "reportJson": rep_json,
        }

    # Group raw Spotify plays by YYYY-MM so Monthly Wrapped docs sync both summary AND raw plays
    plays_by_month: dict[str, list[dict[str, Any]]] = {}
    for ev in aura_db.load_spotify_plays(uid=uid, limit=15000):
        ts = float(ev.get("ts") or 0)
        if ts <= 0:
            continue
        t_st = time.localtime(ts)
        mk = f"{t_st.tm_year:04d}-{t_st.tm_mon:02d}"
        plays_by_month.setdefault(mk, []).append(ev)

    wrapped_docs: dict[str, dict[str, Any]] = {}
    for m in aura_db.list_monthly_wrapped_snapshots(uid=uid, limit=12):
        mk = str(m.get("month_key") or "").strip()
        if not mk:
            continue
        wr_clean = dict(m.get("wrapped") or {})
        wr_clean.pop("available_months", None)
        wr_json = json.dumps(wr_clean, ensure_ascii=False, separators=(",", ":"))
        if len(wr_json) > 240_000:
            wr_clean["top_artists"] = (wr_clean.get("top_artists") or [])[:5]
            wr_clean["top_tracks"] = (wr_clean.get("top_tracks") or [])[:5]
            wr_json = json.dumps(wr_clean, ensure_ascii=False, separators=(",", ":"))[:240_000]
        month_events = plays_by_month.get(mk, [])[-1200:]
        wrapped_docs[mk] = {
            "uid": uid[:128],
            "monthKey": mk[:10],
            "monthLabel": str(m.get("month_label") or "")[:64],
            "minutes": max(0, min(60_000, int(m.get("minutes") or 0))),
            "plays": max(0, min(100_000, int(m.get("plays") or 0))),
            "wrappedJson": wr_json,
            "eventsJson": _fit_json_list(month_events, 430_000),
        }

    return {
        "uid": uid,
        "dirty_rev": aura_db.dirty_rev,
        "profile": profile_doc,
        "achievements": achievements_doc,
        "conversions": conversions_doc,
        "weekly": weekly_docs,
        "wrapped": wrapped_docs,
    }


@app.get("/api/db/status")
async def api_db_status() -> dict[str, Any]:
    aura_db.migrate_legacy_json_if_needed()
    return {
        "ok": True,
        "active_uid": aura_db.active_uid,
        "dirty_rev": aura_db.dirty_rev,
        "profile": aura_db.get_user_profile(),
        "vault": aura_db.get_vault_stats(),
        "firebase_config": aura_db.get_meta("firebase_config", None),
    }


@app.post("/api/db/firebase-config")
async def api_db_save_firebase_config(req: FirebaseConfigRequest) -> dict[str, Any]:
    if req.clear:
        aura_db.set_meta("firebase_config", None)
        return {"ok": True, "firebase_config": None}
    cfg = {
        "apiKey": req.apiKey.strip(),
        "authDomain": req.authDomain.strip(),
        "projectId": req.projectId.strip(),
        "storageBucket": req.storageBucket.strip(),
        "messagingSenderId": req.messagingSenderId.strip(),
        "appId": req.appId.strip(),
    }
    if req.measurementId.strip():
        cfg["measurementId"] = req.measurementId.strip()
    if req.databaseURL.strip():
        cfg["databaseURL"] = req.databaseURL.strip()
    if not cfg["apiKey"] or not cfg["projectId"] or not cfg["appId"]:
        raise HTTPException(
            status_code=400,
            detail="Configurația Firebase trebuie să conțină cel puțin apiKey, projectId și appId.",
        )
    if not cfg["authDomain"]:
        cfg["authDomain"] = f"{cfg['projectId']}.firebaseapp.com"
    aura_db.set_meta("firebase_config", cfg)
    return {"ok": True, "firebase_config": cfg}


@app.post("/api/db/auth/session")
async def api_db_auth_session(req: AuthSessionRequest) -> dict[str, Any]:
    clean_uid = (req.uid or DEFAULT_GUEST_UID).strip() or DEFAULT_GUEST_UID
    is_guest = bool(req.is_guest) or (clean_uid == DEFAULT_GUEST_UID)
    guest_ach_to_merge: Optional[dict[str, Any]] = None

    if not is_guest and req.merge_guest:
        aura_db.merge_guest_into_uid(clean_uid)
        guest_ach_to_merge = aura_db.load_achievements_state(DEFAULT_GUEST_UID)

    profile = aura_db.set_active_user(
        uid=clean_uid,
        email=req.email.strip(),
        display_name=req.display_name.strip(),
        photo_url=req.photo_url.strip(),
        provider="guest" if is_guest else (req.provider.strip() or "email"),
        is_guest=is_guest,
    )

    ach_snap = achievements_engine.reload_for_active_uid(broadcast=False)
    if guest_ach_to_merge:
        ach_snap = achievements_engine.merge_remote_state(guest_ach_to_merge, broadcast=False)
    spotify_stats_engine.reload_for_active_uid()

    _broadcast_achievements_update(
        {
            "type": "achievements_update",
            "newly_unlocked": [],
            "newly_completed_quests": [],
            "level_up": None,
            "snapshot": ach_snap,
        }
    )

    return {
        "ok": True,
        "profile": profile,
        "vault": aura_db.get_vault_stats(clean_uid),
        "dirty_rev": aura_db.dirty_rev,
        "achievements_snapshot": ach_snap,
    }


@app.get("/api/db/cloud-bundle")
async def api_db_cloud_bundle() -> dict[str, Any]:
    return _build_cloud_bundle_for_uid(aura_db.active_uid)


@app.post("/api/db/cloud-merge")
async def api_db_cloud_merge(body: dict[str, Any] = Body(...)) -> dict[str, Any]:
    uid = aura_db.active_uid
    merged_stats = {"conversions": 0, "presets": 0, "spotify_plays": 0, "weekly": 0, "wrapped": 0, "achievements": False}

    # 1) Achievements merge
    ach_doc = body.get("achievements")
    if isinstance(ach_doc, dict) and ach_doc.get("payloadJson"):
        try:
            rem_ach = json.loads(ach_doc["payloadJson"])
            if isinstance(rem_ach, dict):
                achievements_engine.merge_remote_state(rem_ach, broadcast=False)
                merged_stats["achievements"] = True
        except Exception:
            pass

    # 2) Permanent conversions & custom FX presets merge
    conv_doc = body.get("conversions")
    if isinstance(conv_doc, dict):
        if conv_doc.get("itemsJson"):
            try:
                rem_items = json.loads(conv_doc["itemsJson"])
                if isinstance(rem_items, list):
                    for it in rem_items:
                        if not isinstance(it, dict):
                            continue
                        fp = str(it.get("file_path") or "")
                        exists_local = bool(fp and Path(fp).exists())
                        aura_db.record_conversion(it, uid=uid, deleted_from_disk=not exists_local)
                        merged_stats["conversions"] += 1
            except Exception:
                pass
        if conv_doc.get("presetsJson"):
            try:
                rem_presets = json.loads(conv_doc["presetsJson"])
                if isinstance(rem_presets, list) and rem_presets:
                    local_presets = aura_db.load_fx_presets(uid=uid)
                    by_id = {p["id"]: p for p in local_presets if isinstance(p, dict) and p.get("id")}
                    for p in rem_presets:
                        if isinstance(p, dict) and p.get("id"):
                            by_id.setdefault(p["id"], p)
                    aura_db.save_fx_presets(list(by_id.values()), uid=uid)
                    merged_stats["presets"] = len(rem_presets)
            except Exception:
                pass

    # 3) Raw Spotify plays merge FIRST (so local plays stay authoritative & deduplicated)
    wrapped_docs = body.get("wrapped")
    if isinstance(wrapped_docs, dict):
        for mk, doc_data in wrapped_docs.items():
            if not isinstance(doc_data, dict) or not doc_data.get("eventsJson"):
                continue
            try:
                rem_evs = json.loads(doc_data["eventsJson"])
                if isinstance(rem_evs, list) and rem_evs:
                    merged_stats["spotify_plays"] += spotify_stats_engine.merge_remote_events(rem_evs)
            except Exception:
                pass

    covered_weeks, covered_months = spotify_stats_engine.get_covered_periods()
    if merged_stats["spotify_plays"] > 0 or covered_weeks or covered_months:
        spotify_stats_engine.refresh_snapshots_from_events()

    from .spotify_stats_engine import _sanitize_archived_top_artists

    # 4) Weekly archived snapshots merge (only adopt remote archive when no local raw plays cover that week)
    weekly_docs = body.get("weekly")
    if isinstance(weekly_docs, dict):
        for wk, doc_data in weekly_docs.items():
            if wk in covered_weeks:
                continue
            if not isinstance(doc_data, dict) or not doc_data.get("reportJson"):
                continue
            try:
                rep = json.loads(doc_data["reportJson"])
                if isinstance(rep, dict):
                    _sanitize_archived_top_artists(rep)
                    existing = aura_db.get_weekly_snapshot(wk, uid=uid)
                    ex_plays = int(((existing or {}).get("summary") or {}).get("plays") or 0)
                    rem_plays = int((rep.get("summary") or {}).get("plays") or doc_data.get("plays") or 0)
                    if not existing or rem_plays >= ex_plays:
                        aura_db.save_weekly_snapshot(wk, rep, uid=uid)
                        merged_stats["weekly"] += 1
            except Exception:
                pass

    # 5) Monthly wrapped archived snapshots merge (only adopt remote archive when no local raw plays cover that month)
    if isinstance(wrapped_docs, dict):
        for mk, doc_data in wrapped_docs.items():
            if mk in covered_months:
                continue
            if not isinstance(doc_data, dict) or not doc_data.get("wrappedJson"):
                continue
            try:
                wr = json.loads(doc_data["wrappedJson"])
                if isinstance(wr, dict):
                    _sanitize_archived_top_artists(wr)
                    existing = aura_db.get_monthly_wrapped_snapshot(mk, uid=uid)
                    ex_plays = int(((existing or {}).get("summary") or {}).get("plays") or 0)
                    rem_plays = int((wr.get("summary") or {}).get("plays") or doc_data.get("plays") or 0)
                    if not existing or rem_plays >= ex_plays:
                        aura_db.save_monthly_wrapped_snapshot(mk, wr, uid=uid)
                        merged_stats["wrapped"] += 1
            except Exception:
                pass

    last_sync = aura_db.touch_user_sync(uid)
    ach_snap = achievements_engine.get_snapshot()
    _broadcast_achievements_update(
        {
            "type": "achievements_update",
            "newly_unlocked": [],
            "newly_completed_quests": [],
            "level_up": None,
            "snapshot": ach_snap,
        }
    )

    return {
        "ok": True,
        "last_sync_at": last_sync,
        "merged_stats": merged_stats,
        "profile": aura_db.get_user_profile(uid),
        "vault": aura_db.get_vault_stats(uid),
        "dirty_rev": aura_db.dirty_rev,
        "bundle": _build_cloud_bundle_for_uid(uid),
    }


@app.post("/api/db/touch-sync")
async def api_db_touch_sync() -> dict[str, Any]:
    ts = aura_db.touch_user_sync()
    return {"ok": True, "last_sync_at": ts, "dirty_rev": aura_db.dirty_rev}


@app.get("/api/db/download-sqlite")
async def api_db_download_sqlite():
    if not aura_db.db_path.exists():
        raise HTTPException(status_code=404, detail="Baza de date locală nu există încă.")
    return FileResponse(
        path=str(aura_db.db_path),
        filename="aura_music.db",
        media_type="application/x-sqlite3",
    )


# ---- Desktop Google Sign-In Browser Bridge (Bypass pywebview popup blocker) ----
_GOOGLE_AUTH_SESSIONS: dict[str, dict[str, Any]] = {}


def _prune_google_auth_sessions() -> None:
    now = time.time()
    stale = [k for k, v in _GOOGLE_AUTH_SESSIONS.items() if now - float(v.get("created_at") or 0) > 300]
    for k in stale:
        _GOOGLE_AUTH_SESSIONS.pop(k, None)


class GoogleAuthCompleteRequest(BaseModel):
    state: str
    id_token: str = ""
    access_token: str = ""
    error: str = ""


@app.post("/api/db/google-auth/start")
async def api_db_google_auth_start(request: Request) -> dict[str, Any]:
    _prune_google_auth_sessions()
    state = secrets.token_urlsafe(24)
    _GOOGLE_AUTH_SESSIONS[state] = {
        "status": "pending",
        "created_at": time.time(),
        "id_token": "",
        "access_token": "",
        "error": "",
    }
    port = request.url.port or 8765
    auth_url = f"http://127.0.0.1:{port}/google-auth.html?state={state}"
    try:
        await asyncio.to_thread(webbrowser.open, auth_url)
    except Exception:
        pass
    return {"ok": True, "state": state, "auth_url": auth_url}


@app.post("/api/db/google-auth/complete")
async def api_db_google_auth_complete(req: GoogleAuthCompleteRequest) -> dict[str, Any]:
    _prune_google_auth_sessions()
    sess = _GOOGLE_AUTH_SESSIONS.get(req.state)
    if not sess:
        raise HTTPException(status_code=400, detail="Sesiune Google Sign-In invalidă sau expirată.")
    if req.error:
        sess["status"] = "error"
        sess["error"] = req.error[:300]
    elif req.id_token or req.access_token:
        sess["status"] = "done"
        sess["id_token"] = req.id_token
        sess["access_token"] = req.access_token
    else:
        sess["status"] = "error"
        sess["error"] = "Token Google lipsă din răspunsul de autentificare."
    return {"ok": True}


@app.get("/api/db/google-auth/poll")
async def api_db_google_auth_poll(state: str = Query(...)) -> dict[str, Any]:
    _prune_google_auth_sessions()
    sess = _GOOGLE_AUTH_SESSIONS.get(state)
    if not sess:
        return {"status": "expired"}
    st = sess.get("status", "pending")
    if st in ("done", "error"):
        popped = _GOOGLE_AUTH_SESSIONS.pop(state, sess)
        return {
            "status": st,
            "id_token": popped.get("id_token", ""),
            "access_token": popped.get("access_token", ""),
            "error": popped.get("error", ""),
        }
    return {"status": "pending"}


@app.websocket("/ws")
async def websocket_endpoint(ws: WebSocket):
    await ws.accept()
    q = manager.subscribe()
    try:
        snapshot = sorted(
            [manager._safe_job_payload(j) for j in manager.jobs.values()],
            key=lambda x: x["created_at"],
            reverse=True,
        )
        stem_snap = sorted(stem_manager.jobs.values(), key=lambda x: x["created_at"], reverse=True)
        await ws.send_json({"type": "snapshot", "jobs": snapshot, "stem_jobs": stem_snap})
        while True:
            msg = await q.get()
            if isinstance(msg, dict) and msg.get("type") in (
                "stem_update",
                "app_update",
                "media_command",
                "miniplayer_cmd",
                "window_state",
                "achievements_update",
            ):
                await ws.send_json(msg)
            elif isinstance(msg, dict) and msg.get("id") and msg.get("status"):
                await ws.send_json({"type": "job_update", "job": msg})
    except WebSocketDisconnect:
        pass
    finally:
        manager.unsubscribe(q)


@app.websocket("/ws/spectrum")
async def websocket_spectrum_endpoint(ws: WebSocket):
    """On-demand real-time 48-band Windows WASAPI loopback FFT stream (0% CPU when closed)."""
    await ws.accept()
    wasapi_spectrum.acquire()
    last_seq = -1
    idle_ticks = 0
    try:
        while True:
            seq, payload, _active = wasapi_spectrum.get_latest()
            if seq != last_seq or idle_ticks >= 15:
                last_seq = seq
                idle_ticks = 0
                await ws.send_bytes(payload)
            else:
                idle_ticks += 1
            await asyncio.sleep(0.022)
    except (WebSocketDisconnect, Exception):
        pass
    finally:
        wasapi_spectrum.release()


@app.websocket("/ws/jam")
async def websocket_jam_endpoint(ws: WebSocket):
    """Built-in local Jam (Listening Party) & Friend Activity WebSocket hub."""
    from .jam_ws import local_jam_hub

    await local_jam_hub.handle_ws(ws)


STATIC_DIR.mkdir(parents=True, exist_ok=True)
app.mount("/", StaticFiles(directory=str(STATIC_DIR), html=True), name="static")
