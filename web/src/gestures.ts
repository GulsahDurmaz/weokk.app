// The home screen's two ways out of the header, kept free of the DOM so they can be tested:
// the gear (a tap) opens Settings, a swipe in from the left edge opens the Calendar.
// Nothing opens Settings by swiping.

/** Where the gear at the top left of the home screen leads. */
export const HOME_GEAR_OPENS = '/settings';
/** Where a swipe in from the left edge of the home screen leads. */
export const HOME_EDGE_SWIPE_OPENS = '/calendar';

/** A swipe counts as "from the left edge" when it starts within this many pixels of it… */
export const EDGE_PX = 32;
/** …travels at least this far to the right… */
export const SWIPE_PX = 70;
/** …and is mostly horizontal: it rises or falls by no more than this share of that. */
export const SWIPE_SLOPE = 0.5;

export interface Point {
  x: number;
  y: number;
}

/**
 * The page a touch that went from `from` to `to` on the home screen opens, or null if it
 * is not the edge swipe: it started away from the left edge, went left, was too short,
 * or was more vertical than horizontal. It can only ever be the calendar.
 */
export function homeSwipeTarget(from: Point, to: Point): typeof HOME_EDGE_SWIPE_OPENS | null {
  const [dx, dy] = [to.x - from.x, to.y - from.y];
  return from.x <= EDGE_PX && dx >= SWIPE_PX && Math.abs(dy) <= dx * SWIPE_SLOPE ? HOME_EDGE_SWIPE_OPENS : null;
}

/** Where a swipe in from the right edge of the calendar page leads: back to the home screen. */
export const CALENDAR_EDGE_SWIPE_OPENS = '/';

/** Whether a touch at `x` starts within the right edge of a page that is `width` wide. */
export function atRightEdge(x: number, width: number): boolean {
  return x >= width - EDGE_PX && x <= width;
}

/**
 * How far (in pixels, to the left) the calendar page follows a touch that went from
 * `from` to `to`: the distance travelled left when the touch started at the right edge
 * and is mostly horizontal, otherwise 0. Never more than the page is wide.
 */
export function calendarSwipeShift(from: Point, to: Point, width: number): number {
  const [dx, dy] = [from.x - to.x, to.y - from.y];
  if (!atRightEdge(from.x, width) || dx <= 0 || Math.abs(dy) > dx * SWIPE_SLOPE) return 0;
  return Math.min(dx, width);
}

/**
 * The mirror of the swipe that opens the calendar: released after going from `from` to
 * `to`, does the touch return to the home screen? Only when it started at the right
 * edge, went at least SWIPE_PX to the left and was mostly horizontal. Anything shorter
 * snaps back; a swipe that starts elsewhere keeps its own meaning (the month view's).
 */
export function calendarSwipeTarget(from: Point, to: Point, width: number): typeof CALENDAR_EDGE_SWIPE_OPENS | null {
  return calendarSwipeShift(from, to, width) >= SWIPE_PX ? CALENDAR_EDGE_SWIPE_OPENS : null;
}

/**
 * What a page's back button does, given how many steps into the app the current history
 * entry is: step back through the history where there is an in-app page behind (so the
 * history does not grow, and the phone's own back swipe has nothing stale to return to),
 * otherwise replace the entry with the page's parent.
 */
export function backAction(depth: number): 'history' | 'replace' {
  return depth > 0 ? 'history' : 'replace';
}
