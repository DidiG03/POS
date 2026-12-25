import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { describeTicketNote } from '@shared/utils/transferNote';
import { useSessionStore } from '../../stores/session';
import { useLicenseCapabilities } from '../../stores/licenseCapabilities';
import {
  buildReportPrintPayload,
  receiptLocationTitle,
  receiptStaffLine,
  reportTicketShowsFiscal,
  reportTicketVerifyUrl,
} from './reportsReceipt';
import { printTicket } from '../../api';
import { toast } from '../../stores/toasts';
import { reportAppError } from '../../utils/reportAppError';
import {
  IconCash,
  IconChevronDown,
  IconChevronUp,
  IconPrinter,
  IconReceipt,
  IconTicket,
  IconTrash,
} from '../../components/icons';
import { FiscalVerifyQr } from '../../components/FiscalVerifyQr';
import { isFiscalPending, isFiscalRegistered } from '@shared/fiscalReceipt';
import {
  convertPosAmount,
  formatMoney,
  parseEurExchangeRate,
} from '@shared/paymentDisplay';
import { formatDateTimeShort } from '@shared/dateText';
import { formatEur } from '../../utils/format';
import { peekTabSnapshot, putTabSnapshot } from '../../utils/tabSnapshot';

type MoneyFormat = { format: (n: number) => string };
import {
  EmptyState,
  SearchInput,
  Segmented,
  Skeleton,
} from '../../components/ui';
import { errorMessage } from '../../utils/errorMessage';

type Overview = {
  revenueTodayNet: number;
  revenueTodayVat: number;
  openOrders: number;
  fiscalEnabled?: boolean;
};

type ReportTab = 'active' | 'paid' | 'voided';

/** Same local calendar day as `ref` (default: now). */
function isSameLocalCalendarDay(
  iso: string | null | undefined,
  ref: Date = new Date(),
): boolean {
  if (!iso) return false;
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return false;
  return (
    d.getFullYear() === ref.getFullYear() &&
    d.getMonth() === ref.getMonth() &&
    d.getDate() === ref.getDate()
  );
}

/** "Para", "Kartë", … instead of the stored code "CASH". */
function paidMethodLabel(t: (k: string) => string, method: unknown): string {
  const m = String(method || '').toUpperCase();
  if (m === 'CASH') return t('order.cash');
  if (m === 'CARD') return t('order.card');
  if (m === 'MIXED') return t('order.cashAndCard');
  return t('common.paid');
}
type ReportsSnapshot = {
  overview: Overview | null;
  currency: string;
  eurExchangeRate: number | null;
  captureClockInOut: boolean;
  activeTickets: any[];
  paidTickets: any[];
  voidedTickets: any[];
};

