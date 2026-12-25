/// <reference types="electron-vite/node" />
/**
 * Entry of the helper process behind `ledgerCheckAside.ts`: reads one ledger
 * file from end to end and answers with the verdict. The file's key arrives
 * as a message, so it is in no command line and no environment.
 */
import { checkLedgerFile } from './ledgerFileCheck';

process.parentPort.once('message', ({ data }) => {
  void checkLedgerFile(data.file, data.encryptionKey).then((verdict) =>
    process.parentPort.postMessage(verdict),
  );
});
process.parentPort.postMessage('ready');
