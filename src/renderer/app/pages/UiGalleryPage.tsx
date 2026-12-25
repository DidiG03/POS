/**
 * Developer-only gallery of the UI kit (L2 of the UI review), at #/ui in
 * dev builds. Every part in light and dark, English and Albanian, at the
 * width of the window, so a visual change can be checked in one place
 * before it reaches a till. Labels here are for developers and are not
 * translated; the parts themselves are.
 */
import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import {
  KDS_AGE_LOOK,
  LIGHT_LOOK,
  TABLE_LOOK,
  toneFill,
  toneText,
  type StatusLook,
  type StatusTone,
} from '@shared/statusLook';
import { applyPosUiTheme, usePosUiTheme } from '../../theme';
import { ensureLocaleResources } from '../../i18n/config';
import {
  Badge,
  Button,
  Card,
  Chip,
  ConfirmDialog,
  EmptyState,
  Field,
  IconButton,
  Input,
  ListRow,
  Modal,
  NumPad,
  PinPad,
  SearchInput,
  Segmented,
  Sheet,
  Skeleton,
  Switch,
  Tabs,
  Tooltip,
} from '../../components/ui';
import { IconAlert, IconClose, IconTicket } from '../../components/icons';

const TONES: StatusTone[] = [
  'success',
  'warning',
  'danger',
  'info',
  'notice',
  'neutral',
];
const SIZES = [
  '2xs',
  'xs',
  'ui',
  'sm',
  'md',
  'base',
  'lg',
  'xl',
  'display',
] as const;
const SIZE_CLASS: Record<(typeof SIZES)[number], string> = {
  '2xs': 'text-2xs',
  xs: 'text-xs',
  ui: 'text-ui',
  sm: 'text-sm',
  md: 'text-md',
  base: 'text-base',
  lg: 'text-lg',
  xl: 'text-xl',
  display: 'text-display',
};

function Section({ name, children }: { name: string; children: ReactNode }) {
  return (
    <section className="space-y-3">
      <h2 className="text-xs font-semibold uppercase tracking-wide text-[color:var(--pos-fg-muted)]">
        {name}
      </h2>
      <Card className="space-y-3 p-4">{children}</Card>
    </section>
  );
}

function LookRow({ name, look }: { name: string; look: StatusLook }) {
  const { t } = useTranslation();
  return (
    <div className="flex items-center gap-3">
      <span
        className={`inline-flex size-9 items-center justify-center rounded-full ${toneFill(look.tone)}`}
      >
        {look.icon}
      </span>
      <span className={`w-28 text-ui ${toneText(look.tone)}`}>
        {t(look.labelKey)}
      </span>
      <code className="text-2xs text-[color:var(--pos-fg-muted)]">
        {name} · {look.tone}
      </code>
    </div>
  );
}

