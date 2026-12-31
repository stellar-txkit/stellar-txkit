import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { SqliteJournal } from '../src/sqlite.js';
import type { TransactionRecord } from '../src/types.js';

const directories: string[] = [];
function databasePath(): string {
  const directory = mkdtempSync(join(tmpdir(), 'stellar-txkit-'));
  directories.push(directory);
  return join(directory, 'journal.sqlite');
}
function record(hash: string, status: TransactionRecord['status'] = 'pending'): TransactionRecord {
  return { hash, status, createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:01.000Z' };
}

afterEach(() => {
  for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true });
});

describe('SqliteJournal', () => {
  it('persists records across connection restarts', async () => {
    const path = databasePath();
    const first = new SqliteJournal(path);
    await first.put({ ...record('hash-1', 'success'), ledger: 123 });
    await first.close();

    const reopened = new SqliteJournal(path);
    await expect(reopened.get('hash-1')).resolves.toEqual({ ...record('hash-1', 'success'), ledger: 123 });
    await reopened.close();
  });

  it('upserts lifecycle state without changing the original creation timestamp', async () => {
    const journal = new SqliteJournal(databasePath());
    await journal.put(record('hash-1'));
    await journal.put({ ...record('hash-1', 'success'), createdAt: '2026-01-02T00:00:00.000Z', ledger: 44 });
    await expect(journal.get('hash-1')).resolves.toMatchObject({
      status: 'success',
      createdAt: '2026-01-01T00:00:00.000Z',
      ledger: 44,
    });
    await journal.close();
  });

  it('filters and limits records deterministically', async () => {
    const journal = new SqliteJournal(databasePath());
    await journal.put(record('pending-1'));
    await journal.put(record('success-1', 'success'));
    await journal.put(record('pending-2'));
    await expect(journal.list({ status: 'pending', limit: 1 })).resolves.toHaveLength(1);
    await expect(journal.list({ status: 'success' })).resolves.toMatchObject([{ hash: 'success-1' }]);
    await journal.close();
  });

  it('rejects invalid limits and operations after close', async () => {
    const journal = new SqliteJournal(databasePath());
    await expect(journal.list({ limit: -1 })).rejects.toThrow(RangeError);
    await journal.close();
    await expect(journal.get('hash-1')).rejects.toThrow('closed');
  });

  it('supports an in-memory database', async () => {
    const journal = new SqliteJournal(':memory:');
    await journal.put(record('memory-hash'));
    await expect(journal.get('memory-hash')).resolves.toMatchObject({ hash: 'memory-hash' });
    await journal.close();
  });
});
