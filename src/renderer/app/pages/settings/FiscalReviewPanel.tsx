import { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import type { FiscalReviewDTO } from '@shared/ipc';
import { confirm } from '../../../components/ui/confirm';
import { cn } from '../../../components/ui/cn';
import { makeFormatAmount } from '../../../utils/format';
import { useStatusToast } from './statusToast';
import { errorMessage } from '../../../utils/errorMessage';
import { formatDateTimeShort } from '@shared/dateText';

/**
 * Payments the POS refused to retry because it could not tell whether
 * easyPos had already registered the invoice.
 *
 * Only an admin looking at easyPos can settle these, so the panel asks
 * exactly one question — is the invoice there or not — and makes the
 * consequence of each answer explicit. Both answers are irreversible in
 * practice: "not there" sends the payment again, "there" records it as
 * done forever.
 */
export function FiscalReviewPanel() {
  const { t } = useTranslation();
  const [params] = useSearchParams();
  const [rows, setRows] = useState<FiscalReviewDTO[] | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [nslf, setNslf] = useState('');
  const [nivf, setNivf] = useState('');
  const setStatus = useStatusToast();

  const supported = Boolean(window.api.settings.listFiscalReviews);

  const load = useCallback(async () => {
    if (!supported) return;
    try {
      setRows((await window.api.settings.listFiscalReviews?.()) ?? []);
    } catch {
      setRows([]);
    }
  }, [supported]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!rows?.length) return;
    const doc = String(params.get('doc') || '')
      .trim()
      .toLowerCase();
    const table = String(params.get('table') || '').trim();
    const area = String(params.get('area') || '').trim();
    const nslf = String(params.get('nslf') || '')
      .trim()
      .toLowerCase();
    const match =
      rows.find((row) => {
        const key = String(row.idempotencyKey || '').toLowerCase();
        return Boolean(doc && key && (key === doc || key.startsWith(doc)));
      }) ||
      rows.find((row) => {
        const have = String(row.nslf || '').toLowerCase();
        return Boolean(
          nslf && have && (have === nslf || have.startsWith(nslf)),
        );
      }) ||
      rows.find(
        (row) =>
          Boolean(table) &&
          String(row.tableLabel || '') === table &&
          (!area || String(row.area || '') === area),
      );
    if (match) setExpanded(match.idempotencyKey);
    const id = match
      ? `fiscal-review-${match.idempotencyKey}`
      : 'fiscal-review';
    window.setTimeout(() => {
      document.getElementById(id)?.scrollIntoView({
        block: 'center',
        behavior: 'smooth',
      });
    }, 50);
  }, [rows, params]);

  const resolve = async (
    idempotencyKey: string,
    resolution: 'retry' | 'registered' | 'corrected',
    kind?: string,
  ) => {
    // Sending again an invoice easyPos already filed files the sale twice
    // (QA v0.2.103, H2): make the reviewer confirm they looked first. Not
    // for one easyPos refused or that was never sent: it cannot be filed
    // (QA v0.2.104, #11; the till checks this itself too).
    const definite = kind === 'rejected' || kind === 'not-sent';
    if (
      resolution === 'retry' &&
      !definite &&
      !(await confirm({
        title: t('fiscal.reviewRetryConfirm', { docId: idempotencyKey }),
      }))
    ) {
      return;
    }
    setBusyKey(idempotencyKey);
    try {
      const r = await window.api.settings.resolveFiscalReview?.({
        idempotencyKey,
        resolution,
        ...(resolution === 'registered'
          ? { nslf: nslf.trim(), nivf: nivf.trim() }
          : {}),
        ...(resolution === 'retry' ? { confirmedNotFiled: true } : {}),
      });
      if (r?.ok)
        setStatus(
          r.outcome === 'filed'
            ? t('fiscal.reviewAlreadyFiled')
            : t('fiscal.reviewResolved'),
        );
      else setStatus(r?.error || t('fiscal.reviewFailed'), 'error');
      setExpanded(null);
      setNslf('');
      setNivf('');
      await load();
    } catch (e: any) {
      setStatus(errorMessage(e, t('fiscal.reviewFailed')), 'error');
    } finally {
      setBusyKey(null);
    }
  };

  // Stay out of the way entirely when there is nothing to reconcile.
  if (!supported || !rows || rows.length === 0) return null;

  return (
    <div className="mb-4 rounded border border-warning-line bg-warning-soft p-3">
      <div className="font-medium text-warning">
        {t('fiscal.reviewTitle')} ({rows.length})
      </div>
      <div className="text-2xs opacity-80 mt-1 mb-3">
        {t('fiscal.reviewHelp')}
      </div>

      <div className="flex flex-col gap-2">
        {rows.map((row) => {
          const open = expanded === row.idempotencyKey;
          const busy = busyKey === row.idempotencyKey;
          return (
            <div
              key={row.idempotencyKey}
              id={`fiscal-review-${row.idempotencyKey}`}
              className={cn(
                'rounded bg-gray-900/60 p-2 text-xs',
                expanded === row.idempotencyKey && 'ring-1 ring-warning/70',
              )}
            >
              <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                <span className="font-medium">
                  {[
                    row.area,
                    row.tableLabel &&
                      t('tables.tableLabel', { label: row.tableLabel }),
                  ]
                    .filter(Boolean)
                    .join(' ') || '—'}
                </span>
                <span className="rounded bg-warning-soft px-1.5 py-0.5 text-2xs uppercase tracking-wide">
                  {row.kind === 'correction-required'
                    ? t('fiscal.reviewKindCorrection')
                    : row.kind === 'deferred'
                      ? t('fiscal.reviewKindDeferred')
                      : row.kind === 'unrecorded'
                        ? t('fiscal.reviewKindUnrecorded')
                        : row.kind === 'rejected'
                          ? t('fiscal.reviewKindRejected')
                          : row.kind === 'not-sent'
                            ? t('fiscal.reviewKindNotSent')
                            : t('fiscal.reviewKindUnknown')}
                </span>
                {row.total != null ? (
                  <span className="tabular-nums">
                    {makeFormatAmount()(Number(row.total))}
                  </span>
                ) : null}
                <span className="opacity-60">
                  {formatDateTimeShort(row.updatedAt)}
                </span>
                <span className="opacity-60">
                  {t('fiscal.reviewAttempts', { count: row.attempts })}
                </span>
              </div>
              <div className="mt-1 font-mono break-all opacity-80">
                {t('fiscal.reviewDocId')}: {row.idempotencyKey}
              </div>
              {row.nivf || row.nslf ? (
                <div className="mt-1 font-mono break-all opacity-80">
                  {[
                    row.nivf && `${t('fiscal.reviewNivf')}: ${row.nivf}`,
                    row.nslf && `${t('fiscal.reviewNslf')}: ${row.nslf}`,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </div>
              ) : null}
              {row.lastError ? (
                <div className="mt-1 opacity-70 break-words">
                  {row.lastError}
                </div>
              ) : null}

              {/* A correction has one honest answer: file it in easyPos,
                  then say so. Retrying or re-recording makes no sense. */}
              {row.kind === 'deferred' ? (
                <div className="mt-2 flex flex-col gap-1 border-t border-gray-700 pt-2 opacity-80">
                  <div>{t('fiscal.reviewDeferredHelp')}</div>
                  {(() => {
                    const end = Date.parse(String(row.deadlineAt || ''));
                    if (!Number.isFinite(end)) return null;
                    const hours = Math.round((end - Date.now()) / 36e5);
                    return (
                      <div>
                        {hours > 0
                          ? t('fiscal.reviewDeferredDeadline', { hours })
                          : t('fiscal.reviewDeferredOverdue')}
                      </div>
                    );
                  })()}
                </div>
              ) : row.kind === 'unrecorded' ? (
                <div className="mt-2 flex flex-col gap-2 border-t border-gray-700 pt-2">
                  <div className="opacity-80">
                    {t('fiscal.reviewUnrecordedHelp')}
                  </div>
                  <div>
                    <button
                      type="button"
                      disabled={busy}
                      className="px-3 py-1.5 rounded bg-success-strong hover:bg-success-strong/85 disabled:opacity-50"
                      onClick={() =>
                        void resolve(row.idempotencyKey, 'corrected')
                      }
                    >
                      {t('fiscal.reviewConfirmCancelled')}
                    </button>
                  </div>
                </div>
              ) : row.kind === 'correction-required' ? (
                <div className="mt-2 flex flex-col gap-2 border-t border-gray-700 pt-2">
                  <div className="opacity-80">
                    {t('fiscal.reviewCorrectionHelp')}
                  </div>
                  <div>
                    <button
                      type="button"
                      disabled={busy}
                      className="px-3 py-1.5 rounded bg-success-strong hover:bg-success-strong/85 disabled:opacity-50"
                      onClick={() =>
                        void resolve(row.idempotencyKey, 'corrected')
                      }
                    >
                      {t('fiscal.reviewConfirmCorrected')}
                    </button>
                  </div>
                </div>
              ) : row.kind === 'not-sent' || row.kind === 'rejected' ? (
                // Certainly not in easyPos (never sent, or refused): no
                // lookup to do, just file it (the till checks this too).
                // Only an older till still lists 'not-sent' rows.
                <div className="mt-2 flex flex-col gap-2 border-t border-gray-700 pt-2">
                  <div className="opacity-80">
                    {row.kind === 'not-sent'
                      ? t('fiscal.reviewNotSentHelp')
                      : t('fiscal.reviewRejectedHelp')}
                  </div>
                  <div>
                    <button
                      type="button"
                      disabled={busy}
                      className="px-3 py-1.5 rounded bg-success-strong text-success-on hover:bg-success-strong/85 disabled:opacity-50"
                      onClick={() =>
                        void resolve(row.idempotencyKey, 'retry', row.kind)
                      }
                    >
                      {t('fiscal.reviewSendAgain')}
                    </button>
                  </div>
                </div>
              ) : open ? (
                <div className="mt-2 flex flex-col gap-2 border-t border-gray-700 pt-2">
                  <div className="opacity-80">
                    {t('fiscal.reviewFoundHelp')}
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <label className="flex-1 min-w-[140px]">
                      <div className="mb-1">{t('fiscal.reviewNslf')}</div>
                      <input
                        className="w-full bg-gray-800 rounded px-2 py-1"
                        value={nslf}
                        onChange={(e) => setNslf(e.target.value)}
                      />
                    </label>
                    <label className="flex-1 min-w-[140px]">
                      <div className="mb-1">{t('fiscal.reviewNivf')}</div>
                      <input
                        className="w-full bg-gray-800 rounded px-2 py-1"
                        value={nivf}
                        onChange={(e) => setNivf(e.target.value)}
                      />
                    </label>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      disabled={busy}
                      className="px-3 py-1.5 rounded bg-success-strong hover:bg-success-strong/85 disabled:opacity-50"
                      onClick={() =>
                        void resolve(row.idempotencyKey, 'registered')
                      }
                    >
                      {t('fiscal.reviewConfirmFound')}
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      className="px-3 py-1.5 rounded bg-gray-700 hover:bg-gray-600 disabled:opacity-50"
                      onClick={() => setExpanded(null)}
                    >
                      {t('common.cancel')}
                    </button>
                  </div>
                </div>
              ) : (
                <div className="mt-2 flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={busy}
                    className="px-3 py-1.5 rounded bg-gray-700 hover:bg-gray-600 disabled:opacity-50"
                    onClick={() => {
                      setExpanded(row.idempotencyKey);
                      setNslf('');
                      setNivf('');
                    }}
                  >
                    {t('fiscal.reviewFound')}
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    className="px-3 py-1.5 rounded bg-gray-700 hover:bg-gray-600 disabled:opacity-50"
                    title={t('fiscal.reviewNotFoundHelp')}
                    onClick={() =>
                      void resolve(row.idempotencyKey, 'retry', row.kind)
                    }
                  >
                    {t('fiscal.reviewNotFound')}
                  </button>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
