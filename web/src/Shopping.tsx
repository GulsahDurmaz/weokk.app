import { useCallback, useEffect, useRef, useState } from 'react';
import type { FormEvent, PointerEvent } from 'react';
import type { Item, ItemState, ShoppingList } from '@weok/shared';
import { api } from './api.ts';
import { Icon } from './icons.tsx';
import { useForeground, useLive } from './live.ts';
import { navigate } from './nav.ts';
import { WeeklyTimePicker } from './SettingsRows.tsx';
import { Sheet } from './Sheet.tsx';
import { formatWeeklyTime } from './time.ts';
import { useLongPress } from './useLongPress.ts';

/** The grid shows this many one-off items (3 rows); the rest wait their turn. */
const VISIBLE = 12;
/** A sideways swipe further than this shifts the chain by one ball. */
const SWIPE_PX = 40;
/** A bought item stays black this long (tap again to undo), then shrinks away. */
const BOUGHT_MS = 1200;
const SHRINK_MS = 300;

type Leaving = 'bought' | 'shrinking';

/** What a tap on a staple makes of it: unknown → out → at home → out → at home … */
export const nextStapleState = (state: ItemState): ItemState => (state === 'needed' ? 'home' : 'needed');

const STAPLE_LABEL: Record<string, string> = { unknown: 'not checked yet', needed: 'out, needs buying', home: 'at home' };

/**
 * A staple's circle says one of three things: a grey empty ring = unknown (nobody has
 * looked); only a small grey dot, with no ring around it = out at home, needs buying (a
 * small grey bowl instead when this week's meals need it); filled black = at home.
 * The circle keeps its 56 px in every state, so the tap target does not shrink with the dot.
 */
export function StapleCircle({ item }: { item: Item }) {
  if (item.state === 'home') return <span className="item-circle filled" />;
  if (item.state === 'unknown') return <span className="item-circle" />;
  return (
    <span className="item-circle bare">
      {item.forMeal ? (
        <span className="staple-bowl">
          <Icon name="meals" size={14} />
        </span>
      ) : (
        <span className="staple-dot" />
      )}
    </span>
  );
}

/** A one-off item's circle: an empty ring (with a bowl when a meal needs it), black once bought. */
function Circle({ item, filled }: { item: Item; filled: boolean }) {
  return (
    <span className={filled ? 'item-circle filled' : 'item-circle'}>
      {!filled && item.forMeal && <Icon name="meals" size={12} />}
    </span>
  );
}

function ItemButton(props: { item: Item; filled: boolean; label: string; className?: string; onTap: () => void; onHold: () => void }) {
  const { item } = props;
  const press = useLongPress(props.onHold, props.onTap);
  return (
    <button className={`item ${props.className ?? ''}`} aria-label={props.label} {...press}>
      {item.kind === 'staple' ? <StapleCircle item={item} /> : <Circle item={item} filled={props.filled} />}
      <span className="item-name">{item.name}</span>
    </button>
  );
}

function AddSheet({ onAdd, onClose }: { onAdd: (name: string, everyWeek: boolean) => Promise<void>; onClose: () => void }) {
  const [name, setName] = useState('');
  const [everyWeek, setEveryWeek] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) return;
    setName(''); // stays open: adding several things in a row is the common case
    await onAdd(trimmed, everyWeek);
  }

  return (
    <Sheet label="Add an item" onClose={onClose}>
        <form className="sheet-row" onSubmit={submit}>
          <Icon name="shopping" size={20} />
          <input
            aria-label="Item"
            placeholder="Item"
            value={name}
            onChange={(event) => setName(event.target.value)}
            maxLength={40}
            autoFocus
            enterKeyHint="done"
          />
          <button className="round" aria-label="Add">
            <Icon name="plus" size={18} />
          </button>
        </form>
        <button className="toggle" aria-pressed={everyWeek} onClick={() => setEveryWeek(!everyWeek)}>
          <span className={everyWeek ? 'toggle-dot on' : 'toggle-dot'} />
          Buy every week
        </button>
    </Sheet>
  );
}

