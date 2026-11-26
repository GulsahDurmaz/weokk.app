import { startAuthentication, startRegistration } from '@simplewebauthn/browser';
import type {
  PublicKeyCredentialCreationOptionsJSON,
  PublicKeyCredentialRequestOptionsJSON,
} from '@simplewebauthn/browser';
import type { Circle, InviteKind, ItemKind, ItemState, Me, ShoppingList } from '@weok/shared';

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

async function request<T>(method: 'GET' | 'POST' | 'PATCH' | 'DELETE', path: string, body?: unknown): Promise<T> {
  const response = await fetch(path, {
    method,
    headers: body === undefined ? undefined : { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new ApiError(response.status, data.error ?? 'Something went wrong');
  return data as T;
}

type RegistrationStart = { flowId: string; options: PublicKeyCredentialCreationOptionsJSON };

/** Runs the browser's passkey creation and returns the recovery code (shown once). */
async function finishRegistration({ flowId, options }: RegistrationStart): Promise<string> {
  const response = await startRegistration({ optionsJSON: options });
  const result = await request<{ recoveryCode: string }>('POST', '/api/register/verify', { flowId, response });
  return result.recoveryCode;
}

export const api = {
  /** The signed-in member and their home, or null when signed out. */
  async me(): Promise<Me | null> {
    try {
      return await request<Me>('GET', '/api/me');
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) return null;
      throw error;
    }
  },

  checkInvite: (token: string) => request<{ kind: InviteKind }>('POST', '/api/invites/check', { token }),

  /** homeName only matters for an invite that creates a new home. */
  async register(token: string, initial: string, birthday: string, homeName?: string): Promise<string> {
    return finishRegistration(
      await request<RegistrationStart>('POST', '/api/register/options', { token, initial, birthday, homeName }),
    );
  },

  async recover(code: string): Promise<string> {
    return finishRegistration(await request<RegistrationStart>('POST', '/api/recover/options', { code }));
  },

  async signIn(): Promise<void> {
    const { flowId, options } = await request<{ flowId: string; options: PublicKeyCredentialRequestOptionsJSON }>(
      'POST',
      '/api/login/options',
    );
    const response = await startAuthentication({ optionsJSON: options });
    await request('POST', '/api/login/verify', { flowId, response });
  },

  signOut: () => request('POST', '/api/logout'),

  /** The four home-screen circles, computed on the server. */
  home: () => request<{ circles: Circle[] }>('GET', '/api/home'),

  updateMe: (changes: { birthday?: string; weeklyTarget?: number }) => request('PATCH', '/api/me', changes),

  updateHome: (changes: { name?: string; metOn?: string | null; shoppingTime?: string }) =>
    request('PATCH', '/api/home', changes),

  items: () => request<ShoppingList>('GET', '/api/items'),

  addItem: (name: string, kind: ItemKind) => request<{ id: string }>('POST', '/api/items', { name, kind }),

  setItemState: (id: string, state: ItemState) => request('PATCH', `/api/items/${id}`, { state }),

  deleteItem: (id: string) => request('DELETE', `/api/items/${id}`),

  /** An invite into the caller's own home. */
  createInvite: () => request<{ url: string; expiresAt: string }>('POST', '/api/invites'),

  /** System admins only: an invite that creates a new home. */
  createHomeInvite: () => request<{ url: string; expiresAt: string }>('POST', '/api/admin/invites'),

  /** System admins only. */
  stats: () => request<{ homes: number }>('GET', '/api/admin/stats'),
};

/** A short message for the person. Cancelling the passkey prompt is not an error worth showing. */
export function errorMessage(error: unknown): string {
  if (error instanceof Error && (error.name === 'NotAllowedError' || error.name === 'AbortError')) return '';
  return error instanceof Error ? error.message : 'Something went wrong';
}
