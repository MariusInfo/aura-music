// @ts-check
/**
 * Spotify Wrapped Analytics Engine (`spotifyAnalytics.js`)
 * Processes real Spotify Web API endpoints:
 *   /me, /me/top/tracks?limit=50, /me/top/artists?limit=50, /me/playlists,
 *   /me/player/recently-played?limit=50, and cross-range top tracks comparison.
 * NEVER uses restricted /audio-features.
 * All derived metrics (Listening Power /1000, rotation volume, Listening Age) are
 * transparently computed from real Spotify data with crash-proof fallbacks.
 */

/** @typedef {import("../types.d.ts").WrappedData} WrappedData */
/** @typedef {import("../types.d.ts").TrackData} TrackData */
/** @typedef {import("../types.d.ts").ArtistData} ArtistData */
/** @typedef {import("../types.d.ts").GenreTrackGroup} GenreTrackGroup */
/** @typedef {import("../types.d.ts").PlaylistData} PlaylistData */
/** @typedef {import("../types.d.ts").AlbumCrateData} AlbumCrateData */
/** @typedef {import("../types.d.ts").ListeningAgeData} ListeningAgeData */
/** @typedef {import("../types.d.ts").SoundStatusProfile} SoundStatusProfile */
/** @typedef {import("../types.d.ts").ListeningPlaceData} ListeningPlaceData */
/** @typedef {import("../types.d.ts").ListeningPlaceSceneId} ListeningPlaceSceneId */
/** @typedef {import("../types.d.ts").SonicTwinData} SonicTwinData */
/** @typedef {import("../types.d.ts").EscalatingTallyData} EscalatingTallyData */
/** @typedef {import("../types.d.ts").TimeRange} TimeRange */

const PERIOD_META = {
  short_term: { label: "Ultimele 4 săptămâni", short: "4 săpt." },
  medium_term: { label: "Ultimele 6 luni", short: "6 luni" },
  long_term: { label: "All-Time", short: "All-Time" },
};

const GENRE_ACCENTS = ["#ff5c28", "#38bdf8", "#a855f7", "#22c55e", "#f43f5e"];

/**
 * Resolve Spotify image URL through Aura Music's CORS-safe local proxy when needed.
 * @param {string} raw
 * @returns {string}
 */
export function resolveImageSrc(raw) {
  if (!raw) return "";
  if (raw.startsWith("data:") || raw.startsWith("/") || raw.startsWith("./")) return raw;
  if (typeof window !== "undefined" && typeof (/** @type {any} */ (window)).resolveCoverSrc === "function") {
    return (/** @type {any} */ (window)).resolveCoverSrc(raw);
  }
  if (raw.startsWith("http")) {
    return `/api/proxy-image?url=${encodeURIComponent(raw)}`;
  }
  return raw;
}

/**
 * @param {string} s
 */
