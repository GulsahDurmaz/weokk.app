import { useCallback, useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import type { Me } from '@weok/shared';
import { api } from './api.ts';
import { Calendar } from './Calendar.tsx';
import { DateNight } from './DateNight.tsx';
import { DateNightSettings } from './DateNightSettings.tsx';
import { DemoContext, DemoLabel } from './demo.tsx';
import { Exercise } from './Exercise.tsx';
import { ExerciseSettings } from './ExerciseSettings.tsx';
import { Home } from './Home.tsx';
import { Invite } from './Invite.tsx';
import { DemoStart, Impressum, Landing, Privacy } from './Landing.tsx';
import type { Farewell } from './Landing.tsx';
import { Meals } from './Meals.tsx';
import { MealsSettings } from './MealsSettings.tsx';
import { navigate, usePath } from './nav.ts';
import { Recover } from './Recover.tsx';
import { DemoSettings, Settings } from './Settings.tsx';
import { Shopping } from './Shopping.tsx';
import { ShoppingSettings } from './ShoppingSettings.tsx';
import { SignIn } from './SignIn.tsx';

/** The page of a signed-in member (of a real home or a demo home) for a path. */
function page(path: string, me: Me, refresh: () => void, enter: () => void, gone: (how: Farewell) => void): ReactNode {
  if (path === '/settings') {
    return me.home.demo ? <DemoSettings me={me} onChanged={refresh} onLeft={enter} /> : <Settings me={me} onChanged={refresh} onSignedOut={enter} onGone={gone} />;
  }
  if (path === '/shopping') return <Shopping me={me} onChanged={refresh} />;
  if (path === '/shopping/settings') return <ShoppingSettings me={me} onChanged={refresh} />;
  if (path === '/meals') return <Meals me={me} onChanged={refresh} />;
  if (path === '/meals/settings') return <MealsSettings me={me} onChanged={refresh} />;
  if (path === '/exercise') return <Exercise me={me} onChanged={refresh} />;
  if (path === '/exercise/settings') return <ExerciseSettings me={me} onChanged={refresh} />;
  if (path === '/events') return <DateNight me={me} onChanged={refresh} />;
  if (path === '/events/settings') return <DateNightSettings me={me} onChanged={refresh} />;
  if (path === '/calendar') return <Calendar me={me} />;
  return <Home me={me} onChanged={refresh} />;
}

export function App() {
  const path = usePath();
  // undefined: still loading, null: signed out
  const [me, setMe] = useState<Me | null | undefined>(undefined);

  const refresh = useCallback(() => api.me().then(setMe, () => setMe(null)), []);
  useEffect(() => void refresh(), [refresh]);

  const enter = async () => {
    await refresh();
    navigate('/');
  };
  // After deleting or leaving a home the person is on the landing page, with a word about it.
  const [farewell, setFarewell] = useState<Farewell | null>(null);
  const gone = (how: Farewell) => {
    setFarewell(how);
    void enter().then(() => window.scrollTo(0, 0));
  };

  if (path === '/invite') return <Invite onDone={enter} />;
  // The legal pages are for everyone, signed in or not.
  if (path === '/impressum') return <Impressum />;
  if (path === '/privacy') return <Privacy />;
  if (me === undefined) return <main className="screen" />;
  if (me === null) {
    // A visitor: the landing page, and from it the demo or the sign-in for real homes.
    if (path === '/recover') return <Recover onDone={enter} />;
    if (path === '/signin') return <SignIn onDone={enter} />;
    if (path === '/demo') return <DemoStart onDone={enter} />;
    return <Landing farewell={farewell} />;
  }
  return (
    <DemoContext.Provider value={me.home.demo}>
      {me.home.demo && <DemoLabel />}
      {page(path, me, () => void refresh(), () => void enter(), gone)}
    </DemoContext.Provider>
  );
}
