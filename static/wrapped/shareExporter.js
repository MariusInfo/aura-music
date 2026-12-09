// @ts-check
/**
 * 9:16 (1080x1920) PNG Story & Finale Poster Exporter (`shareExporter.js`)
 * Exports EITHER the currently active story slide (`Share this story`) OR the Grand Finale Poster
 * using CORS-proxied Spotify covers and the active VisualPreset's exact colors & typography.
 */

import { resolveImageSrc } from "./engine/spotifyAnalytics.js";

/** @typedef {import("./types.d.ts").SlideSpec} SlideSpec */
/** @typedef {import("./types.d.ts").WrappedData} WrappedData */
/** @typedef {import("./types.d.ts").WrappedRunConfig} WrappedRunConfig */

/**
 * @param {string} hex
 * @param {number} alpha
 */
function rgba(hex, alpha) {
  const c = String(hex || "#ff5c28").replace("#", "").trim();
  const full = c.length === 3 ? c.split("").map((x) => x + x).join("") : c.padEnd(6, "0");
  const n = parseInt(full.slice(0, 6), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${alpha})`;
}

/**
 * @param {string} raw
 * @returns {Promise<HTMLImageElement | null>}
 */
function loadImg(raw) {
  return new Promise((resolve) => {
    if (!raw) return resolve(null);
    let settled = false;
    const done = (/** @type {HTMLImageElement | null} */ v) => {
      if (settled) return;
      settled = true;
      clearTimeout(t);
      resolve(v);
    };
    const t = setTimeout(() => done(null), 3200);
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => done(img);
    img.onerror = () => done(null);
    img.src = resolveImageSrc(raw);
  });
}

/**
 * @param {CanvasRenderingContext2D} ctx
 * @param {number} x
 * @param {number} y
 * @param {number} w
 * @param {number} h
 * @param {number} r
 */
function rrect(ctx, x, y, w, h, r) {
  const rr = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

/**
 * @param {CanvasRenderingContext2D} ctx
 * @param {string} text
 * @param {number} maxW
 */
function fit(ctx, text, maxW) {
  let s = String(text || "");
  if (ctx.measureText(s).width <= maxW) return s;
  while (s.length > 3 && ctx.measureText(s + "…").width > maxW) s = s.slice(0, -1);
  return s + "…";
}

/**
 * Word-wrap long subtitle text cleanly into up to `maxLines` lines (ellipsizing the last line if needed).
 * @param {CanvasRenderingContext2D} ctx
 * @param {string} text
 * @param {number} maxW
 * @param {number} [maxLines]
 * @returns {string[]}
 */
function wrapTextLines(ctx, text, maxW, maxLines = 3) {
  const clean = String(text || "").replace(/\s+/g, " ").trim();
  if (!clean) return [];
  const words = clean.split(" ");
  /** @type {string[]} */
  const lines = [];
  let cur = "";

  for (let i = 0; i < words.length; i++) {
    const word = words[i];
    const test = cur ? `${cur} ${word}` : word;
    if (ctx.measureText(test).width <= maxW) {
      cur = test;
      continue;
    }
    if (cur) {
      lines.push(cur);
      if (lines.length >= maxLines - 1) {
        const rest = words.slice(i).join(" ");
        lines.push(fit(ctx, rest, maxW));
        return lines;
      }
      cur = word;
    } else {
      lines.push(fit(ctx, word, maxW));
      if (lines.length >= maxLines) return lines;
      cur = "";
    }
  }
  if (cur) {
    lines.push(lines.length >= maxLines - 1 ? fit(ctx, cur, maxW) : cur);
  }
  return lines.slice(0, maxLines);
}

/**
 * Shared 1080×1920 background painter matching the active VisualPreset + film grain feel.
 * @param {CanvasRenderingContext2D} ctx
 * @param {WrappedRunConfig} config
 */
function paintBackdrop(ctx, config) {
  const W = 1080;
  const H = 1920;
  const c = config.preset.colors;

  const bg = ctx.createLinearGradient(0, 0, W, H);
  bg.addColorStop(0, c.bg);
  bg.addColorStop(0.55, c.bgDeep);
  bg.addColorStop(1, c.bg);
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);

  const g1 = ctx.createRadialGradient(200, 260, 20, 200, 260, 680);
  g1.addColorStop(0, rgba(c.accent, 0.38));
  g1.addColorStop(1, "rgba(0,0,0,0)");
  ctx.fillStyle = g1;
  ctx.fillRect(0, 0, W, H);

  const g2 = ctx.createRadialGradient(W - 160, H - 300, 20, W - 160, H - 300, 680);
  g2.addColorStop(0, rgba(c.accent2, 0.34));
  g2.addColorStop(1, "rgba(0,0,0,0)");
  ctx.fillStyle = g2;
  ctx.fillRect(0, 0, W, H);

  const g3 = ctx.createRadialGradient(W * 0.5, H * 0.5, 40, W * 0.5, H * 0.5, 580);
  g3.addColorStop(0, rgba(c.accent3, 0.16));
  g3.addColorStop(1, "rgba(0,0,0,0)");
  ctx.fillStyle = g3;
  ctx.fillRect(0, 0, W, H);

  // Concentric thermal rings
  ctx.strokeStyle = rgba(c.accent, 0.16);
  ctx.lineWidth = 3;
  for (let r = 220; r <= 780; r += 140) {
    ctx.beginPath();
    ctx.arc(W * 0.5, H * 0.44, r, 0, Math.PI * 2);
    ctx.stroke();
  }
}

/**
 * Persist or download generated PNG DataURL cleanly.
 * @param {HTMLCanvasElement} canvas
 * @param {string} filename
 * @param {(msg: string) => void} [notify]
 */
async function deliverPng(canvas, filename, notify) {
  let dataUrl = "";
  try {
    dataUrl = canvas.toDataURL("image/png");
  } catch (_) {
    if (notify) notify("Eroare la generarea imaginii PNG.");
    return;
  }

  try {
    const r = await fetch("/api/spotify/stats/save-poster", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ data_url: dataUrl, filename }),
    });
    if (r.ok) {
      const saved = await r.json();
      if (saved && saved.path) {
        if (notify) notify(`Salvat 9:16 PNG: ${saved.file_name}`);
        if (typeof (/** @type {any} */ (window)).revealPath === "function") {
          (/** @type {any} */ (window)).revealPath(saved.path);
        }
        return;
      }
    }
  } catch (_) {}

  const a = document.createElement("a");
  a.href = dataUrl;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  if (notify) notify(`Descărcat 9:16 PNG: ${filename}`);
}

/**
 * Export the complete Grand Finale Poster (1080×1920).
 * @param {WrappedData} data
 * @param {WrappedRunConfig} config
 * @param {(msg: string) => void} [notify]
 */
export async function exportFinalePosterPng(data, config, notify) {
  try {
    if (document.fonts && document.fonts.ready) await document.fonts.ready;
  } catch (_) {}

  const W = 1080;
  const H = 1920;
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;

  const c = config.preset.colors;
  const disp = config.preset.fonts.display.split(",")[0].replace(/['"]/g, "") || "Inter";
  paintBackdrop(ctx, config);

  const heroArt = await loadImg(data.topArtists[0]?.avatar || data.topTracks[0]?.cover || "");
  const trackArt = await loadImg(data.topTracks[0]?.cover || "");

  // Header
  ctx.fillStyle = c.accent;
  ctx.font = `800 26px "JetBrains Mono", monospace`;
  ctx.fillText(`WRAPPED ${data.periodShort.toUpperCase()}  •  ${config.preset.shortBadge}  •  ED. #${config.editionNumber}`, 72, 114);

  ctx.fillStyle = c.text;
  ctx.font = `900 72px "${disp}", Inter, sans-serif`;
  ctx.fillText(fit(ctx, data.user.displayName, 640), 72, 204);

  ctx.fillStyle = c.muted;
  ctx.font = `600 26px Inter, sans-serif`;
  ctx.fillText(`${data.soundStatus.title}  •  Listening Age ${data.listeningAge.age} ani`, 72, 254);

  if (heroArt) {
    ctx.save();
    rrect(ctx, W - 294, 84, 222, 222, 111);
    ctx.clip();
    ctx.drawImage(heroArt, W - 294, 84, 222, 222);
    ctx.restore();
    ctx.strokeStyle = c.accent;
    ctx.lineWidth = 5;
    rrect(ctx, W - 294, 84, 222, 222, 111);
    ctx.stroke();
  }

  // 3 KPI tiles
  const kpis = [
    { lbl: "LISTENING AGE", val: `${data.listeningAge.age} ani`, sub: data.listeningAge.decadeLabel },
    { lbl: "TOP GEN", val: data.topGenres[0]?.name || "Eclectic", sub: `${data.totalGenresCount} genuri` },
    { lbl: "SOUND STATUS", val: data.soundStatus.title, sub: data.listeningPlace.timestampLabel },
  ];
  const kw = (W - 144 - 36) / 3;
  kpis.forEach((k, i) => {
    const x = 72 + i * (kw + 18);
    rrect(ctx, x, 336, kw, 168, 28);
    ctx.fillStyle = "rgba(10, 10, 18, 0.72)";
    ctx.fill();
    ctx.strokeStyle = rgba(i === 0 ? c.accent : i === 1 ? c.accent2 : c.accent3, 0.55);
    ctx.lineWidth = 2.5;
    ctx.stroke();
    ctx.fillStyle = c.muted;
    ctx.font = `700 20px "JetBrains Mono", monospace`;
    ctx.fillText(k.lbl, x + 22, 382);
    ctx.fillStyle = c.text;
    ctx.font = `900 34px "${disp}", Inter, sans-serif`;
    ctx.fillText(fit(ctx, k.val, kw - 40), x + 22, 438);
    ctx.fillStyle = c.accent2;
    ctx.font = `600 20px Inter, sans-serif`;
    ctx.fillText(fit(ctx, k.sub, kw - 40), x + 22, 478);
  });

  // Top 5 Artists + Top 5 Tracks
  let y = 568;
  /**
   * @param {string} title
   * @param {Array<{ rank: number; main: string; sub: string }>} rows
   */
  const drawBoard = (title, rows) => {
    ctx.fillStyle = c.accent;
    ctx.font = `800 25px "JetBrains Mono", monospace`;
    ctx.fillText(title, 72, y);
    y += 34;
    rows.slice(0, 5).forEach((r, idx) => {
      rrect(ctx, 72, y, W - 144, 82, 20);
      ctx.fillStyle = idx === 0 ? rgba(c.accent, 0.2) : "rgba(255,255,255,0.06)";
      ctx.fill();
      ctx.strokeStyle = idx === 0 ? c.accent : "rgba(255,255,255,0.12)";
      ctx.lineWidth = idx === 0 ? 2.5 : 1.5;
      ctx.stroke();

      ctx.fillStyle = idx === 0 ? c.accent : c.muted;
      ctx.font = `900 32px "JetBrains Mono", monospace`;
      ctx.fillText(`${r.rank}`, 104, y + 52);

      ctx.fillStyle = c.text;
      ctx.font = `800 30px Inter, sans-serif`;
      ctx.fillText(fit(ctx, r.main, 610), 166, y + 50);

      ctx.fillStyle = c.muted;
      ctx.font = `600 22px Inter, sans-serif`;
      ctx.textAlign = "right";
      ctx.fillText(fit(ctx, r.sub, 230), W - 98, y + 50);
      ctx.textAlign = "left";
      y += 94;
    });
  };

  drawBoard(
    "TOP 5 ARTIȘTI",
    data.topArtists.slice(0, 5).map((a) => ({ rank: a.rank, main: a.name, sub: `PWR ${a.listeningPower}` }))
  );
  y += 28;
  drawBoard(
    "TOP 5 PIESE",
    data.topTracks.slice(0, 5).map((t) => ({ rank: t.rank, main: t.title, sub: t.primaryArtist }))
  );

  // Listening Place + Top Track Footer
  y += 24;
  rrect(ctx, 72, y, W - 144, 206, 30);
  ctx.fillStyle = "rgba(8, 8, 16, 0.82)";
  ctx.fill();
  ctx.strokeStyle = c.accent2;
  ctx.lineWidth = 2.5;
  ctx.stroke();

  if (trackArt) {
    ctx.save();
    rrect(ctx, W - 252, y + 28, 150, 150, 22);
    ctx.clip();
    ctx.drawImage(trackArt, W - 252, y + 28, 150, 150);
    ctx.restore();
  }
  ctx.fillStyle = c.accent2;
  ctx.font = `800 22px "JetBrains Mono", monospace`;
  ctx.fillText("YOUR LISTENING PLACE", 108, y + 60);
  ctx.fillStyle = c.text;
  ctx.font = `900 38px "${disp}", Inter, sans-serif`;
  ctx.fillText(fit(ctx, data.listeningPlace.locationLabel, 660), 108, y + 116);
  ctx.fillStyle = c.muted;
  ctx.font = `600 24px Inter, sans-serif`;
  ctx.fillText(fit(ctx, `Piesa #1: ${data.topTracks[0]?.title || ""} — ${data.topTracks[0]?.primaryArtist || ""}`, 660), 108, y + 168);

  ctx.fillStyle = rgba(c.text, 0.5);
  ctx.font = `700 22px "JetBrains Mono", monospace`;
  ctx.fillText(`NOXTRIX × SPOTIFY WRAPPED  •  SEED #${config.runSeed}`, 72, H - 56);

  await deliverPng(canvas, `wrapped-poster-ed${config.editionNumber}-${config.preset.id}.png`, notify);
}

