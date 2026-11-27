import { useState } from 'react';
import type { FormEvent } from 'react';
import type { ExerciseSummary, Studio } from '@weok/shared';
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
 * One studio, to correct: a new name, or merge it into another studio. Both are
 * remembered: events detected under the old name keep going to the right studio.
 * Used from the studios list and from a studio's ball in the Sports view.
 */
export function StudioEditor(props: { studio: Studio; studios: Studio[]; onDone: () => void }) {
  const { studio } = props;
  const [name, setName] = useState(studio.name);
  const [note, setNote] = useState('');
  const others = props.studios.filter((other) => other.id !== studio.id);

  const run = async (request: Promise<unknown>) => {
    try {
      await request;
      props.onDone();
    } catch {
      setNote('That did not work.');
    }
  };
  function rename(event: FormEvent) {
    event.preventDefault();
    const trimmed = name.trim();
    if (!trimmed || trimmed === studio.name) return props.onDone();
    void run(api.renameStudio(studio.id, trimmed));
  }

  return (
    <>
      <form className="sheet-row" onSubmit={rename}>
        <Icon name="exercise" size={20} />
        <input aria-label="Studio name" value={name} onChange={(event) => setName(event.target.value)} maxLength={60} enterKeyHint="done" />
        <button className="quiet">Rename</button>
      </form>
      {others.length > 0 && (
        <>
          <p className="hint">Or it is the same place as:</p>
          <div className="chips">
            {others.map((other) => (
              <button key={other.id} className="chip" aria-label={`Merge ${studio.name} into ${other.name}`} onClick={() => void run(api.mergeStudio(studio.id, other.id))}>
                {other.name}
              </button>
            ))}
          </div>
        </>
      )}
      {studio.count === 0 && (
        <button className="quiet not-a-workout" onClick={() => void run(api.deleteStudio(studio.id))}>
          Remove
        </button>
      )}
      {note && <p className="hint">{note}</p>}
    </>
  );
}

/**
 * The home's studios, as detected from the calendar, with how many workouts each has.
 * Tap one to rename it or to merge it into another. Used in settings.
 */
export function StudiosEditor(props: { studios: Studio[]; onChanged: () => void }) {
  const [editing, setEditing] = useState<string | null>(null);
  const studio = props.studios.find((entry) => entry.id === editing);

  if (studio) {
    return (
      <StudioEditor
        key={studio.id}
        studio={studio}
        studios={props.studios}
        onDone={() => {
          setEditing(null);
          props.onChanged();
        }}
      />
    );
  }
  return (
    <div className="rows flush">
      {props.studios.map((entry) => (
        <button key={entry.id} className="row short" aria-label={`${entry.name}: ${entry.count} workouts. Rename or merge`} onClick={() => setEditing(entry.id)}>
          <Icon name="exercise" />
          <span className="grow">{entry.name}</span>
          <span className="value">{entry.count}</span>
        </button>
      ))}
      {props.studios.length === 0 && <p className="hint">None yet. Studios are found in your sport calendar: link it under Calendars.</p>}
      {props.studios.length > 0 && <p className="hint">Found in your calendar. Tap one to rename it or to merge it into another.</p>}
    </div>
  );
}
