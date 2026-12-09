/* ============================================================================
 * AURA MUSIC — Firebase Social, Friends, Live Presence & Jam Service
 * ============================================================================
 * Spark Plan (Free) optimized architecture:
 * - Reuses the existing Firebase App + Auth + Firestore instance from firebase_cloud.js
 * - Firestore: users/{uid} (friendCode, displayName, avatar), friendRequests/{from_to},
 *              users/{uid}/friends/{friendUid}
 * - Realtime Database: presence/{uid} (onDisconnect, event-driven nowPlaying ONLY),
 *              jams/{roomCode} (serverTimeOffset zero-drift sync, host failover, queue)
 * - ZERO writes on `timeupdate`, ZERO Base64 images, scoped per-friend presence listeners,
 *   full listener cleanup on logout/unmount/leave.
 * ============================================================================ */

const PRIVATE_SESSION_KEY = "aura_social_private_session_v1";
const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

function sanitizeImageUrl(url) {
  const s = String(url || "").trim();
  if (!s || s.startsWith("data:") || s.startsWith("blob:")) return "";
  if (/["'<>\n\r]/.test(s)) return "";
  if (s.startsWith("https://") || s.startsWith("http://")) {
    return s.slice(0, 512);
  }
  return "";
}

function normalizeCode(raw) {
  let clean = String(raw || "").trim().toUpperCase().replace(/[^A-Z0-9-]/g, "");
  if (!clean) return "";
  if (!clean.startsWith("AURA-")) {
    clean = clean.replace(/^AURA/, "");
    clean = `AURA-${clean.replace(/^-+/, "")}`;
  }
  return clean.slice(0, 12);
}

function generateShortCode(prefix = "AURA") {
  let suffix = "";
  const arr = new Uint8Array(4);
  if (window.crypto && typeof window.crypto.getRandomValues === "function") {
    window.crypto.getRandomValues(arr);
  } else {
    for (let i = 0; i < 4; i++) arr[i] = Math.floor(Math.random() * 256);
  }
  for (let i = 0; i < 4; i++) {
    suffix += CODE_ALPHABET[arr[i] % CODE_ALPHABET.length];
  }
  return `${prefix}-${suffix}`;
}

function getPreferredDisplayName(fbUser) {
  const spUser = window.AuraSpotifyBridge?.getPlaybackInfo?.()?.user || null;
  const raw =
    (fbUser && fbUser.displayName) ||
    (spUser && spUser.display_name) ||
    (fbUser && fbUser.email ? fbUser.email.split("@")[0] : "") ||
    "Aura User";
  return String(raw).trim().slice(0, 64) || "Aura User";
}

function getPreferredAvatarUrl(fbUser) {
  const spUser = window.AuraSpotifyBridge?.getPlaybackInfo?.()?.user || null;
  return sanitizeImageUrl((spUser && spUser.avatar) || (fbUser && fbUser.photoURL) || "");
}

const state = {
  ctx: null, // { sdkLoaded, app, auth, db, rtdb, rtdbReady, rtdbMissingReason, mods, dbMods, user, config }
  uid: "",
  displayName: "",
  avatar: "",
  friendCode: "",
  privateSession: localStorage.getItem(PRIVATE_SESSION_KEY) === "1",

  rtdbConnected: false,
  serverTimeOffset: 0,
  firestorePermissionError: false,
  rtdbPermissionError: false,

  // Firestore synced collections
  friendsMap: new Map(), // friendUid -> { uid, displayName, avatar, friendCode, addedAt }
  incomingRequests: [], // [{ id, fromUid, toUid, fromName, fromAvatar, fromFriendCode, status, createdAt }]

  // RTDB scoped per-friend presence cache
  presenceMap: new Map(), // friendUid -> { online, displayName, avatar, lastSeen, activeJamCode, nowPlaying }

  // Active Jam room (RTDB jams/{code})
  activeJamCode: "",
  jamRoom: null, // normalized { code, hostId, allowGuestControl, createdAt, members: [], state, queue: [] }
  isApplyingJamSync: false,
  lastAppliedStateSig: "",
  lastNowPlayingSig: "",
  lastJamPublishSig: "",
  lastLocalPlaybackSnap: null,

  // Active unsubscribe handles (strictly cleaned on logout / leave / unmount)
  unsubIncomingReqs: null,
  unsubFriendsCol: null,
  unsubRtdbConnected: null,
  unsubServerOffset: null,
  friendPresenceUnsubs: new Map(), // friendUid -> unsubFn
  unsubJamRoom: null,
  activeMemberOnDisconnect: null,
  activePresenceOnDisconnect: null,
};

const changeListeners = new Set();
const remoteSyncListeners = new Set();

function emitChange() {
  const snap = getPublicState();
  for (const fn of changeListeners) {
    try { fn(snap); } catch (_) {}
  }
}

function emitRemoteJamState(room) {
  for (const fn of remoteSyncListeners) {
    try { fn(room); } catch (_) {}
  }
}

function getServerNow() {
  return Date.now() + (Number(state.serverTimeOffset) || 0);
}

function getConnectionBanner() {
  const ctx = state.ctx;
  if (!ctx || !ctx.config) {
    return {
      kind: "no_config",
      title: "Firebase neconfigurat",
      message: "Configurează proiectul Firebase în Cont Cloud pentru Jam & Friend Activity.",
    };
  }
  if (!ctx.user) {
    return {
      kind: "signed_out",
      title: "Autentifică-te în Aura Cloud",
      message: "Conectează-ți contul Google sau Email în butonul Cont Cloud din bara de sus pentru prieteni live și Jam.",
    };
  }
  if (!ctx.rtdbReady) {
    return {
      kind: "missing_database_url",
      title: "Lipsește databaseURL (Realtime Database)",
      message:
        "Activează Realtime Database în Firebase Console (Spark Free) și completează câmpul `databaseURL` în `static/firebase_config.js` (ex: https://aura-music-cloud-5fdff-default-rtdb.europe-west1.firebasedatabase.app).",
    };
  }
  if (state.firestorePermissionError || state.rtdbPermissionError) {
    return {
      kind: "rules_required",
      title: "Publică regulile Social în Firebase",
      message:
        "Copiază regulile din fișierul `firebase-rules-social.txt` în Firebase Console → Firestore Rules și Realtime Database Rules → Publish.",
    };
  }
  return null;
}

function getSortedFriends() {
  const list = [];
  for (const [fUid, fMeta] of state.friendsMap.entries()) {
    const pres = state.presenceMap.get(fUid) || {};
    const online = Boolean(pres.online);
    const activeJamCode = online && pres.activeJamCode ? String(pres.activeJamCode) : "";
    const nowPlaying = online && pres.nowPlaying && pres.nowPlaying.title ? pres.nowPlaying : null;
    const isPlaying = Boolean(nowPlaying && nowPlaying.isPlaying);
    const lastSeen = Number(pres.lastSeen || (nowPlaying && nowPlaying.updatedAt) || 0);
    let rank = 4;
    if (online && activeJamCode) rank = 1;
    else if (online && isPlaying) rank = 2;
    else if (online) rank = 3;
    list.push({
      uid: fUid,
      displayName: pres.displayName || fMeta.displayName || "Prieten Aura",
      avatar: sanitizeImageUrl(pres.avatar || fMeta.avatar || ""),
      friendCode: fMeta.friendCode || "",
      online,
      activeJamCode,
      nowPlaying,
      isPlaying,
      lastSeen,
      rank,
    });
  }
  list.sort((a, b) => {
    if (a.rank !== b.rank) return a.rank - b.rank;
    if (b.lastSeen !== a.lastSeen) return b.lastSeen - a.lastSeen;
    return a.displayName.localeCompare(b.displayName);
  });
  return list;
}

function getPublicState() {
  const signedIn = Boolean(state.ctx && state.ctx.user);
  const rtdbReady = Boolean(state.ctx && state.ctx.rtdbReady);
  return {
    signedIn,
    uid: state.uid,
    displayName: state.displayName,
    avatar: state.avatar,
    friendCode: state.friendCode,
    privateSession: state.privateSession,
    rtdbReady,
    rtdbConnected: state.rtdbConnected,
    connected: signedIn && rtdbReady && state.rtdbConnected,
    statusLabel: !signedIn
      ? "Neautentificat"
      : !rtdbReady
      ? "RTDB neconfigurat"
      : state.rtdbConnected
      ? "Conectat"
      : "Offline",
    banner: getConnectionBanner(),
    friends: getSortedFriends(),
    incomingRequests: [...state.incomingRequests],
    activeJamCode: state.activeJamCode,
    jamRoom: state.jamRoom,
    isApplyingJamSync: state.isApplyingJamSync,
    serverTimeOffset: state.serverTimeOffset,
  };
}

// ============================================================================
// CLEANUP HELPERS (ZERO LEAKED LISTENERS / ECO RAM FRIENDLY)
// ============================================================================
function detachFriendPresenceListeners() {
  for (const unsub of state.friendPresenceUnsubs.values()) {
    try { unsub(); } catch (_) {}
  }
  state.friendPresenceUnsubs.clear();
  state.presenceMap.clear();
}

function detachJamListener({ cancelOnDisconnect = true } = {}) {
  if (typeof state.unsubJamRoom === "function") {
    try { state.unsubJamRoom(); } catch (_) {}
    state.unsubJamRoom = null;
  }
  if (state.activeMemberOnDisconnect) {
    if (cancelOnDisconnect) {
      try { state.activeMemberOnDisconnect.cancel(); } catch (_) {}
    }
    state.activeMemberOnDisconnect = null;
  }
  state.activeJamCode = "";
  state.jamRoom = null;
  state.lastAppliedStateSig = "";
  state.lastJamPublishSig = "";
}

function teardownAllListeners({ markOffline = false, cancelOnDisconnect = true } = {}) {
  const prevCtx = state.ctx;
  const prevUid = state.uid;
  const prevJamCode = state.activeJamCode;

  if (markOffline && prevCtx && prevCtx.rtdb && prevCtx.dbMods && prevUid) {
    const { ref, update, remove, serverTimestamp } = prevCtx.dbMods;
    try {
      if (prevJamCode) {
        remove(ref(prevCtx.rtdb, `jams/${prevJamCode}/members/${prevUid}`)).catch(() => {});
      }
      update(ref(prevCtx.rtdb, `presence/${prevUid}`), {
        online: false,
        lastSeen: serverTimestamp(),
        activeJamCode: null,
        nowPlaying: null,
      }).catch(() => {});
    } catch (_) {}
  }

  detachJamListener({ cancelOnDisconnect });
  detachFriendPresenceListeners();

  if (typeof state.unsubIncomingReqs === "function") {
    try { state.unsubIncomingReqs(); } catch (_) {}
    state.unsubIncomingReqs = null;
  }
  if (typeof state.unsubFriendsCol === "function") {
    try { state.unsubFriendsCol(); } catch (_) {}
    state.unsubFriendsCol = null;
  }
  if (typeof state.unsubRtdbConnected === "function") {
    try { state.unsubRtdbConnected(); } catch (_) {}
    state.unsubRtdbConnected = null;
  }
  if (typeof state.unsubServerOffset === "function") {
    try { state.unsubServerOffset(); } catch (_) {}
    state.unsubServerOffset = null;
  }
  if (state.activePresenceOnDisconnect) {
    if (cancelOnDisconnect) {
      try { state.activePresenceOnDisconnect.cancel(); } catch (_) {}
    }
    state.activePresenceOnDisconnect = null;
  }

  state.rtdbConnected = false;
  state.friendsMap.clear();
  state.incomingRequests = [];
  state.friendCode = "";
  state.uid = "";
  state.lastNowPlayingSig = "";
  state.firestorePermissionError = false;
  state.rtdbPermissionError = false;
}

// ============================================================================
// FAZA 2 — FIRESTORE SOCIAL PROFILE & FRIENDS SYSTEM
// ============================================================================
async function ensureUserSocialProfile() {
  const ctx = state.ctx;
  if (!ctx || !ctx.db || !ctx.mods || !ctx.user) return "";
  const { doc, getDoc, setDoc, collection, query, where, limit, getDocs, serverTimestamp } = ctx.mods;
  const uid = ctx.user.uid;
  const userRef = doc(ctx.db, "users", uid);

  state.displayName = getPreferredDisplayName(ctx.user);
  state.avatar = getPreferredAvatarUrl(ctx.user);

  try {
    const snap = await getDoc(userRef);
    let existingCode = snap.exists() ? String(snap.data()?.friendCode || "").trim().toUpperCase() : "";
    let existingCreatedAt = snap.exists() ? snap.data()?.createdAt : null;

    if (!existingCode || !/^AURA-[A-Z0-9]{4,8}$/.test(existingCode)) {
      // Generate unique short friendCode once
      for (let attempt = 0; attempt < 6; attempt++) {
        const candidate = generateShortCode("AURA");
        try {
          const dupQ = query(collection(ctx.db, "users"), where("friendCode", "==", candidate), limit(1));
          const dupSnap = await getDocs(dupQ);
          if (dupSnap.empty) {
            existingCode = candidate;
            break;
          }
        } catch (_) {
          existingCode = candidate;
          break;
        }
      }
      if (!existingCode) existingCode = generateShortCode("AURA");
    }

    state.friendCode = existingCode;

    // Minimal public social fields merged non-destructively into users/{uid}
    const patch = {
      uid,
      displayName: state.displayName,
      avatar: state.avatar,
      friendCode: existingCode,
      updatedAt: serverTimestamp(),
    };
    if (!existingCreatedAt) {
      patch.createdAt = serverTimestamp();
    }
    await setDoc(userRef, patch, { merge: true });
    state.firestorePermissionError = false;
  } catch (err) {
    const code = String(err?.code || "");
    if (code.includes("permission-denied")) {
      state.firestorePermissionError = true;
    }
  }
  emitChange();
  return state.friendCode;
}

function attachFirestoreFriendListeners() {
  const ctx = state.ctx;
  if (!ctx || !ctx.db || !ctx.mods || !ctx.user) return;
  const { collection, query, where, onSnapshot } = ctx.mods;
  const uid = ctx.user.uid;

  // 1) Incoming pending friend requests (single-field query on toUid -> zero composite index required!)
  if (typeof state.unsubIncomingReqs === "function") {
    try { state.unsubIncomingReqs(); } catch (_) {}
  }
  const reqQ = query(
    collection(ctx.db, "friendRequests"),
    where("toUid", "==", uid)
  );
  state.unsubIncomingReqs = onSnapshot(
    reqQ,
    (snap) => {
      const reqs = [];
      snap.forEach((d) => {
        const data = d.data() || {};
        if (String(data.status || "pending") !== "pending") return;
        reqs.push({
          id: d.id,
          fromUid: String(data.fromUid || ""),
          toUid: String(data.toUid || ""),
          fromName: String(data.fromName || "Utilizator Aura"),
          fromAvatar: sanitizeImageUrl(data.fromAvatar || ""),
          fromFriendCode: String(data.fromFriendCode || ""),
          status: "pending",
          createdAt: data.createdAt || null,
        });
      });
      state.incomingRequests = reqs;
      state.firestorePermissionError = false;
      emitChange();
    },
    (err) => {
      if (String(err?.code || "").includes("permission-denied")) {
        state.firestorePermissionError = true;
        emitChange();
      }
    }
  );

  // 2) Accepted friends subcollection: users/{uid}/friends/{friendUid}
  if (typeof state.unsubFriendsCol === "function") {
    try { state.unsubFriendsCol(); } catch (_) {}
  }
  const friendsRef = collection(ctx.db, "users", uid, "friends");
  state.unsubFriendsCol = onSnapshot(
    friendsRef,
    (snap) => {
      const nextMap = new Map();
      snap.forEach((d) => {
        const data = d.data() || {};
        const fUid = String(data.uid || d.id || "");
        if (!fUid || fUid === uid) return;
        nextMap.set(fUid, {
          uid: fUid,
          displayName: String(data.displayName || "Prieten Aura"),
          avatar: sanitizeImageUrl(data.avatar || ""),
          friendCode: String(data.friendCode || ""),
          addedAt: data.addedAt || null,
        });
      });
      state.friendsMap = nextMap;
      state.firestorePermissionError = false;
      reconcileFriendPresenceListeners();
      emitChange();
    },
    (err) => {
      if (String(err?.code || "").includes("permission-denied")) {
        state.firestorePermissionError = true;
        emitChange();
      }
    }
  );
}

async function sendFriendRequestByCode(rawCode) {
  const ctx = state.ctx;
  if (!ctx || !ctx.db || !ctx.mods || !ctx.user) {
    throw new Error("Autentifică-te mai întâi în Aura Cloud pentru a adăuga prieteni.");
  }
  const code = normalizeCode(rawCode);
  if (!code || code.length < 7) {
    throw new Error("Introdu un cod de prieten valid (ex: AURA-7X9K).");
  }
  if (state.friendCode && code === state.friendCode) {
    throw new Error("Acesta este propriul tău cod de prieten!");
  }

  const { collection, query, where, limit, getDocs, doc, getDoc, setDoc, serverTimestamp } = ctx.mods;
  const q = query(collection(ctx.db, "users"), where("friendCode", "==", code), limit(1));
  const snap = await getDocs(q);
  if (snap.empty) {
    throw new Error(`Nu a fost găsit niciun utilizator cu codul ${code}.`);
  }

  const targetDoc = snap.docs[0];
  const target = targetDoc.data() || {};
  const toUid = String(target.uid || targetDoc.id);
  const fromUid = ctx.user.uid;

  if (toUid === fromUid) {
    throw new Error("Nu îți poți trimite cerere de prietenie ție însuți.");
  }
  if (state.friendsMap.has(toUid)) {
    throw new Error(`${target.displayName || code} este deja în lista ta de prieteni!`);
  }

  // Check if there is already a pending reverse request (${toUid}_${fromUid}) -> accept directly instead of duplicating
  const reverseReqId = `${toUid}_${fromUid}`;
  const localIncoming = state.incomingRequests.find((r) => r.fromUid === toUid && r.status === "pending");
  if (localIncoming) {
    await acceptFriendRequest(localIncoming);
    return {
      ok: true,
      autoAccepted: true,
      targetName: String(target.displayName || localIncoming.fromName || code),
      toUid,
    };
  }
  try {
    const revSnap = await getDoc(doc(ctx.db, "friendRequests", reverseReqId));
    if (revSnap.exists()) {
      const revData = revSnap.data() || {};
      if (String(revData.status || "") === "pending") {
        await acceptFriendRequest({
          id: reverseReqId,
          fromUid: toUid,
          toUid: fromUid,
          fromName: String(revData.fromName || target.displayName || "Prieten Aura"),
          fromAvatar: sanitizeImageUrl(revData.fromAvatar || target.avatar || ""),
          fromFriendCode: String(revData.fromFriendCode || target.friendCode || code),
        });
        return {
          ok: true,
          autoAccepted: true,
          targetName: String(target.displayName || revData.fromName || code),
          toUid,
        };
      }
    }
  } catch (_) {}

  const reqId = `${fromUid}_${toUid}`;
  await setDoc(doc(ctx.db, "friendRequests", reqId), {
    fromUid,
    toUid,
    fromName: state.displayName || getPreferredDisplayName(ctx.user),
    fromAvatar: state.avatar || getPreferredAvatarUrl(ctx.user),
    fromFriendCode: state.friendCode || "",
    status: "pending",
    createdAt: serverTimestamp(),
  });
  return {
    ok: true,
    targetName: String(target.displayName || code),
    toUid,
  };
}

async function acceptFriendRequest(reqObj) {
  const ctx = state.ctx;
  if (!ctx || !ctx.db || !ctx.mods || !ctx.user || !reqObj || !reqObj.fromUid) {
    throw new Error("Cerere invalidă.");
  }
  const { doc, writeBatch, serverTimestamp } = ctx.mods;
  const myUid = ctx.user.uid;
  const friendUid = reqObj.fromUid;
  const reqId = reqObj.id || `${friendUid}_${myUid}`;
  const ts = serverTimestamp();

  const batch = writeBatch(ctx.db);
  // Bidirectional friendship creation
  batch.set(
    doc(ctx.db, "users", myUid, "friends", friendUid),
    {
      uid: friendUid,
      displayName: reqObj.fromName || "Prieten Aura",
      avatar: sanitizeImageUrl(reqObj.fromAvatar || ""),
      friendCode: reqObj.fromFriendCode || "",
      addedAt: ts,
    },
    { merge: true }
  );
  batch.set(
    doc(ctx.db, "users", friendUid, "friends", myUid),
    {
      uid: myUid,
      displayName: state.displayName || getPreferredDisplayName(ctx.user),
      avatar: state.avatar || getPreferredAvatarUrl(ctx.user),
      friendCode: state.friendCode || "",
      addedAt: ts,
    },
    { merge: true }
  );
  batch.update(doc(ctx.db, "friendRequests", reqId), {
    status: "accepted",
    respondedAt: ts,
  });
  await batch.commit();
  return { ok: true };
}

async function declineFriendRequest(reqObj) {
  const ctx = state.ctx;
  if (!ctx || !ctx.db || !ctx.mods || !ctx.user || !reqObj) return { ok: false };
  const { doc, updateDoc, serverTimestamp } = ctx.mods;
  const reqId = reqObj.id || `${reqObj.fromUid}_${ctx.user.uid}`;
  await updateDoc(doc(ctx.db, "friendRequests", reqId), {
    status: "declined",
    respondedAt: serverTimestamp(),
  });
  return { ok: true };
}

async function removeFriend(friendUid) {
  const ctx = state.ctx;
  if (!ctx || !ctx.db || !ctx.mods || !ctx.user || !friendUid) return { ok: false };
  const { doc, writeBatch } = ctx.mods;
  const myUid = ctx.user.uid;
  const batch = writeBatch(ctx.db);
  batch.delete(doc(ctx.db, "users", myUid, "friends", friendUid));
  batch.delete(doc(ctx.db, "users", friendUid, "friends", myUid));
  await batch.commit();
  return { ok: true };
}

// ============================================================================
// FAZA 3 — RTDB PRESENCE & SCOPED PER-FRIEND ACTIVITY
// ============================================================================
function attachRtdbCoreListeners() {
  const ctx = state.ctx;
  if (!ctx || !ctx.rtdb || !ctx.dbMods || !ctx.user) return;
  const { ref, get, set, onValue, onDisconnect, update, serverTimestamp } = ctx.dbMods;
  const uid = ctx.user.uid;

  // 1) Server clock offset for zero-drift Jam playback sync across PCs
  if (typeof state.unsubServerOffset === "function") {
    try { state.unsubServerOffset(); } catch (_) {}
  }
  state.unsubServerOffset = onValue(ref(ctx.rtdb, ".info/serverTimeOffset"), (snap) => {
    state.serverTimeOffset = Number(snap.val() || 0);
  });

  // 2) Connection state + automatic onDisconnect() presence registration
  if (typeof state.unsubRtdbConnected === "function") {
    try { state.unsubRtdbConnected(); } catch (_) {}
  }
  const presenceRef = ref(ctx.rtdb, `presence/${uid}`);
  state.unsubRtdbConnected = onValue(ref(ctx.rtdb, ".info/connected"), async (snap) => {
    const isConn = Boolean(snap.val());
    state.rtdbConnected = isConn;
    if (isConn) {
      try {
        // Step A: Write online presence node first so presence/{uid} exists cleanly
        const payload = {
          online: true,
          displayName: state.displayName || getPreferredDisplayName(ctx.user),
          avatar: state.avatar || getPreferredAvatarUrl(ctx.user),
          lastSeen: serverTimestamp(),
          activeJamCode: state.activeJamCode || null,
        };
        if (state.privateSession) {
          payload.nowPlaying = null;
        }
        await update(presenceRef, payload);

        // Step B: Register onDisconnect() so crash/disconnect always marks user offline!
        const od = onDisconnect(presenceRef);
        state.activePresenceOnDisconnect = od;
        await od.update({
          online: false,
          lastSeen: serverTimestamp(),
          activeJamCode: null,
        });
        state.rtdbPermissionError = false;

        // Step C: Re-arm Jam membership + onDisconnect if currently in an active Jam room
        const activeCode = state.activeJamCode;
        if (activeCode) {
          try {
            const jamSnap = await get(ref(ctx.rtdb, `jams/${activeCode}`));
            if (state.activeJamCode === activeCode && jamSnap.exists()) {
              const memberRef = ref(ctx.rtdb, `jams/${activeCode}/members/${uid}`);
              const odMember = onDisconnect(memberRef);
              state.activeMemberOnDisconnect = odMember;
              await odMember.remove();
              const prevMe = state.jamRoom?.members?.find((m) => m.uid === uid);
              await set(memberRef, {
                uid,
                name: state.displayName || getPreferredDisplayName(ctx.user),
                avatar: state.avatar || getPreferredAvatarUrl(ctx.user),
                joinedAt: (prevMe && prevMe.joinedAt) || serverTimestamp(),
              });
            }
          } catch (_) {}
        }

        // Re-push current nowPlaying once on (re)connect (if not private)
        if (!state.privateSession && state.lastLocalPlaybackSnap) {
          await publishNowPlaying(state.lastLocalPlaybackSnap, { force: true });
        }
      } catch (err) {
        if (String(err?.code || err?.message || "").toLowerCase().includes("permission")) {
          state.rtdbPermissionError = true;
        }
      }
    }
    emitChange();
  });

  reconcileFriendPresenceListeners();
}

function reconcileFriendPresenceListeners() {
  const ctx = state.ctx;
  if (!ctx || !ctx.rtdb || !ctx.dbMods || !ctx.user) {
    detachFriendPresenceListeners();
    return;
  }
  const { ref, onValue } = ctx.dbMods;
  const acceptedUids = new Set(state.friendsMap.keys());

  // Unsubscribe removed friends immediately
  for (const [fUid, unsub] of state.friendPresenceUnsubs.entries()) {
    if (!acceptedUids.has(fUid)) {
      try { unsub(); } catch (_) {}
      state.friendPresenceUnsubs.delete(fUid);
      state.presenceMap.delete(fUid);
    }
  }

  // Subscribe ONLY to individual presence/{friendUid} nodes (NEVER whole /presence!)
  for (const fUid of acceptedUids) {
    if (state.friendPresenceUnsubs.has(fUid)) continue;
    const fRef = ref(ctx.rtdb, `presence/${fUid}`);
    const unsub = onValue(
      fRef,
      (snap) => {
        const val = snap.val();
        if (val && typeof val === "object") {
          state.presenceMap.set(fUid, val);
        } else {
          state.presenceMap.delete(fUid);
        }
        emitChange();
      },
      (err) => {
        if (String(err?.code || err?.message || "").toLowerCase().includes("permission")) {
          state.rtdbPermissionError = true;
          emitChange();
        }
      }
    );
    state.friendPresenceUnsubs.set(fUid, unsub);
  }
}

function buildCompactTrack(tr, durationMsOverride = 0) {
  if (!tr || (!tr.id && !tr.uri && !tr.title)) return null;
  const durMs = Math.max(
    0,
    Math.round(Number(durationMsOverride || tr.durationMs || (tr.duration ? tr.duration * 1000 : 0) || 0))
  );
  return {
    trackId: String(tr.id || tr.trackId || ""),
    uri: String(tr.uri || (tr.id ? `spotify:track:${tr.id}` : "")),
    title: String(tr.title || "Track").slice(0, 140),
    artist: String(tr.artist || "").slice(0, 140),
    album: String(tr.album || "").slice(0, 140),
    cover: sanitizeImageUrl(tr.cover || tr.thumbnail || tr.cover_small || ""),
    durationMs: durMs,
  };
}

async function publishNowPlaying(snap, { force = false } = {}) {
  state.lastLocalPlaybackSnap = snap || null;
  const ctx = state.ctx;
  if (!ctx || !ctx.rtdb || !ctx.dbMods || !ctx.user || !state.rtdbConnected) return;
  const { ref, set, serverTimestamp } = ctx.dbMods;
  const npRef = ref(ctx.rtdb, `presence/${ctx.user.uid}/nowPlaying`);

  if (state.privateSession) {
    if (state.lastNowPlayingSig !== "PRIVATE") {
      state.lastNowPlayingSig = "PRIVATE";
      try { await set(npRef, null); } catch (_) {}
    }
    return;
  }

  const compact = snap && snap.track ? buildCompactTrack(snap.track, snap.durationMs) : null;
  const isPlaying = Boolean(snap && snap.isPlaying);
  const playlistName = String((snap && snap.playlistName) || "").slice(0, 100);

  if (!compact) {
    if (force && state.lastNowPlayingSig !== "NONE") {
      state.lastNowPlayingSig = "NONE";
      try { await set(npRef, null); } catch (_) {}
    }
    return;
  }

  // Strictly event-driven deduplication: ONLY write when trackId, play/pause or playlist changes!
  const sig = `${compact.trackId || compact.uri}|${isPlaying ? 1 : 0}|${playlistName}`;
  if (!force && sig === state.lastNowPlayingSig) return;
  state.lastNowPlayingSig = sig;

  try {
    await set(npRef, {
      trackId: compact.trackId,
      uri: compact.uri,
      title: compact.title,
      artist: compact.artist,
      album: compact.album,
      cover: compact.cover,
      isPlaying,
      playlistName,
      updatedAt: serverTimestamp(),
    });
  } catch (_) {}
}

async function setPrivateSession(enabled) {
  state.privateSession = Boolean(enabled);
  try { localStorage.setItem(PRIVATE_SESSION_KEY, state.privateSession ? "1" : "0"); } catch (_) {}
  emitChange();

  const ctx = state.ctx;
  if (ctx && ctx.rtdb && ctx.dbMods && ctx.user && state.rtdbConnected) {
    if (state.privateSession) {
      state.lastNowPlayingSig = "PRIVATE";
      try {
        await ctx.dbMods.set(ctx.dbMods.ref(ctx.rtdb, `presence/${ctx.user.uid}/nowPlaying`), null);
      } catch (_) {}
    } else {
      state.lastNowPlayingSig = "";
      if (state.lastLocalPlaybackSnap) {
        await publishNowPlaying(state.lastLocalPlaybackSnap, { force: true });
      }
    }
  }
}

// ============================================================================
// FAZA 4 — RTDB JAM SESSION LIVE (jams/{roomCode})
// ============================================================================
function normalizeJamRoomSnapshot(code, raw) {
  if (!raw || typeof raw !== "object") return null;
  const hostId = String(raw.hostId || "");
  const membersObj = raw.members && typeof raw.members === "object" ? raw.members : {};
  const members = Object.entries(membersObj)
    .map(([k, v]) => {
      const m = v && typeof v === "object" ? v : {};
      const mUid = String(m.uid || k);
      return {
        uid: mUid,
        name: String(m.name || "Participant"),
        avatar: sanitizeImageUrl(m.avatar || ""),
        joinedAt: Number(m.joinedAt || 0),
        isHost: mUid === hostId,
      };
    })
    .sort((a, b) => {
      if (a.isHost !== b.isHost) return a.isHost ? -1 : 1;
      if (a.joinedAt !== b.joinedAt) return a.joinedAt - b.joinedAt;
      return a.uid.localeCompare(b.uid);
    });

  const queueObj = raw.queue && typeof raw.queue === "object" ? raw.queue : {};
  const queue = Object.entries(queueObj)
    .map(([key, v]) => {
      const q = v && typeof v === "object" ? v : {};
      return {
        key,
        trackId: String(q.trackId || ""),
        uri: String(q.uri || (q.trackId ? `spotify:track:${q.trackId}` : "")),
        title: String(q.title || "Track"),
        artist: String(q.artist || ""),
        album: String(q.album || ""),
        cover: sanitizeImageUrl(q.cover || ""),
        durationMs: Number(q.durationMs || 0),
        addedByUid: String(q.addedByUid || ""),
        addedByName: String(q.addedByName || "Prieten"),
        addedAt: Number(q.addedAt || 0),
      };
    })
    .sort((a, b) => a.addedAt - b.addedAt || a.key.localeCompare(b.key));

  return {
    code,
    hostId,
    allowGuestControl: raw.allowGuestControl !== false,
    createdAt: Number(raw.createdAt || 0),
    members,
    state: raw.state && typeof raw.state === "object" ? raw.state : null,
    queue,
  };
}

function subscribeToJamRoom(code) {
  const ctx = state.ctx;
  if (!ctx || !ctx.rtdb || !ctx.dbMods || !ctx.user) return;
  const { ref, onValue, update, remove } = ctx.dbMods;
  const myUid = ctx.user.uid;

  if (typeof state.unsubJamRoom === "function") {
    try { state.unsubJamRoom(); } catch (_) {}
    state.unsubJamRoom = null;
  }

  state.activeJamCode = code;
  const roomRef = ref(ctx.rtdb, `jams/${code}`);

  state.unsubJamRoom = onValue(
    roomRef,
    async (snap) => {
      if (state.activeJamCode !== code) return;
      const raw = snap.val();
      if (!raw) {
        // Room was deleted / closed
        detachJamListener();
        try {
          await update(ref(ctx.rtdb, `presence/${myUid}`), { activeJamCode: null });
        } catch (_) {}
        emitChange();
        return;
      }

      const room = normalizeJamRoomSnapshot(code, raw);
      if (!room || !room.members.length) {
        // Clean up empty room
        remove(roomRef).catch(() => {});
        detachJamListener();
        emitChange();
        return;
      }

      // Automatic Host transfer if previous Host left or disconnected!
      const hostStillPresent = room.members.some((m) => m.uid === room.hostId);
      if (!hostStillPresent) {
        const sortedByJoin = [...room.members].sort((a, b) => a.joinedAt - b.joinedAt || a.uid.localeCompare(b.uid));
        if (sortedByJoin[0] && sortedByJoin[0].uid === myUid) {
          room.hostId = myUid;
          update(roomRef, { hostId: myUid }).catch(() => {});
        }
      }

      state.jamRoom = room;
      emitChange();

      // Apply remote playback state (ignore own writes!)
      const st = room.state;
      if (st && st.updatedBy && st.updatedBy !== myUid) {
        const sig = `${st.trackId || st.uri || ""}|${st.isPlaying ? 1 : 0}|${st.startedAtServerMs || 0}|${st.positionMs || 0}|${st.updatedAt || 0}|${st.updatedBy}`;
        if (sig !== state.lastAppliedStateSig) {
          state.lastAppliedStateSig = sig;
          emitRemoteJamState(room);
        }
      }
    },
    (err) => {
      if (String(err?.code || err?.message || "").toLowerCase().includes("permission")) {
        state.rtdbPermissionError = true;
        emitChange();
      }
    }
  );
}

async function createJam(initialPlayback = null) {
  const ctx = state.ctx;
  if (!ctx || !ctx.user) throw new Error("Autentifică-te în Aura Cloud pentru a porni un Jam.");
  if (!ctx.rtdb || !ctx.dbMods) throw new Error("Configurează databaseURL pentru Firebase Realtime Database.");

  if (state.activeJamCode) {
    await leaveJam();
  }

  const { ref, get, set, update, onDisconnect, serverTimestamp } = ctx.dbMods;
  const uid = ctx.user.uid;

  let code = "";
  for (let i = 0; i < 6; i++) {
    const cand = generateShortCode("AURA");
    const existing = await get(ref(ctx.rtdb, `jams/${cand}`));
    if (!existing.exists()) {
      code = cand;
      break;
    }
  }
  if (!code) code = generateShortCode("AURA");

  const compact = initialPlayback && initialPlayback.track ? buildCompactTrack(initialPlayback.track, initialPlayback.durationMs) : null;
  const posMs = Math.max(0, Math.round(Number(initialPlayback?.positionMs || 0)));
  const isPlaying = Boolean(initialPlayback && initialPlayback.isPlaying);
  const nowSrv = getServerNow();

  const initialRoom = {
    hostId: uid,
    createdAt: serverTimestamp(),
    allowGuestControl: true,
    members: {
      [uid]: {
        uid,
        name: state.displayName || getPreferredDisplayName(ctx.user),
        avatar: state.avatar || getPreferredAvatarUrl(ctx.user),
        joinedAt: serverTimestamp(),
      },
    },
    state: compact
      ? {
          trackId: compact.trackId,
          uri: compact.uri,
          title: compact.title,
          artist: compact.artist,
          album: compact.album,
          cover: compact.cover,
          durationMs: compact.durationMs,
          isPlaying,
          positionMs: posMs,
          startedAtServerMs: Math.round(nowSrv - posMs),
          updatedBy: uid,
          updatedAt: serverTimestamp(),
        }
      : null,
  };

  const roomRef = ref(ctx.rtdb, `jams/${code}`);
  const memberRef = ref(ctx.rtdb, `jams/${code}/members/${uid}`);

  const odMember = onDisconnect(memberRef);
  state.activeMemberOnDisconnect = odMember;
  await odMember.remove();

  try {
    await set(roomRef, initialRoom);
  } catch (err) {
    try { await odMember.cancel(); } catch (_) {}
    if (state.activeMemberOnDisconnect === odMember) {
      state.activeMemberOnDisconnect = null;
    }
    throw err;
  }

  await update(ref(ctx.rtdb, `presence/${uid}`), {
    activeJamCode: code,
    lastSeen: serverTimestamp(),
  }).catch(() => {});

  subscribeToJamRoom(code);
  return { ok: true, code };
}

async function joinJam(rawCode) {
  const ctx = state.ctx;
  if (!ctx || !ctx.user) throw new Error("Autentifică-te în Aura Cloud pentru a intra într-un Jam.");
  if (!ctx.rtdb || !ctx.dbMods) throw new Error("Configurează databaseURL pentru Firebase Realtime Database.");

  const code = normalizeCode(rawCode);
  if (!code || code.length < 7) throw new Error("Introdu un cod Jam valid (ex: AURA-4821).");
  if (state.activeJamCode === code && state.jamRoom) return { ok: true, code };

  if (state.activeJamCode) {
    await leaveJam();
  }

  const { ref, get, set, update, onDisconnect, serverTimestamp } = ctx.dbMods;
  const uid = ctx.user.uid;
  const roomRef = ref(ctx.rtdb, `jams/${code}`);
  const snap = await get(roomRef);
  if (!snap.exists()) {
    throw new Error(`Camera Jam ${code} nu există sau s-a închis deja.`);
  }

  const memberRef = ref(ctx.rtdb, `jams/${code}/members/${uid}`);
  const odMember = onDisconnect(memberRef);
  state.activeMemberOnDisconnect = odMember;
  await odMember.remove();

  await set(memberRef, {
    uid,
    name: state.displayName || getPreferredDisplayName(ctx.user),
    avatar: state.avatar || getPreferredAvatarUrl(ctx.user),
    joinedAt: serverTimestamp(),
  });

  await update(ref(ctx.rtdb, `presence/${uid}`), {
    activeJamCode: code,
    lastSeen: serverTimestamp(),
  }).catch(() => {});

  state.lastAppliedStateSig = "";
  subscribeToJamRoom(code);
  return { ok: true, code };
}

async function leaveJam() {
  const ctx = state.ctx;
  const code = state.activeJamCode;
  const room = state.jamRoom;
  if (!code) return { ok: true };

  detachJamListener();

  if (ctx && ctx.rtdb && ctx.dbMods && ctx.user) {
    const { ref, get, remove, update, serverTimestamp } = ctx.dbMods;
    const uid = ctx.user.uid;
    try {
      await remove(ref(ctx.rtdb, `jams/${code}/members/${uid}`));
      // Check remaining members: transfer Host or delete empty room!
      const remSnap = await get(ref(ctx.rtdb, `jams/${code}/members`));
      const remVal = remSnap.val();
      const remEntries = remVal && typeof remVal === "object" ? Object.entries(remVal) : [];
      if (!remEntries.length) {
        await remove(ref(ctx.rtdb, `jams/${code}`));
      } else if (room && room.hostId === uid) {
        const sorted = remEntries
          .map(([k, v]) => ({ uid: String((v && v.uid) || k), joinedAt: Number((v && v.joinedAt) || 0) }))
          .sort((a, b) => a.joinedAt - b.joinedAt || a.uid.localeCompare(b.uid));
        if (sorted[0]) {
          await update(ref(ctx.rtdb, `jams/${code}`), { hostId: sorted[0].uid });
        }
      }
      await update(ref(ctx.rtdb, `presence/${uid}`), {
        activeJamCode: null,
        lastSeen: serverTimestamp(),
      }).catch(() => {});
    } catch (_) {}
  }

  emitChange();
  return { ok: true };
}

async function setAllowGuestControl(allow) {
  const ctx = state.ctx;
  const code = state.activeJamCode;
  if (!ctx || !ctx.rtdb || !ctx.dbMods || !ctx.user || !code || !state.jamRoom) return false;
  if (state.jamRoom.hostId !== ctx.user.uid) return false;
  await ctx.dbMods.update(ctx.dbMods.ref(ctx.rtdb, `jams/${code}`), {
    allowGuestControl: Boolean(allow),
  });
  return true;
}

async function publishJamPlaybackState(snap, reason = "manual") {
  const ctx = state.ctx;
  const code = state.activeJamCode;
  const room = state.jamRoom;
  if (!ctx || !ctx.rtdb || !ctx.dbMods || !ctx.user || !code || !room) return false;
  if (state.isApplyingJamSync) return false;

  const myUid = ctx.user.uid;
  const isHost = room.hostId === myUid;
  if (!isHost && !room.allowGuestControl) return false;

  const compact = snap && snap.track ? buildCompactTrack(snap.track, snap.durationMs) : null;
  if (!compact) return false;

  const posMs = Math.max(0, Math.round(Number(snap.positionMs || 0)));
  const isPlaying = Boolean(snap.isPlaying);
  const startedAtServerMs = Math.round(getServerNow() - posMs);

  // Deduplicate rapid identical events (unless explicit manual seek or manual sync)
  const sig = `${compact.trackId || compact.uri}|${isPlaying ? 1 : 0}|${reason === "manual_seek" || reason === "manual_sync" ? posMs : Math.round(posMs / 2500)}`;
  if (reason !== "manual_seek" && reason !== "manual_sync" && sig === state.lastJamPublishSig) {
    return false;
  }
  state.lastJamPublishSig = sig;

  const { ref, set, serverTimestamp } = ctx.dbMods;
  try {
    await set(ref(ctx.rtdb, `jams/${code}/state`), {
      trackId: compact.trackId,
      uri: compact.uri,
      title: compact.title,
      artist: compact.artist,
      album: compact.album,
      cover: compact.cover,
      durationMs: compact.durationMs,
      isPlaying,
      positionMs: posMs,
      startedAtServerMs,
      updatedBy: myUid,
      updatedAt: serverTimestamp(),
    });
    return true;
  } catch (_) {
    return false;
  }
}

async function addToJamQueue(track) {
  const ctx = state.ctx;
  const code = state.activeJamCode;
  if (!ctx || !ctx.rtdb || !ctx.dbMods || !ctx.user || !code) return false;
  const compact = buildCompactTrack(track);
  if (!compact || !compact.uri) return false;

  const { ref, push, set, serverTimestamp } = ctx.dbMods;
  const newRef = push(ref(ctx.rtdb, `jams/${code}/queue`));
  await set(newRef, {
    ...compact,
    addedByUid: ctx.user.uid,
    addedByName: state.displayName || getPreferredDisplayName(ctx.user),
    addedAt: serverTimestamp(),
  });
  return true;
}

async function playJamQueueItem(item) {
  const ctx = state.ctx;
  const code = state.activeJamCode;
  const room = state.jamRoom;
  if (!ctx || !ctx.rtdb || !ctx.dbMods || !ctx.user || !code || !room || !item) return false;
  const isHost = room.hostId === ctx.user.uid;
  if (!isHost && !room.allowGuestControl) return false;

  const { ref, remove } = ctx.dbMods;
  if (item.key) {
    await remove(ref(ctx.rtdb, `jams/${code}/queue/${item.key}`)).catch(() => {});
  }
  await publishJamPlaybackState(
    {
      track: item,
      durationMs: item.durationMs || 0,
      isPlaying: true,
      positionMs: 0,
    },
    "manual_sync"
  );
  return true;
}

async function removeJamQueueItem(queueKey) {
  const ctx = state.ctx;
  const code = state.activeJamCode;
  if (!ctx || !ctx.rtdb || !ctx.dbMods || !ctx.user || !code || !queueKey) return false;
  await ctx.dbMods.remove(ctx.dbMods.ref(ctx.rtdb, `jams/${code}/queue/${queueKey}`));
  return true;
}

async function hostPopNextQueueItem() {
  const ctx = state.ctx;
  const code = state.activeJamCode;
  const room = state.jamRoom;
  if (!ctx || !ctx.rtdb || !ctx.dbMods || !ctx.user || !code || !room) return null;
  if (room.hostId !== ctx.user.uid) return null;
  if (!room.queue || !room.queue.length) return null;

  const nextItem = room.queue[0];
  await ctx.dbMods.remove(ctx.dbMods.ref(ctx.rtdb, `jams/${code}/queue/${nextItem.key}`)).catch(() => {});
  await publishJamPlaybackState(
    {
      track: nextItem,
      durationMs: nextItem.durationMs || 0,
      isPlaying: true,
      positionMs: 0,
    },
    "manual_sync"
  );
  return nextItem;
}

function setApplyingJamSync(val) {
  state.isApplyingJamSync = Boolean(val);
}

// ============================================================================
// CONTEXT BINDING (REUSES FIREBASE INSTANCE FROM firebase_cloud.js)
// ============================================================================
async function handleFirebaseContext(ctx) {
  const prevUid = state.uid;
  const nextUid = ctx && ctx.user ? ctx.user.uid : "";
  const prevRtdbReady = Boolean(state.ctx && state.ctx.rtdbReady);
  const nextRtdbReady = Boolean(ctx && ctx.rtdbReady);

  state.ctx = ctx || null;

  if (!nextUid) {
    if (prevUid) {
      teardownAllListeners({ markOffline: true });
    }
    emitChange();
    return;
  }

  // User changed or logged in
  if (nextUid !== prevUid) {
    if (prevUid) {
      teardownAllListeners({ markOffline: true });
    }
    state.uid = nextUid;
    state.displayName = getPreferredDisplayName(ctx.user);
    state.avatar = getPreferredAvatarUrl(ctx.user);
    await ensureUserSocialProfile();
    attachFirestoreFriendListeners();
    if (nextRtdbReady) {
      attachRtdbCoreListeners();
    }
    emitChange();
    return;
  }

  // Same user, RTDB just became ready (e.g. config updated)
  if (nextRtdbReady && !prevRtdbReady) {
    attachRtdbCoreListeners();
  }
  emitChange();
}

function bootSocialService() {
  if (window.AuraCloud && typeof window.AuraCloud.onContextChange === "function") {
    window.AuraCloud.onContextChange(handleFirebaseContext);
  } else {
    window.addEventListener("aura:firebase-context", (e) => {
      if (e && e.detail) handleFirebaseContext(e.detail);
    });
  }

  // Cleanly detach local listeners on app/tab close WITHOUT canceling server-side onDisconnect hooks
  window.addEventListener("beforeunload", () => {
    teardownAllListeners({ markOffline: false, cancelOnDisconnect: false });
  });
}

window.AuraFirebaseSocial = {
  getState: getPublicState,
  getServerNow,
  onChange(fn) {
    if (typeof fn !== "function") return () => {};
    changeListeners.add(fn);
    try { fn(getPublicState()); } catch (_) {}
    return () => changeListeners.delete(fn);
  },
  onRemoteJamState(fn) {
    if (typeof fn !== "function") return () => {};
    remoteSyncListeners.add(fn);
    return () => remoteSyncListeners.delete(fn);
  },

  // Friends (Firestore)
  ensureUserSocialProfile,
  sendFriendRequestByCode,
  acceptFriendRequest,
  declineFriendRequest,
  removeFriend,

  // Presence & Private Session (RTDB)
  publishNowPlaying,
  setPrivateSession,

  // Jam Room (RTDB)
  createJam,
  joinJam,
  leaveJam,
  setAllowGuestControl,
  publishJamPlaybackState,
  addToJamQueue,
  playJamQueueItem,
  removeJamQueueItem,
  hostPopNextQueueItem,
  setApplyingJamSync,
  isApplyingJamSync: () => state.isApplyingJamSync,
  isInJam: () => Boolean(state.activeJamCode && state.jamRoom),
  isJamHost: () => Boolean(state.jamRoom && state.uid && state.jamRoom.hostId === state.uid),
  teardown: teardownAllListeners,
};

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", bootSocialService);
} else {
  bootSocialService();
}
