/**
 * Backups and restores against real SQLite files, plain and encrypted.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Client } from '@libsql/client';

const KEY = 'a'.repeat(64);
const h = vi.hoisted(() => ({
  key: 'a'.repeat(64),
  userData: '',
  dbPath: '',
  mode: 'encrypted' as 'plain' | 'encrypted',
  ledger: null as Client | null,
  exited: 0,
  paused: false,
}));

vi.mock('electron', () => ({
  app: {
    getPath: () => h.userData,
    isPackaged: true,
    relaunch: () => undefined,
    exit: () => {
      h.exited += 1;
    },
  },
}));
vi.mock('./vault/lifecycle', () => ({
  openLedgerEncryptionKey: () => (h.mode === 'encrypted' ? h.key : null),
}));
vi.mock('@db/client', () => ({
  getOpenSqliteMode: () => h.mode,
  withWritesPaused: async (fn: () => Promise<unknown>) => {
    const outer = h.paused;
    h.paused = true;
    try {
      return await fn();
    } finally {
      h.paused = outer;
    }
  },
  prisma: {
    $queryRawUnsafe: async (sql: string) => {
      if (sql.includes('database_list')) {
        return [{ name: 'main', file: h.dbPath }];
      }
      // A checkpoint that did nothing: the newest sales stay in the -wal.
      return [{ busy: 1, log: 1, checkpointed: 0 }];
    },
    $executeRawUnsafe: async (sql: string) =>
      (await h.ledger!.execute(sql.replace(/;$/, ''))).rowsAffected,
    $disconnect: async () => h.ledger?.close(),
    syncState: { upsert: async () => ({}) },
  },
}));

import {
  bringInBackup,
  copyBackupTo,
  createDbBackupNow,
  listDbBackups,
  restoreDbBackup,
} from './dbBackups';
import {
  generateRecoveryKey,
  recoveryKeyToBytes,
  wrapKey,
} from './vault/crypto';
import { setOsVaultCryptoForTests } from './vault/osUnlock';
import { writeVaultFile } from './vault/store';
import { openLibsql } from './vault/sqliteCipher';

async function openLedger(mode: 'plain' | 'encrypted') {
  h.mode = mode;
  h.ledger = openLibsql(h.dbPath, mode === 'encrypted' ? h.key : undefined);
  await h.ledger.execute('PRAGMA journal_mode=WAL');
  await h.ledger.execute('PRAGMA wal_autocheckpoint=0');
  await h.ledger.execute('CREATE TABLE User(id INTEGER)');
  await h.ledger.execute('CREATE TABLE Sale(id INTEGER)');
  await h.ledger.execute('INSERT INTO Sale VALUES (1), (2)');
}

/** The till answers a restore first, and restarts right after. */
const restarted = () =>
  vi.waitFor(() => expect(h.exited).toBe(1), { timeout: 2000 });

async function salesIn(file: string): Promise<number[]> {
  const c = openLibsql(file, h.mode === 'encrypted' ? h.key : undefined);
  try {
    const r = await c.execute('SELECT id FROM Sale ORDER BY id');
    return r.rows.map((row) => Number(row.id));
  } finally {
    c.close();
  }
}

beforeEach(() => {
  h.userData = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-backups-'));
  h.dbPath = path.join(h.userData, 'pos.db');
  h.key = KEY;
  h.exited = 0;
  h.paused = false;
});
afterEach(() => {
  vi.restoreAllMocks();
  h.ledger?.close();
  h.ledger = null;
  fs.rmSync(h.userData, { recursive: true, force: true });
});

