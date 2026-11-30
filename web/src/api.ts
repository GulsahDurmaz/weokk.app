import { startAuthentication, startRegistration } from '@simplewebauthn/browser';
import type {
  PublicKeyCredentialCreationOptionsJSON,
  PublicKeyCredentialRequestOptionsJSON,
} from '@simplewebauthn/browser';
import type {
  NudgeKind,
  Updates,
  CalendarData,
  CalendarLinks,
  CalendarPreview,
  Circle,
  DateNights,
  ExerciseSummary,
  Food,
  HomeExport,
  InviteKind,
  ItemKind,
  ItemState,
  Me,
  MealPlan,
  ShoppingList,
  StatsPeriod,
  TipId,
} from '@weok/shared';

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

async function request<T>(method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', path: string, body?: unknown): Promise<T> {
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

  /** "Try weokk": a demo home with sample data and a session for it. No account. */
  startDemo: (initial: string, partnerInitial: string | null) => request('POST', '/api/demo', { initial, partnerInitial }),
  /** The demo's sample data as it was at the start. */
  resetDemo: () => request('POST', '/api/demo/reset'),
  /** Deletes the demo home and signs the visitor out. */
  leaveDemo: () => request('POST', '/api/demo/leave'),
  /** Demo only: a workout by hand. It falls into the pool. */
  addDemoWorkout: (studio: string, date: string, time: string | null) => request<{ id: string }>('POST', '/api/demo/workouts', { studio, date, time }),
  /** Demo only: a date night by hand. */
  addDemoDateNight: (date: string, time: string | null, title?: string) => request<{ id: string }>('POST', '/api/demo/date-nights', { date, time, title }),

  /** This member has seen an info card (or the home screen's tour). */
  tipSeen: (tip: TipId) => request('POST', '/api/tips/seen', { tip }),

  /** The four home-screen circles, computed on the server. */
  home: () => request<{ circles: Circle[] }>('GET', '/api/home'),

  updateMe: (changes: { birthday?: string; weeklyTarget?: number }) => request('PATCH', '/api/me', changes),
  /** The birthday of anyone in the home: your own or your partner's. */
  updateMember: (id: string, changes: { birthday: string }) => request('PATCH', `/api/members/${id}`, changes),

  updateHome: (changes: {
    name?: string;
    metOn?: string | null;
    shoppingTime?: string;
    cookingTime?: string;
    reminderTime?: string;
    mealsTarget?: number;
    defaultPortions?: number;
  }) =>
    request('PATCH', '/api/home', changes),

/** "Download my data": everything the home holds. */
  exportHome: () => request<HomeExport>('GET', '/api/home/export'),
  /** The owner only: deletes the home and everything in it. `confirm` is what the person typed. */
  deleteHome: (confirm: string) => request('DELETE', '/api/home', { confirm }),
  /** Anyone but the owner: removes only themselves from the home. */
  leaveHome: () => request('POST', '/api/home/leave'),

  items: () => request<ShoppingList>('GET', '/api/items'),

  addItem: (name: string, kind: ItemKind) => request<{ id: string }>('POST', '/api/items', { name, kind }),

  setItemState: (id: string, state: ItemState) => request('PATCH', `/api/items/${id}`, { state }),

  deleteItem: (id: string) => request('DELETE', `/api/items/${id}`),

  meals: () => request<MealPlan>('GET', '/api/meals'),

  addFood: (name: string) => request<{ id: string }>('POST', '/api/foods', { name }),

  updateFood: (id: string, changes: Partial<Omit<Food, 'id'>>) => request('PATCH', `/api/foods/${id}`, changes),

  deleteFood: (id: string) => request('DELETE', `/api/foods/${id}`),

  /** Puts every ingredient of the food on the shopping list. */
  foodToShopping: (id: string) => request<{ added: number }>('POST', `/api/foods/${id}/to-shopping`),

  /** Plans the food into the week the meals page shows. */
  /** Plans a food into the first empty slot of the week, or in place of the meal `replace`. */
  planMeal: (foodId: string, replace?: string) => request<{ id: string }>('POST', '/api/meals', replace ? { foodId, replace } : { foodId }),

  updateMeal: (id: string, changes: { portionsTotal?: number; portionsLeft?: number }) =>
    request('PATCH', `/api/meals/${id}`, changes),

  removeMeal: (id: string) => request('DELETE', `/api/meals/${id}`),

  /** Everything the exercise page shows, for this week (the default), month or year. */
  exercise: (period: StatsPeriod = 'W') => request<ExerciseSummary>('GET', `/api/exercise?period=${period}`),


  /** Renames a studio; a name another studio has merges the two. */
  renameStudio: (id: string, name: string) => request<{ id: string }>('PATCH', `/api/studios/${id}`, { name }),
  mergeStudio: (id: string, into: string) => request<{ id: string }>('POST', `/api/studios/${id}/merge`, { into }),
  /** Only a studio without workouts can be removed. */
  deleteStudio: (id: string) => request('DELETE', `/api/studios/${id}`),
  /** Changes one workout's studio, to an existing studio or to a name. Remembered for its title. */
  setWorkoutStudio: (id: string, to: { studioId: string } | { name: string }) => request('POST', `/api/workouts/${id}/studio`, to),


  /** Says whose a calendar workout is; null puts it back into the pool. */
  assignWorkout: (id: string, memberId: string | null) => request('POST', `/api/workouts/${id}/assign`, { memberId }),
  /** "Not a workout": the calendar event was taken for one by mistake. */
  ignoreWorkout: (id: string) => request('POST', `/api/workouts/${id}/ignore`),

  addRecurring: (sportId: string, weekday: number, time: string | null) =>
    request<{ id: string }>('POST', '/api/recurring', { sportId, weekday, time }),

  deleteRecurring: (id: string) => request('DELETE', `/api/recurring/${id}`),

  /** This month's date night and the year. */
  dateNights: () => request<DateNights>('GET', '/api/date-nights'),

  /** What the others in the home did and sent lately. */
  updates: () => request<Updates>('GET', '/api/updates'),

  markUpdatesSeen: () => request('POST', '/api/updates/seen'),

  /** A one-tap message to the others; it also reaches them as a notification. */
  nudge: (kind: NudgeKind) => request('POST', '/api/nudges', { kind }),

  /** Our public key for Web Push, and on how many devices this person has notifications on. */
  push: () => request<{ publicKey: string; devices: number }>('GET', '/api/push'),

  subscribePush: (subscription: { endpoint: string; keys: { p256dh: string; auth: string } }) =>
    request('POST', '/api/push/subscribe', subscription),

  unsubscribePush: (endpoint: string) => request('DELETE', '/api/push/subscribe', { endpoint }),

  /** Sends a test notification to this person's own devices. */
  testPush: () => request<{ delivered: number }>('POST', '/api/push/test'),

  calendarLinks: () => request<CalendarLinks>('GET', '/api/calendar-links'),

  /** Sets or replaces a calendar link; null removes it. Returns the new status. */
  /** Sets or replaces the home's calendar link; null removes it. */
  saveCalendarLink: (calendar: string | null) => request<CalendarLinks>('PUT', '/api/calendar-links', { calendar }),
  /** Reads a calendar link without saving it and says what was found. */
  previewCalendar: (url: string) => request<CalendarPreview>('POST', '/api/calendar-links/preview', { url }),

  /** Asks the server to read the home's calendars now. */
  refreshCalendars: () => request('POST', '/api/calendar-links/refresh'),

  /** Creates (or replaces) the address of our own calendar feed. */
  createFeed: () => request<{ feedUrl: string }>('POST', '/api/calendar-links/feed'),

  /** The shared calendar for a range of days; without a range, the tracked week. */
  calendar: (range?: { from: string; to: string }) =>
    request<CalendarData>('GET', range ? `/api/calendar?from=${range.from}&to=${range.to}` : '/api/calendar'),


  /** An invite into the caller's own home. */
  createInvite: () => request<{ url: string; expiresAt: string }>('POST', '/api/invites'),

  /** The home's owner only: a new recovery code for someone in the home (shown once). */
  newRecoveryCode: (memberId: string) => request<{ recoveryCode: string }>('POST', `/api/members/${memberId}/recovery-code`),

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
