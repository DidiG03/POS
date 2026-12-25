import { describe, expect, it } from 'vitest';
import os from 'node:os';
import path from 'node:path';
import {
  SQLITE_BUSY_TIMEOUT_MS,
  SQLITE_TX_TIMEOUT_MS,
  isPrismaEngineEmptyResponse,
  isPrismaEngineNotConnected,
  isRetryableSqliteWrite,
  isRetryableSqliteRead,
  isSqliteBusy,
  withSqliteRetry,
  withSqliteTransactionOptions,
} from './sqliteBusy';
import { sqliteConnectionUrl, sqliteFileUrl } from './sqliteUrl';

describe('sqliteFileUrl', () => {
  it('encodes spaces in packaged userData folders', () => {
    const url = sqliteFileUrl(
      path.join(os.tmpdir(), 'OneTap POS', 'db.sqlite'),
    );
    expect(url.startsWith('file:')).toBe(true);
    expect(url).toContain('OneTap%20POS');
    expect(url).not.toMatch(/OneTap POS/);
  });
});

describe('sqliteConnectionUrl', () => {
  it('pins SQLite to a small WAL read pool', () => {
    expect(sqliteConnectionUrl('file:./dev.db')).toBe(
      'file:./dev.db?connection_limit=4',
    );
    expect(sqliteConnectionUrl('file:./dev.db?socket_timeout=10')).toBe(
      'file:./dev.db?socket_timeout=10&connection_limit=4',
    );
  });

  it('does not duplicate connection_limit', () => {
    expect(sqliteConnectionUrl('file:./dev.db?connection_limit=1')).toBe(
      'file:./dev.db?connection_limit=1',
    );
  });
});

describe('isSqliteBusy', () => {
  it('recognizes Prisma and SQLite lock errors', () => {
    expect(isSqliteBusy({ code: 'SQLITE_BUSY' })).toBe(true);
    expect(isSqliteBusy({ code: 'P2024' })).toBe(true);
    expect(isSqliteBusy({ message: 'database is locked' })).toBe(true);
    expect(isSqliteBusy({ code: 'P2002' })).toBe(false);
    expect(
      isSqliteBusy({
        message:
          'QueryError(SqliteError { extended_code: 522, message: Some("disk I/O error") })',
      }),
    ).toBe(true);
    expect(
      isSqliteBusy({
        code: 'P2010',
        meta: {
          code: 'InvalidArg',
          message:
            'unknown variant `SocketTimeout`, expected one of `GenericJs`, `ConnectionClosed`',
        },
      }),
    ).toBe(true);
  });
});

describe('withSqliteRetry', () => {
  it('retries a busy write then succeeds', async () => {
    let n = 0;
    const out = await withSqliteRetry(async () => {
      n += 1;
      if (n < 3) {
        const err = new Error('database is locked');
        (err as { code?: string }).code = 'SQLITE_BUSY';
        throw err;
      }
      return 'ok';
    }, [1, 1, 1]);
    expect(out).toBe('ok');
    expect(n).toBe(3);
  });

  it('does not retry unique conflicts', async () => {
    let n = 0;
    await expect(
      withSqliteRetry(async () => {
        n += 1;
        const err = new Error('unique');
        (err as { code?: string }).code = 'P2002';
        throw err;
      }, [1, 1]),
    ).rejects.toMatchObject({ code: 'P2002' });
    expect(n).toBe(1);
  });
});

describe('withSqliteTransactionOptions', () => {
  it('adds timeout and maxWait when omitted', () => {
    const fn = async () => 1;
    const [first, opts] = withSqliteTransactionOptions([fn]);
    expect(first).toBe(fn);
    expect(opts).toEqual({
      timeout: SQLITE_TX_TIMEOUT_MS,
      maxWait: SQLITE_BUSY_TIMEOUT_MS,
    });
  });

  it('keeps caller timeout and maxWait', () => {
    const ops = [{}, {}];
    const [, opts] = withSqliteTransactionOptions([
      ops,
      { timeout: 9_000, maxWait: 1_000, isolationLevel: 'Serializable' },
    ]);
    expect(opts).toEqual({
      timeout: 9_000,
      maxWait: 1_000,
      isolationLevel: 'Serializable',
    });
  });

  it('leaves non-transaction calls unchanged', () => {
    const args = ['PRAGMA journal_mode=WAL;'];
    expect(withSqliteTransactionOptions(args)).toBe(args);
  });
});

describe('dropped engine response', () => {
  const EMPTY = new Error(
    'Invalid `prisma.category.findMany()` invocation:\n\n\nResponse from the Engine was empty',
  );

  it('is retryable for reads but not treated as a busy database', () => {
    expect(isPrismaEngineEmptyResponse(EMPTY)).toBe(true);
    expect(isRetryableSqliteRead(EMPTY)).toBe(true);
    expect(isSqliteBusy(EMPTY)).toBe(false);
    expect(isRetryableSqliteRead(new Error('boom'))).toBe(false);
  });

  it('retries a read that hits it once', async () => {
    let calls = 0;
    const out = await withSqliteRetry(
      async () => {
        calls += 1;
        if (calls === 1) throw EMPTY;
        return 'ok';
      },
      [0],
      isRetryableSqliteRead,
    );
    expect(out).toBe('ok');
    expect(calls).toBe(2);
  });

  it('does not retry it under the default (write) rule', async () => {
    let calls = 0;
    await expect(
      withSqliteRetry(async () => {
        calls += 1;
        throw EMPTY;
      }, [0]),
    ).rejects.toBe(EMPTY);
    expect(calls).toBe(1);
  });
});

describe('engine not yet connected (Sentry JAVASCRIPT-S/M)', () => {
  const DOWN = new Error(
    'Invalid `prisma.notification.findMany()` invocation:\n\n\nEngine is not yet connected.\nBacktrace [...]',
  );

  it('is retryable for reads and writes: the query never ran', () => {
    expect(isPrismaEngineNotConnected(DOWN)).toBe(true);
    expect(isRetryableSqliteRead(DOWN)).toBe(true);
    expect(isRetryableSqliteWrite(DOWN)).toBe(true);
    expect(isSqliteBusy(DOWN)).toBe(false);
    expect(isRetryableSqliteWrite(new Error('UNIQUE constraint failed'))).toBe(
      false,
    );
  });

  it('a write retries it once the engine is back', async () => {
    let calls = 0;
    const out = await withSqliteRetry(
      async () => {
        calls += 1;
        if (calls === 1) throw DOWN;
        return 'ok';
      },
      [1],
      isRetryableSqliteWrite,
    );
    expect(out).toBe('ok');
    expect(calls).toBe(2);
  });
});
