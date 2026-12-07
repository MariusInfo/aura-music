// @ts-check
/**
 * Audio Controller (`audioController.js`)
 * Simultaneously manages:
 *  1) Dual-deck Spotify preview playback (native `preview_url` + fast Deezer/iTunes fallback
 *     via Aura's `/api/spotify/stats/preview-url`) with smooth crossfades & live AnalyserNode.
 *  2) Minimalist Web Audio API micro-SFX synthesizer adapted to the active Visual Preset's timbre:
 *     ripple intro, escalating counter ticks, foil pack rip, 3D card flip, vinyl crate swipe, warp-speed!
 */

/** @typedef {import("../types.d.ts").WrappedData} WrappedData */
/** @typedef {import("../types.d.ts").TrackData} TrackData */
/** @typedef {import("../types.d.ts").SlideSpec} SlideSpec */
/** @typedef {import("../types.d.ts").VisualPreset} VisualPreset */

export class WrappedAudioController {
  constructor() {
    /** @type {AudioContext | null} */
    this.ctx = null;
    /** @type {GainNode | null} */
    this.sfxGain = null;
    /** @type {AnalyserNode | null} */
    this.analyser = null;
    /** @type {Uint8Array<ArrayBuffer> | null} */
    this.freqBuf = null;
    /** @type {[HTMLAudioElement | null, HTMLAudioElement | null]} */
    this.decks = [null, null];
    this.activeDeck = 0;
    this.currentKey = "";
    this.muted = false;
    this.paused = false;
    this.targetVol = 0.62;
    this.beatLevel = 0;
    /** @type {number | null} */
    this.fadeRaf = null;
    /** @type {Map<string, { url: string; track: TrackData }>} */
    this.previewCache = new Map();
    /** @type {VisualPreset["audioTimbre"]} */
    this.timbre = "thermal-warm";
    /** @type {((track: TrackData | null, playing: boolean, muted: boolean) => void) | null} */
    this.onNowPlaying = null;
  }

  /**
   * @param {VisualPreset["audioTimbre"]} timbre
   */
  setTimbre(timbre) {
    this.timbre = timbre || "thermal-warm";
  }

  unlock() {
    if (typeof window === "undefined") return;
    if (!this.ctx) {
      try {
        const AC = window.AudioContext || (/** @type {any} */ (window)).webkitAudioContext;
        if (AC) {
          this.ctx = new AC();
          this.sfxGain = this.ctx.createGain();
          this.sfxGain.gain.value = this.muted ? 0 : 0.44;
          this.sfxGain.connect(this.ctx.destination);

          this.analyser = this.ctx.createAnalyser();
          this.analyser.fftSize = 128;
          this.analyser.smoothingTimeConstant = 0.78;
          this.freqBuf = new Uint8Array(new ArrayBuffer(this.analyser.frequencyBinCount));
          this.analyser.connect(this.ctx.destination);
        }
      } catch (_) {}
    }
    if (this.ctx && this.ctx.state === "suspended") {
      this.ctx.resume().catch(() => {});
    }
    if (!this.decks[0] && typeof Audio !== "undefined") {
      for (let i = 0; i < 2; i++) {
        const a = new Audio();
        a.crossOrigin = "anonymous";
        a.loop = true;
        a.preload = "auto";
        a.volume = 0;
        this.decks[i] = a;
        if (this.ctx && this.analyser) {
          try {
            const src = this.ctx.createMediaElementSource(a);
            src.connect(this.analyser);
          } catch (_) {}
        }
      }
    }
  }

  getBeatEnergy() {
    if (this.paused) {
      this.beatLevel *= 0.85;
      return this.beatLevel;
    }
    if (!this.muted && this.analyser && this.freqBuf && this.currentKey) {
      try {
        this.analyser.getByteFrequencyData(this.freqBuf);
        let sum = 0;
        for (let i = 0; i < 10; i++) sum += this.freqBuf[i];
        const n = Math.min(1, sum / (10 * 210));
        this.beatLevel = this.beatLevel * 0.65 + n * 0.35;
        return this.beatLevel;
      } catch (_) {}
    }
    const pulse = 0.14 + 0.09 * Math.sin(performance.now() * 0.004);
    this.beatLevel = this.beatLevel * 0.8 + pulse * 0.2;
    return this.beatLevel;
  }

  /**
   * @param {boolean} muted
   */
  setMuted(muted) {
    this.muted = Boolean(muted);
    if (this.sfxGain && this.ctx) {
      this.sfxGain.gain.setTargetAtTime(this.muted ? 0 : 0.44, this.ctx.currentTime, 0.03);
    }
    const d = this.decks[this.activeDeck];
    if (d) d.volume = this.muted ? 0 : this.targetVol;
  }

