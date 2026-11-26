export * from './constants.ts';
export * from './homeState.ts';

/** Position inside a home. Says nothing about system-level rights. */
export type Role = 'owner' | 'member';
export type InviteKind = 'new_home' | 'join_home';

/** Response of GET /api/me: the signed-in member, their home and everyone in it. */
export interface Me {
  member: {
    id: number;
    initial: string;
    role: Role;
    /** May create new_home invites and see system totals. Independent of `role`. */
    isSystemAdmin: boolean;
    birthday: string | null;
    weeklyTarget: number | null;
  };
  home: { name: string; metOn: string | null };
  members: { id: number; initial: string; weeklyTarget: number | null }[];
}
