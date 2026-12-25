/**
 * The encrypted ledger's one connection.
 *
 * The libSQL client behind Prisma's adapter hands its connection over to
 * each transaction and opens a new one for whatever follows. After its first
 * sale a till ran without its settings: 2 MB of page cache instead of 32 MB,
 * no wait for a lock, temporary data on disk. The old connections stayed
 * open until the garbage collector came by: 1,500 sales and Sends left
 * 1,500 files open, where macOS allows an app 256.
 *
 * The adapter already runs one statement or one transaction at a time, so
 * they can all share a connection.
 */
import { PrismaLibSQL } from '@prisma/adapter-libsql';
import { isSqliteBusy } from './sqliteBusy';

type Config = Parameters<PrismaLibSQL['createClient']>[0];
type Client = ReturnType<PrismaLibSQL['createClient']>;
type Statement = Parameters<Client['execute']>[0];

export class EncryptedLedger extends PrismaLibSQL {
  /** @param settings statements every connection starts with */
  constructor(
    config: Config,
    private readonly settings: readonly string[],
  ) {
    super(config);
  }

  override createClient(config: Config): Client {
    const connection = new LedgerConnection(
      () => super.createClient(config),
      this.settings,
    );
    // The adapter uses only these four of the client's methods.
    return connection as unknown as Client;
  }
}

class LedgerConnection {
  private client: Client;
  private configured = false;
  private spent = false;
  private closed = false;

  constructor(
    private readonly open: () => Client,
    private readonly settings: readonly string[],
  ) {
    this.client = open();
  }

  async execute(statement: Statement) {
    return this.run(await this.ready(), statement);
  }

  async executeMultiple(sql: string) {
    return (await this.ready()).executeMultiple(sql);
  }

  async transaction() {
    const client = await this.ready();
    await this.run(client, 'BEGIN');
    let active = true;
    return {
      execute: async (statement: Statement) => {
        if (!active) throw transactionClosed();
        try {
          return await this.run(client, statement);
        } catch (e) {
          // On a full or failing disk SQLite may roll back by itself. What
          // follows must not be saved without what came before.
          active = await inTransaction(client);
          throw e;
        }
      },
      commit: async () => {
        if (!active) throw transactionClosed();
        active = false;
        try {
          await this.run(client, 'COMMIT');
        } catch (e) {
          await this.run(client, 'ROLLBACK').catch(() => undefined);
          throw e;
        }
      },
      rollback: async () => {
        if (!active) return;
        active = false;
        await this.run(client, 'ROLLBACK');
      },
    };
  }

  close(): void {
    this.closed = true;
    this.client.close();
  }

  /**
   * The driver never finishes a statement that met a lock, and while one is
   * unfinished SQLite commits nothing on that connection: later sales look
   * saved and are gone at the next start. So such a connection is spent.
   */
  private async run(client: Client, statement: Statement) {
    try {
      return await client.execute(statement);
    } catch (e) {
      if (isSqliteBusy(e)) this.spent = true;
      throw e;
    }
  }

  private async ready(): Promise<Client> {
    if (this.closed) throw new Error('The encrypted ledger is closed');
    if (this.spent) {
      this.client.close();
      this.client = this.open();
      this.configured = false;
      this.spent = false;
    }
    if (!this.configured) {
      this.configured = true;
      for (const sql of this.settings) {
        await this.run(this.client, sql).catch((e: unknown) => {
          console.warn('[sqlite] pragma skipped on encrypted ledger:', sql, e);
        });
      }
    }
    return this.client;
  }
}

/** The driver does not say; only outside a transaction can one begin. */
async function inTransaction(client: Client): Promise<boolean> {
  try {
    await client.execute('BEGIN');
    await client.execute('ROLLBACK');
    return false;
  } catch {
    return true;
  }
}

/** The error the driver itself raises. */
function transactionClosed(): Error {
  return Object.assign(new Error('The transaction is closed'), {
    code: 'TRANSACTION_CLOSED',
  });
}
