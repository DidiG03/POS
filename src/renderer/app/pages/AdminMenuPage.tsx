import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { type KdsStation } from '@shared/kdsStations';
import { PageSpinner } from '../../components/PageSpinner';
import { reportAppError } from '../../utils/reportAppError';
import {
  IconChevronLeft,
  IconPlus,
  IconRefresh,
  IconUpload,
} from '../../components/icons';
import { KebabMenu } from '../components/SettingsChrome';
import { Button, IconButton } from '../../components/ui/Button';
import { confirm } from '../../components/ui/confirm';
import { Field, Input, SearchInput, Select } from '../../components/ui/Field';
import { menuItemMatchesQuery } from '../../utils/menuItemSearch';
import { Badge } from '../../components/ui/Badge';
import { EmptyState } from '../../components/ui/Surface';
import { cn } from '../../components/ui/cn';
import { useLicenseCapabilities } from '../../stores/licenseCapabilities';
import { resolveCategoryIcon, type CategoryIconId } from '@shared/categoryIcon';
import {
  CategoryGlyph,
  CategoryIconPicker,
} from '../../components/CategoryGlyph';
import { MenuItem, MenuCategory } from './menu/menuTypes';
import {
  CATEGORY_PRESETS,
  guessDefaultKdsStation,
  kdsLinkLabel,
  presetLabel,
  vatRateUnset,
  vatPercent,
  KdsStationSelect,
  Modal,
} from './menu/menuHelpers';
import { MenuImportModal } from './menu/MenuImportModal';
import { AddItemForm } from './menu/AddItemForm';
import { OTHER_CATEGORY, CategoryEditor } from './menu/CategoryEditor';
import { ItemRow } from './menu/ItemRow';
import { errorMessage } from '../../utils/errorMessage';

type NewCategorySelection =
  | (typeof CATEGORY_PRESETS)[number]
  | typeof OTHER_CATEGORY
  | '';

