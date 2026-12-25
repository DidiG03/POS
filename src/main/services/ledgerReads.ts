/**
 * What the reports read from the ledger: ticket snapshots without their
 * dishes, and sales without their lines.
 *
 * Every Send writes the whole ticket again, so a year of snapshots is most
 * of the ledger. Grouping them into sittings and matching those to sales
 * needs only who, where and when.
 *
 * Long ranges are read a few days at a time, and waiting requests get their
 * turn in between. An encrypted till runs SQLite on its main thread: one
 * query over a month kept the screen and every phone waiting until it was
 * done.
 */
import { prisma } from '@db/client';
import { adapterDateTimeText } from '@db/datetimeText';
import {
  asTicketLogItems,
  ticketLogCreatedAtMs,
  ticketLogInRange,
} from '@shared/ticketLogItems';

const DAY_MS = 86_400_000;

/** How much of a range is read before other work gets its turn. */
const DAYS_PER_PIECE = 7;

/** Inclusive, non-overlapping ms windows covering [from, to]. */
export function fetchWindows(
  from: Date,
  to: Date,
  days = DAYS_PER_PIECE,
): { from: Date; to: Date }[] {
  const out: { from: Date; to: Date }[] = [];
  const end = to.getTime();
  let start = from.getTime();
  if (!(end >= start)) return [{ from, to }];
  while (start <= end) {
    const last = Math.min(end, start + days * DAY_MS - 1);
    out.push({ from: new Date(start), to: new Date(last) });
    start = last + 1;
  }
  return out;
}

/** Let waiting requests run before the next piece of a long report. */
export function letOthersRun(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve));
}

/** Read each piece in turn, letting other work run in between. */
export async function readInTurn<P, T>(
  pieces: P[],
  read: (piece: P) => Promise<T[]>,
): Promise<T[]> {
  const out: T[] = [];
  for (const [i, piece] of pieces.entries()) {
    if (i > 0) await letOthersRun();
    for (const row of await read(piece)) out.push(row);
  }
  return out;
}

/**
 * The rows of a query, each as an array of its columns.
 *
 * SQLite packs them into one JSON text. Handed over value by value, a row
 * cost the encrypted driver and Prisma four times what SQLite spent finding
 * it, all of it on the till's main thread. Sort the result here, not in the
 * query: rows SQLite has to sort inside `json_group_array` come back as
 * strings.
 */
async function readPacked(
  columns: string[],
  from: string,
  args: unknown[],
): Promise<any[][]> {
  const [packed]: Array<{ rows: string }> = await prisma.$queryRawUnsafe(
    `SELECT json_group_array(json_array(${columns.join(', ')})) AS "rows"
     ${from}`,
    ...args,
  );
  return packed ? JSON.parse(packed.rows) : [];
}

const IDS_PER_READ = 400;

/** `readInTurn` over ids, a few hundred per `IN (…)`. */
export function readByIds<T>(
  ids: number[],
  read: (ids: number[]) => Promise<T[]>,
): Promise<T[]> {
  const pieces: number[][] = [];
  for (let i = 0; i < ids.length; i += IDS_PER_READ) {
    pieces.push(ids.slice(i, i + IDS_PER_READ));
  }
  return readInTurn(pieces, read);
}

/**
 * Range that matches both DateTime storages: INTEGER ms (native engine,
 * plain ledger) and adapter TEXT (encrypted ledger). SQLite sorts every
 * INTEGER before every TEXT, so each half only matches its own kind and
 * both still use the column's index.
 */
export function storedDateRangeSql(from: Date, to: Date, column: string) {
  return {
    sql:
      `((${column} >= ? AND ${column} <= ?) OR ` +
      `(${column} >= ? AND ${column} <= ?))`,
    args: [
      from.getTime(),
      to.getTime(),
      adapterDateTimeText(from),
      adapterDateTimeText(to),
    ],
  };
}

type DateSql = { sql: string; params: Array<string | number> };

