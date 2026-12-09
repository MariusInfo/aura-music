/* AURA MUSIC — Hybrid GitHub Pages & Desktop Bridge Engine
 * - Inside Aura Music.exe (127.0.0.1 / localhost): 100% passthrough to Python FastAPI + FFmpeg + GPU ONNX.
 * - On GitHub Pages (*.github.io):
 *     1) Automatically bridges to http://127.0.0.1:8765 if Aura Music Desktop is running on the user's PC!
 *     2) Otherwise runs a full 100% In-Browser WebAudio Studio Engine (Search, Link Metadata, Synced Karaoke Lyrics,
 *        Live 9-Stage FX Preview, Music Player with Local Files/Folders, OfflineAudioContext WAV/MP3 Export, and Stereo Stem Splitter)!
 */
(function () {
  const isLocalNative =
    location.hostname === "127.0.0.1" ||
    location.hostname === "localhost" ||
    location.protocol === "file:";

  if (isLocalNative) return; // Native Desktop FastAPI mode — zero interception

  let bridgedBackendBase = ""; // e.g. "http://127.0.0.1:8765" if desktop backend detected
  const nativeFetch = window.fetch.bind(window);
  const wsSubscribers = new Set();

  // Virtual File System for Browser Mode (maps virtual path "webfile://..." -> { file, blobUrl, meta, peaks, audioBuffer })
  const webFiles = new Map();
  const LS_SETTINGS = "aura_web_settings_v1";
  const LS_HISTORY = "aura_web_history_v1";
  const LS_PRESETS = "aura_web_presets_v1";

  function emitWs(payload) {
    wsSubscribers.forEach((cb) => {
      try { cb(payload); } catch (_) {}
    });
  }

  function loadJsonLS(key, fallback) {
    try {
      const v = localStorage.getItem(key);
      return v ? JSON.parse(v) : fallback;
    } catch (_) {
      return fallback;
    }
  }
  function saveJsonLS(key, val) {
    try { localStorage.setItem(key, JSON.stringify(val)); } catch (_) {}
  }

  function getWebSettings() {
    return {
      output_dir: "Browser Downloads",
      save_artwork_file: false,
      embed_lyrics: true,
      save_lrc_file: false,
      square_cover_for_audio: true,
      default_mode: "audio",
      default_audio_format: "mp3",
      default_audio_quality: "320",
      default_video_format: "mp4",
      default_video_quality: "1080",
      sample_rate: "auto",
      channels: "2",
      fps_limit: "60",
      video_audio_bitrate: "256",
      loudnorm: false,
      subfolder_mode: "flat",
      filename_template: "artist_title",
      generate_m3u: false,
      cookies_browser: "none",
      subtitles_mode: "none",
      has_cookies_file: false,
      ...loadJsonLS(LS_SETTINGS, {}),
    };
  }

  function syncWebSidebarUI() {
    const ed = document.querySelector(".brand-edition");
    const dlCard = document.getElementById("webDesktopAppCard");
    const folderCard = document.getElementById("folderCard");
    if (bridgedBackendBase) {
      if (ed) ed.textContent = "WEB • DESKTOP LINKED";
      if (dlCard) dlCard.hidden = true;
      if (folderCard) folderCard.hidden = false;
    } else {
      if (ed) ed.textContent = "WEB STUDIO • PAGES";
      if (dlCard) dlCard.hidden = false;
      if (folderCard) folderCard.hidden = true;
    }
  }

  let desktopWsConnected = false;
  function connectBridgedWebSocket() {
    if (!bridgedBackendBase || desktopWsConnected) return;
    desktopWsConnected = true;
    const wsUrl = bridgedBackendBase.replace(/^http/, "ws") + "/ws";
    const ws = new WebSocket(wsUrl);
    ws.onmessage = (e) => {
      try { emitWs(JSON.parse(e.data)); } catch (_) {}
    };
    ws.onclose = () => {
      desktopWsConnected = false;
      bridgedBackendBase = "";
      syncWebSidebarUI();
    };
  }

  async function tryProbeLocalDesktop() {
    if (bridgedBackendBase) return true;
    const candidate = localStorage.getItem("aura_backend_url") || "http://127.0.0.1:8765";
    try {
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), 850);
      const r = await nativeFetch(`${candidate}/api/health`, { signal: ctrl.signal });
      clearTimeout(t);
      if (r.ok) {
        bridgedBackendBase = candidate.replace(/\/+$/, "");
        syncWebSidebarUI();
        connectBridgedWebSocket();
        return true;
      }
    } catch (_) {}
    syncWebSidebarUI();
    return false;
  }

  // Probe local desktop backend on startup & re-probe cleanly if user launches Aura Music.exe later
  const probePromise = tryProbeLocalDesktop();
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", syncWebSidebarUI);
  } else {
    syncWebSidebarUI();
  }
  setInterval(() => {
    if (!bridgedBackendBase && document.visibilityState === "visible") {
      tryProbeLocalDesktop();
    }
  }, 5000);

  /* ---------- Media & Image URL Resolvers for GitHub Pages ---------- */
  window.AURA_RESOLVE_IMG_URL = function (url, fallbackSvg) {
    if (!url) return fallbackSvg;
    if (url.startsWith("data:") || url.startsWith("blob:")) return url;
    if (bridgedBackendBase) {
      if (url.startsWith("/api/")) return `${bridgedBackendBase}${url}`;
      return `${bridgedBackendBase}/api/proxy-image?url=${encodeURIComponent(url)}`;
    }
    if (url.startsWith("webfile://")) {
      const entry = webFiles.get(url);
      return (entry && entry.coverUrl) ? entry.coverUrl : fallbackSvg;
    }
    if (url.startsWith("/api/")) return fallbackSvg;
    return url;
  };

  window.AURA_RESOLVE_STREAM_URL = function (pathOrUrl) {
    if (!pathOrUrl) return "";
    if (pathOrUrl.startsWith("blob:") || pathOrUrl.startsWith("data:")) return pathOrUrl;
    if (bridgedBackendBase) {
      if (pathOrUrl.startsWith("/api/")) return `${bridgedBackendBase}${pathOrUrl}`;
      return `${bridgedBackendBase}/api/stream?path=${encodeURIComponent(pathOrUrl)}`;
    }
    if (webFiles.has(pathOrUrl)) return webFiles.get(pathOrUrl).blobUrl;
    if (pathOrUrl.startsWith("http")) return pathOrUrl;
    return pathOrUrl;
  };

  window.AURA_BUILD_PREVIEW_URL = function (mediaObj) {
    if (bridgedBackendBase) {
      const params = new URLSearchParams({
        url: mediaObj.source_url,
        platform: mediaObj.platform || "youtube",
        artist: mediaObj.artist || "",
        title: mediaObj.title || "",
        duration: String(mediaObj.duration || 0),
        isrc: mediaObj.isrc || "",
      });
      return `${bridgedBackendBase}/api/preview-stream?${params.toString()}`;
    }
    if (mediaObj.local_path && webFiles.has(mediaObj.local_path)) {
      return webFiles.get(mediaObj.local_path).blobUrl;
    }
    return mediaObj.preview_url || "";
  };

  window.AURA_IS_WEB_ONLY = function () {
    return !bridgedBackendBase;
  };

  window.AURA_CREATE_WS = function (onMessage) {
    wsSubscribers.add(onMessage);
    probePromise.then(() => {
      if (bridgedBackendBase) {
        connectBridgedWebSocket();
      } else {
        setTimeout(() => onMessage({ type: "snapshot", jobs: [], stem_jobs: [] }), 60);
      }
    });
    return true;
  };

  /* ---------- Procedural WAV Synthesis (Reverb IR + Lo-Fi Vinyl Loop) ---------- */
  function encodeFloatStereoToWavBytes(left, right, sr) {
    const n = left.length;
    const buf = new ArrayBuffer(44 + n * 4);
    const v = new DataView(buf);
    const writeStr = (off, s) => { for (let i = 0; i < s.length; i++) v.setUint8(off + i, s.charCodeAt(i)); };
    writeStr(0, "RIFF");
    v.setUint32(4, 36 + n * 4, true);
    writeStr(8, "WAVE");
    writeStr(12, "fmt ");
    v.setUint32(16, 16, true);
    v.setUint16(20, 1, true);
    v.setUint16(22, 2, true);
    v.setUint32(24, sr, true);
    v.setUint32(28, sr * 4, true);
    v.setUint16(32, 4, true);
    v.setUint16(34, 16, true);
    writeStr(36, "data");
    v.setUint32(40, n * 4, true);
    let offset = 44;
    for (let i = 0; i < n; i++) {
      const sl = Math.max(-1, Math.min(1, left[i]));
      const srVal = Math.max(-1, Math.min(1, right[i]));
      v.setInt16(offset, sl < 0 ? sl * 32768 : sl * 32767, true);
      v.setInt16(offset + 2, srVal < 0 ? srVal * 32768 : srVal * 32767, true);
      offset += 4;
    }
    return buf;
  }

  let cachedIrWav = null;
  function getProceduralIrWav() {
    if (cachedIrWav) return cachedIrWav;
    const sr = 48000, dur = 2.4, n = Math.floor(sr * dur);
    const L = new Float32Array(n), R = new Float32Array(n);
    const pre = Math.floor(0.018 * sr);
    let lpL = 0, lpR = 0, seed = 42;
    const rand = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return (seed / 2147483648) - 1; };
    for (let i = pre; i < n; i++) {
      const t = (i - pre) / sr;
      const bloom = Math.min(1, (i - pre) / (0.025 * sr));
      const env = bloom * (0.68 * Math.exp(-t * 2.35) + 0.32 * Math.exp(-t * 1.15));
      const alpha = Math.max(0.14, 0.62 * Math.exp(-t * 0.65));
      lpL += alpha * (rand() - lpL);
      lpR += alpha * (rand() - lpR);
      L[i] = lpL * env * 0.42;
      R[i] = lpR * env * 0.42;
    }
    cachedIrWav = encodeFloatStereoToWavBytes(L, R, sr);
    return cachedIrWav;
  }

  let cachedVinylWav = null;
  function getProceduralVinylWav() {
    if (cachedVinylWav) return cachedVinylWav;
    const sr = 48000, dur = 5.0, n = Math.floor(sr * dur);
    const L = new Float32Array(n), R = new Float32Array(n);
    let lpL = 0, lpR = 0, popL = 0, popR = 0, seed = 108;
    const rand01 = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
    for (let i = 0; i < n; i++) {
      lpL += 0.18 * ((rand01() * 2 - 1) * 0.032 - lpL);
      lpR += 0.18 * ((rand01() * 2 - 1) * 0.032 - lpR);
      const r = rand01();
      if (r < 0.00045) {
        const amp = (0.18 + rand01() * 0.38) * (rand01() > 0.5 ? 1 : -1);
        popL += amp * 0.6; popR += amp * 0.4;
      }
      popL *= 0.86; popR *= 0.86;
      L[i] = lpL + popL; R[i] = lpR + popR;
    }
    cachedVinylWav = encodeFloatStereoToWavBytes(L, R, sr);
    return cachedVinylWav;
  }

  /* ---------- Browser Local File Picker & Waveform Decoder ---------- */
  let decodeCtx = null;
  async function decodeAndStageBrowserFile(file) {
    const vPath = `webfile://${Date.now()}_${Math.random().toString(36).slice(2, 7)}_${file.name}`;
    const blobUrl = URL.createObjectURL(file);
    const isVideo = /\.(mp4|mkv|webm|mov|avi)$/i.test(file.name) || (file.type || "").startsWith("video/");
    const stem = file.name.replace(/\.[^.]+$/, "");
    let artist = "", title = stem;
    if (stem.includes(" - ")) {
      const parts = stem.split(" - ");
      artist = parts[0].trim();
      title = parts.slice(1).join(" - ").trim();
    }

    let duration = 0;
    let peaks = Array.from({ length: 180 }, (_, i) => 0.16 + Math.abs(Math.sin(i * 0.13)) * 0.45);
    let audioBuffer = null;

    try {
      if (!decodeCtx) decodeCtx = new (window.AudioContext || window.webkitAudioContext)();
      const arr = await file.arrayBuffer();
      audioBuffer = await decodeCtx.decodeAudioData(arr.slice(0));
      duration = Math.round(audioBuffer.duration);
      const ch = audioBuffer.getChannelData(0);
      const numBars = 180;
      const step = Math.max(1, Math.floor(ch.length / numBars));
      const rawPeaks = [];
      let maxPk = 0.001;
      for (let i = 0; i < numBars; i++) {
        let pk = 0;
        const end = Math.min(ch.length, (i + 1) * step);
        for (let j = i * step; j < end; j += 8) {
          const a = Math.abs(ch[j]);
          if (a > pk) pk = a;
        }
        rawPeaks.push(pk);
        if (pk > maxPk) maxPk = pk;
      }
      peaks = rawPeaks.map((p) => Number(Math.max(0.06, Math.min(1, Math.pow(p / maxPk, 0.82))).toFixed(3)));
    } catch (_) {}

    const record = {
      path: vPath,
      file,
      blobUrl,
      audioBuffer,
      file_name: file.name,
      title,
      artist,
      album: "Local Web",
      duration,
      peaks,
      is_video: isVideo,
      format: (file.name.split(".").pop() || "AUDIO").toUpperCase(),
      file_size_mb: Number((file.size / (1024 * 1024)).toFixed(2)),
      coverUrl: "",
    };
    webFiles.set(vPath, record);
    return record;
  }

  function pickFilesViaDialog({ multiple = true, directory = false } = {}) {
    return new Promise((resolve) => {
      const inp = document.createElement("input");
      inp.type = "file";
      inp.multiple = multiple;
      if (directory) inp.webkitdirectory = true;
      else inp.accept = "audio/*,video/*,.mp3,.flac,.wav,.m4a,.ogg,.opus,.mp4,.mkv,.webm";
      inp.onchange = () => resolve(Array.from(inp.files || []));
      inp.oncancel = () => resolve([]);
      inp.click();
    });
  }

  /* ---------- OfflineAudioContext DSP Renderer + MP3 (lamejs) / WAV Encoder ---------- */
  async function renderAudioBufferWithFx(srcBuf, fx, format = "mp3", bitrateKbps = 320) {
    const speed = Math.max(0.5, Math.min(2.0, Number(fx?.speed || 1.0)));
    const sr = 44100;
    const outFrames = Math.max(4096, Math.ceil((srcBuf.duration / speed) * sr));
    const offCtx = new OfflineAudioContext(2, outFrames, sr);

    const src = offCtx.createBufferSource();
    src.buffer = srcBuf;
    let rate = speed;
    if (fx?.pitch_enabled && Math.abs(fx?.pitch_semitones || 0) >= 0.1) {
      rate = speed * Math.pow(2, Number(fx.pitch_semitones) / 12);
    }
    src.playbackRate.value = rate;

    let node = src;
    const eqFreqs = [60, 250, 1000, 4000, 12000];
    const bands = Array.isArray(fx?.eq_bands) ? fx.eq_bands : [0, 0, 0, 0, 0];
    eqFreqs.forEach((fq, idx) => {
      const g = Number(bands[idx] || 0);
      if (Math.abs(g) >= 0.2) {
        const eq = offCtx.createBiquadFilter();
        eq.type = "peaking"; eq.frequency.value = fq; eq.Q.value = 1.1; eq.gain.value = g;
        node.connect(eq); node = eq;
      }
    });

    if ((fx?.bass_boost || 0) >= 0.5) {
      const bs = offCtx.createBiquadFilter();
      bs.type = "lowshelf"; bs.frequency.value = 85; bs.gain.value = (fx.bass_boost / 100) * 14.0;
      node.connect(bs); node = bs;
    }

    if ((fx?.muffled || 0) >= 1) {
      const lp = offCtx.createBiquadFilter();
      lp.type = "lowpass";
      lp.frequency.value = 18000 * Math.pow(260 / 18000, fx.muffled / 100);
      lp.Q.value = 1.25;
      node.connect(lp); node = lp;
    }

    if ((fx?.pan_8d || 0) >= 1) {
      const panner = offCtx.createStereoPanner();
      const lfo = offCtx.createOscillator();
      const lfoGain = offCtx.createGain();
      lfo.frequency.value = fx.pan_8d_speed || 0.14;
      lfoGain.gain.value = fx.pan_8d / 100;
      lfo.connect(lfoGain); lfoGain.connect(panner.pan);
      lfo.start(0);
      node.connect(panner); node = panner;
    }

    const postRev = offCtx.createGain();
    const rev = Number(fx?.reverb || 0);
    if (rev >= 0.5) {
      const dryG = offCtx.createGain();
      const wetG = offCtx.createGain();
      dryG.gain.value = 1.0 - (rev / 100) * 0.26;
      wetG.gain.value = (rev / 100) * 0.72;
      const conv = offCtx.createConvolver();
      conv.buffer = await offCtx.decodeAudioData(getProceduralIrWav().slice(0));
      node.connect(dryG); dryG.connect(postRev);
      node.connect(conv); conv.connect(wetG); wetG.connect(postRev);
    } else {
      node.connect(postRev);
    }

    if ((fx?.vinyl_crackle || 0) >= 1) {
      const vBuf = await offCtx.decodeAudioData(getProceduralVinylWav().slice(0));
      const vSrc = offCtx.createBufferSource();
      vSrc.buffer = vBuf; vSrc.loop = true;
      const vG = offCtx.createGain();
      vG.gain.value = (fx.vinyl_crackle / 100) * 0.5;
      vSrc.connect(vG); vG.connect(postRev);
      vSrc.start(0);
    }

    const volG = offCtx.createGain();
    volG.gain.value = Number(fx?.volume ?? 100) / 100;
    postRev.connect(volG);

    const lim = offCtx.createDynamicsCompressor();
    lim.threshold.value = -1.5; lim.ratio.value = 18;
    volG.connect(lim); lim.connect(offCtx.destination);

    src.start(0);
    const rendered = await offCtx.startRendering();
    const L = rendered.getChannelData(0);
    const R = rendered.numberOfChannels > 1 ? rendered.getChannelData(1) : L;

    if (format === "mp3" && window.lamejs) {
      const kbps = parseInt(bitrateKbps, 10) || 320;
      const enc = new window.lamejs.Mp3Encoder(2, sr, kbps);
      const blk = 1152;
      const l16 = new Int16Array(L.length);
      const r16 = new Int16Array(R.length);
      for (let i = 0; i < L.length; i++) {
        const sl = Math.max(-1, Math.min(1, L[i]));
        const srV = Math.max(-1, Math.min(1, R[i]));
        l16[i] = sl < 0 ? sl * 32768 : sl * 32767;
        r16[i] = srV < 0 ? srV * 32768 : srV * 32767;
      }
      const mp3Parts = [];
      for (let i = 0; i < l16.length; i += blk) {
        const b = enc.encodeBuffer(l16.subarray(i, i + blk), r16.subarray(i, i + blk));
        if (b.length > 0) mp3Parts.push(b);
      }
      const tail = enc.flush();
      if (tail.length > 0) mp3Parts.push(tail);
      return { blob: new Blob(mp3Parts, { type: "audio/mpeg" }), ext: "mp3", duration: Math.round(rendered.duration) };
    }

    const wavBytes = encodeFloatStereoToWavBytes(L, R, sr);
    return { blob: new Blob([wavBytes], { type: "audio/wav" }), ext: "wav", duration: Math.round(rendered.duration) };
  }

  function triggerBrowserDownload(blob, filename) {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => a.remove(), 1000);
  }

  /* ---------- CORS-Safe Online Search, Link Metadata & Synced Lyrics ---------- */
  async function fetchLyricsWeb(artist, title) {
    try {
      const p = new URLSearchParams({ track_name: title, artist_name: artist });
      const r = await nativeFetch(`https://lrclib.net/api/search?${p.toString()}`);
      if (r.ok) {
        const arr = await r.json();
        if (Array.isArray(arr) && arr.length) {
          return { plain: arr[0].plainLyrics || "", synced: arr[0].syncedLyrics || "" };
        }
      }
    } catch (_) {}
    return { plain: "", synced: "" };
  }

  async function searchItunesSongs(query, limit = 10) {
    const r = await nativeFetch(`https://itunes.apple.com/search?term=${encodeURIComponent(query)}&entity=song&limit=${limit}`);
    const d = await r.json();
    return (d.results || []).map((it) => ({
      id: String(it.trackId),
      url: it.trackViewUrl || `https://music.apple.com/track/${it.trackId}`,
      title: `${it.artistName} - ${it.trackName}`,
      channel: `${it.artistName} • ${it.collectionName || "Single"}`,
      duration: Math.round((it.trackTimeMillis || 0) / 1000),
      thumbnail: (it.artworkUrl100 || "").replace("100x100bb", "600x600bb"),
      preview_url: it.previewUrl || "",
      _itunes: it,
    }));
  }

  async function analyzeUrlInBrowser(rawQuery) {
    const q = rawQuery.trim();
    const isUrl = /^(https?:\/\/|spotify:)/i.test(q);
    if (!isUrl) {
      const results = await searchItunesSongs(q, 12);
      return { type: "search", query: q, results };
    }

    let searchHint = "";
    let platform = "youtube";
    let oembedThumb = "";
    let rawTitle = "";

    if (q.includes("music.apple.com") || q.includes("itunes.apple.com")) {
      platform = "apple_music";
      const m = q.match(/[?&]i=(\d+)/) || q.match(/\/(\d{6,})/);
      if (m) {
        const lr = await nativeFetch(`https://itunes.apple.com/lookup?id=${m[1]}&entity=song`);
        const ld = await lr.json();
        const tr = (ld.results || []).find((x) => x.wrapperType === "track") || (ld.results || [])[0];
        if (tr && tr.trackName) {
          const artHd = (tr.artworkUrl100 || "").replace("100x100bb", "1000x1000bb");
          const lyr = await fetchLyricsWeb(tr.artistName || "", tr.trackName);
          return {
            type: "media",
            data: {
              platform: "apple_music",
              content_type: "track",
              id: String(tr.trackId),
              source_url: q,
              title: tr.trackName,
              artist: tr.artistName || "",
              album: tr.collectionName || "",
              year: (tr.releaseDate || "").slice(0, 4),
              genre: tr.primaryGenreName || "Music",
              track_number: String(tr.trackNumber || 1),
              duration: Math.round((tr.trackTimeMillis || 0) / 1000),
              thumbnail: artHd,
              cover_square: artHd,
              cover_wide: artHd,
              preview_url: tr.previewUrl || "",
              lyrics_plain: lyr.plain,
              lyrics_synced: lyr.synced,
              video_qualities: [],
              audio_only: true,
              music_enriched: true,
              tracks: [],
            },
          };
        }
      }
    }

    if (q.includes("spotify.com") || q.startsWith("spotify:")) {
      platform = "spotify";
      try {
        const oe = await nativeFetch(`https://open.spotify.com/oembed?url=${encodeURIComponent(q)}`);
        if (oe.ok) {
          const od = await oe.json();
          rawTitle = od.title || "";
          oembedThumb = od.thumbnail_url || "";
          searchHint = rawTitle;
        }
      } catch (_) {}
    } else {
      if (q.includes("soundcloud.com")) platform = "soundcloud";
      else if (q.includes("tiktok.com")) platform = "tiktok";
      else if (q.includes("deezer.com")) platform = "deezer";
      try {
        const ne = await nativeFetch(`https://noembed.com/embed?url=${encodeURIComponent(q)}`);
        if (ne.ok) {
          const nd = await ne.json();
          rawTitle = nd.title || "";
          const author = (nd.author_name || "").replace(/\s*-\s*Topic$/i, "").replace(/VEVO$/i, "");
          oembedThumb = nd.thumbnail_url || "";
          searchHint = rawTitle.includes(" - ") ? rawTitle : `${author} ${rawTitle}`;
        }
      } catch (_) {}
    }

    searchHint = searchHint.replace(/\(official.*?\)|\[official.*?\]/gi, "").trim();
    let bestItunes = null;
    if (searchHint) {
      const hits = await searchItunesSongs(searchHint, 3);
      if (hits.length) bestItunes = hits[0]._itunes;
    }

    const title = bestItunes ? bestItunes.trackName : (rawTitle.split(" - ")[1] || rawTitle || "Online Media");
    const artist = bestItunes ? bestItunes.artistName : (rawTitle.split(" - ")[0] || "Artist");
    const coverSq = bestItunes ? (bestItunes.artworkUrl100 || "").replace("100x100bb", "1000x1000bb") : oembedThumb;
    const dur = bestItunes ? Math.round((bestItunes.trackTimeMillis || 180000) / 1000) : 180;
    const lyr = await fetchLyricsWeb(artist, title);

    return {
      type: "media",
      data: {
        platform,
        content_type: "track",
        id: String(Date.now()),
        source_url: q,
        title,
        artist,
        album: bestItunes ? (bestItunes.collectionName || "") : "",
        year: bestItunes ? (bestItunes.releaseDate || "").slice(0, 4) : "",
        genre: bestItunes ? (bestItunes.primaryGenreName || "Music") : "Music",
        track_number: "1",
        duration: dur,
        thumbnail: oembedThumb || coverSq,
        cover_square: coverSq || oembedThumb,
        cover_wide: oembedThumb || coverSq,
        preview_url: bestItunes ? (bestItunes.previewUrl || "") : "",
        lyrics_plain: lyr.plain,
        lyrics_synced: lyr.synced,
        video_qualities: [],
        audio_only: true,
        music_enriched: Boolean(bestItunes),
        tracks: [],
      },
    };
  }

  /* ---------- Fetch Interceptor for /api/* ---------- */
  function jsonResp(obj, status = 200) {
    return new Response(JSON.stringify(obj), {
      status,
      headers: { "Content-Type": "application/json" },
    });
  }

  window.fetch = async function (input, init = {}) {
    const rawUrl = typeof input === "string" ? input : input.url;
    if (!rawUrl.startsWith("/api/")) {
      return nativeFetch(input, init);
    }

    await probePromise;
    if (bridgedBackendBase) {
      return nativeFetch(`${bridgedBackendBase}${rawUrl}`, init);
    }

    const u = new URL(rawUrl, location.origin);
    const path = u.pathname;
    const method = (init.method || "GET").toUpperCase();
    const bodyObj = init.body && typeof init.body === "string" ? JSON.parse(init.body) : null;

    if (path === "/api/health") {
      return jsonResp({ ok: true, settings: getWebSettings(), ai_device: "WebAudio DSP (Browser)" });
    }
    if (path === "/api/settings") {
      if (method === "POST" && bodyObj) {
        const merged = { ...getWebSettings(), ...bodyObj };
        saveJsonLS(LS_SETTINGS, merged);
        return jsonResp(merged);
      }
      return jsonResp(getWebSettings());
    }
    if (path === "/api/fx/reverb-ir") {
      return new Response(getProceduralIrWav(), { headers: { "Content-Type": "audio/wav" } });
    }
    if (path === "/api/fx/vinyl-loop") {
      return new Response(getProceduralVinylWav(), { headers: { "Content-Type": "audio/wav" } });
    }
    if (path === "/api/fx/presets") {
      const list = loadJsonLS(LS_PRESETS, []);
      if (method === "POST" && bodyObj) {
        const id = "wp_" + Date.now();
        const next = list.filter((x) => x.name.toLowerCase() !== bodyObj.name.toLowerCase());
        next.push({ id, name: bodyObj.name, fx: { ...bodyObj.fx, preset: id } });
        saveJsonLS(LS_PRESETS, next);
        return jsonResp({ presets: next });
      }
      return jsonResp({ presets: list });
    }
    if (path.startsWith("/api/fx/presets/") && method === "DELETE") {
      const pid = path.split("/").pop();
      const next = loadJsonLS(LS_PRESETS, []).filter((x) => x.id !== pid);
      saveJsonLS(LS_PRESETS, next);
      return jsonResp({ presets: next });
    }
    if (path === "/api/analyze" && bodyObj) {
      try {
        const res = await analyzeUrlInBrowser(bodyObj.query || "");
        return jsonResp(res);
      } catch (e) {
        return jsonResp({ detail: e.message || "Eroare la analiză în modul Web." }, 400);
      }
    }
    if (path === "/api/local/pick-for-studio") {
      const files = await pickFilesViaDialog({ multiple: false });
      if (!files.length) return jsonResp({ item: null });
      const rec = await decodeAndStageBrowserFile(files[0]);
      return jsonResp({
        item: {
          platform: "local",
          content_type: rec.is_video ? "video" : "track",
          id: rec.file_name,
          source_url: rec.path,
          local_path: rec.path,
          title: rec.title,
          artist: rec.artist || "Fișier Local",
          album: rec.album,
          duration: rec.duration,
          thumbnail: "",
          cover_square: "",
          cover_wide: "",
          preview_url: rec.blobUrl,
          audio_only: !rec.is_video,
          video_qualities: [],
          tracks: [],
        },
      });
    }
    if (path === "/api/local/stage-upload" && init.body instanceof FormData) {
      const files = init.body.getAll("files");
      const items = [];
      for (const f of files) {
        const rec = await decodeAndStageBrowserFile(f);
        items.push({
          platform: "local",
          content_type: rec.is_video ? "video" : "track",
          id: rec.file_name,
          source_url: rec.path,
          local_path: rec.path,
          title: rec.title,
          artist: rec.artist || "Fișier Local",
          duration: rec.duration,
          peaks: rec.peaks,
          thumbnail: "",
          audio_only: !rec.is_video,
          tracks: [],
        });
      }
      return jsonResp({ items });
    }
    if (path === "/api/fx/pick-files") {
      const files = await pickFilesViaDialog({ multiple: true });
      const tracks = [];
      for (const f of files) tracks.push(await decodeAndStageBrowserFile(f));
      return jsonResp({ tracks });
    }
    if (path === "/api/fx/inspect") {
      const p = u.searchParams.get("path") || "";
      const rec = webFiles.get(p);
      if (!rec) return jsonResp({ detail: "Fișierul nu mai este în memoria sesiunii web." }, 404);
      return jsonResp(rec);
    }
    if (path === "/api/fx/export" && bodyObj) {
      const exported = [];
      for (const item of bodyObj.items || []) {
        const rec = webFiles.get(item.path);
        if (!rec || !rec.audioBuffer) {
          return jsonResp({ detail: "Fișierul nu poate fi decodat în browser." }, 400);
        }
        const out = await renderAudioBufferWithFx(rec.audioBuffer, item.fx, item.format, item.quality);
        const cleanStem = (item.custom_name || rec.title).replace(/\.[^.]+$/, "");
        const fname = `${cleanStem}.${out.ext}`;
        triggerBrowserDownload(out.blob, fname);

        const newFile = new File([out.blob], fname, { type: out.blob.type });
        const savedRec = await decodeAndStageBrowserFile(newFile);
        exported.push({
          file_path: savedRec.path,
          file_name: fname,
          file_size_mb: savedRec.file_size_mb,
          title: cleanStem,
          artist: rec.artist,
          format: out.ext.toUpperCase(),
          quality: item.quality,
        });
      }
      return jsonResp({ exported });
    }
    if (path === "/api/playlist/enrich-covers" && bodyObj) {
      const ids = (bodyObj.track_ids || []).slice(0, 25);
      const covers = {};
      await Promise.all(
        ids.map(async (tid) => {
          try {
            const r = await nativeFetch(`https://open.spotify.com/oembed?url=${encodeURIComponent(`https://open.spotify.com/track/${tid}`)}`);
            if (r.ok) {
              const d = await r.json();
              if (d.thumbnail_url) covers[tid] = d.thumbnail_url.replace("ab67616d00001e02", "ab67616d0000b273");
            }
          } catch (_) {}
        })
      );
      return jsonResp({ covers });
    }
    if (path === "/api/jobs/cancel-all" || path === "/api/jobs/retry-failed") {
      return jsonResp({ cancelled: 0, jobs: [] });
    }
    if (path === "/api/download-batch" && bodyObj) {
      return jsonResp(
        {
          detail:
            "[DESKTOP_REQ] Descărcarea integrală de playlist-uri/albume la calitate maximă necesită aplicația NOXTRIX pentru Windows (.exe). Instaleaz-o și deschide-o pe PC — se conectează automat și la această pagină!",
        },
        400
      );
    }
    if (path === "/api/download" && bodyObj) {
      const meta = bodyObj.metadata || {};
      let srcAudioBuffer = null;

      if (webFiles.has(bodyObj.source_url)) {
        srcAudioBuffer = webFiles.get(bodyObj.source_url).audioBuffer;
      }

      if (!srcAudioBuffer) {
        return jsonResp(
          {
            detail:
              "[DESKTOP_REQ] Pe GitHub Pages (browser static, fără server FFmpeg/yt-dlp și restricționat de CORS), platformele expun doar preview-uri de 30s. Pentru a descărca melodia integrală la calitate maximă (FLAC 24-bit, MP3 320kbps, Video 4K), descarcă și pornește NOXTRIX (.exe) pe Windows!",
          },
          400
        );
      }

      const jobId = "web_" + Date.now();
      const fmt = bodyObj.format === "wav" ? "wav" : "mp3";
      const job = {
        id: jobId,
        status: "converting",
        stage: "Randare WebAudio în browser...",
        progress: 65,
        mode: "audio",
        format: fmt,
        quality: bodyObj.quality || "320",
        title: meta.title || "Audio",
        artist: meta.artist || "",
        thumbnail: meta.cover_square || meta.thumbnail || "",
        created_at: Date.now() / 1000,
      };
      setTimeout(async () => {
        try {
          const out = await renderAudioBufferWithFx(srcAudioBuffer, bodyObj.audio_fx || {}, fmt, bodyObj.quality);
          const fname = `${meta.artist ? meta.artist + " - " : ""}${meta.title || "Aura_Audio"}.${out.ext}`;
          triggerBrowserDownload(out.blob, fname);
          const staged = await decodeAndStageBrowserFile(new File([out.blob], fname, { type: out.blob.type }));
          const doneJob = {
            ...job,
            status: "completed",
            stage: "Descărcat în Browser!",
            progress: 100,
            file_path: staged.path,
            file_name: fname,
            file_size_mb: staged.file_size_mb,
          };
          const hist = loadJsonLS(LS_HISTORY, []);
          hist.unshift({ ...doneJob, exists: true });
          saveJsonLS(LS_HISTORY, hist.slice(0, 50));
          emitWs({ type: "job_update", job: doneJob });
        } catch (err) {
          emitWs({ type: "job_update", job: { ...job, status: "error", error: err.message } });
        }
      }, 60);
      return jsonResp({ job });
    }
    if (path === "/api/stems/separate" && bodyObj) {
      const rec = webFiles.get(bodyObj.path);
      if (!rec || !rec.audioBuffer) {
        return jsonResp({ detail: "Încarcă mai întâi o melodie locală pentru separare în browser." }, 400);
      }
      const jobId = "wstem_" + Date.now();
      const job = {
        id: jobId,
        status: "running",
        stage: "Separare Spectrală Stereo în Browser...",
        progress: 35,
        device: "WebAudio Browser DSP",
        title: rec.title,
        source_path: rec.path,
        created_at: Date.now() / 1000,
      };
      setTimeout(async () => {
        const buf = rec.audioBuffer;
        const sr = buf.sampleRate;
        const len = buf.length;
        const L = buf.getChannelData(0);
        const R = buf.numberOfChannels > 1 ? buf.getChannelData(1) : L;
        const instL = new Float32Array(len), instR = new Float32Array(len);
        const vocL = new Float32Array(len), vocR = new Float32Array(len);
        for (let i = 0; i < len; i++) {
          const mid = (L[i] + R[i]) * 0.5;
          const side = (L[i] - R[i]) * 0.5;
          instL[i] = side * 1.15;
          instR[i] = -side * 1.15;
          vocL[i] = mid * 0.92;
          vocR[i] = mid * 0.92;
        }
        const vocWav = new Blob([encodeFloatStereoToWavBytes(vocL, vocR, sr)], { type: "audio/wav" });
        const insWav = new Blob([encodeFloatStereoToWavBytes(instL, instR, sr)], { type: "audio/wav" });
        const vocRec = await decodeAndStageBrowserFile(new File([vocWav], `${rec.title} (Vocals).wav`, { type: "audio/wav" }));
        const insRec = await decodeAndStageBrowserFile(new File([insWav], `${rec.title} (Instrumental).wav`, { type: "audio/wav" }));
        emitWs({
          type: "stem_update",
          job: {
            ...job,
            status: "completed",
            stage: "Canale pregătite în Mixer!",
            progress: 100,
            duration: rec.duration,
            peaks: rec.peaks,
            stems: [
              { id: "vocals", label: "Voce (Center)", file_name: vocRec.file_name, file_path: vocRec.path, file_size_mb: vocRec.file_size_mb, default_active: true },
              { id: "instrumental", label: "Instrumental (Stereo Karaoke)", file_name: insRec.file_name, file_path: insRec.path, file_size_mb: insRec.file_size_mb, default_active: true },
            ],
          },
        });
      }, 120);
      return jsonResp({ job });
    }
    if (path === "/api/stems/save-single" && bodyObj) {
      const rec = webFiles.get(bodyObj.stem_path);
      if (rec) triggerBrowserDownload(rec.file, rec.file_name);
      return jsonResp({ file_path: bodyObj.stem_path, file_name: rec ? rec.file_name : "stem.wav" });
    }
    if (path === "/api/stems/export-mix" && bodyObj) {
      const active = (bodyObj.stems || []).filter((s) => s.volume > 0 && webFiles.has(s.file_path));
      if (!active.length) return jsonResp({ detail: "Activează cel puțin un canal." }, 400);
      const lead = webFiles.get(active[0].file_path).audioBuffer;
      const sr = lead.sampleRate, len = lead.length;
      const mixL = new Float32Array(len), mixR = new Float32Array(len);
      for (const s of active) {
        const b = webFiles.get(s.file_path).audioBuffer;
        const g = (s.volume || 100) / 100;
        const cL = b.getChannelData(0);
        const cR = b.numberOfChannels > 1 ? b.getChannelData(1) : cL;
        const mLen = Math.min(len, b.length);
        for (let i = 0; i < mLen; i++) { mixL[i] += cL[i] * g; mixR[i] += cR[i] * g; }
      }
      const wavBlob = new Blob([encodeFloatStereoToWavBytes(mixL, mixR, sr)], { type: "audio/wav" });
      const fname = `${bodyObj.base_title || "Aura_Mix"}.wav`;
      triggerBrowserDownload(wavBlob, fname);
      return jsonResp({ exported: { file_path: active[0].file_path, file_name: fname, file_size_mb: Number((wavBlob.size / 1048576).toFixed(2)) } });
    }
    if (path === "/api/player/library") {
      return jsonResp({ tracks: Array.from(webFiles.values()) });
    }
    if (path === "/api/player/add-files") {
      const files = await pickFilesViaDialog({ multiple: true });
      for (const f of files) await decodeAndStageBrowserFile(f);
      return jsonResp({ added: files.length, tracks: Array.from(webFiles.values()) });
    }
    if (path === "/api/player/add-folder") {
      const files = await pickFilesViaDialog({ multiple: true, directory: true });
      const mediaFiles = files.filter((f) => /\.(mp3|flac|wav|m4a|ogg|opus|mp4|mkv|webm)$/i.test(f.name));
      for (const f of mediaFiles) await decodeAndStageBrowserFile(f);
      return jsonResp({ added: mediaFiles.length, tracks: Array.from(webFiles.values()) });
    }
    if (path === "/api/player/clear") {
      webFiles.clear();
      return jsonResp({ ok: true, tracks: [] });
    }
    if (path === "/api/library/remove" && bodyObj) {
      webFiles.delete(bodyObj.path);
      const hist = loadJsonLS(LS_HISTORY, []).filter((h) => h.file_path !== bodyObj.path);
      saveJsonLS(LS_HISTORY, hist);
      return jsonResp({ ok: true, tracks: Array.from(webFiles.values()), history: hist });
    }
    if (path === "/api/history") {
      if (method === "DELETE") { saveJsonLS(LS_HISTORY, []); return jsonResp({ ok: true }); }
      const hist = loadJsonLS(LS_HISTORY, []).filter((h) => webFiles.has(h.file_path));
      return jsonResp({ history: hist });
    }
    if (path === "/api/save-artwork" && bodyObj) {
      const r = await nativeFetch(bodyObj.url);
      const b = await r.blob();
      const fname = `${bodyObj.title || "Artwork"} (HD).jpg`;
      triggerBrowserDownload(b, fname);
      return jsonResp({ ok: true, path: fname, file_name: fname });
    }
    if (path === "/api/jobs") {
      return jsonResp({ jobs: [], ok: true });
    }
    if (path === "/api/explore/catalog") {
      return jsonResp({
        charts: [
          { id: "sp_ro_top50", platform: "spotify", category: "romania", title: "Top 50 — România", subtitle: "Cele mai ascultate piese azi în România", badge: "🇷🇴 #1 ROMÂNIA", sticker_cls: "st-emerald" },
          { id: "sp_global_top50", platform: "spotify", category: "global", title: "Top 50 — Global", subtitle: "Hiturile #1 din toată lumea azi", badge: "🌍 TOP GLOBAL", sticker_cls: "st-cyan" },
          { id: "yt_ro_hits", platform: "youtube", category: "romania", title: "Trending Hits România", subtitle: "Hituri populare în România", badge: "🇷🇴 YOUTUBE RO", sticker_cls: "st-rose" },
          { id: "yt_global_top", platform: "youtube", category: "global", title: "Global Music Chart", subtitle: "Clasamentul mondial", badge: "🌍 GLOBAL", sticker_cls: "st-amber" },
        ],
      });
    }
    if (path.startsWith("/api/explore/chart/")) {
      const cid = decodeURIComponent(path.split("/").pop() || "sp_ro_top50");
      const country = cid.includes("_ro_") ? "ro" : "us";
      const plat = cid.startsWith("yt_") ? "youtube" : "spotify";
      try {
        const rss = await (await nativeFetch(`https://itunes.apple.com/${country}/rss/topsongs/limit=40/json`)).json();
        const entries = (rss.feed && rss.feed.entry) || [];
        const tracks = entries.map((e, i) => {
          const imgs = e["im:image"] || [];
          const rawImg = imgs.length ? imgs[imgs.length - 1].label : "";
          const hdImg = rawImg.replace(/\/\d+x\d+bb\./, "/600x600bb.");
          const links = Array.isArray(e.link) ? e.link : [e.link];
          const prevObj = links.find((l) => l && l.attributes && l.attributes.type && l.attributes.type.includes("audio"));
          return {
            index: i + 1,
            id: (e.id && e.id.attributes && e.id.attributes["im:id"]) || `w-${i}`,
            platform: plat,
            source_url: (e.id && e.id.label) || "",
            title: (e["im:name"] && e["im:name"].label) || `Track ${i + 1}`,
            artist: (e["im:artist"] && e["im:artist"].label) || "Artist",
            album: (e["im:collection"] && e["im:collection"]["im:name"] && e["im:collection"]["im:name"].label) || "",
            duration: 180,
            preview_url: (prevObj && prevObj.attributes && prevObj.attributes.href) || "",
            thumbnail: hdImg,
            cover_enriched: true,
          };
        });
        return jsonResp({
          id: cid,
          platform: plat,
          title: cid.includes("_ro_") ? "Top România" : "Top Global",
          subtitle: "Preview 30s în browser • Deschide NOXTRIX (.exe) pentru piese integrale Spotify & YouTube!",
          badge: cid.includes("_ro_") ? "🇷🇴 TOP ROMÂNIA" : "🌍 TOP GLOBAL",
          sticker_cls: plat === "youtube" ? "st-rose" : "st-emerald",
          cover: tracks[0] ? tracks[0].thumbnail : "",
          count: tracks.length,
          tracks,
        });
      } catch (_) {
        return jsonResp({ id: cid, platform: plat, title: "Top Trending", subtitle: "", badge: "TOP", cover: "", count: 0, tracks: [] });
      }
    }
    if (path === "/api/app/playback-state" || path === "/api/system/trim-ram" || path.startsWith("/api/window/")) {
      return jsonResp({ ok: true, maximized: false });
    }
    if (path === "/api/dj/analyze-local" || path === "/api/dj/analyze-spotify") {
      return jsonResp({ dj: {} });
    }
    if (path.startsWith("/api/analyzer/")) {
      return jsonResp(
        {
          detail:
            "Analiza spectrală FFmpeg + NumPy (True Lossless Analyzer) necesită aplicația desktop NOXTRIX (.exe) pornită pe Windows.",
          requires_desktop: true,
        },
        503
      );
    }
    if (path.startsWith("/api/native/")) {
      return jsonResp({
        ok: true,
        is_web_pages: true,
        smtc_mode: "fallback",
        smtc: { mode: "fallback", enabled: false, active: false },
        hotkeys_status: {},
        hud_ready: false,
        shown: false,
        settings: {
          smtc_enabled: false,
          hotkeys_enabled: false,
          hotkeys: {},
          hud_enabled: false,
          hud_mode: "when_unfocused",
          hud_position: "top-right",
          hud_duration_ms: 2800,
          hud_opacity: 94,
        },
        status: {
          is_web_pages: true,
          smtc_mode: "fallback",
          smtc: { mode: "fallback", enabled: false, active: false },
          hotkeys_status: {},
          hud_ready: false,
        },
      });
    }
    if (path.startsWith("/api/spotify/")) {
      if (path === "/api/spotify/status") {
        return jsonResp({
          connected: false,
          client_id: "",
          redirect_uri: "http://127.0.0.1:8765/api/spotify/callback",
          is_web_pages: true,
          user: null,
        });
      }
      return jsonResp(
        {
          detail:
            "Conectarea Spotify necesită aplicația desktop NOXTRIX (.exe) pornită pe Windows (pentru callback local 127.0.0.1:8765).",
        },
        400
      );
    }
    if (path === "/api/app/version" || path === "/api/app/update-status" || path === "/api/app/check-update") {
      return jsonResp({
        current_version: "Web",
        latest_version: "Web",
        has_update: false,
        status: "up_to_date",
        is_web_pages: true,
        stage: "Versiunea Web de pe GitHub Pages se actualizează automat.",
      });
    }
    if (path === "/api/app/install-update") {
      window.open("https://github.com/MariusInfo/aura-music/releases/latest", "_blank", "noopener");
      return jsonResp({ status: "up_to_date", is_web_pages: true });
    }
    if (path.startsWith("/api/achievements")) {
      return jsonResp({ web_local: true });
    }
    if (path.startsWith("/api/db/")) {
      const LS_FB_CFG = "aura_web_firebase_config_v1";
      const LS_PROFILE = "aura_web_cloud_profile_v1";
      const defProfile = {
        uid: "local_guest",
        email: "",
        display_name: "Utilizator Web",
        photo_url: "",
        provider: "guest",
        is_guest: true,
        last_sync_at: 0,
      };
      if (path === "/api/db/status") {
        const hist = loadJsonLS(LS_HISTORY, []);
        const presets = loadJsonLS(LS_PRESETS, []);
        return jsonResp({
          ok: true,
          is_web_pages: true,
          active_uid: loadJsonLS(LS_PROFILE, defProfile).uid || "local_guest",
          dirty_rev: 0,
          profile: loadJsonLS(LS_PROFILE, defProfile),
          vault: {
            uid: loadJsonLS(LS_PROFILE, defProfile).uid || "local_guest",
            db_file: "Browser IndexedDB / LocalStorage",
            db_size_kb: 0,
            conversions_total: hist.length,
            conversions_mb: 0,
            spotify_plays_total: 0,
            spotify_minutes_total: 0,
            weekly_archives: 0,
            monthly_archives: 0,
            fx_presets_total: presets.length,
          },
          firebase_config: loadJsonLS(LS_FB_CFG, null),
        });
      }
      if (path === "/api/db/firebase-config" && method === "POST") {
        if (bodyObj?.clear) {
          saveJsonLS(LS_FB_CFG, null);
          return jsonResp({ ok: true, firebase_config: null });
        }
        saveJsonLS(LS_FB_CFG, bodyObj);
        return jsonResp({ ok: true, firebase_config: bodyObj });
      }
      if (path === "/api/db/auth/session" && method === "POST" && bodyObj) {
        const prof = {
          uid: bodyObj.uid || "local_guest",
          email: bodyObj.email || "",
          display_name: bodyObj.display_name || "Aura User",
          photo_url: bodyObj.photo_url || "",
          provider: bodyObj.provider || "guest",
          is_guest: Boolean(bodyObj.is_guest),
          last_sync_at: Date.now() / 1000,
        };
        saveJsonLS(LS_PROFILE, prof);
        return jsonResp({ ok: true, profile: prof, vault: {}, dirty_rev: 0 });
      }
      if (path === "/api/db/cloud-bundle") {
        const prof = loadJsonLS(LS_PROFILE, defProfile);
        const hist = loadJsonLS(LS_HISTORY, []);
        const presets = loadJsonLS(LS_PRESETS, []);
        return jsonResp({
          uid: prof.uid || "local_guest",
          dirty_rev: 0,
          profile: {
            uid: prof.uid || "local_guest",
            displayName: prof.display_name || "Aura User",
            photoURL: prof.photo_url || "",
            provider: prof.provider || "guest",
            level: 1,
            totalXp: 0,
            unlockedCount: 0,
            equippedTheme: "reactive",
            equippedBadge: "listener",
            totalConversions: hist.length,
            totalMbConverted: 0,
            spotifyMinutesTotal: 0,
          },
          achievements: { uid: prof.uid || "local_guest", version: 2, payloadJson: "{}" },
          conversions: {
            uid: prof.uid || "local_guest",
            totalCount: hist.length,
            totalMb: 0,
            itemsJson: JSON.stringify(hist.slice(0, 200)),
            presetsJson: JSON.stringify(presets),
          },
          weekly: {},
          wrapped: {},
        });
      }
      if (path === "/api/db/cloud-merge" && method === "POST") {
        return jsonResp({ ok: true, last_sync_at: Date.now() / 1000, merged_stats: {}, dirty_rev: 0 });
      }
      if (path === "/api/db/touch-sync") {
        return jsonResp({ ok: true, last_sync_at: Date.now() / 1000, dirty_rev: 0 });
      }
      return jsonResp({ ok: true });
    }
    if (path.startsWith("/api/youtube/")) {
      const LS_YT_SET = "aura_web_youtube_settings_v1";
      const ytDefaults = {
        yt_background_play: false,
        yt_disable_ambient_mode: true,
        yt_disable_hover_preview: true,
        yt_auto_unload_minutes: 15,
        yt_aura_theme: true,
        yt_accent_player: true,
        yt_clean_ui: true,
        yt_hide_endscreen: true,
        yt_hide_shorts: false,
        yt_compact_header: true,
        yt_cinema_compact: false,
        yt_audio_focus_mode: "auto_pause",
        yt_overlay_auto_lock: true,
        yt_overlay_locked: true,
        yt_overlay_opacity: 95,
        yt_overlay_width: 512,
        yt_overlay_height: 288,
      };
      const curYt = { ...ytDefaults, ...loadJsonLS(LS_YT_SET, {}) };
      if (path === "/api/youtube/theme") {
        return jsonResp({ ok: true, theme: bodyObj || {} });
      }
      if (path === "/api/youtube/control") {
        return jsonResp({ ok: false, loaded: false });
      }
      if (path === "/api/youtube/clear-cache") {
        return jsonResp({ ok: true, cleared: false, ram_before_mb: 0, ram_after_mb: 0, freed_mb: 0 });
      }
      if (path === "/api/youtube/popout" || path === "/api/youtube/overlay-config") {
        return jsonResp({
          ok: true,
          desktop_available: false,
          popout_active: false,
          overlay_locked: Boolean(curYt.yt_overlay_locked),
          overlay_opacity: Number(curYt.yt_overlay_opacity || 95),
          overlay_width: Number(curYt.yt_overlay_width || 512),
          overlay_height: Number(curYt.yt_overlay_height || 288),
          overlay_x: null,
          overlay_y: null,
        });
      }
      if (path === "/api/youtube/settings") {
        if (method === "POST" && bodyObj) {
          const nextYt = { ...curYt, ...bodyObj };
          saveJsonLS(LS_YT_SET, nextYt);
          return jsonResp({ ok: true, settings: nextYt });
        }
        return jsonResp({ ok: true, settings: curYt, defaults: ytDefaults });
      }
      if (path === "/api/youtube/browsers") {
        return jsonResp({ ok: true, browsers: [], has_aura_yt_cookies: false, aura_yt_cookies_count: 0 });
      }
      if (path === "/api/youtube/open-browser-login") {
        window.open("https://www.youtube.com/", "_blank", "noopener");
        return jsonResp({ ok: true, url: "https://www.youtube.com/" });
      }
      return jsonResp({
        ok: true,
        desktop_available: false,
        loaded: false,
        visible: false,
        suspended: false,
        url: "https://www.youtube.com/",
        title: "YouTube",
        is_playing: false,
        signed_in: false,
        background_play: Boolean(curYt.yt_background_play),
        estimated_ram_mb: 0,
        can_go_back: false,
        can_go_forward: false,
        is_video_fullscreen: false,
        settings: curYt,
      });
    }
    if (path === "/api/reveal" || path === "/api/pick-folder") {
      return jsonResp({ ok: true, chosen: "", settings: getWebSettings() });
    }

    return jsonResp({ ok: true });
  };
})();
