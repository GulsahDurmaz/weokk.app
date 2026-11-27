import { useCallback, useEffect, useRef, useState } from 'react';
import type { Item, Me, ShoppingList } from '@weok/shared';
import { api } from './api.ts';
import { Icon } from './icons.tsx';
import { useForeground, useLive } from './live.ts';
import { navigate } from './nav.ts';
import { ShoppingTimeRow } from './SettingsRows.tsx';

/**
 * Behind the basket on the shopping page (design "ShoppingBought"): at the top, when the
 * home goes shopping; below it, what was bought this week, as black circles with their
 * names, in the order it was bought. Nothing else. The basket is shown as active here;
 * tapping it again, or the back button, returns to the shopping page.
 *
 * Tapping a bought item takes the purchase back: it shrinks away here and is on the
 * shopping page again, a one-off as something to buy, a staple as "out".
 */
/** How long a tapped item takes to shrink away, as on the shopping page. */
const SHRINK_MS = 300;

export function ShoppingSettings({ me, onChanged }: { me: Me; onChanged: () => void }) {
  const [list, setList] = useState<ShoppingList | undefined>(undefined);
  /** Items on their way back to the shopping page: shrinking. */
  const [leaving, setLeaving] = useState<string[]>([]);
  const timers = useRef<number[]>([]);
  // While an item shrinks, the list is drawn as it was: the server (and its echo over the
  // socket) drops the item at once, which would cut the animation short.
  const frozen = useRef<Item[] | null>(null);
  const load = useCallback(() => api.items().then(setList, () => {}), []);
  useEffect(() => void load(), [load]);
  useEffect(() => {
    const pending = timers.current;
    return () => pending.forEach(clearTimeout);
  }, []);

  function undo(item: Item) {
    if (leaving.includes(item.id)) return;
    frozen.current ??= list?.bought ?? [];
    setLeaving((current) => [...current, item.id]);
    // "Needed" is to buy for a one-off and out for a staple: not bought after all.
    const request = api.setItemState(item.id, 'needed').catch(() => {});
    timers.current.push(
      window.setTimeout(() => {
        void request.then(load).then(() =>
          setLeaving((current) => {
            const next = current.filter((id) => id !== item.id);
            if (next.length === 0) frozen.current = null;
            else frozen.current = (frozen.current ?? []).filter((kept) => kept.id !== item.id);
            return next;
          }),
        );
      }, SHRINK_MS),
    );
  }
  useForeground(() => void load());
  useLive((event) => {
    if (event.type.startsWith('item.')) void load();
  });

  return (
    <main className="screen page">
      <button className="back" aria-label="Back" onClick={() => navigate('/shopping')}>
        <Icon name="back" size={22} />
      </button>
      <button className="basket on" aria-label="Shopping settings – back to shopping" aria-pressed="true" onClick={() => navigate('/shopping')}>
        <Icon name="shopping" size={20} />
      </button>

      <div className="rows">
        <ShoppingTimeRow me={me} onChanged={onChanged} />
      </div>

      <div className="item-grid bought" role="list" aria-label="Bought this week">
        {(frozen.current ?? list?.bought ?? []).map((item) => (
          <div key={item.id} role="listitem">
            <button className={leaving.includes(item.id) ? 'item shrinking' : 'item'} aria-label={`${item.name} – bought. Tap if it was not bought after all`} onClick={() => undo(item)}>
              <span className="item-circle filled" />
              <span className="item-name">{item.name}</span>
            </button>
          </div>
        ))}
      </div>
      {list && list.bought.length === 0 && <p className="hint">Nothing bought yet this week.</p>}
    </main>
  );
}
