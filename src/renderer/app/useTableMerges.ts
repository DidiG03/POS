import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { sanitizeMergeGroups, type TableMergeGroup } from '@shared/tableMerge';
import { reportAppError } from '../utils/reportAppError';

const NONE: TableMergeGroup[] = [];

/**
 * The merged tables of `area`, reloaded when they change or the app comes
 * back to the front. Kept per area: a late answer for the area left behind
 * cannot land on this one, and a reload that fails keeps what is shown
 * instead of splitting merged tables on the floor.
 */
export function useTableMerges(area: string) {
  const { t } = useTranslation();
  const [byArea, setByArea] = useState<Record<string, TableMergeGroup[]>>({});

  const setMergeGroups = useCallback(
    (groups: unknown) =>
      setByArea((prev) => ({ ...prev, [area]: sanitizeMergeGroups(groups) })),
    [area],
  );

  const reloadMerges = useCallback(async () => {
    if (!area) return;
    try {
      setMergeGroups(await window.api.layout.getMerges(area));
    } catch (e) {
      reportAppError(e, {
        fallback: t('tables.mergesLoadFailed'),
        key: `layout.merges:${area}`,
      });
    }
  }, [area, setMergeGroups, t]);

  useEffect(() => {
    void reloadMerges();
    const onMerges = (ev: Event) => {
      const changed = (ev as CustomEvent<{ area?: string }>).detail?.area;
      if (!changed || String(changed) === area) void reloadMerges();
    };
    const onVisible = () => {
      if (document.visibilityState === 'visible') void reloadMerges();
    };
    window.addEventListener('pos:tableMergesChanged', onMerges);
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', onVisible);
    return () => {
      window.removeEventListener('pos:tableMergesChanged', onMerges);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', onVisible);
    };
  }, [area, reloadMerges]);

  return { mergeGroups: byArea[area] ?? NONE, setMergeGroups, reloadMerges };
}
