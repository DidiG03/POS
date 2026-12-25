/**
 * An error in words for the person at the screen.
 *
 * `window.api` hands over what went wrong as the machine saw it: Electron
 * wraps what a handler threw ("Error invoking remote method 'x': Error: …")
 * and a lost connection comes as the browser's words or a code ("Failed to
 * fetch", "till_timeout"). The error itself stays as it is: the offline
 * queue recognises a lost connection by that text.
 */
import i18n from '../i18n/config';
import { isTimeoutError, isTransientNetworkError } from './networkError';

const FROM_HANDLER =
  /Error invoking remote method '[^']+':\s*(?:Error:\s*)?(.*)$/s;

export function errorMessage(error: unknown, fallback: string): string {
  if (isTimeoutError(error)) return i18n.t('common.tillTimeout');
  if (isTransientNetworkError(error)) return i18n.t('common.tillUnreachable');
  const raw =
    typeof error === 'string'
      ? error
      : String((error as { message?: unknown } | null)?.message ?? '');
  const text = (FROM_HANDLER.exec(raw)?.[1] ?? raw).trim();
  return text || fallback;
}
