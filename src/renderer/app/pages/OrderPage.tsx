import type { CashLimit } from '@shared/cashLimit';
import { lineSendState } from '../../utils/lineSendState';
import { chargeWithTip } from '@shared/tips';
import type { PaymentApprovalPurpose } from '@shared/approvalPurpose';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { useTicketStore, type TicketLine } from '../../stores/ticket';
import { TicketLineRow } from '../components/TicketLineRow';

import { isVatEnabledFromSettings } from '@shared/vatFromFiscal';
import {
  computeDiscountAmount,
  computeServiceChargeAmount,
  roundMoney,
} from '@shared/pricing';
import {
  parseEurExchangeRate,
  splitEvenly,
  formatMoney as formatPosMoney,
  isLekCurrency,
  toEurAtRate,
} from '@shared/paymentDisplay';
import { tableKey } from '@shared/utils/tableKey';

import { useOrderContext } from '@shared/stores/orderContext';
import { useLicenseCapabilities } from '../../stores/licenseCapabilities';
import { ensureStoreCounterSelected } from '@shared/editionCapabilities';

import { useTableStatus } from '../../stores/tableStatus';
import { useNavigate, useLocation } from 'react-router-dom';
import { useTranslation } from 'react-i18next';

import { useSessionStore } from '../../stores/session';

import {
  QUEUE_SYNCING_EVENT,
  retireQueuedTableOpen,
  tryOrQueue,
} from '../../utils/offlineQueue';

import { useFavourites } from '../../stores/favourites';
import { makeFormatAmount } from '../../utils/format';
import { toast } from '../../stores/toasts';
import { reportAppError } from '../../utils/reportAppError';

import { POS_HOST_BACK } from '../../utils/hostBackEvent';
import { PageSpinner } from '../../components/PageSpinner';
import { Skeleton } from '../../components/ui/Surface';
import { Sheet } from '../../components/ui/Modal';
import { menuItemSoldByKg, withSoldByKgFlags } from '@shared/menuItemKg';
import { consumeUnits, stockAllowsAnother } from '@shared/menuStock';

import {
  seatLabel,
  seatNumber,
  unpaidLinesForSeat,
  unpaidSeatIds,
} from '@shared/ticketSeats';

import { IconChevronLeft } from '../../components/icons';

import { usePosUiTheme } from '../../theme';
import { categoryAccent, categoryCardStyle } from '@shared/menuTileColor';
import { type CategoryIconId } from '@shared/categoryIcon';
import { CategoryGlyph } from '../../components/CategoryGlyph';
import { invalidateTicketCache, peekMenu } from '../../utils/posReadCache';

import { peekTableBill } from '../../utils/tableBill';

import {
  MenuItemDTO,
  MenuCategoryDTO,
  FAVOURITES_CAT_ID,
  COMMENTS_CAT_ID,
  CUSTOM_COMMENT_BUTTONS_KEY,
  loadCustomCommentButtons,
  MENU_CAT_GRID_WIDE,
  MENU_ITEM_GRID_MID,
  MenuLayout,
  readMenuLayout,
} from './order/orderMenu';
import { seatsForTable } from './order/orderTables';
import { computeTotals } from './order/TicketParts';
import { OrderPaymentSheet } from './order/OrderPaymentSheet';
import { ManagerApprovalModal } from './order/ManagerApprovalModal';
import { WeightModal } from './order/WeightModal';
import { VoidLineSheet } from './order/VoidLineSheet';
import { GuestCountSheet } from './order/GuestCountSheet';
import { TransferTableModal } from './order/TransferTableModal';
import { loadTicketCourseBoard } from './order/lazyParts';
import { OrderTicketPane } from './order/OrderTicketPane';
import { OrderMenuPane } from './order/OrderMenuPane';
import { usePrintSeatBill } from './order/hooks/usePrintSeatBill';
import { useKitchenFire } from './order/hooks/useKitchenFire';
import { useApplyApprovedRequests } from './order/hooks/useApplyApprovedRequests';
import { useTicketsChangedListener } from './order/hooks/useTicketsChangedListener';
import { useRefreshTableOwner } from './order/hooks/useRefreshTableOwner';
import { useTransferDestinations } from './order/hooks/useTransferDestinations';
import { useBarcodeScanner } from './order/hooks/useBarcodeScanner';
import { useAddMenuItemToSale } from './order/hooks/useAddMenuItemToSale';
import { useOpenPaymentFromNav } from './order/hooks/useOpenPaymentFromNav';
import { useOpenPaymentUi } from './order/hooks/useOpenPaymentUi';
import { useHydrateOpenTable } from './order/hooks/useHydrateOpenTable';
import { useApplyHostBill } from './order/hooks/useApplyHostBill';
import { useFireCourseFromBoard } from './order/hooks/useFireCourseFromBoard';
import { usePollTableOwner } from './order/hooks/usePollTableOwner';
import { useTransferSetup } from './order/hooks/useTransferSetup';
import { useAppendOrderComment } from './order/hooks/useAppendOrderComment';
import { useTableCovers } from './order/hooks/useTableCovers';
import { useStagedRequestSync } from './order/hooks/useStagedRequestSync';
import { useSyncOpenTableBill } from './order/hooks/useSyncOpenTableBill';
import { useOrderOpenPoll } from './order/hooks/useOrderOpenPoll';
import { useEnsureStoreTillOpen } from './order/hooks/useEnsureStoreTillOpen';
import { useKitchenLineStatus } from './order/hooks/useKitchenLineStatus';
import { errorMessage } from '../../utils/errorMessage';

/** After this, "Paying…" says the till is slow (DB stall, slow link). */
const PAY_SLOW_AFTER_MS = 15_000;
/**
 * Same breakpoint as the `pane:` variant (index.css): two-pane order layout
 * vs phone stack. Height counts too, so a phone in landscape keeps the
 * Menu / Ticket switcher instead of a squeezed tablet layout.
 */
const ORDER_TWO_PANE = '(min-width: 768px) and (min-height: 500px)';

