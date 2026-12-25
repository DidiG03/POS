import { PageSpinner } from '../../../components/PageSpinner';

import {
  kdsTimerUrgencyFromIso,
  kdsTimerUrgencyTextClass,
} from '@shared/kdsTimerUrgency';

import { fmtAgo } from './kdsTickets';
import type { KdsTicketDetailDTO } from '../../../../shared/ipc';
import type { TFunction } from 'i18next';
import type { KdsStation } from '../../../../shared/kdsStations';
import { useNowMs } from '../../../utils/useNowMs';

export type KdsTicketSummaryProps = {
  ticketSummaryLoading: boolean;
  ticketSummary: KdsTicketDetailDTO | null;
  tr: TFunction<'translation', undefined>;
  setTicketSummary: React.Dispatch<
    React.SetStateAction<KdsTicketDetailDTO | null>
  >;
  setTicketSummaryLoading: React.Dispatch<React.SetStateAction<boolean>>;
  station: KdsStation;
};

export function KdsTicketSummary({
  ticketSummaryLoading,
  ticketSummary,
  tr,
  setTicketSummary,
  setTicketSummaryLoading,
  station,
}: KdsTicketSummaryProps) {
  const clockMs = useNowMs(Boolean(ticketSummary));
  return (
    <>
      {(ticketSummaryLoading || ticketSummary) && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
          role="dialog"
          aria-modal="true"
          aria-label={tr('kds.ticketSummary')}
          onClick={() => {
            setTicketSummary(null);
            setTicketSummaryLoading(false);
          }}
        >
          <div
            className="w-full max-w-2xl max-h-[90vh] overflow-y-auto rounded-xl border border-gray-700 bg-gray-900 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            {ticketSummaryLoading && !ticketSummary ? (
              <div className="relative min-h-[240px] overflow-hidden">
                <PageSpinner
                  variant="overlay"
                  message={tr('kds.loadingTicket')}
                />
              </div>
            ) : ticketSummary ? (
              <>
                <div className="sticky top-0 z-10 border-b border-gray-800 bg-gray-900/95 backdrop-blur px-5 py-4">
                  <div className="flex items-start justify-between gap-4">
                    <div>
                      <div className="text-3xl font-bold">
                        {ticketSummary.waiterName ||
                          `${ticketSummary.area} ${ticketSummary.tableLabel}`.trim()}
                      </div>
                      <div className="mt-1 text-sm flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
                        {ticketSummary.waiterName ? (
                          <span className="opacity-80">
                            {ticketSummary.area} {ticketSummary.tableLabel}
                          </span>
                        ) : null}
                        {ticketSummary.firedAt ? (
                          <>
                            {ticketSummary.waiterName ? (
                              <span className="opacity-50" aria-hidden>
                                ·
                              </span>
                            ) : null}
                            {(() => {
                              const urgency = kdsTimerUrgencyFromIso(
                                ticketSummary.firedAt,
                                clockMs,
                              );
                              return (
                                <span
                                  className={`font-mono tabular-nums font-semibold ${
                                    urgency
                                      ? kdsTimerUrgencyTextClass(urgency)
                                      : 'opacity-70'
                                  }`}
                                >
                                  {fmtAgo(ticketSummary.firedAt, clockMs)}
                                </span>
                              );
                            })()}
                          </>
                        ) : null}
                        {ticketSummary.orderNo ? (
                          <>
                            {(ticketSummary.waiterName ||
                              ticketSummary.firedAt) && (
                              <span className="opacity-50" aria-hidden>
                                ·
                              </span>
                            )}
                            <span className="opacity-80">
                              #{ticketSummary.orderNo}
                            </span>
                          </>
                        ) : null}
                      </div>
                    </div>
                    <button
                      type="button"
                      className="rounded-lg bg-gray-800 px-3 py-2 text-sm font-medium hover:bg-gray-700"
                      onClick={() => setTicketSummary(null)}
                    >
                      {tr('common.close')} (Esc)
                    </button>
                  </div>
                  {ticketSummary.note ? (
                    <div className="mt-3 rounded-lg border border-gray-800 bg-gray-950 p-3 text-sm">
                      {ticketSummary.note}
                    </div>
                  ) : null}
                </div>

                <div className="space-y-5 p-5">
                  {ticketSummary.stations.map((section) => {
                    const isCurrentStation =
                      String(section.station).toUpperCase() === station;
                    return (
                      <section
                        key={String(section.station)}
                        className={`rounded-lg border p-4 ${
                          isCurrentStation
                            ? 'border-success-line bg-success-soft'
                            : 'border-gray-800 bg-gray-950/40'
                        }`}
                      >
                        <h3 className="mb-3 text-lg font-semibold">
                          {tr(`kdsSettings.station${section.station}`, {
                            defaultValue: section.label,
                          })}
                          {isCurrentStation ? (
                            <span className="ml-2 text-xs font-normal uppercase tracking-wide text-success">
                              {tr('kds.thisScreen')}
                            </span>
                          ) : null}
                        </h3>
                        <div className="space-y-2">
                          {section.items.map((it, idx) => {
                            const struck = Boolean(it.voided || it.bumped);
                            return (
                              <div
                                key={`${section.station}-${it._idx ?? idx}`}
                                className={`flex items-start justify-between gap-3 text-base ${
                                  struck ? 'opacity-50 line-through' : ''
                                }`}
                              >
                                <div className="font-medium">
                                  <div>{it.name}</div>
                                  {it.note ? (
                                    <div className="mt-0.5 flex items-start gap-1.5 pl-4 font-normal">
                                      <span
                                        className="text-warning font-bold leading-none"
                                        aria-hidden
                                      >
                                        ↳
                                      </span>
                                      <span className="opacity-80">
                                        {it.note}
                                      </span>
                                    </div>
                                  ) : null}
                                </div>
                                <div className="shrink-0 opacity-80 tabular-nums">
                                  {Number(it.qty || 1)}×
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </section>
                    );
                  })}
                  {ticketSummary.stations.length === 0 ? (
                    <div className="text-center opacity-70">
                      {tr('kds.emptyTicket')}
                    </div>
                  ) : null}
                </div>
              </>
            ) : null}
          </div>
        </div>
      )}
    </>
  );
}
