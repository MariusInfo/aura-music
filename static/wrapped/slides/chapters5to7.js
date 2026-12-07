// @ts-check
/**
 * Chapters V – VII Slide Renderers (Slides 17–26)
 *  Ch. V:   Top Playlists Collage, INTERACTIVE "Dig Through Your Crate" (Top 5 Albums),
 *           Top 5 Albums Collage (+ TOP 20)
 *  Ch. VI:  Airplane Window Teaser, INTERACTIVE 360° "Your Listening Place" (Drag/Pan/Tilt)
 *  Ch. VII: Sealed Foil Pack Teaser, INTERACTIVE HOLOGRAPHIC TRADING CARD PACK (#5 -> #1,
 *           Rip Seal + 3D Tilt + Tap to Flip + Swipe Next + #1 Hero 3D Spin & Sparkles),
 *           Top 5 Artists Bubble Collage (+ TOP 20), Sonic Twin & Deep Cut,
 *           Warp-Speed Outro & Final Shareable 9:16 Poster!
 */

import { esc, attach3DTilt } from "./utils.js";
import { resolveImageSrc } from "../engine/spotifyAnalytics.js";
import { createRng } from "../engine/runGenerator.js";
import { ListeningPlaceRenderer } from "../scenes/listeningPlaceCanvas.js";
import { VISUAL_PRESETS } from "../themes/visualPresets.js";

/** @typedef {import("../types.d.ts").SlideSpec} SlideSpec */
/** @typedef {import("../types.d.ts").WrappedData} WrappedData */
/** @typedef {import("../types.d.ts").WrappedRunConfig} WrappedRunConfig */
/** @typedef {import("../types.d.ts").VisualPresetId} VisualPresetId */

/**
 * Render a Chapter V–VII slide into `stage`. Returns an optional cleanup function.
 * @param {object} ctx
 * @param {HTMLElement} ctx.stage
 * @param {SlideSpec} ctx.slide
 * @param {WrappedData} ctx.data
 * @param {WrappedRunConfig} ctx.config
 * @param {import("../audio/audioController.js").WrappedAudioController} ctx.audio
 * @param {ReturnType<import("./utils.js").createSlideTimeline>} ctx.timeline
 * @param {() => void} ctx.onNextSlide
 * @param {() => void} ctx.onPrevSlide
 * @param {() => void} ctx.onFlash
 * @param {() => void} ctx.onInteractiveResolved
 * @param {(presetId: VisualPresetId) => void} ctx.onSwitchPreset
 * @param {() => void} ctx.onDownloadFinalePng
 * @param {() => Promise<void>} ctx.onSavePlaylist
 * @param {() => void} ctx.onRemixNewEdition
 * @returns {(() => void) | void}
 */