  toggleMute() {
    this.setMuted(!this.muted);
    return this.muted;
  }

  /**
   * @param {boolean} paused
   */
  setPaused(paused) {
    this.paused = Boolean(paused);
    const d = this.decks[this.activeDeck];
    if (!d || !d.src) return;
    if (this.paused) d.pause();
    else d.play().catch(() => {});
  }

  // =========================================================================
  // MICRO-SFX SYNTHESIZER (WEB AUDIO API — ZERO EXTERNAL FILES)
  // =========================================================================

  /**
   * @param {object} o
   * @param {number} o.freq
   * @param {number} [o.endFreq]
   * @param {number} o.dur
   * @param {number} [o.gain]
   * @param {OscillatorType} [o.wave]
   * @param {number} [o.delay]
   * @param {number} [o.cutoff]
   */
  _osc(o) {
    if (this.muted) return;
    this.unlock();
    if (!this.ctx || !this.sfxGain) return;
    try {
      const now = this.ctx.currentTime + (o.delay || 0);
      const osc = this.ctx.createOscillator();
      const flt = this.ctx.createBiquadFilter();
      const env = this.ctx.createGain();
      osc.type = o.wave || (this.timbre === "acid-punch" ? "sawtooth" : this.timbre === "chrome-glass" ? "triangle" : "sine");
      osc.frequency.setValueAtTime(Math.max(30, o.freq), now);
      if (o.endFreq) osc.frequency.exponentialRampToValueAtTime(Math.max(30, o.endFreq), now + o.dur);
      flt.type = "lowpass";
      flt.frequency.setValueAtTime(o.cutoff || 2000, now);
      const peak = o.gain !== undefined ? o.gain : 0.18;
      env.gain.setValueAtTime(0.0001, now);
      env.gain.linearRampToValueAtTime(peak, now + Math.min(0.025, o.dur * 0.28));
      env.gain.exponentialRampToValueAtTime(0.0001, now + o.dur);
      osc.connect(flt);
      flt.connect(env);
      env.connect(this.sfxGain);
      osc.start(now);
      osc.stop(now + o.dur + 0.03);
    } catch (_) {}
  }

  /**
   * Short filtered white noise burst (for foil pack rip & vinyl crate swipe!).
   * @param {number} dur
   * @param {number} cutoffStart
   * @param {number} cutoffEnd
   * @param {number} gainVal
   */
  _noiseSweep(dur, cutoffStart, cutoffEnd, gainVal) {
    if (this.muted) return;
    this.unlock();
    if (!this.ctx || !this.sfxGain) return;
    try {
      const now = this.ctx.currentTime;
      const len = Math.max(128, Math.floor(this.ctx.sampleRate * dur));
      const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
      const data = buf.getChannelData(0);
      for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
      const src = this.ctx.createBufferSource();
      src.buffer = buf;
      const flt = this.ctx.createBiquadFilter();
      flt.type = "bandpass";
      flt.Q.value = 1.6;
      flt.frequency.setValueAtTime(cutoffStart, now);
      flt.frequency.exponentialRampToValueAtTime(cutoffEnd, now + dur);
      const env = this.ctx.createGain();
      env.gain.setValueAtTime(0.0001, now);
      env.gain.linearRampToValueAtTime(gainVal, now + dur * 0.22);
      env.gain.exponentialRampToValueAtTime(0.0001, now + dur);
      src.connect(flt);
      flt.connect(env);
      env.connect(this.sfxGain);
      src.start(now);
      src.stop(now + dur + 0.02);
    } catch (_) {}
  }

  playRippleIntro() {
    this._osc({ freq: 88, endFreq: 176, dur: 0.65, gain: 0.22, wave: "sine", cutoff: 700 });
    this._osc({ freq: 261.6, endFreq: 392, dur: 0.55, delay: 0.12, gain: 0.12, wave: "triangle", cutoff: 1800 });
  }

  /**
   * @param {number} step
   * @param {number} [tier] 0 | 1 | 2
   */
  playCounterTick(step, tier = 0) {
    const base = 240 + tier * 110 + (step % 8) * 28;
    this._osc({ freq: base, endFreq: base * 1.08, dur: 0.045, gain: 0.11, wave: "triangle", cutoff: 2600 });
  }

