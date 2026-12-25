import { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useAdminSessionStore } from '../../stores/adminSession';
import { useLicenseCapabilities } from '../../stores/licenseCapabilities';
import { type SalaryPeriod } from '@shared/staffSalary';
import { isClockCaptureEnabled } from '@shared/clockCapture';
import { reportAppError } from '../../utils/reportAppError';
import { KebabMenu } from '../components/SettingsChrome';
import { Button } from '../../components/ui/Button';
import { confirm } from '../../components/ui/confirm';
import { SearchInput } from '../../components/ui/Field';
import { Badge } from '../../components/ui/Badge';
import { EmptyState } from '../../components/ui/Surface';
import { cn } from '../../components/ui/cn';
import {
  Overview,
  AdminShift,
  roleLabel,
  formatShiftDuration,
  StaffTicketStats,
} from './overview/staffTypes';
import { AddStaffModal, EditStaffModal } from './overview/StaffModals';
import { ShiftHistoryModal } from './overview/ShiftHistoryModal';
import { formatMoney, Stat } from './overview/Stat';
import { errorMessage } from '../../utils/errorMessage';
import { POS_HOST_BACK } from '../../utils/hostBackEvent';
import { LoadFailed } from '../../components/LoadFailed';
import { formatDateTimeShort } from '@shared/dateText';

