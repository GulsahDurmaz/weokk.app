import { useEffect, useState } from 'react';
import type { ExerciseSummary, Me } from '@weok/shared';
import { api } from './api.ts';
import { Icon } from './icons.tsx';
import { navigate } from './nav.ts';
import { RecurringEditor } from './Recurring.tsx';
import { CalendarRow } from './SettingsRows.tsx';
import { Sheet } from './Sheet.tsx';
import { IgnoredEditor, StudiosEditor } from './Sports.tsx';

type Open = 'studios' | 'ignored' | 'repeating' | null;

/**
 * The sport-related settings rows with their sheets: weekly target, studios, "not
 * workouts", repeating sports and, where asked for, the calendar link. They are
 * written once and shown in two places: the main settings page and the exercise page's
 * own settings.
 */
export function ExerciseRows(props: { me: Me; onChanged: () => void; calendar?: boolean }) {
  const { me, onChanged } = props;
  const [target, setTarget] = useState(me.member.weeklyTarget ?? 0);
  const [exercise, setExercise] = useState<ExerciseSummary | undefined>(undefined);
  const [open, setOpen] = useState<Open>(null);
  const others = me.members.filter((member) => member.id !== me.member.id);

  const loadExercise = () => void api.exercise().then(setExercise, () => {});
  useEffect(loadExercise, []);

  function changeTarget(next: number) {
    const value = Math.min(7, Math.max(1, next));
    setTarget(value);
    // Show the change at once, then save; on failure reload what the server has.
    void api.updateMe({ weeklyTarget: value }).then(onChanged, onChanged);
  }

  return (
    <>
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
      <button className="row" onClick={() => setOpen('studios')}>
        <Icon name="exercise" />
        <span className="grow">Studios</span>
        <span className="value">{exercise?.studios.length ?? ''}</span>
      </button>
      <button className="row" onClick={() => setOpen('ignored')}>
        <span className="spacer" />
        <span className="grow">Not workouts</span>
        <span className="value">{exercise?.ignored.length ?? ''}</span>
      </button>
      <button className="row" onClick={() => setOpen('repeating')}>
        <Icon name="exercise" />
        <span className="grow">Repeating sports</span>
        <span className="value">{exercise?.me.recurring.length ?? ''}</span>
      </button>
      {props.calendar && <CalendarRow onClosed={loadExercise} />}

      {open === 'studios' && exercise && (
        <Sheet label="Studios" onClose={() => setOpen(null)}>
          <p className="sheet-title">Studios</p>
          <StudiosEditor studios={exercise.studios} onChanged={loadExercise} />
        </Sheet>
      )}
      {open === 'ignored' && exercise && (
        <Sheet label="Not workouts" onClose={() => setOpen(null)}>
          <p className="sheet-title">Not workouts</p>
          <IgnoredEditor ignored={exercise.ignored} onChanged={loadExercise} />
        </Sheet>
      )}
      {open === 'repeating' && exercise && (
        <Sheet label="Repeating sports" onClose={() => setOpen(null)}>
          <p className="sheet-title">Every week</p>
          <RecurringEditor sports={exercise.studios} recurring={exercise.me.recurring} onChanged={loadExercise} />
        </Sheet>
      )}
    </>
  );
}

/** The exercise page's own settings: only what has to do with sport. */
export function ExerciseSettings(props: { me: Me; onChanged: () => void }) {
  return (
    <main className="screen">
      <button className="back" aria-label="Back" onClick={() => navigate('/exercise')}>
        <Icon name="back" size={22} />
      </button>
      <span className="page-icon" aria-hidden="true">
        <Icon name="exercise" size={22} />
      </span>
      <div className="rows">
        <ExerciseRows me={props.me} onChanged={props.onChanged} calendar />
      </div>
    </main>
  );
}
