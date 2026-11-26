import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import type { ExerciseSummary, InviteKind } from '@weok/shared';
import { api, errorMessage } from './api.ts';
import { CalendarLinksForm } from './CalendarLinks.tsx';
import { Icon } from './icons.tsx';
import { InviteLink, useInviteLink } from './InviteLink.tsx';
import { RecoveryWords } from './RecoveryWords.tsx';
import { RecurringEditor } from './Recurring.tsx';
import { Wordmark } from './Wordmark.tsx';

const DEFAULT_TARGET = 4;

/**
 * Setup, opened from an invite link (designs 27–29):
 * 1 you and your home, then the passkey and the recovery code, 2 sports and weekly
 * target, 3 calendar links (design 29).
 */
export function Invite({ onDone }: { onDone: () => void }) {
  // The token lives in the URL fragment, so the browser itself never sends it to a server.
  const [token] = useState(() => location.hash.slice(1));
  const [kind, setKind] = useState<InviteKind | null | undefined>(undefined);
  const [step, setStep] = useState<'you' | 'code' | 'target' | 'calendars'>('you');
  const [initial, setInitial] = useState('');
  const [birthday, setBirthday] = useState('');
  const [homeName, setHomeName] = useState('Our home');
  const [target, setTarget] = useState(DEFAULT_TARGET);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [recoveryCode, setRecoveryCode] = useState('');
  const link = useInviteLink();
  const [exercise, setExercise] = useState<ExerciseSummary | undefined>(undefined);
  const [sport, setSport] = useState('');
  const loadExercise = () => void api.exercise().then(setExercise, () => {});
  const sports = exercise?.me.sports ?? [];

  async function addSport(event: FormEvent) {
    event.preventDefault();
    const name = sport.trim();
    if (!name) return;
    setSport('');
    try {
      await api.addSport(name);
      loadExercise();
    } catch (caught) {
      setError(errorMessage(caught));
    }
  }

  useEffect(() => {
    api.checkInvite(token).then(
      (invite) => setKind(invite.kind),
      () => setKind((known) => known ?? null), // already used by this very setup: keep going
    );
  }, [token]);

  async function createAccount(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      setRecoveryCode(await api.register(token, initial, birthday, kind === 'new_home' ? homeName : undefined));
      setStep('code');
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setBusy(false);
    }
  }

  async function finish() {
    setBusy(true);
    try {
      await api.updateMe({ weeklyTarget: target });
      setStep('calendars');
    } catch (caught) {
      setError(errorMessage(caught));
    }
    setBusy(false);
  }

  if (kind === undefined) return <main className="screen" />;
  if (kind === null) {
    return (
      <main className="screen centered">
        <Wordmark />
        <p className="hint">This invite is no longer valid.</p>
      </main>
    );
  }
  if (step === 'code') return <RecoveryWords code={recoveryCode} onDone={() => setStep('target')} />;

  if (step === 'calendars') {
    return (
      <main className="screen">
        <button className="back" aria-label="Back" onClick={() => setStep('target')}>
          <Icon name="back" size={22} />
        </button>
        <CalendarLinksForm />
        <span className="progress">3 / 3</span>
        <button className="next" aria-label="Done" onClick={onDone}>
          <Icon name="forward" size={22} />
        </button>
      </main>
    );
  }

  if (step === 'target') {
    return (
      <main className="screen">
        <span className="label">Your sports</span>
        {sports.length > 0 && (
          <div className="item-grid">
            {sports.map((entry) => (
              <span key={entry.id} className="item">
                <span className="item-circle filled" />
                <span className="item-name">{entry.name}</span>
              </span>
            ))}
          </div>
        )}
        <form className="sheet-row setup-sport" onSubmit={addSport}>
          <input aria-label="Sport" placeholder="Pilates, Yoga …" value={sport} onChange={(event) => setSport(event.target.value)} maxLength={24} />
          <button className="ring" aria-label="Add a sport">
            <Icon name="plus" size={18} />
          </button>
        </form>
        <span className="label">Days a week</span>
        <div className="stepper-row">
          <span className="dot small">{initial}</span>
          <span className="grow">Weekly target</span>
          <button className="ring" aria-label="Fewer" onClick={() => setTarget(Math.max(1, target - 1))}>
            −
          </button>
          <span className="number">{target}</span>
          <button className="ring" aria-label="More" onClick={() => setTarget(Math.min(7, target + 1))}>
            +
          </button>
        </div>
        {sports.length > 0 && (
          <>
            <span className="label">Every week</span>
            <RecurringEditor sports={sports} recurring={exercise?.me.recurring ?? []} onChanged={loadExercise} />
          </>
        )}
        {kind === 'new_home' && !link.invite && (
          <button className="pill" onClick={() => link.create('join_home')}>
            <Icon name="share" />
            Invite to your home
          </button>
        )}
        <InviteLink link={link} />
        {error && <p className="hint">{error}</p>}
        <span className="progress">2 / 3</span>
        <button className="next" aria-label="Continue" onClick={finish} disabled={busy}>
          <Icon name="forward" size={22} />
        </button>
      </main>
    );
  }

  return (
    <main className="screen">
      <form onSubmit={createAccount}>
        <div className="avatar">{initial}</div>
        <label>
          <span className="label">Your initial</span>
          <input
            className="initial"
            value={initial}
            onChange={(event) => setInitial(event.target.value.slice(-1))}
            autoCapitalize="characters"
            autoComplete="off"
            required
          />
        </label>
        <label>
          <span className="label">Your birthday</span>
          <input type="date" value={birthday} onChange={(event) => setBirthday(event.target.value)} required />
        </label>
        {kind === 'new_home' && (
          <label>
            <span className="label">Home</span>
            <input value={homeName} onChange={(event) => setHomeName(event.target.value)} maxLength={40} />
          </label>
        )}
        {error && <p className="hint">{error}</p>}
        <span className="progress">1 / 3</span>
        <button className="next" aria-label="Continue: create your passkey" disabled={busy}>
          <Icon name="forward" size={22} />
        </button>
      </form>
    </main>
  );
}
