import type { Me } from '@weok/shared';
import { Icon } from './icons.tsx';
import { goBack } from './nav.ts';
import { BirthdayRow, CalendarRow, MetOnRow } from './SettingsRows.tsx';
import { birthdayLabel } from './time.ts';

/**
 * The date night page's own settings: only what has to do with the two of us. The
 * partner's birthday (labelled with their initial: "E’s birthday"), the day we met, and
 * the shared calendar. The rows are the same
 * components (and the same stored values) as on the main settings page.
 */
export function DateNightSettings({ me, onChanged }: { me: Me; onChanged: () => void }) {
  const partners = me.members.filter((member) => member.id !== me.member.id);
  return (
    <main className="screen">
      <button className="back" aria-label="Back" onClick={() => goBack('/events')}>
        <Icon name="back" size={22} />
      </button>
      <span className="page-icon" aria-hidden="true">
        <Icon name="events" size={22} />
      </span>
      <div className="rows">
        {partners.map((partner) => (
          <BirthdayRow key={partner.id} label={birthdayLabel(partner, me.member.id)} member={partner} onChanged={onChanged} />
        ))}
        <MetOnRow me={me} onChanged={onChanged} />
        <CalendarRow />
      </div>
    </main>
  );
}
