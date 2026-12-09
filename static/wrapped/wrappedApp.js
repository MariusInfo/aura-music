// @ts-check
/**
 * Tactile Vertical Wrapped Player (`wrappedApp.js`)
 * Implements the complete modern Spotify Wrapped vertical story experience:
 *  - Vertical Navigation: Swipe Up/Down, Mouse Wheel, Keyboard ArrowDown/ArrowUp,
 *    and floating bottom-left `Next ↓` circular button.
 *  - Persistent Clean HUD:
 *      Top-Left:   Back (`<`)
 *      Top-Center: Dynamic Brand Badge morphing smoothly into animated Now Playing (`ı|ı Track · Artist`)
 *      Top-Right:  Mute/Unmute + discreet `🎲 Remix Vibe` + Close (`✕`)
 *      Bottom-Left:  Thin active-slide progress bar + `Next ↓` pill
 *      Bottom-Center: `Share this story` (exports active slide as 9:16 PNG!)
 *      Bottom-Right:  `TOP 20` pill (opens extended Top 20 Tracks / Albums / Artists drawer!)
 *  - 60fps Cinematic Preloader before Slide 1.
 */

import { buildWrappedData, resolveImageSrc } from "./engine/spotifyAnalytics.js";
import { generateWrappedRun, createFreshSeed } from "./engine/runGenerator.js";
import { applyPresetCssVars, getVisualPreset } from "./themes/visualPresets.js";
import { WrappedAudioController } from "./audio/audioController.js";
import { WrappedAmbientEngine } from "./backgrounds/ambientEngine.js";
import { esc, createSlideTimeline } from "./slides/utils.js";
import { renderChapter1To4Slide } from "./slides/chapters1to4.js";
import { renderChapter5To7Slide } from "./slides/chapters5to7.js";
import { exportActiveSlidePng, exportFinalePosterPng } from "./shareExporter.js";

/** @typedef {import("./types.d.ts").WrappedData} WrappedData */
/** @typedef {import("./types.d.ts").WrappedRunConfig} WrappedRunConfig */
/** @typedef {import("./types.d.ts").TimeRange} TimeRange */
/** @typedef {import("./types.d.ts").VisualPresetId} VisualPresetId */
/** @typedef {import("./types.d.ts").NarratorPersonaId} NarratorPersonaId */

/**
 * Fallback dataset builder if backend is unreachable or offline.
 * @param {any} legacyWrapped
 * @param {TimeRange} timeRange
 */
function fallbackDataset(legacyWrapped, timeRange) {
  if (legacyWrapped && (Array.isArray(legacyWrapped.top_tracks) || Array.isArray(legacyWrapped.top_artists))) {
    return {
      time_range: timeRange,
      connected: true,
      user: legacyWrapped.user || { display_name: "Ascultător", avatar: "" },
      top_tracks: legacyWrapped.top_tracks || [],
      top_artists: legacyWrapped.top_artists || [],
      playlists: [],
      recently_played: [],
      local_summary: legacyWrapped.summary || {},
    };
  }
  return {
    time_range: timeRange,
    connected: false,
    user: { display_name: "Ascultător", avatar: "" },
    top_tracks: [],
    top_artists: [],
    playlists: [],
    recently_played: [],
    local_summary: {},
  };
}

/**
 * Preload artwork images cleanly before Slide 1 drops.
 * @param {string[]} urls
 * @param {(pct: number) => void} [onPct]
 */
async function preloadCoverArt(urls, onPct) {
  const list = (urls || []).slice(0, 18);
  if (!list.length) return;
  let done = 0;
  await Promise.race([
    Promise.all(
      list.map(
        (raw) =>
          new Promise((resolve) => {
            const img = new Image();
            img.decoding = "async";
            const fin = () => {
              done++;
              if (onPct) onPct(Math.round((done / list.length) * 100));
              resolve(true);
            };
            img.onload = fin;
            img.onerror = fin;
            img.src = resolveImageSrc(raw);
          })
      )
    ),
    new Promise((r) => setTimeout(r, 2400)),
  ]);
}

