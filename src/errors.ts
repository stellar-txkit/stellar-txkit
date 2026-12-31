export class TxKitError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = new.target.name;
  }
}

/** The RPC request failed after it may have reached the network. Do not blindly resubmit. */
export class SubmissionOutcomeUnknownError extends TxKitError {
  readonly hash: string | undefined;
  constructor(message: string, hash?: string, options?: ErrorOptions) {
    super(message, options);
    this.hash = hash;
  }
}

export class TransactionTimeoutError extends TxKitError {
  constructor(readonly hash: string, timeoutMs: number) {
    super(`Transaction ${hash} was not finalized within ${timeoutMs}ms.`);
  }
}

export class TransactionFailedError extends TxKitError {
  constructor(readonly hash: string, message = `Transaction ${hash} failed on the network.`) {
    super(message);
  }
}

export class TransactionNotFoundError extends TxKitError {
  constructor(readonly hash: string) {
    super(`Transaction ${hash} was not found. It may not have been ingested yet.`);
  }
}