export default function UiGalleryPage() {
  const { t, i18n } = useTranslation();
  const theme = usePosUiTheme();
  const [tab, setTab] = useState<'one' | 'two' | 'three'>('one');
  const [seg, setSeg] = useState<'a' | 'b'>('a');
  const [chips, setChips] = useState<string[]>(['a']);
  const [pin, setPin] = useState('');
  const [num, setNum] = useState('');
  const [modal, setModal] = useState(false);
  const [sheet, setSheet] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [on, setOn] = useState(true);

  const setLang = async (lng: 'en' | 'sq') => {
    await ensureLocaleResources(lng);
    await i18n.changeLanguage(lng);
  };

  return (
    <div className="h-full overflow-y-auto bg-[var(--pos-canvas)] p-4 text-[color:var(--pos-fg)]">
      <div className="mx-auto max-w-4xl space-y-6 pb-16">
        <header className="flex flex-wrap items-center gap-3">
          <h1 className="mr-auto text-lg font-semibold">UI kit</h1>
          <Segmented
            ariaLabel="Theme"
            value={theme}
            onChange={(v) => applyPosUiTheme(v)}
            options={[
              { value: 'dark', label: 'Dark' },
              { value: 'light', label: 'Light' },
            ]}
          />
          <Segmented
            ariaLabel="Language"
            value={i18n.language === 'sq' ? 'sq' : 'en'}
            onChange={(v) => void setLang(v)}
            options={[
              { value: 'sq', label: 'SQ' },
              { value: 'en', label: 'EN' },
            ]}
          />
        </header>

        <Section name="Type scale">
          {SIZES.map((s) => (
            <div key={s} className="flex items-baseline gap-4">
              <code className="w-16 text-2xs text-[color:var(--pos-fg-muted)]">
                {s}
              </code>
              <span className={SIZE_CLASS[s]}>{t('order.ticket')} 1,250 L</span>
            </div>
          ))}
        </Section>

        <Section name="Status tones">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            {TONES.map((tone) => (
              <div key={tone} className="space-y-1.5">
                <div
                  className={`rounded-md px-3 py-2 text-ui ${toneFill(tone)}`}
                >
                  {tone}
                </div>
                <div className={`text-ui ${toneText(tone)}`}>{tone}</div>
                <Chip tone={tone}>{tone}</Chip>
              </div>
            ))}
          </div>
        </Section>

        <Section name="Floor, kitchen and status lights">
          <div className="grid gap-4 sm:grid-cols-3">
            <div className="space-y-2">
              {Object.entries(TABLE_LOOK).map(([k, v]) => (
                <LookRow key={k} name={k} look={v} />
              ))}
            </div>
            <div className="space-y-2">
              {Object.entries(KDS_AGE_LOOK).map(([k, v]) => (
                <LookRow key={k} name={k} look={v} />
              ))}
            </div>
            <div className="space-y-2">
              {Object.entries(LIGHT_LOOK).map(([k, v]) => (
                <LookRow key={k} name={k} look={v} />
              ))}
            </div>
          </div>
        </Section>

        <Section name="Buttons">
          <div className="flex flex-wrap gap-2">
            <Button variant="primary">{t('order.sendOrder')}</Button>
            <Button>{t('common.cancel')}</Button>
            <Button variant="ghost">{t('common.close')}</Button>
            <Button variant="danger">{t('order.voidConfirm')}</Button>
            <Button variant="primary" loading>
              {t('order.sendOrder')}
            </Button>
            <IconButton label={t('common.close')} icon={<IconClose />} />
          </div>
        </Section>

        <Section name="Badges, chips, tabs">
          <div className="flex flex-wrap gap-2">
            <Badge tone="accent">accent</Badge>
            <Badge tone="warn">warn</Badge>
            <Badge tone="danger">danger</Badge>
            <Badge tone="info">info</Badge>
          </div>
          <div className="flex flex-wrap gap-2">
            {['a', 'b', 'c'].map((c) => (
              <Chip
                key={c}
                selected={chips.includes(c)}
                onClick={() =>
                  setChips((cur) =>
                    cur.includes(c) ? cur.filter((x) => x !== c) : [...cur, c],
                  )
                }
              >
                {t(
                  `tables.state.${c === 'a' ? 'seated' : c === 'b' ? 'ordered' : 'billRequested'}`,
                )}
              </Chip>
            ))}
          </div>
          <Tabs
            ariaLabel="Tabs"
            value={tab}
            onChange={setTab}
            items={[
              { value: 'one', label: t('userTickets.status.PAID'), count: 12 },
              { value: 'two', label: t('userTickets.status.ACTIVE'), count: 3 },
              { value: 'three', label: t('userTickets.status.VOIDED') },
            ]}
          />
          <Segmented
            ariaLabel="Segmented"
            value={seg}
            onChange={setSeg}
            options={[
              { value: 'a', label: t('userTickets.grid') },
              { value: 'b', label: t('userTickets.list') },
            ]}
          />
        </Section>

        <Section name="Fields">
          <Field label={t('adminOverview.fullName')}>
            <Input placeholder={t('adminOverview.fullName')} />
          </Field>
          <SearchInput
            value=""
            onValueChange={() => undefined}
            placeholder={t('order.searchMenuPlain')}
          />
          <Switch
            checked={on}
            onChange={setOn}
            label={t('userTickets.disabled')}
          />
        </Section>

        <Section name="Lists and states">
          <ListRow
            leading={<span className="pos-avatar">D</span>}
            title="DidiG03"
            subtitle={t('userTickets.status.ACTIVE')}
            trailing="1,250 L"
            onClick={() => undefined}
          />
          <ListRow title={t('userTickets.total')} trailing="900 L" />
          <EmptyState
            icon={<IconTicket />}
            title={t('userTickets.noTicketsMatch')}
            description={t('userTickets.tryAnother')}
          />
          <div className="space-y-2">
            <Skeleton className="h-6 w-1/2" />
            <Skeleton className="h-20" />
          </div>
          <Tooltip content={t('userTickets.transferredTooltip')}>
            <Button icon={<IconAlert />}>
              {t('userTickets.status.TRANSFERRED_OUT')}
            </Button>
          </Tooltip>
        </Section>

        <Section name="Pads">
          <div className="grid gap-6 sm:grid-cols-2">
            <div className="space-y-2">
              <code className="text-xs">{pin.replace(/./g, '•') || '—'}</code>
              <PinPad
                onDigit={(d) => setPin((p) => (p + d).slice(0, 6))}
                onBackspace={() => setPin((p) => p.slice(0, -1))}
                onSubmit={() => setPin('')}
              />
            </div>
            <div className="space-y-2">
              <code className="text-xs">{num || '0'}</code>
              <NumPad value={num} onChange={setNum} decimals={3} />
            </div>
          </div>
        </Section>

        <Section name="Overlays">
          <div className="flex flex-wrap gap-2">
            <Button onClick={() => setModal(true)}>Modal</Button>
            <Button onClick={() => setSheet(true)}>Sheet</Button>
            <Button onClick={() => setConfirmOpen(true)}>ConfirmDialog</Button>
          </div>
        </Section>
      </div>

      <Modal
        open={modal}
        onClose={() => setModal(false)}
        title={t('order.transferTitle')}
      >
        <p className="text-ui">{t('userTickets.transferredTooltip')}</p>
      </Modal>
      <Sheet
        open={sheet}
        onClose={() => setSheet(false)}
        title={t('order.voidTitle')}
      >
        <p className="text-ui">{t('userTickets.tryAnother')}</p>
      </Sheet>
      <ConfirmDialog
        open={confirmOpen}
        title={t('zReport.title')}
        body={t('zReport.confirm')}
        destructive
        confirmLabel={t('common.confirm')}
        cancelLabel={t('common.cancel')}
        onConfirm={() => setConfirmOpen(false)}
        onCancel={() => setConfirmOpen(false)}
      />
    </div>
  );
}