/**
 * Export ANY currently viewed story slide as a clean 9:16 PNG (`Share this story`).
 * @param {SlideSpec} slide
 * @param {WrappedData} data
 * @param {WrappedRunConfig} config
 * @param {(msg: string) => void} [notify]
 */
export async function exportActiveSlidePng(slide, data, config, notify) {
  if (slide.type === "warp-finale-poster") {
    return exportFinalePosterPng(data, config, notify);
  }
  try {
    if (document.fonts && document.fonts.ready) await document.fonts.ready;
  } catch (_) {}

  const W = 1080;
  const H = 1920;
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;

  const c = config.preset.colors;
  const disp = config.preset.fonts.display.split(",")[0].replace(/['"]/g, "") || "Inter";
  paintBackdrop(ctx, config);

  // Determine hero content tailored to the active slide!
  let kicker = `WRAPPED • ${slide.chapterTitle.toUpperCase()}`;
  let bigHeadline = slide.title;
  let bigMetric = "";
  let subline = `${data.user.displayName} • ${data.periodLabel}`;
  let imgUrl = data.topTracks[0]?.cover || "";
  let roundImg = false;
  /** @type {string[]} */
  let listLines = [];

  if (slide.type === "age-reveal" || slide.type === "age-guess-game" || slide.type === "age-teaser") {
    kicker = "LISTENING AGE";
    bigMetric = `${data.listeningAge.age}`;
    bigHeadline = `Ani Muzicali (${data.listeningAge.weightedYear})`;
    subline = `Ancorat sonor în ${data.listeningAge.decadeLabel}`;
  } else if (slide.type === "top-genres-interactive" || slide.type === "genres-teaser") {
    kicker = `TOP 5 GENURI • ${data.totalGenresCount} DETECTATE`;
    bigHeadline = data.topGenres[0]?.name || "Top Genuri";
    listLines = data.topGenres.slice(0, 5).map((g) => `#${g.rank}  ${g.name}  (${g.pct}%)`);
  } else if (slide.type === "sound-status-reveal" || slide.type === "sound-status-teaser") {
    kicker = data.soundStatus.shortTag;
    bigHeadline = data.soundStatus.title;
    subline = data.soundStatus.explanation;
  } else if (slide.type === "track-1-reveal" || slide.type === "tracks-mosaic-countdown" || slide.type === "top-5-tracks") {
    const t1 = data.topTracks[0];
    kicker = "TOP PIESE • #1";
    bigHeadline = t1 ? t1.title : "Top Piese";
    subline = t1 ? `${t1.artist} • ${t1.wittyTag}` : "";
    imgUrl = t1?.cover || "";
    listLines = data.topTracks.slice(0, 5).map((t) => `#${t.rank}  ${t.title} — ${t.primaryArtist}`);
  } else if (slide.type === "album-crate-dig" || slide.type === "top-5-albums") {
    const a1 = data.topAlbums[0];
    kicker = "TOP ALBUM • CRATE #1";
    bigHeadline = a1 ? a1.name : "Top Albume";
    subline = a1 ? `${a1.artist} • ${a1.crateTag}` : "";
    imgUrl = a1?.cover || "";
    listLines = data.topAlbums.slice(0, 5).map((a) => `#${a.rank}  ${a.name} — ${a.artist}`);
  } else if (slide.type === "listening-place-360" || slide.type === "airplane-window-teaser") {
    kicker = "YOUR LISTENING PLACE";
    bigHeadline = data.listeningPlace.locationLabel;
    subline = data.listeningPlace.atmosphereNote;
  } else if (slide.type === "trading-card-pack" || slide.type === "top-5-artists-bubbles" || slide.type === "artists-pack-teaser") {
    const ar1 = data.topArtists[0];
    kicker = `TOP ARTIST #1 • PWR ${ar1?.listeningPower || 900}/1000`;
    bigHeadline = ar1 ? ar1.name : "Top Artiști";
    subline = ar1 ? `${ar1.primaryGenre} • Pop ${ar1.popularity}/100` : "";
    imgUrl = ar1?.avatar || "";
    roundImg = true;
    listLines = data.topArtists.slice(0, 5).map((a) => `#${a.rank}  ${a.name} (${a.primaryGenre})`);
  } else if (slide.type === "escalating-tally") {
    kicker = "SCORUL TĂU SONOR";
    bigMetric = data.escalatingTally.totalValue.toLocaleString("ro-RO");
    bigHeadline = data.escalatingTally.unitLabel;
    subline = data.escalatingTally.subtitle;
  } else if (slide.type === "sonic-twin") {
    kicker = "SONIC TWIN";
    bigHeadline = `${data.sonicTwin.poleA.label} × ${data.sonicTwin.poleB.label}`;
    subline = data.sonicTwin.bridgeStory;
  } else {
    kicker = config.editionBadge;
    bigHeadline = `${data.user.displayName} • Wrapped`;
    subline = `${data.soundStatus.title} • Listening Age ${data.listeningAge.age} ani`;
  }

  const artImg = await loadImg(imgUrl);

  // Header badge
  ctx.fillStyle = c.accent;
  ctx.font = `800 28px "JetBrains Mono", monospace`;
  ctx.textAlign = "center";
  ctx.fillText(fit(ctx, kicker, 940), W / 2, 175);

  let cursorY = 300;
  if (bigMetric) {
    ctx.fillStyle = c.accent;
    ctx.font = `900 220px "${disp}", Inter, sans-serif`;
    ctx.fillText(bigMetric, W / 2, cursorY + 190);
    cursorY += 290;
  } else if (artImg) {
    const sz = 460;
    const x = (W - sz) / 2;
    ctx.save();
    rrect(ctx, x, cursorY, sz, sz, roundImg ? sz / 2 : 42);
    ctx.clip();
    ctx.drawImage(artImg, x, cursorY, sz, sz);
    ctx.restore();
    ctx.strokeStyle = c.accent;
    ctx.lineWidth = 6;
    rrect(ctx, x, cursorY, sz, sz, roundImg ? sz / 2 : 42);
    ctx.stroke();
    cursorY += sz + 90;
  } else {
    cursorY += 160;
  }

  ctx.fillStyle = c.text;
  ctx.font = `900 66px "${disp}", Inter, sans-serif`;
  ctx.fillText(fit(ctx, bigHeadline, 930), W / 2, cursorY);
  cursorY += 66;

  ctx.fillStyle = c.muted;
  ctx.font = `600 30px Inter, sans-serif`;
  const subLines = wrapTextLines(ctx, subline, 920, listLines.length ? 2 : 3);
  const subLineH = 42;
  subLines.forEach((ln) => {
    ctx.fillText(ln, W / 2, cursorY);
    cursorY += subLineH;
  });
  cursorY += subLines.length ? 54 : 44;

  if (listLines.length) {
    ctx.textAlign = "left";
    listLines.slice(0, 5).forEach((ln, idx) => {
      rrect(ctx, 88, cursorY, W - 176, 86, 22);
      ctx.fillStyle = idx === 0 ? rgba(c.accent, 0.22) : "rgba(255,255,255,0.06)";
      ctx.fill();
      ctx.strokeStyle = idx === 0 ? c.accent : "rgba(255,255,255,0.14)";
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.fillStyle = c.text;
      ctx.font = `700 30px Inter, sans-serif`;
      ctx.fillText(fit(ctx, ln, W - 240), 124, cursorY + 54);
      cursorY += 102;
    });
  }

  ctx.textAlign = "center";
  ctx.fillStyle = rgba(c.text, 0.55);
  ctx.font = `700 24px "JetBrains Mono", monospace`;
  ctx.fillText(`NOXTRIX × SPOTIFY WRAPPED  •  ${config.preset.shortBadge}  •  ED. #${config.editionNumber}`, W / 2, H - 72);

  await deliverPng(canvas, `wrapped-story-${slide.type}-ed${config.editionNumber}.png`, notify);
}
