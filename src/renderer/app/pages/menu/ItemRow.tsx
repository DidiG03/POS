import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  menuMoneyInput,
  menuNumberKeys,
  menuVatPercentInput,
  vatPercentField,
} from '../../../utils/menuNumberInput';
import { menuPriceProblem } from '@shared/menuPrice';
import { type KdsStation } from '@shared/kdsStations';
import {
  normalizeStock,
  type StockLevel,
} from '../../../components/StockAvailabilityPanel';
import { IconAlert } from '../../../components/icons';
import { KebabMenu } from '../../components/SettingsChrome';
import { Button } from '../../../components/ui/Button';
import { Field, Input, Select, Switch } from '../../../components/ui/Field';
import { Badge } from '../../../components/ui/Badge';
import { cn } from '../../../components/ui/cn';
import { useLicenseCapabilities } from '../../../stores/licenseCapabilities';
import { ItemCostFields } from '../../../components/ItemCostFields';
import {
  costWritePayload,
  seedCostLines,
  type ItemCostLine,
} from '@shared/itemCost';
import { MenuItem } from './menuTypes';
import { kdsLinkLabel, vatRateUnset, vatPercent, Modal } from './menuHelpers';

export function ItemRow({
  item,
  categoryLabel,
  kdsStation,
  disabled,
  onSave,
  onDelete,
}: {
  item: MenuItem;
  categoryLabel?: string;
  kdsStation: KdsStation | null;
  disabled: boolean;
  onSave: (patch: {
    name?: string;
    sku?: string;
    price?: number;
    vatRate?: number;
    isKg?: boolean;
    active?: boolean;
    stockLevel?: StockLevel;
    stockRemaining?: number | null;
    costPrice?: number | null;
    costBreakdown?: ItemCostLine[] | null;
  }) => Promise<any>;
  onDelete: () => Promise<any>;
}) {
  const { t } = useTranslation();
  const hasTables = useLicenseCapabilities((s) => s.hasTables);
  const [editing, setEditing] = useState(false);
  const active = Boolean(item.active);
  const stock = normalizeStock(item.stockLevel);
  const skuShown =
    Boolean(item.sku) &&
    item.sku.trim().toLowerCase() !== item.name.trim().toLowerCase();

  return (
    <>
      <div
        className={cn(
          'flex items-center gap-3 px-4 py-2.5',
          !active && 'opacity-55',
        )}
        title={
          active
            ? undefined
            : t(
                hasTables
                  ? 'adminMenu.itemHidden'
                  : 'adminMenu.itemHiddenStore',
              )
        }
      >
        <div className="min-w-0 flex-1">
          <div
            className={cn(
              'truncate text-ui font-medium',
              active ? 'text-gray-100' : 'text-gray-400 line-through',
            )}
          >
            {item.name}
          </div>
          <div className="mt-1 flex flex-wrap items-center gap-1">
            {categoryLabel ? (
              <Badge className="text-2xs">{categoryLabel}</Badge>
            ) : null}
            {kdsStation ? (
              <Badge className="text-2xs">{kdsLinkLabel(t, kdsStation)}</Badge>
            ) : null}
            {vatRateUnset(item.vatRate) ? (
              <span title={t('adminMenu.vatUnsetTitle')}>
                <Badge
                  tone="warn"
                  className="inline-flex items-center gap-0.5 text-2xs"
                >
                  <IconAlert className="size-3" />
                  {t('adminMenu.vatUnset')}
                </Badge>
              </span>
            ) : (
              <Badge className="text-2xs">
                {t('adminMenu.vat', { pct: vatPercent(item.vatRate) })}
              </Badge>
            )}
            {item.isKg ? (
              <Badge className="text-2xs">{t('adminMenu.soldByKg')}</Badge>
            ) : null}
            {skuShown ? (
              <Badge className="text-2xs">
                {t(hasTables ? 'adminMenu.sku' : 'adminMenu.barcodeValue', {
                  sku: item.sku,
                  code: item.sku,
                })}
              </Badge>
            ) : null}
            {stock === 'LOW' ? (
              <Badge
                tone="warn"
                className="inline-flex items-center gap-0.5 text-2xs"
              >
                <IconAlert className="size-3" />
                {t('stockPanel.lowStock')}
                {item.stockRemaining != null &&
                Number.isFinite(Number(item.stockRemaining)) ? (
                  <span className="tabular-nums">
                    · {Math.max(0, Math.floor(Number(item.stockRemaining)))}
                  </span>
                ) : null}
              </Badge>
            ) : null}
            {stock === 'OUT' ? (
              <Badge tone="danger" className="text-2xs">
                {t('stockPanel.outOfStock')}
              </Badge>
            ) : null}
          </div>
        </div>
        <div className="shrink-0 text-sm font-semibold tabular-nums text-gray-50">
          {String(Math.round(Number(item.price) || 0)).replace(
            /\B(?=(\d{3})+(?!\d))/g,
            ',',
          )}
        </div>
        <Switch
          checked={active}
          disabled={disabled}
          label={
            active
              ? t(
                  hasTables
                    ? 'adminMenu.itemActive'
                    : 'adminMenu.itemActiveStore',
                )
              : t(
                  hasTables
                    ? 'adminMenu.itemHidden'
                    : 'adminMenu.itemHiddenStore',
                )
          }
          onChange={(next) => void onSave({ active: next })}
        />
        <KebabMenu
          label={t('common.moreActions')}
          disabled={disabled}
          items={[
            {
              label: t('common.edit'),
              onSelect: () => setEditing(true),
              disabled,
            },
            {
              label: t('common.delete'),
              danger: true,
              disabled,
              onSelect: () => void onDelete(),
            },
          ]}
        />
      </div>

      {editing && (
        <EditItemModal
          item={item}
          disabled={disabled}
          onSave={async (patch) => {
            await onSave(patch);
            setEditing(false);
          }}
          onClose={() => setEditing(false)}
        />
      )}
    </>
  );
}

