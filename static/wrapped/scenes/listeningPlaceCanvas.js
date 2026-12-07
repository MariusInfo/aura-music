// @ts-check
/**
 * Procedural 360° Panoramic Listening Place Renderer (`listeningPlaceCanvas.js`)
 * Renders 6 rich animated atmospheric scenes on Canvas with interactive horizontal camera `yaw`
 * (`-1..+1`) driven by touch/pointer drag or gentle mouse tilt — zero external video files!
 */

/** @typedef {import("../types.d.ts").ListeningPlaceSceneId} ListeningPlaceSceneId */

export class ListeningPlaceRenderer {
  /**
   * @param {HTMLCanvasElement} canvas
   * @param {ListeningPlaceSceneId} sceneId
   * @param {number} [hueShift]
   */
  constructor(canvas, sceneId, hueShift = 0) {
    this.canvas = canvas;
    this.sceneId = sceneId;
    this.hueShift = hueShift;
    this.yaw = 0; // -1 .. +1
    this.targetYaw = 0;
    this.t = 0;
    this.running = false;
    /** @type {number | null} */
    this.rafId = null;
    this.lastTs = 0;

    // Seeded panoramic props (buildings, stars, lights, raindrops)
    this.stars = Array.from({ length: 85 }, (_, i) => ({
      u: ((i * 37.3) % 100) / 100, // 0..1 across wide 360° band
      y: ((i * 19.7) % 52) / 100,
      r: 0.9 + (i % 4) * 0.55,
      tw: (i % 9) * 0.7,
    }));
    this.buildings = Array.from({ length: 34 }, (_, i) => ({
      u: i / 34,
      w: 0.025 + ((i * 17) % 5) * 0.008,
      h: 0.14 + ((i * 29) % 10) * 0.028,
      hue: (i * 47 + hueShift + 360) % 360,
      lit: i % 3 !== 0,
    }));
    this.streaks = Array.from({ length: 40 }, (_, i) => ({
      x: ((i * 43) % 100) / 100,
      y: ((i * 23) % 100) / 100,
      spd: 0.35 + (i % 6) * 0.16,
      len: 14 + (i % 5) * 9,
    }));
  }

  /**
   * @param {number} yawVal (-1..1)
   */
  setTargetYaw(yawVal) {
    this.targetYaw = Math.max(-1, Math.min(1, yawVal));
  }

  start() {
    if (this.running) return;
    this.running = true;
    this.lastTs = performance.now();
    this._resize();

    const loop = (/** @type {number} */ now) => {
      if (!this.running) return;
      this.rafId = requestAnimationFrame(loop);
      const dt = Math.min(0.05, Math.max(0.005, (now - this.lastTs) / 1000));
      this.lastTs = now;
      this.t += dt;
      this.yaw += (this.targetYaw - this.yaw) * Math.min(1, dt * 7);
      this._draw();
    };
    this.rafId = requestAnimationFrame(loop);
  }

  stop() {
    this.running = false;
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }

  _resize() {
    const r = this.canvas.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    this.canvas.width = Math.max(320, Math.round((r.width || 430) * dpr));
    this.canvas.height = Math.max(520, Math.round((r.height || 780) * dpr));
  }

  _draw() {
    const ctx = this.canvas.getContext("2d");
    if (!ctx) return;
    const w = this.canvas.width;
    const h = this.canvas.height;
    const panX = this.yaw * w * 0.65;
    const horizon = h * 0.6;

    // 1) Sky gradient per scene
    const sky = ctx.createLinearGradient(0, 0, 0, h);
    if (this.sceneId === "rooftop-sunset") {
      sky.addColorStop(0, "#140b2d");
      sky.addColorStop(0.38, "#6d2858");
      sky.addColorStop(0.62, "#f97316");
      sky.addColorStop(1, "#0b0712");
    } else if (this.sceneId === "underground-studio") {
      sky.addColorStop(0, "#12090c");
      sky.addColorStop(0.5, "#261214");
      sky.addColorStop(1, "#080506");
    } else if (this.sceneId === "coastal-highway") {
      sky.addColorStop(0, "#051026");
      sky.addColorStop(0.5, "#0d2b4e");
      sky.addColorStop(0.65, "#155e75");
      sky.addColorStop(1, "#040812");
    } else if (this.sceneId === "rainy-loft") {
      sky.addColorStop(0, "#090f1d");
      sky.addColorStop(0.55, "#19243c");
      sky.addColorStop(1, "#070910");
    } else if (this.sceneId === "neon-night-train") {
      sky.addColorStop(0, "#05071a");
      sky.addColorStop(0.52, "#1c0e3a");
      sky.addColorStop(1, "#04040c");
    } else {
      // scooter-midnight
      sky.addColorStop(0, "#060818");
      sky.addColorStop(0.48, "#161032");
      sky.addColorStop(0.65, "#2d1438");
      sky.addColorStop(1, "#06060b");
    }
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, w, h);

