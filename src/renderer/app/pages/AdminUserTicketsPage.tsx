import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useParams, useSearchParams, Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { describeTicketNote } from '@shared/utils/transferNote';
import { formatSaleLocation } from '@shared/editionCapabilities';
import type { FiscalSaleDTO } from '@shared/ipc';
import {
  Badge,
  Button,
  EmptyState,
  IconButton,
  Input,
  Modal,
  Segmented,
  Table,
  TableFrame,
  Td,
  Th,
  cn,
} from '../../components/ui';
import type { Tone } from '../../components/ui';
import {
  IconArrowLeft,
  IconChevronLeft,
  IconChevronRight,
  IconGrid,
  IconList,
  IconMoreVertical,
  IconTicket,
} from '../../components/icons';
import { useLicenseCapabilities } from '../../stores/licenseCapabilities';
import { TicketSalePanel } from '../components/TicketSalePanel';
import { PageSpinner } from '../../components/PageSpinner';
import { addDays } from '../../utils/calendarMath';
import { reportAppError } from '../../utils/reportAppError';
import { isVatEnabledFromSettings } from '@shared/vatFromFiscal';
import { formatDateTimeShort } from '@shared/dateText';

type TicketStatus = 'PAID' | 'VOIDED' | 'ACTIVE' | 'TRANSFERRED';

type TransferInfo = {
  kind: 'MOVED' | 'OWNER';
  fromUserId: number | null;
  fromUserName: string | null;
  fromArea: string | null;
  fromLabel: string | null;
  toUserId: number | null;
  toUserName: string | null;
  byUserId: number | null;
  byUserName: string | null;
};

type Ticket = {
  id: number;
  area: string;
  tableLabel: string;
  covers: number | null;
  createdAt: string;
  items: {
    name: string;
    qty: number;
    unitPrice: number;
    vatRate?: number;
    note?: string;
    voided?: boolean;
  }[];
  note?: string | null;
  subtotal: number;
  vat: number;
  status?: TicketStatus;
  transfer?: TransferInfo | null;
  sale?: FiscalSaleDTO | null;
};

function ticketHasTransfer(t: Pick<Ticket, 'transfer' | 'note'>): boolean {
  return Boolean(t.transfer) || /\[TRANSFER/i.test(String(t.note || ''));
}

/** Compact chip matching {@link StatusBadge}; details live in the tooltip. */
function TransferredChip({
  transfer,
  note,
}: {
  transfer?: TransferInfo | null;
  note?: string | null;
}) {
  const { t } = useTranslation();
  if (!ticketHasTransfer({ transfer, note })) return null;

  const fromName = transfer?.fromUserName?.trim() || '';
  const fromTable =
    transfer?.fromArea && transfer?.fromLabel
      ? `${transfer.fromArea} ${transfer.fromLabel}`
      : [transfer?.fromArea, transfer?.fromLabel]
          .filter(Boolean)
          .join(' ')
          .trim();

  const tooltipParts: string[] = [];
  const history = describeTicketNote(note).history;
  if (history.length) {
    tooltipParts.push(...history);
  } else if (transfer) {
    if (fromName || fromTable) {
      tooltipParts.push(
        fromName
          ? fromTable
            ? t('tickets.transferFromNamedAt', {
                name: fromName,
                table: fromTable,
              })
            : t('tickets.transferFromNamed', { name: fromName })
          : t('tickets.transferFromPlace', { table: fromTable }),
      );
    }
    if (transfer.kind === 'MOVED') tooltipParts.push(t('tickets.tableMoved'));
    else tooltipParts.push(t('tickets.ownerChanged'));
    if (transfer.byUserName)
      tooltipParts.push(t('tickets.transferBy', { name: transfer.byUserName }));
    if (transfer.toUserName?.trim())
      tooltipParts.push(
        t('tickets.transferTo', { name: transfer.toUserName.trim() }),
      );
  } else {
    const line =
      String(note || '')
        .split('\n')
        .find((l) => /\[\s*TRANSFER\s*\]/i.test(l)) || String(note || '');
    tooltipParts.push(line.trim().slice(0, 300));
  }

  const title =
    tooltipParts.filter(Boolean).join(' • ') || t('tickets.transferredInShort');

  return (
    <span title={title}>
      <Badge tone="info">{t('userTickets.status.TRANSFERRED')}</Badge>
    </span>
  );
}

const STATUS_TONE: Record<TicketStatus, Tone> = {
  PAID: 'accent',
  ACTIVE: 'warn',
  VOIDED: 'danger',
  TRANSFERRED: 'info',
};

function StatusBadge({ status }: { status?: TicketStatus }) {
  const { t } = useTranslation();
  const s: TicketStatus = status || 'PAID';
  const label = t(
    s === 'TRANSFERRED'
      ? 'userTickets.status.TRANSFERRED_OUT'
      : `userTickets.status.${s}`,
  );
  const tooltip =
    s === 'TRANSFERRED'
      ? t('userTickets.transferredTooltip')
      : t('userTickets.statusTooltip', { status: label });
  return (
    <span title={tooltip}>
      <Badge tone={STATUS_TONE[s]} dot>
        {label}
      </Badge>
    </span>
  );
}

type Preferences = {
  vatEnabled: boolean;
  serviceCharge: {
    enabled: boolean;
    mode: 'PERCENT' | 'AMOUNT';
    value: number;
  };
};

function toDateKey(d: Date): string {
  return (
    d.getFullYear() +
    '-' +
    String(d.getMonth() + 1).padStart(2, '0') +
    '-' +
    String(d.getDate()).padStart(2, '0')
  );
}

function parseViewDate(startIso: string | undefined): Date {
  if (!startIso) return new Date();
  const d = new Date(startIso);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate());
}

