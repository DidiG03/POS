import {
  kdsNoteFlags,
  kdsTimerUrgencyCardAccent,
  kdsTimerUrgencyCardClass,
  kdsTimerUrgencyFromIso,
  kdsTimerUrgencyTextClass,
} from '@shared/kdsTimerUrgency';

import { KDS_DEV_BUMP_MENU } from '../kdsDevBumpMenu';

import { IconCheck, IconFlame } from '../../../components/icons';
import { KdsTicket, fmtAgo, latestCookerBumpedIso } from './kdsTickets';

import type { KdsStation } from '../../../../shared/kdsStations';
import type { TFunction } from 'i18next';
import { useNowMs } from '../../../utils/useNowMs';

export type KdsTicketListProps = {
  visibleTicketIndices: number[];
  tickets: KdsTicket[];
  tab: 'NEW' | 'DONE';
  cooker: boolean;
  ageTh: { warningMinutes: number; lateMinutes: number };
  station: KdsStation;
  openDevBumpMenu: (
    e: React.MouseEvent<Element, globalThis.MouseEvent>,
    ticketIdx: number,
  ) => void;
  selectedIdx: number;
  tr: TFunction<'translation', undefined>;
  selectedItemIdx: number | null;
};

export function KdsTicketList({
  visibleTicketIndices,
  tickets,
  tab,
  cooker,
  ageTh,
  station,
  openDevBumpMenu,
  selectedIdx,
  tr,
  selectedItemIdx,
}: KdsTicketListProps) {
  // Ages tick here, not in KdsPage: a 1s page re-render redrew the whole screen.
  const clockMs = useNowMs(tab === 'NEW' && tickets.length > 0);
  return (
    <>
      {visibleTicketIndices.map((ticketIdx) => {
        const t = tickets[ticketIdx];
        if (!t) return null;
        const timeIso =
          tab === 'NEW'
            ? t.firedAt
            : cooker && tab === 'DONE'
              ? (latestCookerBumpedIso(t) ?? t.firedAt)
              : t.bumpedAt
                ? t.bumpedAt
                : null;
        const timeLabel = timeIso ? fmtAgo(timeIso, clockMs) : '';
        const timerUrgency =
          tab === 'NEW' && t.firedAt
            ? kdsTimerUrgencyFromIso(t.firedAt, clockMs, ageTh)
            : null;
        const flags = kdsNoteFlags(t.note);

        return (
          <div
            key={`${station}-${tab}-${t.ticketId}`}
            data-kds-ticket-idx={ticketIdx}
            onContextMenu={
              KDS_DEV_BUMP_MENU && tab === 'NEW'
                ? (e) => openDevBumpMenu(e, ticketIdx)
                : undefined
            }
            title={
              KDS_DEV_BUMP_MENU && tab === 'NEW'
                ? 'Right-click to bump (dev)'
                : undefined
            }
            data-age={timerUrgency ?? undefined}
            className={`relative mb-3 bg-gray-900 border rounded p-3 transition-shadow [content-visibility:auto] [contain-intrinsic-size:auto_240px] ${
              timerUrgency
                ? `${kdsTimerUrgencyCardAccent(timerUrgency)} ${kdsTimerUrgencyCardClass(timerUrgency)}`
                : ''
            } ${
              ticketIdx === selectedIdx
                ? 'border-success ring-2 ring-success/60'
                : 'border-gray-800'
            }`}
            style={{ breakInside: 'auto' }}
          >
            {tab === 'NEW' && ticketIdx < 5 ? (
              <div
                className="absolute top-2 right-2 text-2xs font-semibold opacity-40 tabular-nums"
                aria-hidden
              >
                {ticketIdx + 2}
              </div>
            ) : null}
            <div
              className="mb-2"
              data-kds-ticket-head
              style={{ breakInside: 'avoid' }}
            >
              <div className="text-3xl font-bold leading-tight">
                {t.waiterName || `${t.area} ${t.tableLabel}`.trim()}
              </div>
              {t.waiterName || timeLabel ? (
                <div className="text-base mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
                  {t.waiterName ? (
                    <span className="opacity-80">
                      {t.area} {t.tableLabel}
                    </span>
                  ) : null}
                  {t.waiterName && timeLabel ? (
                    <span className="opacity-50" aria-hidden>
                      ·
                    </span>
                  ) : null}
                  {timeLabel ? (
                    <span
                      className={`font-mono tabular-nums font-semibold ${
                        timerUrgency
                          ? kdsTimerUrgencyTextClass(timerUrgency)
                          : 'opacity-70'
                      }`}
                      title={
                        tab === 'NEW' && timerUrgency
                          ? tr('kds.firedAgo', { time: timeLabel })
                          : undefined
                      }
                    >
                      {timeLabel}
                    </span>
                  ) : null}
                </div>
              ) : null}
            </div>

            {timerUrgency && timerUrgency !== 'fresh' ? (
              <div className="mb-1 text-xs font-bold uppercase tracking-wide">
                {timerUrgency === 'late' ? '■ ' : '▲ '}
                {timerUrgency === 'late'
                  ? tr('kds.age.late')
                  : tr('kds.age.warning')}
              </div>
            ) : null}
            {flags.rush || flags.allergy ? (
              <div className="mb-2 flex flex-wrap gap-1.5" data-kds-flags>
                {flags.rush ? (
                  <span className="rounded bg-danger-strong px-2 py-0.5 text-sm font-black uppercase text-white">
                    ⚡ {tr('kds.flag.rush')}
                  </span>
                ) : null}
                {flags.allergy ? (
                  <span className="rounded bg-warning px-2 py-0.5 text-sm font-black uppercase text-black">
                    ⚠ {tr('kds.flag.allergy')}
                  </span>
                ) : null}
              </div>
            ) : null}
            {t.note && (
              <div
                className={`mb-2 rounded border p-2 text-base leading-snug ${
                  flags.allergy || flags.rush
                    ? 'border-warning bg-warning-soft font-semibold'
                    : 'border-gray-800 bg-gray-950 font-light'
                }`}
                data-kds-ticket-note
                style={{ breakInside: 'avoid' }}
              >
                {t.note}
              </div>
            )}

            <div className="space-y-1">
              {t.items.map((it, idx) => {
                // Main Done = picked up (struck). Cooker Done = cooked &
                // waiting on expo — keep lines readable, not struck.
                const struck = Boolean(
                  it.voided || it.bumped || (tab === 'DONE' && !cooker),
                );
                // Two-stage main screen: a line the cook hasn't
                // finished is locked (greyed, not selectable); once
                // cooked it's "ready" (green) for the final bump.
                const locked = Boolean(it.locked) && tab === 'NEW' && !struck;
                const ready = Boolean(it.ready) && tab === 'NEW' && !struck;
                const cookedWaiting =
                  cooker &&
                  tab === 'DONE' &&
                  Boolean(it.cookerBumped) &&
                  !it.bumped &&
                  !it.voided;
                const itemSelected =
                  ticketIdx === selectedIdx &&
                  selectedItemIdx === idx &&
                  !it.voided &&
                  !locked;
                const rowAccent = itemSelected
                  ? 'bg-success-soft ring-1 ring-success/70'
                  : ready || cookedWaiting
                    ? 'bg-success-soft ring-1 ring-success/40'
                    : '';

                return (
                  <div
                    key={idx}
                    data-kds-item-idx={idx}
                    style={{ breakInside: 'avoid' }}
                    className={`flex items-start justify-between gap-2 text-lg leading-snug select-none rounded border border-gray-800 px-2 py-1 ${
                      struck ? 'opacity-50' : ''
                    } ${locked ? 'opacity-45' : ''} ${rowAccent}`}
                  >
                    <div
                      className={`font-semibold ${
                        struck ? 'line-through decoration-2' : ''
                      } ${ready || cookedWaiting ? 'text-success' : ''} ${
                        locked ? 'italic text-gray-400' : ''
                      }`}
                    >
                      <span>
                        {locked ? (
                          <span
                            role="img"
                            aria-label={tr('kds.cooking')}
                            title={tr('kds.cooking')}
                            className="mr-1.5 inline-flex align-[-0.12em] text-warning"
                          >
                            <IconFlame className="h-[0.9em] w-[0.9em]" />
                          </span>
                        ) : null}
                        {ready || cookedWaiting ? (
                          <span
                            role="img"
                            aria-label={tr('kds.ready')}
                            title={tr('kds.ready')}
                            className="mr-1.5 inline-flex align-[-0.15em] text-success"
                          >
                            <IconCheck className="h-[0.95em] w-[0.95em]" />
                          </span>
                        ) : null}
                        {it.name}
                      </span>
                      {it.note ? (
                        <div className="mt-0.5 flex items-start gap-1.5 pl-4 text-base font-light leading-snug">
                          <span
                            className="text-warning font-bold leading-none"
                            aria-hidden
                          >
                            ↳
                          </span>
                          <span className="opacity-80">{it.note}</span>
                        </div>
                      ) : null}
                    </div>
                    <div
                      className={`font-bold tabular-nums shrink-0 ${struck ? 'line-through decoration-2' : ''}`}
                    >
                      {Number(it.qty || 1)}x
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        );
      })}
    </>
  );
}