/** Rows whose stored `column` lies in [lo, hi), both whole UTC days. */
function storedBetween(column: string, lo: number, hi: number): DateSql {
  const day = (ms: number) => new Date(ms).toISOString().slice(0, 10);
  const bounds = [
    [lo, hi],
    [lo / 1000, hi / 1000],
    [day(lo), day(hi)],
    [String(lo), String(hi)],
    [String(lo / 1000), String(hi / 1000)],
  ];
  const c = `"${column}"`;
  return {
    sql: `(${bounds.map(() => `(${c} >= ? AND ${c} < ?)`).join(' OR ')})`,
    params: bounds.flat(),
  };
}

const MAX_PIECES = 120;
const FAR_FUTURE_MS = Date.UTC(9999, 11, 31);

/**
 * Index-friendly SQL for `column` in [startMs, endMs], in pieces of a week.
 *
 * It covers every shape a DateTime has been stored in: INTEGER ms or
 * seconds, ISO / `YYYY-MM-DD hh:mm` TEXT, and digit TEXT. The ends are
 * widened a day so a zone offset or a space-for-T text still lands inside;
 * callers filter exactly in JS with `ticketLogInRange`. The pieces meet but
 * never overlap, so each row is in one of them. A range with an open side is
 * a single piece.
 */
export function dateRangeSupersetSql(
  column: string,
  startMs?: number,
  endMs?: number,
): DateSql[] {
  const day = (ms: number, shift: number) =>
    Math.min(
      FAR_FUTURE_MS,
      Math.max(0, (Math.floor(ms / DAY_MS) + shift) * DAY_MS),
    );
  const lo = startMs == null ? 0 : day(startMs, -1);
  const hi = endMs == null ? FAR_FUTURE_MS : day(endMs, 2);
  const step =
    startMs == null || endMs == null
      ? Infinity
      : Math.max(DAYS_PER_PIECE, Math.ceil((hi - lo) / DAY_MS / MAX_PIECES)) *
        DAY_MS;
  const pieces: DateSql[] = [];
  for (let from = lo; from < hi; from += step) {
    pieces.push(storedBetween(column, from, Math.min(hi, from + step)));
  }
  return pieces;
}

type MsRange = { startMs?: number; endMs?: number };

const isOpen = ({ startMs, endMs }: MsRange): boolean =>
  startMs == null && endMs == null;

/** A stored DateTime read with `CAST(… AS TEXT)`, whatever its shape. */
function storedDate(value: unknown): Date {
  const text = String(value ?? '');
  // CURRENT_TIMESTAMP is UTC and does not say so.
  const utc = /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d(\.\d+)?$/.test(text)
    ? `${text.replace(' ', 'T')}Z`
    : text;
  return new Date(ticketLogCreatedAtMs(utc));
}

/** Rows a list without any date range may load. */
const NEWEST_TICKETS = 8000;
const NEWEST_SALES = 4000;

export type TicketHead = {
  id: number;
  userId: number;
  area: string;
  tableLabel: string;
  note: string | null;
  sessionKey: string | null;
  createdAt: Date;
  /** Only where grouping compares dishes: a row with no usable key. */
  itemsJson: unknown;
  /** Some line on it may be voided (`fullyVoidedTickets` looks closer). */
  hasVoids: boolean;
};

const trimmed = (column: string) =>
  `trim(t."${column}", ' ' || char(9, 10, 13))`;

/** SQL twin of `sessionKeyCanGroup`. */
const KEY_CAN_GROUP = `(${trimmed('sessionKey')} <> '' AND
  (instr(t."sessionKey", char(31)) > 0 OR
   ${trimmed('sessionKey')} <> ${trimmed('area')}))`;

const TICKET_HEAD_COLUMNS = [
  't."id"',
  't."userId"',
  't."area"',
  't."tableLabel"',
  't."note"',
  't."sessionKey"',
  'CAST(t."createdAt" AS TEXT)',
  `CASE WHEN ${KEY_CAN_GROUP} THEN NULL
     ELSE CAST(t."itemsJson" AS TEXT) END`,
  `(instr(t."itemsJson", 'voided":true') > 0 OR
    instr(t."itemsJson", 'voided\\":true') > 0)`,
];