export class TactileWrappedPlayer {
  constructor() {
    this.isOpen = false;
    this.isPaused = false;
    this.top20Open = false;
    this.isTransitioning = false;
    this.slideIndex = 0;
    this.slideElapsedMs = 0;
    this.interactiveDone = false;
    this.launchToken = 0;

    /** @type {TimeRange} */
    this.timeRange = "short_term";
    /** @type {Record<string, any>} */
    this.datasetCache = {};
    /** @type {WrappedData | null} */
    this.data = null;
    /** @type {WrappedRunConfig | null} */
    this.config = null;
    /** @type {any} */
    this._legacyFallback = null;

    /** @type {HTMLElement | null} */
    this.root = null;
    this.audio = new WrappedAudioController();
    /** @type {WrappedAmbientEngine | null} */
    this.ambient = null;
    /** @type {ReturnType<typeof createSlideTimeline> | null} */
    this.timeline = null;
    /** @type {(() => void) | null} */
    this.slideCleanup = null;
    /** @type {number | null} */
    this.tickerRaf = null;
    this.lastTickTs = 0;
    this.lastWheelAt = 0;
    this.touchStartX = 0;
    this.touchStartY = 0;
    this.touchIgnored = false;

    this._onKeyDown = (/** @type {KeyboardEvent} */ e) => this._handleKey(e);
  }

  /**
   * @param {string} msg
   */
  _toast(msg) {
    if (typeof window !== "undefined" && typeof (/** @type {any} */ (window)).showToast === "function") {
      (/** @type {any} */ (window)).showToast(msg);
    }
  }

  _ensureDom() {
    if (this.root && document.body.contains(this.root)) return this.root;
    const root = document.createElement("div");
    root.id = "wrOverlay";
    root.className = "wr-overlay";
    root.hidden = true;
    root.innerHTML = `
      <canvas class="wr-desktop-backdrop" id="wrBackdropCanvas" aria-hidden="true"></canvas>

      <div class="wr-story-frame" id="wrFrame" data-preset="thermal-infrared">
        <canvas class="wr-stage-canvas" id="wrStageCanvas" aria-hidden="true"></canvas>
        <div class="wr-film-grain" aria-hidden="true"></div>
        <div class="wr-vignette" aria-hidden="true"></div>
        <div class="wr-flash" id="wrFlash" aria-hidden="true"></div>

        <!-- 60fps Cinematic Preloader -->
        <div class="wr-preloader" id="wrPreloader" hidden>
          <div class="wr-pre-ring"></div>
          <div class="wr-pre-tag" id="wrPreTag">WRAPPED</div>
          <h3 class="wr-pre-title" id="wrPreTitle">Se pregătește povestea ta…</h3>
          <p class="wr-pre-sub" id="wrPreSub">Preîncărcăm coperțile și coloana sonoră</p>
          <div class="wr-pre-bar"><div class="wr-pre-fill" id="wrPreFill"></div></div>
        </div>

        <!-- PERSISTENT TOP HUD: Back (<) | Morphing Brand / Now Playing Pill | Mute + Remix + Close -->
        <header class="wr-top-hud">
          <button type="button" class="wr-hud-ico" id="wrBtnBack" title="Înapoi (ArrowUp)" aria-label="Înapoi">‹</button>

          <div class="wr-center-pill" id="wrCenterPill">
            <span class="wr-cp-brand" id="wrCpBrand">WRAPPED</span>
            <span class="wr-cp-now" id="wrCpNow" hidden>
              <span class="wr-cp-eq" aria-hidden="true"><i></i><i></i><i></i></span>
              <span class="wr-cp-track" id="wrCpTrack">Now Playing</span>
            </span>
          </div>

          <div class="wr-top-right">
            <button type="button" class="wr-hud-ico" id="wrBtnMute" title="Sunet Pornit / Oprit (M)">🔊</button>
            <button type="button" class="wr-hud-ico wr-remix-ico" id="wrBtnRemix" title="Remix Vibe — Ediție Nouă (R)">🎲</button>
            <button type="button" class="wr-hud-ico" id="wrBtnClose" title="Închide (ESC)">✕</button>
          </div>
        </header>

        <!-- VERTICAL SLIDE STAGE -->
        <main class="wr-stage" id="wrStage"></main>

        <!-- PERSISTENT BOTTOM HUD: Progress + Next ↓ | Share this story | TOP 20 -->
        <footer class="wr-bottom-hud">
          <div class="wr-bot-left">
            <div class="wr-thin-prog"><div class="wr-thin-prog-fill" id="wrProgFill"></div></div>
            <button type="button" class="wr-next-fab" id="wrBtnNext" title="Slide următor (ArrowDown)">
              <span>Next</span>
              <span class="wr-next-circle">↓</span>
            </button>
          </div>

          <button type="button" class="wr-share-btn" id="wrBtnShare" title="Exportă slide-ul activ ca PNG 9:16">
            <span>↗ Share this story</span>
          </button>

          <div class="wr-bot-right">
            <button type="button" class="wr-top20-pill" id="wrBtnTop20" hidden>TOP 20</button>
            <span class="wr-idx-mini tnum" id="wrIdxMini">1/26</span>
          </div>
        </footer>

        <!-- TOP 20 EXTENDED LEADERBOARD DRAWER -->
        <aside class="wr-top20-drawer" id="wrTop20Drawer" hidden>
          <div class="wr-t20-head">
            <div>
              <strong id="wrT20Title">TOP 20</strong>
              <span id="wrT20Sub">Clasamentul tău extins</span>
            </div>
            <button type="button" class="wr-hud-ico" id="wrBtnCloseTop20">✕</button>
          </div>
          <div class="wr-t20-list" id="wrT20List"></div>
        </aside>
      </div>
    `;
    document.body.appendChild(root);
    this.root = root;

    const stageCv = /** @type {HTMLCanvasElement | null} */ (root.querySelector("#wrStageCanvas"));
    const bgCv = /** @type {HTMLCanvasElement | null} */ (root.querySelector("#wrBackdropCanvas"));
    this.ambient = new WrappedAmbientEngine(stageCv, bgCv);

    this.audio.onNowPlaying = (track, playing, muted) => {
      const pill = root.querySelector("#wrCenterPill");
      const brand = root.querySelector("#wrCpBrand");
      const nowEl = root.querySelector("#wrCpNow");
      const txtEl = root.querySelector("#wrCpTrack");
      if (!pill || !brand || !nowEl || !txtEl) return;
      if (track && this.slideIndex > 0) {
        brand.setAttribute("hidden", "");
        nowEl.removeAttribute("hidden");
        txtEl.textContent = `${track.title} · ${track.primaryArtist}`;
        pill.classList.toggle("is-muted", muted || !playing);
      } else {
        nowEl.setAttribute("hidden", "");
        brand.removeAttribute("hidden");
        pill.classList.remove("is-muted");
      }
    };

    this._bindHudAndGestures(root);
    return root;
  }

