import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { NetworkPrinterDTO } from '@shared/ipc';
import { KebabMenu, SettingsToggleRow } from '../../components/SettingsChrome';
import { Button } from '../../../components/ui/Button';
import { Badge } from '../../../components/ui/Badge';
import { Input } from '../../../components/ui/Field';
import { IconChevronRight } from '../../../components/icons';
import { useStatusToast } from './statusToast';
import { errorMessage } from '../../../utils/errorMessage';

export type PrinterProfile = {
  id: string;
  name: string;
  enabled?: boolean;
  mode?: 'NETWORK' | 'SYSTEM' | 'SERIAL';
  ip?: string;
  port?: number;
  deviceName?: string;
  silent?: boolean;
  systemRawEscpos?: boolean;
  serialPath?: string;
  baudRate?: number;
  dataBits?: 7 | 8;
  stopBits?: 1 | 2;
  parity?: 'none' | 'even' | 'odd';
  paperWidthMm?: 58 | 80;
};

export function PrinterProfileCard({
  profile: p,
  printers,
  serialPorts,
  onUpdate,
  onCommit,
  onDelete,
  onRefreshPrinters,
  onRefreshSerial,
}: {
  profile: PrinterProfile;
  printers: { name: string; isDefault?: boolean }[];
  serialPorts: { path: string; manufacturer?: string }[];
  onUpdate: (patch: Partial<PrinterProfile>, persist?: boolean) => void;
  onCommit: () => void;
  onDelete: () => void;
  onRefreshPrinters: () => Promise<void>;
  onRefreshSerial: () => Promise<void>;
}) {
  const { t } = useTranslation();
  const [expanded, setExpanded] = useState(false);
  const [testing, setTesting] = useState(false);
  const [scanning, setScanning] = useState(false);
  const notify = useStatusToast();
  const [discovered, setDiscovered] = useState<NetworkPrinterDTO[]>([]);

  async function runTestPrint() {
    setTesting(true);
    try {
      const fn = (window.api.settings as any).testPrintProfile as
        | ((
            profile: PrinterProfile,
          ) => Promise<{ ok: boolean; error?: string }>)
        | undefined;
      if (typeof fn !== 'function') {
        notify(t('settingsPrinter.testUnavailable'), 'warn');
        return;
      }
      const r = await fn(p);
      if (r?.ok) notify(t('settingsPrinter.testSent'));
      else notify(r?.error || t('settingsPrinter.testFailed'), 'error');
    } catch (e: any) {
      notify(errorMessage(e, t('settingsPrinter.testFailed')), 'error');
    } finally {
      setTesting(false);
    }
  }

  async function runNetworkScan() {
    setScanning(true);
    try {
      const fn = window.api.settings.scanNetworkPrinters;
      if (typeof fn !== 'function') {
        notify(t('settingsPrinter.scanUnavailable'), 'warn');
        return;
      }
      const list = (await fn()) || [];
      setDiscovered(list);
      if (list.length === 0) {
        notify(t('settingsPrinter.scanNone'), 'warn');
        return;
      }
      notify(
        list.length === 1
          ? t('settingsPrinter.foundOne')
          : t('settingsPrinter.foundMany', { count: list.length }),
      );
      // One hit and this profile has no address yet — pick it so the
      // admin does not have to open the dropdown for a single device.
      if (list.length === 1 && !String(p.ip || '').trim()) {
        applyDiscovered(list[0]);
      }
    } catch (e: any) {
      notify(errorMessage(e, t('settingsPrinter.scanFailed')), 'error');
    } finally {
      setScanning(false);
    }
  }

  function applyDiscovered(hit: NetworkPrinterDTO) {
    const genericName =
      !p.name || /^(Default printer|Printer \d+)$/i.test(p.name);
    onUpdate({
      ip: hit.ip,
      port: hit.port,
      ...(genericName && hit.source === 'mdns' && hit.name
        ? { name: hit.name }
        : {}),
    });
  }

  const selectedKey = p.ip
    ? `${String(p.ip).trim()}:${Number(p.port || 9100)}`
    : '';
  const dropdownOptions = (() => {
    const rows = [...discovered];
    if (
      p.ip &&
      !rows.some(
        (d) =>
          d.ip === String(p.ip).trim() && d.port === Number(p.port || 9100),
      )
    ) {
      rows.unshift({
        ip: String(p.ip).trim(),
        port: Number(p.port || 9100),
        name: `${p.name || 'Current'} (${p.ip}:${p.port || 9100})`,
        source: 'tcp',
      });
    }
    return rows;
  })();
  const mode = p.mode || 'NETWORK';
  const modeLabel =
    mode === 'NETWORK'
      ? t('settingsPrinter.modeNetwork')
      : mode === 'SYSTEM'
        ? t('settingsPrinter.modeUsb')
        : t('settingsPrinter.modeSerial');
  const connectionDetail =
    mode === 'NETWORK'
      ? `${p.ip || '—'}:${p.port || 9100}`
      : mode === 'SYSTEM'
        ? p.deviceName || t('settingsPrinter.defaultPrinterParen')
        : p.serialPath || t('settingsPrinter.noneParen');

  return (
    <div className="overflow-visible rounded-lg border border-white/7 bg-[var(--pos-canvas)]">
      <div className="flex items-center gap-1 pr-1">
        <button
          type="button"
          className="flex min-w-0 flex-1 items-center gap-3 px-3 py-2.5 text-left hover:bg-white/[0.03]"
          onClick={() => setExpanded((v) => !v)}
        >
          <span
            className="transition-transform duration-150"
            style={{ transform: expanded ? 'rotate(90deg)' : undefined }}
          >
            <IconChevronRight className="pos-icon opacity-70" />
          </span>

          <span className="flex-1 truncate font-semibold">{p.name}</span>

          <Badge>{modeLabel}</Badge>
          <Badge tone={p.enabled !== false ? 'accent' : 'neutral'} dot>
            {p.enabled !== false
              ? t('settingsPrinter.enabled')
              : t('settingsPrinter.disabled')}
          </Badge>
        </button>
        <KebabMenu
          label={t('common.moreActions')}
          items={[
            {
              label: testing
                ? t('settingsPrinter.printing')
                : t('settingsPrinter.testPrint'),
              onSelect: () => void runTestPrint(),
              disabled:
                testing ||
                (mode === 'NETWORK' && !p.ip) ||
                (mode === 'SERIAL' && !p.serialPath),
            },
            {
              label: t('settingsPrinter.removePrinter'),
              onSelect: onDelete,
              danger: true,
            },
          ]}
        />
      </div>

      <div className="px-3 pb-1 -mt-1 text-2xs text-gray-500 flex items-center gap-2">
        <span>ID: {p.id}</span>
        <span className="opacity-40">·</span>
        <span className="truncate">{connectionDetail}</span>
      </div>

      {expanded && (
        <div className="px-3 pb-3 pt-2 space-y-3 border-t border-gray-700/50 mt-1">
          <div className="space-y-3">
            <Input
              placeholder={t('settingsPrinter.namePlaceholder')}
              value={p.name}
              onChange={(e) => onUpdate({ name: e.target.value }, false)}
              onBlur={onCommit}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  (e.target as HTMLInputElement).blur();
                }
              }}
            />
            <SettingsToggleRow
              title={t('settingsPrinter.enabled')}
              checked={p.enabled !== false}
              onChange={(next) => onUpdate({ enabled: next })}
              label={t('settingsPrinter.enabled')}
            />
          </div>

          <select
            className="bg-gray-700 rounded px-3 py-2 w-full"
            value={mode}
            onChange={(e) => onUpdate({ mode: e.target.value as any })}
          >
            <option value="NETWORK">
              {t('settingsPrinter.modeNetworkOpt')}
            </option>
            <option value="SYSTEM">{t('settingsPrinter.modeUsbOpt')}</option>
            <option value="SERIAL">{t('settingsPrinter.modeSerialOpt')}</option>
          </select>

          <label className="flex items-center gap-2 text-sm">
            {t('settingsPrinter.paperWidth')}
            <select
              className="bg-gray-700 rounded px-3 py-2 flex-1"
              value={p.paperWidthMm === 58 ? 58 : 80}
              onChange={(e) =>
                onUpdate({
                  paperWidthMm: Number(e.target.value) === 58 ? 58 : 80,
                })
              }
            >
              <option value={80}>{t('settingsPrinter.paper80')}</option>
              <option value={58}>{t('settingsPrinter.paper58')}</option>
            </select>
          </label>

          {mode === 'NETWORK' && (
            <div className="space-y-2">
              <div className="flex items-center gap-2">
                <select
                  className="bg-gray-700 rounded px-3 py-2 flex-1"
                  value={selectedKey}
                  onChange={(e) => {
                    const v = e.target.value;
                    if (!v) {
                      onUpdate({ ip: '', port: 9100 });
                      return;
                    }
                    const [ip, portStr] = v.split(':');
                    const hit =
                      discovered.find((d) => `${d.ip}:${d.port}` === v) ||
                      ({
                        ip,
                        port: Number(portStr || 9100),
                        name: '',
                        source: 'tcp' as const,
                      } satisfies NetworkPrinterDTO);
                    applyDiscovered(hit);
                  }}
                >
                  <option value="">
                    {scanning
                      ? t('settingsPrinter.scanning')
                      : t('settingsPrinter.selectPrinter')}
                  </option>
                  {dropdownOptions.map((d) => (
                    <option
                      key={`${d.ip}:${d.port}`}
                      value={`${d.ip}:${d.port}`}
                    >
                      {d.name} — {d.ip}:{d.port}
                    </option>
                  ))}
                </select>
                <Button
                  disabled={scanning}
                  onClick={() => void runNetworkScan()}
                >
                  {scanning
                    ? t('settingsPrinter.scanning')
                    : t('settingsPrinter.scan')}
                </Button>
              </div>
              <div className="text-xs opacity-70">
                {t('settingsPrinter.scanHelp')}
              </div>
              <div className="flex items-center gap-2">
                <input
                  className="bg-gray-700 rounded px-3 py-2 flex-1"
                  placeholder={t('settingsPrinter.ipPlaceholder')}
                  value={p.ip || ''}
                  onChange={(e) => onUpdate({ ip: e.target.value }, false)}
                  onBlur={onCommit}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      (e.target as HTMLInputElement).blur();
                    }
                  }}
                />
                <input
                  className="w-28 bg-gray-700 rounded px-3 py-2"
                  type="number"
                  min={1}
                  value={Number(p.port || 9100)}
                  onChange={(e) =>
                    onUpdate({ port: Number(e.target.value) }, false)
                  }
                  onBlur={onCommit}
                />
              </div>
            </div>
          )}

          {mode === 'SYSTEM' && (
            <div className="space-y-2">
              <div className="flex gap-2">
                <select
                  className="bg-gray-700 rounded px-3 py-2 flex-1"
                  value={p.deviceName || ''}
                  onChange={(e) => onUpdate({ deviceName: e.target.value })}
                >
                  <option value="">
                    {t('settingsPrinter.defaultPrinterParen')}
                  </option>
                  {printers.map((sp) => (
                    <option key={sp.name} value={sp.name}>
                      {sp.name}
                      {sp.isDefault
                        ? ` ${t('settingsPrinter.defaultPrinterParen')}`
                        : ''}
                    </option>
                  ))}
                </select>
                <Button onClick={() => void onRefreshPrinters()}>
                  {t('settingsPrinter.refresh')}
                </Button>
              </div>
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={p.silent !== false}
                  onChange={(e) => onUpdate({ silent: e.target.checked })}
                />
                {t('settingsPrinter.silentPrint')}
              </label>
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={p.systemRawEscpos !== false}
                  onChange={(e) =>
                    onUpdate({ systemRawEscpos: e.target.checked })
                  }
                />
                {t('settingsPrinter.rawEscpos')}
              </label>
            </div>
          )}

          {mode === 'SERIAL' && (
            <div className="space-y-2">
              <div className="flex gap-2">
                <select
                  className="bg-gray-700 rounded px-3 py-2 flex-1"
                  value={p.serialPath || ''}
                  onChange={(e) => onUpdate({ serialPath: e.target.value })}
                >
                  <option value="">{t('settingsPrinter.selectSerial')}</option>
                  {serialPorts.map((sp) => (
                    <option key={sp.path} value={sp.path}>
                      {sp.path}
                      {sp.manufacturer ? ` (${sp.manufacturer})` : ''}
                    </option>
                  ))}
                </select>
                <Button onClick={() => void onRefreshSerial()}>
                  {t('settingsPrinter.refresh')}
                </Button>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <input
                  className="bg-gray-700 rounded px-3 py-2"
                  type="number"
                  min={1200}
                  placeholder={t('settingsPrinter.baudPlaceholder')}
                  value={Number(p.baudRate || 19200)}
                  onChange={(e) =>
                    onUpdate({ baudRate: Number(e.target.value) }, false)
                  }
                  onBlur={onCommit}
                />
                <select
                  className="bg-gray-700 rounded px-3 py-2"
                  value={p.parity || 'none'}
                  onChange={(e) => onUpdate({ parity: e.target.value as any })}
                >
                  <option value="none">
                    {t('settingsPrinter.parityNone')}
                  </option>
                  <option value="even">
                    {t('settingsPrinter.parityEven')}
                  </option>
                  <option value="odd">{t('settingsPrinter.parityOdd')}</option>
                </select>
                <select
                  className="bg-gray-700 rounded px-3 py-2"
                  value={p.dataBits || 8}
                  onChange={(e) =>
                    onUpdate({ dataBits: Number(e.target.value) as any })
                  }
                >
                  <option value={8}>{t('settingsPrinter.data8')}</option>
                  <option value={7}>{t('settingsPrinter.data7')}</option>
                </select>
                <select
                  className="bg-gray-700 rounded px-3 py-2"
                  value={p.stopBits || 1}
                  onChange={(e) =>
                    onUpdate({ stopBits: Number(e.target.value) as any })
                  }
                >
                  <option value={1}>{t('settingsPrinter.stop1')}</option>
                  <option value={2}>{t('settingsPrinter.stop2')}</option>
                </select>
              </div>
              <div className="text-xs opacity-70">
                {t('settingsPrinter.serialTypical')}
              </div>
            </div>
          )}

          {/* Test print: sends a "Hello, world!" ESC/POS slip directly to the
              CURRENT (in-memory) profile so admins can validate config
              before saving. Disabled when the profile lacks a destination. */}
          <div className="pt-2 border-t border-gray-700/50">
            <div className="flex items-center gap-2 flex-wrap">
              <Button
                disabled={
                  testing ||
                  (mode === 'NETWORK' && !p.ip) ||
                  (mode === 'SERIAL' && !p.serialPath)
                }
                onClick={() => void runTestPrint()}
              >
                {testing
                  ? t('settingsPrinter.printing')
                  : t('settingsPrinter.testPrint')}
              </Button>
              <span className="text-2xs opacity-60">
                {t('settingsPrinter.testPrintHelp')}
              </span>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
