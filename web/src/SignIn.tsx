import { useState } from 'react';
import { api, errorMessage } from './api.ts';
import { navigate } from './nav.ts';
import { Wordmark } from './Wordmark.tsx';

export function SignIn({ onDone }: { onDone: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function signIn() {
    setBusy(true);
    setError('');
    try {
      await api.signIn();
      onDone();
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="screen centered">
      <Wordmark />
      <button className="pill" onClick={signIn} disabled={busy}>
        Sign in
      </button>
      <button className="quiet" onClick={() => navigate('/recover')}>
        Lost passkey
      </button>
      {error && <p className="hint">{error}</p>}
    </main>
  );
}
