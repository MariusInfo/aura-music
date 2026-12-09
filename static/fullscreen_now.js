/* ============================================================================
 * AURA MUSIC — FULL-SCREEN CINEMA NOW PLAYING ("FULLSCREEN NOW BAR")
 * Works seamlessly with Spotify Live (Soloist Lossless 24-bit + Web SDK),
 * Local Music Player, Explore & Top, and Aura Live DSP (including 200% Boost).
 * ============================================================================ */
(function () {
  const FX_MODES = ["aurora", "waves", "vinyl", "neon", "minimal"];
  const FX_LABELS = {
    aurora: "Aurora",
    waves: "Waves",
    vinyl: "Vinyl 3D",
    neon: "Neon",
    minimal: "Minimal",
  };

  const fsn = {
    open: false,
    fxMode: FX_MODES.includes(localStorage.getItem("aura_fsn_fx")) ? localStorage.getItem("aura_fsn_fx") : "aurora",
    artShape: localStorage.getItem("aura_fsn_shape") === "round" ? "round" : "square",
    showLyrics: false,
    isOsFullscreen: false,
    enteredOsFsOurselves: false,
    rafId: null,
    syncTimer: null,
    idleTimer: null,
    t: 0,
    beat: 0,
    isSeeking: false,
    isDraggingVol: false,
    lastCoverUrl: "",
    lastTrackKey: "",
    lastLyricsHash: "",
    fetchedLyricsKey: "",
    lastCssColorsKey: "",
    lastCssBeatStr: "",
    freqBuf: null,
    smoothBins: new Float32Array(48),
    ws: null,
    wsReconnectTimer: null,
    wasapiBins: null,
    wasapiLastTs: 0,
    wasapiConnected: false,
    artCx: 0,
    artCy: 0,
    artW: 0,
    artH: 0,
    artTracked: false,

    // Smoothly interpolated 3-color palette extracted from current album art
    curC1: [110, 42, 24],
    curC2: [216, 102, 134],
    curC3: [88, 126, 212],
    tgtC1: [110, 42, 24],
    tgtC2: [216, 102, 134],
    tgtC3: [88, 126, 212],

    motes: [],
    stars: [],
    streaks: [],
  };

  const el = (id) => document.getElementById(id);

  // Works reliably on BOTH HTMLElement and SVGElement (SVGElement.hidden doesn't toggle the HTML attribute!)
  function setSvgVis(node, visible) {
    if (!node) return;
    if (visible) {
      node.removeAttribute("hidden");
      node.style.display = "block";
    } else {
      node.setAttribute("hidden", "");
      node.style.display = "none";
    }
  }

  function proxyImg(url) {
    if (!url) return "";
    if (url.startsWith("/api/") || url.startsWith("data:") || url.startsWith("blob:")) return url;
    return `/api/proxy-image?url=${encodeURIComponent(url)}`;
  }

  function getActiveEngine() {
    const audio = el("audioElement");
    const video = el("mpVideoElement");
    const spBar = el("spPlayerBar");
    const localPlaying = Boolean(
      (audio && audio.src && !audio.paused) ||
      (video && video.src && !video.paused)
    );
    if (localPlaying) return "local";
    if (spBar && !spBar.hidden) return "spotify";
    if (typeof window.isSpotifyLiveActiveOrPlaying === "function" && window.isSpotifyLiveActiveOrPlaying()) {
      return "spotify";
    }
    return "local";
  }

  function readPlaybackSnapshot() {
    const engine = getActiveEngine();
    if (engine === "spotify") {
      const spTrack = typeof window.getActiveSpotifyLiveTrack === "function" ? window.getActiveSpotifyLiveTrack() : null;
      const title = (spTrack && spTrack.title) || (el("spNowTitle") ? el("spNowTitle").textContent : "") || "Spotify Live";
      const artist = (spTrack && spTrack.artist) || (el("spNowArtist") ? el("spNowArtist").textContent : "") || "";
      const cover = (spTrack && spTrack.cover) || (el("spNowCover") ? el("spNowCover").getAttribute("src") : "") || "";
      const devPill = el("spDeviceStatus") ? el("spDeviceStatus").textContent.trim() : "";
      let quality = "Spotify Live";
      if (devPill.toLowerCase().includes("lossless")) quality = "Lossless";
      else if (devPill.toLowerCase().includes("256")) quality = "AAC 256k";
      else if (devPill) quality = devPill.split("•")[0].trim();

      const pauseIcon = el("spIconPause");
      const pauseVisible = Boolean(pauseIcon && !pauseIcon.hasAttribute("hidden") && pauseIcon.style.display !== "none");
      const playing = Boolean(
        (typeof window.isSpotifyLivePlaying === "function" && window.isSpotifyLivePlaying()) ||
        (spTrack && spTrack.isPlaying) ||
        pauseVisible
      );
      const curTime = el("spCurTime") ? el("spCurTime").textContent : "0:00";
      const durTime = el("spDurTime") ? el("spDurTime").textContent : "0:00";
      const seekPct = el("spSeekRange") ? Number(el("spSeekRange").value || 0) : 0;
      const volEl = el("spVolRange");
      const volVal = volEl ? Number(volEl.value || 0) : 0.85;
      const volMax = volEl && volEl.max ? Number(volEl.max) : 1;
      const muted = Boolean(el("btnSpMute") && el("btnSpMute").classList.contains("active")) || volVal <= 0.004;
      const shuffle = Boolean(el("btnSpShuffle") && el("btnSpShuffle").classList.contains("active"));
      const repeatOn = Boolean(el("btnSpRepeat") && el("btnSpRepeat").classList.contains("active"));
      const repeatOne = Boolean(el("spRepOneDot") && !el("spRepOneDot").hidden);
      const likeBtn = el("btnSpNowLike");
      const canLike = Boolean(likeBtn && !likeBtn.hidden && spTrack && spTrack.id);
      const liked = Boolean(likeBtn && likeBtn.classList.contains("liked"));

      return {
        engine: "spotify",
        sourceLabel: quality === "Lossless" ? "SPOTIFY • LOSSLESS 24-BIT" : `SPOTIFY • ${quality.toUpperCase()}`,
        title,
        artist,
        quality,
        cover,
        playing,
        curTime,
        durTime,
        seekPct,
        volVal,
        volMax,
        muted,
        shuffle,
        repeatOn,
        repeatOne,
        canLike,
        liked,
      };
    }

    // Local Player / Explore / Aura Live DSP
    const audio = el("audioElement");
    const video = el("mpVideoElement");
    const playing = Boolean((audio && !audio.paused) || (video && !video.paused));
    const title = (el("playerTitle") ? el("playerTitle").textContent : "") || (el("mpNowTitle") ? el("mpNowTitle").textContent : "") || "NOXTRIX";
    const rawArtist = (el("playerArtist") ? el("playerArtist").textContent : "") || "";
    const artist = rawArtist.replace(/\s*•\s*(Spotify|Preview|Aura DSP).*$/i, "").trim() || rawArtist;
    const cover = (el("playerCover") ? el("playerCover").getAttribute("src") : "") || (el("mpBigCover") ? el("mpBigCover").getAttribute("src") : "") || "";
    const fmtText = el("mpNowFormatText") ? el("mpNowFormatText").textContent.trim() : "Hi-Res DSP";
    const quality = fmtText.includes("•") ? fmtText.split("•")[0].trim() : fmtText || "Hi-Res";
    const curTime = el("playerCurTime") ? el("playerCurTime").textContent : "0:00";
    const durTime = el("playerDurTime") ? el("playerDurTime").textContent : "0:00";
    const seekPct = el("playerSeek") ? Number(el("playerSeek").value || 0) : 0;
    const volEl = el("playerVolume");
    const volVal = volEl ? Number(volEl.value || 0) : 0.8;
    const volMax = volEl && volEl.max ? Number(volEl.max) : 2;
    const muted = Boolean(el("btnDockMute") && el("btnDockMute").classList.contains("active")) || volVal <= 0.004;
    const shuffle = Boolean(el("btnDockShuffle") && el("btnDockShuffle").classList.contains("active"));
    const repeatOn = Boolean(el("btnDockRepeat") && el("btnDockRepeat").classList.contains("active"));
    const repeatOne = Boolean(el("mpRepeatOneBadge") && !el("mpRepeatOneBadge").hidden);

    return {
      engine: "local",
      sourceLabel: `NOXTRIX • ${fmtText.toUpperCase()}`,
      title,
      artist,
      quality,
      cover,
      playing,
      curTime,
      durTime,
      seekPct,
      volVal,
      volMax,
      muted,
      shuffle,
      repeatOn,
      repeatOne,
      canLike: false,
      liked: false,
    };
  }

  /* =========================================================================
     CORS-SAFE 3-COLOR AMBIENT PALETTE EXTRACTOR FROM ALBUM COVER
     ========================================================================= */
  function extractRichPalette(coverSrc) {
    if (!coverSrc) return;
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => {
      try {
        const cv = document.createElement("canvas");
        const ctx = cv.getContext("2d", { willReadFrequently: true });
        cv.width = 48;
        cv.height = 48;
        ctx.drawImage(img, 0, 0, 48, 48);
        const data = ctx.getImageData(0, 0, 48, 48).data;

        let sumR = 0, sumG = 0, sumB = 0, cnt = 0;
        const vibrant = [];

        for (let i = 0; i < data.length; i += 16) {
          const r = data[i], g = data[i + 1], b = data[i + 2], a = data[i + 3];
          if (a < 180) continue;
          sumR += r; sumG += g; sumB += b; cnt++;

          const max = Math.max(r, g, b);
          const min = Math.min(r, g, b);
          const lum = (max + min) / 2;
          const sat = max > 0 ? (max - min) / max : 0;
          if (lum > 34 && lum < 235 && sat > 0.24) {
            // Compute hue bucket (0..11) to pick diverse secondary accent
            let h = 0;
            const d = max - min;
            if (d > 0) {
              if (max === r) h = ((g - b) / d) % 6;
              else if (max === g) h = (b - r) / d + 2;
              else h = (r - g) / d + 4;
              h = Math.round(((h * 60 + 360) % 360) / 30) % 12;
            }
            vibrant.push({ r, g, b, sat, lum, h, score: sat * 1.4 + (1 - Math.abs(lum - 135) / 135) * 0.6 });
          }
        }

        if (cnt > 0) {
          // Deep rich base backdrop color (Spotify cinema warm/deep tone so white text always pops!)
          let br = sumR / cnt, bg = sumG / cnt, bb = sumB / cnt;
          const avgLum = 0.299 * br + 0.587 * bg + 0.114 * bb;
          const scale = avgLum > 118 ? 102 / Math.max(1, avgLum) : (avgLum < 32 ? 1.55 : 0.78);
          br = Math.max(16, Math.min(138, Math.round(br * scale)));
          bg = Math.max(14, Math.min(118, Math.round(bg * scale)));
          bb = Math.max(18, Math.min(142, Math.round(bb * scale)));
          fsn.tgtC1 = [br, bg, bb];
        }

        if (vibrant.length >= 2) {
          vibrant.sort((a, b) => b.score - a.score);
          const p1 = vibrant[0];
          const p2 = vibrant.find((c) => Math.abs(c.h - p1.h) >= 2 && Math.abs(c.h - p1.h) <= 10) || vibrant[Math.min(vibrant.length - 1, Math.floor(vibrant.length * 0.45))];
          fsn.tgtC2 = [p1.r, p1.g, p1.b];
          fsn.tgtC3 = [p2.r, p2.g, p2.b];
        } else {
          fsn.tgtC2 = [Math.min(255, fsn.tgtC1[0] + 68), Math.min(255, fsn.tgtC1[1] + 46), Math.min(255, fsn.tgtC1[2] + 58)];
          fsn.tgtC3 = [Math.min(255, fsn.tgtC1[0] + 35), Math.min(255, fsn.tgtC1[1] + 72), Math.min(255, fsn.tgtC1[2] + 95)];
        }
      } catch (_) {}
    };
    img.src = proxyImg(coverSrc);
  }

  /* =========================================================================
     ON-DEMAND REAL-TIME AUDIO SPECTRUM (WebAudio FFT + Windows WASAPI Loopback)
     Connects /ws/spectrum ONLY while Full-Screen is open (0% CPU when closed).
     ========================================================================= */
  function connectWasapiSpectrum() {
    if (!fsn.open) return;
    if (fsn.ws && (fsn.ws.readyState === WebSocket.OPEN || fsn.ws.readyState === WebSocket.CONNECTING)) {
      return;
    }
    if (fsn.wsReconnectTimer) {
      clearTimeout(fsn.wsReconnectTimer);
      fsn.wsReconnectTimer = null;
    }
    try {
      const proto = location.protocol === "https:" ? "wss:" : "ws:";
      const ws = new WebSocket(`${proto}//${location.host}/ws/spectrum`);
      ws.binaryType = "arraybuffer";
      fsn.ws = ws;

      ws.onopen = () => {
        if (fsn.ws !== ws) return;
        fsn.wasapiConnected = true;
      };
      ws.onmessage = (ev) => {
        if (fsn.ws !== ws) return;
        if (ev.data instanceof ArrayBuffer && ev.data.byteLength >= 32) {
          fsn.wasapiBins = new Uint8Array(ev.data);
          fsn.wasapiLastTs = performance.now();
        }
      };
      ws.onerror = () => {
        try { ws.close(); } catch (_) {}
      };
      ws.onclose = () => {
        if (fsn.ws === ws) {
          fsn.ws = null;
          fsn.wasapiConnected = false;
        }
        if (fsn.open && !fsn.wsReconnectTimer) {
          fsn.wsReconnectTimer = setTimeout(() => {
            fsn.wsReconnectTimer = null;
            connectWasapiSpectrum();
          }, 2500);
        }
      };
    } catch (_) {
      fsn.wasapiConnected = false;
    }
  }

  function disconnectWasapiSpectrum() {
    if (fsn.wsReconnectTimer) {
      clearTimeout(fsn.wsReconnectTimer);
      fsn.wsReconnectTimer = null;
    }
    const ws = fsn.ws;
    fsn.ws = null;
    fsn.wasapiConnected = false;
    fsn.wasapiBins = null;
    fsn.wasapiLastTs = 0;
    if (ws) {
      try {
        ws.onopen = ws.onmessage = ws.onerror = ws.onclose = null;
        ws.close();
      } catch (_) {}
    }
  }

  function sampleAudioEnergy(playing) {
    const sb = fsn.smoothBins;
    const n = sb.length;
    if (!playing) {
      fsn.beat *= 0.85;
      for (let i = 0; i < n; i++) sb[i] *= 0.82;
      return { bass: fsn.beat, bins: sb };
    }

    // Priority 1: Live WebAudio FFT (Local Music Player / Explore / Aura Live DSP)
    const analyser = typeof window.getAuraPlayerAnalyser === "function" ? window.getAuraPlayerAnalyser() : null;
    const audio = el("audioElement");
    if (analyser && audio && !audio.paused) {
      try {
        if (!fsn.freqBuf || fsn.freqBuf.length !== analyser.frequencyBinCount) {
          fsn.freqBuf = new Uint8Array(analyser.frequencyBinCount);
        }
        analyser.getByteFrequencyData(fsn.freqBuf);
        const len = fsn.freqBuf.length;
        const maxBin = Math.max(12, Math.floor(len * 0.64));
        for (let i = 0; i < n; i++) {
          const f = i / (n - 1);
          const idx = Math.min(len - 1, Math.floor(Math.pow(f, 1.32) * maxBin));
          const v = (fsn.freqBuf[idx] || 0) / 255;
          const spd = v > sb[i] ? 0.64 : 0.24;
          sb[i] += (v - sb[i]) * spd;
        }
        let bassSum = 0;
        for (let i = 0; i < 7; i++) bassSum += sb[i];
        fsn.beat = fsn.beat * 0.78 + Math.min(1, (bassSum / 7) * 1.15) * 0.22;
        return { bass: fsn.beat, bins: sb };
      } catch (_) {}
    }

    // Priority 2: Real Windows WASAPI Loopback 48-Band FFT (Spotify Soloist 24-bit Lossless / Web SDK / System Audio!)
    if (fsn.wasapiBins && (performance.now() - fsn.wasapiLastTs) < 1200) {
      const wb = fsn.wasapiBins;
      const wLen = wb.length;
      for (let i = 0; i < n; i++) {
        const v = (wb[Math.min(wLen - 1, i)] || 0) / 255;
        const spd = v > sb[i] ? 0.66 : 0.28;
        sb[i] += (v - sb[i]) * spd;
      }
      let bassSum = 0;
      for (let i = 0; i < 7; i++) bassSum += sb[i];
      fsn.beat = fsn.beat * 0.78 + Math.min(1, (bassSum / 7) * 1.15) * 0.22;
      return { bass: fsn.beat, bins: sb };
    }

    // Priority 3: Offline fallback ONLY when backend /ws/spectrum is unreachable (calm fluid flow, zero fake kicking)
    const nowSec = performance.now() * 0.001;
    for (let i = 0; i < n; i++) {
      const f = i / (n - 1);
      const w1 = 0.5 + 0.5 * Math.sin(nowSec * 2.1 - f * 4.4);
      const w2 = 0.5 + 0.5 * Math.sin(nowSec * 3.4 + f * 7.2 + 1.1);
      const target = (0.14 + (w1 * 0.34 + w2 * 0.22) * (1 - f * 0.45));
      sb[i] += (target - sb[i]) * 0.14;
    }
    fsn.beat = fsn.beat * 0.85 + 0.18 * 0.15;
    return { bass: fsn.beat, bins: sb };
  }

  function initVisualParticles() {
    if (!fsn.motes.length) {
      for (let i = 0; i < 42; i++) {
        fsn.motes.push({
          x: Math.random(),
          y: Math.random(),
          r: 1.6 + Math.random() * 5.2,
          vx: (Math.random() - 0.5) * 0.00045,
          vy: -0.00025 - Math.random() * 0.00075,
          phase: Math.random() * Math.PI * 2,
          ci: i % 3,
        });
      }
    }
    if (!fsn.stars.length) {
      for (let i = 0; i < 80; i++) {
        fsn.stars.push({
          x: Math.random(),
          y: Math.random(),
          z: 0.25 + Math.random() * 0.95,
          r: 1 + Math.random() * 2.5,
          tw: Math.random() * Math.PI * 2,
          ci: i % 3,
        });
      }
    }
  }

  function lerpRgb(cur, tgt, speed = 0.035) {
    cur[0] += (tgt[0] - cur[0]) * speed;
    cur[1] += (tgt[1] - cur[1]) * speed;
    cur[2] += (tgt[2] - cur[2]) * speed;
  }

  function startCanvasLoop() {
    const cv = el("fsnCanvas");
    const ov = el("fsNowOverlay");
    if (!cv || !ov) return;
    initVisualParticles();

    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
      cv.width = Math.max(640, Math.round(window.innerWidth * dpr));
      cv.height = Math.max(360, Math.round(window.innerHeight * dpr));
    };
    resize();
    if (!fsn._resizeBound) {
      fsn._resizeBound = true;
      window.addEventListener("resize", () => { if (fsn.open) resize(); });
    }

    const ctx = cv.getContext("2d");

    const drawFrame = () => {
      if (!fsn.open) {
        fsn.rafId = null;
        return;
      }

      const playing = !ov.classList.contains("is-paused");
      const { bass, bins } = sampleAudioEnergy(playing);
      fsn.t += playing ? 0.014 + bass * 0.010 : 0.004;

      // Track EXACT live DOM center & size of #fsnCoverCard (stays locked cleanly when Lyrics open/close!)
      const w = cv.width;
      const h = cv.height;
      const cvRect = cv.getBoundingClientRect();
      const coverEl = el("fsnCoverCard");
      const cr = coverEl ? coverEl.getBoundingClientRect() : null;
      const scaleX = cvRect.width > 0 ? w / cvRect.width : 1;
      const scaleY = cvRect.height > 0 ? h / cvRect.height : 1;
      if (cr && cr.width > 20) {
        const tgtCx = (cr.left + cr.width * 0.5 - cvRect.left) * scaleX;
        const tgtCy = (cr.top + cr.height * 0.5 - cvRect.top) * scaleY;
        const tgtW = cr.width * scaleX;
        const tgtH = cr.height * scaleY;
        if (!fsn.artTracked) {
          fsn.artCx = tgtCx; fsn.artCy = tgtCy; fsn.artW = tgtW; fsn.artH = tgtH;
          fsn.artTracked = true;
        } else {
          fsn.artCx += (tgtCx - fsn.artCx) * 0.34;
          fsn.artCy += (tgtCy - fsn.artCy) * 0.34;
          fsn.artW += (tgtW - fsn.artW) * 0.34;
          fsn.artH += (tgtH - fsn.artH) * 0.34;
        }
      } else if (!fsn.artTracked) {
        fsn.artCx = w * 0.5;
        fsn.artCy = h * 0.47;
        fsn.artW = Math.min(w, h) * 0.46;
        fsn.artH = fsn.artW;
      }

      lerpRgb(fsn.curC1, fsn.tgtC1, 0.04);
      lerpRgb(fsn.curC2, fsn.tgtC2, 0.04);
      lerpRgb(fsn.curC3, fsn.tgtC3, 0.04);

      const c1 = fsn.curC1.map(Math.round);
      const c2 = fsn.curC2.map(Math.round);
      const c3 = fsn.curC3.map(Math.round);

      const colorsKey = `${c1[0]},${c1[1]},${c1[2]}|${c2[0]},${c2[1]},${c2[2]}|${c3[0]},${c3[1]},${c3[2]}`;
      if (colorsKey !== fsn.lastCssColorsKey) {
        fsn.lastCssColorsKey = colorsKey;
        ov.style.setProperty("--fsn-c1-r", c1[0]);
        ov.style.setProperty("--fsn-c1-g", c1[1]);
        ov.style.setProperty("--fsn-c1-b", c1[2]);
        ov.style.setProperty("--fsn-c2-r", c2[0]);
        ov.style.setProperty("--fsn-c2-g", c2[1]);
        ov.style.setProperty("--fsn-c2-b", c2[2]);
        ov.style.setProperty("--fsn-c3-r", c3[0]);
        ov.style.setProperty("--fsn-c3-g", c3[1]);
        ov.style.setProperty("--fsn-c3-b", c3[2]);
      }
      const beatStr = Math.min(1, bass).toFixed(3);
      if (beatStr !== fsn.lastCssBeatStr) {
        fsn.lastCssBeatStr = beatStr;
        ov.style.setProperty("--fsn-beat", beatStr);
      }

      ctx.clearRect(0, 0, w, h);

      // Base rich ambient gradient matching cover palette
      const bgGrad = ctx.createLinearGradient(0, 0, w, h);
      bgGrad.addColorStop(0, `rgb(${c1[0]}, ${c1[1]}, ${c1[2]})`);
      bgGrad.addColorStop(1, `rgb(${Math.max(8, Math.round(c1[0] * 0.58))}, ${Math.max(8, Math.round(c1[1] * 0.58))}, ${Math.max(12, Math.round(c1[2] * 0.64))})`);
      ctx.fillStyle = bgGrad;
      ctx.fillRect(0, 0, w, h);

      const mode = fsn.fxMode;
      const cols = [c2, c3, [255, 255, 255]];

      // 1. AURORA MESH & WAVES & VINYL: Smooth Orbiting Ambient Orbs
      if (mode === "aurora" || mode === "waves" || mode === "vinyl") {
        const orbDefs = [
          { bx: 0.24, by: 0.28, rx: 0.16, ry: 0.12, sp: 0.55, rad: 0.48, col: c2, alpha: mode === "aurora" ? 0.52 : 0.34 },
          { bx: 0.78, by: 0.68, rx: 0.14, ry: 0.15, sp: 0.42, rad: 0.52, col: c3, alpha: mode === "aurora" ? 0.48 : 0.30 },
          { bx: 0.54, by: 0.20, rx: 0.18, ry: 0.10, sp: 0.68, rad: 0.40, col: c2, alpha: mode === "aurora" ? 0.32 : 0.20 },
          { bx: 0.22, by: 0.80, rx: 0.14, ry: 0.11, sp: 0.49, rad: 0.42, col: c3, alpha: mode === "aurora" ? 0.30 : 0.18 },
        ];
        ctx.globalCompositeOperation = "screen";
        for (let i = 0; i < orbDefs.length; i++) {
          const o = orbDefs[i];
          const ox = (o.bx + Math.sin(fsn.t * o.sp + i * 1.7) * o.rx) * w;
          const oy = (o.by + Math.cos(fsn.t * (o.sp * 0.85) + i * 2.1) * o.ry) * h;
          const rr = Math.max(w, h) * o.rad * (0.96 + bass * 0.10);
          const gr = ctx.createRadialGradient(ox, oy, 0, ox, oy, rr);
          gr.addColorStop(0, `rgba(${o.col[0]}, ${o.col[1]}, ${o.col[2]}, ${(o.alpha + bass * 0.08).toFixed(3)})`);
          gr.addColorStop(0.55, `rgba(${o.col[0]}, ${o.col[1]}, ${o.col[2]}, ${(o.alpha * 0.35).toFixed(3)})`);
          gr.addColorStop(1, "rgba(0,0,0,0)");
          ctx.fillStyle = gr;
          ctx.beginPath();
          ctx.arc(ox, oy, rr, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.globalCompositeOperation = "source-over";
      }

      // 2. AURORA & VINYL: Floating Soft Bokeh Motes
      if (mode === "aurora" || mode === "vinyl") {
        for (const m of fsn.motes) {
          m.x += m.vx;
          m.y += m.vy * (1 + bass * 1.4);
          if (m.y < -0.04) { m.y = 1.04; m.x = Math.random(); }
          if (m.x < -0.04) m.x = 1.04;
          if (m.x > 1.04) m.x = -0.04;
          const col = cols[m.ci];
          const pulse = 0.55 + 0.45 * Math.sin(fsn.t * 1.8 + m.phase);
          const alpha = (0.09 + pulse * 0.18 + bass * 0.12);
          const rad = m.r * (0.9 + bass * 0.5) * (cv.width / 1280);
          const gx = m.x * w, gy = m.y * h;
          const mg = ctx.createRadialGradient(gx, gy, 0, gx, gy, rad * 2.4);
          mg.addColorStop(0, `rgba(${col[0]}, ${col[1]}, ${col[2]}, ${alpha.toFixed(3)})`);
          mg.addColorStop(1, "rgba(255,255,255,0)");
          ctx.fillStyle = mg;
          ctx.beginPath();
          ctx.arc(gx, gy, rad * 2.4, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      // 3. VINYL MODE: Volumetric Stage Spotlight Cones
      if (mode === "vinyl") {
        ctx.save();
        ctx.globalCompositeOperation = "screen";
        for (let i = 0; i < 2; i++) {
          const swing = Math.sin(fsn.t * (0.45 + i * 0.18) + i * 2.4) * 0.24;
          const sx = w * (i === 0 ? 0.22 : 0.78);
          const sy = -h * 0.08;
          const tx = w * (0.5 + swing);
          const ty = h * 1.1;
          const beamGrad = ctx.createLinearGradient(sx, sy, tx, ty);
          const col = i === 0 ? c2 : c3;
          beamGrad.addColorStop(0, `rgba(${col[0]}, ${col[1]}, ${col[2]}, ${(0.22 + bass * 0.14).toFixed(3)})`);
          beamGrad.addColorStop(0.65, `rgba(${col[0]}, ${col[1]}, ${col[2]}, 0.04)`);
          beamGrad.addColorStop(1, "rgba(0,0,0,0)");
          ctx.fillStyle = beamGrad;
          ctx.beginPath();
          ctx.moveTo(sx - w * 0.03, sy);
          ctx.lineTo(sx + w * 0.03, sy);
          ctx.lineTo(tx + w * 0.22, ty);
          ctx.lineTo(tx - w * 0.22, ty);
          ctx.closePath();
          ctx.fill();
        }
        ctx.restore();
      }

      // 4. WAVES MODE: Clean Music-Player Style Horizontal Symmetric Rounded-Pill Equalizer (100% Real Audio FFT!)
      if (mode === "waves") {
        const cx = fsn.artCx;
        const artBottom = fsn.artCy + fsn.artH * 0.5;
        const nBars = fsn.showLyrics ? 36 : 44;
        const eqW = fsn.showLyrics
          ? Math.min(fsn.artW * 1.06, w * 0.42)
          : Math.min(w * 0.62, Math.max(fsn.artW * 1.32, 360 * scaleX));
        const gap = Math.max(3 * scaleX, Math.round(eqW * 0.0088));
        const bw = Math.max(3.5 * scaleX, (eqW - gap * (nBars - 1)) / nBars);
        const actualW = nBars * bw + (nBars - 1) * gap;
        const startX = cx - actualW * 0.5;

        const topGap = Math.min(24 * scaleY, Math.max(10 * scaleY, h * 0.024));
        const desiredMaxH = Math.min(72 * scaleY, Math.max(42 * scaleY, fsn.artH * 0.20));
        const safeBottom = h - 194 * scaleY;
        const maxAllowedBaseY = Math.max(artBottom + 26 * scaleY, Math.min(h - 148 * scaleY, safeBottom));
        const availH = Math.max(18 * scaleY, maxAllowedBaseY - (artBottom + topGap));
        const maxH = Math.min(desiredMaxH, availH);
        const baseY = Math.min(artBottom + topGap + maxH, maxAllowedBaseY);
        const minH = Math.min(maxH * 0.55, Math.max(bw, 5.5 * scaleY));

        // Luminous accent gradient lifted cleanly from the song's artwork (matches Music Player spectrum style!)
        const topR = Math.min(255, Math.round(c2[0] * 1.18 + 34));
        const topG = Math.min(255, Math.round(c2[1] * 1.18 + 34));
        const topB = Math.min(255, Math.round(c2[2] * 1.18 + 34));
        const botR = Math.round(c2[0] * 0.62 + c3[0] * 0.38);
        const botG = Math.round(c2[1] * 0.62 + c3[1] * 0.38);
        const botB = Math.round(c2[2] * 0.62 + c3[2] * 0.38);

        const barGrad = ctx.createLinearGradient(0, baseY - maxH, 0, baseY);
        barGrad.addColorStop(0, `rgb(${topR}, ${topG}, ${topB})`);
        barGrad.addColorStop(0.55, `rgb(${c2[0]}, ${c2[1]}, ${c2[2]})`);
        barGrad.addColorStop(1, `rgba(${botR}, ${botG}, ${botB}, 0.76)`);

        const refGap = 4 * scaleY;
        const refMaxH = maxH * 0.26;
        const refGrad = ctx.createLinearGradient(0, baseY + refGap, 0, baseY + refGap + refMaxH);
        refGrad.addColorStop(0, `rgba(${c2[0]}, ${c2[1]}, ${c2[2]}, 0.20)`);
        refGrad.addColorStop(1, `rgba(${botR}, ${botG}, ${botB}, 0.0)`);

        // Symmetric center-out musical mapping (center = bass/core, wings = vocals/mids/treble)
        const half = (nBars - 1) / 2;
        const barVals = new Float32Array(nBars);
        const bLen = bins ? bins.length : 48;
        for (let i = 0; i < nBars; i++) {
          const dist = Math.abs(i - half) / half;
          const fPos = Math.pow(dist, 0.94) * Math.min(37, bLen - 1);
          const i0 = Math.min(bLen - 1, Math.floor(fPos));
          const i1 = Math.min(bLen - 1, i0 + 1);
          const frac = fPos - i0;
          const raw = bins ? (bins[i0] * (1 - frac) + bins[i1] * frac) : 0;
          const arch = 1 - 0.24 * dist * dist;
          barVals[i] = Math.min(1, Math.pow(raw, 1.06) * arch);
        }

        ctx.save();
        ctx.shadowColor = `rgba(${c2[0]}, ${c2[1]}, ${c2[2]}, 0.42)`;
        ctx.shadowBlur = 12 * scaleY;
        ctx.fillStyle = barGrad;

        const heights = new Float32Array(nBars);
        for (let i = 0; i < nBars; i++) {
          const prev = barVals[Math.max(0, i - 1)];
          const curr = barVals[i];
          const next = barVals[Math.min(nBars - 1, i + 1)];
          const smoothV = prev * 0.2 + curr * 0.6 + next * 0.2;
          const bh = minH + smoothV * (maxH - minH);
          heights[i] = bh;
          const bx = startX + i * (bw + gap);
          ctx.beginPath();
          ctx.roundRect(bx, baseY - bh, bw, bh, 99);
          ctx.fill();
        }

        // Subtle soft glossy reflection below the clean horizontal baseline
        ctx.shadowBlur = 0;
        ctx.fillStyle = refGrad;
        for (let i = 0; i < nBars; i++) {
          const rh = Math.max(minH * 0.5, heights[i] * 0.26);
          const bx = startX + i * (bw + gap);
          ctx.beginPath();
          ctx.roundRect(bx, baseY + refGap, bw, rh, 99);
          ctx.fill();
        }
        ctx.restore();
      }

      // 5. NEON MODE: Cosmic Starfield + Shooting Streaks + Luminous Core (Now Pixel-Aligned to Cover!)
      if (mode === "neon") {
        // Darken backdrop slightly for neon contrast
        ctx.fillStyle = "rgba(4, 6, 14, 0.46)";
        ctx.fillRect(0, 0, w, h);

        // Pulsing neon core behind artwork
        const cx = fsn.artCx;
        const cy = fsn.artCy;
        const coreR = Math.min(w, h) * (0.48 + bass * 0.16);
        const cg = ctx.createRadialGradient(cx, cy, 0, cx, cy, coreR);
        cg.addColorStop(0, `rgba(${c2[0]}, ${c2[1]}, ${c2[2]}, ${(0.42 + bass * 0.25).toFixed(3)})`);
        cg.addColorStop(0.55, `rgba(${c3[0]}, ${c3[1]}, ${c3[2]}, 0.14)`);
        cg.addColorStop(1, "rgba(0,0,0,0)");
        ctx.fillStyle = cg;
        ctx.fillRect(0, 0, w, h);

        for (const s of fsn.stars) {
          s.y -= (0.00025 + s.z * 0.00055) * (playing ? 1 + bass * 1.8 : 0.25);
          if (s.y < -0.02) { s.y = 1.02; s.x = Math.random(); }
          const tw = 0.45 + 0.55 * Math.sin(fsn.t * (1.8 + s.z * 2.2) + s.tw);
          const col = cols[s.ci];
          const sx = s.x * w, sy = s.y * h;
          const sr = s.r * s.z * (0.9 + bass * 0.45) * (w / 1280);
          ctx.fillStyle = `rgba(${col[0]}, ${col[1]}, ${col[2]}, ${(0.28 + tw * 0.65).toFixed(3)})`;
          ctx.beginPath();
          ctx.arc(sx, sy, sr, 0, Math.PI * 2);
          ctx.fill();
        }

        // Occasional glowing diagonal neon streaks
        if (playing && Math.random() < 0.032 + bass * 0.04 && fsn.streaks.length < 7) {
          fsn.streaks.push({
            x: Math.random() * w * 1.1,
            y: -20,
            vx: -(4 + Math.random() * 6),
            vy: 4 + Math.random() * 6,
            len: 50 + Math.random() * 90,
            life: 1,
            col: Math.random() > 0.5 ? c2 : c3,
          });
        }
        for (let i = fsn.streaks.length - 1; i >= 0; i--) {
          const st = fsn.streaks[i];
          st.x += st.vx;
          st.y += st.vy;
          st.life -= 0.022;
          if (st.life <= 0 || st.y > h + 80) { fsn.streaks.splice(i, 1); continue; }
          const lg = ctx.createLinearGradient(st.x, st.y, st.x - st.vx * 10, st.y - st.vy * 10);
          lg.addColorStop(0, `rgba(255,255,255,${(st.life * 0.85).toFixed(3)})`);
          lg.addColorStop(0.4, `rgba(${st.col[0]},${st.col[1]},${st.col[2]},${(st.life * 0.55).toFixed(3)})`);
          lg.addColorStop(1, "rgba(0,0,0,0)");
          ctx.strokeStyle = lg;
          ctx.lineWidth = 2.2;
          ctx.beginPath();
          ctx.moveTo(st.x, st.y);
          ctx.lineTo(st.x - st.vx * 10, st.y - st.vy * 10);
          ctx.stroke();
        }
      }

      // 6. MINIMAL MODE: Clean Subtle Breathing Ambient Glow (Matches Reference Screenshot!)
      if (mode === "minimal") {
        const cx = w * 0.5, cy = h * 0.47;
        const rr = Math.max(w, h) * 0.52 * (0.96 + bass * 0.06);
        const mg = ctx.createRadialGradient(cx, cy, 0, cx, cy, rr);
        mg.addColorStop(0, `rgba(${c2[0]}, ${c2[1]}, ${c2[2]}, ${(0.18 + bass * 0.08).toFixed(3)})`);
        mg.addColorStop(1, "rgba(0,0,0,0)");
        ctx.fillStyle = mg;
        ctx.fillRect(0, 0, w, h);
      }

      fsn.rafId = requestAnimationFrame(drawFrame);
    };

    if (fsn.rafId) cancelAnimationFrame(fsn.rafId);
    fsn.rafId = requestAnimationFrame(drawFrame);
  }

  /* =========================================================================
     LIVE SYNCED LYRICS MIRRORING + AUTO-FETCH FALLBACK
     ========================================================================= */
  async function syncLyricsPanel(snap) {
    const panel = el("fsnLyricsPanel");
    if (!panel || !fsn.showLyrics) return;

    const srcContainer = snap.engine === "spotify" ? el("spLyricsContainer") : el("mpKaraokeContainer");
    const srcLines = srcContainer ? Array.from(srcContainer.querySelectorAll(".k-line")) : [];

    if (srcLines.length > 0) {
      const activeIdx = srcLines.findIndex((n) => n.classList.contains("active"));
      const hash = `${snap.engine}|${srcLines.length}|${srcLines[0].textContent}|${activeIdx}`;
      if (hash === fsn.lastLyricsHash) return;
      fsn.lastLyricsHash = hash;

      if (panel.dataset.renderedTrack !== `${snap.engine}|${snap.title}|${srcLines.length}`) {
        panel.dataset.renderedTrack = `${snap.engine}|${snap.title}|${srcLines.length}`;
        panel.innerHTML = "";
        srcLines.forEach((origLine, idx) => {
          const div = document.createElement("div");
          div.className = "fsn-lyric-line" + (idx === activeIdx ? " active" : "");
          div.textContent = origLine.textContent;
          div.onclick = () => {
            try { origLine.click(); } catch (_) {}
          };
          panel.appendChild(div);
        });
      } else {
        const nodes = panel.querySelectorAll(".fsn-lyric-line");
        nodes.forEach((n, idx) => {
          const isAct = idx === activeIdx;
          if (isAct && !n.classList.contains("active")) {
            n.classList.add("active");
            n.scrollIntoView({ behavior: "smooth", block: "center" });
          } else if (!isAct) {
            n.classList.remove("active");
          }
        });
      }
      return;
    }

    // Fallback: if lyrics container wasn't populated yet (e.g. Spotify drawer not opened), trigger LRCLIB engine first!
    if (snap.engine === "spotify" && window.AuraSpLyrics && window.AuraSpotifyBridge) {
      const spInfo = window.AuraSpotifyBridge.getPlaybackInfo();
      if (spInfo && spInfo.track && spInfo.track.title) {
        const spKey = `sp_lrc|${spInfo.track.id || spInfo.track.title}`;
        if (fsn.fetchedLyricsKey !== spKey) {
          fsn.fetchedLyricsKey = spKey;
          window.AuraSpLyrics.ensureLyricsForTrack(spInfo.track, false);
          return;
        }
      }
    }
    const trackKey = `${snap.artist}|${snap.title}`;
    if (trackKey === fsn.fetchedLyricsKey) return;
    if (!snap.title || snap.title === "Spotify" || snap.title === "Spotify Live" || snap.title === "NOXTRIX" || snap.title === "Aura Music") {
      panel.innerHTML = `<div class="fsn-lyric-empty">Pornește o melodie pentru versuri live sincronizate.</div>`;
      return;
    }

    fsn.fetchedLyricsKey = trackKey;
    panel.innerHTML = "";
    const loadingDiv = document.createElement("div");
    loadingDiv.className = "fsn-lyric-empty";
    loadingDiv.textContent = `Se caută versurile pentru „${snap.title}”...`;
    panel.appendChild(loadingDiv);
    try {
      const qs = new URLSearchParams({ artist: snap.artist || "", title: snap.title || "" });
      const r = await fetch(`/api/spotify/lyrics?${qs.toString()}`);
      if (!r.ok) throw new Error("no lyrics");
      const d = await r.json();
      if (fsn.fetchedLyricsKey !== trackKey) return;
      const raw = d.synced || d.plain || "";
      if (!raw.trim()) {
        panel.innerHTML = `<div class="fsn-lyric-empty">Versurile nu sunt disponibile pentru această piesă.</div>`;
        return;
      }
      const lines = raw
        .split(/\r?\n/)
        .map((ln) => ln.replace(/^\[\d+:\d+(?:\.\d+)?\]\s*/, "").trim())
        .filter(Boolean);
      panel.innerHTML = "";
      lines.forEach((txt, i) => {
        const div = document.createElement("div");
        div.className = "fsn-lyric-line" + (i === 0 ? " active" : "");
        div.textContent = txt;
        panel.appendChild(div);
      });
    } catch (_) {
      if (fsn.fetchedLyricsKey === trackKey) {
        panel.innerHTML = `<div class="fsn-lyric-empty">Nu s-au găsit versuri pentru această piesă.</div>`;
      }
    }
  }

  /* =========================================================================
     SYNC UI SNAPSHOT (10x/sec while open)
     ========================================================================= */
  function syncFullscreenUI() {
    if (!fsn.open) return;
    const ov = el("fsNowOverlay");
    if (!ov) return;

    const snap = readPlaybackSnapshot();
    ov.classList.toggle("is-paused", !snap.playing);

    if (el("fsnSourceLabel")) el("fsnSourceLabel").textContent = snap.sourceLabel;
    if (el("fsnTitle")) el("fsnTitle").textContent = snap.title;
    if (el("fsnArtist")) el("fsnArtist").textContent = snap.artist || "NOXTRIX";
    if (el("fsnQualityTag")) {
      el("fsnQualityTag").textContent = snap.quality ? `• ${snap.quality}` : "";
      el("fsnQualityTag").hidden = !snap.quality;
    }

    const trackKey = `${snap.engine}|${snap.title}|${snap.artist}`;
    const coverCard = el("fsnCoverCard");
    if (snap.cover && snap.cover !== fsn.lastCoverUrl) {
      fsn.lastCoverUrl = snap.cover;
      if (coverCard && fsn.lastTrackKey && fsn.lastTrackKey !== trackKey) {
        coverCard.classList.add("is-switching");
        setTimeout(() => coverCard.classList.remove("is-switching"), 280);
      }
      const resolved = proxyImg(snap.cover);
      if (el("fsnCoverImg")) el("fsnCoverImg").src = resolved;
      if (el("fsnVinylCoverImg")) el("fsnVinylCoverImg").src = resolved;
      if (el("fsnBackdropImg")) el("fsnBackdropImg").src = resolved;
      extractRichPalette(snap.cover);
    }
    if (fsn.lastTrackKey !== trackKey) {
      fsn.lastTrackKey = trackKey;
      fsn.lastLyricsHash = "";
      fsn.fetchedLyricsKey = "";
    }

    // Play / Pause SVG icons (uses setSvgVis because SVGElement.hidden does not toggle the HTML attribute!)
    setSvgVis(el("fsnIconPlay"), !snap.playing);
    setSvgVis(el("fsnIconPause"), snap.playing);

    // Like / Shuffle / Repeat state
    const likeBtn = el("fsnLikeBtn");
    if (likeBtn) {
      likeBtn.hidden = !snap.canLike;
      likeBtn.classList.toggle("liked", snap.liked);
      const svgPath = likeBtn.querySelector("path");
      if (svgPath) svgPath.setAttribute("fill", snap.liked ? "currentColor" : "none");
    }
    if (el("fsnShuffleBtn")) el("fsnShuffleBtn").classList.toggle("active", snap.shuffle);
    if (el("fsnRepeatBtn")) el("fsnRepeatBtn").classList.toggle("active", snap.repeatOn);
    if (el("fsnRepOneDot")) el("fsnRepOneDot").hidden = !snap.repeatOne;

    // Seek bar
    if (el("fsnCurTime")) el("fsnCurTime").textContent = snap.curTime;
    if (el("fsnDurTime")) el("fsnDurTime").textContent = snap.durTime;
    const seekEl = el("fsnSeekRange");
    if (seekEl && !fsn.isSeeking) {
      seekEl.value = snap.seekPct;
      if (typeof window.syncRangeFill === "function") window.syncRangeFill(seekEl);
    }

    // Volume bar (synced 1:1 with active player, including 200% Boost on local/DSP!)
    const volRange = el("fsnVolRange");
    const volPill = el("fsnVolPill");
    const volPct = el("fsnVolPct");
    if (volRange && !fsn.isDraggingVol) {
      if (Number(volRange.max) !== snap.volMax) volRange.max = String(snap.volMax);
      const displayV = snap.muted ? 0 : snap.volVal;
      volRange.value = displayV;
      if (typeof window.syncRangeFill === "function") window.syncRangeFill(volRange);
    }
    if (volPct) {
      const pct = snap.muted ? 0 : Math.round(snap.volVal * 100);
      volPct.textContent = `${pct}%`;
    }
    if (volPill) {
      volPill.classList.toggle("is-boost", !snap.muted && snap.volVal > 1.004);
    }
    if (el("fsnMuteBtn")) {
      el("fsnMuteBtn").classList.toggle("active", snap.muted);
    }

    if (fsn.showLyrics) {
      syncLyricsPanel(snap);
    }
  }

  /* =========================================================================
     AUTO-HIDE IDLE CINEMA MODE & FX MODE SWITCHING
     ========================================================================= */
  function bumpIdleTimer() {
    const ov = el("fsNowOverlay");
    if (!ov || !fsn.open) return;
    ov.classList.remove("is-idle");
    if (fsn.idleTimer) clearTimeout(fsn.idleTimer);
    fsn.idleTimer = setTimeout(() => {
      if (!fsn.open || fsn.isSeeking || fsn.isDraggingVol) return;
      const hoveringCtrl = Boolean(ov.querySelector(".fsn-topbar:hover, .fsn-controls-deck:hover"));
      if (!hoveringCtrl) {
        ov.classList.add("is-idle");
      }
    }, 3400);
  }

  function setArtShape(shape) {
    const next = shape === "round" ? "round" : "square";
    fsn.artShape = next;
    try { localStorage.setItem("aura_fsn_shape", next); } catch (_) {}
    const ov = el("fsNowOverlay");
    if (ov) ov.setAttribute("data-shape", next);
    const btn = el("fsnShapeBtn");
    if (btn) btn.classList.toggle("active", next === "round");
    // Show the icon/label of the target shape you'll switch to (or active mode clearly)
    setSvgVis(el("fsnShapeIconRound"), next !== "round");
    setSvgVis(el("fsnShapeIconSquare"), next === "round");
    if (el("fsnShapeLabel")) el("fsnShapeLabel").textContent = next === "round" ? "Pătrat" : "Rotund";
    bumpIdleTimer();
  }

  function toggleArtShape() {
    setArtShape(fsn.artShape === "round" ? "square" : "round");
  }

  function setFxMode(mode) {
    if (!FX_MODES.includes(mode)) return;
    fsn.fxMode = mode;
    try { localStorage.setItem("aura_fsn_fx", mode); } catch (_) {}
    const ov = el("fsNowOverlay");
    if (ov) ov.setAttribute("data-fx", mode);
    document.querySelectorAll(".fsn-fx-chip").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.fsnFx === mode);
    });
    bumpIdleTimer();
  }

  function toggleLyricsView(forceVal = null) {
    fsn.showLyrics = forceVal === null ? !fsn.showLyrics : Boolean(forceVal);
    const ov = el("fsNowOverlay");
    if (ov) ov.classList.toggle("show-lyrics", fsn.showLyrics);
    if (el("fsnLyricsPanel")) el("fsnLyricsPanel").hidden = !fsn.showLyrics;
    if (el("fsnLyricsToggleBtn")) el("fsnLyricsToggleBtn").classList.toggle("active", fsn.showLyrics);
    if (fsn.showLyrics) {
      fsn.lastLyricsHash = "";
      syncFullscreenUI();
    }
    bumpIdleTimer();
  }

  function toggleOsFullscreen() {
    // Prefer native Aura desktop window fullscreen if available, else browser Fullscreen API
    if (document.body.classList.contains("is-frameless-desktop")) {
      fetch("/api/window/control", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "fullscreen" }),
      })
        .then((r) => r.json())
        .then((d) => {
          fsn.isOsFullscreen = Boolean(d && d.fullscreen);
          if (fsn.isOsFullscreen) fsn.enteredOsFsOurselves = true;
          if (el("fsnOsFsBtn")) el("fsnOsFsBtn").classList.toggle("active", fsn.isOsFullscreen);
        })
        .catch(() => {});
      return;
    }
    if (!document.fullscreenElement) {
      document.documentElement.requestFullscreen?.().then(() => {
        fsn.isOsFullscreen = true;
        fsn.enteredOsFsOurselves = true;
        if (el("fsnOsFsBtn")) el("fsnOsFsBtn").classList.toggle("active", true);
      }).catch(() => {});
    } else {
      document.exitFullscreen?.().then(() => {
        fsn.isOsFullscreen = false;
        fsn.enteredOsFsOurselves = false;
        if (el("fsnOsFsBtn")) el("fsnOsFsBtn").classList.toggle("active", false);
      }).catch(() => {});
    }
  }

  function openFullscreenNow() {
    const ov = el("fsNowOverlay");
    if (!ov) return;
    if (fsn.open) {
      closeFullscreenNow();
      return;
    }

    fsn.open = true;
    fsn.artTracked = false;
    fsn.lastCoverUrl = "";
    fsn.lastTrackKey = "";
    fsn.lastCssColorsKey = "";
    fsn.lastCssBeatStr = "";
    ov.hidden = false;
    ov.setAttribute("data-fx", fsn.fxMode);
    setArtShape(fsn.artShape);
    ov.classList.toggle("show-lyrics", fsn.showLyrics);
    if (el("fsnLyricsPanel")) el("fsnLyricsPanel").hidden = !fsn.showLyrics;
    if (el("fsnLyricsToggleBtn")) el("fsnLyricsToggleBtn").classList.toggle("active", fsn.showLyrics);
    document.querySelectorAll(".fsn-fx-chip").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.fsnFx === fsn.fxMode);
    });

    syncFullscreenUI();
    requestAnimationFrame(() => ov.classList.add("is-open"));
    connectWasapiSpectrum();
    startCanvasLoop();
    bumpIdleTimer();

    if (fsn.syncTimer) clearInterval(fsn.syncTimer);
    fsn.syncTimer = setInterval(syncFullscreenUI, 160);
  }

  function closeFullscreenNow() {
    const ov = el("fsNowOverlay");
    if (!ov || !fsn.open) return;
    fsn.open = false;
    ov.classList.remove("is-open", "is-idle");
    disconnectWasapiSpectrum();
    if (fsn.rafId) { cancelAnimationFrame(fsn.rafId); fsn.rafId = null; }
    if (fsn.syncTimer) { clearInterval(fsn.syncTimer); fsn.syncTimer = null; }
    if (fsn.idleTimer) { clearTimeout(fsn.idleTimer); fsn.idleTimer = null; }

    // Exit OS fullscreen cleanly if we toggled it from here
    if (fsn.enteredOsFsOurselves && fsn.isOsFullscreen) {
      fsn.enteredOsFsOurselves = false;
      toggleOsFullscreen();
    }

    setTimeout(() => {
      if (!fsn.open && ov) ov.hidden = true;
    }, 340);
  }

  window.AuraFullscreenNow = {
    open: openFullscreenNow,
    close: closeFullscreenNow,
    toggle: () => (fsn.open ? closeFullscreenNow() : openFullscreenNow()),
    setFxMode,
    toggleLyrics: toggleLyricsView,
    isOpen: () => fsn.open,
  };

  /* =========================================================================
     WIRE CONTROLS, 3D COVER TILT & SHORTCUTS ON DOM READY
     ========================================================================= */
  document.addEventListener("DOMContentLoaded", () => {
    const ov = el("fsNowOverlay");
    if (!ov) return;

    // 1. Entry Buttons across all 3 player surfaces + clicking Spotify cover art
    const bindOpen = (btnId) => {
      const b = el(btnId);
      if (b) {
        b.addEventListener("click", (e) => {
          e.stopPropagation();
          if (window.AuraFX) window.AuraFX.magic(b, "#38bdf8");
          openFullscreenNow();
        });
      }
    };
    bindOpen("btnSpFullscreenNow");
    bindOpen("btnDockFullscreenNow");
    bindOpen("btnMpFullscreenNow");

    if (el("spNowCover")) {
      el("spNowCover").style.cursor = "pointer";
      el("spNowCover").title = "Click pentru Full-Screen Now Playing";
      el("spNowCover").addEventListener("click", (e) => {
        e.stopPropagation();
        openFullscreenNow();
      });
    }

    // 2. Top Bar Controls
    if (el("fsnCloseBtn")) el("fsnCloseBtn").onclick = () => closeFullscreenNow();
    if (el("fsnOsFsBtn")) el("fsnOsFsBtn").onclick = () => toggleOsFullscreen();
    document.addEventListener("fullscreenchange", () => {
      if (document.body.classList.contains("is-frameless-desktop")) return;
      const active = Boolean(document.fullscreenElement);
      fsn.isOsFullscreen = active;
      if (!active) fsn.enteredOsFsOurselves = false;
      if (el("fsnOsFsBtn")) el("fsnOsFsBtn").classList.toggle("active", active);
    });
    if (el("fsnShapeBtn")) {
      el("fsnShapeBtn").onclick = () => {
        toggleArtShape();
        if (window.AuraFX) window.AuraFX.magic(el("fsnShapeBtn"), "#38bdf8");
      };
    }
    if (el("fsnLyricsToggleBtn")) el("fsnLyricsToggleBtn").onclick = () => toggleLyricsView();

    document.querySelectorAll(".fsn-fx-chip").forEach((btn) => {
      btn.onclick = () => {
        setFxMode(btn.dataset.fsnFx);
        if (window.AuraFX) window.AuraFX.magic(btn, "#e879f9");
      };
    });

    // 3. Auto-Hide Wake on Mouse Move / Click
    ov.addEventListener("mousemove", bumpIdleTimer);
    ov.addEventListener("mousedown", bumpIdleTimer);

    // Subtle 3D tilt on the centered album artwork
    const coverCard = el("fsnCoverCard");
    if (coverCard) {
      coverCard.addEventListener("mousemove", (e) => {
        const r = coverCard.getBoundingClientRect();
        const px = (e.clientX - r.left) / r.width - 0.5;
        const py = (e.clientY - r.top) / r.height - 0.5;
        coverCard.style.setProperty("--fsn-tilt-x", `${(-py * 10).toFixed(2)}deg`);
        coverCard.style.setProperty("--fsn-tilt-y", `${(px * 10).toFixed(2)}deg`);
      });
      coverCard.addEventListener("mouseleave", () => {
        coverCard.style.setProperty("--fsn-tilt-x", "0deg");
        coverCard.style.setProperty("--fsn-tilt-y", "0deg");
      });
      // Double-click artwork toggles Play/Pause!
      coverCard.addEventListener("dblclick", () => {
        if (el("fsnPlayBtn")) el("fsnPlayBtn").click();
      });
    }

    // 4. Transport Controls delegated cleanly to active player engine
    if (el("fsnPlayBtn")) {
      el("fsnPlayBtn").onclick = () => {
        const eng = getActiveEngine();
        const target = eng === "spotify" ? el("btnSpTogglePlay") : el("btnPlayerToggle");
        if (target) target.click();
        if (window.AuraFX) window.AuraFX.play(el("fsnPlayBtn"), ov.classList.contains("is-paused"));
        setTimeout(syncFullscreenUI, 80);
      };
    }
    if (el("fsnPrevBtn")) {
      el("fsnPrevBtn").onclick = () => {
        const target = getActiveEngine() === "spotify" ? el("btnSpPrev") : el("btnDockPrev");
        if (target) target.click();
        if (window.AuraFX) window.AuraFX.skip(el("fsnPrevBtn"), -1);
      };
    }
    if (el("fsnNextBtn")) {
      el("fsnNextBtn").onclick = () => {
        const target = getActiveEngine() === "spotify" ? el("btnSpNext") : el("btnDockNext");
        if (target) target.click();
        if (window.AuraFX) window.AuraFX.skip(el("fsnNextBtn"), 1);
      };
    }
    if (el("fsnShuffleBtn")) {
      el("fsnShuffleBtn").onclick = () => {
        const target = getActiveEngine() === "spotify" ? el("btnSpShuffle") : el("btnDockShuffle");
        if (target) target.click();
        if (window.AuraFX) window.AuraFX.shuffle(el("fsnShuffleBtn"), !el("fsnShuffleBtn").classList.contains("active"));
        setTimeout(syncFullscreenUI, 120);
      };
    }
    if (el("fsnRepeatBtn")) {
      el("fsnRepeatBtn").onclick = () => {
        const target = getActiveEngine() === "spotify" ? el("btnSpRepeat") : el("btnDockRepeat");
        if (target) target.click();
        if (window.AuraFX) window.AuraFX.repeat(el("fsnRepeatBtn"), "all");
        setTimeout(syncFullscreenUI, 120);
      };
    }
    if (el("fsnLikeBtn")) {
      el("fsnLikeBtn").onclick = () => {
        const target = el("btnSpNowLike");
        const nextLike = !el("fsnLikeBtn").classList.contains("liked");
        if (window.AuraFX) window.AuraFX.like(el("fsnLikeBtn"), nextLike);
        if (target) target.click();
        setTimeout(syncFullscreenUI, 180);
      };
    }
    if (el("fsnMuteBtn")) {
      el("fsnMuteBtn").onclick = () => {
        const target = getActiveEngine() === "spotify" ? el("btnSpMute") : el("btnDockMute");
        if (target) target.click();
        setTimeout(syncFullscreenUI, 60);
      };
    }

    // 5. Seek Bar & Volume Bar Live Binding
    const seekEl = el("fsnSeekRange");
    if (seekEl) {
      seekEl.addEventListener("pointerdown", () => { fsn.isSeeking = true; });
      const endSeek = () => { fsn.isSeeking = false; };
      seekEl.addEventListener("pointerup", endSeek);
      seekEl.addEventListener("pointercancel", endSeek);
      seekEl.oninput = () => {
        const target = getActiveEngine() === "spotify" ? el("spSeekRange") : el("playerSeek");
        if (target) {
          target.value = seekEl.value;
          target.dispatchEvent(new Event("input", { bubbles: true }));
        }
      };
    }

    const volEl = el("fsnVolRange");
    if (volEl) {
      volEl.addEventListener("pointerdown", () => { fsn.isDraggingVol = true; });
      const endVol = () => { fsn.isDraggingVol = false; };
      volEl.addEventListener("pointerup", endVol);
      volEl.addEventListener("pointercancel", endVol);
      volEl.oninput = () => {
        const target = getActiveEngine() === "spotify" ? el("spVolRange") : el("playerVolume");
        if (target) {
          target.value = volEl.value;
          target.dispatchEvent(new Event("input", { bubbles: true }));
        }
        syncFullscreenUI();
      };
      // Mouse wheel over fullscreen volume pill adjusts smoothly too!
      const volPill = el("fsnVolPill");
      if (volPill) {
        volPill.addEventListener("wheel", (e) => {
          e.preventDefault();
          const maxV = Number(volEl.max || 1);
          const step = maxV > 1 ? 0.06 : 0.04;
          const next = Math.max(0, Math.min(maxV, Number(volEl.value || 0) + (e.deltaY < 0 ? step : -step)));
          volEl.value = next;
          volEl.dispatchEvent(new Event("input", { bubbles: true }));
          bumpIdleTimer();
        }, { passive: false });
      }
    }

    // 6. Keyboard Controls (Inside Fullscreen + Global Shift+F)
    window.addEventListener("keydown", (e) => {
      const tag = ((document.activeElement && document.activeElement.tagName) || "").toUpperCase();
      const isTyping = tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || Boolean(document.activeElement && document.activeElement.isContentEditable);
      if (isTyping) return;

      if (e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey && e.key.toLowerCase() === "f") {
        e.preventDefault();
        window.AuraFullscreenNow.toggle();
        return;
      }

      if (!fsn.open) return;

      const k = e.key.toLowerCase();
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopImmediatePropagation();
        closeFullscreenNow();
      } else if (e.key === " ") {
        e.preventDefault();
        e.stopImmediatePropagation();
        if (el("fsnPlayBtn")) el("fsnPlayBtn").click();
        bumpIdleTimer();
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        e.stopImmediatePropagation();
        if (el("fsnNextBtn")) el("fsnNextBtn").click();
        bumpIdleTimer();
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        e.stopImmediatePropagation();
        if (el("fsnPrevBtn")) el("fsnPrevBtn").click();
        bumpIdleTimer();
      } else if (k === "l") {
        e.preventDefault();
        e.stopImmediatePropagation();
        toggleLyricsView();
      } else if (k === "s") {
        e.preventDefault();
        e.stopImmediatePropagation();
        toggleArtShape();
        if (typeof showToast === "function") showToast(fsn.artShape === "round" ? "Copertă Rotundă (Disc)" : "Copertă Pătrată");
      } else if (k === "v") {
        e.preventDefault();
        e.stopImmediatePropagation();
        const nextIdx = (FX_MODES.indexOf(fsn.fxMode) + 1) % FX_MODES.length;
        setFxMode(FX_MODES[nextIdx]);
        if (typeof showToast === "function") showToast(`Efect fundal: ${FX_LABELS[FX_MODES[nextIdx]]}`);
      } else if (k === "f" && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        e.stopImmediatePropagation();
        toggleOsFullscreen();
      }
    });
  });
})();
