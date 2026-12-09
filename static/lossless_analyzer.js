/* =========================================================================
   AURA MUSIC — TRUE LOSSLESS ANALYZER (Spectrogram 2D & Spectrum Curve)
   HTML5 Canvas renderer (Inferno / Aura Emerald / Thermal), interactive
   crosshair HUD, cutoff & transcode verdict badges, PNG export, Drag & Drop.
   ========================================================================= */
(function () {
  const $ = (id) => document.getElementById(id);

  /* -------------------- COLOR PALETTE LUTs (256 x RGB) -------------------- */
  function buildLut(stops) {
    const lut = new Uint8Array(256 * 3);
    for (let i = 0; i < 256; i++) {
      const t = i / 255;
      let s0 = stops[0];
      let s1 = stops[stops.length - 1];
      for (let k = 0; k < stops.length - 1; k++) {
        if (t >= stops[k][0] && t <= stops[k + 1][0]) {
          s0 = stops[k];
          s1 = stops[k + 1];
          break;
        }
      }
      const span = Math.max(1e-6, s1[0] - s0[0]);
      const u = (t - s0[0]) / span;
      lut[i * 3] = Math.round(s0[1] + (s1[1] - s0[1]) * u);
      lut[i * 3 + 1] = Math.round(s0[2] + (s1[2] - s0[2]) * u);
      lut[i * 3 + 2] = Math.round(s0[3] + (s1[3] - s0[3]) * u);
    }
    return lut;
  }

  const PALETTES = {
    inferno: buildLut([
      [0.00, 3, 4, 10],
      [0.14, 24, 12, 62],
      [0.28, 72, 13, 107],
      [0.44, 128, 28, 108],
      [0.58, 184, 55, 84],
      [0.72, 229, 92, 48],
      [0.85, 251, 155, 6],
      [0.94, 248, 214, 72],
      [1.00, 252, 255, 176],
    ]),
    emerald: buildLut([
      [0.00, 4, 7, 13],
      [0.16, 6, 26, 36],
      [0.34, 6, 66, 62],
      [0.52, 5, 118, 92],
      [0.68, 16, 185, 129],
      [0.82, 52, 211, 153],
      [0.92, 134, 239, 172],
      [1.00, 236, 253, 245],
    ]),
    thermal: buildLut([
      [0.00, 3, 5, 14],
      [0.16, 14, 30, 118],
      [0.34, 0, 119, 182],
      [0.50, 0, 196, 154],
      [0.66, 154, 234, 32],
      [0.80, 255, 210, 12],
      [0.91, 255, 92, 20],
      [1.00, 255, 248, 245],
    ]),
  };

  /* -------------------- STATE -------------------- */
  const st = {
    data: null,
    specBytes: null,
    specOffscreen: null,
    specPaletteBuilt: "",
    activeTab: "spectrogram", // "spectrogram" | "curve"
    palette: "inferno",       // "inferno" | "emerald" | "thermal"
    showCutoff: true,
    hover: null,              // { x, y } in CSS pixels relative to canvas
    plotRect: null,           // { x, y, w, h } in CSS pixels
    loading: false,
    abortCtrl: null,
    initialized: false,
  };

  /* -------------------- HELPERS -------------------- */
  function isWebOnlyWithoutBridge() {
    return typeof window.AURA_IS_WEB_ONLY === "function" && window.AURA_IS_WEB_ONLY();
  }

  function fmtTime(sec) {
    const s = Math.max(0, Math.round(Number(sec) || 0));
    const m = Math.floor(s / 60);
    const rem = s % 60;
    return `${m}:${String(rem).padStart(2, "0")}`;
  }

  function fmtKhz(hz, decimals = 1) {
    const v = (Number(hz) || 0) / 1000;
    return `${v.toFixed(decimals)} kHz`;
  }

  function fmtSampleRate(sr) {
    const k = (Number(sr) || 0) / 1000;
    if (!k) return "-- kHz";
    return Number.isInteger(k) ? `${k} kHz` : `${k.toFixed(1)} kHz`;
  }

  function decodeBase64ToUint8(b64) {
    const bin = atob(b64);
    const len = bin.length;
    const out = new Uint8Array(len);
    for (let i = 0; i < len; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  function getVerdictThemeColor(colorName) {
    if (colorName === "emerald") return { hex: "#10b981", bright: "#34d399", soft: "rgba(16, 185, 129, 0.2)" };
    if (colorName === "amber") return { hex: "#f59e0b", bright: "#fbbf24", soft: "rgba(245, 158, 11, 0.2)" };
    return { hex: "#f43f5e", bright: "#fb7185", soft: "rgba(244, 63, 94, 0.22)" };
  }

  function getFreqTicks(maxFreqHz) {
    const maxK = maxFreqHz / 1000;
    if (maxK <= 22.5) return [0, 4, 8, 12, 16, 20, Number(maxK.toFixed(2))];
    if (maxK <= 25.0) return [0, 4, 8, 12, 16, 20, 22, Number(maxK.toFixed(1))];
    if (maxK <= 50.0) return [0, 8, 16, 22, 32, 40, Number(maxK.toFixed(1))];
    return [0, 16, 22, 32, 48, 64, 80, Number(maxK.toFixed(1))];
  }

  /* -------------------- MODAL VISIBILITY & STATES -------------------- */
  function showState(mode, info = {}) {
    const webNotice = $("tllaWebNotice");
    const dropState = $("tllaDropState");
    const loadState = $("tllaLoadingState");
    const errState = $("tllaErrorState");
    const resStage = $("tllaResultStage");
    const exportBtn = $("btnTllaExportPng");

    if (webNotice) webNotice.hidden = mode !== "web_notice";
    if (dropState) dropState.hidden = mode !== "drop";
    if (loadState) loadState.hidden = mode !== "loading";
    if (errState) errState.hidden = mode !== "error";
    if (resStage) resStage.hidden = mode !== "result";
    if (exportBtn) exportBtn.disabled = mode !== "result";

    if (mode === "loading") {
      if ($("tllaLoadingFile")) $("tllaLoadingFile").textContent = info.fileName || "Fișier audio...";
    } else if (mode === "error") {
      if ($("tllaErrorMsg")) $("tllaErrorMsg").textContent = info.message || "Nu s-a putut analiza fișierul audio.";
    }
  }

  function openModal() {
    ensureInit();
    const modal = $("losslessAnalyzerModal");
    if (!modal) return;
    modal.hidden = false;
  }

  function closeModal() {
    const modal = $("losslessAnalyzerModal");
    if (!modal) return;
    if (st.abortCtrl) {
      try { st.abortCtrl.abort(); } catch (_) {}
      st.abortCtrl = null;
    }
    st.loading = false;
    st.hover = null;
    modal.hidden = true;
  }

  function isOpen() {
    const modal = $("losslessAnalyzerModal");
    return Boolean(modal && !modal.hidden);
  }

  /* -------------------- API REQUESTS -------------------- */
  async function analyzePath(filePath, displayName = "") {
    openModal();
    if (!filePath) {
      showState("error", { message: "Calea fișierului audio lipsește." });
      return;
    }
    if (isWebOnlyWithoutBridge() || String(filePath).startsWith("webfile://")) {
      if ($("tllaHeaderSub")) $("tllaHeaderSub").textContent = displayName || "Mod Web Studio";
      showState("web_notice");
      return;
    }

    if (st.abortCtrl) {
      try { st.abortCtrl.abort(); } catch (_) {}
    }
    const ctrl = new AbortController();
    st.abortCtrl = ctrl;
    st.loading = true;

    const shortName = displayName || String(filePath).split(/[\\/]/).pop() || "Audio";
    if ($("tllaHeaderSub")) $("tllaHeaderSub").textContent = shortName;
    if ($("tllaConfidencePill")) $("tllaConfidencePill").hidden = true;
    showState("loading", { fileName: shortName });

    try {
      const res = await fetch("/api/analyzer/spectral", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ file_path: filePath }),
        signal: ctrl.signal,
      });
      const payload = await res.json().catch(() => ({}));
      if (ctrl.signal.aborted) return;

      if (payload && payload.requires_desktop) {
        showState("web_notice");
        return;
      }
      if (!res.ok || !payload || !payload.spectrogram) {
        showState("error", { message: payload.detail || "Analiza spectrală a eșuat." });
        return;
      }
      applyResult(payload);
    } catch (err) {
      if (err && err.name === "AbortError") return;
      showState("error", { message: err?.message || "Eroare de conexiune cu motorul de analiză." });
    } finally {
      if (st.abortCtrl === ctrl) st.abortCtrl = null;
      st.loading = false;
    }
  }

  async function analyzeFile(fileObj) {
    openModal();
    if (!fileObj) {
      showState("drop");
      return;
    }
    if (isWebOnlyWithoutBridge()) {
      if ($("tllaHeaderSub")) $("tllaHeaderSub").textContent = fileObj.name || "Mod Web Studio";
      showState("web_notice");
      return;
    }

    if (st.abortCtrl) {
      try { st.abortCtrl.abort(); } catch (_) {}
    }
    const ctrl = new AbortController();
    st.abortCtrl = ctrl;
    st.loading = true;

    const fname = fileObj.name || "Fișier Local";
    if ($("tllaHeaderSub")) $("tllaHeaderSub").textContent = fname;
    if ($("tllaConfidencePill")) $("tllaConfidencePill").hidden = true;
    showState("loading", { fileName: fname });

    try {
      const fd = new FormData();
      fd.append("file", fileObj);
      const res = await fetch("/api/analyzer/spectral-upload", {
        method: "POST",
        body: fd,
        signal: ctrl.signal,
      });
      const payload = await res.json().catch(() => ({}));
      if (ctrl.signal.aborted) return;

      if (payload && payload.requires_desktop) {
        showState("web_notice");
        return;
      }
      if (!res.ok || !payload || !payload.spectrogram) {
        showState("error", { message: payload.detail || "Fișierul încărcat nu a putut fi analizat." });
        return;
      }
      applyResult(payload);
    } catch (err) {
      if (err && err.name === "AbortError") return;
      showState("error", { message: err?.message || "Eroare la încărcarea fișierului pentru analiză." });
    } finally {
      if (st.abortCtrl === ctrl) st.abortCtrl = null;
      st.loading = false;
    }
  }

  function openEmpty() {
    openModal();
    if (isWebOnlyWithoutBridge()) {
      if ($("tllaHeaderSub")) $("tllaHeaderSub").textContent = "Mod Web Studio — Necesită NOXTRIX Desktop";
      showState("web_notice");
      return;
    }
    if ($("tllaHeaderSub")) $("tllaHeaderSub").textContent = "Alege sau trage orice fișier audio (FLAC, WAV, MP3, M4A, OGG, OPUS)";
    if ($("tllaConfidencePill")) $("tllaConfidencePill").hidden = true;
    showState("drop");
  }

  /* -------------------- APPLY RESULT TO UI -------------------- */
  function buildSpectrogramOffscreen(paletteKey) {
    if (!st.data || !st.specBytes) return null;
    const { width, height } = st.data.spectrogram;
    const lut = PALETTES[paletteKey] || PALETTES.inferno;

    const off = document.createElement("canvas");
    off.width = width;
    off.height = height;
    const ctx = off.getContext("2d");
    const img = ctx.createImageData(width, height);
    const dst = img.data;
    const src = st.specBytes;

    // Backend layout: row 0 = 0 Hz (bottom), row height-1 = Nyquist (top)
    for (let y = 0; y < height; y++) {
      const srcRow = height - 1 - y;
      const srcRowOff = srcRow * width;
      const dstRowOff = y * width * 4;
      for (let x = 0; x < width; x++) {
        const v = src[srcRowOff + x];
        const lOff = v * 3;
        const p = dstRowOff + x * 4;
        dst[p] = lut[lOff];
        dst[p + 1] = lut[lOff + 1];
        dst[p + 2] = lut[lOff + 2];
        dst[p + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
    st.specOffscreen = off;
    st.specPaletteBuilt = paletteKey;
    return off;
  }

  function applyResult(d) {
    st.data = d;
    st.specBytes = decodeBase64ToUint8(d.spectrogram.data_b64);
    st.specOffscreen = null;
    st.specPaletteBuilt = "";
    st.hover = null;

    const meta = d.metadata || {};
    const m = d.metrics || {};
    const color = d.verdict_color || "emerald";

    // Header
    const dispTitle = meta.artist ? `${meta.artist} — ${meta.title || meta.file_name}` : (meta.file_name || meta.title || "Fișier Audio");
    if ($("tllaHeaderSub")) $("tllaHeaderSub").textContent = dispTitle;
    if ($("tllaConfidencePill")) {
      $("tllaConfidencePill").textContent = `Încredere ${d.confidence || 90}%`;
      $("tllaConfidencePill").dataset.color = color;
      $("tllaConfidencePill").hidden = false;
    }

    // Verdict Banner
    const banner = $("tllaVerdictBanner");
    if (banner) banner.dataset.color = color;
    if ($("tllaVerdictBadge")) $("tllaVerdictBadge").textContent = d.verdict_label || d.verdict;
    if ($("tllaVerdictSource")) $("tllaVerdictSource").textContent = d.estimated_source || "";
    if ($("tllaVerdictExplanation")) $("tllaVerdictExplanation").textContent = d.explanation || "";
    if ($("tllaVerdictFileName")) $("tllaVerdictFileName").textContent = meta.file_name || dispTitle;
    if ($("tllaSampledBadge")) {
      $("tllaSampledBadge").hidden = !d.is_sampled_segments;
    }

    // Verdict Icon
    const icoBox = $("tllaVerdictIcon");
    if (icoBox) {
      if (color === "emerald") {
        icoBox.innerHTML = `<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><path d="m9 12 2 2 4-4"/></svg>`;
      } else if (color === "amber") {
        icoBox.innerHTML = `<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>`;
      } else {
        icoBox.innerHTML = `<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><line x1="15" y1="9" x2="9" y2="15"/><line x1="9" y1="9" x2="15" y2="15"/></svg>`;
      }
    }

    // 6 Metric Cards
    // 1. Cutoff Real
    if ($("tllaMetCutoff")) $("tllaMetCutoff").textContent = fmtKhz(d.cutoff_hz, 1);
    if ($("tllaMetCutoffSub")) {
      const shelfTxt = d.has_brickwall_shelf ? ` • Brickwall (-${Math.round(d.shelf_drop_db || 20)} dB)` : "";
      $("tllaMetCutoffSub").textContent = `vs Nyquist ${fmtKhz(d.nyquist_hz, 2)}${shelfTxt}`;
    }

    // 2. Codec & Container
    if ($("tllaMetCodec")) $("tllaMetCodec").textContent = meta.container || meta.codec_label || "--";
    if ($("tllaMetCodecSub")) {
      const chTxt = meta.channels === 1 ? "Mono 1.0" : `${meta.channels || 2}ch (${meta.channel_layout || "stereo"})`;
      $("tllaMetCodecSub").textContent = `${meta.codec_label || meta.codec || ""} • ${chTxt}`;
    }

    // 3. Sample Rate & Bit Depth
    const declBits = Number(m.bit_depth_declared || meta.bits_per_sample || 0);
    const realBits = Number(m.bit_depth_real || 0);
    const srText = fmtSampleRate(meta.sample_rate);
    if ($("tllaMetSrBits")) {
      $("tllaMetSrBits").textContent = declBits > 0 ? `${srText} • ${declBits}-bit` : `${srText} • Lossy`;
    }
    const bitBadge = $("tllaBitDepthBadge");
    if (bitBadge) {
      if (!meta.is_lossless_container) {
        bitBadge.textContent = "Compresie Lossy";
        bitBadge.className = "tlla-sub-badge muted";
      } else if (m.is_zero_padded_24bit) {
        bitBadge.textContent = "Zero-Padded 16-bit";
        bitBadge.className = "tlla-sub-badge amber";
      } else if (realBits >= 24) {
        bitBadge.textContent = `True ${realBits}-bit`;
        bitBadge.className = "tlla-sub-badge emerald";
      } else {
        bitBadge.textContent = `${realBits || 16}-bit PCM Lossless`;
        bitBadge.className = "tlla-sub-badge emerald";
      }
    }

    // 4. Bitrate & Size
    const brStr = meta.bit_rate_kbps ? `${meta.bit_rate_kbps} kbps` : "-- kbps";
    const szStr = meta.file_size_mb != null ? `${meta.file_size_mb} MB` : "";
    if ($("tllaMetBitrate")) $("tllaMetBitrate").textContent = [brStr, szStr].filter(Boolean).join(" • ");
    if ($("tllaMetBitrateSub")) {
      $("tllaMetBitrateSub").textContent = `Durată ${fmtTime(meta.duration)}${d.is_sampled_segments ? " • 3 segmente eco-RAM" : " • Integral"}`;
    }

    // 5. Dynamic Range
    const dr = Number(m.dynamic_range_db || 0);
    if ($("tllaMetDr")) $("tllaMetDr").textContent = `DR ${dr.toFixed(1)} dB`;
    if ($("tllaMetDrSub")) {
      const drDesc = dr >= 11 ? "Dinamică audiofilă excelentă" : dr >= 7.5 ? "Dinamică echilibrată" : "Mastering comprimat (Loudness)";
      $("tllaMetDrSub").textContent = drDesc;
    }

    // 6. True Peak & Clipping
    const peak = Number(m.peak_dbfs ?? -120);
    const clip = Number(m.clipping_percent ?? 0);
    if ($("tllaMetPeak")) $("tllaMetPeak").textContent = `${peak.toFixed(1)} dBFS`;
    if ($("tllaMetPeakSub")) {
      $("tllaMetPeakSub").textContent = `${clip.toFixed(2)}% clip${clip >= 0.05 ? " ⚠ Saturație" : " • Curat"}`;
      $("tllaMetPeakSub").className = clip >= 0.05 ? "tlla-m-sub warn-red" : "tlla-m-sub";
    }

    showState("result");
    syncVizControls();
    requestAnimationFrame(() => renderCanvas());
  }

  function syncVizControls() {
    document.querySelectorAll("#tllaVizTabs .tlla-vtab").forEach((b) => {
      b.classList.toggle("active", b.dataset.tllatab === st.activeTab);
    });
    const palWrap = $("tllaPaletteWrap");
    if (palWrap) palWrap.hidden = st.activeTab !== "spectrogram";
    document.querySelectorAll("#tllaPaletteBtns .tlla-pal-btn").forEach((b) => {
      b.classList.toggle("active", b.dataset.pal === st.palette);
    });
  }

  /* -------------------- CANVAS RENDERING ENGINE -------------------- */
  function renderCanvas(targetCanvas = null, exportOpts = null) {
    if (!st.data) return;
    const canvas = targetCanvas || $("tllaCanvas");
    if (!canvas) return;
    const ctx = canvas.getContext("2d");

    let cssW, cssH, dpr;
    if (exportOpts) {
      cssW = exportOpts.width;
      cssH = exportOpts.height;
      dpr = 1;
    } else {
      const wrap = canvas.parentElement;
      const rect = wrap.getBoundingClientRect();
      cssW = Math.max(360, Math.floor(rect.width));
      cssH = Math.max(240, Math.min(340, Math.floor(rect.height || 310)));
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      if (canvas.width !== Math.floor(cssW * dpr) || canvas.height !== Math.floor(cssH * dpr)) {
        canvas.width = Math.floor(cssW * dpr);
        canvas.height = Math.floor(cssH * dpr);
      }
    }

    ctx.save();
    ctx.scale(dpr, dpr);

    const topOffset = exportOpts ? exportOpts.topOffset : 0;
    const plotW = cssW;
    const plotH = cssH - topOffset;

    if (!exportOpts) {
      ctx.fillStyle = "#07090f";
      ctx.fillRect(0, 0, cssW, cssH);
    }

    ctx.translate(0, topOffset);
    if (st.activeTab === "spectrogram") {
      drawSpectrogramView(ctx, plotW, plotH, Boolean(exportOpts));
    } else {
      drawSpectrumCurveView(ctx, plotW, plotH, Boolean(exportOpts));
    }
    ctx.restore();
  }

  function drawSpectrogramView(ctx, W, H, isExport) {
    const spec = st.data.spectrogram;
    const padL = 58;
    const padR = 64;
    const padT = 18;
    const padB = 34;
    const pw = Math.max(80, W - padL - padR);
    const ph = Math.max(80, H - padT - padB);

    if (!isExport) st.plotRect = { x: padL, y: padT, w: pw, h: ph };

    // Build/reuse palette offscreen spectrogram
    if (!st.specOffscreen || st.specPaletteBuilt !== st.palette) {
      buildSpectrogramOffscreen(st.palette);
    }

    // Plot area background
    ctx.fillStyle = "#04060c";
    ctx.fillRect(padL, padT, pw, ph);

    // Draw spectrogram smoothly onto plot area
    if (st.specOffscreen) {
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(st.specOffscreen, padL, padT, pw, ph);
    }

    // Subtle frequency grid + Y-axis ticks
    const maxF = Number(spec.max_freq_hz || st.data.nyquist_hz || 22050);
    const freqTicks = getFreqTicks(maxF);

    ctx.font = "600 10.5px 'JetBrains Mono', monospace";
    ctx.textAlign = "right";
    ctx.textBaseline = "middle";

    for (const fk of freqTicks) {
      const fHz = fk * 1000;
      const frac = Math.min(1, Math.max(0, fHz / maxF));
      const y = padT + ph * (1 - frac);

      ctx.strokeStyle = "rgba(255, 255, 255, 0.09)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(padL, Math.round(y) + 0.5);
      ctx.lineTo(padL + pw, Math.round(y) + 0.5);
      ctx.stroke();

      ctx.fillStyle = "#94a3b8";
      const lbl = fk === 0 ? "0 kHz" : `${Number.isInteger(fk) ? fk : fk.toFixed(1)} kHz`;
      ctx.fillText(lbl, padL - 8, y);
    }

    // X-axis time ticks
    const totalDur = Number(spec.duration || st.data.metadata?.duration || 0);
    const xTicks = 6;
    ctx.textAlign = "center";
    ctx.textBaseline = "top";
    for (let i = 0; i <= xTicks; i++) {
      const frac = i / xTicks;
      const x = padL + pw * frac;
      ctx.strokeStyle = "rgba(255, 255, 255, 0.07)";
      ctx.beginPath();
      ctx.moveTo(Math.round(x) + 0.5, padT);
      ctx.lineTo(Math.round(x) + 0.5, padT + ph);
      ctx.stroke();

      ctx.fillStyle = "#94a3b8";
      let tLbl = fmtTime(totalDur * frac);
      if (st.data.is_sampled_segments) {
        const segLabels = ["20%", "35%", "50%", "62%", "75%", "88%", "Final"];
        tLbl = segLabels[i] || tLbl;
      }
      ctx.fillText(tLbl, x, padT + ph + 8);
    }

    // Plot border
    ctx.strokeStyle = "rgba(255, 255, 255, 0.16)";
    ctx.lineWidth = 1;
    ctx.strokeRect(padL + 0.5, padT + 0.5, pw - 1, ph - 1);

    // Cutoff reference line
    if (st.showCutoff && st.data.cutoff_hz > 0) {
      const cutFrac = Math.min(1, Math.max(0, st.data.cutoff_hz / maxF));
      const cutY = padT + ph * (1 - cutFrac);
      const col = getVerdictThemeColor(st.data.verdict_color);

      ctx.save();
      ctx.setLineDash([6, 4]);
      ctx.strokeStyle = col.bright;
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(padL, cutY);
      ctx.lineTo(padL + pw, cutY);
      ctx.stroke();
      ctx.setLineDash([]);

      // Pill label on top-right or right inside plot
      const tagTxt = `Cutoff: ${fmtKhz(st.data.cutoff_hz, 1)}`;
      ctx.font = "700 10.5px 'JetBrains Mono', monospace";
      const tw = ctx.measureText(tagTxt).width + 14;
      const th = 20;
      const tx = padL + pw - tw - 8;
      const ty = Math.max(padT + 4, Math.min(padT + ph - th - 4, cutY - th - 5));

      ctx.fillStyle = "rgba(7, 9, 15, 0.88)";
      ctx.strokeStyle = col.bright;
      ctx.lineWidth = 1;
      roundRectPath(ctx, tx, ty, tw, th, 6);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = col.bright;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(tagTxt, tx + tw / 2, ty + th / 2 + 0.5);
      ctx.restore();
    }

    // Right-side dB Legend Color Bar (-110 dB -> 0 dB)
    const barX = padL + pw + 14;
    const barW = 12;
    const lut = PALETTES[st.palette] || PALETTES.inferno;
    for (let py = 0; py < ph; py++) {
      const idx = Math.max(0, Math.min(255, Math.round((1 - py / Math.max(1, ph - 1)) * 255)));
      ctx.fillStyle = `rgb(${lut[idx * 3]},${lut[idx * 3 + 1]},${lut[idx * 3 + 2]})`;
      ctx.fillRect(barX, padT + py, barW, 1.5);
    }
    ctx.strokeStyle = "rgba(255, 255, 255, 0.18)";
    ctx.strokeRect(barX + 0.5, padT + 0.5, barW - 1, ph - 1);

    // dB scale labels
    const minDb = Number(spec.min_db ?? -110);
    const maxDb = Number(spec.max_db ?? 0);
    ctx.font = "600 9.5px 'JetBrains Mono', monospace";
    ctx.fillStyle = "#94a3b8";
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    for (const dbVal of [0, -25, -50, -75, -110]) {
      const f = (dbVal - minDb) / Math.max(1, maxDb - minDb);
      const y = padT + ph * (1 - f);
      ctx.fillText(`${dbVal}`, barX + barW + 5, y);
    }
    ctx.fillStyle = "#64748b";
    ctx.fillText("dBFS", barX + barW + 4, padT + ph + 12);

    // Interactive Hover Crosshair
    if (!isExport && st.hover) {
      const { x, y } = st.hover;
      if (x >= padL && x <= padL + pw && y >= padT && y <= padT + ph) {
        ctx.save();
        ctx.strokeStyle = "rgba(255, 255, 255, 0.58)";
        ctx.setLineDash([3, 3]);
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(x, padT);
        ctx.lineTo(x, padT + ph);
        ctx.moveTo(padL, y);
        ctx.lineTo(padL + pw, y);
        ctx.stroke();
        ctx.restore();

        const normX = (x - padL) / pw;
        const normY = 1 - (y - padT) / ph;
        const hoverFreq = normY * maxF;
        const hoverTime = normX * totalDur;

        // Sample dB from uint8 spectrogram matrix
        const colIdx = Math.max(0, Math.min(spec.width - 1, Math.floor(normX * spec.width)));
        const rowIdx = Math.max(0, Math.min(spec.height - 1, Math.floor(normY * spec.height)));
        const u8 = st.specBytes ? st.specBytes[rowIdx * spec.width + colIdx] : 0;
        const dbVal = minDb + (u8 / 255) * (maxDb - minDb);

        updateTooltip(
          x,
          y,
          W,
          H,
          st.data.is_sampled_segments
            ? `Poziție: ${Math.round(normX * 100)}% • ${fmtKhz(hoverFreq, 2)} • ${dbVal.toFixed(1)} dBFS`
            : `${fmtTime(hoverTime)} • ${fmtKhz(hoverFreq, 2)} • ${dbVal.toFixed(1)} dBFS`
        );
      } else {
        hideTooltip();
      }
    } else if (!isExport) {
      hideTooltip();
    }
  }

  function drawSpectrumCurveView(ctx, W, H, isExport) {
    const curve = st.data.spectrum_curve || {};
    const freqs = curve.freqs_hz || [];
    const avgDb = curve.avg_db || [];
    const peakDb = curve.peak_db || [];
    if (!freqs.length) return;

    const padL = 58;
    const padR = 26;
    const padT = 26;
    const padB = 36;
    const pw = Math.max(80, W - padL - padR);
    const ph = Math.max(80, H - padT - padB);

    if (!isExport) st.plotRect = { x: padL, y: padT, w: pw, h: ph };

    const maxF = Number(st.data.nyquist_hz || freqs[freqs.length - 1] || 22050);
    const minDb = -110;
    const maxDb = 0;

    const xOfFreq = (hz) => padL + (Math.min(maxF, Math.max(0, hz)) / maxF) * pw;
    const yOfDb = (db) => padT + (1 - (Math.min(maxDb, Math.max(minDb, db)) - minDb) / (maxDb - minDb)) * ph;

    // Background card inside plot
    ctx.fillStyle = "#060911";
    ctx.fillRect(padL, padT, pw, ph);

    // Horizontal dB grid
    ctx.font = "600 10px 'JetBrains Mono', monospace";
    ctx.textAlign = "right";
    ctx.textBaseline = "middle";
    for (const db of [0, -20, -40, -60, -80, -100, -110]) {
      const y = yOfDb(db);
      ctx.strokeStyle = "rgba(255, 255, 255, 0.07)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(padL, Math.round(y) + 0.5);
      ctx.lineTo(padL + pw, Math.round(y) + 0.5);
      ctx.stroke();

      ctx.fillStyle = "#94a3b8";
      ctx.fillText(`${db} dB`, padL - 8, y);
    }

    // Vertical frequency ticks
    const freqTicks = getFreqTicks(maxF);
    ctx.textAlign = "center";
    ctx.textBaseline = "top";
    for (const fk of freqTicks) {
      const x = xOfFreq(fk * 1000);
      ctx.strokeStyle = "rgba(255, 255, 255, 0.06)";
      ctx.beginPath();
      ctx.moveTo(Math.round(x) + 0.5, padT);
      ctx.lineTo(Math.round(x) + 0.5, padT + ph);
      ctx.stroke();

      ctx.fillStyle = "#94a3b8";
      ctx.fillText(`${Number.isInteger(fk) ? fk : fk.toFixed(1)}k`, x, padT + ph + 9);
    }

    // Vertical reference markers (16 kHz MP3 128k, 20 kHz MP3 320k, 22 kHz CD Lossless)
    const refMarkers = [
      { hz: 16000, label: "16 kHz (MP3 128k)", color: "rgba(244, 63, 94, 0.72)", yOff: 4 },
      { hz: 20000, label: "20 kHz (MP3 320k)", color: "rgba(245, 158, 11, 0.78)", yOff: 20 },
      { hz: 22000, label: "22 kHz (CD Lossless)", color: "rgba(16, 185, 129, 0.80)", yOff: 36 },
    ];
    ctx.save();
    for (const mk of refMarkers) {
      if (mk.hz > maxF + 100) continue;
      const rx = xOfFreq(mk.hz);
      ctx.setLineDash([4, 4]);
      ctx.strokeStyle = mk.color;
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      ctx.moveTo(rx, padT);
      ctx.lineTo(rx, padT + ph);
      ctx.stroke();
      ctx.setLineDash([]);

      ctx.font = "700 9.5px 'JetBrains Mono', monospace";
      const tw = ctx.measureText(mk.label).width;
      const alignRight = rx + tw + 10 > padL + pw;
      ctx.fillStyle = mk.color;
      ctx.textAlign = alignRight ? "right" : "left";
      ctx.textBaseline = "top";
      ctx.fillText(mk.label, alignRight ? rx - 5 : rx + 5, padT + mk.yOff);
    }
    ctx.restore();

    // Peak (P95) shaded area + trace
    const peakGrad = ctx.createLinearGradient(0, padT, 0, padT + ph);
    peakGrad.addColorStop(0, "rgba(56, 189, 248, 0.28)");
    peakGrad.addColorStop(1, "rgba(56, 189, 248, 0.02)");

    ctx.beginPath();
    ctx.moveTo(xOfFreq(freqs[0]), padT + ph);
    for (let i = 0; i < freqs.length; i++) {
      ctx.lineTo(xOfFreq(freqs[i]), yOfDb(peakDb[i]));
    }
    ctx.lineTo(xOfFreq(freqs[freqs.length - 1]), padT + ph);
    ctx.closePath();
    ctx.fillStyle = peakGrad;
    ctx.fill();

    ctx.beginPath();
    for (let i = 0; i < freqs.length; i++) {
      const px = xOfFreq(freqs[i]);
      const py = yOfDb(peakDb[i]);
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.strokeStyle = "rgba(56, 189, 248, 0.90)";
    ctx.lineWidth = 1.6;
    ctx.stroke();

    // Average PSD filled area + bold Emerald line
    const avgGrad = ctx.createLinearGradient(0, padT, 0, padT + ph);
    avgGrad.addColorStop(0, "rgba(16, 185, 129, 0.34)");
    avgGrad.addColorStop(1, "rgba(16, 185, 129, 0.02)");

    ctx.beginPath();
    ctx.moveTo(xOfFreq(freqs[0]), padT + ph);
    for (let i = 0; i < freqs.length; i++) {
      ctx.lineTo(xOfFreq(freqs[i]), yOfDb(avgDb[i]));
    }
    ctx.lineTo(xOfFreq(freqs[freqs.length - 1]), padT + ph);
    ctx.closePath();
    ctx.fillStyle = avgGrad;
    ctx.fill();

    ctx.beginPath();
    for (let i = 0; i < freqs.length; i++) {
      const px = xOfFreq(freqs[i]);
      const py = yOfDb(avgDb[i]);
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.strokeStyle = "#34d399";
    ctx.lineWidth = 2.2;
    ctx.stroke();

    // Detected cutoff highlight marker
    if (st.showCutoff && st.data.cutoff_hz > 0) {
      const cx = xOfFreq(st.data.cutoff_hz);
      const col = getVerdictThemeColor(st.data.verdict_color);
      ctx.save();
      ctx.strokeStyle = col.bright;
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.moveTo(cx, padT);
      ctx.lineTo(cx, padT + ph);
      ctx.stroke();

      const tag = `Cutoff ${fmtKhz(st.data.cutoff_hz, 1)}`;
      ctx.font = "700 10px 'JetBrains Mono', monospace";
      const tw = ctx.measureText(tag).width + 12;
      const tx = Math.max(padL + 4, Math.min(padL + pw - tw - 4, cx - tw / 2));
      ctx.fillStyle = "rgba(7, 9, 15, 0.92)";
      ctx.strokeStyle = col.bright;
      roundRectPath(ctx, tx, padT + ph - 24, tw, 19, 5);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = col.bright;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(tag, tx + tw / 2, padT + ph - 14);
      ctx.restore();
    }

    // Legend top-left inside plot
    ctx.save();
    ctx.font = "600 10px 'Inter', sans-serif";
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    const ly = padT - 13;
    ctx.fillStyle = "#38bdf8";
    ctx.fillRect(padL, ly - 2, 12, 3);
    ctx.fillStyle = "#cbd5e1";
    ctx.fillText("Vârf (P95 dB)", padL + 16, ly);

    ctx.fillStyle = "#34d399";
    ctx.fillRect(padL + 104, ly - 2, 12, 3);
    ctx.fillStyle = "#cbd5e1";
    ctx.fillText("Medie (Avg dB)", padL + 120, ly);
    ctx.restore();

    // Plot border
    ctx.strokeStyle = "rgba(255, 255, 255, 0.16)";
    ctx.lineWidth = 1;
    ctx.strokeRect(padL + 0.5, padT + 0.5, pw - 1, ph - 1);

    // Interactive Hover Crosshair
    if (!isExport && st.hover) {
      const { x, y } = st.hover;
      if (x >= padL && x <= padL + pw && y >= padT && y <= padT + ph) {
        const normX = (x - padL) / pw;
        const idx = Math.max(0, Math.min(freqs.length - 1, Math.round(normX * (freqs.length - 1))));
        const fx = xOfFreq(freqs[idx]);
        const pyPeak = yOfDb(peakDb[idx]);
        const pyAvg = yOfDb(avgDb[idx]);

        ctx.save();
        ctx.strokeStyle = "rgba(255, 255, 255, 0.48)";
        ctx.setLineDash([3, 3]);
        ctx.beginPath();
        ctx.moveTo(fx, padT);
        ctx.lineTo(fx, padT + ph);
        ctx.stroke();
        ctx.setLineDash([]);

        ctx.fillStyle = "#38bdf8";
        ctx.beginPath();
        ctx.arc(fx, pyPeak, 4, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = "#34d399";
        ctx.beginPath();
        ctx.arc(fx, pyAvg, 4, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();

        updateTooltip(
          x,
          y,
          W,
          H,
          `${fmtKhz(freqs[idx], 2)} • Vârf: ${peakDb[idx].toFixed(1)} dB • Medie: ${avgDb[idx].toFixed(1)} dB`
        );
      } else {
        hideTooltip();
      }
    } else if (!isExport) {
      hideTooltip();
    }
  }

  function roundRectPath(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  function updateTooltip(x, y, W, H, text) {
    const tip = $("tllaCanvasTooltip");
    if (!tip) return;
    tip.textContent = text;
    tip.hidden = false;
    const tipW = tip.offsetWidth || 200;
    const tipH = tip.offsetHeight || 28;
    const left = x + 14 + tipW > W ? Math.max(8, x - tipW - 14) : x + 14;
    const top = Math.max(8, Math.min(H - tipH - 8, y - tipH - 8));
    tip.style.left = `${left}px`;
    tip.style.top = `${top}px`;
  }

  function hideTooltip() {
    const tip = $("tllaCanvasTooltip");
    if (tip) tip.hidden = true;
  }

  /* -------------------- EXPORT HIGH-RES PNG -------------------- */
  function exportSpectrogramPng() {
    if (!st.data) return;
    const d = st.data;
    const meta = d.metadata || {};
    const m = d.metrics || {};
    const col = getVerdictThemeColor(d.verdict_color);

    const W = 1360;
    const H = 740;
    const headerH = 128;

    const exp = document.createElement("canvas");
    exp.width = W;
    exp.height = H;
    const ctx = exp.getContext("2d");

    // Obsidian background
    const bg = ctx.createLinearGradient(0, 0, W, H);
    bg.addColorStop(0, "#07090f");
    bg.addColorStop(1, "#0d1321");
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, W, H);

    // Subtle header divider
    ctx.fillStyle = "rgba(255,255,255,0.03)";
    ctx.fillRect(0, 0, W, headerH);
    ctx.strokeStyle = "rgba(255,255,255,0.10)";
    ctx.beginPath();
    ctx.moveTo(0, headerH + 0.5);
    ctx.lineTo(W, headerH + 0.5);
    ctx.stroke();

    // Brand kicker
    ctx.font = "800 12px 'JetBrains Mono', monospace";
    ctx.fillStyle = "#34d399";
    ctx.textAlign = "left";
    ctx.textBaseline = "top";
    ctx.fillText("NOXTRIX • TRUE LOSSLESS ANALYZER", 28, 18);

    // Track title / filename
    const titleStr = meta.artist ? `${meta.artist} — ${meta.title || meta.file_name}` : (meta.file_name || "Audio");
    ctx.font = "800 22px 'Inter', sans-serif";
    ctx.fillStyle = "#f8fafc";
    ctx.fillText(titleStr.slice(0, 74), 28, 40);

    // Technical summary line
    const declBits = m.bit_depth_declared ? `${m.bit_depth_declared}-bit` : "Lossy";
    const padTag = m.is_zero_padded_24bit ? " (Zero-Padded 16-bit)" : (m.bit_depth_real >= 24 ? ` (True ${m.bit_depth_real}-bit)` : "");
    const specLine = [
      `Cutoff: ${fmtKhz(d.cutoff_hz, 1)} / Nyquist ${fmtKhz(d.nyquist_hz, 2)}`,
      `${meta.container || ""} (${meta.codec_label || ""})`,
      `${fmtSampleRate(meta.sample_rate)} • ${declBits}${padTag}`,
      `${meta.bit_rate_kbps || "--"} kbps • ${meta.file_size_mb ?? "--"} MB`,
      `DR ${Number(m.dynamic_range_db || 0).toFixed(1)} dB`,
      `Peak ${Number(m.peak_dbfs ?? -120).toFixed(1)} dBFS`,
    ].join("   |   ");
    ctx.font = "500 13px 'JetBrains Mono', monospace";
    ctx.fillStyle = "#94a3b8";
    ctx.fillText(specLine, 28, 76);

    // Estimated source line
    ctx.font = "500 12.5px 'Inter', sans-serif";
    ctx.fillStyle = "#cbd5e1";
    ctx.fillText(d.estimated_source || d.explanation || "", 28, 100);

    // Verdict badge (top-right)
    const badgeTxt = `${d.verdict_label || d.verdict}  •  ${d.confidence || 90}%`;
    ctx.font = "800 14px 'JetBrains Mono', monospace";
    const bw = ctx.measureText(badgeTxt).width + 32;
    const bh = 36;
    const bx = W - bw - 28;
    const by = 22;
    ctx.fillStyle = col.soft;
    ctx.strokeStyle = col.bright;
    ctx.lineWidth = 1.6;
    roundRectPath(ctx, bx, by, bw, bh, 10);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = col.bright;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(badgeTxt, bx + bw / 2, by + bh / 2 + 0.5);

    // Render chart into lower section
    renderCanvas(exp, { width: W, height: H, topOffset: headerH + 8 });

    // Trigger PNG download
    const cleanStem = String(meta.file_name || meta.title || "track")
      .replace(/\.[^.]+$/, "")
      .replace(/[<>:"/\\|?*]+/g, "")
      .trim()
      .slice(0, 80) || "spectrogram";
    const suffix = st.activeTab === "curve" ? "SpectrumCurve" : "Spectrogram";
    const a = document.createElement("a");
    a.href = exp.toDataURL("image/png");
    a.download = `Aura_${suffix}_${cleanStem}.png`;
    document.body.appendChild(a);
    a.click();
    a.remove();

    if (typeof window.showToast === "function") {
      window.showToast(`Spectrogramă salvată: Aura_${suffix}_${cleanStem}.png`);
    }
  }

  /* -------------------- EVENT BINDINGS -------------------- */
  function ensureInit() {
    if (st.initialized) return;
    st.initialized = true;

    const modal = $("losslessAnalyzerModal");
    if (!modal) return;

    // Close controls
    if ($("btnCloseLosslessModal")) $("btnCloseLosslessModal").onclick = closeModal;
    modal.addEventListener("click", (e) => {
      if (e.target === modal) closeModal();
    });

    // Tabs (Spectrogram vs Spectrum Curve)
    document.querySelectorAll("#tllaVizTabs .tlla-vtab").forEach((btn) => {
      btn.addEventListener("click", () => {
        st.activeTab = btn.dataset.tllatab || "spectrogram";
        st.hover = null;
        syncVizControls();
        renderCanvas();
      });
    });

    // Palette Switcher
    document.querySelectorAll("#tllaPaletteBtns .tlla-pal-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        st.palette = btn.dataset.pal || "inferno";
        syncVizControls();
        renderCanvas();
      });
    });

    // Cutoff Toggle
    const chkCut = $("chkTllaCutoffLine");
    if (chkCut) {
      chkCut.checked = st.showCutoff;
      chkCut.addEventListener("change", () => {
        st.showCutoff = Boolean(chkCut.checked);
        renderCanvas();
      });
    }

    // Canvas Interactive Hover
    const canvas = $("tllaCanvas");
    if (canvas) {
      canvas.addEventListener("mousemove", (e) => {
        if (!st.data) return;
        const rect = canvas.getBoundingClientRect();
        st.hover = { x: e.clientX - rect.left, y: e.clientY - rect.top };
        renderCanvas();
      });
      canvas.addEventListener("mouseleave", () => {
        if (!st.hover) return;
        st.hover = null;
        hideTooltip();
        renderCanvas();
      });
    }

    // Re-render smoothly on window resize while open
    window.addEventListener("resize", () => {
      if (isOpen() && st.data) renderCanvas();
    });

    // File Input + Pick Buttons
    const fileInp = $("tllaFileInput");
    const triggerFilePick = () => {
      if (isWebOnlyWithoutBridge()) {
        showState("web_notice");
        return;
      }
      if (fileInp) {
        fileInp.value = "";
        fileInp.click();
      }
    };
    if (fileInp) {
      fileInp.addEventListener("change", () => {
        if (fileInp.files && fileInp.files.length > 0) {
          analyzeFile(fileInp.files[0]);
        }
      });
    }
    if ($("btnTllaPickFile")) $("btnTllaPickFile").onclick = triggerFilePick;
    if ($("btnTllaDropPick")) $("btnTllaDropPick").onclick = triggerFilePick;
    if ($("btnTllaErrorRetry")) $("btnTllaErrorRetry").onclick = triggerFilePick;

    // Export PNG
    if ($("btnTllaExportPng")) $("btnTllaExportPng").onclick = exportSpectrogramPng;

    // Modal-level Drag & Drop
    const winEl = modal.querySelector(".tlla-modal-win");
    const dropCard = $("tllaDropState");
    const setDragActive = (on) => {
      if (winEl) winEl.classList.toggle("drag-over", on);
      if (dropCard) dropCard.classList.toggle("drag-over", on);
    };
    modal.addEventListener("dragover", (e) => {
      if (e.dataTransfer && Array.from(e.dataTransfer.types || []).includes("Files")) {
        e.preventDefault();
        e.stopPropagation();
        setDragActive(true);
      }
    });
    modal.addEventListener("dragleave", (e) => {
      if (e.target === modal) setDragActive(false);
    });
    modal.addEventListener("drop", (e) => {
      setDragActive(false);
      if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files.length > 0) {
        e.preventDefault();
        e.stopPropagation();
        analyzeFile(e.dataTransfer.files[0]);
      }
    });
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", ensureInit);
  } else {
    ensureInit();
  }

  window.AuraLosslessAnalyzer = {
    openEmpty,
    analyzePath,
    analyzeFile,
    close: closeModal,
    isOpen,
  };
})();
