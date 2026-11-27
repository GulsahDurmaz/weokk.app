import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import type { CalendarLinks, LinkStatus } from '@weok/shared';
import { api, errorMessage } from './api.ts';
import { Icon } from './icons.tsx';

/** One link: paste to set or replace it; once linked it can be removed. The address is never shown again. */
function LinkField(props: { label: string; status: LinkStatus; onSave: (url: string | null) => Promise<void> }) {
  const { status } = props;
  const [value, setValue] = useState('');
  const [busy, setBusy] = useState(false);

  async function save(url: string | null) {
    setBusy(true);
    await props.onSave(url);
    setValue('');
    setBusy(false);
  }
  function submit(event: FormEvent) {
    event.preventDefault();
    if (value.trim()) void save(value.trim());
  }

  return (
    <form className="link-field" onSubmit={submit}>
      <label>
        <span className="label">{props.label}</span>
        <input
          placeholder={status.linked ? 'Linked. Paste a new link to replace it' : 'webcal://…'}
          value={value}
          onChange={(event) => setValue(event.target.value)}
          onBlur={() => value.trim() && void save(value.trim())}
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          inputMode="url"
          disabled={busy}
        />
      </label>
      {status.linked && (
        <span className="link-state">
          <span className={status.failing ? 'mark unbooked' : 'mark dot small'} />
          <span className="hint">{status.failing ? 'Linked, but it could not be read' : 'Linked'}</span>
          <button type="button" className="quiet" onClick={() => void save(null)} disabled={busy}>
            Remove
          </button>
        </span>
      )}
    </form>
  );
}

/**
 * Calendar links (designs 29 and 32): the person's Sport calendar, the home's Us calendar,
 * and our own feed for the phone's Calendar app. Used in setup and in settings. With
 * `only="sport"` it is just the Sport calendar link (the exercise settings).
 */
export function CalendarLinksForm(props: { only?: 'sport' } = {}) {
  const [links, setLinks] = useState<CalendarLinks | undefined>(undefined);
  const [error, setError] = useState('');

  useEffect(() => {
    api.calendarLinks().then(setLinks, () => {});
  }, []);

  if (!links) return null;

  const save = (kind: 'sport' | 'us') => async (url: string | null) => {
    setError('');
    try {
      setLinks(await api.saveCalendarLinks({ [kind]: url }));
    } catch (caught) {
      setError(errorMessage(caught));
    }
  };

  async function createFeed() {
    const { feedUrl } = await api.createFeed();
    setLinks({ ...links!, feedUrl });
  }

  return (
    <div className="calendar-links">
      <LinkField label="Sport calendar link" status={links.sport} onSave={save('sport')} />
      {!props.only && <LinkField label="Us calendar link" status={links.us} onSave={save('us')} />}
      {error && <p className="hint">{error}</p>}
      <p className="hint">
        In iPhone Calendar, open the calendar’s info, turn on Public Calendar and copy its link.{props.only ? '' : ' Both are optional.'}
      </p>
      {props.only ? null : links.feedUrl ? (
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
