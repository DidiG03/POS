import { useTranslation } from 'react-i18next';
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent,
} from 'react';
import { useNavigate } from 'react-router-dom';
import { loadPosRealtimeSync } from '../../utils/loadPosRealtimeSync';
import { initRendererSentry } from '../../utils/sentryBrowser';
import { BrandMark } from '../../components/BrandMark';
import { Button } from '../../components/ui/Button';
import { PageSpinner } from '../../components/PageSpinner';
import { ALL_KDS_STATIONS, kdsStationLabel } from '@shared/kdsStations';
import {
  loadKdsDisplayStation,
  saveKdsDisplayStation,
  loadKdsTheme,
  saveKdsTheme,
  loadKdsCooker,
  saveKdsCooker,
  type KdsTheme,
} from '../../utils/kdsDisplayConfig';

import { kdsNoteFlags, kdsTimerThresholds } from '@shared/kdsTimerUrgency';
import {
  COLUMN_GAP_PX,
  columnWidthForContainer,
  maxColumnsForWidth,
  paginateTicketBlocks,
  withCardChrome,
} from './kdsPagination';
import {
  clampKdsDevMenuPos,
  KDS_DEV_BUMP_MENU,
  kdsItemIsBumpable,
} from './kdsDevBumpMenu';
import i18n from '../../i18n/config';

import { useSessionStore } from '../../stores/session';
import {
  KDS_PAIRING_REQUIRED_EVENT,
  isKdsApp,
  kdsShouldShowPairing,
  readKdsDeviceToken,
} from '../../utils/kdsPairing';
import { IconChevronLeft, IconChevronRight } from '../../components/icons';
import {
  Station,
  Tab,
  KdsTicketDetail,
  KdsTicket,
  estimateTicketBlocks,
  countTicketsOnPages,
  KdsDevBumpMenu,
  kdsChime,
} from './kds/kdsTickets';
import { KdsTicketSummary } from './kds/KdsTicketSummary';
import { KdsTicketList } from './kds/KdsTicketList';
import { KdsSettingsPanel } from './kds/KdsSettingsPanel';
import { useKdsKeyboard } from './kds/useKdsKeyboard';
import { useKdsFeed } from './kds/useKdsFeed';
import { useBumpItem } from './kds/useBumpItem';
import { useBumpTicket } from './kds/useBumpTicket';
import { errorMessage } from '../../utils/errorMessage';

