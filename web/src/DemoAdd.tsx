// Adding by hand, in the demo only (designs "DemoAddWorkout" and "DemoAddDateNight"). In a
// real home workouts and date nights come from the shared calendar and nothing here exists.
import { useState } from 'react';
import type { FormEvent } from 'react';
import { api, errorMessage } from './api.ts';
import { dateNightDays, defaultWorkoutDay, workoutDays } from './demoDays.ts';
import type { DayChoice } from './demoDays.ts';
import { Icon } from './icons.tsx';
import { Sheet } from './Sheet.tsx';

/** The round black "+" at the bottom right of the demo's exercise and date night pages. */
export function DemoAddButton({ label, className, onClick }: { label: string; className?: string; onClick: () => void }) {
  return (
    <button className={className ? `demo-add ${className}` : 'demo-add'} aria-label={label} onClick={onClick}>
      <Icon name="plus" size={22} />
    </button>
  );
}

function DayChips({ days, value, onChange }: { days: DayChoice[]; value: string; onChange: (date: string) => void }) {
  return (
    <>
      <span className="field-label" id="demo-day">
        Day
      </span>
      <div className="day-chips" role="radiogroup" aria-labelledby="demo-day">
        {days.map((day) => (
          <button key={day.date} type="button" role="radio" aria-checked={day.date === value} className={day.date === value ? 'chip on' : 'chip'} onClick={() => onChange(day.date)}>
            {day.label}
          </button>
        ))}
      </div>
    </>
  );
}

function TimeRow({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  return (
    <label className="row short">
      <span className="grow field-time">Time</span>
      <input type="time" className="value" aria-label="Time" value={value} onChange={(event) => onChange(event.target.value)} />
    </label>
  );
}

/** Studio, day, time: the workout falls into the pool, and the visitor swipes it to its owner. */
export function AddWorkoutSheet(props: { today: string; studios: string[]; onAdded: () => void; onClose: () => void }) {
  const [studio, setStudio] = useState(props.studios[0] ?? 'Beat81');
  const [date, setDate] = useState(defaultWorkoutDay(props.today));
  const [time, setTime] = useState('07:00');
  const [error, setError] = useState('');

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!studio.trim()) return;
    try {
      await api.addDemoWorkout(studio.trim(), date, time || null);
      props.onAdded();
    } catch (caught) {
      setError(errorMessage(caught));
    }
  }

  return (
    <Sheet label="Add a workout" onClose={props.onClose}>
      <form className="demo-form" onSubmit={(event) => void submit(event)}>
        <p className="sheet-title">Add a workout</p>
        <label className="field">
          <span className="field-label">Studio</span>
          <input value={studio} onChange={(event) => setStudio(event.target.value)} maxLength={60} enterKeyHint="done" />
        </label>
        <DayChips days={workoutDays(props.today)} value={date} onChange={setDate} />
        <TimeRow value={time} onChange={setTime} />
        {error && <p className="hint">{error}</p>}
        <button className="cta" disabled={!studio.trim()}>
          Add to the pool
        </button>
      </form>
    </Sheet>
  );
}

/** Day, time and an optional title: this month's date night, planned by hand. */
export function AddDateNightSheet(props: { today: string; onAdded: () => void; onClose: () => void }) {
  const days = dateNightDays(props.today);
  const [date, setDate] = useState((days.find((day) => day.date > props.today) ?? days[0]!).date);
  const [time, setTime] = useState('20:00');
  const [title, setTitle] = useState('');
  const [error, setError] = useState('');

  async function submit(event: FormEvent) {
    event.preventDefault();
    try {
      await api.addDemoDateNight(date, time || null, title.trim() || undefined);
      props.onAdded();
    } catch (caught) {
      setError(errorMessage(caught));
    }
  }

  return (
    <Sheet label="Add a date night" onClose={props.onClose}>
      <form className="demo-form" onSubmit={(event) => void submit(event)}>
        <p className="sheet-title">Add a date night</p>
        <DayChips days={days} value={date} onChange={setDate} />
        <TimeRow value={time} onChange={setTime} />
        <label className="field">
          <span className="field-label">Title (optional)</span>
          <input value={title} placeholder="Date night – Ramen" onChange={(event) => setTitle(event.target.value)} maxLength={60} enterKeyHint="done" />
        </label>
        {error && <p className="hint">{error}</p>}
        <button className="cta">Plan it</button>
      </form>
    </Sheet>
  );
}
