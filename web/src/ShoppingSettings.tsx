import { useCallback, useEffect, useState } from 'react';
import type { Me, ShoppingList } from '@weok/shared';
import { api } from './api.ts';
import { Icon } from './icons.tsx';
import { useForeground, useLive } from './live.ts';
import { navigate } from './nav.ts';
import { ShoppingTimeRow, StaplesRow } from './SettingsRows.tsx';

function useItems() {
  const [list, setList] = useState<ShoppingList | undefined>(undefined);
  const load = useCallback(() => api.items().then(setList, () => {}), []);
  useEffect(() => void load(), [load]);
  useForeground(() => void load());
  useLive((event) => {
    if (event.type.startsWith('item.')) void load();
  });
  return list;
}

/**
 * The shopping page's own settings: what was bought this week, what is bought every
 * week, and when the home goes shopping. The last two are the same rows as on the main
 * settings page.
 */
export function ShoppingSettings({ me, onChanged }: { me: Me; onChanged: () => void }) {
  const list = useItems();
  return (
    <main className="screen">
      <button className="back" aria-label="Back" onClick={() => navigate('/shopping')}>
        <Icon name="back" size={22} />
      </button>
      <span className="page-icon" aria-hidden="true">
        <Icon name="shopping" size={22} />
      </span>
      <div className="rows">
        <button className="row" onClick={() => navigate('/shopping/bought')}>
          <Icon name="shopping" />
          <span className="grow">Bought this week</span>
          <span className="value">{list?.bought.length ?? ''}</span>
        </button>
        <StaplesRow onChanged={onChanged} />
        <ShoppingTimeRow me={me} onChanged={onChanged} />
      </div>
    </main>
  );
}

/** Bought this week (design 16): what left the list since Monday, in the order it was bought. */
export function BoughtThisWeek() {
  const list = useItems();
  if (!list) return <main className="screen page" />;
  return (
    <main className="screen page">
      <button className="back" aria-label="Back" onClick={() => navigate('/shopping/settings')}>
        <Icon name="back" size={22} />
      </button>
      <span className="basket on" role="img" aria-label="Bought this week">
        <Icon name="shopping" size={20} />
      </span>
      <div className="item-grid" role="list" aria-label="Bought this week">
        {list.bought.map((item) => (
          <div key={item.id} className="item" role="listitem" aria-label={item.name}>
            <span className="item-circle filled" />
            <span className="item-name">{item.name}</span>
          </div>
        ))}
      </div>
      {list.bought.length === 0 && <p className="hint">Nothing bought yet this week.</p>}
    </main>
  );
}
