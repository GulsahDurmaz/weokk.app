export * from './constants.ts';

/** The app's name, wherever a person reads it. (Package names, cookies and files keep the older "weok".) */
export const APP_NAME = 'weokk';
export * from './homeState.ts';
export * from './exerciseBall.ts';
export * from './tips.ts';
import type { Circle, SectionId } from './homeState.ts';
import type { TipId } from './tips.ts';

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
    /** The first-open info cards this member has seen, on any phone. */
    tipsSeen: TipId[];
  };
  home: {
    name: string;
    metOn: string | null;
    /** 'D HH:MM', D = ISO weekday (1 = Monday). */
    shoppingTime: string | null;
    cookingTime: string | null;
    /** The Sunday planning reminder, HH:MM. */
    reminderTime: string;
    /** How many meals make a full week (the home circle and the red empty slots follow it). */
    mealsTarget: number;
    /** How many portions a newly planned meal has. */
    defaultPortions: number;
    /** How many things the home buys every week. */
    staples: number;
    /** A demo home: sample data, no account, deleted after DEMO_DAYS. */
    demo: boolean;
  };
  members: { id: string; initial: string; birthday: string | null; weeklyTarget: number | null }[];
}

/**
 * Response of GET /api/home/export ("Download my data"): everything the home holds, as
 * plain data. People appear by their initial. It holds no secrets: no passkeys, no
 * sign-in or recovery codes, no calendar address.
 */
export interface HomeExport {
  app: 'weokk';
  exportedAt: string;
  home: {
    name: string;
    timezone: string;
    metOn: string | null;
    shoppingTime: string | null;
    cookingTime: string | null;
    reminderTime: string;
    mealsTarget: number;
    defaultPortions: number;
    createdAt: string;
  };
  members: { initial: string; role: Role; birthday: string | null; weeklyTarget: number | null; joinedAt: string }[];
  /** Whether a calendar is linked. Its address is a secret and is not exported. */
  calendarLinked: boolean;
  foods: { name: string; favorite: boolean; ingredients: string[]; recipeNote: string }[];
  plannedMeals: { weekStart: string; food: string; portionsTotal: number; portionsLeft: number }[];
  shopping: { name: string; kind: string; state: string; forMeal: boolean; addedBy: string | null; boughtBy: string | null; boughtAt: string | null }[];
  studios: string[];
  workouts: { date: string; time: string | null; studio: string; title: string; owner: string | null; notAWorkout: boolean }[];
  repeatingSports: { person: string; studio: string; weekday: number; time: string | null }[];
  dateNights: { title: string; date: string; time: string | null }[];
  updates: { person: string; section: string; text: string; at: string }[];
  nudges: { from: string; to: string; kind: string; at: string }[];
}

/** staple: bought every week; oneoff: bought once. */
export type ItemKind = 'staple' | 'oneoff';
/**
 * A staple is 'unknown' (no information yet), 'needed' (out at home: needs buying) or
 * 'home' (we have it); a one-off is 'needed' or 'bought'.
 */
export type ItemState = 'unknown' | 'home' | 'needed' | 'bought';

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
  /** Everything bought every week: at home, out, or unknown. */
  staples: Item[];
  /** One-off items still to buy, oldest first. */
  needed: Item[];
  /** Bought since Monday, in the order it was bought. */
  bought: Item[];
}

/** Something the home cooks. The recipe (ingredients and note) is optional. */
export interface Food {
  id: string;
  name: string;
  favorite: boolean;
  ingredients: string[];
  recipeNote: string;
}

/** A food planned for a week, with its portions. */
export interface PlannedMeal {
  id: string;
  foodId: string;
  name: string;
  portionsTotal: number;
  portionsLeft: number;
}

