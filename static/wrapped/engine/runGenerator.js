// @ts-check
/**
 * Procedural Wrapped Run Generator (`runGenerator.js`)
 * Generates a fresh `runSeed` on every launch, tracks recent editions in `localStorage`
 * so the same visual edition never repeats twice in a row, and constructs a 22–26 slide
 * 7-Chapter tactile Wrapped deck tailored to the user's real WrappedData.
 */

import { VISUAL_PRESETS, getVisualPreset } from "../themes/visualPresets.js";
import { NARRATOR_PERSONAS, getNarratorPersona } from "../narrators/personas.js";

/** @typedef {import("../types.d.ts").WrappedData} WrappedData */
/** @typedef {import("../types.d.ts").WrappedRunConfig} WrappedRunConfig */
/** @typedef {import("../types.d.ts").SlideSpec} SlideSpec */
/** @typedef {import("../types.d.ts").VisualPresetId} VisualPresetId */
/** @typedef {import("../types.d.ts").NarratorPersonaId} NarratorPersonaId */
/** @typedef {import("../types.d.ts").Object3DSetId} Object3DSetId */
/** @typedef {import("../types.d.ts").FoilPatternId} FoilPatternId */
/** @typedef {import("../types.d.ts").MiniGameVariantId} MiniGameVariantId */

const HISTORY_KEY = "aura_wrapped_v2_run_history";

/** @type {Object3DSetId[]} */
const OBJ_SETS = ["dice-vinyl", "heart-star", "lock-bolt"];
/** @type {FoilPatternId[]} */
const FOIL_PATTERNS = [
  "prismatic-diag",
  "thermal-iridescent",
  "chrome-wave",
  "aurora-foil",
  "amber-hologram",
];

/**
 * Deterministic Mulberry32 PRNG.
 * @param {number} seed
 * @returns {() => number}
 */
