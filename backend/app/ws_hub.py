"""Thread-safe WebSocket connection hub for real-time updates across Customer, Rider & Manager dashboards."""

import asyncio
import json
import threading
from typing import Any, Dict, List, Optional, Set

from fastapi import WebSocket


class RealtimeHub:
    def __init__(self) -> None:
        self._lock = threading.RLock()
        self._connections: Dict[WebSocket, Dict[str, Any]] = {}
        self._loop: Optional[asyncio.AbstractEventLoop] = None

    def set_loop(self, loop: asyncio.AbstractEventLoop) -> None:
        self._loop = loop

    async def connect(self, ws: WebSocket, user_id: int, role: str) -> None:
        await ws.accept()
        with self._lock:
            self._connections[ws] = {"user_id": user_id, "role": role}

    def disconnect(self, ws: WebSocket) -> None:
        with self._lock:
            self._connections.pop(ws, None)

    async def _send_targets(
        self,
        event: str,
        payload: Dict[str, Any],
        user_ids: Optional[Set[int]] = None,
        roles: Optional[Set[str]] = None,
    ) -> None:
        message = json.dumps({"event": event, "data": payload})
        with self._lock:
            targets: List[WebSocket] = []
            for ws, meta in list(self._connections.items()):
                match_user = user_ids is not None and meta["user_id"] in user_ids
                match_role = roles is not None and meta["role"] in roles
                if (user_ids is None and roles is None) or match_user or match_role:
                    targets.append(ws)

        dead: List[WebSocket] = []
        for ws in targets:
            try:
                await ws.send_text(message)
            except Exception:
                dead.append(ws)
        if dead:
            with self._lock:
                for ws in dead:
                    self._connections.pop(ws, None)

    def broadcast(
        self,
        event: str,
        payload: Dict[str, Any],
        user_ids: Optional[Set[int]] = None,
        roles: Optional[Set[str]] = None,
    ) -> None:
        """Safe to call from either sync FastAPI endpoints or async coroutines."""
        loop = self._loop
        if not loop or loop.is_closed():
            return
        try:
            running = asyncio.get_running_loop()
            if running is loop:
                asyncio.create_task(self._send_targets(event, payload, user_ids, roles))
                return
        except RuntimeError:
            pass
        asyncio.run_coroutine_threadsafe(self._send_targets(event, payload, user_ids, roles), loop)


ws_hub = RealtimeHub()
