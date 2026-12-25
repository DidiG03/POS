import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { toast, useToastStore } from './toasts';

const shown = () => useToastStore.getState().toasts.map((x) => x.message);
const close = (message: string) => {
  const { toasts, remove } = useToastStore.getState();
  remove(toasts.find((x) => x.message === message)!.id);
};

describe('toasts', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal('window', globalThis);
    useToastStore.getState().clear();
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('refreshes the same message instead of stacking it', () => {
    toast.warn('Slow');
    toast.info('Hello');
    toast.warn('Slow');
    expect(shown()).toEqual(['Slow', 'Hello']);
  });

  it('puts the latest news about one thing in the place of the last', () => {
    toast.error('Bar offline: receipts wait', { group: 'bar' });
    toast.error('Kitchen offline', { group: 'kitchen' });
    toast.error('Bar offline: slips wait', { group: 'bar' });
    expect(shown()).toEqual(['Bar offline: slips wait', 'Kitchen offline']);
  });

  it('keeps quiet for a while about something the reader closed', () => {
    const offline = () =>
      toast.error('Bar offline', { group: 'bar', quietMs: 60_000 });
    offline();
    close('Bar offline');
    expect(offline()).toBe('');
    expect(shown()).toEqual([]);
    vi.advanceTimersByTime(60_000);
    offline();
    expect(shown()).toEqual(['Bar offline']);
  });

  it('counts the quiet time from when a passing notice left the screen', () => {
    const none = () =>
      toast.warn('No printer', { group: 'n', quietMs: 60_000 });
    none();
    vi.advanceTimersByTime(10_000);
    expect(shown()).toEqual([]);
    none();
    expect(shown()).toEqual([]);
    vi.advanceTimersByTime(60_000);
    none();
    expect(shown()).toEqual(['No printer']);
  });

  it('takes down what is settled, and lets it speak again next time', () => {
    const offline = (p: string) =>
      toast.error(`${p} offline`, { group: `off:${p}`, quietMs: 60_000 });
    offline('Bar');
    offline('Kitchen');
    close('Bar offline');
    useToastStore.getState().settleGroups((g) => g === 'off:Bar');
    offline('Bar');
    expect(shown()).toEqual(['Bar offline', 'Kitchen offline']);
    useToastStore.getState().settleGroups((g) => g.startsWith('off:'));
    expect(shown()).toEqual([]);
  });
});