export default function ReportsPage() {
  const { t } = useTranslation();
  const { user } = useSessionStore();
  const hasTables = useLicenseCapabilities((s) => s.hasTables);
  // Back on this tab: start from what it showed last time and refresh
  // behind it, instead of the skeleton on every visit.
  const snapKey = `reports:${user?.id ?? 0}`;
  const [snap] = useState(() => peekTabSnapshot<ReportsSnapshot>(snapKey));
  const [loading, setLoading] = useState<boolean>(!snap);
  const [overview, setOverview] = useState<Overview | null>(
    snap?.overview ?? null,
  );
  const [currency, setCurrency] = useState<string>(snap?.currency ?? 'EUR');
  const [eurExchangeRate, setEurExchangeRate] = useState<number | null>(
    snap?.eurExchangeRate ?? null,
  );
  const [ticketsReady, setTicketsReady] = useState<boolean>(Boolean(snap));
  const [activeTickets, setActiveTickets] = useState<any[]>(
    snap?.activeTickets ?? [],
  );
  const [activeTicketsError, setActiveTicketsError] = useState<string | null>(
    null,
  );
  const [paidTickets, setPaidTickets] = useState<any[]>(
    snap?.paidTickets ?? [],
  );
  const [paidTicketsError, setPaidTicketsError] = useState<string | null>(null);
  const [paidQuery, setPaidQuery] = useState<string>('');
  const [paidLimit, setPaidLimit] = useState<number>(40);
  const [voidedTickets, setVoidedTickets] = useState<any[]>(
    snap?.voidedTickets ?? [],
  );
  const [voidedTicketsError, setVoidedTicketsError] = useState<string | null>(
    null,
  );
  const [printingDay, setPrintingDay] = useState(false);
  const [ticketsApiMissing, setTicketsApiMissing] = useState<boolean>(false);
  const [captureClockInOut, setCaptureClockInOut] = useState(
    snap?.captureClockInOut ?? true,
  );
  const [tab, setTab] = useState<ReportTab>(hasTables ? 'active' : 'paid');

  useEffect(() => {
    if (!hasTables && tab === 'active') setTab('paid');
  }, [hasTables, tab]);

  const firstUser = useRef(user?.id);
  useEffect(() => {
    if (firstUser.current === user?.id) return;
    firstUser.current = user?.id;
    setTicketsReady(false);
  }, [user?.id]);

  useEffect(() => {
    (async () => {
      // A snapshot is already on screen: refresh without the skeleton.
      if (!peekTabSnapshot(`reports:${user?.id ?? 0}`)) setLoading(true);
      try {
        // Both at once: one after the other doubled the wait on slow Wi-Fi.
        const overviewP = user?.id
          ? window.api.reports.getMyOverview(user.id)
          : null;
        overviewP?.catch(() => undefined);
        const s = await window.api.settings.get().catch(() => null as any);
        const cur = String((s as any)?.currency || 'EUR').trim() || 'EUR';
        setCurrency(cur);
        setEurExchangeRate(
          parseEurExchangeRate((s as any)?.fiscal?.eurExchangeRate),
        );
        setCaptureClockInOut(
          (s as any)?.preferences?.captureClockInOut !== false,
        );
        if (!user?.id) {
          setOverview(null);
          return;
        }
        const ov = await overviewP;
        setOverview(ov as any);
      } catch (e: unknown) {
        setOverview(null);
        reportAppError(e, {
          fallback: t('reports.loadFailed'),
          key: `reports.overview:${user?.id || 0}`,
        });
      } finally {
        setLoading(false);
      }
    })();
  }, [user?.id, t]);

  useEffect(() => {
    if (!user?.id) {
      setActiveTickets([]);
      setPaidTickets([]);
      setVoidedTickets([]);
      setTicketsReady(true);
      return;
    }
    if (ticketsApiMissing) {
      setTicketsReady(true);
      return;
    }
    let alive = true;
    const isHidden = () =>
      typeof document !== 'undefined' && document.visibilityState === 'hidden';
    const load = async (opts?: { initial?: boolean }) => {
      // Background polls can wait for the tab; the first paint cannot, or the
      // spinner never ends and the empty lists never get a chance to fill.
      if (isHidden() && !opts?.initial) return;
      try {
        setActiveTicketsError(null);
        setPaidTicketsError(null);
        setVoidedTicketsError(null);

        const [a, p, v] = await Promise.all([
          hasTables
            ? window.api.reports.listMyActiveTickets(user.id)
            : Promise.resolve([]),
          window.api.reports.listMyPaidTickets({
            userId: user.id,
            q: paidQuery,
            limit: paidLimit,
          }),
          window.api.reports
            .listMyVoidedTickets({ userId: user.id, limit: 40 })
            .catch((err: unknown) => {
              setVoidedTicketsError(
                errorMessage(err, t('reports.voidedListFailed')),
              );
              return [];
            }),
        ]);
        if (!alive) return;
        const today = new Date();
        setActiveTickets(Array.isArray(a) ? a : []);
        const paid = Array.isArray(p) ? p : [];
        setPaidTickets(
          paid.filter((t: any) =>
            isSameLocalCalendarDay(t?.paidAt || t?.createdAt, today),
          ),
        );
        const voided = Array.isArray(v) ? v : [];
        setVoidedTickets(
          voided.filter((t: any) =>
            isSameLocalCalendarDay(t?.createdAt, today),
          ),
        );
      } catch (e: any) {
        const msg = String(e?.message || e || '');
        if (
          msg.includes(
            "No handler registered for 'reports:listMyActiveTickets'",
          ) ||
          msg.includes("No handler registered for 'reports:listMyPaidTickets'")
        ) {
          setTicketsApiMissing(true);
        } else {
          // We don't know which one failed (Promise.all), show the message in both panels for visibility.
          setActiveTicketsError(
            errorMessage(
              e,
              t(
                hasTables
                  ? 'reports.failedActive'
                  : 'reports.failedActiveStore',
              ),
            ),
          );
          setPaidTicketsError(
            errorMessage(
              e,
              t(hasTables ? 'reports.failedPaid' : 'reports.failedPaidStore'),
            ),
          );
          reportAppError(e, {
            fallback: t(
              hasTables ? 'reports.failedActive' : 'reports.failedActiveStore',
            ),
            key: `reports.tickets:${user.id}`,
          });
        }
      } finally {
        if (alive) setTicketsReady(true);
      }
    };
    void load({ initial: true });
    const refreshTimer = setInterval(() => void load(), 20000);
    return () => {
      alive = false;
      clearInterval(refreshTimer);
    };
  }, [user?.id, paidQuery, paidLimit, ticketsApiMissing, t, hasTables]);

  // The app's one money format ("7,050 L", "€18.00"), not the browser's
  // "ALL 7,050.00".
  const fmtCurrency = useMemo<MoneyFormat>(
    () => ({ format: (n: number) => formatMoney(n, currency || 'EUR') }),
    [currency],
  );

  const pageLoading = loading || (Boolean(user?.id) && !ticketsReady);

  useEffect(() => {
    if (pageLoading || !user?.id) return;
    putTabSnapshot<ReportsSnapshot>(`reports:${user.id}`, {
      overview,
      currency,
      eurExchangeRate,
      captureClockInOut,
      activeTickets,
      paidTickets,
      voidedTickets,
    });
  }, [
    pageLoading,
    user?.id,
    overview,
    currency,
    eurExchangeRate,
    captureClockInOut,
    activeTickets,
    paidTickets,
    voidedTickets,
  ]);

  const tabOptions = useMemo(
    () =>
      [
        hasTables
          ? {
              value: 'active' as const,
              label: t('reports.tabActive'),
              count: activeTickets.length,
            }
          : null,
        {
          value: 'paid' as const,
          label: t('reports.tabPaid'),
          count: paidTickets.length,
        },
        {
          value: 'voided' as const,
          label: t('reports.tabVoided'),
          count: voidedTickets.length,
        },
      ].filter(Boolean) as Array<{
        value: ReportTab;
        label: string;
        count: number;
      }>,
    [
      hasTables,
      t,
      activeTickets.length,
      paidTickets.length,
      voidedTickets.length,
    ],
  );

  if (pageLoading) {
    // The page's real frame (title, today's tiles, tabs, bill cards) with
    // placeholders in it, so nothing moves when the figures arrive. The
    // placeholders only show if loading takes more than a moment.
    return (
      <div className="flex h-full min-h-0 w-full flex-col" aria-busy>
        <div className="pos-page-head">
          <h2>{t('reports.title')}</h2>
        </div>
        <div
          className="pos-load-delay"
          role="status"
          aria-label={t('reports.loadingStats')}
        >
          <div className="pos-section-label mb-2">
            {t('reports.todaySummary')}
          </div>
          <div
            className={`mb-4 grid gap-2.5 ${hasTables ? 'grid-cols-3' : 'grid-cols-2'}`}
          >
            {Array.from({ length: hasTables ? 3 : 2 }, (_, i) => (
              <div key={i} className="pos-stat-tile">
                <Skeleton className="size-7 rounded-lg" />
                <Skeleton className="mt-3 h-5 w-4/5" />
                <Skeleton className="mt-2 h-3 w-1/2" />
              </div>
            ))}
          </div>
          <Skeleton className="mb-4 h-11 w-full rounded-xl" />
          <div className="space-y-3">
            {[0, 1].map((i) => (
              <div key={i} className="pos-report-card px-4 py-3.5">
                <div className="flex items-center justify-between gap-3">
                  <Skeleton className="h-4 w-2/5" />
                  <Skeleton className="h-4 w-16" />
                </div>
                <Skeleton className="mt-2.5 h-3 w-1/2" />
                <Skeleton className="mt-2 h-3 w-1/3" />
              </div>
            ))}
          </div>
        </div>
      </div>
    );
  }

  const printDaySummaryBtn =
    hasTables && !captureClockInOut ? (
      <button
        type="button"
        className="pos-btn-primary flex w-full items-center justify-center gap-2 py-3 text-sm font-semibold sm:w-auto sm:px-4"
        disabled={printingDay || !user?.id}
        onClick={() => {
          if (!user?.id || printingDay) return;
          setPrintingDay(true);
          void window.api.reports
            .printMyDaySummary(user.id)
            .then((r) => {
              if (r?.ok) {
                toast.success(t('reports.daySummaryPrinted'));
              } else {
                toast.error(String(r?.error || t('reports.daySummaryFailed')));
              }
            })
            .catch((e: unknown) => {
              reportAppError(e, {
                fallback: t('reports.daySummaryFailed'),
                key: `reports.daySummary:${user.id}`,
              });
              toast.error(t('reports.daySummaryFailed'));
            })
            .finally(() => setPrintingDay(false));
        }}
      >
        <IconPrinter className="size-4" />
        {printingDay
          ? t('reports.printingDaySummary')
          : t('reports.printDaySummary')}
      </button>
    ) : null;

  const activeList =
    activeTickets.length === 0 ? (
      <EmptyState
        compact
        icon={<IconTicket />}
        title={t('reports.noActiveTickets')}
      />
    ) : (
      <div className="space-y-3">
        {activeTickets.map((rec: any, idx: number) => (
          <ReceiptCard
            key={`${rec.area}:${rec.tableLabel}:${rec.createdAt}:${idx}`}
            ticket={rec}
            fmtCurrency={fmtCurrency}
            hasTables={hasTables}
            posCurrency={currency}
            eurExchangeRate={eurExchangeRate}
          />
        ))}
      </div>
    );

  const paidToolbar = (
    <div className="flex items-center gap-2">
      <SearchInput
        className="min-w-0 flex-1"
        placeholder={t(
          hasTables
            ? 'reports.searchPlaceholder'
            : 'reports.searchPlaceholderStore',
        )}
        value={paidQuery}
        onValueChange={setPaidQuery}
      />
      <select
        className="pos-input w-[4.5rem] shrink-0 !min-h-0 py-0"
        style={{ height: 'var(--pos-control-h)', minHeight: 0 }}
        value={String(paidLimit)}
        onChange={(e) => setPaidLimit(Number(e.target.value))}
        aria-label={t('reports.paidToday')}
      >
        <option value="20">20</option>
        <option value="40">40</option>
        <option value="80">80</option>
        <option value="120">120</option>
      </select>
    </div>
  );

  const paidList =
    paidTickets.length === 0 ? (
      <EmptyState
        compact
        icon={<IconReceipt />}
        title={t(
          hasTables ? 'reports.noPaidToday' : 'reports.noPaidSalesToday',
        )}
      />
    ) : (
      <div className="space-y-3">
        {paidTickets.map((rec: any, idx: number) => (
          <ReceiptCard
            key={`${rec.area}:${rec.tableLabel}:${rec.createdAt}:${idx}`}
            ticket={rec}
            fmtCurrency={fmtCurrency}
            hasTables={hasTables}
            posCurrency={currency}
            eurExchangeRate={eurExchangeRate}
          />
        ))}
      </div>
    );

  const voidedList =
    voidedTickets.length === 0 ? (
      <EmptyState
        compact
        icon={<IconTrash />}
        title={t('reports.nothingVoided')}
      />
    ) : (
      <div className="space-y-3">
        {voidedTickets.map((rec: any, idx: number) => (
          <VoidedReceiptCard
            key={`void-${rec.area}:${rec.tableLabel}:${rec.createdAt}:${idx}`}
            ticket={rec}
            fmtCurrency={fmtCurrency}
            hasTables={hasTables}
          />
        ))}
      </div>
    );

  return (
    <div
      className={`flex h-full min-h-0 w-full flex-col overflow-y-auto overscroll-contain lg:overflow-hidden${
        snap ? '' : ' pos-reveal'
      }`}
    >
      <div className="pos-page-head">
        <h2>{t('reports.title')}</h2>
        {printDaySummaryBtn ? (
          <div className="hidden sm:block">{printDaySummaryBtn}</div>
        ) : null}
      </div>

      {!user && (
        <div className="shrink-0 text-sm text-[color:var(--pos-fg-muted)]">
          {t('reports.loginToView')}
        </div>
      )}

      {user && overview ? (
        <div className="mb-4 shrink-0">
          <div className="pos-section-label mb-2">
            {t('reports.todaySummary')}
          </div>
          <div
            className={`grid gap-2.5 ${hasTables ? 'grid-cols-3' : 'grid-cols-2'}`}
          >
            <TodayMetric
              tone="success"
              icon={<IconCash className="size-3.5" />}
              label={t('reports.revenueTodayNetShort')}
              value={fmtCurrency.format(overview.revenueTodayNet || 0)}
            />
            <TodayMetric
              tone="info"
              icon={<IconChartVat />}
              label={t('reports.vatTodayShort')}
              value={
                overview.fiscalEnabled === false
                  ? t('adminOverview.vatOff')
                  : fmtCurrency.format(overview.revenueTodayVat || 0)
              }
            />
            {hasTables ? (
              <TodayMetric
                tone="warning"
                icon={<IconTicket className="size-3.5" />}
                label={t('reports.openOrdersShort')}
                value={String(overview.openOrders)}
              />
            ) : null}
          </div>
        </div>
      ) : null}

      {printDaySummaryBtn ? (
        <div className="mb-4 shrink-0 sm:hidden">{printDaySummaryBtn}</div>
      ) : null}

      {user ? (
        <>
          {/* Phone: one tab at a time. Desktop: three columns side by side. */}
          <div className="mb-4 shrink-0 lg:hidden">
            <Segmented
              block
              size="sm"
              ariaLabel={t('reports.tickets')}
              value={tab}
              onChange={setTab}
              options={tabOptions}
            />
          </div>

          <section className="flex min-h-0 flex-1 flex-col pb-[max(1rem,env(safe-area-inset-bottom))] lg:pb-0">
            <div className="lg:hidden">
              {tab === 'active' && hasTables ? (
                <TicketPanel
                  error={
                    activeTicketsError
                      ? `${t('reports.activeTicketsError')} ${activeTicketsError}`
                      : null
                  }
                >
                  {activeList}
                </TicketPanel>
              ) : null}
              {tab === 'paid' ? (
                <TicketPanel
                  error={
                    paidTicketsError
                      ? `${t(
                          hasTables
                            ? 'reports.paidTicketsError'
                            : 'reports.paidSalesError',
                        )} ${paidTicketsError}`
                      : null
                  }
                  toolbar={paidToolbar}
                >
                  {paidList}
                </TicketPanel>
              ) : null}
              {tab === 'voided' ? (
                <TicketPanel error={voidedTicketsError}>
                  {voidedList}
                </TicketPanel>
              ) : null}
            </div>

            <div
              className={`hidden lg:grid lg:min-h-0 lg:flex-1 lg:grid-rows-1 lg:items-stretch lg:gap-3 lg:overflow-hidden lg:[&>*]:min-h-0 lg:[&>*]:max-h-full ${
                hasTables ? 'lg:grid-cols-3' : 'lg:grid-cols-2'
              }`}
            >
              {hasTables ? (
                <TicketPanel
                  title={t('reports.activeTickets')}
                  count={activeTickets.length}
                  error={
                    activeTicketsError
                      ? `${t('reports.activeTicketsError')} ${activeTicketsError}`
                      : null
                  }
                >
                  {activeList}
                </TicketPanel>
              ) : null}
              <TicketPanel
                title={t(
                  hasTables ? 'reports.paidToday' : 'reports.paidSalesToday',
                )}
                count={paidTickets.length}
                error={
                  paidTicketsError
                    ? `${t(
                        hasTables
                          ? 'reports.paidTicketsError'
                          : 'reports.paidSalesError',
                      )} ${paidTicketsError}`
                    : null
                }
                toolbar={paidToolbar}
              >
                {paidList}
              </TicketPanel>
              <TicketPanel
                title={t(
                  hasTables
                    ? 'reports.voidedToday'
                    : 'reports.voidedSalesToday',
                )}
                count={voidedTickets.length}
                error={voidedTicketsError}
              >
                {voidedList}
              </TicketPanel>
            </div>
          </section>
        </>
      ) : null}
    </div>
  );
}

