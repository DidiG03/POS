import { app } from 'electron';
import fs from 'node:fs';
import { basename, dirname, join, resolve as resolvePath } from 'node:path';
import { getOpenSqliteMode, prisma, withWritesPaused } from '@db/client';
import {
  bringKeyFiles,
  keysFromRecoveryKey,
  keysOfEarlierVaults,
  saveBackupKeyFile,
} from './vault/backupKeys';
import { relaunchTillSoon } from './vault/relaunch';
import {
  copySqliteDatabase,
  looksLikeSqliteCiphertext,
  openLibsql,
  proveCopy,
  verifyEncryptedSqlite,
} from './vault/sqliteCipher';
import { replaceFile } from './vault/replaceFile';
import { checkLedgerFileAside } from './ledgerCheckAside';
import { leavingNoSidecars } from './ledgerFileCheck';
import { openLedgerEncryptionKey } from './vault/lifecycle';
import { logIgnored } from './logIgnored';

export async function getSqliteDbFilePath(): Promise<string | null> {
  try {
    const rows = (await (prisma as any).$queryRawUnsafe(
      'PRAGMA database_list;',
    )) as any[];
    const main = Array.isArray(rows)
      ? rows.find((r) => String(r?.name || r?.[1] || '') === 'main')
      : null;
    const file = String(main?.file ?? main?.[2] ?? '');
    if (!file) return null;
    return resolvePath(file);
  } catch {
    try {
      const u = String(process.env.DATABASE_URL || '').trim();
      if (u.startsWith('file:')) {
        const p = u.replace(/^file:/, '');
        return resolvePath(p);
      }
    } catch {
      // ignore
    }
    return null;
  }
}

export function getBackupsDir(): string {
  return join(app.getPath('userData'), 'backups');
}

function ensureDir(p: string) {
  try {
    fs.mkdirSync(p, { recursive: true });
  } catch {
    // ignore
  }
}

function backupFileName(now = new Date(), prefix = 'pos-backup') {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  const hh = String(now.getHours()).padStart(2, '0');
  const mm = String(now.getMinutes()).padStart(2, '0');
  const ss = String(now.getSeconds()).padStart(2, '0');
  return `${prefix}-${y}${m}${d}-${hh}${mm}${ss}.db`;
}

/** A name no other backup has: two in one second would share a file. */
function freeFileName(dir: string, name: string): string {
  let file = join(dir, name);
  for (let n = 2; fs.existsSync(file); n++) {
    file = join(dir, name.replace(/\.db$/, `-${n}.db`));
  }
  return file;
}

function removeIfThere(file: string): void {
  try {
    fs.unlinkSync(file);
  } catch {
    // not there
  }
}

/** Copy a file and push it to the device, without holding up the till. */
async function copyFileDurably(from: string, to: string): Promise<void> {
  await fs.promises.copyFile(from, to);
  const handle = await fs.promises.open(to, 'r+');
  try {
    await handle.sync();
  } finally {
    await handle.close();
  }
}

/** Fold what is committed into the ledger file, which empties its `-wal`. */
async function foldWal(): Promise<void> {
  await prisma
    .$queryRawUnsafe('PRAGMA wal_checkpoint(TRUNCATE);')
    .catch(logIgnored('dbBackups:checkpoint', null));
}

/**
 * Copy the ledger with everything committed so far. If its `-wal` could not
 * be folded in first, the newest sales are only there, so it comes along and
 * is folded into the copy.
 */
async function copyLedger(dbPath: string, dest: string): Promise<void> {
  const hasWal = await withWritesPaused(async () => {
    await foldWal();
    await fs.promises.copyFile(dbPath, dest, fs.constants.COPYFILE_FICLONE);
    if (!fs.existsSync(`${dbPath}-wal`)) return false;
    await fs.promises.copyFile(`${dbPath}-wal`, `${dest}-wal`);
    return true;
  });
  if (!hasWal) return;
  const key = looksLikeSqliteCiphertext(dest) ? openLedgerEncryptionKey() : '';
  const copy = openLibsql(dest, key || undefined);
  try {
    await copy.execute('PRAGMA wal_checkpoint(TRUNCATE)');
  } finally {
    copy.close();
  }
  removeIfThere(`${dest}-wal`);
  removeIfThere(`${dest}-shm`);
}

