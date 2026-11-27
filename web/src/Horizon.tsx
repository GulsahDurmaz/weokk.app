// Balls on a horizon line: the home screen's four circles and the exercise page's balls
// are the same drawing. Callers say what each ball should look like (a target pose);
// this component eases towards it, lays the balls out and draws them.
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { MutableRefObject } from 'react';
import type { ReactNode } from 'react';
import type { SectionId } from '@weok/shared';
import { SECTION_ICON } from './icons.tsx';
import { bounceDuration, GAP, layout, POSE_KEYS } from './scene.ts';
import type { Ball, Pose } from './scene.ts';
import { INK, RED, SinkingBall } from './SinkingBall.tsx';
import { useLongPress } from './useLongPress.ts';

const CREAM = '#EEEBE4';
/** Share of the remaining distance covered per 60 Hz frame. */
const EASE = 0.12;

export interface BallSpec {
  key: string;
  pose: Pose;
  /** Accessible name. */
  label: string;
  /** Drawn inside the ball: a section icon, or a short text such as a count. */
  icon?: SectionId;
  /** The icon's colour when it is not the usual cream (the heart of a date night that has been). */
  iconColor?: string;
  /** Draw the icon as a solid shape in that colour instead of an outline. */
  iconFilled?: boolean;
  text?: string;
  /** Drawn under the ball. `initial` captions are a person's initial (bold, 10 px). */
  caption?: string;
  captionKind?: 'initial' | 'name';
  onTap?: () => void;
  onHold?: () => void;
}

export function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(() => matchMedia('(prefers-reduced-motion: reduce)').matches);
  useEffect(() => {
    const query = matchMedia('(prefers-reduced-motion: reduce)');
    const update = () => setReduced(query.matches);
    query.addEventListener('change', update);
    return () => query.removeEventListener('change', update);
  }, []);
  return reduced;
}

export function useViewport() {
  const [size, setSize] = useState({ width: innerWidth, height: innerHeight });
  useEffect(() => {
    const update = () => setSize({ width: innerWidth, height: innerHeight });
    addEventListener('resize', update);
    return () => removeEventListener('resize', update);
  }, []);
  return size;
}

/**
 * Eases every ball towards its target pose, frame by frame. Re-renders only while
 * something is moving or bouncing. A new set of balls starts at its targets (no intro).
 * A ball with lift bounces once: when it appears, or when it starts to have lift. In a
 * strip that scrolls, the bounce waits until the ball is mostly on the screen (`seen`),
 * so it is not played unseen: it plays when the ball is scrolled to.
 */
