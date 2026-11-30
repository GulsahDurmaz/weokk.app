// What the app shows differently in a demo home: the DEMO label at the top of every
// screen, short notes on the pages, and rows that are "Not in the demo".
import { createContext, useContext } from 'react';
import type { ReactNode } from 'react';

/** Whether the signed-in member's home is a demo home. Set once, in App. */
export const DemoContext = createContext(false);
export const useDemo = () => useContext(DemoContext);

/** The small "DEMO" label at the top of every demo screen. */
export function DemoLabel() {
  return (
    <span className="demo-label" aria-label="Demo">
      DEMO
    </span>
  );
}

/** A short grey note on a demo page: what is different here from the real app. */
export function DemoNote({ className, children }: { className?: string; children: ReactNode }) {
  return (
    <p role="note" className={className ? `demo-note ${className}` : 'demo-note'}>
      {children}
    </p>
  );
}

/** A settings row for something a demo home does not have: greyed, and it says so. */
export function NotInDemoRow({ label }: { label: string }) {
  return (
    <button className="row not-in-demo" aria-disabled="true" disabled>
      <span className="spacer" />
      <span className="grow">{label}</span>
      <span className="value">Not in the demo</span>
    </button>
  );
}
