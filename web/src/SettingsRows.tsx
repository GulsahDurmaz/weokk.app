// Settings rows that are shown on more than one settings page (the main one, the exercise
// page's and the date night page's). Each is written once here, with its own saving.
import { useEffect, useState } from 'react';
import type { CalendarLinks, Me } from '@weok/shared';
import { api } from './api.ts';
import { CalendarLinksForm } from './CalendarLinks.tsx';
import { Icon } from './icons.tsx';
import { Sheet } from './Sheet.tsx';

const today = () => new Date().toISOString().slice(0, 10);

/** The home's calendar link: whether it is linked, and the sheet to set or change it. */
export function CalendarRow(props: { onClosed?: () => void }) {
  const [links, setLinks] = useState<CalendarLinks | undefined>(undefined);
  const [open, setOpen] = useState(false);
  const load = () => void api.calendarLinks().then(setLinks, () => {});
  useEffect(load, []);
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
  const [metOn, setMetOn] = useState(me.home.metOn ?? '');
  return (
    <label className="row">
      <span className="spacer" />
      <span className="grow">We met on</span>
      <input
        type="date"
        className="value"
        max={today()}
        value={metOn}
        onChange={(event) => {
          setMetOn(event.target.value);
          // Show the change at once, then save; on failure reload what the server has.
          void api.updateHome({ metOn: event.target.value || null }).then(onChanged, onChanged);
        }}
      />
    </label>
  );
}

/**
 * A birthday of someone in the home: your own, or your partner's (shown with their
 * initial). Either person can set either one; it is the one value Weeks of my life uses.
 */
export function BirthdayRow(props: { label: string; member: { id: string; initial: string; birthday: string | null }; showInitial?: boolean; onChanged: () => void }) {
  const [birthday, setBirthday] = useState(props.member.birthday ?? '');
  return (
    <label className="row">
      <span className="spacer" />
      <span className="grow">{props.label}</span>
      {props.showInitial && <span className="value strong">{props.member.initial}</span>}
      <input
        type="date"
        className="value"
        aria-label={`${props.label}${props.showInitial ? ` (${props.member.initial})` : ''}`}
        max={today()}
        value={birthday}
        onChange={(event) => {
          setBirthday(event.target.value);
          if (event.target.value) void api.updateMember(props.member.id, { birthday: event.target.value }).then(props.onChanged, props.onChanged);
        }}
      />
    </label>
  );
}
