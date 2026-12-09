/* ============================================================================
 * AURA MUSIC — ADVANCED WEB AUDIO PRO ENGINE (Phase 4)
 * Lossless 24-bit Transparent Pipeline (Clean Hardware Bypass when all OFF)
 * 1. Crossfade (0–12s) Dual-Deck (deckA & deckB) with Equal-Power GainNodes
 * 2. Gapless Playback (Preloads next track ~10s before end for 0ms transition)
 * 3. Volume Normalization (DynamicsCompressorNode + Quiet / Normal / Loud)
 * 4. 10-Band Parametric/Graphic Equalizer (32Hz..16kHz, -12dB..+12dB, 7 Presets)
 * ============================================================================ */
(function () {
  const STORAGE_KEY = "aura_pro_audio_settings_v1";
  const EQ10_FREQS = [32, 64, 125, 250, 500, 1000, 2000, 4000, 8000, 16000];
  const EQ10_LABELS = ["32", "64", "125", "250", "500", "1k", "2k", "4k", "8k", "16k"];

  const EQ_PRESETS = {
    Flat: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
    "Bass Boost": [6.5, 5.5, 4.0, 2.0, 0.5, 0, 0, 0.5, 1.0, 1.5],
    "Trap / Hip-Hop": [7.0, 6.0, 3.5, 0.5, -1.0, 0, 1.5, 2.5, 3.5, 3.0],
    Electronic: [5.5, 4.5, 2.0, 0, -1.5, 1.0, 2.5, 4.0, 5.0, 4.5],
    Vocal: [-2.0, -1.5, 0, 2.0, 4.0, 4.5, 3.5, 2.0, 0.5, -0.5],
    Rock: [4.5, 3.0, 1.5, -1.0, -1.5, 0.5, 2.5, 4.0, 4.5, 4.0],
    "Late Night": [2.5, 1.5, 0.5, 0, 1.0, 1.0, 0, -1.5, -3.0, -4.0],
  };

  const NORM_PRESETS = {
    quiet: { threshold: -24, knee: 18, ratio: 3.0, attack: 0.008, release: 0.22, makeup: 0.78, label: "Quiet" },
    normal: { threshold: -18, knee: 14, ratio: 3.5, attack: 0.005, release: 0.18, makeup: 1.06, label: "Normal" },
    loud: { threshold: -12, knee: 10, ratio: 4.5, attack: 0.003, release: 0.14, makeup: 1.32, label: "Loud" },
  };

  const DEFAULT_PREFS = {
    crossfadeSec: 0, // 0 = Off, 1..12
    gapless: true,
    normalize: false,
    normalizePreset: "normal", // quiet | normal | loud
    eqEnabled: false,
    eqPreset: "Flat",
    eqBands: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  };

  let prefs = loadPrefs();

  // Live WebAudio nodes attached to Aura's playerDsp AudioContext
  let graph = null;
  let preloadedPath = "";
  let preloadedNextIdx = -1;
  let proCrossfading = false;
  let proCrossfadeRaf = null;
  let popoverEl = null;

  function loadPrefs() {
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || "null");
      if (saved && typeof saved === "object") {
        const bands = Array.isArray(saved.eqBands) && saved.eqBands.length === 10
          ? saved.eqBands.map((v) => Math.max(-12, Math.min(12, Number(v) || 0)))
          : [...DEFAULT_PREFS.eqBands];
        return {
          crossfadeSec: Math.max(0, Math.min(12, Math.round(Number(saved.crossfadeSec) || 0))),
          gapless: saved.gapless !== false,
          normalize: Boolean(saved.normalize),
          normalizePreset: NORM_PRESETS[saved.normalizePreset] ? saved.normalizePreset : "normal",
          eqEnabled: Boolean(saved.eqEnabled),
          eqPreset: typeof saved.eqPreset === "string" ? saved.eqPreset : "Flat",
          eqBands: bands,
        };
      }
    } catch (_) {}
    return { ...DEFAULT_PREFS, eqBands: [...DEFAULT_PREFS.eqBands] };
  }

  function savePrefs() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(prefs));
    } catch (_) {}
  }

  function isAllBypassed() {
    const anyEqGain = prefs.eqEnabled && prefs.eqBands.some((b) => Math.abs(b) > 0.05);
    return !anyEqGain && !prefs.normalize;
  }

  /* =========================================================================
     ATTACH TO SHARED WEBAUDIO CONTEXT (TRUE BYPASS + DUAL-DECK GAIN NODES)
     ========================================================================= */
  function attachToDspGraph(ctx, inputNode, outputNode, deckBEl) {
    if (!ctx || !inputNode || !outputNode) return null;

    // Deck A & Deck B dedicated GainNodes feeding a clean summing bus
    const deckAGain = ctx.createGain();
    deckAGain.gain.value = 1.0;

    const deckBGain = ctx.createGain();
    deckBGain.gain.value = 1.0;

    const sumBus = ctx.createGain();
    sumBus.gain.value = 1.0;

    inputNode.connect(deckAGain);
    deckAGain.connect(sumBus);

    let deckBSrc = null;
    if (deckBEl) {
      try {
        deckBSrc = ctx.createMediaElementSource(deckBEl);
        deckBSrc.connect(deckBGain);
        deckBGain.connect(sumBus);
        deckBEl.volume = 1.0;
      } catch (_) {
        // Already attached or unsupported element
      }
    }

    // Bypass path vs Wet Processing path (10-Band EQ -> Volume Normalizer)
    const dryBypass = ctx.createGain();
    const wetReturn = ctx.createGain();

    // 10-Band Equalizer filters in series
    const eq10Nodes = EQ10_FREQS.map((freq, idx) => {
      const f = ctx.createBiquadFilter();
      if (idx === 0) f.type = "lowshelf";
      else if (idx === EQ10_FREQS.length - 1) f.type = "highshelf";
      else {
        f.type = "peaking";
        f.Q.value = 1.41;
      }
      f.frequency.value = freq;
      f.gain.value = 0;
      return f;
    });

    let chain = sumBus;
    const eqIn = ctx.createGain();
    sumBus.connect(dryBypass);
    dryBypass.connect(outputNode);

    sumBus.connect(eqIn);
    chain = eqIn;
    for (const node of eq10Nodes) {
      chain.connect(node);
      chain = node;
    }

    // Volume Normalization stage (DynamicsCompressorNode + auto makeup GainNode)
    const normDry = ctx.createGain();
    const normWet = ctx.createGain();
    const normComp = ctx.createDynamicsCompressor();
    const normMakeup = ctx.createGain();
    normMakeup.gain.value = 1.0;

    chain.connect(normDry);
    normDry.connect(wetReturn);

    chain.connect(normComp);
    normComp.connect(normMakeup);
    normMakeup.connect(normWet);
    normWet.connect(wetReturn);

    wetReturn.connect(outputNode);

    graph = {
      ctx,
      deckAGain,
      deckBGain,
      deckBSrc,
      dryBypass,
      wetReturn,
      eq10Nodes,
      normDry,
      normWet,
      normComp,
      normMakeup,
    };

    applyGraphSettings(true);
    return graph;
  }

  function applyGraphSettings(immediate = false) {
    updateTriggerButtonStates();
    if (!graph) return;
    const { ctx, dryBypass, wetReturn, eq10Nodes, normDry, normWet, normComp, normMakeup } = graph;
    const now = ctx.currentTime;
    const tc = immediate ? 0.001 : 0.02;

    const bypassed = isAllBypassed();
    if (bypassed) {
      // Zero-coloration Lossless bypass!
      dryBypass.gain.setTargetAtTime(1.0, now, tc);
      wetReturn.gain.setTargetAtTime(0.0, now, tc);
      eq10Nodes.forEach((n) => n.gain.setTargetAtTime(0, now, tc));
      return;
    }

    dryBypass.gain.setTargetAtTime(0.0, now, tc);
    wetReturn.gain.setTargetAtTime(1.0, now, tc);

    // 10-Band EQ gains
    eq10Nodes.forEach((n, i) => {
      const g = prefs.eqEnabled ? Number(prefs.eqBands[i] || 0) : 0;
      n.gain.setTargetAtTime(g, now, tc);
    });

    // Volume Normalization compressor + makeup gain
    if (prefs.normalize) {
      const np = NORM_PRESETS[prefs.normalizePreset] || NORM_PRESETS.normal;
      normComp.threshold.setTargetAtTime(np.threshold, now, tc);
      normComp.knee.setTargetAtTime(np.knee, now, tc);
      normComp.ratio.setTargetAtTime(np.ratio, now, tc);
      normComp.attack.setTargetAtTime(np.attack, now, tc);
      normComp.release.setTargetAtTime(np.release, now, tc);
      normMakeup.gain.setTargetAtTime(np.makeup, now, tc);
      normDry.gain.setTargetAtTime(0.0, now, tc);
      normWet.gain.setTargetAtTime(1.0, now, tc);
    } else {
      normDry.gain.setTargetAtTime(1.0, now, tc);
      normWet.gain.setTargetAtTime(0.0, now, tc);
    }
  }

  /* =========================================================================
     DUAL-DECK CROSSFADE (0–12s) & GAPLESS PRELOAD (~10s BEFORE TRACK END)
     ========================================================================= */
  function clearPreloadBuffer() {
    preloadedPath = "";
    preloadedNextIdx = -1;
  }

  function stopProCrossfade() {
    proCrossfading = false;
    if (proCrossfadeRaf) {
      cancelAnimationFrame(proCrossfadeRaf);
      proCrossfadeRaf = null;
    }
    const deckB = document.getElementById("audioElementDeckB");
    if (deckB) {
      deckB.pause();
      deckB.removeAttribute("src");
      try { deckB.load(); } catch (_) {}
    }
    clearPreloadBuffer();
    if (graph) {
      const now = graph.ctx.currentTime;
      graph.deckAGain.gain.cancelScheduledValues(now);
      graph.deckBGain.gain.cancelScheduledValues(now);
      graph.deckAGain.gain.setValueAtTime(1.0, now);
      graph.deckBGain.gain.setValueAtTime(1.0, now);
    }
  }

  function resolveNextTrackForLocal(appState) {
    if (!appState || !Array.isArray(appState.playerTracks) || !appState.playerTracks.length) return null;
    if (appState.isPlayingVideo || appState.previewingStudioMedia || appState.playerRepeat === "one") return null;
    let nextIdx = appState.activePlayerIndex + 1;
    if (appState.playerShuffle && appState.playerTracks.length > 1) {
      nextIdx = (appState.activePlayerIndex + 1) % appState.playerTracks.length;
    } else if (nextIdx >= appState.playerTracks.length) {
      if (appState.playerRepeat === "off") return null;
      nextIdx = 0;
    }
    const tr = appState.playerTracks[nextIdx];
    if (!tr || tr.is_video || !tr.path) return null;
    return { idx: nextIdx, track: tr };
  }

  function preloadNextTrackGapless(nextObj, resolveSrcFn) {
    if (!nextObj || !nextObj.track || proCrossfading) return;
    if (preloadedPath === nextObj.track.path) return;
    const deckB = document.getElementById("audioElementDeckB");
    if (!deckB) return;
    preloadedPath = nextObj.track.path;
    preloadedNextIdx = nextObj.idx;
    deckB.preload = "auto";
    deckB.src = resolveSrcFn(nextObj.track.path);
    try { deckB.load(); } catch (_) {}
  }

  async function runProDualDeckCrossfade(nextObj, resolveSrcFn, handoffFn) {
    if (proCrossfading || !nextObj || !nextObj.track) return;
    const deckA = document.getElementById("audioElement");
    const deckB = document.getElementById("audioElementDeckB");
    if (!deckA || !deckB) return;

    const fadeSec = prefs.crossfadeSec;
    if (fadeSec <= 0) return;

    proCrossfading = true;
    const durMs = Math.max(900, fadeSec * 1000);
    const targetSrc = resolveSrcFn(nextObj.track.path);
    if (preloadedPath !== nextObj.track.path) {
      deckB.src = targetSrc;
      preloadedPath = nextObj.track.path;
    }
    if (graph && graph.deckBSrc) {
      deckB.volume = 1.0;
      const now = graph.ctx.currentTime;
      graph.deckAGain.gain.setValueAtTime(1.0, now);
      graph.deckBGain.gain.setValueAtTime(1.0, now);
    } else {
      deckB.volume = 0.0;
    }

    try {
      await deckB.play();
    } catch (_) {
      stopProCrossfade();
      return;
    }

    const startTs = performance.now();
    const step = (nowTs) => {
      if (!proCrossfading) return;
      const p = Math.min(1, (nowTs - startTs) / durMs);
      // Equal-power / logarithmic crossfade curve
      const gainOut = Math.max(0, Math.cos(p * Math.PI * 0.5));
      const gainIn = Math.min(1, Math.sin(p * Math.PI * 0.5));
      if (graph && graph.deckBSrc) {
        const t = graph.ctx.currentTime;
        graph.deckAGain.gain.setTargetAtTime(gainOut, t, 0.015);
        graph.deckBGain.gain.setTargetAtTime(gainIn, t, 0.015);
      } else {
        deckA.volume = Math.max(0, Math.min(1, gainOut));
        deckB.volume = Math.max(0, Math.min(1, gainIn));
      }

      if (p < 1 && !deckA.paused) {
        proCrossfadeRaf = requestAnimationFrame(step);
      } else {
        const resumePos = deckB.currentTime || 0;
        deckB.pause();
        deckB.removeAttribute("src");
        proCrossfading = false;
        clearPreloadBuffer();
        if (graph) {
          const t = graph.ctx.currentTime;
          graph.deckAGain.gain.setValueAtTime(1.0, t);
          graph.deckBGain.gain.setValueAtTime(1.0, t);
        }
        if (typeof handoffFn === "function") {
          handoffFn(nextObj.idx, resumePos);
        }
      }
    };
    proCrossfadeRaf = requestAnimationFrame(step);
  }

  function onLocalAudioTick(audioEl, appState, resolveSrcFn, handoffFn) {
    if (!audioEl || !audioEl.duration || audioEl.paused) return;
    if (appState && appState.mpDjMix) return; // Keep existing DJ Mix untouched when active
    const remaining = audioEl.duration - audioEl.currentTime;
    if (remaining > 11.5) return;

    const nextObj = resolveNextTrackForLocal(appState);
    if (!nextObj) return;

    // 1. Gapless Preload (~10s before end)
    if ((prefs.gapless || prefs.crossfadeSec > 0) && remaining <= 10.5 && preloadedPath !== nextObj.track.path) {
      preloadNextTrackGapless(nextObj, resolveSrcFn);
    }

    // 2. Crossfade (1..12s)
    if (prefs.crossfadeSec > 0 && !proCrossfading && audioEl.duration > prefs.crossfadeSec + 3 && remaining <= prefs.crossfadeSec) {
      runProDualDeckCrossfade(nextObj, resolveSrcFn, handoffFn);
      return;
    }

    // 3. Gapless 0ms handoff when crossfade == 0
    if (prefs.gapless && prefs.crossfadeSec === 0 && !proCrossfading && remaining <= 0.09 && preloadedNextIdx === nextObj.idx) {
      const nextIdx = preloadedNextIdx;
      clearPreloadBuffer();
      const deckB = document.getElementById("audioElementDeckB");
      if (deckB) {
        deckB.pause();
        deckB.removeAttribute("src");
      }
      if (typeof handoffFn === "function") handoffFn(nextIdx, 0);
    }
  }

  /* =========================================================================
     COMPACT PRO AUDIO ENGINE UI POPOVER (CROSSFADE + GAPLESS + NORM + 10-EQ)
     ========================================================================= */
  function updateTriggerButtonStates() {
    const active = !isAllBypassed() || prefs.crossfadeSec > 0;
    for (const id of ["btnSpAudioEngine", "btnDockAudioEngine", "btnMpAudioEngine"]) {
      const b = document.getElementById(id);
      if (b) b.classList.toggle("active", active);
    }
  }

  function renderPopoverContent() {
    if (!popoverEl) return;
    const isLosslessSoloist = Boolean(
      window.AuraSpotifyBridge &&
      window.AuraSpotifyBridge.getPlaybackInfo &&
      window.AuraSpotifyBridge.getPlaybackInfo().isLossless &&
      window.isSpotifyLiveActiveOrPlaying &&
      window.isSpotifyLiveActiveOrPlaying()
    );
    const bypassed = isAllBypassed();

    popoverEl.innerHTML = `
      <div class="ap-head">
        <div class="ap-head-title">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="var(--accent)" stroke-width="2.2"><line x1="4" y1="21" x2="4" y2="14"/><line x1="4" y1="10" x2="4" y2="3"/><line x1="12" y1="21" x2="12" y2="12"/><line x1="12" y1="8" x2="12" y2="3"/><line x1="20" y1="21" x2="20" y2="16"/><line x1="20" y1="12" x2="20" y2="3"/></svg>
          <h4>Audio Engine Pro</h4>
          <span class="ap-bypass-pill ${bypassed ? "" : "active-dsp"}">${bypassed ? "Bypass Lossless" : "DSP Activ"}</span>
        </div>
        <button type="button" class="tb-icon-btn" id="apCloseBtn" title="Închide">✕</button>
      </div>
      <div class="ap-body custom-scroll">
        ${isLosslessSoloist ? `
          <div class="ap-soloist-note">
            <span><strong>Lossless 24-bit WASAPI activ:</strong> Crossfade activ nativ. Pentru EQ 10 benzi live pe această piesă, direcționează prin Aura DSP.</span>
            <button type="button" class="mini-btn emerald-solid" id="apRouteDspBtn" style="flex-shrink:0">Aplică EQ Live</button>
          </div>
        ` : ""}

        <!-- 1. Crossfade & 2. Gapless -->
        <div class="ap-sec">
          <div class="ap-row">
            <div class="ap-row-lbl">
              <strong>Crossfade Dual-Deck</strong>
              <small>Tranziție lină egal-putere între piese (0s = Oprit)</small>
            </div>
            <span class="ap-val-badge" id="apCfVal">${prefs.crossfadeSec === 0 ? "Off" : prefs.crossfadeSec + "s"}</span>
          </div>
          <input type="range" class="pro-range" id="apCfSlider" min="0" max="12" step="1" value="${prefs.crossfadeSec}" />

          <div class="ap-row" style="padding-top:4px;border-top:1px solid var(--border-hairline)">
            <div class="ap-row-lbl">
              <strong>Gapless Playback</strong>
              <small>Pre-încarcă piesa următoare cu ~10s înainte pentru tranziție la 0ms</small>
            </div>
            <label class="sw-item" style="margin:0;padding:0;background:none;border:none">
              <input type="checkbox" id="apGaplessChk" ${prefs.gapless ? "checked" : ""} />
              <span class="sw-slider"></span>
            </label>
          </div>
        </div>

        <!-- 3. Volume Normalization -->
        <div class="ap-sec">
          <div class="ap-row">
            <div class="ap-row-lbl">
              <strong>Normalizare Volum</strong>
              <small>Echilibrare transparentă a volumului între piese</small>
            </div>
            <label class="sw-item" style="margin:0;padding:0;background:none;border:none">
              <input type="checkbox" id="apNormChk" ${prefs.normalize ? "checked" : ""} />
              <span class="sw-slider"></span>
            </label>
          </div>
          <div class="ap-row">
            <span style="font-size:11px;color:var(--txt-secondary)">Nivel țintă:</span>
            <div class="ap-seg" id="apNormPresets">
              <button type="button" data-np="quiet" class="${prefs.normalizePreset === "quiet" ? "active" : ""}">Quiet</button>
              <button type="button" data-np="normal" class="${prefs.normalizePreset === "normal" ? "active" : ""}">Normal</button>
              <button type="button" data-np="loud" class="${prefs.normalizePreset === "loud" ? "active" : ""}">Loud</button>
            </div>
          </div>
        </div>

        <!-- 4. 10-Band Equalizer -->
        <div class="ap-sec">
          <div class="ap-row">
            <div class="ap-row-lbl">
              <strong>Egalizator (EQ) 10 Benzi</strong>
              <small>32Hz – 16kHz • -12dB la +12dB • Bypass curat când e oprit</small>
            </div>
            <div style="display:flex;align-items:center;gap:8px">
              <button type="button" class="mini-btn ghost" id="apEqResetBtn" style="font-size:10.5px;padding:3px 8px">Reset</button>
              <label class="sw-item" style="margin:0;padding:0;background:none;border:none">
                <input type="checkbox" id="apEqChk" ${prefs.eqEnabled ? "checked" : ""} />
                <span class="sw-slider"></span>
              </label>
            </div>
          </div>

          <div class="ap-eq-presets" id="apEqPresetsRow">
            ${Object.keys(EQ_PRESETS)
              .map((name) => `<button type="button" class="ap-eq-preset-btn ${prefs.eqPreset === name ? "active" : ""}" data-eqp="${name}">${name}</button>`)
              .join("")}
          </div>

          <div class="ap-eq-grid ${prefs.eqEnabled ? "" : "disabled"}" id="apEqGrid">
            ${EQ10_LABELS.map((lbl, i) => {
              const v = Number(prefs.eqBands[i] || 0);
              const vStr = v > 0 ? `+${v.toFixed(0)}` : v.toFixed(0);
              return `
                <div class="ap-eq-col">
                  <span class="ap-eq-db" id="apEqDb_${i}">${vStr}</span>
                  <div class="ap-eq-slider-wrap">
                    <input type="range" class="ap-eq-slider" data-band="${i}" min="-12" max="12" step="0.5" value="${v}" orient="vertical" />
                  </div>
                  <span class="ap-eq-freq">${lbl}</span>
                </div>
              `;
            }).join("")}
          </div>
        </div>
      </div>
    `;

    // Wire events
    popoverEl.querySelector("#apCloseBtn").onclick = closePopover;
    const routeBtn = popoverEl.querySelector("#apRouteDspBtn");
    if (routeBtn) {
      routeBtn.onclick = () => {
        if (typeof window.routeCurrentSpotifyTrackToAuraDsp === "function") {
          window.routeCurrentSpotifyTrackToAuraDsp();
          closePopover();
        }
      };
    }

    const cfSlider = popoverEl.querySelector("#apCfSlider");
    cfSlider.oninput = () => {
      prefs.crossfadeSec = Math.max(0, Math.min(12, Math.round(Number(cfSlider.value) || 0)));
      popoverEl.querySelector("#apCfVal").textContent = prefs.crossfadeSec === 0 ? "Off" : `${prefs.crossfadeSec}s`;
      savePrefs();
      updateTriggerButtonStates();
    };

    popoverEl.querySelector("#apGaplessChk").onchange = (e) => {
      prefs.gapless = Boolean(e.target.checked);
      savePrefs();
    };

    popoverEl.querySelector("#apNormChk").onchange = (e) => {
      prefs.normalize = Boolean(e.target.checked);
      savePrefs();
      applyGraphSettings();
      renderPopoverContent();
    };

    popoverEl.querySelectorAll("#apNormPresets button").forEach((b) => {
      b.onclick = () => {
        prefs.normalizePreset = b.dataset.np;
        prefs.normalize = true;
        savePrefs();
        applyGraphSettings();
        renderPopoverContent();
      };
    });

    popoverEl.querySelector("#apEqChk").onchange = (e) => {
      prefs.eqEnabled = Boolean(e.target.checked);
      savePrefs();
      applyGraphSettings();
      renderPopoverContent();
    };

    popoverEl.querySelector("#apEqResetBtn").onclick = () => {
      prefs.eqPreset = "Flat";
      prefs.eqBands = [...EQ_PRESETS.Flat];
      savePrefs();
      applyGraphSettings();
      renderPopoverContent();
    };

    popoverEl.querySelectorAll("#apEqPresetsRow button").forEach((b) => {
      b.onclick = () => {
        const nm = b.dataset.eqp;
        if (!EQ_PRESETS[nm]) return;
        prefs.eqPreset = nm;
        prefs.eqBands = [...EQ_PRESETS[nm]];
        prefs.eqEnabled = nm !== "Flat" ? true : prefs.eqEnabled;
        savePrefs();
        applyGraphSettings();
        renderPopoverContent();
      };
    });

    popoverEl.querySelectorAll(".ap-eq-slider").forEach((sl) => {
      sl.oninput = () => {
        const idx = Number(sl.dataset.band);
        const val = Number(sl.value || 0);
        prefs.eqBands[idx] = val;
        prefs.eqPreset = "Custom";
        const dbEl = popoverEl.querySelector(`#apEqDb_${idx}`);
        if (dbEl) dbEl.textContent = val > 0 ? `+${val.toFixed(0)}` : val.toFixed(0);
        popoverEl.querySelectorAll("#apEqPresetsRow button").forEach((b) => b.classList.remove("active"));
        savePrefs();
        applyGraphSettings();
      };
    });
  }

  function closePopover() {
    if (popoverEl) {
      popoverEl.remove();
      popoverEl = null;
    }
  }

  function togglePopover() {
    if (popoverEl) {
      closePopover();
      return;
    }
    popoverEl = document.createElement("div");
    popoverEl.className = "ap-popover animate-pop";
    document.body.appendChild(popoverEl);
    renderPopoverContent();
  }

  document.addEventListener("mousedown", (e) => {
    if (
      popoverEl &&
      !popoverEl.contains(e.target) &&
      !e.target.closest("#btnSpAudioEngine") &&
      !e.target.closest("#btnDockAudioEngine") &&
      !e.target.closest("#btnMpAudioEngine")
    ) {
      closePopover();
    }
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && popoverEl) closePopover();
  });

  document.addEventListener("DOMContentLoaded", () => {
    const bSp = document.getElementById("btnSpAudioEngine");
    const bDk = document.getElementById("btnDockAudioEngine");
    const bMp = document.getElementById("btnMpAudioEngine");
    if (bSp) bSp.onclick = (e) => { e.stopPropagation(); togglePopover(); };
    if (bDk) bDk.onclick = (e) => { e.stopPropagation(); togglePopover(); };
    if (bMp) bMp.onclick = (e) => { e.stopPropagation(); togglePopover(); };
    updateTriggerButtonStates();
  });

  window.AuraProAudio = {
    attachToDspGraph,
    applyGraphSettings,
    onLocalAudioTick,
    stopProCrossfade,
    togglePopover,
    closePopover,
    getPrefs: () => ({ ...prefs, eqBands: [...prefs.eqBands] }),
    getCrossfadeSec: () => prefs.crossfadeSec,
    isGapless: () => prefs.gapless,
  };
})();