export default function KdsPage() {
  const navigate = useNavigate();
  const { t: tr } = useTranslation();
  useEffect(() => {
    void loadPosRealtimeSync();
    initRendererSentry();
  }, []);
  const initialStation = loadKdsDisplayStation();
  const [station, setStationState] = useState<Station>(initialStation);
  const [theme, setThemeState] = useState<KdsTheme>(() => loadKdsTheme());
  const [cooker, setCookerState] = useState<boolean>(() => loadKdsCooker());
  const cookerRef = useRef<boolean>(cooker);
  const [tab, setTab] = useState<Tab>('NEW');
  const [tickets, setTickets] = useState<KdsTicket[]>([]);
  /** The venue's ticket-age times and sounds, re-read on any settings change. */
  const [ageTh, setAgeTh] = useState(() => kdsTimerThresholds({}));
  const soundsRef = useRef({ newTicket: false, rush: false });
  useEffect(() => {
    const load = () =>
      void window.api.settings
        .get()
        .then((s: any) => {
          setAgeTh(kdsTimerThresholds(s));
          soundsRef.current = {
            newTicket: s?.kds?.soundNewTicket === true,
            rush: s?.kds?.soundRush === true,
          };
        })
        .catch(() => undefined);
    load();
    window.addEventListener('pos:settingsChanged', load);
    return () => window.removeEventListener('pos:settingsChanged', load);
  }, []);
  // A sound for tickets that just arrived (and a stronger one for rush),
  // when the venue switched it on. Never for the first board after opening.
  const seenTicketIds = useRef<Set<number> | null>(null);
  useEffect(() => {
    const ids = new Set(tickets.map((x) => x.ticketId));
    const seen = seenTicketIds.current;
    seenTicketIds.current = ids;
    if (!seen) return;
    const fresh = tickets.filter((x) => !seen.has(x.ticketId));
    if (!fresh.length) return;
    const rush = fresh.some((x) => kdsNoteFlags(x.note).rush);
    if (rush && soundsRef.current.rush) kdsChime(true);
    else if (soundsRef.current.newTicket) kdsChime(false);
  }, [tickets]);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState<string | null>(null);
  // The till asks this display for its pairing code (401 on `/kds/*`), or
  // it has never been paired: no device token and no staff session.
  const [needsPairing, setNeedsPairing] = useState(() =>
    kdsShouldShowPairing({
      kdsApp: isKdsApp(),
      hasDeviceToken: Boolean(readKdsDeviceToken()),
      hasSession: Boolean(useSessionStore.getState().sessionToken),
    }),
  );
  useEffect(() => {
    const onPairingRequired = () => {
      setNeedsPairing(true);
      setLoading(false);
    };
    window.addEventListener(KDS_PAIRING_REQUIRED_EVENT, onPairingRequired);
    return () =>
      window.removeEventListener(KDS_PAIRING_REQUIRED_EVENT, onPairingRequired);
  }, []);
  const [pairCode, setPairCode] = useState('');
  const [pairBusy, setPairBusy] = useState(false);
  const [pairErr, setPairErr] = useState<string | null>(null);
  // Manager PIN asked for by "Clear Done" (QA round 6, #8); null = closed.
  const [clearPin, setClearPin] = useState<{
    pin: string;
    err: string | null;
    busy: boolean;
  } | null>(null);
  const bumping = useRef<Set<number>>(new Set());
  const bumpingItems = useRef<Set<string>>(new Set());
  const errRef = useRef<string | null>(null);
  const ticketsRef = useRef<KdsTicket[]>([]);
  const tabRef = useRef<Tab>('NEW');
  const stationRef = useRef<Station>(initialStation);
  const selectedIdxRef = useRef(0);
  const selectedItemIdxRef = useRef<number | null>(null);
  const ticketListRef = useRef<HTMLDivElement | null>(null);
  const ticketBoardRef = useRef<HTMLDivElement | null>(null);
  const pageRef = useRef<HTMLDivElement | null>(null);
  const [selectedIdx, setSelectedIdx] = useState(0);
  const [selectedItemIdx, setSelectedItemIdx] = useState<number | null>(null);
  const [listPage, setListPage] = useState(0);
  const listPageRef = useRef(0);
  const ticketPagesRef = useRef<number[][]>([]);
  const prevSelectedIdxForPageRef = useRef(0);
  const [boardSize, setBoardSize] = useState({ width: 0, height: 0 });
  /** Real rendered block heights (keyed by ticketId) for accurate paging. */
  const measuredBlocksRef = useRef<Map<number, number[]>>(new Map());
  const [measureVersion, setMeasureVersion] = useState(0);
  const [ticketSummary, setTicketSummary] = useState<KdsTicketDetail | null>(
    null,
  );
  const [ticketSummaryLoading, setTicketSummaryLoading] = useState(false);
  const ticketSummaryRef = useRef<KdsTicketDetail | null>(null);
  const ticketSummaryLoadingRef = useRef(false);
  const [enabledStations, setEnabledStations] = useState<Station[]>(() => [
    ...ALL_KDS_STATIONS,
  ]);
  const [kdsHostEnabled, setKdsHostEnabled] = useState(true);
  const [updateChecking, setUpdateChecking] = useState(false);
  const [updateMessage, setUpdateMessage] = useState<string | null>(null);
  const [devBumpMenu, setDevBumpMenu] = useState<KdsDevBumpMenu | null>(null);
  const devBumpMenuRef = useRef<HTMLDivElement | null>(null);

  const kdsUpdater = () =>
    (window as any).kdsApp?.updater ?? (window as any).api?.updater;

  const handleCheckForUpdates = useCallback(async () => {
    const updater = kdsUpdater();
    if (!updater?.checkForUpdates) {
      setUpdateMessage(tr('kds.updatesOnlyInApp'));
      return;
    }
    setUpdateChecking(true);
    setUpdateMessage(null);
    try {
      const result = await updater.checkForUpdates();
      if (result?.error) {
        setUpdateMessage(result.error);
        return;
      }
      await new Promise((r) => setTimeout(r, 1200));
      const status = await updater.getUpdateStatus?.();
      if (status?.downloaded && status.updateInfo?.version) {
        setUpdateMessage(
          tr('kds.updateReady', { version: status.updateInfo.version }),
        );
      } else if (status?.hasUpdate && status.updateInfo?.version) {
        setUpdateMessage(
          tr('kds.updateDownloading', { version: status.updateInfo.version }),
        );
      } else {
        setUpdateMessage(tr('kds.upToDate'));
      }
    } catch (e: any) {
      setUpdateMessage(errorMessage(e, tr('kds.updateCheckFailed')));
    } finally {
      setUpdateChecking(false);
    }
  }, []);

  const handleQuitKds = useCallback(async () => {
    try {
      await (window as any).kdsApp?.quit?.();
    } catch {
      // ignore
    }
  }, []);

  const setStation = useCallback((next: Station) => {
    setStationState(next);
    stationRef.current = next;
    saveKdsDisplayStation(next);
  }, []);
  const setTheme = useCallback((next: KdsTheme) => {
    setThemeState(next);
    saveKdsTheme(next);
  }, []);
  // Local role only: mark THIS screen as the cooker (cook's station) vs the
  // main pickup screen. The two-stage flow itself is always on (product
  // default), so this just picks which view this device shows.
  const setCooker = useCallback((next: boolean) => {
    setCookerState(next);
    cookerRef.current = next;
    saveKdsCooker(next);
  }, []);
  useEffect(() => {
    cookerRef.current = cooker;
  }, [cooker]);
  // Keep the station selector in sync with the host's admin setting. If the
  // station this screen is showing gets disabled, fall back to the first
  // enabled one so the display never gets stuck on a station with no orders.
  useEffect(() => {
    let alive = true;
    const load = async () => {
      try {
        const res = await window.api.kds.getEnabledStations();
        const list = Array.isArray(res?.stations)
          ? (res.stations as Station[])
          : [];
        const enabled = ALL_KDS_STATIONS.filter((s) => list.includes(s));
        if (!alive) return;
        setKdsHostEnabled(res?.enabled !== false);
        setEnabledStations(enabled);
        if (enabled.length > 0 && !enabled.includes(stationRef.current)) {
          setStation(enabled[0]);
        }
      } catch {
        /* keep last-known stations */
      }
    };
    void load();
    const id = setInterval(load, 15000);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, [setStation]);
  useEffect(() => {
    errRef.current = err;
  }, [err]);
  useEffect(() => {
    ticketsRef.current = tickets;
    if (tickets.length === 0) {
      setSelectedIdx(0);
      selectedIdxRef.current = 0;
      setSelectedItemIdx(null);
      selectedItemIdxRef.current = null;
      return;
    }
    if (selectedIdxRef.current >= tickets.length) {
      const next = tickets.length - 1;
      setSelectedIdx(next);
      selectedIdxRef.current = next;
      setSelectedItemIdx(null);
      selectedItemIdxRef.current = null;
    }
  }, [tickets]);
  useEffect(() => {
    tabRef.current = tab;
  }, [tab]);
  useEffect(() => {
    stationRef.current = station;
  }, [station]);
  useEffect(() => {
    selectedIdxRef.current = selectedIdx;
  }, [selectedIdx]);
  useEffect(() => {
    selectedItemIdxRef.current = selectedItemIdx;
  }, [selectedItemIdx]);
  useEffect(() => {
    ticketSummaryRef.current = ticketSummary;
  }, [ticketSummary]);
  useEffect(() => {
    ticketSummaryLoadingRef.current = ticketSummaryLoading;
  }, [ticketSummaryLoading]);
  useEffect(() => {
    setSelectedIdx(0);
    selectedIdxRef.current = 0;
    setSelectedItemIdx(null);
    selectedItemIdxRef.current = null;
    setListPage(0);
    listPageRef.current = 0;
    prevSelectedIdxForPageRef.current = 0;
  }, [tab, station]);

  useEffect(() => {
    listPageRef.current = listPage;
  }, [listPage]);

  useEffect(() => {
    const el = ticketBoardRef.current;
    if (!el) return;
    const update = () => {
      setBoardSize({ width: el.clientWidth, height: el.clientHeight });
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    window.addEventListener('resize', update);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', update);
    };
  }, [tab, loading]);

  const ticketPages = useMemo(() => {
    if (tickets.length === 0) return [];
    if (boardSize.width <= 0 || boardSize.height <= 0)
      return [tickets.map((_, i) => i)];
    const blocks = tickets.map((t) => {
      const measured = measuredBlocksRef.current.get(t.ticketId);
      return measured && measured.length > 0
        ? measured
        : estimateTicketBlocks(t);
    });
    const maxCols = maxColumnsForWidth(boardSize.width);
    // Small epsilon guards against sub-pixel rounding spilling into a hidden
    // extra column (which would clip orders).
    const colHeight = Math.max(120, boardSize.height - 4);
    return paginateTicketBlocks(blocks, maxCols, colHeight);
    // measureVersion bumps when rendered block heights change, so the packer
    // re-runs with real measurements instead of the rough estimate.
  }, [tickets, boardSize.width, boardSize.height, measureVersion]);

  useEffect(() => {
    ticketPagesRef.current = ticketPages;
  }, [ticketPages]);

  useEffect(() => {
    setListPage((p) => Math.min(p, Math.max(0, ticketPages.length - 1)));
  }, [ticketPages.length]);

  useEffect(() => {
    if (ticketPages.length === 0) return;
    if (selectedIdx === prevSelectedIdxForPageRef.current) return;
    prevSelectedIdxForPageRef.current = selectedIdx;
    const pageForSelected = ticketPages.findIndex((page) =>
      page.includes(selectedIdx),
    );
    if (pageForSelected >= 0) {
      setListPage(pageForSelected);
    }
  }, [selectedIdx, ticketPages]);

  const visibleTicketIndices = ticketPages[listPage] ?? [];
  const remainingTicketCount = countTicketsOnPages(ticketPages, listPage + 1);
  const previousTicketCount = ticketPages
    .slice(0, listPage)
    .reduce((sum, p) => sum + p.length, 0);
  const totalPages = ticketPages.length;
  const colWidth =
    boardSize.width > 0 ? columnWidthForContainer(boardSize.width) : 320;

  // Measure the actually-rendered ticket heights and feed them back into the
  // packer. The first render uses the estimate; once real heights are known
  // the page re-packs so columns fill correctly before breaking to a new page.
  useEffect(() => {
    const root = ticketListRef.current;
    if (!root) return;
    let changed = false;
    const nodes = root.querySelectorAll<HTMLElement>('[data-kds-ticket-idx]');
    nodes.forEach((el) => {
      const idx = Number(el.getAttribute('data-kds-ticket-idx'));
      const t = tickets[idx];
      if (!t) return;
      // Measure each non-fragmenting leaf block (header, note, item rows) in
      // flow order. A ticket itself may be split across columns, so its own
      // offsetHeight is unreliable — but its children render whole, so the
      // per-block list lets the packer simulate the column flow exactly.
      const head = el.querySelector<HTMLElement>('[data-kds-ticket-head]');
      const note = el.querySelector<HTMLElement>('[data-kds-ticket-note]');
      const rows = el.querySelectorAll<HTMLElement>('[data-kds-item-idx]');
      const leaves: number[] = [];
      if (head) leaves.push(head.offsetHeight + 8); // mb-2
      if (note) leaves.push(note.offsetHeight + 8); // mb-2
      rows.forEach((r, ri) => {
        leaves.push(r.offsetHeight + (ri > 0 ? 4 : 0)); // space-y-1 gaps
      });
      if (leaves.length === 0) return;
      const blocks = withCardChrome(leaves);
      const prev = measuredBlocksRef.current.get(t.ticketId);
      const same =
        prev != null &&
        prev.length === blocks.length &&
        prev.every((v, k) => Math.abs(v - blocks[k]) <= 2);
      if (!same) {
        measuredBlocksRef.current.set(t.ticketId, blocks);
        changed = true;
      }
    });
    // Drop measurements for tickets that no longer exist (kept bounded).
    if (measuredBlocksRef.current.size > tickets.length) {
      const live = new Set(tickets.map((t) => t.ticketId));
      for (const id of measuredBlocksRef.current.keys()) {
        if (!live.has(id)) measuredBlocksRef.current.delete(id);
      }
    }
    if (changed) setMeasureVersion((v) => v + 1);
  }, [visibleTicketIndices, tickets, boardSize.width, boardSize.height]);

  const clearItemSelection = useCallback(() => {
    setSelectedItemIdx(null);
    selectedItemIdxRef.current = null;
  }, []);

  /**
   * The board is written by the 3s poll, by SSE refreshes, by recall, and by
   * optimistic bumps, all concurrently. Without ordering, a slow poll landing
   * after a fast refresh puts stale tickets back on screen: fired orders
   * vanish and bumped ones reappear until the next lucky round trip. Every
   * write claims a sequence number and only the newest one is allowed to land.
   */
  const boardSeq = useRef(0);
  const claimBoardWrite = useCallback(() => ++boardSeq.current, []);
  const [ticketsNotShown, setTicketsNotShown] = useState(0);
  const commitBoard = useCallback((seq: number, rows: KdsTicket[]) => {
    if (seq !== boardSeq.current) return;
    setTickets(rows);
  }, []);
  /** Optimistic edits supersede anything already in flight. */
  const patchBoard = useCallback(
    (update: (arr: KdsTicket[]) => KdsTicket[]) => {
      claimBoardWrite();
      setTickets(update);
    },
    [claimBoardWrite],
  );

  const bumpTicket = useBumpTicket({
    tabRef,
    bumping,
    cookerRef,
    patchBoard,
    clearItemSelection,
    stationRef,
  });

  const bumpItem = useBumpItem({
    tabRef,
    cookerRef,
    bumpingItems,
    patchBoard,
    clearItemSelection,
    stationRef,
    setErr,
  });

  const bumpTicketRef = useRef(bumpTicket);
  const bumpItemRef = useRef(bumpItem);

  useEffect(() => {
    bumpTicketRef.current = bumpTicket;
  }, [bumpTicket]);
  useEffect(() => {
    bumpItemRef.current = bumpItem;
  }, [bumpItem]);

  useEffect(() => {
    setDevBumpMenu(null);
  }, [tab, station, cooker, listPage]);

  useEffect(() => {
    if (!KDS_DEV_BUMP_MENU || !devBumpMenu) return;
    const onPointerDown = (e: PointerEvent) => {
      const el = devBumpMenuRef.current;
      if (el && el.contains(e.target as Node)) return;
      setDevBumpMenu(null);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setDevBumpMenu(null);
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('keydown', onKey);
    };
  }, [devBumpMenu]);

  const openDevBumpMenu = useCallback(
    (e: MouseEvent, ticketIdx: number) => {
      if (!KDS_DEV_BUMP_MENU || tab !== 'NEW') return;
      e.preventDefault();
      e.stopPropagation();
      const node = e.target instanceof Element ? e.target : null;
      const itemEl = node?.closest('[data-kds-item-idx]');
      const rawIdx = itemEl
        ? Number(itemEl.getAttribute('data-kds-item-idx'))
        : NaN;
      const itemIdx = Number.isFinite(rawIdx) ? rawIdx : null;
      setSelectedIdx(ticketIdx);
      selectedIdxRef.current = ticketIdx;
      setSelectedItemIdx(itemIdx);
      selectedItemIdxRef.current = itemIdx;
      setDevBumpMenu({
        ...clampKdsDevMenuPos(e.clientX, e.clientY),
        ticketIdx,
        itemIdx,
      });
    },
    [tab],
  );

  useEffect(() => {
    const root = pageRef.current;
    if (!root) return;

    const refocus = () => {
      if (!document.hasFocus()) return;
      const active = document.activeElement;
      // A dialog that takes typing (the manager PIN for Clear Done).
      if (
        active instanceof HTMLElement &&
        active.closest('[data-kds-keep-focus]')
      ) {
        return;
      }
      if (
        active instanceof HTMLInputElement ||
        active instanceof HTMLTextAreaElement ||
        active instanceof HTMLSelectElement ||
        (active instanceof HTMLElement && active.isContentEditable)
      ) {
        active.blur();
      }
      if (document.activeElement !== root) {
        root.focus({ preventScroll: true });
      }
    };

    refocus();
    window.addEventListener('focus', refocus);
    document.addEventListener('pointerdown', refocus);
    const timer = window.setInterval(refocus, 4000);

    return () => {
      window.removeEventListener('focus', refocus);
      document.removeEventListener('pointerdown', refocus);
      window.clearInterval(timer);
    };
  }, []);

  const title = useMemo(() => {
    const base = tr('kds.displayTitle', {
      station: tr(`kdsSettings.station${station}`, {
        defaultValue: kdsStationLabel(station),
      }),
    });
    return cooker ? tr('kds.cookerTitle', { title: base }) : base;
  }, [station, cooker, tr]);

  useKdsFeed({
    tab,
    setLoading,
    errRef,
    setErr,
    claimBoardWrite,
    station,
    cooker,
    setTicketsNotShown,
    commitBoard,
    setNeedsPairing,
  });

  useKdsKeyboard({
    tabRef,
    ticketListRef,
    setSelectedItemIdx,
    selectedItemIdxRef,
    setTab,
    pageRef,
    ticketsRef,
    ticketSummaryRef,
    ticketSummaryLoadingRef,
    setTicketSummary,
    setTicketSummaryLoading,
    selectedIdxRef,
    setErr,
    setSelectedIdx,
    listPageRef,
    setListPage,
    ticketPagesRef,
    bumpTicketRef,
    bumpItemRef,
    stationRef,
    cookerRef,
    claimBoardWrite,
    commitBoard,
    setClearPin,
  });

  const isStandaloneKds =
    typeof window !== 'undefined' && Boolean((window as any).__KDS_APP__);
  const posHost = (window as any).__POS_HOST__ as
    | { host?: string; httpPort?: number }
    | undefined;
  const devBumpTicket =
    KDS_DEV_BUMP_MENU && tab === 'NEW' && devBumpMenu
      ? tickets[devBumpMenu.ticketIdx]
      : undefined;
  const devBumpItem =
    devBumpTicket && devBumpMenu?.itemIdx != null
      ? devBumpTicket.items[devBumpMenu.itemIdx]
      : undefined;
  const canDevBumpItem = kdsItemIsBumpable(devBumpItem, cooker);

  const submitPairing = async () => {
    const code = pairCode.trim();
    if (!code || !window.api.kds.pair) return;
    setPairBusy(true);
    setPairErr(null);
    try {
      const ok = await window.api.kds.pair(code);
      if (ok) {
        setNeedsPairing(false);
        setPairCode('');
        setLoading(true);
        window.location.reload();
      } else {
        setPairErr(i18n.t('kds.pairWrongCode'));
      }
    } catch (e: any) {
      setPairErr(
        Number(e?.status) === 429
          ? i18n.t('login.tooManyAttempts')
          : Number(e?.status) === 403
            ? i18n.t('kds.pairWrongCode')
            : errorMessage(e, i18n.t('kds.loadFailed')),
      );
    } finally {
      setPairBusy(false);
    }
  };

  const submitClearPin = async () => {
    if (!clearPin || clearPin.busy) return;
    const pin = clearPin.pin.trim();
    if (!pin) return;
    setClearPin({ ...clearPin, busy: true, err: null });
    try {
      const res = await window.api.kds.clearDone({
        station: stationRef.current,
        managerPin: pin,
      });
      if (!res?.ok) {
        setClearPin({
          pin: '',
          busy: false,
          err: res?.error || i18n.t('kds.clearPinWrong'),
        });
        return;
      }
      setClearPin(null);
      setErr(null);
      // The Done tab reloads like after any change on the till.
      window.dispatchEvent(new Event('pos:ticketsChanged'));
    } catch (e: any) {
      setClearPin({
        pin: '',
        busy: false,
        err: errorMessage(e, i18n.t('kds.clearPinWrong')),
      });
    }
  };

  const clearPinModal = clearPin ? (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 px-6"
      data-kds-keep-focus
    >
      <form
        className="flex w-full max-w-xs flex-col gap-3 rounded-xl bg-gray-900 p-5 text-gray-100"
        onSubmit={(e) => {
          e.preventDefault();
          void submitClearPin();
        }}
      >
        <div className="text-lg font-semibold">
          {i18n.t('kds.clearPinTitle')}
        </div>
        <div className="text-sm text-gray-300">
          {i18n.t('kds.clearPinHint')}
        </div>
        <input
          className="pos-input text-center tabular"
          type="password"
          inputMode="numeric"
          autoComplete="off"
          autoFocus
          value={clearPin.pin}
          onChange={(e) =>
            setClearPin({
              ...clearPin,
              pin: e.target.value.replace(/\D/g, '').slice(0, 6),
            })
          }
          aria-label={i18n.t('kds.clearPinTitle')}
        />
        {clearPin.err && (
          <div className="text-sm text-danger">{clearPin.err}</div>
        )}
        <Button
          type="submit"
          variant="primary"
          size="lg"
          block
          loading={clearPin.busy}
          disabled={!clearPin.pin.trim()}
        >
          {i18n.t('kds.clearPinSubmit')}
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="lg"
          block
          onClick={() => setClearPin(null)}
        >
          {i18n.t('common.cancel')}
        </Button>
      </form>
    </div>
  ) : null;

  if (needsPairing) {
    return (
      <div className="min-h-dvh flex items-center justify-center pos-app pos-app--auth text-gray-100 px-6">
        <form
          className="flex w-full max-w-sm flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            void submitPairing();
          }}
        >
          <BrandMark size="lg" />
          <div className="text-lg font-semibold">{i18n.t('kds.pairTitle')}</div>
          <div className="text-sm text-gray-300">{i18n.t('kds.pairHint')}</div>
          <input
            className="pos-input text-center tabular"
            inputMode="numeric"
            autoFocus
            value={pairCode}
            onChange={(e) =>
              setPairCode(
                e.target.value.replace(/[^0-9A-Za-z]/g, '').slice(0, 12),
              )
            }
            aria-label={i18n.t('kds.pairTitle')}
          />
          {pairErr && <div className="text-sm text-danger">{pairErr}</div>}
          <Button
            type="submit"
            variant="primary"
            size="lg"
            block
            loading={pairBusy}
            disabled={!pairCode.trim()}
          >
            {i18n.t('kds.pairSubmit')}
          </Button>
          {isKdsApp() ? (
            // Wrong till, or the till moved: scan the network for it again.
            <Button
              type="button"
              variant="ghost"
              size="lg"
              block
              onClick={() => navigate('/kds-setup')}
            >
              {i18n.t('kds.pairFindTill')}
            </Button>
          ) : null}
        </form>
      </div>
    );
  }

  return (
    <div
      ref={pageRef}
      data-kds-page
      data-theme={theme}
      tabIndex={-1}
      className="h-full min-h-screen bg-gray-950 text-gray-100 p-4 flex flex-col outline-none"
    >
      {clearPinModal}
      <div className="flex items-center justify-between gap-4 mb-3">
        <div className="flex items-center gap-3 min-w-0">
          <BrandMark size="sm" compact subtitle={title} />
        </div>
        <div className="flex items-center gap-2">
          <div
            className="flex overflow-hidden rounded-lg border border-gray-800 select-none"
            role="tablist"
            aria-label={tr('kds.tabs')}
          >
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'NEW'}
              onClick={() => setTab('NEW')}
              className={`px-3 py-2 text-sm font-semibold ${
                tab === 'NEW'
                  ? 'bg-success-strong text-white'
                  : 'bg-gray-900 text-gray-200 hover:bg-gray-800'
              }`}
            >
              {tr('kds.tabNew')}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'DONE'}
              onClick={() => setTab('DONE')}
              className={`px-3 py-2 text-sm font-medium ${
                tab === 'DONE'
                  ? 'bg-gray-800 text-white'
                  : 'bg-gray-900 text-gray-200 hover:bg-gray-800'
              }`}
            >
              {tr('kds.tabDone')}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'SETTINGS'}
              onClick={() => setTab('SETTINGS')}
              className={`px-3 py-2 text-sm font-medium ${
                tab === 'SETTINGS'
                  ? 'bg-accent-strong text-white'
                  : 'bg-gray-900 text-gray-200 hover:bg-gray-800'
              }`}
            >
              {tr('adminLayout.settings')}
            </button>
          </div>
        </div>
      </div>

      {err && (
        <div className="mb-3 p-3 rounded bg-danger-soft border border-danger-line text-danger text-sm">
          {err}
        </div>
      )}

      {!kdsHostEnabled && (
        <div className="mb-3 p-3 rounded bg-warning-soft border border-warning-line text-warning-on text-sm">
          {tr('kds.hostOff')}
        </div>
      )}

      {tab === 'SETTINGS' ? (
        <KdsSettingsPanel
          tr={tr}
          enabledStations={enabledStations}
          station={station}
          setStation={setStation}
          theme={theme}
          setTheme={setTheme}
          cooker={cooker}
          setCooker={setCooker}
          ageTh={ageTh}
          isStandaloneKds={isStandaloneKds}
          updateMessage={updateMessage}
          handleCheckForUpdates={handleCheckForUpdates}
          updateChecking={updateChecking}
          handleQuitKds={handleQuitKds}
          posHost={posHost}
          navigate={navigate}
        />
      ) : loading && tickets.length === 0 ? (
        <div className="relative min-h-0 flex-1 overflow-hidden">
          <PageSpinner variant="overlay" message={tr('common.loading')} />
        </div>
      ) : tickets.length === 0 ? (
        <div className="flex min-h-0 flex-1 items-center justify-center py-8">
          <BrandMark size="lg" />
        </div>
      ) : (
        <div
          ref={ticketBoardRef}
          className="relative flex-1 min-h-0 flex flex-col"
        >
          <div ref={ticketListRef} className="flex-1 min-h-0 overflow-hidden">
            <div
              className="h-full"
              style={{
                columnWidth: `${colWidth}px`,
                columnGap: `${COLUMN_GAP_PX}px`,
                columnFill: 'auto',
              }}
            >
              <KdsTicketList
                visibleTicketIndices={visibleTicketIndices}
                tickets={tickets}
                tab={tab}
                cooker={cooker}
                ageTh={ageTh}
                station={station}
                openDevBumpMenu={openDevBumpMenu}
                selectedIdx={selectedIdx}
                tr={tr}
                selectedItemIdx={selectedItemIdx}
              />
            </div>
          </div>

          {totalPages <= 1 && ticketsNotShown > 0 ? (
            <div className="pointer-events-none absolute inset-x-0 bottom-0 pb-2 text-center text-xs font-medium tabular-nums opacity-70">
              {i18n.t('kds.moreNotShown', { count: ticketsNotShown })}
            </div>
          ) : null}
          {totalPages > 1 ? (
            <div className="pointer-events-none absolute inset-x-0 bottom-0 flex items-end justify-between px-1 pb-1">
              {listPage > 0 ? (
                <button
                  type="button"
                  aria-label={tr('kds.previousPage', {
                    count: previousTicketCount,
                  })}
                  className="pointer-events-auto flex h-16 w-16 flex-col items-center justify-center rounded-full border-2 border-gray-600 bg-gray-900/95 text-white shadow-lg hover:bg-gray-800 active:scale-95"
                  onClick={() => setListPage((p) => Math.max(0, p - 1))}
                >
                  <IconChevronLeft className="h-7 w-7" />
                  {previousTicketCount > 0 ? (
                    <span className="mt-0.5 text-xs font-bold tabular-nums leading-none">
                      {previousTicketCount}
                    </span>
                  ) : null}
                </button>
              ) : (
                <span />
              )}

              <div className="pointer-events-none mb-2 text-xs font-medium tabular-nums opacity-60">
                {listPage + 1} / {totalPages}
                {ticketsNotShown > 0
                  ? ` · ${i18n.t('kds.moreNotShown', { count: ticketsNotShown })}`
                  : ''}
              </div>

              {remainingTicketCount > 0 ? (
                <button
                  type="button"
                  aria-label={tr('kds.nextPage', {
                    count: remainingTicketCount,
                  })}
                  className="pointer-events-auto flex h-16 w-16 flex-col items-center justify-center rounded-full border-2 border-success bg-success-strong text-white shadow-lg hover:bg-success-strong/85 active:scale-95"
                  onClick={() =>
                    setListPage((p) => Math.min(totalPages - 1, p + 1))
                  }
                >
                  <span className="text-lg font-bold tabular-nums leading-none">
                    {remainingTicketCount}
                  </span>
                  <IconChevronRight className="mt-0.5 h-6 w-6" />
                </button>
              ) : (
                <span />
              )}
            </div>
          ) : null}
        </div>
      )}

      <KdsTicketSummary
        ticketSummaryLoading={ticketSummaryLoading}
        ticketSummary={ticketSummary}
        tr={tr}
        setTicketSummary={setTicketSummary}
        setTicketSummaryLoading={setTicketSummaryLoading}
        station={station}
      />

      {KDS_DEV_BUMP_MENU && tab === 'NEW' && devBumpMenu && devBumpTicket ? (
        <div
          ref={devBumpMenuRef}
          role="menu"
          aria-label={tr('kds.devBumpMenu')}
          className="fixed z-[60] min-w-[13.5rem] overflow-hidden rounded-lg border border-warning-line bg-gray-900 py-1 shadow-2xl"
          style={{ left: devBumpMenu.x, top: devBumpMenu.y }}
        >
          <div className="px-3 py-1 text-2xs font-semibold uppercase tracking-wide text-warning/80">
            Development
          </div>
          {canDevBumpItem && devBumpItem && devBumpMenu.itemIdx != null ? (
            <button
              type="button"
              role="menuitem"
              className="flex w-full flex-col items-start px-3 py-2 text-left text-sm text-gray-100 hover:bg-success-strong/85"
              onClick={() => {
                const idx = devBumpMenu.itemIdx;
                const ticket = devBumpTicket;
                setDevBumpMenu(null);
                if (idx != null) void bumpItem(ticket, idx);
              }}
            >
              <span className="font-semibold">{tr('kds.bumpItem')}</span>
              <span className="max-w-[14rem] truncate text-xs opacity-70">
                {devBumpItem.name}
              </span>
            </button>
          ) : null}
          <button
            type="button"
            role="menuitem"
            className="flex w-full items-start px-3 py-2 text-left text-sm font-semibold text-gray-100 hover:bg-success-strong/85"
            onClick={() => {
              const ticket = devBumpTicket;
              setDevBumpMenu(null);
              void bumpTicket(ticket);
            }}
          >
            {tr('kds.bumpTicket')}
          </button>
        </div>
      ) : null}
    </div>
  );
}