export function Shopping() {
  const [list, setList] = useState<ShoppingList | undefined>(undefined);
  const [adding, setAdding] = useState(false);
  /** The item whose sheet is open (held): a staple or a one-off. */
  const [held, setHeld] = useState<Item | null>(null);
  /** The shopping time is being changed, right where it stands. */
  const [timing, setTiming] = useState(false);
  // One-off items on their way out: just bought (black), then shrinking.
  const [leaving, setLeaving] = useState<Record<string, Leaving>>({});
  // How many balls the chain has been swiped along.
  const [offset, setOffset] = useState(0);
  const swipeFrom = useRef<number | null>(null);
  const swiped = useRef(false);
  const kept = useRef<Record<string, Item>>({});
  const timers = useRef<Record<string, number>>({});

  const load = useCallback(() => api.items().then(setList, () => {}), []);

  useEffect(() => {
    void load();
    const pending = timers.current;
    return () => Object.values(pending).forEach(clearTimeout);
  }, [load]);
  useForeground(() => void load());
  // The partner's changes (and our own, echoed back) arrive over the socket.
  useLive((event) => {
    if (event.type.startsWith('item.') || event.type === 'home.updated') void load();
  });

  /** Show a change at once, send it, then take the server's word for the result. */
  async function change(optimistic: (current: ShoppingList) => ShoppingList, request: Promise<unknown>) {
    setList((current) => current && optimistic(current));
    await request.catch(() => {});
    await load();
  }

  function setStaple(item: Item, state: ItemState) {
    void change(
      (current) => ({ ...current, staples: current.staples.map((s) => (s.id === item.id ? { ...s, state } : s)) }),
      api.setItemState(item.id, state),
    );
  }

  function setPhase(id: string, phase: Leaving | null) {
    setLeaving((current) => {
      const next = { ...current };
      if (phase) next[id] = phase;
      else delete next[id];
      return next;
    });
  }

  function tapOneOff(item: Item) {
    clearTimeout(timers.current[item.id]);
    if (leaving[item.id]) {
      // Tapped again while still black: not bought after all.
      setPhase(item.id, null);
      delete kept.current[item.id];
      void api.setItemState(item.id, 'needed').then(load, load);
      return;
    }
    kept.current[item.id] = item; // keep drawing it after the server stops listing it
    setPhase(item.id, 'bought');
    void api.setItemState(item.id, 'bought').then(load, load);
    timers.current[item.id] = window.setTimeout(() => {
      setPhase(item.id, 'shrinking');
      timers.current[item.id] = window.setTimeout(() => {
        delete kept.current[item.id];
        setPhase(item.id, null);
      }, SHRINK_MS);
    }, BOUGHT_MS);
  }

  function remove(item: Item) {
    setHeld(null);
    void change(
      (current) => ({
        ...current,
        staples: current.staples.filter((s) => s.id !== item.id),
        needed: current.needed.filter((n) => n.id !== item.id),
      }),
      api.deleteItem(item.id),
    );
  }

  async function add(name: string, everyWeek: boolean) {
    await api.addItem(name, everyWeek ? 'staple' : 'oneoff').catch(() => {});
    await load();
  }

  if (!list) return <main className="screen page" />;

  // The chain: what is still needed, with the items on their way out kept in their place.
  const departing = Object.values(kept.current).filter((item) => !list.needed.some((n) => n.id === item.id));
  const chain = [...departing, ...list.needed];
  // One chain of balls in reading order; a swipe to the left shifts all of them by one,
  // so what did not fit comes in from the bottom right.
  const furthest = Math.max(0, chain.length - VISIBLE);
  const start = Math.min(offset, furthest);
  const shown = chain.slice(start, start + VISIBLE);
  const swipe = {
    onPointerDown: (event: PointerEvent) => {
      swipeFrom.current = event.clientX;
      swiped.current = false;
    },
    onPointerUp: (event: PointerEvent) => {
      const from = swipeFrom.current;
      swipeFrom.current = null;
      if (from === null || Math.abs(event.clientX - from) < SWIPE_PX) return;
      swiped.current = true;
      setOffset(Math.min(furthest, Math.max(0, start + (event.clientX < from ? 1 : -1))));
    },
    onPointerCancel: () => {
      swipeFrom.current = null;
    },
    // The tap that ends a swipe must not buy the ball under the finger.
    onClickCapture: (event: { stopPropagation: () => void }) => {
      if (swiped.current) event.stopPropagation();
      swiped.current = false;
    },
  };

  return (
    <main className="screen page">
      <button className="back" aria-label="Back" onClick={() => navigate('/')}>
        <Icon name="back" size={22} />
      </button>
      <button className="basket" aria-label="Shopping settings" onClick={() => navigate('/shopping/settings')}>
        <Icon name="shopping" size={22} />
      </button>

      <div className="shelf">
        <div className="staples">
          {list.staples.map((item) => (
            <ItemButton
              key={item.id}
              item={item}
              filled={item.state === 'home'}
              label={`${item.name} – ${item.state === 'needed' && item.forMeal ? 'out, needed for a meal' : STAPLE_LABEL[item.state]}. Hold for more`}
              onTap={() => setStaple(item, nextStapleState(item.state))}
              onHold={() => setHeld(item)}
            />
          ))}
        </div>
      </div>

      {/* The shopping time divides the page; a tap changes it right here. */}
      <div className="weekly-time">
        <span className="rule" />
        {timing ? (
          <span className="time-pick">
            <WeeklyTimePicker
              label="Shopping time"
              value={list.shoppingTime}
              onChange={(shoppingTime) => void change((current) => ({ ...current, shoppingTime }), api.updateHome({ shoppingTime }))}
            />
            <button className="quiet" onClick={() => setTiming(false)}>
              Done
            </button>
          </span>
        ) : (
          <button className="time-tap" aria-label={`Shopping time: ${list.shoppingTime ? formatWeeklyTime(list.shoppingTime) : 'not set'}. Change`} onClick={() => setTiming(true)}>
            {list.shoppingTime ? formatWeeklyTime(list.shoppingTime) : 'Set a time'}
          </button>
        )}
        <span className="rule short" />
      </div>

      <div className="item-grid" aria-label={chain.length > VISIBLE ? `${chain.length} things to buy; swipe sideways for more` : undefined} {...swipe}>
        {shown.map((item, index) => (
          <div key={item.id} className="item-cell">
            <ItemButton
              item={item}
              filled={Boolean(leaving[item.id])}
              className={leaving[item.id] === 'shrinking' ? 'shrinking' : ''}
              label={`${item.name} – ${leaving[item.id] ? 'bought' : item.forMeal ? 'needs buying for a meal' : 'needs buying'}`}
              onTap={() => tapOneOff(item)}
              onHold={() => setHeld(item)}
            />
            {/* More than fits: a sliver of the next circle peeks in at the bottom right. */}
            {index === VISIBLE - 1 && start < furthest && <span className="item-circle sliver" aria-hidden="true" />}
          </div>
        ))}
      </div>

      <button className="add" aria-label="Add an item" onClick={() => setAdding(true)}>
        <Icon name="plus" size={18} />
      </button>

      {adding && <AddSheet onAdd={add} onClose={() => setAdding(false)} />}
      {held && (
        <Sheet label={held.name} onClose={() => setHeld(null)}>
          <p className="sheet-title">{held.name}</p>
          <div className="sheet-actions">
            {held.kind === 'staple' && held.state !== 'unknown' && (
              <button
                className="pill"
                onClick={() => {
                  setStaple(held, 'unknown');
                  setHeld(null);
                }}
              >
                Mark as unknown
              </button>
            )}
            <button className="pill" onClick={() => remove(held)}>
              Remove
            </button>
          </div>
        </Sheet>
      )}
    </main>
  );
}
