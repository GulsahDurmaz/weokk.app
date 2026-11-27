import { useCallback, useEffect, useRef, useState } from 'react';
import type { PointerEvent, ReactNode, TouchEvent } from 'react';
import type { CalendarData, Me } from '@weok/shared';
import { api } from './api.ts';
import { atRightEdge, calendarSwipeShift, calendarSwipeTarget } from './gestures.ts';
import type { Point } from './gestures.ts';
import { Icon } from './icons.tsx';
import { useForeground, useLive } from './live.ts';
import { goBack, navigate } from './nav.ts';
import { addDays, dayOfMonth, daysBetween, monthName, monthRange, parseWeeklyTime, WEEKDAY_LETTERS, weekdayOf } from './time.ts';

type View = 'W' | 'M' | 'L';

interface Entry {
  key: string;
  time: string | null;
  node: ReactNode;
}

/**
 * Everything on one day, in order of time (designs 24–25): only weokk's own things.
 * Outlined rings are slots (workouts with their titles, shopping, cooking), filled dots
 * are days to mark (date nights, birthdays, the anniversary), a small red ring is a
 * repeating sport nobody has booked yet.
 */
function dayEntries(data: CalendarData, day: string): Entry[] {
  const weekday = weekdayOf(day);
  const entries: Entry[] = [];

  for (const workout of data.workouts) {
    if (workout.date !== day) continue;
    entries.push({
      key: workout.id,
      time: workout.time,
      node: (
        <>
          {/* Done or still ahead, assigned or in the pool: every workout is listed with its title. */}
          <span className={workout.done ? 'mark ring was' : 'mark ring'} />
          <span>{workout.title}</span>
          {workout.time && <span className="at">{workout.time}</span>}
          {workout.initial && <span className="who">{workout.initial}</span>}
        </>
      ),
    });
  }

  // A repeating sport with no workout of that sport on its day, theirs or still in the pool.
  if (day >= data.today) {
    for (const repeat of data.recurring) {
      if (repeat.weekday !== weekday) continue;
      const covered = data.workouts.some(
        (w) => w.date === day && (w.memberId === repeat.memberId || w.memberId === null) && w.sport.toLowerCase() === repeat.sport.toLowerCase(),
      );
      if (covered) continue;
      entries.push({
        key: `${repeat.id}:${day}`,
        time: repeat.time,
        node: (
          <>
            <span className="mark unbooked" />
            <span>{repeat.sport}</span>
            {repeat.time && <span className="at">{repeat.time}</span>}
            <span className="who">{repeat.initial}</span>
          </>
        ),
      });
    }
  }

  const routine = (key: string, value: string | null, icon: 'shopping' | 'meals', extra?: ReactNode) => {
    const slot = parseWeeklyTime(value);
    if (!value || slot.weekday !== weekday) return;
    entries.push({
      key,
      time: slot.time,
      node: (
        <>
          <span className="mark ring" />
          <Icon name={icon} size={14} />
          <span className="at">{slot.time}</span>
          {extra}
        </>
      ),
    });
  };
  routine('shopping', data.shoppingTime, 'shopping');
  routine('cooking', data.cookingTime, 'meals', data.meals.length > 0 && <span className="meal-list">{data.meals.join(' · ')}</span>);

  for (const event of data.events) {
    if (event.date !== day) continue;
    entries.push({
      key: event.id,
      time: event.time,
      node: (
        <>
          <span className="mark dot" />
          <span>{event.title}</span>
          {event.time && <span className="at">{event.time}</span>}
        </>
      ),
    });
  }

  for (const occasion of data.occasions) {
    if (occasion.date !== day) continue;
    entries.push({
      key: `${occasion.kind}:${occasion.initial ?? ''}:${day}`,
      time: null,
      node: (
        <>
          <span className="mark dot" />
          <span>{occasion.kind === 'birthday' ? `${occasion.initial}’s birthday` : `We met · ${occasion.years} ${occasion.years === 1 ? 'year' : 'years'}`}</span>
        </>
      ),
    });
  }

  return entries.sort((a, b) => (a.time ?? '99').localeCompare(b.time ?? '99'));
}

