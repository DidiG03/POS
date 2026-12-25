import type { PosUiTheme } from '@shared/uiTheme';

/** The Preferences form as it is being edited. */
export type PrefDraft = {
  currency: string;
  eurExchangeRate: string;
  language: 'en' | 'sq';
  theme: PosUiTheme;
  enabled: boolean;
  mode: 'PERCENT' | 'AMOUNT';
  value: string;
  requireMgrDiscount: boolean;
  requireMgrVoid: boolean;
  idleLockMins: 0 | 2 | 5 | 10 | 15 | 30;
  requireMgrServiceRemoval: boolean;
  captureClockInOut: boolean;
  cashCountOut: boolean;
  blockShiftReopenEnabled: boolean;
  blockShiftReopenHours: 2 | 4 | 8 | 12 | 24;
  autoCloseShiftEnabled: boolean;
  autoCloseShiftHours: 12 | 24;
  overdueTablesHours: 6 | 12 | 24 | 48;
  overdueTablesAction: 'remind' | 'void';
  reservationNoShowEnabled: boolean;
  reservationNoShowMinutes: number;
};
