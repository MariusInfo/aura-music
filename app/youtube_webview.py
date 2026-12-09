from __future__ import annotations

import gc
import json
import os
import re
import threading
import time
import webbrowser
from pathlib import Path
from typing import Any, Callable, Optional
from urllib.parse import urlparse

from .paths import RUNTIME_DIR
from .youtube_overlay import (
    OVERLAY_DEFAULT_H,
    OVERLAY_DEFAULT_OPACITY,
    OVERLAY_DEFAULT_W,
    OVERLAY_PRESETS,
    VALID_OVERLAY_CORNERS,
    YouTubeOverlayWindow,
    clamp_overlay_opacity,
    clamp_overlay_size,
)

YOUTUBE_HOME_URL = "https://www.youtube.com/"
YT_PROFILE_DIR = RUNTIME_DIR / "yt_webview_profile"

# Standard clean Windows 11 Microsoft Edge Desktop UA fallback (zero WebView/wv tokens)
_FALLBACK_EDGE_MAJOR = "131"

# Auth / consent domains where we NEVER inject any script/CSS and allow native OAuth/2FA/Passkey popups
_GOOGLE_AUTH_HOSTS = (
    "accounts.google.com",
    "accounts.youtube.com",
    "myaccount.google.com",
    "gds.google.com",
    "consent.google.com",
    "consent.youtube.com",
    "signin.google.com",
    "ogs.google.com",
)

_YT_HOSTS = (
    "youtube.com",
    "www.youtube.com",
    "m.youtube.com",
    "music.youtube.com",
    "youtu.be",
)

# Strict domain whitelist for YouTube session cookie sync (never touches other sites!)
_ALLOWED_YT_COOKIE_DOMAINS = (
    "youtube.com",
    "www.youtube.com",
    "m.youtube.com",
    "music.youtube.com",
    "accounts.youtube.com",
    "consent.youtube.com",
    "google.com",
    "accounts.google.com",
    "consent.google.com",
)

_YT_AUTH_COOKIE_NAMES = {
    "SID",
    "HSID",
    "SSID",
    "APISID",
    "SAPISID",
    "__Secure-1PSID",
    "__Secure-3PSID",
    "__Secure-1PAPISID",
    "__Secure-3PAPISID",
    "__Secure-1PSIDTS",
    "__Secure-3PSIDTS",
    "LOGIN_INFO",
}

_YT_HTTPONLY_COOKIE_NAMES = {
    "SID",
    "HSID",
    "SSID",
    "LOGIN_INFO",
    "NID",
    "__Secure-1PSID",
    "__Secure-3PSID",
    "__Secure-1PSIDTS",
    "__Secure-3PSIDTS",
    "__Secure-1PSIDCC",
    "__Secure-3PSIDCC",
    "__Host-1PLSID",
    "__Host-3PLSID",
    "__Secure-OSID",
    "OSID",
    "LSID",
}


def _is_allowed_yt_cookie_domain(domain: str) -> bool:
    d = (domain or "").strip().lower().lstrip(".")
    if not d:
        return False
    return d in _ALLOWED_YT_COOKIE_DOMAINS


def _normalize_cookie_record(rec: dict[str, Any]) -> Optional[dict[str, Any]]:
    name = str(rec.get("name") or "").strip()
    value = str(rec.get("value") or "")
    domain = str(rec.get("domain") or "").strip().lower()
    if not name or not domain or not _is_allowed_yt_cookie_domain(domain):
        return None
    path = str(rec.get("path") or "/").strip() or "/"
    secure = bool(rec.get("secure", False))
    http_only = bool(rec.get("http_only", rec.get("httpOnly", False)))
    same_site = str(rec.get("same_site", rec.get("sameSite", "")) or "").strip().lower()

    # Enforce RFC / Chromium cookie prefix invariants so CoreWebView2 accepts them cleanly
    if name.startswith("__Host-"):
        secure = True
        path = "/"
        domain = domain.lstrip(".")
    elif name.startswith("__Secure-"):
        secure = True

    if name in _YT_HTTPONLY_COOKIE_NAMES:
        http_only = True

    if not same_site:
        if "3P" in name or name.startswith("__Secure-3P"):
            same_site = "none"
            secure = True
        else:
            same_site = "lax"
    elif same_site in ("no_restriction", "none"):
        same_site = "none"
        secure = True
    elif same_site == "strict":
        same_site = "strict"
    else:
        same_site = "lax"

    try:
        expires = int(float(rec.get("expires", rec.get("expirationDate", 0)) or 0))
    except Exception:
        expires = 0
    if expires < 0:
        expires = 0
    # Clamp far-future timestamps safely within 64-bit .NET DateTime range (year 2038)
    if expires > 2145916800:
        expires = 2145916800

    return {
        "name": name,
        "value": value,
        "domain": domain,
        "path": path,
        "secure": secure,
        "http_only": http_only,
        "same_site": same_site,
        "expires": expires,
    }


def parse_youtube_cookies_text(raw_text: str) -> list[dict[str, Any]]:
    """Parse Netscape cookies.txt (including #HttpOnly_ lines) or Cookie-Editor JSON array.

    Strictly keeps only YouTube & Google session cookies; ignores all other domains.
    """
    text = (raw_text or "").strip()
    if not text:
        return []

    parsed: list[dict[str, Any]] = []

    # 1. JSON array format (e.g., Cookie-Editor / EditThisCookie export)
    if text.startswith("[") or text.startswith("{"):
        try:
            obj = json.loads(text)
            items = obj if isinstance(obj, list) else (obj.get("cookies") if isinstance(obj, dict) else [])
            if isinstance(items, list):
                for it in items:
                    if not isinstance(it, dict):
                        continue
                    norm = _normalize_cookie_record(it)
                    if norm:
                        parsed.append(norm)
                if parsed:
                    return parsed
        except Exception:
            pass

    # 2. Netscape HTTP Cookie File format (7 tab-separated columns; preserves #HttpOnly_ prefix)
    for raw_line in text.splitlines():
        line = raw_line.strip()
        if not line:
            continue
        http_only = False
        if line.startswith("#HttpOnly_"):
            http_only = True
            line = line[len("#HttpOnly_"):]
        elif line.startswith("#"):
            continue
        parts = line.split("\t")
        if len(parts) < 7:
            continue
        dom, _inc_sub, path, sec_str, exp_str, name, value = parts[:7]
        norm = _normalize_cookie_record(
            {
                "name": name,
                "value": value,
                "domain": dom,
                "path": path,
                "secure": sec_str.strip().upper() == "TRUE",
                "http_only": http_only,
                "expires": exp_str,
            }
        )
        if norm:
            parsed.append(norm)

    return parsed


def detect_installed_browsers() -> list[dict[str, Any]]:
    """Detect installed desktop browsers by checking standard user profile directories (read-only)."""
    local_app = Path(os.environ.get("LOCALAPPDATA") or (Path.home() / "AppData" / "Local"))
    roaming_app = Path(os.environ.get("APPDATA") or (Path.home() / "AppData" / "Roaming"))
    candidates = [
        {
            "id": "firefox",
            "label": "Mozilla Firefox",
            "direct_friendly": True,
            "paths": [roaming_app / "Mozilla" / "Firefox" / "Profiles"],
        },
        {
            "id": "chrome",
            "label": "Google Chrome",
            "direct_friendly": False,
            "paths": [local_app / "Google" / "Chrome" / "User Data"],
        },
        {
            "id": "edge",
            "label": "Microsoft Edge",
            "direct_friendly": False,
            "paths": [local_app / "Microsoft" / "Edge" / "User Data"],
        },
        {
            "id": "brave",
            "label": "Brave",
            "direct_friendly": False,
            "paths": [local_app / "BraveSoftware" / "Brave-Browser" / "User Data"],
        },
        {
            "id": "opera",
            "label": "Opera",
            "direct_friendly": True,
            "paths": [
                roaming_app / "Opera Software" / "Opera Stable",
                roaming_app / "Opera Software" / "Opera GX Stable",
            ],
        },
        {
            "id": "vivaldi",
            "label": "Vivaldi",
            "direct_friendly": True,
            "paths": [local_app / "Vivaldi" / "User Data"],
        },
    ]
    out: list[dict[str, Any]] = []
    for item in candidates:
        installed = any(p.exists() for p in item["paths"])
        out.append(
            {
                "id": item["id"],
                "label": item["label"],
                "installed": installed,
                "direct_friendly": item["direct_friendly"],
            }
        )
    return out


def extract_youtube_cookies_from_browser(browser_name: str) -> dict[str, Any]:
    """Read strictly YouTube/Google cookies from a user-selected personal browser via yt-dlp's standard API.

    Never bypasses OS/browser security protections (e.g. Chrome/Edge App-Bound Encryption).
    Returns clear structured feedback when a browser restricts direct cookie access.
    """
    br = (browser_name or "").strip().lower()
    allowed = {"firefox", "chrome", "edge", "brave", "opera", "vivaldi", "chromium"}
    if br not in allowed:
        return {"ok": False, "reason": "invalid_browser", "detail": f"Browser nesuportat: {browser_name}", "cookies": []}

    try:
        from yt_dlp.cookies import extract_cookies_from_browser

        jar = extract_cookies_from_browser(br)
    except Exception as exc:
        msg = str(exc or "")
        low = msg.lower()
        if "dpapi" in low or "decrypt" in low or "app-bound" in low or "v20" in low:
            return {
                "ok": False,
                "reason": "app_bound_encryption",
                "detail": (
                    f"{br.title()} protejează cookie-urile cu Windows App-Bound Encryption. "
                    "Folosește varianta instant „Copiază & Lipește din Browser” de mai jos (fără parolă, 100% compatibil)."
                ),
                "cookies": [],
            }
        if "could not copy" in low or "database is locked" in low or "permission" in low or "being used" in low:
            return {
                "ok": False,
                "reason": "db_locked",
                "detail": (
                    f"Baza de date de cookie-uri din {br.title()} este blocată cât browserul e deschis. "
                    f"Închide temporar {br.title()} și reîncearcă, sau folosește varianta instant „Copiază & Lipește din Browser”."
                ),
                "cookies": [],
            }
        if "could not find" in low or "not found" in low or "no such" in low:
            return {
                "ok": False,
                "reason": "not_found",
                "detail": f"Nu a fost găsit un profil {br.title()} instalat pe acest PC.",
                "cookies": [],
            }
        return {"ok": False, "reason": "extract_error", "detail": msg or f"Nu s-au putut citi cookie-urile din {br.title()}.", "cookies": []}

    cookies: list[dict[str, Any]] = []
    has_auth = False
    for c in jar:
        dom = str(getattr(c, "domain", "") or "")
        if not _is_allowed_yt_cookie_domain(dom):
            continue
        rest = getattr(c, "_rest", {}) or {}
        http_only = any(str(k).lower() == "httponly" for k in rest.keys())
        norm = _normalize_cookie_record(
            {
                "name": getattr(c, "name", ""),
                "value": getattr(c, "value", ""),
                "domain": dom,
                "path": getattr(c, "path", "/") or "/",
                "secure": bool(getattr(c, "secure", False)),
                "http_only": http_only,
                "expires": getattr(c, "expires", 0) or 0,
            }
        )
        if norm:
            cookies.append(norm)
            if norm["name"] in _YT_AUTH_COOKIE_NAMES:
                has_auth = True

    if not cookies or not has_auth:
        return {
            "ok": False,
            "reason": "not_logged_in",
            "detail": (
                f"Nu a fost găsită o sesiune Google/YouTube logată în {br.title()}. "
                "Asigură-te că ești autentificat pe youtube.com în acel browser sau folosește varianta „Copiază & Lipește”."
            ),
            "cookies": cookies,
        }

    return {"ok": True, "cookies": cookies, "count": len(cookies), "has_auth": has_auth}

DEFAULT_YOUTUBE_SETTINGS: dict[str, Any] = {
    "yt_background_play": False,
    "yt_disable_ambient_mode": True,
    "yt_disable_hover_preview": True,
    "yt_auto_unload_minutes": 15,
    "yt_aura_theme": True,
    "yt_accent_player": True,
    "yt_clean_ui": True,
    "yt_hide_shorts": False,
    "yt_hide_endscreen": True,
    "yt_compact_header": True,
    "yt_cinema_compact": False,
    "yt_audio_focus_mode": "auto_pause",  # auto_pause | ducking | off
    "yt_bottom_bar_mode": "youtube_controls",  # youtube_controls | hidden
    "yt_overlay_auto_lock": True,
    "yt_overlay_locked": True,
    "yt_overlay_opacity": OVERLAY_DEFAULT_OPACITY,
    "yt_overlay_width": OVERLAY_DEFAULT_W,
    "yt_overlay_height": OVERLAY_DEFAULT_H,
    "yt_overlay_x": None,
    "yt_overlay_y": None,
}

VALID_AUDIO_FOCUS_MODES = ("auto_pause", "ducking", "off")
VALID_BOTTOM_BAR_MODES = ("youtube_controls", "hidden")


def build_youtube_eco_browser_args(disable_hw_media_keys: bool = False) -> str:
    """Build safe Chromium Eco-RAM flags for YouTube Lite's dedicated UserDataFolder.

    Preserves HW GPU video decode and Google Sign-In / 2FA / Passkeys while preventing
    long-session YouTube RAM bloat (JS heap cap, 50MB disk/media cache, 2 renderers, no BFCache).
    """
    features = "ElasticOverscroll,Translate,OptimizationHints,MediaRouter,BackForwardCache"
    if disable_hw_media_keys:
        features = f"HardwareMediaKeyHandling,{features}"
    return (
        "--js-flags=--max-old-space-size=256 "
        "--disk-cache-size=52428800 "
        "--media-cache-size=52428800 "
        "--renderer-process-limit=2 "
        "--num-raster-threads=1 "
        "--disable-background-networking "
        f"--disable-features={features}"
    )


def extract_youtube_video_id(url: str) -> str:
    raw = (url or "").strip()
    if not raw:
        return ""
    m = re.search(r"(?:[?&]v=|/shorts/|/live/|youtu\.be/)([A-Za-z0-9_-]{11})", raw)
    return m.group(1) if m else ""


def youtube_thumbnail_for_id(video_id: str) -> str:
    vid = (video_id or "").strip()
    if not vid:
        return ""
    return f"https://i.ytimg.com/vi/{vid}/hqdefault.jpg"

DEFAULT_YOUTUBE_THEME: dict[str, str] = {
    "bg_base": "#050608",
    "bg_surface": "#0c0f15",
    "bg_elevated": "#131720",
    "border": "rgba(255, 255, 255, 0.06)",
    "accent": "#10b981",
    "accent_rgb": "16, 185, 129",
    "accent_2": "#34d399",
    "accent_2_rgb": "52, 211, 153",
    "text_primary": "#f1f5f9",
    "text_secondary": "#94a3b8",
    "text_muted": "#64748b",
    "theme_id": "reactive",
}

_SAFE_CSS_COLOR_RE = re.compile(
    r"^(#[0-9a-fA-F]{3,8}|rgba?\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}(\s*,\s*(0|1|0?\.\d+))?\s*\))$"
)
_SAFE_RGB_TRIPLET_RE = re.compile(r"^\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}$")


def _sanitize_css_color(val: Any, fallback: str) -> str:
    s = str(val or "").strip()
    if s and _SAFE_CSS_COLOR_RE.match(s):
        return s
    return fallback


def _sanitize_rgb_triplet(val: Any, fallback: str) -> str:
    s = str(val or "").strip()
    if s and _SAFE_RGB_TRIPLET_RE.match(s):
        parts = [str(max(0, min(255, int(p.strip())))) for p in s.split(",")]
        return ", ".join(parts)
    return fallback


def normalize_youtube_theme(raw: Optional[dict[str, Any]] = None) -> dict[str, str]:
    out = dict(DEFAULT_YOUTUBE_THEME)
    if not isinstance(raw, dict):
        return out
    for key in ("bg_base", "bg_surface", "bg_elevated", "border", "accent", "accent_2", "text_primary", "text_secondary", "text_muted"):
        if key in raw and raw[key] is not None:
            out[key] = _sanitize_css_color(raw[key], out[key])
    for key in ("accent_rgb", "accent_2_rgb"):
        if key in raw and raw[key] is not None:
            out[key] = _sanitize_rgb_triplet(raw[key], out[key])
    if "theme_id" in raw and raw["theme_id"] is not None:
        tid = re.sub(r"[^a-zA-Z0-9_-]", "", str(raw["theme_id"]))[:40]
        if tid:
            out["theme_id"] = tid
    return out


def normalize_youtube_settings(raw: Optional[dict[str, Any]] = None) -> dict[str, Any]:
    out = dict(DEFAULT_YOUTUBE_SETTINGS)
    if not isinstance(raw, dict):
        return out
    for bkey in (
        "yt_background_play",
        "yt_disable_ambient_mode",
        "yt_disable_hover_preview",
        "yt_aura_theme",
        "yt_accent_player",
        "yt_clean_ui",
        "yt_hide_shorts",
        "yt_hide_endscreen",
        "yt_compact_header",
        "yt_cinema_compact",
        "yt_overlay_auto_lock",
        "yt_overlay_locked",
    ):
        if bkey in raw and raw[bkey] is not None:
            out[bkey] = bool(raw[bkey])
    if "yt_audio_focus_mode" in raw and raw["yt_audio_focus_mode"] is not None:
        fm = str(raw["yt_audio_focus_mode"]).strip().lower()
        if fm in VALID_AUDIO_FOCUS_MODES:
            out["yt_audio_focus_mode"] = fm
    if "yt_bottom_bar_mode" in raw and raw["yt_bottom_bar_mode"] is not None:
        bm = str(raw["yt_bottom_bar_mode"]).strip().lower()
        if bm in VALID_BOTTOM_BAR_MODES:
            out["yt_bottom_bar_mode"] = bm
    if "yt_auto_unload_minutes" in raw and raw["yt_auto_unload_minutes"] is not None:
        try:
            mins = int(raw["yt_auto_unload_minutes"])
        except Exception:
            mins = DEFAULT_YOUTUBE_SETTINGS["yt_auto_unload_minutes"]
        out["yt_auto_unload_minutes"] = max(0, min(240, mins))
    if "yt_overlay_opacity" in raw and raw["yt_overlay_opacity"] is not None:
        out["yt_overlay_opacity"] = clamp_overlay_opacity(raw["yt_overlay_opacity"])
    if "yt_overlay_width" in raw or "yt_overlay_height" in raw:
        w, h = clamp_overlay_size(
            raw.get("yt_overlay_width", out["yt_overlay_width"]),
            raw.get("yt_overlay_height", out["yt_overlay_height"]),
        )
        out["yt_overlay_width"] = w
        out["yt_overlay_height"] = h
    for ckey in ("yt_overlay_x", "yt_overlay_y"):
        if ckey in raw:
            val = raw[ckey]
            if val is None:
                out[ckey] = None
            else:
                try:
                    out[ckey] = int(round(float(val)))
                except Exception:
                    out[ckey] = None
    return out


def _is_google_auth_host(host: str) -> bool:
    h = (host or "").strip().lower()
    if not h:
        return False
    for ah in _GOOGLE_AUTH_HOSTS:
        if h == ah or h.endswith("." + ah):
            return True
    return False


def _is_youtube_host(host: str) -> bool:
    h = (host or "").strip().lower()
    if not h:
        return False
    for yh in _YT_HOSTS:
        if h == yh or h.endswith("." + yh):
            return True
    return False


def _build_clean_edge_desktop_ua(existing_ua: str = "", browser_version: str = "") -> str:
    """Return a clean Windows 11 Microsoft Edge Desktop User-Agent with zero WebView/wv tokens."""
    ua = (existing_ua or "").strip()
    if ua:
        # Remove any WebView / wv tokens if a runtime ever appended them
        cleaned = re.sub(r"\s*;?\s*\bwv\b", "", ua, flags=re.IGNORECASE)
        cleaned = re.sub(r"\s*WebView2?(/[^\s]+)?", "", cleaned, flags=re.IGNORECASE)
        cleaned = re.sub(r"\s{2,}", " ", cleaned).strip()
        if "Windows NT 10.0" in cleaned and "Edg/" in cleaned and "Chrome/" in cleaned:
            return cleaned

    major = _FALLBACK_EDGE_MAJOR
    m = re.search(r"\b(\d{2,3})\.\d+", browser_version or "")
    if m:
        major = m.group(1)
    return (
        f"Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
        f"AppleWebKit/537.36 (KHTML, like Gecko) "
        f"Chrome/{major}.0.0.0 Safari/537.36 Edg/{major}.0.0.0"
    )


