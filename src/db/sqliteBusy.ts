/**
 * SQLite allows many readers but only one writer. Peak service (pay, send,
 * print-ack, KDS bump, occupancy) overlaps those writers. Without a busy
 * timeout the second writer fails immediately and tablets treat a healthy
 * LAN as offline.
 */

export const SQLITE_BUSY_TIMEOUT_MS = 8_000;

/**
 * The encrypted ledger works on the main thread, so the whole till stands
 * still while it waits for a lock. It gives up soon, and `withSqliteRetry`
 * waits without holding anything up.
 */
export const SQLITE_ENCRYPTED_BUSY_TIMEOUT_MS = 100;

/**
 * Interactive transactions must outlive `busy_timeout`. Prisma's 5s default
 * expires while SQLite is still waiting, then the next statement hits
 * "Transaction already closed".
 */
export const SQLITE_TX_TIMEOUT_MS = 20_000;

export const SQLITE_RETRY_DELAYS_MS = [20, 50, 100, 200, 400, 800];

export function isSqliteBusy(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as {
    code?: unknown;
    message?: unknown;
    meta?: { message?: unknown; code?: unknown };
  };
  const code = String(e.code || e.meta?.code || '');
  if (
    code === 'SQLITE_BUSY' ||
    code === 'SQLITE_LOCKED' ||
    code === 'P1008' ||
    code === 'P2024' ||
    code === 'P2034'
  ) {
    return true;
  }
  const message = `${e.message || ''} ${e.meta?.message || ''}`.toLowerCase();
  if (
    message.includes('database is locked') ||
    message.includes('sqlite_busy') ||
    message.includes('sqlite_locked') ||
    message.includes('database is busy') ||
    // A locked encrypted ledger: Prisma's adapter calls it `SocketTimeout`,
    // a kind Prisma's own engine does not know.
    message.includes('unknown variant `sockettimeout`')
  ) {
    return true;
  }
  // Encrypted libsql on a busy till: SQLITE_IOERR_SHORT_READ (522).
  if (
    code === 'SQLITE_IOERR' ||
    code === '522' ||
    message.includes('disk i/o') ||
    message.includes('ioerr') ||
    message.includes('extended_code: 522') ||
    message.includes('extended code: 522')
  ) {
    return true;
  }
  return false;
}

/**
 * The Prisma engine dropped a request (seen on tills short on memory). Safe
 * to retry a read; a write may already have landed, so callers opt in.
 */
export function isPrismaEngineEmptyResponse(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const message = String((err as { message?: unknown }).message || '');
  return /response from the engine was empty/i.test(message);
}

/**
 * The Prisma engine was restarting when the query arrived ("Engine is not
 * yet connected"; seen on an 8 GB Mac till short on memory, Sentry
 * JAVASCRIPT-S/M). The query never reached SQLite, so a read or a write can
 * be retried once the engine is connected again.
 */
export function isPrismaEngineNotConnected(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const message = String((err as { message?: unknown }).message || '');
  return /engine is not yet connected/i.test(message);
}

/** What a read may retry: a busy database or a dropped engine response. */
export function isRetryableSqliteRead(err: unknown): boolean {
  return (
    isSqliteBusy(err) ||
    isPrismaEngineEmptyResponse(err) ||
    isPrismaEngineNotConnected(err)
  );
}

/** What a write may retry: a busy database, or an engine not connected yet. */
export function isRetryableSqliteWrite(err: unknown): boolean {
  return isSqliteBusy(err) || isPrismaEngineNotConnected(err);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function withSqliteRetry<T>(
  fn: () => Promise<T>,
  delaysMs: number[] = SQLITE_RETRY_DELAYS_MS,
  retryable: (err: unknown) => boolean = isSqliteBusy,
): Promise<T> {
  let last: unknown;
  for (let i = 0; i <= delaysMs.length; i++) {
    try {
      return await fn();
    } catch (err) {
      last = err;
      if (!retryable(err) || i === delaysMs.length) throw err;
      await sleep(delaysMs[i]!);
    }
  }
  throw last;
}

/** Fill Prisma `$transaction` options so timeout is never below busy_timeout. */
export function withSqliteTransactionOptions(args: unknown[]): unknown[] {
  const [first, second] = args;
  if (typeof first !== 'function' && !Array.isArray(first)) return args;
  const opts =
    second && typeof second === 'object' && !Array.isArray(second)
      ? { ...(second as Record<string, unknown>) }
      : {};
  if (opts.timeout == null) opts.timeout = SQLITE_TX_TIMEOUT_MS;
  if (opts.maxWait == null) opts.maxWait = SQLITE_BUSY_TIMEOUT_MS;
  return [first, opts, ...args.slice(2)];
}
