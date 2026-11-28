/* ==================== OFFICIAL SPOTIFY LIVE (WEB PLAYBACK SDK + OAUTH PKCE) ==================== */
(function () {
  const sp = {
    initialized: false,
    connected: false,
    user: null,
    player: null,
    deviceId: "",
    sdkReady: false,
    sdkLoaded: false,
    isPlaying: false,
    positionMs: 0,
    durationMs: 0,
    lastSyncTs: 0,
    currentTrack: null,
    playlists: [],
    activeTab: "home", // home | liked | search | playlist:<id>
    currentTracks: [],
    currentCollectionObj: null,
    likedOffset: 0,
    likedHasMore: false,
    pollTimer: null,
    progressTimer: null,
  };

  const SVG_HEART_OFF = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/></svg>`;
  const SVG_HEART_ON = `<svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" stroke-width="2"><path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/></svg>`;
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
  }

  window.pauseSpotifyLiveSdk = function () {
    if (sp.player && sp.isPlaying) {
      sp.player.pause().catch(() => {});
      setSpPlayIcons(false);
    }
  };

  function updateSpProgressUI() {
    if (!sp.durationMs) {
      el("spCurTime").textContent = "0:00";
      el("spDurTime").textContent = "0:00";
      el("spSeekRange").value = 0;
      return;
    }
    const cur = sp.isPlaying
      ? Math.min(sp.durationMs, sp.positionMs + (Date.now() - sp.lastSyncTs))
      : sp.positionMs;
    el("spCurTime").textContent = formatDuration(cur / 1000);
    el("spDurTime").textContent = formatDuration(sp.durationMs / 1000);
    el("spSeekRange").value = ((cur / sp.durationMs) * 100).toFixed(2);
  }

  function ensureProgressTicker() {
    if (sp.progressTimer) return;
    sp.progressTimer = setInterval(updateSpProgressUI, 450);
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
        el("spDeviceStatus").textContent = "Spotify Connect • Activ";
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
        const playing = !st.paused;

        if (playing && typeof stopAllAudioExcept === "function") {
          stopAllAudioExcept("spotifySdk");
        }
        setSpPlayIcons(playing);

        if (tr) {
          const imgs = (tr.album && tr.album.images) || [];
          const cov = imgs[0] ? imgs[0].url : "";
          const artists = (tr.artists || []).map((a) => a.name).join(", ");
          sp.currentTrack = {
            id: tr.id,
            uri: tr.uri,
            title: tr.name,
            artist: artists,
            cover: cov,
            source_url: tr.id ? `https://open.spotify.com/track/${tr.id}` : "",
          };
          el("spNowCover").src = resolveCoverSrc(cov);
          el("spNowTitle").textContent = tr.name;
          el("spNowArtist").textContent = artists;
          el("btnSpNowDownload").hidden = !tr.id;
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

  function renderSpTrackTable(tracks, { contextUri = "", allowPlayContext = false } = {}) {
    sp.currentTracks = tracks || [];
    const wrap = el("spTracksContainer");
    wrap.innerHTML = "";
    if (!sp.currentTracks.length) {
      wrap.innerHTML = `<div class="empty-box">Nu există melodii în această listă.</div>`;
      return;
    }

    sp.currentTracks.forEach((tr, idx) => {
      const row = document.createElement("div");
      row.className = "sp-track-row";
      row.dataset.uri = tr.uri || "";
      row.innerHTML = `
        <span class="sp-tr-idx">${idx + 1}</span>
        <img class="sp-tr-img" src="${resolveCoverSrc(tr.cover_small || tr.thumbnail)}" alt="" loading="lazy" />
        <div style="min-width:0">
          <div class="sp-tr-title"></div>
          <div class="sp-tr-artist"></div>
        </div>
        <div class="sp-tr-album"></div>
        <div class="sp-tr-actions">
          <button type="button" class="icon-btn sp-like-btn ${tr.liked ? "liked" : ""}" title="Apreciază pe Spotify">${tr.liked ? SVG_HEART_ON : SVG_HEART_OFF}</button>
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

      row.querySelector(".sp-dl-btn").onclick = (e) => {
        e.stopPropagation();
        sendSingleSpotifyTrackToConverter(tr);
      };

      wrap.appendChild(row);
    });
    highlightActiveRow();
  }

  function setActiveSpNav(tabKey) {
    sp.activeTab = tabKey;
    el("btnSpTabHome").classList.toggle("active", tabKey === "home");
    el("btnSpTabLiked").classList.toggle("active", tabKey === "liked");
    el("btnSpTabSearch").classList.toggle("active", tabKey === "search");
    el("spSearchForm").hidden = tabKey !== "search";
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
      renderSpTrackTable(combined);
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
      for (const pl of sp.playlists) {
        const item = document.createElement("div");
        item.className = "sp-pl-row";
        item.dataset.plid = pl.id;
        item.innerHTML = `
          <img class="sp-pl-cov" src="${resolveCoverSrc(pl.thumbnail)}" alt="" loading="lazy" />
          <div style="min-width:0">
            <div class="sp-pl-name"></div>
            <div class="sp-pl-sub"></div>
          </div>
        `;
        item.querySelector(".sp-pl-name").textContent = pl.name;
        item.querySelector(".sp-pl-sub").textContent = `${pl.total_tracks} piese${pl.public ? "" : " • Privat"}`;
        item.onclick = () => loadSpPlaylist(pl.id);
        wrap.appendChild(item);
      }
    } catch (_) {
      wrap.innerHTML = `<div class="empty-box" style="padding:14px;font-size:0.74rem">Nu s-au putut încărca playlist-urile.</div>`;
    }
  }

  async function runSpSearch(q) {
    if (!q.trim()) return;
    el("spHeroType").textContent = "CĂUTARE SPOTIFY";
    el("spHeroTitle").textContent = `Rezultate pentru „${q}”`;
    el("spHeroSub").textContent = "Catalog oficial Spotify";
    el("btnSpSendToConverter").hidden = true;
    el("spTracksContainer").innerHTML = `<div class="empty-box">Se caută pe Spotify...</div>`;
    try {
      const r = await fetch(`/api/spotify/search?q=${encodeURIComponent(q.trim())}`);
      const d = await r.json();
      if (!r.ok) throw new Error(d.detail || "Eroare la căutare.");
      const tracks = d.tracks || [];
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
  };

  document.addEventListener("DOMContentLoaded", () => {
    if (!el("viewSpotify")) return;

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

    el("btnSpSendToConverter").onclick = () => {
      if (!sp.currentCollectionObj || !sp.currentCollectionObj.tracks.length) return;
      switchView("studio");
      renderCollectionLeft(sp.currentCollectionObj);
      showToast(`Încărcat în Convertor: ${sp.currentCollectionObj.title} (${sp.currentCollectionObj.tracks.length} piese)`);
    };

    el("btnSpNowDownload").onclick = () => {
      if (sp.currentTrack) sendSingleSpotifyTrackToConverter(sp.currentTrack);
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
  });
})();
