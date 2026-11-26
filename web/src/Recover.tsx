import { useState } from 'react';
import type { FormEvent } from 'react';
import { api, errorMessage } from './api.ts';
import { navigate } from './nav.ts';
import { RecoveryWords } from './RecoveryWords.tsx';

/** Recovery code in, new passkey (replacing the old ones) and a new recovery code out. */
export function Recover({ onDone }: { onDone: () => void }) {
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [newCode, setNewCode] = useState('');

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      setNewCode(await api.recover(code));
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setBusy(false);
    }
  }

  if (newCode) return <RecoveryWords code={newCode} onDone={onDone} />;

  return (
    <main className="screen">
      <form onSubmit={submit}>
        <label>
          Recovery code
          <textarea
            rows={4}
            value={code}
            onChange={(event) => setCode(event.target.value)}
            autoCapitalize="none"
            autoComplete="off"
            spellCheck={false}
            required
          />
        </label>
        <button className="action" disabled={busy}>
          Create new passkey
        </button>
        {error && <p className="note">{error}</p>}
      </form>
      <button className="quiet" onClick={() => navigate('/')}>
        Back
      </button>
    </main>
  );
}
