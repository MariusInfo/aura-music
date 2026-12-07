/* AURA MUSIC — Spatial Studio UI, Single-Audio Mutex, Unified Music Player, Live DSP & GPU AI Stems */

/* Universal illuminated range-fill engine: keeps --fill-pos synced on user drag AND programmatic .value = x */
window.syncRangeFill = function syncRangeFill(el) {
  if (!el || el.type !== "range") return;
  const min = el.min !== "" ? Number(el.min) : 0;
  const max = el.max !== "" ? Number(el.max) : 100;
  const val = Number(el.value);
  const span = max - min;
  const ratio = span > 0 && Number.isFinite(val) ? Math.min(1, Math.max(0, (val - min) / span)) : 0;
  el.style.setProperty("--fill-pos", ratio <= 0.0005 ? "0%" : `calc(6.5px + (100% - 13px) * ${ratio.toFixed(4)})`);
};

(() => {
  const desc = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value");
  if (desc && desc.get && desc.set) {
    Object.defineProperty(HTMLInputElement.prototype, "value", {
      configurable: true,
      enumerable: desc.enumerable,
      get() {
        return desc.get.call(this);
      },
      set(v) {
        desc.set.call(this, v);
        if (this.type === "range") window.syncRangeFill(this);
      },
    });
  }
  document.addEventListener("input", (e) => {
    if (e.target && e.target.type === "range") window.syncRangeFill(e.target);
  });
})();

/* =========================================================================
   AURA PERCEPTUAL VOLUME ENGINE (Logarithmic dB Taper + 200% Overdrive Boost)
   ========================================================================= */
window.AURA_VOL_EXP_K = 3.8; // ~39.5 dB usable taper (~3.6 dB per 10% drag)
window.AURA_VOL_MAX_BOOST = 2.0; // Up to 200% (+12 dB broadcast-maximized overdrive)
window.AURA_VOL_BOOST_DB = 12.0; // +12 dB at 200%
window.AURA_SOLOIST_GAMMA = 1.85; // Calibrated punchy perceptual curve for Soloist 0..100

window.auraVolUiToGain = function auraVolUiToGain(uiNorm) {
  const x = Math.max(0, Math.min(window.AURA_VOL_MAX_BOOST, Number(uiNorm) || 0));
  if (x <= 0.004) return 0;
  if (x > 1.0) {
    // Clean linear-in-dB Overdrive Boost from 0.0 dB (100%) to +12.0 dB (200%)
    const boostDb = (x - 1.0) * window.AURA_VOL_BOOST_DB;
    return Math.pow(10, boostDb / 20);
  }
  if (x >= 0.999) return 1;
  const k = window.AURA_VOL_EXP_K;
  return (Math.exp(k * x) - 1) / (Math.exp(k) - 1);
};

window.auraGainToVolUi = function auraGainToVolUi(gain) {
  const g = Math.max(0, Number(gain) || 0);
  if (g <= 0.0001) return 0;
  if (g > 1.0) {
    const db = 20 * Math.log10(g);
    return Math.min(window.AURA_VOL_MAX_BOOST, 1.0 + db / window.AURA_VOL_BOOST_DB);
  }
  if (g >= 0.9999) return 1;
  const k = window.AURA_VOL_EXP_K;
  return Math.log(1 + g * (Math.exp(k) - 1)) / k;
};

window.auraSoloistUiToInt = function auraSoloistUiToInt(uiNorm) {
  const x = Math.max(0, Math.min(1, Number(uiNorm) || 0));
  if (x <= 0.004) return 0;
  if (x >= 0.999) return 100;
  return Math.max(1, Math.min(100, Math.round(Math.pow(x, window.AURA_SOLOIST_GAMMA) * 100)));
};

window.auraSoloistIntToUi = function auraSoloistIntToUi(volInt) {
  const v = Math.max(0, Math.min(100, Number(volInt) || 0));
  if (v <= 0) return 0;
  if (v >= 100) return 1;
  return Math.max(0, Math.min(1, Math.pow(v / 100, 1 / window.AURA_SOLOIST_GAMMA)));
};

window.auraVolToDbLabel = function auraVolToDbLabel(uiNorm, muted = false, mode = "dsp") {
  const x = Math.max(0, Math.min(mode === "soloist" ? 1 : window.AURA_VOL_MAX_BOOST, Number(uiNorm) || 0));
  if (muted || x <= 0.004) return "-∞ dB";
  if (mode !== "soloist" && x > 1.004) {
    const boostDb = (x - 1.0) * window.AURA_VOL_BOOST_DB;
    return `⚡ +${boostDb.toFixed(1)} dB`;
  }
  const gain = mode === "soloist" ? Math.pow(x, window.AURA_SOLOIST_GAMMA) : window.auraVolUiToGain(x);
  if (gain <= 0.0001) return "-∞ dB";
  const db = 20 * Math.log10(gain);
  return Math.abs(db) < 0.05 ? "0.0 dB" : `${db.toFixed(1)} dB`;
};

window.updateAuraVolControlUI = function updateAuraVolControlUI(ctrlEl, uiNorm, muted = false, mode = "dsp") {
  if (!ctrlEl) return;
  const rangeEl = ctrlEl.querySelector("input[type='range']");
  const maxVal = rangeEl && rangeEl.max !== "" ? Number(rangeEl.max) : 1;
  const x = Math.max(0, Math.min(maxVal, Number(uiNorm) || 0));
  const isMuted = Boolean(muted) || x <= 0.004;
  const displayVal = isMuted ? 0 : x;
  const ratio = maxVal > 0 ? Math.min(1, Math.max(0, displayVal / maxVal)) : 0;
  const pct = Math.round(displayVal * 100);

  let level = "high";
  if (isMuted) level = "mute";
  else if (displayVal > 1.004) level = "boost";
  else if (displayVal <= 0.33) level = "low";
  else if (displayVal <= 0.69) level = "mid";
  else if (displayVal > 0.92) level = "peak";

  ctrlEl.setAttribute("data-vol-level", level);
  ctrlEl.style.setProperty("--vol-pos", `calc(7px + (100% - 14px) * ${ratio.toFixed(4)})`);
  ctrlEl.style.setProperty("--vol-glow-alpha", (isMuted ? 0 : 0.30 + Math.min(1, displayVal) * 0.58).toFixed(2));

  const pctEl = ctrlEl.querySelector(".aura-vol-pct");
  const bPctEl = ctrlEl.querySelector(".avb-pct");
  const bDbEl = ctrlEl.querySelector(".avb-db");
  if (pctEl) pctEl.textContent = isMuted ? "0%" : `${pct}%`;
  if (bPctEl) bPctEl.textContent = isMuted ? "MUTE" : `${pct}%`;
  if (bDbEl) bDbEl.textContent = window.auraVolToDbLabel(displayVal, isMuted, mode);
};

window.bindAuraVolEnhancements = function bindAuraVolEnhancements(ctrlEl, rangeEl, opts = {}) {
  if (!ctrlEl || !rangeEl || ctrlEl.dataset.volEnhanced === "1") return;
  ctrlEl.dataset.volEnhanced = "1";
  let wheelTimer = null;

  const setActive = (on) => ctrlEl.classList.toggle("is-active", Boolean(on));
  const flashActive = () => {
    setActive(true);
    if (wheelTimer) clearTimeout(wheelTimer);
    wheelTimer = setTimeout(() => setActive(false), 820);
  };

  rangeEl.addEventListener("pointerdown", () => {
    if (wheelTimer) clearTimeout(wheelTimer);
    setActive(true);
  });
  const endDrag = () => setActive(false);
  rangeEl.addEventListener("pointerup", endDrag);
  rangeEl.addEventListener("pointercancel", endDrag);
  rangeEl.addEventListener("blur", endDrag);
  window.addEventListener("pointerup", endDrag);

  ctrlEl.addEventListener(
    "wheel",
    (e) => {
      e.preventDefault();
      e.stopPropagation();
      const maxVal = rangeEl.max !== "" ? Number(rangeEl.max) : 1;
      const step = e.shiftKey ? 0.015 : (maxVal > 1 ? 0.06 : 0.04);
      const delta = e.deltaY < 0 ? step : -step;
      const cur = typeof opts.getCurrent === "function" ? opts.getCurrent() : Number(rangeEl.value || 0);
      const next = Math.max(0, Math.min(maxVal, Math.round((cur + delta) * 200) / 200));
      if (typeof opts.onChange === "function") opts.onChange(next);
      flashActive();
    },
    { passive: false }
  );

  const pctEl = ctrlEl.querySelector(".aura-vol-pct");
  if (pctEl && typeof opts.onChange === "function") {
    pctEl.addEventListener("dblclick", (e) => {
      e.preventDefault();
      const cur = typeof opts.getCurrent === "function" ? opts.getCurrent() : Number(rangeEl.value || 0);
      // Smart safe toggle: if boosted -> snap back to 100%, if near 100% -> 50%, otherwise -> 100%
      const target = cur > 1.06 ? 1.0 : (cur > 0.78 ? 0.5 : 1.0);
      opts.onChange(target);
      flashActive();
    });
  }
};

const AUDIO_FORMATS = [
  { id: "mp3", label: "MP3", tag: "CBR", dot: "#818cf8", desc: "MP3 universal + Artwork ID3v2.3 & Versuri", lossy: true },
  { id: "m4a", label: "M4A", tag: "AAC", dot: "#f472b6", desc: "Apple AAC — claritate înaltă la orice bitrate", lossy: true },
  { id: "flac", label: "FLAC", tag: "HI-RES", dot: "#34d399", desc: "Lossless fără pierderi + Copertă HD", lossy: false },
  { id: "wav", label: "WAV", tag: "PCM", dot: "#fbbf24", desc: "PCM necomprimat pentru studio / editare", lossy: false },
  { id: "opus", label: "OPUS", tag: "ULTRA", dot: "#38bdf8", desc: "Eficiență superioară la dimensiune mică", lossy: true },
  { id: "ogg", label: "OGG", tag: "VORBIS", dot: "#c084fc", desc: "Vorbis Audio + Tag-uri complete", lossy: true },
];

const LOSSY_BITRATES = [
  { id: "64", label: "64 kbps", sub: "Minim", bars: 2, tier: "Economie Date", kbps: 64 },
  { id: "96", label: "96 kbps", sub: "Compact", bars: 4, tier: "Compact Mobil", kbps: 96 },
  { id: "128", label: "128 kbps", sub: "Standard", bars: 6, tier: "Calitate Standard", kbps: 128 },
  { id: "160", label: "160 kbps", sub: "Mediu+", bars: 7, tier: "Calitate Bună", kbps: 160 },
  { id: "192", label: "192 kbps", sub: "Claritate HD", bars: 9, tier: "Claritate Înaltă", kbps: 192 },
  { id: "256", label: "256 kbps", sub: "Hi-Fi", bars: 11, tier: "Fidelitate Hi-Fi", kbps: 256 },
  { id: "320", label: "320 kbps", sub: "Maxim CBR", bars: 12, tier: "Maxim Studio CBR", kbps: 320 },
  { id: "V0", label: "V0 VBR", sub: "~245 kbps", bars: 10, tier: "Audiofil Variabil", kbps: 245 },
];

const LOSSLESS_DEPTHS = [
  { id: "16bit", label: "16-bit CD", sub: "44.1 kHz Lossless", bars: 11, tier: "Lossless CD 16-bit", kbps: 900 },
  { id: "24bit", label: "24-bit Hi-Res", sub: "48 kHz Studio Master", bars: 12, tier: "Studio Master 24-bit", kbps: 1450 },
];

const VIDEO_FORMATS = [
  { id: "mp4", label: "MP4", tag: "4K/8K", dot: "#fb7185", desc: "MP4 universal + Audio AAC" },
  { id: "mkv", label: "MKV", tag: "MASTER", dot: "#a78bfa", desc: "Matroska Video fără pierderi" },
  { id: "webm", label: "WEBM", tag: "AV1/VP9", dot: "#2dd4bf", desc: "Format nativ VP9 / AV1" },
];

const ALL_VIDEO_RESOLUTIONS = [
  { id: "144", label: "144p", sub: "Minim", bars: 2, tier: "144p", estKbps: 220 },
  { id: "240", label: "240p", sub: "Mic", bars: 3, tier: "240p", estKbps: 400 },
  { id: "360", label: "360p", sub: "SD Compact", bars: 5, tier: "SD 360p", estKbps: 750 },
  { id: "480", label: "480p", sub: "SD Standard", bars: 6, tier: "SD 480p", estKbps: 1300 },
  { id: "720", label: "720p HD", sub: "HD Ready", bars: 8, tier: "HD 720p", estKbps: 2800 },
  { id: "1080", label: "1080p FHD", sub: "Full HD", bars: 10, tier: "Full HD 1080p", estKbps: 5600 },
  { id: "1440", label: "1440p 2K", sub: "Quad HD", bars: 11, tier: "2K QHD 1440p", estKbps: 11500 },
  { id: "2160", label: "2160p 4K", sub: "4K Ultra HD", bars: 12, tier: "4K Ultra HD", estKbps: 22000 },
  { id: "4320", label: "4320p 8K", sub: "8K Cinema", bars: 12, tier: "8K Master", estKbps: 45000 },
];

const EQ_FREQS = [60, 250, 1000, 4000, 12000];

/* Clean Vector Icons for Track Rows & Actions */
const SVG_FX = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="m12 3-1.9 5.8a2 2 0 0 1-1.3 1.3L3 12l5.8 1.9a2 2 0 0 1 1.3 1.3L12 21l1.9-5.8a2 2 0 0 1 1.3-1.3L21 12l-5.8-1.9a2 2 0 0 1-1.3-1.3Z"/></svg>`;
const SVG_MIC = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="m12 8-9.04 9.06a2.82 2.82 0 1 0 3.98 3.98L16 12"/><circle cx="17" cy="7" r="5"/></svg>`;
const SVG_FOLDER = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/></svg>`;
const SVG_TRASH = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>`;
const SVG_CLOSE = `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M18 6 6 18M6 6l12 12"/></svg>`;
const SVG_PLAY_MINI = `<svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor"><polygon points="6 4 20 12 6 20 6 4"/></svg>`;
const SVG_SLIDERS = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="21" x2="14" y1="4" y2="4"/><line x1="10" x2="3" y1="4" y2="4"/><line x1="21" x2="12" y1="12" y2="12"/><line x1="8" x2="3" y1="12" y2="12"/><line x1="21" x2="16" y1="20" y2="20"/><line x1="12" x2="3" y1="20" y2="20"/></svg>`;
const SVG_DL_MINI = `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" x2="12" y1="15" y2="3"/></svg>`;

function baseFx(overrides = {}) {
  return {
    preset: "none",
    speed: 1.0,
    reverb: 0,
    pitch_enabled: false,
    pitch_semitones: 0,
    bass_boost: 0,
    pan_8d: 0,
    pan_8d_speed: 0.14,
    muffled: 0,
    vinyl_crackle: 0,
    eq_bands: [0, 0, 0, 0, 0],
    loudnorm: false,
    volume: 100,
    label: "",
    ...overrides,
  };
}

function cloneFx(fx) {
  return {
    ...baseFx(),
    ...(fx || {}),
    eq_bands: Array.isArray(fx && fx.eq_bands) ? [...fx.eq_bands] : [0, 0, 0, 0, 0],
  };
}

const FX_PRESETS = {
  none: baseFx({ preset: "none", label: "" }),
  slowed_reverb: baseFx({ preset: "slowed_reverb", speed: 0.82, reverb: 42, bass_boost: 15, label: "Slowed+Reverb" }),
  super_slowed: baseFx({ preset: "super_slowed", speed: 0.74, reverb: 56, bass_boost: 25, label: "Super Slowed" }),
  nightcore: baseFx({ preset: "nightcore", speed: 1.25, reverb: 10, eq_bands: [2, 0, 0, 2, 3], label: "Nightcore" }),
  audio_8d: baseFx({ preset: "audio_8d", pan_8d: 88, pan_8d_speed: 0.14, reverb: 28, bass_boost: 10, label: "8D Audio" }),
  underwater: baseFx({ preset: "underwater", speed: 0.94, muffled: 72, reverb: 38, bass_boost: 22, label: "Underwater" }),
  lofi_vinyl: baseFx({ preset: "lofi_vinyl", speed: 0.92, muffled: 34, vinyl_crackle: 42, reverb: 22, bass_boost: 12, label: "Lo-Fi Vinyl" }),
  bass_boost: baseFx({ preset: "bass_boost", bass_boost: 60, eq_bands: [5, 2, 0, 0, 1], label: "Bass Boost" }),
  cathedral: baseFx({ preset: "cathedral", speed: 0.90, reverb: 72, bass_boost: 10, label: "Hall Reverb" }),
  vocal_clarity: baseFx({ preset: "vocal_clarity", eq_bands: [-2, -1, 2.5, 4.5, 3], reverb: 12, label: "Vocal Clarity" }),
};

/* Dedicated Live Playback Audio Profiles (Applies ONLY to live song playback: Spotify, Previews, Explore & Local Player) */
const PLAYBACK_PROFILES = {
  hires_24: {
    id: "hires_24",
    title: "Hi-Res • 24-bit Studio",
    pill: "Hi-Res 24-bit • Live",
    sub: "Mastering 48 kHz • Claritate & Dinamică HD",
    fx: baseFx({ preset: "hires_24", label: "Hi-Res 24-bit", eq_bands: [2.0, 0.5, 0.5, 2.5, 3.6], bass_boost: 14, reverb: 5, volume: 100 }),
  },
  flat_1_1: {
    id: "flat_1_1",
    title: "Lossless • Flat 1:1",
    pill: "Lossless Flat • 1:1",
    sub: "Bit-Perfect • Sunet original nemodificat",
    fx: baseFx({ preset: "none", label: "Flat 1:1", eq_bands: [0, 0, 0, 0, 0], bass_boost: 0, reverb: 0, volume: 100 }),
  },
  bass_hd: {
    id: "bass_hd",
    title: "Bass Boost • Deep Sub",
    pill: "Bass Boost • HD",
    sub: "Sub-Bass profund 60 Hz & Punch dinamic",
    fx: baseFx({ preset: "bass_boost", label: "Bass HD", eq_bands: [5.0, 2.0, -0.5, 1.5, 2.5], bass_boost: 56, reverb: 6, volume: 100 }),
  },
  spatial_3d: {
    id: "spatial_3d",
    title: "Spatial • Surround",
    pill: "Spatial • Surround",
    sub: "Scenă panoramică 360° & Acoustic Hall",
    fx: baseFx({ preset: "spatial_3d", label: "Spatial", eq_bands: [2.0, 0, 1.0, 3.0, 3.5], bass_boost: 16, pan_8d: 40, pan_8d_speed: 0.10, reverb: 26, volume: 100 }),
  },
  vocal_hd: {
    id: "vocal_hd",
    title: "Vocal • Clarity HD",
    pill: "Vocal HD • Live",
    sub: "Voce clară în față & detalii acustice",
    fx: baseFx({ preset: "vocal_clarity", label: "Vocal HD", eq_bands: [-2.0, -0.5, 2.8, 4.5, 3.2], bass_boost: 4, reverb: 10, volume: 100 }),
  },
  audio_8d_live: {
    id: "audio_8d_live",
    title: "8D Audio • Orbital",
    pill: "8D Spatial • Live",
    sub: "Rotație binaurală completă 360°",
    fx: cloneFx(FX_PRESETS.audio_8d),
  },
  slowed_live: {
    id: "slowed_live",
    title: "Slowed + Reverb",
    pill: "Slowed + Reverb",
    sub: "0.82x Tempo + Hall Reverb atmosferic",
    fx: cloneFx(FX_PRESETS.slowed_reverb),
  },
  lofi_live: {
    id: "lofi_live",
    title: "Lo-Fi • Warm Vinyl",
    pill: "Lo-Fi Vinyl • Live",
    sub: "Textură caldă analogică & Vinyl Crackle",
    fx: cloneFx(FX_PRESETS.lofi_vinyl),
  },
};

const DEFAULT_COVER_SVG =
  "data:image/svg+xml;utf8," +
  encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="300" height="300" viewBox="0 0 300 300"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#1e2235"/><stop offset="100%" stop-color="#111522"/></linearGradient></defs><rect width="300" height="300" fill="url(#g)"/><circle cx="150" cy="150" r="76" fill="rgba(255,255,255,0.03)" stroke="rgba(255,255,255,0.1)" stroke-width="2"/><circle cx="150" cy="150" r="18" fill="#6366f1"/></svg>`
  );

const state = {
  activeView: "studio",
  currentMedia: null,
  mode: "audio",
  audioFormat: "mp3",
  audioQuality: "192",
  videoFormat: "mp4",
  videoQuality: "1080",
  sampleRate: "auto",
  channels: "2",
  fpsLimit: "60",
  videoAudioBitrate: "256",
  subtitlesMode: "none",
  loudnorm: false,
  subfolderMode: "collection",
  filenameTemplate: "artist_title",
  cookiesBrowser: "none",
  generateM3u: true,
  saveLrcFile: false,
  useSquareCover: true,

  jobs: new Map(),
  latestInlineJobId: null,
  history: [],
  selectedTrackIndices: new Set(),
  outputDir: "",

  // Direct-Download FX & Trim A/B state (Convertor ONLY)
  dlFx: cloneFx(FX_PRESETS.none),
  previewingStudioMedia: false,
  previewingDlFxOnly: false,
  convTrimA: 0,
  convTrimB: 1,

  // Live Playback Profile state (Spotify, Previews, Explore & Local Player)
  playbackProfile: "hires_24",
  livePlayingMeta: { active: false, source: "", title: "", artist: "" },

  // UI Shell, Filters & View Modes
  sidebarCollapsed: false,
  playerMuted: false,
  masterVolume: 0.8,
  prevVolume: 0.8,
  lastSearchResults: [],
  searchTypeFilter: "all",
  dlFilter: "all",
  libViewMode: "grid",
  libCatFilter: "all",

  // Dedicated Studio Efecte
  fxTracks: [],
  activeFxIndex: -1,
  fxBypass: false,
  customPresets: [],

  // Unified Music Player
  hasLoadedPlayerTrack: false,
  currentPlayingFilePath: "",
  playerTracks: [],
  filteredPlayerTracks: [],
  activePlayerIndex: -1,
  playerFilter: "all",
  playerShuffle: false,
  playerRepeat: "off",
  playerActiveTab: "visual",
  playerFx: cloneFx(FX_PRESETS.none),
  playerFxBypass: false,
  parsedKaraokeLines: [],
  isPlayingVideo: false,

  // AI Stem Splitter
  stemSourcePath: "",
  stemSourceTitle: "",
  stemMode: "2stems",
  activeStemJobId: null,
  stemMixerJob: null,
  stemAudios: [],
  stemPlaying: false,

  // Explore & Top Trending state
  exploreCatalog: [],
  explorePlatform: "spotify",
  exploreChartId: "sp_ro_top50",
  exploreCurrentChart: null,
  exploreQueueActive: false,
  explorePlaybackQueue: [],
  explorePlaybackIndex: -1,
  explorePlayingTrackKey: "",

  // Monotonic audio token to cancel stale async play calls
  audioSessionToken: 0,

  targetColor1: [99, 102, 241],
  targetColor2: [139, 92, 246],
  curColor1: [99, 102, 241],
  curColor2: [139, 92, 246],
};

const $ = (id) => document.getElementById(id);

function setSvgHidden(el, isHidden) {
  if (!el) return;
  if (isHidden) {
    el.setAttribute("hidden", "");
    el.style.display = "none";
  } else {
    el.removeAttribute("hidden");
    el.style.display = "block";
  }
}

const ICONS = {
  idle: `<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/></svg>`,
  search: `<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/></svg>`,
  youtube: `<svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor"><path d="M23.5 6.2a3 3 0 0 0-2.1-2.1C19.5 3.5 12 3.5 12 3.5s-7.5 0-9.4.6A3 3 0 0 0 .5 6.2 31.5 31.5 0 0 0 0 12a31.5 31.5 0 0 0 .5 5.8 3 3 0 0 0 2.1 2.1c1.9.6 9.4.6 9.4.6s7.5 0 9.4-.6a3 3 0 0 0 2.1-2.1c.5-1.9.5-5.8.5-5.8s0-3.9-.5-5.8zM9.6 15.6V8.4l6.3 3.6-6.3 3.6z"/></svg>`,
  spotify: `<svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor"><path d="M12 0C5.4 0 0 5.4 0 12s5.4 12 12 12 12-5.4 12-12S18.66 0 12 0zm5.52 17.34c-.24.36-.66.48-1.02.24-2.82-1.74-6.36-2.1-10.56-1.14-.42.12-.78-.18-.9-.54-.12-.42.18-.78.54-.9 4.56-1.02 8.52-.6 11.7 1.32.42.18.48.66.24 1.02zm1.44-3.3c-.3.42-.84.6-1.26.3-3.24-1.98-8.16-2.58-11.94-1.38-.48.12-.96-.12-1.14-.6-.12-.48.12-.96.6-1.14 4.38-1.32 9.78-.66 13.5 1.62.36.18.54.78.24 1.2zm.12-3.36C15.24 8.4 8.82 8.16 5.16 9.3c-.6.18-1.2-.18-1.38-.72-.18-.6.18-1.2.72-1.38 4.26-1.26 11.28-1.02 15.72 1.62.54.3.72 1.02.42 1.56-.3.42-.96.6-1.56.3z"/></svg>`,
  soundcloud: `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M17.5 19H9a7 7 0 1 1 6.71-9h1.79a4.5 4.5 0 1 1 0 9Z"/></svg>`,
  tiktok: `<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M9 12a4 4 0 1 0 4 4V4a5 5 0 0 0 5 5"/></svg>`,
  instagram: `<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="2" y="2" width="20" height="20" rx="5"/><circle cx="12" cy="12" r="4"/></svg>`,
  apple_music: `<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/></svg>`,
  deezer: `<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="4" y1="20" x2="4" y2="14"/><line x1="9" y1="20" x2="9" y2="10"/><line x1="14" y1="20" x2="14" y2="12"/><line x1="19" y1="20" x2="19" y2="6"/></svg>`,
  local: SVG_FOLDER,
};

/* ==================== IRONCLAD SINGLE-AUDIO MUTEX & MINI-PLAYER SYNC ==================== */
/**
 * Guarantees ONLY ONE audio/video engine can ever produce sound across the entire app:
 * Engines: "playerAudio" | "playerVideo" | "fxStudio" | "stemMixer" | "none"
 */
function stopAllAudioExcept(activeEngine = "none") {
  const mainAudio = $("audioElement");
  const deckB = $("audioElementDeckB");
  const mainVideo = $("mpVideoElement");
  const fxAudio = $("fxAudioElement");

  if (activeEngine !== "playerAudio" && mainAudio && !mainAudio.paused) {
    mainAudio.pause();
  }
  if (activeEngine !== "playerAudio") {
    if (typeof window.stopMpDeckBCrossfade === "function") {
      window.stopMpDeckBCrossfade();
    } else if (deckB && !deckB.paused) {
      deckB.pause();
    }
    if (window.AuraProAudio && typeof window.AuraProAudio.stopProCrossfade === "function") {
      window.AuraProAudio.stopProCrossfade();
    }
  }
  if (activeEngine !== "playerVideo" && mainVideo && !mainVideo.paused) {
    mainVideo.pause();
  }
  if (activeEngine !== "fxStudio" && fxAudio && !fxAudio.paused) {
    fxAudio.pause();
  }
  if (activeEngine !== "stemMixer" && state.stemPlaying) {
    state.stemPlaying = false;
    setSvgHidden($("stemsIconPlay"), false);
    setSvgHidden($("stemsIconPause"), true);
    const stBtnSpan = $("btnStemsPlayToggle") ? $("btnStemsPlayToggle").querySelector("span") : null;
    if (stBtnSpan) stBtnSpan.textContent = "Redă Mix";
    for (const s of state.stemAudios) {
      s.audioEl.pause();
    }
  }

  // If user stopped or started playback in another engine, clear any active studio preview loader
  if (activeEngine !== "playerAudio") {
    state.previewingStudioMedia = false;
    state.spotifyDspActive = false;
    if (typeof finishPreviewLoader === "function") finishPreviewLoader(false);
    $("btnDlFxLivePreview").classList.remove("playing");
    $("dlPreviewBtnText").textContent = "Preview cu Efecte";
  }
  if (activeEngine !== "spotifySdk" && typeof window.pauseSpotifyLiveSdk === "function") {
    window.pauseSpotifyLiveSdk();
  }

  syncMiniPlayerVisibility();
}

const VIEW_LABELS = {
  studio: "Convertor",
  explore: "Explore & Top",
  player: "Music Player",
  spotify: "Spotify Live",
  fx: "Studio Efecte",
  stems: "Separare Voce AI",
  search: "Căutare",
  queue: "Descărcări",
  library: "Bibliotecă",
};

function closeAllPopovers() {
  if ($("profilePopover")) $("profilePopover").hidden = true;
  if ($("audioPopover")) $("audioPopover").hidden = true;
}
window.closeAllPopovers = closeAllPopovers;

function syncMiniPlayerVisibility() {
  const mainAudio = $("audioElement");
  const mainVideo = $("mpVideoElement");
  const playerPlaying = Boolean((mainAudio && !mainAudio.paused) || (mainVideo && !mainVideo.paused));
  const playerBusy = Boolean(
    playerPlaying ||
    state.spotifyDspActive ||
    (typeof previewLoader !== "undefined" && previewLoader.active)
  );

  if ($("navPlayingDot")) $("navPlayingDot").hidden = !playerPlaying;
  if ($("btnClosePlayer")) $("btnClosePlayer").hidden = !state.hasLoadedPlayerTrack;

  const spConnected = typeof window.isSpotifyLiveConnected === "function" && window.isSpotifyLiveConnected();
  const spPlaying = typeof window.isSpotifyLivePlaying === "function" && window.isSpotifyLivePlaying();
  const spHasTrack = typeof window.hasActiveSpotifyTrack === "function" && window.hasActiveSpotifyTrack();
  const useSpBar =
    spConnected &&
    !playerBusy &&
    (state.activeView === "spotify" || spPlaying || (spHasTrack && !state.hasLoadedPlayerTrack));

  if ($("spPlayerBar")) $("spPlayerBar").hidden = !useSpBar;
  if ($("studioPlayer")) $("studioPlayer").hidden = useSpBar;
  document.body.classList.toggle("has-mini-player", true);
}
window.syncMiniPlayerVisibility = syncMiniPlayerVisibility;

function switchView(viewName) {
  const prevView = state.activeView;
  state.activeView = viewName;
  const allViews = ["studio", "explore", "player", "spotify", "fx", "stems", "search", "queue", "library"];
  for (const v of allViews) {
    const pane = $(`view${v.charAt(0).toUpperCase() + v.slice(1)}`);
    const btn = $(`nav${v.charAt(0).toUpperCase() + v.slice(1)}`);
    if (pane) {
      pane.hidden = v !== viewName;
    }
    if (btn) btn.classList.toggle("active", v === viewName);
  }

  if ($("topBreadcrumb")) {
    $("topBreadcrumb").textContent = VIEW_LABELS[viewName] || "Aura Music";
  }

  closeAllPopovers();
  document.body.classList.toggle("spotify-live-active", viewName === "spotify");
  if (typeof window.syncAuroraLoopState === "function") window.syncAuroraLoopState();

  // Context-aware top Omnibar: visible in Convertor & Căutare
  const showOmni = ["studio", "search"].includes(viewName);
  $("commandHeader").hidden = !showOmni;
  if ($("convSubbar")) $("convSubbar").hidden = viewName !== "studio";
  if ($("searchSubbar")) $("searchSubbar").hidden = viewName !== "search";

  applyReactiveTheme(viewName);
  syncMiniPlayerVisibility();
  if (window.AuraAchievements && viewName && viewName !== prevView) {
    window.AuraAchievements.track("view_visit", { view: viewName });
  }

  if (viewName === "studio") requestAnimationFrame(drawConvTrimWaveform);
  if (viewName === "fx") requestAnimationFrame(drawFxWaveform);
  if (viewName === "stems") requestAnimationFrame(drawStemsWaveform);
  if (viewName === "player") loadPlayerLibrary(false);
  if (viewName === "explore") ensureExploreInitialized();
  if (viewName === "spotify") {
    try {
      const a = $("audioElement");
      if (playerDsp && playerDsp.ctx && playerDsp.ctx.state === "running" && (!a || a.paused)) {
        playerDsp.ctx.suspend().catch(() => {});
      }
      const fa = $("fxAudioElement");
      if (fxStudioDsp && fxStudioDsp.ctx && fxStudioDsp.ctx.state === "running" && (!fa || fa.paused)) {
        fxStudioDsp.ctx.suspend().catch(() => {});
      }
    } catch (_) {}
    if (typeof window.onOpenSpotifyLiveTab === "function") {
      window.onOpenSpotifyLiveTab();
    }
  } else if (prevView === "spotify" && !state.ecoRamMode) {
    fetch("/api/system/trim-ram", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ low_memory: false, trim: false }),
    }).catch(() => {});
  }
}