def _build_youtube_lite_script(
    disable_ambient: bool = True,
    disable_hover: bool = True,
    aura_theme: bool = True,
    accent_player: bool = True,
    clean_ui: bool = True,
    hide_shorts: bool = False,
    hide_endscreen: bool = True,
    compact_header: bool = True,
    theme: Optional[dict[str, str]] = None,
    pip_mode: bool = False,
    pip_locked: bool = False,
    cinema_compact: bool = False,
) -> str:
    """Build the YouTube Lite Performance, Dynamic Aura Skin, Full De-Bloat, Cinema Compact & PiP Overlay script.

    Strictly active ONLY on top-level *.youtube.com pages:
    - Zero adblocking (100% YouTube Premium-safe, preserves native playback & HW GPU decode)
    - Zero execution on Google authentication domains (accounts.google.com, myaccount.google.com, etc.)
    - Zero heavy backdrop-filter / animations (Eco-GPU compliant)
    - Live class + CSS-variable updates via window.__auraYtApplyConfig & window.__auraYtApplyTheme (no reload)
    """
    cfg_json = json.dumps(
        {
            "disableAmbientMode": bool(disable_ambient),
            "disableHoverPreview": bool(disable_hover),
            "auraTheme": bool(aura_theme),
            "accentPlayer": bool(accent_player),
            "cleanUi": bool(clean_ui),
            "hideShorts": bool(hide_shorts),
            "hideEndscreen": bool(hide_endscreen),
            "compactHeader": bool(compact_header),
            "cinemaCompact": bool(cinema_compact),
            "pipMode": bool(pip_mode),
            "pipLocked": bool(pip_locked),
        }
    )
    theme_json = json.dumps(normalize_youtube_theme(theme))
    return f"""
(function () {{
  'use strict';
  try {{
    var host = (window.location && window.location.hostname || '').toLowerCase();
    // Never run on Google Sign-In / account / 2FA / Passkey domains
    if (
      host === 'accounts.google.com' || host.endsWith('.accounts.google.com') ||
      host === 'myaccount.google.com' || host === 'gds.google.com' ||
      host === 'accounts.youtube.com' || host === 'consent.youtube.com' ||
      host === 'google.com' || host.endsWith('.google.com')
    ) {{
      return;
    }}
    // Strictly activate ONLY on top-level *.youtube.com pages
    if (host !== 'youtube.com' && !host.endsWith('.youtube.com')) {{
      return;
    }}
    if (window.top !== window.self) {{
      return;
    }}
  }} catch (_) {{
    return;
  }}

  if (window.__auraYtLiteInstalled) {{
    if (typeof window.__auraYtApplyTheme === 'function') {{
      window.__auraYtApplyTheme({theme_json});
    }}
    if (typeof window.__auraYtApplyConfig === 'function') {{
      window.__auraYtApplyConfig({cfg_json});
    }}
    return;
  }}
  window.__auraYtLiteInstalled = true;

  var cfg = {cfg_json};
  var activeTheme = {theme_json};
  var PERF_STYLE_ID = 'aura-yt-lite-perf-style';
  var SKIN_STYLE_ID = 'aura-yt-aura-skin-style';

  function buildPerfCss() {{
    var parts = [
      // Avoid expensive compositor backdrop-filter layers on YouTube chrome
      'ytd-masthead, #masthead-container, #frosted-glass.ytd-app, tp-yt-app-header, ytd-mini-guide-renderer, tp-yt-app-drawer #contentContainer {{ backdrop-filter: none !important; -webkit-backdrop-filter: none !important; }}',
    ];
    if (cfg.disableAmbientMode) {{
      // Stop YouTube Ambient Mode canvas blur/glow (saves ~10-20% GPU)
      parts.push(
        '#cinematics, #cinematics-container, #cinematics.ytd-watch-flexy, ' +
        '.ytp-ambient-mode-canvas, canvas.ytp-ambient-canvas, ytd-watch-flexy #cinematics-canvas {{ ' +
        'display: none !important; visibility: hidden !important; opacity: 0 !important; pointer-events: none !important; }}'
      );
    }}
    if (cfg.disableHoverPreview) {{
      // Prevent inline hover autoplay previews & animated thumbnails from spinning up extra decoders/RAM
      parts.push(
        'ytd-video-preview, #video-preview, #video-preview-container, ' +
        'ytd-thumbnail-overlay-loading-preview-renderer, ytd-moving-thumbnail-renderer, ' +
        'ytd-thumbnail-overlay-moving-thumbnail-renderer, #mouseover-overlay, #hover-overlays {{ ' +
        'display: none !important; visibility: hidden !important; pointer-events: none !important; }}'
      );
    }}
    return parts.join('\\n');
  }}

  function buildSkinAndCleanCss() {{
    return [
      /* ================================================================
         1. DYNAMIC AURA SKIN (Controlled by html.aura-yt-theme)
         ================================================================ */
      'html.aura-yt-theme {{ color-scheme: dark !important; background-color: var(--aura-bg) !important; }}',
      'html.aura-yt-theme, html.aura-yt-theme[dark], html.aura-yt-theme :root, html.aura-yt-theme ytd-app, html.aura-yt-theme body {{ ' +
        '--yt-spec-base-background: var(--aura-bg) !important; ' +
        '--yt-spec-general-background-a: var(--aura-bg) !important; ' +
        '--yt-spec-general-background-b: var(--aura-bg) !important; ' +
        '--yt-spec-general-background-c: var(--aura-surface) !important; ' +
        '--yt-spec-raised-background: var(--aura-surface) !important; ' +
        '--yt-spec-menu-background: var(--aura-surface) !important; ' +
        '--yt-spec-brand-background-primary: var(--aura-surface) !important; ' +
        '--yt-spec-brand-background-solid: var(--aura-bg) !important; ' +
        '--yt-spec-additive-background: rgba(255, 255, 255, 0.065) !important; ' +
        '--yt-spec-badge-chip-background: var(--aura-elevated) !important; ' +
        '--yt-spec-10-percent-layer: rgba(var(--aura-accent-rgb), 0.16) !important; ' +
        '--yt-spec-outline: rgba(var(--aura-accent-rgb), 0.22) !important; ' +
        '--yt-spec-call-to-action: var(--aura-accent) !important; ' +
        '--yt-spec-call-to-action-inverse: var(--aura-bg) !important; ' +
        '--yt-spec-text-primary: var(--aura-txt) !important; ' +
        '--yt-spec-text-secondary: var(--aura-txt-sec) !important; ' +
        '--yt-spec-text-disabled: var(--aura-txt-muted) !important; ' +
        '--yt-spec-icon-active-other: var(--aura-accent-2) !important; ' +
        '--yt-spec-themed-blue: var(--aura-accent-2) !important; ' +
        'background-color: var(--aura-bg) !important; ' +
      '}}',
      'html.aura-yt-theme ytd-app, html.aura-yt-theme #page-manager, html.aura-yt-theme ytd-watch-flexy, html.aura-yt-theme #columns, html.aura-yt-theme ytd-browse, html.aura-yt-theme ytd-two-column-browse-results-renderer, html.aura-yt-theme #primary.ytd-watch-flexy, html.aura-yt-theme #secondary.ytd-watch-flexy {{ ' +
        'background: var(--aura-bg) !important; ' +
      '}}',

      /* Slim Obsidian/Accent Scrollbar (eliminates Windows scrollbar arrows completely in Chromium 121+) */
      'html.aura-yt-theme, html.aura-yt-theme body {{ scrollbar-width: thin !important; scrollbar-color: rgba(var(--aura-accent-rgb), 0.34) var(--aura-bg) !important; }}',
      'html.aura-yt-theme::-webkit-scrollbar, html.aura-yt-theme ::-webkit-scrollbar {{ width: 7px !important; height: 7px !important; background: var(--aura-bg) !important; }}',
      'html.aura-yt-theme::-webkit-scrollbar-track, html.aura-yt-theme ::-webkit-scrollbar-track {{ background: var(--aura-bg) !important; }}',
      'html.aura-yt-theme::-webkit-scrollbar-thumb, html.aura-yt-theme ::-webkit-scrollbar-thumb {{ background: rgba(var(--aura-accent-rgb), 0.30) !important; border-radius: 999px !important; border: 1px solid var(--aura-bg) !important; }}',
      'html.aura-yt-theme::-webkit-scrollbar-thumb:hover, html.aura-yt-theme ::-webkit-scrollbar-thumb:hover {{ background: var(--aura-accent) !important; }}',
      'html.aura-yt-theme::-webkit-scrollbar-button, html.aura-yt-theme ::-webkit-scrollbar-button {{ display: none !important; width: 0 !important; height: 0 !important; }}',
      'html.aura-yt-theme::-webkit-scrollbar-corner, html.aura-yt-theme ::-webkit-scrollbar-corner {{ background: var(--aura-bg) !important; }}',

      /* Seamless Obsidian Masthead & Ctrl+K-Style Rounded Search Bar */
      'html.aura-yt-theme #masthead-container.ytd-app, html.aura-yt-theme ytd-masthead, html.aura-yt-theme #background.ytd-masthead, html.aura-yt-theme #frosted-glass.ytd-app {{ ' +
        'background: var(--aura-bg) !important; box-shadow: none !important; border-bottom: 1px solid rgba(255, 255, 255, 0.05) !important; ' +
      '}}',
      'html.aura-yt-theme #container.ytd-searchbox, html.aura-yt-theme .ytSearchboxComponentInputBox {{ ' +
        'background: var(--aura-surface) !important; border: 1px solid rgba(255, 255, 255, 0.09) !important; border-radius: 999px 0 0 999px !important; box-shadow: none !important; color: var(--aura-txt) !important; ' +
      '}}',
      'html.aura-yt-theme #container.ytd-searchbox:focus-within, html.aura-yt-theme .ytSearchboxComponentInputBox:focus-within, html.aura-yt-theme .ytSearchboxComponentInputBoxHasFocus {{ ' +
        'border-color: var(--aura-accent) !important; box-shadow: 0 0 0 1px rgba(var(--aura-accent-rgb), 0.35) !important; ' +
      '}}',
      'html.aura-yt-theme #search-icon-legacy.ytd-searchbox, html.aura-yt-theme .ytSearchboxComponentSearchButton {{ ' +
        'background: var(--aura-elevated) !important; border: 1px solid rgba(255, 255, 255, 0.09) !important; border-left: none !important; border-radius: 0 999px 999px 0 !important; color: var(--aura-txt-sec) !important; ' +
      '}}',
      'html.aura-yt-theme #search-icon-legacy.ytd-searchbox:hover, html.aura-yt-theme .ytSearchboxComponentSearchButton:hover {{ ' +
        'color: var(--aura-accent-2) !important; border-color: rgba(var(--aura-accent-rgb), 0.45) !important; ' +
      '}}',
      'html.aura-yt-theme .ytSuggestionComponentSuggestion, html.aura-yt-theme .ytSearchboxComponentSuggestionsContainer, html.aura-yt-theme .sbsb_a {{ ' +
        'background: var(--aura-surface) !important; color: var(--aura-txt) !important; ' +
      '}}',

      /* Sidebar / Guide / Mini-Guide */
      'html.aura-yt-theme #guide-content.ytd-app, html.aura-yt-theme ytd-guide-renderer, html.aura-yt-theme ytd-mini-guide-renderer, html.aura-yt-theme ytd-mini-guide-entry-renderer, html.aura-yt-theme tp-yt-app-drawer #contentContainer {{ ' +
        'background: var(--aura-bg) !important; ' +
      '}}',
      'html.aura-yt-theme ytd-mini-guide-renderer, html.aura-yt-theme #guide-content.ytd-app {{ ' +
        'border-right: 1px solid rgba(255, 255, 255, 0.05) !important; ' +
      '}}',
      'html.aura-yt-theme ytd-guide-entry-renderer[active] tp-yt-paper-item, html.aura-yt-theme ytd-mini-guide-entry-renderer[active] {{ ' +
        'background: rgba(var(--aura-accent-rgb), 0.16) !important; color: var(--aura-accent-2) !important; border-radius: 10px !important; ' +
      '}}',

      /* Filter Chips (Active chip uses Aura Accent instead of harsh solid white) */
      'html.aura-yt-theme #chips-wrapper.ytd-feed-filter-chip-bar-renderer, html.aura-yt-theme ytd-feed-filter-chip-bar-renderer, html.aura-yt-theme #left-arrow-button.ytd-feed-filter-chip-bar-renderer, html.aura-yt-theme #right-arrow-button.ytd-feed-filter-chip-bar-renderer, html.aura-yt-theme #left-arrow.ytd-feed-filter-chip-bar-renderer::after, html.aura-yt-theme #right-arrow.ytd-feed-filter-chip-bar-renderer::before {{ ' +
        'background: var(--aura-bg) !important; border-color: transparent !important; ' +
      '}}',
      'html.aura-yt-theme yt-chip-cloud-chip-renderer[chip-style="STYLE_DEFAULT"], html.aura-yt-theme yt-chip-cloud-chip-renderer[chip-style="STYLE_HOME_FILTER"] {{ ' +
        'background: var(--aura-surface) !important; border: 1px solid rgba(255, 255, 255, 0.07) !important; color: var(--aura-txt-sec) !important; border-radius: 9px !important; ' +
      '}}',
      'html.aura-yt-theme yt-chip-cloud-chip-renderer[selected], html.aura-yt-theme yt-chip-cloud-chip-renderer[selected] #chip-container, html.aura-yt-theme .ytChipShapeActive {{ ' +
        'background: rgba(var(--aura-accent-rgb), 0.22) !important; color: var(--aura-accent-2) !important; border: 1px solid rgba(var(--aura-accent-rgb), 0.52) !important; font-weight: 600 !important; ' +
      '}}',

      /* Consistent 12px Rounded Corners & Accent Hover Border on Video Cards & Player */
      'html.aura-yt-theme ytd-watch-flexy:not([fullscreen]) #ytd-player.ytd-watch-flexy, html.aura-yt-theme ytd-watch-flexy:not([fullscreen]) .html5-video-player {{ ' +
        'border-radius: 12px !important; overflow: hidden !important; ' +
      '}}',
      'html.aura-yt-theme .html5-video-player.ytp-fullscreen {{ border-radius: 0 !important; }}',
      'html.aura-yt-theme ytd-thumbnail a#thumbnail, html.aura-yt-theme ytd-thumbnail, html.aura-yt-theme yt-thumbnail-view-model, html.aura-yt-theme .ytThumbnailViewModelImage {{ ' +
        'border-radius: 12px !important; overflow: hidden !important; ' +
      '}}',
      'html.aura-yt-theme ytd-rich-item-renderer:hover ytd-thumbnail, html.aura-yt-theme ytd-compact-video-renderer:hover ytd-thumbnail, html.aura-yt-theme ytd-video-renderer:hover ytd-thumbnail, html.aura-yt-theme yt-lockup-view-model:hover yt-thumbnail-view-model {{ ' +
        'box-shadow: 0 0 0 1.5px rgba(var(--aura-accent-rgb), 0.58) !important; ' +
      '}}',
      'html.aura-yt-theme #description.ytd-watch-metadata, html.aura-yt-theme ytd-watch-metadata #description-inner, html.aura-yt-theme ytd-playlist-panel-renderer #container.ytd-playlist-panel-renderer {{ ' +
        'background: var(--aura-surface) !important; border: 1px solid rgba(255, 255, 255, 0.07) !important; border-radius: 12px !important; ' +
      '}}',
      'html.aura-yt-theme ytd-menu-popup-renderer, html.aura-yt-theme tp-yt-paper-listbox, html.aura-yt-theme ytd-multi-page-menu-renderer {{ ' +
        'background: var(--aura-surface) !important; border: 1px solid rgba(var(--aura-accent-rgb), 0.22) !important; border-radius: 12px !important; ' +
      '}}',

      /* Video Player Accent Scrubber & Progress Bar (Controlled by html.aura-yt-theme.aura-yt-accent-player) */
      'html.aura-yt-theme.aura-yt-accent-player .ytp-play-progress, ' +
      'html.aura-yt-theme.aura-yt-accent-player .ytp-swatch-background-color, ' +
      'html.aura-yt-theme.aura-yt-accent-player .ytp-scrubber-button, ' +
      'html.aura-yt-theme.aura-yt-accent-player .ytp-cairo-refresh-signature-moments .ytp-play-progress, ' +
      'html.aura-yt-theme.aura-yt-accent-player .ytp-autonav-toggle-button[aria-checked="true"], ' +
      'html.aura-yt-theme.aura-yt-accent-player .ytp-menuitem[aria-checked="true"] .ytp-menuitem-toggle-checkbox, ' +
      'html.aura-yt-theme.aura-yt-accent-player #progress.ytd-thumbnail-overlay-resume-playback-renderer, ' +
      'html.aura-yt-theme.aura-yt-accent-player .ytThumbnailOverlayProgressBarHostWatchedProgressBarSegment {{ ' +
        'background: var(--aura-accent) !important; background-color: var(--aura-accent) !important; ' +
      '}}',
      'html.aura-yt-theme.aura-yt-accent-player .ytp-hover-progress {{ background: rgba(var(--aura-accent-rgb), 0.48) !important; }}',
      'html.aura-yt-theme.aura-yt-accent-player .ytp-volume-slider-handle, html.aura-yt-theme.aura-yt-accent-player .ytp-volume-slider-handle:before {{ background: var(--aura-accent-2) !important; }}',
      'html.aura-yt-theme.aura-yt-accent-player .ytp-live-badge[disabled]::before {{ background: var(--aura-accent) !important; }}',

      /* ================================================================
         2. YOUTUBE CLEAN / FULL DE-BLOAT (Controlled by html.aura-yt-clean)
         Complete removal of duplicate YouTube Masthead & Search Bar
         so NOXTRIX's unified top search bar is the single search bar.
         ================================================================ */
      'html.aura-yt-clean:not(.aura-yt-account-reveal) #masthead-container, ' +
      'html.aura-yt-clean:not(.aura-yt-account-reveal) #masthead-container.ytd-app, ' +
      'html.aura-yt-clean:not(.aura-yt-account-reveal) ytd-masthead, ' +
      'html.aura-yt-clean:not(.aura-yt-account-reveal) #frosted-glass.ytd-app {{ display: none !important; height: 0 !important; min-height: 0 !important; }}',
      'html.aura-yt-clean:not(.aura-yt-account-reveal), ' +
      'html.aura-yt-clean:not(.aura-yt-account-reveal) ytd-app {{ --ytd-masthead-height: 0px !important; --ytd-toolbar-height: 0px !important; }}',
      'html.aura-yt-clean:not(.aura-yt-account-reveal) ytd-page-manager, ' +
      'html.aura-yt-clean:not(.aura-yt-account-reveal) ytd-page-manager#page-manager, ' +
      'html.aura-yt-clean:not(.aura-yt-account-reveal) #page-manager.ytd-app {{ margin-top: 0px !important; }}',
      'html.aura-yt-clean:not(.aura-yt-account-reveal) ytd-mini-guide-renderer, ' +
      'html.aura-yt-clean:not(.aura-yt-account-reveal) #guide-content.ytd-app, ' +
      'html.aura-yt-clean:not(.aura-yt-account-reveal) #chips-wrapper.ytd-feed-filter-chip-bar-renderer {{ top: 0px !important; margin-top: 0px !important; }}',
      'html.aura-yt-clean:not(.aura-yt-account-reveal) #guide-spacer.ytd-app {{ height: 0px !important; min-height: 0px !important; }}',
      'html.aura-yt-clean:not(.aura-yt-account-reveal) ytd-watch-flexy #columns.ytd-watch-flexy, ' +
      'html.aura-yt-clean:not(.aura-yt-account-reveal) ytd-watch-flexy #primary.ytd-watch-flexy, ' +
      'html.aura-yt-clean:not(.aura-yt-account-reveal) ytd-watch-flexy #secondary.ytd-watch-flexy {{ padding-top: 8px !important; }}',

      /* Hide YouTube automatic left Guide Sidebar & Mini-Guide by default under Clean UI
         so YouTube never auto-opens a redundant 240px sidebar next to NOXTRIX.
         Users can toggle it cleanly on demand via the header Guide button (aura-yt-guide-open). */
      'html.aura-yt-clean:not(.aura-yt-guide-open) tp-yt-app-drawer#guide, ' +
      'html.aura-yt-clean:not(.aura-yt-guide-open) #guide.ytd-app, ' +
      'html.aura-yt-clean:not(.aura-yt-guide-open) #guide-wrapper.ytd-app, ' +
      'html.aura-yt-clean:not(.aura-yt-guide-open) ytd-guide-renderer, ' +
      'html.aura-yt-clean:not(.aura-yt-guide-open) ytd-mini-guide-renderer, ' +
      'html.aura-yt-clean:not(.aura-yt-guide-open) #guide-content.ytd-app {{ ' +
        'display: none !important; width: 0px !important; min-width: 0px !important; visibility: hidden !important; pointer-events: none !important; ' +
      '}}',
      'html.aura-yt-clean:not(.aura-yt-guide-open), ' +
      'html.aura-yt-clean:not(.aura-yt-guide-open) ytd-app, ' +
      'html.aura-yt-clean:not(.aura-yt-guide-open) ytd-app[guide-persistent-and-visible], ' +
      'html.aura-yt-clean:not(.aura-yt-guide-open) ytd-app[mini-guide-visible] {{ ' +
        '--ytd-mini-guide-width: 0px !important; --app-drawer-width: 0px !important; --ytd-persistent-guide-width: 0px !important; ' +
      '}}',
      'html.aura-yt-clean:not(.aura-yt-guide-open) ytd-app[guide-persistent-and-visible] ytd-page-manager.ytd-app, ' +
      'html.aura-yt-clean:not(.aura-yt-guide-open) ytd-app[mini-guide-visible] ytd-page-manager.ytd-app, ' +
      'html.aura-yt-clean:not(.aura-yt-guide-open) ytd-page-manager#page-manager, ' +
      'html.aura-yt-clean:not(.aura-yt-guide-open) #page-manager.ytd-app {{ ' +
        'margin-left: 0px !important; ' +
      '}}',
      'html.aura-yt-clean:not(.aura-yt-guide-open) #chips-wrapper.ytd-feed-filter-chip-bar-renderer, ' +
      'html.aura-yt-clean:not(.aura-yt-guide-open) ytd-feed-filter-chip-bar-renderer[is-sticky] #chips-wrapper.ytd-feed-filter-chip-bar-renderer {{ ' +
        'left: 0px !important; width: 100% !important; max-width: 100% !important; ' +
      '}}',
      /* Keep signed-out / paused-history Home nudge styled cleanly in Obsidian Monolith (never hide it into a blank screen!) */
      'html.aura-yt-theme ytd-feed-nudge-renderer #contents.ytd-feed-nudge-renderer, ' +
      'html.aura-yt-theme ytd-feed-nudge-renderer #dismissible.ytd-feed-nudge-renderer {{ ' +
        'background: var(--aura-surface) !important; border: 1px solid rgba(255, 255, 255, 0.08) !important; border-radius: 14px !important; ' +
      '}}',

      /* On-demand Obsidian Overlay Guide Drawer (opened ONLY via header toggle) */
      'html.aura-yt-clean.aura-yt-guide-open tp-yt-app-drawer#guide {{ ' +
        '--app-drawer-width: 244px !important; ' +
        'display: block !important; visibility: visible !important; position: fixed !important; ' +
        'top: 0 !important; bottom: 0 !important; left: 0 !important; width: 244px !important; ' +
        'z-index: 2147483000 !important; pointer-events: auto !important; ' +
      '}}',
      'html.aura-yt-clean.aura-yt-guide-open tp-yt-app-drawer#guide #contentContainer {{ ' +
        'transform: translate3d(0, 0, 0) !important; visibility: visible !important; ' +
        'background: #0c0f15 !important; border-right: 1px solid rgba(255, 255, 255, 0.08) !important; ' +
        'box-shadow: 18px 0 48px rgba(0, 0, 0, 0.78) !important; ' +
      '}}',
      'html.aura-yt-clean.aura-yt-guide-open #guide-content.ytd-app, ' +
      'html.aura-yt-clean.aura-yt-guide-open ytd-guide-renderer {{ ' +
        'display: block !important; visibility: visible !important; background: #0c0f15 !important; ' +
      '}}',
      'html.aura-yt-clean.aura-yt-guide-open ytd-guide-entry-renderer yt-icon, ' +
      'html.aura-yt-clean.aura-yt-guide-open ytd-guide-entry-renderer svg {{ ' +
        'color: var(--aura-txt-sec) !important; fill: currentColor !important; ' +
      '}}',
      'html.aura-yt-clean.aura-yt-guide-open ytd-guide-entry-renderer[active] yt-icon, ' +
      'html.aura-yt-clean.aura-yt-guide-open ytd-guide-entry-renderer[active] svg {{ ' +
        'color: var(--aura-accent-2) !important; fill: currentColor !important; ' +
      '}}',
      'html.aura-yt-clean.aura-yt-guide-open ytd-page-manager#page-manager {{ margin-left: 0px !important; }}',
      'html.aura-yt-clean.aura-yt-guide-open ytd-mini-guide-renderer {{ display: none !important; }}',
      '#aura-yt-guide-backdrop {{ ' +
        'position: fixed; inset: 0; background: rgba(5, 6, 8, 0.56); z-index: 2147482990; ' +
        'opacity: 0; pointer-events: none; transition: opacity 0.16s ease; ' +
      '}}',
      'html.aura-yt-clean.aura-yt-guide-open #aura-yt-guide-backdrop {{ opacity: 1; pointer-events: auto; }}',

      /* ================================================================
         2g. OBSIDIAN MONOLITH IN-PAGE LOADING BAR & SKELETON TRANSITION VEIL
         Smooth animated progress bar + skeleton cards during Acasă / Abonamente / Istoric / Search
         ================================================================ */
      '@keyframes auraYtSpin {{ to {{ transform: rotate(360deg); }} }}',
      '@keyframes auraYtShimmer {{ 0% {{ background-position: -200% 0; }} 100% {{ background-position: 200% 0; }} }}',
      '@keyframes auraYtBarPulse {{ 0% {{ opacity: 0.86; }} 50% {{ opacity: 1; }} 100% {{ opacity: 0.86; }} }}',
      '#aura-yt-progress-bar {{ ' +
        'position: fixed; top: 0; left: 0; right: 0; height: 2.5px; z-index: 2147483645; ' +
        'pointer-events: none; opacity: 0; transition: opacity 0.18s ease; background: rgba(255,255,255,0.03); ' +
      '}}',
      '#aura-yt-progress-bar.active {{ opacity: 1; }}',
      '#aura-yt-progress-fill {{ ' +
        'height: 100%; width: 100%; transform-origin: left center; transform: scaleX(0); ' +
        'background: linear-gradient(90deg, var(--aura-accent, #10b981), var(--aura-accent-2, #34d399)); ' +
        'box-shadow: 0 0 12px rgba(var(--aura-accent-rgb, 16, 185, 129), 0.72); ' +
        'transition: transform 0.28s cubic-bezier(0.22, 1, 0.36, 1); ' +
      '}}',
      '#aura-yt-progress-bar.active #aura-yt-progress-fill {{ animation: auraYtBarPulse 1.1s ease-in-out infinite; }}',
      '#aura-yt-nav-veil {{ ' +
        'position: fixed; inset: 0; z-index: 2147483640; background: var(--aura-bg, #050608); ' +
        'opacity: 0; visibility: hidden; pointer-events: none; transition: opacity 0.16s ease, visibility 0.16s ease; ' +
        'padding: 18px 22px; box-sizing: border-box; overflow: hidden; ' +
        'font-family: Inter, system-ui, -apple-system, sans-serif; ' +
      '}}',
      '#aura-yt-nav-veil.visible {{ opacity: 1; visibility: visible; pointer-events: auto; }}',
      '#aura-yt-nav-veil:not(.visible) .aura-yt-skel-shimmer, #aura-yt-nav-veil:not(.visible) .aura-yt-veil-spinner {{ animation: none !important; }}',
      '.aura-yt-veil-head {{ display: flex; align-items: center; justify-content: space-between; gap: 14px; margin-bottom: 18px; }}',
      '.aura-yt-veil-pill {{ ' +
        'display: inline-flex; align-items: center; gap: 9px; height: 32px; padding: 0 13px; border-radius: 999px; ' +
        'background: #0c0f15; border: 1px solid rgba(var(--aura-accent-rgb, 16, 185, 129), 0.28); ' +
        'color: #e2e8f0; font-size: 12px; font-weight: 600; letter-spacing: -0.01em; ' +
      '}}',
      '.aura-yt-veil-spinner {{ ' +
        'width: 13px; height: 13px; border-radius: 50%; ' +
        'border: 2px solid rgba(255, 255, 255, 0.12); border-top-color: var(--aura-accent, #10b981); ' +
        'animation: auraYtSpin 0.68s linear infinite; flex-shrink: 0; ' +
      '}}',
      '.aura-yt-veil-chips {{ display: flex; gap: 8px; flex: 1; overflow: hidden; }}',
      '.aura-yt-skel-chip {{ height: 28px; width: 74px; border-radius: 8px; flex-shrink: 0; }}',
      '.aura-yt-veil-grid {{ display: grid; grid-template-columns: repeat(auto-fill, minmax(260px, 1fr)); gap: 18px; }}',
      '.aura-yt-skel-card {{ display: flex; flex-direction: column; gap: 10px; }}',
      '.aura-yt-skel-thumb {{ width: 100%; aspect-ratio: 16 / 9; border-radius: 12px; }}',
      '.aura-yt-skel-meta {{ display: flex; gap: 10px; align-items: flex-start; padding: 0 2px; }}',
      '.aura-yt-skel-ava {{ width: 34px; height: 34px; border-radius: 50%; flex-shrink: 0; }}',
      '.aura-yt-skel-lines {{ flex: 1; display: flex; flex-direction: column; gap: 7px; padding-top: 2px; }}',
      '.aura-yt-skel-line {{ height: 11px; border-radius: 6px; width: 88%; }}',
      '.aura-yt-skel-line.short {{ width: 54%; height: 9px; }}',
      '.aura-yt-skel-shimmer {{ ' +
        'background: linear-gradient(90deg, #0c0f15 20%, #151b26 50%, #0c0f15 80%); ' +
        'background-size: 220% 100%; border: 1px solid rgba(255, 255, 255, 0.04); ' +
        'animation: auraYtShimmer 1.25s ease-in-out infinite; ' +
      '}}',

      /* 2a. Masthead & Search Bar fallback cleanup (when account reveal or clean off) */
      'html.aura-yt-clean #voice-search-button, ' +
      'html.aura-yt-clean ytd-masthead #voice-search-button, ' +
      'html.aura-yt-clean .gsst_a, ' +
      'html.aura-yt-clean a.gsst_a, ' +
      'html.aura-yt-clean #gs_ok50, ' +
      'html.aura-yt-clean .gsok_a, ' +
      'html.aura-yt-clean .ytSearchboxComponentKeyboardButton, ' +
      'html.aura-yt-clean ytd-searchbox [aria-label*="tastatur" i], ' +
      'html.aura-yt-clean ytd-searchbox [aria-label*="keyboard" i], ' +
      'html.aura-yt-clean yt-searchbox [aria-label*="tastatur" i], ' +
      'html.aura-yt-clean yt-searchbox [aria-label*="keyboard" i], ' +
      'html.aura-yt-clean .ytSearchboxComponentInputBox [aria-label*="tastatur" i], ' +
      'html.aura-yt-clean .ytSearchboxComponentInputBox [aria-label*="keyboard" i], ' +
      'html.aura-yt-clean ytd-masthead [aria-label*="tastatur" i], ' +
      'html.aura-yt-clean ytd-masthead [aria-label*="keyboard" i] {{ display: none !important; }}',
      'html.aura-yt-clean ytd-masthead ytd-topbar-menu-button-renderer:has(a[href*="/upload"]), ' +
      'html.aura-yt-clean ytd-masthead ytd-topbar-menu-button-renderer:has(button[aria-label*="Creează" i]), ' +
      'html.aura-yt-clean ytd-masthead ytd-topbar-menu-button-renderer:has(button[aria-label*="Creeaza" i]), ' +
      'html.aura-yt-clean ytd-masthead ytd-topbar-menu-button-renderer:has(button[aria-label*="Create" i]), ' +
      'html.aura-yt-clean ytd-masthead ytd-button-renderer:has(button[aria-label*="Creează" i]), ' +
      'html.aura-yt-clean ytd-masthead ytd-button-renderer:has(button[aria-label*="Create" i]), ' +
      'html.aura-yt-clean ytd-masthead yt-button-view-model:has(button[aria-label*="Creează" i]), ' +
      'html.aura-yt-clean ytd-masthead yt-button-view-model:has(button[aria-label*="Create" i]) {{ display: none !important; }}',

      /* Optional Mod Cinema Compact (when cleanUi is off): auto-hide Masthead on /watch until top hover or / shortcut */
      'html:not(.aura-yt-clean).aura-yt-cinema-compact.aura-yt-is-watch:not(.aura-yt-masthead-reveal):not(.aura-yt-pip-mode) #masthead-container {{ ' +
        'transform: translateY(-100%) !important; opacity: 0 !important; pointer-events: none !important; ' +
        'transition: transform 0.16s ease, opacity 0.14s ease !important; ' +
      '}}',
      'html:not(.aura-yt-clean).aura-yt-cinema-compact.aura-yt-is-watch.aura-yt-masthead-reveal:not(.aura-yt-pip-mode) #masthead-container {{ ' +
        'transform: translateY(0) !important; opacity: 1 !important; pointer-events: auto !important; ' +
        'transition: transform 0.14s ease, opacity 0.12s ease !important; ' +
      '}}',
      'html:not(.aura-yt-clean).aura-yt-cinema-compact.aura-yt-is-watch:not(.aura-yt-masthead-reveal):not(.aura-yt-pip-mode) ytd-page-manager#page-manager {{ ' +
        'margin-top: 0 !important; ' +
      '}}',

      /* 2b. Video Player Overlays & Redundant Controls (keeps Play, Next/Prev, Vol, Time, CC, Gear, Theater, Fullscreen) */
      'html.aura-yt-clean .ytp-cards-button, ' +
      'html.aura-yt-clean .ytp-cards-teaser, ' +
      'html.aura-yt-clean .ytp-ce-covering-overlay, ' +
      'html.aura-yt-clean .iv-branding, ' +
      'html.aura-yt-clean .annotation-type-custom, ' +
      'html.aura-yt-clean .ytp-miniplayer-button, ' +
      'html.aura-yt-clean .ytp-remote-button {{ display: none !important; }}',

      /* End-Screen Cards (last 15-20s overlay) — hidden by default under Clean UI, toggleable via yt_hide_endscreen */
      'html.aura-yt-clean.aura-yt-hide-endscreen .ytp-ce-element, ' +
      'html.aura-yt-clean.aura-yt-hide-endscreen .ytp-ce-covering-shadow-top, ' +
      'html.aura-yt-clean.aura-yt-hide-endscreen .ytp-ce-expanding-overlay-background, ' +
      'html.aura-yt-clean.aura-yt-hide-endscreen .ytp-endscreen-content, ' +
      'html.aura-yt-clean.aura-yt-hide-endscreen .html5-endscreen {{ display: none !important; }}',

      /* 2c. Account Dropdown Menu (Hide View Your Channel link + known bloat routes immediately in CSS) */
      'html.aura-yt-clean ytd-active-account-header-renderer #manage-account-link, ' +
      'html.aura-yt-clean ytd-active-account-header-renderer #channel-link, ' +
      'html.aura-yt-clean ytd-active-account-header-renderer a[href*="/channel/"], ' +
      'html.aura-yt-clean ytd-active-account-header-renderer a[href*="/@"], ' +
      'html.aura-yt-clean ytd-active-account-header-renderer a[href*="create_channel"], ' +
      'html.aura-yt-clean ytd-multi-page-menu-renderer ytd-toggle-theme-compact-link-renderer, ' +
      'html.aura-yt-clean ytd-multi-page-menu-renderer ytd-compact-link-renderer:has(a[href*="myaccount.google.com"]), ' +
      'html.aura-yt-clean ytd-multi-page-menu-renderer ytd-compact-link-renderer:has(a[href*="families.google.com"]), ' +
      'html.aura-yt-clean ytd-multi-page-menu-renderer ytd-compact-link-renderer:has(a[href*="studio.youtube.com"]), ' +
      'html.aura-yt-clean ytd-multi-page-menu-renderer ytd-compact-link-renderer:has(a[href*="/paid_memberships"]), ' +
      'html.aura-yt-clean ytd-multi-page-menu-renderer ytd-compact-link-renderer:has(a[href*="myactivity.google.com"]), ' +
      'html.aura-yt-clean ytd-multi-page-menu-renderer ytd-compact-link-renderer:has(a[href*="yourdata"]) {{ display: none !important; }}',
      'html.aura-yt-clean ytd-multi-page-menu-renderer yt-multi-page-menu-section-renderer[data-aura-first-visible="1"] {{ border-top: none !important; }}',

      /* 2d. Watch Action Bar: Hide native Download/Descarca, Clip, Thanks/Multumeste, Ask/Intreaba, Sponsor/Join
         Note: NEVER use substring *="Clip" because Romanian Like button has aria-label "Îmi place acest videoclip"! */
      'html.aura-yt-clean ytd-download-button-renderer, ' +
      'html.aura-yt-clean #sponsor-button, ' +
      'html.aura-yt-clean ytd-menu-service-item-download-renderer, ' +
      'html.aura-yt-clean #actions ytd-button-renderer:has(button[aria-label^="Descarcă" i]), ' +
      'html.aura-yt-clean #actions ytd-button-renderer:has(button[aria-label^="Download" i]), ' +
      'html.aura-yt-clean #actions yt-button-view-model:has(button[aria-label^="Descarcă" i]), ' +
      'html.aura-yt-clean #actions yt-button-view-model:has(button[aria-label^="Download" i]), ' +
      'html.aura-yt-clean #actions ytd-button-renderer:has(button[aria-label="Clip" i]), ' +
      'html.aura-yt-clean #actions yt-button-view-model:has(button[aria-label="Clip" i]), ' +
      'html.aura-yt-clean #actions ytd-button-renderer:has(button[aria-label^="Create clip" i]), ' +
      'html.aura-yt-clean #actions yt-button-view-model:has(button[aria-label^="Create clip" i]), ' +
      'html.aura-yt-clean #actions ytd-button-renderer:has(button[aria-label*="Mulțumește" i]), ' +
      'html.aura-yt-clean #actions yt-button-view-model:has(button[aria-label*="Mulțumește" i]), ' +
      'html.aura-yt-clean #actions ytd-button-renderer:has(button[aria-label*="Thanks" i]), ' +
      'html.aura-yt-clean #actions yt-button-view-model:has(button[aria-label*="Thanks" i]), ' +
      'html.aura-yt-clean #actions ytd-button-renderer:has(button[aria-label="Întreabă" i]), ' +
      'html.aura-yt-clean #actions yt-button-view-model:has(button[aria-label="Întreabă" i]), ' +
      'html.aura-yt-clean #actions ytd-button-renderer:has(button[aria-label="Ask" i]), ' +
      'html.aura-yt-clean #actions yt-button-view-model:has(button[aria-label="Ask" i]) {{ display: none !important; }}',

      /* 2e. Below Video, Description & Home Feed Bloat (AI panels, Clarify, Merch, Tickets, Donations, Promos, Surveys, Posts) */
      'html.aura-yt-clean ytd-merch-shelf-renderer, ' +
      'html.aura-yt-clean ytd-ticket-shelf-renderer, ' +
      'html.aura-yt-clean ytd-donation-shelf-renderer, ' +
      'html.aura-yt-clean ytd-product-details-renderer, ' +
      'html.aura-yt-clean ytd-offer-module-renderer, ' +
      'html.aura-yt-clean ytd-video-description-infocards-section-renderer, ' +
      'html.aura-yt-clean ytd-structured-description-content-renderer ytd-horizontal-card-list-renderer:not(:has(ytd-macro-markers-list-item-renderer)), ' +
      'html.aura-yt-clean ytd-engagement-panel-section-list-renderer[target-id*="ai"], ' +
      'html.aura-yt-clean ytd-engagement-panel-section-list-renderer[target-id*="ask"], ' +
      'html.aura-yt-clean #clarify-box, ' +
      'html.aura-yt-clean ytd-info-panel-container-renderer, ' +
      'html.aura-yt-clean ytd-info-panel-content-renderer, ' +
      'html.aura-yt-clean ytd-banner-promo-renderer, ' +
      'html.aura-yt-clean ytd-statement-banner-renderer, ' +
      'html.aura-yt-clean ytd-primetime-promo-renderer, ' +
      'html.aura-yt-clean ytd-single-option-survey-renderer, ' +
      'html.aura-yt-clean ytd-brand-video-shelf-renderer, ' +
      'html.aura-yt-clean ytd-post-renderer, ' +
      'html.aura-yt-clean ytd-backstage-post-thread-renderer, ' +
      'html.aura-yt-clean ytd-rich-item-renderer:has(ytd-post-renderer), ' +
      'html.aura-yt-clean ytd-rich-item-renderer:has(ytd-backstage-post-thread-renderer) {{ display: none !important; }}',

      /* 2f. Left Guide / Sidebar Footer, Legal Links & Utility Clutter */
      'html.aura-yt-clean ytd-guide-renderer #footer, ' +
      'html.aura-yt-clean #footer.ytd-guide-renderer, ' +
      'html.aura-yt-clean #guide-links-primary, ' +
      'html.aura-yt-clean #guide-links-secondary, ' +
      'html.aura-yt-clean #copyright, ' +
      'html.aura-yt-clean ytd-guide-entry-renderer:has(a[href*="/account"]), ' +
      'html.aura-yt-clean ytd-guide-entry-renderer:has(a[href*="reporthistory"]), ' +
      'html.aura-yt-clean ytd-guide-entry-renderer:has(a[href*="/feed/downloads"]), ' +
      'html.aura-yt-clean ytd-guide-entry-renderer:has(a[href*="studio.youtube.com"]), ' +
      'html.aura-yt-clean ytd-guide-entry-renderer:has(a[href*="music.youtube.com"]), ' +
      'html.aura-yt-clean ytd-guide-entry-renderer:has(a[href*="youtubekids.com"]), ' +
      'html.aura-yt-clean ytd-guide-entry-renderer:has(a[href*="tv.youtube.com"]), ' +
      'html.aura-yt-clean ytd-guide-entry-renderer:has(a[href*="/premium"]), ' +
      'html.aura-yt-clean ytd-mini-guide-entry-renderer:has(a[href*="/feed/downloads"]), ' +
      'html.aura-yt-clean ytd-mini-guide-entry-renderer:has(a[href*="music.youtube.com"]), ' +
      'html.aura-yt-clean ytd-guide-entry-renderer:has(a[title="Trimite feedback" i]), ' +
      'html.aura-yt-clean ytd-guide-entry-renderer:has(a[title="Send feedback" i]), ' +
      'html.aura-yt-clean ytd-guide-entry-renderer:has(a[title="Ajutor" i]), ' +
      'html.aura-yt-clean ytd-guide-entry-renderer:has(a[title="Help" i]), ' +
      'html.aura-yt-clean ytd-guide-entry-renderer:has(a[title="Istoric raportări" i]), ' +
      'html.aura-yt-clean ytd-guide-entry-renderer:has(a[title="Report history" i]) {{ display: none !important; }}',

      /* Dynamic JS-marked bloat nodes & collapsed empty sections */
      'html.aura-yt-clean [data-aura-hidden="1"] {{ display: none !important; }}',

      /* ================================================================
         3. OPTIONAL HIDE SHORTS (Controlled by html.aura-yt-hide-shorts)
         Direct /shorts/<id> URLs remain fully playable!
         ================================================================ */
      'html.aura-yt-hide-shorts ytd-reel-shelf-renderer, ' +
      'html.aura-yt-hide-shorts ytd-rich-section-renderer:has(ytd-rich-shelf-renderer[is-shorts]), ' +
      'html.aura-yt-hide-shorts ytd-rich-shelf-renderer[is-shorts], ' +
      'html.aura-yt-hide-shorts grid-shelf-view-model:has(ytm-shorts-lockup-view-model), ' +
      'html.aura-yt-hide-shorts ytd-guide-entry-renderer:has(a[title="Shorts"]), ' +
      'html.aura-yt-hide-shorts ytd-mini-guide-entry-renderer:has(a[title="Shorts"]), ' +
      'html.aura-yt-hide-shorts ytd-guide-entry-renderer:has(a[href="/shorts"]), ' +
      'html.aura-yt-hide-shorts ytd-mini-guide-entry-renderer:has(a[href="/shorts"]) {{ display: none !important; }}',

      /* ================================================================
         4. POP-OUT OVERLAY / GHOST PiP MODE (html.aura-yt-pip-mode)
         Pure 100vw x 100vh borderless video without reload!
         ================================================================ */
      'html.aura-yt-pip-mode, html.aura-yt-pip-mode body {{ ' +
        'overflow: hidden !important; background: #000000 !important; margin: 0 !important; padding: 0 !important; ' +
        'scrollbar-width: none !important; ' +
      '}}',
      'html.aura-yt-pip-mode ::-webkit-scrollbar {{ display: none !important; width: 0 !important; height: 0 !important; }}',
      'html.aura-yt-pip-mode #masthead-container, ' +
      'html.aura-yt-pip-mode ytd-masthead, ' +
      'html.aura-yt-pip-mode #below, ' +
      'html.aura-yt-pip-mode #secondary, ' +
      'html.aura-yt-pip-mode #comments, ' +
      'html.aura-yt-pip-mode #related, ' +
      'html.aura-yt-pip-mode #chat-container, ' +
      'html.aura-yt-pip-mode ytd-watch-metadata, ' +
      'html.aura-yt-pip-mode ytd-mini-guide-renderer, ' +
      'html.aura-yt-pip-mode tp-yt-app-drawer, ' +
      'html.aura-yt-pip-mode #guide, ' +
      'html.aura-yt-pip-mode #frosted-glass.ytd-app, ' +
      'html.aura-yt-pip-mode ytd-miniplayer, ' +
      'html.aura-yt-pip-mode ytd-popup-container {{ display: none !important; }}',
      'html.aura-yt-pip-mode ytd-app, ' +
      'html.aura-yt-pip-mode #page-manager, ' +
      'html.aura-yt-pip-mode ytd-watch-flexy, ' +
      'html.aura-yt-pip-mode #columns, ' +
      'html.aura-yt-pip-mode #primary, ' +
      'html.aura-yt-pip-mode #primary-inner, ' +
      'html.aura-yt-pip-mode #player, ' +
      'html.aura-yt-pip-mode #player-container-outer, ' +
      'html.aura-yt-pip-mode #player-container-inner, ' +
      'html.aura-yt-pip-mode #player-container, ' +
      'html.aura-yt-pip-mode ytd-player, ' +
      'html.aura-yt-pip-mode #ytd-player {{ ' +
        'transform: none !important; contain: none !important; filter: none !important; ' +
        'overflow: visible !important; margin: 0 !important; padding: 0 !important; ' +
      '}}',
      'html.aura-yt-pip-mode #movie_player, ' +
      'html.aura-yt-pip-mode #shorts-player {{ ' +
        'position: fixed !important; inset: 0 !important; top: 0 !important; left: 0 !important; ' +
        'width: 100vw !important; height: 100vh !important; max-width: 100vw !important; max-height: 100vh !important; ' +
        'z-index: 2147483647 !important; background: #000000 !important; border-radius: 0 !important; ' +
        'margin: 0 !important; padding: 0 !important; ' +
      '}}',
      'html.aura-yt-pip-mode #movie_player .html5-video-container, ' +
      'html.aura-yt-pip-mode #shorts-player .html5-video-container, ' +
      'html.aura-yt-pip-mode #movie_player video.html5-main-video, ' +
      'html.aura-yt-pip-mode #shorts-player video.html5-main-video {{ ' +
        'position: absolute !important; top: 0 !important; left: 0 !important; ' +
        'width: 100% !important; height: 100% !important; object-fit: contain !important; ' +
      '}}',
      /* Ghost Locked PiP: hide hover chrome & gradients so video is 100% clean */
      'html.aura-yt-pip-mode.aura-yt-pip-locked .ytp-chrome-top, ' +
      'html.aura-yt-pip-mode.aura-yt-pip-locked .ytp-chrome-bottom, ' +
      'html.aura-yt-pip-mode.aura-yt-pip-locked .ytp-gradient-top, ' +
      'html.aura-yt-pip-mode.aura-yt-pip-locked .ytp-gradient-bottom, ' +
      'html.aura-yt-pip-mode.aura-yt-pip-locked .ytp-bezel-text-wrapper, ' +
      'html.aura-yt-pip-mode.aura-yt-pip-locked .ytp-paid-content-overlay, ' +
      'html.aura-yt-pip-mode.aura-yt-pip-locked .ytp-pause-overlay {{ ' +
        'display: none !important; opacity: 0 !important; ' +
      '}}',
    ].join('\\n');
  }}

  function ensureStyles() {{
    try {{
      var root = document.head || document.documentElement;
      if (!root) return;
      var stPerf = document.getElementById(PERF_STYLE_ID);
      if (!stPerf) {{
        stPerf = document.createElement('style');
        stPerf.id = PERF_STYLE_ID;
        root.appendChild(stPerf);
      }}
      stPerf.textContent = buildPerfCss();

      var stSkin = document.getElementById(SKIN_STYLE_ID);
      if (!stSkin) {{
        stSkin = document.createElement('style');
        stSkin.id = SKIN_STYLE_ID;
        stSkin.textContent = buildSkinAndCleanCss();
        root.appendChild(stSkin);
      }}
    }} catch (_) {{}}
  }}

  function applyThemeVars() {{
    try {{
      var docEl = document.documentElement;
      if (!docEl || !activeTheme) return;
      var s = docEl.style;
      s.setProperty('--aura-bg', activeTheme.bg_base || '#07090e');
      s.setProperty('--aura-surface', activeTheme.bg_surface || '#0d111a');
      s.setProperty('--aura-elevated', activeTheme.bg_elevated || '#161d2d');
      s.setProperty('--aura-border', activeTheme.border || 'rgba(255, 255, 255, 0.08)');
      s.setProperty('--aura-accent', activeTheme.accent || '#10b981');
      s.setProperty('--aura-accent-rgb', activeTheme.accent_rgb || '16, 185, 129');
      s.setProperty('--aura-accent-2', activeTheme.accent_2 || '#34d399');
      s.setProperty('--aura-accent-2-rgb', activeTheme.accent_2_rgb || '52, 211, 153');
      s.setProperty('--aura-txt', activeTheme.text_primary || '#f1f5f9');
      s.setProperty('--aura-txt-sec', activeTheme.text_secondary || '#94a3b8');
      s.setProperty('--aura-txt-muted', activeTheme.text_muted || '#64748b');
    }} catch (_) {{}}
  }}

  function isWatchRoute() {{
    try {{
      var p = (window.location && window.location.pathname || '').toLowerCase();
      return p === '/watch' || p.indexOf('/watch/') === 0;
    }} catch (_) {{
      return false;
    }}
  }}

  function syncHtmlClasses() {{
    try {{
      var docEl = document.documentElement;
      if (!docEl) return;
      docEl.classList.toggle('aura-yt-theme', Boolean(cfg.auraTheme));
      docEl.classList.toggle('aura-yt-accent-player', Boolean(cfg.auraTheme && cfg.accentPlayer));
      docEl.classList.toggle('aura-yt-clean', Boolean(cfg.cleanUi));
      docEl.classList.toggle('aura-yt-compact-header', Boolean(cfg.cleanUi && cfg.compactHeader));
      docEl.classList.toggle('aura-yt-hide-endscreen', Boolean(cfg.cleanUi && cfg.hideEndscreen));
      docEl.classList.toggle('aura-yt-hide-shorts', Boolean(cfg.hideShorts));
      docEl.classList.toggle('aura-yt-cinema-compact', Boolean(cfg.cinemaCompact));
      docEl.classList.toggle('aura-yt-is-watch', isWatchRoute());
      docEl.classList.toggle('aura-yt-pip-mode', Boolean(cfg.pipMode));
      docEl.classList.toggle('aura-yt-pip-locked', Boolean(cfg.pipMode && cfg.pipLocked));
      if (!cfg.cinemaCompact || !isWatchRoute()) {{
        docEl.classList.remove('aura-yt-masthead-reveal');
      }}
    }} catch (_) {{}}
  }}

  // Lightweight top-edge hover & '/' shortcut reveal for Mod Cinema Compact
  var mastheadHideTimer = null;
  document.addEventListener('mousemove', function (e) {{
    if (!cfg.cinemaCompact || cfg.pipMode || !isWatchRoute()) return;
    var y = e ? e.clientY : 999;
    var docEl = document.documentElement;
    if (!docEl) return;
    if (y <= 14) {{
      if (mastheadHideTimer) {{ clearTimeout(mastheadHideTimer); mastheadHideTimer = null; }}
      docEl.classList.add('aura-yt-masthead-reveal');
    }} else if (y > 60 && docEl.classList.contains('aura-yt-masthead-reveal')) {{
      var ae = document.activeElement;
      if (ae && (ae.tagName === 'INPUT' || ae.tagName === 'TEXTAREA')) return;
      if (!mastheadHideTimer) {{
        mastheadHideTimer = setTimeout(function () {{
          mastheadHideTimer = null;
          docEl.classList.remove('aura-yt-masthead-reveal');
        }}, 260);
      }}
    }}
  }}, {{ passive: true }});

  document.addEventListener('keydown', function (e) {{
    if (!cfg.cinemaCompact || cfg.pipMode || !isWatchRoute()) return;
    if (e && e.key === '/' && !e.ctrlKey && !e.altKey && !e.metaKey) {{
      var ae = document.activeElement;
      if (ae && (ae.tagName === 'INPUT' || ae.tagName === 'TEXTAREA' || ae.isContentEditable)) return;
      if (document.documentElement) document.documentElement.classList.add('aura-yt-masthead-reveal');
    }}
  }}, true);

  /* ---- Zero-CPU Dynamic De-Bloat (Account Menu, More Menu, Guide Drawer, Home Shelves, RO + EN) ---- */
  function normLabel(raw) {{
    var s = String(raw || '').toLowerCase().trim();
    if (s.normalize) {{
      s = s.normalize('NFD').replace(/[\\u0300-\\u036f]/g, '');
    }}
    return s.replace(/\\s+/g, ' ');
  }}

  var KEEP_ACTION_WORDS = ['imi place', 'like', 'nu imi place', 'dislike', 'distribuie', 'share', 'salveaza', 'save', 'aboneaza', 'subscribe', 'abonat', 'subscribed', 'notificari', 'notifications', 'mai multe actiuni', 'more actions', 'afiseaza transcrierea', 'show transcript'];
  var HIDE_ACTION_WORDS = ['descarca', 'download', 'clip', 'multumeste', 'thanks', 'intreaba', 'ask', 'alatura-te', 'join'];
  var HIDE_MORE_MENU_WORDS = ['raporteaza', 'report', 'clip', 'multumeste', 'thanks', 'descarca', 'download', 'intreaba', 'ask', 'alatura-te', 'join'];
  var HIDE_MASTHEAD_WORDS = ['creeaza', 'create'];

  // Account dropdown whitelist: keep ONLY Switch account, Sign out, and Settings
  var KEEP_ACCOUNT_MENU_PREFIXES = ['schimba contul', 'switch account', 'deconecteaza-te', 'sign out', 'setari', 'settings'];
  var HIDE_ACCOUNT_MENU_PREFIXES = [
    'cont google', 'google account',
    'centru pentru familii', 'family center',
    'youtube studio',
    'achizitii si abonamente', 'purchases and memberships',
    'datele tale din youtube', 'your data in youtube',
    'aspect:', 'aspect ', 'appearance:', 'appearance',
    'limba de afisare', 'language:', 'language',
    'modul restrictionat', 'restricted mode',
    'locatie:', 'locatie', 'location:', 'location',
    'comenzi rapide de la tastatura', 'keyboard shortcuts',
    'ajutor', 'help',
    'trimite feedback', 'send feedback',
    'beneficii premium', 'your premium benefits'
  ];

  // Guide left sidebar: hide Explore, More from YouTube, Settings/Help/Feedback/Report & non-essential items
  var HIDE_GUIDE_SECTIONS = ['exploreaza', 'explore', 'mai multe de la youtube', 'more from youtube'];
  var HIDE_GUIDE_ENTRIES = [
    'tendinte', 'trending', 'muzica', 'music', 'filme', 'movies', 'jocuri', 'gaming', 'stiri', 'news',
    'sport', 'sports', 'cursuri', 'courses', 'moda si frumusete', 'fashion & beauty', 'podcasturi', 'podcasts',
    'cumparaturi', 'shopping', 'playables', 'jocuri de jucat', 'live',
    'youtube studio', 'youtube music', 'youtube kids', 'youtube tv', 'beneficii premium', 'your premium benefits',
    'setari', 'settings', 'istoric raportari', 'report history', 'ajutor', 'help', 'trimite feedback', 'send feedback',
    'descarcari', 'downloads', 'clipurile tale', 'your clips', 'cursurile tale', 'your courses'
  ];

  // Home feed bloat shelves (Playables, Breaking News, Movies/Primetime, Posts)
  var HIDE_HOME_SHELF_TITLES = [
    'playables', 'youtube playables', 'jocuri de jucat',
    'stiri de ultima ora', 'breaking news', 'stiri principale', 'top news',
    'filme gratuite', 'free movies', 'primetime', 'filme recomandate',
    'cele mai recente postari', 'latest youtube posts'
  ];

  function labelMatchesList(label, list) {{
    if (!label) return false;
    var padded = ' ' + label + ' ';
    for (var i = 0; i < list.length; i++) {{
      var w = list[i];
      if (label === w || padded.indexOf(' ' + w + ' ') >= 0) {{
        return true;
      }}
    }}
    return false;
  }}

  function labelStartsWithAny(label, prefixes) {{
    if (!label) return false;
    for (var i = 0; i < prefixes.length; i++) {{
      var p = prefixes[i];
      if (label === p || label.indexOf(p) === 0) {{
        return true;
      }}
    }}
    return false;
  }}

  function shouldHideActionLabel(label) {{
    if (!label) return false;
    for (var k = 0; k < KEEP_ACTION_WORDS.length; k++) {{
      if (label === KEEP_ACTION_WORDS[k] || label.indexOf(KEEP_ACTION_WORDS[k]) === 0) return false;
    }}
    return labelMatchesList(label, HIDE_ACTION_WORDS);
  }}

  function isNodeHiddenByAuraOrCss(el) {{
    if (!el) return true;
    if (el.getAttribute('data-aura-hidden') === '1') return true;
    try {{
      var cs = window.getComputedStyle(el);
      if (cs && cs.display === 'none') return true;
    }} catch (_) {{}}
    return false;
  }}

  function clearAuraHiddenMarks() {{
    try {{
      var marked = document.querySelectorAll('[data-aura-hidden="1"]');
      for (var i = 0; i < marked.length; i++) {{
        marked[i].removeAttribute('data-aura-hidden');
      }}
      var firsts = document.querySelectorAll('[data-aura-first-visible="1"]');
      for (var j = 0; j < firsts.length; j++) {{
        firsts[j].removeAttribute('data-aura-first-visible');
      }}
    }} catch (_) {{}}
  }}

  function sweepAccountDropdown() {{
    try {{
      var menus = document.querySelectorAll('ytd-popup-container ytd-multi-page-menu-renderer, ytd-multi-page-menu-renderer');
      for (var m = 0; m < menus.length; m++) {{
        var menu = menus[m];
        // Strictly target the main Account menu (has visible active account header, no sub-page back header)
        var header = menu.querySelector('ytd-active-account-header-renderer');
        if (!header || header.hidden) continue;
        if (menu.querySelector('ytd-simple-menu-header-renderer')) continue;

        // Hide "View your channel" / "Afiseaza-ti canalul" / "Manage Google Account" links in account header
        var hLinks = header.querySelectorAll('a, yt-formatted-string');
        for (var hl = 0; hl < hLinks.length; hl++) {{
          var ht = normLabel(hLinks[hl].textContent);
          if (
            ht === 'afiseaza-ti canalul' || ht === 'view your channel' ||
            ht === 'creeaza un canal' || ht === 'create a channel' ||
            ht === 'gestioneaza contul google' || ht === 'manage your google account'
          ) {{
            hLinks[hl].setAttribute('data-aura-hidden', '1');
          }}
        }}

        var sections = menu.querySelectorAll('yt-multi-page-menu-section-renderer');
        var markedFirstVisible = false;
        for (var s = 0; s < sections.length; s++) {{
          var sec = sections[s];
          sec.removeAttribute('data-aura-hidden');
          sec.removeAttribute('data-aura-first-visible');
          var items = sec.querySelectorAll('ytd-compact-link-renderer, ytd-toggle-theme-compact-link-renderer, yt-list-item-view-model');
          if (!items.length) continue;

          var visibleCount = 0;
          for (var it = 0; it < items.length; it++) {{
            var row = items[it];
            var tag = row.tagName;
            var txt = normLabel(row.textContent);
            var lnk = row.querySelector('a');
            var href = String((lnk && lnk.getAttribute('href')) || '').toLowerCase();

            // Strict whitelist for main Account Dropdown: keep ONLY Switch account, Sign out, Settings
            var keepIt =
              tag !== 'YTD-TOGGLE-THEME-COMPACT-LINK-RENDERER' &&
              (
                labelStartsWithAny(txt, KEEP_ACCOUNT_MENU_PREFIXES) ||
                href === '/account' ||
                href.indexOf('/logout') >= 0
              );
            if (!keepIt) {{
              row.setAttribute('data-aura-hidden', '1');
            }} else {{
              row.removeAttribute('data-aura-hidden');
              if (!isNodeHiddenByAuraOrCss(row)) visibleCount++;
            }}
          }}

          if (visibleCount === 0) {{
            sec.setAttribute('data-aura-hidden', '1');
          }} else if (!markedFirstVisible) {{
            markedFirstVisible = true;
            sec.setAttribute('data-aura-first-visible', '1');
          }}
        }}
      }}
    }} catch (_) {{}}
  }}

  function sweepMoreActionsPopup() {{
    try {{
      var popups = document.querySelectorAll('ytd-popup-container ytd-menu-popup-renderer, ytd-popup-container tp-yt-paper-listbox, ytd-popup-container yt-sheet-view-model');
      for (var p = 0; p < popups.length; p++) {{
        var pop = popups[p];
        if (pop.closest && pop.closest('ytd-multi-page-menu-renderer')) continue;
        var rows = pop.querySelectorAll('ytd-menu-service-item-renderer, ytd-menu-navigation-item-renderer, ytd-menu-service-item-download-renderer, yt-list-item-view-model');
        for (var r = 0; r < rows.length; r++) {{
          var row = rows[r];
          if (row.tagName === 'YTD-MENU-SERVICE-ITEM-DOWNLOAD-RENDERER') {{
            row.setAttribute('data-aura-hidden', '1');
            continue;
          }}
          var txt = normLabel(row.textContent);
          if (labelStartsWithAny(txt, KEEP_ACTION_WORDS)) continue;
          if (labelMatchesList(txt, HIDE_MORE_MENU_WORDS)) {{
            row.setAttribute('data-aura-hidden', '1');
          }}
        }}
      }}
    }} catch (_) {{}}
  }}

  function sweepGuideSidebar() {{
    try {{
      var guide = document.querySelector('ytd-guide-renderer');
      if (guide) {{
        var secs = guide.querySelectorAll('ytd-guide-section-renderer');
        for (var s = 0; s < secs.length; s++) {{
          var sec = secs[s];
          sec.removeAttribute('data-aura-hidden');
          var titleNode = sec.querySelector('#guide-section-title');
          var stxt = normLabel(titleNode ? titleNode.textContent : '');
          if (labelMatchesList(stxt, HIDE_GUIDE_SECTIONS)) {{
            sec.setAttribute('data-aura-hidden', '1');
            continue;
          }}
          var entries = sec.querySelectorAll('ytd-guide-entry-renderer');
          if (!entries.length) continue;

          var visibleEntries = 0;
          for (var e = 0; e < entries.length; e++) {{
            var entry = entries[e];
            var elnk = entry.querySelector('a, tp-yt-paper-item');
            var href = String((elnk && elnk.getAttribute('href')) || '').toLowerCase();
            var etxt = normLabel((elnk && elnk.getAttribute('title')) || entry.textContent);
            // Preserve subscribed channels (/@..., /channel/...) and user playlists (/playlist?list=...)
            var isUserItem = href.indexOf('/@') === 0 || href.indexOf('/channel/') === 0 || href.indexOf('/playlist') === 0;
            if (!isUserItem && labelMatchesList(etxt, HIDE_GUIDE_ENTRIES)) {{
              entry.setAttribute('data-aura-hidden', '1');
            }} else {{
              entry.removeAttribute('data-aura-hidden');
              if (!isNodeHiddenByAuraOrCss(entry)) visibleEntries++;
            }}
          }}
          if (visibleEntries === 0) {{
            sec.setAttribute('data-aura-hidden', '1');
          }}
        }}
      }}

      // Also clean collapsed Mini-Guide rail (hide Downloads & YouTube Music icons)
      var miniEntries = document.querySelectorAll('ytd-mini-guide-renderer ytd-mini-guide-entry-renderer');
      for (var mi = 0; mi < miniEntries.length; mi++) {{
        var me = miniEntries[mi];
        var mlnk = me.querySelector('a');
        var mtxt = normLabel((mlnk && mlnk.getAttribute('title')) || me.textContent);
        if (mtxt === 'descarcari' || mtxt === 'downloads' || mtxt === 'youtube music') {{
          me.setAttribute('data-aura-hidden', '1');
        }}
      }}
    }} catch (_) {{}}
  }}

  function sweepHomeAndDescriptionShelves() {{
    try {{
      // Home feed bloat shelves (Playables, Breaking News, Movies/Primetime, Posts)
      var shelves = document.querySelectorAll('ytd-rich-section-renderer, ytd-shelf-renderer');
      for (var i = 0; i < shelves.length; i++) {{
        var sh = shelves[i];
        var tEl = sh.querySelector('#title, #title-text, span#title, .yt-shelf-header-layout__title, yt-shelf-header-layout h2, h2');
        var title = normLabel(tEl ? tEl.textContent : '');
        if (title && labelMatchesList(title, HIDE_HOME_SHELF_TITLES)) {{
          sh.setAttribute('data-aura-hidden', '1');
        }}
      }}

      // AI summary / Ask metadata chips below video
      var expMeta = document.querySelectorAll('#expandable-metadata ytd-expandable-metadata-renderer');
      for (var j = 0; j < expMeta.length; j++) {{
        var emTxt = normLabel(expMeta[j].textContent);
        if (emTxt.indexOf('rezumat ai') >= 0 || emTxt.indexOf('ai summary') >= 0 || emTxt.indexOf('intreaba') >= 0 || emTxt.indexOf('topics generated by ai') >= 0 || emTxt.indexOf('subiecte generate de ai') >= 0) {{
          expMeta[j].setAttribute('data-aura-hidden', '1');
        }}
      }}
    }} catch (_) {{}}
  }}

  function sweepClutterElements() {{
    if (!cfg.cleanUi) {{
      clearAuraHiddenMarks();
      return;
    }}
    try {{
      // 1. Masthead (+ Create / Creeaza)
      var mastheadEnd = document.querySelector('ytd-masthead #end, ytd-masthead #buttons');
      if (mastheadEnd) {{
        var mBtns = mastheadEnd.querySelectorAll('yt-button-view-model, ytd-button-renderer, ytd-topbar-menu-button-renderer');
        for (var i = 0; i < mBtns.length; i++) {{
          var wrap = mBtns[i];
          var innerBtn = wrap.querySelector('button, a');
          var lbl = normLabel((innerBtn && (innerBtn.getAttribute('aria-label') || innerBtn.getAttribute('title'))) || wrap.textContent);
          if (labelMatchesList(lbl, HIDE_MASTHEAD_WORDS)) {{
            wrap.setAttribute('data-aura-hidden', '1');
          }}
        }}
      }}

      // 2. Watch Action Bar (Descarca / Download / Clip / Multumeste / Thanks / Intreaba / Ask / Join)
      var actionsRoot = document.querySelector('#actions, #top-level-buttons-computed, ytd-menu-renderer.ytd-watch-metadata');
      if (actionsRoot) {{
        var aBtns = actionsRoot.querySelectorAll('yt-button-view-model, ytd-button-renderer, ytd-download-button-renderer');
        for (var j = 0; j < aBtns.length; j++) {{
          var aw = aBtns[j];
          if (aw.tagName === 'YTD-DOWNLOAD-BUTTON-RENDERER') {{
            aw.setAttribute('data-aura-hidden', '1');
            continue;
          }}
          var ab = aw.querySelector('button, a');
          var albl = normLabel((ab && (ab.getAttribute('aria-label') || ab.getAttribute('title'))) || aw.textContent);
          if (shouldHideActionLabel(albl)) {{
            aw.setAttribute('data-aura-hidden', '1');
          }}
        }}
      }}

      // 3. Lazy Popups (Account Dropdown & More Actions ...)
      sweepAccountDropdown();
      sweepMoreActionsPopup();

      // 4. Left Guide Drawer (keeps only Home, Subscriptions, You library, subscribed channels)
      sweepGuideSidebar();

      // 5. Home Feed & Description Bloat Shelves
      sweepHomeAndDescriptionShelves();
    }} catch (_) {{}}
  }}

  var clutterDebounce = null;
  function scheduleClutterSweep(delayMs) {{
    if (clutterDebounce) clearTimeout(clutterDebounce);
    clutterDebounce = setTimeout(function () {{
      clutterDebounce = null;
      sweepClutterElements();
    }}, typeof delayMs === 'number' ? delayMs : 100);
  }}

  var observedContainers = new WeakSet();
  var clutterObserver = null;
  var homeFeedObserver = null;
  function attachScopedClutterObservers() {{
    if (typeof MutationObserver === 'undefined') return;
    if (!clutterObserver) {{
      clutterObserver = new MutationObserver(function () {{
        if (cfg.cleanUi) scheduleClutterSweep(100);
      }});
    }}
    var targets = [
      document.querySelector('ytd-popup-container'),
      document.querySelector('tp-yt-app-drawer'),
      document.querySelector('ytd-guide-renderer'),
      document.querySelector('#actions'),
      document.querySelector('#top-level-buttons-computed'),
      document.querySelector('ytd-masthead #end'),
    ];
    for (var i = 0; i < targets.length; i++) {{
      var t = targets[i];
      if (t && !observedContainers.has(t)) {{
        observedContainers.add(t);
        clutterObserver.observe(t, {{ childList: true, subtree: true }});
      }}
    }}
    // Observe Home feed top-level shelf additions ONLY (direct childList, zero subtree overhead!)
    if (!homeFeedObserver) {{
      homeFeedObserver = new MutationObserver(function () {{
        if (cfg.cleanUi) scheduleClutterSweep(180);
      }});
    }}
    var homeGrid = document.querySelector('ytd-browse ytd-rich-grid-renderer #contents');
    if (homeGrid && !observedContainers.has(homeGrid)) {{
      observedContainers.add(homeGrid);
      homeFeedObserver.observe(homeGrid, {{ childList: true, subtree: false }});
    }}
  }}

  // Instant clean sweep right after clicking Avatar, Guide ≡, or More (...) buttons so lazy popups appear already cleaned
  document.addEventListener('click', function (e) {{
    if (!cfg.cleanUi) return;
    var tgt = e && e.target && e.target.closest ? e.target.closest('#avatar-btn, #guide-button, ytd-menu-renderer button, #button-shape button') : null;
    if (tgt) {{
      attachScopedClutterObservers();
      scheduleClutterSweep(80);
    }}
  }}, true);

  function disableAmbientPref() {{
    if (!cfg.disableAmbientMode) return;
    try {{
      var k = 'yt-player-cinematics-enabled';
      var cur = window.localStorage && window.localStorage.getItem(k);
      if (!cur || cur.indexOf('false') === -1) {{
        window.localStorage.setItem(k, JSON.stringify({{ data: 'false', expiration: Date.now() + 31536000000, creation: Date.now() }}));
      }}
    }} catch (_) {{}}
  }}

  window.__auraYtApplyTheme = function (nextTheme) {{
    if (nextTheme && typeof nextTheme === 'object') {{
      activeTheme = Object.assign({{}}, activeTheme, nextTheme);
    }}
    applyThemeVars();
    ensureStyles();
  }};

  window.__auraYtApplyConfig = function (nextCfg) {{
    var prevPip = Boolean(cfg.pipMode);
    if (nextCfg && typeof nextCfg === 'object') {{
      if (typeof nextCfg.disableAmbientMode === 'boolean') cfg.disableAmbientMode = nextCfg.disableAmbientMode;
      if (typeof nextCfg.disableHoverPreview === 'boolean') cfg.disableHoverPreview = nextCfg.disableHoverPreview;
      if (typeof nextCfg.auraTheme === 'boolean') cfg.auraTheme = nextCfg.auraTheme;
      if (typeof nextCfg.accentPlayer === 'boolean') cfg.accentPlayer = nextCfg.accentPlayer;
      if (typeof nextCfg.cleanUi === 'boolean') cfg.cleanUi = nextCfg.cleanUi;
      if (typeof nextCfg.hideShorts === 'boolean') cfg.hideShorts = nextCfg.hideShorts;
      if (typeof nextCfg.hideEndscreen === 'boolean') cfg.hideEndscreen = nextCfg.hideEndscreen;
      if (typeof nextCfg.compactHeader === 'boolean') cfg.compactHeader = nextCfg.compactHeader;
      if (typeof nextCfg.cinemaCompact === 'boolean') cfg.cinemaCompact = nextCfg.cinemaCompact;
      if (typeof nextCfg.pipMode === 'boolean') cfg.pipMode = nextCfg.pipMode;
      if (typeof nextCfg.pipLocked === 'boolean') cfg.pipLocked = nextCfg.pipLocked;
    }}
    disableAmbientPref();
    applyThemeVars();
    syncHtmlClasses();
    ensureStyles();
    if (cfg.cleanUi) {{
      attachScopedClutterObservers();
      sweepClutterElements();
    }} else {{
      clearAuraHiddenMarks();
    }}
    if (prevPip !== Boolean(cfg.pipMode)) {{
      try {{
        window.dispatchEvent(new Event('resize'));
        setTimeout(function () {{
          try {{ window.dispatchEvent(new Event('resize')); }} catch (_) {{}}
        }}, 70);
      }} catch (_) {{}}
    }}
  }};

  function isPreviewVideo(el) {{
    if (!el || !el.closest) return false;
    return Boolean(el.closest('ytd-video-preview, #video-preview, #video-preview-container, ytd-moving-thumbnail-renderer'));
  }}

  function getMainVideo() {{
    try {{
      var v = document.querySelector('#movie_player video.html5-main-video');
      if (v) return v;
      v = document.querySelector('#shorts-player video');
      if (v) return v;
      var all = document.querySelectorAll('video');
      for (var i = 0; i < all.length; i++) {{
        if (!isPreviewVideo(all[i])) return all[i];
      }}
    }} catch (_) {{}}
    return null;
  }}

  function extractVideoIdFromUrl(rawUrl) {{
    try {{
      var m = String(rawUrl || '').match(/(?:[?&]v=|\\/shorts\\/|\\/live\\/|youtu\\.be\\/)([A-Za-z0-9_-]{{11}})/);
      return m ? m[1] : '';
    }} catch (_) {{
      return '';
    }}
  }}

  function extractChannelName() {{
    try {{
      var selectors = [
        'ytd-watch-metadata ytd-channel-name #text a',
        'ytd-video-owner-renderer #channel-name a',
        '#owner #channel-name a',
        'ytd-reel-player-header-renderer #channel-name a',
        'ytd-channel-name a',
      ];
      for (var i = 0; i < selectors.length; i++) {{
        var el = document.querySelector(selectors[i]);
        if (el && el.textContent && el.textContent.trim()) {{
          return el.textContent.trim();
        }}
      }}
    }} catch (_) {{}}
    return 'YouTube';
  }}

  function isVideoRoute() {{
    try {{
      var p = (window.location && window.location.pathname || '').toLowerCase();
      return p === '/watch' || p.indexOf('/watch/') === 0 || p.indexOf('/shorts/') === 0 || p.indexOf('/live/') === 0;
    }} catch (_) {{
      return false;
    }}
  }}

  function findActiveLikeButton() {{
    try {{
      var p = (window.location && window.location.pathname || '').toLowerCase();
      var selectors = p.indexOf('/shorts/') === 0
        ? [
            'ytd-reel-video-renderer[is-active] #like-button button',
            'ytd-reel-video-renderer[is-active] like-button-view-model button',
            'ytd-shorts like-button-view-model button',
            '#like-button button',
          ]
        : [
            'ytd-watch-metadata like-button-view-model button',
            'ytd-watch-metadata #segmented-like-button button',
            '#top-level-buttons-computed like-button-view-model button',
            '#segmented-like-button button',
            'like-button-view-model button',
            'ytd-toggle-button-renderer#like-button button',
          ];
      for (var i = 0; i < selectors.length; i++) {{
        var btn = document.querySelector(selectors[i]);
        if (btn && !btn.disabled) {{
          return btn;
        }}
      }}
    }} catch (_) {{}}
    return null;
  }}

  function detectIsLiked() {{
    try {{
      var btn = findActiveLikeButton();
      if (!btn) return false;
      var ap = String(btn.getAttribute('aria-pressed') || '').toLowerCase();
      if (ap === 'true') return true;
      if (ap === 'false') return false;
      if (btn.classList && (btn.classList.contains('style-default-active') || btn.classList.contains('yt-spec-button-shape-next--filled'))) {{
        return true;
      }}
    }} catch (_) {{}}
    return false;
  }}

  function detectQualityAndLive(mp) {{
    var isLive = false;
    var label = 'YouTube';
    try {{
      var liveBadge = document.querySelector('#movie_player .ytp-live-badge');
      if (liveBadge && liveBadge.offsetParent !== null) {{
        var cs = window.getComputedStyle(liveBadge);
        if (cs && cs.display !== 'none' && cs.visibility !== 'hidden') {{
          isLive = true;
          label = 'LIVE';
        }}
      }}
      if (!isLive && mp && typeof mp.getPlaybackQualityLabel === 'function') {{
        var ql = String(mp.getPlaybackQualityLabel() || '').trim();
        if (ql) {{
          if (ql.indexOf('2160') >= 0) label = '4K';
          else if (ql.indexOf('4320') >= 0) label = '8K';
          else if (ql.indexOf('1440') >= 0) label = '2K';
          else label = ql.replace(/\\s+HD$/i, '').slice(0, 12);
        }}
      }}
      if (!isLive && (window.location.pathname || '').toLowerCase().indexOf('/shorts/') === 0) {{
        label = 'Shorts';
      }}
    }} catch (_) {{}}
    return {{ isLive: isLive, label: label }};
  }}

  function readMediaSnapshot() {{
    var url = String(window.location.href || '');
    var title = cleanTitle();
    var channel = extractChannelName();
    var vid = extractVideoIdFromUrl(url);
    var thumb = vid ? ('https://i.ytimg.com/vi/' + vid + '/hqdefault.jpg') : '';
    var onVideoPage = isVideoRoute();
    var v = getMainVideo();
    var mp = document.getElementById('movie_player');
    var playing = false;
    var curTime = 0;
    var dur = 0;
    var volPct = 100;
    var muted = false;
    try {{
      if (v) {{
        playing = Boolean(!v.paused && !v.ended && v.readyState >= 1);
        curTime = isFinite(v.currentTime) ? Number(v.currentTime) : 0;
        dur = isFinite(v.duration) ? Number(v.duration) : 0;
        volPct = Math.round(Math.max(0, Math.min(1, Number(v.volume))) * 100);
        muted = Boolean(v.muted || volPct === 0);
      }}
      if (mp && typeof mp.getVolume === 'function') {{
        var mpv = Number(mp.getVolume());
        if (isFinite(mpv)) volPct = Math.round(Math.max(0, Math.min(100, mpv)));
      }}
      if (mp && typeof mp.isMuted === 'function') {{
        muted = Boolean(mp.isMuted());
      }}
    }} catch (_) {{}}
    var qInfo = onVideoPage ? detectQualityAndLive(mp) : {{ isLive: false, label: 'YouTube' }};
    var liked = detectIsLiked();
    var hasVid = Boolean(onVideoPage && (v || vid));
    return {{
      ok: true,
      url: url,
      title: title,
      channel: channel,
      video_id: vid,
      thumbnail: thumb,
      thumbnail_url: thumb,
      is_playing: playing,
      current_time: Math.round(curTime * 10) / 10,
      duration: Math.round(dur * 10) / 10,
      volume: volPct,
      volume_percent: volPct,
      muted: muted,
      is_liked: liked,
      has_video: hasVid,
      quality_label: qInfo.label,
      is_live: qInfo.isLive
    }};
  }}

  window.__auraYtControl = function (action, value) {{
    try {{
      var act = String(action || '').toLowerCase();
      var v = getMainVideo();
      var mp = document.getElementById('movie_player');
      var likeOverride = null;

      if (act === 'play_pause') {{
        if (v) {{
          if (v.paused || v.ended) {{
            if (mp && typeof mp.playVideo === 'function') mp.playVideo();
            else v.play().catch(function () {{}});
          }} else {{
            if (mp && typeof mp.pauseVideo === 'function') mp.pauseVideo();
            else v.pause();
          }}
        }}
      }} else if (act === 'pause') {{
        if (mp && typeof mp.pauseVideo === 'function') mp.pauseVideo();
        else if (v && !v.paused) v.pause();
      }} else if (act === 'play') {{
        if (mp && typeof mp.playVideo === 'function') mp.playVideo();
        else if (v && v.paused) v.play().catch(function () {{}});
      }} else if (act === 'seek_back' || act === 'seek_fwd') {{
        var delta = typeof value === 'number' && isFinite(value) ? value : (act === 'seek_back' ? -10 : 10);
        if (v) {{
          var d = isFinite(v.duration) && v.duration > 0 ? v.duration : 999999;
          var nextT = Math.max(0, Math.min(d, (Number(v.currentTime) || 0) + delta));
          if (mp && typeof mp.seekTo === 'function') mp.seekTo(nextT, true);
          else v.currentTime = nextT;
        }}
      }} else if (act === 'seek_abs' || act === 'seek_to') {{
        if (v && typeof value === 'number' && isFinite(value)) {{
          var d2 = isFinite(v.duration) && v.duration > 0 ? v.duration : 999999;
          var targetT = Math.max(0, Math.min(d2, value));
          if (mp && typeof mp.seekTo === 'function') mp.seekTo(targetT, true);
          else v.currentTime = targetT;
        }}
      }} else if (act === 'next') {{
        var nextBtn = document.querySelector('.ytp-next-button');
        if (nextBtn && nextBtn.getAttribute('href')) {{
          nextBtn.click();
        }} else if (mp && typeof mp.nextVideo === 'function') {{
          mp.nextVideo();
        }} else if (nextBtn) {{
          nextBtn.click();
        }}
      }} else if (act === 'prev') {{
        if (v && Number(v.currentTime) > 4.0) {{
          if (mp && typeof mp.seekTo === 'function') mp.seekTo(0, true);
          else v.currentTime = 0;
        }} else {{
          var prevBtn = document.querySelector('.ytp-prev-button');
          if (prevBtn && prevBtn.style.display !== 'none' && prevBtn.offsetParent !== null) {{
            prevBtn.click();
          }} else if (mp && typeof mp.previousVideo === 'function') {{
            mp.previousVideo();
          }} else {{
            window.history.back();
          }}
        }}
      }} else if (act === 'set_volume') {{
        if (typeof value === 'number' && isFinite(value)) {{
          var targetVol = Math.max(0, Math.min(100, Math.round(value)));
          if (mp && typeof mp.setVolume === 'function') {{
            if (targetVol > 0 && typeof mp.unMute === 'function') mp.unMute();
            mp.setVolume(targetVol);
            if (targetVol === 0 && typeof mp.mute === 'function') mp.mute();
          }}
          if (v) {{
            v.volume = targetVol / 100.0;
            v.muted = (targetVol === 0);
          }}
        }}
      }} else if (act === 'vol_up' || act === 'vol_down') {{
        var step = typeof value === 'number' && isFinite(value) ? value : (act === 'vol_up' ? 10 : -10);
        var curSnap = readMediaSnapshot();
        var nextVol = Math.max(0, Math.min(100, (curSnap.muted && step > 0 ? 0 : curSnap.volume_percent) + step));
        if (mp && typeof mp.setVolume === 'function') {{
          if (nextVol > 0 && typeof mp.unMute === 'function') mp.unMute();
          mp.setVolume(nextVol);
          if (nextVol === 0 && typeof mp.mute === 'function') mp.mute();
        }}
        if (v) {{
          v.volume = nextVol / 100.0;
          v.muted = (nextVol === 0);
        }}
      }} else if (act === 'mute_toggle') {{
        var curM = readMediaSnapshot().muted;
        if (mp && typeof mp.mute === 'function' && typeof mp.unMute === 'function') {{
          if (curM) mp.unMute(); else mp.mute();
        }}
        if (v) v.muted = !curM;
      }} else if (act === 'toggle_like') {{
        var likeBtn = findActiveLikeButton();
        if (likeBtn) {{
          var beforeLiked = detectIsLiked();
          likeBtn.click();
          var afterLiked = detectIsLiked();
          likeOverride = (afterLiked !== beforeLiked) ? afterLiked : !beforeLiked;
          setTimeout(function () {{ scheduleReport(true); }}, 260);
        }} else {{
          var noBtnSnap = readMediaSnapshot();
          noBtnSnap.ok = false;
          noBtnSnap.error = 'Butonul Like nu este disponibil pe această pagină.';
          return noBtnSnap;
        }}
      }} else if (act === 'toggle_guide') {{
        var nextGuide = typeof window.__auraYtToggleGuide === 'function' ? window.__auraYtToggleGuide() : false;
        var gSnap = readMediaSnapshot();
        gSnap.guide_open = Boolean(nextGuide);
        return gSnap;
      }}
      scheduleReport(true);
      var outSnap = readMediaSnapshot();
      if (typeof likeOverride === 'boolean') {{
        outSnap.is_liked = likeOverride;
      }}
      return outSnap;
    }} catch (err) {{
      return {{ ok: false, error: String(err) }};
    }}
  }};

  /* ---- On-Demand Guide Drawer Toggle (Closed by default under Clean UI) ---- */
  function ensureGuideBackdrop() {{
    try {{
      var bd = document.getElementById('aura-yt-guide-backdrop');
      if (!bd && document.body) {{
        bd = document.createElement('div');
        bd.id = 'aura-yt-guide-backdrop';
        bd.addEventListener('click', function () {{ setGuideOpen(false); }});
        document.body.appendChild(bd);
      }}
      return bd;
    }} catch (_) {{
      return null;
    }}
  }}

  function setGuideOpen(openState) {{
    try {{
      var docEl = document.documentElement;
      if (!docEl) return false;
      var want = Boolean(openState);
      if (want) {{
        ensureGuideBackdrop();
        // Ask YouTube's drawer to populate sections if lazy
        var drawer = document.querySelector('tp-yt-app-drawer#guide');
        if (drawer) {{
          try {{ drawer.opened = true; }} catch (_) {{}}
        }}
        var hasSections = document.querySelector('ytd-guide-renderer ytd-guide-section-renderer');
        if (!hasSections) {{
          var gBtn = document.querySelector('#guide-button button, button#button[aria-label*="Ghid" i], button#button[aria-label*="Guide" i]');
          if (gBtn) {{
            try {{ gBtn.click(); }} catch (_) {{}}
          }}
        }}
        docEl.classList.add('aura-yt-guide-open');
        scheduleClutterSweep(60);
      }} else {{
        docEl.classList.remove('aura-yt-guide-open');
      }}
      try {{
        if (window.chrome && window.chrome.webview && window.chrome.webview.postMessage) {{
          window.chrome.webview.postMessage(JSON.stringify({{ type: 'yt_guide', open: want }}));
        }}
      }} catch (_) {{}}
      return want;
    }} catch (_) {{
      return false;
    }}
  }}

  window.__auraYtToggleGuide = function (forceState) {{
    var docEl = document.documentElement;
    var cur = Boolean(docEl && docEl.classList.contains('aura-yt-guide-open'));
    var next = typeof forceState === 'boolean' ? forceState : !cur;
    return setGuideOpen(next);
  }};

  document.addEventListener('keydown', function (e) {{
    if (e && e.key === 'Escape' && document.documentElement && document.documentElement.classList.contains('aura-yt-guide-open')) {{
      setGuideOpen(false);
    }}
  }}, true);

  document.addEventListener('click', function (e) {{
    if (!document.documentElement || !document.documentElement.classList.contains('aura-yt-guide-open')) return;
    var link = e && e.target && e.target.closest ? e.target.closest('tp-yt-app-drawer#guide a[href]') : null;
    if (link) {{
      setTimeout(function () {{ setGuideOpen(false); }}, 40);
    }}
  }}, true);

  /* ---- Smooth Obsidian In-Page Loading Bar, Skeleton Veil & Fast SPA Navigation ---- */
  var navLoaderActive = false;
  var navSpaStarted = false;
  var navFailsafeTimer = null;
  var navStepTimer = null;
  var navHideTimer = null;

  function postNavState(isLoading, targetUrl) {{
    try {{
      if (window.chrome && window.chrome.webview && window.chrome.webview.postMessage) {{
        window.chrome.webview.postMessage(JSON.stringify({{
          type: 'yt_nav',
          loading: Boolean(isLoading),
          url: String(targetUrl || window.location.href || '')
        }}));
      }}
    }} catch (_) {{}}
  }}

  function labelForYouTubeUrl(rawUrl) {{
    try {{
      var u = new URL(String(rawUrl || ''), 'https://www.youtube.com');
      var p = (u.pathname || '/').toLowerCase();
      if (p === '/' || p === '') return 'Se încarcă Acasă...';
      if (p.indexOf('/feed/subscriptions') === 0) return 'Se încarcă Abonamentele...';
      if (p.indexOf('/feed/history') === 0) return 'Se încarcă Istoricul...';
      if (p.indexOf('/results') === 0) {{
        var q = (u.searchParams.get('search_query') || '').trim();
        return q ? ('Se caută „' + q.slice(0, 38) + '”...') : 'Se caută pe YouTube...';
      }}
      if (p.indexOf('/watch') === 0 || p.indexOf('/shorts') === 0) return 'Se încarcă videoclipul...';
    }} catch (_) {{}}
    return 'Se încarcă YouTube...';
  }}

  function ensureNavLoaderDom() {{
    try {{
      var host = document.body || document.documentElement;
      if (!host) return {{ bar: null, fill: null, veil: null, label: null }};
      var bar = document.getElementById('aura-yt-progress-bar');
      var fill = document.getElementById('aura-yt-progress-fill');
      if (!bar) {{
        bar = document.createElement('div');
        bar.id = 'aura-yt-progress-bar';
        fill = document.createElement('div');
        fill.id = 'aura-yt-progress-fill';
        bar.appendChild(fill);
        host.appendChild(bar);
      }}
      var veil = document.getElementById('aura-yt-nav-veil');
      var label = document.getElementById('aura-yt-veil-label');
      if (!veil && document.body) {{
        // Strictly Trusted-Types-safe DOM creation (YouTube CSP blocks raw innerHTML!)
        var mk = function (tag, cls) {{
          var el = document.createElement(tag);
          if (cls) el.className = cls;
          return el;
        }};
        veil = mk('div', '');
        veil.id = 'aura-yt-nav-veil';

        var head = mk('div', 'aura-yt-veil-head');
        var pill = mk('div', 'aura-yt-veil-pill');
        var spin = mk('span', 'aura-yt-veil-spinner');
        label = mk('span', '');
        label.id = 'aura-yt-veil-label';
        label.textContent = 'Se încarcă YouTube...';
        pill.appendChild(spin);
        pill.appendChild(label);
        head.appendChild(pill);

        var chipsWrap = mk('div', 'aura-yt-veil-chips');
        var widths = [64, 78, 86, 68, 74, 96, 82];
        for (var c = 0; c < widths.length; c++) {{
          var ch = mk('div', 'aura-yt-skel-chip aura-yt-skel-shimmer');
          ch.style.width = widths[c] + 'px';
          chipsWrap.appendChild(ch);
        }}
        head.appendChild(chipsWrap);
        veil.appendChild(head);

        var grid = mk('div', 'aura-yt-veil-grid');
        for (var k = 0; k < 8; k++) {{
          var card = mk('div', 'aura-yt-skel-card');
          card.appendChild(mk('div', 'aura-yt-skel-thumb aura-yt-skel-shimmer'));
          var meta = mk('div', 'aura-yt-skel-meta');
          meta.appendChild(mk('div', 'aura-yt-skel-ava aura-yt-skel-shimmer'));
          var lines = mk('div', 'aura-yt-skel-lines');
          lines.appendChild(mk('div', 'aura-yt-skel-line aura-yt-skel-shimmer'));
          lines.appendChild(mk('div', 'aura-yt-skel-line short aura-yt-skel-shimmer'));
          meta.appendChild(lines);
          card.appendChild(meta);
          grid.appendChild(card);
        }}
        veil.appendChild(grid);
        document.body.appendChild(veil);
      }}
      return {{ bar: bar, fill: fill, veil: veil, label: label }};
    }} catch (_) {{
      return {{ bar: null, fill: null, veil: null, label: null }};
    }}
  }}

  window.__auraYtShowLoader = function (labelText, withVeil) {{
    try {{
      if (navHideTimer) {{ clearTimeout(navHideTimer); navHideTimer = null; }}
      if (navStepTimer) {{ clearTimeout(navStepTimer); navStepTimer = null; }}
      if (navFailsafeTimer) {{ clearTimeout(navFailsafeTimer); navFailsafeTimer = null; }}
      ensureStyles();
      var els = ensureNavLoaderDom();
      navLoaderActive = true;
      if (els.bar && els.fill) {{
        els.bar.classList.add('active');
        els.fill.style.transition = 'none';
        els.fill.style.transform = 'scaleX(0.14)';
        void els.fill.offsetWidth;
        els.fill.style.transition = 'transform 0.36s cubic-bezier(0.22, 1, 0.36, 1)';
        els.fill.style.transform = 'scaleX(0.58)';
        navStepTimer = setTimeout(function () {{
          if (navLoaderActive && els.fill) {{
            els.fill.style.transition = 'transform 1.6s cubic-bezier(0.15, 0.85, 0.35, 1)';
            els.fill.style.transform = 'scaleX(0.86)';
          }}
        }}, 260);
      }}
      if (els.veil && withVeil) {{
        if (els.label) els.label.textContent = labelText || 'Se încarcă YouTube...';
        els.veil.classList.add('visible');
      }}
      navFailsafeTimer = setTimeout(function () {{
        window.__auraYtHideLoader();
      }}, 4200);
    }} catch (_) {{}}
  }};

  window.__auraYtHideLoader = function () {{
    try {{
      if (navStepTimer) {{ clearTimeout(navStepTimer); navStepTimer = null; }}
      if (navFailsafeTimer) {{ clearTimeout(navFailsafeTimer); navFailsafeTimer = null; }}
      navLoaderActive = false;
      var bar = document.getElementById('aura-yt-progress-bar');
      var fill = document.getElementById('aura-yt-progress-fill');
      var veil = document.getElementById('aura-yt-nav-veil');
      if (fill) {{
        fill.style.transition = 'transform 0.16s ease-out';
        fill.style.transform = 'scaleX(1)';
      }}
      if (veil) {{
        veil.classList.remove('visible');
      }}
      if (navHideTimer) clearTimeout(navHideTimer);
      navHideTimer = setTimeout(function () {{
        navHideTimer = null;
        if (!navLoaderActive && bar && fill) {{
          bar.classList.remove('active');
          fill.style.transition = 'none';
          fill.style.transform = 'scaleX(0)';
        }}
      }}, 210);
      postNavState(false);
    }} catch (_) {{}}
  }};

  window.__auraYtNavigate = function (targetUrl, customLabel) {{
    try {{
      var clean = String(targetUrl || '').trim();
      if (!clean) return false;
      setGuideOpen(false);
      var lbl = customLabel || labelForYouTubeUrl(clean);
      window.__auraYtShowLoader(lbl, true);
      postNavState(true, clean);

      var u = null;
      try {{ u = new URL(clean, 'https://www.youtube.com'); }} catch (_) {{}}
      var targetHost = u ? u.hostname.toLowerCase() : '';
      var targetPath = u ? (u.pathname || '/') : '/';
      var isSameYt = (targetHost === 'youtube.com' || targetHost === 'www.youtube.com');
      var isAccountRoute = targetPath.toLowerCase().indexOf('/account') === 0;

      if (!isSameYt || isAccountRoute) {{
        setTimeout(function () {{ window.location.assign(clean); }}, 20);
        return true;
      }}

      var startHref = String(window.location.href || '');
      navSpaStarted = false;
      var triedSpa = false;

      // 1. Fast native SPA search via YouTube's own search form when on youtube.com
      if (targetPath.toLowerCase() === '/results' && u.searchParams.get('search_query')) {{
        var q = String(u.searchParams.get('search_query') || '').trim();
        var sInput = document.querySelector('yt-searchbox input.ytSearchboxComponentInput, ytd-searchbox input#search, input[name="search_query"]');
        if (sInput && q) {{
          try {{
            var proto = window.HTMLInputElement && window.HTMLInputElement.prototype;
            var desc = proto ? Object.getOwnPropertyDescriptor(proto, 'value') : null;
            if (desc && typeof desc.set === 'function') desc.set.call(sInput, q);
            else sInput.value = q;
            sInput.dispatchEvent(new Event('input', {{ bubbles: true }}));
            sInput.dispatchEvent(new Event('change', {{ bubbles: true }}));
            var sBtn = document.querySelector('yt-searchbox button.ytSearchboxComponentSearchButton, ytd-searchbox button#search-icon-legacy');
            var sForm = sInput.closest ? sInput.closest('form') : null;
            if (sBtn) {{
              sBtn.click();
              triedSpa = true;
            }} else if (sForm && typeof sForm.requestSubmit === 'function') {{
              sForm.requestSubmit();
              triedSpa = true;
            }}
          }} catch (_) {{}}
        }}
      }} else if (targetPath === '/' || targetPath === '/feed/subscriptions' || targetPath === '/feed/history') {{
        // 2. Fast native SPA feed switch via YouTube's existing hidden guide/logo anchor
        var anchorSelectors = targetPath === '/'
          ? ['ytd-guide-entry-renderer a[href="/"]', 'ytd-mini-guide-entry-renderer a[href="/"]', 'ytd-topbar-logo-renderer a#logo']
          : ['ytd-guide-entry-renderer a[href="' + targetPath + '"]', 'ytd-mini-guide-entry-renderer a[href="' + targetPath + '"]'];
        for (var i = 0; i < anchorSelectors.length; i++) {{
          var aEl = document.querySelector(anchorSelectors[i]);
          if (aEl) {{
            try {{
              aEl.click();
              triedSpa = true;
              break;
            }} catch (_) {{}}
          }}
        }}
      }}

      // Guaranteed fallback: if native SPA didn't engage within 220ms, perform standard navigation seamlessly under the veil
      setTimeout(function () {{
        if (!navSpaStarted && String(window.location.href || '') === startHref) {{
          window.location.assign(clean);
        }}
      }}, triedSpa ? 220 : 25);
      return true;
    }} catch (_) {{
      try {{ window.location.assign(targetUrl); }} catch (__) {{}}
      return false;
    }}
  }};

  window.__auraYtPauseAll = function () {{
    try {{
      var vids = document.querySelectorAll('video');
      for (var i = 0; i < vids.length; i++) {{
        try {{
          if (!vids[i].paused) vids[i].pause();
        }} catch (_) {{}}
      }}
    }} catch (_) {{}}
    scheduleReport(true);
  }};

  function cleanupStaleDomOnNavigate() {{
    try {{
      // Release unused inline hover-preview video buffers & stale overlays after SPA navigation
      var previews = document.querySelectorAll('ytd-video-preview video, #video-preview video, ytd-moving-thumbnail-renderer video');
      for (var i = 0; i < previews.length; i++) {{
        try {{
          previews[i].pause();
          previews[i].removeAttribute('src');
          previews[i].load();
        }} catch (_) {{}}
      }}
      // Clear hidden off-screen comment threads if navigated away from /watch
      if (!isWatchRoute()) {{
        var staleComments = document.querySelectorAll('ytd-watch-flexy[hidden] ytd-comments #contents');
        for (var j = 0; j < staleComments.length; j++) {{
          if (staleComments[j].childElementCount > 25) {{
            staleComments[j].textContent = '';
          }}
        }}
      }}
    }} catch (_) {{}}
  }}

  function detectPlaying() {{
    try {{
      var vids = document.querySelectorAll('video');
      for (var i = 0; i < vids.length; i++) {{
        var v = vids[i];
        if (cfg.disableHoverPreview && isPreviewVideo(v)) continue;
        if (!v.paused && !v.ended && v.readyState >= 2) {{
          return true;
        }}
      }}
    }} catch (_) {{}}
    return false;
  }}

  function cleanTitle() {{
    var t = (document.title || '').trim();
    if (t.endsWith(' - YouTube')) {{
      t = t.slice(0, -10).trim();
    }}
    return t || 'YouTube';
  }}

  function detectSignedIn() {{
    try {{
      if (document.querySelector('button#avatar-btn, ytd-topbar-menu-button-renderer #avatar-btn')) return true;
      if (document.querySelector('ytd-masthead a[href*="accounts.google.com/ServiceLogin"]')) return false;
    }} catch (_) {{}}
    return null;
  }}

  var lastPayloadKey = '';
  var reportTimer = null;

  function sendState(force) {{
    try {{
      if (!window.chrome || !window.chrome.webview || !window.chrome.webview.postMessage) return;
      var snap = readMediaSnapshot();
      var playing = Boolean(snap.has_video && (detectPlaying() || snap.is_playing));
      var signedIn = detectSignedIn();
      var key = snap.url + '|' + snap.title + '|' + snap.channel + '|' + (playing ? '1' : '0') + '|' + String(signedIn) + '|' + snap.volume_percent + '|' + (snap.muted ? '1' : '0') + '|' + (snap.is_liked ? '1' : '0') + '|' + (snap.has_video ? '1' : '0') + '|' + snap.quality_label;
      if (!force && key === lastPayloadKey) return;
      lastPayloadKey = key;
      window.chrome.webview.postMessage(JSON.stringify({{
        type: 'yt_state',
        url: snap.url,
        title: snap.title,
        channel: snap.channel,
        videoId: snap.video_id,
        thumbnailUrl: snap.thumbnail_url,
        currentTime: snap.current_time,
        duration: snap.duration,
        volume: snap.volume_percent,
        muted: snap.muted,
        isPlaying: playing,
        isLiked: Boolean(snap.is_liked),
        hasVideo: Boolean(snap.has_video),
        qualityLabel: snap.quality_label || 'YouTube',
        isLive: Boolean(snap.is_live),
        signedIn: signedIn
      }}));
    }} catch (_) {{}}
  }}

  function scheduleReport(force) {{
    if (reportTimer) clearTimeout(reportTimer);
    reportTimer = setTimeout(function () {{
      reportTimer = null;
      sendState(Boolean(force));
    }}, force ? 40 : 120);
  }}

  // Stop any hover-preview <video> immediately if hover preview blocking is active
  document.addEventListener('play', function (e) {{
    var target = e && e.target;
    if (target && target.tagName === 'VIDEO') {{
      if (cfg.disableHoverPreview && isPreviewVideo(target)) {{
        try {{ target.pause(); target.muted = true; }} catch (_) {{}}
        return;
      }}
      scheduleReport(true);
    }}
  }}, true);

  ['pause', 'ended', 'emptied', 'seeked', 'loadedmetadata', 'volumechange'].forEach(function (evName) {{
    document.addEventListener(evName, function (e) {{
      var target = e && e.target;
      if (target && target.tagName === 'VIDEO' && !isPreviewVideo(target)) {{
        scheduleReport(evName === 'pause' || evName === 'ended' || evName === 'seeked');
      }}
    }}, true);
  }});

  // Lightweight 1s timeline sync ONLY while video is actively playing AND page is visible (zero idle overhead)
  setInterval(function () {{
    if (!document.hidden && detectPlaying()) {{
      sendState(true);
    }}
  }}, 1000);

  // Sync Like/Dislike button clicks inside YouTube back to NOXTRIX Bottom Bar immediately
  document.addEventListener('click', function (e) {{
    var lk = e && e.target && e.target.closest ? e.target.closest('like-button-view-model, #segmented-like-button, #like-button, dislike-button-view-model, #segmented-dislike-button') : null;
    if (lk) {{
      setTimeout(function () {{ scheduleReport(true); }}, 180);
    }}
  }}, true);

  // SPA navigation events (event-driven, zero polling overhead!)
  window.addEventListener('yt-navigate-start', function (ev) {{
    navSpaStarted = true;
    setGuideOpen(false);
    var nextUrl = '';
    try {{
      var ep = ev && ev.detail && ev.detail.endpoint;
      var u = ep && ep.commandMetadata && ep.commandMetadata.webCommandMetadata && ep.commandMetadata.webCommandMetadata.url;
      if (u) nextUrl = 'https://www.youtube.com' + u;
    }} catch (_) {{}}
    window.__auraYtShowLoader(labelForYouTubeUrl(nextUrl || window.location.href), false);
    postNavState(true, nextUrl || window.location.href);
  }}, true);

  window.addEventListener('yt-navigate-error', function () {{
    window.__auraYtHideLoader();
  }}, true);

  ['yt-navigate-finish', 'yt-page-data-updated', 'popstate', 'hashchange'].forEach(function (evName) {{
    window.addEventListener(evName, function () {{
      setGuideOpen(false);
      applyThemeVars();
      syncHtmlClasses();
      ensureStyles();
      attachScopedClutterObservers();
      scheduleClutterSweep(120);
      if (evName === 'yt-navigate-finish') {{
        cleanupStaleDomOnNavigate();
        try {{ window.dispatchEvent(new Event('resize')); }} catch (_) {{}}
      }}
      if (evName === 'yt-navigate-finish' || evName === 'yt-page-data-updated') {{
        setTimeout(function () {{ window.__auraYtHideLoader(); }}, 110);
      }}
      scheduleReport(true);
    }}, true);
  }});

  function onDomReady() {{
    disableAmbientPref();
    applyThemeVars();
    syncHtmlClasses();
    ensureStyles();
    ensureNavLoaderDom();
    if (!document.querySelector('ytd-rich-item-renderer, ytd-video-renderer, #movie_player video')) {{
      window.__auraYtShowLoader(labelForYouTubeUrl(window.location.href), false);
    }}
    attachScopedClutterObservers();
    scheduleClutterSweep(100);
    // Let YouTube's grid recalculate columns across 100% width once left guide is hidden
    setTimeout(function () {{
      try {{ window.dispatchEvent(new Event('resize')); }} catch (_) {{}}
    }}, 120);
    setTimeout(function () {{
      if (navLoaderActive) window.__auraYtHideLoader();
    }}, 900);
    try {{
      var titleEl = document.querySelector('title');
      if (titleEl && typeof MutationObserver !== 'undefined') {{
        var mo = new MutationObserver(function () {{ scheduleReport(false); }});
        mo.observe(titleEl, {{ childList: true, characterData: true, subtree: true }});
      }}
    }} catch (_) {{}}
    scheduleReport(true);
  }}

  // Apply CSS vars + classes immediately before first paint to prevent any flash!
  disableAmbientPref();
  applyThemeVars();
  syncHtmlClasses();
  ensureStyles();
  if (document.readyState === 'loading') {{
    document.addEventListener('DOMContentLoaded', onDomReady, {{ once: true }});
  }} else {{
    onDomReady();
  }}
}})();
"""


