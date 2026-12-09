from __future__ import annotations

import asyncio
import base64
import ctypes
import io
import os
import sys
import time
from ctypes import wintypes
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

import httpx  # noqa: E402
from PIL import Image  # noqa: E402

from app.gaming_hud import (  # noqa: E402
    TOTAL_H,
    TOTAL_W,
    GamingHudOverlay,
    render_hud_card_rgba,
    rgba_image_to_premultiplied_bgra,
)
from app.global_hotkeys import (  # noqa: E402
    DEFAULT_HOTKEYS,
    MOD_ALT,
    MOD_CONTROL,
    MOD_SHIFT,
    GlobalHotkeysManager,
    parse_hotkey_string,
)
from app.smtc_controller import NativeSmtcController  # noqa: E402
from app.webview_memory import apply_webview2_startup_flags  # noqa: E402


def _get_gdi_handle_count() -> int:
    if os.name != "nt":
        return 0
    k32 = ctypes.WinDLL("kernel32", use_last_error=True)
    u32 = ctypes.WinDLL("user32", use_last_error=True)
    k32.GetCurrentProcess.restype = wintypes.HANDLE
    u32.GetGuiResources.argtypes = [wintypes.HANDLE, wintypes.DWORD]
    u32.GetGuiResources.restype = wintypes.DWORD
    return int(u32.GetGuiResources(k32.GetCurrentProcess(), 0))  # GR_GDIOBJECTS = 0


def test_hotkeys_parser_and_conflicts() -> None:
    # 1. Valid parsing & canonical formatting
    m, vk, c = parse_hotkey_string("ctrl+alt+space")
    assert m == (MOD_CONTROL | MOD_ALT) and vk == 0x20 and c == "Ctrl+Alt+Space"

    m, vk, c = parse_hotkey_string("Shift+Ctrl+ArrowRight")
    assert m == (MOD_CONTROL | MOD_SHIFT) and vk == 0x27 and c == "Ctrl+Shift+Right"

    m, vk, c = parse_hotkey_string("Alt+f9")
    assert m == MOD_ALT and vk == 0x78 and c == "Alt+F9"

    m, vk, c = parse_hotkey_string("F12")
    assert m == 0 and vk == 0x7B and c == "F12"

    # 2. Invalid combinations must raise ValueError cleanly
    for bad in ("", "   ", "A", "Space", "Ctrl+", "Ctrl+Alt+UnknownKey999", "Ctrl+A+B"):
        raised = False
        try:
            parse_hotkey_string(bad)
        except ValueError:
            raised = True
        assert raised, f"Expected ValueError for invalid hotkey: {bad!r}"

    # 3. Live Win32 registration + duplicate conflict detection + clean unregister
    hk = GlobalHotkeysManager()
    try:
        test_bindings = dict(DEFAULT_HOTKEYS)
        # Deliberate duplicate: assign like_track the exact same combo as mute_toggle
        test_bindings["like_track"] = test_bindings["mute_toggle"]
        st = hk.start(on_action=lambda _a: None, bindings=test_bindings, enabled=True)
        assert st["like_track"]["conflict"] is True, f"Expected duplicate conflict, got {st['like_track']}"
        if os.name == "nt":
            # At least some high-chord hotkeys should register cleanly unless occupied
            assert isinstance(st["peek_hud"]["registered"], bool)
        hk.unregister_all()
    finally:
        hk.shutdown()

    print("PASS: test_hotkeys_parser_and_conflicts")


