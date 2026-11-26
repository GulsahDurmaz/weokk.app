// Real-time sync: one WebSocket to /api/ws, shared by every screen that listens. The server
// sends {type, id, data} after each write in the signed-in member's home.
import { useEffect, useRef } from 'react';
import type { LiveEvent } from '@weok/shared';

type Listener = (event: LiveEvent) => void;

const listeners = new Set<Listener>();
let socket: WebSocket | null = null;
let retries = 0;
let retryTimer = 0;

function connect(): void {
  clearTimeout(retryTimer);
  if (socket || listeners.size === 0) return;
  const ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/api/ws`);
  socket = ws;
  ws.onopen = () => {
    retries = 0;
  };
  ws.onmessage = (message) => {
    let event: LiveEvent;
    try {
      event = JSON.parse(message.data);
    } catch {
      return;
    }
    for (const listener of [...listeners]) listener(event);
  };
  ws.onclose = () => {
    if (socket === ws) socket = null;
    // Back off: 1 s, 2 s, 4 s … at most 30 s. Coming to the foreground retries at once.
    if (listeners.size > 0) retryTimer = window.setTimeout(connect, Math.min(30_000, 1000 * 2 ** retries++));
  };
}

function subscribe(listener: Listener): () => void {
  listeners.add(listener);
  connect();
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) {
      clearTimeout(retryTimer);
      socket?.close();
      socket = null;
    }
  };
}

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') connect();
});

/** Calls `handler` for every event from the home's channel while the component is mounted. */
export function useLive(handler: Listener): void {
  const latest = useRef(handler);
  latest.current = handler;
  useEffect(() => subscribe((event) => latest.current(event)), []);
}

/**
 * Calls `refetch` whenever the app returns to the foreground: events sent while the phone
 * was asleep are gone, so the screen reads its data again.
 */
export function useForeground(refetch: () => void): void {
  const latest = useRef(refetch);
  latest.current = refetch;
  useEffect(() => {
    const check = () => document.visibilityState === 'visible' && latest.current();
    document.addEventListener('visibilitychange', check);
    return () => document.removeEventListener('visibilitychange', check);
  }, []);
}
