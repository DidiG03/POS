import { EventEmitter } from 'node:events';
import { describe, expect, it } from 'vitest';
import { verdictFrom } from './ledgerCheckAside';

function fakeHelper() {
  const events = new EventEmitter();
  const sent: unknown[] = [];
  let killed = 0;
  const helper = {
    on: (name: string, fn: (...args: any[]) => void) => events.on(name, fn),
    postMessage: (m: unknown) => sent.push(m),
    kill: () => {
      killed += 1;
      return true;
    },
  };
  return { helper: helper as any, events, sent, killed: () => killed };
}

describe('verdictFrom', () => {
  it('hands over the file and its key once the helper is up, then ends it', async () => {
    const h = fakeHelper();
    const verdict = verdictFrom(h.helper, '/backups/a.db', 'key');
    expect(h.sent).toEqual([]);
    h.events.emit('message', 'ready');
    expect(h.sent).toEqual([{ file: '/backups/a.db', encryptionKey: 'key' }]);
    h.events.emit('message', { ok: true });
    expect(await verdict).toEqual({ ok: true });
    expect(h.killed()).toBe(1);
  });

  it('calls a file that crashes the engine unreadable', async () => {
    const h = fakeHelper();
    const verdict = verdictFrom(h.helper, '/backups/bad.db');
    h.events.emit('message', 'ready');
    h.events.emit('exit', 139);
    expect(await verdict).toMatchObject({ ok: false, reason: 'unreadable' });
  });

  it('gives no verdict when the helper could not start', async () => {
    const h = fakeHelper();
    const verdict = verdictFrom(h.helper, '/backups/a.db');
    h.events.emit('exit', 1);
    expect(await verdict).toBeNull();
  });
});
