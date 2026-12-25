import fs from 'node:fs';
import path from 'node:path';
import { replaceFile } from './vault/replaceFile';

/**
 * Write a small file so a power cut leaves the old copy or the new one,
 * never half of one: the new copy goes to `<file>.tmp`, is pushed to the
 * disk, and only then takes the final name.
 *
 * Where the swap is not atomic (Windows, with the file held open) a cut can
 * leave only the complete `.tmp`, so readers fall back to it.
 */
export function writeFileDurably(file: string, contents: string): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  const fd = fs.openSync(tmp, 'w', 0o600);
  try {
    fs.writeSync(fd, contents);
    // On disk before the rename, or a power cut can leave an empty file
    // under the final name.
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  replaceFile(tmp, file);
}
