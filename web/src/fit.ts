// The home screen always shows all four circles. When they are wider than the screen they
// are all drawn smaller by one factor, so that they fit. (Kept free of the DOM for tests.)

/** Room left free at each side of the screen when the circles have to be scaled to fit. */
export const FIT_MARGIN = 8;

/** The width a row of circles takes: their diameters and the gaps between them. */
export function rowWidth(radii: number[], gap: number): number {
  return radii.reduce((sum, r) => sum + 2 * r, 0) + gap * Math.max(0, radii.length - 1);
}

/**
 * The factor by which a row of circles is drawn so that all of it is on the screen:
 * 1 while it fits, otherwise just small enough to fit with a margin at each side. One
 * factor for everything (radii, gaps, dips, jumps), so the circles keep their relative
 * sizes. Never more than 1: circles are not blown up to fill the screen.
 */
export function fitScale(radii: number[], gap: number, width: number, margin = FIT_MARGIN): number {
  const needed = rowWidth(radii, gap);
  const room = width - 2 * margin;
  if (needed <= 0 || room <= 0) return 1;
  return Math.min(1, room / needed);
}