export default function AdminMenuPage() {
  const { t } = useTranslation();
  const hasTables = useLicenseCapabilities((s) => s.hasTables);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState<string | null>(null);
  const [cats, setCats] = useState<MenuCategory[]>([]);
  const [defaultVatPct, setDefaultVatPct] = useState(20);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [mobileDetailOpen, setMobileDetailOpen] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [billingPaused, setBillingPaused] = useState(false);
  const [editCategoryId, setEditCategoryId] = useState<number | null>(null);
  const [showImport, setShowImport] = useState(false);
  const [showAddCategory, setShowAddCategory] = useState(false);
  const initialLoad = useRef(true);

  const vatUnsetCount = useMemo(
    () =>
      cats.reduce(
        (n, c) =>
          n + (c.items || []).filter((it) => vatRateUnset(it.vatRate)).length,
        0,
      ),
    [cats],
  );
  useEffect(() => {
    let alive = true;
    void window.api.settings
      .get()
      .then((s: any) => {
        const r = Number(s?.defaultVatRate);
        if (alive && Number.isFinite(r) && r > 0)
          setDefaultVatPct(vatPercent(r));
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, []);
  const selected = useMemo(
    () => cats.find((c) => c.id === selectedId) || null,
    [cats, selectedId],
  );
  const editCategory = useMemo(
    () =>
      editCategoryId == null
        ? null
        : cats.find((c) => c.id === editCategoryId) || null,
    [cats, editCategoryId],
  );

  async function reload() {
    setErr(null);
    if (initialLoad.current) setLoading(true);
    try {
      const data = await window.api.menu.listCategoriesWithItems();
      setCats(data as any);
      if (data?.length && selectedId == null) setSelectedId(data[0].id);
      if (selectedId != null && !data?.some((c: any) => c.id === selectedId))
        setSelectedId(data?.[0]?.id ?? null);
    } catch (e: any) {
      setErr(errorMessage(e, t('adminMenu.loadFailed')));
      reportAppError(e, {
        fallback: t('adminMenu.loadFailed'),
        key: 'adminMenu.load',
      });
    } finally {
      initialLoad.current = false;
      setLoading(false);
    }
  }

  useEffect(() => {
    void reload();
  }, []);

  useEffect(() => {
    // Close the modal if the category was removed during reload/delete
    if (editCategoryId != null && !cats.some((c) => c.id === editCategoryId))
      setEditCategoryId(null);
  }, [cats, editCategoryId]);

  useEffect(() => {
    (async () => {
      try {
        const b = await (window.api as any).billing?.getStatus?.();
        const enabled = Boolean((b as any)?.billingEnabled);
        const st = String((b as any)?.status || 'ACTIVE').toUpperCase();
        setBillingPaused(enabled && (st === 'PAST_DUE' || st === 'PAUSED'));
      } catch {
        setBillingPaused(false);
      }
    })();
  }, []);

  const [newCatName, setNewCatName] = useState<NewCategorySelection>('');
  const [newCatCustomName, setNewCatCustomName] = useState('');
  const [newCatColor, setNewCatColor] = useState<string>('#22c55e');
  const [newCatIcon, setNewCatIcon] = useState<CategoryIconId>('utensils');
  const [newCatIconTouched, setNewCatIconTouched] = useState(false);
  const [newCatKdsStation, setNewCatKdsStation] = useState<KdsStation | ''>('');

  const resolvedNewCatName = useMemo(() => {
    if (!hasTables || newCatName === OTHER_CATEGORY)
      return newCatCustomName.trim();
    return String(newCatName || '').trim();
  }, [hasTables, newCatName, newCatCustomName]);

  const newCatNameTaken = useMemo(() => {
    const n = resolvedNewCatName.toLowerCase();
    if (!n) return false;
    return cats.some((c) => c.name.trim().toLowerCase() === n);
  }, [resolvedNewCatName, cats]);

  useEffect(() => {
    if (newCatIconTouched) return;
    setNewCatIcon(resolveCategoryIcon(null, resolvedNewCatName));
  }, [newCatIconTouched, resolvedNewCatName]);

  const canAddCategory =
    resolvedNewCatName.length > 0 &&
    !newCatNameTaken &&
    saving == null &&
    !billingPaused;

  const [showAddItem, setShowAddItem] = useState(false);
  const [itemQuery, setItemQuery] = useState('');
  const searchActive = itemQuery.trim().length > 0;

  const searchGroups = useMemo(() => {
    const current: { item: MenuItem; category: MenuCategory }[] = [];
    const other: { item: MenuItem; category: MenuCategory }[] = [];
    if (!searchActive) return { current, other, total: 0 };
    for (const category of cats) {
      for (const item of category.items || []) {
        if (
          !menuItemMatchesQuery(
            {
              name: item.name,
              sku: item.sku,
              price: item.price,
              vatRate: item.vatRate,
              costPrice: item.costPrice,
              stockRemaining: item.stockRemaining,
              isKg: item.isKg,
              categoryName: category.name,
            },
            itemQuery,
          )
        ) {
          continue;
        }
        const row = { item, category };
        if (selected && category.id === selected.id) current.push(row);
        else other.push(row);
      }
    }
    return { current, other, total: current.length + other.length };
  }, [cats, itemQuery, searchActive, selected]);

  async function withSaving<T>(label: string, fn: () => Promise<T>) {
    setSaving(label);
    setErr(null);
    try {
      return await fn();
    } catch (e: any) {
      setErr(errorMessage(e, t('adminMenu.actionFailed')));
      reportAppError(e, {
        fallback: t('adminMenu.actionFailed'),
        key: `adminMenu.${label}`,
      });
    } finally {
      setSaving(null);
    }
  }

  const busy = saving != null || billingPaused;

  async function addCategory() {
    await withSaving('create-category', async () => {
      const resp = await window.api.menu.createCategory({
        name: resolvedNewCatName,
        color: newCatColor,
        icon: newCatIcon,
        kdsStation: newCatKdsStation || null,
      } as any);
      setNewCatName('');
      setNewCatCustomName('');
      setNewCatKdsStation('');
      setNewCatIcon('utensils');
      setNewCatIconTouched(false);
      setShowAddCategory(false);
      await reload();
      const createdId = Number((resp as any)?.id || 0);
      if (createdId) {
        setSelectedId(createdId);
        setMobileDetailOpen(true);
      }
    });
  }

  function renderMenuItem(
    it: MenuItem,
    category: MenuCategory,
    showCategory: boolean,
  ) {
    return (
      <ItemRow
        key={it.id}
        item={it}
        categoryLabel={showCategory ? category.name : undefined}
        kdsStation={category.kdsStation ?? null}
        disabled={busy}
        onSave={(patch) =>
          withSaving('update-item', async () => {
            await window.api.menu.updateItem({
              id: it.id,
              ...patch,
            } as any);
            await reload();
          })
        }
        onDelete={() =>
          withSaving('delete-item', async () => {
            const ok = await confirm({
              title: t('adminMenu.deleteItemConfirm', { name: it.name }),
              destructive: true,
            });
            if (!ok) return;
            await window.api.menu.deleteItem(it.id);
            await reload();
          })
        }
      />
    );
  }

  if (loading) return <PageSpinner message={t('adminMenu.loading')} />;

  return (
    <>
      <div className="flex h-full min-h-0 flex-col gap-3 md:flex-row">
        <aside
          className={cn(
            'admin-panel min-h-0 w-full shrink-0 flex-col overflow-hidden md:flex md:w-[340px]',
            mobileDetailOpen ? 'hidden' : 'flex',
          )}
        >
          <div className="flex items-center gap-2 border-b border-white/7 px-3 py-2.5">
            <div className="min-w-0 flex-1">
              <div className="text-ui font-semibold text-gray-100">
                {t('adminMenu.categories')}
              </div>
              {cats.length > 0 ? (
                <div className="text-2xs text-gray-500">
                  {t('adminMenu.categoryCount', { count: cats.length })}
                </div>
              ) : null}
            </div>
            <KebabMenu
              label={t('common.moreActions')}
              disabled={billingPaused}
              items={[
                {
                  label: t('adminMenu.addCategory'),
                  icon: <IconPlus />,
                  onSelect: () => setShowAddCategory((v) => !v),
                  disabled: busy || billingPaused,
                },
                {
                  label: t('common.refresh'),
                  icon: <IconRefresh />,
                  onSelect: () => void reload(),
                },
                {
                  label: t('adminMenu.import'),
                  icon: <IconUpload />,
                  onSelect: () => setShowImport(true),
                  disabled: billingPaused,
                },
              ]}
            />
          </div>

          {showAddCategory ? (
            <div className="space-y-2 border-b border-white/7 px-3 py-3">
              {hasTables ? (
                <>
                  <div className="flex items-center gap-2">
                    <Select
                      className="flex-1"
                      value={newCatName}
                      onChange={(e) => {
                        const next = e.target.value as NewCategorySelection;
                        setNewCatName(next);
                        if (next === OTHER_CATEGORY) {
                          setNewCatCustomName('');
                          setNewCatKdsStation('');
                        } else {
                          setNewCatCustomName('');
                          setNewCatKdsStation(
                            guessDefaultKdsStation(next) ?? '',
                          );
                        }
                      }}
                      title={t('adminMenu.addCategory')}
                      disabled={busy}
                    >
                      <option value="">{t('adminMenu.selectCategory')}</option>
                      {CATEGORY_PRESETS.map((n) => {
                        const taken = cats.some(
                          (c) =>
                            c.name.trim().toLowerCase() === n.toLowerCase(),
                        );
                        return (
                          <option key={n} value={n} disabled={taken}>
                            {presetLabel(t, n)}
                            {taken ? ` ${t('adminMenu.alreadyExists')}` : ''}
                          </option>
                        );
                      })}
                      <option value={OTHER_CATEGORY}>
                        {t('adminMenu.other')}
                      </option>
                    </Select>
                    <input
                      type="color"
                      className="h-[var(--pos-control-h)] w-10 shrink-0 cursor-pointer rounded border border-white/10 bg-transparent"
                      value={newCatColor}
                      onChange={(e) => setNewCatColor(e.target.value)}
                      title={t('adminMenu.categoryColor')}
                      disabled={busy}
                    />
                    <IconButton
                      label={t('common.add')}
                      icon={<IconPlus />}
                      variant="primary"
                      disabled={!canAddCategory}
                      onClick={() => void addCategory()}
                    />
                  </div>
                  {newCatName === OTHER_CATEGORY ? (
                    <Field
                      label={t('adminMenu.categoryName')}
                      error={
                        newCatCustomName.trim() && newCatNameTaken
                          ? t('adminMenu.nameTaken')
                          : undefined
                      }
                    >
                      <Input
                        placeholder={t('adminMenu.categoryNamePlaceholder')}
                        value={newCatCustomName}
                        onChange={(e) => {
                          const next = e.target.value;
                          setNewCatCustomName(next);
                          setNewCatKdsStation(
                            guessDefaultKdsStation(next) ?? '',
                          );
                        }}
                        disabled={busy}
                      />
                    </Field>
                  ) : null}
                  {newCatName ? (
                    <Field label={t('adminMenu.kdsDisplay')}>
                      <KdsStationSelect
                        value={newCatKdsStation}
                        onChange={setNewCatKdsStation}
                        disabled={busy}
                      />
                    </Field>
                  ) : null}
                </>
              ) : (
                <div className="flex items-end gap-2">
                  <Field
                    className="min-w-0 flex-1"
                    label={t('adminMenu.categoryName')}
                    error={
                      newCatCustomName.trim() && newCatNameTaken
                        ? t('adminMenu.nameTaken')
                        : undefined
                    }
                  >
                    <Input
                      autoFocus
                      placeholder={t('adminMenu.categoryNamePlaceholder')}
                      value={newCatCustomName}
                      onChange={(e) => setNewCatCustomName(e.target.value)}
                      disabled={busy}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && canAddCategory) {
                          e.preventDefault();
                          void addCategory();
                        }
                      }}
                    />
                  </Field>
                  <input
                    type="color"
                    className="mb-0 h-[var(--pos-control-h)] w-10 shrink-0 cursor-pointer rounded border border-white/10 bg-transparent"
                    value={newCatColor}
                    onChange={(e) => setNewCatColor(e.target.value)}
                    title={t('adminMenu.categoryColor')}
                    disabled={busy}
                  />
                  <IconButton
                    label={t('common.add')}
                    icon={<IconPlus />}
                    variant="primary"
                    disabled={!canAddCategory}
                    onClick={() => void addCategory()}
                  />
                </div>
              )}
              <Field
                label={t('adminMenu.categoryIcon')}
                hint={t('adminMenu.categoryIconHint')}
              >
                <CategoryIconPicker
                  value={newCatIcon}
                  disabled={busy}
                  onChange={(next) => {
                    setNewCatIconTouched(true);
                    setNewCatIcon(next);
                  }}
                />
              </Field>
            </div>
          ) : null}

          <div className="min-h-0 flex-1 overflow-auto p-1.5">
            {cats.length === 0 ? (
              <EmptyState
                compact
                title={t('adminMenu.noCategories')}
                description={t(
                  hasTables
                    ? 'adminMenu.noCategoriesHint'
                    : 'adminMenu.noCategoriesHintStore',
                )}
                action={
                  showAddCategory ? undefined : (
                    <Button
                      size="sm"
                      onClick={() => setShowAddCategory(true)}
                      disabled={busy}
                    >
                      {t('adminMenu.addCategory')}
                    </Button>
                  )
                }
              />
            ) : (
              <div className="space-y-0.5">
                {cats.map((c) => (
                  <div
                    key={c.id}
                    className={cn(
                      'pos-side-link w-full',
                      selectedId === c.id
                        ? 'pos-side-link--active'
                        : 'pos-side-link--idle',
                    )}
                  >
                    <button
                      type="button"
                      className="flex min-w-0 flex-1 items-center gap-2 text-left"
                      onClick={() => {
                        setSelectedId(c.id);
                        setMobileDetailOpen(true);
                        setItemQuery('');
                      }}
                    >
                      <span
                        className="inline-flex size-7 shrink-0 items-center justify-center rounded-md text-white"
                        style={{ backgroundColor: c.color || '#374151' }}
                      >
                        <CategoryGlyph
                          id={resolveCategoryIcon(c.icon, c.name)}
                          className="size-4"
                        />
                      </span>
                      <span className="min-w-0 truncate">{c.name}</span>
                      {hasTables && c.kdsStation ? (
                        <Badge className="shrink-0 text-2xs">
                          {kdsLinkLabel(t, c.kdsStation)}
                        </Badge>
                      ) : null}
                    </button>
                    <span className="shrink-0 text-2xs tabular-nums text-gray-500">
                      {c.items?.length || 0}
                    </span>
                    <KebabMenu
                      label={t('common.moreActions')}
                      disabled={busy}
                      items={[
                        {
                          label: t('common.edit'),
                          onSelect: () => {
                            setSelectedId(c.id);
                            setMobileDetailOpen(true);
                            setItemQuery('');
                            setEditCategoryId(c.id);
                          },
                          disabled: busy,
                        },
                        {
                          label: t('common.delete'),
                          danger: true,
                          disabled: busy,
                          onSelect: () =>
                            void withSaving('delete-category', async () => {
                              const ok = await confirm({
                                title: t('adminMenu.deleteCategoryConfirm', {
                                  name: c.name,
                                }),
                                destructive: true,
                              });
                              if (!ok) return;
                              await window.api.menu.deleteCategory(c.id);
                              await reload();
                            }),
                        },
                      ]}
                    />
                  </div>
                ))}
              </div>
            )}
          </div>
        </aside>

        <section
          className={cn(
            'admin-panel min-h-0 min-w-0 flex-1 flex-col overflow-hidden md:flex',
            mobileDetailOpen ? 'flex' : 'hidden',
          )}
        >
          <div className="flex flex-wrap items-center gap-2 border-b border-white/7 px-3 py-2.5 sm:px-4 md:grid md:grid-cols-[minmax(max-content,1fr)_minmax(12rem,28rem)_minmax(max-content,1fr)] md:items-center md:gap-3">
            <div className="flex min-w-0 items-center gap-2">
              <IconButton
                className="md:hidden"
                label={t('common.back')}
                icon={<IconChevronLeft />}
                onClick={() => setMobileDetailOpen(false)}
              />
              <div className="min-w-0">
                <div className="truncate text-ui font-semibold text-gray-100">
                  {selected
                    ? selected.name
                    : t(
                        hasTables
                          ? 'adminMenu.menuEditor'
                          : 'adminMenu.catalogEditor',
                      )}
                </div>
                {searchActive ? (
                  <div className="text-2xs text-gray-500">
                    {t('adminMenu.searchCount', { count: searchGroups.total })}
                  </div>
                ) : selected ? (
                  <div className="text-2xs text-gray-500">
                    {t('adminMenu.itemCount', {
                      count: selected.items?.length || 0,
                    })}
                  </div>
                ) : null}
              </div>
            </div>
            {cats.length > 0 ? (
              <SearchInput
                value={itemQuery}
                onValueChange={setItemQuery}
                placeholder={t('adminMenu.searchPlaceholder')}
                aria-label={t('adminMenu.searchPlaceholder')}
                autoComplete="off"
                autoCorrect="off"
                spellCheck={false}
                className="w-full min-w-[12rem] flex-1 md:w-auto"
                onKeyDown={(e) => {
                  if (e.key === 'Escape' && itemQuery) {
                    e.preventDefault();
                    setItemQuery('');
                  }
                }}
              />
            ) : (
              <div className="hidden md:block" />
            )}
            <div className="ml-auto flex shrink-0 items-center justify-end gap-2 md:ml-0">
              {saving ? (
                <span className="text-2xs text-gray-500">
                  {t('common.saving')}
                </span>
              ) : null}
              {selected ? (
                <Button
                  size="sm"
                  icon={<IconPlus />}
                  disabled={busy}
                  onClick={() => setShowAddItem(true)}
                >
                  {t('adminMenu.addItem')}
                </Button>
              ) : null}
            </div>
          </div>

          <div className="min-h-0 flex-1 overflow-auto">
            {err ? (
              <div className="m-3 rounded-lg border border-danger-line bg-danger-soft px-3 py-2 text-ui text-danger">
                {err}
              </div>
            ) : null}
            {billingPaused ? (
              <div className="m-3 rounded-lg border border-warning-line bg-warning-soft px-3 py-2 text-ui text-warning">
                {t('adminMenu.billingPaused')}
              </div>
            ) : null}
            {vatUnsetCount > 0 ? (
              <div
                role="status"
                className="pos-alert m-3 !border-warning-line !bg-warning-soft text-ui"
              >
                {t('adminMenu.vatUnsetNotice', {
                  count: vatUnsetCount,
                  pct: defaultVatPct,
                })}
              </div>
            ) : null}

            {!selected && !searchActive ? (
              <EmptyState
                title={t(
                  hasTables
                    ? 'adminMenu.menuEditor'
                    : 'adminMenu.catalogEditor',
                )}
                description={t('adminMenu.selectCategoryHint')}
              />
            ) : searchActive && searchGroups.total === 0 ? (
              <EmptyState
                title={t('adminMenu.searchEmpty')}
                description={t('adminMenu.searchEmptyHint')}
              />
            ) : searchActive ? (
              <div>
                {searchGroups.current.length > 0 ? (
                  <div className="divide-y divide-white/6">
                    {searchGroups.current.map(({ item, category }) =>
                      renderMenuItem(item, category, false),
                    )}
                  </div>
                ) : null}
                {searchGroups.other.length > 0 ? (
                  <>
                    <div className="pos-section-label px-4 pb-1 pt-3">
                      {t('adminMenu.searchOtherCategories')}
                    </div>
                    <div className="divide-y divide-white/6">
                      {searchGroups.other.map(({ item, category }) =>
                        renderMenuItem(item, category, true),
                      )}
                    </div>
                  </>
                ) : null}
              </div>
            ) : selected && selected.items.length === 0 ? (
              <EmptyState
                title={t('adminMenu.noItems')}
                description={t(
                  hasTables
                    ? 'adminMenu.noItemsHint'
                    : 'adminMenu.noItemsHintStore',
                )}
                action={
                  <Button
                    size="sm"
                    icon={<IconPlus />}
                    disabled={busy}
                    onClick={() => setShowAddItem(true)}
                  >
                    {t('adminMenu.addItem')}
                  </Button>
                }
              />
            ) : selected ? (
              <div className="divide-y divide-white/6">
                {selected.items.map((it) =>
                  renderMenuItem(it, selected, false),
                )}
              </div>
            ) : null}
          </div>
        </section>
      </div>

      {editCategory && (
        <Modal
          title={t('adminMenu.editCategory', { name: editCategory.name })}
          onClose={() => setEditCategoryId(null)}
        >
          <CategoryEditor
            category={editCategory}
            allCategories={cats}
            disabled={busy}
            showDelete={false}
            onSave={(patch) =>
              withSaving('update-category', async () => {
                await window.api.menu.updateCategory({
                  id: editCategory.id,
                  ...patch,
                } as any);
                await reload();
                setEditCategoryId(null);
              })
            }
            onDelete={async () => {}}
          />
        </Modal>
      )}

      {showAddItem && selected && (
        <Modal
          title={t('adminMenu.addItemTo', { name: selected.name })}
          subtitle={t(
            hasTables ? 'adminMenu.addItemHint' : 'adminMenu.addItemHintStore',
          )}
          onClose={() => setShowAddItem(false)}
        >
          <AddItemForm
            disabled={busy}
            onAdd={(data) =>
              withSaving('create-item', async () => {
                await window.api.menu.createItem({
                  categoryId: selected.id,
                  ...data,
                  active: true,
                } as any);
                await reload();
                setShowAddItem(false);
              })
            }
          />
        </Modal>
      )}

      {showImport && (
        <MenuImportModal
          categories={cats}
          disabled={billingPaused}
          showBarcode={!hasTables}
          onClose={() => setShowImport(false)}
          onImported={reload}
        />
      )}
    </>
  );
}