def test_gaming_hud_rendering_and_gdi_hygiene() -> None:
    # 1. Render without artwork (fallback logo) + Romanian diacritics + emoji sanitization + very long title
    p1 = {
        "kind": "track",
        "title": "🎵 Melodie Foarte Lungă Cu Diacritice Românești — ĂÂÎȘȚ ăâîșț (Remix Deluxe 2026 Extended Master Edition)",
        "artist": "Artist Român • Formație Lungă de Test",
        "action_text": "▶ Acum redă",
        "badge": "24-BIT",
        "is_playing": True,
        "progress": 0.42,
    }
    img1 = render_hud_card_rgba(p1, art_image=None, scale=1.0)
    assert img1.mode == "RGBA"
    assert img1.size == (TOTAL_W, TOTAL_H), f"Unexpected size {img1.size}"
    bgra1 = rgba_image_to_premultiplied_bgra(img1)
    assert len(bgra1) == TOTAL_W * TOTAL_H * 4

    # 2. Render with synthetic artwork at 1.5x Hi-DPI + volume mode + like mode
    fake_art = Image.new("RGB", (300, 300), (20, 175, 118))
    p_vol = {
        "kind": "volume",
        "title": "Nightcall (Remastered)",
        "artist": "Kavinsky",
        "action_text": "Volum 85%",
        "badge": "VOL 85%",
        "bar_mode": "volume",
        "progress": 0.85,
        "muted": False,
    }
    img_vol = render_hud_card_rgba(p_vol, art_image=fake_art, scale=1.5)
    assert img_vol.mode == "RGBA"
    assert img_vol.size == (int(round(TOTAL_W * 1.5)), int(round(TOTAL_H * 1.5)))

    p_like = {
        "kind": "like",
        "title": "Test Track",
        "artist": "Test Artist",
        "action_text": "Adăugată la Liked Songs",
        "badge": "♥ LIKED",
        "liked": True,
        "is_playing": True,
        "progress": 0.7,
    }
    img_like = render_hud_card_rgba(p_like, art_image=fake_art, scale=1.0)
    assert img_like.size == (TOTAL_W, TOTAL_H)

    # 3. Verify full Win32 layered window pipeline (show_if_eligible -> visible -> auto-hide) + zero GDI leaks
    if os.name == "nt":
        hud = GamingHudOverlay()
        hud.configure(enabled=True, mode="always", position="top-right", duration_ms=1500, opacity=94)
        assert hud.start() is True
        try:
            u32, g32, _, _ = hud._get_apis()
            # 3a. Live show_if_eligible("test") end-to-end check (covers monitor DPI, 64-bit handles, PostMessageW, UpdateLayeredWindow)
            shown = hud.show_if_eligible(p1, trigger="test")
            assert shown is True
            time.sleep(0.35)
            diag_on = hud.get_diagnostics()
            assert diag_on["visible"] is True, f"HUD should be visible during hold: {diag_on}"
            assert diag_on["last_blit_ok"] is True, f"UpdateLayeredWindow failed: {diag_on}"
            assert diag_on["last_error"] == "", f"Unexpected HUD error: {diag_on}"
            assert diag_on["window_rect"] is not None
            l, t, r, b = diag_on["window_rect"]
            assert (r - l) >= 300 and (b - t) >= 80, f"Unexpected HUD rect: {diag_on['window_rect']}"

            # 3b. Measure GDI handles over 20 consecutive blits
            before_gdi = _get_gdi_handle_count()
            for _ in range(20):
                assert hud._blit_layered(u32, g32, hud._hwnd, bgra1, TOTAL_W, TOTAL_H, -2000, -2000, 128) is True
            after_gdi = _get_gdi_handle_count()
            assert after_gdi - before_gdi <= 2, f"Potential GDI handle leak: before={before_gdi}, after={after_gdi}"
            print(f"GDI handle check OK (before={before_gdi}, after={after_gdi}, rect={diag_on['window_rect']})")
        finally:
            hud.shutdown()

    print("PASS: test_gaming_hud_rendering_and_gdi_hygiene")


