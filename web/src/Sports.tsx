import { useState } from 'react';
import type { FormEvent } from 'react';
import type { ExerciseSummary, Sport } from '@weok/shared';
import { api } from './api.ts';
import { Icon } from './icons.tsx';

/**
 * What the home has called "not a workout", one row per title. "Put back" returns every
 * event with that title to the pool, where it can be given to someone. Used in settings.
 */
export function IgnoredEditor(props: { ignored: ExerciseSummary['ignored']; onChanged: () => void }) {
  async function restore(id: string) {
    await api.assignWorkout(id, null).catch(() => {});
    props.onChanged();
  }

  return (
    <div className="rows flush">
      {props.ignored.map((entry) => (
        <div key={entry.id} className="row short">
          <span className="grow">{entry.sport}</span>
          {entry.count > 1 && <span className="value">{entry.count}</span>}
          <button className="quiet" aria-label={`Put ${entry.sport} back into the pool`} onClick={() => void restore(entry.id)}>
            Put back
          </button>
        </div>
      ))}
      {props.ignored.length === 0 && <p className="hint">Nothing. Swipe a pool ball up to say it is not a workout.</p>}
      {props.ignored.length > 0 && <p className="hint">Calendar events with these titles are not counted as workouts.</p>}
    </div>
  );
}

/**
 * A person's own sports: the list, and a row to add one. Calendar events whose title
 * contains one of these names are workouts. Used in settings.
 */
export function SportsEditor(props: { sports: Sport[]; onChanged: () => void }) {
  const [name, setName] = useState('');

  async function add(event: FormEvent) {
    event.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) return;
    setName('');
    await api.addSport(trimmed).catch(() => {});
    props.onChanged();
  }

  async function remove(id: string) {
    await api.deleteSport(id).catch(() => {});
    props.onChanged();
  }

  return (
    <div className="rows flush">
      {props.sports.map((sport) => (
        <div key={sport.id} className="row short">
          <Icon name="exercise" />
          <span className="grow">{sport.name}</span>
          <button className="quiet" aria-label={`Remove ${sport.name}`} onClick={() => void remove(sport.id)}>
            Remove
          </button>
        </div>
      ))}
      <form className="sheet-row" onSubmit={add}>
        <Icon name="exercise" size={20} />
        <input aria-label="Sport" placeholder="Pilates, Yoga …" value={name} onChange={(event) => setName(event.target.value)} maxLength={24} enterKeyHint="done" />
        <button className="ring small" aria-label="Add a sport">
          <Icon name="plus" size={14} />
        </button>
      </form>
      <p className="hint">A calendar event with one of these names in its title is a workout.</p>
    </div>
  );
}
