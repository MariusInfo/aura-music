/* ============================================================================
 * AURA MUSIC — Hybrid Local SQLite + Firebase Auth & Firestore Cloud Sync
 * ============================================================================
 * - Offline-first speed via local SQLite (.runtime/aura_music.db)
 * - Multi-user online persistence via Firebase Auth (Email/Password + Google)
 *   + Cloud Firestore (strict per-user documents under users/{uid})
 * - Non-destructive Guest -> Cloud upgrade and multi-PC bi-directional merge
 * ============================================================================ */

const FB_SDK_VER = "11.6.0";
const FB_CDN_BASE = `https://www.gstatic.com/firebasejs/${FB_SDK_VER}`;

const cloudState = {
  dbStatus: null,
  activeConfig: null,
  configSource: "none", // "file" | "db" | "none"
  sdkLoaded: false,
  fb: null, // { app, auth, db, mods }
  fbUser: null,
  syncStatus: "local", // "local" | "ready" | "syncing" | "synced" | "error"
  syncMessage: "Bază de date locală SQLite activă",
  lastPushedDirtyRev: -1,
  syncInFlight: false,
  authTab: "login", // "login" | "register" | "reset"
  pollTimer: null,
  googlePollTimer: null,
  existingProfileCreatedAt: null,
  authUnsub: null,
  explicitSignOut: false,
  hadSignedInUser: false,
  sdkRetryTimer: null,
  sdkRetryAttempts: 0,
};

const $ = (id) => document.getElementById(id);

function toast(msg, isError = false) {
  if (typeof window.showToast === "function") {
    window.showToast(msg, isError);
  }
}

function isValidFirebaseConfig(cfg) {
  return Boolean(cfg && typeof cfg === "object" && String(cfg.apiKey || "").trim() && String(cfg.projectId || "").trim() && String(cfg.appId || "").trim());
}

function isValidDatabaseUrl(url) {
  const u = String(url || "").trim();
  if (!u) return false;
  if (u.includes("<") || u.includes(">") || u.includes("PROIECT") || u.includes("YOUR_PROJECT")) return false;
  return /^https:\/\/[a-z0-9.-]+\.(firebaseio\.com|firebasedatabase\.app)\/?$/i.test(u);
}

const socialListeners = new Set();
let _resolveInitialCloudSync = null;
let _initialCloudSyncDone = false;
const initialCloudSyncPromise = new Promise((resolve) => {
  _resolveInitialCloudSync = resolve;
});

function markInitialCloudSyncDone(detail = {}) {
  if (_initialCloudSyncDone) return;
  _initialCloudSyncDone = true;
  if (typeof _resolveInitialCloudSync === "function") {
    _resolveInitialCloudSync(detail);
  }
}

function notifySocialContext() {
  const ctx = getFirebaseContextSnapshot();
  for (const fn of socialListeners) {
    try { fn(ctx); } catch (_) {}
  }
  try {
    window.dispatchEvent(new CustomEvent("aura:firebase-context", { detail: ctx }));
  } catch (_) {}
}

function getFirebaseContextSnapshot() {
  const fb = cloudState.fb || null;
  const cfg = cloudState.activeConfig || null;
  return {
    sdkLoaded: Boolean(cloudState.sdkLoaded),
    app: fb ? fb.app : null,
    auth: fb ? fb.auth : null,
    db: fb ? fb.db : null,
    rtdb: fb ? fb.rtdb : null,
    rtdbReady: Boolean(fb && fb.rtdb),
    rtdbMissingReason: fb ? fb.rtdbMissingReason || "" : (cfg && !isValidDatabaseUrl(cfg.databaseURL) ? "missing_database_url" : ""),
    mods: fb ? fb.mods : null,
    dbMods: fb ? fb.dbMods : null,
    user: cloudState.fbUser || null,
    config: cfg,
  };
}

function parseFirebaseConfigSnippet(rawText) {
  const txt = String(rawText || "").trim();
  if (!txt) throw new Error("Lipește configurația firebaseConfig din Firebase Console.");

  // 1) Try direct JSON parse first
  try {
    const parsed = JSON.parse(txt);
    if (isValidFirebaseConfig(parsed)) return parsed;
  } catch (_) {}

  // 2) Extract JS object literal fields (works directly with pasted `const firebaseConfig = { apiKey: "...", ... };`)
  const keys = ["apiKey", "authDomain", "projectId", "storageBucket", "messagingSenderId", "appId", "measurementId", "databaseURL"];
  const extracted = {};
  for (const k of keys) {
    const re = new RegExp(`["']?${k}["']?\\s*:\\s*["']([^"']+)["']`);
    const m = txt.match(re);
    if (m && m[1]) extracted[k] = m[1].trim();
  }
  if (!isValidFirebaseConfig(extracted)) {
    throw new Error("Nu am găsit câmpurile obligatorii (apiKey, projectId, appId). Copiază tot blocul firebaseConfig din Firebase Console.");
  }
  if (!extracted.authDomain) {
    extracted.authDomain = `${extracted.projectId}.firebaseapp.com`;
  }
  return extracted;
}

