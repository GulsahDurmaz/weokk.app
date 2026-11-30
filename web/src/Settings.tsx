import { useEffect, useState } from 'react';
import type { Me } from '@weok/shared';
import { api } from './api.ts';
import { ExerciseRows } from './ExerciseSettings.tsx';
import { BirthdayRow, CalendarRow, CookingTimeRow, MealsTargetRow, MetOnRow, ShoppingTimeRow, StaplesRow } from './SettingsRows.tsx';
import { NotInDemoRow } from './demo.tsx';
import { Icon } from './icons.tsx';
import { InviteLink, useInviteLink } from './InviteLink.tsx';
import { goBack } from './nav.ts';
import { birthdayLabel } from './time.ts';
import { pushState, turnOff, turnOn } from './push.ts';
import type { PushState } from './push.ts';
import { Sheet } from './Sheet.tsx';

const today = () => new Date().toISOString().slice(0, 10);

/**
 * Settings in a demo home (design "DemoSettings"): the same rows as far as they make
 * sense for a visitor, the things a demo home does not have greyed out ("Not in the
 * demo"), and two ways out: start over with the sample data, or leave and delete it.
 */
export function DemoSettings(props: { me: Me; onChanged: () => void; onLeft: () => void }) {
  const { me, onChanged } = props;
  const [busy, setBusy] = useState(false);

  async function reset() {
    setBusy(true);
    await api.resetDemo().catch(() => {});
    onChanged();
    setBusy(false);
    goBack('/');
  }
  async function leave() {
    setBusy(true);
    await api.leaveDemo().catch(() => {});
    props.onLeft();
  }

  return (
    <main className="screen">
      <button className="back" aria-label="Back home" onClick={() => goBack('/')}>
        <Icon name="back" size={22} />
      </button>
      <div className="rows">
        <ExerciseRows me={me} onChanged={onChanged} />
        <CookingTimeRow me={me} onChanged={onChanged} />
        <MealsTargetRow me={me} onChanged={onChanged} />
        <ShoppingTimeRow me={me} onChanged={onChanged} />
        <StaplesRow onChanged={onChanged} />
        {/* Weeks of my life needs it, and a visitor has not been asked for one. */}
        <BirthdayRow label={birthdayLabel(me.member, me.member.id)} member={me.member} onChanged={onChanged} />
        <NotInDemoRow label="Notifications" />
        <NotInDemoRow label="Calendar" />
        <NotInDemoRow label="Invite someone" />
      </div>
      <div className="footer demo-footer">
        <button className="outline" disabled={busy} onClick={() => void reset()}>
          Reset demo
        </button>
        <button className="leave" disabled={busy} onClick={() => void leave()}>
          Leave the demo
        </button>
      </div>
    </main>
  );
}

/**
 * Settings (design 32). The sport-related rows are `ExerciseRows`, which the exercise
 * page's own settings show as well.
 */
