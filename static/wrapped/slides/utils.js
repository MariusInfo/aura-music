// @ts-check
/**
 * Shared Slide Primitives (`slides/utils.js`)
 * HTML escaping, pausable choreography timers, odometer animator, 3D tilt binder,
 * and iridescent glossy 3D SVG emblems for Sound Status & Teasers.
 */

/**
 * @param {any} s
 * @returns {string}
 */
export function esc(s) {
  return String(s == null ? "" : s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * Pausable timeline scheduler so pause freezes internal slide choreography cleanly.
 * @param {() => boolean} isPausedFn
 */
export function createSlideTimeline(isPausedFn) {
  /** @type {Array<{ left: number; fn: () => void; done: boolean }>} */
  const items = [];
  /** @type {number | null} */
  let raf = null;
  let last = performance.now();
  let stopped = false;

  const tick = (/** @type {number} */ now) => {
    if (stopped) return;
    const dt = Math.min(100, Math.max(0, now - last));
    last = now;
    if (!isPausedFn()) {
      for (const it of items) {
        if (it.done) continue;
        it.left -= dt;
        if (it.left <= 0) {
          it.done = true;
          try { it.fn(); } catch (err) { console.error("[WrappedTimeline]", err); }
        }
      }
    }
    if (items.some((x) => !x.done)) raf = requestAnimationFrame(tick);
    else raf = null;
  };

  return {
    /**
     * @param {number} delayMs
     * @param {() => void} fn
     */
    at(delayMs, fn) {
      if (stopped) return;
      items.push({ left: Math.max(0, delayMs), fn, done: false });
      if (raf === null) {
        last = performance.now();
        raf = requestAnimationFrame(tick);
      }
    },
    clear() {
      stopped = true;
      items.length = 0;
      if (raf !== null) {
        cancelAnimationFrame(raf);
        raf = null;
      }
    },
  };
}

/**
 * Smooth ease-out numeric odometer with optional Web Audio ticks.
 * @param {HTMLElement | null} el
 * @param {number} from
 * @param {number} to
 * @param {number} durationMs
 * @param {object} [opts]
 * @param {boolean} [opts.locale]
 * @param {(step: number) => void} [opts.onTick]
 * @param {() => boolean} [opts.isDisposed]
 */
export function animateNumber(el, from, to, durationMs, opts = {}) {
  if (!el) return;
  const start = performance.now();
  const useLocale = opts.locale !== false;
  let lastBucket = -1;

  const frame = (/** @type {number} */ now) => {
    if (opts.isDisposed && opts.isDisposed()) return;
    const p = Math.max(0, Math.min(1, (now - start) / Math.max(100, durationMs)));
    const eased = 1 - Math.pow(1 - p, 3);
    const val = Math.round(from + (to - from) * eased);
    el.textContent = useLocale ? val.toLocaleString("ro-RO") : String(val);

    const bucket = Math.floor(eased * 12);
    if (opts.onTick && bucket > lastBucket && p < 0.98) {
      lastBucket = bucket;
      opts.onTick(bucket);
    }
    if (p < 1) requestAnimationFrame(frame);
    else el.textContent = useLocale ? Math.round(to).toLocaleString("ro-RO") : String(Math.round(to));
  };
  requestAnimationFrame(frame);
}

/**
 * Smooth 3D perspective tilt + holographic glare tracking on mouse/touch pointer move.
 * @param {HTMLElement | null} el
 * @param {number} [strength]
 */
export function attach3DTilt(el, strength = 16) {
  if (!el) return;
  const move = (/** @type {PointerEvent} */ e) => {
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height) return;
    const nx = (e.clientX - r.left) / r.width - 0.5;
    const ny = (e.clientY - r.top) / r.height - 0.5;
    el.style.setProperty("--rx", `${(-ny * strength).toFixed(2)}deg`);
    el.style.setProperty("--ry", `${(nx * strength).toFixed(2)}deg`);
    el.style.setProperty("--gx", `${((nx + 0.5) * 100).toFixed(1)}%`);
    el.style.setProperty("--gy", `${((ny + 0.5) * 100).toFixed(1)}%`);
  };
  const reset = () => {
    el.style.setProperty("--rx", "0deg");
    el.style.setProperty("--ry", "0deg");
    el.style.setProperty("--gx", "50%");
    el.style.setProperty("--gy", "50%");
  };
  el.addEventListener("pointermove", move);
  el.addEventListener("pointerleave", reset);
}

/**
 * Iridescent glossy 3D-shaded SVG objects for Chapter III Sound Status.
 * @param {"heart" | "dice" | "lock" | "bolt" | "star" | "vinyl" | "infinity" | "prism"} kind
 * @param {string} [uid]
 * @returns {string}
 */
export function renderIridescentObjectSvg(kind, uid = "g0") {
  const defs = `
    <defs>
      <linearGradient id="irid_${uid}" x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stop-color="#ffffff" stop-opacity="0.95"/>
        <stop offset="28%" stop-color="var(--wr-accent)"/>
        <stop offset="62%" stop-color="var(--wr-accent2)"/>
        <stop offset="100%" stop-color="var(--wr-accent3)"/>
      </linearGradient>
      <radialGradient id="spec_${uid}" cx="30%" cy="24%" r="65%">
        <stop offset="0%" stop-color="#ffffff" stop-opacity="0.9"/>
        <stop offset="45%" stop-color="#ffffff" stop-opacity="0.1"/>
        <stop offset="100%" stop-color="#000000" stop-opacity="0.32"/>
      </radialGradient>
    </defs>`;

  let shape = "";
  if (kind === "heart") {
    shape = `<path d="M60 102 C22 76 12 52 12 36 C12 20 25 10 39 10 C49 10 56 16 60 24 C64 16 71 10 81 10 C95 10 108 20 108 36 C108 52 98 76 60 102 Z" fill="url(#irid_${uid})" stroke="rgba(255,255,255,0.55)" stroke-width="2.5"/>
             <path d="M60 102 C22 76 12 52 12 36 C12 20 25 10 39 10 C49 10 56 16 60 24 C64 16 71 10 81 10 C95 10 108 20 108 36 C108 52 98 76 60 102 Z" fill="url(#spec_${uid})"/>`;
  } else if (kind === "dice") {
    shape = `<rect x="18" y="18" width="84" height="84" rx="22" fill="url(#irid_${uid})" stroke="rgba(255,255,255,0.6)" stroke-width="2.5"/>
             <rect x="18" y="18" width="84" height="84" rx="22" fill="url(#spec_${uid})"/>
             <circle cx="40" cy="40" r="6.5" fill="#09080c"/><circle cx="80" cy="40" r="6.5" fill="#09080c"/>
             <circle cx="60" cy="60" r="6.5" fill="#09080c"/>
             <circle cx="40" cy="80" r="6.5" fill="#09080c"/><circle cx="80" cy="80" r="6.5" fill="#09080c"/>`;
  } else if (kind === "lock") {
    shape = `<path d="M38 54 V38 C38 24 48 16 60 16 C72 16 82 24 82 38 V54" fill="none" stroke="url(#irid_${uid})" stroke-width="11" stroke-linecap="round"/>
             <rect x="24" y="50" width="72" height="54" rx="16" fill="url(#irid_${uid})" stroke="rgba(255,255,255,0.6)" stroke-width="2.5"/>
             <rect x="24" y="50" width="72" height="54" rx="16" fill="url(#spec_${uid})"/>
             <circle cx="60" cy="74" r="6" fill="#09080c"/><rect x="57.5" y="76" width="5" height="12" rx="2.5" fill="#09080c"/>`;
  } else if (kind === "bolt") {
    shape = `<polygon points="68,8 22,66 56,66 46,112 98,52 64,52" fill="url(#irid_${uid})" stroke="rgba(255,255,255,0.65)" stroke-width="2.5" stroke-linejoin="round"/>
             <polygon points="68,8 22,66 56,66 46,112 98,52 64,52" fill="url(#spec_${uid})"/>`;
  } else if (kind === "vinyl") {
    shape = `<circle cx="60" cy="60" r="48" fill="#101218" stroke="url(#irid_${uid})" stroke-width="4"/>
             <circle cx="60" cy="60" r="36" fill="none" stroke="rgba(255,255,255,0.22)" stroke-width="1.5"/>
             <circle cx="60" cy="60" r="26" fill="none" stroke="rgba(255,255,255,0.16)" stroke-width="1.5"/>
             <circle cx="60" cy="60" r="18" fill="url(#irid_${uid})"/>
             <circle cx="60" cy="60" r="5" fill="#09080c"/>`;
  } else if (kind === "infinity") {
    shape = `<path d="M35 60 C35 42 52 42 60 60 C68 78 85 78 85 60 C85 42 68 42 60 60 C52 78 35 78 35 60 Z" fill="none" stroke="url(#irid_${uid})" stroke-width="14" stroke-linecap="round"/>`;
  } else if (kind === "prism") {
    shape = `<polygon points="60,12 106,96 14,96" fill="url(#irid_${uid})" stroke="rgba(255,255,255,0.7)" stroke-width="2.5" stroke-linejoin="round"/>
             <polygon points="60,12 106,96 14,96" fill="url(#spec_${uid})"/>
             <line x1="60" y1="12" x2="60" y2="96" stroke="rgba(255,255,255,0.45)" stroke-width="2"/>`;
  } else {
    // star
    shape = `<polygon points="60,8 73,44 111,44 80,66 92,104 60,82 28,104 40,66 9,44 47,44" fill="url(#irid_${uid})" stroke="rgba(255,255,255,0.65)" stroke-width="2.5" stroke-linejoin="round"/>
             <polygon points="60,8 73,44 111,44 80,66 92,104 60,82 28,104 40,66 9,44 47,44" fill="url(#spec_${uid})"/>`;
  }

  return `<svg class="wr-obj3d-svg" viewBox="0 0 120 120" aria-hidden="true">${defs}${shape}</svg>`;
}