  /** Satisfying foil tear + holographic shimmer burst for Trading Card Pack! */
  playPackRip() {
    this._noiseSweep(0.42, 900, 5200, 0.26);
    this._osc({ freq: 110, endFreq: 52, dur: 0.35, delay: 0.16, gain: 0.26, wave: "sine", cutoff: 450 });
    [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => {
      this._osc({ freq: f, dur: 0.45, delay: 0.22 + i * 0.045, gain: 0.12, wave: "triangle", cutoff: 3400 });
    });
  }

  /** Crisp 3D Y-axis card flip sound. */
  playCardFlip() {
    this._noiseSweep(0.14, 1800, 4200, 0.14);
    this._osc({ freq: 420, endFreq: 740, dur: 0.12, gain: 0.11, wave: "triangle", cutoff: 3000 });
  }

  /** Warm tactile vinyl sleeve slide for Dig Through Your Crate. */
  playCrateSwipe() {
    this._noiseSweep(0.22, 650, 1750, 0.16);
    this._osc({ freq: 165, endFreq: 115, dur: 0.14, gain: 0.15, wave: "sine", cutoff: 900 });
  }

  /** Accelerating Warp-Speed radial riser for Slide 26! */
  playWarpSpeed() {
    this._noiseSweep(0.85, 400, 6400, 0.2);
    this._osc({ freq: 120, endFreq: 880, dur: 0.78, gain: 0.18, wave: "sawtooth", cutoff: 3200 });
    this._osc({ freq: 180, endFreq: 1320, dur: 0.72, delay: 0.1, gain: 0.13, wave: "triangle", cutoff: 3800 });
  }

  playTap() {
    this._osc({ freq: 380, endFreq: 490, dur: 0.055, gain: 0.12, wave: "triangle", cutoff: 2400 });
  }

  playReveal() {
    this._osc({ freq: 105, endFreq: 46, dur: 0.48, gain: 0.26, wave: "sine", cutoff: 420 });
    [293.66, 369.99, 440, 587.33].forEach((f, i) => {
      this._osc({ freq: f, dur: 0.56, delay: 0.04 + i * 0.04, gain: 0.12, wave: "triangle", cutoff: 2400 });
    });
  }

  playWin() {
    [392, 493.88, 587.33, 783.99].forEach((f, i) => {
      this._osc({ freq: f, dur: 0.26, delay: i * 0.06, gain: 0.16, wave: "triangle", cutoff: 3000 });
    });
  }

  playWrong() {
    this._osc({ freq: 310, endFreq: 245, dur: 0.16, gain: 0.15, wave: "sawtooth", cutoff: 1100 });
    this._osc({ freq: 230, endFreq: 165, dur: 0.25, delay: 0.13, gain: 0.14, wave: "sawtooth", cutoff: 900 });
  }

  // =========================================================================
  // PREVIEW SOUNDTRACK DJ (NATIVE preview_url + DEEZER/ITUNES FALLBACK)
  // =========================================================================

  /**
   * @param {TrackData} tr
   */
  _keyOf(tr) {
    return `${(tr.primaryArtist || tr.artist || "").toLowerCase()}|${(tr.title || "").toLowerCase()}`;
  }

  /**
   * Resolve a single track's playable preview URL (cached).
   * @param {TrackData | null | undefined} track
   * @returns {Promise<{ key: string; url: string; track: TrackData } | null>}
   */
  async resolvePreview(track) {
    if (!track || !track.title) return null;
    const key = this._keyOf(track);
    if (this.previewCache.has(key)) {
      const hit = this.previewCache.get(key);
      return hit ? { key, ...hit } : null;
    }
    if (track.previewUrl && track.previewUrl.startsWith("http")) {
      const url = `/api/spotify/stats/preview-audio?url=${encodeURIComponent(track.previewUrl)}`;
      this.previewCache.set(key, { url, track });
      return { key, url, track };
    }
    try {
      const qs = new URLSearchParams({ artist: track.primaryArtist || track.artist || "", title: track.title });
      const r = await fetch(`/api/spotify/stats/preview-url?${qs.toString()}`);
      if (r.ok) {
        const d = await r.json();
        if (d && d.preview_url) {
          this.previewCache.set(key, { url: d.preview_url, track });
          return { key, url: d.preview_url, track };
        }
      }
    } catch (_) {}
    return null;
  }

