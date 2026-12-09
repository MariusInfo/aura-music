/* ============================================================================
 * AURA MUSIC — SPOTIFY-ONLY WEEKLY LISTENING REPORT & MONTHLY WRAPPED
 * Authentic Spotify Mobile Weekly Stats + 8-Slide Interactive Wrapped Stories
 * + High-Res 1080px Shareable PNG Poster Exporter + Live Spotify Scrobbler.
 * ============================================================================ */
(function () {
  const el = (id) => document.getElementById(id);

  function esc(s) {
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function imgUrl(raw) {
    if (!raw) return typeof DEFAULT_COVER_SVG !== "undefined" ? DEFAULT_COVER_SVG : "";
    if (typeof resolveCoverSrc === "function") return resolveCoverSrc(raw);
    if (raw.startsWith("http")) return `/api/proxy-image?url=${encodeURIComponent(raw)}`;
    return raw;
  }

  function formatSyncAgo(ts) {
    if (!ts) return "Nesincronizat încă";
    const diff = Math.max(0, Math.floor(Date.now() / 1000 - ts));
    if (diff < 60) return "Sincronizat acum";
    if (diff < 3600) return `Sincronizat acum ${Math.floor(diff / 60)} min`;
    return `Sincronizat acum ${Math.floor(diff / 3600)}h`;
  }

  const WRAPPED_PALETTES = {
    acid: {
      name: "Acid Green",
      bg1: "#071a10",
      bg2: "#0a0e12",
      c1: "#1db954",
      c2: "#bef264",
      c3: "#06b6d4",
      text: "#ffffff",
    },
    pink: {
      name: "Electric Pink",
      bg1: "#250821",
      bg2: "#0c0916",
      c1: "#ec4899",
      c2: "#a855f7",
      c3: "#fb923c",
      text: "#ffffff",
    },
    cyan: {
      name: "Cyber Cyan",
      bg1: "#061b29",
      bg2: "#090d1a",
      c1: "#06b6d4",
      c2: "#6366f1",
      c3: "#34d399",
      text: "#ffffff",
    },
    gold: {
      name: "Midnight Gold",
      bg1: "#1f1506",
      bg2: "#090b10",
      c1: "#fbbf24",
      c2: "#f97316",
      c3: "#fde047",
      text: "#ffffff",
    },
  };

  const GENRE_COLORS = ["#1db954", "#ec4899", "#38bdf8", "#fbbf24", "#a855f7", "#fb7185"];

  const st = {
    mode: "weekly", // "weekly" | "wrapped"
    selectedWeek: "",
    selectedMonth: "",
    weeklyData: null,
    wrappedData: null,
    loading: false,
    loadReqId: 0,
    // Story player state
    storyOpen: false,
    storySlide: 0,
    storyCount: 8,
    storyPaused: false,
    storyPalette: "acid",
    storyTimer: null,
    storyProgress: 0,
    // Scrobbler state (Spotify Live only)
    scrobbleTrackKey: "",
    scrobbleTrackMeta: null,
    scrobbleAccumSec: 0,
    scrobbleSentForPlay: false,
    scrobbleLastPosSec: -1,
    scrobbleLastTickTs: 0,
  };

  // ==========================================================================
  // DATA FETCHING (SPOTIFY-ONLY ENDPOINTS)
  // ==========================================================================
  async function loadCurrentModeData(forceSync = false) {
    const reqId = ++st.loadReqId;
    const reqMode = st.mode;
    st.loading = true;
    const body = el("spStatsBody");
    const syncBtn = el("btnSpStatsSync");
    if (syncBtn) syncBtn.classList.add("is-spinning");
    if (body && ((reqMode === "weekly" && !st.weeklyData) || (reqMode === "wrapped" && !st.wrappedData) || forceSync)) {
      body.innerHTML = `<div class="spw-loading-box"><div class="spw-spinner"></div><span>Se sincronizează datele din contul tău Spotify...</span></div>`;
    }

    try {
      if (reqMode === "weekly") {
        const qs = new URLSearchParams();
        if (st.selectedWeek) qs.set("week", st.selectedWeek);
        qs.set("sync", "true");
        if (forceSync) qs.set("force_sync", "true");
        const r = await fetch(`/api/spotify/stats/weekly?${qs.toString()}`);
        const d = await r.json();
        if (reqId !== st.loadReqId) return;
        if (!r.ok) throw new Error(d.detail || "Eroare la încărcarea raportului Spotify.");
        st.weeklyData = d;
        st.selectedWeek = d.week_key || "";
        populatePeriodSelectors();
        renderWeeklyView(d);
      } else {
        const qs = new URLSearchParams();
        if (st.selectedMonth) qs.set("month", st.selectedMonth);
        qs.set("sync", "true");
        if (forceSync) qs.set("force_sync", "true");
        const r = await fetch(`/api/spotify/stats/wrapped?${qs.toString()}`);
        const d = await r.json();
        if (reqId !== st.loadReqId) return;
        if (!r.ok) throw new Error(d.detail || "Eroare la încărcarea Spotify Wrapped Lunar.");
        st.wrappedData = d;
        st.selectedMonth = d.month_key || "";
        populatePeriodSelectors();
        renderWrappedDashboard(d);
      }
      if (forceSync && typeof window.showToast === "function") {
        window.showToast("Datele Spotify (telefon + desktop) au fost sincronizate!");
      }
    } catch (err) {
      if (reqId !== st.loadReqId) return;
      if (body) body.innerHTML = `<div class="empty-box">${esc(err.message || "Conectează contul Spotify pentru a vedea raportul.")}</div>`;
    } finally {
      if (reqId === st.loadReqId) {
        st.loading = false;
        if (syncBtn) syncBtn.classList.remove("is-spinning");
      }
    }
  }

  function populatePeriodSelectors() {
    const wSel = el("spStatsWeekSelect");
    const mSel = el("spStatsMonthSelect");
    if (wSel) {
      wSel.hidden = st.mode !== "weekly";
      if (st.weeklyData && Array.isArray(st.weeklyData.available_weeks)) {
        wSel.innerHTML = st.weeklyData.available_weeks
          .map((w) => `<option value="${esc(w.key)}" ${w.key === st.selectedWeek ? "selected" : ""}>${esc(w.label)} (${esc(w.range)})</option>`)
          .join("");
      }
    }
    if (mSel) {
      mSel.hidden = st.mode !== "wrapped";
      if (st.wrappedData && Array.isArray(st.wrappedData.available_months)) {
        mSel.innerHTML = st.wrappedData.available_months
          .map((m) => `<option value="${esc(m.key)}" ${m.key === st.selectedMonth ? "selected" : ""}>${esc(m.label)}${m.is_current ? " (Luna curentă)" : ""}</option>`)
          .join("");
      }
    }
  }

  function setStatsMode(mode) {
    st.mode = mode === "wrapped" ? "wrapped" : "weekly";
    if (el("btnSpModeWeekly")) el("btnSpModeWeekly").classList.toggle("active", st.mode === "weekly");
    if (el("btnSpModeWrapped")) el("btnSpModeWrapped").classList.toggle("active", st.mode === "wrapped");
    populatePeriodSelectors();
    loadCurrentModeData(false);
  }

  // ==========================================================================
  // 1. WEEKLY LISTENING REPORT RENDERER (SPOTIFY MOBILE STYLE)
  // ==========================================================================
  function renderDeltaPill(delta) {
    if (delta === "NEW") return `<span class="spw-delta new">NEW</span>`;
    if (delta === "TOP") return `<span class="spw-delta top">TOP 4W</span>`;
    if (typeof delta === "number") {
      if (delta > 0) return `<span class="spw-delta up">▲ ${delta}</span>`;
      if (delta < 0) return `<span class="spw-delta down">▼ ${Math.abs(delta)}</span>`;
      return `<span class="spw-delta flat">•</span>`;
    }
    return "";
  }

  function renderWeeklyView(d) {
    const body = el("spStatsBody");
    if (!body || !d) return;
    const sum = d.summary || {};
    const hl = d.highlight || {};
    const topAr = d.top_artist;
    const topTr = d.top_track;
    const tod = d.time_of_day || { morning: 0, afternoon: 0, evening: 0, night: 0 };
    const todTot = Math.max(1, tod.morning + tod.afternoon + tod.evening + tod.night);

    let deltaHtml = `<span class="spw-hero-delta neutral">Săptămână activă Spotify</span>`;
    if (typeof sum.delta_pct === "number") {
      if (sum.delta_pct > 0) deltaHtml = `<span class="spw-hero-delta up">↑ +${sum.delta_pct}% față de săpt. trecută</span>`;
      else if (sum.delta_pct < 0) deltaHtml = `<span class="spw-hero-delta down">↓ ${sum.delta_pct}% față de săpt. trecută</span>`;
      else deltaHtml = `<span class="spw-hero-delta neutral">= La fel ca săpt. trecută</span>`;
    }

    const dailyBarsHtml = (d.daily_bars || [])
      .map((b) => {
        const hPct = b.minutes > 0 ? Math.max(12, b.pct) : 4;
        return `<div class="spw-day-col ${b.is_peak ? "is-peak" : ""} ${b.is_today ? "is-today" : ""}" title="${esc(b.day_full)} (${b.date}): ${b.minutes} min">
          <span class="spw-day-val tnum">${b.minutes > 0 ? b.minutes : ""}</span>
          <div class="spw-day-track">
            <div class="spw-day-bar" style="height:${hPct}%"></div>
          </div>
          <span class="spw-day-lbl">${esc(b.day_short)}</span>
        </div>`;
      })
      .join("");

    const todRows = [
      { lbl: "Dimineață", sub: "06–12", val: tod.morning, col: "#fbbf24" },
      { lbl: "După-amiază", sub: "12–18", val: tod.afternoon, col: "#38bdf8" },
      { lbl: "Seară", sub: "18–22", val: tod.evening, col: "var(--accent)" },
      { lbl: "Noapte", sub: "22–06", val: tod.night, col: "#a855f7" },
    ]
      .map((row) => {
        const pct = Math.round((row.val / todTot) * 100);
        return `<div class="spw-tod-row">
          <div class="spw-tod-lbl"><strong>${row.lbl}</strong><span>${row.sub}</span></div>
          <div class="spw-tod-track"><div class="spw-tod-fill" style="width:${row.val > 0 ? Math.max(6, pct) : 0}%;background:${row.col}"></div></div>
          <span class="spw-tod-val tnum">${row.val}m</span>
        </div>`;
      })
      .join("");

    const topArtistsHtml = (d.top_artists || []).slice(0, 8)
      .map(
        (a) => `<div class="spw-rank-row" data-spw-artist-id="${esc(a.id || "")}">
          <span class="spw-rank-num tnum">${a.rank}</span>
          <img class="spw-rank-img round" src="${esc(imgUrl(a.avatar))}" alt="" loading="lazy" />
          <div class="spw-rank-meta">
            <div class="spw-rank-title">${esc(a.name)}</div>
            <div class="spw-rank-sub">${a.plays > 0 ? `${a.plays} redări • ${a.minutes} min` : (a.genres && a.genres.length ? esc(a.genres.slice(0, 2).join(", ")) : "Top Spotify 4 săpt.")}</div>
          </div>
          ${renderDeltaPill(a.delta)}
        </div>`
      )
      .join("") || `<div class="spw-empty-mini">Ascultă muzică pe Spotify pentru a-ți vedea Top Artiștii săptămânii.</div>`;

    const topTracksHtml = (d.top_tracks || []).slice(0, 8)
      .map(
        (t) => `<div class="spw-rank-row spw-track-click" data-spw-track-uri="${esc(t.uri || "")}">
          <span class="spw-rank-num tnum">${t.rank}</span>
          <img class="spw-rank-img" src="${esc(imgUrl(t.cover))}" alt="" loading="lazy" />
          <div class="spw-rank-meta">
            <div class="spw-rank-title">${esc(t.title)}</div>
            <div class="spw-rank-sub">${esc(t.artist)}${t.plays > 0 ? ` • ${t.plays}×` : ""}</div>
          </div>
          ${renderDeltaPill(t.delta)}
          <button type="button" class="spw-mini-play" title="Redă pe Spotify Live">▶</button>
        </div>`
      )
      .join("") || `<div class="spw-empty-mini">Ascultă muzică pe Spotify pentru a-ți vedea Top Melodiile săptămânii.</div>`;

    const genresHtml = (d.top_genres || [])
      .map(
        (g, idx) => `<span class="spw-genre-chip" style="--gc:${GENRE_COLORS[idx % GENRE_COLORS.length]}">
          <span class="spw-g-dot"></span>
          <span>${esc(g.name)}</span>
          ${g.pct ? `<strong class="tnum">${g.pct}%</strong>` : ""}
        </span>`
      )
      .join("");

    body.innerHTML = `
      <!-- Spotify Mobile Listening Stats Hero -->
      <div class="spw-weekly-hero">
        <div class="spw-wh-left">
          <div class="spw-wh-kicker">
            <span class="spw-sp-dot"></span>
            <span>RAPORT SĂPTĂMÂNAL SPOTIFY • ${esc(d.range_label || "")}</span>
          </div>
          <div class="spw-wh-big-row">
            <span class="spw-wh-big-num tnum">${(sum.minutes || 0).toLocaleString("ro-RO")}</span>
            <span class="spw-wh-big-unit">minute ascultate</span>
          </div>
          <div class="spw-wh-meta-row">
            ${deltaHtml}
            <span class="spw-sync-stamp">${esc(formatSyncAgo(d.last_sync_at))}</span>
          </div>
          <div class="spw-wh-kpis">
            <div class="spw-mini-kpi"><strong class="tnum">${sum.plays || 0}</strong><span>Redări</span></div>
            <div class="spw-mini-kpi"><strong class="tnum">${sum.unique_artists || 0}</strong><span>Artiști</span></div>
            <div class="spw-mini-kpi"><strong class="tnum">${sum.unique_tracks || 0}</strong><span>Melodii</span></div>
            <div class="spw-mini-kpi"><strong class="tnum">${sum.active_days || 0}/7</strong><span>Zile active</span></div>
          </div>
        </div>

        <!-- Spotify Mobile Weekly Milestone Highlight Card -->
        <div class="spw-highlight-card" style="--hl-col:${esc(hl.accent || "var(--accent)")}">
          <div class="spw-hl-top">
            <span class="spw-hl-kicker">${esc(hl.kicker || "HIGHLIGHT")}</span>
            <span class="spw-hl-badge tnum">${esc(hl.badge || "SPOTIFY")}</span>
          </div>
          <h3 class="spw-hl-title">${esc(hl.title || "")}</h3>
          <p class="spw-hl-desc">${esc(hl.desc || "")}</p>
          <button type="button" class="spw-open-wrapped-link" id="btnSpwJumpToMonthly">
            <span>Deschide Wrapped Lunar ✨</span>
            <span>→</span>
          </button>
        </div>
      </div>

      ${d.using_spotify_fallback ? `<div class="spw-info-banner">Contul tău Spotify tocmai a fost sincronizat — afișăm Topul tău oficial din ultimele 4 săptămâni până când acumulezi redări în săptămâna selectată.</div>` : ""}

      <!-- Dual #1 Spotlight Cards (Top Artist + Top Song) -->
      <div class="spw-spot-grid">
        <div class="spw-spot-card artist-spot" ${topAr && topAr.id ? `data-spw-artist-id="${esc(topAr.id)}"` : ""}>
          <div class="spw-spot-tag">#1 ARTISTUL SĂPTĂMÂNII</div>
          ${topAr
            ? `<div class="spw-spot-content">
                <img class="spw-spot-img round" src="${esc(imgUrl(topAr.avatar))}" alt="" />
                <div class="spw-spot-meta">
                  <h4>${esc(topAr.name)}</h4>
                  <p>${topAr.plays > 0 ? `${topAr.plays} redări • ${topAr.minutes} minute` : "Top Artist pe contul tău Spotify"}</p>
                  ${topAr.genres && topAr.genres.length ? `<div class="spw-spot-sub">${esc(topAr.genres.slice(0, 3).join(" • "))}</div>` : ""}
                </div>
              </div>`
            : `<div class="spw-empty-mini">Niciun artist înregistrat încă în această săptămână.</div>`}
        </div>

        <div class="spw-spot-card track-spot">
          <div class="spw-spot-tag">#1 MELODIA SĂPTĂMÂNII</div>
          ${topTr
            ? `<div class="spw-spot-content">
                <img class="spw-spot-img" src="${esc(imgUrl(topTr.cover))}" alt="" />
                <div class="spw-spot-meta">
                  <h4>${esc(topTr.title)}</h4>
                  <p>${esc(topTr.artist)}</p>
                  <div class="spw-spot-actions">
                    <button type="button" class="mini-btn emerald-solid" id="btnSpwPlayTop1">▶ Redă acum</button>
                    <button type="button" class="mini-btn ghost" id="btnSpwDlTop1">⬇ Convertor</button>
                    ${topTr.plays > 0 ? `<span class="spw-spot-cnt tnum">${topTr.plays}× • ${topTr.minutes} min</span>` : ""}
                  </div>
                </div>
              </div>`
            : `<div class="spw-empty-mini">Nicio melodie înregistrată încă în această săptămână.</div>`}
        </div>
      </div>

      <!-- Daily Rhythm Chart (Mon-Sun) + Listening Clock -->
      <div class="spw-charts-grid">
        <div class="spw-panel">
          <div class="spw-panel-head">
            <div>
              <h4>Ritmul Săptămânii (Luni – Duminică)</h4>
              <span>Ziua de vârf: <strong>${esc(sum.peak_day_name || "—")}</strong></span>
            </div>
            <span class="spw-pill-tag tnum">${sum.minutes || 0} min</span>
          </div>
          <div class="spw-daily-chart">${dailyBarsHtml}</div>
        </div>

        <div class="spw-panel">
          <div class="spw-panel-head">
            <div>
              <h4>Ceasul Tău Spotify</h4>
              <span>Ora de vârf: <strong>${String(sum.peak_hour ?? 20).padStart(2, "0")}:00</strong></span>
            </div>
            <span class="spw-pill-tag">24H</span>
          </div>
          <div class="spw-tod-stack">${todRows}</div>
        </div>
      </div>

      ${genresHtml ? `<div class="spw-panel"><div class="spw-panel-head"><h4>Genurile Tale Săptămâna Aceasta</h4></div><div class="spw-genres-row">${genresHtml}</div></div>` : ""}

      <!-- Top Artists & Top Songs Leaderboards -->
      <div class="spw-lists-grid">
        <div class="spw-panel">
          <div class="spw-panel-head">
            <h4>Top Artiști ai Săptămânii</h4>
            <span>Click pt. discografie</span>
          </div>
          <div class="spw-rank-list">${topArtistsHtml}</div>
        </div>

        <div class="spw-panel">
          <div class="spw-panel-head">
            <h4>Top Melodii ale Săptămânii</h4>
            <span>Click pt. redare live</span>
          </div>
          <div class="spw-rank-list">${topTracksHtml}</div>
        </div>
      </div>
    `;

    bindRenderedInteractions(body, topTr);
    if (el("btnSpwJumpToMonthly")) {
      el("btnSpwJumpToMonthly").onclick = () => setStatsMode("wrapped");
    }
  }

  // ==========================================================================
  // 2. MONTHLY SPOTIFY WRAPPED DASHBOARD RENDERER
  // ==========================================================================
  function renderWrappedDashboard(d) {
    const body = el("spStatsBody");
    if (!body || !d) return;
    const sum = d.summary || {};
    const pers = d.personality || { code: "VIBE", title: "Curatorul de Vibe-uri", desc: "", traits: [], color: "#1db954" };
    const topAr = d.top_artist;
    const topTr = d.top_track;

    const calHtml = (d.month_calendar || [])
      .map((c) => {
        const lvl = c.minutes >= 60 ? "l3" : c.minutes >= 20 ? "l2" : c.minutes > 0 ? "l1" : "";
        return `<div class="spw-cal-day ${lvl}" title="${c.date}: ${c.minutes} min ascultate"><span>${c.day}</span></div>`;
      })
      .join("");

    const genresHtml = (d.top_genres || [])
      .map(
        (g, idx) => `<div class="spw-wr-genre-row">
          <span class="spw-wr-g-rank tnum">#${idx + 1}</span>
          <span class="spw-wr-g-name">${esc(g.name)}</span>
          <div class="spw-wr-g-track"><div class="spw-wr-g-fill" style="width:${Math.max(12, g.pct || 20)}%;background:${GENRE_COLORS[idx % GENRE_COLORS.length]}"></div></div>
          <span class="spw-wr-g-pct tnum">${g.pct || 0}%</span>
        </div>`
      )
      .join("") || `<div class="spw-empty-mini">Genurile apar automat după sincronizarea artiștilor tăi Spotify.</div>`;

    const topArtistsHtml = (d.top_artists || []).slice(0, 8)
      .map(
        (a) => `<div class="spw-rank-row" data-spw-artist-id="${esc(a.id || "")}">
          <span class="spw-rank-num tnum">${a.rank}</span>
          <img class="spw-rank-img round" src="${esc(imgUrl(a.avatar))}" alt="" loading="lazy" />
          <div class="spw-rank-meta">
            <div class="spw-rank-title">${esc(a.name)}</div>
            <div class="spw-rank-sub">${a.plays > 0 ? `${a.plays} redări • ${a.minutes} min` : (a.genres && a.genres.length ? esc(a.genres.slice(0, 2).join(", ")) : "Top Spotify Luna Aceasta")}</div>
          </div>
        </div>`
      )
      .join("") || `<div class="spw-empty-mini">Niciun artist înregistrat încă pentru această lună.</div>`;

    const topTracksHtml = (d.top_tracks || []).slice(0, 8)
      .map(
        (t) => `<div class="spw-rank-row spw-track-click" data-spw-track-uri="${esc(t.uri || "")}">
          <span class="spw-rank-num tnum">${t.rank}</span>
          <img class="spw-rank-img" src="${esc(imgUrl(t.cover))}" alt="" loading="lazy" />
          <div class="spw-rank-meta">
            <div class="spw-rank-title">${esc(t.title)}</div>
            <div class="spw-rank-sub">${esc(t.artist)}${t.plays > 0 ? ` • ${t.plays}×` : ""}</div>
          </div>
          <button type="button" class="spw-mini-play" title="Redă pe Spotify Live">▶</button>
        </div>`
      )
      .join("") || `<div class="spw-empty-mini">Nicio melodie înregistrată încă pentru această lună.</div>`;

    body.innerHTML = `
      <!-- Explosive Monthly Wrapped Hero Banner -->
      <div class="spw-wrapped-hero">
        <div class="spw-wr-orb o1"></div>
        <div class="spw-wr-orb o2"></div>
        <div class="spw-wr-hero-inner">
          <div class="spw-wr-kicker">SPOTIFY WRAPPED LUNAR • ${esc(String(d.month_label || "").toUpperCase())}</div>
          <h2 class="spw-wr-headline">Recapitularea Ta Muzicală pe ${esc(d.month_label || "")}</h2>
          <p class="spw-wr-sub">${esc(sum.fun_compare || "")}</p>
          <div class="spw-wr-ctas">
            <button type="button" class="spw-launch-stories-btn" id="btnSpwStartStories">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><polygon points="6 4 20 12 6 20 6 4"/></svg>
              <span>Pornește Dynamic Wrapped (22–26 Slide-uri)</span>
            </button>
            <button type="button" class="spw-poster-cta" id="btnSpwRemixQuick">
              <span>🎲 Alt Vibe (Remix)</span>
            </button>
            <button type="button" class="spw-poster-cta" id="btnSpwPosterQuick">
              <span>📷 Poster PNG</span>
            </button>
          </div>
        </div>
        <div class="spw-wr-hero-stats">
          <div class="spw-wr-hstat"><strong class="tnum">${(sum.minutes || 0).toLocaleString("ro-RO")}</strong><span>Minute</span></div>
          <div class="spw-wr-hstat"><strong class="tnum">${sum.plays || 0}</strong><span>Redări</span></div>
          <div class="spw-wr-hstat"><strong class="tnum">${sum.unique_artists || 0}</strong><span>Artiști</span></div>
          <div class="spw-wr-hstat"><strong class="tnum">${sum.active_days || 0}</strong><span>Zile Active</span></div>
        </div>
      </div>

      <!-- Listening Personality + Monthly Calendar -->
      <div class="spw-charts-grid">
        <div class="spw-personality-card" style="--pers-col:${esc(pers.color || "var(--accent)")}">
          <div class="spw-pers-top">
            <span class="spw-pers-code">${esc(pers.code)}</span>
            <span class="spw-pers-badge">${esc(pers.badge || "PERSONALITATE SPOTIFY")}</span>
          </div>
          <h4>${esc(pers.title)}</h4>
          <p>${esc(pers.desc)}</p>
          <div class="spw-pers-traits">
            ${(pers.traits || []).map((tr) => `<span>${esc(tr)}</span>`).join("")}
          </div>
        </div>

        <div class="spw-panel">
          <div class="spw-panel-head">
            <div>
              <h4>Calendarul Lunii (${esc(d.month_label || "")})</h4>
              <span>Ziua de vârf: <strong>${esc(sum.peak_date || sum.peak_day_name || "—")}${sum.peak_date_minutes ? ` (${sum.peak_date_minutes} min)` : ""}</strong></span>
            </div>
            <span class="spw-pill-tag">${esc(sum.top_genre || "Spotify")}</span>
          </div>
          <div class="spw-cal-grid">${calHtml}</div>
        </div>
      </div>

      <!-- Top #1 Artist & Track + Top Genres -->
      <div class="spw-spot-grid">
        <div class="spw-spot-card artist-spot" ${topAr && topAr.id ? `data-spw-artist-id="${esc(topAr.id)}"` : ""}>
          <div class="spw-spot-tag">#1 ARTISTUL LUNII ${sum.top_artist_share_pct ? `• ${sum.top_artist_share_pct}% DIN TIMP` : ""}</div>
          ${topAr
            ? `<div class="spw-spot-content">
                <img class="spw-spot-img round" src="${esc(imgUrl(topAr.avatar))}" alt="" />
                <div class="spw-spot-meta">
                  <h4>${esc(topAr.name)}</h4>
                  <p>${topAr.plays > 0 ? `${topAr.plays} redări • ${topAr.minutes} minute` : "Artistul #1 pe ultimele 4 săptămâni"}</p>
                  ${topAr.genres && topAr.genres.length ? `<div class="spw-spot-sub">${esc(topAr.genres.slice(0, 3).join(" • "))}</div>` : ""}
                </div>
              </div>`
            : `<div class="spw-empty-mini">Fără date încă.</div>`}
        </div>

        <div class="spw-spot-card track-spot">
          <div class="spw-spot-tag">#1 MELODIA LUNII</div>
          ${topTr
            ? `<div class="spw-spot-content">
                <img class="spw-spot-img" src="${esc(imgUrl(topTr.cover))}" alt="" />
                <div class="spw-spot-meta">
                  <h4>${esc(topTr.title)}</h4>
                  <p>${esc(topTr.artist)}</p>
                  <div class="spw-spot-actions">
                    <button type="button" class="mini-btn emerald-solid" id="btnSpwPlayTop1">▶ Redă acum</button>
                    <button type="button" class="mini-btn ghost" id="btnSpwDlTop1">⬇ Convertor</button>
                    ${topTr.plays > 0 ? `<span class="spw-spot-cnt tnum">${topTr.plays}× • ${topTr.minutes} min</span>` : ""}
                  </div>
                </div>
              </div>`
            : `<div class="spw-empty-mini">Fără date încă.</div>`}
        </div>
      </div>

      <div class="spw-panel">
        <div class="spw-panel-head">
          <h4>Universul Tău de Genuri</h4>
          <span>Top 6 genuri Spotify</span>
        </div>
        <div class="spw-wr-genres-stack">${genresHtml}</div>
      </div>

      <div class="spw-lists-grid">
        <div class="spw-panel">
          <div class="spw-panel-head"><h4>Top Artiști ai Lunii</h4><span>Click pt. discografie</span></div>
          <div class="spw-rank-list">${topArtistsHtml}</div>
        </div>
        <div class="spw-panel">
          <div class="spw-panel-head"><h4>Top Melodii ale Lunii</h4><span>Click pt. redare live</span></div>
          <div class="spw-rank-list">${topTracksHtml}</div>
        </div>
      </div>
    `;

    bindRenderedInteractions(body, topTr);
    if (el("btnSpwStartStories")) {
      el("btnSpwStartStories").onclick = () => {
        if (window.AuraFX) window.AuraFX.magic(el("btnSpwStartStories"), "#1ed760");
        openWrappedStories();
      };
    }
    if (el("btnSpwRemixQuick")) {
      el("btnSpwRemixQuick").onclick = () => {
        if (window.AuraFX) window.AuraFX.magic(el("btnSpwRemixQuick"), "#ec4899");
        openWrappedStories({ skipLaunch: false });
      };
    }
    if (el("btnSpwPosterQuick")) {
      el("btnSpwPosterQuick").onclick = () => {
        if (window.AuraFX) window.AuraFX.magic(el("btnSpwPosterQuick"), "#38bdf8");
        exportShareCardPng("wrapped", st.storyPalette);
      };
    }
    // Warm up Wrapped soundtrack preview URLs silently in background while user views stats
    if (st.wrappedData) {
      wrappedDJ.prefetchSoundtrack(st.wrappedData).catch(() => {});
    }
  }

  function bindRenderedInteractions(root, topTr) {
    root.querySelectorAll("[data-spw-artist-id]").forEach((node) => {
      const aid = node.dataset.spwArtistId;
      if (!aid) return;
      node.style.cursor = "pointer";
      node.onclick = () => {
        if (window.AuraSpotifyBridge) window.AuraSpotifyBridge.openArtist(aid);
      };
    });
    root.querySelectorAll("[data-spw-track-uri]").forEach((node) => {
      const uri = node.dataset.spwTrackUri;
      if (!uri) return;
      node.onclick = () => {
        if (window.AuraSpotifyBridge) window.AuraSpotifyBridge.playTracks([uri]);
      };
    });
    if (el("btnSpwPlayTop1") && topTr && topTr.uri) {
      el("btnSpwPlayTop1").onclick = (e) => {
        e.stopPropagation();
        if (window.AuraSpotifyBridge) window.AuraSpotifyBridge.playTracks([topTr.uri]);
      };
    }
    if (el("btnSpwDlTop1") && topTr) {
      el("btnSpwDlTop1").onclick = (e) => {
        e.stopPropagation();
        if (window.AuraSpotifyBridge) window.AuraSpotifyBridge.sendTrackToConverter(topTr);
      };
    }
  }

  // ==========================================================================
  // 3. ANNUAL-STYLE SPOTIFY WRAPPED: BACKGROUND SOUNDTRACK DJ + BEAT CANVAS
  //    + CHOREOGRAPHED SWITCH CURTAINS + DRAMATIC REVEALS
  // ==========================================================================
  const TRANSITION_STYLES = ["tr-wipe-diag", "tr-iris", "tr-curtain-up", "tr-zoom-punch"];
  const SLIDE_CANVAS_COLORS = [
    ["#1db954", "#bef264", "#ec4899"], // 0 Intro
    ["#fbbf24", "#f97316", "#bef264"], // 1 Minutes
    ["#ec4899", "#a855f7", "#38bdf8"], // 2 Genres
    ["#a855f7", "#ec4899", "#38bdf8"], // 3 Artist #1
    ["#1db954", "#34d399", "#bef264"], // 4 Track #1
    ["#38bdf8", "#1db954", "#818cf8"], // 5 Rhythm
    ["#f43f5e", "#ec4899", "#fbbf24"], // 6 Personality
    ["#1db954", "#38bdf8", "#ec4899"], // 7 Poster
  ];

  // --- Dual-Deck Smooth Crossfade Soundtrack DJ + Beat Analyser ---
  const wrappedDJ = {
    decks: [null, null],
    activeIdx: 0,
    muted: false,
    ctx: null,
    analyser: null,
    freqBuf: null,
    currentTrackKey: "",
    previewMap: new Map(), // trackKey -> { url, track }
    _prefetchPromise: null,
    _preloadedSlide0: null,
    fadeRaf: null,
    targetVol: 0.88,
    beatLevel: 0,

    _ensureDecks() {
      if (!this.decks[0]) {
        for (let i = 0; i < 2; i++) {
          const a = new Audio();
          a.crossOrigin = "anonymous";
          a.loop = true;
          a.preload = "auto";
          a.volume = 0;
          this.decks[i] = a;
        }
      }
      if (!this.ctx) {
        try {
          const AC = window.AudioContext || window.webkitAudioContext;
          if (AC) {
            this.ctx = new AC();
            this.analyser = this.ctx.createAnalyser();
            this.analyser.fftSize = 128;
            this.analyser.smoothingTimeConstant = 0.78;
            this.freqBuf = new Uint8Array(this.analyser.frequencyBinCount);
            this.decks.forEach((a) => {
              const src = this.ctx.createMediaElementSource(a);
              src.connect(this.analyser);
            });
            this.analyser.connect(this.ctx.destination);
          }
        } catch (_) {}
      }
      if (this.ctx && this.ctx.state === "suspended") {
        this.ctx.resume().catch(() => {});
      }
    },

    getBeatEnergy() {
      if (this.muted || st.storyPaused || !this.analyser || !this.freqBuf) {
        this.beatLevel *= 0.9;
        return this.beatLevel;
      }
      try {
        this.analyser.getByteFrequencyData(this.freqBuf);
        let bass = 0;
        for (let i = 0; i < 10; i++) bass += this.freqBuf[i];
        const norm = Math.min(1, bass / (10 * 215));
        this.beatLevel = this.beatLevel * 0.65 + norm * 0.35;
        return this.beatLevel;
      } catch (_) {
        return 0;
      }
    },

    async prefetchSoundtrack(wrappedData) {
      if (this._prefetchPromise) return this._prefetchPromise;
      const tracks = (wrappedData && wrappedData.top_tracks) || [];
      const topArName = (wrappedData && wrappedData.top_artist && wrappedData.top_artist.name || "").toLowerCase();
      // Pick up to 4 distinct tracks from user's top list (prioritize #1, #2, #3, and a #1 artist track)
      const picks = [];
      const seen = new Set();
      const addPick = (tr) => {
        if (!tr || !tr.title) return;
        const k = `${(tr.artist || "").toLowerCase()}|${tr.title.toLowerCase()}`;
        if (seen.has(k)) return;
        seen.add(k);
        picks.push({ key: k, track: tr });
      };
      if (tracks[0]) addPick(tracks[0]);
      if (tracks[1]) addPick(tracks[1]);
      if (tracks[2]) addPick(tracks[2]);
      if (topArName) {
        const byTopAr = tracks.find((t) => String(t.artist || "").toLowerCase().includes(topArName));
        if (byTopAr) addPick(byTopAr);
      }
      if (tracks[3] && picks.length < 4) addPick(tracks[3]);

      const run = Promise.all(
        picks.map(async ({ key, track }) => {
          if (this.previewMap.has(key)) return;
          try {
            const qs = new URLSearchParams({ artist: track.artist || "", title: track.title || "" });
            const r = await fetch(`/api/spotify/stats/preview-url?${qs.toString()}`);
            const d = await r.json();
            if (d && d.preview_url) {
              this.previewMap.set(key, { url: d.preview_url, track });
            }
          } catch (_) {}
        })
      ).finally(() => {
        this._prefetchPromise = null;
      });
      this._prefetchPromise = run;
      return run;
    },

    async prepareFirstTrackReady(wrappedData, onProgress = null) {
      this._preloadedSlide0 = null;
      this._ensureDecks();
      if (typeof onProgress === "function") {
        onProgress(24, "Se caută coloana sonoră din Top-ul tău...", null);
      }

      // 1. Resolve preview URLs (with safety ceiling so it never hangs)
      await Promise.race([
        this.prefetchSoundtrack(wrappedData).catch(() => {}),
        new Promise((res) => setTimeout(res, 6500)),
      ]);

      const chosen = this.pickTrackForSlide(0, wrappedData);
      if (!chosen || !chosen.url) {
        if (typeof onProgress === "function") onProgress(100, "Se pornește experiența Wrapped...", null);
        return null;
      }

      if (typeof onProgress === "function") {
        const trTitle = chosen.track && chosen.track.title ? `„${chosen.track.title}”` : "melodia ta";
        const trArtist = chosen.track && chosen.track.artist ? ` — ${chosen.track.artist}` : "";
        onProgress(58, `Se încarcă melodia: ${trTitle}${trArtist}`, chosen.track);
      }

      // 2. Buffer the actual audio stream into active deck BEFORE Slide 1 starts!
      const deckIdx = this.activeIdx;
      const deck = this.decks[deckIdx];
      if (!deck) return null;

      await new Promise((resolve) => {
        let settled = false;
        const done = () => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          deck.removeEventListener("canplaythrough", done);
          deck.removeEventListener("canplay", onCanPlay);
          deck.removeEventListener("error", done);
          resolve();
        };
        const onCanPlay = () => {
          // Give a brief 120ms buffer head start after canplay so playback starts cleanly without stutter
          setTimeout(done, 120);
        };
        const timer = setTimeout(done, 4800);
        deck.addEventListener("canplaythrough", done, { once: true });
        deck.addEventListener("canplay", onCanPlay, { once: true });
        deck.addEventListener("error", done, { once: true });

        try {
          deck.pause();
          deck.volume = 0;
          deck.src = chosen.url;
          deck.currentTime = 0;
          deck.load();
          if (deck.readyState >= 3) done();
        } catch (_) {
          done();
        }
      });

      this._preloadedSlide0 = { key: chosen.key, deckIdx, track: chosen.track, url: chosen.url };
      if (typeof onProgress === "function") {
        onProgress(95, "Coloana sonoră e pregătită! Pornește show-ul...", chosen.track);
      }
      return this._preloadedSlide0;
    },

    startPreloadedSlide0(wrappedData) {
      const pre = this._preloadedSlide0;
      this._preloadedSlide0 = null;
      if (!pre || !st.storyOpen) {
        this.playForSlide(0, wrappedData);
        return;
      }
      this._ensureDecks();
      const deck = this.decks[pre.deckIdx];
      const otherDeck = this.decks[1 - pre.deckIdx];
      if (otherDeck) {
        try { otherDeck.pause(); otherDeck.volume = 0; } catch (_) {}
      }
      if (!deck) {
        this.playForSlide(0, wrappedData);
        return;
      }
      this.activeIdx = pre.deckIdx;
      this.currentTrackKey = pre.key;
      this._updateNowPlayingHud(pre.track);

      try { deck.currentTime = 0; } catch (_) {}
      deck.volume = this.muted ? 0 : Math.min(this.targetVol, 0.22);
      if (!st.storyPaused) {
        deck.play().catch(() => {});
      }

      // Fast punchy 240ms ramp-in so the beat drops right on Slide 1 reveal!
      if (this.fadeRaf) cancelAnimationFrame(this.fadeRaf);
      const startTs = performance.now();
      const dur = 240;
      const startVol = deck.volume;
      const step = (now) => {
        const t = Math.max(0, Math.min(1, (now - startTs) / dur));
        const goal = this.muted ? 0 : this.targetVol;
        deck.volume = Math.max(0, Math.min(1, startVol + (goal - startVol) * t));
        if (t < 1 && st.storyOpen) {
          this.fadeRaf = requestAnimationFrame(step);
        } else {
          this.fadeRaf = null;
        }
      };
      this.fadeRaf = requestAnimationFrame(step);
    },

    pickTrackForSlide(slideIdx, wrappedData) {
      const tracks = (wrappedData && wrappedData.top_tracks) || [];
      if (!tracks.length) return null;
      const topArName = (wrappedData && wrappedData.top_artist && wrappedData.top_artist.name || "").toLowerCase();

      let preferred = tracks[0];
      if (slideIdx <= 1 && tracks[1]) preferred = tracks[1];
      else if (slideIdx === 2 && tracks[2]) preferred = tracks[2];
      else if (slideIdx === 3 && topArName) {
        preferred = tracks.find((t) => String(t.artist || "").toLowerCase().includes(topArName)) || tracks[0];
      } else {
        preferred = tracks[0]; // Slides 4, 5, 6, 7 ride your #1 Anthem of the Month!
      }

      const keyOf = (t) => `${(t.artist || "").toLowerCase()}|${(t.title || "").toLowerCase()}`;
      const prefKey = keyOf(preferred);
      if (this.previewMap.has(prefKey)) return { key: prefKey, ...this.previewMap.get(prefKey) };
      // Fallback to first resolved track
      for (const [k, v] of this.previewMap.entries()) return { key: k, ...v };
      return null;
    },

    playForSlide(slideIdx, wrappedData) {
      if (!st.storyOpen) return;
      const chosen = this.pickTrackForSlide(slideIdx, wrappedData);
      if (!chosen || !chosen.url) return;
      this._updateNowPlayingHud(chosen.track);
      if (chosen.key === this.currentTrackKey) {
        const activeDeck = this.decks[this.activeIdx];
        if (activeDeck && activeDeck.paused && !st.storyPaused) {
          activeDeck.play().catch(() => {});
        }
        return;
      }

      this._ensureDecks();
      this.currentTrackKey = chosen.key;
      const oldIdx = this.activeIdx;
      const newIdx = 1 - oldIdx;
      this.activeIdx = newIdx;
      const oldDeck = this.decks[oldIdx];
      const newDeck = this.decks[newIdx];

      newDeck.src = chosen.url;
      newDeck.currentTime = 0;
      newDeck.volume = 0;
      if (!st.storyPaused) {
        newDeck.play().catch(() => {});
      }

      // Smooth 650ms crossfade (strictly clamped [0, 1])
      if (this.fadeRaf) cancelAnimationFrame(this.fadeRaf);
      const startTs = performance.now();
      const dur = 650;
      const startOldVol = oldDeck ? Math.max(0, Math.min(1, oldDeck.volume || 0)) : 0;
      const step = (now) => {
        const t = Math.max(0, Math.min(1, (now - startTs) / dur));
        const goal = this.muted ? 0 : this.targetVol;
        if (newDeck) newDeck.volume = Math.max(0, Math.min(1, goal * t));
        if (oldDeck) oldDeck.volume = Math.max(0, Math.min(1, startOldVol * (1 - t)));
        if (t < 1 && st.storyOpen) {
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
    },

    _updateNowPlayingHud(track) {
      const pill = el("spwNowPlayingPill");
      if (!pill || !track) return;
      pill.hidden = false;
      pill.classList.toggle("is-muted", this.muted);
      if (el("spwNpCover")) el("spwNpCover").src = imgUrl(track.cover);
      if (el("spwNpTitle")) el("spwNpTitle").textContent = track.title || "Spotify Wrapped";
      if (el("spwNpArtist")) el("spwNpArtist").textContent = track.artist || "Coloana sonoră a lunii";
    },

    setPaused(paused) {
      const d = this.decks[this.activeIdx];
      if (!d || !d.src) return;
      if (paused) d.pause();
      else d.play().catch(() => {});
    },

    toggleMute() {
      this.muted = !this.muted;
      const d = this.decks[this.activeIdx];
      if (d) d.volume = this.muted ? 0 : this.targetVol;
      if (el("btnSpwMute")) el("btnSpwMute").textContent = this.muted ? "🔇" : "🔊";
      if (el("spwNowPlayingPill")) el("spwNowPlayingPill").classList.toggle("is-muted", this.muted);
      if (window.AuraFX) window.AuraFX.mute(el("btnSpwMute"), this.muted);
    },

    stopAll() {
      if (this.fadeRaf) {
        cancelAnimationFrame(this.fadeRaf);
        this.fadeRaf = null;
      }
      this._preloadedSlide0 = null;
      this.currentTrackKey = "";
      this.beatLevel = 0;
      this.decks.forEach((d) => {
        if (d) {
          try {
            d.pause();
            d.volume = 0;
            d.removeAttribute("src");
          } catch (_) {}
        }
      });
      if (el("spwNowPlayingPill")) el("spwNowPlayingPill").hidden = true;
    },
  };

  // --- Real-Time Beat-Reactive Generative Spotify Wrapped Canvas ---
  const wrappedCanvas = {
    rafId: null,
    t: 0,
    sparks: [],

    start() {
      const cv = el("spwBgCanvas");
      if (!cv) return;
      const rect = cv.getBoundingClientRect();
      cv.width = Math.max(320, Math.round(rect.width || 440));
      cv.height = Math.max(560, Math.round(rect.height || 780));
      const ctx = cv.getContext("2d");
      if (!this.sparks.length) {
        for (let i = 0; i < 26; i++) {
          this.sparks.push({
            x: Math.random(),
            y: Math.random(),
            r: 2 + Math.random() * 4.5,
            vx: (Math.random() - 0.5) * 0.0014,
            vy: -0.0006 - Math.random() * 0.0016,
            ci: i % 3,
          });
        }
      }

      const draw = () => {
        if (!st.storyOpen) {
          this.stop();
          return;
        }
        this.rafId = requestAnimationFrame(draw);
        if (document.body.classList.contains("eco-ram-mode")) return;

        const w = cv.width, h = cv.height;
        const beat = wrappedDJ.getBeatEnergy();
        this.t += st.storyPaused ? 0.003 : 0.018 + beat * 0.032;

        ctx.clearRect(0, 0, w, h);
        const cols = SLIDE_CANVAS_COLORS[st.storySlide] || SLIDE_CANVAS_COLORS[0];

        // 1) Flowing Annual Wrapped Kinetic Sine Ribbons
        for (let r = 0; r < 3; r++) {
          ctx.beginPath();
          const baseY = h * (0.24 + r * 0.27);
          const amp = 26 + r * 14 + beat * 42;
          for (let x = -20; x <= w + 20; x += 18) {
            const y = baseY + Math.sin(x * 0.011 + this.t * (1.1 + r * 0.25) + r * 1.9) * amp
                            + Math.cos(x * 0.006 - this.t * 0.8) * (14 + beat * 16);
            if (x === -20) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
          }
          ctx.strokeStyle = cols[r];
          ctx.globalAlpha = 0.14 + beat * 0.18;
          ctx.lineWidth = 22 - r * 4;
          ctx.lineCap = "round";
          ctx.stroke();
        }

        // 2) Concentric Beat-Reactive Pulse Rings
        const cx = w * 0.5, cy = h * 0.44;
        for (let k = 0; k < 3; k++) {
          const phase = ((this.t * 0.35 + k * 0.33) % 1);
          const rad = 45 + phase * (w * 0.62) + beat * 28;
          ctx.beginPath();
          ctx.arc(cx, cy, rad, 0, Math.PI * 2);
          ctx.strokeStyle = cols[k];
          ctx.globalAlpha = (1 - phase) * (0.16 + beat * 0.28);
          ctx.lineWidth = 2.5 + beat * 3;
          ctx.stroke();
        }

        // 3) Floating Neon Spark Particles
        for (const p of this.sparks) {
          p.x += p.vx * (1 + beat * 3);
          p.y += p.vy * (1 + beat * 3.5);
          if (p.y < -0.05) { p.y = 1.05; p.x = Math.random(); }
          if (p.x < -0.05) p.x = 1.05;
          if (p.x > 1.05) p.x = -0.05;
          ctx.beginPath();
          ctx.arc(p.x * w, p.y * h, p.r * (1 + beat * 0.7), 0, Math.PI * 2);
          ctx.fillStyle = cols[p.ci];
          ctx.globalAlpha = 0.25 + beat * 0.35;
          ctx.fill();
        }
        ctx.globalAlpha = 1;
      };
      if (this.rafId) cancelAnimationFrame(this.rafId);
      this.rafId = requestAnimationFrame(draw);
    },

    stop() {
      if (this.rafId) {
        cancelAnimationFrame(this.rafId);
        this.rafId = null;
      }
      const cv = el("spwBgCanvas");
      if (cv) {
        cv.width = 0;
        cv.height = 0;
      }
    },
  };

  let _switchTimeout = null;
  let _revealTimeout = null;
  let _isSwitchingSlide = false;

  function fireRevealFlash(confettiCount = 34) {
    const fl = el("spwFlashLayer");
    if (fl) {
      fl.classList.remove("boom");
      void fl.offsetWidth;
      fl.classList.add("boom");
    }
    if (typeof window.burst === "function") {
      window.burst(el("spWrappedStoryShell"), confettiCount);
    }
  }

  function animateOdometer(node, targetVal, durationMs = 1250) {
    if (!node) return;
    const end = Math.max(0, Number(targetVal) || 0);
    if (end <= 1) {
      node.textContent = end.toLocaleString("ro-RO");
      return;
    }
    const startTs = performance.now();
    const tick = (now) => {
      if (!st.storyOpen) return;
      const p = Math.min(1, (now - startTs) / durationMs);
      const eased = 1 - Math.pow(1 - p, 3);
      node.textContent = Math.round(end * eased).toLocaleString("ro-RO");
      if (p < 1) requestAnimationFrame(tick);
      else node.textContent = end.toLocaleString("ro-RO");
    };
    requestAnimationFrame(tick);
  }

  async function openWrappedStories(opts = {}) {
    if (window.AuraDynamicWrapped && typeof window.AuraDynamicWrapped.open === "function") {
      return window.AuraDynamicWrapped.open({
        legacyWrapped: st.wrappedData,
        ...(opts || {}),
      });
    }
    if (!st.wrappedData) return;
    const modal = el("spWrappedStoryModal");
    if (!modal) return;

    // Pause other app audio so Wrapped Soundtrack plays cleanly without overlap
    if (typeof window.pauseSpotifyLiveSdk === "function") window.pauseSpotifyLiveSdk();
    if (typeof stopAllAudioExcept === "function") stopAllAudioExcept("none");

    // Unlock Web Audio + decks synchronously inside the user click gesture!
    wrappedDJ._ensureDecks();

    const myLaunchToken = (st.launchToken || 0) + 1;
    st.launchToken = myLaunchToken;
    st.storyOpen = true;
    st.storySlide = 0;
    st.storyPaused = false;
    st.storyProgress = 0;
    modal.hidden = false;

    const shell = el("spWrappedStoryShell");
    const preOverlay = el("spwPreloaderOverlay");
    const preTitle = el("spwPreTitle");
    const preStatus = el("spwPreStatus");
    const preBar = el("spwPreBarFill");
    const preCover = el("spwPreCover");

    if (shell) {
      shell.classList.remove("is-paused");
      shell.classList.add("is-preloading");
    }
    if (el("spwStoryMonthTag")) el("spwStoryMonthTag").textContent = `WRAPPED • ${String(st.wrappedData.month_label || "").toUpperCase()}`;
    if (el("btnSpwPause")) el("btnSpwPause").textContent = "❚❚";
    if (el("btnSpwMute")) el("btnSpwMute").textContent = wrappedDJ.muted ? "🔇" : "🔊";

    if (preOverlay) {
      preOverlay.hidden = false;
      preOverlay.classList.remove("is-fading");
    }
    if (preTitle) preTitle.textContent = "Se pregătește Wrapped-ul tău...";
    if (preStatus) preStatus.textContent = "Se încarcă coloana sonoră din Top-ul tău pentru pornire instant";
    if (preBar) preBar.style.width = "14%";
    if (preCover) {
      preCover.hidden = true;
      preCover.removeAttribute("src");
    }

    const startTs = performance.now();
    const updatePreloader = (pct, msg, trackObj) => {
      if (st.launchToken !== myLaunchToken || !st.storyOpen) return;
      if (preBar) preBar.style.width = `${Math.max(12, Math.min(100, pct))}%`;
      if (preStatus && msg) preStatus.textContent = msg;
      if (preCover && trackObj && trackObj.cover) {
        preCover.src = imgUrl(trackObj.cover);
        preCover.hidden = false;
      }
    };

    // Wait until Slide 0's song is actually buffered and ready to play!
    await wrappedDJ.prepareFirstTrackReady(st.wrappedData, updatePreloader);

    // Ensure at least ~420ms smooth transition so the preloader never flickers awkwardly when cached
    const elapsed = performance.now() - startTs;
    if (elapsed < 420) {
      await new Promise((res) => setTimeout(res, 420 - elapsed));
    }

    // Abort cleanly if user closed the modal while preloading
    if (!st.storyOpen || st.launchToken !== myLaunchToken) return;

    if (preBar) preBar.style.width = "100%";

    // THE DROP: Start pre-buffered music + reveal Slide 0 + start canvas & ticker AT THE EXACT SAME INSTANT!
    if (shell) shell.classList.remove("is-preloading");
    renderStorySlideImmediate(0);
    wrappedCanvas.start();
    wrappedDJ.startPreloadedSlide0(st.wrappedData);
    startStoryTicker();

    const flash = el("spwFlashLayer");
    if (flash) {
      flash.classList.remove("boom");
      void flash.offsetWidth;
      flash.classList.add("boom");
    }

    if (preOverlay) {
      preOverlay.classList.add("is-fading");
      setTimeout(() => {
        if (preOverlay && st.launchToken === myLaunchToken) {
          preOverlay.hidden = true;
          preOverlay.classList.remove("is-fading");
        }
      }, 340);
    }
  }

  function closeWrappedStories() {
    st.launchToken = (st.launchToken || 0) + 1;
    st.storyOpen = false;
    _isSwitchingSlide = false;
    if (_switchTimeout) { clearTimeout(_switchTimeout); _switchTimeout = null; }
    if (_revealTimeout) { clearTimeout(_revealTimeout); _revealTimeout = null; }
    wrappedDJ.stopAll();
    wrappedCanvas.stop();
    const shell = el("spWrappedStoryShell");
    if (shell) shell.classList.remove("is-preloading", "is-paused");
    const preOverlay = el("spwPreloaderOverlay");
    if (preOverlay) {
      preOverlay.hidden = true;
      preOverlay.classList.remove("is-fading");
    }
    const modal = el("spWrappedStoryModal");
    if (modal) modal.hidden = true;
    if (st.storyTimer) {
      clearInterval(st.storyTimer);
      st.storyTimer = null;
    }
  }

  function startStoryTicker() {
    if (st.storyTimer) clearInterval(st.storyTimer);
    st.storyTimer = setInterval(() => {
      if (!st.storyOpen || st.storyPaused || _isSwitchingSlide) return;
      if (st.storySlide >= st.storyCount - 1) return;
      const slideDurTicks = (st.storySlide === 3 || st.storySlide === 4) ? 85 : 70; // Extra beat for dramatic reveals
      st.storyProgress += 100 / slideDurTicks;
      const activeFill = document.querySelector(`.spw-prog-seg[data-idx="${st.storySlide}"] .spw-prog-fill`);
      if (activeFill) activeFill.style.width = `${Math.min(100, st.storyProgress)}%`;
      if (st.storyProgress >= 100) {
        st.storyProgress = 0;
        renderStorySlide(st.storySlide + 1);
      }
    }, 100);
  }

  function renderStorySlide(idx, skipCurtain = false) {
    const clamped = Math.max(0, Math.min(st.storyCount - 1, idx));
    if (skipCurtain || !st.storyOpen) {
      _isSwitchingSlide = false;
      renderStorySlideImmediate(clamped);
      return;
    }
    if (_switchTimeout) { clearTimeout(_switchTimeout); _switchTimeout = null; }
    if (_revealTimeout) { clearTimeout(_revealTimeout); _revealTimeout = null; }
    _isSwitchingSlide = true;
    st.storyProgress = 0;

    // Choreographed Annual Spotify Wrapped Switch Animation!
    const stage = el("spwSlideStage");
    const curSlideEl = stage && stage.querySelector(".spw-sl");
    if (curSlideEl) curSlideEl.classList.add("exiting");

    const curtain = el("spwTransitionCurtain");
    const trClass = TRANSITION_STYLES[clamped % TRANSITION_STYLES.length];
    if (curtain) {
      curtain.className = "spw-curtain";
      void curtain.offsetWidth;
      curtain.classList.add(trClass);
    }

    _switchTimeout = setTimeout(() => {
      _switchTimeout = null;
      _isSwitchingSlide = false;
      if (!st.storyOpen) return;
      renderStorySlideImmediate(clamped);
      wrappedDJ.playForSlide(clamped, st.wrappedData);
    }, 240);
  }

  function renderStorySlideImmediate(clamped) {
    const d = st.wrappedData;
    if (!d) return;
    st.storySlide = clamped;
    st.storyProgress = 0;

    const shell = el("spWrappedStoryShell");
    if (shell) {
      shell.dataset.slide = String(clamped);
      shell.dataset.palette = st.storyPalette;
    }
    if (el("spwSlideCounter")) el("spwSlideCounter").textContent = `${clamped + 1} / ${st.storyCount}`;
    if (el("btnSpwPrevBtn")) el("btnSpwPrevBtn").disabled = clamped === 0;
    if (el("btnSpwNextBtn")) {
      el("btnSpwNextBtn").textContent = clamped >= st.storyCount - 1 ? "Închide ✓" : "Înainte →";
    }

    const pbar = el("spwProgressBar");
    if (pbar) {
      pbar.innerHTML = Array.from({ length: st.storyCount }, (_, i) => {
        const w = i < clamped ? 100 : 0;
        return `<div class="spw-prog-seg" data-idx="${i}"><div class="spw-prog-fill" style="width:${w}%"></div></div>`;
      }).join("");
    }

    const stage = el("spwSlideStage");
    if (!stage) return;
    const sum = d.summary || {};
    const user = d.user || { display_name: "Ascultător Spotify", avatar: "" };
    const topAr = d.top_artist;
    const topTr = d.top_track;
    const pers = d.personality || { code: "VIBE", title: "Curatorul de Vibe-uri", desc: "", traits: [], color: "#1db954" };
    const monthUp = String(d.month_label || "").toUpperCase();

    let html = "";
    if (clamped === 0) {
      const mTxt = `WRAPPED • ${monthUp} • SPOTIFY • `.repeat(6);
      html = `
        <div class="spw-sl spw-sl-intro">
          <div class="spw-marquee-wrap" aria-hidden="true">
            <div class="spw-marquee-line">${esc(mTxt)}</div>
            <div class="spw-marquee-line rev">${esc(mTxt)}</div>
            <div class="spw-marquee-line">${esc(mTxt)}</div>
            <div class="spw-marquee-line rev">${esc(mTxt)}</div>
          </div>
          <div class="spw-sl-pill spw-stagger" style="--d:40ms">SPOTIFY × NOXTRIX</div>
          ${user.avatar ? `<img class="spw-sl-avatar spw-stagger" style="--d:130ms" src="${esc(imgUrl(user.avatar))}" alt="" />` : ""}
          <div class="spw-sl-eyebrow spw-stagger" style="--d:210ms">Salut, ${esc(user.display_name || "Spotify")}!</div>
          <h1 class="spw-sl-big spw-stagger" style="--d:290ms">WRAPPED<br/>${esc(monthUp)}</h1>
          <p class="spw-sl-lead spw-stagger" style="--d:410ms">O lună de muzică, <strong>${sum.plays || 0} redări</strong> și <strong>${sum.active_days || 0} zile active</strong>. Pune căștile și hai să începem!</p>
        </div>`;
    } else if (clamped === 1) {
      html = `
        <div class="spw-sl spw-sl-mins">
          <div class="spw-sl-eyebrow spw-stagger" style="--d:40ms">TIMPUL TĂU PE SPOTIFY</div>
          <div class="spw-sl-giant tnum spw-stagger" id="spwOdometerMins" style="--d:130ms">0</div>
          <div class="spw-sl-unit spw-stagger" style="--d:240ms">MINUTE ASCULTATE (${sum.hours || 0} ORE)</div>
          <p class="spw-sl-lead spw-stagger" style="--d:360ms">${esc(sum.fun_compare || "")}</p>
          <div class="spw-sl-callout spw-stagger" style="--d:480ms">
            <span>Ziua ta record:</span>
            <strong>${esc(sum.peak_date || sum.peak_day_name || "—")}${sum.peak_date_minutes ? ` • ${sum.peak_date_minutes} min` : ""}</strong>
          </div>
        </div>`;
    } else if (clamped === 2) {
      const gs = (d.top_genres || []).slice(0, 5);
      html = `
        <div class="spw-sl spw-sl-genres">
          <div class="spw-sl-eyebrow spw-stagger" style="--d:40ms">UNIVERSUL TĂU SONOR</div>
          <h2 class="spw-sl-h2 spw-stagger" style="--d:130ms">Genurile care au condus luna ${esc(d.month_label || "")}</h2>
          <div class="spw-sl-genre-stack">
            ${gs.length
              ? gs.map((g, i) => `<div class="spw-sl-gbar ${i % 2 === 0 ? "spw-stagger-left" : "spw-stagger-right"}" style="--d:${220 + i * 115}ms;--gc:${GENRE_COLORS[i % GENRE_COLORS.length]}">
                  <span class="tnum">#${i + 1}</span>
                  <strong>${esc(g.name)}</strong>
                  <em class="tnum">${g.pct || 0}%</em>
                </div>`).join("")
              : `<div class="spw-sl-callout spw-stagger" style="--d:240ms"><strong>${esc(sum.top_genre || "Eclectic Mix")}</strong></div>`}
          </div>
        </div>`;
    } else if (clamped === 3) {
      // Dramatic Teaser -> Boom Reveal for Artist #1!
      const top5a = (d.top_artists || []).slice(0, 5);
      const renderArtistReveal = () => {
        if (!st.storyOpen || st.storySlide !== 3) return;
        fireRevealFlash(36);
        stage.innerHTML = `
          <div class="spw-sl spw-sl-artist">
            <div class="spw-sl-eyebrow spw-stagger" style="--d:30ms">ARTISTUL TĂU #1 AL LUNII</div>
            ${topAr
              ? `<img class="spw-sl-hero-img round spw-stagger" style="--d:100ms" src="${esc(imgUrl(topAr.avatar))}" alt="" />
                 <h2 class="spw-sl-h2 spw-stagger" style="--d:190ms">${esc(topAr.name)}</h2>
                 <div class="spw-sl-stat-chip spw-stagger" style="--d:270ms">${topAr.plays > 0 ? `${topAr.plays} redări • ${topAr.minutes} min` : "Locul #1 în topul tău Spotify"}${sum.top_artist_share_pct ? ` • ${sum.top_artist_share_pct}% din lună` : ""}</div>`
              : `<h2 class="spw-sl-h2">—</h2>`}
            <div class="spw-sl-mini-top5">
              ${top5a.map((a, i) => `<div class="spw-sl-t5-row ${i % 2 === 0 ? "spw-stagger-left" : "spw-stagger-right"}" style="--d:${330 + i * 85}ms"><span class="tnum">${a.rank}</span><strong>${esc(a.name)}</strong><em class="tnum">${a.minutes > 0 ? `${a.minutes}m` : ""}</em></div>`).join("")}
            </div>
          </div>`;
      };
      stage.innerHTML = `
        <div class="spw-sl">
          <div class="spw-reveal-teaser">
            <div class="spw-teaser-ring">?</div>
            <div class="spw-sl-eyebrow spw-stagger" style="--d:60ms">UN SINGUR ARTIST A DOMINAT LUNA...</div>
            <h2 class="spw-sl-h2 spw-stagger" style="--d:180ms">Ești gata să-l vezi?</h2>
          </div>
        </div>`;
      _revealTimeout = setTimeout(renderArtistReveal, 1300);
      return;
    } else if (clamped === 4) {
      // Dramatic Teaser -> Spinning Vinyl + Album Reveal for Track #1!
      const top5t = (d.top_tracks || []).slice(0, 5);
      const renderTrackReveal = () => {
        if (!st.storyOpen || st.storySlide !== 4) return;
        fireRevealFlash(40);
        stage.innerHTML = `
          <div class="spw-sl spw-sl-track">
            <div class="spw-sl-eyebrow spw-stagger" style="--d:30ms">MELODIA TA #1 A LUNII</div>
            ${topTr
              ? `<div class="spw-vinyl-stage spw-stagger" style="--d:90ms">
                   <div class="spw-vinyl-disc"></div>
                   <img class="spw-vinyl-sleeve" src="${esc(imgUrl(topTr.cover))}" alt="" />
                 </div>
                 <h2 class="spw-sl-h2 spw-stagger" style="--d:190ms">${esc(topTr.title)}</h2>
                 <div class="spw-sl-sub-artist spw-stagger" style="--d:250ms">${esc(topTr.artist)}</div>
                 <div class="spw-sl-stat-chip spw-stagger" style="--d:310ms">${topTr.plays > 0 ? `Ascultată de ${topTr.plays} ori (${topTr.minutes} min)` : "Piesa ta #1 pe Spotify"}</div>`
              : `<h2 class="spw-sl-h2">—</h2>`}
            <div class="spw-sl-mini-top5">
              ${top5t.map((t, i) => `<div class="spw-sl-t5-row ${i % 2 === 0 ? "spw-stagger-left" : "spw-stagger-right"}" style="--d:${370 + i * 85}ms"><span class="tnum">${t.rank}</span><strong>${esc(t.title)}</strong><em class="tnum">${t.plays > 0 ? `${t.plays}×` : ""}</em></div>`).join("")}
            </div>
          </div>`;
      };
      stage.innerHTML = `
        <div class="spw-sl">
          <div class="spw-reveal-teaser">
            <div class="spw-teaser-ring">♫</div>
            <div class="spw-sl-eyebrow spw-stagger" style="--d:60ms">IMNUL TĂU DIN ${esc(monthUp)}</div>
            <h2 class="spw-sl-h2 spw-stagger" style="--d:180ms">Piesa care nu ți-a ieșit din cap...</h2>
          </div>
        </div>`;
      _revealTimeout = setTimeout(renderTrackReveal, 1250);
      return;
    } else if (clamped === 5) {
      const wbars = d.weekday_bars || [];
      const mx = Math.max(1, ...wbars.map((x) => x.minutes || 0));
      html = `
        <div class="spw-sl spw-sl-rhythm">
          <div class="spw-sl-eyebrow spw-stagger" style="--d:40ms">RITMUL TĂU ZILNIC</div>
          <h2 class="spw-sl-h2 spw-stagger" style="--d:140ms">Cel mai tare ai vibrat ${esc(sum.peak_day_name || "Sâmbătă")}!</h2>
          <div class="spw-sl-callout spw-stagger" style="--d:240ms"><span>Ora ta de vârf:</span> <strong>${String(sum.peak_hour ?? 20).padStart(2, "0")}:00</strong></div>
          <div class="spw-sl-weekbars">
            ${wbars.map((b, i) => `<div class="spw-sl-wb">
              <div class="spw-sl-wb-track"><div class="spw-sl-wb-fill" style="--d:${260 + i * 80}ms;height:${b.minutes > 0 ? Math.max(12, Math.round((b.minutes / mx) * 100)) : 5}%"></div></div>
              <span>${esc(b.day_short)}</span>
            </div>`).join("")}
          </div>
        </div>`;
    } else if (clamped === 6) {
      html = `
        <div class="spw-sl spw-sl-pers" style="--pers-col:${esc(pers.color || "#1db954")}">
          <div class="spw-sl-eyebrow spw-stagger" style="--d:40ms">PERSONALITATEA TA MUZICALĂ</div>
          <div class="spw-holo-card">
            <div class="spw-sl-pers-badge">${esc(pers.code)}</div>
            <h2 class="spw-sl-h2">${esc(pers.title)}</h2>
            <p class="spw-sl-lead">${esc(pers.desc)}</p>
            <div class="spw-pers-traits centered">
              ${(pers.traits || []).map((t, i) => `<span class="spw-stagger" style="--d:${280 + i * 95}ms">${esc(t)}</span>`).join("")}
            </div>
          </div>
        </div>`;
    } else {
      // Slide 8: Iconic Shareable Spotify Wrapped Summary Poster!
      const pal = WRAPPED_PALETTES[st.storyPalette] || WRAPPED_PALETTES.acid;
      const top5a = (d.top_artists || []).slice(0, 5);
      const top5t = (d.top_tracks || []).slice(0, 5);
      html = `
        <div class="spw-sl spw-sl-poster">
          <div class="spw-poster-card spw-stagger" style="--d:40ms;--pc1:${pal.c1};--pc2:${pal.c2};--pbg1:${pal.bg1};--pbg2:${pal.bg2}">
            <div class="spw-pc-head">
              <div>
                <div class="spw-pc-kicker">WRAPPED • ${esc(monthUp)}</div>
                <div class="spw-pc-user">${esc(user.display_name || "Spotify")}</div>
              </div>
              ${topAr && topAr.avatar ? `<img class="spw-pc-art" src="${esc(imgUrl(topAr.avatar))}" alt="" />` : ""}
            </div>
            <div class="spw-pc-cols">
              <div>
                <h6>Top Artiști</h6>
                ${top5a.map((a) => `<div class="spw-pc-line"><span class="tnum">${a.rank}</span>${esc(a.name)}</div>`).join("")}
              </div>
              <div>
                <h6>Top Melodii</h6>
                ${top5t.map((t) => `<div class="spw-pc-line"><span class="tnum">${t.rank}</span>${esc(t.title)}</div>`).join("")}
              </div>
            </div>
            <div class="spw-pc-foot">
              <div><span>MINUTE ASCULTATE</span><strong class="tnum">${(sum.minutes || 0).toLocaleString("ro-RO")}</strong></div>
              <div><span>TOP GEN</span><strong>${esc(sum.top_genre || "Spotify")}</strong></div>
              <div><span>TIP</span><strong>${esc(pers.code)}</strong></div>
            </div>
          </div>

          <div class="spw-palette-row spw-stagger" id="spwPaletteRow" style="--d:180ms">
            ${Object.entries(WRAPPED_PALETTES).map(([pk, pv]) => `
              <button type="button" class="spw-pal-dot ${st.storyPalette === pk ? "active" : ""}" data-pal="${pk}" title="${esc(pv.name)}" style="background:linear-gradient(135deg,${pv.c1},${pv.c2})"></button>
            `).join("")}
          </div>

          <div class="spw-poster-actions spw-stagger" style="--d:260ms">
            <button type="button" class="spw-launch-stories-btn" id="btnSpwExportStoryPng">📷 Salvează Poster PNG</button>
            <button type="button" class="spw-poster-cta" id="btnSpwPlayStoryTop">▶ Redă Top-ul</button>
          </div>
        </div>`;
    }

    stage.innerHTML = html;

    if (clamped === 1) {
      animateOdometer(el("spwOdometerMins"), sum.minutes || 0, 1250);
    }

    // Bind Slide 8 interactive controls
    stage.querySelectorAll("[data-pal]").forEach((b) => {
      b.onclick = (e) => {
        e.stopPropagation();
        st.storyPalette = b.dataset.pal;
        renderStorySlideImmediate(7);
      };
    });
    if (el("btnSpwExportStoryPng")) {
      el("btnSpwExportStoryPng").onclick = (e) => {
        e.stopPropagation();
        exportShareCardPng("wrapped", st.storyPalette);
      };
    }
    if (el("btnSpwPlayStoryTop")) {
      el("btnSpwPlayStoryTop").onclick = (e) => {
        e.stopPropagation();
        closeWrappedStories();
        playCurrentTopMix();
      };
    }
  }

  function playCurrentTopMix() {
    const src = st.mode === "wrapped" ? st.wrappedData : st.weeklyData;
    const tracks = (src && src.top_tracks) || [];
    const uris = tracks.map((t) => t.uri).filter(Boolean);
    if (!uris.length) {
      if (typeof window.showToast === "function") window.showToast("Nu există încă piese în acest top.");
      return;
    }
    if (window.AuraSpotifyBridge) {
      window.AuraSpotifyBridge.playTracks(uris);
      if (typeof window.showToast === "function") {
        window.showToast(st.mode === "wrapped" ? "Se redă Top-ul Lunii pe Spotify Live!" : "Se redă Mixul Săptămânii pe Spotify Live!");
      }
    }
  }

  // ==========================================================================
  // 4. HIGH-RES SHAREABLE PNG CARD GENERATOR (1080×1350 WEEKLY / 1080×1920 WRAPPED)
  // ==========================================================================
  function loadCorsImage(url) {
    return new Promise((resolve) => {
      if (!url) return resolve(null);
      let done = false;
      const finish = (val) => {
        if (done) return;
        done = true;
        resolve(val);
      };
      const timer = setTimeout(() => finish(null), 3500);
      const img = new Image();
      img.crossOrigin = "anonymous";
      img.onload = () => { clearTimeout(timer); finish(img); };
      img.onerror = () => { clearTimeout(timer); finish(null); };
      img.src = url.startsWith("http") ? `/api/proxy-image?url=${encodeURIComponent(url)}` : imgUrl(url);
    });
  }

  function roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  function fitText(ctx, text, maxW) {
    let s = String(text || "");
    if (ctx.measureText(s).width <= maxW) return s;
    while (s.length > 3 && ctx.measureText(s + "…").width > maxW) s = s.slice(0, -1);
    return s + "…";
  }

  async function exportShareCardPng(kind = "weekly", paletteKey = "acid") {
    const isWrapped = kind === "wrapped";
    const d = isWrapped ? st.wrappedData : st.weeklyData;
    if (!d) {
      if (typeof window.showToast === "function") window.showToast("Încarcă mai întâi raportul Spotify.");
      return;
    }

    try {
      if (document.fonts && document.fonts.ready) await document.fonts.ready;
    } catch (_) {}

    const pal = WRAPPED_PALETTES[paletteKey] || WRAPPED_PALETTES.acid;
    const W = 1080;
    const H = isWrapped ? 1920 : 1350;
    const canvas = document.createElement("canvas");
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext("2d");

    // Rich background gradient
    const bg = ctx.createLinearGradient(0, 0, W, H);
    bg.addColorStop(0, isWrapped ? pal.bg1 : "#071b11");
    bg.addColorStop(0.55, "#0a0d14");
    bg.addColorStop(1, isWrapped ? pal.bg2 : "#06080d");
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, W, H);

    // Neon ambient blobs
    const g1 = ctx.createRadialGradient(180, 220, 40, 180, 220, 560);
    g1.addColorStop(0, `${isWrapped ? pal.c1 : "#1db954"}55`);
    g1.addColorStop(1, "transparent");
    ctx.fillStyle = g1;
    ctx.fillRect(0, 0, W, H);

    const g2 = ctx.createRadialGradient(W - 140, H - 280, 40, W - 140, H - 280, 560);
    g2.addColorStop(0, `${isWrapped ? pal.c2 : "#38bdf8"}40`);
    g2.addColorStop(1, "transparent");
    ctx.fillStyle = g2;
    ctx.fillRect(0, 0, W, H);

    const sum = d.summary || {};
    const user = (d.user && d.user.display_name) || "Spotify Listener";
    const topAr = d.top_artist;
    const topTr = d.top_track;
    const heroImg = await loadCorsImage((topAr && topAr.avatar) || (topTr && topTr.cover) || "");

    // Header
    ctx.fillStyle = isWrapped ? pal.c1 : "#1db954";
    ctx.font = "800 28px Inter, system-ui, sans-serif";
    ctx.fillText(isWrapped ? `SPOTIFY WRAPPED LUNAR • ${String(d.month_label || "").toUpperCase()}` : `SPOTIFY WEEKLY REPORT • ${String(d.range_label || "").toUpperCase()}`, 72, 108);

    ctx.fillStyle = "#ffffff";
    ctx.font = "800 62px Inter, system-ui, sans-serif";
    ctx.fillText(fitText(ctx, user, 640), 72, 182);

    // Top-right rounded portrait
    if (heroImg) {
      ctx.save();
      roundRect(ctx, W - 290, 76, 218, 218, 36);
      ctx.clip();
      ctx.drawImage(heroImg, W - 290, 76, 218, 218);
      ctx.restore();
      ctx.strokeStyle = `${isWrapped ? pal.c1 : "#1db954"}aa`;
      ctx.lineWidth = 4;
      roundRect(ctx, W - 290, 76, 218, 218, 36);
      ctx.stroke();
    }

    // Big Minutes Metric Card
    roundRect(ctx, 72, 240, heroImg ? 670 : W - 144, 210, 28);
    ctx.fillStyle = "rgba(255,255,255,0.06)";
    ctx.fill();
    ctx.strokeStyle = "rgba(255,255,255,0.12)";
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.fillStyle = "#94a3b8";
    ctx.font = "700 24px Inter, system-ui, sans-serif";
    ctx.fillText("MINUTE ASCULTATE PE SPOTIFY", 112, 298);

    ctx.fillStyle = isWrapped ? pal.c2 : "#1db954";
    ctx.font = "800 92px Inter, system-ui, sans-serif";
    ctx.fillText(`${(sum.minutes || 0).toLocaleString("ro-RO")} min`, 112, 405);

    // Leaderboards (Top 5 Artists & Top 5 Songs)
    let yCursor = 510;
    const drawList = (title, items, isSong) => {
      ctx.fillStyle = isWrapped ? pal.c1 : "#1db954";
      ctx.font = "800 26px Inter, system-ui, sans-serif";
      ctx.fillText(title, 72, yCursor);
      yCursor += 38;
      items.slice(0, 5).forEach((it, idx) => {
        roundRect(ctx, 72, yCursor, W - 144, 78, 18);
        ctx.fillStyle = idx === 0 ? "rgba(255,255,255,0.10)" : "rgba(255,255,255,0.045)";
        ctx.fill();
        ctx.fillStyle = idx === 0 ? (isWrapped ? pal.c2 : "#1db954") : "#94a3b8";
        ctx.font = "800 32px Inter, system-ui, sans-serif";
        ctx.fillText(`#${idx + 1}`, 102, yCursor + 51);
        ctx.fillStyle = "#ffffff";
        ctx.font = "700 30px Inter, system-ui, sans-serif";
        const mainTxt = isSong ? `${it.title} — ${it.artist}` : it.name;
        ctx.fillText(fitText(ctx, mainTxt, 680), 178, yCursor + 50);
        if (it.plays > 0) {
          ctx.fillStyle = "#cbd5e1";
          ctx.font = "600 24px Inter, system-ui, sans-serif";
          const rightTxt = isSong ? `${it.plays}×` : `${it.minutes}m`;
          ctx.fillText(rightTxt, W - 165, yCursor + 50);
        }
        yCursor += 92;
      });
    };

    if (isWrapped) {
      drawList("TOP 5 ARTIȘTI AI LUNII", d.top_artists || [], false);
      yCursor += 44;
      drawList("TOP 5 MELODII ALE LUNII", d.top_tracks || [], true);

      // Personality Footer Card
      const pers = d.personality || { code: "VIBE", title: "Curatorul de Vibe-uri" };
      yCursor += 36;
      roundRect(ctx, 72, yCursor, W - 144, 170, 28);
      ctx.fillStyle = "rgba(255,255,255,0.07)";
      ctx.fill();
      ctx.fillStyle = "#94a3b8";
      ctx.font = "700 22px Inter, system-ui, sans-serif";
      ctx.fillText("PERSONALITATE MUZICALĂ", 112, yCursor + 56);
      ctx.fillStyle = "#ffffff";
      ctx.font = "800 44px Inter, system-ui, sans-serif";
      ctx.fillText(fitText(ctx, `${pers.code} • ${pers.title}`, 520), 112, yCursor + 122);
      ctx.fillStyle = pal.c1;
      ctx.font = "700 28px Inter, system-ui, sans-serif";
      ctx.textAlign = "right";
      ctx.fillText(fitText(ctx, `TOP GEN: ${sum.top_genre || "Spotify"}`, 320), W - 112, yCursor + 122);
      ctx.textAlign = "left";
    } else {
      // Weekly layout: side-by-side compact Top 5 Artists + Top 5 Songs
      const colW = (W - 144 - 36) / 2;
      const drawCol = (x, title, items, isSong) => {
        ctx.fillStyle = "#1db954";
        ctx.font = "800 26px Inter, system-ui, sans-serif";
        ctx.fillText(title, x, 535);
        let cy = 575;
        items.slice(0, 5).forEach((it, i) => {
          roundRect(ctx, x, cy, colW, 92, 18);
          ctx.fillStyle = i === 0 ? "rgba(29,185,84,0.16)" : "rgba(255,255,255,0.05)";
          ctx.fill();
          ctx.fillStyle = i === 0 ? "#1db954" : "#94a3b8";
          ctx.font = "800 28px Inter, system-ui, sans-serif";
          ctx.fillText(`${i + 1}`, x + 22, cy + 56);
          ctx.fillStyle = "#ffffff";
          ctx.font = "700 25px Inter, system-ui, sans-serif";
          ctx.fillText(fitText(ctx, isSong ? it.title : it.name, colW - 88), x + 68, cy + 44);
          ctx.fillStyle = "#94a3b8";
          ctx.font = "500 20px Inter, system-ui, sans-serif";
          const sub = isSong ? it.artist : (it.minutes > 0 ? `${it.minutes} min • ${it.plays} redări` : "Top Spotify");
          ctx.fillText(fitText(ctx, sub, colW - 88), x + 68, cy + 74);
          cy += 108;
        });
      };
      drawCol(72, "TOP ARTIȘTI", d.top_artists || [], false);
      drawCol(72 + colW + 36, "TOP MELODII", d.top_tracks || [], true);

      // Daily bar strip at bottom
      const bars = d.daily_bars || [];
      const maxM = Math.max(1, ...bars.map((b) => b.minutes || 0));
      bars.forEach((b, i) => {
        const bx = 96 + i * 134;
        const bh = b.minutes > 0 ? Math.max(18, Math.round((b.minutes / maxM) * 90)) : 8;
        roundRect(ctx, bx, 1230 - bh, 72, bh, 12);
        ctx.fillStyle = b.is_peak ? "#1db954" : "rgba(255,255,255,0.22)";
        ctx.fill();
        ctx.fillStyle = "#94a3b8";
        ctx.font = "700 20px Inter, system-ui, sans-serif";
        ctx.fillText(b.day_short, bx + 16, 1265);
      });
    }

    // Watermark footer
    ctx.fillStyle = "rgba(255,255,255,0.45)";
    ctx.font = "700 22px Inter, system-ui, sans-serif";
    ctx.fillText("NOXTRIX × SPOTIFY", 72, H - 44);

    const fileName = isWrapped
      ? `spotify-wrapped-${d.month_key || "lunar"}.png`
      : `spotify-weekly-${d.week_key || "report"}.png`;

    let dataUrl = "";
    try {
      dataUrl = canvas.toDataURL("image/png");
    } catch (err) {
      if (typeof window.showToast === "function") window.showToast("Eroare la generarea imaginii PNG.");
      return;
    }

    // 1) Preferred Desktop path: save straight into user's Aura Music Downloads folder & reveal in Explorer!
    try {
      const r = await fetch("/api/spotify/stats/save-poster", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ data_url: dataUrl, filename: fileName }),
      });
      if (r.ok) {
        const saved = await r.json();
        if (saved && saved.path) {
          if (typeof window.showToast === "function") {
            window.showToast(`Salvat: ${saved.file_name} (deschis în folder!)`);
          }
          if (typeof window.revealPath === "function") {
            window.revealPath(saved.path);
          } else {
            fetch("/api/reveal", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ path: saved.path }),
            }).catch(() => {});
          }
          return;
        }
      }
    } catch (_) {}

    // 2) Fallback for pure Web Studio browser mode (GitHub Pages without desktop backend)
    const a = document.createElement("a");
    a.href = dataUrl;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    a.remove();
    if (typeof window.showToast === "function") {
      window.showToast(isWrapped ? `Descărcat: ${fileName}` : `Descărcat: ${fileName}`);
    }
  }

  // ==========================================================================
  // 5. LIVE SPOTIFY-ONLY SCROBBLER (Captures plays inside Aura Spotify Live)
  // ==========================================================================
  function sendScrobblePayload(tr, listenedSec, keepalive = false) {
    if (!tr || !tr.title || listenedSec < 25) return;
    const durSec = Math.max(1, Number(tr.duration) || 180);
    const durMs = Math.round(durSec * 1000);
    const listenedMs = Math.min(durMs, Math.max(25000, Math.round(listenedSec * 1000)));
    const payload = JSON.stringify({
      track_id: tr.id || "",
      uri: tr.uri || "",
      title: tr.title,
      artist: tr.artist || "",
      artists: Array.isArray(tr.artists) ? tr.artists : [],
      album: tr.album || "",
      cover: tr.cover || "",
      duration_ms: durMs,
      listened_ms: listenedMs,
    });
    if (keepalive && typeof navigator !== "undefined" && typeof navigator.sendBeacon === "function") {
      try {
        navigator.sendBeacon("/api/spotify/stats/scrobble", new Blob([payload], { type: "application/json" }));
        return;
      } catch (_) {}
    }
    fetch("/api/spotify/stats/scrobble", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: payload,
      keepalive: Boolean(keepalive),
    }).catch(() => {});
  }

  function flushPendingScrobble(keepalive = false) {
    if (!st.scrobbleSentForPlay && st.scrobbleTrackMeta && st.scrobbleAccumSec >= 25) {
      st.scrobbleSentForPlay = true;
      sendScrobblePayload(st.scrobbleTrackMeta, st.scrobbleAccumSec, keepalive);
    }
  }

  function startSpotifyOnlyScrobbler() {
    window.addEventListener("pagehide", () => flushPendingScrobble(true));

    setInterval(() => {
      const tr = typeof window.getActiveSpotifyLiveTrack === "function" ? window.getActiveSpotifyLiveTrack() : null;
      if (!tr || !tr.isPlaying || !tr.title) {
        st.scrobbleLastTickTs = 0;
        return;
      }

      const key = tr.id || `${tr.title}|${tr.artist}`;
      const curPos = Number.isFinite(Number(tr.positionSec)) ? Math.max(0, Number(tr.positionSec)) : -1;
      const nowMs = Date.now();
      const durSec = Math.max(30, Number(tr.duration) || 180);

      // 1) Track switched -> flush previous play if >= 25s listened, then reset for new track
      if (key !== st.scrobbleTrackKey) {
        flushPendingScrobble(false);
        st.scrobbleTrackKey = key;
        st.scrobbleTrackMeta = { ...tr };
        st.scrobbleAccumSec = 0;
        st.scrobbleSentForPlay = false;
        st.scrobbleLastPosSec = curPos;
        st.scrobbleLastTickTs = nowMs;
        return;
      }

      // 2) Same track replayed (Repeat 1 or manual restart): positionSec dropped back near 0
      const isReplay =
        curPos >= 0 &&
        st.scrobbleLastPosSec >= 20 &&
        curPos <= 10 &&
        st.scrobbleLastPosSec - curPos >= 15;
      if (isReplay) {
        flushPendingScrobble(false);
        st.scrobbleTrackMeta = { ...tr };
        st.scrobbleAccumSec = 0;
        st.scrobbleSentForPlay = false;
        st.scrobbleLastPosSec = curPos;
        st.scrobbleLastTickTs = nowMs;
        return;
      }

      // 3) Measure actual elapsed listening seconds (prefer real positionSec advance; ignore stalled ticks)
      const wallDelta = st.scrobbleLastTickTs > 0 ? Math.min(12, Math.max(0, (nowMs - st.scrobbleLastTickTs) / 1000)) : 5;
      let deltaSec = wallDelta;
      if (curPos >= 0 && st.scrobbleLastPosSec >= 0) {
        const posDelta = curPos - st.scrobbleLastPosSec;
        if (posDelta > 0 && posDelta <= 12) deltaSec = posDelta;
        else if (posDelta === 0) deltaSec = 0;
        else deltaSec = Math.min(wallDelta, 5);
      }

      st.scrobbleAccumSec += deltaSec;
      st.scrobbleLastPosSec = curPos;
      st.scrobbleLastTickTs = nowMs;
      st.scrobbleTrackMeta = { ...tr };

      // 4) Scrobble once user listened most of the track / near end (or >= 4 min on very long tracks);
      // shorter >= 25s listens are flushed automatically on track change, replay, or pagehide with exact duration!
      const nearEnd = curPos >= 0 && curPos >= Math.max(25, durSec - 10);
      const reachedMainShare = st.scrobbleAccumSec >= Math.min(Math.max(30, durSec * 0.75), 240);
      if (!st.scrobbleSentForPlay && st.scrobbleAccumSec >= 25 && (nearEnd || reachedMainShare)) {
        st.scrobbleSentForPlay = true;
        sendScrobblePayload(tr, st.scrobbleAccumSec, false);
      }
    }, 5000);
  }

  // ==========================================================================
  // EVENT BINDINGS & PUBLIC API
  // ==========================================================================
  function bindEvents() {
    if (el("btnSpModeWeekly")) el("btnSpModeWeekly").onclick = () => setStatsMode("weekly");
    if (el("btnSpModeWrapped")) el("btnSpModeWrapped").onclick = () => setStatsMode("wrapped");

    if (el("spStatsWeekSelect")) {
      el("spStatsWeekSelect").onchange = (e) => {
        st.selectedWeek = e.target.value || "";
        loadCurrentModeData(false);
      };
    }
    if (el("spStatsMonthSelect")) {
      el("spStatsMonthSelect").onchange = (e) => {
        st.selectedMonth = e.target.value || "";
        loadCurrentModeData(false);
      };
    }
    if (el("btnSpStatsSync")) el("btnSpStatsSync").onclick = () => loadCurrentModeData(true);
    if (el("btnSpStatsPlayMix")) el("btnSpStatsPlayMix").onclick = playCurrentTopMix;
    if (el("btnSpStatsSharePng")) el("btnSpStatsSharePng").onclick = () => exportShareCardPng(st.mode, st.storyPalette);

    // Story Modal Controls
    if (el("btnSpwClose")) el("btnSpwClose").onclick = closeWrappedStories;
    if (el("spWrappedStoryModal")) {
      el("spWrappedStoryModal").onclick = (e) => {
        if (e.target === el("spWrappedStoryModal")) closeWrappedStories();
      };
    }
    if (el("btnSpwMute")) {
      el("btnSpwMute").onclick = () => wrappedDJ.toggleMute();
    }
    const toggleStoryPause = () => {
      st.storyPaused = !st.storyPaused;
      if (el("btnSpwPause")) el("btnSpwPause").textContent = st.storyPaused ? "▶" : "❚❚";
      if (el("spWrappedStoryShell")) el("spWrappedStoryShell").classList.toggle("is-paused", st.storyPaused);
      wrappedDJ.setPaused(st.storyPaused);
    };
    if (el("btnSpwPause")) el("btnSpwPause").onclick = toggleStoryPause;
    const goPrev = () => {
      if (st.storySlide > 0) renderStorySlide(st.storySlide - 1);
    };
    const goNext = () => {
      if (st.storySlide >= st.storyCount - 1) closeWrappedStories();
      else renderStorySlide(st.storySlide + 1);
    };
    if (el("btnSpwPrev")) el("btnSpwPrev").onclick = goPrev;
    if (el("btnSpwNext")) el("btnSpwNext").onclick = goNext;
    if (el("btnSpwPrevBtn")) el("btnSpwPrevBtn").onclick = goPrev;
    if (el("btnSpwNextBtn")) el("btnSpwNextBtn").onclick = goNext;

    window.addEventListener("keydown", (e) => {
      if (!st.storyOpen) return;
      if (e.key === "Escape") closeWrappedStories();
      else if (e.key === "ArrowRight") goNext();
      else if (e.key === "ArrowLeft") goPrev();
      else if (e.key.toLowerCase() === "m") wrappedDJ.toggleMute();
      else if (e.key === " ") {
        e.preventDefault();
        toggleStoryPause();
      }
    });
  }

  window.AuraSpotifyWrapped = {
    openStatsTab(mode = null) {
      if (mode) setStatsMode(mode);
      else loadCurrentModeData(false);
    },
    openWrappedStories,
    refresh() {
      loadCurrentModeData(true);
    },
  };

  document.addEventListener("DOMContentLoaded", () => {
    bindEvents();
    startSpotifyOnlyScrobbler();
  });
})();
