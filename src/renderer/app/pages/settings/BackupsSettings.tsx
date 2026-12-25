import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  KebabMenu,
  SettingsCard,
  SettingsHeader,
  SettingsStatus,
  SettingsToggleRow,
} from '../../components/SettingsChrome';
import { Button } from '../../../components/ui/Button';
import { Field, Input, Select } from '../../../components/ui/Field';
import { confirm } from '../../../components/ui/confirm';
import { cn } from '../../../components/ui/cn';
import { Modal } from '../../../components/ui/Modal';
import { isTillOnly } from '@shared/tillOnly';
import { useStatusToast } from './statusToast';
import { EmptyState } from '../../../components/ui/Surface';
import { errorMessage } from '../../../utils/errorMessage';
import { formatDateTimeShort } from '@shared/dateText';

/** Automatic backups (`autoBackup.ts`): off unless switched on here. */
export function AutoBackupCard() {
  const { t } = useTranslation();
  const setStatus = useStatusToast();
  const [auto, setAuto] = useState(false);
  const [onZ, setOnZ] = useState(true);
  const [everyHours, setEveryHours] = useState(6);
  const [keep, setKeep] = useState(30);
  const [folder, setFolder] = useState('');
  const [saving, setSaving] = useState(false);
  const [last, setLast] = useState<any>(null);

  async function load() {
    try {
      const s: any = await window.api.settings.get();
      const b = s?.backups || {};
      setAuto(b.auto === true);
      setOnZ(b.onZ !== false);
      setEveryHours(Number(b.everyHours) || 6);
      setKeep(Number(b.keep) || 30);
      setFolder(String(b.folder || ''));
    } catch {
      // keep defaults
    }
    try {
      setLast(await (window.api as any).backups.autoStatus?.());
    } catch {
      setLast(null);
    }
  }
  useEffect(() => {
    void load();
  }, []);

  async function save(patch: Record<string, unknown>) {
    setSaving(true);
    try {
      await window.api.settings.update({ backups: patch } as any);
      setStatus(t('settingsBackups.autoSaved'));
      await load();
    } catch (e: any) {
      setStatus(errorMessage(e, t('settingsBackups.autoSaveFailed')), 'error');
    } finally {
      setSaving(false);
    }
  }

  return (
    <SettingsCard>
      <div className="space-y-3">
        <SettingsToggleRow
          title={t('settingsBackups.autoTitle')}
          description={t('settingsBackups.autoHelp')}
          checked={auto}
          onChange={(next) => void save({ auto: next })}
          label={t('settingsBackups.autoTitle')}
        />
        {auto ? (
          <>
            <SettingsToggleRow
              title={t('settingsBackups.autoOnZ')}
              checked={onZ}
              onChange={(next) => void save({ onZ: next })}
              label={t('settingsBackups.autoOnZ')}
            />
            <Field label={t('settingsBackups.autoEvery')}>
              <Select
                value={String(everyHours)}
                disabled={saving}
                onChange={(e) =>
                  void save({ everyHours: Number(e.target.value) })
                }
              >
                {[1, 2, 3, 4, 6, 8, 12, 24].map((h) => (
                  <option key={h} value={h}>
                    {t('settingsBackups.hours', { count: h })}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label={t('settingsBackups.autoKeep')}>
              <Select
                value={String(keep)}
                disabled={saving}
                onChange={(e) => void save({ keep: Number(e.target.value) })}
              >
                {[7, 14, 30, 60, 90].map((n) => (
                  <option key={n} value={n}>
                    {n}
                  </option>
                ))}
              </Select>
            </Field>
            <Field
              label={t('settingsBackups.autoFolder')}
              hint={t('settingsBackups.autoFolderHelp')}
            >
              <div className="flex gap-2">
                <Input
                  value={folder}
                  placeholder={String.raw`E:\OneTap backups`}
                  onChange={(e) => setFolder(e.target.value)}
                />
                <Button
                  variant="secondary"
                  disabled={saving}
                  onClick={() => void save({ folder: folder.trim() })}
                >
                  {t('common.save')}
                </Button>
              </div>
            </Field>
          </>
        ) : null}
        {last ? (
          <div
            className={cn('text-xs', last.ok ? 'text-gray-400' : 'text-danger')}
          >
            {last.ok
              ? t('settingsBackups.autoLastOk', {
                  when: formatDateTimeShort(last.at),
                  where: last.copied || last.file || '',
                })
              : t('settingsBackups.autoLastFailed', {
                  when: formatDateTimeShort(last.at),
                  error: last.error || '',
                })}
          </div>
        ) : null}
      </div>
    </SettingsCard>
  );
}

/** Asks for the recovery key of the till that made a backup. */
function RecoveryKeyDialog({
  backup,
  wrongKey,
  busy,
  onClose,
  onSubmit,
}: {
  backup: string | null;
  wrongKey: boolean;
  busy: boolean;
  onClose: () => void;
  onSubmit: (recoveryKey: string) => void;
}) {
  const { t } = useTranslation();
  const [recoveryKey, setRecoveryKey] = useState('');
  useEffect(() => setRecoveryKey(''), [backup]);
  const ready = Boolean(recoveryKey.trim()) && !busy;
  return (
    <Modal
      open={backup != null}
      onClose={onClose}
      size="sm"
      title={t('settingsBackups.keyTitle')}
      description={t('settingsBackups.keyBody')}
      footer={
        <>
          <Button variant="ghost" disabled={busy} onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button
            variant="primary"
            loading={busy}
            disabled={!ready}
            onClick={() => onSubmit(recoveryKey)}
          >
            {t('settingsBackups.restore')}
          </Button>
        </>
      }
    >
      <Field
        label={t('vault.recoveryKey')}
        error={wrongKey ? t('settingsBackups.keyWrong') : undefined}
      >
        <Input
          autoComplete="off"
          autoCorrect="off"
          autoCapitalize="off"
          spellCheck={false}
          value={recoveryKey}
          onChange={(e) => setRecoveryKey(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && ready) onSubmit(recoveryKey);
          }}
        />
      </Field>
    </Modal>
  );
}

export function BackupsSettings() {
  const { t } = useTranslation();
  const [loading, setLoading] = useState(true);
  const [rows, setRows] = useState<
    Array<{ name: string; bytes: number; createdAt: string }>
  >([]);
  const setStatus = useStatusToast();
  const [busy, setBusy] = useState<string | null>(null);
  const [needsKey, setNeedsKey] = useState<string | null>(null);
  const [wrongKey, setWrongKey] = useState(false);

  async function reload() {
    setLoading(true);
    try {
      const list = await (window.api as any).backups.list();
      setRows(Array.isArray(list) ? list : []);
    } catch (e: any) {
      setStatus(errorMessage(e, t('settingsBackups.failedLoad')), 'error');
      setRows([]);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void reload();
  }, []);

  function fmtBytes(n: number) {
    const b = Number(n || 0);
    if (b < 1024) return `${b} B`;
    if (b < 1024 * 1024) return `${Math.round(b / 1024)} KB`;
    if (b < 1024 * 1024 * 1024) return `${(b / (1024 * 1024)).toFixed(1)} MB`;
    return `${(b / (1024 * 1024 * 1024)).toFixed(2)} GB`;
  }

  async function createBackup() {
    setBusy('create');
    try {
      const r = await (window.api as any).backups.create();
      if (!r?.ok) setStatus(r?.error || t('settingsBackups.failed'), 'error');
      else setStatus(t('settingsBackups.created'));
      await reload();
    } catch (e: any) {
      setStatus(errorMessage(e, t('settingsBackups.failed')), 'error');
    } finally {
      setBusy(null);
    }
  }

  async function askAndRestore(name: string) {
    const ok = await confirm({
      title: t('settingsBackups.restoreConfirm', { name }),
      destructive: true,
    });
    if (ok) await restoreBackup(name);
  }

  async function restoreBackup(name: string, recoveryKey?: string) {
    setBusy(`restore:${name}`);
    try {
      const r = await window.api.backups.restore({ name, recoveryKey });
      setNeedsKey(r.needsRecoveryKey ? name : null);
      setWrongKey(Boolean(r.needsRecoveryKey && recoveryKey));
      if (r.needsRecoveryKey) return;
      if (!r.ok) {
        setStatus(r.error || t('settingsBackups.restoreFailed'), 'error');
      } else if (r.devRestartRequired) {
        setStatus(t('settingsBackups.restoredDev'));
      } else {
        setStatus(t('settingsBackups.restoring'));
      }
    } catch (e: any) {
      setStatus(
        isTillOnly(e)
          ? t('common.tillOnly')
          : errorMessage(e, t('settingsBackups.restoreFailed')),
        'error',
      );
    } finally {
      setBusy(null);
    }
  }

  return (
    <div>
      <SettingsHeader
        title={t('settingsBackups.title')}
        description={t('settingsBackups.help')}
        actions={
          <KebabMenu
            label={t('settingsBackups.actionsAria')}
            disabled={busy != null}
            items={[
              {
                label:
                  busy === 'create'
                    ? t('settingsBackups.creating')
                    : t('settingsBackups.backupNow'),
                onSelect: () => void createBackup(),
                disabled: busy != null,
              },
              {
                label: t('settingsBackups.refresh'),
                onSelect: () => void reload(),
                disabled: busy != null,
              },
            ]}
          />
        }
      />

      <AutoBackupCard />

      {loading ? (
        <SettingsStatus>{t('common.loading')}</SettingsStatus>
      ) : rows.length === 0 ? (
        <SettingsCard>
          <EmptyState compact title={t('settingsBackups.empty')} />
        </SettingsCard>
      ) : (
        <SettingsCard padded={false}>
          <div className="divide-y divide-white/7">
            {rows.map((b) => (
              <div
                key={b.name}
                className="flex items-center justify-between gap-3 px-4 py-3"
              >
                <div className="min-w-0">
                  <div className="truncate text-ui font-medium">{b.name}</div>
                  <div className="text-xs text-gray-500">
                    {formatDateTimeShort(b.createdAt)} · {fmtBytes(b.bytes)}
                  </div>
                </div>
                <KebabMenu
                  label={t('common.moreActions')}
                  disabled={busy != null}
                  items={[
                    {
                      label: t('settingsBackups.restore'),
                      onSelect: () => void askAndRestore(b.name),
                      disabled: busy != null,
                      danger: true,
                    },
                  ]}
                />
              </div>
            ))}
          </div>
        </SettingsCard>
      )}

      <RecoveryKeyDialog
        backup={needsKey}
        wrongKey={wrongKey}
        busy={busy != null}
        onClose={() => setNeedsKey(null)}
        onSubmit={(key) => void restoreBackup(needsKey!, key)}
      />
    </div>
  );
}
