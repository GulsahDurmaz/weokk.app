// Every threshold of the home screen rules lives here, ready to move into home settings.
// See docs/design/weok-design/system-design.md, "Home screen physics".

/** Weekdays are numbered 1 (Monday) to 7 (Sunday); weeks start on Monday. */
export const SATURDAY = 6;
export const SUNDAY = 7;

// Meals
/** This many chosen meals make a full week, unless the home has set its own number (1 to MEAL_SLOTS). */
export const MEALS_FULL_WEEK = 3;
/** From this weekday (00:00) on, fewer chosen meals than a full week is "not planned". */
export const MEALS_PLAN_BY_WEEKDAY = SATURDAY;
/** The meals page has this many slots: a full week plus one. */
export const MEAL_SLOTS = 4;
/** A newly planned meal has this many portions, unless the home has set its own default (1 to MAX_PORTIONS). */
export const DEFAULT_PORTIONS = 4;
export const MAX_PORTIONS = 12;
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

// Date night (the heart circle)
/** An event from a linked calendar is a date night when its title contains this, in any case. */
export const DATE_NIGHT_TITLE = 'date night';
/**
 * The goal is one date night per calendar month. A planned one is a resting circle that
 * grows slightly as the date comes closer: this size when it is this many days away or
 * more, and up to the other size on the day itself. Once it has been, the circle is "done":
 * an empty ring at the default size with a solid red heart, until the month ends.
 */
export const DATE_NIGHT_FAR_DAYS = 30;
export const DATE_NIGHT_SIZE_FAR = 0.3;
export const DATE_NIGHT_SIZE_NEAR = 0.7;

// Demo homes (the public "Try weokk")
/** A demo home is deleted this many days after it was started. */
export const DEMO_DAYS = 3;
/** No more demo homes than this exist at once; further visitors are asked to come back later. */
export const DEMO_MAX_HOMES = 200;
/** One address may start this many demo homes per hour. */
export const DEMO_PER_IP_PER_HOUR = 5;

// Rate limits, per address (the server keeps the counts in memory)
/** Sign-in, registering, recovery and checking an invite: this many requests per 10 minutes. */
export const AUTH_PER_IP_PER_10_MIN = 30;
/** Creating invites and recovery codes: this many per hour. */
export const INVITES_PER_IP_PER_HOUR = 20;

/** From this size on a circle counts as pressing the line. */
export const PRESSING_FROM_SIZE = 0.75;
