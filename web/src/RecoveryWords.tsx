/** Shows the 12-word recovery code. It cannot be shown again after this screen. */
export function RecoveryWords({ code, onDone }: { code: string; onDone: () => void }) {
  return (
    <main className="screen">
      <p className="note">Your recovery code. Write it down — it is shown only once.</p>
      <ol className="words">
        {code.split(' ').map((word, index) => (
          <li key={index}>{word}</li>
        ))}
      </ol>
      <button className="action" onClick={onDone}>
        I wrote it down
      </button>
    </main>
  );
}