/* ==================== HELPERS & SUBTLE AMBIENT SHADER ==================== */
function formatDuration(sec) {
  sec = Math.max(0, Math.round(Number(sec) || 0));
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}` : `${m}:${String(s).padStart(2, "0")}`;
}

function resolveCoverSrc(url) {
  if (!url) return DEFAULT_COVER_SVG;
  if (window.AURA_RESOLVE_IMG_URL) return window.AURA_RESOLVE_IMG_URL(url, DEFAULT_COVER_SVG);
  if (url.startsWith("/api/") || url.startsWith("data:") || url.startsWith("blob:")) return url;
  return `/api/proxy-image?url=${encodeURIComponent(url)}`;
}

function resolveMediaStreamSrc(pathOrUrl) {
  if (!pathOrUrl) return "";
  if (window.AURA_RESOLVE_STREAM_URL) return window.AURA_RESOLVE_STREAM_URL(pathOrUrl);
  if (pathOrUrl.startsWith("blob:") || pathOrUrl.startsWith("http") || pathOrUrl.startsWith("/api/")) return pathOrUrl;
  return `/api/stream?path=${encodeURIComponent(pathOrUrl)}`;
}

function showToast(msg) {
  const el = document.createElement("div");
  el.className = "toast";
  el.innerHTML = `<span class="toast-ico">${SVG_FX}</span><span></span>`;
  el.querySelector("span:last-child").textContent = msg;
  $("toastStack").appendChild(el);
  setTimeout(() => {
    el.style.opacity = "0";
    el.style.transform = "translateY(6px)";
    el.style.transition = "all 0.2s ease";
    setTimeout(() => el.remove(), 220);
  }, 2800);
}
window.showToast = showToast;

function detectPlatform(val) {
  const s = (val || "").trim().toLowerCase();
  if (!s) return "idle";
  if (s.includes("spotify.com/") || s.includes("spotify.link/") || s.startsWith("spotify:")) return "spotify";
  if (s.includes("youtube.com/") || s.includes("youtu.be/")) return "youtube";
  if (s.includes("soundcloud.com/")) return "soundcloud";
  if (s.includes("tiktok.com/")) return "tiktok";
  if (s.includes("instagram.com/") || s.includes("instagr.am/")) return "instagram";
  if (s.includes("music.apple.com/")) return "apple_music";
  if (s.includes("deezer.com/") || s.includes("deezer.page.link/")) return "deezer";
  if (s.includes("bandcamp.com/")) return "soundcloud";
  if (/^[a-z]:\\/i.test(s)) return "local";
  if (s.startsWith("http://") || s.startsWith("https://")) return "youtube";
  return "search";
}

function isFxNonTrivial(f) {
  if (!f) return false;
  const hasEq = Array.isArray(f.eq_bands) && f.eq_bands.some((g) => Math.abs(g) >= 0.25);
  return (
    Math.abs((f.speed ?? 1) - 1.0) >= 0.01 ||
    (f.reverb ?? 0) >= 0.5 ||
    (f.pitch_enabled && Math.abs(f.pitch_semitones || 0) >= 0.1) ||
    (f.bass_boost ?? 0) >= 0.5 ||
    (f.pan_8d ?? 0) >= 1 ||
    (f.muffled ?? 0) >= 1 ||
    (f.vinyl_crackle ?? 0) >= 1 ||
    hasEq ||
    Math.abs((f.volume ?? 100) - 100) >= 1
  );
}

function describeFxShort(f) {
  if (!isFxNonTrivial(f)) return "Original";
  if (f.preset && FX_PRESETS[f.preset] && FX_PRESETS[f.preset].label) return FX_PRESETS[f.preset].label;
  const customMatch = state.customPresets.find((p) => p.id === f.preset);
  if (customMatch) return customMatch.name;
  const parts = [];
  if (f.speed < 0.98) parts.push("Slowed");
  else if (f.speed > 1.02) parts.push(`${f.speed.toFixed(2)}x`);
  if (f.pan_8d >= 10) parts.push("8D");
  if (f.muffled >= 15) parts.push("Underwater");
  if (f.vinyl_crackle >= 12) parts.push("Lo-Fi");
  if (f.reverb >= 8) parts.push("Reverb");
  if (f.bass_boost >= 15) parts.push("Bass");
  return parts.join("+") || "Custom";
}

function muffledPctToHz(pct) {
  const c = Math.max(0, Math.min(100, Number(pct) || 0));
  return 18000 * Math.pow(260 / 18000, c / 100);
}

/* ==================== REACTIVE VIEW & PLATFORM GLOW THEMES ==================== */
const VIEW_THEMES = {
  studio:  { c1: [99, 102, 241],  c2: [139, 92, 246] },  // Convertor Indigo / Violet
  explore: { c1: [249, 115, 22],  c2: [251, 146, 60] },  // Explore Orange / Emerald
  player:  { c1: [14, 165, 233],  c2: [56, 189, 248] },  // Music Player Sky
  spotify: { c1: [29, 185, 84],   c2: [16, 185, 129] },  // Spotify Live Emerald
  fx:      { c1: [217, 70, 239],  c2: [168, 85, 247] },  // Studio Efecte Fuchsia
  stems:   { c1: [16, 185, 129],  c2: [20, 184, 166] },  // Separare Voce AI Teal/Emerald
  search:  { c1: [244, 63, 94],   c2: [251, 113, 133] }, // Căutare Rose
  queue:   { c1: [59, 130, 246],  c2: [96, 165, 250] },  // Descărcări Blue
  library: { c1: [245, 158, 11],  c2: [251, 191, 36] },  // Bibliotecă Amber
};

const PLATFORM_THEMES = {
  youtube:     { c1: [255, 42, 75],   c2: [225, 29, 72] },   // YouTube Crimson Red Glow
  spotify:     { c1: [29, 185, 84],   c2: [16, 185, 129] },  // Spotify Emerald Glow
  soundcloud:  { c1: [255, 85, 0],    c2: [249, 115, 22] },  // SoundCloud Sunset Orange Glow
  tiktok:      { c1: [0, 242, 234],   c2: [255, 0, 80] },    // TikTok Cyber Cyan/Magenta Glow
  instagram:   { c1: [225, 48, 108],  c2: [247, 119, 55] },  // Instagram Sunset Rose/Orange Glow
  apple_music: { c1: [250, 36, 60],   c2: [251, 113, 133] }, // Apple Music Ruby Glow
  deezer:      { c1: [162, 56, 255],  c2: [192, 132, 252] }, // Deezer Ultraviolet Glow
  local:       { c1: [245, 158, 11],  c2: [251, 191, 36] },  // Local Studio Mastering Gold
};

function setCssAccentPalette(c1, c2) {
  const root = document.documentElement;
  root.style.setProperty("--ac-r", String(c1[0]));
  root.style.setProperty("--ac-g", String(c1[1]));
  root.style.setProperty("--ac-b", String(c1[2]));
  root.style.setProperty("--ac2-r", String(c2[0]));
  root.style.setProperty("--ac2-g", String(c2[1]));
  root.style.setProperty("--ac2-b", String(c2[2]));
  state.targetColor1 = [...c1];
  state.targetColor2 = [...c2];
}
window.setCssAccentPalette = setCssAccentPalette;

function applyReactiveTheme(viewName = state.activeView, platformOverride = null) {
  const v = viewName || "studio";
  document.body.dataset.view = v;

  let plat = platformOverride;
  if (!plat && (v === "studio" || v === "search")) {
    const typedPlat = detectPlatform($("urlInput") ? $("urlInput").value : "");
    if (PLATFORM_THEMES[typedPlat]) {
      plat = typedPlat;
    } else if (v === "studio" && state.currentMedia && PLATFORM_THEMES[state.currentMedia.platform]) {
      plat = state.currentMedia.platform;
    }
  }

  document.body.dataset.platform = plat || "idle";

  const customTheme = window.AuraAchievements && typeof window.AuraAchievements.getActiveThemeOverride === "function"
    ? window.AuraAchievements.getActiveThemeOverride()
    : null;
  if (customTheme && Array.isArray(customTheme.c1) && Array.isArray(customTheme.c2)) {
    if (!customTheme.prismatic) setCssAccentPalette(customTheme.c1, customTheme.c2);
    return;
  }

  if (plat && PLATFORM_THEMES[plat] && (v === "studio" || v === "search")) {
    setCssAccentPalette(PLATFORM_THEMES[plat].c1, PLATFORM_THEMES[plat].c2);
  } else if (v === "explore") {
    const ep = state.explorePlatform === "youtube" ? PLATFORM_THEMES.youtube : PLATFORM_THEMES.spotify;
    setCssAccentPalette(ep.c1, ep.c2);
  } else {
    const vt = VIEW_THEMES[v] || VIEW_THEMES.studio;
    setCssAccentPalette(vt.c1, vt.c2);
  }
}
window.applyReactiveTheme = applyReactiveTheme;

function initAurora() {
  const canvas = $("auroraCanvas");
  const ctx = canvas.getContext("2d");
  // Low-memory offscreen-sized buffer (280x160 scaled smoothly by GPU) -> 36x less RAM than 1080p!
  canvas.width = 280;
  canvas.height = 160;

  let t = 0;
  let lastFrame = 0;
  let auroraRafId = null;

  function shouldRun() {
    return !document.hidden && !state.ecoRamMode && state.activeView !== "spotify";
  }

  function draw(now) {
    if (!shouldRun()) {
      auroraRafId = null;
      return;
    }
    auroraRafId = requestAnimationFrame(draw);
    if (now - lastFrame < 50) return; // Smooth ~20 FPS ambient mesh (minimal CPU/GPU)
    lastFrame = now;

    t += 0.015;
    for (let i = 0; i < 3; i++) {
      state.curColor1[i] += (state.targetColor1[i] - state.curColor1[i]) * 0.12;
      state.curColor2[i] += (state.targetColor2[i] - state.curColor2[i]) * 0.12;
    }
    const [r1, g1, b1] = state.curColor1.map(Math.round);
    const [r2, g2, b2] = state.curColor2.map(Math.round);

    const w = canvas.width, h = canvas.height;
    ctx.clearRect(0, 0, w, h);

    const gA = ctx.createRadialGradient(
      w * (0.24 + Math.sin(t) * 0.09), h * (0.16 + Math.cos(t * 0.8) * 0.08), 4,
      w * 0.28, h * 0.24, Math.max(w, h) * 0.65
    );
    gA.addColorStop(0, `rgba(${r1},${g1},${b1},0.24)`);
    gA.addColorStop(0.55, `rgba(${r1},${g1},${b1},0.07)`);
    gA.addColorStop(1, "rgba(8,10,15,0)");

    const gB = ctx.createRadialGradient(
      w * (0.8 + Math.cos(t * 0.9) * 0.08), h * (0.78 + Math.sin(t * 1.1) * 0.08), 4,
      w * 0.76, h * 0.74, Math.max(w, h) * 0.58
    );
    gB.addColorStop(0, `rgba(${r2},${g2},${b2},0.18)`);
    gB.addColorStop(0.55, `rgba(${r2},${g2},${b2},0.05)`);
    gB.addColorStop(1, "rgba(8,10,15,0)");

    ctx.fillStyle = gA;
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = gB;
    ctx.fillRect(0, 0, w, h);
  }

  window.syncAuroraLoopState = function syncAuroraLoopState() {
    if (shouldRun()) {
      if (canvas.width !== 280 || canvas.height !== 160) {
        canvas.width = 280;
        canvas.height = 160;
      }
      if (!auroraRafId) {
        auroraRafId = requestAnimationFrame(draw);
      }
    } else {
      if (auroraRafId) {
        cancelAnimationFrame(auroraRafId);
        auroraRafId = null;
      }
      ctx.clearRect(0, 0, canvas.width, canvas.height);
    }
  };

  document.addEventListener("visibilitychange", () => {
    window.syncAuroraLoopState();
  });

  window.syncAuroraLoopState();
}

function extractPalette(imgEl) {
  if (state.activeView !== "player") return;
  try {
    const c = document.createElement("canvas");
    const ctx = c.getContext("2d", { willReadFrequently: true });
    c.width = 32;
    c.height = 32;
    ctx.drawImage(imgEl, 0, 0, 32, 32);
    const d = ctx.getImageData(0, 0, 32, 32).data;
    const list = [];
    for (let i = 0; i < d.length; i += 16) {
      const r = d[i], g = d[i + 1], b = d[i + 2];
      const max = Math.max(r, g, b), min = Math.min(r, g, b);
      const lum = (max + min) / 2;
      const sat = max ? (max - min) / max : 0;
      if (lum > 40 && lum < 225 && sat > 0.3) {
        list.push({ r, g, b, s: sat });
      }
    }
    if (list.length > 3) {
      list.sort((a, b) => b.s - a.s);
      const p1 = list[0];
      const blend = (cVal, base) => Math.round(cVal * 0.65 + base * 0.35);
      const c1 = [blend(p1.r, 6), blend(p1.g, 182), blend(p1.b, 212)];
      const c2 = [blend(p1.r, 59), blend(p1.g, 130), blend(p1.b, 246)];
      setCssAccentPalette(c1, c2);
    }
  } catch (_) {}
}

const particles = [];
let particleCanvas = null;
let particleCtx = null;
let particleRafId = null;

function initParticles() {
  particleCanvas = $("fxCanvas");
  if (!particleCanvas) return;
  particleCtx = particleCanvas.getContext("2d");
  // Keep 0x0 backing store when idle -> 0 bytes GPU/RAM until burst() is actually triggered
  particleCanvas.width = 0;
  particleCanvas.height = 0;
  window.addEventListener("resize", () => {
    if (particleCanvas && particles.length > 0) {
      particleCanvas.width = window.innerWidth;
      particleCanvas.height = window.innerHeight;
    }
  });
  initGlobalMicroAnimations();
}

function releaseParticlesCanvas() {
  particles.length = 0;
  if (particleRafId) {
    cancelAnimationFrame(particleRafId);
    particleRafId = null;
  }
  if (particleCanvas) {
    particleCanvas.width = 0;
    particleCanvas.height = 0;
  }
}

function _ensureFxCanvasReady() {
  if (state.ecoRamMode || !particleCanvas || !particleCtx) return false;
  if (particleCanvas.width !== window.innerWidth || particleCanvas.height !== window.innerHeight) {
    particleCanvas.width = window.innerWidth;
    particleCanvas.height = window.innerHeight;
  }
  return true;
}

function _kickParticlesLoop() {
  if (!particleRafId) {
    particleRafId = requestAnimationFrame(runParticlesLoop);
  }
}

function _drawMiniHeart(ctx, sz) {
  ctx.beginPath();
  ctx.moveTo(0, sz * 0.35);
  ctx.bezierCurveTo(-sz * 0.95, -sz * 0.35, -sz * 0.85, -sz * 1.15, 0, -sz * 0.45);
  ctx.bezierCurveTo(sz * 0.85, -sz * 1.15, sz * 0.95, -sz * 0.35, 0, sz * 0.35);
  ctx.closePath();
  ctx.fill();
}

function _drawMiniStar(ctx, sz) {
  ctx.beginPath();
  const spikes = 4;
  const inner = sz * 0.36;
  for (let i = 0; i < spikes * 2; i++) {
    const r = i % 2 === 0 ? sz : inner;
    const ang = (i * Math.PI) / spikes - Math.PI / 2;
    const px = Math.cos(ang) * r;
    const py = Math.sin(ang) * r;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
  ctx.fill();
}

function runParticlesLoop() {
  if (!particleCtx || !particleCanvas) {
    particleRafId = null;
    return;
  }
  particleCtx.clearRect(0, 0, particleCanvas.width, particleCanvas.height);
  if (state.ecoRamMode || !particles.length) {
    releaseParticlesCanvas();
    return;
  }
  for (let i = particles.length - 1; i >= 0; i--) {
    const p = particles[i];
    p.x += p.vx || 0;
    p.y += p.vy || 0;
    p.vy = (p.vy || 0) + (p.gravity !== undefined ? p.gravity : 0.15);
    p.vx = (p.vx || 0) * (p.drag !== undefined ? p.drag : 0.985);
    p.rot = (p.rot || 0) + (p.vrot || 0);
    p.life -= p.decay || 0.022;
    if (p.shape === "ring" || p.shape === "wave") {
      p.radius = (p.radius || 8) + (p.vRadius || 2.8);
    }
    if (p.life <= 0) {
      particles.splice(i, 1);
      continue;
    }
    particleCtx.save();
    particleCtx.globalAlpha = Math.max(0, Math.min(1, p.life));
    particleCtx.translate(p.x, p.y);
    particleCtx.rotate(p.rot || 0);
    particleCtx.fillStyle = p.color;
    particleCtx.strokeStyle = p.color;
    if (p.shape === "rect") {
      particleCtx.fillRect(-p.size, -p.size * 0.65, p.size * 2, p.size * 1.3);
    } else if (p.shape === "heart") {
      const sc = 0.72 + Math.sin(Math.min(1, 1 - p.life) * Math.PI) * 0.45;
      particleCtx.scale(sc, sc);
      _drawMiniHeart(particleCtx, p.size);
    } else if (p.shape === "star") {
      _drawMiniStar(particleCtx, p.size);
    } else if (p.shape === "streak") {
      particleCtx.lineWidth = Math.max(1.2, p.size * 0.55);
      particleCtx.lineCap = "round";
      particleCtx.beginPath();
      particleCtx.moveTo(-p.size * 2.2, 0);
      particleCtx.lineTo(p.size * 2.2, 0);
      particleCtx.stroke();
    } else if (p.shape === "ring") {
      particleCtx.lineWidth = Math.max(1.2, (p.lineWidth || 2.4) * p.life);
      particleCtx.beginPath();
      particleCtx.arc(0, 0, p.radius || 10, 0, Math.PI * 2);
      particleCtx.stroke();
    } else if (p.shape === "wave") {
      particleCtx.lineWidth = Math.max(1.4, 2.6 * p.life);
      particleCtx.lineCap = "round";
      particleCtx.beginPath();
      particleCtx.arc(0, 0, p.radius || 8, -0.75, 0.75);
      particleCtx.stroke();
    } else {
      particleCtx.beginPath();
      particleCtx.arc(0, 0, p.size, 0, Math.PI * 2);
      particleCtx.fill();
    }
    particleCtx.restore();
  }
  particleCtx.globalAlpha = 1;
  if (particles.length > 0) {
    particleRafId = requestAnimationFrame(runParticlesLoop);
  } else {
    releaseParticlesCanvas();
  }
}

const CONFETTI_COLORS = ["#818cf8", "#38bdf8", "#34d399", "#f472b6", "#fbbf24", "#c084fc"];

function _centerOf(el) {
  if (!el || typeof el.getBoundingClientRect !== "function") {
    return { x: window.innerWidth * 0.5, y: window.innerHeight * 0.5 };
  }
  const r = el.getBoundingClientRect();
  return {
    x: r.width > 0 ? r.left + r.width / 2 : window.innerWidth * 0.5,
    y: r.height > 0 ? r.top + r.height / 2 : window.innerHeight * 0.5,
  };
}

function _playAnimClass(el, cls, durMs = 520) {
  if (!el) return;
  el.classList.remove(cls);
  void el.offsetWidth;
  el.classList.add(cls);
  clearTimeout(el._auraAnimTimer);
  el._auraAnimTimer = setTimeout(() => el.classList.remove(cls), durMs + 60);
}

function burst(el, count = 24) {
  if (!el || !_ensureFxCanvasReady()) return;
  const { x: cx, y: cy } = _centerOf(el);
  for (let i = 0; i < count; i++) {
    const a = Math.random() * Math.PI * 2;
    const sp = 2.2 + Math.random() * 6.2;
    particles.push({
      x: cx,
      y: cy,
      vx: Math.cos(a) * sp,
      vy: Math.sin(a) * sp - 2.4,
      size: 2.2 + Math.random() * 3.0,
      color: CONFETTI_COLORS[i % CONFETTI_COLORS.length],
      shape: i % 3 === 0 ? "star" : (i % 2 === 0 ? "rect" : "dot"),
      rot: Math.random() * Math.PI,
      vrot: (Math.random() - 0.5) * 0.25,
      life: 1,
    });
  }
  _kickParticlesLoop();
}
window.burst = burst;

/* =========================================================================
   AURA KINETIC MICRO-FX SYSTEM (Hearts, Shuffle, Repeat, Play, Skip, Ripple)
   ========================================================================= */
window.AuraFX = {
  popClass: _playAnimClass,

  ripple(el, ev) {
    if (!el || state.ecoRamMode) return;
    const style = window.getComputedStyle(el);
    if (style.position === "static") el.classList.add("aura-ripple-host");
    const r = el.getBoundingClientRect();
    if (r.width < 12 || r.height < 12) return;
    const wave = document.createElement("span");
    wave.className = "aura-ripple-wave";
    const lx = ev && typeof ev.clientX === "number" ? ev.clientX - r.left : r.width / 2;
    const ly = ev && typeof ev.clientY === "number" ? ev.clientY - r.top : r.height / 2;
    wave.style.left = `${lx}px`;
    wave.style.top = `${ly}px`;
    el.appendChild(wave);
    setTimeout(() => wave.remove(), 500);
  },

  like(el, isLiked = true) {
    if (!el) return;
    el.classList.remove("anim-heart-pop", "anim-heart-unlike");
    _playAnimClass(el, isLiked ? "anim-heart-pop" : "anim-heart-unlike", isLiked ? 540 : 360);
    if (!_ensureFxCanvasReady()) return;
    const { x: cx, y: cy } = _centerOf(el);
    if (isLiked) {
      const palette = ["#1ed760", "#38f27f", "#fb7185", "#f472b6", "#ffffff"];
      particles.push({ x: cx, y: cy, vx: 0, vy: 0, gravity: 0, shape: "ring", radius: 8, vRadius: 2.6, lineWidth: 2.8, color: "#1ed760", life: 0.9, decay: 0.045 });
      for (let i = 0; i < 16; i++) {
        const ang = -Math.PI / 2 + (Math.random() - 0.5) * Math.PI * 1.45;
        const spd = 1.6 + Math.random() * 4.2;
        particles.push({
          x: cx + (Math.random() - 0.5) * 6,
          y: cy + (Math.random() - 0.5) * 4,
          vx: Math.cos(ang) * spd,
          vy: Math.sin(ang) * spd - 1.2,
          gravity: -0.025, // Hearts float gently upward!
          drag: 0.97,
          size: i % 2 === 0 ? 5.2 + Math.random() * 3.4 : 3.2 + Math.random() * 2.4,
          color: palette[i % palette.length],
          shape: i % 3 === 0 ? "star" : (i % 3 === 1 ? "heart" : "dot"),
          rot: (Math.random() - 0.5) * 0.5,
          vrot: (Math.random() - 0.5) * 0.08,
          life: 1,
          decay: 0.022 + Math.random() * 0.012,
        });
      }
    } else {
      for (let i = 0; i < 7; i++) {
        const ang = Math.PI / 2 + (Math.random() - 0.5) * 1.6;
        particles.push({
          x: cx,
          y: cy,
          vx: Math.cos(ang) * (1.1 + Math.random() * 1.8),
          vy: Math.sin(ang) * (1.2 + Math.random() * 1.6),
          gravity: 0.08,
          size: 2.2 + Math.random() * 1.6,
          color: "#94a3b8",
          shape: "dot",
          life: 0.72,
          decay: 0.036,
        });
      }
    }
    _kickParticlesLoop();
  },

  shuffle(el, isOn = true) {
    if (!el) return;
    _playAnimClass(el, "anim-shuffle-pop", 460);
    if (!_ensureFxCanvasReady()) return;
    const { x: cx, y: cy } = _centerOf(el);
    const cols = isOn ? ["#38bdf8", "#818cf8", "#38f27f", "#e879f9"] : ["#94a3b8", "#64748b"];
    if (isOn) {
      particles.push({ x: cx, y: cy, vx: 0, vy: 0, gravity: 0, shape: "ring", radius: 6, vRadius: 2.3, lineWidth: 2.4, color: "#38bdf8", life: 0.85, decay: 0.048 });
    }
    // Criss-crossing spark arcs
    const count = isOn ? 14 : 6;
    for (let i = 0; i < count; i++) {
      const side = i % 2 === 0 ? 1 : -1;
      const diag = (i % 4 < 2 ? -0.55 : 0.55) + (Math.random() - 0.5) * 0.35;
      const spd = 2.4 + Math.random() * 3.8;
      particles.push({
        x: cx,
        y: cy,
        vx: Math.cos(diag) * spd * side,
        vy: Math.sin(diag) * spd,
        gravity: 0.04,
        drag: 0.95,
        size: i % 2 === 0 ? 3.8 : 2.6,
        color: cols[i % cols.length],
        shape: i % 3 === 0 ? "star" : "streak",
        rot: Math.atan2(Math.sin(diag), Math.cos(diag) * side),
        vrot: 0,
        life: 0.95,
        decay: 0.034,
      });
    }
    _kickParticlesLoop();
  },

  repeat(el, mode = "all") {
    if (!el) return;
    _playAnimClass(el, "anim-repeat-spin", 520);
    const dot = el.querySelector(".rep-one-dot");
    if (dot && !dot.hidden) _playAnimClass(dot, "anim-badge-bounce", 380);
    if (!_ensureFxCanvasReady()) return;
    const { x: cx, y: cy } = _centerOf(el);
    const isOff = mode === "off";
    const col = mode === "one" || mode === "track" ? "#fbbf24" : (isOff ? "#94a3b8" : "#a78bfa");
    particles.push({ x: cx, y: cy, vx: 0, vy: 0, gravity: 0, shape: "ring", radius: 7, vRadius: 2.2, lineWidth: 2.3, color: col, life: 0.85, decay: 0.048 });
    const count = isOff ? 5 : 10;
    for (let i = 0; i < count; i++) {
      const ang = (i / count) * Math.PI * 2;
      const spd = 1.9 + Math.random() * 2.4;
      particles.push({
        x: cx + Math.cos(ang) * 8,
        y: cy + Math.sin(ang) * 8,
        vx: Math.cos(ang + 0.5) * spd,
        vy: Math.sin(ang + 0.5) * spd,
        gravity: 0.02,
        drag: 0.95,
        size: i % 2 === 0 ? 3.5 : 2.2,
        color: i % 2 === 0 ? col : "#ffffff",
        shape: i % 2 === 0 ? "star" : "dot",
        life: 0.9,
        decay: 0.034,
      });
    }
    _kickParticlesLoop();
  },

  play(el, isPlaying = true) {
    if (!el) return;
    _playAnimClass(el, "anim-play-pulse", 400);
    if (!_ensureFxCanvasReady()) return;
    const { x: cx, y: cy } = _centerOf(el);
    const isSpotify = el.id === "btnSpTogglePlay";
    const col = isSpotify ? "#1ed760" : "#818cf8";
    particles.push({ x: cx, y: cy, vx: 0, vy: 0, gravity: 0, shape: "ring", radius: 14, vRadius: isPlaying ? 3.0 : 2.0, lineWidth: 2.6, color: col, life: 0.88, decay: 0.044 });
    if (isPlaying) {
      particles.push({ x: cx, y: cy, vx: 0, vy: 0, gravity: 0, shape: "ring", radius: 10, vRadius: 1.9, lineWidth: 1.8, color: "#ffffff", life: 0.72, decay: 0.038 });
      for (let i = 0; i < 8; i++) {
        const ang = (i / 8) * Math.PI * 2 + Math.random() * 0.25;
        particles.push({
          x: cx + Math.cos(ang) * 14,
          y: cy + Math.sin(ang) * 14,
          vx: Math.cos(ang) * (2.0 + Math.random() * 2.2),
          vy: Math.sin(ang) * (2.0 + Math.random() * 2.2),
          gravity: 0,
          drag: 0.94,
          size: 2.6,
          color: i % 2 === 0 ? col : "#ffffff",
          shape: "star",
          life: 0.85,
          decay: 0.038,
        });
      }
    }
    _kickParticlesLoop();
  },

  skip(el, dir = 1) {
    if (!el) return;
    _playAnimClass(el, dir >= 0 ? "anim-nudge-right" : "anim-nudge-left", 340);
    if (!_ensureFxCanvasReady()) return;
    const { x: cx, y: cy } = _centerOf(el);
    for (let i = 0; i < 6; i++) {
      particles.push({
        x: cx,
        y: cy + (Math.random() - 0.5) * 10,
        vx: dir * (3.0 + Math.random() * 3.8),
        vy: (Math.random() - 0.5) * 1.4,
        gravity: 0,
        drag: 0.92,
        size: 2.4 + Math.random() * 1.4,
        color: i % 2 === 0 ? "#ffffff" : "#38bdf8",
        shape: "streak",
        rot: 0,
        life: 0.82,
        decay: 0.052,
      });
    }
    _kickParticlesLoop();
  },

  mute(el, isMuted = true) {
    if (!el) return;
    el.classList.remove("anim-mute-shake", "anim-play-pulse");
    _playAnimClass(el, isMuted ? "anim-mute-shake" : "anim-play-pulse", 360);
    if (!_ensureFxCanvasReady()) return;
    const { x: cx, y: cy } = _centerOf(el);
    if (isMuted) {
      particles.push({ x: cx, y: cy, vx: 0, vy: 0, gravity: 0, shape: "ring", radius: 6, vRadius: 1.9, lineWidth: 2.2, color: "#fb7185", life: 0.78, decay: 0.055 });
    } else {
      particles.push({ x: cx + 4, y: cy, vx: 0.6, vy: 0, gravity: 0, shape: "wave", radius: 8, vRadius: 2.0, color: "#38f27f", life: 0.85, decay: 0.048 });
      particles.push({ x: cx + 4, y: cy, vx: 0.3, vy: 0, gravity: 0, shape: "wave", radius: 13, vRadius: 2.4, color: "#38bdf8", life: 0.72, decay: 0.044 });
    }
    _kickParticlesLoop();
  },

  boost(el) {
    if (!el) return;
    _playAnimClass(el, "anim-magic-pop", 420);
    if (!_ensureFxCanvasReady()) return;
    const { x: cx, y: cy } = _centerOf(el);
    const cols = ["#fbbf24", "#f59e0b", "#fb7185", "#e879f9", "#ffffff"];
    particles.push({ x: cx, y: cy, vx: 0, vy: 0, gravity: 0, shape: "ring", radius: 8, vRadius: 3.1, lineWidth: 2.8, color: "#fbbf24", life: 0.92, decay: 0.044 });
    for (let i = 0; i < 14; i++) {
      const ang = Math.random() * Math.PI * 2;
      const spd = 2.4 + Math.random() * 4.8;
      particles.push({
        x: cx,
        y: cy,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd - 0.8,
        gravity: 0.04,
        drag: 0.95,
        size: 3.2 + Math.random() * 2.6,
        color: cols[i % cols.length],
        shape: i % 2 === 0 ? "star" : "streak",
        rot: ang,
        life: 0.95,
        decay: 0.032,
      });
    }
    _kickParticlesLoop();
  },

  magic(el, accentHex = "#e879f9") {
    if (!el) return;
    _playAnimClass(el, "anim-magic-pop", 420);
    if (!_ensureFxCanvasReady()) return;
    const { x: cx, y: cy } = _centerOf(el);
    const cols = [accentHex, "#38bdf8", "#c084fc", "#ffffff"];
    for (let i = 0; i < 10; i++) {
      const ang = Math.random() * Math.PI * 2;
      const spd = 1.6 + Math.random() * 3.4;
      particles.push({
        x: cx + (Math.random() - 0.5) * 14,
        y: cy + (Math.random() - 0.5) * 8,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd - 1.1,
        gravity: -0.02,
        drag: 0.96,
        size: 3.2 + Math.random() * 2.4,
        color: cols[i % cols.length],
        shape: i % 2 === 0 ? "star" : "dot",
        life: 0.92,
        decay: 0.032,
      });
    }
    _kickParticlesLoop();
  },

  nav(el) {
    if (!el) return;
    const ico = el.querySelector("svg, .nav-ico") || el;
    _playAnimClass(ico, "anim-nav-pop", 380);
  },

  rowFlash(el) {
    if (!el) return;
    _playAnimClass(el, "anim-row-flash", 560);
  },
};

function initGlobalMicroAnimations() {
  if (document.body.dataset.auraFxBound === "1") return;
  document.body.dataset.auraFxBound = "1";

  const RIPPLE_SEL = [
    ".primary-cta",
    ".mini-btn",
    ".mp-jump-chip",
    ".fx-preset-chip",
    ".ai-mix-badge",
    ".spw-launch-stories-btn",
    ".spw-poster-cta",
    ".sp-device-pill",
    ".dock-fx-pill",
    ".sp-tab-btn",
    ".nav-item",
    ".ap-prof-opt",
    ".mp-f-pill",
    ".exp-plat-btn",
    ".m-btn",
  ].join(",");

  document.addEventListener("pointerdown", (e) => {
    const target = e.target && e.target.closest ? e.target.closest(RIPPLE_SEL) : null;
    if (target && !target.disabled) {
      window.AuraFX.ripple(target, e);
    }
  });

  document.addEventListener("click", (e) => {
    const el = e.target && e.target.closest ? e.target : null;
    if (!el) return;
    const navBtn = el.closest(".nav-item");
    if (navBtn) window.AuraFX.nav(navBtn);

    const magicBtn = el.closest(".fx-preset-chip, .ai-mix-badge, .dock-fx-pill, .ap-prof-opt, #btnSpNowDsp, #btnMpSendToFx, #btnMpSendToStems");
    if (magicBtn) {
      const col = magicBtn.id === "btnMpSendToStems" ? "#34d399" : "#e879f9";
      window.AuraFX.magic(magicBtn, col);
    }

    const trackRow = el.closest(".sp-track-row, .mp-track-row, .exp-row");
    if (trackRow && !el.closest("button")) {
      window.AuraFX.rowFlash(trackRow);
    }
  });
}

window.refreshLiveRamReadout = async function refreshLiveRamReadout() {
  try {
    const r = await fetch("/api/system/ram");
    if (!r.ok) return;
    const d = await r.json();
    if (d && typeof d.ram_mb === "number" && $("ecoRamVal")) {
      $("ecoRamVal").textContent = `${d.ram_mb} MB`;
      if ($("btnEcoRamTop")) {
        $("btnEcoRamTop").title = `Memorie activă Aura Music: ${d.ram_mb} MB (${d.process_count || 1} procese) — Click pentru comutare Eco RAM & eliberare memorie`;
      }
    }
  } catch (_) {}
};

window.toggleEcoRamMode = async function toggleEcoRamMode(forceVal = null) {
  const next = forceVal === null ? !state.ecoRamMode : Boolean(forceVal);
  state.ecoRamMode = next;
  document.body.classList.toggle("eco-ram-mode", next);
  try { localStorage.setItem("aura_eco_ram", next ? "1" : "0"); } catch (_) {}
  for (const btnId of ["btnSpEcoMode", "btnEcoRamTop"]) {
    const btn = $(btnId);
    if (btn) {
      btn.classList.toggle("active", next);
    }
  }
  if (typeof window.syncAuroraLoopState === "function") window.syncAuroraLoopState();
  const wantLowMem = next || state.activeView === "spotify";
  if (next) {
    releaseParticlesCanvas();
    try {
      const r = await fetch("/api/system/trim-ram", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ low_memory: true, trim: true }),
      });
      const d = await r.json();
      if (d && d.ram_mb && $("ecoRamVal")) $("ecoRamVal").textContent = `${d.ram_mb} MB`;
      setTimeout(() => window.refreshLiveRamReadout(), 950);
    } catch (_) {}
    if (forceVal === null) {
      showToast("Eco RAM activat — blur & animații grele oprite, memorie eliberată.");
      if (window.AuraAchievements) window.AuraAchievements.track("eco_ram");
    }
  } else {
    try {
      const r = await fetch("/api/system/trim-ram", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ low_memory: wantLowMem, trim: false }),
      });
      const d = await r.json();
      if (d && d.ram_mb && $("ecoRamVal")) $("ecoRamVal").textContent = `${d.ram_mb} MB`;
      setTimeout(() => window.refreshLiveRamReadout(), 700);
    } catch (_) {}
    if (forceVal === null) showToast("Eco RAM dezactivat — efecte vizuale 3D restaurate.");
  }
};

let _lastTaskbarStateKey = "";
window.notifyTaskbarPlaybackState = function notifyTaskbarPlaybackState(playing, title = "", artist = "") {
  const isPlay = Boolean(playing);
  const key = `${isPlay ? 1 : 0}|${title}|${artist}`;
  if (key === _lastTaskbarStateKey) return;
  _lastTaskbarStateKey = key;

  if ("mediaSession" in navigator) {
    try {
      navigator.mediaSession.playbackState = isPlay ? "playing" : "paused";
      if (title && typeof MediaMetadata !== "undefined") {
        navigator.mediaSession.metadata = new MediaMetadata({
          title: String(title),
          artist: String(artist || "Aura Music"),
        });
      }
    } catch (_) {}
  }

  fetch("/api/app/playback-state", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ playing: isPlay, title: String(title || ""), artist: String(artist || "") }),
  }).catch(() => {});
};

function initTilt() {
  const stage = $("tiltStage");
  const frame = $("artworkFrame");
  const glare = $("artworkGlare");
  if (stage && frame && glare) {
    stage.addEventListener("mousemove", (e) => {
      if (state.ecoRamMode) return;
      const rect = frame.getBoundingClientRect();
      const px = (e.clientX - rect.left) / rect.width;
      const py = (e.clientY - rect.top) / rect.height;
      frame.style.transform = `rotateX(${(0.5 - py) * 13}deg) rotateY(${(px - 0.5) * 13}deg)`;
      glare.style.opacity = "1";
      glare.style.background = `radial-gradient(circle at ${px * 100}% ${py * 100}%, rgba(255,255,255,0.24), transparent 60%)`;
    });
    stage.addEventListener("mouseleave", () => {
      frame.style.transform = "none";
      glare.style.opacity = "0";
    });
  }

  // Interactive 3D tilt on Standby Turntable Scene & Music Player Cover Deck
  const bindCardTilt = (wrapEl, maxDeg = 10) => {
    if (!wrapEl) return;
    wrapEl.addEventListener("mousemove", (e) => {
      if (state.ecoRamMode) return;
      const r = wrapEl.getBoundingClientRect();
      if (!r.width || !r.height) return;
      const px = (e.clientX - r.left) / r.width - 0.5;
      const py = (e.clientY - r.top) / r.height - 0.5;
      wrapEl.style.transform = `perspective(860px) rotateX(${(-py * maxDeg).toFixed(2)}deg) rotateY(${(px * maxDeg).toFixed(2)}deg)`;
    });
    wrapEl.addEventListener("mouseleave", () => {
      wrapEl.style.transform = "";
    });
  };
  bindCardTilt($("standbyTiltZone"), 11);
  bindCardTilt($("mpCoverDeck"), 9);

  // Cursor-tracked radial 3D spotlight on Bento Cards (auto-disabled in Eco RAM & Spotify Live)
  document.addEventListener(
    "pointermove",
    (e) => {
      if (state.ecoRamMode || state.activeView === "spotify") return;
      const card = e.target && e.target.closest ? e.target.closest(".bento-card") : null;
      if (!card) return;
      const r = card.getBoundingClientRect();
      card.style.setProperty("--mx", `${Math.round(e.clientX - r.left)}px`);
      card.style.setProperty("--my", `${Math.round(e.clientY - r.top)}px`);
    },
    { passive: true }
  );
}

/* ==================== UNIFIED WEBAUDIO STUDIO DSP ENGINE ==================== */
let cachedIrArrayBuf = null;
let cachedVinylArrayBuf = null;

async function fetchSharedDspBuffers() {
  if (!cachedIrArrayBuf) {
    try { cachedIrArrayBuf = await (await fetch("/api/fx/reverb-ir")).arrayBuffer(); } catch (_) {}
  }
  if (!cachedVinylArrayBuf) {
    try { cachedVinylArrayBuf = await (await fetch("/api/fx/vinyl-loop")).arrayBuffer(); } catch (_) {}
  }
}

function buildPitchShifterGraph(ctx, inputNode, outputNode) {
  const delayTime = 0.065;
  const delay1 = ctx.createDelay(0.2);
  const delay2 = ctx.createDelay(0.2);
  const modGain1 = ctx.createGain();
  const modGain2 = ctx.createGain();
  const fadeGain1 = ctx.createGain();
  const fadeGain2 = ctx.createGain();

  const sr = ctx.sampleRate;
  const len = Math.floor(sr * 0.1);
  const sawBuf = ctx.createBuffer(1, len, sr);
  const triBuf = ctx.createBuffer(1, len, sr);
  const sawData = sawBuf.getChannelData(0);
  const triData = triBuf.getChannelData(0);
  for (let i = 0; i < len; i++) {
    const p = i / len;
    sawData[i] = 1.0 - p;
    triData[i] = p < 0.5 ? p * 2.0 : (1.0 - p) * 2.0;
  }

  const makeLoop = (buf, off) => {
    const s = ctx.createBufferSource();
    s.buffer = buf;
    s.loop = true;
    s.start(ctx.currentTime + off);
    return s;
  };

  makeLoop(sawBuf, 0).connect(modGain1);
  makeLoop(sawBuf, 0.05).connect(modGain2);
  modGain1.gain.value = 0;
  modGain2.gain.value = 0;
  delay1.delayTime.value = delayTime / 2;
  delay2.delayTime.value = delayTime / 2;
  modGain1.connect(delay1.delayTime);
  modGain2.connect(delay2.delayTime);

  fadeGain1.gain.value = 0;
  fadeGain2.gain.value = 0;
  makeLoop(triBuf, 0).connect(fadeGain1.gain);
  makeLoop(triBuf, 0.05).connect(fadeGain2.gain);

  inputNode.connect(delay1);
  inputNode.connect(delay2);
  delay1.connect(fadeGain1);
  delay2.connect(fadeGain2);
  fadeGain1.connect(outputNode);
  fadeGain2.connect(outputNode);

  return {
    setSemitones(st) {
      const ratio = Math.pow(2, st / 12) - 1.0;
      const modVal = -ratio * delayTime * 0.5;
      modGain1.gain.setTargetAtTime(modVal, ctx.currentTime, 0.015);
      modGain2.gain.setTargetAtTime(modVal, ctx.currentTime, 0.015);
    },
  };
}

async function createAuraDspEngine(audioEl) {
  await fetchSharedDspBuffers();
  const AudioCtx = window.AudioContext || window.webkitAudioContext;
  const ctx = new AudioCtx();
  const src = ctx.createMediaElementSource(audioEl);

  const pitchBypass = ctx.createGain();
  const pitchWet = ctx.createGain();
  pitchWet.gain.value = 0;
  const postPitch = ctx.createGain();
  src.connect(pitchBypass);
  pitchBypass.connect(postPitch);
  const pitchCtrl = buildPitchShifterGraph(ctx, src, pitchWet);
  pitchWet.connect(postPitch);

  const eqNodes = EQ_FREQS.map((freq) => {
    const f = ctx.createBiquadFilter();
    f.type = "peaking";
    f.frequency.value = freq;
    f.Q.value = 1.1;
    f.gain.value = 0;
    return f;
  });
  let curNode = postPitch;
  for (const eqN of eqNodes) {
    curNode.connect(eqN);
    curNode = eqN;
  }

  const bassShelf = ctx.createBiquadFilter();
  bassShelf.type = "lowshelf";
  bassShelf.frequency.value = 85;
  bassShelf.gain.value = 0;
  curNode.connect(bassShelf);

  const muffledLp = ctx.createBiquadFilter();
  muffledLp.type = "lowpass";
  muffledLp.frequency.value = 20000;
  muffledLp.Q.value = 0.707;
  bassShelf.connect(muffledLp);

  const panner8D = ctx.createStereoPanner();
  const lfoOsc = ctx.createOscillator();
  const lfoGain = ctx.createGain();
  lfoOsc.type = "sine";
  lfoOsc.frequency.value = 0.14;
  lfoGain.gain.value = 0;
  lfoOsc.connect(lfoGain);
  lfoGain.connect(panner8D.pan);
  lfoOsc.start();
  muffledLp.connect(panner8D);

  const revDry = ctx.createGain();
  const revWet = ctx.createGain();
  revWet.gain.value = 0;
  const convolver = ctx.createConvolver();
  if (cachedIrArrayBuf) {
    try { convolver.buffer = await ctx.decodeAudioData(cachedIrArrayBuf.slice(0)); } catch (_) {}
  }
  const revHp = ctx.createBiquadFilter();
  revHp.type = "highpass";
  revHp.frequency.value = 130;
  const revLp = ctx.createBiquadFilter();
  revLp.type = "lowpass";
  revLp.frequency.value = 6800;

  panner8D.connect(revDry);
  panner8D.connect(convolver);
  convolver.connect(revHp);
  revHp.connect(revLp);
  revLp.connect(revWet);

  const postRev = ctx.createGain();
  revDry.connect(postRev);
  revWet.connect(postRev);

  const vinylGain = ctx.createGain();
  vinylGain.gain.value = 0;
  if (cachedVinylArrayBuf) {
    try {
      const vBuf = await ctx.decodeAudioData(cachedVinylArrayBuf.slice(0));
      const vSrc = ctx.createBufferSource();
      vSrc.buffer = vBuf;
      vSrc.loop = true;
      vSrc.start();
      vSrc.connect(vinylGain);
      vinylGain.connect(postRev);
    } catch (_) {}
  }

  const volGain = ctx.createGain();
  postRev.connect(volGain);

  const limiter = ctx.createDynamicsCompressor();
  limiter.threshold.value = -0.8;
  limiter.knee.value = 5.0;
  limiter.ratio.value = 16.0;
  limiter.attack.value = 0.002;
  limiter.release.value = 0.08;

  const analyser = ctx.createAnalyser();
  analyser.fftSize = 128;

  const crossfadeGain = ctx.createGain();
  crossfadeGain.gain.value = 1.0;

  const masterGain = ctx.createGain();
  masterGain.gain.value = 1.0;

  // Broadcast-grade post-boost Maximizer + Soft-Clipper ceiling so 101%-200% (+12 dB)
  // sounds dramatically louder, full, and punchy with ZERO harsh digital clipping!
  const postBoostLimiter = ctx.createDynamicsCompressor();
  postBoostLimiter.threshold.value = -1.0;
  postBoostLimiter.knee.value = 6.0;
  postBoostLimiter.ratio.value = 16.0;
  postBoostLimiter.attack.value = 0.001;
  postBoostLimiter.release.value = 0.055;

  const softClipper = ctx.createWaveShaper();
  softClipper.oversample = "2x";
  const curveLen = 1024;
  const clipCurve = new Float32Array(curveLen);
  for (let i = 0; i < curveLen; i++) {
    const x = (i * 2) / (curveLen - 1) - 1;
    // Linear up to ~0.78, gentle transparent tanh saturation near +/-0.98
    clipCurve[i] = Math.abs(x) < 0.72 ? x : Math.sign(x) * (0.72 + 0.26 * Math.tanh((Math.abs(x) - 0.72) / 0.26));
  }
  softClipper.curve = clipCurve;

  volGain.connect(limiter);
  limiter.connect(analyser);
  analyser.connect(crossfadeGain);
  if (audioEl && audioEl.id === "audioElement" && window.AuraProAudio && typeof window.AuraProAudio.attachToDspGraph === "function") {
    window.AuraProAudio.attachToDspGraph(ctx, crossfadeGain, masterGain, document.getElementById("audioElementDeckB"));
  } else {
    crossfadeGain.connect(masterGain);
  }
  masterGain.connect(postBoostLimiter);
  postBoostLimiter.connect(softClipper);
  softClipper.connect(ctx.destination);

  let currentFxRef = cloneFx(FX_PRESETS.none);
  let currentBypass = false;

  function applyFx(rawFx, bypass = false) {
    currentFxRef = cloneFx(rawFx);
    currentBypass = Boolean(bypass);
    const fx = currentBypass ? FX_PRESETS.none : currentFxRef;

    const preserve = Boolean(fx.pitch_enabled);
    if ("preservesPitch" in audioEl) audioEl.preservesPitch = preserve;
    if ("webkitPreservesPitch" in audioEl) audioEl.webkitPreservesPitch = preserve;
    audioEl.playbackRate = fx.speed || 1.0;

    const now = ctx.currentTime;
    const usePitch = fx.pitch_enabled && Math.abs(fx.pitch_semitones || 0) >= 0.1;
    pitchBypass.gain.setTargetAtTime(usePitch ? 0.0 : 1.0, now, 0.015);
    pitchWet.gain.setTargetAtTime(usePitch ? 1.0 : 0.0, now, 0.015);
    pitchCtrl.setSemitones(usePitch ? fx.pitch_semitones : 0);

    const bands = fx.eq_bands || [0, 0, 0, 0, 0];
    eqNodes.forEach((node, i) => node.gain.setTargetAtTime(Number(bands[i] || 0), now, 0.018));

    bassShelf.gain.setTargetAtTime(((fx.bass_boost || 0) / 100) * 14.0, now, 0.018);

    if ((fx.muffled || 0) >= 1) {
      muffledLp.frequency.setTargetAtTime(muffledPctToHz(fx.muffled), now, 0.02);
      muffledLp.Q.setTargetAtTime(1.25, now, 0.02);
    } else {
      muffledLp.frequency.setTargetAtTime(20000, now, 0.02);
      muffledLp.Q.setTargetAtTime(0.707, now, 0.02);
    }

    const panAmt = (fx.pan_8d || 0) >= 1 ? fx.pan_8d / 100 : 0;
    lfoOsc.frequency.setTargetAtTime(fx.pan_8d_speed || 0.14, now, 0.02);
    lfoGain.gain.setTargetAtTime(panAmt, now, 0.025);
    if (panAmt === 0) panner8D.pan.setTargetAtTime(0, now, 0.02);

    const rev = fx.reverb || 0;
    revDry.gain.setTargetAtTime(1.0 - (rev / 100) * 0.26, now, 0.018);
    revWet.gain.setTargetAtTime((rev / 100) * 0.72, now, 0.018);

    const wantVinyl = !audioEl.paused && (fx.vinyl_crackle || 0) >= 1 ? (fx.vinyl_crackle / 100) * 0.55 : 0;
    vinylGain.gain.setTargetAtTime(wantVinyl, now, 0.03);

    volGain.gain.setTargetAtTime((fx.volume ?? 100) / 100, now, 0.018);
  }

  audioEl.addEventListener("play", () => applyFx(currentFxRef, currentBypass));
  audioEl.addEventListener("pause", () => applyFx(currentFxRef, currentBypass));
  audioEl.addEventListener("ended", () => applyFx(currentFxRef, currentBypass));

  return {
    ctx,
    analyser,
    applyFx,
    setMasterGain(g, immediate = false) {
      const val = Math.max(0, Math.min(4.2, Number(g) || 0));
      const now = ctx.currentTime;
      masterGain.gain.cancelScheduledValues(now);
      if (immediate) masterGain.gain.setValueAtTime(val, now);
      else masterGain.gain.setTargetAtTime(val, now, 0.014);
    },
    setCrossfadeGain(g, immediate = false) {
      const val = Math.max(0, Math.min(1, Number(g) || 0));
      const now = ctx.currentTime;
      crossfadeGain.gain.cancelScheduledValues(now);
      if (immediate) crossfadeGain.gain.setValueAtTime(val, now);
      else crossfadeGain.gain.setTargetAtTime(val, now, 0.012);
    },
    resume: () => (ctx.state === "suspended" ? ctx.resume() : Promise.resolve()),
  };
}

let playerDsp = null;
let fxStudioDsp = null;
let videoBoostNode = null;

function ensureVideoBoostChain(videoEl) {
  if (!videoEl || videoBoostNode) return videoBoostNode;
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return null;
    const ctx = new AudioCtx();
    const src = ctx.createMediaElementSource(videoEl);
    const gain = ctx.createGain();
    const lim = ctx.createDynamicsCompressor();
    lim.threshold.value = -1.0;
    lim.knee.value = 6.0;
    lim.ratio.value = 16.0;
    lim.attack.value = 0.001;
    lim.release.value = 0.06;
    src.connect(gain);
    gain.connect(lim);
    lim.connect(ctx.destination);
    videoEl.volume = 1.0;
    videoBoostNode = { ctx, gain };
    return videoBoostNode;
  } catch (_) {
    return null;
  }
}

function getEffectivePlayerGain() {
  return state.playerMuted ? 0 : window.auraVolUiToGain(state.masterVolume);
}
window.getAuraPlayerAnalyser = () => (playerDsp ? playerDsp.analyser : null);

function applyPlayerAudioGain(immediate = false) {
  const g = getEffectivePlayerGain();
  const clampedHtml = Math.max(0, Math.min(1, g));
  const audio = $("audioElement");
  const video = $("mpVideoElement");
  const deckB = $("audioElementDeckB");
  if (playerDsp) {
    // Keep HTML audio element at unity so DSP/Limiter receives full dynamic range,
    // and apply perceptual master volume + 200% Overdrive Boost POST-LIMITER!
    if (audio) {
      audio.volume = 1.0;
      audio.muted = state.playerMuted;
    }
    playerDsp.setMasterGain(g, immediate);
  } else if (audio) {
    audio.volume = clampedHtml;
    audio.muted = state.playerMuted;
  }
  if (video) {
    video.muted = state.playerMuted;
    if (g > 1.01 && !video.paused) ensureVideoBoostChain(video);
    if (videoBoostNode) {
      video.volume = 1.0;
      if (videoBoostNode.ctx.state === "suspended" && !video.paused) {
        videoBoostNode.ctx.resume().catch(() => {});
      }
      const now = videoBoostNode.ctx.currentTime;
      videoBoostNode.gain.gain.cancelScheduledValues(now);
      if (immediate) videoBoostNode.gain.gain.setValueAtTime(g, now);
      else videoBoostNode.gain.gain.setTargetAtTime(g, now, 0.014);
    } else {
      video.volume = clampedHtml;
    }
  }
  if (deckB) {
    deckB.muted = state.playerMuted;
    if (!state.mpCrossfading) deckB.volume = clampedHtml;
  }
}

async function ensurePlayerDsp() {
  if (!playerDsp) {
    const audioEl = $("audioElement");
    if (audioEl) audioEl.volume = 1.0;
    playerDsp = await createAuraDspEngine(audioEl);
    playerDsp.setMasterGain(getEffectivePlayerGain(), true);
    startDualSpectrumVisualizerLoop();
  }
  await playerDsp.resume();
  playerDsp.applyFx(state.playerFx, state.playerFxBypass);
  applyPlayerAudioGain(false);
  return playerDsp;
}

async function ensureFxStudioDsp() {
  if (!fxStudioDsp) {
    fxStudioDsp = await createAuraDspEngine($("fxAudioElement"));
  }
  await fxStudioDsp.resume();
  const tr = getActiveFxTrack();
  fxStudioDsp.applyFx(tr ? tr.fx : FX_PRESETS.none, state.fxBypass);
  return fxStudioDsp;
}

function startDualSpectrumVisualizerLoop() {
  const miniCanvas = $("spectrumCanvas");
  const miniCtx = miniCanvas.getContext("2d");
  const bigCanvas = $("mpBigSpectrumCanvas");
  const bigCtx = bigCanvas.getContext("2d");
  const audioEl = $("audioElement");
  let buf = null;

  function frame() {
    if (
      !document.hidden &&
      !state.ecoRamMode &&
      state.activeView !== "spotify" &&
      audioEl &&
      !audioEl.paused &&
      playerDsp &&
      playerDsp.analyser
    ) {
      const bins = playerDsp.analyser.frequencyBinCount;
      if (!buf || buf.length !== bins) buf = new Uint8Array(bins);
      playerDsp.analyser.getByteFrequencyData(buf);

      // 1. Mini Docked Spectrum
      if (!$("studioPlayer").hidden && miniCanvas) {
        miniCtx.clearRect(0, 0, miniCanvas.width, miniCanvas.height);
        const mBars = 13, mGap = 2.5;
        const mBw = (miniCanvas.width - mGap * (mBars - 1)) / mBars;
        const [cr, cg, cb] = state.curColor2.map(Math.round);
        for (let i = 0; i < mBars; i++) {
          const v = buf[i * 2] / 255;
          const bh = Math.max(3, v * miniCanvas.height);
          miniCtx.fillStyle = `rgba(${cr}, ${cg}, ${cb}, ${0.38 + v * 0.62})`;
          miniCtx.beginPath();
          miniCtx.roundRect(i * (mBw + mGap), miniCanvas.height - bh, mBw, bh, 1.5);
          miniCtx.fill();
        }
      }

      // 2. Clean Symmetric Spectrum in Full Music Player
      if (state.activeView === "player" && state.playerActiveTab === "visual" && bigCanvas) {
        const rect = bigCanvas.getBoundingClientRect();
        if (rect.width > 20 && bigCanvas.width !== Math.round(rect.width)) {
          bigCanvas.width = Math.round(rect.width);
          bigCanvas.height = 46;
        }
        bigCtx.clearRect(0, 0, bigCanvas.width, bigCanvas.height);
        const nBars = 44, gap = 3.5;
        const bw = Math.max(2.5, (bigCanvas.width - gap * (nBars - 1)) / nBars);
        const [r1, g1, b1] = state.curColor1.map(Math.round);
        const [r2, g2, b2] = state.curColor2.map(Math.round);
        const grad = bigCtx.createLinearGradient(0, 0, 0, bigCanvas.height);
        grad.addColorStop(0, `rgb(${r2}, ${g2}, ${b2})`);
        grad.addColorStop(1, `rgba(${r1}, ${g1}, ${b1}, 0.65)`);
        bigCtx.fillStyle = grad;

        const half = (nBars - 1) / 2;
        for (let i = 0; i < nBars; i++) {
          const dist = Math.abs(i - half) / half;
          const binIdx = Math.min(buf.length - 1, Math.floor(dist * (buf.length * 0.62)));
          const v = buf[binIdx] / 255;
          const bh = Math.max(4, v * (bigCanvas.height - 4));
          bigCtx.beginPath();
          bigCtx.roundRect(i * (bw + gap), bigCanvas.height - bh, bw, bh, 99);
          bigCtx.fill();
        }
      }
    }
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
}

/* ==================== QUALITY & SETTINGS CONTROLLER ==================== */
function persistUserChoices(extra = {}) {
  fetch("/api/settings", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      default_mode: state.mode,
      default_audio_format: state.audioFormat,
      default_audio_quality: state.audioQuality,
      default_video_format: state.videoFormat,
      default_video_quality: state.videoQuality,
      sample_rate: state.sampleRate,
      channels: state.channels,
      fps_limit: state.fpsLimit,
      video_audio_bitrate: state.videoAudioBitrate,
      loudnorm: state.loudnorm,
      subtitles_mode: state.subtitlesMode,
      subfolder_mode: state.subfolderMode,
      filename_template: state.filenameTemplate,
      cookies_browser: state.cookiesBrowser,
      generate_m3u: state.generateM3u,
      save_lrc_file: state.saveLrcFile,
      ...extra,
    }),
  }).catch(() => {});
}

function renderQualityController() {
  const media = state.currentMedia;
  const isAudioOnlySource = media && Boolean(media.audio_only);
  if (isAudioOnlySource && state.mode === "video") state.mode = "audio";

  $("tabModeVideo").disabled = Boolean(isAudioOnlySource);
  $("modeSwitcher").dataset.mode = state.mode;
  $("tabModeAudio").classList.toggle("active", state.mode === "audio");
  $("tabModeVideo").classList.toggle("active", state.mode === "video");

  $("audioFineRow").hidden = state.mode !== "audio";
  $("videoFineRow").hidden = state.mode !== "video";
  $("wrapVideoSubs").hidden = state.mode !== "video";
  $("wrapH264Compat").hidden = state.mode !== "video";

  const fmtContainer = $("formatPills");
  fmtContainer.innerHTML = "";
  const qGrid = $("qualityGrid");
  qGrid.innerHTML = "";

  const rawDur = media && media.duration && (!media.tracks || !media.tracks.length) ? media.duration : 210;
  const trimRatio = Math.max(0.05, Math.min(1, (state.convTrimB || 1) - (state.convTrimA || 0)));
  const dur = (!media || (media.tracks && media.tracks.length)) ? rawDur : Math.max(2, rawDur * trimRatio);

  if (state.mode === "audio") {
    const curFmt = AUDIO_FORMATS.find((f) => f.id === state.audioFormat) || AUDIO_FORMATS[0];
    $("formatDescHint").textContent = curFmt.desc;

    for (const f of AUDIO_FORMATS) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = `fmt-btn fmt-3d ${state.audioFormat === f.id ? "active" : ""}`;
      b.innerHTML = `<span class="fmt-dot" style="--fdot:${f.dot || "#818cf8"}"></span><span class="fmt-lbl">${f.label}</span><small class="fmt-micro">${f.tag || ""}</small>`;
      b.onclick = () => {
        state.audioFormat = f.id;
        if (!f.lossy && !["16bit", "24bit"].includes(state.audioQuality)) state.audioQuality = "16bit";
        else if (f.lossy && ["16bit", "24bit"].includes(state.audioQuality)) state.audioQuality = "192";
        else if ((f.id === "m4a" || f.id === "opus") && state.audioQuality === "V0") state.audioQuality = "256";
        persistUserChoices();
        renderQualityController();
      };
      fmtContainer.appendChild(b);
    }

    if (curFmt.lossy) {
      $("qualitySectionTitle").textContent = "Calitate Audio (Bitrate)";
      $("qualitySourceHint").textContent = "64 kbps – 320 kbps";
      qGrid.className = "manual-quality-grid";
      const list = curFmt.id === "m4a" || curFmt.id === "opus" ? LOSSY_BITRATES.filter((x) => x.id !== "V0") : LOSSY_BITRATES;
      if (!list.some((x) => x.id === state.audioQuality)) state.audioQuality = "192";

      for (const q of list) {
        const mb = (((q.kbps * 1000) / 8) * dur / (1024 * 1024)).toFixed(1);
        const card = document.createElement("button");
        card.type = "button";
        card.className = `mq-card ${state.audioQuality === q.id ? "active" : ""}`;
        card.innerHTML = `<div class="mq-val"><span>${q.label}</span></div><div class="mq-sub">${q.sub} • ~${mb}MB</div>`;
        card.onclick = () => { state.audioQuality = q.id; persistUserChoices(); renderQualityController(); };
        qGrid.appendChild(card);
      }

      const sel = list.find((x) => x.id === state.audioQuality) || list[0];
      const estMb = (((sel.kbps * 1000) / 8) * dur / (1024 * 1024)).toFixed(1);
      updateFidelityDisplay(
        sel.tier,
        `${curFmt.label} • ${sel.label}`,
        sel.bars,
        `~${estMb} MB`,
        `${state.channels === "1" ? "Mono" : "Stereo"} • ${state.sampleRate === "auto" ? "SR Auto" : state.sampleRate / 1000 + " kHz"}`
      );
    } else {
      $("qualitySectionTitle").textContent = "Adâncime Biți (Lossless)";
      $("qualitySourceHint").textContent = "16-bit CD sau 24-bit Studio";
      qGrid.className = "manual-quality-grid two-col";
      if (!LOSSLESS_DEPTHS.some((x) => x.id === state.audioQuality)) state.audioQuality = "16bit";

      for (const q of LOSSLESS_DEPTHS) {
        const kbps = curFmt.id === "wav" ? (q.id === "24bit" ? 2304 : 1411) : q.kbps;
        const mb = (((kbps * 1000) / 8) * dur / (1024 * 1024)).toFixed(1);
        const card = document.createElement("button");
        card.type = "button";
        card.className = `mq-card ${state.audioQuality === q.id ? "active" : ""}`;
        card.innerHTML = `<div class="mq-val"><span>${q.label}</span></div><div class="mq-sub">${q.sub} • ~${mb}MB</div>`;
        card.onclick = () => { state.audioQuality = q.id; persistUserChoices(); renderQualityController(); };
        qGrid.appendChild(card);
      }

      const sel = LOSSLESS_DEPTHS.find((x) => x.id === state.audioQuality) || LOSSLESS_DEPTHS[0];
      const kbps = curFmt.id === "wav" ? (sel.id === "24bit" ? 2304 : 1411) : sel.kbps;
      const estMb = (((kbps * 1000) / 8) * dur / (1024 * 1024)).toFixed(1);
      updateFidelityDisplay(sel.tier, `${curFmt.label} • ${sel.label}`, sel.bars, `~${estMb} MB`, "Lossless Studio + Cover HD");
    }
  } else {
    const curFmt = VIDEO_FORMATS.find((f) => f.id === state.videoFormat) || VIDEO_FORMATS[0];
    $("formatDescHint").textContent = curFmt.desc;

    for (const f of VIDEO_FORMATS) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = `fmt-btn fmt-3d ${state.videoFormat === f.id ? "active" : ""}`;
      b.innerHTML = `<span class="fmt-dot" style="--fdot:${f.dot || "#fb7185"}"></span><span class="fmt-lbl">${f.label}</span><small class="fmt-micro">${f.tag || ""}</small>`;
      b.onclick = () => { state.videoFormat = f.id; persistUserChoices(); renderQualityController(); };
      fmtContainer.appendChild(b);
    }

    $("qualitySectionTitle").textContent = "Rezoluție Video";
    qGrid.className = "manual-quality-grid three-col";

    const availMap = new Map();
    let maxClipHeight = null;
    if (media && media.video_qualities && media.video_qualities.length > 0) {
      media.video_qualities.forEach((vq) => availMap.set(String(vq.height), vq));
      maxClipHeight = Math.max(...media.video_qualities.map((v) => v.height));
      $("qualitySourceHint").textContent = `Maxim disponibil: ${maxClipHeight}p`;
    } else {
      $("qualitySourceHint").textContent = "144p – 8K Ultra HD";
    }

    for (const r of ALL_VIDEO_RESOLUTIONS) {
      const realInfo = availMap.get(r.id);
      const exceedsClip = maxClipHeight !== null && Number(r.id) > maxClipHeight && !realInfo;
      const card = document.createElement("button");
      card.type = "button";
      card.className = `mq-card ${state.videoQuality === r.id ? "active" : ""} ${exceedsClip ? "unavailable" : ""}`;

      let subText = r.sub;
      let tagHtml = "";
      if (realInfo) {
        subText = realInfo.filesize_mb ? `~${realInfo.filesize_mb} MB` : `${realInfo.fps} FPS`;
        if (realInfo.fps > 30 && state.fpsLimit !== "30") tagHtml = `<span class="mq-tag">${realInfo.fps}fps</span>`;
        else if (realInfo.hdr) tagHtml = `<span class="mq-tag">HDR</span>`;
      } else if (exceedsClip) {
        subText = `Max ${maxClipHeight}p`;
      }

      card.innerHTML = `<div class="mq-val"><span>${r.label}</span>${tagHtml}</div><div class="mq-sub">${subText}</div>`;
      card.onclick = () => { state.videoQuality = r.id; persistUserChoices(); renderQualityController(); };
      qGrid.appendChild(card);
    }

    const selR = ALL_VIDEO_RESOLUTIONS.find((x) => x.id === state.videoQuality) || ALL_VIDEO_RESOLUTIONS[5];
    const realSel = availMap.get(selR.id);
    const estMb = realSel && realSel.filesize_mb
      ? `~${realSel.filesize_mb} MB`
      : `~${(((selR.estKbps * 1000) / 8) * dur / (1024 * 1024)).toFixed(0)} MB`;

    updateFidelityDisplay(selR.tier, `${curFmt.label} • ${selR.label}`, selR.bars, estMb, `Max ${state.fpsLimit} FPS • Audio ${state.videoAudioBitrate}k`);
  }
}