function dayRangeIso(date: Date): { startIso: string; endIso: string } {
  const start = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  const end = new Date(
    date.getFullYear(),
    date.getMonth(),
    date.getDate(),
    23,
    59,
    59,
    999,
  );
  const now = new Date();
  return {
    startIso: start.toISOString(),
    endIso: end > now ? now.toISOString() : end.toISOString(),
  };
}

function computeServiceCharge(
  baseTotal: number,
  prefs: Preferences | null,
): number {
  if (!prefs?.serviceCharge?.enabled || baseTotal <= 0) return 0;
  const v = Number(prefs.serviceCharge.value || 0);
  if (!Number.isFinite(v) || v <= 0) return 0;
  if (prefs.serviceCharge.mode === 'PERCENT') return (baseTotal * v) / 100;
  return v;
}

/** Settled receipt total when this ticket is matched to an Order. */
function settledSaleTotal(
  ticket: Pick<Ticket, 'status' | 'sale'>,
): number | null {
  if ((ticket.status || 'PAID') !== 'PAID' || !ticket.sale) return null;
  // Zero is an amount too: a bill on the house.
  const n = Number(ticket.sale.total);
  return Number.isFinite(n) ? n : null;
}

function TicketTotalsRow({
  ticket,
  prefs,
  computeServiceCharge,
  layout = 'stack',
}: {
  ticket: Ticket;
  prefs: Preferences | null;
  computeServiceCharge: (base: number, p: Preferences | null) => number;
  layout?: 'stack' | 'inline';
}) {
  const { t } = useTranslation();
  const settled = settledSaleTotal(ticket);
  // Line prices are tax-inclusive: net + VAT is the goods, or what the
  // guest paid once the bill is settled.
  const goods = Number(ticket.subtotal || 0) + Number(ticket.vat || 0);
  // A settled bill lists what was charged on it. One still open gets the
  // service charge today's settings would add.
  const service =
    settled != null
      ? Number(ticket.sale?.serviceChargeAmount) || 0
      : computeServiceCharge(goods, prefs);
  const discount =
    settled != null ? Number(ticket.sale?.discountAmount) || 0 : 0;
  const total = settled ?? goods + service;
  // In the order of the receipt.
  const rows: { label: string; value: string | null }[] = [
    ...(service > 0
      ? [{ label: t('common.serviceCharge'), value: fmtInt(service) }]
      : []),
    ...(discount > 0
      ? [{ label: t('common.discount'), value: `-${fmtInt(discount)}` }]
      : []),
    {
      label: t('userTickets.vat'),
      value: prefs?.vatEnabled === true ? fmtInt(ticket.vat) : null,
    },
  ];
  const amount = (value: string | null) =>
    value == null ? (
      <span className="text-gray-500">{t('userTickets.disabled')}</span>
    ) : (
      <span className="tabular text-gray-200">{value}</span>
    );
  if (layout === 'inline') {
    return (
      <div className="mt-3 flex flex-wrap items-center justify-end gap-x-5 gap-y-1 text-xs text-gray-400">
        {rows.map((row) => (
          <div key={row.label}>
            {row.label} {amount(row.value)}
          </div>
        ))}
        <div className="text-base">
          {t('userTickets.total')}{' '}
          <span className="tabular font-semibold text-gray-50">
            {fmtInt(total)}
          </span>
        </div>
      </div>
    );
  }
  return (
    <div className="mt-3 space-y-1 border-t border-white/7 pt-3 text-xs">
      {rows.map((row) => (
        <div key={row.label} className="flex justify-between text-gray-400">
          <span>{row.label}</span>
          {amount(row.value)}
        </div>
      ))}
      <div className="flex items-baseline justify-between pt-0.5 text-base font-semibold text-gray-50">
        <span>{t('userTickets.total')}</span>
        <span className="tabular">{fmtInt(total)}</span>
      </div>
    </div>
  );
}

