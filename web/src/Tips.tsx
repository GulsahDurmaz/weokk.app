// First-open info cards (designs "Tour1–3", "TipMeals", "TipShopping", "TipExercise",
// "TipDateNight" and their Demo versions): the screen dims, a spotlight stays on the thing
// explained, and a card at the bottom says what it is. They open by themselves once per
// member (the server remembers) and again whenever the info button is tapped.
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { tipCards, tipOpensByItself } from '@weok/shared';
import type { Me, SectionId, TipCard, TipId } from '@weok/shared';
import { api } from './api.ts';
import { Icon } from './icons.tsx';

interface Spot {
  left: number;
  top: number;
  width: number;
  height: number;
  radius: number;
}

/** The smallest rectangle around some elements, or null when none of them is on the page. */
function around(selector: string): { left: number; top: number; right: number; bottom: number } | null {
  const rects = [...document.querySelectorAll(selector)].map((element) => element.getBoundingClientRect()).filter((rect) => rect.width > 0);
  if (rects.length === 0) return null;
  return {
    left: Math.min(...rects.map((rect) => rect.left)),
    top: Math.min(...rects.map((rect) => rect.top)),
    right: Math.max(...rects.map((rect) => rect.right)),
    bottom: Math.max(...rects.map((rect) => rect.bottom)),
  };
}

const padded = (box: NonNullable<ReturnType<typeof around>>, pad: number, radius?: number): Spot => {
  const [width, height] = [box.right - box.left + 2 * pad, box.bottom - box.top + 2 * pad];
  return { left: box.left - pad, top: box.top - pad, width, height, radius: radius ?? Math.min(width, height) / 2 };
};

/** A band across the page around some elements: the designs' wide spotlights (10 px from each edge). */
const band = (box: NonNullable<ReturnType<typeof around>>, pad: number): Spot => ({
  left: 10,
  top: box.top - pad,
  width: window.innerWidth - 20,
  height: box.bottom - box.top + 2 * pad,
  radius: 28,
});

/** Where the spotlight is for a card, measured on the page as it is drawn right now. */
function measure(spot: TipCard['spot'], sinking: SectionId | null): Spot | null {
  const circles = around('.horizon [data-ball] circle');
  // A sinking circle hangs below the line with its reflection: the band around all four
  // ends where the resting ones do, a little below the line.
  const resting = sinking ? around(`.horizon [data-ball]:not([data-ball="${sinking}"]) circle`) : null;
  const row = circles && { ...padded({ ...circles, bottom: resting ? resting.bottom + 8 : circles.bottom }, 8), left: 6, width: window.innerWidth - 12 };
  switch (spot) {
    case 'circles':
      return row;
    case 'red': {
      const red = sinking ? around(`.horizon [data-ball="${sinking}"] circle`) : null;
      return red ? padded(red, 16) : row;
    }
    case 'edge':
      // The left edge, where the swipe to the calendar starts (design: 30 × 560 of 844).
      return { left: 0, top: window.innerHeight * (120 / 844), width: 30, height: window.innerHeight * (560 / 844), radius: 15 };
    case 'meals': {
      const slots = around('.meal-slots');
      return slots && band(slots, 10);
    }
    case 'shopping': {
      const staples = around('.shelf');
      return staples && band(staples, 8);
    }
    case 'exercise': {
      // The pool: its pile and the two lines under it (design: 174 × 150; ours has two lines of text).
      const pool = around('.pool-probe');
      const centre = window.innerWidth / 2;
      return pool && { left: centre - 87, top: pool.top + 8, width: 174, height: 170, radius: 30 };
    }
    case 'events': {
      const ball = around('.dn-ball') ?? around('.dn-missing circle');
      return ball && padded(ball, 20);
    }
  }
}

