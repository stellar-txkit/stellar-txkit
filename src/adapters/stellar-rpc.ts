import { rpc, TransactionBuilder } from '@stellar/stellar-sdk';
import type { RpcSubmission, RpcTransaction, TransactionTransport } from '../types.js';

/** Adapter over the official Stellar SDK Soroban RPC client. */
export class StellarRpcTransport implements TransactionTransport {
  readonly #server: rpc.Server;
  readonly #networkPassphrase: string;

  constructor(rpcUrl: string, networkPassphrase: string, options?: ConstructorParameters<typeof rpc.Server>[1]) {
    if (!networkPassphrase.trim()) throw new TypeError('networkPassphrase must be a non-empty string.');
    this.#server = new rpc.Server(rpcUrl, options);
    this.#networkPassphrase = networkPassphrase;
  }

  async submitTransaction(signedXdr: string): Promise<RpcSubmission> {
    const transaction = TransactionBuilder.fromXDR(signedXdr, this.#networkPassphrase);
    const response = await this.#server.sendTransaction(transaction);
    const status = response.status;
    if (status !== 'PENDING' && status !== 'DUPLICATE' && status !== 'TRY_AGAIN_LATER' && status !== 'ERROR') {
      throw new Error(`Unexpected Stellar RPC submission status: ${String(status)}`);
    }
    return {
      status,
      hash: response.hash,
      ...(response.errorResult === undefined ? {} : { errorResult: String(response.errorResult) }),
    };
  }

  async getTransaction(hash: string): Promise<RpcTransaction> {
    const response = await this.#server.getTransaction(hash);
    if (response.status === 'NOT_FOUND') {
      return { status: 'NOT_FOUND' };
    }
    if (response.status !== 'SUCCESS' && response.status !== 'FAILED') {
      throw new Error(`Unexpected Stellar RPC transaction status: ${String(response.status)}`);
    }
    return {
      status: response.status,
      ledger: response.ledger,
      ...(response.resultXdr === undefined ? {} : { resultXdr: String(response.resultXdr) }),
      ...(response.resultMetaXdr === undefined ? {} : { resultMetaXdr: String(response.resultMetaXdr) }),
    };
  }
}
