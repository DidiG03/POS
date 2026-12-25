import { create } from 'zustand';
import { errorMessage } from '../utils/errorMessage';

async function hapticForToast(kind: 'medium' | 'heavy'): Promise<void> {
  try {
    const { haptic } = await import('../utils/haptics');
    haptic(kind);
  } catch {
    // Electron / missing plugin
  }
}

export type ToastLevel = 'error' | 'warn' | 'info' | 'success';

export type Toast = {
  id: string;
  level: ToastLevel;
  title?: string;
  message: string;
  detail?: string;
  createdAt: number;
  timeoutMs: number | null;
  /** One button on the toast, e.g. "Undo"; pressing it also closes it. */
  action?: { label: string; onPress: () => void };
  /** Toasts about the same thing: a new one takes the old one's place. */
  group?: string;
};

type PushToastInput = {
  level: ToastLevel;
  title?: string;
  message: string;
  detail?: string;
  timeoutMs?: number | null;
  action?: { label: string; onPress: () => void };
  group?: string;
  /** Once this group's toast is gone from the screen, not again this long. */
  quietMs?: number;
};

interface ToastState {
  toasts: Toast[];
  /** The toast's id, or '' when its group is being kept quiet. */
  push: (t: PushToastInput) => string;
  remove: (id: string) => void;
  /** These groups' subject is over: take them down, and let them speak again. */
  settleGroups: (about: (group: string) => boolean) => void;
  clear: () => void;
}

const timers = new Map<string, number>();
/** When each group's toast was last closed, by hand or by its timer. */
const groupGoneAt = new Map<string, number>();

function genId(): string {
  return `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

function defaultTimeoutMs(level: ToastLevel): number | null {
  // Errors stay until someone dismisses them. A 12s toast is easy to miss
  // while taking an order. Pass timeoutMs to auto-hide a specific error.
  if (level === 'error') return null;
  if (level === 'warn') return 10_000;
  return 6_000;
}

export const useToastStore = create<ToastState>((set, get) => ({
  toasts: [],
  push: (t) => {
    const { group } = t;
    if (group && t.quietMs) {
      const goneAt = groupGoneAt.get(group);
      if (goneAt !== undefined && Date.now() - goneAt < t.quietMs) return '';
    }
    // The same message again (a repeated tap, a retry loop) refreshes the
    // toast already showing instead of stacking a copy under it, and so
    // does the next news about the same thing.
    for (const x of get().toasts) {
      const twin =
        x.level === t.level &&
        (x.title || '') === (t.title || '') &&
        x.message === t.message;
      if (twin || (group && x.group === group)) get().remove(x.id);
    }
    if (group) groupGoneAt.delete(group);
    const id = genId();
    const createdAt = Date.now();
    const timeoutMs =
      typeof t.timeoutMs === 'undefined'
        ? defaultTimeoutMs(t.level)
        : t.timeoutMs;

    if (t.level === 'success') void hapticForToast('medium');
    else if (t.level === 'warn') void hapticForToast('medium');
    else if (t.level === 'error') void hapticForToast('heavy');

    set((s) => {
      const next: Toast = {
        id,
        level: t.level,
        title: t.title,
        message: t.message,
        detail: t.detail,
        action: t.action,
        group,
        createdAt,
        timeoutMs: timeoutMs ?? null,
      };
      // Keep newest first, cap to avoid infinite growth.
      const toasts = [next, ...s.toasts].slice(0, 5);
      return { toasts };
    });

    if (timeoutMs != null) {
      const existing = timers.get(id);
      if (existing) window.clearTimeout(existing);
      const timer = window.setTimeout(
        () => {
          get().remove(id);
        },
        Math.max(250, timeoutMs),
      );
      timers.set(id, timer);
    }

    return id;
  },
  remove: (id) => {
    const t = timers.get(id);
    if (t) window.clearTimeout(t);
    timers.delete(id);
    const group = get().toasts.find((x) => x.id === id)?.group;
    if (group) groupGoneAt.set(group, Date.now());
    set((s) => ({ toasts: s.toasts.filter((x) => x.id !== id) }));
  },
  settleGroups: (about) => {
    for (const x of get().toasts) {
      if (x.group && about(x.group)) get().remove(x.id);
    }
    for (const group of [...groupGoneAt.keys()]) {
      if (about(group)) groupGoneAt.delete(group);
    }
  },
  clear: () => {
    for (const t of timers.values()) window.clearTimeout(t);
    timers.clear();
    groupGoneAt.clear();
    set({ toasts: [] });
  },
}));

function normalizeErrorDetail(e: unknown): string | undefined {
  if (!e) return undefined;
  if (typeof e === 'string') return e;
  const anyE = e as any;
  const msg = anyE?.message ? String(anyE.message) : '';
  const stack = anyE?.stack ? String(anyE.stack) : '';
  const out = [msg, stack].filter(Boolean).join('\n');
  return out || undefined;
}

type ToastOptions = Omit<PushToastInput, 'level' | 'message'>;

function raise(level: ToastLevel) {
  return (message: string, opts: ToastOptions = {}): string =>
    useToastStore.getState().push({ ...opts, level, message });
}

export const toast = {
  error: raise('error'),
  warn: raise('warn'),
  info: raise('info'),
  success: raise('success'),
  fromError(
    e: unknown,
    fallbackMessage: string,
    opts: { title?: string; timeoutMs?: number | null } = {},
  ) {
    useToastStore.getState().push({
      ...opts,
      level: 'error',
      message: errorMessage(e, fallbackMessage),
      detail: normalizeErrorDetail(e),
    });
  },
};