/** The dimmed screen, the spotlight and the card. */
function TipOverlay(props: { cards: TipCard[]; sinking: SectionId | null; onClose: () => void }) {
  const { cards } = props;
  const [step, setStep] = useState(0);
  const [spot, setSpot] = useState<Spot | null>(null);
  const card = cards[Math.min(step, cards.length - 1)]!;
  const last = step >= cards.length - 1;

  // The page under the card may still be settling (balls ease into place): measure now,
  // again shortly after, and whenever the window changes.
  useLayoutEffect(() => {
    const update = () => setSpot(measure(card.spot, props.sinking));
    update();
    const timers = [120, 400, 900].map((delay) => window.setTimeout(update, delay));
    window.addEventListener('resize', update);
    return () => {
      timers.forEach((timer) => clearTimeout(timer));
      window.removeEventListener('resize', update);
    };
  }, [card.spot, props.sinking]);

  const close = useRef(props.onClose);
  close.current = props.onClose;
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => event.key === 'Escape' && close.current();
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  }, []);

  return (
    <div className="tip">
      {/* Without anything to point at, the whole screen is dimmed. */}
      <div
        className="tip-spot"
        aria-hidden="true"
        style={spot ? { left: spot.left, top: spot.top, width: spot.width, height: spot.height, borderRadius: spot.radius } : { left: -10, top: -10, width: 0, height: 0 }}
      />
      <div className="tip-card" role="dialog" aria-modal="true" aria-label={card.title}>
        <span className="tip-title">{card.title}</span>
        <ul className="tip-lines">
          {card.lines.map((line) => (
            <li key={line}>
              <span className="tip-bullet" aria-hidden="true" />
              <span>{line}</span>
            </li>
          ))}
        </ul>
        <div className="tip-foot">
          <div className="tip-dots" role={cards.length > 1 ? 'img' : undefined} aria-label={cards.length > 1 ? `Step ${step + 1} of ${cards.length}` : undefined}>
            {cards.length > 1 && cards.map((entry, index) => <span key={entry.title} className={index === step ? 'tip-dot on' : 'tip-dot'} />)}
          </div>
          <div className="tip-buttons">
            {!last && (
              <button className="tip-skip" onClick={props.onClose}>
                Skip
              </button>
            )}
            <button className="tip-next" onClick={last ? props.onClose : () => setStep(step + 1)}>
              {last ? 'Got it' : 'Next'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

/**
 * One page's info card. It opens by itself the first time this member is on the page
 * (once `ready`: the page has its data and something to point at), and `show` opens it
 * again from the info button. Closing it the first time, by Skip or Got it, tells the
 * server, so it does not come back on another phone.
 */
export function useTip(
  tip: TipId,
  props: { me: Me; onChanged: () => void; ready?: boolean; sinking?: SectionId | null },
): { show: () => void; card: ReactNode } {
  const { me } = props;
  const [open, setOpen] = useState(false);
  const offered = useRef(false);
  const unseen = tipOpensByItself(tip, me.member.tipsSeen);
  const ready = props.ready ?? true;

  useEffect(() => {
    if (!ready || offered.current || !unseen) return;
    offered.current = true;
    setOpen(true);
  }, [ready, unseen]);

  const close = () => {
    setOpen(false);
    if (unseen) void api.tipSeen(tip).then(props.onChanged, () => {});
  };
  const partner = me.members.find((member) => member.id !== me.member.id);
  const cards = tipCards(tip, { demo: me.home.demo, partner: partner?.initial ?? null, mealsTarget: me.home.mealsTarget, sinking: props.sinking ?? null });
  return {
    show: () => setOpen(true),
    card: open ? <TipOverlay cards={cards} sinking={props.sinking ?? null} onClose={close} /> : null,
  };
}

/** The info button: next to the gear on the home screen, next to the back button in a section. */
export function InfoButton({ onClick, label = 'How this page works' }: { onClick: () => void; label?: string }) {
  return (
    <button className="info" aria-label={label} onClick={onClick}>
      <Icon name="info" size={20} />
    </button>
  );
}
