import { randomUUID } from 'node:crypto';
import { MemoryJournal } from './journal.js';
import {
  SubmissionOutcomeUnknownError,
  TransactionFailedError,
  TransactionNotFoundError,
  TransactionTimeoutError,
} from './errors.js';
import type {
  RecoverOptions,
  RecoveryResult,
  SubmitResult,
  TrackOptions,
  TransactionJournal,
  TransactionRecord,
  TransactionStatus,
  TransactionTransport,
  TxKitEventMap,
  TxKitOptions,
} from './types.js';

type Listener<K extends keyof TxKitEventMap> = (payload: TxKitEventMap[K]) => void;

/** Reliable transaction lifecycle manager. It never automatically resubmits an ambiguous transaction. */
export class TxKitClient {
  readonly #transport: TransactionTransport;
  readonly #journal: TransactionJournal;
  readonly #pollIntervalMs: number;
  readonly #timeoutMs: number;
  readonly #listeners = new Map<keyof TxKitEventMap, Set<(payload: never) => void>>();

  constructor(options: TxKitOptions) {
    this.#transport = options.transport;
    this.#journal = options.journal ?? new MemoryJournal();
    this.#pollIntervalMs = options.pollIntervalMs ?? 2_000;
    this.#timeoutMs = options.timeoutMs ?? 60_000;
    this.#assertPositiveFinite(this.#pollIntervalMs, 'pollIntervalMs');
    this.#assertPositiveFinite(this.#timeoutMs, 'timeoutMs');
  }

  on<K extends keyof TxKitEventMap>(event: K, listener: Listener<K>): () => void {
    let listeners = this.#listeners.get(event);
    if (!listeners) {
      listeners = new Set();
      this.#listeners.set(event, listeners);
    }
    listeners.add(listener as (payload: never) => void);
    return () => listeners?.delete(listener as (payload: never) => void);
  }

  async submit(signedXdr: string): Promise<SubmitResult> {
    if (typeof signedXdr !== 'string' || signedXdr.trim().length === 0) {
      throw new TypeError('signedXdr must be a non-empty base64 XDR string.');
    }

    let response;
    try {
      response = await this.#transport.submitTransaction(signedXdr);
    } catch (cause) {
      // A network error can occur after the RPC server accepted the transaction.
      throw new SubmissionOutcomeUnknownError(
        'The submission outcome is unknown. Check the transaction hash or network state before considering another submission.',
        undefined,
        { cause },
      );
    }

    if (response.status === 'ERROR') {
      throw new Error(`Stellar RPC rejected the transaction: ${String(response.errorResult ?? 'unknown error')}`);
    }

    if (response.status === 'TRY_AGAIN_LATER') {
      return { hash: response.hash, submissionStatus: 'try_again_later' };
    }

    const result = {
      hash: response.hash,
      submissionStatus: response.status === 'DUPLICATE' ? 'duplicate' : 'pending',
    } as const;

    const previous = await this.#journal.get(response.hash);
    const now = new Date().toISOString();
    const record: TransactionRecord = {
      hash: response.hash,
      status: 'pending',
      createdAt: previous?.createdAt ?? now,
      updatedAt: now,
    };
    await this.#journal.put(record);
    this.#emit('transaction:submitted', result);
    this.#emit('transaction:updated', record);
    return result;
  }

