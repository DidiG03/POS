/**
 * The migration runner on real ledgers, plain and encrypted: a migration is
 * applied whole or not at all, and rebuilding a table keeps every link to it.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  disconnectPrisma,
  openEncryptedSqlite,
  openPlainSqlite,
  prisma,
} from '@db/client';
import { runPendingMigrations } from './migrator';

const SHIPPED = path.join(__dirname, '../../../prisma/migrations');

let dir: string;
const migrations = () => path.join(dir, 'migrations');

const addMigration = (name: string, sql: string) => {
  fs.mkdirSync(path.join(migrations(), name), { recursive: true });
  fs.writeFileSync(path.join(migrations(), name, 'migration.sql'), sql);
};
const rows = async (sql: string) => {
  const found: Record<string, unknown>[] = await prisma.$queryRawUnsafe(sql);
  return found.map((row) =>
    Object.values(row).map((v) => (typeof v === 'bigint' ? Number(v) : v)),
  );
};

const FIRST = `
  CREATE TABLE "User" ("id" INTEGER PRIMARY KEY, "name" TEXT);
  CREATE TABLE "Sale" (
    "id" INTEGER PRIMARY KEY,
    "userId" INTEGER REFERENCES "User" ("id") ON DELETE SET NULL
  );
  INSERT INTO "User" VALUES (7, 'Ana');
  INSERT INTO "Sale" VALUES (1, 7);
`;
/** How Prisma changes a table SQLite cannot alter. */
const REBUILD_USER = `
  PRAGMA defer_foreign_keys=ON;
  PRAGMA foreign_keys=OFF;
  CREATE TABLE "new_User" (
    "id" INTEGER PRIMARY KEY, "name" TEXT, "active" BOOLEAN DEFAULT true
  );
  INSERT INTO "new_User" ("id", "name") SELECT "id", "name" FROM "User";
  DROP TABLE "User";
  ALTER TABLE "new_User" RENAME TO "User";
  PRAGMA foreign_keys=ON;
  PRAGMA defer_foreign_keys=OFF;
`;

describe.each(['plain', 'encrypted'] as const)('%s ledger', (mode) => {
  beforeEach(async () => {
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-migrator-'));
    const file = path.join(dir, 'pos.db');
    vi.stubEnv('DATABASE_URL', `file:${file}`);
    if (mode === 'plain') await openPlainSqlite();
    else await openEncryptedSqlite(file, 'ab'.repeat(32));
  });
  afterEach(async () => {
    await disconnectPrisma();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('applies every shipped migration to an empty ledger', async () => {
    const shipped = fs
      .readdirSync(SHIPPED)
      .filter((name) =>
        fs.existsSync(path.join(SHIPPED, name, 'migration.sql')),
      );

    const first = await runPendingMigrations(SHIPPED);
    expect(first).toMatchObject({ failed: null, applied: shipped });
    const again = await runPendingMigrations(SHIPPED);
    expect(again).toMatchObject({
      applied: [],
      alreadyApplied: shipped.length,
    });
  });

  it('leaves nothing behind when a migration fails halfway', async () => {
    addMigration('1_first', FIRST);
    addMigration(
      '2_torn',
      `ALTER TABLE "User" ADD COLUMN "pin" TEXT;
       ALTER TABLE "Missing" ADD COLUMN "x" TEXT;`,
    );

    const torn = await runPendingMigrations(migrations());
    expect(torn.applied).toEqual(['1_first']);
    expect(torn.failed).toMatchObject({
      name: '2_torn',
      error: expect.stringContaining('no such table: Missing'),
    });
    expect(await rows('SELECT * FROM "User"')).toEqual([[7, 'Ana']]);

    addMigration('2_torn', 'ALTER TABLE "User" ADD COLUMN "pin" TEXT;');
    const repaired = await runPendingMigrations(migrations());
    expect(repaired).toMatchObject({ failed: null, applied: ['2_torn'] });
  });

  it('keeps every link to a table it rebuilds', async () => {
    addMigration('1_first', FIRST);
    addMigration('2_rebuild', REBUILD_USER);

    const result = await runPendingMigrations(migrations());

    expect(result.failed).toBeNull();
    expect(await rows('SELECT * FROM "Sale"')).toEqual([[1, 7]]);
    // Off only while the migration ran.
    expect(await rows('PRAGMA foreign_keys')).toEqual([[1]]);
  });
});
