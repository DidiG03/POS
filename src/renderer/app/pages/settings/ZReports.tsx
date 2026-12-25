import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { confirm } from '../../../components/ui/confirm';
import { errorMessage } from '../../../utils/errorMessage';
import { formatDateTimeShort } from '@shared/dateText';

/** End-of-day Z report: issue one, see the latest, print one again. */
export function ZReports() {
  const { t } = useTranslation();
  const api = (window.api as any).admin as
    | {
        issueZReport?: (i?: { confirmEmpty?: boolean }) => Promise<any>;
        listZReports?: () => Promise<any[]>;
        reprintZReport?: (i: { number: number }) => Promise<any>;
      }
    | undefined;
  const [rows, setRows] = useState<any[]>([]);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<{ ok: boolean; text: string } | null>(
    null,
  );
  const load = useCallback(async () => {
    try {
      setRows((await api?.listZReports?.()) ?? []);
    } catch {
      setRows([]);
    }
  }, [api]);
  useEffect(() => {
    void load();
  }, [load]);
  if (!api?.issueZReport) return null;
  const issue = async () => {
    if (!(await confirm({ title: t('zReport.confirm'), destructive: true })))
      return;
    setBusy(true);
    setStatus(null);
    try {
      let r = await api.issueZReport!();
      // Nothing since the last Z: issue an empty one only if asked to.
      if (r?.code === 'Z_EMPTY') {
        if (
          !(await confirm({
            title: t('zReport.confirmEmpty'),
            destructive: true,
          }))
        )
          return;
        r = await api.issueZReport!({ confirmEmpty: true });
      }
      // Not issued (the figures could not all be read): nothing was
      // numbered, so the same Z can be tried again.
      if (r?.ok === false) {
        setStatus({ ok: false, text: String(r?.error || t('zReport.failed')) });
        return;
      }
      setStatus({
        ok: true,
        text: t(r?.printed ? 'zReport.issued' : 'zReport.issuedNotPrinted', {
          number: r?.report?.number,
        }),
      });
      await load();
    } catch (e: any) {
      setStatus({ ok: false, text: errorMessage(e, t('zReport.failed')) });
    } finally {
      setBusy(false);
    }
  };
  const reprint = async (number: number) => {
    setBusy(true);
    try {
      const r = await api.reprintZReport?.({ number });
      setStatus(
        r?.ok
          ? { ok: true, text: t('zReport.reprinted', { number }) }
          : { ok: false, text: String(r?.error || t('zReport.failed')) },
      );
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="block mt-4">
      <div className="text-sm mb-1">{t('zReport.title')}</div>
      <div className="text-2xs opacity-60 mb-2">{t('zReport.help')}</div>
      <button
        type="button"
        disabled={busy}
        className="px-3 py-1.5 rounded bg-accent-strong hover:bg-accent-strong/85 disabled:opacity-50"
        onClick={() => void issue()}
      >
        {t('zReport.issue')}
      </button>
      {status ? (
        <div
          className={`text-xs mt-2 ${status.ok ? 'text-success' : 'text-danger'}`}
        >
          {status.text}
        </div>
      ) : null}
      {rows.length ? (
        <ul className="mt-3 flex flex-col gap-1 text-xs">
          {rows.map((z) => (
            <li key={z.number} className="flex items-center gap-2">
              <span className="font-medium">Z {z.number}</span>
              <span className="opacity-70">
                {formatDateTimeShort(z.issuedAt)} ·{' '}
                {t('zReport.salesCount', { count: z.sales?.count ?? 0 })} ·{' '}
                {Number(z.sales?.gross ?? 0).toFixed(2)} {z.currency}
              </span>
              <button
                type="button"
                disabled={busy}
                className="ml-auto px-2 py-0.5 rounded bg-gray-700 hover:bg-gray-600 disabled:opacity-50"
                onClick={() => void reprint(Number(z.number))}
              >
                {t('zReport.reprint')}
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
