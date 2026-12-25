/**
 * What it takes to open a backup once this till's own disk is gone.
 *
 * The owner's recovery key does not open a ledger by itself: it opens the
 * wrapped key in `vault.json`. Backups went to USB sticks without that file,
 * so with the till's disk dead nobody could open them, recovery key or not.
 * Every folder with encrypted backups now also gets a key file: the part of
 * `vault.json` the recovery key opens, and nothing else. Without the
 * recovery key (128 random bits) it is of no use to anyone.
 */
import fs from 'node:fs';
import path from 'node:path';
import { writeFileDurably } from '../durableFile';
import { dekToEncryptionKey, recoveryKeyToBytes, unwrapKey } from './crypto';
import { unwrapDekFromOs } from './osUnlock';
import {
  VAULT_VERSION,
  readVaultFile,
  readVaultFileAt,
  type VaultFile,
} from './store';

/** Key files, and the vault files of a till someone copied by hand. */
const KEY_FILES = /^(OneTap-backup-key-|vault).*\.json$/i;

const NOTE =
  'Needed, together with the recovery key, to open the OneTap backups in this folder. Keep it with them.';

function vaultsIn(folder: string): VaultFile[] {
  let names: string[];
  try {
    names = fs.readdirSync(folder);
  } catch {
    return [];
  }
  return names
    .filter((name) => KEY_FILES.test(name))
    .flatMap((name) => readVaultFileAt(path.join(folder, name)) ?? []);
}

function writeKeyFile(folder: string, { recovery }: VaultFile): void {
  // Named after its salt: a till always writes the same file, and the
  // backups of two tills can share a folder.
  const id = recovery.kdf.salt.slice(0, 8);
  const file = path.join(folder, `OneTap-backup-key-${id}.json`);
  if (readVaultFileAt(file)) return;
  const body = { version: VAULT_VERSION, note: NOTE, recovery };
  writeFileDurably(file, `${JSON.stringify(body, null, 2)}\n`);
}

/** Put this till's key file beside its backups in `folder`. */
export function saveBackupKeyFile(folder: string, userData: string): void {
  const vault = readVaultFile(userData);
  if (vault) writeKeyFile(folder, vault);
}

/** Copy the key files that lie beside a backup along with it. */
export function bringKeyFiles(from: string, to: string): void {
  for (const vault of vaultsIn(from)) writeKeyFile(to, vault);
}

/** The ledger keys this recovery key opens, from the key files in `folder`. */
export async function keysFromRecoveryKey(
  recoveryKey: string,
  folder: string,
): Promise<string[]> {
  const secret = recoveryKeyToBytes(recoveryKey);
  if (!secret) return [];
  const keys: string[] = [];
  for (const vault of vaultsIn(folder)) {
    const dek = await unwrapKey(secret, vault.recovery);
    if (dek) keys.push(dekToEncryptionKey(dek));
  }
  return keys;
}

/**
 * The keys this till used before. Switching Disk protection off and on
 * makes a new key; the old vault file is kept, and this computer's login
 * still opens it.
 */
export function keysOfEarlierVaults(userData: string): string[] {
  return vaultsIn(userData).flatMap((vault) => {
    const dek = vault.os?.blob ? unwrapDekFromOs(vault.os.blob) : null;
    return dek ? dekToEncryptionKey(dek) : [];
  });
}