    // 2) Panoramic Stars / Celestial Disc
    if (this.sceneId !== "underground-studio") {
      for (const s of this.stars) {
        const sx = ((s.u * w * 2.2 - panX * 0.35 + w * 4) % (w * 2.2)) - w * 0.6;
        if (sx < -10 || sx > w + 10) continue;
        const alpha = 0.3 + 0.55 * Math.sin(this.t * 2 + s.tw);
        ctx.beginPath();
        ctx.arc(sx, s.y * h, s.r, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(255,250,240,${alpha.toFixed(2)})`;
        ctx.fill();
      }
      // Glowing moon / setting sun anchored in panoramic sky
      const orbX = w * 0.52 - panX * 0.4;
      const orbY = this.sceneId === "rooftop-sunset" ? horizon - h * 0.04 : h * 0.24;
      const orbR = this.sceneId === "rooftop-sunset" ? w * 0.22 : w * 0.11;
      const orbG = ctx.createRadialGradient(orbX, orbY, 4, orbX, orbY, orbR * 2.1);
      orbG.addColorStop(0, this.sceneId === "rooftop-sunset" ? "rgba(255,214,120,0.92)" : "rgba(200,235,255,0.85)");
      orbG.addColorStop(0.45, this.sceneId === "rooftop-sunset" ? "rgba(255,92,40,0.38)" : "rgba(96,165,250,0.22)");
      orbG.addColorStop(1, "rgba(0,0,0,0)");
      ctx.fillStyle = orbG;
      ctx.fillRect(0, 0, w, h);
    }

    // 3) Scene-Specific Midground & Parallax Foreground
    if (this.sceneId === "underground-studio") {
      // Warm analog studio console & animated VU bars panning smoothly
      const wallY = horizon;
      for (let i = 0; i < 16; i++) {
        const bx = ((i * w * 0.14 - panX * 0.9 + w * 4) % (w * 2.2)) - w * 0.5;
        const barH = (0.14 + Math.abs(Math.sin(this.t * 3.4 + i * 0.9)) * 0.24) * h;
        ctx.fillStyle = i % 2 === 0 ? "rgba(255,92,40,0.45)" : "rgba(251,191,36,0.35)";
        ctx.fillRect(bx, wallY - barH, w * 0.06, barH);
      }
      // Studio desk horizon glow
      const desk = ctx.createLinearGradient(0, wallY, 0, h);
      desk.addColorStop(0, "#1c100f");
      desk.addColorStop(1, "#070404");
      ctx.fillStyle = desk;
      ctx.fillRect(0, wallY, w, h - wallY);
      return;
    }

    // Panoramic City Skyline Silhouettes (panning at 0.8x camera speed)
    for (const b of this.buildings) {
      const bx = ((b.u * w * 2.6 - panX * 0.8 + w * 5) % (w * 2.6)) - w * 0.7;
      const bw = b.w * w * 2.2;
      const bh = b.h * h;
      if (bx + bw < -20 || bx > w + 20) continue;
      ctx.fillStyle = this.sceneId === "rooftop-sunset" ? "rgba(18, 9, 28, 0.92)" : "rgba(9, 12, 24, 0.94)";
      ctx.fillRect(bx, horizon - bh, bw, bh + 4);
      if (b.lit) {
        ctx.fillStyle = `hsla(${b.hue}, 90%, 68%, 0.42)`;
        for (let wy = horizon - bh + 10; wy < horizon - 10; wy += 14) {
          ctx.fillRect(bx + 5, wy, Math.max(3, bw - 10), 4);
        }
      }
    }

    // Reflective wet road / ocean / neon rail foreground
    const ground = ctx.createLinearGradient(0, horizon, 0, h);
    ground.addColorStop(0, "rgba(12, 10, 24, 0.94)");
    ground.addColorStop(1, "rgba(4, 4, 8, 1)");
    ctx.fillStyle = ground;
    ctx.fillRect(0, horizon, w, h - horizon);

    // Moving street / ocean / train reflections
    for (let k = 0; k < 14; k++) {
      const lx = ((k * 0.16 * w - panX * 1.1 + this.t * (this.sceneId === "neon-night-train" ? 190 : 52) + w * 6) % (w * 2.2)) - w * 0.5;
      const ly = horizon + ((k * 29) % 100) * 0.0036 * h + 10;
      const rad = 18 + (k % 4) * 14;
      const col = k % 2 === 0 ? "rgba(255,92,40,0.28)" : "rgba(56,189,248,0.28)";
      const lg = ctx.createRadialGradient(lx, ly, 1, lx, ly, rad);
      lg.addColorStop(0, col);
      lg.addColorStop(1, "rgba(0,0,0,0)");
      ctx.fillStyle = lg;
      ctx.fillRect(lx - rad, ly - rad, rad * 2, rad * 2);
    }

    // Soft window rain streaks on rainy-loft or neon-night-train
    if (this.sceneId === "rainy-loft" || this.sceneId === "neon-night-train") {
      ctx.strokeStyle = "rgba(190, 225, 255, 0.24)";
      ctx.lineWidth = 1.2;
      for (const st of this.streaks) {
        const rx = ((st.x * w - panX * 0.25 + w * 2) % w);
        const ry = ((st.y * h + this.t * 210 * st.spd) % h);
        ctx.beginPath();
        ctx.moveTo(rx, ry);
        ctx.lineTo(rx - 4, ry + st.len);
        ctx.stroke();
      }
    }
  }
}
