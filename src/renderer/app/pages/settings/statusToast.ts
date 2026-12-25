import { useCallback } from 'react';
import { toast } from '../../../stores/toasts';

export type StatusTone = 'ok' | 'warn' | 'error';

/**
 * Feedback from a settings action.
 *
 * These used to print as a line of text under the card that produced them,
 * which on a page this long meant the answer to "did that work?" appeared
 * wherever you were not looking — and then sat there, still green, long
 * after it stopped being true. They go to the toaster instead.
 *
 * The old callers cleared the line by passing null or an empty string
 * before starting work. There is no line to clear now, so an empty message
 * is simply ignored and those calls can stay where they read naturally.
 */
export function useStatusToast(defaultTone: StatusTone = 'ok') {
  return useCallback(
    (message?: string | null, tone: StatusTone = defaultTone) => {
      // The provider's replies chain their parts with " · ", which reads as
      // one long run-on inside a toast. One part per line.
      const text = String(message ?? '')
        .trim()
        .replace(/ · /g, '\n');
      if (!text) return;
      if (tone === 'error') toast.error(text);
      else if (tone === 'warn') toast.warn(text);
      else toast.success(text);
    },
    [defaultTone],
  );
}
