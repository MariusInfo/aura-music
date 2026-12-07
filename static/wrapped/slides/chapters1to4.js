// @ts-check
/**
 * Chapters I – IV Slide Renderers (Slides 1–16)
 *  Ch. I:  Sonic Ripple Intro, Global Pulse Ticker, Origin Point, Escalating Tally Counter
 *  Ch. II: Teaser Listening Age, Interactive Age Guess, Reveal Listening Age,
 *          Teaser Genres, Interactive Top 5 Genres (Tap to change tracks!)
 *  Ch. III: 3D Iridescent Objects Teaser, Reveal Sound Status
 *  Ch. IV: Teaser Tracks, Mosaic Zoom Countdown #3 -> #2, Procedural Mini-Game,
 *          Grand Reveal Track #1, Complete Top 5 Tracks (+ TOP 20)
 */

import { esc, animateNumber, renderIridescentObjectSvg } from "./utils.js";
import { resolveImageSrc } from "../engine/spotifyAnalytics.js";
import { createRng } from "../engine/runGenerator.js";

/** @typedef {import("../types.d.ts").SlideSpec} SlideSpec */
/** @typedef {import("../types.d.ts").WrappedData} WrappedData */
/** @typedef {import("../types.d.ts").WrappedRunConfig} WrappedRunConfig */
/** @typedef {import("../types.d.ts").TimeRange} TimeRange */
/** @typedef {import("../types.d.ts").TrackData} TrackData */

/**
 * @template T
 * @param {T[]} arr
 * @param {() => number} rng
 */
function shuffle(arr, rng) {
  const c = arr.slice();
  for (let i = c.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [c[i], c[j]] = [c[j], c[i]];
  }
  return c;
}

/**
 * Render a Chapter I–IV slide into `stage`. Returns an optional cleanup function.
 * @param {object} ctx
 * @param {HTMLElement} ctx.stage
 * @param {SlideSpec} ctx.slide
 * @param {WrappedData} ctx.data
 * @param {WrappedRunConfig} ctx.config
 * @param {import("../audio/audioController.js").WrappedAudioController} ctx.audio
 * @param {import("../backgrounds/ambientEngine.js").WrappedAmbientEngine | null} ctx.ambient
 * @param {ReturnType<import("./utils.js").createSlideTimeline>} ctx.timeline
 * @param {() => boolean} ctx.isDisposed
 * @param {(range: TimeRange) => void} ctx.onSelectPeriod
 * @param {() => void} ctx.onNextSlide
 * @param {() => void} ctx.onFlash
 * @param {() => void} ctx.onInteractiveResolved
 * @returns {(() => void) | void}
 */