  /**
   * Prefetch key soundtrack tracks in parallel during preloader!
   * @param {WrappedData} data
   * @param {(pct: number) => void} [onPct]
   */
  async prefetchCoreTracks(data, onPct) {
    /** @type {TrackData[]} */
    const picks = [];
    const seen = new Set();
    const add = (/** @type {TrackData | null | undefined} */ tr) => {
      if (!tr || !tr.title) return;
      const k = this._keyOf(tr);
      if (seen.has(k)) return;
      seen.add(k);
      picks.push(tr);
    };
    add(data.topTracks[0]);
    add(data.topTracks[1]);
    add(data.topTracks[2]);
    data.topGenres.slice(0, 5).forEach((g) => add(g.representativeTrack));
    if (data.topArtists[0] && data.topArtists[0].topTrack) add(data.topArtists[0].topTrack);

    const batch = picks.slice(0, 7);
    let done = 0;
    await Promise.all(
      batch.map(async (tr) => {
        await this.resolvePreview(tr);
        done++;
        if (onPct) onPct(Math.round((done / Math.max(1, batch.length)) * 100));
      })
    );
  }

  /**
   * Immediately switch background music to a specific track (used by Tap-to-Change Genres, Top 5, Crate!).
   * @param {TrackData | null | undefined} track
   */
  async playTrack(track) {
    if (!track) return;
    const resolved = await this.resolvePreview(track);
    if (!resolved || !resolved.url) {
      // Still update Now Playing pill visually even if preview unavailable
      if (this.onNowPlaying) this.onNowPlaying(track, false, this.muted);
      return;
    }
    this._crossfadeTo(resolved);
  }

  /**
   * Pick & play appropriate soundtrack track for a slide's soundtrackSlot.
   * @param {SlideSpec["soundtrackSlot"]} slot
   * @param {WrappedData} data
   */
  async playForSlot(slot, data) {
    const trs = data.topTracks || [];
    if (!trs.length) return;
    let target = trs[0];
    if (slot === "intro" && trs[3]) target = trs[3];
    else if (slot === "era" && trs[4]) target = trs[4];
    else if (slot === "genre" && data.topGenres[0]?.representativeTrack) target = data.topGenres[0].representativeTrack;
    else if (slot === "track3" && trs[2]) target = trs[2];
    else if (slot === "track2" && trs[1]) target = trs[1];
    else if (slot === "crate" && data.topAlbums[0]?.tracks[0]) target = data.topAlbums[0].tracks[0];
    else if (slot === "place" && trs[2]) target = trs[2];
    else if (slot === "artist1" && data.topArtists[0]?.topTrack) target = data.topArtists[0].topTrack;
    else target = trs[0];

    await this.playTrack(target);
  }

  /**
   * @param {{ key: string; url: string; track: TrackData }} chosen
   */
  _crossfadeTo(chosen) {
    if (this.onNowPlaying) this.onNowPlaying(chosen.track, true, this.muted);
    if (chosen.key === this.currentKey) {
      const cur = this.decks[this.activeDeck];
      if (cur && cur.paused && !this.paused) cur.play().catch(() => {});
      return;
    }
    this.unlock();
    this.currentKey = chosen.key;
    const oldIdx = this.activeDeck;
    const newIdx = 1 - oldIdx;
    this.activeDeck = newIdx;
    const oldDeck = this.decks[oldIdx];
    const newDeck = this.decks[newIdx];
    if (!newDeck) return;

    newDeck.src = chosen.url;
    newDeck.currentTime = 0;
    newDeck.volume = 0;
    if (!this.paused) newDeck.play().catch(() => {});

    if (this.fadeRaf !== null) cancelAnimationFrame(this.fadeRaf);
    const t0 = performance.now();
    const dur = 680;
    const startOld = oldDeck ? Math.max(0, Math.min(1, oldDeck.volume || 0)) : 0;

    const step = (/** @type {number} */ now) => {
      const p = Math.max(0, Math.min(1, (now - t0) / dur));
      const goal = this.muted ? 0 : this.targetVol;
      newDeck.volume = Math.max(0, Math.min(1, goal * p));
      if (oldDeck) oldDeck.volume = Math.max(0, Math.min(1, startOld * (1 - p)));
      if (p < 1) {
        this.fadeRaf = requestAnimationFrame(step);
      } else {
        if (oldDeck) {
          oldDeck.pause();
          oldDeck.volume = 0;
        }
        this.fadeRaf = null;
      }
    };
    this.fadeRaf = requestAnimationFrame(step);
  }

  stopAll() {
    if (this.fadeRaf !== null) {
      cancelAnimationFrame(this.fadeRaf);
      this.fadeRaf = null;
    }
    this.currentKey = "";
    this.beatLevel = 0;
    this.decks.forEach((d) => {
      if (!d) return;
      try {
        d.pause();
        d.volume = 0;
        d.removeAttribute("src");
      } catch (_) {}
    });
    if (this.onNowPlaying) this.onNowPlaying(null, false, this.muted);
  }
}