  /**
   * @param {HTMLElement} root
   */
  _bindHudAndGestures(root) {
    const q = (/** @type {string} */ s) => root.querySelector(s);

    root.addEventListener("click", (e) => {
      if (e.target === root) this.close();
    });

    q("#wrBtnClose")?.addEventListener("click", (e) => {
      e.stopPropagation();
      this.close();
    });
    q("#wrBtnBack")?.addEventListener("click", (e) => {
      e.stopPropagation();
      if (this.top20Open) {
        this.toggleTop20(false);
      } else if (this.slideIndex > 0) {
        this.audio.playTap();
        this.prev();
      } else {
        this.close();
      }
    });
    q("#wrBtnNext")?.addEventListener("click", (e) => {
      e.stopPropagation();
      this.audio.unlock();
      this.audio.playTap();
      this.next();
    });
    q("#wrBtnMute")?.addEventListener("click", (e) => {
      e.stopPropagation();
      const muted = this.audio.toggleMute();
      const b = q("#wrBtnMute");
      if (b) b.textContent = muted ? "🔇" : "🔊";
      q("#wrCenterPill")?.classList.toggle("is-muted", muted);
    });
    q("#wrBtnRemix")?.addEventListener("click", (e) => {
      e.stopPropagation();
      this.audio.playWarpSpeed();
      this.remixVibe();
    });
    q("#wrBtnShare")?.addEventListener("click", (e) => {
      e.stopPropagation();
      if (!this.config || !this.data) return;
      this.audio.playTap();
      const slide = this.config.slides[this.slideIndex];
      if (slide) exportActiveSlidePng(slide, this.data, this.config, (m) => this._toast(m));
    });
    q("#wrBtnTop20")?.addEventListener("click", (e) => {
      e.stopPropagation();
      this.audio.playTap();
      this.toggleTop20(true);
    });
    q("#wrBtnCloseTop20")?.addEventListener("click", (e) => {
      e.stopPropagation();
      this.toggleTop20(false);
    });

    // Vertical Navigation: Wheel + Touch Swipe Up/Down (cleanly respecting horizontal zones & TOP 20 scroll!)
    const frame = q("#wrFrame");
    if (frame) {
      frame.addEventListener(
        "wheel",
        (ev) => {
          const we = /** @type {WheelEvent} */ (ev);
          if (this.top20Open) return;
          if (we.target instanceof Element && we.target.closest(".wr-t20-list")) return;
          const activeSlide = /** @type {HTMLElement | null} */ (frame.querySelector("#wrStage .wr-slide"));
          if (activeSlide && activeSlide.scrollHeight > activeSlide.clientHeight + 2) {
            const canScrollDown = we.deltaY > 0 && activeSlide.scrollTop + activeSlide.clientHeight < activeSlide.scrollHeight - 2;
            const canScrollUp = we.deltaY < 0 && activeSlide.scrollTop > 2;
            if (canScrollDown || canScrollUp) return;
          }
          if (Math.abs(we.deltaY) < 26) return;
          const now = performance.now();
          if (now - this.lastWheelAt < 540) return;
          this.lastWheelAt = now;
          we.preventDefault();
          this.audio.unlock();
          if (we.deltaY > 0) this.next();
          else this.prev();
        },
        { passive: false }
      );

      frame.addEventListener("pointerdown", (ev) => {
        const pe = /** @type {PointerEvent} */ (ev);
        if (this.top20Open) {
          this.touchIgnored = true;
          return;
        }
        if (
          pe.target instanceof Element &&
          pe.target.closest("button, a, input, .wr-top-hud, .wr-bottom-hud, .wr-s-place360, .wr-crate-stage, .wr-tcard-scene")
        ) {
          this.touchIgnored = true;
          return;
        }
        this.touchIgnored = false;
        this.touchStartX = pe.clientX;
        this.touchStartY = pe.clientY;
      });

      frame.addEventListener("pointerup", (ev) => {
        const pe = /** @type {PointerEvent} */ (ev);
        if (this.touchIgnored || this.top20Open) return;
        const dx = pe.clientX - this.touchStartX;
        const dy = pe.clientY - this.touchStartY;
        // Pure vertical swipe (>= 54px vertical & clearly steeper than horizontal drag)
        if (Math.abs(dy) >= 54 && Math.abs(dy) > Math.abs(dx) * 1.45) {
          this.audio.unlock();
          if (dy < 0) this.next(); // Swipe up -> next slide!
          else this.prev(); // Swipe down -> previous slide!
        }
      });
    }
  }