describe.each(['encrypted', 'plain'] as const)('a backup (%s)', (mode) => {
  it('holds sales that are still only in the write-ahead file', async () => {
    await openLedger(mode);
    expect(fs.statSync(`${h.dbPath}-wal`).size).toBeGreaterThan(0);
    const made = await createDbBackupNow();
    expect(made.ok).toBe(true);
    expect(await salesIn(made.file!)).toEqual([1, 2]);
    expect(listDbBackups()).toHaveLength(1);
  });

  it('never writes over another made in the same second', async () => {
    await openLedger(mode);
    vi.useFakeTimers({ now: new Date(2026, 11, 24, 12, 0, 0) });
    try {
      const first = await createDbBackupNow();
      await h.ledger!.execute('INSERT INTO Sale VALUES (3)');
      const second = await createDbBackupNow();
      expect(await salesIn(first.file!)).toEqual([1, 2]);
      expect(await salesIn(second.file!)).toEqual([1, 2, 3]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('is restored whole, and the old write-ahead file is not replayed', async () => {
    await openLedger(mode);
    const made = await createDbBackupNow();
    await h.ledger!.execute('INSERT INTO Sale VALUES (3)');
    const r = await restoreDbBackup(path.basename(made.file!));
    expect(r).toEqual({ ok: true });
    expect(h.exited).toBe(0);
    await restarted();
    expect(await salesIn(h.dbPath)).toEqual([1, 2]);
    // The ledger as it was is kept, with the sale the restore took away.
    const [newest, older] = listDbBackups().map((b) => b.file);
    const safety = newest === made.file ? older : newest;
    expect(await salesIn(safety)).toEqual([1, 2, 3]);
  });
});

describe('copying an encrypted ledger', () => {
  it('happens while nothing can be written to it', async () => {
    await openLedger('encrypted');
    const copy = fs.promises.copyFile;
    const during: Array<[string, boolean]> = [];
    vi.spyOn(fs.promises, 'copyFile').mockImplementation((from, to, m) => {
      during.push([path.basename(String(from)), h.paused]);
      return copy(from, to, m);
    });
    expect((await createDbBackupNow()).ok).toBe(true);
    expect(during).toEqual([
      ['pos.db', true],
      ['pos.db-wal', true],
    ]);
    expect(h.paused).toBe(false);
  });
});

describe('a restore that cannot finish', () => {
  it('leaves the ledger as it was', async () => {
    await openLedger('encrypted');
    const made = await createDbBackupNow();
    await h.ledger!.execute('INSERT INTO Sale VALUES (3)');
    const copy = fs.promises.copyFile;
    vi.spyOn(fs.promises, 'copyFile').mockImplementation(
      async (from, to, m) => {
        if (String(to).endsWith('.restore-new')) {
          fs.writeFileSync(String(to), 'half a file');
          throw Object.assign(new Error('no space left'), { code: 'ENOSPC' });
        }
        await copy(from, to, m);
      },
    );
    const r = await restoreDbBackup(path.basename(made.file!));
    expect(r).toMatchObject({ ok: false, error: 'no space left' });
    expect(h.exited).toBe(0);
    expect(fs.existsSync(`${h.dbPath}.restore-new`)).toBe(false);
    const still = await h.ledger!.execute('SELECT COUNT(*) AS n FROM Sale');
    expect(Number(still.rows[0].n)).toBe(3);
  });
});

/** What the vault leaves on disk for `key`; returns the recovery key. */
async function saveVault(key: string, file = 'vault.json'): Promise<string> {
  const recoveryKey = generateRecoveryKey();
  writeVaultFile(h.userData, {
    version: 2,
    recovery: await wrapKey(
      recoveryKeyToBytes(recoveryKey)!,
      Buffer.from(key, 'hex'),
      { t: 1, m: 16, p: 1 },
    ),
    unlockMode: 'os',
    os: { provider: 'safeStorage', blob: `os:${key}` },
  });
  fs.renameSync(
    path.join(h.userData, 'vault.json'),
    path.join(h.userData, file),
  );
  return recoveryKey;
}

describe('a backup made with another key', () => {
  beforeEach(() =>
    setOsVaultCryptoForTests({
      isAvailable: () => true,
      encrypt: (plain) => `os:${plain}`,
      decrypt: (blob) => blob.replace(/^os:/, ''),
    }),
  );
  afterEach(() => setOsVaultCryptoForTests(null));

  it('opens on a new computer with the recovery key and the USB stick alone', async () => {
    const usb = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-usb-'));
    try {
      await openLedger('encrypted');
      const paper = await saveVault(KEY);
      const saved = await copyBackupTo((await createDbBackupNow()).file!, usb);
      expect(saved.ok).toBe(true);
      const keyFile = fs.readdirSync(usb).find((n) => n.endsWith('.json'))!;
      const written = fs.readFileSync(path.join(usb, keyFile), 'utf8');
      expect(Object.keys(JSON.parse(written)).sort()).toEqual([
        'note',
        'recovery',
        'version',
      ]);
      expect(written).not.toContain(KEY);

      // The computer dies. A new one has its own key and no sales yet.
      h.ledger!.close();
      fs.rmSync(h.userData, { recursive: true });
      fs.mkdirSync(h.userData);
      h.key = 'b'.repeat(64);
      const newPaper = await saveVault(h.key);
      await openLedger('encrypted');
      await h.ledger!.execute('DELETE FROM Sale');

      const added = await bringInBackup(saved.file!);
      expect(added).toEqual({ ok: true, name: path.basename(saved.file!) });
      const restore = (typed?: string) => restoreDbBackup(added.name!, typed);
      for (const typed of [undefined, newPaper, 'nonsense']) {
        expect(await restore(typed)).toMatchObject({
          ok: false,
          needsRecoveryKey: true,
        });
      }
      expect(h.exited).toBe(0);
      expect(await restore(paper.toLowerCase())).toEqual({ ok: true });
      await restarted();
      // Readable with the new computer's own key.
      expect(await salesIn(h.dbPath)).toEqual([1, 2]);
      // Opening a backup leaves nothing of SQLite's beside it.
      const left = fs.readdirSync(path.join(h.userData, 'backups'));
      expect(left.filter((n) => /-(wal|shm)$/.test(n))).toEqual([]);
    } finally {
      fs.rmSync(usb, { recursive: true, force: true });
    }
  });

  it('opens without asking when this till made it before protection was switched off and on', async () => {
    await openLedger('encrypted');
    const made = await createDbBackupNow();
    h.ledger!.close();
    fs.rmSync(h.dbPath);
    await saveVault(KEY, 'vault-backup-20261224T120000.json');
    h.key = 'c'.repeat(64);
    await saveVault(h.key);
    await openLedger('encrypted');
    await h.ledger!.execute('INSERT INTO Sale VALUES (3)');
    expect(await restoreDbBackup(path.basename(made.file!))).toEqual({
      ok: true,
    });
    await restarted();
    expect(await salesIn(h.dbPath)).toEqual([1, 2]);
  });

  it('is restored as a plain ledger while protection is off', async () => {
    await openLedger('encrypted');
    const made = await createDbBackupNow();
    h.ledger!.close();
    fs.rmSync(h.dbPath);
    await saveVault(KEY, 'vault-backup-20261224T120000.json');
    await openLedger('plain');
    await h.ledger!.execute('INSERT INTO Sale VALUES (3)');
    expect(await restoreDbBackup(path.basename(made.file!))).toEqual({
      ok: true,
    });
    await restarted();
    expect(await salesIn(h.dbPath)).toEqual([1, 2]);
  });
});

it('keeps new sales out from the safety copy until the till restarts', async () => {
  await openLedger('encrypted');
  const made = await createDbBackupNow();
  const rename = fs.renameSync;
  const swap = vi.spyOn(fs, 'renameSync').mockImplementation((from, to) => {
    expect(h.paused).toBe(true);
    rename(from, to);
  });
  expect(await restoreDbBackup(path.basename(made.file!))).toEqual({
    ok: true,
  });
  expect(swap).toHaveBeenCalledOnce();
  expect(h.paused).toBe(true);
  await restarted();
});