/** Response of GET /api/meals: everything the meals page shows. */
export interface MealPlan {
  /** The Monday of the week shown, YYYY-MM-DD. */
  weekStart: string;
  /** True from Saturday on: the week shown is the coming one, being chosen and cooked for. */
  planning: boolean;
  cookingTime: string | null;
  /** How many meals make a full week in this home. */
  target: number;
  meals: PlannedMeal[];
  /**
   * The food collection, favourites first. It is permanent: planning a food leaves it
   * here, and so does a new week. A food goes only when someone deletes it from its card.
   */
  foods: Food[];
}

/**
 * A studio: where workouts take place. Studios belong to the home and are detected from
 * the calendar events; people rename and merge them. `count` is how many workouts the
 * home has there.
 */
export interface Studio {
  id: string;
  name: string;
  count: number;
}

/** A workout: a day, optionally a time, and what it was. No duration. */
export interface Workout {
  id: string;
  date: string;
  time: string | null;
  /** The studio's name. The Sports view groups by it. */
  sport: string;
  studioId: string | null;
  /** What is shown: the calendar event's full title (the sport, for old hand-logged ones). */
  title: string;
  /** False while it is only booked (a later day). */
  done: boolean;
  /** Came from a calendar, so the home can say whose it is, or that it is not a workout. */
  fromCalendar: boolean;
  /** Whose it is: both null while it is in the pool (unassigned). */
  ownerId: string | null;
  owner: string | null;
}

/** "Every week I go to this studio on this day." sportId and sport are the studio's id and name. weekday: 1 = Monday. */
export interface RecurringSport {
  id: string;
  sportId: string;
  sport: string;
  weekday: number;
  time: string | null;
}

/** W: this week, M: this month, Y: this year. */
export type StatsPeriod = 'W' | 'M' | 'Y';

/**
 * Response of GET /api/exercise?period=W|M|Y. Every number the exercise page shows is the
 * length of one of these lists, so every ball can show exactly the workouts it counts.
 * The lists hold done workouts only (today or earlier) that are someone's: a workout in
 * the pool is in `pool` and in no person's list.
 */
export interface ExerciseSummary {
  /** Today in the home's time zone, YYYY-MM-DD. */
  today: string;
  period: StatsPeriod;
  me: {
    id: string;
    initial: string;
    target: number | null;
    recurring: RecurringSport[];
    /** Done in this week, month or year, oldest first. */
    now: Workout[];
    /** Done in the one before: last week, last month or last year. */
    before: Workout[];
  };
  /** Everyone else in the home, for the same period. */
  others: { id: string; initial: string; target: number | null; now: Workout[] }[];
  /** The home's studios, busiest first. */
  studios: Studio[];
  /** Workouts waiting to be given to someone, oldest first, of any day. The whole home sees them. */
  pool: Workout[];
  /**
   * What the home has called "not a workout", one entry per title, newest first. `id` is
   * one of its events: putting that one back into the pool brings all of them back.
   */
  ignored: { id: string; sport: string; count: number }[];
}

/** Something on the home's calendar. Date and time are wall-clock in the home's zone. */
export interface EventItem {
  id: string;
  title: string;
  date: string;
  time: string | null;
  note: string;
  /** Time for the two of us. */
  together: boolean;
  /** Imported from the Us calendar: change it there, not here. */
  fromCalendar: boolean;
}

/** A date night: an event from a linked calendar whose title contains "date night". */
export interface DateNight {
  id: string;
  /** The full calendar title. */
  title: string;
  date: string;
  time: string | null;
}

/**
 * A month of the year on the date night page.
 * done: a date night happened · missed: none did · planned: this month, one is coming ·
 * open: this month, none yet · future: still ahead · before: the home did not use the app yet.
 */
export type MonthState = 'done' | 'missed' | 'planned' | 'open' | 'future' | 'before';

/** Response of GET /api/date-nights: this month's date night and the year. */
export interface DateNights {
  today: string;
  year: number;
  /** The current month, 1–12. */
  month: number;
  /** This month's date night: the next one coming, otherwise the last one that was. Null if none. */
  night: DateNight | null;
  /** One has already been this month. */
  done: boolean;
  /** January to December. */
  months: MonthState[];
}

