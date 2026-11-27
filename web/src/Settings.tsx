import { useEffect, useState } from 'react';
import type { CalendarLinks, ExerciseSummary, Me } from '@weok/shared';
import { api } from './api.ts';
import { CalendarLinksForm } from './CalendarLinks.tsx';
import { Icon } from './icons.tsx';
import { InviteLink, useInviteLink } from './InviteLink.tsx';
import { navigate } from './nav.ts';
import { pushState, turnOff, turnOn } from './push.ts';
import type { PushState } from './push.ts';
import { RecurringEditor } from './Recurring.tsx';
import { Sheet } from './Sheet.tsx';
import { IgnoredEditor, SportsEditor } from './Sports.tsx';
import { parseWeeklyTime, WEEKDAYS } from './time.ts';

const today = () => new Date().toISOString().slice(0, 10);

/** A settings row for a weekly time such as "Sat 10:00": a day and a time of day. */
function WeeklyTimeRow(props: { icon: 'shopping' | 'meals'; label: string; value: string | null; onChange: (value: string) => void }) {
  const [current, setCurrent] = useState(() => parseWeeklyTime(props.value));
  const change = (next: { weekday: number; time: string }) => {
    setCurrent(next);
    if (next.time) props.onChange(`${next.weekday} ${next.time}`);
  };
  return (
    <div className="row">
      <Icon name={props.icon} />
      <span className="grow">{props.label}</span>
      <select
        className="value"
        aria-label={`${props.label}: day`}
        value={current.weekday}
        onChange={(event) => change({ ...current, weekday: Number(event.target.value) })}
      >
        {WEEKDAYS.map((day, index) => (
          <option key={day} value={index + 1}>
            {day}
          </option>
        ))}
      </select>
      <input
        type="time"
        className="value"
        aria-label={`${props.label}: time`}
        value={current.time}
        onChange={(event) => change({ ...current, time: event.target.value })}
      />
    </div>
  );
}

/**
 * Settings (design 32). Only rows whose feature exists are shown; the others (repeating
 * sports, bought every week, shopping and cooking time, calendars, planning reminder)
 * are added by their milestones.
 */