def test_smtc_and_webview_flags() -> None:
    smtc = NativeSmtcController()
    ok = smtc.initialize(on_command=lambda _a, _v: None, enabled=True)
    st = smtc.get_status()
    assert st["mode"] in ("winrt", "fallback")
    if ok:
        assert st["mode"] == "winrt"
        # Verify official Win32 HWND interop upgrade (ISystemMediaTransportControlsInterop::GetForWindow)
        if os.name == "nt":
            u32 = ctypes.WinDLL("user32", use_last_error=True)
            k32 = ctypes.WinDLL("kernel32", use_last_error=True)
            u32.CreateWindowExW.argtypes = [
                wintypes.DWORD, wintypes.LPCWSTR, wintypes.LPCWSTR, wintypes.DWORD,
                ctypes.c_int, ctypes.c_int, ctypes.c_int, ctypes.c_int,
                wintypes.HWND, wintypes.HMENU, wintypes.HINSTANCE, wintypes.LPVOID,
            ]
            u32.CreateWindowExW.restype = wintypes.HWND
            u32.DestroyWindow.argtypes = [wintypes.HWND]
            u32.DestroyWindow.restype = wintypes.BOOL
            k32.GetModuleHandleW.argtypes = [wintypes.LPCWSTR]
            k32.GetModuleHandleW.restype = wintypes.HINSTANCE
            test_hwnd = u32.CreateWindowExW(
                0, "STATIC", "Aura SMTC Test", 0x00CF0000, 0, 0, 100, 60,
                None, None, k32.GetModuleHandleW(None), None
            )
            assert test_hwnd
            try:
                assert smtc.attach_window(int(test_hwnd)) is True
                time.sleep(0.35)
                st2 = smtc.get_status()
                assert st2["hwnd_bound"] is True and st2["binding"] == "hwnd_interop", f"Expected hwnd_interop: {st2}"
                im = Image.new("RGB", (64, 64), (16, 185, 129))
                buf = io.BytesIO()
                im.save(buf, format="PNG")
                art_uri = "data:image/png;base64," + base64.b64encode(buf.getvalue()).decode()
                smtc.update_state(
                    title="Test Track",
                    artist="Test Artist",
                    album="Test Album",
                    artwork_url_or_path=art_uri,
                    is_playing=True,
                    position_ms=15000,
                    duration_ms=180000,
                )
                time.sleep(0.25)
            finally:
                smtc.shutdown()
                u32.DestroyWindow(test_hwnd)
        else:
            smtc.update_state(title="Test", artist="Artist", is_playing=True, position_ms=1000, duration_ms=180000)
            smtc.shutdown()
    else:
        assert st["mode"] == "fallback"
        smtc.update_state(title="Test", artist="Artist", is_playing=True, position_ms=1000, duration_ms=180000)
        smtc.shutdown()

    # Check WebView2 HardwareMediaKeyHandling flag merge (never duplicates --disable-features)
    orig_env = os.environ.get("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS")
    try:
        os.environ.pop("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS", None)
        apply_webview2_startup_flags(disable_hw_media_keys=False)
        v_no = os.environ.get("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS", "")
        assert "HardwareMediaKeyHandling" not in v_no

        os.environ.pop("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS", None)
        apply_webview2_startup_flags(disable_hw_media_keys=True)
        v_yes = os.environ.get("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS", "")
        assert "HardwareMediaKeyHandling" in v_yes
        assert v_yes.count("--disable-features=") == 1
    finally:
        if orig_env is None:
            os.environ.pop("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS", None)
        else:
            os.environ["WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS"] = orig_env

    print(f"PASS: test_smtc_and_webview_flags (smtc_mode={st['mode']})")


def test_native_api_routes() -> None:
    from app.server import app as fastapi_app, load_native_settings, save_native_settings

    original_settings = load_native_settings()

    async def _run() -> None:
        transport = httpx.ASGITransport(app=fastapi_app)
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
            r_st = await client.get("/api/native/status")
            assert r_st.status_code == 200
            j_st = r_st.json()
            assert j_st["ok"] is True
            assert j_st["smtc_mode"] in ("winrt", "fallback")
            assert isinstance(j_st["hotkeys_status"], dict)

            r_get = await client.get("/api/native/settings")
            assert r_get.status_code == 200
            j_get = r_get.json()
            assert j_get["ok"] is True
            assert "hud_position" in j_get["settings"]
            assert "hotkeys" in j_get["settings"]

            # Save a valid update and verify persistence
            r_post = await client.post(
                "/api/native/settings",
                json={
                    "hud_position": "bottom-left",
                    "hud_duration_ms": 3400,
                    "hud_opacity": 88,
                    "hud_mode": "hotkeys_only",
                },
            )
            assert r_post.status_code == 200
            j_post = r_post.json()
            assert j_post["settings"]["hud_position"] == "bottom-left"
            assert j_post["settings"]["hud_duration_ms"] == 3400
            assert j_post["settings"]["hud_opacity"] == 88
            assert j_post["settings"]["hud_mode"] == "hotkeys_only"

            # Verify media-state route
            r_ms = await client.post(
                "/api/native/media-state",
                json={
                    "title": "Test Song",
                    "artist": "Test Artist",
                    "album": "Test Album",
                    "is_playing": True,
                    "position_ms": 15000,
                    "duration_ms": 210000,
                    "volume": 82,
                    "source": "local",
                    "quality_badge": "FLAC",
                },
            )
            assert r_ms.status_code == 200 and r_ms.json()["ok"] is True

    try:
        asyncio.run(_run())
    finally:
        # Restore user's original settings in SQLite cleanly
        save_native_settings(original_settings)

    print("PASS: test_native_api_routes")


if __name__ == "__main__":
    test_hotkeys_parser_and_conflicts()
    test_gaming_hud_rendering_and_gdi_hygiene()
    test_smtc_and_webview_flags()
    test_native_api_routes()
    print("\nALL NATIVE SMTC + HOTKEYS + GAMING HUD TESTS PASSED!")
