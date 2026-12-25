/**
 * Local SQLite migration runner.
 *
 * A fresh install ships a `seed.db` that `buildSeedDb.mjs` already put
 * through `prisma migrate deploy`. An UPGRADE, however, reuses the
 * customer's existing database — and the packaged app has no Prisma CLI
 * to migrate it with. The previous approach was a hand-maintained list
 * of `ALTER TABLE` statements, which drifted from `prisma/migrations/`
 * and left upgraded installs missing columns (and crashing on queries
 * that referenced them).
 *
 * This applies the real migration files instead, using the same
 * `_prisma_migrations` bookkeeping table as the CLI, so a database
 * migrated here is indistinguishable from one migrated by Prisma and
 * stays compatible with `prisma migrate status` / `deploy` later.
 *
 * Two deliberate accommodations for databases that were previously
 * patched by hand:
 *
 *   - Statements that fail because the change is already present
 *     ("duplicate column name", "already exists") are treated as
 *     satisfied rather than fatal, so a hand-patched database converges
 *     instead of deadlocking on its first pending migration.
 *   - A migration is only recorded once all of its statements have been
 *     accounted for; a genuine failure stops the run and leaves it
 *     unrecorded so the next boot retries it.
 */

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { prisma, withSingleConnection } from '@db/client';
import { withSqliteRetry } from '@db/sqliteBusy';

export interface MigrationResult {
  /** Migrations executed during this run. */
  applied: string[];
  /** Migrations whose changes were already present in the database. */
  converged: string[];
  /** Migration that stopped the run, if any. */
  failed: { name: string; error: string } | null;
  /** Total migrations already recorded before this run. */
  alreadyApplied: number;
}

interface SqlRunner {
  $executeRawUnsafe(sql: string, ...args: unknown[]): Promise<number>;
}

/** The part of a Prisma client a migration uses. */
interface SqlClient extends SqlRunner {
  $transaction<T>(
    work: (tx: SqlRunner) => Promise<T>,
    options: { maxWait: number; timeout: number },
  ): Promise<T>;
}

/** Rebuilding a year of sales on a slow disk takes far longer than a sale. */
const MIGRATION_TRANSACTION = { maxWait: 30_000, timeout: 30 * 60_000 };

const PRISMA_MIGRATIONS_DDL = `
CREATE TABLE IF NOT EXISTS "_prisma_migrations" (
    "id"                    TEXT PRIMARY KEY NOT NULL,
    "checksum"              TEXT NOT NULL,
    "finished_at"           DATETIME,
    "migration_name"        TEXT NOT NULL,
    "logs"                  TEXT,
    "rolled_back_at"        DATETIME,
    "started_at"            DATETIME NOT NULL DEFAULT current_timestamp,
    "applied_steps_count"   INTEGER UNSIGNED NOT NULL DEFAULT 0
)`;

/**
 * Errors meaning "the schema already looks like this". Re-applying a
 * migration onto a hand-patched database is expected to hit these.
 */
function isAlreadySatisfied(error: unknown): boolean {
  const msg = String((error as any)?.message || error || '').toLowerCase();
  return (
    msg.includes('duplicate column name') ||
    msg.includes('already exists') ||
    msg.includes('duplicate index')
  );
}

/**
 * Split a migration file into executable statements.
 *
 * Prisma's SQLite migrations are DDL plus `PRAGMA` directives, but they
 * do contain string literals (default values) and quoted identifiers,
 * so a naive split on `;` is not safe.
 */
export function splitSqlStatements(sql: string): string[] {
  const statements: string[] = [];
  let current = '';
  let inSingle = false;
  let inDouble = false;
  let inLineComment = false;
  let inBlockComment = false;

  for (let i = 0; i < sql.length; i++) {
    const ch = sql[i];
    const next = sql[i + 1];

    if (inLineComment) {
      if (ch === '\n') inLineComment = false;
      continue;
    }
    if (inBlockComment) {
      if (ch === '*' && next === '/') {
        inBlockComment = false;
        i++;
      }
      continue;
    }
    if (!inSingle && !inDouble) {
      if (ch === '-' && next === '-') {
        inLineComment = true;
        i++;
        continue;
      }
      if (ch === '/' && next === '*') {
        inBlockComment = true;
        i++;
        continue;
      }
      if (ch === ';') {
        const trimmed = current.trim();
        if (trimmed) statements.push(trimmed);
        current = '';
        continue;
      }
    }

    if (ch === "'" && !inDouble) {
      // '' inside a string is an escaped quote, not a terminator.
      if (inSingle && next === "'") {
        current += "''";
        i++;
        continue;
      }
      inSingle = !inSingle;
    } else if (ch === '"' && !inSingle) {
      inDouble = !inDouble;
    }

    current += ch;
  }

  const tail = current.trim();
  if (tail) statements.push(tail);
  return statements;
}

/** Prisma records the sha256 of the migration file as its checksum. */
function checksumOf(contents: string): string {
  return crypto.createHash('sha256').update(contents, 'utf8').digest('hex');
}

