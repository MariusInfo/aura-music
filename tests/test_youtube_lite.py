from __future__ import annotations

import asyncio
import os
import re
import sys
import tempfile
import threading
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

import httpx  # noqa: E402

from app.achievements_engine import ACHIEVEMENTS_BY_ID, ACHIEVEMENTS_CATALOG, AchievementsEngine  # noqa: E402
from app.database import aura_db  # noqa: E402
from app.gaming_hud import render_hud_card_rgba  # noqa: E402
from app.global_hotkeys import ACTION_ORDER, DEFAULT_HOTKEYS  # noqa: E402
from app.version import APP_VERSION  # noqa: E402
from app.youtube_overlay import (  # noqa: E402
    OVERLAY_PRESETS,
    WS_EX_LAYERED,
    WS_EX_NOACTIVATE,
    WS_EX_TOOLWINDOW,
    WS_EX_TOPMOST,
    WS_EX_TRANSPARENT,
    clamp_overlay_size,
    compute_corner_position,
    get_window_ex_style,
    is_rect_visible_on_screens,
    opacity_to_alpha_byte,
)
from app.youtube_webview import (  # noqa: E402
    DEFAULT_YOUTUBE_SETTINGS,
    DEFAULT_YOUTUBE_THEME,
    YouTubeWebViewController,
    _build_clean_edge_desktop_ua,
    _build_youtube_lite_script,
    _is_google_auth_host,
    _is_youtube_host,
    build_youtube_eco_browser_args,
    detect_installed_browsers,
    extract_youtube_video_id,
    normalize_youtube_theme,
    parse_youtube_cookies_text,
    youtube_thumbnail_for_id,
)


def test_ua_hosts_and_perf_script_safety() -> None:
    # 1. Clean Edge Desktop User-Agent (no WebView / wv tokens)
    ua1 = _build_clean_edge_desktop_ua(
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64; wv) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36 Edg/133.0.0.0 WebView2/1.0"
    )
    assert "Windows NT 10.0" in ua1 and "Edg/133.0.0.0" in ua1
    assert "wv" not in ua1.lower() and "webview" not in ua1.lower(), f"Dirty UA: {ua1}"

    ua2 = _build_clean_edge_desktop_ua("", "134.0.3124.72")
    assert "Chrome/134.0.0.0" in ua2 and "Edg/134.0.0.0" in ua2
    assert "wv" not in ua2.lower() and "webview" not in ua2.lower()

    # 2. Auth vs YouTube host classification
    assert _is_google_auth_host("accounts.google.com")
    assert _is_google_auth_host("myaccount.google.com")
    assert _is_google_auth_host("gds.google.com")
    assert not _is_google_auth_host("www.youtube.com")
    assert _is_youtube_host("www.youtube.com")
    assert _is_youtube_host("music.youtube.com")
    assert _is_youtube_host("youtu.be")
    assert not _is_youtube_host("github.com")

    # 3. Performance, Skin & De-Clutter script safety: strict *.youtube.com guard, NO Google auth injection, NO adblock, NO timeupdate polling
    js_on = _build_youtube_lite_script(
        disable_ambient=True,
        disable_hover=True,
        aura_theme=True,
        accent_player=True,
        clean_ui=True,
        hide_shorts=False,
    )
    assert "accounts.google.com" in js_on
    assert "myaccount.google.com" in js_on
    assert "gds.google.com" in js_on
    assert "accounts.youtube.com" in js_on
    assert "endsWith('.youtube.com')" in js_on
    assert "#cinematics" in js_on
    assert "ytd-video-preview" in js_on
    assert "--yt-spec-base-background" in js_on
    assert "aura-yt-theme" in js_on and "aura-yt-clean" in js_on and "aura-yt-hide-shorts" in js_on and "aura-yt-hide-endscreen" in js_on
    assert "'timeupdate'" not in js_on and '"timeupdate"' not in js_on
    for forbidden_adblock in ("ad-showing", "ytp-ad-skip-button", "adblock", "ytd-ad-slot-renderer", "skipAd"):
        assert forbidden_adblock not in js_on, f"Forbidden adblock token found: {forbidden_adblock}"

    # 3b. Theme sanitizer must block CSS injection while preserving valid hex/rgb/rgba colors
    safe_th = normalize_youtube_theme({
        "bg_base": "#070b12",
        "accent": "#f59e0b",
        "accent_rgb": "245, 158, 11",
        "bg_surface": "red; background:url(javascript:alert(1))",
        "theme_id": "gold_studio",
    })
    assert safe_th["bg_base"] == "#070b12"
    assert safe_th["accent"] == "#f59e0b"
    assert safe_th["accent_rgb"] == "245, 158, 11"
    assert safe_th["bg_surface"] == DEFAULT_YOUTUBE_THEME["bg_surface"]
    assert safe_th["theme_id"] == "gold_studio"

    # 4. Cookie parser (Netscape #HttpOnly_ + JSON) & strict domain whitelist (must ignore non-YT/Google domains!)
    netscape_sample = (
        "# Netscape HTTP Cookie File\n"
        "#HttpOnly_.youtube.com\tTRUE\t/\tTRUE\t1893456000\t__Secure-3PSID\tTEST_3PSID_VAL\n"
        ".google.com\tTRUE\t/\tTRUE\t1893456000\tSAPISID\tTEST_SAPISID_VAL\n"
        ".mybank.example.com\tTRUE\t/\tTRUE\t1893456000\tBANK_SECRET\tDO_NOT_IMPORT\n"
    )
    cks_ns = parse_youtube_cookies_text(netscape_sample)
    assert len(cks_ns) == 2, f"Expected strictly 2 YT/Google cookies, got {cks_ns}"
    assert all(c["name"] != "BANK_SECRET" for c in cks_ns)
    psid = next(c for c in cks_ns if c["name"] == "__Secure-3PSID")
    assert psid["http_only"] is True and psid["secure"] is True and psid["same_site"] == "none"

    json_sample = '[{"name":"LOGIN_INFO","value":"ABC123","domain":".youtube.com","path":"/","secure":true,"httpOnly":true},{"name":"OTHER","value":"X","domain":".example.org"}]'
    cks_js = parse_youtube_cookies_text(json_sample)
    assert len(cks_js) == 1 and cks_js[0]["name"] == "LOGIN_INFO"

    browsers = detect_installed_browsers()
    assert any(b["id"] == "firefox" for b in browsers) and any(b["id"] == "chrome" for b in browsers)

    # 5. Pop-Out Overlay geometry, multi-monitor validation, Ghost alpha & Global Hotkey defaults
    assert APP_VERSION == "2.6.0", f"Expected APP_VERSION 2.6.0, got {APP_VERSION}"
    assert "yt_popout_toggle" in ACTION_ORDER and DEFAULT_HOTKEYS["yt_popout_toggle"] == "Ctrl+Alt+P"
    assert "yt_overlay_lock_toggle" in ACTION_ORDER and DEFAULT_HOTKEYS["yt_overlay_lock_toggle"] == "Ctrl+Alt+G"
    assert "yt_seek_back" in ACTION_ORDER and DEFAULT_HOTKEYS["yt_seek_back"] == "Ctrl+Alt+J"
    assert "yt_seek_fwd" in ACTION_ORDER and DEFAULT_HOTKEYS["yt_seek_fwd"] == "Ctrl+Alt+K"
    eco_args = build_youtube_eco_browser_args(disable_hw_media_keys=True)
    for flag in (
        "--js-flags=--max-old-space-size=256",
        "--disk-cache-size=52428800",
        "--media-cache-size=52428800",
        "--renderer-process-limit=2",
        "BackForwardCache",
        "HardwareMediaKeyHandling",
    ):
        assert flag in eco_args, f"Missing Eco-RAM browser flag {flag} in {eco_args}"
    assert extract_youtube_video_id("https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=42s") == "dQw4w9WgXcQ"
    assert extract_youtube_video_id("https://www.youtube.com/shorts/abcdefghijk") == "abcdefghijk"
    assert youtube_thumbnail_for_id("dQw4w9WgXcQ") == "https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg"

    # 6. Achievements v2.6.0 (120 preserved + 10 new = 130 total, dynamic Platinum = 129)
    assert len(ACHIEVEMENTS_CATALOG) == 130, f"Expected 130 achievements, got {len(ACHIEVEMENTS_CATALOG)}"
    assert ACHIEVEMENTS_BY_ID["meta_platinum"]["target"] == 129
    tmp_ach_file = Path(tempfile.mkdtemp(prefix="aura_ach_v26_")) / "ach.json"
    try:
        eng = AchievementsEngine(path=tmp_ach_file)
        eng.record_event("analyzer_completed", {"verdict": "FAKE_LOSSLESS"}, broadcast=False)
        eng.record_event("analyzer_completed", {"verdict": "TRUE_HIRES"}, broadcast=False)
        eng.record_event("bg_hotkey_used", {"action": "play_pause"}, broadcast=False)
        for _ in range(25):
            eng.record_event("hud_bg_shown", {"trigger": "hotkey"}, broadcast=False)
        eng.record_event("yt_zen_used", {}, broadcast=False)
        eng.record_event("yt_ghost_locked", {}, broadcast=False)
        eng.record_event("yt_ghost_hotkey_control", {"action": "seek_fwd"}, broadcast=False)
        eng.record_event("yt_ram_optimized", {"source": "clear_cache"}, broadcast=False)
        snap = eng.get_snapshot()
        assert snap["summary"]["total_count"] == 130
        un_ids = {a["id"] for a in snap["achievements"] if a["unlocked"]}
        for aid in (
            "v26_spectral_detective",
            "v26_fake_hunter",
            "v26_true_hires",
            "v26_shadow_control",
            "v26_hud_commander",
            "v26_youtube_zen",
            "v26_ghost_mode",
            "v26_multitask_pro",
            "v26_zero_ram_waste",
            "v26_architect",
        ):
            assert aid in un_ids, f"Expected v2.6 achievement {aid} to unlock! unlocked={un_ids}"
    finally:
        import shutil
        shutil.rmtree(tmp_ach_file.parent, ignore_errors=True)
    assert OVERLAY_PRESETS == {"small": (384, 216), "medium": (512, 288), "large": (640, 360)}
    assert clamp_overlay_size(120, 90) == (280, 158)
    assert opacity_to_alpha_byte(30) == 76 and opacity_to_alpha_byte(100) == 255
    wa = (0, 0, 1920, 1040)
    assert compute_corner_position("bottom-right", wa, 512, 288) == (1920 - 512 - 24, 1040 - 288 - 24)
    assert compute_corner_position("top-left", wa, 512, 288) == (24, 24)
    assert is_rect_visible_on_screens(100, 100, 512, 288, [wa]) is True
    assert is_rect_visible_on_screens(3500, 100, 512, 288, [wa]) is False
    # Gaming HUD vector lock/unlock toasts render cleanly
    img_lock = render_hud_card_rgba({"kind": "lock", "title": "YouTube Overlay Blocat", "artist": "Click-Through Activ", "badge": "GHOST", "progress": 0.95})
    img_unlock = render_hud_card_rgba({"kind": "unlock", "title": "YouTube Overlay Deblocat", "artist": "Mutare/Resize", "badge": "EDIT", "progress": 0.95})
    assert img_lock.mode == "RGBA" and img_unlock.mode == "RGBA"

    print("PASS: test_ua_hosts_and_perf_script_safety")