function updateFidelityDisplay(tierText, specText, litBars, estSizeText, subReadout) {
  $("fidelityTierLabel").textContent = tierText;
  $("fidelitySpecText").textContent = specText;
  $("estSizeBadge").textContent = estSizeText;

  if ($("convChainSummary")) {
    const chTxt = state.channels === "1" ? "Mono (1.0)" : "Stereo (2.0)";
    $("convChainSummary").textContent = `${describeFxShort(state.dlFx)} • ${chTxt} • ${specText}`;
  }

  const bars = $("fidelityBars").children;
  for (let i = 0; i < bars.length; i++) bars[i].classList.toggle("lit", i < litBars);

  const m = state.currentMedia;
  const fxTag = isFxNonTrivial(state.dlFx) ? ` + ${describeFxShort(state.dlFx)}` : "";
  const verb = m && m.platform === "local" ? "Convertește" : "Descarcă";
  if (m && m.tracks && m.tracks.length > 0) {
    $("ctaMainLabel").textContent = `Descarcă ${state.selectedTrackIndices.size} Piese • ${specText}${fxTag}`;
  } else {
    $("ctaMainLabel").textContent = `${verb} la ${specText}${fxTag}`;
  }
}

/* ==================== ANALYZE & STUDIO MEDIA STAGE ==================== */
async function handleAnalyze(rawInput) {
  const query = (rawInput ?? $("urlInput").value).trim();
  if (!query) {
    showError("Introdu un link sau scrie numele unei melodii.");
    return;
  }

  $("errorBanner").hidden = true;
  $("analyzeForm").classList.add("is-loading");

  const pType = detectPlatform(query);
  if (pType !== "search") {
    switchView("studio");
    $("standbyStage").hidden = true;
    $("singleMediaStage").hidden = true;
    $("collectionStage").hidden = true;
    $("loadingStage").hidden = false;
  }

  try {
    const res = await fetch("/api/analyze", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ query }),
    });
    const payload = await res.json();
    if (!res.ok) throw new Error(payload.detail || "Link-ul nu a putut fi analizat.");

    $("loadingStage").hidden = true;

    if (payload.type === "search") {
      renderSearchView(payload.results || []);
      switchView("search");
    } else if (payload.data.tracks && payload.data.tracks.length > 0) {
      switchView("studio");
      renderCollectionLeft(payload.data);
    } else {
      switchView("studio");
      renderSingleMediaLeft(payload.data);
    }
  } catch (err) {
    $("loadingStage").hidden = true;
    if (!state.currentMedia) $("standbyStage").hidden = false;
    showError(err.message);
  } finally {
    $("analyzeForm").classList.remove("is-loading");
  }
}

function showError(msg) {
  const raw = String(msg || "");
  const isIgAuth = raw.includes("[IG_AUTH]");
  const isDesktopReq = raw.includes("[DESKTOP_REQ]");
  const cleanMsg = raw.replace("[IG_AUTH]", "").replace("[DESKTOP_REQ]", "").trim();
  $("errorText").textContent = cleanMsg;
  $("btnErrorConnectIg").hidden = !isIgAuth;
  if ($("btnErrorDownloadExe")) $("btnErrorDownloadExe").hidden = !isDesktopReq;
  $("errorBanner").hidden = false;
}

function updateCookiesStatusUI(hasFile) {
  $("igAuthStatusLabel").textContent = hasFile ? "Conectat (cookies.txt activ)" : "Neconectat";
  $("igAuthStatusLabel").style.color = hasFile ? "#34d399" : "var(--txt-secondary)";
  $("btnClearCookiesTxt").hidden = !hasFile;
}

async function triggerInstagramLogin(retryAnalyzeAfter = false) {
  const btn1 = $("btnErrorConnectIg");
  const btn2 = $("btnConnectIgSettings");
  btn1.disabled = true;
  btn2.disabled = true;
  btn1.textContent = "Se așteaptă logarea...";
  btn2.textContent = "Se așteaptă logarea...";
  showToast("Autentifică-te în fereastra Instagram deschisă. Se va salva și închide automat!");

  try {
    const res = await fetch("/api/auth/instagram-login", { method: "POST" });
    const d = await res.json();
    updateCookiesStatusUI(Boolean(d.has_cookies_file));
    if (d.connected) {
      $("errorBanner").hidden = true;
      showToast("Cont Instagram conectat! Se încarcă Reel-ul...");
      if (retryAnalyzeAfter && $("urlInput").value.trim()) {
        handleAnalyze($("urlInput").value.trim());
      }
    } else {
      showToast("Fereastra a fost închisă fără autentificare (sau folosește Importă cookies.txt).");
    }
  } catch (_) {
    showToast("Nu s-a putut deschide fereastra de login.");
  } finally {
    btn1.disabled = false;
    btn2.disabled = false;
    btn1.textContent = "Conectează Instagram";
    btn2.textContent = "Conectează Instagram";
  }
}

const CONV_WAVE_FALLBACK = Array.from({ length: 108 }, (_, i) => {
  const env = Math.sin((i / 107) * Math.PI);
  const v = Math.abs(Math.sin(i * 0.37) * 0.52 + Math.cos(i * 1.08) * 0.31 + Math.sin(i * 2.15) * 0.17);
  return Math.max(0.14, Math.min(0.95, 0.18 + v * 0.74 * (0.45 + 0.55 * env)));
});

function syncConvStageButtons(stageMode) {
  if ($("btnConvStageEmpty")) $("btnConvStageEmpty").classList.toggle("active", stageMode === "empty");
  if ($("btnConvStageLoaded")) $("btnConvStageLoaded").classList.toggle("active", stageMode !== "empty");
  if ($("convLoadedStageLabel")) {
    $("convLoadedStageLabel").textContent =
      stageMode === "collection"
        ? "Colecție / Playlist Încărcat"
        : "Piesă Încărcată (Editor Metadata & Trim)";
  }
}

function resetConvertorToStandby() {
  $("loadingStage").hidden = true;
  $("singleMediaStage").hidden = true;
  $("collectionStage").hidden = true;
  $("standbyStage").hidden = false;
  syncConvStageButtons("empty");
}

function drawConvTrimWaveform() {
  const canvas = $("convWaveCanvas");
  const wrap = $("convWaveWrap");
  if (!canvas || !wrap || !wrap.clientWidth) return;
  const dpr = window.devicePixelRatio || 1;
  const w = wrap.clientWidth;
  const h = wrap.clientHeight;
  canvas.width = Math.round(w * dpr);
  canvas.height = Math.round(h * dpr);
  const ctx = canvas.getContext("2d");
  ctx.scale(dpr, dpr);
  ctx.clearRect(0, 0, w, h);

  const m = state.currentMedia;
  const samples = m && Array.isArray(m.peaks) && m.peaks.length ? m.peaks.slice(0, 120) : CONV_WAVE_FALLBACK;
  const gap = 2;
  const bw = Math.max(2, (w - (samples.length - 1) * gap) / samples.length);
  samples.forEach((amp, i) => {
    const ratio = i / samples.length;
    const bh = Math.max(5, amp * (h - 14));
    ctx.fillStyle = ratio >= state.convTrimA && ratio <= state.convTrimB ? "#818cf8" : "rgba(148, 163, 184, 0.18)";
    ctx.beginPath();
    ctx.roundRect(i * (bw + gap), (h - bh) / 2, bw, bh, 2);
    ctx.fill();
  });
}

function updateConvTrimUI() {
  if (!$("convWaveWrap")) return;
  $("convMaskL").style.width = `${state.convTrimA * 100}%`;
  $("convMaskR").style.width = `${(1 - state.convTrimB) * 100}%`;
  $("convSelBox").style.left = `${state.convTrimA * 100}%`;
  $("convSelBox").style.right = `${(1 - state.convTrimB) * 100}%`;
  $("convHandleA").style.left = `${state.convTrimA * 100}%`;
  $("convHandleB").style.left = `${state.convTrimB * 100}%`;

  const dur = (state.currentMedia && state.currentMedia.duration) || 180;
  $("convALbl").textContent = formatDuration(state.convTrimA * dur);
  $("convBLbl").textContent = formatDuration(state.convTrimB * dur);
  const isFull = state.convTrimA <= 0.005 && state.convTrimB >= 0.995;
  $("convTrimPill").textContent = isFull
    ? `Integral (${formatDuration(dur)})`
    : `Selecție: ${formatDuration((state.convTrimB - state.convTrimA) * dur)}`;

  drawConvTrimWaveform();
  renderQualityController();
}

function renderSingleMediaLeft(media) {
  state.currentMedia = media;
  state.previewingStudioMedia = false;
  state.convTrimA = 0;
  state.convTrimB = 1;
  $("btnDlFxLivePreview").classList.remove("playing");
  $("dlPreviewBtnText").textContent = "Preview cu Efecte";

  $("standbyStage").hidden = true;
  $("collectionStage").hidden = true;
  $("singleMediaStage").hidden = false;
  syncConvStageButtons("loaded");

  state.useSquareCover = state.mode === "audio" && Boolean(media.cover_square);

  $("metaTitle").value = media.title || "";
  $("metaArtist").value = media.artist || "";
  $("metaAlbum").value = media.album || "";
  $("metaYear").value = media.year || "";
  $("metaGenre").value = media.genre || "";
  $("metaTrackNo").value = media.track_number || "";

  $("displayTitle").textContent = media.title || "Media";
  $("displayArtist").textContent = [media.artist, media.album, media.year].filter(Boolean).join(" • ");
  $("isrcBadgeText").textContent = media.isrc ? `ISRC: ${media.isrc}` : "ID3v2.3 + Cover HD";

  $("metaTitle").oninput = () => ($("displayTitle").textContent = $("metaTitle").value || media.title);
  $("metaArtist").oninput = () =>
    ($("displayArtist").textContent = [$("metaArtist").value, $("metaAlbum").value, $("metaYear").value].filter(Boolean).join(" • "));

  const badges = $("mediaBadgesRow");
  badges.innerHTML = "";
  const addB = (t, c = "") => {
    const s = document.createElement("span");
    s.className = `m-badge ${c}`;
    s.textContent = t;
    badges.appendChild(s);
  };
  const platLabels = {
    youtube: "YouTube", spotify: "Spotify", soundcloud: "SoundCloud",
    tiktok: "TikTok", instagram: "Instagram", apple_music: "Apple Music",
    deezer: "Deezer", bandcamp: "Bandcamp", local: "Local PC",
  };
  addB(platLabels[media.platform] || media.platform.toUpperCase(), media.platform);
  if (media.music_enriched || ["spotify", "deezer", "apple_music"].includes(media.platform)) addB("Artwork HD", "gold");
  if (media.lyrics_plain || media.lyrics_synced) addB("Versuri", "cyan");

  $("btnPreviewTrack").hidden = false;
  $("btnViewLyrics").hidden = !(media.lyrics_plain || media.lyrics_synced);
  if ($("btnLoadFullPlaylist")) {
    $("btnLoadFullPlaylist").hidden = !media.playlist_url;
    $("btnLoadFullPlaylist").onclick = () => {
      if (!media.playlist_url) return;
      $("urlInput").value = media.playlist_url;
      updatePlatformBadge(media.playlist_url);
      handleAnalyze(media.playlist_url);
    };
  }
  $("btnSendLocalToStems").hidden = media.platform !== "local";
  if (media.platform === "local") {
    $("btnSendLocalToStems").onclick = () => sendPathToStemSplitter(media.local_path || media.source_url, media.title);
  }

  $("durationBadge").textContent = formatDuration(media.duration);
  $("sourcePlatformPill").textContent = (platLabels[media.platform] || media.platform).toUpperCase();

  refreshArtwork(true);
  applyReactiveTheme("studio", media.platform);
  updateConvTrimUI();
  requestAnimationFrame(drawConvTrimWaveform);
}

function refreshArtwork(extract = false) {
  const m = state.currentMedia;
  if (!m) return;
  const rawUrl = state.useSquareCover ? (m.cover_square || m.thumbnail) : (m.cover_wide || m.thumbnail);
  const proxied = resolveCoverSrc(rawUrl);
  const img = $("artworkImg");
  img.crossOrigin = "anonymous";
  if (extract && rawUrl) img.onload = () => extractPalette(img);
  img.src = proxied;
  $("vinylLabelImg").src = proxied;

  const isSq = state.useSquareCover && state.mode === "audio";
  $("artworkFrame").classList.toggle("is-square", isSq);
  $("artworkFrame").classList.toggle("is-wide", !isSq);
  $("tiltStage").classList.toggle("video-aspect", !isSq);
  $("aspectBtnLabel").textContent = isSq ? "Artwork 1:1" : "Format 16:9";
}

function renderCollectionLeft(col) {
  state.currentMedia = col;
  $("standbyStage").hidden = true;
  $("singleMediaStage").hidden = true;
  $("collectionStage").hidden = false;
  syncConvStageButtons("collection");

  const cov = $("colCoverImg");
  cov.crossOrigin = "anonymous";
  cov.onload = () => extractPalette(cov);
  cov.src = resolveCoverSrc(col.thumbnail);

  $("colTitle").textContent = col.title;
  $("colSubtitle").textContent = `${col.artist} • ${col.tracks.length} piese • ${formatDuration(col.duration)}`;
  $("colBadges").innerHTML = `<span class="m-badge ${col.platform}">${col.platform.replace("_", " ")} ${col.content_type}</span>`;

  state.selectedTrackIndices = new Set(col.tracks.map((t) => t.index));
  $("colFilterInput").value = "";
  if ($("colLimitNotice")) $("colLimitNotice").hidden = !col.spotify_embed_capped;
  if ($("chkColSkipExisting")) $("chkColSkipExisting").checked = state.skipExisting !== false;
  applyReactiveTheme("studio", col.platform);
  renderCollectionRows();
  renderQualityController();
  if (col.platform === "spotify") {
    enrichPlaylistCoversInBackground(col);
  }
}

