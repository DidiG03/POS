import { useEffect } from 'react';

import type { SelectedTable } from '../../../../../shared/stores/orderContext';

export type useTableCoversInput = {
  hasTables: boolean;
  setCoversKnown: React.Dispatch<
    React.SetStateAction<number | null | undefined>
  >;
  selectedTable: SelectedTable | null;
  isTableOpen: boolean;
};

export function useTableCovers({
  hasTables,
  setCoversKnown,
  selectedTable,
  isTableOpen,
}: useTableCoversInput) {
  return useEffect(() => {
    let cancelled = false;
    (async () => {
      if (!hasTables) {
        setCoversKnown(1);
        return;
      }
      if (!selectedTable) {
        setCoversKnown(undefined);
        return;
      }
      if (!isTableOpen) {
        // `undefined` = “table closed / not applicable”; avoids wiping an
        // optimistic covers count while we're awaiting IPC during the
        // open-and-send handshake (see covers modal handler).
        setCoversKnown(undefined);
        return;
      }
      try {
        const last = await window.api.covers.getLast(
          selectedTable.area,
          selectedTable.label,
        );
        if (cancelled) return;
        setCoversKnown((prev) => {
          if (typeof last === 'number' && last > 0) return last;
          if (typeof prev === 'number' && prev > 0) return prev;
          return last ?? null;
        });
      } catch {
        if (cancelled) return;
        setCoversKnown((prev) =>
          typeof prev === 'number' && prev > 0 ? prev : null,
        );
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [hasTables, selectedTable?.area, selectedTable?.label, isTableOpen]);
}