def test_youtube_api_routes_and_sqlite_persistence() -> None:
    from app.server import app as fastapi_app

    orig_settings = aura_db.get_youtube_settings()

    async def _run() -> None:
        transport = httpx.ASGITransport(app=fastapi_app)
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
            # 1. Boot status: strictly lazy (loaded=False, 0 MB RAM)
            r_st = await client.get("/api/youtube/status")
            assert r_st.status_code == 200
            j_st = r_st.json()
            assert j_st["ok"] is True
            assert j_st["loaded"] is False
            assert j_st["visible"] is False
            assert j_st["suspended"] is False
            assert j_st["estimated_ram_mb"] == 0
            assert "popout_active" in j_st and j_st["popout_active"] is False
            assert "overlay_locked" in j_st and "overlay_opacity" in j_st
            assert "overlay_width" in j_st and "overlay_height" in j_st
            assert "overlay_x" in j_st and "overlay_y" in j_st

            # 2. Settings GET & POST persistence in SQLite
            r_get = await client.get("/api/youtube/settings")
            assert r_get.status_code == 200
            j_get = r_get.json()
            assert j_get["ok"] is True
            assert "yt_background_play" in j_get["settings"]
            assert "yt_disable_ambient_mode" in j_get["settings"]
            assert "yt_disable_hover_preview" in j_get["settings"]
            assert "yt_auto_unload_minutes" in j_get["settings"]

            r_post = await client.post(
                "/api/youtube/settings",
                json={
                    "yt_background_play": True,
                    "yt_disable_ambient_mode": False,
                    "yt_disable_hover_preview": True,
                    "yt_auto_unload_minutes": 10,
                    "yt_aura_theme": False,
                    "yt_accent_player": False,
                    "yt_clean_ui": False,
                    "yt_hide_endscreen": False,
                    "yt_hide_shorts": True,
                },
            )
            assert r_post.status_code == 200
            j_post = r_post.json()
            assert j_post["settings"]["yt_background_play"] is True
            assert j_post["settings"]["yt_disable_ambient_mode"] is False
            assert j_post["settings"]["yt_disable_hover_preview"] is True
            assert j_post["settings"]["yt_auto_unload_minutes"] == 10
            assert j_post["settings"]["yt_aura_theme"] is False
            assert j_post["settings"]["yt_accent_player"] is False
            assert j_post["settings"]["yt_clean_ui"] is False
            assert j_post["settings"]["yt_hide_endscreen"] is False
            assert j_post["settings"]["yt_hide_shorts"] is True
            persisted = aura_db.get_youtube_settings()
            assert persisted["yt_auto_unload_minutes"] == 10 and persisted["yt_hide_shorts"] is True and persisted["yt_hide_endscreen"] is False

            # 2b. Live theme update route POST /api/youtube/theme
            r_theme = await client.post(
                "/api/youtube/theme",
                json={
                    "bg_base": "#07090e",
                    "bg_surface": "#0d111a",
                    "accent": "#00f2ea",
                    "accent_rgb": "0, 242, 234",
                    "accent_2": "#ff0080",
                    "accent_2_rgb": "255, 0, 128",
                    "theme_id": "cyber_neon",
                },
            )
            assert r_theme.status_code == 200
            j_th = r_theme.json()
            assert j_th["ok"] is True and j_th["theme"]["accent"] == "#00f2ea" and j_th["theme"]["theme_id"] == "cyber_neon"

            # 3. Headless safe calls to show / bounds / hide / action
            r_show = await client.post(
                "/api/youtube/show",
                json={"x": 224, "y": 84, "width": 1000, "height": 620, "dpr": 1.25, "vw": 1360, "vh": 860},
            )
            assert r_show.status_code == 200 and r_show.json()["ok"] is True

            r_bounds = await client.post(
                "/api/youtube/bounds",
                json={"x": 68, "y": 84, "width": 1200, "height": 620, "dpr": 1.25, "vw": 1360, "vh": 860},
            )
            assert r_bounds.status_code == 200 and r_bounds.json()["ok"] is True

            r_hide = await client.post("/api/youtube/hide", json={"temporary": True})
            assert r_hide.status_code == 200 and r_hide.json()["ok"] is True

            for act in ("back", "forward", "reload", "home", "unload"):
                r_act = await client.post("/api/youtube/action", json={"action": act})
                assert r_act.status_code == 200 and r_act.json()["ok"] is True

            r_bad = await client.post("/api/youtube/action", json={"action": "invalid_xyz"})
            assert r_bad.status_code == 400

            r_br = await client.get("/api/youtube/browsers")
            assert r_br.status_code == 200 and r_br.json()["ok"] is True
            assert isinstance(r_br.json()["browsers"], list)

            r_imp_bad = await client.post("/api/youtube/import-cookies-text", json={"content": "not-valid-cookies"})
            assert r_imp_bad.status_code == 200 and r_imp_bad.json()["ok"] is False

            # 4. Pop-Out & Overlay Config REST endpoints + SQLite persistence
            r_ov = await client.post(
                "/api/youtube/overlay-config",
                json={"locked": False, "opacity": 78, "preset": "large", "x": 140, "y": 90},
            )
            assert r_ov.status_code == 200
            j_ov = r_ov.json()
            assert j_ov["ok"] is True
            assert j_ov["overlay_locked"] is False
            assert j_ov["overlay_opacity"] == 78
            assert j_ov["overlay_width"] == 640 and j_ov["overlay_height"] == 360
            assert j_ov["overlay_x"] == 140 and j_ov["overlay_y"] == 90

            r_pop_on = await client.post("/api/youtube/popout", json={"active": True, "locked": True})
            assert r_pop_on.status_code == 200 and r_pop_on.json()["ok"] is True
            r_pop_off = await client.post("/api/youtube/popout", json={"active": False})
            assert r_pop_off.status_code == 200 and r_pop_off.json()["ok"] is True

            # Verify SQLite persistence via save_youtube_settings directly as well
            saved_ov = aura_db.save_youtube_settings({
                "yt_overlay_auto_lock": False,
                "yt_overlay_opacity": 82,
                "yt_cinema_compact": True,
                "yt_audio_focus_mode": "ducking",
            })
            assert saved_ov["yt_overlay_auto_lock"] is False and saved_ov["yt_overlay_opacity"] == 82
            assert saved_ov["yt_cinema_compact"] is True and saved_ov["yt_audio_focus_mode"] == "ducking"

            # 5. Control & Clear-Cache endpoints (safe headless)
            r_ctrl = await client.post("/api/youtube/control", json={"action": "pause"})
            assert r_ctrl.status_code == 200
            r_cc = await client.post("/api/youtube/clear-cache")
            assert r_cc.status_code == 200 and r_cc.json()["ok"] is True

    try:
        asyncio.run(_run())
    finally:
        aura_db.save_youtube_settings(orig_settings)

    print("PASS: test_youtube_api_routes_and_sqlite_persistence")


def test_frontend_dom_and_wiring_integrity() -> None:
    html = (ROOT / "static" / "index.html").read_text(encoding="utf-8")
    js_yt = (ROOT / "static" / "youtube_lite.js").read_text(encoding="utf-8")
    js_app = (ROOT / "static" / "app.js").read_text(encoding="utf-8")
    css = (ROOT / "static" / "styles.css").read_text(encoding="utf-8")

    # Verify all required YouTube Lite + Obsidian Monolith Unified Shell DOM IDs exist in index.html
    required_ids = [
        "navYoutube",
        "navYoutubeDot",
        "youtubeView",
        "youtubeViewportHost",
        "ytTitlebarNav",
        "ytTitlebarActions",
        "globalSearchInput",
        "globalSearchForm",
        "btnGlobalSearchClear",
        "btnUserAvatarMenu",
        "topUserLvlRingFg",
        "userAccountPopover",
        "btnYtBack",
        "btnYtForward",
        "btnYtReload",
        "btnYtGuideToggle",
        "btnYtHome",
        "btnYtSubs",
        "btnYtHistory",
        "ytHeaderProgressBar",
        "globalSearchIco",
        "globalSearchSpinner",
        "ytLoaderLabel",
        "ytTitleText",
        "ytStateBadge",
        "btnYtBgPlay",
        "btnYtCustomize",
        "ytCustomizeModal",
        "ytThemePreviewSwatch",
        "ytThemePreviewName",
        "ytCustAuraTheme",
        "ytCustAccentPlayer",
        "ytCustCleanUi",
        "ytCustHideEndscreen",
        "ytCustHideShorts",
        "ytCustBottomBarMode",
        "ytCustOverlayAutoLock",
        "ytCustAudioFocus",
        "btnYtCustClearCache",
        "btnYtAccountLoginNav",
        "setYtAuraTheme",
        "setYtAccentPlayer",
        "setYtCleanUi",
        "setYtHideEndscreen",
        "setYtHideShorts",
        "setYtCinemaCompact",
        "setYtBottomBarMode",
        "setYtOverlayAutoLock",
        "setYtAudioFocus",
        "btnYtPopout",
        "ytPopoutBtnLabel",
        "ytPopoutControlCard",
        "ytPopoutClipTitle",
        "ytPopoutModeBadge",
        "ytOverlayGhostToggle",
        "ytOverlayOpacityRange",
        "ytOverlayOpacityVal",
        "ytOverlayPresetBtns",
        "ytOverlayCornerBtns",
        "btnYtDockBack",
        "btnYtBrowserLogin",
        "ytBrowserLoginModal",
        "ytBrowserChips",
        "ytCookiesPasteInput",
        "btnYtPasteClipboardCookies",
        "btnYtSendToConvertor",
        "btnYtUnload",
        "btnYtReopen",
        "ytLoaderOverlay",
        "ytUnloadedOverlay",
        "ytAirspaceOverlay",
        "ytWebOnlyCard",
        "setYtBgPlay",
        "setYtDisableAmbient",
        "setYtDisableHover",
        "setYtAutoUnload",
        "ytPlayerBar",
        "ytBarThumb",
        "ytBarTitle",
        "ytBarChannel",
        "ytBarBadge",
        "btnYtBarPrev",
        "btnYtBarBack10",
        "btnYtBarPlayPause",
        "btnYtBarFwd10",
        "btnYtBarNext",
        "ytBarSeek",
        "ytBarCurTime",
        "ytBarDurTime",
        "btnYtBarLike",
        "ytBarVolRange",
        "btnYtBarMute",
        "btnYtBarPopout",
        "btnYtBarCollapse",
        "btnYtBarRestore",
        "qsTabsBar",
        "qsMultiDurTabs",
    ]
    for dom_id in required_ids:
        assert f'id="{dom_id}"' in html, f"Missing id={dom_id!r} in static/index.html"

    # Verify removed legacy elements are gone (no duplicate search tab, no second YT bar, no duplicate sidebar audio card)
    for removed_id in ("navSearch", "viewSearch", "btnProfilePill", "profilePopover", "ytTopbar"):
        assert f'id="{removed_id}"' not in html, f"Legacy id={removed_id!r} must be removed from static/index.html"

    # Verify airspace observer covers all critical modals/overlays including new userAccountPopover
    for ov_id in (
        "userAccountPopover",
        "quickSearchModal",
        "settingsModal",
        "achievementsModal",
        "losslessAnalyzerModal",
        "cloudAccountModal",
        "fsNowOverlay",
    ):
        assert f'"{ov_id}"' in js_yt, f"Missing airspace overlay {ov_id!r} in static/youtube_lite.js"

    # Verify Convertor handoff & Ctrl+K & Ctrl+B & Eco GPU wiring
    assert "sendUrlToConvertor" in js_app and "sendUrlToConvertor" in js_yt
    assert "onSidebarToggled" in js_app and "onSidebarToggled" in js_yt
    assert "youtube_status" in js_app and "youtube_overlay_state" in js_app
    js_native = (ROOT / "static" / "native_controls.js").read_text(encoding="utf-8")
    assert "yt_popout_toggle" in js_native and "yt_overlay_lock_toggle" in js_native
    assert "yt_seek_back" in js_native and "yt_seek_fwd" in js_native
    assert "yt-eco-active" in js_yt and "yt-eco-active" in css and "yt-eco-active" in js_app
    assert "youtube_lite.js" in html

    # Verify convertible URL detection regex covers /watch?v= and /shorts/
    assert "/watch" in js_yt or "watch\\?" in js_yt
    assert "shorts" in js_yt

    print("PASS: test_frontend_dom_and_wiring_integrity")