let activeCoverEnrichToken = 0;
async function enrichPlaylistCoversInBackground(col) {
  if (!col || !col.tracks || !col.tracks.length) return;
  const myToken = ++activeCoverEnrichToken;
  const pending = col.tracks.filter((t) => !t.cover_enriched && t.id && t.id.length === 22);
  if (!pending.length) return;

  const batchSize = 20;
  for (let i = 0; i < pending.length; i += batchSize) {
    if (myToken !== activeCoverEnrichToken || state.currentMedia !== col) return;
    const slice = pending.slice(i, i + batchSize);
    try {
      const res = await fetch("/api/playlist/enrich-covers", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          platform: col.platform || "spotify",
          track_ids: slice.map((t) => t.id),
        }),
      });
      if (!res.ok) continue;
      const d = await res.json();
      const covers = d.covers || {};
      if (myToken !== activeCoverEnrichToken || state.currentMedia !== col) return;

      for (const tr of slice) {
        const hd = covers[tr.id];
        if (hd) {
          tr.thumbnail = hd;
          tr.cover_enriched = true;
          const img = document.querySelector(`#collectionTracklist img.tr-thumb[data-track-id="${CSS.escape(tr.id)}"]`);
          if (img) img.src = resolveCoverSrc(hd);
        }
      }
    } catch (_) {}
  }
}

function renderCollectionRows() {
  const col = state.currentMedia;
  if (!col || !col.tracks) return;
  const f = ($("colFilterInput").value || "").trim().toLowerCase();
  const wrap = $("collectionTracklist");
  wrap.innerHTML = "";

  for (const tr of col.tracks) {
    if (f && !`${tr.title} ${tr.artist}`.toLowerCase().includes(f)) continue;
    const row = document.createElement("div");
    row.className = "track-row";
    row.innerHTML = `
      <input type="checkbox" ${state.selectedTrackIndices.has(tr.index) ? "checked" : ""} />
      <img class="tr-thumb" data-track-id="${tr.id || ""}" src="${resolveCoverSrc(tr.thumbnail || col.thumbnail)}" alt="" loading="lazy" />
      <div style="min-width:0">
        <div class="tr-title"></div>
        <div class="tr-artist"></div>
      </div>
      <div style="display:flex;align-items:center;gap:6px">
        <button type="button" class="icon-btn tr-prev-btn" title="Preview Live">${SVG_PLAY_MINI}</button>
        <span class="tr-dur">${formatDuration(tr.duration)}</span>
      </div>
    `;
    row.querySelector(".tr-title").textContent = `${tr.index}. ${tr.title}`;
    row.querySelector(".tr-artist").textContent = tr.artist;
    const cb = row.querySelector("input");
    cb.onchange = () => {
      if (cb.checked) state.selectedTrackIndices.add(tr.index);
      else state.selectedTrackIndices.delete(tr.index);
      renderQualityController();
    };
    const rowPrevBtn = row.querySelector(".tr-prev-btn");
    rowPrevBtn.onclick = (e) => {
      e.stopPropagation();
      previewOnlineItemWithLiveFx(
        {
          platform: col.platform,
          source_url: tr.source_url,
          title: tr.title,
          artist: tr.artist,
          duration: tr.duration,
          isrc: tr.isrc || "",
          preview_url: tr.preview_url || "",
          cover_square: tr.thumbnail || col.thumbnail,
          thumbnail: tr.thumbnail || col.thumbnail,
        },
        rowPrevBtn
      );
    };
    wrap.appendChild(row);
  }
}

function renderSearchView(results) {
  if (Array.isArray(results)) {
    state.lastSearchResults = results;
  }
  const all = state.lastSearchResults || [];
  $("navSearchCount").textContent = all.length;
  $("navSearchCount").hidden = all.length === 0;

  const filtered = all.filter((it) => {
    const d = Number(it.duration || 0);
    if (state.searchTypeFilter === "short") return d === 0 || d <= 360;
    if (state.searchTypeFilter === "long") return d > 360;
    return true;
  });

  const grid = $("searchGrid");
  grid.innerHTML = "";
  if (!filtered.length) {
    grid.innerHTML = `<div class="empty-box">${all.length ? "Niciun rezultat pentru filtrul selectat." : "Niciun rezultat găsit. Scrie numele unei piese sus și apasă Enter."}</div>`;
    return;
  }
  for (const it of filtered) {
    const plat = detectPlatform(it.url || "");
    const platTag = plat === "apple_music" ? "APPLE / HD" : plat === "spotify" ? "SPOTIFY" : "YOUTUBE";
    const card = document.createElement("div");
    card.className = "search-row-card";
    card.innerHTML = `
      <div class="src-cov-wrap">
        <img src="${resolveCoverSrc(it.thumbnail)}" alt="" loading="lazy" />
        <span class="src-dur-tag tnum">${formatDuration(it.duration)}</span>
      </div>
      <div class="src-meta">
        <div class="src-title"></div>
        <div class="src-sub">
          <span class="src-plat-pill">${platTag}</span>
          <span class="src-chan"></span>
        </div>
      </div>
      <div class="src-actions">
        <button type="button" class="chip-btn primary-soft sc-preview-btn">${SVG_PLAY_MINI}<span>Preview</span></button>
        <button type="button" class="chip-btn sc-dl-btn">${SVG_DL_MINI}<span>Salvează</span></button>
        <button type="button" class="icon-btn sc-conv-btn" title="Configurează în Convertor">${SVG_SLIDERS}</button>
      </div>
    `;
    card.querySelector(".src-title").textContent = it.title;
    card.querySelector(".src-chan").textContent = it.channel || "YouTube";

    const prevBtn = card.querySelector(".sc-preview-btn");
    prevBtn.onclick = (e) => {
      e.stopPropagation();
      previewOnlineItemWithLiveFx(
        {
          platform: plat === "search" || plat === "idle" ? "youtube" : plat,
          source_url: it.url,
          title: it.title,
          artist: it.channel || "YouTube",
          duration: it.duration,
          preview_url: it.preview_url || "",
          thumbnail: it.thumbnail,
        },
        prevBtn
      );
    };

    const dlBtn = card.querySelector(".sc-dl-btn");
    dlBtn.onclick = (e) => {
      e.stopPropagation();
      quickDownloadExploreTrack(
        {
          platform: plat === "search" || plat === "idle" ? "youtube" : plat,
          source_url: it.url,
          title: it.title,
          artist: it.channel || "",
          duration: it.duration || 0,
          thumbnail: it.thumbnail || "",
        },
        dlBtn
      );
    };

    const openInConv = () => {
      $("urlInput").value = it.url;
      updatePlatformBadge(it.url);
      handleAnalyze(it.url);
    };
    card.querySelector(".sc-conv-btn").onclick = (e) => { e.stopPropagation(); openInConv(); };
    card.onclick = openInConv;
    grid.appendChild(card);
  }
}

/* ==================== LIVE PREVIEW WITH FX & REAL-TIME LOADING PROGRESS ==================== */
const previewLoader = {
  active: false,
  pct: 0,
  target: 0,
  timer: null,
  hideTimeout: null,
  token: 0,
  triggerBtn: null,
  origBtnText: "",
};

function renderPreviewLoaderBars(pct, label) {
  const clamped = Math.max(0, Math.min(100, Math.round(pct)));
  const sWrap = $("studioPreviewProgress");
  const dWrap = $("dlFxPreviewProgress");
  const dpBar = $("dpPreviewLoader");

  if (sWrap && !sWrap.hidden) {
    $("studioPreviewFill").style.width = `${clamped}%`;
    $("studioPreviewPct").textContent = `${clamped}%`;
    if (label) $("studioPreviewStatus").textContent = label;
  }
  if (dWrap && !dWrap.hidden) {
    $("dlFxPreviewFill").style.width = `${clamped}%`;
    $("dlFxPreviewPct").textContent = `${clamped}%`;
    if (label) $("dlFxPreviewStatus").textContent = label;
  }
  if (dpBar && !dpBar.hidden) {
    $("dpPreviewLoaderFill").style.width = `${clamped}%`;
  }
}

function startPreviewLoader(token, title, triggerBtn = null) {
  finishPreviewLoader(false);
  previewLoader.active = true;
  previewLoader.token = token;
  previewLoader.pct = 10;
  previewLoader.target = 74;
  previewLoader.triggerBtn = triggerBtn;

  if (triggerBtn) {
    previewLoader.origBtnHtml = triggerBtn.innerHTML;
    if (!triggerBtn.classList.contains("icon-btn")) {
      triggerBtn.textContent = "Se încarcă...";
    }
    triggerBtn.classList.add("is-loading-preview");
  }

  if ($("btnPreviewTrack")) $("btnPreviewTrack").classList.add("is-loading-preview");
  if ($("previewTrackBtnText")) $("previewTrackBtnText").textContent = "Se încarcă...";
  if ($("btnDlFxLivePreview")) $("btnDlFxLivePreview").classList.add("is-loading-preview");
  if ($("dlPreviewBtnText")) $("dlPreviewBtnText").textContent = "Se încarcă...";

  const showStudioBars = state.activeView === "studio" && state.currentMedia;
  if ($("studioPreviewProgress")) $("studioPreviewProgress").hidden = !showStudioBars;
  if ($("dlFxPreviewProgress")) $("dlFxPreviewProgress").hidden = !showStudioBars;
  if ($("dpPreviewLoader")) $("dpPreviewLoader").hidden = false;

  if ($("playerArtist")) $("playerArtist").textContent = "Se încarcă stream-ul audio...";
  renderPreviewLoaderBars(10, "Se conectează la sursa audio...");

  previewLoader.timer = setInterval(() => {
    if (!previewLoader.active || previewLoader.token !== state.audioSessionToken) {
      finishPreviewLoader(false);
      return;
    }
    const diff = previewLoader.target - previewLoader.pct;
    if (diff > 0.4) {
      previewLoader.pct += Math.max(0.7, diff * 0.14);
    } else if (previewLoader.pct < 92) {
      previewLoader.pct += 0.35;
    }
    let msg = "Se conectează la sursa audio...";
    if (previewLoader.pct >= 72) msg = "Se pregătește buffer-ul & efectele DSP...";
    else if (previewLoader.pct >= 36) msg = "Se încarcă melodia pentru preview...";
    renderPreviewLoaderBars(previewLoader.pct, msg);
  }, 140);
}

function advancePreviewLoader(token, targetPct, label) {
  if (!previewLoader.active || previewLoader.token !== token) return;
  previewLoader.target = Math.max(previewLoader.target, targetPct);
  if (previewLoader.pct < targetPct * 0.65) previewLoader.pct = targetPct * 0.65;
  renderPreviewLoaderBars(previewLoader.pct, label);
}

function finishPreviewLoader(success = true, finalArtist = "") {
  if (previewLoader.timer) {
    clearInterval(previewLoader.timer);
    previewLoader.timer = null;
  }
  if (previewLoader.hideTimeout) {
    clearTimeout(previewLoader.hideTimeout);
    previewLoader.hideTimeout = null;
  }

  const restoreButtons = () => {
    if ($("btnPreviewTrack")) $("btnPreviewTrack").classList.remove("is-loading-preview");
    if ($("previewTrackBtnText")) {
      $("previewTrackBtnText").textContent = success && state.previewingStudioMedia ? "Se redă Live" : "Preview Live";
    }
    if ($("btnDlFxLivePreview")) $("btnDlFxLivePreview").classList.remove("is-loading-preview");
    if (previewLoader.triggerBtn) {
      previewLoader.triggerBtn.classList.remove("is-loading-preview");
      if (previewLoader.origBtnHtml !== undefined) {
        previewLoader.triggerBtn.innerHTML = previewLoader.origBtnHtml;
      }
      previewLoader.triggerBtn = null;
    }
  };

  if (success && previewLoader.active) {
    previewLoader.active = false;
    previewLoader.pct = 100;
    renderPreviewLoaderBars(100, "Se redă live!");
    if (finalArtist && $("playerArtist")) $("playerArtist").textContent = finalArtist;
    restoreButtons();
    previewLoader.hideTimeout = setTimeout(() => {
      if ($("studioPreviewProgress")) $("studioPreviewProgress").hidden = true;
      if ($("dlFxPreviewProgress")) $("dlFxPreviewProgress").hidden = true;
      if ($("dpPreviewLoader")) $("dpPreviewLoader").hidden = true;
    }, 550);
  } else {
    previewLoader.active = false;
    restoreButtons();
    if ($("studioPreviewProgress")) $("studioPreviewProgress").hidden = true;
    if ($("dlFxPreviewProgress")) $("dlFxPreviewProgress").hidden = true;
    if ($("dpPreviewLoader")) $("dpPreviewLoader").hidden = true;
  }
}

async function previewOnlineItemWithLiveFx(mediaObj, triggerBtn = null, opts = {}) {
  if (!mediaObj) return;
  const myToken = ++state.audioSessionToken;
  stopAllAudioExcept("playerAudio");

  const useDlFx = Boolean(opts && opts.useDlFx);
  const seekToSec = Number((opts && opts.seekToSec) || 0);
  const activeProf = PLAYBACK_PROFILES[state.playbackProfile] || PLAYBACK_PROFILES.hires_24;

  state.previewingStudioMedia = true;
  state.previewingDlFxOnly = useDlFx;
  state.spotifyDspActive = mediaObj.platform === "spotify";
  state.currentPlayingFilePath = "";
  state.activePlayerIndex = -1;
  state.playerFx = useDlFx ? cloneFx(state.dlFx) : cloneFx(activeProf.fx);
  state.playerFxBypass = false;
  syncMpFxControlsUI();
  renderPlayerPlaylist();

  const srcTag = mediaObj.platform === "spotify" ? "Spotify • Aura DSP" : "Preview";
  const fxName = useDlFx ? (describeFxShort(state.dlFx) || "FX LIVE") : (activeProf.pill || activeProf.title || "HI-RES DSP");
  state.livePlayingMeta = {
    active: true,
    source: mediaObj.platform === "spotify" ? "Spotify" : "Preview",
    title: mediaObj.title || "Melodie",
    artist: mediaObj.artist || "",
  };
  syncPlaybackProfileUI();

  const artistLabel = `${mediaObj.artist || "Aura Music"} • ${srcTag}`;
  startPreviewLoader(myToken, mediaObj.title || "Preview", triggerBtn);
  syncMiniPlayerVisibility();

  await ensurePlayerDsp();
  if (myToken !== state.audioSessionToken) return;
  advancePreviewLoader(myToken, 38, "Se extrage stream-ul audio...");

  let streamSrc = "";
  if (mediaObj.platform === "local" || (mediaObj.local_path && !mediaObj.source_url.startsWith("http"))) {
    streamSrc = resolveMediaStreamSrc(mediaObj.local_path || mediaObj.source_url);
  } else if (window.AURA_BUILD_PREVIEW_URL) {
    streamSrc = window.AURA_BUILD_PREVIEW_URL(mediaObj);
  } else {
    const params = new URLSearchParams({
      url: mediaObj.source_url,
      platform: mediaObj.platform || "youtube",
      artist: mediaObj.artist || "",
      title: mediaObj.title || "",
      duration: String(mediaObj.duration || 0),
      isrc: mediaObj.isrc || "",
    });
    streamSrc = `/api/preview-stream?${params.toString()}`;
  }

  if (!streamSrc) {
    finishPreviewLoader(false);
    showToast("Această sursă nu are preview disponibil în modul browser.");
    return;
  }

  let appliedInitialSeek = false;
  const audio = $("audioElement");
  audio.onloadstart = () => advancePreviewLoader(myToken, 52, "Se conectează la serverul audio...");
  audio.onloadedmetadata = () => {
    advancePreviewLoader(myToken, 78, "Stream găsit! Se încarcă audio...");
    if (!appliedInitialSeek && seekToSec > 1 && Number.isFinite(audio.duration) && seekToSec < audio.duration - 2) {
      appliedInitialSeek = true;
      try { audio.currentTime = seekToSec; } catch (_) {}
    }
  };
  audio.oncanplay = () => advancePreviewLoader(myToken, 95, "Gata! Pornire redare live...");
  audio.onplaying = () => {
    if (myToken !== state.audioSessionToken) return;
    finishPreviewLoader(true, artistLabel);
    if (useDlFx) {
      $("btnDlFxLivePreview").classList.add("playing");
      $("dlPreviewBtnText").textContent = `Live: ${describeFxShort(state.dlFx)}`;
    }
    syncPlaybackProfileUI();
  };
  audio.onwaiting = () => {
    if (myToken !== state.audioSessionToken || !state.previewingStudioMedia) return;
    if ($("dpPreviewLoader")) $("dpPreviewLoader").hidden = false;
    renderPreviewLoaderBars(68, "Se încarcă buffer-ul audio...");
  };
  audio.onerror = () => {
    if (myToken !== state.audioSessionToken) return;
    if (mediaObj.preview_url && !audio.src.includes(mediaObj.preview_url) && !audio.src.includes("proxy-image")) {
      advancePreviewLoader(myToken, 65, "Se încearcă stream-ul alternativ...");
      audio.src = resolveCoverSrc(mediaObj.preview_url);
      audio.play().catch(() => {});
    } else {
      state.spotifyDspActive = false;
      finishPreviewLoader(false);
      syncMiniPlayerVisibility();
      if ($("btnDlFxLivePreview")) $("btnDlFxLivePreview").classList.remove("playing");
      if ($("dlPreviewBtnText")) $("dlPreviewBtnText").textContent = "Preview cu Efecte";
      showToast("Nu s-a putut încărca stream-ul audio prin Aura Live DSP.");
    }
  };

  await playInDockedAndMainPlayer({
    token: myToken,
    streamUrl: streamSrc,
    title: mediaObj.title || "Preview Live",
    artist: "Se încarcă stream-ul Aura DSP...",
    cover: mediaObj.cover_square || mediaObj.thumbnail || "",
    lyricsSynced: mediaObj.lyrics_synced || "",
    lyricsPlain: mediaObj.lyrics_plain || "",
    isVideo: false,
    formatBadge: `${mediaObj.platform === "spotify" ? "SPOTIFY DSP" : "PREVIEW"} • ${fxName.toUpperCase()}`,
  });
}

/* ==================== DOWNLOAD / CONVERSION QUEUE ==================== */
async function triggerMasterDownload() {
  const m = state.currentMedia;
  if (!m) {
    const typed = $("urlInput").value.trim();
    if (typed) { await handleAnalyze(typed); return; }
    showToast("Lipește un link sus sau alege un fișier local.");
    $("urlInput").focus();
    return;
  }

  const fmt = state.mode === "audio" ? state.audioFormat : state.videoFormat;
  const qual = state.mode === "audio" ? state.audioQuality : state.videoQuality;
  const fxActive = isFxNonTrivial(state.dlFx);

  const commonParams = {
    mode: state.mode,
    format: fmt,
    quality: qual,
    sample_rate: state.sampleRate,
    channels: state.channels,
    fps_limit: state.fpsLimit,
    video_audio_bitrate: state.videoAudioBitrate,
    subtitles_mode: state.subtitlesMode,
    loudnorm: $("chkLoudnorm").checked,
    h264_compat: $("chkH264Compat").checked,
    embed_metadata: $("chkEmbedMeta").checked,
    save_artwork_file: $("chkSaveArtworkFile").checked,
    square_cover: state.useSquareCover,
    embed_lyrics: $("chkEmbedLyrics").checked,
    skip_existing: $("chkColSkipExisting") ? $("chkColSkipExisting").checked : (state.skipExisting !== false),
    audio_fx: fxActive ? { ...state.dlFx, enabled: true } : { enabled: false },
  };

  burst($("btnStartDownload"));

  if (m.tracks && m.tracks.length > 0) {
    const chosen = m.tracks.filter((t) => state.selectedTrackIndices.has(t.index));
    if (!chosen.length) { showToast("Selectează cel puțin o piesă."); return; }
    const items = chosen.map((tr) => ({
      ...commonParams,
      platform: m.platform,
      source_url: tr.source_url,
      is_collection_item: true,
      metadata: {
        title: tr.title,
        artist: tr.artist,
        album: tr.album || m.album || m.title,
        collection_name: m.title,
        year: tr.year || m.year || "",
        track_number: tr.track_number || String(tr.index),
        isrc: tr.isrc || "",
        duration: tr.duration,
        thumbnail: tr.thumbnail || m.thumbnail,
        cover_square: tr.thumbnail || m.cover_square || m.thumbnail,
        cover_wide: tr.thumbnail || m.cover_wide || m.thumbnail,
        source_url: tr.source_url,
      },
    }));

    const res = await fetch("/api/download-batch", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ items }),
    });
    const d = await res.json();
    if (res.ok && d.jobs) {
      d.jobs.forEach((j) => state.jobs.set(j.id, j));
      if (d.jobs[0]) state.latestInlineJobId = d.jobs[0].id;
      renderQueue();
      showToast(`Pornit: ${d.jobs.length} piese la ${fmt.toUpperCase()} (${qual}) — vezi progresul în Descărcări!`);
      switchView("queue");
    } else {
      showError(d.detail || "Nu s-a putut porni descărcarea lotului.");
    }
    return;
  }

  const editedMeta = {
    ...m,
    title: $("metaTitle").value.trim() || m.title,
    artist: $("metaArtist").value.trim() || m.artist,
    album: $("metaAlbum").value.trim() || m.album,
    year: $("metaYear").value.trim() || m.year,
    genre: $("metaGenre").value.trim() || m.genre,
    track_number: $("metaTrackNo").value.trim() || m.track_number,
  };

  const hasTrim = (!m.tracks || !m.tracks.length) && m.duration > 1 && (state.convTrimA > 0.005 || state.convTrimB < 0.995);
  const trimPayload = hasTrim
    ? {
        trim_start: Number((state.convTrimA * m.duration).toFixed(2)),
        trim_end: Number((state.convTrimB * m.duration).toFixed(2)),
      }
    : {};

  const res = await fetch("/api/download", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      ...commonParams,
      ...trimPayload,
      platform: m.platform,
      source_url: m.source_url,
      metadata: editedMeta,
    }),
  });
  const d = await res.json();
  if (res.ok && d.job) {
    state.jobs.set(d.job.id, d.job);
    state.latestInlineJobId = d.job.id;
    $("vinylDisc").classList.add("spinning");
    renderQueue();
    updateInlineJobStrip(d.job);
    showToast(`Conversie pornită: ${fmt.toUpperCase()} • ${qual}`);
  } else {
    showError(d.detail || "Nu s-a putut porni descărcarea.");
  }
}

function updateInlineJobStrip(job) {
  if (!job || job.id !== state.latestInlineJobId) return;
  const strip = $("inlineJobStrip");
  strip.hidden = false;
  $("ijsTitle").textContent = job.status === "error" ? `Eroare: ${job.error}` : `${job.stage}`;
  $("ijsStats").textContent = [`${Math.round(job.progress || 0)}%`, job.speed || "", job.file_size_mb ? `${job.file_size_mb} MB` : ""].filter(Boolean).join(" • ");
  $("ijsFill").style.width = `${job.progress || 0}%`;

  const isRunning = ["queued", "preparing", "downloading", "converting"].includes(job.status);
  $("ijsCancelBtn").hidden = !isRunning;
  $("ijsCancelBtn").onclick = () => cancelDownloadJob(job.id);

  const act = $("ijsActions");
  if (job.status === "completed") {
    act.hidden = false;
    $("ijsPlayBtn").onclick = () => playLocalMedia(job);
    $("ijsOpenFxBtn").onclick = () => sendFileToFxStudio(job.file_path);
    $("ijsOpenStemsBtn").onclick = () => sendPathToStemSplitter(job.file_path, job.title);
    $("ijsRevealBtn").onclick = () => revealPath(job.file_path);
  } else {
    act.hidden = true;
  }
}

async function cancelDownloadJob(jobId) {
  await fetch(`/api/jobs/${jobId}/cancel`, { method: "POST" });
  showToast("Descărcarea a fost anulată.");
}

async function retryDownloadJob(jobId) {
  const res = await fetch(`/api/jobs/${jobId}/retry`, { method: "POST" });
  const d = await res.json();
  if (res.ok && d.job) {
    state.jobs.delete(jobId);
    state.jobs.set(d.job.id, d.job);
    renderQueue();
    showToast("Descărcarea a fost repornită.");
  }
}

function connectWS() {
  if (window.AURA_CREATE_WS) {
    const ws = window.AURA_CREATE_WS((msg) => handleWsPayload(msg));
    if (ws) return;
  }
  const proto = location.protocol === "https:" ? "wss:" : "ws:";
  const ws = new WebSocket(`${proto}//${location.host}/ws`);
  ws.onmessage = (e) => {
    try { handleWsPayload(JSON.parse(e.data)); } catch (_) {}
  };
  ws.onclose = () => setTimeout(connectWS, 2000);
}

function handleWsPayload(msg) {
  if (!msg) return;
  if (msg.type === "snapshot") {
    state.jobs.clear();
    (msg.jobs || []).forEach((j) => {
      if (j && typeof j.id === "string" && j.id && j.status) state.jobs.set(j.id, j);
    });
    renderQueue();
    if (msg.stem_jobs && msg.stem_jobs.length) handleStemWsUpdate(msg.stem_jobs[0]);
  } else if (msg.type === "job_update" && msg.job) {
    if (msg.job.type === "window_state") {
      applyWindowMaximizedUI(Boolean(msg.job.maximized), Boolean(msg.job.fullscreen));
      return;
    }
    if (!msg.job.id || !msg.job.status) return;
    const prev = state.jobs.get(msg.job.id);
    state.jobs.set(msg.job.id, msg.job);
    renderQueue();
    updateInlineJobStrip(msg.job);

    if (msg.job.status === "completed" && (!prev || prev.status !== "completed")) {
      showToast(`Salvat: ${msg.job.file_name}`);
      burst($("btnStartDownload"), 28);
      loadHistory();
      loadPlayerLibrary(false);
      $("vinylDisc").classList.remove("spinning");
    } else if (msg.job.status === "error" && (!prev || prev.status !== "error")) {
      showToast(`Eroare: ${msg.job.error}`);
      $("vinylDisc").classList.remove("spinning");
    }
  } else if (msg.type === "stem_update" && msg.job) {
    handleStemWsUpdate(msg.job);
  } else if (msg.type === "app_update" && msg.update) {
    renderAppUpdateUI(msg.update);
  } else if (msg.type === "media_command" && msg.action) {
    handleGlobalMediaCommand(msg.action);
  } else if (msg.type === "miniplayer_cmd" && msg.action) {
    if (typeof window.handleMiniPlayerCommand === "function") {
      window.handleMiniPlayerCommand(msg.action, msg.value);
    }
  } else if (msg.type === "window_state") {
    applyWindowMaximizedUI(Boolean(msg.maximized), Boolean(msg.fullscreen));
  } else if (msg.type === "achievements_update") {
    if (window.AuraAchievements) window.AuraAchievements.onWsUpdate(msg);
  }
}

function applyWindowMaximizedUI(isMax, isFull = false) {
  document.body.classList.toggle("win-maximized", Boolean(isMax || isFull));
  setSvgHidden($("winIconMax"), Boolean(isMax));
  setSvgHidden($("winIconRestore"), !isMax);
  if ($("btnWinMax")) {
    $("btnWinMax").title = isMax ? "Restaurează fereastra" : "Maximizează fereastra";
  }
  if ($("btnWinFull")) {
    $("btnWinFull").classList.toggle("active-fs", Boolean(isFull));
    $("btnWinFull").title = isFull ? "Ieși din Full Screen (F11)" : "Full Screen (F11)";
  }
}

function initFramelessWindowChrome() {
  const isWebPages =
    location.hostname !== "127.0.0.1" &&
    location.hostname !== "localhost" &&
    location.protocol !== "file:";

  if (isWebPages) {
    document.body.classList.remove("is-frameless-desktop");
    if ($("winCtrlCluster")) $("winCtrlCluster").hidden = true;
    if ($("tbWinSep")) $("tbWinSep").hidden = true;
    if ($("winResizeLayer")) $("winResizeLayer").hidden = true;
    return;
  }

  const sendCtrl = async (action) => {
    try {
      const r = await fetch("/api/window/control", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action }),
      });
      const d = await r.json();
      if (d && typeof d.maximized === "boolean") {
        applyWindowMaximizedUI(d.maximized, Boolean(d.fullscreen));
      }
    } catch (_) {}
  };

  if ($("btnWinMin")) $("btnWinMin").onclick = () => sendCtrl("minimize");
  if ($("btnWinMax")) $("btnWinMax").onclick = () => sendCtrl("maximize");
  if ($("btnWinFull")) {
    $("btnWinFull").onclick = () => {
      sendCtrl("fullscreen");
      if (window.AuraAchievements) window.AuraAchievements.track("fullscreen");
    };
  }
  if ($("btnWinClose")) $("btnWinClose").onclick = () => sendCtrl("close");
  if ($("framelessDragArea")) $("framelessDragArea").ondblclick = () => sendCtrl("maximize");

  window.addEventListener("keydown", (e) => {
    if (e.key === "F11") {
      e.preventDefault();
      sendCtrl("fullscreen");
    }
  });

  // Check backend attachment (if opened in external browser without desktop_app.py, hide desktop controls)
  setTimeout(() => {
    fetch("/api/window/state")
      .then((r) => r.json())
      .then((d) => {
        if (d && d.attached === false) {
          document.body.classList.remove("is-frameless-desktop");
          if ($("winCtrlCluster")) $("winCtrlCluster").hidden = true;
          if ($("tbWinSep")) $("tbWinSep").hidden = true;
          if ($("winResizeLayer")) $("winResizeLayer").hidden = true;
        } else if (d && typeof d.maximized === "boolean") {
          applyWindowMaximizedUI(d.maximized, Boolean(d.fullscreen));
        }
      })
      .catch(() => {});
  }, 600);

  // Instant zero-lag window dragging on top drag zone & sidebar brand logo
  const bindDragElement = (dragEl) => {
    if (!dragEl) return;
    let dragState = null;
    let moveRaf = false;
    let pendingPos = null;

    const flushMove = () => {
      moveRaf = false;
      if (!pendingPos) return;
      const p = pendingPos;
      pendingPos = null;
      fetch("/api/window/move", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(p),
      }).catch(() => {});
    };

    dragEl.addEventListener("pointerdown", async (e) => {
      if (e.button !== 0 || e.target.closest("button, a, input, select")) return;
      const dpr = window.devicePixelRatio || 1;
      const startScreenX = e.screenX;
      const startScreenY = e.screenY;
      const offsetClientX = e.clientX;
      try {
        const st = await (await fetch("/api/window/state")).json();
        if (!st || !st.attached || st.fullscreen) return;
        dragEl.setPointerCapture(e.pointerId);
        dragState = {
          dpr,
          startScreenX,
          startScreenY,
          offsetClientX,
          wasMax: Boolean(st.maximized),
          orig: st.bounds || { x: 100, y: 100, w: 1360, h: 860 },
          restoredOnce: false,
        };
      } catch (_) {}
    });

    dragEl.addEventListener("pointermove", (e) => {
      if (!dragState) return;
      const dx = Math.round((e.screenX - dragState.startScreenX) * dragState.dpr);
      const dy = Math.round((e.screenY - dragState.startScreenY) * dragState.dpr);
      if (Math.abs(dx) < 3 && Math.abs(dy) < 3 && !dragState.restoredOnce) return;

      if (dragState.wasMax && !dragState.restoredOnce) {
        dragState.restoredOnce = true;
        const normW = dragState.orig.w || Math.round(1360 * dragState.dpr);
        const curPhysX = Math.round(e.screenX * dragState.dpr);
        const curPhysY = Math.round(e.screenY * dragState.dpr);
        const newX = Math.round(curPhysX - Math.min(0.85, offsetRatio(dragState.offsetClientX)) * normW);
        const newY = Math.max(0, curPhysY - Math.round(16 * dragState.dpr));
        dragState.orig.x = newX;
        dragState.orig.y = newY;
        dragState.startScreenX = e.screenX;
        dragState.startScreenY = e.screenY;
        pendingPos = { x: newX, y: newY, restore_if_max: true };
      } else {
        pendingPos = {
          x: dragState.orig.x + dx,
          y: dragState.orig.y + dy,
          restore_if_max: false,
        };
      }
      if (!moveRaf) {
        moveRaf = true;
        requestAnimationFrame(flushMove);
      }
    });

    const endDrag = () => { dragState = null; };
    dragEl.addEventListener("pointerup", endDrag);
    dragEl.addEventListener("pointercancel", endDrag);
  };

  function offsetRatio(clientX) {
    return Math.max(0.15, Math.min(0.85, clientX / Math.max(1, window.innerWidth)));
  }

  bindDragElement($("framelessDragArea"));
  bindDragElement(document.querySelector(".brand-box"));

  // Smooth 8-direction edge resizing for frameless window
  const rzLayer = $("winResizeLayer");
  if (rzLayer) {
    let activeRz = null;
    let rafPending = false;
    let nextBounds = null;

    const flushBounds = () => {
      rafPending = false;
      if (!nextBounds) return;
      const b = nextBounds;
      nextBounds = null;
      fetch("/api/window/bounds", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(b),
      }).catch(() => {});
    };

    rzLayer.querySelectorAll(".win-rz").forEach((grip) => {
      grip.addEventListener("pointerdown", async (e) => {
        if (e.button !== 0 || document.body.classList.contains("win-maximized")) return;
        e.preventDefault();
        grip.setPointerCapture(e.pointerId);
        try {
          const st = await (await fetch("/api/window/state")).json();
          if (!st || !st.bounds) return;
          activeRz = {
            dir: grip.dataset.rz || "",
            startX: e.screenX,
            startY: e.screenY,
            dpr: window.devicePixelRatio || 1,
            orig: st.bounds,
          };
        } catch (_) {}
      });

      grip.addEventListener("pointermove", (e) => {
        if (!activeRz) return;
        const dx = Math.round((e.screenX - activeRz.startX) * activeRz.dpr);
        const dy = Math.round((e.screenY - activeRz.startY) * activeRz.dpr);
        let { x, y, w, h } = activeRz.orig;
        const minW = Math.round(1080 * activeRz.dpr);
        const minH = Math.round(700 * activeRz.dpr);
        const dir = activeRz.dir;

        if (dir.includes("e")) w = Math.max(minW, w + dx);
        if (dir.includes("s")) h = Math.max(minH, h + dy);
        if (dir.includes("w")) {
          const nw = Math.max(minW, w - dx);
          x += w - nw;
          w = nw;
        }
        if (dir.includes("n")) {
          const nh = Math.max(minH, h - dy);
          y += h - nh;
          h = nh;
        }
        nextBounds = { x, y, w, h };
        if (!rafPending) {
          rafPending = true;
          requestAnimationFrame(flushBounds);
        }
      });

      const stopRz = () => { activeRz = null; };
      grip.addEventListener("pointerup", stopRz);
      grip.addEventListener("pointercancel", stopRz);
    });
  }
}

function handleGlobalMediaCommand(action) {
  const spActive =
    typeof window.isSpotifyLiveActiveOrPlaying === "function" &&
    window.isSpotifyLiveActiveOrPlaying();
  if (spActive && typeof window.handleSpotifyMediaCommand === "function") {
    window.handleSpotifyMediaCommand(action);
    return;
  }
  if (action === "prev") playNextOrPrev(-1);
  else if (action === "next") playNextOrPrev(1);
  else if (action === "play") {
    const m = typeof getActiveMediaEl === "function" ? getActiveMediaEl() : $("audioElement");
    if (m && m.paused && $("btnMpPlayToggle")) $("btnMpPlayToggle").click();
  } else if (action === "pause") {
    const m = typeof getActiveMediaEl === "function" ? getActiveMediaEl() : $("audioElement");
    if (m && !m.paused && $("btnMpPlayToggle")) $("btnMpPlayToggle").click();
  } else if (action === "toggle" && $("btnMpPlayToggle")) $("btnMpPlayToggle").click();
}

let appUpdateToastShown = false;
function renderAppUpdateUI(info) {
  if (!info) return;
  const verEl = $("settingsAppVersion");
  const stEl = $("settingsUpdateStatus");
  const btnInstSet = $("btnInstallUpdateSettings");
  const card = $("desktopUpdateCard");
  const btnSide = $("btnSidebarInstallUpdate");
  const btnSideTxt = $("ducBtnText");
  const barSideTrack = $("ducBarTrack");
  const barSideFill = $("ducBarFill");
  const barSetTrack = $("settingsUpdBarTrack");
  const barSetFill = $("settingsUpdBarFill");

  if (verEl && info.current_version) {
    verEl.textContent = info.is_web_pages
      ? "Aura Music • Web Studio"
      : `Aura Music v${info.current_version}`;
  }
  if (stEl) {
    stEl.textContent = info.error ? `Eroare: ${info.error}` : (info.stage || `Versiunea v${info.current_version}`);
    stEl.style.color = info.has_update ? "#34d399" : (info.error ? "#f87171" : "var(--txt-secondary)");
  }

  const busy = info.status === "downloading" || info.status === "installing";
  const showCard = !info.is_web_pages && (info.has_update || busy || info.status === "downloaded_portable");
  if (card) card.hidden = !showCard;

  if (showCard) {
    $("ducTitle").textContent = busy
      ? (info.status === "installing" ? "INSTALLER PORNIT" : "SE DESCARCĂ...")
      : `UPDATE v${info.latest_version}`;
    $("ducSub").textContent = info.stage || `v${info.current_version} → v${info.latest_version}`;
    if (barSideTrack) barSideTrack.hidden = !busy;
    if (barSideFill) barSideFill.style.width = `${Math.max(2, Math.min(100, Number(info.progress || 0)))}%`;
    if (btnSide) btnSide.disabled = busy;
    if (btnSideTxt) {
      btnSideTxt.textContent =
        info.status === "installing"
          ? "Se deschide..."
          : info.status === "downloading"
          ? `${Math.round(info.progress || 0)}%`
          : info.status === "downloaded_portable"
          ? "Pornește din nou"
          : "Descarcă & Instalează";
    }
  }

  if (barSetTrack) barSetTrack.hidden = !busy;
  if (barSetFill) barSetFill.style.width = `${Math.max(2, Math.min(100, Number(info.progress || 0)))}%`;
  if (btnInstSet) {
    btnInstSet.hidden = !info.has_update && !busy;
    btnInstSet.disabled = busy;
    btnInstSet.textContent = busy
      ? (info.status === "installing" ? "Installer pornit..." : `Se descarcă (${Math.round(info.progress || 0)}%)`)
      : `Descarcă & Instalează v${info.latest_version}`;
  }

  if (info.has_update && info.status === "available" && !appUpdateToastShown) {
    appUpdateToastShown = true;
    showToast(`Actualizare nouă disponibilă: v${info.latest_version}!`);
  }
}

