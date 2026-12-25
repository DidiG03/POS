/**
 * `checkLedgerFile` in a process of its own.
 *
 * Reading back a year of encrypted sales takes many seconds, and libSQL does
 * it synchronously. On the till's main thread every backup froze the screen
 * and every phone for that long. A damaged file can also crash the database
 * engine; here that ends the helper, not the till.
 */
import * as electron from 'electron';
import type { UtilityProcess } from 'electron';
import { checkLedgerFile, type LedgerFileVerdict } from './ledgerFileCheck';

async function startHelper(): Promise<UtilityProcess | null> {
  // Tests and scripts have no Electron around them.
  if (!('utilityProcess' in electron)) return null;
  const { default: entry } = await import('./ledgerCheckProcess?modulePath');
  return electron.utilityProcess.fork(entry, [], {
    serviceName: 'OneTap backup check',
  });
}

/** The helper's verdict, or null when it never got as far as the file. */
export function verdictFrom(
  helper: Pick<UtilityProcess, 'on' | 'postMessage' | 'kill'>,
  file: string,
  encryptionKey?: string | null,
): Promise<LedgerFileVerdict | null> {
  return new Promise((resolve) => {
    let started = false;
    helper.on('message', (message: 'ready' | LedgerFileVerdict) => {
      if (message === 'ready') {
        started = true;
        helper.postMessage({ file, encryptionKey });
        return;
      }
      resolve(message);
      helper.kill();
    });
    helper.on('exit', (code) =>
      resolve(
        started
          ? {
              ok: false,
              reason: 'unreadable',
              detail: `Reading the file stopped the database engine (code ${code}).`,
            }
          : null,
      ),
    );
  });
}

export async function checkLedgerFileAside(
  file: string,
  encryptionKey?: string | null,
): Promise<LedgerFileVerdict> {
  const helper = await startHelper().catch((e) => {
    console.warn('[backup] could not start the check helper:', e);
    return null;
  });
  const verdict = helper && (await verdictFrom(helper, file, encryptionKey));
  // Slower for everyone else, but a backup is never left unchecked.
  return verdict ?? checkLedgerFile(file, encryptionKey);
}
