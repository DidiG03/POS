import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { PrintRouteDTO } from '@shared/ipc';
import {
  SettingsCard,
  SettingsHeader,
  SettingsToggleRow,
} from '../../components/SettingsChrome';
import { IconButton } from '../../../components/ui/Button';
import { Field, Select } from '../../../components/ui/Field';
import { IconPlus } from '../../../components/icons';
import { useLicenseCapabilities } from '../../../stores/licenseCapabilities';
import {
  categoryMapFromRoutes,
  newPrintRouteId,
  nextPrintRouteName,
  normalizePrintRoutes,
} from '@shared/printRoutes';
import { useStatusToast } from './statusToast';
import { RoutingCard } from './RoutingCard';
import { PrinterProfile, PrinterProfileCard } from './PrinterProfileCard';
import { EmptyState } from '../../../components/ui/Surface';
import { errorMessage } from '../../../utils/errorMessage';

export function printerSettingsPayload(d: {
  profiles: PrinterProfile[];
  routingEnabled: boolean;
  receiptPrinterId: string;
  fallbackPrinterId: string;
  routes: PrintRouteDTO[];
}) {
  return {
    printers: d.profiles,
    printerRouting: {
      enabled: d.routingEnabled,
      receiptPrinterId: d.receiptPrinterId,
      station: { ALL: d.fallbackPrinterId || undefined },
      fallbackPrinterId: d.fallbackPrinterId || undefined,
      routes: d.routes,
      categories: categoryMapFromRoutes(d.routes),
    },
  };
}

