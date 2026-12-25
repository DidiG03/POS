import { lazy } from 'react';
import { retryLazyImport } from '../../../utils/lazyRetry';

export function loadTicketCourseBoard() {
  return retryLazyImport(() =>
    import('../../components/TicketCourseBoard').then((m) => ({
      default: m.TicketCourseBoard,
    })),
  );
}

export const TicketCourseBoard = lazy(loadTicketCourseBoard);
