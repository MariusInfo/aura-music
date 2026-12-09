/* ==================== OFFICIAL SPOTIFY LIVE (WEB PLAYBACK SDK + OAUTH PKCE) ==================== */
(function () {
  const sp = {
    initialized: false,
    connected: false,
    user: null,
    player: null,
    deviceId: "",
    activeDeviceName: "NOXTRIX",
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
    cardsFilter: "all", // all | artists | albums | singles | appears_on | playlists
    cardsData: { query: "", artists: [], albums: [], singles: [], appears_on: [], playlists: [], playlistOffset: 10, hasMorePlaylists: true, showArtistsTab: true },
    artistDiscog: { artistId: "", nextOffset: 8, hasMore: false, loading: false },
    navHistory: { backStack: [], forwardStack: [], current: null },
    homeData: null,
    homeFilter: "all", // all | music | podcasts
    homeTableExpanded: false,
    homeRefreshInFlight: false,
    lastHomeRefreshToastTs: 0,
    whatsNewData: null,
    whatsNewFilter: "all", // all | music | podcasts
    artistShowAllTracks: false,
    sidebarTab: "playlists", // playlists | artists | albums
    sidebarSearch: "",
    sidebarArtists: [],
    sidebarAlbums: [],
    sortState: { col: "", dir: 0 }, // dir: 0=default, 1=asc, -1=desc
    selectedUris: new Set(),
    lastSelectedIdx: -1,
    dragPayloadUris: [],
    dragSourceIdx: -1,
    dragPlaylistId: "",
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
  const SVG_PLAY_TRI = `<svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><polygon points="6 4 20 12 6 20 6 4"/></svg>`;

  function upgradeSpotifyArtUrl(url) {
    const u = String(url || "").trim();
    if (!u) return "";
    if (u.includes("mosaic.scdn.co/60/")) return u.replace("mosaic.scdn.co/60/", "mosaic.scdn.co/300/");
    if (u.includes("ab67616d00004851")) return u.replace("ab67616d00004851", "ab67616d0000b273");
    return u;
  }

  function pickHdCover(item) {
    if (!item) return "";
    return upgradeSpotifyArtUrl(item.thumbnail || item.cover_square || item.avatar || item.cover_small || "");
  }

  function resolveSpImg(url) {
    const u = upgradeSpotifyArtUrl(url);
    if (!u) return DEFAULT_COVER_SVG;
    // Load official Spotify CDN artwork directly over HTTP/2/3 (avoids localhost HTTP/1.1 6-connection queue!)
    if (/^https:\/\/([a-z0-9-]+\.)?(scdn\.co|spotifycdn\.com)\//i.test(u)) {
      return u;
    }
    return typeof window.resolveCoverSrc === "function" ? window.resolveCoverSrc(u) : u;
  }
  window.resolveSpImg = resolveSpImg;

  function getRecentVisits() {
    try {
      const raw = JSON.parse(localStorage.getItem("aura_sp_recent_visits") || "[]");
      if (!Array.isArray(raw)) return [];
      return raw.map((it) => (it && it.thumbnail ? { ...it, thumbnail: upgradeSpotifyArtUrl(it.thumbnail) } : it));
    } catch (_) {
      return [];
    }
  }

  function recordRecentVisit(item) {
    if (!item || !item.kind || !item.id || !item.name) return;
    const list = getRecentVisits().filter((x) => !(x.kind === item.kind && x.id === item.id));
    list.unshift({
      kind: item.kind,
      id: item.id,
      name: item.name,
      sub: item.sub || "",
      thumbnail: item.thumbnail || "",
      uri: item.uri || "",
      ts: Date.now(),
    });
    try {
      localStorage.setItem("aura_sp_recent_visits", JSON.stringify(list.slice(0, 10)));
    } catch (_) {}
  }

  function updateNavHistoryUI() {
    const bBack = el("btnSpNavBack");
    const bFwd = el("btnSpNavForward");
    if (bBack) bBack.disabled = sp.navHistory.backStack.length === 0;
    if (bFwd) bFwd.disabled = sp.navHistory.forwardStack.length === 0;
    const crumb = el("spNavCrumb");
    if (crumb && sp.navHistory.current) {
      crumb.textContent = sp.navHistory.current.label || "Spotify";
    }
  }

  function routeEquals(a, b) {
    if (!a || !b) return false;
    return a.type === b.type && (a.id || "") === (b.id || "") && (a.q || "") === (b.q || "");
  }

  function pushNavRoute(route, fromHistory = false) {
    if (!route) return;
    if (!fromHistory) {
      if (sp.navHistory.current && !routeEquals(sp.navHistory.current, route)) {
        sp.navHistory.backStack.push(sp.navHistory.current);
        if (sp.navHistory.backStack.length > 50) sp.navHistory.backStack.shift();
        sp.navHistory.forwardStack = [];
      }
      sp.navHistory.current = route;
    } else {
      sp.navHistory.current = route;
    }
    updateNavHistoryUI();
  }

  function executeRoute(route) {
    if (!route) return;
    const opts = { fromHistory: true };
    if (route.type === "home") return loadSpHome(opts);
    if (route.type === "liked") return loadSpLiked(false, opts);
    if (route.type === "playlist" && route.id) return loadSpPlaylist(route.id, opts);
    if (route.type === "album" && route.id) return loadSpAlbum(route.id, opts);
    if (route.type === "artist" && route.id) return loadSpArtist(route.id, opts);
    if (route.type === "whatsnew") return loadSpWhatsNew(false, opts);
    if (route.type === "stats") {
      setActiveSpNav("stats");
      pushNavRoute(route, true);
      if (window.AuraSpotifyWrapped) window.AuraSpotifyWrapped.openStatsTab();
      return;
    }
    if (route.type === "search") {
      setActiveSpNav("search");
      pushNavRoute(route, true);
      if (route.q && el("spSearchInput")) {
        el("spSearchInput").value = route.q;
        runSpSearch(route.q, opts);
      }
    }
  }

  function spNavBack() {
    if (!sp.navHistory.backStack.length) return;
    if (sp.navHistory.current) sp.navHistory.forwardStack.push(sp.navHistory.current);
    const prev = sp.navHistory.backStack.pop();
    executeRoute(prev);
  }

  function spNavForward() {
    if (!sp.navHistory.forwardStack.length) return;
    if (sp.navHistory.current) sp.navHistory.backStack.push(sp.navHistory.current);
    const next = sp.navHistory.forwardStack.pop();
    executeRoute(next);
  }

  async function openArtistByIdOrName(artistId, artistName) {
    if (artistId) {
      return loadSpArtist(artistId);
    }
    const clean = String(artistName || "").split(",")[0].trim();
    if (!clean) return;
    try {
      const r = await fetch(`/api/spotify/artist/resolve?name=${encodeURIComponent(clean)}`);
      const d = await r.json();
      if (d && d.id) return loadSpArtist(d.id);
    } catch (_) {}
    showToast(`Nu s-a putut deschide profilul artistului ${clean}.`);
  }

  function populateArtistLinks(targetEl, artistsMeta, fallbackStr = "") {
    if (!targetEl) return;
    targetEl.innerHTML = "";
    const list = Array.isArray(artistsMeta) && artistsMeta.length
      ? artistsMeta
      : String(fallbackStr || "")
          .split(",")
          .map((s) => ({ id: "", name: s.trim() }))
          .filter((a) => a.name);
    if (!list.length) {
      targetEl.textContent = fallbackStr || "";
      return;
    }
    list.forEach((ar, idx) => {
      if (idx > 0) targetEl.appendChild(document.createTextNode(", "));
      const spLink = document.createElement("span");
      spLink.className = "sp-link-inline";
      spLink.textContent = ar.name;
      spLink.title = `Deschide artistul ${ar.name}`;
      spLink.onclick = (e) => {
        e.stopPropagation();
        openArtistByIdOrName(ar.id, ar.name);
      };
      targetEl.appendChild(spLink);
    });
  }

  const SVG_PIN = `<svg width="11" height="11" viewBox="0 0 24 24" fill="currentColor"><path d="M16 3a1 1 0 0 1 .7.3l4 4a1 1 0 0 1-.1 1.5l-3.4 2.5-.6 3.5a1 1 0 0 1-1.7.5L11 11.4l-6.3 6.3-1.4-1.4L9.6 10 5.7 6.1a1 1 0 0 1 .5-1.7l3.5-.6L12.2.4A1 1 0 0 1 13.7.3l2.3 2.7z"/></svg>`;

  function getPinnedPlaylistIds() {
    try {
      const arr = JSON.parse(localStorage.getItem("aura_sp_pinned_playlists") || "[]");
      return Array.isArray(arr) ? arr : [];
    } catch (_) {
      return [];
    }
  }

  function isPlaylistPinned(plId) {
    return getPinnedPlaylistIds().includes(plId);
  }

  function togglePinPlaylist(plId) {
    if (!plId) return;
    const cur = getPinnedPlaylistIds();
    const idx = cur.indexOf(plId);
    let pinned = false;
    if (idx >= 0) cur.splice(idx, 1);
    else { cur.unshift(plId); pinned = true; }
    try { localStorage.setItem("aura_sp_pinned_playlists", JSON.stringify(cur)); } catch (_) {}
    renderSpSidebar();
    showToast(pinned ? "Playlist fixat în partea de sus!" : "Fixare anulată.");
  }

  function getLocalFolders() {
    try {
      const arr = JSON.parse(localStorage.getItem("aura_sp_folders") || "[]");
      return Array.isArray(arr) ? arr : [];
    } catch (_) {
      return [];
    }
  }

  function setLocalFolders(list) {
    try { localStorage.setItem("aura_sp_folders", JSON.stringify(list)); } catch (_) {}
  }

  function saveLocalFolder(folderId, name) {
    const folders = getLocalFolders();
    if (folderId) {
      const f = folders.find((x) => x.id === folderId);
      if (f) f.name = name;
    } else {
      folders.push({ id: `fld_${Date.now()}`, name, open: true, playlistIds: [] });
    }
    setLocalFolders(folders);
    renderSpSidebar();
    showToast(folderId ? `Folder redenumit: ${name}` : `Folder creat: ${name}`);
  }

  function deleteLocalFolder(folderId) {
    const folders = getLocalFolders().filter((x) => x.id !== folderId);
    setLocalFolders(folders);
    renderSpSidebar();
    showToast("Folder local șters (playlist-urile au fost păstrate).");
  }

  function assignPlaylistToFolder(plId, folderId) {
    if (!plId) return;
    const folders = getLocalFolders();
    for (const f of folders) {
      f.playlistIds = (f.playlistIds || []).filter((id) => id !== plId);
      if (folderId && f.id === folderId) {
        f.playlistIds.push(plId);
        f.open = true;
      }
    }
    setLocalFolders(folders);
    renderSpSidebar();
    const tgt = folders.find((x) => x.id === folderId);
    showToast(tgt ? `Mutat în folderul „${tgt.name}”` : "Scos din folder.");
  }

  function isCurrentPlaylistOwned() {
    const col = sp.currentCollectionObj;
    if (!col || col.content_type !== "playlist" || !col.id || col.id === "liked_songs") return false;
    const myUid = sp.user ? sp.user.id : "";
    return Boolean(myUid && (col.owner_id === myUid || col.collaborative));
  }

  async function addTracksToPlaylist(plId, uris, plName = "") {
    if (!plId || !uris || !uris.length) return false;
    try {
      const r = await fetch(`/api/spotify/playlists/${encodeURIComponent(plId)}/tracks`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ uris }),
      });
      const d = await r.json();
      if (!r.ok) throw new Error(d.detail || "Nu s-au putut adăuga piesele.");
      const cnt = d.added || uris.length;
      showToast(`Adăugate ${cnt} ${cnt === 1 ? "piesă" : "piese"} în ${plName || "playlist"}!`);
      if (sp.activeTab === `playlist:${plId}`) {
        setTimeout(() => loadSpPlaylist(plId, { fromHistory: true }), 450);
      } else {
        loadSpPlaylistsSidebar();
      }
      return true;
    } catch (err) {
      showToast(err.message);
      return false;
    }
  }

  async function removeTracksFromPlaylist(plId, uris) {
    if (!plId || !uris || !uris.length) return false;
    try {
      const snap = (sp.currentCollectionObj && sp.currentCollectionObj.id === plId) ? (sp.currentCollectionObj.snapshot_id || "") : "";
      const r = await fetch(`/api/spotify/playlists/${encodeURIComponent(plId)}/tracks`, {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ uris, snapshot_id: snap }),
      });
      const d = await r.json();
      if (!r.ok) throw new Error(d.detail || "Nu s-au putut elimina piesele.");
      const rmSet = new Set(uris);
      sp.allTracks = sp.allTracks.filter((t) => !rmSet.has(t.uri));
      if (sp.currentCollectionObj && sp.currentCollectionObj.id === plId) {
        sp.currentCollectionObj.tracks = sp.allTracks;
        if (d.snapshot_id) sp.currentCollectionObj.snapshot_id = d.snapshot_id;
      }
      clearTrackSelection();
      renderSpTrackTable(sp.allTracks, sp._lastRenderOpts || {}, false);
      showToast(`Eliminate ${uris.length} ${uris.length === 1 ? "piesă" : "piese"} din playlist.`);
      loadSpPlaylistsSidebar();
      return true;
    } catch (err) {
      showToast(err.message);
      return false;
    }
  }

  function formatRelativeDateAdded(isoStr) {
    if (!isoStr) return "";
    const dt = new Date(isoStr);
    if (Number.isNaN(dt.getTime())) return "";
    const diffMs = Date.now() - dt.getTime();
    const days = Math.floor(diffMs / 86400000);
    if (days <= 0) return "azi";
    if (days === 1) return "ieri";
    if (days < 7) return `acum ${days} zile`;
    if (days < 28) {
      const wks = Math.floor(days / 7);
      return wks === 1 ? "acum 1 săpt." : `acum ${wks} săpt.`;
    }
    return dt.toLocaleDateString("ro-RO", { day: "numeric", month: "short", year: "numeric" });
  }

  function syncSelectionUI() {
    const count = sp.selectedUris.size;
    const pill = el("spSelectionPill");
    const cntEl = el("spSelectionCount");
    if (pill) pill.hidden = count < 2;
    if (cntEl) cntEl.textContent = `${count} selectate`;
    document.querySelectorAll("#spTracksContainer .sp-track-row").forEach((r) => {
      r.classList.toggle("selected", Boolean(r.dataset.uri && sp.selectedUris.has(r.dataset.uri)));
    });
  }

  function clearTrackSelection() {
    sp.selectedUris.clear();
    sp.lastSelectedIdx = -1;
    syncSelectionUI();
  }

  function getSelectedTrackObjects(fallbackTrack = null) {
    if (sp.selectedUris.size > 0) {
      const arr = sp.currentTracks.filter((t) => t.uri && sp.selectedUris.has(t.uri));
      if (arr.length) return arr;
    }
    return fallbackTrack ? [fallbackTrack] : [];
  }

  function formatSpReleaseDate(dateStr) {
    if (!dateStr) return "";
    const parts = String(dateStr).split("-");
    if (parts.length === 1) return parts[0];
    const dt = new Date(dateStr);
    if (Number.isNaN(dt.getTime())) return dateStr;
    return dt.toLocaleDateString("ro-RO", { day: "numeric", month: "short", year: "numeric" });
  }

  function el(id) {
    return document.getElementById(id);
  }

  function setEmptyBoxText(container, text, cssText = "") {
    if (!container) return;
    container.innerHTML = "";
    const div = document.createElement("div");
    div.className = "empty-box";
    if (cssText) div.style.cssText = cssText;
    div.textContent = String(text || "");
    container.appendChild(div);
  }

  function setSpPlayIcons(playing) {
    const prevPlaying = Boolean(sp.isPlaying);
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
        sp.currentTrack ? sp.currentTrack.title : "Spotify",
        sp.currentTrack ? sp.currentTrack.artist : ""
      );
    }
    highlightActiveRow();
    if (!prevPlaying && Boolean(playing) && window.AuraAudioFocus && typeof window.AuraAudioFocus.onMusicPlayStarted === "function") {
      window.AuraAudioFocus.onMusicPlayStarted("spotify");
    }
    if (prevPlaying !== Boolean(playing) && window.AuraSpotifyJam && typeof window.AuraSpotifyJam.onLocalPlaybackEvent === "function") {
      window.AuraSpotifyJam.onLocalPlaybackEvent("play_pause");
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

  function seekSpotifyToMs(ms, opts = {}) {
    const clamped = Math.max(0, Math.round(ms || 0));
    sp.positionMs = clamped;
    sp.lastSyncTs = Date.now();
    if (isUsingNative320()) {
      sendLibrespotCmd("seek", clamped);
    } else if (sp.player) {
      sp.player.seek(clamped).catch(() => {});
    }
    if (!opts.fromJamSync && window.AuraSpotifyJam && typeof window.AuraSpotifyJam.onLocalPlaybackEvent === "function") {
      window.AuraSpotifyJam.onLocalPlaybackEvent("manual_seek", clamped);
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
      else if (action === "play") sendLibrespotCmd("resume").then(() => setTimeout(pollLibrespotState, 180));
      else if (action === "pause") sendLibrespotCmd("pause").then(() => setTimeout(pollLibrespotState, 180));
      else if (action === "toggle") sendLibrespotCmd("playpause").then(() => setTimeout(pollLibrespotState, 180));
      return;
    }
    if (!sp.player) return;
    if (action === "prev") sp.player.previousTrack().catch(() => {});
    else if (action === "next") sp.player.nextTrack().catch(() => {});
    else if (action === "play") sp.player.resume().catch(() => {});
    else if (action === "pause") sp.player.pause().catch(() => {});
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

  window.AuraSpotifyAudioFocus = {
    isPlaying: () => Boolean(sp.isPlaying),
    pause: () => window.pauseSpotifyLiveSdk(false),
    play: () => window.handleSpotifyMediaCommand("play"),
    getVolume: () => (sp.volMuted ? 0 : Number(sp.volUi || 0)),
    setDuckVolume: (v) => applySpotifyUiVolume(v, { immediate: true, skipSave: true }),
  };

  function updateSpLyricsHighlight(curSec) {
    if (window.AuraSpLyrics && typeof window.AuraSpLyrics.highlightAtSec === "function") {
      if (sp.drawerTab === "lyrics") window.AuraSpLyrics.highlightAtSec(curSec);
      return;
    }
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
        n.scrollIntoView({ behavior: document.body.classList.contains("eco-ram-mode") ? "auto" : "smooth", block: "center" });
      } else if (!act) {
        n.classList.remove("active");
      }
    });
  }

  async function loadLyricsForCurrentSpotifyTrack(tr) {
    if (!tr || !tr.title) return;
    if (window.AuraSpLyrics && typeof window.AuraSpLyrics.ensureLyricsForTrack === "function") {
      return window.AuraSpLyrics.ensureLyricsForTrack(tr, false);
    }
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
    box.innerHTML = "";
    const loadingMsg = document.createElement("div");
    loadingMsg.className = "mp-lyrics-empty";
    loadingMsg.textContent = `Se caută versuri sincronizate pentru ${tr.title}...`;
    box.appendChild(loadingMsg);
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
        badge.style.cssText = "font-family:'JetBrains Mono',monospace;font-size:10px;font-weight:700;color:var(--accent-2);letter-spacing:0.08em;margin-bottom:6px;opacity:0.9";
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
          <img class="sp-pl-cov" src="${resolveSpImg(tr.cover_small || tr.thumbnail)}" alt="" loading="lazy" decoding="async" />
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
    if (el("spDrawerNowPane")) el("spDrawerNowPane").hidden = sp.drawerTab !== "now";
    el("spDrawerLyricsPane").hidden = sp.drawerTab !== "lyrics";
    el("spDrawerQueuePane").hidden = sp.drawerTab !== "queue";
    if (el("spDrawerFriendsPane")) el("spDrawerFriendsPane").hidden = sp.drawerTab !== "friends";

    if (el("btnSpDrawerNow")) el("btnSpDrawerNow").classList.toggle("active", sp.drawerTab === "now");
    el("btnSpDrawerLyrics").classList.toggle("active", sp.drawerTab === "lyrics");
    el("btnSpDrawerQueue").classList.toggle("active", sp.drawerTab === "queue");
    if (el("btnSpDrawerFriends")) el("btnSpDrawerFriends").classList.toggle("active", sp.drawerTab === "friends");

    if (el("btnSpOpenNowPlaying")) el("btnSpOpenNowPlaying").classList.toggle("active", sp.drawerTab === "now");
    el("btnSpOpenLyrics").classList.toggle("active", sp.drawerTab === "lyrics");
    el("btnSpOpenQueue").classList.toggle("active", sp.drawerTab === "queue");
    if (el("btnSpOpenFriends")) el("btnSpOpenFriends").classList.toggle("active", sp.drawerTab === "friends");

    if (sp.drawerTab === "now" && window.AuraSpLyrics) {
      window.AuraSpLyrics.updateNowPlayingPanel(true);
    }
    if (sp.drawerTab === "friends" && window.AuraSpotifyJam) {
      window.AuraSpotifyJam.renderFriendsPane();
    }
    if (sp.drawerTab === "lyrics" && sp.currentTrack) {
      if (window.AuraSpLyrics) window.AuraSpLyrics.ensureLyricsForTrack(sp.currentTrack, false);
      else loadLyricsForCurrentSpotifyTrack(sp.currentTrack);
    }
    if (sp.drawerTab === "lyrics" && window.AuraAchievements) window.AuraAchievements.track("karaoke_open");
    if (sp.drawerTab === "queue") loadSpotifyQueue();
  }

  function setSpDeviceStatusText(txt) {
    const lbl = el("spDeviceStatusLabel");
    if (lbl) {
      lbl.textContent = txt;
    } else if (el("spDeviceStatus")) {
      el("spDeviceStatus").textContent = txt;
    }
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
        setSpDeviceStatusText(`Lossless 24-bit${ramTxt}`);
      } else if (sp.sdkReady) {
        setSpDeviceStatusText(
          sp.activeDeviceName && sp.activeDeviceName !== "NOXTRIX"
            ? `Connect • ${sp.activeDeviceName}`
            : "AAC 256k • NOXTRIX"
        );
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
      artists: Array.isArray(trMeta.artists)
        ? trMeta.artists
        : (Array.isArray(trMeta.artists_meta) ? trMeta.artists_meta : []),
      album: trMeta.album || "",
      cover: cov,
      duration: Number(trMeta.duration || 0),
      source_url: trMeta.source_url || (tid ? `https://open.spotify.com/track/${tid}` : ""),
    };
    el("spNowCover").src = resolveSpImg(cov);
    el("spNowTitle").textContent = trMeta.title;
    populateArtistLinks(el("spNowArtist"), sp.currentTrack.artists, artists);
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
    if (changed && window.AuraSpotifyJam && typeof window.AuraSpotifyJam.onLocalPlaybackEvent === "function") {
      window.AuraSpotifyJam.onLocalPlaybackEvent("track_change");
    }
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
    if (sp.currentTrack) {
      window.AuraSpotifyJam?.onLocalPlaybackEvent?.("startup");
    }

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
    sp.activeDeviceName = "NOXTRIX";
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
        const devIco = dev.type === "Smartphone" ? "📱" : (dev.type === "Speaker" ? "🔊" : "💻");
        b.innerHTML = `<span class="sp-dev-name-wrap">${isCurrent ? '<span class="sp-dev-dot"></span>' : ''}${devIco} <b class="sp-dev-nm" style="font-weight:600"></b></span><small>${dev.is_active ? "Activ" : (dev.type || "")}</small>`;
        b.querySelector(".sp-dev-nm").textContent = dev.name || "Spotify Device";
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
            body: JSON.stringify({ device_id: dev.id, play: true }),
          });
          showToast(`Redare transferată instant pe: ${dev.name}`);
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

    // Spotify Live Crossfade (either DJ Mix fade OR Audio Engine Pro Crossfade 1–12s)
    const proCfSec = (window.AuraProAudio && typeof window.AuraProAudio.getCrossfadeSec === "function")
      ? window.AuraProAudio.getCrossfadeSec()
      : 0;
    const effectiveFadeSec = sp.djMix ? sp.djFadeSec : proCfSec;
    const jamSoc = window.AuraFirebaseSocial;
    const jamState = jamSoc && typeof jamSoc.getState === "function" ? jamSoc.getState() : null;
    const jamHostHasQueue = Boolean(
      jamSoc &&
      typeof jamSoc.isJamHost === "function" &&
      jamSoc.isJamHost() &&
      jamState &&
      jamState.jamRoom &&
      Array.isArray(jamState.jamRoom.queue) &&
      jamState.jamRoom.queue.length > 0
    );
    if (
      effectiveFadeSec > 0 &&
      sp.isPlaying &&
      (isUsingNative320() || sp.player) &&
      !sp.djTransitionRunning &&
      !jamHostHasQueue &&
      sp.repeatMode !== "track" &&
      sp.durationMs > (effectiveFadeSec + 6) * 1000 &&
      sp.durationMs - cur <= effectiveFadeSec * 1000
    ) {
      runSpotifyDjAutoFade(effectiveFadeSec);
    }
  }

  async function runSpotifyDjAutoFade(fadeOverrideSec = null) {
    if (sp.djTransitionRunning || (!isUsingNative320() && !sp.player)) return;
    const fadeSec = Number(fadeOverrideSec || sp.djFadeSec || 4);
    const keepRunning = () => sp.isPlaying && (sp.djMix || (window.AuraProAudio && window.AuraProAudio.getCrossfadeSec() > 0));
    sp.djTransitionRunning = true;
    const targetVol = sp.volMuted ? 0 : sp.volUi;
    const fadeOutMs = Math.max(1200, Math.round(fadeSec * 650));
    const steps = 14;
    try {
      if (targetVol > 0.004) {
        for (let i = 1; i <= steps; i++) {
          if (!keepRunning()) break;
          const p = i / steps;
          const v = Math.max(0.03, Math.cos(p * Math.PI * 0.5) * targetVol);
          await setSpotifyVolumeNorm(v, true);
          await new Promise((res) => setTimeout(res, Math.round(fadeOutMs / steps)));
        }
      }
      if (keepRunning()) {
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
    if (sp.homeData) {
      for (const t of sp.homeData.recent || []) {
        if (t && t.id === trackId) t.liked = isLiked;
      }
      for (const t of sp.homeData.top || []) {
        if (t && t.id === trackId) t.liked = isLiked;
      }
    }
    document.querySelectorAll(`#spTracksContainer .sp-track-row[data-tid="${CSS.escape(trackId)}"] .sp-like-btn`).forEach((b) => {
      b.classList.toggle("liked", isLiked);
      b.innerHTML = isLiked ? SVG_HEART_ON : SVG_HEART_OFF;
    });
    document.querySelectorAll(`#spHomeContinueWrap .sp-continue-row[data-tid="${CSS.escape(trackId)}"] .sp-cont-like-btn`).forEach((b) => {
      b.classList.toggle("liked", isLiked);
      b.innerHTML = isLiked ? SVG_HEART_ON : SVG_HEART_OFF;
      b.title = isLiked ? "Elimină din Melodii Apreciate" : "Apreciază melodia";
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
        if (isAct) {
          idxEl.innerHTML = `<span class="sp-eq-bars ${sp.isPlaying ? "" : "eq-paused"}" aria-label="${sp.isPlaying ? "Redare" : "Pauză"}"><i></i><i></i><i></i></span>`;
        } else {
          idxEl.textContent = r.dataset.rownum || "";
        }
      }
    });
    document.querySelectorAll("#spHomeContinueWrap .sp-continue-row").forEach((r) => {
      r.classList.toggle("playing", Boolean(curUri && r.dataset.uri === curUri));
    });
    document.querySelectorAll("#spHomeCarousels .sp-carousel-card[data-uri]").forEach((c) => {
      c.classList.toggle("is-playing-card", Boolean(curUri && c.dataset.uri === curUri));
    });
  }

  function initSpotifyWebPlaybackSdk() {
    if (sp.engineMode === "librespot" && sp.librespotAuth) return;
    if (sp.player || !sp.connected) return;
    if (sp.user && !sp.user.is_premium) {
      setSpDeviceStatusText("Cont Free (Fără SDK)");
      return;
    }

    const createPlayer = () => {
      if (sp.player || !window.Spotify || !window.Spotify.Player) return;
      if (sp.engineMode === "librespot" && sp.librespotAuth) return;
      setSpDeviceStatusText("Se conectează SDK...");

      sp.player = new window.Spotify.Player({
        name: "NOXTRIX",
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
        setSpDeviceStatusText("Dispozitiv offline");
      });

      sp.player.addListener("initialization_error", ({ message }) => {
        setSpDeviceStatusText("DRM/SDK indisponibil");
        console.warn("Spotify SDK init error:", message);
      });

      sp.player.addListener("authentication_error", ({ message }) => {
        setSpDeviceStatusText("Reautentifică contul");
        console.warn("Spotify SDK auth error:", message);
      });

      sp.player.addListener("account_error", () => {
        setSpDeviceStatusText("Necesită Spotify Premium");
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
      setSpDeviceStatusText("Pornire SDK...");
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
    const { contextUri = "", allowPlayContext = false, groupByDisc = false, showDateAdded = false, playlistId = "" } = opts;
    const isOwnedPl = Boolean(playlistId && isCurrentPlaylistOwned());
    const canReorder = isOwnedPl && !sp.sortState.dir && !(el("spFilterInput") && el("spFilterInput").value.trim());
    const frag = document.createDocumentFragment();
    let lastDisc = startIdx > 0 && tracks[startIdx - 1] ? Number(tracks[startIdx - 1].disc_number || 1) : 0;
    for (let idx = startIdx; idx < endIdx; idx++) {
      const tr = tracks[idx];
      if (groupByDisc) {
        const curDisc = Number(tr.disc_number || 1);
        if (curDisc !== lastDisc) {
          lastDisc = curDisc;
          const discDiv = document.createElement("div");
          discDiv.className = "sp-disc-divider";
          discDiv.innerHTML = `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><circle cx="12" cy="12" r="3"/></svg><span>Disc ${curDisc}</span>`;
          frag.appendChild(discDiv);
        }
      }
      const dj = sp.djMeta[tr.id] || {};
      const row = document.createElement("div");
      const isSelected = Boolean(tr.uri && sp.selectedUris.has(tr.uri));
      row.className = `sp-track-row ${sp.djMix ? "dj-mode" : ""} ${showDateAdded ? "has-date-added" : ""} ${isSelected ? "selected" : ""}`;
      row.dataset.uri = tr.uri || "";
      row.dataset.tid = tr.id || "";
      row.dataset.rownum = String(idx + 1);
      row.dataset.idx = String(idx);
      row.draggable = true;
      const isRowLiked = Boolean(tr.liked || (tr.id && sp.likedIds.has(tr.id)));
      const djCols = sp.djMix
        ? `<span class="dj-bpm-cell">${dj.bpm || "..."}</span><span>${
            dj.camelot
              ? `<span class="dj-camelot-badge" style="background:${dj.color || "var(--accent-2)"}">${dj.camelot}</span>`
              : `<span class="dj-bpm-cell">—</span>`
          }</span>`
        : "";
      const addedCol = showDateAdded
        ? `<div class="sp-tr-added hide-md" title="${tr.added_at || ""}">${formatRelativeDateAdded(tr.added_at)}</div>`
        : "";
      row.innerHTML = `
        <span class="sp-tr-idx">${idx + 1}</span>
        <img class="sp-tr-img" src="${resolveSpImg(tr.cover_small || tr.thumbnail)}" alt="" loading="lazy" decoding="async" />
        <div style="min-width:0">
          <div class="sp-tr-title"></div>
          <div class="sp-tr-artist"></div>
        </div>
        ${djCols}
        <div class="sp-tr-album hide-sm"></div>
        ${addedCol}
        <div class="sp-tr-actions">
          <button type="button" class="icon-btn sp-like-btn ${isRowLiked ? "liked" : ""}" title="Apreciază pe Spotify">${isRowLiked ? SVG_HEART_ON : SVG_HEART_OFF}</button>
          <button type="button" class="icon-btn sp-q-btn" title="Adaugă în coada Spotify">${SVG_QUEUE_ADD}</button>
          <button type="button" class="icon-btn sp-dl-btn" title="Deschide în Convertor">${SVG_CONV_SLIDERS}</button>
          <span class="tr-dur tnum">${formatDuration(tr.duration)}</span>
        </div>
      `;
      row.querySelector(".sp-tr-title").textContent = tr.title;
      populateArtistLinks(row.querySelector(".sp-tr-artist"), tr.artists_meta, tr.artist);
      const albumCell = row.querySelector(".sp-tr-album");
      if (tr.album && tr.album_id) {
        const alSpan = document.createElement("span");
        alSpan.className = "sp-link-inline";
        alSpan.textContent = tr.album;
        alSpan.title = `Deschide albumul ${tr.album}`;
        alSpan.onclick = (e) => {
          e.stopPropagation();
          loadSpAlbum(tr.album_id);
        };
        albumCell.appendChild(alSpan);
      } else {
        albumCell.textContent = tr.album || "";
      }

      row.onclick = (e) => {
        if (e.target.closest("button") || e.target.closest(".sp-link-inline")) return;
        // Multi-select: Ctrl/Cmd+Click toggles, Shift+Click selects range
        if (e.ctrlKey || e.metaKey) {
          e.preventDefault();
          if (tr.uri) {
            if (sp.selectedUris.has(tr.uri)) sp.selectedUris.delete(tr.uri);
            else sp.selectedUris.add(tr.uri);
            sp.lastSelectedIdx = idx;
            syncSelectionUI();
          }
          return;
        }
        if (e.shiftKey && sp.lastSelectedIdx >= 0) {
          e.preventDefault();
          const a = Math.min(sp.lastSelectedIdx, idx);
          const b = Math.max(sp.lastSelectedIdx, idx);
          for (let k = a; k <= b; k++) {
            const item = sp.currentTracks[k];
            if (item && item.uri) sp.selectedUris.add(item.uri);
          }
          syncSelectionUI();
          return;
        }
        if (sp.selectedUris.size > 0) clearTrackSelection();
        sp.lastSelectedIdx = idx;
        if (allowPlayContext && contextUri && !sp.sortState.dir) {
          playSpotifyTracks({ contextUri, offsetUri: tr.uri });
        } else {
          const queueUris = sp.currentTracks.slice(idx, idx + 50).map((x) => x.uri).filter(Boolean);
          playSpotifyTracks({ uris: queueUris });
        }
      };

      // Right-click Context Menu (acts on all selected tracks if row is in selection!)
      row.oncontextmenu = (e) => {
        if (tr.uri && !sp.selectedUris.has(tr.uri)) {
          clearTrackSelection();
        }
        const targets = getSelectedTrackObjects(tr);
        if (window.AuraSpContextMenu) {
          window.AuraSpContextMenu.openTrackMenu(e, targets, {
            isOwnedPlaylist: isOwnedPl,
            playlistId,
          });
        }
      };

      // Drag & Drop (to sidebar playlists OR reorder inside owned playlist)
      row.addEventListener("dragstart", (e) => {
        const dragTracks = (tr.uri && sp.selectedUris.has(tr.uri)) ? getSelectedTrackObjects(tr) : [tr];
        sp.dragPayloadUris = dragTracks.map((x) => x.uri).filter(Boolean);
        sp.dragSourceIdx = idx;
        sp.dragPlaylistId = "";
        row.classList.add("dragging");
        try {
          e.dataTransfer.effectAllowed = "copyMove";
          e.dataTransfer.setData("application/x-aura-sp-tracks", JSON.stringify(sp.dragPayloadUris));
          e.dataTransfer.setData("text/plain", dragTracks.length > 1 ? `${dragTracks.length} piese Spotify` : tr.title);
        } catch (_) {}
      });
      row.addEventListener("dragend", () => {
        row.classList.remove("dragging");
        sp.dragPayloadUris = [];
        sp.dragSourceIdx = -1;
        document.querySelectorAll(".sp-track-row.drop-before, .sp-track-row.drop-after, .sp-pl-row.drag-over, .sp-folder-head.drag-over").forEach((n) => {
          n.classList.remove("drop-before", "drop-after", "drag-over");
        });
      });

      if (canReorder) {
        row.addEventListener("dragover", (e) => {
          if (sp.dragSourceIdx < 0 || sp.dragSourceIdx === idx || sp.dragPayloadUris.length !== 1) return;
          e.preventDefault();
          const rect = row.getBoundingClientRect();
          const isTop = (e.clientY - rect.top) < rect.height * 0.5;
          row.classList.toggle("drop-before", isTop);
          row.classList.toggle("drop-after", !isTop);
        });
        row.addEventListener("dragleave", () => {
          row.classList.remove("drop-before", "drop-after");
        });
        row.addEventListener("drop", async (e) => {
          row.classList.remove("drop-before", "drop-after");
          if (sp.dragSourceIdx < 0 || sp.dragSourceIdx === idx || sp.dragPayloadUris.length !== 1) return;
          e.preventDefault();
          const rect = row.getBoundingClientRect();
          const isTop = (e.clientY - rect.top) < rect.height * 0.5;
          const fromIdx = sp.dragSourceIdx;
          const insertBefore = isTop ? idx : idx + 1;
          if (insertBefore === fromIdx || insertBefore === fromIdx + 1) return;
          try {
            const snap = (sp.currentCollectionObj && sp.currentCollectionObj.snapshot_id) || "";
            const rr = await fetch(`/api/spotify/playlists/${encodeURIComponent(playlistId)}/tracks/reorder`, {
              method: "PUT",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ range_start: fromIdx, insert_before: insertBefore, range_length: 1, snapshot_id: snap }),
            });
            const rd = await rr.json();
            if (!rr.ok) throw new Error(rd.detail || "Nu s-a putut reordona piesa.");
            const [moved] = sp.allTracks.splice(fromIdx, 1);
            const targetIdx = insertBefore > fromIdx ? insertBefore - 1 : insertBefore;
            sp.allTracks.splice(targetIdx, 0, moved);
            sp.allTracks.forEach((t, i) => { t.index = i + 1; });
            if (sp.currentCollectionObj) {
              sp.currentCollectionObj.tracks = sp.allTracks;
              if (rd.snapshot_id) sp.currentCollectionObj.snapshot_id = rd.snapshot_id;
            }
            renderSpTrackTable(sp.allTracks, sp._lastRenderOpts || {}, false);
            showToast("Ordinea pieselor a fost actualizată în Spotify!");
          } catch (err) {
            showToast(err.message);
          }
        });
      }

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
        if (window.AuraSpotifyJam && window.AuraSpotifyJam.isInRoom && window.AuraSpotifyJam.isInRoom()) {
          window.AuraSpotifyJam.addTrackToJamQueue(tr);
          return;
        }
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
          renderSpTrackTable(sp.allTracks, sp._lastRenderOpts || {}, false);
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

  function syncTableSortHeaderUI(showDateAdded) {
    const hdr = el("spTableHeader");
    const addedCol = el("spColHeaderAdded");
    if (hdr) hdr.classList.toggle("has-date-added", Boolean(showDateAdded));
    if (addedCol) addedCol.hidden = !showDateAdded;
    if (!hdr) return;
    const baseLabels = {
      index: "#",
      title: "Titlu",
      album: "Album",
      added_at: "Data adăugării",
      duration: "Acțiuni • Durată",
    };
    hdr.querySelectorAll("[data-sort-col]").forEach((colEl) => {
      const c = colEl.dataset.sortCol;
      const isAct = sp.sortState.col === c && sp.sortState.dir !== 0;
      colEl.classList.toggle("sort-active", isAct);
      const arrow = isAct ? (sp.sortState.dir === 1 ? " ▲" : " ▼") : "";
      colEl.textContent = (baseLabels[c] || c) + arrow;
    });
  }

  function applySortToTracks(list) {
    const { col, dir } = sp.sortState;
    if (!col || !dir) return list;
    const copy = [...list];
    copy.sort((a, b) => {
      let cmp = 0;
      if (col === "index") cmp = (a.index || 0) - (b.index || 0);
      else if (col === "title") cmp = String(a.title || "").localeCompare(String(b.title || ""), "ro", { sensitivity: "base" });
      else if (col === "album") cmp = String(a.album || "").localeCompare(String(b.album || ""), "ro", { sensitivity: "base" });
      else if (col === "added_at") cmp = String(a.added_at || "").localeCompare(String(b.added_at || ""));
      else if (col === "duration") cmp = (a.duration || 0) - (b.duration || 0);
      return cmp * dir;
    });
    return copy;
  }

  function renderSpTrackTable(tracks, opts = {}, updateMaster = true) {
    sp._lastRenderOpts = opts;
    if (updateMaster) {
      sp.allTracks = (tracks || []).map((t, i) => (t.index ? t : { ...t, index: i + 1 }));
      sp.sortState = { col: "", dir: 0 };
      clearTrackSelection();
    }
    const showDateAdded = Boolean(opts.showDateAdded);
    syncTableSortHeaderUI(showDateAdded);

    const q = (el("spFilterInput") ? el("spFilterInput").value : "").trim().toLowerCase();
    const baseList = updateMaster ? sp.allTracks : (tracks || sp.allTracks);
    const filtered = q
      ? baseList.filter((t) => `${t.title || ""} ${t.artist || ""} ${t.album || ""}`.toLowerCase().includes(q))
      : baseList;
    sp.currentTracks = applySortToTracks(filtered);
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
    if (window.AuraSpLyrics && window.AuraSpLyrics.isStageOpen()) {
      window.AuraSpLyrics.openLyricsStage(false);
    }
    sp.activeTab = tabKey;
    sp.homeTableExpanded = false;
    const isStats = tabKey === "stats";
    const isWhatsNew = tabKey === "whatsnew";
    const isHome = tabKey === "home";
    const hideMainStandard = isStats || isWhatsNew || (isHome && !sp.homeTableExpanded);
    if (el("spFilterInput")) el("spFilterInput").value = "";
    if (el("btnSpTabHome")) el("btnSpTabHome").classList.toggle("active", isHome);
    if (el("btnSpTabLiked")) el("btnSpTabLiked").classList.toggle("active", tabKey === "liked");
    if (el("btnSpTabSearch")) el("btnSpTabSearch").classList.toggle("active", tabKey === "search");
    if (el("btnSpTabStats")) el("btnSpTabStats").classList.toggle("active", isStats);
    if (el("btnSpWhatsNew")) el("btnSpWhatsNew").classList.toggle("active", isWhatsNew);
    if (el("spSearchForm")) el("spSearchForm").hidden = true;
    if (el("spHomeRich")) el("spHomeRich").hidden = !isHome;
    if (el("spWhatsNewPane")) el("spWhatsNewPane").hidden = !isWhatsNew;
    if (el("spContentHero")) el("spContentHero").hidden = hideMainStandard;
    if (el("spTrackTableCard")) el("spTrackTableCard").hidden = hideMainStandard;
    if (el("spStatsWorkspace")) el("spStatsWorkspace").hidden = !isStats;
    if (el("spCardsToolbar")) el("spCardsToolbar").hidden = true;
    el("spSearchCards").hidden = true;
    el("spLoadMoreRow").hidden = true;
    if (el("spTableSectionHead")) el("spTableSectionHead").hidden = true;
    if (el("spAlbumFooterWrap")) el("spAlbumFooterWrap").hidden = true;
    if (el("spArtistRelatedWrap")) el("spArtistRelatedWrap").hidden = true;
    if (el("spHeroCover")) el("spHeroCover").classList.toggle("is-artist", tabKey.startsWith("artist:"));
    if (el("btnSpHeroShuffle")) el("btnSpHeroShuffle").hidden = true;
    if (el("btnSpHeroFollow")) el("btnSpHeroFollow").hidden = true;
    if (el("btnSpHeroSaveAlbum")) el("btnSpHeroSaveAlbum").hidden = true;
    if (el("btnSpHeroRadio")) el("btnSpHeroRadio").hidden = true;
    if (el("btnSpEditPlaylist")) el("btnSpEditPlaylist").hidden = true;
    clearTrackSelection();
    sp.artistDiscog = { artistId: "", nextOffset: 8, hasMore: false, loading: false };
    document.querySelectorAll("#spPlaylistsList .sp-pl-row").forEach((r) => {
      r.classList.toggle("active", `playlist:${r.dataset.plid}` === tabKey);
    });
  }

  window.AuraSpotifyBridge = {
    sp,
    setActiveNav: setActiveSpNav,
    pushNavRoute,
    spNavBack,
    spNavForward,
    playTracks(uris, initialMeta = null) {
      if (initialMeta && initialMeta.title) {
        applySpotifyTrackMetadata(initialMeta);
      }
      if (Array.isArray(uris) && uris.length) {
        return playSpotifyTracks({ uris: uris.filter(Boolean).slice(0, 50) });
      }
    },
    playContext(contextUri, offsetUri = "") {
      return playSpotifyTracks({ contextUri, offsetUri });
    },
    addToQueue(uri, title = "") {
      if (!uri) return Promise.resolve(false);
      return fetch("/api/spotify/queue/add", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ uri, device_id: sp.deviceId || "" }),
      })
        .then((r) => {
          if (r.ok && title) showToast(`Adăugat în coadă: ${title}`);
          return r.ok;
        })
        .catch(() => false);
    },
    openArtist(artistId, artistName = "") {
      return openArtistByIdOrName(artistId, artistName);
    },
    openAlbum(albumId) {
      if (albumId) return loadSpAlbum(albumId);
    },
    openPlaylist(plId) {
      if (plId) return loadSpPlaylist(plId);
    },
    openHome() {
      return loadSpHome();
    },
    openLiked() {
      return loadSpLiked(false);
    },
    openWhatsNew() {
      return loadSpWhatsNew(false);
    },
    isConnected() {
      return Boolean(sp.connected);
    },
    isSearchActive() {
      return sp.activeTab === "search";
    },
    runSearch(q) {
      if (!q || !String(q).trim()) return;
      const query = String(q).trim();
      if (typeof window.switchView === "function" && document.getElementById("viewSpotify") && document.getElementById("viewSpotify").hidden) {
        window.switchView("spotify");
      }
      const inp = el("spSearchInput");
      if (inp) inp.value = query;
      const gInp = el("globalSearchInput");
      if (gInp && document.activeElement !== gInp) {
        gInp.value = query;
        const gClr = el("btnGlobalSearchClear");
        if (gClr) gClr.hidden = false;
      }
      return runSpSearch(query);
    },
    refreshPlaylists(forceFresh = true) {
      return loadSpPlaylistsSidebar(forceFresh);
    },
    addTracksToPlaylist,
    removeTracksFromPlaylist,
    isPlaylistPinned,
    togglePinPlaylist,
    getLocalFolders,
    saveLocalFolder,
    deleteLocalFolder,
    assignPlaylistToFolder,
    seekToMs(ms, opts) {
      return seekSpotifyToMs(ms, opts);
    },
    syncLikeState(trackId, liked) {
      return syncTrackLikeStateEverywhere(trackId, liked);
    },
    getPlaybackInfo() {
      const curMs = sp.isPlaying
        ? Math.min(sp.durationMs || 0, (sp.positionMs || 0) + (Date.now() - (sp.lastSyncTs || Date.now())))
        : (sp.positionMs || 0);
      return {
        connected: sp.connected,
        isPlaying: sp.isPlaying,
        shuffle: sp.shuffle,
        repeatMode: sp.repeatMode,
        positionMs: curMs,
        durationMs: sp.durationMs || 0,
        volUi: sp.volUi,
        volMuted: sp.volMuted,
        track: sp.currentTrack,
        user: sp.user,
        deviceId: sp.deviceId,
        engineMode: sp.engineMode,
        isLossless: isUsingNative320(),
      };
    },
    sendTrackToConverter(tr) {
      if (tr) sendSingleSpotifyTrackToConverter(tr);
    },
  };

  const SVG_REPEAT_ICO = `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="17 1 21 5 17 9"/><path d="M3 11V9a4 4 0 0 1 4-4h14"/><polyline points="7 23 3 19 7 15"/><path d="M21 13v2a4 4 0 0 1-4 4H3"/></svg>`;
  const SVG_RADIO_ICO = `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="2"/><path d="M16.24 7.76a6 6 0 0 1 0 8.49m-8.48-.01a6 6 0 0 1 0-8.49m11.31-2.82a10 10 0 0 1 0 14.14m-14.14 0a10 10 0 0 1 0-14.14"/></svg>`;

  async function queueTrackSmart(tr, btnEl = null) {
    if (!tr || !tr.uri) return;
    if (btnEl && window.AuraFX) window.AuraFX.magic(btnEl, "#38bdf8");
    if (window.AuraSpotifyJam && typeof window.AuraSpotifyJam.isInRoom === "function" && window.AuraSpotifyJam.isInRoom()) {
      window.AuraSpotifyJam.addTrackToJamQueue(tr);
      return;
    }
    try {
      if (isUsingNative320()) {
        const qRes = await sendLibrespotCmd("add_to_queue", tr.uri);
        const qJson = qRes ? await qRes.json().catch(() => null) : null;
        if (qRes && qRes.ok && qJson && qJson.ok) {
          showToast(`Adăugat în coadă: ${tr.title || "Melodie"}`);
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
        showToast(`Adăugat în coadă: ${tr.title || "Melodie"}`);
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
  }

  function renderSpHomeContinue(d) {
    const wrap = el("spHomeContinueWrap");
    if (!wrap) return;
    const showMusic = sp.homeFilter === "all" || sp.homeFilter === "music";
    const source = (d && Array.isArray(d.recent) && d.recent.length ? d.recent : (d && Array.isArray(d.top) ? d.top : []));
    const seen = new Set();
    const fullList = [];
    for (const rawTr of source) {
      if (!rawTr) continue;
      const uri = rawTr.uri || (rawTr.id ? `spotify:track:${rawTr.id}` : "");
      if (!uri) continue;
      const tr = rawTr.uri ? rawTr : { ...rawTr, uri };
      const key = tr.id || tr.uri;
      if (seen.has(key)) continue;
      seen.add(key);
      fullList.push(tr);
      if (fullList.length >= 30) break;
    }

    if (!showMusic || !fullList.length) {
      wrap.hidden = true;
      wrap.innerHTML = "";
      return;
    }

    wrap.hidden = false;
    wrap.innerHTML = "";

    const head = document.createElement("div");
    head.className = "sp-continue-head";

    const h2 = document.createElement("h2");
    h2.textContent = "Continuă ascultarea";
    head.appendChild(h2);

    const actions = document.createElement("div");
    actions.className = "sp-continue-head-actions";

    const playRecBtn = document.createElement("button");
    playRecBtn.type = "button";
    playRecBtn.className = "sp-cont-head-btn primary";
    playRecBtn.textContent = "▶ Redă recente";
    playRecBtn.onclick = () => {
      const uris = fullList.slice(0, 30).map((t) => t.uri).filter(Boolean);
      if (uris.length) playSpotifyTracks({ uris });
    };
    actions.appendChild(playRecBtn);

    const toggleTblBtn = document.createElement("button");
    toggleTblBtn.type = "button";
    toggleTblBtn.className = `sp-cont-head-btn${sp.homeTableExpanded ? " active" : ""}`;
    toggleTblBtn.textContent = sp.homeTableExpanded ? "Ascunde lista" : "Vezi lista & DJ Mix";
    toggleTblBtn.onclick = () => {
      sp.homeTableExpanded = !sp.homeTableExpanded;
      toggleTblBtn.classList.toggle("active", sp.homeTableExpanded);
      toggleTblBtn.textContent = sp.homeTableExpanded ? "Ascunde lista" : "Vezi lista & DJ Mix";
      const hero = el("spContentHero");
      const tbl = el("spTrackTableCard");
      if (hero) hero.hidden = !sp.homeTableExpanded;
      if (tbl) tbl.hidden = !sp.homeTableExpanded;
      if (sp.homeTableExpanded && hero) {
        const smooth = !document.body.classList.contains("eco-ram-mode");
        hero.scrollIntoView({ behavior: smooth ? "smooth" : "auto", block: "start" });
      }
    };
    actions.appendChild(toggleTblBtn);

    head.appendChild(actions);
    wrap.appendChild(head);

    const grid = document.createElement("div");
    grid.className = "sp-continue-grid";

    const displayList = fullList.slice(0, 6);
    const curUri = sp.currentTrack ? sp.currentTrack.uri : "";

    displayList.forEach((tr, idx) => {
      const row = document.createElement("div");
      row.className = "sp-continue-row";
      row.dataset.uri = tr.uri || "";
      row.dataset.tid = tr.id || "";
      if (curUri && tr.uri === curUri) row.classList.add("playing");

      const artWrap = document.createElement("div");
      artWrap.className = "sp-cont-art";
      const img = document.createElement("img");
      img.src = resolveSpImg(pickHdCover(tr));
      img.alt = "";
      img.loading = "eager";
      img.decoding = "async";
      const artOv = document.createElement("span");
      artOv.className = "sp-cont-art-ov";
      artOv.innerHTML = SVG_PLAY_TRI;
      artWrap.appendChild(img);
      artWrap.appendChild(artOv);

      const meta = document.createElement("div");
      meta.className = "sp-cont-meta";
      const titleEl = document.createElement("div");
      titleEl.className = "sp-cont-title";
      titleEl.textContent = tr.title || "Melodie";
      const artistEl = document.createElement("div");
      artistEl.className = "sp-cont-artist";
      populateArtistLinks(artistEl, tr.artists_meta, tr.artist);
      meta.appendChild(titleEl);
      meta.appendChild(artistEl);

      const right = document.createElement("div");
      right.className = "sp-cont-actions";

      const isLiked = Boolean(tr.liked || (tr.id && sp.likedIds.has(tr.id)));
      const likeBtn = document.createElement("button");
      likeBtn.type = "button";
      likeBtn.className = `sp-cont-ico-btn sp-cont-like-btn${isLiked ? " liked" : ""}`;
      likeBtn.title = isLiked ? "Elimină din Melodii Apreciate" : "Apreciază melodia";
      likeBtn.setAttribute("aria-label", likeBtn.title);
      likeBtn.innerHTML = isLiked ? SVG_HEART_ON : SVG_HEART_OFF;
      likeBtn.onclick = async (e) => {
        e.stopPropagation();
        if (!tr.id) return;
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

      const qBtn = document.createElement("button");
      qBtn.type = "button";
      qBtn.className = "sp-cont-ico-btn sp-cont-q-btn";
      qBtn.title = "Adaugă în coadă";
      qBtn.setAttribute("aria-label", "Adaugă în coadă");
      qBtn.innerHTML = SVG_QUEUE_ADD;
      qBtn.onclick = (e) => {
        e.stopPropagation();
        queueTrackSmart(tr, qBtn);
      };

      const durEl = document.createElement("span");
      durEl.className = "sp-cont-dur tnum";
      durEl.textContent = formatDuration(tr.duration || 0);

      right.appendChild(likeBtn);
      right.appendChild(qBtn);
      right.appendChild(durEl);

      row.appendChild(artWrap);
      row.appendChild(meta);
      row.appendChild(right);

      row.onclick = (e) => {
        if (e.target.closest("button") || e.target.closest(".sp-link-inline")) return;
        const queueUris = fullList.slice(idx, idx + 30).map((t) => t.uri).filter(Boolean);
        if (queueUris.length) playSpotifyTracks({ uris: queueUris });
      };
      row.oncontextmenu = (e) => {
        if (window.AuraSpContextMenu) window.AuraSpContextMenu.openTrackMenu(e, [tr], {});
      };

      grid.appendChild(row);
    });

    wrap.appendChild(grid);
  }

  function buildHomeCarouselSection(title, items, kind) {
    if (!items || !items.length) return null;
    const sec = document.createElement("div");
    sec.className = "sp-home-section";
    sec.innerHTML = `
      <div class="sp-home-sec-head">
        <h2></h2>
        <div class="sp-sec-nav-btns">
          <button type="button" class="sp-sec-scroll-btn" data-dir="-1" title="Derulează stânga">‹</button>
          <button type="button" class="sp-sec-scroll-btn" data-dir="1" title="Derulează dreapta">›</button>
        </div>
      </div>
      <div class="sp-carousel-row custom-scroll"></div>
    `;
    sec.querySelector("h2").textContent = title;
    const row = sec.querySelector(".sp-carousel-row");
    sec.querySelectorAll(".sp-sec-scroll-btn").forEach((b) => {
      b.onclick = () => {
        const smooth = !document.body.classList.contains("eco-ram-mode");
        row.scrollBy({ left: Number(b.dataset.dir) * 460, behavior: smooth ? "smooth" : "auto" });
      };
    });

    const curUri = sp.currentTrack ? sp.currentTrack.uri : "";

    for (let idx = 0; idx < items.length; idx++) {
      const item = items[idx];
      const card = document.createElement("div");
      card.className = `sp-carousel-card${kind === "artist" ? " is-artist" : ""}${kind === "radio" ? " is-radio" : ""}`;
      const cov = pickHdCover(item);

      const artWrap = document.createElement("div");
      artWrap.className = "sp-card-art-wrap";
      const img = document.createElement("img");
      img.src = resolveSpImg(cov);
      img.alt = "";
      img.decoding = "async";
      if (idx < 7) {
        img.loading = "eager";
        img.setAttribute("fetchpriority", "high");
      } else {
        img.loading = "lazy";
      }
      artWrap.appendChild(img);

      if (kind === "radio") {
        const badge = document.createElement("span");
        badge.className = "sp-radio-badge";
        badge.textContent = "RADIO";
        artWrap.appendChild(badge);
      }

      const playBtn = document.createElement("button");
      playBtn.type = "button";
      playBtn.className = "sp-hover-play";
      playBtn.title = "Redă";
      playBtn.innerHTML = SVG_PLAY_TRI;
      artWrap.appendChild(playBtn);

      const titleEl = document.createElement("strong");
      titleEl.textContent = item.title || item.name || "";
      const subEl = document.createElement("span");

      card.appendChild(artWrap);
      card.appendChild(titleEl);
      card.appendChild(subEl);

      if (kind === "track") {
        card.dataset.uri = item.uri || "";
        if (curUri && item.uri === curUri) card.classList.add("is-playing-card");
        populateArtistLinks(subEl, item.artists_meta, item.artist);
        const playWithQueue = () => {
          const queueUris = items.slice(idx, idx + 35).map((x) => x && x.uri).filter(Boolean);
          if (queueUris.length) playSpotifyTracks({ uris: queueUris });
        };
        card.onclick = (e) => {
          if (e.target.closest(".sp-hover-play") || e.target.closest(".sp-link-inline")) return;
          playWithQueue();
        };
        playBtn.onclick = (e) => {
          e.stopPropagation();
          playWithQueue();
        };
        card.oncontextmenu = (e) => {
          if (window.AuraSpContextMenu) window.AuraSpContextMenu.openTrackMenu(e, [item], {});
        };
      } else if (kind === "radio") {
        subEl.textContent = item.sub || "Mix generat pe baza stilului tău";
        const startRadio = () => {
          if (window.AuraSpotifyRadio && typeof window.AuraSpotifyRadio.startArtistRadio === "function") {
            window.AuraSpotifyRadio.startArtistRadio({
              id: item.artist_id || "",
              name: item.artist_name || item.name || "Artist",
            });
          } else if (item.artist_id) {
            loadSpArtist(item.artist_id);
          }
        };
        card.onclick = (e) => {
          if (e.target.closest(".sp-hover-play")) return;
          startRadio();
        };
        playBtn.onclick = (e) => {
          e.stopPropagation();
          startRadio();
        };
      } else if (kind === "episode") {
        card.dataset.uri = item.uri || "";
        if (curUri && item.uri === curUri) card.classList.add("is-playing-card");
        subEl.textContent = `${item.show_name || "Podcast"}${item.release_date ? " • " + formatSpReleaseDate(item.release_date) : ""}`;
        card.onclick = (e) => {
          if (e.target.closest(".sp-hover-play")) return;
          if (item.uri) playSpotifyTracks({ uris: [item.uri] });
        };
        playBtn.onclick = (e) => {
          e.stopPropagation();
          if (item.uri) playSpotifyTracks({ uris: [item.uri] });
        };
      } else if (kind === "artist") {
        subEl.textContent = item.followers ? formatFollowersCount(item.followers) : "Artist";
        card.onclick = (e) => {
          if (e.target.closest(".sp-hover-play")) return;
          loadSpArtist(item.id);
        };
        playBtn.onclick = async (e) => {
          e.stopPropagation();
          try {
            const r = await fetch(`/api/spotify/artist/${encodeURIComponent(item.id)}`);
            const ar = await r.json();
            const uris = (ar.top_tracks || ar.tracks || []).slice(0, 20).map((t) => t.uri).filter(Boolean);
            if (uris.length) playSpotifyTracks({ uris });
          } catch (_) {}
        };
      } else if (kind === "album") {
        const typ = item.album_type === "single" ? "Single" : "Album";
        subEl.textContent = `${item.artist || typ}${item.year ? " • " + item.year : ""}`;
        card.onclick = (e) => {
          if (e.target.closest(".sp-hover-play")) return;
          loadSpAlbum(item.id);
        };
        playBtn.onclick = (e) => {
          e.stopPropagation();
          playSpotifyTracks({ contextUri: item.uri || `spotify:album:${item.id}` });
        };
      } else if (kind === "playlist") {
        subEl.textContent = item.owner ? `de ${item.owner} • ${item.total_tracks || 0} piese` : `${item.total_tracks || 0} piese`;
        card.onclick = (e) => {
          if (e.target.closest(".sp-hover-play")) return;
          loadSpPlaylist(item.id);
        };
        playBtn.onclick = (e) => {
          e.stopPropagation();
          playSpotifyTracks({ contextUri: item.uri || `spotify:playlist:${item.id}` });
        };
        card.oncontextmenu = (e) => {
          if (window.AuraSpContextMenu) window.AuraSpContextMenu.openPlaylistMenu(e, item);
        };
      } else if (kind === "podcast") {
        subEl.textContent = item.publisher || `${item.total_episodes || 0} episoade`;
        card.onclick = () => {
          playSpotifyTracks({ contextUri: item.uri });
        };
        playBtn.onclick = (e) => {
          e.stopPropagation();
          playSpotifyTracks({ contextUri: item.uri });
        };
      }
      row.appendChild(card);
    }
    return sec;
  }

  function renderSpHomeRich() {
    const d = sp.homeData;
    const quickWrap = el("spHomeQuickGrid");
    const carWrap = el("spHomeCarousels");
    if (!d || !quickWrap || !carWrap) return;

    const hr = new Date().getHours();
    const greetBase = hr < 12 ? "Bună dimineața" : (hr < 18 ? "Bună ziua" : "Bună seara");
    const uName = sp.user && sp.user.display_name ? `, ${sp.user.display_name}` : "";
    if (el("spHomeGreeting")) el("spHomeGreeting").textContent = `${greetBase}${uName}`;

    document.querySelectorAll("#spHomeFilterChips .sp-chip").forEach((c) => {
      c.classList.toggle("active", c.dataset.homeFilter === sp.homeFilter);
    });

    // Optional discreet missing-scopes banner at top of Home
    const homeRichEl = el("spHomeRich");
    let scopeBanner = el("spHomeScopeBanner");
    const hasMissingScopes = Boolean(d.diagnostics && d.diagnostics.missing_scopes);
    if (hasMissingScopes && homeRichEl) {
      if (!scopeBanner) {
        scopeBanner = document.createElement("div");
        scopeBanner.id = "spHomeScopeBanner";
        scopeBanner.className = "sp-home-scope-banner";
        const msgEl = document.createElement("span");
        msgEl.className = "sp-home-scope-msg";
        msgEl.textContent = "Reconectează Spotify pentru toate permisiunile (Top Piese / Recente / Artiști urmăriți).";
        const btnRe = document.createElement("button");
        btnRe.type = "button";
        btnRe.className = "sp-cont-head-btn primary";
        btnRe.textContent = "Reconectează Spotify";
        btnRe.onclick = async () => {
          if (btnRe.disabled) return;
          btnRe.disabled = true;
          btnRe.textContent = "Se deschide Spotify...";
          try {
            const stRes = await fetch("/api/spotify/status");
            const stData = await stRes.json().catch(() => ({}));
            const cid = (stData.client_id || (el("spClientIdInput") ? el("spClientIdInput").value : "") || "").trim();
            const redir = (stData.redirect_uri || (el("spRedirectUriText") ? el("spRedirectUriText").textContent : "") || "").trim();
            if (cid.length < 16) {
              showToast("Client ID Spotify lipsește — deschide setările de conectare.");
              return;
            }
            const loginRes = await fetch("/api/spotify/login", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ client_id: cid, redirect_uri: redir }),
            });
            const loginData = await loginRes.json().catch(() => ({}));
            if (!loginRes.ok) throw new Error(loginData.detail || "Nu s-a putut porni reconectarea Spotify.");
            showToast("S-a deschis browserul — aprobă permisiunile Spotify, apoi revino aici!");
            setTimeout(() => loadSpHome({ fromHistory: true, fresh: true }), 8000);
          } catch (err) {
            showToast(err.message || "Eroare la reconectarea Spotify.");
          } finally {
            setTimeout(() => {
              btnRe.disabled = false;
              btnRe.textContent = "Reconectează Spotify";
            }, 2000);
          }
        };
        scopeBanner.appendChild(msgEl);
        scopeBanner.appendChild(btnRe);
        homeRichEl.insertBefore(scopeBanner, quickWrap);
      }
      scopeBanner.hidden = false;
    } else if (scopeBanner) {
      scopeBanner.hidden = true;
    }

    // Pin special Quick Grid cards (liked, top_repeat, daily_radio) on positions 1, 2, 3 always
    const SPECIAL_QUICK = new Set(["liked", "top_repeat", "daily_radio"]);
    const visits = getRecentVisits();
    const seenQuick = new Set();
    const quickItems = [];
    const plById = new Map((sp.playlists || []).map((p) => [p.id, p]));
    const backendQuick = Array.isArray(d.quick_grid) ? d.quick_grid : [];

    const likedCard = backendQuick.find((q) => q && q.kind === "liked") || {
      kind: "liked",
      id: "liked",
      name: "Melodii Apreciate",
      sub: "Biblioteca ta",
      thumbnail: (d.recent && d.recent[0] && d.recent[0].thumbnail) || "",
      uri: "",
    };
    seenQuick.add(`liked:${likedCard.id}`);
    quickItems.push(likedCard);

    if (Array.isArray(d.top) && d.top.length) {
      const repCard = backendQuick.find((q) => q && q.kind === "top_repeat") || {
        kind: "top_repeat",
        id: "top_repeat",
        name: "Pe Repeat",
        sub: "Top piese ultimele săptămâni",
        thumbnail: pickHdCover(d.top[0]),
        uri: "",
      };
      seenQuick.add(`top_repeat:${repCard.id}`);
      quickItems.push(repCard);
    }

    if (Array.isArray(d.top_artists) && d.top_artists.length && d.top_artists[0].id) {
      const ar0 = d.top_artists[0];
      const radCard = backendQuick.find((q) => q && q.kind === "daily_radio") || {
        kind: "daily_radio",
        id: ar0.id,
        artist_id: ar0.id,
        artist_name: ar0.name || "Artist",
        name: `Daily Radio • ${ar0.name || "Artist"}`,
        sub: "Mix instant pe gustul tău",
        thumbnail: ar0.avatar || ar0.thumbnail || "",
        uri: "",
      };
      seenQuick.add(`daily_radio:${radCard.id}`);
      quickItems.push(radCard);
    }

    for (const v of visits) {
      if (!v || SPECIAL_QUICK.has(v.kind)) continue;
      const k = `${v.kind}:${v.id}`;
      if (!seenQuick.has(k)) {
        seenQuick.add(k);
        const fullPl = v.kind === "playlist" ? plById.get(v.id) : null;
        quickItems.push(fullPl ? { ...fullPl, ...v, owner: fullPl.owner, owner_id: fullPl.owner_id, collaborative: fullPl.collaborative, total_tracks: fullPl.total_tracks } : v);
      }
    }
    for (const q of d.quick_grid || []) {
      if (!q || SPECIAL_QUICK.has(q.kind)) continue;
      const k = `${q.kind}:${q.id}`;
      if (!seenQuick.has(k)) {
        seenQuick.add(k);
        quickItems.push(q);
      }
    }
    if (quickItems.length < 8 && Array.isArray(sp.playlists)) {
      for (const pl of sp.playlists) {
        if (quickItems.length >= 8) break;
        const k = `playlist:${pl.id}`;
        if (!seenQuick.has(k)) {
          seenQuick.add(k);
          quickItems.push({
            kind: "playlist",
            id: pl.id,
            name: pl.name,
            sub: `${pl.total_tracks || 0} piese`,
            owner: pl.owner || "",
            owner_id: pl.owner_id || "",
            collaborative: Boolean(pl.collaborative),
            total_tracks: pl.total_tracks || 0,
            thumbnail: pickHdCover(pl),
            uri: pl.uri || `spotify:playlist:${pl.id}`,
          });
        }
      }
    }

    quickWrap.innerHTML = "";
    const filteredQuick = sp.homeFilter === "podcasts"
      ? (d.podcasts || []).slice(0, 6).map((p) => ({
          kind: "podcast",
          id: p.id,
          name: p.name,
          sub: p.publisher || "Podcast",
          thumbnail: pickHdCover(p),
          uri: p.uri,
        }))
      : quickItems.slice(0, 8);

    for (const item of filteredQuick) {
      const qc = document.createElement("div");
      qc.className = "sp-quick-card";

      if (item.kind === "liked") {
        const ico = document.createElement("div");
        ico.className = "sp-quick-liked-icon";
        ico.innerHTML = SVG_HEART_ON;
        qc.appendChild(ico);
      } else if (item.kind === "top_repeat") {
        const cov = pickHdCover(item);
        const ico = document.createElement("div");
        ico.className = "sp-quick-repeat-icon";
        if (cov) {
          const img = document.createElement("img");
          img.src = resolveSpImg(cov);
          img.alt = "";
          img.loading = "eager";
          img.decoding = "async";
          ico.appendChild(img);
        } else {
          ico.innerHTML = SVG_REPEAT_ICO;
        }
        qc.appendChild(ico);
      } else if (item.kind === "daily_radio") {
        const cov = pickHdCover(item);
        const ico = document.createElement("div");
        ico.className = "sp-quick-radio-icon";
        if (cov) {
          const img = document.createElement("img");
          img.src = resolveSpImg(cov);
          img.alt = "";
          img.loading = "eager";
          img.decoding = "async";
          ico.appendChild(img);
        } else {
          ico.innerHTML = SVG_RADIO_ICO;
        }
        qc.appendChild(ico);
      } else {
        const img = document.createElement("img");
        img.src = resolveSpImg(pickHdCover(item));
        img.alt = "";
        img.loading = "eager";
        img.decoding = "async";
        qc.appendChild(img);
      }

      const meta = document.createElement("div");
      meta.className = "sp-quick-meta";
      const tEl = document.createElement("div");
      tEl.className = "sp-quick-title";
      tEl.textContent = item.name || "";
      const sEl = document.createElement("div");
      sEl.className = "sp-quick-sub";
      sEl.textContent = item.sub || "";
      meta.appendChild(tEl);
      meta.appendChild(sEl);
      qc.appendChild(meta);

      const playBtn = document.createElement("button");
      playBtn.type = "button";
      playBtn.className = "sp-hover-play";
      playBtn.title = "Redă";
      playBtn.innerHTML = SVG_PLAY_TRI;
      qc.appendChild(playBtn);

      const playTopRepeat = () => {
        const uris = (d.top || []).slice(0, 35).map((t) => t && t.uri).filter(Boolean);
        if (uris.length) playSpotifyTracks({ uris });
      };
      const startDailyRadio = () => {
        const arId = item.artist_id || item.id || "";
        const arName = item.artist_name || item.name || "Artist";
        if (window.AuraSpotifyRadio && typeof window.AuraSpotifyRadio.startArtistRadio === "function") {
          window.AuraSpotifyRadio.startArtistRadio({ id: arId, name: arName });
        } else if (arId) {
          loadSpArtist(arId);
        }
      };

      qc.onclick = (e) => {
        if (e.target.closest(".sp-hover-play")) return;
        if (item.kind === "liked") loadSpLiked(false);
        else if (item.kind === "top_repeat") playTopRepeat();
        else if (item.kind === "daily_radio") startDailyRadio();
        else if (item.kind === "playlist") loadSpPlaylist(item.id);
        else if (item.kind === "album") loadSpAlbum(item.id);
        else if (item.kind === "artist") loadSpArtist(item.id);
        else if (item.kind === "podcast" && item.uri) playSpotifyTracks({ contextUri: item.uri });
      };
      playBtn.onclick = async (e) => {
        e.stopPropagation();
        if (item.kind === "top_repeat") {
          playTopRepeat();
        } else if (item.kind === "daily_radio") {
          startDailyRadio();
        } else if (item.uri) {
          playSpotifyTracks({ contextUri: item.uri });
        } else if (item.kind === "liked") {
          try {
            const r = await fetch("/api/spotify/liked?offset=0&limit=40");
            const lk = await r.json();
            const uris = (lk.tracks || []).map((t) => t.uri).filter(Boolean);
            if (uris.length) playSpotifyTracks({ uris });
          } catch (_) {}
        }
      };
      if (item.kind === "playlist") {
        qc.oncontextmenu = (e) => {
          if (window.AuraSpContextMenu) window.AuraSpContextMenu.openPlaylistMenu(e, item);
        };
      }
      quickWrap.appendChild(qc);
    }

    carWrap.innerHTML = "";
    const showMusic = sp.homeFilter === "all" || sp.homeFilter === "music";
    const showPodcasts = sp.homeFilter === "all" || sp.homeFilter === "podcasts";

    renderSpHomeContinue(d);

    if (showMusic) {
      const homeMixes = (d.mixes || []).filter(Boolean).slice(0, 10);
      const sections = [
        buildHomeCarouselSection("Pe Repeat • Top Piese", (d.top || []).slice(0, 15), "track"),
        buildHomeCarouselSection("Radio pentru tine", (d.radio_mixes || []).slice(0, 8), "radio"),
        buildHomeCarouselSection("Top Artiștii tăi", (d.top_artists || []).slice(0, 12), "artist"),
        buildHomeCarouselSection("Lansări noi", (d.new_releases || []).slice(0, 14), "album"),
        homeMixes.length ? buildHomeCarouselSection("Mixuri & Playlist-uri", homeMixes, "playlist") : null,
        buildHomeCarouselSection("Albume salvate", (d.saved_albums || []).slice(0, 14), "album"),
      ];
      sections.forEach((s) => { if (s) carWrap.appendChild(s); });
    }
    if (showPodcasts) {
      const spEps = buildHomeCarouselSection("Episoade noi", (d.recent_episodes || []).slice(0, 14), "episode");
      const spPod = buildHomeCarouselSection("Podcast-urile tale", d.podcasts || [], "podcast");
      if (spEps) carWrap.appendChild(spEps);
      if (spPod) carWrap.appendChild(spPod);
      if (!spEps && !spPod && sp.homeFilter === "podcasts") {
        const empty = document.createElement("div");
        empty.className = "empty-box";
        empty.textContent = "Nu ai podcast-uri salvate în biblioteca Spotify (sau reconectează contul pentru a le încărca).";
        carWrap.appendChild(empty);
      }
    }

    const showExpandedTable = showMusic && sp.homeTableExpanded;
    if (el("spContentHero")) el("spContentHero").hidden = !showExpandedTable;
    if (el("spTrackTableCard")) el("spTrackTableCard").hidden = !showExpandedTable;
  }

  async function loadSpHome(navOpts = {}) {
    setActiveSpNav("home");
    pushNavRoute({ type: "home", label: "Acasă" }, Boolean(navOpts.fromHistory));
    sp.currentCollectionObj = null;
    el("btnSpSendToConverter").hidden = true;
    el("spHeroType").textContent = "ASCULTATE RECENT & TOP";
    el("spHeroTitle").textContent = "Lista completă de piese recente";
    el("spHeroSub").textContent = "Piesele tale recente și topul ultimelor săptămâni — redare rapidă sau mod DJ Mix";
    el("spTracksContainer").innerHTML = `<div class="empty-box">Se încarcă melodiile recente...</div>`;
    try {
      const homeUrl = navOpts.fresh ? "/api/spotify/home/rich?fresh=1" : "/api/spotify/home/rich";
      let r = await fetch(homeUrl);
      let d = await r.json();
      if (!r.ok) {
        r = await fetch("/api/spotify/home");
        d = await r.json();
        if (!r.ok) throw new Error(d.detail || "Eroare la încărcare.");
      }
      sp.homeData = d;
      renderSpHomeRich();
      const merged = [...(d.recent || []), ...(d.top || []).filter((t) => !(d.recent || []).some((x) => x.id === t.id))];
      if (merged[0]) el("spHeroCover").src = resolveSpImg(merged[0].thumbnail);
      else if (el("spHeroCover")) el("spHeroCover").src = DEFAULT_COVER_SVG;
      renderSpTrackTable(merged);
      return true;
    } catch (err) {
      setEmptyBoxText(el("spTracksContainer"), err.message);
      return false;
    }
  }

  function renderSpWhatsNewList() {
    const listWrap = el("spWhatsNewList");
    const d = sp.whatsNewData;
    if (!listWrap) return;
    document.querySelectorAll("#spWhatsNewChips .sp-chip").forEach((c) => {
      c.classList.toggle("active", c.dataset.wnFilter === sp.whatsNewFilter);
    });
    if (!d) {
      listWrap.innerHTML = `<div class="empty-box">Se încarcă noutățile...</div>`;
      return;
    }
    const items = [];
    if (sp.whatsNewFilter === "all" || sp.whatsNewFilter === "music") {
      items.push(...(d.music || []));
    }
    if (sp.whatsNewFilter === "all" || sp.whatsNewFilter === "podcasts") {
      items.push(...(d.podcasts || []));
    }
    items.sort((a, b) => String(b.release_date || "").localeCompare(String(a.release_date || "")));
    listWrap.innerHTML = "";
    if (!items.length) {
      listWrap.innerHTML = `<div class="empty-box">Nicio lansare găsită pentru filtrul ales.</div>`;
      return;
    }
    const frag = document.createDocumentFragment();
    for (const it of items) {
      const row = document.createElement("div");
      row.className = "sp-wn-row";
      const badgeLabel = it.kind === "podcast" ? "Podcast" : (it.album_type === "single" ? "Single" : "Album");
      row.innerHTML = `
        <img src="${resolveSpImg(pickHdCover(it))}" alt="" loading="lazy" decoding="async" />
        <div class="sp-wn-info">
          <div class="sp-wn-title"></div>
          <div class="sp-wn-sub"></div>
          <div class="sp-wn-meta">
            <span class="sp-wn-badge">${badgeLabel}</span>
            <span>${formatSpReleaseDate(it.release_date)}</span>
            ${it.total_tracks ? `<span>• ${it.total_tracks} ${it.total_tracks === 1 ? "piesă" : "piese"}</span>` : ""}
          </div>
        </div>
        <button type="button" class="sp-wn-play-btn" title="Redă">${SVG_PLAY_TRI}</button>
      `;
      row.querySelector(".sp-wn-title").textContent = it.name;
      populateArtistLinks(row.querySelector(".sp-wn-sub"), it.artists_meta, it.artist);
      row.onclick = (e) => {
        if (e.target.closest("button") || e.target.closest(".sp-link-inline")) return;
        if (it.kind === "podcast") playSpotifyTracks({ uris: [it.uri] });
        else loadSpAlbum(it.id);
      };
      row.querySelector(".sp-wn-play-btn").onclick = (e) => {
        e.stopPropagation();
        if (it.kind === "podcast") playSpotifyTracks({ uris: [it.uri] });
        else playSpotifyTracks({ contextUri: it.uri || `spotify:album:${it.id}` });
      };
      frag.appendChild(row);
    }
    listWrap.appendChild(frag);
  }

  async function loadSpWhatsNew(force = false, navOpts = {}) {
    setActiveSpNav("whatsnew");
    pushNavRoute({ type: "whatsnew", label: "Ce e nou" }, Boolean(navOpts.fromHistory));
    if (el("spWhatsNewDot")) el("spWhatsNewDot").hidden = true;
    if (!force && sp.whatsNewData) {
      renderSpWhatsNewList();
      if (sp.whatsNewData.latest_date) {
        try { localStorage.setItem("aura_sp_whatsnew_seen_date", sp.whatsNewData.latest_date); } catch (_) {}
      }
      return;
    }
    if (el("spWhatsNewList")) {
      el("spWhatsNewList").innerHTML = `<div class="empty-box">Se verifică ultimele lansări de la artiștii tăi...</div>`;
    }
    try {
      const r = await fetch(force ? "/api/spotify/whats-new?fresh=1" : "/api/spotify/whats-new");
      const d = await r.json();
      if (!r.ok) throw new Error(d.detail || "Nu s-a putut încărca feed-ul What's New.");
      sp.whatsNewData = d;
      if (el("spWhatsNewSub")) {
        el("spWhatsNewSub").textContent = d.source === "followed"
          ? "Cele mai noi lansări de la artiștii pe care îi urmărești"
          : "Cele mai noi lansări de la artiștii tăi favoriți (reconectează Spotify pentru lista completă de artiști urmăriți)";
      }
      if (d.latest_date) {
        try { localStorage.setItem("aura_sp_whatsnew_seen_date", d.latest_date); } catch (_) {}
      }
      renderSpWhatsNewList();
    } catch (err) {
      setEmptyBoxText(el("spWhatsNewList"), err.message);
    }
  }

  async function checkWhatsNewBadgeInBackground() {
    try {
      const r = await fetch("/api/spotify/whats-new");
      if (!r.ok) return;
      const d = await r.json();
      sp.whatsNewData = d;
      const seen = localStorage.getItem("aura_sp_whatsnew_seen_date") || "";
      if (d.latest_date && d.latest_date > seen && el("spWhatsNewDot")) {
        el("spWhatsNewDot").hidden = false;
      }
    } catch (_) {}
  }

  async function loadSpLiked(append = false, navOpts = {}) {
    if (!append) {
      setActiveSpNav("liked");
      pushNavRoute({ type: "liked", label: "Melodii Apreciate" }, Boolean(navOpts.fromHistory));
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
      const baseList = append ? sp.allTracks : [];
      const combined = [...baseList, ...(d.tracks || [])].map((t, i) => (t && t.index ? t : { ...t, index: i + 1 }));
      combined.forEach((t) => { if (t && t.id) sp.likedIds.add(t.id); });
      sp.allTracks = combined;
      sp.likedOffset = combined.length;
      sp.likedHasMore = Boolean(d.has_more);
      el("spHeroSub").textContent = `${d.total} melodii apreciate • ${combined.length} încărcate`;
      if (combined[0]) el("spHeroCover").src = resolveSpImg(combined[0].thumbnail);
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
      const hasActiveFilterOrSort = Boolean(
        (el("spFilterInput") && el("spFilterInput").value.trim()) ||
        (sp.sortState && sp.sortState.dir)
      );
      if (append && sp.renderOffset > 0 && !hasActiveFilterOrSort) {
        sp.currentTracks = combined;
        appendNextSpTrackBatch();
        if (sp.djMix) analyzeSpotifyDjTracks(d.tracks || []);
      } else if (append) {
        renderSpTrackTable(combined, { showDateAdded: true }, false);
      } else {
        renderSpTrackTable(combined, { showDateAdded: true });
      }
    } catch (err) {
      setEmptyBoxText(el("spTracksContainer"), err.message);
    }
  }

  async function loadSpPlaylist(plId, navOpts = {}) {
    setActiveSpNav(`playlist:${plId}`);
    pushNavRoute({ type: "playlist", id: plId, label: "Playlist" }, Boolean(navOpts.fromHistory));
    el("spTracksContainer").innerHTML = `<div class="empty-box">Se încarcă toate piesele din playlist...</div>`;
    try {
      const r = await fetch(`/api/spotify/playlist/${encodeURIComponent(plId)}`);
      const pl = await r.json();
      if (!r.ok) throw new Error(pl.detail || "Nu s-a putut încărca playlist-ul.");
      sp.currentCollectionObj = pl;
      if (sp.navHistory.current && sp.navHistory.current.id === plId) {
        sp.navHistory.current.label = pl.title;
        updateNavHistoryUI();
      }
      recordRecentVisit({
        kind: "playlist",
        id: pl.id || plId,
        name: pl.title,
        sub: `${pl.tracks.length} piese`,
        thumbnail: pl.thumbnail,
        uri: pl.uri,
      });
      el("spHeroType").textContent = pl.public ? "PLAYLIST PUBLIC" : "PLAYLIST PRIVAT";
      el("spHeroTitle").textContent = pl.title;
      el("spHeroSub").textContent = `${pl.artist}${pl.description ? " • " + pl.description : ""} • ${pl.tracks.length} piese • ${formatDuration(pl.duration)}`;
      el("spHeroCover").src = resolveSpImg(pl.thumbnail);
      el("btnSpSendToConverter").hidden = !pl.tracks.length;
      if (el("btnSpHeroShuffle")) el("btnSpHeroShuffle").hidden = !pl.tracks.length;
      if (el("btnSpEditPlaylist")) {
        const owned = isCurrentPlaylistOwned();
        el("btnSpEditPlaylist").hidden = !owned;
        el("btnSpEditPlaylist").onclick = () => {
          if (window.AuraSpContextMenu) {
            window.AuraSpContextMenu.openPlaylistModal("edit", pl);
          }
        };
      }
      renderSpTrackTable(pl.tracks, { contextUri: pl.uri, allowPlayContext: true, showDateAdded: true, playlistId: pl.id || plId });
    } catch (err) {
      setEmptyBoxText(el("spTracksContainer"), err.message);
    }
  }

  async function loadSpAlbum(albumId, navOpts = {}) {
    setActiveSpNav(`album:${albumId}`);
    pushNavRoute({ type: "album", id: albumId, label: "Album" }, Boolean(navOpts.fromHistory));
    el("spTracksContainer").innerHTML = `<div class="empty-box">Se încarcă albumul...</div>`;
    try {
      const r = await fetch(`/api/spotify/album/${encodeURIComponent(albumId)}`);
      const al = await r.json();
      if (!r.ok) throw new Error(al.detail || "Nu s-a putut încărca albumul.");
      sp.currentCollectionObj = al;
      if (sp.navHistory.current && sp.navHistory.current.id === albumId) {
        sp.navHistory.current.label = al.title;
        updateNavHistoryUI();
      }
      recordRecentVisit({
        kind: "album",
        id: al.id || albumId,
        name: al.title,
        sub: al.artist,
        thumbnail: al.thumbnail,
        uri: al.uri,
      });
      const typeLabel = al.album_type === "single" ? "SINGLE / EP" : (al.album_type === "compilation" ? "COMPILAȚIE" : "ALBUM");
      el("spHeroType").textContent = `${typeLabel}${al.year ? " • " + al.year : ""}`;
      el("spHeroTitle").textContent = al.title;
      const subEl = el("spHeroSub");
      subEl.innerHTML = "";
      const arSpan = document.createElement("span");
      populateArtistLinks(arSpan, al.artists_meta, al.artist);
      subEl.appendChild(arSpan);
      subEl.appendChild(document.createTextNode(` • ${al.total_tracks || al.tracks.length} piese • ${formatDuration(al.duration)}`));
      el("spHeroCover").src = resolveSpImg(al.thumbnail);
      el("btnSpSendToConverter").hidden = !al.tracks.length;
      if (el("btnSpHeroShuffle")) el("btnSpHeroShuffle").hidden = !al.tracks.length;
      const saveBtn = el("btnSpHeroSaveAlbum");
      if (saveBtn) {
        saveBtn.hidden = false;
        saveBtn.classList.toggle("saved", Boolean(al.is_saved));
        saveBtn.textContent = al.is_saved ? "✓ Salvat în bibliotecă" : "+ Salvează în bibliotecă";
        saveBtn.onclick = async () => {
          const nextSave = !saveBtn.classList.contains("saved");
          try {
            const sr = await fetch("/api/spotify/album/save", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ album_id: al.id || albumId, save: nextSave }),
            });
            if (!sr.ok) throw new Error("Nu s-a putut actualiza biblioteca.");
            al.is_saved = nextSave;
            saveBtn.classList.toggle("saved", nextSave);
            saveBtn.textContent = nextSave ? "✓ Salvat în bibliotecă" : "+ Salvează în bibliotecă";
            showToast(nextSave ? "Album salvat în bibliotecă!" : "Album eliminat din bibliotecă.");
          } catch (err) {
            showToast(err.message);
          }
        };
      }
      const maxDisc = al.tracks.reduce((mx, t) => Math.max(mx, Number(t.disc_number || 1)), 1);
      renderSpTrackTable(al.tracks, { contextUri: al.uri, allowPlayContext: true, groupByDisc: maxDisc > 1 });

      const foot = el("spAlbumFooterWrap");
      if (foot) {
        foot.innerHTML = "";
        let count = 0;
        if (al.release_date) {
          const st = document.createElement("strong");
          st.textContent = `Lansat: ${formatSpReleaseDate(al.release_date)}`;
          foot.appendChild(st);
          count++;
        }
        if (al.label) {
          const spLbl = document.createElement("span");
          spLbl.textContent = `Casă de discuri: ${al.label}`;
          foot.appendChild(spLbl);
          count++;
        }
        for (const cp of al.copyrights || []) {
          if (!cp || !cp.text) continue;
          const spCp = document.createElement("span");
          spCp.textContent = String(cp.text);
          foot.appendChild(spCp);
          count++;
        }
        foot.hidden = count === 0;
      }
    } catch (err) {
      setEmptyBoxText(el("spTracksContainer"), err.message);
    }
  }

  function createSidebarPlaylistRow(pl, isPinned = false, eager = false) {
    const item = document.createElement("div");
    item.className = `sp-pl-row ${sp.activeTab === `playlist:${pl.id}` ? "active" : ""}`;
    item.dataset.plid = pl.id;
    item.draggable = true;
    item.innerHTML = `
      <img class="sp-pl-cov" src="${resolveSpImg(upgradeSpotifyArtUrl(pl.cover_small || pl.thumbnail))}" alt="" loading="${eager ? "eager" : "lazy"}" decoding="async" />
      <div style="min-width:0;flex:1">
        <div class="sp-pl-name"></div>
        <div class="sp-pl-sub"></div>
      </div>
      ${isPinned ? `<span class="sp-pl-pin-ico" title="Fixat">${SVG_PIN}</span>` : ""}
    `;
    item.querySelector(".sp-pl-name").textContent = pl.name;
    item.querySelector(".sp-pl-sub").textContent = `${pl.total_tracks} piese${pl.public ? "" : " • Privat"}`;
    item.onclick = () => loadSpPlaylist(pl.id);
    item.oncontextmenu = (e) => {
      if (window.AuraSpContextMenu) window.AuraSpContextMenu.openPlaylistMenu(e, pl);
    };

    // Drag playlist into a local folder
    item.addEventListener("dragstart", (e) => {
      sp.dragPlaylistId = pl.id;
      sp.dragPayloadUris = [];
      try {
        e.dataTransfer.effectAllowed = "move";
        e.dataTransfer.setData("application/x-aura-sp-playlist", pl.id);
      } catch (_) {}
    });
    item.addEventListener("dragend", () => {
      sp.dragPlaylistId = "";
      document.querySelectorAll(".sp-folder-head.drag-over").forEach((n) => n.classList.remove("drag-over"));
    });

    // Drop tracks onto playlist to add them!
    item.addEventListener("dragover", (e) => {
      if (!sp.dragPayloadUris.length) return;
      e.preventDefault();
      item.classList.add("drag-over");
    });
    item.addEventListener("dragleave", () => item.classList.remove("drag-over"));
    item.addEventListener("drop", async (e) => {
      item.classList.remove("drag-over");
      let uris = [...sp.dragPayloadUris];
      if (!uris.length) {
        try {
          const raw = e.dataTransfer.getData("application/x-aura-sp-tracks");
          if (raw) uris = JSON.parse(raw);
        } catch (_) {}
      }
      if (!uris.length) return;
      e.preventDefault();
      await addTracksToPlaylist(pl.id, uris, pl.name);
    });
    return item;
  }

  function renderSpSidebar() {
    const wrap = el("spPlaylistsList");
    if (!wrap) return;
    const q = (sp.sidebarSearch || "").trim().toLowerCase();
    document.querySelectorAll("#spSidebarTabs .sp-lib-tab").forEach((t) => {
      t.classList.toggle("active", t.dataset.libtab === sp.sidebarTab);
    });
    wrap.innerHTML = "";

    if (sp.sidebarTab === "artists") {
      const list = q
        ? sp.sidebarArtists.filter((a) => (a.name || "").toLowerCase().includes(q))
        : sp.sidebarArtists;
      if (!list.length) {
        wrap.innerHTML = `<div class="empty-box" style="padding:14px;font-size:0.74rem">${q ? "Niciun artist găsit." : "Niciun artist urmărit încă."}</div>`;
        return;
      }
      const frag = document.createDocumentFragment();
      for (const ar of list) {
        const row = document.createElement("div");
        row.className = `sp-pl-row is-artist-row ${sp.activeTab === `artist:${ar.id}` ? "active" : ""}`;
        row.innerHTML = `
          <img class="sp-pl-cov" src="${resolveSpImg(ar.cover_small || ar.thumbnail)}" alt="" loading="lazy" decoding="async" />
          <div style="min-width:0;flex:1">
            <div class="sp-pl-name"></div>
            <div class="sp-pl-sub">Artist</div>
          </div>
        `;
        row.querySelector(".sp-pl-name").textContent = ar.name;
        row.onclick = () => loadSpArtist(ar.id);
        frag.appendChild(row);
      }
      wrap.appendChild(frag);
      return;
    }

    if (sp.sidebarTab === "albums") {
      const list = q
        ? sp.sidebarAlbums.filter((a) => `${a.name || ""} ${a.artist || ""}`.toLowerCase().includes(q))
        : sp.sidebarAlbums;
      if (!list.length) {
        wrap.innerHTML = `<div class="empty-box" style="padding:14px;font-size:0.74rem">${q ? "Niciun album găsit." : "Niciun album salvat încă."}</div>`;
        return;
      }
      const frag = document.createDocumentFragment();
      for (const al of list) {
        const row = document.createElement("div");
        row.className = `sp-pl-row ${sp.activeTab === `album:${al.id}` ? "active" : ""}`;
        row.innerHTML = `
          <img class="sp-pl-cov" src="${resolveSpImg(al.cover_small || al.thumbnail)}" alt="" loading="lazy" decoding="async" />
          <div style="min-width:0;flex:1">
            <div class="sp-pl-name"></div>
            <div class="sp-pl-sub"></div>
          </div>
        `;
        row.querySelector(".sp-pl-name").textContent = al.name;
        row.querySelector(".sp-pl-sub").textContent = `${al.artist || "Album"}${al.year ? " • " + al.year : ""}`;
        row.onclick = () => loadSpAlbum(al.id);
        frag.appendChild(row);
      }
      wrap.appendChild(frag);
      return;
    }

    // Default: Playlists tab (Pinned first -> Local Folders -> Remaining Playlists)
    if (!sp.playlists.length) {
      wrap.innerHTML = `<div class="empty-box" style="padding:14px;font-size:0.74rem">Niciun playlist găsit.</div>`;
      return;
    }
    const pinnedIds = getPinnedPlaylistIds();
    const folders = getLocalFolders();
    const byId = new Map(sp.playlists.map((p) => [p.id, p]));
    const filtered = q
      ? sp.playlists.filter((p) => `${p.name || ""} ${p.owner || ""}`.toLowerCase().includes(q))
      : sp.playlists;

    const frag = document.createDocumentFragment();
    const renderedIds = new Set();

    // 1) Pinned playlists always first!
    let eagerBudget = 14;
    for (const pid of pinnedIds) {
      const pl = byId.get(pid);
      if (pl && filtered.includes(pl)) {
        renderedIds.add(pl.id);
        frag.appendChild(createSidebarPlaylistRow(pl, true, eagerBudget-- > 0));
      }
    }

    // 2) Local folders (when not searching, or matching children exist)
    for (const fld of folders) {
      const childPls = (fld.playlistIds || [])
        .map((id) => byId.get(id))
        .filter((p) => p && filtered.includes(p) && !renderedIds.has(p.id));
      if (q && !childPls.length && !(fld.name || "").toLowerCase().includes(q)) continue;

      const grp = document.createElement("div");
      grp.className = `sp-folder-group ${fld.open !== false ? "open" : ""}`;
      const head = document.createElement("div");
      head.className = "sp-folder-head";
      head.innerHTML = `
        <span class="sp-folder-chev">▸</span>
        <span>📁</span>
        <span class="sp-folder-name"></span>
        <span class="sp-folder-cnt">${childPls.length}</span>
      `;
      head.querySelector(".sp-folder-name").textContent = fld.name;
      head.onclick = () => {
        const allF = getLocalFolders();
        const target = allF.find((x) => x.id === fld.id);
        if (target) {
          target.open = target.open === false;
          setLocalFolders(allF);
          renderSpSidebar();
        }
      };
      head.oncontextmenu = (e) => {
        if (window.AuraSpContextMenu) window.AuraSpContextMenu.openFolderContextMenu(e, fld);
      };
      head.addEventListener("dragover", (e) => {
        if (!sp.dragPlaylistId) return;
        e.preventDefault();
        head.classList.add("drag-over");
      });
      head.addEventListener("dragleave", () => head.classList.remove("drag-over"));
      head.addEventListener("drop", (e) => {
        head.classList.remove("drag-over");
        if (!sp.dragPlaylistId) return;
        e.preventDefault();
        assignPlaylistToFolder(sp.dragPlaylistId, fld.id);
      });
      grp.appendChild(head);

      if (fld.open !== false || q) {
        const body = document.createElement("div");
        body.className = "sp-folder-body";
        for (const pl of childPls) {
          renderedIds.add(pl.id);
          body.appendChild(createSidebarPlaylistRow(pl, false));
        }
        grp.appendChild(body);
      } else {
        for (const pl of childPls) renderedIds.add(pl.id);
      }
      frag.appendChild(grp);
    }

    // 3) Remaining playlists
    for (const pl of filtered) {
      if (renderedIds.has(pl.id)) continue;
      frag.appendChild(createSidebarPlaylistRow(pl, false, eagerBudget-- > 0));
    }

    if (!frag.childNodes.length) {
      setEmptyBoxText(wrap, `Niciun playlist găsit pentru „${sp.sidebarSearch}”.`, "padding:14px;font-size:0.74rem");
      return;
    }
    wrap.appendChild(frag);
  }

  async function loadSpSidebarTab(tab, force = false) {
    sp.sidebarTab = tab || "playlists";
    if (sp.sidebarTab === "playlists") {
      if (force || !sp.playlists.length) return loadSpPlaylistsSidebar(force);
      renderSpSidebar();
      return;
    }
    const wrap = el("spPlaylistsList");
    if (sp.sidebarTab === "artists") {
      if (!force && sp.sidebarArtists.length) { renderSpSidebar(); return; }
      if (wrap) wrap.innerHTML = `<div class="empty-box" style="padding:14px;font-size:0.74rem">Se încarcă artiștii...</div>`;
      try {
        const r = await fetch("/api/spotify/library/artists");
        const d = await r.json();
        sp.sidebarArtists = d.artists || [];
      } catch (_) {}
      renderSpSidebar();
    } else if (sp.sidebarTab === "albums") {
      if (!force && sp.sidebarAlbums.length) { renderSpSidebar(); return; }
      if (wrap) wrap.innerHTML = `<div class="empty-box" style="padding:14px;font-size:0.74rem">Se încarcă albumele salvate...</div>`;
      try {
        const r = await fetch("/api/spotify/library/albums");
        const d = await r.json();
        sp.sidebarAlbums = d.albums || [];
      } catch (_) {}
      renderSpSidebar();
    }
  }

  async function loadSpPlaylistsSidebar(forceFresh = false) {
    const wrap = el("spPlaylistsList");
    if (sp.sidebarTab === "playlists" && wrap && !sp.playlists.length) {
      wrap.innerHTML = `<div class="empty-box" style="padding:14px;font-size:0.74rem">Se încarcă playlist-urile...</div>`;
    }
    try {
      const r = await fetch(forceFresh ? "/api/spotify/playlists?fresh=1" : "/api/spotify/playlists");
      const d = await r.json();
      sp.playlists = d.playlists || [];
      renderSpSidebar();
      if (sp.activeTab === "home" && sp.homeData && el("spHomeQuickGrid") && el("spHomeQuickGrid").children.length < 8) {
        renderSpHomeRich();
      }
    } catch (_) {
      if (wrap) wrap.innerHTML = `<div class="empty-box" style="padding:14px;font-size:0.74rem">Nu s-au putut încărca playlist-urile.</div>`;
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
    const isArtistProfile = Boolean(sp.activeTab && sp.activeTab.startsWith("artist:"));
    const allReleases = cd.albums || [];
    const albumsOnly = isArtistProfile ? allReleases.filter((a) => a.album_group !== "single") : allReleases;
    const singlesOnly = isArtistProfile ? allReleases.filter((a) => a.album_group === "single") : [];
    const appearsList = cd.appears_on || [];
    const hasAny = cd.artists.length > 0 || allReleases.length > 0 || appearsList.length > 0 || cd.playlists.length > 0;

    if (toolbar) {
      toolbar.hidden = !hasAny;
      if (el("spTabCardArtists")) el("spTabCardArtists").hidden = !cd.showArtistsTab || cd.artists.length === 0;
      if (el("spTabCardAlbums")) {
        el("spTabCardAlbums").hidden = isArtistProfile && albumsOnly.length === 0;
        el("spTabCardAlbums").textContent = isArtistProfile ? `Albume (${albumsOnly.length})` : "Albume & Single-uri";
      }
      if (el("spTabCardSingles")) {
        el("spTabCardSingles").hidden = !isArtistProfile || singlesOnly.length === 0;
        el("spTabCardSingles").textContent = `Single-uri & EP (${singlesOnly.length})`;
      }
      if (el("spTabCardAppears")) {
        el("spTabCardAppears").hidden = !isArtistProfile || appearsList.length === 0;
        el("spTabCardAppears").textContent = `Apariții (${appearsList.length})`;
      }
      const plTabBtn = toolbar.querySelector('[data-spcf="playlists"]');
      if (plTabBtn) {
        plTabBtn.hidden = cd.playlists.length === 0 && isArtistProfile;
        plTabBtn.textContent = isArtistProfile ? `Playlist-uri Oficiale (${cd.playlists.length})` : "Playlist-uri";
      }
      document.querySelectorAll("#spCardsFilterTabs .smt-btn").forEach((b) => {
        b.classList.toggle("active", b.dataset.spcf === f);
      });
      if (el("btnSpMorePlaylists")) {
        if (isArtistProfile) {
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
    const showAlbums = f === "all" || f === "albums" || (isArtistProfile && f === "singles");
    const showAppears = isArtistProfile && (f === "appears_on" || (f === "all" && !allReleases.length));
    const showPlaylists = f === "all" || f === "playlists";

    if (showArtists) {
      const list = f === "artists" ? cd.artists : cd.artists.slice(0, 5);
      for (const ar of list) {
        const c = document.createElement("div");
        c.className = "sp-mini-card artist-card";
        c.innerHTML = `<img src="${resolveSpImg(pickHdCover(ar))}" alt="" loading="lazy" decoding="async" /><strong></strong><span></span>`;
        c.querySelector("strong").textContent = ar.name;
        const fTxt = formatFollowersCount(ar.followers);
        c.querySelector("span").textContent = fTxt ? `Artist • ${fTxt}` : "Artist Oficial Spotify";
        c.onclick = () => loadSpArtist(ar.id);
        cardsWrap.appendChild(c);
      }
    }

    if (showAlbums) {
      let list = [];
      if (isArtistProfile) {
        if (f === "albums") list = albumsOnly;
        else if (f === "singles") list = singlesOnly;
        else list = allReleases.slice(0, 12);
      } else {
        list = f === "albums" ? allReleases : allReleases.slice(0, 6);
      }
      for (const al of list) {
        const c = document.createElement("div");
        c.className = "sp-mini-card";
        c.innerHTML = `
          <div class="sp-card-art-wrap">
            <img src="${resolveSpImg(pickHdCover(al))}" alt="" loading="lazy" decoding="async" />
            <button type="button" class="sp-hover-play" title="Redă">${SVG_PLAY_TRI}</button>
          </div>
          <strong></strong><span></span>
        `;
        c.querySelector("strong").textContent = al.name;
        const kindLbl = al.album_group === "single" ? "Single / EP" : "Album";
        c.querySelector("span").textContent = `${kindLbl}${al.year ? " • " + al.year : (al.artist ? " • " + al.artist : "")}`;
        c.onclick = (e) => {
          if (e.target.closest(".sp-hover-play")) return;
          loadSpAlbum(al.id);
        };
        c.querySelector(".sp-hover-play").onclick = (e) => {
          e.stopPropagation();
          playSpotifyTracks({ contextUri: al.uri || `spotify:album:${al.id}` });
        };
        cardsWrap.appendChild(c);
      }
    }

    if (showAppears) {
      for (const al of appearsList) {
        const c = document.createElement("div");
        c.className = "sp-mini-card";
        c.innerHTML = `
          <div class="sp-card-art-wrap">
            <img src="${resolveSpImg(pickHdCover(al))}" alt="" loading="lazy" decoding="async" />
            <button type="button" class="sp-hover-play" title="Redă">${SVG_PLAY_TRI}</button>
          </div>
          <strong></strong><span></span>
        `;
        c.querySelector("strong").textContent = al.name;
        c.querySelector("span").textContent = `Apariție${al.year ? " • " + al.year : ""}${al.artist ? " • " + al.artist : ""}`;
        c.onclick = (e) => {
          if (e.target.closest(".sp-hover-play")) return;
          loadSpAlbum(al.id);
        };
        c.querySelector(".sp-hover-play").onclick = (e) => {
          e.stopPropagation();
          playSpotifyTracks({ contextUri: al.uri || `spotify:album:${al.id}` });
        };
        cardsWrap.appendChild(c);
      }
    }

    if (showPlaylists) {
      const list = (f === "playlists" || isArtistProfile) ? cd.playlists : cd.playlists.slice(0, 6);
      for (const pl of list) {
        const c = document.createElement("div");
        c.className = "sp-mini-card";
        c.innerHTML = `
          <div class="sp-card-art-wrap">
            <img src="${resolveSpImg(pickHdCover(pl))}" alt="" loading="lazy" decoding="async" />
            <button type="button" class="sp-hover-play" title="Redă">${SVG_PLAY_TRI}</button>
          </div>
          <strong></strong><span></span>
        `;
        c.querySelector("strong").textContent = pl.name;
        const ownerTag = pl.owner ? ` • de ${pl.owner}` : "";
        c.querySelector("span").textContent = `Playlist • ${pl.total_tracks} piese${ownerTag}`;
        c.onclick = (e) => {
          if (e.target.closest(".sp-hover-play")) return;
          loadSpPlaylist(pl.id);
        };
        c.querySelector(".sp-hover-play").onclick = (e) => {
          e.stopPropagation();
          playSpotifyTracks({ contextUri: pl.uri || `spotify:playlist:${pl.id}` });
        };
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

  async function loadSpArtist(artistId, navOpts = {}) {
    if (!artistId) return;
    setActiveSpNav(`artist:${artistId}`);
    pushNavRoute({ type: "artist", id: artistId, label: "Artist" }, Boolean(navOpts.fromHistory));
    sp.artistShowAllTracks = false;
    el("spTracksContainer").innerHTML = `<div class="empty-box">Se încarcă toată discografia, top piese și artiști similari...</div>`;
    try {
      const r = await fetch(`/api/spotify/artist/${encodeURIComponent(artistId)}`);
      const ar = await r.json();
      if (!r.ok) throw new Error(ar.detail || "Nu s-a putut încărca artistul.");
      sp.currentCollectionObj = ar;
      if (sp.navHistory.current && sp.navHistory.current.id === artistId) {
        sp.navHistory.current.label = ar.title;
        updateNavHistoryUI();
      }
      recordRecentVisit({
        kind: "artist",
        id: ar.id || artistId,
        name: ar.title,
        sub: "Artist",
        thumbnail: ar.thumbnail,
        uri: ar.uri,
      });
      el("spHeroType").textContent = `ARTIST VERIFICAT${ar.popularity ? " • POPULARITATE " + ar.popularity + "/100" : ""}`;
      el("spHeroTitle").textContent = ar.title;
      const subParts = [];
      if (ar.listeners_label) subParts.push(ar.listeners_label);
      if (ar.followers > 0) subParts.push(formatFollowersCount(ar.followers));
      if (ar.genres && ar.genres.length) subParts.push(ar.genres.join(", "));
      if (ar.total_releases || (ar.albums && ar.albums.length)) {
        subParts.push(`${ar.total_releases || ar.albums.length} lansări`);
      }
      el("spHeroSub").textContent = subParts.filter(Boolean).join(" • ");
      el("spHeroCover").src = resolveSpImg(ar.thumbnail);
      el("btnSpSendToConverter").hidden = !(ar.tracks && ar.tracks.length);

      // Follow / Following button
      const folBtn = el("btnSpHeroFollow");
      if (folBtn) {
        folBtn.hidden = false;
        folBtn.classList.toggle("following", Boolean(ar.is_following));
        folBtn.textContent = ar.is_following ? "✓ Following" : "+ Follow";
        folBtn.onclick = async () => {
          const nextFol = !folBtn.classList.contains("following");
          try {
            const fr = await fetch("/api/spotify/artist/follow", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ artist_id: ar.id || artistId, follow: nextFol }),
            });
            if (!fr.ok) {
              const fd = await fr.json().catch(() => ({}));
              throw new Error(fd.detail || "Reconectează contul Spotify pentru permisiunea Follow.");
            }
            ar.is_following = nextFol;
            folBtn.classList.toggle("following", nextFol);
            folBtn.textContent = nextFol ? "✓ Following" : "+ Follow";
            showToast(nextFol ? `Urmărești acum pe ${ar.title}!` : `Nu mai urmărești pe ${ar.title}.`);
          } catch (err) {
            showToast(err.message);
          }
        };
      }

      // Start Radio button
      const radBtn = el("btnSpHeroRadio");
      if (radBtn) {
        radBtn.hidden = false;
        radBtn.onclick = () => {
          if (window.AuraSpotifyRadio && typeof window.AuraSpotifyRadio.startArtistRadio === "function") {
            window.AuraSpotifyRadio.startArtistRadio(ar);
            return;
          }
          const uris = (ar.top_tracks && ar.top_tracks.length ? ar.top_tracks : ar.tracks || []).slice(0, 25).map((t) => t.uri).filter(Boolean);
          if (uris.length) {
            playSpotifyTracks({ uris });
            showToast(`Radio pornit pentru ${ar.title}!`);
          }
        };
      }

      sp.cardsFilter = "all";
      sp.cardsData = {
        query: ar.title,
        artists: [],
        albums: ar.albums || [],
        appears_on: ar.appears_on || [],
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

      const top10 = (ar.top_tracks && ar.top_tracks.length) ? ar.top_tracks.slice(0, 10) : (ar.tracks || []).slice(0, 10);
      const allList = ar.tracks || top10;
      const secHead = el("spTableSectionHead");
      const secTitle = el("spTableSectionTitle");
      const togBtn = el("btnSpToggleTopTracks");
      if (secHead && secTitle) {
        secHead.hidden = false;
        secTitle.textContent = `Populare • Top ${top10.length}`;
      }
      if (togBtn) {
        togBtn.hidden = allList.length <= top10.length;
        togBtn.textContent = `Vezi toate piesele (${allList.length})`;
        togBtn.onclick = () => {
          sp.artistShowAllTracks = !sp.artistShowAllTracks;
          if (sp.artistShowAllTracks) {
            secTitle.textContent = `Toate piesele încărcate (${allList.length})`;
            togBtn.textContent = "Arată doar Top 10";
            renderSpTrackTable(allList, { contextUri: "", allowPlayContext: false });
          } else {
            secTitle.textContent = `Populare • Top ${top10.length}`;
            togBtn.textContent = `Vezi toate piesele (${allList.length})`;
            renderSpTrackTable(top10, { contextUri: "", allowPlayContext: false });
          }
        };
      }
      renderSpTrackTable(top10, { contextUri: "", allowPlayContext: false });

      // Fans also like section
      const relWrap = el("spArtistRelatedWrap");
      const relRow = el("spArtistRelatedRow");
      if (relWrap && relRow) {
        const rels = ar.related_artists || [];
        relRow.innerHTML = "";
        relWrap.hidden = !rels.length;
        for (const rel of rels) {
          const card = document.createElement("div");
          card.className = "sp-carousel-card is-artist";
          card.innerHTML = `
            <div class="sp-card-art-wrap">
              <img src="${resolveSpImg(pickHdCover(rel))}" alt="" loading="lazy" decoding="async" />
              <button type="button" class="sp-hover-play" title="Redă">${SVG_PLAY_TRI}</button>
            </div>
            <strong></strong><span></span>
          `;
          card.querySelector("strong").textContent = rel.name;
          card.querySelector("span").textContent = rel.followers ? formatFollowersCount(rel.followers) : (rel.genres && rel.genres[0] ? rel.genres[0] : "Artist");
          card.onclick = (e) => {
            if (e.target.closest(".sp-hover-play")) return;
            loadSpArtist(rel.id);
          };
          card.querySelector(".sp-hover-play").onclick = async (e) => {
            e.stopPropagation();
            try {
              const rr = await fetch(`/api/spotify/artist/${encodeURIComponent(rel.id)}`);
              const rd = await rr.json();
              const uris = (rd.top_tracks || rd.tracks || []).slice(0, 15).map((t) => t.uri).filter(Boolean);
              if (uris.length) playSpotifyTracks({ uris });
            } catch (_) {}
          };
          relRow.appendChild(card);
        }
      }
    } catch (err) {
      setEmptyBoxText(el("spTracksContainer"), err.message);
    }
  }

  async function runSpSearch(q, navOpts = {}) {
    const query = String(q || "").trim();
    if (!query) return;
    setActiveSpNav("search");
    pushNavRoute({ type: "search", q: query, label: `Căutare: ${query}` }, Boolean(navOpts.fromHistory));
    if (el("spSearchInput")) el("spSearchInput").value = query;
    const gInp = el("globalSearchInput");
    if (gInp && document.activeElement !== gInp && document.body.classList.contains("spotify-live-active")) {
      gInp.value = query;
      if (el("btnGlobalSearchClear")) el("btnGlobalSearchClear").hidden = false;
    }
    el("spHeroType").textContent = "CĂUTARE SPOTIFY";
    el("spHeroTitle").textContent = `Rezultate pentru „${query}”`;
    el("spHeroSub").textContent = "Artiști, melodii, albume și playlist-uri din catalogul oficial Spotify";
    el("btnSpSendToConverter").hidden = true;
    if (el("spCardsToolbar")) el("spCardsToolbar").hidden = true;
    el("spSearchCards").hidden = true;
    el("spLoadMoreRow").hidden = true;
    el("spTracksContainer").innerHTML = `<div class="empty-box">Se caută pe Spotify...</div>`;
    try {
      const r = await fetch(`/api/spotify/search?q=${encodeURIComponent(query)}`);
      const d = await r.json();
      if (!r.ok) throw new Error(d.detail || "Eroare la căutare.");
      const artists = d.artists || [];
      const tracks = d.tracks || [];
      const albums = d.albums || [];
      const pls = d.playlists || [];

      sp.cardsFilter = "all";
      sp.cardsData = {
        query,
        artists,
        albums,
        appears_on: [],
        playlists: pls,
        playlistOffset: 10,
        hasMorePlaylists: pls.length > 0,
        showArtistsTab: true,
      };
      renderSpCardsGrid();

      if (artists[0] && artists[0].thumbnail) el("spHeroCover").src = resolveSpImg(artists[0].thumbnail);
      else if (tracks[0]) el("spHeroCover").src = resolveSpImg(tracks[0].thumbnail);
      renderSpTrackTable(tracks);
    } catch (err) {
      setEmptyBoxText(el("spTracksContainer"), err.message);
    }
  }

  let _auraBootFinished = false;

  function updateBootSplashUI(pct, status) {
    const p = Math.max(0, Math.min(100, Number(pct) || 0));
    const fill = el("auraBootBarFill");
    const pctEl = el("auraBootPct");
    const stEl = el("auraBootStatus");
    if (fill) fill.style.width = `${p}%`;
    if (pctEl) pctEl.textContent = `${Math.round(p)}%`;
    if (stEl && status) stEl.textContent = status;
    fetch("/api/app/boot-progress", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ pct: p, status: status || "" }),
    }).catch(() => {});
  }
  window.AuraBootProgress = updateBootSplashUI;

  function finishAuraBootSplash() {
    if (_auraBootFinished) return;
    _auraBootFinished = true;
    updateBootSplashUI(100, "Pregătit");
    fetch("/api/app/boot-ready", { method: "POST" }).catch(() => {});
    const overlay = el("auraWebBootSplash");
    if (overlay && !overlay.hidden) {
      overlay.classList.add("is-fading");
      setTimeout(() => {
        overlay.hidden = true;
        overlay.classList.remove("is-fading");
      }, 280);
    }
  }

  async function refreshSpotifyStatus(autoLoadContent = true, opts = {}) {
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
        el("spUserAvatar").src = resolveSpImg(sp.user.avatar);
        const prodRaw = String(sp.user.product || "free").trim();
        el("spPlanBadge").textContent = sp.user.is_premium
          ? "Premium"
          : (prodRaw ? prodRaw.charAt(0).toUpperCase() + prodRaw.slice(1).toLowerCase() : "Free");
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
          if (opts.isBootPreload) {
            updateBootSplashUI(86, "Se încarcă biblioteca...");
          }
          await Promise.allSettled([
            loadSpPlaylistsSidebar(false),
            loadSpHome({ fromHistory: false, isBootPreload: Boolean(opts.isBootPreload) }),
            checkWhatsNewBadgeInBackground(),
          ]);
          if (sp.currentTrack) {
            window.AuraSpotifyJam?.onLocalPlaybackEvent?.("startup");
          }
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
    } else if (!sp.bootPreloadInFlight) {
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
    if (!el("viewSpotify")) {
      finishAuraBootSplash();
      return;
    }

    const savedSpVol = localStorage.getItem("aura_sp_vol");
    let initSpVol = 0.85;
    if (savedSpVol !== null) {
      const pv = Number(savedSpVol);
      if (!Number.isNaN(pv) && pv >= 0 && pv <= 1) initSpVol = pv;
    }
    sp.prevVolUi = initSpVol > 0.04 ? initSpVol : 0.85;
    applySpotifyUiVolume(initSpVol, { uiOnly: true, fromPoll: true, skipSave: true });

    // Immediately pre-load Spotify Live AND synchronize Google / Firebase Cloud account in parallel
    // BEFORE the boot splash closes so both Spotify Live and your Cloud profile are 100% ready!
    sp.bootPreloadInFlight = true;
    updateBootSplashUI(80, "Se conectează serviciile...");
    const preloadPromise = refreshSpotifyStatus(true, { isBootPreload: true })
      .catch(() => null)
      .finally(() => {
        sp.bootPreloadInFlight = false;
      });
    const cloudSyncPromise = (async () => {
      for (let i = 0; i < 20 && !(window.AuraCloud && typeof window.AuraCloud.waitForInitialSync === "function"); i++) {
        await new Promise((r) => setTimeout(r, 25));
      }
      if (window.AuraCloud && typeof window.AuraCloud.waitForInitialSync === "function") {
        await window.AuraCloud.waitForInitialSync();
      }
    })().catch(() => null);

    const bootCapTimer = new Promise((resolve) => setTimeout(resolve, 6800));
    Promise.race([Promise.allSettled([preloadPromise, cloudSyncPromise]), bootCapTimer]).then(() => {
      updateBootSplashUI(98, "Se finalizează...");
      setTimeout(finishAuraBootSplash, 90);
    });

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
      if (sp.pollTimer) { clearInterval(sp.pollTimer); sp.pollTimer = null; }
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
    if (el("spHeroCover") && (!el("spHeroCover").getAttribute("src") || el("spHeroCover").dataset.placeholder === "1")) {
      el("spHeroCover").src = DEFAULT_COVER_SVG;
      delete el("spHeroCover").dataset.placeholder;
    }
    if (el("spFilterInput")) {
      el("spFilterInput").oninput = () => {
        renderSpTrackTable(sp.allTracks, sp._lastRenderOpts || {}, false);
      };
    }

    if (el("btnSpTabHome")) el("btnSpTabHome").onclick = () => loadSpHome();
    if (el("btnSpTabLiked")) el("btnSpTabLiked").onclick = () => loadSpLiked(false);
    if (el("btnSpTabSearch")) {
      el("btnSpTabSearch").onclick = () => {
        setActiveSpNav("search");
        pushNavRoute({ type: "search", q: (el("spSearchInput") ? el("spSearchInput").value.trim() : ""), label: "Căutare Spotify" });
        if (el("globalSearchInput")) el("globalSearchInput").focus();
      };
    }
    if (el("btnSpTabStats")) {
      el("btnSpTabStats").onclick = () => {
        setActiveSpNav("stats");
        pushNavRoute({ type: "stats", label: "Raport & Wrapped" });
        if (window.AuraSpotifyWrapped) window.AuraSpotifyWrapped.openStatsTab();
      };
    }
    if (el("btnSpNavBack")) el("btnSpNavBack").onclick = spNavBack;
    if (el("btnSpNavForward")) el("btnSpNavForward").onclick = spNavForward;
    if (el("btnSpWhatsNew")) el("btnSpWhatsNew").onclick = () => loadSpWhatsNew(false);
    if (el("btnSpWhatsNewRefresh")) el("btnSpWhatsNewRefresh").onclick = () => loadSpWhatsNew(true);

    document.querySelectorAll("#spHomeFilterChips .sp-chip").forEach((chip) => {
      chip.onclick = () => {
        sp.homeFilter = chip.dataset.homeFilter || "all";
        renderSpHomeRich();
      };
    });
    if (el("btnSpHomeRefresh")) {
      el("btnSpHomeRefresh").onclick = async (e) => {
        if (e) {
          e.preventDefault();
          e.stopPropagation();
        }
        const btn = el("btnSpHomeRefresh");
        if (!btn || btn.disabled || sp.homeRefreshInFlight) return;
        sp.homeRefreshInFlight = true;
        btn.classList.add("is-spinning");
        btn.disabled = true;
        try {
          const ok = await loadSpHome({ fromHistory: true, fresh: true });
          const now = Date.now();
          if (now - sp.lastHomeRefreshToastTs > 1500) {
            sp.lastHomeRefreshToastTs = now;
            showToast(ok ? "Pagina Acasă a fost actualizată!" : "Nu s-a putut actualiza pagina Acasă.");
          }
        } finally {
          btn.classList.remove("is-spinning");
          btn.disabled = false;
          sp.homeRefreshInFlight = false;
        }
      };
    }
    document.querySelectorAll("#spWhatsNewChips .sp-chip").forEach((chip) => {
      chip.onclick = () => {
        sp.whatsNewFilter = chip.dataset.wnFilter || "all";
        renderSpWhatsNewList();
      };
    });

    if (el("btnSpHeroShuffle")) {
      el("btnSpHeroShuffle").onclick = async () => {
        if (!sp.currentTracks.length) return;
        const pool = [...sp.currentTracks];
        for (let i = pool.length - 1; i > 0; i--) {
          const j = Math.floor(Math.random() * (i + 1));
          [pool[i], pool[j]] = [pool[j], pool[i]];
        }
        const uris = pool.slice(0, 50).map((t) => t.uri).filter(Boolean);
        if (uris.length) {
          await playSpotifyTracks({ uris });
          showToast("Redare Shuffle pornită!");
        }
      };
    }

    // Alt + Left/Right, Ctrl+A multi-select, Esc clear selection & Mouse side buttons (Back=3 / Forward=4)
    window.addEventListener("keydown", (e) => {
      const viewSp = el("viewSpotify");
      if (!viewSp || viewSp.hidden || !sp.connected) return;
      const tag = ((document.activeElement && document.activeElement.tagName) || "").toUpperCase();
      const isEditing = tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || Boolean(document.activeElement && document.activeElement.isContentEditable);
      if (e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey) {
        if (e.key === "ArrowLeft") {
          e.preventDefault();
          spNavBack();
        } else if (e.key === "ArrowRight") {
          e.preventDefault();
          spNavForward();
        }
      } else if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "a" && !isEditing) {
        if (sp.currentTracks.length && el("spTrackTableCard") && !el("spTrackTableCard").hidden) {
          e.preventDefault();
          sp.currentTracks.forEach((t) => { if (t && t.uri) sp.selectedUris.add(t.uri); });
          syncSelectionUI();
        }
      } else if (e.key === "Escape" && sp.selectedUris.size > 0) {
        clearTrackSelection();
      }
    });
    window.addEventListener("mouseup", (e) => {
      const viewSp = el("viewSpotify");
      if (!viewSp || viewSp.hidden || !sp.connected) return;
      if (e.button === 3) {
        e.preventDefault();
        spNavBack();
      } else if (e.button === 4) {
        e.preventDefault();
        spNavForward();
      }
    });

    if (el("btnSpLibCreate")) {
      el("btnSpLibCreate").onclick = (e) => {
        e.stopPropagation();
        if (window.AuraSpContextMenu && typeof window.AuraSpContextMenu.openPlaylistModal === "function") {
          window.AuraSpContextMenu.openPlaylistModal("create");
        } else if (window.AuraSpContextMenu) {
          window.AuraSpContextMenu.openCreateMenu(el("btnSpLibCreate"));
        }
      };
    }
    if (el("btnSpLibNewFolder")) {
      el("btnSpLibNewFolder").onclick = (e) => {
        e.stopPropagation();
        if (window.AuraSpContextMenu && typeof window.AuraSpContextMenu.openFolderModal === "function") {
          window.AuraSpContextMenu.openFolderModal(null);
        }
      };
    }
    const setLibSearchOpen = (open) => {
      const wrap = el("spLibSearchWrap");
      const toggleBtn = el("btnSpLibSearchToggle");
      const inp = el("spSidebarSearch");
      if (!wrap) return;
      wrap.classList.toggle("open", open);
      wrap.setAttribute("aria-hidden", open ? "false" : "true");
      if (toggleBtn) {
        toggleBtn.classList.toggle("active", open);
        toggleBtn.setAttribute("aria-expanded", open ? "true" : "false");
      }
      if (open && inp) {
        setTimeout(() => inp.focus(), 40);
      } else if (!open && inp && inp.value) {
        inp.value = "";
        sp.sidebarSearch = "";
        renderSpSidebar();
      }
    };
    if (el("btnSpLibSearchToggle")) {
      el("btnSpLibSearchToggle").onclick = (e) => {
        e.stopPropagation();
        const wrap = el("spLibSearchWrap");
        const isOpen = Boolean(wrap && wrap.classList.contains("open"));
        setLibSearchOpen(!isOpen);
      };
    }
    if (el("btnSpLibSearchClose")) {
      el("btnSpLibSearchClose").onclick = (e) => {
        e.stopPropagation();
        setLibSearchOpen(false);
      };
    }
    el("btnSpRefreshLib").onclick = () => loadSpSidebarTab(sp.sidebarTab, true);
    document.querySelectorAll("#spSidebarTabs .sp-lib-tab").forEach((btn) => {
      btn.onclick = () => loadSpSidebarTab(btn.dataset.libtab || "playlists");
    });
    if (el("spSidebarSearch")) {
      el("spSidebarSearch").oninput = () => {
        sp.sidebarSearch = el("spSidebarSearch").value || "";
        renderSpSidebar();
      };
      el("spSidebarSearch").addEventListener("keydown", (e) => {
        if (e.key === "Escape") {
          e.preventDefault();
          setLibSearchOpen(false);
        }
      });
    }
    if (el("spTableHeader")) {
      el("spTableHeader").querySelectorAll("[data-sort-col]").forEach((colEl) => {
        colEl.onclick = () => {
          const c = colEl.dataset.sortCol;
          if (!c) return;
          if (sp.sortState.col !== c) sp.sortState = { col: c, dir: 1 };
          else if (sp.sortState.dir === 1) sp.sortState = { col: c, dir: -1 };
          else sp.sortState = { col: "", dir: 0 };
          renderSpTrackTable(sp.allTracks, sp._lastRenderOpts || {}, false);
        };
      });
    }
    if (el("btnSpSelectionClear")) el("btnSpSelectionClear").onclick = clearTrackSelection;
    if (el("btnSpSelectionMenu")) {
      el("btnSpSelectionMenu").onclick = (e) => {
        const targets = getSelectedTrackObjects();
        if (!targets.length || !window.AuraSpContextMenu) return;
        const r = el("btnSpSelectionMenu").getBoundingClientRect();
        const fakeEvt = {
          preventDefault() {},
          stopPropagation() {},
          clientX: r.left,
          clientY: r.bottom + 6,
        };
        window.AuraSpContextMenu.openTrackMenu(fakeEvt, targets, {
          isOwnedPlaylist: isCurrentPlaylistOwned(),
          playlistId: (sp._lastRenderOpts && sp._lastRenderOpts.playlistId) || "",
        });
      };
    }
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
      if (sp.currentCollectionObj && sp.currentCollectionObj.uri && sp.currentCollectionObj.content_type !== "artist") {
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
        renderSpTrackTable(sp.allTracks, sp._lastRenderOpts || {}, false);
        showToast(sp.djMix ? "DJ Mix activat (BPM, Camelot Key & Tranziții Auto)" : "DJ Mix dezactivat");
      };
    }

    if (el("btnSpDjSort")) {
      el("btnSpDjSort").onclick = () => {
        const camVal = (c) => (!c || c.length < 2 ? 999 : parseInt(c.slice(0, -1), 10) * 2 + (c.endsWith("B") ? 1 : 0));
        const sorted = [...sp.currentTracks].sort((a, b) => {
          const da = sp.djMeta[a.id] || {};
          const db = sp.djMeta[b.id] || {};
          const diff = camVal(da.camelot) - camVal(db.camelot);
          return diff !== 0 ? diff : (da.bpm || 0) - (db.bpm || 0);
        });
        const prevOpts = sp._lastRenderOpts || {};
        sp.sortState = { col: "", dir: 0 };
        renderSpTrackTable(
          sorted,
          {
            ...prevOpts,
            showDateAdded: Boolean(prevOpts.showDateAdded),
            playlistId: prevOpts.playlistId || "",
            contextUri: "",
            allowPlayContext: false,
          },
          false
        );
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
      showToast("Procesarea DSP este activă — poți schimba profilul audio în timp real.");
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

    if (el("btnSpOpenNowPlaying")) el("btnSpOpenNowPlaying").onclick = () => openSpDrawer("now");
    el("btnSpOpenLyrics").onclick = () => openSpDrawer("lyrics");
    el("btnSpOpenQueue").onclick = () => openSpDrawer("queue");
    if (el("btnSpDrawerNow")) el("btnSpDrawerNow").onclick = () => { if (sp.drawerTab !== "now") openSpDrawer("now"); };
    el("btnSpDrawerLyrics").onclick = () => { if (sp.drawerTab !== "lyrics") openSpDrawer("lyrics"); };
    el("btnSpDrawerQueue").onclick = () => { if (sp.drawerTab !== "queue") openSpDrawer("queue"); };
    if (el("btnSpDrawerFriends")) el("btnSpDrawerFriends").onclick = () => { if (sp.drawerTab !== "friends") openSpDrawer("friends"); };
    if (el("btnSpOpenFriends")) el("btnSpOpenFriends").onclick = () => openSpDrawer("friends");
    if (el("btnSpFriendsJamOpen")) {
      el("btnSpFriendsJamOpen").onclick = () => {
        if (window.AuraSpotifyJam) window.AuraSpotifyJam.togglePopover();
      };
    }
    if (el("btnSpDevicesRefresh")) {
      el("btnSpDevicesRefresh").onclick = (e) => {
        e.stopPropagation();
        refreshDevicesMenu();
      };
    }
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
