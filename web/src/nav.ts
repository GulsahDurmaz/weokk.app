import { useEffect, useState } from 'react';
import { backAction } from './gestures.ts';

/** How many in-app steps the current history entry is away from where the app was entered. */
const depth = () => (history.state as { depth?: number } | null)?.depth ?? 0;

const changed = () => window.dispatchEvent(new PopStateEvent('popstate'));

/** Client-side navigation without a router library: one step further into the app. */
export function navigate(path: string): void {
  history.pushState({ depth: depth() + 1 }, '', path);
  changed();
}

/**
 * A page's back button: back to where the person came from. It steps back through the
 * history instead of adding to it, so going Home → Settings → back leaves no Settings
 * entry behind for the phone's own back swipe to return to. When the app was opened on
 * this very page (nothing in-app behind it), it goes to `parent` instead.
 */
export function goBack(parent: string): void {
  if (backAction(depth()) === 'history') {
    history.back();
  } else {
    history.replaceState({ depth: 0 }, '', parent);
    changed();
  }
}

export function usePath(): string {
  const [path, setPath] = useState(location.pathname);
  useEffect(() => {
    const update = () => setPath(location.pathname);
    window.addEventListener('popstate', update);
    return () => window.removeEventListener('popstate', update);
  }, []);
  return path;
}
