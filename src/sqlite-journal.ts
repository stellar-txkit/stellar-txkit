import Database from 'better-sqlite3';
import type { TransactionJournal, TransactionRecord, TransactionStatus } from './types.js';

const SCHEMA_VERSION = 1;

/**
 * Durable SQLite-backed transaction journal.
 *
 * The adapter stores transaction hashes and lifecycle metadata only. It never
 * accepts or persists signed XDR, secret keys, or wallet credentials.
 */
export class SqliteJournal implements TransactionJournal {
  readonly #db: Database.Database;
  #closed = false;

  constructor(path: string, options: { timeoutMs?: number } = {}) {
    if (typeof path !== 'string' || path.trim().length === 0) {
      throw new TypeError('SQLite database path must be a non-empty string.');
    }
    const timeoutMs = options.timeoutMs ?? 5_000;
    if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 0) {
      throw new RangeError('timeoutMs must be a non-negative safe integer.');
    }

    this.#db = new Database(path, { timeout: timeoutMs });
    this.#db.pragma('foreign_keys = ON');
    this.#db.pragma('busy_timeout = ' + timeoutMs);
    if (path !== ':memory:') this.#db.pragma('journal_mode = WAL');
    this.#migrate();
  }

  async get(hash: string): Promise<TransactionRecord | undefined> {
    this.#assertOpen();
    const row = this.#db.prepare('SELECT hash, status, created_at, updated_at, ledger, error FROM transactions WHERE hash = ?').get(hash) as TransactionRow | undefined;
    return row ? this.#toRecord(row) : undefined;
  }

  async put(record: TransactionRecord): Promise<void> {
    this.#assertOpen();
    this.#validateRecord(record);
    this.#db.prepare(`
      INSERT INTO transactions (hash, status, created_at, updated_at, ledger, error)
      VALUES (@hash, @status, @createdAt, @updatedAt, @ledger, @error)
      ON CONFLICT(hash) DO UPDATE SET
        status = excluded.status,
        updated_at = excluded.updated_at,
        ledger = excluded.ledger,
        error = excluded.error
    `).run({
      hash: record.hash,
      status: record.status,
      createdAt: record.createdAt,
      updatedAt: record.updatedAt,
      ledger: record.ledger ?? null,
      error: record.error ?? null,
    });
  }

  async list(options: { status?: TransactionStatus; limit?: number } = {}): Promise<TransactionRecord[]> {
    this.#assertOpen();
    if (options.limit !== undefined && (!Number.isSafeInteger(options.limit) || options.limit < 0)) {
      throw new RangeError('limit must be a non-negative safe integer.');
    }
    const rows = options.status === undefined
      ? this.#db.prepare('SELECT hash, status, created_at, updated_at, ledger, error FROM transactions ORDER BY updated_at DESC, hash ASC LIMIT ?').all(options.limit ?? -1)
      : this.#db.prepare('SELECT hash, status, created_at, updated_at, ledger, error FROM transactions WHERE status = ? ORDER BY updated_at DESC, hash ASC LIMIT ?').all(options.status, options.limit ?? -1);
    return (rows as TransactionRow[]).map((row) => this.#toRecord(row));
  }

  /** Close the underlying connection. Calls after close reject. */
  async close(): Promise<void> {
    if (!this.#closed) {
      this.#db.close();
      this.#closed = true;
    }
  }

  #migrate(): void {
    const current = this.#db.pragma('user_version', { simple: true }) as number;
    if (current > SCHEMA_VERSION) {
      this.#db.close();
      this.#closed = true;
      throw new Error(`SQLite journal schema version ${current} is newer than supported version ${SCHEMA_VERSION}.`);
    }
    if (current === 0) {
      this.#db.transaction(() => {
        this.#db.exec(`
          CREATE TABLE transactions (
            hash TEXT PRIMARY KEY NOT NULL,
            status TEXT NOT NULL CHECK (status IN ('pending', 'success', 'failed', 'not_found')),
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL,
            ledger INTEGER,
            error TEXT
          );
          CREATE INDEX transactions_status_updated_at
            ON transactions (status, updated_at DESC);
          PRAGMA user_version = ${SCHEMA_VERSION};
        `);
      })();
    }
  }

  #validateRecord(record: TransactionRecord): void {
    if (!record || typeof record.hash !== 'string' || record.hash.trim().length === 0) {
      throw new TypeError('record.hash must be a non-empty string.');
    }
    if (!['pending', 'success', 'failed', 'not_found'].includes(record.status)) {
      throw new TypeError('record.status is invalid.');
    }
    if (typeof record.createdAt !== 'string' || typeof record.updatedAt !== 'string') {
      throw new TypeError('record timestamps must be strings.');
    }
    if (record.ledger !== undefined && (!Number.isSafeInteger(record.ledger) || record.ledger < 0)) {
      throw new RangeError('record.ledger must be a non-negative safe integer.');
    }
  }

  #toRecord(row: TransactionRow): TransactionRecord {
    return {
      hash: row.hash,
      status: row.status,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      ...(row.ledger === null ? {} : { ledger: row.ledger }),
      ...(row.error === null ? {} : { error: row.error }),
    };
  }

  #assertOpen(): void {
    if (this.#closed) throw new Error('SQLite journal is closed.');
  }
}

interface TransactionRow {
  hash: string;
  status: TransactionStatus;
  created_at: string;
  updated_at: string;
  ledger: number | null;
  error: string | null;
}