/** What the recovery key needs to open the backups in `folder`. */
function saveKeyFileBeside(folder: string): void {
  if (openLedgerEncryptionKey()) {
    saveBackupKeyFile(folder, app.getPath('userData'));
  }
}

export async function createDbBackupNow(
  opts: { prefix?: string } = {},
): Promise<{
  ok: boolean;
  file?: string;
  error?: string;
}> {
  const dbPath = await getSqliteDbFilePath();
  if (!dbPath) return { ok: false, error: 'Could not locate database file' };
  const dir = getBackupsDir();
  ensureDir(dir);
  const dest = freeFileName(dir, backupFileName(new Date(), opts.prefix));

  try {
    // VACUUM INTO on an encrypted connection can emit a plaintext clone.
    let written = false;
    if (getOpenSqliteMode() !== 'encrypted') {
      try {
        await (prisma as any).$executeRawUnsafe(
          `VACUUM INTO '${dest.replace(/'/g, "''")}';`,
        );
        written = true;
      } catch {
        // fallback to file copy
        removeIfThere(dest);
      }
    }
    if (!written) await copyLedger(dbPath, dest);

    // A backup nobody can restore is worse than none: it is read back and
    // checked before it is reported as made.
    const verdict = await checkLedgerFileAside(dest, openLedgerEncryptionKey());
    if (!verdict.ok) {
      removeIfThere(dest);
      return {
        ok: false,
        error: `The backup did not pass its check and was discarded. ${verdict.detail}`,
      };
    }
    try {
      saveKeyFileBeside(dir);
    } catch (e) {
      // The same key is in `vault.json`, on this same disk.
      console.warn('[backup] could not write the key file:', e);
    }
    return { ok: true, file: dest };
  } catch (e: any) {
    return { ok: false, error: String(e?.message || e || 'Backup failed') };
  }
}

export function listDbBackups(): Array<{
  file: string;
  name: string;
  bytes: number;
  createdAt: string;
}> {
  const dir = getBackupsDir();
  ensureDir(dir);
  const out: Array<{
    file: string;
    name: string;
    bytes: number;
    createdAt: string;
  }> = [];
  for (const name of fs.readdirSync(dir).filter((n) => n.endsWith('.db'))) {
    const file = join(dir, name);
    try {
      const st = fs.statSync(file);
      out.push({
        file,
        name,
        bytes: st.size,
        createdAt: st.mtime.toISOString(),
      });
    } catch {
      // ignore
    }
  }
  out.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return out;
}

export interface RestoreResult {
  ok: boolean;
  error?: string;
  /** Nothing on this till opens the backup: ask for its recovery key. */
  needsRecoveryKey?: boolean;
  devRestartRequired?: boolean;
}

/**
 * The key that opens this backup ('' for a plain one), or null. Besides the
 * key in use: one from before Disk protection was switched off and on, and
 * the one behind a recovery key, for a backup of another till.
 */
async function keyOfBackup(
  file: string,
  recoveryKey: string,
): Promise<string | null> {
  if (!looksLikeSqliteCiphertext(file)) return '';
  const keys = [
    openLedgerEncryptionKey() ?? '',
    ...keysOfEarlierVaults(app.getPath('userData')),
    ...(await keysFromRecoveryKey(recoveryKey, dirname(file))),
  ];
  for (const key of keys) {
    if (key && (await verifyEncryptedSqlite(file, key))) return key;
  }
  return null;
}

