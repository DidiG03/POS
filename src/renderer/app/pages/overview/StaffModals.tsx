import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useLicenseCapabilities } from '../../../stores/licenseCapabilities';
import { staffRolesForEdition } from '@shared/editionCapabilities';
import {
  parseSalaryAmountInput,
  salaryAmountInputValue,
  salaryWriteData,
  type SalaryPeriod,
} from '@shared/staffSalary';
import {
  isAdminPinRole,
  promotionNeedsNewPin,
  sanitizePinInput,
  staffPinError,
  isCommonAdminPin,
} from '@shared/staffPin';
import { reportAppError } from '../../../utils/reportAppError';
import { Button } from '../../../components/ui/Button';
import { Field, Input, Select, Switch } from '../../../components/ui/Field';
import { StaffRole, roleLabel } from './staffTypes';
import { Modal } from '../../../components/ui/Modal';
import { errorMessage } from '../../../utils/errorMessage';

export function RoleSelect({
  value,
  onChange,
  disabled,
}: {
  value: StaffRole;
  onChange: (next: StaffRole) => void;
  disabled?: boolean;
}) {
  const { t } = useTranslation();
  const edition = useLicenseCapabilities((s) => s.edition);
  const roles = useMemo(() => {
    const allowed = staffRolesForEdition(edition) as StaffRole[];
    return allowed.includes(value) ? allowed : [...allowed, value];
  }, [edition, value]);
  return (
    <Select
      value={value}
      onChange={(e) => onChange(e.target.value as StaffRole)}
      disabled={disabled}
    >
      {roles.map((r) => (
        <option key={r} value={r}>
          {roleLabel(t, r)}
        </option>
      ))}
    </Select>
  );
}

export function StaffSalaryAdvanced({
  open,
  onToggle,
  salary,
  onSalaryChange,
  period,
  onPeriodChange,
  disabled,
}: {
  open: boolean;
  onToggle: () => void;
  salary: string;
  onSalaryChange: (value: string) => void;
  period: SalaryPeriod;
  onPeriodChange: (value: SalaryPeriod) => void;
  disabled?: boolean;
}) {
  const { t } = useTranslation();
  return (
    <div className="space-y-3">
      <button
        type="button"
        className="border-0 bg-transparent p-0 text-ui text-info underline decoration-info underline-offset-2 hover:text-info disabled:opacity-50"
        onClick={onToggle}
        disabled={disabled}
        aria-expanded={open}
      >
        {t('adminOverview.advanced')}
      </button>
      {open ? (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label={t('adminOverview.salary')}>
            <Input
              inputMode="decimal"
              placeholder={t('adminOverview.salary')}
              value={salary}
              onChange={(e) => onSalaryChange(e.target.value)}
              disabled={disabled}
            />
          </Field>
          <Field label={t('adminOverview.salaryPeriod')}>
            <Select
              value={period}
              onChange={(e) => onPeriodChange(e.target.value as SalaryPeriod)}
              disabled={disabled}
            >
              <option value="HOURLY">{t('adminOverview.salaryHourly')}</option>
              <option value="MONTHLY">
                {t('adminOverview.salaryMonthly')}
              </option>
              <option value="YEARLY">{t('adminOverview.salaryYearly')}</option>
            </Select>
          </Field>
        </div>
      ) : null}
    </div>
  );
}

