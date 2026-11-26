export const SECTIONS = ['meals', 'shopping', 'exercise', 'events'] as const;

export type SectionId = (typeof SECTIONS)[number];

/** How a home-screen circle behaves. Only `sink` is drawn in the accent red. */
export type CircleMood = 'rest' | 'grow' | 'press' | 'sink' | 'jump';

export interface Circle {
  section: SectionId;
  mood: CircleMood;
}

/**
 * Computes the four home-screen circles. Pure: no I/O, no clock.
 * Milestone 3 gives it real inputs; until then every circle rests on the line.
 */
export function homeState(): Circle[] {
  return SECTIONS.map((section) => ({ section, mood: 'rest' }));
}

/** Position inside a home. Says nothing about system-level rights. */
export type Role = 'owner' | 'member';
export type InviteKind = 'new_home' | 'join_home';

/** Response of GET /api/me: the signed-in member and everyone in their home. */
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
  members: { id: number; initial: string }[];
}