/** The backup as a ledger this till can open, complete and on the disk. */
async function prepareLedger(
  backup: string,
  backupKey: string,
  dest: string,
): Promise<void> {
  const ownKey = openLedgerEncryptionKey() ?? '';
  if (backupKey === ownKey) {
    await copyFileDurably(backup, dest);
    return;
  }
  const from = backupKey || undefined;
  const to = ownKey || undefined;
  await copySqliteDatabase({
    sourceFile: backup,
    sourceKey: from,
    destFile: dest,
    destKey: to,
  });
  await proveCopy(backup, from, dest, to);
}

/** Put `incoming` in the ledger's place, once a copy of the ledger is safe. */
async function swapLedger(incoming: string, dbPath: string): Promise<void> {
  // Without that copy, restoring the wrong file would lose every sale
  // since that backup.
  const safety = await createDbBackupNow();
  if (!safety.ok) {
    throw new Error(
      `Could not back up the current data first, so nothing was restored. ${safety.error || ''}`.trim(),
    );
  }
  await prisma.$disconnect().catch(logIgnored('dbBackups:188', null));
  // The old ledger's -wal/-shm must not be replayed onto the restored file.
  removeIfThere(`${dbPath}-wal`);
  removeIfThere(`${dbPath}-shm`);
  replaceFile(incoming, dbPath);
}

/**
 * Write a backup to `dest` as this till's next ledger. It is checked first: a
 * damaged or cut-short file would otherwise replace a working ledger and only
 * fail at the next start.
 */
async function prepareRestore(
  backup: string,
  recoveryKey: string,
  dest: string,
): Promise<RestoreResult> {
  const backupKey = await keyOfBackup(backup, recoveryKey);
  if (backupKey === null) {
    return {
      ok: false,
      needsRecoveryKey: true,
      error: recoveryKey
        ? 'This recovery key does not open the backup, or its key file (OneTap-backup-key-….json) is missing.'
        : 'This backup was made with another key. Its recovery key is needed to restore it.',
    };
  }
  const verdict = await checkLedgerFileAside(backup, backupKey);
  if (!verdict.ok) {
    return {
      ok: false,
      error: `This backup cannot be restored, so nothing was changed. ${verdict.detail}`,
    };
  }
  await prepareLedger(backup, backupKey, dest);
  return { ok: true };
}

export async function restoreDbBackup(
  name: string,
  recoveryKey = '',
): Promise<RestoreResult> {
  const dir = getBackupsDir();
  ensureDir(dir);
  const safeName = String(name || '').replace(/[^0-9A-Za-z._-]/g, '');
  if (!safeName.endsWith('.db'))
    return { ok: false, error: 'Invalid backup file' };
  const src = join(dir, safeName);
  if (!fs.existsSync(src)) return { ok: false, error: 'Backup not found' };
  const dbPath = await getSqliteDbFilePath();
  if (!dbPath) return { ok: false, error: 'Could not locate database file' };

  const incoming = `${dbPath}.restore-new`;
  try {
    // The whole copy is on the disk before the ledger is touched, so a power
    // cut leaves one ledger or the other, never half of one.
    const ready = await leavingNoSidecars(src, () =>
      prepareRestore(src, recoveryKey, incoming),
    );
    if (!ready.ok) return ready;
    // Nothing may be saved from the safety copy until the restart: it would
    // be in neither ledger. Only the answer goes out in between.
    await new Promise<void>((swapped, failed) => {
      withWritesPaused(async () => {
        await swapLedger(incoming, dbPath);
        swapped();
        relaunchTillSoon();
        await new Promise(() => undefined);
      }).catch(failed);
    });
    return app.isPackaged
      ? { ok: true }
      : { ok: true, devRestartRequired: true };
  } catch (e: any) {
    removeIfThere(incoming);
    return { ok: false, error: String(e?.message || e || 'Restore failed') };
  }
}

/**
 * Copy a backup from a USB stick or another folder in among this till's own,
 * with the key files beside it. Restoring it is a step of its own.
 */
