from __future__ import annotations

import asyncio
import random
import secrets
import time
from typing import Any

from fastapi import WebSocket, WebSocketDisconnect


def _safe_int(val: Any, default: int = 0) -> int:
    try:
        return int(val)
    except (TypeError, ValueError):
        return default


class LocalJamHub:
    """Built-in lightweight Jam & Friend Activity WebSocket hub matching jam-server.js 1:1."""

    def __init__(self) -> None:
        self.clients: dict[str, dict[str, Any]] = {}
        self.rooms: dict[str, dict[str, Any]] = {}

    def _gen_code(self) -> str:
        for _ in range(30):
            code = f"AURA-{random.randint(1000, 9999)}"
            if code not in self.rooms:
                return code
        return f"AURA-{secrets.token_hex(2).upper()}"

    async def _send(self, ws: WebSocket, obj: dict[str, Any]) -> None:
        try:
            await ws.send_json(obj)
        except Exception:
            pass

    def _friends_snapshot(self) -> list[dict[str, Any]]:
        out = []
        for c in self.clients.values():
            u = c.get("user") or {}
            if not u.get("name"):
                continue
            out.append(
                {
                    "clientId": c["id"],
                    "userId": u.get("id") or c["id"],
                    "name": u["name"],
                    "avatar": u.get("avatar") or "",
                    "roomCode": c.get("roomCode") or "",
                    "activity": c.get("activity"),
                }
            )
        return out

    async def _broadcast_friends(self) -> None:
        payload = {
            "type": "friends_update",
            "friends": self._friends_snapshot(),
            "serverTime": int(time.time() * 1000),
        }
        tasks = [self._send(c["ws"], payload) for c in list(self.clients.values())]
        if tasks:
            await asyncio.gather(*tasks, return_exceptions=True)

    def _serialize_room(self, room: dict[str, Any]) -> dict[str, Any]:
        participants = []
        for cid in list(room["members"]):
            c = self.clients.get(cid)
            if not c:
                continue
            u = c.get("user") or {}
            participants.append(
                {
                    "clientId": cid,
                    "name": u.get("name") or "Ascultător",
                    "avatar": u.get("avatar") or "",
                    "isHost": cid == room["hostId"],
                }
            )
        return {
            "code": room["code"],
            "hostId": room["hostId"],
            "allowGuestControl": bool(room.get("allowGuestControl", False)),
            "participants": participants,
            "state": room["state"],
            "queue": room["queue"],
            "serverTime": int(time.time() * 1000),
        }

    async def _broadcast_room(self, room: dict[str, Any]) -> None:
        payload = {"type": "room_state", "room": self._serialize_room(room)}
        tasks = []
        for cid in list(room["members"]):
            c = self.clients.get(cid)
            if c:
                tasks.append(self._send(c["ws"], payload))
        if tasks:
            await asyncio.gather(*tasks, return_exceptions=True)

    async def _leave_room(self, client: dict[str, Any], broadcast_friends: bool = True) -> None:
        code = client.get("roomCode")
        if not code:
            return
        client["roomCode"] = None
        room = self.rooms.get(code)
        if not room:
            return
        room["members"].discard(client["id"])
        if not room["members"]:
            self.rooms.pop(code, None)
        else:
            if room["hostId"] == client["id"]:
                room["hostId"] = next(iter(room["members"]))
            await self._broadcast_room(room)
        if broadcast_friends:
            await self._broadcast_friends()

    async def handle_ws(self, ws: WebSocket) -> None:
        await ws.accept()
        cid = secrets.token_hex(6)
        client: dict[str, Any] = {
            "id": cid,
            "ws": ws,
            "user": {"id": cid, "name": "Aura Listener", "avatar": ""},
            "roomCode": None,
            "activity": None,
        }
        self.clients[cid] = client
        await self._send(
            ws,
            {
                "type": "welcome",
                "clientId": cid,
                "friends": self._friends_snapshot(),
                "serverTime": int(time.time() * 1000),
            },
        )
        try:
            while True:
                msg = await ws.receive_json()
                if not isinstance(msg, dict):
                    continue
                mtype = str(msg.get("type") or "")
                now_ms = int(time.time() * 1000)

                if mtype == "hello":
                    u = msg.get("user") or {}
                    if isinstance(u, dict):
                        client["user"] = {
                            "id": str(u.get("id") or cid)[:64],
                            "name": str(u.get("name") or "Aura Listener")[:64],
                            "avatar": str(u.get("avatar") or "")[:400],
                        }
                    await self._broadcast_friends()

                elif mtype == "activity_update":
                    client["activity"] = {
                        "track": msg.get("track"),
                        "contextName": str(msg.get("contextName") or "")[:120],
                        "playing": bool(msg.get("playing")),
                        "updatedAt": now_ms,
                    }
                    await self._broadcast_friends()

                elif mtype == "create_room":
                    await self._leave_room(client)
                    code = self._gen_code()
                    init_st = msg.get("initialState") if isinstance(msg.get("initialState"), dict) else {}
                    room = {
                        "code": code,
                        "hostId": cid,
                        "allowGuestControl": bool(msg.get("allowGuestControl", False)),
                        "members": {cid},
                        "state": {
                            "track": init_st.get("track"),
                            "playing": bool(init_st.get("playing")),
                            "positionMs": max(0, _safe_int(init_st.get("positionMs"), 0)),
                            "updatedAt": now_ms,
                        },
                        "queue": [],
                    }
                    self.rooms[code] = room
                    client["roomCode"] = code
                    await self._broadcast_room(room)
                    await self._broadcast_friends()

                elif mtype == "set_guest_control":
                    code = client.get("roomCode")
                    room = self.rooms.get(code) if code else None
                    if not room or room["hostId"] != cid:
                        continue
                    room["allowGuestControl"] = bool(msg.get("allowGuestControl", False))
                    await self._broadcast_room(room)

                elif mtype == "join_room":
                    code = str(msg.get("code") or "").strip().upper()
                    room = self.rooms.get(code)
                    if not room:
                        await self._send(ws, {"type": "error", "message": f"Camera {code or '?'} nu a fost găsită."})
                        continue
                    await self._leave_room(client)
                    room["members"].add(cid)
                    client["roomCode"] = code
                    await self._broadcast_room(room)
                    await self._broadcast_friends()

                elif mtype == "leave_room":
                    await self._leave_room(client)
                    await self._send(ws, {"type": "room_left"})

                elif mtype == "sync_state":
                    code = client.get("roomCode")
                    room = self.rooms.get(code) if code else None
                    if not room:
                        continue
                    if room["hostId"] != cid and not room.get("allowGuestControl", False):
                        continue
                    room["state"] = {
                        "track": msg.get("track") or room["state"].get("track"),
                        "playing": bool(msg.get("playing")),
                        "positionMs": max(0, _safe_int(msg.get("positionMs"), 0)),
                        "updatedAt": now_ms,
                        "updatedBy": cid,
                    }
                    await self._broadcast_room(room)

                elif mtype == "queue_add":
                    code = client.get("roomCode")
                    room = self.rooms.get(code) if code else None
                    tr = msg.get("track")
                    if not room or not isinstance(tr, dict) or not tr.get("uri"):
                        continue
                    room["queue"].append(
                        {
                            **tr,
                            "addedBy": (client.get("user") or {}).get("name") or "Prieten",
                            "addedAt": now_ms,
                        }
                    )
                    if len(room["queue"]) > 60:
                        room["queue"].pop(0)
                    await self._broadcast_room(room)

                elif mtype == "queue_pop":
                    code = client.get("roomCode")
                    room = self.rooms.get(code) if code else None
                    if not room or not room["queue"]:
                        continue
                    if room["hostId"] != cid and not room.get("allowGuestControl", False):
                        continue
                    idx = _safe_int(msg.get("index", 0), -1)
                    if 0 <= idx < len(room["queue"]):
                        room["queue"].pop(idx)
                    await self._broadcast_room(room)

                elif mtype == "ping":
                    await self._send(ws, {"type": "pong", "serverTime": now_ms})
        except (WebSocketDisconnect, Exception):
            pass
        finally:
            self.clients.pop(cid, None)
            await self._leave_room(client, broadcast_friends=False)
            await self._broadcast_friends()


local_jam_hub = LocalJamHub()
