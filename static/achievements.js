/* ============================================================================
 * AURA MUSIC — ACHIEVEMENTS, XP, DAILY QUESTS, REWARDS & 3D TROPHY ENGINE
 * Supports both Native Desktop FastAPI backend + Web Studio localStorage mode.
 * ============================================================================ */
(function () {
  const $ = (id) => document.getElementById(id);

  // ---- Crisp SVG Icons (Lucide-aligned) ----
  const ACH_ICONS = {
    trophy: '<path d="M6 9H4.5a2.5 2.5 0 0 1 0-5H6"/><path d="M18 9h1.5a2.5 2.5 0 0 0 0-5H18"/><path d="M4 22h16"/><path d="M10 14.66V17c0 .55-.47.98-.97 1.21C7.85 18.75 7 20.24 7 22"/><path d="M14 14.66V17c0 .55.47.98.97 1.21C16.15 18.75 17 20.24 17 22"/><path d="M18 2H6v7a6 6 0 0 0 12 0V2Z"/>',
    download: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" x2="12" y1="15" y2="3"/>',
    layers: '<polygon points="12 2 2 7 12 12 22 7 12 2"/><polyline points="2 17 12 22 22 17"/><polyline points="2 12 12 17 22 12"/>',
    archive: '<rect width="20" height="5" x="2" y="3" rx="1"/><path d="M4 8v11a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8"/><path d="M10 12h4"/>',
    crown: '<path d="m2 4 3 12h14l3-12-6 7-4-7-4 7-6-7zm3 16h14"/>',
    gem: '<path d="M6 3h12l4 6-10 13L2 9Z"/><path d="M11 3 8 9l4 13 4-13-3-6"/><path d="M2 9h20"/>',
    diamond: '<path d="M2.7 10.3a2.41 2.41 0 0 0 0 3.41l7.59 7.59a2.41 2.41 0 0 0 3.41 0l7.59-7.59a2.41 2.41 0 0 0 0-3.41l-7.59-7.59a2.41 2.41 0 0 0-3.41 0Z"/>',
    film: '<rect width="18" height="18" x="3" y="3" rx="2"/><path d="M7 3v18"/><path d="M17 3v18"/><path d="M3 7.5h4"/><path d="M3 12h18"/><path d="M3 16.5h4"/><path d="M17 7.5h4"/><path d="M17 16.5h4"/>',
    list: '<line x1="8" x2="21" y1="6" y2="6"/><line x1="8" x2="21" y1="12" y2="12"/><line x1="8" x2="21" y1="18" y2="18"/><line x1="3" x2="3.01" y1="6" y2="6"/><line x1="3" x2="3.01" y1="12" y2="12"/><line x1="3" x2="3.01" y1="18" y2="18"/>',
    globe: '<circle cx="12" cy="12" r="10"/><path d="M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20"/><path d="M2 12h20"/>',
    harddrive: '<line x1="22" x2="2" y1="12" y2="12"/><path d="M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z"/><line x1="6" x2="6.01" y1="16" y2="16"/><line x1="10" x2="10.01" y1="16" y2="16"/>',
    play: '<polygon points="6 3 20 12 6 21 6 3"/>',
    music: '<path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/>',
    headphones: '<path d="M3 14h3a2 2 0 0 1 2 2v3a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-7a9 9 0 0 1 18 0v7a2 2 0 0 1-2 2h-1a2 2 0 0 1-2-2v-3a2 2 0 0 1 2-2h3"/>',
    clock: '<circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/>',
    zap: '<polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/>',
    infinity: '<path d="M12 12c-2-2.67-4-4-6-4a4 4 0 1 0 0 8c2 0 4-1.33 6-4Zm0 0c2 2.67 4 4 6 4a4 4 0 0 0 0-8c-2 0-4 1.33-6 4Z"/>',
    mic: '<rect x="9" y="2" width="6" height="11" rx="3"/><path d="M5 10a7 7 0 0 0 14 0"/><line x1="12" y1="17" x2="12" y2="22"/><line x1="8" y1="22" x2="16" y2="22"/>',
    disc: '<circle cx="12" cy="12" r="10"/><circle cx="12" cy="12" r="3"/>',
    sparkles: '<path d="m12 3-1.912 5.813a2 2 0 0 1-1.275 1.275L3 12l5.813 1.912a2 2 0 0 1 1.275 1.275L12 21l1.912-5.813a2 2 0 0 1 1.275-1.275L21 12l-5.813-1.912a2 2 0 0 1-1.275-1.275L12 3Z"/>',
    sliders: '<line x1="21" x2="14" y1="4" y2="4"/><line x1="10" x2="3" y1="4" y2="4"/><line x1="21" x2="12" y1="12" y2="12"/><line x1="8" x2="3" y1="12" y2="12"/><line x1="21" x2="16" y1="20" y2="20"/><line x1="12" x2="3" y1="20" y2="20"/><line x1="14" x2="14" y1="2" y2="6"/><line x1="8" x2="8" y1="10" y2="14"/><line x1="16" x2="16" y1="18" y2="22"/>',
    moon: '<path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/>',
    orbit: '<circle cx="12" cy="12" r="3"/><circle cx="19" cy="5" r="2"/><circle cx="5" cy="19" r="2"/><path d="M10.4 21.9a10 10 0 0 0 9.941-15.416"/><path d="M13.5 2.1a10 10 0 0 0-9.841 15.416"/>',
    wand: '<path d="M15 4V2"/><path d="M15 16v-2"/><path d="M8 9h2"/><path d="M20 9h2"/><path d="M17.8 11.8 19 13"/><path d="M15 9h.01"/><path d="M17.8 6.2 19 5"/><path d="m3 21 9-9"/><path d="M12.2 6.2 11 5"/>',
    wave: '<path d="M2 10v3"/><path d="M6 6v11"/><path d="M10 3v18"/><path d="M14 8v7"/><path d="M18 5v13"/><path d="M22 10v3"/>',
    scissors: '<circle cx="6" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><line x1="20" x2="8.12" y1="4" y2="15.88"/><line x1="14.47" x2="20" y1="14.48" y2="20"/><line x1="8.12" x2="12" y1="8.12" y2="12"/>',
    cpu: '<rect width="16" height="16" x="4" y="4" rx="2"/><rect width="6" height="6" x="9" y="9" rx="1"/><path d="M15 2v2"/><path d="M15 20v2"/><path d="M2 15h2"/><path d="M2 9h2"/><path d="M20 15h2"/><path d="M20 9h2"/><path d="M9 2v2"/><path d="M9 20v2"/>',
    mix: '<path d="M4 21v-7"/><path d="M4 10V3"/><path d="M12 21v-9"/><path d="M12 8V3"/><path d="M20 21v-5"/><path d="M20 12V3"/><path d="M2 14h4"/><path d="M10 8h4"/><path d="M18 16h4"/>',
    stem: '<path d="M12 3v18"/><path d="M5 10l7-7 7 7"/>',
    brain: '<path d="M12 5a3 3 0 1 0-5.997.125 4 4 0 0 0-2.526 5.77 4 4 0 0 0 .556 6.588A4 4 0 1 0 12 18Z"/><path d="M12 5a3 3 0 1 1 5.997.125 4 4 0 0 1 2.526 5.77 4 4 0 0 1-.556 6.588A4 4 0 1 1 12 18Z"/>',
    radio: '<path d="M4.9 19.1C1 15.2 1 8.8 4.9 4.9"/><path d="M7.8 16.2c-2.3-2.3-2.3-6.1 0-8.5"/><circle cx="12" cy="12" r="2"/><path d="M16.2 7.8c2.3 2.3 2.3 6.1 0 8.5"/><path d="M19.1 4.9C23 8.8 23 15.1 19.1 19"/>',
    signal: '<path d="M2 20h.01"/><path d="M7 20v-4"/><path d="M12 20v-8"/><path d="M17 20V8"/><path d="M22 4v16"/>',
    heart: '<path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/>',
    flame: '<path d="M8.5 14.5A2.5 2.5 0 0 0 11 12c0-1.38-.5-2-1-3-1.072-2.143-.224-4.054 2-6 .5 2.5 2 4.9 4 6.5 2 1.6 3 3.5 3 5.5a7 7 0 1 1-14 0c0-1.153.433-2.294 1-3a2.5 2.5 0 0 0 2.5 2.5z"/>',
    fire: '<path d="M8.5 14.5A2.5 2.5 0 0 0 11 12c0-1.38-.5-2-1-3-1.072-2.143-.224-4.054 2-6 .5 2.5 2 4.9 4 6.5 2 1.6 3 3.5 3 5.5a7 7 0 1 1-14 0c0-1.153.433-2.294 1-3a2.5 2.5 0 0 0 2.5 2.5z"/>',
    sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2"/><path d="M12 20v2"/><path d="m4.93 4.93 1.41 1.41"/><path d="m17.66 17.66 1.41 1.41"/><path d="M2 12h2"/><path d="M20 12h2"/><path d="m6.34 17.66-1.41 1.41"/><path d="m19.07 4.93-1.41 1.41"/>',
    trending: '<polyline points="22 7 13.5 15.5 8.5 10.5 2 17"/><polyline points="16 7 22 7 22 13"/>',
    compass: '<circle cx="12" cy="12" r="10"/><polygon points="16.24 7.76 14.12 14.12 7.76 16.24 9.88 9.88 16.24 7.76"/>',
    search: '<circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/>',
    target: '<circle cx="12" cy="12" r="10"/><circle cx="12" cy="12" r="6"/><circle cx="12" cy="12" r="2"/>',
    leaf: '<path d="M11 20A7 7 0 0 1 9.8 6.1C15.5 5 17 4.48 19 2c1 2 2 4.18 2 8 0 5.5-4.78 10-10 10Z"/><path d="M2 21c0-3 1.85-5.36 5.08-6C9.5 14.52 12 13 13 12"/>',
    keyboard: '<rect width="20" height="16" x="2" y="4" rx="2"/><path d="M6 8h.001"/><path d="M10 8h.001"/><path d="M14 8h.001"/><path d="M18 8h.001"/><path d="M8 12h.001"/><path d="M12 12h.001"/><path d="M16 12h.001"/><path d="M7 16h10"/>',
    image: '<rect width="18" height="18" x="3" y="3" rx="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21"/>',
    award: '<circle cx="12" cy="8" r="6"/><path d="M15.477 12.89 17 22l-5-3-5 3 1.523-9.11"/>',
    star: '<polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/>',
    shield: '<path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z"/>',
    lock: '<rect width="18" height="11" x="3" y="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>',
    eye: '<path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7Z"/><circle cx="12" cy="12" r="3"/>',
    pin: '<path d="M12 17v5"/><path d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z"/>',
  };

  function iconSvg(name, size = 18) {
    const inner = ACH_ICONS[name] || ACH_ICONS.trophy;
    return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${inner}</svg>`;
  }

  function escHtml(s) {
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function formatDateShort(ts) {
    if (!ts) return "";
    try {
      const d = new Date(ts * 1000);
      return d.toLocaleDateString("ro-RO", { day: "2-digit", month: "short", year: "numeric" });
    } catch (_) {
      return "";
    }
  }

  function formatListenTime(minutes) {
    const m = Math.max(0, Math.floor(Number(minutes) || 0));
    if (m < 60) return `${m} min`;
    const h = Math.floor(m / 60);
    const rem = m % 60;
    return rem ? `${h}h ${rem}m` : `${h}h`;
  }

  function formatVolumeMb(mb) {
    const v = Math.max(0, Number(mb) || 0);
    if (v >= 1024) return `${(v / 1024).toFixed(2)} GB`;
    return `${v.toFixed(1)} MB`;
  }

  // ---- Web Audio Celebration Synth (Zero External Audio Files) ----
  let _sfxCtx = null;
  function playUnlockSound(style = "chime", isLevelUp = false) {
    if (!style || style === "off") return;
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      if (!_sfxCtx || _sfxCtx.state === "closed") _sfxCtx = new AC();
      if (_sfxCtx.state === "suspended") _sfxCtx.resume().catch(() => {});
      const ctx = _sfxCtx;
      const now = ctx.currentTime + 0.02;

      const playTone = (freq, start, dur, type = "sine", vol = 0.08, endFreq = null) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = type;
        osc.frequency.setValueAtTime(freq, start);
        if (endFreq) osc.frequency.exponentialRampToValueAtTime(endFreq, start + dur);
        gain.gain.setValueAtTime(0.0001, start);
        gain.gain.linearRampToValueAtTime(vol, start + 0.018);
        gain.gain.exponentialRampToValueAtTime(0.0001, start + dur);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(start);
        osc.stop(start + dur + 0.03);
      };

      if (style === "trophy") {
        const notes = isLevelUp ? [587.33, 739.99, 880, 1174.66, 1479.98] : [659.25, 880, 1318.51];
        notes.forEach((n, i) => playTone(n, now + i * 0.085, 0.42, "triangle", 0.075));
        playTone(notes[notes.length - 1] * 2, now + notes.length * 0.085 - 0.04, 0.55, "sine", 0.04);
      } else if (style === "arcade") {
        const notes = isLevelUp ? [523.25, 659.25, 783.99, 1046.5, 1318.51] : [523.25, 659.25, 783.99, 1046.5];
        notes.forEach((n, i) => playTone(n, now + i * 0.065, 0.16, "square", 0.045));
      } else if (style === "synth") {
        const chord = isLevelUp ? [261.63, 329.63, 392.0, 523.25, 659.25] : [293.66, 440.0, 554.37, 659.25];
        chord.forEach((n, i) => {
          playTone(n, now + i * 0.03, 0.72, "sawtooth", 0.025);
          playTone(n * 1.004, now + i * 0.03, 0.72, "triangle", 0.035);
        });
      } else {
        // chime (default)
        const notes = isLevelUp ? [523.25, 659.25, 783.99, 1046.5, 1567.98] : [587.33, 880.0, 1174.66];
        notes.forEach((n, i) => playTone(n, now + i * 0.09, 0.48, "sine", 0.08));
      }
    } catch (_) {}
  }

  // ---- Pure Browser (GitHub Pages) Local Fallback Engine ----
  const LS_WEB_ACH = "aura_web_achievements_v1";
  function buildWebFallbackSnapshot(rawSaved) {
    // Minimal standalone snapshot when GitHub Pages runs without local Desktop .exe
    const saved = rawSaved || {
      unlocked: {},
      stats: {
        downloads_total: 0, downloads_lossless: 0, downloads_4k: 0, batch_downloads: 0,
        total_mb_saved: 0, platforms: [], formats: {}, tracks_played: 0, listen_seconds: 0,
        lyrics_opened: 0, dj_mix_used: 0, fx_exports: 0, fx_slowed_used: 0, fx_8d_used: 0,
        fx_custom_presets: 0, live_profiles: [], stems_completed: 0, stems_4ch_completed: 0,
        stems_mix_exports: 0, stems_single_saves: 0, spotify_connected: 0, spotify_lossless_used: 0,
        spotify_likes: 0, explore_charts: [], explore_downloads: 0, searches_total: 0,
        views_visited: ["studio"], daily_quests_completed: 0, night_owl_actions: 0,
        eco_ram_toggles: 0, shortcuts_used: [], artworks_saved: 0, perfectionist_downloads: 0,
        secret_pulse_unlocked: 0, current_streak: 1, best_streak: 1, activity_days: {},
      },
      preferences: {
        equipped_theme: "reactive", equipped_badge: "listener", pinned_ids: [],
        sound_style: "chime", show_popups: true, show_confetti: true,
      },
      recent_unlocks: [],
      bonus_xp: 0,
    };
    const themes = [
      { id: "reactive", name: "Obsidian • Emerald (Implicit)", desc: "Estetică Obsidian Monolith cu un singur accent Emerald unitar.", c1: [16, 185, 129], c2: [52, 211, 153], prismatic: false, req_label: "Disponibil din start", unlocked: true },
      { id: "cyber_neon", name: "Cyberpunk Neon", desc: "Cyan electric & Magenta neon.", c1: [0, 242, 234], c2: [255, 0, 128], prismatic: false, req_label: "Nivel 3", unlocked: false },
      { id: "gold_studio", name: "24K Gold Mastering", desc: "Aur cald de studio & chihlimbar.", c1: [245, 158, 11], c2: [251, 191, 36], prismatic: false, req_label: "Audiofil Pur", unlocked: false },
      { id: "mythic_prismatic", name: "Mythic Prismatic (Animat)", desc: "Spectru aurora prismatic animat.", c1: [232, 121, 249], c2: [56, 189, 248], prismatic: true, req_label: "Nivel 25", unlocked: false },
    ];
    const badges = [
      { id: "listener", label: "Aura Listener", symbol: "♪", color: "#94a3b8", req_label: "Disponibil din start", unlocked: true },
    ];
    return {
      summary: {
        unlocked_count: Object.keys(saved.unlocked || {}).length,
        total_count: 130,
        completion_pct: Math.round((Object.keys(saved.unlocked || {}).length / 130) * 1000) / 10,
        rarity_counts: {
          bronze: { unlocked: 0, total: 30 }, silver: { unlocked: 0, total: 37 },
          gold: { unlocked: 0, total: 31 }, platinum: { unlocked: 0, total: 12 }, mythic: { unlocked: 0, total: 10 },
        },
        total_xp: saved.bonus_xp || 0, level: 1, level_xp: saved.bonus_xp || 0, level_xp_needed: 180, level_pct: 0,
        rank: { id: "novice", title: "Novice Listener", tier: "bronze", color: "#94a3b8" },
      },
      categories: [
        { id: "all", label: "Toate", icon: "trophy" },
        { id: "downloads", label: "Convertor", icon: "download" },
        { id: "player", label: "Music Player", icon: "disc" },
        { id: "fx", label: "Studio Efecte", icon: "sparkles" },
        { id: "stems", label: "Separare AI", icon: "scissors" },
        { id: "social", label: "Spotify & Top", icon: "radio" },
        { id: "mastery", label: "Măiestrie", icon: "flame" },
        { id: "secret", label: "Secrete", icon: "eye" },
      ],
      rarities: {
        bronze: { label: "Bronz", order: 1, color: "#d97706" },
        silver: { label: "Argint", order: 2, color: "#cbd5e1" },
        gold: { label: "Aur", order: 3, color: "#fbbf24" },
        platinum: { label: "Platină", order: 4, color: "#38bdf8" },
        mythic: { label: "Mitic", order: 5, color: "#e879f9" },
      },
      achievements: [],
      daily: { date: new Date().toISOString().slice(0, 10), quests: [], completed_count: 0, bonus_claimed: false, bonus_xp: 150 },
      rewards: { themes, badges, active_theme: themes[0], active_badge: badges[0] },
      stats: { ...saved.stats, listen_minutes: 0, heatmap_14d: [] },
      recent_unlocks: saved.recent_unlocks || [],
      preferences: saved.preferences,
      _webFallback: true,
    };
  }

  // ---- Core Manager State ----
  const achState = {
    snapshot: null,
    webLocalMode: false,
    activeTab: "trophies",
    filterCat: "all",
    filterStatus: "all",
    sortBy: "default",
    searchQuery: "",
    hasUnread: false,
    shownUnlockIds: new Set(),
    toastQueue: [],
    toastBusy: false,
    prismaticTimer: null,
    prismaticHue: 280,
    countdownTimer: null,
    brandTapCount: 0,
    brandTapLastTs: 0,
    resetConfirmUntil: 0,
  };

  // ---- HSL -> RGB helper for Mythic Prismatic animated theme ----
  function hslToRgb(h, s, l) {
    const c = (1 - Math.abs(2 * l - 1)) * s;
    const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
    const m = l - c / 2;
    let r = 0, g = 0, b = 0;
    if (h < 60) { r = c; g = x; }
    else if (h < 120) { r = x; g = c; }
    else if (h < 180) { g = c; b = x; }
    else if (h < 240) { g = x; b = c; }
    else if (h < 300) { r = x; b = c; }
    else { r = c; b = x; }
    return [Math.round((r + m) * 255), Math.round((g + m) * 255), Math.round((b + m) * 255)];
  }

  function syncEquippedThemeLoop() {
    const theme = achState.snapshot && achState.snapshot.rewards && achState.snapshot.rewards.active_theme;
    if (achState.prismaticTimer) {
      clearInterval(achState.prismaticTimer);
      achState.prismaticTimer = null;
    }
    if (!theme || theme.id === "reactive") {
      if (typeof window.applyReactiveTheme === "function") window.applyReactiveTheme();
      return;
    }
    if (theme.prismatic) {
      const tick = () => {
        if (document.hidden || document.body.classList.contains("eco-ram-mode") || document.body.classList.contains("yt-eco-active")) return;
        achState.prismaticHue = (achState.prismaticHue + 3) % 360;
        const c1 = hslToRgb(achState.prismaticHue, 0.85, 0.62);
        const c2 = hslToRgb((achState.prismaticHue + 75) % 360, 0.85, 0.58);
        if (typeof window.setCssAccentPalette === "function") window.setCssAccentPalette(c1, c2);
      };
      tick();
      achState.prismaticTimer = setInterval(tick, 260);
    } else if (Array.isArray(theme.c1) && Array.isArray(theme.c2)) {
      if (typeof window.setCssAccentPalette === "function") window.setCssAccentPalette(theme.c1, theme.c2);
    }
  }

  // ---- Titlebar Pill + Sidebar Badge Update ----
  function renderTopPillAndBadge() {
    const snap = achState.snapshot;
    if (!snap) return;
    const sum = snap.summary || {};
    const rank = sum.rank || { title: "Novice Listener", tier: "bronze" };
    const badge = (snap.rewards && snap.rewards.active_badge) || { symbol: "♪", label: "Aura Listener", color: "#94a3b8" };
    const streak = (snap.stats && snap.stats.current_streak) || 1;

    const pct = Math.max(0, Math.min(100, Number(sum.level_pct || 0)));
    const lvlNum = sum.level || 1;
    const unlCnt = sum.unlocked_count || 0;
    const totCnt = sum.total_count || 130;
    const xpCur = sum.level_xp || 0;
    const xpNeed = sum.level_xp_needed || 180;

    const btn = $("btnAchievementsTop");
    if (btn) {
      btn.dataset.tier = rank.tier || "bronze";
      btn.classList.toggle("has-new", achState.hasUnread);
      btn.title = `${rank.title} • Nivel ${lvlNum} (${xpCur}/${xpNeed} XP) • ${unlCnt}/${totCnt} realizări • Streak ${streak} zile — Click pentru Centrul de Realizări (Ctrl+Shift+A)`;
    }
    const avaBtn = $("btnUserAvatarMenu");
    if (avaBtn) {
      avaBtn.dataset.tier = rank.tier || "bronze";
      avaBtn.title = `${rank.title} • Nivel ${lvlNum} (${xpCur}/${xpNeed} XP) • ${unlCnt}/${totCnt} realizări • Click pentru Profil, Realizări & Setări`;
    }
    if ($("topUserLvlBadge")) $("topUserLvlBadge").textContent = String(lvlNum);
    const ringFg = $("topUserLvlRingFg");
    if (ringFg) {
      const circ = 100.53;
      ringFg.style.strokeDashoffset = String(Math.max(0, circ - (circ * pct) / 100));
    }
    if ($("uapRankTitle")) $("uapRankTitle").textContent = rank.title || "Novice Listener";
    if ($("uapXpText")) $("uapXpText").textContent = `${xpCur} / ${xpNeed} XP`;
    if ($("topAchLevel")) $("topAchLevel").textContent = `LVL ${lvlNum}`;
    if ($("topAchCount")) $("topAchCount").textContent = `${unlCnt}/${totCnt} realizări`;
    if ($("topAchXpBar")) $("topAchXpBar").style.width = `${pct}%`;
    if ($("topAchDot")) $("topAchDot").hidden = !achState.hasUnread;

    const chip = $("brandEquippedBadge");
    if (chip) {
      const showChip = badge && (badge.id !== "listener" || (sum.unlocked_count || 0) > 0);
      chip.hidden = !showChip;
      if ($("brandBadgeSym")) {
        $("brandBadgeSym").textContent = badge.symbol || "♪";
        $("brandBadgeSym").style.color = badge.color || "#94a3b8";
      }
      if ($("brandBadgeTxt")) $("brandBadgeTxt").textContent = badge.label || rank.title;
      chip.title = `Titlu echipat: ${badge.label} — Click pentru Recompense`;
    }
  }

  // ---- 3D Trophy Drop Notification Queue ----
  function enqueueToast(item) {
    const prefs = (achState.snapshot && achState.snapshot.preferences) || { show_popups: true, show_confetti: true, sound_style: "chime" };
    if (prefs.show_popups === false && !item.forceShow) return;
    achState.toastQueue.push(item);
    processToastQueue();
  }

  function processToastQueue() {
    if (achState.toastBusy || !achState.toastQueue.length) return;
    const stage = $("achToastStage");
    if (!stage) { achState.toastQueue.length = 0; return; }

    achState.toastBusy = true;
    const item = achState.toastQueue.shift();
    const prefs = (achState.snapshot && achState.snapshot.preferences) || { show_confetti: true, sound_style: "chime" };

    const card = document.createElement("div");
    card.className = "ach-toast-card";
    card.dataset.rarity = item.rarity || "gold";
    card.innerHTML = `
      <div class="ach-toast-orb">${iconSvg(item.icon || "trophy", 22)}</div>
      <div class="ach-toast-body">
        <div class="ach-toast-kicker">
          <span>${escHtml(item.kicker || "REALIZARE DEBLOCATĂ")}</span>
          ${item.xp ? `<span class="ach-toast-xp">+${item.xp} XP</span>` : ""}
        </div>
        <div class="ach-toast-title">${escHtml(item.title || "")}</div>
        <div class="ach-toast-desc">${escHtml(item.desc || "")}</div>
      </div>
    `;
    card.onclick = () => {
      dismiss();
      openModal(item.openTab || "trophies", item.achId || null);
    };
    stage.appendChild(card);

    playUnlockSound(prefs.sound_style || "chime", item.rarity === "levelup" || item.rarity === "mythic");
    if (prefs.show_confetti !== false && typeof window.burst === "function") {
      const anchor = $("btnUserAvatarMenu") || $("btnAchievementsTop") || card;
      window.burst(anchor, item.rarity === "mythic" || item.rarity === "levelup" ? 42 : 24);
    }

    let closed = false;
    const dismiss = () => {
      if (closed) return;
      closed = true;
      card.classList.add("leaving");
      setTimeout(() => {
        card.remove();
        achState.toastBusy = false;
        processToastQueue();
      }, 270);
    };
    setTimeout(dismiss, item.duration || 4300);
  }

  function handleProgressionDelta(data) {
    if (!data) return;
    if (data.snapshot) {
      achState.snapshot = data.snapshot;
      renderTopPillAndBadge();
      syncEquippedThemeLoop();
    }

    const unlockedList = Array.isArray(data.newly_unlocked) ? data.newly_unlocked : [];
    const questList = Array.isArray(data.newly_completed_quests) ? data.newly_completed_quests : [];
    const lvlUp = data.level_up || null;

    let anyNew = false;
    for (const ach of unlockedList) {
      if (!ach || !ach.id || achState.shownUnlockIds.has(ach.id)) continue;
      achState.shownUnlockIds.add(ach.id);
      anyNew = true;
      const rarInfo = (achState.snapshot && achState.snapshot.rarities && achState.snapshot.rarities[ach.rarity]) || { label: "Trofeu" };
      enqueueToast({
        achId: ach.id,
        openTab: "trophies",
        rarity: ach.rarity || "gold",
        icon: ach.icon || "trophy",
        kicker: `REALIZARE ${String(rarInfo.label || "").toUpperCase()}`,
        xp: ach.xp || 0,
        title: ach.title,
        desc: ach.desc,
      });
    }

    for (const q of questList) {
      const qKey = `quest_${q.id}_${(achState.snapshot && achState.snapshot.daily && achState.snapshot.daily.date) || ""}`;
      if (achState.shownUnlockIds.has(qKey)) continue;
      achState.shownUnlockIds.add(qKey);
      anyNew = true;
      enqueueToast({
        openTab: "daily",
        rarity: q.is_bonus ? "platinum" : "silver",
        icon: q.icon || "zap",
        kicker: q.is_bonus ? "BONUS ZILNIC COMPLET!" : "MISIUNE ZILNICĂ FINALIZATĂ",
        xp: q.xp || 0,
        title: q.title,
        desc: q.desc,
      });
    }

    if (lvlUp && lvlUp.to_level) {
      const lKey = `lvl_${lvlUp.to_level}`;
      if (!achState.shownUnlockIds.has(lKey)) {
        achState.shownUnlockIds.add(lKey);
        anyNew = true;
        enqueueToast({
          openTab: "rewards",
          rarity: "levelup",
          icon: "crown",
          kicker: `LEVEL UP • NIVEL ${lvlUp.to_level}!`,
          title: (lvlUp.rank && lvlUp.rank.title) || `Nivel ${lvlUp.to_level}`,
          desc: "Ai avansat în rang! Verifică noile teme și recompense deblocate.",
          duration: 5000,
        });
      }
    }

    if (anyNew) {
      const modal = $("achievementsModal");
      if (!modal || modal.hidden) {
        achState.hasUnread = true;
        renderTopPillAndBadge();
      }
    }

    const modal = $("achievementsModal");
    if (modal && !modal.hidden) {
      renderModalFull();
    }
  }

  // ---- Render Achievements Modal ----
  function renderHeroAndShowcase() {
    const snap = achState.snapshot;
    if (!snap) return;
    const sum = snap.summary || {};
    const rank = sum.rank || { title: "Novice Listener", tier: "bronze" };
    const badge = (snap.rewards && snap.rewards.active_badge) || { symbol: "♪", label: "Aura Listener" };
    const streak = (snap.stats && snap.stats.current_streak) || 1;

    if ($("achHeroBanner")) $("achHeroBanner").dataset.tier = rank.tier || "bronze";
    if ($("achHeroLvlNum")) $("achHeroLvlNum").textContent = String(sum.level || 1);
    if ($("achHeroRankTitle")) $("achHeroRankTitle").textContent = rank.title || "Novice Listener";
    if ($("achHeroBadgePill")) $("achHeroBadgePill").textContent = `${badge.symbol || "♪"} ${badge.label || "Aura Listener"}`;
    if ($("achHeroStreakPill")) $("achHeroStreakPill").textContent = `🔥 ${streak} ${streak === 1 ? "zi" : "zile"}`;
    if ($("achHeroXpFill")) $("achHeroXpFill").style.width = `${Math.max(0, Math.min(100, sum.level_pct || 0))}%`;
    if ($("achHeroXpText")) {
      $("achHeroXpText").textContent = `${sum.level_xp || 0} / ${sum.level_xp_needed || 180} XP  •  Total ${(sum.total_xp || 0).toLocaleString("ro-RO")} XP`;
    }

    // Ring SVG circumference = 2 * pi * 23 ≈ 144.51
    const circ = 144.51;
    const pct = Math.max(0, Math.min(100, sum.completion_pct || 0));
    if ($("achHeroRingFg")) {
      $("achHeroRingFg").style.strokeDashoffset = String((circ * (1 - pct / 100)).toFixed(2));
    }
    if ($("achHeroPct")) $("achHeroPct").textContent = `${Math.round(pct)}%`;
    if ($("achHeroFrac")) $("achHeroFrac").textContent = `${sum.unlocked_count || 0}/${sum.total_count || 130}`;

    // Rarity mini breakdown
    const rmWrap = $("achRarityMini");
    if (rmWrap && sum.rarity_counts && snap.rarities) {
      rmWrap.innerHTML = ["bronze", "silver", "gold", "platinum", "mythic"]
        .map((rk) => {
          const rc = sum.rarity_counts[rk] || { unlocked: 0, total: 0 };
          const rMeta = snap.rarities[rk] || { label: rk, color: "#fff" };
          return `<div class="ach-rm-pill" title="${escHtml(rMeta.label)}: ${rc.unlocked} din ${rc.total}">
            <span class="ach-rm-dot" style="background:${rMeta.color}"></span>
            <span class="ach-rm-val tnum">${rc.unlocked}/${rc.total}</span>
            <span class="ach-rm-lbl">${escHtml(rMeta.label)}</span>
          </div>`;
        })
        .join("");
    }

    // Tab Badges
    if ($("achTabCntTrophies")) $("achTabCntTrophies").textContent = `${sum.unlocked_count || 0}/${sum.total_count || 130}`;
    if ($("achTabCntDaily") && snap.daily) $("achTabCntDaily").textContent = `${snap.daily.completed_count || 0}/3`;

    // Pinned Showcase Strip
    const scStrip = $("achShowcaseStrip");
    if (scStrip) {
      const pins = (snap.preferences && snap.preferences.pinned_ids) || [];
      const pinnedObjs = pins
        .map((pid) => (snap.achievements || []).find((a) => a.id === pid && a.unlocked))
        .filter(Boolean);
      if (!pinnedObjs.length) {
        scStrip.hidden = true;
      } else {
        scStrip.hidden = false;
        scStrip.innerHTML =
          `<span class="ach-sc-label">VITRINĂ PINNED</span>` +
          pinnedObjs
            .map(
              (a) => `<span class="ach-sc-chip" style="border-color:${(snap.rarities[a.rarity] || {}).color || "#fbbf24"}55">
                <span style="color:${(snap.rarities[a.rarity] || {}).color || "#fbbf24"};display:inline-flex">${iconSvg(a.icon, 13)}</span>
                <span>${escHtml(a.title)}</span>
              </span>`
            )
            .join("");
      }
    }
  }

  function renderTrophiesTab(highlightId = null) {
    const snap = achState.snapshot;
    if (!snap) return;
    const all = snap.achievements || [];
    const cats = snap.categories || [];
    const rars = snap.rarities || {};
    const pins = (snap.preferences && snap.preferences.pinned_ids) || [];

    // Render Category Chips
    const catWrap = $("achCatChips");
    if (catWrap) {
      catWrap.innerHTML = cats
        .map((c) => {
          const subset = c.id === "all" ? all : all.filter((a) => a.cat === c.id);
          const un = subset.filter((a) => a.unlocked).length;
          return `<button type="button" class="ach-cat-btn ${achState.filterCat === c.id ? "active" : ""}" data-achcat="${c.id}">
            ${iconSvg(c.icon, 13)}
            <span>${escHtml(c.label)}</span>
            <span class="ach-cat-cnt tnum">${un}/${subset.length}</span>
          </button>`;
        })
        .join("");
      catWrap.querySelectorAll("[data-achcat]").forEach((btn) => {
        btn.onclick = () => {
          achState.filterCat = btn.dataset.achcat;
          renderTrophiesTab();
        };
      });
    }

    // Filter
    const q = (achState.searchQuery || "").trim().toLowerCase();
    let list = all.filter((a) => {
      if (achState.filterCat !== "all" && a.cat !== achState.filterCat) return false;
      if (achState.filterStatus === "unlocked" && !a.unlocked) return false;
      if (achState.filterStatus === "locked" && a.unlocked) return false;
      if (achState.filterStatus === "progress" && (a.unlocked || (a.pct || 0) <= 0)) return false;
      if (q) {
        const hay = a.secret && !a.unlocked
          ? `secret ??? ${a.hint || ""}`.toLowerCase()
          : `${a.title} ${a.desc} ${a.rarity} ${a.cat}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    // Sort
    if (achState.sortBy === "unlocked_first") {
      list = [...list].sort((a, b) => Number(b.unlocked) - Number(a.unlocked) || (b.unlocked_at || 0) - (a.unlocked_at || 0));
    } else if (achState.sortBy === "progress") {
      list = [...list].sort((a, b) => {
        if (a.unlocked !== b.unlocked) return Number(a.unlocked) - Number(b.unlocked);
        return (b.pct || 0) - (a.pct || 0);
      });
    } else if (achState.sortBy === "rarity_desc") {
      list = [...list].sort((a, b) => ((rars[b.rarity] || {}).order || 0) - ((rars[a.rarity] || {}).order || 0));
    } else if (achState.sortBy === "xp_desc") {
      list = [...list].sort((a, b) => (b.xp || 0) - (a.xp || 0));
    }

    const grid = $("achTrophiesGrid");
    if (!grid) return;
    if (!list.length) {
      grid.innerHTML = `<div class="ach-stat-panel" style="grid-column:1/-1;text-align:center;color:var(--txt-secondary);padding:28px">
        ${snap._webFallback
          ? "Pornește NOXTRIX (.exe) pentru catalogul complet de 130 de realizări cu sincronizare Desktop."
          : "Nicio realizare nu corespunde filtrului selectat."}
      </div>`;
      return;
    }

    grid.innerHTML = list
      .map((a) => {
        const isSecretHidden = Boolean(a.secret && !a.unlocked);
        const rMeta = rars[a.rarity] || { label: a.rarity };
        const isPinned = pins.includes(a.id);
        const curDisp = Number.isInteger(a.progress) ? a.progress : Number(a.progress || 0).toFixed(1);
        const titleTxt = isSecretHidden ? "??? • Realizare Secretă" : a.title;
        const descHtml = isSecretHidden
          ? `<span class="ach-secret-hint">Indiciu: ${escHtml(a.hint || "Descoperă acest secret explorând aplicația.")}</span>`
          : escHtml(a.desc);
        const icoName = isSecretHidden ? "lock" : a.icon;

        return `<div class="ach-card ${a.unlocked ? "is-unlocked" : "is-locked"} ${highlightId === a.id ? "is-highlighted" : ""}" data-ach-id="${a.id}" data-rarity="${a.rarity}">
          <div class="ach-card-top">
            <div class="ach-card-ico">${iconSvg(icoName, 20)}</div>
            <div class="ach-card-meta">
              <div class="ach-card-head-row">
                <div class="ach-card-title">${escHtml(titleTxt)}</div>
                ${a.unlocked
                  ? `<button type="button" class="ach-pin-btn ${isPinned ? "pinned" : ""}" data-pin-id="${a.id}" title="${isPinned ? "Scoate din vitrină" : "Fixează în vitrină (max 3)"}">${iconSvg("pin", 13)}</button>`
                  : ""}
              </div>
              <div class="ach-card-desc">${descHtml}</div>
            </div>
          </div>
          <div class="ach-card-tags">
            <span class="ach-rar-tag ${a.rarity}">${escHtml(rMeta.label)}</span>
            <span class="ach-xp-tag tnum">+${a.xp} XP</span>
            ${a.secret ? `<span class="ach-xp-tag" style="color:#d8b4fe;background:rgba(168,85,247,0.16)">Secret</span>` : ""}
          </div>
          <div class="ach-card-foot">
            <div class="ach-prog-row">
              ${a.unlocked
                ? `<span class="ach-unlocked-date">✓ Deblocat ${formatDateShort(a.unlocked_at)}</span><span class="tnum">100%</span>`
                : `<span class="tnum">${isSecretHidden ? "Ascuns" : `${curDisp} / ${a.target}`}</span><span class="tnum">${Math.round(a.pct || 0)}%</span>`}
            </div>
            <div class="ach-prog-track"><div class="ach-prog-fill" style="width:${a.unlocked ? 100 : Math.min(100, a.pct || 0)}%"></div></div>
          </div>
        </div>`;
      })
      .join("");

    grid.querySelectorAll("[data-pin-id]").forEach((btn) => {
      btn.onclick = async (e) => {
        e.stopPropagation();
        const pid = btn.dataset.pinId;
        const curPins = [...((achState.snapshot.preferences && achState.snapshot.preferences.pinned_ids) || [])];
        const idx = curPins.indexOf(pid);
        if (idx >= 0) curPins.splice(idx, 1);
        else {
          if (curPins.length >= 3) curPins.shift();
          curPins.push(pid);
        }
        await savePreferences({ pinned_ids: curPins });
      };
    });

    if (highlightId) {
      const targetEl = grid.querySelector(`[data-ach-id="${highlightId}"]`);
      if (targetEl) targetEl.scrollIntoView({ behavior: "smooth", block: "center" });
    }
  }

  function renderDailyTab() {
    const snap = achState.snapshot;
    if (!snap || !snap.daily) return;
    const listWrap = $("achDailyQuestsList");
    const chestWrap = $("achDailyBonusChest");
    const quests = snap.daily.quests || [];

    if (listWrap) {
      listWrap.innerHTML = quests
        .map((q) => {
          return `<div class="ach-dq-card ${q.completed ? "done" : ""}">
            <div class="ach-dq-ico">${iconSvg(q.icon || "zap", 20)}</div>
            <div class="ach-dq-body">
              <div class="ach-dq-top">
                <div>
                  <div class="ach-dq-title">${escHtml(q.title)}</div>
                  <div class="ach-dq-desc">${escHtml(q.desc)}</div>
                </div>
                <span class="ach-dq-xp tnum">${q.completed ? "✓ COMPLET" : `+${q.xp} XP`}</span>
              </div>
              <div class="ach-prog-row">
                <span class="tnum">${q.progress} / ${q.target}</span>
                <span class="tnum">${Math.round(q.pct || 0)}%</span>
              </div>
              <div class="ach-prog-track"><div class="ach-prog-fill" style="width:${q.completed ? 100 : Math.min(100, q.pct || 0)}%"></div></div>
            </div>
          </div>`;
        })
        .join("");
    }

    if (chestWrap) {
      const doneCnt = snap.daily.completed_count || 0;
      const claimed = Boolean(snap.daily.bonus_claimed);
      chestWrap.className = `ach-bonus-chest ${claimed ? "claimed" : ""}`;
      chestWrap.innerHTML = `
        <div class="ach-bc-left">
          <div class="ach-bc-ico">${iconSvg("trophy", 22)}</div>
          <div>
            <div class="ach-bc-title">Cufărul Zilnic de Măiestrie (${doneCnt}/3)</div>
            <div class="ach-bc-sub">${claimed
              ? "Bonus revendicat automat astăzi! Revino mâine pentru 3 misiuni noi."
              : "Finalizează toate cele 3 misiuni de azi pentru un bonus automat de XP!"}</div>
          </div>
        </div>
        <span class="ach-bc-badge tnum">${claimed ? "✓ REVENDICAT" : `+${snap.daily.bonus_xp || 150} XP`}</span>
      `;
    }
    updateDailyCountdown();
  }

  function updateDailyCountdown() {
    const el = $("achDailyCountdown");
    if (!el) return;
    const now = new Date();
    const midnight = new Date(now);
    midnight.setHours(24, 0, 0, 0);
    const diffSec = Math.max(0, Math.floor((midnight - now) / 1000));
    const hh = String(Math.floor(diffSec / 3600)).padStart(2, "0");
    const mm = String(Math.floor((diffSec % 3600) / 60)).padStart(2, "0");
    const ss = String(diffSec % 60).padStart(2, "0");
    el.textContent = `${hh}:${mm}:${ss}`;
  }

  function renderRewardsTab() {
    const snap = achState.snapshot;
    if (!snap || !snap.rewards) return;
    const activeThemeId = (snap.rewards.active_theme && snap.rewards.active_theme.id) || "reactive";
    const activeBadgeId = (snap.rewards.active_badge && snap.rewards.active_badge.id) || "listener";

    const tGrid = $("achThemesGrid");
    if (tGrid) {
      tGrid.innerHTML = (snap.rewards.themes || [])
        .map((t) => {
          const isEq = t.id === activeThemeId;
          const grad = `linear-gradient(135deg, rgb(${t.c1.join(",")}), rgb(${t.c2.join(",")}))`;
          return `<div class="ach-theme-card ${t.unlocked ? "unlocked" : "locked"} ${isEq ? "equipped" : ""}">
            <div class="ach-theme-swatch ${t.prismatic ? "prismatic" : ""}" style="background:${grad}"></div>
            <div class="ach-theme-name">${escHtml(t.name)}</div>
            <div class="ach-theme-desc">${escHtml(t.desc)}</div>
            <div class="ach-theme-foot">
              <span class="ach-theme-req">${escHtml(t.req_label)}</span>
              ${t.unlocked
                ? `<button type="button" class="mini-btn ${isEq ? "emerald-solid" : "ghost"}" data-equip-theme="${t.id}">${isEq ? "Activă ✓" : "Echipează"}</button>`
                : `<span class="ach-xp-tag">Blocat</span>`}
            </div>
          </div>`;
        })
        .join("");
      tGrid.querySelectorAll("[data-equip-theme]").forEach((btn) => {
        btn.onclick = async () => {
          await savePreferences({ equipped_theme: btn.dataset.equipTheme });
          if (typeof window.showToast === "function") window.showToast("Temă Aura actualizată!");
        };
      });
    }

    const bGrid = $("achBadgesGrid");
    if (bGrid) {
      bGrid.innerHTML = (snap.rewards.badges || [])
        .map((b) => {
          const isEq = b.id === activeBadgeId;
          return `<div class="ach-badge-card ${b.unlocked ? "unlocked" : "locked"} ${isEq ? "equipped" : ""}">
            <div class="ach-badge-top">
              <span class="ach-badge-sym" style="color:${b.color};border-color:${b.color}55">${escHtml(b.symbol)}</span>
              <span class="ach-badge-lbl">${escHtml(b.label)}</span>
            </div>
            <div class="ach-badge-req">${escHtml(b.req_label)}</div>
            <div>
              ${b.unlocked
                ? `<button type="button" class="mini-btn ${isEq ? "emerald-solid" : "ghost"}" data-equip-badge="${b.id}">${isEq ? "Echipat ✓" : "Poartă Titlul"}</button>`
                : `<span class="ach-xp-tag">Blocat</span>`}
            </div>
          </div>`;
        })
        .join("");
      bGrid.querySelectorAll("[data-equip-badge]").forEach((btn) => {
        btn.onclick = async () => {
          await savePreferences({ equipped_badge: btn.dataset.equipBadge });
          if (typeof window.showToast === "function") window.showToast("Titlu de profil echipat!");
        };
      });
    }
  }

  function renderStatsTab() {
    const snap = achState.snapshot;
    if (!snap || !snap.stats) return;
    const s = snap.stats;
    const sum = snap.summary || {};

    const kpiWrap = $("achStatsKpis");
    if (kpiWrap) {
      const kpis = [
        { lbl: "Timp Ascultat", val: formatListenTime(s.listen_minutes), sub: `${s.tracks_played || 0} piese redate` },
        { lbl: "Descărcări", val: String(s.downloads_total || 0), sub: `${s.downloads_lossless || 0} FLAC/WAV • ${s.downloads_4k || 0} 4K` },
        { lbl: "Volum Procesat", val: formatVolumeMb(s.total_mb_saved), sub: "Audio + Video + Stems" },
        { lbl: "Separări AI", val: String(s.stems_completed || 0), sub: `${s.stems_mix_exports || 0} mixuri exportate` },
        { lbl: "Exporturi DSP", val: String(s.fx_exports || 0), sub: `${s.fx_custom_presets || 0} preseturi custom` },
        { lbl: "Streak Activ", val: `${s.current_streak || 1}z`, sub: `Record: ${s.best_streak || 1} zile` },
        { lbl: "Misiuni Zilnice", val: String(s.daily_quests_completed || 0), sub: "Finalizate total" },
        { lbl: "Total XP", val: (sum.total_xp || 0).toLocaleString("ro-RO"), sub: `Nivel ${sum.level || 1} • ${(sum.rank && sum.rank.title) || ""}` },
      ];
      kpiWrap.innerHTML = kpis
        .map(
          (k) => `<div class="ach-kpi-card">
            <span class="ach-kpi-lbl">${escHtml(k.lbl)}</span>
            <span class="ach-kpi-val tnum">${escHtml(k.val)}</span>
            <span class="ach-kpi-sub">${escHtml(k.sub)}</span>
          </div>`
        )
        .join("");
    }

    if ($("achHeatmapStreakLbl")) $("achHeatmapStreakLbl").textContent = `Streak: ${s.current_streak || 1}z • Record: ${s.best_streak || 1}z`;
    const hm = $("achHeatmapGrid");
    if (hm) {
      const days = s.heatmap_14d || [];
      hm.innerHTML = days
        .map((d) => {
          const c = d.count || 0;
          const lvl = c >= 12 ? "lvl-3" : c >= 4 ? "lvl-2" : c >= 1 ? "lvl-1" : "";
          const dayNum = String(d.date || "").slice(8, 10);
          return `<div class="ach-hm-cell ${lvl}" title="${d.date}: ${c} acțiuni">
            <span>${dayNum}</span>
          </div>`;
        })
        .join("");
    }

    const fmts = s.formats || {};
    const fmtEntries = Object.entries(fmts).sort((a, b) => b[1] - a[1]).slice(0, 5);
    const maxFmt = fmtEntries.length ? Math.max(1, fmtEntries[0][1]) : 1;
    const fBars = $("achFormatBars");
    if (fBars) {
      fBars.innerHTML = fmtEntries.length
        ? fmtEntries
            .map(
              ([k, v]) => `<div class="ach-bar-row">
                <span class="ach-bar-lbl">${escHtml(k)}</span>
                <div class="ach-bar-track"><div class="ach-bar-fill" style="width:${Math.round((v / maxFmt) * 100)}%"></div></div>
                <span class="ach-bar-cnt tnum">${v}</span>
              </div>`
            )
            .join("")
        : `<div style="font-size:11.5px;color:var(--txt-secondary)">Încă nu există formate convertite înregistrate.</div>`;
    }

    const plats = s.platforms || [];
    if ($("achPlatCountLbl")) $("achPlatCountLbl").textContent = `${plats.length} platforme`;
    const pChips = $("achPlatformChips");
    if (pChips) {
      pChips.innerHTML = plats.length
        ? plats.map((p) => `<span class="ach-plat-chip">${escHtml(p.replace("_", " "))}</span>`).join("")
        : `<span class="ach-plat-chip" style="opacity:0.55">Nicio platformă încă</span>`;
    }

    const rec = snap.recent_unlocks || [];
    if ($("achRecentCountLbl")) $("achRecentCountLbl").textContent = `${rec.length} recente`;
    const tl = $("achRecentTimeline");
    if (tl) {
      tl.innerHTML = rec.length
        ? rec
            .map((r) => {
              const col = (snap.rarities && snap.rarities[r.rarity] && snap.rarities[r.rarity].color) || "#fbbf24";
              return `<div class="ach-tl-row">
                <div class="ach-tl-left">
                  <span style="color:${col};display:inline-flex">${iconSvg(r.icon || "trophy", 15)}</span>
                  <span>${escHtml(r.title)}</span>
                </div>
                <div class="ach-tl-right">
                  <span style="color:#34d399">+${r.xp} XP</span>
                  <span>${formatDateShort(r.at)}</span>
                </div>
              </div>`;
            })
            .join("")
        : `<div style="font-size:12px;color:var(--txt-secondary);padding:6px 0">Deblochează prima realizare pentru a-ți începe istoricul!</div>`;
    }
  }

  function renderSettingsTab() {
    const prefs = (achState.snapshot && achState.snapshot.preferences) || {};
    if ($("achChkPopups")) $("achChkPopups").checked = prefs.show_popups !== false;
    if ($("achChkConfetti")) $("achChkConfetti").checked = prefs.show_confetti !== false;
    const curSound = prefs.sound_style || "chime";
    document.querySelectorAll("#achSoundBtns [data-sound]").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.sound === curSound);
    });
  }

  function renderModalFull(highlightId = null) {
    renderHeroAndShowcase();
    if (achState.activeTab === "trophies") renderTrophiesTab(highlightId);
    else if (achState.activeTab === "daily") renderDailyTab();
    else if (achState.activeTab === "rewards") renderRewardsTab();
    else if (achState.activeTab === "stats") renderStatsTab();
    else if (achState.activeTab === "settings") renderSettingsTab();
  }

  function setActiveTab(tabName, highlightId = null) {
    achState.activeTab = tabName || "trophies";
    document.querySelectorAll("#achTabsBar [data-achtab]").forEach((b) => {
      b.classList.toggle("active", b.dataset.achtab === achState.activeTab);
    });
    const map = {
      trophies: "achPaneTrophies",
      daily: "achPaneDaily",
      rewards: "achPaneRewards",
      stats: "achPaneStats",
      settings: "achPaneSettings",
    };
    Object.entries(map).forEach(([k, id]) => {
      const el = $(id);
      if (el) el.hidden = k !== achState.activeTab;
    });
    renderModalFull(highlightId);
  }

  function openModal(tabName = "trophies", highlightId = null) {
    const modal = $("achievementsModal");
    if (!modal) return;
    if (typeof window.closeAllPopovers === "function") window.closeAllPopovers();
    achState.hasUnread = false;
    renderTopPillAndBadge();
    modal.hidden = false;
    setActiveTab(tabName, highlightId);
    if (!achState.countdownTimer) {
      achState.countdownTimer = setInterval(updateDailyCountdown, 1000);
    }
    refreshFromBackend();
  }

  function closeModal() {
    const modal = $("achievementsModal");
    if (modal) modal.hidden = true;
    if (achState.countdownTimer) {
      clearInterval(achState.countdownTimer);
      achState.countdownTimer = null;
    }
  }

  // ---- Backend API Communication ----
  async function refreshFromBackend() {
    try {
      const r = await fetch("/api/achievements");
      if (!r.ok) return;
      const d = await r.json();
      if (d && d.web_local) {
        achState.webLocalMode = true;
        if (!achState.snapshot) {
          let raw = null;
          try { raw = JSON.parse(localStorage.getItem(LS_WEB_ACH) || "null"); } catch (_) {}
          achState.snapshot = buildWebFallbackSnapshot(raw);
        }
      } else if (d && d.summary) {
        achState.webLocalMode = false;
        achState.snapshot = d;
        // Seed already-unlocked IDs so we don't replay past toasts
        (d.achievements || []).forEach((a) => {
          if (a.unlocked) achState.shownUnlockIds.add(a.id);
        });
      }
      renderTopPillAndBadge();
      syncEquippedThemeLoop();
      const modal = $("achievementsModal");
      if (modal && !modal.hidden) renderModalFull();
    } catch (_) {
      if (!achState.snapshot) {
        achState.webLocalMode = true;
        achState.snapshot = buildWebFallbackSnapshot(null);
        renderTopPillAndBadge();
      }
    }
  }

  async function track(eventName, payload = {}) {
    if (!eventName || achState.webLocalMode) return;
    try {
      const r = await fetch("/api/achievements/event", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ event: eventName, payload: payload || {} }),
      });
      if (!r.ok) return;
      const d = await r.json();
      if (d && !d.web_local) {
        handleProgressionDelta(d);
      }
    } catch (_) {}
  }

  async function savePreferences(partialPrefs) {
    if (achState.webLocalMode) {
      if (achState.snapshot && achState.snapshot.preferences) {
        Object.assign(achState.snapshot.preferences, partialPrefs);
        renderModalFull();
        syncEquippedThemeLoop();
      }
      return;
    }
    try {
      const r = await fetch("/api/achievements/preferences", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(partialPrefs),
      });
      if (!r.ok) return;
      const snap = await r.json();
      if (snap && snap.summary) {
        achState.snapshot = snap;
        renderTopPillAndBadge();
        syncEquippedThemeLoop();
        renderModalFull();
      }
    } catch (_) {}
  }

  // ---- Active Listening Timer (every 15s while playing audio/video/Spotify) ----
  function startListeningTimer() {
    setInterval(() => {
      const aEl = $("audioElement");
      const vEl = $("mpVideoElement");
      const localPlaying =
        Boolean(aEl && !aEl.paused && !aEl.ended && aEl.currentTime > 0) ||
        Boolean(vEl && !vEl.paused && !vEl.ended && vEl.currentTime > 0);
      const spInfo = typeof window.getActiveSpotifyLiveTrack === "function" ? window.getActiveSpotifyLiveTrack() : null;
      const spPlaying = Boolean(spInfo && spInfo.isPlaying);
      if (localPlaying || spPlaying) {
        track("listen_seconds", { seconds: 15 });
      }
    }, 15000);
  }

  // ---- Secret 7-Tap Easter Egg on NOXTRIX Logo ----
  function onBrandLogoTap() {
    const now = Date.now();
    if (now - achState.brandTapLastTs > 3500) {
      achState.brandTapCount = 0;
    }
    achState.brandTapLastTs = now;
    achState.brandTapCount += 1;

    const logo = document.querySelector("#brandHeaderBtn .noxtrix-wordmark-img, #brandHeaderBtn .noxtrix-brand-icon, #brandHeaderBtn .prism-logo");
    if (achState.brandTapCount >= 4 && logo) {
      logo.classList.add("secret-tap");
      setTimeout(() => logo.classList.remove("secret-tap"), 220);
    }
    if (achState.brandTapCount >= 7) {
      achState.brandTapCount = 0;
      if (logo && typeof window.burst === "function") window.burst(logo, 38);
      track("secret_pulse");
    }
  }

  // ---- Wire DOM Listeners ----
  function bindEvents() {
    if ($("btnAchievementsTop")) {
      $("btnAchievementsTop").onclick = () => {
        if (typeof window.closeAllPopovers === "function") window.closeAllPopovers();
        openModal("trophies");
      };
    }
    if ($("brandEquippedBadge")) {
      $("brandEquippedBadge").onclick = (e) => {
        e.stopPropagation();
        openModal("rewards");
      };
    }
    if ($("btnCloseAchievements")) {
      $("btnCloseAchievements").onclick = closeModal;
    }
    if ($("achievementsModal")) {
      $("achievementsModal").onclick = (e) => {
        if (e.target === $("achievementsModal")) closeModal();
      };
    }

    document.querySelectorAll("#achTabsBar [data-achtab]").forEach((btn) => {
      btn.onclick = () => setActiveTab(btn.dataset.achtab);
    });

    if ($("achSearchInput")) {
      $("achSearchInput").oninput = (e) => {
        achState.searchQuery = e.target.value || "";
        renderTrophiesTab();
      };
    }
    document.querySelectorAll("#achStatusPills [data-achst]").forEach((btn) => {
      btn.onclick = () => {
        achState.filterStatus = btn.dataset.achst;
        document.querySelectorAll("#achStatusPills [data-achst]").forEach((b) => b.classList.toggle("active", b === btn));
        renderTrophiesTab();
      };
    });
    if ($("achSortSelect")) {
      $("achSortSelect").onchange = (e) => {
        achState.sortBy = e.target.value || "default";
        renderTrophiesTab();
      };
    }

    // Settings tab bindings
    if ($("achChkPopups")) {
      $("achChkPopups").onchange = (e) => savePreferences({ show_popups: Boolean(e.target.checked) });
    }
    if ($("achChkConfetti")) {
      $("achChkConfetti").onchange = (e) => savePreferences({ show_confetti: Boolean(e.target.checked) });
    }
    document.querySelectorAll("#achSoundBtns [data-sound]").forEach((btn) => {
      btn.onclick = async () => {
        const snd = btn.dataset.sound;
        await savePreferences({ sound_style: snd });
        if (snd !== "off") playUnlockSound(snd, false);
      };
    });
    if ($("btnAchTestToast")) {
      $("btnAchTestToast").onclick = () => {
        enqueueToast({
          forceShow: true,
          openTab: "settings",
          rarity: "mythic",
          icon: "sparkles",
          kicker: "PREVIEW NOTIFICARE 3D",
          xp: 250,
          title: "Sunet și notificări activate",
          desc: "Așa vor apărea realizările noi deblocate în timp real.",
        });
      };
    }

    if ($("btnAchSyncHistory")) {
      $("btnAchSyncHistory").onclick = async () => {
        try {
          const r = await fetch("/api/achievements/sync-history", { method: "POST" });
          const d = await r.json();
          if (d && d.snapshot) {
            achState.snapshot = d.snapshot;
            renderTopPillAndBadge();
            renderModalFull();
            if (typeof window.showToast === "function") {
              window.showToast(
                d.newly_unlocked_count
                  ? `Sincronizat! ${d.newly_unlocked_count} realizări noi creditate din Bibliotecă.`
                  : "Biblioteca este deja sincronizată complet cu realizările!"
              );
            }
          }
        } catch (_) {}
      };
    }

    if ($("btnAchExportJson")) {
      $("btnAchExportJson").onclick = async () => {
        try {
          const r = await fetch("/api/achievements/export");
          const d = await r.json();
          const blob = new Blob([JSON.stringify(d, null, 2)], { type: "application/json" });
          const url = URL.createObjectURL(blob);
          const a = document.createElement("a");
          a.href = url;
          a.download = `noxtrix-achievements-${new Date().toISOString().slice(0, 10)}.json`;
          document.body.appendChild(a);
          a.click();
          a.remove();
          setTimeout(() => URL.revokeObjectURL(url), 1000);
          if (typeof window.showToast === "function") window.showToast("Backup realizări exportat (.json)!");
        } catch (_) {}
      };
    }

    if ($("btnAchImportJson") && $("achImportFileInput")) {
      $("btnAchImportJson").onclick = () => $("achImportFileInput").click();
      $("achImportFileInput").onchange = async (e) => {
        const f = e.target.files && e.target.files[0];
        e.target.value = "";
        if (!f) return;
        try {
          const txt = await f.text();
          const parsed = JSON.parse(txt);
          const r = await fetch("/api/achievements/import", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(parsed),
          });
          const d = await r.json();
          if (!r.ok) throw new Error(d.detail || "Fișier invalid.");
          if (d && d.snapshot) {
            achState.snapshot = d.snapshot;
            achState.shownUnlockIds.clear();
            (d.snapshot.achievements || []).forEach((a) => { if (a.unlocked) achState.shownUnlockIds.add(a.id); });
            renderTopPillAndBadge();
            syncEquippedThemeLoop();
            renderModalFull();
            if (typeof window.showToast === "function") window.showToast("Backup realizări importat cu succes!");
          }
        } catch (err) {
          if (typeof window.showToast === "function") window.showToast(err.message || "Fișier backup invalid.");
        }
      };
    }

    if ($("btnAchResetAll")) {
      $("btnAchResetAll").onclick = async () => {
        const now = Date.now();
        const btn = $("btnAchResetAll");
        if (now > achState.resetConfirmUntil) {
          achState.resetConfirmUntil = now + 5000;
          btn.textContent = "Confirmă Resetarea?";
          setTimeout(() => {
            if (Date.now() >= achState.resetConfirmUntil) btn.textContent = "Resetează Tot";
          }, 5100);
          return;
        }
        achState.resetConfirmUntil = 0;
        btn.textContent = "Resetează Tot";
        try {
          const r = await fetch("/api/achievements/reset", { method: "POST" });
          const d = await r.json();
          if (d && d.snapshot) {
            achState.snapshot = d.snapshot;
            achState.shownUnlockIds.clear();
            achState.hasUnread = false;
            renderTopPillAndBadge();
            syncEquippedThemeLoop();
            renderModalFull();
            if (typeof window.showToast === "function") window.showToast("Progresul realizărilor a fost resetat.");
          }
        } catch (_) {}
      };
    }

    // Keyboard shortcut Ctrl+Shift+A + Escape close
    window.addEventListener("keydown", (e) => {
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === "a") {
        e.preventDefault();
        const modal = $("achievementsModal");
        if (modal && !modal.hidden) closeModal();
        else openModal("trophies");
      } else if (e.key === "Escape") {
        const modal = $("achievementsModal");
        if (modal && !modal.hidden) closeModal();
      }
    });
  }

  // ---- Public API exposed to app.js & spotify_live.js ----
  window.AuraAchievements = {
    open: openModal,
    close: closeModal,
    track,
    refresh: refreshFromBackend,
    onWsUpdate: handleProgressionDelta,
    onBrandLogoTap,
    getActiveThemeOverride() {
      const t = achState.snapshot && achState.snapshot.rewards && achState.snapshot.rewards.active_theme;
      if (!t || t.id === "reactive") return null;
      return t;
    },
  };

  document.addEventListener("DOMContentLoaded", () => {
    bindEvents();
    refreshFromBackend();
    startListeningTimer();
  });
})();