function friendlyFirebaseError(err) {
  const code = String(err?.code || "");
  if (code === "auth/invalid-credential" || code === "auth/wrong-password" || code === "auth/user-not-found") {
    return "Email sau parolă incorectă. Verifică datele sau creează un cont nou.";
  }
  if (code === "auth/email-already-in-use") {
    return "Există deja un cont cu această adresă de email. Folosește tab-ul Autentificare.";
  }
  if (code === "auth/weak-password") {
    return "Parola trebuie să aibă cel puțin 6 caractere.";
  }
  if (code === "auth/invalid-email") {
    return "Adresa de email nu este validă.";
  }
  if (code === "auth/popup-closed-by-user") {
    return "Fereastra Google Sign-In a fost închisă înainte de finalizare.";
  }
  if (code === "auth/popup-blocked") {
    return "Popup-ul Google Sign-In a fost blocat. Permite ferestrele pop-up sau folosește Email & Parolă.";
  }
  if (code === "auth/unauthorized-domain") {
    const host = location.hostname || "127.0.0.1";
    return `Domeniul "${host}" nu este autorizat încă în Firebase! Adaugă "${host}" (și "localhost") în Firebase Console → Authentication → Settings → Authorized domains.`;
  }
  if (code === "auth/operation-not-allowed") {
    return "Această metodă de autentificare nu este activată în Firebase Console → Authentication → Sign-in method.";
  }
  if (code === "permission-denied" || code === "firestore/permission-denied") {
    return "Acces refuzat de regulile Firestore. Copiază fișierul firestore.rules din proiect în Firebase Console → Firestore → Rules → Publish.";
  }
  if (code === "auth/network-request-failed" || code === "unavailable") {
    return "Fără conexiune la Firebase Cloud. Datele tale rămân salvate în siguranță în baza de date locală SQLite!";
  }
  return String(err?.message || "Eroare neașteptată Firebase.");
}

function formatRelTime(tsSec) {
  if (!tsSec || tsSec <= 0) return "Niciodată";
  const diff = Math.max(0, Math.floor(Date.now() / 1000 - tsSec));
  if (diff < 15) return "Chiar acum";
  if (diff < 60) return `acum ${diff}s`;
  if (diff < 3600) return `acum ${Math.floor(diff / 60)} min`;
  if (diff < 86400) return `acum ${Math.floor(diff / 3600)} h`;
  const d = new Date(tsSec * 1000);
  return d.toLocaleDateString("ro-RO", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });
}

function setAuthAlert(msg, kind = "error") {
  const box = $("cloudAuthAlert");
  if (!box) return;
  if (!msg) {
    box.hidden = true;
    box.textContent = "";
    return;
  }
  box.hidden = false;
  box.className = `cloud-alert ${kind}`;
  box.textContent = msg;
}

// ============================================================================
// BACKEND SQLITE STATUS & UI RENDERING
// ============================================================================
async function fetchDbStatus() {
  try {
    const r = await fetch("/api/db/status");
    if (!r.ok) return null;
    const d = await r.json();
    cloudState.dbStatus = d;
    renderTopPill();
    renderVaultStats();
    return d;
  } catch (_) {
    return null;
  }
}

function resolveEffectiveFirebaseConfig() {
  const fileCfg = window.AURA_DEFAULT_FIREBASE_CONFIG;
  const dbCfg = cloudState.dbStatus?.firebase_config;
  if (isValidFirebaseConfig(dbCfg)) {
    cloudState.activeConfig = dbCfg;
    cloudState.configSource = "db";
    return dbCfg;
  }
  if (isValidFirebaseConfig(fileCfg)) {
    cloudState.activeConfig = fileCfg;
    cloudState.configSource = "file";
    return fileCfg;
  }
  cloudState.activeConfig = null;
  cloudState.configSource = "none";
  return null;
}

function renderTopPill() {
  const btn = $("btnCloudAccount");
  const avatarEl = $("topCloudAvatar");
  const icoEl = $("topCloudIco");
  const uapAvatarEl = $("uapAvatarImg");
  const uapIcoEl = $("uapAvatarIco");
  const nameEl = $("topCloudName");
  const dotEl = $("topCloudDot");
  const syncLbl = $("uapSyncLabel");
  const cloudMeta = $("uapCloudMeta");

  const user = cloudState.fbUser;
  const profile = cloudState.dbStatus?.profile;
  const isSignedIn = Boolean(user && !user.isAnonymous);
  const hasSavedCloudProfile = Boolean(
    !isSignedIn && !cloudState.sdkLoaded && profile && !profile.is_guest && profile.uid && profile.uid !== "local_guest"
  );

  if (btn) {
    btn.dataset.sync = cloudState.syncStatus;
    btn.classList.toggle("is-cloud", isSignedIn || hasSavedCloudProfile);
  }

  const applyAvatar = (photoUrl) => {
    const hasPhoto = Boolean(photoUrl);
    if (avatarEl && icoEl) {
      if (hasPhoto) avatarEl.src = photoUrl;
      avatarEl.hidden = !hasPhoto;
      icoEl.hidden = hasPhoto;
    }
    if (uapAvatarEl && uapIcoEl) {
      if (hasPhoto) uapAvatarEl.src = photoUrl;
      uapAvatarEl.hidden = !hasPhoto;
      uapIcoEl.hidden = hasPhoto;
    }
  };

  if (isSignedIn) {
    const label = user.displayName || (user.email ? user.email.split("@")[0] : "Cont Cloud");
    if (nameEl) nameEl.textContent = label.slice(0, 22);
    if (syncLbl) syncLbl.textContent = user.email || cloudState.syncMessage || "Firebase Cloud";
    if (cloudMeta) cloudMeta.textContent = "Cloud";
    applyAvatar(user.photoURL || "");
    if (btn) btn.title = `${label} (${user.email || "Firebase Cloud"}) • ${cloudState.syncMessage}`;
  } else if (hasSavedCloudProfile) {
    const label = profile.display_name || (profile.email ? profile.email.split("@")[0] : "Cont Cloud");
    if (nameEl) nameEl.textContent = label.slice(0, 22);
    if (syncLbl) syncLbl.textContent = profile.email || cloudState.syncMessage || "SQLite Local";
    if (cloudMeta) cloudMeta.textContent = "Salvat";
    applyAvatar(profile.photo_url || "");
    if (btn) btn.title = `${label} (${profile.email || "SQLite Local"}) • ${cloudState.syncMessage}`;
  } else {
    if (nameEl) nameEl.textContent = "Utilizator Local";
    if (syncLbl) syncLbl.textContent = cloudState.activeConfig ? "Neconectat • SQLite Local" : "Bază de Date SQLite Local";
    if (cloudMeta) cloudMeta.textContent = "Local";
    applyAvatar("");
    const convs = cloudState.dbStatus?.vault?.conversions_total ?? 0;
    if (btn) {
      btn.title = profile?.is_guest
        ? `Mod Local (SQLite • ${convs} conversii) — Conectează un cont Firebase Cloud`
        : `Cont Cloud & Bază de Date SQLite`;
    }
  }

  if (dotEl) {
    dotEl.className = `tb-cloud-dot st-${cloudState.syncStatus}`;
  }
}

