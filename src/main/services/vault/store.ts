import fs from 'node:fs';
import path from 'node:path';
import type { WrappedKey } from './crypto';
import { writeFileDurably } from '../durableFile';
import { replaceFile } from './replaceFile';

export const VAULT_VERSION = 2 as const;

export type VaultUnlockMode = 'os' | 'passphrase';

export type VaultOsWrap = {
  provider: 'safeStorage';
  blob: string;
};

export type VaultFile = {
  version: 1 | typeof VAULT_VERSION;
  /** Older files only. New files do not write this wrap. */
  passphrase?: WrappedKey;
  recovery: WrappedKey;
  unlockMode?: VaultUnlockMode;
  os?: VaultOsWrap;
  /**
   * The recovery key itself, wrapped by the OS like the till key, until the
   * owner confirms having saved it. It used to be in memory only: a till
   * closed on that screen never showed it again, and nobody could open the
   * ledger or its backups once that PC was gone.
   */
  unsavedRecovery?: string;
};

export function vaultFilePath(userData: string): string {
  return path.join(userData, 'vault.json');
}

function isWrapped(value: unknown): value is WrappedKey {
  if (!value || typeof value !== 'object') return false;
  const row = value as WrappedKey;
  return Boolean(row.ct && row.iv && row.kdf?.salt);
}

export function effectiveUnlockMode(vault: VaultFile): VaultUnlockMode {
  if (vault.os?.blob) return 'os';
  if (vault.unlockMode === 'passphrase') return 'passphrase';
  return 'os';
}

/**
 * Staging copy written by first-time encryption before the plaintext ledger
 * is touched, so the key is on disk before anything depends on it.
 */
export function pendingVaultFilePath(userData: string): string {
  return path.join(userData, 'vault.pending.json');
}

export function readVaultFileAt(file: string): VaultFile | null {
  if (!fs.existsSync(file)) return null;
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8')) as VaultFile;
    if (parsed?.version !== 1 && parsed?.version !== 2) return null;
    if (!isWrapped(parsed.recovery)) return null;
    if (parsed.version === 1 && !isWrapped(parsed.passphrase)) return null;
    if (parsed.passphrase && !isWrapped(parsed.passphrase)) return null;
    const os =
      parsed.os?.provider === 'safeStorage' && parsed.os.blob
        ? { provider: 'safeStorage' as const, blob: String(parsed.os.blob) }
        : undefined;
    return {
      version: parsed.version,
      passphrase: parsed.passphrase,
      recovery: parsed.recovery,
      unlockMode: parsed.unlockMode,
      os,
      unsavedRecovery: parsed.unsavedRecovery
        ? String(parsed.unsavedRecovery)
        : undefined,
    };
  } catch {
    return null;
  }
}

export function readVaultFile(userData: string): VaultFile | null {
  const file = vaultFilePath(userData);
  // A write cut short on a platform where the swap is not atomic leaves the
  // complete new copy beside it.
  return readVaultFileAt(file) ?? readVaultFileAt(`${file}.tmp`);
}

export function readPendingVaultFile(userData: string): VaultFile | null {
  return readVaultFileAt(pendingVaultFilePath(userData));
}

function writeVaultBody(file: string, vault: VaultFile): void {
  const body: VaultFile = {
    version: VAULT_VERSION,
    recovery: vault.recovery,
    unlockMode: effectiveUnlockMode(vault),
  };
  if (vault.passphrase) body.passphrase = vault.passphrase;
  if (vault.os?.blob) body.os = vault.os;
  if (vault.unsavedRecovery) body.unsavedRecovery = vault.unsavedRecovery;
  writeFileDurably(file, `${JSON.stringify(body, null, 2)}\n`);
}

export function writeVaultFile(userData: string, vault: VaultFile): void {
  writeVaultBody(vaultFilePath(userData), vault);
}

export function writePendingVaultFile(
  userData: string,
  vault: VaultFile,
): void {
  writeVaultBody(pendingVaultFilePath(userData), vault);
}

/** The staged key becomes the vault. */
export function promotePendingVaultFile(userData: string): void {
  replaceFile(pendingVaultFilePath(userData), vaultFilePath(userData));
}

export function clearPendingVaultFile(userData: string): void {
  try {
    fs.unlinkSync(pendingVaultFilePath(userData));
  } catch {
    // already gone
  }
}
