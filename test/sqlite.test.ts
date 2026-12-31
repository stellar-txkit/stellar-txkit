import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { SqliteJournal } from '../src/sqlite.js';
import type { TransactionRecord } from '../src/types.js';

const directories: string[] = [];

async function makeDatabasePath(): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), 'stellar-txkit-'));
  directories.push(directory);
  return join(directory, 'journal.sqlite');
}

function record(overrides: Partial<TransactionRecord> = {}): TransactionRecord {
  return {
    hash: 'tx-hash-1',
    status: 'pending',
    createdAt: '2026-12-31T10:00:00.000Z',
    updatedAt: '2026-12-31T10:00:00.000Z',
    ...overrides,
  };
}

afterEach(async () => {
  await Promise.all(directories.splice(0).map((directory) =>
    rm(directory, { recursive: true, force: true }),
  ));
});

describe('SqliteJournal', () => {
  it('persists records across connection restarts without changing creation time', async () => {
    const path = await makeDatabasePath();
    const first = new SqliteJournal(path);
    await first.put(record());
    await first.close();

    const reopened = new SqliteJournal(path);
    await reopened.put(record({
      status: 'success',
      updatedAt: '2026-12-31T10:01:00.000Z',
      ledger: 123,
    }));

    await expect(reopened.get('tx-hash-1')).resolves.toEqual(record({
      status: 'success',
      updatedAt: '2026-12-31T10:01:00.000Z',
      ledger: 123,
    }));
    await reopened.close();
  });

  it('lists records by most recently updated, with status and limit filters', async () => {
    const journal = new SqliteJournal(await makeDatabasePath());
    await journal.put(record({ hash: 'pending-old' }));
    await journal.put(record({
      hash: 'success-new',
      status: 'success',
      updatedAt: '2026-12-31T10:02:00.000Z',
    }));
    await journal.put(record({
      hash: 'pending-new',
      updatedAt: '2026-12-31T10:03:00.000Z',
    }));

    await expect(journal.list({ status: 'pending', limit: 1 })).resolves.toMatchObject([
      { hash: 'pending-new', status: 'pending' },
    ]);
    await expect(journal.list({ limit: 2 })).resolves.toHaveLength(2);
    await expect(journal.list({ limit: 0 })).resolves.toEqual([]);
    await journal.close();
  });

  it('rejects invalid records and limits', async () => {
    const journal = new SqliteJournal(await makeDatabasePath());
    await expect(journal.put(record({ hash: ' ' }))).rejects.toThrow(TypeError);
    await expect(journal.put(record({ ledger: -1 }))).rejects.toThrow(RangeError);
    await expect(journal.list({ limit: -1 })).rejects.toThrow(RangeError);
    await journal.close();
  });

  it('rejects operations after close and closes idempotently', async () => {
    const journal = new SqliteJournal(await makeDatabasePath());
    await journal.close();
    await expect(journal.get('tx-hash-1')).rejects.toThrow('SQLite journal is closed');
    await expect(journal.close()).resolves.toBeUndefined();
  });

  it('rejects an empty database path and invalid busy timeout', () => {
    expect(() => new SqliteJournal('  ')).toThrow(TypeError);
    expect(() => new SqliteJournal(':memory:', { timeoutMs: -1 })).toThrow(RangeError);
  });
});
