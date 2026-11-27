import { useCallback, useEffect, useState } from 'react';
import type { Me } from '@weok/shared';
import { api } from './api.ts';
import { Calendar } from './Calendar.tsx';
import { DateNight } from './DateNight.tsx';
import { DateNightSettings } from './DateNightSettings.tsx';
import { Exercise } from './Exercise.tsx';
import { ExerciseSettings } from './ExerciseSettings.tsx';
import { Home } from './Home.tsx';
import { Invite } from './Invite.tsx';
import { Meals } from './Meals.tsx';
import { MealsSettings } from './MealsSettings.tsx';
import { navigate, usePath } from './nav.ts';
import { Recover } from './Recover.tsx';
import { Settings } from './Settings.tsx';
import { Shopping } from './Shopping.tsx';
import { ShoppingSettings } from './ShoppingSettings.tsx';
import { SignIn } from './SignIn.tsx';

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

  if (path === '/invite') return <Invite onDone={enter} />;
  if (me === undefined) return <main className="screen" />;
  if (me === null) {
    return path === '/recover' ? <Recover onDone={enter} /> : <SignIn onDone={enter} />;
  }
  if (path === '/settings') return <Settings me={me} onChanged={refresh} onSignedOut={enter} />;
  if (path === '/shopping') return <Shopping />;
  if (path === '/shopping/settings') return <ShoppingSettings me={me} onChanged={refresh} />;
  if (path === '/meals') return <Meals />;
  if (path === '/meals/settings') return <MealsSettings me={me} onChanged={refresh} />;
  if (path === '/exercise') return <Exercise />;
  if (path === '/exercise/settings') return <ExerciseSettings me={me} onChanged={refresh} />;
  if (path === '/events') return <DateNight />;
  if (path === '/events/settings') return <DateNightSettings me={me} onChanged={refresh} />;
  if (path === '/calendar') return <Calendar me={me} />;
  return <Home me={me} />;
}
