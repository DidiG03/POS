import { useTicketStore } from '../../../stores/ticket';

import { isClockOnlyRole } from '@shared/utils/roles';

import { tableKey } from '@shared/utils/tableKey';
import { emptyTicketDraft, snapshotTicketDraft } from '@shared/ticketDraft';

import { tryOrQueue } from '../../../utils/offlineQueue';
import { newIdempotencyKey } from '../../../utils/idempotency';

import { toast } from '../../../stores/toasts';

import { Modal } from '../../../components/ui/Modal';

import {
  invalidateFloorCache,
  invalidateTicketCache,
} from '../../../utils/posReadCache';

import type { SelectedTable } from '../../../../shared/stores/orderContext';
import type { UserDTO } from '../../../../shared/ipc';
import type { TFunction } from 'i18next';
import { errorMessage } from '../../../utils/errorMessage';

export type TransferTableModalProps = {
  showTransfer: boolean;
  selectedTable: SelectedTable | null;
  user: UserDTO | null;
  t: TFunction<'translation', undefined>;
  transferBusy: boolean;
  setShowTransfer: React.Dispatch<React.SetStateAction<boolean>>;
  transferMode: 'WAITER' | 'TABLE';
  setTransferMode: React.Dispatch<React.SetStateAction<'WAITER' | 'TABLE'>>;
  setTransferError: React.Dispatch<React.SetStateAction<string | null>>;
  setTransferDestLoading: React.Dispatch<React.SetStateAction<boolean>>;
  transferUsers: {
    id: number;
    displayName: string;
    role: string;
    active: boolean;
  }[];
  transferClockOn: boolean;
  onShiftUserIds: Set<number>;
  transferToUserId: number | null;
  setTransferToUserId: React.Dispatch<React.SetStateAction<number | null>>;
  transferSectionNames: string[];
  transferToArea: string;
  setTransferToArea: React.Dispatch<React.SetStateAction<string>>;
  setTransferToLabel: React.Dispatch<React.SetStateAction<string>>;
  transferDestTableOptions: string[];
  transferToLabel: string;
  transferDestLoading: boolean;
  transferError: string | null;
  canTransfer: boolean;
  setTransferBusy: React.Dispatch<React.SetStateAction<boolean>>;
  isOpen: (area: string, label: string) => boolean;
  transferringFromRef: React.RefObject<string | null>;
  setOpen: (area: string, label: string, open: boolean) => void;
  setSelectedTable: (t: SelectedTable | null) => void;
  refreshTableOwner: (
    area?: string | null | undefined,
    label?: string | null | undefined,
    optimisticUserId?: number | null | undefined,
  ) => Promise<void>;
};