function ticketHead(columns: any[]): TicketHead {
  const [
    id,
    userId,
    area,
    tableLabel,
    note,
    sessionKey,
    createdAt,
    itemsJson,
    hasVoids,
  ] = columns;
  return {
    id,
    userId,
    area: area ?? '',
    tableLabel: tableLabel ?? '',
    note,
    sessionKey,
    createdAt: storedDate(createdAt),
    itemsJson,
    hasVoids: hasVoids === 1,
  };
}

/**
 * Snapshots of [startMs, endMs], oldest first, so that of two saved in the
 * same millisecond the later one counts (`latestRowPerSession`). Without a
 * range, the newest few thousand.
 */
export async function readTicketHeads(range: MsRange): Promise<TicketHead[]> {
  const { startMs, endMs } = range;
  const newest = {
    sql: `t."id" IN (SELECT "id" FROM "TicketLog"
      ORDER BY "id" DESC LIMIT ${NEWEST_TICKETS})`,
    params: [],
  };
  const pieces = isOpen(range)
    ? [newest]
    : dateRangeSupersetSql('createdAt', startMs, endMs);
  const heads = await readInTurn(pieces, async ({ sql, params }) => {
    const rows = await readPacked(
      TICKET_HEAD_COLUMNS,
      `FROM "TicketLog" t WHERE ${sql}`,
      params,
    );
    return rows
      .map(ticketHead)
      .filter((head) => ticketLogInRange(head.createdAt, startMs, endMs));
  });
  return heads.sort((a, b) => a.id - b.id);
}

/** The dishes of these snapshots, by ticket id. */
async function readTicketItems(ids: number[]): Promise<Map<number, any[]>> {
  const rows = await readByIds(
    ids,
    (some): Promise<Array<{ id: number; itemsJson: unknown }>> =>
      prisma.ticketLog.findMany({
        where: { id: { in: some } },
        select: { id: true, itemsJson: true },
      }),
  );
  return new Map(
    rows.map((r) => [Number(r.id), asTicketLogItems(r.itemsJson) as any[]]),
  );
}

/** Of these snapshots, the ones with every line voided. */
export async function fullyVoidedTickets(
  heads: TicketHead[],
): Promise<Set<number>> {
  const items = await readTicketItems(
    heads.filter((h) => h.hasVoids).map((h) => h.id),
  );
  const out = new Set<number>();
  for (const [id, lines] of items) {
    if (lines.length > 0 && lines.every((it) => it?.voided === true)) {
      out.add(id);
    }
  }
  return out;
}

export type SaleHead = {
  id: number;
  status: string;
  userId: number | null;
  area: string;
  tableLabel: string;
  covers: number | null;
  closedAt: Date | null;
  createdAt: Date;
  subtotal: number;
  vatAmount: number;
  serviceChargeAmount: number;
  discountAmount: number;
  total: number;
  /** The payment, with only the flags that duplicates and covers need. */
  payments: Array<{
    method: string;
    fiscalNslf: string | null;
    fiscalNivf: string | null;
    metaJson: Record<string, unknown>;
  }>;
};

const SALE_HEAD_COLUMNS = [
  'o."id"',
  'o."status"',
  'o."userId"',
  'o."area"',
  'o."tableLabel"',
  'o."covers"',
  'CAST(o."closedAt" AS TEXT)',
  'CAST(o."createdAt" AS TEXT)',
  'CAST(o."subtotal" AS REAL)',
  'CAST(o."vatAmount" AS REAL)',
  'CAST(o."serviceChargeAmount" AS REAL)',
  'CAST(o."discountAmount" AS REAL)',
  'CAST(o."total" AS REAL)',
  'p."method"',
  'p."fiscalNslf"',
  'p."fiscalNivf"',
  `CASE WHEN json_valid(p."metaJson") THEN
     json_extract(p."metaJson", '$.kind', '$.reprint', '$.closeTable', '$.splits')
   END`,
];