export default function AdminPage() {
  const { t } = useTranslation();
  const [params] = useSearchParams();
  const hasTables = useLicenseCapabilities((s) => s.hasTables);
  const [ov, setOv] = useState<Overview | null>(null);
  const [health, setHealth] = useState<
    Array<{
      kind: string;
      level: 'warn' | 'danger';
      /** English, for a till too old to send the key. */
      message: string;
      messageKey?: string;
      messageParams?: Record<string, string | number>;
    }>
  >([]);
  // Disk, backup and clock warnings about the till (`tillHealth.ts`).
  useEffect(() => {
    let cancelled = false;
    const api = window.api.admin as {
      getTillHealth?: () => Promise<{ warnings?: any[] }>;
    };
    if (!api.getTillHealth) return;
    const read = () =>
      void api
        .getTillHealth?.()
        .then((r) => {
          if (!cancelled) {
            setHealth(Array.isArray(r?.warnings) ? r.warnings : []);
          }
        })
        .catch(() => undefined);
    read();
    window.addEventListener(POS_HOST_BACK, read);
    return () => {
      cancelled = true;
      window.removeEventListener(POS_HOST_BACK, read);
    };
  }, []);
  const [currency, setCurrency] = useState<string>('EUR');
  // `null`: the till has not told us yet, which is not the same as none.
  const [openShifts, setOpenShifts] = useState<AdminShift[] | null>(null);
  const [staffTodayStats, setStaffTodayStats] = useState<
    Record<number, StaffTicketStats>
  >({});
  const [showShiftsModal, setShowShiftsModal] = useState(false);
  /** `null`: nothing sold yet. `undefined`: the till has not told us. */
  const [topSelling, setTopSelling] = useState<
    { name: string; qty: number; revenue: number } | null | undefined
  >(undefined);
  const [users, setUsers] = useState<
    | {
        id: number;
        displayName: string;
        role: string;
        active: boolean;
        createdAt: string;
        salaryAmount?: number | null;
        salaryPeriod?: SalaryPeriod | null;
      }[]
    | null
  >(null);
  const [userQuery, setUserQuery] = useState('');
  const [showAdmins, setShowAdmins] = useState(false);
  const [showInactive, setShowInactive] = useState(false);
  const [showAddStaffModal, setShowAddStaffModal] = useState(false);
  const [editingStaff, setEditingStaff] = useState<{
    id: number;
    displayName: string;
    role: string;
    active: boolean;
    salaryAmount?: number | null;
    salaryPeriod?: SalaryPeriod | null;
  } | null>(null);
  const [staffStatus, setStaffStatus] = useState<{
    kind: 'success' | 'error';
    message: string;
  } | null>(null);

  // Auto-clear status banner after a few seconds.
  useEffect(() => {
    if (!staffStatus) return;
    const t = window.setTimeout(() => setStaffStatus(null), 4000);
    return () => window.clearTimeout(t);
  }, [staffStatus]);
  const [loadError, setLoadError] = useState<string | null>(null);
  /** When everything on this page was last read, for the notice above. */
  const [readAt, setReadAt] = useState<number | null>(null);
  const [billingPaused, setBillingPaused] = useState(false);
  const [captureClock, setCaptureClock] = useState(false);
  const me = useAdminSessionStore((s) => s.user);
  // Simplified view: hide sales trends entirely

  const myId = me?.id ?? null;
  // Overview used to load once on open, so payments taken afterwards left
  // Revenue at 0 and Paid at "—" (Reports reads the same paid sales but
  // polls). Reload on ticket/table changes and every 30s while visible.
  const [reloadTick, setReloadTick] = useState(0);
  useEffect(() => {
    let timer: number | null = null;
    const bump = () => {
      if (timer != null) return;
      timer = window.setTimeout(() => {
        timer = null;
        setReloadTick((n) => n + 1);
      }, 800);
    };
    const onVisible = () => {
      if (document.visibilityState === 'visible') bump();
    };
    const poll = window.setInterval(() => {
      if (document.visibilityState === 'visible') bump();
    }, 30_000);
    window.addEventListener('pos:ticketsChanged', bump);
    window.addEventListener('pos:tablesChanged', bump);
    window.addEventListener(POS_HOST_BACK, bump);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      if (timer != null) window.clearTimeout(timer);
      window.clearInterval(poll);
      window.removeEventListener('pos:ticketsChanged', bump);
      window.removeEventListener('pos:tablesChanged', bump);
      window.removeEventListener(POS_HOST_BACK, bump);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const s: any = await window.api.settings.get().catch(() => null);
      if (cancelled) return;
      const cur = String(s?.currency || '').trim();
      if (cur) setCurrency(cur);
      const clockOn = isClockCaptureEnabled(s);
      if (s) setCaptureClock(clockOn);

      const todayStart = new Date();
      todayStart.setHours(0, 0, 0, 0);
      const todayEnd = new Date();
      todayEnd.setHours(23, 59, 59, 999);
      const [ovRes, shRes, topRes, usersRes, billingRes, countsRes] =
        await Promise.allSettled([
          window.api.admin.getOverview(),
          clockOn
            ? window.api.admin.listShifts({ openOnly: true })
            : Promise.resolve([] as AdminShift[]),
          window.api.admin.getTopSellingToday(),
          window.api.auth.listUsers(),
          (window.api as any).billing?.getStatus?.() ?? Promise.resolve(null),
          window.api.admin.listTicketCounts({
            startIso: todayStart.toISOString(),
            endIso: todayEnd.toISOString(),
          }),
        ]);
      if (cancelled) return;

      // A part that could not be read keeps what was shown before, and the
      // notice says from when that is. "0" or "nobody" would be made up.
      if (ovRes.status === 'fulfilled') setOv(ovRes.value);
      if (shRes.status === 'fulfilled') {
        // A till too old for `openOnly` sends every shift.
        setOpenShifts(
          shRes.value
            .filter((shift) => shift.isOpen)
            .sort((a, b) => b.openedAt.localeCompare(a.openedAt)),
        );
      }
      if (topRes.status === 'fulfilled') setTopSelling(topRes.value ?? null);
      if (usersRes.status === 'fulfilled') setUsers(usersRes.value);
      if (countsRes.status === 'fulfilled' && Array.isArray(countsRes.value)) {
        const map: Record<number, StaffTicketStats> = {};
        for (const row of countsRes.value) {
          map[Number(row.id)] = {
            tickets: Number(row.tickets || 0),
            paid: Number(row.paid || 0),
            activeTickets: Number(row.activeTickets || 0),
            voids: Number(row.voids || 0),
            transferred: Number(row.transferred ?? row.transfersIn ?? 0),
            total: Number(row.total ?? row.revenue ?? 0),
          };
        }
        setStaffTodayStats(map);
      }
      if (billingRes.status === 'fulfilled' && billingRes.value) {
        const b = billingRes.value as any;
        const st = String(b?.status || 'ACTIVE').toUpperCase();
        setBillingPaused(
          Boolean(b?.billingEnabled) && (st === 'PAST_DUE' || st === 'PAUSED'),
        );
      }

      const failed = [ovRes, shRes, topRes, usersRes, countsRes].find(
        (r): r is PromiseRejectedResult => r.status === 'rejected',
      );
      setLoadError(
        failed
          ? errorMessage(failed.reason, t('adminOverview.loadFailed'))
          : null,
      );
      if (!failed) setReadAt(Date.now());
    })();
    return () => {
      cancelled = true;
    };
  }, [me?.id, me?.role, reloadTick, t]);

  useEffect(() => {
    if (params.get('focus') !== 'staff') return;
    const id = window.setTimeout(() => {
      document.getElementById('admin-staff')?.scrollIntoView({
        block: 'start',
        behavior: 'smooth',
      });
    }, 80);
    return () => window.clearTimeout(id);
  }, [params, users?.length]);

  const openUserIds = useMemo(
    () => new Set((openShifts ?? []).map((s) => s.userId)),
    [openShifts],
  );
  const staffList = useMemo(() => {
    return (users ?? [])
      .filter((u) => (showAdmins ? true : u.role !== 'ADMIN'))
      .filter((u) => (showInactive ? true : u.active))
      .filter((u) => {
        const q = userQuery.trim().toLowerCase();
        if (!q) return true;
        return (
          String(u.displayName || '')
            .toLowerCase()
            .includes(q) ||
          String(u.role || '')
            .toLowerCase()
            .includes(q) ||
          String(u.id).includes(q)
        );
      })
      .sort((a, b) => {
        // Keep active first, then by name
        if (a.active !== b.active) return a.active ? -1 : 1;
        return String(a.displayName || '').localeCompare(
          String(b.displayName || ''),
        );
      });
  }, [showAdmins, showInactive, userQuery, users]);

  async function refreshUsers() {
    setUsers(await window.api.auth.listUsers());
  }

  const onShiftOps = useMemo(
    () =>
      (openShifts ?? []).map((s) => {
        const stats = staffTodayStats[s.userId];
        return {
          shift: s,
          tickets: stats?.tickets ?? 0,
          paid: stats?.paid ?? 0,
          activeTickets: stats?.activeTickets ?? 0,
          voids: stats?.voids ?? 0,
          transferred: stats?.transferred ?? 0,
          total: stats?.total ?? 0,
        };
      }),
    [openShifts, staffTodayStats],
  );
  const quietDay =
    ov != null &&
    topSelling === null &&
    !ov.revenueTodayNet &&
    !(hasTables && (ov.coversToday || ov.openOrders));

  const reload = useCallback(() => setReloadTick((n) => n + 1), []);

  async function setStaffActive(id: number, name: string, active: boolean) {
    setStaffStatus(null);
    try {
      await window.api.auth.updateUser({ id, active } as any);
      setStaffStatus({
        kind: 'success',
        message: active
          ? t('adminOverview.enabledUser', { name })
          : t('adminOverview.disabledUser', { name }),
      });
      await refreshUsers();
    } catch (e: any) {
      setStaffStatus({
        kind: 'error',
        message: errorMessage(
          e,
          active
            ? t('adminOverview.enableFailed')
            : t('adminOverview.disableFailed'),
        ),
      });
      reportAppError(e, {
        fallback: active
          ? t('adminOverview.enableFailed')
          : t('adminOverview.disableFailed'),
        key: `admin.staffActive:${id}`,
      });
    }
  }

  async function deleteStaff(id: number, name: string) {
    const ok = await confirm({
      title: t('adminOverview.deleteConfirm', { name, id }),
      destructive: true,
    });
    if (!ok) return;
    setStaffStatus(null);
    try {
      await window.api.auth.deleteUser({ id, hard: true } as any);
      setStaffStatus({
        kind: 'success',
        message: t('adminOverview.deletedUser', { name }),
      });
      await refreshUsers();
    } catch (e: any) {
      setStaffStatus({
        kind: 'error',
        message: errorMessage(e, t('adminOverview.deleteFailed')),
      });
      reportAppError(e, {
        fallback: t('adminOverview.deleteFailed'),
        key: `admin.staffDelete:${id}`,
      });
    }
  }

  // Nothing at all to show: say so instead of an empty overview.
  if (loadError && !ov && !users) {
    return (
      <div className="admin-page">
        <LoadFailed message={loadError} onRetry={reload} />
      </div>
    );
  }

  return (
    <div className="admin-page">
      {health.map((w) => (
        <div
          key={w.messageKey || w.message}
          role="alert"
          className={
            w.level === 'danger'
              ? 'border border-danger-line bg-danger-soft px-3 py-2 text-ui text-danger'
              : 'border border-warning-line bg-warning-soft px-3 py-2 text-ui text-warning'
          }
        >
          {w.messageKey
            ? t(w.messageKey, { ...w.messageParams, defaultValue: w.message })
            : w.message}
        </div>
      ))}
      {loadError ? (
        <div
          role="alert"
          className="border border-warning-line bg-warning-soft px-3 py-2 text-ui text-warning"
        >
          {loadError}{' '}
          {readAt != null
            ? t('adminOverview.shownAsOf', {
                when: formatDateTimeShort(readAt),
              })
            : null}
        </div>
      ) : null}

      <section>
        <h2 className="admin-kicker mb-3">
          {t('adminOverview.todaySnapshot')}
        </h2>
        <div className="admin-metrics">
          <Stat
            title={t('adminOverview.revenueTodayNet')}
            value={ov ? (ov.revenueTodayNet ?? 0) : null}
            kind="money"
            currency={currency}
          />
          {ov && ov.fiscalEnabled === false ? (
            // VAT reporting is off: a "€0.00 VAT" read as if no tax was due.
            <Stat
              title={t('adminOverview.vatToday')}
              value={t('adminOverview.vatOff')}
              kind="text"
              hint={t('adminOverview.vatOffHint')}
            />
          ) : (
            <Stat
              title={t('adminOverview.vatToday')}
              value={ov ? (ov.revenueTodayVat ?? 0) : null}
              kind="money"
              currency={currency}
            />
          )}
          <Stat
            title={t('adminOverview.lowStockItems')}
            value={ov?.lowStockItems}
          />
          {hasTables ? (
            <Stat
              title={t('adminOverview.coversToday')}
              value={ov ? (ov.coversToday ?? 0) : null}
            />
          ) : null}
          {hasTables ? (
            <Stat
              title={t('adminOverview.openOrders')}
              value={ov?.openOrders}
            />
          ) : null}
          <Stat
            title={t('adminOverview.topSellingToday')}
            value={topSelling ? topSelling.name : '—'}
            kind="text"
            hint={
              topSelling
                ? `${t('adminOverview.qty')}: ${topSelling.qty} · ${t('adminOverview.revenue')}: ${formatMoney(topSelling.revenue, currency)}`
                : topSelling === null
                  ? t('adminOverview.noTopSeller')
                  : undefined
            }
          />
        </div>
        {quietDay ? (
          <p className="mt-3 text-xs text-gray-500">
            {t(
              captureClock
                ? 'adminOverview.emptyTodayHint'
                : 'adminOverview.emptyTodayHintNoClock',
            )}
          </p>
        ) : null}
      </section>

      {captureClock ? (
        <section>
          <div className="mb-3 flex items-end justify-between gap-3">
            <div className="min-w-0">
              <h2 className="admin-kicker">{t('adminOverview.operations')}</h2>
              <p className="mt-1.5 text-xs leading-snug text-gray-500">
                {t(
                  hasTables
                    ? 'adminOverview.operationsHelp'
                    : 'adminOverview.operationsHelpStore',
                )}
              </p>
            </div>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => setShowShiftsModal(true)}
            >
              {t('adminOverview.viewAll')}
            </Button>
          </div>
          {openShifts === null ? null : onShiftOps.length === 0 ? (
            <EmptyState
              compact
              title={t('adminOverview.noOpenShifts')}
              description={t(
                hasTables
                  ? 'adminOverview.noOpenShiftsHint'
                  : 'adminOverview.noOpenShiftsHintStore',
              )}
            />
          ) : (
            <div className="admin-list divide-y divide-white/[0.06] overflow-x-auto">
              <div className="grid min-w-[36rem] grid-cols-[minmax(8rem,1.4fr)_repeat(4,minmax(3.5rem,0.7fr))_minmax(5.5rem,0.9fr)] gap-2 px-0.5 pb-2 text-2xs font-semibold uppercase tracking-wider text-gray-500">
                <div>{t('adminOverview.opsStaff')}</div>
                <div className="text-right">
                  {hasTables
                    ? t('adminOverview.opsTickets')
                    : t('adminOverview.opsSales')}
                </div>
                <div className="text-right">{t('adminOverview.opsPaid')}</div>
                <div className="text-right">{t('adminOverview.opsActive')}</div>
                <div className="text-right">
                  {t('adminOverview.opsOnShift')}
                </div>
                <div className="text-right">
                  {t('adminOverview.opsRevenue')}
                </div>
              </div>
              {onShiftOps.map((row) => (
                <div
                  key={row.shift.id}
                  className="grid min-w-[36rem] grid-cols-[minmax(8rem,1.4fr)_repeat(4,minmax(3.5rem,0.7fr))_minmax(5.5rem,0.9fr)] items-center gap-2 py-2.5"
                >
                  <div className="min-w-0">
                    <div className="truncate text-ui font-medium text-gray-100">
                      {row.shift.userName}
                    </div>
                    <div className="mt-0.5 truncate text-xs text-gray-500">
                      {t('adminOverview.sinceOpened', {
                        when: formatDateTimeShort(row.shift.openedAt),
                      })}
                    </div>
                  </div>
                  <div className="text-right text-ui tabular-nums text-gray-200">
                    {row.tickets > 0 ? row.tickets : '—'}
                  </div>
                  <div className="text-right text-ui tabular-nums text-success">
                    {row.paid > 0 ? row.paid : '—'}
                  </div>
                  <div className="text-right text-ui tabular-nums text-warning">
                    {row.activeTickets > 0 ? row.activeTickets : '—'}
                  </div>
                  <div className="text-right text-ui font-medium tabular-nums text-gray-200">
                    {formatShiftDuration(row.shift.durationHours, t)}
                  </div>
                  <div className="text-right text-ui font-medium tabular-nums text-gray-100">
                    {row.total > 0 ? formatMoney(row.total, currency) : '—'}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      ) : null}

      {captureClock && showShiftsModal ? (
        <ShiftHistoryModal onClose={() => setShowShiftsModal(false)} />
      ) : null}

      <section id="admin-staff">
        <div className="mb-3 flex flex-wrap items-end justify-between gap-3">
          <div className="min-w-0">
            <h2 className="admin-kicker">{t('adminOverview.staffMembers')}</h2>
            <p className="mt-1.5 text-xs leading-snug text-gray-500">
              {users
                ? t(
                    captureClock && openShifts
                      ? 'adminOverview.staffHelp'
                      : 'adminOverview.staffHelpNoClock',
                    {
                      active: users.filter((u) => u.active).length,
                      onShift: openUserIds.size,
                    },
                  )
                : null}
            </p>
          </div>
          <div className="flex min-w-0 items-center gap-2">
            <SearchInput
              value={userQuery}
              onValueChange={setUserQuery}
              placeholder={t('adminOverview.searchStaff')}
              className="w-[220px] sm:w-64"
            />
            <KebabMenu
              label={t('adminOverview.staffMenu')}
              items={[
                {
                  label: t('adminOverview.addStaff'),
                  disabled: billingPaused,
                  onSelect: () => setShowAddStaffModal(true),
                },
                {
                  label: showAdmins
                    ? t('adminOverview.hideAdmins')
                    : t('adminOverview.showAdmins'),
                  onSelect: () => setShowAdmins((v) => !v),
                },
                {
                  label: showInactive
                    ? t('adminOverview.hideInactive')
                    : t('adminOverview.showInactive'),
                  onSelect: () => setShowInactive((v) => !v),
                },
              ]}
            />
          </div>
        </div>

        {showAddStaffModal && (
          <AddStaffModal
            billingPaused={billingPaused}
            onClose={() => setShowAddStaffModal(false)}
            onSuccess={async () => {
              await refreshUsers();
              setShowAddStaffModal(false);
            }}
          />
        )}

        {editingStaff && (
          <EditStaffModal
            staff={editingStaff}
            isSelf={myId === editingStaff.id}
            onClose={() => setEditingStaff(null)}
            onSaved={async (msg) => {
              setStaffStatus({ kind: 'success', message: msg });
              await refreshUsers();
              setEditingStaff(null);
            }}
            onError={(msg) => setStaffStatus({ kind: 'error', message: msg })}
          />
        )}

        {staffStatus ? (
          <div
            role="status"
            className={cn(
              'mb-3 rounded-md border px-3 py-2 text-ui',
              staffStatus.kind === 'success'
                ? 'border-success-line bg-success-soft text-success-on'
                : 'border-danger-line bg-danger-soft text-danger-on',
            )}
          >
            {staffStatus.message}
          </div>
        ) : null}

        {users === null ? null : staffList.length === 0 ? (
          <EmptyState
            compact
            title={t('adminOverview.noStaffFound')}
            className="pb-6"
          />
        ) : (
          <div className="admin-list grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3">
            {staffList.map((u) => {
              const onShift = openUserIds.has(u.id);
              return (
                <div
                  key={u.id}
                  className="flex items-start gap-3 border-b border-white/[0.06] py-3 sm:pr-6"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex min-w-0 items-center gap-2">
                      <div className="truncate text-ui font-medium text-gray-100">
                        {u.displayName}
                      </div>
                      {!u.active ? (
                        <Badge tone="danger">
                          {t('adminOverview.inactive')}
                        </Badge>
                      ) : captureClock && onShift ? (
                        <Badge tone="accent" dot>
                          {t('adminOverview.colOnShift')}
                        </Badge>
                      ) : null}
                    </div>
                    <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-gray-500">
                      <span className="font-mono tabular-nums">#{u.id}</span>
                      <span aria-hidden>·</span>
                      <span>{roleLabel(t, u.role)}</span>
                    </div>
                  </div>
                  <KebabMenu
                    label={t('common.moreActions')}
                    items={[
                      {
                        label: t('common.edit'),
                        onSelect: () =>
                          setEditingStaff({
                            id: u.id,
                            displayName: u.displayName,
                            role: u.role,
                            active: Boolean(u.active),
                            salaryAmount: u.salaryAmount ?? null,
                            salaryPeriod: u.salaryPeriod ?? null,
                          }),
                      },
                      {
                        label: u.active
                          ? t('adminOverview.disable')
                          : t('adminOverview.enable'),
                        disabled: myId === u.id,
                        onSelect: () =>
                          void setStaffActive(u.id, u.displayName, !u.active),
                      },
                      {
                        label: t('common.delete'),
                        danger: true,
                        disabled: myId === u.id,
                        onSelect: () => void deleteStaff(u.id, u.displayName),
                      },
                    ]}
                  />
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
