/* ==================== OFFICIAL SPOTIFY LIVE (WEB PLAYBACK SDK + OAUTH PKCE) ==================== */
(function () {
  const sp = {
    initialized: false,
    connected: false,
    user: null,
    player: null,
    deviceId: "",
    activeDeviceName: "Aura Studio Pro",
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
    currentTracks: [],
    currentCollectionObj: null,
    djMix: false,
    djFadeSec: 5,
    djMeta: {},
    djTransitionRunning: false,
    likedOffset: 0,
    likedHasMore: false,
    renderOffset: 0,
    renderBatchSize: 60,
    pollTimer: null,
    progressTimer: null,
  };

  const SVG_HEART_OFF = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/></svg>`;
  const SVG_HEART_ON = `<svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" stroke-width="2"><path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/></svg>`;
  const SVG_QUEUE_ADD = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>`;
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
    if (typeof window.notifyTaskbarPlaybackState === "function") {
      window.notifyTaskbarPlaybackState(
        playing,
        sp.currentTrack ? sp.currentTrack.title : "Spotify Live",
        sp.currentTrack ? sp.currentTrack.artist : ""
      );
    }
  }

  window.isSpotifyLiveActiveOrPlaying = function () {
    return Boolean(sp.isPlaying || (typeof state !== "undefined" && state.activeView === "spotify" && sp.connected));
  };

  window.handleSpotifyMediaCommand = function (action) {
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

  window.pauseSpotifyLiveSdk = function () {
    if (sp.player && sp.isPlaying) {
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
    if (sp.lastLyricsTrackId === key) return;
    sp.lastLyricsTrackId = key;
    const box = el("spLyricsContainer");
    if (!box) return;
    box.innerHTML = `<div class="mp-lyrics-empty">Se caută versurile pentru ${tr.title}...</div>`;
    try {
      const qs = new URLSearchParams({
        artist: tr.artist || "",
        title: tr.title || "",
        duration: String(Math.round((sp.durationMs || 0) / 1000)),
      });
      const r = await fetch(`/api/spotify/lyrics?${qs.toString()}`);
      const d = await r.json();
      sp.parsedLyrics = typeof parseLrcLyrics === "function" ? parseLrcLyrics(d.synced || "") : [];
      box.innerHTML = "";
      if (sp.parsedLyrics.length) {
        sp.parsedLyrics.forEach((ln) => {
          const div = document.createElement("div");
          div.className = "k-line";
          div.textContent = ln.text;
          div.onclick = () => {
            if (sp.player) {
              const ms = Math.round(ln.time * 1000);
              sp.positionMs = ms;
              sp.lastSyncTs = Date.now();
              sp.player.seek(ms).catch(() => {});
            }
          };
          box.appendChild(div);
        });
      } else if (d.plain) {
        for (const ln of d.plain.split(/\r?\n/)) {
          const div = document.createElement("div");
          div.className = "k-line active";
          div.style.fontSize = "0.86rem";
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

  async function loadSpotifyQueue() {
    const box = el("spQueueList");
    if (!box) return;
    box.innerHTML = `<div class="empty-box" style="padding:14px">Se încarcă coada...</div>`;
    try {
      const r = await fetch("/api/spotify/queue");
      const d = await r.json();
      const q = d.queue || [];
      box.innerHTML = "";
      if (!q.length) {
        box.innerHTML = `<div class="empty-box" style="padding:16px">Coada de redare este goală.</div>`;
        return;
      }
      q.forEach((tr) => {
        const row = document.createElement("div");
        row.className = "sp-pl-row";
        row.innerHTML = `
          <img class="sp-pl-cov" src="${resolveCoverSrc(tr.cover_small || tr.thumbnail)}" alt="" loading="lazy" decoding="async" />
          <div style="min-width:0">
            <div class="sp-pl-name"></div>
            <div class="sp-pl-sub"></div>
          </div>
        `;
        row.querySelector(".sp-pl-name").textContent = tr.title;
        row.querySelector(".sp-pl-sub").textContent = tr.artist;
        row.onclick = () => playSpotifyTracks({ uris: [tr.uri] });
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
    if (sp.drawerTab === "queue") loadSpotifyQueue();
  }

  async function refreshDevicesMenu() {
    const list = el("spDevicesList");
    list.innerHTML = `<div style="padding:8px;font-size:0.74rem;color:var(--txt-secondary)">Se caută dispozitive...</div>`;
    try {
      const r = await fetch("/api/spotify/devices");
      const d = await r.json();
      const devs = d.devices || [];
      list.innerHTML = "";
      if (!devs.length) {
        list.innerHTML = `<div style="padding:8px;font-size:0.74rem;color:var(--txt-secondary)">Niciun dispozitiv activ găsit.</div>`;
        return;
      }
      for (const dev of devs) {
        const b = document.createElement("button");
        b.type = "button";
        b.className = `sp-dev-item ${dev.is_active ? "active" : ""}`;
        b.innerHTML = `<span></span><small>${dev.type || ""}</small>`;
        b.querySelector("span").textContent = dev.name || "Spotify Device";
        b.onclick = async () => {
          sp.deviceId = dev.id;
          sp.activeDeviceName = dev.name || "Spotify";
          el("spDevicesMenu").hidden = true;
          el("spDeviceStatus").textContent = dev.name === "Aura Studio Pro" ? "AAC 256k • Aura" : `Connect • ${dev.name}`;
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
      sp.player &&
      !sp.djTransitionRunning &&
      sp.repeatMode !== "track" &&
      sp.durationMs > (sp.djFadeSec + 8) * 1000 &&
      sp.durationMs - cur <= sp.djFadeSec * 1000
    ) {
      runSpotifyDjAutoFade();
    }
  }

  async function runSpotifyDjAutoFade() {
    if (sp.djTransitionRunning || !sp.player) return;
    sp.djTransitionRunning = true;
    const targetVol = Number(el("spVolRange").value || 0.85);
    const fadeOutMs = Math.max(1500, Math.round(sp.djFadeSec * 650));
    const steps = 14;
    try {
      for (let i = 1; i <= steps; i++) {
        if (!sp.djMix || !sp.isPlaying) break;
        const p = i / steps;
        const v = Math.max(0.03, Math.cos(p * Math.PI * 0.5) * targetVol);
        await sp.player.setVolume(v).catch(() => {});
        await new Promise((res) => setTimeout(res, Math.round(fadeOutMs / steps)));
      }
      if (sp.djMix && sp.isPlaying) {
        await sp.player.nextTrack().catch(() => {});
        await new Promise((res) => setTimeout(res, 260));
        for (let i = 1; i <= 10; i++) {
          const p = i / 10;
          const v = Math.min(targetVol, Math.sin(p * Math.PI * 0.5) * targetVol);
          await sp.player.setVolume(v).catch(() => {});
          await new Promise((res) => setTimeout(res, 110));
        }
      }
    } finally {
      await sp.player.setVolume(targetVol).catch(() => {});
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
      renderSpTrackTable(sp.currentTracks, sp._lastRenderOpts || {});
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

  function highlightActiveRow() {
    const curUri = sp.currentTrack ? sp.currentTrack.uri : "";
    document.querySelectorAll("#spTracksContainer .sp-track-row").forEach((r) => {
      r.classList.toggle("playing", Boolean(curUri && r.dataset.uri === curUri));
    });
  }

  function initSpotifyWebPlaybackSdk() {
    if (sp.player || !sp.connected) return;
    if (sp.user && !sp.user.is_premium) {
      el("spDeviceStatus").textContent = "Cont Free (Fără SDK)";
      return;
    }

    const createPlayer = () => {
      if (sp.player || !window.Spotify || !window.Spotify.Player) return;
      el("spDeviceStatus").textContent = "Se conectează SDK...";

      sp.player = new window.Spotify.Player({
        name: "Aura Studio Pro",
        getOAuthToken: async (cb) => {
          try {
            const r = await fetch("/api/spotify/token");
            const d = await r.json();
            if (r.ok && d.access_token) cb(d.access_token);
          } catch (_) {}
        },
        volume: Number(el("spVolRange").value || 0.85),
      });

      sp.player.addListener("ready", ({ device_id }) => {
        sp.deviceId = device_id;
        sp.sdkReady = true;
        el("spDeviceStatus").textContent = "AAC 256k • Aura";
        fetch("/api/spotify/transfer", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ device_id, play: false }),
        }).catch(() => {});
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
          const artists = (tr.artists || []).map((a) => a.name).join(", ");
          const changed = !sp.currentTrack || sp.currentTrack.id !== tr.id;
          sp.currentTrack = {
            id: tr.id,
            uri: tr.uri,
            title: tr.name,
            artist: artists,
            cover: cov,
            duration: Math.round((tr.duration_ms || 0) / 1000),
            source_url: tr.id ? `https://open.spotify.com/track/${tr.id}` : "",
          };
          el("spNowCover").src = resolveCoverSrc(cov);
          el("spNowTitle").textContent = tr.name;
          el("spNowArtist").textContent = artists;
          el("btnSpNowDownload").hidden = !tr.id;
          el("btnSpNowDsp").hidden = !tr.id;
          if (changed && sp.drawerTab === "lyrics") loadLyricsForCurrentSpotifyTrack(sp.currentTrack);
          if (changed && sp.drawerTab === "queue") loadSpotifyQueue();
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

  async function playSpotifyTracks({ uris = [], contextUri = "", offsetUri = "" } = {}) {
    if (typeof stopAllAudioExcept === "function") stopAllAudioExcept("spotifySdk");
    if (sp.player && typeof sp.player.activateElement === "function") {
      try { await sp.player.activateElement(); } catch (_) {}
    }
    try {
      const res = await fetch("/api/spotify/play", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          device_id: sp.deviceId || "",
          uris,
          context_uri: contextUri,
          offset_uri: offsetUri,
        }),
      });
      const d = await res.json();
      if (!res.ok) throw new Error(d.detail || "Nu s-a putut porni redarea pe Spotify.");
      setSpPlayIcons(true);
    } catch (err) {
      showToast(err.message);
    }
  }

  function sendSingleSpotifyTrackToConverter(tr) {
    if (!tr || !tr.source_url) return;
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
        <div class="sp-tr-album"></div>
        <div class="sp-tr-actions">
          <button type="button" class="icon-btn sp-like-btn ${tr.liked ? "liked" : ""}" title="Apreciază pe Spotify">${tr.liked ? SVG_HEART_ON : SVG_HEART_OFF}</button>
          <button type="button" class="icon-btn sp-q-btn" title="Adaugă în coada Spotify">${SVG_QUEUE_ADD}</button>
          <button type="button" class="icon-btn sp-dl-btn" title="Trimite în Convertor">${SVG_DL_MINI}</button>
          <span class="tr-dur">${formatDuration(tr.duration)}</span>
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
        try {
          const r = await fetch("/api/spotify/like", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ track_id: tr.id, like: nextLike }),
          });
          if (r.ok) {
            tr.liked = nextLike;
            likeBtn.classList.toggle("liked", nextLike);
            likeBtn.innerHTML = nextLike ? SVG_HEART_ON : SVG_HEART_OFF;
            showToast(nextLike ? "Adăugat la Melodii Apreciate pe Spotify!" : "Eliminat din Melodii Apreciate.");
          }
        } catch (_) {}
      };

      row.querySelector(".sp-q-btn").onclick = async (e) => {
        e.stopPropagation();
        try {
          const r = await fetch("/api/spotify/queue/add", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ uri: tr.uri, device_id: sp.deviceId || "" }),
          });
          if (r.ok) {
            showToast(`Adăugat în coadă: ${tr.title}`);
            if (sp.drawerTab === "queue") loadSpotifyQueue();
          } else {
            showToast("Pornește mai întâi o melodie ca să poți adăuga în coadă.");
          }
        } catch (_) {}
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

  function renderSpTrackTable(tracks, opts = {}) {
    sp._lastRenderOpts = opts;
    sp.currentTracks = tracks || [];
    sp.renderOffset = 0;
    const wrap = el("spTracksContainer");
    wrap.innerHTML = "";
    wrap.scrollTop = 0;
    if (!sp.currentTracks.length) {
      wrap.innerHTML = `<div class="empty-box">Nu există melodii în această listă.</div>`;
      return;
    }

    if (sp.djMix) {
      const head = document.createElement("div");
      head.className = "sp-track-head-dj";
      head.innerHTML = `<span>#</span><span></span><span>Titlu</span><span>BPM</span><span>Key</span><span>Album</span><span></span>`;
      wrap.appendChild(head);
    }

    appendNextSpTrackBatch();
    if (sp.djMix) analyzeSpotifyDjTracks(sp.currentTracks);
  }

  function setActiveSpNav(tabKey) {
    sp.activeTab = tabKey;
    el("btnSpTabHome").classList.toggle("active", tabKey === "home");
    el("btnSpTabLiked").classList.toggle("active", tabKey === "liked");
    el("btnSpTabSearch").classList.toggle("active", tabKey === "search");
    el("spSearchForm").hidden = tabKey !== "search";
    el("spSearchCards").hidden = true;
    el("spLoadMoreRow").hidden = true;
    document.querySelectorAll("#spPlaylistsList .sp-pl-row").forEach((r) => {
      r.classList.toggle("active", `playlist:${r.dataset.plid}` === tabKey);
    });
  }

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

  async function runSpSearch(q) {
    if (!q.trim()) return;
    el("spHeroType").textContent = "CĂUTARE SPOTIFY";
    el("spHeroTitle").textContent = `Rezultate pentru „${q}”`;
    el("spHeroSub").textContent = "Melodii, albume și playlist-uri din catalogul oficial Spotify";
    el("btnSpSendToConverter").hidden = true;
    el("spSearchCards").hidden = true;
    el("spTracksContainer").innerHTML = `<div class="empty-box">Se caută pe Spotify...</div>`;
    try {
      const r = await fetch(`/api/spotify/search?q=${encodeURIComponent(q.trim())}`);
      const d = await r.json();
      if (!r.ok) throw new Error(d.detail || "Eroare la căutare.");
      const tracks = d.tracks || [];
      const albums = d.albums || [];
      const pls = d.playlists || [];

      const cardsWrap = el("spSearchCards");
      cardsWrap.innerHTML = "";
      for (const al of albums.slice(0, 6)) {
        const c = document.createElement("div");
        c.className = "sp-mini-card";
        c.innerHTML = `<img src="${resolveCoverSrc(al.cover_small || al.thumbnail)}" alt="" loading="lazy" decoding="async" /><strong></strong><span></span>`;
        c.querySelector("strong").textContent = al.name;
        c.querySelector("span").textContent = `Album • ${al.artist}`;
        c.onclick = () => loadSpAlbum(al.id);
        cardsWrap.appendChild(c);
      }
      for (const pl of pls.slice(0, 6)) {
        const c = document.createElement("div");
        c.className = "sp-mini-card";
        c.innerHTML = `<img src="${resolveCoverSrc(pl.cover_small || pl.thumbnail)}" alt="" loading="lazy" decoding="async" /><strong></strong><span></span>`;
        c.querySelector("strong").textContent = pl.name;
        c.querySelector("span").textContent = `Playlist • ${pl.total_tracks} piese`;
        c.onclick = () => loadSpPlaylist(pl.id);
        cardsWrap.appendChild(c);
      }
      cardsWrap.hidden = !cardsWrap.children.length;

      if (tracks[0]) el("spHeroCover").src = resolveCoverSrc(tracks[0].thumbnail);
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

      if (sp.connected && sp.user) {
        el("spUserName").textContent = sp.user.display_name || "Spotify";
        el("spUserAvatar").src = resolveCoverSrc(sp.user.avatar);
        el("spPlanBadge").textContent = sp.user.is_premium ? "PREMIUM" : (sp.user.product || "FREE").toUpperCase();
        el("spPlanBadge").classList.toggle("free", !sp.user.is_premium);
        el("spFreeAccountWarn").hidden = sp.user.is_premium;

        initSpotifyWebPlaybackSdk();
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
    refreshSpotifyStatus(true);
    // Activate native WebView2 Low-Memory mode & trim unused working sets for Spotify Live
    fetch("/api/system/trim-ram", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ low_memory: true, trim: true }),
    }).catch(() => {});
  };

  document.addEventListener("DOMContentLoaded", () => {
    if (!el("viewSpotify")) return;

    const tracksWrap = el("spTracksContainer");
    if (tracksWrap) {
      tracksWrap.addEventListener("scroll", () => {
        if (sp.renderOffset >= sp.currentTracks.length) return;
        if (tracksWrap.scrollTop + tracksWrap.clientHeight >= tracksWrap.scrollHeight - 260) {
          appendNextSpTrackBatch();
        }
      }, { passive: true });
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

    el("btnSpTabHome").onclick = loadSpHome;
    el("btnSpTabLiked").onclick = () => loadSpLiked(false);
    el("btnSpTabSearch").onclick = () => {
      setActiveSpNav("search");
      el("spSearchInput").focus();
    };
    el("btnSpRefreshLib").onclick = loadSpPlaylistsSidebar;
    el("btnSpLoadMoreLiked").onclick = () => loadSpLiked(true);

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

    el("btnSpNowDownload").onclick = () => {
      if (sp.currentTrack) sendSingleSpotifyTrackToConverter(sp.currentTrack);
    };
    el("btnSpNowDsp").onclick = () => {
      if (!sp.currentTrack) return;
      window.pauseSpotifyLiveSdk();
      if (typeof previewOnlineItemWithLiveFx === "function") {
        previewOnlineItemWithLiveFx({
          platform: "spotify",
          source_url: sp.currentTrack.source_url,
          title: sp.currentTrack.title,
          artist: sp.currentTrack.artist,
          duration: sp.currentTrack.duration || 0,
          cover_square: sp.currentTrack.cover,
          thumbnail: sp.currentTrack.cover,
        });
        showToast("Redare pornită prin Aura DSP — poți aplica Slowed, 8D, Bass sau EQ din Player!");
      }
    };

    el("btnSpShuffle").onclick = async () => {
      const next = !sp.shuffle;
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
      const r = await fetch("/api/spotify/repeat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode: next, device_id: sp.deviceId || "" }),
      });
      if (r.ok) {
        sp.repeatMode = next;
        syncShuffleRepeatUI();
        const labels = { off: "Repeat oprit", context: "Repeat: Playlist", track: "Repeat: 1 piesă" };
        showToast(labels[next]);
      }
    };

    el("btnSpTogglePlay").onclick = async () => {
      if (!sp.player) {
        showToast("SDK-ul Spotify nu este activ încă.");
        return;
      }
      if (!sp.isPlaying && typeof stopAllAudioExcept === "function") {
        stopAllAudioExcept("spotifySdk");
      }
      try { await sp.player.togglePlay(); } catch (_) {}
    };
    el("btnSpPrev").onclick = () => sp.player && sp.player.previousTrack().catch(() => {});
    el("btnSpNext").onclick = () => sp.player && sp.player.nextTrack().catch(() => {});

    el("spSeekRange").oninput = () => {
      if (!sp.player || !sp.durationMs) return;
      const ms = Math.round((Number(el("spSeekRange").value) / 100) * sp.durationMs);
      sp.positionMs = ms;
      sp.lastSyncTs = Date.now();
      sp.player.seek(ms).catch(() => {});
    };

    el("spVolRange").oninput = () => {
      if (sp.player) sp.player.setVolume(Number(el("spVolRange").value)).catch(() => {});
    };

    el("btnSpOpenLyrics").onclick = () => openSpDrawer("lyrics");
    el("btnSpOpenQueue").onclick = () => openSpDrawer("queue");
    el("btnSpDrawerLyrics").onclick = () => { if (sp.drawerTab !== "lyrics") openSpDrawer("lyrics"); };
    el("btnSpDrawerQueue").onclick = () => { if (sp.drawerTab !== "queue") openSpDrawer("queue"); };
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