/** Migration directory names are timestamp-prefixed, so name order is apply order. */
function listMigrationDirs(migrationsDir: string): string[] {
  return fs
    .readdirSync(migrationsDir, { withFileTypes: true })
    .filter((e) => e.isDirectory())
    .map((e) => e.name)
    .filter((name) =>
      fs.existsSync(path.join(migrationsDir, name, 'migration.sql')),
    )
    .sort();
}

async function readAppliedMigrations(): Promise<Set<string>> {
  const rows = (await prisma.$queryRawUnsafe(
    `SELECT "migration_name" FROM "_prisma_migrations"
     WHERE "finished_at" IS NOT NULL AND "rolled_back_at" IS NULL`,
  )) as Array<{ migration_name: string }>;
  return new Set(rows.map((r) => String(r.migration_name)));
}

async function recordMigration(
  tx: SqlRunner,
  name: string,
  checksum: string,
  steps: number,
): Promise<void> {
  await tx.$executeRawUnsafe(
    `INSERT INTO "_prisma_migrations"
       ("id", "checksum", "finished_at", "migration_name", "started_at", "applied_steps_count")
     VALUES (?, ?, current_timestamp, ?, current_timestamp, ?)`,
    crypto.randomUUID(),
    checksum,
    name,
    steps,
  );
}

/**
 * Apply one migration and record it: both, or neither.
 *
 * One statement at a time, a file that failed halfway left the earlier ones
 * in place but the migration unrecorded. The next boot replayed it against a
 * half-changed schema and could take it for done, and days later a screen
 * crashed on a missing column.
 *
 * Foreign keys are off meanwhile. A migration that rebuilds a table drops
 * the old one, and with foreign keys on, SQLite then also blanks every
 * `ON DELETE SET NULL` column pointing at it: rebuilding `User` would take
 * the waiter off every sale. The migration files do switch them off, but
 * inside a transaction SQLite ignores that.
 */
async function applyMigration(
  db: SqlClient,
  name: string,
  contents: string,
): Promise<{ statements: number; changed: boolean }> {
  const statements = splitSqlStatements(contents);
  await db.$executeRawUnsafe('PRAGMA foreign_keys=OFF');
  try {
    return await db.$transaction(async (tx) => {
      let changed = false;
      for (const statement of statements) {
        try {
          await tx.$executeRawUnsafe(statement);
          changed = true;
        } catch (e) {
          if (!isAlreadySatisfied(e)) throw e;
        }
      }
      await recordMigration(tx, name, checksumOf(contents), statements.length);
      return { statements: statements.length, changed };
    }, MIGRATION_TRANSACTION);
  } finally {
    await db.$executeRawUnsafe('PRAGMA foreign_keys=ON');
  }
}

/**
 * Apply every migration in `migrationsDir` that this database has not
 * recorded yet.
 *
 * `onBeforeApply` runs only when there is at least one pending
 * migration — the caller uses it to take a backup, which should not
 * happen on the overwhelmingly common no-op boot.
 */
export async function runPendingMigrations(
  migrationsDir: string,
  options?: { onBeforeApply?: () => Promise<void> },
): Promise<MigrationResult> {
  const result: MigrationResult = {
    applied: [],
    converged: [],
    failed: null,
    alreadyApplied: 0,
  };

  if (!migrationsDir || !fs.existsSync(migrationsDir)) {
    console.warn(
      `[migrator] Migrations directory not found at ${migrationsDir}; skipping.`,
    );
    return result;
  }

  await prisma.$executeRawUnsafe(PRISMA_MIGRATIONS_DDL);

  const applied = await readAppliedMigrations();
  result.alreadyApplied = applied.size;

  const pending = listMigrationDirs(migrationsDir).filter(
    (name) => !applied.has(name),
  );
  if (pending.length === 0) return result;

  console.log(
    `[migrator] ${pending.length} pending migration(s): ${pending.join(', ')}`,
  );

  if (options?.onBeforeApply) {
    try {
      await options.onBeforeApply();
    } catch (e: any) {
      console.warn(`[migrator] Pre-migration hook failed: ${e?.message || e}`);
    }
  }

  for (const name of pending) {
    const file = path.join(migrationsDir, name, 'migration.sql');
    let contents: string;
    try {
      contents = fs.readFileSync(file, 'utf8');
    } catch (e: any) {
      result.failed = { name, error: `unreadable: ${e?.message || e}` };
      break;
    }

    let outcome: Awaited<ReturnType<typeof applyMigration>>;
    try {
      outcome = await withSingleConnection((db) =>
        withSqliteRetry(() => applyMigration(db, name, contents)),
      );
    } catch (e: any) {
      // Leave it unrecorded so the next boot retries from a clean schema.
      const error = String(e?.message || e);
      result.failed = { name, error };
      console.error(`[migrator] Migration ${name} failed: ${error}`);
      break;
    }

    if (outcome.statements > 0 && !outcome.changed) {
      result.converged.push(name);
      console.log(`[migrator] ${name} was already present; recorded.`);
    } else {
      result.applied.push(name);
      console.log(
        `[migrator] Applied ${name} (${outcome.statements} statement(s)).`,
      );
    }
  }

  return result;
}