  async track(hash: string, options: TrackOptions = {}): Promise<TransactionRecord> {
    if (typeof hash !== 'string' || hash.trim().length === 0) {
      throw new TypeError('hash must be a non-empty string.');
    }

    const pollIntervalMs = options.pollIntervalMs ?? this.#pollIntervalMs;
    const timeoutMs = options.timeoutMs ?? this.#timeoutMs;
    this.#assertPositiveFinite(pollIntervalMs, 'pollIntervalMs');
    this.#assertPositiveFinite(timeoutMs, 'timeoutMs');

    const deadline = Date.now() + timeoutMs;
    while (true) {
      if (options.signal?.aborted) {
        throw options.signal.reason ?? new Error('Tracking aborted.');
      }

      let remote;
      try {
        remote = await this.#transport.getTransaction(hash);
      } catch (cause) {
        throw new Error(`Failed to query transaction ${hash}.`, { cause });
      }

      if (remote.status !== 'NOT_FOUND') {
        const previous = await this.#journal.get(hash);
        const now = new Date().toISOString();
        const record: TransactionRecord = {
          hash,
          status: remote.status === 'SUCCESS' ? 'success' : 'failed',
          createdAt: previous?.createdAt ?? now,
          updatedAt: now,
          ...(remote.ledger === undefined ? {} : { ledger: remote.ledger }),
          ...(remote.status === 'FAILED'
            ? { error: 'The Stellar network reported transaction failure.' }
            : {}),
        };

        await this.#journal.put(record);
        this.#emit('transaction:updated', record);
        if (record.status === 'success') {
          this.#emit('transaction:confirmed', record);
          return record;
        }

        this.#emit('transaction:failed', record);
        throw new TransactionFailedError(hash);
      }

      if (Date.now() >= deadline) {
        if (!(await this.#journal.get(hash))) {
          throw new TransactionNotFoundError(hash);
        }
        throw new TransactionTimeoutError(hash, timeoutMs);
      }

      await this.#delay(
        Math.min(pollIntervalMs, Math.max(1, deadline - Date.now())),
        options.signal,
      );
    }
  }

  /**
   * Re-checks journaled pending transactions after an application restart.
   * This method only queries transaction hashes; it never resubmits signed XDR.
   */
  async recoverPending(options: RecoverOptions = {}): Promise<RecoveryResult[]> {
    if (options.limit !== undefined && (!Number.isSafeInteger(options.limit) || options.limit < 0)) {
      throw new RangeError('limit must be a non-negative safe integer.');
    }

    const pending = await this.#journal.list({
      status: 'pending',
      ...(options.limit === undefined ? {} : { limit: options.limit }),
    });
    const results: RecoveryResult[] = [];

    for (const item of pending) {
      if (options.signal?.aborted) {
        throw options.signal.reason ?? new Error('Recovery aborted.');
      }

      try {
        const record = await this.track(item.hash, options);
        results.push({ hash: item.hash, outcome: 'confirmed', record });
      } catch (cause) {
        if (options.signal?.aborted) {
          throw options.signal.reason ?? cause;
        }
        if (cause instanceof TransactionFailedError) {
          const record = await this.#journal.get(item.hash);
          results.push({
            hash: item.hash,
            outcome: 'failed',
            ...(record === undefined ? {} : { record }),
            error: cause.message,
          });
        } else if (cause instanceof TransactionTimeoutError) {
          const record = await this.#journal.get(item.hash);
          results.push({
            hash: item.hash,
            outcome: 'pending',
            ...(record === undefined ? {} : { record }),
            error: cause.message,
          });
        } else {
          results.push({
            hash: item.hash,
            outcome: 'error',
            error: cause instanceof Error ? cause.message : String(cause),
          });
        }
      }
    }

    return results;
  }

  async get(hash: string): Promise<TransactionRecord | undefined> {
    return this.#journal.get(hash);
  }

  async list(options?: { status?: TransactionStatus; limit?: number }): Promise<TransactionRecord[]> {
    return this.#journal.list(options);
  }

  async close(): Promise<void> {
    this.#listeners.clear();
  }

  #assertPositiveFinite(value: number, name: string): void {
    if (!Number.isFinite(value) || value <= 0) {
      throw new RangeError(`${name} must be a positive finite number.`);
    }
  }

  #emit<K extends keyof TxKitEventMap>(event: K, payload: TxKitEventMap[K]): void {
    for (const listener of this.#listeners.get(event) ?? []) {
      (listener as (value: TxKitEventMap[K]) => void)(payload);
    }
  }

  #delay(ms: number, signal?: AbortSignal): Promise<void> {
    return new Promise((resolve, reject) => {
      const cleanup = (): void => signal?.removeEventListener('abort', abort);
      const done = (): void => {
        cleanup();
        resolve();
      };
      const abort = (): void => {
        clearTimeout(timer);
        cleanup();
        reject(signal?.reason ?? new Error('Tracking aborted.'));
      };
      const timer = setTimeout(done, ms);

      if (signal?.aborted) {
        abort();
      } else {
        signal?.addEventListener('abort', abort, { once: true });
      }
    });
  }
}

/** Generates a local correlation identifier; it is not a Stellar transaction hash. */
export function createCorrelationId(): string {
  return randomUUID();
}
