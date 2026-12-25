import { AsyncLocalStorage } from 'node:async_hooks';
import path from 'node:path';
import pkg from '@prisma/client';
import { AsyncMutex } from '@shared/asyncMutex';
import {
  SQLITE_BUSY_TIMEOUT_MS,
  SQLITE_ENCRYPTED_BUSY_TIMEOUT_MS,
  SQLITE_RETRY_DELAYS_MS,
  isPrismaEngineNotConnected,
  isRetryableSqliteRead,
  isRetryableSqliteWrite,
  withSqliteRetry,
  withSqliteTransactionOptions,
} from './sqliteBusy';
import { sqliteConnectionUrl, sqliteFileUrl } from './sqliteUrl';
import { EncryptedLedger } from './encryptedLedger';
import { normalizeDatetimeStorage, type SqlRunner } from './datetimeText';
import { isSqliteWriteOperation } from './sqliteWrite';

const { PrismaClient } = pkg as unknown as {
  PrismaClient: new (args?: object) => any;
};

/** Negative cache_size is KiB. 32 MB so floor/KDS reads stay in the pager. */
const SQLITE_CACHE_SIZE_KIB = 32_768;
/** 64 MB mmap for sequential TicketLog / Order scans. */
const SQLITE_MMAP_SIZE_BYTES = 67_108_864;

/**
 * `synchronous=FULL`: a committed sale is on disk before the till answers.
 * With NORMAL (the setting until v0.2.111) a power cut could lose the last
 * few commits, including a sale whose receipt had already printed.
 */
const PRAGMAS = [
  'PRAGMA journal_mode=WAL;',
  `PRAGMA busy_timeout=${SQLITE_BUSY_TIMEOUT_MS};`,
  'PRAGMA synchronous=FULL;',
  'PRAGMA foreign_keys=ON;',
  'PRAGMA temp_store=MEMORY;',
  `PRAGMA cache_size=-${SQLITE_CACHE_SIZE_KIB};`,
  `PRAGMA mmap_size=${SQLITE_MMAP_SIZE_BYTES};`,
  'PRAGMA wal_autocheckpoint=1000;',
];

/** Encrypted libsql: mmap + a 20-connection pool caused SQLITE 522 (disk I/O). */
const ENCRYPTED_PRAGMAS = [
  `PRAGMA busy_timeout=${SQLITE_ENCRYPTED_BUSY_TIMEOUT_MS};`,
  'PRAGMA journal_mode=WAL;',
  'PRAGMA synchronous=FULL;',
  'PRAGMA foreign_keys=ON;',
  'PRAGMA temp_store=MEMORY;',
  `PRAGMA cache_size=-${SQLITE_CACHE_SIZE_KIB};`,
  'PRAGMA mmap_size=0;',
  'PRAGMA wal_autocheckpoint=1000;',
];

const writeMutex = new AsyncMutex();
const writeDepth = new AsyncLocalStorage<number>();

/** Unextended Prisma client. Pragmas must run here, not through `$extends`. */
let raw: any = null;
let inner: any = null;
let sqliteConfigured = false;
let openMode: 'plain' | 'encrypted' | 'none' = 'none';

function isVaultLockEnabled(): boolean {
  return String(process.env.POS_VAULT_LOCK || '').trim() === '1';
}

function createPlainClient(url: string, connections?: number) {
  return new PrismaClient({
    datasources: {
      db: { url: sqliteConnectionUrl(url, undefined, connections) },
    },
  });
}

function createEncryptedClient(file: string, encryptionKey: string) {
  const adapter = new EncryptedLedger(
    { url: sqliteFileUrl(file), encryptionKey },
    ENCRYPTED_PRAGMAS,
  );
  return new PrismaClient({ adapter });
}

function attachClient(client: any, mode: 'plain' | 'encrypted'): void {
  raw = client;
  inner = wrapClient(client);
  openMode = mode;
  sqliteConfigured = false;
}

/**
 * Told after a write to a model succeeds (for example so live updates can go
 * out for `Notification` rows without every writer remembering to send one).
 * Listeners must be cheap and must not throw; inside a transaction they run
 * before the commit, so treat the call as a hint to re-read soon.
 */
export type ModelWriteListener = (model: string, operation: string) => void;
const modelWriteListeners = new Set<ModelWriteListener>();