export function PrinterSettings() {
  type Profile = PrinterProfile;
  const { t } = useTranslation();
  const hasTables = useLicenseCapabilities((s) => s.hasTables);

  const [profiles, setProfiles] = useState<Profile[]>([]);
  const [routingEnabled, setRoutingEnabled] = useState(false);
  const [receiptPrinterId, setReceiptPrinterId] = useState<string>('default');
  // ORDER items whose category is not on any named routing.
  const [fallbackPrinterId, setFallbackPrinterId] = useState<string>('default');
  const [routes, setRoutes] = useState<PrintRouteDTO[]>([]);
  const [menuCategories, setMenuCategories] = useState<
    Array<{ id: number; name: string }>
  >([]);

  const [printers, setPrinters] = useState<
    { name: string; isDefault?: boolean }[]
  >([]);
  const [serialPorts, setSerialPorts] = useState<
    { path: string; manufacturer?: string }[]
  >([]);
  const setStatus = useStatusToast('warn');
  const draftRef = useRef({
    profiles: [] as Profile[],
    routingEnabled: false,
    receiptPrinterId: 'default',
    fallbackPrinterId: 'default',
    routes: [] as PrintRouteDTO[],
  });
  const readyRef = useRef(false);
  const lastSavedRef = useRef('');
  const savingRef = useRef(false);
  const dirtyRef = useRef(false);
  const debounceRef = useRef<number | null>(null);

  const persistNow = useCallback(async () => {
    if (!readyRef.current) return;
    dirtyRef.current = true;
    if (savingRef.current) return;
    savingRef.current = true;
    try {
      while (dirtyRef.current) {
        dirtyRef.current = false;
        const payload = printerSettingsPayload(draftRef.current);
        const key = JSON.stringify(payload);
        if (key === lastSavedRef.current) continue;
        try {
          await window.api.settings.update(payload as any);
          lastSavedRef.current = key;
        } catch (e: any) {
          lastSavedRef.current = '';
          setStatus(errorMessage(e, t('settingsPrinter.saveFailed')), 'error');
          break;
        }
      }
    } finally {
      savingRef.current = false;
    }
  }, [setStatus, t]);

  const persistImmediate = useCallback(() => {
    if (debounceRef.current != null) {
      window.clearTimeout(debounceRef.current);
      debounceRef.current = null;
    }
    void persistNow();
  }, [persistNow]);

  const persistDebounced = useCallback(() => {
    if (debounceRef.current != null) window.clearTimeout(debounceRef.current);
    debounceRef.current = window.setTimeout(() => {
      debounceRef.current = null;
      void persistNow();
    }, 400);
  }, [persistNow]);

  useEffect(() => {
    return () => {
      if (debounceRef.current != null) window.clearTimeout(debounceRef.current);
    };
  }, []);

  const ensureProfile = (p: any, idx: number): Profile => {
    // CORRECTNESS: previously used Math.random() which produced a different id
    // on every render — that broke React keys and re-mounted list rows on
    // every save/transform, dropping focus and causing reconciliation churn.
    const id = String(p?.id || `p${idx}`);
    const mode: any =
      p?.mode ||
      (p?.serialPath ? 'SERIAL' : p?.deviceName ? 'SYSTEM' : 'NETWORK');
    return {
      id,
      name: String(p?.name || `Printer ${idx + 1}`),
      enabled: p?.enabled !== false,
      mode:
        mode === 'SYSTEM' ? 'SYSTEM' : mode === 'SERIAL' ? 'SERIAL' : 'NETWORK',
      ip: p?.ip ? String(p.ip) : '',
      port: Number(p?.port || 9100),
      deviceName: p?.deviceName ? String(p.deviceName) : '',
      silent: p?.silent !== false,
      systemRawEscpos: p?.systemRawEscpos !== false,
      serialPath: p?.serialPath ? String(p.serialPath) : '',
      baudRate: Number(p?.baudRate || 19200),
      dataBits: (Number(p?.dataBits || 8) === 7 ? 7 : 8) as 7 | 8,
      stopBits: (Number(p?.stopBits || 1) === 2 ? 2 : 1) as 1 | 2,
      parity: String(p?.parity || 'none') as any as 'none' | 'even' | 'odd',
      paperWidthMm: Number(p?.paperWidthMm) === 58 ? 58 : 80,
    };
  };

  useEffect(() => {
    (async () => {
      const s = await window.api.settings.get();

      const legacy: any = (s as any)?.printer || {};
      const arr: any[] =
        Array.isArray((s as any)?.printers) && (s as any).printers.length
          ? (s as any).printers
          : legacy && Object.keys(legacy).length
            ? [
                {
                  id: 'default',
                  name: 'Default printer',
                  enabled: true,
                  ...legacy,
                },
              ]
            : [];

      const r: any = (s as any)?.printerRouting || {};
      setRoutingEnabled(Boolean(r?.enabled));
      setReceiptPrinterId(String(r?.receiptPrinterId || 'default'));
      setFallbackPrinterId(
        String(r?.fallbackPrinterId || r?.station?.ALL || 'default'),
      );
      // Category routing: allow routing by the *actual* menu categories.
      // Storage format: mapping of categoryId (string) -> printerProfileId.
      const rawCats = (await window.api.menu
        .listCategoriesWithItems()
        .catch(() => [] as any[])) as any[];
      const cats = (Array.isArray(rawCats) ? rawCats : []).map((c: any) => ({
        id: Number(c?.id || 0),
        name: String(c?.name || '').trim(),
      }));
      setMenuCategories(cats.filter((c) => c.id > 0 && c.name));
      const norm = (x: any) =>
        String(x ?? '')
          .trim()
          .toLowerCase();
      const nameToId = new Map<string, number>();
      for (const c of cats) {
        if (c.id > 0 && c.name) nameToId.set(norm(c.name), c.id);
      }
      const remapCategoryId = (raw: string): string => {
        const k = String(raw || '').trim();
        if (!k) return '';
        if (/^\d+$/.test(k)) return k;
        const id = nameToId.get(norm(k));
        return id ? String(id) : k;
      };
      const rawCatMap: Record<string, string> = (r?.categories || {}) as any;
      const remappedCats: Record<string, string> = {};
      for (const [k0, v0] of Object.entries(rawCatMap || {})) {
        const v = String(v0 || '').trim();
        const k = remapCategoryId(k0);
        if (!k || !v) continue;
        remappedCats[k] = v;
      }
      const printerNames: Record<string, string> = {};
      const loadedProfiles = arr.map((p, idx) => {
        const profile = ensureProfile(p, idx);
        printerNames[profile.id] = profile.name;
        return profile;
      });
      const loadedRoutes = normalizePrintRoutes(
        Array.isArray(r?.routes)
          ? { routes: r.routes }
          : { categories: remappedCats },
        { printerNames },
      ).map((route) => ({
        ...route,
        categoryIds: Array.from(
          new Set(route.categoryIds.map(remapCategoryId).filter(Boolean)),
        ),
      }));
      setRoutes(loadedRoutes);

      const loadedRouting = Boolean(r?.enabled);
      const loadedReceipt = String(r?.receiptPrinterId || 'default');
      const loadedFallback = String(
        r?.fallbackPrinterId || r?.station?.ALL || 'default',
      );
      setProfiles(loadedProfiles);
      draftRef.current = {
        profiles: loadedProfiles,
        routingEnabled: loadedRouting,
        receiptPrinterId: loadedReceipt,
        fallbackPrinterId: loadedFallback,
        routes: loadedRoutes,
      };
      lastSavedRef.current = JSON.stringify(
        printerSettingsPayload(draftRef.current),
      );
      readyRef.current = true;

      try {
        const list =
          (await (window.api.settings as any).listPrinters?.()) || [];
        setPrinters(list);
      } catch {
        // ignore
      }
      try {
        const list =
          (await (window.api.settings as any).listSerialPorts?.()) || [];
        setSerialPorts(list);
      } catch {
        // Silent: nobody asked for this probe, it just runs when the section
        // opens, and a machine with no serial support would greet the admin
        // with a toast every single visit. The refresh button still reports.
      }
    })();
  }, []);

  const enabledProfiles = profiles.filter((p) => p.enabled !== false);
  const pickOptions = (includeEmpty = true) => (
    <>
      {includeEmpty && <option value="">{t('settingsPrinter.notSet')}</option>}
      {enabledProfiles.map((p) => (
        <option key={p.id} value={p.id}>
          {p.name} ({p.mode})
        </option>
      ))}
    </>
  );

  const categoryNameById = useMemo(() => {
    const m = new Map<number, string>();
    for (const c of menuCategories) m.set(Number(c.id), String(c.name || ''));
    return m;
  }, [menuCategories]);

  const usedCategoryIds = useMemo(() => {
    const used = new Set<string>();
    for (const route of routes) {
      for (const id of route.categoryIds) {
        if (/^\d+$/.test(id)) used.add(id);
      }
    }
    return used;
  }, [routes]);

  const availableCategoriesToAdd = useMemo(
    () =>
      menuCategories.filter(
        (c) => c.id > 0 && !usedCategoryIds.has(String(c.id)),
      ),
    [menuCategories, usedCategoryIds],
  );

  const commitRoutes = (next: PrintRouteDTO[], immediate: boolean) => {
    setRoutes(next);
    draftRef.current = { ...draftRef.current, routes: next };
    if (immediate) persistImmediate();
    else persistDebounced();
  };

  const patchRoute = (
    id: string,
    patch: Partial<PrintRouteDTO>,
    immediate: boolean,
  ) => {
    const next = routes.map((r) => (r.id === id ? { ...r, ...patch } : r));
    commitRoutes(next, immediate);
  };

  const assignedCategoriesFor = (route: PrintRouteDTO) =>
    route.categoryIds.map((key) => {
      const categoryId = /^\d+$/.test(key) ? Number(key) : null;
      const label =
        categoryId != null
          ? categoryNameById.get(categoryId) ||
            t('settingsPrinter.missingCategory', { id: categoryId })
          : t('settingsPrinter.categoryKey', { key });
      return {
        key,
        label,
        missing: categoryId == null || !categoryNameById.has(categoryId),
      };
    });

  return (
    <div>
      <SettingsHeader title={t('settingsPrinter.title')} />

      <div className="space-y-3">
        {hasTables ? (
          <>
            <SettingsCard
              title={t('settingsPrinter.routing')}
              description={t('settingsPrinter.routingHelp')}
              actions={
                <IconButton
                  label={t('settingsPrinter.addRoute')}
                  icon={<IconPlus />}
                  disabled={!routingEnabled}
                  onClick={() => {
                    const printerId =
                      fallbackPrinterId || enabledProfiles[0]?.id || 'default';
                    const next: PrintRouteDTO[] = [
                      ...routes,
                      {
                        id: newPrintRouteId(),
                        name: nextPrintRouteName(routes, (n) =>
                          t('settingsPrinter.routingN', { n }),
                        ),
                        printerId,
                        categoryIds: [],
                      },
                    ];
                    commitRoutes(next, true);
                  }}
                />
              }
            >
              <div className="space-y-3">
                <SettingsToggleRow
                  title={t('settingsPrinter.enableRouting')}
                  checked={routingEnabled}
                  onChange={(next) => {
                    setRoutingEnabled(next);
                    draftRef.current = {
                      ...draftRef.current,
                      routingEnabled: next,
                    };
                    persistImmediate();
                  }}
                  label={t('settingsPrinter.enableRouting')}
                />
                <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                  <Field label={t('settingsPrinter.receiptPrinter')}>
                    <Select
                      value={receiptPrinterId}
                      onChange={(e) => {
                        const value = e.target.value;
                        setReceiptPrinterId(value);
                        draftRef.current = {
                          ...draftRef.current,
                          receiptPrinterId: value,
                        };
                        persistImmediate();
                      }}
                      disabled={!routingEnabled}
                    >
                      {pickOptions(false)}
                    </Select>
                  </Field>
                  <Field label={t('settingsPrinter.fallbackPrinter')}>
                    <Select
                      value={fallbackPrinterId}
                      onChange={(e) => {
                        const value = e.target.value;
                        setFallbackPrinterId(value);
                        draftRef.current = {
                          ...draftRef.current,
                          fallbackPrinterId: value,
                        };
                        persistImmediate();
                      }}
                      disabled={!routingEnabled}
                    >
                      {pickOptions(false)}
                    </Select>
                  </Field>
                </div>
                {routes.length === 0 ? (
                  <EmptyState compact title={t('settingsPrinter.noRoutes')} />
                ) : (
                  <div className="divide-y divide-white/7 overflow-hidden rounded-md border border-white/7">
                    {routes.map((route) => (
                      <RoutingCard
                        key={route.id}
                        route={route}
                        assignedCategories={assignedCategoriesFor(route)}
                        availableCategories={availableCategoriesToAdd}
                        enabledProfiles={enabledProfiles}
                        routingEnabled={routingEnabled}
                        onPatch={(patch, immediate) =>
                          patchRoute(route.id, patch, immediate)
                        }
                        onAddCategory={(categoryId) => {
                          const next = routes.map((r) => {
                            const without = r.categoryIds.filter(
                              (id) => id !== categoryId,
                            );
                            if (r.id !== route.id) {
                              return { ...r, categoryIds: without };
                            }
                            return {
                              ...r,
                              categoryIds: [...without, categoryId],
                            };
                          });
                          commitRoutes(next, true);
                        }}
                        onRemoveCategory={(categoryId) => {
                          patchRoute(
                            route.id,
                            {
                              categoryIds: route.categoryIds.filter(
                                (id) => id !== categoryId,
                              ),
                            },
                            true,
                          );
                        }}
                        onRemove={() =>
                          commitRoutes(
                            routes.filter((r) => r.id !== route.id),
                            true,
                          )
                        }
                      />
                    ))}
                  </div>
                )}
              </div>
            </SettingsCard>
          </>
        ) : null}

        <div className="flex items-center justify-between gap-3">
          <div className="text-ui font-semibold text-gray-100">
            {t('settingsPrinter.profiles')}
          </div>
          <IconButton
            label={t('settingsPrinter.addPrinter')}
            icon={<IconPlus />}
            onClick={() => {
              setProfiles((arr) => {
                const next = [
                  ...arr,
                  ensureProfile(
                    {
                      name: t('settingsPrinter.printerN', {
                        n: arr.length + 1,
                      }),
                      enabled: true,
                      mode: 'NETWORK',
                    },
                    arr.length,
                  ),
                ];
                draftRef.current = { ...draftRef.current, profiles: next };
                return next;
              });
              persistImmediate();
            }}
          />
        </div>

        <div className="space-y-2">
          {profiles.map((p) => (
            <PrinterProfileCard
              key={p.id}
              profile={p}
              printers={printers}
              serialPorts={serialPorts}
              onUpdate={(patch, persist = true) => {
                setProfiles((arr) => {
                  const next = arr.map((x) =>
                    x.id === p.id ? { ...x, ...patch } : x,
                  );
                  draftRef.current = { ...draftRef.current, profiles: next };
                  return next;
                });
                if (persist) persistImmediate();
                else persistDebounced();
              }}
              onCommit={persistImmediate}
              onDelete={() => {
                setProfiles((arr) => {
                  const next = arr.filter((x) => x.id !== p.id);
                  draftRef.current = { ...draftRef.current, profiles: next };
                  return next;
                });
                persistImmediate();
              }}
              onRefreshPrinters={async () => {
                const list =
                  (await (window.api.settings as any).listPrinters?.()) || [];
                setPrinters(list);
              }}
              onRefreshSerial={async () => {
                try {
                  const list =
                    (await (window.api.settings as any).listSerialPorts?.()) ||
                    [];
                  setSerialPorts(list);
                  if (!list.length) setStatus(t('settingsPrinter.noSerial'));
                } catch (e: any) {
                  setStatus(
                    errorMessage(e, t('settingsPrinter.serialUnavailable')),
                    'error',
                  );
                }
              }}
            />
          ))}
        </div>
      </div>
    </div>
  );
}