async function checkForAppUpdates(manual = false) {
  const btn = $("btnCheckUpdates");
  if (manual && btn) {
    btn.disabled = true;
    btn.textContent = "Se verifică...";
  }
  try {
    const res = await fetch("/api/app/check-update", { method: "POST" });
    const d = await res.json();
    renderAppUpdateUI(d);
    if (manual) {
      if (d.is_web_pages) showToast("Versiunea Web de pe GitHub Pages se actualizează automat.");
      else if (d.has_update) showToast(`Versiunea v${d.latest_version} este gata de instalare!`);
      else if (d.status === "error") showToast(d.stage || "Nu s-a putut verifica GitHub Releases.");
      else showToast(`Aplicația este la zi (v${d.current_version}).`);
    }
  } catch (_) {
    if (manual) showToast("Nu s-au putut verifica actualizările momentan.");
  } finally {
    if (manual && btn) {
      btn.disabled = false;
      btn.textContent = "Caută Actualizări";
    }
  }
}

async function triggerAppUpdateInstall() {
  try {
    const res = await fetch("/api/app/install-update", { method: "POST" });
    const d = await res.json();
    renderAppUpdateUI(d);
    if (d.status === "downloading") {
      showToast(`Se descarcă Aura Music v${d.latest_version}...`);
    }
  } catch (_) {
    showToast("Eroare la pornirea actualizării.");
  }
}

function renderQueue() {
  for (const [k, v] of Array.from(state.jobs.entries())) {
    if (!k || !v || !v.id || !v.status) state.jobs.delete(k);
  }
  const arr = Array.from(state.jobs.values()).sort((a, b) => (b.created_at || 0) - (a.created_at || 0));
  const activeJobs = arr.filter((j) => ["queued", "preparing", "downloading", "converting"].includes(j.status));
  const activeCount = activeJobs.length;
  const doneCount = arr.filter((j) => j.status === "completed").length;
  const skippedCount = arr.filter((j) => j.status === "completed" && j.skipped).length;
  const failedCount = arr.filter((j) => j.status === "error" || j.status === "cancelled").length;

  $("navQueueCount").textContent = activeCount;
  $("navQueueCount").hidden = activeCount === 0;

  if ($("btnCancelAllJobs")) $("btnCancelAllJobs").hidden = activeCount === 0;
  if ($("btnRetryFailedJobs")) $("btnRetryFailedJobs").hidden = failedCount === 0;

  let overallPct = 0;
  if (arr.length > 0) {
    const totalProg = arr.reduce((acc, j) => {
      if (["completed", "error", "cancelled"].includes(j.status)) return acc + 100;
      return acc + Number(j.progress || 0);
    }, 0);
    overallPct = Math.round(totalProg / arr.length);
  }

  let liveSpeedSum = 0;
  let firstEta = "";
  for (const aj of activeJobs) {
    const m = String(aj.speed || "").match(/([\d.]+)\s*MB/i);
    if (m) liveSpeedSum += parseFloat(m[1]) || 0;
    if (!firstEta && aj.eta) firstEta = aj.eta;
  }

  if ($("batchProgressPct")) $("batchProgressPct").textContent = `${overallPct}%`;
  if ($("batchProgressFill")) $("batchProgressFill").style.width = `${overallPct}%`;
  if ($("dlGlobalSpeed")) $("dlGlobalSpeed").textContent = `${liveSpeedSum.toFixed(1)} MB/s`;
  if ($("dlGlobalSlots")) $("dlGlobalSlots").textContent = `${activeCount} / ${state.maxConcurrent || 2} max`;
  if ($("dlGlobalEta")) {
    $("dlGlobalEta").textContent = activeCount > 0 ? (firstEta || "În curs...") : (arr.length ? "Finalizat" : "Pregătit");
  }
  if ($("batchProgressTitle")) {
    $("batchProgressTitle").textContent =
      activeCount > 0
        ? `Descărcare în curs (${activeCount} active)`
        : arr.length > 0
        ? "Toate descărcările din lot sunt finalizate"
        : "Coadă Turbo Pregătită";
  }
  if ($("batchProgressStats")) {
    const statParts = [`${doneCount} / ${arr.length} finalizate`];
    if (skippedCount > 0) statParts.push(`${skippedCount} sărite (Sync)`);
    if (failedCount > 0) statParts.push(`${failedCount} eșuate/anulate`);
    $("batchProgressStats").textContent = statParts.join(" • ");
  }

  const visibleJobs = arr.filter((j) => {
    if (state.dlFilter === "active") return !["completed", "error", "cancelled"].includes(j.status);
    if (state.dlFilter === "done") return j.status === "completed";
    if (state.dlFilter === "failed") return j.status === "error" || j.status === "cancelled";
    return true;
  });

  const wrap = $("activeJobsList");
  if (!visibleJobs.length) {
    wrap.innerHTML = `<div class="empty-box">${arr.length ? "Nicio descărcare în această categorie." : "Nicio descărcare activă momentan. Lipește un link în Convertor sau descarcă din Explore / Spotify."}</div>`;
    return;
  }
  wrap.innerHTML = "";
  for (const j of visibleJobs) {
    const qSuffix = j.mode === "video" && /^\d+$/.test(j.quality) ? "p" : (j.mode === "audio" && /^\d+$/.test(j.quality) ? "k" : "");
    const card = document.createElement("div");
    card.className = `job-card ${j.status}`;
    card.innerHTML = `
      <img class="job-thumb" src="${resolveCoverSrc(j.thumbnail)}" alt="" />
      <div class="job-main">
        <div class="job-title-row">
          <span class="job-title"></span>
          <span class="job-fmt-tag">${String(j.format || "AUDIO").toUpperCase()} • ${j.quality || ""}${qSuffix}</span>
        </div>
        <div class="job-meta-row">
          <span>${j.status === "error" ? j.error : j.stage}</span>
          <span class="job-telemetry">${[j.speed, j.eta ? "ETA " + j.eta : "", j.file_size_mb ? j.file_size_mb + " MB" : ""].filter(Boolean).join(" • ")}</span>
        </div>
        <div class="job-bar-track"><div class="job-bar-fill" style="width:${j.progress || 0}%"></div></div>
      </div>
      <div class="job-actions"></div>
    `;
    card.querySelector(".job-title").textContent = j.artist ? `${j.artist} — ${j.title}` : j.title;
    const act = card.querySelector(".job-actions");
    if (j.status === "completed") {
      const bp = document.createElement("button");
      bp.className = "chip-btn primary-soft";
      bp.textContent = "Redă";
      bp.onclick = () => playLocalMedia(j);
      const bfx = document.createElement("button");
      bfx.className = "chip-btn";
      bfx.textContent = "Efecte";
      bfx.onclick = () => sendFileToFxStudio(j.file_path);
      const bst = document.createElement("button");
      bst.className = "chip-btn";
      bst.textContent = "AI Stems";
      bst.onclick = () => sendPathToStemSplitter(j.file_path, j.title);
      const bf = document.createElement("button");
      bf.className = "icon-btn";
      bf.title = "Arată în Explorer";
      bf.innerHTML = SVG_FOLDER;
      bf.onclick = () => revealPath(j.file_path);
      act.append(bp, bfx, bst, bf);
    } else if (j.status === "error" || j.status === "cancelled") {
      const br = document.createElement("button");
      br.className = "chip-btn";
      br.textContent = "Reîncearcă";
      br.onclick = () => retryDownloadJob(j.id);
      act.append(br);
    } else {
      const pct = document.createElement("span");
      pct.style.cssText = "font-family:'JetBrains Mono',monospace;font-size:0.75rem;font-weight:700;margin-right:6px";
      pct.textContent = `${Math.round(j.progress || 0)}%`;
      const bc = document.createElement("button");
      bc.className = "chip-btn danger";
      bc.textContent = "Anulează";
      bc.onclick = () => cancelDownloadJob(j.id);
      act.append(pct, bc);
    }
    wrap.appendChild(card);
  }
}

async function removeOrDeleteTrack(filePath, deleteFromDisk = false) {
  if (deleteFromDisk) {
    const ok = confirm("Ștergi definitiv acest fișier de pe disc?");
    if (!ok) return;
  }
  // If currently playing this track, stop playback first so Windows file handle is released!
  if (state.currentPlayingFilePath && state.currentPlayingFilePath.toLowerCase() === filePath.toLowerCase()) {
    stopAllAudioExcept("none");
    $("audioElement").src = "";
    $("mpVideoElement").src = "";
    state.hasLoadedPlayerTrack = false;
    state.currentPlayingFilePath = "";
    state.activePlayerIndex = -1;
    $("mpNowTitle").textContent = "Nicio melodie selectată";
    $("mpNowArtist").textContent = "Alege o piesă din dreapta sau adaugă un folder cu muzică din PC";
    syncMiniPlayerVisibility();
  }

  const res = await fetch("/api/library/remove", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ path: filePath, delete_file: deleteFromDisk }),
  });
  const d = await res.json();
  if (!res.ok) {
    showToast(d.detail || "Fișierul nu a putut fi șters.");
    return;
  }
  state.playerTracks = d.tracks || [];
  state.history = d.history || [];
  $("navLibCount").textContent = state.history.length;
  $("navLibCount").hidden = state.history.length === 0;
  applyPlayerTrackFilter();
  renderHistoryList();
  showToast(deleteFromDisk ? "Fișier șters de pe disc." : "Melodie eliminată din listă.");
}

async function loadHistory(scanDisk = false) {
  try {
    const res = await fetch(scanDisk ? "/api/history?scan=true" : "/api/history");
    const d = await res.json();
    state.history = d.history || [];
    $("navLibCount").textContent = state.history.length;
    $("navLibCount").hidden = state.history.length === 0;
    renderHistoryList();
    return state.history.length;
  } catch (_) {
    return 0;
  }
}

function renderHistoryList() {
  const wrap = $("historyJobsList");
  const q = ($("libSearchInput") ? $("libSearchInput").value : "").trim().toLowerCase();

  const totalMb = state.history.reduce((s, it) => s + (Number(it.file_size_mb) || 0), 0);
  const sizeStr = totalMb >= 1024 ? `${(totalMb / 1024).toFixed(2)} GB` : `${totalMb.toFixed(1)} MB`;
  if ($("libStatsPill")) {
    $("libStatsPill").textContent = `${state.history.length} fișiere • ${sizeStr} ocupați`;
  }

  const filtered = state.history.filter((it) => {
    if (q && !`${it.title || ""} ${it.artist || ""} ${it.format || ""}`.toLowerCase().includes(q)) return false;
    const fmtUp = String(it.format || "").toUpperCase();
    const plat = String(it.platform || "").toLowerCase();
    const isVid = Boolean(it.is_video || it.mode === "video" || ["MP4", "MKV", "WEBM"].includes(fmtUp));
    if (state.libCatFilter === "lossless") return ["FLAC", "WAV"].includes(fmtUp);
    if (state.libCatFilter === "mp3") return !isVid && !["FLAC", "WAV"].includes(fmtUp);
    if (state.libCatFilter === "video") return isVid;
    if (state.libCatFilter === "fx") return plat === "fx" || /\(slowed|\(8d|\(nightcore|\(reverb|\(lofi/i.test(it.title || "");
    if (state.libCatFilter === "stems") return plat === "stems";
    return true;
  });

  wrap.className = state.libViewMode === "grid" ? "lib-grid-view" : "lib-list-view";

  if (!filtered.length) {
    wrap.className = "lib-list-view";
    wrap.innerHTML = `<div class="empty-box">${
      state.history.length
        ? "Niciun fișier găsit pentru filtrul selectat."
        : "Biblioteca este goală momentan. Apasă «Scanează Folder» sus sau descarcă o melodie."
    }</div>`;
    return;
  }

  wrap.innerHTML = "";
  for (const it of filtered) {
    if (state.libViewMode === "grid") {
      const card = document.createElement("div");
      card.className = "lib-card";
      card.innerHTML = `
        <div class="lc-art">
          <img src="${resolveCoverSrc(it.thumbnail || `/api/local/cover?path=${encodeURIComponent(it.file_path || "")}`)}" alt="" loading="lazy" />
          <span class="lc-fmt-pill">${it.format || "AUDIO"}</span>
          <div class="lc-play-ovr">
            <span class="lc-play-circle">${SVG_PLAY_MINI}</span>
          </div>
        </div>
        <div>
          <div class="lc-title"></div>
          <div class="lc-sub"></div>
        </div>
        <div class="lc-foot">
          <span class="lc-size tnum">${it.file_size_mb ? it.file_size_mb + " MB" : "Local"}</span>
          <div class="lc-btns">
            <button type="button" class="icon-btn lc-fx" title="Studio Efecte">${SVG_FX}</button>
            <button type="button" class="icon-btn lc-ai" title="Separare Voce AI">${SVG_MIC}</button>
            <button type="button" class="icon-btn lc-dir" title="Arată în Explorer">${SVG_FOLDER}</button>
            <button type="button" class="icon-btn danger-hover lc-del" title="Șterge de pe disc">${SVG_TRASH}</button>
          </div>
        </div>
      `;
      card.querySelector(".lc-title").textContent = it.title || "Media";
      card.querySelector(".lc-sub").textContent = it.artist || it.album || "Colecție Locală";
      card.querySelector(".lc-art").onclick = () => playLocalMedia(it);
      card.querySelector(".lc-fx").onclick = () => sendFileToFxStudio(it.file_path);
      card.querySelector(".lc-ai").onclick = () => sendPathToStemSplitter(it.file_path, it.title);
      card.querySelector(".lc-dir").onclick = () => revealPath(it.file_path);
      card.querySelector(".lc-del").onclick = () => removeOrDeleteTrack(it.file_path, true);
      wrap.appendChild(card);
    } else {
      const card = document.createElement("div");
      card.className = "job-card completed";
      card.innerHTML = `
        <img class="job-thumb" src="${resolveCoverSrc(it.thumbnail || `/api/local/cover?path=${encodeURIComponent(it.file_path || "")}`)}" alt="" loading="lazy" />
        <div class="job-main">
          <div class="job-title-row">
            <span class="job-title"></span>
            <span class="job-fmt-tag">${it.format}${it.quality ? " • " + it.quality : ""}</span>
          </div>
          <div class="job-meta-row">
            <span>${it.file_size_mb ? it.file_size_mb + " MB" : "Salvat"}</span>
          </div>
        </div>
        <div class="job-actions"></div>
      `;
      card.querySelector(".job-title").textContent = it.artist ? `${it.artist} — ${it.title}` : it.title;
      const act = card.querySelector(".job-actions");

      const bp = document.createElement("button");
      bp.className = "chip-btn primary-soft";
      bp.textContent = "Redă";
      bp.onclick = () => playLocalMedia(it);

      const bfx = document.createElement("button");
      bfx.className = "chip-btn";
      bfx.textContent = "Efecte";
      bfx.onclick = () => sendFileToFxStudio(it.file_path);

      const bst = document.createElement("button");
      bst.className = "chip-btn";
      bst.textContent = "AI Stems";
      bst.onclick = () => sendPathToStemSplitter(it.file_path, it.title);

      const bf = document.createElement("button");
      bf.className = "icon-btn";
      bf.title = "Arată în Explorer";
      bf.innerHTML = SVG_FOLDER;
      bf.onclick = () => revealPath(it.file_path);

      const bdel = document.createElement("button");
      bdel.className = "icon-btn danger-hover";
      bdel.title = "Șterge fișierul de pe disc";
      bdel.innerHTML = SVG_TRASH;
      bdel.onclick = () => removeOrDeleteTrack(it.file_path, true);

      act.append(bp, bfx, bst, bf, bdel);
      wrap.appendChild(card);
    }
  }
}

async function revealPath(path) {
  await fetch("/api/reveal", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ path }),
  });
}
window.revealPath = revealPath;

/* ==================== UNIFIED IN-APP MUSIC PLAYER ==================== */
function parseLrcLyrics(lrcText) {
  if (!lrcText) return [];
  const lines = lrcText.split(/\r?\n/);
  const parsed = [];
  const timeExp = /\[(\d{1,2}):(\d{2})(?:[.:](\d{1,3}))?\]/g;
  const creditExp = /^(?:作词|作曲|编曲|制作人|混音|Lyricist|Composer|Arranger|Producer)\s*[:：]/i;
  for (const ln of lines) {
    if (/^\[(?:ti|ar|al|by|offset|re|ve|length):/i.test(ln.trim())) continue;
    let match;
    const times = [];
    while ((match = timeExp.exec(ln)) !== null) {
      const m = parseInt(match[1], 10);
      const s = parseInt(match[2], 10);
      const ms = match[3] ? parseInt(match[3].slice(0, 3).padEnd(3, "0"), 10) : 0;
      times.push(m * 60 + s + ms / 1000);
    }
    const text = ln.replace(/\[.*?\]/g, "").trim();
    if (times.length && text && !creditExp.test(text)) {
      for (const t of times) parsed.push({ time: t, text });
    }
  }
  return parsed.sort((a, b) => a.time - b.time);
}

let _liveLyricsUpgradeToken = 0;
function renderPlayerLyrics(lyricsSynced, lyricsPlain, trackMeta = null) {
  const box = $("mpKaraokeContainer");
  box.innerHTML = "";
  state.parsedKaraokeLines = parseLrcLyrics(lyricsSynced);

  if (state.parsedKaraokeLines.length > 0) {
    if ($("mpLyricsSyncBadge")) $("mpLyricsSyncBadge").textContent = "VERSURI SINCRONIZATE • LRC LIVE";
    if ($("mpLyricsSyncHint")) $("mpLyricsSyncHint").textContent = "Apasă pe un vers pentru salt instant";
    state.parsedKaraokeLines.forEach((item, idx) => {
      const div = document.createElement("div");
      div.className = "k-line";
      div.dataset.kidx = String(idx);
      div.textContent = item.text;
      div.onclick = () => {
        const mediaEl = state.isPlayingVideo ? $("mpVideoElement") : $("audioElement");
        if (mediaEl.duration) mediaEl.currentTime = item.time;
      };
      box.appendChild(div);
    });
    const mediaEl = state.isPlayingVideo ? $("mpVideoElement") : $("audioElement");
    if (mediaEl && mediaEl.currentTime > 0) updateKaraokeHighlight(mediaEl.currentTime);
    return;
  }

  if (lyricsPlain) {
    if ($("mpLyricsSyncBadge")) $("mpLyricsSyncBadge").textContent = "VERSURI TEXT (FĂRĂ TIMP ÎN BAZA DE DATE)";
    if ($("mpLyricsSyncHint")) $("mpLyricsSyncHint").textContent = "Doar text static disponibil pentru această piesă";
    for (const ln of lyricsPlain.split(/\r?\n/)) {
      const div = document.createElement("div");
      div.className = "k-line active";
      div.style.fontSize = "0.9rem";
      div.textContent = ln || " ";
      box.appendChild(div);
    }
  } else {
    if ($("mpLyricsSyncBadge")) $("mpLyricsSyncBadge").textContent = "VERSURI SINCRONIZATE • LRC LIVE";
    if ($("mpLyricsSyncHint")) $("mpLyricsSyncHint").textContent = "Apasă pe un vers pentru salt instant";
    box.innerHTML = `<div class="mp-lyrics-empty">Se caută versuri sincronizate...</div>`;
  }

  // Only upgrade if a REAL synced .lrc exists in LRCLIB or NetEase!
  if (trackMeta && trackMeta.title && !trackMeta._alreadyQueriedSynced) {
    const upTok = ++_liveLyricsUpgradeToken;
    const qs = new URLSearchParams({
      artist: trackMeta.artist || "",
      title: trackMeta.title || "",
      duration: String(Math.round(trackMeta.duration || 0)),
    });
    fetch(`/api/spotify/lyrics?${qs.toString()}`)
      .then((r) => r.json())
      .then((ly) => {
        if (upTok !== _liveLyricsUpgradeToken) return;
        if (ly && ly.synced) {
          renderPlayerLyrics(ly.synced, ly.plain || lyricsPlain || "", { ...trackMeta, _alreadyQueriedSynced: true });
        } else if (!lyricsPlain && ly && ly.plain) {
          renderPlayerLyrics("", ly.plain, { ...trackMeta, _alreadyQueriedSynced: true });
        } else if (!lyricsPlain) {
          box.innerHTML = `<div class="mp-lyrics-empty">Această melodie nu are versuri încorporate.</div>`;
        }
      })
      .catch(() => {
        if (upTok === _liveLyricsUpgradeToken && !lyricsPlain) {
          box.innerHTML = `<div class="mp-lyrics-empty">Această melodie nu are versuri încorporate.</div>`;
        }
      });
  } else if (!lyricsPlain) {
    box.innerHTML = `<div class="mp-lyrics-empty">Această melodie nu are versuri încorporate.</div>`;
  }
}

function updateKaraokeHighlight(curTimeSec) {
  if (!state.parsedKaraokeLines.length) return;
  let activeIdx = -1;
  for (let i = 0; i < state.parsedKaraokeLines.length; i++) {
    if (curTimeSec + 0.15 >= state.parsedKaraokeLines[i].time) activeIdx = i;
    else break;
  }
  const nodes = $("mpKaraokeContainer").querySelectorAll(".k-line");
  nodes.forEach((n, idx) => {
    const isAct = idx === activeIdx;
    if (isAct && !n.classList.contains("active")) {
      n.classList.add("active");
      if (state.activeView === "player" && state.playerActiveTab === "lyrics") {
        n.scrollIntoView({ behavior: "smooth", block: "center" });
      }
    } else if (!isAct) {
      n.classList.remove("active");
    }
  });
}

async function loadPlayerLibrary(autoSelectFirst = false) {
  try {
    const res = await fetch("/api/player/library");
    const d = await res.json();
    state.playerTracks = d.tracks || [];
    applyPlayerTrackFilter();
    if (autoSelectFirst && state.activePlayerIndex < 0 && state.filteredPlayerTracks.length > 0) {
      playTrackFromPlaylist(0, false);
    }
  } catch (_) {}
}

function applyPlayerTrackFilter() {
  const q = ($("mpSearchInput").value || "").trim().toLowerCase();
  const f = state.playerFilter;
  state.filteredPlayerTracks = state.playerTracks.filter((t) => {
    if (f === "audio" && t.is_video) return false;
    if (f === "video" && !t.is_video) return false;
    if (f === "lyrics" && !t.has_lyrics) return false;
    if (q && !`${t.title} ${t.artist} ${t.album}`.toLowerCase().includes(q)) return false;
    return true;
  });
  $("mpTrackCountSub").textContent = `${state.filteredPlayerTracks.length} melodii`;
  renderPlayerPlaylist();
}

function renderPlayerPlaylist() {
  const wrap = $("mpTracklist");
  wrap.innerHTML = "";
  if (!state.filteredPlayerTracks.length) {
    wrap.innerHTML = `<div class="empty-box">Lista este goală. Descarcă o melodie sau apasă <strong>+ Folder</strong> sus.</div>`;
    return;
  }

  state.filteredPlayerTracks.forEach((tr, visIdx) => {
    const masterIdx = state.playerTracks.findIndex((x) => x.path === tr.path);
    const isCur = state.currentPlayingFilePath && state.currentPlayingFilePath.toLowerCase() === tr.path.toLowerCase();
    const dj = (state.mpDjMeta || {})[tr.path];
    const djHtml =
      state.mpDjMix && dj
        ? `<span class="mp-dj-inline"><span class="dj-bpm-cell">${dj.bpm}</span><span class="dj-camelot-badge" style="background:${dj.color}">${dj.camelot}</span></span>`
        : "";

    const el = document.createElement("div");
    el.className = `mp-track-item ${isCur ? "playing" : ""}`;
    const cov = resolveCoverSrc(tr.cover_url);
    el.innerHTML = `
      <span class="mp-tr-idx tnum">${isCur ? "▶" : visIdx + 1}</span>
      <img class="mp-tr-cov" src="${cov}" alt="" loading="lazy" />
      <div style="min-width:0">
        <div class="mp-tr-title"></div>
        <div class="mp-tr-sub"></div>
      </div>
      <div class="mp-tr-right">
        ${djHtml}
        <span class="job-fmt-tag">${tr.format}</span>
        <button type="button" class="icon-btn tr-fx" title="Studio Efecte">${SVG_FX}</button>
        <button type="button" class="icon-btn tr-ai" title="Separare Voce AI">${SVG_MIC}</button>
        <button type="button" class="icon-btn danger-hover tr-rm" title="Elimină din listă">${SVG_CLOSE}</button>
        <button type="button" class="icon-btn danger-hover tr-del" title="Șterge fișierul de pe disc">${SVG_TRASH}</button>
        <span class="mp-tr-dur tnum">${formatDuration(tr.duration)}</span>
      </div>
    `;
    el.querySelector(".mp-tr-title").textContent = tr.title;
    el.querySelector(".mp-tr-sub").textContent = tr.artist || tr.album || "Fișier Local";
    el.onclick = (e) => {
      if (e.target.closest("button")) return;
      playTrackFromPlaylist(masterIdx, true);
    };
    el.querySelector(".tr-fx").onclick = () => sendFileToFxStudio(tr.path);
    el.querySelector(".tr-ai").onclick = () => sendPathToStemSplitter(tr.path, tr.title);
    el.querySelector(".tr-rm").onclick = () => removeOrDeleteTrack(tr.path, false);
    el.querySelector(".tr-del").onclick = () => removeOrDeleteTrack(tr.path, true);
    wrap.appendChild(el);

    if (state.mpDjMix && visIdx < state.filteredPlayerTracks.length - 1) {
      const autoRow = document.createElement("div");
      autoRow.className = "dj-auto-row";
      autoRow.innerHTML = `<button type="button" class="dj-auto-pill" title="Crossfade DJ activ (${state.mpCrossfadeSec || 6}s)"><span class="dj-auto-icon">✦</span><span>Auto • ${state.mpCrossfadeSec || 6}s</span></button>`;
      autoRow.querySelector("button").onclick = () => {
        const nextOrder = [4, 6, 8];
        state.mpCrossfadeSec = nextOrder[(nextOrder.indexOf(state.mpCrossfadeSec || 6) + 1) % nextOrder.length];
        if ($("selMpCrossfade")) $("selMpCrossfade").value = String(state.mpCrossfadeSec);
        renderPlayerPlaylist();
        showToast(`Crossfade DJ setat la ${state.mpCrossfadeSec}s`);
        if (window.AuraAchievements) window.AuraAchievements.track("dj_crossfade");
      };
      wrap.appendChild(autoRow);
    }
  });
}

async function playInDockedAndMainPlayer({
  token,
  streamUrl,
  filePath = "",
  title,
  artist,
  cover,
  lyricsSynced = "",
  lyricsPlain = "",
  isVideo = false,
  formatBadge = "AUDIO",
}) {
  if (token !== undefined && token !== state.audioSessionToken) return;

  stopAllAudioExcept(isVideo ? "playerVideo" : "playerAudio");

  state.hasLoadedPlayerTrack = true;
  state.currentPlayingFilePath = filePath || "";
  if (window.AuraAchievements) window.AuraAchievements.track("play_track");

  const covResolved = resolveCoverSrc(cover);
  $("playerTitle").textContent = title || "Melodie";
  $("playerArtist").textContent = artist || "Aura Music";
  $("playerCover").src = covResolved;

  $("mpNowTitle").textContent = title || "Melodie";
  $("mpNowArtist").textContent = artist || "Aura Music";
  if ($("mpNowFormatText")) $("mpNowFormatText").textContent = formatBadge;
  else $("mpNowFormatBadge").textContent = formatBadge;
  if (filePath) {
    const activeProf = PLAYBACK_PROFILES[state.playbackProfile] || PLAYBACK_PROFILES.hires_24;
    state.previewingDlFxOnly = false;
    state.playerFx = cloneFx(activeProf.fx);
    state.playerFxBypass = false;
    syncMpFxControlsUI();
    state.livePlayingMeta = {
      active: true,
      source: String(formatBadge || "Player").split("•")[0].trim(),
      title: title || "Melodie",
      artist: artist || "",
    };
  }
  syncPlaybackProfileUI();
  $("mpBigCover").crossOrigin = "anonymous";
  $("mpBigCover").onload = () => extractPalette($("mpBigCover"));
  $("mpBigCover").src = covResolved;
  $("mpVinylImg").src = covResolved;

  const matchedTrack = filePath ? state.playerTracks.find((t) => t.path === filePath) : null;
  renderPlayerLyrics(lyricsSynced, lyricsPlain, {
    title: title || "",
    artist: artist || "",
    duration: (matchedTrack && matchedTrack.duration) || 0,
  });

  const audio = $("audioElement");
  const video = $("mpVideoElement");

  state.isPlayingVideo = Boolean(isVideo);
  if (isVideo) {
    audio.pause();
    audio.src = "";
    $("mpCoverDeck").hidden = true;
    $("mpVideoWrap").hidden = false;
    video.src = streamUrl;
    switchView("player");
    setMpTab("visual");
    syncMiniPlayerVisibility();
    video.play().catch(() => {});
  } else {
    video.pause();
    video.src = "";
    $("mpVideoWrap").hidden = true;
    $("mpCoverDeck").hidden = false;
    await ensurePlayerDsp();
    if (token !== undefined && token !== state.audioSessionToken) return;
    audio.src = streamUrl;
    try { audio.load(); } catch (_) {}
    syncMiniPlayerVisibility();
    audio.play().catch((err) => {
      if (token === state.audioSessionToken) {
        console.warn("Aura DSP audio.play() rejected:", err);
      }
    });
  }
}

async function playTrackFromPlaylist(masterIdx, autoPlay = true) {
  if (masterIdx < 0 || masterIdx >= state.playerTracks.length) return;
  const myToken = ++state.audioSessionToken;
  state.exploreQueueActive = false;
  state.explorePlayingTrackKey = "";
  state.activePlayerIndex = masterIdx;
  state.previewingStudioMedia = false;
  $("btnDlFxLivePreview").classList.remove("playing");
  $("dlPreviewBtnText").textContent = "Preview cu Efecte";

  const tr = state.playerTracks[masterIdx];
  state.currentPlayingFilePath = tr.path;
  renderPlayerPlaylist();

  if (!autoPlay) {
    const cov = resolveCoverSrc(tr.cover_url);
    $("mpNowTitle").textContent = tr.title;
    $("mpNowArtist").textContent = tr.artist || "Fișier Local";
    $("mpBigCover").src = cov;
    $("mpVinylImg").src = cov;
    renderPlayerLyrics(tr.lyrics_synced, tr.lyrics_plain);
    return;
  }

  await playInDockedAndMainPlayer({
    token: myToken,
    streamUrl: resolveMediaStreamSrc(tr.path),
    filePath: tr.path,
    title: tr.title,
    artist: tr.artist || tr.album || "Aura Player",
    cover: tr.cover_url,
    lyricsSynced: tr.lyrics_synced,
    lyricsPlain: tr.lyrics_plain,
    isVideo: tr.is_video,
    formatBadge: `${tr.format} • ${tr.file_size_mb} MB`,
  });
}

async function playLocalMedia(item) {
  await loadPlayerLibrary(false);
  const idx = state.playerTracks.findIndex((t) => t.path.toLowerCase() === (item.file_path || "").toLowerCase());
  if (idx >= 0) {
    switchView("player");
    playTrackFromPlaylist(idx, true);
    return;
  }
  const myToken = ++state.audioSessionToken;
  const isVid = /\.(mp4|mkv|webm|mov|avi)$/i.test(item.file_path || "");
  switchView("player");
  await playInDockedAndMainPlayer({
    token: myToken,
    streamUrl: resolveMediaStreamSrc(item.file_path),
    filePath: item.file_path,
    title: item.title,
    artist: item.artist,
    cover: item.thumbnail,
    isVideo: isVid,
    formatBadge: item.format || "LOCAL",
  });
}

function playNextOrPrev(dir = 1) {
  if (state.exploreQueueActive && state.explorePlaybackQueue.length > 0) {
    let nextExp = state.explorePlaybackIndex + dir;
    if (nextExp >= state.explorePlaybackQueue.length) nextExp = 0;
    if (nextExp < 0) nextExp = state.explorePlaybackQueue.length - 1;
    playExploreTrackAtIndex(nextExp);
    return;
  }
  if (!state.playerTracks.length) return;
  let nextIdx = state.activePlayerIndex;
  if (state.playerShuffle && state.playerTracks.length > 1) {
    do {
      nextIdx = Math.floor(Math.random() * state.playerTracks.length);
    } while (nextIdx === state.activePlayerIndex);
  } else {
    nextIdx = state.activePlayerIndex + dir;
    if (nextIdx >= state.playerTracks.length) {
      if (state.playerRepeat === "off" && dir > 0) return;
      nextIdx = 0;
    }
    if (nextIdx < 0) nextIdx = state.playerTracks.length - 1;
  }
  playTrackFromPlaylist(nextIdx, true);
}

function setMpTab(tab) {
  state.playerActiveTab = tab;
  $("mpPaneVisual").hidden = tab !== "visual";
  $("mpPaneLyrics").hidden = tab !== "lyrics";
  $("mpPaneFx").hidden = tab !== "fx";
  $("mpTabVisual").classList.toggle("active", tab === "visual");
  $("mpTabLyrics").classList.toggle("active", tab === "lyrics");
  $("mpTabFx").classList.toggle("active", tab === "fx");
  if (tab === "lyrics" && window.AuraAchievements) {
    window.AuraAchievements.track("karaoke_open");
  }
}

function syncMpFxControlsUI() {
  const f = state.playerFx;
  $("mpFxSpeed").value = f.speed;
  $("mpFxSpeedVal").textContent = `${f.speed.toFixed(2)}x`;
  $("mpFxReverb").value = f.reverb;
  $("mpFxReverbVal").textContent = `${Math.round(f.reverb)}%`;
  $("mpFxPitchOn").checked = Boolean(f.pitch_enabled);
  $("mpFxPitch").disabled = !f.pitch_enabled;
  $("mpFxPitch").value = f.pitch_semitones;
  $("mpFxPitchVal").textContent = f.pitch_enabled ? `${f.pitch_semitones > 0 ? "+" : ""}${f.pitch_semitones}st` : "OFF";
  $("mpFxBass").value = f.bass_boost;
  $("mpFxBassVal").textContent = `+${Math.round(f.bass_boost)}%`;
  $("mpFx8d").value = f.pan_8d;
  $("mpFx8dVal").textContent = `${Math.round(f.pan_8d)}%`;
  $("mpFxMuffled").value = f.muffled;
  $("mpFxMuffledVal").textContent = `${Math.round(f.muffled)}%`;
  $("mpFxVinyl").value = f.vinyl_crackle;
  $("mpFxVinylVal").textContent = `${Math.round(f.vinyl_crackle)}%`;
  $("mpFxVol").value = f.volume;
  $("mpFxVolVal").textContent = `${Math.round(f.volume)}%`;

  Array.from($("mpFxPresetsRow").querySelectorAll(".fx-preset-chip")).forEach((b) => {
    b.classList.toggle("active", b.dataset.mppreset === f.preset);
  });
  document.querySelectorAll("#audioPopPresets .ap-eq-btn").forEach((b) => {
    b.classList.toggle("active", !state.playerFxBypass && b.dataset.apfx === f.preset);
  });

  const activeFx = isFxNonTrivial(f) && !state.playerFxBypass;
  $("btnPlayerBypassFx").textContent = state.playerFxBypass ? "DSP: Oprit (Original)" : `DSP: ${describeFxShort(f)}`;
  $("btnPlayerBypassFx").classList.toggle("active-fx", activeFx);
  $("btnDockFxQuick").textContent = activeFx ? `FX • ${describeFxShort(f)}` : "FX";
  $("btnDockFxQuick").classList.toggle("active", activeFx);

  if (playerDsp) playerDsp.applyFx(state.playerFx, state.playerFxBypass);
}

/* ==================== STUDIO EFECTE (#viewFx) ==================== */
function getActiveFxTrack() {
  if (state.activeFxIndex < 0 || state.activeFxIndex >= state.fxTracks.length) return null;
  return state.fxTracks[state.activeFxIndex];
}

function syncVerticalEqFadersUI(bands) {
  for (let i = 0; i < 5; i++) {
    const val = Math.max(-12, Math.min(12, Number((bands && bands[i]) || 0)));
    const pct = ((val + 12) / 24) * 100; // 0..100 from bottom
    const fill = $(`eqFill${i}`);
    const thumb = $(`eqThumb${i}`);
    const lbl = $(`eqVal${i}`);
    if (lbl) lbl.textContent = `${val > 0 ? "+" : ""}${val}dB`;
    if (thumb) thumb.style.bottom = `${pct}%`;
    if (fill) {
      if (val >= 0) {
        fill.style.bottom = "50%";
        fill.style.height = `${pct - 50}%`;
      } else {
        fill.style.bottom = `${pct}%`;
        fill.style.height = `${50 - pct}%`;
      }
    }
  }
}

function syncFxSlidersFromTrack() {
  const tr = getActiveFxTrack();
  const fx = tr ? tr.fx : cloneFx(FX_PRESETS.none);

  $("fxTrackNameInput").value = tr ? tr.custom_name : "Nicio melodie selectată";
  $("fxRangeSpeed").value = fx.speed;
  $("fxValSpeed").textContent = `${fx.speed.toFixed(2)}x`;
  $("fxRangeReverb").value = fx.reverb;
  $("fxValReverb").textContent = `${Math.round(fx.reverb)}%`;

  $("fxChkPitch").checked = Boolean(fx.pitch_enabled);
  $("fxRangePitch").disabled = !fx.pitch_enabled;
  $("fxRangePitch").value = fx.pitch_semitones;
  $("fxValPitch").textContent = fx.pitch_enabled ? `${fx.pitch_semitones > 0 ? "+" : ""}${fx.pitch_semitones} st` : "OFF";

  $("fxRangeBass").value = fx.bass_boost;
  $("fxValBass").textContent = `+${Math.round(fx.bass_boost)}%`;
  $("fxRange8d").value = fx.pan_8d || 0;
  $("fxVal8d").textContent = `${Math.round(fx.pan_8d || 0)}%`;
  $("fxRangeMuffled").value = fx.muffled || 0;
  $("fxValMuffled").textContent = `${Math.round(fx.muffled || 0)}%`;
  $("fxRangeVinyl").value = fx.vinyl_crackle || 0;
  $("fxValVinyl").textContent = `${Math.round(fx.vinyl_crackle || 0)}%`;
  $("fxRangeVolume").value = fx.volume ?? 100;
  $("fxValVolume").textContent = `${Math.round(fx.volume ?? 100)}%`;
  $("fxChkLoudnorm").checked = Boolean(fx.loudnorm);

  const bands = fx.eq_bands || [0, 0, 0, 0, 0];
  Array.from(document.querySelectorAll(".eq-slider")).forEach((sl) => {
    const i = Number(sl.dataset.eqidx);
    const val = Number(bands[i] || 0);
    sl.value = val;
  });
  syncVerticalEqFadersUI(bands);

  Array.from($("fxStudioPresets").querySelectorAll(".fx-p-btn")).forEach((b) => {
    b.classList.toggle("active", b.dataset.fxpreset === fx.preset && fx.preset !== "none");
  });

  $("btnFxBypassToggle").textContent = state.fxBypass ? "A/B: Original" : "DSP: Activ";
  $("btnFxBypassToggle").classList.toggle("active-fx", !state.fxBypass);

  if (fxStudioDsp) fxStudioDsp.applyFx(fx, state.fxBypass);

  const fxAudio = $("fxAudioElement");
  if (tr) {
    const baseDur = tr.duration || fxAudio.duration || 0;
    const sp = state.fxBypass ? 1.0 : fx.speed || 1.0;
    $("fxTotalTime").textContent = formatDuration(baseDur / sp);
    $("fxCurTime").textContent = formatDuration((fxAudio.currentTime || 0) / sp);
  }
  drawFxWaveform();
}

function renderFxFilesList() {
  const wrap = $("fxFilesList");
  const empty = $("fxEmptyState");
  Array.from(wrap.querySelectorAll(".fx-file-item")).forEach((n) => n.remove());

  if (!state.fxTracks.length) {
    empty.hidden = false;
    return;
  }
  empty.hidden = true;

  state.fxTracks.forEach((tr, idx) => {
    const el = document.createElement("div");
    el.className = `fx-file-item ${idx === state.activeFxIndex ? "active" : ""}`;
    el.innerHTML = `
      <div style="min-width:0">
        <div class="fx-fi-name"></div>
        <div class="fx-fi-sub"></div>
      </div>
      <button type="button" class="icon-btn fx-rm-btn" title="Elimină">${SVG_CLOSE}</button>
    `;
    el.querySelector(".fx-fi-name").textContent = tr.custom_name || tr.file_name;
    el.querySelector(".fx-fi-sub").textContent = `${describeFxShort(tr.fx)} • ${tr.fx.speed.toFixed(2)}x`;
    el.onclick = (e) => {
      if (e.target.closest(".fx-rm-btn")) return;
      selectFxTrack(idx, false);
    };
    el.querySelector(".fx-rm-btn").onclick = () => {
      state.fxTracks.splice(idx, 1);
      if (state.activeFxIndex >= state.fxTracks.length) state.activeFxIndex = state.fxTracks.length - 1;
      if (state.activeFxIndex >= 0) selectFxTrack(state.activeFxIndex, false);
      else {
        $("fxAudioElement").pause();
        $("fxAudioElement").src = "";
        syncFxSlidersFromTrack();
      }
      renderFxFilesList();
    };
    wrap.appendChild(el);
  });
}

function selectFxTrack(idx, autoPlay = false) {
  if (idx < 0 || idx >= state.fxTracks.length) return;
  ++state.audioSessionToken;
  stopAllAudioExcept("fxStudio");

  state.activeFxIndex = idx;
  const tr = state.fxTracks[idx];
  const audio = $("fxAudioElement");
  const wantSrc = resolveMediaStreamSrc(tr.path);
  if (audio.src !== wantSrc && !audio.src.endsWith(encodeURIComponent(tr.path))) {
    audio.src = wantSrc;
  }
  renderFxFilesList();
  syncFxSlidersFromTrack();
  if (autoPlay) {
    ensureFxStudioDsp().then(() => {
      stopAllAudioExcept("fxStudio");
      audio.play().catch(() => {});
    });
  }
}

function drawFxWaveform() {
  const canvas = $("fxWaveformCanvas");
  if (!canvas) return;
  const rect = canvas.getBoundingClientRect();
  if (rect.width > 20) {
    canvas.width = Math.round(rect.width * window.devicePixelRatio);
    canvas.height = Math.round(rect.height * window.devicePixelRatio);
  }
  const ctx = canvas.getContext("2d");
  const w = canvas.width, h = canvas.height;
  ctx.clearRect(0, 0, w, h);

  const tr = getActiveFxTrack();
  const peaks = tr && tr.peaks && tr.peaks.length
    ? tr.peaks
    : Array.from({ length: 160 }, (_, i) => 0.12 + Math.abs(Math.sin(i * 0.12)) * 0.42);
  const audio = $("fxAudioElement");
  const prog = tr && audio.duration ? Math.min(1, Math.max(0, audio.currentTime / audio.duration)) : 0;

  const n = peaks.length;
  const gap = Math.max(2, Math.round(w * 0.0022));
  const barW = Math.max(2, (w - gap * (n - 1)) / n);
  for (let i = 0; i < n; i++) {
    const bh = Math.max(4, peaks[i] * (h * 0.86));
    const x = i * (barW + gap);
    ctx.fillStyle = i / n <= prog ? "#818cf8" : "rgba(255, 255, 255, 0.16)";
    ctx.beginPath();
    ctx.roundRect(x, (h - bh) / 2, barW, bh, 2);
    ctx.fill();
  }
}

async function sendFileToFxStudio(filePath) {
  try {
    const res = await fetch(`/api/fx/inspect?path=${encodeURIComponent(filePath)}`);
    const data = await res.json();
    if (!res.ok) throw new Error(data.detail || "Fișier indisponibil");

    const existingIdx = state.fxTracks.findIndex((x) => x.path === data.path);
    if (existingIdx >= 0) {
      switchView("fx");
      selectFxTrack(existingIdx, true);
      return;
    }

    state.fxTracks.push({
      ...data,
      custom_name: `${data.title} (Slowed + Reverb).mp3`,
      fx: cloneFx(FX_PRESETS.slowed_reverb),
    });
    switchView("fx");
    selectFxTrack(state.fxTracks.length - 1, true);
  } catch (err) {
    showToast(err.message);
  }
}

async function pickLocalFilesForFx() {
  try {
    const res = await fetch("/api/fx/pick-files", { method: "POST" });
    const data = await res.json();
    if (data.tracks && data.tracks.length) {
      for (const t of data.tracks) {
        if (!state.fxTracks.some((x) => x.path === t.path)) {
          state.fxTracks.push({
            ...t,
            custom_name: `${t.title} (Slowed + Reverb).mp3`,
            fx: cloneFx(FX_PRESETS.slowed_reverb),
          });
        }
      }
      if (state.activeFxIndex < 0) selectFxTrack(0, false);
      renderFxFilesList();
      syncFxSlidersFromTrack();
    }
  } catch (_) {}
}

async function loadCustomFxPresets() {
  try {
    const res = await fetch("/api/fx/presets");
    const d = await res.json();
    state.customPresets = d.presets || [];
    renderCustomFxPresetsRow();
  } catch (_) {}
}

function renderCustomFxPresetsRow() {
  const row = $("fxCustomPresetsRow");
  row.innerHTML = "";
  if (!state.customPresets.length) { row.hidden = true; return; }
  row.hidden = false;
  for (const p of state.customPresets) {
    const pill = document.createElement("button");
    pill.type = "button";
    pill.className = "user-preset-pill";
    pill.innerHTML = `<span>${p.name}</span><span class="del-p" title="Șterge">✕</span>`;
    pill.onclick = async (e) => {
      if (e.target.classList.contains("del-p")) {
        e.stopPropagation();
        const r = await fetch(`/api/fx/presets/${p.id}`, { method: "DELETE" });
        const d = await r.json();
        state.customPresets = d.presets || [];
        renderCustomFxPresetsRow();
        return;
      }
      const tr = getActiveFxTrack();
      if (tr) {
        tr.fx = cloneFx({ ...p.fx, preset: p.id });
        const cleanTitle = tr.title || tr.file_name.replace(/\.[^.]+$/, "");
        tr.custom_name = `${cleanTitle} (${p.name}).mp3`;
        renderFxFilesList();
        syncFxSlidersFromTrack();
      }
    };
    row.appendChild(pill);
  }
}

async function exportFxTracks(tracksToExport) {
  if (!tracksToExport.length) { showToast("Adaugă mai întâi o melodie în Studio Efecte."); return; }
  const [format, quality] = $("fxExportFormatSelect").value.split(":");
  const addToLib = $("fxChkAddToLib").checked;
  const btn = $("btnFxSaveCurrent");
  burst(btn);
  btn.disabled = true;
  const origTxt = btn.innerHTML;
  btn.innerHTML = `<span>Se procesează...</span>`;

  try {
    const items = tracksToExport.map((t) => ({
      path: t.path, custom_name: t.custom_name, format, quality, fx: t.fx, add_to_library: addToLib,
    }));
    const res = await fetch("/api/fx/export", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ items }),
    });
    const d = await res.json();
    if (!res.ok) throw new Error(d.detail || "Eroare la export.");

    loadHistory();
    loadPlayerLibrary(false);
    if (d.exported && d.exported.length) {
      burst($("btnFxSaveCurrent"), 28);
      showToast(`Salvat: ${d.exported[0].file_name}`);
      revealPath(d.exported[0].file_path);
    }
  } catch (err) {
    showToast(err.message);
  } finally {
    btn.disabled = false;
    btn.innerHTML = origTxt;
  }
}

