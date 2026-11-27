import { useCallback, useEffect, useRef, useState } from 'react';
import type { CSSProperties, PointerEvent } from 'react';
import { JUMP_BASE_LIFT, JUMP_LIFT_PER_EXTRA } from '@weok/shared';
import type { ExerciseSummary, PoolWorkout, SportStat, StatsPeriod, Workout } from '@weok/shared';
import { api } from './api.ts';
import { Horizon } from './Horizon.tsx';
import type { BallSpec } from './Horizon.tsx';
import { Icon } from './icons.tsx';
import { useForeground, useLive } from './live.ts';
import { navigate } from './nav.ts';
import type { Pose } from './scene.ts';
import { Sheet } from './Sheet.tsx';
import { formatWhen, WEEKDAYS, weekdayOf } from './time.ts';
import { useLongPress } from './useLongPress.ts';

/** The horizon sits at 480 of 844 px on this page. */
const LINE_AT = 480 / 844;
const GAP = 48;
/** Size = raw count: the balls share this much width (by how many are shown), in proportion to their counts. */
const SHARED_WIDTH = [0, 120, 216, 264, 280];
const MIN_DIAMETER = 56;
const MAX_DIAMETER = 160;
/** A count of zero is a small empty ring. */
const ZERO_RADIUS = 16;
/** Past the target a ball jumps higher, up to this many extra workouts. */
const MAX_EXTRA = 3;
const MAX_SPORTS = 4;
/** The pool shows this many balls; the rest wait above, out of sight. */
const POOL_PILE = 4;
/** A pool ball dragged further than this sideways is given to that side's person. */
const SWIPE_PX = 64;
const FLY_OUT_MS = 180;

type Person = { id: string; initial: string };

/** Ball poses for a set of counts; `targets` marks whose weekly target makes them jump. */
function poses(counts: number[], targets: (number | null)[] = []): Pose[] {
  const sum = counts.reduce((total, count) => total + count, 0);
  const width = SHARED_WIDTH[Math.min(counts.length, SHARED_WIDTH.length - 1)]!;
  return counts.map((count, index) => {
    if (count === 0) return { r: ZERO_RADIUS, sink: 0, lift: 0, empty: 1 };
    const target = targets[index];
    const reached = target != null && target > 0 && count >= target;
    return {
      r: Math.min(MAX_DIAMETER, Math.max(MIN_DIAMETER, (count / sum) * width)) / 2,
      sink: 0,
      lift: reached ? JUMP_BASE_LIFT + JUMP_LIFT_PER_EXTRA * Math.min(MAX_EXTRA, count - target) : 0,
      empty: 0,
    };
  });
}

const when = (workout: { date: string; time: string | null }, today: string) =>
  `${formatWhen(workout.date, today)}${workout.time ? ` ${workout.time}` : ''}`;

/**
 * The pool: workouts found in the calendar that nobody has been given yet. They fall in
 * from above when the page opens. Swiping the front ball left gives it to the person on
 * the left of the page, right to the person on the right, and up (back where it came
 * from) says it is not a workout at all; a tap offers the same as buttons.
 */
