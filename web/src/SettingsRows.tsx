// Settings rows that are shown on more than one settings page (the main one, the exercise
// page's and the date night page's). Each is written once here, with its own saving.
import { forwardRef, useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { MAX_PORTIONS, MEAL_SLOTS } from '@weok/shared';
import type { CalendarLinks, Item, Me } from '@weok/shared';
import { api } from './api.ts';
import { CalendarLinksForm } from './CalendarLinks.tsx';
import { Icon } from './icons.tsx';
import { NotInDemoRow, useDemo } from './demo.tsx';
import { Sheet } from './Sheet.tsx';
import { fullDate, parseWeeklyTime, WEEKDAYS } from './time.ts';

const today = () => new Date().toISOString().slice(0, 10);

/** The home's calendar link: whether it is linked, and the sheet to set or change it. */
export function CalendarRow(props: { onClosed?: () => void }) {
  // A demo home has no calendar link: there the row only says so.
  const demo = useDemo();
  const [links, setLinks] = useState<CalendarLinks | undefined>(undefined);
  const [open, setOpen] = useState(false);
  const load = () => void (demo || api.calendarLinks().then(setLinks, () => {}));
  useEffect(load, []);
  if (demo) return <NotInDemoRow label="Calendar" />;
  const state = links === undefined ? '' : links.calendar.linked ? (links.calendar.failing ? 'Could not be read' : 'Linked') : 'Not linked';

  return (
    <>
      <button className="row" onClick={() => setOpen(true)}>
        <Icon name="events" />
        <span className="grow">Calendar</span>
        <span className="value">{state}</span>
      </button>
      {open && (
        <Sheet
          label="Calendar"
          onClose={() => {
            setOpen(false);
            load();
            props.onClosed?.();
          }}
        >
          <CalendarLinksForm />
        </Sheet>
      )}
    </>
  );
}

/** The day the two met: the home's, used by Weeks of my life. Either person can set it. */
export function MetOnRow({ me, onChanged }: { me: Me; onChanged: () => void }) {
  // Show the change at once, then save; on failure reload what the server has.
  return <DateRow label="We met on" value={me.home.metOn} onChange={(metOn) => void api.updateHome({ metOn: metOn || null }).then(onChanged, onChanged)} />;
}

/**
 * A row that holds a date (a birthday, the day we met). The row shows the date as text,
 * or "Add" while there is none, and the browser's own date field lies invisibly over the
 * whole row, so a tap anywhere on it opens the phone's date picker.
 *
 * It is built this way because a bare date field in the row did not work on the iPhone:
 * an empty one is drawn with no width at all, so there was nothing to tap, and a tap on
 * the row's label never opens the picker there.
 */
function DateRow(props: { label: string; value: string | null; onChange: (value: string) => void }) {
  const [value, setValue] = useState(props.value ?? '');
  // What the server has wins once it answers (also when a save failed).
  useEffect(() => setValue(props.value ?? ''), [props.value]);
  return (
    <label className="row date-row">
      <span className="spacer" />
      <span className="grow">{props.label}</span>
      <span className={value ? 'value' : 'value add'}>{value ? fullDate(value) : 'Add'}</span>
      <input
        type="date"
        className="date-cover"
        aria-label={props.label}
        max={today()}
        value={value}
        // Desktop browsers open their picker only from its small icon: open it for any click.
        onClick={(event) => {
          try {
            event.currentTarget.showPicker?.();
          } catch {
            // Not allowed or not there: the field itself still works.
          }
        }}
        onChange={(event) => {
          setValue(event.target.value);
          props.onChange(event.target.value);
        }}
      />
    </label>
  );
}

/**
 * A birthday of someone in the home: your own ("Your birthday"), or your partner's,
 * labelled with their initial ("E’s birthday"). Either person can set either one; it is
 * the one value Weeks of my life uses.
 */
export function BirthdayRow(props: { label: string; member: { id: string; birthday: string | null }; onChanged: () => void }) {
  return (
    <DateRow
      label={props.label}
      value={props.member.birthday}
      // A birthday is never cleared: an emptied field changes nothing.
      onChange={(birthday) => birthday && void api.updateMember(props.member.id, { birthday }).then(props.onChanged, props.onChanged)}
    />
  );
}

/** A day of the week and a time of day ("Sat 10:00"), saved as soon as both are there. */
export function WeeklyTimePicker(props: { label: string; value: string | null; onChange: (value: string) => void }) {
  const [current, setCurrent] = useState(() => parseWeeklyTime(props.value));
  const change = (next: { weekday: number; time: string }) => {
    setCurrent(next);
    if (next.time) props.onChange(`${next.weekday} ${next.time}`);
  };
  return (
    <>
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
    </>
  );
}

/** A settings row for a weekly time such as "Sat 10:00": a day and a time of day. */
export function WeeklyTimeRow(props: { icon: 'shopping' | 'meals'; label: string; value: string | null; onChange: (value: string) => void }) {
  return (
    <div className="row">
      <Icon name={props.icon} />
      <span className="grow">{props.label}</span>
      <WeeklyTimePicker label={props.label} value={props.value} onChange={props.onChange} />
    </div>
  );
}

/** When the home goes shopping. The same value as the divider on the shopping page. */
export function ShoppingTimeRow({ me, onChanged }: { me: Me; onChanged: () => void }) {
  return (
    <WeeklyTimeRow
      icon="shopping"
      label="Shopping time"
      value={me.home.shoppingTime}
      onChange={(shoppingTime) => void api.updateHome({ shoppingTime }).then(onChanged, onChanged)}
    />
  );
}

const STAPLE_STATE: Record<string, string> = { unknown: 'Unknown', needed: 'Out', home: 'At home' };

/** What the home buys every week: the list, with a row to add one and "Remove" on each. */
export function StaplesRow({ onChanged }: { onChanged: () => void }) {
  const [staples, setStaples] = useState<Item[] | undefined>(undefined);
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const load = () => void api.items().then((list) => setStaples(list.staples), () => {});
  useEffect(load, []);
  const after = (request: Promise<unknown>) =>
    void request.catch(() => {}).then(() => {
      load();
      onChanged();
    });

  function add(event: FormEvent) {
    event.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) return;
    setName('');
    after(api.addItem(trimmed, 'staple'));
  }

  return (
    <>
      <button className="row" onClick={() => setOpen(true)}>
        <Icon name="shopping" />
        <span className="grow">Bought every week</span>
        <span className="value">{staples?.length ?? ''}</span>
      </button>
      {open && (
        <Sheet label="Bought every week" onClose={() => setOpen(false)}>
          <p className="sheet-title">Bought every week</p>
          <div className="rows flush">
            {(staples ?? []).map((item) => (
              <div key={item.id} className="row short">
                <span className="grow">{item.name}</span>
                <span className="value">{STAPLE_STATE[item.state]}</span>
                <button className="quiet" aria-label={`Remove ${item.name}`} onClick={() => after(api.deleteItem(item.id))}>
                  Remove
                </button>
              </div>
            ))}
            <form className="sheet-row" onSubmit={add}>
              <Icon name="shopping" size={20} />
              <input aria-label="Item" placeholder="Milk, Eggs …" value={name} onChange={(event) => setName(event.target.value)} maxLength={40} enterKeyHint="done" />
              <button className="ring small" aria-label="Add">
                <Icon name="plus" size={14} />
              </button>
            </form>
          </div>
        </Sheet>
      )}
    </>
  );
}

