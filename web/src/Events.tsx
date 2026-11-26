import { useCallback, useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { EVENTS_HORIZON_DAYS } from '@weok/shared';
import type { EventItem, EventList } from '@weok/shared';
import { api } from './api.ts';
import { Icon } from './icons.tsx';
import { useForeground, useLive } from './live.ts';
import { navigate } from './nav.ts';
import { Sheet } from './Sheet.tsx';
import { daysBetween, formatDate, formatWhen } from './time.ts';

/** The horizon holds this many circles. */
const VISIBLE = 4;
const LARGEST = 120;
const SMALLEST = 44;
const TOGETHER_RING = 56;

/** The closer, the bigger: 120 px today or tomorrow, shrinking quickly, never below 44. */
const diameter = (days: number) => Math.round(Math.max(SMALLEST, LARGEST / Math.max(1, days) ** 0.6));

/** The event card (design 23). */
function EventCard(props: { event: EventItem; onEdit: () => void; onRemove: () => void; onClose: () => void }) {
  const { event, onRemove, onClose } = props;
  return (
    <Sheet label={event.title} onClose={onClose}>
      <div className="card-head">
        <h2>{event.title}</h2>
      </div>
      <p className="card-when">
        {formatDate(event.date)}
        {event.time ? ` · ${event.time}` : ''}
        {event.together ? ' · Both of us' : ''}
      </p>
      {event.note && <p className="recipe">{event.note}</p>}
      <div className="card-actions">
        {event.fromCalendar ? (
          <span className="hint">From your calendar. Change it there.</span>
        ) : (
          <div className="card-links">
            <button className="quiet" onClick={props.onEdit}>
              Edit
            </button>
            <button className="quiet" onClick={onRemove}>
              Remove
            </button>
          </div>
        )}
      </div>
    </Sheet>
  );
}

/** Add an event (design 31), or edit one: the same sheet, filled in. */
export function AddEventSheet(props: {
  today: string;
  together?: boolean;
  /** The event being edited. */
  event?: EventItem;
  onAdded: () => void;
  onClose: () => void;
}) {
  const editing = props.event;
  const [title, setTitle] = useState(editing?.title ?? '');
  const [date, setDate] = useState(editing?.date ?? props.today);
  const [time, setTime] = useState(editing?.time ?? '');
  const [together, setTogether] = useState(editing?.together ?? props.together ?? false);
  const [note, setNote] = useState(editing?.note ?? '');

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!title.trim() || !date) return;
    const fields = { title: title.trim(), date, time: time || null, together, note: note.trim() };
    await (editing ? api.updateEvent(editing.id, fields) : api.addEvent(fields)).catch(() => {});
    props.onAdded();
    props.onClose();
  }

  return (
    <Sheet label={editing ? `Edit ${editing.title}` : 'Add an event'} onClose={props.onClose}>
      <form className="event-form" onSubmit={submit}>
        <div className="sheet-row">
          <Icon name="events" size={20} />
          <input aria-label="Event" placeholder="Event" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={60} autoFocus />
          <button className="round" aria-label={editing ? 'Save' : 'Add'}>
            <Icon name={editing ? 'check' : 'plus'} size={18} />
          </button>
        </div>
        <div className="chips">
          <input type="date" className="chip on" aria-label="Day" value={date} min={editing ? undefined : props.today} onChange={(e) => setDate(e.target.value)} required />
          <input type="time" className={time ? 'chip on' : 'chip'} aria-label="Time (optional)" value={time} onChange={(e) => setTime(e.target.value)} />
          <button type="button" className={together ? 'chip on' : 'chip'} aria-pressed={together} onClick={() => setTogether(!together)}>
            Both of us
          </button>
        </div>
        <input className="note" aria-label="Note" placeholder="Note (optional)" value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} />
      </form>
    </Sheet>
  );
}

type Slot = { kind: 'event'; event: EventItem; size: number } | { kind: 'together' };

export function Events() {
  const [list, setList] = useState<EventList | undefined>(undefined);
  const [open, setOpen] = useState<EventItem | null>(null);
  const [adding, setAdding] = useState<{ together: boolean } | null>(null);
  const [editing, setEditing] = useState<EventItem | null>(null);

  const load = useCallback(() => api.events().then(setList, () => {}), []);
  useEffect(() => void load(), [load]);
  useForeground(() => void load());
  useLive((event) => {
    if (event.type.startsWith('event.') || event.type === 'calendar.synced') void load();
  });

  if (!list) return <main className="home" />;

  // Events sit on the horizon in order of time. When nothing is planned together within
  // 14 days, an empty red ring takes its place in that order: after what is near.
  const slots: Slot[] = list.events.map((event) => ({
    kind: 'event',
    event,
    size: diameter(daysBetween(list.today, event.date)),
  }));
  if (!list.togetherSoon) {
    const near = list.events.filter((event) => daysBetween(list.today, event.date) <= EVENTS_HORIZON_DAYS).length;
    slots.splice(Math.min(near, VISIBLE - 1), 0, { kind: 'together' });
  }

  return (
    <main className="home">
      <button className="back" aria-label="Back" onClick={() => navigate('/')}>
        <Icon name="back" size={22} />
      </button>
      <span className="page-icon" aria-hidden="true">
        <Icon name="events" size={22} />
      </span>

      <div className="events-line" />
      <div className="events-row">
        {slots.slice(0, VISIBLE).map((slot) =>
          slot.kind === 'together' ? (
            <button
              key="together"
              className="event"
              style={{ width: TOGETHER_RING, marginTop: LARGEST - TOGETHER_RING }}
              aria-label="Nothing planned together – plan time for two"
              onClick={() => setAdding({ together: true })}
            >
              <span className="event-circle missing" style={{ width: TOGETHER_RING, height: TOGETHER_RING }} />
            </button>
          ) : (
            <button
              key={slot.event.id}
              className="event"
              style={{ width: slot.size, marginTop: LARGEST - slot.size }}
              aria-label={`${slot.event.title}, ${formatWhen(slot.event.date, list.today)}`}
              onClick={() => setOpen(slot.event)}
            >
              <span className="event-circle" style={{ width: slot.size, height: slot.size }} />
              <span className="event-title">{slot.event.title}</span>
              <span className="event-when">{formatWhen(slot.event.date, list.today)}</span>
            </button>
          ),
        )}
      </div>

      <button className="add" aria-label="Add an event" onClick={() => setAdding({ together: false })}>
        <Icon name="plus" size={18} />
      </button>

      {adding && <AddEventSheet today={list.today} together={adding.together} onAdded={() => void load()} onClose={() => setAdding(null)} />}
      {editing && <AddEventSheet today={list.today} event={editing} onAdded={() => void load()} onClose={() => setEditing(null)} />}
      {open && (
        <EventCard
          event={open}
          onClose={() => setOpen(null)}
          onEdit={() => {
            setEditing(open);
            setOpen(null);
          }}
          onRemove={() => {
            setOpen(null);
            void api.deleteEvent(open.id).then(load, load);
          }}
        />
      )}
    </main>
  );
}