export function Settings(props: { me: Me; onChanged: () => void; onSignedOut: () => void }) {
  const { me, onChanged } = props;
  const [target, setTarget] = useState(me.member.weeklyTarget ?? 0);
  const [birthday, setBirthday] = useState(me.member.birthday ?? '');
  const back = () => history.length > 1 ? history.back() : navigate('/');
  const [metOn, setMetOn] = useState(me.home.metOn ?? '');
  const [homes, setHomes] = useState<number | undefined>(undefined);
  const [exercise, setExercise] = useState<ExerciseSummary | undefined>(undefined);
  const [repeating, setRepeating] = useState(false);
  const [sporting, setSporting] = useState(false);
  const [ignoring, setIgnoring] = useState(false);
  const [links, setLinks] = useState<CalendarLinks | undefined>(undefined);
  const [linking, setLinking] = useState(false);
  const [reminder, setReminder] = useState(me.home.reminderTime);
  const [push, setPush] = useState<PushState | undefined>(undefined);
  const [pushNote, setPushNote] = useState('');
  useEffect(() => void pushState().then(setPush, () => setPush('unsupported')), []);

  // The permission prompt appears only here, after a tap.
  async function togglePush() {
    setPushNote('');
    try {
      setPush(push === 'on' ? await turnOff() : await turnOn());
    } catch {
      setPushNote('Notifications could not be turned on.');
    }
  }
  async function testPush() {
    const { delivered } = await api.testPush().catch(() => ({ delivered: 0 }));
    setPushNote(delivered > 0 ? 'Sent.' : 'It could not be sent.');
  }
  const loadLinks = () => void api.calendarLinks().then(setLinks, () => {});
  useEffect(loadLinks, []);
  const linked = links ? Number(links.sport.linked) + Number(links.us.linked) : undefined;
  const loadExercise = () => void api.exercise().then(setExercise, () => {});
  useEffect(loadExercise, []);
  const link = useInviteLink();
  const isSystemAdmin = me.member.isSystemAdmin;
  const others = me.members.filter((member) => member.id !== me.member.id);

  useEffect(() => {
    if (isSystemAdmin) api.stats().then((stats) => setHomes(stats.homes), () => {});
  }, [isSystemAdmin]);

  // Show the change at once, then save; on failure reload what the server has.
  const save = (request: Promise<unknown>) => request.then(onChanged, onChanged);

  function changeTarget(next: number) {
    const value = Math.min(7, Math.max(1, next));
    setTarget(value);
    void save(api.updateMe({ weeklyTarget: value }));
  }

  async function signOut() {
    await api.signOut();
    props.onSignedOut();
  }

  return (
    <main className="screen">
      <button className="back" aria-label="Back" onClick={back}>
        <Icon name="back" size={22} />
      </button>

      <div className="rows">
        <div className="row">
          <Icon name="exercise" />
          <span className="grow">Weekly targets</span>
          <span className="value">
            {others.map((member) => `${member.initial} ${member.weeklyTarget ?? '—'} · `).join('')}
            {me.member.initial}
          </span>
          <button className="ring small" aria-label="Fewer" onClick={() => changeTarget(target - 1)}>
            −
          </button>
          <span className="value strong">{target || '—'}</span>
          <button className="ring small" aria-label="More" onClick={() => changeTarget(target + 1)}>
            +
          </button>
        </div>
        <button className="row" onClick={() => setSporting(true)}>
          <Icon name="exercise" />
          <span className="grow">Your sports</span>
          <span className="value">{exercise?.me.sports.length ?? ''}</span>
        </button>
        <button className="row" onClick={() => setIgnoring(true)}>
          <span className="spacer" />
          <span className="grow">Not workouts</span>
          <span className="value">{exercise?.ignored.length ?? ''}</span>
        </button>
        <button className="row" onClick={() => setRepeating(true)}>
          <Icon name="exercise" />
          <span className="grow">Repeating sports</span>
          <span className="value">{exercise?.me.recurring.length ?? ''}</span>
        </button>
        <button className="row" onClick={() => navigate('/shopping')}>
          <Icon name="shopping" />
          <span className="grow">Bought every week</span>
          <span className="value">{me.home.staples}</span>
        </button>
        <WeeklyTimeRow
          icon="shopping"
          label="Shopping time"
          value={me.home.shoppingTime}
          onChange={(shoppingTime) => void save(api.updateHome({ shoppingTime }))}
        />
        <WeeklyTimeRow
          icon="meals"
          label="Cooking time"
          value={me.home.cookingTime}
          onChange={(cookingTime) => void save(api.updateHome({ cookingTime }))}
        />
        <label className="row">
          <span className="spacer" />
          <span className="grow">Planning reminder</span>
          <span className="value">Sun</span>
          <input
            type="time"
            className="value"
            aria-label="Planning reminder: time on Sunday"
            value={reminder}
            onChange={(event) => {
              setReminder(event.target.value);
              if (event.target.value) void save(api.updateHome({ reminderTime: event.target.value }));
            }}
          />
        </label>
        <button className="row" onClick={() => void togglePush()} disabled={push === undefined || push === 'unsupported' || push === 'blocked'}>
          <span className="spacer" />
          <span className="grow">{push === 'on' ? 'Notifications' : 'Turn on notifications'}</span>
          <span className="value">
            {push === 'on' ? 'On' : push === 'blocked' ? 'Blocked in the browser' : push === 'unsupported' ? 'Add to Home Screen first' : 'Off'}
          </span>
        </button>
        {(push === 'on' || pushNote) && (
          <div className="row short">
            <span className="spacer" />
            <span className="grow hint">{pushNote}</span>
            {push === 'on' && (
              <button className="quiet" onClick={() => void testPush()}>
                Send a test
              </button>
            )}
          </div>
        )}
        <button className="row" onClick={() => setLinking(true)}>
          <Icon name="events" />
          <span className="grow">Calendars</span>
          <span className="value">{linked === undefined ? '' : `${linked} linked`}</span>
        </button>
        <label className="row">
          <span className="spacer" />
          <span className="grow">Your birthday</span>
          <input
            type="date"
            className="value"
            max={today()}
            value={birthday}
            onChange={(event) => {
              setBirthday(event.target.value);
              if (event.target.value) void save(api.updateMe({ birthday: event.target.value }));
            }}
          />
        </label>
        <label className="row">
          <span className="spacer" />
          <span className="grow">We met on</span>
          <input
            type="date"
            className="value"
            max={today()}
            value={metOn}
            onChange={(event) => {
              setMetOn(event.target.value);
              void save(api.updateHome({ metOn: event.target.value || null }));
            }}
          />
        </label>
      </div>

      <div className="people">
        {me.members.map((member) => (
          <span key={member.id} className="dot">
            {member.initial}
          </span>
        ))}
        <button className="ring people-add" aria-label="Invite someone" onClick={() => link.create('join_home')}>
          <Icon name="plus" size={14} />
        </button>
      </div>
      <InviteLink link={link} />

      {sporting && exercise && (
        <Sheet label="Your sports" onClose={() => setSporting(false)}>
          <p className="sheet-title">Your sports</p>
          <SportsEditor sports={exercise.me.sports} onChanged={loadExercise} />
        </Sheet>
      )}

      {ignoring && exercise && (
        <Sheet label="Not workouts" onClose={() => setIgnoring(false)}>
          <p className="sheet-title">Not workouts</p>
          <IgnoredEditor ignored={exercise.ignored} onChanged={loadExercise} />
        </Sheet>
      )}

      {repeating && exercise && (
        <Sheet label="Repeating sports" onClose={() => setRepeating(false)}>
          <p className="sheet-title">Every week</p>
          <RecurringEditor sports={exercise.me.sports} recurring={exercise.me.recurring} onChanged={loadExercise} />
        </Sheet>
      )}

      {linking && (
        <Sheet
          label="Calendars"
          onClose={() => {
            setLinking(false);
            loadLinks();
          }}
        >
          <CalendarLinksForm />
        </Sheet>
      )}

      <div className="footer">
        {isSystemAdmin && (
          <button className="quiet" onClick={() => link.create('new_home')}>
            Invite a new home{homes === undefined ? '' : ` · ${homes} so far`}
          </button>
        )}
        <button className="quiet" onClick={signOut}>
          Sign out
        </button>
      </div>
    </main>
  );
}
