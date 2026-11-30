import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { CSSProperties, FormEvent, PointerEvent, ReactNode } from 'react';
import { exerciseBall } from '@weok/shared';
import type { ExerciseSummary, Me, StatsPeriod, Workout } from '@weok/shared';
import { api } from './api.ts';
import { DemoNote } from './demo.tsx';
import { AddWorkoutSheet, DemoAddButton } from './DemoAdd.tsx';
import { Horizon, useReducedMotion, useViewport } from './Horizon.tsx';
import type { BallSpec } from './Horizon.tsx';
import { Icon } from './icons.tsx';
import { useForeground, useLive } from './live.ts';
import { goBack, navigate } from './nav.ts';
import type { Pose } from './scene.ts';
import { Sheet } from './Sheet.tsx';
import { StudioEditor } from './Sports.tsx';
import { formatWhen, shortDate, WEEKDAYS, weekdayOf } from './time.ts';
import { InfoButton, useTip } from './Tips.tsx';
import { useLongPress } from './useLongPress.ts';

/** The horizon sits at 480 of 844 px on this page, or lower when the balls need more room. */
const LINE_AT = 480 / 844;
/** Space kept between the pool's area and the top of the tallest ball. */
const ROOM_ABOVE = 20;
/** Share of the remaining distance the line covers per 60 Hz frame when it moves: short and calm. */
const LINE_EASE = 0.16;
const GAP = 48;
/** The pool shows this many balls; the rest wait above, out of sight. */
const POOL_PILE = 4;
/** A pool ball dragged further than this is given to that side's person (or, upwards, put aside). */
const SWIPE_PX = 64;
const FLY_OUT_MS = 180;

const PERIODS = ['W', 'M', 'Y'] as const;
const THIS: Record<StatsPeriod, string> = { W: 'This week', M: 'This month', Y: 'This year' };
const LAST: Record<StatsPeriod, string> = { W: 'Last week', M: 'Last month', Y: 'Last year' };

type Person = { id: string; initial: string };

/**
 * The pose of the ball for a count. Its size comes from the count alone
 * (`exerciseBall` in shared): the same in every view and period, whatever stands next to it.
 */
function pose(count: number, target: number | null = null): Pose {
  const ball = exerciseBall(count, target);
  return { r: ball.diameter / 2, sink: 0, lift: ball.lift, empty: ball.empty ? 1 : 0 };
}

const when = (workout: { date: string; time: string | null }, today: string) =>
  `${formatWhen(workout.date, today)}${workout.time ? ` ${workout.time}` : ''}`;

/**
 * The pool: workouts found in the calendar that nobody has been given yet. They fall in
 * from above when the page opens. Swiping the front ball left gives it to the person on
 * the left of the page, right to the person on the right, and up (back where it came
 * from) says it is not a workout at all. Like every ball, a tap lists what it counts.
 */