function IconChartVat() {
  return (
    <span className="text-2xs font-semibold leading-none tracking-tight">
      %
    </span>
  );
}

/** One of today's figures: the number large, what it is underneath. */
function TodayMetric({
  icon,
  label,
  value,
  tone,
}: {
  icon: ReactNode;
  label: string;
  value: string;
  tone: 'success' | 'info' | 'warning';
}) {
  return (
    <div className="pos-stat-tile min-w-0">
      <span className={`pos-stat-icon pos-stat-icon--${tone}`} aria-hidden>
        {icon}
      </span>
      {/* Sized to fit "916.67 L" in a third of a small phone. */}
      <div className="mt-2.5 truncate text-[clamp(1rem,4.6vw,1.25rem)] font-bold tabular-nums tracking-tight text-[color:var(--pos-fg)] sm:text-2xl">
        {value}
      </div>
      <div className="truncate text-xs font-medium text-[color:var(--pos-fg-muted)]">
        {label}
      </div>
    </div>
  );
}

function TicketPanel({
  title,
  count,
  error,
  toolbar,
  children,
}: {
  title?: string;
  count?: number;
  error?: string | null;
  toolbar?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div
      className={
        title
          ? 'pos-card flex min-h-0 flex-col lg:min-h-0'
          : 'flex min-h-0 flex-col'
      }
    >
      {title ? (
        <div className="mb-2.5 flex shrink-0 items-center justify-between gap-2">
          <div className="text-sm font-semibold tracking-tight text-[color:var(--pos-fg)]">
            {title}
          </div>
          {typeof count === 'number' ? (
            <span className="pos-badge tabular-nums">{count}</span>
          ) : null}
        </div>
      ) : null}
      {error ? (
        <div className="pos-alert mb-2 shrink-0 text-xs">
          <span className="font-semibold">{error}</span>
        </div>
      ) : null}
      {toolbar ? <div className="mb-4 shrink-0">{toolbar}</div> : null}
      <div className="lg:min-h-0 lg:flex-1 lg:overflow-y-auto lg:overscroll-contain lg:pr-1">
        {children}
      </div>
    </div>
  );
}

