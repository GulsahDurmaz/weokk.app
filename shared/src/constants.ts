// Every threshold of the home screen rules lives here, ready to move into home settings.
// See docs/design/weok-design/system-design.md, "Home screen physics".

/** Weekdays are numbered 1 (Monday) to 7 (Sunday); weeks start on Monday. */
export const SATURDAY = 6;
export const SUNDAY = 7;

// Meals
/** This many chosen meals make a full week. */
export const MEALS_FULL_WEEK = 3;
/** From this weekday (00:00) on, fewer chosen meals than a full week is "not planned". */
export const MEALS_PLAN_BY_WEEKDAY = SATURDAY;
/** The meals page has this many slots: a full week plus one. */
export const MEAL_SLOTS = 4;
/** A newly planned meal has this many portions until someone says otherwise. */
export const DEFAULT_PORTIONS = 4;
/** How much of its size a full meals circle loses when every portion is eaten. */
export const MEALS_PORTION_SHRINK = 0.2;

// Shopping
/** This many needed items make a full list. */
export const SHOPPING_FULL_ITEMS = 15;
/** Above a full list the circle keeps growing until this many items: "about to burst". */
export const SHOPPING_BURST_ITEMS = 20;
/** Size of the circle at exactly a full list; the rest is headroom up to bursting. */
export const SHOPPING_FULL_SIZE = 0.75;
/** Items still needed this close to the shopping time is "needs attention". */
export const SHOPPING_WARN_MINUTES = 120;

// Exercise
/** Jump height in pixels once everyone reached their target, plus this much per extra workout. */
export const JUMP_BASE_LIFT = 34;
export const JUMP_LIFT_PER_EXTRA = 28;

/**
 * Calendar events created by these sports booking apps are workouts whatever their title
 * says. The value is what the app writes into X-APPLE-CREATOR-IDENTITY (its bundle id).
 * Add Beat81's id here once we have seen it in a calendar.
 */
export const URBAN_SPORTS_CLUB = 'com.urbansportclub.UrbanSportsClub';
/** Wellhub, formerly Gympass. */
export const WELLHUB = 'com.gympass.gympass';
export const SPORT_BOOKING_APPS: readonly string[] = [URBAN_SPORTS_CLUB, WELLHUB, 'com.classpass.classpass'];

/**
 * Calendars are imported from this many days back (rolling, counted from today) to this
 * many days ahead. What was imported stays when it grows older than that.
 */
export const IMPORT_PAST_DAYS = 30;
export const IMPORT_FUTURE_DAYS = 90;

// Exercise page
/**
 * A ball on the exercise page shows a count, and its size depends on that count alone:
 * its area is proportional to it. One workout is this wide, n workouts √n times as wide,
 * in every view and every period.
 */
export const EXERCISE_BALL_BASE_DIAMETER = 40;
/** No ball is wider than this; the number inside still says the real count. */
export const EXERCISE_BALL_MAX_DIAMETER = 300;
/** A count of zero is a small empty ring of this diameter. */
export const EXERCISE_EMPTY_DIAMETER = 32;
/** Past the weekly target a ball jumps higher, up to this many extra workouts. */
export const EXERCISE_MAX_EXTRA = 3;

// Events
/** Nothing together within this many days is "needs attention"; closer events are bigger. */
export const EVENTS_HORIZON_DAYS = 14;

/** From this size on a circle counts as pressing the line. */
export const PRESSING_FROM_SIZE = 0.75;