function Pool(props: {
  items: Workout[];
  today: string;
  left: Person;
  right: Person | null;
  onAssign: (item: Workout, memberId: string) => void;
  onIgnore: (item: Workout) => void;
  onOpen: () => void;
}) {
  // The ball follows the finger along one axis: sideways, or up.
  const [drag, setDrag] = useState({ x: 0, y: 0 });
  const [held, setHeld] = useState(false);
  const start = useRef<{ x: number; y: number } | null>(null);
  const moved = useRef(false);
  const front = props.items[0];
  if (!front) return null;
  const towards = (dx: number) => (dx < 0 || !props.right ? props.left : props.right);

  const handlers = {
    onPointerDown: (event: PointerEvent<HTMLButtonElement>) => {
      event.currentTarget.setPointerCapture(event.pointerId);
      start.current = { x: event.clientX, y: event.clientY };
      moved.current = false;
      setHeld(true);
    },
    onPointerMove: (event: PointerEvent) => {
      if (start.current === null) return;
      const [dx, dy] = [event.clientX - start.current.x, event.clientY - start.current.y];
      if (Math.abs(dx) > 8 || Math.abs(dy) > 8) moved.current = true;
      setDrag(dy < 0 && -dy > Math.abs(dx) ? { x: 0, y: dy } : { x: dx, y: 0 });
    },
    onPointerUp: () => {
      if (start.current === null) return;
      start.current = null;
      setHeld(false);
      const rest = { x: 0, y: 0 };
      if (drag.y <= -SWIPE_PX) {
        setDrag({ x: 0, y: -360 });
        setTimeout(() => {
          setDrag(rest);
          props.onIgnore(front);
        }, FLY_OUT_MS);
      } else if (Math.abs(drag.x) >= SWIPE_PX) {
        const person = towards(drag.x);
        setDrag({ x: Math.sign(drag.x) * 260, y: 0 });
        setTimeout(() => {
          setDrag(rest);
          props.onAssign(front, person.id);
        }, FLY_OUT_MS);
      } else {
        setDrag(rest);
      }
    },
    onPointerCancel: () => {
      start.current = null;
      setHeld(false);
      setDrag({ x: 0, y: 0 });
    },
    // A tap (or Enter): the list of everything in the pool.
    onClick: () => {
      if (!moved.current) props.onOpen();
    },
  };
  const leaning = Math.abs(drag.x) > 8 ? towards(drag.x) : null;
  const leavingUp = drag.y < -8;
  const count = props.items.length;

  return (
    <div className="pool">
      <div className="pool-row">
        {/* In a home of one there are no sides: sideways, either way, is mine. */}
        <span className={leaning === props.left ? 'pool-side on' : 'pool-side'}>{props.right ? props.left.initial : ''}</span>
        <div className="pool-pile">
          {props.items.slice(0, POOL_PILE).map((item, index) => (
            <div key={item.id} className="pool-slot" style={{ '--i': index } as CSSProperties}>
              {index === 0 ? (
                <button
                  className={held ? 'pool-ball held' : 'pool-ball'}
                  style={{ transform: `translate(${drag.x}px, ${drag.y}px)` }}
                  aria-label={`${count} unassigned ${count === 1 ? 'workout' : 'workouts'}. ${item.title}, ${when(item, props.today)}. ${props.right ? `Swipe left for ${props.left.initial}, right for ${props.right.initial}` : 'Swipe sideways for mine'}, up if it is not a workout, or tap to see them all`}
                  {...handlers}
                >
                  {count}
                </button>
              ) : (
                <span className="pool-ball behind" aria-hidden="true" />
              )}
            </div>
          ))}
        </div>
        <span className={props.right && leaning === props.right ? 'pool-side on' : 'pool-side'}>{props.right?.initial}</span>
      </div>
      {/* The event's own title: it is what tells two bookings of the same sport apart. */}
      <p className="pool-caption">{leavingUp ? 'Not a workout' : front.title}</p>
      <p className="pool-caption when">{when(front, props.today)}</p>
    </div>
  );
}

/** One workout in a ball's list: day, full title and time, and whose it is. Hold it to change that. */
function WorkoutRow({ workout, dated, onHold }: { workout: Workout; dated: boolean; onHold?: () => void }) {
  const press = useLongPress(onHold ?? (() => {}));
  const owner = workout.owner ?? 'unassigned';
  return (
    <div
      className="row workout"
      tabIndex={onHold ? 0 : undefined}
      aria-label={`${workout.title}, ${shortDate(workout.date)}${workout.time ? ` ${workout.time}` : ''}, ${owner}${onHold ? '. Hold to change whose it is' : ''}`}
      onKeyDown={onHold ? (event) => event.key === 'Enter' && onHold() : undefined}
      {...(onHold ? press : {})}
    >
      <span className={dated ? 'value day dated' : 'value day'}>{dated ? shortDate(workout.date) : WEEKDAYS[weekdayOf(workout.date) - 1]}</span>
      <span className="grow">
        {workout.title}
        {workout.time && <span className="value"> · {workout.time}</span>}
        {!workout.done && <span className="value"> · booked</span>}
      </span>
      <span className={workout.owner ? 'who' : 'who none'}>{workout.owner ?? '–'}</span>
    </div>
  );
}