function renderVaultStats() {
  const v = cloudState.dbStatus?.vault || {};
  const p = cloudState.dbStatus?.profile || {};
  const setTxt = (id, val) => {
    const el = $(id);
    if (el) el.textContent = String(val);
  };

  setTxt("cvStatConvs", v.conversions_total ?? 0);
  setTxt("cvStatConvsMb", `${v.conversions_mb ?? 0} MB salvați permanent`);
  setTxt("cvStatSpPlays", v.spotify_plays_total ?? 0);
  setTxt("cvStatSpMins", `${v.spotify_minutes_total ?? 0} min Spotify`);
  setTxt("cvStatArchives", `${v.weekly_archives ?? 0} săpt • ${v.monthly_archives ?? 0} luni`);
  setTxt("cvStatDbSize", `${v.db_size_kb ?? 0} KB`);
  setTxt("cvStatLastSync", formatRelTime(p.last_sync_at));

  const dbPathEl = $("cvDbFilePath");
  if (dbPathEl) dbPathEl.textContent = v.db_file || ".runtime/aura_music.db";

  const badgeEl = $("cloudSyncStatusBadge");
  if (badgeEl) {
    badgeEl.dataset.sync = cloudState.syncStatus;
    badgeEl.textContent = cloudState.syncMessage;
  }

  renderAccountSectionVisibility();
}

function renderAccountSectionVisibility() {
  const signedInView = $("cloudSignedInView");
  const authFormView = $("cloudAuthFormView");
  const setupBanner = $("cloudSetupBanner");
  const configCard = $("cloudConfigCard");
  const configPanel = $("cloudConfigPanel");
  const cfgBadge = $("cloudCfgStatusPill");

  const hasConfig = Boolean(cloudState.activeConfig);
  const isBuiltInConfig = cloudState.configSource === "file";
  const isSignedIn = Boolean(cloudState.fbUser);

  if (cfgBadge) {
    cfgBadge.textContent = hasConfig
      ? `Firebase: ${cloudState.activeConfig.projectId}`
      : "Firebase neconfigurat (SQLite local activ)";
    cfgBadge.classList.toggle("is-ok", hasConfig);
  }

  if (setupBanner) setupBanner.hidden = hasConfig;
  // Hide developer Firebase config card from end-users when the app already ships with built-in config
  if (configCard) configCard.hidden = isBuiltInConfig;
  if (signedInView) signedInView.hidden = !isSignedIn;
  if (authFormView) authFormView.hidden = isSignedIn || !hasConfig;

  if (!hasConfig && configPanel && configPanel.dataset.userToggled !== "1") {
    configPanel.hidden = false;
  }

  if (isSignedIn && cloudState.fbUser) {
    const u = cloudState.fbUser;
    const nameEl = $("cloudUserDisplayName");
    const emailEl = $("cloudUserEmail");
    const provEl = $("cloudUserProvider");
    const avEl = $("cloudUserAvatar");
    const initEl = $("cloudUserInitials");
    const display = u.displayName || (u.email ? u.email.split("@")[0] : "Utilizator Aura");
    if (nameEl) nameEl.textContent = display;
    if (emailEl) emailEl.textContent = u.email || u.uid;
    const isGoogle = (u.providerData || []).some((pd) => pd.providerId === "google.com");
    if (provEl) provEl.textContent = isGoogle ? "Google Cloud Account" : "Email & Parolă Cloud";
    if (u.photoURL && avEl && initEl) {
      avEl.src = u.photoURL;
      avEl.hidden = false;
      initEl.hidden = true;
    } else if (avEl && initEl) {
      avEl.hidden = true;
      initEl.hidden = false;
      initEl.textContent = display.slice(0, 2).toUpperCase();
    }
  }
}

// ============================================================================
// FIREBASE MODULAR SDK v11 DYNAMIC LOADER & AUTH INITIALIZATION
// ============================================================================
function scheduleSdkRetry() {
  if (cloudState.sdkLoaded || cloudState.sdkRetryTimer) return;
  const cfg = cloudState.activeConfig || resolveEffectiveFirebaseConfig();
  if (!cfg) return;
  const delays = [3000, 6000, 12000, 20000, 30000];
  const delay = delays[Math.min(cloudState.sdkRetryAttempts, delays.length - 1)];
  cloudState.sdkRetryAttempts += 1;
  cloudState.sdkRetryTimer = setTimeout(async () => {
    cloudState.sdkRetryTimer = null;
    if (cloudState.sdkLoaded) return;
    const latestCfg = resolveEffectiveFirebaseConfig();
    if (latestCfg) {
      await initFirebaseSdk(latestCfg);
    }
  }, delay);
}