/** Per person, one dot per workout of the weekly target: black = done or booked, red ring = not planned yet. */
function Targets({ data }: { data: CalendarData }) {
  return (
    <div className="targets">
      {data.targets
        .filter((person) => person.target > 0)
        .map((person) => (
          <div key={person.memberId} className="target" role="img" aria-label={`${person.initial}: ${Math.min(person.planned, person.target)} of ${person.target} workouts planned`}>
            <span className="who">{person.initial}</span>
            {Array.from({ length: person.target }, (_, index) => (
              <span key={index} className={index < person.planned ? 'target-dot' : 'target-dot open'} />
            ))}
          </div>
        ))}
    </div>
  );
}

function Week({ data }: { data: CalendarData }) {
  return (
    <>
      <Targets data={data} />
      <div className="week">
        {Array.from({ length: 7 }, (_, index) => {
          const day = addDays(data.from, index);
          const today = day === data.today;
          const done = data.workouts.filter((workout) => workout.date === day && workout.done);
          return (
            <div key={day} className="day-row">
              <div className={today ? 'day-name today' : 'day-name'}>
                <span>{WEEKDAY_LETTERS[index]}</span>
                <span className="day-number">{dayOfMonth(day)}</span>
              </div>
              <div className="entries">
                {dayEntries(data, day).map((entry) => (
                  <span key={entry.key} className="entry">
                    {entry.node}
                  </span>
                ))}
              </div>
              {/* Who worked out that day. */}
              <div className="done">
                {[...new Set(done.flatMap((workout) => workout.initial ?? []))].map((initial) => (
                  <span key={initial} className="who">
                    {initial}
                  </span>
                ))}
              </div>
            </div>
          );
        })}
      </div>
    </>
  );
}

/** A sideways swipe further than this moves to the next or previous month. */
const SWIPE_PX = 50;

function Month(props: {
  data: CalendarData;
  /** +1: the next month, -1: the previous one. */
  onMove: (months: number) => void;
}) {
  const { data } = props;
  // Today when this is the current month, otherwise its first day.
  const [selected, setSelected] = useState(data.today >= data.from && data.today <= data.to ? data.today : data.from);
  const start = useRef<{ x: number; y: number } | null>(null);
  const swipe = {
    onPointerDown: (event: PointerEvent) => {
      // A swipe in from the right edge is the page's way back home, not a month change.
      const right = event.currentTarget.closest('.screen')?.getBoundingClientRect().right ?? window.innerWidth;
      start.current = atRightEdge(event.clientX, right) ? null : { x: event.clientX, y: event.clientY };
    },
    onPointerUp: (event: PointerEvent) => {
      const from = start.current;
      start.current = null;
      if (!from) return;
      const [dx, dy] = [event.clientX - from.x, event.clientY - from.y];
      if (Math.abs(dx) > SWIPE_PX && Math.abs(dx) > 2 * Math.abs(dy)) props.onMove(dx < 0 ? 1 : -1);
    },
    onPointerCancel: () => {
      start.current = null;
    },
  };
  const days = daysBetween(data.from, data.to) + 1;
  const withEvents = new Set([...data.events, ...data.occasions].map((entry) => entry.date));
  return (
    <>
      <div className="month" {...swipe}>
        <span className="month-name">{monthName(data.from)}</span>
        <div className="month-grid letters">
          {WEEKDAY_LETTERS.map((letter, index) => (
            <span key={index}>{letter}</span>
          ))}
        </div>
        <div className="month-grid">
          {Array.from({ length: weekdayOf(data.from) - 1 }, (_, index) => (
            <span key={`pad${index}`} />
          ))}
          {Array.from({ length: days }, (_, index) => {
            const day = addDays(data.from, index);
            const classes = ['month-day', day < data.today ? 'past' : '', day === data.today ? 'today' : '', day === selected ? 'selected' : ''];
            return (
              <button key={day} className={classes.join(' ')} aria-label={day} aria-pressed={day === selected} onClick={() => setSelected(day)}>
                <span className="month-number">{index + 1}</span>
                <span className={withEvents.has(day) ? 'month-dot on' : 'month-dot'} />
              </button>
            );
          })}
        </div>
      </div>
      <div className="month-rule" />
      <div className="entries selected-day" aria-label={selected}>
        {dayEntries(data, selected).map((entry) => (
          <span key={entry.key} className="entry">
            {entry.node}
          </span>
        ))}
      </div>
    </>
  );
}