export function renderChapter5To7Slide(ctx) {
  const {
    stage,
    slide,
    data,
    config,
    audio,
    timeline,
    onNextSlide,
    onPrevSlide,
    onFlash,
    onInteractiveResolved,
    onSwitchPreset,
    onDownloadFinalePng,
    onSavePlaylist,
    onRemixNewEdition,
  } = ctx;

  const rng = createRng(slide.seedSlice);
  const voice = config.narrator;

  // =========================================================================
  // SLIDE 17: TOP PLAYLISTS COLLAGE (`Tap to explore`)
  // =========================================================================
  if (slide.type === "top-playlists") {
    const pls = data.topPlaylists.slice(0, 5);
    let activeIdx = 0;

    stage.innerHTML = `
      <div class="wr-slide wr-s-playlists">
        <div class="wr-kicker wr-anim-up" style="--d:40ms">PLAYLIST-URILE TALE • TAP TO EXPLORE</div>
        <h2 class="wr-h-md wr-anim-up" style="--d:100ms">Lumea ta organizată pe stări</h2>

        <div class="wr-pl-collage wr-anim-up" style="--d:180ms" data-pl-collage>
          ${pls
            .map(
              (pl, i) => `
            <div class="wr-pl-card ${i === 0 ? "is-front" : ""}" data-pl-card="${i}" style="--i:${i}">
              ${pl.cover ? `<img src="${esc(resolveImageSrc(pl.cover))}" alt="" />` : `<div class="wr-ph">♫</div>`}
              <span class="wr-pl-cnt tnum">${pl.totalTracks} piese</span>
            </div>`
            )
            .join("")}
        </div>

        <div class="wr-pl-list wr-anim-up" style="--d:260ms">
          ${pls
            .map(
              (pl, i) => `
            <button type="button" class="wr-pl-row ${i === 0 ? "is-active" : ""}" data-pl-pick="${i}">
              <span class="tnum">${i + 1}</span>
              <strong>${esc(pl.name)}</strong>
              <em class="tnum">${pl.totalTracks}</em>
            </button>`
            )
            .join("")}
        </div>
        <p class="wr-subtle-note">${esc(voice.pick("playlistsTeaser", data, rng))}</p>
      </div>
    `;

    const focusPl = (/** @type {number} */ idx) => {
      activeIdx = idx;
      stage.querySelectorAll("[data-pl-card]").forEach((card) => {
        const i = Number(card.getAttribute("data-pl-card"));
        const rel = ((i - activeIdx) + pls.length) % pls.length;
        card.classList.toggle("is-front", rel === 0);
        (/** @type {HTMLElement} */ (card)).style.setProperty("--rel", String(rel));
      });
      stage.querySelectorAll("[data-pl-pick]").forEach((row, i) => {
        row.classList.toggle("is-active", i === activeIdx);
      });
    };
    focusPl(0);

    stage.querySelectorAll("[data-pl-pick]").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        audio.playTap();
        focusPl(Number(btn.getAttribute("data-pl-pick")));
        onInteractiveResolved();
      });
    });
    stage.querySelector("[data-pl-collage]")?.addEventListener("click", (e) => {
      e.stopPropagation();
      audio.playTap();
      focusPl((activeIdx + 1) % Math.max(1, pls.length));
      onInteractiveResolved();
    });
    return;
  }

  // =========================================================================
  // SLIDE 18: INTERACTIVE — "DIG THROUGH YOUR CRATE" (Top 5 Albums #5 -> #1)
  // =========================================================================
  if (slide.type === "album-crate-dig") {
    // Order from #5 down to #1 so user digs through the crate to uncover Album #1!
    const crate = data.topAlbums.slice(0, 5).reverse();
    let cursor = 0; // 0 = #5 ... crate.length - 1 = #1
    let dragStartX = 0;

    stage.innerHTML = `
      <div class="wr-slide wr-s-crate">
        <div class="wr-kicker wr-anim-up" style="--d:30ms">DIG THROUGH YOUR CRATE</div>
        <h2 class="wr-h-md wr-anim-up" style="--d:90ms">${esc(voice.pick("crateTeaser", data, rng))}</h2>

        <div class="wr-crate-stage" data-crate-stage data-horizontal-zone>
          ${crate
            .map(
              (al, idx) => `
            <div class="wr-crate-record" data-crate-i="${idx}">
              <div class="wr-crate-vinyl"></div>
              <div class="wr-crate-sleeve">
                ${al.cover ? `<img src="${esc(resolveImageSrc(al.cover))}" alt="" />` : `<div class="wr-ph">LP</div>`}
                <span class="wr-crate-rank tnum">#${al.rank}</span>
              </div>
            </div>`
            )
            .join("")}
        </div>

        <div class="wr-crate-info" data-crate-info></div>

        <div class="wr-crate-ctrls">
          <button type="button" class="wr-ghost-btn" data-crate-next>Răsfoiește discul următor →</button>
        </div>
      </div>
    `;

    const renderCrateState = () => {
      const cur = crate[cursor];
      const isTop1 = cursor === crate.length - 1;
      stage.querySelectorAll("[data-crate-i]").forEach((node) => {
        const i = Number(node.getAttribute("data-crate-i"));
        const el = /** @type {HTMLElement} */ (node);
        const diff = i - cursor; // <0 swiped away, 0 active front, >0 stacked behind
        el.classList.toggle("is-swiped", diff < 0);
        el.classList.toggle("is-front", diff === 0);
        el.classList.toggle("is-champion", diff === 0 && isTop1);
        el.style.setProperty("--depth", String(Math.max(0, diff)));
      });

      const info = stage.querySelector("[data-crate-info]");
      if (info && cur) {
        info.innerHTML = `
          <div class="wr-crate-tag">${esc(cur.crateTag)}</div>
          <strong class="wr-crate-title">${esc(cur.name)}</strong>
          <span class="wr-crate-sub">${esc(cur.artist)}${cur.releaseYear ? ` • ${cur.releaseYear}` : ""}</span>
        `;
      }
      const btn = stage.querySelector("[data-crate-next]");
      if (btn) {
        btn.textContent = isTop1
          ? "✓ Albumul #1 găsit! Continuă ↓"
          : `Scoate următorul disc (${cursor + 1}/${crate.length}) →`;
      }
      if (cur && cur.tracks[0]) {
        audio.playTrack(cur.tracks[0]);
      }
    };

    const advanceCrate = () => {
      if (cursor >= crate.length - 1) {
        onInteractiveResolved();
        onNextSlide();
        return;
      }
      cursor++;
      audio.playCrateSwipe();
      renderCrateState();
      if (cursor === crate.length - 1) {
        audio.playReveal();
        onFlash();
        onInteractiveResolved();
      }
    };

    renderCrateState();

    const crateStage = stage.querySelector("[data-crate-stage]");
    if (crateStage) {
      crateStage.addEventListener("pointerdown", (e) => {
        e.stopPropagation();
        dragStartX = (/** @type {PointerEvent} */ (e)).clientX;
      });
      crateStage.addEventListener("pointerup", (e) => {
        e.stopPropagation();
        const dx = (/** @type {PointerEvent} */ (e)).clientX - dragStartX;
        if (Math.abs(dx) >= 28 || Math.abs(dx) < 12) {
          advanceCrate();
        }
      });
    }
    stage.querySelector("[data-crate-next]")?.addEventListener("click", (e) => {
      e.stopPropagation();
      advanceCrate();
    });
    return;
  }

  // =========================================================================
  // SLIDE 19: TOP 5 ALBUMS FAN COLLAGE + TOP 20 PILL
  // =========================================================================
  if (slide.type === "top-5-albums") {
    const albs = data.topAlbums.slice(0, 5);
    stage.innerHTML = `
      <div class="wr-slide wr-s-albums5">
        <div class="wr-kicker wr-anim-up" style="--d:40ms">TOP 5 ALBUME</div>
        <h2 class="wr-h-md wr-anim-up" style="--d:100ms">Discurile tale de bază</h2>
        <div class="wr-album-fan wr-anim-up" style="--d:180ms">
          ${albs
            .map(
              (a, i) => `
            <div class="wr-fan-card f${i}">
              ${a.cover ? `<img src="${esc(resolveImageSrc(a.cover))}" alt="" />` : `<div class="wr-ph">LP</div>`}
            </div>`
            )
            .join("")}
        </div>
        <div class="wr-rank-stack compact">
          ${albs
            .map(
              (a, idx) => `
            <div class="wr-rank-item ${idx === 0 ? "is-first" : ""} wr-anim-up" style="--d:${240 + idx * 70}ms">
              <span class="wr-ri-num tnum">${a.rank}</span>
              <div class="wr-ri-txt">
                <strong>${esc(a.name)}</strong>
                <span>${esc(a.artist)} • ${a.trackCount} ${a.trackCount === 1 ? "piesă" : "piese"}</span>
              </div>
              ${a.releaseYear ? `<em class="wr-ri-yr tnum">${a.releaseYear}</em>` : ""}
            </div>`
            )
            .join("")}
        </div>
      </div>
    `;
    return;
  }

  // =========================================================================
  // SLIDE 20: TEASER "FEREASTRĂ DE AVION" (Thermal Oval Porthole)
  // =========================================================================
  if (slide.type === "airplane-window-teaser") {
    stage.innerHTML = `
      <div class="wr-slide wr-s-airplane">
        <div class="wr-porthole-frame wr-anim-up" style="--d:60ms">
          <div class="wr-porthole-sky">
            <div class="wr-porthole-clouds"></div>
            <div class="wr-porthole-sun"></div>
          </div>
          <div class="wr-porthole-ring"></div>
        </div>
        <div class="wr-kicker wr-anim-up" style="--d:180ms">DESTINAȚIA TA SONORĂ</div>
        <h2 class="wr-h-md wr-anim-up" style="--d:260ms">${esc(voice.pick("airplaneTeaser", data, rng))}</h2>
      </div>
    `;
    return;
  }

  // =========================================================================
  // SLIDE 21: INTERACTIVE — "YOUR LISTENING PLACE" (360° Panoramic Drag/Tilt!)
  // =========================================================================
  if (slide.type === "listening-place-360") {
    const lp = data.listeningPlace;
    const floatTracks = lp.floatingTracks.slice(0, 5);
    const positions = [
      { baseOffset: -0.78, top: 22 },
      { baseOffset: -0.36, top: 38 },
      { baseOffset: 0.04, top: 25 },
      { baseOffset: 0.44, top: 41 },
      { baseOffset: 0.82, top: 27 },
    ];

    stage.innerHTML = `
      <div class="wr-slide wr-s-place360" data-horizontal-zone>
        <canvas class="wr-place-canvas" data-place-canvas></canvas>
        <div class="wr-place-cards-layer" data-place-cards>
          ${floatTracks
            .map((tr, i) => {
              const pos = positions[i] || { baseOffset: 0, top: 30 };
              return `
              <button type="button" class="wr-float-track-card" data-ft-idx="${i}" data-base-off="${pos.baseOffset}" style="top:${pos.top}%">
                ${tr.cover ? `<img src="${esc(resolveImageSrc(tr.cover))}" alt="" />` : `<div class="wr-ph">♪</div>`}
                <div>
                  <strong>${esc(tr.title)}</strong>
                  <span>${esc(tr.primaryArtist)}</span>
                </div>
              </button>`;
            })
            .join("")}
        </div>
        <div class="wr-place-hud">
          <div class="wr-look-pill">← Look around →</div>
          <div class="wr-kicker">YOUR LISTENING PLACE</div>
          <h2 class="wr-h-md">${esc(lp.locationLabel)}</h2>
          <p class="wr-subtle-note">${esc(lp.atmosphereNote)}</p>
        </div>
      </div>
    `;

    const cv = /** @type {HTMLCanvasElement | null} */ (stage.querySelector("[data-place-canvas]"));
    const renderer = cv ? new ListeningPlaceRenderer(cv, lp.sceneId, config.sceneTintHue) : null;
    if (renderer) renderer.start();

    let yaw = 0;
    let dragging = false;
    let lastX = 0;

    const updateFloatPositions = (/** @type {number} */ currentYaw) => {
      if (renderer) renderer.setTargetYaw(currentYaw);
      stage.querySelectorAll("[data-ft-idx]").forEach((node) => {
        const el = /** @type {HTMLElement} */ (node);
        const baseOff = Number(el.getAttribute("data-base-off") || 0);
        const rel = baseOff - currentYaw * 0.92;
        const xPct = 50 + rel * 76;
        const scale = Math.max(0.74, 1 - Math.abs(rel) * 0.24);
        const opacity = Math.max(0.22, 1 - Math.abs(rel) * 0.65);
        el.style.left = `${xPct.toFixed(1)}%`;
        el.style.transform = `translate(-50%, 0) scale(${scale.toFixed(3)})`;
        el.style.opacity = opacity.toFixed(2);
        el.style.zIndex = String(Math.round(20 - Math.abs(rel) * 10));
      });
    };
    updateFloatPositions(0);

    const placeRoot = stage.querySelector(".wr-s-place360");
    const onDown = (/** @type {Event} */ e) => {
      const pe = /** @type {PointerEvent} */ (e);
      if (pe.target instanceof Element && pe.target.closest("button")) return;
      dragging = true;
      lastX = pe.clientX;
      e.stopPropagation();
    };
    const onMove = (/** @type {Event} */ e) => {
      const pe = /** @type {PointerEvent} */ (e);
      if (dragging) {
        e.stopPropagation();
        const dx = pe.clientX - lastX;
        lastX = pe.clientX;
        yaw = Math.max(-1, Math.min(1, yaw - dx / 200));
        updateFloatPositions(yaw);
        onInteractiveResolved();
      } else if (pe.pointerType === "mouse") {
        // Gentle mouse tilt parallax even without holding drag!
        const r = stage.getBoundingClientRect();
        const nx = ((pe.clientX - r.left) / Math.max(1, r.width) - 0.5) * 1.1;
        updateFloatPositions(Math.max(-1, Math.min(1, yaw * 0.5 + nx * 0.5)));
      }
    };
    const onUp = () => {
      dragging = false;
    };

    placeRoot?.addEventListener("pointerdown", onDown);
    placeRoot?.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);

    stage.querySelectorAll("[data-ft-idx]").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        const tr = floatTracks[Number(btn.getAttribute("data-ft-idx"))];
        if (!tr) return;
        audio.playTap();
        audio.playTrack(tr);
        onInteractiveResolved();
      });
    });

    return () => {
      if (renderer) renderer.stop();
      window.removeEventListener("pointerup", onUp);
    };
  }

  // =========================================================================
  // SLIDE 22: TEASER ARTIȘTI — SEALED FOIL PACK PEEKING FROM BOTTOM
  // =========================================================================
  if (slide.type === "artists-pack-teaser") {
    stage.innerHTML = `
      <div class="wr-slide wr-s-pack-teaser">
        <div class="wr-kicker wr-anim-up" style="--d:40ms">CAPITOLUL VII • TOP 5 ARTIȘTI</div>
        <h2 class="wr-h-xl wr-anim-up" style="--d:140ms">${esc(voice.pick("packTeaser", data, rng))}</h2>
        <button type="button" class="wr-pack-peek wr-foil-${esc(config.foilPattern)} wr-anim-up" style="--d:260ms" data-peek-open>
          <div class="wr-pack-crimp"></div>
          <div class="wr-pack-peek-lbl">TRADING CARD PACK #1–5 • GLISEAZĂ ÎN SUS ↑</div>
        </button>
      </div>
    `;
    stage.querySelector("[data-peek-open]")?.addEventListener("click", (e) => {
      e.stopPropagation();
      audio.playTap();
      onNextSlide();
    });
    return;
  }

  // =========================================================================
  // SLIDE 23: INTERACTIVE — HOLOGRAPHIC TRADING CARD PACK (#5 -> #1!)
  //   1. Sealed foil pack with pointer-reactive shimmer + tear-strip drag/tap
  //   2. Rip-open split animation + foil tear SFX
  //   3. Stack of 5 collectible 3D-tilting holographic cards (#5 -> #1)
  //   4. Tap to Flip (180° Y-axis!) revealing Card Back (top track, genre, power/1000)
  //   5. Swipe right for next -> Card #1 dramatic slow 3D spin + screen sparkles!
  // =========================================================================
  if (slide.type === "trading-card-pack") {
    const cards = data.topArtists.slice(0, 5).reverse(); // #5, #4, #3, #2, #1
    let packOpened = false;
    let cardIdx = 0;
    let isFlipped = false;
    let swipeStartX = 0;

    const renderSealedPack = () => {
      stage.innerHTML = `
        <div class="wr-slide wr-s-pack" data-horizontal-zone>
          <div class="wr-kicker wr-anim-up" style="--d:40ms">DESIGILEAZĂ PACHETUL</div>
          <div class="wr-foil-pack wr-foil-${esc(config.foilPattern)} wr-tilt-3d" data-sealed-pack>
            <div class="wr-foil-glare"></div>
            <div class="wr-pack-top-flap" data-tear-flap>
              <div class="wr-pack-crimp"></div>
              <div class="wr-tear-line">✂ TRAGE SAU APASĂ PENTRU A RUPE SIGILIUL</div>
            </div>
            <div class="wr-pack-body">
              <div class="wr-pack-brand">AURA × SPOTIFY</div>
              <h3 class="wr-pack-title">Your Top 5 Artists</h3>
              <div class="wr-pack-sub tnum">TRADING CARD PACK #1–5</div>
              <div class="wr-pack-ed tnum">EDITION #${config.editionNumber} • FOIL HOLO</div>
            </div>
            <div class="wr-pack-crimp bottom"></div>
          </div>
          <button type="button" class="wr-cta-main" data-rip-btn>✦ Rupe sigiliul și deschide</button>
        </div>
      `;

      const packEl = /** @type {HTMLElement | null} */ (stage.querySelector("[data-sealed-pack]"));
      attach3DTilt(packEl, 18);

      const triggerRip = () => {
        if (packOpened) return;
        packOpened = true;
        audio.playPackRip();
        packEl?.classList.add("is-ripping");
        onFlash();
        setTimeout(() => renderCardDeck(), 640);
      };

      let tearStartX = 0;
      packEl?.addEventListener("pointerdown", (e) => {
        e.stopPropagation();
        tearStartX = e.clientX;
      });
      packEl?.addEventListener("pointerup", (e) => {
        e.stopPropagation();
        if (Math.abs(e.clientX - tearStartX) >= 22 || Math.abs(e.clientX - tearStartX) < 12) {
          triggerRip();
        }
      });
      stage.querySelector("[data-rip-btn]")?.addEventListener("click", (e) => {
        e.stopPropagation();
        triggerRip();
      });
    };

    const renderCardDeck = () => {
      const ar = cards[cardIdx];
      if (!ar) return;
      const isHero1 = cardIdx === cards.length - 1;
      isFlipped = false;

      if (ar.topTrack) audio.playTrack(ar.topTrack);
      if (isHero1) {
        audio.playReveal();
        onFlash();
        onInteractiveResolved();
      }

      const sparklesHtml = isHero1
        ? `<div class="wr-sparkles" aria-hidden="true">${Array.from({ length: 18 }, (_, i) => `<span style="--sx:${(i * 37) % 94 + 3}%;--sy:${(i * 53) % 86 + 6}%;--sd:${(i % 6) * 220}ms">✦</span>`).join("")}</div>`
        : "";

      stage.innerHTML = `
        <div class="wr-slide wr-s-tcard" data-horizontal-zone>
          ${sparklesHtml}
          <div class="wr-kicker">${isHero1 ? "★ ARTISTUL TĂU #1 ★" : `TRADING CARD • #${ar.rank} DIN 5`}</div>

          <div class="wr-tcard-scene ${isHero1 ? "is-hero1-spin" : ""}" data-tcard-scene>
            <div class="wr-tcard-flipper" data-tcard-flipper>
              <!-- FRONT OF HOLOGRAPHIC CARD -->
              <div class="wr-tcard-face wr-tcard-front wr-foil-${esc(config.foilPattern)} wr-tilt-3d" data-tcard-front>
                <div class="wr-foil-glare"></div>
                <div class="wr-tc-rail">WRAPPED</div>
                <div class="wr-tc-head">
                  <span class="wr-tc-rank tnum">#${ar.rank}</span>
                  <span class="wr-tc-power tnum">PWR ${ar.listeningPower}/1000</span>
                </div>
                <div class="wr-tc-ava-ring">
                  ${ar.avatar ? `<img src="${esc(resolveImageSrc(ar.avatar))}" alt="" />` : `<div class="wr-ph">#${ar.rank}</div>`}
                </div>
                <h3 class="wr-tc-name">${esc(ar.name)}</h3>
                <div class="wr-tc-genre">${esc(ar.primaryGenre)}</div>
                <div class="wr-tc-pills">
                  <span class="tnum">POP ${ar.popularity}/100</span>
                  <span class="tnum">${ar.topTracksCount || 1} ÎN TOP 50</span>
                </div>
                <div class="wr-tc-hint">Tap to flip ↻</div>
              </div>

              <!-- BACK OF HOLOGRAPHIC CARD -->
              <div class="wr-tcard-face wr-tcard-back wr-foil-${esc(config.foilPattern)}">
                <div class="wr-tc-rail">STATS</div>
                <div class="wr-tc-head">
                  <span class="wr-tc-rank tnum">#${ar.rank} BACK</span>
                  <span class="wr-tc-power tnum">${esc(ar.primaryGenre.toUpperCase())}</span>
                </div>
                <div class="wr-tcb-track">
                  <span class="wr-tcb-lbl">CEA MAI ASCULTATĂ PIESĂ A LOR</span>
                  <div class="wr-tcb-trow">
                    ${ar.topTrack && ar.topTrack.cover ? `<img src="${esc(resolveImageSrc(ar.topTrack.cover))}" alt="" />` : `<div class="wr-ph">♪</div>`}
                    <div>
                      <strong>${esc(ar.topTrack ? ar.topTrack.title : "Top Catalog")}</strong>
                      <em>${ar.topTrack ? `Locul #${ar.topTrack.rank} în Top` : esc(ar.name)}</em>
                    </div>
                  </div>
                </div>
                <div class="wr-tcb-grid">
                  <div><strong class="tnum">${ar.listeningPower}</strong><span>Listening Power /1000</span></div>
                  <div><strong class="tnum">${ar.popularity}/100</strong><span>Popularitate Globală</span></div>
                  <div><strong class="tnum">${ar.topTracksCount || 1}</strong><span>Piese în Top 50</span></div>
                  <div><strong>${esc(ar.primaryGenre)}</strong><span>Gen Principal</span></div>
                </div>
                <div class="wr-tc-hint">Tap to flip back ↻</div>
              </div>
            </div>
          </div>

          <div class="wr-tc-actions">
            <button type="button" class="wr-ghost-btn" data-tc-flip>↻ Tap to flip</button>
            <button type="button" class="wr-cta-main" data-tc-next>
              ${isHero1 ? "Vezi Top 5 Artiști ↓" : `Swipe right for #${cards[cardIdx + 1]?.rank || 1} →`}
            </button>
          </div>
          <div class="wr-tc-dots">
            ${cards.map((c, i) => `<span class="${i === cardIdx ? "is-on" : i < cardIdx ? "is-done" : ""}">#${c.rank}</span>`).join("")}
          </div>
        </div>
      `;

      const flipper = stage.querySelector("[data-tcard-flipper]");
      const frontFace = /** @type {HTMLElement | null} */ (stage.querySelector("[data-tcard-front]"));
      attach3DTilt(frontFace, 16);

      const toggleFlip = () => {
        isFlipped = !isFlipped;
        audio.playCardFlip();
        flipper?.classList.toggle("is-flipped", isFlipped);
      };

      const nextCard = () => {
        if (cardIdx < cards.length - 1) {
          cardIdx++;
          audio.playCrateSwipe();
          renderCardDeck();
        } else {
          onInteractiveResolved();
          onNextSlide();
        }
      };

      const sceneEl = stage.querySelector("[data-tcard-scene]");
      sceneEl?.addEventListener("pointerdown", (e) => {
        e.stopPropagation();
        swipeStartX = (/** @type {PointerEvent} */ (e)).clientX;
      });
      sceneEl?.addEventListener("pointerup", (e) => {
        e.stopPropagation();
        const dx = (/** @type {PointerEvent} */ (e)).clientX - swipeStartX;
        if (Math.abs(dx) >= 42) {
          nextCard();
        } else if (Math.abs(dx) < 12) {
          toggleFlip();
        }
      });

      stage.querySelector("[data-tc-flip]")?.addEventListener("click", (e) => {
        e.stopPropagation();
        toggleFlip();
      });
      stage.querySelector("[data-tc-next]")?.addEventListener("click", (e) => {
        e.stopPropagation();
        nextCard();
      });
    };

    renderSealedPack();
    return;
  }

  // =========================================================================
  // SLIDE 24: TOP 5 ARTISTS BUBBLE COLLAGE + CAROUSEL BACK TO CARDS + TOP 20
  // =========================================================================
  if (slide.type === "top-5-artists-bubbles") {
    const ars = data.topArtists.slice(0, 5);
    const sizes = [118, 86, 76, 66, 58];
    stage.innerHTML = `
      <div class="wr-slide wr-s-artists-bubbles">
        <div class="wr-kicker wr-anim-up" style="--d:40ms">TOP 5 ARTIȘTI</div>
        <div class="wr-bubble-constellation wr-anim-up" style="--d:120ms">
          ${ars
            .map(
              (a, i) => `
            <div class="wr-ar-bubble b${i}" style="--sz:${sizes[i] || 60}px">
              ${a.avatar ? `<img src="${esc(resolveImageSrc(a.avatar))}" alt="" />` : `<div class="wr-ph">#${a.rank}</div>`}
              <span class="tnum">#${a.rank}</span>
            </div>`
            )
            .join("")}
        </div>
        <div class="wr-rank-stack compact">
          ${ars
            .map(
              (a, idx) => `
            <div class="wr-rank-item ${idx === 0 ? "is-first" : ""} wr-anim-up" style="--d:${200 + idx * 70}ms">
              <span class="wr-ri-num tnum">${a.rank}</span>
              <div class="wr-ri-txt">
                <strong>${esc(a.name)}</strong>
                <span>${esc(a.primaryGenre)} • PWR ${a.listeningPower}/1000</span>
              </div>
            </div>`
            )
            .join("")}
        </div>
        <div class="wr-carousel-dots">
          <button type="button" class="wr-cdot-btn" data-back-cards>← Carduri Holografice</button>
          <span class="wr-cdot"></span>
          <span class="wr-cdot is-on"></span>
        </div>
      </div>
    `;
    stage.querySelector("[data-back-cards]")?.addEventListener("click", (e) => {
      e.stopPropagation();
      audio.playTap();
      onPrevSlide();
    });
    return;
  }

  // =========================================================================
  // SLIDE 25: SONIC TWIN / MUSICAL ALTER-EGO & DEEP-CUT DISCOVERY
  // =========================================================================
  if (slide.type === "sonic-twin") {
    const tw = data.sonicTwin;
    const dc = tw.deepCutTrack;
    stage.innerHTML = `
      <div class="wr-slide wr-s-twin">
        <div class="wr-kicker wr-anim-up" style="--d:40ms">SONIC TWIN</div>
        <h2 class="wr-h-md wr-anim-up" style="--d:110ms">${esc(voice.pick("twinTeaser", data, rng))}</h2>

        <div class="wr-twin-orbs" data-twin-orbs>
          <div class="wr-twin-orb left" style="--tc:${esc(tw.poleA.color)}">
            ${tw.poleA.image ? `<img src="${esc(resolveImageSrc(tw.poleA.image))}" alt="" />` : ""}
            <strong>${esc(tw.poleA.label)}</strong>
            <span>${esc(tw.poleA.sub)}</span>
          </div>
          <div class="wr-twin-orb right" style="--tc:${esc(tw.poleB.color)}">
            ${tw.poleB.image ? `<img src="${esc(resolveImageSrc(tw.poleB.image))}" alt="" />` : ""}
            <strong>${esc(tw.poleB.label)}</strong>
            <span>${esc(tw.poleB.sub)}</span>
          </div>
        </div>

        <p class="wr-lead wr-reveal-slot" data-slot="1">${esc(tw.bridgeStory)}</p>

        ${
          dc
            ? `<button type="button" class="wr-deepcut-card wr-reveal-slot" data-slot="2" data-play-dc>
                ${dc.cover ? `<img src="${esc(resolveImageSrc(dc.cover))}" alt="" />` : `<div class="wr-ph">★</div>`}
                <div>
                  <span class="wr-dc-kicker">DEEP CUT DISCOVERY • POP ${dc.popularity}/100</span>
                  <strong>${esc(dc.title)}</strong>
                  <em>${esc(dc.artist)}</em>
                </div>
                <span class="wr-ri-play">▶</span>
              </button>`
            : ""
        }
      </div>
    `;
    timeline.at(900, () => {
      stage.querySelector("[data-twin-orbs]")?.classList.add("is-merged");
      audio.playReveal();
      stage.querySelector('[data-slot="1"]')?.classList.add("is-in");
    });
    timeline.at(1900, () => {
      stage.querySelector('[data-slot="2"]')?.classList.add("is-in");
    });
    stage.querySelector("[data-play-dc]")?.addEventListener("click", (e) => {
      e.stopPropagation();
      if (dc) {
        audio.playTap();
        audio.playTrack(dc);
      }
    });
    return;
  }

  // =========================================================================
  // SLIDE 26: WARP-SPEED OUTRO & FINAL SHAREABLE 9:16 POSTER!
  // =========================================================================
  const top5a = data.topArtists.slice(0, 5);
  const top5t = data.topTracks.slice(0, 5);
  const heroArt = data.topArtists[0]?.avatar || data.topTracks[0]?.cover || "";

  const renderPoster = () => {
    stage.innerHTML = `
      <div class="wr-slide wr-s-finale">
        <div class="wr-poster-preview wr-anim-up" style="--d:40ms">
          <div class="wr-pp-head">
            <div>
              <span class="wr-pp-kicker">WRAPPED ${esc(data.periodShort.toUpperCase())} • ${esc(config.preset.shortBadge)}</span>
              <strong class="wr-pp-user">${esc(data.user.displayName)}</strong>
            </div>
            ${heroArt ? `<img class="wr-pp-ava" src="${esc(resolveImageSrc(heroArt))}" alt="" />` : ""}
          </div>

          <div class="wr-pp-cols">
            <div>
              <h6>TOP ARTIȘTI</h6>
              ${top5a.map((a) => `<div class="wr-pp-line"><span class="tnum">${a.rank}</span>${esc(a.name)}</div>`).join("")}
            </div>
            <div>
              <h6>TOP PIESE</h6>
              ${top5t.map((t) => `<div class="wr-pp-line"><span class="tnum">${t.rank}</span>${esc(t.title)}</div>`).join("")}
            </div>
          </div>

          <div class="wr-pp-metrics">
            <div><span>VÂRSTĂ SONORĂ</span><strong class="tnum">${data.listeningAge.age} ani</strong></div>
            <div><span>TOP GEN</span><strong>${esc(data.topGenres[0]?.name || "Eclectic")}</strong></div>
            <div><span>SOUND STATUS</span><strong>${esc(data.soundStatus.title)}</strong></div>
          </div>
        </div>

        <div class="wr-theme-swatches wr-anim-up" style="--d:140ms" title="Schimbă paleta vizuală">
          ${VISUAL_PRESETS.map(
            (pr) => `
            <button type="button" class="wr-swatch-dot ${pr.id === config.preset.id ? "is-on" : ""}" data-switch-preset="${pr.id}"
              title="${esc(pr.name)}" style="background:linear-gradient(135deg,${pr.colors.accent},${pr.colors.accent2})"></button>`
          ).join("")}
        </div>

        <div class="wr-finale-btns wr-anim-up" style="--d:210ms">
          <button type="button" class="wr-cta-main" data-fin-png>📷 Download PNG (9:16)</button>
          <button type="button" class="wr-ghost-btn" data-fin-pl>➕ Salvează ca Playlist</button>
        </div>

        <button type="button" class="wr-remix-big-btn wr-anim-up" style="--d:280ms" data-fin-remix>
          🔄 Generează o Ediție Complet Nouă (Alt Vibe)
        </button>
      </div>
    `;

    stage.querySelectorAll("[data-switch-preset]").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        const pid = /** @type {VisualPresetId} */ (btn.getAttribute("data-switch-preset"));
        audio.playTap();
        onSwitchPreset(pid);
      });
    });
    stage.querySelector("[data-fin-png]")?.addEventListener("click", (e) => {
      e.stopPropagation();
      audio.playTap();
      onDownloadFinalePng();
    });
    stage.querySelector("[data-fin-pl]")?.addEventListener("click", (e) => {
      e.stopPropagation();
      audio.playTap();
      onSavePlaylist();
    });
    stage.querySelector("[data-fin-remix]")?.addEventListener("click", (e) => {
      e.stopPropagation();
      audio.playWarpSpeed();
      onRemixNewEdition();
    });
  };

  // Brief Warp-Speed teaser -> Final Shareable Poster!
  stage.innerHTML = `
    <div class="wr-slide wr-s-warp-intro">
      <div class="wr-kicker">WARP-SPEED FINALE</div>
      <h2 class="wr-h-xl wr-anim-up" style="--d:80ms">${esc(voice.pick("warpTeaser", data, rng))}</h2>
    </div>
  `;
  audio.playWarpSpeed();
  timeline.at(1450, () => {
    onFlash();
    renderPoster();
    onInteractiveResolved();
  });
}