async function initFirebaseSdk(cfg) {
  if (!isValidFirebaseConfig(cfg)) return false;
  if (cloudState.sdkRetryTimer) {
    clearTimeout(cloudState.sdkRetryTimer);
    cloudState.sdkRetryTimer = null;
  }
  try {
    const [appMod, authMod, fsMod, dbMod] = await Promise.all([
      import(`${FB_CDN_BASE}/firebase-app.js`),
      import(`${FB_CDN_BASE}/firebase-auth.js`),
      import(`${FB_CDN_BASE}/firebase-firestore.js`),
      import(`${FB_CDN_BASE}/firebase-database.js`).catch(() => null),
    ]);

    // Build clean SDK config (omit invalid/placeholder databaseURL so Firebase never spams errors)
    const hasValidRtdbUrl = isValidDatabaseUrl(cfg.databaseURL);
    const sdkCfg = { ...cfg };
    if (!hasValidRtdbUrl) {
      delete sdkCfg.databaseURL;
    } else {
      sdkCfg.databaseURL = String(cfg.databaseURL).trim();
    }

    // Cleanly re-use or create named app if config changed
    const appName = `aura_${cfg.projectId}`;
    const existingApps = appMod.getApps();
    const app = existingApps.find((a) => a.name === appName) || appMod.initializeApp(sdkCfg, appName);
    const auth = authMod.getAuth(app);
    const db = fsMod.getFirestore(app);

    let rtdb = null;
    let rtdbMissingReason = "";
    if (!hasValidRtdbUrl) {
      rtdbMissingReason = "missing_database_url";
    } else if (!dbMod || typeof dbMod.getDatabase !== "function") {
      rtdbMissingReason = "sdk_unavailable";
    } else {
      try {
        rtdb = dbMod.getDatabase(app, sdkCfg.databaseURL);
      } catch (_) {
        rtdb = null;
        rtdbMissingReason = "rtdb_init_failed";
      }
    }

    // Explicitly enforce persistent local storage (IndexedDB -> localStorage fallback)
    if (typeof authMod.setPersistence === "function") {
      try {
        if (authMod.indexedDBLocalPersistence) {
          await authMod.setPersistence(auth, authMod.indexedDBLocalPersistence);
        } else if (authMod.browserLocalPersistence) {
          await authMod.setPersistence(auth, authMod.browserLocalPersistence);
        }
      } catch (_) {
        try {
          if (authMod.browserLocalPersistence) {
            await authMod.setPersistence(auth, authMod.browserLocalPersistence);
          }
        } catch (_e2) {}
      }
    }

    // Wait for Firebase Auth to finish hydrating any persisted user before attaching state handlers
    if (typeof auth.authStateReady === "function") {
      try {
        await auth.authStateReady();
      } catch (_) {}
    }

    cloudState.fb = {
      app,
      auth,
      db,
      rtdb,
      rtdbMissingReason,
      mods: { ...appMod, ...authMod, ...fsMod },
      dbMods: dbMod || null,
    };
    cloudState.sdkLoaded = true;
    cloudState.sdkRetryAttempts = 0;
    cloudState.syncStatus = "ready";
    cloudState.syncMessage = "Firebase pregătit • Conectează-te pentru Cloud Sync";
    renderTopPill();
    renderVaultStats();
    notifySocialContext();

    if (typeof cloudState.authUnsub === "function") {
      try {
        cloudState.authUnsub();
      } catch (_) {}
      cloudState.authUnsub = null;
    }

    cloudState.authUnsub = authMod.onAuthStateChanged(auth, async (user) => {
      try {
        if (!_initialCloudSyncDone && user && typeof window.AuraBootProgress === "function") {
          window.AuraBootProgress(88, "Se sincronizează profilul...");
        }
        await handleFirebaseAuthState(user);
      } finally {
        if (!_initialCloudSyncDone) {
          if (user && typeof window.AuraBootProgress === "function") {
            window.AuraBootProgress(95, "Se finalizează...");
          }
          markInitialCloudSyncDone({ ok: true, signedIn: Boolean(user) });
        }
      }
    });

    return true;
  } catch (err) {
    cloudState.syncStatus = "error";
    cloudState.syncMessage = "SDK Firebase indisponibil (se reîncearcă automat)";
    renderTopPill();
    renderVaultStats();
    console.warn("[AuraCloud] Firebase init warning:", err);
    scheduleSdkRetry();
    return false;
  }
}

async function handleFirebaseAuthState(user) {
  cloudState.fbUser = user || null;
  cloudState.existingProfileCreatedAt = null;
  setAuthAlert("");

  if (user) {
    cloudState.explicitSignOut = false;
    cloudState.hadSignedInUser = true;
    stopGoogleBrowserPolling();
    if ($("btnCloudGoogleSignIn")) $("btnCloudGoogleSignIn").disabled = false;
    const isGoogle = (user.providerData || []).some((pd) => pd.providerId === "google.com");
    const provider = isGoogle ? "google" : "email";
    const displayName = user.displayName || (user.email ? user.email.split("@")[0] : "Aura User");

    cloudState.syncStatus = "syncing";
    cloudState.syncMessage = "Se sincronizează cu Firebase Cloud...";
    renderTopPill();
    renderVaultStats();

    try {
      // 1) Switch local SQLite active UID & non-destructively merge local Guest data into this account
      const sessRes = await fetch("/api/db/auth/session", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          uid: user.uid,
          email: user.email || "",
          display_name: displayName,
          photo_url: user.photoURL || "",
          provider,
          is_guest: false,
          merge_guest: true,
        }),
      });
      if (sessRes.ok) {
        const sd = await sessRes.json();
        if (cloudState.dbStatus) {
          cloudState.dbStatus.profile = sd.profile;
          cloudState.dbStatus.vault = sd.vault;
          cloudState.dbStatus.dirty_rev = sd.dirty_rev;
        }
      }

      // 2) Full bi-directional Cloud Sync (Pull Firestore -> Merge SQLite -> Push Unified Bundle)
      await performFullCloudSync({ silent: true });
    } catch (err) {
      cloudState.syncStatus = "error";
      cloudState.syncMessage = friendlyFirebaseError(err);
      setAuthAlert(cloudState.syncMessage, "error");
    }
  } else {
    const savedProfile = cloudState.dbStatus?.profile;
    const hasSavedCloudUser = Boolean(
      savedProfile && !savedProfile.is_guest && savedProfile.uid && savedProfile.uid !== "local_guest"
    );
    const shouldDowngradeToGuest = cloudState.explicitSignOut || !hasSavedCloudUser;
    cloudState.explicitSignOut = false;
    cloudState.hadSignedInUser = false;

    if (shouldDowngradeToGuest) {
      // Explicit sign-out (or already on local Guest) -> switch SQLite active profile to local_guest
      try {
        await fetch("/api/db/auth/session", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            uid: "local_guest",
            display_name: "Utilizator Local",
            provider: "guest",
            is_guest: true,
            merge_guest: false,
          }),
        });
        await fetchDbStatus();
        window.AuraAchievements?.refresh?.();
        window.AuraSpotifyWrapped?.refresh?.();
      } catch (_) {}
      cloudState.syncStatus = cloudState.activeConfig ? "ready" : "local";
      cloudState.syncMessage = cloudState.activeConfig
        ? "Mod Local (Guest) • SQLite activ"
        : "Bază de date locală SQLite activă";
    } else {
      // Preserve the user's active SQLite profile instead of silently wiping to local_guest
      cloudState.syncStatus = "ready";
      cloudState.syncMessage = "Profil local păstrat • Reconectează Google pentru Cloud Sync";
    }
  }

  renderTopPill();
  renderVaultStats();
  notifySocialContext();
}

