import fs from 'node:fs';
import path from 'node:path';
import {
  disconnectPrisma,
  getOpenSqliteMode,
  openEncryptedSqlite,
  openPlainSqlite,
  resolveSqliteFilePath,
} from '@db/client';
import {
  DEFAULT_KDF,
  dekToEncryptionKey,
  generateDek,
  generateRecoveryKey,
  recoveryKeyToBytes,
  unwrapKey,
  wrapKey,
  type Argon2Params,
  type WrappedKey,
} from './crypto';
import {
  isOsUnlockAvailable,
  unwrapDekFromOs,
  unwrapTextFromOs,
  wrapDekForOs,
  wrapTextForOs,
} from './osUnlock';
import { secureDelete, secureDeleteSqliteGroup } from './secureDelete';
import {
  VAULT_VERSION,
  clearPendingVaultFile,
  effectiveUnlockMode,
  promotePendingVaultFile,
  readPendingVaultFile,
  readVaultFile,
  vaultFilePath,
  writePendingVaultFile,
  writeVaultFile,
  type VaultFile,
} from './store';
import {
  copySqliteDatabase,
  encryptPlaintextSqlite,
  isPlaintextSqlite,
  looksLikeSqliteCiphertext,
  openLibsql,
  proveCopy,
  sqliteIntegrityCheck,
  verifyEncryptedSqlite,
} from './sqliteCipher';
import {
  clearDiskProtectionOff,
  isDiskProtectionOff,
  writeDiskProtectionOff,
} from './protectionOff';
import { replaceFile } from './replaceFile';

export type VaultState = 'disabled' | 'setup' | 'locked' | 'open' | 'broken';

export type VaultStatus = {
  state: VaultState;
  unlockMode?: 'os' | 'disabled';
  osAvailable?: boolean;
  recoveryKey?: string;
};

export type VaultPrefs = {
  state: VaultState;
  unlockMode: 'os' | 'disabled';
  osAvailable: boolean;
  /** The owner turned Disk protection off (kept off across restarts). */
  protectionOff: boolean;
  /** Which engine has the ledger open right now. */
  ledger: 'plain' | 'encrypted' | 'none';
};

export type VaultActionResult =
  | { ok: true; recoveryKey?: string }
  | { ok: false; error: string };

let unlockedDek: Buffer | null = null;
let pendingRecoveryKey: string | null = null;
let vaultOp: Promise<unknown> = Promise.resolve();

