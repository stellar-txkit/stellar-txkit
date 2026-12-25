import { describe, expect, it, vi } from 'vitest';
import {
  MemoryJournal,
  SubmissionOutcomeUnknownError,
  TransactionFailedError,
  TransactionNotFoundError,
  TransactionTimeoutError,
  TxKitClient,
} from '../src/index.js';
import type { TransactionTransport } from '../src/index.js';

function makeTransport(): TransactionTransport {
  return {
    submitTransaction: vi.fn().mockResolvedValue({ status: 'PENDING', hash: 'abc123' }),
    getTransaction: vi.fn().mockResolvedValue({ status: 'SUCCESS', ledger: 42 }),
  };
}

describe('TxKitClient', () => {
  it('journals a submission acknowledgement without treating it as finality', async () => {
    const journal = new MemoryJournal();
    const client = new TxKitClient({ transport: makeTransport(), journal });
    const result = await client.submit('signed-xdr');
    expect(result).toEqual({ hash: 'abc123', submissionStatus: 'pending' });
    expect(await journal.get('abc123')).toMatchObject({ status: 'pending' });
  });

  it('preserves a previous creation timestamp for duplicate submissions', async () => {
    const transport = makeTransport();
    const journal = new MemoryJournal();
    const client = new TxKitClient({ transport, journal });
    await client.submit('signed-xdr');
    const createdAt = (await journal.get('abc123'))?.createdAt;
    vi.mocked(transport.submitTransaction).mockResolvedValueOnce({ status: 'DUPLICATE', hash: 'abc123' });
    await expect(client.submit('signed-xdr')).resolves.toMatchObject({ submissionStatus: 'duplicate' });
    expect((await journal.get('abc123'))?.createdAt).toBe(createdAt);
  });

  it('returns TRY_AGAIN_LATER without journaling it as accepted', async () => {
    const transport = makeTransport();
    vi.mocked(transport.submitTransaction).mockResolvedValueOnce({ status: 'TRY_AGAIN_LATER', hash: 'abc123' });
    const journal = new MemoryJournal();
    const client = new TxKitClient({ transport, journal });
    await expect(client.submit('signed-xdr')).resolves.toMatchObject({ submissionStatus: 'try_again_later' });
    expect(await journal.get('abc123')).toBeUndefined();
  });

  it('tracks a transaction to success', async () => {
    const client = new TxKitClient({ transport: makeTransport(), pollIntervalMs: 1, timeoutMs: 50 });
    await expect(client.track('abc123')).resolves.toMatchObject({ status: 'success', ledger: 42 });
  });

  it('does not blindly retry an ambiguous submission', async () => {
    const transport = makeTransport();
    vi.mocked(transport.submitTransaction).mockRejectedValueOnce(new Error('socket closed'));
    const client = new TxKitClient({ transport });
    await expect(client.submit('signed-xdr')).rejects.toBeInstanceOf(SubmissionOutcomeUnknownError);
    expect(transport.submitTransaction).toHaveBeenCalledTimes(1);
  });

  it('rejects an empty signed XDR before contacting the transport', async () => {
    const transport = makeTransport();
    const client = new TxKitClient({ transport });
    await expect(client.submit('  ')).rejects.toThrow(TypeError);
    expect(transport.submitTransaction).not.toHaveBeenCalled();
  });

  it('treats NOT_FOUND as transient and eventually reports an unknown hash', async () => {
    const transport = makeTransport();
    vi.mocked(transport.getTransaction).mockResolvedValue({ status: 'NOT_FOUND' });
    const client = new TxKitClient({ transport, pollIntervalMs: 2, timeoutMs: 8 });
    await expect(client.track('missing')).rejects.toBeInstanceOf(TransactionNotFoundError);
    expect(transport.getTransaction).toHaveBeenCalledTimes(1 + expect.any(Number as never));
  });

  it('reports timeout when a previously submitted hash remains NOT_FOUND', async () => {
    const transport = makeTransport();
    vi.mocked(transport.getTransaction).mockResolvedValue({ status: 'NOT_FOUND' });
    const journal = new MemoryJournal();
    const client = new TxKitClient({ transport, journal, pollIntervalMs: 2, timeoutMs: 8 });
    await client.submit('signed-xdr');
    await expect(client.track('abc123')).rejects.toBeInstanceOf(TransactionTimeoutError);
  });

  it('surfaces on-chain failures', async () => {
    const transport = makeTransport();
    vi.mocked(transport.getTransaction).mockResolvedValue({ status: 'FAILED' });
    const client = new TxKitClient({ transport });
    await expect(client.track('abc123')).rejects.toBeInstanceOf(TransactionFailedError);
    expect(await client.get('abc123')).toMatchObject({ status: 'failed' });
  });

  it('supports aborting tracking between polls', async () => {
    const transport = makeTransport();
    vi.mocked(transport.getTransaction).mockResolvedValue({ status: 'NOT_FOUND' });
    const controller = new AbortController();
    const client = new TxKitClient({ transport, pollIntervalMs: 100, timeoutMs: 1_000 });
    const tracking = client.track('abc123', { signal: controller.signal });
    controller.abort(new Error('stop'));
    await expect(tracking).rejects.toThrow('stop');
  });

  it('validates polling and timeout configuration', () => {
    expect(() => new TxKitClient({ transport: makeTransport(), pollIntervalMs: 0 })).toThrow(RangeError);
    expect(() => new TxKitClient({ transport: makeTransport(), timeoutMs: Number.NaN })).toThrow(RangeError);
  });
});