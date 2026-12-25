import type { TransactionJournal, TransactionRecord, TransactionStatus } from './types.js';

/** Volatile journal for local development and tests. */
export class MemoryJournal implements TransactionJournal {
  readonly #records = new Map<string, TransactionRecord>();

  async get(hash: string): Promise<TransactionRecord | undefined> {
    const record = this.#records.get(hash);
    return record ? { ...record } : undefined;
  }

  async put(record: TransactionRecord): Promise<void> {
    this.#records.set(record.hash, { ...record });
  }

  async list(options: { status?: TransactionStatus; limit?: number } = {}): Promise<TransactionRecord[]> {
    const records = [...this.#records.values()]
      .filter((record) => options.status === undefined || record.status === options.status)
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    return records.slice(0, options.limit ?? records.length).map((record) => ({ ...record }));
  }
}
