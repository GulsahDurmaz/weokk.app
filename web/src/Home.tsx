import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import type { Circle, SectionId } from '@weok/shared';
import { api } from './api.ts';
import { SECTION_ICON } from './icons.tsx';
import { useForeground, useLive } from './live.ts';
import { navigate } from './nav.ts';
import { layout, POSE_KEYS, targetPose } from './scene.ts';
import type { Pose } from './scene.ts';

const INK = '#1A1A1A';
const CREAM = '#EEEBE4';
const RED = '#D7261E';
/** The horizon sits at 460 of 844 px in the designs. */
const LINE_AT = 460 / 844;
/** Share of the remaining distance covered per 60 Hz frame. */
const EASE = 0.12;

const LABEL = { meals: 'Meals', shopping: 'Shopping', exercise: 'Exercise', events: 'Events and our time' };
const STATE_LABEL = {
  empty: ' – start here',
  sinking: ' – needs attention',
  normal: '',
  pressing: ' – full',
  jumping: ' – weekly target reached',
};

/** Sections that have a page so far; their circles are buttons. */
const PAGE: Partial<Record<SectionId, string>> = { meals: '/meals', shopping: '/shopping' };

// Dev-only: a panel that fakes the sections' data. The condition is a build-time
// constant, so production builds contain neither the panel nor its import.
const DevPanel = import.meta.env.DEV ? lazy(() => import('./DevPanel.tsx')) : null;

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
 * Eases every circle towards its target pose, frame by frame. Re-renders only while
 * something is moving or bouncing. The first frame starts at the target (no intro).
 */
function usePoses(circles: Circle[] | undefined, calm: boolean) {
  const targets = useRef<Pose[] | undefined>(undefined);
  targets.current = circles?.map(targetPose);
  const still = useRef(calm);
  still.current = calm;
  const [frame, setFrame] = useState<{ poses: Pose[]; time: number } | null>(null);

  useEffect(() => {
    let raf = 0;
    let last = performance.now();
    let current: Pose[] | null = null;
    const tick = (time: number) => {
      const goal = targets.current;
      if (goal) {
        const k = 1 - Math.pow(1 - EASE, Math.min(100, time - last) / (1000 / 60));
        let moved = current === null;
        const from: Pose[] = current ?? goal;
        current = goal.map((target, index) => {
          const pose = { ...from[index]! };
          for (const key of POSE_KEYS) {
            let value = pose[key] + (target[key] - pose[key]) * k;
            if (Math.abs(target[key] - value) < 0.01) value = target[key];
            if (value !== pose[key]) moved = true;
            pose[key] = value;
          }
          return pose;
        });
        const bouncing = !still.current && current.some((pose) => pose.lift > 0.5);
        if (moved || bouncing) setFrame({ poses: current, time });
      }
      last = time;
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, []);

  return frame;
}

function Horizon({ circles }: { circles: Circle[] | undefined }) {
  const { width, height } = useViewport();
  const calm = useReducedMotion();
  const frame = usePoses(circles, calm);
  const lineY = Math.round(height * LINE_AT);
  if (!frame || !circles) return null;
  const { balls, line } = layout(frame.poses, frame.time, width, lineY, calm);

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
      {balls.map((ball, index) => {
        const circle = circles[index]!;
        const sunk = ball.sink > 0.02;
        const scale = ball.iconSize / 24;
        const page = PAGE[circle.section];
        return (
          <g
            key={circle.section}
            role={page ? 'button' : 'img'}
            tabIndex={page ? 0 : undefined}
            aria-label={LABEL[circle.section] + STATE_LABEL[circle.state]}
            style={page ? { cursor: 'pointer' } : undefined}
            onClick={page ? () => navigate(page) : undefined}
            onKeyDown={page ? (event) => event.key === 'Enter' && navigate(page) : undefined}
          >
            {ball.shadow && (
              <ellipse cx={ball.cx} cy={lineY} rx={ball.shadow.rx} ry="4" fill={INK} opacity={ball.shadow.opacity} />
            )}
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
              <g
                transform={`translate(${ball.cx - ball.iconSize / 2} ${ball.iconY - ball.iconSize / 2}) scale(${scale})`}
                fill="none"
                stroke={ball.empty > 0.5 ? 'rgba(26,26,26,0.45)' : CREAM}
                strokeWidth={1.6 / scale}
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                {SECTION_ICON[circle.section].map((d) => (
                  <path key={d} d={d} />
                ))}
              </g>
            </g>
          </g>
        );
      })}
    </svg>
  );
}

/** How long the date must be held to open settings. */
const LONG_PRESS_MS = 500;

export function Home() {
  const [live, setLive] = useState<Circle[] | undefined>(undefined);
  const [faked, setFaked] = useState<Circle[] | null>(null);
  const load = () => void api.home().then((home) => setLive(home.circles), () => {});
  useEffect(load, []);
  useForeground(load);
  // Every write in the home is followed by the new circles.
  useLive((event) => {
    if (event.type === 'home.state') setLive(event.data.circles);
  });

  // Settings opens from the calendar page (milestone 7) and, as a shortcut, by holding the date.
  const hold = useRef(0);
  const release = () => clearTimeout(hold.current);
  const press = () => {
    release();
    hold.current = window.setTimeout(() => navigate('/settings'), LONG_PRESS_MS);
  };
  useEffect(() => release, []);

  return (
    <main className="home">
      <Horizon circles={faked ?? live} />
      {/* A tap opens the calendar once it exists (milestone 7); holding it opens settings.
          The partner's initial badge (top right, unread updates only) arrives with updates. */}
      <button
        className="today"
        aria-label="Open calendar. Hold for settings"
        onPointerDown={press}
        onPointerUp={release}
        onPointerLeave={release}
        onPointerCancel={release}
        onContextMenu={(event) => event.preventDefault()}
      >
        {new Date().getDate()}
      </button>
      {DevPanel && (
        <Suspense fallback={null}>
          <DevPanel onChange={setFaked} />
        </Suspense>
      )}
    </main>
  );
}