function Pool(props: {
  items: PoolWorkout[];
  today: string;
  left: Person;
  right: Person | null;
  onAssign: (item: PoolWorkout, memberId: string) => void;
  onIgnore: (item: PoolWorkout) => void;
  onOpen: (item: PoolWorkout) => void;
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
    // A tap (or Enter): choose with buttons instead.
    onClick: () => {
      if (!moved.current) props.onOpen(front);
    },
  };
  const leaning = Math.abs(drag.x) > 8 ? towards(drag.x) : null;
  const leavingUp = drag.y < -8;
  const count = props.items.length;

  return (
    <div className="pool">
      <div className="pool-row">
        <span className={leaning === props.left ? 'pool-side on' : 'pool-side'}>{props.left.initial}</span>
        <div className="pool-pile">
          {props.items.slice(0, POOL_PILE).map((item, index) => (
            <div key={item.id} className="pool-slot" style={{ '--i': index } as CSSProperties}>
              {index === 0 ? (
                <button
                  className={held ? 'pool-ball held' : 'pool-ball'}
                  style={{ transform: `translate(${drag.x}px, ${drag.y}px)` }}
                  aria-label={`${count} ${count === 1 ? 'workout' : 'workouts'} to sort. ${item.title}, ${when(item, props.today)}. Swipe left for ${props.left.initial}${props.right ? `, right for ${props.right.initial}` : ''}, up if it is not a workout, or tap to choose`}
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

function WorkoutRow({ workout, today, onHold }: { workout: Workout; today: string; onHold?: () => void }) {
  const press = useLongPress(onHold ?? (() => {}));
  return (
    <div className="row" {...(onHold ? press : {})}>
      <span className="value day">{WEEKDAYS[weekdayOf(workout.date) - 1]}</span>
      <span className="grow">
        {workout.title}
        {!workout.done && <span className="value"> · booked {when(workout, today).toLowerCase()}</span>}
      </span>
    </div>
  );
}

type Mode = { kind: 'person'; id: string } | { kind: 'last' } | { kind: 'sports' };
/** `week` is whose week is listed; `owner` whose the workout is now (null: in the pool). */
type Open = { sheet: 'week'; person: string } | { sheet: 'assign'; workout: PoolWorkout | Workout; owner: string | null } | null;

export function Exercise() {
  const [data, setData] = useState<ExerciseSummary | undefined>(undefined);
  const [mode, setMode] = useState<Mode | null>(null);
  const [period, setPeriod] = useState<StatsPeriod>('M');
  const [stats, setStats] = useState<SportStat[]>([]);
  const [open, setOpen] = useState<Open>(null);

  const load = useCallback(async () => {
    await api.exercise().then(setData, () => {});
    await api.sportStats(period).then((result) => setStats(result.sports), () => {});
  }, [period]);
  useEffect(() => void load(), [load]);
  // Opening the page reads the linked calendars; what changed arrives as an event.
  useEffect(() => void api.refreshCalendars().catch(() => {}), []);
  useForeground(() => void load());
  useLive((event) => {
    if (event.type.startsWith('workout.') || event.type.startsWith('sport.') || event.type === 'member.updated' || event.type === 'calendar.synced') void load();
  });

  if (!data) return <main className="screen page" />;
  const { me, others, pool } = data;
  // Compare with the partner by default; alone, with last week.
  const current: Mode = mode ?? (others[0] ? { kind: 'person', id: others[0].id } : { kind: 'last' });
  const other = current.kind === 'person' ? others.find((member) => member.id === current.id) : undefined;
  const people: Person[] = [me, ...others];

  const assign = async (id: string, memberId: string) => {
    // Out of the pool at once; the server's answer follows.
    setData((shown) => shown && { ...shown, pool: shown.pool.filter((workout) => workout.id !== id) });
    await api.assignWorkout(id, memberId).catch(() => {});
    await load();
  };

  const ignore = async (id: string) => {
    setData((shown) => shown && { ...shown, pool: shown.pool.filter((workout) => workout.id !== id) });
    await api.ignoreWorkout(id).catch(() => {});
    await load();
  };

  // Tapping your own ball shows your week. Nothing is logged by hand: workouts come from the calendar.
  const mine = { onTap: () => setOpen({ sheet: 'week', person: me.id }) };
  let balls: BallSpec[];
  if (current.kind === 'sports') {
    const top = stats.slice(0, MAX_SPORTS);
    const sized = poses(top.map((stat) => stat.count));
    balls = top.map((stat, index) => ({
      key: `sport:${stat.name}`,
      pose: sized[index]!,
      label: `${stat.name}: ${stat.count} times`,
      text: String(stat.count),
      caption: stat.name,
    }));
  } else if (other) {
    const sized = poses([me.thisWeek, other.thisWeek], [me.target, other.target]);
    balls = [
      {
        key: 'me',
        pose: sized[0]!,
        label: `${me.initial}: ${me.thisWeek} this week – tap to see the week`,
        text: String(me.thisWeek),
        caption: me.initial,
        captionKind: 'initial',
        ...mine,
      },
      {
        key: `other:${other.id}`,
        pose: sized[1]!,
        label: `${other.initial}: ${other.thisWeek} this week – tap to see the week`,
        // The partner's ball (and the initial under it) shows their week the same way.
        onTap: () => setOpen({ sheet: 'week', person: other.id }),
        text: String(other.thisWeek),
        caption: other.initial,
        captionKind: 'initial',
      },
    ];
  } else {
    const sized = poses([me.thisWeek, me.lastWeek], [me.target]);
    balls = [
      {
        key: 'me',
        pose: sized[0]!,
        label: `This week: ${me.thisWeek} – tap to see the week`,
        text: String(me.thisWeek),
        caption: 'This week',
        ...mine,
      },
      { key: 'last', pose: sized[1]!, label: `Last week: ${me.lastWeek}`, text: String(me.lastWeek), caption: 'Last week' },
    ];
  }

  const tab = (label: string, target: Mode, selected: boolean) => (
    <button key={label} role="tab" aria-selected={selected} className={selected ? 'tab on' : 'tab'} onClick={() => setMode(target)}>
      {label}
    </button>
  );

  return (
    <main className="home">
      <Horizon balls={balls} lineAt={LINE_AT} gap={GAP} />
      <button className="back" aria-label="Back" onClick={() => navigate('/')}>
        <Icon name="back" size={22} />
      </button>
      <span className="page-icon" aria-hidden="true">
        <Icon name="exercise" size={22} />
      </span>

      {/* Same order as the two balls: you on the left, the person you compare with on the right. */}
      {current.kind !== 'sports' && (
        <Pool
          items={pool}
          today={data.today}
          left={me}
          right={other ?? others[0] ?? null}
          onAssign={(workout, memberId) => void assign(workout.id, memberId)}
          onIgnore={(workout) => void ignore(workout.id)}
          onOpen={(workout) => setOpen({ sheet: 'assign', workout, owner: null })}
        />
      )}

      {current.kind === 'sports' && (
        <div className="tabs periods" role="tablist" aria-label="Period">
          {(['W', 'M', 'Y'] as const).map((value) => (
            <button key={value} role="tab" aria-selected={period === value} className={period === value ? 'tab on' : 'tab'} onClick={() => setPeriod(value)}>
              {value}
            </button>
          ))}
        </div>
      )}

      <div className="tabs compare" role="tablist" aria-label="Compare with">
        {others.map((member) => tab(member.initial, { kind: 'person', id: member.id }, other?.id === member.id))}
        {tab('Last week', { kind: 'last' }, current.kind === 'last' || (current.kind === 'person' && !other))}
        {tab('Sports', { kind: 'sports' }, current.kind === 'sports')}
      </div>

      {open?.sheet === 'week' &&
        (() => {
          // Your own week, or the week of someone else in the home: the same list.
          const shown = open.person === me.id ? me : others.find((member) => member.id === open.person);
          if (!shown) return null;
          const title = shown === me ? 'This week' : `${shown.initial} · This week`;
          return (
            <Sheet label={title} onClose={() => setOpen(null)}>
              <p className="sheet-title">{title}</p>
              <div className="rows flush">
                {shown.workouts.map((workout) => (
                  <WorkoutRow
                    key={workout.id}
                    workout={workout}
                    today={data.today}
                    onHold={workout.fromCalendar ? () => setOpen({ sheet: 'assign', workout, owner: shown.id }) : undefined}
                  />
                ))}
                {shown.workouts.length === 0 && <p className="hint">Nothing yet. Workouts come from the sport calendar.</p>}
                {shown.workouts.some((workout) => workout.fromCalendar) && (
                  <p className="hint">{shown === me ? 'Not yours' : `Not ${shown.initial}’s`}, or not a workout? Hold it.</p>
                )}
              </div>
            </Sheet>
          );
        })()}
      {open?.sheet === 'assign' && (
        <Sheet label="Whose workout is it?" onClose={() => setOpen(open.owner ? { sheet: 'week', person: open.owner } : null)}>
          <p className="sheet-title full">{open.workout.title}</p>
          <p className="hint">
            {open.workout.sport !== open.workout.title && `${open.workout.sport} · `}
            {when(open.workout, data.today)}
          </p>
          <div className="chips">
            {people
              .filter((person) => person.id !== open.owner)
              .map((person) => (
                <button
                  key={person.id}
                  className="chip"
                  aria-label={`Give it to ${person.initial}`}
                  onClick={() => {
                    setOpen(null);
                    void assign(open.workout.id, person.id);
                  }}
                >
                  {person.initial}
                </button>
              ))}
          </div>
          <button
            className="quiet not-a-workout"
            onClick={() => {
              setOpen(null);
              void ignore(open.workout.id);
            }}
          >
            Not a workout
          </button>
        </Sheet>
      )}
    </main>
  );
}
