import { useEffect, useState } from 'react';

/**
 * The current time, refreshed every `everyMs` while `active`. Call it in
 * the small component that shows a clock or an age, not in a page, so a
 * tick re-renders that part alone.
 */
export function useNowMs(active = true, everyMs = 1000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    setNow(Date.now());
    const id = window.setInterval(() => setNow(Date.now()), everyMs);
    return () => window.clearInterval(id);
  }, [active, everyMs]);
  return now;
}