class YouTubeWebViewController:
    """Native Child Microsoft Edge WebView2 host for YouTube Lite inside Aura Music's WinForms window.

    - Lazy-initialized (0 MB RAM until first show_youtube call)
    - Dedicated persistent UserDataFolder for real Google Sign-In / YouTube Premium sessions
    - DPI-aware pixel-perfect bounds + native video fullscreen support
    - Aggressive Eco-RAM hibernation (MemoryUsageTargetLevel.Low + TrySuspendAsync + working-set trim)
    - Hard unload (Dispose -> 0 MB RAM while preserving login cookies on disk) + optional auto-unload timer
    """

    SUSPEND_DELAY_SECONDS = 4.0

    def __init__(self, profile_dir: Path = YT_PROFILE_DIR) -> None:
        self._profile_dir: Path = profile_dir
        self._lock = threading.RLock()
        self._form: Any = None
        self._webview: Any = None
        self._core: Any = None
        self._sync_scheduler: Any = None

        self._loaded: bool = False
        self._initializing: bool = False
        self._visible: bool = False
        self._temporary_hidden: bool = False
        self._suspended: bool = False
        self._is_video_fullscreen: bool = False
        self._was_window_fullscreen: bool = False

        self._url: str = YOUTUBE_HOME_URL
        self._title: str = "YouTube"
        self._channel: str = "YouTube"
        self._video_id: str = ""
        self._thumbnail_url: str = ""
        self._current_time: float = 0.0
        self._duration: float = 0.0
        self._volume_percent: int = 100
        self._muted: bool = False
        self._is_playing: bool = False
        self._is_liked: bool = False
        self._has_video: bool = False
        self._is_loading: bool = False
        self._guide_open: bool = False
        self._quality_label: str = "YouTube"
        self._is_live: bool = False
        self._is_doc_playing_audio: bool = False
        self._signed_in: bool = False
        self._can_go_back: bool = False
        self._can_go_forward: bool = False
        self._browser_pid: int = 0
        self._pending_nav_url: Optional[str] = None
        self._pending_cookies: list[dict[str, Any]] = []
        self._last_error: str = ""
        self._env_fallback_attempted: bool = False
        self._zen_ach_fired: bool = False

        # Latest requested CSS bounds {x, y, width, height, dpr, vw, vh}
        self._bounds: dict[str, float] = {
            "x": 224.0,
            "y": 84.0,
            "width": 960.0,
            "height": 640.0,
            "dpr": 1.0,
            "vw": 0.0,
            "vh": 0.0,
        }
        self._bounds_dispatch_pending: bool = False

        self._settings: dict[str, Any] = dict(DEFAULT_YOUTUBE_SETTINGS)
        self._theme: dict[str, str] = dict(DEFAULT_YOUTUBE_THEME)
        self._suspend_timer: Optional[threading.Timer] = None
        self._auto_unload_timer: Optional[threading.Timer] = None
        self._status_broadcaster: Optional[Callable[[dict[str, Any]], None]] = None
        self._overlay_broadcaster: Optional[Callable[[dict[str, Any]], None]] = None
        self._overlay_persister: Optional[Callable[[dict[str, Any]], None]] = None
        self._achievement_recorder: Optional[Callable[[str, dict[str, Any]], None]] = None
        self._last_broadcast_key: str = ""

        # Zero-RAM Pop-Out Overlay (Ghost Mode) state
        self._overlay: Optional[YouTubeOverlayWindow] = None
        self._popout_active: bool = False
        self._dock_tab_wanted_visible: bool = False
        self._overlay_locked: bool = True
        self._overlay_opacity: int = OVERLAY_DEFAULT_OPACITY
        self._overlay_width: int = OVERLAY_DEFAULT_W
        self._overlay_height: int = OVERLAY_DEFAULT_H
        self._overlay_x: Optional[int] = None
        self._overlay_y: Optional[int] = None

    # ------------------------------------------------------------------
    # Integration hooks
    # ------------------------------------------------------------------
    def set_status_broadcaster(self, fn: Optional[Callable[[dict[str, Any]], None]]) -> None:
        self._status_broadcaster = fn

    def set_overlay_broadcaster(self, fn: Optional[Callable[[dict[str, Any]], None]]) -> None:
        self._overlay_broadcaster = fn

    def set_overlay_persister(self, fn: Optional[Callable[[dict[str, Any]], None]]) -> None:
        self._overlay_persister = fn

    def set_achievement_recorder(self, fn: Optional[Callable[[str, dict[str, Any]], None]]) -> None:
        self._achievement_recorder = fn

    def _record_ach(self, event_type: str, payload: Optional[dict[str, Any]] = None) -> None:
        cb = self._achievement_recorder
        if not cb:
            return

        def _bg() -> None:
            try:
                cb(event_type, payload or {})
            except Exception:
                pass

        threading.Thread(target=_bg, daemon=True).start()

    def _persist_overlay_config_async(self) -> None:
        cb = self._overlay_persister
        if not cb:
            return
        with self._lock:
            patch = {
                "yt_overlay_locked": bool(self._overlay_locked),
                "yt_overlay_opacity": int(self._overlay_opacity),
                "yt_overlay_width": int(self._overlay_width),
                "yt_overlay_height": int(self._overlay_height),
                "yt_overlay_x": self._overlay_x,
                "yt_overlay_y": self._overlay_y,
            }

        def _bg() -> None:
            try:
                cb(patch)
            except Exception:
                pass

        threading.Thread(target=_bg, daemon=True).start()

    def _emit_overlay_state(self) -> None:
        cb = self._overlay_broadcaster
        if not cb:
            return
        try:
            cb(self.get_overlay_state())
        except Exception:
            pass

    def _ensure_overlay_instance(self) -> YouTubeOverlayWindow:
        if self._overlay is None:
            self._overlay = YouTubeOverlayWindow(
                on_dock_requested=lambda: self.exit_popout(),
                on_lock_toggled=lambda locked: self.configure_overlay(locked=bool(locked)),
                on_config_changed=self._on_overlay_geometry_changed_on_ui,
            )
            with self._lock:
                self._overlay.load_saved_config(
                    {
                        "yt_overlay_locked": self._overlay_locked,
                        "yt_overlay_opacity": self._overlay_opacity,
                        "yt_overlay_width": self._overlay_width,
                        "yt_overlay_height": self._overlay_height,
                        "yt_overlay_x": self._overlay_x,
                        "yt_overlay_y": self._overlay_y,
                    }
                )
        return self._overlay

    def _on_overlay_geometry_changed_on_ui(self, geo: dict[str, Any]) -> None:
        if not isinstance(geo, dict):
            return
        with self._lock:
            if "overlay_locked" in geo:
                self._overlay_locked = bool(geo["overlay_locked"])
                self._settings["yt_overlay_locked"] = self._overlay_locked
            if "overlay_opacity" in geo:
                self._overlay_opacity = clamp_overlay_opacity(geo["overlay_opacity"])
                self._settings["yt_overlay_opacity"] = self._overlay_opacity
            if "overlay_width" in geo or "overlay_height" in geo:
                w, h = clamp_overlay_size(
                    geo.get("overlay_width", self._overlay_width),
                    geo.get("overlay_height", self._overlay_height),
                )
                self._overlay_width = w
                self._overlay_height = h
                self._settings["yt_overlay_width"] = w
                self._settings["yt_overlay_height"] = h
            if "overlay_x" in geo:
                self._overlay_x = geo["overlay_x"]
                self._settings["yt_overlay_x"] = self._overlay_x
            if "overlay_y" in geo:
                self._overlay_y = geo["overlay_y"]
                self._settings["yt_overlay_y"] = self._overlay_y
        self._persist_overlay_config_async()
        self._emit_overlay_state()
        self._emit_status(force=True)

    def attach(self, form: Any) -> None:
        """Attach to the main pywebview WinForms Form on the STA UI thread.

        Does NOT instantiate WebView2 — preserves 0 MB RAM at startup.
        """
        if os.name != "nt" or form is None:
            return
        try:
            if getattr(form, "IsDisposed", False):
                return
            if getattr(form, "InvokeRequired", False):
                import System  # type: ignore

                form.BeginInvoke(System.Action(lambda: self.attach(form)))
                return

            with self._lock:
                if self._form is not None and self._form.Equals(form):
                    return
                self._form = form

            try:
                form.Resize += self._on_parent_form_resize
            except Exception:
                pass
            try:
                form.FormClosing += self._on_parent_form_closing
            except Exception:
                pass
            self._emit_status(force=True)
        except Exception:
            pass

    def is_desktop_available(self) -> bool:
        with self._lock:
            return bool(os.name == "nt" and self._form is not None and not getattr(self._form, "IsDisposed", False))

    def _run_on_ui(self, fn: Callable[[], None], wait: bool = False, timeout: float = 2.0) -> bool:
        """Safely marshal a callable onto the WinForms STA UI thread without GIL/SendMessage deadlocks."""
        with self._lock:
            form = self._form
        if os.name != "nt" or form is None:
            return False
        try:
            if getattr(form, "IsDisposed", False) or not getattr(form, "IsHandleCreated", False):
                return False
            if not getattr(form, "InvokeRequired", False):
                fn()
                return True

            import System  # type: ignore

            if not wait:
                form.BeginInvoke(System.Action(fn))
                return True

            done = threading.Event()

            def _wrapped() -> None:
                try:
                    fn()
                finally:
                    done.set()

            form.BeginInvoke(System.Action(_wrapped))
            return done.wait(timeout=max(0.05, float(timeout)))
        except Exception:
            return False

    def _emit_status(self, force: bool = False) -> None:
        cb = self._status_broadcaster
        if not cb:
            return
        st = self.get_status()
        key = (
            f"{st['desktop_available']}|{st['loaded']}|{st['visible']}|{st['suspended']}|"
            f"{st['is_loading']}|{st['guide_open']}|"
            f"{st['is_playing']}|{st['is_liked']}|{st['has_video']}|{st['quality_label']}|"
            f"{int(st['current_time'])}/{int(st['duration'])}|{st['volume_percent']}|{st['muted']}|"
            f"{st['signed_in']}|{st['is_video_fullscreen']}|{st['url']}|{st['title']}|"
            f"{st['can_go_back']}|{st['can_go_forward']}|{st['background_play']}|"
            f"{st['settings'].get('yt_bottom_bar_mode', 'youtube_controls')}|"
            f"{st['popout_active']}|{st['overlay_locked']}|{st['overlay_opacity']}|"
            f"{st['overlay_width']}x{st['overlay_height']}@{st['overlay_x']},{st['overlay_y']}"
        )
        if not force and key == self._last_broadcast_key:
            return
        self._last_broadcast_key = key
        try:
            cb(st)
        except Exception:
            pass

    # ------------------------------------------------------------------
    # Settings management
    # ------------------------------------------------------------------
    def get_settings(self) -> dict[str, Any]:
        with self._lock:
            return dict(self._settings)

    def apply_settings(self, patch: dict[str, Any]) -> dict[str, Any]:
        with self._lock:
            merged = dict(self._settings)
            for k, v in (patch or {}).items():
                if k in DEFAULT_YOUTUBE_SETTINGS and v is not None:
                    merged[k] = v
            prev = dict(self._settings)
            self._settings = normalize_youtube_settings(merged)
            cur = dict(self._settings)
            self._overlay_locked = bool(cur.get("yt_overlay_locked", True))
            self._overlay_opacity = clamp_overlay_opacity(cur.get("yt_overlay_opacity", OVERLAY_DEFAULT_OPACITY))
            self._overlay_width, self._overlay_height = clamp_overlay_size(
                cur.get("yt_overlay_width", OVERLAY_DEFAULT_W),
                cur.get("yt_overlay_height", OVERLAY_DEFAULT_H),
            )
            self._overlay_x = cur.get("yt_overlay_x")
            self._overlay_y = cur.get("yt_overlay_y")
            if self._overlay is not None and not self._popout_active:
                self._overlay.load_saved_config(cur)
            loaded = self._loaded
            visible = self._visible
            suspended = self._suspended
            temp_hidden = self._temporary_hidden
            popout = self._popout_active

        # Live-apply DOM performance, skin & de-clutter toggles if WebView2 is loaded and awake (zero reload!)
        skin_or_perf_keys = (
            "yt_disable_ambient_mode",
            "yt_disable_hover_preview",
            "yt_aura_theme",
            "yt_accent_player",
            "yt_clean_ui",
            "yt_hide_shorts",
            "yt_hide_endscreen",
            "yt_compact_header",
            "yt_cinema_compact",
        )
        if loaded and not suspended and any(prev.get(k) != cur.get(k) for k in skin_or_perf_keys):
            self._push_perf_config_to_page()
            if cur.get("yt_aura_theme") and cur.get("yt_clean_ui") and not self._zen_ach_fired:
                self._zen_ach_fired = True
                self._record_ach("yt_zen_used", {"aura_theme": True, "clean_ui": True})

        # If background_play was switched OFF while hidden (and NOT in Pop-Out!), schedule hibernation
        if loaded and not visible and not temp_hidden and not popout and not cur["yt_background_play"] and not suspended:
            self._schedule_suspend_timer()

        # Refresh auto-unload timer if currently suspended
        if loaded and suspended and not visible and not popout:
            self._schedule_auto_unload_timer()
        elif cur["yt_auto_unload_minutes"] <= 0:
            self._cancel_auto_unload_timer()

        self._emit_status(force=True)
        return cur

    def set_background_play(self, enabled: bool) -> dict[str, Any]:
        return self.apply_settings({"yt_background_play": bool(enabled)})

    def get_theme(self) -> dict[str, str]:
        with self._lock:
            return dict(self._theme)

    def set_theme(self, palette: dict[str, Any]) -> dict[str, str]:
        """Update active Aura Music theme palette and push live into YouTube WebView2 (zero reload)."""
        with self._lock:
            merged = dict(self._theme)
            if isinstance(palette, dict):
                merged.update({k: v for k, v in palette.items() if v is not None})
            next_theme = normalize_youtube_theme(merged)
            changed = next_theme != self._theme
            self._theme = next_theme
            loaded = self._loaded
            suspended = self._suspended

        if changed and loaded and not suspended:
            self._push_theme_to_page()
        if changed and self._overlay is not None:
            acc_rgb = next_theme.get("accent_rgb", "16, 185, 129")
            self._run_on_ui(lambda: self._overlay and self._overlay.set_accent_rgb_on_ui(acc_rgb))
        return next_theme

    def _build_live_config_js(self) -> str:
        with self._lock:
            cfg = dict(self._settings)
            pip_mode = bool(self._popout_active)
            pip_locked = bool(self._popout_active and self._overlay_locked)
        payload = json.dumps(
            {
                "disableAmbientMode": bool(cfg["yt_disable_ambient_mode"]),
                "disableHoverPreview": bool(cfg["yt_disable_hover_preview"]),
                "auraTheme": bool(cfg["yt_aura_theme"]),
                "accentPlayer": bool(cfg["yt_accent_player"]),
                "cleanUi": bool(cfg["yt_clean_ui"]),
                "hideShorts": bool(cfg["yt_hide_shorts"]),
                "hideEndscreen": bool(cfg["yt_hide_endscreen"]),
                "compactHeader": bool(cfg["yt_compact_header"]),
                "cinemaCompact": bool(cfg.get("yt_cinema_compact", False)),
                "pipMode": pip_mode,
                "pipLocked": pip_locked,
            }
        )
        return f"try{{if(window.__auraYtApplyConfig)window.__auraYtApplyConfig({payload});}}catch(_){{}}"

    def _build_live_theme_js(self) -> str:
        payload = json.dumps(self.get_theme())
        return f"try{{if(window.__auraYtApplyTheme)window.__auraYtApplyTheme({payload});}}catch(_){{}}"

    def _push_theme_to_page(self) -> None:
        script = self._build_live_theme_js()

        def _do() -> None:
            core = self._core
            if core is not None and not self._suspended:
                try:
                    core.ExecuteScriptAsync(script)
                except Exception:
                    pass

        self._run_on_ui(_do)

    def _push_perf_config_to_page(self) -> None:
        script = self._build_live_config_js()

        def _do() -> None:
            core = self._core
            if core is not None and not self._suspended:
                try:
                    core.ExecuteScriptAsync(script)
                except Exception:
                    pass

        self._run_on_ui(_do)

    # ------------------------------------------------------------------
    # Timers (Suspend & Auto-Unload)
    # ------------------------------------------------------------------
    def _cancel_suspend_timer(self) -> None:
        with self._lock:
            t = self._suspend_timer
            self._suspend_timer = None
        if t is not None:
            try:
                t.cancel()
            except Exception:
                pass

    def _cancel_auto_unload_timer(self) -> None:
        with self._lock:
            t = self._auto_unload_timer
            self._auto_unload_timer = None
        if t is not None:
            try:
                t.cancel()
            except Exception:
                pass

    def _cancel_all_timers(self) -> None:
        self._cancel_suspend_timer()
        self._cancel_auto_unload_timer()

    def _schedule_suspend_timer(self) -> None:
        self._cancel_suspend_timer()
        timer = threading.Timer(self.SUSPEND_DELAY_SECONDS, self._on_suspend_timer_fired)
        timer.daemon = True
        with self._lock:
            self._suspend_timer = timer
        timer.start()

    def _schedule_auto_unload_timer(self) -> None:
        self._cancel_auto_unload_timer()
        with self._lock:
            mins = int(self._settings.get("yt_auto_unload_minutes", 15))
        if mins <= 0:
            return
        timer = threading.Timer(float(mins) * 60.0, self._on_auto_unload_timer_fired)
        timer.daemon = True
        with self._lock:
            self._auto_unload_timer = timer
        timer.start()

    def _is_actively_playing(self) -> bool:
        with self._lock:
            return bool(self._is_playing or self._is_doc_playing_audio)

    def _on_suspend_timer_fired(self) -> None:
        with self._lock:
            self._suspend_timer = None
            if not self._loaded or self._visible or self._temporary_hidden or self._suspended or self._popout_active:
                return
            if self._settings.get("yt_background_play") and (self._is_playing or self._is_doc_playing_audio):
                return
        self._run_on_ui(self._try_suspend_on_ui)

    def _on_auto_unload_timer_fired(self) -> None:
        with self._lock:
            self._auto_unload_timer = None
            if not self._loaded or self._visible or self._temporary_hidden or self._popout_active:
                return
            if self._settings.get("yt_background_play") and (self._is_playing or self._is_doc_playing_audio):
                return
        self.unload()

    # ------------------------------------------------------------------
    # Lazy WebView2 Creation & CoreWebView2 Event Handlers (UI Thread)
    # ------------------------------------------------------------------
    def _ensure_webview2_assemblies(self) -> tuple[Any, Any]:
        import clr  # type: ignore
        from webview.util import interop_dll_path

        cur_path = os.environ.get("PATH", "")
        for plat in ("win-arm64", "win-x64", "win-x86"):
            dll_dir = interop_dll_path(plat)
            if dll_dir and dll_dir not in cur_path:
                cur_path = f"{cur_path};{dll_dir}" if cur_path else dll_dir
        os.environ["PATH"] = cur_path

        clr.AddReference("System.Windows.Forms")
        clr.AddReference("System.Drawing")
        clr.AddReference("System.Threading")
        clr.AddReference(interop_dll_path("Microsoft.Web.WebView2.Core.dll"))
        clr.AddReference(interop_dll_path("Microsoft.Web.WebView2.WinForms.dll"))

        import Microsoft.Web.WebView2.Core as WVCore  # type: ignore
        import Microsoft.Web.WebView2.WinForms as WVWinForms  # type: ignore

        return WVCore, WVWinForms

    def _create_webview_on_ui(self) -> None:
        with self._lock:
            if self._webview is not None or self._initializing or self._form is None:
                return
            if getattr(self._form, "IsDisposed", False):
                return
            self._initializing = True
            self._last_error = ""
            form = self._form

        try:
            import System.Drawing as Drawing  # type: ignore
            import System.Windows.Forms as WinForms  # type: ignore
            from System.Threading.Tasks import TaskScheduler  # type: ignore

            _WVCore, WVWinForms = self._ensure_webview2_assemblies()

            self._profile_dir.mkdir(parents=True, exist_ok=True)

            wv = WVWinForms.WebView2()
            props = WVWinForms.CoreWebView2CreationProperties()
            props.UserDataFolder = str(self._profile_dir)
            try:
                props.IsInPrivateModeEnabled = False
            except Exception:
                try:
                    props.set_IsInPrivateModeEnabled(False)
                except Exception:
                    pass
            try:
                from .smtc_controller import smtc_controller

                disable_hw = bool(smtc_controller.is_winrt_active())
            except Exception:
                disable_hw = False

            if not self._env_fallback_attempted:
                try:
                    props.AdditionalBrowserArguments = build_youtube_eco_browser_args(disable_hw_media_keys=disable_hw)
                except Exception:
                    pass
            wv.CreationProperties = props
            wv.Dock = getattr(WinForms.DockStyle, "None")
            wv.Anchor = getattr(WinForms.AnchorStyles, "None")
            wv.DefaultBackgroundColor = Drawing.Color.FromArgb(255, 5, 6, 8)
            wv.BackColor = Drawing.Color.FromArgb(255, 5, 6, 8)

            # Position immediately before showing so there is zero jump
            rect = self._compute_physical_rect_on_ui(form)
            wv.Bounds = rect
            wv.Visible = bool(self._visible and not self._temporary_hidden)

            try:
                self._sync_scheduler = TaskScheduler.FromCurrentSynchronizationContext()
            except Exception:
                self._sync_scheduler = None

            wv.CoreWebView2InitializationCompleted += self._on_core_init_completed
            if self._popout_active:
                ov = self._ensure_overlay_instance()
                ov.set_title_on_ui(self._title)
                ov.set_accent_rgb_on_ui(self._theme.get("accent_rgb", "16, 185, 129"))
                geo = ov.show_with_webview_on_ui(wv, ref_form=form, locked=self._overlay_locked)
                with self._lock:
                    self._overlay_x = geo.get("overlay_x")
                    self._overlay_y = geo.get("overlay_y")
                    self._overlay_width = int(geo.get("overlay_width", self._overlay_width))
                    self._overlay_height = int(geo.get("overlay_height", self._overlay_height))
            else:
                form.Controls.Add(wv)
                if wv.Visible:
                    wv.BringToFront()

            with self._lock:
                self._webview = wv
                self._loaded = True
                self._suspended = False
                self._is_loading = True
                self._guide_open = False

            wv.EnsureCoreWebView2Async(None)
            self._emit_status(force=True)
        except Exception as exc:
            with self._lock:
                self._initializing = False
                self._loaded = False
                self._is_loading = False
                self._webview = None
                self._core = None
                self._last_error = str(exc)
            self._emit_status(force=True)

    def _on_core_init_completed(self, sender: Any, args: Any) -> None:
        with self._lock:
            self._initializing = False
            if self._webview is None:
                return
            try:
                if not self._webview.Equals(sender):
                    return
            except Exception:
                pass

        if not getattr(args, "IsSuccess", False):
            err = str(getattr(args, "InitializationException", "WebView2 init failed"))
            # Handle HRESULT 0x8007139F (environment options mismatch on existing UserDataFolder): retry cleanly once without custom args
            if ("8007139F" in err.upper() or "0x8007139f" in err.lower()) and not self._env_fallback_attempted:
                self._env_fallback_attempted = True
                try:
                    if self._webview is not None:
                        self._webview.CoreWebView2InitializationCompleted -= self._on_core_init_completed
                        if self._form is not None and not getattr(self._form, "IsDisposed", False):
                            self._form.Controls.Remove(self._webview)
                        if not getattr(self._webview, "IsDisposed", False):
                            self._webview.Dispose()
                except Exception:
                    pass
                with self._lock:
                    self._webview = None
                    self._loaded = False
                    self._initializing = False
                self._run_on_ui(self._create_webview_on_ui)
                return
            with self._lock:
                self._last_error = err
            self._emit_status(force=True)
            return

        try:
            core = sender.CoreWebView2
            if core is None:
                return

            with self._lock:
                self._core = core
                try:
                    self._browser_pid = int(core.BrowserProcessId)
                except Exception:
                    self._browser_pid = 0

            # Register YouTube WebView2 process tree with Aura's Eco RAM monitor
            if self._browser_pid > 0:
                try:
                    from .webview_memory import webview_memory

                    webview_memory.register_extra_browser_pid("youtube", self._browser_pid)
                except Exception:
                    pass

            # 1. Aggressive Eco-RAM target level
            try:
                from Microsoft.Web.WebView2.Core import CoreWebView2MemoryUsageTargetLevel  # type: ignore

                core.MemoryUsageTargetLevel = CoreWebView2MemoryUsageTargetLevel.Low
            except Exception:
                pass

            # 2. Clean Edge Desktop User-Agent & lean settings (Google Sign-In / 2FA / Passkey safe)
            try:
                st = core.Settings
                st.AreDevToolsEnabled = False
                st.IsStatusBarEnabled = False
                st.AreDefaultContextMenusEnabled = True
                st.IsZoomControlEnabled = True
                st.IsSwipeNavigationEnabled = False
                st.AreDefaultScriptDialogsEnabled = True
                st.IsBuiltInErrorPageEnabled = True
                st.IsScriptEnabled = True
                st.IsWebMessageEnabled = True
                try:
                    st.IsPasswordAutosaveEnabled = False
                except Exception:
                    pass

                browser_ver = ""
                try:
                    browser_ver = str(core.Environment.BrowserVersionString or "")
                except Exception:
                    pass
                cur_ua = ""
                try:
                    cur_ua = str(st.UserAgent or "")
                except Exception:
                    pass
                st.UserAgent = _build_clean_edge_desktop_ua(cur_ua, browser_ver)
            except Exception:
                pass

            # 3. Subscribe to CoreWebView2 lifecycle & media events
            core.SourceChanged += self._on_source_changed
            core.DocumentTitleChanged += self._on_title_changed
            try:
                core.NavigationStarting += self._on_navigation_starting
            except Exception:
                pass
            core.NavigationCompleted += self._on_navigation_completed
            core.NewWindowRequested += self._on_new_window_requested
            core.ContainsFullScreenElementChanged += self._on_fullscreen_changed
            core.WebMessageReceived += self._on_web_message_received
            try:
                core.IsDocumentPlayingAudioChanged += self._on_doc_audio_changed
            except Exception:
                pass
            try:
                core.ProcessFailed += self._on_process_failed
            except Exception:
                pass

            # 3b. Inject any queued cookies imported from the user's personal browser BEFORE first navigation
            with self._lock:
                queued_cookies = list(self._pending_cookies)
                self._pending_cookies = []
            if queued_cookies:
                self._inject_cookies_on_ui(core, queued_cookies)
            self._refresh_signed_in_from_cookies_on_ui(core)

            # 4. Inject YouTube Lite Performance script (strictly *.youtube.com, zero adblock),
            # then navigate once the script is registered so frame 0 already has perf optimizations.
            with self._lock:
                target_url = self._pending_nav_url or self._url or YOUTUBE_HOME_URL
                self._pending_nav_url = None
                should_show = bool(self._visible and not self._temporary_hidden)
                should_hib = bool(not self._visible and not self._temporary_hidden)

            def _start_nav() -> None:
                try:
                    if self._core is not None:
                        core.Navigate(target_url)
                except Exception:
                    pass

            try:
                cfg = self.get_settings()
                with self._lock:
                    pip_now = bool(self._popout_active)
                    pip_lck = bool(self._popout_active and self._overlay_locked)
                perf_js = _build_youtube_lite_script(
                    disable_ambient=bool(cfg["yt_disable_ambient_mode"]),
                    disable_hover=bool(cfg["yt_disable_hover_preview"]),
                    aura_theme=bool(cfg["yt_aura_theme"]),
                    accent_player=bool(cfg["yt_accent_player"]),
                    clean_ui=bool(cfg["yt_clean_ui"]),
                    hide_shorts=bool(cfg["yt_hide_shorts"]),
                    hide_endscreen=bool(cfg["yt_hide_endscreen"]),
                    compact_header=bool(cfg["yt_compact_header"]),
                    cinema_compact=bool(cfg.get("yt_cinema_compact", False)),
                    theme=self.get_theme(),
                    pip_mode=pip_now,
                    pip_locked=pip_lck,
                )
                if cfg.get("yt_aura_theme") and cfg.get("yt_clean_ui") and not self._zen_ach_fired:
                    self._zen_ach_fired = True
                    self._record_ach("yt_zen_used", {"aura_theme": True, "clean_ui": True})
                add_task = core.AddScriptToExecuteOnDocumentCreatedAsync(perf_js)
                try:
                    from System import Action, String  # type: ignore
                    from System.Threading.Tasks import Task  # type: ignore

                    if self._sync_scheduler is not None:
                        add_task.ContinueWith(Action[Task[String]](lambda _t: _start_nav()), self._sync_scheduler)
                    else:
                        add_task.ContinueWith(Action[Task[String]](lambda _t: self._run_on_ui(_start_nav)))
                except Exception:
                    _start_nav()
            except Exception:
                _start_nav()

            if self._popout_active:
                sender.Visible = True
                sender.BringToFront()
                if self._overlay is not None:
                    self._overlay._layout_children_on_ui()
            elif should_show:
                self._apply_bounds_on_ui()
                sender.Visible = True
                sender.BringToFront()
            else:
                sender.Visible = False
                if should_hib:
                    self._schedule_suspend_timer()

            self._emit_status(force=True)
        except Exception as exc:
            with self._lock:
                self._last_error = str(exc)
            self._emit_status(force=True)

    def _on_source_changed(self, sender: Any, args: Any) -> None:
        try:
            url = str(sender.Source or "")
            with self._lock:
                if url:
                    self._url = url
                    vid = extract_youtube_video_id(url)
                    self._video_id = vid
                    self._thumbnail_url = youtube_thumbnail_for_id(vid)
                    if not vid:
                        self._has_video = False
                        self._is_playing = False
                        self._is_liked = False
                        self._current_time = 0.0
                        self._duration = 0.0
                        self._quality_label = "YouTube"
                        self._is_live = False
                    else:
                        self._has_video = True
                self._can_go_back = bool(getattr(sender, "CanGoBack", False))
                self._can_go_forward = bool(getattr(sender, "CanGoForward", False))
            self._emit_status()
        except Exception:
            pass

    def _on_title_changed(self, sender: Any, args: Any) -> None:
        try:
            raw_title = str(sender.DocumentTitle or "").strip()
            if raw_title.endswith(" - YouTube"):
                raw_title = raw_title[:-10].strip()
            with self._lock:
                if raw_title:
                    self._title = raw_title
            if raw_title and self._overlay is not None:
                self._overlay.set_title_on_ui(raw_title)
            self._emit_status()
        except Exception:
            pass

    def _on_navigation_starting(self, sender: Any, args: Any) -> None:
        try:
            uri = str(getattr(args, "Uri", "") or "").strip()
            with self._lock:
                self._is_loading = True
                self._guide_open = False
                if uri:
                    self._url = uri
            self._emit_status(force=True)
        except Exception:
            pass

    def _on_navigation_completed(self, sender: Any, args: Any) -> None:
        try:
            url = str(sender.Source or "")
            with self._lock:
                self._is_loading = False
                self._guide_open = False
                if url:
                    self._url = url
                self._can_go_back = bool(getattr(sender, "CanGoBack", False))
                self._can_go_forward = bool(getattr(sender, "CanGoForward", False))
            # Sync latest live theme & skin toggles after full page loads (strictly on *.youtube.com)
            if url:
                host = (urlparse(url).hostname or "").lower()
                if (host == "youtube.com" or host.endswith(".youtube.com")) and not _is_google_auth_host(host):
                    try:
                        sender.ExecuteScriptAsync(
                            self._build_live_theme_js()
                            + ";"
                            + self._build_live_config_js()
                            + ";try{if(window.__auraYtHideLoader)window.__auraYtHideLoader();}catch(_){}"
                        )
                    except Exception:
                        pass
            self._emit_status(force=True)
        except Exception:
            pass

    def _on_doc_audio_changed(self, sender: Any, args: Any) -> None:
        try:
            playing_audio = bool(getattr(sender, "IsDocumentPlayingAudio", False))
            should_schedule_suspend = False
            with self._lock:
                prev_active = self._is_playing or self._is_doc_playing_audio
                self._is_doc_playing_audio = playing_audio
                if playing_audio:
                    self._is_playing = True
                now_active = self._is_playing or self._is_doc_playing_audio
                # If playback stopped while hidden in background_play mode, allow Eco Suspend (never while in Pop-Out)
                if prev_active and not now_active and self._loaded and not self._visible and not self._temporary_hidden and not self._suspended and not self._popout_active:
                    should_schedule_suspend = True
            if should_schedule_suspend:
                self._schedule_suspend_timer()
            self._emit_status()
        except Exception:
            pass

    def _on_web_message_received(self, sender: Any, args: Any) -> None:
        try:
            raw = str(args.TryGetWebMessageAsString() or "")
            if not raw:
                raw = str(args.WebMessageAsJson or "")
            data = json.loads(raw)
            if isinstance(data, str):
                data = json.loads(data)
            if not isinstance(data, dict):
                return
            msg_type = data.get("type")
            if msg_type == "yt_nav":
                with self._lock:
                    self._is_loading = bool(data.get("loading", False))
                    if self._is_loading:
                        self._guide_open = False
                    nav_u = str(data.get("url") or "").strip()
                    if nav_u:
                        self._url = nav_u
                self._emit_status(force=True)
                return
            if msg_type == "yt_guide":
                with self._lock:
                    self._guide_open = bool(data.get("open", False))
                self._emit_status(force=True)
                return
            if msg_type != "yt_state":
                return

            should_schedule_suspend = False
            with self._lock:
                url = str(data.get("url") or "").strip()
                title = str(data.get("title") or "").strip()
                channel = str(data.get("channel") or "").strip()
                vid = str(data.get("videoId") or "").strip() or extract_youtube_video_id(url)
                thumb = str(data.get("thumbnailUrl") or "").strip() or youtube_thumbnail_for_id(vid)
                playing = bool(data.get("isPlaying", False))
                signed_in_raw = data.get("signedIn", None)
                prev_playing = self._is_playing
                if url:
                    self._url = url
                if title:
                    self._title = title
                if channel:
                    self._channel = channel
                self._video_id = vid
                self._thumbnail_url = thumb
                if "currentTime" in data and data["currentTime"] is not None:
                    try:
                        self._current_time = max(0.0, float(data["currentTime"]))
                    except Exception:
                        pass
                if "duration" in data and data["duration"] is not None:
                    try:
                        self._duration = max(0.0, float(data["duration"]))
                    except Exception:
                        pass
                if "volume" in data and data["volume"] is not None:
                    try:
                        self._volume_percent = max(0, min(100, int(round(float(data["volume"])))))
                    except Exception:
                        pass
                if "muted" in data and data["muted"] is not None:
                    self._muted = bool(data["muted"])
                if "isLiked" in data and data["isLiked"] is not None:
                    self._is_liked = bool(data["isLiked"])
                if "hasVideo" in data and data["hasVideo"] is not None:
                    self._has_video = bool(data["hasVideo"])
                else:
                    self._has_video = bool(vid)
                if data.get("qualityLabel"):
                    self._quality_label = str(data["qualityLabel"]).strip() or "YouTube"
                if "isLive" in data and data["isLive"] is not None:
                    self._is_live = bool(data["isLive"])
                if isinstance(signed_in_raw, bool):
                    self._signed_in = signed_in_raw
                self._is_playing = playing
                if not playing:
                    self._is_doc_playing_audio = False
                if prev_playing and not playing and self._loaded and not self._visible and not self._temporary_hidden and not self._suspended and not self._popout_active:
                    should_schedule_suspend = True

            if title and self._overlay is not None:
                self._overlay.set_title_on_ui(title)
            if should_schedule_suspend:
                self._schedule_suspend_timer()
            self._emit_status(force=bool(playing))
        except Exception:
            pass

    def _on_new_window_requested(self, sender: Any, args: Any) -> None:
        try:
            uri = str(getattr(args, "Uri", "") or "").strip()
            if not uri:
                return
            parsed = urlparse(uri)
            host = (parsed.hostname or "").lower()

            # 1. Google Login / 2FA / Passkey / Consent popups:
            # Allow WebView2's native same-profile popup (preserves window.opener, cookies, and WebAuthn/Passkeys).
            if _is_google_auth_host(host) or uri.startswith("about:blank"):
                return

            # 2. YouTube internal links opened in new tab -> navigate cleanly inside YouTube Lite
            if _is_youtube_host(host):
                args.Handled = True
                try:
                    sender.Navigate(uri)
                except Exception:
                    pass
                return

            # 3. External links (Patreon, social links in descriptions, etc.) -> open in default OS browser
            args.Handled = True
            if parsed.scheme in ("http", "https"):
                try:
                    webbrowser.open(uri)
                except Exception:
                    pass
        except Exception:
            pass

    def _on_fullscreen_changed(self, sender: Any, args: Any) -> None:
        try:
            is_fs = bool(getattr(sender, "ContainsFullScreenElement", False))
            wv = self._webview
            form = self._form
            if wv is None or form is None or getattr(wv, "IsDisposed", False):
                return

            import System.Windows.Forms as WinForms  # type: ignore
            from .window_chrome import window_chrome

            with self._lock:
                self._is_video_fullscreen = is_fs

            if is_fs:
                self._was_window_fullscreen = bool(window_chrome.get_state().get("fullscreen", False))
                if not self._was_window_fullscreen:
                    window_chrome.enter_fullscreen()
                wv.Dock = WinForms.DockStyle.Fill
                wv.Visible = True
                wv.BringToFront()
            else:
                wv.Dock = getattr(WinForms.DockStyle, "None")
                if not self._was_window_fullscreen:
                    window_chrome.exit_fullscreen()
                self._apply_bounds_on_ui()
                # Re-sync bounds right after WinForms finishes restoring window geometry
                t = threading.Timer(0.09, lambda: self._run_on_ui(self._apply_bounds_on_ui))
                t.daemon = True
                t.start()

            self._emit_status(force=True)
        except Exception:
            pass

    def _on_process_failed(self, sender: Any, args: Any) -> None:
        try:
            # If YouTube renderer crashes unexpectedly, clean up safely so next open recovers cleanly
            with self._lock:
                self._last_error = "Procesul YouTube WebView2 s-a oprit neașteptat."
            self.unload()
        except Exception:
            pass

    def _on_parent_form_resize(self, sender: Any, args: Any) -> None:
        try:
            import System.Windows.Forms as WinForms  # type: ignore

            if sender.WindowState == WinForms.FormWindowState.Minimized:
                return
            with self._lock:
                if not self._loaded or not self._visible or self._is_video_fullscreen or self._popout_active:
                    return
            self._apply_bounds_on_ui()
        except Exception:
            pass

    def _on_parent_form_closing(self, sender: Any, args: Any) -> None:
        self.shutdown()

    # ------------------------------------------------------------------
    # DPI-Aware Bounds Computation (UI Thread)
    # ------------------------------------------------------------------
    def _compute_physical_rect_on_ui(self, form: Any) -> Any:
        import System.Drawing as Drawing  # type: ignore

        with self._lock:
            b = dict(self._bounds)

        client_w = max(1, int(form.ClientSize.Width))
        client_h = max(1, int(form.ClientSize.Height))

        # Prefer exact ratio between physical WinForms ClientSize and CSS viewport (immune to fractional DPI drift)
        vw = float(b.get("vw") or 0.0)
        vh = float(b.get("vh") or 0.0)
        dpr = float(b.get("dpr") or 1.0)
        if dpr <= 0.25 or dpr > 5.0:
            dpr = 1.0

        if vw > 100.0 and vh > 100.0:
            sx = client_w / vw
            sy = client_h / vh
        else:
            # Fall back to supplied DPR (or WinForms DeviceDpi / 96.0)
            try:
                form_dpi = float(getattr(form, "DeviceDpi", 96) or 96) / 96.0
                if abs(dpr - 1.0) < 0.01 and form_dpi > 1.01:
                    dpr = form_dpi
            except Exception:
                pass
            sx = dpr
            sy = dpr

        px = max(0, int(round(float(b.get("x", 0.0)) * sx)))
        py = max(0, int(round(float(b.get("y", 0.0)) * sy)))
        pw = max(1, int(round(float(b.get("width", 1.0)) * sx)))
        ph = max(1, int(round(float(b.get("height", 1.0)) * sy)))

        if px >= client_w:
            px = max(0, client_w - 1)
        if py >= client_h:
            py = max(0, client_h - 1)
        pw = max(1, min(pw, client_w - px))
        ph = max(1, min(ph, client_h - py))
        return Drawing.Rectangle(px, py, pw, ph)

    def _apply_bounds_on_ui(self) -> None:
        with self._lock:
            self._bounds_dispatch_pending = False
            wv = self._webview
            form = self._form
            is_fs = self._is_video_fullscreen
            popout = self._popout_active

        if popout or wv is None or form is None or getattr(wv, "IsDisposed", False) or getattr(form, "IsDisposed", False):
            return
        if is_fs:
            return
        try:
            rect = self._compute_physical_rect_on_ui(form)
            if wv.Bounds != rect:
                wv.Bounds = rect
        except Exception:
            pass

    # ------------------------------------------------------------------
    # Suspend / Resume (UI Thread)
    # ------------------------------------------------------------------
    def _try_suspend_on_ui(self) -> None:
        with self._lock:
            if not self._loaded or self._visible or self._temporary_hidden or self._suspended or self._popout_active:
                return
            if self._settings.get("yt_background_play") and (self._is_playing or self._is_doc_playing_audio):
                return
            wv = self._webview
            core = self._core
            sched = self._sync_scheduler

        if wv is None or core is None or getattr(wv, "IsDisposed", False):
            return

        try:
            # Ensure control is hidden before TrySuspendAsync (required by WebView2 SDK)
            wv.Visible = False
            try:
                from Microsoft.Web.WebView2.Core import CoreWebView2MemoryUsageTargetLevel  # type: ignore

                core.MemoryUsageTargetLevel = CoreWebView2MemoryUsageTargetLevel.Low
            except Exception:
                pass

            task = core.TrySuspendAsync()

            def _after_suspend(completed_task: Any) -> None:
                ok = False
                try:
                    ok = bool(completed_task.Result)
                except Exception:
                    try:
                        ok = bool(getattr(core, "IsSuspended", False))
                    except Exception:
                        ok = False

                with self._lock:
                    if self._visible:
                        # User came back while TrySuspendAsync was in flight -> resume immediately
                        if ok:
                            try:
                                core.Resume()
                            except Exception:
                                pass
                        self._suspended = False
                        return
                    if ok:
                        self._suspended = True
                        self._is_playing = False
                        self._is_doc_playing_audio = False

                if ok:
                    self._emit_status(force=True)
                    self._schedule_auto_unload_timer()
                    # Trim working set on background thread -> ~15-30 MB RAM
                    threading.Thread(target=self._trim_ram_bg, daemon=True).start()

            try:
                from System import Action, Boolean  # type: ignore
                from System.Threading.Tasks import Task  # type: ignore

                if sched is not None:
                    task.ContinueWith(Action[Task[Boolean]](_after_suspend), sched)
                else:
                    task.ContinueWith(Action[Task[Boolean]](_after_suspend))
            except Exception:
                # Fallback poll if generic Action[Task[Boolean]] binding differs
                def _poll_task() -> None:
                    deadline = time.monotonic() + 3.0
                    while not getattr(task, "IsCompleted", True) and time.monotonic() < deadline:
                        time.sleep(0.05)
                    self._run_on_ui(lambda: _after_suspend(task))

                threading.Thread(target=_poll_task, daemon=True).start()
        except Exception:
            pass

    def _trim_ram_bg(self) -> None:
        try:
            time.sleep(0.25)
            from .webview_memory import webview_memory

            with self._lock:
                bpid = self._browser_pid
            if bpid > 0:
                webview_memory.trim_process_tree_for_pid(bpid)
            webview_memory.trim_process_tree()
        except Exception:
            pass

    # ------------------------------------------------------------------
    # Public Controls API
    # ------------------------------------------------------------------
    def set_bounds(
        self,
        x: float,
        y: float,
        width: float,
        height: float,
        dpr: float = 1.0,
        vw: float = 0.0,
        vh: float = 0.0,
    ) -> dict[str, Any]:
        with self._lock:
            self._bounds = {
                "x": max(0.0, float(x)),
                "y": max(0.0, float(y)),
                "width": max(1.0, float(width)),
                "height": max(1.0, float(height)),
                "dpr": float(dpr or 1.0),
                "vw": max(0.0, float(vw or 0.0)),
                "vh": max(0.0, float(vh or 0.0)),
            }
            should_dispatch = self._loaded and not self._popout_active and not self._bounds_dispatch_pending
            if should_dispatch:
                self._bounds_dispatch_pending = True

        if should_dispatch:
            self._run_on_ui(self._apply_bounds_on_ui)
        return {"ok": True, "loaded": self._loaded}

    def show_youtube(
        self,
        x: Optional[float] = None,
        y: Optional[float] = None,
        width: Optional[float] = None,
        height: Optional[float] = None,
        dpr: float = 1.0,
        vw: float = 0.0,
        vh: float = 0.0,
        url: Optional[str] = None,
    ) -> dict[str, Any]:
        self._cancel_all_timers()

        with self._lock:
            if x is not None and y is not None and width is not None and height is not None:
                self._bounds = {
                    "x": max(0.0, float(x)),
                    "y": max(0.0, float(y)),
                    "width": max(1.0, float(width)),
                    "height": max(1.0, float(height)),
                    "dpr": float(dpr or 1.0),
                    "vw": max(0.0, float(vw or 0.0)),
                    "vh": max(0.0, float(vh or 0.0)),
                }
            if url and isinstance(url, str) and url.strip().startswith(("http://", "https://")):
                self._pending_nav_url = url.strip()
                self._url = url.strip()

            if not self.is_desktop_available():
                return self.get_status()

            self._dock_tab_wanted_visible = True
            self._visible = True
            self._temporary_hidden = False
            in_popout = self._popout_active

        if in_popout:
            # While Pop-Out Overlay is active, keep WebView2 hosted in the floating window;
            # only navigate if an explicit URL was requested.
            if url and isinstance(url, str) and url.strip().startswith(("http://", "https://")):
                self.navigate(url.strip())
            self._emit_status()
            return self.get_status()

        def _do_show() -> None:
            if self._popout_active:
                return
            if self._webview is None or getattr(self._webview, "IsDisposed", False):
                self._create_webview_on_ui()
                return

            core = self._core
            wv = self._webview
            if core is not None:
                was_susp = False
                try:
                    if self._suspended or getattr(core, "IsSuspended", False):
                        core.Resume()
                        was_susp = True
                except Exception:
                    pass
                with self._lock:
                    self._suspended = False
                    nav = self._pending_nav_url
                    self._pending_nav_url = None
                if nav:
                    try:
                        core.Navigate(nav)
                    except Exception:
                        pass
                elif was_susp:
                    # Sync any Aura theme or skin toggle changes made while YouTube was suspended
                    try:
                        core.ExecuteScriptAsync(self._build_live_theme_js() + ";" + self._build_live_config_js())
                    except Exception:
                        pass

            self._apply_bounds_on_ui()
            try:
                wv.Visible = True
                wv.BringToFront()
            except Exception:
                pass
            self._emit_status(force=True)

        self._run_on_ui(_do_show)
        return self.get_status()

    def hide_youtube(self, temporary: bool = False) -> dict[str, Any]:
        with self._lock:
            if not temporary:
                self._dock_tab_wanted_visible = False
            self._temporary_hidden = bool(temporary)
            # CRITICAL: While Pop-Out Overlay is active, NEVER hide, pause, or suspend the floating WebView2!
            if self._popout_active:
                self._visible = True
                return self.get_status()

            if not self._loaded:
                self._visible = False
                return self.get_status()

            self._visible = False
            bg_play = bool(self._settings.get("yt_background_play", False))
            playing_now = bool(self._is_playing or self._is_doc_playing_audio)
            already_suspended = self._suspended
            should_pause_and_suspend = (not temporary) and (not (bg_play and playing_now))

        if temporary:
            # Modal / overlay airspace hide: keep playback/state completely intact
            self._cancel_suspend_timer()
        elif should_pause_and_suspend:
            self._schedule_suspend_timer()
        else:
            # Background play ON and video is actively playing: hide visually only
            self._cancel_all_timers()

        def _do_hide() -> None:
            wv = self._webview
            core = self._core
            if wv is None or getattr(wv, "IsDisposed", False):
                return
            try:
                if self._is_video_fullscreen:
                    import System.Windows.Forms as WinForms  # type: ignore
                    from .window_chrome import window_chrome

                    with self._lock:
                        self._is_video_fullscreen = False
                    wv.Dock = getattr(WinForms.DockStyle, "None")
                    if not self._was_window_fullscreen:
                        window_chrome.exit_fullscreen()
                wv.Visible = False
            except Exception:
                pass

            if should_pause_and_suspend and core is not None and not already_suspended:
                try:
                    core.ExecuteScriptAsync(
                        "try{if(window.__auraYtPauseAll){window.__auraYtPauseAll();}else{document.querySelectorAll('video').forEach(function(v){if(!v.paused)v.pause();});}}catch(_){}"
                    )
                except Exception:
                    pass
                with self._lock:
                    self._is_playing = False
                    self._is_doc_playing_audio = False

            self._emit_status(force=True)

        self._run_on_ui(_do_hide)
        return self.get_status()

    def go_back(self) -> dict[str, Any]:
        with self._lock:
            self._is_loading = True
            self._guide_open = False
        self._emit_status(force=True)

        def _do() -> None:
            core = self._core
            if core is not None and getattr(core, "CanGoBack", False):
                try:
                    if self._suspended or getattr(core, "IsSuspended", False):
                        core.Resume()
                        with self._lock:
                            self._suspended = False
                    try:
                        core.ExecuteScriptAsync("try{if(window.__auraYtShowLoader)window.__auraYtShowLoader('Se revine înapoi...', false);}catch(_){}")
                    except Exception:
                        pass
                    core.GoBack()
                except Exception:
                    pass
            else:
                with self._lock:
                    self._is_loading = False
                self._emit_status(force=True)

        self._run_on_ui(_do)
        return self.get_status()

    def go_forward(self) -> dict[str, Any]:
        with self._lock:
            self._is_loading = True
            self._guide_open = False
        self._emit_status(force=True)

        def _do() -> None:
            core = self._core
            if core is not None and getattr(core, "CanGoForward", False):
                try:
                    if self._suspended or getattr(core, "IsSuspended", False):
                        core.Resume()
                        with self._lock:
                            self._suspended = False
                    try:
                        core.ExecuteScriptAsync("try{if(window.__auraYtShowLoader)window.__auraYtShowLoader('Se încarcă...', false);}catch(_){}")
                    except Exception:
                        pass
                    core.GoForward()
                except Exception:
                    pass
            else:
                with self._lock:
                    self._is_loading = False
                self._emit_status(force=True)

        self._run_on_ui(_do)
        return self.get_status()

    def reload(self) -> dict[str, Any]:
        with self._lock:
            self._is_loading = True
            self._guide_open = False
        self._emit_status(force=True)

        def _do() -> None:
            core = self._core
            if core is not None:
                try:
                    if self._suspended or getattr(core, "IsSuspended", False):
                        core.Resume()
                        with self._lock:
                            self._suspended = False
                    try:
                        core.ExecuteScriptAsync("try{if(window.__auraYtShowLoader)window.__auraYtShowLoader('Se reîncarcă pagina...', true);}catch(_){}")
                    except Exception:
                        pass
                    core.Reload()
                except Exception:
                    pass

        self._run_on_ui(_do)
        return self.get_status()

    def navigate(self, url: str) -> dict[str, Any]:
        clean = (url or "").strip()
        if not clean.startswith(("http://", "https://")):
            clean = YOUTUBE_HOME_URL
        with self._lock:
            prev_url = self._url
            self._url = clean
            self._is_loading = True
            self._guide_open = False
            if not self._loaded:
                self._pending_nav_url = clean
                return self.get_status()

        self._emit_status(force=True)

        def _do() -> None:
            core = self._core
            if core is not None:
                try:
                    if self._suspended or getattr(core, "IsSuspended", False):
                        core.Resume()
                        with self._lock:
                            self._suspended = False
                    cur_src = ""
                    try:
                        cur_src = str(core.Source or prev_url or "")
                    except Exception:
                        cur_src = prev_url or ""
                    cur_host = (urlparse(cur_src).hostname or "").lower()
                    tgt_parsed = urlparse(clean)
                    tgt_host = (tgt_parsed.hostname or "").lower()
                    tgt_path = (tgt_parsed.path or "/").lower()
                    can_spa = (
                        (cur_host == "youtube.com" or cur_host.endswith(".youtube.com"))
                        and not _is_google_auth_host(cur_host)
                        and (tgt_host == "youtube.com" or tgt_host.endswith(".youtube.com"))
                        and not _is_google_auth_host(tgt_host)
                        and not tgt_path.startswith("/account")
                    )
                    if can_spa:
                        js_url = json.dumps(clean)
                        core.ExecuteScriptAsync(
                            f"try{{if(window.__auraYtNavigate){{window.__auraYtNavigate({js_url});}}else{{window.location.assign({js_url});}}}}catch(_){{window.location.assign({js_url});}}"
                        )
                    else:
                        core.Navigate(clean)
                except Exception:
                    try:
                        core.Navigate(clean)
                    except Exception:
                        pass

        self._run_on_ui(_do)
        return self.get_status()

    def go_home(self) -> dict[str, Any]:
        return self.navigate(YOUTUBE_HOME_URL)

    # ------------------------------------------------------------------
    # Zero-RAM Pop-Out Overlay & Ghost Mode (Always-On-Top & Click-Through)
    # ------------------------------------------------------------------
    def get_overlay_state(self) -> dict[str, Any]:
        with self._lock:
            return {
                "popout_active": bool(self._popout_active),
                "overlay_locked": bool(self._overlay_locked),
                "overlay_opacity": int(self._overlay_opacity),
                "overlay_width": int(self._overlay_width),
                "overlay_height": int(self._overlay_height),
                "overlay_x": self._overlay_x,
                "overlay_y": self._overlay_y,
                "title": self._title,
                "url": self._url,
                "loaded": bool(self._loaded),
                "is_playing": bool(self._is_playing or self._is_doc_playing_audio),
            }

    def enter_popout(self, locked: Optional[bool] = None) -> dict[str, Any]:
        """Reparent the existing YouTube Child WebView2 into YouTubeOverlayWindow (0 MB RAM extra, zero reload)."""
        self._cancel_all_timers()

        with self._lock:
            use_locked = bool(locked) if locked is not None else bool(self._settings.get("yt_overlay_auto_lock", True))
            if not self.is_desktop_available():
                self._overlay_locked = use_locked
                self._settings["yt_overlay_locked"] = use_locked
                return self.get_status()
            self._popout_active = True
            self._overlay_locked = use_locked
            self._settings["yt_overlay_locked"] = use_locked
            self._visible = True

        def _do_enter() -> None:
            form = self._form
            if form is None or getattr(form, "IsDisposed", False):
                return

            # Exit native video fullscreen before reparenting so bounds & chrome restore cleanly
            if self._is_video_fullscreen:
                try:
                    import System.Windows.Forms as WinForms  # type: ignore
                    from .window_chrome import window_chrome

                    with self._lock:
                        self._is_video_fullscreen = False
                    if self._webview is not None and not getattr(self._webview, "IsDisposed", False):
                        self._webview.Dock = getattr(WinForms.DockStyle, "None")
                    if not self._was_window_fullscreen:
                        window_chrome.exit_fullscreen()
                except Exception:
                    pass

            if self._webview is None or getattr(self._webview, "IsDisposed", False):
                self._create_webview_on_ui()
                return

            core = self._core
            wv = self._webview
            if core is not None:
                try:
                    if self._suspended or getattr(core, "IsSuspended", False):
                        core.Resume()
                except Exception:
                    pass
                with self._lock:
                    self._suspended = False

            ov = self._ensure_overlay_instance()
            ov.set_title_on_ui(self._title)
            ov.set_accent_rgb_on_ui(self._theme.get("accent_rgb", "16, 185, 129"))
            geo = ov.show_with_webview_on_ui(wv, ref_form=form, locked=use_locked)

            with self._lock:
                self._overlay_x = geo.get("overlay_x")
                self._overlay_y = geo.get("overlay_y")
                self._overlay_width = int(geo.get("overlay_width", self._overlay_width))
                self._overlay_height = int(geo.get("overlay_height", self._overlay_height))
                self._settings["yt_overlay_x"] = self._overlay_x
                self._settings["yt_overlay_y"] = self._overlay_y
                self._settings["yt_overlay_width"] = self._overlay_width
                self._settings["yt_overlay_height"] = self._overlay_height

            if core is not None:
                try:
                    core.ExecuteScriptAsync(self._build_live_config_js())
                except Exception:
                    pass

        self._run_on_ui(_do_enter, wait=True, timeout=3.0)
        if use_locked:
            self._record_ach("yt_ghost_locked", {"locked": True})
        self._persist_overlay_config_async()
        self._emit_overlay_state()
        self._emit_status(force=True)
        return self.get_status()

    def exit_popout(self) -> dict[str, Any]:
        """Reparent the YouTube Child WebView2 back into Aura Music's main window without reload."""
        with self._lock:
            was_popout = self._popout_active
            self._popout_active = False

        if not was_popout:
            return self.get_status()

        should_schedule_suspend = False

        def _do_exit() -> None:
            nonlocal should_schedule_suspend
            form = self._form
            wv = self._webview
            core = self._core

            if self._overlay is not None:
                self._overlay.detach_webview_and_hide_on_ui(form)

            if core is not None and not self._suspended:
                try:
                    core.ExecuteScriptAsync(self._build_live_config_js())
                except Exception:
                    pass

            with self._lock:
                want_visible = bool(self._dock_tab_wanted_visible and not self._temporary_hidden)
                bg_play = bool(self._settings.get("yt_background_play", False))
                playing_now = bool(self._is_playing or self._is_doc_playing_audio)
                self._visible = want_visible

            if wv is not None and not getattr(wv, "IsDisposed", False):
                if want_visible:
                    self._apply_bounds_on_ui()
                    try:
                        wv.Visible = True
                        wv.BringToFront()
                    except Exception:
                        pass
                else:
                    try:
                        wv.Visible = False
                    except Exception:
                        pass
                    if not (bg_play and playing_now):
                        should_schedule_suspend = True

        self._run_on_ui(_do_exit, wait=True, timeout=3.0)
        if should_schedule_suspend:
            self._schedule_suspend_timer()
        self._emit_overlay_state()
        self._emit_status(force=True)
        return self.get_status()

    def toggle_popout(self, locked: Optional[bool] = None) -> dict[str, Any]:
        with self._lock:
            active = self._popout_active
        if active:
            return self.exit_popout()
        return self.enter_popout(locked=locked)

    def toggle_overlay_lock(self) -> dict[str, Any]:
        with self._lock:
            next_locked = not self._overlay_locked
        return self.configure_overlay(locked=next_locked)

    def configure_overlay(
        self,
        *,
        locked: Optional[bool] = None,
        opacity: Optional[int] = None,
        width: Optional[int] = None,
        height: Optional[int] = None,
        x: Optional[int] = None,
        y: Optional[int] = None,
        preset: Optional[str] = None,
        corner: Optional[str] = None,
    ) -> dict[str, Any]:
        """Update live Pop-Out overlay Ghost lock, opacity, size/preset, or corner (even while locked!)."""
        with self._lock:
            if preset and str(preset).strip().lower() in OVERLAY_PRESETS:
                pw, ph = OVERLAY_PRESETS[str(preset).strip().lower()]
                self._overlay_width, self._overlay_height = pw, ph
            if width is not None or height is not None:
                self._overlay_width, self._overlay_height = clamp_overlay_size(
                    width if width is not None else self._overlay_width,
                    height if height is not None else self._overlay_height,
                )
            if opacity is not None:
                self._overlay_opacity = clamp_overlay_opacity(opacity)
            if locked is not None:
                self._overlay_locked = bool(locked)
            if x is not None:
                self._overlay_x = int(x)
            if y is not None:
                self._overlay_y = int(y)

            self._settings["yt_overlay_locked"] = self._overlay_locked
            self._settings["yt_overlay_opacity"] = self._overlay_opacity
            self._settings["yt_overlay_width"] = self._overlay_width
            self._settings["yt_overlay_height"] = self._overlay_height
            self._settings["yt_overlay_x"] = self._overlay_x
            self._settings["yt_overlay_y"] = self._overlay_y

            desktop_ok = self.is_desktop_available()
            in_popout = self._popout_active

        if desktop_ok:
            def _do_cfg() -> None:
                ov = self._ensure_overlay_instance()
                geo = ov.apply_config_on_ui(
                    locked=locked,
                    opacity=opacity,
                    width=width,
                    height=height,
                    x=x,
                    y=y,
                    preset=preset,
                    corner=corner,
                    ref_form=self._form,
                )
                with self._lock:
                    self._overlay_locked = bool(geo.get("overlay_locked", self._overlay_locked))
                    self._overlay_opacity = clamp_overlay_opacity(geo.get("overlay_opacity", self._overlay_opacity))
                    self._overlay_width = int(geo.get("overlay_width", self._overlay_width))
                    self._overlay_height = int(geo.get("overlay_height", self._overlay_height))
                    self._overlay_x = geo.get("overlay_x")
                    self._overlay_y = geo.get("overlay_y")
                    self._settings["yt_overlay_locked"] = self._overlay_locked
                    self._settings["yt_overlay_opacity"] = self._overlay_opacity
                    self._settings["yt_overlay_width"] = self._overlay_width
                    self._settings["yt_overlay_height"] = self._overlay_height
                    self._settings["yt_overlay_x"] = self._overlay_x
                    self._settings["yt_overlay_y"] = self._overlay_y

                if in_popout and locked is not None and self._core is not None and not self._suspended:
                    try:
                        self._core.ExecuteScriptAsync(self._build_live_config_js())
                    except Exception:
                        pass

            self._run_on_ui(_do_cfg, wait=True, timeout=2.0)

        if in_popout and locked is True:
            self._record_ach("yt_ghost_locked", {"locked": True})
        self._persist_overlay_config_async()
        self._emit_overlay_state()
        self._emit_status(force=True)
        return self.get_status()

    # ------------------------------------------------------------------
    # Direct Media Control (Works even in Ghost Mode / Unfocused Games!)
    # & Safe Cache Clear Without Google Sign-Out
    # ------------------------------------------------------------------
    def control_media(self, action: str, value: Optional[float] = None) -> dict[str, Any]:
        """Execute a live playback/seek/volume command on the active YouTube player (non-blocking UI thread)."""
        act = (action or "").strip().lower()
        valid_actions = {
            "play_pause",
            "pause",
            "play",
            "seek_back",
            "seek_fwd",
            "seek_abs",
            "seek_to",
            "next",
            "prev",
            "vol_up",
            "vol_down",
            "set_volume",
            "mute_toggle",
            "toggle_like",
            "toggle_guide",
            "get_state",
        }
        if act not in valid_actions:
            return {"ok": False, "error": f"Acțiune media YouTube necunoscută: {act}"}

        with self._lock:
            loaded = self._loaded
            suspended = self._suspended
            core = self._core

        if not loaded or core is None:
            return {
                "ok": False,
                "loaded": False,
                "is_playing": False,
                "current_time": 0.0,
                "duration": 0.0,
                "volume_percent": self._volume_percent,
                "muted": self._muted,
                "title": self._title,
                "channel": self._channel,
                "video_id": self._video_id,
                "thumbnail_url": self._thumbnail_url,
                "url": self._url,
            }

        # Never wake a suspended WebView2 just to pause it
        if suspended and act == "pause":
            return {
                "ok": True,
                "loaded": True,
                "is_playing": False,
                "current_time": self._current_time,
                "duration": self._duration,
                "volume_percent": self._volume_percent,
                "muted": self._muted,
                "title": self._title,
                "channel": self._channel,
                "video_id": self._video_id,
                "thumbnail_url": self._thumbnail_url,
                "url": self._url,
            }

        val_js = json.dumps(float(value)) if value is not None else "null"
        act_js = json.dumps(act)
        script = (
            "(function(){"
            "try{"
            f"if(window.__auraYtControl) return JSON.stringify(window.__auraYtControl({act_js},{val_js}));"
            "var v=document.querySelector('#movie_player video.html5-main-video')||document.querySelector('video');"
            f"if(v&&{act_js}==='pause'&&!v.paused) v.pause();"
            f"if(v&&{act_js}==='play'&&v.paused) v.play().catch(function(){{}});"
            f"if(v&&{act_js}==='play_pause'){{if(v.paused)v.play().catch(function(){{}});else v.pause();}}"
            "return JSON.stringify({ok:Boolean(v),is_playing:Boolean(v&&!v.paused&&!v.ended),current_time:v?Number(v.currentTime||0):0,duration:v&&isFinite(v.duration)?Number(v.duration):0,volume_percent:v?Math.round(Number(v.volume||1)*100):100,muted:Boolean(v&&v.muted),title:document.title||'YouTube',channel:'YouTube',url:String(location.href||'')});"
            "}catch(e){return JSON.stringify({ok:false,error:String(e)});}"
            "})()"
        )

        done_ev = threading.Event()
        res_holder: dict[str, Any] = {}

        def _exec_on_ui() -> None:
            c = self._core
            if c is None:
                done_ev.set()
                return
            try:
                if self._suspended or getattr(c, "IsSuspended", False):
                    c.Resume()
                    with self._lock:
                        self._suspended = False
                task = c.ExecuteScriptAsync(script)

                def _after(completed: Any) -> None:
                    try:
                        raw = completed.Result
                        parsed = json.loads(raw) if raw else {}
                        if isinstance(parsed, str):
                            parsed = json.loads(parsed)
                        if isinstance(parsed, dict):
                            res_holder.update(parsed)
                    except Exception as exc:
                        res_holder["error"] = str(exc)
                    finally:
                        done_ev.set()

                try:
                    from System import Action, String  # type: ignore
                    from System.Threading.Tasks import Task  # type: ignore

                    if self._sync_scheduler is not None:
                        task.ContinueWith(Action[Task[String]](_after), self._sync_scheduler)
                    else:
                        task.ContinueWith(Action[Task[String]](_after))
                except Exception:
                    def _poll() -> None:
                        dl = time.monotonic() + 1.2
                        while not getattr(task, "IsCompleted", True) and time.monotonic() < dl:
                            time.sleep(0.02)
                        _after(task)

                    threading.Thread(target=_poll, daemon=True).start()
            except Exception as exc:
                res_holder["error"] = str(exc)
                done_ev.set()

        if not self._run_on_ui(_exec_on_ui):
            return {"ok": False, "error": "UI thread indisponibil"}

        done_ev.wait(timeout=1.6)
        if not res_holder:
            return {
                "ok": False,
                "error": "Timeout control YouTube",
                "is_playing": self._is_playing,
                "title": self._title,
                "channel": self._channel,
                "thumbnail_url": self._thumbnail_url,
            }

        with self._lock:
            if isinstance(res_holder.get("is_playing"), bool):
                self._is_playing = res_holder["is_playing"]
                if not self._is_playing:
                    self._is_doc_playing_audio = False
            if res_holder.get("current_time") is not None:
                try:
                    self._current_time = max(0.0, float(res_holder["current_time"]))
                except Exception:
                    pass
            if res_holder.get("duration") is not None:
                try:
                    self._duration = max(0.0, float(res_holder["duration"]))
                except Exception:
                    pass
            if res_holder.get("volume_percent") is not None:
                try:
                    self._volume_percent = max(0, min(100, int(round(float(res_holder["volume_percent"])))))
                except Exception:
                    pass
            if isinstance(res_holder.get("muted"), bool):
                self._muted = res_holder["muted"]
            if isinstance(res_holder.get("is_liked"), bool):
                self._is_liked = res_holder["is_liked"]
            if isinstance(res_holder.get("has_video"), bool):
                self._has_video = res_holder["has_video"]
            if isinstance(res_holder.get("guide_open"), bool):
                self._guide_open = res_holder["guide_open"]
            if res_holder.get("quality_label"):
                self._quality_label = str(res_holder["quality_label"]).strip() or self._quality_label
            if isinstance(res_holder.get("is_live"), bool):
                self._is_live = res_holder["is_live"]
            if res_holder.get("title"):
                raw_t = str(res_holder["title"]).strip()
                if raw_t.endswith(" - YouTube"):
                    raw_t = raw_t[:-10].strip()
                if raw_t:
                    self._title = raw_t
            if res_holder.get("channel"):
                self._channel = str(res_holder["channel"]).strip() or self._channel
            if res_holder.get("url"):
                self._url = str(res_holder["url"]).strip()
                vid = str(res_holder.get("video_id") or "").strip() or extract_youtube_video_id(self._url)
                if vid:
                    self._video_id = vid
                    self._thumbnail_url = youtube_thumbnail_for_id(vid)

            out = {
                "ok": bool(res_holder.get("ok", True)),
                "action": act,
                "is_playing": self._is_playing,
                "is_liked": self._is_liked,
                "has_video": self._has_video,
                "guide_open": self._guide_open,
                "quality_label": self._quality_label,
                "is_live": self._is_live,
                "current_time": self._current_time,
                "duration": self._duration,
                "volume": self._volume_percent,
                "volume_percent": self._volume_percent,
                "muted": self._muted,
                "title": self._title,
                "channel": self._channel,
                "video_id": self._video_id,
                "thumbnail": self._thumbnail_url,
                "thumbnail_url": self._thumbnail_url,
                "url": self._url,
            }

        self._emit_status(force=True)
        return out

    def clear_cache(self) -> dict[str, Any]:
        """Clear YouTube WebView2 DiskCache + CacheStorage + ServiceWorkers WITHOUT touching Google cookies/login."""
        ram_before = self._estimate_ram_mb()
        with self._lock:
            loaded = self._loaded
            core = self._core
            bpid = self._browser_pid
            signed_in = self._signed_in

        if not loaded or core is None:
            return {
                "ok": True,
                "cleared": False,
                "ram_before_mb": 0,
                "ram_after_mb": 0,
                "freed_mb": 0,
                "signed_in": signed_in,
                "detail": "YouTube Lite nu este încărcat (0 MB RAM).",
            }

        done_ev = threading.Event()
        clear_info: dict[str, Any] = {"cleared": False, "error": ""}

        def _do_clear_on_ui() -> None:
            c = self._core
            if c is None:
                done_ev.set()
                return
            try:
                from Microsoft.Web.WebView2.Core import (  # type: ignore
                    CoreWebView2BrowsingDataKinds,
                    CoreWebView2MemoryUsageTargetLevel,
                )

                try:
                    c.MemoryUsageTargetLevel = CoreWebView2MemoryUsageTargetLevel.Low
                except Exception:
                    pass

                # STRICTLY DiskCache | CacheStorage | ServiceWorkers — NEVER Cookies, LocalStorage, or IndexedDb!
                safe_kinds = (
                    CoreWebView2BrowsingDataKinds.DiskCache
                    | CoreWebView2BrowsingDataKinds.CacheStorage
                    | CoreWebView2BrowsingDataKinds.ServiceWorkers
                )
                profile = getattr(c, "Profile", None)
                if profile is None:
                    clear_info["error"] = "CoreWebView2.Profile indisponibil"
                    done_ev.set()
                    return

                task = profile.ClearBrowsingDataAsync(safe_kinds)

                def _after(_t: Any) -> None:
                    clear_info["cleared"] = True
                    done_ev.set()

                try:
                    from System import Action  # type: ignore
                    from System.Threading.Tasks import Task  # type: ignore

                    if self._sync_scheduler is not None:
                        task.ContinueWith(Action[Task](_after), self._sync_scheduler)
                    else:
                        task.ContinueWith(Action[Task](_after))
                except Exception:
                    def _poll() -> None:
                        dl = time.monotonic() + 3.0
                        while not getattr(task, "IsCompleted", True) and time.monotonic() < dl:
                            time.sleep(0.05)
                        _after(task)

                    threading.Thread(target=_poll, daemon=True).start()
            except Exception as exc:
                clear_info["error"] = str(exc)
                done_ev.set()

        self._run_on_ui(_do_clear_on_ui)
        done_ev.wait(timeout=3.5)

        # Trim working set of YouTube's WebView2 process tree right after cache purge
        try:
            from .webview_memory import webview_memory

            if bpid > 0:
                webview_memory.trim_process_tree_for_pid(bpid)
            webview_memory.trim_process_tree()
        except Exception:
            pass

        time.sleep(0.22)
        ram_after = self._estimate_ram_mb()
        freed = max(0, ram_before - ram_after)
        self._record_ach("yt_ram_optimized", {"source": "clear_cache", "freed_mb": freed})
        self._emit_status(force=True)
        return {
            "ok": True,
            "cleared": bool(clear_info["cleared"]),
            "ram_before_mb": ram_before,
            "ram_after_mb": ram_after,
            "freed_mb": freed,
            "signed_in": self._signed_in,
            "error": clear_info.get("error", ""),
            "status": self.get_status(),
        }

    def unload(self) -> dict[str, Any]:
        """Hard-unload child WebView2 (Dispose -> 0 MB RAM) while keeping login profile/cookies on disk."""
        self._cancel_all_timers()

        with self._lock:
            was_loaded = self._loaded or self._webview is not None
            was_popout = self._popout_active
            was_video_fs = self._is_video_fullscreen
            was_win_fs = self._was_window_fullscreen
            self._loaded = False
            self._initializing = False
            self._visible = False
            self._temporary_hidden = False
            self._popout_active = False
            self._suspended = False
            self._is_playing = False
            self._is_liked = False
            self._has_video = False
            self._is_loading = False
            self._guide_open = False
            self._quality_label = "YouTube"
            self._is_live = False
            self._is_doc_playing_audio = False
            self._can_go_back = False
            self._can_go_forward = False
            self._is_video_fullscreen = False
            self._browser_pid = 0
            self._pending_nav_url = None
            self._bounds_dispatch_pending = False

        try:
            from .webview_memory import webview_memory

            webview_memory.unregister_extra_browser_pid("youtube")
        except Exception:
            pass

        if was_loaded or was_popout:
            def _do_dispose() -> None:
                with self._lock:
                    wv = self._webview
                    core = self._core
                    form = self._form
                    ov = self._overlay
                    self._webview = None
                    self._core = None

                # Always detach WebView2 cleanly from floating overlay BEFORE disposing WebView2!
                if ov is not None:
                    try:
                        ov.detach_webview_and_hide_on_ui(form)
                    except Exception:
                        pass

                if was_video_fs and not was_win_fs:
                    try:
                        from .window_chrome import window_chrome

                        window_chrome.exit_fullscreen()
                    except Exception:
                        pass

                if core is not None:
                    for ev_name, handler in (
                        ("SourceChanged", self._on_source_changed),
                        ("DocumentTitleChanged", self._on_title_changed),
                        ("NavigationStarting", self._on_navigation_starting),
                        ("NavigationCompleted", self._on_navigation_completed),
                        ("NewWindowRequested", self._on_new_window_requested),
                        ("ContainsFullScreenElementChanged", self._on_fullscreen_changed),
                        ("WebMessageReceived", self._on_web_message_received),
                        ("IsDocumentPlayingAudioChanged", self._on_doc_audio_changed),
                        ("ProcessFailed", self._on_process_failed),
                    ):
                        try:
                            ev = getattr(core, ev_name)
                            ev -= handler
                        except Exception:
                            pass

                if wv is not None:
                    try:
                        wv.Visible = False
                    except Exception:
                        pass
                    try:
                        wv.CoreWebView2InitializationCompleted -= self._on_core_init_completed
                    except Exception:
                        pass
                    try:
                        if form is not None and not getattr(form, "IsDisposed", False):
                            form.Controls.Remove(wv)
                    except Exception:
                        pass
                    try:
                        if not getattr(wv, "IsDisposed", False):
                            wv.Dispose()
                    except Exception:
                        pass

            self._run_on_ui(_do_dispose, wait=True, timeout=2.0)
            gc.collect()
            threading.Thread(target=self._trim_ram_bg, daemon=True).start()
            self._record_ach("yt_ram_optimized", {"source": "unload"})

        if was_popout:
            self._emit_overlay_state()
        self._emit_status(force=True)
        return self.get_status()

    def shutdown(self) -> None:
        """Clean shutdown called when Aura Music closes (closes YouTubeOverlayWindow before WebView2)."""
        try:
            ov = self._overlay
            if ov is not None:
                self._run_on_ui(lambda: ov.dispose_on_ui(self._form), wait=True, timeout=1.5)
                self._overlay = None
        except Exception:
            pass
        try:
            self.unload()
        except Exception:
            pass
        with self._lock:
            self._form = None

    def _estimate_ram_mb(self) -> int:
        with self._lock:
            loaded = self._loaded
            bpid = self._browser_pid
        if not loaded or bpid <= 0:
            return 0
        try:
            from .webview_memory import webview_memory

            return int(webview_memory.get_process_tree_ram_mb(bpid))
        except Exception:
            return 0

    def _inject_cookies_on_ui(self, core: Any, cookies_list: list[dict[str, Any]]) -> int:
        """Inject sanitized YouTube/Google cookies via official CoreWebView2.CookieManager API."""
        if core is None or not cookies_list:
            return 0
        try:
            import System  # type: ignore
            from Microsoft.Web.WebView2.Core import CoreWebView2CookieSameSiteKind  # type: ignore

            cm = core.CookieManager
            ss_none = getattr(CoreWebView2CookieSameSiteKind, "None")
            ss_lax = CoreWebView2CookieSameSiteKind.Lax
            ss_strict = CoreWebView2CookieSameSiteKind.Strict
            now_ts = int(time.time())
            injected = 0
            saw_auth = False

            for raw in cookies_list:
                rec = _normalize_cookie_record(raw)
                if not rec:
                    continue
                try:
                    ck = cm.CreateCookie(rec["name"], rec["value"], rec["domain"], rec["path"])
                    ck.IsSecure = bool(rec["secure"])
                    ck.IsHttpOnly = bool(rec["http_only"])
                    ss = rec["same_site"]
                    if ss == "none":
                        ck.SameSite = ss_none
                    elif ss == "strict":
                        ck.SameSite = ss_strict
                    else:
                        ck.SameSite = ss_lax
                    exp = int(rec["expires"] or 0)
                    if exp > now_ts:
                        ck.Expires = System.DateTimeOffset.FromUnixTimeSeconds(exp).UtcDateTime
                    cm.AddOrUpdateCookie(ck)
                    injected += 1
                    if rec["name"] in _YT_AUTH_COOKIE_NAMES:
                        saw_auth = True
                except Exception:
                    continue

            if saw_auth:
                with self._lock:
                    self._signed_in = True
            return injected
        except Exception:
            return 0

    def _refresh_signed_in_from_cookies_on_ui(self, core: Any) -> None:
        """Check CoreWebView2.CookieManager asynchronously for active YouTube session cookies."""
        if core is None:
            return
        try:
            from System import Action  # type: ignore
            from System.Collections.Generic import List  # type: ignore
            from System.Threading.Tasks import Task  # type: ignore
            from Microsoft.Web.WebView2.Core import CoreWebView2Cookie  # type: ignore

            task = core.CookieManager.GetCookiesAsync(YOUTUBE_HOME_URL)

            def _after(completed: Any) -> None:
                try:
                    found_auth = False
                    for ck in completed.Result:
                        if str(getattr(ck, "Name", "") or "") in _YT_AUTH_COOKIE_NAMES:
                            if str(getattr(ck, "Value", "") or ""):
                                found_auth = True
                                break
                    with self._lock:
                        self._signed_in = found_auth
                    self._emit_status()
                except Exception:
                    pass

            if self._sync_scheduler is not None:
                task.ContinueWith(Action[Task[List[CoreWebView2Cookie]]](_after), self._sync_scheduler)
            else:
                task.ContinueWith(Action[Task[List[CoreWebView2Cookie]]](_after))
        except Exception:
            pass

    def import_cookies(self, cookies_list: list[dict[str, Any]], reload_page: bool = True) -> dict[str, Any]:
        """Inject YouTube/Google session cookies into Child WebView2 and reload into the signed-in account."""
        sanitized: list[dict[str, Any]] = []
        has_auth = False
        for c in (cookies_list or []):
            norm = _normalize_cookie_record(c) if isinstance(c, dict) else None
            if norm:
                sanitized.append(norm)
                if norm["name"] in _YT_AUTH_COOKIE_NAMES:
                    has_auth = True

        if not sanitized:
            return {
                "ok": False,
                "imported": 0,
                "has_auth": False,
                "detail": "Nu au fost găsite cookie-uri valide pentru youtube.com / google.com.",
            }

        if not self.is_desktop_available():
            return {
                "ok": False,
                "imported": 0,
                "has_auth": has_auth,
                "detail": "Sincronizarea în YouTube Lite necesită aplicația desktop NOXTRIX pornită pe Windows.",
            }

        self._cancel_all_timers()
        result_box: dict[str, Any] = {"imported": 0, "queued": False}

        def _do_import() -> None:
            core = self._core
            wv = self._webview
            if core is None or wv is None or getattr(wv, "IsDisposed", False):
                with self._lock:
                    self._pending_cookies = list(sanitized)
                    self._pending_nav_url = YOUTUBE_HOME_URL
                    if has_auth:
                        self._signed_in = True
                result_box["queued"] = True
                result_box["imported"] = len(sanitized)
                self._create_webview_on_ui()
                return

            try:
                if self._suspended or getattr(core, "IsSuspended", False):
                    core.Resume()
                    with self._lock:
                        self._suspended = False
            except Exception:
                pass

            count = self._inject_cookies_on_ui(core, sanitized)
            result_box["imported"] = count
            if reload_page and count > 0:
                try:
                    core.Navigate(YOUTUBE_HOME_URL)
                except Exception:
                    pass
            self._refresh_signed_in_from_cookies_on_ui(core)

        self._run_on_ui(_do_import, wait=True, timeout=3.0)
        self._emit_status(force=True)
        return {
            "ok": result_box["imported"] > 0,
            "imported": result_box["imported"],
            "queued": result_box["queued"],
            "has_auth": has_auth,
            "status": self.get_status(),
        }

    def sign_out(self) -> dict[str, Any]:
        """Clear YouTube/Google cookies inside YouTube Lite WebView2 and reload signed-out Home."""
        def _do_sign_out() -> None:
            core = self._core
            if core is not None:
                try:
                    if self._suspended or getattr(core, "IsSuspended", False):
                        core.Resume()
                        with self._lock:
                            self._suspended = False
                    core.CookieManager.DeleteAllCookies()
                    core.Navigate(YOUTUBE_HOME_URL)
                except Exception:
                    pass
            with self._lock:
                self._signed_in = False
                self._pending_cookies = []

        self._run_on_ui(_do_sign_out, wait=True, timeout=2.0)
        self._emit_status(force=True)
        return {"ok": True, "status": self.get_status()}

    def get_status(self) -> dict[str, Any]:
        with self._lock:
            loaded = self._loaded
            visible = self._visible
            suspended = self._suspended
            url = self._url
            title = self._title
            channel = self._channel
            video_id = self._video_id
            thumbnail_url = self._thumbnail_url
            current_time = float(self._current_time)
            duration = float(self._duration)
            volume_percent = int(self._volume_percent)
            muted = bool(self._muted)
            is_playing = bool(self._is_playing or self._is_doc_playing_audio)
            is_liked = bool(self._is_liked)
            has_video = bool(self._has_video)
            is_loading = bool(self._is_loading)
            guide_open = bool(self._guide_open)
            quality_label = str(self._quality_label or "YouTube")
            is_live = bool(self._is_live)
            signed_in = bool(self._signed_in)
            bg_play = bool(self._settings.get("yt_background_play", False))
            can_back = self._can_go_back
            can_fwd = self._can_go_forward
            is_fs = self._is_video_fullscreen
            popout_active = bool(self._popout_active)
            ov_locked = bool(self._overlay_locked)
            ov_opacity = int(self._overlay_opacity)
            ov_w = int(self._overlay_width)
            ov_h = int(self._overlay_height)
            ov_x = self._overlay_x
            ov_y = self._overlay_y
            settings_copy = dict(self._settings)
            last_err = self._last_error
            desktop_ok = bool(os.name == "nt" and self._form is not None and not getattr(self._form, "IsDisposed", False))

        est_ram = self._estimate_ram_mb() if loaded else 0
        return {
            "desktop_available": desktop_ok,
            "loaded": loaded,
            "visible": visible,
            "suspended": suspended,
            "url": url,
            "title": title,
            "channel": channel,
            "video_id": video_id,
            "thumbnail": thumbnail_url,
            "thumbnail_url": thumbnail_url,
            "current_time": current_time,
            "duration": duration,
            "volume": volume_percent,
            "volume_percent": volume_percent,
            "muted": muted,
            "is_playing": is_playing,
            "is_liked": is_liked,
            "has_video": has_video,
            "is_loading": is_loading,
            "guide_open": guide_open,
            "quality_label": quality_label,
            "is_live": is_live,
            "signed_in": signed_in,
            "background_play": bg_play,
            "estimated_ram_mb": est_ram,
            "can_go_back": can_back,
            "can_go_forward": can_fwd,
            "is_video_fullscreen": is_fs,
            "popout_active": popout_active,
            "overlay_locked": ov_locked,
            "overlay_opacity": ov_opacity,
            "overlay_width": ov_w,
            "overlay_height": ov_h,
            "overlay_x": ov_x,
            "overlay_y": ov_y,
            "settings": settings_copy,
            "error": last_err,
        }


youtube_controller = YouTubeWebViewController()
