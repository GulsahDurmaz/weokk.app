import { useCallback, useEffect, useState } from 'react';
import type { DateNights, MonthState } from '@weok/shared';
import { api } from './api.ts';
import { useViewport } from './Horizon.tsx';
import { Icon } from './icons.tsx';
import { useForeground, useLive } from './live.ts';
import { navigate } from './nav.ts';
import { Sheet } from './Sheet.tsx';
import { dayOfMonth, WEEKDAYS, weekdayOf } from './time.ts';

const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const WEEKDAY_NAMES = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const MONTH_LABEL: Record<MonthState, string> = {
  done: 'date night',
  missed: 'no date night',
  planned: 'planned',
  open: 'not planned yet',
  future: 'upcoming',
  before: 'before we started',
};

/** The horizon with the dip a 160 px ball presses into it, centred on `c` (design "DateNight"). */
const pressedLine = (c: number, width: number) =>
  `M0 10H${c - 90}C${c - 55} 10 ${c - 40} 24 ${c} 24C${c + 40} 24 ${c + 55} 10 ${c + 90} 10H${width}`;

/**
 * Date night (designs "DateNight" and "DateNightMissing"): this month's evening for the two
 * of us, read from the calendars, and the year in twelve circles. Nothing is added or
 * edited here; it is planned in the calendar, with "date night" in the title.
 */
export function DateNight() {
  const [data, setData] = useState<DateNights | undefined>(undefined);
  const [open, setOpen] = useState(false);
  const { width } = useViewport();

  const load = useCallback(() => api.dateNights().then(setData, () => {}), []);
  useEffect(() => void load(), [load]);
  // Opening the page reads the linked calendars; what changed arrives as an event.
  useEffect(() => void api.refreshCalendars().catch(() => {}), []);
  useForeground(() => void load());
  useLive((event) => {
    if (event.type === 'calendar.synced') void load();
  });

  if (!data) return <main className="screen page" />;
  const { night } = data;
  const month = MONTH_NAMES[data.month - 1]!;
  const centre = width / 2;
  const weekday = night ? weekdayOf(night.date) : 1;
  const when = night ? `${WEEKDAY_NAMES[weekday - 1]} ${dayOfMonth(night.date)} ${month}${night.time ? `, ${night.time}` : ''}` : '';

  return (
    <main className="home date-night">
      <button className="back" aria-label="Back" onClick={() => navigate('/')}>
        <Icon name="back" size={22} />
      </button>
      <span className="page-icon" aria-hidden="true">
        <Icon name="events" size={22} />
      </span>
      <span className="dn-month">{month}</span>

      {night ? (
        <>
          <svg className="dn-line" aria-hidden="true" width={width} height="40" viewBox={`0 0 ${width} 40`}>
            <path d={pressedLine(centre, width)} fill="none" stroke="#1A1A1A" strokeOpacity="0.2" strokeWidth="1" />
          </svg>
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
          {/* Small, red, sunk half below the line, with its blurred reflection. */}
          <svg className="dn-missing" aria-hidden="true" width={width} height="200" viewBox={`0 0 ${width} 200`}>
            <defs>
              <filter id="dn-blur" x="-60%" y="-60%" width="220%" height="220%">
                <feGaussianBlur stdDeviation="9" />
              </filter>
              <clipPath id="dn-above">
                <rect x="0" y="0" width={width} height="100" />
              </clipPath>
              <clipPath id="dn-below">
                <rect x="0" y="100" width={width} height="100" />
              </clipPath>
            </defs>
            <circle cx={centre} cy="110" r="40" fill="#D7261E" opacity="0.45" filter="url(#dn-blur)" clipPath="url(#dn-below)" />
            <path d={`M0 100H${width}`} stroke="#1A1A1A" strokeOpacity="0.2" strokeWidth="1" />
            <circle cx={centre} cy="110" r="40" fill="#D7261E" clipPath="url(#dn-above)" />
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
          <p className="hint">From your calendar. Change it there.</p>
        </Sheet>
      )}
    </main>
  );
}
