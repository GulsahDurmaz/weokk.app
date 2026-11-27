import { lazy, Suspense, useEffect, useState } from 'react';
import type { Circle, Me, SectionId, Updates } from '@weok/shared';
import { api } from './api.ts';
import { Horizon } from './Horizon.tsx';
import { useForeground, useLive } from './live.ts';
import { navigate } from './nav.ts';
import { targetPose } from './scene.ts';
import { RED } from './SinkingBall.tsx';
import { UpdatesCard } from './Updates.tsx';
import { useLongPress } from './useLongPress.ts';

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

export function Home({ me }: { me: Me }) {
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

  // The date opens the calendar (which has the gear for settings); holding it is a shortcut to settings.
  const date = useLongPress(
    () => navigate('/settings'),
    () => navigate('/calendar'),
  );
  const circles = faked ?? live;
  // With more than two people the badge shows whoever the newest unread update is from.
  const partner = me.members.find((member) => member.id !== me.member.id);
  const badge = updates?.from ?? partner?.initial ?? '';

  return (
    <main className="home">
      {circles && (
        <Horizon
          lineAt={LINE_AT}
          // The circles never shrink: when they are wider than the screen the row scrolls,
          // and it opens on the first circle that needs attention, if there is one.
          scroll
          reveal={circles.find((circle) => circle.state === 'sinking')?.section}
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
      <button className="home-date" aria-label="Open calendar. Hold for settings" {...date}>
        {new Date().getDate()}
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
      {DevPanel && (
        <Suspense fallback={null}>
          <DevPanel onChange={setFaked} />
        </Suspense>
      )}
    </main>
  );
}
