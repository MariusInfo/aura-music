/* ==================== OFFICIAL SPOTIFY LIVE (WEB PLAYBACK SDK + OAUTH PKCE) ==================== */
(function () {
  const sp = {
    initialized: false,
    connected: false,
    user: null,
    player: null,
    deviceId: "",
    activeDeviceName: "Aura Music",
    sdkReady: false,
    sdkLoaded: false,
    isPlaying: false,
    shuffle: false,
    repeatMode: "off", // off | context | track
    positionMs: 0,
    durationMs: 0,
    lastSyncTs: 0,
    currentTrack: null,
    lastLyricsTrackId: "",
    parsedLyrics: [],
    drawerTab: "", // "" | lyrics | queue | friends
    playlists: [],
    activeTab: "home", // home | liked | search | playlist:<id> | album:<id>
    allTracks: [],
    currentTracks: [],
    currentCollectionObj: null,
    djMix: false,
    djFadeSec: 5,
    djMeta: {},
    djTransitionRunning: false,
    likedOffset: 0,
    likedHasMore: false,
    likedIds: new Set(),
    cardsFilter: "all", // all | artists | albums | playlists
    cardsData: { query: "", artists: [], albums: [], playlists: [], playlistOffset: 10, hasMorePlaylists: true, showArtistsTab: true },
    artistDiscog: { artistId: "", nextOffset: 8, hasMore: false, loading: false },
    renderOffset: 0,
    renderBatchSize: 60,
    pollTimer: null,
    progressTimer: null,
    transferPromise: null,
    readyWaiters: [],
    engineMode: localStorage.getItem("aura_sp_engine") === "librespot" ? "librespot" : "websdk",
    librespotRunning: false,
    librespotAuth: false,
    librespotDeviceId: "",
    librespotRamMb: 0,
    librespotBitrate: 320,
    librespotCodec: "VORBIS",
    librespotPairTimer: null,
    librespotPollTimer: null,
    volThrottleTimer: null,
    lastVolSendTs: 0,
    pendingSoloistVolInt: null,
    lastSentSoloistInt: null,
    lastVolDragTs: 0,
    volMuted: false,
    volUi: 0.85,
    prevVolUi: 0.85,
  };

  const SVG_HEART_OFF = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/></svg>`;
  const SVG_HEART_ON = `<svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" stroke-width="2"><path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/></svg>`;
  const SVG_QUEUE_ADD = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>`;
  const SVG_CONV_SLIDERS = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="21" x2="14" y1="4" y2="4"/><line x1="10" x2="3" y1="4" y2="4"/><line x1="21" x2="12" y1="12" y2="12"/><line x1="8" x2="3" y1="12" y2="12"/><line x1="21" x2="16" y1="20" y2="20"/><line x1="12" x2="3" y1="20" y2="20"/></svg>`;
  const SVG_DL_MINI = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1"><path d="M12 3v13M7 11l5 5 5-5"/><path d="M5 21h14"/></svg>`;

  function el(id) {
    return document.getElementById(id);
  }

  function setSpPlayIcons(playing) {
    sp.isPlaying = playing;
    if (typeof setSvgHidden === "function") {
      setSvgHidden(el("spIconPlay"), playing);
      setSvgHidden(el("spIconPause"), !playing);
    }
    const dot = el("navSpotifyDot");
    if (dot) dot.hidden = !playing;
    syncProgressTicker();
    if (typeof window.syncMiniPlayerVisibility === "function") {
      window.syncMiniPlayerVisibility();
    }
    if (typeof window.notifyTaskbarPlaybackState === "function") {
      window.notifyTaskbarPlaybackState(
        playing,
        sp.currentTrack ? sp.currentTrack.title : "Spotify Live",
        sp.currentTrack ? sp.currentTrack.artist : ""
      );
    }
  }

  window.isSpotifyLiveConnected = function () {
    return Boolean(sp.connected);
  };

  window.isSpotifyLivePlaying = function () {
    return Boolean(sp.isPlaying);
  };

  window.hasActiveSpotifyTrack = function () {
    return Boolean(sp.currentTrack);
  };

  window.getActiveSpotifyLiveTrack = function () {
    if (!sp.currentTrack) return null;
    const curMs = sp.isPlaying
      ? Math.min(sp.durationMs || 0, (sp.positionMs || 0) + (Date.now() - (sp.lastSyncTs || Date.now())))
      : (sp.positionMs || 0);
    return {
      ...sp.currentTrack,
      isPlaying: Boolean(sp.isPlaying),
      positionSec: Math.max(0, Math.floor(curMs / 1000)),
    };
  };

  window.routeCurrentSpotifyTrackToAuraDsp = function () {
    if (!sp.currentTrack) return;
    if (window.AuraAchievements) window.AuraAchievements.track("spotify_dsp_route");
    const snap = window.getActiveSpotifyLiveTrack();
    const resumeSec = snap ? snap.positionSec : 0;
    const durSec = Math.round((sp.durationMs || 0) / 1000) || Number(sp.currentTrack.duration || 0) || 0;
    const fallbackUrl = sp.currentTrack.id
      ? `https://open.spotify.com/track/${sp.currentTrack.id}`
      : "https://open.spotify.com/";
    window.pauseSpotifyLiveSdk(true);
    if (typeof previewOnlineItemWithLiveFx === "function") {
      previewOnlineItemWithLiveFx(
        {
          platform: "spotify",
          source_url: sp.currentTrack.source_url || fallbackUrl,
          title: sp.currentTrack.title || "Melodie Spotify",
          artist: sp.currentTrack.artist || "",
          duration: durSec,
          cover_square: sp.currentTrack.cover || "",
          thumbnail: sp.currentTrack.cover || "",
        },
        null,
        { useDlFx: false, seekToSec: resumeSec }
      );
    }
  };

  window.isSpotifyLiveActiveOrPlaying = function () {
    return Boolean(sp.isPlaying || (typeof state !== "undefined" && state.activeView === "spotify" && sp.connected));
  };

  function isUsingNative320() {
    return sp.engineMode === "librespot" && sp.librespotAuth;
  }

  function sendLibrespotCmd(action, value = null) {
    return fetch("/api/spotify/librespot/command", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action, value }),
    }).catch(() => null);
  }

  function seekSpotifyToMs(ms) {
    const clamped = Math.max(0, Math.round(ms || 0));
    sp.positionMs = clamped;
    sp.lastSyncTs = Date.now();
    if (isUsingNative320()) {
      sendLibrespotCmd("seek", clamped);
    } else if (sp.player) {
      sp.player.seek(clamped).catch(() => {});
    }
  }

  function syncSpotifyVolumeUI(uiVal, muted = sp.volMuted) {
    const u = Math.max(0, Math.min(1, Number(uiVal) || 0));
    const isMuted = Boolean(muted) || u <= 0.004;
    const displayVal = isMuted ? 0 : u;
    if (el("spVolRange")) el("spVolRange").value = displayVal;
    if (el("btnSpMute")) el("btnSpMute").classList.toggle("active", isMuted);
    if (typeof window.updateAuraVolControlUI === "function") {
      window.updateAuraVolControlUI(el("spVolControl"), displayVal, isMuted, isUsingNative320() ? "soloist" : "dsp");
    }
  }

  function setSpotifyVolumeNorm(volNorm, immediate = false) {
    const u = Math.max(0, Math.min(1, Number(volNorm || 0)));
    if (isUsingNative320()) {
      const volInt =
        typeof window.auraSoloistUiToInt === "function"
          ? window.auraSoloistUiToInt(u)
          : Math.round(u * 100);

      const dispatchInt = (targetInt) => {
        sp.lastVolSendTs = Date.now();
        sp.lastSentSoloistInt = targetInt;
        sp.pendingSoloistVolInt = null;
        return sendLibrespotCmd("volume", targetInt);
      };

      if (immediate) {
        if (sp.volThrottleTimer) {
          clearTimeout(sp.volThrottleTimer);
          sp.volThrottleTimer = null;
        }
        return dispatchInt(volInt);
      }

      if (volInt === sp.lastSentSoloistInt && !sp.volThrottleTimer) {
        return Promise.resolve();
      }

      // True leading + trailing throttle (45ms): sends live DURING continuous drag, never freezes!
      const elapsed = Date.now() - (sp.lastVolSendTs || 0);
      if (elapsed >= 45) {
        if (sp.volThrottleTimer) {
          clearTimeout(sp.volThrottleTimer);
          sp.volThrottleTimer = null;
        }
        dispatchInt(volInt);
      } else {
        sp.pendingSoloistVolInt = volInt;
        if (!sp.volThrottleTimer) {
          sp.volThrottleTimer = setTimeout(() => {
            sp.volThrottleTimer = null;
            if (sp.pendingSoloistVolInt !== null && sp.pendingSoloistVolInt !== sp.lastSentSoloistInt) {
              dispatchInt(sp.pendingSoloistVolInt);
            }
          }, Math.max(12, 45 - elapsed));
        }
      }
      return Promise.resolve();
    }
    if (sp.player) {
      const gain = typeof window.auraVolUiToGain === "function" ? window.auraVolUiToGain(u) : u;
      return sp.player.setVolume(gain).catch(() => {});
    }
    return Promise.resolve();
  }

  function applySpotifyUiVolume(val, opts = {}) {
    const u = Math.max(0, Math.min(1, Number(val) || 0));
    if (u <= 0.004) {
      sp.volMuted = true;
      sp.volUi = 0;
    } else {
      sp.volMuted = false;
      sp.volUi = u;
      sp.prevVolUi = u;
      if (!opts.skipSave) {
        try { localStorage.setItem("aura_sp_vol", String(u)); } catch (_) {}
      }
    }
    if (!opts.fromPoll) sp.lastVolDragTs = Date.now();
    syncSpotifyVolumeUI(sp.volUi, sp.volMuted);
    if (!opts.uiOnly) {
      setSpotifyVolumeNorm(sp.volMuted ? 0 : sp.volUi, Boolean(opts.immediate));
    }
  }

  function toggleSpotifyMute() {
    if (sp.volMuted || sp.volUi <= 0.004) {
      const restore = sp.prevVolUi > 0.04 ? sp.prevVolUi : 0.65;
      applySpotifyUiVolume(restore, { immediate: true });
      if (window.AuraFX) window.AuraFX.mute(el("btnSpMute"), false);
    } else {
      if (sp.volUi > 0.04) sp.prevVolUi = sp.volUi;
      sp.volMuted = true;
      sp.lastVolDragTs = Date.now();
      syncSpotifyVolumeUI(0, true);
      setSpotifyVolumeNorm(0, true);
      if (window.AuraFX) window.AuraFX.mute(el("btnSpMute"), true);
    }
  }
  window.toggleSpotifyMute = toggleSpotifyMute;

  window.handleSpotifyMediaCommand = function (action) {
    if (isUsingNative320()) {
      if (action === "prev") sendLibrespotCmd("prev").then(() => setTimeout(pollLibrespotState, 260));
      else if (action === "next") sendLibrespotCmd("next").then(() => setTimeout(pollLibrespotState, 260));
      else if (action === "toggle") sendLibrespotCmd("playpause").then(() => setTimeout(pollLibrespotState, 180));
      return;
    }
    if (!sp.player) return;
    if (action === "prev") sp.player.previousTrack().catch(() => {});
    else if (action === "next") sp.player.nextTrack().catch(() => {});
    else if (action === "toggle") sp.player.togglePlay().catch(() => {});
  };

  function syncShuffleRepeatUI() {
    if (el("btnSpShuffle")) el("btnSpShuffle").classList.toggle("active", Boolean(sp.shuffle));
    if (el("btnSpRepeat")) el("btnSpRepeat").classList.toggle("active", sp.repeatMode !== "off");
    if (el("spRepOneDot")) el("spRepOneDot").hidden = sp.repeatMode !== "track";
  }

  window.pauseSpotifyLiveSdk = function (force = false) {
    sp.pauseGuardUntil = Date.now() + 2800;
    if (isUsingNative320()) {
      if (sp.isPlaying || force) {
        sendLibrespotCmd("pause");
        setSpPlayIcons(false);
      }
      return;
    }
    if (sp.player && (sp.isPlaying || force)) {
      sp.player.pause().catch(() => {});
      setSpPlayIcons(false);
    }
  };

  function updateSpLyricsHighlight(curSec) {
    if (!sp.parsedLyrics.length || sp.drawerTab !== "lyrics") return;
    let activeIdx = -1;
    for (let i = 0; i < sp.parsedLyrics.length; i++) {
      if (curSec + 0.2 >= sp.parsedLyrics[i].time) activeIdx = i;
      else break;
    }
    const nodes = el("spLyricsContainer").querySelectorAll(".k-line");
    nodes.forEach((n, idx) => {
      const act = idx === activeIdx;
      if (act && !n.classList.contains("active")) {
        n.classList.add("active");
        n.scrollIntoView({ behavior: "smooth", block: "center" });
      } else if (!act) {
        n.classList.remove("active");
      }
    });
  }

  async function loadLyricsForCurrentSpotifyTrack(tr) {
    if (!tr || !tr.title) return;
    const key = tr.id || `${tr.artist}_${tr.title}`;
    if (sp.lastLyricsTrackId === key && sp.parsedLyrics.length > 0) {
      const curNow = sp.isPlaying
        ? Math.min(sp.durationMs, sp.positionMs + (Date.now() - sp.lastSyncTs))
        : sp.positionMs;
      updateSpLyricsHighlight((curNow || 0) / 1000);
      return;
    }
    sp.lastLyricsTrackId = key;
    const box = el("spLyricsContainer");
    if (!box) return;
    box.innerHTML = `<div class="mp-lyrics-empty">Se caută versuri sincronizate pentru ${tr.title}...</div>`;
    try {
      const durSec = Math.round((sp.durationMs || 0) / 1000) || Number(tr.duration || 0);
      const qs = new URLSearchParams({
        artist: tr.artist || "",
        title: tr.title || "",
        duration: String(durSec),
      });
      const r = await fetch(`/api/spotify/lyrics?${qs.toString()}`);
      const d = await r.json();
      sp.parsedLyrics = typeof parseLrcLyrics === "function" ? parseLrcLyrics(d.synced || "") : [];
      box.innerHTML = "";
      if (sp.parsedLyrics.length) {
        const badge = document.createElement("div");
        badge.style.cssText = "font-family:'JetBrains Mono',monospace;font-size:10px;font-weight:700;color:#34d399;letter-spacing:0.08em;margin-bottom:6px;opacity:0.9";
        badge.textContent = `● SINCRONIZAT LIVE${d.source ? " • " + d.source.toUpperCase() : ""} (CLICK PE VERS PENTRU SALT)`;
        box.appendChild(badge);

        sp.parsedLyrics.forEach((ln) => {
          const div = document.createElement("div");
          div.className = "k-line";
          div.textContent = ln.text;
          div.onclick = () => {
            if (isUsingNative320() || sp.player) {
              const ms = Math.round(ln.time * 1000);
              seekSpotifyToMs(ms);
              updateSpLyricsHighlight(ln.time);
            }
          };
          box.appendChild(div);
        });
        const curNow = sp.isPlaying
          ? Math.min(sp.durationMs, sp.positionMs + (Date.now() - sp.lastSyncTs))
          : sp.positionMs;
        updateSpLyricsHighlight((curNow || 0) / 1000);
      } else if (d.plain) {
        const badge = document.createElement("div");
        badge.style.cssText = "font-family:'JetBrains Mono',monospace;font-size:10px;font-weight:600;color:#94a3b8;letter-spacing:0.06em;margin-bottom:6px";
        badge.textContent = "VERSURI STATICE (FĂRĂ TIMESTAMP ÎN BAZA DE DATE)";
        box.appendChild(badge);
        for (const ln of d.plain.split(/\r?\n/)) {
          const div = document.createElement("div");
          div.className = "k-line";
          div.style.cssText = "opacity:0.86;cursor:default;font-size:0.86rem";
          div.textContent = ln || " ";
          box.appendChild(div);
        }
      } else {
        box.innerHTML = `<div class="mp-lyrics-empty">Nu s-au găsit versuri sincronizate pentru această melodie.</div>`;
      }
    } catch (_) {
      box.innerHTML = `<div class="mp-lyrics-empty">Nu s-au putut încărca versurile momentan.</div>`;
    }
  }

  async function loadSpotifyQueue(silent = false) {
    const box = el("spQueueList");
    if (!box) return;
    const countLbl = el("spQueueCountLbl");
    if (!silent) {
      box.innerHTML = `<div class="empty-box" style="padding:14px">Se încarcă coada...</div>`;
    }
    try {
      const r = await fetch(`/api/spotify/queue?t=${Date.now()}`, { cache: "no-store" });
      const d = await r.json();
      const q = d.queue || [];
      if (countLbl) {
        countLbl.textContent = q.length ? `URMEAZĂ • ${q.length} ${q.length === 1 ? "PIESĂ" : "PIESE"}` : "COADĂ GOALĂ";
      }
      box.innerHTML = "";
      if (!q.length) {
        box.innerHTML = `<div class="empty-box" style="padding:16px">Coada de redare este goală.</div>`;
        return;
      }
      q.forEach((tr, qIdx) => {
        const row = document.createElement("div");
        row.className = "sp-pl-row";
        row.innerHTML = `
          <span class="mono-muted tnum" style="width:18px;text-align:right;flex-shrink:0;opacity:0.65">${String(qIdx + 1).padStart(2, "0")}</span>
          <img class="sp-pl-cov" src="${resolveCoverSrc(tr.cover_small || tr.thumbnail)}" alt="" loading="lazy" decoding="async" />
          <div style="min-width:0;flex:1">
            <div class="sp-pl-name"></div>
            <div class="sp-pl-sub"></div>
          </div>
        `;
        row.querySelector(".sp-pl-name").textContent = tr.title;
        row.querySelector(".sp-pl-sub").textContent = tr.artist;
        row.onclick = () => {
          const restUris = q.slice(qIdx).map((x) => x.uri).filter(Boolean);
          playSpotifyTracks({ uris: restUris.length ? restUris : [tr.uri] });
        };
        box.appendChild(row);
      });
    } catch (_) {
      box.innerHTML = `<div class="empty-box" style="padding:16px">Nu s-a putut citi coada Spotify.</div>`;
    }
  }

  function openSpDrawer(tab) {
    const shell = document.querySelector(".sp-shell");
    if (sp.drawerTab === tab) {
      sp.drawerTab = "";
      el("spSideDrawer").hidden = true;
      if (shell) shell.classList.remove("has-drawer");
    } else {
      sp.drawerTab = tab;
      el("spSideDrawer").hidden = false;
      if (shell) shell.classList.add("has-drawer");
    }
    el("spDrawerLyricsPane").hidden = sp.drawerTab !== "lyrics";
    el("spDrawerQueuePane").hidden = sp.drawerTab !== "queue";

    el("btnSpDrawerLyrics").classList.toggle("active", sp.drawerTab === "lyrics");
    el("btnSpDrawerQueue").classList.toggle("active", sp.drawerTab === "queue");

    el("btnSpOpenLyrics").classList.toggle("active", sp.drawerTab === "lyrics");
    el("btnSpOpenQueue").classList.toggle("active", sp.drawerTab === "queue");

    if (sp.drawerTab === "lyrics" && sp.currentTrack) loadLyricsForCurrentSpotifyTrack(sp.currentTrack);
    if (sp.drawerTab === "lyrics" && window.AuraAchievements) window.AuraAchievements.track("karaoke_open");
    if (sp.drawerTab === "queue") loadSpotifyQueue();
  }

  function syncEngineStatusUI() {
    const pill = el("spDeviceStatus");
    const btnNat = el("btnSpEngNative");
    const btnWeb = el("btnSpEngWebSdk");
    const badgeNat = el("spEngNativeBadge");
    const headSub = el("spEngineHeadSub");

    if (btnNat) btnNat.classList.toggle("active", isUsingNative320());
    if (btnWeb) btnWeb.classList.toggle("active", !isUsingNative320());
    if (badgeNat) {
      badgeNat.textContent = sp.librespotRunning && sp.librespotRamMb > 0 ? `FLAC • ${sp.librespotRamMb} MB` : "FLAC • ~25 MB";
    }
    if (pill) {
      pill.classList.toggle("native-320", isUsingNative320());
      if (isUsingNative320()) {
        const ramTxt = sp.librespotRamMb > 0 ? ` • ${sp.librespotRamMb}MB` : "";
        pill.textContent = `Lossless 24-bit${ramTxt}`;
      } else if (sp.sdkReady) {
        pill.textContent = sp.activeDeviceName && sp.activeDeviceName !== "Aura Music"
          ? `Connect • ${sp.activeDeviceName}`
          : "AAC 256k • Aura";
      }
    }
    if (headSub) {
      if (isUsingNative320()) {
        headSub.textContent = `Activ: Spotify Soloist Oficial • FLAC 24-bit/44.1kHz (${sp.librespotRamMb || 24} MB RAM)`;
      } else {
        headSub.textContent = "Web SDK: AAC 256k • Activează Soloist pt. Lossless 24-bit";
      }
    }
    syncSpotifyVolumeUI(sp.volUi, sp.volMuted);
  }

  function applySpotifyTrackMetadata(trMeta) {
    if (!trMeta || !trMeta.title) return;
    const tid = trMeta.id || "";
    const cov = trMeta.cover || "";
    const artists = trMeta.artist || "";
    const changed = !sp.currentTrack || (tid ? sp.currentTrack.id !== tid : sp.currentTrack.uri !== trMeta.uri);
    sp.currentTrack = {
      id: tid,
      uri: trMeta.uri || "",
      title: trMeta.title,
      artist: artists,
      artists: Array.isArray(trMeta.artists) ? trMeta.artists : [],
      album: trMeta.album || "",
      cover: cov,
      duration: Number(trMeta.duration || 0),
      source_url: trMeta.source_url || (tid ? `https://open.spotify.com/track/${tid}` : ""),
    };
    el("spNowCover").src = resolveCoverSrc(cov);
    el("spNowTitle").textContent = trMeta.title;
    el("spNowArtist").textContent = artists;
    if (el("btnSpNowLike")) el("btnSpNowLike").hidden = !tid;
    el("btnSpNowDownload").hidden = !tid;
    el("btnSpNowDsp").hidden = !tid;
    if (changed && window.AuraAchievements) window.AuraAchievements.track("play_track");

    if (tid) {
      const knownLiked = sp.likedIds.has(tid) || sp.allTracks.some((x) => x.id === tid && x.liked);
      syncNowPlayingLikeButton(knownLiked);
      if (changed) {
        fetch(`/api/spotify/like/check?track_id=${encodeURIComponent(tid)}`)
          .then((r) => r.json())
          .then((d) => {
            if (d && typeof d.liked === "boolean") {
              syncTrackLikeStateEverywhere(tid, d.liked);
            }
          })
          .catch(() => {});
      }
    }
    if (typeof window.notifyLiveTrackInfo === "function") {
      window.notifyLiveTrackInfo({
        active: true,
        source: "Spotify",
        title: trMeta.title,
        artist: artists,
      });
    }
    if (changed && sp.drawerTab === "lyrics") loadLyricsForCurrentSpotifyTrack(sp.currentTrack);
    if (changed && sp.drawerTab === "queue") loadSpotifyQueue();
  }

  async function pollLibrespotState() {
    if (sp.engineMode !== "librespot" || !sp.connected) return null;
    try {
      const r = await fetch("/api/spotify/librespot/status");
      if (!r.ok) return null;
      const st = await r.json();
      sp.librespotRunning = Boolean(st.running);
      sp.librespotAuth = Boolean(st.authenticated);
      sp.librespotRamMb = Number(st.ram_mb || 0);
      if (st.device_id) {
        sp.librespotDeviceId = st.device_id;
        sp.deviceId = st.device_id;
      }

      if (st.authenticated && st.player) {
        if (el("spNativePairBox")) el("spNativePairBox").hidden = true;
        const pl = st.player;
        sp.shuffle = Boolean(pl.shuffle);
        sp.repeatMode = pl.repeat_mode || "off";
        syncShuffleRepeatUI();

        if (
          typeof pl.volume === "number" &&
          el("spVolRange") &&
          !sp.djTransitionRunning &&
          Date.now() - (sp.lastVolDragTs || 0) > 2200 &&
          pl.volume !== sp.lastSentSoloistInt
        ) {
          sp.lastSentSoloistInt = pl.volume;
          const remoteUi =
            typeof window.auraSoloistIntToUi === "function"
              ? window.auraSoloistIntToUi(pl.volume)
              : pl.volume / 100;
          applySpotifyUiVolume(remoteUi, { uiOnly: true, fromPoll: true, skipSave: true });
        }

        const playing = Boolean(pl.playing);
        const underPauseGuard = Date.now() < (sp.pauseGuardUntil || 0);
        if (playing && !underPauseGuard && typeof stopAllAudioExcept === "function") {
          stopAllAudioExcept("spotifySdk");
        }
        setSpPlayIcons(underPauseGuard ? false : playing);

        if (pl.track) {
          sp.positionMs = Number(pl.track.position_ms || 0);
          sp.durationMs = Number(pl.track.duration_ms || 0);
          sp.lastSyncTs = Date.now();
          if (pl.track.bitrate) sp.librespotBitrate = Number(pl.track.bitrate);
          if (pl.track.codec) sp.librespotCodec = pl.track.codec;
          applySpotifyTrackMetadata(pl.track);
        }
        updateSpProgressUI();
        highlightActiveRow();
      }
      syncEngineStatusUI();
      return st;
    } catch (_) {
      return null;
    }
  }

  function ensureLibrespotPolling() {
    if (sp.librespotPollTimer) {
      clearInterval(sp.librespotPollTimer);
      sp.librespotPollTimer = null;
    }
    if (sp.engineMode === "librespot" && sp.connected) {
      sp.librespotPollTimer = setInterval(() => {
        if (document.hidden && !sp.isPlaying) return;
        pollLibrespotState();
      }, 1350);
    }
  }

  function showSoloistSetupStep(st) {
    const box = el("spNativePairBox");
    const keyStep = el("spSoloistKeyStep");
    const pairStep = el("spSoloistPairStep");
    const errEl = el("spSoloistErrText");
    if (!box) return;
    box.hidden = false;
    const hasKey = Boolean(st && st.has_api_key);
    if (keyStep) keyStep.hidden = hasKey;
    if (pairStep) pairStep.hidden = !hasKey;
    if (errEl) {
      const errMsg = (st && st.error) ? String(st.error) : "";
      errEl.hidden = !errMsg;
      errEl.textContent = errMsg;
    }
  }

  async function finishSoloistActivation(authSt, resumeSnap, interactive = false, wasPlayingOnWebSdk = false) {
    if (sp.librespotPairTimer) {
      clearInterval(sp.librespotPairTimer);
      sp.librespotPairTimer = null;
    }
    if (el("spNativePairBox")) el("spNativePairBox").hidden = true;
    localStorage.setItem("aura_sp_engine", "librespot");
    sp.engineMode = "librespot";
    sp.librespotRunning = true;
    sp.librespotAuth = true;
    sp.librespotRamMb = Number(authSt.ram_mb || sp.librespotRamMb || 24);
    sp.librespotDeviceId = authSt.device_id || sp.librespotDeviceId;
    sp.deviceId = sp.librespotDeviceId;

    // Unload Web Playback SDK instance so WebView2 frees RAM
    if (sp.player) {
      try { sp.player.disconnect(); } catch (_) {}
      sp.player = null;
      sp.sdkReady = false;
    }

    const savedVol = localStorage.getItem("aura_sp_vol");
    if (authSt.player && typeof authSt.player.volume === "number" && !wasPlayingOnWebSdk && savedVol === null) {
      sp.lastSentSoloistInt = authSt.player.volume;
      const remoteUi =
        typeof window.auraSoloistIntToUi === "function"
          ? window.auraSoloistIntToUi(authSt.player.volume)
          : authSt.player.volume / 100;
      applySpotifyUiVolume(remoteUi, { uiOnly: true, fromPoll: true, skipSave: true });
    } else if (savedVol !== null) {
      const parsedVol = Math.max(0, Math.min(1, Number(savedVol)));
      applySpotifyUiVolume(parsedVol, { uiOnly: true, skipSave: true });
      if (!authSt.player || !authSt.player.playing) {
        await setSpotifyVolumeNorm(parsedVol, true);
      }
    } else {
      syncSpotifyVolumeUI(sp.volUi, sp.volMuted);
    }

    ensureLibrespotPolling();
    await pollLibrespotState();
    syncEngineStatusUI();

    // Only hand off track/position when actively switching FROM Web SDK TO Soloist!
    if (wasPlayingOnWebSdk && resumeSnap && resumeSnap.uri && resumeSnap.isPlaying) {
      await fetch("/api/spotify/librespot/play", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ uris: [resumeSnap.uri] }),
      }).catch(() => {});
      if (resumeSnap.positionSec > 2) {
        setTimeout(() => seekSpotifyToMs(resumeSnap.positionSec * 1000), 450);
      }
      setTimeout(pollLibrespotState, 350);
    }

    if (interactive) {
      showToast(`Spotify Soloist Lossless 24-bit activat (${sp.librespotRamMb} MB RAM)! Redare WASAPI oficială.`);
    }
    if (el("spDevicesMenu") && !el("spDevicesMenu").hidden) {
      refreshDevicesMenu();
    }
  }

  function startSoloistPairWatch(resumeSnap) {
    if (sp.librespotPairTimer) clearInterval(sp.librespotPairTimer);
    let tries = 0;
    sp.librespotPairTimer = setInterval(async () => {
      tries++;
      const pollRes = await fetch("/api/spotify/librespot/status").then((x) => x.json()).catch(() => null);
      if (pollRes && pollRes.authenticated) {
        const wasOnWebSdk = Boolean(sp.player && sp.isPlaying);
        await finishSoloistActivation(pollRes, resumeSnap, true, wasOnWebSdk);
      } else if (pollRes && pollRes.error && el("spSoloistErrText")) {
        el("spSoloistErrText").hidden = false;
        el("spSoloistErrText").textContent = pollRes.error;
      }
      if (tries > 180) {
        clearInterval(sp.librespotPairTimer);
        sp.librespotPairTimer = null;
      }
    }, 1400);
  }

  async function activateNative320Engine(interactive = true) {
    if (isUsingNative320() && sp.librespotRunning) {
      await pollLibrespotState();
      syncEngineStatusUI();
      return true;
    }
    const wasPlayingOnWebSdk = Boolean(sp.player && sp.isPlaying);
    const resumeSnap = wasPlayingOnWebSdk && window.getActiveSpotifyLiveTrack ? window.getActiveSpotifyLiveTrack() : null;
    try {
      const r = await fetch("/api/spotify/librespot/start", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ open_browser: false }),
      });
      const st = await r.json();
      if (!r.ok) throw new Error(st.detail || "Nu s-a putut porni Spotify Soloist.");

      sp.librespotRunning = Boolean(st.running);
      sp.librespotAuth = Boolean(st.authenticated);
      sp.librespotRamMb = Number(st.ram_mb || 0);
      sp.librespotDeviceId = st.device_id || "";

      if (st.authenticated) {
        await finishSoloistActivation(st, resumeSnap, interactive, wasPlayingOnWebSdk);
        return true;
      }

      // Not paired yet -> keep Web SDK active so playback NEVER fails or loops while user pairs!
      sp.engineMode = "websdk";
      initSpotifyWebPlaybackSdk();
      syncEngineStatusUI();

      if (interactive) {
        showSoloistSetupStep(st);
        if (st.has_api_key && st.running) {
          startSoloistPairWatch(resumeSnap);
          showToast("Soloist a pornit! Selectează o dată 'Aura Lossless 24-bit' din Spotify pe telefon sau open.spotify.com.");
        } else if (!st.has_api_key && el("inpSpSoloistKey")) {
          setTimeout(() => el("inpSpSoloistKey").focus(), 60);
        }
      } else {
        // Silent boot check had no active paired session -> keep Soloist stopped so 0 extra RAM
        if (st.running) {
          await fetch("/api/spotify/librespot/stop", { method: "POST" }).catch(() => {});
          sp.librespotRunning = false;
        }
      }
      return false;
    } catch (err) {
      sp.engineMode = "websdk";
      initSpotifyWebPlaybackSdk();
      syncEngineStatusUI();
      if (interactive) showToast(err.message || "Eroare la pornirea Spotify Soloist.");
      return false;
    }
  }

  async function saveSoloistApiKeyFromUI() {
    const inp = el("inpSpSoloistKey");
    const btn = el("btnSaveSoloistKey");
    if (!inp) return;
    const keyVal = inp.value.trim();
    if (keyVal.length < 12) {
      showToast("Lipește cheia completă generată în Spotify Soloist Dashboard.");
      inp.focus();
      return;
    }
    const resumeSnap = window.getActiveSpotifyLiveTrack ? window.getActiveSpotifyLiveTrack() : null;
    if (btn) { btn.disabled = true; btn.textContent = "..."; }
    try {
      const r = await fetch("/api/spotify/librespot/api-key", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ api_key: keyVal }),
      });
      const st = await r.json();
      if (!r.ok) throw new Error(st.detail || "Cheie Soloist invalidă.");
      inp.value = "";
      if (st.authenticated) {
        await finishSoloistActivation(st, resumeSnap, true);
      } else {
        showSoloistSetupStep(st);
        startSoloistPairWatch(resumeSnap);
        showToast("Cheie salvată! Selectează acum 'Aura Lossless 24-bit' în Spotify (telefon sau web) o singură dată.");
      }
    } catch (err) {
      if (el("spSoloistErrText")) {
        el("spSoloistErrText").hidden = false;
        el("spSoloistErrText").textContent = err.message;
      }
      showToast(err.message);
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = "Salvează"; }
    }
  }

  async function switchToWebSdkEngine() {
    if (sp.librespotPairTimer) {
      clearInterval(sp.librespotPairTimer);
      sp.librespotPairTimer = null;
    }
    if (sp.librespotPollTimer) {
      clearInterval(sp.librespotPollTimer);
      sp.librespotPollTimer = null;
    }
    if (el("spNativePairBox")) el("spNativePairBox").hidden = true;
    localStorage.setItem("aura_sp_engine", "websdk");
    sp.engineMode = "websdk";
    sp.librespotAuth = false;
    sp.librespotRunning = false;
    sp.activeDeviceName = "Aura Music";
    await fetch("/api/spotify/librespot/stop", { method: "POST" }).catch(() => {});
    initSpotifyWebPlaybackSdk();
    syncEngineStatusUI();
    showToast("Comutat pe Web Playback SDK (256 kbps AAC). Motorul nativ a fost oprit.");
    if (el("spDevicesMenu") && !el("spDevicesMenu").hidden) {
      refreshDevicesMenu();
    }
  }

  async function refreshDevicesMenu() {
    syncEngineStatusUI();
    const list = el("spDevicesList");
    list.innerHTML = `<div style="padding:8px;font-size:0.74rem;color:var(--txt-secondary)">Se caută dispozitive...</div>`;
    try {
      const r = await fetch("/api/spotify/devices");
      const d = await r.json();
      const devs = d.devices || [];
      list.innerHTML = "";
      if (!devs.length) {
        list.innerHTML = `<div style="padding:8px;font-size:0.74rem;color:var(--txt-secondary)">Niciun dispozitiv extern găsit.</div>`;
        return;
      }
      for (const dev of devs) {
        const b = document.createElement("button");
        b.type = "button";
        const isCurrent = Boolean(dev.is_active || (sp.deviceId && dev.id === sp.deviceId));
        b.className = `sp-dev-item ${isCurrent ? "active" : ""}`;
        b.innerHTML = `<span></span><small>${dev.type || ""}</small>`;
        b.querySelector("span").textContent = dev.name || "Spotify Device";
        b.onclick = async () => {
          if (dev.name === "Aura Lossless 24-bit" || (sp.librespotDeviceId && dev.id === sp.librespotDeviceId)) {
            await activateNative320Engine(true);
            el("spDevicesMenu").hidden = true;
            return;
          }
          sp.deviceId = dev.id;
          sp.activeDeviceName = dev.name || "Spotify";
          el("spDevicesMenu").hidden = true;
          syncEngineStatusUI();
          await fetch("/api/spotify/transfer", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ device_id: dev.id, play: sp.isPlaying }),
          });
          showToast(`Redare mutată pe: ${dev.name}`);
        };
        list.appendChild(b);
      }
    } catch (_) {
      list.innerHTML = `<div style="padding:8px;font-size:0.74rem;color:#f87171">Nu s-au putut încărca dispozitivele.</div>`;
    }
  }

  function updateSpProgressUI() {
    if (!sp.durationMs) {
      if (!document.hidden) {
        el("spCurTime").textContent = "0:00";
        el("spDurTime").textContent = "0:00";
        el("spSeekRange").value = 0;
      }
      return;
    }
    const cur = sp.isPlaying
      ? Math.min(sp.durationMs, sp.positionMs + (Date.now() - sp.lastSyncTs))
      : sp.positionMs;
    if (!document.hidden) {
      el("spCurTime").textContent = formatDuration(cur / 1000);
      el("spDurTime").textContent = formatDuration(sp.durationMs / 1000);
      el("spSeekRange").value = ((cur / sp.durationMs) * 100).toFixed(2);
      updateSpLyricsHighlight(cur / 1000);
    }

    // Spotify Live DJ Auto-Fade Transition when Mix mode is enabled
    if (
      sp.djMix &&
      sp.djFadeSec > 0 &&
      sp.isPlaying &&
      (isUsingNative320() || sp.player) &&
      !sp.djTransitionRunning &&
      sp.repeatMode !== "track" &&
      sp.durationMs > (sp.djFadeSec + 8) * 1000 &&
      sp.durationMs - cur <= sp.djFadeSec * 1000
    ) {
      runSpotifyDjAutoFade();
    }
  }

  async function runSpotifyDjAutoFade() {
    if (sp.djTransitionRunning || (!isUsingNative320() && !sp.player)) return;
    sp.djTransitionRunning = true;
    const targetVol = sp.volMuted ? 0 : sp.volUi;
    const fadeOutMs = Math.max(1500, Math.round(sp.djFadeSec * 650));
    const steps = 14;
    try {
      if (targetVol > 0.004) {
        for (let i = 1; i <= steps; i++) {
          if (!sp.djMix || !sp.isPlaying) break;
          const p = i / steps;
          const v = Math.max(0.03, Math.cos(p * Math.PI * 0.5) * targetVol);
          await setSpotifyVolumeNorm(v, true);
          await new Promise((res) => setTimeout(res, Math.round(fadeOutMs / steps)));
        }
      }
      if (sp.djMix && sp.isPlaying) {
        if (isUsingNative320()) await sendLibrespotCmd("next");
        else if (sp.player) await sp.player.nextTrack().catch(() => {});
        if (targetVol > 0.004) {
          await new Promise((res) => setTimeout(res, 260));
          for (let i = 1; i <= 10; i++) {
            const p = i / 10;
            const v = Math.min(targetVol, Math.sin(p * Math.PI * 0.5) * targetVol);
            await setSpotifyVolumeNorm(v, true);
            await new Promise((res) => setTimeout(res, 110));
          }
        }
      }
    } finally {
      await setSpotifyVolumeNorm(sp.volMuted ? 0 : sp.volUi, true);
      setTimeout(() => { sp.djTransitionRunning = false; }, 3500);
    }
  }

  async function analyzeSpotifyDjTracks(tracks) {
    const missing = (tracks || []).filter((t) => t.id && !sp.djMeta[t.id]);
    if (!missing.length) return;
    try {
      const r = await fetch("/api/dj/analyze-spotify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tracks: missing.slice(0, 50).map((t) => ({ id: t.id, artist: t.artist, title: t.title })) }),
      });
      const d = await r.json();
      Object.assign(sp.djMeta, d.dj || {});
      renderSpTrackTable(sp.allTracks, sp._lastRenderOpts || {}, false);
    } catch (_) {}
  }

  function syncProgressTicker() {
    const needTick = sp.isPlaying && (!document.hidden || sp.djMix);
    if (needTick && !sp.progressTimer) {
      sp.progressTimer = setInterval(updateSpProgressUI, document.hidden ? 950 : 450);
    } else if (!needTick && sp.progressTimer) {
      clearInterval(sp.progressTimer);
      sp.progressTimer = null;
    }
  }

  function ensureProgressTicker() {
    syncProgressTicker();
  }

  function syncNowPlayingLikeButton(isLiked) {
    const btn = el("btnSpNowLike");
    if (!btn) return;
    btn.classList.toggle("liked", Boolean(isLiked));
    btn.innerHTML = isLiked ? SVG_HEART_ON : SVG_HEART_OFF;
    btn.title = isLiked ? "Elimină din Melodii Apreciate pe Spotify" : "Salvează melodia la Melodii Apreciate în Spotify";
  }

  function syncTrackLikeStateEverywhere(trackId, isLiked) {
    if (!trackId) return;
    if (isLiked) sp.likedIds.add(trackId);
    else sp.likedIds.delete(trackId);

    for (const t of sp.allTracks) {
      if (t.id === trackId) t.liked = isLiked;
    }
    for (const t of sp.currentTracks) {
      if (t.id === trackId) t.liked = isLiked;
    }
    document.querySelectorAll(`#spTracksContainer .sp-track-row[data-tid="${CSS.escape(trackId)}"] .sp-like-btn`).forEach((b) => {
      b.classList.toggle("liked", isLiked);
      b.innerHTML = isLiked ? SVG_HEART_ON : SVG_HEART_OFF;
    });
    if (sp.currentTrack && sp.currentTrack.id === trackId) {
      sp.currentTrack.liked = isLiked;
      syncNowPlayingLikeButton(isLiked);
    }
  }

  function highlightActiveRow() {
    const curUri = sp.currentTrack ? sp.currentTrack.uri : "";
    document.querySelectorAll("#spTracksContainer .sp-track-row").forEach((r) => {
      const isAct = Boolean(curUri && r.dataset.uri === curUri);
      r.classList.toggle("playing", isAct);
      const idxEl = r.querySelector(".sp-tr-idx");
      if (idxEl) {
        idxEl.textContent = isAct && sp.isPlaying ? "▶" : (r.dataset.rownum || "");
      }
    });
  }

  function initSpotifyWebPlaybackSdk() {
    if (sp.engineMode === "librespot" && sp.librespotAuth) return;
    if (sp.player || !sp.connected) return;
    if (sp.user && !sp.user.is_premium) {
      el("spDeviceStatus").textContent = "Cont Free (Fără SDK)";
      return;
    }

    const createPlayer = () => {
      if (sp.player || !window.Spotify || !window.Spotify.Player) return;
      if (sp.engineMode === "librespot" && sp.librespotAuth) return;
      el("spDeviceStatus").textContent = "Se conectează SDK...";

      sp.player = new window.Spotify.Player({
        name: "Aura Music",
        getOAuthToken: async (cb) => {
          try {
            const r = await fetch("/api/spotify/token");
            const d = await r.json();
            if (r.ok && d.access_token) cb(d.access_token);
          } catch (_) {}
        },
        volume:
          typeof window.auraVolUiToGain === "function"
            ? window.auraVolUiToGain(sp.volMuted ? 0 : sp.volUi)
            : Number(el("spVolRange").value || 0.85),
      });

      sp.player.addListener("ready", ({ device_id }) => {
        sp.deviceId = device_id;
        sp.sdkReady = true;
        syncEngineStatusUI();
        sp.transferPromise = fetch("/api/spotify/transfer", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ device_id, play: false }),
        })
          .then(() => new Promise((r) => setTimeout(r, 220)))
          .catch(() => {})
          .finally(() => {
            sp.transferPromise = null;
          });
        while (sp.readyWaiters.length) {
          const resolveWaiter = sp.readyWaiters.shift();
          try { resolveWaiter(device_id); } catch (_) {}
        }
      });

      sp.player.addListener("not_ready", () => {
        sp.sdkReady = false;
        el("spDeviceStatus").textContent = "Dispozitiv offline";
      });

      sp.player.addListener("initialization_error", ({ message }) => {
        el("spDeviceStatus").textContent = "DRM/SDK indisponibil";
        console.warn("Spotify SDK init error:", message);
      });

      sp.player.addListener("authentication_error", ({ message }) => {
        el("spDeviceStatus").textContent = "Reautentifică contul";
        console.warn("Spotify SDK auth error:", message);
      });

      sp.player.addListener("account_error", () => {
        el("spDeviceStatus").textContent = "Necesită Spotify Premium";
        if (el("spFreeAccountWarn")) el("spFreeAccountWarn").hidden = false;
      });

      sp.player.addListener("player_state_changed", (st) => {
        if (!st) return;
        const tr = st.track_window && st.track_window.current_track;
        sp.positionMs = st.position || 0;
        sp.durationMs = st.duration || (tr ? tr.duration_ms : 0) || 0;
        sp.lastSyncTs = Date.now();
        sp.shuffle = Boolean(st.shuffle);
        sp.repeatMode = st.repeat_mode === 2 ? "track" : (st.repeat_mode === 1 ? "context" : "off");
        syncShuffleRepeatUI();

        const playing = !st.paused;
        if (playing && typeof stopAllAudioExcept === "function") {
          stopAllAudioExcept("spotifySdk");
        }
        setSpPlayIcons(playing);

        if (tr) {
          const imgs = (tr.album && tr.album.images) || [];
          const cov = imgs[0] ? imgs[0].url : "";
          const artistsMeta = (tr.artists || [])
            .map((a) => {
              const aUri = String((a && a.uri) || "");
              const aId = aUri.includes(":artist:") ? aUri.split(":").pop() : "";
              return { id: aId, name: String((a && a.name) || "").trim() };
            })
            .filter((a) => a.name);
          const artists = artistsMeta.map((a) => a.name).join(", ");
          applySpotifyTrackMetadata({
            id: tr.id,
            uri: tr.uri,
            title: tr.name,
            artist: artists,
            artists: artistsMeta,
            album: (tr.album && tr.album.name) || "",
            cover: cov,
            duration: Math.round((tr.duration_ms || 0) / 1000),
            source_url: tr.id ? `https://open.spotify.com/track/${tr.id}` : "",
          });
        }
        updateSpProgressUI();
        highlightActiveRow();
      });

      sp.player.connect();
      ensureProgressTicker();
    };

    if (window.Spotify && window.Spotify.Player) {
      createPlayer();
      return;
    }

    window.onSpotifyWebPlaybackSDKReady = createPlayer;
    if (!sp.sdkLoaded) {
      sp.sdkLoaded = true;
      const sc = document.createElement("script");
      sc.src = "https://sdk.scdn.co/spotify-player.js";
      sc.async = true;
      document.body.appendChild(sc);
    }
  }

  function waitForSpotifySdkDevice(timeoutMs = 7000) {
    if (sp.sdkReady && sp.deviceId) {
      return sp.transferPromise ? sp.transferPromise.then(() => sp.deviceId) : Promise.resolve(sp.deviceId);
    }
    initSpotifyWebPlaybackSdk();
    return new Promise((resolve) => {
      let settled = false;
      const timer = setTimeout(() => {
        if (!settled) {
          settled = true;
          resolve(sp.deviceId || "");
        }
      }, timeoutMs);
      sp.readyWaiters.push((devId) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (sp.transferPromise) {
          sp.transferPromise.then(() => resolve(devId));
        } else {
          resolve(devId);
        }
      });
    });
  }

  async function playSpotifyTracks({ uris = [], contextUri = "", offsetUri = "" } = {}) {
    sp.pauseGuardUntil = 0;
    if (typeof stopAllAudioExcept === "function") stopAllAudioExcept("spotifySdk");

    // Fast path: 320 kbps Native Low-RAM Engine (go-librespot WASAPI)
    if (isUsingNative320()) {
      try {
        const r = await fetch("/api/spotify/librespot/play", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            device_id: sp.librespotDeviceId || "",
            uris,
            context_uri: contextUri,
            offset_uri: offsetUri,
          }),
        });
        const d = await r.json();
        if (!r.ok) throw new Error(d.detail || "Nu s-a putut porni redarea 320k Native.");
        setSpPlayIcons(true);
        setTimeout(pollLibrespotState, 220);
        setTimeout(pollLibrespotState, 750);
        if (sp.drawerTab === "queue") {
          setTimeout(() => loadSpotifyQueue(true), 550);
          setTimeout(() => loadSpotifyQueue(true), 1350);
        }
      } catch (err) {
        showToast(err.message);
      }
      return;
    }

    // If user clicked a song before Web Playback SDK finished registering device_id, wait seamlessly!
    if ((!sp.sdkReady || !sp.deviceId) && (!sp.user || sp.user.is_premium)) {
      el("spDeviceStatus").textContent = "Pornire SDK...";
      await waitForSpotifySdkDevice(7000);
    } else if (sp.transferPromise) {
      await sp.transferPromise;
    }

    if (sp.player && typeof sp.player.activateElement === "function") {
      try { await sp.player.activateElement(); } catch (_) {}
    }

    const sendPlayReq = async (devId) => {
      const res = await fetch("/api/spotify/play", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          device_id: devId || "",
          uris,
          context_uri: contextUri,
          offset_uri: offsetUri,
        }),
      });
      const d = await res.json();
      if (!res.ok) throw new Error(d.detail || "Nu s-a putut porni redarea pe Spotify.");
      return d;
    };

    try {
      try {
        await sendPlayReq(sp.deviceId);
      } catch (firstErr) {
        const msg = String(firstErr && firstErr.message ? firstErr.message : "");
        if ((msg.includes("404") || msg.includes("No active device")) && sp.deviceId) {
          // Spotify Cloud hasn't finished registering the new device_id yet — transfer & retry once!
          await fetch("/api/spotify/transfer", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ device_id: sp.deviceId, play: false }),
          }).catch(() => {});
          await new Promise((r) => setTimeout(r, 480));
          await sendPlayReq(sp.deviceId);
        } else {
          throw firstErr;
        }
      }
      setSpPlayIcons(true);
      if (sp.drawerTab === "queue") {
        setTimeout(() => loadSpotifyQueue(true), 600);
        setTimeout(() => loadSpotifyQueue(true), 1400);
      }
    } catch (err) {
      showToast(err.message);
    }
  }

  function sendSingleSpotifyTrackToConverter(tr) {
    if (!tr || !tr.source_url) return;
    if (window.AuraAchievements) window.AuraAchievements.track("spotify_to_converter");
    el("urlInput").value = tr.source_url;
    updatePlatformBadge(tr.source_url);
    switchView("studio");
    handleAnalyze(tr.source_url);
  }

  function buildSpTrackFragment(tracks, startIdx, endIdx, opts = {}) {
    const { contextUri = "", allowPlayContext = false } = opts;
    const frag = document.createDocumentFragment();
    for (let idx = startIdx; idx < endIdx; idx++) {
      const tr = tracks[idx];
      const dj = sp.djMeta[tr.id] || {};
      const row = document.createElement("div");
      row.className = `sp-track-row ${sp.djMix ? "dj-mode" : ""}`;
      row.dataset.uri = tr.uri || "";
      row.dataset.tid = tr.id || "";
      row.dataset.rownum = String(idx + 1);
      const isRowLiked = Boolean(tr.liked || (tr.id && sp.likedIds.has(tr.id)));
      const djCols = sp.djMix
        ? `<span class="dj-bpm-cell">${dj.bpm || "..."}</span><span>${
            dj.camelot
              ? `<span class="dj-camelot-badge" style="background:${dj.color || "#6ee7b7"}">${dj.camelot}</span>`
              : `<span class="dj-bpm-cell">—</span>`
          }</span>`
        : "";
      row.innerHTML = `
        <span class="sp-tr-idx">${idx + 1}</span>
        <img class="sp-tr-img" src="${resolveCoverSrc(tr.cover_small || tr.thumbnail)}" alt="" loading="lazy" decoding="async" />
        <div style="min-width:0">
          <div class="sp-tr-title"></div>
          <div class="sp-tr-artist"></div>
        </div>
        ${djCols}
        <div class="sp-tr-album hide-sm"></div>
        <div class="sp-tr-actions">
          <button type="button" class="icon-btn sp-like-btn ${isRowLiked ? "liked" : ""}" title="Apreciază pe Spotify">${isRowLiked ? SVG_HEART_ON : SVG_HEART_OFF}</button>
          <button type="button" class="icon-btn sp-q-btn" title="Adaugă în coada Spotify">${SVG_QUEUE_ADD}</button>
          <button type="button" class="icon-btn sp-dl-btn" title="Deschide în Convertor">${SVG_CONV_SLIDERS}</button>
          <span class="tr-dur tnum">${formatDuration(tr.duration)}</span>
        </div>
      `;
      row.querySelector(".sp-tr-title").textContent = tr.title;
      row.querySelector(".sp-tr-artist").textContent = tr.artist;
      row.querySelector(".sp-tr-album").textContent = tr.album || "";

      row.onclick = (e) => {
        if (e.target.closest("button")) return;
        if (allowPlayContext && contextUri) {
          playSpotifyTracks({ contextUri, offsetUri: tr.uri });
        } else {
          const queueUris = sp.currentTracks.slice(idx, idx + 50).map((x) => x.uri).filter(Boolean);
          playSpotifyTracks({ uris: queueUris });
        }
      };

      const likeBtn = row.querySelector(".sp-like-btn");
      likeBtn.onclick = async (e) => {
        e.stopPropagation();
        const nextLike = !likeBtn.classList.contains("liked");
        if (window.AuraFX) window.AuraFX.like(likeBtn, nextLike);
        try {
          const r = await fetch("/api/spotify/like", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ track_id: tr.id, like: nextLike }),
          });
          if (r.ok) {
            syncTrackLikeStateEverywhere(tr.id, nextLike);
            showToast(nextLike ? "Adăugat la Melodii Apreciate pe Spotify!" : "Eliminat din Melodii Apreciate.");
          }
        } catch (_) {}
      };

      const qBtn = row.querySelector(".sp-q-btn");
      qBtn.onclick = async (e) => {
        e.stopPropagation();
        if (window.AuraFX) window.AuraFX.magic(qBtn, "#38bdf8");
        try {
          if (isUsingNative320()) {
            const qRes = await sendLibrespotCmd("add_to_queue", tr.uri);
            const qJson = qRes ? await qRes.json().catch(() => null) : null;
            if (qRes && qRes.ok && qJson && qJson.ok) {
              showToast(`Adăugat în coadă: ${tr.title}`);
              if (sp.drawerTab === "queue") {
                setTimeout(() => loadSpotifyQueue(true), 280);
                setTimeout(() => loadSpotifyQueue(true), 950);
              }
              return;
            }
          }
          const r = await fetch("/api/spotify/queue/add", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ uri: tr.uri, device_id: sp.deviceId || "" }),
          });
          if (r.ok) {
            showToast(`Adăugat în coadă: ${tr.title}`);
            if (sp.drawerTab === "queue") {
              setTimeout(() => loadSpotifyQueue(true), 300);
              setTimeout(() => loadSpotifyQueue(true), 950);
            }
          } else {
            showToast("Pornește mai întâi o melodie ca să poți adăuga în coadă.");
          }
        } catch (_) {
          showToast("Nu s-a putut adăuga melodia în coadă.");
        }
      };

      row.querySelector(".sp-dl-btn").onclick = (e) => {
        e.stopPropagation();
        sendSingleSpotifyTrackToConverter(tr);
      };

      frag.appendChild(row);

      if (sp.djMix && idx < tracks.length - 1) {
        const autoRow = document.createElement("div");
        autoRow.className = "dj-auto-row";
        const modeTxt = sp.djFadeSec === 0 ? "Direct" : `Auto • ${sp.djFadeSec}s`;
        autoRow.innerHTML = `<button type="button" class="dj-auto-pill" title="Click pentru a schimba tranziția DJ"><span class="dj-auto-icon">✦</span><span>${modeTxt}</span></button>`;
        autoRow.querySelector("button").onclick = () => {
          const seq = [5, 3, 8, 0];
          sp.djFadeSec = seq[(seq.indexOf(sp.djFadeSec) + 1) % seq.length];
          renderSpTrackTable(sp.currentTracks, sp._lastRenderOpts || {});
          showToast(sp.djFadeSec ? `Tranziție DJ Auto: ${sp.djFadeSec}s` : "Tranziție DJ: Direct (fără fade)");
        };
        frag.appendChild(autoRow);
      }
    }
    return frag;
  }

  function appendNextSpTrackBatch() {
    if (!sp.currentTracks.length || sp.renderOffset >= sp.currentTracks.length) return;
    const wrap = el("spTracksContainer");
    if (!wrap) return;
    const nextEnd = Math.min(sp.currentTracks.length, sp.renderOffset + sp.renderBatchSize);
    const frag = buildSpTrackFragment(sp.currentTracks, sp.renderOffset, nextEnd, sp._lastRenderOpts || {});
    sp.renderOffset = nextEnd;
    wrap.appendChild(frag);
    highlightActiveRow();
  }

  function renderSpTrackTable(tracks, opts = {}, updateMaster = true) {
    sp._lastRenderOpts = opts;
    if (updateMaster) {
      sp.allTracks = tracks || [];
    }
    const q = (el("spFilterInput") ? el("spFilterInput").value : "").trim().toLowerCase();
    const baseList = updateMaster ? sp.allTracks : (tracks || sp.allTracks);
    sp.currentTracks = q
      ? baseList.filter((t) => `${t.title || ""} ${t.artist || ""} ${t.album || ""}`.toLowerCase().includes(q))
      : baseList;
    sp.renderOffset = 0;
    const wrap = el("spTracksContainer");
    const mainSc = el("spMainScroll");
    wrap.innerHTML = "";
    wrap.scrollTop = 0;
    if (updateMaster && mainSc) mainSc.scrollTop = 0;
    if (!sp.currentTracks.length) {
      wrap.innerHTML = `<div class="empty-box">${q ? "Nicio melodie găsită pentru filtrul introdus." : "Nu există melodii în această listă."}</div>`;
      return;
    }

    if (sp.djMix) {
      const head = document.createElement("div");
      head.className = "sp-track-head-dj";
      head.innerHTML = `<span>#</span><span></span><span>Titlu</span><span>BPM</span><span>Key</span><span>Album</span><span></span>`;
      wrap.appendChild(head);
    }

    appendNextSpTrackBatch();
    if (mainSc && sp.renderOffset < sp.currentTracks.length && mainSc.scrollHeight <= mainSc.clientHeight + 120) {
      appendNextSpTrackBatch();
    }
    if (sp.djMix) analyzeSpotifyDjTracks(sp.currentTracks);
  }

  function setActiveSpNav(tabKey) {
    sp.activeTab = tabKey;
    const isStats = tabKey === "stats";
    if (el("spFilterInput")) el("spFilterInput").value = "";
    el("btnSpTabHome").classList.toggle("active", tabKey === "home");
    el("btnSpTabLiked").classList.toggle("active", tabKey === "liked");
    el("btnSpTabSearch").classList.toggle("active", tabKey === "search");
    if (el("btnSpTabStats")) el("btnSpTabStats").classList.toggle("active", isStats);
    el("spSearchForm").hidden = tabKey !== "search";
    if (el("spContentHero")) el("spContentHero").hidden = isStats;
    if (el("spTrackTableCard")) el("spTrackTableCard").hidden = isStats;
    if (el("spStatsWorkspace")) el("spStatsWorkspace").hidden = !isStats;
    if (el("spCardsToolbar")) el("spCardsToolbar").hidden = true;
    el("spSearchCards").hidden = true;
    el("spLoadMoreRow").hidden = true;
    sp.artistDiscog = { artistId: "", nextOffset: 8, hasMore: false, loading: false };
    document.querySelectorAll("#spPlaylistsList .sp-pl-row").forEach((r) => {
      r.classList.toggle("active", `playlist:${r.dataset.plid}` === tabKey);
    });
  }

  window.AuraSpotifyBridge = {
    setActiveNav: setActiveSpNav,
    playTracks(uris, initialMeta = null) {
      if (initialMeta && initialMeta.title) {
        applySpotifyTrackMetadata(initialMeta);
      }
      if (Array.isArray(uris) && uris.length) {
        return playSpotifyTracks({ uris: uris.filter(Boolean).slice(0, 50) });
      }
    },
    openArtist(artistId) {
      if (artistId) return loadSpArtist(artistId);
    },
    sendTrackToConverter(tr) {
      if (tr) sendSingleSpotifyTrackToConverter(tr);
    },
  };

  async function loadSpHome() {
    setActiveSpNav("home");
    sp.currentCollectionObj = null;
    el("btnSpSendToConverter").hidden = true;
    el("spHeroType").textContent = "SPOTIFY LIVE";
    el("spHeroTitle").textContent = "Acasă & Ascultate Recent";
    el("spHeroSub").textContent = "Piesele tale recente și topul ultimelor săptămâni";
    el("spTracksContainer").innerHTML = `<div class="empty-box">Se încarcă melodiile recente...</div>`;
    try {
      const r = await fetch("/api/spotify/home");
      const d = await r.json();
      if (!r.ok) throw new Error(d.detail || "Eroare la încărcare.");
      const merged = [...(d.recent || []), ...(d.top || []).filter((t) => !(d.recent || []).some((x) => x.id === t.id))];
      if (merged[0]) el("spHeroCover").src = resolveCoverSrc(merged[0].thumbnail);
      renderSpTrackTable(merged);
    } catch (err) {
      el("spTracksContainer").innerHTML = `<div class="empty-box">${err.message}</div>`;
    }
  }

  async function loadSpLiked(append = false) {
    if (!append) {
      setActiveSpNav("liked");
      sp.likedOffset = 0;
      sp.currentTracks = [];
      el("spTracksContainer").innerHTML = `<div class="empty-box">Se încarcă Melodiile Apreciate...</div>`;
    }
    el("spHeroType").textContent = "BIBLIOTECA TA";
    el("spHeroTitle").textContent = "Melodii Apreciate";
    try {
      const r = await fetch(`/api/spotify/liked?offset=${sp.likedOffset}&limit=50`);
      const d = await r.json();
      if (!r.ok) throw new Error(d.detail || "Eroare la încărcare.");
      const combined = append ? [...sp.currentTracks, ...(d.tracks || [])] : (d.tracks || []);
      combined.forEach((t) => { if (t && t.id) sp.likedIds.add(t.id); });
      sp.likedOffset = combined.length;
      sp.likedHasMore = Boolean(d.has_more);
      el("spHeroSub").textContent = `${d.total} melodii apreciate • ${combined.length} încărcate`;
      if (combined[0]) el("spHeroCover").src = resolveCoverSrc(combined[0].thumbnail);
      sp.currentCollectionObj = {
        platform: "spotify",
        content_type: "playlist",
        id: "liked_songs",
        title: "Spotify Liked Songs",
        artist: (sp.user && sp.user.display_name) || "Spotify",
        thumbnail: combined[0] ? combined[0].thumbnail : "",
        cover_square: combined[0] ? combined[0].thumbnail : "",
        duration: combined.reduce((a, b) => a + (b.duration || 0), 0),
        audio_only: true,
        tracks: combined,
      };
      el("btnSpSendToConverter").hidden = !combined.length;
      el("btnSpLoadMoreLiked").textContent = "Încarcă mai multe melodii apreciate";
      el("spLoadMoreRow").hidden = !sp.likedHasMore;
      if (append && sp.renderOffset > 0) {
        sp.currentTracks = combined;
        appendNextSpTrackBatch();
        if (sp.djMix) analyzeSpotifyDjTracks(d.tracks || []);
      } else {
        renderSpTrackTable(combined);
      }
    } catch (err) {
      el("spTracksContainer").innerHTML = `<div class="empty-box">${err.message}</div>`;
    }
  }

  async function loadSpPlaylist(plId) {
    setActiveSpNav(`playlist:${plId}`);
    el("spTracksContainer").innerHTML = `<div class="empty-box">Se încarcă toate piesele din playlist...</div>`;
    try {
      const r = await fetch(`/api/spotify/playlist/${encodeURIComponent(plId)}`);
      const pl = await r.json();
      if (!r.ok) throw new Error(pl.detail || "Nu s-a putut încărca playlist-ul.");
      sp.currentCollectionObj = pl;
      el("spHeroType").textContent = "PLAYLIST SPOTIFY";
      el("spHeroTitle").textContent = pl.title;
      el("spHeroSub").textContent = `${pl.artist} • ${pl.tracks.length} piese • ${formatDuration(pl.duration)}`;
      el("spHeroCover").src = resolveCoverSrc(pl.thumbnail);
      el("btnSpSendToConverter").hidden = !pl.tracks.length;
      renderSpTrackTable(pl.tracks, { contextUri: pl.uri, allowPlayContext: true });
    } catch (err) {
      el("spTracksContainer").innerHTML = `<div class="empty-box">${err.message}</div>`;
    }
  }

  async function loadSpAlbum(albumId) {
    setActiveSpNav(`album:${albumId}`);
    el("spTracksContainer").innerHTML = `<div class="empty-box">Se încarcă albumul...</div>`;
    try {
      const r = await fetch(`/api/spotify/album/${encodeURIComponent(albumId)}`);
      const al = await r.json();
      if (!r.ok) throw new Error(al.detail || "Nu s-a putut încărca albumul.");
      sp.currentCollectionObj = al;
      el("spHeroType").textContent = "ALBUM SPOTIFY";
      el("spHeroTitle").textContent = al.title;
      el("spHeroSub").textContent = `${al.artist} • ${al.tracks.length} piese • ${formatDuration(al.duration)}`;
      el("spHeroCover").src = resolveCoverSrc(al.thumbnail);
      el("btnSpSendToConverter").hidden = !al.tracks.length;
      renderSpTrackTable(al.tracks, { contextUri: al.uri, allowPlayContext: true });
    } catch (err) {
      el("spTracksContainer").innerHTML = `<div class="empty-box">${err.message}</div>`;
    }
  }

  async function loadSpPlaylistsSidebar() {
    const wrap = el("spPlaylistsList");
    wrap.innerHTML = `<div class="empty-box" style="padding:14px;font-size:0.74rem">Se încarcă playlist-urile...</div>`;
    try {
      const r = await fetch("/api/spotify/playlists");
      const d = await r.json();
      sp.playlists = d.playlists || [];
      wrap.innerHTML = "";
      if (!sp.playlists.length) {
        wrap.innerHTML = `<div class="empty-box" style="padding:14px;font-size:0.74rem">Niciun playlist găsit.</div>`;
        return;
      }
      const frag = document.createDocumentFragment();
      for (const pl of sp.playlists) {
        const item = document.createElement("div");
        item.className = "sp-pl-row";
        item.dataset.plid = pl.id;
        item.innerHTML = `
          <img class="sp-pl-cov" src="${resolveCoverSrc(pl.cover_small || pl.thumbnail)}" alt="" loading="lazy" decoding="async" />
          <div style="min-width:0">
            <div class="sp-pl-name"></div>
            <div class="sp-pl-sub"></div>
          </div>
        `;
        item.querySelector(".sp-pl-name").textContent = pl.name;
        item.querySelector(".sp-pl-sub").textContent = `${pl.total_tracks} piese${pl.public ? "" : " • Privat"}`;
        item.onclick = () => loadSpPlaylist(pl.id);
        frag.appendChild(item);
      }
      wrap.appendChild(frag);
    } catch (_) {
      wrap.innerHTML = `<div class="empty-box" style="padding:14px;font-size:0.74rem">Nu s-au putut încărca playlist-urile.</div>`;
    }
  }

  function formatFollowersCount(n) {
    const num = Number(n || 0);
    if (!num || num <= 0) return "";
    if (num >= 1000000) return `${(num / 1000000).toFixed(1)}M urmăritori`;
    if (num >= 1000) return `${(num / 1000).toFixed(1)}K urmăritori`;
    return `${num} urmăritori`;
  }

  function renderSpCardsGrid() {
    const cardsWrap = el("spSearchCards");
    const toolbar = el("spCardsToolbar");
    if (!cardsWrap) return;

    const cd = sp.cardsData;
    const f = sp.cardsFilter || "all";
    const hasAny = cd.artists.length > 0 || cd.albums.length > 0 || cd.playlists.length > 0;

    const isArtistProfile = Boolean(sp.activeTab && sp.activeTab.startsWith("artist:"));

    if (toolbar) {
      toolbar.hidden = !hasAny;
      if (el("spTabCardArtists")) el("spTabCardArtists").hidden = !cd.showArtistsTab || cd.artists.length === 0;
      const plTabBtn = toolbar.querySelector('[data-spcf="playlists"]');
      if (plTabBtn) {
        plTabBtn.hidden = cd.playlists.length === 0 && isArtistProfile;
        plTabBtn.textContent = isArtistProfile ? "Playlist-uri Oficiale" : "Playlist-uri";
      }
      document.querySelectorAll("#spCardsFilterTabs .smt-btn").forEach((b) => {
        b.classList.toggle("active", b.dataset.spcf === f);
      });
      if (el("btnSpMorePlaylists")) {
        if (isArtistProfile) {
          // On Creator Profile: ONLY load more official releases published by this creator (never random fan playlists!)
          el("btnSpMorePlaylists").hidden = !sp.artistDiscog.hasMore;
          el("btnSpMorePlaylists").textContent = "+ Încarcă mai multe Lansări & Melodii";
        } else {
          el("btnSpMorePlaylists").hidden = !cd.query || !cd.hasMorePlaylists;
          el("btnSpMorePlaylists").textContent = "+ Încarcă mai multe Playlist-uri";
        }
      }
    }

    cardsWrap.innerHTML = "";
    if (!hasAny) {
      cardsWrap.hidden = true;
      return;
    }

    const showArtists = f === "all" || f === "artists";
    const showAlbums = f === "all" || f === "albums";
    const showPlaylists = f === "all" || f === "playlists";

    if (showArtists) {
      const list = f === "artists" ? cd.artists : cd.artists.slice(0, 5);
      for (const ar of list) {
        const c = document.createElement("div");
        c.className = "sp-mini-card artist-card";
        c.innerHTML = `<img src="${resolveCoverSrc(ar.cover_small || ar.thumbnail)}" alt="" loading="lazy" decoding="async" /><strong></strong><span></span>`;
        c.querySelector("strong").textContent = ar.name;
        const fTxt = formatFollowersCount(ar.followers);
        c.querySelector("span").textContent = fTxt ? `Artist • ${fTxt}` : "Artist Oficial Spotify";
        c.onclick = () => loadSpArtist(ar.id);
        cardsWrap.appendChild(c);
      }
    }

    if (showAlbums) {
      const list = (f === "albums" || isArtistProfile) ? cd.albums : cd.albums.slice(0, 6);
      for (const al of list) {
        const c = document.createElement("div");
        c.className = "sp-mini-card";
        c.innerHTML = `<img src="${resolveCoverSrc(al.cover_small || al.thumbnail)}" alt="" loading="lazy" decoding="async" /><strong></strong><span></span>`;
        c.querySelector("strong").textContent = al.name;
        const kindLbl = al.album_group === "single" ? "Single" : "Album";
        c.querySelector("span").textContent = `${kindLbl}${al.year ? " • " + al.year : (al.artist ? " • " + al.artist : "")}`;
        c.onclick = () => loadSpAlbum(al.id);
        cardsWrap.appendChild(c);
      }
    }

    if (showPlaylists) {
      const list = (f === "playlists" || isArtistProfile) ? cd.playlists : cd.playlists.slice(0, 6);
      for (const pl of list) {
        const c = document.createElement("div");
        c.className = "sp-mini-card";
        c.innerHTML = `<img src="${resolveCoverSrc(pl.cover_small || pl.thumbnail)}" alt="" loading="lazy" decoding="async" /><strong></strong><span></span>`;
        c.querySelector("strong").textContent = pl.name;
        const ownerTag = pl.owner ? ` • de ${pl.owner}` : "";
        c.querySelector("span").textContent = `Playlist • ${pl.total_tracks} piese${ownerTag}`;
        c.onclick = () => loadSpPlaylist(pl.id);
        cardsWrap.appendChild(c);
      }
    }

    cardsWrap.hidden = !cardsWrap.children.length;
  }

  async function loadMoreSpPlaylists() {
    const cd = sp.cardsData;
    if (!cd.query || !cd.hasMorePlaylists) return;
    const btn = el("btnSpMorePlaylists");
    if (btn) {
      btn.disabled = true;
      btn.textContent = "Se încarcă playlist-uri...";
    }
    try {
      const r = await fetch(`/api/spotify/search/playlists?q=${encodeURIComponent(cd.query)}&offset=${cd.playlistOffset}`);
      const d = await r.json();
      if (!r.ok) throw new Error(d.detail || "Eroare la încărcarea playlist-urilor.");
      const seen = new Set(cd.playlists.map((p) => p.id));
      let added = 0;
      for (const pl of d.playlists || []) {
        if (pl && pl.id && !seen.has(pl.id)) {
          seen.add(pl.id);
          cd.playlists.push(pl);
          added++;
        }
      }
      cd.playlistOffset = Number(d.next_offset || cd.playlistOffset + 20);
      cd.hasMorePlaylists = Boolean(d.has_more);
      sp.cardsFilter = "playlists";
      renderSpCardsGrid();
      showToast(added ? `Încărcate încă ${added} playlist-uri (${cd.playlists.length} total)!` : "Nu mai sunt alte playlist-uri pentru această căutare.");
    } catch (err) {
      showToast(err.message);
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.textContent = "+ Încarcă mai multe Playlist-uri";
      }
    }
  }

  async function loadMoreArtistDiscography() {
    const ad = sp.artistDiscog;
    if (!ad.artistId || !ad.hasMore || ad.loading) return;
    ad.loading = true;
    const btn = el("btnSpLoadMoreLiked");
    const topBtn = el("btnSpMorePlaylists");
    if (btn) {
      btn.disabled = true;
      btn.textContent = "Se încarcă lansările oficiale ale artistului...";
    }
    if (topBtn && sp.activeTab && sp.activeTab.startsWith("artist:")) {
      topBtn.disabled = true;
      topBtn.textContent = "Se încarcă...";
    }
    try {
      const r = await fetch(`/api/spotify/artist/${encodeURIComponent(ad.artistId)}/discography?album_offset=${ad.nextOffset}`);
      const d = await r.json();
      if (!r.ok) throw new Error(d.detail || "Nu s-au putut încărca melodiile.");
      const seenIds = new Set(sp.allTracks.map((t) => t.id));
      let addedTracks = 0;
      for (const tr of d.tracks || []) {
        if (tr && tr.id && !seenIds.has(tr.id)) {
          seenIds.add(tr.id);
          tr.index = sp.allTracks.length + 1;
          sp.allTracks.push(tr);
          addedTracks++;
        }
      }
      const seenAl = new Set(sp.cardsData.albums.map((a) => a.id));
      for (const al of d.albums || []) {
        if (al && al.id && !seenAl.has(al.id)) {
          seenAl.add(al.id);
          sp.cardsData.albums.push(al);
        }
      }
      ad.nextOffset = Number(d.next_offset || ad.nextOffset + 10);
      ad.hasMore = Boolean(d.has_more);
      if (sp.currentCollectionObj) {
        sp.currentCollectionObj.tracks = sp.allTracks;
      }
      el("spLoadMoreRow").hidden = !ad.hasMore;
      renderSpCardsGrid();
      renderSpTrackTable(sp.allTracks, sp._lastRenderOpts || {}, false);
      showToast(addedTracks ? `Adăugate +${addedTracks} melodii (${sp.allTracks.length} piese în listă)!` : "Au fost verificate încă 10 lansări.");
    } catch (err) {
      showToast(err.message);
    } finally {
      ad.loading = false;
      if (btn) {
        btn.disabled = false;
        btn.textContent = "Încarcă mai multe melodii publicate de artist";
      }
      if (topBtn && sp.activeTab && sp.activeTab.startsWith("artist:")) {
        topBtn.disabled = false;
        renderSpCardsGrid();
      }
    }
  }

  async function loadSpArtist(artistId) {
    if (!artistId) return;
    setActiveSpNav(`artist:${artistId}`);
    el("spTracksContainer").innerHTML = `<div class="empty-box">Se încarcă toată discografia, albumele și playlist-urile artistului...</div>`;
    try {
      const r = await fetch(`/api/spotify/artist/${encodeURIComponent(artistId)}`);
      const ar = await r.json();
      if (!r.ok) throw new Error(ar.detail || "Nu s-a putut încărca artistul.");
      sp.currentCollectionObj = ar;
      el("spHeroType").textContent = "PROFIL ARTIST SPOTIFY";
      el("spHeroTitle").textContent = ar.title;
      const subParts = [];
      if (ar.listeners_label) subParts.push(ar.listeners_label);
      else if (ar.followers > 0) subParts.push(formatFollowersCount(ar.followers));
      if (ar.genres && ar.genres.length) subParts.push(ar.genres.join(", "));
      subParts.push(`${(ar.tracks || []).length} melodii încărcate`);
      if (ar.total_releases || (ar.albums && ar.albums.length)) {
        subParts.push(`${ar.total_releases || ar.albums.length} lansări`);
      }
      if (ar.playlists && ar.playlists.length) {
        subParts.push(`${ar.playlists.length}+ playlist-uri`);
      }
      el("spHeroSub").textContent = subParts.filter(Boolean).join(" • ");
      el("spHeroCover").src = resolveCoverSrc(ar.thumbnail);
      el("btnSpSendToConverter").hidden = !(ar.tracks && ar.tracks.length);

      sp.cardsFilter = "all";
      sp.cardsData = {
        query: ar.title,
        artists: [],
        albums: ar.albums || [],
        playlists: ar.playlists || [],
        playlistOffset: 0,
        hasMorePlaylists: false,
        showArtistsTab: false,
      };

      sp.artistDiscog = {
        artistId: ar.id || artistId,
        nextOffset: Number(ar.discography_next_offset || 10),
        hasMore: Boolean(ar.has_more_discography),
        loading: false,
      };
      renderSpCardsGrid();

      if (el("btnSpLoadMoreLiked")) {
        el("btnSpLoadMoreLiked").textContent = "Încarcă mai multe melodii publicate de artist";
      }
      el("spLoadMoreRow").hidden = !sp.artistDiscog.hasMore;

      renderSpTrackTable(ar.tracks || [], { contextUri: "", allowPlayContext: false });
    } catch (err) {
      el("spTracksContainer").innerHTML = `<div class="empty-box">${err.message}</div>`;
    }
  }

  async function runSpSearch(q) {
    if (!q.trim()) return;
    el("spHeroType").textContent = "CĂUTARE SPOTIFY";
    el("spHeroTitle").textContent = `Rezultate pentru „${q}”`;
    el("spHeroSub").textContent = "Artiști, melodii, albume și playlist-uri din catalogul oficial Spotify";
    el("btnSpSendToConverter").hidden = true;
    if (el("spCardsToolbar")) el("spCardsToolbar").hidden = true;
    el("spSearchCards").hidden = true;
    el("spLoadMoreRow").hidden = true;
    el("spTracksContainer").innerHTML = `<div class="empty-box">Se caută pe Spotify...</div>`;
    try {
      const r = await fetch(`/api/spotify/search?q=${encodeURIComponent(q.trim())}`);
      const d = await r.json();
      if (!r.ok) throw new Error(d.detail || "Eroare la căutare.");
      const artists = d.artists || [];
      const tracks = d.tracks || [];
      const albums = d.albums || [];
      const pls = d.playlists || [];

      sp.cardsFilter = "all";
      sp.cardsData = {
        query: q.trim(),
        artists,
        albums,
        playlists: pls,
        playlistOffset: 10,
        hasMorePlaylists: pls.length > 0,
        showArtistsTab: true,
      };
      renderSpCardsGrid();

      if (artists[0] && artists[0].thumbnail) el("spHeroCover").src = resolveCoverSrc(artists[0].thumbnail);
      else if (tracks[0]) el("spHeroCover").src = resolveCoverSrc(tracks[0].thumbnail);
      renderSpTrackTable(tracks);
    } catch (err) {
      el("spTracksContainer").innerHTML = `<div class="empty-box">${err.message}</div>`;
    }
  }

  async function refreshSpotifyStatus(autoLoadContent = true) {
    try {
      const r = await fetch("/api/spotify/status");
      const d = await r.json();
      if (d.redirect_uri && el("spRedirectUriText")) {
        el("spRedirectUriText").textContent = d.redirect_uri;
      }
      if (d.client_id && el("spClientIdInput") && !el("spClientIdInput").value) {
        el("spClientIdInput").value = d.client_id;
      }
      sp.connected = Boolean(d.connected);
      sp.user = d.user || null;

      el("spAuthGate").hidden = sp.connected;
      el("spWorkspace").hidden = !sp.connected;
      if (typeof syncMiniPlayerVisibility === "function") syncMiniPlayerVisibility();

      if (sp.connected && sp.user) {
        el("spUserName").textContent = sp.user.display_name || "Spotify";
        el("spUserAvatar").src = resolveCoverSrc(sp.user.avatar);
        el("spPlanBadge").textContent = sp.user.is_premium ? "PREMIUM" : (sp.user.product || "FREE").toUpperCase();
        el("spPlanBadge").classList.toggle("free", !sp.user.is_premium);
        el("spFreeAccountWarn").hidden = sp.user.is_premium;

        if (sp.user.is_premium) {
          if (isUsingNative320() && sp.librespotRunning) {
            pollLibrespotState();
            syncEngineStatusUI();
          } else if (sp.engineMode === "librespot") {
            activateNative320Engine(false);
          } else if (!sp.player) {
            fetch("/api/spotify/librespot/status")
              .then((x) => x.json())
              .then((ls) => {
                if (ls && ls.has_saved_credentials && localStorage.getItem("aura_sp_engine") !== "websdk") {
                  activateNative320Engine(false);
                } else {
                  initSpotifyWebPlaybackSdk();
                  syncEngineStatusUI();
                }
              })
              .catch(() => {
                initSpotifyWebPlaybackSdk();
                syncEngineStatusUI();
              });
          } else {
            syncEngineStatusUI();
          }
        } else {
          initSpotifyWebPlaybackSdk();
        }
        if (autoLoadContent && !sp.initialized) {
          sp.initialized = true;
          loadSpPlaylistsSidebar();
          loadSpHome();
        }
      }
      return d;
    } catch (_) {
      return null;
    }
  }

  window.onOpenSpotifyLiveTab = function () {
    if (sp.connected && sp.initialized) {
      if (isUsingNative320()) {
        pollLibrespotState();
      }
      syncEngineStatusUI();
    } else {
      refreshSpotifyStatus(true);
    }
    // Activate native WebView2 Low-Memory mode (skip working-set trim if audio is actively playing)
    fetch("/api/system/trim-ram", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ low_memory: true, trim: !sp.isPlaying }),
    }).catch(() => {});
  };

  document.addEventListener("DOMContentLoaded", () => {
    if (!el("viewSpotify")) return;

    const savedSpVol = localStorage.getItem("aura_sp_vol");
    let initSpVol = 0.85;
    if (savedSpVol !== null) {
      const pv = Number(savedSpVol);
      if (!Number.isNaN(pv) && pv >= 0 && pv <= 1) initSpVol = pv;
    }
    sp.prevVolUi = initSpVol > 0.04 ? initSpVol : 0.85;
    applySpotifyUiVolume(initSpVol, { uiOnly: true, fromPoll: true, skipSave: true });

    // Pre-warm Spotify Web Playback SDK device registration silently in background so 1st click is instant!
    setTimeout(() => {
      refreshSpotifyStatus(false).catch(() => {});
    }, 650);

    const mainScroll = el("spMainScroll");
    const tracksWrap = el("spTracksContainer");
    const onSpotifyListScroll = (scEl) => {
      if (!scEl || sp.renderOffset >= sp.currentTracks.length) return;
      if (scEl.scrollTop + scEl.clientHeight >= scEl.scrollHeight - 320) {
        appendNextSpTrackBatch();
      }
    };
    if (mainScroll) {
      mainScroll.addEventListener("scroll", () => onSpotifyListScroll(mainScroll), { passive: true });
    }
    if (tracksWrap) {
      tracksWrap.addEventListener("scroll", () => onSpotifyListScroll(tracksWrap), { passive: true });
    }

    document.addEventListener("visibilitychange", () => {
      if (sp.progressTimer) {
        clearInterval(sp.progressTimer);
        sp.progressTimer = null;
      }
      syncProgressTicker();
      if (!document.hidden && sp.isPlaying) updateSpProgressUI();
    });

    el("btnSpCopyRedirect").onclick = async () => {
      const txt = el("spRedirectUriText").textContent.trim();
      try {
        await navigator.clipboard.writeText(txt);
        showToast("Redirect URI copiat!");
      } catch (_) {}
    };

    el("btnSpConnect").onclick = async () => {
      const cid = el("spClientIdInput").value.trim();
      const redir = el("spRedirectUriText").textContent.trim();
      if (cid.length < 16) {
        el("spAuthStatusText").textContent = "Te rog introdu un Client ID valid din Spotify Developer Dashboard.";
        return;
      }
      el("btnSpConnect").disabled = true;
      el("spConnectBtnLabel").textContent = "Se așteaptă autorizarea în browser...";
      el("spAuthStatusText").textContent = "S-a deschis browserul — apasă Agree pe Spotify pentru conectare.";
      try {
        const res = await fetch("/api/spotify/login", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ client_id: cid, redirect_uri: redir }),
        });
        const d = await res.json();
        if (!res.ok) throw new Error(d.detail || "Eroare la pornirea conectării.");

        if (sp.pollTimer) clearInterval(sp.pollTimer);
        let tries = 0;
        sp.pollTimer = setInterval(async () => {
          tries++;
          const st = await refreshSpotifyStatus(true);
          if (st && st.connected) {
            clearInterval(sp.pollTimer);
            sp.pollTimer = null;
            el("btnSpConnect").disabled = false;
            el("spConnectBtnLabel").textContent = "Conectează Contul Spotify";
            el("spAuthStatusText").textContent = "";
            showToast(`Conectat la Spotify ca ${st.user.display_name}!`);
          } else if (tries > 120) {
            clearInterval(sp.pollTimer);
            sp.pollTimer = null;
            el("btnSpConnect").disabled = false;
            el("spConnectBtnLabel").textContent = "Conectează Contul Spotify";
          }
        }, 1200);
      } catch (err) {
        el("spAuthStatusText").textContent = err.message;
        el("btnSpConnect").disabled = false;
        el("spConnectBtnLabel").textContent = "Conectează Contul Spotify";
      }
    };

    el("btnSpDisconnect").onclick = async () => {
      if (sp.librespotPairTimer) { clearInterval(sp.librespotPairTimer); sp.librespotPairTimer = null; }
      if (sp.librespotPollTimer) { clearInterval(sp.librespotPollTimer); sp.librespotPollTimer = null; }
      sp.librespotAuth = false;
      sp.librespotRunning = false;
      if (sp.player) {
        try { sp.player.disconnect(); } catch (_) {}
        sp.player = null;
        sp.deviceId = "";
      }
      sp.initialized = false;
      setSpPlayIcons(false);
      await fetch("/api/spotify/disconnect", { method: "POST" });
      await refreshSpotifyStatus(false);
      showToast("Contul Spotify a fost deconectat.");
    };

    if (el("spNowCover")) el("spNowCover").src = DEFAULT_COVER_SVG;
    if (el("spFilterInput")) {
      el("spFilterInput").oninput = () => {
        renderSpTrackTable(sp.allTracks, sp._lastRenderOpts || {}, false);
      };
    }

    el("btnSpTabHome").onclick = loadSpHome;
    el("btnSpTabLiked").onclick = () => loadSpLiked(false);
    el("btnSpTabSearch").onclick = () => {
      setActiveSpNav("search");
      el("spSearchInput").focus();
    };
    if (el("btnSpTabStats")) {
      el("btnSpTabStats").onclick = () => {
        setActiveSpNav("stats");
        if (window.AuraSpotifyWrapped) window.AuraSpotifyWrapped.openStatsTab();
      };
    }
    el("btnSpRefreshLib").onclick = loadSpPlaylistsSidebar;
    el("btnSpLoadMoreLiked").onclick = () => {
      if (sp.activeTab && sp.activeTab.startsWith("artist:")) {
        loadMoreArtistDiscography();
      } else {
        loadSpLiked(true);
      }
    };
    if (el("btnSpMorePlaylists")) {
      el("btnSpMorePlaylists").onclick = () => {
        if (sp.activeTab && sp.activeTab.startsWith("artist:")) {
          loadMoreArtistDiscography();
        } else {
          loadMoreSpPlaylists();
        }
      };
    }
    document.querySelectorAll("#spCardsFilterTabs .smt-btn").forEach((btn) => {
      btn.onclick = () => {
        sp.cardsFilter = btn.dataset.spcf || "all";
        renderSpCardsGrid();
      };
    });

    el("spSearchForm").onsubmit = (e) => {
      e.preventDefault();
      runSpSearch(el("spSearchInput").value);
    };

    el("btnSpPlayAll").onclick = () => {
      if (sp.currentCollectionObj && sp.currentCollectionObj.uri) {
        playSpotifyTracks({ contextUri: sp.currentCollectionObj.uri });
      } else if (sp.currentTracks.length) {
        playSpotifyTracks({ uris: sp.currentTracks.slice(0, 50).map((x) => x.uri).filter(Boolean) });
      }
    };

    if (el("btnSpDjMix")) {
      el("btnSpDjMix").onclick = () => {
        sp.djMix = !sp.djMix;
        el("btnSpDjMix").classList.toggle("active", sp.djMix);
        if (el("btnSpDjSort")) el("btnSpDjSort").hidden = !sp.djMix;
        renderSpTrackTable(sp.currentTracks, sp._lastRenderOpts || {});
        showToast(sp.djMix ? "DJ Mix activat (BPM, Camelot Key & Tranziții Auto)" : "DJ Mix dezactivat");
      };
    }

    if (el("btnSpDjSort")) {
      el("btnSpDjSort").onclick = () => {
        const camVal = (c) => (!c || c.length < 2 ? 999 : parseInt(c.slice(0, -1), 10) * 2 + (c.endsWith("B") ? 1 : 0));
        sp.currentTracks.sort((a, b) => {
          const da = sp.djMeta[a.id] || {};
          const db = sp.djMeta[b.id] || {};
          const diff = camVal(da.camelot) - camVal(db.camelot);
          return diff !== 0 ? diff : (da.bpm || 0) - (db.bpm || 0);
        });
        renderSpTrackTable(sp.currentTracks, { contextUri: "", allowPlayContext: false });
        showToast("Melodiile au fost ordonate armonic (Camelot Key + BPM)!");
      };
    }

    if (el("btnSpEcoMode")) {
      el("btnSpEcoMode").onclick = () => {
        if (typeof window.toggleEcoRamMode === "function") {
          window.toggleEcoRamMode();
        }
      };
    }

    el("btnSpSendToConverter").onclick = () => {
      if (!sp.currentCollectionObj || !sp.currentCollectionObj.tracks.length) return;
      switchView("studio");
      renderCollectionLeft(sp.currentCollectionObj);
      showToast(`Încărcat în Convertor: ${sp.currentCollectionObj.title} (${sp.currentCollectionObj.tracks.length} piese)`);
    };

    if (el("btnSpNowLike")) {
      el("btnSpNowLike").onclick = async () => {
        if (!sp.currentTrack || !sp.currentTrack.id) return;
        const tid = sp.currentTrack.id;
        const nextLike = !el("btnSpNowLike").classList.contains("liked");
        if (window.AuraFX) window.AuraFX.like(el("btnSpNowLike"), nextLike);
        try {
          const r = await fetch("/api/spotify/like", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ track_id: tid, like: nextLike }),
          });
          if (r.ok) {
            syncTrackLikeStateEverywhere(tid, nextLike);
            showToast(nextLike ? `Salvat la Melodii Apreciate pe Spotify: ${sp.currentTrack.title}` : "Eliminat din Melodii Apreciate.");
          } else {
            showToast("Nu s-a putut actualiza Melodii Apreciate.");
          }
        } catch (_) {
          showToast("Eroare la salvarea melodiei în Spotify.");
        }
      };
    }

    el("btnSpNowDownload").onclick = () => {
      if (window.AuraFX) window.AuraFX.magic(el("btnSpNowDownload"), "#38bdf8");
      if (sp.currentTrack) sendSingleSpotifyTrackToConverter(sp.currentTrack);
    };
    el("btnSpNowDsp").onclick = () => {
      if (!sp.currentTrack) return;
      if (window.AuraFX) window.AuraFX.magic(el("btnSpNowDsp"), "#e879f9");
      window.routeCurrentSpotifyTrackToAuraDsp();
      showToast("Redare pornită prin Aura Live DSP — poți schimba profilul audio în timp real!");
    };

    if (el("btnSpBoostOverdrive")) {
      el("btnSpBoostOverdrive").onclick = () => {
        if (window.AuraFX) window.AuraFX.boost(el("btnSpBoostOverdrive"));
        if (!sp.currentTrack) {
          showToast("Pornește mai întâi o piesă pe Spotify pentru Boost Overdrive 200% (+12 dB)!");
          return;
        }
        if (typeof window.setAuraLocalVolume === "function") {
          window.setAuraLocalVolume(1.5, { skipFx: true });
        }
        window.routeCurrentSpotifyTrackToAuraDsp();
        showToast("⚡ Boost Overdrive activat (150% / +6 dB) — trage bara până la 200% (+12 dB)!");
      };
    }

    el("btnSpShuffle").onclick = async () => {
      const next = !sp.shuffle;
      if (window.AuraFX) window.AuraFX.shuffle(el("btnSpShuffle"), next);
      if (isUsingNative320()) {
        const res = await sendLibrespotCmd("shuffle", next);
        if (res && res.ok) {
          sp.shuffle = next;
          syncShuffleRepeatUI();
          showToast(next ? "Shuffle activat" : "Shuffle dezactivat");
        }
        return;
      }
      const r = await fetch("/api/spotify/shuffle", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ state: next, device_id: sp.deviceId || "" }),
      });
      if (r.ok) {
        sp.shuffle = next;
        syncShuffleRepeatUI();
        showToast(next ? "Shuffle activat" : "Shuffle dezactivat");
      }
    };

    el("btnSpRepeat").onclick = async () => {
      const order = ["off", "context", "track"];
      const next = order[(order.indexOf(sp.repeatMode) + 1) % order.length];
      const labels = { off: "Repeat oprit", context: "Repeat: Playlist", track: "Repeat: 1 piesă" };
      if (window.AuraFX) window.AuraFX.repeat(el("btnSpRepeat"), next);
      if (isUsingNative320()) {
        const res = await sendLibrespotCmd("repeat", next);
        if (res && res.ok) {
          sp.repeatMode = next;
          syncShuffleRepeatUI();
          showToast(labels[next]);
        }
        return;
      }
      const r = await fetch("/api/spotify/repeat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode: next, device_id: sp.deviceId || "" }),
      });
      if (r.ok) {
        sp.repeatMode = next;
        syncShuffleRepeatUI();
        showToast(labels[next]);
      }
    };

    el("btnSpTogglePlay").onclick = async () => {
      sp.pauseGuardUntil = 0;
      if (window.AuraFX) window.AuraFX.play(el("btnSpTogglePlay"), !sp.isPlaying);
      if (isUsingNative320()) {
        if (!sp.isPlaying && typeof stopAllAudioExcept === "function") {
          stopAllAudioExcept("spotifySdk");
        }
        setSpPlayIcons(!sp.isPlaying);
        await sendLibrespotCmd("playpause");
        setTimeout(pollLibrespotState, 200);
        return;
      }
      if (!sp.player) {
        showToast("SDK-ul Spotify nu este activ încă.");
        return;
      }
      if (!sp.isPlaying && typeof stopAllAudioExcept === "function") {
        stopAllAudioExcept("spotifySdk");
      }
      try { await sp.player.togglePlay(); } catch (_) {}
    };
    el("btnSpPrev").onclick = () => {
      if (window.AuraFX) window.AuraFX.skip(el("btnSpPrev"), -1);
      if (isUsingNative320()) {
        sendLibrespotCmd("prev").then(() => setTimeout(pollLibrespotState, 260));
        return;
      }
      if (sp.player) sp.player.previousTrack().catch(() => {});
    };
    el("btnSpNext").onclick = () => {
      if (window.AuraFX) window.AuraFX.skip(el("btnSpNext"), 1);
      if (isUsingNative320()) {
        sendLibrespotCmd("next").then(() => setTimeout(pollLibrespotState, 260));
        return;
      }
      if (sp.player) sp.player.nextTrack().catch(() => {});
    };

    el("spSeekRange").oninput = () => {
      if ((!isUsingNative320() && !sp.player) || !sp.durationMs) return;
      const ms = Math.round((Number(el("spSeekRange").value) / 100) * sp.durationMs);
      seekSpotifyToMs(ms);
    };

    if (el("btnSpMute")) {
      el("btnSpMute").onclick = () => toggleSpotifyMute();
    }

    if (el("spVolRange")) {
      el("spVolRange").oninput = () => {
        applySpotifyUiVolume(el("spVolRange").value);
      };
    }

    if (typeof window.bindAuraVolEnhancements === "function") {
      window.bindAuraVolEnhancements(el("spVolControl"), el("spVolRange"), {
        getCurrent: () => (sp.volMuted ? 0 : sp.volUi),
        onChange: (next) => applySpotifyUiVolume(next),
      });
    }

    if (el("btnSpEngNative")) {
      el("btnSpEngNative").onclick = (e) => {
        e.stopPropagation();
        activateNative320Engine(true);
      };
    }
    if (el("btnSaveSoloistKey")) {
      el("btnSaveSoloistKey").onclick = (e) => {
        e.stopPropagation();
        saveSoloistApiKeyFromUI();
      };
    }
    if (el("inpSpSoloistKey")) {
      el("inpSpSoloistKey").onkeydown = (e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          saveSoloistApiKeyFromUI();
        }
      };
    }
    if (el("btnChangeSoloistKey")) {
      el("btnChangeSoloistKey").onclick = (e) => {
        e.stopPropagation();
        if (el("spSoloistKeyStep")) el("spSoloistKeyStep").hidden = false;
        if (el("spSoloistPairStep")) el("spSoloistPairStep").hidden = true;
        if (el("inpSpSoloistKey")) el("inpSpSoloistKey").focus();
      };
    }
    if (el("btnSpEngWebSdk")) {
      el("btnSpEngWebSdk").onclick = (e) => {
        e.stopPropagation();
        switchToWebSdkEngine();
      };
    }

    el("btnSpOpenLyrics").onclick = () => openSpDrawer("lyrics");
    el("btnSpOpenQueue").onclick = () => openSpDrawer("queue");
    el("btnSpDrawerLyrics").onclick = () => { if (sp.drawerTab !== "lyrics") openSpDrawer("lyrics"); };
    el("btnSpDrawerQueue").onclick = () => { if (sp.drawerTab !== "queue") openSpDrawer("queue"); };
    if (el("btnSpQueueRefresh")) {
      el("btnSpQueueRefresh").onclick = () => {
        if (window.AuraFX) window.AuraFX.repeat(el("btnSpQueueRefresh"), "all");
        loadSpotifyQueue(false);
      };
    }
    el("btnSpCloseDrawer").onclick = () => { if (sp.drawerTab) openSpDrawer(sp.drawerTab); };

    el("spDeviceStatus").onclick = (e) => {
      e.stopPropagation();
      const menu = el("spDevicesMenu");
      menu.hidden = !menu.hidden;
      if (!menu.hidden) refreshDevicesMenu();
    };
    document.addEventListener("click", (e) => {
      const menu = el("spDevicesMenu");
      if (menu && !menu.hidden && !e.target.closest(".sp-devices-wrap")) {
        menu.hidden = true;
      }
    });
  });
})();
