/* =========================================================================
   AURA MUSIC — YOUTUBE LITE FRONTEND CONTROLLER
   Native Child WebView2 Airspace Manager, DPI-Aware Bounds Sync,
   Eco-GPU Mode, Settings Sync & 1-Click Send to Convertor
   ========================================================================= */
(function () {
  "use strict";

  const $ = (id) => document.getElementById(id);

  const YT_DEFAULTS = {
    yt_background_play: false,
    yt_disable_ambient_mode: true,
    yt_disable_hover_preview: true,
    yt_auto_unload_minutes: 15,
    yt_aura_theme: true,
    yt_accent_player: true,
    yt_clean_ui: true,
    yt_hide_endscreen: true,
    yt_hide_shorts: false,
    yt_compact_header: true,
    yt_cinema_compact: false,
    yt_audio_focus_mode: "auto_pause",
    yt_bottom_bar_mode: "youtube_controls",
    yt_overlay_auto_lock: true,
    yt_overlay_locked: true,
    yt_overlay_opacity: 95,
    yt_overlay_width: 512,
    yt_overlay_height: 288,
  };

  const ytState = {
    activeTab: false,
    desktopAvailable: true,
    loaded: false,
    visible: false,
    suspended: false,
    userUnloaded: false,
    tempHiddenByOverlay: false,
    isPlaying: false,
    isLiked: false,
    hasVideo: false,
    isLoading: false,
    guideOpen: false,
    pendingFeed: "",
    pendingSearch: false,
    qualityLabel: "YouTube",
    isLive: false,
    channel: "YouTube",
    videoId: "",
    thumbnailUrl: "",
    currentTime: 0,
    duration: 0,
    volume: 100,
    muted: false,
    barManuallyCollapsed: false,
    signedIn: false,
    isVideoFullscreen: false,
    canGoBack: false,
    canGoForward: false,
    url: "https://www.youtube.com/",
    title: "YouTube",
    estimatedRamMb: 0,
    popoutActive: false,
    overlayLocked: true,
    overlayOpacity: 95,
    overlayWidth: 512,
    overlayHeight: 288,
    overlayX: null,
    overlayY: null,
    settings: { ...YT_DEFAULTS },
    initDone: false,
  };

  let boundsRafId = 0;
  let lastBoundsKey = "";
  let boundsInFlight = false;
  let queuedBoundsPayload = null;
  let resizeObserver = null;
  let overlayObserver = null;
  let statusPollTimer = null;
  let sidebarTransitionTimers = [];
  let lastThemeKey = "";
  let themeThrottleTimer = null;
  let opacityThrottleTimer = null;
  let pendingOpacityVal = null;
  let ytBarSeekDragging = false;
  let ytBarVolDragging = false;
  let ytBarVolTimer = null;
  let ytBarPendingVol = null;
  let navLoadingFailsafeTimer = null;
  let headerBarHideTimer = null;
  let optimisticNavUntil = 0;

  function detectFeedFromUrl(rawUrl) {
    try {
      const p = new URL(String(rawUrl || "https://www.youtube.com/")).pathname.toLowerCase();
      if (p === "/" || p === "") return "home";
      if (p.startsWith("/feed/subscriptions")) return "subscriptions";
      if (p.startsWith("/feed/history")) return "history";
    } catch (_) {}
    return "";
  }

  function formatLoaderLabel(rawUrl) {
    try {
      const u = new URL(String(rawUrl || "https://www.youtube.com/"));
      const p = (u.pathname || "/").toLowerCase();
      if (p === "/" || p === "") return "Se încarcă Acasă...";
      if (p.startsWith("/feed/subscriptions")) return "Se încarcă Abonamentele...";
      if (p.startsWith("/feed/history")) return "Se încarcă Istoricul...";
      if (p.startsWith("/results")) {
        const q = (u.searchParams.get("search_query") || "").trim();
        return q ? `Se caută „${q.slice(0, 36)}”...` : "Se caută pe YouTube...";
      }
      if (p.startsWith("/watch") || p.startsWith("/shorts")) return "Se încarcă videoclipul...";
    } catch (_) {}
    return "Se încarcă YouTube...";
  }

  function syncHeaderProgressBar() {
    const bar = $("ytHeaderProgressBar");
    const showBar = Boolean(ytState.activeTab && ytState.desktopAvailable && ytState.isLoading && !ytState.userUnloaded);
    if (bar) {
      if (!ytState.activeTab) {
        if (headerBarHideTimer) {
          clearTimeout(headerBarHideTimer);
          headerBarHideTimer = null;
        }
        bar.hidden = true;
        bar.classList.remove("active", "completing");
      } else if (showBar) {
        if (headerBarHideTimer) {
          clearTimeout(headerBarHideTimer);
          headerBarHideTimer = null;
        }
        bar.hidden = false;
        bar.classList.remove("completing");
        bar.classList.add("active");
      } else if (!bar.hidden && bar.classList.contains("active")) {
        bar.classList.add("completing");
        bar.classList.remove("active");
        if (headerBarHideTimer) clearTimeout(headerBarHideTimer);
        headerBarHideTimer = setTimeout(() => {
          headerBarHideTimer = null;
          if (!ytState.isLoading) {
            bar.hidden = true;
            bar.classList.remove("completing");
          }
        }, 210);
      }
    }

    const searchIco = $("globalSearchIco");
    const searchSpin = $("globalSearchSpinner");
    const showSearchSpin = Boolean(ytState.activeTab && ytState.isLoading && ytState.pendingSearch);
    if (searchIco) searchIco.hidden = showSearchSpin;
    if (searchSpin) searchSpin.hidden = !showSearchSpin;

    const btnReload = $("btnYtReload");
    if (btnReload) btnReload.classList.toggle("is-loading", showBar);

    const btnHome = $("btnYtHome");
    const btnSubs = $("btnYtSubs");
    const btnHist = $("btnYtHistory");
    if (btnHome) btnHome.classList.toggle("is-loading", Boolean(showBar && ytState.pendingFeed === "home"));
    if (btnSubs) btnSubs.classList.toggle("is-loading", Boolean(showBar && ytState.pendingFeed === "subscriptions"));
    if (btnHist) btnHist.classList.toggle("is-loading", Boolean(showBar && ytState.pendingFeed === "history"));
  }

  function beginNavigationLoading(targetUrl = "", opts = {}) {
    if (navLoadingFailsafeTimer) {
      clearTimeout(navLoadingFailsafeTimer);
      navLoadingFailsafeTimer = null;
    }
    const clean = String(targetUrl || "").trim();
    const feed = opts.isBackFwd ? "" : detectFeedFromUrl(clean);
    let isSearch = false;
    try {
      if (clean) {
        const u = new URL(clean);
        isSearch = u.pathname.toLowerCase().startsWith("/results");
      }
    } catch (_) {}

    ytState.isLoading = true;
    ytState.guideOpen = false;
    ytState.pendingFeed = feed;
    ytState.pendingSearch = isSearch;
    optimisticNavUntil = Date.now() + 260;

    if ($("ytLoaderLabel")) {
      $("ytLoaderLabel").textContent = clean ? formatLoaderLabel(clean) : "Se încarcă YouTube...";
    }

    navLoadingFailsafeTimer = setTimeout(() => {
      navLoadingFailsafeTimer = null;
      finishNavigationLoading();
    }, 6500);
    updateUI();
  }

  function finishNavigationLoading() {
    if (navLoadingFailsafeTimer) {
      clearTimeout(navLoadingFailsafeTimer);
      navLoadingFailsafeTimer = null;
    }
    ytState.isLoading = false;
    ytState.pendingFeed = "";
    ytState.pendingSearch = false;
    optimisticNavUntil = 0;
    syncHeaderProgressBar();
  }

  function getBottomBarMode() {
    const m = String((ytState.settings && ytState.settings.yt_bottom_bar_mode) || "youtube_controls").toLowerCase();
    return m === "hidden" ? "hidden" : "youtube_controls";
  }

  function formatMmSs(sec) {
    const s = Math.max(0, Math.floor(Number(sec) || 0));
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const r = s % 60;
    return h > 0
      ? `${h}:${String(m).padStart(2, "0")}:${String(r).padStart(2, "0")}`
      : `${m}:${String(r).padStart(2, "0")}`;
  }

  function shouldShowBottomBar() {
    if (!ytState.activeTab || !ytState.desktopAvailable) return false;
    if (!ytState.loaded || ytState.userUnloaded || ytState.popoutActive) return false;
    if (getBottomBarMode() !== "youtube_controls") return false;
    if (ytState.barManuallyCollapsed) return false;
    return Boolean(ytState.hasVideo);
  }

  async function sendControl(action, opts = {}) {
    if (!ytState.desktopAvailable || !ytState.loaded) return null;
    const payload = { action: String(action || "").toLowerCase() };
    if (typeof opts.seconds === "number" && Number.isFinite(opts.seconds)) {
      payload.seconds = opts.seconds;
    }
    if (typeof opts.volume === "number" && Number.isFinite(opts.volume)) {
      payload.volume = opts.volume;
    }
    if (typeof opts.value === "number" && Number.isFinite(opts.value)) {
      payload.value = opts.value;
    }
    try {
      const r = await fetch("/api/youtube/control", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (!r.ok) return null;
      const d = await r.json();
      if (d && typeof d === "object") {
        applyStatusPayload(d);
      }
      return d;
    } catch (_) {
      return null;
    }
  }

  /* =========================================================================
     AUDIO FOCUS INTERN (YouTube <-> Spotify Live / Soloist 24-bit & Local)
     Modes: "auto_pause" (default) | "ducking" (15% smooth) | "off"
     Includes 450ms anti-loop debounce + manual-volume override protection.
     ========================================================================= */
  const audioFocus = {
    internalLockUntil: 0,
    autoPausedSource: null, // "spotify" | "local" | null
    ducked: false,
    duckSource: null,       // "spotify" | "local" | null
    preDuckVol: null,
    lastDuckAppliedVol: null,
    rampTimer: null,
  };

  function getAudioFocusMode() {
    const m = String((ytState.settings && ytState.settings.yt_audio_focus_mode) || "auto_pause").toLowerCase();
    return m === "ducking" || m === "off" ? m : "auto_pause";
  }

  function getMusicFocusAdapter(preferred = null) {
    const sp = window.AuraSpotifyAudioFocus;
    const loc = window.AuraLocalAudioFocus;
    if (preferred === "spotify" && sp) return { name: "spotify", api: sp };
    if (preferred === "local" && loc) return { name: "local", api: loc };
    if (sp && typeof sp.isPlaying === "function" && sp.isPlaying()) return { name: "spotify", api: sp };
    if (loc && typeof loc.isPlaying === "function" && loc.isPlaying()) return { name: "local", api: loc };
    return null;
  }

  function clearDuckRamp() {
    if (audioFocus.rampTimer) {
      clearInterval(audioFocus.rampTimer);
      audioFocus.rampTimer = null;
    }
  }

  function rampMusicVolume(adapter, fromVol, toVol, durationMs = 220, onDone = null) {
    clearDuckRamp();
    if (!adapter || !adapter.api || typeof adapter.api.setDuckVolume !== "function") {
      if (onDone) onDone();
      return;
    }
    const steps = 6;
    const stepMs = Math.max(20, Math.round(durationMs / steps));
    let idx = 0;
    audioFocus.rampTimer = setInterval(() => {
      idx++;
      const t = Math.min(1, idx / steps);
      const cur = fromVol + (toVol - fromVol) * t;
      try {
        adapter.api.setDuckVolume(cur);
        audioFocus.lastDuckAppliedVol = cur;
      } catch (_) {}
      if (idx >= steps) {
        clearDuckRamp();
        if (onDone) onDone();
      }
    }, stepMs);
  }

  function restoreDuckedMusic(force = false) {
    if (!audioFocus.ducked) return;
    const srcName = audioFocus.duckSource;
    const preVol = audioFocus.preDuckVol;
    const appliedVol = audioFocus.lastDuckAppliedVol;
    audioFocus.ducked = false;
    audioFocus.duckSource = null;
    audioFocus.preDuckVol = null;
    audioFocus.lastDuckAppliedVol = null;
    clearDuckRamp();

    const adapter = getMusicFocusAdapter(srcName);
    if (!adapter || preVol === null || typeof adapter.api.getVolume !== "function") return;
    const curVol = Number(adapter.api.getVolume());
    // Anti-override protection: if user manually dragged the volume slider during ducking, respect their choice!
    if (!force && appliedVol !== null && Math.abs(curVol - appliedVol) > 0.055) {
      return;
    }
    audioFocus.internalLockUntil = Date.now() + 450;
    rampMusicVolume(adapter, curVol, preVol, 220);
  }

  function onYouTubePlaybackTransition(wasPlaying, isNowPlaying, isLoadedNow) {
    const mode = getAudioFocusMode();
    if (!isLoadedNow || !isNowPlaying) {
      if (audioFocus.ducked) restoreDuckedMusic(false);
      return;
    }
    if (!wasPlaying && isNowPlaying) {
      if (mode === "off" || Date.now() < audioFocus.internalLockUntil) return;
      const activeMusic = getMusicFocusAdapter();
      if (!activeMusic) return;

      if (mode === "auto_pause") {
        audioFocus.internalLockUntil = Date.now() + 450;
        audioFocus.autoPausedSource = activeMusic.name;
        try {
          activeMusic.api.pause();
        } catch (_) {}
      } else if (mode === "ducking") {
        if (audioFocus.ducked) return;
        const curVol = Number(activeMusic.api.getVolume());
        if (curVol <= 0.16) return;
        const targetDuck = Math.min(curVol, 0.15);
        audioFocus.ducked = true;
        audioFocus.duckSource = activeMusic.name;
        audioFocus.preDuckVol = curVol;
        audioFocus.lastDuckAppliedVol = curVol;
        audioFocus.internalLockUntil = Date.now() + 450;
        rampMusicVolume(activeMusic, curVol, targetDuck, 200);
      }
    }
  }

  function onMusicPlayStarted(sourceName) {
    if (Date.now() < audioFocus.internalLockUntil) return;
    // If YouTube isn't playing and music is still stuck ducked, restore cleanly
    if (audioFocus.ducked && !ytState.isPlaying) {
      restoreDuckedMusic(false);
    }
    const mode = getAudioFocusMode();
    if (mode !== "auto_pause") return;
    if (ytState.loaded && ytState.isPlaying && !ytState.suspended) {
      audioFocus.internalLockUntil = Date.now() + 450;
      audioFocus.autoPausedSource = null;
      fetch("/api/youtube/control", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "pause" }),
      })
        .then((r) => (r.ok ? r.json() : null))
        .then((d) => {
          if (d && typeof d.is_playing === "boolean") {
            ytState.isPlaying = d.is_playing;
            updateUI();
          }
        })
        .catch(() => {});
    }
  }

  window.AuraAudioFocus = {
    onMusicPlayStarted,
    restoreDuckedMusic,
    getState: () => ({ ...audioFocus, mode: getAudioFocusMode() }),
  };

  // All static modal / overlay / popover elements that must never be covered by native WebView2 airspace
  const STATIC_OVERLAY_IDS = [
    "userAccountPopover",
    "quickSearchModal",
    "settingsModal",
    "achievementsModal",
    "losslessAnalyzerModal",
    "cloudAccountModal",
    "lyricsModal",
    "ytBrowserLoginModal",
    "ytCustomizeModal",
    "spWrappedStoryModal",
    "fsNowOverlay",
    "globalDropOverlay",
    "auraWebBootSplash",
    "profilePopover",
    "audioPopover",
    "spDevicesMenu",
  ];

  // Dynamic overlay selectors created at runtime (e.g., Audio Pro EQ popover, Spotify context menus)
  const DYNAMIC_OVERLAY_SELECTORS = [
    ".ap-popover",
    ".sp-ctx-menu",
    ".modal-overlay:not([hidden])",
  ];

  function isElementVisiblyOpen(el) {
    if (!el || !el.isConnected || el.hidden) return false;
    const cs = window.getComputedStyle(el);
    if (!cs || cs.display === "none" || cs.visibility === "hidden") {
      return false;
    }
    const r = el.getBoundingClientRect();
    return r.width > 4 && r.height > 4;
  }

  function isAnyOverlayBlocking() {
    for (let i = 0; i < STATIC_OVERLAY_IDS.length; i++) {
      const el = $(STATIC_OVERLAY_IDS[i]);
      if (isElementVisiblyOpen(el)) return true;
    }
    for (let i = 0; i < DYNAMIC_OVERLAY_SELECTORS.length; i++) {
      const nodes = document.querySelectorAll(DYNAMIC_OVERLAY_SELECTORS[i]);
      for (let j = 0; j < nodes.length; j++) {
        if (isElementVisiblyOpen(nodes[j])) return true;
      }
    }
    return false;
  }

  function isConvertibleYouTubeUrl(url) {
    const u = String(url || "").trim();
    if (!u) return false;
    return /youtube\.com\/(watch\?.*v=|shorts\/|live\/)|youtu\.be\/[A-Za-z0-9_-]{6,}/i.test(u);
  }

  function formatCompactUrl(url) {
    const raw = String(url || "").trim();
    if (!raw) return "youtube.com";
    try {
      const u = new URL(raw);
      const path = (u.pathname || "/") + (u.search || "");
      const host = u.hostname.replace(/^www\./i, "");
      if (path === "/" || path === "") return host;
      const combined = host + path;
      return combined.length > 52 ? combined.slice(0, 51) + "…" : combined;
    } catch (_) {
      return raw.length > 52 ? raw.slice(0, 51) + "…" : raw;
    }
  }

  function getViewportBounds() {
    const host = $("youtubeViewportHost");
    if (!host) return null;
    const rect = host.getBoundingClientRect();
    if (rect.width < 20 || rect.height < 20) return null;

    // Leave a 4px breathing margin on right/bottom edges when unmaximized so frameless resize grips stay usable
    const isFramelessNormal =
      document.body.classList.contains("is-frameless-desktop") &&
      !document.body.classList.contains("win-maximized");
    const insetRight = isFramelessNormal && rect.right >= window.innerWidth - 6 ? 4 : 0;
    const insetBottom = isFramelessNormal && rect.bottom >= window.innerHeight - 6 ? 4 : 0;

    return {
      x: Math.max(0, Math.round(rect.left)),
      y: Math.max(0, Math.round(rect.top)),
      width: Math.max(20, Math.round(rect.width - insetRight)),
      height: Math.max(20, Math.round(rect.height - insetBottom)),
      dpr: Number(window.devicePixelRatio || 1),
      vw: Number(window.innerWidth || 0),
      vh: Number(window.innerHeight || 0),
    };
  }

  function syncEcoGpuBodyClass() {
    const ecoOn = Boolean(
      ytState.activeTab &&
      ytState.desktopAvailable &&
      !ytState.userUnloaded &&
      !ytState.tempHiddenByOverlay &&
      !ytState.popoutActive
    );
    const prev = document.body.classList.contains("yt-eco-active");
    if (prev !== ecoOn) {
      document.body.classList.toggle("yt-eco-active", ecoOn);
      if (typeof window.syncAuroraLoopState === "function") {
        window.syncAuroraLoopState();
      }
      if (ecoOn && typeof window.releaseParticlesCanvas === "function") {
        window.releaseParticlesCanvas();
      }
    }
  }

  function updateUI() {
    const isDesktop = Boolean(ytState.desktopAvailable);

    // Sidebar playing dot (especially helpful when YouTube Premium plays in background)
    const navDot = $("navYoutubeDot");
    if (navDot) {
      navDot.hidden = !(ytState.loaded && ytState.isPlaying);
    }

    // Navigation buttons & Quick Feeds (Unified 42px Header)
    const btnBack = $("btnYtBack");
    const btnFwd = $("btnYtForward");
    const btnReload = $("btnYtReload");
    const btnGuide = $("btnYtGuideToggle");
    const btnHome = $("btnYtHome");
    const btnSubs = $("btnYtSubs");
    const btnHist = $("btnYtHistory");
    const btnUnload = $("btnYtUnload");
    const btnClearCache = $("btnYtClearCache");
    const btnCustClearCache = $("btnYtCustClearCache");
    const btnBg = $("btnYtBgPlay");
    const btnPopout = $("btnYtPopout");
    const lblPopout = $("ytPopoutBtnLabel");
    const btnSend = $("btnYtSendToConvertor");
    const btnLogin = $("btnYtBrowserLogin");
    const lblLogin = $("ytBrowserLoginLabel");
    const btnSignOut = $("btnYtSignOut");
    const btnCustSignOut = $("btnYtCustSignOut");
    const btnBarRestore = $("btnYtBarRestore");

    if (btnBack) btnBack.disabled = !isDesktop || !ytState.loaded || !ytState.canGoBack;
    if (btnFwd) btnFwd.disabled = !isDesktop || !ytState.loaded || !ytState.canGoForward;
    if (btnReload) btnReload.disabled = !isDesktop || !ytState.loaded;
    if (btnGuide) {
      btnGuide.disabled = !isDesktop || !ytState.loaded;
      btnGuide.classList.toggle("active", Boolean(ytState.guideOpen));
      btnGuide.setAttribute("aria-pressed", ytState.guideOpen ? "true" : "false");
    }
    if (btnHome) btnHome.disabled = !isDesktop;
    if (btnSubs) btnSubs.disabled = !isDesktop;
    if (btnHist) btnHist.disabled = !isDesktop;
    if (btnUnload) btnUnload.disabled = !isDesktop || !ytState.loaded;
    if (btnClearCache) btnClearCache.disabled = !isDesktop || !ytState.loaded;
    if (btnCustClearCache) btnCustClearCache.disabled = !isDesktop || !ytState.loaded;

    // Highlight active quick feed tab immediately (optimistic pendingFeed -> confirmed URL)
    const activeFeed = ytState.pendingFeed || detectFeedFromUrl(ytState.url);
    if (btnHome) btnHome.classList.toggle("active", activeFeed === "home");
    if (btnSubs) btnSubs.classList.toggle("active", activeFeed === "subscriptions");
    if (btnHist) btnHist.classList.toggle("active", activeFeed === "history");
    syncHeaderProgressBar();

    if (btnBarRestore) {
      btnBarRestore.hidden = !(
        ytState.activeTab &&
        ytState.loaded &&
        !ytState.userUnloaded &&
        !ytState.popoutActive &&
        ytState.hasVideo &&
        ytState.barManuallyCollapsed &&
        getBottomBarMode() === "youtube_controls"
      );
    }

    if (btnPopout) {
      btnPopout.disabled = !isDesktop;
      btnPopout.classList.toggle("active", Boolean(ytState.popoutActive));
      if (lblPopout) {
        lblPopout.textContent = ytState.popoutActive ? "Readu" : "Pop-Out";
      }
      btnPopout.title = ytState.popoutActive
        ? "Readu videoclipul înapoi în NOXTRIX (Ctrl+Alt+P)"
        : "Scoate videoclipul într-o fereastră flotantă Always-On-Top cu Mod Ghost (Ctrl+Alt+P)";
    }
    if (btnLogin) {
      btnLogin.disabled = !isDesktop;
      btnLogin.classList.toggle("signed-in", Boolean(ytState.signedIn));
    }
    if (lblLogin) {
      lblLogin.textContent = ytState.signedIn ? "Sesiune Google Conectată" : "Neconectat";
    }
    if ($("ytLoginDot")) {
      $("ytLoginDot").classList.toggle("signed-in", Boolean(ytState.signedIn));
    }
    if (btnSignOut) {
      btnSignOut.hidden = !ytState.signedIn;
    }
    if (btnCustSignOut) {
      btnCustSignOut.hidden = !ytState.signedIn;
    }

    // Compact title (with full URL in tooltip — no raw long URL cluttering the slim 34px bar)
    const metaPill = $("ytMetaPill");
    const titleEl = $("ytTitleText");
    const urlEl = $("ytUrlHint");
    if (titleEl) {
      titleEl.textContent = ytState.loaded
        ? (ytState.title || "YouTube")
        : (ytState.userUnloaded ? "YouTube inactiv (0 MB)" : "YouTube");
      titleEl.title = ytState.url ? `${ytState.title || "YouTube"} — ${ytState.url}` : (ytState.title || "YouTube");
    }
    if (metaPill) {
      metaPill.title = ytState.url || "https://www.youtube.com/";
    }
    if (urlEl) {
      urlEl.textContent = ytState.loaded ? formatCompactUrl(ytState.url) : "youtube.com";
      urlEl.title = ytState.url || "https://www.youtube.com/";
    }

    // Status badge + RAM readout
    const badge = $("ytStateBadge");
    if (badge) {
      let stateText = "0 MB";
      let stateMode = "idle";
      if (!isDesktop) {
        stateText = "Desktop Only";
        stateMode = "muted";
      } else if (!ytState.loaded) {
        stateText = "0 MB";
        stateMode = "idle";
      } else if (ytState.popoutActive) {
        stateText = ytState.overlayLocked ? "Pop-Out • Ghost" : "Pop-Out • Edit";
        stateMode = ytState.overlayLocked ? "active" : "bg";
      } else if (ytState.suspended) {
        stateText = "Eco Suspendat";
        stateMode = "suspended";
      } else if (!ytState.visible && ytState.isPlaying && ytState.settings.yt_background_play) {
        stateText = "Fundal Audio";
        stateMode = "bg";
      } else {
        stateText = ytState.estimatedRamMb > 0 ? `Activ • ${ytState.estimatedRamMb} MB` : "Activ";
        stateMode = "active";
      }
      badge.textContent = stateText;
      badge.dataset.ytstate = stateMode;
    }

    // Background Play quick toggle
    if (btnBg) {
      const bgOn = Boolean(ytState.settings.yt_background_play);
      btnBg.classList.toggle("active", bgOn);
      btnBg.setAttribute("aria-pressed", bgOn ? "true" : "false");
      btnBg.title = bgOn
        ? "Redare în fundal ACTIVĂ (audio YouTube Premium continuă când schimbi tab-ul)"
        : "Redare în fundal OPRITĂ (YouTube intră automat în Eco Suspendat când schimbi tab-ul)";
    }

    // Send to Convertor accent emerald button
    if (btnSend) {
      const canConvert = ytState.loaded && isConvertibleYouTubeUrl(ytState.url);
      btnSend.disabled = !canConvert;
      btnSend.classList.toggle("ready", canConvert);
      btnSend.title = canConvert
        ? `Trimite acest clip direct în Convertor (${ytState.url})`
        : "Deschide un clip (/watch?v= sau /shorts/) pentru a-l trimite instant în Convertor";
    }

    // Viewport overlays (Pop-Out Control Card / Web Studio / Unloaded / Loader / Airspace backdrop)
    const popCard = $("ytPopoutControlCard");
    const webCard = $("ytWebOnlyCard");
    const unloadedCard = $("ytUnloadedOverlay");
    const loaderCard = $("ytLoaderOverlay");
    const airspaceCard = $("ytAirspaceOverlay");

    if (popCard) popCard.hidden = !isDesktop || !ytState.popoutActive;
    if (webCard) webCard.hidden = isDesktop;
    if (unloadedCard) unloadedCard.hidden = !isDesktop || ytState.popoutActive || !ytState.userUnloaded || ytState.loaded;
    if (loaderCard) {
      loaderCard.hidden =
        !isDesktop || ytState.popoutActive || ytState.userUnloaded || ytState.loaded || ytState.tempHiddenByOverlay || !ytState.activeTab;
    }
    if (airspaceCard) {
      airspaceCard.hidden = !isDesktop || ytState.popoutActive || !ytState.tempHiddenByOverlay;
    }

    // Sync Live Pop-Out Overlay Control Card UI
    if (popCard) {
      const clipTitleEl = $("ytPopoutClipTitle");
      if (clipTitleEl) clipTitleEl.textContent = ytState.title || "YouTube";

      const modeBadge = $("ytPopoutModeBadge");
      const ghostRow = $("ytOverlayGhostRow");
      const ghostChk = $("ytOverlayGhostToggle");
      if (modeBadge) {
        modeBadge.textContent = ytState.overlayLocked ? "🔒 Mod Ghost — Click-Through" : "🔓 Deblocat — Mutare/Resize";
        modeBadge.classList.toggle("locked", Boolean(ytState.overlayLocked));
        modeBadge.classList.toggle("unlocked", !ytState.overlayLocked);
      }
      if (ghostRow) {
        ghostRow.classList.toggle("unlocked", !ytState.overlayLocked);
      }
      if (ghostChk) {
        ghostChk.checked = Boolean(ytState.overlayLocked);
      }

      const opRng = $("ytOverlayOpacityRange");
      const opVal = $("ytOverlayOpacityVal");
      const opPct = Math.max(30, Math.min(100, Math.round(Number(ytState.overlayOpacity || 95))));
      if (opRng && document.activeElement !== opRng) {
        opRng.value = String(opPct);
      }
      if (opVal) opVal.textContent = `${opPct}%`;

      const presetWrap = $("ytOverlayPresetBtns");
      if (presetWrap) {
        const w = Number(ytState.overlayWidth || 512);
        const h = Number(ytState.overlayHeight || 288);
        const dims = { small: [384, 216], medium: [512, 288], large: [640, 360] };
        presetWrap.querySelectorAll("[data-ytpreset]").forEach((btn) => {
          const p = btn.getAttribute("data-ytpreset");
          const d = dims[p];
          btn.classList.toggle("active", Boolean(d && Math.abs(w - d[0]) <= 8 && Math.abs(h - d[1]) <= 8));
        });
      }
    }

    renderYouTubeBottomBar();
    if (typeof window.syncMiniPlayerVisibility === "function") {
      window.syncMiniPlayerVisibility();
    }
    syncEcoGpuBodyClass();
    syncSettingsModalControls();
  }

  function renderYouTubeBottomBar() {
    const thumbEl = $("ytBarThumb");
    const titleEl = $("ytBarTitle");
    const chanEl = $("ytBarChannel");
    const badgeEl = $("ytBarBadge");
    const playIco = $("ytBarIconPlay");
    const pauseIco = $("ytBarIconPause");
    const curEl = $("ytBarCurTime");
    const durEl = $("ytBarDurTime");
    const seekEl = $("ytBarSeek");
    const likeBtn = $("btnYtBarLike");
    const volRange = $("ytBarVolRange");
    const volPctEl = $("ytBarVolPct");
    const volOnIco = $("ytBarVolOnIco");
    const volMuteIco = $("ytBarVolMuteIco");

    if (thumbEl) {
      const nextSrc = ytState.thumbnailUrl
        ? (typeof window.resolveCoverSrc === "function" ? window.resolveCoverSrc(ytState.thumbnailUrl) : ytState.thumbnailUrl)
        : "";
      if (nextSrc && thumbEl.dataset.srcRaw !== ytState.thumbnailUrl) {
        thumbEl.dataset.srcRaw = ytState.thumbnailUrl;
        thumbEl.src = nextSrc;
      }
    }
    if (titleEl) {
      titleEl.textContent = ytState.title || "YouTube";
      titleEl.title = ytState.title || "YouTube";
    }
    if (chanEl) {
      chanEl.textContent = ytState.channel || "YouTube";
    }
    if (badgeEl) {
      badgeEl.textContent = ytState.isLive ? "LIVE" : (ytState.qualityLabel || "YouTube");
      badgeEl.classList.toggle("is-live", Boolean(ytState.isLive));
    }
    if (playIco && pauseIco) {
      const playing = Boolean(ytState.isPlaying);
      playIco.hidden = playing;
      playIco.style.display = playing ? "none" : "block";
      pauseIco.hidden = !playing;
      pauseIco.style.display = playing ? "block" : "none";
    }

    const dur = Math.max(0, Number(ytState.duration) || 0);
    const cur = Math.max(0, Math.min(dur > 0 ? dur : 999999, Number(ytState.currentTime) || 0));
    if (!ytBarSeekDragging) {
      if (curEl) curEl.textContent = formatMmSs(cur);
      if (durEl) durEl.textContent = ytState.isLive ? "LIVE" : formatMmSs(dur);
      if (seekEl) {
        const pct = ytState.isLive ? 100 : (dur > 0 ? Math.max(0, Math.min(100, (cur / dur) * 100)) : 0);
        seekEl.value = String(pct.toFixed(2));
        seekEl.disabled = Boolean(ytState.isLive || dur <= 0);
        if (typeof window.syncRangeFill === "function") {
          window.syncRangeFill(seekEl);
        } else {
          seekEl.style.setProperty("--fill-pos", `${pct}%`);
        }
      }
    }

    if (likeBtn) {
      const liked = Boolean(ytState.isLiked);
      likeBtn.classList.toggle("liked", liked);
      likeBtn.setAttribute("aria-pressed", liked ? "true" : "false");
      likeBtn.title = liked
        ? "Apreciat pe YouTube (Click pentru a retrage Like)"
        : "Apreciază videoclipul pe YouTube (Like)";
    }

    const vol = Math.max(0, Math.min(100, Math.round(Number(ytState.volume ?? 100))));
    const isMuted = Boolean(ytState.muted || vol === 0);
    if (!ytBarVolDragging && volRange) {
      const dispVol = isMuted ? 0 : vol;
      volRange.value = String(dispVol);
      if (typeof window.syncRangeFill === "function") {
        window.syncRangeFill(volRange);
      } else {
        volRange.style.setProperty("--fill-pos", `${dispVol}%`);
      }
    }
    if (volPctEl) {
      volPctEl.textContent = isMuted ? "0%" : `${vol}%`;
    }
    if (volOnIco && volMuteIco) {
      volOnIco.hidden = isMuted;
      volOnIco.style.display = isMuted ? "none" : "block";
      volMuteIco.hidden = !isMuted;
      volMuteIco.style.display = isMuted ? "block" : "none";
    }
  }

  function applyStatusPayload(data) {
    if (!data || typeof data !== "object") return;
    const prevPlaying = Boolean(ytState.isPlaying);
    if (typeof data.desktop_available === "boolean") {
      ytState.desktopAvailable = data.desktop_available;
    }
    if (typeof data.loaded === "boolean") ytState.loaded = data.loaded;
    if (typeof data.visible === "boolean") ytState.visible = data.visible;
    if (typeof data.suspended === "boolean") ytState.suspended = data.suspended;
    if (typeof data.is_playing === "boolean") ytState.isPlaying = data.is_playing;
    if (typeof data.is_liked === "boolean") ytState.isLiked = data.is_liked;
    if (typeof data.guide_open === "boolean") ytState.guideOpen = data.guide_open;
    if (typeof data.is_loading === "boolean") {
      if (data.is_loading) {
        ytState.isLoading = true;
        if (!navLoadingFailsafeTimer) {
          navLoadingFailsafeTimer = setTimeout(() => {
            navLoadingFailsafeTimer = null;
            finishNavigationLoading();
          }, 6500);
        }
      } else if (Date.now() >= optimisticNavUntil) {
        if (navLoadingFailsafeTimer) {
          clearTimeout(navLoadingFailsafeTimer);
          navLoadingFailsafeTimer = null;
        }
        ytState.isLoading = false;
        ytState.pendingFeed = "";
        ytState.pendingSearch = false;
      }
    }
    if (typeof data.has_video === "boolean") {
      const hadVid = ytState.hasVideo;
      ytState.hasVideo = data.has_video;
      if (!hadVid && ytState.hasVideo) {
        ytState.barManuallyCollapsed = false;
      }
    }
    if (typeof data.quality_label === "string" && data.quality_label) ytState.qualityLabel = data.quality_label;
    if (typeof data.is_live === "boolean") ytState.isLive = data.is_live;
    if (typeof data.channel === "string" && data.channel) ytState.channel = data.channel;
    if (typeof data.video_id === "string") {
      if (data.video_id && data.video_id !== ytState.videoId) {
        ytState.barManuallyCollapsed = false;
      }
      ytState.videoId = data.video_id;
    }
    if (typeof data.thumbnail_url === "string") ytState.thumbnailUrl = data.thumbnail_url;
    else if (typeof data.thumbnail === "string") ytState.thumbnailUrl = data.thumbnail;
    if (typeof data.current_time === "number" && Number.isFinite(data.current_time)) ytState.currentTime = data.current_time;
    if (typeof data.duration === "number" && Number.isFinite(data.duration)) ytState.duration = data.duration;
    if (typeof data.volume_percent === "number" && Number.isFinite(data.volume_percent)) ytState.volume = data.volume_percent;
    else if (typeof data.volume === "number" && Number.isFinite(data.volume)) ytState.volume = data.volume;
    if (typeof data.muted === "boolean") ytState.muted = data.muted;
    if (typeof data.signed_in === "boolean") ytState.signedIn = data.signed_in;
    if (typeof data.is_video_fullscreen === "boolean") ytState.isVideoFullscreen = data.is_video_fullscreen;
    if (typeof data.can_go_back === "boolean") ytState.canGoBack = data.can_go_back;
    if (typeof data.can_go_forward === "boolean") ytState.canGoForward = data.can_go_forward;
    if (typeof data.url === "string" && data.url) ytState.url = data.url;
    if (typeof data.title === "string" && data.title) ytState.title = data.title;
    if (typeof data.estimated_ram_mb === "number") ytState.estimatedRamMb = data.estimated_ram_mb;
    if (typeof data.popout_active === "boolean") {
      ytState.popoutActive = data.popout_active;
      if (ytState.popoutActive) {
        ytState.tempHiddenByOverlay = false;
        ytState.userUnloaded = false;
      }
    }
    if (typeof data.overlay_locked === "boolean") ytState.overlayLocked = data.overlay_locked;
    if (typeof data.overlay_opacity === "number") ytState.overlayOpacity = data.overlay_opacity;
    if (typeof data.overlay_width === "number") ytState.overlayWidth = data.overlay_width;
    if (typeof data.overlay_height === "number") ytState.overlayHeight = data.overlay_height;
    if ("overlay_x" in data) ytState.overlayX = data.overlay_x;
    if ("overlay_y" in data) ytState.overlayY = data.overlay_y;
    if (typeof data.background_play === "boolean") {
      ytState.settings.yt_background_play = data.background_play;
    }
    if (data.settings && typeof data.settings === "object") {
      ytState.settings = { ...YT_DEFAULTS, ...ytState.settings, ...data.settings };
    }
    if (!ytState.loaded && ytState.activeTab && ytState.desktopAvailable && !ytState.userUnloaded && data.error) {
      ytState.userUnloaded = true;
    }
    onYouTubePlaybackTransition(prevPlaying, Boolean(ytState.isPlaying), Boolean(ytState.loaded));
    updateUI();
  }

  async function fetchStatus() {
    try {
      const r = await fetch("/api/youtube/status");
      if (!r.ok) return null;
      const d = await r.json();
      applyStatusPayload(d);
      return d;
    } catch (_) {
      ytState.desktopAvailable = false;
      updateUI();
      return null;
    }
  }

  async function flushBoundsQueue() {
    if (boundsInFlight || !queuedBoundsPayload) return;
    if (!ytState.activeTab || !ytState.desktopAvailable || ytState.userUnloaded || ytState.tempHiddenByOverlay || ytState.popoutActive) {
      queuedBoundsPayload = null;
      return;
    }
    boundsInFlight = true;
    const payload = queuedBoundsPayload;
    queuedBoundsPayload = null;
    try {
      await fetch("/api/youtube/bounds", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
    } catch (_) {
    } finally {
      boundsInFlight = false;
      if (queuedBoundsPayload) {
        flushBoundsQueue();
      }
    }
  }

  function scheduleBoundsSync(force = false) {
    if (!ytState.activeTab || !ytState.desktopAvailable || ytState.userUnloaded || ytState.tempHiddenByOverlay || ytState.popoutActive) {
      return;
    }
    if (boundsRafId) return;
    boundsRafId = requestAnimationFrame(() => {
      boundsRafId = 0;
      const b = getViewportBounds();
      if (!b) return;
      const key = `${b.x},${b.y},${b.width},${b.height},${b.dpr},${b.vw},${b.vh}`;
      if (!force && key === lastBoundsKey) return;
      lastBoundsKey = key;
      queuedBoundsPayload = b;
      flushBoundsQueue();
    });
  }

  async function setPopout(active, locked = undefined) {
    if (!ytState.desktopAvailable) return;
    try {
      const payload = { active: Boolean(active) };
      if (typeof locked === "boolean") payload.locked = locked;
      const r = await fetch("/api/youtube/popout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (r.ok) {
        const d = await r.json();
        applyStatusPayload(d);
        if (!d.popout_active && ytState.activeTab && !isAnyOverlayBlocking()) {
          // Immediately sync docked bounds after WebView2 returns into Aura Music
          setTimeout(() => scheduleBoundsSync(true), 60);
        }
      }
    } catch (_) {}
  }

  function togglePopout() {
    setPopout(!ytState.popoutActive);
  }

  async function updateOverlayConfig(patch) {
    if (!ytState.desktopAvailable || !patch || typeof patch !== "object") return;
    if (typeof patch.locked === "boolean") ytState.overlayLocked = patch.locked;
    if (typeof patch.opacity === "number") ytState.overlayOpacity = patch.opacity;
    updateUI();
    try {
      const r = await fetch("/api/youtube/overlay-config", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(patch),
      });
      if (r.ok) {
        const d = await r.json();
        applyStatusPayload(d);
      }
    } catch (_) {}
  }

  function scheduleOpacityPush(val) {
    const pct = Math.max(30, Math.min(100, Math.round(Number(val) || 95)));
    ytState.overlayOpacity = pct;
    if ($("ytOverlayOpacityVal")) $("ytOverlayOpacityVal").textContent = `${pct}%`;
    pendingOpacityVal = pct;
    if (opacityThrottleTimer) return;
    opacityThrottleTimer = setTimeout(() => {
      opacityThrottleTimer = null;
      if (pendingOpacityVal !== null) {
        const sendVal = pendingOpacityVal;
        pendingOpacityVal = null;
        updateOverlayConfig({ opacity: sendVal });
      }
    }, 45);
  }

  async function requestShow(url = null) {
    if (!ytState.activeTab || ytState.userUnloaded) return;

    // If web-only mode is detected by web_engine.js, don't try to create native WebView2
    if (typeof window.AURA_IS_WEB_ONLY === "function" && window.AURA_IS_WEB_ONLY()) {
      ytState.desktopAvailable = false;
      updateUI();
      return;
    }

    if (ytState.popoutActive) {
      // Keep floating overlay running; only sync docked bounds to backend for when user docks back
      const b = getViewportBounds();
      if (b) {
        fetch("/api/youtube/show", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(url ? { ...b, url } : b),
        }).catch(() => {});
      }
      updateUI();
      return;
    }

    if (isAnyOverlayBlocking()) {
      ytState.tempHiddenByOverlay = true;
      updateUI();
      return;
    }

    ytState.tempHiddenByOverlay = false;
    updateUI();

    const b = getViewportBounds() || {
      x: 224,
      y: 84,
      width: Math.max(640, window.innerWidth - 224),
      height: Math.max(420, window.innerHeight - 150),
      dpr: Number(window.devicePixelRatio || 1),
      vw: Number(window.innerWidth || 0),
      vh: Number(window.innerHeight || 0),
    };
    lastBoundsKey = `${b.x},${b.y},${b.width},${b.height},${b.dpr},${b.vw},${b.vh}`;

    const body = { ...b };
    if (url) body.url = url;

    try {
      const r = await fetch("/api/youtube/show", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (r.ok) {
        const d = await r.json();
        applyStatusPayload(d);
        // Send one follow-up bounds sync after layout settles
        setTimeout(() => scheduleBoundsSync(true), 120);
      }
    } catch (_) {}
  }

  async function requestHide(temporary = false) {
    try {
      const r = await fetch("/api/youtube/hide", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ temporary: Boolean(temporary) }),
      });
      if (r.ok) {
        const d = await r.json();
        applyStatusPayload(d);
      }
    } catch (_) {}
  }

  async function sendAction(action, url = null) {
    if (!ytState.desktopAvailable) return;
    try {
      const payload = { action };
      if (url) payload.url = url;
      const r = await fetch("/api/youtube/action", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (r.ok) {
        const d = await r.json();
        if (action === "unload") {
          ytState.userUnloaded = true;
          ytState.tempHiddenByOverlay = false;
          lastBoundsKey = "";
          if (typeof window.showToast === "function") {
            window.showToast("YouTube eliberat din RAM (0 MB). Sesiunea Google a rămas salvată.");
          }
          if (typeof window.refreshLiveRamReadout === "function") {
            setTimeout(() => window.refreshLiveRamReadout(), 650);
          }
        }
        applyStatusPayload(d);
      }
    } catch (_) {}
  }

  async function clearYouTubeCache() {
    if (!ytState.desktopAvailable || !ytState.loaded) return;
    const btnA = $("btnYtClearCache");
    const btnB = $("btnYtCustClearCache");
    if (btnA) btnA.disabled = true;
    if (btnB) btnB.disabled = true;
    try {
      const r = await fetch("/api/youtube/clear-cache", { method: "POST" });
      const d = await r.json();
      if (d && d.status) applyStatusPayload(d.status);
      if (typeof window.showToast === "function") {
        if (d && d.ok) {
          const before = Number(d.ram_before_mb || 0);
          const after = Number(d.ram_after_mb || 0);
          const freed = Number(d.freed_mb || 0);
          window.showToast(
            freed > 0
              ? `Cache YouTube curățat (login păstrat): ${before} MB → ${after} MB (-${freed} MB)`
              : `Cache YouTube curățat (login păstrat) • RAM curent: ${after} MB`
          );
        } else {
          window.showToast("Nu s-a putut curăța cache-ul YouTube.");
        }
      }
      if (typeof window.refreshLiveRamReadout === "function") {
        setTimeout(() => window.refreshLiveRamReadout(), 350);
      }
    } catch (_) {
    } finally {
      updateUI();
    }
  }

  async function saveSettings(patch, showFeedback = false) {
    ytState.settings = { ...ytState.settings, ...patch };
    if ("yt_audio_focus_mode" in patch && patch.yt_audio_focus_mode !== "ducking") {
      restoreDuckedMusic(true);
    }
    updateUI();
    try {
      const r = await fetch("/api/youtube/settings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(patch),
      });
      if (r.ok) {
        const d = await r.json();
        if (d.settings) {
          ytState.settings = { ...YT_DEFAULTS, ...d.settings };
        }
        if (d.status) {
          applyStatusPayload(d.status);
        } else {
          updateUI();
        }
        if (showFeedback && typeof window.showToast === "function") {
          if ("yt_background_play" in patch) {
            window.showToast(
              ytState.settings.yt_background_play
                ? "Redare YouTube în fundal ACTIVATĂ (ideal pentru YouTube Premium)."
                : "Redare în fundal OPRITĂ — YouTube intră în Eco Suspendat când schimbi tab-ul."
            );
          } else {
            window.showToast("Setările YouTube au fost salvate.");
          }
        }
      }
    } catch (_) {}
  }

  function rgbTripletToHex(r, g, b) {
    const h = (n) => Math.max(0, Math.min(255, Math.round(Number(n) || 0))).toString(16).padStart(2, "0");
    return `#${h(r)}${h(g)}${h(b)}`;
  }

  function extractAuraThemePalette() {
    const cs = window.getComputedStyle(document.documentElement);
    const readVar = (name, fb) => (cs.getPropertyValue(name) || "").trim() || fb;

    // Check if user equipped one of Aura's custom unlockable themes
    const customTheme =
      window.AuraAchievements && typeof window.AuraAchievements.getActiveThemeOverride === "function"
        ? window.AuraAchievements.getActiveThemeOverride()
        : null;

    let r1, g1, b1, r2, g2, b2, themeId, themeName;
    if (customTheme && Array.isArray(customTheme.c1) && Array.isArray(customTheme.c2)) {
      if (customTheme.prismatic) {
        r1 = Number(readVar("--ac-r", customTheme.c1[0]));
        g1 = Number(readVar("--ac-g", customTheme.c1[1]));
        b1 = Number(readVar("--ac-b", customTheme.c1[2]));
        r2 = Number(readVar("--ac2-r", customTheme.c2[0]));
        g2 = Number(readVar("--ac2-g", customTheme.c2[1]));
        b2 = Number(readVar("--ac2-b", customTheme.c2[2]));
      } else {
        [r1, g1, b1] = customTheme.c1;
        [r2, g2, b2] = customTheme.c2;
      }
      themeId = customTheme.id || "custom";
      themeName = customTheme.name || "Temă Aura";
    } else if (ytState.activeTab) {
      r1 = Number(readVar("--ac-r", 16));
      g1 = Number(readVar("--ac-g", 185));
      b1 = Number(readVar("--ac-b", 129));
      r2 = Number(readVar("--ac2-r", 52));
      g2 = Number(readVar("--ac2-g", 211));
      b2 = Number(readVar("--ac2-b", 153));
      themeId = "reactive";
      themeName = "Obsidian • Emerald (Implicit)";
    } else {
      // Default YouTube Lite palette when user is viewing another tab on reactive theme
      r1 = 16; g1 = 185; b1 = 129;
      r2 = 52; g2 = 211; b2 = 153;
      themeId = "reactive";
      themeName = "Obsidian • Emerald (Implicit)";
    }

    const palette = {
      bg_base: readVar("--bg-base", "#050608"),
      bg_surface: readVar("--bg-surface", "#0c0f15"),
      bg_elevated: readVar("--obsidian-750", "#171c28"),
      border: readVar("--border-hairline", "rgba(255, 255, 255, 0.06)"),
      accent: rgbTripletToHex(r1, g1, b1),
      accent_rgb: `${Math.round(r1)}, ${Math.round(g1)}, ${Math.round(b1)}`,
      accent_2: rgbTripletToHex(r2, g2, b2),
      accent_2_rgb: `${Math.round(r2)}, ${Math.round(g2)}, ${Math.round(b2)}`,
      text_primary: readVar("--txt-primary", "#f1f5f9"),
      text_secondary: readVar("--txt-secondary", "#94a3b8"),
      text_muted: readVar("--txt-muted", "#64748b"),
      theme_id: themeId,
    };

    const sw = $("ytThemePreviewSwatch");
    const nm = $("ytThemePreviewName");
    if (sw) sw.style.background = `linear-gradient(135deg, ${palette.accent}, ${palette.accent_2})`;
    if (nm) nm.textContent = themeName;

    return palette;
  }

  async function syncThemeToBackend(force = false) {
    const palette = extractAuraThemePalette();
    const key = `${palette.bg_base}|${palette.bg_surface}|${palette.accent}|${palette.accent_2}|${palette.theme_id}`;
    if (!force && key === lastThemeKey) return;
    lastThemeKey = key;
    try {
      await fetch("/api/youtube/theme", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(palette),
      });
    } catch (_) {}
  }

  function onAuraThemeChanged() {
    if (themeThrottleTimer) return;
    themeThrottleTimer = setTimeout(() => {
      themeThrottleTimer = null;
      syncThemeToBackend(false);
    }, 90);
  }

  function syncSettingsModalControls() {
    const chkBg = $("setYtBgPlay");
    const chkAmb = $("setYtDisableAmbient");
    const chkHov = $("setYtDisableHover");
    const selUnload = $("setYtAutoUnload");
    if (chkBg) chkBg.checked = Boolean(ytState.settings.yt_background_play);
    if (chkAmb) chkAmb.checked = Boolean(ytState.settings.yt_disable_ambient_mode);
    if (chkHov) chkHov.checked = Boolean(ytState.settings.yt_disable_hover_preview);
    if (selUnload) selUnload.value = String(ytState.settings.yt_auto_unload_minutes ?? 15);

    // Mirror skin & de-clutter switches in both #ytCustomizeModal and #settingsModal
    const pairs = [
      ["ytCustAuraTheme", "setYtAuraTheme", Boolean(ytState.settings.yt_aura_theme)],
      ["ytCustAccentPlayer", "setYtAccentPlayer", Boolean(ytState.settings.yt_accent_player)],
      ["ytCustCleanUi", "setYtCleanUi", Boolean(ytState.settings.yt_clean_ui)],
      ["ytCustHideEndscreen", "setYtHideEndscreen", Boolean(ytState.settings.yt_hide_endscreen)],
      ["ytCustHideShorts", "setYtHideShorts", Boolean(ytState.settings.yt_hide_shorts)],
      ["ytCustCinemaCompact", "setYtCinemaCompact", Boolean(ytState.settings.yt_cinema_compact)],
      ["ytCustOverlayAutoLock", "setYtOverlayAutoLock", Boolean(ytState.settings.yt_overlay_auto_lock)],
    ];
    for (let i = 0; i < pairs.length; i++) {
      const [idA, idB, val] = pairs[i];
      if ($(idA)) $(idA).checked = val;
      if ($(idB)) $(idB).checked = val;
    }
    const afMode = getAudioFocusMode();
    if ($("setYtAudioFocus")) $("setYtAudioFocus").value = afMode;
    if ($("ytCustAudioFocus")) $("ytCustAudioFocus").value = afMode;
    const bbMode = getBottomBarMode();
    if ($("setYtBottomBarMode")) $("setYtBottomBarMode").value = bbMode;
    if ($("ytCustBottomBarMode")) $("ytCustBottomBarMode").value = bbMode;
    const accentRowA = $("ytCustAccentPlayer");
    if (accentRowA) accentRowA.disabled = !ytState.settings.yt_aura_theme;
    const accentRowB = $("setYtAccentPlayer");
    if (accentRowB) accentRowB.disabled = !ytState.settings.yt_aura_theme;
    const endRowA = $("ytCustHideEndscreen");
    if (endRowA) endRowA.disabled = !ytState.settings.yt_clean_ui;
    const endRowB = $("setYtHideEndscreen");
    if (endRowB) endRowB.disabled = !ytState.settings.yt_clean_ui;
  }

  // Centralized Airspace Z-Order Checker (runs on every modal/popover open/close)
  function checkOverlayAirspace() {
    if (!ytState.activeTab || !ytState.desktopAvailable || ytState.userUnloaded || ytState.popoutActive) return;
    const blocked = isAnyOverlayBlocking();
    if (blocked && !ytState.tempHiddenByOverlay) {
      ytState.tempHiddenByOverlay = true;
      updateUI();
      requestHide(true);
    } else if (!blocked && ytState.tempHiddenByOverlay) {
      ytState.tempHiddenByOverlay = false;
      updateUI();
      requestShow();
    }
  }

  function setupAirspaceObserver() {
    if (overlayObserver) return;
    let checkScheduled = false;
    const scheduleCheck = () => {
      if (checkScheduled) return;
      checkScheduled = true;
      requestAnimationFrame(() => {
        checkScheduled = false;
        checkOverlayAirspace();
      });
    };

    overlayObserver = new MutationObserver(scheduleCheck);

    // Observe all static modals/overlays/popovers for hidden/class/style changes
    for (let i = 0; i < STATIC_OVERLAY_IDS.length; i++) {
      const el = $(STATIC_OVERLAY_IDS[i]);
      if (el) {
        overlayObserver.observe(el, {
          attributes: true,
          attributeFilter: ["hidden", "class", "style"],
        });
      }
    }

    // Observe body direct children for dynamically created popovers/context menus
    if (document.body) {
      overlayObserver.observe(document.body, { childList: true });
    }
  }

  function setupResizeTracking() {
    const host = $("youtubeViewportHost");
    if (host && typeof ResizeObserver !== "undefined" && !resizeObserver) {
      resizeObserver = new ResizeObserver(() => {
        scheduleBoundsSync(false);
      });
      resizeObserver.observe(host);
    }

    window.addEventListener("resize", () => scheduleBoundsSync(false), { passive: true });

    const sidebar = $("sidebar");
    if (sidebar) {
      sidebar.addEventListener("transitionend", () => scheduleBoundsSync(true));
    }
  }

  function onSidebarToggled() {
    sidebarTransitionTimers.forEach((t) => clearTimeout(t));
    sidebarTransitionTimers = [];
    if (!ytState.activeTab || !ytState.desktopAvailable || ytState.userUnloaded) return;
    // Sync smoothly across the 220ms sidebar collapse CSS animation
    [16, 65, 130, 210, 280].forEach((ms) => {
      sidebarTransitionTimers.push(setTimeout(() => scheduleBoundsSync(true), ms));
    });
  }

  function onEnterTab() {
    ytState.activeTab = true;
    lastBoundsKey = "";
    updateUI();
    syncThemeToBackend(true);

    if (!ytState.userUnloaded) {
      if (!ytState.loaded) {
        beginNavigationLoading(ytState.url || "https://www.youtube.com/");
      }
      // Wait 1 frame so #youtubeView is unhidden and #youtubeViewportHost has real layout geometry
      requestAnimationFrame(() => {
        if (!ytState.activeTab) return;
        requestShow();
      });
    } else {
      fetchStatus();
    }

    // Gentle status refresh only while tab is visible (for RAM badge updates)
    if (!statusPollTimer) {
      statusPollTimer = setInterval(() => {
        if (ytState.activeTab && ytState.loaded && !document.hidden) {
          fetchStatus();
        }
      }, 6000);
    }
  }

  function onLeaveTab() {
    const wasActive = ytState.activeTab;
    ytState.activeTab = false;
    ytState.tempHiddenByOverlay = false;
    sidebarTransitionTimers.forEach((t) => clearTimeout(t));
    sidebarTransitionTimers = [];
    if (statusPollTimer) {
      clearInterval(statusPollTimer);
      statusPollTimer = null;
    }
    syncEcoGpuBodyClass();
    if (wasActive && ytState.loaded && !ytState.popoutActive) {
      requestHide(false);
    } else if (wasActive && ytState.popoutActive) {
      // Tell backend the docked tab is no longer active (so Dock later knows whether to show/hide),
      // while backend keeps Pop-Out Overlay 100% alive and visible!
      requestHide(false);
    }
    updateUI();
  }

  function sendActiveVideoToConvertor() {
    const url = String(ytState.url || "").trim();
    if (!isConvertibleYouTubeUrl(url)) {
      if (typeof window.showToast === "function") {
        window.showToast("Deschide mai întâi un clip YouTube (/watch?v= sau /shorts/).");
      }
      return;
    }
    if (typeof window.sendUrlToConvertor === "function") {
      window.sendUrlToConvertor(url);
    }
  }

  function showLoginBanner(kind, text) {
    const b = $("ytLoginStatusBanner");
    if (!b) return;
    if (!text) {
      b.hidden = true;
      return;
    }
    b.dataset.kind = kind || "info";
    b.textContent = text;
    b.hidden = false;
  }

  function closeBrowserLoginModal() {
    const modal = $("ytBrowserLoginModal");
    if (modal) modal.hidden = true;
    checkOverlayAirspace();
  }

  async function openBrowserLoginModal() {
    const modal = $("ytBrowserLoginModal");
    if (!modal) return;
    showLoginBanner("", "");
    if ($("ytPasteMethodCard")) $("ytPasteMethodCard").classList.remove("highlight");
    modal.hidden = false;
    checkOverlayAirspace();

    const chips = $("ytBrowserChips");
    if (chips) chips.innerHTML = `<span class="mono-muted">Se detectează browserele instalate...</span>`;
    try {
      const r = await fetch("/api/youtube/browsers");
      if (!r.ok) return;
      const d = await r.json();
      const existBox = $("ytExistingCookiesRow");
      if (existBox) {
        existBox.hidden = !d.has_aura_yt_cookies;
        if ($("ytExistingCookiesMeta") && d.aura_yt_cookies_count) {
          $("ytExistingCookiesMeta").textContent = `${d.aura_yt_cookies_count} cookie-uri YouTube/Google pregătite`;
        }
      }
      if (chips) {
        chips.innerHTML = "";
        const list = Array.isArray(d.browsers) ? d.browsers : [];
        // Show installed browsers first
        list.sort((a, b) => Number(Boolean(b.installed)) - Number(Boolean(a.installed)));
        for (const br of list) {
          const btn = document.createElement("button");
          btn.type = "button";
          btn.className = `yt-br-chip${br.installed ? "" : " not-installed"}`;
          btn.innerHTML = `<span>${br.label}</span>${
            br.installed
              ? `<span class="yt-br-tag${br.direct_friendly ? "" : " abe"}">${br.direct_friendly ? "Direct" : "Win11 ABE"}</span>`
              : `<span class="yt-br-tag">Nedetectat</span>`
          }`;
          btn.onclick = () => importFromPersonalBrowser(br.id, br.label, btn);
          chips.appendChild(btn);
        }
      }
    } catch (_) {}
  }

  async function importFromPersonalBrowser(browserId, label, btnEl) {
    if (btnEl) btnEl.disabled = true;
    showLoginBanner("info", `Se sincronizează sesiunea YouTube din ${label}...`);
    try {
      const r = await fetch("/api/youtube/import-browser-cookies", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ browser: browserId }),
      });
      const d = await r.json();
      if (d && d.ok) {
        ytState.userUnloaded = false;
        if (d.status) applyStatusPayload(d.status);
        showLoginBanner("success", `Sesiunea din ${label} a fost importată (${d.imported} cookie-uri)! YouTube se reîncarcă logat.`);
        if (typeof window.showToast === "function") {
          window.showToast(`Conectat la YouTube din ${label}!`);
        }
        setTimeout(() => closeBrowserLoginModal(), 950);
      } else {
        const isAbe = d && (d.reason === "app_bound_encryption" || d.reason === "db_locked");
        showLoginBanner("warn", (d && d.detail) || `Nu s-a putut citi sesiunea direct din ${label}.`);
        if (isAbe && $("ytPasteMethodCard")) {
          $("ytPasteMethodCard").classList.add("highlight");
          $("ytPasteMethodCard").scrollIntoView({ behavior: "smooth", block: "nearest" });
        }
      }
    } catch (_) {
      showLoginBanner("error", `Eroare la sincronizarea din ${label}.`);
    } finally {
      if (btnEl) btnEl.disabled = false;
    }
  }

  async function submitCookiesText(rawText) {
    const clean = String(rawText || "").trim();
    if (!clean) {
      showLoginBanner("warn", "Clipboard-ul sau câmpul de text este gol. Copiază mai întâi cookie-urile de pe youtube.com.");
      return;
    }
    showLoginBanner("info", "Se importă sesiunea YouTube...");
    try {
      const r = await fetch("/api/youtube/import-cookies-text", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ content: clean }),
      });
      const d = await r.json();
      if (r.ok && d && d.ok) {
        ytState.userUnloaded = false;
        if ($("ytCookiesPasteInput")) $("ytCookiesPasteInput").value = "";
        if (d.status) applyStatusPayload(d.status);
        showLoginBanner("success", `Sesiunea a fost conectată (${d.imported} cookie-uri YouTube/Google)! Se încarcă contul tău.`);
        if (typeof window.showToast === "function") {
          window.showToast("Sesiunea YouTube din browserul personal a fost conectată!");
        }
        setTimeout(() => closeBrowserLoginModal(), 900);
      } else {
        showLoginBanner("warn", (d && d.detail) || "Textul nu conține cookie-uri valide YouTube.");
      }
    } catch (_) {
      showLoginBanner("error", "Eroare la importarea sesiunii.");
    }
  }

  function closeCustomizeModal() {
    const modal = $("ytCustomizeModal");
    if (modal) modal.hidden = true;
    checkOverlayAirspace();
  }

  function openCustomizeModal() {
    const modal = $("ytCustomizeModal");
    if (!modal) return;
    extractAuraThemePalette();
    syncSettingsModalControls();
    modal.hidden = false;
    checkOverlayAirspace();
  }

  function searchOrNavigate(targetUrl) {
    const clean = String(targetUrl || "").trim();
    if (!clean) return;
    ytState.userUnloaded = false;
    beginNavigationLoading(clean);
    if (!ytState.loaded) {
      if (ytState.activeTab) requestShow(clean);
      else ytState.url = clean;
    } else {
      sendAction("navigate", clean);
    }
  }

  function wireControls() {
    if ($("btnYtBack")) $("btnYtBack").onclick = () => { beginNavigationLoading("", { isBackFwd: true }); sendAction("back"); };
    if ($("btnYtForward")) $("btnYtForward").onclick = () => { beginNavigationLoading("", { isBackFwd: true }); sendAction("forward"); };
    if ($("btnYtReload")) $("btnYtReload").onclick = () => { beginNavigationLoading(ytState.url, { isReload: true }); sendAction("reload"); };
    if ($("btnYtGuideToggle")) $("btnYtGuideToggle").onclick = () => sendControl("toggle_guide");
    if ($("btnYtHome")) $("btnYtHome").onclick = () => searchOrNavigate("https://www.youtube.com/");
    if ($("btnYtSubs")) $("btnYtSubs").onclick = () => searchOrNavigate("https://www.youtube.com/feed/subscriptions");
    if ($("btnYtHistory")) $("btnYtHistory").onclick = () => searchOrNavigate("https://www.youtube.com/feed/history");
    if ($("btnYtUnload")) $("btnYtUnload").onclick = () => sendAction("unload");
    if ($("btnYtClearCache")) $("btnYtClearCache").onclick = clearYouTubeCache;
    if ($("btnYtCustClearCache")) $("btnYtCustClearCache").onclick = clearYouTubeCache;
    if ($("btnYtAccountLoginNav")) {
      $("btnYtAccountLoginNav").onclick = () => {
        closeCustomizeModal();
        const url = ytState.signedIn
          ? "https://www.youtube.com/account"
          : "https://accounts.google.com/ServiceLogin?service=youtube&continue=https%3A%2F%2Fwww.youtube.com%2F";
        searchOrNavigate(url);
      };
    }
    if ($("btnYtCustSignOut")) {
      $("btnYtCustSignOut").onclick = async () => {
        try {
          const r = await fetch("/api/youtube/sign-out", { method: "POST" });
          const d = await r.json();
          if (d && d.status) applyStatusPayload(d.status);
          if (typeof window.showToast === "function") {
            window.showToast("Te-ai deconectat din contul YouTube.");
          }
        } catch (_) {}
      };
    }
    if ($("setYtAudioFocus")) {
      $("setYtAudioFocus").onchange = (e) => saveSettings({ yt_audio_focus_mode: String(e.target.value || "auto_pause") }, true);
    }
    if ($("ytCustAudioFocus")) {
      $("ytCustAudioFocus").onchange = (e) => saveSettings({ yt_audio_focus_mode: String(e.target.value || "auto_pause") }, false);
    }
    const onBottomBarModeChange = (val, showToastFeedback) => {
      const mode = String(val || "youtube_controls").toLowerCase() === "hidden" ? "hidden" : "youtube_controls";
      ytState.barManuallyCollapsed = false;
      saveSettings({ yt_bottom_bar_mode: mode }, showToastFeedback);
      if (typeof window.syncMiniPlayerVisibility === "function") {
        window.syncMiniPlayerVisibility();
      }
      setTimeout(() => scheduleBoundsSync(true), 40);
    };
    if ($("setYtBottomBarMode")) {
      $("setYtBottomBarMode").onchange = (e) => onBottomBarModeChange(e.target.value, true);
    }
    if ($("ytCustBottomBarMode")) {
      $("ytCustBottomBarMode").onchange = (e) => onBottomBarModeChange(e.target.value, false);
    }

    // ---- Adaptive YouTube Control Bar (#ytPlayerBar) Interactive Controls ----
    if ($("btnYtBarPrev")) $("btnYtBarPrev").onclick = () => sendControl("prev");
    if ($("btnYtBarBack10")) $("btnYtBarBack10").onclick = () => sendControl("seek_back", { value: -10 });
    if ($("btnYtBarPlayPause")) $("btnYtBarPlayPause").onclick = () => sendControl("play_pause");
    if ($("btnYtBarFwd10")) $("btnYtBarFwd10").onclick = () => sendControl("seek_fwd", { value: 10 });
    if ($("btnYtBarNext")) $("btnYtBarNext").onclick = () => sendControl("next");

    const seekEl = $("ytBarSeek");
    if (seekEl) {
      const commitSeek = () => {
        const dur = Number(ytState.duration) || 0;
        const pct = Math.max(0, Math.min(100, Number(seekEl.value) || 0));
        ytBarSeekDragging = false;
        if (dur > 0 && !ytState.isLive) {
          const targetSec = Math.round(((pct / 100) * dur) * 10) / 10;
          ytState.currentTime = targetSec;
          sendControl("seek_to", { seconds: targetSec });
        }
      };
      seekEl.addEventListener("pointerdown", () => { ytBarSeekDragging = true; });
      seekEl.addEventListener("input", () => {
        ytBarSeekDragging = true;
        const pct = Math.max(0, Math.min(100, Number(seekEl.value) || 0));
        if (typeof window.syncRangeFill === "function") window.syncRangeFill(seekEl);
        else seekEl.style.setProperty("--fill-pos", `${pct}%`);
        const dur = Number(ytState.duration) || 0;
        if (dur > 0 && $("ytBarCurTime")) {
          $("ytBarCurTime").textContent = formatMmSs((pct / 100) * dur);
        }
      });
      seekEl.addEventListener("change", commitSeek);
      seekEl.addEventListener("pointerup", () => {
        if (ytBarSeekDragging) commitSeek();
      });
    }

    if ($("btnYtBarLike")) {
      $("btnYtBarLike").onclick = async () => {
        const res = await sendControl("toggle_like");
        if (res && res.ok === false && res.error && typeof window.showToast === "function") {
          window.showToast(res.error);
        }
      };
    }

    if ($("btnYtBarMute")) {
      $("btnYtBarMute").onclick = () => sendControl("mute_toggle");
    }

    const pushYtBarVolume = (volVal, immediate = false) => {
      const clamped = Math.max(0, Math.min(100, Math.round(Number(volVal) || 0)));
      ytState.volume = clamped;
      ytState.muted = clamped === 0;
      if ($("ytBarVolPct")) $("ytBarVolPct").textContent = `${clamped}%`;
      if ($("ytBarVolRange")) {
        $("ytBarVolRange").value = String(clamped);
        if (typeof window.syncRangeFill === "function") window.syncRangeFill($("ytBarVolRange"));
        else $("ytBarVolRange").style.setProperty("--fill-pos", `${clamped}%`);
      }
      ytBarPendingVol = clamped;
      if (immediate) {
        if (ytBarVolTimer) { clearTimeout(ytBarVolTimer); ytBarVolTimer = null; }
        ytBarPendingVol = null;
        sendControl("set_volume", { volume: clamped });
        return;
      }
      if (ytBarVolTimer) return;
      ytBarVolTimer = setTimeout(() => {
        ytBarVolTimer = null;
        if (ytBarPendingVol !== null) {
          const vSend = ytBarPendingVol;
          ytBarPendingVol = null;
          sendControl("set_volume", { volume: vSend });
        }
      }, 65);
    };

    const volRange = $("ytBarVolRange");
    if (volRange) {
      volRange.addEventListener("pointerdown", () => { ytBarVolDragging = true; });
      volRange.addEventListener("input", (e) => {
        ytBarVolDragging = true;
        pushYtBarVolume(e.target.value, false);
      });
      const finishVol = (e) => {
        ytBarVolDragging = false;
        pushYtBarVolume(e.target.value, true);
      };
      volRange.addEventListener("change", finishVol);
      volRange.addEventListener("pointerup", () => { ytBarVolDragging = false; });
    }
    const volCtrl = $("ytBarVolControl");
    if (volCtrl) {
      volCtrl.addEventListener("wheel", (e) => {
        e.preventDefault();
        const cur = ytState.muted ? 0 : Number(ytState.volume || 0);
        const step = e.shiftKey ? 2 : 5;
        const next = Math.max(0, Math.min(100, cur + (e.deltaY < 0 ? step : -step)));
        pushYtBarVolume(next, true);
      }, { passive: false });
    }

    if ($("btnYtBarPopout")) $("btnYtBarPopout").onclick = togglePopout;
    if ($("btnYtBarCollapse")) {
      $("btnYtBarCollapse").onclick = () => {
        ytState.barManuallyCollapsed = true;
        updateUI();
        setTimeout(() => scheduleBoundsSync(true), 30);
      };
    }
    if ($("btnYtBarRestore")) {
      $("btnYtBarRestore").onclick = () => {
        ytState.barManuallyCollapsed = false;
        updateUI();
        setTimeout(() => scheduleBoundsSync(true), 30);
      };
    }
    // Capture local Music Player play events for bidirectional Audio Focus (Local -> pauses YouTube)
    document.addEventListener(
      "play",
      (e) => {
        const t = e && e.target;
        if (t && (t.id === "audioElement" || t.id === "mpVideoElement")) {
          onMusicPlayStarted("local");
        }
      },
      true
    );
    if ($("btnYtBrowserLogin")) {
      $("btnYtBrowserLogin").onclick = () => {
        closeCustomizeModal();
        openBrowserLoginModal();
      };
    }
    if ($("btnCloseYtBrowserLogin")) $("btnCloseYtBrowserLogin").onclick = closeBrowserLoginModal;
    if ($("btnYtCustomize")) $("btnYtCustomize").onclick = openCustomizeModal;
    if ($("btnCloseYtCustomize")) $("btnCloseYtCustomize").onclick = closeCustomizeModal;
    if ($("ytCustomizeModal")) {
      $("ytCustomizeModal").onclick = (e) => {
        if (e.target === $("ytCustomizeModal")) closeCustomizeModal();
      };
    }
    if ($("btnYtOpenAuraThemes")) {
      $("btnYtOpenAuraThemes").onclick = () => {
        closeCustomizeModal();
        if (window.AuraAchievements && typeof window.AuraAchievements.open === "function") {
          window.AuraAchievements.open("rewards");
        }
      };
    }
    if ($("ytBrowserLoginModal")) {
      $("ytBrowserLoginModal").onclick = (e) => {
        if (e.target === $("ytBrowserLoginModal")) closeBrowserLoginModal();
      };
    }
    window.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && $("ytBrowserLoginModal") && !$("ytBrowserLoginModal").hidden) {
        closeBrowserLoginModal();
      }
      if (e.key === "Escape" && $("ytCustomizeModal") && !$("ytCustomizeModal").hidden) {
        closeCustomizeModal();
      }
    });

    if ($("btnYtOpenPersonalBrowser")) {
      $("btnYtOpenPersonalBrowser").onclick = () => {
        fetch("/api/youtube/open-browser-login", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ target: "youtube" }),
        }).catch(() => {});
      };
    }
    if ($("btnYtOpenCookieExt")) {
      $("btnYtOpenCookieExt").onclick = () => {
        fetch("/api/youtube/open-browser-login", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ target: "extension_chrome" }),
        }).catch(() => {});
      };
    }
    if ($("btnYtSyncExistingCookies")) {
      $("btnYtSyncExistingCookies").onclick = async () => {
        showLoginBanner("info", "Se importă sesiunea YouTube din cookies.txt...");
        try {
          const r = await fetch("/api/youtube/import-existing-cookies-file", { method: "POST" });
          const d = await r.json();
          if (d && d.ok) {
            ytState.userUnloaded = false;
            if (d.status) applyStatusPayload(d.status);
            showLoginBanner("success", `Sincronizat (${d.imported} cookie-uri)! YouTube se reîncarcă conectat.`);
            setTimeout(() => closeBrowserLoginModal(), 900);
          } else {
            showLoginBanner("warn", (d && d.detail) || "Nu s-au găsit cookie-uri YouTube valide.");
          }
        } catch (_) {
          showLoginBanner("error", "Eroare la importarea din cookies.txt.");
        }
      };
    }
    if ($("btnYtPasteClipboardCookies")) {
      $("btnYtPasteClipboardCookies").onclick = async () => {
        let txt = "";
        try {
          txt = await navigator.clipboard.readText();
        } catch (_) {
          txt = $("ytCookiesPasteInput") ? $("ytCookiesPasteInput").value : "";
        }
        if (!txt && $("ytCookiesPasteInput") && $("ytCookiesPasteInput").value.trim()) {
          txt = $("ytCookiesPasteInput").value;
        }
        submitCookiesText(txt);
      };
    }
    if ($("btnYtImportPastedCookies")) {
      $("btnYtImportPastedCookies").onclick = () => {
        const txt = $("ytCookiesPasteInput") ? $("ytCookiesPasteInput").value : "";
        submitCookiesText(txt);
      };
    }
    if ($("btnYtPickCookiesFile")) {
      $("btnYtPickCookiesFile").onclick = async () => {
        showLoginBanner("info", "Alege fișierul cookies (.txt sau .json) exportat din browser...");
        try {
          const r = await fetch("/api/youtube/pick-cookies-file", { method: "POST" });
          const d = await r.json();
          if (d && d.cancelled) {
            showLoginBanner("", "");
            return;
          }
          if (d && d.ok) {
            ytState.userUnloaded = false;
            if (d.status) applyStatusPayload(d.status);
            showLoginBanner("success", `Fișier importat (${d.imported} cookie-uri YouTube/Google)!`);
            setTimeout(() => closeBrowserLoginModal(), 900);
          } else {
            showLoginBanner("warn", (d && d.detail) || "Fișierul selectat nu conține cookie-uri YouTube valide.");
          }
        } catch (_) {
          showLoginBanner("error", "Eroare la citirea fișierului.");
        }
      };
    }
    if ($("btnYtSignOut")) {
      $("btnYtSignOut").onclick = async () => {
        try {
          const r = await fetch("/api/youtube/sign-out", { method: "POST" });
          const d = await r.json();
          if (d && d.status) applyStatusPayload(d.status);
          showLoginBanner("info", "Te-ai deconectat din sesiunea YouTube.");
        } catch (_) {}
      };
    }
    const ta = $("ytCookiesPasteInput");
    if (ta) {
      ta.addEventListener("dragover", (e) => { e.preventDefault(); ta.classList.add("dragover"); });
      ta.addEventListener("dragleave", () => ta.classList.remove("dragover"));
      ta.addEventListener("drop", (e) => {
        e.preventDefault();
        ta.classList.remove("dragover");
        const file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
        if (!file) return;
        const reader = new FileReader();
        reader.onload = () => submitCookiesText(String(reader.result || ""));
        reader.readAsText(file);
      });
    }
    if ($("btnYtBgPlay")) {
      $("btnYtBgPlay").onclick = () => {
        saveSettings({ yt_background_play: !ytState.settings.yt_background_play }, true);
      };
    }
    if ($("btnYtPopout")) {
      $("btnYtPopout").onclick = togglePopout;
    }
    if ($("btnYtDockBack")) {
      $("btnYtDockBack").onclick = () => setPopout(false);
    }
    if ($("ytOverlayGhostToggle")) {
      $("ytOverlayGhostToggle").onchange = (e) => updateOverlayConfig({ locked: Boolean(e.target.checked) });
    }
    if ($("ytOverlayOpacityRange")) {
      $("ytOverlayOpacityRange").oninput = (e) => scheduleOpacityPush(e.target.value);
      $("ytOverlayOpacityRange").onchange = (e) => updateOverlayConfig({ opacity: Number(e.target.value || 95) });
    }
    const presetWrap = $("ytOverlayPresetBtns");
    if (presetWrap) {
      presetWrap.querySelectorAll("[data-ytpreset]").forEach((btn) => {
        btn.onclick = () => {
          const preset = btn.getAttribute("data-ytpreset");
          if (preset) updateOverlayConfig({ preset });
        };
      });
    }
    const cornerWrap = $("ytOverlayCornerBtns");
    if (cornerWrap) {
      cornerWrap.querySelectorAll("[data-ytcorner]").forEach((btn) => {
        btn.onclick = () => {
          const corner = btn.getAttribute("data-ytcorner");
          if (corner) updateOverlayConfig({ corner });
        };
      });
    }
    if ($("btnYtSendToConvertor")) {
      $("btnYtSendToConvertor").onclick = sendActiveVideoToConvertor;
    }
    if ($("btnYtReopen")) {
      $("btnYtReopen").onclick = () => {
        ytState.userUnloaded = false;
        requestShow();
      };
    }

    // Settings Modal YouTube Lite controls
    if ($("setYtBgPlay")) {
      $("setYtBgPlay").onchange = (e) => saveSettings({ yt_background_play: Boolean(e.target.checked) }, true);
    }
    if ($("setYtDisableAmbient")) {
      $("setYtDisableAmbient").onchange = (e) =>
        saveSettings({ yt_disable_ambient_mode: Boolean(e.target.checked) }, true);
    }
    if ($("setYtDisableHover")) {
      $("setYtDisableHover").onchange = (e) =>
        saveSettings({ yt_disable_hover_preview: Boolean(e.target.checked) }, true);
    }
    if ($("setYtAutoUnload")) {
      $("setYtAutoUnload").onchange = (e) =>
        saveSettings({ yt_auto_unload_minutes: Number(e.target.value || 0) }, true);
    }

    // Skin & De-Clutter toggles (wired identically in #ytCustomizeModal & #settingsModal)
    const bindToggle = (id, key) => {
      const el = $(id);
      if (el) {
        el.onchange = (e) => saveSettings({ [key]: Boolean(e.target.checked) }, false);
      }
    };
    bindToggle("ytCustAuraTheme", "yt_aura_theme");
    bindToggle("setYtAuraTheme", "yt_aura_theme");
    bindToggle("ytCustAccentPlayer", "yt_accent_player");
    bindToggle("setYtAccentPlayer", "yt_accent_player");
    bindToggle("ytCustCleanUi", "yt_clean_ui");
    bindToggle("setYtCleanUi", "yt_clean_ui");
    bindToggle("ytCustHideEndscreen", "yt_hide_endscreen");
    bindToggle("setYtHideEndscreen", "yt_hide_endscreen");
    bindToggle("ytCustHideShorts", "yt_hide_shorts");
    bindToggle("setYtHideShorts", "yt_hide_shorts");
    bindToggle("ytCustCinemaCompact", "yt_cinema_compact");
    bindToggle("setYtCinemaCompact", "yt_cinema_compact");
    bindToggle("ytCustOverlayAutoLock", "yt_overlay_auto_lock");
    bindToggle("setYtOverlayAutoLock", "yt_overlay_auto_lock");
  }

  async function init() {
    if (ytState.initDone) return;
    ytState.initDone = true;

    wireControls();
    setupAirspaceObserver();
    setupResizeTracking();

    // Read lightweight status & settings (does NOT instantiate WebView2 -> stays 0 MB RAM at startup!)
    await fetchStatus();
    syncThemeToBackend(true);
    // Re-check once after desktop_app.py's WinForms UI-thread attach completes
    setTimeout(() => {
      if (!ytState.desktopAvailable && !(typeof window.AURA_IS_WEB_ONLY === "function" && window.AURA_IS_WEB_ONLY())) {
        fetchStatus();
      }
    }, 750);
  }

  document.addEventListener("DOMContentLoaded", init);

  window.AuraYouTubeLite = {
    onEnterTab,
    onLeaveTab,
    onSidebarToggled,
    onAuraThemeChanged,
    syncTheme: (force = false) => syncThemeToBackend(force),
    onWsStatus: (st) => applyStatusPayload(st),
    onWsOverlayState: (st) => applyStatusPayload(st),
    togglePopout,
    setPopout,
    updateOverlayConfig,
    clearCache: clearYouTubeCache,
    syncBounds: (force = false) => scheduleBoundsSync(force),
    checkAirspace: checkOverlayAirspace,
    shouldShowBottomBar,
    sendControl,
    searchOrNavigate,
    beginNavigationLoading,
    finishNavigationLoading,
    isEcoActive: () => document.body.classList.contains("yt-eco-active"),
    getState: () => ({ ...ytState, settings: { ...ytState.settings } }),
    unload: () => sendAction("unload"),
    openUrl: (url) => searchOrNavigate(url),
  };
})();