function fmtInt(n: number): string {
  const v = Number(n || 0);
  if (!Number.isFinite(v)) return '—';
  return v.toFixed(0).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

function TicketCard({
  ticket,
  prefs,
  computeServiceCharge,
  mode,
  onSaleCorrected,
  autoOpen,
}: {
  ticket: Ticket;
  prefs: Preferences | null;
  computeServiceCharge: (base: number, p: Preferences | null) => number;
  mode: 'list' | 'grid';
  onSaleCorrected?: () => void;
  autoOpen?: boolean;
}) {
  const { t } = useTranslation();
  const hasTables = useLicenseCapabilities((s) => s.hasTables);
  const [moreOpen, setMoreOpen] = useState(Boolean(autoOpen));
  const [voidOpen, setVoidOpen] = useState(false);
  // Shops: an unfiscalized paid sale (e.g. printed by mistake) can be voided
  // straight from the list. Fiscalized sales go through "Reverse this sale".
  const canShopVoid =
    !hasTables &&
    ((ticket.status as TicketStatus) || 'PAID') === 'PAID' &&
    Boolean(ticket.sale) &&
    String(ticket.sale?.status || '').toUpperCase() !== 'VOID' &&
    !ticket.sale?.fiscalNivf &&
    !ticket.sale?.fiscalNslf &&
    !ticket.sale?.fiscalPending &&
    Boolean(window.api.admin.correctSale);
  const liveItems = ticket.items.filter((it) => !it.voided);
  const voidedItems = ticket.items.filter((it) => it.voided);
  const visibleLive = mode === 'grid' ? liveItems.slice(0, 8) : liveItems;
  const hiddenLive = Math.max(0, liveItems.length - visibleLive.length);
  const table = formatSaleLocation({
    diningFloor: hasTables,
    area: ticket.area,
    tableLabel: ticket.tableLabel,
  });

  return (
    <article
      id={autoOpen ? `ticket-${ticket.id}` : undefined}
      className={cn(
        // Skips layout for cards off screen: a busy day has hundreds.
        'pos-lazy-card py-4',
        mode === 'grid' && 'md:pr-6',
        autoOpen && 'ring-1 ring-inset ring-info/70',
      )}
    >
      <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <div className="text-sm font-semibold tracking-tight text-gray-50">
              {table ||
                t(hasTables ? 'userTickets.tableUnknown' : 'userTickets.sale')}
            </div>
            <StatusBadge status={ticket.status} />
            {hasTables ? (
              <TransferredChip transfer={ticket.transfer} note={ticket.note} />
            ) : null}
          </div>
          <div className="mt-1 text-xs text-gray-400">
            <span className="tabular">
              {formatDateTimeShort(ticket.createdAt)}
            </span>
            {hasTables ? (
              <>
                {` · ${t('common.covers')}: `}
                <span className="tabular">{ticket.covers ?? '—'}</span>
              </>
            ) : null}
          </div>
        </div>
        <div className="flex shrink-0 items-start gap-1 sm:justify-end">
          {canShopVoid ? (
            <Button
              variant="danger"
              size="sm"
              onClick={() => {
                setVoidOpen(true);
                setMoreOpen(true);
              }}
            >
              {t('fiscal.shopVoidShort')}
            </Button>
          ) : null}
          <IconButton
            icon={<IconMoreVertical />}
            label={t('common.viewMore')}
            onClick={() => {
              setVoidOpen(false);
              setMoreOpen(true);
            }}
          />
        </div>
      </div>

      {(() => {
        const { history, userNote } = describeTicketNote(ticket.note);
        const showHistory = hasTables;
        if ((showHistory ? !history.length : true) && !userNote) return null;
        return (
          <div className="pos-well mt-3 space-y-1 px-3 py-2 text-md font-light leading-snug text-gray-400">
            {showHistory
              ? history.map((line, i) => <div key={`${line}-${i}`}>{line}</div>)
              : null}
            {userNote ? (
              <div className="font-light text-gray-300">
                {t('common.note')}: {userNote}
              </div>
            ) : null}
          </div>
        );
      })()}

      <div className="mt-3 space-y-2">
        {visibleLive.length === 0 ? (
          <EmptyState
            compact
            icon={<IconTicket />}
            title={
              hasTables
                ? t('userTickets.noActiveItems')
                : t('userTickets.noSaleItems')
            }
          />
        ) : (
          <TableFrame className="rounded-none border-0">
            <Table>
              <thead>
                <tr>
                  <Th>{t('userTickets.colItem')}</Th>
                  <Th numeric>{t('userTickets.colQty')}</Th>
                  <Th numeric>{t('userTickets.colAmount')}</Th>
                </tr>
              </thead>
              <tbody>
                {visibleLive.map((it, i) => (
                  <tr key={`${it.name}-${i}`}>
                    <Td>
                      <div className="min-w-0">
                        <div className="truncate font-medium text-gray-100">
                          {it.name}
                        </div>
                        {it.note ? (
                          <div className="mt-0.5 text-md font-light leading-snug text-gray-400">
                            {it.note}
                          </div>
                        ) : null}
                      </div>
                    </Td>
                    <Td numeric className="tabular">
                      {it.qty}
                    </Td>
                    <Td numeric className="tabular">
                      {fmtInt(it.unitPrice * it.qty)}
                    </Td>
                  </tr>
                ))}
              </tbody>
            </Table>
          </TableFrame>
        )}
        {hiddenLive > 0 && (
          <div className="tabular text-xs text-gray-400">
            {t('userTickets.moreItems', { count: hiddenLive })}
          </div>
        )}
        {voidedItems.length > 0 && (
          <details className="border-t border-white/[0.06] pt-2">
            <summary className="cursor-pointer text-xs font-medium text-danger">
              {t('userTickets.voidedItems', { count: voidedItems.length })}
            </summary>
            <div className="mt-2 space-y-1">
              {voidedItems.map((it, i) => (
                <div
                  key={`${it.name}-${i}`}
                  className="flex justify-between gap-3 text-xs text-danger/80 line-through"
                >
                  <span className="truncate">
                    {it.name} ×{it.qty}
                  </span>
                  <span className="tabular shrink-0">
                    {fmtInt(it.unitPrice * it.qty)}
                  </span>
                </div>
              ))}
            </div>
          </details>
        )}
      </div>

      <TicketTotalsRow
        ticket={ticket}
        prefs={prefs}
        computeServiceCharge={computeServiceCharge}
        layout={mode === 'list' ? 'inline' : 'stack'}
      />

      <Modal
        open={moreOpen}
        onClose={() => setMoreOpen(false)}
        title={
          table ||
          t(hasTables ? 'userTickets.tableUnknown' : 'userTickets.sale')
        }
        description={
          canShopVoid ? t('fiscal.shopVoidAction') : t('fiscal.salesTitle')
        }
        size="lg"
      >
        {ticket.sale ? (
          <TicketSalePanel
            sale={ticket.sale}
            startVoid={voidOpen}
            onCorrected={() => {
              setMoreOpen(false);
              onSaleCorrected?.();
            }}
          />
        ) : (
          <p className="text-ui leading-relaxed text-gray-400">
            {((ticket.status as TicketStatus) || 'PAID') === 'ACTIVE'
              ? t('fiscal.salesOpenHelp')
              : t('fiscal.salesNoOrder')}
          </p>
        )}
      </Modal>
    </article>
  );
}

const STATUS_FILTERS = [
  'ALL',
  'PAID',
  'ACTIVE',
  'VOIDED',
  'TRANSFERRED',
] as const;

/** Translation keys for the status filter. */
const STATUS_FILTER_LABEL: Record<(typeof STATUS_FILTERS)[number], string> = {
  ALL: 'userTickets.filter.ALL',
  PAID: 'userTickets.status.PAID',
  ACTIVE: 'userTickets.status.ACTIVE',
  VOIDED: 'userTickets.status.VOIDED',
  TRANSFERRED: 'userTickets.status.TRANSFERRED',
};

export default function AdminUserTicketsPage() {
  const { t } = useTranslation();
  const hasTables = useLicenseCapabilities((s) => s.hasTables);
  const { userId } = useParams();
  const [params, setParams] = useSearchParams();
  const wantsAllDays = params.get('all') === '1';
  const startParam = params.get('start') || undefined;
  const endParam = params.get('end') || undefined;
  // Until the URL is filled with today's range, still query today (not all days).
  const defaultDay = dayRangeIso(new Date());
  const start = wantsAllDays ? undefined : startParam || defaultDay.startIso;
  const end = wantsAllDays ? undefined : endParam || defaultDay.endIso;
  const allDays = wantsAllDays;
  const name = params.get('name') || '';
  const tableFilter = params.get('table') || '';
  const areaFilter = params.get('area') || '';
  const openTicketId = Number(params.get('ticket') || 0);
  const shouldOpen = params.get('open') === '1';
  const [tickets, setTickets] = useState<Ticket[]>([]);
  const [loading, setLoading] = useState(true);
  const [prefs, setPrefs] = useState<Preferences | null>(null);
  const [view, setView] = useState<'list' | 'grid4'>('list');
  const [statusFilter, setStatusFilter] = useState<TicketStatus | 'ALL'>(
    (STATUS_FILTERS as readonly string[]).includes(
      String(params.get('status') || 'ALL').toUpperCase(),
    )
      ? (String(params.get('status') || 'ALL').toUpperCase() as
          | TicketStatus
          | 'ALL')
      : 'ALL',
  );

  // Persist today's range in the URL so the date control shows today by default.
  useEffect(() => {
    if (wantsAllDays || startParam) return;
    const next = new URLSearchParams(params);
    next.set('start', defaultDay.startIso);
    next.set('end', defaultDay.endIso);
    next.delete('all');
    setParams(next, { replace: true });
  }, [
    wantsAllDays,
    startParam,
    defaultDay.startIso,
    defaultDay.endIso,
    params,
    setParams,
  ]);

  // Only the newest request may fill the list: a slow answer for the dates
  // chosen before would show its tickets under these.
  const refreshGen = useRef(0);
  const refreshTickets = useCallback(
    async (opts?: { silent?: boolean }) => {
      const gen = ++refreshGen.current;
      if (!userId) {
        setTickets([]);
        setLoading(false);
        return;
      }
      if (!opts?.silent) setLoading(true);
      try {
        const data = await window.api.admin.listTicketsByUser(Number(userId), {
          startIso: start,
          endIso: end,
        });
        if (gen !== refreshGen.current) return;
        setTickets(Array.isArray(data) ? (data as Ticket[]) : []);
      } catch (e) {
        if (gen !== refreshGen.current) return;
        if (!opts?.silent) setTickets([]);
        reportAppError(e, {
          fallback: t('common.actionFailed'),
          key: 'adminUserTickets.load',
        });
      } finally {
        if (gen === refreshGen.current) setLoading(false);
      }
    },
    [userId, start, end, t],
  );

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const s: any = await window.api.settings.get().catch(() => null);
        if (cancelled) return;
        const sc = s?.preferences?.serviceCharge || {};
        setPrefs({
          vatEnabled: isVatEnabledFromSettings(s),
          serviceCharge: {
            enabled: Boolean(sc.enabled),
            mode:
              String(sc.mode || 'PERCENT').toUpperCase() === 'AMOUNT'
                ? 'AMOUNT'
                : 'PERCENT',
            value: Number(sc.value ?? 10),
          },
        });
      } catch {
        if (!cancelled) setPrefs(null);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const viewDate = parseViewDate(start);
  const today = new Date();
  const isToday = !allDays && viewDate.toDateString() === today.toDateString();

  function goToDate(d: Date) {
    const { startIso, endIso } = dayRangeIso(d);
    const next = new URLSearchParams(params);
    next.set('start', startIso);
    next.set('end', endIso);
    next.delete('all');
    setParams(next);
  }

  function showAllDays() {
    const next = new URLSearchParams(params);
    next.delete('start');
    next.delete('end');
    next.set('all', '1');
    setParams(next);
  }

  useEffect(() => {
    void refreshTickets();
  }, [refreshTickets]);

  const totals = useMemo(() => {
    const vatEnabled = prefs?.vatEnabled === true;
    let subtotal = 0;
    let vat = 0;
    let serviceCharge = 0;
    let grand = 0;
    let transfers = 0;
    const counts: Record<TicketStatus, number> = {
      PAID: 0,
      ACTIVE: 0,
      VOIDED: 0,
      TRANSFERRED: 0,
    };
    for (const t of tickets) {
      const s: TicketStatus = (t.status as TicketStatus) || 'PAID';
      counts[s] += 1;
      // Period money is paid sittings only. ACTIVE (open/abandoned) and
      // VOIDED must not inflate the grand total; TRANSFERRED snapshots are
      // already counted on the destination row.
      if (s === 'PAID') {
        subtotal += t.subtotal;
        vat += Number(t.vat || 0);
        const goods = t.subtotal + Number(t.vat || 0);
        const settled = settledSaleTotal(t);
        if (settled != null) {
          grand += settled;
        } else {
          const sc = computeServiceCharge(goods, prefs);
          serviceCharge += sc;
          grand += goods + sc;
        }
      }
      if (ticketHasTransfer(t)) transfers += 1;
    }
    return {
      subtotal,
      vat,
      serviceCharge,
      grand,
      counts,
      transfers,
      vatEnabled,
    };
  }, [tickets, prefs]);

  const filteredTickets = useMemo(() => {
    return tickets.filter((t) => {
      const status = (t.status as TicketStatus) || 'PAID';
      if (statusFilter !== 'ALL' && status !== statusFilter) {
        return false;
      }
      // Shops: voided sales leave the normal list. They stay under the
      // "Voided" filter for the audit trail.
      if (!hasTables && statusFilter === 'ALL' && status === 'VOIDED') {
        return false;
      }
      if (tableFilter && t.tableLabel !== tableFilter) return false;
      if (areaFilter && t.area !== areaFilter) return false;
      return true;
    });
  }, [statusFilter, tickets, tableFilter, areaFilter, hasTables]);

  useEffect(() => {
    if (!shouldOpen || !openTicketId || loading) return;
    const id = window.setTimeout(() => {
      document.getElementById(`ticket-${openTicketId}`)?.scrollIntoView({
        block: 'center',
        behavior: 'smooth',
      });
    }, 50);
    return () => window.clearTimeout(id);
  }, [shouldOpen, openTicketId, loading, filteredTickets.length]);

  function clearTrace() {
    const next = new URLSearchParams(params);
    next.delete('table');
    next.delete('area');
    next.delete('ticket');
    next.delete('open');
    next.delete('status');
    next.delete('sale');
    setParams(next);
    setStatusFilter('ALL');
  }

  return (
    <div className="mx-auto w-full max-w-[1400px] space-y-4 sm:space-y-5">
      <div className="flex items-center justify-between gap-3">
        <Link
          to="/admin/tickets"
          className="pos-icon-btn -ml-2 shrink-0"
          aria-label={t('common.back')}
          title={t('common.back')}
        >
          <IconArrowLeft />
        </Link>
        <h1 className="min-w-0 truncate text-right text-lg font-semibold leading-tight tracking-tight text-gray-50">
          {name
            ? t(
                hasTables
                  ? 'userTickets.titleNamedTickets'
                  : 'userTickets.titleNamedSales',
                { name },
              )
            : t(
                hasTables
                  ? 'userTickets.titleTickets'
                  : 'userTickets.titleSales',
              )}
        </h1>
      </div>

      {tableFilter || areaFilter ? (
        <div className="flex flex-wrap items-center justify-between gap-2 text-ui text-gray-400">
          <span>
            {t('inbox.showingTable', {
              table: [areaFilter, tableFilter].filter(Boolean).join(' '),
            })}
          </span>
          <button
            type="button"
            className="font-medium text-info hover:text-info"
            onClick={clearTrace}
          >
            {t('inbox.showAllTickets')}
          </button>
        </div>
      ) : null}

      <div className="border-y border-white/[0.06]">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 py-3">
          <div className="flex items-center gap-2">
            <IconButton
              label={t('reservations.previousDay')}
              icon={<IconChevronLeft />}
              onClick={() =>
                goToDate(allDays ? addDays(today, -1) : addDays(viewDate, -1))
              }
            />
            <Input
              type="date"
              value={allDays ? '' : toDateKey(viewDate)}
              onChange={(e) => {
                const v = e.target.value;
                if (v) {
                  const [y, m, d] = v.split('-').map(Number);
                  goToDate(new Date(y, m - 1, d));
                }
              }}
              className="w-[150px] cursor-pointer"
              title={t('reservations.changeDate')}
            />
            <IconButton
              label={t('reservations.nextDay')}
              icon={<IconChevronRight />}
              onClick={() => goToDate(addDays(viewDate, 1))}
              disabled={allDays || isToday}
            />
            {allDays ? (
              <span className="text-xs font-medium text-gray-400">
                {t('userTickets.allDays')}
              </span>
            ) : (
              <button
                type="button"
                className="text-xs font-medium text-info hover:text-info"
                onClick={showAllDays}
              >
                {t('userTickets.allDays')}
              </button>
            )}
          </div>

          <Button
            size="sm"
            className="ml-auto"
            icon={view === 'list' ? <IconGrid /> : <IconList />}
            aria-label={t(
              view === 'list' ? 'userTickets.showGrid' : 'userTickets.showList',
            )}
            onClick={() => setView((v) => (v === 'list' ? 'grid4' : 'list'))}
          >
            {t(view === 'list' ? 'userTickets.grid' : 'userTickets.list')}
          </Button>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-white/[0.06] py-3">
          <Segmented
            ariaLabel={t('userTickets.statusFilter')}
            value={statusFilter}
            onChange={setStatusFilter}
            options={(hasTables
              ? STATUS_FILTERS
              : STATUS_FILTERS.filter((s) => s !== 'TRANSFERRED')
            ).map((s) => ({
              value: s,
              label: t(STATUS_FILTER_LABEL[s]),
              count: s === 'ALL' ? tickets.length : totals.counts[s],
            }))}
          />
          <div className="flex flex-wrap items-center gap-x-5 gap-y-1 text-xs text-gray-400">
            <span>
              {t('userTickets.subtotal')}{' '}
              <span className="tabular text-gray-200">
                {fmtInt(totals.vatEnabled ? totals.subtotal : totals.grand)}
              </span>
            </span>
            <span>
              {t('userTickets.vat')}{' '}
              {totals.vatEnabled ? (
                <span className="tabular text-gray-200">
                  {fmtInt(totals.vat)}
                </span>
              ) : (
                <span className="text-gray-500">
                  {t('userTickets.disabled')}
                </span>
              )}
            </span>
            {hasTables &&
              prefs?.serviceCharge?.enabled &&
              totals.serviceCharge > 0 && (
                <span>
                  {t('common.serviceCharge')}{' '}
                  <span className="tabular text-gray-200">
                    {fmtInt(totals.serviceCharge)}
                  </span>
                </span>
              )}
            {hasTables && totals.transfers > 0 && (
              <span title={t('tickets.transferredIn')}>
                {t('tickets.transferredInShort')}{' '}
                <span className="tabular text-gray-200">
                  {totals.transfers}
                </span>
              </span>
            )}
          </div>
        </div>
      </div>

      <div className="admin-metrics">
        <div className="admin-metric">
          <div className="admin-metric-label">
            {t(hasTables ? 'userTickets.tickets' : 'userTickets.sales')}
          </div>
          <div className="admin-metric-value">{tickets.length}</div>
        </div>
        <div className="admin-metric">
          <div className="admin-metric-label">
            {t('userTickets.status.PAID')}
          </div>
          <div
            className={cn(
              'admin-metric-value',
              totals.counts.PAID === 0 ? 'is-quiet' : '!text-success',
            )}
          >
            {totals.counts.PAID}
          </div>
        </div>
        <div className="admin-metric">
          <div className="admin-metric-label">
            {t('userTickets.status.ACTIVE')}
          </div>
          <div
            className={cn(
              'admin-metric-value',
              totals.counts.ACTIVE === 0 ? 'is-quiet' : '!text-warning',
            )}
          >
            {totals.counts.ACTIVE}
          </div>
        </div>
        <div className="admin-metric">
          <div className="admin-metric-label">
            {t('userTickets.status.VOIDED')}
          </div>
          <div
            className={cn(
              'admin-metric-value',
              totals.counts.VOIDED === 0 ? 'is-quiet' : '!text-danger',
            )}
          >
            {totals.counts.VOIDED}
          </div>
        </div>
        {hasTables ? (
          <div className="admin-metric">
            <div className="admin-metric-label">
              {t('userTickets.status.TRANSFERRED')}
            </div>
            <div
              className={cn(
                'admin-metric-value',
                totals.counts.TRANSFERRED === 0 && 'is-quiet',
              )}
            >
              {totals.counts.TRANSFERRED}
            </div>
          </div>
        ) : null}
        <div className="admin-metric">
          <div className="admin-metric-label">{t('userTickets.total')}</div>
          <div className="admin-metric-value">{fmtInt(totals.grand)}</div>
        </div>
      </div>

      {loading ? (
        <div className="relative min-h-[40vh] overflow-hidden">
          <PageSpinner variant="overlay" message={t('common.loading')} />
        </div>
      ) : filteredTickets.length === 0 ? (
        <EmptyState
          icon={<IconTicket />}
          title={
            hasTables
              ? t('userTickets.noTicketsMatch')
              : t('userTickets.noSalesMatch')
          }
          description={t('userTickets.tryAnother')}
        />
      ) : view === 'grid4' ? (
        <div className="admin-list grid grid-cols-1 md:grid-cols-2 2xl:grid-cols-3">
          {filteredTickets.map((t) => (
            <TicketCard
              key={t.id}
              ticket={t}
              prefs={prefs}
              computeServiceCharge={computeServiceCharge}
              mode="grid"
              onSaleCorrected={() => void refreshTickets({ silent: true })}
              autoOpen={
                shouldOpen &&
                (openTicketId
                  ? t.id === openTicketId
                  : filteredTickets.length === 1)
              }
            />
          ))}
        </div>
      ) : (
        <div className="admin-list">
          {filteredTickets.map((t) => (
            <TicketCard
              key={t.id}
              ticket={t}
              prefs={prefs}
              computeServiceCharge={computeServiceCharge}
              mode="list"
              onSaleCorrected={() => void refreshTickets({ silent: true })}
              autoOpen={
                shouldOpen &&
                (openTicketId
                  ? t.id === openTicketId
                  : filteredTickets.length === 1)
              }
            />
          ))}
        </div>
      )}
    </div>
  );
}
