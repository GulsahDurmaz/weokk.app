export * from './constants.ts';
export * from './homeState.ts';
import type { Circle } from './homeState.ts';

/** Position inside a home. Says nothing about system-level rights. */
export type Role = 'owner' | 'member';
export type InviteKind = 'new_home' | 'join_home';

/** Response of GET /api/me: the signed-in member, their home and everyone in it. */
export interface Me {
  member: {
    id: string;
    initial: string;
    role: Role;
    /** May create new_home invites and see system totals. Independent of `role`. */
    isSystemAdmin: boolean;
    birthday: string | null;
    weeklyTarget: number | null;
  };
  home: {
    name: string;
    metOn: string | null;
    /** 'D HH:MM', D = ISO weekday (1 = Monday). */
    shoppingTime: string | null;
    /** How many things the home buys every week. */
    staples: number;
  };
  members: { id: string; initial: string; weeklyTarget: number | null }[];
}

/** staple: bought every week; oneoff: bought once. */
export type ItemKind = 'staple' | 'oneoff';
/** A staple is 'home' (we have it) or 'needed'; a one-off is 'needed' or 'bought'. */
export type ItemState = 'home' | 'needed' | 'bought';

export interface Item {
  id: string;
  name: string;
  kind: ItemKind;
  state: ItemState;
  /** Needed for one of this week's meals. */
  forMeal: boolean;
  /** Initials of who added it and who bought it. */
  addedBy: string | null;
  boughtBy: string | null;
}

/** Response of GET /api/items: everything the shopping page shows. */
export interface ShoppingList {
  shoppingTime: string | null;
  /** Everything bought every week, at home or needed. */
  staples: Item[];
  /** One-off items still to buy, oldest first. */
  needed: Item[];
  /** Bought since Monday, in the order it was bought. */
  bought: Item[];
}

/**
 * Sent over the WebSocket (GET /api/ws) to everyone in a home after each write there.
 * `home.state` follows every other event and carries the resulting home-screen circles.
 */
export type LiveEvent =
  | { type: 'home.state'; id: string; data: { circles: Circle[] } }
  | {
      type: 'item.created' | 'item.updated' | 'item.deleted' | 'home.updated' | 'member.updated';
      id: string;
      data: unknown;
    };
