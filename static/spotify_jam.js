/* ============================================================================
 * AURA MUSIC — HYBRID AUTOPLAY / RADIO & FIREBASE JAM / FRIEND ACTIVITY
 * 5.1 Resilient Hybrid Song/Artist Radio + Autoplay Queue Extension
 * 5.2 Firebase Cloud Transport (Firestore Friends + RTDB Presence & Jam Rooms)
 *     - Zero writes on timeupdate (strictly event-driven for Spark Free plan)
 *     - Zero-drift serverTimeOffset sync (>1.5s seek threshold)
 *     - Full friend code, requests, sorting, LIVE JAM 1-click join & Private Session
 * ============================================================================ */
(function () {
  const AUTOPLAY_KEY = "aura_sp_autoplay_v1";

  const el = (id) => document.getElementById(id);

  function bridge() {
    return window.AuraSpotifyBridge || null;
  }

  function social() {
    return window.AuraFirebaseSocial || null;
  }

  function toast(msg) {
    if (typeof window.showToast === "function") window.showToast(msg);
  }

  function resolveImg(url) {
    if (!url) return "";
    if (typeof window.resolveSpImg === "function") return window.resolveSpImg(url);
    if (typeof window.resolveCoverSrc === "function") return window.resolveCoverSrc(url);
    return url;
  }

  /* =========================================================================
     5.1 AUTOPLAY & HYBRID SONG / ARTIST RADIO (UNCHANGED)
     ========================================================================= */
  let autoplayEnabled = localStorage.getItem(AUTOPLAY_KEY) !== "0";
  const recentPlayedIds = [];
  let lastAutoplaySeedId = "";
  let autoplayBusy = false;
  let autoplayTimer = null;

  function recordPlayedId(tid) {
    if (!tid) return;
    if (recentPlayedIds[0] === tid) return;
    const idx = recentPlayedIds.indexOf(tid);
    if (idx >= 0) recentPlayedIds.splice(idx, 1);
    recentPlayedIds.unshift(tid);
    if (recentPlayedIds.length > 40) recentPlayedIds.pop();
  }

  function syncAutoplayToggles() {
    if (el("spQueueAutoplayToggle")) el("spQueueAutoplayToggle").checked = autoplayEnabled;
    if (el("setSpAutoplay")) el("setSpAutoplay").checked = autoplayEnabled;
  }

  function setAutoplayEnabled(val) {
    autoplayEnabled = Boolean(val);
    try { localStorage.setItem(AUTOPLAY_KEY, autoplayEnabled ? "1" : "0"); } catch (_) {}
    syncAutoplayToggles();
  }

  async function requestHybridRadio(payload) {
    const r = await fetch("/api/spotify/radio", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        seed_track_id: payload.seed_track_id || "",
        seed_artist_id: payload.seed_artist_id || "",
        seed_artist_name: payload.seed_artist_name || "",
        seed_title: payload.seed_title || "",
        exclude_ids: recentPlayedIds.slice(0, 30),
        limit: payload.limit || 15,
      }),
    });
    const d = await r.json();
    if (!r.ok) throw new Error(d.detail || "Nu s-a putut genera Radio.");
    return d;
  }

  async function startTrackRadio(track) {
    if (!track) return;
    toast(`Se generează Radio pentru „${track.title}”...`);
    try {
      const leadArtist =
        (Array.isArray(track.artists_meta) && track.artists_meta[0]) ||
        (Array.isArray(track.artists) && track.artists[0]) ||
        {};
      const res = await requestHybridRadio({
        seed_track_id: track.id || "",
        seed_artist_id: leadArtist.id || "",
        seed_artist_name: leadArtist.name || track.artist || "",
        seed_title: track.title || "",
        limit: 16,
      });
      const tracks = res.tracks || [];
      if (!tracks.length) {
        toast("Nu s-au găsit suficiente piese similare.");
        return;
      }
      const uris = [track.uri, ...tracks.map((t) => t.uri)].filter(Boolean);
      const br = bridge();
      if (br) br.playTracks(uris, track);
      toast(`Radio piesă pornit • ${tracks.length} piese similare!`);
    } catch (err) {
      toast(err.message);
    }
  }

  async function startArtistRadio(artist) {
    if (!artist) return;
    const name = artist.title || artist.name || "Artist";
    toast(`Se generează Radio pentru ${name}...`);
    try {
      const res = await requestHybridRadio({
        seed_artist_id: artist.id || "",
        seed_artist_name: name,
        limit: 18,
      });
      const tracks = res.tracks || [];
      if (!tracks.length) {
        toast("Nu s-au găsit piese pentru acest Radio.");
        return;
      }
      const uris = tracks.map((t) => t.uri).filter(Boolean);
      const br = bridge();
      if (br) br.playTracks(uris, tracks[0]);
      toast(`Artist Radio pornit: ${name} (${tracks.length} piese)!`);
    } catch (err) {
      toast(err.message);
    }
  }

  async function checkAutoplayNearEnd() {
    const br = bridge();
    if (!br) return;
    const info = br.getPlaybackInfo();
    if (!info || !info.connected || !info.track || !info.track.id) return;
    recordPlayedId(info.track.id);

    // If we are Host in a Jam with shared queue tracks, let Jam Host auto-advance handle the next track!
    const soc = social();
    const st = soc ? soc.getState() : null;
    if (st && st.jamRoom && st.jamRoom.queue && st.jamRoom.queue.length > 0) {
      return;
    }

    if (!autoplayEnabled || !info.isPlaying || info.repeatMode !== "off" || autoplayBusy) return;
    if (!info.durationMs || info.durationMs < 25000) return;

    const remainingMs = info.durationMs - info.positionMs;
    if (remainingMs > 6500 || remainingMs < 800) return;
    if (lastAutoplaySeedId === info.track.id) return;

    autoplayBusy = true;
    try {
      const qr = await fetch(`/api/spotify/queue?t=${Date.now()}`, { cache: "no-store" });
      const qd = qr.ok ? await qr.json() : { queue: [] };
      const upcoming = qd.queue || [];
      if (upcoming.length > 0) return;
      lastAutoplaySeedId = info.track.id;
      const lead = (Array.isArray(info.track.artists) && info.track.artists[0]) || {};
      const radio = await requestHybridRadio({
        seed_track_id: info.track.id,
        seed_artist_id: lead.id || "",
        seed_artist_name: lead.name || info.track.artist || "",
        seed_title: info.track.title || "",
        limit: 12,
      });
      const tracks = radio.tracks || [];
      let added = 0;
      for (const tr of tracks.slice(0, 12)) {
        if (tr.uri && (await br.addToQueue(tr.uri))) added++;
      }
      if (added > 0) {
        toast(`Autoplay: adăugate ${added} piese similare în coadă!`);
      }
    } catch (_) {
    } finally {
      autoplayBusy = false;
    }
  }

  /* =========================================================================
     5.2 FIREBASE JAM SESSION & FRIEND ACTIVITY UI + PLAYER SYNC BRIDGE
     ========================================================================= */
  const ui = {
    popoverEl: null,
    socialState: null,
    syncGuardTimer: null,
    hostAdvanceLockId: "",
    hostAdvanceBusy: false,
    removeConfirmUid: "",
    removeConfirmTimer: null,
    unsubState: null,
    unsubRemote: null,
  };

  function getLocalPlaybackSnapshot(positionOverrideMs = null) {
    const br = bridge();
    if (!br || typeof br.getPlaybackInfo !== "function") return null;
    const info = br.getPlaybackInfo();
    if (!info) return null;
    const colTitle = (br.sp && br.sp.currentCollectionObj && br.sp.currentCollectionObj.title) || "Spotify Live";
    return {
      connected: Boolean(info.connected),
      track: info.track || null,
      isPlaying: Boolean(info.isPlaying),
      positionMs:
        typeof positionOverrideMs === "number" && !Number.isNaN(positionOverrideMs)
          ? Math.max(0, Math.round(positionOverrideMs))
          : Math.max(0, Math.round(info.positionMs || 0)),
      durationMs: Math.max(0, Math.round(info.durationMs || 0)),
      playlistName: colTitle,
    };
  }

  // Strictly event-driven playback notification (NEVER called on timeupdate!)
  function onLocalPlaybackEvent(reason, positionOverrideMs = null) {
    const soc = social();
    if (!soc) return;
    const snap = getLocalPlaybackSnapshot(positionOverrideMs);
    if (!snap) return;

    // 1) Update RTDB presence/{uid}/nowPlaying ONLY on track_change, play_pause, or startup (never seek)
    if (reason === "track_change" || reason === "play_pause" || reason === "startup") {
      soc.publishNowPlaying(snap, { force: reason === "startup" });
    }

    // 2) Update RTDB jams/{code}/state on track_change, play_pause, manual_seek, or manual_sync
    if (soc.isInJam() && !soc.isApplyingJamSync()) {
      if (reason === "track_change" || reason === "play_pause" || reason === "manual_seek" || reason === "manual_sync") {
        soc.publishJamPlaybackState(snap, reason);
      }
    }
  }

  // Remote Jam state applier (Zero-drift via serverTimeOffset, >1.5s seek guard, zero feedback loop!)
  function applyRemoteJamState(room) {
    const soc = social();
    if (!soc || !room || !room.state) return;
    const st = room.state;
    const pub = soc.getState();
    if (st.updatedBy && st.updatedBy === pub.uid) return;

    const br = bridge();
    if (!br) return;
    const localInfo = br.getPlaybackInfo();
    if (!localInfo || !localInfo.connected) return;

    const srvNow = soc.getServerNow();
    const targetMs = st.isPlaying
      ? Math.max(0, Math.round(srvNow - Number(st.startedAtServerMs || srvNow)))
      : Math.max(0, Math.round(Number(st.positionMs || 0)));

    const targetUri = st.uri || (st.trackId ? `spotify:track:${st.trackId}` : "");
    const localTrackId = localInfo.track ? localInfo.track.id || "" : "";
    const localTrackUri = localInfo.track ? localInfo.track.uri || "" : "";
    const isDifferentTrack = Boolean(
      targetUri &&
        ((st.trackId && localTrackId && st.trackId !== localTrackId) ||
          (!st.trackId && targetUri !== localTrackUri) ||
          !localInfo.track)
    );

    // Guard flag prevents re-broadcasting our own remote-triggered playback changes back to Firebase!
    soc.setApplyingJamSync(true);
    if (ui.syncGuardTimer) clearTimeout(ui.syncGuardTimer);
    ui.syncGuardTimer = setTimeout(() => {
      ui.syncGuardTimer = null;
      const s2 = social();
      if (s2) s2.setApplyingJamSync(false);
    }, isDifferentTrack ? 3200 : 1800);

    try {
      // 1) Track differs -> load & play via Aura Music player
      if (isDifferentTrack) {
        br.playTracks([targetUri], {
          id: st.trackId || "",
          uri: targetUri,
          title: st.title || "Track",
          artist: st.artist || "",
          album: st.album || "",
          cover: st.cover || "",
          duration: Math.round((st.durationMs || 0) / 1000),
        });
        if (targetMs > 1500) {
          setTimeout(() => {
            br.seekToMs(targetMs, { fromJamSync: true });
          }, 750);
        }
        if (!st.isPlaying) {
          setTimeout(() => {
            if (typeof window.handleSpotifyMediaCommand === "function") {
              window.handleSpotifyMediaCommand("pause");
            }
          }, 950);
        }
        return;
      }

      // 2) Same track -> sync Play / Pause state directly on Spotify engine (never local player!)
      if (Boolean(st.isPlaying) !== Boolean(localInfo.isPlaying)) {
        if (typeof window.handleSpotifyMediaCommand === "function") {
          window.handleSpotifyMediaCommand(st.isPlaying ? "play" : "pause");
        }
      }

      // 3) Drift compensation ONLY when delta > 1500ms (zero micro-stutters!)
      const localPosMs = Number(localInfo.positionMs || 0);
      if (Math.abs(localPosMs - targetMs) > 1500) {
        br.seekToMs(targetMs, { fromJamSync: true });
      }
    } catch (_) {}
  }

  // Host-only check for shared queue auto-advance at track end (reads local clock ONLY — zero Firebase writes during playback!)
  async function checkJamHostQueueAdvance() {
    const soc = social();
    if (!soc || !soc.isJamHost()) return;
    const st = soc.getState();
    if (!st.jamRoom || !st.jamRoom.queue || !st.jamRoom.queue.length) return;
    if (ui.hostAdvanceBusy) return;

    const br = bridge();
    if (!br) return;
    const info = br.getPlaybackInfo();
    if (!info || !info.connected || !info.isPlaying || !info.track) return;
    if (!info.durationMs || info.durationMs < 10000) return;

    const remainingMs = info.durationMs - Number(info.positionMs || 0);
    if (remainingMs > 1800 || remainingMs < -1000) return;

    const lockKey = `${info.track.id || info.track.uri}|${st.jamRoom.queue[0].key}`;
    if (ui.hostAdvanceLockId === lockKey) return;
    ui.hostAdvanceLockId = lockKey;
    ui.hostAdvanceBusy = true;

    try {
      const nextTrack = await soc.hostPopNextQueueItem();
      if (nextTrack && nextTrack.uri) {
        br.playTracks([nextTrack.uri], nextTrack);
        toast(`Jam: urmează „${nextTrack.title}” (de ${nextTrack.addedByName})`);
      }
    } catch (_) {
    } finally {
      setTimeout(() => {
        ui.hostAdvanceBusy = false;
      }, 2500);
    }
  }

  function formatAgo(tsMs) {
    if (!tsMs) return "offline";
    const diffSec = Math.max(0, Math.floor((Date.now() - Number(tsMs)) / 1000));
    if (diffSec < 60) return "acum câteva sec.";
    const mins = Math.floor(diffSec / 60);
    if (mins < 60) return `acum ${mins} min`;
    const hrs = Math.floor(mins / 60);
    if (hrs < 24) return `acum ${hrs}h`;
    const days = Math.floor(hrs / 24);
    return `acum ${days}z`;
  }

  function updateTopBadges(s) {
    if (!s) return;
    const dot = el("spJamStatusDot");
    const lbl = el("spJamTopLabel");
    if (dot) dot.classList.toggle("online", Boolean(s.connected));
    if (lbl) {
      if (s.jamRoom && s.jamRoom.code) lbl.textContent = `Jam • ${s.jamRoom.code}`;
      else lbl.textContent = "Jam";
    }
    if (el("btnSpJam")) el("btnSpJam").classList.toggle("active", Boolean(s.jamRoom));

    // Pending friend requests badge on topbar Friends button
    const frBtn = el("btnSpOpenFriends");
    if (frBtn) {
      let badge = frBtn.querySelector(".sp-fr-req-dot");
      const reqCount = (s.incomingRequests || []).length;
      if (reqCount > 0) {
        if (!badge) {
          badge = document.createElement("span");
          badge.className = "sp-fr-req-dot";
          frBtn.appendChild(badge);
        }
        badge.textContent = reqCount > 9 ? "9+" : String(reqCount);
        badge.hidden = false;
      } else if (badge) {
        badge.hidden = true;
      }
    }

    // Settings modal Firebase Social indicator & Private Session toggle sync
    if (el("setSocialFirebaseDot")) {
      el("setSocialFirebaseDot").classList.toggle("online", Boolean(s.connected));
    }
    if (el("setSocialFirebaseText")) {
      el("setSocialFirebaseText").textContent = s.statusLabel || "Offline";
    }
    if (el("setPrivateSession")) {
      el("setPrivateSession").checked = Boolean(s.privateSession);
    }
  }

  /* =========================================================================
     FRIEND ACTIVITY / SOCIAL DRAWER PANE (FAZA 2 + FAZA 3)
     ========================================================================= */
  function renderBannerHtml(banner) {
    if (!banner) return "";
    const showCloudBtn = banner.kind === "signed_out" || banner.kind === "no_config";
    return `
      <div class="sp-social-banner kind-${banner.kind}">
        <div class="sp-social-banner-title">${banner.title}</div>
        <p class="sp-social-banner-msg"></p>
        ${showCloudBtn ? `<button type="button" class="mini-btn emerald-solid sp-open-cloud-btn" style="margin-top:6px">Deschide Cont Cloud</button>` : ""}
      </div>
    `;
  }

  function renderFriendsPane() {
    const box = el("spFriendsList");
    if (!box) return;
    const soc = social();
    const s = ui.socialState || (soc ? soc.getState() : null);

    if (!s) {
      box.innerHTML = `<div class="sp-offline-card"><p>Se inițializează serviciul Firebase Social...</p></div>`;
      return;
    }

    const prevAddInp = el("inpAddFriendCode");
    const savedAdd = prevAddInp
      ? {
          value: prevAddInp.value,
          focused: document.activeElement === prevAddInp,
          selStart: prevAddInp.selectionStart,
          selEnd: prevAddInp.selectionEnd,
        }
      : null;

    box.innerHTML = "";

    // 1) Compact Firebase status bar + Private Session toggle
    const statusBar = document.createElement("div");
    statusBar.className = "sp-social-status-bar";
    statusBar.innerHTML = `
      <div class="sp-social-status-left">
        <span class="sp-jam-dot ${s.connected ? "online" : ""}"></span>
        <span class="sp-social-status-lbl">Firebase: <strong></strong></span>
      </div>
      <label class="sp-priv-toggle" title="Ascunde temporar ce asculți față de prieteni">
        <input type="checkbox" id="spDrawerPrivateSessionChk" ${s.privateSession ? "checked" : ""} />
        <span>Privat</span>
      </label>
    `;
    statusBar.querySelector(".sp-social-status-lbl strong").textContent = s.statusLabel;
    statusBar.querySelector("#spDrawerPrivateSessionChk").onchange = (e) => {
      if (soc) {
        soc.setPrivateSession(e.target.checked);
        toast(e.target.checked ? "Sesiune Privată activată — activitatea ta este ascunsă." : "Sesiune Privată dezactivată.");
      }
    };
    box.appendChild(statusBar);

    // 2) Graceful banner (missing databaseURL / signed out / Firestore/RTDB rules hint)
    if (s.banner) {
      const bWrap = document.createElement("div");
      bWrap.innerHTML = renderBannerHtml(s.banner);
      const msgEl = bWrap.querySelector(".sp-social-banner-msg");
      if (msgEl) msgEl.textContent = s.banner.message;
      const cloudBtn = bWrap.querySelector(".sp-open-cloud-btn");
      if (cloudBtn) {
        cloudBtn.onclick = () => {
          if (window.AuraCloud && typeof window.AuraCloud.open === "function") {
            window.AuraCloud.open();
          }
        };
      }
      box.appendChild(bWrap.firstElementChild);
      if (!s.signedIn) return;
    }

    // 3) My Friend Code card (AURA-XXXX + Copy)
    const codeCard = document.createElement("div");
    codeCard.className = "sp-social-code-card";
    codeCard.innerHTML = `
      <div style="min-width:0">
        <div class="sp-social-micro-lbl">CODUL TĂU DE PRIETEN</div>
        <div class="sp-social-my-code" id="spMyFriendCodeVal"></div>
      </div>
      <button type="button" class="mini-btn emerald-solid" id="btnCopyMyFriendCode" ${s.friendCode ? "" : "disabled"}>Copiază</button>
    `;
    codeCard.querySelector("#spMyFriendCodeVal").textContent = s.friendCode || "Se generează...";
    codeCard.querySelector("#btnCopyMyFriendCode").onclick = () => {
      if (!s.friendCode) return;
      if (navigator.clipboard) {
        navigator.clipboard.writeText(s.friendCode).then(() => toast(`Cod de prieten copiat: ${s.friendCode}`)).catch(() => {});
      }
    };
    box.appendChild(codeCard);

    // 4) Add Friend by friendCode
    const addBox = document.createElement("div");
    addBox.className = "sp-social-add-row";
    addBox.innerHTML = `
      <input type="text" id="inpAddFriendCode" placeholder="Cod prieten (AURA-7X9K)" maxlength="14" spellcheck="false" />
      <button type="button" class="mini-btn emerald-solid" id="btnSendFriendReq">Adaugă</button>
    `;
    const inpAdd = addBox.querySelector("#inpAddFriendCode");
    const btnAdd = addBox.querySelector("#btnSendFriendReq");
    if (savedAdd && inpAdd) {
      inpAdd.value = savedAdd.value;
    }
    const submitAdd = async () => {
      const code = (inpAdd.value || "").trim();
      if (!code || !soc) return;
      btnAdd.disabled = true;
      btnAdd.textContent = "...";
      try {
        const res = await soc.sendFriendRequestByCode(code);
        inpAdd.value = "";
        toast(
          res.autoAccepted
            ? `${res.targetName} îți trimisese deja o cerere — sunteți acum prieteni!`
            : `Cerere de prietenie trimisă către ${res.targetName}!`
        );
      } catch (err) {
        toast(err.message || "Nu s-a putut trimite cererea.");
      } finally {
        btnAdd.disabled = false;
        btnAdd.textContent = "Adaugă";
      }
    };
    btnAdd.onclick = submitAdd;
    inpAdd.onkeydown = (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        submitAdd();
      }
    };
    box.appendChild(addBox);
    if (savedAdd && savedAdd.focused && inpAdd) {
      inpAdd.focus();
      try {
        if (typeof savedAdd.selStart === "number" && typeof savedAdd.selEnd === "number") {
          inpAdd.setSelectionRange(savedAdd.selStart, savedAdd.selEnd);
        }
      } catch (_) {}
    }

    // 5) Incoming Friend Requests section
    const reqs = s.incomingRequests || [];
    if (reqs.length > 0) {
      const reqSec = document.createElement("div");
      reqSec.className = "sp-social-section";
      reqSec.innerHTML = `
        <div class="sp-social-sec-head">
          <span>CERERI PRIMITE</span>
          <span class="sp-social-count-pill">${reqs.length}</span>
        </div>
        <div class="sp-social-req-list"></div>
      `;
      const rList = reqSec.querySelector(".sp-social-req-list");
      for (const rq of reqs) {
        const row = document.createElement("div");
        row.className = "sp-friend-req-card";
        const av = rq.fromAvatar ? resolveImg(rq.fromAvatar) : "";
        row.innerHTML = `
          <div class="sp-friend-top">
            ${av ? `<img class="sp-friend-ava" alt="" />` : `<div class="sp-friend-ava sp-ava-fallback"></div>`}
            <div class="sp-friend-meta">
              <div class="sp-friend-name"><span class="fr-nm"></span></div>
              <div class="sp-friend-ctx"></div>
            </div>
          </div>
          <div class="sp-req-actions">
            <button type="button" class="mini-btn emerald-solid btn-req-acc">Acceptă</button>
            <button type="button" class="mini-btn ghost btn-req-dec">Refuză</button>
          </div>
        `;
        const rqImg = row.querySelector("img.sp-friend-ava");
        if (rqImg && av) rqImg.src = av;
        row.querySelector(".fr-nm").textContent = rq.fromName;
        row.querySelector(".sp-friend-ctx").textContent = rq.fromFriendCode || "Cerere de prietenie";
        const fbAv = row.querySelector(".sp-ava-fallback");
        if (fbAv) fbAv.textContent = (rq.fromName || "A").slice(0, 2).toUpperCase();
        row.querySelector(".btn-req-acc").onclick = async () => {
          try {
            await soc.acceptFriendRequest(rq);
            toast(`${rq.fromName} a fost adăugat la prieteni!`);
          } catch (err) {
            toast(err.message || "Eroare la acceptare.");
          }
        };
        row.querySelector(".btn-req-dec").onclick = async () => {
          try {
            await soc.declineFriendRequest(rq);
            toast("Cerere refuzată.");
          } catch (_) {}
        };
        rList.appendChild(row);
      }
      box.appendChild(reqSec);
    }

    // 6) Accepted Friends sorted (1. Online+Jam, 2. Online+Music, 3. Online, 4. Offline)
    const friends = s.friends || [];
    const frSec = document.createElement("div");
    frSec.className = "sp-social-section";
    frSec.innerHTML = `
      <div class="sp-social-sec-head">
        <span>PRIETENI (${friends.length})</span>
      </div>
    `;

    if (!friends.length) {
      const empty = document.createElement("div");
      empty.className = "empty-box";
      empty.style.padding = "14px";
      empty.style.fontSize = "11.5px";
      empty.textContent = "Trimite codul tău de prieten sau adaugă un prieten mai sus pentru a vedea ce ascultă live.";
      frSec.appendChild(empty);
      box.appendChild(frSec);
      return;
    }

    const br = bridge();
    for (const fr of friends) {
      const card = document.createElement("div");
      card.className = `sp-friend-card ${fr.online ? "is-online" : "is-offline"} ${fr.activeJamCode ? "is-in-jam" : ""}`;
      const avaSrc = fr.avatar ? resolveImg(fr.avatar) : "";
      const np = fr.nowPlaying;
      const statusText = fr.activeJamCode
        ? "LIVE JAM"
        : fr.online
        ? fr.isPlaying
          ? "● Ascultă"
          : "● Online"
        : formatAgo(fr.lastSeen);

      card.innerHTML = `
        <div class="sp-friend-top">
          <div class="sp-friend-ava-wrap">
            ${avaSrc ? `<img class="sp-friend-ava" alt="" />` : `<div class="sp-friend-ava sp-ava-fallback"></div>`}
            <span class="sp-friend-online-dot ${fr.online ? "online" : ""}"></span>
          </div>
          <div class="sp-friend-meta">
            <div class="sp-friend-name">
              <span class="fr-nm"></span>
              <div style="display:flex;align-items:center;gap:5px;flex-shrink:0">
                ${fr.activeJamCode ? `<span class="sp-live-jam-badge">LIVE JAM</span>` : `<span class="sp-friend-ago ${fr.online ? "is-on" : ""}">${statusText}</span>`}
                <button type="button" class="sp-friend-rm-btn" title="Elimină prieten">✕</button>
              </div>
            </div>
            <div class="sp-friend-track"></div>
            <div class="sp-friend-ctx"></div>
          </div>
        </div>
        <div class="sp-friend-actions"></div>
      `;

      const frImg = card.querySelector("img.sp-friend-ava");
      if (frImg && avaSrc) frImg.src = avaSrc;
      card.querySelector(".fr-nm").textContent = fr.displayName;
      const fbAv = card.querySelector(".sp-ava-fallback");
      if (fbAv) fbAv.textContent = (fr.displayName || "P").slice(0, 2).toUpperCase();

      const trLine = card.querySelector(".sp-friend-track");
      const ctxLine = card.querySelector(".sp-friend-ctx");
      if (np && np.title) {
        trLine.textContent = `${np.title}${np.artist ? " — " + np.artist : ""}`;
        ctxLine.textContent = np.playlistName ? `♪ ${np.playlistName}` : (np.album ? `💿 ${np.album}` : "");
      } else if (fr.online) {
        trLine.textContent = fr.activeJamCode ? `În camera Jam ${fr.activeJamCode}` : "Activ în NOXTRIX";
        ctxLine.textContent = "";
      } else {
        trLine.textContent = "Offline";
        ctxLine.textContent = fr.lastSeen ? `Ultima dată: ${formatAgo(fr.lastSeen)}` : "";
      }

      const actions = card.querySelector(".sp-friend-actions");
      if (fr.activeJamCode) {
        const joinJamBtn = document.createElement("button");
        joinJamBtn.type = "button";
        joinJamBtn.className = "mini-btn emerald-solid";
        joinJamBtn.style.cssText = "font-size:10.5px;padding:3px 10px";
        joinJamBtn.textContent = `Alătură-te (${fr.activeJamCode})`;
        joinJamBtn.onclick = async () => {
          try {
            await soc.joinJam(fr.activeJamCode);
            toast(`Te-ai alăturat sesiunii Jam ${fr.activeJamCode}!`);
            if (!ui.popoverEl) toggleJamPopover();
          } catch (err) {
            toast(err.message || "Nu s-a putut intra în Jam.");
          }
        };
        actions.appendChild(joinJamBtn);
      } else if (np && (np.uri || np.trackId) && br) {
        const playBtn = document.createElement("button");
        playBtn.type = "button";
        playBtn.className = "mini-btn ghost";
        playBtn.style.cssText = "font-size:10.5px;padding:3px 10px";
        playBtn.textContent = "▶ Ascultă și tu";
        playBtn.onclick = () => {
          const uri = np.uri || `spotify:track:${np.trackId}`;
          br.playTracks([uri], {
            id: np.trackId || "",
            uri,
            title: np.title,
            artist: np.artist,
            album: np.album || "",
            cover: np.cover || "",
          });
          toast(`Asculți acum: ${np.title}`);
        };
        actions.appendChild(playBtn);
      }
      if (!actions.childNodes.length) actions.hidden = true;

      const rmBtn = card.querySelector(".sp-friend-rm-btn");
      rmBtn.onclick = async (e) => {
        e.stopPropagation();
        if (ui.removeConfirmUid !== fr.uid) {
          ui.removeConfirmUid = fr.uid;
          rmBtn.textContent = "Sigur?";
          rmBtn.classList.add("confirm");
          if (ui.removeConfirmTimer) clearTimeout(ui.removeConfirmTimer);
          ui.removeConfirmTimer = setTimeout(() => {
            ui.removeConfirmUid = "";
            renderFriendsPane();
          }, 3500);
          return;
        }
        ui.removeConfirmUid = "";
        try {
          await soc.removeFriend(fr.uid);
          toast(`${fr.displayName} a fost eliminat din prieteni.`);
        } catch (err) {
          toast(err.message || "Nu s-a putut elimina prietenul.");
        }
      };

      frSec.appendChild(card);
    }
    box.appendChild(frSec);
  }

  /* =========================================================================
     JAM SESSION POPOVER UI (FAZA 4 — FIREBASE RTDB)
     ========================================================================= */
  function closeJamPopover() {
    if (ui.popoverEl) {
      ui.popoverEl.remove();
      ui.popoverEl = null;
    }
  }

  function renderJamPopover() {
    if (!ui.popoverEl) return;
    const pop = ui.popoverEl;
    const soc = social();
    const s = ui.socialState || (soc ? soc.getState() : null);

    if (!s || !s.signedIn || !s.rtdbReady) {
      const banner = s && s.banner
        ? s.banner
        : {
            kind: "signed_out",
            title: "Firebase Jam Offline",
            message: "Autentifică-te în Cont Cloud și configurează Realtime Database pentru sesiuni Jam live.",
          };
      pop.innerHTML = `
        <div class="ap-head">
          <div class="ap-head-title">
            <span class="sp-jam-dot"></span>
            <h4>Aura Jam — Firebase Cloud</h4>
          </div>
          <button type="button" class="tb-icon-btn" id="jamPopClose">✕</button>
        </div>
        <div class="ap-body">
          ${renderBannerHtml(banner)}
        </div>
      `;
      const msgEl = pop.querySelector(".sp-social-banner-msg");
      if (msgEl) msgEl.textContent = banner.message;
      pop.querySelector("#jamPopClose").onclick = closeJamPopover;
      const cloudBtn = pop.querySelector(".sp-open-cloud-btn");
      if (cloudBtn) {
        cloudBtn.onclick = () => {
          closeJamPopover();
          if (window.AuraCloud && typeof window.AuraCloud.open === "function") window.AuraCloud.open();
        };
      }
      return;
    }

    if (!s.jamRoom) {
      const prevJoinInp = pop.querySelector("#jamJoinCodeInp");
      const savedJoin = prevJoinInp
        ? {
            value: prevJoinInp.value,
            focused: document.activeElement === prevJoinInp,
            selStart: prevJoinInp.selectionStart,
            selEnd: prevJoinInp.selectionEnd,
          }
        : null;
      pop.innerHTML = `
        <div class="ap-head">
          <div class="ap-head-title">
            <span class="sp-jam-dot ${s.connected ? "online" : ""}"></span>
            <h4>Aura Jam — ${s.statusLabel}</h4>
          </div>
          <button type="button" class="tb-icon-btn" id="jamPopClose">✕</button>
        </div>
        <div class="ap-body">
          ${s.banner ? renderBannerHtml(s.banner) : ""}
          <div class="ap-sec">
            <strong style="font-size:12.5px;color:#fff">Creează o sesiune Jam</strong>
            <small style="font-size:11px;color:var(--txt-secondary)">Generează un cod scurt (ex: AURA-4821) și ascultă sincronizat cu prietenii prin Firebase Cloud.</small>
            <button type="button" class="sp-play-all-btn" id="jamBtnCreate" style="justify-content:center;margin-top:4px">▶ Pornește Jam Nou</button>
          </div>
          <div class="ap-sec">
            <strong style="font-size:12.5px;color:#fff">Alătură-te unui Jam</strong>
            <div class="sp-jam-join-row">
              <input type="text" id="jamJoinCodeInp" placeholder="AURA-4821" maxlength="16" spellcheck="false" />
              <button type="button" class="mini-btn emerald-solid" id="jamBtnJoin" style="padding:0 14px">Join</button>
            </div>
          </div>
          <label class="sw-item" style="margin:0;padding:7px 10px">
            <span style="font-size:11.5px"><strong>Sesiune Privată:</strong> ascunde activitatea ta</span>
            <input type="checkbox" id="jamPopPrivateChk" ${s.privateSession ? "checked" : ""} />
            <span class="sw-slider"></span>
          </label>
        </div>
      `;
      if (s.banner && pop.querySelector(".sp-social-banner-msg")) {
        pop.querySelector(".sp-social-banner-msg").textContent = s.banner.message;
      }
      pop.querySelector("#jamPopClose").onclick = closeJamPopover;
      pop.querySelector("#jamPopPrivateChk").onchange = (e) => soc.setPrivateSession(e.target.checked);
      pop.querySelector("#jamBtnCreate").onclick = async () => {
        const btn = pop.querySelector("#jamBtnCreate");
        btn.disabled = true;
        try {
          const snap = getLocalPlaybackSnapshot();
          const res = await soc.createJam(snap);
          toast(`Jam creat: ${res.code}! Trimite codul prietenilor.`);
        } catch (err) {
          toast(err.message || "Nu s-a putut crea camera Jam.");
          btn.disabled = false;
        }
      };
      const doJoin = async () => {
        const inp = pop.querySelector("#jamJoinCodeInp");
        const code = (inp.value || "").trim().toUpperCase();
        if (!code) return;
        try {
          const res = await soc.joinJam(code);
          toast(`Te-ai alăturat sesiunii Jam ${res.code}!`);
        } catch (err) {
          toast(err.message || "Nu s-a putut intra în camera Jam.");
        }
      };
      pop.querySelector("#jamBtnJoin").onclick = doJoin;
      const joinInp = pop.querySelector("#jamJoinCodeInp");
      if (savedJoin && joinInp) {
        joinInp.value = savedJoin.value;
        if (savedJoin.focused) {
          joinInp.focus();
          try {
            if (typeof savedJoin.selStart === "number" && typeof savedJoin.selEnd === "number") {
              joinInp.setSelectionRange(savedJoin.selStart, savedJoin.selEnd);
            }
          } catch (_) {}
        }
      }
      joinInp.onkeydown = (e) => {
        if (e.key === "Enter") doJoin();
      };
      return;
    }

    // Active Jam Room View
    const r = s.jamRoom;
    const isHost = r.hostId === s.uid;
    const canControl = isHost || r.allowGuestControl;
    pop.innerHTML = `
      <div class="ap-head">
        <div class="ap-head-title">
          <span class="sp-jam-dot online"></span>
          <h4>Jam Activ • ${isHost ? "Gazdă" : "Participant"}</h4>
        </div>
        <button type="button" class="tb-icon-btn" id="jamPopClose">✕</button>
      </div>
      <div class="ap-body custom-scroll">
        <div class="sp-jam-code-box">
          <div>
            <div style="font-size:10px;color:var(--accent-2);font-weight:700;text-transform:uppercase;letter-spacing:0.06em">Cod invitație</div>
            <div class="sp-jam-code" id="jamActiveCode"></div>
          </div>
          <button type="button" class="mini-btn emerald-solid" id="jamCopyCode">Copiază</button>
        </div>

        ${
          isHost
            ? `<label class="sw-item" style="margin:0;padding:6px 10px">
                <span style="font-size:11px"><strong>Control invitați:</strong> permite Play/Pause/Seek tuturor</span>
                <input type="checkbox" id="jamGuestCtrlChk" ${r.allowGuestControl ? "checked" : ""} />
                <span class="sw-slider"></span>
              </label>`
            : `<div style="font-size:11px;color:var(--txt-secondary);padding:0 2px">${r.allowGuestControl ? "✓ Invitații pot controla redarea și coada" : "🔒 Doar Gazda controlează redarea"}</div>`
        }

        <div class="ap-sec">
          <div class="ap-row">
            <strong style="font-size:11.5px;color:#e2e8f0">Participanți (${r.members.length})</strong>
            <span style="font-size:10px;color:var(--accent-2)">● Firebase Sync (&gt;1.5s)</span>
          </div>
          <div class="sp-jam-participants" id="jamPartList"></div>
        </div>

        <div class="ap-sec">
          <div class="ap-row">
            <strong style="font-size:11.5px;color:#e2e8f0">Coadă comună (${r.queue.length})</strong>
            <button type="button" class="mini-btn ghost" id="jamAddCurTrack" style="font-size:10.5px;padding:3px 8px">+ Piesa curentă</button>
          </div>
          <div id="jamSharedQueue" style="display:flex;flex-direction:column;gap:4px;max-height:160px;overflow-y:auto"></div>
        </div>

        <div style="display:flex;justify-content:space-between;gap:8px">
          <button type="button" class="obsidian-pill-btn" id="jamSyncNowBtn" style="flex:1;justify-content:center">${canControl ? "↻ Sincronizează acum" : "↻ Re-aliniază"}</button>
          <button type="button" class="obsidian-pill-btn" id="jamLeaveBtn" style="color:#fda4af">Părăsește Jam</button>
        </div>
      </div>
    `;
    pop.querySelector("#jamActiveCode").textContent = r.code;
    pop.querySelector("#jamPopClose").onclick = closeJamPopover;
    pop.querySelector("#jamCopyCode").onclick = () => {
      if (navigator.clipboard) {
        navigator.clipboard.writeText(r.code).then(() => toast(`Cod Jam copiat: ${r.code}`)).catch(() => {});
      }
    };

    const guestChk = pop.querySelector("#jamGuestCtrlChk");
    if (guestChk) {
      guestChk.onchange = (e) => soc.setAllowGuestControl(e.target.checked);
    }

    const pWrap = pop.querySelector("#jamPartList");
    for (const p of r.members) {
      const chip = document.createElement("span");
      chip.className = "sp-jam-member-chip";
      const av = p.avatar ? resolveImg(p.avatar) : "";
      if (av) {
        const avImg = document.createElement("img");
        avImg.src = av;
        avImg.alt = "";
        chip.appendChild(avImg);
      }
      const nmSpan = document.createElement("span");
      nmSpan.className = "pm-nm";
      nmSpan.textContent = p.name;
      chip.appendChild(nmSpan);
      if (p.isHost) {
        const hostTag = document.createElement("span");
        hostTag.className = "sp-jam-host-tag";
        hostTag.textContent = "HOST";
        chip.appendChild(hostTag);
      }
      pWrap.appendChild(chip);
    }

    const qWrap = pop.querySelector("#jamSharedQueue");
    if (!r.queue.length) {
      qWrap.innerHTML = `<div style="font-size:11px;color:var(--txt-muted);padding:6px 2px">Nicio piesă în coada comună încă. Folosește „Adaugă în coadă” pe orice piesă!</div>`;
    } else {
      for (const tr of r.queue) {
        const row = document.createElement("div");
        row.className = "sp-pl-row";
        row.style.padding = "4px 6px";
        row.innerHTML = `
          <div style="min-width:0;flex:1">
            <div class="sp-pl-name" style="font-size:11.5px"></div>
            <div class="sp-pl-sub" style="font-size:10px"></div>
          </div>
          ${canControl ? `<button type="button" class="mini-btn emerald-solid q-play-now" style="font-size:10px;padding:2px 7px" title="Redă acum pentru toată camera">▶</button>` : ""}
          ${isHost || tr.addedByUid === s.uid ? `<button type="button" class="sp-friend-rm-btn q-rm-item" title="Elimină din coadă">✕</button>` : ""}
        `;
        row.querySelector(".sp-pl-name").textContent = tr.title || "Track";
        row.querySelector(".sp-pl-sub").textContent = `${tr.artist || ""} • de ${tr.addedByName || "Prieten"}`;
        const pBtn = row.querySelector(".q-play-now");
        if (pBtn) {
          pBtn.onclick = async () => {
            const br = bridge();
            if (br && tr.uri) br.playTracks([tr.uri], tr);
            await soc.playJamQueueItem(tr);
          };
        }
        const rmBtn = row.querySelector(".q-rm-item");
        if (rmBtn) {
          rmBtn.onclick = () => soc.removeJamQueueItem(tr.key);
        }
        qWrap.appendChild(row);
      }
    }

    pop.querySelector("#jamAddCurTrack").onclick = async () => {
      const snap = getLocalPlaybackSnapshot();
      if (!snap || !snap.track || !snap.track.uri) {
        toast("Pornește mai întâi o piesă pentru a o adăuga în coada Jam.");
        return;
      }
      await soc.addToJamQueue(snap.track);
      toast(`Adăugat în coada Jam: ${snap.track.title}`);
    };
    pop.querySelector("#jamSyncNowBtn").onclick = () => {
      if (canControl) {
        onLocalPlaybackEvent("manual_sync");
        toast("Stare Jam sincronizată pentru toți participanții!");
      } else if (r.state) {
        applyRemoteJamState(r);
        toast("Player re-aliniat cu camera Jam!");
      }
    };
    pop.querySelector("#jamLeaveBtn").onclick = async () => {
      await soc.leaveJam();
      toast("Ai părăsit sesiunea Jam.");
    };
  }

  function toggleJamPopover() {
    if (ui.popoverEl) {
      closeJamPopover();
      return;
    }
    const pop = document.createElement("div");
    pop.className = "sp-jam-popover animate-pop";
    document.body.appendChild(pop);
    ui.popoverEl = pop;
    renderJamPopover();
  }

  function bindFirebaseSocialBridge() {
    const soc = social();
    if (!soc || ui.unsubState) return;
    ui.unsubState = soc.onChange((nextState) => {
      ui.socialState = nextState;
      updateTopBadges(nextState);
      renderFriendsPane();
      renderJamPopover();
    });
    ui.unsubRemote = soc.onRemoteJamState((room) => {
      applyRemoteJamState(room);
    });
  }

  document.addEventListener("mousedown", (e) => {
    if (ui.popoverEl && !ui.popoverEl.contains(e.target) && !e.target.closest("#btnSpJam")) {
      closeJamPopover();
    }
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && ui.popoverEl) closeJamPopover();
  });

  document.addEventListener("DOMContentLoaded", () => {
    syncAutoplayToggles();
    if (el("spQueueAutoplayToggle")) {
      el("spQueueAutoplayToggle").onchange = (e) => setAutoplayEnabled(e.target.checked);
    }
    if (el("setSpAutoplay")) {
      el("setSpAutoplay").onchange = (e) => setAutoplayEnabled(e.target.checked);
    }
    if (el("setPrivateSession")) {
      el("setPrivateSession").onchange = (e) => {
        const soc = social();
        if (soc) {
          soc.setPrivateSession(e.target.checked);
          toast(e.target.checked ? "Sesiune Privată activată." : "Sesiune Privată dezactivată.");
        }
      };
    }

    if (el("btnSpJam")) {
      el("btnSpJam").onclick = (e) => {
        e.stopPropagation();
        toggleJamPopover();
      };
    }

    // Bind immediately if firebase_social_service.js already loaded, or shortly after ES modules hydrate
    bindFirebaseSocialBridge();
    if (!ui.unsubState) {
      setTimeout(bindFirebaseSocialBridge, 120);
      setTimeout(bindFirebaseSocialBridge, 600);
    }

    // Local-only timer (ZERO Firebase writes!): handles Autoplay & Host end-of-track queue advance
    autoplayTimer = setInterval(() => {
      if (document.hidden) return;
      checkAutoplayNearEnd();
      checkJamHostQueueAdvance();
    }, 1500);

    window.addEventListener("beforeunload", () => {
      if (autoplayTimer) {
        clearInterval(autoplayTimer);
        autoplayTimer = null;
      }
      if (typeof ui.unsubState === "function") {
        try { ui.unsubState(); } catch (_) {}
        ui.unsubState = null;
      }
      if (typeof ui.unsubRemote === "function") {
        try { ui.unsubRemote(); } catch (_) {}
        ui.unsubRemote = null;
      }
    });
  });

  window.AuraSpotifyRadio = {
    startTrackRadio,
    startArtistRadio,
    isAutoplayEnabled: () => autoplayEnabled,
    setAutoplayEnabled,
  };

  window.AuraSpotifyJam = {
    togglePopover: toggleJamPopover,
    renderFriendsPane,
    onLocalPlaybackEvent,
    addTrackToJamQueue(tr) {
      const soc = social();
      if (!soc || !soc.isInJam() || !tr || !tr.uri) return false;
      soc.addToJamQueue(tr).then((ok) => {
        if (ok) toast(`Adăugat în coada Jam: ${tr.title}`);
      }).catch(() => {});
      return true;
    },
    isInRoom: () => Boolean(social() && social().isInJam()),
  };
})();
