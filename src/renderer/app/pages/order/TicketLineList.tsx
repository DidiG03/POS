import { lineSendState } from '../../../utils/lineSendState';
import { Suspense } from 'react';
import { type TicketLine } from '../../../stores/ticket';
import {
  TicketLineGroupRow,
  TicketLineRow,
} from '../../components/TicketLineRow';
import { groupTicketLines } from '../../../utils/ticketLineGroups';

import { TicketCourseBoard } from './lazyParts';

import type { TFunction } from 'i18next';

export type TicketLineListProps = {
  lockOrderScroll: boolean;
  billUpdating: boolean;
  billUnknown: boolean;
  t: TFunction<'translation', undefined>;
  billOffline: boolean;
  isTableOpen: boolean;
  setTicketReloadNonce: React.Dispatch<React.SetStateAction<number>>;
  addMode: 'default' | 'course' | 'seat';
  hasTables: boolean;
  busyAction: 'send' | 'pay' | 'void' | 'request' | null;
  connectionOk: true;
  ticketSyncing: false;
  printSeatBill: (seatId: string) => Promise<void>;
  fireCourseFromBoard: (courseId: string) => void;
  renderTicketLine: (line: TicketLine) => React.JSX.Element;
  lines: TicketLine[];
  formatMoney: (n: number) => string;
  showRequestOnly: boolean;
  selectedLineId: string | null;
  toggleLineSelect: (id: string) => void;
  incrementWithinStock: (id: string) => void;
  decrement: (id: string) => void;
  removeLine: (id: string) => void;
  openVoidTarget: (line: TicketLine) => void;
  setLineNote: (id: string, note: string) => void;
  queueSyncing: boolean;
  kitchenStatus: Record<string, 'IN_KITCHEN' | 'DONE'> | null;
};

export function TicketLineList({
  lockOrderScroll,
  billUpdating,
  billUnknown,
  t,
  billOffline,
  isTableOpen,
  setTicketReloadNonce,
  addMode,
  hasTables,
  busyAction,
  connectionOk,
  ticketSyncing,
  printSeatBill,
  fireCourseFromBoard,
  renderTicketLine,
  lines,
  formatMoney,
  showRequestOnly,
  selectedLineId,
  toggleLineSelect,
  incrementWithinStock,
  decrement,
  removeLine,
  openVoidTarget,
  setLineNote,
  queueSyncing,
  kitchenStatus,
}: TicketLineListProps) {
  return (
    <div
      className={`flex-1 min-h-0 relative ${lockOrderScroll ? 'overflow-hidden' : 'overflow-auto'}`}
      // Room to scroll a line note above the phone keyboard.
      data-keyboard-pad
    >
      <div className="flex min-h-full flex-col space-y-2">
        {billUpdating && !billUnknown ? (
          <div
            role="status"
            data-testid="bill-updating"
            className="rounded border border-info-line bg-info-soft px-3 py-2 text-ui leading-snug text-info"
          >
            {t('order.billUpdating')}
          </div>
        ) : null}
        {billOffline && isTableOpen && !billUnknown ? (
          <div
            role="status"
            className="rounded border border-warning-line bg-warning-soft px-3 py-2 text-ui leading-snug text-warning"
          >
            {t('order.billOffline')}
          </div>
        ) : null}
        {billUnknown ? (
          <div role="alert" className="pos-alert p-3">
            <div className="text-sm font-semibold text-danger">
              {t('order.billUnreadable')}
            </div>
            <div className="mt-1 text-ui leading-snug text-danger-on/80">
              {t('order.billUnreadableHint')}
            </div>
            <button
              type="button"
              className="pos-btn mt-2"
              onClick={() => setTicketReloadNonce((n) => n + 1)}
            >
              {t('order.billUnreadableRetry')}
            </button>
          </div>
        ) : null}
        {(addMode === 'course' || addMode === 'seat') && hasTables ? (
          <Suspense fallback={null}>
            <TicketCourseBoard
              mode={addMode === 'seat' ? 'seat' : 'course'}
              canEdit={!isTableOpen}
              canAddCourse={isTableOpen}
              fireDisabled={
                busyAction != null || !connectionOk || ticketSyncing
              }
              printDisabled={
                busyAction != null || !connectionOk || ticketSyncing
              }
              onPrintSeat={
                addMode === 'seat' && isTableOpen ? printSeatBill : undefined
              }
              onFireCourse={isTableOpen ? fireCourseFromBoard : undefined}
              renderLine={renderTicketLine}
            />
          </Suspense>
        ) : lines.length === 0 ? (
          <div className="flex flex-1 items-center justify-center px-3 text-center text-sm opacity-60">
            {t('order.selectItems')}
          </div>
        ) : (
          <div className="flex flex-col">
            {groupTicketLines(lines).map((entry) => {
              const stateOf = (line: TicketLine) =>
                lineSendState(line, {
                  sending: busyAction === 'send' || queueSyncing,
                  kitchen: kitchenStatus,
                });
              const row = (line: TicketLine) => (
                <TicketLineRow
                  key={line.id}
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
                  sendState={stateOf(line)}
                />
              );
              if (entry.kind === 'line') return row(entry.line);
              return (
                <TicketLineGroupRow
                  key={entry.key}
                  lines={entry.lines}
                  states={entry.lines.map(stateOf)}
                  formatAmount={formatMoney}
                >
                  {entry.lines.map(row)}
                </TicketLineGroupRow>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
