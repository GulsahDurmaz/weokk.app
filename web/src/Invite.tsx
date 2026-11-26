import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { api, errorMessage } from './api.ts';
import { RecoveryWords } from './RecoveryWords.tsx';
import { Wordmark } from './Wordmark.tsx';

/** Open invite, enter initial and birthday, create a passkey, then see the recovery code. */
export function Invite({ onDone }: { onDone: () => void }) {
  // The token lives in the URL fragment, so it is never sent to a server by the browser itself.
  const [token] = useState(() => location.hash.slice(1));
  const [valid, setValid] = useState<boolean | undefined>(undefined);
  const [initial, setInitial] = useState('');
  const [birthday, setBirthday] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [recoveryCode, setRecoveryCode] = useState('');

  useEffect(() => {
    api.checkInvite(token).then(
      () => setValid(true),
      () => setValid(false),
    );
  }, [token]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      setRecoveryCode(await api.register(token, initial, birthday));
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setBusy(false);
    }
  }

  if (recoveryCode) return <RecoveryWords code={recoveryCode} onDone={onDone} />;
  if (valid === undefined) return <main className="screen" />;
  if (!valid) {
    return (
      <main className="screen">
        <Wordmark />
        <p className="note">This invite is no longer valid.</p>
      </main>
    );
  }

  return (
    <main className="screen">
      <Wordmark />
      <form onSubmit={submit}>
        <label>
          Initial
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
          Birthday
          <input
            type="date"
            value={birthday}
            onChange={(event) => setBirthday(event.target.value)}
            required
          />
        </label>
        <button className="action" disabled={busy}>
          Create passkey
        </button>
        {error && <p className="note">{error}</p>}
      </form>
    </main>
  );
}