export default function OrderPage() {
  const { t } = useTranslation();
  const cachedMenu = peekMenu<MenuCategoryDTO[]>();
  const [categories, setCategories] = useState<MenuCategoryDTO[]>(() =>
    Array.isArray(cachedMenu) ? cachedMenu : [],
  );
  const [selectedCatId, setSelectedCatId] = useState<number | null>(() =>
    Array.isArray(cachedMenu) && cachedMenu[0] ? cachedMenu[0].id : null,
  );
  // Categories fill the menu first. A category opens its items; Back returns.
  const [menuLevel, setMenuLevel] = useState<'categories' | 'items'>(
    'categories',
  );
  const [menuLayout, setMenuLayout] = useState<MenuLayout>(readMenuLayout);
  const [catGridWide, setCatGridWide] = useState(() =>
    typeof window !== 'undefined'
      ? window.matchMedia(MENU_CAT_GRID_WIDE).matches
      : true,
  );
  const [itemGridMid, setItemGridMid] = useState(() =>
    typeof window !== 'undefined'
      ? window.matchMedia(MENU_ITEM_GRID_MID).matches
      : true,
  );
  const [twoPane, setTwoPane] = useState(() =>
    typeof window !== 'undefined'
      ? window.matchMedia(ORDER_TWO_PANE).matches
      : true,
  );
  const [menuBarPulse, setMenuBarPulse] = useState(0);
  useEffect(() => {
    const catMq = window.matchMedia(MENU_CAT_GRID_WIDE);
    const itemMq = window.matchMedia(MENU_ITEM_GRID_MID);
    const paneMq = window.matchMedia(ORDER_TWO_PANE);
    const apply = () => {
      setCatGridWide(catMq.matches);
      setItemGridMid(itemMq.matches);
      setTwoPane(paneMq.matches);
    };
    apply();
    catMq.addEventListener('change', apply);
    itemMq.addEventListener('change', apply);
    paneMq.addEventListener('change', apply);
    return () => {
      catMq.removeEventListener('change', apply);
      itemMq.removeEventListener('change', apply);
      paneMq.removeEventListener('change', apply);
    };
  }, []);
  const {
    lines,
    addItem,
    increment,
    decrement,
    setLineNote,
    orderNote,
    setOrderNote,
    clear,
    removeLine,
    markLineVoided,
    activeCourseId,
    addMode,
    setAddMode,
    bindTable,
    hasHydrated: ticketPersistReady,
    seats,
    activeSeatId,
    markLinesAsPaid,
  } = useTicketStore(
    useShallow((s) => ({
      lines: s.lines,
      addItem: s.addItem,
      increment: s.increment,
      decrement: s.decrement,
      setLineNote: s.setLineNote,
      orderNote: s.orderNote,
      setOrderNote: s.setOrderNote,
      clear: s.clear,
      removeLine: s.removeLine,
      markLineVoided: s.markLineVoided,
      activeCourseId: s.activeCourseId,
      addMode: s.addMode,
      setAddMode: s.setAddMode,
      bindTable: s.bindTable,
      hasHydrated: s.hasHydrated,
      seats: s.seats,
      activeSeatId: s.activeSeatId,
      markLinesAsPaid: s.markLinesAsPaid,
    })),
  );
  const [weightModal, setWeightModal] = useState<{
    sku: string;
    name: string;
    unitPrice: number;
    vatRate: number;
  } | null>(null);
  const [weightInput, setWeightInput] = useState<string>('');
  const [weightUnit, setWeightUnit] = useState<'kg' | 'g'>('kg');
  const [customCommentOpen, setCustomCommentOpen] = useState(false);
  const [customCommentInput, setCustomCommentInput] = useState('');
  const customCommentInputRef = useRef<HTMLTextAreaElement | null>(null);
  /** Waiter-created quick buttons for the current table — not order text until tapped. */
  const [customCommentButtonsByTable, setCustomCommentButtonsByTable] =
    useState<Record<string, string[]>>(loadCustomCommentButtons);
  const [selectedLineId, setSelectedLineId] = useState<string | null>(null);
  const [showOrderNote, setShowOrderNote] = useState(false);
  const { selectedTable, pendingAction, setPendingAction, setSelectedTable } =
    useOrderContext();
  const hasTables = useLicenseCapabilities((s) => s.hasTables);
  const uiTheme = usePosUiTheme();
  const { setOpen, isOpen, openMap } = useTableStatus();
  const [openLoaded, setOpenLoaded] = useState(
    () => Object.keys(useTableStatus.getState().openMap).length > 0,
  );

  useEffect(() => {
    if (!ticketPersistReady) return;
    const key = selectedTable
      ? tableKey(selectedTable.area, selectedTable.label)
      : null;
    // Occupancy unknown must not wipe a live bill. That used to be dead
    // code (`hasHydrated` never flipped); now it would blank a just-moved
    // ticket whenever the open-table poll had not landed yet.
    const knownClosed = Boolean(
      openLoaded &&
        selectedTable &&
        !isOpen(selectedTable.area, selectedTable.label),
    );
    bindTable(key, { keepLiveBill: !knownClosed });
  }, [
    ticketPersistReady,
    bindTable,
    openLoaded,
    selectedTable?.area,
    selectedTable?.label,
    isOpen(selectedTable?.area || '', selectedTable?.label || ''),
  ]);
  const [openLoadError, setOpenLoadError] = useState<string | null>(null);
  const [ticketLoaded, setTicketLoaded] = useState(false);
  /** The host's bill could not be read — distinct from "the bill is empty". */
  const [ticketLoadFailed, setTicketLoadFailed] = useState(false);
  /**
   * The bill read failed because the till was out of reach. Not a bill we
   * cannot see: the ticket keeps what this phone has, sends are queued, and
   * the read is retried when the connection is back.
   */
  const [billOffline, setBillOffline] = useState(false);
  /** A queued or just-replayed order is not on the till's bill yet. */
  const [billUpdating, setBillUpdating] = useState(false);
  const [ticketReloadNonce, setTicketReloadNonce] = useState(0);
  const [showCovers, setShowCovers] = useState(false);
  const [coversValue, setCoversValue] = useState('');
  const [coversKnown, setCoversKnown] = useState<number | null | undefined>(
    undefined,
  );
  const [coversMode, setCoversMode] = useState<'openAndSend' | 'editOnly'>(
    'openAndSend',
  );
  const [showPayment, setShowPayment] = useState(false);
  const [paymentMethod, setPaymentMethod] = useState<
    'CASH' | 'CARD' | 'MIXED' | 'GIFT_CARD' | 'ROOM_CHARGE'
  >('CASH');
  /** Cash and card: the card part, as typed (`@shared/paymentSplits`). */
  const [splitCard, setSplitCard] = useState('');
  /** The tip as typed, and whether it is an amount or a % (`@shared/tips`). */
  const [tipInput, setTipInput] = useState('');
  const [tipMode, setTipMode] = useState<'AMOUNT' | 'PERCENT'>('AMOUNT');
  const [tipMethod, setTipMethod] = useState<'CASH' | 'CARD'>('CARD');
  /** Cash the guest handed over, as typed in "Cash received". */
  const [cashTendered, setCashTendered] = useState<number | null>(null);
  /** Albania's cash cap for the open payment (`@shared/cashLimit`). */
  const [cashLimit, setCashLimit] = useState<CashLimit | null>(null);
  const [posCurrency, setPosCurrency] = useState<string>('EUR');
  const [eurExchangeRate, setEurExchangeRate] = useState<number | null>(null);
  const [splitGuestCount, setSplitGuestCount] = useState(1);
  // (The rounded bill once sent as "amount paid"; the till now gets the
  // cash actually handed over, `cashTendered`.)
  const [, setAmountPaid] = useState<string>('');
  const [printReceipt, setPrintReceipt] = useState<boolean>(true);
  const [paySeatId, setPaySeatId] = useState<string | null>(null);
  const [printStationTickets, setPrintStationTickets] = useState<boolean>(true);
  const [discountType, setDiscountType] = useState<
    'NONE' | 'PERCENT' | 'AMOUNT'
  >('NONE');
  const [discountValue, setDiscountValue] = useState<string>('');
  const [discountReason, setDiscountReason] = useState<string>('');
  const [vatEnabled, setVatEnabled] = useState<boolean>(false);
  const [defaultVatRate, setDefaultVatRate] = useState<number>(0.2);
  const [serviceChargeCfg, setServiceChargeCfg] = useState<{
    enabled: boolean;
    mode: 'PERCENT' | 'AMOUNT';
    value: number;
  }>({
    enabled: false,
    mode: 'PERCENT',
    value: 10,
  });
  const [applyServiceCharge, setApplyServiceCharge] = useState<boolean>(true);
  /**
   * Fiskalizimi refused the last payment. Pay again retries it under the
   * same key; with a manager's approval the payment is taken and the invoice
   * goes to the review list (`fiscalRefusalDefer`), so the table is never
   * stuck unpaid.
   */
  const [fiscalRefusal, setFiscalRefusal] = useState<{
    key: string;
    message: string;
    approved?: { userId: number; userName: string; approvalToken?: string };
  } | null>(null);
  const [voidTarget, setVoidTarget] = useState<{
    id: string;
    name: string;
    qty: number;
    unitPrice: number;
    vatRate: number;
    note?: string;
  } | null>(null);
  const navigate = useNavigate();
  const location = useLocation();
  const openPaymentFromNav = Boolean(
    (location.state as { openPayment?: boolean } | null)?.openPayment,
  );
  const focusTicketFromNav = Boolean(
    (location.state as { focusTicket?: boolean } | null)?.focusTicket,
  );
  const { user } = useSessionStore();

  // Floor "Pay ticket" lands on the ticket (and payment), not the menu grid.
  // Keep ticket-only while payment is opening/open so the menu does not flash.
  const preferTicketView =
    showPayment || pendingAction === 'pay' || openPaymentFromNav;

  useEffect(() => {
    if (preferTicketView || focusTicketFromNav) {
      setMobilePane('ticket');
    }
  }, [preferTicketView, focusTicketFromNav]);

  useEffect(() => {
    ensureStoreCounterSelected({
      hasTables,
      userId: user?.id,
      selectedTable,
      setSelectedTable,
    });
    if (!hasTables) setOrderNote('');
    if (!hasTables && selectedCatId === COMMENTS_CAT_ID) {
      setSelectedCatId(categories[0]?.id ?? FAVOURITES_CAT_ID);
    }
  }, [
    hasTables,
    user?.id,
    selectedTable,
    setSelectedTable,
    setOrderNote,
    selectedCatId,
    categories,
  ]);
  const [ownerId, setOwnerId] = useState<number | null>(null);
  const [openedAtMs, setOpenedAtMs] = useState<number | null>(null);
  const suppressFreeOnEmptyRef = useRef(false);
  const initialRenderRef = useRef(true);
  /** Table whose "still open" answer from the host we already took over. */
  const adoptedHostOpenRef = useRef<string | null>(null);
  /** Source table of a table transfer that is still in flight. */
  const transferringFromRef = useRef<string | null>(null);
  /**
   * Incremented on every void AND on every table switch; background effects
   * use it to cancel stale fetches so a slow response from a previous table
   * cannot overwrite state for the table the user is currently viewing.
   */
  const hydrateGenRef = useRef(0);
  /** Separate from hydrate so a transfer can flip ownership without
   *  cancelling an in-flight ticket reload. */
  const ownerFetchGenRef = useRef(0);
  /** Set when we send or are about to send; prevents overwriting with empty during server sync delay */
  const lastSendAtRef = useRef(0);
  const lastSendTableRef = useRef<{ area: string; label: string } | null>(null);
  const [requestLocked, setRequestLocked] = useState(false);
  const [busyAction, setBusyAction] = useState<
    'send' | 'pay' | 'void' | 'request' | null
  >(null);
  /** The offline queue is sending right now (`QUEUE_SYNCING_EVENT`). */
  const [queueSyncing, setQueueSyncing] = useState(false);
  useEffect(() => {
    const on = (e: Event) =>
      setQueueSyncing(Boolean((e as CustomEvent).detail?.active));
    window.addEventListener(QUEUE_SYNCING_EVENT, on);
    return () => window.removeEventListener(QUEUE_SYNCING_EVENT, on);
  }, []);
  /**
   * Per bill line id: on the kitchen display or done (`lineKitchenStatus`).
   * Read when the table opens and when its tickets change (a send, a KDS
   * bump), at most every 1.5 s, and only while something is sent.
   */
  const [kitchenStatus, setKitchenStatus] = useState<Record<
    string,
    'IN_KITCHEN' | 'DONE'
  > | null>(null);
  const kitchenTableKey = selectedTable
    ? `${selectedTable.area}\u0001${selectedTable.label}`
    : '';
  const hasSentLines = lines.some((l) => !l.staged && !l.voided && !l.paid);
  useKitchenLineStatus({
    setKitchenStatus,
    kitchenTableKey,
    hasTables,
    hasSentLines,
  });
  /** "Paying…" has waited long: say the till is slow, and that it is safe. */
  const [paySlow, setPaySlow] = useState(false);
  useEffect(() => {
    if (busyAction !== 'pay') {
      setPaySlow(false);
      return;
    }
    const timer = window.setTimeout(() => setPaySlow(true), PAY_SLOW_AFTER_MS);
    return () => window.clearTimeout(timer);
  }, [busyAction]);
  // Writes go through the durable queue. Never freeze Send/Pay because a
  // heartbeat timed out on congested Wi-Fi — that is the rush-hour failure.
  const connectionOk = true;
  const [mobilePane, setMobilePane] = useState<'menu' | 'ticket'>('menu');
  // Nothing sets this any more; kept as a constant so the guards that read
  // it stay in one place if a blocking sync state comes back.
  const ticketSyncing = false;

  useEffect(() => {
    if (!(twoPane || mobilePane === 'ticket')) return;
    void loadTicketCourseBoard();
  }, [twoPane, mobilePane]);

  // Transfer table (move table and/or change owner)
  const [showTransfer, setShowTransfer] = useState(false);
  const [transferMode, setTransferMode] = useState<'WAITER' | 'TABLE'>(
    'WAITER',
  );
  const [transferClockOn, setTransferClockOn] = useState(true);
  const [transferUsers, setTransferUsers] = useState<
    Array<{ id: number; displayName: string; role: string; active: boolean }>
  >([]);
  const [onShiftUserIds, setOnShiftUserIds] = useState<Set<number>>(
    () => new Set(),
  );
  const [transferToUserId, setTransferToUserId] = useState<number | null>(null);
  const [transferToArea, setTransferToArea] = useState<string>('');
  const [transferToLabel, setTransferToLabel] = useState<string>('');
  const [transferTableSections, setTransferTableSections] = useState<
    { name: string; count: number }[]
  >([]);
  const [transferLayoutLabels, setTransferLayoutLabels] = useState<string[]>(
    [],
  );
  const [transferDestLoading, setTransferDestLoading] = useState(false);
  const [transferBusy, setTransferBusy] = useState(false);
  const [transferError, setTransferError] = useState<string | null>(null);

  const transferSectionNames = useMemo(() => {
    const fromSettings = transferTableSections
      .map((s) => String(s.name || '').trim())
      .filter(Boolean);
    const uniq = [...new Set(fromSettings)];
    if (selectedTable?.area && !uniq.includes(String(selectedTable.area))) {
      return [String(selectedTable.area), ...uniq];
    }
    return uniq.length
      ? uniq
      : selectedTable?.area
        ? [String(selectedTable.area)]
        : [];
  }, [transferTableSections, selectedTable?.area]);

  const transferDestTableOptions = useMemo(() => {
    return transferLayoutLabels.filter((l) => {
      if (
        selectedTable &&
        String(transferToArea) === String(selectedTable.area) &&
        l === selectedTable.label
      ) {
        return false;
      }
      if (transferToArea && isOpen(transferToArea, l)) return false;
      return true;
    });
  }, [
    transferLayoutLabels,
    transferToArea,
    selectedTable?.area,
    selectedTable?.label,
    openMap,
    isOpen,
  ]);

  // Keep destination section aligned with the dropdown list once settings load.
  useEffect(() => {
    if (!showTransfer) return;
    if (!transferSectionNames.length) return;
    if (!transferSectionNames.includes(String(transferToArea))) {
      const fallback =
        (selectedTable?.area &&
        transferSectionNames.includes(String(selectedTable.area))
          ? String(selectedTable.area)
          : null) ?? transferSectionNames[0];
      if (fallback) setTransferToArea(fallback);
    }
  }, [showTransfer, transferSectionNames, transferToArea, selectedTable?.area]);

  const isTableOpen = selectedTable
    ? isOpen(selectedTable.area, selectedTable.label)
    : false;
  const showRequestOnly = Boolean(
    isTableOpen &&
      ownerId &&
      user?.id != null &&
      Number(ownerId) !== Number(user.id),
  );
  /**
   * An occupied table whose bill we could not read. Sending or paying now
   * would act on a check we cannot see, so both are held until a retry
   * succeeds.
   */
  const billUnknown = isTableOpen && ticketLoadFailed;
  const activeLines = useMemo(() => lines.filter((l) => !l.voided), [lines]);
  // Menu-tile bubbles are a waiter cue for *this* send, not the whole bill.
  // After kitchen fire, lines stay on the ticket with staged=false — counting
  // them would leave the old badges up and confuse a second round of items.
  const qtyBySku = useMemo(() => {
    const m = new Map<string, number>();
    for (const l of activeLines) {
      if (l.staged !== true) continue;
      const sku = String(l.sku || '').trim();
      if (!sku) continue;
      const q = Number(l.qty || 0);
      if (!Number.isFinite(q) || q <= 0) continue;
      m.set(sku, (m.get(sku) || 0) + q);
    }
    return m;
  }, [activeLines]);
  // The "−" on a menu tile: one fewer of that item, taken off its latest
  // unsent line (a line at 1 goes). Sent lines are never touched here;
  // those need a void from the ticket.
  const weighedSkus = useMemo(() => {
    const out = new Set<string>();
    for (const c of categories)
      for (const item of c.items || [])
        if (menuItemSoldByKg(item)) out.add(item.sku);
    return out;
  }, [categories]);
  const removeOneOfSku = useCallback(
    (sku: string) => {
      const lines = useTicketStore.getState().lines;
      for (let i = lines.length - 1; i >= 0; i--) {
        const l = lines[i];
        if (l.staged === true && !l.voided && !l.paid && l.sku === sku) {
          // A weighed line goes as a whole: one off would be a full kilo.
          if (weighedSkus.has(sku)) removeLine(l.id);
          else decrement(l.id);
          return;
        }
      }
    },
    [decrement, removeLine, weighedSkus],
  );
  /**
   * A sitting with nothing left but paid lines is settled money against a
   * filed invoice. The host refuses to void it; the button says so rather
   * than failing after the manager has typed their PIN.
   */
  const ticketFullySettled =
    activeLines.length > 0 && activeLines.every((l) => l.paid === true);
  // On a colleague's table, lines this waiter added are a request until the
  // owner approves it: they are not on the bill yet, so they stay out of the
  // ticket's count and total (they used to show as "Ticket (5)", total 37).
  const billableLines = useMemo(
    () =>
      lines.filter(
        (l) => !l.voided && !l.paid && !(showRequestOnly && l.staged),
      ),
    [lines, showRequestOnly],
  );
  const pendingRequestCount = showRequestOnly
    ? lines.filter((l) => l.staged && !l.voided).length
    : 0;
  const payLines = useMemo(() => {
    if (showPayment && addMode === 'seat' && paySeatId) {
      return unpaidLinesForSeat(lines, paySeatId);
    }
    return billableLines;
  }, [showPayment, addMode, paySeatId, lines, billableLines]);
  const payingSeatName = useMemo(() => {
    if (addMode !== 'seat' || !paySeatId) return null;
    return seatLabel(
      seats,
      paySeatId,
      t('order.seatN', { n: seatNumber(seats, paySeatId) || 1 }),
    );
  }, [addMode, paySeatId, seats, t]);
  const seatPayRows = useMemo(() => {
    if (addMode !== 'seat') return [];
    return seats.map((seat, i) => {
      const unpaid = unpaidLinesForSeat(lines, seat.id);
      const gross = unpaid.reduce(
        (sum, l) => sum + Number(l.qty || 0) * Number(l.unitPrice || 0),
        0,
      );
      return {
        id: seat.id,
        label: seatLabel(seats, seat.id, t('order.seatN', { n: i + 1 })),
        paid: unpaid.length === 0,
        gross: roundMoney(gross),
      };
    });
  }, [addMode, seats, lines, t]);
  const hasUnsentItems = lines.some((l) => l.staged && !l.voided);
  const canTransfer = Boolean(
    selectedTable &&
      isOpen(selectedTable.area, selectedTable.label) &&
      user?.id &&
      (user.role === 'ADMIN' ||
        (ownerId != null && Number(ownerId) === Number(user.id))),
  );
  // Editing covers (guest count) requires the same ownership rule as transfer:
  // admins always pass, otherwise only the owning waiter may change covers.
  // When the table is open but ownerId hasn't been resolved yet (fresh open),
  // we allow editing — otherwise the very first set-covers would be impossible.
  const canEditCovers = Boolean(
    selectedTable &&
      isOpen(selectedTable.area, selectedTable.label) &&
      user?.id &&
      (user.role === 'ADMIN' ||
        ownerId == null ||
        Number(ownerId) === Number(user.id)),
  );

  const ensureStoreTillOpen = useEnsureStoreTillOpen({
    hasTables,
    selectedTable,
    isOpen,
    suppressFreeOnEmptyRef,
    setCoversKnown,
    setOpen,
    t,
  });

  // Ensure table open/occupied status is loaded even when user refreshes on OrderPage.
  // Reset on mount so the loading screen shows until fresh data arrives.
  const orderPollGenRef = useRef(0);
  useOrderOpenPoll({ orderPollGenRef, setOpenLoaded, setOpenLoadError });

  // Live "table open" timer (uses session start from tickets tooltip, which is based on tables:openAt)
  useEffect(() => {
    let cancelled = false;
    (async () => {
      if (!selectedTable) {
        setOpenedAtMs(null);
        return;
      }
      if (!isOpen(selectedTable.area, selectedTable.label)) {
        setOpenedAtMs(null);
        return;
      }
      const tip = await window.api.tickets
        .getTableTooltip(selectedTable.area, selectedTable.label)
        .catch(() => null);
      const iso = (tip as any)?.firstAt as string | null | undefined;
      const t = iso ? new Date(iso).getTime() : NaN;
      if (cancelled) return;
      setOpenedAtMs(Number.isFinite(t) ? t : null);
    })();
    return () => {
      cancelled = true;
    };
  }, [
    selectedTable?.area,
    selectedTable?.label,
    isOpen(selectedTable?.area || '', selectedTable?.label || ''),
  ]);

  const coversKnownRef = useRef(coversKnown);
  coversKnownRef.current = coversKnown;

  // Freeing a table MUST go through the queue, even though this path is only
  // ever reached for a table we already believe is empty. `tables.setOpen` is
  // a durable op that retries until it lands, and the only thing that retires
  // a superseded write is `tryOrQueue`'s dedupe key. Calling the API directly
  // here left the `{ open: true }` from the covers dialog on the queue, so
  // minutes after the sitting was freed the replay re-occupied the table.
  const closeOccupiedTable = useCallback(
    (area: string, label: string) => {
      invalidateTicketCache(area, label);
      setOpen(area, label, false);
      void tryOrQueue(
        'tables.setOpen',
        { area, label, open: false },
        { dedupeKey: `tables.setOpen:${area}:${label}` },
      ).catch((e: unknown) => {
        reportAppError(e, {
          fallback: t('order.toastTryAgain'),
          key: `tables.setOpen:${area}:${label}`,
        });
        setOpen(area, label, true);
      });
    },
    [setOpen, t],
  );

  const applyHostBill = useApplyHostBill({
    lastSendTableRef,
    lastSendAtRef,
    suppressFreeOnEmptyRef,
    setBillUpdating,
    setBillOffline,
    setTicketLoadFailed,
    closeOccupiedTable,
  });

  const syncOpenTableBill = useSyncOpenTableBill({
    hydrateGenRef,
    coversKnownRef,
    applyHostBill,
  });

  // CORRECTNESS: bump the hydrate generation whenever the selected table
  // changes. Previously hydrateGenRef was only bumped on void; a slow IPC
  // response from a previous table could land after the user had switched and
  // overwrite state for the new table.
  useEffect(() => {
    hydrateGenRef.current += 1;
    transferringFromRef.current = null;
  }, [selectedTable?.area, selectedTable?.label]);

  // "Updating…": read again shortly until the till shows the order.
  useEffect(() => {
    if (!billUpdating) return;
    const timer = window.setTimeout(
      () => setTicketReloadNonce((n) => n + 1),
      1_500,
    );
    return () => window.clearTimeout(timer);
  }, [billUpdating, ticketReloadNonce]);

  // Read the bill again once the till can be reached.
  useEffect(() => {
    if (!billOffline) return;
    const retry = () => setTicketReloadNonce((n) => n + 1);
    window.addEventListener('online', retry);
    window.addEventListener('pos:reconnect', retry);
    // Re-armed by each reload (the nonce) while the till stays away.
    const timer = window.setTimeout(retry, 10_000);
    return () => {
      window.removeEventListener('online', retry);
      window.removeEventListener('pos:reconnect', retry);
      window.clearTimeout(timer);
    };
  }, [billOffline, ticketReloadNonce]);

  useEffect(() => {
    setSelectedLineId(null);
    setTicketLoadFailed(false);
    setBillOffline(false);
    // A sent request locks only that table's button, not the next one.
    setRequestLocked(false);
  }, [selectedTable?.area, selectedTable?.label]);

  // Lines this waiter asked the table's owner for (QA round 6, #6): while
  // the request is pending the button stays locked, also after leaving and
  // reopening the table; once the owner decides, the lines leave this
  // phone (approved ones are on the owner's bill). Read from the till.
  const stagedRequestKey = showRequestOnly
    ? lines
        .filter((l) => l.staged && !l.voided)
        .map((l) => l.id)
        .join(',')
    : '';
  useStagedRequestSync({
    stagedRequestKey,
    selectedTable,
    setRequestLocked,
    removeLine,
    t,
  });

  // One host read for the selected open table. Optimistic paint from the
  // floor cache, then confirm — never treat "no cache" as an empty bill.
  useHydrateOpenTable({
    ticketSyncing,
    hydrateGenRef,
    ticketPersistReady,
    openLoaded,
    selectedTable,
    setTicketLoaded,
    isOpen,
    adoptedHostOpenRef,
    setOpen,
    syncOpenTableBill,
    ticketReloadNonce,
  });

  // Track covers for the selected table (used to gate "Pay")
  useTableCovers({ hasTables, setCoversKnown, selectedTable, isTableOpen });

  const canPay = hasTables
    ? Boolean(selectedTable) &&
      billableLines.length > 0 &&
      isTableOpen &&
      !hasUnsentItems &&
      typeof coversKnown === 'number' &&
      coversKnown > 0
    : Boolean(selectedTable) && billableLines.length > 0;

  /** Why Pay cannot open yet, said on tap (phones have no tooltip). */
  const payBlockedReason:
    | null
    | 'bill'
    | 'items'
    | 'closed'
    | 'send'
    | 'covers' = !selectedTable
    ? null
    : billUnknown
      ? 'bill'
      : billableLines.length === 0
        ? 'items'
        : hasTables && !isTableOpen
          ? 'closed'
          : hasTables && hasUnsentItems
            ? 'send'
            : // A lost guest count ("—") never holds up a payment: the
              // sale is recorded with the count unknown, and it can be
              // set from the table afterwards (busy-service run, #8).
              null;

  const openPaymentUi = useOpenPaymentUi({
    setPaymentMethod,
    setSplitCard,
    setTipInput,
    setTipMode,
    setTipMethod,
    setCashTendered,
    setDiscountType,
    setDiscountValue,
    setDiscountReason,
    serviceChargeCfg,
    setApplyServiceCharge,
    billableLines,
    vatEnabled,
    defaultVatRate,
    setAmountPaid,
    setPrintReceipt,
    addMode,
    seats,
    lines,
    setPaySeatId,
    setShowPayment,
    setCashLimit,
  });

  // Floor "Pay ticket" (and order→tables→pay) land here with pendingAction
  // and/or location.state.openPayment. Open PaymentCheckout once the bill is
  // ready — synchronously, so React effect cleanups cannot cancel it.
  useOpenPaymentFromNav({
    pendingAction,
    openPaymentFromNav,
    ticketPersistReady,
    ticketLoaded,
    showPayment,
    setPendingAction,
    focusTicketFromNav,
    navigate,
    billUnknown,
    t,
    hasTables,
    isTableOpen,
    coversKnown,
    canPay,
    hasUnsentItems,
    billableLines,
    ensureStoreTillOpen,
    openPaymentUi,
  });

  const totals = useMemo(
    () => computeTotals(payLines, vatEnabled, defaultVatRate),
    [payLines, vatEnabled, defaultVatRate],
  );
  const [approvalsCfg, setApprovalsCfg] = useState<{
    requireManagerPinForDiscount: boolean;
    requireManagerPinForVoid: boolean;
    requireManagerPinForServiceChargeRemoval: boolean;
  }>({
    requireManagerPinForDiscount: true,
    requireManagerPinForVoid: true,
    requireManagerPinForServiceChargeRemoval: true,
  });

  const [approvalModal, setApprovalModal] = useState<{
    open: boolean;
    action: string;
    kind: 'MANAGER' | 'ADMIN';
    pin: string;
    error: string | null;
  }>({ open: false, action: '', kind: 'MANAGER', pin: '', error: null });
  // A refused manager PIN: locked, or wrong with the tries left (the till
  // answers both like a refused sign-in).
  const approvalPinError = (r: unknown): string => {
    const res = (r || {}) as { code?: string; attemptsLeft?: number };
    if (res.code === 'APPROVAL_LOCKED') return t('order.approvalLocked');
    const wrong =
      approvalModal.kind === 'ADMIN'
        ? t('order.invalidAdminPin')
        : t('order.invalidManagerPin');
    return typeof res.attemptsLeft === 'number'
      ? `${wrong} ${t('order.pinAttemptsLeft', { count: res.attemptsLeft })}`
      : wrong;
  };
  const approvalResolveRef = useRef<
    | ((
        v: { userId: number; userName: string; approvalToken?: string } | null,
      ) => void)
    | null
  >(null);

  /** What the open PIN prompt approves, sent with the PIN. */
  const approvalPurposeRef = useRef<PaymentApprovalPurpose | null>(null);

  function requestManagerApproval(
    action: string,
    purpose: PaymentApprovalPurpose | null = null,
  ) {
    approvalPurposeRef.current = purpose;
    setApprovalModal({
      open: true,
      action,
      kind: 'MANAGER',
      pin: '',
      error: null,
    });
    return new Promise<{
      userId: number;
      userName: string;
      approvalToken?: string;
    } | null>((resolve) => {
      approvalResolveRef.current = resolve;
    });
  }

  const [clearConfirm, setClearConfirm] = useState<{
    voiding: boolean;
  } | null>(null);
  const clearConfirmResolveRef = useRef<((ok: boolean) => void) | null>(null);

  function requestClearConfirm(voiding: boolean) {
    setClearConfirm({ voiding });
    return new Promise<boolean>((resolve) => {
      clearConfirmResolveRef.current = resolve;
    });
  }

  function resolveClearConfirm(ok: boolean) {
    const resolve = clearConfirmResolveRef.current;
    clearConfirmResolveRef.current = null;
    setClearConfirm(null);
    resolve?.(ok);
  }

  function requestAdminApproval(action: string) {
    approvalPurposeRef.current = null;
    setApprovalModal({
      open: true,
      action,
      kind: 'ADMIN',
      pin: '',
      error: null,
    });
    return new Promise<{
      userId: number;
      userName: string;
      approvalToken?: string;
    } | null>((resolve) => {
      approvalResolveRef.current = resolve;
    });
  }

  async function reloadPreferences() {
    try {
      const s: any = await window.api.settings.get().catch(() => null);
      setVatEnabled(isVatEnabledFromSettings(s));
      setPosCurrency(
        String((s as any)?.currency || 'EUR')
          .trim()
          .toUpperCase() || 'EUR',
      );
      setEurExchangeRate(
        parseEurExchangeRate((s as any)?.fiscal?.eurExchangeRate),
      );
      const dvr = Number((s as any)?.defaultVatRate);
      setDefaultVatRate(Number.isFinite(dvr) && dvr > 0 ? dvr : 0.2);
      const sc = (s as any)?.preferences?.serviceCharge || {};
      const enabled = Boolean(sc.enabled);
      const mode =
        String(sc.mode || 'PERCENT').toUpperCase() === 'AMOUNT'
          ? 'AMOUNT'
          : 'PERCENT';
      const value = Number(sc.value ?? 10);
      setServiceChargeCfg({
        enabled,
        mode,
        value: Number.isFinite(value) ? value : 10,
      });
      const approvals = (s as any)?.security?.approvals || {};
      setApprovalsCfg({
        requireManagerPinForDiscount:
          approvals.requireManagerPinForDiscount !== false,
        requireManagerPinForVoid: approvals.requireManagerPinForVoid !== false,
        requireManagerPinForServiceChargeRemoval:
          approvals.requireManagerPinForServiceChargeRemoval !== false,
      });
    } catch {
      // ignore
    }
  }

  useEffect(() => {
    void reloadPreferences();
    // Keep prefs fresh when admin changes them in another window/tab.
    const onFocus = () => {
      void reloadPreferences();
    };
    const onSettings = () => {
      void reloadPreferences();
    };
    window.addEventListener('focus', onFocus);
    window.addEventListener('pos:settingsChanged', onSettings);
    return () => {
      window.removeEventListener('focus', onFocus);
      window.removeEventListener('pos:settingsChanged', onSettings);
    };
  }, []);

  const serviceChargeAmount = useMemo(
    () =>
      computeServiceChargeAmount(
        Number(totals.total || 0),
        serviceChargeCfg,
        applyServiceCharge,
      ),
    [
      serviceChargeCfg.enabled,
      serviceChargeCfg.mode,
      serviceChargeCfg.value,
      applyServiceCharge,
      totals.total,
    ],
  );

  // Service charge amount as configured (ignores waiter toggle). Used for approval checks.
  const serviceChargeConfiguredAmount = useMemo(
    () =>
      computeServiceChargeAmount(
        Number(totals.total || 0),
        serviceChargeCfg,
        true,
      ),
    [
      serviceChargeCfg.enabled,
      serviceChargeCfg.mode,
      serviceChargeCfg.value,
      totals.total,
    ],
  );

  const totalBeforeDiscount = roundMoney(
    Math.max(0, Number(totals.total || 0) + serviceChargeAmount),
  );
  const discountAmount = useMemo(
    () =>
      computeDiscountAmount(
        totalBeforeDiscount,
        discountType,
        String(discountValue || '').replace(',', '.'),
      ),
    [discountType, discountValue, totalBeforeDiscount],
  );
  const totalDue = roundMoney(
    Math.max(0, totalBeforeDiscount - discountAmount),
  );
  /** The tip in money: as typed, or that % of the bill. Never negative. */
  const tipAmount = (() => {
    const n = Number(String(tipInput || '').replace(',', '.'));
    if (!Number.isFinite(n) || n <= 0) return 0;
    return roundMoney(tipMode === 'PERCENT' ? (totalDue * n) / 100 : n);
  })();
  /** What is charged: the bill plus the tip. */
  const chargeTotal = chargeWithTip(totalDue, tipAmount);
  const formatAmount = useMemo(() => makeFormatAmount(), []);
  /** One format: "1,200 L" or "€12.50". */
  const formatMoney = useCallback(
    (n: number) => formatPosMoney(n, posCurrency),
    [posCurrency],
  );
  // Kursi EUR is Lek per euro: dividing a euro till's total by it made a
  // nonsense "≈ €0.12" quote.
  const eurQuoteRate = isLekCurrency(posCurrency) ? eurExchangeRate : null;
  const eurDue = useMemo(
    () => toEurAtRate(totalDue, eurQuoteRate),
    [totalDue, eurQuoteRate],
  );
  const split = useMemo(
    () => splitEvenly(totalDue, splitGuestCount),
    [totalDue, splitGuestCount],
  );
  const eurPerPerson = useMemo(
    () => (split ? toEurAtRate(split.perPerson, eurQuoteRate) : null),
    [split, eurQuoteRate],
  );

  useEffect(() => {
    if (!showPayment) return;
    const n =
      typeof coversKnown === 'number' && coversKnown > 0
        ? Math.floor(coversKnown)
        : 1;
    setSplitGuestCount(n);
    if (addMode === 'seat') {
      const ids = unpaidSeatIds(seats, lines);
      setPaySeatId((cur) =>
        cur && ids.includes(cur) ? cur : (ids[0] ?? null),
      );
    } else {
      setPaySeatId(null);
    }
  }, [showPayment]);

  const fav = useFavourites();
  const favouriteSkus = fav.list(user?.id || null);
  const commentPresets = useMemo(() => {
    const raw = t('order.commentPresets', { returnObjects: true });
    if (!Array.isArray(raw)) return [];
    return raw.map((s) => String(s || '').trim()).filter(Boolean);
  }, [t]);
  const selected = useMemo(() => {
    if (selectedCatId === FAVOURITES_CAT_ID) {
      const items = categories
        .flatMap((c) => c.items)
        .filter((i) => favouriteSkus.includes(i.sku));
      return {
        id: FAVOURITES_CAT_ID,
        name: t('order.favourites'),
        sortOrder: -999,
        active: true,
        items,
      } as any;
    }
    if (selectedCatId === COMMENTS_CAT_ID) {
      return {
        id: COMMENTS_CAT_ID,
        name: t('order.comments'),
        sortOrder: -998,
        active: true,
        items: [],
      } as any;
    }
    return categories.find((c) => c.id === selectedCatId) ?? categories[0];
  }, [categories, selectedCatId, favouriteSkus, t]);

  const appendOrderComment = useAppendOrderComment({
    selectedTable,
    isOpen,
    ownerId,
    user,
    selectedLineId,
    lines,
    setLineNote,
    hasTables,
    setOrderNote,
    orderNote,
  });

  const tableCommentKey = selectedTable
    ? `${selectedTable.area}:${selectedTable.label}`
    : null;
  const customCommentButtons = tableCommentKey
    ? (customCommentButtonsByTable[tableCommentKey] ?? [])
    : [];

  const appendCustomCommentButton = useCallback(
    (phrase: string) => {
      const text = String(phrase || '').trim();
      if (!text || !tableCommentKey) return;
      setCustomCommentButtonsByTable((prev) => {
        const cur = prev[tableCommentKey] ?? [];
        if (
          cur.some((c) => c.toLowerCase() === text.toLowerCase()) ||
          commentPresets.some((c) => c.toLowerCase() === text.toLowerCase())
        ) {
          return prev;
        }
        return { ...prev, [tableCommentKey]: [...cur, text] };
      });
    },
    [tableCommentKey, commentPresets],
  );

  // Persist waiter-created comment buttons so they survive a page refresh.
  useEffect(() => {
    try {
      localStorage.setItem(
        CUSTOM_COMMENT_BUTTONS_KEY,
        JSON.stringify(customCommentButtonsByTable),
      );
    } catch {
      // Ignore storage failures (e.g. private mode / quota).
    }
  }, [customCommentButtonsByTable]);

  const loadMenu = async () => {
    const data = await window.api.menu.listCategoriesWithItems();
    const cats = withSoldByKgFlags(Array.isArray(data) ? data : []);
    setCategories(cats);
    if (cats.length && !selectedCatId) setSelectedCatId(cats[0].id);
  };

  const categoryNameById = useMemo(() => {
    const m = new Map<number, string>();
    for (const c of categories as any[])
      m.set(Number(c.id), String(c.name || ''));
    return m;
  }, [categories]);

  const menuItemBySku = useMemo(() => {
    const m = new Map<string, MenuItemDTO>();
    for (const c of categories) {
      for (const it of c.items) if (it.sku) m.set(it.sku, it);
    }
    return m;
  }, [categories]);

  /** False (with a warning) when one more unit would exceed counted stock. */
  const stockFitsOneMore = useCallback(
    (sku: string): boolean => {
      const item = menuItemBySku.get(sku);
      if (!item || item.stockRemaining == null) return true;
      const staged = useTicketStore
        .getState()
        .lines.filter((l) => l.sku === sku && l.staged === true && !l.voided)
        .reduce((sum, l) => sum + consumeUnits(l.qty), 0);
      if (stockAllowsAnother(item.stockRemaining, staged)) return true;
      toast.warn(
        t('order.stockLimitReached', {
          name: item.name,
          count: Math.max(0, Math.floor(Number(item.stockRemaining))),
        }),
      );
      return false;
    },
    [menuItemBySku, t],
  );

  const incrementWithinStock = useCallback(
    (id: string) => {
      const line = useTicketStore.getState().lines.find((l) => l.id === id);
      if (line?.staged && !stockFitsOneMore(line.sku)) return;
      increment(id);
    },
    [increment, stockFitsOneMore],
  );

  const addMenuItemToSale = useAddMenuItemToSale({
    ticketSyncing,
    busyAction,
    t,
    stockFitsOneMore,
    setWeightModal,
    categoryNameById,
    setWeightInput,
    setWeightUnit,
    addItem,
    addMode,
    activeCourseId,
    activeSeatId,
    setMenuBarPulse,
  });

  const categoryColorById = useMemo(() => {
    const m = new Map<number, string | null>();
    for (const c of categories as any[]) {
      m.set(Number(c.id), c?.color ? String(c.color) : null);
    }
    return m;
  }, [categories]);

  const toggleFavSku = useCallback(
    (sku: string) => {
      if (user?.id) fav.toggle(user.id, sku);
    },
    [fav, user?.id],
  );

  const menuTileLabels = useMemo(
    () => ({
      inactive: t('order.itemUnavailableInactive'),
      out: t('order.outOfStockTitle'),
      soldOutBadge: t('order.soldOutBadge'),
      inactiveBadge: t('order.inactiveBadge'),
      unavailable: t('order.unavailableAria'),
      lowTitle: t('order.lowStockTitle'),
      lowAria: t('order.lowStockAria'),
      remaining: (count: number) => t('order.stockRemainingBadge', { count }),
      favAdd: t('order.favouriteAddTitle'),
      favRemove: t('order.favouriteRemoveTitle'),
      removeOne: t('order.removeOne'),
    }),
    [t],
  );

  // Phones keep a SWR menu blob; a background refresh never updates React
  // state unless we load again. Re-pull when the order screen is shown so
  // sold-by-kg flags match the host (Electron skips SWR via the frozen bridge).
  useEffect(() => {
    let cancelled = false;
    const refresh = () => {
      void loadMenu().catch(() => undefined);
    };
    refresh();
    const onVisible = () => {
      if (cancelled) return;
      if (document.visibilityState === 'visible') refresh();
    };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', onVisible);
    // Started while the till was away: load the menu when it answers.
    window.addEventListener(POS_HOST_BACK, refresh);
    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', onVisible);
      window.removeEventListener(POS_HOST_BACK, refresh);
    };
  }, []);

  // Store tills only: a USB scanner types the barcode then Enter.
  useBarcodeScanner({
    hasTables,
    showPayment,
    showCovers,
    showTransfer,
    weightModal,
    customCommentOpen,
    ticketSyncing,
    busyAction,
    categories,
    t,
    addMenuItemToSale,
  });

  // Prefill transfer UI when opened. We pull the user list AND the set of
  // currently-on-shift userIds in parallel so the "To waiter" dropdown only
  // shows colleagues who are clocked in. Server-side `transferTableLocal`
  // re-checks this — the client filter is purely a UX hint.
  // We also load `tableAreas` from settings so "To table" can use section +
  // layout-driven table selects (no free text).
  useTransferSetup({
    showTransfer,
    selectedTable,
    setTransferError,
    setTransferToArea,
    setTransferToLabel,
    setTransferLayoutLabels,
    setTransferToUserId,
    setTransferUsers,
    setOnShiftUserIds,
    setTransferClockOn,
    setTransferTableSections,
  });

  // Load TABLE labels for the chosen destination section from the saved floor
  // layout (same source as TablesPage / reservations). Falls back to T1…N from
  // the section default count when no layout exists yet.
  useTransferDestinations({
    showTransfer,
    transferMode,
    user,
    transferToArea,
    selectedTable,
    setTransferDestLoading,
    setTransferLayoutLabels,
    setTransferToLabel,
    transferTableSections,
  });

  const refreshTableOwner = useRefreshTableOwner({
    ownerFetchGenRef,
    setOwnerId,
    setTicketLoadFailed,
    setTicketLoaded,
  });

  // Determine owner of the currently selected open table
  useEffect(() => {
    if (!selectedTable) {
      ownerFetchGenRef.current += 1;
      setOwnerId(null);
      return;
    }
    if (!isOpen(selectedTable.area, selectedTable.label)) {
      ownerFetchGenRef.current += 1;
      setOwnerId(null);
      return;
    }
    void refreshTableOwner(selectedTable.area, selectedTable.label);
  }, [
    selectedTable?.area,
    selectedTable?.label,
    isOpen(selectedTable?.area || '', selectedTable?.label || ''),
    refreshTableOwner,
  ]);

  useTicketsChangedListener({
    selectedTable,
    transferringFromRef,
    refreshTableOwner,
    syncOpenTableBill,
    hydrateGenRef,
    adoptedHostOpenRef,
  });

  // Tablets (and cloud) often miss the SSE ticket event. Re-read owner
  // while this table is open so a transfer on another device flips the
  // ticket to request-only without a refresh.
  usePollTableOwner({ selectedTable, isOpen, refreshTableOwner });

  // If an open table's ticket becomes empty due to voids, free the table after
  // the same host read every other screen uses — never close on a missed bill.
  useEffect(() => {
    if (initialRenderRef.current) {
      initialRenderRef.current = false;
      return;
    }
    if (ticketSyncing) return;
    if (!ticketPersistReady) return;
    if (!selectedTable) return;
    if (!isOpen(selectedTable.area, selectedTable.label)) return;
    if (activeLines.length === 0) {
      if (suppressFreeOnEmptyRef.current) return;
      const gen = hydrateGenRef.current;
      const area = selectedTable.area;
      const label = selectedTable.label;
      void syncOpenTableBill(area, label, gen, { mayCloseTable: true });
    }
  }, [
    activeLines.length,
    lines.length,
    selectedTable,
    ticketSyncing,
    ticketPersistReady,
    syncOpenTableBill,
    isOpen(selectedTable?.area || '', selectedTable?.label || ''),
  ]);

  // Menu is managed by the business admin (no remote syncing).

  // Owner: poll for approved requests for current table and apply to ticket.
  // Uses an `alive` flag so async work that resolves after unmount/cleanup
  // does not mutate the ticket store, and reschedules only while alive.
  const appliedRequestIdsRef = useRef<Set<number>>(new Set());
  useApplyApprovedRequests({
    hasTables,
    user,
    selectedTable,
    isOpen,
    ownerId,
    appliedRequestIdsRef,
    addItem,
    addMode,
    activeCourseId,
    activeSeatId,
    t,
  });

  const runKitchenFire = useKitchenFire({
    selectedTable,
    user,
    addMode,
    suppressFreeOnEmptyRef,
    setOpen,
    t,
    serviceChargeCfg,
    totals,
    vatEnabled,
  });

  const printSeatBill = usePrintSeatBill({
    selectedTable,
    user,
    busyAction,
    ticketSyncing,
    lines,
    seats,
    t,
    setBusyAction,
    orderNote,
    vatEnabled,
  });

  const toggleLineSelect = useCallback((id: string) => {
    setSelectedLineId((prev) => (prev === id ? null : id));
  }, []);

  const openVoidTarget = useCallback((line: TicketLine) => {
    setVoidTarget({
      id: line.id,
      name: line.name,
      qty: line.qty,
      unitPrice: line.unitPrice,
      vatRate: line.vatRate,
      note: line.note,
    });
  }, []);

  const renderTicketLine = useCallback(
    (line: TicketLine) => (
      <TicketLineRow
        line={line}
        formatAmount={formatMoney}
        isTableOpen={isTableOpen}
        showRequestOnly={showRequestOnly}
        hasTables={hasTables}
        selected={selectedLineId === line.id}
        onToggleSelect={toggleLineSelect}
        onIncrement={incrementWithinStock}
        onDecrement={decrement}
        onRemove={removeLine}
        onVoid={openVoidTarget}
        onNoteChange={setLineNote}
        sendState={lineSendState(line, {
          sending: busyAction === 'send' || queueSyncing,
          kitchen: kitchenStatus,
        })}
      />
    ),
    [
      decrement,
      formatMoney,
      hasTables,
      incrementWithinStock,
      isTableOpen,
      openVoidTarget,
      removeLine,
      selectedLineId,
      setLineNote,
      showRequestOnly,
      toggleLineSelect,
      busyAction,
      queueSyncing,
      kitchenStatus,
    ],
  );

  const fireCourseFromBoard = useFireCourseFromBoard({
    busyAction,
    ticketSyncing,
    connectionOk,
    selectedTable,
    lastSendAtRef,
    lastSendTableRef,
    setBusyAction,
    coversKnownRef,
    runKitchenFire,
    t,
  });

  const lockOrderScroll =
    !showPayment &&
    (ticketSyncing ||
      busyAction === 'send' ||
      busyAction === 'void' ||
      busyAction === 'request');

  useEffect(() => {
    if (!lockOrderScroll) return;
    const html = document.documentElement;
    const body = document.body;
    const prevHtmlOverflow = html.style.overflow;
    const prevBodyOverflow = body.style.overflow;
    const prevHtmlOverscroll = html.style.overscrollBehavior;
    const prevBodyOverscroll = body.style.overscrollBehavior;
    html.style.overflow = 'hidden';
    body.style.overflow = 'hidden';
    html.style.overscrollBehavior = 'none';
    body.style.overscrollBehavior = 'none';
    const preventScroll = (e: Event) => {
      e.preventDefault();
    };
    document.addEventListener('touchmove', preventScroll, { passive: false });
    document.addEventListener('wheel', preventScroll, { passive: false });
    return () => {
      html.style.overflow = prevHtmlOverflow;
      body.style.overflow = prevBodyOverflow;
      html.style.overscrollBehavior = prevHtmlOverscroll;
      body.style.overscrollBehavior = prevBodyOverscroll;
      document.removeEventListener('touchmove', preventScroll);
      document.removeEventListener('wheel', preventScroll);
    };
  }, [lockOrderScroll]);

  const cachedTicket =
    selectedTable && isTableOpen
      ? peekTableBill(selectedTable.area, selectedTable.label)
      : null;
  const shouldBlockForLoading =
    !cachedTicket &&
    lines.length === 0 &&
    categories.length === 0 &&
    (!openLoaded || !ticketLoaded);

  if (shouldBlockForLoading) {
    if (openLoadError) {
      return <PageSpinner message={t(`order.loadErrors.${openLoadError}`)} />;
    }
    return (
      <div
        className="grid grid-cols-2 gap-2 p-3 sm:grid-cols-3"
        aria-busy="true"
        aria-live="polite"
      >
        <span className="sr-only">{t('order.loadingTicket')}</span>
        {Array.from({ length: 8 }, (_, i) => (
          <Skeleton key={i} className="h-28" />
        ))}
      </div>
    );
  }

  const columnMenu = menuLayout === 'column';
  const catClass = columnMenu ? 'pos-menu-cat--rail' : 'pos-menu-cat--grid';
  const favouriteCount = categories.reduce((n, c) => {
    for (const item of c.items) {
      if (favouriteSkus.includes(item.sku)) n += 1;
    }
    return n;
  }, 0);
  const renderCategoryCard = (card: {
    key: number;
    active: boolean;
    color: string;
    icon: CategoryIconId;
    name: string;
    count: number;
    onClick: () => void;
  }) => {
    const glyph = (
      <CategoryGlyph id={card.icon} className="pos-menu-cat-icon" />
    );
    return (
      <button
        key={card.key}
        type="button"
        onClick={card.onClick}
        className={`pos-menu-cat ${catClass} ${
          card.active ? 'pos-menu-cat--active' : ''
        }`}
        style={
          columnMenu
            ? (() => {
                // The rail keeps its own row look; only the icon takes the colour.
                const accent = categoryAccent(card.color, uiTheme);
                return accent
                  ? ({ '--cat-accent': accent } as React.CSSProperties)
                  : undefined;
              })()
            : (categoryCardStyle(card.color, uiTheme) as React.CSSProperties)
        }
      >
        {columnMenu ? (
          <span className="pos-menu-cat-label">
            {glyph}
            <span className="min-w-0 line-clamp-2">{card.name}</span>
          </span>
        ) : (
          <>
            {glyph}
            <span className="pos-menu-cat-copy">
              <span className="pos-menu-cat-name">{card.name}</span>
              <span className="pos-menu-cat-count">
                {t('order.categoryItems', { count: card.count })}
              </span>
            </span>
          </>
        )}
      </button>
    );
  };
  // Phone layout is a stack, not two columns. The ticket opens as a sheet
  // so the menu stays mounted underneath. Floor "Pay ticket" skips the menu.
  const ticketInSheet =
    !twoPane && !preferTicketView && mobilePane === 'ticket';
  const showMenuPane =
    !preferTicketView && (twoPane || mobilePane === 'menu' || ticketInSheet);
  const showTicketPane = preferTicketView || twoPane || mobilePane === 'ticket';

  async function sendTicket() {
    if (busyAction != null || ticketSyncing) return;
    if (billUnknown) return;
    // A colleague's table: items go to the owner as a request instead.
    if (showRequestOnly) return;
    if (!selectedTable) {
      setPendingAction('send');
      navigate('/app/tables');
      return;
    }
    // Ask for covers only if table is not marked as open (green)
    if (!isOpen(selectedTable.area, selectedTable.label)) {
      setCoversMode('openAndSend');
      setCoversValue(seatsForTable(selectedTable.area, selectedTable.label));
      setPrintStationTickets(true);
      setShowCovers(true);
      return;
    }
    if (!connectionOk) {
      toast.warn(t('order.networkSlow'));
      return;
    }
    lastSendAtRef.current = Date.now();
    lastSendTableRef.current = {
      area: selectedTable.area,
      label: selectedTable.label,
    };
    setBusyAction('send');
    try {
      const lastCovers =
        typeof coversKnown === 'number'
          ? coversKnown
          : await window.api.covers.getLast(
              selectedTable.area,
              selectedTable.label,
            );
      if (!user?.id) return;
      const fired = await runKitchenFire({
        covers: lastCovers ?? null,
        firstSend: false,
        printKitchen: true,
      });
      if (!fired.ok) return;
      // Mark table open optimistically. Do not queue another open:true —
      // a handed-off copy of that write replays after Pay and leaves a
      // red table with no ticket, only the timer.
      setOpen(selectedTable.area, selectedTable.label, true);
      void retireQueuedTableOpen(selectedTable.area, selectedTable.label);
    } catch (e: any) {
      const status = Number(e?.status || 0);
      const isAuth = status === 401;
      const isAbort = String(e?.name || '') === 'AbortError';
      const isType = e instanceof TypeError;
      const title = isAuth
        ? t('order.toastSendBlockedSignedOut')
        : isAbort
          ? t('order.toastSendTimedOut')
          : isType
            ? t('order.toastCantReachHost')
            : t('order.toastSendFailed');
      toast.error(errorMessage(e, t('order.toastTryAgain')), { title });
      if (typeof console !== 'undefined')
        console.warn('[print/ticket] failed:', e);
    } finally {
      setBusyAction(null);
    }
  }

  return (
    <div className="pos-order-layout relative flex h-full min-h-0 min-w-0 w-full flex-col gap-3">
      {lockOrderScroll ? (
        <PageSpinner
          variant="lock"
          message={
            ticketSyncing
              ? t('order.syncingTicket')
              : busyAction === 'send'
                ? t('order.sendingOrder')
                : busyAction === 'void'
                  ? t('order.voiding')
                  : busyAction === 'request'
                    ? t('order.sending')
                    : t('order.pleaseWait')
          }
        />
      ) : null}
      {/* Mobile: switch between Menu and Ticket to avoid cramped 3-column layout */}
      <div className="pane:hidden pos-surface-panel flex items-center gap-1.5 rounded-[0.85rem] p-1.5">
        {hasTables ? (
          // Back to the floor, named after the table: the table name was
          // otherwise only in the search placeholder, and adding to the
          // wrong table is the costly mistake here.
          <button
            className={
              selectedTable?.label
                ? 'pos-order-backtable'
                : 'pos-ticket-iconbtn'
            }
            onClick={() => navigate('/app/tables')}
            type="button"
            aria-label={
              selectedTable?.label
                ? `${t('order.backToTables')}: ${t('tables.tableLabel', {
                    label: selectedTable.label,
                  })}`
                : t('order.backToTables')
            }
            title={t('order.backToTables')}
          >
            <IconChevronLeft className="size-4 shrink-0" />
            {selectedTable?.label ? (
              <span className="min-w-0 truncate">{selectedTable.label}</span>
            ) : null}
          </button>
        ) : null}
        <div className="pos-segmented flex-1 !rounded-[0.7rem] p-1">
          <button
            className={`pos-segment flex-1 ${mobilePane === 'menu' ? 'pos-segment--active' : ''}`}
            onClick={() => setMobilePane('menu')}
            type="button"
          >
            {t(hasTables ? 'order.menu' : 'order.catalog')}
          </button>
          <button
            className={`pos-segment flex-1 ${mobilePane === 'ticket' ? 'pos-segment--active' : ''}`}
            onClick={() => setMobilePane('ticket')}
            type="button"
          >
            {lines.length - pendingRequestCount > 0
              ? t(hasTables ? 'order.ticketCount' : 'order.cartCount', {
                  count: lines.length - pendingRequestCount,
                })
              : t(hasTables ? 'order.ticket' : 'order.cart')}
            {pendingRequestCount > 0
              ? ` · ${t('order.requestPendingCount', { count: pendingRequestCount })}`
              : ''}
          </button>
        </div>
      </div>

      <OrderMenuPane
        showMenuPane={showMenuPane}
        ticketLoaded={ticketLoaded}
        categories={categories}
        t={t}
        hasTables={hasTables}
        selectedTable={selectedTable}
        columnMenu={columnMenu}
        menuLayout={menuLayout}
        setMenuLayout={setMenuLayout}
        menuLevel={menuLevel}
        setSelectedCatId={setSelectedCatId}
        setMenuLevel={setMenuLevel}
        selectedCatId={selectedCatId}
        selected={selected}
        commentPresets={commentPresets}
        customCommentButtons={customCommentButtons}
        catGridWide={catGridWide}
        itemGridMid={itemGridMid}
        renderCategoryCard={renderCategoryCard}
        favouriteCount={favouriteCount}
        uiTheme={uiTheme}
        ticketSyncing={ticketSyncing}
        busyAction={busyAction}
        appendOrderComment={appendOrderComment}
        setCustomCommentInput={setCustomCommentInput}
        setCustomCommentOpen={setCustomCommentOpen}
        fav={fav}
        user={user}
        categoryColorById={categoryColorById}
        qtyBySku={qtyBySku}
        removeOneOfSku={removeOneOfSku}
        twoPane={twoPane}
        menuTileLabels={menuTileLabels}
        addMenuItemToSale={addMenuItemToSale}
        toggleFavSku={toggleFavSku}
        formatMoney={formatMoney}
        activeLines={activeLines}
        menuBarPulse={menuBarPulse}
        setMobilePane={setMobilePane}
        totals={totals}
        canSendHere={hasTables && hasUnsentItems && !showRequestOnly}
        connectionOk={connectionOk}
        billUnknown={billUnknown}
        sendTicket={sendTicket}
      />

      <OrderTicketPane
        showTicketPane={showTicketPane}
        ticketInSheet={ticketInSheet}
        selectedTable={selectedTable}
        t={t}
        hasTables={hasTables}
        setMobilePane={setMobilePane}
        preferTicketView={preferTicketView}
        isOpen={isOpen}
        openedAtMs={openedAtMs}
        isTableOpen={isTableOpen}
        addMode={addMode}
        setAddMode={setAddMode}
        canEditCovers={canEditCovers}
        setCoversMode={setCoversMode}
        setCoversValue={setCoversValue}
        coversKnown={coversKnown}
        setShowCovers={setShowCovers}
        canTransfer={canTransfer}
        setTransferDestLoading={setTransferDestLoading}
        setShowTransfer={setShowTransfer}
        lockOrderScroll={lockOrderScroll}
        billUpdating={billUpdating}
        billUnknown={billUnknown}
        billOffline={billOffline}
        setTicketReloadNonce={setTicketReloadNonce}
        busyAction={busyAction}
        connectionOk={connectionOk}
        ticketSyncing={ticketSyncing}
        printSeatBill={printSeatBill}
        fireCourseFromBoard={fireCourseFromBoard}
        renderTicketLine={renderTicketLine}
        lines={lines}
        formatMoney={formatMoney}
        showRequestOnly={showRequestOnly}
        selectedLineId={selectedLineId}
        toggleLineSelect={toggleLineSelect}
        incrementWithinStock={incrementWithinStock}
        decrement={decrement}
        removeLine={removeLine}
        openVoidTarget={openVoidTarget}
        setLineNote={setLineNote}
        queueSyncing={queueSyncing}
        kitchenStatus={kitchenStatus}
        showOrderNote={showOrderNote}
        orderNote={orderNote}
        ownerId={ownerId}
        user={user}
        setOrderNote={setOrderNote}
        totals={totals}
        vatEnabled={vatEnabled}
        serviceChargeCfg={serviceChargeCfg}
        applyServiceCharge={applyServiceCharge}
        serviceChargeAmount={serviceChargeAmount}
        posCurrency={posCurrency}
        requestLocked={requestLocked}
        setBusyAction={setBusyAction}
        setRequestLocked={setRequestLocked}
        hasUnsentItems={hasUnsentItems}
        activeLines={activeLines}
        ticketFullySettled={ticketFullySettled}
        requestClearConfirm={requestClearConfirm}
        approvalsCfg={approvalsCfg}
        requestAdminApproval={requestAdminApproval}
        setOpen={setOpen}
        clear={clear}
        setShowOrderNote={setShowOrderNote}
        sendTicket={sendTicket}
        payBlockedReason={payBlockedReason}
        setSelectedTable={setSelectedTable}
        setPendingAction={setPendingAction}
        navigate={navigate}
        ensureStoreTillOpen={ensureStoreTillOpen}
        openPaymentUi={openPaymentUi}
      />

      <OrderPaymentSheet
        showPayment={showPayment}
        selectedTable={selectedTable}
        busyAction={busyAction}
        vatEnabled={vatEnabled}
        t={t}
        paySlow={paySlow}
        hasTables={hasTables}
        coversKnown={coversKnown}
        addMode={addMode}
        payingSeatName={payingSeatName}
        seatPayRows={seatPayRows}
        paySeatId={paySeatId}
        seats={seats}
        lines={lines}
        payLines={payLines}
        totals={totals}
        serviceChargeCfg={serviceChargeCfg}
        serviceChargeAmount={serviceChargeAmount}
        applyServiceCharge={applyServiceCharge}
        discountAmount={discountAmount}
        discountType={discountType}
        discountValue={discountValue}
        discountReason={discountReason}
        totalDue={totalDue}
        eurDue={eurDue}
        eurExchangeRate={eurExchangeRate}
        splitGuestCount={splitGuestCount}
        split={split}
        eurPerPerson={eurPerPerson}
        paymentMethod={paymentMethod}
        formatMoney={formatMoney}
        posCurrency={posCurrency}
        printReceipt={printReceipt}
        approvalsCfg={approvalsCfg}
        serviceChargeConfiguredAmount={serviceChargeConfiguredAmount}
        connectionOk={connectionOk}
        chargeTotal={chargeTotal}
        tipAmount={tipAmount}
        eurQuoteRate={eurQuoteRate}
        cashLimit={cashLimit}
        fiscalRefusal={fiscalRefusal}
        requestManagerApproval={requestManagerApproval}
        setFiscalRefusal={setFiscalRefusal}
        setShowPayment={setShowPayment}
        setPaySeatId={setPaySeatId}
        setDiscountType={setDiscountType}
        setDiscountValue={setDiscountValue}
        setApplyServiceCharge={setApplyServiceCharge}
        setDiscountReason={setDiscountReason}
        setSplitGuestCount={setSplitGuestCount}
        setPaymentMethod={setPaymentMethod}
        splitCard={splitCard}
        tipInput={tipInput}
        tipMode={tipMode}
        tipMethod={tipMethod}
        setTipInput={setTipInput}
        setTipMode={setTipMode}
        setTipMethod={setTipMethod}
        setCashTendered={setCashTendered}
        setSplitCard={setSplitCard}
        setPrintReceipt={setPrintReceipt}
        formatAmount={formatAmount}
        setBusyAction={setBusyAction}
        ensureStoreTillOpen={ensureStoreTillOpen}
        totalBeforeDiscount={totalBeforeDiscount}
        orderNote={orderNote}
        user={user}
        cashTendered={cashTendered}
        markLinesAsPaid={markLinesAsPaid}
        setOpen={setOpen}
        clear={clear}
        setOrderNote={setOrderNote}
      />

      <TransferTableModal
        showTransfer={showTransfer}
        selectedTable={selectedTable}
        user={user}
        t={t}
        transferBusy={transferBusy}
        setShowTransfer={setShowTransfer}
        transferMode={transferMode}
        setTransferMode={setTransferMode}
        setTransferError={setTransferError}
        setTransferDestLoading={setTransferDestLoading}
        transferUsers={transferUsers}
        transferClockOn={transferClockOn}
        onShiftUserIds={onShiftUserIds}
        transferToUserId={transferToUserId}
        setTransferToUserId={setTransferToUserId}
        transferSectionNames={transferSectionNames}
        transferToArea={transferToArea}
        setTransferToArea={setTransferToArea}
        setTransferToLabel={setTransferToLabel}
        transferDestTableOptions={transferDestTableOptions}
        transferToLabel={transferToLabel}
        transferDestLoading={transferDestLoading}
        transferError={transferError}
        canTransfer={canTransfer}
        setTransferBusy={setTransferBusy}
        isOpen={isOpen}
        transferringFromRef={transferringFromRef}
        setOpen={setOpen}
        setSelectedTable={setSelectedTable}
        refreshTableOwner={refreshTableOwner}
      />

      <GuestCountSheet
        showCovers={showCovers}
        selectedTable={selectedTable}
        coversMode={coversMode}
        t={t}
        busyAction={busyAction}
        setShowCovers={setShowCovers}
        coversValue={coversValue}
        setCoversValue={setCoversValue}
        printStationTickets={printStationTickets}
        setPrintStationTickets={setPrintStationTickets}
        canEditCovers={canEditCovers}
        setCoversKnown={setCoversKnown}
        setBusyAction={setBusyAction}
        lastSendAtRef={lastSendAtRef}
        lastSendTableRef={lastSendTableRef}
        suppressFreeOnEmptyRef={suppressFreeOnEmptyRef}
        setOpen={setOpen}
        user={user}
        runKitchenFire={runKitchenFire}
      />

      {clearConfirm && (
        <Sheet
          open
          title={
            clearConfirm.voiding
              ? t('order.voidTicketConfirmTitle')
              : t('order.clearTicketConfirmTitle')
          }
          onClose={() => resolveClearConfirm(false)}
        >
          <p className="mb-4 text-center text-sm text-[color:var(--pos-fg-muted)]">
            {clearConfirm.voiding && selectedTable
              ? t('order.voidTicketConfirmBody', {
                  area: selectedTable.area,
                  label: selectedTable.label,
                })
              : t('order.clearTicketConfirmBody')}
          </p>
          <div className="mt-2 flex gap-2">
            <button
              type="button"
              className="pos-ticket-tool"
              autoFocus
              onClick={() => resolveClearConfirm(false)}
            >
              {t('common.cancel')}
            </button>
            <button
              type="button"
              className="pos-ticket-pay pos-ticket-pay--danger !w-auto flex-1"
              onClick={() => resolveClearConfirm(true)}
            >
              {clearConfirm.voiding ? t('order.voidTicket') : t('order.clear')}
            </button>
          </div>
        </Sheet>
      )}

      <VoidLineSheet
        voidTarget={voidTarget}
        selectedTable={selectedTable}
        t={t}
        ticketSyncing={ticketSyncing}
        setVoidTarget={setVoidTarget}
        user={user}
        approvalsCfg={approvalsCfg}
        requestAdminApproval={requestAdminApproval}
        hydrateGenRef={hydrateGenRef}
        markLineVoided={markLineVoided}
        setOpen={setOpen}
      />

      {customCommentOpen && (
        <Sheet
          open
          title={t('order.writeComment')}
          onClose={() => setCustomCommentOpen(false)}
        >
          <textarea
            ref={customCommentInputRef}
            className="pos-input mb-3 min-h-[80px] resize-y"
            placeholder={t('order.writeCommentPlaceholder')}
            value={customCommentInput}
            autoFocus
            onChange={(e) => setCustomCommentInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                const text = customCommentInput.trim();
                if (!text) return;
                appendCustomCommentButton(text);
                setCustomCommentInput('');
                customCommentInputRef.current?.focus();
              }
            }}
          />
          <div className="flex gap-2">
            <button
              type="button"
              className="pos-ticket-tool"
              onClick={() => setCustomCommentOpen(false)}
            >
              {t('common.close')}
            </button>
            <button
              type="button"
              className="pos-ticket-pay !w-auto flex-1"
              onClick={() => {
                const text = customCommentInput.trim();
                if (!text) return;
                appendCustomCommentButton(text);
                setCustomCommentInput('');
                customCommentInputRef.current?.focus();
              }}
            >
              {t('order.writeCommentAdd')}
            </button>
          </div>
        </Sheet>
      )}

      <WeightModal
        weightModal={weightModal}
        setWeightModal={setWeightModal}
        setWeightInput={setWeightInput}
        setWeightUnit={setWeightUnit}
        t={t}
        weightInput={weightInput}
        weightUnit={weightUnit}
        addItem={addItem}
        addMode={addMode}
        activeCourseId={activeCourseId}
        activeSeatId={activeSeatId}
      />

      <ManagerApprovalModal
        approvalModal={approvalModal}
        t={t}
        setApprovalModal={setApprovalModal}
        approvalResolveRef={approvalResolveRef}
        approvalPurposeRef={approvalPurposeRef}
        approvalPinError={approvalPinError}
      />
    </div>
  );
}