  /**
   * @param {TimeRange} range
   * @param {boolean} [force]
   */
  async _fetchDataset(range, force = false) {
    if (!force && this.datasetCache[range]) return this.datasetCache[range];
    try {
      const qs = new URLSearchParams({ time_range: range });
      if (force) qs.set("force_sync", "true");
      const r = await fetch(`/api/spotify/wrapped/dataset?${qs.toString()}`);
      if (r.ok) {
        const d = await r.json();
        if (d && (Array.isArray(d.top_tracks) || Array.isArray(d.top_artists))) {
          this.datasetCache[range] = d;
          return d;
        }
      }
    } catch (_) {}
    return fallbackDataset(this._legacyFallback, range);
  }

  /**
   * Open the modern tactile vertical Wrapped experience.
   * @param {object} [opts]
   * @param {TimeRange} [opts.timeRange]
   * @param {number} [opts.runSeed]
   * @param {VisualPresetId} [opts.forcePresetId]
   * @param {NarratorPersonaId} [opts.forceNarratorId]
   * @param {any} [opts.legacyWrapped]
   */
  async open(opts = {}) {
    const root = this._ensureDom();
    if (typeof (/** @type {any} */ (window)).pauseSpotifyLiveSdk === "function") {
      (/** @type {any} */ (window)).pauseSpotifyLiveSdk();
    }
    if (typeof (/** @type {any} */ (window)).stopAllAudioExcept === "function") {
      (/** @type {any} */ (window)).stopAllAudioExcept("none");
    }

    this.audio.unlock();
    this._legacyFallback = opts.legacyWrapped || this._legacyFallback;
    this.timeRange = opts.timeRange || this.timeRange || "short_term";

    const token = ++this.launchToken;
    this.isOpen = true;
    this.isPaused = false;
    this.top20Open = false;
    root.hidden = false;
    window.addEventListener("keydown", this._onKeyDown);

    await this._bootEdition({
      token,
      timeRange: this.timeRange,
      runSeed: opts.runSeed,
      forcePresetId: opts.forcePresetId,
      forceNarratorId: opts.forceNarratorId,
      startSlide: 0,
    });
  }

  /**
   * Live Remix Vibe — generates a completely new edition with fresh runSeed without page refresh!
   * @param {object} [opts]
   * @param {TimeRange} [opts.timeRange]
   * @param {number} [opts.startSlide]
   */
  async remixVibe(opts = {}) {
    if (!this.isOpen) return;
    const token = ++this.launchToken;
    this.toggleTop20(false);
    await this._bootEdition({
      token,
      timeRange: opts.timeRange || this.timeRange,
      runSeed: createFreshSeed(),
      startSlide: opts.startSlide !== undefined ? opts.startSlide : 0,
      quick: true,
    });
  }

