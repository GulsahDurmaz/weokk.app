import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import type { TouchEvent } from 'react';
import type { Circle, Me, SectionId, Updates } from '@weok/shared';
import { api } from './api.ts';
import { HOME_GEAR_OPENS, homeSwipeTarget } from './gestures.ts';
import type { Point } from './gestures.ts';
import { Horizon } from './Horizon.tsx';
import { Icon } from './icons.tsx';
import { useForeground, useLive } from './live.ts';
import { navigate } from './nav.ts';
import { targetPose } from './scene.ts';
import { InfoButton, useTip } from './Tips.tsx';
import { RED } from './SinkingBall.tsx';
import { UpdatesCard } from './Updates.tsx';

/** The horizon sits at 460 of 844 px in the designs. */
const LINE_AT = 460 / 844;

const LABEL = { meals: 'Meals', shopping: 'Shopping', exercise: 'Exercise', events: 'Date night' };
const STATE_LABEL = {
  empty: ' – start here',
  sinking: ' – needs attention',
  normal: '',
  pressing: ' – full',
  jumping: ' – weekly target reached',
  done: ' – done this month',
};

/** Each circle opens its section's page. */
const PAGE: Record<SectionId, string> = {
  meals: '/meals',
  shopping: '/shopping',
  exercise: '/exercise',
  events: '/events',
};

// Dev-only: a panel that fakes the sections' data. The condition is a build-time
// constant, so production builds contain neither the panel nor its import.
const DevPanel = import.meta.env.DEV ? lazy(() => import('./DevPanel.tsx')) : null;

export function Home({ me, onChanged }: { me: Me; onChanged: () => void }) {
  const [live, setLive] = useState<Circle[] | undefined>(undefined);
  const [faked, setFaked] = useState<Circle[] | null>(null);
  const [updates, setUpdates] = useState<Updates | undefined>(undefined);
  const [reading, setReading] = useState(false);
  const loadUpdates = () => void api.updates().then(setUpdates, () => {});
  const load = () => {
    void api.home().then((home) => setLive(home.circles), () => {});
    loadUpdates();
  };
  useEffect(load, []);
  useForeground(load);
  // Every write in the home is followed by the new circles; it may also be an update for us.
  useLive((event) => {
    if (event.type !== 'home.state') return;
    setLive(event.data.circles);
    if (!reading) loadUpdates();
  });

  function openUpdates() {
    setReading(true);
    void api.markUpdatesSeen().catch(() => {});
  }
  function closeUpdates() {
    setReading(false);
    loadUpdates(); // now read: the badge goes
  }

  // Two ways out of the header. The gear (a tap) opens Settings. A swipe in from the left
  // edge opens the Calendar, and only that: no swipe ever opens Settings.
  const touch = useRef<Point | null>(null);
  const swipe = {
    onTouchStart: (event: TouchEvent) => {
      const first = event.touches.length === 1 ? event.touches[0] : undefined;
      touch.current = first ? { x: first.clientX, y: first.clientY } : null;
    },
    onTouchEnd: (event: TouchEvent) => {
      const [from, last] = [touch.current, event.changedTouches[0]];
      touch.current = null;
      const target = from && last ? homeSwipeTarget(from, { x: last.clientX, y: last.clientY }) : null;
      if (target) navigate(target);
    },
    onTouchCancel: () => {
      touch.current = null;
    },
  };
  const circles = faked ?? live;
  // The tour: by itself on a member's first open, and from the info button next to the gear.
  const sinking = circles?.find((circle) => circle.state === 'sinking')?.section ?? null;
  const tour = useTip('home', { me, onChanged, ready: circles !== undefined, sinking });
  // With more than two people the badge shows whoever the newest unread update is from.
  const partner = me.members.find((member) => member.id !== me.member.id);
  const badge = updates?.from ?? partner?.initial ?? '';

  return (
    <main className="home" {...swipe}>
      {circles && (
        <Horizon
          lineAt={LINE_AT}
          // All four circles are always on the screen: when they are wider than it, they
          // are all drawn smaller by the same factor. Nothing scrolls here.
          fit
          balls={circles.map((circle) => {
            const page = PAGE[circle.section];
            return {
              key: circle.section,
              pose: targetPose(circle),
              label: LABEL[circle.section] + STATE_LABEL[circle.state],
              icon: circle.section,
              // The one red that means "done": a solid red heart in an empty ring, after
              // this month's date night.
              iconColor: circle.state === 'done' ? RED : undefined,
              iconFilled: circle.state === 'done',
              onTap: () => navigate(page),
            };
          })}
        />
      )}
      <button className="home-gear" aria-label="Settings" onClick={() => navigate(HOME_GEAR_OPENS)}>
        <Icon name="gear" size={20} />
      </button>
      <InfoButton label="How weokk works" onClick={tour.show} />
      {/* The calendar is a swipe in from the left edge; without swiping, it is this button. */}
      <button className="visually-hidden" onClick={() => navigate('/calendar')}>
        Open calendar
      </button>
      {/* The partner's initial is always there and opens the updates card (and its nudges).
          It is filled while they have done or sent something we have not seen. */}
      {partner && updates && !reading && (
        <button
          className={updates.unread > 0 ? 'dot badge' : 'dot badge seen'}
          aria-label={
            updates.unread > 0
              ? `${badge} has ${updates.unread} new ${updates.unread === 1 ? 'update' : 'updates'}`
              : `Updates from ${badge}`
          }
          onClick={openUpdates}
        >
          {badge}
        </button>
      )}
      {reading && updates && <UpdatesCard updates={updates} initial={badge} onClose={closeUpdates} />}
      {tour.card}
      {DevPanel && (
        <Suspense fallback={null}>
          <DevPanel onChange={setFaked} />
        </Suspense>
      )}
    </main>
  );
}
