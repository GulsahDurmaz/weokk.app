import { useCallback, useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { JUMP_BASE_LIFT, JUMP_LIFT_PER_EXTRA } from '@weok/shared';
import type { ExerciseSummary, Sport, SportStat, StatsPeriod } from '@weok/shared';
import { api } from './api.ts';
import { Horizon } from './Horizon.tsx';
import type { BallSpec } from './Horizon.tsx';
import { Icon } from './icons.tsx';
import { useForeground, useLive } from './live.ts';
import { navigate } from './nav.ts';
import type { Pose } from './scene.ts';
import { Sheet } from './Sheet.tsx';
import { addDays, formatWhen, WEEKDAYS, weekdayOf } from './time.ts';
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

function SportButton({ sport, onLog, onRemove }: { sport: Sport; onLog: () => void; onRemove: () => void }) {
  const press = useLongPress(onRemove, onLog);
  return (
    <button className="item" aria-label={`Log ${sport.name}. Hold to remove this sport`} {...press}>
      <span className="sport-circle filled" />
      <span className="sport-name">{sport.name}</span>
    </button>
  );
}

/**
 * "Log today's workout" (design 21): tap one of your sports. No duration. Choosing a
 * later day (and optionally a time) books the workout instead.
 */
function LogSheet(props: {
  sports: Sport[];
  today: string;
  onLog: (sport: Sport, when: { date: string; time: string | null }) => void;
  onCreate: (name: string) => Promise<void>;
  onRemove: (sport: Sport) => void;
  onClose: () => void;
}) {
  const [creating, setCreating] = useState(props.sports.length === 0);
  const [name, setName] = useState('');
  const [date, setDate] = useState(props.today);
  const [time, setTime] = useState('');
  const booking = date > props.today;

  async function create(event: FormEvent) {
    event.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) return;
    setName('');
    setCreating(false);
    await props.onCreate(trimmed);
  }

  return (
    <Sheet label={booking ? 'Book a workout' : "Log today's workout"} onClose={props.onClose}>
      <div className="sport-grid">
        {props.sports.map((sport) => (
          <SportButton key={sport.id} sport={sport} onLog={() => props.onLog(sport, { date: date || props.today, time: booking && time ? time : null })} onRemove={() => props.onRemove(sport)} />
        ))}
        <button className="item" aria-label="Create a new sport" onClick={() => setCreating(true)}>
          <span className="sport-circle">
            <Icon name="plus" size={18} />
          </span>
        </button>
      </div>
      <div className="chips">
        <input
          type="date"
          className={booking ? 'chip on' : 'chip'}
          aria-label="Day – a later day books the workout"
          value={date}
          min={addDays(props.today, -7)}
          max={addDays(props.today, 60)}
          onChange={(event) => setDate(event.target.value)}
        />
        {booking && (
          <input type="time" className={time ? 'chip on' : 'chip'} aria-label="Time (optional)" value={time} onChange={(event) => setTime(event.target.value)} />
        )}
      </div>
      {creating && (
        <form className="sheet-row" onSubmit={create}>
          <Icon name="exercise" size={20} />
          <input aria-label="Sport" placeholder="Sport" value={name} onChange={(event) => setName(event.target.value)} maxLength={24} autoFocus enterKeyHint="done" />
          <button className="round" aria-label="Create">
            <Icon name="plus" size={18} />
          </button>
        </form>
      )}
    </Sheet>
  );
}

type Mode = { kind: 'person'; id: string } | { kind: 'last' } | { kind: 'sports' };
type Open = { sheet: 'log' } | { sheet: 'week' } | { sheet: 'sport'; sport: Sport } | null;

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
  useForeground(() => void load());
  useLive((event) => {
    if (event.type.startsWith('workout.') || event.type.startsWith('sport.') || event.type === 'member.updated' || event.type === 'calendar.synced') void load();
  });

  const act = async (request: Promise<unknown>) => {
    await request.catch(() => {});
    await load();
  };

  if (!data) return <main className="screen page" />;
  const { me, others } = data;
  // Compare with the partner by default; alone, with last week.
  const current: Mode = mode ?? (others[0] ? { kind: 'person', id: others[0].id } : { kind: 'last' });
  const other = current.kind === 'person' ? others.find((member) => member.id === current.id) : undefined;

  const mine = { onTap: () => setOpen({ sheet: 'log' }), onHold: () => setOpen({ sheet: 'week' }) };
  let balls: BallSpec[];
  if (current.kind === 'sports') {
    const top = stats.slice(0, MAX_SPORTS);
    const sized = poses(top.map((stat) => stat.count));
    balls = top.map((stat, index) => ({
      key: `sport:${stat.name}`,
      pose: sized[index]!,
      label: `${stat.name}: ${stat.count} times${stat.sportId ? ' – tap to log it for today' : ''}`,
      text: String(stat.count),
      caption: stat.name,
      // In this view your sports are the balls: tapping one logs that sport for today.
      onTap: stat.sportId ? () => void act(api.logWorkout(stat.sportId!)) : undefined,
    }));
  } else if (other) {
    const sized = poses([me.thisWeek, other.thisWeek], [me.target, other.target]);
    balls = [
      {
        key: 'me',
        pose: sized[0]!,
        label: `${me.initial}: ${me.thisWeek} this week – tap to log, hold to see the week`,
        text: String(me.thisWeek),
        caption: me.initial,
        captionKind: 'initial',
        ...mine,
      },
      {
        key: `other:${other.id}`,
        pose: sized[1]!,
        label: `${other.initial}: ${other.thisWeek} this week`,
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
        label: `This week: ${me.thisWeek} – tap to log, hold to see the week`,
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

      {open?.sheet === 'log' && (
        <LogSheet
          sports={me.sports}
          today={data.today}
          onLog={(sport, when) => {
            setOpen(null);
            void act(api.logWorkout(sport.id, when));
          }}
          onCreate={(name) => act(api.addSport(name))}
          onRemove={(sport) => setOpen({ sheet: 'sport', sport })}
          onClose={() => setOpen(null)}
        />
      )}
      {open?.sheet === 'sport' && (
        <Sheet label={open.sport.name} onClose={() => setOpen({ sheet: 'log' })}>
          <p className="sheet-title">{open.sport.name}</p>
          <button
            className="pill"
            onClick={() => {
              void act(api.deleteSport(open.sport.id));
              setOpen({ sheet: 'log' });
            }}
          >
            Remove
          </button>
        </Sheet>
      )}
      {open?.sheet === 'week' && (
        <Sheet label="This week" onClose={() => setOpen(null)}>
          <p className="sheet-title">This week</p>
          <div className="rows flush">
            {me.workouts.map((workout) => (
              <div key={workout.id} className="row">
                <span className="value day">{WEEKDAYS[weekdayOf(workout.date) - 1]}</span>
                <span className="grow">
                  {workout.sport ?? 'Workout'}
                  {!workout.done && <span className="value"> · booked {formatWhen(workout.date, data.today).toLowerCase()} {workout.time ?? ''}</span>}
                </span>
                <button className="quiet" onClick={() => void act(api.deleteWorkout(workout.id))}>
                  Remove
                </button>
              </div>
            ))}
            {me.workouts.length === 0 && <p className="hint">Nothing yet. Tap your ball to log a workout.</p>}
          </div>
        </Sheet>
      )}
    </main>
  );
}
