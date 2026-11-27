import { useState } from 'react';
import type { FormEvent } from 'react';
import type { RecurringSport, Studio } from '@weok/shared';
import { api } from './api.ts';
import { Icon } from './icons.tsx';
import { WEEKDAYS } from './time.ts';

/**
 * A person's repeating slots ("every week": designs 28 and 32): the list, and a row to
 * add one at one of the home's studios. Used in setup and in settings.
 */
export function RecurringEditor(props: { sports: Studio[]; recurring: RecurringSport[]; onChanged: () => void }) {
  const [sportId, setSportId] = useState('');
  const [weekday, setWeekday] = useState(1);
  const [time, setTime] = useState('');
  const chosen = sportId || props.sports[0]?.id || '';

  async function add(event: FormEvent) {
    event.preventDefault();
    if (!chosen) return;
    await api.addRecurring(chosen, weekday, time || null).catch(() => {});
    props.onChanged();
  }

  async function remove(id: string) {
    await api.deleteRecurring(id).catch(() => {});
    props.onChanged();
  }

  return (
    <div className="rows flush">
      {props.recurring.map((entry) => (
        <div key={entry.id} className="row short">
          <Icon name="exercise" />
          <span className="grow">{entry.sport}</span>
          <span className="value">
            {WEEKDAYS[entry.weekday - 1]} {entry.time ?? ''}
          </span>
          <button className="quiet" aria-label={`Remove ${entry.sport} on ${WEEKDAYS[entry.weekday - 1]}`} onClick={() => void remove(entry.id)}>
            Remove
          </button>
        </div>
      ))}
      {props.sports.length === 0 ? (
        <p className="hint">Studios appear here once your sport calendar has been read; then one can repeat every week.</p>
      ) : (
        <form className="row short repeat-add" onSubmit={add}>
          <select className="value" aria-label="Studio" value={chosen} onChange={(event) => setSportId(event.target.value)}>
            {props.sports.map((sport) => (
              <option key={sport.id} value={sport.id}>
                {sport.name}
              </option>
            ))}
          </select>
          <select className="value" aria-label="Day" value={weekday} onChange={(event) => setWeekday(Number(event.target.value))}>
            {WEEKDAYS.map((day, index) => (
              <option key={day} value={index + 1}>
                {day}
              </option>
            ))}
          </select>
          <input type="time" className="value" aria-label="Time (optional)" value={time} onChange={(event) => setTime(event.target.value)} />
          <span className="grow" />
          <button className="ring small" aria-label="Add a repeating sport">
            <Icon name="plus" size={14} />
          </button>
        </form>
      )}
    </div>
  );
}
