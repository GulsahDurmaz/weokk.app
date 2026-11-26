import { useState } from 'react';
import { NUDGES } from '@weok/shared';
import type { NudgeKind, Updates } from '@weok/shared';
import { api } from './api.ts';
import { Icon } from './icons.tsx';
import { Sheet } from './Sheet.tsx';

/** "2h", "5d": how long ago, the short way. */
function ago(at: string): string {
  const minutes = Math.max(0, Math.round((Date.now() - Date.parse(at)) / 60_000));
  if (minutes < 60) return `${Math.max(1, minutes)}m`;
  if (minutes < 24 * 60) return `${Math.round(minutes / 60)}h`;
  return `${Math.round(minutes / (24 * 60))}d`;
}

/** The updates card (design 10): what the others did lately, and four one-tap nudges. */
export function UpdatesCard({ updates, onClose }: { updates: Updates; onClose: () => void }) {
  const [sent, setSent] = useState<NudgeKind | null>(null);

  async function nudge(kind: NudgeKind) {
    setSent(kind);
    await api.nudge(kind).catch(() => {});
  }

  return (
    <Sheet label={`Updates from ${updates.items[0]?.initial ?? 'your home'}`} onClose={onClose}>
      {updates.items[0] && <span className="dot card-dot">{updates.items[0].initial}</span>}
      <ul className="updates">
        {updates.items.map((item) => (
          <li key={item.id} className={item.nudge ? 'nudged' : ''}>
            <Icon name={item.section} />
            <span className="grow">{item.text}</span>
            <span className="value">{ago(item.at)}</span>
          </li>
        ))}
      </ul>
      <div className="chips">
        {(Object.keys(NUDGES) as NudgeKind[]).map((kind) => (
          <button key={kind} className={sent === kind ? 'chip on' : 'chip'} disabled={sent !== null} onClick={() => void nudge(kind)}>
            {NUDGES[kind]}
          </button>
        ))}
      </div>
    </Sheet>
  );
}
