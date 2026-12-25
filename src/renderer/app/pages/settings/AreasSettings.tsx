import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from '../../../stores/toasts';
import FloorCanvas from '../../components/FloorCanvas';
import {
  KebabMenu,
  SettingsCard,
  SettingsHeader,
} from '../../components/SettingsChrome';
import { Button, IconButton } from '../../../components/ui/Button';
import { Input } from '../../../components/ui/Field';
import { ConfirmDialog } from '../../../components/ui/Modal';
import { EmptyState } from '../../../components/ui/Surface';
import { IconPlus } from '../../../components/icons';
import { useSessionStore } from '../../../stores/session';
import { useAdminSessionStore } from '../../../stores/adminSession';
import {
  trapDialogTab,
  useDialogFocus,
  useDialogKeys,
} from '../../../components/ui/Modal';
import { errorMessage } from '../../../utils/errorMessage';

export function namedTableAreas(
  rows: { name: string; count: number }[],
): { name: string; count: number }[] {
  return rows
    .map((x) => ({ ...x, name: String(x.name || '').trim() }))
    .filter((x) => x.name);
}

export function AreasSettings() {
  const { t } = useTranslation();
  const [areas, setAreas] = useState<{ name: string; count: number }[]>([]);
  const [editingArea, setEditingArea] = useState<string | null>(null);
  const [removeIdx, setRemoveIdx] = useState<number | null>(null);
  const addArea = () => setAreas((arr) => [...arr, { name: '', count: 8 }]);
  const lastSavedRef = useRef('');
  // Saving sends the whole list; before it is loaded that is only the rows
  // added on screen, and every other area would be deleted.
  const areasLoadedRef = useRef(false);

  const persistAreas = useCallback(
    async (rows: { name: string; count: number }[]) => {
      if (!areasLoadedRef.current) {
        toast.error(t('settingsAreas.loadFailed'));
        return;
      }
      const named = namedTableAreas(rows);
      const key = JSON.stringify(named);
      if (key === lastSavedRef.current) return;
      lastSavedRef.current = key;
      try {
        await window.api.settings.update({ tableAreas: named });
        toast.success(t('settingsAreas.saved'));
      } catch (e: any) {
        lastSavedRef.current = '';
        toast.error(errorMessage(e, t('settingsAreas.saveFailed')));
      }
    },
    [t],
  );

  useEffect(() => {
    (async () => {
      let s: any;
      try {
        s = await window.api.settings.get();
      } catch {
        toast.error(t('settingsAreas.loadFailed'));
        return;
      }
      const loaded = Array.isArray(s?.tableAreas) ? s.tableAreas : [];
      setAreas(loaded);
      lastSavedRef.current = JSON.stringify(namedTableAreas(loaded));
      areasLoadedRef.current = true;
    })();
  }, []);

  return (
    <div>
      <SettingsHeader
        title={t('settingsAreas.title')}
        description={t('settingsAreas.help')}
        actions={
          <IconButton
            label={t('settingsAreas.addArea')}
            icon={<IconPlus />}
            onClick={addArea}
          />
        }
      />

      <div className="space-y-2">
        {areas.length === 0 ? (
          <SettingsCard>
            <EmptyState
              compact
              title={t('settingsAreas.emptyTitle')}
              description={t('settingsAreas.emptyBody')}
              action={
                <Button variant="primary" onClick={addArea}>
                  <IconPlus />
                  {t('settingsAreas.addArea')}
                </Button>
              }
            />
          </SettingsCard>
        ) : (
          areas.map((a, idx) => (
            <div key={idx} className="flex items-center gap-2 px-0 py-1">
              <Input
                className="flex-1"
                value={a.name}
                autoFocus={!a.name && idx === areas.length - 1}
                onChange={(e) =>
                  setAreas((arr) =>
                    arr.map((x, i) =>
                      i === idx ? { ...x, name: e.target.value } : x,
                    ),
                  )
                }
                onBlur={(e) => {
                  const name = e.target.value;
                  const next = areas.map((x, i) =>
                    i === idx ? { ...x, name } : x,
                  );
                  setAreas(next);
                  if (!String(name).trim()) return;
                  void persistAreas(next);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    (e.target as HTMLInputElement).blur();
                  }
                }}
              />
              <KebabMenu
                label={t('settingsAreas.removeAria', {
                  name: a.name || idx + 1,
                })}
                items={[
                  {
                    label: t('settingsAreas.editLayout'),
                    onSelect: () => {
                      if (!String(a.name || '').trim()) {
                        toast.error(t('settingsAreas.nameFirst'));
                        return;
                      }
                      setEditingArea(a.name.trim());
                    },
                  },
                  {
                    label: t('common.remove'),
                    danger: true,
                    // Removing an area drops its tables from every
                    // device, so ask first.
                    onSelect: () => setRemoveIdx(idx),
                  },
                ]}
              />
            </div>
          ))
        )}
      </div>

      <ConfirmDialog
        open={removeIdx != null && Boolean(areas[removeIdx])}
        title={t('settingsAreas.removeTitle', {
          name: (removeIdx != null && areas[removeIdx]?.name) || '',
        })}
        body={t('settingsAreas.removeBody')}
        confirmLabel={t('common.remove')}
        cancelLabel={t('common.cancel')}
        destructive
        onCancel={() => setRemoveIdx(null)}
        onConfirm={() => {
          const idx = removeIdx;
          setRemoveIdx(null);
          if (idx == null) return;
          const next = areas.filter((_, i) => i !== idx);
          setAreas(next);
          void persistAreas(next);
        }}
      />

      {editingArea && (
        <AreaLayoutEditorModal
          area={editingArea}
          onClose={() => setEditingArea(null)}
        />
      )}
    </div>
  );
}