/**
 * The line across a section page that carries its weekly time ("Sat 10:00"). Tapping the
 * time shows a day and a time to pick right there; it is saved at once, and it is the
 * same value as in settings. Used by the shopping page and the meals page.
 */
export const WeeklyTimeDivider = forwardRef<HTMLDivElement, { label: string; value: string | null; text: string | null; soon?: boolean; onChange: (value: string) => void }>(
  function WeeklyTimeDivider(props, ref) {
    const [picking, setPicking] = useState(false);
    return (
      <div className="weekly-time" ref={ref}>
        <span className="rule" />
        {picking ? (
          <span className="time-pick">
            <WeeklyTimePicker label={props.label} value={props.value} onChange={props.onChange} />
            <button className="quiet" onClick={() => setPicking(false)}>
              Done
            </button>
          </span>
        ) : (
          <button className={props.soon ? 'time-tap soon' : 'time-tap'} aria-label={`${props.label}: ${props.text ?? 'not set'}. Change`} onClick={() => setPicking(true)}>
            {props.text ?? 'Set a time'}
          </button>
        )}
        <span className="rule short" />
      </div>
    );
  },
);

/** When the home cooks. The same value as the divider on the meals page. */
export function CookingTimeRow({ me, onChanged }: { me: Me; onChanged: () => void }) {
  return (
    <WeeklyTimeRow
      icon="meals"
      label="Cooking time"
      value={me.home.cookingTime}
      onChange={(cookingTime) => void api.updateHome({ cookingTime }).then(onChanged, onChanged)}
    />
  );
}

/** A settings row with a number and − / + around it. */
function StepperRow(props: { icon: 'meals'; label: string; value: number; min: number; max: number; onChange: (value: number) => void }) {
  const [value, setValue] = useState(props.value);
  const change = (next: number) => {
    const clamped = Math.min(props.max, Math.max(props.min, next));
    if (clamped === value) return;
    setValue(clamped); // shown at once, then saved
    props.onChange(clamped);
  };
  return (
    <div className="row">
      <Icon name={props.icon} />
      <span className="grow">{props.label}</span>
      <button className="ring small" aria-label={`${props.label}: fewer`} disabled={value <= props.min} onClick={() => change(value - 1)}>
        −
      </button>
      <span className="value strong">{value}</span>
      <button className="ring small" aria-label={`${props.label}: more`} disabled={value >= props.max} onClick={() => change(value + 1)}>
        +
      </button>
    </div>
  );
}

/** How many portions a newly planned meal has. Meals already planned keep theirs. */
export function DefaultPortionsRow({ me, onChanged }: { me: Me; onChanged: () => void }) {
  return (
    <StepperRow
      icon="meals"
      label="Portions for a new meal"
      value={me.home.defaultPortions}
      min={1}
      max={MAX_PORTIONS}
      onChange={(defaultPortions) => void api.updateHome({ defaultPortions }).then(onChanged, onChanged)}
    />
  );
}

/** How many meals make a full week: the home circle and the red empty slots follow it. */
export function MealsTargetRow({ me, onChanged }: { me: Me; onChanged: () => void }) {
  return (
    <StepperRow
      icon="meals"
      label="Meals per week"
      value={me.home.mealsTarget}
      min={1}
      max={MEAL_SLOTS}
      onChange={(mealsTarget) => void api.updateHome({ mealsTarget }).then(onChanged, onChanged)}
    />
  );
}
