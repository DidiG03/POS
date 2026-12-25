import { useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  type MenuImportNote,
  type ParsedMenuRow,
  parseMenuWorkbook,
} from '../../../utils/menuImport';
import { normalizeProductCode } from '@shared/barcodeScan';
import { IconUpload } from '../../../components/icons';
import { Button } from '../../../components/ui/Button';
import { MenuCategory } from './menuTypes';
import { guessDefaultKdsStation } from './menuHelpers';
import { Modal } from '../../../components/ui/Modal';
import { errorMessage } from '../../../utils/errorMessage';

export type ImportPlanRow = ParsedMenuRow & {
  status: 'new' | 'update' | 'new-category';
  existingItemId?: number;
};

export function buildImportPlan(
  rows: ParsedMenuRow[],
  categories: MenuCategory[],
): { plan: ImportPlanRow[]; newCategories: string[] } {
  const norm = (v: string) => v.trim().toLowerCase();
  const catByName = new Map<string, MenuCategory>();
  for (const c of categories) catByName.set(norm(c.name), c);
  const itemByKey = new Map<string, number>();
  const itemByBarcode = new Map<string, number>();
  for (const c of categories)
    for (const it of c.items) {
      itemByKey.set(`${c.id}||${norm(it.name)}`, it.id);
      const code = normalizeProductCode(String(it.sku || ''));
      if (code) itemByBarcode.set(code, it.id);
    }

  const newCategorySet = new Set<string>();
  const plan: ImportPlanRow[] = rows.map((r) => {
    // Shops: the barcode identifies the product even if it was renamed.
    const byBarcode = r.sku ? itemByBarcode.get(r.sku) : undefined;
    if (byBarcode != null) {
      return { ...r, status: 'update', existingItemId: byBarcode };
    }
    const cat = catByName.get(norm(r.category));
    if (!cat) {
      newCategorySet.add(r.category);
      return { ...r, status: 'new-category' };
    }
    const existingItemId = itemByKey.get(`${cat.id}||${norm(r.name)}`);
    return existingItemId != null
      ? { ...r, status: 'update', existingItemId }
      : { ...r, status: 'new' };
  });
  return { plan, newCategories: Array.from(newCategorySet) };
}