export function TransferTableModal({
  showTransfer,
  selectedTable,
  user,
  t,
  transferBusy,
  setShowTransfer,
  transferMode,
  setTransferMode,
  setTransferError,
  setTransferDestLoading,
  transferUsers,
  transferClockOn,
  onShiftUserIds,
  transferToUserId,
  setTransferToUserId,
  transferSectionNames,
  transferToArea,
  setTransferToArea,
  setTransferToLabel,
  transferDestTableOptions,
  transferToLabel,
  transferDestLoading,
  transferError,
  canTransfer,
  setTransferBusy,
  isOpen,
  transferringFromRef,
  setOpen,
  setSelectedTable,
  refreshTableOwner,
}: TransferTableModalProps) {
  return (
    <>
      {showTransfer && selectedTable && user?.id && (
        <Modal
          open
          size="lg"
          title={t('order.transferTable')}
          dismissable={!transferBusy}
          onClose={() => {
            if (transferBusy) return;
            setShowTransfer(false);
          }}
        >
          <div className="mb-3 text-sm text-[color:var(--pos-fg-muted)]">
            {t('order.from')}:{' '}
            <b className="text-[color:var(--pos-fg)]">
              {selectedTable.area} {selectedTable.label}
            </b>
          </div>

          <div className="pos-segmented mb-4 w-full">
            <button
              className={`pos-segment flex-1 ${
                transferMode === 'WAITER' ? 'pos-segment--active' : ''
              }`}
              onClick={() => {
                setTransferMode('WAITER');
                setTransferError(null);
              }}
              type="button"
            >
              {t('order.toWaiter')}
            </button>
            <button
              className={`pos-segment flex-1 ${
                transferMode === 'TABLE' ? 'pos-segment--active' : ''
              }`}
              onClick={() => {
                setTransferMode('TABLE');
                setTransferDestLoading(true);
                setTransferError(null);
              }}
              type="button"
            >
              {t('order.toTable')}
            </button>
          </div>

          {transferMode === 'WAITER' ? (
            (() => {
              // Eligible = active, not me, a serving role, and on shift.
              // Without clock-in/out the till keeps no shifts, so every
              // active colleague counts (the same rule as the till).
              const eligibleWaiters = transferUsers
                .filter((u) => u && u.active)
                .filter((u) => Number(u.id) !== Number(user.id))
                .filter((u) => String(u.role).toUpperCase() !== 'ADMIN')
                .filter((u) => !isClockOnlyRole(u.role))
                .filter(
                  (u) => !transferClockOn || onShiftUserIds.has(Number(u.id)),
                );
              return (
                <div className="space-y-2">
                  <div className="text-sm text-[color:var(--pos-fg-muted)]">
                    {t('order.selectWaiter')}
                  </div>
                  <select
                    className="pos-input disabled:opacity-60"
                    value={transferToUserId ?? ''}
                    onChange={(e) =>
                      setTransferToUserId(
                        e.target.value ? Number(e.target.value) : null,
                      )
                    }
                    disabled={eligibleWaiters.length === 0}
                  >
                    <option value="">
                      {eligibleWaiters.length === 0
                        ? t('order.noWaitersOnShift')
                        : t('order.chooseWaiter')}
                    </option>
                    {eligibleWaiters.map((u) => (
                      <option key={u.id} value={u.id}>
                        {u.displayName}
                      </option>
                    ))}
                  </select>
                </div>
              );
            })()
          ) : (
            <div className="space-y-2">
              <div className="text-sm text-[color:var(--pos-fg-muted)]">
                {t('order.destination')}
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <select
                  className="pos-input disabled:opacity-60"
                  aria-label={t('order.destinationAriaSection')}
                  value={
                    transferSectionNames.includes(transferToArea)
                      ? transferToArea
                      : ''
                  }
                  onChange={(e) => {
                    setTransferToArea(e.target.value);
                    setTransferToLabel('');
                  }}
                  disabled={transferSectionNames.length === 0}
                >
                  <option value="">
                    {transferSectionNames.length === 0
                      ? t('order.noSections')
                      : t('order.chooseSection')}
                  </option>
                  {transferSectionNames.map((name) => (
                    <option key={name} value={name}>
                      {name}
                    </option>
                  ))}
                </select>
                <select
                  className="pos-input disabled:opacity-60"
                  aria-label={t('order.destinationAriaTable')}
                  value={
                    transferDestTableOptions.includes(transferToLabel)
                      ? transferToLabel
                      : ''
                  }
                  onChange={(e) => setTransferToLabel(e.target.value)}
                  disabled={
                    !String(transferToArea || '').trim() ||
                    transferDestLoading ||
                    transferDestTableOptions.length === 0
                  }
                >
                  <option value="">
                    {!String(transferToArea || '').trim()
                      ? t('order.chooseSectionFirst')
                      : transferDestLoading
                        ? t('tables.loading')
                        : transferDestTableOptions.length === 0
                          ? t('order.noFreeTable')
                          : t('order.chooseTable')}
                  </option>
                  {transferDestTableOptions.map((lab) => (
                    <option key={lab} value={lab}>
                      {lab}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          )}

          {transferError && (
            <div className="pos-alert mt-3">{transferError}</div>
          )}

          <div className="mt-4 flex gap-2">
            <button
              type="button"
              className="pos-ticket-tool"
              onClick={() => setShowTransfer(false)}
              disabled={transferBusy}
            >
              {t('common.cancel')}
            </button>
            <button
              type="button"
              className="pos-ticket-pay !w-auto flex-1"
              disabled={
                transferBusy ||
                !canTransfer ||
                (transferMode === 'WAITER'
                  ? !transferToUserId
                  : transferDestLoading ||
                    !transferSectionNames.includes(transferToArea) ||
                    // The select shows "(choose table)" for a label that is
                    // not a free table (e.g. a stale T1), so only a listed
                    // label counts as picked.
                    !transferDestTableOptions.includes(transferToLabel))
              }
              onClick={async () => {
                if (!selectedTable || !user?.id) return;
                if (
                  transferMode === 'TABLE' &&
                  !transferDestTableOptions.includes(transferToLabel)
                ) {
                  setTransferError(t('order.chooseTableFirst'));
                  return;
                }
                setTransferBusy(true);
                setTransferError(null);
                let tableMoved = false;
                try {
                  // Block transfer if destination table is already occupied.
                  // We toast as well as set the inline error so the warning
                  // is visible regardless of where the user is looking
                  // (modal vs. floor view), matching how covers/void
                  // failures are surfaced elsewhere in this page.
                  if (transferMode === 'TABLE') {
                    const destArea = transferToArea.trim();
                    const destLabel = transferToLabel.trim();
                    if (
                      destArea === selectedTable.area &&
                      destLabel === selectedTable.label
                    ) {
                      const msg = t('order.destinationSame');
                      toast.warn(msg, { title: t('order.transferBlocked') });
                      setTransferError(msg);
                      setTransferBusy(false);
                      return;
                    }
                    if (isOpen(destArea, destLabel)) {
                      const msg = t('order.destinationOccupied', {
                        area: destArea,
                        label: destLabel,
                      });
                      toast.error(msg, { title: t('order.transferBlocked') });
                      setTransferError(msg);
                      setTransferBusy(false);
                      return;
                    }
                  }
                  const fromKey = tableKey(
                    selectedTable.area,
                    selectedTable.label,
                  );
                  const ticketBefore = useTicketStore.getState();
                  const carriedDraft =
                    ticketBefore.boundKey === fromKey
                      ? snapshotTicketDraft(ticketBefore)
                      : (ticketBefore.drafts[fromKey] ?? emptyTicketDraft());
                  if (transferMode === 'TABLE') {
                    transferringFromRef.current = fromKey;
                  }
                  const transferIdempotencyKey = newIdempotencyKey();
                  const payload: any = {
                    fromArea: selectedTable.area,
                    fromLabel: selectedTable.label,
                    actorUserId: user.id,
                    idempotencyKey: transferIdempotencyKey,
                  };
                  if (transferMode === 'WAITER') {
                    payload.toUserId = transferToUserId;
                  } else {
                    payload.toArea = transferToArea.trim();
                    payload.toLabel = transferToLabel.trim();
                  }
                  const transferResult = await tryOrQueue(
                    'tables.transfer',
                    payload,
                    {
                      dedupeKey: `tables.transfer:${selectedTable.area}:${selectedTable.label}`,
                    },
                  );
                  if (transferResult.queued) {
                    toast.info(t('order.transferQueued'), {
                      title: t('common.syncingQueued'),
                    });
                    setShowTransfer(false);
                    return;
                  }
                  const r: any = transferResult.result;
                  if (!r || r.ok !== true) {
                    const errMsg = String(
                      r?.error || t('order.transferFailedGeneric'),
                    );
                    // Race-condition safety net: another waiter may have
                    // opened the destination between our pre-flight check
                    // and the server hitting the open-tables map. The
                    // server-side error string is `Destination table X Y
                    // is already open` — toast it loudly so it isn't
                    // missed if the modal scrolled out of view.
                    if (/already open|already occupied/i.test(errMsg)) {
                      toast.error(errMsg, {
                        title: t('order.transferBlocked'),
                      });
                    }
                    setTransferError(errMsg);
                    return;
                  }

                  if (transferMode === 'TABLE') {
                    const toA = transferToArea.trim();
                    const toL = transferToLabel.trim();
                    invalidateTicketCache(
                      selectedTable.area,
                      selectedTable.label,
                    );
                    invalidateTicketCache(toA, toL);
                    invalidateFloorCache();
                    setOpen(selectedTable.area, selectedTable.label, false);
                    setOpen(toA, toL, true);
                    useTicketStore
                      .getState()
                      .moveDraft(fromKey, tableKey(toA, toL), carriedDraft);
                    tableMoved = true;
                    setSelectedTable({
                      ...selectedTable,
                      area: toA,
                      label: toL,
                    });
                    const latest = await window.api.tickets
                      .getLatestForTable(toA, toL)
                      .catch(() => null as any);
                    // Only if the cart is still on the destination.
                    if (
                      latest?.items &&
                      useTicketStore.getState().boundKey === tableKey(toA, toL)
                    ) {
                      useTicketStore.getState().hydrate({
                        items: latest.items as any,
                        note: latest.note || '',
                      });
                    }
                    void refreshTableOwner(toA, toL, latest?.userId ?? null);
                  } else if (
                    transferMode === 'WAITER' &&
                    transferToUserId != null
                  ) {
                    // Same table, new owner — flip to request-only now,
                    // do not wait for a refresh or the next owner poll.
                    void refreshTableOwner(
                      selectedTable.area,
                      selectedTable.label,
                      transferToUserId,
                    );
                  }

                  setShowTransfer(false);
                } catch (e: any) {
                  setTransferError(
                    errorMessage(e, t('order.transferFailedGeneric')),
                  );
                } finally {
                  if (!tableMoved) transferringFromRef.current = null;
                  setTransferBusy(false);
                }
              }}
            >
              {transferBusy ? t('order.transferring') : t('order.confirm')}
            </button>
          </div>
        </Modal>
      )}
    </>
  );
}
