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

/**
 * What a page's back button does, given how many steps into the app the current history
 * entry is: step back through the history where there is an in-app page behind (so the
 * history does not grow, and the phone's own back swipe has nothing stale to return to),
 * otherwise replace the entry with the page's parent.
 */
export function backAction(depth: number): 'history' | 'replace' {
  return depth > 0 ? 'history' : 'replace';
}