/* ==================== AI STEM SPLITTER (#viewStems) ==================== */
function sendPathToStemSplitter(filePath, title = "") {
  state.stemSourcePath = filePath;
  state.stemSourceTitle = title || filePath.split(/[/\\]/).pop();
  $("stemsSelectedTitle").textContent = state.stemSourceTitle;
  $("stemsSelectedPath").textContent = filePath;
  switchView("stems");
}

function syncStemVolumes() {
  const anySolo = state.stemAudios.some((s) => s.solo);
  for (const s of state.stemAudios) {
    const audible = anySolo ? s.solo : !s.muted;
    s.audioEl.volume = audible ? Math.min(1, s.volume / 100) : 0;
  }
}

function handleStemWsUpdate(job) {
  if (!job) return;
  if (job.device) $("stemsDeviceEyebrow").textContent = `UVR MDX-NET • ${job.device.toUpperCase()}`;
  const box = $("stemProgressBox");
  if (job.status === "running") {
    state.activeStemJobId = job.id;
    box.hidden = false;
    $("stemStageText").textContent = job.stage;
    $("stemPctText").textContent = `${Math.round(job.progress || 0)}%`;
    $("stemBarFill").style.width = `${job.progress || 0}%`;
    $("btnCancelStemJob").hidden = false;
  } else if (job.status === "completed") {
    box.hidden = false;
    $("stemStageText").textContent = job.stage;
    $("stemPctText").textContent = "100%";
    $("stemBarFill").style.width = "100%";
    $("btnCancelStemJob").hidden = true;
    if (!state.stemMixerJob || state.stemMixerJob.id !== job.id) {
      mountStemMixer(job);
      burst($("btnStartStemSeparation"), 32);
      showToast(`Separare AI finalizată: ${job.title}`);
    }
  } else if (job.status === "error" || job.status === "cancelled") {
    box.hidden = false;
    $("stemStageText").textContent = job.error || job.stage;
    $("btnCancelStemJob").hidden = true;
  }
}

function mountStemMixer(job) {
  stopAllAudioExcept("none");
  state.stemMixerJob = job;
  state.stemAudios = [];

  $("stemMixerSongTitle").textContent = `${job.title} — Canale Separate`;
  $("stemsExportBar").hidden = false;
  $("stemMixCustomTitle").value = `${job.title} (Custom Mix)`;
  $("stemsDurTime").textContent = formatDuration(job.duration || 0);

  const list = $("stemsChannelsList");
  list.innerHTML = "";

  for (const st of job.stems || []) {
    const cleanLabel = st.label.replace(/^[^\wA-Za-zĂÂÎȘȚăâîșț]+\s*/, "");
    const audioEl = new Audio(resolveMediaStreamSrc(st.file_path));
    audioEl.preload = "auto";
    const stemState = {
      id: st.id,
      label: cleanLabel,
      file_path: st.file_path,
      audioEl,
      volume: st.default_active === false ? 0 : 100,
      muted: st.default_active === false,
      solo: false,
    };
    state.stemAudios.push(stemState);

    const stemColors = {
      vocals: "#a855f7",
      drums: "#f59e0b",
      bass: "#06b6d4",
      other: "#10b981",
      instrumental: "#10b981",
    };
    const dotCol = stemColors[String(st.id || "").toLowerCase()] || "#818cf8";

    const row = document.createElement("div");
    row.className = "stem-track-card";
    row.innerHTML = `
      <div>
        <div class="stem-name"><span class="stem-color-dot" style="background:${dotCol}; color:${dotCol}"></span><span>${cleanLabel}</span></div>
        <div class="stem-size">${st.file_size_mb} MB</div>
      </div>
      <div class="stem-vol-wrap">
        <input type="range" class="pro-range" min="0" max="100" value="${stemState.volume}" />
        <span class="stem-vol-val">${stemState.volume}%</span>
      </div>
      <div class="stem-btns">
        <button type="button" class="ms-btn ${stemState.muted ? "muted" : ""}" data-act="mute" title="Mute">M</button>
        <button type="button" class="ms-btn" data-act="solo" title="Solo">S</button>
        <button type="button" class="chip-btn primary-soft" data-act="save" title="Salvează acest canal în Downloads">Salvează</button>
        <button type="button" class="chip-btn" data-act="fx" title="Deschide în Studio Efecte">Efecte</button>
      </div>
    `;
    const rng = row.querySelector("input[type='range']");
    if (window.syncRangeFill) window.syncRangeFill(rng);
    const vLbl = row.querySelector(".stem-vol-val");
    const mBtn = row.querySelector("[data-act='mute']");
    const sBtn = row.querySelector("[data-act='solo']");

    rng.oninput = () => {
      stemState.volume = Number(rng.value);
      if (stemState.volume > 0 && stemState.muted) { stemState.muted = false; mBtn.classList.remove("muted"); }
      vLbl.textContent = `${stemState.volume}%`;
      syncStemVolumes();
    };
    mBtn.onclick = () => {
      stemState.muted = !stemState.muted;
      mBtn.classList.toggle("muted", stemState.muted);
      syncStemVolumes();
      if (window.AuraAchievements) window.AuraAchievements.track("stem_console", { action: "mute" });
    };
    sBtn.onclick = () => {
      stemState.solo = !stemState.solo;
      sBtn.classList.toggle("solo", stemState.solo);
      syncStemVolumes();
      if (window.AuraAchievements) window.AuraAchievements.track("stem_console", { action: "solo" });
    };
    row.querySelector("[data-act='fx']").onclick = () => {
      if (window.AuraAchievements) window.AuraAchievements.track("stem_to_fx");
      sendFileToFxStudio(st.file_path);
    };
    row.querySelector("[data-act='save']").onclick = async () => {
      const r = await fetch("/api/stems/save-single", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ stem_path: st.file_path, add_to_library: true }),
      });
      const d = await r.json();
      if (r.ok && d.file_path) {
        loadHistory();
        loadPlayerLibrary(false);
        showToast(`Salvat în Downloads: ${d.file_name}`);
        revealPath(d.file_path);
      }
    };

    list.appendChild(row);
  }

  syncStemVolumes();
  if (state.stemAudios[0]) {
    state.stemAudios[0].audioEl.ontimeupdate = () => {
      $("stemsCurTime").textContent = formatDuration(state.stemAudios[0].audioEl.currentTime);
      drawStemsWaveform();
    };
    state.stemAudios[0].audioEl.onended = () => stopAllAudioExcept("none");
  }
  drawStemsWaveform();
}

function drawStemsWaveform() {
  const canvas = $("stemsWaveformCanvas");
  if (!canvas) return;
  const rect = canvas.getBoundingClientRect();
  if (rect.width > 20) {
    canvas.width = Math.round(rect.width * window.devicePixelRatio);
    canvas.height = Math.round(rect.height * window.devicePixelRatio);
  }
  const ctx = canvas.getContext("2d");
  const w = canvas.width, h = canvas.height;
  ctx.clearRect(0, 0, w, h);

  const peaks = state.stemMixerJob && state.stemMixerJob.peaks && state.stemMixerJob.peaks.length
    ? state.stemMixerJob.peaks
    : Array.from({ length: 140 }, (_, i) => 0.14 + Math.abs(Math.cos(i * 0.14)) * 0.4);
  const lead = state.stemAudios[0] ? state.stemAudios[0].audioEl : null;
  const prog = lead && lead.duration ? lead.currentTime / lead.duration : 0;

  const n = peaks.length;
  const gap = Math.max(2, Math.round(w * 0.0022));
  const barW = Math.max(2, (w - gap * (n - 1)) / n);
  for (let i = 0; i < n; i++) {
    const bh = Math.max(4, peaks[i] * (h * 0.86));
    ctx.fillStyle = i / n <= prog ? "#818cf8" : "rgba(255, 255, 255, 0.16)";
    ctx.beginPath();
    ctx.roundRect(i * (barW + gap), (h - bh) / 2, barW, bh, 2);
    ctx.fill();
  }
}

/* ==================== GLOBAL DRAG & DROP ==================== */
function initGlobalDragAndDrop() {
  const overlay = $("globalDropOverlay");
  let dragDepth = 0;

  window.addEventListener("dragenter", (e) => {
    if (e.dataTransfer && Array.from(e.dataTransfer.types || []).includes("Files")) {
      e.preventDefault();
      dragDepth++;
      overlay.hidden = false;
    }
  });
  window.addEventListener("dragover", (e) => {
    if (e.dataTransfer && Array.from(e.dataTransfer.types || []).includes("Files")) e.preventDefault();
  });
  window.addEventListener("dragleave", () => {
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0) overlay.hidden = true;
  });
  window.addEventListener("drop", async (e) => {
    dragDepth = 0;
    overlay.hidden = true;
    if (!e.dataTransfer || !e.dataTransfer.files || !e.dataTransfer.files.length) return;
    e.preventDefault();

    const files = Array.from(e.dataTransfer.files);
    const fd = new FormData();
    files.forEach((f) => fd.append("files", f));

    try {
      const res = await fetch("/api/local/stage-upload", { method: "POST", body: fd });
      const data = await res.json();
      const items = data.items || [];
      if (!items.length) return;
      if (window.AuraAchievements) window.AuraAchievements.track("drag_drop", { count: items.length });

      if (state.activeView === "fx") {
        for (const it of items) {
          state.fxTracks.push({
            path: it.local_path, file_name: it.id, title: it.title, artist: it.artist,
            duration: it.duration, peaks: it.peaks,
            custom_name: `${it.title} (Slowed + Reverb).mp3`, fx: cloneFx(FX_PRESETS.slowed_reverb),
          });
        }
        selectFxTrack(state.fxTracks.length - 1, true);
      } else if (state.activeView === "stems") {
        sendPathToStemSplitter(items[0].local_path, items[0].title);
      } else if (state.activeView === "player") {
        const myToken = ++state.audioSessionToken;
        playInDockedAndMainPlayer({
          token: myToken,
          streamUrl: resolveMediaStreamSrc(items[0].local_path),
          filePath: items[0].local_path,
          title: items[0].title,
          artist: items[0].artist,
          cover: items[0].thumbnail,
          isVideo: !items[0].audio_only,
          formatBadge: "FIȘIER LOCAL",
        });
      } else {
        switchView("studio");
        renderSingleMediaLeft(items[0]);
      }
    } catch (_) {
      showToast("Fișierul nu a putut fi încărcat.");
    }
  });
}

/* ==================== UI CONTROLS & BOOTSTRAP ==================== */
function updateDlFxControlsUI() {
  const f = state.dlFx;
  $("dlFxSpeed").value = f.speed;
  $("dlFxSpeedVal").textContent = `${f.speed.toFixed(2)}x`;
  $("dlFxReverb").value = f.reverb;
  $("dlFxReverbVal").textContent = `${Math.round(f.reverb)}%`;
  $("dlFxPitchOn").checked = Boolean(f.pitch_enabled);
  $("dlFxPitch").disabled = !f.pitch_enabled;
  $("dlFxPitch").value = f.pitch_semitones;
  $("dlFxPitchVal").textContent = f.pitch_enabled ? `${f.pitch_semitones > 0 ? "+" : ""}${f.pitch_semitones}st` : "OFF";
  $("dlFxBass").value = f.bass_boost;
  $("dlFxBassVal").textContent = `+${Math.round(f.bass_boost)}%`;
  $("dlFx8d").value = f.pan_8d || 0;
  $("dlFx8dVal").textContent = `${Math.round(f.pan_8d || 0)}%`;
  $("dlFxMuffled").value = f.muffled || 0;
  $("dlFxMuffledVal").textContent = `${Math.round(f.muffled || 0)}%`;
  $("dlFxVinyl").value = f.vinyl_crackle || 0;
  $("dlFxVinylVal").textContent = `${Math.round(f.vinyl_crackle || 0)}%`;
  $("dlFxVol").value = f.volume ?? 100;
  $("dlFxVolVal").textContent = `${Math.round(f.volume ?? 100)}%`;

  Array.from($("dlFxPresetsRow").querySelectorAll(".fx-preset-chip")).forEach((b) => {
    b.classList.toggle("active", b.dataset.dlpreset === f.preset);
  });

  if (state.previewingStudioMedia && state.previewingDlFxOnly) {
    state.playerFx = cloneFx(state.dlFx);
    syncMpFxControlsUI();
    $("dlPreviewBtnText").textContent = `Live: ${describeFxShort(state.dlFx)}`;
  }
  renderQualityController();
}

function updatePlatformBadge(val) {
  const p = detectPlatform(val);
  $("platformBadge").dataset.platform = p;
  $("analyzeForm").dataset.detected = p;
  $("btnClearInput").hidden = !val;
  $("platformBadge").innerHTML = ICONS[p] || ICONS.idle;
  applyReactiveTheme(state.activeView, PLATFORM_THEMES[p] ? p : null);
}

async function pasteAndAnalyze() {
  try {
    const txt = await navigator.clipboard.readText();
    if (txt) {
      $("urlInput").value = txt.trim();
      updatePlatformBadge(txt.trim());
      handleAnalyze(txt.trim());
      return;
    }
  } catch (_) {}
  $("urlInput").focus();
}

async function pickLocalFileForStudio() {
  const res = await fetch("/api/local/pick-for-studio", { method: "POST" });
  const d = await res.json();
  if (d.item) {
    switchView("studio");
    renderSingleMediaLeft(d.item);
  }
}

function syncFolderDisplays(dirPath) {
  const full = dirPath || state.outputDir || "";
  const parts = full.split(/[/\\]/).filter(Boolean);
  const shortText = parts.slice(-2).join("\\") || full || "downloads";
  if ($("folderPathText")) {
    $("folderPathText").textContent = shortText;
    $("folderPathText").title = full;
  }
  if ($("popFolderPath")) {
    $("popFolderPath").textContent = full || shortText;
    $("popFolderPath").title = full;
  }
  if ($("libFolderPill")) {
    $("libFolderPill").textContent = shortText;
    if ($("btnLibOpenFolder")) $("btnLibOpenFolder").title = full;
  }
}

function syncPlaybackProfileUI() {
  const prof = PLAYBACK_PROFILES[state.playbackProfile] || PLAYBACK_PROFILES.hires_24;
  if ($("sidebarQualityReadout")) $("sidebarQualityReadout").textContent = prof.title;
  if ($("popProfileTitle")) $("popProfileTitle").textContent = prof.title;
  if ($("sidebarSubReadout")) $("sidebarSubReadout").textContent = prof.sub;
  if ($("gpQualityPill")) $("gpQualityPill").textContent = prof.pill;
  if ($("spAudioProfilePill")) $("spAudioProfilePill").textContent = prof.pill;

  const meta = state.livePlayingMeta || {};
  const trackSummary = meta.active && meta.title
    ? `${meta.source ? meta.source + " • " : ""}${meta.artist ? meta.artist + " — " : ""}${meta.title}`
    : "";
  if ($("sidebarLiveTrackText")) {
    $("sidebarLiveTrackText").textContent = trackSummary || "Redare Live • Pregătit";
    $("sidebarLiveTrackText").title = trackSummary || prof.sub;
  }
  if ($("popLiveTrackText")) {
    $("popLiveTrackText").textContent = trackSummary
      ? `Acum redă: ${trackSummary}`
      : "Nicio melodie în redare — profil pregătit";
  }
  if ($("apLiveTitle")) {
    $("apLiveTitle").textContent = trackSummary || "Sunet Live pentru Melodia Activă";
  }

  document.querySelectorAll("[data-playprof]").forEach((btn) => {
    const isAct = btn.dataset.playprof === prof.id;
    btn.classList.toggle("active", isAct);
    const chk = btn.querySelector(".ap-prof-check");
    if (chk) chk.textContent = isAct ? "✓" : "";
  });
}

window.notifyLiveTrackInfo = function notifyLiveTrackInfo(info) {
  if (!info || !info.title) {
    state.livePlayingMeta = { active: false, source: "", title: "", artist: "" };
  } else {
    state.livePlayingMeta = {
      active: Boolean(info.active !== false),
      source: info.source || "Spotify",
      title: info.title || "",
      artist: info.artist || "",
    };
  }
  syncPlaybackProfileUI();
};

async function applyPlaybackProfile(profKey, showFeedback = true) {
  const prof = PLAYBACK_PROFILES[profKey] || PLAYBACK_PROFILES.hires_24;
  state.playbackProfile = prof.id;
  state.previewingDlFxOnly = false;
  try { localStorage.setItem("aura_playback_profile", prof.id); } catch (_) {}

  state.playerFx = cloneFx(prof.fx);
  state.playerFxBypass = false;

  const audioEl = $("audioElement");
  if (audioEl && audioEl.src) {
    await ensurePlayerDsp();
  }
  syncMpFxControlsUI();
  syncPlaybackProfileUI();
  if (showFeedback && window.AuraAchievements) {
    window.AuraAchievements.track("live_profile", { profile: prof.id });
  }

  // If a song is currently playing in Spotify Web Playback SDK, bridge it into Aura DSP so the profile shapes its live sound!
  const spActive = typeof window.getActiveSpotifyLiveTrack === "function" ? window.getActiveSpotifyLiveTrack() : null;
  if (spActive && spActive.isPlaying && prof.id !== "flat_1_1" && typeof window.routeCurrentSpotifyTrackToAuraDsp === "function") {
    window.routeCurrentSpotifyTrackToAuraDsp();
    if (showFeedback) {
      showToast(`Profil Live „${prof.title}” activat pe piesa Spotify!`);
    }
    return;
  }

  if (showFeedback) {
    showToast(`Profil redare live: ${prof.title}`);
  }
}

async function loadInitialSettings() {
  try {
    const res = await fetch("/api/health");
    const h = await res.json();
    const s = h.settings || {};
    if (h.ai_device) {
      $("stemsDeviceEyebrow").textContent = `UVR MDX-NET • ${h.ai_device.toUpperCase()}`;
    }
    if (h.ram_mb && $("ecoRamVal")) {
      $("ecoRamVal").textContent = `${h.ram_mb} MB`;
    }

    state.outputDir = s.output_dir || "";
    state.mode = s.default_mode || "audio";
    state.audioFormat = s.default_audio_format || "mp3";
    state.audioQuality = s.default_audio_quality || "192";
    state.videoFormat = s.default_video_format || "mp4";
    state.videoQuality = s.default_video_quality || "1080";
    state.sampleRate = s.sample_rate || "auto";
    state.channels = s.channels || "2";
    state.fpsLimit = s.fps_limit || "60";
    state.videoAudioBitrate = s.video_audio_bitrate || "256";
    state.loudnorm = Boolean(s.loudnorm);
    state.subtitlesMode = s.subtitles_mode || "none";
    state.subfolderMode = s.subfolder_mode || "collection";
    state.filenameTemplate = s.filename_template || "artist_title";
    state.cookiesBrowser = s.cookies_browser || "none";
    state.generateM3u = s.generate_m3u !== false;
    state.saveLrcFile = Boolean(s.save_lrc_file);
    state.skipExisting = s.skip_existing !== false;
    state.maxConcurrent = Number(s.max_concurrent || 2);

    $("selSampleRate").value = state.sampleRate;
    $("selChannels").value = state.channels;
    $("selFpsLimit").value = state.fpsLimit;
    $("selVideoAudioBr").value = state.videoAudioBitrate;
    $("selSubtitlesMode").value = state.subtitlesMode;
    $("chkLoudnorm").checked = state.loudnorm;
    $("chkSaveArtworkFile").checked = Boolean(s.save_artwork_file);
    $("chkEmbedLyrics").checked = s.embed_lyrics !== false;

    $("setSubfolderMode").value = state.subfolderMode;
    $("setFilenameTemplate").value = state.filenameTemplate;
    $("setCookiesBrowser").value = state.cookiesBrowser;
    $("setGenerateM3u").checked = state.generateM3u;
    $("setSaveLrc").checked = state.saveLrcFile;
    if ($("setSkipExisting")) $("setSkipExisting").checked = state.skipExisting;
    if ($("chkColSkipExisting")) $("chkColSkipExisting").checked = state.skipExisting;
    if ($("setMaxConcurrent")) $("setMaxConcurrent").value = String(state.maxConcurrent);

    const resSettings = await fetch("/api/settings");
    const sFull = await resSettings.json();
    updateCookiesStatusUI(Boolean(sFull.has_cookies_file));
    if (h.version && $("settingsAppVersion")) {
      $("settingsAppVersion").textContent = `Aura Music v${h.version}`;
    }

    syncFolderDisplays(state.outputDir);
  } catch (_) {}
  renderQualityController();
  syncPlaybackProfileUI();
}