  /**
   * @param {object} p
   * @param {number} p.token
   * @param {TimeRange} p.timeRange
   * @param {number} [p.runSeed]
   * @param {VisualPresetId} [p.forcePresetId]
   * @param {NarratorPersonaId} [p.forceNarratorId]
   * @param {number} p.startSlide
   * @param {boolean} [p.quick]
   */
  async _bootEdition(p) {
    const root = this.root;
    if (!root) return;
    const frame = /** @type {HTMLElement | null} */ (root.querySelector("#wrFrame"));
    const pre = /** @type {HTMLElement | null} */ (root.querySelector("#wrPreloader"));
    const preTag = root.querySelector("#wrPreTag");
    const preTitle = root.querySelector("#wrPreTitle");
    const preSub = root.querySelector("#wrPreSub");
    const preFill = /** @type {HTMLElement | null} */ (root.querySelector("#wrPreFill"));

    this._stopTicker();
    this._disposeActiveSlide();
    this.isTransitioning = false;
    this.audio.stopAll();
    this.timeRange = p.timeRange;

    // Style preloader immediately in the newly rolled visual preset
    const runSeed = p.runSeed !== undefined ? p.runSeed : createFreshSeed();
    const cachedRaw = this.datasetCache[p.timeRange];
    const prelimData = buildWrappedData(cachedRaw || fallbackDataset(this._legacyFallback, p.timeRange));
    const prelimCfg = generateWrappedRun(prelimData, {
      runSeed,
      forcePresetId: p.forcePresetId,
      forceNarratorId: p.forceNarratorId,
      persistHistory: false,
    });

    applyPresetCssVars(root, prelimCfg.preset);
    applyPresetCssVars(frame, prelimCfg.preset);
    this.audio.setTimbre(prelimCfg.preset.audioTimbre);

    if (pre) {
      pre.hidden = false;
      pre.classList.remove("is-fading");
    }
    if (preTag) preTag.textContent = prelimCfg.editionBadge;
    if (preTitle) preTitle.textContent = `${prelimCfg.preset.name}`;
    if (preSub) preSub.textContent = "Sincronizăm datele reale din Spotify API…";
    if (preFill) preFill.style.width = "16%";

    const t0 = performance.now();
    const raw = await this._fetchDataset(p.timeRange, false);
    if (!this.isOpen || this.launchToken !== p.token) return;

    const data = buildWrappedData(raw);
    this.data = data;

    const config = generateWrappedRun(data, {
      runSeed,
      forcePresetId: p.forcePresetId || prelimCfg.preset.id,
      forceNarratorId: p.forceNarratorId || prelimCfg.narrator.id,
      persistHistory: true,
    });
    this.config = config;

    applyPresetCssVars(root, config.preset);
    applyPresetCssVars(frame, config.preset);
    this.audio.setTimbre(config.preset.audioTimbre);

    const brand = root.querySelector("#wrCpBrand");
    if (brand) brand.textContent = `WRAPPED • ${config.preset.shortBadge}`;

    if (preFill) preFill.style.width = "42%";
    if (preSub) preSub.textContent = "Preîncărcăm coperțile și coloana sonoră…";

    await Promise.all([
      preloadCoverArt(data.coverUrls, (pct) => {
        if (!this.isOpen || this.launchToken !== p.token) return;
        if (preFill) preFill.style.width = `${42 + Math.round(pct * 0.34)}%`;
      }),
      Promise.race([
        this.audio.prefetchCoreTracks(data, (pct) => {
          if (!this.isOpen || this.launchToken !== p.token) return;
          if (preFill) preFill.style.width = `${Math.min(96, 60 + Math.round(pct * 0.36))}%`;
        }),
        new Promise((r) => setTimeout(r, p.quick ? 950 : 2800)),
      ]),
    ]);

    if (!this.isOpen || this.launchToken !== p.token) return;
    const minWait = p.quick ? 320 : 540;
    const dt = performance.now() - t0;
    if (dt < minWait) await new Promise((r) => setTimeout(r, minWait - dt));
    if (!this.isOpen || this.launchToken !== p.token) return;

    if (preFill) preFill.style.width = "100%";

    if (this.ambient) {
      this.ambient.configure(config.preset, () => this.audio.getBeatEnergy());
      this.ambient.start();
    }

    this.goToSlide(p.startSlide, "none");
    this._startTicker();

    if (pre) {
      pre.classList.add("is-fading");
      setTimeout(() => {
        if (this.launchToken === p.token) {
          pre.hidden = true;
          pre.classList.remove("is-fading");
        }
      }, 280);
    }
  }

  _disposeActiveSlide() {
    if (this.timeline) {
      this.timeline.clear();
      this.timeline = null;
    }
    if (this.slideCleanup) {
      try { this.slideCleanup(); } catch (_) {}
      this.slideCleanup = null;
    }
  }

  _fireFlash() {
    const fl = this.root && this.root.querySelector("#wrFlash");
    if (fl) {
      fl.classList.remove("is-boom");
      void (/** @type {HTMLElement} */ (fl)).offsetWidth;
      fl.classList.add("is-boom");
    }
  }

  prev() {
    if (!this.config || this.isTransitioning) return;
    if (this.slideIndex > 0) this.goToSlide(this.slideIndex - 1, "down");
  }

