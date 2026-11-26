import { lazy, Suspense, useEffect, useState } from 'react';
import type { Circle, SectionId, Updates } from '@weok/shared';
import { api } from './api.ts';
import { Horizon } from './Horizon.tsx';
import { useForeground, useLive } from './live.ts';
import { navigate } from './nav.ts';
import { targetPose } from './scene.ts';
import { UpdatesCard } from './Updates.tsx';
import { useLongPress } from './useLongPress.ts';

/** The horizon sits at 460 of 844 px in the designs. */
const LINE_AT = 460 / 844;

const LABEL = { meals: 'Meals', shopping: 'Shopping', exercise: 'Exercise', events: 'Events and our time' };
const STATE_LABEL = {
  empty: ' – start here',
  sinking: ' – needs attention',
  normal: '',
  pressing: ' – full',
  jumping: ' – weekly target reached',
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

export function Home() {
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

  return (
    <main className="home">
      {circles && (
        <Horizon
          lineAt={LINE_AT}
          balls={circles.map((circle) => {
            const page = PAGE[circle.section];
            return {
              key: circle.section,
              pose: targetPose(circle),
              label: LABEL[circle.section] + STATE_LABEL[circle.state],
              icon: circle.section,
              onTap: () => navigate(page),
            };
          })}
        />
      )}
      <button className="today" aria-label="Open calendar. Hold for settings" {...date}>
        {new Date().getDate()}
      </button>
      {/* The partner's initial, only while they have done or sent something we have not seen. */}
      {updates && updates.unread > 0 && updates.from && !reading && (
        <button className="dot badge" aria-label={`${updates.from} has ${updates.unread} new ${updates.unread === 1 ? 'update' : 'updates'}`} onClick={openUpdates}>
          {updates.from}
        </button>
      )}
      {reading && updates && <UpdatesCard updates={updates} onClose={closeUpdates} />}
      {DevPanel && (
        <Suspense fallback={null}>
          <DevPanel onChange={setFaked} />
        </Suspense>
      )}
    </main>
  );
}