document.addEventListener("DOMContentLoaded", () => {
  try {
    const savedProf = localStorage.getItem("aura_playback_profile");
    if (savedProf && PLAYBACK_PROFILES[savedProf]) {
      state.playbackProfile = savedProf;
    }
  } catch (_) {}
  state.playerFx = cloneFx((PLAYBACK_PROFILES[state.playbackProfile] || PLAYBACK_PROFILES.hires_24).fx);
  syncPlaybackProfileUI();

  document.querySelectorAll('input[type="range"]').forEach((r) => window.syncRangeFill(r));
  ["playerCover", "mpBigCover", "mpVinylImg", "expHeroImg", "artworkImg"].forEach((id) => {
    const imgEl = $(id);
    if (imgEl && !imgEl.getAttribute("src")) imgEl.src = DEFAULT_COVER_SVG;
  });

  initFramelessWindowChrome();
  initAurora();
  initParticles();
  initTilt();
  initGlobalDragAndDrop();
  applyReactiveTheme("studio");
  updatePlatformBadge("");
  loadInitialSettings();
  loadCustomFxPresets();
  renderQueue();
  loadHistory(true);
  // Defer heavy local library scan until user visits Music Player -> keeps RAM super light for Spotify Live!
  connectWS();
  setTimeout(() => checkForAppUpdates(false), 3500);
  try {
    if (localStorage.getItem("aura_eco_ram") === "1") window.toggleEcoRamMode(true);
    if (localStorage.getItem("aura_sidebar_collapsed") === "1") {
      state.sidebarCollapsed = true;
      document.body.classList.add("sidebar-collapsed");
    }
  } catch (_) {}

  // Top Titlebar, Collapsible Sidebar, Popovers & Quick Search Palette (Ctrl+K)
  const toggleSidebarCollapse = () => {
    state.sidebarCollapsed = !state.sidebarCollapsed;
    document.body.classList.toggle("sidebar-collapsed", state.sidebarCollapsed);
    closeAllPopovers();
    try { localStorage.setItem("aura_sidebar_collapsed", state.sidebarCollapsed ? "1" : "0"); } catch (_) {}
    setTimeout(() => {
      if (state.activeView === "studio") drawConvTrimWaveform();
      if (state.activeView === "fx") drawFxWaveform();
      if (state.activeView === "stems") drawStemsWaveform();
    }, 240);
  };
  if ($("btnToggleSidebar")) $("btnToggleSidebar").onclick = toggleSidebarCollapse;
  if ($("brandHeaderBtn")) {
    $("brandHeaderBtn").onclick = () => {
      if (window.AuraAchievements) window.AuraAchievements.onBrandLogoTap();
      switchView("studio");
    };
  }
  if ($("btnEcoRamTop")) $("btnEcoRamTop").onclick = () => window.toggleEcoRamMode();
  setTimeout(() => window.refreshLiveRamReadout(), 600);
  setInterval(() => {
    if (!document.hidden) window.refreshLiveRamReadout();
  }, 4000);
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) window.refreshLiveRamReadout();
  });

  if ($("btnProfilePill")) {
    $("btnProfilePill").onclick = (e) => {
      e.stopPropagation();
      const pop = $("profilePopover");
      if (!pop) return;
      const willOpen = pop.hidden;
      closeAllPopovers();
      syncPlaybackProfileUI();
      pop.hidden = !willOpen;
    };
  }
  if ($("profilePopover")) $("profilePopover").onclick = (e) => e.stopPropagation();

  const toggleAudioPopover = (e) => {
    e.stopPropagation();
    const pop = $("audioPopover");
    if (!pop) return;
    const willOpen = pop.hidden;
    closeAllPopovers();
    syncPlaybackProfileUI();
    pop.hidden = !willOpen;
  };
  if ($("btnAudioPopover")) $("btnAudioPopover").onclick = toggleAudioPopover;
  if ($("btnSpAudioPopover")) $("btnSpAudioPopover").onclick = toggleAudioPopover;
  if ($("audioPopover")) $("audioPopover").onclick = (e) => e.stopPropagation();
  document.addEventListener("click", () => closeAllPopovers());

  document.querySelectorAll("[data-playprof]").forEach((btn) => {
    btn.onclick = () => applyPlaybackProfile(btn.dataset.playprof, true);
  });
  if ($("btnAudioPopGoFx")) {
    $("btnAudioPopGoFx").onclick = () => {
      closeAllPopovers();
      switchView("player");
      setMpTab("fx");
    };
  }

  // Global Quick Search / Command Palette (Ctrl+K)
  const renderQuickSearchResults = (rawQuery) => {
    const box = $("qsResults");
    if (!box) return;
    const q = (rawQuery || "").trim().toLowerCase();
    box.innerHTML = "";

    const navItems = [
      { view: "studio", title: "Convertor Studio", sub: "Descarcă și convertește link-uri MP3 / FLAC / 4K", badge: "Secțiune" },
      { view: "explore", title: "Explore & Top Clasamente", sub: "Top 50 Spotify & YouTube Trending Live", badge: "Secțiune" },
      { view: "player", title: "Music Player & AI DJ Mix", sub: "Redare locală cu Karaoke și Crossfade", badge: "Secțiune" },
      { view: "spotify", title: "Spotify Live SDK", sub: "Streaming direct din contul tău Spotify", badge: "Secțiune" },
      { view: "fx", title: "Studio Efecte DSP", sub: "Slowed + Reverb, 8D Spatial, Pitch & EQ 5-Band", badge: "Secțiune" },
      { view: "stems", title: "Separare Voce AI (GPU)", sub: "Extrage Voce, Instrumental, Tobe și Bass", badge: "Secțiune" },
      { view: "search", title: "Căutare Multi-Engine", sub: "Caută pe YouTube și SoundCloud fără să ieși din app", badge: "Secțiune" },
      { view: "queue", title: "Descărcări Active", sub: "Monitorizare viteză, ETA și procesare paralelă", badge: "Secțiune" },
      { view: "library", title: "Bibliotecă Salvată", sub: "Toate fișierele tale convertite pe disc", badge: "Secțiune" },
      { view: "__achievements__", title: "Realizări, XP & Recompense", sub: "Trofee, Misiuni Zilnice, Teme deblocabile & Statistici Wrapped", badge: "Ctrl+Shift+A" },
      { view: "__cloud__", title: "Cont Cloud & Bază de Date", sub: "Autentificare Firebase (Email/Google), Sync Firestore & Seif SQLite", badge: "Cloud DB" },
    ];

    if (rawQuery && rawQuery.trim().length > 1) {
      const actRow = document.createElement("div");
      actRow.className = "qs-item";
      actRow.innerHTML = `
        <div class="qs-item-meta">
          <div class="qs-item-title"></div>
          <div class="qs-item-sub">Analizează URL sau caută online pe YouTube & SoundCloud</div>
        </div>
        <span class="qs-item-badge">Enter ↵</span>
      `;
      actRow.querySelector(".qs-item-title").textContent = `Caută / Analizează „${rawQuery.trim()}”`;
      actRow.onclick = () => {
        $("quickSearchModal").hidden = true;
        $("urlInput").value = rawQuery.trim();
        updatePlatformBadge(rawQuery.trim());
        handleAnalyze(rawQuery.trim());
      };
      box.appendChild(actRow);
    }

    const libMatches = (state.history || [])
      .filter((h) => !q || `${h.title} ${h.artist} ${h.format || ""}`.toLowerCase().includes(q))
      .slice(0, q ? 6 : 3);
    for (const h of libMatches) {
      const row = document.createElement("div");
      row.className = "qs-item";
      row.innerHTML = `
        <div class="qs-item-meta">
          <div class="qs-item-title"></div>
          <div class="qs-item-sub"></div>
        </div>
        <span class="qs-item-badge">${(h.format || "PLAY").toUpperCase()}</span>
      `;
      row.querySelector(".qs-item-title").textContent = h.title || h.file_name || "Piesă salvată";
      row.querySelector(".qs-item-sub").textContent = `${h.artist || "Bibliotecă"} • Redă instant`;
      row.onclick = () => {
        $("quickSearchModal").hidden = true;
        if (h.file_path) {
          const tok = ++state.audioSessionToken;
          playInDockedAndMainPlayer({
            token: tok,
            streamUrl: resolveMediaStreamSrc(h.file_path),
            filePath: h.file_path,
            title: h.title,
            artist: h.artist,
            cover: h.thumbnail,
            isVideo: h.mode === "video",
            formatBadge: `${(h.format || "AUDIO").toUpperCase()} • ${h.quality || ""}`,
          });
        } else {
          switchView("library");
        }
      };
      box.appendChild(row);
    }

    const matchingNav = navItems.filter((n) => !q || `${n.title} ${n.sub}`.toLowerCase().includes(q));
    for (const n of matchingNav.slice(0, q ? 6 : 5)) {
      const row = document.createElement("div");
      row.className = "qs-item";
      row.innerHTML = `
        <div class="qs-item-meta">
          <div class="qs-item-title">${n.title}</div>
          <div class="qs-item-sub">${n.sub}</div>
        </div>
        <span class="qs-item-badge">${n.badge}</span>
      `;
      row.onclick = () => {
        $("quickSearchModal").hidden = true;
        if (n.view === "__achievements__") {
          if (window.AuraAchievements) window.AuraAchievements.open("trophies");
          return;
        }
        if (n.view === "__cloud__") {
          if (window.AuraCloud) window.AuraCloud.open();
          return;
        }
        switchView(n.view);
      };
      box.appendChild(row);
    }
  };

  const openQuickSearch = () => {
    const modal = $("quickSearchModal");
    if (!modal) return;
    closeAllPopovers();
    modal.hidden = false;
    if ($("qsInput")) {
      $("qsInput").value = "";
      renderQuickSearchResults("");
      setTimeout(() => $("qsInput").focus(), 20);
    }
  };
  if ($("btnQuickSearch")) $("btnQuickSearch").onclick = openQuickSearch;
  if ($("quickSearchModal")) {
    $("quickSearchModal").onclick = (e) => {
      if (e.target === $("quickSearchModal")) $("quickSearchModal").hidden = true;
    };
  }
  if ($("qsInput")) $("qsInput").oninput = (e) => renderQuickSearchResults(e.target.value);
  if ($("qsForm")) {
    $("qsForm").onsubmit = (e) => {
      e.preventDefault();
      const val = ($("qsInput") ? $("qsInput").value : "").trim();
      $("quickSearchModal").hidden = true;
      if (val) {
        $("urlInput").value = val;
        updatePlatformBadge(val);
        handleAnalyze(val);
      }
    };
  }

  window.addEventListener("keydown", (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
      e.preventDefault();
      if (window.AuraAchievements) window.AuraAchievements.track("shortcut", { key: "ctrl+k" });
      if ($("quickSearchModal") && !$("quickSearchModal").hidden) $("quickSearchModal").hidden = true;
      else openQuickSearch();
    } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "b") {
      e.preventDefault();
      if (window.AuraAchievements) window.AuraAchievements.track("shortcut", { key: "ctrl+b" });
      toggleSidebarCollapse();
    } else if (e.key === "Escape") {
      closeAllPopovers();
      if ($("quickSearchModal") && !$("quickSearchModal").hidden) $("quickSearchModal").hidden = true;
      if ($("settingsModal") && !$("settingsModal").hidden) $("settingsModal").hidden = true;
      if ($("lyricsModal") && !$("lyricsModal").hidden) $("lyricsModal").hidden = true;
    } else if (!e.ctrlKey && !e.metaKey && !e.altKey && e.key.toLowerCase() === "m") {
      const tag = (document.activeElement && document.activeElement.tagName || "").toUpperCase();
      const isEditing = tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || Boolean(document.activeElement && document.activeElement.isContentEditable);
      const wrappedOpen = Boolean($("spwOverlay") && !$("spwOverlay").hidden);
      if (!isEditing && !wrappedOpen) {
        if (typeof window.isSpotifyLiveActiveOrPlaying === "function" && window.isSpotifyLiveActiveOrPlaying() && typeof window.toggleSpotifyMute === "function") {
          e.preventDefault();
          window.toggleSpotifyMute();
        } else if (typeof window.toggleLocalPlayerMute === "function") {
          e.preventDefault();
          window.toggleLocalPlayerMute();
        }
      }
    }
  });

  // Convertor Stage Switcher & Interactive Trim A/B Handles
  if ($("btnConvStageEmpty")) $("btnConvStageEmpty").onclick = () => resetConvertorToStandby();
  if ($("btnResetConvertorStage")) $("btnResetConvertorStage").onclick = () => resetConvertorToStandby();
  if ($("btnResetCollectionStage")) $("btnResetCollectionStage").onclick = () => resetConvertorToStandby();
  if ($("btnConvStageLoaded")) {
    $("btnConvStageLoaded").onclick = () => {
      if (!state.currentMedia) {
        $("urlInput")?.focus();
        showToast("Lipește un link sau alege un fișier local pentru a încărca piesa.");
        return;
      }
      if (state.currentMedia.tracks && state.currentMedia.tracks.length > 0) renderCollectionLeft(state.currentMedia);
      else renderSingleMediaLeft(state.currentMedia);
    };
  }
  if ($("btnConvResetTrim")) {
    $("btnConvResetTrim").onclick = () => {
      state.convTrimA = 0;
      state.convTrimB = 1;
      updateConvTrimUI();
    };
  }
  (() => {
    const wrap = $("convWaveWrap");
    const hA = $("convHandleA");
    const hB = $("convHandleB");
    if (!wrap || !hA || !hB) return;
    let dragMode = null;
    const updateFromClientX = (clientX) => {
      const rect = wrap.getBoundingClientRect();
      if (rect.width <= 10) return;
      const pct = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
      if (dragMode === "A") {
        state.convTrimA = Math.min(pct, Math.max(0, state.convTrimB - 0.03));
      } else if (dragMode === "B") {
        state.convTrimB = Math.max(pct, Math.min(1, state.convTrimA + 0.03));
      }
      updateConvTrimUI();
    };
    hA.addEventListener("mousedown", (e) => { e.stopPropagation(); e.preventDefault(); dragMode = "A"; });
    hB.addEventListener("mousedown", (e) => { e.stopPropagation(); e.preventDefault(); dragMode = "B"; });
    wrap.addEventListener("mousedown", (e) => {
      if (e.target === hA || e.target === hB) return;
      const rect = wrap.getBoundingClientRect();
      const pct = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
      dragMode = Math.abs(pct - state.convTrimA) <= Math.abs(pct - state.convTrimB) ? "A" : "B";
      updateFromClientX(e.clientX);
    });
    window.addEventListener("mousemove", (e) => { if (dragMode) updateFromClientX(e.clientX); });
    window.addEventListener("mouseup", () => { dragMode = null; });
  })();
  if ("mediaSession" in navigator) {
    try {
      navigator.mediaSession.setActionHandler("play", () => handleGlobalMediaCommand("toggle"));
      navigator.mediaSession.setActionHandler("pause", () => handleGlobalMediaCommand("toggle"));
      navigator.mediaSession.setActionHandler("previoustrack", () => handleGlobalMediaCommand("prev"));
      navigator.mediaSession.setActionHandler("nexttrack", () => handleGlobalMediaCommand("next"));
    } catch (_) {}
  }

  if ($("btnCheckUpdates")) $("btnCheckUpdates").onclick = () => checkForAppUpdates(true);
  if ($("btnSidebarInstallUpdate")) $("btnSidebarInstallUpdate").onclick = triggerAppUpdateInstall;
  if ($("btnInstallUpdateSettings")) $("btnInstallUpdateSettings").onclick = triggerAppUpdateInstall;

  // Hardware-level DOM play listeners guaranteeing single-audio mutex at all times!
  const audio = $("audioElement");
  const video = $("mpVideoElement");
  const fxAudio = $("fxAudioElement");

  audio.addEventListener("play", () => stopAllAudioExcept("playerAudio"));
  video.addEventListener("play", () => stopAllAudioExcept("playerVideo"));
  fxAudio.addEventListener("play", () => stopAllAudioExcept("fxStudio"));

  // Sidebar navigation
  for (const v of ["studio", "explore", "player", "spotify", "fx", "stems", "search", "queue", "library"]) {
    const navBtn = $(`nav${v.charAt(0).toUpperCase() + v.slice(1)}`);
    if (navBtn) navBtn.onclick = () => switchView(v);
  }
  initExploreViewEvents();

  // Omnibar
  const inp = $("urlInput");
  inp.oninput = () => updatePlatformBadge(inp.value);
  inp.addEventListener("paste", () => {
    setTimeout(() => {
      updatePlatformBadge(inp.value);
      const p = detectPlatform(inp.value);
      if (p !== "search" && p !== "idle") handleAnalyze(inp.value);
    }, 40);
  });
  $("btnClearInput").onclick = () => { inp.value = ""; updatePlatformBadge(""); inp.focus(); };
  $("btnPaste").onclick = pasteAndAnalyze;
  $("btnStandbyPaste").onclick = pasteAndAnalyze;
  $("btnPickLocalStudio").onclick = pickLocalFileForStudio;
  $("btnStandbyLocal").onclick = pickLocalFileForStudio;
  $("analyzeForm").onsubmit = (e) => { e.preventDefault(); handleAnalyze(inp.value); };
  $("btnDismissError").onclick = () => ($("errorBanner").hidden = true);
  $("btnErrorConnectIg").onclick = () => triggerInstagramLogin(true);
  $("btnConnectIgSettings").onclick = () => triggerInstagramLogin(true);
  $("btnImportCookiesTxt").onclick = async () => {
    const res = await fetch("/api/auth/import-cookies", { method: "POST" });
    const d = await res.json();
    updateCookiesStatusUI(Boolean(d.has_cookies_file));
    if (d.imported) {
      $("errorBanner").hidden = true;
      showToast("cookies.txt importat cu succes!");
      if ($("urlInput").value.trim()) handleAnalyze($("urlInput").value.trim());
    }
  };
  $("btnClearCookiesTxt").onclick = async () => {
    await fetch("/api/auth/cookies", { method: "DELETE" });
    state.cookiesBrowser = "none";
    $("setCookiesBrowser").value = "none";
    updateCookiesStatusUI(false);
    showToast("Sesiunea salvată a fost ștearsă.");
  };

  // Studio Mode & Fine-Tune
  $("tabModeAudio").onclick = () => {
    state.mode = "audio";
    if (state.currentMedia && state.currentMedia.cover_square) state.useSquareCover = true;
    refreshArtwork(false);
    persistUserChoices();
    renderQualityController();
  };
  $("tabModeVideo").onclick = () => {
    if ($("tabModeVideo").disabled) return;
    state.mode = "video";
    state.useSquareCover = false;
    refreshArtwork(false);
    persistUserChoices();
    renderQualityController();
  };

  $("selSampleRate").onchange = (e) => { state.sampleRate = e.target.value; persistUserChoices(); renderQualityController(); };
  $("selChannels").onchange = (e) => { state.channels = e.target.value; persistUserChoices(); renderQualityController(); };
  $("selFpsLimit").onchange = (e) => { state.fpsLimit = e.target.value; persistUserChoices(); renderQualityController(); };
  $("selVideoAudioBr").onchange = (e) => { state.videoAudioBitrate = e.target.value; persistUserChoices(); renderQualityController(); };
  $("selSubtitlesMode").onchange = (e) => { state.subtitlesMode = e.target.value; persistUserChoices(); };
  $("chkLoudnorm").onchange = (e) => { state.loudnorm = e.target.checked; persistUserChoices(); };
  $("chkSaveArtworkFile").onchange = (e) => persistUserChoices({ save_artwork_file: e.target.checked });
  $("chkEmbedLyrics").onchange = (e) => persistUserChoices({ embed_lyrics: e.target.checked });

  // Settings Modal
  $("btnOpenSettings").onclick = () => ($("settingsModal").hidden = false);
  $("btnCloseSettings").onclick = () => ($("settingsModal").hidden = true);
  $("settingsModal").onclick = (e) => { if (e.target === $("settingsModal")) $("settingsModal").hidden = true; };
  $("setSubfolderMode").onchange = (e) => { state.subfolderMode = e.target.value; persistUserChoices(); };
  $("setFilenameTemplate").onchange = (e) => { state.filenameTemplate = e.target.value; persistUserChoices(); };
  $("setCookiesBrowser").onchange = (e) => { state.cookiesBrowser = e.target.value; persistUserChoices(); };
  $("setGenerateM3u").onchange = (e) => { state.generateM3u = e.target.checked; persistUserChoices(); };
  $("setSaveLrc").onchange = (e) => { state.saveLrcFile = e.target.checked; persistUserChoices(); };

  // Direct-Download FX + Preview
  $("btnToggleDlFxSliders").onclick = () => {
    const w = $("dlFxSlidersWrap");
    w.hidden = !w.hidden;
    $("btnToggleDlFxSliders").textContent = w.hidden ? "Reglaje ▾" : "Reglaje ▴";
  };
  Array.from($("dlFxPresetsRow").querySelectorAll(".fx-preset-chip")).forEach((btn) => {
    btn.onclick = () => {
      state.dlFx = cloneFx(FX_PRESETS[btn.dataset.dlpreset] || FX_PRESETS.none);
      updateDlFxControlsUI();
      if (btn.dataset.dlpreset && btn.dataset.dlpreset !== "none" && window.AuraAchievements) {
        window.AuraAchievements.track("fx_preset_use", { preset: btn.dataset.dlpreset });
      }
    };
  });

  const onCustomDlSlider = () => {
    state.dlFx = baseFx({
      preset: "custom",
      speed: Number($("dlFxSpeed").value),
      reverb: Number($("dlFxReverb").value),
      pitch_enabled: $("dlFxPitchOn").checked,
      pitch_semitones: Number($("dlFxPitch").value),
      bass_boost: Number($("dlFxBass").value),
      pan_8d: Number($("dlFx8d").value),
      muffled: Number($("dlFxMuffled").value),
      vinyl_crackle: Number($("dlFxVinyl").value),
      volume: Number($("dlFxVol").value),
    });
    updateDlFxControlsUI();
  };
  ["dlFxSpeed", "dlFxReverb", "dlFxPitch", "dlFxBass", "dlFx8d", "dlFxMuffled", "dlFxVinyl", "dlFxVol"].forEach((id) => {
    $(id).oninput = onCustomDlSlider;
  });
  $("dlFxPitchOn").onchange = () => {
    onCustomDlSlider();
    if ($("dlFxPitchOn").checked && window.AuraAchievements) window.AuraAchievements.track("fx_pitch_use");
  };

  $("btnPreviewTrack").onclick = () => { if (state.currentMedia) previewOnlineItemWithLiveFx(state.currentMedia, null, { useDlFx: false }); };
  $("btnDlFxLivePreview").onclick = () => {
    if (!state.currentMedia) { showToast("Încarcă mai întâi o melodie pentru preview."); return; }
    if (state.currentMedia.tracks && state.currentMedia.tracks.length > 0) {
      previewOnlineItemWithLiveFx({ ...state.currentMedia.tracks[0], platform: state.currentMedia.platform }, null, { useDlFx: true });
      return;
    }
    previewOnlineItemWithLiveFx(state.currentMedia, null, { useDlFx: true });
  };

  $("btnToggleAspect").onclick = () => { state.useSquareCover = !state.useSquareCover; refreshArtwork(false); };
  $("btnSaveCoverOnly").onclick = async () => {
    const m = state.currentMedia;
    if (!m) return;
    const url = state.useSquareCover ? (m.cover_square || m.thumbnail) : (m.cover_wide || m.thumbnail);
    if (!url || !url.startsWith("http")) { showToast("Coperta externă nu este disponibilă."); return; }
    const title = [$("metaArtist").value, $("metaTitle").value].filter(Boolean).join(" - ") || m.title;
    const res = await fetch("/api/save-artwork", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ url, title, square: state.useSquareCover }),
    });
    const d = await res.json();
    if (res.ok && d.path) { showToast(`Salvat: ${d.file_name}`); revealPath(d.path); }
  };
  $("btnViewLyrics").onclick = () => {
    const m = state.currentMedia;
    if (!m) return;
    $("lyricsModalTitle").textContent = `${m.artist} — ${m.title}`;
    $("lyricsModalBody").textContent = m.lyrics_plain || m.lyrics_synced || "";
    $("lyricsModal").hidden = false;
    if (window.AuraAchievements) window.AuraAchievements.track("karaoke_open");
  };
  $("btnCloseLyrics").onclick = () => ($("lyricsModal").hidden = true);
  $("lyricsModal").onclick = (e) => { if (e.target === $("lyricsModal")) $("lyricsModal").hidden = true; };

  $("btnSelectAllTracks").onclick = () => {
    if (!state.currentMedia) return;
    state.selectedTrackIndices = new Set(state.currentMedia.tracks.map((t) => t.index));
    renderCollectionRows();
    renderQualityController();
  };
  $("btnDeselectAllTracks").onclick = () => {
    state.selectedTrackIndices.clear();
    renderCollectionRows();
    renderQualityController();
  };
  $("colFilterInput").oninput = renderCollectionRows;
  $("btnStartDownload").onclick = triggerMasterDownload;

  // Music Player Controls (#viewPlayer + #studioPlayer)
  $("mpTabVisual").onclick = () => setMpTab("visual");
  $("mpTabLyrics").onclick = () => setMpTab("lyrics");
  $("mpTabFx").onclick = () => setMpTab("fx");

  $("btnPlayerBypassFx").onclick = () => { state.playerFxBypass = !state.playerFxBypass; syncMpFxControlsUI(); };
  $("btnDockFxQuick").onclick = () => { switchView("player"); setMpTab("fx"); };
  $("btnExpandPlayer").onclick = () => switchView("player");
  $("dpLeftClickArea").onclick = () => switchView("player");

  Array.from($("mpFxPresetsRow").querySelectorAll(".fx-preset-chip")).forEach((btn) => {
    btn.onclick = async () => {
      await ensurePlayerDsp();
      state.playerFx = cloneFx(FX_PRESETS[btn.dataset.mppreset] || FX_PRESETS.none);
      state.playerFxBypass = false;
      syncMpFxControlsUI();
      if (btn.dataset.mppreset && btn.dataset.mppreset !== "none" && window.AuraAchievements) {
        window.AuraAchievements.track("fx_preset_use", { preset: btn.dataset.mppreset });
      }
    };
  });

  const onMpFxSlider = async () => {
    await ensurePlayerDsp();
    state.playerFx = baseFx({
      preset: "custom",
      speed: Number($("mpFxSpeed").value),
      reverb: Number($("mpFxReverb").value),
      pitch_enabled: $("mpFxPitchOn").checked,
      pitch_semitones: Number($("mpFxPitch").value),
      bass_boost: Number($("mpFxBass").value),
      pan_8d: Number($("mpFx8d").value),
      muffled: Number($("mpFxMuffled").value),
      vinyl_crackle: Number($("mpFxVinyl").value),
      volume: Number($("mpFxVol").value),
    });
    state.playerFxBypass = false;
    syncMpFxControlsUI();
  };
  ["mpFxSpeed", "mpFxReverb", "mpFxPitch", "mpFxBass", "mpFx8d", "mpFxMuffled", "mpFxVinyl", "mpFxVol"].forEach((id) => {
    $(id).oninput = onMpFxSlider;
  });
  $("mpFxPitchOn").onchange = () => {
    onMpFxSlider();
    if ($("mpFxPitchOn").checked && window.AuraAchievements) window.AuraAchievements.track("fx_pitch_use");
  };

  $("btnMpAddFiles").onclick = async () => {
    const res = await fetch("/api/player/add-files", { method: "POST" });
    const d = await res.json();
    state.playerTracks = d.tracks || [];
    applyPlayerTrackFilter();
  };
  $("btnMpAddFolder").onclick = async () => {
    const res = await fetch("/api/player/add-folder", { method: "POST" });
    const d = await res.json();
    state.playerTracks = d.tracks || [];
    applyPlayerTrackFilter();
  };
  $("btnMpClearList").onclick = async () => {
    stopAllAudioExcept("none");
    audio.src = "";
    video.src = "";
    state.hasLoadedPlayerTrack = false;
    state.currentPlayingFilePath = "";
    state.activePlayerIndex = -1;
    await fetch("/api/player/clear", { method: "POST" });
    state.playerTracks = [];
    applyPlayerTrackFilter();
    $("mpNowTitle").textContent = "Nicio melodie selectată";
    $("mpNowArtist").textContent = "Alege o piesă din dreapta sau adaugă un folder cu muzică din PC";
    syncMiniPlayerVisibility();
  };
  $("mpSearchInput").oninput = applyPlayerTrackFilter;

  Array.from($("mpFilterPills").querySelectorAll(".mp-f-pill")).forEach((b) => {
    b.onclick = () => {
      state.playerFilter = b.dataset.mpfilter;
      Array.from($("mpFilterPills").querySelectorAll(".mp-f-pill")).forEach((x) => x.classList.toggle("active", x === b));
      applyPlayerTrackFilter();
    };
  });

  const getActiveMediaEl = () => (state.isPlayingVideo ? video : audio);
  const toggleMainPlayback = async (triggerBtn = null) => {
    const el = getActiveMediaEl();
    if (!el.src) {
      if (state.playerTracks.length) {
        if (window.AuraFX && triggerBtn) window.AuraFX.play(triggerBtn, true);
        playTrackFromPlaylist(0, true);
      }
      return;
    }
    if (el.paused) {
      if (window.AuraFX && triggerBtn) window.AuraFX.play(triggerBtn, true);
      stopAllAudioExcept(state.isPlayingVideo ? "playerVideo" : "playerAudio");
      if (!state.isPlayingVideo) await ensurePlayerDsp();
      else if (state.masterVolume > 1.004) ensureVideoBoostChain(video);
      el.play().catch(() => {});
    } else {
      if (window.AuraFX && triggerBtn) window.AuraFX.play(triggerBtn, false);
      el.pause();
    }
  };

  $("btnPlayerToggle").onclick = () => toggleMainPlayback($("btnPlayerToggle"));
  $("btnMpPlayToggle").onclick = () => toggleMainPlayback($("btnMpPlayToggle"));
  $("btnMpPrev").onclick = () => { if (window.AuraFX) window.AuraFX.skip($("btnMpPrev"), -1); playNextOrPrev(-1); };
  $("btnMpNext").onclick = () => { if (window.AuraFX) window.AuraFX.skip($("btnMpNext"), 1); playNextOrPrev(1); };
  $("btnDockPrev").onclick = () => { if (window.AuraFX) window.AuraFX.skip($("btnDockPrev"), -1); playNextOrPrev(-1); };
  $("btnDockNext").onclick = () => { if (window.AuraFX) window.AuraFX.skip($("btnDockNext"), 1); playNextOrPrev(1); };

  const toggleShuffleState = (triggerBtn = null) => {
    state.playerShuffle = !state.playerShuffle;
    $("btnMpShuffle")?.classList.toggle("active", state.playerShuffle);
    $("btnDockShuffle")?.classList.toggle("active", state.playerShuffle);
    if (window.AuraFX) window.AuraFX.shuffle(triggerBtn || $("btnMpShuffle") || $("btnDockShuffle"), state.playerShuffle);
    if (window.AuraAchievements) window.AuraAchievements.track("playback_mode", { mode: "shuffle" });
  };
  const cycleRepeatState = (triggerBtn = null) => {
    const order = ["off", "all", "one"];
    state.playerRepeat = order[(order.indexOf(state.playerRepeat) + 1) % order.length];
    const isOn = state.playerRepeat !== "off";
    $("btnMpRepeat")?.classList.toggle("active", isOn);
    $("btnDockRepeat")?.classList.toggle("active", isOn);
    if ($("mpRepeatOneBadge")) $("mpRepeatOneBadge").hidden = state.playerRepeat !== "one";
    if (window.AuraFX) window.AuraFX.repeat(triggerBtn || $("btnMpRepeat") || $("btnDockRepeat"), state.playerRepeat);
    if (isOn && window.AuraAchievements) window.AuraAchievements.track("playback_mode", { mode: "repeat" });
  };
  $("btnMpShuffle").onclick = () => toggleShuffleState($("btnMpShuffle"));
  if ($("btnDockShuffle")) $("btnDockShuffle").onclick = () => toggleShuffleState($("btnDockShuffle"));
  $("btnMpRepeat").onclick = () => cycleRepeatState($("btnMpRepeat"));
  if ($("btnDockRepeat")) $("btnDockRepeat").onclick = () => cycleRepeatState($("btnDockRepeat"));

  // Mute buttons (#btnDockMute & #btnMpMute) are wired below in the unified Perceptual Volume Engine
  if ($("btnMpSendToFx")) {
    $("btnMpSendToFx").onclick = () => {
      const targetPath = state.currentPlayingFilePath || (state.playerTracks[0] && state.playerTracks[0].path);
      if (!targetPath) { showToast("Redă sau adaugă mai întâi o piesă locală."); return; }
      sendFileToFxStudio(targetPath);
    };
  }
  if ($("btnMpSendToStems")) {
    $("btnMpSendToStems").onclick = () => {
      const targetPath = state.currentPlayingFilePath || (state.playerTracks[0] && state.playerTracks[0].path);
      const targetTitle = ($("mpNowTitle") ? $("mpNowTitle").textContent : "") || "Melodie";
      if (!targetPath) { showToast("Redă sau adaugă mai întâi o piesă locală."); return; }
      sendPathToStemSplitter(targetPath, targetTitle);
    };
  }
  if ($("btnMpSmartShuffle")) {
    $("btnMpSmartShuffle").onclick = () => {
      if (state.playerTracks.length < 2) return;
      for (let i = state.playerTracks.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [state.playerTracks[i], state.playerTracks[j]] = [state.playerTracks[j], state.playerTracks[i]];
      }
      applyPlayerTrackFilter();
      if (window.AuraFX) window.AuraFX.shuffle($("btnMpSmartShuffle"), true);
      showToast("Ordinea pieselor a fost amestecată!");
    };
  }

  const syncPlayIcons = (playing) => {
    setSvgHidden($("iconPlay"), playing);
    setSvgHidden($("iconPause"), !playing);
    setSvgHidden($("mpIconPlay"), playing);
    setSvgHidden($("mpIconPause"), !playing);
    $("vinylDisc").classList.toggle("spinning", playing && state.previewingStudioMedia);
    $("mpVinylDisc").classList.toggle("spinning", playing);
    syncMiniPlayerVisibility();
    window.notifyTaskbarPlaybackState(
      playing,
      $("mpNowTitle") ? $("mpNowTitle").textContent : "",
      $("mpNowArtist") ? $("mpNowArtist").textContent : ""
    );
  };

  // True Dual-Deck Overlapping DJ Crossfade Engine for Music Player
  state.mpDjMix = false;
  state.mpCrossfadeSec = 6;
  state.mpDjMeta = {};
  let mpCrossfading = false;
  let mpCrossfadeRaf = null;
  const deckB = $("audioElementDeckB");

  const stopDeckBCrossfade = () => {
    mpCrossfading = false;
    state.mpCrossfading = false;
    if (mpCrossfadeRaf) { cancelAnimationFrame(mpCrossfadeRaf); mpCrossfadeRaf = null; }
    if (deckB) { deckB.pause(); deckB.src = ""; }
    if (playerDsp && typeof playerDsp.setCrossfadeGain === "function") {
      playerDsp.setCrossfadeGain(1.0, false);
    }
    applyPlayerAudioGain(false);
  };
  window.stopMpDeckBCrossfade = stopDeckBCrossfade;

  async function triggerMpDualDeckCrossfade() {
    if (mpCrossfading || !state.mpDjMix || state.isPlayingVideo || state.previewingStudioMedia || !state.playerTracks.length) return;
    let nextIdx = state.activePlayerIndex + 1;
    if (state.playerShuffle && state.playerTracks.length > 1) {
      do { nextIdx = Math.floor(Math.random() * state.playerTracks.length); } while (nextIdx === state.activePlayerIndex);
    } else if (nextIdx >= state.playerTracks.length) {
      if (state.playerRepeat === "off") return;
      nextIdx = 0;
    }
    const nextTr = state.playerTracks[nextIdx];
    if (!nextTr || nextTr.is_video) return;

    mpCrossfading = true;
    state.mpCrossfading = true;
    const durMs = Math.max(2000, (state.mpCrossfadeSec || 6) * 1000);
    deckB.src = resolveMediaStreamSrc(nextTr.path);
    deckB.muted = state.playerMuted;
    deckB.volume = 0.0;
    try { await deckB.play(); } catch (_) { stopDeckBCrossfade(); return; }

    const startTs = performance.now();
    const stepFade = (now) => {
      if (!mpCrossfading) return;
      const p = Math.min(1, (now - startTs) / durMs);
      const liveMasterGain = getEffectivePlayerGain();
      const fadeOut = Math.max(0, Math.cos(p * Math.PI * 0.5));
      const fadeIn = Math.min(1, Math.sin(p * Math.PI * 0.5));
      // Equal-power DJ crossfade curve that tracks live master volume in real time
      if (playerDsp && typeof playerDsp.setCrossfadeGain === "function") {
        playerDsp.setCrossfadeGain(fadeOut, true);
      } else {
        audio.volume = Math.min(1, fadeOut * liveMasterGain);
      }
      deckB.muted = state.playerMuted;
      deckB.volume = Math.min(1, fadeIn * liveMasterGain);
      if (p < 1 && !audio.paused) {
        mpCrossfadeRaf = requestAnimationFrame(stepFade);
      } else {
        const resumePos = deckB.currentTime || 0;
        deckB.pause();
        deckB.src = "";
        mpCrossfading = false;
        state.mpCrossfading = false;
        if (playerDsp && typeof playerDsp.setCrossfadeGain === "function") {
          playerDsp.setCrossfadeGain(1.0, true);
        }
        applyPlayerAudioGain(false);
        playTrackFromPlaylist(nextIdx, true).then(() => {
          if (resumePos > 0.2) audio.currentTime = resumePos;
        });
      }
    };
    mpCrossfadeRaf = requestAnimationFrame(stepFade);
  }

  if ($("btnMpDjMix")) {
    $("btnMpDjMix").onclick = async () => {
      state.mpDjMix = !state.mpDjMix;
      $("btnMpDjMix").classList.toggle("active", state.mpDjMix);
      if ($("selMpCrossfade")) $("selMpCrossfade").hidden = !state.mpDjMix;
      if ($("btnMpDjSort")) $("btnMpDjSort").hidden = !state.mpDjMix;
      if (!state.mpDjMix) {
        stopDeckBCrossfade();
        renderPlayerPlaylist();
        return;
      }
      renderPlayerPlaylist();
      const audioPaths = state.playerTracks.filter((t) => !t.is_video && !(state.mpDjMeta || {})[t.path]).map((t) => t.path);
      if (audioPaths.length) {
        showToast("Se analizează BPM și Camelot Key pentru DJ Mix...");
        try {
          const r = await fetch("/api/dj/analyze-local", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ paths: audioPaths.slice(0, 30) }),
          });
          const d = await r.json();
          Object.assign(state.mpDjMeta, d.dj || {});
          renderPlayerPlaylist();
        } catch (_) {}
      }
    };
  }
  if ($("selMpCrossfade")) {
    $("selMpCrossfade").onchange = () => {
      state.mpCrossfadeSec = Number($("selMpCrossfade").value || 6);
      renderPlayerPlaylist();
      if (window.AuraAchievements) window.AuraAchievements.track("dj_crossfade");
    };
  }
  if ($("btnMpDjSort")) {
    $("btnMpDjSort").onclick = () => {
      const camVal = (c) => {
        if (!c || c.length < 2) return 999;
        return parseInt(c.slice(0, -1), 10) * 2 + (c.endsWith("B") ? 1 : 0);
      };
      state.playerTracks.sort((a, b) => {
        const da = (state.mpDjMeta || {})[a.path] || {};
        const db = (state.mpDjMeta || {})[b.path] || {};
        const diff = camVal(da.camelot) - camVal(db.camelot);
        return diff !== 0 ? diff : (da.bpm || 0) - (db.bpm || 0);
      });
      applyPlayerTrackFilter();
      showToast("Playlist ordonat armonic (Camelot Key + BPM)!");
    };
  }

  audio.addEventListener("play", () => syncPlayIcons(true));
  audio.addEventListener("pause", () => syncPlayIcons(false));
  video.addEventListener("play", () => syncPlayIcons(true));
  video.addEventListener("pause", () => syncPlayIcons(false));

  const onMediaEnded = () => {
    if (state.playerRepeat === "one") {
      const el = getActiveMediaEl();
      el.currentTime = 0;
      el.play();
    } else if (state.exploreQueueActive && state.explorePlaybackQueue.length > 0) {
      playNextOrPrev(1);
    } else if (!state.previewingStudioMedia) {
      playNextOrPrev(1);
    } else {
      syncPlayIcons(false);
    }
  };
  audio.addEventListener("ended", onMediaEnded);
  video.addEventListener("ended", onMediaEnded);

  const onMediaTimeUpdate = () => {
    const el = getActiveMediaEl();
    if (el.duration) {
      const pct = (el.currentTime / el.duration) * 100;
      $("playerSeek").value = pct;
      $("mpSeekSlider").value = pct;
      const curFmt = formatDuration(el.currentTime);
      const durFmt = formatDuration(el.duration);
      $("playerCurTime").textContent = curFmt;
      $("playerDurTime").textContent = durFmt;
      $("mpCurTime").textContent = curFmt;
      $("mpDurTime").textContent = durFmt;
      updateKaraokeHighlight(el.currentTime);
      if (
        state.mpDjMix &&
        !mpCrossfading &&
        !state.isPlayingVideo &&
        !state.previewingStudioMedia &&
        state.playerRepeat !== "one" &&
        el.duration > (state.mpCrossfadeSec || 6) + 4 &&
        el.duration - el.currentTime <= (state.mpCrossfadeSec || 6)
      ) {
        triggerMpDualDeckCrossfade();
      } else if (window.AuraProAudio && el === audio && !mpCrossfading) {
        window.AuraProAudio.onLocalAudioTick(el, state, resolveMediaStreamSrc, (nextIdx, resumePos) => {
          playTrackFromPlaylist(nextIdx, true).then(() => {
            if (resumePos > 0.15) audio.currentTime = resumePos;
          });
        });
      }
    }
  };
  audio.addEventListener("timeupdate", onMediaTimeUpdate);
  video.addEventListener("timeupdate", onMediaTimeUpdate);

  $("playerSeek").oninput = (e) => {
    const el = getActiveMediaEl();
    if (el.duration) el.currentTime = (e.target.value / 100) * el.duration;
  };
  $("mpSeekSlider").oninput = (e) => {
    const el = getActiveMediaEl();
    if (el.duration) el.currentTime = (e.target.value / 100) * el.duration;
  };

  const updateAllLocalVolUIs = (uiVal, isMuted) => {
    const displayVal = isMuted ? 0 : uiVal;
    if ($("playerVolume")) $("playerVolume").value = displayVal;
    if ($("mpVolumeSlider")) $("mpVolumeSlider").value = displayVal;
    if ($("btnDockMute")) $("btnDockMute").classList.toggle("active", isMuted);
    if ($("btnMpMute")) $("btnMpMute").classList.toggle("active", isMuted);
    window.updateAuraVolControlUI($("dockVolControl"), displayVal, isMuted, "dsp");
    window.updateAuraVolControlUI($("mpVolControl"), displayVal, isMuted, "dsp");
  };

  let wasBoostedZone = false;
  const syncVolumes = (val, opts = {}) => {
    const maxVol = window.AURA_VOL_MAX_BOOST || 2.0;
    const u = Math.max(0, Math.min(maxVol, Number(val) || 0));
    const nowBoosted = u > 1.004;
    if (u <= 0.004) {
      state.playerMuted = true;
      state.masterVolume = 0;
    } else {
      state.playerMuted = false;
      state.masterVolume = u;
      state.prevVolume = u;
      if (!opts.skipSave) {
        try { localStorage.setItem("aura_player_vol", String(u)); } catch (_) {}
      }
    }
    updateAllLocalVolUIs(state.masterVolume, state.playerMuted);
    applyPlayerAudioGain(Boolean(opts.immediate));

    if (nowBoosted && !wasBoostedZone && !opts.skipFx && window.AuraFX) {
      const host = opts.sourceCtrl || ($("mpVolControl") && !$("viewPlayer").hidden ? $("mpVolControl") : $("dockVolControl"));
      window.AuraFX.boost(host);
    }
    wasBoostedZone = nowBoosted;
  };
  window.setAuraLocalVolume = (val, opts = {}) => syncVolumes(val, opts);

  const togglePlayerMute = (triggerBtn = null) => {
    if (state.playerMuted || state.masterVolume <= 0.004) {
      const restore = state.prevVolume > 0.04 ? state.prevVolume : 0.65;
      syncVolumes(restore, { skipFx: true });
      if (window.AuraFX) window.AuraFX.mute(triggerBtn || $("btnDockMute") || $("btnMpMute"), false);
    } else {
      if (state.masterVolume > 0.04) state.prevVolume = state.masterVolume;
      state.playerMuted = true;
      wasBoostedZone = false;
      updateAllLocalVolUIs(0, true);
      applyPlayerAudioGain(false);
      if (window.AuraFX) window.AuraFX.mute(triggerBtn || $("btnDockMute") || $("btnMpMute"), true);
    }
  };
  window.toggleLocalPlayerMute = togglePlayerMute;

  if ($("btnDockMute")) $("btnDockMute").onclick = () => togglePlayerMute($("btnDockMute"));
  if ($("btnMpMute")) $("btnMpMute").onclick = () => togglePlayerMute($("btnMpMute"));
  if ($("playerVolume")) $("playerVolume").oninput = (e) => syncVolumes(e.target.value, { sourceCtrl: $("dockVolControl") });
  if ($("mpVolumeSlider")) $("mpVolumeSlider").oninput = (e) => syncVolumes(e.target.value, { sourceCtrl: $("mpVolControl") });

  const volEnhOpts = (ctrlId) => ({
    getCurrent: () => (state.playerMuted ? 0 : state.masterVolume),
    onChange: (next) => syncVolumes(next, { sourceCtrl: $(ctrlId) }),
  });
  window.bindAuraVolEnhancements($("dockVolControl"), $("playerVolume"), volEnhOpts("dockVolControl"));
  window.bindAuraVolEnhancements($("mpVolControl"), $("mpVolumeSlider"), volEnhOpts("mpVolControl"));

  // Restore saved local player volume (supports 0..200% Overdrive!) & sync immediately
  (() => {
    let initVol = 0.8;
    try {
      const saved = localStorage.getItem("aura_player_vol");
      if (saved !== null) {
        const parsed = Number(saved);
        if (Number.isFinite(parsed) && parsed >= 0 && parsed <= (window.AURA_VOL_MAX_BOOST || 2.0)) initVol = parsed;
      }
    } catch (_) {}
    state.prevVolume = initVol > 0.04 ? initVol : 0.8;
    syncVolumes(initVol, { immediate: true, skipSave: true, skipFx: true });
  })();

  $("btnClosePlayer").onclick = () => {
    stopAllAudioExcept("none");
    audio.src = "";
    video.src = "";
    state.hasLoadedPlayerTrack = false;
    state.previewingStudioMedia = false;
    syncMiniPlayerVisibility();
  };

  // Studio Efecte Controls (#viewFx)
  $("btnFxAddFiles").onclick = pickLocalFilesForFx;
  $("btnFxEmptyAdd").onclick = pickLocalFilesForFx;
  $("btnFxClear").onclick = () => {
    state.fxTracks = [];
    state.activeFxIndex = -1;
    fxAudio.pause();
    fxAudio.src = "";
    renderFxFilesList();
    syncFxSlidersFromTrack();
  };
  $("fxTrackNameInput").oninput = (e) => {
    const tr = getActiveFxTrack();
    if (tr) { tr.custom_name = e.target.value; renderFxFilesList(); }
  };

  $("btnFxPlayToggle").onclick = async () => {
    const tr = getActiveFxTrack();
    if (!tr) { await pickLocalFilesForFx(); return; }
    await ensureFxStudioDsp();
    if (fxAudio.paused) {
      stopAllAudioExcept("fxStudio");
      fxAudio.play().catch(() => {});
    } else {
      fxAudio.pause();
    }
  };
  $("btnFxBypassToggle").onclick = () => { state.fxBypass = !state.fxBypass; syncFxSlidersFromTrack(); };
  $("btnFxSendToStems").onclick = () => {
    const tr = getActiveFxTrack();
    if (!tr) { showToast("Selectează mai întâi o melodie."); return; }
    sendPathToStemSplitter(tr.path, tr.title);
  };

  fxAudio.addEventListener("play", () => { setSvgHidden($("fxIconPlay"), true); setSvgHidden($("fxIconPause"), false); syncMiniPlayerVisibility(); });
  fxAudio.addEventListener("pause", () => { setSvgHidden($("fxIconPlay"), false); setSvgHidden($("fxIconPause"), true); syncMiniPlayerVisibility(); });
  fxAudio.addEventListener("timeupdate", () => {
    const tr = getActiveFxTrack();
    const sp = tr && !state.fxBypass ? tr.fx.speed || 1.0 : 1.0;
    $("fxCurTime").textContent = formatDuration((fxAudio.currentTime || 0) / sp);
    drawFxWaveform();
  });

  const wfCanvas = $("fxWaveformCanvas");
  let scrubbing = false;
  const scrubAt = (ev) => {
    if (!fxAudio.duration) return;
    const rect = wfCanvas.getBoundingClientRect();
    const pct = Math.min(1, Math.max(0, (ev.clientX - rect.left) / rect.width));
    fxAudio.currentTime = pct * fxAudio.duration;
    drawFxWaveform();
  };
  wfCanvas.addEventListener("mousedown", (e) => { scrubbing = true; scrubAt(e); });
  window.addEventListener("mousemove", (e) => { if (scrubbing) scrubAt(e); });
  window.addEventListener("mouseup", () => { scrubbing = false; });

  Array.from($("fxStudioPresets").querySelectorAll(".fx-p-btn")).forEach((btn) => {
    btn.onclick = () => {
      const preset = FX_PRESETS[btn.dataset.fxpreset] || FX_PRESETS.none;
      const tr = getActiveFxTrack();
      if (tr) {
        tr.fx = cloneFx(preset);
        const cleanTitle = tr.title || tr.file_name.replace(/\.[^.]+$/, "");
        tr.custom_name = preset.label ? `${cleanTitle} (${preset.label}).mp3` : `${cleanTitle}.mp3`;
      }
      state.fxBypass = false;
      renderFxFilesList();
      syncFxSlidersFromTrack();
      if (btn.dataset.fxpreset && btn.dataset.fxpreset !== "none" && window.AuraAchievements) {
        window.AuraAchievements.track("fx_preset_use", { preset: btn.dataset.fxpreset });
      }
    };
  });

  const readFxSlidersIntoTrack = () => {
    const tr = getActiveFxTrack();
    const eqBands = [0, 1, 2, 3, 4].map((i) => Number(document.querySelector(`.eq-slider[data-eqidx="${i}"]`).value || 0));
    const updated = baseFx({
      preset: "custom",
      speed: Number($("fxRangeSpeed").value),
      reverb: Number($("fxRangeReverb").value),
      pitch_enabled: $("fxChkPitch").checked,
      pitch_semitones: Number($("fxRangePitch").value),
      bass_boost: Number($("fxRangeBass").value),
      pan_8d: Number($("fxRange8d").value),
      muffled: Number($("fxRangeMuffled").value),
      vinyl_crackle: Number($("fxRangeVinyl").value),
      eq_bands: eqBands,
      loudnorm: $("fxChkLoudnorm").checked,
      volume: Number($("fxRangeVolume").value),
    });
    if (tr) tr.fx = updated;
    state.fxBypass = false;
    renderFxFilesList();
    syncFxSlidersFromTrack();
  };
  ["fxRangeSpeed", "fxRangeReverb", "fxRangePitch", "fxRangeBass", "fxRange8d", "fxRangeMuffled", "fxRangeVinyl", "fxRangeVolume"].forEach((id) => {
    $(id).oninput = readFxSlidersIntoTrack;
  });
  let _achEqTracked = false;
  let _achPitchTracked = false;
  $("fxChkPitch").onchange = () => {
    readFxSlidersIntoTrack();
    if ($("fxChkPitch").checked && !_achPitchTracked && window.AuraAchievements) {
      _achPitchTracked = true;
      window.AuraAchievements.track("fx_pitch_use");
    }
  };
  $("fxChkLoudnorm").onchange = readFxSlidersIntoTrack;
  Array.from(document.querySelectorAll(".eq-slider")).forEach((sl) => {
    sl.oninput = () => {
      readFxSlidersIntoTrack();
      if (!_achEqTracked && Math.abs(Number(sl.value || 0)) >= 1 && window.AuraAchievements) {
        _achEqTracked = true;
        window.AuraAchievements.track("fx_eq_use");
      }
    };
  });

  // Interactive Vertical 5-Band Studio EQ Faders
  document.querySelectorAll(".eq-fader-track[data-faderidx]").forEach((trackEl) => {
    const idx = Number(trackEl.dataset.faderidx);
    const sl = document.querySelector(`.eq-slider[data-eqidx="${idx}"]`);
    if (!sl) return;
    let draggingEq = false;
    const setEqFromClientY = (clientY) => {
      const rect = trackEl.getBoundingClientRect();
      if (rect.height <= 10) return;
      const norm = 1 - Math.min(1, Math.max(0, (clientY - rect.top) / rect.height));
      const db = Math.round(((norm * 24) - 12) * 2) / 2;
      sl.value = String(Math.max(-12, Math.min(12, db)));
      readFxSlidersIntoTrack();
      if (!_achEqTracked && Math.abs(db) >= 1 && window.AuraAchievements) {
        _achEqTracked = true;
        window.AuraAchievements.track("fx_eq_use");
      }
    };
    trackEl.addEventListener("mousedown", (e) => {
      e.preventDefault();
      draggingEq = true;
      setEqFromClientY(e.clientY);
    });
    window.addEventListener("mousemove", (e) => {
      if (draggingEq) setEqFromClientY(e.clientY);
    });
    window.addEventListener("mouseup", () => { draggingEq = false; });
    trackEl.addEventListener("dblclick", () => {
      sl.value = "0";
      readFxSlidersIntoTrack();
    });
  });

  $("btnResetEq").onclick = () => {
    Array.from(document.querySelectorAll(".eq-slider")).forEach((sl) => (sl.value = 0));
    readFxSlidersIntoTrack();
  };

  Array.from(document.querySelectorAll(".fx-reset-dot")).forEach((btn) => {
    btn.onclick = () => {
      const k = btn.dataset.reset;
      const tr = getActiveFxTrack();
      if (!tr) return;
      if (k === "speed") tr.fx.speed = 1.0;
      if (k === "reverb") tr.fx.reverb = 0;
      if (k === "pitch") { tr.fx.pitch_enabled = false; tr.fx.pitch_semitones = 0; }
      if (k === "bass") tr.fx.bass_boost = 0;
      if (k === "pan_8d") tr.fx.pan_8d = 0;
      if (k === "muffled") tr.fx.muffled = 0;
      if (k === "vinyl") tr.fx.vinyl_crackle = 0;
      if (k === "volume") tr.fx.volume = 100;
      renderFxFilesList();
      syncFxSlidersFromTrack();
    };
  });

  $("btnSaveCustomFxPreset").onclick = async () => {
    const tr = getActiveFxTrack();
    const fxToSave = tr ? tr.fx : state.dlFx;
    const name = prompt("Numele preset-ului custom:", "Custom Slowed");
    if (!name || !name.trim()) return;
    const res = await fetch("/api/fx/presets", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: name.trim(), fx: fxToSave }),
    });
    const d = await res.json();
    state.customPresets = d.presets || [];
    renderCustomFxPresetsRow();
  };

  $("btnFxSaveCurrent").onclick = () => { const tr = getActiveFxTrack(); exportFxTracks(tr ? [tr] : []); };
  $("btnFxExportAll").onclick = () => exportFxTracks(state.fxTracks);

  // AI Stems (#viewStems)
  $("btnStemsPickFile").onclick = async () => {
    const res = await fetch("/api/local/pick-for-studio", { method: "POST" });
    const d = await res.json();
    if (d.item) sendPathToStemSplitter(d.item.local_path, d.item.title);
  };
  $("btnStem2").onclick = () => { state.stemMode = "2stems"; $("btnStem2").classList.add("active"); $("btnStem4").classList.remove("active"); };
  $("btnStem4").onclick = () => { state.stemMode = "4stems"; $("btnStem4").classList.add("active"); $("btnStem2").classList.remove("active"); };
  $("btnStartStemSeparation").onclick = async () => {
    if (!state.stemSourcePath) { showToast("Selectează mai întâi o melodie."); return; }
    burst($("btnStartStemSeparation"));
    const res = await fetch("/api/stems/separate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ path: state.stemSourcePath, mode: state.stemMode, output_format: $("stemsFormatSelect").value }),
    });
    const d = await res.json();
    if (res.ok && d.job) handleStemWsUpdate(d.job);
    else showToast(d.detail || "Eroare la pornirea separării AI.");
  };
  $("btnCancelStemJob").onclick = async () => {
    if (state.activeStemJobId) await fetch(`/api/stems/jobs/${state.activeStemJobId}/cancel`, { method: "POST" });
  };

  $("btnStemsPlayToggle").onclick = () => {
    if (!state.stemAudios.length) return;
    if (state.stemPlaying) {
      stopAllAudioExcept("none");
    } else {
      stopAllAudioExcept("stemMixer");
      state.stemPlaying = true;
      setSvgHidden($("stemsIconPlay"), true);
      setSvgHidden($("stemsIconPause"), false);
      const stSpan = $("btnStemsPlayToggle").querySelector("span");
      if (stSpan) stSpan.textContent = "Pauză Mix";
      const t0 = state.stemAudios[0].audioEl.currentTime;
      for (const s of state.stemAudios) {
        s.audioEl.currentTime = t0;
        s.audioEl.play().catch(() => {});
      }
      syncMiniPlayerVisibility();
    }
  };

  $("stemsWaveformCanvas").addEventListener("mousedown", (e) => {
    if (!state.stemAudios.length || !state.stemAudios[0].audioEl.duration) return;
    const rect = $("stemsWaveformCanvas").getBoundingClientRect();
    const pct = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
    const targetTime = pct * state.stemAudios[0].audioEl.duration;
    for (const s of state.stemAudios) s.audioEl.currentTime = targetTime;
    drawStemsWaveform();
  });

  $("btnExportStemMix").onclick = async () => {
    if (!state.stemAudios.length) return;
    const [format, quality] = $("stemMixFormat").value.split(":");
    const anySolo = state.stemAudios.some((s) => s.solo);
    const payloadStems = state.stemAudios.map((s) => ({
      file_path: s.file_path,
      volume: (anySolo ? s.solo : !s.muted) ? s.volume : 0,
    }));
    const btn = $("btnExportStemMix");
    const lblSpan = btn.querySelector("span");
    btn.disabled = true;
    if (lblSpan) lblSpan.textContent = "Se salvează...";
    else btn.textContent = "Se salvează...";
    try {
      const res = await fetch("/api/stems/export-mix", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          stems: payloadStems,
          base_title: $("stemMixCustomTitle").value || "Aura Mix",
          format,
          quality,
          source_path: state.stemMixerJob ? state.stemMixerJob.source_path : "",
          add_to_library: true,
        }),
      });
      const d = await res.json();
      if (!res.ok) throw new Error(d.detail || "Eroare la salvare mix.");
      loadHistory();
      loadPlayerLibrary(false);
      showToast(`Salvat: ${d.exported.file_name}`);
      revealPath(d.exported.file_path);
    } catch (err) {
      showToast(err.message);
    } finally {
      btn.disabled = false;
      if (lblSpan) lblSpan.textContent = "Salvează Mix Custom";
      else btn.textContent = "Salvează Mix Custom";
    }
  };

  // Search Quick Chips & Duration Filter Tabs
  document.querySelectorAll("#searchSubbar .sq-chip").forEach((chip) => {
    chip.onclick = () => {
      const term = chip.dataset.qterm || chip.textContent.trim();
      $("urlInput").value = term;
      updatePlatformBadge(term);
      handleAnalyze(term);
    };
  });
  document.querySelectorAll("#searchTypeTabs .smt-btn").forEach((btn) => {
    btn.onclick = () => {
      state.searchTypeFilter = btn.dataset.stype || "all";
      document.querySelectorAll("#searchTypeTabs .smt-btn").forEach((b) => b.classList.toggle("active", b === btn));
      if (state.lastSearchPayload) renderSearchView(state.lastSearchPayload);
    };
  });

  // Queue Filter Pills, Library View Modes & Category Filters
  document.querySelectorAll("#dlFilterPills .dl-fp").forEach((btn) => {
    btn.onclick = () => {
      state.dlFilter = btn.dataset.dlfilter || btn.dataset.dlf || "all";
      document.querySelectorAll("#dlFilterPills .dl-fp").forEach((b) => b.classList.toggle("active", b === btn));
      renderQueue();
    };
  });
  if ($("libViewGrid")) {
    $("libViewGrid").onclick = () => {
      state.libViewMode = "grid";
      $("libViewGrid").classList.add("active");
      $("libViewList")?.classList.remove("active");
      renderHistoryList();
    };
  }
  if ($("libViewList")) {
    $("libViewList").onclick = () => {
      state.libViewMode = "list";
      $("libViewList").classList.add("active");
      $("libViewGrid")?.classList.remove("active");
      renderHistoryList();
    };
  }
  document.querySelectorAll("#libCatChips .lib-cat-btn").forEach((btn) => {
    btn.onclick = () => {
      state.libCatFilter = btn.dataset.libcat || "all";
      document.querySelectorAll("#libCatChips .lib-cat-btn").forEach((b) => b.classList.toggle("active", b === btn));
      renderHistoryList();
    };
  });
  if ($("btnScanLibrary")) {
    $("btnScanLibrary").onclick = async () => {
      showToast("Se scanează folderul de descărcări...");
      await loadHistory(true);
      loadPlayerLibrary(false);
      showToast(`Bibliotecă sincronizată (${state.history.length} fișiere).`);
    };
  }
  if ($("btnLibOpenFolder")) {
    $("btnLibOpenFolder").onclick = () => { if (state.outputDir) revealPath(state.outputDir); };
  }

  // Queue & Library
  $("libSearchInput").oninput = renderHistoryList;
  if ($("btnCancelAllJobs")) {
    $("btnCancelAllJobs").onclick = async () => {
      const res = await fetch("/api/jobs/cancel-all", { method: "POST" });
      const d = await res.json();
      showToast(`Anulate: ${d.cancelled || 0} descărcări.`);
      renderQueue();
    };
  }
  if ($("btnRetryFailedJobs")) {
    $("btnRetryFailedJobs").onclick = async () => {
      const res = await fetch("/api/jobs/retry-failed", { method: "POST" });
      const d = await res.json();
      if (d.jobs && d.jobs.length) {
        for (const [jid, j] of Array.from(state.jobs.entries())) {
          if (j.status === "error" || j.status === "cancelled") state.jobs.delete(jid);
        }
        d.jobs.forEach((j) => state.jobs.set(j.id, j));
        renderQueue();
        showToast(`Repornite: ${d.jobs.length} descărcări.`);
      }
    };
  }
  if ($("setMaxConcurrent")) {
    $("setMaxConcurrent").onchange = async () => {
      state.maxConcurrent = Number($("setMaxConcurrent").value || 2);
      await fetch("/api/settings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ max_concurrent: state.maxConcurrent }),
      });
      showToast(`Descărcări simultane: ${state.maxConcurrent} în paralel.`);
    };
  }
  const syncSkipSetting = async (checked) => {
    state.skipExisting = checked;
    if ($("setSkipExisting")) $("setSkipExisting").checked = checked;
    if ($("chkColSkipExisting")) $("chkColSkipExisting").checked = checked;
    await fetch("/api/settings", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ skip_existing: checked }),
    });
  };
  if ($("setSkipExisting")) $("setSkipExisting").onchange = () => syncSkipSetting($("setSkipExisting").checked);
  if ($("chkColSkipExisting")) $("chkColSkipExisting").onchange = () => syncSkipSetting($("chkColSkipExisting").checked);

  $("btnClearFinished").onclick = async () => {
    await fetch("/api/jobs", { method: "DELETE" });
    for (const [id, j] of state.jobs.entries()) {
      if (["completed", "error", "cancelled"].includes(j.status)) state.jobs.delete(id);
    }
    renderQueue();
  };
  $("btnClearHistory").onclick = async () => {
    await fetch("/api/history", { method: "DELETE" });
    state.history = [];
    renderHistoryList();
    $("navLibCount").hidden = true;
  };

  $("btnChangeFolder").onclick = async () => {
    const res = await fetch("/api/pick-folder", { method: "POST" });
    const d = await res.json();
    if (d.chosen) {
      state.outputDir = d.chosen;
      syncFolderDisplays(d.chosen);
      loadHistory(true);
      loadPlayerLibrary(false);
    }
  };
  $("btnOpenFolder").onclick = () => { if (state.outputDir) revealPath(state.outputDir); };
});