  next() {
    if (!this.config || this.isTransitioning) return;
    if (this.slideIndex < this.config.slides.length - 1) {
      this.goToSlide(this.slideIndex + 1, "up");
    }
  }

  /**
   * Vertical slide transition (`up` = swipe up to next, `down` = back, `none` = immediate).
   * @param {number} idx
   * @param {"up" | "down" | "none"} dir
   */
  goToSlide(idx, dir = "up") {
    if (!this.config || !this.data || !this.root) return;
    const clamped = Math.max(0, Math.min(this.config.slides.length - 1, idx));
    const stage = /** @type {HTMLElement | null} */ (this.root.querySelector("#wrStage"));
    if (!stage) return;

    if (dir === "none") {
      this.isTransitioning = false;
      this._mountSlide(clamped, "none");
      return;
    }

    this.isTransitioning = true;
    const oldEl = stage.querySelector(".wr-slide");
    if (oldEl) {
      oldEl.classList.add(dir === "up" ? "is-exit-up" : "is-exit-down");
    }
    const token = this.launchToken;
    setTimeout(() => {
      if (!this.isOpen || this.launchToken !== token) return;
      this.isTransitioning = false;
      this._mountSlide(clamped, dir);
    }, 200);
  }

  /**
   * @param {number} idx
   * @param {"up" | "down" | "none"} enterDir
   */
  _mountSlide(idx, enterDir) {
    if (!this.config || !this.data || !this.root) return;
    this._disposeActiveSlide();

    this.slideIndex = idx;
    this.slideElapsedMs = 0;
    this.interactiveDone = false;

    const slide = this.config.slides[idx];
    const data = this.data;
    const config = this.config;

    if (this.ambient) this.ambient.setMode(slide.bgMode, idx);

    // Update persistent HUD
    const idxEl = this.root.querySelector("#wrIdxMini");
    const nextBtn = /** @type {HTMLButtonElement | null} */ (this.root.querySelector("#wrBtnNext"));
    const top20Btn = /** @type {HTMLButtonElement | null} */ (this.root.querySelector("#wrBtnTop20"));
    const progFill = /** @type {HTMLElement | null} */ (this.root.querySelector("#wrProgFill"));

    if (idxEl) idxEl.textContent = `${idx + 1}/${config.slides.length}`;
    if (progFill) progFill.style.width = "0%";
    if (nextBtn) {
      nextBtn.style.visibility = idx >= config.slides.length - 1 ? "hidden" : "visible";
    }
    if (top20Btn) {
      if (slide.top20Kind) top20Btn.removeAttribute("hidden");
      else top20Btn.setAttribute("hidden", "");
    }

    // Play slide soundtrack (past Slide 1 intro)
    if (idx > 0) {
      this.audio.playForSlot(slide.soundtrackSlot, data);
    } else {
      this.audio.stopAll();
      if (this.audio.onNowPlaying) {
        this.audio.onNowPlaying(null, false, this.audio.muted);
      }
    }

    const stage = /** @type {HTMLElement | null} */ (this.root.querySelector("#wrStage"));
    if (!stage) return;

    const myToken = this.launchToken;
    const myIdx = idx;
    const isDisposed = () => !this.isOpen || this.launchToken !== myToken || this.slideIndex !== myIdx;
    const timeline = createSlideTimeline(() => this.isPaused || this.top20Open);
    this.timeline = timeline;

    /** @type {(() => void) | void} */
    let cleanup;
    if (slide.chapterNum <= 4) {
      cleanup = renderChapter1To4Slide({
        stage,
        slide,
        data,
        config,
        audio: this.audio,
        ambient: this.ambient,
        timeline,
        isDisposed,
        onSelectPeriod: (range) => {
          this.remixVibe({ timeRange: range, startSlide: 0 });
        },
        onNextSlide: () => this.next(),
        onFlash: () => this._fireFlash(),
        onInteractiveResolved: () => {
          this.interactiveDone = true;
        },
      });
    } else {
      cleanup = renderChapter5To7Slide({
        stage,
        slide,
        data,
        config,
        audio: this.audio,
        timeline,
        onNextSlide: () => this.next(),
        onPrevSlide: () => this.prev(),
        onFlash: () => this._fireFlash(),
        onInteractiveResolved: () => {
          this.interactiveDone = true;
        },
        onSwitchPreset: (presetId) => {
          if (!this.config || !this.root) return;
          const nextPreset = getVisualPreset(presetId);
          this.config.preset = nextPreset;
          this.config.foilPattern = nextPreset.foilPattern;
          applyPresetCssVars(this.root, nextPreset);
          applyPresetCssVars(/** @type {HTMLElement | null} */ (this.root.querySelector("#wrFrame")), nextPreset);
          this.audio.setTimbre(nextPreset.audioTimbre);
          if (this.ambient) this.ambient.configure(nextPreset, () => this.audio.getBeatEnergy());
          this._mountSlide(this.slideIndex, "none");
        },
        onDownloadFinalePng: () => {
          if (this.data && this.config) {
            exportFinalePosterPng(this.data, this.config, (m) => this._toast(m));
          }
        },
        onSavePlaylist: async () => {
          await this._savePlaylist();
        },
        onRemixNewEdition: () => {
          this.remixVibe({ startSlide: 0 });
        },
      });
    }

    if (typeof cleanup === "function") this.slideCleanup = cleanup;

    const newEl = stage.querySelector(".wr-slide");
    if (newEl && enterDir !== "none") {
      newEl.classList.add(enterDir === "up" ? "is-enter-from-bottom" : "is-enter-from-top");
    }
  }

