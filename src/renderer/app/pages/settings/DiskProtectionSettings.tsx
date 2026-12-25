import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { SettingsCard, SettingsHeader } from '../../components/SettingsChrome';
import { Button } from '../../../components/ui/Button';
import { Field, Input } from '../../../components/ui/Field';
import { Modal } from '../../../components/ui/Modal';
import { isTillOnly } from '@shared/tillOnly';
import { useStatusToast } from './statusToast';
import { errorMessage } from '../../../utils/errorMessage';

export function DiskProtectionSettings() {
  const { t } = useTranslation();
  const setStatus = useStatusToast();
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [prefs, setPrefs] = useState<{
    state: string;
    unlockMode: 'os' | 'disabled';
    osAvailable: boolean;
    protectionOff: boolean;
    ledger: 'plain' | 'encrypted' | 'none';
  } | null>(null);
  const [ledgerAction, setLedgerAction] = useState<
    'repair' | 'disable' | 'enable' | null
  >(null);
  const [ledgerBusy, setLedgerBusy] = useState(false);
  const [ledgerResult, setLedgerResult] = useState<{
    tone: 'ok' | 'error';
    lines: string[];
  } | null>(null);
  const [eraseOpen, setEraseOpen] = useState(false);
  const [eraseTyped, setEraseTyped] = useState('');
  const erasePhrase = t('settingsVault.erasePhrase');
  const vaultLocked =
    prefs?.state === 'locked' ||
    prefs?.state === 'setup' ||
    prefs?.state === 'broken';

  async function reload() {
    setLoading(true);
    try {
      const api = window.api.vault;
      const next = api?.getPrefs
        ? await api.getPrefs()
        : await api?.getStatus();
      if (next && 'unlockMode' in next) {
        setPrefs({
          state: String(next.state || 'disabled'),
          unlockMode: (next.unlockMode || 'disabled') as 'os' | 'disabled',
          osAvailable: Boolean(next.osAvailable),
          protectionOff: Boolean((next as any).protectionOff),
          ledger: ((next as any).ledger || 'none') as
            | 'plain'
            | 'encrypted'
            | 'none',
        });
      } else {
        setPrefs(null);
      }
    } catch {
      setPrefs(null);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void reload();
  }, []);

  async function runLedgerAction() {
    const action = ledgerAction;
    const api = window.api.vault;
    if (!action || !api) return;
    setLedgerBusy(true);
    setLedgerResult(null);
    try {
      if (action === 'enable') {
        await api.enableProtection?.();
        setLedgerAction(null);
        setStatus(t('settingsVault.enableRestarting'));
        return;
      }
      const r =
        action === 'repair'
          ? await api.repair?.()
          : await api.disableProtection?.();
      if (!r) throw new Error('not supported');
      if (r.ok) {
        const lines = [
          action === 'repair'
            ? r.issuesFound
              ? t('settingsVault.repairFixed', { rows: r.rows })
              : t('settingsVault.repairHealthy', { rows: r.rows })
            : t('settingsVault.disableDone', { rows: r.rows }),
          ...r.issues,
          t('settingsVault.oldFileKept', { file: r.backupFile }),
        ];
        setLedgerResult({ tone: 'ok', lines });
        setStatus(lines[0]);
      } else {
        const lines = [
          action === 'repair'
            ? t('settingsVault.repairFailed')
            : t('settingsVault.disableFailed'),
          ...(r.detail ? [r.detail] : []),
          ...(r.issues || []).filter((x) => x !== 'ok'),
        ];
        setLedgerResult({ tone: 'error', lines });
        setStatus(lines[0], 'error');
      }
      setLedgerAction(null);
      await reload();
    } catch (e: any) {
      const msg = isTillOnly(e) ? t('common.tillOnly') : errorMessage(e, '');
      setLedgerResult({
        tone: 'error',
        lines: [t('settingsVault.actionFailed'), msg].filter(Boolean),
      });
      setLedgerAction(null);
    } finally {
      setLedgerBusy(false);
    }
  }

  async function eraseAll() {
    if (eraseTyped.trim().toUpperCase() !== erasePhrase.toUpperCase()) return;
    setBusy(true);
    try {
      const r = await window.api.admin.eraseTickets({ confirm: erasePhrase });
      if (!r?.ok) {
        setStatus(
          r?.error === 'backup-failed'
            ? t('settingsVault.eraseBackupFailed')
            : t('settingsVault.eraseFailed'),
          'error',
        );
        return;
      }
      setEraseOpen(false);
      setEraseTyped('');
      setStatus(t('settingsVault.erased'));
    } catch (e) {
      if (isTillOnly(e)) {
        setEraseOpen(false);
        setEraseTyped('');
        setStatus(t('common.tillOnly'), 'error');
        return;
      }
      setStatus(t('settingsVault.eraseFailed'), 'error');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <SettingsHeader
        title={t('settingsVault.title')}
        description={t('settingsVault.help')}
      />
      <SettingsCard>
        {loading ? (
          <div className="text-ui text-gray-400">{t('common.loading')}</div>
        ) : prefs?.protectionOff && prefs.state === 'disabled' ? (
          <div className="space-y-3">
            <p className="text-ui leading-relaxed text-gray-400">
              {t('settingsVault.statusTurnedOff')}
            </p>
            <Button
              disabled={ledgerBusy}
              onClick={() => setLedgerAction('enable')}
            >
              {t('settingsVault.enableButton')}
            </Button>
          </div>
        ) : !prefs || prefs.state === 'disabled' ? (
          <p className="text-ui leading-relaxed text-gray-400">
            {t('settingsVault.statusOff')}
          </p>
        ) : prefs.state === 'locked' || prefs.state === 'setup' ? (
          <p className="text-ui leading-relaxed text-gray-400">
            {t('settingsVault.statusLocked')}
          </p>
        ) : prefs.state === 'broken' ? (
          <p className="text-ui leading-relaxed text-gray-400">
            {t('settingsVault.statusBroken')}
          </p>
        ) : (
          <div className="space-y-4">
            <p className="text-ui leading-relaxed text-gray-400">
              {t('settingsVault.statusOs')}
            </p>
            {!prefs.osAvailable ? (
              <p className="text-xs leading-relaxed text-gray-500">
                {t('settingsVault.osUnavailable')}
              </p>
            ) : null}
          </div>
        )}
      </SettingsCard>

      {prefs && prefs.ledger !== 'none' ? (
        <div className="mt-5">
          <SettingsCard
            title={t('settingsVault.repairTitle')}
            description={t('settingsVault.repairHelp')}
          >
            <Button
              disabled={ledgerBusy || loading}
              onClick={() => setLedgerAction('repair')}
            >
              {t('settingsVault.repairButton')}
            </Button>
          </SettingsCard>
        </div>
      ) : null}

      {prefs?.state === 'open' && prefs.ledger === 'encrypted' ? (
        <div className="mt-5">
          <SettingsCard
            title={t('settingsVault.disableTitle')}
            description={t('settingsVault.disableHelp')}
          >
            <Button
              variant="danger"
              disabled={ledgerBusy || loading}
              onClick={() => setLedgerAction('disable')}
            >
              {t('settingsVault.disableButton')}
            </Button>
          </SettingsCard>
        </div>
      ) : null}

      {ledgerResult ? (
        <div
          className={`mt-5 rounded-lg border px-4 py-3 text-ui leading-relaxed ${
            ledgerResult.tone === 'ok'
              ? 'border-success-line bg-success-soft text-success-on'
              : 'border-danger-line bg-danger-soft text-danger-on'
          }`}
        >
          {ledgerResult.lines.map((line, i) => (
            <div key={i} className={i === 0 ? 'font-semibold' : 'opacity-90'}>
              {line}
            </div>
          ))}
        </div>
      ) : null}

      <Modal
        open={ledgerAction != null}
        onClose={() => {
          if (ledgerBusy) return;
          setLedgerAction(null);
        }}
        title={
          ledgerAction === 'repair'
            ? t('settingsVault.repairConfirmTitle')
            : ledgerAction === 'disable'
              ? t('settingsVault.disableConfirmTitle')
              : t('settingsVault.enableConfirmTitle')
        }
        size="sm"
        footer={
          <>
            <Button
              disabled={ledgerBusy}
              onClick={() => setLedgerAction(null)}
              className="max-sm:flex-1"
            >
              {t('common.cancel')}
            </Button>
            <Button
              variant={ledgerAction === 'disable' ? 'danger' : 'primary'}
              loading={ledgerBusy}
              disabled={ledgerBusy}
              className="max-sm:flex-1"
              onClick={() => void runLedgerAction()}
            >
              {ledgerAction === 'repair'
                ? t('settingsVault.repairButton')
                : ledgerAction === 'disable'
                  ? t('settingsVault.disableButton')
                  : t('settingsVault.enableButton')}
            </Button>
          </>
        }
      >
        <p className="text-ui leading-relaxed text-gray-300">
          {ledgerAction === 'repair'
            ? t('settingsVault.repairConfirmBody')
            : ledgerAction === 'disable'
              ? t('settingsVault.disableConfirmBody')
              : t('settingsVault.enableConfirmBody')}
        </p>
      </Modal>

      <div className="mt-5">
        <SettingsCard
          title={t('settingsVault.eraseTitle')}
          description={t('settingsVault.eraseHelp')}
        >
          <Button
            variant="danger"
            disabled={busy || loading || vaultLocked}
            onClick={() => {
              setEraseTyped('');
              setEraseOpen(true);
            }}
          >
            {t('settingsVault.eraseButton')}
          </Button>
          {vaultLocked ? (
            <p className="mt-3 text-xs leading-relaxed text-gray-500">
              {t('settingsVault.eraseLocked')}
            </p>
          ) : null}
        </SettingsCard>
      </div>

      <Modal
        open={eraseOpen}
        onClose={() => {
          if (busy) return;
          setEraseOpen(false);
        }}
        title={t('settingsVault.eraseConfirmTitle')}
        size="sm"
        footer={
          <>
            <Button
              disabled={busy}
              onClick={() => setEraseOpen(false)}
              className="max-sm:flex-1"
            >
              {t('common.cancel')}
            </Button>
            <Button
              variant="danger"
              loading={busy}
              disabled={
                busy ||
                eraseTyped.trim().toUpperCase() !== erasePhrase.toUpperCase()
              }
              className="max-sm:flex-1"
              onClick={() => void eraseAll()}
            >
              {t('settingsVault.eraseConfirmAction')}
            </Button>
          </>
        }
      >
        <p className="mb-3 text-ui leading-relaxed text-gray-300">
          {t('settingsVault.eraseConfirmBody', { phrase: erasePhrase })}
        </p>
        <Field
          label={t('settingsVault.erasePhraseLabel', { phrase: erasePhrase })}
        >
          <Input
            autoComplete="off"
            autoCapitalize="characters"
            value={eraseTyped}
            onChange={(e) => setEraseTyped(e.target.value)}
          />
        </Field>
      </Modal>
    </div>
  );
}