/** A number that follows its target over a few frames (at once with Reduce Motion). */
function useEased(target: number): number {
  const calm = useReducedMotion();
  const [value, setValue] = useState(target);
  const current = useRef(target);
  useEffect(() => {
    if (calm) {
      current.current = target;
      return setValue(target);
    }
    let raf = 0;
    let last = performance.now();
    const step = (time: number) => {
      const k = 1 - Math.pow(1 - LINE_EASE, Math.min(100, time - last) / (1000 / 60));
      last = time;
      let next = current.current + (target - current.current) * k;
      if (Math.abs(target - next) < 0.5) next = target;
      current.current = next;
      setValue(next);
      if (next !== target) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [target, calm]);
  return value;
}

/**
 * The page under the sheets: the pool's area at the top, then room for the tallest ball
 * shown (with its jump), then the horizon line, then the selectors. Ball sizes are
 * absolute, so room is made instead: the line sits at its usual place or lower, as far
 * below the pool as the tallest ball needs. When that makes the page taller than the
 * screen, the page scrolls. The line moves to a new place with a short, calm transition.
 */
function Stage({ balls, below = 0, children }: { balls: BallSpec[]; below?: number; children: ReactNode }) {
  const { width, height } = useViewport();
  const probe = useRef<HTMLSpanElement>(null);
  const [poolBottom, setPoolBottom] = useState(292);
  // Where the pool's fixed area ends depends on the phone's safe area: measured, not assumed.
  useLayoutEffect(() => {
    if (probe.current) setPoolBottom(probe.current.offsetTop + probe.current.offsetHeight);
  }, [width, height]);

  const usual = Math.round(height * LINE_AT);
  const tallest = Math.max(0, ...balls.map((ball) => 2 * ball.pose.r + ball.pose.lift));
  // `below`: room for something that sits right under the pool (the demo's note).
  const line = Math.round(useEased(Math.max(usual, Math.ceil(poolBottom + below + ROOM_ABOVE + tallest))));
  // Everything below the line keeps its distance from it.
  const pageHeight = line + (height - usual);
  return (
    <div className="exercise-page" style={{ height: pageHeight }}>
      <span className="pool-probe" ref={probe} aria-hidden="true" />
      {/* Sizes are absolute, so in any view the balls may not fit sideways either: then the strip scrolls. */}
      <Horizon balls={balls} lineAt={LINE_AT} lineY={line} height={pageHeight} gap={GAP} scroll />
      {children}
    </div>
  );
}

/** A studio that is not in the list yet: typed in. */
function NewStudio({ onSubmit }: { onSubmit: (name: string) => void }) {
  const [name, setName] = useState('');
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (name.trim()) onSubmit(name.trim());
  };
  return (
    <form className="sheet-row" onSubmit={submit}>
      <Icon name="exercise" size={20} />
      <input aria-label="Another studio" placeholder="Another studio" value={name} onChange={(event) => setName(event.target.value)} maxLength={60} enterKeyHint="done" />
      <button className="ring small" aria-label="Use this studio">
        <Icon name="plus" size={14} />
      </button>
    </form>
  );
}

type Compare = { kind: 'person'; id: string } | { kind: 'last' } | { kind: 'sports' };
/** Something countable on the page: a ball, or the pool. A tap lists exactly these workouts. */
type Counted = { title: string; workouts: Workout[]; dated: boolean };
/** `list` names what is listed (a key of the page's lists); `back` is the list a sheet returns to. */
type Open =
  | { sheet: 'list'; list: string }
  | { sheet: 'assign'; workout: Workout; back: string }
  /** One workout's studio. */
  | { sheet: 'place'; workout: Workout; back: string }
  /** A studio itself: rename or merge. */
  | { sheet: 'studio'; id: string }
  /** Demo only: a workout by hand. */
  | { sheet: 'add' }
  | null;

/** Height kept free under the pool for the demo's note. */
const DEMO_NOTE_ROOM = 72;

export function Exercise({ me: member, onChanged }: { me: Me; onChanged: () => void }) {
  const demo = member.home.demo;
  const [data, setData] = useState<ExerciseSummary | undefined>(undefined);
  // Two independent choices: what to compare with, and over which period.
  const [compare, setCompare] = useState<Compare | null>(null);
  const [period, setPeriod] = useState<StatsPeriod>('W');
  const [open, setOpen] = useState<Open>(null);

  const load = useCallback(() => api.exercise(period).then(setData, () => {}), [period]);
  useEffect(() => void load(), [load]);
  // Opening the page reads the linked calendars; what changed arrives as an event.
  // (A demo home has no calendar: there workouts are added by hand, with +.)
  useEffect(() => void (demo || api.refreshCalendars().catch(() => {})), [demo]);
  useForeground(() => void load());
  useLive((event) => {
    if (event.type.startsWith('workout.') || event.type.startsWith('studio.') || event.type === 'member.updated' || event.type === 'calendar.synced') void load();
  });

  const tip = useTip('exercise', { me: member, onChanged, ready: data !== undefined });

  if (!data) return <main className="screen page" />;
  const { me, others, pool } = data;
  // Compare with the partner by default; alone, with the period before.
  const current: Compare = compare ?? (others[0] ? { kind: 'person', id: others[0].id } : { kind: 'last' });
  const other = current.kind === 'person' ? others.find((member) => member.id === current.id) : undefined;
  const shown = data.period;
  const dated = shown !== 'W';
  const people: Person[] = [me, ...others];

  const change = async (request: Promise<unknown>, id: string) => {
    // Out of the pool at once; the server's answer follows.
    setData((seen) => seen && { ...seen, pool: seen.pool.filter((workout) => workout.id !== id) });
    await request.catch(() => {});
    await load();
  };
  const assign = (id: string, memberId: string) => void change(api.assignWorkout(id, memberId), id);
  const ignore = (id: string) => void change(api.ignoreWorkout(id), id);
  const place = (id: string, to: { studioId: string } | { name: string }) => void change(api.setWorkoutStudio(id, to), '');

  // Everything that carries a number, by key. A ball's number is the length of its list.
  const lists: Record<string, Counted> = { pool: { title: 'Unassigned', workouts: pool, dated: true } };
  const counted = (key: string, title: string, workouts: Workout[]) => {
    lists[key] = { title, workouts, dated };
    return { key, text: String(workouts.length), onTap: () => setOpen({ sheet: 'list', list: key }) };
  };
  // Only the week has a target to reach, so only then a ball can jump.
  const target = (person: { target: number | null }) => (shown === 'W' ? person.target : null);

  let balls: BallSpec[];
  if (current.kind === 'sports') {
    // One ball per studio of your own workouts in the period, the busiest first, from the
    // left. All of them: when they do not fit, the strip scrolls.
    const bySport = new Map<string, Workout[]>();
    for (const workout of me.now) {
      const key = workout.studioId ?? workout.sport.toLowerCase();
      bySport.set(key, [...(bySport.get(key) ?? []), workout]);
    }
    const top = [...bySport.values()].sort((a, b) => b.length - a.length || a[0]!.sport.localeCompare(b[0]!.sport));
    balls = top.map((workouts) => {
      const { sport: name, studioId } = workouts[0]!;
      return {
        ...counted(`sport:${studioId ?? name.toLowerCase()}`, `${name} · ${THIS[shown]}`, workouts),
        pose: pose(workouts.length),
        label: `${name}: ${workouts.length} ${THIS[shown].toLowerCase()} – tap to see them, hold to rename or merge the studio`,
        caption: name,
        // Holding a studio's ball corrects the studio itself.
        onHold: studioId ? () => setOpen({ sheet: 'studio', id: studioId }) : undefined,
      };
    });
  } else if (other) {
    balls = [me, other].map((person) => ({
      ...counted(person === me ? 'me' : `other:${person.id}`, `${person.initial} · ${THIS[shown]}`, person.now),
      pose: pose(person.now.length, target(person)),
      label: `${person.initial}: ${person.now.length} ${THIS[shown].toLowerCase()} – tap to see them`,
      caption: person.initial,
      captionKind: 'initial' as const,
    }));
  } else {
    balls = [
      { ...counted('me', THIS[shown], me.now), pose: pose(me.now.length, target(me)), label: `${THIS[shown]}: ${me.now.length} – tap to see them`, caption: THIS[shown] },
      { ...counted('before', LAST[shown], me.before), pose: pose(me.before.length), label: `${LAST[shown]}: ${me.before.length} – tap to see them`, caption: LAST[shown] },
    ];
  }

  const tab = (label: string, selected: boolean, onClick: () => void, name = label) => (
    <button key={label} role="tab" aria-selected={selected} aria-label={name} className={selected ? 'tab on' : 'tab'} onClick={onClick}>
      {label}
    </button>
  );
  const listed = open?.sheet === 'list' ? lists[open.list] : undefined;

  return (
    <main className="home exercise">
      <Stage balls={balls} below={demo ? DEMO_NOTE_ROOM : 0}>
      <button className="back" aria-label="Back" onClick={() => goBack('/')}>
        <Icon name="back" size={22} />
      </button>
      <InfoButton onClick={tip.show} />
      <button className="page-icon" aria-label="Exercise settings" onClick={() => navigate('/exercise/settings')}>
        <Icon name="exercise" size={22} />
      </button>

      {/* In every view. Same order as the two balls: you on the left, the other person on the right. */}
      <Pool
        items={pool}
        today={data.today}
        left={me}
        right={other ?? others[0] ?? null}
        onAssign={(workout, memberId) => assign(workout.id, memberId)}
        onIgnore={(workout) => ignore(workout.id)}
        onOpen={() => setOpen({ sheet: 'list', list: 'pool' })}
      />

      {demo && (
        <DemoNote className="under-pool">
          {others.length > 0
            ? 'In weokk, sport bookings come straight from your shared calendar. In this demo, add them by hand with +.'
            : 'Swipe a ball sideways: it’s yours. Swipe up: not a workout. In weokk, bookings come from your calendar; here, add them with +.'}
        </DemoNote>
      )}

      <div className="tabs periods" role="tablist" aria-label="Period">
        {PERIODS.map((value) => tab(value, period === value, () => setPeriod(value), THIS[value]))}
      </div>
      <div className="tabs compare" role="tablist" aria-label="Compare with">
        {others.map((member) => tab(member.initial, other?.id === member.id, () => setCompare({ kind: 'person', id: member.id })))}
        {tab('Last', current.kind === 'last' || (current.kind === 'person' && !other), () => setCompare({ kind: 'last' }), LAST[shown])}
        {tab('Sports', current.kind === 'sports', () => setCompare({ kind: 'sports' }))}
      </div>
      </Stage>
      {demo && <DemoAddButton label="Add a workout" className="over-tabs" onClick={() => setOpen({ sheet: 'add' })} />}
      {open?.sheet === 'add' && (
        <AddWorkoutSheet
          today={data.today}
          studios={data.studios.map((studio) => studio.name)}
          onClose={() => setOpen(null)}
          onAdded={() => {
            setOpen(null);
            void load();
          }}
        />
      )}
      {tip.card}

      {open?.sheet === 'list' && listed && (
        <Sheet label={listed.title} onClose={() => setOpen(null)}>
          <p className="sheet-title">{listed.title}</p>
          <div className="rows flush">
            {listed.workouts.map((workout) => (
              <WorkoutRow
                key={workout.id}
                workout={workout}
                dated={listed.dated}
                onHold={workout.fromCalendar ? () => setOpen({ sheet: 'assign', workout, back: open.list }) : undefined}
              />
            ))}
            {listed.workouts.length === 0 && <p className="hint">{demo ? 'Nothing here. Add a workout with +.' : 'Nothing here. Workouts come from the sport calendar.'}</p>}
            {listed.workouts.some((workout) => workout.fromCalendar) && <p className="hint">Hold a workout to say whose it is, or that it is not a workout.</p>}
          </div>
        </Sheet>
      )}
      {open?.sheet === 'assign' && (
        <Sheet label="Whose workout is it?" onClose={() => setOpen({ sheet: 'list', list: open.back })}>
          <p className="sheet-title full">{open.workout.title}</p>
          <p className="hint">
            {open.workout.sport !== open.workout.title && `${open.workout.sport} · `}
            {when(open.workout, data.today)} · {open.workout.owner ?? 'unassigned'}
          </p>
          <div className="chips">
            {people
              .filter((person) => person.id !== open.workout.ownerId)
              .map((person) => (
                <button
                  key={person.id}
                  className="chip"
                  aria-label={`Give it to ${person.initial}`}
                  onClick={() => {
                    setOpen({ sheet: 'list', list: open.back });
                    assign(open.workout.id, person.id);
                  }}
                >
                  {person.initial}
                </button>
              ))}
          </div>
          <button className="row short studio-row" onClick={() => setOpen({ sheet: 'place', workout: open.workout, back: open.back })}>
            <Icon name="exercise" />
            <span className="grow">Studio</span>
            <span className="value">{open.workout.sport}</span>
          </button>
          <button
            className="quiet not-a-workout"
            onClick={() => {
              setOpen({ sheet: 'list', list: open.back });
              ignore(open.workout.id);
            }}
          >
            Not a workout
          </button>
        </Sheet>
      )}
      {open?.sheet === 'place' && (
        <Sheet label="Which studio?" onClose={() => setOpen({ sheet: 'list', list: open.back })}>
          <p className="sheet-title full">{open.workout.title}</p>
          <p className="hint">Now at {open.workout.sport}. Choose another studio; every event with this title follows.</p>
          <div className="chips">
            {data.studios
              .filter((studio) => studio.id !== open.workout.studioId)
              .map((studio) => (
                <button
                  key={studio.id}
                  className="chip"
                  aria-label={`It was at ${studio.name}`}
                  onClick={() => {
                    setOpen({ sheet: 'list', list: open.back });
                    place(open.workout.id, { studioId: studio.id });
                  }}
                >
                  {studio.name}
                </button>
              ))}
          </div>
          <NewStudio
            onSubmit={(name) => {
              setOpen({ sheet: 'list', list: open.back });
              place(open.workout.id, { name });
            }}
          />
        </Sheet>
      )}
      {open?.sheet === 'studio' &&
        (() => {
          const studio = data.studios.find((entry) => entry.id === open.id);
          if (!studio) return null;
          const done = () => {
            setOpen(null);
            void load();
          };
          return (
            <Sheet label={studio.name} onClose={() => setOpen(null)}>
              <p className="sheet-title">{studio.name}</p>
              <StudioEditor key={studio.id} studio={studio} studios={data.studios} onDone={done} />
            </Sheet>
          );
        })()}
    </main>
  );
}