def test_real_winforms_child_webview2_lifecycle() -> None:
    """Real Windows WinForms + Edge WebView2 end-to-end verification:
    lazy 0 MB -> show -> DPI bounds/resize -> temp airspace hide -> tab hide & TrySuspendAsync -> Resume -> unload (0 MB).
    """
    if os.name != "nt":
        print("SKIP: test_real_winforms_child_webview2_lifecycle (non-Windows)")
        return

    import clr  # noqa: E402
    from webview.util import interop_dll_path  # noqa: E402

    clr.AddReference("System.Windows.Forms")
    clr.AddReference("System.Drawing")
    clr.AddReference("System.Threading")
    clr.AddReference(interop_dll_path("Microsoft.Web.WebView2.Core.dll"))
    clr.AddReference(interop_dll_path("Microsoft.Web.WebView2.WinForms.dll"))

    import System  # type: ignore  # noqa: E402
    import System.Drawing as Drawing  # type: ignore  # noqa: E402
    import System.Windows.Forms as WinForms  # type: ignore  # noqa: E402
    from System.Threading import ApartmentState, Thread as NetThread, ThreadStart  # type: ignore  # noqa: E402

    tmp_profile = Path(tempfile.mkdtemp(prefix="aura_yt_wv2_test_"))
    ctrl = YouTubeWebViewController(profile_dir=tmp_profile)
    # Use a fast 0.6s suspend delay for test speed (production default is 4.0s)
    ctrl.SUSPEND_DELAY_SECONDS = 0.6

    form_ready = threading.Event()
    form_holder: dict[str, object] = {}
    errors: list[str] = []

    def _sta_main() -> None:
        try:
            form = WinForms.Form()
            form.Text = "Aura YouTube Lite Test Host"
            form.StartPosition = WinForms.FormStartPosition.Manual
            # Place offscreen so test never flashes over user's desktop
            form.Location = Drawing.Point(-3200, -3200)
            form.ClientSize = Drawing.Size(1280, 760)
            form.ShowInTaskbar = False
            form.Opacity = 0.01

            def _on_shown(_s, _e) -> None:
                ctrl.attach(form)
                form_holder["form"] = form
                form_ready.set()

            form.Shown += _on_shown
            WinForms.Application.Run(form)
        except Exception as exc:
            errors.append(f"STA error: {exc!r}")
            form_ready.set()

    sta_thread = NetThread(ThreadStart(_sta_main))
    sta_thread.SetApartmentState(ApartmentState.STA)
    sta_thread.IsBackground = True
    sta_thread.Start()

    assert form_ready.wait(timeout=8.0), "Timed out waiting for WinForms STA Form"
    assert not errors, f"STA init errors: {errors}"
    form = form_holder["form"]

    try:
        # 1. Right after attach(): MUST be lazy (loaded=False, 0 MB RAM)
        st0 = ctrl.get_status()
        assert st0["desktop_available"] is True
        assert st0["loaded"] is False, f"Expected lazy loaded=False, got {st0}"
        assert st0["estimated_ram_mb"] == 0

        # 2. First show_youtube() -> creates child WebView2 + initializes CoreWebView2 (navigate to lightweight about:blank / data or example)
        ctrl.show_youtube(x=224, y=84, width=1056, height=610, dpr=1.0, vw=1280, vh=760, url="https://www.youtube.com/robots.txt")
        deadline = time.monotonic() + 12.0
        while time.monotonic() < deadline:
            if ctrl._core is not None:
                break
            time.sleep(0.1)
        assert ctrl._core is not None, f"CoreWebView2 failed to initialize: {ctrl.get_status()}"

        st_live = ctrl.get_status()
        assert st_live["loaded"] is True
        assert st_live["visible"] is True
        assert st_live["suspended"] is False
        assert ctrl._browser_pid > 0

        # Verify bounds + UA + Low MemoryUsageTargetLevel on UI thread
        ui_check: dict[str, object] = {}

        def _inspect_ui() -> None:
            wv = ctrl._webview
            core = ctrl._core
            ui_check["bounds"] = (wv.Bounds.X, wv.Bounds.Y, wv.Bounds.Width, wv.Bounds.Height)
            ui_check["visible"] = bool(wv.Visible)
            ui_check["ua"] = str(core.Settings.UserAgent)
            ui_check["devtools"] = bool(core.Settings.AreDevToolsEnabled)
            ui_check["mem_level"] = str(core.MemoryUsageTargetLevel)

        assert ctrl._run_on_ui(_inspect_ui, wait=True, timeout=2.0)
        assert ui_check["bounds"] == (224, 84, 1056, 610), f"Unexpected bounds: {ui_check['bounds']}"
        assert ui_check["visible"] is True
        assert "Edg/" in str(ui_check["ua"]) and "wv" not in str(ui_check["ua"]).lower()
        assert ui_check["devtools"] is False
        assert "Low" in str(ui_check["mem_level"]), f"Expected Low memory target: {ui_check['mem_level']}"

        # 3. Simulate Ctrl+B sidebar collapse (x: 224 -> 68, width: 1056 -> 1212)
        ctrl.set_bounds(x=68, y=84, width=1212, height=610, dpr=1.0, vw=1280, vh=760)
        time.sleep(0.12)
        assert ctrl._run_on_ui(_inspect_ui, wait=True, timeout=2.0)
        assert ui_check["bounds"] == (68, 84, 1212, 610), f"Sidebar collapse bounds mismatch: {ui_check['bounds']}"

        # 4. Simulate modal open (#settingsModal / Ctrl+K): temporary hide -> Visible=False, NOT suspended
        ctrl.hide_youtube(temporary=True)
        time.sleep(0.8)  # longer than 0.6s suspend delay to prove temporary=True does NOT suspend
        assert ctrl._run_on_ui(_inspect_ui, wait=True, timeout=2.0)
        assert ui_check["visible"] is False
        assert ctrl.get_status()["suspended"] is False

        # Close modal -> restore visible immediately
        ctrl.show_youtube(x=68, y=84, width=1212, height=610, dpr=1.0, vw=1280, vh=760)
        time.sleep(0.12)
        assert ctrl._run_on_ui(_inspect_ui, wait=True, timeout=2.0)
        assert ui_check["visible"] is True

        # 5. Simulate switching away to another tab with background_play=False -> triggers real TrySuspendAsync!
        ctrl.set_background_play(False)
        ctrl.hide_youtube(temporary=False)
        deadline_s = time.monotonic() + 5.0
        while time.monotonic() < deadline_s:
            if ctrl.get_status()["suspended"]:
                break
            time.sleep(0.1)
        st_susp = ctrl.get_status()
        assert st_susp["visible"] is False
        assert st_susp["suspended"] is True, f"Expected TrySuspendAsync -> suspended=True, got {st_susp}"

        # 6. Return to YouTube tab -> Resume() instantaneously
        ctrl.show_youtube(x=68, y=84, width=1212, height=610, dpr=1.0, vw=1280, vh=760)
        time.sleep(0.15)
        st_resumed = ctrl.get_status()
        assert st_resumed["visible"] is True
        assert st_resumed["suspended"] is False

        # 6b. Real CoreWebView2.CookieManager injection & sign_out verification
        sample_cks = parse_youtube_cookies_text(
            "#HttpOnly_.youtube.com\tTRUE\t/\tTRUE\t1893456000\t__Secure-3PSID\tAURA_TEST_SESSION_COOKIE\n"
            ".youtube.com\tTRUE\t/\tTRUE\t1893456000\tSAPISID\tAURA_TEST_SAPISID\n"
        )
        imp_res = ctrl.import_cookies(sample_cks, reload_page=False)
        assert imp_res["ok"] is True and imp_res["imported"] == 2, f"CookieManager import failed: {imp_res}"
        assert ctrl.get_status()["signed_in"] is True

        # Verify clear_cache() clears DiskCache/CacheStorage/ServiceWorkers WITHOUT signing out Google!
        cc_res = ctrl.clear_cache()
        assert cc_res["ok"] is True and cc_res["cleared"] is True, f"clear_cache failed: {cc_res}"
        assert cc_res["signed_in"] is True and ctrl.get_status()["signed_in"] is True, "clear_cache MUST preserve Google login!"

        so_res = ctrl.sign_out()
        assert so_res["ok"] is True and ctrl.get_status()["signed_in"] is False

        # 6c. Real Zero-RAM Pop-Out Reparenting + Win32 Ghost Mode (Click-Through) verification!
        orig_wv_id = id(ctrl._webview)
        orig_bpid = ctrl._browser_pid

        st_pop = ctrl.enter_popout(locked=True)
        assert st_pop["popout_active"] is True and st_pop["overlay_locked"] is True
        assert id(ctrl._webview) == orig_wv_id, "Pop-Out MUST reuse the exact same WebView2 instance (0 MB extra)!"
        assert ctrl._browser_pid == orig_bpid, "Pop-Out MUST NOT spawn a second WebView2 browser process!"

        pop_check: dict[str, object] = {}

        def _inspect_pop_ui() -> None:
            ov = ctrl._overlay
            wv = ctrl._webview
            pop_check["ov_hwnd"] = ov.get_hwnd() if ov else 0
            pop_check["ex_style"] = get_window_ex_style(int(pop_check["ov_hwnd"]))
            pop_check["ov_visible"] = bool(ov._form.Visible) if (ov and ov._form) else False
            pop_check["header_visible"] = bool(ov._header_panel.Visible) if (ov and ov._header_panel) else False
            pop_check["wv_visible"] = bool(wv.Visible)
            pop_check["wv_in_overlay"] = bool(wv.Parent is not None and ov and wv.Parent.Equals(ov._video_host))
            pop_check["wv_fills_overlay"] = bool(
                ov and ov._form and wv.Width == ov._form.ClientSize.Width and wv.Height == ov._form.ClientSize.Height
            )

        assert ctrl._run_on_ui(_inspect_pop_ui, wait=True, timeout=2.0)
        ex_locked = int(pop_check["ex_style"])
        required_ghost_flags = WS_EX_TOPMOST | WS_EX_TOOLWINDOW | WS_EX_LAYERED | WS_EX_TRANSPARENT | WS_EX_NOACTIVATE
        assert (ex_locked & required_ghost_flags) == required_ghost_flags, (
            f"Missing Ghost Win32 flags! got={hex(ex_locked)} expected={hex(required_ghost_flags)}"
        )
        assert pop_check["ov_visible"] is True and pop_check["wv_visible"] is True
        assert pop_check["header_visible"] is False, "Locked Ghost overlay must hide the header bar (0px)"
        assert pop_check["wv_in_overlay"] is True and pop_check["wv_fills_overlay"] is True

        # Switching tabs or modals while in Pop-Out MUST NEVER hide or suspend the floating video!
        ctrl.hide_youtube(temporary=False)
        time.sleep(0.85)  # longer than SUSPEND_DELAY_SECONDS (0.6s)
        st_still_pop = ctrl.get_status()
        assert st_still_pop["popout_active"] is True
        assert st_still_pop["suspended"] is False, f"Pop-Out MUST NOT suspend when Aura switches tabs: {st_still_pop}"
        assert ctrl._run_on_ui(_inspect_pop_ui, wait=True, timeout=2.0)
        assert pop_check["ov_visible"] is True and pop_check["wv_visible"] is True

        # Live opacity, preset & corner change while STILL locked in Ghost Mode
        st_cfg = ctrl.configure_overlay(opacity=80, preset="large", corner="top-left")
        assert st_cfg["overlay_opacity"] == 80 and st_cfg["overlay_width"] == 640 and st_cfg["overlay_height"] == 360
        assert ctrl._run_on_ui(_inspect_pop_ui, wait=True, timeout=2.0)
        assert (int(pop_check["ex_style"]) & required_ghost_flags) == required_ghost_flags

        # Unlock Ghost Mode -> strips WS_EX_TRANSPARENT & WS_EX_NOACTIVATE, reveals native 28px header bar
        st_unl = ctrl.toggle_overlay_lock()
        assert st_unl["overlay_locked"] is False
        assert ctrl._run_on_ui(_inspect_pop_ui, wait=True, timeout=2.0)
        ex_unlocked = int(pop_check["ex_style"])
        assert (ex_unlocked & (WS_EX_TOPMOST | WS_EX_TOOLWINDOW | WS_EX_LAYERED)) == (WS_EX_TOPMOST | WS_EX_TOOLWINDOW | WS_EX_LAYERED)
        assert (ex_unlocked & WS_EX_TRANSPARENT) == 0, f"Unlocked overlay must clear WS_EX_TRANSPARENT: {hex(ex_unlocked)}"
        assert (ex_unlocked & WS_EX_NOACTIVATE) == 0, f"Unlocked overlay must clear WS_EX_NOACTIVATE: {hex(ex_unlocked)}"
        assert pop_check["header_visible"] is True, "Unlocked overlay must show native header bar"

        # Dock back into Aura Music -> exact same WebView2 reparented back to main Form, zero reload!
        ctrl.show_youtube(x=68, y=84, width=1212, height=610, dpr=1.0, vw=1280, vh=760)
        st_dock = ctrl.exit_popout()
        assert st_dock["popout_active"] is False
        assert id(ctrl._webview) == orig_wv_id and ctrl._browser_pid == orig_bpid

        dock_check: dict[str, object] = {}

        def _inspect_dock_ui() -> None:
            dock_check["wv_in_main"] = bool(ctrl._webview.Parent is not None and ctrl._webview.Parent.Equals(form))
            dock_check["wv_visible"] = bool(ctrl._webview.Visible)
            dock_check["ov_visible"] = bool(ctrl._overlay._form.Visible) if (ctrl._overlay and ctrl._overlay._form) else False

        assert ctrl._run_on_ui(_inspect_dock_ui, wait=True, timeout=2.0)
        assert dock_check["wv_in_main"] is True and dock_check["wv_visible"] is True and dock_check["ov_visible"] is False

        # 7. Hard Unload ("Eliberează RAM") -> Dispose() -> loaded=False, 0 MB RAM, profile preserved on disk!
        st_unloaded = ctrl.unload()
        assert st_unloaded["loaded"] is False
        assert st_unloaded["visible"] is False
        assert st_unloaded["suspended"] is False
        assert st_unloaded["estimated_ram_mb"] == 0
        assert tmp_profile.exists(), "Profile directory must remain intact on disk after unload!"

        print(
            f"PASS: test_real_winforms_child_webview2_lifecycle "
            f"(UA={str(ui_check['ua'])[:62]}..., mem={ui_check['mem_level']})"
        )
    finally:
        ctrl.shutdown()
        try:
            form.BeginInvoke(System.Action(form.Close))
        except Exception:
            pass
        time.sleep(0.35)
        # Clean temporary test profile directory
        try:
            import shutil

            shutil.rmtree(tmp_profile, ignore_errors=True)
        except Exception:
            pass