// ============================================================================
// BI-DIRECTIONAL FIRESTORE CLOUD SYNC (PULL -> MERGE -> PUSH)
// ============================================================================
async function pushBundleToFirestore(bundle) {
  if (!cloudState.fb || !cloudState.fbUser || !bundle) return;
  const { db, mods } = cloudState.fb;
  const { doc, setDoc, serverTimestamp } = mods;
  const uid = cloudState.fbUser.uid;
  const ts = serverTimestamp();

  // 1) Profile summary doc (preserve immutable createdAt & social fields like friendCode/avatar via merge: true!)
  const profilePayload = {
    ...bundle.profile,
    uid,
    createdAt: cloudState.existingProfileCreatedAt || ts,
    updatedAt: ts,
  };
  await setDoc(doc(db, "users", uid), profilePayload, { merge: true });

  // 2) Achievements state doc
  await setDoc(
    doc(db, "users", uid, "cloud", "achievements"),
    {
      ...bundle.achievements,
      uid,
      updatedAt: ts,
    },
    { merge: false }
  );

  // 3) Permanent conversions & FX presets doc
  await setDoc(
    doc(db, "users", uid, "cloud", "conversions"),
    {
      ...bundle.conversions,
      uid,
      updatedAt: ts,
    },
    { merge: false }
  );

  // 4) Archived Weekly Reports
  const weeklyEntries = Object.entries(bundle.weekly || {});
  for (const [weekKey, wDoc] of weeklyEntries) {
    await setDoc(
      doc(db, "users", uid, "weekly", weekKey),
      {
        ...wDoc,
        uid,
        weekKey,
        updatedAt: ts,
      },
      { merge: false }
    );
  }

  // 5) Archived Monthly Wrapped + monthly plays
  const wrappedEntries = Object.entries(bundle.wrapped || {});
  for (const [monthKey, mDoc] of wrappedEntries) {
    await setDoc(
      doc(db, "users", uid, "wrapped", monthKey),
      {
        ...mDoc,
        uid,
        monthKey,
        updatedAt: ts,
      },
      { merge: false }
    );
  }

  const touchR = await fetch("/api/db/touch-sync", { method: "POST" });
  if (touchR.ok) {
    const td = await touchR.json();
    cloudState.lastPushedDirtyRev = td.dirty_rev;
    if (cloudState.dbStatus?.profile) {
      cloudState.dbStatus.profile.last_sync_at = td.last_sync_at;
    }
  } else {
    cloudState.lastPushedDirtyRev = bundle.dirty_rev;
  }
}