export function renderChapter1To4Slide(ctx) {
  const {
    stage,
    slide,
    data,
    config,
    audio,
    ambient,
    timeline,
    isDisposed,
    onSelectPeriod,
    onNextSlide,
    onFlash,
    onInteractiveResolved,
  } = ctx;

  const rng = createRng(slide.seedSlice);
  const voice = config.narrator;

  // =========================================================================
  // SLIDE 1: SONIC RIPPLE INTRO
  // =========================================================================
  if (slide.type === "sonic-ripple-intro") {
    const periods = [
      { id: /** @type {TimeRange} */ ("short_term"), label: "4 săpt." },
      { id: /** @type {TimeRange} */ ("medium_term"), label: "6 luni" },
      { id: /** @type {TimeRange} */ ("long_term"), label: "All-Time" },
    ];
    stage.innerHTML = `
      <div class="wr-slide wr-s-intro">
        <div class="wr-ed-pill wr-anim-up" style="--d:60ms">
          <span class="wr-ed-dot"></span>
          <span>${esc(config.editionBadge)}</span>
        </div>
        ${
          data.user.avatar
            ? `<img class="wr-intro-ava wr-anim-up" style="--d:140ms" src="${esc(resolveImageSrc(data.user.avatar))}" alt="" />`
            : ""
        }
        <h1 class="wr-h-hero wr-anim-up" style="--d:220ms">${esc(voice.pick("introGreeting", data, rng))}</h1>
        <p class="wr-lead wr-anim-up" style="--d:320ms">${esc(voice.pick("introSub", data, rng))}</p>

        <div class="wr-period-row wr-anim-up" style="--d:420ms">
          ${periods
            .map(
              (p) =>
                `<button type="button" class="wr-period-chip ${data.timeRange === p.id ? "is-on" : ""}" data-wr-period="${p.id}">${p.label}</button>`
            )
            .join("")}
        </div>

        <button type="button" class="wr-swipe-hint wr-anim-up" style="--d:540ms" data-wr-start>
          <span class="wr-swipe-chev">⌃</span>
          <span>Swipe up for more</span>
        </button>
      </div>
    `;
    audio.playRippleIntro();

    stage.querySelectorAll("[data-wr-period]").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        const r = /** @type {TimeRange} */ (btn.getAttribute("data-wr-period") || "short_term");
        if (r === data.timeRange) return;
        audio.playTap();
        onSelectPeriod(r);
      });
    });
    stage.querySelector("[data-wr-start]")?.addEventListener("click", (e) => {
      e.stopPropagation();
      audio.unlock();
      audio.playTap();
      onNextSlide();
    });
    return;
  }

  // =========================================================================
  // SLIDE 2: GLOBAL PULSE TICKER
  // =========================================================================
  if (slide.type === "global-pulse-ticker") {
    let counterVal = 42819400 + Math.floor(rng() * 1850000);
    stage.innerHTML = `
      <div class="wr-slide wr-s-global">
        <div class="wr-kicker wr-anim-up" style="--d:60ms">GLOBAL PULSE • LIVE</div>
        <div class="wr-global-num tnum wr-anim-up" style="--d:160ms" data-global-num>${counterVal.toLocaleString("ro-RO")}</div>
        <p class="wr-h-sm wr-anim-up" style="--d:280ms">${esc(voice.pick("globalSub", data, rng))}</p>
        <div class="wr-live-pill wr-anim-up" style="--d:420ms">
          <span class="wr-live-dot"></span>
          <span>SINCRONIZAT CU CONTUL TĂU SPOTIFY</span>
        </div>
      </div>
    `;
    const numEl = stage.querySelector("[data-global-num]");
    const iv = window.setInterval(() => {
      if (isDisposed()) {
        clearInterval(iv);
        return;
      }
      counterVal += 13 + Math.floor(Math.random() * 41);
      if (numEl) numEl.textContent = counterVal.toLocaleString("ro-RO");
    }, 115);
    return () => clearInterval(iv);
  }

  // =========================================================================
  // SLIDE 3: ORIGIN POINT (Start of Timeline Collage)
  // =========================================================================
  if (slide.type === "origin-point") {
    const tr = data.originTrack;
    const covers = data.originCollageCovers;
    stage.innerHTML = `
      <div class="wr-slide wr-s-origin">
        <div class="wr-kicker wr-anim-up" style="--d:40ms">ORIGIN POINT</div>
        <h2 class="wr-h-lg wr-anim-up" style="--d:120ms">${esc(voice.pick("originTeaser", data, rng))}</h2>

        <div class="wr-origin-stage wr-reveal-slot" data-slot="1">
          <div class="wr-origin-collage">
            ${covers
              .slice(1, 5)
              .map(
                (u, i) =>
                  `<img class="wr-oc-bg wr-oc-${i}" src="${esc(resolveImageSrc(u))}" alt="" />`
              )
              .join("")}
            <div class="wr-origin-card">
              ${tr && tr.cover ? `<img src="${esc(resolveImageSrc(tr.cover))}" alt="" />` : `<div class="wr-ph">♪</div>`}
              <div class="wr-origin-meta">
                <span>${esc(data.originContextLabel)}</span>
                <strong>${esc(tr ? tr.title : "Prima ta piesă")}</strong>
                <em>${esc(tr ? tr.artist : "")}</em>
              </div>
            </div>
          </div>
        </div>
      </div>
    `;
    timeline.at(1250, () => {
      stage.querySelector('[data-slot="1"]')?.classList.add("is-in");
      audio.playReveal();
    });
    return;
  }

  // =========================================================================
  // SLIDE 4: ESCALATING TALLY COUNTER (3 Accelerating Stages!)
  // =========================================================================
  if (slide.type === "escalating-tally") {
    const tally = data.escalatingTally;
    const [r0, r1, r2] = voice.tallyReactions;
    stage.innerHTML = `
      <div class="wr-slide wr-s-tally">
        <p class="wr-lead wr-anim-up" style="--d:40ms">${esc(voice.pick("tallyTeaser", data, rng))}</p>
        <div class="wr-tally-react" data-tally-react>${esc(r0)}</div>
        <div class="wr-tally-giant tnum tier-0" data-tally-num>0</div>
        <div class="wr-tally-unit">${esc(tally.unitLabel.toUpperCase())}</div>
        <p class="wr-subtle-note wr-reveal-slot" data-slot="2">${esc(tally.subtitle)}</p>
      </div>
    `;

    const numEl = /** @type {HTMLElement | null} */ (stage.querySelector("[data-tally-num]"));
    const reactEl = stage.querySelector("[data-tally-react]");

    // Stage 1: 0 -> step0
    timeline.at(650, () => {
      animateNumber(numEl, 0, tally.steps[0], 1300, {
        onTick: (s) => audio.playCounterTick(s, 0),
        isDisposed,
      });
    });

    // Stage 2: step0 -> step1 (color shift + punchy reaction!)
    timeline.at(2450, () => {
      if (numEl) {
        numEl.classList.remove("tier-0");
        numEl.classList.add("tier-1");
      }
      if (reactEl) {
        reactEl.textContent = r1;
        reactEl.classList.add("is-pop");
      }
      animateNumber(numEl, tally.steps[0], tally.steps[1], 1450, {
        onTick: (s) => audio.playCounterTick(s, 1),
        isDisposed,
      });
    });

    // Stage 3: step1 -> totalValue (maximum color shift + flash + Wow wow wow wow!)
    timeline.at(4450, () => {
      if (numEl) {
        numEl.classList.remove("tier-1");
        numEl.classList.add("tier-2");
      }
      if (reactEl) {
        reactEl.textContent = r2;
        reactEl.classList.remove("is-pop");
        void (/** @type {HTMLElement} */ (reactEl)).offsetWidth;
        reactEl.classList.add("is-pop");
      }
      animateNumber(numEl, tally.steps[1], tally.steps[2], 1650, {
        onTick: (s) => audio.playCounterTick(s, 2),
        isDisposed,
      });
    });

    timeline.at(6150, () => {
      audio.playReveal();
      onFlash();
      stage.querySelector('[data-slot="2"]')?.classList.add("is-in");
    });
    return;
  }

  // =========================================================================
  // SLIDE 5: TEASER LISTENING AGE (Vertical Sonic Waves Splitting)
  // =========================================================================
  if (slide.type === "age-teaser") {
    stage.innerHTML = `
      <div class="wr-slide wr-s-age-teaser">
        <div class="wr-v-waves" aria-hidden="true">
          ${Array.from({ length: 11 }, (_, i) => `<span style="--i:${i}"></span>`).join("")}
        </div>
        <div class="wr-kicker wr-anim-up" style="--d:60ms">LISTENING AGE</div>
        <h2 class="wr-h-xl wr-anim-up" style="--d:160ms">${esc(voice.pick("ageTeaser", data, rng))}</h2>
      </div>
    `;
    timeline.at(1900, () => {
      stage.querySelector(".wr-v-waves")?.classList.add("is-split");
      audio.playRippleIntro();
    });
    return;
  }

  // =========================================================================
  // SLIDE 6: INTERACTIVE — GUESS YOUR LISTENING AGE EVOLUTION
  // =========================================================================
  if (slide.type === "age-guess-game") {
    const la = data.listeningAge;
    let answered = false;

    stage.innerHTML = `
      <div class="wr-slide wr-s-age-guess">
        <div class="wr-kicker wr-anim-up" style="--d:40ms">GHICEȘTE • INTERACTIV</div>
        <h2 class="wr-h-md wr-anim-up" style="--d:120ms">${esc(voice.pick("ageGuessPrompt", data, rng))}</h2>
        <div class="wr-age-guess-btns wr-anim-up" style="--d:240ms">
          <button type="button" class="wr-pill-choice" data-age-ans="younger">
            <strong>Mai tânără</strong>
            <span>Mai spre prezent</span>
          </button>
          <button type="button" class="wr-pill-choice" data-age-ans="same">
            <strong>Cam la fel</strong>
            <span>Constantă în timp</span>
          </button>
          <button type="button" class="wr-pill-choice" data-age-ans="older">
            <strong>Mai matură</strong>
            <span>Mai retro / clasică</span>
          </button>
        </div>
        <div class="wr-guess-feedback" data-age-fb></div>
      </div>
    `;

    stage.querySelectorAll("[data-age-ans]").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        if (answered) return;
        answered = true;
        const pickVal = btn.getAttribute("data-age-ans");
        const ok = pickVal === la.evolution;
        stage.querySelectorAll("[data-age-ans]").forEach((b) => {
          b.setAttribute("disabled", "true");
          const v = b.getAttribute("data-age-ans");
          if (v === la.evolution) b.classList.add("is-correct");
          else if (b === btn && !ok) b.classList.add("is-wrong");
        });
        if (ok) {
          audio.playWin();
          onFlash();
        } else {
          audio.playWrong();
        }
        const fb = stage.querySelector("[data-age-fb]");
        if (fb) {
          fb.innerHTML = `
            <div class="wr-fb-card ${ok ? "is-win" : "is-miss"}">
              <strong>${ok ? "✓ Nimerit!" : "✕ Surpriză!"}</strong>
              <p>${esc(voice.pick(ok ? "gameWin" : "gameLose", data, rng))} Hai să vedem cifra exactă ↓</p>
            </div>`;
        }
        onInteractiveResolved();
        timeline.at(1650, () => onNextSlide());
      });
    });
    return;
  }

  // =========================================================================
  // SLIDE 7: REVEAL LISTENING AGE (Giant Odometer + Thermal Rings)
  // =========================================================================
  if (slide.type === "age-reveal") {
    const la = data.listeningAge;
    stage.innerHTML = `
      <div class="wr-slide wr-s-age-reveal">
        <div class="wr-kicker wr-anim-up" style="--d:40ms">VÂRSTA TA DE ASCULTARE</div>
        <div class="wr-age-giant tnum" data-age-final>${la.compareAge}</div>
        <div class="wr-age-era-badge wr-reveal-slot" data-slot="1">
          ANCORAT ÎN ${la.weightedYear} • ${esc(la.decadeLabel.toUpperCase())}
        </div>
        <p class="wr-h-sm wr-reveal-slot" data-slot="2">${esc(voice.pick("ageRevealLine", data, rng))}</p>
      </div>
    `;
    const numEl = /** @type {HTMLElement | null} */ (stage.querySelector("[data-age-final]"));
    timeline.at(550, () => {
      animateNumber(numEl, Math.max(15, la.compareAge === la.age ? la.age - 14 : la.compareAge), la.age, 1850, {
        locale: false,
        onTick: (s) => audio.playCounterTick(s, 1),
        isDisposed,
      });
    });
    timeline.at(2450, () => {
      audio.playReveal();
      onFlash();
      stage.querySelector('[data-slot="1"]')?.classList.add("is-in");
    });
    timeline.at(3100, () => {
      stage.querySelector('[data-slot="2"]')?.classList.add("is-in");
    });
    return;
  }

  // =========================================================================
  // SLIDE 8: TEASER GENRES (Curved Chromatic Ribbons on Edges)
  // =========================================================================
  if (slide.type === "genres-teaser") {
    stage.innerHTML = `
      <div class="wr-slide wr-s-genres-teaser">
        <div class="wr-edge-ribbon left" aria-hidden="true"></div>
        <div class="wr-edge-ribbon right" aria-hidden="true"></div>
        <div class="wr-kicker wr-anim-up" style="--d:40ms">TOP GENURI • ${data.totalGenresCount} DETECTATE</div>
        <h2 class="wr-h-xl wr-anim-up" style="--d:160ms">${esc(voice.pick("genresTeaser", data, rng))}</h2>
      </div>
    `;
    return;
  }

  // =========================================================================
  // SLIDE 9: INTERACTIVE — TOP 5 GENRES (`Tap to change tracks`)
  // =========================================================================
  if (slide.type === "top-genres-interactive") {
    const genres = data.topGenres.slice(0, 5);
    let activeIdx = 0;

    stage.innerHTML = `
      <div class="wr-slide wr-s-genres-list">
        <div class="wr-kicker wr-anim-up" style="--d:40ms">TOP 5 GENURI</div>
        <h2 class="wr-h-md wr-anim-up" style="--d:100ms">Tap to change tracks</h2>
        <div class="wr-genre-rows wr-anim-up" style="--d:180ms">
          ${genres
            .map(
              (g, idx) => `
            <button type="button" class="wr-genre-row ${idx === 0 ? "is-playing" : ""}" data-genre-idx="${idx}" style="--gcol:${esc(g.accentColor)}">
              <span class="wr-gr-num tnum">${g.rank}</span>
              <div class="wr-gr-main">
                <strong>${esc(g.name)}</strong>
                <span>${g.representativeTrack ? `${esc(g.representativeTrack.title)} · ${esc(g.representativeTrack.primaryArtist)}` : `${g.pct}% din top`}</span>
              </div>
              <span class="wr-gr-eq" aria-hidden="true"><i></i><i></i><i></i></span>
            </button>`
            )
            .join("")}
        </div>
        <p class="wr-subtle-note wr-anim-up" style="--d:320ms">${esc(voice.pick("genresHint", data, rng))}</p>
      </div>
    `;

    const selectGenre = (/** @type {number} */ idx) => {
      activeIdx = idx;
      const g = genres[idx];
      if (!g) return;
      stage.querySelectorAll("[data-genre-idx]").forEach((row, i) => {
        row.classList.toggle("is-playing", i === activeIdx);
      });
      if (ambient) ambient.setAccentOverride(g.accentColor);
      if (g.representativeTrack) audio.playTrack(g.representativeTrack);
    };

    stage.querySelectorAll("[data-genre-idx]").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        audio.playTap();
        selectGenre(Number(btn.getAttribute("data-genre-idx")));
        onInteractiveResolved();
      });
    });

    // Apply initial genre accent smoothly
    if (genres[0] && ambient) ambient.setAccentOverride(genres[0].accentColor);
    return;
  }

  // =========================================================================
  // SLIDE 10: TEASER 3D IRIDESCENT OBJECTS (Parallax Floating Set)
  // =========================================================================
  if (slide.type === "sound-status-teaser") {
    /** @type {Record<string, Array<"heart"|"dice"|"lock"|"bolt"|"star"|"vinyl"|"infinity"|"prism">>} */
    const sets = {
      "dice-vinyl": ["dice", "vinyl", "star", "bolt"],
      "heart-star": ["heart", "star", "prism", "vinyl"],
      "lock-bolt": ["lock", "bolt", "dice", "infinity"],
    };
    const objs = sets[config.object3DSet] || sets["dice-vinyl"];

    stage.innerHTML = `
      <div class="wr-slide wr-s-status-teaser">
        <div class="wr-3d-cluster" data-parallax-cluster>
          ${objs
            .map(
              (kind, i) =>
                `<div class="wr-3d-floater f${i}" style="--depth:${(i + 1) * 8}px">${renderIridescentObjectSvg(kind, `st_${i}`)}</div>`
            )
            .join("")}
        </div>
        <div class="wr-kicker wr-anim-up" style="--d:80ms">SOUND STATUS</div>
        <h2 class="wr-h-lg wr-anim-up" style="--d:180ms">${esc(voice.pick("statusTeaser", data, rng))}</h2>
      </div>
    `;

    const cluster = /** @type {HTMLElement | null} */ (stage.querySelector("[data-parallax-cluster]"));
    const onMove = (/** @type {PointerEvent} */ e) => {
      if (!cluster) return;
      const r = stage.getBoundingClientRect();
      const nx = (e.clientX - r.left) / Math.max(1, r.width) - 0.5;
      const ny = (e.clientY - r.top) / Math.max(1, r.height) - 0.5;
      cluster.style.setProperty("--px", `${(nx * 24).toFixed(1)}px`);
      cluster.style.setProperty("--py", `${(ny * 20).toFixed(1)}px`);
    };
    stage.addEventListener("pointermove", onMove);
    return () => stage.removeEventListener("pointermove", onMove);
  }

  // =========================================================================
  // SLIDE 11: REVEAL "SOUND STATUS" (Central 3D Object + Relationship Metaphor)
  // =========================================================================
  if (slide.type === "sound-status-reveal") {
    const st = data.soundStatus;
    stage.innerHTML = `
      <div class="wr-slide wr-s-status-reveal">
        <div class="wr-kicker wr-anim-up" style="--d:40ms">${esc(st.shortTag)}</div>
        <div class="wr-status-hero-obj wr-reveal-slot" data-slot="1">
          ${renderIridescentObjectSvg(st.emblem, "hero_st")}
        </div>
        <h2 class="wr-h-xl wr-reveal-slot" data-slot="1">${esc(st.title)}</h2>
        <p class="wr-lead wr-reveal-slot" data-slot="2">${esc(st.explanation)}</p>
        <div class="wr-metric-chip wr-reveal-slot" data-slot="2">${esc(st.metricsLine)}</div>
      </div>
    `;
    timeline.at(650, () => {
      stage.querySelectorAll('[data-slot="1"]').forEach((n) => n.classList.add("is-in"));
      audio.playReveal();
      onFlash();
    });
    timeline.at(1650, () => {
      stage.querySelectorAll('[data-slot="2"]').forEach((n) => n.classList.add("is-in"));
    });
    return;
  }

  // =========================================================================
  // SLIDE 12: TEASER TOP TRACKS
  // =========================================================================
  if (slide.type === "tracks-teaser") {
    stage.innerHTML = `
      <div class="wr-slide wr-s-teaser">
        <div class="wr-kicker wr-anim-up" style="--d:40ms">CAPITOLUL IV • TOP PIESE</div>
        <h2 class="wr-h-xl wr-anim-up" style="--d:160ms">${esc(voice.pick("tracksTeaser", data, rng))}</h2>
      </div>
    `;
    return;
  }

  // =========================================================================
  // SLIDE 13: MOSAIC ZOOM COUNTDOWN #3 -> #2
  // =========================================================================
  if (slide.type === "tracks-mosaic-countdown") {
    const tr3 = data.topTracks[2] || data.topTracks[0];
    const tr2 = data.topTracks[1] || data.topTracks[0];
    const mosaicCovers = data.topTracks
      .slice(0, 24)
      .map((t) => t.cover)
      .filter(Boolean);

    const renderSpot = (/** @type {TrackData | undefined} */ tr, /** @type {number} */ rankNum) => `
      <div class="wr-mosaic-spot">
        <span class="wr-rank-pill tnum">#${rankNum}</span>
        ${tr && tr.cover ? `<img class="wr-mosaic-hero-img" src="${esc(resolveImageSrc(tr.cover))}" alt="" />` : `<div class="wr-mosaic-hero-img wr-ph">#${rankNum}</div>`}
        <h3 class="wr-h-lg">${esc(tr ? tr.title : "Piesă")}</h3>
        <div class="wr-artist-sub">${esc(tr ? tr.artist : "")}</div>
        <div class="wr-witty-tag">${esc(tr ? tr.wittyTag : "")}</div>
      </div>`;

    stage.innerHTML = `
      <div class="wr-slide wr-s-mosaic">
        <div class="wr-mosaic-wall" data-mosaic-wall aria-hidden="true">
          ${mosaicCovers.map((u) => `<img src="${esc(resolveImageSrc(u))}" alt="" />`).join("")}
        </div>
        <div class="wr-mosaic-fg" data-mosaic-fg>
          ${renderSpot(tr3, 3)}
        </div>
      </div>
    `;
    timeline.at(450, () => {
      stage.querySelector("[data-mosaic-wall]")?.classList.add("is-zoomed");
      audio.playReveal();
    });
    timeline.at(7800, () => {
      const fg = stage.querySelector("[data-mosaic-fg]");
      if (fg) fg.innerHTML = renderSpot(tr2, 2);
      if (tr2) audio.playTrack(tr2);
      audio.playReveal();
      onFlash();
    });
    return;
  }

  // =========================================================================
  // SLIDE 14: PROCEDURAL MINI-GAME (Guess Track #1 / Older Track / True or False)
  // =========================================================================
  if (slide.type === "tracks-minigame") {
    const variant = config.miniGameVariant;
    let answered = false;

    /**
     * @param {boolean} isCorrect
     * @param {string} proof
     */
    const finishGame = (isCorrect, proof) => {
      if (isCorrect) {
        audio.playWin();
        onFlash();
      } else {
        audio.playWrong();
      }
      const fb = stage.querySelector("[data-mg-fb]");
      if (fb) {
        fb.innerHTML = `
          <div class="wr-fb-card ${isCorrect ? "is-win" : "is-miss"}">
            <strong>${isCorrect ? "✓ CORECT!" : "✕ APROAPE!"}</strong>
            <p>${esc(voice.pick(isCorrect ? "gameWin" : "gameLose", data, rng))}</p>
            <span>${proof}</span>
          </div>`;
      }
      onInteractiveResolved();
      timeline.at(2100, () => onNextSlide());
    };

    if (variant === "older-track" && data.miniGames["older-track"].available) {
      const { trackA, trackB } = data.miniGames["older-track"];
      const flip = rng() > 0.5;
      const left = flip ? trackB : trackA;
      const right = flip ? trackA : trackB;
      const olderSide = left && right && (left.releaseYear || 9999) < (right.releaseYear || 9999) ? "L" : "R";

      stage.innerHTML = `
        <div class="wr-slide wr-s-game">
          <div class="wr-kicker">MINI-JOC • DUEL CRONOLOGIC</div>
          <h2 class="wr-h-md">Care piesă din topul tău e mai veche?</h2>
          <div class="wr-duel-grid">
            ${[
              { k: "L", tr: left },
              { k: "R", tr: right },
            ]
              .map(
                ({ k, tr }) => `
              <button type="button" class="wr-duel-card" data-duel="${k}">
                ${tr && tr.cover ? `<img src="${esc(resolveImageSrc(tr.cover))}" alt="" />` : `<div class="wr-ph">♪</div>`}
                <span class="wr-duel-yr tnum" data-yr="${k}">????</span>
                <strong>${esc(tr?.title || "")}</strong>
                <em>${esc(tr?.primaryArtist || "")}</em>
              </button>`
              )
              .join("")}
          </div>
          <div class="wr-guess-feedback" data-mg-fb></div>
        </div>
      `;
      stage.querySelectorAll("[data-duel]").forEach((btn) => {
        btn.addEventListener("click", (e) => {
          e.stopPropagation();
          if (answered || !left || !right) return;
          answered = true;
          const k = btn.getAttribute("data-duel");
          const ok = k === olderSide;
          const yl = stage.querySelector('[data-yr="L"]');
          const yr = stage.querySelector('[data-yr="R"]');
          if (yl) yl.textContent = String(left.releaseYear || "—");
          if (yr) yr.textContent = String(right.releaseYear || "—");
          stage.querySelectorAll("[data-duel]").forEach((b) => {
            b.setAttribute("disabled", "true");
            if (b.getAttribute("data-duel") === olderSide) b.classList.add("is-correct");
            else if (b === btn && !ok) b.classList.add("is-wrong");
          });
          finishGame(ok, `${esc(olderSide === "L" ? left.title : right.title)} (${olderSide === "L" ? left.releaseYear : right.releaseYear})`);
        });
      });
      return;
    }

    if (variant === "true-or-false" && data.miniGames["true-or-false"].statements.length) {
      const stmts = data.miniGames["true-or-false"].statements;
      const chosen = stmts[Math.floor(rng() * stmts.length) % stmts.length];
      stage.innerHTML = `
        <div class="wr-slide wr-s-game">
          <div class="wr-kicker">MINI-JOC • ADEVĂRAT SAU FALS?</div>
          <div class="wr-tf-quote">«${esc(chosen.statement)}»</div>
          <div class="wr-tf-row">
            <button type="button" class="wr-pill-choice" data-tf="true"><strong>ADEVĂRAT</strong></button>
            <button type="button" class="wr-pill-choice" data-tf="false"><strong>FALS</strong></button>
          </div>
          <div class="wr-guess-feedback" data-mg-fb></div>
        </div>
      `;
      stage.querySelectorAll("[data-tf]").forEach((btn) => {
        btn.addEventListener("click", (e) => {
          e.stopPropagation();
          if (answered) return;
          answered = true;
          const pickB = btn.getAttribute("data-tf") === "true";
          const ok = pickB === chosen.answer;
          stage.querySelectorAll("[data-tf]").forEach((b) => {
            b.setAttribute("disabled", "true");
            if ((b.getAttribute("data-tf") === "true") === chosen.answer) b.classList.add("is-correct");
            else if (b === btn && !ok) b.classList.add("is-wrong");
          });
          finishGame(ok, esc(chosen.proof));
        });
      });
      return;
    }

    // Default: Guess Track #1 from 4 choices
    const pool = data.topTracks.slice(0, 10);
    const correct = pool[0];
    const choices = shuffle([correct, ...shuffle(pool.slice(1), rng).slice(0, 3)].filter(Boolean), rng);
    stage.innerHTML = `
      <div class="wr-slide wr-s-game">
        <div class="wr-kicker">MINI-JOC • ÎNAINTE DE #1</div>
        <h2 class="wr-h-md">Care e Piesa ta #1?</h2>
        <div class="wr-opt-list">
          ${choices
            .map(
              (tr, i) => `
            <button type="button" class="wr-opt-btn" data-opt="${esc(tr.id)}">
              <span class="tnum">${String.fromCharCode(65 + i)}</span>
              <div><strong>${esc(tr.title)}</strong><em>${esc(tr.primaryArtist)}</em></div>
            </button>`
            )
            .join("")}
        </div>
        <div class="wr-guess-feedback" data-mg-fb></div>
      </div>
    `;
    stage.querySelectorAll("[data-opt]").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        if (answered || !correct) return;
        answered = true;
        const ok = btn.getAttribute("data-opt") === correct.id;
        stage.querySelectorAll("[data-opt]").forEach((b) => {
          b.setAttribute("disabled", "true");
          if (b.getAttribute("data-opt") === correct.id) b.classList.add("is-correct");
          else if (b === btn && !ok) b.classList.add("is-wrong");
        });
        finishGame(ok, `Piesa ta #1 este «${esc(correct.title)}» — ${esc(correct.primaryArtist)}`);
      });
    });
    return;
  }

  // =========================================================================
  // SLIDE 15: GRAND REVEAL — TRACK #1 (Explosive Mosaic Convergence + Halo)
  // =========================================================================
  if (slide.type === "track-1-reveal") {
    const tr = data.topTracks[0];
    const mosaicCovers = data.topTracks.slice(0, 24).map((t) => t.cover).filter(Boolean);
    stage.innerHTML = `
      <div class="wr-slide wr-s-track1">
        <div class="wr-mosaic-wall is-converging" aria-hidden="true">
          ${mosaicCovers.map((u) => `<img src="${esc(resolveImageSrc(u))}" alt="" />`).join("")}
        </div>
        <div class="wr-track1-stage">
          <div class="wr-kicker wr-anim-up" style="--d:40ms">PIESA TA #1 • ${esc(data.periodShort.toUpperCase())}</div>
          <div class="wr-t1-halo-wrap wr-reveal-slot" data-slot="1">
            <div class="wr-t1-halo"></div>
            ${tr && tr.cover ? `<img class="wr-t1-cover" src="${esc(resolveImageSrc(tr.cover))}" alt="" />` : `<div class="wr-t1-cover wr-ph">#1</div>`}
          </div>
          <h2 class="wr-h-xl wr-reveal-slot" data-slot="1">${esc(tr ? tr.title : "Piesa #1")}</h2>
          <div class="wr-artist-sub wr-reveal-slot" data-slot="2">${esc(tr ? tr.artist : "")}${tr && tr.releaseYear ? ` • ${tr.releaseYear}` : ""}</div>
          <p class="wr-lead wr-reveal-slot" data-slot="2">${esc(voice.pick("track1Banner", data, rng))}</p>
        </div>
      </div>
    `;
    timeline.at(520, () => {
      stage.querySelectorAll('[data-slot="1"]').forEach((n) => n.classList.add("is-in"));
      audio.playReveal();
      onFlash();
    });
    timeline.at(1400, () => {
      stage.querySelectorAll('[data-slot="2"]').forEach((n) => n.classList.add("is-in"));
    });
    return;
  }

  // =========================================================================
  // SLIDE 16: COMPLETE TOP 5 TRACKS (Tap-to-preview + TOP 20 Pill)
  // =========================================================================
  const top5 = data.topTracks.slice(0, 5);
  stage.innerHTML = `
    <div class="wr-slide wr-s-top5">
      <div class="wr-kicker wr-anim-up" style="--d:40ms">TOP 5 PIESE • TAP PENTRU PREVIEW</div>
      <h2 class="wr-h-md wr-anim-up" style="--d:100ms">Imnurile tale din ${esc(data.periodShort)}</h2>
      <div class="wr-rank-stack wr-style-v${config.listStyleVariant}">
        ${top5
          .map(
            (t, idx) => `
          <button type="button" class="wr-rank-item ${idx === 0 ? "is-first" : ""} wr-anim-up" style="--d:${160 + idx * 80}ms" data-play-track="${idx}">
            <span class="wr-ri-num tnum">${t.rank}</span>
            ${t.cover ? `<img class="wr-ri-img" src="${esc(resolveImageSrc(t.cover))}" alt="" />` : `<div class="wr-ri-img wr-ph">♪</div>`}
            <div class="wr-ri-txt">
              <strong>${esc(t.title)}</strong>
              <span>${esc(t.artist)}</span>
            </div>
            <span class="wr-ri-play">▶</span>
          </button>`
          )
          .join("")}
      </div>
    </div>
  `;
  stage.querySelectorAll("[data-play-track]").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      const tr = top5[Number(btn.getAttribute("data-play-track"))];
      if (!tr) return;
      audio.playTap();
      audio.playTrack(tr);
      stage.querySelectorAll("[data-play-track]").forEach((b) => b.classList.remove("is-playing"));
      btn.classList.add("is-playing");
    });
  });
}