function TicketNoteLines({
  note,
  hasTables,
}: {
  note: string;
  hasTables: boolean;
}) {
  const { t } = useTranslation();
  const { history, userNote } = describeTicketNote(note);
  const lines = hasTables ? history : [];
  if (lines.length === 0 && !userNote) return null;
  return (
    <div className="mb-2 space-y-0.5 text-md font-light leading-snug">
      {lines.map((line, i) => (
        <div key={`${line}-${i}`}>{line}</div>
      ))}
      {userNote ? (
        <div>
          <span className="font-medium">{t('common.note')}:</span> {userNote}
        </div>
      ) : null}
    </div>
  );
}

function ReceiptCard({
  ticket,
  fmtCurrency,
  hasTables,
  posCurrency,
  eurExchangeRate,
}: {
  ticket: any;
  fmtCurrency: MoneyFormat;
  hasTables: boolean;
  posCurrency?: string;
  eurExchangeRate?: number | null;
}) {
  const { t } = useTranslation();
  const { user } = useSessionStore();
  const [open, setOpen] = useState<boolean>(false);
  const [printing, setPrinting] = useState(false);
  const items = Array.isArray(ticket?.items) ? ticket.items : [];
  const createdAt = ticket?.paidAt || ticket?.createdAt;
  const when = createdAt ? new Date(createdAt) : null;
  const headerRight =
    ticket?.kind === 'PAID'
      ? `${paidMethodLabel(t, ticket?.paymentMethod)}${when ? ` • ${formatDateTimeShort(when)}` : ''}`
      : `${when ? formatDateTimeShort(when) : ''}`;
  const serviceChargeAmount = Number(ticket?.serviceChargeAmount || 0);
  const hasServiceCharge =
    hasTables &&
    Number.isFinite(serviceChargeAmount) &&
    serviceChargeAmount > 0;
  const discountAmount = Number(ticket?.discountAmount || 0);
  const hasDiscount = Number.isFinite(discountAmount) && discountAmount > 0;
  const discountLabel = (() => {
    const dm = String(ticket?.discountType || '').toUpperCase();
    const v = ticket?.discountValue;
    if (dm === 'PERCENT' && Number.isFinite(Number(v))) return `${Number(v)}%`;
    if (dm === 'AMOUNT' && Number.isFinite(Number(v)))
      return fmtCurrency.format(Number(v));
    return null;
  })();
  const serviceLabel = (() => {
    const sm = String(ticket?.serviceChargeMode || '').toUpperCase();
    const v = ticket?.serviceChargeValue;
    if (sm === 'PERCENT' && Number.isFinite(Number(v))) return `${Number(v)}%`;
    return null;
  })();

  const canPrint = Boolean(buildReportPrintPayload(ticket, {}));
  const ticketTotal = Number(ticket?.total || 0);
  const eurTotal =
    ticket?.kind === 'PAID'
      ? convertPosAmount(
          ticketTotal,
          String(posCurrency || 'ALL'),
          eurExchangeRate ?? null,
        ).eur
      : null;

  const onPrint = async () => {
    const payload = buildReportPrintPayload(ticket, {
      userId: user?.id,
      userName: user?.displayName || ticket?.userName,
    });
    if (!payload || printing) return;
    setPrinting(true);
    try {
      const printed = await printTicket(payload);
      if (printed === 'later') {
        toast.warn(t('order.ticketPrintQueued'));
      } else if (printed === 'sent') {
        toast.success(t('reports.ticketPrinted'));
      }
    } catch (e: unknown) {
      reportAppError(e, {
        fallback: t('reports.printTicketFailed'),
        key: `reports.print:${ticket?.area}:${ticket?.tableLabel}`,
      });
    } finally {
      setPrinting(false);
    }
  };

  return (
    <div className="pos-report-card overflow-hidden">
      {/* Where and total on top, who under it, then when and how many
          items: the total no longer shares a corner with the date. */}
      <button
        type="button"
        className="flex w-full flex-col gap-0.5 border-b border-[var(--pos-border)] px-4 py-3.5 text-left"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        <div className="flex w-full items-baseline justify-between gap-3">
          <div className="flex min-w-0 items-baseline gap-2">
            <span className="truncate text-sm font-semibold">
              {receiptLocationTitle(t, hasTables, ticket)}
            </span>
            <span
              className={`shrink-0 rounded-full px-1.5 py-px text-2xs font-semibold ${
                ticket?.kind === 'PAID'
                  ? 'bg-success-soft text-success'
                  : 'bg-warning-soft text-warning'
              }`}
            >
              {ticket?.kind === 'PAID' ? t('common.paid') : t('common.active')}
            </span>
          </div>
          <span className="shrink-0 text-base font-bold tabular-nums text-[color:var(--pos-fg)]">
            {fmtCurrency.format(Number(ticket?.total || 0))}
          </span>
        </div>
        <div className="truncate text-xs text-[color:var(--pos-fg-muted)]">
          {receiptStaffLine(t, hasTables, ticket?.userName)}
          {hasTables && ticket?.covers != null
            ? ` • ${t('common.covers')}: ${ticket.covers}`
            : ''}
        </div>
        <div className="flex w-full items-center justify-between gap-3 text-xs text-[color:var(--pos-fg-muted)]">
          <span className="min-w-0 truncate tabular-nums">
            {[
              headerRight,
              items.length > 0
                ? t('order.categoryItems', { count: items.length })
                : null,
            ]
              .filter(Boolean)
              .join(' · ')}
          </span>
          {open ? (
            <IconChevronUp className="size-4 shrink-0" />
          ) : (
            <IconChevronDown className="size-4 shrink-0" />
          )}
        </div>
      </button>

      {open && (
        <div className="px-4 py-3 font-mono">
          {ticket?.note ? (
            <TicketNoteLines note={String(ticket.note)} hasTables={hasTables} />
          ) : null}

          <div className="border-t border-[var(--pos-border)] pt-2">
            {items.length === 0 ? (
              <div className="text-xs text-[color:var(--pos-fg-muted)]">
                {t('common.noItems')}
              </div>
            ) : (
              <div className="space-y-1">
                {items.map((it: any, idx: number) => {
                  const qty = Number(it?.qty || 1);
                  const name = String(it?.name || t('common.item'));
                  const unit = Number(it?.unitPrice || 0);
                  const line = unit * qty;
                  return (
                    <div
                      key={idx}
                      className="flex items-start justify-between gap-3 text-xs"
                    >
                      <div className="flex-1">
                        <div className="flex items-baseline gap-2">
                          <div className="font-semibold">{qty}x</div>
                          <div className="break-words">{name}</div>
                        </div>
                        <div className="text-2xs text-[color:var(--pos-fg-muted)]">
                          {fmtCurrency.format(unit)} {t('common.each')}
                        </div>
                      </div>
                      <div className="whitespace-nowrap">
                        {fmtCurrency.format(line)}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          <div className="mt-2 space-y-1 border-t border-[var(--pos-border)] pt-2 text-xs">
            {/* In the order of the paper receipt: service and discount take
                the dishes to what the guest paid, and Subtotal + VAT is
                that amount. */}
            {hasServiceCharge && (
              <div className="flex justify-between">
                <span className="text-[color:var(--pos-fg-muted)]">
                  {t('common.serviceCharge')}
                  {serviceLabel ? ` (${serviceLabel})` : ''}
                </span>
                <span className="font-semibold">
                  {fmtCurrency.format(serviceChargeAmount)}
                </span>
              </div>
            )}
            {hasDiscount && (
              <div className="flex justify-between">
                <span className="text-[color:var(--pos-fg-muted)]">
                  {t('common.discount')}
                  {discountLabel ? ` (${discountLabel})` : ''}
                </span>
                <span className="font-semibold">
                  -{fmtCurrency.format(discountAmount)}
                </span>
              </div>
            )}
            <div className="flex justify-between">
              <span className="text-[color:var(--pos-fg-muted)]">
                {t('common.subtotal')}
              </span>
              <span className="font-semibold">
                {fmtCurrency.format(Number(ticket?.subtotal || 0))}
              </span>
            </div>
            {ticket?.vatEnabled === false ? (
              <div className="flex justify-between">
                <span className="text-[color:var(--pos-fg-muted)]">
                  {t('common.vat')}
                </span>
                <span className="opacity-70">{t('common.vatDisabled')}</span>
              </div>
            ) : (
              <div className="flex justify-between">
                <span className="text-[color:var(--pos-fg-muted)]">
                  {t('common.vat')}
                </span>
                <span className="font-semibold">
                  {fmtCurrency.format(Number(ticket?.vat || 0))}
                </span>
              </div>
            )}
            <div className="flex justify-between text-sm">
              <span className="font-semibold">
                {hasDiscount
                  ? t('reports.totalAfterDiscountReceipt')
                  : t('common.total')}
              </span>
              <span className="font-semibold">
                {fmtCurrency.format(Number(ticket?.total || 0))}
              </span>
            </div>
            {eurTotal != null ? (
              <div className="flex justify-between text-sm">
                <span className="text-[color:var(--pos-fg-muted)]">EUR</span>
                <span className="font-semibold tabular-nums">
                  {formatEur(eurTotal)}
                </span>
              </div>
            ) : null}
          </div>

          {reportTicketShowsFiscal(ticket) ? (
            <ReceiptFiscalBlock ticket={ticket} />
          ) : null}
        </div>
      )}

      {open ? (
        <div className="border-t border-[var(--pos-border)] p-2">
          <button
            type="button"
            className="pos-btn-primary flex w-full items-center justify-center gap-2 py-3 text-sm font-semibold"
            disabled={printing || !canPrint}
            onClick={(e) => {
              e.stopPropagation();
              void onPrint();
            }}
          >
            <IconPrinter className="size-4" />
            {printing ? t('reports.printingTicket') : t('order.printTicket')}
          </button>
        </div>
      ) : null}
    </div>
  );
}

function ReceiptFiscalBlock({ ticket }: { ticket: any }) {
  const { t } = useTranslation();
  const pending = isFiscalPending(ticket);
  const registered = isFiscalRegistered(ticket);
  const nslf = String(ticket?.fiscalNslf || '').trim();
  const nivf = String(ticket?.fiscalNivf || '').trim();
  const eic = String(ticket?.fiscalEic || '').trim();
  const verifyUrl = reportTicketVerifyUrl(ticket);
  const hasCodes = Boolean(nslf || nivf || eic);

  return (
    <div className="mt-2 space-y-2 border-t border-[var(--pos-border)] pt-2 text-xs">
      {pending ? (
        <div className="space-y-1">
          <div className="text-center text-sm font-semibold text-warning">
            {t('reports.fiscalPendingTitle')}
          </div>
          <p className="text-center text-2xs leading-snug text-[color:var(--pos-fg-muted)]">
            {t('reports.fiscalPendingBody')}
          </p>
          {ticket?.fiscalWarning ? (
            <p className="break-all text-2xs text-[color:var(--pos-fg-muted)]">
              {String(ticket.fiscalWarning)}
            </p>
          ) : null}
        </div>
      ) : registered || hasCodes ? (
        <div className="text-center text-sm font-semibold tracking-wide">
          {t('reports.fiscalRegistered')}
        </div>
      ) : null}

      {hasCodes ? (
        <div className="space-y-1 break-all font-mono text-2xs leading-snug text-[color:var(--pos-fg)]">
          {nivf ? (
            <div>
              {t('fiscal.salesNivf')}: {nivf}
            </div>
          ) : null}
          {nslf ? (
            <div>
              {t('fiscal.salesNslf')}: {nslf}
            </div>
          ) : null}
          {eic ? (
            <div>
              {t('fiscal.salesEic')}: {eic}
            </div>
          ) : null}
        </div>
      ) : null}

      {verifyUrl ? (
        <>
          <p className="break-all font-mono text-2xs leading-snug text-[color:var(--pos-fg-muted)]">
            {verifyUrl}
          </p>
          <FiscalVerifyQr
            value={verifyUrl}
            caption={t('fiscal.salesVerifyQr')}
            openLabel={t('fiscal.salesOpenOfficial')}
          />
        </>
      ) : hasCodes || registered ? (
        <p className="text-2xs leading-snug text-[color:var(--pos-fg-muted)]">
          {t('fiscal.salesVerifyNeedsNipt')}
        </p>
      ) : null}
    </div>
  );
}

function VoidedReceiptCard({
  ticket,
  fmtCurrency,
  hasTables,
}: {
  ticket: any;
  fmtCurrency: MoneyFormat;
  hasTables: boolean;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState<boolean>(false);
  const items = Array.isArray(ticket?.items) ? ticket.items : [];
  const voidCount = Number(ticket?.voidedCount || items.length || 0);
  const when = ticket?.createdAt ? new Date(ticket.createdAt) : null;
  const isFullVoid = ticket?.kind === 'VOIDED_TICKET';

  return (
    <div className="pos-alert overflow-hidden !p-0">
      <button
        type="button"
        className="flex w-full items-start justify-between gap-3 border-b border-[var(--pos-border)] px-4 py-3.5 text-left"
        onClick={() => setOpen((v) => !v)}
      >
        <div className="min-w-0">
          <div className="flex min-w-0 flex-wrap items-center gap-2 text-sm font-semibold">
            {receiptLocationTitle(t, hasTables, ticket)}
            <span
              className={`rounded-md px-2 py-0.5 text-xs font-medium ${isFullVoid ? 'bg-danger-soft text-danger' : 'bg-warning-soft text-warning'}`}
            >
              {isFullVoid
                ? t('common.fullyVoided')
                : voidCount === 1
                  ? t('reports.voidedOneItem', { count: voidCount })
                  : t('reports.voidedManyItems', { count: voidCount })}
            </span>
          </div>
          <div className="text-xs text-[color:var(--pos-fg-muted)]">
            {receiptStaffLine(t, hasTables, ticket?.userName)}
            {hasTables && ticket?.covers != null ? (
              <span className="whitespace-nowrap">
                {` • ${t('common.covers')}: ${ticket.covers}`}
              </span>
            ) : null}
          </div>
          {!open ? (
            <div className="mt-1 text-sm font-semibold tabular-nums text-danger">
              {fmtCurrency.format(Number(ticket?.subtotal || 0))}
            </div>
          ) : null}
        </div>
        <div className="max-w-[42%] shrink-0 text-right text-xs leading-snug text-[color:var(--pos-fg-muted)] sm:max-w-none sm:whitespace-nowrap">
          {when ? formatDateTimeShort(when) : ''}
          <div className="mt-1 flex justify-end text-[color:var(--pos-fg-muted)] sm:hidden">
            {open ? (
              <IconChevronUp className="size-4" />
            ) : (
              <IconChevronDown className="size-4" />
            )}
          </div>
        </div>
      </button>

      {open && (
        <div className="px-4 py-3 font-mono">
          {ticket?.note ? (
            <TicketNoteLines note={String(ticket.note)} hasTables={hasTables} />
          ) : null}

          <div className="border-t border-[var(--pos-border)] pt-2">
            {items.length === 0 ? (
              <div className="text-xs text-[color:var(--pos-fg-muted)]">
                {t('common.noItems')}
              </div>
            ) : (
              <div className="space-y-1">
                {items.map((it: any, idx: number) => {
                  const qty = Number(it?.qty || 1);
                  const name = String(it?.name || t('common.item'));
                  const unit = Number(it?.unitPrice || 0);
                  const line = unit * qty;
                  return (
                    <div
                      key={idx}
                      className="flex items-start justify-between gap-3 text-xs"
                    >
                      <div className="flex-1">
                        <div className="flex items-baseline gap-2">
                          <div className="font-semibold line-through opacity-70">
                            {qty}x
                          </div>
                          <div className="break-words line-through opacity-70">
                            {name}
                          </div>
                        </div>
                        <div className="text-2xs text-[color:var(--pos-fg-muted)]">
                          {fmtCurrency.format(unit)} {t('common.each')}
                        </div>
                      </div>
                      <div className="whitespace-nowrap line-through opacity-70">
                        {fmtCurrency.format(line)}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          <div className="mt-2 border-t border-[var(--pos-border)] pt-2 text-xs">
            <div className="flex justify-between">
              <span className="text-[color:var(--pos-fg-muted)]">
                {t('common.voidedTotal')}
              </span>
              <span className="font-semibold text-danger">
                {fmtCurrency.format(Number(ticket?.subtotal || 0))}
              </span>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