async function performFullCloudSync({ silent = false } = {}) {
  if (!cloudState.fb || !cloudState.fbUser || cloudState.syncInFlight) return false;
  cloudState.syncInFlight = true;
  cloudState.syncStatus = "syncing";
  cloudState.syncMessage = "Sincronizare Cloud în curs...";
  renderTopPill();
  renderVaultStats();

  try {
    const { db, mods } = cloudState.fb;
    const { doc, getDoc, getDocs, collection } = mods;
    const uid = cloudState.fbUser.uid;

    // 1) Pull all remote documents for this user
    const [profSnap, achSnap, convSnap, weeklySnap, wrappedSnap] = await Promise.all([
      getDoc(doc(db, "users", uid)),
      getDoc(doc(db, "users", uid, "cloud", "achievements")),
      getDoc(doc(db, "users", uid, "cloud", "conversions")),
      getDocs(collection(db, "users", uid, "weekly")),
      getDocs(collection(db, "users", uid, "wrapped")),
    ]);

    if (profSnap.exists() && profSnap.data()?.createdAt) {
      cloudState.existingProfileCreatedAt = profSnap.data().createdAt;
    }

    const remotePayload = {
      achievements: achSnap.exists() ? achSnap.data() : null,
      conversions: convSnap.exists() ? convSnap.data() : null,
      weekly: {},
      wrapped: {},
    };
    weeklySnap.forEach((d) => {
      remotePayload.weekly[d.id] = d.data();
    });
    wrappedSnap.forEach((d) => {
      remotePayload.wrapped[d.id] = d.data();
    });

    // 2) Non-destructive merge inside local SQLite engine
    const mergeRes = await fetch("/api/db/cloud-merge", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(remotePayload),
    });
    if (!mergeRes.ok) throw new Error("Eroare la unificarea bazei de date locale.");
    const merged = await mergeRes.json();

    if (cloudState.dbStatus) {
      cloudState.dbStatus.profile = merged.profile || cloudState.dbStatus.profile;
      cloudState.dbStatus.vault = merged.vault || cloudState.dbStatus.vault;
      cloudState.dbStatus.dirty_rev = merged.dirty_rev ?? cloudState.dbStatus.dirty_rev;
    }

    // 3) Push unified bundle back to Firestore
    if (merged.bundle) {
      await pushBundleToFirestore(merged.bundle);
    }

    // Re-read createdAt after first creation so future updates keep it immutable
    if (!cloudState.existingProfileCreatedAt) {
      const checkProf = await getDoc(doc(db, "users", uid));
      if (checkProf.exists() && checkProf.data()?.createdAt) {
        cloudState.existingProfileCreatedAt = checkProf.data().createdAt;
      }
    }

    cloudState.syncStatus = "synced";
    cloudState.syncMessage = "Sincronizat cu Firebase Cloud ✓";
    await fetchDbStatus();
    window.AuraAchievements?.refresh?.();
    window.AuraSpotifyWrapped?.refresh?.();

    if (!silent) {
      toast("Datele au fost sincronizate complet cu Firebase Cloud ✓");
    }
    return true;
  } catch (err) {
    const msg = friendlyFirebaseError(err);
    cloudState.syncStatus = "error";
    cloudState.syncMessage = "Eroare sincronizare Cloud";
    setAuthAlert(msg, "error");
    if (!silent) toast(msg, true);
    return false;
  } finally {
    cloudState.syncInFlight = false;
    renderTopPill();
    renderVaultStats();
  }
}

async function quietAutoPushIfDirty() {
  if (!cloudState.fb || !cloudState.fbUser || cloudState.syncInFlight || !navigator.onLine) return;
  const st = await fetchDbStatus();
  if (!st) return;
  if (cloudState.lastPushedDirtyRev >= 0 && st.dirty_rev === cloudState.lastPushedDirtyRev) return;

  cloudState.syncInFlight = true;
  cloudState.syncStatus = "syncing";
  cloudState.syncMessage = "Salvare automată în Cloud...";
  renderTopPill();
  try {
    const r = await fetch("/api/db/cloud-bundle");
    if (!r.ok) return;
    const bundle = await r.json();
    await pushBundleToFirestore(bundle);
    cloudState.syncStatus = "synced";
    cloudState.syncMessage = "Sincronizat cu Firebase Cloud ✓";
  } catch (_) {
    cloudState.syncStatus = "error";
    cloudState.syncMessage = "Sync amânat (salvat local în SQLite)";
  } finally {
    cloudState.syncInFlight = false;
    renderTopPill();
    renderVaultStats();
  }
}

// ============================================================================
// AUTH ACTIONS (EMAIL/PASSWORD, REGISTER, RESET, GOOGLE, GUEST, SIGN OUT)
// ============================================================================
function setAuthTab(tab) {
  cloudState.authTab = tab;
  setAuthAlert("");
  document.querySelectorAll("#cloudAuthTabs [data-authtab]").forEach((b) => {
    b.classList.toggle("active", b.dataset.authtab === tab);
  });
  const nameWrap = $("cloudInpNameWrap");
  const passWrap = $("cloudInpPassWrap");
  const submitBtn = $("btnCloudAuthSubmit");
  if (nameWrap) nameWrap.hidden = tab !== "register";
  if (passWrap) passWrap.hidden = tab === "reset";
  if (submitBtn) {
    submitBtn.textContent =
      tab === "register"
        ? "Creează Cont Cloud"
        : tab === "reset"
        ? "Trimite Email de Resetare"
        : "Autentificare în Cloud";
  }
}

async function handleEmailAuthSubmit(e) {
  e.preventDefault();
  if (!cloudState.fb) {
    setAuthAlert("Configurează mai întâi cheile Firebase din panoul de mai jos.");
    return;
  }
  const email = String($("inpCloudEmail")?.value || "").trim();
  const password = String($("inpCloudPassword")?.value || "");
  const displayName = String($("inpCloudDisplayName")?.value || "").trim();
  if (!email) {
    setAuthAlert("Introdu o adresă de email validă.");
    return;
  }

  const submitBtn = $("btnCloudAuthSubmit");
  if (submitBtn) submitBtn.disabled = true;
  setAuthAlert("");

  try {
    const { auth, mods } = cloudState.fb;
    if (cloudState.authTab === "register") {
      if (password.length < 6) {
        setAuthAlert("Parola trebuie să aibă minim 6 caractere.");
        return;
      }
      const cred = await mods.createUserWithEmailAndPassword(auth, email, password);
      if (displayName && cred.user) {
        await mods.updateProfile(cred.user, { displayName: displayName.slice(0, 60) });
      }
      toast("Cont Cloud creat cu succes! Datele locale au fost unite în cont ✓");
    } else if (cloudState.authTab === "reset") {
      await mods.sendPasswordResetEmail(auth, email);
      setAuthAlert("Email-ul de resetare a parolei a fost trimis! Verifică Inbox / Spam.", "success");
    } else {
      await mods.signInWithEmailAndPassword(auth, email, password);
      toast("Autentificat cu succes în Aura Cloud ✓");
    }
  } catch (err) {
    setAuthAlert(friendlyFirebaseError(err), "error");
  } finally {
    if (submitBtn) submitBtn.disabled = false;
  }
}

function isDesktopWebView() {
  const isLocal = location.hostname === "127.0.0.1" || location.hostname === "localhost";
  return isLocal && (Boolean(window.pywebview) || document.body.classList.contains("is-frameless-desktop"));
}

