import { ORDER_ADD_MODES } from '@shared/orderAddMode';
import { toast } from '../../../stores/toasts';
import {
  IconUsers,
  IconOrderCourse,
  IconOrderDefault,
  IconOrderSeat,
  IconMoveRight,
} from '../../../components/icons';
import { OpenTableElapsed } from './TicketParts';
import { loadTicketCourseBoard } from './lazyParts';
import type { SelectedTable } from '../../../../shared/stores/orderContext';
import type { TFunction } from 'i18next';

export type TicketPaneHeaderProps = {
  ticketInSheet: boolean;
  selectedTable: SelectedTable | null;
  t: TFunction<'translation', undefined>;
  hasTables: boolean;
  isOpen: (area: string, label: string) => boolean;
  openedAtMs: number | null;
  isTableOpen: boolean;
  addMode: 'default' | 'course' | 'seat';
  setAddMode: (mode: 'default' | 'course' | 'seat') => void;
  canEditCovers: boolean;
  setCoversMode: React.Dispatch<
    React.SetStateAction<'openAndSend' | 'editOnly'>
  >;
  setCoversValue: React.Dispatch<React.SetStateAction<string>>;
  coversKnown: number | null | undefined;
  setShowCovers: React.Dispatch<React.SetStateAction<boolean>>;
  canTransfer: boolean;
  setTransferDestLoading: React.Dispatch<React.SetStateAction<boolean>>;
  setShowTransfer: React.Dispatch<React.SetStateAction<boolean>>;
};

export function TicketPaneHeader({
  ticketInSheet,
  selectedTable,
  t,
  hasTables,
  isOpen,
  openedAtMs,
  isTableOpen,
  addMode,
  setAddMode,
  canEditCovers,
  setCoversMode,
  setCoversValue,
  coversKnown,
  setShowCovers,
  canTransfer,
  setTransferDestLoading,
  setShowTransfer,
}: TicketPaneHeaderProps) {
  const tableOpenNow = Boolean(
    hasTables &&
      selectedTable &&
      isOpen(selectedTable.area, selectedTable.label),
  );
  const showMeta = tableOpenNow || canTransfer;
  return (
    <div className="mb-2 shrink-0 space-y-2">
      {/* The sheet already shows this title in its header. */}
      {!ticketInSheet ? (
        <div className="truncate text-md font-semibold leading-tight">
          {selectedTable
            ? t(hasTables ? 'order.ticketHeader' : 'order.saleHeader', {
                label: selectedTable.label,
              })
            : t(hasTables ? 'order.ticket' : 'order.cart')}
        </div>
      ) : null}
      {/* Table facts in one line: how long it is open, guests, move. */}
      {showMeta ? (
        <div className="flex items-center gap-2">
          {tableOpenNow && openedAtMs ? (
            <OpenTableElapsed openedAtMs={openedAtMs} />
          ) : null}
          <span className="flex-1" />
          {tableOpenNow ? (
            <button
              type="button"
              className="ticket-meta-chip"
              onClick={() => {
                if (!canEditCovers) return;
                setCoversMode('editOnly');
                setCoversValue(
                  typeof coversKnown === 'number' ? String(coversKnown) : '1',
                );
                setShowCovers(true);
              }}
              disabled={!canEditCovers}
              title={
                canEditCovers
                  ? t('order.editCovers')
                  : t('order.editCoversBlocked')
              }
              aria-label={
                canEditCovers
                  ? t('order.editCovers')
                  : t('order.editCoversAriaBlocked')
              }
            >
              <IconUsers className="size-4 shrink-0" />
              <span className="tabular-nums">
                {typeof coversKnown === 'number' ? coversKnown : '—'}
              </span>
            </button>
          ) : null}
          {canTransfer ? (
            <button
              type="button"
              className="ticket-meta-chip"
              onClick={() => {
                setTransferDestLoading(true);
                setShowTransfer(true);
              }}
              title={t('order.transferTitle')}
              aria-label={t('order.transfer')}
            >
              <IconMoveRight className="size-4 shrink-0" />
              {t('order.transfer')}
            </button>
          ) : null}
        </div>
      ) : null}
      {hasTables ? (
        <div
          role="tablist"
          aria-label={t('order.addModeLabel')}
          aria-disabled={isTableOpen}
          className={`ticket-mode-switch ${isTableOpen ? 'opacity-50' : ''}`}
        >
          {ORDER_ADD_MODES.map((mode) => {
            const active = addMode === mode;
            const label = t(`order.addMode.${mode}`);
            const title = isTableOpen ? t('order.addModeLockedSent') : label;
            return (
              <button
                key={mode}
                type="button"
                role="tab"
                aria-selected={active}
                title={title}
                aria-disabled={isTableOpen || undefined}
                onPointerDown={() => {
                  if (mode === 'course' || mode === 'seat') {
                    void loadTicketCourseBoard();
                  }
                }}
                onPointerEnter={() => {
                  if (mode === 'course' || mode === 'seat') {
                    void loadTicketCourseBoard();
                  }
                }}
                onClick={() => {
                  // Locked once the table has a sent order; say so
                  // on tap, the tooltip never shows on a phone.
                  if (isTableOpen) {
                    if (!active) toast.info(t('order.addModeLockedSent'));
                    return;
                  }
                  setAddMode(mode);
                }}
                className={`ticket-mode-tab ${active ? 'ticket-mode-tab--active' : ''}`}
              >
                {mode === 'default' ? (
                  <IconOrderDefault className="size-4 shrink-0" />
                ) : mode === 'course' ? (
                  <IconOrderCourse className="size-4 shrink-0" />
                ) : (
                  <IconOrderSeat className="size-4 shrink-0" />
                )}
                <span className="truncate">{label}</span>
              </button>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}