const WEEKS_PER_YEAR = 52;
const YEARS = 100;
const CELL = 342 / WEEKS_PER_YEAR;

/** Rectangles covering the dots from week `from` up to (not including) week `to`, row by row. */
function span(from: number, to: number): { x: number; y: number; width: number; height: number }[] {
  const rects = [];
  for (let row = Math.floor(from / WEEKS_PER_YEAR); row * WEEKS_PER_YEAR < to; row++) {
    const start = Math.max(from, row * WEEKS_PER_YEAR) - row * WEEKS_PER_YEAR;
    const end = Math.min(to, (row + 1) * WEEKS_PER_YEAR) - row * WEEKS_PER_YEAR;
    rects.push({ x: start * CELL, y: row * CELL, width: (end - start) * CELL, height: CELL });
  }
  return rects;
}

/**
 * Weeks of my life (design 26): 100 years × 52 weeks, one dot each. Weeks before meeting
 * in dark grey, weeks together in black, the future faint, this week ringed.
 */
function Life({ me, today }: { me: Me; today: string }) {
  const { birthday } = me.member;
  if (!birthday) return <p className="hint life-hint">Add your birthday in settings to see the weeks of your life.</p>;
  const total = YEARS * WEEKS_PER_YEAR;
  const lived = Math.min(total - 1, Math.max(0, Math.floor(daysBetween(birthday, today) / 7)));
  const metOn = me.home.metOn && me.home.metOn > birthday ? me.home.metOn : me.home.metOn ? birthday : null;
  const together = metOn ? Math.min(lived, Math.max(0, Math.floor(daysBetween(metOn, today) / 7))) : 0;
  const before = lived - together;
  const dot = (id: string, fill: string, opacity = 1) => (
    <pattern id={id} width={CELL} height={CELL} patternUnits="userSpaceOnUse">
      <circle cx={CELL / 2} cy={CELL / 2} r="2.1" fill={fill} fillOpacity={opacity} />
    </pattern>
  );
  const height = YEARS * CELL;
  const filled = (from: number, to: number, pattern: string) =>
    span(from, to).map((rect, index) => (
      <g key={`${pattern}${index}`}>
        <rect {...rect} fill="#EEEBE4" />
        <rect {...rect} fill={`url(#${pattern})`} />
      </g>
    ));

  return (
    <div className="life">
      <div className="life-numbers">
        <span className="life-lived">{lived.toLocaleString('en-US')}</span>
        {together > 0 && (
          <span className="life-together">
            <span className="mark dot small" />
            {together.toLocaleString('en-US')}
          </span>
        )}
      </div>
      <svg
        role="img"
        aria-label={`100 years of weeks, one dot per week; ${lived} weeks lived${together ? `, the last ${together} together shown in black; weeks before in dark grey` : ''}`}
        viewBox={`0 0 342 ${height}`}
        width="100%"
      >
        <defs>
          {dot('life-past', '#5A5853')}
          {dot('life-future', '#1A1A1A', 0.14)}
          {dot('life-together', '#1A1A1A')}
        </defs>
        <rect x="0" y="0" width="342" height={height} fill="url(#life-future)" />
        {filled(0, before, 'life-past')}
        {/* This week belongs to the weeks together (or lived, when there is no "we met on"). */}
        {filled(before, lived + 1, together > 0 ? 'life-together' : 'life-past')}
        <circle cx={((lived % WEEKS_PER_YEAR) + 0.5) * CELL} cy={(Math.floor(lived / WEEKS_PER_YEAR) + 0.5) * CELL} r="3.6" fill="none" stroke="#1A1A1A" strokeWidth="1" />
      </svg>
    </div>
  );
}