export function createRng(seed) {
  let a = (Number(seed) || 1) >>> 0;
  return function next() {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Fresh 32-bit runSeed.
 * @returns {number}
 */
export function createFreshSeed() {
  const t = Date.now() & 0xfffffff;
  const r =
    typeof crypto !== "undefined" && typeof crypto.getRandomValues === "function"
      ? crypto.getRandomValues(new Uint32Array(1))[0]
      : Math.floor(Math.random() * 0xffffffff);
  return ((t ^ (r * 2654435761)) >>> 0) || 20261;
}

/**
 * @template T
 * @param {T[]} arr
 * @param {() => number} rng
 * @returns {T}
 */
function pick(arr, rng) {
  return arr[Math.floor(rng() * arr.length) % arr.length];
}

/**
 * @param {Storage | null} [storageObj]
 */
function loadHistory(storageObj) {
  const store = storageObj || (typeof localStorage !== "undefined" ? localStorage : null);
  const empty = {
    editionNumber: 100,
    lastPresetId: "",
    lastNarratorId: "",
    lastMiniGame: "",
    recentPresets: /** @type {string[]} */ ([]),
  };
  if (!store) return empty;
  try {
    const raw = store.getItem(HISTORY_KEY);
    if (!raw) return empty;
    const p = JSON.parse(raw);
    return {
      editionNumber: Number(p.editionNumber || 100),
      lastPresetId: String(p.lastPresetId || ""),
      lastNarratorId: String(p.lastNarratorId || ""),
      lastMiniGame: String(p.lastMiniGame || ""),
      recentPresets: Array.isArray(p.recentPresets) ? p.recentPresets.slice(-3) : [],
    };
  } catch (_) {
    return empty;
  }
}

/**
 * @param {ReturnType<typeof loadHistory>} h
 * @param {Storage | null} [storageObj]
 */
function saveHistory(h, storageObj) {
  const store = storageObj || (typeof localStorage !== "undefined" ? localStorage : null);
  if (!store) return;
  try {
    store.setItem(HISTORY_KEY, JSON.stringify(h));
  } catch (_) {}
}

/**
 * Build a fresh, non-repeating `WrappedRunConfig` (22–26 slides across 7 Chapters).
 * @param {WrappedData} data
 * @param {object} [opts]
 * @param {number} [opts.runSeed]
 * @param {VisualPresetId} [opts.forcePresetId]
 * @param {NarratorPersonaId} [opts.forceNarratorId]
 * @param {Storage | null} [opts.storage]
 * @param {boolean} [opts.persistHistory]
 * @returns {WrappedRunConfig}
 */
export function generateWrappedRun(data, opts = {}) {
  const runSeed = opts.runSeed !== undefined ? (Number(opts.runSeed) >>> 0) : createFreshSeed();
  const rng = createRng(runSeed);
  const hist = loadHistory(opts.storage);

  // 1) Visual Preset — NEVER repeats the previous run's visual world!
  let preset;
  if (opts.forcePresetId) {
    preset = getVisualPreset(opts.forcePresetId);
  } else {
    const nonRepeat = VISUAL_PRESETS.filter((p) => p.id !== hist.lastPresetId);
    const fresher = nonRepeat.filter((p) => !hist.recentPresets.slice(-2).includes(p.id));
    preset = pick(fresher.length >= 2 ? fresher : nonRepeat, rng);
  }

  // 2) Narrator Persona — prefers a fresh dry-wit/witty voice each run
  let narrator;
  if (opts.forceNarratorId) {
    narrator = getNarratorPersona(opts.forceNarratorId);
  } else {
    const freshVoices = NARRATOR_PERSONAS.filter((n) => n.id !== hist.lastNarratorId);
    narrator = pick(freshVoices.length ? freshVoices : NARRATOR_PERSONAS, rng);
  }

  // 3) Procedural variation parameters
  const object3DSet = pick(OBJ_SETS, rng);
  const foilPattern = rng() > 0.35 ? preset.foilPattern : pick(FOIL_PATTERNS, rng);
  const sceneTintHue = Math.round((rng() - 0.5) * 34);
  const listStyleVariant = Math.floor(rng() * 3);

  // Choose Slide 14 mini-game dynamically from valid payloads without repeating last run if possible
  /** @type {MiniGameVariantId[]} */
  const allGames = ["guess-track-1", "older-track", "true-or-false"];
  const validGames = allGames.filter((g) => data.miniGames[g] && data.miniGames[g].available);
  const nonRepGames = validGames.filter((g) => g !== hist.lastMiniGame);
  const fallbackGame = /** @type {MiniGameVariantId[]} */ (["true-or-false"]);
  const miniGameVariant = pick(
    nonRepGames.length ? nonRepGames : validGames.length ? validGames : fallbackGame,
    rng
  );

  const editionNumber = hist.editionNumber + 1;
  const editionBadge = `ED. #${editionNumber} • ${preset.shortBadge} • ${narrator.name}`;

  // 4) Build the 7-Chapter 22–26 Slide Sequence (omitting optional slides cleanly when data missing)
  /** @type {SlideSpec[]} */
  const slides = [];
  /**
   * @param {Omit<SlideSpec, "index" | "seedSlice" | "variant">} s
   */
  const add = (s) => {
    slides.push({
      ...s,
      index: slides.length,
      seedSlice: ((runSeed + slides.length * 6151) >>> 0),
      variant: Math.floor(rng() * 3),
    });
  };

  // --- CAPITOLUL I: Intro Sonic & Începutul Poveștii (Slides 1–4) ---
  add({
    id: "ch1-intro",
    type: "sonic-ripple-intro",
    chapterNum: 1,
    chapterTitle: "Intro Sonic",
    title: "Sonic Ripple Intro",
    durationMs: 14000,
    interactive: true,
    top20Kind: null,
    bgMode: "ripples",
    soundtrackSlot: "intro",
  });
  add({
    id: "ch1-global",
    type: "global-pulse-ticker",
    chapterNum: 1,
    chapterTitle: "Intro Sonic",
    title: "Global Pulse Ticker",
    durationMs: 11500,
    interactive: false,
    top20Kind: null,
    bgMode: "globe",
    soundtrackSlot: "intro",
  });
  add({
    id: "ch1-origin",
    type: "origin-point",
    chapterNum: 1,
    chapterTitle: "Intro Sonic",
    title: "Origin Point",
    durationMs: 14500,
    interactive: false,
    top20Kind: null,
    bgMode: "waves",
    soundtrackSlot: "intro",
  });
  add({
    id: "ch1-tally",
    type: "escalating-tally",
    chapterNum: 1,
    chapterTitle: "Intro Sonic",
    title: "Escalating Tally Counter",
    durationMs: 16500,
    interactive: false,
    top20Kind: null,
    bgMode: "waves",
    soundtrackSlot: "intro",
  });

  // --- CAPITOLUL II: Vârsta de Ascultare & Genurile Interactive (Slides 5–9) ---
  add({
    id: "ch2-age-teaser",
    type: "age-teaser",
    chapterNum: 2,
    chapterTitle: "Vârsta & Genuri",
    title: "Teaser Listening Age",
    durationMs: 10500,
    interactive: false,
    top20Kind: null,
    bgMode: "ripples",
    soundtrackSlot: "era",
  });
  add({
    id: "ch2-age-guess",
    type: "age-guess-game",
    chapterNum: 2,
    chapterTitle: "Vârsta & Genuri",
    title: "Ghicește Listening Age",
    durationMs: 18000,
    interactive: true,
    top20Kind: null,
    bgMode: "waves",
    soundtrackSlot: "era",
  });
  add({
    id: "ch2-age-reveal",
    type: "age-reveal",
    chapterNum: 2,
    chapterTitle: "Vârsta & Genuri",
    title: "Reveal Listening Age",
    durationMs: 16000,
    interactive: false,
    top20Kind: null,
    bgMode: "ripples",
    soundtrackSlot: "era",
  });
  add({
    id: "ch2-genres-teaser",
    type: "genres-teaser",
    chapterNum: 2,
    chapterTitle: "Vârsta & Genuri",
    title: "Teaser Genuri",
    durationMs: 10500,
    interactive: false,
    top20Kind: null,
    bgMode: "waves",
    soundtrackSlot: "genre",
  });
  add({
    id: "ch2-top-genres",
    type: "top-genres-interactive",
    chapterNum: 2,
    chapterTitle: "Vârsta & Genuri",
    title: "Top 5 Genuri (Tap to change)",
    durationMs: 19500,
    interactive: true,
    top20Kind: null,
    bgMode: "waves",
    soundtrackSlot: "genre",
  });

  // --- CAPITOLUL III: „Sound Status” 3D & Personalitatea Sonoră (Slides 10–11) ---
  add({
    id: "ch3-status-teaser",
    type: "sound-status-teaser",
    chapterNum: 3,
    chapterTitle: "Sound Status 3D",
    title: "3D Iridescent Objects",
    durationMs: 12000,
    interactive: false,
    top20Kind: null,
    bgMode: "waves",
    soundtrackSlot: "genre",
  });
  add({
    id: "ch3-status-reveal",
    type: "sound-status-reveal",
    chapterNum: 3,
    chapterTitle: "Sound Status 3D",
    title: "Reveal Sound Status",
    durationMs: 16500,
    interactive: false,
    top20Kind: null,
    bgMode: "ripples",
    soundtrackSlot: "genre",
  });

  // --- CAPITOLUL IV: Top Piese cu Mosaic Zoom & Countdown (Slides 12–16) ---
  add({
    id: "ch4-tracks-teaser",
    type: "tracks-teaser",
    chapterNum: 4,
    chapterTitle: "Top Piese",
    title: "Teaser Top Piese",
    durationMs: 10500,
    interactive: false,
    top20Kind: null,
    bgMode: "waves",
    soundtrackSlot: "track3",
  });
  add({
    id: "ch4-mosaic-cd",
    type: "tracks-mosaic-countdown",
    chapterNum: 4,
    chapterTitle: "Top Piese",
    title: "Countdown #3 → #2 (Mosaic)",
    durationMs: 18500,
    interactive: false,
    top20Kind: null,
    bgMode: "mosaic",
    soundtrackSlot: "track3",
  });
  add({
    id: "ch4-minigame",
    type: "tracks-minigame",
    chapterNum: 4,
    chapterTitle: "Top Piese",
    title: "Mini-Joc Piese",
    durationMs: 18000,
    interactive: true,
    top20Kind: null,
    bgMode: "waves",
    soundtrackSlot: "track2",
  });
  add({
    id: "ch4-track1",
    type: "track-1-reveal",
    chapterNum: 4,
    chapterTitle: "Top Piese",
    title: "Grand Reveal: Piesa #1",
    durationMs: 18000,
    interactive: false,
    top20Kind: null,
    bgMode: "mosaic",
    soundtrackSlot: "track1",
  });
  add({
    id: "ch4-top5-tracks",
    type: "top-5-tracks",
    chapterNum: 4,
    chapterTitle: "Top Piese",
    title: "Top 5 Piese + TOP 20",
    durationMs: 17500,
    interactive: false,
    top20Kind: "tracks",
    bgMode: "waves",
    soundtrackSlot: "track1",
  });

  // --- CAPITOLUL V: Playlist-uri & „Dig Through Your Crate” pentru Albume (Slides 17–19) ---
  if (data.topPlaylists.length > 0) {
    add({
      id: "ch5-playlists",
      type: "top-playlists",
      chapterNum: 5,
      chapterTitle: "Playlist-uri & Crate",
      title: "Top Playlists Collage",
      durationMs: 17000,
      interactive: true,
      top20Kind: null,
      bgMode: "waves",
      soundtrackSlot: "crate",
    });
  }
  if (data.topAlbums.length > 0) {
    add({
      id: "ch5-crate",
      type: "album-crate-dig",
      chapterNum: 5,
      chapterTitle: "Playlist-uri & Crate",
      title: "Dig Through Your Crate",
      durationMs: 22000,
      interactive: true,
      top20Kind: null,
      bgMode: "waves",
      soundtrackSlot: "crate",
    });
    add({
      id: "ch5-top5-albums",
      type: "top-5-albums",
      chapterNum: 5,
      chapterTitle: "Playlist-uri & Crate",
      title: "Top 5 Albume + TOP 20",
      durationMs: 16500,
      interactive: false,
      top20Kind: "albums",
      bgMode: "waves",
      soundtrackSlot: "crate",
    });
  }

  // --- CAPITOLUL VI: „Your Listening Place” (Scenă Panoramică Interactivă) (Slides 20–21) ---
  add({
    id: "ch6-airplane",
    type: "airplane-window-teaser",
    chapterNum: 6,
    chapterTitle: "Listening Place",
    title: "Fereastră de Avion",
    durationMs: 12000,
    interactive: false,
    top20Kind: null,
    bgMode: "waves",
    soundtrackSlot: "place",
  });
  add({
    id: "ch6-place-360",
    type: "listening-place-360",
    chapterNum: 6,
    chapterTitle: "Listening Place",
    title: "Your Listening Place (360°)",
    durationMs: 22000,
    interactive: true,
    top20Kind: null,
    bgMode: "clean",
    soundtrackSlot: "place",
  });

  // --- CAPITOLUL VII: Trading Card Pack Top 5 Artiști, Sonic Twin & Warp Finale (Slides 22–26) ---
  add({
    id: "ch7-pack-teaser",
    type: "artists-pack-teaser",
    chapterNum: 7,
    chapterTitle: "Trading Pack & Finale",
    title: "Teaser Pachet Sigilat",
    durationMs: 11500,
    interactive: false,
    top20Kind: null,
    bgMode: "waves",
    soundtrackSlot: "artist1",
  });
  add({
    id: "ch7-trading-pack",
    type: "trading-card-pack",
    chapterNum: 7,
    chapterTitle: "Trading Pack & Finale",
    title: "Holographic Trading Card Pack",
    durationMs: 26000,
    interactive: true,
    top20Kind: null,
    bgMode: "waves",
    soundtrackSlot: "artist1",
  });
  add({
    id: "ch7-artists-bubbles",
    type: "top-5-artists-bubbles",
    chapterNum: 7,
    chapterTitle: "Trading Pack & Finale",
    title: "Top 5 Artiști + TOP 20",
    durationMs: 17500,
    interactive: false,
    top20Kind: "artists",
    bgMode: "waves",
    soundtrackSlot: "artist1",
  });
  add({
    id: "ch7-sonic-twin",
    type: "sonic-twin",
    chapterNum: 7,
    chapterTitle: "Trading Pack & Finale",
    title: "Sonic Twin & Discovery",
    durationMs: 17500,
    interactive: false,
    top20Kind: null,
    bgMode: "globe",
    soundtrackSlot: "finale",
  });
  add({
    id: "ch7-warp-finale",
    type: "warp-finale-poster",
    chapterNum: 7,
    chapterTitle: "Trading Pack & Finale",
    title: "Warp-Speed & Poster Final",
    durationMs: 20000,
    interactive: true,
    top20Kind: null,
    bgMode: "warp",
    soundtrackSlot: "finale",
  });

  const estimatedDurationSec = Math.round(slides.reduce((a, s) => a + s.durationMs, 0) / 1000);

  if (opts.persistHistory !== false) {
    saveHistory(
      {
        editionNumber,
        lastPresetId: preset.id,
        lastNarratorId: narrator.id,
        lastMiniGame: miniGameVariant,
        recentPresets: [...hist.recentPresets, preset.id].slice(-3),
      },
      opts.storage
    );
  }

  return {
    runSeed,
    editionNumber,
    editionBadge,
    timeRange: data.timeRange,
    preset,
    narrator,
    object3DSet,
    foilPattern,
    miniGameVariant,
    sceneTintHue,
    listStyleVariant,
    slides,
    estimatedDurationSec,
    generatedAt: Date.now(),
  };
}
