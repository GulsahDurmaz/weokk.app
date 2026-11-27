// Geometry of the home screen: turns the four circles into positions, the dips they
// press into the horizon line, the bounce and the reflections. Ported from the reference
// prototype (docs/design/weok-design/screens/08-home-live-physics-prototype.html).
import { JUMP_BASE_LIFT, JUMP_LIFT_PER_EXTRA } from '@weok/shared';
import type { Circle, SectionId } from '@weok/shared';
import { SINK_DROP_RATIO } from './SinkingBall.tsx';

/** Smallest and largest radius of a resting circle, per section (size 0 → 1). */
const RADIUS: Record<SectionId, [number, number]> = {
  meals: [30, 50],
  shopping: [24, 80],
  exercise: [32, 56],
  events: [34, 52],
};
const EMPTY_RADIUS = 38;
const SINKING_RADIUS = 30;
/** A jumping circle grows this much per workout above target, up to a limit. */
const RADIUS_PER_EXTRA = 4;
const MAX_EXTRA_RADIUS = 16;

export const GAP = 14;
// (How far below the line a sunk circle's centre sits is the SinkingBall's SINK_DROP_RATIO.)
/** The line starts to dip under circles larger than this, by this much per pixel of radius. */
const PRESS_FROM_RADIUS = 28;
const PRESS_PER_RADIUS = 0.38;
/** The dip reaches this far beyond the circle on each side. */
const DIP_REACH = 18;
/** Share of the bounce spent on the ground at the end, squashing the line. */
const CONTACT = 0.24;
/** A jumping ball waits this long after appearing before its one bounce. */
const BOUNCE_DELAY = 350;
const bouncePeriod = (lift: number) => 900 + lift * 6;
/** How long a ball with this lift is in motion after it appears, in ms. */
export const bounceDuration = (lift: number) => BOUNCE_DELAY + bouncePeriod(lift);
const LANDING_EXTRA = 4;
const LANDING_PER_LIFT = 0.32;

/** What a circle is easing towards. Each number animates on its own. */
export interface Pose {
  r: number;
  /** 0 on the line … 1 sunk and red */
  sink: number;
  /** jump height in px */
  lift: number;
  /** 0 filled … 1 empty ring */
  empty: number;
  /** Rests on the line without pressing a dip into it, whatever its size. Not animated. */
  flat?: boolean;
}
export const POSE_KEYS = ['r', 'sink', 'lift', 'empty'] as const;

export function targetPose(circle: Circle): Pose {
  if (circle.state === 'empty') return { r: EMPTY_RADIUS, sink: 0, lift: 0, empty: 1 };
  if (circle.state === 'sinking') return { r: SINKING_RADIUS, sink: 1, lift: 0, empty: 0 };
  // Done: the same grey empty ring as a circle that has no data yet (same size, no dip).
  // What says "done" is drawn inside it: see the icon in Home.tsx.
  if (circle.state === 'done') return { r: EMPTY_RADIUS, sink: 0, lift: 0, empty: 1, flat: true };
  const [min, max] = RADIUS[circle.section];
  const jumping = circle.state === 'jumping';
  const extra = jumping ? Math.max(0, (circle.lift - JUMP_BASE_LIFT) / JUMP_LIFT_PER_EXTRA) : 0;
  return {
    r: min + (max - min) * circle.size + Math.min(MAX_EXTRA_RADIUS, RADIUS_PER_EXTRA * extra),
    sink: 0,
    lift: jumping ? circle.lift : 0,
    empty: 0,
  };
}

export interface Ball {
  cx: number;
  cy: number;
  r: number;
  sink: number;
  empty: number;
  /** Centre of the icon: the circle's centre, or the middle of the visible cap when sunk. */
  iconY: number;
  iconSize: number;
  /** Ground shadow under a ball in the air; null otherwise. */
  shadow: { rx: number; opacity: number } | null;
}

const pressDepth = (r: number) => Math.max(0, (r - PRESS_FROM_RADIUS) * PRESS_PER_RADIUS);

/**
 * Lays the circles out on the horizon at `lineY`, centred in `width` with a fixed gap.
 * A growing circle pushes the others aside and never shrinks them. When they are wider
 * than the screen, `Horizon` makes the row a strip that scrolls (it passes a wider `width`).
 * A ball with lift bounces exactly once: it leaves the line, lands, the line gives way
 * under it and springs back, and then it rests. `since` says for each ball how many ms
 * ago its bounce began. `calm` is Reduce Motion: no bounce at all.
 */
export function layout(poses: Pose[], since: number[], width: number, lineY: number, calm: boolean, gap = GAP) {
  const total = poses.reduce((sum, pose) => sum + 2 * pose.r, 0) + gap * (poses.length - 1);
  let x = (width - total) / 2;
  const dips: { cx: number; r: number; depth: number }[] = [];

  const balls = poses.map((pose, index): Ball => {
    const { r } = pose;
    const cx = x + r;
    const rest = pose.flat ? 0 : pressDepth(r) * (1 - pose.empty);
    let depth = rest * (1 - pose.sink);
    let height = 0;
    if (pose.lift > 0.5 && !calm) {
      const phase = ((since[index] ?? Infinity) - BOUNCE_DELAY) / bouncePeriod(pose.lift);
      if (phase >= 0 && phase < 1 - CONTACT) {
        const flight = phase / (1 - CONTACT);
        height = pose.lift * 4 * flight * (1 - flight);
        depth = rest * Math.max(0, 1 - height / 12);
      } else if (phase >= 1 - CONTACT && phase < 1) {
        // Landed: the line gives way and springs back.
        depth = rest + (LANDING_EXTRA + LANDING_PER_LIFT * pose.lift) * Math.sin((Math.PI * (phase - (1 - CONTACT))) / CONTACT);
      }
    }
    const bottom = lineY + depth + pose.sink * r * (1 + SINK_DROP_RATIO) - height;
    const cy = bottom - r;
    if (depth > 0.3) dips.push({ cx, r, depth });

    const airborne = Math.min(1, height / (pose.lift + 1));
    x += 2 * r + gap;
    return {
      cx,
      cy,
      r,
      sink: pose.sink,
      empty: pose.empty,
      iconY: cy + ((cy - r + lineY) / 2 - cy) * pose.sink,
      iconSize: Math.max(14, Math.min(32, r * 0.45)),
      shadow: height > 0.5 ? { rx: r * (0.75 - 0.35 * airborne), opacity: 0.14 * (1 - airborne * 0.7) } : null,
    };
  });

  // The horizon: straight, with a smooth dip under every pressing circle.
  let line = `M-10 ${lineY}`;
  let last = -10;
  for (const { cx, r, depth } of dips) {
    const a = Math.max(cx - (r + DIP_REACH), last);
    const b = cx + r + DIP_REACH;
    const y = lineY + depth;
    const n = (value: number) => value.toFixed(1);
    line +=
      `H${n(a)}C${n(a + (cx - a) * 0.45)} ${lineY} ${n(cx - (cx - a) * 0.35)} ${n(y)} ${n(cx)} ${n(y)}` +
      `C${n(cx + (b - cx) * 0.35)} ${n(y)} ${n(b - (b - cx) * 0.45)} ${lineY} ${n(b)} ${lineY}`;
    last = b;
  }
  line += `H${Math.max(last, width + 10)}`;

  return { balls, line };
}
