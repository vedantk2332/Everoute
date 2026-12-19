import { useEffect, useRef } from 'react';
import { getStoredToken } from '../api';

export interface RealtimeMessage {
  event: 'notification' | 'ecosystem_update' | 'rider_location';
  data: Record<string, any>;
}

/**
 * Authenticated auto-reconnecting WebSocket hook.
 * Connects to /ws?token=<JWT> so Customer, Rider & Manager windows stay
 * synchronized in real time without manual refresh.
 */
export function useRealtime(onMessage: (msg: RealtimeMessage) => void, enabled = true) {
  const cbRef = useRef(onMessage);
  cbRef.current = onMessage;

  useEffect(() => {
    if (!enabled) return;
    const token = getStoredToken();
    if (!token) return;

    let ws: WebSocket | null = null;
    let closedByUser = false;
    let reconnectTimer: number | null = null;

    const connect = () => {
      if (closedByUser) return;
      const proto = window.location.protocol === 'https:' ? 'wss' : 'ws';
      const url = `${proto}://${window.location.host}/ws?token=${encodeURIComponent(token)}`;
      try {
        ws = new WebSocket(url);
        ws.onmessage = (ev) => {
          try {
            const parsed = JSON.parse(ev.data) as RealtimeMessage;
            if (parsed?.event) cbRef.current(parsed);
          } catch {
            // ignore malformed message
          }
        };
        ws.onclose = () => {
          if (!closedByUser) {
            reconnectTimer = window.setTimeout(connect, 2500);
          }
        };
        ws.onerror = () => {
          try {
            ws?.close();
          } catch {
            // ignore
          }
        };
      } catch {
        reconnectTimer = window.setTimeout(connect, 3000);
      }
    };

    connect();

    return () => {
      closedByUser = true;
      if (reconnectTimer) window.clearTimeout(reconnectTimer);
      try {
        ws?.close();
      } catch {
        // ignore
      }
    };
  }, [enabled]);
}
