/**
 * Aura Music — Standalone Jam (Listening Party) & Friend Activity WebSocket Server
 *
 * Lightweight Node.js + `ws` server that can be run locally or on any VPS:
 *   npm install ws
 *   PORT=8787 node jam-server.js
 *
 * Protocol:
 *   Client -> Server:
 *     { type: "hello", user: { id, name, avatar } }
 *     { type: "activity_update", track: { id, uri, title, artist, cover, album, durationMs }, contextName, playing }
 *     { type: "create_room" }
 *     { type: "join_room", code: "AURA-4821" }
 *     { type: "leave_room" }
 *     { type: "sync_state", track, playing, positionMs }
 *     { type: "queue_add", track: { id, uri, title, artist, cover, duration } }
 *     { type: "queue_remove", index }
 *
 *   Server -> Client:
 *     { type: "welcome", clientId, friends: [...] }
 *     { type: "friends_update", friends: [...] }
 *     { type: "room_state", room: { code, hostId, participants, state, queue, serverTime } }
 *     { type: "room_closed", reason }
 *     { type: "error", message }
 */

const { WebSocketServer } = require("ws");
const crypto = require("crypto");

const PORT = Number(process.env.PORT || process.env.JAM_PORT || 8787);
const HOST = process.env.HOST || "0.0.0.0";

const wss = new WebSocketServer({ host: HOST, port: PORT });

/** @type {Map<string, { id: string, ws: any, user: any, roomCode: string|null, activity: any }>} */
const clients = new Map();
/** @type {Map<string, { code: string, hostId: string, members: Set<string>, state: any, queue: any[] }>} */
const rooms = new Map();

function genRoomCode() {
  for (let i = 0; i < 30; i++) {
    const num = Math.floor(1000 + Math.random() * 9000);
    const code = `AURA-${num}`;
    if (!rooms.has(code)) return code;
  }
  return `AURA-${crypto.randomBytes(2).toString("hex").toUpperCase()}`;
}

function safeSend(ws, obj) {
  if (ws && ws.readyState === 1) {
    try {
      ws.send(JSON.stringify(obj));
    } catch (_) {}
  }
}

function getFriendsSnapshot() {
  const out = [];
  for (const c of clients.values()) {
    if (!c.user || !c.user.name) continue;
    out.push({
      clientId: c.id,
      userId: c.user.id || c.id,
      name: c.user.name,
      avatar: c.user.avatar || "",
      roomCode: c.roomCode || "",
      activity: c.activity || null,
    });
  }
  return out;
}

function broadcastFriends() {
  const payload = { type: "friends_update", friends: getFriendsSnapshot(), serverTime: Date.now() };
  for (const c of clients.values()) safeSend(c.ws, payload);
}

function serializeRoom(room) {
  const participants = [];
  for (const cid of room.members) {
    const c = clients.get(cid);
    if (!c) continue;
    participants.push({
      clientId: c.id,
      name: (c.user && c.user.name) || "Ascultător",
      avatar: (c.user && c.user.avatar) || "",
      isHost: c.id === room.hostId,
    });
  }
  return {
    code: room.code,
    hostId: room.hostId,
    participants,
    state: room.state,
    queue: room.queue,
    serverTime: Date.now(),
  };
}

function broadcastRoom(room) {
  const payload = { type: "room_state", room: serializeRoom(room) };
  for (const cid of room.members) {
    const c = clients.get(cid);
    if (c) safeSend(c.ws, payload);
  }
}

function removeFromCurrentRoom(client) {
  if (!client.roomCode) return;
  const room = rooms.get(client.roomCode);
  client.roomCode = null;
  if (!room) return;
  room.members.delete(client.id);
  if (room.members.size === 0) {
    rooms.delete(room.code);
  } else {
    if (room.hostId === client.id) {
      room.hostId = Array.from(room.members)[0];
    }
    broadcastRoom(room);
  }
  broadcastFriends();
}

