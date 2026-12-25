import { useCallback } from 'react';

import {
  useTicketStore,
  toTicketLogLine,
  type TicketLine,
} from '../../../../stores/ticket';

import { restoreMissingServerLines } from '@shared/ticketDraft';

import { logTicket, printTicket } from '../../../../api';

import { newIdempotencyKey } from '../../../../utils/idempotency';

import { toast } from '../../../../stores/toasts';

import {
  courseNumber,
  kitchenSlipNeedsCourseBanner,
  selectFireLines,
} from '@shared/ticketCourseFire';

import { liveServerTicketLines } from '../orderTables';

import type { SelectedTable } from '../../../../../shared/stores/orderContext';
import type { UserDTO } from '../../../../../shared/ipc';
import type { TFunction } from 'i18next';

export type useKitchenFireInput = {
  selectedTable: SelectedTable | null;
  user: UserDTO | null;
  addMode: 'default' | 'course' | 'seat';
  suppressFreeOnEmptyRef: React.RefObject<boolean>;
  setOpen: (area: string, label: string, open: boolean) => void;
  t: TFunction<'translation', undefined>;
  serviceChargeCfg: {
    enabled: boolean;
    mode: 'PERCENT' | 'AMOUNT';
    value: number;
  };
  totals: { subtotal: number; vat: number; total: number };
  vatEnabled: boolean;
};