export function AddStaffModal({
  billingPaused,
  onClose,
  onSuccess,
}: {
  billingPaused: boolean;
  onClose: () => void;
  onSuccess: () => Promise<void>;
}) {
  const { t } = useTranslation();
  const [name, setName] = useState('');
  const [role, setRole] = useState<StaffRole>(() =>
    useLicenseCapabilities.getState().hasTables ? 'WAITER' : 'CASHIER',
  );
  const [pin, setPin] = useState('');
  const [active, setActive] = useState(true);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [salary, setSalary] = useState('');
  const [salaryPeriod, setSalaryPeriod] = useState<SalaryPeriod>('MONTHLY');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  async function handleSubmit() {
    setError(null);
    const trimmed = name.trim();
    if (!trimmed) {
      setError(t('adminOverview.nameRequired'));
      return;
    }
    if (staffPinError(pin, role)) {
      setError(
        t(
          isAdminPinRole(role)
            ? 'adminOverview.adminPinRequired'
            : 'adminOverview.pinRequired',
        ),
      );
      return;
    }
    if (isAdminPinRole(role) && isCommonAdminPin(pin)) {
      setError(t('adminOverview.adminPinTooCommon'));
      return;
    }
    const parsedSalary = parseSalaryAmountInput(salary);
    if (!parsedSalary.ok) {
      setError(t('adminOverview.salaryInvalid'));
      setAdvancedOpen(true);
      return;
    }
    const pay = salaryWriteData(parsedSalary.value, salaryPeriod);
    setSaving(true);
    try {
      await window.api.auth.createUser({
        displayName: trimmed,
        role,
        pin,
        active,
        salaryAmount: pay.salaryAmount,
        salaryPeriod: pay.salaryPeriod,
      } as any);
      await onSuccess();
    } catch (e: any) {
      setError(errorMessage(e, t('adminOverview.createUserFailed')));
      reportAppError(e, {
        fallback: t('adminOverview.createUserFailed'),
        key: 'admin.createUser',
      });
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal
      open
      flush
      size="md"
      onClose={onClose}
      title={t('adminOverview.addStaff')}
    >
      <div className="space-y-4 p-4">
        {billingPaused ? (
          <div className="rounded-lg border border-warning-line bg-warning-soft px-3 py-2 text-xs text-warning">
            {t('adminOverview.billingPausedAddStaff')}
          </div>
        ) : null}
        <Field label={t('adminOverview.fullName')}>
          <Input
            placeholder={t('adminOverview.fullName')}
            value={name}
            onChange={(e) => setName(e.target.value)}
            disabled={billingPaused}
          />
        </Field>
        <Field label={t('adminOverview.role')}>
          <RoleSelect
            value={role}
            onChange={(next) => {
              setRole(next);
              setPin((p) => sanitizePinInput(p, next));
            }}
            disabled={billingPaused}
          />
        </Field>
        <Field
          label={t(
            isAdminPinRole(role)
              ? 'adminOverview.adminPinDigits'
              : 'adminOverview.pinDigits',
          )}
          // The rule is shown before the PIN is typed, and a common admin
          // PIN is flagged as it is typed, not only after Save.
          hint={
            isAdminPinRole(role)
              ? t('adminOverview.adminPinRuleHint')
              : t('adminOverview.staffPinRuleHint')
          }
          error={
            isAdminPinRole(role) && isCommonAdminPin(pin)
              ? t('adminOverview.adminPinTooCommon')
              : undefined
          }
        >
          <Input
            placeholder={t(
              isAdminPinRole(role)
                ? 'adminOverview.adminPinDigits'
                : 'adminOverview.pinDigits',
            )}
            type="password"
            inputMode={isAdminPinRole(role) ? 'numeric' : 'text'}
            autoCapitalize="none"
            autoCorrect="off"
            value={pin}
            onChange={(e) => setPin(sanitizePinInput(e.target.value, role))}
            disabled={billingPaused}
          />
        </Field>
        <div className="flex items-center justify-between gap-3">
          <span className="text-ui">{t('adminOverview.active')}</span>
          <Switch
            checked={active}
            onChange={setActive}
            disabled={billingPaused}
            label={t('adminOverview.active')}
          />
        </div>
        <StaffSalaryAdvanced
          open={advancedOpen}
          onToggle={() => setAdvancedOpen((v) => !v)}
          salary={salary}
          onSalaryChange={setSalary}
          period={salaryPeriod}
          onPeriodChange={setSalaryPeriod}
          disabled={billingPaused}
        />
        {error ? <div className="text-ui text-danger">{error}</div> : null}
        <div className="flex gap-2 pt-1">
          <Button
            variant="primary"
            className="flex-1"
            disabled={billingPaused || saving}
            loading={saving}
            onClick={() => void handleSubmit()}
          >
            {saving ? t('adminOverview.adding') : t('adminOverview.add')}
          </Button>
          <Button onClick={onClose}>{t('common.cancel')}</Button>
        </div>
      </div>
    </Modal>
  );
}

export function EditStaffModal({
  staff,
  isSelf,
  onClose,
  onSaved,
  onError,
}: {
  staff: {
    id: number;
    displayName: string;
    role: string;
    active: boolean;
    salaryAmount?: number | null;
    salaryPeriod?: SalaryPeriod | null;
  };
  isSelf: boolean;
  onClose: () => void;
  onSaved: (message: string) => Promise<void> | void;
  onError: (message: string) => void;
}) {
  const { t } = useTranslation();
  const [name, setName] = useState(staff.displayName);
  const [role, setRole] = useState<StaffRole>(staff.role as StaffRole);
  const [pin, setPin] = useState('');
  const [active, setActive] = useState(staff.active);
  const [advancedOpen, setAdvancedOpen] = useState(
    () => staff.salaryAmount != null,
  );
  const [salary, setSalary] = useState(() =>
    salaryAmountInputValue(staff.salaryAmount ?? null),
  );
  const [salaryPeriod, setSalaryPeriod] = useState<SalaryPeriod>(
    staff.salaryPeriod ?? 'MONTHLY',
  );
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const parsedSalary = parseSalaryAmountInput(salary);
  const nextPay = parsedSalary.ok
    ? salaryWriteData(parsedSalary.value, salaryPeriod)
    : null;
  const originalPay = salaryWriteData(
    staff.salaryAmount ?? null,
    staff.salaryPeriod ?? null,
  );
  const salaryDirty =
    nextPay != null &&
    (nextPay.salaryAmount !== originalPay.salaryAmount ||
      nextPay.salaryPeriod !== originalPay.salaryPeriod);

  // Only send fields that actually changed (or PIN if user typed one).
  const dirty =
    name.trim() !== staff.displayName ||
    role !== staff.role ||
    active !== staff.active ||
    pin.length > 0 ||
    salaryDirty;

  async function handleSubmit() {
    setError(null);
    const trimmed = name.trim();
    if (!trimmed) {
      setError(t('adminOverview.nameRequired'));
      return;
    }
    if (
      promotionNeedsNewPin({ currentRole: staff.role, nextRole: role, pin })
    ) {
      setError(t('adminOverview.adminPromotionNeedsPin'));
      return;
    }
    if (pin && staffPinError(pin, role)) {
      setError(
        t(
          isAdminPinRole(role)
            ? 'adminOverview.adminPinKeepOrBlank'
            : 'adminOverview.pinKeepOrBlank',
        ),
      );
      return;
    }
    if (pin && isAdminPinRole(role) && isCommonAdminPin(pin)) {
      setError(t('adminOverview.adminPinTooCommon'));
      return;
    }
    if (!parsedSalary.ok) {
      setError(t('adminOverview.salaryInvalid'));
      setAdvancedOpen(true);
      return;
    }
    if (!dirty) {
      onClose();
      return;
    }
    setSaving(true);
    try {
      const payload: Record<string, unknown> = { id: staff.id };
      if (trimmed !== staff.displayName) payload.displayName = trimmed;
      if (role !== staff.role) payload.role = role;
      if (active !== staff.active) payload.active = active;
      if (pin) payload.pin = pin;
      if (salaryDirty && nextPay) {
        payload.salaryAmount = nextPay.salaryAmount;
        payload.salaryPeriod = nextPay.salaryPeriod;
      }
      await window.api.auth.updateUser(payload as any);
      await onSaved(t('adminOverview.updatedUser', { name: trimmed }));
    } catch (e: any) {
      const msg = errorMessage(e, t('adminOverview.updateFailed'));
      setError(msg);
      reportAppError(e, {
        fallback: t('adminOverview.updateFailed'),
        key: `admin.updateUser:${staff.id}`,
      });
      onError(msg);
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal
      open
      flush
      size="md"
      onClose={onClose}
      title={t('adminOverview.editStaffId', { id: staff.id })}
    >
      <div className="space-y-4 p-4">
        <Field label={t('adminOverview.fullName')}>
          <Input
            placeholder={t('adminOverview.fullName')}
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </Field>
        <Field
          label={t('adminOverview.role')}
          hint={
            isSelf && staff.role === 'ADMIN'
              ? t('adminOverview.cantChangeOwnRole')
              : undefined
          }
        >
          <RoleSelect
            value={role}
            onChange={(next) => {
              setRole(next);
              setPin((p) => sanitizePinInput(p, next));
            }}
            disabled={isSelf && staff.role === 'ADMIN'}
          />
        </Field>
        <Field
          label={t('adminOverview.newPin')}
          hint={
            isAdminPinRole(role)
              ? `${t('adminOverview.newPinHint')} ${t('adminOverview.adminPinRuleHint')}`
              : `${t('adminOverview.newPinHint')} ${t('adminOverview.staffPinRuleHint')}`
          }
          error={
            pin && isAdminPinRole(role) && isCommonAdminPin(pin)
              ? t('adminOverview.adminPinTooCommon')
              : undefined
          }
        >
          <Input
            placeholder={t(
              isAdminPinRole(role)
                ? 'adminOverview.adminPinDigitsShort'
                : 'adminOverview.pinDigitsShort',
            )}
            type="password"
            inputMode={isAdminPinRole(role) ? 'numeric' : 'text'}
            autoCapitalize="none"
            autoCorrect="off"
            autoComplete="new-password"
            value={pin}
            onChange={(e) => setPin(sanitizePinInput(e.target.value, role))}
          />
        </Field>
        <div className="flex items-center justify-between gap-3">
          <div>
            <div className="text-ui">{t('adminOverview.active')}</div>
            {isSelf ? (
              <div className="text-xs text-gray-500">
                {t('adminOverview.cantDeactivateSelf')}
              </div>
            ) : null}
          </div>
          <Switch
            checked={active}
            onChange={setActive}
            disabled={isSelf}
            label={t('adminOverview.active')}
          />
        </div>
        <StaffSalaryAdvanced
          open={advancedOpen}
          onToggle={() => setAdvancedOpen((v) => !v)}
          salary={salary}
          onSalaryChange={setSalary}
          period={salaryPeriod}
          onPeriodChange={setSalaryPeriod}
        />
        {error ? <div className="text-ui text-danger">{error}</div> : null}
        <div className="flex gap-2 pt-1">
          <Button
            variant="primary"
            className="flex-1"
            disabled={saving || !dirty}
            loading={saving}
            onClick={() => void handleSubmit()}
          >
            {saving ? t('common.saving') : t('adminOverview.saveChanges')}
          </Button>
          <Button onClick={onClose}>{t('common.cancel')}</Button>
        </div>
      </div>
    </Modal>
  );
}