function stopGoogleBrowserPolling() {
  if (cloudState.googlePollTimer) {
    clearInterval(cloudState.googlePollTimer);
    cloudState.googlePollTimer = null;
  }
}

async function startDesktopGoogleBrowserAuth() {
  stopGoogleBrowserPolling();
  const btn = $("btnCloudGoogleSignIn");
  if (btn) btn.disabled = true;
  setAuthAlert("Se deschide browserul (Chrome/Edge) pentru autentificarea Google...", "info");

  try {
    const startRes = await fetch("/api/db/google-auth/start", { method: "POST" });
    if (!startRes.ok) {
      throw new Error("Nu s-a putut porni autentificarea Google în browser.");
    }
    const { state } = await startRes.json();
    setAuthAlert(
      "Am deschis browserul tău implicit. Apasă «Continuă cu Google» acolo, iar NOXTRIX te va conecta automat!",
      "info"
    );

    const startedAt = Date.now();
    cloudState.googlePollTimer = setInterval(async () => {
      if (Date.now() - startedAt > 240_000) {
        stopGoogleBrowserPolling();
        if (btn) btn.disabled = false;
        setAuthAlert("Timpul pentru conectarea cu Google a expirat. Apasă din nou «Continuă cu Google».", "error");
        return;
      }
      try {
        const pr = await fetch(`/api/db/google-auth/poll?state=${encodeURIComponent(state)}`);
        if (!pr.ok) return;
        const pd = await pr.json();
        if (pd.status === "pending") return;

        stopGoogleBrowserPolling();
        if (pd.status === "done" && (pd.id_token || pd.access_token)) {
          setAuthAlert("Token Google primit! Se conectează contul tău Cloud...", "info");
          const { auth, mods } = cloudState.fb;
          const cred = mods.GoogleAuthProvider.credential(pd.id_token || null, pd.access_token || null);
          await mods.signInWithCredential(auth, cred);
          toast("Conectat cu Google în Aura Cloud ✓");
        } else if (pd.status === "error") {
          setAuthAlert(pd.error || "Autentificarea Google a fost anulată.", "error");
        } else {
          setAuthAlert("Sesiunea Google Sign-In a expirat. Încearcă din nou.", "error");
        }
        if (btn) btn.disabled = false;
      } catch (pollErr) {
        stopGoogleBrowserPolling();
        if (btn) btn.disabled = false;
        setAuthAlert(friendlyFirebaseError(pollErr), "error");
      }
    }, 900);
  } catch (err) {
    stopGoogleBrowserPolling();
    if (btn) btn.disabled = false;
    setAuthAlert(friendlyFirebaseError(err), "error");
  }
}

async function handleGoogleSignIn() {
  if (!cloudState.fb) {
    setAuthAlert("Configurează mai întâi cheile Firebase din panoul de mai jos.");
    return;
  }

  // Inside Aura Music Desktop (pywebview / Edge WebView2), popups are intercepted into Chrome.
  // Use the seamless local system-browser handoff -> signInWithCredential flow!
  if (isDesktopWebView()) {
    await startDesktopGoogleBrowserAuth();
    return;
  }

  const btn = $("btnCloudGoogleSignIn");
  if (btn) btn.disabled = true;
  setAuthAlert("");
  try {
    const { auth, mods } = cloudState.fb;
    const provider = new mods.GoogleAuthProvider();
    provider.setCustomParameters({ prompt: "select_account" });
    await mods.signInWithPopup(auth, provider);
    toast("Conectat cu Google în Aura Cloud ✓");
  } catch (err) {
    const isLocal = location.hostname === "127.0.0.1" || location.hostname === "localhost";
    if (err?.code === "auth/popup-blocked" && isLocal) {
      await startDesktopGoogleBrowserAuth();
      return;
    }
    setAuthAlert(friendlyFirebaseError(err), "error");
  } finally {
    if (btn && !cloudState.googlePollTimer) btn.disabled = false;
  }
}

async function handleSignOut() {
  if (!cloudState.fb) return;
  cloudState.explicitSignOut = true;
  try {
    await cloudState.fb.mods.signOut(cloudState.fb.auth);
    toast("Te-ai deconectat. Ești acum în modul Local (SQLite Guest).");
  } catch (err) {
    cloudState.explicitSignOut = false;
    toast(friendlyFirebaseError(err), true);
  }
}

async function handleSaveFirebaseConfig() {
  const txt = $("inpFirebaseConfigJson")?.value || "";
  setAuthAlert("");
  try {
    const cfg = parseFirebaseConfigSnippet(txt);
    const r = await fetch("/api/db/firebase-config", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(cfg),
    });
    if (!r.ok) {
      const err = await r.json().catch(() => ({}));
      throw new Error(err.detail || "Nu s-a putut salva configurația.");
    }
    await fetchDbStatus();
    const eff = resolveEffectiveFirebaseConfig();
    if (eff) {
      const ok = await initFirebaseSdk(eff);
      if (ok) {
        const panel = $("cloudConfigPanel");
        if (panel) panel.hidden = true;
        toast(`Firebase conectat (${eff.projectId}) ✓ Acum te poți autentifica!`);
      }
    }
  } catch (err) {
    setAuthAlert(String(err.message || err), "error");
  }
}

async function handleClearFirebaseConfig() {
  try {
    await fetch("/api/db/firebase-config", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ clear: true }),
    });
    if (cloudState.fb && cloudState.fbUser) {
      cloudState.explicitSignOut = true;
      try { await cloudState.fb.mods.signOut(cloudState.fb.auth); } catch (_) {}
    }
    if (typeof cloudState.authUnsub === "function") {
      try { cloudState.authUnsub(); } catch (_) {}
      cloudState.authUnsub = null;
    }
    cloudState.fb = null;
    cloudState.fbUser = null;
    cloudState.sdkLoaded = false;
    await fetchDbStatus();
    resolveEffectiveFirebaseConfig();
    renderTopPill();
    renderVaultStats();
    notifySocialContext();
    toast("Configurația Firebase salvată a fost ștearsă.");
  } catch (_) {}
}