export async function bringInBackup(
  file: string,
): Promise<{ ok: boolean; name?: string; error?: string }> {
  const name = basename(file).replace(/[^0-9A-Za-z._-]/g, '_');
  if (!name.endsWith('.db')) return { ok: false, error: 'Invalid backup file' };
  const dir = getBackupsDir();
  if (resolvePath(dirname(file)) === resolvePath(dir))
    return { ok: true, name };
  ensureDir(dir);
  const dest = freeFileName(dir, name);
  try {
    await copyFileDurably(file, dest);
    // The list shows when a backup was made, not when it was copied.
    const { atime, mtime } = await fs.promises.stat(file);
    await fs.promises.utimes(dest, atime, mtime);
    bringKeyFiles(dirname(file), dir);
    return { ok: true, name: basename(dest) };
  } catch (e: any) {
    removeIfThere(dest);
    return { ok: false, error: String(e?.message || e) };
  }
}

/** When a backup last left this computer, and where to (`saveBackupTo`). */
export const BACKUP_SAVED_ELSEWHERE_KEY = 'backups:lastSavedElsewhere';

export async function readBackupSavedElsewhere(): Promise<{
  at: string;
  file: string;
} | null> {
  const row = await prisma.syncState
    .findUnique({ where: { key: BACKUP_SAVED_ELSEWHERE_KEY } })
    .catch(logIgnored('dbBackups:readSavedElsewhere', null));
  const v = (row as any)?.valueJson;
  return v && typeof v.at === 'string' ? v : null;
}

/**
 * Make a backup and copy it into `folder` (a USB stick, a synced folder),
 * then read the copy back and check it, as for any backup.
 *
 * Backups are otherwise kept on the same disk as the ledger: a dead disk
 * took both. Started by a person here (File → Save Backup To…), or by
 * the automatic backups when an admin has switched them on
 * (`autoBackup.ts`).
 */
export async function saveBackupTo(
  folder: string,
  deps: {
    makeBackup?: () => Promise<{ ok: boolean; file?: string; error?: string }>;
  } = {},
): Promise<{
  ok: boolean;
  file?: string;
  error?: string;
}> {
  const made = await (deps.makeBackup ?? createDbBackupNow)();
  if (!made.ok || !made.file) return made;
  return copyBackupTo(made.file, folder);
}

/**
 * Copy a checked backup into `folder`, push it to the device, read it back
 * and check it, and record it as saved off this computer.
 */
export async function copyBackupTo(
  file: string,
  folder: string,
): Promise<{ ok: boolean; file?: string; error?: string }> {
  const dest = join(folder, file.split(/[\\/]/).pop() as string);
  try {
    // Pushed to the device: a USB stick pulled out early keeps nothing.
    await copyFileDurably(file, dest);
  } catch (e: any) {
    return {
      ok: false,
      error: `The backup could not be written to ${folder}: ${String(e?.message || e)}`,
    };
  }
  const verdict = await checkLedgerFileAside(dest, openLedgerEncryptionKey());
  if (!verdict.ok) {
    try {
      fs.unlinkSync(dest);
    } catch {
      // reported as failed either way
    }
    return {
      ok: false,
      error: `The copy in ${folder} did not pass its check and was removed. ${verdict.detail}`,
    };
  }
  try {
    saveKeyFileBeside(folder);
  } catch (e: any) {
    return {
      ok: false,
      error: `The backup is in ${folder}, but the key file it needs could not be written: ${String(e?.message || e)}`,
    };
  }
  await prisma.syncState
    .upsert({
      where: { key: BACKUP_SAVED_ELSEWHERE_KEY },
      create: {
        key: BACKUP_SAVED_ELSEWHERE_KEY,
        valueJson: { at: new Date().toISOString(), file: dest } as any,
      },
      update: {
        valueJson: { at: new Date().toISOString(), file: dest } as any,
      },
    })
    .catch(logIgnored('dbBackups:recordSavedElsewhere', null));
  return { ok: true, file: dest };
}