export function useKitchenFire({
  selectedTable,
  user,
  addMode,
  suppressFreeOnEmptyRef,
  setOpen,
  t,
  serviceChargeCfg,
  totals,
  vatEnabled,
}: useKitchenFireInput) {
  return useCallback(
    async (opts: {
      covers: number | null;
      courseId?: string | null;
      firstSend: boolean;
      printKitchen: boolean;
    }): Promise<{ ok: boolean; isFireOrder: boolean }> => {
      if (!selectedTable || !user?.id) {
        return { ok: false, isFireOrder: false };
      }
      const state = useTicketStore.getState();
      const fireLines = selectFireLines({
        lines: state.lines,
        courses: state.courses,
        courseMode: addMode === 'course',
        courseId: opts.courseId,
        firstSend: opts.firstSend,
      });
      const hasStaged = state.lines.some((l) => l.staged && !l.voided);
      const isFireOrder = fireLines.length > 0;
      const firingIds = new Set(fireLines.map((l) => l.id));
      const fireIds = fireLines.map((l) => l.id);
      // Capture the log payload from the pre-send cart, then unstage
      // immediately — before any await. Host TicketLog + SSE hydrate can
      // land while these lines are still staged; mergeLocalStagedOntoHydrated
      // then appends them again next to the hydrated copy (double item,
      // double total) until the waiter leaves and re-opens the table.
      // What this cart already had on the bill before this tap. The lines
      // being fired now are deliberately excluded: 1x Water added on top of
      // 3x Water is a second line, not the host's line, and letting it stand
      // in for it would rewrite the bill down to a single water.
      const alreadyOnBill = state.lines
        .filter((l) => l.staged !== true)
        .map((l) => toTicketLogLine(l, { fired: true }));
      // One key for this Send: the ticket write's idempotency key, and the
      // mark on every line it fires. The till uses the mark to tell a Send
      // it already holds (carried by a later one) from a new one, and the
      // capture time to refuse an order taken before the table was closed.
      const sendKey = newIdempotencyKey();
      const capturedAt = Date.now();
      const keyed = (l: TicketLine): TicketLine =>
        firingIds.has(l.id) ? { ...l, sendKey } : l;
      const localLogItems = state.lines.map((l) =>
        toTicketLogLine(keyed(l), {
          fired: l.voided === true || l.staged !== true || firingIds.has(l.id),
        }),
      );
      const addedItems = fireLines.map((l) =>
        toTicketLogLine(keyed(l), { fired: true }),
      );
      const printLinesBase = isFireOrder
        ? fireLines.map((l) => toTicketLogLine(l))
        : null;
      if (hasStaged) {
        useTicketStore.getState().markLinesAsSent(fireIds, sendKey);
      }
      // A ticket log replaces the whole bill, so send what the host already
      // holds for this sitting plus our lines. Without this, a till whose
      // cart went stale (or empty) silently drops items off the bill.
      const onServerRead = liveServerTicketLines(
        selectedTable.area,
        selectedTable.label,
      );
      // The till opens the table itself, inside the Send, under the table
      // lock. Opening it from here too raced a payment on another device:
      // the open landed just after the payment and started a new sitting
      // for the paid bill. Only the local floor is marked open.
      if (hasStaged) {
        suppressFreeOnEmptyRef.current = true;
        setOpen(selectedTable.area, selectedTable.label, true);
      }
      const onServer = await onServerRead;
      const logItems = restoreMissingServerLines(
        localLogItems,
        onServer,
        alreadyOnBill,
      );
      const printLines = printLinesBase ?? logItems;
      const courseIdForLabel =
        String(opts.courseId || '').trim() ||
        (addMode === 'course'
          ? opts.firstSend
            ? state.courses[0]?.id
            : fireLines.find((l) => l.courseId)?.courseId ||
              state.courses[0]?.id
          : null);
      const n = courseNumber(state.courses, courseIdForLabel);
      const courseLabel =
        addMode === 'course' && n && kitchenSlipNeedsCourseBanner(printLines)
          ? t('order.courseN', { n })
          : undefined;
      const serviceChargeAmount = serviceChargeCfg.enabled
        ? serviceChargeCfg.mode === 'PERCENT'
          ? Math.max(
              0,
              (Number(totals.total || 0) *
                Number(serviceChargeCfg.value || 0)) /
                100,
            )
          : Math.max(0, Number(serviceChargeCfg.value || 0))
        : 0;
      const printMeta = {
        userId: user.id,
        kind: isFireOrder ? ('ORDER' as const) : ('TICKET' as const),
        // Lets the till tell a repeat of this Send's slip from a new order.
        sendKey: isFireOrder ? sendKey : undefined,
        vatEnabled,
        courseLabel: isFireOrder ? courseLabel : undefined,
        serviceChargeEnabled: serviceChargeCfg.enabled,
        serviceChargeApplied: serviceChargeCfg.enabled,
        serviceChargeMode: serviceChargeCfg.mode,
        serviceChargeValue: serviceChargeCfg.value,
        serviceChargeAmount,
      };

      let sendQueued = false;
      if (hasStaged) {
        const logResult = await logTicket({
          userId: user.id,
          area: selectedTable.area,
          tableLabel: selectedTable.label,
          covers: opts.covers,
          items: logItems,
          note: state.orderNote,
          idempotencyKey: sendKey,
          capturedAt,
          addedItems,
          stockConsumeLines: fireLines.map((l) => ({
            sku: l.sku,
            qty: l.qty,
          })),
          kdsFireItems:
            opts.printKitchen && isFireOrder ? printLines : undefined,
          kdsCourseLabel: opts.printKitchen ? courseLabel : undefined,
        });
        if (!logResult.ok) {
          useTicketStore.getState().markLinesAsStaged(fireIds);
          toast.error(logResult.error, {
            title: t('order.toastSendBlocked'),
          });
          try {
            const open = await window.api.tables.listOpen();
            if (Array.isArray(open)) {
              const stillOpen = open.some(
                (tbl: { area?: string; label?: string }) =>
                  tbl.area === selectedTable.area &&
                  tbl.label === selectedTable.label,
              );
              setOpen(selectedTable.area, selectedTable.label, stillOpen);
            }
          } catch {
            // toast is the source of truth
          }
          return { ok: false, isFireOrder };
        }
        if (logResult.queued) {
          // Not at the till yet: say so, instead of "Order sent. Kitchen
          // printer will retry" (offline, nothing had reached the till).
          sendQueued = true;
          // And keep the lines on the ticket, marked pending, until the
          // till's bill has them (`carryPendingOntoHydrated`).
          useTicketStore.getState().markLinesPending(fireIds);
          toast.warn(t('order.sendSavedOnPhone'), {
            title: t('order.sendSavedOnPhoneTitle'),
          });
        }
      }

      if (opts.printKitchen && (isFireOrder || !hasStaged)) {
        // Do not await: the host already accepted the order, and TCP to
        // kitchen/bar printers used to freeze this button for 5–90s.
        void printTicket({
          area: selectedTable.area,
          tableLabel: selectedTable.label,
          covers: opts.covers,
          items: printLines,
          note: state.orderNote,
          userName: user.displayName,
          meta: printMeta,
        })
          .then((printed) => {
            if (printed === 'later' && !sendQueued) {
              toast.warn(
                isFireOrder
                  ? t('order.kitchenPrintQueued')
                  : t('order.ticketPrintQueued'),
              );
            }
          })
          .catch((e: unknown) => {
            if (typeof console !== 'undefined')
              console.warn('[print/ticket] failed:', e);
            if (sendQueued) return;
            toast.warn(
              isFireOrder
                ? t('order.kitchenPrintQueued')
                : t('order.ticketPrintQueued'),
            );
          });
      }
      return { ok: true, isFireOrder };
    },
    [
      addMode,
      selectedTable,
      user?.id,
      user?.displayName,
      t,
      vatEnabled,
      serviceChargeCfg,
      totals.total,
      setOpen,
    ],
  );
}