export function Settings(props: { me: Me; onChanged: () => void; onSignedOut: () => void }) {
  const { me, onChanged } = props;
  const back = () => goBack('/');
  const [homes, setHomes] = useState<number | undefined>(undefined);
  const [reminder, setReminder] = useState(me.home.reminderTime);
  const [push, setPush] = useState<PushState | undefined>(undefined);
  const [pushNote, setPushNote] = useState('');
  useEffect(() => void pushState().then(setPush, () => setPush('unsupported')), []);

  // The permission prompt appears only here, after a tap.
  async function togglePush() {
    setPushNote('');
    try {
      setPush(push === 'on' ? await turnOff() : await turnOn());
    } catch {
      setPushNote('Notifications could not be turned on.');
    }
  }
  async function testPush() {
    const { delivered } = await api.testPush().catch(() => ({ delivered: 0 }));
    setPushNote(delivered > 0 ? 'Sent.' : 'It could not be sent.');
  }
  const link = useInviteLink();
  // The owner can give someone in the home a new recovery code (they cannot sign in and
  // lost theirs). `helping` is that person; `code` the new code once it is made.
  const [helping, setHelping] = useState<{ id: string; initial: string } | null>(null);
  const [code, setCode] = useState('');
  const [codeNote, setCodeNote] = useState('');
  const isOwner = me.member.role === 'owner';
  const closeHelp = () => {
    setHelping(null);
    setCode('');
    setCodeNote('');
  };
  async function newCode() {
    if (!helping) return;
    try {
      setCode((await api.newRecoveryCode(helping.id)).recoveryCode);
    } catch {
      setCodeNote('It could not be made.');
    }
  }
  const isSystemAdmin = me.member.isSystemAdmin;

  useEffect(() => {
    if (isSystemAdmin) api.stats().then((stats) => setHomes(stats.homes), () => {});
  }, [isSystemAdmin]);

  // Show the change at once, then save; on failure reload what the server has.
  const save = (request: Promise<unknown>) => request.then(onChanged, onChanged);

  async function signOut() {
    await api.signOut();
    props.onSignedOut();
  }

  return (
    <main className="screen">
      <button className="back" aria-label="Back" onClick={back}>
        <Icon name="back" size={22} />
      </button>

      <div className="rows">
        <ExerciseRows me={me} onChanged={onChanged} />
        <StaplesRow onChanged={onChanged} />
        <ShoppingTimeRow me={me} onChanged={onChanged} />
        <CookingTimeRow me={me} onChanged={onChanged} />
        <label className="row">
          <span className="spacer" />
          <span className="grow">Planning reminder</span>
          <span className="value">Sun</span>
          <input
            type="time"
            className="value"
            aria-label="Planning reminder: time on Sunday"
            value={reminder}
            onChange={(event) => {
              setReminder(event.target.value);
              if (event.target.value) void save(api.updateHome({ reminderTime: event.target.value }));
            }}
          />
        </label>
        <button className="row" onClick={() => void togglePush()} disabled={push === undefined || push === 'unsupported' || push === 'blocked'}>
          <span className="spacer" />
          <span className="grow">{push === 'on' ? 'Notifications' : 'Turn on notifications'}</span>
          <span className="value">
            {push === 'on' ? 'On' : push === 'blocked' ? 'Blocked in the browser' : push === 'unsupported' ? 'Add to Home Screen first' : 'Off'}
          </span>
        </button>
        {(push === 'on' || pushNote) && (
          <div className="row short">
            <span className="spacer" />
            <span className="grow hint">{pushNote}</span>
            {push === 'on' && (
              <button className="quiet" onClick={() => void testPush()}>
                Send a test
              </button>
            )}
          </div>
        )}
        <CalendarRow />
        <BirthdayRow label={birthdayLabel(me.member, me.member.id)} member={me.member} onChanged={onChanged} />
        <MetOnRow me={me} onChanged={onChanged} />
      </div>

      <div className="people">
        {me.members.map((member) =>
          isOwner ? (
            <button key={member.id} className="dot" aria-label={`${member.initial}: sign-in help`} onClick={() => setHelping(member)}>
              {member.initial}
            </button>
          ) : (
            <span key={member.id} className="dot">
              {member.initial}
            </span>
          ),
        )}
        <button className="ring people-add" aria-label="Invite someone" onClick={() => link.create('join_home')}>
          <Icon name="plus" size={14} />
        </button>
      </div>
      <InviteLink link={link} />
      {helping && (
        <Sheet label={`Sign-in help for ${helping.initial}`} onClose={closeHelp}>
          {code ? (
            <>
              <p className="sheet-title">New recovery code for {helping.initial}</p>
              <ol className="words">
                {code.split(' ').map((word, index) => (
                  <li key={index}>{word}</li>
                ))}
              </ol>
              <p className="hint help-text">
                Shown only once. On {helping.initial}'s phone: open weokk, choose "Use recovery code" on the sign-in screen and enter these words. The old code no longer works.
              </p>
            </>
          ) : (
            <>
              <p className="sheet-title">{helping.initial} can't sign in?</p>
              <p className="hint help-text">
                Make a new recovery code and give it to {helping.initial}. Signing in with it creates a new passkey and keeps everything {helping.initial} has in the home. Don't send a new invite: that would add a second person.
              </p>
              <button className="help-action" onClick={() => void newCode()}>
                New recovery code
              </button>
              {codeNote && <p className="hint help-text">{codeNote}</p>}
            </>
          )}
        </Sheet>
      )}

      <div className="footer">
        {isSystemAdmin && (
          <button className="quiet" onClick={() => link.create('new_home')}>
            Invite a new home{homes === undefined ? '' : ` · ${homes} so far`}
          </button>
        )}
        <button className="quiet" onClick={signOut}>
          Sign out
        </button>
      </div>
    </main>
  );
}
