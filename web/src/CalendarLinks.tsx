import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import type { CalendarLinks, CalendarPreview } from '@weok/shared';
import { api, errorMessage } from './api.ts';
import { Icon } from './icons.tsx';

/** Where the link is found on an iPhone, step by step (the English iOS names). */
const STEPS = ['Calendar', 'Calendars', 'ⓘ next to the calendar', 'Public Calendar', 'Share Link', 'Copy'];

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/**
 * The home's calendar (designs 29 and 32): one link for everything. Workouts, the pool
 * and date night are all read from it; either person can set or change it and both use
 * it. A web app cannot ask an iPhone for calendar access, so the calendar is made public
 * and its link pasted here. A pasted link is read at once and what it holds is shown
 * before it is saved. Below it, our own feed for the phone's Calendar app.
 * Used in setup and in settings.
 */
export function CalendarLinksForm() {
  const [links, setLinks] = useState<CalendarLinks | undefined>(undefined);
  const [value, setValue] = useState('');
  /** A link that has been read but not saved yet, with what was found in it. */
  const [checked, setChecked] = useState<{ url: string; found: CalendarPreview } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    api.calendarLinks().then(setLinks, () => {});
  }, []);

  if (!links) return null;
  const status = links.calendar;

  /** Reads the calendar behind a link right away, without saving it. */
  async function check(input: string) {
    const url = input.trim();
    if (!url) return;
    setBusy(true);
    setError('');
    setChecked(null);
    try {
      setChecked({ url, found: await api.previewCalendar(url) });
    } catch (caught) {
      setError(errorMessage(caught));
    }
    setBusy(false);
  }

  // The clipboard may only be read after a tap; where that is not possible, the field is there.
  async function paste() {
    setError('');
    try {
      const text = (await navigator.clipboard.readText()).trim();
      if (!text) return setError('The clipboard is empty. Copy the calendar’s link first.');
      setValue(text);
      await check(text);
    } catch {
      setError('The clipboard could not be read. Paste the link into the field instead.');
    }
  }

  async function save(url: string | null) {
    setBusy(true);
    setError('');
    try {
      setLinks(await api.saveCalendarLink(url));
      setValue('');
      setChecked(null);
    } catch (caught) {
      setError(errorMessage(caught));
    }
    setBusy(false);
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    void check(value);
  }

  async function createFeed() {
    const { feedUrl } = await api.createFeed();
    setLinks({ ...links!, feedUrl });
  }

  return (
    <div className="calendar-links">
      <span className="label">Calendar</span>
      <p className="hint">One shared calendar for everything: workouts and date night are read from it. Either of you can set it.</p>
      <ol className="link-steps" aria-label="Where to find the link on your iPhone">
        {STEPS.map((step) => (
          <li key={step}>{step}</li>
        ))}
      </ol>

      <button type="button" className="pill" onClick={() => void paste()} disabled={busy}>
        Paste link
      </button>
      <form className="link-field" onSubmit={submit}>
        <label>
          <span className="label">Or paste it here</span>
          <input
            aria-label="Calendar link"
            placeholder={status.linked ? 'Linked. Paste a new link to replace it' : 'webcal:// or https://'}
            value={value}
            onChange={(event) => {
              setValue(event.target.value);
              setChecked(null);
            }}
            onBlur={() => value.trim() && value.trim() !== checked?.url && void check(value)}
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            inputMode="url"
            disabled={busy}
          />
        </label>
      </form>

      {busy && <p className="hint">Reading the calendar…</p>}
      {error && (
        <p className="hint link-error" role="alert">
          {error}
        </p>
      )}
      {checked && (
        <div className="link-found" role="status">
          <p>
            Found: {count(checked.found.workouts, 'workout', 'workouts')} in the last {checked.found.days} days,{' '}
            {count(checked.found.dateNights, 'date night', 'date nights')}.
          </p>
          <button type="button" className="pill" onClick={() => void save(checked.url)} disabled={busy}>
            {status.linked ? 'Replace the calendar' : 'Use this calendar'}
          </button>
        </div>
      )}

      {status.linked && !checked && (
        <span className="link-state">
          <span className={status.failing ? 'mark unbooked' : 'mark dot small'} />
          <span className="hint">{status.failing ? 'Linked, but it could not be read' : 'Linked'}</span>
          <button type="button" className="quiet" onClick={() => void save(null)} disabled={busy}>
            Remove
          </button>
        </span>
      )}

      {links.feedUrl ? (
        <>
          <a className="pill" href={links.feedUrl}>
            <Icon name="events" />
            Add this app’s calendar to iPhone
          </a>
          <button className="quiet" onClick={() => void createFeed()}>
            Make a new link (the old one stops working)
          </button>
        </>
      ) : (
        <button className="pill" onClick={() => void createFeed()}>
          <Icon name="events" />
          Add this app’s calendar to iPhone
        </button>
      )}
    </div>
  );
}
