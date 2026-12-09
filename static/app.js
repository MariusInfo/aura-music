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
  { id: "64", label: "64 kbps", shortLabel: "64k", sub: "Minim", bars: 2, tier: "Economie Date", kbps: 64 },
  { id: "96", label: "96 kbps", shortLabel: "96k", sub: "Compact", bars: 4, tier: "Compact Mobil", kbps: 96 },
  { id: "128", label: "128 kbps", shortLabel: "128k", sub: "Standard", bars: 6, tier: "Calitate Standard", kbps: 128 },
  { id: "160", label: "160 kbps", shortLabel: "160k", sub: "Mediu+", bars: 7, tier: "Calitate Bună", kbps: 160 },
  { id: "192", label: "192 kbps", shortLabel: "192k", sub: "Claritate HD", bars: 9, tier: "Claritate Înaltă", kbps: 192 },
  { id: "256", label: "256 kbps", shortLabel: "256k", sub: "Hi-Fi", bars: 11, tier: "Fidelitate Hi-Fi", kbps: 256 },
  { id: "320", label: "320 kbps", shortLabel: "320 kbps", sub: "Maxim CBR", bars: 12, tier: "Maxim Studio CBR", kbps: 320 },
  { id: "V0", label: "V0 VBR", shortLabel: "V0 VBR", sub: "~245 kbps", bars: 10, tier: "Audiofil Variabil", kbps: 245 },
];

const LOSSLESS_DEPTHS = [
  { id: "16bit", label: "16-bit CD", sub: "44.1 kHz", bars: 11, tier: "Lossless CD", kbps: 900 },
  { id: "24bit", label: "24-bit Hi-Res", sub: "48 kHz Master", bars: 12, tier: "Studio Master", kbps: 1450 },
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
const SVG_SPECTRUM = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M2 10v3"/><path d="M6 6v11"/><path d="M10 3v18"/><path d="M14 8v7"/><path d="M18 5v13"/><path d="M22 10v3"/></svg>`;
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
  queuePaused: false,
  libViewMode: "list",
  libCatFilter: "all",
  libSortMode: "recent",
  libSelectedKey: "",
  libFilteredItems: [],

  // Dedicated Studio Efecte
  fxTracks: [],
  activeFxIndex: -1,
  fxDspEnabled: true,
  fxABOriginal: false,
  fxBypass: false,
  fxDraft: cloneFx(FX_PRESETS.none),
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
  stemSourceMeta: null,
  stemMode: "2stems",
  activeStemJobId: null,
  stemMixerJob: null,
  stemAudios: [],
  stemPlaying: false,
  stemLastProg: 0,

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

  targetColor1: [16, 185, 129],
  targetColor2: [52, 211, 153],
  curColor1: [16, 185, 129],
  curColor2: [52, 211, 153],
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
    if (typeof stopStemMeterLoop === "function") stopStemMeterLoop();
  }

  // If user stopped or started playback in another engine, clear any active studio preview loader
  if (activeEngine !== "playerAudio") {
    state.previewingStudioMedia = false;
    state.spotifyDspActive = false;
    if (typeof finishPreviewLoader === "function") finishPreviewLoader(false);
    $("btnDlFxLivePreview").classList.remove("playing");
    $("dlPreviewBtnText").textContent = "Preview";
  }
  if (activeEngine !== "spotifySdk" && typeof window.pauseSpotifyLiveSdk === "function") {
    window.pauseSpotifyLiveSdk();
  }

  syncMiniPlayerVisibility();
}

const VIEW_LABELS = {
  studio: "Convertor",
  explore: "Explorează",
  player: "Player",
  spotify: "Spotify",
  youtube: "YouTube",
  fx: "Efecte Audio",
  stems: "Separare Voce",
  queue: "Descărcări",
  library: "Bibliotecă",
};

function closeAllPopovers() {
  if ($("userAccountPopover")) $("userAccountPopover").hidden = true;
  if ($("profilePopover")) $("profilePopover").hidden = true;
  if ($("audioPopover")) $("audioPopover").hidden = true;
  if ($("expRowMenu")) $("expRowMenu").hidden = true;
  if ($("libMorePopover")) $("libMorePopover").hidden = true;
  if ($("btnLibMoreMenu")) $("btnLibMoreMenu").setAttribute("aria-expanded", "false");
  if (window.AuraYouTubeLite && typeof window.AuraYouTubeLite.checkAirspace === "function") {
    window.AuraYouTubeLite.checkAirspace();
  }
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

  const ytBar = $("ytPlayerBar");
  const spBar = $("spPlayerBar");
  const stBar = $("studioPlayer");

  // ADAPTIVE BOTTOM BAR ON YOUTUBE TAB: Never show Spotify / Local bar over YouTube!
  if (state.activeView === "youtube") {
    if (spBar) spBar.hidden = true;
    if (stBar) stBar.hidden = true;

    const showYtBar = Boolean(
      window.AuraYouTubeLite &&
      typeof window.AuraYouTubeLite.shouldShowBottomBar === "function" &&
      window.AuraYouTubeLite.shouldShowBottomBar()
    );
    const prevYtHidden = ytBar ? ytBar.hidden : true;
    if (ytBar) ytBar.hidden = !showYtBar;

    document.body.classList.toggle("has-mini-player", showYtBar);
    document.body.classList.toggle("yt-bottom-hidden", !showYtBar);

    if (prevYtHidden !== !showYtBar && window.AuraYouTubeLite && typeof window.AuraYouTubeLite.syncBounds === "function") {
      requestAnimationFrame(() => window.AuraYouTubeLite.syncBounds(true));
      setTimeout(() => window.AuraYouTubeLite.syncBounds(true), 60);
    }
    return;
  }

  // DEDICATED PLAYER TAB: Hide global bottom bar so two players never overlap!
  if (state.activeView === "player") {
    if (ytBar) ytBar.hidden = true;
    if (spBar) spBar.hidden = true;
    if (stBar) stBar.hidden = true;
    document.body.classList.remove("yt-bottom-hidden");
    document.body.classList.toggle("has-mini-player", false);
    return;
  }

  // Non-YouTube / Non-Player tabs: hide YouTube Control Bar and restore Spotify / Local Music Player bar
  if (ytBar) ytBar.hidden = true;
  document.body.classList.remove("yt-bottom-hidden");

  const spConnected = typeof window.isSpotifyLiveConnected === "function" && window.isSpotifyLiveConnected();
  const spPlaying = typeof window.isSpotifyLivePlaying === "function" && window.isSpotifyLivePlaying();
  const spHasTrack = typeof window.hasActiveSpotifyTrack === "function" && window.hasActiveSpotifyTrack();
  const useSpBar =
    spConnected &&
    !playerBusy &&
    (state.activeView === "spotify" || spPlaying || (spHasTrack && !state.hasLoadedPlayerTrack));

  if (spBar) spBar.hidden = !useSpBar;
  if (stBar) stBar.hidden = useSpBar;
  document.body.classList.toggle("has-mini-player", true);
}
window.syncMiniPlayerVisibility = syncMiniPlayerVisibility;

function updateGlobalSearchContext(viewName = state.activeView) {
  const isYt = viewName === "youtube";
  const isSp = viewName === "spotify";
  const isLib = viewName === "library";
  document.body.classList.toggle("yt-tab-active", isYt);
  if ($("tbNormalBreadcrumb")) $("tbNormalBreadcrumb").hidden = isYt;
  if ($("ytTitlebarNav")) $("ytTitlebarNav").hidden = !isYt;
  if ($("ytTitlebarActions")) $("ytTitlebarActions").hidden = !isYt;
  const gInp = $("globalSearchInput");
  if (gInp) {
    gInp.placeholder = isYt
      ? "Caută pe YouTube... (Enter) sau Ctrl+K pentru aplicație"
      : isSp
        ? "Caută pe Spotify (melodii, artiști, albume)... (Enter) sau Ctrl+K"
        : isLib
          ? "Filtrează biblioteca (titlu, artist, format)... sau Ctrl+K"
          : "Caută melodii, YouTube, Spotify, fișiere sau comenzi... (Ctrl+K)";
  }
}

