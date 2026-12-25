import type { PaymentApprovalPurpose } from '@shared/approvalPurpose';

import { Modal } from '../../../components/ui/Modal';

import type { TFunction } from 'i18next';

export type ManagerApprovalModalProps = {
  approvalModal: {
    open: boolean;
    action: string;
    kind: 'MANAGER' | 'ADMIN';
    pin: string;
    error: string | null;
  };
  t: TFunction<'translation', undefined>;
  setApprovalModal: React.Dispatch<
    React.SetStateAction<{
      open: boolean;
      action: string;
      kind: 'MANAGER' | 'ADMIN';
      pin: string;
      error: string | null;
    }>
  >;
  approvalResolveRef: React.RefObject<
    | ((
        v: {
          userId: number;
          userName: string;
          approvalToken?: string | undefined;
        } | null,
      ) => void)
    | null
  >;
  approvalPurposeRef: React.RefObject<PaymentApprovalPurpose | null>;
  approvalPinError: (r: unknown) => string;
};

export function ManagerApprovalModal({
  approvalModal,
  t,
  setApprovalModal,
  approvalResolveRef,
  approvalPurposeRef,
  approvalPinError,
}: ManagerApprovalModalProps) {
  return (
    <>
      {approvalModal.open && (
        <Modal
          open
          size="sm"
          dismissable={false}
          title={
            approvalModal.kind === 'ADMIN'
              ? t('order.adminApproval')
              : t('order.managerApproval')
          }
          onClose={() => {
            setApprovalModal({
              open: false,
              action: '',
              kind: 'MANAGER',
              pin: '',
              error: null,
            });
            approvalResolveRef.current?.(null);
            approvalResolveRef.current = null;
          }}
        >
          <div className="mb-3 text-sm text-[color:var(--pos-fg-muted)]">
            {approvalModal.action}
          </div>
          <input
            autoFocus
            type="password"
            inputMode="numeric"
            className="pos-input py-3 text-center tracking-[0.45em] tabular-nums"
            placeholder={
              approvalModal.kind === 'ADMIN'
                ? t('order.enterAdminPin')
                : t('order.enterManagerPin')
            }
            value={approvalModal.pin}
            onChange={(e) =>
              setApprovalModal((s) => ({
                ...s,
                pin: e.target.value.replace(/[^0-9]/g, '').slice(0, 6),
                error: null,
              }))
            }
            onKeyDown={async (e) => {
              if (e.key !== 'Enter') return;
              const pin = approvalModal.pin;
              try {
                const r = await window.api.auth.verifyManagerPin(
                  pin,
                  approvalPurposeRef.current ?? undefined,
                );
                if (!r?.ok) {
                  setApprovalModal((s) => ({
                    ...s,
                    error: approvalPinError(r),
                  }));
                  return;
                }
                setApprovalModal({
                  open: false,
                  action: '',
                  kind: 'MANAGER',
                  pin: '',
                  error: null,
                });
                approvalResolveRef.current?.({
                  userId: Number((r as any).userId || 0),
                  userName: String(
                    (r as any).userName ||
                      (approvalModal.kind === 'ADMIN'
                        ? t('common.admin')
                        : t('common.manager')),
                  ),
                  approvalToken:
                    String((r as any).approvalToken || '') || undefined,
                });
                approvalResolveRef.current = null;
              } catch (err: any) {
                const status = Number(err?.status || 0);
                const msg =
                  status === 401
                    ? t('order.sessionExpiredLogin')
                    : t('order.verifyPinFailed');
                setApprovalModal((s) => ({ ...s, error: msg }));
              }
            }}
          />
          {approvalModal.error && (
            <div className="pos-alert mt-2">{approvalModal.error}</div>
          )}
          <div className="mt-4 flex gap-2">
            <button
              type="button"
              className="pos-ticket-tool"
              onClick={() => {
                setApprovalModal({
                  open: false,
                  action: '',
                  kind: 'MANAGER',
                  pin: '',
                  error: null,
                });
                approvalResolveRef.current?.(null);
                approvalResolveRef.current = null;
              }}
            >
              {t('common.cancel')}
            </button>
            <button
              type="button"
              className="pos-ticket-pay !w-auto flex-1"
              onClick={async () => {
                const pin = approvalModal.pin;
                try {
                  const r = await window.api.auth.verifyManagerPin(
                    pin,
                    approvalPurposeRef.current ?? undefined,
                  );
                  if (!r?.ok) {
                    setApprovalModal((s) => ({
                      ...s,
                      error: approvalPinError(r),
                    }));
                    return;
                  }
                  setApprovalModal({
                    open: false,
                    action: '',
                    kind: 'MANAGER',
                    pin: '',
                    error: null,
                  });
                  approvalResolveRef.current?.({
                    userId: Number((r as any).userId || 0),
                    userName: String(
                      (r as any).userName ||
                        (approvalModal.kind === 'ADMIN'
                          ? t('common.admin')
                          : t('common.manager')),
                    ),
                    approvalToken:
                      String((r as any).approvalToken || '') || undefined,
                  });
                  approvalResolveRef.current = null;
                } catch (err: any) {
                  const status = Number(err?.status || 0);
                  const msg =
                    status === 401
                      ? t('order.sessionExpiredLogin')
                      : t('order.verifyPinFailed');
                  setApprovalModal((s) => ({ ...s, error: msg }));
                }
              }}
            >
              {t('common.approve')}
            </button>
          </div>
        </Modal>
      )}
    </>
  );
}
