import { useCallback, useEffect, useState } from 'react';
import type { DateNights, Me, MonthState } from '@weok/shared';
import { api } from './api.ts';
import { DemoNote } from './demo.tsx';
import { AddDateNightSheet, DemoAddButton } from './DemoAdd.tsx';
import { useViewport } from './Horizon.tsx';
import { Icon } from './icons.tsx';
import { useForeground, useLive } from './live.ts';
import { goBack, navigate } from './nav.ts';
import { Sheet } from './Sheet.tsx';
import { SINK_DROP_RATIO, SinkingBall } from './SinkingBall.tsx';
import { dayOfMonth, WEEKDAYS, weekdayOf } from './time.ts';
import { InfoButton, useTip } from './Tips.tsx';

const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const WEEKDAY_NAMES = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
/** The red ball of a month without a date night, and where the line runs inside its 200 px drawing. */
const MISSING_RADIUS = 40;
const LINE_Y = 100;
const MONTH_LABEL: Record<MonthState, string> = {
  done: 'date night',
  missed: 'no date night',
  planned: 'planned',
  open: 'not planned yet',
  future: 'upcoming',
  before: 'before we started',
};

/**
 * Date night (designs "DateNight" and "DateNightMissing"): this month's evening for the two
 * of us, read from the calendars, and the year in twelve circles. Nothing is added or
 * edited here; it is planned in the calendar, with "date night" in the title.
 */
export function DateNight({ me, onChanged }: { me: Me; onChanged: () => void }) {
  const demo = me.home.demo;
  const [data, setData] = useState<DateNights | undefined>(undefined);
  const [open, setOpen] = useState(false);
  /** Demo only: the sheet that adds a date night by hand. */
  const [adding, setAdding] = useState(false);
  const { width } = useViewport();

  const load = useCallback(() => api.dateNights().then(setData, () => {}), []);
  useEffect(() => void load(), [load]);
  // Opening the page reads the linked calendars; what changed arrives as an event.
  // (A demo home has no calendar: there a date night is added by hand, with +.)
  useEffect(() => void (demo || api.refreshCalendars().catch(() => {})), [demo]);
  useForeground(() => void load());
  useLive((event) => {
    if (event.type === 'calendar.synced' || event.type === 'event.created' || event.type === 'home.updated') void load();
  });
  const tip = useTip('events', { me, onChanged, ready: data !== undefined });

  if (!data) return <main className="screen page" />;
  const { night } = data;
  const month = MONTH_NAMES[data.month - 1]!;
  const centre = width / 2;
  const weekday = night ? weekdayOf(night.date) : 1;
  const when = night ? `${WEEKDAY_NAMES[weekday - 1]} ${dayOfMonth(night.date)} ${month}${night.time ? `, ${night.time}` : ''}` : '';

  return (
    <main className="home date-night">
      <button className="back" aria-label="Back" onClick={() => goBack('/')}>
        <Icon name="back" size={22} />
      </button>
      <InfoButton onClick={tip.show} />
      <button className="page-icon" aria-label="Date night settings" onClick={() => navigate('/events/settings')}>
        <Icon name="events" size={22} />
      </button>
      <span className="dn-month">{month}</span>
      {demo && <DemoNote className="under-month">In weokk, date nights come from your shared calendar: any event called “Date night”. In this demo, add one with +.</DemoNote>}

      {night ? (
        <>
          {/* Planned or done: only the black ball. There is no horizon line under it. */}
          <button className="dn-ball" aria-label={`Date night, ${when}`} onClick={() => setOpen(true)}>
            <span className="dn-day">{dayOfMonth(night.date)}</span>
            <span className="dn-when">
              {WEEKDAYS[weekday - 1]}
              {night.time ? ` · ${night.time}` : ''}
            </span>
          </button>
          <span className="dn-caption">{night.title}</span>
        </>
      ) : (
        <>
          {/* Not planned: the red ball sinking into a horizon line, which appears only now. */}
          <svg className="dn-missing" aria-hidden="true" width={width} height="200" viewBox={`0 0 ${width} 200`}>
            <SinkingBall cx={centre} cy={LINE_Y + MISSING_RADIUS * SINK_DROP_RATIO} r={MISSING_RADIUS} lineY={LINE_Y} line={width} />
          </svg>
          <span className="dn-caption missing" role="img" aria-label={`No date night in ${month} yet`}>
            No date night this month yet
          </span>
        </>
      )}

      <span className="dn-year">{data.year}</span>
      <div className="dn-months">
        {data.months.map((state, index) => (
          <div key={index} className={index + 1 === data.month ? `dn-m dn-${state} dn-now` : `dn-m dn-${state}`} role="img" aria-label={`${MONTH_NAMES[index]}: ${MONTH_LABEL[state]}`}>
            <span className="dn-dot" />
            <span className="dn-initial" aria-hidden="true">
              {MONTH_NAMES[index]![0]}
            </span>
          </div>
        ))}
      </div>

      {open && night && (
        <Sheet label="Date night" onClose={() => setOpen(false)}>
          <p className="sheet-title full">{night.title}</p>
          <div className="rows flush">
            <div className="row short">
              <Icon name="events" />
              <span className="grow">{`${WEEKDAY_NAMES[weekday - 1]} ${dayOfMonth(night.date)} ${month}`}</span>
              <span className="value">{night.time ?? ''}</span>
            </div>
          </div>
          <p className="hint">{demo ? 'Added in the demo. In weokk it comes from your calendar.' : 'From your calendar. Change it there.'}</p>
        </Sheet>
      )}
      {demo && <DemoAddButton label="Add a date night" onClick={() => setAdding(true)} />}
      {adding && (
        <AddDateNightSheet
          today={data.today}
          onClose={() => setAdding(false)}
          onAdded={() => {
            setAdding(false);
            void load();
          }}
        />
      )}
      {tip.card}
    </main>
  );
}
