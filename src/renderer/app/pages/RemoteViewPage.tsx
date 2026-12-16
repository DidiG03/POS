/**
 * Remote view: what is happening at the venue, from anywhere.
 *
 * Works without the till: reads the encrypted snapshot the till pushes to
 * the relay (`utils/remoteViewClient.ts`) and decrypts it on this device.
 * Read-only. Pairing happens on the venue Wi-Fi (Admin → Remote view).
 */
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { formatMoney } from '@shared/paymentDisplay';
import {
  minutesSince,
  type RemotePairing,
  type RemoteSnapshot,
  type RemoteStatusEnvelope,
} from '@shared/remoteView';
import { DocumentMeta } from '../../components/DocumentMeta';
import {
  Badge,
  Button,
  Card,
  CardHeader,
  EmptyState,
  PageHeader,
  Stat,
  StatusDot,
  type Tone,
} from '../../components/ui';
import {
  RemoteViewError,
  connectRemoteLive,
  formatShortDateTime,
  fetchRemoteSnapshot,
  forgetPairing,
  readPairings,
} from '../../utils/remoteViewClient';

type Conn = 'connecting' | 'live' | 'offline';

function useNow(ms: number): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(id);
  }, [ms]);
  return now;
}

function timeOnly(iso: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

export default function RemoteViewPage() {
  const { t } = useTranslation();
  const [pairings, setPairings] = useState<RemotePairing[]>(() =>
    readPairings(),
  );
  const [venueId, setVenueId] = useState<string | null>(
    () => pairings[0]?.venueId ?? null,
  );
  const pairing = useMemo(
    () => pairings.find((p) => p.venueId === venueId) ?? null,
    [pairings, venueId],
  );
  const [snapshot, setSnapshot] = useState<RemoteSnapshot | null>(null);
  const [status, setStatus] = useState<RemoteStatusEnvelope | null>(null);
  const [conn, setConn] = useState<Conn>('connecting');
  const [revoked, setRevoked] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const now = useNow(30_000);

  useEffect(() => {
    if (!pairing) return;
    let cancelled = false;
    setSnapshot(null);
    setStatus(null);
    setRevoked(false);
    setError(null);
    fetchRemoteSnapshot(pairing)
      .then((r) => {
        if (cancelled) return;
        setStatus(r.status);
        if (r.snapshot) setSnapshot(r.snapshot);
      })
      .catch((e) => {
        if (cancelled) return;
        if (e instanceof RemoteViewError && e.kind === 'revoked') {
          setRevoked(true);
        } else {
          setError(String(e?.message || e));
        }
      });
    const stop = connectRemoteLive(pairing, {
      onSnapshot: (s) => !cancelled && setSnapshot(s),
      onStatus: (s) => !cancelled && setStatus(s),
      onConnection: (c) => !cancelled && setConn(c),
      onRevoked: () => !cancelled && setRevoked(true),
    });
    return () => {
      cancelled = true;
      stop();
    };
  }, [pairing]);

  const back = () => {
    window.location.hash = '#/admin';
    window.location.reload();
  };

  if (!pairing) {
    return (
      <Shell title={t('remoteView.title')}>
        <EmptyState
          title={t('remoteView.notPairedTitle')}
          description={t('remoteView.notPairedHelp')}
          action={
            <Button variant="primary" onClick={back}>
              {t('remoteView.backToTill')}
            </Button>
          }
        />
      </Shell>
    );
  }

  const tillOnline = status?.tillOnline ?? false;
  const seenMin = minutesSince(status?.lastSeenAt ?? null, now);
  const money = (n: number) => formatMoney(n, snapshot?.currency || 'EUR');
  const venueName =
    snapshot?.venueName || pairing.venueName || t('remoteView.title');

  const statusBadge: { tone: Tone; text: string } = !status
    ? { tone: 'neutral', text: t('remoteView.connecting') }
    : tillOnline
      ? {
          tone: 'accent',
          text:
            seenMin < 1
              ? t('remoteView.updatedNow')
              : t('remoteView.updatedAgo', { count: seenMin }),
        }
      : {
          tone: 'danger',
          text: status.lastSeenAt
            ? t('remoteView.tillOfflineSince', {
                time: formatShortDateTime(new Date(status.lastSeenAt)),
              })
            : t('remoteView.tillNeverSeen'),
        };

  return (
    <Shell
      title={venueName}
      actions={
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone={statusBadge.tone} dot>
            {statusBadge.text}
          </Badge>
          {conn !== 'live' ? (
            <Badge tone="warn">{t('remoteView.reconnecting')}</Badge>
          ) : null}
          {pairings.length > 1 ? (
            <select
              className="pos-input text-xs"
              value={pairing.venueId}
              onChange={(e) => setVenueId(e.target.value)}
              aria-label={t('remoteView.venue')}
            >
              {pairings.map((p) => (
                <option key={p.venueId} value={p.venueId}>
                  {p.venueName || p.venueId}
                </option>
              ))}
            </select>
          ) : null}
          <Button size="sm" variant="ghost" onClick={back}>
            {t('remoteView.backToTill')}
          </Button>
        </div>
      }
    >
      {revoked ? (
        <Card className="mb-4">
          <EmptyState
            title={t('remoteView.revokedTitle')}
            description={t('remoteView.revokedHelp')}
            action={
              <Button
                variant="danger-quiet"
                onClick={() => {
                  forgetPairing(pairing.venueId);
                  const left = readPairings();
                  setPairings(left);
                  setVenueId(left[0]?.venueId ?? null);
                }}
              >
                {t('remoteView.forget')}
              </Button>
            }
          />
        </Card>
      ) : null}
      {error && !snapshot ? (
        <Card className="mb-4">
          <EmptyState
            compact
            title={t('remoteView.relayUnreachable')}
            description={error}
          />
        </Card>
      ) : null}

      {!snapshot ? (
        revoked || error ? null : (
          <Card>
            <EmptyState
              title={t('remoteView.waitingTitle')}
              description={t('remoteView.waitingHelp')}
            />
          </Card>
        )
      ) : (
        <div className="flex flex-col gap-4">
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <Card>
              <Stat
                label={t('remoteView.salesToday')}
                value={money(snapshot.sales.gross)}
                hint={
                  snapshot.vatEnabled
                    ? t('remoteView.netVat', {
                        net: money(snapshot.sales.net),
                        vat: money(snapshot.sales.vat),
                      })
                    : undefined
                }
                tone="accent"
              />
            </Card>
            <Card>
              <Stat
                label={t('remoteView.billsSettled')}
                value={String(snapshot.sales.orders)}
              />
            </Card>
            <Card>
              <Stat
                label={t('remoteView.openTables')}
                value={String(snapshot.openTables.length)}
                hint={money(snapshot.openTablesTotal)}
              />
            </Card>
            <Card>
              <Stat
                label={t('remoteView.onShift')}
                value={String(snapshot.staffOnShift.length)}
              />
            </Card>
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            <Card padded={false}>
              <CardHeader title={t('remoteView.openTables')} divided />
              {snapshot.openTables.length === 0 ? (
                <EmptyState compact title={t('remoteView.noOpenTables')} />
              ) : (
                <ul className="divide-y divide-white/5">
                  {snapshot.openTables.map((tb) => (
                    <li
                      key={`${tb.area}|${tb.label}`}
                      className="flex items-center justify-between gap-3 px-4 py-2 text-sm"
                    >
                      <div className="min-w-0">
                        <div className="truncate text-gray-100">
                          {tb.area ? `${tb.area} · ${tb.label}` : tb.label}
                        </div>
                        <div className="truncate text-xs text-gray-500">
                          {[
                            tb.waiter,
                            tb.covers
                              ? t('remoteView.covers', { count: tb.covers })
                              : null,
                            tb.openedAt
                              ? t('remoteView.since', {
                                  time: timeOnly(tb.openedAt),
                                })
                              : null,
                          ]
                            .filter(Boolean)
                            .join(' · ')}
                        </div>
                      </div>
                      <div className="flex shrink-0 items-center gap-2">
                        {tb.billPrinted ? (
                          <Badge tone="info">{t('remoteView.billOut')}</Badge>
                        ) : null}
                        <span className="tabular-nums text-gray-100">
                          {money(tb.total)}
                        </span>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </Card>

            <div className="flex flex-col gap-4">
              <Card padded={false}>
                <CardHeader title={t('remoteView.alerts')} divided />
                {snapshot.alerts.length === 0 ? (
                  <EmptyState compact title={t('remoteView.noAlerts')} />
                ) : (
                  <ul className="divide-y divide-white/5">
                    {snapshot.alerts.map((a) => (
                      <li key={a.id} className="px-4 py-2 text-sm">
                        <div className="flex items-center justify-between gap-3">
                          <span className="text-gray-100">
                            {t(`remoteView.kind.${a.kind}`, {
                              defaultValue: a.kind,
                            })}
                            {a.table
                              ? ` · ${a.area ? `${a.area} ${a.table}` : a.table}`
                              : ''}
                          </span>
                          <span className="shrink-0 tabular-nums text-gray-300">
                            {a.amount != null ? money(a.amount) : ''}
                          </span>
                        </div>
                        <div className="text-xs text-gray-500">
                          {[
                            timeOnly(a.at),
                            a.actor,
                            a.approver
                              ? t('remoteView.approvedBy', {
                                  name: a.approver,
                                })
                              : null,
                            a.reason,
                          ]
                            .filter(Boolean)
                            .join(' · ')}
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </Card>

              <Card padded={false}>
                <CardHeader title={t('remoteView.staff')} divided />
                {snapshot.staffOnShift.length === 0 ? (
                  <EmptyState compact title={t('remoteView.noStaff')} />
                ) : (
                  <ul className="divide-y divide-white/5">
                    {snapshot.staffOnShift.map((s, i) => (
                      <li
                        key={`${s.name}-${i}`}
                        className="flex items-center justify-between px-4 py-2 text-sm"
                      >
                        <span className="text-gray-100">{s.name}</span>
                        <span className="text-xs text-gray-500">
                          {t('remoteView.since', { time: timeOnly(s.since) })}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </Card>

              <Card padded={false}>
                <CardHeader title={t('remoteView.health')} divided />
                {snapshot.health.length === 0 ? (
                  <EmptyState compact title={t('remoteView.allGood')} />
                ) : (
                  <ul className="divide-y divide-white/5">
                    {snapshot.health.map((h, i) => (
                      <li
                        key={`${h.key}-${i}`}
                        className="flex items-start gap-2 px-4 py-2 text-sm"
                      >
                        <StatusDot
                          className="mt-1.5"
                          tone={
                            h.level === 'danger'
                              ? 'danger'
                              : h.level === 'warn'
                                ? 'warn'
                                : 'accent'
                          }
                        />
                        <span className="text-gray-300">{h.message}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </Card>
            </div>
          </div>
          <div className="text-center text-2xs text-gray-500">
            {t('remoteView.footer', {
              time: formatShortDateTime(new Date(snapshot.generatedAt)),
              version: snapshot.tillVersion,
            })}
          </div>
        </div>
      )}
    </Shell>
  );
}

function Shell({
  title,
  actions,
  children,
}: {
  title: string;
  actions?: React.ReactNode;
  children: React.ReactNode;
}) {
  const { t } = useTranslation();
  return (
    <div className="min-h-dvh pos-app text-gray-100 safe-pt safe-pb">
      <DocumentMeta title={t('remoteView.title')} />
      <div className="mx-auto max-w-6xl px-4 py-4">
        <PageHeader
          title={title}
          description={t('remoteView.subtitle')}
          actions={actions}
        />
        <div className="mt-4">{children}</div>
      </div>
    </div>
  );
}
