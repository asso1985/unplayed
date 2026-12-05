import { useCallback, useEffect, useRef, useState } from 'react';

/** Don't ask the server more often than this, however often the app is reopened. */
const MIN_INTERVAL_MS = 2 * 60 * 1000;
/** While the app stays open and visible, check again this often. */
const POLL_INTERVAL_MS = 15 * 60 * 1000;
/** Wait a little after launch so the check does not compete with the first data load. */
const FIRST_CHECK_DELAY_MS = 5 * 1000;

const BUNDLE_RE = /<script[^>]+src="([^"]*\/assets\/[^"]+\.js)"/;

/** The hashed entry bundle the running page was loaded with, e.g. /assets/index-Biw7xpd6.js. */
function runningBundle(): string | null {
  const script = document.querySelector<HTMLScriptElement>('script[type="module"][src*="/assets/"]');
  return script?.getAttribute('src') ?? null;
}

/**
 * Detects a new deploy: Vite gives the entry bundle a new hashed name on every build,
 * so if the server's index.html points to a different bundle than the running page,
 * a newer version is available. Checks on launch, when the app comes back to the
 * foreground (iOS keeps a PWA in memory for a long time), and every 15 minutes.
 */
export function useUpdateCheck(): { updateAvailable: boolean; reload: () => void } {
  const [updateAvailable, setUpdateAvailable] = useState(false);
  const lastCheck = useRef(0);
  const current = useRef<string | null>(null);

  const check = useCallback(async () => {
    if (!current.current || Date.now() - lastCheck.current < MIN_INTERVAL_MS) return;
    lastCheck.current = Date.now();
    try {
      const res = await fetch('/', { cache: 'no-store', headers: { Accept: 'text/html' } });
      if (!res.ok) return;
      const latest = (await res.text()).match(BUNDLE_RE)?.[1];
      if (latest && latest !== current.current) setUpdateAvailable(true);
    } catch {
      // Offline or server restarting: try again on the next trigger.
    }
  }, []);

  useEffect(() => {
    current.current = runningBundle();
    // In development the page runs from /src/main.tsx, with no hashed bundle to compare.
    if (!current.current || updateAvailable) return;

    const first = setTimeout(check, FIRST_CHECK_DELAY_MS);
    const poll = setInterval(() => {
      if (document.visibilityState === 'visible') check();
    }, POLL_INTERVAL_MS);
    const onVisible = () => {
      if (document.visibilityState === 'visible') check();
    };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', onVisible);
    return () => {
      clearTimeout(first);
      clearInterval(poll);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', onVisible);
    };
  }, [check, updateAvailable]);

  const reload = useCallback(() => window.location.reload(), []);
  return { updateAvailable, reload };
}