// Modal that hosts the FloorCanvas in editable mode for a single area.
// The canvas writes to the shared `layout:global:<area>` key on the
// server; every other connected client receives a `layout:changed`
// broadcast and refetches automatically — see `broadcastLayoutChanged`
// in src/main/services/realtime.ts.
export function AreaLayoutEditorModal({
  area,
  onClose,
}: {
  area: string;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  // FloorCanvas needs *some* userId for legacy IPC compatibility but the
  // server now ignores it (the layout is shared). Use the admin's id if
  // available, otherwise the current POS user's, otherwise 0.
  const adminUser = useAdminSessionStore((s) => s.user);
  const posUser = useSessionStore((s) => s.user);
  const userId = Number(adminUser?.id || posUser?.id || 0);
  const [editable, setEditable] = useState(true);
  // Full-page editor, not a Modal, but focus and Escape behave like one.
  const dialogRef = useDialogFocus(true);
  useDialogKeys(true, (e) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
    } else trapDialogTab(e, dialogRef.current);
  });
  return (
    <div
      className="fixed inset-0 z-50 bg-black/70 backdrop-blur-md flex"
      onClick={onClose}
    >
      {/* Full-page editor so the design surface fills the screen and
          matches the dimensions/aspect of the waiter floor view. */}
      <div
        ref={dialogRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label={t('settingsAreas.layoutTitle', { area })}
        className="bg-gray-800 w-full h-full flex flex-col outline-none"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-4 py-3 border-b border-gray-700 flex items-center gap-3 shrink-0">
          <div className="text-base font-semibold flex-1 truncate">
            {t('settingsAreas.layoutTitle', { area })}
          </div>
          <button type="button" className="pos-btn" onClick={onClose}>
            {t('settingsAreas.done')}
          </button>
        </div>
        <div className="flex-1 min-h-0 flex flex-col p-3 sm:p-4">
          <FloorCanvas
            userId={userId}
            area={area}
            editable={editable}
            onEditableChange={setEditable}
            fillAvailableHeight
          />
        </div>
        <div className="px-4 py-2 border-t border-gray-700 text-xs opacity-70 shrink-0">
          {t('settingsAreas.layoutHint')}
        </div>
      </div>
    </div>
  );
}