/* ==================== EXPLORE & TOP TRENDING (SPOTIFY + YOUTUBE) ==================== */
let _exploreCatalogLoaded = false;
let _exploreCoverEnrichToken = 0;

async function ensureExploreInitialized() {
  if (!_exploreCatalogLoaded) {
    _exploreCatalogLoaded = true;
    try {
      const r = await fetch("/api/explore/catalog");
      const d = await r.json();
      state.exploreCatalog = d.charts || [];
    } catch (_) {
      state.exploreCatalog = [];
    }
    renderExploreShelf();
  }
  if (!state.exploreCurrentChart || state.exploreCurrentChart.id !== state.exploreChartId) {
    loadExploreChart(state.exploreChartId, false);
  }
}

function setExplorePlatform(plat) {
  state.explorePlatform = plat;
  if ($("expPlatSwitcher")) $("expPlatSwitcher").dataset.plat = plat;
  if ($("btnExpSpotify")) $("btnExpSpotify").classList.toggle("active", plat === "spotify");
  if ($("btnExpYoutube")) $("btnExpYoutube").classList.toggle("active", plat === "youtube");
  applyReactiveTheme("explore");
  renderExploreShelf();

  const matching = state.exploreCatalog.filter((c) => c.platform === plat);
  if (matching.length && (!state.exploreCurrentChart || state.exploreCurrentChart.platform !== plat)) {
    loadExploreChart(matching[0].id, false);
  }
}

function renderExploreShelf() {
  const shelf = $("expChartsShelf");
  if (!shelf) return;
  shelf.innerHTML = "";
  const list = state.exploreCatalog.filter((c) => c.platform === state.explorePlatform);
  for (const ch of list) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `exp-chart-card ${ch.id === state.exploreChartId ? "active" : ""}`;
    btn.innerHTML = `
      <span class="exp-cc-badge">${ch.badge || "TOP"}</span>
      <div class="exp-cc-title"></div>
      <div class="exp-cc-sub"></div>
    `;
    btn.querySelector(".exp-cc-title").textContent = ch.title;
    btn.querySelector(".exp-cc-sub").textContent = ch.subtitle;
    btn.onclick = () => loadExploreChart(ch.id, false);
    shelf.appendChild(btn);
  }
}

async function loadExploreChart(chartId, forceRefresh = false) {
  state.exploreChartId = chartId;
  renderExploreShelf();

  if ($("expRefreshIco")) $("expRefreshIco").classList.add("spin-slow");
  if ($("expLoadingBox")) $("expLoadingBox").hidden = false;
  if ($("expLoadedWrap")) $("expLoadedWrap").hidden = true;
  const metaSpec = state.exploreCatalog.find((c) => c.id === chartId);
  if ($("expLoadingTitle")) {
    $("expLoadingTitle").textContent = `Se încarcă ${metaSpec ? metaSpec.title : "clasamentul"}...`;
  }

  try {
    const qs = forceRefresh ? "?refresh=true" : "";
    const r = await fetch(`/api/explore/chart/${encodeURIComponent(chartId)}${qs}`);
    const d = await r.json();
    if (!r.ok) throw new Error(d.detail || "Nu s-a putut încărca topul.");
    state.exploreCurrentChart = d;
    if ($("expFilterInput")) $("expFilterInput").value = "";
    renderExploreChartContent();
    if (d.platform === "spotify" && d.tracks && d.tracks.length > 20) {
      enrichExploreSpotifyCovers(d);
    }
  } catch (err) {
    showToast(err.message || "Eroare la încărcarea topului.");
  } finally {
    if ($("expRefreshIco")) $("expRefreshIco").classList.remove("spin-slow");
    if ($("expLoadingBox")) $("expLoadingBox").hidden = true;
    if ($("expLoadedWrap")) $("expLoadedWrap").hidden = false;
  }
}

async function enrichExploreSpotifyCovers(chartObj) {
  const tok = ++_exploreCoverEnrichToken;
  const pending = (chartObj.tracks || []).filter((t) => !t.cover_enriched && t.id && t.id.length === 22);
  if (!pending.length) return;

  for (let i = 0; i < pending.length; i += 22) {
    if (tok !== _exploreCoverEnrichToken || state.exploreCurrentChart !== chartObj) return;
    const slice = pending.slice(i, i + 22);
    try {
      const r = await fetch("/api/playlist/enrich-covers", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ platform: "spotify", track_ids: slice.map((t) => t.id) }),
      });
      if (!r.ok) continue;
      const d = await r.json();
      const covers = d.covers || {};
      if (tok !== _exploreCoverEnrichToken || state.exploreCurrentChart !== chartObj) return;
      for (const tr of slice) {
        if (covers[tr.id]) {
          tr.thumbnail = covers[tr.id];
          tr.cover_enriched = true;
          const img = document.querySelector(`#viewExplore img[data-exptrid="${CSS.escape(tr.id)}"]`);
          if (img) img.src = resolveCoverSrc(covers[tr.id]);
        }
      }
    } catch (_) {}
  }
}

function makeExploreTrackKey(tr) {
  return `${tr.platform || "sp"}:${tr.id || tr.source_url}`;
}

function renderExploreChartContent() {
  const ch = state.exploreCurrentChart;
  if (!ch) return;

  const isYt = ch.platform === "youtube";
  $("expHeroEyebrow").textContent = isYt ? "YOUTUBE TRENDING & CHARTS • LIVE" : "SPOTIFY OFFICIAL CHARTS • LIVE";
  $("expHeroTitle").textContent = ch.title || "Top Trending";
  $("expHeroSub").textContent = ch.subtitle || "";
  $("expHeroImg").src = resolveCoverSrc(ch.cover || (ch.tracks && ch.tracks[0] ? ch.tracks[0].thumbnail : ""));
  const stEl = $("expHeroSticker");
  if (stEl) {
    stEl.textContent = ch.badge || "TOP";
  }

  const q = ($("expFilterInput") ? $("expFilterInput").value : "").trim().toLowerCase();
  const allTracks = ch.tracks || [];
  const filtered = q
    ? allTracks.filter((t) => `${t.title} ${t.artist}`.toLowerCase().includes(q))
    : allTracks;

  $("expCountBadge").textContent = `${filtered.length} piese`;

  const podium = $("expPodiumGrid");
  const list = $("expTracksList");
  podium.innerHTML = "";
  list.innerHTML = "";

  if (!filtered.length) {
    podium.hidden = true;
    list.innerHTML = `<div class="empty-box">Nicio piesă găsită pentru filtrul introdus.</div>`;
    return;
  }

  const showPodium = !q && filtered.length >= 3;
  podium.hidden = !showPodium;
  const medals = ["#1", "#2", "#3"];

  if (showPodium) {
    filtered.slice(0, 3).forEach((tr, idx) => {
      const masterIdx = allTracks.indexOf(tr);
      const isPlaying = state.explorePlayingTrackKey === makeExploreTrackKey(tr);
      const card = document.createElement("div");
      card.className = `exp-podium-card rank-${idx + 1} ${isPlaying ? "playing" : ""}`;
      card.innerHTML = `
        <div class="exp-pod-top">
          <div class="exp-pod-art">
            <img class="exp-pod-cov" data-exptrid="${tr.id || ""}" src="${resolveCoverSrc(tr.thumbnail)}" alt="" loading="lazy" />
            <span class="exp-pod-medal">${medals[idx]}</span>
          </div>
          <div class="exp-pod-info">
            <div class="exp-pod-title"></div>
            <div class="exp-pod-artist"></div>
            <div class="exp-pod-spec">${tr.duration ? `${formatDuration(tr.duration)} • ` : ""}HI-RES STREAM</div>
          </div>
        </div>
        <div class="exp-pod-btns">
          <button type="button" class="pod-play accent-bg exp-btn-play">${SVG_PLAY_MINI}<span>Redă</span></button>
          <button type="button" class="pod-dl exp-btn-dl" title="Salvează direct">${SVG_DL_MINI}<span>Salvează</span></button>
          <button type="button" class="pod-dl exp-btn-st" title="Deschide în Convertor">${SVG_SLIDERS}</button>
        </div>
      `;
      card.querySelector(".exp-pod-title").textContent = tr.title;
      card.querySelector(".exp-pod-artist").textContent = tr.artist;
      const playBtn = card.querySelector(".exp-btn-play");
      const dlBtn = card.querySelector(".exp-btn-dl");
      const stBtn = card.querySelector(".exp-btn-st");

      playBtn.onclick = (e) => { e.stopPropagation(); playExploreTrackAtIndex(masterIdx, playBtn); };
      dlBtn.onclick = (e) => { e.stopPropagation(); quickDownloadExploreTrack(tr, dlBtn); };
      stBtn.onclick = (e) => { e.stopPropagation(); sendExploreTrackToConverter(tr); };
      card.onclick = () => playExploreTrackAtIndex(masterIdx, playBtn);
      podium.appendChild(card);
    });
  }

  const tableRows = showPodium ? filtered.slice(3) : filtered;
  for (const tr of tableRows) {
    const masterIdx = allTracks.indexOf(tr);
    const isPlaying = state.explorePlayingTrackKey === makeExploreTrackKey(tr);
    const row = document.createElement("div");
    row.className = `exp-track-row ${isPlaying ? "playing" : ""}`;
    row.innerHTML = `
      <span class="exp-tr-rank">${isPlaying ? "▶" : String(tr.index).padStart(2, "0")}</span>
      <img class="exp-tr-cov" data-exptrid="${tr.id || ""}" src="${resolveCoverSrc(tr.thumbnail)}" alt="" loading="lazy" />
      <div class="exp-tr-meta">
        <div class="exp-tr-title"></div>
        <div class="exp-tr-artist"></div>
      </div>
      <div class="exp-tr-actions">
        <span class="exp-tr-dur">${tr.duration ? formatDuration(tr.duration) : ""}</span>
        <button type="button" class="chip-btn primary-soft exp-r-play" title="Redă instant">${SVG_PLAY_MINI}<span>Play</span></button>
        <button type="button" class="chip-btn exp-r-dl" title="Descarcă direct cu 1 click">${SVG_DL_MINI}<span>Salvează</span></button>
        <button type="button" class="icon-btn exp-r-st" title="Configurează în Convertor">${SVG_SLIDERS}</button>
      </div>
    `;
    row.querySelector(".exp-tr-title").textContent = tr.title;
    row.querySelector(".exp-tr-artist").textContent = tr.artist;
    const playBtn = row.querySelector(".exp-r-play");
    const dlBtn = row.querySelector(".exp-r-dl");
    const stBtn = row.querySelector(".exp-r-st");

    playBtn.onclick = (e) => { e.stopPropagation(); playExploreTrackAtIndex(masterIdx, playBtn); };
    dlBtn.onclick = (e) => { e.stopPropagation(); quickDownloadExploreTrack(tr, dlBtn); };
    stBtn.onclick = (e) => { e.stopPropagation(); sendExploreTrackToConverter(tr); };
    row.onclick = () => playExploreTrackAtIndex(masterIdx, playBtn);
    list.appendChild(row);
  }
}

function extractSpotifyTrackUri(tr) {
  if (!tr) return "";
  if (tr.uri && String(tr.uri).startsWith("spotify:track:")) return String(tr.uri);
  if (tr.id && /^[A-Za-z0-9]{22}$/.test(String(tr.id))) return `spotify:track:${tr.id}`;
  const m = String(tr.source_url || "").match(/open\.spotify\.com\/track\/([A-Za-z0-9]{22})/i);
  return m ? `spotify:track:${m[1]}` : "";
}

async function playExploreTrackAtIndex(idx, triggerBtn = null) {
  const ch = state.exploreCurrentChart;
  if (!ch || !ch.tracks || idx < 0 || idx >= ch.tracks.length) return;
  const tr = ch.tracks[idx];

  state.explorePlaybackQueue = [...ch.tracks];
  state.explorePlaybackIndex = idx;
  state.exploreQueueActive = true;
  state.explorePlayingTrackKey = makeExploreTrackKey(tr);
  if (state.activeView === "explore") renderExploreChartContent();
  if (window.AuraAchievements) window.AuraAchievements.track("explore_play");

  // If this is a Spotify Top Chart and user's Spotify account is connected -> play NATIVELY in Spotify (Soloist Lossless / Web SDK)!
  const isSpotifyChart = (tr.platform || ch.platform) === "spotify";
  const spConnected = typeof window.isSpotifyLiveConnected === "function" && window.isSpotifyLiveConnected();
  const firstUri = isSpotifyChart ? extractSpotifyTrackUri(tr) : "";
  if (isSpotifyChart && spConnected && firstUri && window.AuraSpotifyBridge && typeof window.AuraSpotifyBridge.playTracks === "function") {
    const queueUris = ch.tracks
      .slice(idx, idx + 50)
      .map(extractSpotifyTrackUri)
      .filter(Boolean);
    if (window.AuraFX && triggerBtn) window.AuraFX.play(triggerBtn, true);
    state.exploreQueueActive = false; // Spotify handles the full Top Chart queue natively!
    await window.AuraSpotifyBridge.playTracks(queueUris.length ? queueUris : [firstUri], {
      id: firstUri.split(":").pop(),
      uri: firstUri,
      title: tr.title,
      artist: tr.artist,
      album: tr.album || ch.title || "",
      cover: tr.thumbnail || "",
      duration: tr.duration || 0,
      source_url: tr.source_url || `https://open.spotify.com/track/${firstUri.split(":").pop()}`,
    });
    syncMiniPlayerVisibility();
    showToast(`▶ Redare directă în Spotify: ${tr.title}`);
    return;
  }

  await previewOnlineItemWithLiveFx(
    {
      platform: tr.platform || ch.platform,
      source_url: tr.source_url,
      title: tr.title,
      artist: tr.artist,
      duration: tr.duration || 0,
      preview_url: tr.preview_url || "",
      cover_square: tr.thumbnail,
      thumbnail: tr.thumbnail,
    },
    triggerBtn
  );

  // Fetch synced Karaoke lyrics in background so Player Lyrics tab works for Explore songs too!
  fetch(`/api/spotify/lyrics?${new URLSearchParams({ artist: tr.artist || "", title: tr.title || "", duration: String(tr.duration || 0) })}`)
    .then((r) => r.json())
    .then((ly) => {
      if (state.explorePlayingTrackKey === makeExploreTrackKey(tr) && (ly.synced || ly.plain)) {
        renderPlayerLyrics(ly.synced || "", ly.plain || "");
      }
    })
    .catch(() => {});
}

async function quickDownloadExploreTrack(tr, btnEl = null) {
  if (!tr) return;
  if (btnEl) burst(btnEl, 22);
  const fmt = state.audioFormat || "mp3";
  const qual = state.audioQuality || "320";

  try {
    const res = await fetch("/api/download", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        platform: tr.platform || "youtube",
        source_url: tr.source_url,
        mode: "audio",
        format: fmt,
        quality: qual,
        sample_rate: state.sampleRate || "auto",
        channels: state.channels || "2",
        embed_metadata: true,
        square_cover: true,
        embed_lyrics: true,
        metadata: {
          title: tr.title,
          artist: tr.artist,
          album: tr.album || "",
          track_number: String(tr.index || 1),
          duration: tr.duration || 0,
          thumbnail: tr.thumbnail || "",
          cover_square: tr.thumbnail || "",
          cover_wide: tr.thumbnail || "",
          source_url: tr.source_url,
        },
      }),
    });
    const d = await res.json();
    if (!res.ok) throw new Error(d.detail || "Eroare la pornirea descărcării.");
    if (d.job) {
      state.jobs.set(d.job.id, d.job);
      renderQueue();
      showToast(`Se descarcă: ${tr.artist} — ${tr.title} (${fmt.toUpperCase()} • ${qual})`);
      if (window.AuraAchievements) window.AuraAchievements.track("explore_download");
    }
  } catch (err) {
    showError(err.message);
  }
}

function sendExploreTrackToConverter(tr) {
  if (!tr || !tr.source_url) return;
  $("urlInput").value = tr.source_url;
  updatePlatformBadge(tr.source_url);
  handleAnalyze(tr.source_url);
}

async function downloadExploreTopBatch(limit = 10) {
  const ch = state.exploreCurrentChart;
  if (!ch || !ch.tracks || !ch.tracks.length) return;
  burst($("btnExpDownloadTop10"), 30);
  const fmt = state.audioFormat || "mp3";
  const qual = state.audioQuality || "320";
  const slice = ch.tracks.slice(0, limit);

  const items = slice.map((tr) => ({
    platform: tr.platform || ch.platform,
    source_url: tr.source_url,
    mode: "audio",
    format: fmt,
    quality: qual,
    is_collection_item: true,
    embed_metadata: true,
    square_cover: true,
    embed_lyrics: true,
    metadata: {
      title: tr.title,
      artist: tr.artist,
      album: ch.title,
      collection_name: ch.title,
      track_number: String(tr.index || 1),
      duration: tr.duration || 0,
      thumbnail: tr.thumbnail || ch.cover || "",
      cover_square: tr.thumbnail || ch.cover || "",
      cover_wide: tr.thumbnail || ch.cover || "",
      source_url: tr.source_url,
    },
  }));

  try {
    const res = await fetch("/api/download-batch", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ items }),
    });
    const d = await res.json();
    if (!res.ok) throw new Error(d.detail || "Eroare la descărcarea topului.");
    if (d.jobs) {
      d.jobs.forEach((j) => state.jobs.set(j.id, j));
      renderQueue();
      showToast(`Pornit: Top ${slice.length} din «${ch.title}» (${fmt.toUpperCase()})!`);
      if (window.AuraAchievements) window.AuraAchievements.track("explore_download");
      switchView("queue");
    }
  } catch (err) {
    showError(err.message);
  }
}

function openExploreChartInStudio() {
  const ch = state.exploreCurrentChart;
  if (!ch || !ch.tracks || !ch.tracks.length) return;
  const colObj = {
    platform: ch.platform,
    content_type: "playlist",
    id: ch.id,
    source_url: ch.source_url || "",
    title: ch.title,
    artist: ch.platform === "youtube" ? "YouTube Charts" : "Spotify Charts",
    thumbnail: ch.cover || ch.tracks[0].thumbnail || "",
    duration: ch.tracks.reduce((acc, t) => acc + (t.duration || 0), 0),
    tracks: ch.tracks.map((t, i) => ({
      ...t,
      index: i + 1,
    })),
  };
  switchView("studio");
  renderCollectionLeft(colObj);
}

function initExploreViewEvents() {
  if ($("btnExpSpotify")) $("btnExpSpotify").onclick = () => setExplorePlatform("spotify");
  if ($("btnExpYoutube")) $("btnExpYoutube").onclick = () => setExplorePlatform("youtube");
  if ($("btnExpRefresh")) $("btnExpRefresh").onclick = () => loadExploreChart(state.exploreChartId, true);
  if ($("expFilterInput")) $("expFilterInput").oninput = () => renderExploreChartContent();
  if ($("btnExpPlayAll")) $("btnExpPlayAll").onclick = () => playExploreTrackAtIndex(0, $("btnExpPlayAll"));
  if ($("btnExpDownloadTop10")) $("btnExpDownloadTop10").onclick = () => downloadExploreTopBatch(10);
  if ($("btnExpOpenInStudio")) $("btnExpOpenInStudio").onclick = () => openExploreChartInStudio();
}