export function onModelWrite(listener: ModelWriteListener): () => void {
  modelWriteListeners.add(listener);
  return () => {
    modelWriteListeners.delete(listener);
  };
}

/** @internal exported for tests */
export function notifyModelWrite(model: unknown, operation: unknown): void {
  if (modelWriteListeners.size === 0) return;
  const name = String(model || '');
  if (!name || !isSqliteWriteOperation(operation)) return;
  for (const listener of modelWriteListeners) {
    try {
      listener(name, String(operation));
    } catch {
      // a listener must never fail the write
    }
  }
}

function wrapClient(client: any): any {
  const extended =
    typeof client.$extends === 'function'
      ? client.$extends({
          query: {
            async $allOperations({
              model,
              operation,
              args,
              query,
            }: {
              model?: unknown;
              operation?: unknown;
              args: unknown;
              query: (a: unknown) => Promise<unknown>;
            }) {
              const result = await runPrismaOp(operation, args, query);
              if (model) notifyModelWrite(model, operation);
              return result;
            },
          },
        })
      : client;
  return gateTransactions(extended);
}

async function applyPragmas(): Promise<void> {
  if (!raw) requireClient();
  const client = raw;
  if (!client) return;
  await withSqliteRetry(async () => {
    // The encrypted ledger sets up its own connection.
    if (openMode !== 'encrypted') {
      for (const sql of PRAGMAS) await client.$queryRawUnsafe(sql);
    }
    try {
      await client.$queryRawUnsafe('PRAGMA optimize;');
    } catch (e) {
      if (openMode !== 'encrypted') throw e;
      console.warn('[sqlite] PRAGMA optimize skipped on encrypted ledger:', e);
    }
  });
}

let reconnecting: Promise<void> | null = null;

/** One `$connect` at a time, shared by every query that saw the engine down. */
async function reconnectEngine(): Promise<void> {
  const client = raw;
  if (!client || typeof client.$connect !== 'function') return;
  if (!reconnecting) {
    reconnecting = Promise.resolve(client.$connect())
      .catch((e: unknown) => {
        console.warn('[sqlite] engine reconnect failed:', e);
      })
      .finally(() => {
        reconnecting = null;
      });
  }
  await reconnecting;
}

async function runPrismaOp(
  operation: unknown,
  args: unknown,
  query: (a: unknown) => Promise<unknown>,
): Promise<unknown> {
  if (!sqliteConfigured) {
    // Mark configured before awaiting. `$queryRawUnsafe` on the extended
    // client re-enters this function; without the flag Electron grows the
    // heap until V8 OOMs (~4GB) and the till never opens.
    sqliteConfigured = true;
    try {
      await applyPragmas();
    } catch {
      sqliteConfigured = false;
    }
  }
  const run = async () => {
    try {
      return await query(args);
    } catch (err) {
      // The engine was restarting: connect it before the retry below.
      if (isPrismaEngineNotConnected(err)) await reconnectEngine();
      throw err;
    }
  };
  if (!isSqliteWriteOperation(operation)) {
    // Raw SQL can hide a write (`INSERT … RETURNING`), so only model reads
    // retry a dropped engine response. An engine that was not connected
    // never ran the statement, so raw SQL may retry that.
    const rawSql = /queryRaw/i.test(String(operation || ''));
    return withSqliteRetry(
      run,
      SQLITE_RETRY_DELAYS_MS,
      rawSql ? isRetryableSqliteWrite : isRetryableSqliteRead,
    );
  }
  const depth = writeDepth.getStore() ?? 0;
  if (depth > 0) return run();
  return writeMutex.runExclusive(() =>
    writeDepth.run(1, () =>
      withSqliteRetry(run, SQLITE_RETRY_DELAYS_MS, isRetryableSqliteWrite),
    ),
  );
}

/**
 * Run `fn` while nothing is written to the ledger; reads go on. For copying
 * its file: a write in the middle would leave the copy half old, half new.
 */
export function withWritesPaused<T>(fn: () => Promise<T>): Promise<T> {
  if ((writeDepth.getStore() ?? 0) > 0) return fn();
  return writeMutex.runExclusive(() => writeDepth.run(1, fn));
}

