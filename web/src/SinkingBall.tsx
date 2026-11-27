// The one way a "needs attention" ball is drawn, wherever it appears: sinking into a
// horizon line, crisp above it, and below it only a blurred reflection.
import { useId } from 'react';
import type { ReactNode } from 'react';

export const INK = '#1A1A1A';
export const RED = '#D7261E';
/** A sunk ball's centre sits this far below the line, as a share of its radius. */
export const SINK_DROP_RATIO = 0.25;
/** The part below the line: a reflection, blurred by this much and this transparent. */
const REFLECTION_BLUR = 9;
const REFLECTION_OPACITY = 0.45;
/** Far enough in every direction for a clip to act as "everything above (or below) the line". */
const FAR = 10_000;

/**
 * A red ball sinking into the horizon line at `lineY` (SVG content: use it inside an
 * `<svg>`). The part above the line is crisp; the part below is a blurred, half
 * transparent reflection; both are cut exactly at the line.
 *
 * @param cy for a ball at rest in the line: `lineY + r * SINK_DROP_RATIO`
 * @param strength 0–1, for a ball that is still on its way down (the reflection fades in)
 * @param fill the crisp part's colour while it changes from ink to red; red by default
 * @param line draw the horizon line itself, this many pixels wide (where the page has none)
 * @param children drawn on the ball, above the line only (an icon, say)
 */
export function SinkingBall(props: {
  cx: number;
  cy: number;
  r: number;
  lineY: number;
  strength?: number;
  fill?: string;
  fillOpacity?: number;
  line?: number;
  children?: ReactNode;
}) {
  const { cx, cy, r, lineY } = props;
  const id = useId().replace(/[^a-zA-Z0-9]/g, '');
  return (
    <>
      <defs>
        <filter id={`${id}-blur`} x="-60%" y="-60%" width="220%" height="220%">
          <feGaussianBlur stdDeviation={REFLECTION_BLUR} />
        </filter>
        <clipPath id={`${id}-above`}>
          <rect x={-FAR} y={lineY - FAR} width={3 * FAR} height={FAR} />
        </clipPath>
        <clipPath id={`${id}-below`}>
          <rect x={-FAR} y={lineY} width={3 * FAR} height={FAR} />
        </clipPath>
      </defs>
      <circle
        cx={cx}
        cy={cy}
        r={r}
        fill={RED}
        opacity={REFLECTION_OPACITY * (props.strength ?? 1)}
        filter={`url(#${id}-blur)`}
        clipPath={`url(#${id}-below)`}
      />
      {props.line !== undefined && <path d={`M0 ${lineY}H${props.line}`} stroke={INK} strokeOpacity="0.2" strokeWidth="1" />}
      <g clipPath={`url(#${id}-above)`}>
        <circle cx={cx} cy={cy} r={r} fill={props.fill ?? RED} fillOpacity={props.fillOpacity ?? 1} style={{ transition: 'fill 0.5s ease' }} />
        {props.children}
      </g>
    </>
  );
}