export function MenuImportModal({
  categories,
  disabled,
  showBarcode,
  onClose,
  onImported,
}: {
  categories: MenuCategory[];
  disabled: boolean;
  /** Shop mode: barcodes are how products are scanned at the till. */
  showBarcode: boolean;
  onClose: () => void;
  onImported: () => Promise<void> | void;
}) {
  const { t } = useTranslation();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [fileName, setFileName] = useState<string>('');
  const [parsing, setParsing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [rows, setRows] = useState<ParsedMenuRow[]>([]);
  const [warnings, setWarnings] = useState<MenuImportNote[]>([]);
  const [updateExisting, setUpdateExisting] = useState(true);
  const [importing, setImporting] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number }>({
    done: 0,
    total: 0,
  });
  const [result, setResult] = useState<{
    createdCategories: number;
    created: number;
    updated: number;
    skipped: number;
    barcodes: number;
    problems: string[];
  } | null>(null);

  const { plan, newCategories } = useMemo(
    () => buildImportPlan(rows, categories),
    [rows, categories],
  );

  const barcodeColumn = showBarcode || rows.some((r) => Boolean(r.sku));

  const counts = useMemo(() => {
    let create = 0;
    let update = 0;
    for (const r of plan) {
      if (r.status === 'update') update++;
      else create++;
    }
    return { create, update };
  }, [plan]);

  async function handleFile(file: File) {
    setError(null);
    setResult(null);
    setRows([]);
    setWarnings([]);
    setFileName(file.name);
    setParsing(true);
    try {
      const { readSpreadsheet } = await import('../../../utils/spreadsheet');
      const buf = await file.arrayBuffer();
      const parsed = parseMenuWorkbook(await readSpreadsheet(buf));
      setRows(parsed.rows);
      setWarnings(parsed.warnings);
      if (!parsed.rows.length && !parsed.warnings.length) {
        setError(t('adminMenu.importNoRows'));
      }
    } catch (e: any) {
      setError(
        e?.name === 'OldExcelFileError'
          ? t('adminMenu.importOldExcel')
          : errorMessage(e, t('adminMenu.parseFailed')),
      );
    } finally {
      setParsing(false);
    }
  }

  async function downloadTemplate() {
    try {
      const { downloadBlob, writeSpreadsheet } = await import(
        '../../../utils/spreadsheet'
      );
      const data: Array<Array<string | number>> = showBarcode
        ? [
            ['Category', 'Name', 'Price', 'VAT', 'Kg', 'Barcode'],
            ['Drinks', 'Coca-Cola 330ml', 100, 20, 'No', 5449000000996],
            ['Beer', 'Peroni 330ml', 150, 20, 'No', 80067955],
            ['Deli', 'Prosciutto (per kg)', 1800, 20, 'Yes', ''],
          ]
        : [
            ['Category', 'Name', 'Price', 'VAT', 'Kg', 'Station'],
            ['Drinks', 'Espresso', 1.5, 20, 'No', 'BAR'],
            ['Drinks', 'Cappuccino', 2, 20, 'No', 'BAR'],
            ['Food', 'Margherita Pizza', 6.5, 20, 'No', 'KITCHEN'],
            ['Food', 'Prosciutto (per kg)', 18, 20, 'Yes', 'KITCHEN'],
          ];
      downloadBlob(await writeSpreadsheet(data, 'Menu'), 'menu-template.xlsx');
    } catch (e: any) {
      setError(errorMessage(e, t('adminMenu.templateFailed')));
    }
  }

  async function runImport() {
    if (!rows.length || importing) return;
    setImporting(true);
    setError(null);
    const normName = (v: string) => v.trim().toLowerCase();
    try {
      // Re-fetch the live menu so matching is accurate even after a previous
      // partial import — this keeps the import idempotent (no duplicates on a
      // retry; existing items get updated instead).
      const fresh = (await window.api.menu.listCategoriesWithItems()) as any[];
      const catIdByName = new Map<string, number>();
      for (const c of fresh) catIdByName.set(normName(c.name), c.id);
      const itemIdByKey = new Map<string, number>();
      const itemIdByBarcode = new Map<string, number>();
      for (const c of fresh)
        for (const it of c.items || []) {
          itemIdByKey.set(`${c.id}||${normName(it.name)}`, it.id);
          const code = normalizeProductCode(String(it.sku || ''));
          if (code) itemIdByBarcode.set(code, it.id);
        }

      let createdCategories = 0;
      const neededCats = Array.from(
        new Set(rows.map((r) => r.category).filter(Boolean)),
      );
      for (const catName of neededCats) {
        if (catIdByName.has(normName(catName))) continue;
        const resp = await window.api.menu.createCategory({
          name: catName,
          kdsStation: guessDefaultKdsStation(catName) ?? null,
        } as any);
        const id = Number((resp as any)?.id || 0);
        if (id) {
          catIdByName.set(normName(catName), id);
          createdCategories++;
        }
      }

      let created = 0;
      let updated = 0;
      let skipped = 0;
      let barcodes = 0;
      const problems: string[] = [];
      setProgress({ done: 0, total: rows.length });
      for (let i = 0; i < rows.length; i++) {
        const r = rows[i];
        const catId = catIdByName.get(normName(r.category));
        const byBarcode = r.sku ? itemIdByBarcode.get(r.sku) : undefined;
        const existingId =
          byBarcode ??
          (catId
            ? itemIdByKey.get(`${catId}||${normName(r.name)}`)
            : undefined);
        // A barcode already on a different product stays there; this row is
        // imported without it rather than stopping the whole import.
        let sku = r.sku;
        if (sku) {
          const owner = itemIdByBarcode.get(sku);
          if (owner != null && owner !== existingId) {
            problems.push(
              t('adminMenu.importBarcodeTaken', { name: r.name, code: sku }),
            );
            sku = undefined;
          }
        }
        try {
          if (existingId != null) {
            if (!updateExisting) {
              skipped++;
            } else {
              await window.api.menu.updateItem({
                id: existingId,
                price: r.price,
                // Found by barcode: the file's name and category win.
                ...(byBarcode != null
                  ? { name: r.name, ...(catId ? { categoryId: catId } : {}) }
                  : {}),
                ...(r.vatRate != null ? { vatRate: r.vatRate } : {}),
                ...(r.isKg != null ? { isKg: r.isKg } : {}),
                ...(r.station ? { station: r.station } : {}),
                ...(sku ? { sku } : {}),
              } as any);
              if (sku) {
                itemIdByBarcode.set(sku, existingId);
                barcodes++;
              }
              updated++;
            }
          } else if (!catId) {
            skipped++;
          } else {
            const resp = await window.api.menu.createItem({
              categoryId: catId,
              name: r.name,
              price: r.price,
              active: true,
              ...(r.vatRate != null ? { vatRate: r.vatRate } : {}),
              ...(r.isKg != null ? { isKg: r.isKg } : {}),
              ...(r.station ? { station: r.station } : {}),
              ...(sku ? { sku } : {}),
            } as any);
            // Track the new item so a duplicate row later in the same file
            // updates it rather than colliding.
            const newId = Number((resp as any)?.id || 0);
            if (newId) {
              itemIdByKey.set(`${catId}||${normName(r.name)}`, newId);
              if (sku) itemIdByBarcode.set(sku, newId);
            }
            if (sku) barcodes++;
            created++;
          }
        } catch (e: any) {
          skipped++;
          problems.push(
            t('adminMenu.importRowFailed', {
              name: r.name,
              reason: errorMessage(e, t('adminMenu.importFailed')),
            }),
          );
        }
        setProgress({ done: i + 1, total: rows.length });
      }

      setResult({
        createdCategories,
        created,
        updated,
        skipped,
        barcodes,
        problems,
      });
      await onImported();
    } catch (e: any) {
      setError(errorMessage(e, t('adminMenu.importFailed')));
    } finally {
      setImporting(false);
    }
  }

  const fmtPrice = (n: number) =>
    String(Math.round(Number(n) || 0)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');

  return (
    <Modal
      open
      flush
      size="2xl"
      onClose={() => !importing && onClose()}
      title={t('adminMenu.importMenu')}
      description={t('adminMenu.importHint')}
      footer={
        <>
          {importing ? (
            <span className="mr-auto text-ui text-gray-400">
              {t('adminMenu.importingProgress', {
                done: progress.done,
                total: progress.total,
              })}
            </span>
          ) : null}
          <Button variant="secondary" onClick={onClose} disabled={importing}>
            {result ? t('common.close') : t('common.cancel')}
          </Button>
          {!result ? (
            <Button
              onClick={() => void runImport()}
              disabled={!plan.length || importing || disabled}
              loading={importing}
            >
              {importing
                ? t('adminMenu.importing')
                : t('adminMenu.importN', { count: plan.length })}
            </Button>
          ) : null}
        </>
      }
    >
      <div className="p-4 sm:p-5 overflow-auto min-h-0 space-y-4">
        <input
          ref={fileInputRef}
          type="file"
          accept=".xlsx,.xls,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel,text/csv"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) void handleFile(f);
            e.target.value = '';
          }}
        />

        <div className="flex flex-wrap items-center gap-3">
          <Button
            icon={<IconUpload />}
            disabled={parsing || importing || disabled}
            onClick={() => fileInputRef.current?.click()}
          >
            {fileName
              ? t('adminMenu.chooseAnotherFile')
              : t('adminMenu.chooseFile')}
          </Button>
          <Button
            variant="secondary"
            disabled={importing}
            onClick={() => void downloadTemplate()}
          >
            {t('adminMenu.downloadTemplate')}
          </Button>
          {fileName ? (
            <span className="truncate text-ui text-gray-400">{fileName}</span>
          ) : null}
          {parsing ? (
            <span className="text-ui text-gray-400">
              {t('adminMenu.parsing')}
            </span>
          ) : null}
        </div>

        {error ? (
          <div className="rounded-lg border border-danger-line bg-danger-soft px-3 py-2 text-sm text-danger">
            {error}
          </div>
        ) : null}

        {result ? (
          <div className="rounded-lg border border-success-line bg-success-soft px-4 py-3 text-sm">
            <div className="mb-1 font-semibold text-success">
              {t('adminMenu.importComplete')}
            </div>
            <ul className="space-y-0.5 opacity-90">
              <li>
                {t('adminMenu.createdCategories', {
                  count: result.createdCategories,
                })}
              </li>
              <li>{t('adminMenu.createdItems', { count: result.created })}</li>
              <li>{t('adminMenu.updatedItems', { count: result.updated })}</li>
              {result.skipped ? (
                <li>
                  {t('adminMenu.skippedItems', { count: result.skipped })}
                </li>
              ) : null}
              {barcodeColumn ? (
                <li>
                  {t('adminMenu.importedBarcodes', {
                    count: result.barcodes,
                  })}
                </li>
              ) : null}
            </ul>
            {result.problems.length ? (
              <div className="mt-2 max-h-32 space-y-1 overflow-auto text-xs text-warning">
                {result.problems.map((p, i) => (
                  <div key={i}>• {p}</div>
                ))}
              </div>
            ) : null}
          </div>
        ) : null}

        {warnings.length ? (
          <div className="rounded-lg border border-warning-line bg-warning-soft px-3 py-2 text-xs text-warning space-y-1 max-h-32 overflow-auto">
            {warnings.map((w, i) => (
              <div key={i}>
                • {t(`adminMenu.importNote.${w.key}`, w.params)}
              </div>
            ))}
          </div>
        ) : null}

        {plan.length && !result ? (
          <>
            <div className="flex flex-wrap items-center gap-4 text-sm">
              <div className="text-gray-400">
                {t('adminMenu.planSummary', {
                  rows: plan.length,
                  create: counts.create,
                  update: counts.update,
                })}
                {newCategories.length
                  ? t('adminMenu.planNewCategories', {
                      count: newCategories.length,
                    })
                  : ''}
              </div>
              <label className="ml-auto flex cursor-pointer select-none items-center gap-2">
                <input
                  type="checkbox"
                  checked={updateExisting}
                  onChange={(e) => setUpdateExisting(e.target.checked)}
                  disabled={importing}
                />
                {t('adminMenu.updateExisting')}
              </label>
            </div>

            <div className="rounded-lg border border-gray-800 overflow-hidden">
              <div className="max-h-[42vh] overflow-auto">
                <table className="w-full text-sm">
                  <thead className="sticky top-0 bg-gray-800 text-left text-xs uppercase tracking-wide opacity-80">
                    <tr>
                      <th className="px-3 py-2">
                        {t('adminMenu.colCategory')}
                      </th>
                      <th className="px-3 py-2">{t('adminMenu.colItem')}</th>
                      <th className="px-3 py-2 text-right">
                        {t('adminMenu.colPrice')}
                      </th>
                      <th className="px-3 py-2 text-right">
                        {t('adminMenu.colVat')}
                      </th>
                      {barcodeColumn ? (
                        <th className="px-3 py-2">{t('adminMenu.barcode')}</th>
                      ) : null}
                      <th className="px-3 py-2">{t('adminMenu.colStatus')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {plan.map((r, i) => (
                      <tr
                        key={i}
                        className="border-t border-gray-800/70 hover:bg-gray-800/40"
                      >
                        <td className="px-3 py-1.5 whitespace-nowrap">
                          {r.category}
                        </td>
                        <td className="px-3 py-1.5">
                          {r.name}
                          {r.isKg ? (
                            <span className="ml-1 text-2xs opacity-60">
                              /kg
                            </span>
                          ) : null}
                        </td>
                        <td className="px-3 py-1.5 text-right tabular-nums">
                          {fmtPrice(r.price)}
                        </td>
                        <td className="px-3 py-1.5 text-right tabular-nums opacity-80">
                          {r.vatRate != null
                            ? `${Math.round(r.vatRate * 100)}%`
                            : '—'}
                        </td>
                        {barcodeColumn ? (
                          <td className="px-3 py-1.5 font-mono text-xs tabular-nums opacity-80">
                            {r.sku || '—'}
                          </td>
                        ) : null}
                        <td className="px-3 py-1.5">
                          {r.status === 'update' ? (
                            <span className="text-warning">
                              {updateExisting
                                ? t('adminMenu.statusUpdate')
                                : t('adminMenu.statusSkip')}
                            </span>
                          ) : r.status === 'new-category' ? (
                            <span className="text-info">
                              {t('adminMenu.statusNewCategory')}
                            </span>
                          ) : (
                            <span className="text-success">
                              {t('adminMenu.statusNew')}
                            </span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </>
        ) : null}
      </div>
    </Modal>
  );
}
