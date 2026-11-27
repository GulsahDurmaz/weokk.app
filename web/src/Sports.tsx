import { useState } from 'react';
import type { FormEvent } from 'react';
import type { Sport } from '@weok/shared';
import { api } from './api.ts';
import { Icon } from './icons.tsx';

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
