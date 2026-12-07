// @ts-check
/**
 * 5 Curated Visual Directions for the Tactile Modern Wrapped Engine.
 * All 5 live on textured dark charcoal/obsidian canvases with subtle animated film grain
 * and fluid GPU-friendly luminous/thermal waves.
 */

/** @typedef {import("../types.d.ts").VisualPreset} VisualPreset */
/** @typedef {import("../types.d.ts").VisualPresetId} VisualPresetId */

/** @type {VisualPreset[]} */
export const VISUAL_PRESETS = [
  {
    id: "thermal-infrared",
    name: "Thermal Infrared",
    shortBadge: "THERMAL IR",
    tagline: "Unde infraroșii incandescente, albastru ultraviolet și film grain analog.",
    fonts: {
      display: "'Syne', 'Space Grotesk', 'Inter', sans-serif",
      body: "'Inter', sans-serif",
      mono: "'JetBrains Mono', monospace",
    },
    colors: {
      bg: "#09080c",
      bgDeep: "#040307",
      surface: "rgba(22, 18, 28, 0.72)",
      border: "rgba(255, 118, 56, 0.34)",
      text: "#fffaf5",
      muted: "#c6b7b0",
      accent: "#ff5c28",
      accent2: "#ffbe2e",
      accent3: "#38bdf8",
      accent4: "#7c3aed",
      inkOnAccent: "#090606",
    },
    grainOpacity: 0.085,
    foilPattern: "thermal-iridescent",
    waveMode: "thermal",
    audioTimbre: "thermal-warm",
  },
  {
    id: "holographic-chrome",
    name: "Holographic Chrome",
    shortBadge: "HOLO CHROME",
    tagline: "Crom lichid, reflexii opal-iridescente și minimalism futurist.",
    fonts: {
      display: "'Space Grotesk', 'Orbitron', 'Inter', sans-serif",
      body: "'Inter', sans-serif",
      mono: "'JetBrains Mono', monospace",
    },
    colors: {
      bg: "#070912",
      bgDeep: "#03040a",
      surface: "rgba(18, 23, 40, 0.68)",
      border: "rgba(218, 232, 255, 0.32)",
      text: "#f6f9ff",
      muted: "#aab9d6",
      accent: "#67e8f9",
      accent2: "#e879f9",
      accent3: "#e2e8f0",
      accent4: "#818cf8",
      inkOnAccent: "#050712",
    },
    grainOpacity: 0.065,
    foilPattern: "chrome-wave",
    waveMode: "chrome",
    audioTimbre: "chrome-glass",
  },
  {
    id: "acid-neon-grain",
    name: "Acid Neon Grain",
    shortBadge: "ACID GRAIN",
    tagline: "Chartreuse electric, roz incendiar și granulație cinematografică.",
    fonts: {
      display: "'Syne', 'Bebas Neue', 'Inter', sans-serif",
      body: "'Space Grotesk', 'Inter', sans-serif",
      mono: "'JetBrains Mono', monospace",
    },
    colors: {
      bg: "#070a08",
      bgDeep: "#030504",
      surface: "rgba(17, 24, 19, 0.74)",
      border: "rgba(198, 255, 0, 0.34)",
      text: "#f7fff0",
      muted: "#b0c7a8",
      accent: "#c6ff00",
      accent2: "#ff3385",
      accent3: "#00f0ff",
      accent4: "#a3e635",
      inkOnAccent: "#060806",
    },
    grainOpacity: 0.09,
    foilPattern: "prismatic-diag",
    waveMode: "acid",
    audioTimbre: "acid-punch",
  },
  {
    id: "midnight-aurora",
    name: "Midnight Aurora",
    shortBadge: "AURORA",
    tagline: "Valuri boreale turcoaz-violet, glassmorphism fin și atmosferă nocturnă.",
    fonts: {
      display: "'Fraunces', 'Playfair Display', Georgia, serif",
      body: "'Inter', sans-serif",
      mono: "'JetBrains Mono', monospace",
    },
    colors: {
      bg: "#060b16",
      bgDeep: "#03050c",
      surface: "rgba(16, 26, 48, 0.56)",
      border: "rgba(165, 243, 252, 0.28)",
      text: "#f3f8ff",
      muted: "#b4c5e0",
      accent: "#2dd4bf",
      accent2: "#a78bfa",
      accent3: "#f472b6",
      accent4: "#38bdf8",
      inkOnAccent: "#031216",
    },
    grainOpacity: 0.06,
    foilPattern: "aurora-foil",
    waveMode: "aurora",
    audioTimbre: "aurora-silk",
  },
  {
    id: "retro-analog-vinyl",
    name: "Retro Analog Vinyl",
    shortBadge: "ANALOG VINYL",
    tagline: "Chihlimbar cald, portocaliu ars, hârtie texturată și granulație de 35mm.",
    fonts: {
      display: "'Playfair Display', 'Fraunces', Georgia, serif",
      body: "'Inter', sans-serif",
      mono: "'JetBrains Mono', monospace",
    },
    colors: {
      bg: "#120c09",
      bgDeep: "#0a0604",
      surface: "rgba(32, 22, 16, 0.76)",
      border: "rgba(251, 191, 36, 0.34)",
      text: "#fdf4e7",
      muted: "#d2b9a2",
      accent: "#f97316",
      accent2: "#fbbf24",
      accent3: "#fb7185",
      accent4: "#f59e0b",
      inkOnAccent: "#140904",
    },
    grainOpacity: 0.095,
    foilPattern: "amber-hologram",
    waveMode: "vinyl",
    audioTimbre: "vinyl-analog",
  },
];

/**
 * @param {VisualPresetId} id
 * @returns {VisualPreset}
 */
export function getVisualPreset(id) {
  return VISUAL_PRESETS.find((p) => p.id === id) || VISUAL_PRESETS[0];
}

/**
 * Apply active visual preset CSS variables onto target element.
 * @param {HTMLElement | null} el
 * @param {VisualPreset} preset
 */
export function applyPresetCssVars(el, preset) {
  if (!el || !preset) return;
  const c = preset.colors;
  const s = el.style;
  el.dataset.preset = preset.id;
  s.setProperty("--wr-bg", c.bg);
  s.setProperty("--wr-bg-deep", c.bgDeep);
  s.setProperty("--wr-surface", c.surface);
  s.setProperty("--wr-border", c.border);
  s.setProperty("--wr-text", c.text);
  s.setProperty("--wr-muted", c.muted);
  s.setProperty("--wr-accent", c.accent);
  s.setProperty("--wr-accent2", c.accent2);
  s.setProperty("--wr-accent3", c.accent3);
  s.setProperty("--wr-accent4", c.accent4);
  s.setProperty("--wr-ink-on-accent", c.inkOnAccent);
  s.setProperty("--wr-font-display", preset.fonts.display);
  s.setProperty("--wr-font-body", preset.fonts.body);
  s.setProperty("--wr-font-mono", preset.fonts.mono);
  s.setProperty("--wr-grain", String(preset.grainOpacity));
}
