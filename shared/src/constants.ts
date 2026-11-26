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
/**
 * The tracked week switches to the coming one on Sunday. Until this time on Sunday it may
 * still be unplanned; at any other moment a week that is not fully planned is red.
 */
export const EXERCISE_PLAN_BY_MINUTES = 18 * 60;
/** Jump height in pixels once everyone reached their target, plus this much per extra workout. */
export const JUMP_BASE_LIFT = 34;
export const JUMP_LIFT_PER_EXTRA = 28;

// Events
/** Nothing together within this many days is "needs attention"; closer events are bigger. */
export const EVENTS_HORIZON_DAYS = 14;

/** From this size on a circle counts as pressing the line. */
export const PRESSING_FROM_SIZE = 0.75;
