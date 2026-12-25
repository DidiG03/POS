/**
 * One status language for the floor plan, the kitchen screen and the
 * header status lights (L3 of the UI review): every state has a tone, a
 * shape or icon (never colour alone) and a word.
 *
 * Tones are the theme tokens in styles/index.css, so each state reads the
 * same in light and dark mode and on every screen. Class names are written
 * out in full here so Tailwind finds them.
 */
import type { KdsTimerUrgency } from './kdsTimerUrgency';
import type { TableFloorState } from './tableState';

export type StatusTone =
  | 'success'
  | 'warning'
  | 'danger'
  | 'info'
  | 'notice'
  | 'neutral';

export interface StatusLook {
  tone: StatusTone;
  /** Shape or symbol shown next to the colour. */
  icon: string;
  /** Translation key for the word. */
  labelKey: string;
}

/** Solid fill with readable text on it (floor tables, badges). */
const FILL: Record<StatusTone, string> = {
  success: 'bg-success-strong text-success-on',
  warning: 'bg-warning-strong text-warning-on',
  danger: 'bg-danger-strong text-danger-on',
  info: 'bg-info-strong text-info-on',
  notice: 'bg-notice-strong text-notice-on',
  neutral: 'bg-gray-600 text-gray-50',
};

/** Text in the tone, on the page or on a soft fill. */
const TEXT: Record<StatusTone, string> = {
  success: 'text-success',
  warning: 'text-warning',
  danger: 'text-danger',
  info: 'text-info',
  notice: 'text-notice',
  neutral: 'text-[color:var(--pos-fg-muted)]',
};

/** A thick left edge on a card. */
const EDGE: Record<StatusTone, string> = {
  success: 'border-l-4 border-l-success',
  warning: 'border-l-4 border-l-warning',
  danger: 'border-l-4 border-l-danger',
  info: 'border-l-4 border-l-info',
  notice: 'border-l-4 border-l-notice',
  neutral: '',
};

export const toneFill = (tone: StatusTone): string => FILL[tone];
export const toneText = (tone: StatusTone): string => TEXT[tone];
export const toneEdge = (tone: StatusTone): string => EDGE[tone];

/** Tables on the floor plan. */
export const TABLE_LOOK: Record<TableFloorState, StatusLook> = {
  free: { tone: 'neutral', icon: '', labelKey: 'tables.state.free' },
  seated: { tone: 'info', icon: '◌', labelKey: 'tables.state.seated' },
  ordered: { tone: 'warning', icon: '◐', labelKey: 'tables.state.ordered' },
  served: { tone: 'success', icon: '●', labelKey: 'tables.state.served' },
  billRequested: {
    tone: 'notice',
    icon: '€',
    labelKey: 'tables.state.billRequested',
  },
  paid: { tone: 'neutral', icon: '✓', labelKey: 'tables.state.paid' },
};

/** Ticket age on the kitchen screen and the waiter's orders list. */
export const KDS_AGE_LOOK: Record<KdsTimerUrgency, StatusLook> = {
  fresh: { tone: 'success', icon: '●', labelKey: 'kds.ageState.fresh' },
  warning: { tone: 'warning', icon: '▲', labelKey: 'kds.ageState.warning' },
  late: { tone: 'danger', icon: '■', labelKey: 'kds.ageState.late' },
};

/** Header status lights. */
export type StatusLightColor = 'green' | 'amber' | 'red' | 'off';
export const LIGHT_LOOK: Record<StatusLightColor, StatusLook> = {
  green: { tone: 'success', icon: '●', labelKey: 'statusLights.ok' },
  amber: { tone: 'warning', icon: '▲', labelKey: 'statusLights.attention' },
  red: { tone: 'danger', icon: '■', labelKey: 'statusLights.down' },
  off: { tone: 'neutral', icon: '○', labelKey: 'statusLights.off' },
};
