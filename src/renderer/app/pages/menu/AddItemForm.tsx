import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  menuMoneyInput,
  menuNumberKeys,
  menuVatPercentInput,
} from '../../../utils/menuNumberInput';
import { menuPriceProblem } from '@shared/menuPrice';
import { Button } from '../../../components/ui/Button';
import { Field, Input } from '../../../components/ui/Field';
import { useLicenseCapabilities } from '../../../stores/licenseCapabilities';
import {
  costWritePayload,
  emptyCostLine,
  type ItemCostLine,
} from '@shared/itemCost';
import { vatRateUnset } from './menuHelpers';

export function AddItemForm({
  disabled,
  onAdd,
}: {
  disabled: boolean;
  onAdd: (data: {
    name: string;
    price: number;
    vatRate?: number;
    isKg: boolean;
    sku?: string;
    costPrice?: number | null;
    costBreakdown?: ItemCostLine[] | null;
  }) => Promise<any>;
}) {
  const { t } = useTranslation();
  const hasTables = useLicenseCapabilities((s) => s.hasTables);
  const [name, setName] = useState('');
  const [price, setPrice] = useState('');
  const [vat, setVat] = useState('20');
  const [isKg, setIsKg] = useState(false);
  const [sku, setSku] = useState('');
  const [cost, setCost] = useState('');

  // Same rules as the till (`menuPrice.ts`): cents, above 0, a maximum.
  const priceProblem =
    price.trim() !== '' ? menuPriceProblem(menuMoneyInput(price)) : null;
  const canSubmit =
    name.trim().length > 0 && price.length > 0 && !priceProblem && !disabled;

  function submit() {
    const costNum = menuMoneyInput(cost);
    const costPayload =
      !hasTables && cost.trim() !== '' && Number.isFinite(costNum)
        ? costWritePayload([emptyCostLine(costNum)])
        : {};
    onAdd({
      name: name.trim(),
      price: menuMoneyInput(price),
      vatRate: vat ? menuVatPercentInput(vat) : undefined,
      isKg,
      ...(hasTables ? {} : { sku: sku.trim() || undefined }),
      ...costPayload,
    });
  }

  return (
    <div className="space-y-4">
      <Field label={t('adminMenu.itemName')}>
        <Input
          autoFocus
          placeholder={t(
            hasTables
              ? 'adminMenu.itemNamePlaceholder'
              : 'adminMenu.itemNamePlaceholderStore',
          )}
          value={name}
          onChange={(e) => setName(e.target.value)}
          disabled={disabled}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && canSubmit) submit();
          }}
        />
      </Field>

      {!hasTables ? (
        <Field label={t('adminMenu.barcode')} hint={t('adminMenu.barcodeHint')}>
          <Input
            placeholder={t('adminMenu.barcodePlaceholder')}
            value={sku}
            onChange={(e) => setSku(e.target.value)}
            disabled={disabled}
            onKeyDown={(e) => {
              if (e.key === 'Enter') e.preventDefault();
            }}
          />
        </Field>
      ) : null}

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Field label={t('adminMenu.price')} error={priceProblem}>
          <Input
            placeholder="0"
            inputMode="decimal"
            value={price}
            onChange={(e) => setPrice(menuNumberKeys(e.target.value))}
            disabled={disabled}
          />
        </Field>
        <Field
          label={t('adminMenu.vatRatePct')}
          hint={
            vat.trim() !== '' && vatRateUnset(menuVatPercentInput(vat))
              ? t('adminMenu.vatZeroHint')
              : undefined
          }
        >
          <Input
            placeholder="20"
            inputMode="decimal"
            value={vat}
            onChange={(e) => setVat(menuNumberKeys(e.target.value))}
            disabled={disabled}
          />
        </Field>
      </div>

      {!hasTables ? (
        <Field label={t('stockPanel.unitCost')} hint={t('adminMenu.costHint')}>
          <Input
            placeholder="0"
            inputMode="decimal"
            value={cost}
            onChange={(e) => setCost(menuNumberKeys(e.target.value))}
            disabled={disabled}
          />
        </Field>
      ) : null}

      <label className="flex items-center gap-2 text-ui">
        <input
          type="checkbox"
          checked={isKg}
          onChange={(e) => setIsKg(e.target.checked)}
          disabled={disabled}
        />
        {t('adminMenu.soldByKgLabel')}
      </label>

      <Button block disabled={!canSubmit} onClick={submit}>
        {t('adminMenu.addItem')}
      </Button>
    </div>
  );
}
