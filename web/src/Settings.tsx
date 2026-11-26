import { useEffect, useState } from 'react';
import type { Me } from '@weok/shared';
import { api } from './api.ts';
import { Icon } from './icons.tsx';
import { InviteLink, useInviteLink } from './InviteLink.tsx';
import { navigate } from './nav.ts';
import { parseWeeklyTime, WEEKDAYS } from './time.ts';

const today = () => new Date().toISOString().slice(0, 10);

/**
 * Settings (design 32). Only rows whose feature exists are shown; the others (repeating
 * sports, bought every week, shopping and cooking time, calendars, planning reminder)
 * are added by their milestones.
 */
export function Settings(props: { me: Me; onChanged: () => void; onSignedOut: () => void }) {
  const { me, onChanged } = props;
  const [target, setTarget] = useState(me.member.weeklyTarget ?? 0);
  const [birthday, setBirthday] = useState(me.member.birthday ?? '');
  const [metOn, setMetOn] = useState(me.home.metOn ?? '');
  const [shopping, setShopping] = useState(() => parseWeeklyTime(me.home.shoppingTime));
  const [homes, setHomes] = useState<number | undefined>(undefined);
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

  function changeShopping(next: { weekday: number; time: string }) {
    setShopping(next);
    if (next.time) void save(api.updateHome({ shoppingTime: `${next.weekday} ${next.time}` }));
  }

  async function signOut() {
    await api.signOut();
    props.onSignedOut();
  }

  return (
    <main className="screen">
      <button className="back" aria-label="Back" onClick={() => navigate('/')}>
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
        <button className="row" onClick={() => navigate('/shopping')}>
          <Icon name="shopping" />
          <span className="grow">Bought every week</span>
          <span className="value">{me.home.staples}</span>
        </button>
        <div className="row">
          <Icon name="shopping" />
          <span className="grow">Shopping time</span>
          <select
            className="value"
            aria-label="Shopping day"
            value={shopping.weekday}
            onChange={(event) => changeShopping({ ...shopping, weekday: Number(event.target.value) })}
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
            aria-label="Shopping time"
            value={shopping.time}
            onChange={(event) => changeShopping({ ...shopping, time: event.target.value })}
          />
        </div>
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
