// Balls on a horizon line: the home screen's four circles and the exercise page's balls
// are the same drawing. Callers say what each ball should look like (a target pose);
// this component eases towards it, lays the balls out and draws them.
import { useEffect, useRef, useState } from 'react';
import type { SectionId } from '@weok/shared';
import { SECTION_ICON } from './icons.tsx';
import { bounceDuration, layout, POSE_KEYS } from './scene.ts';
import type { Ball, Pose } from './scene.ts';
import { useLongPress } from './useLongPress.ts';

const INK = '#1A1A1A';
const CREAM = '#EEEBE4';
const RED = '#D7261E';
/** Share of the remaining distance covered per 60 Hz frame. */
const EASE = 0.12;

export interface BallSpec {
  key: string;
  pose: Pose;
  /** Accessible name. */
  label: string;
  /** Drawn inside the ball: a section icon, or a short text such as a count. */
  icon?: SectionId;
  text?: string;
  /** Drawn under the ball. `initial` captions are a person's initial (bold, 10 px). */
  caption?: string;
  captionKind?: 'initial' | 'name';
  onTap?: () => void;
  onHold?: () => void;
}

function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(() => matchMedia('(prefers-reduced-motion: reduce)').matches);
  useEffect(() => {
    const query = matchMedia('(prefers-reduced-motion: reduce)');
    const update = () => setReduced(query.matches);
    query.addEventListener('change', update);
    return () => query.removeEventListener('change', update);
  }, []);
  return reduced;
}

function useViewport() {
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
 * A ball with lift bounces once: when it appears, or when it starts to have lift.
 */
function usePoses(specs: BallSpec[], calm: boolean) {
  const goal = useRef({ keys: '', poses: [] as Pose[] });
  goal.current = { keys: specs.map((spec) => spec.key).join('|'), poses: specs.map((spec) => spec.pose) };
  const still = useRef(calm);
  still.current = calm;
  const [frame, setFrame] = useState<{ keys: string; poses: Pose[]; since: number[] } | null>(null);

  useEffect(() => {
    let raf = 0;
    let last = performance.now();
    let current: { keys: string; poses: Pose[] } | null = null;
    /** Per ball: when its bounce began; null without lift, -Infinity once it has come to rest. */
    let bounces: (number | null)[] = [];
    const tick = (time: number) => {
      const { keys, poses: targets } = goal.current;
      const k = 1 - Math.pow(1 - EASE, Math.min(100, time - last) / (1000 / 60));
      let moved = current === null || current.keys !== keys;
      const from = moved ? targets : current!.poses;
      const poses = targets.map((target, index) => {
        const pose = { ...from[index]! };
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
      bounces = targets.map((target, index) => (target.lift > 0.5 ? (fresh ? time : (bounces[index] ?? time)) : null));
      const since = bounces.map((began) => (began === null ? Infinity : time - began));
      const bouncing = !still.current && since.some((elapsed) => elapsed < Infinity);
      if (moved || bouncing) setFrame({ keys, poses, since });
      // The frame just drawn was the resting one: this ball is finished.
      bounces = bounces.map((began, index) => (began !== null && time - began >= bounceDuration(targets[index]!.lift) ? -Infinity : began));
      last = time;
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, []);

  // Between a change of balls and the next animation frame, the old frame does not fit.
  return frame && frame.keys === goal.current.keys ? frame : null;
}

function BallView({ spec, ball, lineY }: { spec: BallSpec; ball: Ball; lineY: number }) {
  const press = useLongPress(spec.onHold ?? (() => {}), spec.onTap);
  const interactive = Boolean(spec.onTap || spec.onHold);
  const sunk = ball.sink > 0.02;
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
      {sunk && (
        <circle
          cx={ball.cx}
          cy={ball.cy}
          r={ball.r}
          fill={RED}
          opacity={0.45 * ball.sink}
          filter="url(#reflection-blur)"
          clipPath="url(#below-line)"
        />
      )}
      <g clipPath={sunk ? 'url(#above-line)' : undefined}>
        <circle
          cx={ball.cx}
          cy={ball.cy}
          r={ball.r}
          fill={ball.sink > 0.5 ? RED : INK}
          fillOpacity={1 - ball.empty}
          style={{ transition: 'fill 0.5s ease' }}
        />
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
            fill="none"
            stroke={ball.empty > 0.5 ? 'rgba(26,26,26,0.45)' : CREAM}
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
            fontSize={ball.r >= 54 ? 32 : ball.r >= 38 ? 28 : 24}
            fontWeight="300"
            style={{ fontVariantNumeric: 'tabular-nums' }}
          >
            {spec.text}
          </text>
        )}
      </g>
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

/**
 * @param lineAt where the horizon sits, as a share of the viewport height
 * @param gap space between neighbouring balls
 */
export function Horizon({ balls: specs, lineAt, gap }: { balls: BallSpec[]; lineAt: number; gap?: number }) {
  const { width, height } = useViewport();
  const calm = useReducedMotion();
  const frame = usePoses(specs, calm);
  const lineY = Math.round(height * lineAt);
  if (!frame) return null;
  const { balls, line } = layout(frame.poses, frame.since, width, lineY, calm, gap);

  return (
    <svg className="horizon" width={width} height={height} viewBox={`0 0 ${width} ${height}`}>
      <defs>
        <filter id="reflection-blur" x="-50%" y="-50%" width="200%" height="200%">
          <feGaussianBlur stdDeviation="6" />
        </filter>
        <clipPath id="above-line">
          <rect x={-200} y={-200} width={width + 400} height={lineY + 200} />
        </clipPath>
        <clipPath id="below-line">
          <rect x={-200} y={lineY} width={width + 400} height={160} />
        </clipPath>
      </defs>
      <path d={line} fill="none" stroke={INK} strokeOpacity="0.2" strokeWidth="1" />
      {balls.map((ball, index) => (
        <BallView key={specs[index]!.key} spec={specs[index]!} ball={ball} lineY={lineY} />
      ))}
    </svg>
  );
}
