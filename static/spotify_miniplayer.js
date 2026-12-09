/* ============================================================================
 * AURA MUSIC — MINI-PLAYER (ALWAYS ON TOP / DOCUMENT PiP / FLOATING),
 * GLOBAL KEYBOARD SHORTCUTS & FULL WINDOWS SMTC / MEDIA SESSION (Phase 3)
 * ============================================================================ */
(function () {
  let desktopMiniActive = false;
  let desktopPushTimer = null;
  let pipWindow = null;
  let pipSyncTimer = null;
  let floatOpen = false;
  let floatSyncTimer = null;
  let mediaSessionTimer = null;
  let lastMsKey = "";

  const el = (id) => document.getElementById(id);

  function bridge() {
    return window.AuraSpotifyBridge || null;
  }

  function isSpotifyActive() {
    if (typeof window.isSpotifyLiveActiveOrPlaying === "function" && window.isSpotifyLiveActiveOrPlaying()) {
      const audio = el("audioElement");
      const video = el("mpVideoElement");
      const localPlaying = Boolean((audio && audio.src && !audio.paused) || (video && video.src && !video.paused));
      if (!localPlaying) return true;
    }
    const bar = el("spPlayerBar");
    return Boolean(bar && !bar.hidden);
  }

  function readUnifiedSnapshot() {
    if (isSpotifyActive()) {
      const br = bridge();
      const info = br ? br.getPlaybackInfo() : null;
      const tr = (info && info.track) || null;
      const likeBtn = el("btnSpNowLike");
      return {
        engine: "spotify",
        title: (tr && tr.title) || (el("spNowTitle") ? el("spNowTitle").textContent : "Spotify Live"),
        artist: (tr && tr.artist) || (el("spNowArtist") ? el("spNowArtist").textContent : ""),
        album: (tr && tr.album) || "",
        cover: (tr && tr.cover) || (el("spNowCover") ? el("spNowCover").getAttribute("src") : "") || "",
        playing: Boolean(info && info.isPlaying),
        liked: Boolean(likeBtn && likeBtn.classList.contains("liked")),
        can_like: Boolean(tr && tr.id),
        position_ms: Math.round((info && info.positionMs) || 0),
        duration_ms: Math.round((info && info.durationMs) || 0),
      };
    }

    const audio = el("audioElement");
    const video = el("mpVideoElement");
    const media = (video && video.src && !video.hidden) ? video : audio;
    return {
      engine: "local",
      title: (el("playerTitle") ? el("playerTitle").textContent : "") || "NOXTRIX",
      artist: (el("playerArtist") ? el("playerArtist").textContent : "") || "",
      album: "",
      cover: (el("playerCover") ? el("playerCover").getAttribute("src") : "") || "",
      playing: Boolean(media && !media.paused),
      liked: false,
      can_like: false,
      position_ms: Math.round(((media && media.currentTime) || 0) * 1000),
      duration_ms: Math.round(((media && media.duration) || 0) * 1000),
    };
  }

  function dispatchPlayerAction(action, value = null) {
    const spMode = isSpotifyActive();
    if (action === "toggle") {
      const btn = spMode ? el("btnSpTogglePlay") : el("btnPlayerToggle");
      if (btn) btn.click();
    } else if (action === "play") {
      const snap = readUnifiedSnapshot();
      if (!snap.playing) dispatchPlayerAction("toggle");
    } else if (action === "pause") {
      const snap = readUnifiedSnapshot();
      if (snap.playing) dispatchPlayerAction("toggle");
    } else if (action === "prev") {
      const btn = spMode ? el("btnSpPrev") : el("btnDockPrev");
      if (btn) btn.click();
    } else if (action === "next") {
      const btn = spMode ? el("btnSpNext") : el("btnDockNext");
      if (btn) btn.click();
    } else if (action === "like") {
      if (spMode && el("btnSpNowLike") && !el("btnSpNowLike").hidden) el("btnSpNowLike").click();
    } else if (action === "shuffle") {
      const btn = spMode ? el("btnSpShuffle") : el("btnDockShuffle");
      if (btn) btn.click();
    } else if (action === "repeat") {
      const btn = spMode ? el("btnSpRepeat") : el("btnDockRepeat");
      if (btn) btn.click();
    } else if (action === "seek" && typeof value === "number") {
      if (spMode) {
        const br = bridge();
        if (br) br.seekToMs(value);
      } else {
        const audio = el("audioElement");
        const video = el("mpVideoElement");
        const m = (video && video.src && !video.hidden) ? video : audio;
        if (m && m.duration) m.currentTime = Math.max(0, Math.min(m.duration, value / 1000));
      }
    } else if (action === "seekDelta" && typeof value === "number") {
      const snap = readUnifiedSnapshot();
      if (snap.duration_ms > 0) {
        const target = Math.max(0, Math.min(snap.duration_ms, snap.position_ms + value));
        dispatchPlayerAction("seek", target);
      }
    } else if (action === "volDelta" && typeof value === "number") {
      if (spMode) {
        const vr = el("spVolRange");
        if (vr) {
          const next = Math.max(0, Math.min(1, Number(vr.value || 0) + value));
          vr.value = next;
          vr.dispatchEvent(new Event("input", { bubbles: true }));
        }
      } else {
        const vr = el("playerVolume");
        if (vr) {
          const maxV = Number(vr.max || 2);
          const next = Math.max(0, Math.min(maxV, Number(vr.value || 0) + value));
          vr.value = next;
          vr.dispatchEvent(new Event("input", { bubbles: true }));
        }
      }
    }
  }

  window.handleMiniPlayerCommand = function (action, value = null) {
    dispatchPlayerAction(action, value);
  };

  /* =========================================================================
     MINI-PLAYER: 1) DESKTOP ALWAYS-ON-TOP WINDOW  2) DOCUMENT PiP  3) FLOATING
     ========================================================================= */
  function startDesktopMiniPushLoop() {
    if (desktopPushTimer) clearInterval(desktopPushTimer);
    const pushOnce = async () => {
      try {
        const snap = readUnifiedSnapshot();
        const r = await fetch("/api/spotify/miniplayer/state", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(snap),
        });
        if (r.ok) {
          const d = await r.json();
          if (d && d.window_open === false && desktopMiniActive) {
            // User closed native mini-player window
            stopDesktopMiniPushLoop();
          }
        }
      } catch (_) {}
    };
    pushOnce();
    desktopPushTimer = setInterval(pushOnce, 450);
  }

  function stopDesktopMiniPushLoop() {
    desktopMiniActive = false;
    if (desktopPushTimer) {
      clearInterval(desktopPushTimer);
      desktopPushTimer = null;
    }
    if (el("btnSpMiniPlayer")) el("btnSpMiniPlayer").classList.remove("active");
    if (el("btnDockMiniPlayer")) el("btnDockMiniPlayer").classList.remove("active");
  }

  async function openDocumentPiP() {
    if (!window.documentPictureInPicture || typeof window.documentPictureInPicture.requestWindow !== "function") {
      return false;
    }
    try {
      if (pipWindow && !pipWindow.closed) {
        pipWindow.close();
        pipWindow = null;
        return true;
      }
      const win = await window.documentPictureInPicture.requestWindow({ width: 356, height: 132 });
      pipWindow = win;
      win.document.title = "NOXTRIX Mini-Player";
      const rootCs = getComputedStyle(document.documentElement);
      const liveAccent = (rootCs.getPropertyValue("--accent") || "").trim() || "#10b981";
      const liveRgb = (rootCs.getPropertyValue("--accent-rgb") || "").trim() || "16, 185, 129";
      win.document.head.innerHTML = `<style>
        *{box-sizing:border-box;margin:0;padding:0;user-select:none}
        body{background:#0c0f15;color:#f1f5f9;font-family:Inter,system-ui,sans-serif;padding:10px 12px;height:100vh;display:flex;flex-direction:column;justify-content:space-between;background:linear-gradient(135deg,rgba(${liveRgb},.14),#0c0f15 62%)}
        .top{display:flex;align-items:center;gap:10px;min-width:0}
        img{width:50px;height:50px;border-radius:8px;object-fit:cover;background:#141923;flex-shrink:0}
        .meta{flex:1;min-width:0}.t{font-size:13px;font-weight:700;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.a{font-size:11px;color:#94a3b8;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
        .ctrls{display:flex;align-items:center;justify-content:space-between;margin-top:4px}.g{display:flex;gap:6px;align-items:center}
        button{width:28px;height:28px;border-radius:50%;border:1px solid rgba(255,255,255,.10);background:rgba(255,255,255,.05);color:#f1f5f9;cursor:pointer;display:inline-flex;align-items:center;justify-content:center}
        button.p{width:32px;height:32px;background:${liveAccent};color:#050608;border-color:${liveAccent}}
        button.liked{color:${liveAccent}}
        input[type=range]{width:100%;height:4px;accent-color:${liveAccent};cursor:pointer}
      </style>`;
      const EMPTY_COV = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 1 1'/%3E";
      win.document.body.innerHTML = `
        <div class="top">
          <img id="pCov" src="${EMPTY_COV}" alt=""/>
          <div class="meta"><div id="pTitle" class="t">NOXTRIX</div><div id="pArtist" class="a"></div></div>
          <button id="pBack" title="Revenire">⤢</button>
        </div>
        <div class="ctrls">
          <button id="pLike" title="Apreciază">♡</button>
          <div class="g"><button id="pPrev">⏮</button><button id="pPlay" class="p">▶</button><button id="pNext">⏭</button></div>
          <span style="width:28px"></span>
        </div>
        <input id="pSeek" type="range" min="0" max="100" step="0.2" value="0"/>
      `;
      const q = (id) => win.document.getElementById(id);
      q("pPlay").onclick = () => dispatchPlayerAction("toggle");
      q("pPrev").onclick = () => dispatchPlayerAction("prev");
      q("pNext").onclick = () => dispatchPlayerAction("next");
      q("pLike").onclick = () => dispatchPlayerAction("like");
      q("pBack").onclick = () => { try { window.focus(); win.close(); } catch (_) {} };

      let pipSeeking = false;
      let pipSeekTimer = null;
      let pipLastSeekTs = 0;
      const pSeekEl = q("pSeek");
      const sendPipSeek = () => {
        const snap = readUnifiedSnapshot();
        if (snap.duration_ms > 0) {
          dispatchPlayerAction("seek", Math.round((Number(pSeekEl.value) / 100) * snap.duration_ms));
        }
      };
      pSeekEl.addEventListener("pointerdown", () => { pipSeeking = true; });
      const endPipSeek = () => { pipSeeking = false; };
      win.addEventListener("pointerup", endPipSeek);
      win.addEventListener("pointercancel", endPipSeek);
      pSeekEl.oninput = () => {
        const now = Date.now();
        if (now - pipLastSeekTs >= 120) {
          pipLastSeekTs = now;
          if (pipSeekTimer) { clearTimeout(pipSeekTimer); pipSeekTimer = null; }
          sendPipSeek();
        } else if (!pipSeekTimer) {
          pipSeekTimer = setTimeout(() => {
            pipSeekTimer = null;
            pipLastSeekTs = Date.now();
            sendPipSeek();
          }, Math.max(20, 120 - (now - pipLastSeekTs)));
        }
      };
      pSeekEl.onchange = () => {
        if (pipSeekTimer) { clearTimeout(pipSeekTimer); pipSeekTimer = null; }
        pipLastSeekTs = Date.now();
        sendPipSeek();
      };

      const syncPiP = () => {
        if (!pipWindow || pipWindow.closed) {
          clearInterval(pipSyncTimer);
          pipSyncTimer = null;
          pipWindow = null;
          return;
        }
        const s = readUnifiedSnapshot();
        q("pTitle").textContent = s.title;
        q("pArtist").textContent = s.artist;
        const pImg = q("pCov");
        if (pImg) {
          const covKey = s.cover || "";
          if (covKey !== (pImg.dataset.src || "")) {
            pImg.dataset.src = covKey;
            pImg.src = covKey
              ? (covKey.startsWith("/") || covKey.startsWith("data:") ? covKey : `/api/proxy-image?url=${encodeURIComponent(covKey)}`)
              : EMPTY_COV;
          }
        }
        q("pPlay").textContent = s.playing ? "⏸" : "▶";
        q("pLike").style.visibility = s.can_like ? "visible" : "hidden";
        q("pLike").classList.toggle("liked", s.liked);
        q("pLike").textContent = s.liked ? "♥" : "♡";
        if (!pipSeeking) {
          pSeekEl.value = s.duration_ms > 0 ? ((s.position_ms / s.duration_ms) * 100).toFixed(2) : "0";
        }
      };
      syncPiP();
      pipSyncTimer = setInterval(syncPiP, 450);
      win.addEventListener("pagehide", () => {
        if (pipSeekTimer) { clearTimeout(pipSeekTimer); pipSeekTimer = null; }
        if (pipSyncTimer) { clearInterval(pipSyncTimer); pipSyncTimer = null; }
        pipWindow = null;
      });
      return true;
    } catch (_) {
      return false;
    }
  }

  let floatSeeking = false;
  const EMPTY_FLOAT_COV = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 1 1'/%3E";

  function toggleFloatingMiniOverlay(forceVal = null) {
    let box = el("spFloatingMiniPlayer");
    if (!box) {
      box = document.createElement("div");
      box.id = "spFloatingMiniPlayer";
      box.className = "sp-float-mini animate-pop";
      box.hidden = true;
      box.innerHTML = `
        <div class="sp-fm-drag" id="spFmDragHandle">
          <img id="spFmCov" src="${EMPTY_FLOAT_COV}" alt="" />
          <div class="sp-fm-meta">
            <div class="sp-fm-title" id="spFmTitle">NOXTRIX</div>
            <div class="sp-fm-artist" id="spFmArtist"></div>
          </div>
          <button type="button" class="tb-icon-btn" id="spFmClose" title="Închide Mini-Player">✕</button>
        </div>
        <div class="sp-fm-ctrls">
          <button type="button" class="tb-icon-btn" id="spFmLike" title="Apreciază">♡</button>
          <div style="display:flex;gap:6px;align-items:center">
            <button type="button" class="dp-t-btn" id="spFmPrev">⏮</button>
            <button type="button" class="sp-main-play-btn" id="spFmPlay" style="width:32px;height:32px">▶</button>
            <button type="button" class="dp-t-btn" id="spFmNext">⏭</button>
          </div>
          <span style="width:28px"></span>
        </div>
        <input type="range" class="sp-fm-seek" id="spFmSeek" min="0" max="100" step="0.2" value="0" />
      `;
      document.body.appendChild(box);

      // Drag support
      const handle = box.querySelector("#spFmDragHandle");
      let dragging = false, ox = 0, oy = 0;
      handle.addEventListener("mousedown", (e) => {
        if (e.target.closest("button")) return;
        dragging = true;
        const r = box.getBoundingClientRect();
        ox = e.clientX - r.left;
        oy = e.clientY - r.top;
        box.style.right = "auto";
        box.style.bottom = "auto";
        box.style.left = `${r.left}px`;
        box.style.top = `${r.top}px`;
      });
      window.addEventListener("mousemove", (e) => {
        if (!dragging) return;
        const nx = Math.max(8, Math.min(window.innerWidth - box.offsetWidth - 8, e.clientX - ox));
        const ny = Math.max(46, Math.min(window.innerHeight - box.offsetHeight - 8, e.clientY - oy));
        box.style.left = `${nx}px`;
        box.style.top = `${ny}px`;
      });
      window.addEventListener("mouseup", () => { dragging = false; });

      box.querySelector("#spFmClose").onclick = () => toggleFloatingMiniOverlay(false);
      box.querySelector("#spFmPlay").onclick = () => dispatchPlayerAction("toggle");
      box.querySelector("#spFmPrev").onclick = () => dispatchPlayerAction("prev");
      box.querySelector("#spFmNext").onclick = () => dispatchPlayerAction("next");
      box.querySelector("#spFmLike").onclick = () => dispatchPlayerAction("like");

      const fmSeek = box.querySelector("#spFmSeek");
      let fmSeekTimer = null;
      let fmLastSeekTs = 0;
      const sendFmSeek = () => {
        const s = readUnifiedSnapshot();
        if (s.duration_ms > 0) {
          dispatchPlayerAction("seek", Math.round((Number(fmSeek.value) / 100) * s.duration_ms));
        }
      };
      fmSeek.addEventListener("pointerdown", () => { floatSeeking = true; });
      const endFmSeek = () => { floatSeeking = false; };
      window.addEventListener("pointerup", endFmSeek);
      window.addEventListener("pointercancel", endFmSeek);
      fmSeek.oninput = () => {
        const now = Date.now();
        if (now - fmLastSeekTs >= 120) {
          fmLastSeekTs = now;
          if (fmSeekTimer) { clearTimeout(fmSeekTimer); fmSeekTimer = null; }
          sendFmSeek();
        } else if (!fmSeekTimer) {
          fmSeekTimer = setTimeout(() => {
            fmSeekTimer = null;
            fmLastSeekTs = Date.now();
            sendFmSeek();
          }, Math.max(20, 120 - (now - fmLastSeekTs)));
        }
      };
      fmSeek.onchange = () => {
        if (fmSeekTimer) { clearTimeout(fmSeekTimer); fmSeekTimer = null; }
        fmLastSeekTs = Date.now();
        sendFmSeek();
      };
    }

    floatOpen = forceVal === null ? !floatOpen : Boolean(forceVal);
    box.hidden = !floatOpen;
    if (el("btnSpMiniPlayer")) el("btnSpMiniPlayer").classList.toggle("active", floatOpen);
    if (el("btnDockMiniPlayer")) el("btnDockMiniPlayer").classList.toggle("active", floatOpen);

    if (floatSyncTimer) { clearInterval(floatSyncTimer); floatSyncTimer = null; }
    if (floatOpen) {
      const syncFloat = () => {
        if (!floatOpen) return;
        const s = readUnifiedSnapshot();
        el("spFmTitle").textContent = s.title;
        el("spFmArtist").textContent = s.artist;
        const fmImg = el("spFmCov");
        if (fmImg) {
          const covKey = s.cover || "";
          if (covKey !== (fmImg.dataset.src || "")) {
            fmImg.dataset.src = covKey;
            fmImg.src = covKey
              ? (typeof resolveCoverSrc === "function" ? resolveCoverSrc(covKey) : covKey)
              : EMPTY_FLOAT_COV;
          }
        }
        el("spFmPlay").textContent = s.playing ? "⏸" : "▶";
        el("spFmLike").hidden = !s.can_like;
        el("spFmLike").classList.toggle("liked", s.liked);
        el("spFmLike").textContent = s.liked ? "♥" : "♡";
        if (!floatSeeking) {
          el("spFmSeek").value = s.duration_ms > 0 ? ((s.position_ms / s.duration_ms) * 100).toFixed(2) : "0";
        }
      };
      syncFloat();
      floatSyncTimer = setInterval(syncFloat, 450);
    }
  }

  async function toggleMiniPlayer() {
    // 1. Desktop pywebview native Always-On-Top Mini-Player window
    if (document.body.classList.contains("is-frameless-desktop")) {
      if (desktopMiniActive) {
        await fetch("/api/spotify/miniplayer/close?restore=false", { method: "POST" }).catch(() => {});
        stopDesktopMiniPushLoop();
        return;
      }
      try {
        await fetch("/api/spotify/miniplayer/state", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(readUnifiedSnapshot()),
        });
        const r = await fetch("/api/spotify/miniplayer/open", { method: "POST" });
        const d = await r.json();
        if (r.ok && d && d.ok) {
          desktopMiniActive = true;
          if (el("btnSpMiniPlayer")) el("btnSpMiniPlayer").classList.add("active");
          if (el("btnDockMiniPlayer")) el("btnDockMiniPlayer").classList.add("active");
          startDesktopMiniPushLoop();
          return;
        }
      } catch (_) {}
    }

    // 2. Browser Document Picture-in-Picture API
    if (window.documentPictureInPicture) {
      const ok = await openDocumentPiP();
      if (ok) return;
    }

    // 3. Fallback: Draggable floating Mini-Player overlay
    toggleFloatingMiniOverlay();
  }

  /* =========================================================================
     FULL WINDOWS SMTC / NAVIGATOR.MEDIASESSION INTEGRATION
     ========================================================================= */
  function setupRichMediaSession() {
    if (!("mediaSession" in navigator)) return;
    const ms = navigator.mediaSession;
    const safeHandler = (name, fn) => {
      try { ms.setActionHandler(name, fn); } catch (_) {}
    };

    safeHandler("play", () => dispatchPlayerAction("play"));
    safeHandler("pause", () => dispatchPlayerAction("pause"));
    safeHandler("previoustrack", () => dispatchPlayerAction("prev"));
    safeHandler("nexttrack", () => dispatchPlayerAction("next"));
    safeHandler("seekto", (details) => {
      if (details && typeof details.seekTime === "number") {
        dispatchPlayerAction("seek", Math.round(details.seekTime * 1000));
      }
    });
    safeHandler("seekbackward", (details) => {
      const offset = (details && details.seekOffset) || 10;
      dispatchPlayerAction("seekDelta", -offset * 1000);
    });
    safeHandler("seekforward", (details) => {
      const offset = (details && details.seekOffset) || 10;
      dispatchPlayerAction("seekDelta", offset * 1000);
    });

    if (mediaSessionTimer) clearInterval(mediaSessionTimer);
    mediaSessionTimer = setInterval(() => {
      // Avoid duplicate Windows Quick Settings cards when native WinRT SMTC is active
      if (window.AURA_NATIVE_SMTC_ACTIVE) return;
      const snap = readUnifiedSnapshot();
      try {
        ms.playbackState = snap.playing ? "playing" : "paused";
        const key = `${snap.title}|${snap.artist}|${snap.album}|${snap.cover}`;
        if (snap.title && key !== lastMsKey && typeof MediaMetadata !== "undefined") {
          lastMsKey = key;
          const artSrc = snap.cover && (snap.cover.startsWith("http://") || snap.cover.startsWith("https://"))
            ? snap.cover
            : (snap.cover ? `${location.origin}${snap.cover.startsWith("/") ? "" : "/"}${snap.cover}` : "");
          const artwork = artSrc
            ? [
                { src: artSrc, sizes: "96x96", type: "image/jpeg" },
                { src: artSrc, sizes: "192x192", type: "image/jpeg" },
                { src: artSrc, sizes: "256x256", type: "image/jpeg" },
                { src: artSrc, sizes: "512x512", type: "image/jpeg" },
              ]
            : [];
          ms.metadata = new MediaMetadata({
            title: snap.title,
            artist: snap.artist || "NOXTRIX",
            album: snap.album || "NOXTRIX",
            artwork,
          });
        }
        if (typeof ms.setPositionState === "function" && snap.duration_ms > 1000) {
          const durSec = snap.duration_ms / 1000;
          const posSec = Math.max(0, Math.min(durSec, snap.position_ms / 1000));
          ms.setPositionState({
            duration: durSec,
            playbackRate: 1.0,
            position: posSec,
          });
        }
      } catch (_) {}
    }, 1000);
  }

  /* =========================================================================
     GLOBAL KEYBOARD SHORTCUTS (DISABLED INSIDE INPUT/TEXTAREA/CONTENTEDITABLE)
     ========================================================================= */
  function bindGlobalPlaybackShortcuts() {
    window.addEventListener("keydown", (e) => {
      const active = document.activeElement;
      const tag = ((active && active.tagName) || "").toUpperCase();
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || Boolean(active && active.isContentEditable)) {
        return;
      }
      // Don't hijack when Fullscreen overlay, Wrapped story modal, or any modal/popover handles keys
      const fsOpen = Boolean(window.AuraFullscreenNow && window.AuraFullscreenNow.isOpen());
      const wrappedOpen =
        Boolean(el("wrOverlay") && !el("wrOverlay").hidden) ||
        Boolean(el("spwOverlay") && !el("spwOverlay").hidden) ||
        Boolean(el("spWrappedStoryModal") && !el("spWrappedStoryModal").hidden);
      const modalOpen =
        Boolean(el("quickSearchModal") && !el("quickSearchModal").hidden) ||
        Boolean(el("settingsModal") && !el("settingsModal").hidden) ||
        Boolean(document.querySelector(".sp-modal-backdrop, .sp-jam-popover, .ap-popover"));
      if (wrappedOpen || modalOpen) return;

      const key = e.key;
      const low = key.toLowerCase();

      // Space: Play / Pause (only outside Fullscreen which handles Space itself)
      if (key === " " && !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey && !fsOpen) {
        if (tag === "BUTTON") return; // allow normal button activation when explicitly focused
        e.preventDefault();
        dispatchPlayerAction("toggle");
        return;
      }

      // Ctrl + Left / Right: Previous / Next Track
      if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && (key === "ArrowLeft" || key === "ArrowRight")) {
        e.preventDefault();
        dispatchPlayerAction(key === "ArrowLeft" ? "prev" : "next");
        return;
      }

      // Shift + Left / Right: Seek -5s / +5s
      if (e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey && (key === "ArrowLeft" || key === "ArrowRight")) {
        e.preventDefault();
        dispatchPlayerAction("seekDelta", key === "ArrowLeft" ? -5000 : 5000);
        return;
      }

      // Ctrl + Up / Down: Volume +5% / -5%
      if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && (key === "ArrowUp" || key === "ArrowDown")) {
        e.preventDefault();
        dispatchPlayerAction("volDelta", key === "ArrowUp" ? 0.05 : -0.05);
        return;
      }

      // Single-letter shortcuts (when no modifiers and not in Fullscreen overlay)
      if (!e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey && !fsOpen) {
        if (low === "l") {
          e.preventDefault();
          dispatchPlayerAction("like");
        } else if (low === "r") {
          e.preventDefault();
          dispatchPlayerAction("repeat");
        } else if (low === "s") {
          e.preventDefault();
          dispatchPlayerAction("shuffle");
        }
      }
    });
  }

  document.addEventListener("DOMContentLoaded", () => {
    if (el("btnSpMiniPlayer")) el("btnSpMiniPlayer").onclick = toggleMiniPlayer;
    if (el("btnDockMiniPlayer")) el("btnDockMiniPlayer").onclick = toggleMiniPlayer;
    setupRichMediaSession();
    bindGlobalPlaybackShortcuts();
  });

  window.AuraMiniPlayer = {
    toggle: toggleMiniPlayer,
    dispatchAction: dispatchPlayerAction,
    readSnapshot: readUnifiedSnapshot,
  };
})();
