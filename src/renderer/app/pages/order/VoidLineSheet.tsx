import { useTicketStore } from '../../../stores/ticket';

import { tableKey } from '@shared/utils/tableKey';

import { tryOrQueue } from '../../../utils/offlineQueue';

import { toast } from '../../../stores/toasts';
import { reportAppError } from '../../../utils/reportAppError';

import { Sheet } from '../../../components/ui/Modal';

import { LIVE_TICKET_BUDGET_MS, raceWithBudget } from './orderTables';

import type { SelectedTable } from '../../../../shared/stores/orderContext';
import type { TFunction } from 'i18next';
import type { UserDTO } from '../../../../shared/ipc';

export type VoidLineSheetProps = {
  voidTarget: {
    id: string;
    name: string;
    qty: number;
    unitPrice: number;
    vatRate: number;
    note?: string | undefined;
  } | null;
  selectedTable: SelectedTable | null;
  t: TFunction<'translation', undefined>;
  ticketSyncing: false;
  setVoidTarget: React.Dispatch<
    React.SetStateAction<{
      id: string;
      name: string;
      qty: number;
      unitPrice: number;
      vatRate: number;
      note?: string | undefined;
    } | null>
  >;
  user: UserDTO | null;
  approvalsCfg: {
    requireManagerPinForDiscount: boolean;
    requireManagerPinForVoid: boolean;
    requireManagerPinForServiceChargeRemoval: boolean;
  };
  requestAdminApproval: (action: string) => Promise<{
    userId: number;
    userName: string;
    approvalToken?: string | undefined;
  } | null>;
  hydrateGenRef: React.RefObject<number>;
  markLineVoided: (id: string) => void;
  setOpen: (area: string, label: string, open: boolean) => void;
};

export function VoidLineSheet({
  voidTarget,
  selectedTable,
  t,
  ticketSyncing,
  setVoidTarget,
  user,
  approvalsCfg,
  requestAdminApproval,
  hydrateGenRef,
  markLineVoided,
  setOpen,
}: VoidLineSheetProps) {
  return (
    <>
      {voidTarget && selectedTable && (
        <Sheet
          open
          title={t('order.voidItemTitle')}
          onClose={() => {
            if (ticketSyncing) return;
            setVoidTarget(null);
          }}
        >
          <p className="mb-4 text-center text-sm text-[color:var(--pos-fg-muted)]">
            {t('order.voidItemBody', {
              name: voidTarget.name,
              qty: voidTarget.qty,
              area: selectedTable.area,
              label: selectedTable.label,
            })}
          </p>
          <div className="mt-2 flex gap-2">
            <button
              type="button"
              className="pos-ticket-tool flex-none px-4"
              onClick={() => setVoidTarget(null)}
            >
              {t('common.cancel')}
            </button>
            <button
              type="button"
              className="pos-ticket-pay pos-ticket-pay--danger !w-auto flex-1 px-3 text-center leading-tight"
              disabled={ticketSyncing}
              onClick={async () => {
                if (!user?.id) return;
                let approvedByAdmin: {
                  userId: number;
                  userName: string;
                  approvalToken?: string;
                } | null = null;
                if (approvalsCfg.requireManagerPinForVoid) {
                  const approved = await requestAdminApproval(
                    t('order.approvalVoidItem'),
                  );
                  if (!approved) return;
                  approvedByAdmin = approved;
                }
                hydrateGenRef.current += 1;
                const vt = voidTarget;
                if (!vt) return;
                setVoidTarget(null);
                markLineVoided(vt.id);
                const remaining = useTicketStore
                  .getState()
                  .lines.filter((l) => !l.voided && !l.paid);
                const area = selectedTable.area;
                const label = selectedTable.label;
                // Whatever happened, show the bill as the till has it: a
                // refused void must not stay struck through on this phone.
                const reloadBill = () =>
                  void raceWithBudget(
                    window.api.tickets.getLatestForTable(area, label),
                    LIVE_TICKET_BUDGET_MS,
                  ).then((latest) => {
                    if (!latest) return;
                    // The void is not awaited, so the waiter may be on
                    // another table by now; this bill is not theirs.
                    if (
                      useTicketStore.getState().boundKey !==
                      tableKey(area, label)
                    ) {
                      return;
                    }
                    const allItems = ((latest as any)?.items || []) as any[];
                    useTicketStore.getState().hydrate({
                      items: allItems as any,
                      note: (latest as any)?.note || '',
                    });
                  });
                void tryOrQueue('tickets.voidItem', {
                  userId: user.id,
                  area,
                  tableLabel: label,
                  item: {
                    // The till voids this exact line, by its id.
                    lineId: vt.id,
                    name: vt.name,
                    qty: vt.qty,
                    unitPrice: vt.unitPrice,
                    vatRate: vt.vatRate,
                    note: vt.note,
                  },
                  ...(approvedByAdmin
                    ? {
                        approvedByAdminId: approvedByAdmin.userId,
                        approvedByAdminName: approvedByAdmin.userName,
                        approvedByAdminToken: approvedByAdmin.approvalToken,
                      }
                    : {}),
                })
                  .then((r) => {
                    reloadBill();
                    // Free the table only once the till has the void. A
                    // queued or refused void would otherwise leave a closed
                    // table with items still on its bill.
                    if (remaining.length !== 0 || r?.queued) return;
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
                    });
                  })
                  .catch(() => {
                    reloadBill();
                    toast.error(t('order.voidItemFailed'));
                  });
              }}
            >
              {t('order.voidConfirm')}
            </button>
          </div>
        </Sheet>
      )}
    </>
  );
}
