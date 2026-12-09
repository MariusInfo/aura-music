/* ============================================================================
 * AURA MUSIC — LRCLIB SYNCED LYRICS VIEW & NOW PLAYING RIGHT PANEL (Phase 3)
 * - Direct LRCLIB API (/api/get + /api/search fallback + backend fallback)
 * - Persistent LRU cache in localStorage + memory cache
 * - Auto-scroll centered with automatic temporary pause on manual user scroll
 * - Click any synced line to seek instantly
 * - Collapsible Right "Now Playing View" (Cover, About Artist, Credits, Next Up)
 * ============================================================================ */
(function () {
  const CACHE_STORAGE_KEY = "aura_sp_lrclib_cache_v1";
  const MAX_CACHE_ENTRIES = 50;

  const memCache = new Map();
  const artistCardCache = new Map();
  const creditsCardCache = new Map();

  let currentLyricsKey = "";
  let currentParsedLines = [];
  let currentPlainLines = [];
  let currentSourceLabel = "";
  let manualScrollUntil = 0;
  let stageOpen = false;
  let activeLineIndex = -1;
  let lastNpTrackId = "";
  let syncTickTimer = null;

  const el = (id) => document.getElementById(id);

  function bridge() {
    return window.AuraSpotifyBridge || null;
  }

  function loadStorageCache() {
    try {
      const obj = JSON.parse(localStorage.getItem(CACHE_STORAGE_KEY) || "{}");
      return obj && typeof obj === "object" ? obj : {};
    } catch (_) {
      return {};
    }
  }

  function saveToCache(key, entry) {
    memCache.set(key, entry);
    try {
      const store = loadStorageCache();
      store[key] = { ...entry, ts: Date.now() };
      const keys = Object.keys(store);
      if (keys.length > MAX_CACHE_ENTRIES) {
        keys.sort((a, b) => (store[a].ts || 0) - (store[b].ts || 0));
        for (const old of keys.slice(0, keys.length - MAX_CACHE_ENTRIES)) {
          delete store[old];
        }
      }
      localStorage.setItem(CACHE_STORAGE_KEY, JSON.stringify(store));
    } catch (_) {}
  }

  function getFromCache(key) {
    if (memCache.has(key)) return memCache.get(key);
    const store = loadStorageCache();
    if (store[key]) {
      memCache.set(key, store[key]);
      return store[key];
    }
    return null;
  }

  function parseLrcText(raw) {
    if (!raw || typeof raw !== "string") return [];
    const lines = [];
    const rx = /\[(\d{1,2}):(\d{2})(?:[.:](\d{1,3}))?\]/g;
    for (const ln of raw.split(/\r?\n/)) {
      const times = [];
      let m;
      rx.lastIndex = 0;
      while ((m = rx.exec(ln)) !== null) {
        const min = parseInt(m[1], 10);
        const sec = parseInt(m[2], 10);
        const frac = m[3] ? parseInt(m[3].slice(0, 3).padEnd(3, "0"), 10) / 1000 : 0;
        times.push(min * 60 + sec + frac);
      }
      const text = ln.replace(/\[.*?\]/g, "").trim();
      if (times.length && text) {
        for (const t of times) lines.push({ time: t, text });
      }
    }
    lines.sort((a, b) => a.time - b.time);
    return lines;
  }

  function cleanTrackTitle(title) {
    return String(title || "")
      .replace(/\s*\((?:feat\.|ft\.|with|remaster(?:ed)?|deluxe|bonus|explicit|radio edit)[^)]*\)/gi, "")
      .replace(/\s*-\s*(?:remaster(?:ed)?|single version|radio edit|explicit|live).*$/i, "")
      .trim();
  }

  async function fetchLrclibLyrics(track) {
    if (!track || !track.title) return { synced: "", plain: "", source: "" };
    const artistPrimary = String(track.artist || "").split(",")[0].trim();
    const titleRaw = String(track.title || "").trim();
    const titleClean = cleanTrackTitle(titleRaw) || titleRaw;
    const album = String(track.album || "").trim();
    const durSec = Math.round(Number(track.duration || 0));

    const key = `${artistPrimary.toLowerCase()}|${titleClean.toLowerCase()}|${Math.round(durSec / 4)}`;
    const cached = getFromCache(key);
    if (cached && (cached.synced || cached.plain)) {
      return cached;
    }

    let result = null;
    // 1. Direct LRCLIB /api/get
    try {
      const qs = new URLSearchParams({
        artist_name: artistPrimary,
        track_name: titleClean,
      });
      if (album) qs.set("album_name", album);
      if (durSec > 10) qs.set("duration", String(durSec));
      const r = await fetch(`https://lrclib.net/api/get?${qs.toString()}`);
      if (r.ok) {
        const d = await r.json();
        if (d && (d.syncedLyrics || d.plainLyrics)) {
          result = {
            synced: String(d.syncedLyrics || ""),
            plain: String(d.plainLyrics || ""),
            source: d.syncedLyrics ? "LRCLIB Synced" : "LRCLIB Plain",
          };
        }
      }
    } catch (_) {}

    // 2. Fallback: Direct LRCLIB /api/search
    if (!result || !result.synced) {
      try {
        const q = `${artistPrimary} ${titleClean}`.trim();
        const r2 = await fetch(`https://lrclib.net/api/search?q=${encodeURIComponent(q)}`);
        if (r2.ok) {
          const arr = await r2.json();
          if (Array.isArray(arr) && arr.length) {
            const best =
              arr.find((x) => x && x.syncedLyrics && (!durSec || Math.abs((x.duration || 0) - durSec) <= 8)) ||
              arr.find((x) => x && x.syncedLyrics) ||
              arr.find((x) => x && x.plainLyrics);
            if (best && (best.syncedLyrics || best.plainLyrics)) {
              result = {
                synced: String(best.syncedLyrics || ""),
                plain: String(best.plainLyrics || ""),
                source: best.syncedLyrics ? "LRCLIB Search" : "LRCLIB Plain",
              };
            }
          }
        }
      } catch (_) {}
    }

    // 3. Backend fallback (/api/spotify/lyrics includes NetEase LRC)
    if (!result || (!result.synced && !result.plain)) {
      try {
        const qs3 = new URLSearchParams({ artist: artistPrimary, title: titleRaw, duration: String(durSec) });
        const r3 = await fetch(`/api/spotify/lyrics?${qs3.toString()}`);
        if (r3.ok) {
          const d3 = await r3.json();
          if (d3 && (d3.synced || d3.plain)) {
            result = {
              synced: String(d3.synced || ""),
              plain: String(d3.plain || ""),
              source: d3.source || "Aura Lyrics",
            };
          }
        }
      } catch (_) {}
    }

    const finalOut = result || { synced: "", plain: "", source: "" };
    if (finalOut.synced || finalOut.plain) saveToCache(key, finalOut);
    return finalOut;
  }

  function renderLyricsIntoStage() {
    const scrollBox = el("spLyricsStageScroll");
    const srcBadge = el("spLyricsStageSource");
    if (!scrollBox) return;
    scrollBox.innerHTML = "";
    activeLineIndex = -1;
    if (srcBadge) {
      srcBadge.textContent = currentSourceLabel ? `● ${currentSourceLabel.toUpperCase()} • CLICK PE VERS PENTRU SEEK` : "LRCLIB";
    }

    if (currentParsedLines.length) {
      const frag = document.createDocumentFragment();
      currentParsedLines.forEach((ln, idx) => {
        const div = document.createElement("div");
        div.className = "sp-lrc-line";
        div.dataset.lrcIdx = String(idx);
        div.textContent = ln.text;
        div.onclick = () => {
          manualScrollUntil = 0;
          hideResumePill();
          const br = bridge();
          if (br) br.seekToMs(Math.round(ln.time * 1000));
          highlightLyricsAtSec(ln.time);
        };
        frag.appendChild(div);
      });
      scrollBox.appendChild(frag);
    } else if (currentPlainLines.length) {
      const frag = document.createDocumentFragment();
      for (const txt of currentPlainLines) {
        const div = document.createElement("div");
        div.className = "sp-lrc-line plain";
        div.textContent = txt || " ";
        frag.appendChild(div);
      }
      scrollBox.appendChild(frag);
    } else {
      scrollBox.innerHTML = `<div class="empty-box" style="margin-top:40px">Nu s-au găsit versuri pentru această piesă pe LRCLIB.</div>`;
    }
  }

  function hideResumePill() {
    const p = el("btnSpLyricsResumeScroll");
    if (p) p.hidden = true;
  }

  function highlightLyricsAtSec(curSec) {
    if (!currentParsedLines.length) return;
    let idx = -1;
    for (let i = 0; i < currentParsedLines.length; i++) {
      if (curSec + 0.18 >= currentParsedLines[i].time) idx = i;
      else break;
    }
    if (idx === activeLineIndex) return;
    activeLineIndex = idx;

    const autoScrollAllowed = Date.now() >= manualScrollUntil;
    const stageScroll = el("spLyricsStageScroll");
    if (stageOpen && stageScroll) {
      const nodes = stageScroll.querySelectorAll(".sp-lrc-line");
      nodes.forEach((n, i) => {
        n.classList.toggle("active", i === idx);
        n.classList.toggle("passed", idx >= 0 && i < idx);
        if (i === idx && autoScrollAllowed) {
          n.scrollIntoView({ behavior: document.body.classList.contains("eco-ram-mode") ? "auto" : "smooth", block: "center" });
        }
      });
    }

    // Also keep drawer lyrics synced if open
    const drawerBox = el("spLyricsContainer");
    if (drawerBox) {
      const dNodes = drawerBox.querySelectorAll(".k-line");
      dNodes.forEach((n, i) => {
        const act = i === idx;
        n.classList.toggle("active", act);
        if (act && autoScrollAllowed && !el("spDrawerLyricsPane").hidden) {
          n.scrollIntoView({ behavior: document.body.classList.contains("eco-ram-mode") ? "auto" : "smooth", block: "center" });
        }
      });
    }
  }

  async function ensureLyricsForTrack(tr, forceRender = false) {
    if (!tr || !tr.title) return;
    const key = tr.id || `${tr.artist}|${tr.title}`;
    if (el("spLyricsStageCover") && tr.cover) {
      el("spLyricsStageCover").src = typeof resolveCoverSrc === "function" ? resolveCoverSrc(tr.cover) : tr.cover;
    }
    if (el("spLyricsStageTitle")) el("spLyricsStageTitle").textContent = tr.title;
    if (el("spLyricsStageArtist")) el("spLyricsStageArtist").textContent = tr.artist || "";

    if (currentLyricsKey === key && !forceRender) {
      return;
    }
    currentLyricsKey = key;
    if (el("spLyricsStageScroll")) {
      el("spLyricsStageScroll").innerHTML = `<div class="empty-box" style="margin-top:40px">Se încarcă versurile sincronizate din LRCLIB...</div>`;
    }

    const res = await fetchLrclibLyrics(tr);
    if (currentLyricsKey !== key) return;
    currentParsedLines = parseLrcText(res.synced || "");
    currentPlainLines = res.plain ? res.plain.split(/\r?\n/) : [];
    currentSourceLabel = res.source || "";
    renderLyricsIntoStage();

    // Sync into drawer container too so Fullscreen & Drawer share identical LRCLIB lines!
    const drawerBox = el("spLyricsContainer");
    if (drawerBox) {
      drawerBox.innerHTML = "";
      if (currentParsedLines.length) {
        const badge = document.createElement("div");
        badge.style.cssText = "font-family:'JetBrains Mono',monospace;font-size:10px;font-weight:700;color:var(--accent-2);letter-spacing:0.08em;margin-bottom:6px;opacity:0.9";
        badge.textContent = `● ${currentSourceLabel.toUpperCase()} (CLICK PENTRU SEEK)`;
        drawerBox.appendChild(badge);
        currentParsedLines.forEach((ln) => {
          const div = document.createElement("div");
          div.className = "k-line";
          div.textContent = ln.text;
          div.onclick = () => {
            const br = bridge();
            if (br) br.seekToMs(Math.round(ln.time * 1000));
            highlightLyricsAtSec(ln.time);
          };
          drawerBox.appendChild(div);
        });
      } else if (currentPlainLines.length) {
        const badge = document.createElement("div");
        badge.style.cssText = "font-family:'JetBrains Mono',monospace;font-size:10px;font-weight:600;color:#94a3b8;margin-bottom:6px";
        badge.textContent = "VERSURI STATICE (LRCLIB)";
        drawerBox.appendChild(badge);
        for (const line of currentPlainLines) {
          const div = document.createElement("div");
          div.className = "k-line";
          div.style.cssText = "opacity:0.86;cursor:default;font-size:0.86rem";
          div.textContent = line || " ";
          drawerBox.appendChild(div);
        }
      } else {
        drawerBox.innerHTML = `<div class="mp-lyrics-empty">Nu s-au găsit versuri pentru această melodie.</div>`;
      }
    }

    const br = bridge();
    if (br) {
      const info = br.getPlaybackInfo();
      highlightLyricsAtSec((info.positionMs || 0) / 1000);
    }
  }

  function openLyricsStage(forceState = null) {
    const pane = el("spLyricsStagePane");
    if (!pane) return;
    const next = forceState === null ? !stageOpen : Boolean(forceState);
    if (next === stageOpen) return;
    stageOpen = next;
    pane.hidden = !stageOpen;
    if (el("btnSpLyricsStageToggle")) el("btnSpLyricsStageToggle").classList.toggle("active", stageOpen);

    // Hide standard content below while stage lyrics is open
    const hideOthers = stageOpen;
    for (const id of ["spHomeRich", "spContentHero", "spTrackTableCard", "spSearchCards", "spCardsToolbar", "spLoadMoreRow", "spAlbumFooterWrap", "spArtistRelatedWrap", "spWhatsNewPane", "spStatsWorkspace"]) {
      const node = el(id);
      if (!node) continue;
      if (hideOthers) {
        if (!node.hidden) {
          node.dataset.prevVisBeforeLyrics = "1";
          node.hidden = true;
        }
      } else if (node.dataset.prevVisBeforeLyrics === "1") {
        delete node.dataset.prevVisBeforeLyrics;
        node.hidden = false;
      }
    }

    if (stageOpen) {
      const br = bridge();
      const info = br ? br.getPlaybackInfo() : null;
      if (info && info.track) {
        ensureLyricsForTrack(info.track, false);
        highlightLyricsAtSec((info.positionMs || 0) / 1000);
      } else if (el("spLyricsStageScroll")) {
        el("spLyricsStageScroll").innerHTML = `<div class="empty-box" style="margin-top:40px">Pornește o piesă pe Spotify pentru a afișa versurile sincronizate.</div>`;
      }
    }
  }

  /* =========================================================================
     COLLAPSIBLE RIGHT "NOW PLAYING VIEW" (Cover, About Artist, Credits, Queue)
     ========================================================================= */
  async function updateNowPlayingPanel(force = false) {
    const pane = el("spDrawerNowPane");
    if (!pane || pane.hidden) return;
    const br = bridge();
    if (!br) return;
    const info = br.getPlaybackInfo();
    const tr = info.track;

    const covWrap = el("spNpCoverWrap");
    if (covWrap) covWrap.classList.toggle("is-playing", Boolean(info.isPlaying));

    if (!tr || !tr.title) {
      if (el("spNpTitle")) el("spNpTitle").textContent = "Nimic în redare";
      if (el("spNpArtist")) el("spNpArtist").textContent = "Alege o melodie din Spotify Live";
      return;
    }

    const covSrc = tr.cover ? (typeof resolveCoverSrc === "function" ? resolveCoverSrc(tr.cover) : tr.cover) : "";
    if (el("spNpCover") && covSrc) el("spNpCover").src = covSrc;
    if (el("spNpTitle")) el("spNpTitle").textContent = tr.title;

    const arBox = el("spNpArtist");
    if (arBox) {
      arBox.innerHTML = "";
      const list = Array.isArray(tr.artists) && tr.artists.length
        ? tr.artists
        : String(tr.artist || "").split(",").map((s) => ({ id: "", name: s.trim() })).filter((a) => a.name);
      list.forEach((a, i) => {
        if (i > 0) arBox.appendChild(document.createTextNode(", "));
        const s = document.createElement("span");
        s.className = "sp-link-inline";
        s.textContent = a.name;
        s.onclick = () => br.openArtist(a.id, a.name);
        arBox.appendChild(s);
      });
    }

    const likeBtn = el("btnSpNpLike");
    if (likeBtn) {
      const isLiked = Boolean(tr.liked || (br.sp && br.sp.likedIds && br.sp.likedIds.has(tr.id)));
      likeBtn.classList.toggle("liked", isLiked);
      likeBtn.innerHTML = isLiked ? "♥" : "♡";
      likeBtn.onclick = () => {
        if (el("btnSpNowLike")) el("btnSpNowLike").click();
      };
    }

    const copyBtn = el("btnSpNpCopyLink");
    if (copyBtn) {
      copyBtn.onclick = () => {
        const url = tr.source_url || (tr.id ? `https://open.spotify.com/track/${tr.id}` : "");
        if (url && navigator.clipboard) {
          navigator.clipboard.writeText(url).then(() => {
            if (typeof showToast === "function") showToast("Link piesă copiat!");
          }).catch(() => {});
        }
      };
    }

    const reqId = tr.id || tr.title;
    if (!force && lastNpTrackId === reqId) {
      return;
    }
    lastNpTrackId = reqId;

    // 1. Load Track Credits card
    const credBox = el("spNpCreditsBody");
    if (credBox) {
      credBox.innerHTML = `<div style="font-size:11px;color:var(--txt-muted)">Se încarcă creditele...</div>`;
      let cred = tr.id ? creditsCardCache.get(tr.id) : null;
      if (!cred && tr.id) {
        try {
          const rc = await fetch(`/api/spotify/track/${encodeURIComponent(tr.id)}/credits`);
          if (lastNpTrackId !== reqId) return;
          if (rc.ok) {
            cred = await rc.json();
            if (lastNpTrackId !== reqId) return;
            creditsCardCache.set(tr.id, cred);
          }
        } catch (_) {}
      }
      if (lastNpTrackId !== reqId) return;
      const fullTr = (cred && cred.track) || tr;
      credBox.innerHTML = "";
      const addRow = (k, v, clickFn = null) => {
        if (!v) return;
        const r = document.createElement("div");
        r.className = "sp-np-credit-item";
        r.innerHTML = `<span></span><strong></strong>`;
        r.querySelector("span").textContent = k;
        const st = r.querySelector("strong");
        st.textContent = String(v);
        if (clickFn) {
          st.className = "sp-link-inline";
          st.onclick = clickFn;
        }
        credBox.appendChild(r);
      };
      addRow("Artiști", fullTr.artist || tr.artist);
      addRow("Album", fullTr.album || tr.album, fullTr.album_id ? () => br.openAlbum(fullTr.album_id) : null);
      if (cred && cred.label) addRow("Label", cred.label);
      if (fullTr.year) addRow("An", fullTr.year);
      if (cred && cred.bpm) addRow("BPM", `${cred.bpm}`);
    }

    // 2. Load About Artist card
    const arCard = el("spNpAboutArtistCard");
    if (arCard) {
      const leadArtist = (Array.isArray(tr.artists) && tr.artists[0]) || { id: "", name: String(tr.artist || "").split(",")[0].trim() };
      let arId = leadArtist.id || "";
      if (!arId && leadArtist.name) {
        try {
          const rr = await fetch(`/api/spotify/artist/resolve?name=${encodeURIComponent(leadArtist.name)}`);
          if (lastNpTrackId !== reqId) return;
          const rd = await rr.json();
          if (lastNpTrackId !== reqId) return;
          if (rd && rd.id) arId = rd.id;
        } catch (_) {}
      }
      if (lastNpTrackId !== reqId) return;
      if (arId) {
        let arData = artistCardCache.get(arId);
        if (!arData) {
          try {
            const ra = await fetch(`/api/spotify/artist/${encodeURIComponent(arId)}/brief`);
            if (lastNpTrackId !== reqId) return;
            if (ra.ok) {
              arData = await ra.json();
              if (lastNpTrackId !== reqId) return;
              artistCardCache.set(arId, arData);
            }
          } catch (_) {}
        }
        if (lastNpTrackId !== reqId) return;
        if (arData) {
          arCard.hidden = false;
          const img = el("spNpArtistImg");
          if (img && arData.thumbnail) img.src = typeof resolveCoverSrc === "function" ? resolveCoverSrc(arData.thumbnail) : arData.thumbnail;
          if (el("spNpArtistName")) {
            el("spNpArtistName").textContent = arData.title || leadArtist.name;
            el("spNpArtistName").onclick = () => br.openArtist(arData.id);
          }
          if (el("spNpArtistBanner")) el("spNpArtistBanner").onclick = () => br.openArtist(arData.id);
          if (el("spNpArtistStats")) {
            const fNum = Number(arData.followers || 0);
            const fStr = fNum >= 1000000 ? `${(fNum / 1000000).toFixed(1)}M urmăritori` : (fNum >= 1000 ? `${(fNum / 1000).toFixed(1)}K urmăritori` : (fNum ? `${fNum} urmăritori` : ""));
            el("spNpArtistStats").textContent = [arData.listeners_label || fStr, (arData.genres || []).slice(0, 2).join(", ")].filter(Boolean).join(" • ");
          }
          const folBtn = el("btnSpNpFollow");
          if (folBtn) {
            folBtn.classList.toggle("following", Boolean(arData.is_following));
            folBtn.textContent = arData.is_following ? "Following" : "Follow";
            folBtn.onclick = async () => {
              const next = !folBtn.classList.contains("following");
              const r = await fetch("/api/spotify/artist/follow", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ artist_id: arData.id, follow: next }),
              }).catch(() => null);
              if (r && r.ok) {
                arData.is_following = next;
                folBtn.classList.toggle("following", next);
                folBtn.textContent = next ? "Following" : "Follow";
                if (typeof showToast === "function") showToast(next ? `Urmărești pe ${arData.title}!` : `Nu mai urmărești pe ${arData.title}.`);
              }
            };
          }
        }
      } else {
        arCard.hidden = true;
      }
    }

    // 3. Load Next in Queue preview
    const nxtWrap = el("spNpNextQueueBody");
    if (nxtWrap) {
      try {
        const rq = await fetch(`/api/spotify/queue?t=${Date.now()}`, { cache: "no-store" });
        if (lastNpTrackId !== reqId) return;
        const dq = await rq.json();
        if (lastNpTrackId !== reqId) return;
        const firstNext = (dq.queue || [])[0] || null;
        if (firstNext) {
          nxtWrap.innerHTML = `
            <div class="sp-np-next-row" id="spNpNextClick">
              <img alt="" />
              <div style="min-width:0;flex:1">
                <div class="sp-pl-name"></div>
                <div class="sp-pl-sub"></div>
              </div>
            </div>
          `;
          const nImg = nxtWrap.querySelector("img");
          const rawThumb = firstNext.thumbnail || firstNext.cover_small || "";
          if (nImg && rawThumb) {
            nImg.src = typeof resolveCoverSrc === "function" ? resolveCoverSrc(rawThumb) : rawThumb;
          }
          nxtWrap.querySelector(".sp-pl-name").textContent = firstNext.title;
          nxtWrap.querySelector(".sp-pl-sub").textContent = firstNext.artist;
          nxtWrap.querySelector("#spNpNextClick").onclick = () => {
            if (firstNext.uri) br.playTracks([firstNext.uri], firstNext);
          };
        } else {
          nxtWrap.innerHTML = `<div style="font-size:11.5px;color:var(--txt-muted)">Coada este goală.</div>`;
        }
      } catch (_) {}
    }
  }

  function startLyricsSyncLoop() {
    if (syncTickTimer) return;
    syncTickTimer = setInterval(() => {
      if (document.hidden) return;
      const br = bridge();
      if (!br) return;
      const info = br.getPlaybackInfo();
      if (!info || !info.connected) return;

      const tr = info.track;
      if (tr && tr.title) {
        const trKey = tr.id || `${tr.artist}|${tr.title}`;
        const drawerVisible = el("spSideDrawer") && !el("spSideDrawer").hidden;
        if (stageOpen || (drawerVisible && el("spDrawerLyricsPane") && !el("spDrawerLyricsPane").hidden)) {
          if (trKey !== currentLyricsKey) {
            ensureLyricsForTrack(tr, false);
          } else if (info.isPlaying) {
            highlightLyricsAtSec((info.positionMs || 0) / 1000);
          }
        }
        if (drawerVisible && el("spDrawerNowPane") && !el("spDrawerNowPane").hidden) {
          if (lastNpTrackId !== (tr.id || tr.title)) {
            updateNowPlayingPanel(true);
          } else if (el("spNpCoverWrap")) {
            el("spNpCoverWrap").classList.toggle("is-playing", Boolean(info.isPlaying));
          }
        }
      }
    }, 320);
  }

  document.addEventListener("DOMContentLoaded", () => {
    const scrollBox = el("spLyricsStageScroll");
    if (scrollBox) {
      const pauseAuto = () => {
        manualScrollUntil = Date.now() + 4500;
        const p = el("btnSpLyricsResumeScroll");
        if (p && currentParsedLines.length) p.hidden = false;
      };
      scrollBox.addEventListener("wheel", pauseAuto, { passive: true });
      scrollBox.addEventListener("touchstart", pauseAuto, { passive: true });
      scrollBox.addEventListener("pointerdown", pauseAuto, { passive: true });
    }

    if (el("btnSpLyricsResumeScroll")) {
      el("btnSpLyricsResumeScroll").onclick = () => {
        manualScrollUntil = 0;
        hideResumePill();
        activeLineIndex = -1;
        const br = bridge();
        if (br) highlightLyricsAtSec((br.getPlaybackInfo().positionMs || 0) / 1000);
      };
    }

    if (el("btnSpLyricsStageClose")) {
      el("btnSpLyricsStageClose").onclick = () => openLyricsStage(false);
    }
    if (el("btnSpExpandLyricsStage")) {
      el("btnSpExpandLyricsStage").onclick = () => openLyricsStage(true);
    }
    if (el("btnSpNpOpenQueue")) {
      el("btnSpNpOpenQueue").onclick = () => {
        if (el("btnSpDrawerQueue")) el("btnSpDrawerQueue").click();
      };
    }

    startLyricsSyncLoop();
  });

  window.AuraSpLyrics = {
    fetchLrclibLyrics,
    ensureLyricsForTrack,
    openLyricsStage,
    isStageOpen: () => stageOpen,
    highlightAtSec: highlightLyricsAtSec,
    updateNowPlayingPanel,
    getParsedLines: () => currentParsedLines,
  };
})();
