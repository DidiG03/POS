/**
 * libSQL encryption-at-rest helpers.
 *
 * A plaintext SQLite file cannot be "rekeyed". We copy schema and rows into
 * a new encrypted file, then the caller shreds the original.
 */

import fs from 'node:fs';
import path from 'node:path';
import { createClient, type Client, type InValue } from '@libsql/client';
import { SQLITE_BUSY_TIMEOUT_MS } from '@db/sqliteBusy';
import { sqliteFileUrl } from '@db/sqliteUrl';
import {
  DATETIME_TEXT_MARKER_KEY,
  datetimeToIntegerStorage,
  normalizeDatetimeStorage,
  type SqlRunner,
} from '@db/datetimeText';

const SQLITE_MAGIC = Buffer.from('SQLite format 3\0');

export function isPlaintextSqlite(file: string): boolean {
  try {
    if (!fs.existsSync(file) || fs.statSync(file).size < SQLITE_MAGIC.length) {
      return false;
    }
    const fd = fs.openSync(file, 'r');
    try {
      const buf = Buffer.alloc(SQLITE_MAGIC.length);
      fs.readSync(fd, buf, 0, buf.length, 0);
      return buf.equals(SQLITE_MAGIC);
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    return false;
  }
}

export function looksLikeSqliteCiphertext(file: string): boolean {
  try {
    if (!fs.existsSync(file) || fs.statSync(file).size <= 0) return false;
    return !isPlaintextSqlite(file);
  } catch {
    return false;
  }
}

function quoteIdent(name: string): string {
  return `"${String(name).replace(/"/g, '""')}"`;
}

async function closeQuietly(client: Client | null): Promise<void> {
  if (!client) return;
  try {
    client.close();
  } catch {
    // ignore
  }
}

function libsqlRunner(client: Client): SqlRunner {
  return {
    query: async (sql, args = []) =>
      (await client.execute({ sql, args: args as InValue[] })).rows as Array<
        Record<string, unknown>
      >,
    exec: async (sql, args = []) =>
      (await client.execute({ sql, args: args as InValue[] })).rowsAffected,
  };
}

export function openLibsql(file: string, encryptionKey?: string): Client {
  return createClient({
    url: sqliteFileUrl(file),
    ...(encryptionKey ? { encryptionKey, concurrency: 1 as const } : {}),
    timeout: SQLITE_BUSY_TIMEOUT_MS,
  });
}

/**
 * Copy a plaintext SQLite file into a new encrypted file using the same DEK
 * the vault will hand Prisma.
 */
export async function encryptPlaintextSqlite(opts: {
  sourceFile: string;
  destFile: string;
  encryptionKey: string;
}): Promise<void> {
  await copySqliteDatabase({
    sourceFile: opts.sourceFile,
    destFile: opts.destFile,
    destKey: opts.encryptionKey,
  });
  if (!looksLikeSqliteCiphertext(opts.destFile)) {
    throw new Error('Encrypted database was not written');
  }
}

/** Lets the window repaint between two long statements. */
const breathe = () => new Promise<void>((resolve) => setImmediate(resolve));

/** The whole file is on the disk, not in the system's write cache. */
function flushToDisk(file: string): void {
  const fd = fs.openSync(file, 'r+');
  try {
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
}

/**
 * Copy every table, index, trigger and AUTOINCREMENT counter of one SQLite
 * file into a new file. Either side may be encrypted (pass its key) or
 * plain. Rebuilding this way also drops any damage in the file's page
 * layout that does not affect the rows themselves.
 *
 * SQLite copies the rows itself, from one attached file to the other. They
 * used to come through JavaScript a page at a time, each page found by
 * counting from the first row again: a year of sales took minutes with the
 * till frozen, now seconds.
 *
 * DateTimes are stored the way the destination's engine expects: TEXT for
 * an encrypted ledger (libSQL adapter), INTEGER milliseconds for a plain one
 * (Prisma's native engine).
 */
export async function copySqliteDatabase(opts: {
  sourceFile: string;
  sourceKey?: string;
  destFile: string;
  destKey?: string;
}): Promise<void> {
  const source = path.resolve(opts.sourceFile);
  const dest = path.resolve(opts.destFile);
  if (source === dest) {
    throw new Error('Cannot copy a database onto itself');
  }
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  for (const f of [dest, `${dest}-wal`, `${dest}-shm`]) {
    if (fs.existsSync(f)) fs.unlinkSync(f);
  }

  const db = openLibsql(dest, opts.destKey);
  try {
    // Nobody reads the new file until it is complete, and a failed copy is
    // thrown away: no journal, and one flush at the end.
    await db.execute('PRAGMA journal_mode=OFF');
    await db.execute('PRAGMA synchronous=OFF');
    // Sorting an index must not leave plain rows in a temporary file.
    await db.execute('PRAGMA temp_store=MEMORY');
    // libSQL enforces foreign keys by default, and tables are copied in name
    // order: a row pointing at "User" would be refused before "User" exists.
    // The rows are copied exactly as they are, so nothing is checked here.
    await db.execute('PRAGMA foreign_keys=OFF');
    await db.execute({
      sql: 'ATTACH DATABASE ? AS src KEY ?',
      args: [source, opts.sourceKey ?? ''],
    });
    try {
      await db.execute('PRAGMA src.wal_checkpoint(TRUNCATE)');
    } catch {
      // empty or already checkpointed
    }

    const objects = (
      await db.execute(
        `SELECT type, name, sql FROM src.sqlite_master
         WHERE sql IS NOT NULL
           AND name NOT LIKE 'sqlite_%'
         ORDER BY CASE type
           WHEN 'table' THEN 0
           WHEN 'index' THEN 1
           WHEN 'trigger' THEN 2
           ELSE 3
         END, name`,
      )
    ).rows.map((row) => ({
      type: String(row.type || ''),
      name: String(row.name || ''),
      sql: String(row.sql || ''),
    }));

    const tables = objects.filter((o) => o.type === 'table');
    for (const table of tables) await db.execute(table.sql);
    for (const table of tables) {
      const ident = quoteIdent(table.name);
      await db.execute(`INSERT INTO main.${ident} SELECT * FROM src.${ident}`);
      await breathe();
    }

    const counters = await db.execute(
      `SELECT 1 FROM src.sqlite_master WHERE name = 'sqlite_sequence'`,
    );
    if (counters.rows.length > 0) {
      // Copying the rows set each counter to the highest row still there.
      // The real counter may be past it: a deleted sale's number stays used.
      await db.execute('DELETE FROM main.sqlite_sequence');
      await db.execute(
        'INSERT INTO main.sqlite_sequence (name, seq) SELECT name, seq FROM src.sqlite_sequence',
      );
    }
    await db.execute('DETACH DATABASE src');

    // Before the indexes, which would otherwise be rewritten row by row.
    if (opts.destKey) {
      // The plain ledger's integer DateTimes would never match the encrypted
      // ledger's TEXT comparisons. Store them the way the adapter does.
      await normalizeDatetimeStorage(libsqlRunner(db), { force: true });
    } else {
      await datetimeToIntegerStorage(libsqlRunner(db));
    }
    await breathe();

    for (const o of objects) {
      if (o.type === 'table') continue;
      await db.execute(o.sql);
      await breathe();
    }
  } finally {
    await closeQuietly(db);
  }
  flushToDisk(dest);
}

/** `PRAGMA integrity_check` lines; `['ok']` when the file is healthy. */
export async function sqliteIntegrityCheck(
  file: string,
  encryptionKey?: string,
): Promise<string[]> {
  const client = openLibsql(file, encryptionKey);
  try {
    // The check looks every row up in every index. With SQLite's default of
    // 2 MB the same pages are read and decrypted again and again: three
    // times slower on an encrypted year of sales.
    await client.execute('PRAGMA cache_size=-65536');
    const result = await client.execute('PRAGMA integrity_check(50)');
    return result.rows.map((r) => String(Object.values(r)[0] ?? ''));
  } finally {
    await closeQuietly(client);
  }
}

/** Row count of every user table, to prove a copy kept everything. */
async function sqliteRowCounts(
  file: string,
  encryptionKey?: string,
): Promise<Record<string, number>> {
  const client = openLibsql(file, encryptionKey);
  try {
    const tables = await client.execute(
      `SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'`,
    );
    const out: Record<string, number> = {};
    for (const row of tables.rows) {
      const name = String(row.name || '');
      if (!name) continue;
      // The DateTime-format marker is bookkeeping that a decrypted copy drops
      // on purpose; it is not a record.
      const r = await client.execute(
        name === 'SyncState'
          ? {
              sql: `SELECT COUNT(*) AS n FROM "SyncState" WHERE "key" != ?`,
              args: [DATETIME_TEXT_MARKER_KEY],
            }
          : `SELECT COUNT(*) AS n FROM ${quoteIdent(name)}`,
      );
      out[name] = Number(r.rows[0]?.n ?? 0);
    }
    return out;
  } finally {
    await closeQuietly(client);
  }
}

/**
 * Prove that `copy` is sound and holds every row of `source`; throws if
 * not. Returns the number of rows.
 */
export async function proveCopy(
  source: string,
  sourceKey: string | undefined,
  copy: string,
  copyKey: string | undefined,
): Promise<number> {
  const check = await sqliteIntegrityCheck(copy, copyKey);
  if (check.length !== 1 || check[0] !== 'ok') {
    throw new Error(`the new copy failed its check: ${check[0] || 'unknown'}`);
  }
  const [before, after] = await Promise.all([
    sqliteRowCounts(source, sourceKey),
    sqliteRowCounts(copy, copyKey),
  ]);
  let rows = 0;
  for (const [table, n] of Object.entries(before)) {
    if (after[table] !== n) {
      throw new Error(
        `the new copy has ${after[table] ?? 0} rows in ${table}, expected ${n}`,
      );
    }
    rows += n;
  }
  return rows;
}

export async function verifyEncryptedSqlite(
  file: string,
  encryptionKey: string,
): Promise<boolean> {
  const client = openLibsql(file, encryptionKey);
  try {
    await client.execute(
      "SELECT name FROM sqlite_master WHERE type='table' LIMIT 1",
    );
    return true;
  } catch {
    return false;
  } finally {
    await closeQuietly(client);
  }
}
