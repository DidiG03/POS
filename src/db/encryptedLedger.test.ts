import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { EncryptedLedger } from './encryptedLedger';
import { sqliteFileUrl } from './sqliteUrl';

const SETTINGS = [
  'PRAGMA journal_mode=WAL;',
  'PRAGMA foreign_keys=ON;',
  'PRAGMA cache_size=-4321;',
];

type Ledger = Awaited<ReturnType<EncryptedLedger['connect']>>;

let dir: string;
let ledger: Ledger;
/** Another program with the same file open. */
let other: Ledger;

const open = () =>
  new EncryptedLedger(
    {
      url: sqliteFileUrl(path.join(dir, 'pos.db')),
      encryptionKey: 'ab'.repeat(32),
    },
    SETTINGS,
  ).connect();

const query = (sql: string) => ({ sql, args: [], argTypes: [] });
const write = (sql: string, to: Pick<Ledger, 'executeRaw'> = ledger) =>
  to.executeRaw(query(sql));
const read = async (sql: string, from = ledger) =>
  (await from.queryRaw(query(sql))).rows.map((row) => row[0]);
const savedSales = () => read('SELECT id FROM sale', other);

beforeEach(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'encrypted-ledger-'));
  ledger = await open();
  await ledger.executeScript(`
    CREATE TABLE sale (id INTEGER PRIMARY KEY);
    CREATE TABLE payment (
      saleId INTEGER REFERENCES sale(id) DEFERRABLE INITIALLY DEFERRED
    );
  `);
  other = await open();
});
afterEach(async () => {
  await ledger.dispose();
  await other.dispose();
  fs.rmSync(dir, { recursive: true, force: true });
});

describe('the encrypted ledger connection', () => {
  it('is the same one, with its settings, after a transaction', async () => {
    await write('CREATE TEMP TABLE here (id INTEGER)');

    const tx = await ledger.startTransaction();
    await write('INSERT INTO sale VALUES (1)', tx);
    await tx.commit();

    expect(await read('SELECT count(*) FROM here')).toEqual([0]);
    expect(await read('PRAGMA cache_size')).toEqual([-4321]);
    expect(await savedSales()).toEqual([1]);
  });

  it('keeps nothing of a transaction that is rolled back', async () => {
    const tx = await ledger.startTransaction();
    await write('INSERT INTO sale VALUES (1)', tx);
    await tx.rollback();

    expect(await read('SELECT id FROM sale')).toEqual([]);
  });

  it('goes on after a statement fails inside a transaction', async () => {
    const tx = await ledger.startTransaction();
    await write('INSERT INTO sale VALUES (1)', tx);
    await expect(write('INSERT INTO sale VALUES (1)', tx)).rejects.toThrow();
    await write('INSERT INTO sale VALUES (2)', tx);
    await tx.commit();

    expect(await savedSales()).toEqual([1, 2]);
  });

  it('saves nothing more once SQLite has ended the transaction', async () => {
    const tx = await ledger.startTransaction();
    await write('INSERT INTO sale VALUES (1)', tx);
    await expect(
      write('INSERT OR ROLLBACK INTO sale VALUES (1)', tx),
    ).rejects.toThrow();
    await expect(write('INSERT INTO sale VALUES (2)', tx)).rejects.toThrow();
    await expect(tx.commit()).rejects.toThrow('The transaction is closed');

    expect(await savedSales()).toEqual([]);
  });

  it('saves what follows a commit that failed', async () => {
    const tx = await ledger.startTransaction();
    await write('INSERT INTO payment VALUES (99)', tx);
    await expect(tx.commit()).rejects.toThrow(/FOREIGN KEY/);
    await write('INSERT INTO sale VALUES (3)');

    expect(await savedSales()).toEqual([3]);
    expect(await read('SELECT saleId FROM payment', other)).toEqual([]);
  });
});

describe('after another program had the ledger locked', () => {
  const whileLocked = async (fn: () => Promise<unknown>) => {
    const lock = await other.startTransaction();
    await write('INSERT INTO sale VALUES (100)', lock);
    await expect(fn()).rejects.toThrow('SocketTimeout');
    await lock.rollback();
  };

  it('a single write is really saved, with the settings back', async () => {
    await whileLocked(() => write('INSERT INTO sale VALUES (1)'));
    await write('INSERT INTO sale VALUES (2)');

    expect(await savedSales()).toEqual([2]);
    expect(await read('PRAGMA cache_size')).toEqual([-4321]);
  });

  it('a transaction is really saved', async () => {
    await whileLocked(async () => {
      const tx = await ledger.startTransaction();
      try {
        await write('INSERT INTO sale VALUES (1)', tx);
      } finally {
        await tx.rollback();
      }
    });
    const tx = await ledger.startTransaction();
    await write('INSERT INTO sale VALUES (2)', tx);
    await tx.commit();

    expect(await savedSales()).toEqual([2]);
  });
});