wss.on("connection", (ws) => {
  const id = crypto.randomBytes(6).toString("hex");
  const client = {
    id,
    ws,
    user: { id, name: "Aura Listener", avatar: "" },
    roomCode: null,
    activity: null,
  };
  clients.set(id, client);

  safeSend(ws, { type: "welcome", clientId: id, friends: getFriendsSnapshot(), serverTime: Date.now() });

  ws.on("message", (raw) => {
    let msg;
    try {
      msg = JSON.parse(String(raw));
    } catch (_) {
      return;
    }
    if (!msg || typeof msg.type !== "string") return;

    switch (msg.type) {
      case "hello": {
        if (msg.user && typeof msg.user === "object") {
          client.user = {
            id: String(msg.user.id || id).slice(0, 64),
            name: String(msg.user.name || "Aura Listener").slice(0, 64),
            avatar: String(msg.user.avatar || "").slice(0, 400),
          };
        }
        broadcastFriends();
        break;
      }

      case "activity_update": {
        client.activity = {
          track: msg.track || null,
          contextName: String(msg.contextName || "").slice(0, 120),
          playing: Boolean(msg.playing),
          updatedAt: Date.now(),
        };
        broadcastFriends();
        break;
      }

      case "create_room": {
        removeFromCurrentRoom(client);
        const code = genRoomCode();
        const room = {
          code,
          hostId: client.id,
          members: new Set([client.id]),
          state: msg.initialState
            ? { ...msg.initialState, updatedAt: Date.now() }
            : { track: null, playing: false, positionMs: 0, updatedAt: Date.now() },
          queue: [],
        };
        rooms.set(code, room);
        client.roomCode = code;
        broadcastRoom(room);
        broadcastFriends();
        break;
      }

      case "join_room": {
        const code = String(msg.code || "").trim().toUpperCase();
        const room = rooms.get(code);
        if (!room) {
          safeSend(ws, { type: "error", message: `Camera ${code || "?"} nu a fost găsită.` });
          return;
        }
        removeFromCurrentRoom(client);
        room.members.add(client.id);
        client.roomCode = code;
        broadcastRoom(room);
        broadcastFriends();
        break;
      }

      case "leave_room": {
        removeFromCurrentRoom(client);
        safeSend(ws, { type: "room_left" });
        break;
      }

      case "sync_state": {
        if (!client.roomCode) return;
        const room = rooms.get(client.roomCode);
        if (!room) return;
        room.state = {
          track: msg.track || room.state.track,
          playing: Boolean(msg.playing),
          positionMs: Math.max(0, Number(msg.positionMs || 0)),
          updatedAt: Date.now(),
          updatedBy: client.id,
        };
        broadcastRoom(room);
        break;
      }

      case "queue_add": {
        if (!client.roomCode || !msg.track || !msg.track.uri) return;
        const room = rooms.get(client.roomCode);
        if (!room) return;
        room.queue.push({
          ...msg.track,
          addedBy: (client.user && client.user.name) || "Prieten",
          addedAt: Date.now(),
        });
        if (room.queue.length > 60) room.queue.shift();
        broadcastRoom(room);
        break;
      }

      case "queue_pop": {
        if (!client.roomCode) return;
        const room = rooms.get(client.roomCode);
        if (!room || !room.queue.length) return;
        const idx = typeof msg.index === "number" ? msg.index : 0;
        if (idx >= 0 && idx < room.queue.length) room.queue.splice(idx, 1);
        broadcastRoom(room);
        break;
      }

      case "ping": {
        safeSend(ws, { type: "pong", serverTime: Date.now() });
        break;
      }
    }
  });

  ws.on("close", () => {
    removeFromCurrentRoom(client);
    clients.delete(id);
    broadcastFriends();
  });
});

console.log(`[Aura Jam Server] Listening on ws://${HOST}:${PORT}`);
