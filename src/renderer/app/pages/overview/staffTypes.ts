export type Overview = {
  activeUsers: number;
  openShifts: number;
  openOrders: number;
  lowStockItems: number;
  queuedPrintJobs: number;
  lastMenuSync?: string | null;
  lastStaffSync?: string | null;
  printerIp?: string | null;
  appVersion: string;
  revenueTodayNet?: number;
  revenueTodayVat?: number;
  fiscalEnabled?: boolean;
  coversToday?: number;
};

export type AdminShift = {
  id: number;
  userId: number;
  userName: string;
  openedAt: string;
  closedAt: string | null;
  durationHours: number;
  isOpen: boolean;
};

export type StaffRole =
  | 'WAITER'
  | 'CASHIER'
  | 'ADMIN'
  | 'KP'
  | 'CHEF'
  | 'HEAD_CHEF'
  | 'FOOD_RUNNER'
  | 'HOST'
  | 'BUSSER'
  | 'BARTENDER'
  | 'BARBACK'
  | 'CLEANER';

export function roleLabel(
  t: (key: string, opts?: { defaultValue?: string }) => string,
  role: string,
) {
  return t(`adminOverview.roles.${role}`, { defaultValue: role });
}

export function formatShiftDuration(
  hours: number,
  t: (key: string, opts?: Record<string, unknown>) => string,
): string {
  if (!Number.isFinite(hours) || hours < 0) return '—';
  const totalMin = Math.max(0, Math.round(hours * 60));
  const days = Math.floor(totalMin / (24 * 60));
  const hrs = Math.floor((totalMin % (24 * 60)) / 60);
  const mins = totalMin % 60;
  if (days > 0)
    return t('adminOverview.durationDaysHours', { days, hours: hrs });
  if (hrs > 0 && mins > 0)
    return t('adminOverview.durationHoursMins', { hours: hrs, mins });
  if (hrs > 0) return t('adminOverview.durationHoursOnly', { hours: hrs });
  return t('adminOverview.durationMins', { mins });
}

export type StaffTicketStats = {
  tickets: number;
  paid: number;
  activeTickets: number;
  voids: number;
  transferred: number;
  total: number;
};