export function EditItemModal({
  item,
  disabled,
  onSave,
  onClose,
}: {
  item: MenuItem;
  disabled: boolean;
  onSave: (patch: {
    name?: string;
    sku?: string;
    price?: number;
    vatRate?: number;
    isKg?: boolean;
    active?: boolean;
    stockLevel?: StockLevel;
    stockRemaining?: number | null;
    costPrice?: number | null;
    costBreakdown?: ItemCostLine[] | null;
  }) => Promise<any>;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const hasTables = useLicenseCapabilities((s) => s.hasTables);
  const [name, setName] = useState(item.name);
  const [sku, setSku] = useState(item.sku || '');
  const [price, setPrice] = useState(String(item.price));
  const [vat, setVat] = useState(vatPercentField(item.vatRate ?? 0.2));
  const [isKg, setIsKg] = useState(Boolean(item.isKg));
  const [active, setActive] = useState(Boolean(item.active));
  const [stockLevel, setStockLevel] = useState<StockLevel>(
    normalizeStock(item.stockLevel),
  );
  const [stockQty, setStockQty] = useState(() =>
    item.stockRemaining != null && Number.isFinite(Number(item.stockRemaining))
      ? String(
          Math.max(hasTables ? 1 : 0, Math.floor(Number(item.stockRemaining))),
        )
      : hasTables
        ? '10'
        : '',
  );
  const [costLines, setCostLines] = useState<ItemCostLine[]>(() =>
    seedCostLines(item.costPrice, item.costBreakdown),
  );
  const [currency, setCurrency] = useState('EUR');

  useEffect(() => {
    void window.api.settings
      .get()
      .then((s: any) => {
        const cur = String(s?.currency || '').trim();
        if (cur) setCurrency(cur);
      })
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    setName(item.name);
    setSku(item.sku || '');
    setPrice(String(item.price));
    setVat(vatPercentField(item.vatRate ?? 0.2));
    setIsKg(Boolean(item.isKg));
    setActive(Boolean(item.active));
    setStockLevel(normalizeStock(item.stockLevel));
    setStockQty(
      item.stockRemaining != null &&
        Number.isFinite(Number(item.stockRemaining))
        ? String(
            Math.max(
              hasTables ? 1 : 0,
              Math.floor(Number(item.stockRemaining)),
            ),
          )
        : hasTables
          ? '10'
          : '',
    );
    setCostLines(seedCostLines(item.costPrice, item.costBreakdown));
  }, [
    item.id,
    item.name,
    item.sku,
    item.price,
    item.vatRate,
    item.isKg,
    item.active,
    item.stockLevel,
    item.stockRemaining,
    item.costPrice,
    item.costBreakdown,
    hasTables,
  ]);

  const stockQtyNum = parseInt(String(stockQty).trim(), 10);
  const stockQtyOk = hasTables
    ? stockLevel !== 'LOW' || (Number.isFinite(stockQtyNum) && stockQtyNum >= 1)
    : stockQty.trim() === '' ||
      (Number.isFinite(stockQtyNum) && stockQtyNum >= 0);

  const priceProblem =
    price.trim() !== '' ? menuPriceProblem(menuMoneyInput(price)) : null;
  const canSubmit =
    name.trim().length > 0 &&
    price.length > 0 &&
    !priceProblem &&
    !disabled &&
    stockQtyOk;

  return (
    <Modal
      title={t('adminMenu.editItem', { name: item.name })}
      onClose={onClose}
    >
      <div className="space-y-4">
        <Field
          label={t('adminMenu.itemName')}
          hint={hasTables ? t('adminMenu.sku', { sku: item.sku }) : undefined}
        >
          <Input
            autoFocus
            value={name}
            onChange={(e) => setName(e.target.value)}
            disabled={disabled}
          />
        </Field>

        {!hasTables ? (
          <Field
            label={t('adminMenu.barcode')}
            hint={t('adminMenu.barcodeHint')}
          >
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
          <ItemCostFields
            sellPrice={price}
            vatRate={menuVatPercentInput(vat)}
            showSellPrice={false}
            lines={costLines}
            onChangeLines={setCostLines}
            onHand={
              stockQty.trim() !== '' && Number.isFinite(stockQtyNum)
                ? Math.max(0, stockQtyNum)
                : null
            }
            currency={currency}
            disabled={disabled}
          />
        ) : null}

        {hasTables ? (
          <Field label={t('adminMenu.waiterAvailability')}>
            <Select
              value={stockLevel}
              onChange={(e) => setStockLevel(e.target.value as StockLevel)}
              disabled={disabled}
            >
              <option value="OK">{t('adminMenu.inStock')}</option>
              <option value="LOW">{t('adminMenu.lowStockWarn')}</option>
              <option value="OUT">{t('adminMenu.outOfStockUnavail')}</option>
            </Select>
          </Field>
        ) : null}

        {hasTables && stockLevel === 'LOW' ? (
          <Field
            label={t('adminMenu.howManyLeft')}
            hint={t('adminMenu.stockHint')}
          >
            <Input
              type="number"
              min={1}
              step={1}
              className="max-w-xs"
              value={stockQty}
              onChange={(e) => setStockQty(e.target.value)}
              disabled={disabled}
            />
          </Field>
        ) : null}

        {!hasTables ? (
          <Field
            label={t('adminMenu.howManyLeftStore')}
            hint={t('adminMenu.stockHintStore')}
          >
            <Input
              type="number"
              min={0}
              step={1}
              className="max-w-xs"
              value={stockQty}
              placeholder={t('stockPanel.untrackedPlaceholder')}
              onChange={(e) => setStockQty(e.target.value)}
              disabled={disabled}
            />
          </Field>
        ) : null}

        <div className="flex flex-col gap-3">
          <label className="flex items-center gap-2 text-ui">
            <input
              type="checkbox"
              checked={isKg}
              onChange={(e) => setIsKg(e.target.checked)}
              disabled={disabled}
            />
            {t('adminMenu.soldByKgLabel')}
          </label>
          <div className="flex items-center justify-between gap-3">
            <span className="text-ui">
              {active ? t('adminMenu.enabled') : t('adminMenu.disabled')}
            </span>
            <Switch
              checked={active}
              disabled={disabled}
              label={
                active
                  ? t(
                      hasTables
                        ? 'adminMenu.itemActive'
                        : 'adminMenu.itemActiveStore',
                    )
                  : t(
                      hasTables
                        ? 'adminMenu.itemHidden'
                        : 'adminMenu.itemHiddenStore',
                    )
              }
              onChange={setActive}
            />
          </div>
        </div>

        <Button
          block
          disabled={!canSubmit}
          onClick={() => {
            const patch: {
              name: string;
              sku?: string;
              price: number;
              vatRate: number;
              isKg: boolean;
              active: boolean;
              stockLevel?: StockLevel;
              stockRemaining?: number | null;
              costPrice?: number | null;
              costBreakdown?: ItemCostLine[] | null;
            } = {
              name: name.trim(),
              price: menuMoneyInput(price),
              vatRate: menuVatPercentInput(vat),
              isKg,
              active,
            };
            if (!hasTables && sku.trim()) patch.sku = sku.trim();
            if (!hasTables) {
              const costPayload = costWritePayload(costLines);
              patch.costPrice = costPayload.costPrice;
              patch.costBreakdown = costPayload.costBreakdown;
              if (stockQty.trim() !== '') {
                patch.stockRemaining = Math.max(
                  0,
                  Math.floor(stockQtyNum || 0),
                );
              }
            } else {
              patch.stockLevel = stockLevel;
              if (stockLevel === 'LOW') {
                patch.stockRemaining = Math.max(
                  1,
                  Math.floor(stockQtyNum || 1),
                );
              }
            }
            return onSave(patch);
          }}
        >
          {t('common.save')}
        </Button>
      </div>
    </Modal>
  );
}