function saleHead(columns: any[]): SaleHead {
  const [
    id,
    status,
    userId,
    area,
    tableLabel,
    covers,
    closedAt,
    createdAt,
    subtotal,
    vatAmount,
    serviceChargeAmount,
    discountAmount,
    total,
    method,
    fiscalNslf,
    fiscalNivf,
    flags,
  ] = columns;
  const [kind, reprint, closeTable, splits] = flags ?? [];
  return {
    id,
    status: status ?? '',
    userId,
    area: area ?? '',
    tableLabel: tableLabel ?? '',
    covers,
    closedAt: closedAt == null ? null : storedDate(closedAt),
    createdAt: storedDate(createdAt),
    subtotal: subtotal ?? 0,
    vatAmount: vatAmount ?? 0,
    serviceChargeAmount: serviceChargeAmount ?? 0,
    discountAmount: discountAmount ?? 0,
    total: total ?? 0,
    payments:
      method == null
        ? []
        : [
            {
              method,
              fiscalNslf,
              fiscalNivf,
              metaJson: { kind, reprint, closeTable, splits },
            },
          ],
  };
}

/**
 * Sales matching `where` (on `"Order" o`), in no particular order: asked for
 * one, SQLite walks the whole index of paid sales to avoid sorting the few
 * in range.
 */
export async function readSaleHeads(
  where: string,
  args: unknown[],
): Promise<SaleHead[]> {
  const rows = await readPacked(
    SALE_HEAD_COLUMNS,
    `FROM "Order" o
     LEFT JOIN "Payment" p ON p."id" = (
       SELECT p2."id" FROM "Payment" p2 WHERE p2."orderId" = o."id"
       ORDER BY p2."createdAt" ASC, p2."id" ASC LIMIT 1
     )
     WHERE ${where}`,
    args,
  );
  return rows.map(saleHead);
}

export type SaleLine = {
  name: string;
  qty: number;
  unitPrice: number;
  categoryName: string | null;
};

const SALE_LINE_COLUMNS = [
  'i."orderId"',
  'i."sortOrder"',
  'i."id"',
  'i."name"',
  'CAST(i."qty" AS REAL)',
  'CAST(i."unitPrice" AS REAL)',
  'i."categoryName"',
];

/** The dishes, without the voided ones, of sales matching `where`. */
export async function readSaleLines(
  where: string,
  args: unknown[],
): Promise<Map<number, SaleLine[]>> {
  const rows = await readPacked(
    SALE_LINE_COLUMNS,
    `FROM "OrderItem" i JOIN "Order" o ON o."id" = i."orderId"
     WHERE i."voidedAt" IS NULL AND (${where})`,
    args,
  );
  rows.sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2]);
  const byOrder = new Map<number, SaleLine[]>();
  for (const [orderId, , , name, qty, unitPrice, categoryName] of rows) {
    const line = { name, qty, unitPrice, categoryName };
    const lines = byOrder.get(orderId);
    if (lines) lines.push(line);
    else byOrder.set(orderId, [line]);
  }
  return byOrder;
}

/**
 * Paid and cancelled sales of [startMs, endMs] for the staff lists, by when
 * they were settled, over every stored date shape. Without a range, the
 * newest few thousand.
 */
export async function readSettledSaleHeads(
  range: MsRange,
): Promise<SaleHead[]> {
  const { startMs, endMs } = range;
  if (isOpen(range)) {
    return readSaleHeads(
      `o."id" IN (SELECT "id" FROM "Order"
         WHERE "status" IN ('PAID', 'VOID')
         ORDER BY "id" DESC LIMIT ${NEWEST_SALES})`,
      [],
    );
  }
  const createdPieces = dateRangeSupersetSql('createdAt', startMs, endMs);
  const pieces = dateRangeSupersetSql('closedAt', startMs, endMs).map(
    (closed, i) => ({ closed, created: createdPieces[i] }),
  );
  return readInTurn(pieces, async ({ closed, created }) => {
    // `+` keeps SQLite on the date index: by status it would read them all.
    const sales = await readSaleHeads(
      `o."id" IN (SELECT "id" FROM "Order"
         WHERE +"status" IN ('PAID', 'VOID')
           AND (${closed.sql} OR ("closedAt" IS NULL AND ${created.sql})))`,
      [...closed.params, ...created.params],
    );
    return sales.filter((s) =>
      ticketLogInRange(s.closedAt ?? s.createdAt, startMs, endMs),
    );
  });
}
