import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createClient } from '@libsql/client';
import { sqliteFileUrl } from '@db/sqliteUrl';
import {
  copySqliteDatabase,
  encryptPlaintextSqlite,
  isPlaintextSqlite,
  looksLikeSqliteCiphertext,
  verifyEncryptedSqlite,
} from './sqliteCipher';

const dirs: string[] = [];

function tmpDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-cipher-'));
  dirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of dirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('encryptPlaintextSqlite', () => {
  it('copies tables and unique indexes into a ciphertext file', async () => {
    const dir = tmpDir();
    const src = path.join(dir, 'plain.db');
    const dest = path.join(dir, 'enc.db');
    const key = 'ab'.repeat(32);

    const client = createClient({ url: `file:${src}` });
    await client.execute(
      'CREATE TABLE "User" (id INTEGER PRIMARY KEY, name TEXT, externalId TEXT)',
    );
    await client.execute(
      'CREATE UNIQUE INDEX "User_externalId_key" ON "User"("externalId")',
    );
    await client.execute(
      `INSERT INTO "User" (name, externalId) VALUES ('Ada', 'ext-1')`,
    );
    await client.close();
    expect(isPlaintextSqlite(src)).toBe(true);

    await encryptPlaintextSqlite({
      sourceFile: src,
      destFile: dest,
      encryptionKey: key,
    });

    expect(looksLikeSqliteCiphertext(dest)).toBe(true);
    expect(isPlaintextSqlite(dest)).toBe(false);
    expect(await verifyEncryptedSqlite(dest, key)).toBe(true);
    expect(await verifyEncryptedSqlite(dest, 'cd'.repeat(32))).toBe(false);

    try {
      const bad = createClient({ url: `file:${dest}` });
      await bad.execute('SELECT name FROM "User"');
      await bad.close();
      throw new Error('opened ciphertext without a key');
    } catch (e) {
      expect(String((e as Error).message || e)).not.toContain(
        'opened ciphertext without a key',
      );
    }

    const enc = createClient({ url: `file:${dest}`, encryptionKey: key });
    const rows = await enc.execute('SELECT name, externalId FROM "User"');
    expect(rows.rows).toEqual([{ name: 'Ada', externalId: 'ext-1' }]);
    await enc.close();
  });

  it('copies tables larger than one page', async () => {
    const dir = tmpDir();
    const src = path.join(dir, 'plain.db');
    const dest = path.join(dir, 'enc.db');
    const key = 'ab'.repeat(32);
    const client = createClient({ url: `file:${src}` });
    await client.execute(
      'CREATE TABLE "Item" (id INTEGER PRIMARY KEY, name TEXT)',
    );
    // One multi-row INSERT keeps this under Vitest's 5s CI budget — 250
    // sequential round-trips were flaking on GitHub runners.
    const values = Array.from({ length: 250 }, (_, i) => `('n${i}')`).join(',');
    await client.execute(`INSERT INTO "Item" (name) VALUES ${values}`);
    await client.close();

    await encryptPlaintextSqlite({
      sourceFile: src,
      destFile: dest,
      encryptionKey: key,
    });

    const enc = createClient({ url: `file:${dest}`, encryptionKey: key });
    const count = await enc.execute('SELECT COUNT(*) AS n FROM "Item"');
    expect(Number(count.rows[0]?.n)).toBe(250);
    await enc.close();
  });

  it('keeps every value, the counters and the triggers exactly', async () => {
    const dir = tmpDir();
    const src = path.join(dir, 'plain.db');
    const dest = path.join(dir, 'enc.db');
    const back = path.join(dir, 'back.db');
    const key = 'ab'.repeat(32);
    const openedAt = Date.UTC(2026, 11, 24, 20, 15, 30, 123);
    const client = createClient({ url: `file:${src}`, intMode: 'bigint' });
    await client.executeMultiple(`
      CREATE TABLE "Sale" (id INTEGER PRIMARY KEY AUTOINCREMENT, "sessionKey" TEXT, photo BLOB, total REAL, big INTEGER, "openedAt" DATETIME, note TEXT);
      CREATE INDEX "Sale_openedAt_idx" ON "Sale"("openedAt");
      CREATE TABLE "Log" (id INTEGER);
      CREATE TRIGGER "Sale_log" AFTER INSERT ON "Sale" BEGIN INSERT INTO "Log" VALUES (new.id); END;
    `);
    // Session keys once had zero bytes between hall, table and time; going
    // through JavaScript cut them off at the first one.
    const sessionKey = 'Main Hall\0T1\0' + '2026-05-09T21:30:19.785Z';
    for (let i = 0; i < 4; i++) {
      await client.execute({
        sql: 'INSERT INTO "Sale" ("sessionKey", photo, total, big, "openedAt", note) VALUES (CAST(? AS TEXT), ?, ?, ?, ?, NULL)',
        args: [
          new TextEncoder().encode(sessionKey),
          new Uint8Array([0, 1, 255]),
          10.1,
          9007199254740993n,
          openedAt,
        ],
      });
    }
    await client.execute('DELETE FROM "Sale" WHERE id > 2');
    client.close();

    const read = async (file: string, encryptionKey?: string) => {
      const c = createClient({ url: `file:${file}`, encryptionKey });
      const q = async (sql: string) => (await c.execute(sql)).rows;
      const out = {
        rows: await q(
          `SELECT id, hex(CAST("sessionKey" AS BLOB)) AS k, hex(photo) AS p, total, CAST(big AS TEXT) AS big, "openedAt", note FROM "Sale"`,
        ),
        counters: await q('SELECT name, seq FROM sqlite_sequence'),
        log: await q('SELECT id FROM "Log"'),
        schema: await q(
          `SELECT name FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY name`,
        ),
      };
      c.close();
      return out;
    };
    const original = await read(src);

    await encryptPlaintextSqlite({
      sourceFile: src,
      destFile: dest,
      encryptionKey: key,
    });
    const encrypted = await read(dest, key);
    expect(encrypted.rows).toEqual(
      original.rows.map((r) => ({
        ...r,
        openedAt: '2026-12-24T20:15:30.123+00:00',
      })),
    );
    // A deleted sale's number is never given out again.
    expect(encrypted.counters).toEqual([{ name: 'Sale', seq: 4 }]);
    expect(encrypted.log).toEqual(original.log);
    expect(encrypted.schema).toEqual(original.schema);

    await copySqliteDatabase({
      sourceFile: dest,
      sourceKey: key,
      destFile: back,
    });
    expect(isPlaintextSqlite(back)).toBe(true);
    expect(await read(back)).toEqual(original);
  });

  it('encrypts a ledger whose folder name contains a space', async () => {
    const dir = path.join(tmpDir(), 'OneTap POS');
    fs.mkdirSync(dir, { recursive: true });
    const src = path.join(dir, 'plain.db');
    const dest = path.join(dir, 'enc.db');
    const key = 'ab'.repeat(32);
    const client = createClient({ url: sqliteFileUrl(src) });
    await client.execute('CREATE TABLE t (id INTEGER PRIMARY KEY)');
    await client.close();
    await encryptPlaintextSqlite({
      sourceFile: src,
      destFile: dest,
      encryptionKey: key,
    });
    expect(await verifyEncryptedSqlite(dest, key)).toBe(true);
  });
});
