import { useEffect } from 'react';

import {
  kdsBumpBarActionFromEvent,
  type KdsBumpBarAction,
} from '../../../utils/kdsBumpBar';

import i18n from '../../../i18n/config';

import { reportAppError } from '../../../utils/reportAppError';

import {
  Tab,
  KdsTicketDetail,
  KdsTicket,
  navigableItemIndices,
} from './kdsTickets';

import type { KdsTicketDetailDTO } from '../../../../shared/ipc';
import type { KdsStation } from '../../../../shared/kdsStations';
import { errorMessage } from '../../../utils/errorMessage';

export type useKdsKeyboardInput = {
  tabRef: React.RefObject<Tab>;
  ticketListRef: React.RefObject<HTMLDivElement | null>;
  setSelectedItemIdx: React.Dispatch<React.SetStateAction<number | null>>;
  selectedItemIdxRef: React.RefObject<number | null>;
  setTab: React.Dispatch<React.SetStateAction<Tab>>;
  pageRef: React.RefObject<HTMLDivElement | null>;
  ticketsRef: React.RefObject<KdsTicket[]>;
  ticketSummaryRef: React.RefObject<KdsTicketDetailDTO | null>;
  ticketSummaryLoadingRef: React.RefObject<boolean>;
  setTicketSummary: React.Dispatch<
    React.SetStateAction<KdsTicketDetailDTO | null>
  >;
  setTicketSummaryLoading: React.Dispatch<React.SetStateAction<boolean>>;
  selectedIdxRef: React.RefObject<number>;
  setErr: React.Dispatch<React.SetStateAction<string | null>>;
  setSelectedIdx: React.Dispatch<React.SetStateAction<number>>;
  listPageRef: React.RefObject<number>;
  setListPage: React.Dispatch<React.SetStateAction<number>>;
  ticketPagesRef: React.RefObject<number[][]>;
  bumpTicketRef: React.RefObject<(ticket: KdsTicket) => Promise<void>>;
  bumpItemRef: React.RefObject<
    (ticket: KdsTicket, itemListIdx: number) => Promise<void>
  >;
  stationRef: React.RefObject<KdsStation>;
  cookerRef: React.RefObject<boolean>;
  claimBoardWrite: () => number;
  commitBoard: (seq: number, rows: KdsTicket[]) => void;
  setClearPin: React.Dispatch<
    React.SetStateAction<{
      pin: string;
      err: string | null;
      busy: boolean;
    } | null>
  >;
};