export function Calendar({ me }: { me: Me }) {
  const [view, setView] = useState<View>('W');
  const [week, setWeek] = useState<CalendarData | undefined>(undefined);
  const [month, setMonth] = useState<CalendarData | undefined>(undefined);
  // How many months the month view has been swiped away from the current one.
  const [offset, setOffset] = useState(0);

  const load = useCallback(async () => {
    const current = await api.calendar().catch(() => undefined);
    if (!current) return;
    setWeek(current);
    if (view === 'M') await api.calendar(monthRange(current.today, offset)).then(setMonth, () => {});
  }, [view, offset]);
  useEffect(() => void load(), [load]);
  // Opening the calendar reads the linked iCloud calendars; what changed arrives as an event.
  useEffect(() => void api.refreshCalendars().catch(() => {}), []);
  useForeground(() => void load());
  useLive((event) => {
    if (event.type !== 'home.state') void load();
  });

  // The way back mirrors the way in: a swipe in from the right edge to the left returns to
  // the home screen. The page follows the finger and snaps back when released too early.
  const page = useRef<HTMLElement>(null);
  const touch = useRef<Point | null>(null);
  const [shift, setShift] = useState(0);
  const [dragging, setDragging] = useState(false);
  const edges = () => page.current?.getBoundingClientRect() ?? { left: 0, width: window.innerWidth };
  /** A touch point measured from the page's own left edge. */
  const point = (t: { clientX: number; clientY: number }): Point => ({ x: t.clientX - edges().left, y: t.clientY });
  const swipe = {
    onTouchStart: (event: TouchEvent) => {
      const first = event.touches.length === 1 ? event.touches[0] : undefined;
      const from = first ? point(first) : null;
      touch.current = from && atRightEdge(from.x, edges().width) ? from : null;
      setDragging(touch.current !== null);
    },
    onTouchMove: (event: TouchEvent) => {
      const [from, now] = [touch.current, event.touches[0]];
      if (from && now) setShift(calendarSwipeShift(from, point(now), edges().width));
    },
    onTouchEnd: (event: TouchEvent) => {
      const [from, last] = [touch.current, event.changedTouches[0]];
      touch.current = null;
      setDragging(false);
      setShift(0);
      if (from && last && calendarSwipeTarget(from, point(last), edges().width)) goBack('/');
    },
    onTouchCancel: () => {
      touch.current = null;
      setDragging(false);
      setShift(0);
    },
  };

  return (
    <main
      ref={page}
      className={dragging ? 'screen page calendar' : 'screen page calendar settling'}
      style={shift > 0 ? { transform: `translateX(${-shift}px)` } : undefined}
      {...swipe}
    >
      <button className="back" aria-label="Back" onClick={() => goBack('/')}>
        <Icon name="back" size={22} />
      </button>
      <button className="gear" aria-label="Settings" onClick={() => navigate('/settings')}>
        <Icon name="gear" size={20} />
      </button>
      <div className="tabs views" role="tablist" aria-label="View">
        {(['W', 'M', 'L'] as const).map((value) => (
          <button key={value} role="tab" aria-selected={view === value} className={view === value ? 'tab on' : 'tab'} onClick={() => setView(value)}>
            {value}
          </button>
        ))}
      </div>

      {view === 'W' && week && <Week data={week} />}
      {view === 'M' && month && (
        <Month key={month.from} data={month} onMove={(months) => setOffset(offset + months)} />
      )}
      {view === 'L' && week && <Life me={me} today={week.today} />}

    </main>
  );
}
