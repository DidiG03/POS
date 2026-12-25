import { useCallback } from 'react';

import { type TicketLine } from '../../../../stores/ticket';

import { mergeNoteFragment, lineAcceptsComment } from '../orderMenu';

import type { SelectedTable } from '../../../../../shared/stores/orderContext';
import type { UserDTO } from '../../../../../shared/ipc';

export type useAppendOrderCommentInput = {
  selectedTable: SelectedTable | null;
  isOpen: (area: string, label: string) => boolean;
  ownerId: number | null;
  user: UserDTO | null;
  selectedLineId: string | null;
  lines: TicketLine[];
  setLineNote: (id: string, note: string) => void;
  hasTables: boolean;
  setOrderNote: (note: string) => void;
  orderNote: string;
};

export function useAppendOrderComment({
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
}: useAppendOrderCommentInput) {
  return useCallback(
    (phrase: string) => {
      const text = String(phrase || '').trim();
      if (!text) return;
      const ticketOpen = Boolean(
        selectedTable && isOpen(selectedTable.area, selectedTable.label),
      );
      const requestOnly = Boolean(
        ticketOpen &&
          ownerId &&
          user?.id != null &&
          Number(ownerId) !== Number(user.id),
      );
      if (selectedLineId) {
        const line = lines.find((l) => l.id === selectedLineId);
        if (line && lineAcceptsComment(line, ticketOpen, requestOnly)) {
          setLineNote(selectedLineId, mergeNoteFragment(line.note ?? '', text));
          return;
        }
      }
      if (!hasTables) return;
      setOrderNote(mergeNoteFragment(orderNote, text));
    },
    [
      lines,
      orderNote,
      ownerId,
      selectedLineId,
      selectedTable,
      setLineNote,
      setOrderNote,
      user?.id,
      isOpen,
      hasTables,
    ],
  );
}