def test_edge_v8_js_syntax_and_frontend_flows() -> None:
    """Verify V8 JS syntax of all modified frontend scripts + injected YouTube Lite script,
    and verify airspace modal hiding (settingsModal & Ctrl+K) and Send-to-Convertor flow in real Edge WebView2.
    """
    if os.name != "nt":
        print("SKIP: test_edge_v8_js_syntax_and_frontend_flows (non-Windows)")
        return

    import json
    import shutil
    import clr  # noqa: E402
    from webview.util import interop_dll_path  # noqa: E402

    cur_path = os.environ.get("PATH", "")
    for plat in ("win-arm64", "win-x64", "win-x86"):
        ddir = interop_dll_path(plat)
        if ddir and ddir not in cur_path:
            cur_path = f"{cur_path};{ddir}" if cur_path else ddir
    os.environ["PATH"] = cur_path

    clr.AddReference("System.Windows.Forms")
    clr.AddReference("System.Drawing")
    clr.AddReference(interop_dll_path("Microsoft.Web.WebView2.Core.dll"))
    clr.AddReference(interop_dll_path("Microsoft.Web.WebView2.WinForms.dll"))

    import System  # type: ignore  # noqa: E402
    import System.Drawing as Drawing  # type: ignore  # noqa: E402
    import System.Windows.Forms as WinForms  # type: ignore  # noqa: E402
    from Microsoft.Web.WebView2.WinForms import CoreWebView2CreationProperties, WebView2  # type: ignore  # noqa: E402
    from System import Action, String  # type: ignore  # noqa: E402
    from System.Threading import ApartmentState, Thread as NetThread, ThreadStart  # type: ignore  # noqa: E402
    from System.Threading.Tasks import Task, TaskScheduler  # type: ignore  # noqa: E402

    sources = {
        "static/youtube_lite.js": (ROOT / "static" / "youtube_lite.js").read_text(encoding="utf-8"),
        "static/app.js": (ROOT / "static" / "app.js").read_text(encoding="utf-8"),
        "static/spotify_live.js": (ROOT / "static" / "spotify_live.js").read_text(encoding="utf-8"),
        "static/native_controls.js": (ROOT / "static" / "native_controls.js").read_text(encoding="utf-8"),
        "static/web_engine.js": (ROOT / "static" / "web_engine.js").read_text(encoding="utf-8"),
        "static/achievements.js": (ROOT / "static" / "achievements.js").read_text(encoding="utf-8"),
        "injected_yt_perf_script": _build_youtube_lite_script(
            disable_ambient=True,
            disable_hover=True,
            aura_theme=True,
            accent_player=True,
            clean_ui=True,
            hide_shorts=False,
            compact_header=True,
            hide_endscreen=True,
        ),
    }
    tmp_dir = Path(tempfile.mkdtemp(prefix="aura_yt_v8_"))
    done = threading.Event()
    out_holder: dict[str, object] = {}

    def _run() -> None:
        f = WinForms.Form()
        f.Location = Drawing.Point(-3200, -3200)
        f.StartPosition = WinForms.FormStartPosition.Manual
        f.ClientSize = Drawing.Size(800, 600)
        f.ShowInTaskbar = False
        f.Opacity = 0.01
        wv = WebView2()
        props = CoreWebView2CreationProperties()
        props.UserDataFolder = str(tmp_dir)
        wv.CreationProperties = props
        wv.Bounds = Drawing.Rectangle(0, 0, 800, 600)

        def _on_init(s, a) -> None:
            if not a.IsSuccess:
                out_holder["err"] = str(a.InitializationException)
                f.Close()
                done.set()
                return
            core = s.CoreWebView2
            sched = TaskScheduler.FromCurrentSynchronizationContext()

            def _on_nav(_s2, _a2) -> None:
                payload_json = json.dumps(sources)
                check_js = (
                    "(function(){"
                    "var srcs=" + payload_json + ";"
                    "var res={};"
                    "Object.keys(srcs).forEach(function(k){"
                    "  try { new Function(srcs[k]); res[k]='OK'; } catch(e) { res[k]=String(e); }"
                    "});"
                    # Also validate convertible URL matching + airspace hide/restore + send-to-convertor using live youtube_lite.js in a minimal DOM harness
                    "var calls=[];"
                    "window.fetch=function(url,opts){"
                    "  var body=opts&&opts.body?JSON.parse(opts.body):null;"
                    "  calls.push({url:String(url),body:body});"
                    "  if(String(url).indexOf('/api/youtube/status')>=0) return Promise.resolve({ok:true,json:function(){return Promise.resolve({desktop_available:true,loaded:false,visible:false,suspended:false,url:'https://www.youtube.com/',title:'YouTube',is_playing:false,background_play:false,estimated_ram_mb:0});}});"
                    "  return Promise.resolve({ok:true,json:function(){return Promise.resolve({ok:true,desktop_available:true,loaded:true,visible:String(url).indexOf('hide')<0,suspended:false});}});"
                    "};"
                    "var sentUrl='';"
                    "window.sendUrlToConvertor=function(u){sentUrl=u;};"
                    "document.body.innerHTML="
                    "'<div id=\"youtubeView\" style=\"width:800px;height:600px;display:flex;flex-direction:column\">'"
                    "+'<button id=\"btnYtPopout\"><span id=\"ytPopoutBtnLabel\">Pop-Out Overlay</span></button>'"
                    "+'<button id=\"btnYtSendToConvertor\" disabled></button>'"
                    "+'<div id=\"youtubeViewportHost\" style=\"width:700px;height:500px\"><div id=\"ytPopoutControlCard\" hidden><span id=\"ytPopoutModeBadge\"></span><input type=\"checkbox\" id=\"ytOverlayGhostToggle\" checked /><input type=\"range\" id=\"ytOverlayOpacityRange\" value=\"95\" /><span id=\"ytOverlayOpacityVal\">95%</span></div></div>'"
                    "+'</div>'"
                    "+'<div id=\"settingsModal\" class=\"modal-overlay\" style=\"position:fixed;inset:0;width:800px;height:600px\" hidden></div>'"
                    "+'<div id=\"ytCustomizeModal\" class=\"modal-overlay\" style=\"position:fixed;inset:0;width:800px;height:600px\" hidden></div>'"
                    "+'<div id=\"userAccountPopover\" style=\"position:fixed;top:46px;right:12px;width:270px;height:260px\" hidden></div>'"
                    "+'<div id=\"quickSearchModal\" class=\"modal-overlay\" style=\"position:fixed;inset:0;width:800px;height:600px\" hidden></div>';"
                    "(new Function(srcs['static/youtube_lite.js']))();"
                    "document.dispatchEvent(new Event('DOMContentLoaded'));"
                    "window.AuraYouTubeLite.onWsStatus({desktop_available:true,loaded:true,visible:true,suspended:false,url:'https://www.youtube.com/watch?v=dQw4w9WgXcQ',title:'Test Clip',channel:'Test Channel',has_video:true,is_liked:true,is_playing:true,can_go_back:true});"
                    "window.AuraYouTubeLite.onEnterTab();"
                    "var showBarOnWatch=window.AuraYouTubeLite.shouldShowBottomBar();"
                    "window.AuraYouTubeLite.onWsStatus({url:'https://www.youtube.com/',has_video:false,is_playing:false});"
                    "var hideBarOnHome=!window.AuraYouTubeLite.shouldShowBottomBar();"
                    "window.AuraYouTubeLite.onWsStatus({url:'https://www.youtube.com/watch?v=dQw4w9WgXcQ',has_video:true,is_playing:true,settings:{yt_bottom_bar_mode:'hidden'}});"
                    "var hideBarWhenModeHidden=!window.AuraYouTubeLite.shouldShowBottomBar();"
                    "window.AuraYouTubeLite.onWsStatus({url:'https://www.youtube.com/watch?v=dQw4w9WgXcQ',has_video:true,is_playing:true,settings:{yt_bottom_bar_mode:'youtube_controls'}});"
                    "var sendBtnDisabledBefore=document.getElementById('btnYtSendToConvertor').disabled;"
                    "document.getElementById('userAccountPopover').hidden=false;"
                    "window.AuraYouTubeLite.checkAirspace();"
                    "var hiddenOnAvatarPop=window.AuraYouTubeLite.getState().tempHiddenByOverlay;"
                    "document.getElementById('userAccountPopover').hidden=true;"
                    "window.AuraYouTubeLite.checkAirspace();"
                    "var restoredAfterAvatarPop=!window.AuraYouTubeLite.getState().tempHiddenByOverlay;"
                    "document.getElementById('settingsModal').hidden=false;"
                    "window.AuraYouTubeLite.checkAirspace();"
                    "var hiddenOnSettings=window.AuraYouTubeLite.getState().tempHiddenByOverlay;"
                    "document.getElementById('settingsModal').hidden=true;"
                    "window.AuraYouTubeLite.checkAirspace();"
                    "var restoredAfterSettings=!window.AuraYouTubeLite.getState().tempHiddenByOverlay;"
                    "document.getElementById('ytCustomizeModal').hidden=false;"
                    "window.AuraYouTubeLite.checkAirspace();"
                    "var hiddenOnCust=window.AuraYouTubeLite.getState().tempHiddenByOverlay;"
                    "document.getElementById('ytCustomizeModal').hidden=true;"
                    "window.AuraYouTubeLite.checkAirspace();"
                    "var restoredAfterCust=!window.AuraYouTubeLite.getState().tempHiddenByOverlay;"
                    "document.getElementById('quickSearchModal').hidden=false;"
                    "window.AuraYouTubeLite.checkAirspace();"
                    "var hiddenOnCtrlK=window.AuraYouTubeLite.getState().tempHiddenByOverlay;"
                    "document.getElementById('quickSearchModal').hidden=true;"
                    "window.AuraYouTubeLite.checkAirspace();"
                    "var restoredAfterCtrlK=!window.AuraYouTubeLite.getState().tempHiddenByOverlay;"
                    # Verify Pop-Out WS event reveals control card AND ignores modal airspace hiding!
                    "window.AuraYouTubeLite.onWsOverlayState({popout_active:true,overlay_locked:true,overlay_opacity:88});"
                    "var popCardShown=!document.getElementById('ytPopoutControlCard').hidden;"
                    "var popBtnLabel=document.getElementById('ytPopoutBtnLabel').textContent;"
                    "document.getElementById('settingsModal').hidden=false;"
                    "window.AuraYouTubeLite.checkAirspace();"
                    "var popIgnoresAirspace=!window.AuraYouTubeLite.getState().tempHiddenByOverlay;"
                    "document.getElementById('settingsModal').hidden=true;"
                    "window.AuraYouTubeLite.onWsOverlayState({popout_active:false,overlay_locked:true,overlay_opacity:88});"
                    "var popCardHiddenAfterDock=document.getElementById('ytPopoutControlCard').hidden;"
                    # Verify Audio Focus Intern: Auto-Pause YT <-> Spotify
                    "var spPausedByFocus=false;"
                    "var spVolMock=0.85;"
                    "window.AuraSpotifyAudioFocus={isPlaying:function(){return !spPausedByFocus;},pause:function(){spPausedByFocus=true;},getVolume:function(){return spVolMock;},setDuckVolume:function(v){spVolMock=v;}};"
                    "window.AuraYouTubeLite.onWsStatus({loaded:true,is_playing:false,settings:{yt_audio_focus_mode:'auto_pause'}});"
                    "window.AuraYouTubeLite.onWsStatus({loaded:true,is_playing:true,settings:{yt_audio_focus_mode:'auto_pause'}});"
                    "var afAutoPausedSpotify=spPausedByFocus;"
                    "document.getElementById('btnYtSendToConvertor').click();"
                    "var hideTempCalls=calls.filter(function(c){return c.url==='/api/youtube/hide'&&c.body&&c.body.temporary===true;}).length;"
                    # Now test real YouTube Skin + Full RO/EN De-Bloat DOM behavior (simulating *.youtube.com host)
                    "var ytScriptOnYt = srcs['injected_yt_perf_script'].replace(\"var host = (window.location && window.location.hostname || '').toLowerCase();\", \"var host = 'www.youtube.com';\");"
                    "document.body.innerHTML="
                    # 1. Masthead & Search Bar (completely hidden under aura-yt-clean so NOXTRIX header is the single search bar)
                    "'<ytd-masthead id=\"ytMasthead\">'"
                    "+'<ytd-topbar-logo-renderer><span id=\"country-code\" class=\"ytd-topbar-logo-renderer\">RO</span></ytd-topbar-logo-renderer>'"
                    "+'<yt-searchbox><input type=\"text\" /><a id=\"kbOld\" class=\"gsst_a\"><span id=\"gs_ok50\"></span></a><button id=\"kbNew\" aria-label=\"Tastatură virtuală\"></button><button id=\"kbClear\" aria-label=\"Șterge căutarea\"></button></yt-searchbox>'"
                    "+'<div id=\"end\"><yt-button-view-model id=\"mCreate\"><button aria-label=\"Creează\">+ Creează</button></yt-button-view-model><div id=\"voice-search-button\">Mic</div></div>'"
                    "+'</ytd-masthead>'"
                    "+'<ytd-page-manager id=\"page-manager\"></ytd-page-manager>'"
                    # 2. Video Player (bloat overlays/buttons vs essential controls + End-Screen + PiP chrome)
                    "+'<div id=\"masthead-container\">Header</div>'"
                    "+'<div id=\"below\">Below</div><div id=\"secondary\">Related</div><div id=\"comments\">Comments</div>'"
                    "+'<div id=\"movie_player\" class=\"html5-video-player\">'"
                    "+'<div id=\"pChromeTop\" class=\"ytp-chrome-top\">Top</div>'"
                    "+'<div id=\"pChromeBottom\" class=\"ytp-chrome-bottom\">Bottom</div>'"
                    "+'<button id=\"pCards\" class=\"ytp-cards-button\"></button>'"
                    "+'<div id=\"pTeaser\" class=\"ytp-cards-teaser\"></div>'"
                    "+'<div id=\"pWatermark\" class=\"iv-branding\"></div>'"
                    "+'<button id=\"pMini\" class=\"ytp-miniplayer-button\"></button>'"
                    "+'<button id=\"pCast\" class=\"ytp-remote-button\"></button>'"
                    "+'<div id=\"pEndCard\" class=\"ytp-ce-element\"></div>'"
                    "+'<div id=\"pEndScreen\" class=\"ytp-endscreen-content\"></div>'"
                    "+'<button id=\"pPlay\" class=\"ytp-play-button\">Play</button>'"
                    "+'<button id=\"pSub\" class=\"ytp-subtitles-button\">CC</button>'"
                    "+'<button id=\"pGear\" class=\"ytp-settings-button\">Setari</button>'"
                    "+'<button id=\"pFs\" class=\"ytp-fullscreen-button\">FS</button>'"
                    "+'</div>'"
                    # 3. Watch Action Bar & Below Video / Description (RO + EN)
                    "+'<div id=\"actions\">'"
                    "+'<yt-button-view-model id=\"bLike\"><button aria-label=\"Îmi place acest videoclip\">Îmi place</button></yt-button-view-model>'"
                    "+'<yt-button-view-model id=\"bShare\"><button aria-label=\"Distribuie\">Distribuie</button></yt-button-view-model>'"
                    "+'<yt-button-view-model id=\"bSave\"><button aria-label=\"Salvează în playlist\">Salvează</button></yt-button-view-model>'"
                    "+'<ytd-download-button-renderer id=\"bDl\"><button aria-label=\"Descarcă\">Descarcă</button></ytd-download-button-renderer>'"
                    "+'<yt-button-view-model id=\"bClip\"><button aria-label=\"Clip\">Clip</button></yt-button-view-model>'"
                    "+'<yt-button-view-model id=\"bThanks\"><button aria-label=\"Mulțumește\">Mulțumește</button></yt-button-view-model>'"
                    "+'<yt-button-view-model id=\"bAsk\"><button aria-label=\"Întreabă\">Întreabă</button></yt-button-view-model>'"
                    "+'<div id=\"sponsor-button\">Alătură-te</div>'"
                    "+'</div>'"
                    "+'<div id=\"expandable-metadata\"><ytd-expandable-metadata-renderer id=\"aiSummaryChip\">Rezumat AI al videoclipului</ytd-expandable-metadata-renderer></div>'"
                    "+'<div id=\"clarify-box\">Info panel</div>'"
                    "+'<ytd-merch-shelf-renderer id=\"sMerch\"></ytd-merch-shelf-renderer>'"
                    "+'<ytd-ticket-shelf-renderer id=\"sTickets\"></ytd-ticket-shelf-renderer>'"
                    "+'<ytd-structured-description-content-renderer>'"
                    "+'<ytd-horizontal-card-list-renderer id=\"descChapters\"><ytd-macro-markers-list-item-renderer>0:00 Intro</ytd-macro-markers-list-item-renderer></ytd-horizontal-card-list-renderer>'"
                    "+'<ytd-horizontal-card-list-renderer id=\"descProducts\"><div class=\"product\">Merch</div></ytd-horizontal-card-list-renderer>'"
                    "+'</ytd-structured-description-content-renderer>'"
                    # 4. Lazy Popups: Account Dropdown, Notifications Bell (must NOT be touched!), Switch Account Sub-Page (must NOT be touched!), and More (...) Popup
                    "+'<ytd-popup-container>'"
                    "+'<ytd-multi-page-menu-renderer id=\"accMenu\">'"
                    "+'<ytd-active-account-header-renderer><div id=\"accName\">Marius</div><a id=\"accViewChan\" href=\"/@marius\">Afișează-ți canalul</a></ytd-active-account-header-renderer>'"
                    "+'<yt-multi-page-menu-section-renderer id=\"accSecMain\">'"
                    "+'<ytd-compact-link-renderer id=\"accGoogle\"><a href=\"https://myaccount.google.com/\">Cont Google</a></ytd-compact-link-renderer>'"
                    "+'<ytd-compact-link-renderer id=\"accSwitch\"><a>Schimbă contul</a></ytd-compact-link-renderer>'"
                    "+'<ytd-compact-link-renderer id=\"accSignOut\"><a href=\"/logout\">Deconectează-te</a></ytd-compact-link-renderer>'"
                    "+'</yt-multi-page-menu-section-renderer>'"
                    "+'<yt-multi-page-menu-section-renderer id=\"accSecEmpty1\">'"
                    "+'<ytd-compact-link-renderer id=\"accStudio\"><a href=\"https://studio.youtube.com/\">YouTube Studio</a></ytd-compact-link-renderer>'"
                    "+'<ytd-compact-link-renderer id=\"accFamily\"><a href=\"https://families.google.com/\">Centru pentru familii</a></ytd-compact-link-renderer>'"
                    "+'<ytd-compact-link-renderer id=\"accPurch\"><a href=\"/paid_memberships\">Achiziții și abonamente</a></ytd-compact-link-renderer>'"
                    "+'</yt-multi-page-menu-section-renderer>'"
                    "+'<yt-multi-page-menu-section-renderer id=\"accSecEmpty2\">'"
                    "+'<ytd-compact-link-renderer id=\"accData\"><a href=\"https://myactivity.google.com/\">Datele tale din YouTube</a></ytd-compact-link-renderer>'"
                    "+'<ytd-toggle-theme-compact-link-renderer id=\"accTheme\">Aspect: tema dispozitivului</ytd-toggle-theme-compact-link-renderer>'"
                    "+'<ytd-compact-link-renderer id=\"accLang\">Limbă de afișare: română</ytd-compact-link-renderer>'"
                    "+'<ytd-compact-link-renderer id=\"accRestr\">Modul restricționat: dezactivat</ytd-compact-link-renderer>'"
                    "+'<ytd-compact-link-renderer id=\"accLoc\">Locație: România</ytd-compact-link-renderer>'"
                    "+'<ytd-compact-link-renderer id=\"accKbd\">Comenzi rapide de la tastatură</ytd-compact-link-renderer>'"
                    "+'</yt-multi-page-menu-section-renderer>'"
                    "+'<yt-multi-page-menu-section-renderer id=\"accSecSettings\">'"
                    "+'<ytd-compact-link-renderer id=\"accSettings\"><a href=\"/account\">Setări</a></ytd-compact-link-renderer>'"
                    "+'</yt-multi-page-menu-section-renderer>'"
                    "+'<yt-multi-page-menu-section-renderer id=\"accSecEmpty3\">'"
                    "+'<ytd-compact-link-renderer id=\"accHelp\">Ajutor</ytd-compact-link-renderer>'"
                    "+'<ytd-compact-link-renderer id=\"accFeedback\">Trimite feedback</ytd-compact-link-renderer>'"
                    "+'</yt-multi-page-menu-section-renderer>'"
                    "+'</ytd-multi-page-menu-renderer>'"
                    "+'<ytd-multi-page-menu-renderer id=\"notifMenu\"><yt-multi-page-menu-section-renderer><ytd-compact-link-renderer id=\"notifItem\">Video nou încărcat</ytd-compact-link-renderer></yt-multi-page-menu-section-renderer></ytd-multi-page-menu-renderer>'"
                    "+'<ytd-menu-popup-renderer id=\"moreMenu\">'"
                    "+'<ytd-menu-service-item-renderer id=\"mmReport\">Raportează</ytd-menu-service-item-renderer>'"
                    "+'<ytd-menu-service-item-renderer id=\"mmClip\">Clip</ytd-menu-service-item-renderer>'"
                    "+'<ytd-menu-service-item-renderer id=\"mmThanks\">Mulțumește</ytd-menu-service-item-renderer>'"
                    "+'<ytd-menu-service-item-download-renderer id=\"mmDl\">Descarcă</ytd-menu-service-item-download-renderer>'"
                    "+'<ytd-menu-service-item-renderer id=\"mmAsk\">Întreabă</ytd-menu-service-item-renderer>'"
                    "+'<ytd-menu-service-item-renderer id=\"mmTranscript\">Afișează transcrierea</ytd-menu-service-item-renderer>'"
                    "+'</ytd-menu-popup-renderer>'"
                    "+'</ytd-popup-container>'"
                    # 5. Home Feed Shelves (Playables, Breaking News, Posts, Shorts vs Normal Video)
                    "+'<ytd-rich-item-renderer id=\"homeNormalVid\">Normal Music Video</ytd-rich-item-renderer>'"
                    "+'<ytd-rich-section-renderer id=\"shelfPlayables\"><span id=\"title\">YouTube Playables</span></ytd-rich-section-renderer>'"
                    "+'<ytd-rich-section-renderer id=\"shelfNews\"><span id=\"title\">Știri de ultimă oră</span></ytd-rich-section-renderer>'"
                    "+'<ytd-rich-item-renderer id=\"homePostWrap\"><ytd-post-renderer>Community Post</ytd-post-renderer></ytd-rich-item-renderer>'"
                    "+'<ytd-reel-shelf-renderer id=\"sShorts\"></ytd-reel-shelf-renderer>'"
                    # 6. Left Guide Drawer & Mini-Guide (hidden automatically by default under aura-yt-clean)
                    "+'<ytd-mini-guide-renderer id=\"ytMiniGuide\"></ytd-mini-guide-renderer>'"
                    "+'<tp-yt-app-drawer id=\"guide\"><div id=\"contentContainer\"><ytd-guide-renderer id=\"ytGuideRenderer\">'"
                    "+'<ytd-guide-section-renderer id=\"gMain\">'"
                    "+'<ytd-guide-entry-renderer id=\"gHome\"><a href=\"/\" title=\"Acasă\">Acasă</a></ytd-guide-entry-renderer>'"
                    "+'<ytd-guide-entry-renderer id=\"gSubs\"><a href=\"/feed/subscriptions\" title=\"Abonamente\">Abonamente</a></ytd-guide-entry-renderer>'"
                    "+'</ytd-guide-section-renderer>'"
                    "+'<ytd-guide-section-renderer id=\"gYou\">'"
                    "+'<ytd-guide-entry-renderer id=\"gHistory\"><a href=\"/feed/history\" title=\"Istoric\">Istoric</a></ytd-guide-entry-renderer>'"
                    "+'<ytd-guide-entry-renderer id=\"gPlaylistMusic\"><a href=\"/playlist?list=PL123\" title=\"Music\">Music</a></ytd-guide-entry-renderer>'"
                    "+'<ytd-guide-entry-renderer id=\"gDownloads\"><a href=\"/feed/downloads\" title=\"Descărcări\">Descărcări</a></ytd-guide-entry-renderer>'"
                    "+'</ytd-guide-section-renderer>'"
                    "+'<ytd-guide-section-renderer id=\"gChannels\">'"
                    "+'<ytd-guide-entry-renderer id=\"gSubChan\"><a href=\"/@musicchannel\" title=\"Music\">Music</a></ytd-guide-entry-renderer>'"
                    "+'</ytd-guide-section-renderer>'"
                    "+'<ytd-guide-section-renderer id=\"gExplore\"><div id=\"guide-section-title\">Explorează</div><ytd-guide-entry-renderer><a title=\"Tendințe\">Tendințe</a></ytd-guide-entry-renderer></ytd-guide-section-renderer>'"
                    "+'<ytd-guide-section-renderer id=\"gMore\"><div id=\"guide-section-title\">Mai multe de la YouTube</div></ytd-guide-section-renderer>'"
                    "+'<ytd-guide-section-renderer id=\"gBottomUtils\">'"
                    "+'<ytd-guide-entry-renderer id=\"gSet\"><a href=\"/account\" title=\"Setări\">Setări</a></ytd-guide-entry-renderer>'"
                    "+'<ytd-guide-entry-renderer id=\"gRep\"><a href=\"/reporthistory\" title=\"Istoric raportări\">Istoric raportări</a></ytd-guide-entry-renderer>'"
                    "+'<ytd-guide-entry-renderer id=\"gHelp\"><a title=\"Ajutor\">Ajutor</a></ytd-guide-entry-renderer>'"
                    "+'<ytd-guide-entry-renderer id=\"gFb\"><a title=\"Trimite feedback\">Trimite feedback</a></ytd-guide-entry-renderer>'"
                    "+'</ytd-guide-section-renderer>'"
                    "+'<div id=\"footer\">Copyright</div>'"
                    "+'</ytd-guide-renderer></div></tp-yt-app-drawer>';"
                    "(new Function(ytScriptOnYt))();"
                    "window.__auraYtApplyConfig({cleanUi:true, auraTheme:true, accentPlayer:true, hideEndscreen:true, hideShorts:false});"
                    "window.__auraYtApplyTheme({accent:'#f59e0b', accent_rgb:'245, 158, 11'});"
                    "var isHidden=function(id){var e=document.getElementById(id);return !e||getComputedStyle(e).display==='none'||e.getAttribute('data-aura-hidden')==='1';};"
                    "var declutter={"
                    "  hasThemeClass:document.documentElement.classList.contains('aura-yt-theme'),"
                    "  hasCleanClass:document.documentElement.classList.contains('aura-yt-clean'),"
                    "  hasEndscreenClass:document.documentElement.classList.contains('aura-yt-hide-endscreen'),"
                    "  liveAccent:document.documentElement.style.getPropertyValue('--aura-accent').trim(),"
                    # Masthead & Search Bar (entire YouTube masthead hidden under aura-yt-clean)
                    "  mastheadContainerHidden:isHidden('masthead-container'),"
                    "  mastheadElHidden:isHidden('ytMasthead'),"
                    "  pageMgrTopZero:getComputedStyle(document.getElementById('page-manager')).marginTop==='0px',"
                    "  pageMgrLeftZero:getComputedStyle(document.getElementById('page-manager')).marginLeft==='0px',"
                    "  guideHiddenByDefault:isHidden('guide')&&isHidden('ytGuideRenderer')&&isHidden('ytMiniGuide'),"
                    "  createHidden:isHidden('mCreate'),"
                    "  micHidden:isHidden('voice-search-button'),"
                    "  kbOldHidden:isHidden('kbOld'),"
                    "  kbNewHidden:isHidden('kbNew'),"
                    # Player Overlays & Controls
                    "  pCardsHidden:isHidden('pCards'),"
                    "  pTeaserHidden:isHidden('pTeaser'),"
                    "  pWatermarkHidden:isHidden('pWatermark'),"
                    "  pMiniHidden:isHidden('pMini'),"
                    "  pCastHidden:isHidden('pCast'),"
                    "  pEndCardHidden:isHidden('pEndCard'),"
                    "  pEndScreenHidden:isHidden('pEndScreen'),"
                    "  pPlayVisible:!isHidden('pPlay'),"
                    "  pSubVisible:!isHidden('pSub'),"
                    "  pGearVisible:!isHidden('pGear'),"
                    "  pFsVisible:!isHidden('pFs'),"
                    # Action Bar & Below Video
                    "  dlHidden:isHidden('bDl'),"
                    "  clipHidden:isHidden('bClip'),"
                    "  thanksHidden:isHidden('bThanks'),"
                    "  askHidden:isHidden('bAsk'),"
                    "  sponsorHidden:isHidden('sponsor-button'),"
                    "  aiChipHidden:isHidden('aiSummaryChip'),"
                    "  clarifyHidden:isHidden('clarify-box'),"
                    "  merchHidden:isHidden('sMerch'),"
                    "  ticketsHidden:isHidden('sTickets'),"
                    "  descProductsHidden:isHidden('descProducts'),"
                    "  descChaptersVisible:!isHidden('descChapters'),"
                    "  likeVisible:!isHidden('bLike'),"
                    "  shareVisible:!isHidden('bShare'),"
                    "  saveVisible:!isHidden('bSave'),"
                    # Account Dropdown + Empty Separators + Notifications Untouched
                    "  accViewChanHidden:isHidden('accViewChan'),"
                    "  accGoogleHidden:isHidden('accGoogle'),"
                    "  accStudioHidden:isHidden('accStudio'),"
                    "  accFamilyHidden:isHidden('accFamily'),"
                    "  accPurchHidden:isHidden('accPurch'),"
                    "  accDataHidden:isHidden('accData'),"
                    "  accThemeHidden:isHidden('accTheme'),"
                    "  accLangHidden:isHidden('accLang'),"
                    "  accRestrHidden:isHidden('accRestr'),"
                    "  accLocHidden:isHidden('accLoc'),"
                    "  accKbdHidden:isHidden('accKbd'),"
                    "  accHelpHidden:isHidden('accHelp'),"
                    "  accFeedbackHidden:isHidden('accFeedback'),"
                    "  accSecEmpty1Hidden:isHidden('accSecEmpty1'),"
                    "  accSecEmpty2Hidden:isHidden('accSecEmpty2'),"
                    "  accSecEmpty3Hidden:isHidden('accSecEmpty3'),"
                    "  accFirstVisibleMarked:document.getElementById('accSecMain').getAttribute('data-aura-first-visible')==='1',"
                    "  accSwitchVisible:!isHidden('accSwitch'),"
                    "  accSignOutVisible:!isHidden('accSignOut'),"
                    "  accSettingsVisible:!isHidden('accSettings'),"
                    "  notifUntouched:!isHidden('notifItem'),"
                    # More (...) Menu
                    "  mmReportHidden:isHidden('mmReport'),"
                    "  mmClipHidden:isHidden('mmClip'),"
                    "  mmThanksHidden:isHidden('mmThanks'),"
                    "  mmDlHidden:isHidden('mmDl'),"
                    "  mmAskHidden:isHidden('mmAsk'),"
                    "  mmTranscriptVisible:!isHidden('mmTranscript'),"
                    # Home Feed Shelves
                    "  playablesHidden:isHidden('shelfPlayables'),"
                    "  newsHidden:isHidden('shelfNews'),"
                    "  postHidden:isHidden('homePostWrap'),"
                    "  normalVidVisible:!isHidden('homeNormalVid'),"
                    "  shortsVisibleInitially:!isHidden('sShorts'),"
                    # Left Guide Drawer
                    "  exploreSecHidden:isHidden('gExplore'),"
                    "  moreSecHidden:isHidden('gMore'),"
                    "  bottomUtilsSecHidden:isHidden('gBottomUtils'),"
                    "  gDownloadsHidden:isHidden('gDownloads'),"
                    "  fbHidden:isHidden('gFb'),"
                    "  footerHidden:isHidden('footer'),"
                    "  homeVisible:!isHidden('gHome'),"
                    "  subsVisible:!isHidden('gSubs'),"
                    "  historyVisible:!isHidden('gHistory'),"
                    "  userPlaylistVisible:!isHidden('gPlaylistMusic'),"
                    "  subChannelVisible:!isHidden('gSubChan')"
                    "};"
                    "window.__auraYtApplyConfig({hideEndscreen:false});"
                    "declutter.endCardRestoredWhenToggledOff=!isHidden('pEndCard');"
                    "window.__auraYtApplyConfig({hideShorts:true});"
                    "declutter.shortsHiddenWhenToggled=isHidden('sShorts');"
                    "window.__auraYtApplyConfig({cleanUi:false});"
                    "declutter.clipRestoredWhenCleanOff=!isHidden('bClip');"
                    "declutter.accGoogleRestoredWhenCleanOff=!isHidden('accGoogle');"
                    # Test PiP Mode + Ghost Locked CSS live transitions (zero reload)
                    "window.__auraYtApplyConfig({cleanUi:true, pipMode:true, pipLocked:true});"
                    "declutter.pipHeaderHidden=isHidden('masthead-container');"
                    "declutter.pipBelowHidden=isHidden('below');"
                    "declutter.pipCommentsHidden=isHidden('comments');"
                    "declutter.pipPlayerFixed=getComputedStyle(document.getElementById('movie_player')).position==='fixed';"
                    "declutter.pipChromeHiddenWhenLocked=isHidden('pChromeTop')&&isHidden('pChromeBottom');"
                    "window.__auraYtApplyConfig({pipMode:true, pipLocked:false});"
                    "declutter.pipChromeRestoredWhenUnlocked=!isHidden('pChromeBottom')&&getComputedStyle(document.getElementById('movie_player')).position==='fixed';"
                    "window.__auraYtApplyConfig({pipMode:false, pipLocked:false});"
                    "declutter.pipRestoredOnDock=!isHidden('comments')&&getComputedStyle(document.getElementById('movie_player')).position!=='fixed';"
                    # Test direct window.__auraYtControl() (seek_fwd +10s, seek_back -10s, seek_to, set_volume, vol_down, mute_toggle, toggle_like)
                    "var mockVid=document.createElement('video'); mockVid.className='html5-main-video'; Object.defineProperty(mockVid,'duration',{value:300}); mockVid.currentTime=50; mockVid.volume=0.8; document.getElementById('movie_player').appendChild(mockVid);"
                    "var likeWrap=document.createElement('like-button-view-model'); var likeB=document.createElement('button'); likeB.setAttribute('aria-pressed','false'); likeB.onclick=function(){this.setAttribute('aria-pressed',this.getAttribute('aria-pressed')==='true'?'false':'true');}; likeWrap.appendChild(likeB); document.body.appendChild(likeWrap);"
                    "var cFwd=window.__auraYtControl('seek_fwd');"
                    "var cBack=window.__auraYtControl('seek_back');"
                    "var cSeekTo=window.__auraYtControl('seek_to', 123.5);"
                    "var cSetVol=window.__auraYtControl('set_volume', 80);"
                    "var cVol=window.__auraYtControl('vol_down');"
                    "var cMute=window.__auraYtControl('mute_toggle');"
                    "var cLikeOn=window.__auraYtControl('toggle_like');"
                    "var cLikeOff=window.__auraYtControl('toggle_like');"
                    "declutter.ctrlSeekOk=(cFwd.ok===true&&cBack.ok===true&&cSeekTo.ok===true&&Math.abs(mockVid.currentTime-123.5)<0.5);"
                    "declutter.ctrlSetVolOk=(cSetVol.ok===true&&cSetVol.volume_percent===80&&cSetVol.muted===false);"
                    "declutter.ctrlVolDownOk=(cVol.ok===true&&cVol.volume_percent===70);"
                    "declutter.ctrlMuteOk=(cMute.ok===true&&cMute.muted===true);"
                    "declutter.ctrlLikeToggleOk=(cLikeOn.ok===true&&cLikeOn.is_liked===true&&cLikeOff.ok===true&&cLikeOff.is_liked===false);"
                    # Test Guide toggle on-demand + In-Page Skeleton Loader + Progress Bar
                    "var gOpenRes=window.__auraYtControl('toggle_guide');"
                    "declutter.guideOpenedOnToggle=(gOpenRes.ok===true&&gOpenRes.guide_open===true&&!isHidden('guide')&&!isHidden('ytGuideRenderer'));"
                    "var gCloseRes=window.__auraYtControl('toggle_guide');"
                    "declutter.guideClosedOnToggle=(gCloseRes.ok===true&&gCloseRes.guide_open===false&&isHidden('guide'));"
                    "window.__auraYtShowLoader('Se încarcă Abonamentele...', true);"
                    "var pBar=document.getElementById('aura-yt-progress-bar');"
                    "var nVeil=document.getElementById('aura-yt-nav-veil');"
                    "var nLbl=document.getElementById('aura-yt-veil-label');"
                    "declutter.loaderShownOnNav=Boolean(pBar&&pBar.classList.contains('active')&&nVeil&&nVeil.classList.contains('visible')&&nLbl&&nLbl.textContent==='Se încarcă Abonamentele...');"
                    "window.__auraYtHideLoader();"
                    "declutter.loaderHiddenAfterNav=Boolean(nVeil&&!nVeil.classList.contains('visible'));"
                    # Verify accounts.google.com guard injects ZERO style or classes!
                    "document.documentElement.className='';"
                    "var s1=document.getElementById('aura-yt-lite-perf-style'); if(s1) s1.remove();"
                    "var s2=document.getElementById('aura-yt-aura-skin-style'); if(s2) s2.remove();"
                    "window.__auraYtLiteInstalled=false;"
                    "var ytScriptOnGoogle = srcs['injected_yt_perf_script'].replace(\"var host = (window.location && window.location.hostname || '').toLowerCase();\", \"var host = 'accounts.google.com';\");"
                    "(new Function(ytScriptOnGoogle))();"
                    "var googleUntouched = !document.getElementById('aura-yt-aura-skin-style') && !document.documentElement.classList.contains('aura-yt-theme');"
                    "return JSON.stringify({syntax:res,sendBtnEnabled:!sendBtnDisabledBefore,showBarOnWatch:showBarOnWatch,hideBarOnHome:hideBarOnHome,hideBarWhenModeHidden:hideBarWhenModeHidden,hiddenOnAvatarPop:hiddenOnAvatarPop,restoredAfterAvatarPop:restoredAfterAvatarPop,hiddenOnSettings:hiddenOnSettings,restoredAfterSettings:restoredAfterSettings,hiddenOnCust:hiddenOnCust,restoredAfterCust:restoredAfterCust,hiddenOnCtrlK:hiddenOnCtrlK,restoredAfterCtrlK:restoredAfterCtrlK,popCardShown:popCardShown,popBtnLabel:popBtnLabel,popIgnoresAirspace:popIgnoresAirspace,popCardHiddenAfterDock:popCardHiddenAfterDock,afAutoPausedSpotify:afAutoPausedSpotify,hideTempCalls:hideTempCalls,sentUrl:sentUrl,declutter:declutter,googleUntouched:googleUntouched});"
                    "})()"
                )
                t = core.ExecuteScriptAsync(check_js)

                def _after(task) -> None:
                    try:
                        out_holder["res"] = json.loads(json.loads(task.Result))
                    except Exception as exc:
                        out_holder["err"] = str(exc)
                    f.Close()
                    done.set()

                t.ContinueWith(Action[Task[String]](_after), sched)

            core.NavigationCompleted += _on_nav
            core.NavigateToString("<!doctype html><html><body></body></html>")

        wv.CoreWebView2InitializationCompleted += _on_init
        f.Controls.Add(wv)
        f.Shown += lambda _s, _a: wv.EnsureCoreWebView2Async(None)
        WinForms.Application.Run(f)

    th = NetThread(ThreadStart(_run))
    th.SetApartmentState(ApartmentState.STA)
    th.IsBackground = True
    th.Start()

    try:
        assert done.wait(timeout=15.0), "Timed out in V8 JS syntax & frontend harness"
        assert "err" not in out_holder, f"V8 harness error: {out_holder.get('err')}"
        res = out_holder["res"]
        assert isinstance(res, dict)
        for k, v in res["syntax"].items():
            assert v == "OK", f"JS syntax error in {k}: {v}"
        assert res["sendBtnEnabled"] is True
        assert res["showBarOnWatch"] is True and res["hideBarOnHome"] is True and res["hideBarWhenModeHidden"] is True
        assert res["hiddenOnAvatarPop"] is True and res["restoredAfterAvatarPop"] is True
        assert res["hiddenOnSettings"] is True and res["restoredAfterSettings"] is True
        assert res["hiddenOnCust"] is True and res["restoredAfterCust"] is True
        assert res["hiddenOnCtrlK"] is True and res["restoredAfterCtrlK"] is True
        assert res["popCardShown"] is True and res["popBtnLabel"] == "Readu"
        assert res["popIgnoresAirspace"] is True and res["popCardHiddenAfterDock"] is True
        assert res["afAutoPausedSpotify"] is True, f"Audio Focus auto_pause failed: {res}"
        assert res["hideTempCalls"] >= 4, f"Expected >=4 temporary hide calls: {res}"
        assert res["sentUrl"] == "https://www.youtube.com/watch?v=dQw4w9WgXcQ"
        dc = res["declutter"]
        assert dc["hasThemeClass"] is True and dc["hasCleanClass"] is True and dc["hasEndscreenClass"] is True
        assert dc["liveAccent"] == "#f59e0b", f"Expected live accent #f59e0b, got {dc}"
        for must_hide in (
            "mastheadContainerHidden", "mastheadElHidden", "pageMgrTopZero", "pageMgrLeftZero", "guideHiddenByDefault",
            "createHidden", "micHidden", "kbOldHidden", "kbNewHidden",
            "pCardsHidden", "pTeaserHidden", "pWatermarkHidden", "pMiniHidden", "pCastHidden",
            "pEndCardHidden", "pEndScreenHidden",
            "dlHidden", "clipHidden", "thanksHidden", "askHidden", "sponsorHidden",
            "aiChipHidden", "clarifyHidden", "merchHidden", "ticketsHidden", "descProductsHidden",
            "accViewChanHidden", "accGoogleHidden", "accStudioHidden", "accFamilyHidden", "accPurchHidden",
            "accDataHidden", "accThemeHidden", "accLangHidden", "accRestrHidden", "accLocHidden",
            "accKbdHidden", "accHelpHidden", "accFeedbackHidden",
            "accSecEmpty1Hidden", "accSecEmpty2Hidden", "accSecEmpty3Hidden", "accFirstVisibleMarked",
            "mmReportHidden", "mmClipHidden", "mmThanksHidden", "mmDlHidden", "mmAskHidden",
            "playablesHidden", "newsHidden", "postHidden",
            "exploreSecHidden", "moreSecHidden", "bottomUtilsSecHidden", "gDownloadsHidden", "fbHidden", "footerHidden",
        ):
            assert dc[must_hide] is True, f"Expected {must_hide}=True in {dc}"
        for must_keep in (
            "pPlayVisible", "pSubVisible", "pGearVisible", "pFsVisible",
            "descChaptersVisible", "likeVisible", "shareVisible", "saveVisible",
            "accSwitchVisible", "accSignOutVisible", "accSettingsVisible", "notifUntouched",
            "mmTranscriptVisible", "normalVidVisible", "shortsVisibleInitially",
            "homeVisible", "subsVisible", "historyVisible", "userPlaylistVisible", "subChannelVisible",
        ):
            assert dc[must_keep] is True, f"Expected {must_keep}=True in {dc}"
        assert dc["endCardRestoredWhenToggledOff"] is True, f"Expected End-Screen restored when hideEndscreen=False: {dc}"
        assert dc["shortsHiddenWhenToggled"] is True, f"Expected Shorts hidden when toggled: {dc}"
        assert dc["clipRestoredWhenCleanOff"] is True, f"Expected Clip restored when cleanUi=False: {dc}"
        assert dc["accGoogleRestoredWhenCleanOff"] is True, f"Expected Account menu restored when cleanUi=False: {dc}"
        assert dc["pipHeaderHidden"] is True and dc["pipBelowHidden"] is True and dc["pipCommentsHidden"] is True
        assert dc["pipPlayerFixed"] is True and dc["pipChromeHiddenWhenLocked"] is True
        assert dc["pipChromeRestoredWhenUnlocked"] is True and dc["pipRestoredOnDock"] is True
        assert dc["ctrlSeekOk"] is True and dc["ctrlSetVolOk"] is True and dc["ctrlVolDownOk"] is True
        assert dc["ctrlMuteOk"] is True and dc["ctrlLikeToggleOk"] is True
        assert dc["guideOpenedOnToggle"] is True and dc["guideClosedOnToggle"] is True
        assert dc["loaderShownOnNav"] is True and dc["loaderHiddenAfterNav"] is True
        assert res["googleUntouched"] is True, "accounts.google.com MUST remain completely untouched!"
        print("PASS: test_edge_v8_js_syntax_and_frontend_flows")
    finally:
        time.sleep(0.25)
        shutil.rmtree(tmp_dir, ignore_errors=True)


if __name__ == "__main__":
    test_ua_hosts_and_perf_script_safety()
    test_youtube_api_routes_and_sqlite_persistence()
    test_frontend_dom_and_wiring_integrity()
    test_real_winforms_child_webview2_lifecycle()
    test_edge_v8_js_syntax_and_frontend_flows()
    print("\nALL YOUTUBE LITE TESTS PASSED!")