export function useKdsKeyboard({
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
}: useKdsKeyboardInput) {
  return useEffect(() => {
    const itemNavMode = (): 'new' | 'done' =>
      tabRef.current === 'DONE' ? 'done' : 'new';

    const scrollSelectedIntoView = (idx: number) => {
      const root = ticketListRef.current;
      if (!root) return;
      const card = root.querySelector(`[data-kds-ticket-idx="${idx}"]`);
      card?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    };

    const syncItemSelection = (next: number | null) => {
      setSelectedItemIdx(next);
      selectedItemIdxRef.current = next;
    };

    const applyTab = (next: Tab) => {
      tabRef.current = next;
      setTab(next);
    };

    const dispatchBumpBarAction = (action: KdsBumpBarAction) => {
      pageRef.current?.focus({ preventScroll: true });

      const list = ticketsRef.current;
      const maxIdx = Math.max(0, list.length - 1);

      switch (action.type) {
        case 'dismiss':
          if (
            ticketSummaryRef.current != null ||
            ticketSummaryLoadingRef.current
          ) {
            setTicketSummary(null);
            setTicketSummaryLoading(false);
            return;
          }
          return;
        case 'showTicketSummary': {
          if (tabRef.current === 'SETTINGS') return;
          if (
            ticketSummaryRef.current != null ||
            ticketSummaryLoadingRef.current
          ) {
            setTicketSummary(null);
            setTicketSummaryLoading(false);
            return;
          }
          const ticket = list[selectedIdxRef.current];
          if (!ticket) return;
          void (async () => {
            setTicketSummaryLoading(true);
            try {
              const detail = (await window.api.kds.getTicketDetail({
                ticketId: ticket.ticketId,
              })) as KdsTicketDetail | null;
              if (detail) setTicketSummary(detail);
              else setErr(i18n.t('kds.ticketLoadFailed'));
            } catch (e: any) {
              setErr(errorMessage(e, i18n.t('kds.ticketLoadFailed')));
            } finally {
              setTicketSummaryLoading(false);
            }
          })();
          return;
        }
        case 'showDone':
          applyTab('DONE');
          setSelectedIdx(0);
          selectedIdxRef.current = 0;
          syncItemSelection(null);
          return;
        case 'showNew':
          applyTab('NEW');
          setSelectedIdx(0);
          selectedIdxRef.current = 0;
          syncItemSelection(null);
          return;
        case 'showSettings':
          applyTab('SETTINGS');
          syncItemSelection(null);
          return;
        case 'selectFirst':
          applyTab('NEW');
          setSelectedIdx(0);
          selectedIdxRef.current = 0;
          syncItemSelection(null);
          scrollSelectedIntoView(0);
          return;
        case 'selectNext': {
          const next = list.length
            ? Math.min(maxIdx, selectedIdxRef.current + 1)
            : 0;
          setSelectedIdx(next);
          selectedIdxRef.current = next;
          syncItemSelection(null);
          scrollSelectedIntoView(next);
          return;
        }
        case 'selectPrev': {
          const prev = list.length
            ? Math.max(0, selectedIdxRef.current - 1)
            : 0;
          setSelectedIdx(prev);
          selectedIdxRef.current = prev;
          syncItemSelection(null);
          scrollSelectedIntoView(prev);
          return;
        }
        case 'selectItemNext': {
          const ticket = list[selectedIdxRef.current];
          const nav = navigableItemIndices(ticket, itemNavMode());
          if (nav.length === 0) return;
          const current = selectedItemIdxRef.current;
          if (current === null) {
            syncItemSelection(nav[0]);
            return;
          }
          const pos = nav.indexOf(current);
          if (pos >= 0 && pos < nav.length - 1) {
            syncItemSelection(nav[pos + 1]);
          }
          return;
        }
        case 'selectItemPrev': {
          const ticket = list[selectedIdxRef.current];
          const nav = navigableItemIndices(ticket, itemNavMode());
          if (nav.length === 0) return;
          const current = selectedItemIdxRef.current;
          if (current === null) {
            syncItemSelection(nav[nav.length - 1]);
            return;
          }
          const pos = nav.indexOf(current);
          if (pos > 0) {
            syncItemSelection(nav[pos - 1]);
          } else if (pos === 0) {
            syncItemSelection(null);
          }
          return;
        }
        case 'scrollUp':
          if (listPageRef.current > 0) setListPage((p) => Math.max(0, p - 1));
          return;
        case 'scrollDown':
          if (listPageRef.current < ticketPagesRef.current.length - 1) {
            setListPage((p) =>
              Math.min(ticketPagesRef.current.length - 1, p + 1),
            );
          }
          return;
        case 'bumpSlot': {
          if (tabRef.current !== 'NEW') return;
          const page = ticketPagesRef.current[listPageRef.current] ?? [];
          const globalIdx = page[action.slot - 1];
          const ticket = globalIdx != null ? list[globalIdx] : undefined;
          if (ticket) void bumpTicketRef.current(ticket);
          return;
        }
        case 'bumpSelected': {
          if (tabRef.current !== 'NEW') return;
          const ticket = list[selectedIdxRef.current];
          if (!ticket) return;
          const itemListIdx = selectedItemIdxRef.current;
          if (itemListIdx === null) {
            void bumpTicketRef.current(ticket);
            return;
          }
          void bumpItemRef.current(ticket, itemListIdx);
          return;
        }
        case 'recall':
          if (tabRef.current !== 'NEW') return;
          void (async () => {
            const res = await window.api.kds
              .recall({
                station: stationRef.current,
                cooker: cookerRef.current,
              })
              .catch((e: unknown) => {
                reportAppError(e, {
                  fallback: i18n.t('kds.recallFailed'),
                  key: 'kds.recall',
                });
                return { ok: false, ticketId: null };
              });
            if (!res?.ok) {
              reportAppError(new Error(i18n.t('kds.recallFailed')), {
                fallback: i18n.t('kds.recallFailed'),
                key: 'kds.recall',
              });
              return;
            }
            applyTab('NEW');
            setSelectedIdx(0);
            selectedIdxRef.current = 0;
            syncItemSelection(null);
            const seq = claimBoardWrite();
            const rows = (await window.api.kds
              .listTickets({
                station: stationRef.current,
                status: 'NEW',
                limit: 120,
                cooker: cookerRef.current,
              })
              .catch((e: unknown) => {
                reportAppError(e, {
                  fallback: i18n.t('kds.loadFailed'),
                  key: 'kds.listTickets',
                });
                return [];
              })) as KdsTicket[];
            commitBoard(seq, Array.isArray(rows) ? rows : []);
          })();
          return;
        case 'recallSelected': {
          if (tabRef.current !== 'DONE') return;
          const ticket = list[selectedIdxRef.current];
          if (!ticket) return;
          const itemListIdx = selectedItemIdxRef.current;
          const payload: {
            station: typeof stationRef.current;
            ticketId: number;
            itemIdx?: number;
            cooker?: boolean;
          } = {
            station: stationRef.current,
            ticketId: ticket.ticketId,
            cooker: cookerRef.current,
          };
          if (itemListIdx != null) {
            const it = ticket.items[itemListIdx];
            const itemIdx = Number(it?._idx ?? -1);
            if (Number.isFinite(itemIdx) && itemIdx >= 0) {
              payload.itemIdx = itemIdx;
            }
          }
          void (async () => {
            const res = await window.api.kds
              .recall(payload)
              .catch((e: unknown) => {
                reportAppError(e, {
                  fallback: i18n.t('kds.recallFailed'),
                  key: 'kds.recallSelected',
                });
                return {
                  ok: false,
                  ticketId: null,
                };
              });
            if (!res?.ok) {
              reportAppError(new Error(i18n.t('kds.recallFailed')), {
                fallback: i18n.t('kds.recallFailed'),
                key: 'kds.recallSelected',
              });
              return;
            }
            applyTab('NEW');
            setSelectedIdx(0);
            selectedIdxRef.current = 0;
            syncItemSelection(null);
            const seq = claimBoardWrite();
            const rows = (await window.api.kds
              .listTickets({
                station: stationRef.current,
                status: 'NEW',
                limit: 120,
                cooker: cookerRef.current,
              })
              .catch((e: unknown) => {
                reportAppError(e, {
                  fallback: i18n.t('kds.loadFailed'),
                  key: 'kds.listTickets',
                });
                return [];
              })) as KdsTicket[];
            commitBoard(seq, Array.isArray(rows) ? rows : []);
          })();
          return;
        }
        case 'clearDone': {
          if (tabRef.current !== 'DONE') return;
          void (async () => {
            try {
              const res = await window.api.kds.clearDone({
                station: stationRef.current,
              });
              // Clearing needs a manager: ask for a PIN on the display.
              if (res?.code === 'MANAGER_REQUIRED') {
                setClearPin({ pin: '', err: null, busy: false });
                return;
              }
              if (!res?.ok) {
                setErr(i18n.t('kds.clearDoneFailed'));
                return;
              }
              setErr(null);
              const seq = claimBoardWrite();
              const rows = (await window.api.kds
                .listTickets({
                  station: stationRef.current,
                  status: 'DONE',
                  limit: 80,
                  cooker: cookerRef.current,
                })
                .catch((e: unknown) => {
                  reportAppError(e, {
                    fallback: i18n.t('kds.loadFailed'),
                    key: 'kds.listTickets',
                  });
                  return [];
                })) as KdsTicket[];
              commitBoard(seq, Array.isArray(rows) ? rows : []);
              setSelectedIdx(0);
              selectedIdxRef.current = 0;
              syncItemSelection(null);
            } catch (e: any) {
              setErr(errorMessage(e, i18n.t('kds.clearDoneFailed')));
            }
          })();
          return;
        }
      }
    };

    const kdsApp =
      typeof window !== 'undefined'
        ? ((window as any).kdsApp as
            | {
                onBumpBarAction?: (
                  cb: (action: KdsBumpBarAction) => void,
                ) => () => void;
              }
            | undefined)
        : undefined;

    if (kdsApp?.onBumpBarAction) {
      return kdsApp.onBumpBarAction(dispatchBumpBarAction);
    }

    const onKey = (e: KeyboardEvent) => {
      const action = kdsBumpBarActionFromEvent(e);
      if (!action) return;

      const target = e.target as HTMLElement | null;
      if (
        target &&
        target !== pageRef.current &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }

      e.preventDefault();
      e.stopPropagation();
      dispatchBumpBarAction(action);
    };

    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);
}