function usePoses(specs: BallSpec[], calm: boolean, seen: MutableRefObject<(index: number) => boolean>) {
  const goal = useRef({ keys: '', poses: [] as Pose[] });
  goal.current = { keys: specs.map((spec) => spec.key).join('|'), poses: specs.map((spec) => spec.pose) };
  const still = useRef(calm);
  still.current = calm;
  const [frame, setFrame] = useState<{ keys: string; poses: Pose[]; since: number[] } | null>(null);

  useEffect(() => {
    let raf = 0;
    let last = performance.now();
    let current: { keys: string; poses: Pose[] } | null = null;
    /**
     * Per ball: when its bounce began. null: no lift. undefined: it has lift and is waiting
     * to be seen. -Infinity: it has bounced and come to rest (once per appearance).
     */
    let bounces: (number | null | undefined)[] = [];
    const tick = (time: number) => {
      const { keys, poses: targets } = goal.current;
      const k = 1 - Math.pow(1 - EASE, Math.min(100, time - last) / (1000 / 60));
      let moved = current === null || current.keys !== keys;
      const from = moved ? targets : current!.poses;
      const poses = targets.map((target, index) => {
        const pose = { ...from[index]!, flat: target.flat };
        for (const key of POSE_KEYS) {
          let value = pose[key] + (target[key] - pose[key]) * k;
          if (Math.abs(target[key] - value) < 0.01) value = target[key];
          if (value !== pose[key]) moved = true;
          pose[key] = value;
        }
        return pose;
      });
      const fresh = current === null || current.keys !== keys;
      current = { keys, poses };
      bounces = targets.map((target, index) => {
        if (target.lift <= 0.5) return null;
        // New balls are not laid out yet: they wait one frame at least.
        const began = fresh ? undefined : bounces[index];
        if (typeof began === 'number') return began;
        return !fresh && seen.current(index) ? time : undefined;
      });
      const since = bounces.map((began) => (typeof began === 'number' ? time - began : Infinity));
      const bouncing = !still.current && since.some((elapsed) => elapsed < Infinity);
      if (moved || bouncing) setFrame({ keys, poses, since });
      // The frame just drawn was the resting one: this ball is finished.
      bounces = bounces.map((began, index) => (typeof began === 'number' && time - began >= bounceDuration(targets[index]!.lift) ? -Infinity : began));
      last = time;
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, []);

  // Between a change of balls and the next animation frame, the old frame does not fit.
  return frame && frame.keys === goal.current.keys ? frame : null;
}

/**
 * The ball itself with what is drawn on it. Once it starts to sink it is a `SinkingBall`:
 * the same drawing as every other "needs attention" ball in the app.
 */
function Body({ ball, lineY, children }: { ball: Ball; lineY: number; children: ReactNode }) {
  const fill = ball.sink > 0.5 ? RED : INK;
  if (ball.sink > 0.02) {
    return (
      <SinkingBall cx={ball.cx} cy={ball.cy} r={ball.r} lineY={lineY} strength={ball.sink} fill={fill} fillOpacity={1 - ball.empty}>
        {children}
      </SinkingBall>
    );
  }
  return (
    <g>
      <circle cx={ball.cx} cy={ball.cy} r={ball.r} fill={fill} fillOpacity={1 - ball.empty} style={{ transition: 'fill 0.5s ease' }} />
      {children}
    </g>
  );
}

function BallView({ spec, ball, lineY }: { spec: BallSpec; ball: Ball; lineY: number }) {
  const press = useLongPress(spec.onHold ?? (() => {}), spec.onTap);
  const interactive = Boolean(spec.onTap || spec.onHold);
  const scale = ball.iconSize / 24;
  const bottom = Math.max(ball.cy + ball.r, lineY);

  return (
    <g
      role={interactive ? 'button' : 'img'}
      tabIndex={interactive ? 0 : undefined}
      aria-label={spec.label}
      style={interactive ? { cursor: 'pointer' } : undefined}
      onKeyDown={interactive ? (event) => event.key === 'Enter' && spec.onTap?.() : undefined}
      {...(interactive ? press : {})}
    >
      {ball.shadow && <ellipse cx={ball.cx} cy={lineY} rx={ball.shadow.rx} ry="4" fill={INK} opacity={ball.shadow.opacity} />}
      <Body ball={ball} lineY={lineY}>
        {ball.empty > 0.01 && (
          <circle
            cx={ball.cx}
            cy={ball.cy}
            r={ball.r - 0.75}
            fill="none"
            stroke={INK}
            strokeOpacity={0.3 * ball.empty}
            strokeWidth="1.5"
          />
        )}
        {spec.icon && (
          <g
            transform={`translate(${ball.cx - ball.iconSize / 2} ${ball.iconY - ball.iconSize / 2}) scale(${scale})`}
            fill={spec.iconFilled && spec.iconColor ? spec.iconColor : 'none'}
            stroke={spec.iconColor ?? (ball.empty > 0.5 ? 'rgba(26,26,26,0.45)' : CREAM)}
            strokeWidth={1.6 / scale}
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            {SECTION_ICON[spec.icon].map((d) => (
              <path key={d} d={d} />
            ))}
          </g>
        )}
        {spec.text && ball.empty < 0.5 && (
          <text
            x={ball.cx}
            y={ball.cy}
            textAnchor="middle"
            dominantBaseline="central"
            fill={CREAM}
            fontSize={ball.r >= 54 ? 32 : ball.r >= 38 ? 28 : ball.r >= 26 ? 24 : 18}
            fontWeight="300"
            style={{ fontVariantNumeric: 'tabular-nums' }}
          >
            {spec.text}
          </text>
        )}
      </Body>
      {spec.caption && (
        <text
          x={ball.cx}
          y={bottom + 24}
          textAnchor="middle"
          fill={INK}
          fontSize={spec.captionKind === 'initial' ? 10 : 11}
          fontWeight={spec.captionKind === 'initial' ? 600 : 400}
        >
          {spec.caption}
        </text>
      )}
    </g>
  );
}

/** Space at both ends of a scrolling strip, and how much of a cut-off ball must show and hide. */
const STRIP_PAD = 28;
/** Balls that leave at least this much room at each side still count as fitting the screen. */
const FIT_MARGIN = 8;
/** A ball counts as seen when this share of its width is on the screen. */
const MOSTLY_VISIBLE = 0.6;
const SLIVER = 24;
const MIN_STRIP_GAP = 12;

/**
 * The gap between the balls of a strip that is wider than the screen: as close to `base`
 * as possible, but such that the right edge of the screen cuts through a ball, so that a
 * sliver of it shows there is more to scroll to. Balls are never resized for this.
 */
function stripGap(radii: number[], width: number, base: number): number {
  for (let step = 0; step <= 36; step++) {
    for (const gap of step === 0 ? [base] : [base - step, base + step]) {
      if (gap < MIN_STRIP_GAP) continue;
      let left = STRIP_PAD;
      for (const r of radii) {
        const right = left + 2 * r;
        if (left <= width - SLIVER && right >= width + SLIVER) return gap;
        left = right + gap;
      }
    }
  }
  return base;
}

/**
 * @param lineAt where the horizon sits, as a share of the viewport height
 * @param gap space between neighbouring balls
 * @param lineY where the horizon sits, in pixels from the top (instead of `lineAt`)
 * @param height how tall the drawing is, when that is not the viewport (a page that scrolls)
 * @param reveal the key of a ball that must be fully visible when the strip opens (a
 *   circle that needs attention); without it the strip starts at the left
 * @param scroll when the balls do not fit the screen, keep their sizes and let the whole
 *   strip (balls, line and dips) scroll sideways instead of running off both edges
 */
export function Horizon(props: { balls: BallSpec[]; lineAt: number; lineY?: number; height?: number; gap?: number; scroll?: boolean; reveal?: string }) {
  const { balls: specs, lineAt, scroll } = props;
  const gap = props.gap ?? GAP;
  const viewport = useViewport();
  const { width } = viewport;
  const height = props.height ?? viewport.height;
  const calm = useReducedMotion();
  /** Whether a ball is (mostly) on the screen right now; asked by the animation loop. */
  const seen = useRef<(index: number) => boolean>(() => false);
  const frame = usePoses(specs, calm, seen);
  const strip = useRef<HTMLDivElement>(null);
  const keys = specs.map((spec) => spec.key).join('|');
  /** Where the strip should stand when it opens: set while rendering, used by the effect below. */
  const opening = useRef(0);
  const ready = frame !== null;
  const lineY = props.lineY ?? Math.round(viewport.height * lineAt);
  // A new strip (the page opened, or other balls: another period, say) starts at the left,
  // or far enough along to show the ball that asked to be seen.
  // (Before the next frame is drawn, so that no ball is taken for visible where the strip
  // only stood for an instant.)
  useLayoutEffect(() => strip.current?.scrollTo({ left: opening.current }), [keys, ready]);
  if (!frame) return null;

  // Measured on the target sizes, so the strip does not change while balls ease.
  const radii = specs.map((spec) => spec.pose.r);
  const diameters = radii.reduce((sum, r) => sum + 2 * r, 0);
  const between = Math.max(0, specs.length - 1);
  const scrolling = Boolean(scroll) && diameters + gap * between + 2 * FIT_MARGIN > width;
  const used = scrolling ? stripGap(radii, width, Math.min(gap, 40)) : gap;
  const span = scrolling ? diameters + used * between + 2 * STRIP_PAD : width;
  const { balls, line } = layout(frame.poses, frame.since, span, lineY, calm, used);

  seen.current = (index) => {
    const [ball, r] = [balls[index], radii[index]];
    if (!ball || r === undefined) return false;
    if (!scrolling) return true;
    if (!strip.current) return false;
    const left = ball.cx - r - strip.current.scrollLeft;
    const shown = Math.min(width, left + 2 * r) - Math.max(0, left);
    return shown >= MOSTLY_VISIBLE * 2 * r;
  };

  // The least scrolling that shows the whole of the ball to reveal (with its margin).
  const revealed = scrolling ? specs.findIndex((spec) => spec.key === props.reveal) : -1;
  if (revealed >= 0) {
    const [left, right] = [balls[revealed]!.cx - radii[revealed]! - STRIP_PAD, balls[revealed]!.cx + radii[revealed]! + STRIP_PAD];
    opening.current = Math.max(0, Math.min(left, right - width, span - width));
  } else {
    opening.current = 0;
  }

  const drawing = (
    <svg className="horizon" width={span} height={height} viewBox={`0 0 ${span} ${height}`}>
      <path d={line} fill="none" stroke={INK} strokeOpacity="0.2" strokeWidth="1" />
      {balls.map((ball, index) => (
        <BallView key={specs[index]!.key} spec={specs[index]!} ball={ball} lineY={lineY} />
      ))}
    </svg>
  );
  if (!scrolling) return drawing;
  // The browser scrolls; each ball is a place the strip likes to come to rest at.
  return (
    <div className="horizon-strip" ref={strip}>
      <div className="horizon-track" style={{ width: span }}>
        {drawing}
        {balls.map((ball, index) => (
          <span key={specs[index]!.key} className="horizon-snap" style={{ left: Math.max(0, ball.cx - radii[index]! - STRIP_PAD) }} />
        ))}
      </div>
    </div>
  );
}
