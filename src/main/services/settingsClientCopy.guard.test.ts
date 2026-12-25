/**
 * `readClientSettings()` in `index.ts` leaves the LAN secret and the fiscal
 * token out, so it is only good for an answer to a window. Used for work, a
 * cash declaration had no token to send; saved back, it erased both secrets.
 */
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const src = fs.readFileSync(path.resolve(__dirname, '../index.ts'), 'utf8');

/** The body of one `ipcHandle('<channel>', …)`. */
function handler(channel: string): string {
  const start = src.indexOf(`ipcHandle('${channel}'`);
  expect(start, channel).toBeGreaterThan(-1);
  const next = src.indexOf("\nipcHandle('", start + 1);
  return src.slice(start, next === -1 ? undefined : next);
}

describe('the settings copy for windows', () => {
  it('is used only to answer the settings channels', () => {
    const channels = [
      ...src.matchAll(
        /await readClientSettings\(\)|return readClientSettings\(\)/g,
      ),
    ].map((m) => {
      const before = src.slice(0, m.index);
      return /.*ipcHandle\('([^']+)'/s.exec(before)?.[1];
    });
    expect(channels).toEqual([
      'settings:get',
      'settings:update',
      'settings:setPrinter',
    ]);
  });

  it('is never what a cash declaration or a printer change works from', () => {
    expect(handler('fiscal:declareCash')).toContain(
      'declareCash((await coreServices.readSettings())',
    );
    const setPrinter = handler('settings:setPrinter');
    expect(setPrinter).toContain('coreServices.updateSettings(');
    expect(setPrinter).not.toContain('syncState');
  });
});