/**
 * Response of GET /api/calendar for a range of days. The calendar page shows weokk's own
 * things only: workouts, the cooking and shopping times, date nights, the home members'
 * birthdays and the anniversary of the day they met. Nothing else from the linked calendar.
 */
export interface CalendarData {
  today: string;
  /** Monday of the tracked week (the coming week on Sunday): what `targets` is about. */
  weekStart: string;
  from: string;
  to: string;
  /** The date nights in the range. */
  events: EventItem[];
  /** Yearly days in the range: a member's birthday, or the anniversary of the day the two met. */
  occasions: { date: string; kind: 'birthday' | 'met'; initial: string | null; years: number }[];
  workouts: {
    id: string;
    /** Both null while the workout is in the pool. */
    memberId: string | null;
    initial: string | null;
    date: string;
    time: string | null;
    /** The matched sport name, for comparing with repeating sports. */
    sport: string;
    /** The calendar event's full title: what is shown. */
    title: string;
    done: boolean;
  }[];
  recurring: (RecurringSport & { memberId: string; initial: string })[];
  /** Per person for the tracked week: planned = done + booked. */
  targets: { memberId: string; initial: string; target: number; planned: number }[];
  shoppingTime: string | null;
  cookingTime: string | null;
  /** Names of the meals in the week the meals page shows. */
  meals: string[];
}

/** One calendar link, without its address: whether it is set and how reading it goes. */
export interface LinkStatus {
  linked: boolean;
  checkedAt: string | null;
  /** The last attempt to read it failed. */
  failing: boolean;
}

/** Response of GET /api/calendar-links. */
export interface CalendarLinks {
  /** The home's one calendar: workouts, the pool and date night are all read from it. */
  calendar: LinkStatus;
  /** Our own feed for the phone's Calendar app, once it has been created. */
  feedUrl: string | null;
}

/** Response of POST /api/calendar-links/preview: what a calendar holds, before its link is saved. */
export interface CalendarPreview {
  /** Workouts in the last `days` days (today included). */
  workouts: number;
  /** Date nights in the whole import window. */
  dateNights: number;
  /** Everything in the import window. */
  events: number;
  days: number;
}

/** The one-tap messages a person can send to the others in the home. */
export const NUDGES = {
  book_sport: 'Book your sport',
  booked_mine: 'I booked mine',
  what_eating: 'What are we eating?',
  going_shopping: 'Going shopping – add anything?',
} as const;
export type NudgeKind = keyof typeof NUDGES;

/** Response of GET /api/updates: what the others did and sent lately. */
export interface Updates {
  /** How many of the items this person has not seen yet. */
  unread: number;
  /** Initial of whoever the newest unread item is from; null when nothing is unread. */
  from: string | null;
  /** Newest first. */
  items: { id: string; initial: string; section: SectionId; text: string; at: string; nudge: boolean }[];
}

/**
 * Sent over the WebSocket (GET /api/ws) to everyone in a home after each write there.
 * `home.state` follows every other event and carries the resulting home-screen circles.
 */
export type LiveEvent =
  | { type: 'home.state'; id: string; data: { circles: Circle[] } }
  | {
      type:
        | 'item.created'
        | 'item.updated'
        | 'item.deleted'
        | 'food.created'
        | 'food.updated'
        | 'food.deleted'
        | 'meal.planned'
        | 'meal.updated'
        | 'meal.eaten'
        | 'meal.removed'
        | 'studio.updated'
        | 'workout.assigned'
        | 'workout.created'
        | 'recurring.created'
        | 'recurring.deleted'
        | 'event.created'
        | 'event.updated'
        | 'calendar.synced'
        | 'nudge.created'
        | 'week.reset'
        | 'event.deleted'
        | 'home.updated'
        | 'member.updated';
      id: string;
      data: unknown;
    };