// ============================================================================
// MODAL OPEN / CLOSE & EVENT WIRING
// ============================================================================
function openCloudModal() {
  const modal = $("cloudAccountModal");
  if (!modal) return;
  if (typeof window.closeAllPopovers === "function") window.closeAllPopovers();
  setAuthAlert("");
  modal.hidden = false;
  fetchDbStatus().then(() => {
    resolveEffectiveFirebaseConfig();
    renderTopPill();
    renderVaultStats();
    if (cloudState.configSource === "db" && cloudState.activeConfig && $("inpFirebaseConfigJson") && !$("inpFirebaseConfigJson").value.trim()) {
      $("inpFirebaseConfigJson").value = JSON.stringify(cloudState.activeConfig, null, 2);
    }
  });
}

function closeCloudModal() {
  const modal = $("cloudAccountModal");
  if (modal) modal.hidden = true;
}

function bindEvents() {
  if ($("btnCloudAccount")) {
    $("btnCloudAccount").onclick = () => {
      if (typeof window.closeAllPopovers === "function") window.closeAllPopovers();
      openCloudModal();
    };
  }
  if ($("btnCloseCloudModal")) $("btnCloseCloudModal").onclick = closeCloudModal;
  const overlay = $("cloudAccountModal");
  if (overlay) {
    overlay.addEventListener("click", (e) => {
      if (e.target === overlay) closeCloudModal();
    });
  }

  document.querySelectorAll("#cloudAuthTabs [data-authtab]").forEach((btn) => {
    btn.addEventListener("click", () => setAuthTab(btn.dataset.authtab));
  });

  if ($("cloudEmailAuthForm")) $("cloudEmailAuthForm").addEventListener("submit", handleEmailAuthSubmit);
  if ($("btnCloudGoogleSignIn")) $("btnCloudGoogleSignIn").onclick = handleGoogleSignIn;
  if ($("btnCloudContinueGuest")) {
    $("btnCloudContinueGuest").onclick = () => {
      closeCloudModal();
      toast("Continui în modul Local (Guest). Toate datele sunt salvate permanent în SQLite!");
    };
  }
  if ($("btnCloudSyncNow")) $("btnCloudSyncNow").onclick = () => performFullCloudSync({ silent: false });
  if ($("btnCloudSignOut")) $("btnCloudSignOut").onclick = handleSignOut;

  if ($("btnToggleCloudConfig")) {
    $("btnToggleCloudConfig").onclick = () => {
      const panel = $("cloudConfigPanel");
      if (!panel) return;
      panel.dataset.userToggled = "1";
      panel.hidden = !panel.hidden;
    };
  }
  if ($("btnSaveFirebaseConfig")) $("btnSaveFirebaseConfig").onclick = handleSaveFirebaseConfig;
  if ($("btnClearFirebaseConfig")) $("btnClearFirebaseConfig").onclick = handleClearFirebaseConfig;

  if ($("btnRevealSqliteDb")) {
    $("btnRevealSqliteDb").onclick = async () => {
      const fp = cloudState.dbStatus?.vault?.db_file;
      if (!fp || fp.startsWith("Browser")) {
        toast("Baza de date SQLite este disponibilă în aplicația Desktop NOXTRIX.");
        return;
      }
      if (typeof window.revealPath === "function") {
        window.revealPath(fp);
      } else {
        await fetch("/api/reveal", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ path: fp }),
        });
      }
    };
  }

  if ($("btnDownloadSqliteDb")) {
    $("btnDownloadSqliteDb").onclick = () => {
      window.open("/api/db/download-sqlite", "_blank");
    };
  }

  window.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      const m = $("cloudAccountModal");
      if (m && !m.hidden) closeCloudModal();
    }
  });
}

async function boot() {
  bindEvents();
  setAuthTab("login");
  await fetchDbStatus();
  const cfg = resolveEffectiveFirebaseConfig();
  renderTopPill();
  renderVaultStats();
  if (cfg) {
    const ok = await initFirebaseSdk(cfg);
    if (!ok) {
      markInitialCloudSyncDone({ ok: false, reason: "sdk_error" });
    }
  } else {
    markInitialCloudSyncDone({ ok: false, reason: "no_config" });
  }
  if (!cloudState.pollTimer) {
    cloudState.pollTimer = setInterval(quietAutoPushIfDirty, 20000);
  }
  window.addEventListener("online", () => {
    if (!cloudState.sdkLoaded) {
      cloudState.sdkRetryAttempts = 0;
      const latestCfg = resolveEffectiveFirebaseConfig();
      if (latestCfg) initFirebaseSdk(latestCfg);
    } else if (cloudState.fbUser) {
      quietAutoPushIfDirty();
    }
  });
}

window.AuraCloud = {
  open: openCloudModal,
  close: closeCloudModal,
  syncNow: () => performFullCloudSync({ silent: false }),
  getStatus: () => ({ ...cloudState }),
  getFirebaseContext: getFirebaseContextSnapshot,
  waitForInitialSync: () => initialCloudSyncPromise,
  isInitialSyncDone: () => _initialCloudSyncDone,
  onContextChange(fn) {
    if (typeof fn !== "function") return () => {};
    socialListeners.add(fn);
    try { fn(getFirebaseContextSnapshot()); } catch (_) {}
    return () => socialListeners.delete(fn);
  },
};

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", boot);
} else {
  boot();
}