function withVaultOp<T>(fn: () => Promise<T>): Promise<T> {
  const run = vaultOp.then(fn, fn);
  vaultOp = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

/**
 * The key of the ledger that is open now, or null when it is not
 * encrypted (or still locked). For checking a backup file made by this
 * till; never sent anywhere.
 */
export function openLedgerEncryptionKey(): string | null {
  return unlockedDek ? dekToEncryptionKey(unlockedDek) : null;
}

export function isVaultRequired(): boolean {
  const flag = String(process.env.POS_VAULT || '').trim();
  if (flag === '0') return false;
  if (flag === '1') return true;
  return false;
}

export function vaultUserData(): string {
  const fromEnv = String(process.env.POS_USER_DATA || '').trim();
  if (fromEnv) return fromEnv;
  return process.cwd();
}

export function peekPendingRecoveryKey(): string | null {
  return pendingRecoveryKey;
}

/** The owner has saved the recovery key: stop keeping and showing it. */
export function ackPendingRecoveryKey(userData = vaultUserData()): void {
  pendingRecoveryKey = null;
  try {
    const vault = readVaultFile(userData);
    if (!vault?.unsavedRecovery) return;
    writeVaultFile(userData, { ...vault, unsavedRecovery: undefined });
  } catch (e) {
    console.error('[vault] the recovery key will be shown again:', e);
  }
}

export function getVaultPrefs(opts?: {
  userData?: string;
  dbFile?: string;
}): VaultPrefs {
  const status = getVaultStatus(opts);
  return {
    state: status.state,
    unlockMode: status.unlockMode || 'disabled',
    osAvailable: Boolean(status.osAvailable),
    protectionOff: isDiskProtectionOff(opts?.userData ?? vaultUserData()),
    ledger: getOpenSqliteMode(),
  };
}

export function getVaultStatus(opts?: {
  userData?: string;
  dbFile?: string;
}): VaultStatus {
  const osAvailable = isOsUnlockAvailable();
  if (!isVaultRequired()) {
    return {
      state: 'disabled',
      unlockMode: 'disabled',
      osAvailable,
    };
  }
  const userData = opts?.userData ?? vaultUserData();
  const dbFile = opts?.dbFile ?? resolveSqliteFilePath();
  adoptPendingVault(userData, dbFile);
  const vault = readVaultFile(userData);
  const extras = {
    osAvailable,
    unlockMode: 'os' as const,
    recoveryKey: pendingRecoveryKey || undefined,
  };
  if (unlockedDek) return { state: 'open', ...extras };
  const encrypted = looksLikeSqliteCiphertext(dbFile);
  if (!vault && encrypted) return { state: 'broken', ...extras };
  if (!vault) return { state: 'setup', ...extras };
  return { state: 'locked', ...extras };
}

/**
 * First-time encryption stages its key in vault.pending.json before the
 * plaintext ledger is replaced. If the till stopped after the ledger was
 * encrypted but before the vault was promoted, that staged file is the only
 * copy of the key: make it the vault. Beside a plaintext ledger it is just
 * an abandoned setup and is left for setup to discard.
 */
function adoptPendingVault(userData: string, dbFile: string): void {
  try {
    if (readVaultFile(userData)) return;
    if (!readPendingVaultFile(userData)) return;
    if (!looksLikeSqliteCiphertext(dbFile)) return;
    promotePendingVaultFile(userData);
    console.warn(
      '[vault] adopted the staged vault left by an interrupted setup',
    );
  } catch (e) {
    console.error('[vault] could not adopt the staged vault:', e);
  }
}

/** Older layouts, or a wrap kept only because the OS store was missing. */
function vaultNeedsRewrite(vault: VaultFile): boolean {
  return (
    vault.version !== VAULT_VERSION ||
    Boolean(vault.passphrase) ||
    vault.unlockMode !== 'os'
  );
}

function persistVault(userData: string, vault: VaultFile, dek: Buffer): void {
  const osBlob = wrapDekForOs(dek) || vault.os?.blob;
  const next: VaultFile = {
    version: 2,
    recovery: vault.recovery,
    unlockMode: 'os',
    os: osBlob ? { provider: 'safeStorage', blob: osBlob } : undefined,
    unsavedRecovery: vault.unsavedRecovery,
  };
  // Keep an older wrap only while this PC cannot store the key itself.
  if (!osBlob && vault.passphrase) {
    next.passphrase = vault.passphrase;
    next.unlockMode = 'passphrase';
  }
  writeVaultFile(userData, next);
}

/** Opens vault files written before the device secret was removed. */
async function unwrapLegacyWrap(
  secret: string,
  wrapped: WrappedKey,
): Promise<Buffer | null> {
  const raw = String(secret || '');
  const candidates = [
    raw.normalize('NFC').trim(),
    raw,
    raw.trim(),
    raw.normalize('NFD').trim(),
    raw.normalize('NFC'),
  ];
  const seen = new Set<string>();
  for (const candidate of candidates) {
    if (!candidate || seen.has(candidate)) continue;
    seen.add(candidate);
    const dek = await unwrapKey(candidate, wrapped);
    if (dek) return dek;
  }
  return null;
}

async function openWithDek(
  dbFile: string,
  dek: Buffer,
  openPrisma: boolean,
): Promise<void> {
  await materializeEncryptedDb(dbFile, dekToEncryptionKey(dek));
  if (openPrisma) {
    await openEncryptedSqlite(dbFile, dekToEncryptionKey(dek));
  }
  unlockedDek = dek;
}

function vaultOpError(e: unknown): string {
  const msg = String((e as Error)?.message || e || 'unlock_failed');
  console.error('[vault]', msg);
  return 'unlock_failed';
}

function discardIncompleteVault(userData: string, dbFile: string): void {
  for (const file of [
    vaultFilePath(userData),
    `${vaultFilePath(userData)}.tmp`,
  ]) {
    try {
      fs.unlinkSync(file);
    } catch {
      // ignore
    }
  }
  clearPendingVaultFile(userData);
  secureDelete(`${dbFile}.encrypted-new`);
}

export async function setupVaultWithOs(opts?: {
  userData?: string;
  dbFile?: string;
  kdf?: Argon2Params;
  openPrisma?: boolean;
}): Promise<VaultActionResult> {
  return withVaultOp(() => setupVaultWithOsOp(opts));
}

async function setupVaultWithOsOp(opts?: {
  userData?: string;
  dbFile?: string;
  kdf?: Argon2Params;
  openPrisma?: boolean;
}): Promise<VaultActionResult> {
  if (!isOsUnlockAvailable()) return { ok: false, error: 'os_unavailable' };
  const userData = opts?.userData ?? vaultUserData();
  const dbFile = opts?.dbFile ?? resolveSqliteFilePath();
  adoptPendingVault(userData, dbFile);
  if (readVaultFile(userData)) {
    if (looksLikeSqliteCiphertext(dbFile)) {
      return { ok: false, error: 'already_setup' };
    }
    discardIncompleteVault(userData, dbFile);
  }

  const dek = generateDek();
  const recoveryKey = generateRecoveryKey();
  const recoveryBytes = recoveryKeyToBytes(recoveryKey);
  if (!recoveryBytes) return { ok: false, error: 'recovery_failed' };
  const kdf = opts?.kdf ?? DEFAULT_KDF;
  const osBlob = wrapDekForOs(dek);
  if (!osBlob) return { ok: false, error: 'os_unavailable' };
  const vault: VaultFile = {
    version: 2,
    recovery: await wrapKey(recoveryBytes, dek, kdf),
    unlockMode: 'os',
    os: { provider: 'safeStorage', blob: osBlob },
    unsavedRecovery: wrapTextForOs(recoveryKey) ?? undefined,
  };

  // The key goes to disk before the plaintext ledger is encrypted and
  // shredded. Writing it afterwards meant a power cut, or a failed write
  // (disk full), left an encrypted ledger whose only key was gone.
  const wasEncrypted = looksLikeSqliteCiphertext(dbFile);
  try {
    writePendingVaultFile(userData, vault);
  } catch (e) {
    clearPendingVaultFile(userData);
    return { ok: false, error: vaultOpError(e) };
  }
  try {
    await openWithDek(dbFile, dek, opts?.openPrisma !== false);
    promotePendingVaultFile(userData);
    shredPlaintextSidecars(userData, dbFile);
    pendingRecoveryKey = recoveryKey;
    return { ok: true, recoveryKey };
  } catch (e) {
    unlockedDek = null;
    if (!wasEncrypted && looksLikeSqliteCiphertext(dbFile)) {
      // This setup already encrypted the ledger with `dek`; keep its key.
      try {
        promotePendingVaultFile(userData);
      } catch (promoteErr) {
        console.error('[vault] could not keep the new key:', promoteErr);
      }
      pendingRecoveryKey = recoveryKey;
    } else {
      discardIncompleteVault(userData, dbFile);
    }
    return { ok: false, error: vaultOpError(e) };
  }
}

export async function tryUnlockWithOs(opts?: {
  userData?: string;
  dbFile?: string;
  openPrisma?: boolean;
}): Promise<boolean> {
  const userData = opts?.userData ?? vaultUserData();
  const dbFile = opts?.dbFile ?? resolveSqliteFilePath();
  adoptPendingVault(userData, dbFile);
  const vault = readVaultFile(userData);
  if (!vault || effectiveUnlockMode(vault) !== 'os' || !vault.os?.blob) {
    return false;
  }
  const dek = unwrapDekFromOs(vault.os.blob);
  if (!dek) return false;
  try {
    await openWithDek(dbFile, dek, opts?.openPrisma !== false);
  } catch {
    unlockedDek = null;
    return false;
  }
  if (vault.unsavedRecovery) {
    pendingRecoveryKey = unwrapTextFromOs(vault.unsavedRecovery);
  }
  // Rewriting vault.json on every start put the ledger key at risk of a
  // power cut on every boot; only migrate files that need it.
  if (vaultNeedsRewrite(vault)) {
    try {
      persistVault(userData, vault, dek);
    } catch (e) {
      console.error('[vault] persist after unlock failed:', e);
    }
  }
  return true;
}

export async function bootstrapVault(opts?: {
  userData?: string;
  dbFile?: string;
  kdf?: Argon2Params;
  openPrisma?: boolean;
}): Promise<void> {
  if (!isVaultRequired()) return;
  if (unlockedDek) return;
  if (await tryUnlockWithOs(opts)) return;
  // A missing vault stays on the setup screen until the owner encrypts it.
}

export async function unlockVault(
  secret: string,
  opts?: { userData?: string; dbFile?: string; openPrisma?: boolean },
): Promise<VaultActionResult> {
  return withVaultOp(() => unlockVaultOp(secret, opts));
}

async function unlockVaultOp(
  secret: string,
  opts?: { userData?: string; dbFile?: string; openPrisma?: boolean },
): Promise<VaultActionResult> {
  if (unlockedDek) return { ok: true };
  const userData = opts?.userData ?? vaultUserData();
  const dbFile = opts?.dbFile ?? resolveSqliteFilePath();
  adoptPendingVault(userData, dbFile);
  const vault = readVaultFile(userData);
  if (!vault) return { ok: false, error: 'missing_vault' };

  let recoveryDek: Buffer | null = null;
  try {
    const recoveryBytes = recoveryKeyToBytes(secret);
    recoveryDek = recoveryBytes
      ? await unwrapKey(recoveryBytes, vault.recovery)
      : null;
  } catch (e) {
    console.error('[vault] recovery unwrap failed:', e);
  }
  let legacyDek: Buffer | null = null;
  if (!recoveryDek && vault.passphrase) {
    try {
      legacyDek = await unwrapLegacyWrap(secret, vault.passphrase);
    } catch (e) {
      console.error('[vault] legacy unwrap failed:', e);
    }
  }
  const dek = recoveryDek || legacyDek;
  if (!dek) return { ok: false, error: 'wrong_secret' };

  try {
    await openWithDek(dbFile, dek, opts?.openPrisma !== false);
  } catch (e) {
    unlockedDek = null;
    return { ok: false, error: vaultOpError(e) };
  }
  try {
    // Whoever typed the recovery key has it.
    const known = recoveryDek
      ? { ...vault, unsavedRecovery: undefined }
      : vault;
    persistVault(userData, known, dek);
  } catch (e) {
    // The ledger is already open. Rewriting vault.json (OS Keychain wrap)
    // must not send the owner back to "could not open the till".
    console.error('[vault] persist after unlock failed:', e);
  }
  return { ok: true };
}

export async function setVaultUnlockMode(opts?: {
  userData?: string;
}): Promise<VaultActionResult> {
  if (!unlockedDek) return { ok: false, error: 'locked' };
  if (!isOsUnlockAvailable()) return { ok: false, error: 'os_unavailable' };
  const userData = opts?.userData ?? vaultUserData();
  const vault = readVaultFile(userData);
  if (!vault) return { ok: false, error: 'missing_vault' };
  persistVault(userData, vault, unlockedDek);
  return { ok: true };
}

export function lockVaultForTests(): void {
  unlockedDek = null;
  pendingRecoveryKey = null;
}

async function materializeEncryptedDb(
  dbFile: string,
  encryptionKey: string,
): Promise<void> {
  fs.mkdirSync(path.dirname(dbFile), { recursive: true });

  if (looksLikeSqliteCiphertext(dbFile)) {
    const ok = await verifyEncryptedSqlite(dbFile, encryptionKey);
    if (!ok) throw new Error('Encrypted database does not match this vault');
    return;
  }

  if (!fs.existsSync(dbFile) || fs.statSync(dbFile).size === 0) {
    try {
      if (fs.existsSync(dbFile)) fs.unlinkSync(dbFile);
    } catch {
      // ignore
    }
    const client = openLibsql(dbFile, encryptionKey);
    try {
      await client.execute(
        'CREATE TABLE IF NOT EXISTS _vault_init (id INTEGER PRIMARY KEY)',
      );
      await client.execute('DROP TABLE IF EXISTS _vault_init');
    } finally {
      try {
        client.close();
      } catch {
        // ignore
      }
    }
    return;
  }

  if (!isPlaintextSqlite(dbFile)) {
    throw new Error('Database file is not a readable SQLite database');
  }

  const dest = `${dbFile}.encrypted-new`;
  await encryptPlaintextSqlite({
    sourceFile: dbFile,
    destFile: dest,
    encryptionKey,
  });
  // The original is shredded below, so the copy is read back in full first.
  try {
    await proveCopy(dbFile, undefined, dest, encryptionKey);
  } catch (e) {
    secureDelete(dest);
    throw e;
  }

  const leftover = `${dbFile}.plaintext-old`;
  try {
    if (fs.existsSync(leftover)) secureDelete(leftover);
    fs.renameSync(dbFile, leftover);
  } catch {
    fs.copyFileSync(dbFile, leftover);
    try {
      fs.unlinkSync(dbFile);
    } catch {
      // Windows may still hold the plaintext; replaceFile copies over it.
    }
  }
  secureDelete(`${dbFile}-wal`);
  secureDelete(`${dbFile}-shm`);
  replaceFile(dest, dbFile);
  secureDeleteSqliteGroup(leftover);
}

/** Old plaintext clones would undo encryption if left next to the live DB. */
function shredPlaintextSidecars(userData: string, dbFile: string): void {
  const backups = path.join(userData, 'backups');
  try {
    if (fs.existsSync(backups)) {
      for (const name of fs.readdirSync(backups)) {
        if (!name.endsWith('.db')) continue;
        const file = path.join(backups, name);
        if (isPlaintextSqlite(file)) secureDeleteSqliteGroup(file);
      }
    }
  } catch {
    // ignore
  }

  const appData = String(process.env.POS_APP_DATA || '').trim();
  if (!appData) return;
  const current = path.resolve(dbFile);
  for (const folder of ['one-tap-pos', 'OneTap POS', 'one-tap-pos']) {
    const leftover = path.join(appData, folder, 'db', 'pos.db');
    if (path.resolve(leftover) === current) continue;
    if (isPlaintextSqlite(leftover)) secureDeleteSqliteGroup(leftover);
  }
}

// ---------------------------------------------------------------------------
// Ledger maintenance: "Check & repair" and "Turn off Disk protection".
//
// Both rebuild the ledger row by row into a new file with the live
// connection closed, prove the copy (integrity check + identical row counts
// per table) and only then swap it in. The old file is kept next to it.

export type LedgerMaintenanceResult =
  | {
      ok: true;
      /** integrity_check on the old file found problems (now rebuilt away). */
      issuesFound: boolean;
      issues: string[];
      rows: number;
      backupFile: string;
    }
  | { ok: false; error: string; detail?: string; issues?: string[] };

function fileStamp(now = new Date()): string {
  return now.toISOString().replace(/[-:]/g, '').replace(/\..*$/, '');
}

/** Move a SQLite file and its -wal/-shm next to it under a new name. */
function moveSqliteGroup(from: string, to: string): void {
  for (const suffix of ['', '-wal', '-shm']) {
    const src = `${from}${suffix}`;
    if (!fs.existsSync(src)) continue;
    const dest = `${to}${suffix}`;
    try {
      fs.renameSync(src, dest);
    } catch {
      fs.copyFileSync(src, dest);
      try {
        fs.unlinkSync(src);
      } catch {
        // ignore
      }
    }
  }
}

/**
 * A swap that failed after the live ledger was moved aside: put it back.
 * Reopening a missing file creates an empty ledger, and the till carried
 * on with no sales while the real ones sat in the backup.
 */
function restoreMovedLedger(dbFile: string, movedTo: string | null): void {
  if (!movedTo || fs.existsSync(dbFile) || !fs.existsSync(movedTo)) return;
  try {
    moveSqliteGroup(movedTo, dbFile);
  } catch (e) {
    console.error('[vault] could not put the ledger back:', e);
  }
}

function removeSqliteGroup(file: string): void {
  for (const suffix of ['', '-wal', '-shm']) {
    try {
      fs.unlinkSync(`${file}${suffix}`);
    } catch {
      // ignore
    }
  }
}

async function reopenLedger(
  dbFile: string,
  encryptionKey: string | undefined,
): Promise<void> {
  if (encryptionKey) {
    await openEncryptedSqlite(dbFile, encryptionKey);
  } else {
    process.env.POS_VAULT_LOCK = '';
    await openPlainSqlite();
  }
}

function describeError(e: unknown): string {
  return String((e as Error)?.message || e || 'unknown error')
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .slice(-1)[0]
    .slice(0, 300);
}

export async function repairLedger(opts?: {
  dbFile?: string;
}): Promise<LedgerMaintenanceResult> {
  return withVaultOp(() => repairLedgerOp(opts));
}

async function repairLedgerOp(opts?: {
  dbFile?: string;
}): Promise<LedgerMaintenanceResult> {
  const dbFile = opts?.dbFile ?? resolveSqliteFilePath();
  const mode = getOpenSqliteMode();
  if (mode === 'none') return { ok: false, error: 'locked' };
  const key =
    mode === 'encrypted'
      ? unlockedDek
        ? dekToEncryptionKey(unlockedDek)
        : null
      : undefined;
  if (key === null) return { ok: false, error: 'locked' };

  const rebuilt = `${dbFile}.repair-new`;
  let issues: string[] = [];
  let backup: string | null = null;
  // Requests that arrive meanwhile get POS_DB_LOCKED instead of opening the
  // file with the wrong engine.
  process.env.POS_VAULT_LOCK = '1';
  await disconnectPrisma();
  try {
    try {
      issues = await sqliteIntegrityCheck(dbFile, key);
    } catch (e) {
      issues = [describeError(e)];
    }
    await copySqliteDatabase({
      sourceFile: dbFile,
      sourceKey: key,
      destFile: rebuilt,
      destKey: key,
    });
    const rows = await proveCopy(dbFile, key, rebuilt, key);

    backup = `${dbFile}.before-repair-${fileStamp()}`;
    moveSqliteGroup(dbFile, backup);
    replaceFile(rebuilt, dbFile);
    await reopenLedger(dbFile, key);
    const issuesFound = !(issues.length === 1 && issues[0] === 'ok');
    console.log(
      `[vault] ledger rebuilt (${rows} rows, issues found: ${issuesFound}); old file kept as ${backup}`,
    );
    return {
      ok: true,
      issuesFound,
      issues: issuesFound ? issues.slice(0, 5) : [],
      rows,
      backupFile: path.basename(backup),
    };
  } catch (e) {
    console.error('[vault] ledger repair failed:', e);
    restoreMovedLedger(dbFile, backup);
    removeSqliteGroup(rebuilt);
    try {
      await reopenLedger(dbFile, key);
    } catch (reopenErr) {
      console.error('[vault] reopen after failed repair:', reopenErr);
    }
    return {
      ok: false,
      error: 'repair_failed',
      detail: describeError(e),
      issues: issues.slice(0, 5),
    };
  }
}

export async function disableDiskProtection(opts?: {
  userData?: string;
  dbFile?: string;
}): Promise<LedgerMaintenanceResult> {
  return withVaultOp(() => disableDiskProtectionOp(opts));
}

async function disableDiskProtectionOp(opts?: {
  userData?: string;
  dbFile?: string;
}): Promise<LedgerMaintenanceResult> {
  const userData = opts?.userData ?? vaultUserData();
  const dbFile = opts?.dbFile ?? resolveSqliteFilePath();
  if (getOpenSqliteMode() !== 'encrypted' || !unlockedDek) {
    return { ok: false, error: 'not_encrypted' };
  }
  const key = dekToEncryptionKey(unlockedDek);
  const plainNew = `${dbFile}.plain-new`;
  let issues: string[] = [];
  let encryptedBackup: string | null = null;
  process.env.POS_VAULT_LOCK = '1';
  await disconnectPrisma();
  try {
    try {
      issues = await sqliteIntegrityCheck(dbFile, key);
    } catch (e) {
      issues = [describeError(e)];
    }
    await copySqliteDatabase({
      sourceFile: dbFile,
      sourceKey: key,
      destFile: plainNew,
    });
    if (!isPlaintextSqlite(plainNew)) {
      throw new Error('the unencrypted copy was not written');
    }
    const rows = await proveCopy(dbFile, key, plainNew, undefined);

    const stamp = fileStamp();
    // Kept encrypted: it can still be opened with the recovery key and the
    // vault file saved beside it.
    encryptedBackup = `${dbFile}.encrypted-backup-${stamp}`;
    moveSqliteGroup(dbFile, encryptedBackup);
    replaceFile(plainNew, dbFile);
    const vaultBackup = path.join(userData, `vault-backup-${stamp}.json`);
    writeDiskProtectionOff(userData, {
      at: new Date().toISOString(),
      encryptedBackup: path.basename(encryptedBackup),
      vaultBackup: path.basename(vaultBackup),
    });
    try {
      if (fs.existsSync(vaultFilePath(userData))) {
        fs.renameSync(vaultFilePath(userData), vaultBackup);
      }
    } catch (e) {
      console.error('[vault] could not set vault.json aside:', e);
    }

    process.env.POS_VAULT = '0';
    unlockedDek = null;
    pendingRecoveryKey = null;
    await reopenLedger(dbFile, undefined);
    console.log(
      `[vault] Disk protection turned off (${rows} rows); encrypted copy kept as ${encryptedBackup}`,
    );
    const issuesFound = !(issues.length === 1 && issues[0] === 'ok');
    return {
      ok: true,
      issuesFound,
      issues: issuesFound ? issues.slice(0, 5) : [],
      rows,
      backupFile: path.basename(encryptedBackup),
    };
  } catch (e) {
    console.error('[vault] turning Disk protection off failed:', e);
    restoreMovedLedger(dbFile, encryptedBackup);
    removeSqliteGroup(plainNew);
    try {
      await reopenLedger(dbFile, key);
    } catch (reopenErr) {
      console.error('[vault] reopen after failed disable:', reopenErr);
    }
    return {
      ok: false,
      error: 'disable_failed',
      detail: describeError(e),
      issues: issues.slice(0, 5),
    };
  }
}

/**
 * Turn Disk protection back on: the till shows its encryption setup screen
 * (with a new recovery key) on the next start.
 */
export function enableDiskProtectionOnRestart(opts?: { userData?: string }): {
  ok: true;
  restartRequired: true;
} {
  clearDiskProtectionOff(opts?.userData ?? vaultUserData());
  return { ok: true, restartRequired: true };
}
