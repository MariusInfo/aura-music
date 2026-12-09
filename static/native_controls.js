/* =========================================================================
   AURA MUSIC — NATIVE WINDOWS SMTC, GLOBAL HOTKEYS & GAMING HUD BRIDGE
   - Syncs unified playback state (Local Player + Spotify Live / Soloist 24-bit)
     to /api/native/media-state
   - Dispatches incoming WS `native_media_command` (SMTC / Global Hotkeys)
     to the active player and posts instant Gaming HUD feedback
   - Drives the "Integrare Windows, Global Hotkeys & Gaming HUD" Settings UI
     with live key-combo recorder and conflict detection
   ========================================================================= */
(function () {
  const $ = (id) => document.getElementById(id);

  const HOTKEY_META = [
    { key: "play_pause", label: "Redare / Pauză" },
    { key: "next_track", label: "Piesă următoare" },
    { key: "prev_track", label: "Piesă anterioară" },
    { key: "vol_up", label: "Volum +5%" },
    { key: "vol_down", label: "Volum -5%" },
    { key: "mute_toggle", label: "Mute / Unmute" },
    { key: "like_track", label: "Like / Favorit" },
    { key: "peek_hud", label: "Arată Gaming HUD" },
    { key: "yt_popout_toggle", label: "YouTube Pop-Out Overlay" },
    { key: "yt_overlay_lock_toggle", label: "YouTube Overlay Blochează/Deblochează" },
    { key: "yt_seek_back", label: "YouTube Derulează -10s" },
    { key: "yt_seek_fwd", label: "YouTube Derulează +10s" },
  ];

  const LOCAL_FAVS_LS = "aura_local_fav_tracks_v1";

  const st = {
    settings: null,
    status: null,
    recordingAction: null,
    lastPushSig: "",
    lastPushTs: 0,
    syncTimer: null,
    initialized: false,
  };

  function isWebOnly() {
    return typeof window.AURA_IS_WEB_ONLY === "function" && window.AURA_IS_WEB_ONLY();
  }

  function loadLocalFavs() {
    try {
      const raw = localStorage.getItem(LOCAL_FAVS_LS);
      const arr = raw ? JSON.parse(raw) : [];
      return new Set(Array.isArray(arr) ? arr : []);
    } catch (_) {
      return new Set();
    }
  }

  function saveLocalFavs(set) {
    try {
      localStorage.setItem(LOCAL_FAVS_LS, JSON.stringify(Array.from(set).slice(-500)));
    } catch (_) {}
  }

  function isSpotifyActive() {
    if (typeof window.isSpotifyLiveActiveOrPlaying === "function" && window.isSpotifyLiveActiveOrPlaying()) {
      const audio = $("audioElement");
      const video = $("mpVideoElement");
      const localPlaying = Boolean((audio && audio.src && !audio.paused) || (video && video.src && !video.paused));
      if (!localPlaying) return true;
    }
    const bar = $("spPlayerBar");
    return Boolean(bar && !bar.hidden);
  }

  function readVolumeState(spMode) {
    if (spMode) {
      const ctrl = $("spVolControl");
      const rng = $("spVolRange");
      const muted = Boolean(ctrl && ctrl.getAttribute("data-vol-level") === "mute");
      const uiVal = rng ? Number(rng.value || 0) : 0.85;
      const pct = muted ? 0 : Math.round(Math.max(0, Math.min(1, uiVal)) * 100);
      return { volume: pct, maxVol: 100, muted: muted || pct === 0 };
    }
    const ctrl = $("dockVolControl") || $("mpVolControl");
    const rng = $("playerVolume") || $("mpVolumeSlider");
    const muted = Boolean(ctrl && ctrl.getAttribute("data-vol-level") === "mute");
    const uiVal = rng ? Number(rng.value || 0) : 0.8;
    const maxVol = rng && rng.max ? Math.round(Number(rng.max) * 100) : 200;
    const pct = muted ? 0 : Math.round(Math.max(0, Math.min(maxVol / 100, uiVal)) * 100);
    return { volume: pct, maxVol, muted: muted || pct === 0 };
  }

  function readUnifiedNativeState() {
    const spMode = isSpotifyActive();
    const snap = window.AuraMiniPlayer && typeof window.AuraMiniPlayer.readSnapshot === "function"
      ? window.AuraMiniPlayer.readSnapshot()
      : null;

    const volInfo = readVolumeState(spMode);

    if (spMode) {
      const devTxt = ($("spDeviceStatus") ? $("spDeviceStatus").textContent : "") || "";
      const isSoloist = /24-bit|lossless|soloist/i.test(devTxt);
      const source = isSoloist ? "soloist" : "spotify";
      const qualityBadge = isSoloist ? "24-BIT" : "SPOTIFY";
      return {
        title: (snap && snap.title) || ($("spNowTitle") ? $("spNowTitle").textContent : "") || "",
        artist: (snap && snap.artist) || ($("spNowArtist") ? $("spNowArtist").textContent : "") || "",
        album: (snap && snap.album) || "",
        artwork: (snap && snap.cover) || ($("spNowCover") ? $("spNowCover").getAttribute("src") : "") || "",
        is_playing: Boolean(snap && snap.playing),
        position_ms: Math.max(0, Math.round((snap && snap.position_ms) || 0)),
        duration_ms: Math.max(0, Math.round((snap && snap.duration_ms) || 0)),
        volume: volInfo.volume,
        muted: volInfo.muted,
        liked: Boolean(snap && snap.liked),
        source,
        quality_badge: qualityBadge,
      };
    }

    const title = (snap && snap.title) || ($("playerTitle") ? $("playerTitle").textContent : "") || "";
    const artist = (snap && snap.artist) || ($("playerArtist") ? $("playerArtist").textContent : "") || "";
    const fmtRaw = ($("mpNowFormatText") ? $("mpNowFormatText").textContent : "") || "";
    let qBadge = "LOCAL";
    if (/24-bit|hi-res/i.test(fmtRaw)) qBadge = "24-BIT";
    else if (/flac/i.test(fmtRaw)) qBadge = "FLAC";
    else if (/wav/i.test(fmtRaw)) qBadge = "WAV";
    else if (/mp3/i.test(fmtRaw)) qBadge = "MP3";
    else if (/opus/i.test(fmtRaw)) qBadge = "OPUS";

    const favKey = `${title}|${artist}`;
    const localLiked = Boolean(title) && loadLocalFavs().has(favKey);

    return {
      title,
      artist,
      album: (snap && snap.album) || "",
      artwork: (snap && snap.cover) || ($("playerCover") ? $("playerCover").getAttribute("src") : "") || "",
      is_playing: Boolean(snap && snap.playing),
      position_ms: Math.max(0, Math.round((snap && snap.position_ms) || 0)),
      duration_ms: Math.max(0, Math.round((snap && snap.duration_ms) || 0)),
      volume: volInfo.volume,
      muted: volInfo.muted,
      liked: localLiked,
      source: "local",
      quality_badge: qBadge,
    };
  }

  function pushUnifiedState(hudEvent = null, force = false) {
    if (isWebOnly()) return;
    const payload = readUnifiedNativeState();
    const now = Date.now();
    const sig = `${payload.source}|${payload.title}|${payload.artist}|${payload.album}|${payload.artwork}|${payload.is_playing ? 1 : 0}|${payload.liked ? 1 : 0}|${payload.muted ? 1 : 0}|${payload.volume}`;

    if (!force && !hudEvent && sig === st.lastPushSig) {
      // Only push periodic timeline tick every 3.5s while playing
      if (!payload.is_playing || now - st.lastPushTs < 3500) return;
    }

    st.lastPushSig = sig;
    st.lastPushTs = now;
    if (hudEvent) payload.hud_event = hudEvent;

    fetch("/api/native/media-state", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }).catch(() => {});
  }

  /* -------------------- INCOMING NATIVE COMMAND HANDLER -------------------- */
  function handleNativeMediaCommand(action, value = null, origin = "native") {
    const spMode = isSpotifyActive();
    const isHotkey = origin === "hotkey";

    if (action === "toggle" || action === "play" || action === "pause") {
      if (window.AuraMiniPlayer && typeof window.AuraMiniPlayer.dispatchAction === "function") {
        window.AuraMiniPlayer.dispatchAction(action, value);
      } else if (typeof window.handleGlobalMediaCommand === "function") {
        window.handleGlobalMediaCommand(action);
      }
      setTimeout(() => {
        const cur = readUnifiedNativeState();
        pushUnifiedState(
          isHotkey
            ? {
                kind: cur.is_playing ? "play" : "pause",
                action_text: cur.is_playing ? "Redare reluată" : "Pauză",
                badge: cur.is_playing ? cur.quality_badge || "PLAY" : "PAUSED",
                bar_mode: "progress",
                trigger: "hotkey",
              }
            : null,
          true
        );
      }, 220);
      return;
    }

    if (action === "next" || action === "prev") {
      if (window.AuraMiniPlayer && typeof window.AuraMiniPlayer.dispatchAction === "function") {
        window.AuraMiniPlayer.dispatchAction(action);
      } else if (typeof window.handleGlobalMediaCommand === "function") {
        window.handleGlobalMediaCommand(action);
      }
      setTimeout(() => {
        pushUnifiedState(
          isHotkey
            ? {
                kind: "track",
                action_text: action === "next" ? "Piesă următoare" : "Piesă anterioară",
                bar_mode: "progress",
                trigger: "hotkey",
              }
            : null,
          true
        );
      }, 420);
      return;
    }

    if (action === "seek" && typeof value === "number") {
      if (window.AuraMiniPlayer && typeof window.AuraMiniPlayer.dispatchAction === "function") {
        window.AuraMiniPlayer.dispatchAction("seek", value);
      }
      setTimeout(() => pushUnifiedState(null, true), 160);
      return;
    }

    if (action === "vol_up" || action === "vol_down") {
      const delta = action === "vol_up" ? 0.05 : -0.05;
      if (window.AuraMiniPlayer && typeof window.AuraMiniPlayer.dispatchAction === "function") {
        window.AuraMiniPlayer.dispatchAction("volDelta", delta);
      }
      const volInfo = readVolumeState(spMode);
      const norm = Math.min(1, Math.max(0, volInfo.volume / Math.max(100, volInfo.maxVol)));
      pushUnifiedState(
        {
          kind: "volume",
          action_text: volInfo.muted ? "Sunet oprit (Mut)" : `Volum ${volInfo.volume}%`,
          badge: volInfo.muted ? "MUT" : `VOL ${volInfo.volume}%`,
          bar_mode: "volume",
          progress: norm,
          trigger: "hotkey",
        },
        true
      );
      return;
    }

    if (action === "mute") {
      if (spMode && typeof window.toggleSpotifyMute === "function") {
        window.toggleSpotifyMute();
      } else if (typeof window.toggleLocalPlayerMute === "function") {
        window.toggleLocalPlayerMute();
      }
      setTimeout(() => {
        const volInfo = readVolumeState(spMode);
        const norm = volInfo.muted ? 0 : Math.min(1, Math.max(0, volInfo.volume / Math.max(100, volInfo.maxVol)));
        pushUnifiedState(
          {
            kind: "volume",
            action_text: volInfo.muted ? "Sunet oprit (Mut)" : `Volum ${volInfo.volume}%`,
            badge: volInfo.muted ? "MUT" : `VOL ${volInfo.volume}%`,
            bar_mode: "volume",
            progress: norm,
            trigger: "hotkey",
          },
          true
        );
      }, 60);
      return;
    }

    if (action === "like") {
      if (spMode) {
        const likeBtn = $("btnSpNowLike");
        if (likeBtn && !likeBtn.hidden) {
          const willLike = !likeBtn.classList.contains("liked");
          likeBtn.click();
          setTimeout(() => {
            const likedNow = likeBtn.classList.contains("liked") ? true : willLike;
            pushUnifiedState(
              {
                kind: "like",
                action_text: likedNow ? "Adăugată la Liked Songs" : "Eliminată din Liked Songs",
                badge: likedNow ? "♥ LIKED" : "UNLIKED",
                bar_mode: "progress",
                trigger: "hotkey",
              },
              true
            );
          }, 180);
        }
      } else {
        const cur = readUnifiedNativeState();
        if (cur.title) {
          const favs = loadLocalFavs();
          const k = `${cur.title}|${cur.artist}`;
          let nowFav = false;
          if (favs.has(k)) {
            favs.delete(k);
            nowFav = false;
          } else {
            favs.add(k);
            nowFav = true;
          }
          saveLocalFavs(favs);
          if (typeof window.showToast === "function") {
            window.showToast(nowFav ? `♥ Favorit: ${cur.title}` : `Scoasă de la favorite: ${cur.title}`);
          }
          pushUnifiedState(
            {
              kind: "like",
              action_text: nowFav ? "Marcată ca Favorită" : "Scoasă de la Favorite",
              badge: nowFav ? "♥ FAVORIT" : "LOCAL",
              bar_mode: "progress",
              trigger: "hotkey",
            },
            true
          );
        }
      }
    }
  }

  /* -------------------- HOTKEY KEYBOARD EVENT -> STRING -------------------- */
  function keyEventToCombo(e) {
    const key = e.key || "";
    const code = e.code || "";
    const modOnly = new Set(["Control", "Alt", "Shift", "Meta", "OS", "AltGraph"]);
    if (modOnly.has(key)) return null;

    const mods = [];
    if (e.ctrlKey) mods.push("Ctrl");
    if (e.altKey) mods.push("Alt");
    if (e.shiftKey) mods.push("Shift");
    if (e.metaKey) mods.push("Win");

    let mainKey = "";
    if (code === "Space" || key === " ") mainKey = "Space";
    else if (key === "ArrowUp") mainKey = "Up";
    else if (key === "ArrowDown") mainKey = "Down";
    else if (key === "ArrowLeft") mainKey = "Left";
    else if (key === "ArrowRight") mainKey = "Right";
    else if (/^F([1-9]|1[0-9]|2[0-4])$/i.test(key)) mainKey = key.toUpperCase();
    else if (/^Key([A-Z])$/.test(code)) mainKey = code.slice(3).toUpperCase();
    else if (/^Digit([0-9])$/.test(code)) mainKey = code.slice(5);
    else if (/^Numpad([0-9])$/.test(code)) mainKey = code;
    else if (["Enter", "Tab", "Insert", "Delete", "Home", "End", "PageUp", "PageDown"].includes(key)) mainKey = key;
    else if (["MediaPlayPause", "MediaTrackNext", "MediaTrackPrevious", "MediaStop"].includes(key)) {
      const m = {
        MediaPlayPause: "MediaPlayPause",
        MediaTrackNext: "MediaNext",
        MediaTrackPrevious: "MediaPrev",
        MediaStop: "MediaStop",
      };
      mainKey = m[key];
    } else if (key.length === 1 && /[a-zA-Z0-9\-\=\[\];',.\/\\`]/.test(key)) {
      mainKey = key.toUpperCase();
    } else {
      return null;
    }

    const isFnOrMedia = /^F\d+$/.test(mainKey) || mainKey.startsWith("Media");
    if (!mods.length && !isFnOrMedia) {
      return { error: "Folosește cel puțin un modificator (Ctrl, Alt sau Shift)." };
    }
    return { combo: [...mods, mainKey].join("+") };
  }

  /* -------------------- SETTINGS UI SYNC & RENDER -------------------- */
  function updateNativeStatusFlags(status) {
    st.status = status || null;
    const smtcObj = (status && status.smtc) || {};
    window.AURA_NATIVE_SMTC_ACTIVE = Boolean(smtcObj.active);
  }

  function renderSettingsUI() {
    const sec = $("nativeSettingsSection");
    if (!sec) return;

    const webBanner = $("nativeWebOnlyBanner");
    const controlsWrap = $("nativeControlsWrap");
    const webMode = isWebOnly() || Boolean(st.status && st.status.is_web_pages);
    if (webBanner) webBanner.hidden = !webMode;
    if (controlsWrap) controlsWrap.classList.toggle("is-disabled", webMode);

    const cfg = st.settings;
    const status = st.status || {};
    if (!cfg) return;

    // 1. SMTC
    if ($("setNativeSmtcEnabled")) $("setNativeSmtcEnabled").checked = Boolean(cfg.smtc_enabled);
    const smtcBadge = $("setNativeSmtcBadge");
    if (smtcBadge) {
      const smtcInfo = status.smtc || {};
      const mode = status.smtc_mode || smtcInfo.mode || "fallback";
      if (webMode) {
        smtcBadge.textContent = "Mod Web";
        smtcBadge.dataset.state = "muted";
        smtcBadge.title = "Disponibil doar în aplicația desktop NOXTRIX (.exe).";
      } else if (!cfg.smtc_enabled) {
        smtcBadge.textContent = "Dezactivat";
        smtcBadge.dataset.state = "muted";
        smtcBadge.title = "Windows SMTC este dezactivat din setări.";
      } else if (mode === "winrt") {
        smtcBadge.textContent = "WinRT Activ";
        smtcBadge.dataset.state = "emerald";
        smtcBadge.title = smtcInfo.hwnd_bound
          ? "Windows 11 SMTC nativ legat direct la fereastra NOXTRIX (HWND Interop)."
          : "Windows 11 SMTC nativ activ (WinRT MediaPlayer).";
      } else {
        smtcBadge.textContent = "Fallback Browser";
        smtcBadge.dataset.state = "amber";
        smtcBadge.title = smtcInfo.reason || "WinRT indisponibil — folosește navigator.mediaSession.";
      }
    }

    // 2. Global Hotkeys
    if ($("setNativeHotkeysEnabled")) $("setNativeHotkeysEnabled").checked = Boolean(cfg.hotkeys_enabled);
    const listEl = $("nativeHotkeysList");
    if (listEl) {
      const hkMap = cfg.hotkeys || {};
      const hkStatus = status.hotkeys_status || {};
      listEl.classList.toggle("is-dimmed", !cfg.hotkeys_enabled);
      listEl.innerHTML = "";

      for (const item of HOTKEY_META) {
        const combo = hkMap[item.key] || "";
        const info = hkStatus[item.key] || {};
        const isRec = st.recordingAction === item.key;
        const hasConflict = Boolean(cfg.hotkeys_enabled && info.conflict);

        const row = document.createElement("div");
        row.className = `nhk-row${hasConflict ? " has-conflict" : ""}`;

        const lblWrap = document.createElement("div");
        lblWrap.className = "nhk-label-wrap";
        const lbl = document.createElement("span");
        lbl.className = "nhk-label";
        lbl.textContent = item.label;
        lblWrap.appendChild(lbl);

        if (hasConflict) {
          const cf = document.createElement("span");
          cf.className = "nhk-conflict-pill";
          cf.textContent = "Conflict";
          cf.title = info.error || "Combinația este ocupată de altă aplicație Windows.";
          lblWrap.appendChild(cf);
        }

        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = `nhk-key-btn tnum${isRec ? " is-recording" : ""}${!combo ? " is-empty" : ""}`;
        btn.disabled = webMode;
        btn.textContent = isRec ? "Apasă tastele… (ESC)" : (combo || "Neasignată");
        btn.title = isRec
          ? "Apasă noua combinație (Ctrl/Alt/Shift + Tastă), Backspace pt. golire, ESC pt. anulare"
          : "Click pentru a înregistra o nouă combinație de taste";
        btn.onclick = () => {
          if (webMode) return;
          st.recordingAction = st.recordingAction === item.key ? null : item.key;
          renderSettingsUI();
        };

        row.append(lblWrap, btn);
        listEl.appendChild(row);
      }
    }

    // 3. Gaming HUD
    if ($("setNativeHudEnabled")) $("setNativeHudEnabled").checked = Boolean(cfg.hud_enabled);
    if ($("setNativeHudMode")) $("setNativeHudMode").value = cfg.hud_mode || "when_unfocused";
    if ($("setNativeHudDuration")) {
      $("setNativeHudDuration").value = String(cfg.hud_duration_ms || 2800);
      if (typeof window.syncRangeFill === "function") window.syncRangeFill($("setNativeHudDuration"));
    }
    if ($("setNativeHudDurationVal")) {
      $("setNativeHudDurationVal").textContent = `${((cfg.hud_duration_ms || 2800) / 1000).toFixed(1)}s`;
    }
    if ($("setNativeHudOpacity")) {
      $("setNativeHudOpacity").value = String(cfg.hud_opacity || 94);
      if (typeof window.syncRangeFill === "function") window.syncRangeFill($("setNativeHudOpacity"));
    }
    if ($("setNativeHudOpacityVal")) {
      $("setNativeHudOpacityVal").textContent = `${cfg.hud_opacity || 94}%`;
    }

    const posGrid = $("nativeHudPosGrid");
    if (posGrid) {
      const curPos = cfg.hud_position || "top-right";
      posGrid.querySelectorAll(".nhud-pos-btn").forEach((b) => {
        b.classList.toggle("active", b.dataset.hudpos === curPos);
      });
    }

    const hudBody = $("nativeHudOptionsWrap");
    if (hudBody) hudBody.classList.toggle("is-dimmed", !cfg.hud_enabled);
  }

  async function loadNativeSettingsFromServer() {
    if (isWebOnly()) {
      updateNativeStatusFlags({ smtc_mode: "fallback", is_web_pages: true, hotkeys_status: {}, hud_ready: false });
      st.settings = {
        smtc_enabled: false,
        hotkeys_enabled: false,
        hotkeys: {},
        hud_enabled: false,
        hud_mode: "when_unfocused",
        hud_position: "top-right",
        hud_duration_ms: 2800,
        hud_opacity: 94,
      };
      renderSettingsUI();
      return;
    }
    try {
      const res = await fetch("/api/native/settings");
      if (!res.ok) return;
      const d = await res.json();
      if (d && d.settings) st.settings = d.settings;
      if (d && d.status) updateNativeStatusFlags(d.status);
      renderSettingsUI();
    } catch (_) {}
  }

  async function saveNativeSettingsPatch(patch) {
    if (isWebOnly()) return;
    try {
      const res = await fetch("/api/native/settings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(patch),
      });
      if (!res.ok) return;
      const d = await res.json();
      if (d && d.settings) st.settings = d.settings;
      if (d && d.status) updateNativeStatusFlags(d.status);
      renderSettingsUI();
    } catch (_) {}
  }

  function bindSettingsEvents() {
    if ($("setNativeSmtcEnabled")) {
      $("setNativeSmtcEnabled").addEventListener("change", (e) => {
        saveNativeSettingsPatch({ smtc_enabled: Boolean(e.target.checked) });
      });
    }
    if ($("setNativeHotkeysEnabled")) {
      $("setNativeHotkeysEnabled").addEventListener("change", (e) => {
        saveNativeSettingsPatch({ hotkeys_enabled: Boolean(e.target.checked) });
      });
    }
    if ($("btnResetNativeHotkeys")) {
      $("btnResetNativeHotkeys").addEventListener("click", () => {
        st.recordingAction = null;
        saveNativeSettingsPatch({ reset_hotkeys: true });
        if (typeof window.showToast === "function") window.showToast("Scurtăturile globale au fost resetate la implicit.");
      });
    }
    if ($("setNativeHudEnabled")) {
      $("setNativeHudEnabled").addEventListener("change", (e) => {
        saveNativeSettingsPatch({ hud_enabled: Boolean(e.target.checked) });
      });
    }
    if ($("setNativeHudMode")) {
      $("setNativeHudMode").addEventListener("change", (e) => {
        saveNativeSettingsPatch({ hud_mode: e.target.value });
      });
    }
    if ($("nativeHudPosGrid")) {
      $("nativeHudPosGrid").querySelectorAll(".nhud-pos-btn").forEach((btn) => {
        btn.addEventListener("click", () => {
          const pos = btn.dataset.hudpos;
          if (pos) saveNativeSettingsPatch({ hud_position: pos });
        });
      });
    }

    let durTimer = null;
    if ($("setNativeHudDuration")) {
      $("setNativeHudDuration").addEventListener("input", (e) => {
        const ms = Number(e.target.value || 2800);
        if ($("setNativeHudDurationVal")) $("setNativeHudDurationVal").textContent = `${(ms / 1000).toFixed(1)}s`;
        clearTimeout(durTimer);
        durTimer = setTimeout(() => saveNativeSettingsPatch({ hud_duration_ms: ms }), 180);
      });
    }

    let opaTimer = null;
    if ($("setNativeHudOpacity")) {
      $("setNativeHudOpacity").addEventListener("input", (e) => {
        const op = Number(e.target.value || 94);
        if ($("setNativeHudOpacityVal")) $("setNativeHudOpacityVal").textContent = `${op}%`;
        clearTimeout(opaTimer);
        opaTimer = setTimeout(() => saveNativeSettingsPatch({ hud_opacity: op }), 180);
      });
    }

    if ($("btnTestGamingHud")) {
      $("btnTestGamingHud").addEventListener("click", async () => {
        if (isWebOnly()) return;
        const btn = $("btnTestGamingHud");
        btn.disabled = true;
        try {
          // Ensure backend has latest track snapshot first
          pushUnifiedState(null, true);
          const res = await fetch("/api/native/hud-test", { method: "POST" });
          const d = await res.json().catch(() => ({}));
          if (typeof window.showToast === "function") {
            window.showToast(
              d && d.shown
                ? "Previzualizare Gaming HUD afișată pe monitorul activ!"
                : "Gaming HUD disponibil doar în aplicația Windows Desktop."
            );
          }
        } catch (_) {}
        setTimeout(() => { btn.disabled = false; }, 400);
      });
    }

    // Refresh native settings whenever user opens Settings modal
    if ($("btnOpenSettings")) {
      $("btnOpenSettings").addEventListener("click", () => {
        st.recordingAction = null;
        loadNativeSettingsFromServer();
      });
    }

    // Global capture keydown listener for Hotkey Recorder
    window.addEventListener(
      "keydown",
      (e) => {
        if (!st.recordingAction) return;
        e.preventDefault();
        e.stopPropagation();

        if (e.key === "Escape") {
          st.recordingAction = null;
          renderSettingsUI();
          return;
        }
        if ((e.key === "Backspace" || e.key === "Delete") && !e.ctrlKey && !e.altKey && !e.shiftKey) {
          const act = st.recordingAction;
          st.recordingAction = null;
          const next = { ...((st.settings && st.settings.hotkeys) || {}), [act]: "" };
          saveNativeSettingsPatch({ hotkeys: next });
          return;
        }

        const parsed = keyEventToCombo(e);
        if (!parsed) return;
        if (parsed.error) {
          if (typeof window.showToast === "function") window.showToast(parsed.error);
          return;
        }
        const act = st.recordingAction;
        st.recordingAction = null;
        const next = { ...((st.settings && st.settings.hotkeys) || {}), [act]: parsed.combo };
        saveNativeSettingsPatch({ hotkeys: next });
      },
      true
    );
  }

  function init() {
    if (st.initialized) return;
    st.initialized = true;
    bindSettingsEvents();
    loadNativeSettingsFromServer();

    if (st.syncTimer) clearInterval(st.syncTimer);
    st.syncTimer = setInterval(() => pushUnifiedState(null, false), 700);
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }

  window.handleNativeMediaCommand = handleNativeMediaCommand;
  window.AuraNativeControls = {
    refresh: loadNativeSettingsFromServer,
    pushState: pushUnifiedState,
    isRecordingHotkey: () => Boolean(st.recordingAction),
    cancelRecording: () => {
      if (st.recordingAction) {
        st.recordingAction = null;
        renderSettingsUI();
      }
    },
  };
})();
