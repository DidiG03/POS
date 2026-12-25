import { type TicketLine } from '../../../stores/ticket';

import { TicketFrame } from './TicketParts';

import type {
  SelectedTable,
  PendingAction,
} from '../../../../shared/stores/orderContext';
import type { TFunction } from 'i18next';

import type { JSX } from 'react';
import type { UserDTO } from '../../../../shared/ipc';
import type { NavigateFunction } from 'react-router-dom';
import { TicketPaneFooter } from './TicketPaneFooter';
import { TicketLineList } from './TicketLineList';
import { TicketPaneHeader } from './TicketPaneHeader';

export type OrderTicketPaneProps = {
  showTicketPane: boolean;
  ticketInSheet: boolean;
  selectedTable: SelectedTable | null;
  t: TFunction<'translation', undefined>;
  hasTables: boolean;
  setMobilePane: React.Dispatch<React.SetStateAction<'menu' | 'ticket'>>;
  preferTicketView: boolean;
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
  lockOrderScroll: boolean;
  billUpdating: boolean;
  billUnknown: boolean;
  billOffline: boolean;
  setTicketReloadNonce: React.Dispatch<React.SetStateAction<number>>;
  busyAction: 'send' | 'pay' | 'void' | 'request' | null;
  connectionOk: true;
  ticketSyncing: false;
  printSeatBill: (seatId: string) => Promise<void>;
  fireCourseFromBoard: (courseId: string) => void;
  renderTicketLine: (line: TicketLine) => JSX.Element;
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
  showOrderNote: boolean;
  orderNote: string;
  ownerId: number | null;
  user: UserDTO | null;
  setOrderNote: (note: string) => void;
  totals: { subtotal: number; vat: number; total: number };
  vatEnabled: boolean;
  serviceChargeCfg: {
    enabled: boolean;
    mode: 'PERCENT' | 'AMOUNT';
    value: number;
  };
  applyServiceCharge: boolean;
  serviceChargeAmount: number;
  posCurrency: string;
  requestLocked: boolean;
  setBusyAction: React.Dispatch<
    React.SetStateAction<'send' | 'pay' | 'void' | 'request' | null>
  >;
  setRequestLocked: React.Dispatch<React.SetStateAction<boolean>>;
  hasUnsentItems: boolean;
  activeLines: TicketLine[];
  ticketFullySettled: boolean;
  requestClearConfirm: (voiding: boolean) => Promise<boolean>;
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
  setOpen: (area: string, label: string, open: boolean) => void;
  clear: () => void;
  setShowOrderNote: React.Dispatch<React.SetStateAction<boolean>>;
  sendTicket: () => Promise<void>;
  payBlockedReason: 'send' | 'items' | 'bill' | 'closed' | null;
  setSelectedTable: (t: SelectedTable | null) => void;
  setPendingAction: (a: PendingAction) => void;
  navigate: NavigateFunction;
  ensureStoreTillOpen: () => Promise<void>;
  openPaymentUi: () => void;
};

export function OrderTicketPane({
  showTicketPane,
  ticketInSheet,
  selectedTable,
  t,
  hasTables,
  setMobilePane,
  preferTicketView,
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
  lockOrderScroll,
  billUpdating,
  billUnknown,
  billOffline,
  setTicketReloadNonce,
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
  showOrderNote,
  orderNote,
  ownerId,
  user,
  setOrderNote,
  totals,
  vatEnabled,
  serviceChargeCfg,
  applyServiceCharge,
  serviceChargeAmount,
  posCurrency,
  requestLocked,
  setBusyAction,
  setRequestLocked,
  hasUnsentItems,
  activeLines,
  ticketFullySettled,
  requestClearConfirm,
  approvalsCfg,
  requestAdminApproval,
  setOpen,
  clear,
  setShowOrderNote,
  sendTicket,
  payBlockedReason,
  setSelectedTable,
  setPendingAction,
  navigate,
  ensureStoreTillOpen,
  openPaymentUi,
}: OrderTicketPaneProps) {
  return (
    <>
      {showTicketPane ? (
        <TicketFrame
          sheet={ticketInSheet}
          title={
            selectedTable
              ? t(hasTables ? 'order.ticketHeader' : 'order.saleHeader', {
                  label: selectedTable.label,
                })
              : t(hasTables ? 'order.ticket' : 'order.cart')
          }
          onClose={() => setMobilePane('menu')}
          className={`pos-ticket-pane flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden ${
            preferTicketView ? 'pos-ticket-pane--solo' : ''
          }`}
        >
          <TicketPaneHeader
            ticketInSheet={ticketInSheet}
            selectedTable={selectedTable}
            t={t}
            hasTables={hasTables}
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
          />
          <TicketLineList
            lockOrderScroll={lockOrderScroll}
            billUpdating={billUpdating}
            billUnknown={billUnknown}
            t={t}
            billOffline={billOffline}
            isTableOpen={isTableOpen}
            setTicketReloadNonce={setTicketReloadNonce}
            addMode={addMode}
            hasTables={hasTables}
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
          />

          {/* Footer pinned at the bottom of the ticket panel as a flex child.
            Was previously `absolute bottom-0` with `pb-80` on the items list,
            which overlapped the last item on narrow viewports. */}
          <TicketPaneFooter
            hasTables={hasTables}
            showOrderNote={showOrderNote}
            orderNote={orderNote}
            t={t}
            selectedTable={selectedTable}
            isOpen={isOpen}
            ownerId={ownerId}
            user={user}
            setOrderNote={setOrderNote}
            totals={totals}
            vatEnabled={vatEnabled}
            serviceChargeCfg={serviceChargeCfg}
            applyServiceCharge={applyServiceCharge}
            serviceChargeAmount={serviceChargeAmount}
            posCurrency={posCurrency}
            lines={lines}
            requestLocked={requestLocked}
            busyAction={busyAction}
            connectionOk={connectionOk}
            setBusyAction={setBusyAction}
            setRequestLocked={setRequestLocked}
            hasUnsentItems={hasUnsentItems}
            activeLines={activeLines}
            ticketSyncing={ticketSyncing}
            isTableOpen={isTableOpen}
            ticketFullySettled={ticketFullySettled}
            requestClearConfirm={requestClearConfirm}
            approvalsCfg={approvalsCfg}
            requestAdminApproval={requestAdminApproval}
            setOpen={setOpen}
            clear={clear}
            setShowOrderNote={setShowOrderNote}
            billUnknown={billUnknown}
            sendTicket={sendTicket}
            payBlockedReason={payBlockedReason}
            coversKnown={coversKnown}
            setSelectedTable={setSelectedTable}
            setPendingAction={setPendingAction}
            navigate={navigate}
            ensureStoreTillOpen={ensureStoreTillOpen}
            openPaymentUi={openPaymentUi}
          />
        </TicketFrame>
      ) : null}
    </>
  );
}