function switchView(viewName) {
  if (viewName === "search") {
    if (typeof window.openUnifiedSearchOverlay === "function") {
      window.openUnifiedSearchOverlay({ tab: "multi" });
    }
    return;
  }
  const prevView = state.activeView;
  state.activeView = viewName;
  const allViews = ["studio", "explore", "player", "spotify", "youtube", "fx", "stems", "queue", "library"];
  for (const v of allViews) {
    const pane = v === "youtube" ? ($("youtubeView") || $("viewYoutube")) : $(`view${v.charAt(0).toUpperCase() + v.slice(1)}`);
    const btn = $(`nav${v.charAt(0).toUpperCase() + v.slice(1)}`);
    if (pane) {
      pane.hidden = v !== viewName;
    }
    if (btn) btn.classList.toggle("active", v === viewName);
  }

  if ($("topBreadcrumb")) {
    $("topBreadcrumb").textContent = VIEW_LABELS[viewName] || "NOXTRIX";
  }

  updateGlobalSearchContext(viewName);
  closeAllPopovers();
  document.body.classList.toggle("studio-view-active", viewName === "studio");
  document.body.classList.toggle("explore-view-active", viewName === "explore");
  document.body.classList.toggle("player-view-active", viewName === "player");
  document.body.classList.toggle("spotify-live-active", viewName === "spotify");
  document.body.classList.toggle("fx-view-active", viewName === "fx");
  document.body.classList.toggle("stems-view-active", viewName === "stems");
  document.body.classList.toggle("queue-view-active", viewName === "queue");
  document.body.classList.toggle("library-view-active", viewName === "library");
  if (typeof window.syncAuroraLoopState === "function") window.syncAuroraLoopState();

  // Context-aware Omnibar: visible in Convertor only
  const showOmni = viewName === "studio";
  if ($("commandHeader")) $("commandHeader").hidden = !showOmni;
  if ($("convSubbar")) $("convSubbar").hidden = viewName !== "studio";

  applyReactiveTheme(viewName);
  syncMiniPlayerVisibility();
  if (window.AuraAchievements && viewName && viewName !== prevView) {
    window.AuraAchievements.track("view_visit", { view: viewName });
  }

  if (prevView === "youtube" && viewName !== "youtube" && window.AuraYouTubeLite) {
    window.AuraYouTubeLite.onLeaveTab();
  }

  if (viewName === "studio") requestAnimationFrame(drawConvTrimWaveform);
  if (viewName === "fx") {
    requestAnimationFrame(() => {
      drawFxWaveform();
      if (typeof drawFxParamEqCanvas === "function") drawFxParamEqCanvas();
    });
  }
  if (viewName === "stems") {
    requestAnimationFrame(() => {
      drawStemsWaveform();
      if (typeof drawAllStemMiniWaveforms === "function") drawAllStemMiniWaveforms();
    });
  }
  if (viewName === "player") {
    loadPlayerLibrary(false);
    requestAnimationFrame(() => drawMpWaveform());
  }
  if (viewName === "explore") ensureExploreInitialized();
  if (viewName === "library") renderHistoryList();
  if (viewName === "youtube") {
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
    if (window.AuraYouTubeLite) {
      window.AuraYouTubeLite.onEnterTab();
    }
  } else if (viewName === "spotify") {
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
window.switchView = switchView;
window.sendUrlToConvertor = function sendUrlToConvertor(rawUrl) {
  const clean = String(rawUrl || "").trim();
  if (!clean) return;
  switchView("studio");
  if ($("urlInput")) {
    $("urlInput").value = clean;
    updatePlatformBadge(clean);
  }
  handleAnalyze(clean);
};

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
  youtube: { c1: [16, 185, 129],  c2: [52, 211, 153] },  // YouTube Lite Obsidian/Emerald Default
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
  root.style.setProperty("--accent-rgb", `${c1[0]}, ${c1[1]}, ${c1[2]}`);
  root.style.setProperty("--accent", `rgb(${c1[0]}, ${c1[1]}, ${c1[2]})`);
  root.style.setProperty("--accent-2", `rgb(${c2[0]}, ${c2[1]}, ${c2[2]})`);
  const _lin = (v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  const _lum = 0.2126 * _lin(c1[0]) + 0.7152 * _lin(c1[1]) + 0.0722 * _lin(c1[2]);
  root.style.setProperty("--accent-ink", _lum > 0.52 ? "#050608" : "#ffffff");
  state.targetColor1 = [...c1];
  state.targetColor2 = [...c2];
  state.curColor1 = [...c1];
  state.curColor2 = [...c2];
  if (window.AuraYouTubeLite && typeof window.AuraYouTubeLite.onAuraThemeChanged === "function") {
    window.AuraYouTubeLite.onAuraThemeChanged();
  }
  if (state.activeView === "studio" && typeof drawConvTrimWaveform === "function") {
    requestAnimationFrame(drawConvTrimWaveform);
  }
  if (state.activeView === "player" && typeof drawMpWaveform === "function") {
    requestAnimationFrame(() => drawMpWaveform());
  }
  if (state.activeView === "fx") {
    requestAnimationFrame(() => {
      if (typeof drawFxWaveform === "function") drawFxWaveform();
      if (typeof drawFxParamEqCanvas === "function") drawFxParamEqCanvas();
    });
  }
  if (state.activeView === "stems") {
    requestAnimationFrame(() => {
      if (typeof drawStemsWaveform === "function") drawStemsWaveform();
      if (typeof drawAllStemMiniWaveforms === "function") drawAllStemMiniWaveforms();
    });
  }
}
window.setCssAccentPalette = setCssAccentPalette;

const DEFAULT_MONOLITH_ACCENT = { c1: [16, 185, 129], c2: [52, 211, 153] };

function applyReactiveTheme(viewName = state.activeView, platformOverride = null) {
  const v = viewName || "studio";
  document.body.dataset.view = v;

  let plat = platformOverride;
  if (!plat && v === "studio") {
    const typedPlat = detectPlatform($("urlInput") ? $("urlInput").value : "");
    if (PLATFORM_THEMES[typedPlat]) {
      plat = typedPlat;
    } else if (state.currentMedia && PLATFORM_THEMES[state.currentMedia.platform]) {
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

  // Obsidian Monolith: Single consistent active accent across all views (no 6-color rainbow!)
  setCssAccentPalette(DEFAULT_MONOLITH_ACCENT.c1, DEFAULT_MONOLITH_ACCENT.c2);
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
    return (
      !document.hidden &&
      !state.ecoRamMode &&
      state.activeView !== "spotify" &&
      state.activeView !== "youtube" &&
      !document.body.classList.contains("yt-eco-active")
    );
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
window.releaseParticlesCanvas = releaseParticlesCanvas;

function _ensureFxCanvasReady() {
  if (state.ecoRamMode || state.activeView === "youtube" || document.body.classList.contains("yt-eco-active") || !particleCanvas || !particleCtx) return false;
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
  if (state.ecoRamMode || state.activeView === "youtube" || document.body.classList.contains("yt-eco-active") || !particles.length) {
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
      const col = getComputedStyle(document.documentElement).getPropertyValue("--accent").trim() || "#6366f1";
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
        $("btnEcoRamTop").title = `Memorie activă NOXTRIX: ${d.ram_mb} MB (${d.process_count || 1} procese) — Click pentru comutare Eco RAM & eliberare memorie`;
      }
    }
  } catch (_) {}
};

window.toggleEcoRamMode = async function toggleEcoRamMode(forceVal = null) {
  const next = forceVal === null ? !state.ecoRamMode : Boolean(forceVal);
  state.ecoRamMode = next;
  document.body.classList.toggle("eco-ram-mode", next);
  try { localStorage.setItem("aura_eco_ram", next ? "1" : "0"); } catch (_) {}
  for (const btnId of ["btnSpEcoMode", "btnEcoRamTop", "btnUapEcoRam"]) {
    const btn = $(btnId);
    if (btn) {
      btn.classList.toggle("active", next);
    }
  }
  if ($("uapEcoStatus")) {
    $("uapEcoStatus").textContent = next ? "ACTIV" : "OPRIT";
    $("uapEcoStatus").classList.toggle("active", next);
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
    if (forceVal === null) showToast("Mod eficient RAM dezactivat — efectele vizuale au fost restaurate.");
  }
};

let _lastTaskbarStateKey = "";
window.notifyTaskbarPlaybackState = function notifyTaskbarPlaybackState(playing, title = "", artist = "") {
  const isPlay = Boolean(playing);
  const key = `${isPlay ? 1 : 0}|${title}|${artist}`;
  if (key === _lastTaskbarStateKey) return;
  _lastTaskbarStateKey = key;

  if ("mediaSession" in navigator && !window.AURA_NATIVE_SMTC_ACTIVE) {
    try {
      navigator.mediaSession.playbackState = isPlay ? "playing" : "paused";
      if (title && typeof MediaMetadata !== "undefined") {
        navigator.mediaSession.metadata = new MediaMetadata({
          title: String(title),
          artist: String(artist || "NOXTRIX"),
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
      if (state.ecoRamMode || state.activeView === "spotify" || state.activeView === "youtube") return;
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
window.AuraLocalAudioFocus = {
  isPlaying: () => {
    const a = $("audioElement");
    const v = $("mpVideoElement");
    return Boolean((a && a.src && !a.paused) || (v && v.src && !v.paused));
  },
  pause: () => {
    const a = $("audioElement");
    const v = $("mpVideoElement");
    if (a && !a.paused) a.pause();
    if (v && !v.paused) v.pause();
  },
  getVolume: () => (state.playerMuted ? 0 : Number(state.masterVolume || 0.85)),
  setDuckVolume: (vol) => {
    const clamped = Math.max(0, Math.min(2, Number(vol) || 0));
    state.masterVolume = clamped;
    state.playerMuted = clamped <= 0.004;
    if ($("playerVolume")) $("playerVolume").value = clamped;
    if ($("mpVolumeSlider")) $("mpVolumeSlider").value = clamped;
    applyPlayerAudioGain(false);
  },
};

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
  const miniCtx = miniCanvas ? miniCanvas.getContext("2d") : null;
  const bigCanvas = $("mpBigSpectrumCanvas");
  const bigCtx = bigCanvas ? bigCanvas.getContext("2d") : null;
  const audioEl = $("audioElement");
  let buf = null;

  function frame() {
    if (
      !document.hidden &&
      !state.ecoRamMode &&
      state.activeView !== "spotify" &&
      state.activeView !== "youtube" &&
      !document.body.classList.contains("yt-eco-active") &&
      audioEl &&
      !audioEl.paused &&
      playerDsp &&
      playerDsp.analyser
    ) {
      const bins = playerDsp.analyser.frequencyBinCount;
      if (!buf || buf.length !== bins) buf = new Uint8Array(bins);
      playerDsp.analyser.getByteFrequencyData(buf);

      // 1. Mini Docked Spectrum (strictly synced to live active theme var(--accent))
      if ($("studioPlayer") && !$("studioPlayer").hidden && miniCanvas && miniCtx) {
        miniCtx.clearRect(0, 0, miniCanvas.width, miniCanvas.height);
        const mBars = 13, mGap = 2.5;
        const mBw = (miniCanvas.width - mGap * (mBars - 1)) / mBars;
        const [cr, cg, cb] = (state.targetColor1 || state.curColor1 || [16, 185, 129]).map(Math.round);
        for (let i = 0; i < mBars; i++) {
          const v = buf[i * 2] / 255;
          const bh = Math.max(3, v * miniCanvas.height);
          miniCtx.fillStyle = `rgba(${cr}, ${cg}, ${cb}, ${0.42 + v * 0.58})`;
          miniCtx.beginPath();
          miniCtx.roundRect(i * (mBw + mGap), miniCanvas.height - bh, mBw, bh, 1.5);
          miniCtx.fill();
        }
      }

      // 2. Live subtle playhead reactivity on the Audiophile Waveform Scrubber
      if (state.activeView === "player" && state.playerActiveTab === "visual") {
        let energySum = 0;
        const sampleBins = Math.min(24, buf.length);
        for (let i = 0; i < sampleBins; i++) energySum += buf[i];
        const liveEnergy = sampleBins ? (energySum / (sampleBins * 255)) : 0;
        if (typeof drawMpWaveform === "function") {
          drawMpWaveform(liveEnergy);
        } else if (bigCanvas && bigCtx) {
          const rect = bigCanvas.getBoundingClientRect();
          if (rect.width > 20 && bigCanvas.width !== Math.round(rect.width)) {
            bigCanvas.width = Math.round(rect.width);
            bigCanvas.height = 46;
          }
          bigCtx.clearRect(0, 0, bigCanvas.width, bigCanvas.height);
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
      b.className = `fmt-btn ${state.audioFormat === f.id ? "active" : ""}`;
      b.title = `${f.label} (${f.tag}) — ${f.desc}`;
      b.innerHTML = `<span class="fmt-lbl">${f.label}</span>`;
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
        card.className = `mq-card mq-compact ${state.audioQuality === q.id ? "active" : ""}`;
        card.title = `${q.label} • ${q.sub} • ~${mb} MB`;
        card.innerHTML = `<span class="mq-val">${q.shortLabel || q.label}</span>`;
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
        card.title = `${q.label} • ${q.sub} • ~${mb} MB`;
        card.innerHTML = `<div class="mq-val"><span>${q.label}</span></div><div class="mq-sub">${q.sub} • ~${mb} MB</div>`;
        card.onclick = () => { state.audioQuality = q.id; persistUserChoices(); renderQualityController(); };
        qGrid.appendChild(card);
      }

      const sel = LOSSLESS_DEPTHS.find((x) => x.id === state.audioQuality) || LOSSLESS_DEPTHS[0];
      const kbps = curFmt.id === "wav" ? (sel.id === "24bit" ? 2304 : 1411) : sel.kbps;
      const estMb = (((kbps * 1000) / 8) * dur / (1024 * 1024)).toFixed(1);
      updateFidelityDisplay(sel.tier, `${curFmt.label} • ${sel.label}`, sel.bars, `~${estMb} MB`, "Lossless Studio + Cover HD");
    }
    updateLosslessSourceNotice(curFmt, media);
  } else {
    updateLosslessSourceNotice(null, media);
    const curFmt = VIDEO_FORMATS.find((f) => f.id === state.videoFormat) || VIDEO_FORMATS[0];
    $("formatDescHint").textContent = curFmt.desc;

    for (const f of VIDEO_FORMATS) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = `fmt-btn ${state.videoFormat === f.id ? "active" : ""}`;
      b.title = `${f.label} (${f.tag}) — ${f.desc}`;
      b.innerHTML = `<span class="fmt-lbl">${f.label}</span>`;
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

      card.title = `${r.label} • ${subText}`;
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

function updateLosslessSourceNotice(curFmt, media) {
  const box = $("losslessSourceNotice");
  if (!box) return;
  if (state.mode !== "audio" || !curFmt || curFmt.lossy) {
    box.hidden = true;
    return;
  }
  const titleEl = $("losslessSourceNoticeTitle");
  const textEl = $("losslessSourceNoticeText");
  const fmtLabel = curFmt.label || "FLAC";
  const inStandby = Boolean($("standbyStage") && !$("standbyStage").hidden);
  const activeMedia = inStandby ? null : media;

  if (activeMedia && activeMedia.platform === "local") {
    const rawPath = String(activeMedia.local_path || activeMedia.source_url || activeMedia.id || "");
    const extMatch = rawPath.match(/\.([a-z0-9]+)$/i);
    const extLow = extMatch ? extMatch[1].toLowerCase() : "";
    const losslessExts = new Set(["flac", "wav", "aiff", "aif", "alac", "wv", "ape", "tta", "tak"]);
    if (losslessExts.has(extLow)) {
      box.hidden = true;
      return;
    }
    const extUp = extLow ? extLow.toUpperCase() : "LOSSY";
    box.hidden = false;
    if (titleEl) titleEl.textContent = `Fișier local lossy (${extUp}) — nu devine True Lossless`;
    if (textEl) {
      textEl.textContent =
        `Conversia din ${extUp} în ${fmtLabel} nu poate recrea frecvențele pierdute anterior, dar păstrează semnalul fără o a doua compresie lossy (fișierul va ocupa mai mult spațiu).`;
    }
    return;
  }

  box.hidden = false;
  if (activeMedia) {
    const plat = String(activeMedia.platform || "").toLowerCase();
    const platMap = {
      spotify: "Spotify → YouTube",
      deezer: "Deezer → YouTube",
      apple_music: "Apple Music → YouTube",
      youtube: "YouTube",
      soundcloud: "SoundCloud",
      tiktok: "TikTok",
      instagram: "Instagram",
    };
    const srcName = platMap[plat] || plat.toUpperCase() || "Online";
    if (titleEl) titleEl.textContent = `Sursă online lossy (${srcName}) — arhivare ${fmtLabel}`;
    if (textEl) {
      textEl.textContent =
        `Stream-ul online este lossy (Opus/AAC ~128–160 kbps, cutoff ~20 kHz), deci nu devine True Lossless real. ${fmtLabel} păstrează exact stream-ul fără pierderi suplimentare, dar ocupă de 5–10× mai mult spațiu.`;
    }
  } else {
    if (titleEl) titleEl.textContent = `Notă calitate pentru ${fmtLabel} pe surse online`;
    if (textEl) {
      textEl.textContent =
        `YouTube / Spotify oferă stream lossy (~160 kbps Opus, cutoff ~20 kHz): ${fmtLabel} evită o a doua compresie, dar nu devine True Lossless. Pentru True Lossless real, încarcă un fișier local WAV / FLAC / AIFF.`;
    }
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
    $("ctaMainLabel").textContent = `${verb} în ${specText}${fxTag}`;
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
      state.lastSearchResults = payload.results || [];
      if (typeof window.openUnifiedSearchOverlay === "function") {
        window.openUnifiedSearchOverlay({
          tab: "multi",
          query,
          preloadedResults: payload.results || [],
        });
      }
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
  if ($("btnConvHeaderReset")) $("btnConvHeaderReset").hidden = stageMode === "empty";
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
  renderQualityController();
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
  const accentColor = getComputedStyle(document.documentElement).getPropertyValue("--accent").trim() || "#10b981";
  const gap = 2;
  const bw = Math.max(2, (w - (samples.length - 1) * gap) / samples.length);
  samples.forEach((amp, i) => {
    const ratio = i / samples.length;
    const bh = Math.max(5, amp * (h - 14));
    ctx.fillStyle = ratio >= state.convTrimA && ratio <= state.convTrimB ? accentColor : "rgba(148, 163, 184, 0.18)";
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
  $("dlPreviewBtnText").textContent = "Preview";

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
  if ($("btnAnalyzeLocalLossless")) {
    $("btnAnalyzeLocalLossless").hidden = media.platform !== "local";
    if (media.platform === "local") {
      $("btnAnalyzeLocalLossless").onclick = () => {
        if (window.AuraLosslessAnalyzer) {
          window.AuraLosslessAnalyzer.analyzePath(media.local_path || media.source_url, media.title || media.id);
        }
      };
    }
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

  const srcTag = mediaObj.platform === "spotify" ? "Spotify • DSP" : "Preview";
  const fxName = useDlFx ? (describeFxShort(state.dlFx) || "FX LIVE") : (activeProf.pill || activeProf.title || "HI-RES DSP");
  state.livePlayingMeta = {
    active: true,
    source: mediaObj.platform === "spotify" ? "Spotify" : "Preview",
    title: mediaObj.title || "Melodie",
    artist: mediaObj.artist || "",
  };
  syncPlaybackProfileUI();

  const artistLabel = `${mediaObj.artist || "NOXTRIX"} • ${srcTag}`;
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
      if ($("dlPreviewBtnText")) $("dlPreviewBtnText").textContent = "Preview";
      showToast("Nu s-a putut încărca stream-ul audio prin procesorul DSP.");
    }
  };

  await playInDockedAndMainPlayer({
    token: myToken,
    streamUrl: streamSrc,
    title: mediaObj.title || "Preview Live",
    artist: "Se încarcă stream-ul audio...",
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
    if ($("ijsAnalyzeLosslessBtn")) {
      const canAnalyze = Boolean(job.file_path) && job.mode !== "video";
      $("ijsAnalyzeLosslessBtn").hidden = !canAnalyze;
      $("ijsAnalyzeLosslessBtn").onclick = () => {
        if (window.AuraLosslessAnalyzer && job.file_path) {
          window.AuraLosslessAnalyzer.analyzePath(job.file_path, job.title || job.file_name);
        }
      };
    }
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

async function pauseDownloadJob(jobId) {
  const res = await fetch(`/api/jobs/${jobId}/pause`, { method: "POST" });
  const d = await res.json().catch(() => ({}));
  if (res.ok && d.job) {
    state.jobs.set(d.job.id, d.job);
    renderQueue();
  }
}

async function resumeDownloadJob(jobId) {
  const res = await fetch(`/api/jobs/${jobId}/resume`, { method: "POST" });
  const d = await res.json().catch(() => ({}));
  if (res.ok && d.job) {
    state.jobs.set(d.job.id, d.job);
    renderQueue();
  }
}

async function removeDownloadJob(jobId) {
  await fetch(`/api/jobs/${jobId}`, { method: "DELETE" }).catch(() => {});
  state.jobs.delete(jobId);
  renderQueue();
}

async function openQueueAddLinkAction() {
  let clipUrl = "";
  try {
    if (navigator.clipboard && navigator.clipboard.readText) {
      const txt = (await navigator.clipboard.readText() || "").trim();
      if (/^https?:\/\//i.test(txt)) clipUrl = txt;
    }
  } catch (_) {}
  switchView("studio");
  const inp = $("urlInput");
  if (clipUrl && inp) {
    inp.value = clipUrl;
    if (typeof updatePlatformBadge === "function") updatePlatformBadge(clipUrl);
    if (typeof handleAnalyze === "function") handleAnalyze(clipUrl);
    showToast("Link preluat automat din clipboard în Convertor.");
  } else if (inp) {
    setTimeout(() => { inp.focus(); inp.select(); }, 60);
    showToast("Lipește un link în Convertor pentru a-l adăuga în coadă.");
  }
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
  } else if (msg.type === "native_media_command" && msg.action) {
    if (typeof window.handleNativeMediaCommand === "function") {
      window.handleNativeMediaCommand(msg.action, msg.value, msg.origin || "native");
    } else {
      handleGlobalMediaCommand(msg.action);
    }
  } else if (msg.type === "miniplayer_cmd" && msg.action) {
    if (typeof window.handleMiniPlayerCommand === "function") {
      window.handleMiniPlayerCommand(msg.action, msg.value);
    }
  } else if (msg.type === "window_state") {
    applyWindowMaximizedUI(Boolean(msg.maximized), Boolean(msg.fullscreen));
  } else if (msg.type === "achievements_update") {
    if (window.AuraAchievements) window.AuraAchievements.onWsUpdate(msg);
  } else if (msg.type === "youtube_status" && msg.status) {
    if (window.AuraYouTubeLite) window.AuraYouTubeLite.onWsStatus(msg.status);
  } else if (msg.type === "youtube_overlay_state") {
    if (window.AuraYouTubeLite && typeof window.AuraYouTubeLite.onWsOverlayState === "function") {
      window.AuraYouTubeLite.onWsOverlayState(msg);
    }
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
  if (window.AuraYouTubeLite) {
    window.AuraYouTubeLite.syncBounds(true);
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
      ? "NOXTRIX Web"
      : `NOXTRIX v${info.current_version}`;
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
      showToast(`Se descarcă NOXTRIX v${d.latest_version}...`);
    }
  } catch (_) {
    showToast("Eroare la pornirea actualizării.");
  }
}

function formatQueueSourcePill(j) {
  const platMap = {
    youtube: "YouTube",
    spotify: "Spotify",
    soundcloud: "SoundCloud",
    tiktok: "TikTok",
    instagram: "Instagram",
    apple_music: "Apple Music",
    deezer: "Deezer",
    bandcamp: "Bandcamp",
    local: "Convertor",
    fx: "Efecte Audio",
    stems: "Separare Voce",
  };
  const src = platMap[String(j.platform || "").toLowerCase()] || "Convertor";
  const fmt = String(j.format || (j.mode === "video" ? "MP4" : "MP3")).toUpperCase();
  const q = String(j.quality || "").trim();
  let qLabel = "";
  if (fmt === "FLAC") {
    qLabel = q === "24bit" ? "24-bit Lossless" : "Lossless";
  } else if (fmt === "WAV") {
    qLabel = q === "24bit" ? "24-bit" : "16-bit";
  } else if (j.mode === "video" && /^\d+$/.test(q)) {
    qLabel = `${q}p`;
  } else if (/^\d+$/.test(q)) {
    qLabel = `${q} kbps`;
  } else if (q) {
    qLabel = q;
  }
  return `${src} • ${fmt}${qLabel ? " " + qLabel : ""}`;
}

function parseSpeedToMbps(rawSpeed) {
  const s = String(rawSpeed || "");
  const mMb = s.match(/([\d.]+)\s*Mi?B/i);
  if (mMb) return parseFloat(mMb[1]) || 0;
  const mKb = s.match(/([\d.]+)\s*Ki?B/i);
  if (mKb) return (parseFloat(mKb[1]) || 0) / 1024;
  return 0;
}

function formatQueueSizeCell(j) {
  const dl = Number(j.downloaded_mb || 0);
  const tot = Number(j.total_mb || 0);
  const fin = Number(j.file_size_mb || 0);
  if (j.status === "completed") {
    const val = fin || tot || dl;
    return val > 0 ? `${val.toFixed(1)} MB` : "—";
  }
  if (j.status === "error" || j.status === "cancelled") {
    return `${dl.toFixed(1)} MB`;
  }
  if (tot > 0) {
    return `${dl.toFixed(1)} MB <small>/ ${tot.toFixed(1)} MB</small>`;
  }
  if (dl > 0) return `${dl.toFixed(1)} MB`;
  return "—";
}

function renderQueue() {
  for (const [k, v] of Array.from(state.jobs.entries())) {
    if (!k || !v || !v.id || !v.status) state.jobs.delete(k);
  }
  const arr = Array.from(state.jobs.values()).sort((a, b) => (b.created_at || 0) - (a.created_at || 0));
  const runningJobs = arr.filter((j) => ["queued", "preparing", "downloading", "converting"].includes(j.status));
  const pausedJobs = arr.filter((j) => j.status === "paused");
  const activeJobs = [...runningJobs, ...pausedJobs];
  const runningCount = runningJobs.length;
  const pausedCount = pausedJobs.length;
  const activeCount = activeJobs.length;
  const doneCount = arr.filter((j) => j.status === "completed").length;
  const skippedCount = arr.filter((j) => j.status === "completed" && j.skipped).length;
  const failedCount = arr.filter((j) => j.status === "error" || j.status === "cancelled").length;

  // Sidebar badge
  if ($("navQueueCount")) {
    $("navQueueCount").textContent = activeCount;
    $("navQueueCount").hidden = activeCount === 0;
  }

  // Filter pill live counts
  if ($("dlCountAll")) $("dlCountAll").textContent = String(arr.length);
  if ($("dlCountActive")) $("dlCountActive").textContent = String(activeCount);
  if ($("dlCountDone")) $("dlCountDone").textContent = String(doneCount);
  if ($("dlCountFailed")) $("dlCountFailed").textContent = String(failedCount);

  // Toolbar action states
  if ($("btnCancelAllJobs")) $("btnCancelAllJobs").hidden = activeCount === 0;
  if ($("btnRetryFailedJobs")) $("btnRetryFailedJobs").hidden = failedCount === 0;
  const pauseAllBtn = $("btnPauseAllJobs");
  if (pauseAllBtn) {
    const allPaused = pausedCount > 0 && runningCount === 0;
    state.queuePaused = allPaused;
    pauseAllBtn.disabled = activeCount === 0;
    pauseAllBtn.classList.toggle("is-paused", allPaused);
    setSvgHidden($("dlPauseAllIcoPause"), allPaused);
    setSvgHidden($("dlPauseAllIcoPlay"), !allPaused);
    if ($("dlPauseAllLabel")) $("dlPauseAllLabel").textContent = allPaused ? "Reia Toate" : "Pauză Toate";
  }

  // Telemetry computations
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
  for (const aj of runningJobs) {
    liveSpeedSum += parseSpeedToMbps(aj.speed);
    if (!firstEta && aj.eta) firstEta = String(aj.eta).trim();
  }

  const maxSlots = Math.max(1, Number(state.maxConcurrent || 2));

  // Level 1 Cards
  if ($("batchProgressPct")) $("batchProgressPct").textContent = `${overallPct}%`;
  if ($("batchProgressFill")) $("batchProgressFill").style.width = `${overallPct}%`;
  if ($("batchProgressStats")) {
    const statParts = [`${doneCount} / ${arr.length} finalizate`];
    if (skippedCount > 0) statParts.push(`${skippedCount} Sync`);
    $("batchProgressStats").textContent = statParts.join(" • ");
  }

  if ($("dlGlobalSpeed")) $("dlGlobalSpeed").textContent = `${liveSpeedSum.toFixed(1)} MB/s`;
  if ($("dlGlobalSpeedSub")) {
    $("dlGlobalSpeedSub").textContent =
      runningCount > 0
        ? `${runningCount} ${runningCount === 1 ? "flux activ" : "fluxuri active"}`
        : pausedCount > 0
        ? "Transfer pus pe pauză"
        : "Fără transfer activ";
  }

  if ($("dlGlobalSlots")) {
    $("dlGlobalSlots").innerHTML = `${runningCount} <small>/ ${maxSlots} active</small>`;
  }
  if ($("dlGlobalSlotsSub")) {
    $("dlGlobalSlotsSub").textContent = `Max ${maxSlots} thread pool`;
  }

  const liveBadge = $("dlQueueLiveBadge");
  const liveLbl = $("dlQueueLiveLabel");
  if (liveBadge) liveBadge.classList.toggle("is-live", runningCount > 0);
  if (liveLbl) liveLbl.textContent = runningCount > 0 ? "LIVE" : (pausedCount > 0 ? "PAUZĂ" : "IDLE");

  if ($("dlGlobalEta")) {
    if (runningCount > 0) {
      $("dlGlobalEta").textContent = firstEta ? `Descărcare • ~${firstEta} rămas` : "Descărcare în curs";
    } else if (pausedCount > 0) {
      $("dlGlobalEta").textContent = `În pauză (${pausedCount})`;
    } else if (arr.length > 0) {
      $("dlGlobalEta").textContent = failedCount > 0 && doneCount === 0 ? "Eșuat" : "Finalizat";
    } else {
      $("dlGlobalEta").textContent = "Pregătit";
    }
  }
  if ($("batchProgressTitle")) {
    $("batchProgressTitle").textContent =
      runningCount > 0
        ? `${runningCount} în curs • ${doneCount} finalizate`
        : pausedCount > 0
        ? `${pausedCount} descărcări în pauză`
        : arr.length > 0
        ? `${doneCount} finalizate${failedCount ? ` • ${failedCount} eșuate` : ""}`
        : "Coadă Turbo Pregătită";
  }

  // Filter rows
  const visibleJobs = arr.filter((j) => {
    if (state.dlFilter === "active") return !["completed", "error", "cancelled"].includes(j.status);
    if (state.dlFilter === "done") return j.status === "completed";
    if (state.dlFilter === "failed") return j.status === "error" || j.status === "cancelled";
    return true;
  });

  const wrap = $("activeJobsList");
  if (!wrap) return;

  if (!visibleJobs.length) {
    const emptyMsg = arr.length
      ? "Nicio descărcare în această categorie."
      : "Nicio descărcare activă momentan. Lipește un link în Convertor sau descarcă din Explore / Spotify.";
    wrap.innerHTML = `
      <div class="dl-empty-state">
        <div class="dl-empty-circle" aria-hidden="true">
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>
        </div>
        <div class="dl-empty-title">${arr.length ? "Niciun rezultat în filtrul curent" : "Coada de descărcări este liberă"}</div>
        <div class="dl-empty-sub">${emptyMsg}</div>
        <button type="button" class="dl-mono-btn dl-empty-cta" data-empty-add-link="1">
          <svg width="12.5" height="12.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>
          <span>Adaugă Link</span>
        </button>
      </div>
    `;
    const emptyBtn = wrap.querySelector("[data-empty-add-link]");
    if (emptyBtn) emptyBtn.onclick = openQueueAddLinkAction;
    return;
  }

  wrap.innerHTML = "";
  const FALLBACK_NOTE_SVG = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/></svg>`;
  const ICO_PAUSE = `<svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="4" width="4" height="16"/><rect x="14" y="4" width="4" height="16"/></svg>`;
  const ICO_PLAY = `<svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor"><polygon points="6 4 20 12 6 20 6 4"/></svg>`;
  const ICO_CANCEL = `<svg width="13.5" height="13.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><line x1="15" y1="9" x2="9" y2="15"/><line x1="9" y1="9" x2="15" y2="15"/></svg>`;
  const ICO_FOLDER = `<svg width="13.5" height="13.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/></svg>`;
  const ICO_RETRY = `<svg width="13.5" height="13.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 1 1-2.64-6.36"/><polyline points="21 3 21 9 15 9"/></svg>`;
  const ICO_REMOVE = `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>`;
  const ICO_CHECK = `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>`;

  for (const j of visibleJobs) {
    const isCompleted = j.status === "completed";
    const isFailed = j.status === "error" || j.status === "cancelled";
    const isPaused = j.status === "paused";
    const isLossless = ["flac", "wav"].includes(String(j.format || "").toLowerCase());
    const row = document.createElement("div");
    row.className = `dl-row ${j.status}`;
    row.dataset.jobId = j.id;

    // Col 1: Cover + Title + Source/Format Pill
    const colItem = document.createElement("div");
    colItem.className = "dl-col-item";
    const thumbWrap = document.createElement("div");
    thumbWrap.className = "dl-thumb-wrap";
    if (j.thumbnail) {
      const img = document.createElement("img");
      img.className = "dl-thumb-img";
      img.alt = "";
      img.src = resolveCoverSrc(j.thumbnail);
      img.onerror = () => { thumbWrap.innerHTML = FALLBACK_NOTE_SVG; };
      thumbWrap.appendChild(img);
    } else {
      thumbWrap.innerHTML = FALLBACK_NOTE_SVG;
    }
    const itemMeta = document.createElement("div");
    itemMeta.className = "dl-item-meta";
    const itemTitle = document.createElement("div");
    itemTitle.className = "dl-item-title";
    itemTitle.textContent = j.artist ? `${j.artist} — ${j.title}` : (j.title || "Media");
    const itemPill = document.createElement("span");
    itemPill.className = "dl-item-pill";
    itemPill.textContent = formatQueueSourcePill(j);
    itemMeta.append(itemTitle, itemPill);
    colItem.append(thumbWrap, itemMeta);

    // Col 2: Size
    const colSize = document.createElement("div");
    colSize.className = "dl-col-size tnum";
    colSize.innerHTML = formatQueueSizeCell(j);

    // Col 3: Speed
    const colSpeed = document.createElement("div");
    const speedTxt = (!isCompleted && !isFailed && !isPaused && j.speed) ? String(j.speed).trim() : "—";
    colSpeed.className = `dl-col-speed tnum ${speedTxt !== "—" ? "is-active" : ""}`;
    colSpeed.textContent = speedTxt;

    // Col 4: Progress / Status
    const colProg = document.createElement("div");
    colProg.className = "dl-col-progress";
    if (isCompleted) {
      const pill = document.createElement("button");
      pill.type = "button";
      const canInspect = j.mode !== "video" && Boolean(j.file_path);
      pill.className = `dl-status-pill ${canInspect ? "is-clickable" : ""}`;
      pill.innerHTML = `${ICO_CHECK}<span>${isLossless ? "Lossless Verificat" : "Finalizat"}</span>`;
      if (canInspect) {
        pill.title = "Click pentru Analiză Spectrală True Lossless";
        pill.onclick = () => {
          if (window.AuraLosslessAnalyzer && j.file_path) {
            window.AuraLosslessAnalyzer.analyzePath(j.file_path, j.title || j.file_name);
          }
        };
      }
      colProg.appendChild(pill);
    } else if (isFailed) {
      const errDiv = document.createElement("div");
      errDiv.className = "dl-status-failed";
      const rawErr = j.status === "cancelled" ? "Anulat" : (j.error || j.stage || "Eroare rețea");
      const cleanErr = String(rawErr).replace(/^ERROR:\s*/i, "").trim();
      errDiv.textContent = j.status === "cancelled" ? "Anulat" : `Eșuat (${cleanErr.slice(0, 44)}${cleanErr.length > 44 ? "…" : ""})`;
      errDiv.title = cleanErr;
      colProg.appendChild(errDiv);
    } else {
      const pctVal = Math.max(0, Math.min(100, Math.round(Number(j.progress || 0))));
      const subTxt = isPaused
        ? "În pauză"
        : (j.eta ? `${j.eta} rămas` : (j.stage || "În așteptare..."));
      colProg.innerHTML = `
        <div class="dl-prog-top">
          <span class="dl-prog-pct tnum">${pctVal}%</span>
          <span class="dl-prog-eta tnum"></span>
        </div>
        <div class="dl-prog-track"><div class="dl-prog-fill" style="width:${pctVal}%"></div></div>
      `;
      colProg.querySelector(".dl-prog-eta").textContent = subTxt;
    }

    // Col 5: Contextual Monochrome Icon Actions
    const colAct = document.createElement("div");
    colAct.className = "dl-col-actions";
    const mkBtn = (html, title, extraCls, onClick) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = `dl-act-ico ${extraCls || ""}`.trim();
      b.title = title;
      b.setAttribute("aria-label", title);
      b.innerHTML = html;
      b.onclick = onClick;
      return b;
    };

    if (isCompleted) {
      colAct.append(
        mkBtn(ICO_FOLDER, "Arată în Explorer", "", () => revealPath(j.file_path || j.output_dir || state.outputDir)),
        mkBtn(ICO_PLAY, "Redă instant în Player", "is-play", () => playLocalMedia(j))
      );
    } else if (isFailed) {
      colAct.append(
        mkBtn(ICO_RETRY, "Reîncearcă descărcarea", "", () => retryDownloadJob(j.id)),
        mkBtn(ICO_REMOVE, "Elimină din listă", "", () => removeDownloadJob(j.id))
      );
    } else {
      const targetDir = j.file_path || j.output_dir || state.outputDir || "";
      colAct.append(
        isPaused
          ? mkBtn(ICO_PLAY, "Reia descărcarea", "is-play", () => resumeDownloadJob(j.id))
          : mkBtn(ICO_PAUSE, "Pune pe pauză", "", () => pauseDownloadJob(j.id)),
        mkBtn(ICO_CANCEL, "Anulează descărcarea", "", () => cancelDownloadJob(j.id)),
        mkBtn(ICO_FOLDER, "Deschide folder destinație", "", () => {
          if (targetDir) revealPath(targetDir);
          else fetch("/api/stems/open-folder", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ folder_path: "" }) }).catch(() => {});
        })
      );
    }

    row.append(colItem, colSize, colSpeed, colProg, colAct);
    wrap.appendChild(row);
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
    updateMpAmbientBackdrop("");
    updatePlayerTelemetry(null);
    syncMpLikeButtonUI();
    _mpCurrentPeaks = null;
    drawMpWaveform();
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

function getLibraryItemKey(it) {
  if (!it) return "";
  return String(it.file_path || it.id || `${it.title || ""}|${it.artist || ""}`).toLowerCase();
}

function formatLibraryDuration(sec, padMin = false) {
  const n = Number(sec);
  if (!Number.isFinite(n) || n <= 0) return "—";
  const total = Math.round(n);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  return `${padMin ? String(m).padStart(2, "0") : m}:${String(s).padStart(2, "0")}`;
}

function isLibraryVideoItem(it) {
  if (!it) return false;
  const fmtUp = String(it.format || "").toUpperCase();
  return Boolean(
    it.is_video ||
    it.mode === "video" ||
    ["MP4", "MKV", "WEBM", "MOV", "AVI"].includes(fmtUp) ||
    /\.(mp4|mkv|webm|mov|avi)$/i.test(String(it.file_path || ""))
  );
}

function formatLibraryFormatLabel(it, detailed = false) {
  const fmtUp = String(it?.format || "AUDIO").toUpperCase();
  const isVid = isLibraryVideoItem(it);
  if (!detailed) return fmtUp;
  if (["FLAC", "WAV"].includes(fmtUp)) {
    const bd = Number(it.bit_depth) || 0;
    return bd > 0 ? `${fmtUp} ${bd}-bit` : fmtUp;
  }
  if (isVid) {
    const q = String(it.quality || "").trim();
    return q && /p|k/i.test(q) ? `${fmtUp} ${q}` : fmtUp;
  }
  const kbps = Number(it.bitrate_kbps) || (it.quality && /^\d+$/.test(String(it.quality)) ? Number(it.quality) : 0);
  return kbps > 0 ? `${fmtUp} ${kbps}k` : fmtUp;
}

function formatLibrarySampleRateCell(it) {
  const isVid = isLibraryVideoItem(it);
  const sr = Number(it?.sample_rate) || 0;
  if (sr > 0) {
    const khz = sr / 1000;
    const khzStr = Number.isInteger(khz) ? `${khz} kHz` : `${khz.toFixed(1)} kHz`;
    return { label: "SAMPLE RATE", value: khzStr };
  }
  if (isVid) {
    const q = String(it?.quality || "").trim();
    return { label: "CALITATE", value: q && /p|k/i.test(q) ? q : "Video HD" };
  }
  const kbps = Number(it?.bitrate_kbps) || 0;
  if (kbps > 0) {
    return { label: "BITRATE", value: `${kbps} kbps` };
  }
  return { label: "SAMPLE RATE", value: "—" };
}

function getLibraryItemCover(it) {
  if (!it) return "";
  if (it.thumbnail) return resolveCoverSrc(it.thumbnail);
  if (it.file_path) return `/api/local/cover?path=${encodeURIComponent(it.file_path)}`;
  return "";
}

function renderLibraryInspector(it) {
  const bodyEl = $("libInspectorBody");
  const emptyEl = $("libInspectorEmpty");
  const btnPlay = $("btnLibInspPlay");
  const btnFx = $("btnLibInspFx");
  const btnStems = $("btnLibInspStems");
  const btnLossless = $("btnLibInspLossless");
  const btnFolder = $("btnLibInspFolder");
  const btnDelete = $("btnLibInspDelete");

  if (!bodyEl || !emptyEl) return;

  if (!it) {
    bodyEl.hidden = true;
    emptyEl.hidden = false;
    [btnPlay, btnFx, btnStems, btnLossless, btnFolder, btnDelete].forEach((b) => {
      if (b) {
        b.disabled = true;
        b.onclick = null;
      }
    });
    return;
  }

  bodyEl.hidden = false;
  emptyEl.hidden = true;

  const isVid = isLibraryVideoItem(it);
  const coverImg = $("libInspCover");
  const coverFallback = $("libInspCoverFallback");
  const coverUrl = getLibraryItemCover(it);

  if (coverImg && coverFallback) {
    if (coverUrl && coverUrl !== DEFAULT_COVER_SVG) {
      coverImg.hidden = false;
      coverFallback.hidden = true;
      coverImg.onload = () => {
        coverImg.hidden = false;
        coverFallback.hidden = true;
      };
      coverImg.onerror = () => {
        coverImg.hidden = true;
        coverFallback.hidden = false;
      };
      coverImg.src = coverUrl;
    } else {
      coverImg.hidden = true;
      coverImg.removeAttribute("src");
      coverFallback.hidden = false;
    }
  }

  if ($("libInspTitle")) $("libInspTitle").textContent = it.title || it.file_name || "Fișier Media";
  if ($("libInspArtist")) $("libInspArtist").textContent = it.artist || it.album || "Colecție Locală";

  if ($("libInspFormat")) $("libInspFormat").textContent = formatLibraryFormatLabel(it, true);
  const srMeta = formatLibrarySampleRateCell(it);
  if ($("libInspSrLabel")) $("libInspSrLabel").textContent = srMeta.label;
  if ($("libInspSampleRate")) $("libInspSampleRate").textContent = srMeta.value;
  if ($("libInspSize")) {
    const mb = Number(it.file_size_mb);
    $("libInspSize").textContent = Number.isFinite(mb) && mb > 0 ? `${mb.toFixed(1)} MB` : "—";
  }
  if ($("libInspDuration")) $("libInspDuration").textContent = formatLibraryDuration(it.duration, true);

  if (btnPlay) {
    btnPlay.disabled = false;
    btnPlay.onclick = () => playLocalMedia(it);
  }
  if (btnFx) {
    btnFx.disabled = !it.file_path;
    btnFx.onclick = () => sendFileToFxStudio(it.file_path);
  }
  if (btnStems) {
    btnStems.disabled = !it.file_path;
    btnStems.onclick = () => sendPathToStemSplitter(it.file_path, it.title);
  }
  if (btnLossless) {
    btnLossless.disabled = isVid || !it.file_path;
    btnLossless.title = isVid ? "Analiza spectrală FFT este disponibilă doar pentru fișiere audio" : "Analiză Spectrală — Verifică True Lossless";
    btnLossless.onclick = () => {
      if (isVid || !it.file_path) return;
      if (window.AuraLosslessAnalyzer) {
        window.AuraLosslessAnalyzer.analyzePath(
          it.file_path,
          it.artist ? `${it.artist} — ${it.title}` : (it.title || it.file_name)
        );
      }
    };
  }
  if (btnFolder) {
    btnFolder.disabled = !it.file_path;
    btnFolder.onclick = () => revealPath(it.file_path);
  }
  if (btnDelete) {
    btnDelete.disabled = !it.file_path;
    btnDelete.onclick = () => removeOrDeleteTrack(it.file_path, true);
  }
}

function selectLibraryTrack(it, scrollIntoView = false) {
  const key = getLibraryItemKey(it);
  state.libSelectedKey = key;
  const wrap = $("historyJobsList");
  if (wrap) {
    let activeEl = null;
    wrap.querySelectorAll("[data-lib-key]").forEach((el) => {
      const match = el.dataset.libKey === key;
      el.classList.toggle("is-selected", match);
      el.setAttribute("aria-selected", match ? "true" : "false");
      if (match) activeEl = el;
    });
    if (scrollIntoView && activeEl && typeof activeEl.scrollIntoView === "function") {
      activeEl.scrollIntoView({ block: "nearest", behavior: "smooth" });
    }
  }
  renderLibraryInspector(it || null);
}

function renderHistoryList() {
  const wrap = $("historyJobsList");
  if (!wrap) return;
  const headEl = $("libTableHead");
  const gInp = $("globalSearchInput");
  const q = (state.activeView === "library" && gInp ? gInp.value : "").trim().toLowerCase();

  const totalMb = state.history.reduce((s, it) => s + (Number(it.file_size_mb) || 0), 0);
  const sizeStr = totalMb >= 1024 ? `${(totalMb / 1024).toFixed(2)} GB` : `${totalMb.toFixed(1)} MB`;
  if ($("libStatsPill")) {
    $("libStatsPill").textContent = `${state.history.length} fișiere • ${sizeStr}`;
  }

  let filtered = state.history.filter((it) => {
    if (q && !`${it.title || ""} ${it.artist || ""} ${it.album || ""} ${it.format || ""} ${it.file_name || ""}`.toLowerCase().includes(q)) {
      return false;
    }
    const fmtUp = String(it.format || "").toUpperCase();
    const plat = String(it.platform || "").toLowerCase();
    const isVid = isLibraryVideoItem(it);
    const isFx = plat === "fx" || /\(slowed|\(8d|\(nightcore|\(reverb|\(lofi/i.test(it.title || "");
    const isStems = plat === "stems" || /(?:_vocals|_instrumental|_drums|_bass|_other|\bstems?\b)/i.test(it.title || "");
    if (state.libCatFilter === "lossless") return ["FLAC", "WAV"].includes(fmtUp);
    if (state.libCatFilter === "mp3") return !isVid && !["FLAC", "WAV"].includes(fmtUp);
    if (state.libCatFilter === "video") return isVid;
    if (state.libCatFilter === "dsp_stems") return isFx || isStems;
    if (state.libCatFilter === "fx") return isFx;
    if (state.libCatFilter === "stems") return isStems;
    return true;
  });

  const sortMode = state.libSortMode || "recent";
  if (sortMode === "name") {
    filtered = filtered.slice().sort((a, b) =>
      String(a.title || a.file_name || "").localeCompare(String(b.title || b.file_name || ""), "ro", { sensitivity: "base" })
    );
  } else if (sortMode === "size") {
    filtered = filtered.slice().sort((a, b) => (Number(b.file_size_mb) || 0) - (Number(a.file_size_mb) || 0));
  } else if (sortMode === "format") {
    filtered = filtered.slice().sort((a, b) =>
      String(a.format || "").localeCompare(String(b.format || ""), "en", { sensitivity: "base" }) ||
      String(a.title || "").localeCompare(String(b.title || ""), "ro", { sensitivity: "base" })
    );
  }

  state.libFilteredItems = filtered;
  const isList = state.libViewMode !== "grid";
  if (headEl) headEl.hidden = !isList || filtered.length === 0;
  wrap.className = `lib-scroll-body custom-scroll ${isList ? "lib-list-view" : "lib-grid-view"}`;

  if (!filtered.length) {
    state.libSelectedKey = "";
    renderLibraryInspector(null);
    const hasTotal = state.history.length > 0;
    wrap.innerHTML = `
      <div class="lib-empty-state">
        <div class="lib-empty-circle" aria-hidden="true">
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/></svg>
        </div>
        <div class="lib-empty-title">${hasTotal ? "Niciun fișier pentru filtrul curent" : "Biblioteca locală este goală"}</div>
        <div class="lib-empty-sub">${
          hasTotal
            ? "Încearcă o altă categorie sau șterge textul din bara de căutare de sus."
            : "Scanează folderul de descărcări sau salvează piese din Convertor, Explorează sau Spotify."
        }</div>
        <button type="button" class="lib-empty-btn" id="btnLibEmptyAction">
          <svg width="13.5" height="13.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 1 1-2.64-6.36"/><polyline points="21 3 21 9 15 9"/></svg>
          <span>${hasTotal ? "Resetează filtrele" : "Scanează Folder"}</span>
        </button>
      </div>
    `;
    const emptyAct = $("btnLibEmptyAction");
    if (emptyAct) {
      emptyAct.onclick = () => {
        if (hasTotal) {
          state.libCatFilter = "all";
          document.querySelectorAll("#libCatChips .lib-cat-btn").forEach((b) => {
            const act = b.dataset.libcat === "all";
            b.classList.toggle("active", act);
            b.setAttribute("aria-selected", act ? "true" : "false");
          });
          if (state.activeView === "library" && $("globalSearchInput")) {
            $("globalSearchInput").value = "";
            if ($("btnGlobalSearchClear")) $("btnGlobalSearchClear").hidden = true;
          }
          renderHistoryList();
        } else {
          $("btnScanLibrary")?.click();
        }
      };
    }
    return;
  }

  // Resolve active selection (keep current, else currently playing, else first item)
  let selectedItem = filtered.find((it) => getLibraryItemKey(it) === state.libSelectedKey);
  if (!selectedItem && state.currentPlayingFilePath) {
    const curPlayLower = state.currentPlayingFilePath.toLowerCase();
    selectedItem = filtered.find((it) => String(it.file_path || "").toLowerCase() === curPlayLower);
  }
  if (!selectedItem) selectedItem = filtered[0];
  state.libSelectedKey = getLibraryItemKey(selectedItem);

  const curPlayLower = String(state.currentPlayingFilePath || "").toLowerCase();
  const FALLBACK_AUDIO_ICO = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/></svg>`;
  const FALLBACK_VIDEO_ICO = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="4" width="20" height="16" rx="2"/><polygon points="10 9 15 12 10 15 10 9" fill="currentColor" stroke="none"/></svg>`;
  const FALLBACK_GRID_AUDIO_ICO = `<svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/></svg>`;
  const FALLBACK_GRID_VIDEO_ICO = `<svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="4" width="20" height="16" rx="2"/><polygon points="10 9 15 12 10 15 10 9" fill="currentColor" stroke="none"/></svg>`;
  const PLAY_ICO = `<svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor"><polygon points="6 4 20 12 6 20 6 4"/></svg>`;

  const frag = document.createDocumentFragment();
  for (const it of filtered) {
    const itemKey = getLibraryItemKey(it);
    const isSelected = itemKey === state.libSelectedKey;
    const isPlaying = Boolean(curPlayLower && it.file_path && it.file_path.toLowerCase() === curPlayLower);
    const isVid = isLibraryVideoItem(it);
    const coverSrc = getLibraryItemCover(it);
    const fmtShort = formatLibraryFormatLabel(it, false);
    const sizeTxt = Number(it.file_size_mb) > 0 ? `${Number(it.file_size_mb).toFixed(1)} MB` : "—";
    const durTxt = formatLibraryDuration(it.duration, false);

    if (isList) {
      const row = document.createElement("div");
      row.className = `lib-row${isSelected ? " is-selected" : ""}${isPlaying ? " is-playing" : ""}`;
      row.dataset.libKey = itemKey;
      row.setAttribute("role", "row");
      row.setAttribute("aria-selected", isSelected ? "true" : "false");

      const colTrack = document.createElement("div");
      colTrack.className = "lib-row-track";

      const artBox = document.createElement("div");
      artBox.className = "lib-row-art";
      artBox.innerHTML = isVid ? FALLBACK_VIDEO_ICO : FALLBACK_AUDIO_ICO;
      if (coverSrc && coverSrc !== DEFAULT_COVER_SVG) {
        const img = document.createElement("img");
        img.alt = "";
        img.loading = "lazy";
        img.onload = () => img.classList.add("is-loaded");
        img.onerror = () => img.remove();
        img.src = coverSrc;
        if (img.complete && img.naturalWidth > 0) img.classList.add("is-loaded");
        artBox.appendChild(img);
      }

      const metaBox = document.createElement("div");
      metaBox.className = "lib-row-meta";
      const tEl = document.createElement("div");
      tEl.className = "lib-row-title";
      tEl.textContent = it.title || it.file_name || "Media";
      const aEl = document.createElement("div");
      aEl.className = "lib-row-artist";
      aEl.textContent = it.artist || it.album || "Colecție Locală";
      metaBox.append(tEl, aEl);
      colTrack.append(artBox, metaBox);

      const colFmt = document.createElement("div");
      colFmt.className = "lib-row-fmt";
      const fmtBadge = document.createElement("span");
      fmtBadge.className = "lib-fmt-badge";
      fmtBadge.textContent = fmtShort;
      colFmt.appendChild(fmtBadge);

      const colSize = document.createElement("div");
      colSize.className = "lib-row-size tnum";
      colSize.textContent = sizeTxt;

      const colDur = document.createElement("div");
      colDur.className = "lib-row-dur tnum";
      colDur.textContent = durTxt;

      row.append(colTrack, colFmt, colSize, colDur);
      row.onclick = () => {
        selectLibraryTrack(it, false);
        wrap.focus({ preventScroll: true });
      };
      row.ondblclick = () => playLocalMedia(it);
      frag.appendChild(row);
    } else {
      const card = document.createElement("div");
      card.className = `lib-grid-card${isSelected ? " is-selected" : ""}${isPlaying ? " is-playing" : ""}`;
      card.dataset.libKey = itemKey;
      card.setAttribute("aria-selected", isSelected ? "true" : "false");

      const artBox = document.createElement("div");
      artBox.className = "lib-gc-art";
      artBox.innerHTML = isVid ? FALLBACK_GRID_VIDEO_ICO : FALLBACK_GRID_AUDIO_ICO;
      if (coverSrc && coverSrc !== DEFAULT_COVER_SVG) {
        const img = document.createElement("img");
        img.alt = "";
        img.loading = "lazy";
        img.onload = () => img.classList.add("is-loaded");
        img.onerror = () => img.remove();
        img.src = coverSrc;
        if (img.complete && img.naturalWidth > 0) img.classList.add("is-loaded");
        artBox.appendChild(img);
      }

      const playBtn = document.createElement("button");
      playBtn.type = "button";
      playBtn.className = "lib-gc-play";
      playBtn.title = "Redă în Player";
      playBtn.setAttribute("aria-label", "Redă în Player");
      playBtn.innerHTML = PLAY_ICO;
      playBtn.onclick = (e) => {
        e.stopPropagation();
        selectLibraryTrack(it, false);
        playLocalMedia(it);
      };
      artBox.appendChild(playBtn);

      const metaBox = document.createElement("div");
      metaBox.className = "lib-gc-meta";
      const tEl = document.createElement("div");
      tEl.className = "lib-gc-title";
      tEl.textContent = it.title || it.file_name || "Media";
      const aEl = document.createElement("div");
      aEl.className = "lib-gc-sub";
      aEl.textContent = it.artist || it.album || "Colecție Locală";
      const sEl = document.createElement("div");
      sEl.className = "lib-gc-size tnum";
      sEl.textContent = `${fmtShort} • ${sizeTxt}`;
      metaBox.append(tEl, aEl, sEl);

      card.append(artBox, metaBox);
      card.onclick = () => {
        selectLibraryTrack(it, false);
        wrap.focus({ preventScroll: true });
      };
      card.ondblclick = () => playLocalMedia(it);
      frag.appendChild(card);
    }
  }

  wrap.innerHTML = "";
  wrap.appendChild(frag);
  renderLibraryInspector(selectedItem);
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

/* ==================== AUDIOPHILE PLAYER: AMBIENT BLUR, TELEMETRY, WAVEFORM & LIKE ==================== */
const MP_WAVE_BAR_COUNT = 104;
const _mpWaveformPeaksCache = new Map();
let _mpWaveformAbort = null;
let _mpCurrentWaveKey = "";
let _mpCurrentPeaks = null;
let _mpWaveHoverRatio = -1;
let _mpWaveDragging = false;
let _mpWaveDragRatio = 0;
let _mpCurrentTrackTelemetry = null;
const _MP_LIKED_KEY = "noxtrix_liked_local_tracks_v1";
let _mpLikedTracks = (() => {
  try {
    const raw = localStorage.getItem(_MP_LIKED_KEY);
    return new Set(raw ? JSON.parse(raw) : []);
  } catch (_) {
    return new Set();
  }
})();

function getMpLikeKey() {
  if (state.currentPlayingFilePath) return state.currentPlayingFilePath.toLowerCase();
  const t = ($("mpNowTitle") ? $("mpNowTitle").textContent : "").trim();
  const a = ($("mpNowArtist") ? $("mpNowArtist").textContent : "").trim();
  if (!t || t === "Nicio melodie selectată") return "";
  return `${t}::${a}`.toLowerCase();
}

function syncMpLikeButtonUI() {
  const btn = $("btnMpLikeTrack");
  if (!btn) return;
  const key = getMpLikeKey();
  const liked = Boolean(key && _mpLikedTracks.has(key));
  btn.classList.toggle("liked", liked);
  btn.title = liked ? "Elimină din piese apreciate" : "Adaugă la piese apreciate";
}

function toggleMpLikeCurrentTrack() {
  const key = getMpLikeKey();
  if (!key) {
    showToast("Selectează mai întâi o piesă.");
    return;
  }
  if (_mpLikedTracks.has(key)) {
    _mpLikedTracks.delete(key);
    showToast("Piesă eliminată din apreciate.");
  } else {
    _mpLikedTracks.add(key);
    showToast("Piesă salvată la apreciate!");
  }
  try {
    localStorage.setItem(_MP_LIKED_KEY, JSON.stringify(Array.from(_mpLikedTracks).slice(-500)));
  } catch (_) {}
  syncMpLikeButtonUI();
}

function updateMpAmbientBackdrop(rawUrl) {
  const bg = $("mpAmbientBgImg");
  const coverImg = $("mpBigCover");
  const placeholder = $("mpCoverPlaceholder");
  const hasRealCover = Boolean(rawUrl && !String(rawUrl).startsWith("data:image/svg+xml"));

  if (coverImg) {
    if (hasRealCover) {
      const resolved = resolveCoverSrc(rawUrl);
      coverImg.crossOrigin = "anonymous";
      coverImg.onload = () => {
        if (placeholder) placeholder.hidden = true;
        try { extractPalette(coverImg); } catch (_) {}
      };
      coverImg.onerror = () => {
        if (placeholder) placeholder.hidden = false;
      };
      coverImg.src = resolved;
      if (coverImg.complete && coverImg.naturalWidth > 0 && placeholder) placeholder.hidden = true;
    } else {
      coverImg.removeAttribute("src");
      if (placeholder) placeholder.hidden = false;
    }
  }

  if (!bg) return;
  if (!hasRealCover) {
    bg.classList.remove("is-loaded");
    bg.removeAttribute("src");
    bg.dataset.lastSrc = "";
    return;
  }
  const resolved = resolveCoverSrc(rawUrl);
  if (bg.dataset.lastSrc === resolved && bg.classList.contains("is-loaded")) return;
  bg.dataset.lastSrc = resolved;
  bg.classList.remove("is-loaded");
  bg.onload = () => bg.classList.add("is-loaded");
  bg.onerror = () => bg.classList.remove("is-loaded");
  bg.src = resolved;
  if (bg.complete && bg.naturalWidth > 0) bg.classList.add("is-loaded");
}

function formatTotalQueueDuration(totalSec) {
  const s = Math.max(0, Math.round(totalSec || 0));
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const secs = s % 60;
  if (hrs > 0) return `${hrs}:${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")} TOTAL`;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")} TOTAL`;
}

function updatePlayerTelemetry(metaOverride = null) {
  if (metaOverride !== null) _mpCurrentTrackTelemetry = metaOverride;
  const m = _mpCurrentTrackTelemetry;
  const hdrEl = $("mpHeaderTechBadge");
  const badgeTxt = $("mpNowFormatText");
  const fxShort = describeFxShort(state.playerFx);
  const activeFx = isFxNonTrivial(state.playerFx) && !state.playerFxBypass && fxShort !== "Original" && fxShort !== "Custom";
  const dspMode = activeFx ? fxShort.toUpperCase() : "FLAT";

  if (!m) {
    if (hdrEl) hdrEl.textContent = "HI-RES READY";
    if (badgeTxt) badgeTxt.textContent = `HI-RES ENGINE • ${dspMode}`;
    return;
  }

  const fmt = String(m.format || "AUDIO").toUpperCase();
  const isLossless = ["FLAC", "WAV", "AIFF", "ALAC", "APE"].includes(fmt);
  const sr = Number(m.sample_rate || 0);
  const bd = Number(m.bit_depth || 0);
  const br = Number(m.bitrate_kbps || 0);
  const srTxt = sr ? `${Number((sr / 1000).toFixed(1))} KHZ` : "";

  if (m.is_video) {
    if (hdrEl) hdrEl.textContent = `${fmt} • VIDEO`;
    const parts = [fmt, srTxt || "HD VIDEO", m.file_size_mb ? `${m.file_size_mb} MB` : "", dspMode].filter(Boolean);
    if (badgeTxt) badgeTxt.textContent = parts.join(" • ");
    return;
  }

  if (isLossless) {
    const bitTxt = bd ? `${bd}-BIT` : "24-BIT";
    if (hdrEl) hdrEl.textContent = srTxt ? `${bitTxt} / ${srTxt}` : `${fmt} • ${bitTxt}`;
    const parts = [fmt, bitTxt, srTxt || "48 KHZ", "LOSSLESS 1:1", dspMode].filter(Boolean);
    if (badgeTxt) badgeTxt.textContent = parts.join(" • ");
    return;
  }

  const brTxt = br ? `${br} KBPS` : (m.file_size_mb ? `${m.file_size_mb} MB` : "");
  if (hdrEl) {
    hdrEl.textContent = brTxt && srTxt ? `${brTxt} / ${srTxt}` : (srTxt ? `${fmt} / ${srTxt}` : (brTxt || fmt));
  }
  const parts = [fmt, brTxt, srTxt, "STEREO", dspMode].filter(Boolean);
  if (badgeTxt) badgeTxt.textContent = parts.join(" • ");
}

function generateDeterministicWaveform(seedStr, count = MP_WAVE_BAR_COUNT) {
  let h = 2166136261;
  const str = String(seedStr || "noxtrix-default-wave");
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  const rand = () => {
    h ^= h << 13;
    h ^= h >>> 17;
    h ^= h << 5;
    return ((h >>> 0) % 10000) / 10000;
  };
  const peaks = new Array(count);
  const f1 = 0.09 + rand() * 0.08;
  const f2 = 0.24 + rand() * 0.16;
  const p1 = rand() * Math.PI * 2;
  const p2 = rand() * Math.PI * 2;
  for (let i = 0; i < count; i++) {
    const t = i / (count - 1);
    const introOut = Math.sin(Math.pow(t, 0.82) * Math.PI);
    const macro = 0.52 + 0.48 * Math.abs(Math.sin(i * f1 + p1) * 0.65 + Math.cos(i * f2 + p2) * 0.35);
    const detail = 0.45 + 0.55 * rand();
    const val = (0.14 + 0.86 * macro * detail) * (0.34 + 0.66 * Math.pow(introOut, 0.45));
    peaks[i] = Math.max(0.11, Math.min(0.98, val));
  }
  return peaks;
}

async function loadMpWaveformForTrack(trackKey, streamUrl, opts = {}) {
  const key = String(trackKey || streamUrl || "idle");
  _mpCurrentWaveKey = key;
  if (_mpWaveformAbort) {
    try { _mpWaveformAbort.abort(); } catch (_) {}
    _mpWaveformAbort = null;
  }

  if (_mpWaveformPeaksCache.has(key)) {
    _mpCurrentPeaks = _mpWaveformPeaksCache.get(key);
    drawMpWaveform();
    return;
  }

  // Instant organic deterministic profile so canvas renders in 0ms
  _mpCurrentPeaks = generateDeterministicWaveform(key, MP_WAVE_BAR_COUNT);
  drawMpWaveform();

  // Async real amplitude extraction for local audio files (safe size & timeout bounds)
  const isLocalAudio = !opts.isVideo && streamUrl && String(streamUrl).startsWith("/api/media/stream");
  const sizeMb = Number(opts.fileSizeMb || 0);
  if (!isLocalAudio || (sizeMb > 75) || state.ecoRamMode) return;

  const ctrl = new AbortController();
  _mpWaveformAbort = ctrl;
  const timer = setTimeout(() => { try { ctrl.abort(); } catch (_) {} }, 6500);
  try {
    const res = await fetch(streamUrl, { signal: ctrl.signal });
    if (!res.ok) return;
    const ab = await res.arrayBuffer();
    if (ctrl.signal.aborted || _mpCurrentWaveKey !== key) return;
    const ACtx = window.OfflineAudioContext || window.AudioContext || window.webkitAudioContext;
    if (!ACtx) return;
    const decCtx = new (window.AudioContext || window.webkitAudioContext)();
    let audioBuf = null;
    try {
      audioBuf = await decCtx.decodeAudioData(ab);
    } finally {
      try { decCtx.close(); } catch (_) {}
    }
    if (!audioBuf || _mpCurrentWaveKey !== key) return;
    const chData = audioBuf.getChannelData(0);
    const bucketSize = Math.max(1, Math.floor(chData.length / MP_WAVE_BAR_COUNT));
    const stride = Math.max(1, Math.floor(bucketSize / 160));
    const rawPeaks = new Array(MP_WAVE_BAR_COUNT);
    let maxVal = 0.001;
    for (let b = 0; b < MP_WAVE_BAR_COUNT; b++) {
      const start = b * bucketSize;
      const end = Math.min(chData.length, start + bucketSize);
      let sumSq = 0;
      let peak = 0;
      let samples = 0;
      for (let j = start; j < end; j += stride) {
        const v = Math.abs(chData[j]);
        if (v > peak) peak = v;
        sumSq += v * v;
        samples++;
      }
      const rms = samples ? Math.sqrt(sumSq / samples) : 0;
      const blended = peak * 0.55 + rms * 0.85;
      rawPeaks[b] = blended;
      if (blended > maxVal) maxVal = blended;
    }
    const normalized = rawPeaks.map((v) => Math.max(0.11, Math.min(0.98, Math.pow(v / maxVal, 0.82))));
    if (_mpWaveformPeaksCache.size >= 60) {
      const oldest = _mpWaveformPeaksCache.keys().next().value;
      _mpWaveformPeaksCache.delete(oldest);
    }
    _mpWaveformPeaksCache.set(key, normalized);
    if (_mpCurrentWaveKey === key) {
      _mpCurrentPeaks = normalized;
      drawMpWaveform();
    }
  } catch (_) {
    // Graceful fallback to deterministic profile already rendered
  } finally {
    clearTimeout(timer);
    if (_mpWaveformAbort === ctrl) _mpWaveformAbort = null;
  }
}

function getMpActivePlaybackRatio() {
  if (_mpWaveDragging) return _mpWaveDragRatio;
  const el = state.isPlayingVideo ? $("mpVideoElement") : $("audioElement");
  if (el && el.duration && Number.isFinite(el.duration) && el.duration > 0) {
    return Math.max(0, Math.min(1, el.currentTime / el.duration));
  }
  const sl = $("mpSeekSlider");
  return sl ? Math.max(0, Math.min(1, Number(sl.value || 0) / 100)) : 0;
}

function drawMpWaveform(liveEnergy = 0) {
  const canvas = $("mpWaveformCanvas");
  const wrap = $("mpWaveformWrap");
  if (!canvas || !wrap) return;
  const w = wrap.clientWidth;
  const h = wrap.clientHeight || 52;
  if (w < 20) return;

  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const targetW = Math.round(w * dpr);
  const targetH = Math.round(h * dpr);
  if (canvas.width !== targetW || canvas.height !== targetH) {
    canvas.width = targetW;
    canvas.height = targetH;
  }

  const ctx = canvas.getContext("2d");
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);

  const peaks = _mpCurrentPeaks || generateDeterministicWaveform(_mpCurrentWaveKey || "idle", MP_WAVE_BAR_COUNT);
  const n = peaks.length;
  const gap = w < 420 ? 2 : 2.6;
  const bw = Math.max(2, (w - (n - 1) * gap) / n);
  const progress = getMpActivePlaybackRatio();
  const hover = _mpWaveHoverRatio;

  const cs = getComputedStyle(document.documentElement);
  const accentRgb = cs.getPropertyValue("--accent-rgb").trim() || "99, 102, 241";
  const accentHex = cs.getPropertyValue("--accent").trim() || `rgb(${accentRgb})`;
  const accent2Hex = cs.getPropertyValue("--accent-2").trim() || accentHex;
  const hoverFill = `rgba(${accentRgb}, 0.46)`;
  const unplayedFill = "rgba(255, 255, 255, 0.18)";

  const maxBarH = h - 6;
  const playIdx = Math.floor(progress * n);

  for (let i = 0; i < n; i++) {
    const ratio = (i + 0.5) / n;
    let amp = peaks[i];
    if (liveEnergy > 0.02) {
      const dist = Math.abs(i - playIdx);
      if (dist <= 4) {
        const boost = (1 - dist / 5) * liveEnergy * 0.24;
        amp = Math.min(1, amp + boost);
      }
    }
    const bh = Math.max(4, amp * maxBarH);
    const x = i * (bw + gap);
    const y = (h - bh) * 0.5;

    if (ratio <= progress) {
      ctx.fillStyle = Math.abs(i - playIdx) <= 1 ? accent2Hex : accentHex;
    } else if (hover >= 0 && ratio <= hover) {
      ctx.fillStyle = hoverFill;
    } else if (hover >= 0 && hover < progress && ratio > hover && ratio <= progress) {
      ctx.fillStyle = hoverFill;
    } else {
      ctx.fillStyle = unplayedFill;
    }

    ctx.beginPath();
    ctx.roundRect(x, y, bw, bh, Math.min(bw * 0.5, 2.5));
    ctx.fill();
  }
}

function initMpWaveformInteractions() {
  const wrap = $("mpWaveformWrap");
  const tip = $("mpWaveTooltip");
  if (!wrap) return;

  const getMediaDur = () => {
    const el = state.isPlayingVideo ? $("mpVideoElement") : $("audioElement");
    if (el && el.duration && Number.isFinite(el.duration) && el.duration > 0) return el.duration;
    const curTr = state.activePlayerIndex >= 0 ? state.playerTracks[state.activePlayerIndex] : null;
    return (curTr && curTr.duration) || 0;
  };

  const ratioFromClientX = (clientX) => {
    const rect = wrap.getBoundingClientRect();
    if (rect.width <= 1) return 0;
    return Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
  };

  const updateTooltip = (ratio) => {
    if (!tip) return;
    const dur = getMediaDur();
    if (!dur) {
      tip.hidden = true;
      return;
    }
    const w = wrap.clientWidth || 300;
    const px = Math.max(24, Math.min(w - 24, ratio * w));
    tip.textContent = formatDuration(ratio * dur);
    tip.style.left = `${Math.round(px)}px`;
    tip.hidden = false;
  };

  const seekToRatio = (ratio) => {
    const el = state.isPlayingVideo ? $("mpVideoElement") : $("audioElement");
    const pct = ratio * 100;
    if ($("mpSeekSlider")) $("mpSeekSlider").value = pct;
    if ($("playerSeek")) $("playerSeek").value = pct;
    if (el && el.duration && Number.isFinite(el.duration) && el.duration > 0) {
      el.currentTime = ratio * el.duration;
      const curFmt = formatDuration(el.currentTime);
      if ($("mpCurTime")) $("mpCurTime").textContent = curFmt;
      if ($("playerCurTime")) $("playerCurTime").textContent = curFmt;
      updateKaraokeHighlight(el.currentTime);
    }
    drawMpWaveform();
  };

  wrap.addEventListener("pointermove", (e) => {
    const r = ratioFromClientX(e.clientX);
    _mpWaveHoverRatio = r;
    updateTooltip(r);
    if (_mpWaveDragging) {
      _mpWaveDragRatio = r;
      seekToRatio(r);
    } else {
      drawMpWaveform();
    }
  });

  wrap.addEventListener("pointerleave", () => {
    if (!_mpWaveDragging) {
      _mpWaveHoverRatio = -1;
      if (tip) tip.hidden = true;
      drawMpWaveform();
    }
  });

  wrap.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    try { wrap.setPointerCapture(e.pointerId); } catch (_) {}
    _mpWaveDragging = true;
    const r = ratioFromClientX(e.clientX);
    _mpWaveDragRatio = r;
    _mpWaveHoverRatio = r;
    updateTooltip(r);
    seekToRatio(r);
  });

  const endDrag = (e) => {
    if (!_mpWaveDragging) return;
    _mpWaveDragging = false;
    try { wrap.releasePointerCapture(e.pointerId); } catch (_) {}
    const rect = wrap.getBoundingClientRect();
    const inside = e.clientX >= rect.left && e.clientX <= rect.right && e.clientY >= rect.top && e.clientY <= rect.bottom;
    if (!inside) {
      _mpWaveHoverRatio = -1;
      if (tip) tip.hidden = true;
    }
    drawMpWaveform();
  };
  wrap.addEventListener("pointerup", endDrag);
  wrap.addEventListener("pointercancel", endDrag);

  if (typeof ResizeObserver !== "undefined") {
    const ro = new ResizeObserver(() => {
      if (state.activeView === "player") drawMpWaveform();
    });
    ro.observe(wrap);
  }
  window.addEventListener("resize", () => {
    if (state.activeView === "player") drawMpWaveform();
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
  const q = ($("mpSearchInput") ? $("mpSearchInput").value : "").trim().toLowerCase();
  if ($("btnMpSearchClear")) $("btnMpSearchClear").hidden = !q;
  const f = state.playerFilter;
  state.filteredPlayerTracks = state.playerTracks.filter((t) => {
    if (f === "audio" && t.is_video) return false;
    if (f === "video" && !t.is_video) return false;
    if (f === "lyrics" && !t.has_lyrics) return false;
    if (q && !`${t.title} ${t.artist} ${t.album}`.toLowerCase().includes(q)) return false;
    return true;
  });
  if ($("mpTrackCountSub")) $("mpTrackCountSub").textContent = `${state.filteredPlayerTracks.length} melodii`;
  const totalDur = state.filteredPlayerTracks.reduce((acc, t) => acc + (Number(t.duration) || 0), 0);
  if ($("mpTotalDurationLbl")) $("mpTotalDurationLbl").textContent = formatTotalQueueDuration(totalDur);
  renderPlayerPlaylist();
}

const SVG_NOTE_FALLBACK = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/></svg>`;

function renderPlayerPlaylist() {
  const wrap = $("mpTracklist");
  if (!wrap) return;
  wrap.innerHTML = "";
  if (!state.filteredPlayerTracks.length) {
    wrap.innerHTML = `<div class="empty-box">Lista este goală. Descarcă o melodie sau apasă <strong>+ Folder</strong> sus.</div>`;
    return;
  }

  const audioEl = $("audioElement");
  const videoEl = $("mpVideoElement");
  const mediaPaused = state.isPlayingVideo
    ? (!videoEl || videoEl.paused)
    : (!audioEl || audioEl.paused);

  state.filteredPlayerTracks.forEach((tr, visIdx) => {
    const masterIdx = state.playerTracks.findIndex((x) => x.path === tr.path);
    const isCur = state.currentPlayingFilePath && state.currentPlayingFilePath.toLowerCase() === tr.path.toLowerCase();
    const dj = (state.mpDjMeta || {})[tr.path];
    const djHtml =
      state.mpDjMix && dj
        ? `<span class="mp-dj-inline"><span class="dj-bpm-cell">${dj.bpm}</span><span class="dj-camelot-badge" style="background:${dj.color}">${dj.camelot}</span></span>`
        : "";

    const el = document.createElement("div");
    el.className = `mp-track-item ${isCur ? "playing" : ""} ${isCur && mediaPaused ? "is-paused" : ""}`;
    const hasCov = Boolean(tr.cover_url);
    const covHtml = hasCov
      ? `<img src="${resolveCoverSrc(tr.cover_url)}" alt="" loading="lazy" />`
      : SVG_NOTE_FALLBACK;
    const eqHtml = isCur
      ? `<span class="mp-eq-bars" aria-hidden="true"><span></span><span></span><span></span></span>`
      : "";

    el.innerHTML = `
      <div class="mp-tr-idx-cell">
        <span class="mp-tr-idx tnum">${visIdx + 1}</span>
        <span class="mp-tr-hover-play" aria-hidden="true">${SVG_PLAY_MINI}</span>
      </div>
      <div class="mp-tr-cov-box">${covHtml}</div>
      <div class="mp-tr-meta">
        <div class="mp-tr-title"></div>
        <div class="mp-tr-sub"></div>
      </div>
      <div class="mp-tr-right">
        ${djHtml}
        ${eqHtml}
        <span class="mp-fmt-pill">${tr.format || "AUDIO"}</span>
        <span class="mp-tr-dur tnum">${formatDuration(tr.duration)}</span>
        <button type="button" class="mp-tr-rm tr-rm" title="Elimină din listă" aria-label="Elimină din listă">${SVG_CLOSE}</button>
      </div>
    `;
    el.querySelector(".mp-tr-title").textContent = tr.title;
    el.querySelector(".mp-tr-sub").textContent = tr.artist || tr.album || "Fișier Local";
    const rowImg = el.querySelector(".mp-tr-cov-box img");
    if (rowImg) {
      rowImg.onerror = () => {
        const box = el.querySelector(".mp-tr-cov-box");
        if (box) box.innerHTML = SVG_NOTE_FALLBACK;
      };
    }
    el.onclick = (e) => {
      if (e.target.closest("button")) return;
      playTrackFromPlaylist(masterIdx, true);
    };
    el.querySelector(".tr-rm").onclick = (e) => {
      e.stopPropagation();
      removeOrDeleteTrack(tr.path, false);
    };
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
  $("playerArtist").textContent = artist || "NOXTRIX";
  $("playerCover").src = covResolved;

  $("mpNowTitle").textContent = title || "Melodie";
  $("mpNowArtist").textContent = artist || "NOXTRIX";
  if ($("mpNowFormatText")) $("mpNowFormatText").textContent = formatBadge;
  else if ($("mpNowFormatBadge")) $("mpNowFormatBadge").textContent = formatBadge;

  const matchedTrack = filePath ? state.playerTracks.find((t) => t.path === filePath) : null;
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

  updatePlayerTelemetry(
    matchedTrack || {
      format: String(formatBadge || "AUDIO").split("•")[0].trim(),
      is_video: Boolean(isVideo),
    }
  );
  syncPlaybackProfileUI();
  updateMpAmbientBackdrop(cover || "");
  if ($("mpVinylImg")) $("mpVinylImg").src = covResolved;
  syncMpLikeButtonUI();
  loadMpWaveformForTrack(filePath || streamUrl || title, streamUrl, {
    isVideo: Boolean(isVideo),
    fileSizeMb: matchedTrack ? matchedTrack.file_size_mb : 0,
  });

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
  $("dlPreviewBtnText").textContent = "Preview";

  const tr = state.playerTracks[masterIdx];
  state.currentPlayingFilePath = tr.path;
  renderPlayerPlaylist();

  if (!autoPlay) {
    $("mpNowTitle").textContent = tr.title;
    $("mpNowArtist").textContent = tr.artist || "Fișier Local";
    updateMpAmbientBackdrop(tr.cover_url || "");
    if ($("mpVinylImg")) $("mpVinylImg").src = resolveCoverSrc(tr.cover_url);
    updatePlayerTelemetry(tr);
    syncMpLikeButtonUI();
    if ($("mpCurTime")) $("mpCurTime").textContent = "00:00";
    if ($("mpDurTime")) $("mpDurTime").textContent = formatDuration(tr.duration || 0);
    loadMpWaveformForTrack(tr.path, resolveMediaStreamSrc(tr.path), {
      isVideo: Boolean(tr.is_video),
      fileSizeMb: tr.file_size_mb || 0,
    });
    renderPlayerLyrics(tr.lyrics_synced, tr.lyrics_plain);
    return;
  }

  await playInDockedAndMainPlayer({
    token: myToken,
    streamUrl: resolveMediaStreamSrc(tr.path),
    filePath: tr.path,
    title: tr.title,
    artist: tr.artist || tr.album || "NOXTRIX",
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
  if ($("btnPlayerBypassFx")) {
    $("btnPlayerBypassFx").textContent = state.playerFxBypass ? "DSP: Oprit (Original)" : `DSP: ${describeFxShort(f)}`;
    $("btnPlayerBypassFx").classList.toggle("active-fx", activeFx);
  }
  if ($("btnDockFxQuick")) {
    $("btnDockFxQuick").textContent = activeFx ? `FX • ${describeFxShort(f)}` : "FX";
    $("btnDockFxQuick").classList.toggle("active", activeFx);
  }
  if (typeof updatePlayerTelemetry === "function") updatePlayerTelemetry();

  if (playerDsp) playerDsp.applyFx(state.playerFx, state.playerFxBypass);
}

/* ==================== STUDIO EFECTE (#viewFx — OBSIDIAN MONOLITH 2026) ==================== */
const FX_EQ_FMIN = 20;
const FX_EQ_FMAX = 20000;
const FX_EQ_FS = 48000;
const FX_EQ_Q = 1.1;

let fxEqDisplayBands = [0, 0, 0, 0, 0];
let fxEqTargetBands = [0, 0, 0, 0, 0];
let fxEqHoverBand = -1;
let fxEqDragBand = -1;
let fxEqAnimRaf = null;
let fxEqLastLayout = null;

let fxWaveHoverRatio = -1;
let fxWaveScrubbing = false;

function getFxAccentRgb() {
  try {
    const raw = getComputedStyle(document.documentElement).getPropertyValue("--accent-rgb").trim();
    if (raw) {
      const parts = raw.split(",").map((s) => Math.round(Number(s.trim())));
      if (parts.length === 3 && parts.every((n) => Number.isFinite(n))) return parts;
    }
  } catch (_) {}
  return (state.targetColor1 || state.curColor1 || [16, 185, 129]).map(Math.round);
}

function formatFxClock(sec) {
  const s = Math.max(0, Math.floor(Number(sec) || 0));
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const rem = s % 60;
  if (hrs > 0) return `${hrs}:${String(mins).padStart(2, "0")}:${String(rem).padStart(2, "0")}`;
  return `${String(mins).padStart(2, "0")}:${String(rem).padStart(2, "0")}`;
}

function formatFxSampleRateKHz(sr) {
  const n = Number(sr || 0);
  if (!n || n < 8000) return "48 kHz";
  const khz = n / 1000;
  return `${Number.isInteger(khz) ? khz : khz.toFixed(1)} kHz`;
}

function formatFxTrackFormat(tr) {
  if (!tr) return "AUDIO";
  if (tr.format && String(tr.format).trim()) return String(tr.format).trim().toUpperCase();
  const src = String(tr.file_name || tr.path || "");
  const m = src.match(/\.([a-z0-9]{2,5})$/i);
  return m ? m[1].toUpperCase() : "AUDIO";
}

function formatFxTrackSub(tr) {
  const fmt = formatFxTrackFormat(tr);
  const sr = formatFxSampleRateKHz(tr && tr.sample_rate);
  return `${fmt} • ${sr}`;
}

function formatFxTelemetry(tr) {
  const sr = formatFxSampleRateKHz(tr && tr.sample_rate);
  return `${sr} • 32-bit Float • Stereo (2.0)`;
}

function formatFxEqDbLabel(val) {
  const v = Math.round(Number(val || 0) * 2) / 2;
  if (Math.abs(v) < 0.05) return "0 dB";
  const str = Number.isInteger(v) ? `${v}.0` : v.toFixed(1);
  return `${v > 0 ? "+" : ""}${str} dB`;
}

function getActiveFxTrack() {
  if (state.activeFxIndex < 0 || state.activeFxIndex >= state.fxTracks.length) return null;
  return state.fxTracks[state.activeFxIndex];
}

function getCurrentFxConfig() {
  const tr = getActiveFxTrack();
  return tr ? tr.fx : state.fxDraft;
}

function computePeakingBandDb(freq, centerFreq, gainDb, Q = FX_EQ_Q) {
  if (Math.abs(gainDb) < 0.01) return 0;
  const w0 = (2 * Math.PI * centerFreq) / FX_EQ_FS;
  const w = (2 * Math.PI * Math.min(freq, FX_EQ_FS * 0.49)) / FX_EQ_FS;
  const A = Math.pow(10, gainDb / 40);
  const alpha = Math.sin(w0) / (2 * Q);
  const cosW0 = Math.cos(w0);

  const b0 = 1 + alpha * A;
  const b1 = -2 * cosW0;
  const b2 = 1 - alpha * A;
  const a0 = 1 + alpha / A;
  const a1 = -2 * cosW0;
  const a2 = 1 - alpha / A;

  const c1 = Math.cos(w), s1 = Math.sin(w);
  const c2 = Math.cos(2 * w), s2 = Math.sin(2 * w);
  const numRe = b0 + b1 * c1 + b2 * c2;
  const numIm = -b1 * s1 - b2 * s2;
  const denRe = a0 + a1 * c1 + a2 * c2;
  const denIm = -a1 * s1 - a2 * s2;
  const mag2 = (numRe * numRe + numIm * numIm) / Math.max(1e-12, denRe * denRe + denIm * denIm);
  return 10 * Math.log10(Math.max(1e-12, mag2));
}

function computeTotalEqDb(freq, bands) {
  let sum = 0;
  for (let i = 0; i < EQ_FREQS.length; i++) {
    sum += computePeakingBandDb(freq, EQ_FREQS[i], Number(bands[i] || 0), FX_EQ_Q);
  }
  return Math.max(-15, Math.min(15, sum));
}

function drawFxParamEqCanvas() {
  const canvas = $("fxParamEqCanvas");
  const stage = $("fxParamEqStage");
  if (!canvas || !stage) return;
  const rect = stage.getBoundingClientRect();
  if (rect.width < 40 || rect.height < 40) return;

  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const cssW = rect.width;
  const cssH = rect.height;
  const targetW = Math.round(cssW * dpr);
  const targetH = Math.round(cssH * dpr);
  if (canvas.width !== targetW || canvas.height !== targetH) {
    canvas.width = targetW;
    canvas.height = targetH;
  }

  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  ctx.save();
  ctx.scale(dpr, dpr);
  ctx.clearRect(0, 0, cssW, cssH);

  const [r, g, b] = getFxAccentRgb();
  const padL = 44;
  const padR = 16;
  const padT = 12;
  const padB = 12;
  const plotW = Math.max(40, cssW - padL - padR);
  const plotH = Math.max(40, cssH - padT - padB);

  const logMin = Math.log10(FX_EQ_FMIN);
  const logMax = Math.log10(FX_EQ_FMAX);
  const xOfFreq = (freq) => padL + ((Math.log10(freq) - logMin) / (logMax - logMin)) * plotW;
  const freqOfX = (x) => Math.pow(10, logMin + ((x - padL) / plotW) * (logMax - logMin));
  const yOfDb = (db) => padT + ((12 - Math.max(-12, Math.min(12, db))) / 24) * plotH;
  const dbOfY = (y) => {
    const raw = 12 - ((y - padT) / plotH) * 24;
    return Math.max(-12, Math.min(12, Math.round(raw * 2) / 2));
  };
  const yZero = yOfDb(0);

  // Horizontal dB gridlines (+12, +6, 0, -6, -12)
  const dbTicks = [12, 6, 0, -6, -12];
  ctx.font = "500 9.5px 'JetBrains Mono', monospace";
  ctx.textAlign = "right";
  ctx.textBaseline = "middle";
  for (const db of dbTicks) {
    const y = Math.round(yOfDb(db)) + 0.5;
    ctx.beginPath();
    ctx.moveTo(padL, y);
    ctx.lineTo(padL + plotW, y);
    ctx.strokeStyle = db === 0 ? "rgba(255, 255, 255, 0.14)" : "rgba(255, 255, 255, 0.045)";
    ctx.lineWidth = 1;
    ctx.stroke();

    if (db === 12 || db === 0 || db === -12) {
      ctx.fillStyle = db === 0 ? "rgba(226, 232, 240, 0.52)" : "rgba(148, 163, 184, 0.42)";
      ctx.fillText(db > 0 ? `+${db} dB` : `${db} dB`, padL - 8, y);
    }
  }

  // Vertical frequency gridlines for the 5 bands
  const nodeCoords = [];
  for (let i = 0; i < EQ_FREQS.length; i++) {
    const x = xOfFreq(EQ_FREQS[i]);
    const isHot = i === fxEqHoverBand || i === fxEqDragBand;
    ctx.beginPath();
    ctx.moveTo(Math.round(x) + 0.5, padT);
    ctx.lineTo(Math.round(x) + 0.5, padT + plotH);
    ctx.strokeStyle = isHot ? `rgba(${r}, ${g}, ${b}, 0.26)` : "rgba(255, 255, 255, 0.045)";
    ctx.lineWidth = 1;
    ctx.stroke();

    const bandTotalDb = computeTotalEqDb(EQ_FREQS[i], fxEqDisplayBands);
    nodeCoords.push({ idx: i, x, y: yOfDb(bandTotalDb), db: fxEqDisplayBands[i] });
  }

  // Sample smooth acoustic frequency response curve
  const steps = Math.max(140, Math.min(240, Math.round(plotW / 3)));
  const pts = [];
  for (let s = 0; s <= steps; s++) {
    const t = s / steps;
    const x = padL + t * plotW;
    const f = freqOfX(x);
    const db = computeTotalEqDb(f, fxEqDisplayBands);
    pts.push({ x, y: yOfDb(db) });
  }

  // Translucent FabFilter-style gradient fill between curve and 0 dB center line
  const maxAbsDb = Math.max(2.5, ...pts.map((p) => Math.abs((12 - ((p.y - padT) / plotH) * 24))));
  const spanRatio = Math.min(0.49, (maxAbsDb / 12) * 0.48);
  const grad = ctx.createLinearGradient(0, padT, 0, padT + plotH);
  grad.addColorStop(0.0, `rgba(${r}, ${g}, ${b}, 0.30)`);
  grad.addColorStop(Math.max(0.02, 0.5 - spanRatio), `rgba(${r}, ${g}, ${b}, 0.24)`);
  grad.addColorStop(0.47, `rgba(${r}, ${g}, ${b}, 0.05)`);
  grad.addColorStop(0.5, `rgba(${r}, ${g}, ${b}, 0.015)`);
  grad.addColorStop(0.53, `rgba(${r}, ${g}, ${b}, 0.05)`);
  grad.addColorStop(Math.min(0.98, 0.5 + spanRatio), `rgba(${r}, ${g}, ${b}, 0.22)`);
  grad.addColorStop(1.0, `rgba(${r}, ${g}, ${b}, 0.28)`);

  ctx.beginPath();
  ctx.moveTo(pts[0].x, yZero);
  for (const p of pts) ctx.lineTo(p.x, p.y);
  ctx.lineTo(pts[pts.length - 1].x, yZero);
  ctx.closePath();
  ctx.fillStyle = grad;
  ctx.fill();

  // Subtle corner edge frequency markers (20Hz / 20kHz)
  ctx.font = "500 9px 'JetBrains Mono', monospace";
  ctx.fillStyle = "rgba(148, 163, 184, 0.34)";
  ctx.textAlign = "left";
  ctx.textBaseline = "bottom";
  ctx.fillText("20Hz", padL + 2, padT + plotH - 1);
  ctx.textAlign = "right";
  ctx.fillText("20kHz", padL + plotW - 2, padT + plotH - 1);

  // Main smooth frequency response stroke in var(--accent)
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(pts[0].x, pts[0].y);
  for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
  ctx.strokeStyle = `rgb(${r}, ${g}, ${b})`;
  ctx.lineWidth = 2.5;
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  ctx.shadowColor = `rgba(${r}, ${g}, ${b}, 0.55)`;
  ctx.shadowBlur = 10;
  ctx.stroke();
  ctx.restore();

  // Draw the 5 draggable FabFilter-style glowing nodes directly on the curve
  for (const nd of nodeCoords) {
    const active = nd.idx === fxEqDragBand || nd.idx === fxEqHoverBand;
    const nonZero = Math.abs(nd.db) >= 0.1;

    // Outer ambient glow ring
    ctx.beginPath();
    ctx.arc(nd.x, nd.y, active ? 13 : (nonZero ? 10.5 : 9), 0, Math.PI * 2);
    ctx.fillStyle = `rgba(${r}, ${g}, ${b}, ${active ? 0.34 : (nonZero ? 0.22 : 0.14)})`;
    ctx.fill();

    // Crisp node core with accent ring
    ctx.beginPath();
    ctx.arc(nd.x, nd.y, active ? 6 : 5, 0, Math.PI * 2);
    ctx.fillStyle = "#ffffff";
    ctx.fill();
    ctx.lineWidth = 2.4;
    ctx.strokeStyle = `rgb(${r}, ${g}, ${b})`;
    ctx.stroke();

    // Floating value pill above node while actively dragging
    if (nd.idx === fxEqDragBand) {
      const txt = formatFxEqDbLabel(nd.db);
      ctx.font = "600 10px 'JetBrains Mono', monospace";
      const tw = ctx.measureText(txt).width + 12;
      const th = 19;
      const bx = Math.max(padL + 2, Math.min(padL + plotW - tw - 2, nd.x - tw / 2));
      const by = nd.y - 28 < 2 ? nd.y + 13 : nd.y - 28;
      ctx.fillStyle = "rgba(5, 6, 8, 0.92)";
      ctx.strokeStyle = `rgba(${r}, ${g}, ${b}, 0.65)`;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.roundRect(bx, by, tw, th, 5);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = "#ffffff";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(txt, bx + tw / 2, by + th / 2 + 0.5);
    }
  }

  ctx.restore();
  fxEqLastLayout = { padL, padR, padT, padB, plotW, plotH, cssW, cssH, nodeCoords, dbOfY, xOfFreq };

  // Align the 5 readout labels below the canvas directly under each node
  const readoutRow = $("studioEqBands");
  if (readoutRow) {
    readoutRow.querySelectorAll(".fx-eq-readout-item").forEach((item) => {
      const bi = Number(item.dataset.band);
      if (nodeCoords[bi]) {
        item.style.left = `${nodeCoords[bi].x.toFixed(1)}px`;
      }
      item.classList.toggle("is-active", bi === fxEqDragBand || bi === fxEqHoverBand);
    });
  }
}

function animateFxEqLoop() {
  fxEqAnimRaf = null;
  let needsMore = false;
  for (let i = 0; i < 5; i++) {
    const diff = fxEqTargetBands[i] - fxEqDisplayBands[i];
    if (Math.abs(diff) > 0.03) {
      fxEqDisplayBands[i] += diff * 0.24;
      needsMore = true;
    } else {
      fxEqDisplayBands[i] = fxEqTargetBands[i];
    }
  }
  drawFxParamEqCanvas();
  if (needsMore) {
    fxEqAnimRaf = requestAnimationFrame(animateFxEqLoop);
  }
}

function syncVerticalEqFadersUI(bands, animate = true) {
  for (let i = 0; i < 5; i++) {
    const val = Math.max(-12, Math.min(12, Number((bands && bands[i]) || 0)));
    fxEqTargetBands[i] = val;
    if (!animate) fxEqDisplayBands[i] = val;
    const lbl = $(`eqVal${i}`);
    if (lbl) lbl.textContent = formatFxEqDbLabel(val);
    const item = document.querySelector(`#studioEqBands .fx-eq-readout-item[data-band="${i}"]`);
    if (item) item.classList.toggle("is-nonzero", Math.abs(val) >= 0.1);
  }
  if (animate) {
    if (!fxEqAnimRaf) fxEqAnimRaf = requestAnimationFrame(animateFxEqLoop);
  } else {
    if (fxEqAnimRaf) { cancelAnimationFrame(fxEqAnimRaf); fxEqAnimRaf = null; }
    drawFxParamEqCanvas();
  }
}

function syncFxSlidersFromTrack(opts = {}) {
  const animateEq = opts.animateEq !== false;
  const tr = getActiveFxTrack();
  const fx = tr ? tr.fx : state.fxDraft;

  if ($("fxTrackNameInput")) {
    $("fxTrackNameInput").value = tr ? tr.custom_name : "Nicio melodie selectată";
  }
  if ($("fxPipelineSub")) {
    $("fxPipelineSub").textContent = formatFxTelemetry(tr);
  }

  $("fxRangeSpeed").value = fx.speed;
  $("fxValSpeed").textContent = `${Number(fx.speed || 1).toFixed(2)}x`;
  $("fxRangeReverb").value = fx.reverb;
  $("fxValReverb").textContent = `${Math.round(fx.reverb || 0)}%`;

  $("fxChkPitch").checked = Boolean(fx.pitch_enabled);
  $("fxRangePitch").disabled = !fx.pitch_enabled;
  $("fxRangePitch").value = fx.pitch_semitones;
  const pitchNum = Number(fx.pitch_semitones || 0);
  const pitchStr = Number.isInteger(pitchNum) ? `${pitchNum}.0` : pitchNum.toFixed(1);
  $("fxValPitch").textContent = fx.pitch_enabled ? `${pitchNum > 0 ? "+" : ""}${pitchStr} st` : "OFF";

  $("fxRangeBass").value = fx.bass_boost;
  $("fxValBass").textContent = `+${Math.round(fx.bass_boost || 0)}%`;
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
  syncVerticalEqFadersUI(bands, animateEq);

  Array.from($("fxStudioPresets").querySelectorAll(".fx-p-btn")).forEach((b) => {
    b.classList.toggle("active", b.dataset.fxpreset === fx.preset && fx.preset !== "none");
  });
  if ($("fxCustomPresetsRow")) {
    Array.from($("fxCustomPresetsRow").querySelectorAll(".user-preset-pill")).forEach((p) => {
      p.classList.toggle("active", Boolean(p.dataset.customPresetId && p.dataset.customPresetId === fx.preset));
    });
  }

  // Sync Master DSP pill + A/B Original comparison pill
  state.fxBypass = !state.fxDspEnabled || state.fxABOriginal;
  const dspBtn = $("btnFxBypassToggle");
  const dspLbl = $("fxDspStatusText");
  if (dspBtn) dspBtn.classList.toggle("active-fx", state.fxDspEnabled && !state.fxABOriginal);
  if (dspLbl) dspLbl.textContent = state.fxDspEnabled ? "DSP: Activ" : "DSP: Oprit";

  const abBtn = $("btnFxABCompare");
  const abLbl = $("fxABCompareLabel");
  if (abBtn) abBtn.classList.toggle("is-original", state.fxABOriginal);
  if (abLbl) abLbl.textContent = state.fxABOriginal ? "A/B: Original" : "A/B Original";

  if (fxStudioDsp) fxStudioDsp.applyFx(fx, state.fxBypass);

  const fxAudio = $("fxAudioElement");
  if (tr) {
    const baseDur = tr.duration || fxAudio.duration || 0;
    const sp = state.fxBypass ? 1.0 : fx.speed || 1.0;
    $("fxTotalTime").textContent = formatFxClock(baseDur / sp);
    $("fxCurTime").textContent = formatFxClock((fxAudio.currentTime || 0) / sp);
  } else {
    $("fxTotalTime").textContent = "00:00";
    $("fxCurTime").textContent = "00:00";
  }
  drawFxWaveform();
}

function renderFxFilesList() {
  const wrap = $("fxFilesList");
  const empty = $("fxEmptyState");
  const countEl = $("fxQueueCount");
  const fxAudio = $("fxAudioElement");
  const isPlayingFx = Boolean(fxAudio && !fxAudio.paused && fxAudio.src);

  if (countEl) {
    const n = state.fxTracks.length;
    countEl.textContent = n === 0 ? "Nicio piesă" : (n === 1 ? "1 piesă" : `${n} piese`);
  }

  Array.from(wrap.querySelectorAll(".fx-file-item")).forEach((n) => n.remove());

  if (!state.fxTracks.length) {
    empty.hidden = false;
    return;
  }
  empty.hidden = true;

  state.fxTracks.forEach((tr, idx) => {
    const isActive = idx === state.activeFxIndex;
    const el = document.createElement("div");
    el.className = `fx-file-item ${isActive ? "active" : ""} ${isActive && isPlayingFx ? "is-playing" : ""}`;
    el.innerHTML = `
      <div class="fx-fi-meta">
        <div class="fx-fi-name"></div>
        <div class="fx-fi-sub"></div>
      </div>
      <div class="fx-fi-right">
        ${isActive ? '<span class="fx-fi-wave" aria-hidden="true"><i></i><i></i><i></i><i></i></span>' : ""}
        <button type="button" class="fx-rm-btn" title="Elimină" aria-label="Elimină piesa">${SVG_CLOSE}</button>
      </div>
    `;
    const displayTitle = tr.title && tr.artist
      ? `${tr.title} — ${tr.artist}`
      : (tr.custom_name ? tr.custom_name.replace(/\.[^.]+$/, "") : tr.file_name);
    el.querySelector(".fx-fi-name").textContent = displayTitle;
    el.querySelector(".fx-fi-sub").textContent = formatFxTrackSub(tr);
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
        syncFxSlidersFromTrack({ animateEq: true });
      }
      renderFxFilesList();
    };
    wrap.appendChild(el);
  });
}

async function decodeFxTrackPeaksAsync(tr) {
  if (!tr || tr._decodingPeaks || (tr.peaks && tr.peaks.length >= 32)) return;
  tr._decodingPeaks = true;
  try {
    const url = resolveMediaStreamSrc(tr.path);
    const resp = await fetch(url);
    if (!resp.ok) return;
    const buf = await resp.arrayBuffer();
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    const tmpCtx = new AudioCtx();
    const decoded = await tmpCtx.decodeAudioData(buf);
    const ch = decoded.getChannelData(0);
    const numBars = 150;
    const step = Math.max(1, Math.floor(ch.length / numBars));
    const peaks = [];
    let maxPk = 0.001;
    for (let i = 0; i < numBars; i++) {
      let pk = 0;
      const start = i * step;
      const end = Math.min(ch.length, start + step);
      for (let j = start; j < end; j += 4) {
        const a = Math.abs(ch[j]);
        if (a > pk) pk = a;
      }
      peaks.push(pk);
      if (pk > maxPk) maxPk = pk;
    }
    tr.peaks = peaks.map((p) => Math.max(0.08, Math.min(1, Math.pow(p / maxPk, 0.82))));
    if (!tr.duration && decoded.duration) tr.duration = decoded.duration;
    tmpCtx.close().catch(() => {});
    if (getActiveFxTrack() === tr) drawFxWaveform();
  } catch (_) {
  } finally {
    tr._decodingPeaks = false;
  }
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
  if (!tr.peaks || tr.peaks.length < 32) {
    decodeFxTrackPeaksAsync(tr);
  }
  renderFxFilesList();
  syncFxSlidersFromTrack({ animateEq: true });
  if (autoPlay) {
    ensureFxStudioDsp().then(() => {
      stopAllAudioExcept("fxStudio");
      audio.play().catch(() => {});
    });
  }
}

function resamplePeaks(src, count) {
  if (!src || !src.length) {
    return Array.from({ length: count }, (_, i) => {
      const env = Math.sin((i / Math.max(1, count - 1)) * Math.PI);
      const wave = 0.24 + 0.36 * Math.abs(Math.sin(i * 0.23)) + 0.24 * Math.abs(Math.cos(i * 0.61));
      return Math.max(0.10, Math.min(0.95, wave * (0.45 + 0.55 * env)));
    });
  }
  if (src.length === count) return src;
  const out = new Array(count);
  const ratio = src.length / count;
  for (let i = 0; i < count; i++) {
    const start = Math.floor(i * ratio);
    const end = Math.max(start + 1, Math.floor((i + 1) * ratio));
    let sum = 0, mx = 0;
    for (let j = start; j < end && j < src.length; j++) {
      const v = Number(src[j]) || 0.1;
      sum += v;
      if (v > mx) mx = v;
    }
    const avg = sum / Math.max(1, end - start);
    out[i] = Math.max(0.08, Math.min(1, avg * 0.55 + mx * 0.45));
  }
  return out;
}

function drawFxWaveform() {
  const canvas = $("fxWaveformCanvas");
  if (!canvas) return;
  const rect = canvas.getBoundingClientRect();
  if (rect.width < 20 || rect.height < 10) return;

  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const cssW = rect.width;
  const cssH = rect.height;
  const targetW = Math.round(cssW * dpr);
  const targetH = Math.round(cssH * dpr);
  if (canvas.width !== targetW || canvas.height !== targetH) {
    canvas.width = targetW;
    canvas.height = targetH;
  }

  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  ctx.save();
  ctx.scale(dpr, dpr);
  ctx.clearRect(0, 0, cssW, cssH);

  const [r, g, b] = getFxAccentRgb();
  const tr = getActiveFxTrack();
  const audio = $("fxAudioElement");
  const totalDur = (audio && Number.isFinite(audio.duration) && audio.duration > 0) ? audio.duration : (tr && tr.duration ? tr.duration : 0);
  const prog = tr && totalDur > 0 ? Math.min(1, Math.max(0, (audio.currentTime || 0) / totalDur)) : 0;

  const numBars = Math.max(96, Math.min(156, Math.round(cssW / 5.4)));
  const peaks = resamplePeaks(tr && tr.peaks && tr.peaks.length ? tr.peaks : null, numBars);

  const gap = 2;
  const barW = Math.max(1.8, (cssW - gap * (numBars - 1)) / numBars);
  const maxBarH = cssH - 6;

  for (let i = 0; i < numBars; i++) {
    const ratio = i / Math.max(1, numBars - 1);
    const bh = Math.max(3, peaks[i] * maxBarH);
    const x = i * (barW + gap);
    const y = (cssH - bh) / 2;

    if (tr && ratio <= prog) {
      const proximity = Math.max(0, 1 - (prog - ratio) * 6);
      ctx.fillStyle = `rgba(${r}, ${g}, ${b}, ${(0.82 + proximity * 0.18).toFixed(2)})`;
    } else if (fxWaveHoverRatio >= 0 && ratio <= fxWaveHoverRatio && tr) {
      ctx.fillStyle = `rgba(${r}, ${g}, ${b}, 0.34)`;
    } else {
      ctx.fillStyle = "rgba(255, 255, 255, 0.16)";
    }

    ctx.beginPath();
    ctx.roundRect(x, y, barW, bh, Math.min(2, barW / 2));
    ctx.fill();
  }

  // Hover vertical indicator line
  if (fxWaveHoverRatio >= 0 && fxWaveHoverRatio <= 1) {
    const hx = Math.round(fxWaveHoverRatio * cssW) + 0.5;
    ctx.beginPath();
    ctx.moveTo(hx, 2);
    ctx.lineTo(hx, cssH - 2);
    ctx.strokeStyle = "rgba(255, 255, 255, 0.28)";
    ctx.lineWidth = 1;
    ctx.stroke();
  }

  // Crisp vertical playhead line
  if (tr && prog > 0.0005) {
    const px = Math.min(cssW - 1, Math.max(1, prog * cssW));
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(px, 1);
    ctx.lineTo(px, cssH - 1);
    ctx.strokeStyle = "#ffffff";
    ctx.lineWidth = 1.6;
    ctx.shadowColor = `rgba(${r}, ${g}, ${b}, 0.85)`;
    ctx.shadowBlur = 7;
    ctx.stroke();
    ctx.restore();
  }

  ctx.restore();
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
      syncFxSlidersFromTrack({ animateEq: true });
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
  const activeFx = getCurrentFxConfig();
  for (const p of state.customPresets) {
    const pill = document.createElement("button");
    pill.type = "button";
    pill.className = `user-preset-pill ${activeFx && activeFx.preset === p.id ? "active" : ""}`;
    pill.dataset.customPresetId = p.id;
    pill.innerHTML = `<span></span><span class="del-p" title="Șterge">✕</span>`;
    pill.firstElementChild.textContent = p.name;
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
      const nextFx = cloneFx({ ...p.fx, preset: p.id });
      if (tr) {
        tr.fx = nextFx;
        const cleanTitle = tr.title || tr.file_name.replace(/\.[^.]+$/, "");
        tr.custom_name = `${cleanTitle} (${p.name}).mp3`;
      } else {
        state.fxDraft = nextFx;
      }
      state.fxDspEnabled = true;
      state.fxABOriginal = false;
      renderFxFilesList();
      syncFxSlidersFromTrack({ animateEq: true });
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

/* ==================== AI STEM SPLITTER (#viewStems — OBSIDIAN MONOLITH 2026) ==================== */
let stemMeterAudioCtx = null;
let stemMeterRafId = null;
let stemWaveHoverRatio = -1;
let stemWaveScrubbing = false;

const STEM_LANE_META = {
  vocals: {
    title: "Voce",
    sub: "Acapella",
    icon: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z"/><path d="M19 10v2a7 7 0 0 1-14 0v-2"/><line x1="12" x2="12" y1="19" y2="22"/></svg>`,
  },
  drums: {
    title: "Tobe",
    sub: "Drums",
    icon: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><ellipse cx="12" cy="9" rx="9" ry="4"/><path d="M3 9v6c0 2.2 4 4 9 4s9-1.8 9-4V9"/><path d="m7 4 4 4"/><path d="m17 4-4 4"/></svg>`,
  },
  bass: {
    title: "Bass",
    sub: "Sub & Low",
    icon: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="2" width="16" height="20" rx="2"/><circle cx="12" cy="14" r="4"/><line x1="12" x2="12.01" y1="6" y2="6"/></svg>`,
  },
  other: {
    title: "Melodie",
    sub: "Instrumental & Synth",
    icon: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/></svg>`,
  },
  instrumental: {
    title: "Instrumental",
    sub: "Karaoke",
    icon: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/></svg>`,
  },
};

function getStemChannelMeta(stemObj) {
  const key = String((stemObj && stemObj.id) || "").toLowerCase();
  if (STEM_LANE_META[key]) return STEM_LANE_META[key];
  const cleanLabel = String((stemObj && stemObj.label) || key || "Canal").replace(/^[^\wA-Za-zĂÂÎȘȚăâîșț]+\s*/, "");
  return {
    title: cleanLabel,
    sub: stemObj && stemObj.file_size_mb ? `${stemObj.file_size_mb} MB` : "Audio Stem",
    icon: STEM_LANE_META.other.icon,
  };
}

function syncStemsFormatToMix() {
  const sel = $("stemsFormatSelect");
  const mixFmt = $("stemMixFormat");
  if (!sel || !mixFmt) return;
  const v = String(sel.value || "wav24").toLowerCase();
  if (v === "wav24") mixFmt.value = "wav:24bit";
  else if (v === "wav") mixFmt.value = "wav:16bit";
  else if (v === "flac") mixFmt.value = "flac:24bit";
  else if (v === "mp3") mixFmt.value = "mp3:320";
  else mixFmt.value = "wav:24bit";
}

function updateStemsModeLabels() {
  const is4 = state.stemMixerJob
    ? (state.stemMixerJob.mode === "4stems" || (state.stemMixerJob.stems || []).length >= 4)
    : state.stemMode === "4stems";
  if ($("stemsConsoleKicker")) {
    $("stemsConsoleKicker").textContent = is4 ? "4-CHANNEL STUDIO STEM CONSOLE" : "2-CHANNEL STEM CONSOLE";
  }
  if ($("stemExportZipLabel")) {
    $("stemExportZipLabel").textContent = is4 ? "Toate 4 Canalele (.ZIP)" : "Toate 2 Canalele (.ZIP)";
  }
}

function updateStemsSourceCard() {
  const box = $("stemsSourceBox");
  const emptyEl = $("stemsSrcEmpty");
  const loadedEl = $("stemsSrcLoaded");
  const titleEl = $("stemsSelectedTitle");
  const techEl = $("stemsSelectedTech");
  const pathEl = $("stemsSelectedPath");
  const covImg = $("stemsSelectedCover");
  const covFb = $("stemsSelectedCoverFallback");
  const pickLbl = $("stemsPickFileLabel");

  const hasTrack = Boolean(state.stemSourcePath);
  if (box) box.classList.toggle("has-track", hasTrack);
  if (emptyEl) emptyEl.hidden = hasTrack;
  if (loadedEl) loadedEl.hidden = !hasTrack;
  if (pickLbl) pickLbl.textContent = hasTrack ? "Schimbă Piesa" : "Alege Melodie din PC";
  if (pathEl) pathEl.textContent = state.stemSourcePath || "";

  if (!hasTrack) return;

  const meta = state.stemSourceMeta || {};
  const titleStr = meta.title || state.stemSourceTitle || state.stemSourcePath.split(/[/\\]/).pop();
  const artistStr = meta.artist && String(meta.artist).trim() && meta.artist !== "Fișier Local" ? String(meta.artist).trim() : "";
  if (titleEl) {
    titleEl.textContent = artistStr && !titleStr.toLowerCase().includes(artistStr.toLowerCase())
      ? `${titleStr} — ${artistStr}`
      : titleStr;
  }

  const extFmt = (meta.format && String(meta.format).toUpperCase())
    || (String(state.stemSourcePath).match(/\.([a-z0-9]{2,5})$/i)?.[1] || "AUDIO").toUpperCase();
  const srTxt = formatFxSampleRateKHz(meta.sample_rate || 44100);
  const durTxt = formatFxClock(meta.duration || (state.stemMixerJob && state.stemMixerJob.duration) || 0);
  if (techEl) techEl.textContent = `${extFmt} • ${srTxt} • ${durTxt}`;

  if (covImg && covFb) {
    const rawCov = meta.cover_url || meta.thumbnail || "";
    if (rawCov) {
      covImg.onerror = () => { covImg.hidden = true; covFb.hidden = false; };
      covImg.onload = () => { covImg.hidden = false; covFb.hidden = true; };
      covImg.src = rawCov;
      covImg.hidden = false;
      covFb.hidden = true;
    } else {
      covImg.hidden = true;
      covImg.removeAttribute("src");
      covFb.hidden = false;
    }
  }
}

function sendPathToStemSplitter(filePath, title = "", meta = null) {
  state.stemSourcePath = filePath;
  state.stemSourceTitle = title || filePath.split(/[/\\]/).pop();
  state.stemSourceMeta = meta ? { ...meta, title: meta.title || state.stemSourceTitle } : { title: state.stemSourceTitle };
  updateStemsSourceCard();
  if (!state.stemMixerJob && state.stemSourceMeta.duration) {
    $("stemsDurTime").textContent = formatFxClock(state.stemSourceMeta.duration);
  }
  switchView("stems");

  // Enrich cover, artist, sample rate, duration & waveform peaks lazily if not already present
  if (filePath && (!state.stemSourceMeta.sample_rate || !state.stemSourceMeta.peaks)) {
    const reqPath = filePath;
    fetch(`/api/fx/inspect?path=${encodeURIComponent(reqPath)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((info) => {
        if (!info || state.stemSourcePath !== reqPath) return;
        state.stemSourceMeta = { ...state.stemSourceMeta, ...info };
        updateStemsSourceCard();
        if (!state.stemMixerJob && info.duration) {
          $("stemsDurTime").textContent = formatFxClock(info.duration);
        }
        if (state.activeView === "stems") drawStemsWaveform();
      })
      .catch(() => {});
  }
}

function attachStemWebAudioMeter(stemState) {
  if (!stemState || !stemState.audioEl || stemState._meterAttached) return;
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    if (!stemMeterAudioCtx) stemMeterAudioCtx = new AudioCtx();
    const src = stemMeterAudioCtx.createMediaElementSource(stemState.audioEl);
    const gainNode = stemMeterAudioCtx.createGain();
    const splitter = stemMeterAudioCtx.createChannelSplitter(2);
    const analyserL = stemMeterAudioCtx.createAnalyser();
    const analyserR = stemMeterAudioCtx.createAnalyser();
    analyserL.fftSize = 256;
    analyserR.fftSize = 256;
    analyserL.smoothingTimeConstant = 0.72;
    analyserR.smoothingTimeConstant = 0.72;

    src.connect(gainNode);
    gainNode.connect(stemMeterAudioCtx.destination);
    gainNode.connect(splitter);
    splitter.connect(analyserL, 0);
    splitter.connect(analyserR, 1);

    stemState.audioEl.volume = 1.0;
    stemState.gainNode = gainNode;
    stemState.analyserL = analyserL;
    stemState.analyserR = analyserR;
    stemState._bufL = new Uint8Array(analyserL.fftSize);
    stemState._bufR = new Uint8Array(analyserR.fftSize);
    stemState._meterAttached = true;
  } catch (_) {
    stemState._meterAttached = false;
  }
}

function zeroAllStemMeters() {
  for (const s of state.stemAudios) {
    if (s.meterL) s.meterL.style.width = "0%";
    if (s.meterR) s.meterR.style.width = "0%";
  }
}

function stopStemMeterLoop() {
  if (stemMeterRafId) {
    cancelAnimationFrame(stemMeterRafId);
    stemMeterRafId = null;
  }
  zeroAllStemMeters();
}

function computeAnalyserPeakPct(analyser, buf) {
  if (!analyser || !buf) return 0;
  analyser.getByteTimeDomainData(buf);
  let peak = 0;
  for (let i = 0; i < buf.length; i += 2) {
    const v = Math.abs(buf[i] - 128) / 128;
    if (v > peak) peak = v;
  }
  return Math.min(100, Math.round(Math.pow(peak, 0.72) * 112));
}

function startStemMeterLoop() {
  if (stemMeterRafId) return;
  const tick = () => {
    if (!state.stemPlaying || document.hidden) {
      stemMeterRafId = null;
      zeroAllStemMeters();
      return;
    }
    const anySolo = state.stemAudios.some((x) => x.solo);
    for (const s of state.stemAudios) {
      const audible = (anySolo ? s.solo : !s.muted) && s.volume > 0;
      if (!audible) {
        if (s.meterL) s.meterL.style.width = "0%";
        if (s.meterR) s.meterR.style.width = "0%";
        continue;
      }
      if (s.analyserL && s.analyserR) {
        const pL = computeAnalyserPeakPct(s.analyserL, s._bufL);
        const pR = computeAnalyserPeakPct(s.analyserR, s._bufR);
        if (s.meterL) s.meterL.style.width = `${pL}%`;
        if (s.meterR) s.meterR.style.width = `${pR}%`;
      } else {
        const gainScale = (s.volume || 0) / 100;
        const p = Math.round(gainScale * (38 + Math.random() * 44));
        if (s.meterL) s.meterL.style.width = `${p}%`;
        if (s.meterR) s.meterR.style.width = `${Math.max(8, p - 6 + Math.round(Math.random() * 12))}%`;
      }
    }
    stemMeterRafId = requestAnimationFrame(tick);
  };
  stemMeterRafId = requestAnimationFrame(tick);
}

function updateStemQuickPresetHighlights() {
  const btnAca = $("btnStemPresetAcapella");
  const btnKar = $("btnStemPresetKaraoke");
  if (!state.stemAudios.length) {
    if (btnAca) btnAca.classList.remove("is-active");
    if (btnKar) btnKar.classList.remove("is-active");
    return;
  }
  const anySolo = state.stemAudios.some((s) => s.solo);
  const voc = state.stemAudios.find((s) => String(s.id || "").toLowerCase() === "vocals");
  const others = state.stemAudios.filter((s) => String(s.id || "").toLowerCase() !== "vocals");
  const isAcapella = Boolean(
    voc && (
      (voc.solo && others.every((o) => !o.solo)) ||
      (!anySolo && !voc.muted && voc.volume > 0 && others.every((o) => o.muted || o.volume === 0))
    )
  );
  const isKaraoke = Boolean(
    voc && (
      (!anySolo && voc.muted && others.some((o) => !o.muted && o.volume > 0)) ||
      (anySolo && !voc.solo && others.some((o) => o.solo))
    )
  );
  if (btnAca) btnAca.classList.toggle("is-active", isAcapella);
  if (btnKar) btnKar.classList.toggle("is-active", isKaraoke);
}

function syncStemVolumes() {
  const anySolo = state.stemAudios.some((s) => s.solo);
  let audibleCount = 0;
  for (const s of state.stemAudios) {
    const audible = (anySolo ? s.solo : !s.muted) && s.volume > 0;
    if (audible) audibleCount++;
    const gainVal = audible ? Math.min(1, s.volume / 100) : 0;
    if (s.gainNode && stemMeterAudioCtx) {
      s.gainNode.gain.setTargetAtTime(gainVal, stemMeterAudioCtx.currentTime, 0.015);
      s.audioEl.volume = 1.0;
    } else {
      s.audioEl.volume = gainVal;
    }
    if (s.rowEl) {
      s.rowEl.classList.toggle("is-soloed", Boolean(s.solo));
      s.rowEl.classList.toggle("is-silenced", !audible);
    }
    if (s.sBtn) s.sBtn.classList.toggle("solo", Boolean(s.solo));
    if (s.mBtn) s.mBtn.classList.toggle("muted", Boolean(s.muted));
    if (!audible) {
      if (s.meterL) s.meterL.style.width = "0%";
      if (s.meterR) s.meterR.style.width = "0%";
    }
  }
  if ($("stemsConsoleStatus") && state.stemAudios.length) {
    const soloCount = state.stemAudios.filter((s) => s.solo).length;
    $("stemsConsoleStatus").textContent = soloCount
      ? `Solo activ (${soloCount})`
      : `${audibleCount}/${state.stemAudios.length} canale active`;
  }
  updateStemQuickPresetHighlights();
}

function handleStemWsUpdate(job) {
  if (!job) return;
  if (job.device && $("stemsDeviceEyebrow")) {
    $("stemsDeviceEyebrow").textContent = `UVR MDX-NET • ${job.device.toUpperCase()}`;
  }
  const box = $("stemProgressBox");
  const startBtn = $("btnStartStemSeparation");
  const startLbl = $("stemsStartBtnLabel");
  if (job.status === "running") {
    state.activeStemJobId = job.id;
    box.hidden = false;
    $("stemStageText").textContent = job.stage;
    $("stemPctText").textContent = `${Math.round(job.progress || 0)}%`;
    $("stemBarFill").style.width = `${job.progress || 0}%`;
    $("btnCancelStemJob").hidden = false;
    if (startBtn) startBtn.disabled = true;
    if (startLbl) startLbl.textContent = `Separare AI (${Math.round(job.progress || 0)}%)...`;
  } else if (job.status === "completed") {
    box.hidden = true;
    $("stemStageText").textContent = job.stage;
    $("stemPctText").textContent = "100%";
    $("stemBarFill").style.width = "100%";
    $("btnCancelStemJob").hidden = true;
    if (startBtn) startBtn.disabled = false;
    if (startLbl) startLbl.textContent = "Pornește Separarea AI";
    if (!state.stemMixerJob || state.stemMixerJob.id !== job.id) {
      mountStemMixer(job);
      burst($("btnStartStemSeparation"), 32);
      showToast(`Separare AI finalizată: ${job.title}`);
    }
  } else if (job.status === "error" || job.status === "cancelled") {
    box.hidden = false;
    $("stemStageText").textContent = job.error || job.stage;
    $("btnCancelStemJob").hidden = true;
    if (startBtn) startBtn.disabled = false;
    if (startLbl) startLbl.textContent = "Pornește Separarea AI";
  }
}

function makeDeterministicStemPeaks(seedStr, count = 88) {
  let h = 2166136261;
  const s = String(seedStr || "stem");
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  const phase = ((h >>> 0) % 1000) / 100;
  return Array.from({ length: count }, (_, i) => {
    const env = Math.sin((i / Math.max(1, count - 1)) * Math.PI);
    const v = 0.22 + 0.44 * Math.abs(Math.sin(i * 0.34 + phase)) + 0.26 * Math.abs(Math.cos(i * 0.79 + phase * 1.4));
    return Math.max(0.08, Math.min(0.96, v * (0.42 + 0.58 * env)));
  });
}

function drawSingleStemMiniWaveform(stemState, progOverride = null) {
  const canvas = stemState && stemState.waveCanvas;
  if (!canvas) return;
  const rect = canvas.getBoundingClientRect();
  if (rect.width < 20 || rect.height < 8) return;

  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const cssW = rect.width;
  const cssH = rect.height;
  const tw = Math.round(cssW * dpr);
  const th = Math.round(cssH * dpr);
  if (canvas.width !== tw || canvas.height !== th) {
    canvas.width = tw;
    canvas.height = th;
  }

  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  ctx.save();
  ctx.scale(dpr, dpr);
  ctx.clearRect(0, 0, cssW, cssH);

  const [r, g, b] = getFxAccentRgb();
  const lead = state.stemAudios[0] ? state.stemAudios[0].audioEl : null;
  const totalDur = (lead && Number.isFinite(lead.duration) && lead.duration > 0)
    ? lead.duration
    : ((state.stemMixerJob && state.stemMixerJob.duration) || 0);
  const prog = progOverride !== null
    ? progOverride
    : (lead && Number.isFinite(lead.duration) && lead.duration > 0
      ? Math.min(1, Math.max(0, (lead.currentTime || 0) / lead.duration))
      : (state.stemLastProg || 0));

  const numBars = Math.max(44, Math.min(96, Math.round(cssW / 3.8)));
  const rawPeaks = stemState.peaks && stemState.peaks.length ? stemState.peaks : makeDeterministicStemPeaks(stemState.id + stemState.label, numBars);
  const peaks = resamplePeaks(rawPeaks, numBars);

  const gap = 1.6;
  const barW = Math.max(1.5, (cssW - gap * (numBars - 1)) / numBars);
  const maxH = cssH - 4;
  for (let i = 0; i < numBars; i++) {
    const ratio = i / Math.max(1, numBars - 1);
    const bh = Math.max(2.5, peaks[i] * maxH);
    const x = i * (barW + gap);
    const y = (cssH - bh) / 2;
    ctx.fillStyle = ratio <= prog ? `rgba(${r}, ${g}, ${b}, 0.88)` : "rgba(255, 255, 255, 0.16)";
    ctx.beginPath();
    ctx.roundRect(x, y, barW, bh, 1.2);
    ctx.fill();
  }
  ctx.restore();
}

function drawAllStemMiniWaveforms(progOverride = null) {
  for (const s of state.stemAudios) {
    drawSingleStemMiniWaveform(s, progOverride);
  }
}

function setStemsMixerControlsEnabled(enabled) {
  ["btnExportStemMix", "btnStemsPlayToggle", "btnStemPresetAcapella", "btnStemPresetKaraoke", "btnStemExportZip"].forEach((id) => {
    const el = $(id);
    if (el) el.disabled = !enabled;
  });
}

function mountStemMixer(job) {
  stopAllAudioExcept("none");
  stopStemMeterLoop();
  state.stemMixerJob = job;
  state.stemAudios = [];
  state.stemLastProg = 0;

  if (job.source_path && state.stemSourcePath !== job.source_path) {
    state.stemSourcePath = job.source_path;
    state.stemSourceTitle = job.title || job.source_path.split(/[/\\]/).pop();
    state.stemSourceMeta = {
      ...(state.stemSourceMeta || {}),
      title: job.title || state.stemSourceTitle,
      artist: job.artist || "",
      duration: job.duration || 0,
      peaks: job.peaks || [],
    };
    updateStemsSourceCard();
  }

  $("stemMixerSongTitle").textContent = job.title ? `${job.title} — Mixer Multi-Canal` : "Mixer Multi-Canal";
  if ($("stemMixCustomTitle")) $("stemMixCustomTitle").value = `${job.title || "NOXTRIX"} (Custom Mix)`;
  syncStemsFormatToMix();
  $("stemsCurTime").textContent = "00:00";
  $("stemsDurTime").textContent = formatFxClock(job.duration || 0);
  updateStemsModeLabels();
  setStemsMixerControlsEnabled(Boolean(job.stems && job.stems.length));

  const list = $("stemsChannelsList");
  list.innerHTML = "";

  for (const st of job.stems || []) {
    const meta = getStemChannelMeta(st);
    const audioEl = new Audio(resolveMediaStreamSrc(st.file_path));
    audioEl.crossOrigin = "anonymous";
    audioEl.preload = "auto";
    const stemState = {
      id: st.id,
      label: meta.title,
      sub: meta.sub,
      file_path: st.file_path,
      file_size_mb: st.file_size_mb,
      peaks: Array.isArray(st.peaks) && st.peaks.length ? st.peaks : makeDeterministicStemPeaks(`${job.id || ""}_${st.id}`, 88),
      audioEl,
      volume: st.default_active === false ? 0 : 100,
      muted: st.default_active === false,
      solo: false,
    };
    state.stemAudios.push(stemState);

    const row = document.createElement("div");
    row.className = "stem-track-card";
    row.dataset.stemId = String(st.id || "").toLowerCase();
    row.innerHTML = `
      <div class="stem-lane-id">
        <div class="stem-lane-ico" aria-hidden="true">${meta.icon}</div>
        <div class="stem-lane-meta">
          <div class="stem-lane-title"></div>
          <div class="stem-lane-sub"></div>
        </div>
      </div>
      <div class="stem-lane-wave-wrap" title="Click pentru seek sincronizat">
        <canvas class="stem-mini-wave" width="240" height="32"></canvas>
      </div>
      <div class="stem-lane-controls">
        <div class="stem-sm-btns">
          <button type="button" class="ms-btn" data-act="solo" title="Solo (S)">S</button>
          <button type="button" class="ms-btn ${stemState.muted ? "muted" : ""}" data-act="mute" title="Mute (M)">M</button>
        </div>
        <div class="stem-vol-wrap">
          <input type="range" class="pro-range" min="0" max="100" value="${stemState.volume}" aria-label="Volum ${meta.title}" />
          <span class="stem-vol-val tnum">${stemState.volume}%</span>
        </div>
      </div>
      <div class="stem-lane-right">
        <div class="stem-peak-meters" aria-hidden="true" title="Stereo Peak Meter L/R">
          <div class="stem-meter-track"><div class="stem-meter-fill" data-ch="L"></div></div>
          <div class="stem-meter-track"><div class="stem-meter-fill" data-ch="R"></div></div>
        </div>
        <div class="stem-action-icons">
          <button type="button" class="stem-ico-act" data-act="save" title="Descarcă canalul în Downloads" aria-label="Descarcă ${meta.title}">
            <svg width="13.5" height="13.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>
          </button>
          <button type="button" class="stem-ico-act" data-act="fx" title="Trimite în Efecte Audio (Shift+Click: redă în Player)" aria-label="Trimite ${meta.title} în Efecte Audio">
            <svg width="13.5" height="13.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><line x1="4" y1="21" x2="4" y2="14"/><line x1="4" y1="10" x2="4" y2="3"/><line x1="12" y1="21" x2="12" y2="12"/><line x1="12" y1="8" x2="12" y2="3"/><line x1="20" y1="21" x2="20" y2="16"/><line x1="20" y1="12" x2="20" y2="3"/><line x1="1" y1="14" x2="7" y2="14"/><line x1="9" y1="8" x2="15" y2="8"/><line x1="17" y1="16" x2="23" y2="16"/></svg>
          </button>
        </div>
      </div>
    `;
    row.querySelector(".stem-lane-title").textContent = meta.title;
    row.querySelector(".stem-lane-sub").textContent = st.file_size_mb ? `${meta.sub} • ${st.file_size_mb} MB` : meta.sub;

    const rng = row.querySelector("input[type='range']");
    if (window.syncRangeFill) window.syncRangeFill(rng);
    const vLbl = row.querySelector(".stem-vol-val");
    const mBtn = row.querySelector("[data-act='mute']");
    const sBtn = row.querySelector("[data-act='solo']");
    const waveWrap = row.querySelector(".stem-lane-wave-wrap");
    const waveCanvas = row.querySelector(".stem-mini-wave");

    stemState.rowEl = row;
    stemState.rngEl = rng;
    stemState.vLbl = vLbl;
    stemState.mBtn = mBtn;
    stemState.sBtn = sBtn;
    stemState.waveCanvas = waveCanvas;
    stemState.meterL = row.querySelector(".stem-meter-fill[data-ch='L']");
    stemState.meterR = row.querySelector(".stem-meter-fill[data-ch='R']");

    rng.oninput = () => {
      stemState.volume = Number(rng.value);
      if (stemState.volume > 0 && stemState.muted) {
        stemState.muted = false;
      }
      vLbl.textContent = `${stemState.volume}%`;
      syncStemVolumes();
    };
    mBtn.onclick = () => {
      stemState.muted = !stemState.muted;
      syncStemVolumes();
      if (window.AuraAchievements) window.AuraAchievements.track("stem_console", { action: "mute" });
    };
    sBtn.onclick = () => {
      stemState.solo = !stemState.solo;
      syncStemVolumes();
      if (window.AuraAchievements) window.AuraAchievements.track("stem_console", { action: "solo" });
    };
    waveWrap.addEventListener("pointerdown", (e) => {
      const lead = state.stemAudios[0] ? state.stemAudios[0].audioEl : null;
      const dur = (lead && Number.isFinite(lead.duration) && lead.duration > 0) ? lead.duration : (job.duration || 0);
      if (!dur) return;
      const rect = waveWrap.getBoundingClientRect();
      const pct = Math.min(1, Math.max(0, (e.clientX - rect.left) / Math.max(1, rect.width)));
      const t = pct * dur;
      state.stemLastProg = pct;
      for (const s of state.stemAudios) {
        if (Number.isFinite(s.audioEl.duration) && s.audioEl.duration > 0) s.audioEl.currentTime = pct * s.audioEl.duration;
      }
      $("stemsCurTime").textContent = formatFxClock(t);
      drawStemsWaveform(pct);
      drawAllStemMiniWaveforms(pct);
    });
    row.querySelector("[data-act='fx']").onclick = (e) => {
      if (e.shiftKey) {
        const myToken = ++state.audioSessionToken;
        playInDockedAndMainPlayer({
          token: myToken,
          streamUrl: resolveMediaStreamSrc(st.file_path),
          filePath: st.file_path,
          title: `${job.title || "Stem"} (${meta.title})`,
          artist: job.artist || "AI Stem Studio",
          cover: (state.stemSourceMeta && state.stemSourceMeta.cover_url) || "",
          isVideo: false,
          formatBadge: "AI STEM",
        });
        switchView("player");
        return;
      }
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
      } else {
        showToast(d.detail || "Nu s-a putut salva canalul.");
      }
    };

    list.appendChild(row);
  }

  syncStemVolumes();
  if (state.stemAudios[0]) {
    state.stemAudios[0].audioEl.ontimeupdate = () => {
      const el0 = state.stemAudios[0].audioEl;
      if (Number.isFinite(el0.duration) && el0.duration > 0) {
        state.stemLastProg = Math.min(1, Math.max(0, (el0.currentTime || 0) / el0.duration));
      }
      $("stemsCurTime").textContent = formatFxClock(el0.currentTime);
      drawStemsWaveform();
      drawAllStemMiniWaveforms();
    };
    state.stemAudios[0].audioEl.onended = () => stopAllAudioExcept("none");
  }
  requestAnimationFrame(() => {
    drawStemsWaveform();
    drawAllStemMiniWaveforms();
  });
}

function drawStemsWaveform(progOverride = null) {
  const canvas = $("stemsWaveformCanvas");
  if (!canvas) return;
  const rect = canvas.getBoundingClientRect();
  if (rect.width < 20 || rect.height < 10) return;

  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const cssW = rect.width;
  const cssH = rect.height;
  const tw = Math.round(cssW * dpr);
  const th = Math.round(cssH * dpr);
  if (canvas.width !== tw || canvas.height !== th) {
    canvas.width = tw;
    canvas.height = th;
  }

  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  ctx.save();
  ctx.scale(dpr, dpr);
  ctx.clearRect(0, 0, cssW, cssH);

  const [r, g, b] = getFxAccentRgb();
  const srcPeaks = (state.stemMixerJob && state.stemMixerJob.peaks && state.stemMixerJob.peaks.length)
    ? state.stemMixerJob.peaks
    : ((state.stemSourceMeta && state.stemSourceMeta.peaks && state.stemSourceMeta.peaks.length) ? state.stemSourceMeta.peaks : null);

  const lead = state.stemAudios[0] ? state.stemAudios[0].audioEl : null;
  const totalDur = (lead && Number.isFinite(lead.duration) && lead.duration > 0)
    ? lead.duration
    : ((state.stemMixerJob && state.stemMixerJob.duration) || (state.stemSourceMeta && state.stemSourceMeta.duration) || 0);
  const prog = progOverride !== null
    ? progOverride
    : (lead && Number.isFinite(lead.duration) && lead.duration > 0
      ? Math.min(1, Math.max(0, (lead.currentTime || 0) / lead.duration))
      : (state.stemLastProg || 0));

  const numBars = Math.max(96, Math.min(156, Math.round(cssW / 5.4)));
  const peaks = resamplePeaks(srcPeaks, numBars);

  const gap = 2;
  const barW = Math.max(1.8, (cssW - gap * (numBars - 1)) / numBars);
  const maxBarH = cssH - 6;

  for (let i = 0; i < numBars; i++) {
    const ratio = i / Math.max(1, numBars - 1);
    const bh = Math.max(3, peaks[i] * maxBarH);
    const x = i * (barW + gap);
    const y = (cssH - bh) / 2;

    if (ratio <= prog && prog > 0.0005) {
      const proximity = Math.max(0, 1 - (prog - ratio) * 6);
      ctx.fillStyle = `rgba(${r}, ${g}, ${b}, ${(0.82 + proximity * 0.18).toFixed(2)})`;
    } else if (stemWaveHoverRatio >= 0 && ratio <= stemWaveHoverRatio && totalDur > 0) {
      ctx.fillStyle = `rgba(${r}, ${g}, ${b}, 0.34)`;
    } else {
      ctx.fillStyle = "rgba(255, 255, 255, 0.16)";
    }

    ctx.beginPath();
    ctx.roundRect(x, y, barW, bh, Math.min(2, barW / 2));
    ctx.fill();
  }

  if (stemWaveHoverRatio >= 0 && stemWaveHoverRatio <= 1) {
    const hx = Math.round(stemWaveHoverRatio * cssW) + 0.5;
    ctx.beginPath();
    ctx.moveTo(hx, 2);
    ctx.lineTo(hx, cssH - 2);
    ctx.strokeStyle = "rgba(255, 255, 255, 0.28)";
    ctx.lineWidth = 1;
    ctx.stroke();
  }

  if (prog > 0.0005) {
    const px = Math.min(cssW - 1, Math.max(1, prog * cssW));
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(px, 1);
    ctx.lineTo(px, cssH - 1);
    ctx.strokeStyle = "#ffffff";
    ctx.lineWidth = 1.6;
    ctx.shadowColor = `rgba(${r}, ${g}, ${b}, 0.85)`;
    ctx.shadowBlur = 7;
    ctx.stroke();
    ctx.restore();
  }

  ctx.restore();
}

/* ==================== GLOBAL DRAG & DROP ==================== */
function initGlobalDragAndDrop() {
  const overlay = $("globalDropOverlay");
  const getDropFrame = () => $("convDropZoneFrame");
  const getFxDropZone = () => $("btnFxEmptyAdd");
  const getStemsDropZone = () => $("stemsSourceBox");
  const isStandbyDropVisible = () =>
    state.activeView === "studio" && $("standbyStage") && !$("standbyStage").hidden && getDropFrame();
  const isFxDropVisible = () => state.activeView === "fx" && Boolean(getFxDropZone());
  const isStemsDropVisible = () => state.activeView === "stems" && Boolean(getStemsDropZone());
  let dragDepth = 0;

  window.addEventListener("dragenter", (e) => {
    if (window.AuraLosslessAnalyzer && window.AuraLosslessAnalyzer.isOpen()) return;
    const types = Array.from((e.dataTransfer && e.dataTransfer.types) || []);
    const hasFiles = types.includes("Files");
    const hasUrl = types.includes("text/uri-list") || types.includes("text/plain");
    if (hasFiles || (hasUrl && isStandbyDropVisible())) {
      e.preventDefault();
      dragDepth++;
      if (isStandbyDropVisible()) {
        getDropFrame().classList.add("is-drag-over");
      } else if (hasFiles && isFxDropVisible()) {
        getFxDropZone().classList.add("is-drag-over");
      } else if (hasFiles && isStemsDropVisible()) {
        getStemsDropZone().classList.add("is-drag-over");
      } else if (hasFiles && overlay) {
        overlay.hidden = false;
      }
    }
  });
  window.addEventListener("dragover", (e) => {
    if (window.AuraLosslessAnalyzer && window.AuraLosslessAnalyzer.isOpen()) return;
    const types = Array.from((e.dataTransfer && e.dataTransfer.types) || []);
    if (types.includes("Files") || ((types.includes("text/uri-list") || types.includes("text/plain")) && isStandbyDropVisible())) {
      e.preventDefault();
    }
  });
  window.addEventListener("dragleave", () => {
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0) {
      if (overlay) overlay.hidden = true;
      if (getDropFrame()) getDropFrame().classList.remove("is-drag-over");
      if (getFxDropZone()) getFxDropZone().classList.remove("is-drag-over");
      if (getStemsDropZone()) getStemsDropZone().classList.remove("is-drag-over");
    }
  });
  window.addEventListener("drop", async (e) => {
    dragDepth = 0;
    if (overlay) overlay.hidden = true;
    if (getDropFrame()) getDropFrame().classList.remove("is-drag-over");
    if (getFxDropZone()) getFxDropZone().classList.remove("is-drag-over");
    if (getStemsDropZone()) getStemsDropZone().classList.remove("is-drag-over");
    if (!e.dataTransfer) return;
    if (!e.dataTransfer.files || !e.dataTransfer.files.length) {
      if (isStandbyDropVisible()) {
        const droppedUrl = (e.dataTransfer.getData("text/uri-list") || e.dataTransfer.getData("text/plain") || "").trim();
        if (droppedUrl && /^https?:\/\//i.test(droppedUrl)) {
          e.preventDefault();
          if ($("urlInput")) {
            $("urlInput").value = droppedUrl;
            updatePlatformBadge(droppedUrl);
          }
          handleAnalyze(droppedUrl);
        }
      }
      return;
    }
    if (window.AuraLosslessAnalyzer && window.AuraLosslessAnalyzer.isOpen()) {
      e.preventDefault();
      window.AuraLosslessAnalyzer.analyzeFile(e.dataTransfer.files[0]);
      return;
    }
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
            sample_rate: it.sample_rate || 0, bit_depth: it.bit_depth || 0, format: it.format || "",
            custom_name: `${it.title} (Slowed + Reverb).mp3`, fx: cloneFx(FX_PRESETS.slowed_reverb),
          });
        }
        selectFxTrack(state.fxTracks.length - 1, true);
      } else if (state.activeView === "stems") {
        sendPathToStemSplitter(items[0].local_path, items[0].title, items[0]);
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
      $("settingsAppVersion").textContent = `NOXTRIX v${h.version}`;
    }
    if (h.version && $("sidebarAppVersion")) {
      $("sidebarAppVersion").textContent = `v${h.version}`;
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
  ["playerCover", "expHeroImg", "artworkImg"].forEach((id) => {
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
    if (window.AuraYouTubeLite) window.AuraYouTubeLite.onSidebarToggled();
    setTimeout(() => {
      if (state.activeView === "studio") drawConvTrimWaveform();
      if (state.activeView === "fx") { drawFxWaveform(); drawFxParamEqCanvas(); }
      if (state.activeView === "stems") { drawStemsWaveform(); if (typeof drawAllStemMiniWaveforms === "function") drawAllStemMiniWaveforms(); }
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
  let _ramPollTick = 0;
  setInterval(() => {
    if (document.hidden) return;
    _ramPollTick++;
    if (document.body.classList.contains("yt-eco-active") && _ramPollTick % 3 !== 0) return;
    window.refreshLiveRamReadout();
  }, 4000);
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) window.refreshLiveRamReadout();
  });

  // Top-right User Avatar Popover (Airspace-managed over YouTube)
  if ($("btnUserAvatarMenu")) {
    $("btnUserAvatarMenu").onclick = (e) => {
      e.stopPropagation();
      const pop = $("userAccountPopover");
      if (!pop) return;
      const willOpen = pop.hidden;
      closeAllPopovers();
      pop.hidden = !willOpen;
      if ($("uapEcoStatus")) {
        $("uapEcoStatus").textContent = state.ecoRamMode ? "ACTIV" : "OPRIT";
        $("uapEcoStatus").classList.toggle("active", Boolean(state.ecoRamMode));
      }
      if (window.AuraYouTubeLite && typeof window.AuraYouTubeLite.checkAirspace === "function") {
        window.AuraYouTubeLite.checkAirspace();
      }
    };
  }
  if ($("userAccountPopover")) $("userAccountPopover").onclick = (e) => e.stopPropagation();
  if ($("btnUapEcoRam")) {
    $("btnUapEcoRam").onclick = () => {
      window.toggleEcoRamMode();
    };
  }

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

  // =========================================================================
  // UNIFIED SEARCH SYSTEM (Single Header Search + 5-Tab Ctrl+K Overlay)
  // Tabs: youtube | multi | spotify | library | commands
  // =========================================================================
  const qsState = {
    activeTab: "multi",
    multiFilter: "all",
    onlineCache: { query: "", items: [] },
    spotifyCache: { query: "", data: null },
    debounceTimer: null,
    reqToken: 0,
  };

  const QS_SUGGESTIONS = [
    "GTAVI Soundtrack",
    "Travis Scott",
    "EMAA",
    "Phonk 2025",
    "Andia",
    "Irina Rimes",
  ];

  const closeQuickSearch = () => {
    const modal = $("quickSearchModal");
    if (modal) modal.hidden = true;
    if (window.AuraYouTubeLite && typeof window.AuraYouTubeLite.checkAirspace === "function") {
      window.AuraYouTubeLite.checkAirspace();
    }
  };

  const navigateYouTubeDirect = (rawQuery) => {
    const clean = String(rawQuery || "").trim();
    if (!clean) return;
    const isDirectUrl = /^https?:\/\//i.test(clean);
    const targetUrl = isDirectUrl
      ? clean
      : `https://www.youtube.com/results?search_query=${encodeURIComponent(clean)}`;
    if (state.activeView !== "youtube") {
      switchView("youtube");
    }
    if (window.AuraYouTubeLite && typeof window.AuraYouTubeLite.searchOrNavigate === "function") {
      window.AuraYouTubeLite.searchOrNavigate(targetUrl);
    } else if (window.AuraYouTubeLite && typeof window.AuraYouTubeLite.openUrl === "function") {
      window.AuraYouTubeLite.openUrl(targetUrl);
    }
  };

  const syncQsTabsUI = () => {
    document.querySelectorAll("#qsTabsBar [data-qstab]").forEach((b) => {
      b.classList.toggle("active", b.dataset.qstab === qsState.activeTab);
    });
    if ($("qsMultiFilterBar")) {
      $("qsMultiFilterBar").hidden = qsState.activeTab !== "multi";
    }
    document.querySelectorAll("#qsMultiDurTabs [data-stype]").forEach((b) => {
      b.classList.toggle("active", b.dataset.stype === qsState.multiFilter);
    });
  };

  const renderQsMultiOrYouTubeList = (box, items, mode) => {
    const isMulti = mode === "multi";
    const filtered = isMulti
      ? (items || []).filter((it) => {
          const d = Number(it.duration || 0);
          if (qsState.multiFilter === "short") return d === 0 || d <= 360;
          if (qsState.multiFilter === "long") return d > 360;
          return true;
        })
      : (items || []);

    if (!filtered.length) {
      const empty = document.createElement("div");
      empty.className = "qs-empty-state";
      empty.textContent = items && items.length
        ? "Niciun rezultat pentru filtrul de durată selectat."
        : "Nu s-au găsit rezultate. Încearcă alt termen.";
      box.appendChild(empty);
      return;
    }

    for (const it of filtered) {
      const plat = detectPlatform(it.url || "");
      const platTag = plat === "apple_music" ? "APPLE / HD" : plat === "spotify" ? "SPOTIFY" : "YOUTUBE";
      const row = document.createElement("div");
      row.className = "qs-rich-row";
      row.innerHTML = `
        <div class="qs-thumb-wrap">
          <img src="${resolveCoverSrc(it.thumbnail)}" alt="" loading="lazy" />
          <span class="qs-thumb-dur tnum">${formatDuration(it.duration)}</span>
        </div>
        <div class="qs-rich-meta">
          <div class="qs-rich-title"></div>
          <div class="qs-rich-sub">
            <span class="qs-plat-tag">${platTag}</span>
            <span class="qs-rich-chan"></span>
          </div>
        </div>
        <div class="qs-rich-actions">
          ${isMulti
            ? `<button type="button" class="qs-act-btn qs-prev-btn">${SVG_PLAY_MINI}<span>Preview</span></button>
               <button type="button" class="qs-act-btn accent qs-dl-btn">${SVG_DL_MINI}<span>Salvează</span></button>
               <button type="button" class="qs-act-btn qs-conv-btn" title="Deschide în Convertor">${SVG_SLIDERS}</button>`
            : `<button type="button" class="qs-act-btn accent qs-yt-open-btn">${SVG_PLAY_MINI}<span>Deschide YT</span></button>
               <button type="button" class="qs-act-btn qs-prev-btn">Preview</button>
               <button type="button" class="qs-act-btn qs-conv-btn" title="Deschide în Convertor">${SVG_SLIDERS}</button>`}
        </div>
      `;
      row.querySelector(".qs-rich-title").textContent = it.title || "Rezultat";
      row.querySelector(".qs-rich-chan").textContent = it.channel || "YouTube";

      const prevBtn = row.querySelector(".qs-prev-btn");
      if (prevBtn) {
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
      }

      const dlBtn = row.querySelector(".qs-dl-btn");
      if (dlBtn) {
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
      }

      const openInConv = () => {
        closeQuickSearch();
        if (it.url && typeof window.sendUrlToConvertor === "function") {
          window.sendUrlToConvertor(it.url);
        }
      };

      const convBtn = row.querySelector(".qs-conv-btn");
      if (convBtn) {
        convBtn.onclick = (e) => {
          e.stopPropagation();
          openInConv();
        };
      }

      const ytOpenBtn = row.querySelector(".qs-yt-open-btn");
      if (ytOpenBtn) {
        ytOpenBtn.onclick = (e) => {
          e.stopPropagation();
          closeQuickSearch();
          navigateYouTubeDirect(it.url || it.title);
        };
      }

      row.onclick = () => {
        if (isMulti) {
          openInConv();
        } else {
          closeQuickSearch();
          navigateYouTubeDirect(it.url || it.title);
        }
      };
      box.appendChild(row);
    }
  };

  const renderQuickSearchResults = (rawQuery, opts = {}) => {
    const box = $("qsResults");
    if (!box) return;
    const raw = String(rawQuery || "").trim();
    const q = raw.toLowerCase();
    const tab = qsState.activeTab;
    syncQsTabsUI();
    if ($("btnQsClear")) $("btnQsClear").hidden = raw.length === 0;
    box.innerHTML = "";

    // URL quick action across Multi / YouTube tabs
    const urlPlat = raw ? detectPlatform(raw) : "idle";
    if (raw && urlPlat !== "search" && urlPlat !== "idle" && (tab === "multi" || tab === "youtube")) {
      const urlRow = document.createElement("div");
      urlRow.className = "qs-item";
      urlRow.innerHTML = `
        <div class="qs-item-meta">
          <div class="qs-item-title"></div>
          <div class="qs-item-sub">Încarcă direct acest link în Convertor (MP3 / FLAC 24-bit / 4K)</div>
        </div>
        <span class="qs-item-tag">Convertor ↵</span>
      `;
      urlRow.querySelector(".qs-item-title").textContent = `Analizează link-ul: ${raw.slice(0, 68)}`;
      urlRow.onclick = () => {
        closeQuickSearch();
        window.sendUrlToConvertor(raw);
      };
      box.appendChild(urlRow);
    }

    // ---- TAB 1: YOUTUBE ----
    if (tab === "youtube") {
      if (raw) {
        const directRow = document.createElement("div");
        directRow.className = "qs-item";
        directRow.innerHTML = `
          <div class="qs-item-meta">
            <div class="qs-item-title"></div>
            <div class="qs-item-sub">Navighează instant în tab-ul YouTube NOXTRIX la rezultatele oficiale</div>
          </div>
          <span class="qs-item-tag">YouTube ↵</span>
        `;
        directRow.querySelector(".qs-item-title").textContent = `Caută „${raw}” direct în YouTube`;
        directRow.onclick = () => {
          closeQuickSearch();
          navigateYouTubeDirect(raw);
        };
        box.appendChild(directRow);
      } else {
        const hint = document.createElement("div");
        hint.className = "qs-empty-state";
        hint.textContent = "Scrie titlul unui videoclip sau canal pentru a căuta pe YouTube.";
        box.appendChild(hint);
        return;
      }

      if (qsState.onlineCache.query.toLowerCase() === q && qsState.onlineCache.items.length) {
        renderQsMultiOrYouTubeList(box, qsState.onlineCache.items, "youtube");
        return;
      }

      const loading = document.createElement("div");
      loading.className = "qs-empty-state";
      loading.textContent = "Se caută videoclipuri YouTube...";
      box.appendChild(loading);

      const tok = ++qsState.reqToken;
      clearTimeout(qsState.debounceTimer);
      qsState.debounceTimer = setTimeout(async () => {
        try {
          const r = await fetch(`/api/search?q=${encodeURIComponent(raw)}`);
          const d = await r.json();
          if (tok !== qsState.reqToken || qsState.activeTab !== "youtube") return;
          const items = Array.isArray(d.results) ? d.results : [];
          qsState.onlineCache = { query: raw, items };
          state.lastSearchResults = items;
          renderQuickSearchResults(raw, { fromFetch: true });
        } catch (_) {
          if (tok === qsState.reqToken && loading.isConnected) {
            loading.textContent = "Nu s-au putut prelua rezultatele rapide. Apasă Enter pentru YouTube direct.";
          }
        }
      }, opts.immediate ? 10 : 320);
      return;
    }

    // ---- TAB 2: MULTI-ENGINE / DESCĂRCARE (Full Replacement of Old Search Tab) ----
    if (tab === "multi") {
      if (!raw) {
        const lbl = document.createElement("div");
        lbl.className = "qs-sec-lbl";
        lbl.textContent = "Sugestii rapide Multi-Engine";
        box.appendChild(lbl);

        const chips = document.createElement("div");
        chips.className = "qs-chips-wrap";
        for (const term of QS_SUGGESTIONS) {
          const c = document.createElement("button");
          c.type = "button";
          c.className = "qs-suggest-chip";
          c.textContent = term;
          c.onclick = () => {
            if ($("qsInput")) $("qsInput").value = term;
            renderQuickSearchResults(term, { immediate: true });
          };
          chips.appendChild(c);
        }
        box.appendChild(chips);

        if (state.lastSearchResults && state.lastSearchResults.length) {
          const recLbl = document.createElement("div");
          recLbl.className = "qs-sec-lbl";
          recLbl.textContent = "Ultimele rezultate Multi-Engine";
          box.appendChild(recLbl);
          renderQsMultiOrYouTubeList(box, state.lastSearchResults, "multi");
        } else {
          const empty = document.createElement("div");
          empty.className = "qs-empty-state";
          empty.textContent = "Caută orice melodie, artist sau lipește un link pentru preview DSP, descărcare 1-click sau editare în Convertor.";
          box.appendChild(empty);
        }
        return;
      }

      if (qsState.onlineCache.query.toLowerCase() === q && qsState.onlineCache.items.length) {
        if ($("qsStatusHint")) $("qsStatusHint").textContent = `${qsState.onlineCache.items.length} rezultate`;
        renderQsMultiOrYouTubeList(box, qsState.onlineCache.items, "multi");
        return;
      }

      if ($("qsStatusHint")) $("qsStatusHint").textContent = "Se caută Multi-Engine...";
      const loading = document.createElement("div");
      loading.className = "qs-empty-state";
      loading.textContent = `Se caută „${raw}” pe YouTube & Multi-Engine...`;
      box.appendChild(loading);

      const tok = ++qsState.reqToken;
      clearTimeout(qsState.debounceTimer);
      qsState.debounceTimer = setTimeout(async () => {
        try {
          const r = await fetch(`/api/search?q=${encodeURIComponent(raw)}`);
          const d = await r.json();
          if (tok !== qsState.reqToken || qsState.activeTab !== "multi") return;
          const items = Array.isArray(d.results) ? d.results : [];
          qsState.onlineCache = { query: raw, items };
          state.lastSearchResults = items;
          renderQuickSearchResults(raw, { fromFetch: true });
        } catch (_) {
          if (tok === qsState.reqToken && loading.isConnected) {
            loading.textContent = "Eroare la căutarea Multi-Engine. Încearcă din nou.";
          }
        }
      }, opts.immediate ? 10 : 340);
      return;
    }

    // ---- TAB 3: SPOTIFY ----
    if (tab === "spotify") {
      const spConn = typeof window.isSpotifyLiveConnected === "function" && window.isSpotifyLiveConnected();
      if (!spConn) {
        const card = document.createElement("div");
        card.className = "qs-item";
        card.innerHTML = `
          <div class="qs-item-meta">
            <div class="qs-item-title">Conectează contul tău Spotify</div>
            <div class="qs-item-sub">Căutarea live în catalogul Spotify necesită conectarea din tab-ul Spotify</div>
          </div>
          <span class="qs-item-tag">Deschide Spotify</span>
        `;
        card.onclick = () => {
          closeQuickSearch();
          switchView("spotify");
        };
        box.appendChild(card);
        return;
      }
      if (!raw) {
        const empty = document.createElement("div");
        empty.className = "qs-empty-state";
        empty.textContent = "Scrie o piesă, artist sau album din catalogul Spotify.";
        box.appendChild(empty);
        return;
      }

      const openSpRow = document.createElement("div");
      openSpRow.className = "qs-item";
      openSpRow.innerHTML = `
        <div class="qs-item-meta">
          <div class="qs-item-title"></div>
          <div class="qs-item-sub">Deschide toate rezultatele (piese, artiști, albume, playlist-uri) în tab-ul Spotify</div>
        </div>
        <span class="qs-item-tag">Spotify ↵</span>
      `;
      openSpRow.querySelector(".qs-item-title").textContent = `Vezi „${raw}” în Spotify Live`;
      openSpRow.onclick = () => {
        closeQuickSearch();
        if (window.AuraSpotifyBridge && typeof window.AuraSpotifyBridge.runSearch === "function") {
          window.AuraSpotifyBridge.runSearch(raw);
        } else {
          switchView("spotify");
        }
      };
      box.appendChild(openSpRow);

      if (qsState.spotifyCache.query.toLowerCase() === q && qsState.spotifyCache.data) {
        const tracks = (qsState.spotifyCache.data.tracks || []).slice(0, 10);
        if (!tracks.length) {
          const empty = document.createElement("div");
          empty.className = "qs-empty-state";
          empty.textContent = "Nicio melodie Spotify găsită pentru acest termen.";
          box.appendChild(empty);
          return;
        }
        for (const tr of tracks) {
          const row = document.createElement("div");
          row.className = "qs-rich-row";
          const durSec = Math.round(Number(tr.duration_ms || tr.duration * 1000 || 0) / 1000);
          row.innerHTML = `
            <div class="qs-thumb-wrap square">
              <img src="${resolveCoverSrc(tr.thumbnail || tr.cover || "")}" alt="" loading="lazy" />
            </div>
            <div class="qs-rich-meta">
              <div class="qs-rich-title"></div>
              <div class="qs-rich-sub">
                <span class="qs-plat-tag">SPOTIFY</span>
                <span class="qs-rich-chan"></span>
                <span class="tnum">${durSec ? formatDuration(durSec) : ""}</span>
              </div>
            </div>
            <div class="qs-rich-actions">
              <button type="button" class="qs-act-btn accent qs-sp-play">${SVG_PLAY_MINI}<span>Redă</span></button>
              <button type="button" class="qs-act-btn qs-conv-btn" title="Descarcă în Convertor">${SVG_DL_MINI}</button>
            </div>
          `;
          row.querySelector(".qs-rich-title").textContent = tr.title || tr.name || "Piesă Spotify";
          row.querySelector(".qs-rich-chan").textContent = tr.artist || "";
          const playTrack = () => {
            closeQuickSearch();
            if (window.AuraSpotifyBridge && typeof window.AuraSpotifyBridge.playTracks === "function" && tr.uri) {
              window.AuraSpotifyBridge.playTracks([tr.uri], {
                title: tr.title || tr.name,
                artist: tr.artist || "",
                cover: tr.thumbnail || tr.cover || "",
              });
            }
          };
          row.querySelector(".qs-sp-play").onclick = (e) => { e.stopPropagation(); playTrack(); };
          row.querySelector(".qs-conv-btn").onclick = (e) => {
            e.stopPropagation();
            closeQuickSearch();
            const spUrl = tr.url || (tr.id ? `https://open.spotify.com/track/${tr.id}` : "");
            if (spUrl) window.sendUrlToConvertor(spUrl);
          };
          row.onclick = playTrack;
          box.appendChild(row);
        }
        return;
      }

      const loading = document.createElement("div");
      loading.className = "qs-empty-state";
      loading.textContent = `Se caută „${raw}” pe Spotify...`;
      box.appendChild(loading);

      const tok = ++qsState.reqToken;
      clearTimeout(qsState.debounceTimer);
      qsState.debounceTimer = setTimeout(async () => {
        try {
          const r = await fetch(`/api/spotify/search?q=${encodeURIComponent(raw)}`);
          const d = await r.json();
          if (tok !== qsState.reqToken || qsState.activeTab !== "spotify") return;
          qsState.spotifyCache = { query: raw, data: d };
          renderQuickSearchResults(raw, { fromFetch: true });
        } catch (_) {
          if (tok === qsState.reqToken && loading.isConnected) {
            loading.textContent = "Eroare la căutarea pe Spotify.";
          }
        }
      }, opts.immediate ? 10 : 320);
      return;
    }

    // ---- TAB 4: BIBLIOTECĂ LOCALĂ ----
    if (tab === "library") {
      const libMatches = (state.history || [])
        .filter((h) => !q || `${h.title} ${h.artist} ${h.album || ""} ${h.format || ""}`.toLowerCase().includes(q))
        .slice(0, 18);
      if (!libMatches.length) {
        const empty = document.createElement("div");
        empty.className = "qs-empty-state";
        empty.textContent = q
          ? `Nicio piesă locală găsită pentru „${raw}”.`
          : "Biblioteca locală este goală. Descarcă sau scanează fișiere din Bibliotecă.";
        box.appendChild(empty);
        return;
      }
      for (const h of libMatches) {
        const row = document.createElement("div");
        row.className = "qs-rich-row";
        row.innerHTML = `
          <div class="qs-thumb-wrap square">
            <img src="${resolveCoverSrc(h.thumbnail)}" alt="" loading="lazy" />
          </div>
          <div class="qs-rich-meta">
            <div class="qs-rich-title"></div>
            <div class="qs-rich-sub">
              <span class="qs-plat-tag">${(h.format || "AUDIO").toUpperCase()}</span>
              <span class="qs-rich-chan"></span>
            </div>
          </div>
          <div class="qs-rich-actions">
            <button type="button" class="qs-act-btn accent qs-lib-play">${SVG_PLAY_MINI}<span>Redă</span></button>
          </div>
        `;
        row.querySelector(".qs-rich-title").textContent = h.title || h.file_name || "Piesă salvată";
        row.querySelector(".qs-rich-chan").textContent = h.artist || "Bibliotecă locală";
        const playLocal = () => {
          closeQuickSearch();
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
        row.querySelector(".qs-lib-play").onclick = (e) => { e.stopPropagation(); playLocal(); };
        row.onclick = playLocal;
        box.appendChild(row);
      }
      return;
    }

    // ---- TAB 5: COMENZI ----
    const navItems = [
      { view: "studio", title: "Convertor", sub: "Descarcă și convertește link-uri MP3 / FLAC 24-bit / 4K", badge: "Secțiune" },
      { view: "explore", title: "Explorează", sub: "Clasamente Spotify și tendințe YouTube", badge: "Secțiune" },
      { view: "player", title: "Player", sub: "Redare locală cu versuri, EQ și crossfade", badge: "Secțiune" },
      { view: "spotify", title: "Spotify", sub: "Redare directă Lossless Soloist / Web SDK", badge: "Secțiune" },
      { view: "youtube", title: "YouTube", sub: "YouTube integrat curat cu Pop-Out Ghost & Control Bar", badge: "Secțiune" },
      { view: "fx", title: "Efecte Audio", sub: "Slowed + Reverb, Spatial 8D, Pitch și egalizator", badge: "Secțiune" },
      { view: "stems", title: "Separare Voce", sub: "Separă voce, instrumental, tobe și bass cu AI", badge: "Secțiune" },
      { view: "queue", title: "Descărcări", sub: "Progres activ, viteză și coadă multi-thread", badge: "Secțiune" },
      { view: "library", title: "Bibliotecă", sub: "Fișierele salvate local pe disc", badge: "Secțiune" },
      { view: "__achievements__", title: "Centrul de Realizări & Teme", sub: "Nivel, XP, misiuni zilnice și teme globale", badge: "Ctrl+Shift+A" },
      { view: "__cloud__", title: "Profil & Cont Cloud", sub: "Autentificare Firebase Cloud & bază SQLite locală", badge: "Cont" },
      { view: "__settings__", title: "Setări Aplicație", sub: "Folder salvare, Hotkeys, SMTC, YouTube & actualizări", badge: "Setări" },
      { view: "__ecorams__", title: "Comută Mod Eco RAM", sub: "Reduce consumul de memorie și oprește animațiile", badge: state.ecoRamMode ? "ACTIV" : "OPRIT" },
      { view: "__lossless__", title: "Verifică Calitatea (True Lossless Analyzer)", sub: "Analiză spectrogramă FFT pentru fișiere FLAC / WAV / MP3", badge: "Analyzer" },
    ];
    const matchingNav = navItems.filter((n) => !q || `${n.title} ${n.sub}`.toLowerCase().includes(q));
    if (!matchingNav.length) {
      const empty = document.createElement("div");
      empty.className = "qs-empty-state";
      empty.textContent = `Nicio comandă găsită pentru „${raw}”.`;
      box.appendChild(empty);
      return;
    }
    for (const n of matchingNav) {
      const row = document.createElement("div");
      row.className = "qs-item";
      row.innerHTML = `
        <div class="qs-item-meta">
          <div class="qs-item-title">${n.title}</div>
          <div class="qs-item-sub">${n.sub}</div>
        </div>
        <span class="qs-item-tag">${n.badge}</span>
      `;
      row.onclick = () => {
        closeQuickSearch();
        if (n.view === "__achievements__") {
          if (window.AuraAchievements) window.AuraAchievements.open("trophies");
          return;
        }
        if (n.view === "__cloud__") {
          if (window.AuraCloud) window.AuraCloud.open();
          return;
        }
        if (n.view === "__settings__") {
          if ($("settingsModal")) $("settingsModal").hidden = false;
          return;
        }
        if (n.view === "__ecorams__") {
          window.toggleEcoRamMode();
          return;
        }
        if (n.view === "__lossless__") {
          if (window.AuraLosslessAnalyzer && typeof window.AuraLosslessAnalyzer.openModal === "function") {
            window.AuraLosslessAnalyzer.openModal();
          }
          return;
        }
        switchView(n.view);
      };
      box.appendChild(row);
    }
  };

  const openQuickSearch = (opts = {}) => {
    const modal = $("quickSearchModal");
    if (!modal) return;
    closeAllPopovers();

    const defaultTab = opts.tab || (state.activeView === "youtube" ? "youtube" : (state.activeView === "spotify" ? "spotify" : "multi"));
    qsState.activeTab = defaultTab;

    const headerVal = ($("globalSearchInput") ? $("globalSearchInput").value : "").trim();
    const initialQuery = typeof opts.query === "string" ? opts.query.trim() : headerVal;

    if (Array.isArray(opts.preloadedResults) && initialQuery) {
      qsState.onlineCache = { query: initialQuery, items: opts.preloadedResults };
      state.lastSearchResults = opts.preloadedResults;
    }

    modal.hidden = false;
    if (window.AuraYouTubeLite && typeof window.AuraYouTubeLite.checkAirspace === "function") {
      window.AuraYouTubeLite.checkAirspace();
    }

    if ($("qsInput")) {
      $("qsInput").value = initialQuery;
      renderQuickSearchResults(initialQuery, { immediate: Boolean(initialQuery) });
      setTimeout(() => {
        if ($("qsInput")) {
          $("qsInput").focus();
          $("qsInput").select();
        }
      }, 20);
    }
  };
  window.openUnifiedSearchOverlay = openQuickSearch;

  // Wire Header Unified Search Input (#globalSearchForm / #globalSearchInput)
  const gSearchInp = $("globalSearchInput");
  const gSearchClear = $("btnGlobalSearchClear");
  let spLiveSearchDebounce = null;
  if (gSearchInp) {
    gSearchInp.addEventListener("input", () => {
      const raw = gSearchInp.value;
      const val = raw.trim();
      if (gSearchClear) gSearchClear.hidden = raw.length === 0;
      if (spLiveSearchDebounce) {
        clearTimeout(spLiveSearchDebounce);
        spLiveSearchDebounce = null;
      }
      if (state.activeView === "library") {
        renderHistoryList();
        return;
      }
      if (
        state.activeView === "spotify" &&
        window.AuraSpotifyBridge &&
        typeof window.AuraSpotifyBridge.isConnected === "function" &&
        window.AuraSpotifyBridge.isConnected()
      ) {
        if (!val) {
          if (typeof window.AuraSpotifyBridge.isSearchActive === "function" && window.AuraSpotifyBridge.isSearchActive()) {
            window.AuraSpotifyBridge.openHome();
          }
          return;
        }
        if (val.length >= 2 && detectPlatform(val) === "search") {
          spLiveSearchDebounce = setTimeout(() => {
            spLiveSearchDebounce = null;
            if (state.activeView === "spotify" && gSearchInp.value.trim() === val) {
              window.AuraSpotifyBridge.runSearch(val);
            }
          }, 420);
        }
      }
    });
    gSearchInp.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        gSearchInp.blur();
      }
    });
  }
  if (gSearchClear) {
    gSearchClear.onclick = () => {
      if (spLiveSearchDebounce) {
        clearTimeout(spLiveSearchDebounce);
        spLiveSearchDebounce = null;
      }
      if (gSearchInp) {
        gSearchInp.value = "";
        gSearchClear.hidden = true;
        gSearchInp.focus();
      }
      if (state.activeView === "library") {
        renderHistoryList();
        return;
      }
      if (
        state.activeView === "spotify" &&
        window.AuraSpotifyBridge &&
        typeof window.AuraSpotifyBridge.isSearchActive === "function" &&
        window.AuraSpotifyBridge.isSearchActive()
      ) {
        window.AuraSpotifyBridge.openHome();
      }
    };
  }
  if ($("globalSearchForm")) {
    $("globalSearchForm").onsubmit = (e) => {
      e.preventDefault();
      if (spLiveSearchDebounce) {
        clearTimeout(spLiveSearchDebounce);
        spLiveSearchDebounce = null;
      }
      const val = (gSearchInp ? gSearchInp.value : "").trim();
      if (state.activeView === "youtube") {
        // On YouTube tab: Enter searches YouTube directly WITHOUT opening Ctrl+K overlay!
        if (val) {
          navigateYouTubeDirect(val);
        }
        return;
      }
      if (state.activeView === "library") {
        if (val && detectPlatform(val) !== "search" && detectPlatform(val) !== "idle") {
          window.sendUrlToConvertor(val);
          return;
        }
        renderHistoryList();
        return;
      }
      if (!val) {
        openQuickSearch({ tab: "commands", query: "" });
        return;
      }
      const plat = detectPlatform(val);
      if (plat !== "search" && plat !== "idle") {
        window.sendUrlToConvertor(val);
        return;
      }
      if (
        state.activeView === "spotify" &&
        window.AuraSpotifyBridge &&
        typeof window.AuraSpotifyBridge.isConnected === "function" &&
        window.AuraSpotifyBridge.isConnected()
      ) {
        // On Spotify tab: Enter searches Spotify Live directly in the right Obsidian island!
        window.AuraSpotifyBridge.runSearch(val);
        return;
      }
      const targetTab = state.activeView === "spotify" ? "spotify" : "multi";
      openQuickSearch({ tab: targetTab, query: val });
    };
  }

  if ($("btnQuickSearch")) $("btnQuickSearch").onclick = () => openQuickSearch();
  if ($("quickSearchModal")) {
    $("quickSearchModal").onclick = (e) => {
      if (e.target === $("quickSearchModal")) closeQuickSearch();
    };
  }
  if ($("btnQsClear")) {
    $("btnQsClear").onclick = () => {
      if ($("qsInput")) {
        $("qsInput").value = "";
        $("qsInput").focus();
      }
      renderQuickSearchResults("");
    };
  }
  document.querySelectorAll("#qsTabsBar [data-qstab]").forEach((btn) => {
    btn.onclick = () => {
      qsState.activeTab = btn.dataset.qstab || "multi";
      const val = ($("qsInput") ? $("qsInput").value : "").trim();
      renderQuickSearchResults(val, { immediate: true });
      if ($("qsInput")) $("qsInput").focus();
    };
  });
  document.querySelectorAll("#qsMultiDurTabs [data-stype]").forEach((btn) => {
    btn.onclick = () => {
      qsState.multiFilter = btn.dataset.stype || "all";
      const val = ($("qsInput") ? $("qsInput").value : "").trim();
      renderQuickSearchResults(val);
    };
  });
  if ($("qsInput")) $("qsInput").oninput = (e) => renderQuickSearchResults(e.target.value);
  if ($("qsForm")) {
    $("qsForm").onsubmit = (e) => {
      e.preventDefault();
      const val = ($("qsInput") ? $("qsInput").value : "").trim();
      if (!val) return;
      if (qsState.activeTab === "youtube") {
        closeQuickSearch();
        navigateYouTubeDirect(val);
        return;
      }
      const plat = detectPlatform(val);
      if (plat !== "search" && plat !== "idle") {
        closeQuickSearch();
        window.sendUrlToConvertor(val);
        return;
      }
      if (qsState.activeTab === "spotify" && window.AuraSpotifyBridge && typeof window.AuraSpotifyBridge.runSearch === "function") {
        closeQuickSearch();
        window.AuraSpotifyBridge.runSearch(val);
        return;
      }
      renderQuickSearchResults(val, { immediate: true });
    };
  }

  window.addEventListener("keydown", (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
      e.preventDefault();
      if (window.AuraAchievements) window.AuraAchievements.track("shortcut", { key: "ctrl+k" });
      if ($("quickSearchModal") && !$("quickSearchModal").hidden) closeQuickSearch();
      else openQuickSearch();
    } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "b") {
      e.preventDefault();
      if (window.AuraAchievements) window.AuraAchievements.track("shortcut", { key: "ctrl+b" });
      toggleSidebarCollapse();
    } else if (e.key === "Escape") {
      if (window.AuraNativeControls && window.AuraNativeControls.isRecordingHotkey()) return;
      closeAllPopovers();
      if ($("quickSearchModal") && !$("quickSearchModal").hidden) closeQuickSearch();
      if ($("settingsModal") && !$("settingsModal").hidden) $("settingsModal").hidden = true;
      if ($("lyricsModal") && !$("lyricsModal").hidden) $("lyricsModal").hidden = true;
      if (window.AuraLosslessAnalyzer && window.AuraLosslessAnalyzer.isOpen()) window.AuraLosslessAnalyzer.close();
    } else if (!e.ctrlKey && !e.metaKey && !e.altKey && e.key.toLowerCase() === "m") {
      const tag = (document.activeElement && document.activeElement.tagName || "").toUpperCase();
      const isEditing = tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || Boolean(document.activeElement && document.activeElement.isContentEditable);
      const wrappedOpen = Boolean($("spwOverlay") && !$("spwOverlay").hidden);
      if (!isEditing && !wrappedOpen) {
        if (state.activeView === "youtube" && window.AuraYouTubeLite && typeof window.AuraYouTubeLite.sendControl === "function") {
          e.preventDefault();
          window.AuraYouTubeLite.sendControl("mute_toggle");
        } else if (typeof window.isSpotifyLiveActiveOrPlaying === "function" && window.isSpotifyLiveActiveOrPlaying() && typeof window.toggleSpotifyMute === "function") {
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
  if ($("btnConvHeaderReset")) $("btnConvHeaderReset").onclick = () => resetConvertorToStandby();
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

  // Sidebar navigation (Old Search tab removed — unified in top bar)
  for (const v of ["studio", "explore", "player", "spotify", "youtube", "fx", "stems", "queue", "library"]) {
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
  if ($("btnPaste")) $("btnPaste").onclick = pasteAndAnalyze;
  if ($("btnStandbyPaste")) $("btnStandbyPaste").onclick = pasteAndAnalyze;
  if ($("btnPickLocalStudio")) $("btnPickLocalStudio").onclick = pickLocalFileForStudio;
  if ($("btnStandbyLocal")) $("btnStandbyLocal").onclick = pickLocalFileForStudio;
  const openConvertorLosslessAnalyzer = () => {
    if (!window.AuraLosslessAnalyzer) return;
    const m = state.currentMedia;
    if (m && m.platform === "local" && (m.local_path || m.source_url)) {
      window.AuraLosslessAnalyzer.analyzePath(m.local_path || m.source_url, m.title || m.id);
    } else {
      window.AuraLosslessAnalyzer.openEmpty();
    }
  };
  if ($("btnConvVerifyLossless")) $("btnConvVerifyLossless").onclick = openConvertorLosslessAnalyzer;
  if ($("btnStandbyVerifyLossless")) $("btnStandbyVerifyLossless").onclick = openConvertorLosslessAnalyzer;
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
  if ($("btnOpenSettings")) {
    $("btnOpenSettings").onclick = () => {
      closeAllPopovers();
      if ($("settingsModal")) $("settingsModal").hidden = false;
    };
  }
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
  $("mpTabVisual").onclick = () => { setMpTab("visual"); requestAnimationFrame(() => drawMpWaveform()); };
  $("mpTabLyrics").onclick = () => setMpTab("lyrics");
  $("mpTabFx").onclick = () => setMpTab("fx");

  $("btnPlayerBypassFx").onclick = () => {
    if (state.playerActiveTab !== "fx") {
      setMpTab("fx");
    } else {
      state.playerFxBypass = !state.playerFxBypass;
      syncMpFxControlsUI();
    }
  };
  if ($("btnMpLikeTrack")) $("btnMpLikeTrack").onclick = toggleMpLikeCurrentTrack;
  if ($("btnMpDeckFullscreen")) {
    $("btnMpDeckFullscreen").onclick = () => {
      if ($("btnMpFullscreenNow")) $("btnMpFullscreenNow").click();
    };
  }
  initMpWaveformInteractions();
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
    updateMpAmbientBackdrop("");
    updatePlayerTelemetry(null);
    syncMpLikeButtonUI();
    _mpCurrentPeaks = null;
    if ($("mpCurTime")) $("mpCurTime").textContent = "00:00";
    if ($("mpDurTime")) $("mpDurTime").textContent = "00:00";
    drawMpWaveform();
    syncMiniPlayerVisibility();
  };
  $("mpSearchInput").oninput = applyPlayerTrackFilter;
  if ($("btnMpSearchClear")) {
    $("btnMpSearchClear").onclick = () => {
      if ($("mpSearchInput")) {
        $("mpSearchInput").value = "";
        $("mpSearchInput").focus();
      }
      applyPlayerTrackFilter();
    };
  }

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
    if ($("vinylDisc")) $("vinylDisc").classList.toggle("spinning", playing && state.previewingStudioMedia);
    if ($("mpVinylDisc")) $("mpVinylDisc").classList.toggle("spinning", playing);
    if (state.activeView === "player") {
      document.querySelectorAll("#mpTracklist .mp-track-item.playing").forEach((el) => {
        el.classList.toggle("is-paused", !playing);
      });
    }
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
      if (state.activeView === "player" && state.playerActiveTab === "visual") {
        drawMpWaveform();
      }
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

  // Studio Efecte Controls (#viewFx — Obsidian Monolith 2026)
  $("btnFxAddFiles").onclick = pickLocalFilesForFx;
  $("btnFxEmptyAdd").onclick = pickLocalFilesForFx;
  $("btnFxEmptyAdd").onkeydown = (e) => {
    if (e.key === "Enter" || e.key === " ") { e.preventDefault(); pickLocalFilesForFx(); }
  };
  $("btnFxClear").onclick = () => {
    state.fxTracks = [];
    state.activeFxIndex = -1;
    fxAudio.pause();
    fxAudio.src = "";
    renderFxFilesList();
    syncFxSlidersFromTrack({ animateEq: true });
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

  // Master DSP On/Off Toggle (● DSP: Activ / DSP: Oprit)
  $("btnFxBypassToggle").onclick = () => {
    state.fxDspEnabled = !state.fxDspEnabled;
    if (state.fxDspEnabled) state.fxABOriginal = false;
    syncFxSlidersFromTrack({ animateEq: false });
  };

  // Quick A/B Original Comparison (Click to latch dry/wet OR Hold >= 280ms for momentary dry preview)
  const abBtn = $("btnFxABCompare");
  if (abBtn) {
    let abDownTs = 0;
    let abLastPointerUpTs = -1000;
    let abWasDryAtDown = false;
    let abPointerHandled = false;
    abBtn.addEventListener("pointerdown", (e) => {
      if (e.button !== 0) return;
      abPointerHandled = true;
      abDownTs = performance.now();
      abWasDryAtDown = state.fxABOriginal;
      if (!abWasDryAtDown) {
        state.fxABOriginal = true;
        syncFxSlidersFromTrack({ animateEq: false });
      }
      try { abBtn.setPointerCapture(e.pointerId); } catch (_) {}
    });
    const finishAbPointer = (e) => {
      if (!abPointerHandled) return;
      abPointerHandled = false;
      abLastPointerUpTs = performance.now();
      try { abBtn.releasePointerCapture(e.pointerId); } catch (_) {}
      const heldMs = abLastPointerUpTs - abDownTs;
      if (abWasDryAtDown) {
        state.fxABOriginal = false;
      } else if (heldMs >= 280) {
        // Hold-to-compare released -> snap right back to wet DSP!
        state.fxABOriginal = false;
      }
      syncFxSlidersFromTrack({ animateEq: false });
    };
    abBtn.addEventListener("pointerup", finishAbPointer);
    abBtn.addEventListener("pointercancel", () => {
      if (!abPointerHandled) return;
      abPointerHandled = false;
      abLastPointerUpTs = performance.now();
      if (!abWasDryAtDown) {
        state.fxABOriginal = false;
        syncFxSlidersFromTrack({ animateEq: false });
      }
    });
    abBtn.addEventListener("click", () => {
      // Ignore synthetic click right after pointerup; handle keyboard & programmatic .click()
      if (performance.now() - abLastPointerUpTs < 150) return;
      state.fxABOriginal = !state.fxABOriginal;
      syncFxSlidersFromTrack({ animateEq: false });
    });
  }

  $("btnFxSendToStems").onclick = () => {
    const tr = getActiveFxTrack();
    if (!tr) { showToast("Selectează mai întâi o melodie."); return; }
    sendPathToStemSplitter(tr.path, tr.title);
  };

  fxAudio.addEventListener("play", () => {
    setSvgHidden($("fxIconPlay"), true);
    setSvgHidden($("fxIconPause"), false);
    renderFxFilesList();
    syncMiniPlayerVisibility();
  });
  fxAudio.addEventListener("pause", () => {
    setSvgHidden($("fxIconPlay"), false);
    setSvgHidden($("fxIconPause"), true);
    renderFxFilesList();
    syncMiniPlayerVisibility();
  });
  fxAudio.addEventListener("ended", () => {
    setSvgHidden($("fxIconPlay"), false);
    setSvgHidden($("fxIconPause"), true);
    renderFxFilesList();
    drawFxWaveform();
  });
  fxAudio.addEventListener("loadedmetadata", () => {
    syncFxSlidersFromTrack({ animateEq: false });
  });
  fxAudio.addEventListener("timeupdate", () => {
    const tr = getActiveFxTrack();
    const sp = tr && !state.fxBypass ? tr.fx.speed || 1.0 : 1.0;
    $("fxCurTime").textContent = formatFxClock((fxAudio.currentTime || 0) / sp);
    drawFxWaveform();
  });

  // Interactive Retina Waveform Scrubber + Hover Time Tooltip
  const wfFrame = $("fxWaveFrame");
  const wfCanvas = $("fxWaveformCanvas");
  const wfTip = $("fxWaveTooltip");
  if (wfFrame && wfCanvas) {
    const getWaveRatio = (clientX) => {
      const rect = wfCanvas.getBoundingClientRect();
      if (rect.width <= 4) return 0;
      return Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
    };
    const updateWaveTooltip = (ratio) => {
      if (!wfTip) return;
      const tr = getActiveFxTrack();
      const baseDur = (fxAudio && Number.isFinite(fxAudio.duration) && fxAudio.duration > 0)
        ? fxAudio.duration
        : (tr && tr.duration ? tr.duration : 0);
      if (!tr || !baseDur) { wfTip.hidden = true; return; }
      const sp = !state.fxBypass ? (tr.fx.speed || 1.0) : 1.0;
      wfTip.textContent = formatFxClock((ratio * baseDur) / sp);
      const rect = wfCanvas.getBoundingClientRect();
      const xClamped = Math.max(22, Math.min(rect.width - 22, ratio * rect.width));
      wfTip.style.left = `${xClamped.toFixed(1)}px`;
      wfTip.hidden = false;
    };
    const seekWaveAt = (clientX) => {
      const ratio = getWaveRatio(clientX);
      fxWaveHoverRatio = ratio;
      updateWaveTooltip(ratio);
      const tr = getActiveFxTrack();
      const dur = (fxAudio && Number.isFinite(fxAudio.duration) && fxAudio.duration > 0)
        ? fxAudio.duration
        : (tr && tr.duration ? tr.duration : 0);
      if (tr && dur > 0) {
        if (Number.isFinite(fxAudio.duration) && fxAudio.duration > 0) {
          fxAudio.currentTime = ratio * fxAudio.duration;
        }
        const sp = !state.fxBypass ? (tr.fx.speed || 1.0) : 1.0;
        $("fxCurTime").textContent = formatFxClock((ratio * dur) / sp);
      }
      drawFxWaveform();
    };

    wfFrame.addEventListener("pointerdown", (e) => {
      if (e.button !== 0) return;
      fxWaveScrubbing = true;
      try { wfFrame.setPointerCapture(e.pointerId); } catch (_) {}
      seekWaveAt(e.clientX);
    });
    wfFrame.addEventListener("pointermove", (e) => {
      const ratio = getWaveRatio(e.clientX);
      fxWaveHoverRatio = ratio;
      if (fxWaveScrubbing) {
        seekWaveAt(e.clientX);
      } else {
        updateWaveTooltip(ratio);
        drawFxWaveform();
      }
    });
    wfFrame.addEventListener("pointerup", (e) => {
      if (!fxWaveScrubbing) return;
      fxWaveScrubbing = false;
      try { wfFrame.releasePointerCapture(e.pointerId); } catch (_) {}
    });
    wfFrame.addEventListener("pointerleave", () => {
      if (fxWaveScrubbing) return;
      fxWaveHoverRatio = -1;
      if (wfTip) wfTip.hidden = true;
      drawFxWaveform();
    });
  }

  // Preset-uri Studio buttons + Reset Preset button
  const applyFxStudioPreset = (presetKey) => {
    const preset = FX_PRESETS[presetKey] || FX_PRESETS.none;
    const tr = getActiveFxTrack();
    if (tr) {
      tr.fx = cloneFx(preset);
      const cleanTitle = tr.title || tr.file_name.replace(/\.[^.]+$/, "");
      tr.custom_name = preset.label ? `${cleanTitle} (${preset.label}).mp3` : `${cleanTitle}.mp3`;
    } else {
      state.fxDraft = cloneFx(preset);
    }
    state.fxDspEnabled = true;
    state.fxABOriginal = false;
    renderFxFilesList();
    syncFxSlidersFromTrack({ animateEq: true });
    if (presetKey && presetKey !== "none" && window.AuraAchievements) {
      window.AuraAchievements.track("fx_preset_use", { preset: presetKey });
    }
  };

  Array.from($("fxStudioPresets").querySelectorAll(".fx-p-btn")).forEach((btn) => {
    btn.onclick = () => applyFxStudioPreset(btn.dataset.fxpreset);
  });
  if ($("btnFxResetPreset")) {
    $("btnFxResetPreset").onclick = () => applyFxStudioPreset("none");
  }

  const readFxSlidersIntoTrack = (opts = {}) => {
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
    else state.fxDraft = updated;
    state.fxDspEnabled = true;
    state.fxABOriginal = false;
    renderFxFilesList();
    syncFxSlidersFromTrack({ animateEq: Boolean(opts.animateEq) });
  };
  ["fxRangeSpeed", "fxRangeReverb", "fxRangePitch", "fxRangeBass", "fxRange8d", "fxRangeMuffled", "fxRangeVinyl", "fxRangeVolume"].forEach((id) => {
    $(id).oninput = () => readFxSlidersIntoTrack({ animateEq: false });
  });
  let _achEqTracked = false;
  let _achPitchTracked = false;
  $("fxChkPitch").onchange = () => {
    readFxSlidersIntoTrack({ animateEq: false });
    if ($("fxChkPitch").checked && !_achPitchTracked && window.AuraAchievements) {
      _achPitchTracked = true;
      window.AuraAchievements.track("fx_pitch_use");
    }
  };
  $("fxChkLoudnorm").onchange = () => readFxSlidersIntoTrack({ animateEq: false });
  Array.from(document.querySelectorAll(".eq-slider")).forEach((sl) => {
    sl.oninput = () => {
      readFxSlidersIntoTrack({ animateEq: false });
      if (!_achEqTracked && Math.abs(Number(sl.value || 0)) >= 1 && window.AuraAchievements) {
        _achEqTracked = true;
        window.AuraAchievements.track("fx_eq_use");
      }
    };
  });

  // Star Feature: Interactive FabFilter-Style 5-Band Parametric EQ Canvas Controls
  const eqCanvas = $("fxParamEqCanvas");
  const eqStage = $("fxParamEqStage");
  if (eqCanvas && eqStage) {
    const findEqBandNear = (clientX, clientY, maxNodeDist = 28, fallbackNearestX = true) => {
      if (!fxEqLastLayout) drawFxParamEqCanvas();
      if (!fxEqLastLayout) return -1;
      const rect = eqCanvas.getBoundingClientRect();
      const x = clientX - rect.left;
      const y = clientY - rect.top;
      let bestIdx = -1;
      let bestDist = Infinity;
      for (const nd of fxEqLastLayout.nodeCoords) {
        const d = Math.hypot(nd.x - x, nd.y - y);
        if (d < bestDist) { bestDist = d; bestIdx = nd.idx; }
      }
      if (bestDist <= maxNodeDist) return bestIdx;
      if (!fallbackNearestX) return -1;
      // Otherwise snap to nearest band by X coordinate inside plot area
      let nearXIdx = -1;
      let minDx = Infinity;
      for (const nd of fxEqLastLayout.nodeCoords) {
        const dx = Math.abs(nd.x - x);
        if (dx < minDx) { minDx = dx; nearXIdx = nd.idx; }
      }
      return nearXIdx;
    };

    const setEqBandGain = (bandIdx, dbVal, animate = false) => {
      const clamped = Math.max(-12, Math.min(12, Math.round(dbVal * 2) / 2));
      const sl = document.querySelector(`.eq-slider[data-eqidx="${bandIdx}"]`);
      if (sl) sl.value = String(clamped);
      readFxSlidersIntoTrack({ animateEq: animate });
      if (!_achEqTracked && Math.abs(clamped) >= 1 && window.AuraAchievements) {
        _achEqTracked = true;
        window.AuraAchievements.track("fx_eq_use");
      }
    };

    eqCanvas.addEventListener("pointerdown", (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      const idx = findEqBandNear(e.clientX, e.clientY, 30, true);
      if (idx < 0 || !fxEqLastLayout) return;
      fxEqDragBand = idx;
      fxEqHoverBand = idx;
      eqCanvas.style.cursor = "ns-resize";
      try { eqCanvas.setPointerCapture(e.pointerId); } catch (_) {}
      const rect = eqCanvas.getBoundingClientRect();
      setEqBandGain(idx, fxEqLastLayout.dbOfY(e.clientY - rect.top), false);
    });

    eqCanvas.addEventListener("pointermove", (e) => {
      if (!fxEqLastLayout) drawFxParamEqCanvas();
      if (!fxEqLastLayout) return;
      const rect = eqCanvas.getBoundingClientRect();
      if (fxEqDragBand >= 0) {
        setEqBandGain(fxEqDragBand, fxEqLastLayout.dbOfY(e.clientY - rect.top), false);
        return;
      }
      const near = findEqBandNear(e.clientX, e.clientY, 26, false);
      if (near !== fxEqHoverBand) {
        fxEqHoverBand = near;
        eqCanvas.style.cursor = near >= 0 ? "ns-resize" : "crosshair";
        drawFxParamEqCanvas();
      }
    });

    const endEqDrag = (e) => {
      if (fxEqDragBand < 0) return;
      fxEqDragBand = -1;
      eqCanvas.style.cursor = fxEqHoverBand >= 0 ? "ns-resize" : "crosshair";
      try { eqCanvas.releasePointerCapture(e.pointerId); } catch (_) {}
      drawFxParamEqCanvas();
    };
    eqCanvas.addEventListener("pointerup", endEqDrag);
    eqCanvas.addEventListener("pointercancel", endEqDrag);
    eqCanvas.addEventListener("pointerleave", () => {
      if (fxEqDragBand >= 0) return;
      if (fxEqHoverBand !== -1) {
        fxEqHoverBand = -1;
        drawFxParamEqCanvas();
      }
    });

    eqCanvas.addEventListener("dblclick", (e) => {
      const idx = findEqBandNear(e.clientX, e.clientY, 36, true);
      if (idx >= 0) setEqBandGain(idx, 0, true);
    });

    eqCanvas.addEventListener("wheel", (e) => {
      const idx = findEqBandNear(e.clientX, e.clientY, 44, true);
      if (idx < 0) return;
      e.preventDefault();
      const sl = document.querySelector(`.eq-slider[data-eqidx="${idx}"]`);
      const cur = sl ? Number(sl.value || 0) : 0;
      const delta = e.deltaY < 0 ? 0.5 : -0.5;
      fxEqHoverBand = idx;
      setEqBandGain(idx, cur + delta, false);
    }, { passive: false });

    // Also allow double-click reset & wheel fine-tune directly on readout labels below the graph
    document.querySelectorAll("#studioEqBands .fx-eq-readout-item").forEach((item) => {
      const bi = Number(item.dataset.band);
      item.addEventListener("dblclick", () => setEqBandGain(bi, 0, true));
      item.addEventListener("wheel", (e) => {
        e.preventDefault();
        const sl = document.querySelector(`.eq-slider[data-eqidx="${bi}"]`);
        const cur = sl ? Number(sl.value || 0) : 0;
        setEqBandGain(bi, cur + (e.deltaY < 0 ? 0.5 : -0.5), false);
      }, { passive: false });
    });

    if (typeof ResizeObserver !== "undefined") {
      let fxRoRaf = null;
      const fxRo = new ResizeObserver(() => {
        if (state.activeView !== "fx" || fxRoRaf) return;
        fxRoRaf = requestAnimationFrame(() => {
          fxRoRaf = null;
          if (state.activeView === "fx") {
            drawFxParamEqCanvas();
            drawFxWaveform();
          }
        });
      });
      fxRo.observe(eqStage);
      if (wfFrame) fxRo.observe(wfFrame);
    }
  }
  const fxPresetsScroll = $("fxStudioPresets");
  if (fxPresetsScroll) {
    fxPresetsScroll.addEventListener("wheel", (e) => {
      if (fxPresetsScroll.scrollWidth > fxPresetsScroll.clientWidth + 2 && Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
        e.preventDefault();
        fxPresetsScroll.scrollLeft += e.deltaY;
      }
    }, { passive: false });
  }

  $("btnResetEq").onclick = () => {
    Array.from(document.querySelectorAll(".eq-slider")).forEach((sl) => (sl.value = 0));
    readFxSlidersIntoTrack({ animateEq: true });
  };

  Array.from(document.querySelectorAll(".fx-reset-dot")).forEach((btn) => {
    btn.onclick = () => {
      const k = btn.dataset.reset;
      const tr = getActiveFxTrack();
      const targetFx = tr ? tr.fx : state.fxDraft;
      if (k === "speed") targetFx.speed = 1.0;
      if (k === "reverb") targetFx.reverb = 0;
      if (k === "pitch") { targetFx.pitch_enabled = false; targetFx.pitch_semitones = 0; }
      if (k === "bass") targetFx.bass_boost = 0;
      if (k === "pan_8d") targetFx.pan_8d = 0;
      if (k === "muffled") targetFx.muffled = 0;
      if (k === "vinyl") targetFx.vinyl_crackle = 0;
      if (k === "volume") targetFx.volume = 100;
      renderFxFilesList();
      syncFxSlidersFromTrack({ animateEq: false });
    };
  });

  $("btnSaveCustomFxPreset").onclick = async () => {
    const tr = getActiveFxTrack();
    const fxToSave = tr ? tr.fx : state.fxDraft;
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

  // AI Stems (#viewStems — Obsidian Monolith 2026)
  $("btnStemsPickFile").onclick = async () => {
    const res = await fetch("/api/local/pick-for-studio", { method: "POST" });
    const d = await res.json();
    if (d.item) sendPathToStemSplitter(d.item.local_path, d.item.title, d.item);
  };
  $("btnStem2").onclick = () => {
    state.stemMode = "2stems";
    $("btnStem2").classList.add("active");
    $("btnStem4").classList.remove("active");
    updateStemsModeLabels();
  };
  $("btnStem4").onclick = () => {
    state.stemMode = "4stems";
    $("btnStem4").classList.add("active");
    $("btnStem2").classList.remove("active");
    updateStemsModeLabels();
  };
  if ($("stemsFormatSelect")) {
    $("stemsFormatSelect").onchange = syncStemsFormatToMix;
    syncStemsFormatToMix();
  }
  updateStemsModeLabels();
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

  $("btnStemsPlayToggle").onclick = async () => {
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
      for (const s of state.stemAudios) attachStemWebAudioMeter(s);
      if (stemMeterAudioCtx && stemMeterAudioCtx.state === "suspended") {
        await stemMeterAudioCtx.resume().catch(() => {});
      }
      syncStemVolumes();
      const t0 = state.stemAudios[0].audioEl.currentTime || 0;
      for (const s of state.stemAudios) {
        s.audioEl.currentTime = t0;
        s.audioEl.play().catch(() => {});
      }
      startStemMeterLoop();
      syncMiniPlayerVisibility();
    }
  };

  // Master Waveform interactive pointer scrubber + hover time tooltip
  const stemWaveWrap = $("stemsWaveformWrap");
  const stemWaveCanvas = $("stemsWaveformCanvas");
  const stemWaveTip = $("stemsWaveTooltip");
  if (stemWaveWrap && stemWaveCanvas) {
    const getStemWaveRatio = (clientX) => {
      const rect = stemWaveCanvas.getBoundingClientRect();
      if (rect.width <= 4) return 0;
      return Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
    };
    const getStemTotalDur = () => {
      const lead = state.stemAudios[0] ? state.stemAudios[0].audioEl : null;
      if (lead && Number.isFinite(lead.duration) && lead.duration > 0) return lead.duration;
      return (state.stemMixerJob && state.stemMixerJob.duration) || (state.stemSourceMeta && state.stemSourceMeta.duration) || 0;
    };
    const updateStemWaveTip = (ratio) => {
      if (!stemWaveTip) return;
      const dur = getStemTotalDur();
      if (!dur) { stemWaveTip.hidden = true; return; }
      stemWaveTip.textContent = formatFxClock(ratio * dur);
      const rect = stemWaveCanvas.getBoundingClientRect();
      const clampedX = Math.max(22, Math.min(rect.width - 22, ratio * rect.width));
      stemWaveTip.style.left = `${clampedX.toFixed(1)}px`;
      stemWaveTip.hidden = false;
    };
    const seekStemAt = (clientX) => {
      const ratio = getStemWaveRatio(clientX);
      stemWaveHoverRatio = ratio;
      updateStemWaveTip(ratio);
      const dur = getStemTotalDur();
      if (!dur) return;
      state.stemLastProg = ratio;
      for (const s of state.stemAudios) {
        if (Number.isFinite(s.audioEl.duration) && s.audioEl.duration > 0) {
          s.audioEl.currentTime = ratio * s.audioEl.duration;
        }
      }
      $("stemsCurTime").textContent = formatFxClock(ratio * dur);
      drawStemsWaveform(ratio);
      drawAllStemMiniWaveforms(ratio);
    };

    stemWaveWrap.addEventListener("pointerdown", (e) => {
      if (e.button !== 0 || !state.stemAudios.length) return;
      stemWaveScrubbing = true;
      try { stemWaveWrap.setPointerCapture(e.pointerId); } catch (_) {}
      seekStemAt(e.clientX);
    });
    stemWaveWrap.addEventListener("pointermove", (e) => {
      const ratio = getStemWaveRatio(e.clientX);
      stemWaveHoverRatio = ratio;
      if (stemWaveScrubbing) {
        seekStemAt(e.clientX);
      } else {
        updateStemWaveTip(ratio);
        drawStemsWaveform();
      }
    });
    stemWaveWrap.addEventListener("pointerup", (e) => {
      if (!stemWaveScrubbing) return;
      stemWaveScrubbing = false;
      try { stemWaveWrap.releasePointerCapture(e.pointerId); } catch (_) {}
    });
    stemWaveWrap.addEventListener("pointerleave", () => {
      if (stemWaveScrubbing) return;
      stemWaveHoverRatio = -1;
      if (stemWaveTip) stemWaveTip.hidden = true;
      drawStemsWaveform();
    });

    if (typeof ResizeObserver !== "undefined") {
      let stemsRoRaf = null;
      const stemsRo = new ResizeObserver(() => {
        if (state.activeView !== "stems" || stemsRoRaf) return;
        stemsRoRaf = requestAnimationFrame(() => {
          stemsRoRaf = null;
          if (state.activeView === "stems") {
            drawStemsWaveform();
            drawAllStemMiniWaveforms();
          }
        });
      });
      stemsRo.observe(stemWaveWrap);
    }
  }

  // Save Custom Mix (Header button)
  const runExportStemMix = async () => {
    if (!state.stemAudios.length) return;
    syncStemsFormatToMix();
    const [format, quality] = ($("stemMixFormat").value || "wav:24bit").split(":");
    const anySolo = state.stemAudios.some((s) => s.solo);
    const payloadStems = state.stemAudios.map((s) => ({
      file_path: s.file_path,
      volume: (anySolo ? s.solo : !s.muted) ? s.volume : 0,
    }));
    const btn = $("btnExportStemMix");
    const lblSpan = btn.querySelector("span");
    btn.disabled = true;
    if (lblSpan) lblSpan.textContent = "Se salvează...";
    try {
      const res = await fetch("/api/stems/export-mix", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          stems: payloadStems,
          base_title: ($("stemMixCustomTitle") && $("stemMixCustomTitle").value) || "NOXTRIX Mix",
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
      btn.disabled = !state.stemAudios.length;
      if (lblSpan) lblSpan.textContent = "Salvează Mix";
    }
  };
  $("btnExportStemMix").onclick = runExportStemMix;

  // Quick Export Preset 1: Acapella Only (Solo Vocals — click again to export)
  if ($("btnStemPresetAcapella")) {
    $("btnStemPresetAcapella").onclick = async () => {
      if (!state.stemAudios.length) return;
      const voc = state.stemAudios.find((s) => String(s.id || "").toLowerCase() === "vocals");
      if (!voc) { showToast("Canalul de voce nu este disponibil."); return; }
      const alreadyActive = $("btnStemPresetAcapella").classList.contains("is-active");
      const baseTitle = (state.stemMixerJob && state.stemMixerJob.title) || state.stemSourceTitle || "NOXTRIX";
      if ($("stemMixCustomTitle")) $("stemMixCustomTitle").value = `${baseTitle} (Acapella)`;
      if (alreadyActive) {
        const r = await fetch("/api/stems/save-single", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ stem_path: voc.file_path, add_to_library: true }),
        });
        const d = await r.json();
        if (r.ok && d.file_path) {
          loadHistory();
          loadPlayerLibrary(false);
          showToast(`Acapella salvată: ${d.file_name}`);
          revealPath(d.file_path);
        }
        return;
      }
      for (const s of state.stemAudios) {
        const isVoc = s === voc;
        s.solo = isVoc;
        s.muted = false;
        if (isVoc && s.volume === 0) {
          s.volume = 100;
          if (s.rngEl) s.rngEl.value = 100;
          if (s.vLbl) s.vLbl.textContent = "100%";
        }
      }
      syncStemVolumes();
      showToast("Preset activ: Acapella Only (click din nou sau Salvează Mix pentru export).");
    };
  }

  // Quick Export Preset 2: Karaoke / Instrumental (Mute Vocals — click again to export)
  if ($("btnStemPresetKaraoke")) {
    $("btnStemPresetKaraoke").onclick = async () => {
      if (!state.stemAudios.length) return;
      const voc = state.stemAudios.find((s) => String(s.id || "").toLowerCase() === "vocals");
      const alreadyActive = $("btnStemPresetKaraoke").classList.contains("is-active");
      const baseTitle = (state.stemMixerJob && state.stemMixerJob.title) || state.stemSourceTitle || "NOXTRIX";
      if ($("stemMixCustomTitle")) $("stemMixCustomTitle").value = `${baseTitle} (Karaoke)`;
      if (alreadyActive) {
        await runExportStemMix();
        return;
      }
      const hasInstOnly = state.stemAudios.some((s) => String(s.id || "").toLowerCase() === "instrumental");
      const is4Stem = state.stemAudios.length >= 4;
      for (const s of state.stemAudios) {
        const id = String(s.id || "").toLowerCase();
        s.solo = false;
        if (id === "vocals") {
          s.muted = true;
        } else if (is4Stem && id === "instrumental" && hasInstOnly) {
          s.muted = true;
        } else {
          s.muted = false;
          if (s.volume === 0) {
            s.volume = 100;
            if (s.rngEl) s.rngEl.value = 100;
            if (s.vLbl) s.vLbl.textContent = "100%";
          }
        }
      }
      syncStemVolumes();
      showToast("Preset activ: Karaoke / Instrumental (click din nou sau Salvează Mix pentru export).");
    };
  }

  // Quick Export Preset 3: All Channels (.ZIP)
  if ($("btnStemExportZip")) {
    $("btnStemExportZip").onclick = async () => {
      if (!state.stemAudios.length) return;
      const btn = $("btnStemExportZip");
      const lbl = $("stemExportZipLabel");
      const origTxt = lbl ? lbl.textContent : "Toate Canalele (.ZIP)";
      btn.disabled = true;
      if (lbl) lbl.textContent = "Se arhivează .ZIP...";
      try {
        const res = await fetch("/api/stems/export-zip", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            stems: state.stemAudios.map((s) => s.file_path),
            base_title: (state.stemMixerJob && state.stemMixerJob.title) || state.stemSourceTitle || "NOXTRIX Stems",
          }),
        });
        const d = await res.json();
        if (!res.ok) throw new Error(d.detail || "Eroare la crearea arhivei .ZIP.");
        showToast(`Arhivă salvată: ${d.file_name} (${d.file_size_mb} MB)`);
        revealPath(d.file_path);
      } catch (err) {
        showToast(err.message);
      } finally {
        btn.disabled = !state.stemAudios.length;
        if (lbl) lbl.textContent = origTxt;
      }
    };
  }

  // Open Folder button (Bottom-right of Quick Export Bar)
  if ($("btnStemsOpenFolder")) {
    $("btnStemsOpenFolder").onclick = async () => {
      try {
        const folderPath = (state.stemMixerJob && state.stemMixerJob.output_dir) || "";
        await fetch("/api/stems/open-folder", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ folder_path: folderPath }),
        });
      } catch (_) {
        showToast("Nu s-a putut deschide folderul.");
      }
    };
  }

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
  if ($("libSortSelect")) {
    $("libSortSelect").onchange = () => {
      state.libSortMode = $("libSortSelect").value || "recent";
      renderHistoryList();
    };
  }
  document.querySelectorAll("#libCatChips .lib-cat-btn").forEach((btn) => {
    btn.onclick = () => {
      state.libCatFilter = btn.dataset.libcat || "all";
      document.querySelectorAll("#libCatChips .lib-cat-btn").forEach((b) => {
        const act = b === btn;
        b.classList.toggle("active", act);
        b.setAttribute("aria-selected", act ? "true" : "false");
      });
      renderHistoryList();
    };
  });
  if ($("btnScanLibrary")) {
    $("btnScanLibrary").onclick = async () => {
      const scanBtn = $("btnScanLibrary");
      scanBtn.classList.add("is-spinning");
      showToast("Se scanează folderul de descărcări...");
      try {
        await loadHistory(true);
        loadPlayerLibrary(false);
        showToast(`Bibliotecă sincronizată (${state.history.length} fișiere).`);
      } finally {
        scanBtn.classList.remove("is-spinning");
      }
    };
  }
  const openLibraryLocalFolder = () => {
    if (state.outputDir) {
      revealPath(state.outputDir);
    } else {
      fetch("/api/stems/open-folder", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ folder_path: "" }),
      }).catch(() => {});
    }
  };
  if ($("btnLibOpenFolder")) {
    $("btnLibOpenFolder").onclick = openLibraryLocalFolder;
  }
  if ($("btnLibMenuOpenFolder")) {
    $("btnLibMenuOpenFolder").onclick = (e) => {
      e.stopPropagation();
      closeAllPopovers();
      openLibraryLocalFolder();
    };
  }
  if ($("btnLibMoreMenu") && $("libMorePopover")) {
    $("btnLibMoreMenu").onclick = (e) => {
      e.stopPropagation();
      const pop = $("libMorePopover");
      const willOpen = pop.hidden;
      closeAllPopovers();
      pop.hidden = !willOpen;
      $("btnLibMoreMenu").setAttribute("aria-expanded", willOpen ? "true" : "false");
      if (window.AuraYouTubeLite && typeof window.AuraYouTubeLite.checkAirspace === "function") {
        window.AuraYouTubeLite.checkAirspace();
      }
    };
    $("libMorePopover").onclick = (e) => e.stopPropagation();
  }
  if ($("historyJobsList")) {
    $("historyJobsList").addEventListener("keydown", (e) => {
      const items = state.libFilteredItems || [];
      if (!items.length) return;
      const curIdx = items.findIndex((it) => getLibraryItemKey(it) === state.libSelectedKey);
      if (e.key === "ArrowDown") {
        e.preventDefault();
        const nextIdx = curIdx < 0 ? 0 : Math.min(items.length - 1, curIdx + 1);
        selectLibraryTrack(items[nextIdx], true);
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        const prevIdx = curIdx <= 0 ? 0 : curIdx - 1;
        selectLibraryTrack(items[prevIdx], true);
      } else if (e.key === "Enter" && curIdx >= 0) {
        e.preventDefault();
        playLocalMedia(items[curIdx]);
      }
    });
  }

  // Queue & Library
  if ($("libSearchInput")) $("libSearchInput").oninput = renderHistoryList;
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
      renderQueue();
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

  if ($("btnPauseAllJobs")) {
    $("btnPauseAllJobs").onclick = async () => {
      if (state.queuePaused) {
        const res = await fetch("/api/jobs/resume-all", { method: "POST" });
        const d = await res.json().catch(() => ({}));
        for (const j of state.jobs.values()) {
          if (j.status === "paused") { j.status = "queued"; j.stage = "În așteptare..."; }
        }
        state.queuePaused = false;
        renderQueue();
        showToast(`Reluate: ${d.resumed || 0} descărcări.`);
      } else {
        const res = await fetch("/api/jobs/pause-all", { method: "POST" });
        const d = await res.json().catch(() => ({}));
        for (const j of state.jobs.values()) {
          if (["queued", "preparing", "downloading", "converting"].includes(j.status)) {
            j.status = "paused";
            j.stage = "În pauză";
            j.speed = "";
            j.eta = "";
          }
        }
        state.queuePaused = true;
        renderQueue();
        showToast(`Puse pe pauză: ${d.paused || 0} descărcări.`);
      }
    };
  }
  if ($("btnQueueOpenFolder")) {
    $("btnQueueOpenFolder").onclick = async () => {
      if (state.outputDir) {
        revealPath(state.outputDir);
      } else {
        await fetch("/api/stems/open-folder", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ folder_path: "" }),
        }).catch(() => {});
      }
    };
  }
  if ($("btnQueueAddLink")) {
    $("btnQueueAddLink").onclick = openQueueAddLinkAction;
  }
  $("btnClearFinished").onclick = async () => {
    await fetch("/api/jobs", { method: "DELETE" });
    for (const [id, j] of state.jobs.entries()) {
      if (["completed", "error", "cancelled"].includes(j.status)) state.jobs.delete(id);
    }
    renderQueue();
  };
  $("btnClearHistory").onclick = async (e) => {
    e?.stopPropagation();
    closeAllPopovers();
    await fetch("/api/history", { method: "DELETE" });
    state.history = [];
    state.libSelectedKey = "";
    renderHistoryList();
    $("navLibCount").hidden = true;
    showToast("Istoricul bibliotecii a fost golit.");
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
const _EXPLORE_COVERS_KEY = "noxtrix_explore_covers_v1";
let _exploreChartCovers = (() => {
  try {
    const raw = localStorage.getItem(_EXPLORE_COVERS_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch (_) {
    return {};
  }
})();

function saveExploreChartCover(chartId, url) {
  if (!chartId || !url) return;
  if (_exploreChartCovers[chartId] === url) return;
  _exploreChartCovers[chartId] = url;
  try {
    localStorage.setItem(_EXPLORE_COVERS_KEY, JSON.stringify(_exploreChartCovers));
  } catch (_) {}
}

function getExploreCategoryIconSvg(category) {
  const map = {
    romania: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M8.5 14.5A2.5 2.5 0 0 0 11 12c0-1.38-.5-2-1-3-1.07-2.14-.22-4.05 2-6 .5 2.5 2 4.9 4 6.5 2 1.6 3 3.5 3 5.5a7 7 0 1 1-14 0c0-1.15.43-2.29 1-3a2.5 2.5 0 0 0 2.5 2.5z"/></svg>`,
    global: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><path d="M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20"/><path d="M2 12h20"/></svg>`,
    viral: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><polyline points="22 7 13.5 15.5 8.5 10.5 2 17"/><polyline points="16 7 22 7 22 13"/></svg>`,
    hiphop: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z"/><path d="M19 10v2a7 7 0 0 1-14 0v-2"/><line x1="12" x2="12" y1="19" y2="22"/></svg>`,
    phonk: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/></svg>`,
    dance: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><circle cx="12" cy="12" r="3"/></svg>`,
    gym: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M22 12h-4l-3 9L9 3l-3 9H2"/></svg>`,
  };
  return map[category] || map.global;
}

function formatExploreLiveBadge(chart) {
  if (!chart) return "LIVE • CHARTS";
  const cat = String(chart.category || "").toLowerCase();
  const labels = {
    romania: "LIVE • ROMÂNIA",
    global: "LIVE • GLOBAL",
    viral: "LIVE • VIRAL & TIKTOK",
    hiphop: "LIVE • HIP-HOP & TRAP",
    phonk: "LIVE • PHONK & DRIFT",
    dance: "LIVE • DANCE & CLUB",
    gym: "LIVE • WORKOUT",
  };
  if (labels[cat]) return labels[cat];
  return chart.platform === "youtube" ? "LIVE • YOUTUBE TRENDING" : "LIVE • SPOTIFY CHARTS";
}

function updateExploreHeroBackdrop(rawUrl) {
  const bg = $("expHeroBgImg");
  if (!bg) return;
  if (!rawUrl) {
    bg.classList.remove("is-loaded");
    bg.removeAttribute("src");
    return;
  }
  const resolved = resolveCoverSrc(rawUrl);
  if (bg.dataset.lastSrc === resolved && bg.classList.contains("is-loaded")) return;
  bg.dataset.lastSrc = resolved;
  bg.classList.remove("is-loaded");
  bg.onload = () => bg.classList.add("is-loaded");
  bg.onerror = () => bg.classList.remove("is-loaded");
  bg.src = resolved;
  if (bg.complete && bg.naturalWidth > 0) bg.classList.add("is-loaded");
}

function setExploreLoadingState(isLoading, metaSpec = null) {
  if ($("expRefreshIco")) $("expRefreshIco").classList.toggle("spin-slow", isLoading);
  if ($("expLoadingBox")) $("expLoadingBox").hidden = !isLoading;
  if ($("expLoadedWrap")) $("expLoadedWrap").hidden = isLoading;
  if ($("expHeroSkeleton")) $("expHeroSkeleton").hidden = !isLoading;
  if ($("expHeroMeta")) $("expHeroMeta").hidden = isLoading;
  if (isLoading && metaSpec) {
    if ($("expLoadingTitle")) $("expLoadingTitle").textContent = `Se încarcă ${metaSpec.title || "clasamentul"}...`;
    if (_exploreChartCovers[metaSpec.id]) updateExploreHeroBackdrop(_exploreChartCovers[metaSpec.id]);
  }
}

const SVG_PAUSE_MINI = `<svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="4" width="4" height="16"/><rect x="14" y="4" width="4" height="16"/></svg>`;
const SVG_MORE_DOTS = `<svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><circle cx="5" cy="12" r="1.8"/><circle cx="12" cy="12" r="1.8"/><circle cx="19" cy="12" r="1.8"/></svg>`;
const SVG_COPY_LINK = `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/></svg>`;
const SVG_EXT_LINK = `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/><polyline points="15 3 21 3 21 9"/><line x1="10" x2="21" y1="14" y2="3"/></svg>`;

function closeExploreRowMenu() {
  if ($("expRowMenu")) $("expRowMenu").hidden = true;
}

function openExploreRowMenu(anchorBtn, tr, masterIdx) {
  const menu = $("expRowMenu");
  if (!menu || !anchorBtn || !tr) return;
  const wasSame = !menu.hidden && menu.dataset.trackKey === makeExploreTrackKey(tr);
  closeExploreRowMenu();
  if (wasSame) return;

  menu.dataset.trackKey = makeExploreTrackKey(tr);
  menu.innerHTML = `
    <button type="button" class="exp-rm-btn" data-act="play">${SVG_PLAY_MINI}<span>Redă acum</span></button>
    <button type="button" class="exp-rm-btn" data-act="dl">${SVG_DL_MINI}<span>Salvează / Descarcă</span></button>
    <button type="button" class="exp-rm-btn" data-act="studio">${SVG_SLIDERS}<span>Trimite în Convertor</span></button>
    <button type="button" class="exp-rm-btn" data-act="copy">${SVG_COPY_LINK}<span>Copiază link piesă</span></button>
    ${tr.source_url ? `<button type="button" class="exp-rm-btn" data-act="open">${SVG_EXT_LINK}<span>Deschide sursa</span></button>` : ""}
  `;

  menu.querySelector('[data-act="play"]').onclick = () => { closeExploreRowMenu(); playExploreTrackAtIndex(masterIdx, anchorBtn); };
  menu.querySelector('[data-act="dl"]').onclick = () => { closeExploreRowMenu(); quickDownloadExploreTrack(tr, anchorBtn); };
  menu.querySelector('[data-act="studio"]').onclick = () => { closeExploreRowMenu(); sendExploreTrackToConverter(tr); };
  menu.querySelector('[data-act="copy"]').onclick = async () => {
    closeExploreRowMenu();
    if (!tr.source_url) return;
    try {
      await navigator.clipboard.writeText(tr.source_url);
      showToast("Link-ul piesei a fost copiat!");
    } catch (_) {
      showToast(tr.source_url);
    }
  };
  const openBtn = menu.querySelector('[data-act="open"]');
  if (openBtn) {
    openBtn.onclick = () => {
      closeExploreRowMenu();
      window.open(tr.source_url, "_blank", "noopener");
    };
  }

  menu.hidden = false;
  const rect = anchorBtn.getBoundingClientRect();
  const mw = menu.offsetWidth || 208;
  const mh = menu.offsetHeight || 170;
  let left = rect.right - mw;
  if (left < 12) left = 12;
  if (left + mw > window.innerWidth - 12) left = window.innerWidth - mw - 12;
  let top = rect.bottom + 6;
  if (top + mh > window.innerHeight - 72) top = Math.max(48, rect.top - mh - 6);
  menu.style.left = `${Math.round(left)}px`;
  menu.style.top = `${Math.round(top)}px`;
}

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
  closeExploreRowMenu();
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
  if ($("expBentoLabel")) {
    $("expBentoLabel").textContent = state.explorePlatform === "youtube" ? "CATEGORII YOUTUBE" : "CLASAMENTE SPOTIFY";
  }
  if ($("expBentoCount")) {
    $("expBentoCount").textContent = `${list.length} topuri`;
  }
  for (const ch of list) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `exp-chart-card ${ch.id === state.exploreChartId ? "active" : ""}`;
    btn.dataset.chartId = ch.id;
    btn.title = `${ch.title} — ${ch.subtitle}`;
    const cachedCover = _exploreChartCovers[ch.id] || ch.cover || "";
    const thumbHtml = cachedCover
      ? `<img src="${resolveCoverSrc(cachedCover)}" alt="" loading="lazy" />`
      : getExploreCategoryIconSvg(ch.category);
    btn.innerHTML = `
      <div class="exp-cc-thumb">${thumbHtml}</div>
      <div class="exp-cc-info">
        <div class="exp-cc-title"></div>
        <div class="exp-cc-sub"></div>
      </div>
    `;
    btn.querySelector(".exp-cc-title").textContent = ch.title;
    btn.querySelector(".exp-cc-sub").textContent = ch.subtitle;
    btn.onclick = () => loadExploreChart(ch.id, false);
    shelf.appendChild(btn);
  }
}

async function loadExploreChart(chartId, forceRefresh = false) {
  state.exploreChartId = chartId;
  closeExploreRowMenu();
  renderExploreShelf();

  const metaSpec = state.exploreCatalog.find((c) => c.id === chartId);
  setExploreLoadingState(true, metaSpec);

  try {
    const qs = forceRefresh ? "?refresh=true" : "";
    const r = await fetch(`/api/explore/chart/${encodeURIComponent(chartId)}${qs}`);
    const d = await r.json();
    if (!r.ok) throw new Error(d.detail || "Nu s-a putut încărca topul.");
    state.exploreCurrentChart = d;
    const heroUrl = d.cover || (d.tracks && d.tracks[0] ? d.tracks[0].thumbnail : "");
    if (heroUrl) {
      saveExploreChartCover(d.id, heroUrl);
      renderExploreShelf();
    }
    if ($("expFilterInput")) $("expFilterInput").value = "";
    if ($("btnExpFilterClear")) $("btnExpFilterClear").hidden = true;
    renderExploreChartContent();
    if ($("expRightScroll")) $("expRightScroll").scrollTop = 0;
    if (d.platform === "spotify" && d.tracks && d.tracks.length > 20) {
      enrichExploreSpotifyCovers(d);
    }
  } catch (err) {
    showToast(err.message || "Eroare la încărcarea topului.");
  } finally {
    setExploreLoadingState(false);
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
          const resolved = resolveCoverSrc(covers[tr.id]);
          document.querySelectorAll(`#viewExplore img[data-exptrid="${CSS.escape(tr.id)}"]`).forEach((img) => {
            img.src = resolved;
          });
          if (chartObj.tracks && chartObj.tracks[0] === tr) {
            chartObj.cover = covers[tr.id];
            saveExploreChartCover(chartObj.id, covers[tr.id]);
            updateExploreHeroBackdrop(covers[tr.id]);
            renderExploreShelf();
          }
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
  if ($("expHeroEyebrow")) $("expHeroEyebrow").textContent = formatExploreLiveBadge(ch);
  if ($("expHeroTitle")) $("expHeroTitle").textContent = ch.title || "Top Trending";
  if ($("expHeroSub")) $("expHeroSub").textContent = ch.subtitle || "";
  const heroCover = ch.cover || (ch.tracks && ch.tracks[0] ? ch.tracks[0].thumbnail : "");
  updateExploreHeroBackdrop(heroCover);

  const qRaw = ($("expFilterInput") ? $("expFilterInput").value : "").trim();
  const q = qRaw.toLowerCase();
  if ($("btnExpFilterClear")) $("btnExpFilterClear").hidden = !q;

  const allTracks = ch.tracks || [];
  const filtered = q
    ? allTracks.filter((t) => `${t.title} ${t.artist}`.toLowerCase().includes(q))
    : allTracks;

  if ($("expCountBadge")) $("expCountBadge").textContent = `${filtered.length} piese`;

  const podiumSec = $("expPodiumSection");
  const podium = $("expPodiumGrid");
  const list = $("expTracksList");
  if (!podium || !list) return;
  podium.innerHTML = "";
  list.innerHTML = "";

  if (!filtered.length) {
    if (podiumSec) podiumSec.hidden = true;
    if ($("expRankingHeading")) $("expRankingHeading").textContent = q ? `REZULTATE FILTRARE` : "CLASAMENT LIVE";
    if ($("expRankingCount")) $("expRankingCount").textContent = "0 piese";
    list.innerHTML = `<div class="empty-box">Nicio piesă găsită pentru filtrul introdus.</div>`;
    return;
  }

  const showPodium = !q && filtered.length >= 3;
  if (podiumSec) podiumSec.hidden = !showPodium;
  podium.hidden = !showPodium;

  if (showPodium) {
    filtered.slice(0, 3).forEach((tr, idx) => {
      const masterIdx = allTracks.indexOf(tr);
      const isPlaying = state.explorePlayingTrackKey === makeExploreTrackKey(tr);
      const rankStr = String(idx + 1).padStart(2, "0");
      const durTxt = tr.duration ? formatDuration(tr.duration) : "";
      const artistLine = durTxt ? `${tr.artist || ""} • ${durTxt}` : (tr.artist || "");
      const qualityTxt = isPlaying ? "ACUM REDĂ" : (isYt ? "HD VIDEO • LIVE" : "HI-RES STREAM");

      const card = document.createElement("div");
      card.className = `exp-podium-card rank-${idx + 1} ${isPlaying ? "playing" : ""}`;
      card.innerHTML = `
        <img class="exp-pod-cover" data-exptrid="${tr.id || ""}" src="${resolveCoverSrc(tr.thumbnail)}" alt="" loading="lazy" />
        <div class="exp-pod-scrim" aria-hidden="true"></div>
        <span class="exp-pod-rank tnum">${rankStr}</span>
        <div class="exp-pod-top-actions">
          <button type="button" class="exp-pod-ico-btn exp-btn-dl" title="Salvează / Descarcă direct">${SVG_DL_MINI}</button>
          <button type="button" class="exp-pod-ico-btn exp-btn-st" title="Trimite în Convertor">${SVG_SLIDERS}</button>
        </div>
        <div class="exp-pod-bottom">
          <div class="exp-pod-meta">
            <div class="exp-pod-title"></div>
            <div class="exp-pod-artist tnum"></div>
            <div class="exp-pod-spec">${qualityTxt}</div>
          </div>
          <button type="button" class="exp-pod-play-fab exp-btn-play" title="${isPlaying ? "Pauză / Redare" : "Redă acum"}">${isPlaying ? SVG_PAUSE_MINI : SVG_PLAY_MINI}</button>
        </div>
      `;
      card.querySelector(".exp-pod-title").textContent = tr.title || "";
      card.querySelector(".exp-pod-artist").textContent = artistLine;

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
  if ($("expRankingHeading")) {
    if (q) {
      $("expRankingHeading").textContent = `REZULTATE FILTRARE`;
    } else if (showPodium) {
      $("expRankingHeading").textContent = `CLASAMENT LIVE (04 — ${String(allTracks.length).padStart(2, "0")})`;
    } else {
      $("expRankingHeading").textContent = `CLASAMENT LIVE`;
    }
  }
  if ($("expRankingCount")) {
    $("expRankingCount").textContent = q
      ? `${tableRows.length} din ${allTracks.length}`
      : `${tableRows.length} piese`;
  }

  for (const tr of tableRows) {
    const masterIdx = allTracks.indexOf(tr);
    const isPlaying = state.explorePlayingTrackKey === makeExploreTrackKey(tr);
    const rankNum = String(tr.index || masterIdx + 1).padStart(2, "0");

    const row = document.createElement("div");
    row.className = `exp-track-row ${isPlaying ? "playing" : ""}`;
    row.innerHTML = `
      <div class="exp-tr-idx-cell">
        <span class="exp-tr-num tnum">${rankNum}</span>
        <button type="button" class="exp-tr-play-mini exp-r-play" title="${isPlaying ? "Pauză / Redare" : "Redă acum"}">${isPlaying ? SVG_PAUSE_MINI : SVG_PLAY_MINI}</button>
      </div>
      <img class="exp-tr-cov" data-exptrid="${tr.id || ""}" src="${resolveCoverSrc(tr.thumbnail)}" alt="" loading="lazy" />
      <div class="exp-tr-meta">
        <div class="exp-tr-title"></div>
        <div class="exp-tr-artist"></div>
      </div>
      <div class="exp-tr-actions">
        <span class="exp-tr-dur tnum">${tr.duration ? formatDuration(tr.duration) : ""}</span>
        <button type="button" class="exp-tr-ico-btn exp-r-dl" title="Salvează / Descarcă">${SVG_DL_MINI}</button>
        <button type="button" class="exp-tr-ico-btn exp-r-st" title="Trimite în Convertor">${SVG_SLIDERS}</button>
        <button type="button" class="exp-tr-ico-btn exp-r-more" title="Mai multe opțiuni">${SVG_MORE_DOTS}</button>
      </div>
    `;
    row.querySelector(".exp-tr-title").textContent = tr.title || "";
    row.querySelector(".exp-tr-artist").textContent = tr.artist || "";

    const playBtn = row.querySelector(".exp-r-play");
    const dlBtn = row.querySelector(".exp-r-dl");
    const stBtn = row.querySelector(".exp-r-st");
    const moreBtn = row.querySelector(".exp-r-more");

    playBtn.onclick = (e) => { e.stopPropagation(); playExploreTrackAtIndex(masterIdx, playBtn); };
    dlBtn.onclick = (e) => { e.stopPropagation(); quickDownloadExploreTrack(tr, dlBtn); };
    stBtn.onclick = (e) => { e.stopPropagation(); sendExploreTrackToConverter(tr); };
    moreBtn.onclick = (e) => { e.stopPropagation(); openExploreRowMenu(moreBtn, tr, masterIdx); };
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
  if ($("btnExpFilterClear")) {
    $("btnExpFilterClear").onclick = () => {
      if ($("expFilterInput")) {
        $("expFilterInput").value = "";
        $("expFilterInput").focus();
      }
      renderExploreChartContent();
    };
  }
  if ($("btnExpPlayAll")) $("btnExpPlayAll").onclick = () => playExploreTrackAtIndex(0, $("btnExpPlayAll"));
  if ($("btnExpDownloadTop10")) $("btnExpDownloadTop10").onclick = () => downloadExploreTopBatch(10);
  if ($("btnExpOpenInStudio")) $("btnExpOpenInStudio").onclick = () => openExploreChartInStudio();
  document.addEventListener("click", (e) => {
    const menu = $("expRowMenu");
    if (menu && !menu.hidden && !menu.contains(e.target) && !e.target.closest(".exp-r-more")) {
      closeExploreRowMenu();
    }
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") closeExploreRowMenu();
  });
  if ($("expRightScroll")) {
    $("expRightScroll").addEventListener("scroll", () => closeExploreRowMenu(), { passive: true });
  }
}
