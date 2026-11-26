import { randomToken } from './crypto.ts';

const FLOW_TTL_MS = 5 * 60 * 1000;

/**
 * Short-lived, single-use server-side state for a WebAuthn ceremony (the challenge and
 * what it is for). Kept in memory: a restart only means "try again".
 */
export function createFlowStore<T>() {
  const flows = new Map<string, { data: T; expires: number }>();

  return {
    put(data: T): string {
      const now = Date.now();
      for (const [id, flow] of flows) if (flow.expires <= now) flows.delete(id);
      const id = randomToken();
      flows.set(id, { data, expires: now + FLOW_TTL_MS });
      return id;
    },
    take(id: string): T | undefined {
      const flow = flows.get(id);
      flows.delete(id);
      return flow && flow.expires > Date.now() ? flow.data : undefined;
    },
  };
}
