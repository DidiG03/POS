import { useEffect } from 'react';

export type useKitchenLineStatusInput = {
  setKitchenStatus: React.Dispatch<
    React.SetStateAction<Record<string, 'IN_KITCHEN' | 'DONE'> | null>
  >;
  kitchenTableKey: string;
  hasTables: boolean;
  hasSentLines: boolean;
};

export function useKitchenLineStatus({
  setKitchenStatus,
  kitchenTableKey,
  hasTables,
  hasSentLines,
}: useKitchenLineStatusInput) {
  return useEffect(() => {
    setKitchenStatus(null);
    const read = window.api.tickets.lineStatus;
    if (!kitchenTableKey || !hasTables || !hasSentLines || !read) return;
    const [area, label] = kitchenTableKey.split('\u0001');
    let cancelled = false;
    let last = 0;
    let timer: number | undefined;
    const fetchNow = () => {
      last = Date.now();
      void read(area, label)
        .then((r) => {
          if (!cancelled && r && typeof r === 'object') setKitchenStatus(r);
        })
        .catch(() => undefined);
    };
    const schedule = () => {
      if (timer != null) return;
      const wait = Math.max(0, 1_500 - (Date.now() - last));
      timer = window.setTimeout(() => {
        timer = undefined;
        fetchNow();
      }, wait);
    };
    const onChange = (ev: Event) => {
      const d = (ev as CustomEvent).detail || {};
      if (
        String(d.area || '') === area &&
        String(d.tableLabel || d.label || '') === label
      ) {
        schedule();
      }
    };
    fetchNow();
    window.addEventListener('pos:ticketsChanged', onChange);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      window.removeEventListener('pos:ticketsChanged', onChange);
    };
  }, [kitchenTableKey, hasTables, hasSentLines]);
}
