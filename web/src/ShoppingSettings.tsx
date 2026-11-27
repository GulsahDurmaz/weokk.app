import { useCallback, useEffect, useState } from 'react';
import type { Me, ShoppingList } from '@weok/shared';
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
 */
export function ShoppingSettings({ me, onChanged }: { me: Me; onChanged: () => void }) {
  const [list, setList] = useState<ShoppingList | undefined>(undefined);
  const load = useCallback(() => api.items().then(setList, () => {}), []);
  useEffect(() => void load(), [load]);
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
        {(list?.bought ?? []).map((item) => (
          <div key={item.id} className="item" role="listitem" aria-label={item.name}>
            <span className="item-circle filled" />
            <span className="item-name">{item.name}</span>
          </div>
        ))}
      </div>
      {list && list.bought.length === 0 && <p className="hint">Nothing bought yet this week.</p>}
    </main>
  );
}
