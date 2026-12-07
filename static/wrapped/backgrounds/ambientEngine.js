// @ts-check
/**
 * Ambient Fluid & Thermal Wave Background Engine (`ambientEngine.js`)
 * Drives both the centered 9:16 stage canvas and the blurred desktop ambient backdrop.
 * Supports 5 visual wave modes + special scene modes:
 *   - `ripples`: Concentric glowing sonic ripples top & bottom (Intro, Listening Age, Sound Status)
 *   - `globe`: Subtle blurred rotating thermal Earth globe (Global Pulse Ticker, Sonic Twin)
 *   - `warp`: Radial warp-speed light streaks flying past camera (Grand Finale Outro)
 *   - `waves`: Fluid preset-driven chromatic waves (Thermal, Chrome, Acid, Aurora, Vinyl)
 *   - `clean` / `mosaic`: Subtle dark vignette so specialized DOM/360 scenes shine cleanly
 */

/** @typedef {import("../types.d.ts").VisualPreset} VisualPreset */
/** @typedef {import("../types.d.ts").SlideSpec} SlideSpec */

/**
 * @param {string} hex
 * @param {number} alpha
 */
function rgba(hex, alpha) {
  const c = String(hex || "#ff5c28").replace("#", "").trim();
  const full = c.length === 3 ? c.split("").map((x) => x + x).join("") : c.padEnd(6, "0");
  const n = parseInt(full.slice(0, 6), 16);
  const r = (n >> 16) & 255;
  const g = (n >> 8) & 255;
  const b = n & 255;
  return `rgba(${r},${g},${b},${Math.max(0, Math.min(1, alpha)).toFixed(3)})`;
}

export class WrappedAmbientEngine {
  /**
   * @param {HTMLCanvasElement | null} stageCanvas
   * @param {HTMLCanvasElement | null} backdropCanvas
   */
  constructor(stageCanvas, backdropCanvas) {
    this.stageCanvas = stageCanvas;
    this.backdropCanvas = backdropCanvas;
    /** @type {VisualPreset | null} */
    this.preset = null;
    /** @type {SlideSpec["bgMode"]} */
    this.mode = "waves";
    /** @type {string | null} */
    this.overrideAccent = null;
    this.slideIndex = 0;
    this.running = false;
    this.paused = false;
    /** @type {number | null} */
    this.rafId = null;
    this.t = 0;
    this.lastTs = 0;
    this.warpBoost = 0;
    /** @type {() => number} */
    this.getBeat = () => 0.14;
    /** @type {Array<{ ang: number; dist: number; speed: number; len: number; ci: number }>} */
    this.warpStars = Array.from({ length: 78 }, (_, i) => ({
      ang: (i / 78) * Math.PI * 2 + ((i * 19) % 7) * 0.08,
      dist: ((i * 37) % 100) / 100,
      speed: 0.45 + ((i * 23) % 10) * 0.09,
      len: 14 + (i % 5) * 12,
      ci: i % 3,
    }));
    this._onResize = () => this.resize();
  }

  /**
   * @param {VisualPreset} preset
   * @param {() => number} [getBeat]
   */
  configure(preset, getBeat) {
    this.preset = preset;
    if (getBeat) this.getBeat = getBeat;
    this.resize();
  }

  /**
   * @param {SlideSpec["bgMode"]} mode
   * @param {number} slideIndex
   */
  setMode(mode, slideIndex) {
    this.mode = mode || "waves";
    this.slideIndex = slideIndex;
    this.overrideAccent = null;
    if (mode === "warp") this.warpBoost = 1;
  }

  /**
   * Temporarily tint ambient waves when user taps a genre on Slide 9!
   * @param {string | null} hex
   */
  setAccentOverride(hex) {
    this.overrideAccent = hex;
  }

  /**
   * @param {boolean} p
   */
  setPaused(p) {
    this.paused = Boolean(p);
  }

  resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    if (this.stageCanvas) {
      const r = this.stageCanvas.getBoundingClientRect();
      const w = Math.max(320, Math.round((r.width || 430) * dpr));
      const h = Math.max(560, Math.round((r.height || 800) * dpr));
      if (this.stageCanvas.width !== w || this.stageCanvas.height !== h) {
        this.stageCanvas.width = w;
        this.stageCanvas.height = h;
      }
    }
    if (this.backdropCanvas) {
      const w = Math.max(240, Math.round(window.innerWidth * 0.35));
      const h = Math.max(240, Math.round(window.innerHeight * 0.35));
      if (this.backdropCanvas.width !== w || this.backdropCanvas.height !== h) {
        this.backdropCanvas.width = w;
        this.backdropCanvas.height = h;
      }
    }
  }

  start() {
    if (this.running) return;
    this.running = true;
    this.lastTs = performance.now();
    window.addEventListener("resize", this._onResize);
    this.resize();

    const frame = (/** @type {number} */ now) => {
      if (!this.running) return;
      this.rafId = requestAnimationFrame(frame);
      const dt = Math.min(0.05, Math.max(0.005, (now - this.lastTs) / 1000));
      this.lastTs = now;
      if (document.body && document.body.classList.contains("eco-ram-mode")) return;

      const beat = this.paused ? 0 : this.getBeat();
      if (!this.paused) {
        this.t += dt * (1 + beat * 1.35);
        this.warpBoost = Math.max(0, this.warpBoost - dt * 0.45);
      }
      if (this.preset) {
        this._drawStage(beat);
        this._drawBackdrop(beat);
      }
    };
    this.rafId = requestAnimationFrame(frame);
  }

  stop() {
    this.running = false;
    window.removeEventListener("resize", this._onResize);
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }

  _activePalette() {
    const c = (this.preset && this.preset.colors) || {
      bg: "#09080c",
      bgDeep: "#040307",
      accent: "#ff5c28",
      accent2: "#ffbe2e",
      accent3: "#38bdf8",
      accent4: "#7c3aed",
    };
    return {
      bg: c.bg,
      bgDeep: c.bgDeep,
      c1: this.overrideAccent || c.accent,
      c2: c.accent2,
      c3: c.accent3,
      c4: c.accent4,
    };
  }

  /**
   * @param {number} beat
   */
  _drawBackdrop(beat) {
    const cv = this.backdropCanvas;
    if (!cv) return;
    const ctx = cv.getContext("2d");
    if (!ctx) return;
    const w = cv.width;
    const h = cv.height;
    const p = this._activePalette();
    const ph = this.slideIndex * 0.7;

    ctx.fillStyle = p.bgDeep;
    ctx.fillRect(0, 0, w, h);

    const orbs = [
      { x: 0.25 + Math.sin(this.t * 0.3 + ph) * 0.14, y: 0.28 + Math.cos(this.t * 0.24) * 0.12, c: p.c1, r: 0.56 },
      { x: 0.76 + Math.cos(this.t * 0.26 + ph) * 0.14, y: 0.74 + Math.sin(this.t * 0.22) * 0.12, c: p.c2, r: 0.52 },
      { x: 0.5 + Math.sin(this.t * 0.2 - ph) * 0.16, y: 0.5, c: p.c3, r: 0.45 },
    ];
    for (const o of orbs) {
      const rad = Math.max(w, h) * o.r * (1 + beat * 0.18);
      const g = ctx.createRadialGradient(o.x * w, o.y * h, 0, o.x * w, o.y * h, rad);
      g.addColorStop(0, rgba(o.c, 0.34 + beat * 0.16));
      g.addColorStop(1, "rgba(0,0,0,0)");
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);
    }
  }

  /**
   * @param {number} beat
   */
  _drawStage(beat) {
    const cv = this.stageCanvas;
    if (!cv) return;
    const ctx = cv.getContext("2d");
    if (!ctx) return;
    const w = cv.width;
    const h = cv.height;
    const p = this._activePalette();

    const base = ctx.createLinearGradient(0, 0, w * 0.25, h);
    base.addColorStop(0, p.bg);
    base.addColorStop(1, p.bgDeep);
    ctx.fillStyle = base;
    ctx.fillRect(0, 0, w, h);

    if (this.mode === "clean") return;
    if (this.mode === "mosaic") {
      // Subtle thermal glow behind mosaic grid
      const g = ctx.createRadialGradient(w * 0.5, h * 0.45, 20, w * 0.5, h * 0.45, w * 0.85);
      g.addColorStop(0, rgba(p.c1, 0.25 + beat * 0.15));
      g.addColorStop(1, "rgba(0,0,0,0)");
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);
      return;
    }

    if (this.mode === "ripples") {
      this._drawSonicRipples(ctx, w, h, p, beat);
      return;
    }
    if (this.mode === "globe") {
      this._drawThermalGlobe(ctx, w, h, p, beat);
      return;
    }
    if (this.mode === "warp") {
      this._drawWarpSpeed(ctx, w, h, p, beat);
      return;
    }
    this._drawFluidWaves(ctx, w, h, p, beat);
  }

  /**
   * Concentric glowing thermal/luminous ripples pulsing from top & bottom.
   * @param {CanvasRenderingContext2D} ctx
   * @param {number} w
   * @param {number} h
   * @param {{ c1: string; c2: string; c3: string; c4: string }} p
   * @param {number} beat
   */
  _drawSonicRipples(ctx, w, h, p, beat) {
    const origins = [
      { cx: w * 0.5, cy: h * 0.04, col: p.c1, col2: p.c2 },
      { cx: w * 0.5, cy: h * 0.96, col: p.c3, col2: p.c4 },
    ];
    for (const o of origins) {
      const glow = ctx.createRadialGradient(o.cx, o.cy, 4, o.cx, o.cy, w * 0.82);
      glow.addColorStop(0, rgba(o.col, 0.44 + beat * 0.2));
      glow.addColorStop(0.5, rgba(o.col2, 0.14));
      glow.addColorStop(1, "rgba(0,0,0,0)");
      ctx.fillStyle = glow;
      ctx.fillRect(0, 0, w, h);

      for (let k = 0; k < 6; k++) {
        const phase = (this.t * 0.26 + k / 6) % 1;
        const rad = w * (0.12 + phase * 0.96) + beat * 24;
        ctx.beginPath();
        ctx.arc(o.cx, o.cy, rad, 0, Math.PI * 2);
        ctx.strokeStyle = rgba(k % 2 === 0 ? o.col : o.col2, (1 - phase) * (0.48 + beat * 0.24));
        ctx.lineWidth = Math.max(1.5, (1 - phase) * 5.5);
        ctx.stroke();
      }
    }
  }

  /**
   * Subtle blurred rotating Earth / thermal globe for Global Pulse & Sonic Twin.
   * @param {CanvasRenderingContext2D} ctx
   * @param {number} w
   * @param {number} h
   * @param {{ c1: string; c2: string; c3: string; c4: string }} p
   * @param {number} beat
   */
  _drawThermalGlobe(ctx, w, h, p, beat) {
    const cx = w * 0.5;
    const cy = h * 0.52;
    const R = Math.min(w, h) * (0.42 + beat * 0.025);

    const halo = ctx.createRadialGradient(cx, cy, R * 0.45, cx, cy, R * 1.45);
    halo.addColorStop(0, rgba(p.c3, 0.34));
    halo.addColorStop(0.55, rgba(p.c1, 0.24));
    halo.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = halo;
    ctx.fillRect(0, 0, w, h);

    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, R, 0, Math.PI * 2);
    ctx.clip();

    const sphere = ctx.createRadialGradient(cx - R * 0.32, cy - R * 0.28, R * 0.1, cx, cy, R * 1.05);
    sphere.addColorStop(0, rgba(p.c2, 0.42));
    sphere.addColorStop(0.45, rgba(p.c1, 0.28));
    sphere.addColorStop(0.85, rgba(p.c4, 0.4));
    sphere.addColorStop(1, "rgba(0,0,0,0.85)");
    ctx.fillStyle = sphere;
    ctx.fillRect(cx - R, cy - R, R * 2, R * 2);

    // Rotating longitude meridians & latitude rings
    ctx.strokeStyle = rgba(p.c3, 0.24 + beat * 0.12);
    ctx.lineWidth = 1.4;
    for (let i = 0; i < 6; i++) {
      const rot = (this.t * 0.35 + (i * Math.PI) / 6) % Math.PI;
      const rx = Math.abs(Math.cos(rot)) * R;
      ctx.beginPath();
      ctx.ellipse(cx, cy, Math.max(2, rx), R, 0, 0, Math.PI * 2);
      ctx.stroke();
    }
    for (let lat = -0.65; lat <= 0.65; lat += 0.32) {
      const y = cy + lat * R;
      const halfW = Math.sqrt(Math.max(0, 1 - lat * lat)) * R;
      ctx.beginPath();
      ctx.ellipse(cx, y, halfW, halfW * 0.18, 0, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.restore();
  }

  /**
   * Warp-Speed radial flying starlines for Grand Finale Outro.
   * @param {CanvasRenderingContext2D} ctx
   * @param {number} w
   * @param {number} h
   * @param {{ c1: string; c2: string; c3: string; c4: string }} p
   * @param {number} beat
   */
  _drawWarpSpeed(ctx, w, h, p, beat) {
    const cx = w * 0.5;
    const cy = h * 0.48;
    const maxR = Math.hypot(w, h) * 0.65;
    const cols = [p.c1, p.c2, p.c3];
    const speedMult = 1 + this.warpBoost * 3.8 + beat * 0.6;

    const core = ctx.createRadialGradient(cx, cy, 4, cx, cy, maxR * 0.7);
    core.addColorStop(0, rgba(p.c1, 0.28 + this.warpBoost * 0.3));
    core.addColorStop(0.5, rgba(p.c4, 0.12));
    core.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = core;
    ctx.fillRect(0, 0, w, h);

    for (const s of this.warpStars) {
      if (!this.paused) {
        s.dist += 0.0085 * s.speed * speedMult;
        if (s.dist > 1.05) s.dist = 0.04;
      }
      const r1 = s.dist * maxR;
      const r2 = Math.max(0, r1 - s.len * (0.8 + s.dist * 2.2) * (1 + this.warpBoost * 2.2));
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(s.ang) * r2, cy + Math.sin(s.ang) * r2);
      ctx.lineTo(cx + Math.cos(s.ang) * r1, cy + Math.sin(s.ang) * r1);
      ctx.strokeStyle = rgba(cols[s.ci], Math.min(0.95, s.dist * (0.45 + this.warpBoost * 0.5)));
      ctx.lineWidth = 1.2 + s.dist * 2.4;
      ctx.lineCap = "round";
      ctx.stroke();
    }
  }

  /**
   * Fluid thermal / holographic / acid / aurora / analog waves tailored to active VisualPreset.
   * @param {CanvasRenderingContext2D} ctx
   * @param {number} w
   * @param {number} h
   * @param {{ c1: string; c2: string; c3: string; c4: string }} p
   * @param {number} beat
   */
  _drawFluidWaves(ctx, w, h, p, beat) {
    const ph = this.slideIndex * 0.65;
    const cols = [p.c1, p.c2, p.c3, p.c4];
    const mode = this.preset ? this.preset.waveMode : "thermal";

    // Soft thermal / chromatic volumetric light pools
    for (let i = 0; i < 3; i++) {
      const bx = w * (0.2 + i * 0.3) + Math.sin(this.t * (0.42 + i * 0.1) + ph + i) * w * 0.2;
      const by = h * (0.18 + i * 0.32) + Math.cos(this.t * (0.35 + i * 0.08) + i * 2) * h * 0.14;
      const rad = Math.min(w, h) * (0.58 + beat * 0.14);
      const grad = ctx.createRadialGradient(bx, by, 4, bx, by, rad);
      grad.addColorStop(0, rgba(cols[i], 0.34 + beat * 0.14));
      grad.addColorStop(0.52, rgba(cols[(i + 1) % 4], 0.1));
      grad.addColorStop(1, "rgba(0,0,0,0)");
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, w, h);
    }

    // Flowing organic wave ribbons on screen edges (signature Wrapped visual!)
    const ribbonCount = mode === "vinyl" ? 4 : 3;
    for (let r = 0; r < ribbonCount; r++) {
      ctx.beginPath();
      const baseY = h * (0.2 + r * 0.26);
      const amp = h * (0.045 + beat * 0.038);
      for (let x = -20; x <= w + 20; x += 22) {
        const y =
          baseY +
          Math.sin(x * 0.0085 + this.t * (0.95 + r * 0.2) + ph + r * 1.8) * amp +
          Math.cos(x * 0.005 - this.t * 0.7) * (amp * 0.45);
        if (x === -20) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.strokeStyle = rgba(cols[r % 4], 0.18 + beat * 0.16);
      ctx.lineWidth = mode === "chrome" ? 3 : Math.max(6, w * 0.022 - r * 3);
      ctx.lineCap = "round";
      ctx.stroke();
    }

    if (mode === "vinyl") {
      // Subtle rotating warm vinyl arcs in bottom-right corner
      const cx = w * 0.85;
      const cy = h * 0.85;
      for (let rad = w * 0.18; rad <= w * 0.56; rad += w * 0.055) {
        ctx.beginPath();
        ctx.arc(cx, cy, rad, 0, Math.PI * 2);
        ctx.strokeStyle = rgba(p.c2, 0.09);
        ctx.lineWidth = 1.2;
        ctx.stroke();
      }
    }
  }
}
