import { Icon } from './icons.tsx';

/** Shows the 12-word recovery code. It cannot be shown again after this screen. */
export function RecoveryWords({ code, onDone }: { code: string; onDone: () => void }) {
  return (
    <main className="screen">
      <span className="label">Recovery code</span>
      <ol className="words">
        {code.split(' ').map((word, index) => (
          <li key={index}>{word}</li>
        ))}
      </ol>
      <p className="hint">Write it down. It is shown only once and replaces a lost passkey.</p>
      <button className="next" aria-label="I wrote it down" onClick={onDone}>
        <Icon name="forward" size={22} />
      </button>
    </main>
  );
}
