import { describe, expect, it, vi } from 'vitest';
import { TxKitClient, MemoryJournal, SubmissionOutcomeUnknownError, TransactionFailedError, TransactionTimeoutError } from '../src/index.js';
import type { TransactionTransport } from '../src/index.js';

function makeTransport(): TransactionTransport {
  return {
    submitTransaction: vi.fn().mockResolvedValue({ status: 'PENDING', hash: 'abc123' }),
    getTransaction: vi.fn().mockResolvedValue({ status: 'SUCCESS', ledger: 42 }),
  };
}

describe('TxKitClient', () => {
  it('submits and journals without treating acknowledgement as finality', async () => {
    const journal = new MemoryJournal();
    const client = new TxKitClient({ transport: makeTransport(), journal });
    const result = await client.submit('signed-xdr');
    expect(result).toEqual({ hash: 'abc123', submissionStatus: 'pending' });
    expect(await journal.get('abc123')).toMatchObject({ status: 'pending' });
  });

  it('tracks a transaction to success', async () => {
    const client = new TxKitClient({ transport: makeTransport(), pollIntervalMs: 1, timeoutMs: 50 });
    await client.submit('signed-xdr');
    await expect(client.track('abc123')).resolves.toMatchObject({ status: 'success', ledger: 42 });
  });

  it('does not blindly retry an ambiguous submission', async () => {
    const transport = makeTransport();
    vi.mocked(transport.submitTransaction).mockRejectedValueOnce(new Error('socket closed'));
    const client = new TxKitClient({ transport });
    await expect(client.submit('signed-xdr')).rejects.toBeInstanceOf(SubmissionOutcomeUnknownError);
    expect(transport.submitTransaction).toHaveBeenCalledTimes(1);
  });

  it('treats NOT_FOUND as transient until the timeout', async () => {
    const transport = makeTransport();
    vi.mocked(transport.getTransaction).mockResolvedValue({ status: 'NOT_FOUND' });
    const client = new TxKitClient({ transport, pollIntervalMs: 2, timeoutMs: 8 });
    await expect(client.track('missing')).rejects.toBeInstanceOf(Error);
  });

  it('surfaces on-chain failures', async () => {
    const transport = makeTransport();
    vi.mocked(transport.getTransaction).mockResolvedValue({ status: 'FAILED' });
    const client = new TxKitClient({ transport });
    await expect(client.track('abc123')).rejects.toBeInstanceOf(TransactionFailedError);
  });
});
