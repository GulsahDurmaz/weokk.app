// Development only (see the lazy import in Home.tsx): fakes the data of the four sections
// so every home-screen state can be checked before the sections exist. It runs the real
// homeState() on the faked input, so what you see is what the server would send.
import { useEffect, useState } from 'react';
import type { CSSProperties, ReactNode } from 'react';
import { homeState } from '@weok/shared';
import type { Circle, HomeInput } from '@weok/shared';
import { SCENARIOS } from '@weok/shared/scenarios';

const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const DEFAULTS = SCENARIOS[0]!.input;

const panel: CSSProperties = {
  position: 'fixed',
  left: 8,
  right: 8,
  bottom: 8,
  maxWidth: 420,
  padding: 10,
  borderRadius: 12,
  background: 'rgba(255,255,255,0.92)',
  boxShadow: '0 2px 12px rgba(0,0,0,0.15)',
  font: '12px/1.4 system-ui',
  display: 'flex',
  flexDirection: 'column',
  gap: 6,
};
const row: CSSProperties = { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 6 };
const chip: CSSProperties = { padding: '3px 8px', borderRadius: 10, border: '1px solid rgba(0,0,0,0.25)', fontSize: 12 };
const field: CSSProperties = { width: 44, height: 22, padding: 2, fontSize: 12, border: '1px solid rgba(0,0,0,0.25)', borderRadius: 4 };

function Num({ label, value, onChange }: { label: string; value: number; onChange: (value: number) => void }) {
  return (
    <label style={{ ...row, gap: 3, width: 'auto', flexDirection: 'row' }}>
      {label}
      <input type="number" min={0} style={field} value={value} onChange={(e) => onChange(Number(e.target.value))} />
    </label>
  );
}

/** One section's row: a checkbox for "has any data at all", then its numbers. */
function Section<K extends 'meals' | 'shopping' | 'exercise' | 'events'>(props: {
  name: K;
  input: HomeInput;
  set: (input: HomeInput) => void;
  children: (value: NonNullable<HomeInput[K]>, change: (value: NonNullable<HomeInput[K]>) => void) => ReactNode;
}) {
  const { name, input, set } = props;
  const value = input[name];
  return (
    <div style={row}>
      <label style={{ ...row, gap: 3, width: 72, flexDirection: 'row' }}>
        <input
          type="checkbox"
          style={{ width: 'auto', height: 'auto' }}
          checked={value !== null}
          onChange={(e) => set({ ...input, [name]: e.target.checked ? DEFAULTS[name] : null })}
        />
        <b>{name}</b>
      </label>
      {value !== null && props.children(value as NonNullable<HomeInput[K]>, (next) => set({ ...input, [name]: next }))}
    </div>
  );
}

export default function DevPanel({ onChange }: { onChange: (circles: Circle[] | null) => void }) {
  const [open, setOpen] = useState(false);
  // null: show the real data from the server
  const [input, setInput] = useState<HomeInput | null>(null);
  const [preset, setPreset] = useState('');

  useEffect(() => onChange(input ? homeState(input) : null), [input, onChange]);

  const edit = (next: HomeInput) => {
    setPreset('');
    setInput(next);
  };

  if (!open) {
    return (
      <button style={{ ...chip, position: 'fixed', left: 8, bottom: 8, background: '#fff' }} onClick={() => setOpen(true)}>
        dev
      </button>
    );
  }

  return (
    <div style={panel}>
      <div style={row}>
        <button style={{ ...chip, fontWeight: input ? 400 : 700 }} onClick={() => { setInput(null); setPreset(''); }}>
          live
        </button>
        {SCENARIOS.map((scenario) => (
          <button
            key={scenario.screen}
            title={scenario.title}
            style={{ ...chip, fontWeight: preset === scenario.screen ? 700 : 400 }}
            onClick={() => { setInput(scenario.input); setPreset(scenario.screen); }}
          >
            {scenario.screen}
          </button>
        ))}
        <button style={{ ...chip, marginLeft: 'auto' }} onClick={() => setOpen(false)}>
          hide
        </button>
      </div>
      {input && (
        <>
          <div style={row}>
            <b style={{ width: 72 }}>now</b>
            <select
              style={{ ...field, width: 'auto' }}
              value={input.now.weekday}
              onChange={(e) => edit({ ...input, now: { ...input.now, weekday: Number(e.target.value) } })}
            >
              {DAYS.map((day, index) => (
                <option key={day} value={index + 1}>
                  {day}
                </option>
              ))}
            </select>
            <Num
              label="hour"
              value={Math.floor(input.now.minutes / 60)}
              onChange={(hour) => edit({ ...input, now: { ...input.now, minutes: Math.min(23, hour) * 60 } })}
            />
          </div>
          <Section name="meals" input={input} set={edit}>
            {(meals, change) => (
              <>
                <Num label="chosen" value={meals.chosen} onChange={(chosen) => change({ ...meals, chosen })} />
                <Num label="portions left" value={meals.portionsLeft} onChange={(portionsLeft) => change({ ...meals, portionsLeft })} />
                <Num label="of" value={meals.portionsTotal} onChange={(portionsTotal) => change({ ...meals, portionsTotal })} />
              </>
            )}
          </Section>
          <Section name="shopping" input={input} set={edit}>
            {(shopping, change) => (
              <>
                <Num label="needed" value={shopping.needed} onChange={(needed) => change({ ...shopping, needed })} />
                <Num
                  label="min to shopping"
                  value={shopping.minutesToShopping ?? 0}
                  onChange={(minutesToShopping) => change({ ...shopping, minutesToShopping })}
                />
              </>
            )}
          </Section>
          <Section name="exercise" input={input} set={edit}>
            {(exercise, change) => (
              <>
                <Num label="days left" value={exercise.daysLeft} onChange={(daysLeft) => change({ ...exercise, daysLeft })} />
                {exercise.members.map((member, index) => {
                  const update = (patch: Partial<typeof member>) =>
                    change({ ...exercise, members: exercise.members.map((m, i) => (i === index ? { ...m, ...patch } : m)) });
                  return (
                    <span key={index} style={row}>
                      <Num label={`#${index + 1} target`} value={member.target} onChange={(target) => update({ target })} />
                      <Num label="done" value={member.done} onChange={(done) => update({ done })} />
                      <Num label="booked" value={member.booked} onChange={(booked) => update({ booked })} />
                    </span>
                  );
                })}
              </>
            )}
          </Section>
          <Section name="events" input={input} set={edit}>
            {(events, change) => (
              <>
                <label style={{ ...row, gap: 3, width: 'auto', flexDirection: 'row' }}>
                  <input
                    type="checkbox"
                    style={{ width: 'auto', height: 'auto' }}
                    checked={events.done}
                    onChange={(e) => change({ ...events, done: e.target.checked })}
                  />
                  date night done
                </label>
                <label style={{ ...row, gap: 3, width: 'auto', flexDirection: 'row' }}>
                  <input
                    type="checkbox"
                    style={{ width: 'auto', height: 'auto' }}
                    checked={events.daysToNext !== null}
                    onChange={(e) => change({ ...events, daysToNext: e.target.checked ? 7 : null })}
                  />
                  planned
                </label>
                {events.daysToNext !== null && <Num label="in days" value={events.daysToNext} onChange={(days) => change({ ...events, daysToNext: days })} />}
              </>
            )}
          </Section>
          <div style={{ opacity: 0.6 }}>
            {homeState(input).map((c) => `${c.section} ${c.state} ${c.size.toFixed(2)}${c.lift ? ` ↑${c.lift}` : ''}`).join(' · ')}
          </div>
        </>
      )}
    </div>
  );
}