  /**
   * Open/close the extended `TOP 20` leaderboard drawer (Tracks / Albums / Artists).
   * @param {boolean} [open]
   */
  toggleTop20(open) {
    if (!this.root || !this.config || !this.data) return;
    const next = open !== undefined ? Boolean(open) : !this.top20Open;
    this.top20Open = next;
    const drawer = this.root.querySelector("#wrTop20Drawer");
    if (!drawer) return;

    if (!next) {
      drawer.setAttribute("hidden", "");
      return;
    }

    const slide = this.config.slides[this.slideIndex];
    const kind = slide?.top20Kind || "tracks";
    const titleEl = this.root.querySelector("#wrT20Title");
    const subEl = this.root.querySelector("#wrT20Sub");
    const listEl = this.root.querySelector("#wrT20List");
    if (!listEl) return;

    if (kind === "artists") {
      if (titleEl) titleEl.textContent = "TOP 20 ARTIȘTI";
      if (subEl) subEl.textContent = `${this.data.periodLabel} • Listening Power /1000`;
      listEl.innerHTML = this.data.topArtists
        .slice(0, 20)
        .map(
          (a) => `
          <div class="wr-t20-row">
            <span class="tnum">${a.rank}</span>
            ${a.avatar ? `<img class="is-round" src="${esc(resolveImageSrc(a.avatar))}" alt="" />` : `<div class="wr-ph is-round">#</div>`}
            <div><strong>${esc(a.name)}</strong><em>${esc(a.primaryGenre)} • Pop ${a.popularity}/100</em></div>
            <strong class="wr-t20-val tnum">${a.listeningPower}</strong>
          </div>`
        )
        .join("");
    } else if (kind === "albums") {
      if (titleEl) titleEl.textContent = "TOP 20 ALBUME";
      if (subEl) subEl.textContent = `Agregate din Top 50 (${this.data.periodLabel})`;
      listEl.innerHTML = this.data.topAlbums
        .slice(0, 20)
        .map(
          (a) => `
          <div class="wr-t20-row">
            <span class="tnum">${a.rank}</span>
            ${a.cover ? `<img src="${esc(resolveImageSrc(a.cover))}" alt="" />` : `<div class="wr-ph">LP</div>`}
            <div><strong>${esc(a.name)}</strong><em>${esc(a.artist)}${a.releaseYear ? ` • ${a.releaseYear}` : ""}</em></div>
            <strong class="wr-t20-val tnum">${a.trackCount} tr</strong>
          </div>`
        )
        .join("");
    } else {
      if (titleEl) titleEl.textContent = "TOP 20 PIESE";
      if (subEl) subEl.textContent = `Apasă pe orice piesă pentru preview (${this.data.periodLabel})`;
      const top20 = this.data.topTracks.slice(0, 20);
      listEl.innerHTML = top20
        .map(
          (t, i) => `
          <button type="button" class="wr-t20-row is-btn" data-t20-play="${i}">
            <span class="tnum">${t.rank}</span>
            ${t.cover ? `<img src="${esc(resolveImageSrc(t.cover))}" alt="" />` : `<div class="wr-ph">♪</div>`}
            <div><strong>${esc(t.title)}</strong><em>${esc(t.artist)}</em></div>
            <span class="wr-ri-play">▶</span>
          </button>`
        )
        .join("");
      listEl.querySelectorAll("[data-t20-play]").forEach((btn) => {
        btn.addEventListener("click", (e) => {
          e.stopPropagation();
          const tr = top20[Number(btn.getAttribute("data-t20-play"))];
          if (tr) {
            this.audio.playTap();
            this.audio.playTrack(tr);
          }
        });
      });
    }

    drawer.removeAttribute("hidden");
  }

  async _savePlaylist() {
    if (!this.data || !this.config) return;
    const uris = this.data.topTracks.map((t) => t.uri).filter((u) => u && u.startsWith("spotify:track:")).slice(0, 35);
    if (!uris.length) {
      this._toast("Nu există piese Spotify disponibile.");
      return;
    }
    this._toast("Se salvează playlist-ul tău Wrapped pe Spotify…");
    try {
      const r = await fetch("/api/spotify/wrapped/save-playlist", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: `NOXTRIX Wrapped • ${this.data.periodShort} (#${this.config.editionNumber})`,
          description: `Top ${uris.length} piese • ${this.data.soundStatus.title} • ${this.config.preset.name}`,
          uris,
          public: false,
        }),
      });
      const d = await r.json();
      if (!r.ok) throw new Error(d.detail || "Reconectează contul Spotify pentru permisiunea de playlist.");
      this.audio.playWin();
      this._fireFlash();
      this._toast(`Playlist creat: «${d.name}» (${d.total_tracks} piese)!`);
    } catch (err) {
      this._toast(err instanceof Error ? err.message : "Nu s-a putut crea playlist-ul.");
    }
  }

  _startTicker() {
    this._stopTicker();
    this.lastTickTs = performance.now();

    const loop = (/** @type {number} */ now) => {
      if (!this.isOpen) return;
      this.tickerRaf = requestAnimationFrame(loop);
      const dt = Math.min(100, Math.max(0, now - this.lastTickTs));
      this.lastTickTs = now;

      if (!this.config || this.isTransitioning || this.isPaused || this.top20Open) return;
      const slide = this.config.slides[this.slideIndex];
      if (!slide) return;

      // Interactive tactile slides wait for user exploration (user glides up or clicks Next ↓!)
      if (slide.interactive) {
        const pf = /** @type {HTMLElement | null} */ (this.root?.querySelector("#wrProgFill"));
        if (pf) pf.style.width = this.interactiveDone ? "100%" : "28%";
        return;
      }

      this.slideElapsedMs += dt;
      const pct = Math.min(100, (this.slideElapsedMs / Math.max(1500, slide.durationMs)) * 100);
      const pf = /** @type {HTMLElement | null} */ (this.root?.querySelector("#wrProgFill"));
      if (pf) pf.style.width = `${pct.toFixed(1)}%`;

      if (this.slideElapsedMs >= slide.durationMs) {
        this.slideElapsedMs = 0;
        if (this.slideIndex < this.config.slides.length - 1) {
          this.goToSlide(this.slideIndex + 1, "up");
        }
      }
    };
    this.tickerRaf = requestAnimationFrame(loop);
  }

  _stopTicker() {
    if (this.tickerRaf !== null) {
      cancelAnimationFrame(this.tickerRaf);
      this.tickerRaf = null;
    }
  }

  /**
   * @param {KeyboardEvent} e
   */
  _handleKey(e) {
    if (!this.isOpen) return;
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopImmediatePropagation();
      if (this.top20Open) this.toggleTop20(false);
      else this.close();
    } else if (e.key === "ArrowDown" || e.key === "PageDown") {
      e.preventDefault();
      e.stopImmediatePropagation();
      this.audio.unlock();
      this.next();
    } else if (e.key === "ArrowUp" || e.key === "PageUp") {
      e.preventDefault();
      e.stopImmediatePropagation();
      this.prev();
    } else if (e.key === " ") {
      e.preventDefault();
      e.stopImmediatePropagation();
      this.isPaused = !this.isPaused;
      if (this.ambient) this.ambient.setPaused(this.isPaused);
      this.audio.setPaused(this.isPaused);
      this.root?.querySelector("#wrFrame")?.classList.toggle("is-paused", this.isPaused);
    } else if (e.key.toLowerCase() === "m") {
      e.preventDefault();
      e.stopImmediatePropagation();
      const m = this.audio.toggleMute();
      const b = this.root?.querySelector("#wrBtnMute");
      if (b) b.textContent = m ? "🔇" : "🔊";
      this.root?.querySelector("#wrCenterPill")?.classList.toggle("is-muted", m);
    } else if (e.key.toLowerCase() === "r") {
      e.preventDefault();
      e.stopImmediatePropagation();
      this.remixVibe();
    }
  }

  close() {
    this.launchToken++;
    this.isOpen = false;
    this.isPaused = false;
    this.isTransitioning = false;
    this.top20Open = false;
    this._stopTicker();
    this._disposeActiveSlide();
    this.audio.stopAll();
    if (this.ambient) this.ambient.stop();
    window.removeEventListener("keydown", this._onKeyDown);
    const drawer = this.root?.querySelector("#wrTop20Drawer");
    drawer?.setAttribute("hidden", "");
    if (this.root) this.root.hidden = true;
  }
}