/**
 * Run `work` with a client that keeps to one connection, while nothing else
 * writes. What it sets before a transaction then still holds inside it.
 *
 * The encrypted ledger never has a second connection. A plain one has a
 * pool, so `work` gets a client of its own.
 */
export function withSingleConnection<T>(
  work: (client: any) => Promise<T>,
): Promise<T> {
  return withWritesPaused(async () => {
    if (openMode === 'encrypted') return work(prisma);
    const client = createPlainClient(process.env.DATABASE_URL || '', 1);
    try {
      return await work(client);
    } finally {
      await client.$disconnect();
    }
  });
}

function gateTransactions<T extends { $transaction: (...args: any[]) => any }>(
  client: T,
): T {
  const txn = client.$transaction.bind(client);
  return new Proxy(client, {
    get(target, prop, _receiver) {
      if (prop === '$transaction') {
        return (...args: unknown[]) => {
          const gated = withSqliteTransactionOptions(args);
          return runPrismaOp('$transaction', gated, (a) =>
            txn(...((Array.isArray(a) ? a : [a]) as any[])),
          );
        };
      }
      return Reflect.get(target, prop);
    },
  }) as T;
}

function requireClient(): any {
  if (inner) return inner;
  if (isVaultLockEnabled()) {
    throw new Error('POS_DB_LOCKED');
  }
  attachClient(createPlainClient(process.env.DATABASE_URL || ''), 'plain');
  return inner;
}

/** True while the till vault has not opened Prisma yet. */
export function isSqliteLocked(): boolean {
  return !inner && isVaultLockEnabled();
}

export function getOpenSqliteMode(): 'plain' | 'encrypted' | 'none' {
  return inner ? openMode : 'none';
}

export function resolveSqliteFilePath(): string {
  const url = String(process.env.DATABASE_URL || '')
    .trim()
    .replace(/^file:/, '')
    .split('?')[0];
  if (url) return path.resolve(url);
  return path.resolve('./dev.db');
}

export async function disconnectPrisma(): Promise<void> {
  if (!inner) return;
  try {
    if (raw) await raw.$queryRawUnsafe('PRAGMA optimize;');
  } catch {
    // ignore
  }
  try {
    await inner.$disconnect();
  } catch {
    // ignore
  }
  inner = null;
  raw = null;
  sqliteConfigured = false;
  openMode = 'none';
}

export async function openPlainSqlite(url?: string): Promise<void> {
  await disconnectPrisma();
  attachClient(
    createPlainClient(url || process.env.DATABASE_URL || ''),
    'plain',
  );
  await configureSqlite();
}

export async function openEncryptedSqlite(
  file: string,
  encryptionKey: string,
): Promise<void> {
  await disconnectPrisma();
  process.env.POS_VAULT_LOCK = '';
  attachClient(createEncryptedClient(file, encryptionKey), 'encrypted');
  await configureSqlite();
  // Rows copied from a plain ledger keep the native engine's integer
  // DateTimes, which the adapter's TEXT comparisons never match.
  try {
    const result = await normalizeDatetimeStorage(prismaSqlRunner(inner));
    if (!result.skipped) {
      console.log(
        `[sqlite] DateTime values rewritten for the encrypted ledger: ${result.updated}`,
      );
    }
  } catch (e) {
    console.error('[sqlite] could not normalize DateTime storage:', e);
  }
}

function prismaSqlRunner(client: any): SqlRunner {
  return {
    query: async (sql, args = []) =>
      (await client.$queryRawUnsafe(sql, ...args)) as Array<
        Record<string, unknown>
      >,
    exec: async (sql, args = []) =>
      Number(await client.$executeRawUnsafe(sql, ...args)) || 0,
  };
}

export const prisma = new Proxy(
  {},
  {
    get(_target, prop) {
      if (prop === 'then') return undefined;
      if (prop === '$disconnect' && !inner) {
        return async () => disconnectPrisma();
      }
      const client = requireClient();
      const value = client[prop];
      return typeof value === 'function' ? value.bind(client) : value;
    },
  },
) as any;

/** WAL, cache, mmap, and PRAGMA optimize. Call once at host boot. */
export async function configureSqlite(): Promise<void> {
  if (sqliteConfigured) return;
  requireClient();
  if (raw && typeof raw.$connect === 'function') {
    await raw.$connect();
  }
  await applyPragmas();
  sqliteConfigured = true;
}
