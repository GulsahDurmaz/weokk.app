import type { LiveEvent } from '@weok/shared';

/** The part of a WebSocket the hub needs. */
interface Socket {
  readyState: number;
  send(data: string): void;
  close(code?: number, reason?: string): void;
  on(event: 'close', listener: () => void): void;
}
const OPEN = 1;

/**
 * Real-time sync: one channel per home. A socket only ever joins the channel of the home
 * its session belongs to, and an event is only ever sent to one home's channel, so
 * nothing can cross between homes.
 */
export function createHub() {
  const channels = new Map<string, Set<Socket>>();

  return {
    join(homeId: string, socket: Socket): void {
      const channel = channels.get(homeId) ?? new Set();
      channels.set(homeId, channel);
      channel.add(socket);
      socket.on('close', () => {
        channel.delete(socket);
        if (channel.size === 0) channels.delete(homeId);
      });
    },
    /** The home is gone: its open connections are closed. */
    close(homeId: string): void {
      for (const socket of channels.get(homeId) ?? []) socket.close(1008, 'Home deleted');
      channels.delete(homeId);
    },
    broadcast(homeId: string, event: LiveEvent): void {
      const message = JSON.stringify(event);
      for (const socket of channels.get(homeId) ?? []) {
        if (socket.readyState === OPEN) socket.send(message);
      }
    },
  };
}

/** Tells everyone in the session's home about a write. */
export type Publish = (homeId: string, type: Exclude<LiveEvent['type'], 'home.state'>, id: string, data?: unknown) => void;
