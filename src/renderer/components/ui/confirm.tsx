import { create } from 'zustand';
import { useTranslation } from 'react-i18next';
import { ConfirmDialog } from './Modal';

type ConfirmRequest = {
  title: string;
  body?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  destructive?: boolean;
  resolve: (ok: boolean) => void;
};

type ConfirmState = {
  request: ConfirmRequest | null;
  ask: (opts: Omit<ConfirmRequest, 'resolve'>) => Promise<boolean>;
};

export const useConfirmStore = create<ConfirmState>((set, get) => ({
  request: null,
  ask: (opts) =>
    new Promise((resolve) => {
      const prev = get().request;
      if (prev) prev.resolve(false);
      set({ request: { ...opts, resolve } });
    }),
}));

/** App dialog instead of window.confirm. Resolves false if another prompt replaces it. */
export function confirm(opts: {
  title: string;
  body?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  destructive?: boolean;
}): Promise<boolean> {
  return useConfirmStore.getState().ask(opts);
}

export function ConfirmHost() {
  const { t } = useTranslation();
  const request = useConfirmStore((s) => s.request);
  const close = (ok: boolean) => {
    const cur = useConfirmStore.getState().request;
    if (!cur) return;
    useConfirmStore.setState({ request: null });
    cur.resolve(ok);
  };
  return (
    <ConfirmDialog
      open={request != null}
      title={request?.title ?? ''}
      body={request?.body}
      confirmLabel={request?.confirmLabel || t('common.confirm')}
      cancelLabel={request?.cancelLabel || t('common.cancel')}
      destructive={request?.destructive}
      onConfirm={() => close(true)}
      onCancel={() => close(false)}
    />
  );
}