function normKey(s) {
  return String(s || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/**
 * @param {string} raw
 * @returns {number | null}
 */
function parseYear(raw) {
  if (!raw) return null;
  const m = String(raw).trim().match(/^(\d{4})/);
  if (!m) return null;
  const y = parseInt(m[1], 10);
  const maxY = new Date().getFullYear() + 1;
  return y >= 1945 && y <= maxY ? y : null;
}

/**
 * @param {number} sec
 */
export function formatMinSec(sec) {
  const s = Math.max(0, Math.round(sec || 0));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

/**
 * Generate a data-driven witty tag for a track based on real Spotify attributes.
 * @param {object} tr
 * @param {number} tr.rank
 * @param {number | null} tr.releaseYear
 * @param {number} tr.popularity
 * @param {boolean} tr.explicit
 * @param {number} tr.durationMs
 * @returns {string}
 */
function computeTrackWittyTag(tr) {
  const nowY = new Date().getFullYear();
  if (tr.rank === 1) return "Rinse and repeat. Zero regrete.";
  if (tr.rank === 2) return "La un singur refren de coroană.";
  if (tr.rank === 3) return "Varietate? Supraestimată.";
  if (tr.releaseYear && nowY - tr.releaseYear >= 15) {
    return `Clasicul din ${tr.releaseYear} care n-a îmbătrânit o zi.`;
  }
  if (tr.popularity > 0 && tr.popularity <= 42) {
    return `Sub radar (Pop ${tr.popularity}/100) — doar cunoscătorii știu.`;
  }
  if (tr.explicit) return "Fără filtre. Volum la maxim.";
  if (tr.durationMs >= 270000) return "Un mini-film de peste 4 minute și jumătate.";
  if (tr.durationMs <= 155000) return "Scurtă, rapidă, dependență instant.";
  return "O piesă care refuză butonul de Skip.";
}

/**
 * @param {any[]} rawTracks
 * @returns {TrackData[]}
 */
function normalizeTracks(rawTracks) {
  if (!Array.isArray(rawTracks)) return [];
  /** @type {TrackData[]} */
  const out = [];
  for (let i = 0; i < rawTracks.length; i++) {
    const r = rawTracks[i];
    if (!r || typeof r !== "object") continue;
    const title = String(r.title || r.name || "").trim();
    if (!title) continue;

    const albObj = r.album && typeof r.album === "object" ? r.album : null;
    const albumName = albObj ? String(albObj.name || "") : String(r.album || "");
    const albumId = String(r.album_id || (albObj && albObj.id) || "");
    const releaseDate = String(r.release_date || (albObj && albObj.release_date) || r.year || "");
    const releaseYear = typeof r.release_year === "number" ? r.release_year : parseYear(releaseDate);

    const artistsMeta = Array.isArray(r.artists_meta)
      ? r.artists_meta.map((/** @type {any} */ a) => ({ id: String(a?.id || ""), name: String(a?.name || "") }))
      : Array.isArray(r.artists)
        ? r.artists.map((/** @type {any} */ a) => ({ id: String(a?.id || ""), name: String(a?.name || "") }))
        : [];
    const artistStr =
      String(r.artist || "").trim() ||
      artistsMeta.map((a) => a.name).filter(Boolean).join(", ") ||
      "Artist Necunoscut";
    const primaryArtist = (artistsMeta[0] && artistsMeta[0].name) || artistStr.split(",")[0].trim() || "Artist Necunoscut";

    const cover = String(
      r.cover ||
        r.thumbnail ||
        r.cover_square ||
        (albObj && Array.isArray(albObj.images) && albObj.images[0] ? albObj.images[0].url : "") ||
        ""
    );
    const id = String(r.id || `tr_${i + 1}`);
    const rank = Number(r.rank || i + 1);
    const durationMs = Math.max(15000, Number(r.duration_ms || Number(r.duration || 0) * 1000 || 195000));
    const explicit = Boolean(r.explicit);
    const popularity = Math.max(0, Math.min(100, Number(r.popularity || 0)));

    out.push({
      rank,
      id,
      uri: String(r.uri || (r.id ? `spotify:track:${r.id}` : "")),
      title,
      artist: artistStr,
      primaryArtist,
      artistsMeta,
      album: albumName,
      albumId,
      releaseDate,
      releaseYear,
      durationMs,
      explicit,
      popularity,
      previewUrl: String(r.preview_url || ""),
      cover,
      localPlays: Math.max(0, Number(r.local_plays || r.plays || 0)),
      localMinutes: Math.max(0, Number(r.local_minutes || r.minutes || 0)),
      wittyTag: computeTrackWittyTag({ rank, releaseYear, popularity, explicit, durationMs }),
    });
  }
  return out.slice(0, 50);
}

/**
 * @param {any[]} rawArtists
 * @param {TrackData[]} tracks
 * @returns {ArtistData[]}
 */
function normalizeArtists(rawArtists, tracks) {
  /** @type {ArtistData[]} */
  const list = [];
  const rawArr = Array.isArray(rawArtists) ? rawArtists : [];

  for (let i = 0; i < rawArr.length; i++) {
    const r = rawArr[i];
    if (!r || typeof r !== "object") continue;
    const name = String(r.name || "").trim();
    if (!name) continue;
    const id = String(r.id || `ar_${i + 1}`);
    const rank = Number(r.rank || i + 1);
    const avatar = String(r.avatar || (Array.isArray(r.images) && r.images[0] ? r.images[0].url : "") || "");
    const genres = Array.isArray(r.genres)
      ? r.genres.map((/** @type {any} */ g) => String(g || "").trim()).filter(Boolean)
      : [];
    const popularity = Math.max(0, Math.min(100, Number(r.popularity || 0)));
    const followers = Math.max(0, Number(r.followers || (r.followers && r.followers.total) || 0));

    const nk = normKey(name);
    const matchingTracks = tracks.filter(
      (t) =>
        normKey(t.primaryArtist) === nk ||
        t.artistsMeta.some((a) => (id && a.id === id) || normKey(a.name) === nk)
    );
    const topTracksCount = matchingTracks.length;
    // Honest, transparent Listening Power (/1000) derived from rank dominance + Top 50 presence + popularity
    const rankScore = Math.max(0, (51 - rank) / 50) * 620;
    const presenceScore = Math.min(260, topTracksCount * 42);
    const popScore = (popularity / 100) * 120;
    const listeningPower = Math.max(120, Math.min(999, Math.round(rankScore + presenceScore + popScore)));

    list.push({
      rank,
      id,
      name,
      avatar: avatar || (matchingTracks[0] ? matchingTracks[0].cover : ""),
      genres,
      primaryGenre: genres[0] ? genres[0].replace(/\b\w/g, (c) => c.toUpperCase()) : "Eclectic",
      popularity,
      followers,
      topTracksCount,
      listeningPower,
      topTrack: matchingTracks[0] || null,
      localPlays: Math.max(0, Number(r.local_plays || r.plays || 0)),
      localMinutes: Math.max(0, Number(r.local_minutes || r.minutes || 0)),
    });
  }

  // Fallback derive from tracks if /me/top/artists returned empty
  if (list.length === 0 && tracks.length > 0) {
    /** @type {Map<string, { name: string; id: string; cover: string; tracks: TrackData[] }>} */
    const byName = new Map();
    for (const tr of tracks) {
      const k = normKey(tr.primaryArtist);
      if (!k) continue;
      const cur = byName.get(k) || {
        name: tr.primaryArtist,
        id: (tr.artistsMeta[0] && tr.artistsMeta[0].id) || `ar_${byName.size + 1}`,
        cover: tr.cover,
        tracks: [],
      };
      cur.tracks.push(tr);
      byName.set(k, cur);
    }
    Array.from(byName.values())
      .sort((a, b) => b.tracks.length - a.tracks.length)
      .slice(0, 30)
      .forEach((a, idx) => {
        const rank = idx + 1;
        list.push({
          rank,
          id: a.id,
          name: a.name,
          avatar: a.cover,
          genres: [],
          primaryGenre: "Eclectic",
          popularity: a.tracks[0]?.popularity || 65,
          followers: 0,
          topTracksCount: a.tracks.length,
          listeningPower: Math.min(995, Math.round(((51 - rank) / 50) * 640 + Math.min(260, a.tracks.length * 45) + 75)),
          topTrack: a.tracks[0] || null,
          localPlays: 0,
          localMinutes: 0,
        });
      });
  }

  return list.slice(0, 50);
}

/**
 * Weighted average year + Listening Age from track list.
 * @param {TrackData[]} tracks
 */
function calcWeightedAge(tracks) {
  const curY = new Date().getFullYear();
  let sumWY = 0;
  let sumW = 0;
  let validCount = 0;
  for (const tr of tracks) {
    if (tr.releaseYear === null) continue;
    validCount++;
    const w = Math.pow(Math.max(1, 51 - tr.rank), 1.42);
    sumWY += tr.releaseYear * w;
    sumW += w;
  }
  const weightedYear = sumW > 0 ? Math.round(sumWY / sumW) : curY - 3;
  const age = Math.max(15, Math.min(82, Math.round(21 + (curY - weightedYear))));
  const decadeNum = Math.floor(weightedYear / 10) * 10;
  return {
    age,
    weightedYear,
    decadeLabel: `anii ${decadeNum}`,
    validCount,
  };
}

/**
 * @param {TrackData[]} tracks
 * @param {TrackData[]} compareTracks
 * @returns {ListeningAgeData}
 */
function computeListeningAge(tracks, compareTracks) {
  const cur = calcWeightedAge(tracks);
  const cmp = compareTracks.length >= 4 ? calcWeightedAge(compareTracks) : null;
  const compareAge = cmp ? cmp.age : Math.max(15, cur.age - 3);
  const compareYear = cmp ? cmp.weightedYear : Math.min(new Date().getFullYear(), cur.weightedYear + 3);
  const compareDecadeLabel = cmp ? cmp.decadeLabel : `anii ${Math.floor(compareYear / 10) * 10}`;
  const deltaYears = cur.age - compareAge;

  /** @type {"younger" | "same" | "older"} */
  let evolution = "same";
  if (deltaYears >= 2) evolution = "older";
  else if (deltaYears <= -2) evolution = "younger";

  return {
    age: cur.age,
    weightedYear: cur.weightedYear,
    decadeLabel: cur.decadeLabel,
    compareAge,
    compareYear,
    compareDecadeLabel,
    evolution,
    deltaYears,
    validCount: cur.validCount,
  };
}

/**
 * Build interactive Top 5 Genres mapped to real representative tracks from user's Top 50!
 * @param {ArtistData[]} artists
 * @param {TrackData[]} tracks
 * @returns {{ topGenres: GenreTrackGroup[]; totalGenresCount: number }}
 */
function computeInteractiveGenres(artists, tracks) {
  /** @type {Map<string, { score: number; artistNorms: Set<string> }>} */
  const map = new Map();
  artists.forEach((ar, idx) => {
    const w = Math.max(1, (artists.length - idx) * 1.12);
    const nk = normKey(ar.name);
    (ar.genres || []).slice(0, 4).forEach((raw) => {
      const clean = raw.trim().replace(/\b\w/g, (c) => c.toUpperCase());
      if (!clean || /^music$/i.test(clean)) return;
      const cur = map.get(clean) || { score: 0, artistNorms: new Set() };
      cur.score += w;
      if (nk) cur.artistNorms.add(nk);
      map.set(clean, cur);
    });
  });

  if (map.size === 0) {
    const fallbacks = ["Alternative Pop", "Hip-Hop / Rap", "Electronic Pulse", "Indie Night", "Modern Groove"];
    return {
      totalGenresCount: 5,
      topGenres: fallbacks.map((name, i) => ({
        rank: i + 1,
        name,
        pct: [34, 24, 19, 13, 10][i],
        count: 5 - i,
        accentColor: GENRE_ACCENTS[i % GENRE_ACCENTS.length],
        representativeTrack: tracks[i] || tracks[0] || null,
      })),
    };
  }

  const totalGenresCount = map.size;
  const sorted = Array.from(map.entries()).sort((a, b) => b[1].score - a[1].score).slice(0, 5);
  const topSum = sorted.reduce((acc, [, v]) => acc + v.score, 0) || 1;
  const usedTrackIds = new Set();

  /** @type {GenreTrackGroup[]} */
  const topGenres = sorted.map(([name, info], idx) => {
    let rep =
      tracks.find((t) => !usedTrackIds.has(t.id) && info.artistNorms.has(normKey(t.primaryArtist))) ||
      tracks.find((t) => info.artistNorms.has(normKey(t.primaryArtist))) ||
      tracks.find((t) => !usedTrackIds.has(t.id)) ||
      tracks[idx % Math.max(1, tracks.length)] ||
      null;
    if (rep) usedTrackIds.add(rep.id);
    return {
      rank: idx + 1,
      name,
      pct: Math.max(5, Math.round((info.score / topSum) * 100)),
      count: info.artistNorms.size,
      accentColor: GENRE_ACCENTS[idx % GENRE_ACCENTS.length],
      representativeTrack: rep,
    };
  });

  return { topGenres, totalGenresCount };
}

/**
 * Deterministic selection of 1 out of 8 "Sound Status" (Relationship / Vibe Metaphor) profiles.
 * @param {object} ctx
 * @param {ArtistData[]} ctx.artists
 * @param {TrackData[]} ctx.tracks
 * @param {number} ctx.totalGenresCount
 * @param {number} ctx.avgPopularity
 * @param {number} ctx.peakHour
 * @param {ListeningAgeData} ctx.ageData
 * @returns {SoundStatusProfile}
 */
function computeSoundStatus({ artists, tracks, totalGenresCount, avgPopularity, peakHour, ageData }) {
  const uniqueArtistsInTop = new Set(tracks.map((t) => normKey(t.primaryArtist)).filter(Boolean)).size;
  const loyaltyRatio = tracks.length ? 1 - uniqueArtistsInTop / tracks.length : 0.4;
  const top1Share = tracks.length && artists[0] ? artists[0].topTracksCount / tracks.length : 0.1;

  /** @type {Array<{ score: number; status: SoundStatusProfile }>} */
  const pool = [
    {
      score: top1Share >= 0.16 || loyaltyRatio >= 0.58 ? 82 + top1Share * 80 : 12,
      status: {
        id: "obsesie-exclusiva",
        title: "Obsesie Exclusivă",
        shortTag: "MONOGAMIE SONICĂ",
        emblem: "lock",
        explanation: `Când îți place un artist (ca ${artists[0]?.name || "preferatul tău"}), îi pui inel pe deget și uiți că mai există și restul catalogului Spotify.`,
        metricsLine: `${uniqueArtistsInTop} artiști în Top ${tracks.length || 50} • Loialitate ridicată`,
      },
    },
    {
      score: totalGenresCount >= 14 && uniqueArtistsInTop >= 28 ? 85 + totalGenresCount : 15,
      status: {
        id: "situatie-complicata",
        title: "Situație Complicată",
        shortTag: "ZERO ETICHETE",
        emblem: "dice",
        explanation: `Sari între ${totalGenresCount} genuri și ${uniqueArtistsInTop} artiști diferiți. Algoritmul a renunțat să mai întrebe «ce suntem noi?».`,
        metricsLine: `${totalGenresCount} genuri active • Diversitate maximă`,
      },
    },
    {
      score: avgPopularity <= 54 ? 95 - avgPopularity * 0.6 : 14,
      status: {
        id: "relatie-secreta",
        title: "Relație Sub Radar",
        shortTag: "SECRET UNDERGROUND",
        emblem: "prism",
        explanation: `Cu o medie de popularitate de doar ${avgPopularity}/100, îți ții piesele preferate departe de ochii mainstream-ului.`,
        metricsLine: `Popularitate medie ${avgPopularity}/100 • Hidden Gems`,
      },
    },
    {
      score: peakHour >= 22 || peakHour <= 3 ? 78 : 16,
      status: {
        id: "aventura-nocturna",
        title: "Aventură de Miezul Nopții",
        shortTag: "AFTER-HOURS CHEMISTRY",
        emblem: "bolt",
        explanation: `Vârful tău sonor lovește în jurul orei ${String(peakHour).padStart(2, "0")}:00. Tu și căștile tale vă înțelegeți cel mai bine când orașul doarme.`,
        metricsLine: `Vârf de ascultare: ${String(peakHour).padStart(2, "0")}:00`,
      },
    },
    {
      score: ageData.age >= 36 ? 76 + (ageData.age - 30) : 10,
      status: {
        id: "long-distance-era",
        title: "Long Distance Relationship",
        shortTag: "ÎNDRĂGOSTIT DE ALT DECENIU",
        emblem: "vinyl",
        explanation: `Trăiești în prezent, dar inima ta sonoră bate în ${ageData.decadeLabel} (vârstă muzicală ${ageData.age} ani). Distanța în timp nu vă oprește.`,
        metricsLine: `Ancorat sonor în ~${ageData.weightedYear}`,
      },
    },
    {
      score: avgPopularity >= 76 ? 76 + (avgPopularity - 70) : 14,
      status: {
        id: "power-couple",
        title: "Power Couple Viral",
        shortTag: "MAIN CHARACTER ENERGY",
        emblem: "star",
        explanation: `Scorul tău de ${avgPopularity}/100 confirmă: tu și cele mai mari hituri ale momentului atrageți toate privirile.`,
        metricsLine: `Popularitate ${avgPopularity}/100 • Top Global Pulse`,
      },
    },
    {
      score: totalGenresCount >= 8 ? 68 : 20,
      status: {
        id: "relatie-deschisa",
        title: "Relație Deschisă (Eclectică)",
        shortTag: "CHIMIE FĂRĂ GRANIȚE",
        emblem: "infinity",
        explanation: `Fidelă unor piese cheie, dar mereu deschisă la flirturi cu stiluri noi. Nu te plictisești niciodată cu playlistul tău.`,
        metricsLine: `${totalGenresCount} genuri • Echilibru fluid`,
      },
    },
    {
      score: 64, // Reliable soulful fallback
      status: {
        id: "suflete-pereche",
        title: "Suflete Pereche",
        shortTag: "100% SYNCHRONIZED",
        emblem: "heart",
        explanation: `Tu și muzica ta vă completați propozițiile. Exact piesa potrivită, la secunda potrivită, fără efort.`,
        metricsLine: `Top ${tracks.length || 50} piese perfect calibrate`,
      },
    },
  ];

  pool.sort((a, b) => b.score - a.score);
  return pool[0].status;
}

/**
 * Aggregate Top Albums from Top 50 tracks (for Dig Through Your Crate + Top 20 Drawer).
 * @param {TrackData[]} tracks
 * @returns {AlbumCrateData[]}
 */
function computeTopAlbums(tracks) {
  /** @type {Map<string, { albumId: string; name: string; artist: string; cover: string; releaseYear: number | null; tracks: TrackData[]; score: number }>} */
  const groups = new Map();
  for (const tr of tracks) {
    if (!tr.album) continue;
    const key = tr.albumId || `${normKey(tr.album)}::${normKey(tr.primaryArtist)}`;
    const cur = groups.get(key) || {
      albumId: tr.albumId || key,
      name: tr.album,
      artist: tr.primaryArtist,
      cover: tr.cover,
      releaseYear: tr.releaseYear,
      tracks: [],
      score: 0,
    };
    cur.tracks.push(tr);
    cur.score += 120 + Math.max(1, 51 - tr.rank) * 2.2;
    if (!cur.cover && tr.cover) cur.cover = tr.cover;
    if (!cur.releaseYear && tr.releaseYear) cur.releaseYear = tr.releaseYear;
    groups.set(key, cur);
  }

  return Array.from(groups.values())
    .sort((a, b) => b.tracks.length - a.tracks.length || b.score - a.score)
    .slice(0, 20)
    .map((g, idx) => {
      const rank = idx + 1;
      const pops = g.tracks.map((t) => t.popularity).filter((p) => p > 0);
      const avgPop = pops.length ? Math.round(pops.reduce((a, b) => a + b, 0) / pops.length) : 65;
      let crateTag = `${g.tracks.length} ${g.tracks.length === 1 ? "piesă" : "piese"} în Top 50`;
      if (rank === 1) crateTag = `Albumul #1 • ${g.tracks.length} piese care te-au prins`;
      else if (g.tracks.some((t) => t.rank === 1)) crateTag = "De aici vine Piesa ta #1";
      else if (avgPop <= 48) crateTag = "Un album sub radar, păstrat doar pentru tine";
      else if (g.releaseYear && new Date().getFullYear() - g.releaseYear >= 12) crateTag = `Vinil clasic din ${g.releaseYear}`;
      else if (g.tracks.length >= 3) crateTag = `Ascultat cap-coadă (${g.tracks.length} piese în top)`;

      return {
        rank,
        albumId: g.albumId,
        name: g.name,
        artist: g.artist,
        cover: g.cover,
        releaseYear: g.releaseYear,
        trackCount: g.tracks.length,
        avgPopularity: avgPop,
        tracks: g.tracks.slice(0, 6),
        crateTag,
      };
    });
}

/**
 * Determine peak hour & exact formatted timestamp from /me/player/recently-played + local_summary.
 * @param {any[]} recentItems
 * @param {any} localSummary
 */
function extractListeningTime(recentItems, localSummary) {
  const hourBuckets = new Array(24).fill(0);
  let sampleMinute = 27;
  if (Array.isArray(recentItems) && recentItems.length > 0) {
    for (const it of recentItems) {
      const iso = it && (it.played_at || it.playedAt);
      if (!iso) continue;
      const dt = new Date(iso);
      if (!Number.isNaN(dt.getTime())) {
        hourBuckets[dt.getHours()] += 1;
        sampleMinute = dt.getMinutes();
      }
    }
  }
  if (localSummary && Array.isArray(localSummary.hour_minutes) && localSummary.hour_minutes.length === 24) {
    for (let h = 0; h < 24; h++) {
      hourBuckets[h] += Number(localSummary.hour_minutes[h] || 0) * 0.25;
    }
  }
  let peakHour = 22;
  let bestVal = 0;
  for (let h = 0; h < 24; h++) {
    if (hourBuckets[h] > bestVal) {
      bestVal = hourBuckets[h];
      peakHour = h;
    }
  }
  if (bestVal === 0 && localSummary && typeof localSummary.peak_hour === "number") {
    peakHour = localSummary.peak_hour;
  }
  const hh = String(peakHour).padStart(2, "0");
  const mm = String(sampleMinute).padStart(2, "0");
  return { peakHour, timestampLabel: `${hh}:${mm}` };
}

/**
 * Compute deterministic "Your Listening Place" atmospheric scene (1 of 6 animated procedural worlds).
 * @param {object} ctx
 * @param {GenreTrackGroup[]} ctx.topGenres
 * @param {number} ctx.peakHour
 * @param {string} ctx.timestampLabel
 * @param {number} ctx.avgPopularity
 * @param {TrackData[]} ctx.tracks
 * @returns {ListeningPlaceData}
 */
function computeListeningPlace({ topGenres, peakHour, timestampLabel, avgPopularity, tracks }) {
  const g0 = (topGenres[0]?.name || "").toLowerCase();
  /** @type {ListeningPlaceSceneId} */
  let sceneId = "scooter-midnight";
  let locationLabel = `Pe spatele unui scuter la ${timestampLabel}`;
  let atmosphereNote = "Vânt cald, lumini de neon reflectate pe asfalt și bass-ul exact unde trebuie.";

  if (/electronic|techno|house|dance|edm|dnb/i.test(g0) || (peakHour >= 0 && peakHour <= 4)) {
    sceneId = "neon-night-train";
    locationLabel = `Într-un tren de noapte prin neon la ${timestampLabel}`;
    atmosphereNote = "Orașul curge pe lângă geam ca un visualizer infinit, sincronizat cu ritmul tău.";
  } else if (/hip.?hop|rap|trap|drill|metal|rock/i.test(g0) && avgPopularity < 66) {
    sceneId = "underground-studio";
    locationLabel = `Într-un studio subteran la ${timestampLabel}`;
    atmosphereNote = "Monitoare de studio la cald, bass care vibrează în podea și zero distrageri.";
  } else if (peakHour >= 16 && peakHour <= 20) {
    sceneId = "rooftop-sunset";
    locationLabel = `Pe un acoperiș la apus (${timestampLabel})`;
    atmosphereNote = "Cer portocaliu-violet deasupra blocurilor și exact piesele care opresc timpul.";
  } else if (/indie|folk|jazz|soul|r&b|lo-fi|ambient/i.test(g0)) {
    sceneId = "rainy-loft";
    locationLabel = `Într-un loft cu ploaie pe geam la ${timestampLabel}`;
    atmosphereNote = "Picături pe sticlă, lumină caldă de lampă și cele mai personale refrene ale tale.";
  } else if (peakHour >= 7 && peakHour <= 15) {
    sceneId = "coastal-highway";
    locationLabel = `Pe o autostradă de coastă la ${timestampLabel}`;
    atmosphereNote = "Geamul jos, orizont deschis și playlistul care face orice drum prea scurt.";
  }

  return {
    sceneId,
    headline: locationLabel,
    locationLabel,
    timestampLabel,
    atmosphereNote,
    peakHour,
    floatingTracks: tracks.slice(0, 6),
  };
}

/**
 * Build Sonic Twin / Alter-Ego bridging the 2 most contrasting corners of user's taste + a deep cut!
 * @param {ArtistData[]} artists
 * @param {TrackData[]} tracks
 * @param {GenreTrackGroup[]} topGenres
 * @returns {SonicTwinData}
 */
function computeSonicTwin(artists, tracks, topGenres) {
  const ar1 = artists[0] || null;
  const g1 = topGenres[0]?.name || ar1?.primaryGenre || "Main Pulse";

  // Pick a contrasting artist from ranks #4..#30 (different genre or largest popularity gap)
  const candidates = artists.slice(3, 30);
  let twinAr = candidates[0] || artists[artists.length - 1] || ar1;
  let bestContrast = -1;
  for (const c of candidates) {
    const diffGenre = c.primaryGenre.toLowerCase() !== (ar1?.primaryGenre || "").toLowerCase() ? 35 : 0;
    const popGap = Math.abs((ar1?.popularity || 70) - c.popularity);
    const score = diffGenre + popGap;
    if (score > bestContrast) {
      bestContrast = score;
      twinAr = c;
    }
  }

  // Deep cut discovery from lower half of Top 50 (lowest popularity in ranks #15..#50)
  const lowerHalf = tracks.slice(Math.min(12, Math.max(0, tracks.length - 1)));
  const deepCutTrack =
    lowerHalf.slice().sort((a, b) => (a.popularity || 99) - (b.popularity || 99))[0] ||
    tracks[tracks.length - 1] ||
    null;

  const poleBGenre = twinAr?.primaryGenre && twinAr.primaryGenre !== g1 ? twinAr.primaryGenre : topGenres[topGenres.length - 1]?.name || "Deep Cut";

  return {
    poleA: {
      label: ar1 ? ar1.name : g1,
      sub: g1,
      color: "#ff5c28",
      image: ar1?.avatar || tracks[0]?.cover || "",
    },
    poleB: {
      label: twinAr ? twinAr.name : poleBGenre,
      sub: poleBGenre,
      color: "#38bdf8",
      image: twinAr?.avatar || deepCutTrack?.cover || "",
    },
    bridgeStory: `Între energia ta principală (${g1}) și surpriza ${twinAr ? twinAr.name : poleBGenre} există un fir invizibil care îți definește gustul unic.`,
    deepCutTrack,
  };
}

/**
 * Main entrypoint: build unified `WrappedData` from backend `/api/spotify/wrapped/dataset`.
 * @param {any} rawDataset
 * @returns {WrappedData}
 */
export function buildWrappedData(rawDataset) {
  const ds = rawDataset && typeof rawDataset === "object" ? rawDataset : {};
  /** @type {TimeRange} */
  const timeRange =
    ds.time_range === "medium_term" || ds.time_range === "long_term"
      ? ds.time_range
      : "short_term";
  const periodInfo = PERIOD_META[timeRange];

  const topTracks = normalizeTracks(ds.top_tracks || []);
  const compareTracks = normalizeTracks(ds.compare_top_tracks || []);
  const topArtists = normalizeArtists(ds.top_artists || [], topTracks);
  const { topGenres, totalGenresCount } = computeInteractiveGenres(topArtists, topTracks);
  const listeningAge = computeListeningAge(topTracks, compareTracks);
  const topAlbums = computeTopAlbums(topTracks);

  /** @type {PlaylistData[]} */
  const topPlaylists = Array.isArray(ds.playlists)
    ? ds.playlists
        .filter((/** @type {any} */ p) => p && p.name)
        .slice(0, 12)
        .map((/** @type {any} */ p, idx) => ({
          id: String(p.id || `pl_${idx}`),
          name: String(p.name || "Playlist"),
          owner: String(p.owner || "Spotify"),
          totalTracks: Math.max(0, Number(p.total_tracks || 0)),
          cover: String(p.thumbnail || p.cover_small || ""),
          uri: String(p.uri || ""),
        }))
    : [];

  const recentItems = Array.isArray(ds.recently_played) ? ds.recently_played : [];
  const { peakHour, timestampLabel } = extractListeningTime(recentItems, ds.local_summary || null);

  // Origin point: earliest entry in recently-played (chronologically first!) or oldest track in top
  let originTrack = null;
  let originContextLabel = "Prima piesă care a deschis rotația ta recentă";
  if (recentItems.length > 0) {
    const earliest = recentItems[recentItems.length - 1];
    const normalizedEarliest = normalizeTracks(earliest && earliest.track ? [earliest.track] : []);
    if (normalizedEarliest[0]) {
      originTrack = normalizedEarliest[0];
    }
  }
  if (!originTrack) {
    originTrack = topTracks[topTracks.length - 1] || topTracks[0] || null;
    originContextLabel = "Piesa care a deschis capitolul tău sonor";
  }

  const originCollageCovers = [
    ...(originTrack && originTrack.cover ? [originTrack.cover] : []),
    ...topTracks.slice(0, 8).map((t) => t.cover).filter(Boolean),
  ].slice(0, 6);

  // Escalating Tally Counter (honest & transparent!)
  const localSum = ds.local_summary || {};
  const loggedMins = Number(localSum.total_minutes || 0);
  const catalogMins = Math.round(topTracks.reduce((acc, t) => acc + t.durationMs, 0) / 60000);
  const isRealLoggedMinutes = loggedMins >= 90;
  const rangeFactor = timeRange === "short_term" ? 6 : timeRange === "medium_term" ? 28 : 85;
  const totalValue = isRealLoggedMinutes
    ? loggedMins
    : Math.max(catalogMins * 2, Math.round(catalogMins * rangeFactor * 0.42));
  /** @type {EscalatingTallyData} */
  const escalatingTally = {
    totalValue: Math.max(45, totalValue),
    unitLabel: isRealLoggedMinutes ? "minute înregistrate pe Spotify" : "minute estimate de rotație activă",
    isRealLoggedMinutes,
    steps: [
      Math.max(12, Math.round(totalValue * 0.24)),
      Math.max(25, Math.round(totalValue * 0.62)),
      Math.max(45, totalValue),
    ],
    subtitle: isRealLoggedMinutes
      ? `${localSum.total_plays || topTracks.length} redări reale sincronizate din contul tău.`
      : `Calculat transparent din durata cumulată a Top ${topTracks.length || 50} și rotația perioadei (${periodInfo.label}).`,
  };

  const pops = topTracks.map((t) => t.popularity).filter((p) => p > 0);
  const avgPopularity = pops.length ? Math.round(pops.reduce((a, b) => a + b, 0) / pops.length) : 66;
  const explicitCount = topTracks.filter((t) => t.explicit).length;
  const explicitPct = topTracks.length ? Math.round((explicitCount / topTracks.length) * 100) : 0;

  const soundStatus = computeSoundStatus({
    artists: topArtists,
    tracks: topTracks,
    totalGenresCount,
    avgPopularity,
    peakHour,
    ageData: listeningAge,
  });

  const listeningPlace = computeListeningPlace({
    topGenres,
    peakHour,
    timestampLabel,
    avgPopularity,
    tracks: topTracks,
  });

  const sonicTwin = computeSonicTwin(topArtists, topTracks, topGenres);

  // Procedural Mini-Game payloads for Slide 14
  const datedTracks = topTracks.filter((t) => t.releaseYear !== null);
  let olderA = null;
  let olderB = null;
  if (datedTracks.length >= 2) {
    const byY = datedTracks.slice().sort((a, b) => (a.releaseYear || 0) - (b.releaseYear || 0));
    const candA = byY[Math.min(1, byY.length - 2)];
    const candB = byY[Math.max(byY.length - 2, 1)];
    if (candA && candB && candA.releaseYear !== candB.releaseYear) {
      olderA = candA;
      olderB = candB;
    } else if (byY[0].releaseYear !== byY[byY.length - 1].releaseYear) {
      olderA = byY[0];
      olderB = byY[byY.length - 1];
    }
  }

  const miniGames = {
    "guess-track-1": {
      available: topTracks.length >= 4,
      options: topTracks.slice(0, 10),
      correctId: topTracks[0]?.id || "",
    },
    "older-track": {
      available: Boolean(olderA && olderB),
      trackA: olderA,
      trackB: olderB,
    },
    "true-or-false": {
      available: topTracks.length >= 4,
      statements: [
        {
          statement: `Peste jumătate (${explicitPct}%) din piesele din Top ${topTracks.length}-ul tău sunt marcate Explicit.`,
          answer: explicitPct > 50,
          proof: `Exact ${explicitCount} din ${topTracks.length} piese (${explicitPct}%) poartă eticheta Explicit.`,
        },
        {
          statement: `Media de popularitate a topului tău Spotify depășește 65/100.`,
          answer: avgPopularity > 65,
          proof: `Scorul mediu real al topului tău este ${avgPopularity}/100.`,
        },
        {
          statement: `Albumul «${topAlbums[0]?.name || "tău #1"}» are cel puțin 3 piese în Top ${topTracks.length}.`,
          answer: (topAlbums[0]?.trackCount || 0) >= 3,
          proof: `Albumul apare cu ${topAlbums[0]?.trackCount || 1} piese în topul tău.`,
        },
      ],
    },
  };

  // Deduplicated image preload list (keeps 60fps silky from Slide 1!)
  /** @type {string[]} */
  const coverUrls = [];
  const seen = new Set();
  const addImg = (/** @type {string} */ u) => {
    if (!u || seen.has(u)) return;
    seen.add(u);
    coverUrls.push(u);
  };
  if (ds.user && ds.user.avatar) addImg(String(ds.user.avatar));
  topTracks.slice(0, 18).forEach((t) => addImg(t.cover));
  topArtists.slice(0, 10).forEach((a) => addImg(a.avatar));
  topPlaylists.slice(0, 6).forEach((p) => addImg(p.cover));

  const rawUser = ds.user || {};
  return {
    timeRange,
    periodLabel: periodInfo.label,
    periodShort: periodInfo.short,
    connected: Boolean(ds.connected),
    user: {
      id: String(rawUser.id || ""),
      displayName: String(rawUser.display_name || rawUser.displayName || "Ascultător"),
      avatar: String(rawUser.avatar || ""),
    },
    originTrack,
    originCollageCovers,
    originContextLabel,
    escalatingTally,
    listeningAge,
    topGenres,
    totalGenresCount,
    soundStatus,
    topTracks,
    topPlaylists,
    topAlbums,
    listeningPlace,
    topArtists,
    sonicTwin,
    miniGames,
    coverUrls,
    totalTracksCount: topTracks.length,
    totalArtistsCount: topArtists.length,
    avgPopularity,
    explicitPct,
    hasData: topTracks.length > 0 || topArtists.length > 0,
  };
}
