/** Transaction state returned by Soroban RPC and recorded by TxKit. */
export type TransactionStatus = 'pending' | 'success' | 'failed' | 'not_found';

export interface TransactionRecord {
  /** Network transaction hash. */
  hash: string;
  /** Current lifecycle state known to TxKit. */
  status: TransactionStatus;
  createdAt: string;
  updatedAt: string;
  ledger?: number;
  error?: string;
}

export interface SubmitResult {
  hash: string;
  /** RPC acknowledgement is not transaction finality. */
  submissionStatus: 'pending' | 'duplicate' | 'try_again_later';
}

export interface RecoveryResult {
  hash: string;
  outcome: 'confirmed' | 'failed' | 'pending' | 'error';
  record?: TransactionRecord;
  error?: string;
}

export interface RpcSubmission {
  status: 'PENDING' | 'DUPLICATE' | 'TRY_AGAIN_LATER' | 'ERROR';
  hash: string;
  errorResult?: unknown;
}

export interface RpcTransaction {
  status: 'SUCCESS' | 'FAILED' | 'NOT_FOUND';
  ledger?: number;
  resultXdr?: string;
  resultMetaXdr?: string;
}

export interface TransactionTransport {
  submitTransaction(signedXdr: string): Promise<RpcSubmission>;
  getTransaction(hash: string): Promise<RpcTransaction>;
}

export interface TransactionJournal {
  get(hash: string): Promise<TransactionRecord | undefined>;
  put(record: TransactionRecord): Promise<void>;
  list(options?: { status?: TransactionStatus; limit?: number }): Promise<TransactionRecord[]>;
}

export interface TxKitEventMap {
  'transaction:submitted': { hash: string; submissionStatus: 'pending' | 'duplicate' };
  'transaction:updated': TransactionRecord;
  'transaction:confirmed': TransactionRecord;
  'transaction:failed': TransactionRecord;
}

export interface TxKitOptions {
  transport: TransactionTransport;
  journal?: TransactionJournal;
  /** Polling interval in milliseconds. Defaults to 2,000. */
  pollIntervalMs?: number;
  /** Maximum time to wait for finality in milliseconds. Defaults to 60,000. */
  timeoutMs?: number;
}

export interface TrackOptions {
  pollIntervalMs?: number;
  timeoutMs?: number;
  signal?: AbortSignal;
}

export interface RecoverOptions extends TrackOptions {
  /** Maximum number of pending journal records to process. */
  limit?: number;
}
