import { useEffect, useState } from 'react';

export type AppRoute =
  | { name: 'lobby' }
  | { name: 'play'; sessionId: string | null };

export function parseAppRoute(pathname: string): AppRoute {
  const clean = pathname.replace(/\/+$/, '') || '/';
  if (clean === '/play') {
    return { name: 'play', sessionId: null };
  }
  const match = clean.match(/^\/session\/([^/]+)$/);
  if (match && match[1]) {
    try {
      return { name: 'play', sessionId: decodeURIComponent(match[1]) };
    } catch {
      return { name: 'play', sessionId: match[1] };
    }
  }
  return { name: 'lobby' };
}

export function navigateTo(path: string, options?: { replace?: boolean }): void {
  if (typeof window === 'undefined') return;
  const target = path.startsWith('/') ? path : `/${path}`;
  if (window.location.pathname === target && !window.location.search && !window.location.hash) {
    return;
  }
  if (options?.replace) {
    window.history.replaceState(null, '', target);
  } else {
    window.history.pushState(null, '', target);
  }
  window.dispatchEvent(new PopStateEvent('popstate'));
}

export function useAppRoute(): AppRoute {
  const [route, setRoute] = useState<AppRoute>(() =>
    typeof window !== 'undefined' ? parseAppRoute(window.location.pathname) : { name: 'lobby' }
  );

  useEffect(() => {
    const sync = () => {
      setRoute(parseAppRoute(window.location.pathname));
    };
    window.addEventListener('popstate', sync);
    return () => window.removeEventListener('popstate', sync);
  }, []);

  return route;
}
