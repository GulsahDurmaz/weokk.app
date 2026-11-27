import { useEffect, useState } from 'react';
import type { Me } from '@weok/shared';
import { api } from './api.ts';
import { ExerciseRows } from './ExerciseSettings.tsx';
import { BirthdayRow, CalendarRow, MetOnRow } from './SettingsRows.tsx';
import { Icon } from './icons.tsx';
import { InviteLink, useInviteLink } from './InviteLink.tsx';
import { navigate } from './nav.ts';
import { pushState, turnOff, turnOn } from './push.ts';
import type { PushState } from './push.ts';
import { Sheet } from './Sheet.tsx';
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
 * Settings (design 32). The sport-related rows are `ExerciseRows`, which the exercise
 * page's own settings show as well.
 */
export function Settings(props: { me: Me; onChanged: () => void; onSignedOut: () => void }) {
  const { me, onChanged } = props;
  const back = () => history.length > 1 ? history.back() : navigate('/');
  const [homes, setHomes] = useState<number | undefined>(undefined);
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
  const link = useInviteLink();
  const isSystemAdmin = me.member.isSystemAdmin;

  useEffect(() => {
    if (isSystemAdmin) api.stats().then((stats) => setHomes(stats.homes), () => {});
  }, [isSystemAdmin]);

  // Show the change at once, then save; on failure reload what the server has.
  const save = (request: Promise<unknown>) => request.then(onChanged, onChanged);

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
        <ExerciseRows me={me} onChanged={onChanged} />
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
        <CalendarRow />
        <BirthdayRow label="Your birthday" member={{ id: me.member.id, initial: me.member.initial, birthday: me.member.birthday }} onChanged={onChanged} />
        <MetOnRow me={me} onChanged={onChanged} />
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
