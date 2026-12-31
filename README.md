# Stellar TxKit

A TypeScript SDK for reliable Stellar transaction submission, tracking, recovery, and lifecycle management.

> **Status: early development (0.1.0).** APIs are not yet stable. Use Stellar Testnet while evaluating the project.

## Why TxKit?

Submitting a transaction and knowing its final outcome are different things. TxKit provides a small application-level layer for tracking that lifecycle, journaling known state, and exposing typed events. It builds on the official [`@stellar/stellar-sdk`](https://github.com/stellar/js-stellar-sdk); it does not replace it.

Safety properties are intentional:

- A successful `sendTransaction` acknowledgement means accepted for processing, **not** final success.
- A transport error during submission is ambiguous. TxKit throws `SubmissionOutcomeUnknownError` and never blindly resubmits.
- `TRY_AGAIN_LATER` is returned distinctly and is not recorded as an accepted/pending transaction.
- `NOT_FOUND` is treated as potentially transient while tracking.
- Journals store hashes and lifecycle metadata, not secret keys or signed XDR.

## Requirements

- Node.js 20 or newer
- pnpm 9 or newer (npm can also install dependencies)

## Install (local development)

```bash
pnpm install
pnpm typecheck
pnpm test
pnpm build
```

## Quick start

```ts
import { TxKitClient, StellarRpcTransport } from 'stellar-txkit';

const client = new TxKitClient({
  transport: new StellarRpcTransport(
    'https://soroban-testnet.stellar.org',
    'Test SDF Network ; September 2015',
  ),
  pollIntervalMs: 2_000,
  timeoutMs: 60_000,
});

// signedXdr must be a fully signed Stellar transaction envelope in base64.
const submitted = await client.submit(signedXdr);
console.log('Submitted:', submitted.hash);

// This resolves only when the network reports SUCCESS; it throws on FAILED or timeout.
const final = await client.track(submitted.hash);
console.log('Final status:', final.status, 'ledger:', final.ledger);
```

TxKit does not sign transactions or manage private keys. Sign with the official Stellar SDK or your wallet infrastructure before calling `submit`.

## Persistent SQLite journal

The SQLite adapter is optional and is exposed through a separate package entry point. Install the optional native dependency if your package manager did not install optional dependencies:

```bash
pnpm add better-sqlite3
```

```ts
import { TxKitClient, StellarRpcTransport } from 'stellar-txkit';
import { SqliteJournal } from 'stellar-txkit/sqlite';

const journal = new SqliteJournal('./data/stellar-txkit.sqlite');
const client = new TxKitClient({
  transport: new StellarRpcTransport(rpcUrl, networkPassphrase),
  journal,
});

try {
  const submitted = await client.submit(signedXdr);
  const final = await client.track(submitted.hash);
  console.log(final);
} finally {
  await journal.close();
}
```

The journal creates and migrates its schema automatically, uses SQLite WAL mode for file-backed databases, and persists transaction hashes, status, timestamps, ledger, and error metadata. Reopen the same database after a process restart to continue inspecting recorded transactions. The adapter does not persist signed XDR or private keys.

The core `stellar-txkit` entry point does not import the SQLite adapter, so applications using only the in-memory journal do not load the native SQLite module.

### Recover pending transactions after restart

When the application starts again, create the client with the same persistent journal and ask TxKit to re-check records that were still pending. Recovery queries each saved transaction hash; it does not store or resubmit signed XDR.

```ts
const recovery = await client.recoverPending({
  pollIntervalMs: 2_000,
  timeoutMs: 15_000,
  limit: 100,
});

for (const item of recovery) {
  console.log(item.hash, item.outcome);
}
```

Each item reports `confirmed`, `failed`, `pending` (still unresolved at timeout), or `error` (for an RPC/query problem). Failed and unresolved entries remain available in the journal for inspection or a later recovery attempt. Pass an `AbortSignal` through the options to stop a recovery run.


## Events

```ts
client.on('transaction:submitted', ({ hash }) => console.log('accepted:', hash));
client.on('transaction:confirmed', (record) => console.log('confirmed:', record.hash));
client.on('transaction:failed', (record) => console.error('failed:', record.hash));
```

## Current scope

- Typed transport boundary and official Stellar Soroban RPC adapter
- Submission acknowledgement handling
- Polling transaction finality
- In-memory journal interface and optional persistent SQLite adapter
- Typed lifecycle events
- Restart recovery for journaled pending transactions
- Tests for ambiguous submission, transient `NOT_FOUND`, final states, SQLite persistence, and recovery

Planned next: restart recovery workflows, structured diagnostics, retry/backoff policy for read-only RPC calls, and Testnet integration tests.

## Security

Never commit secrets, seed phrases, private keys, signed XDR, or production credentials. Journals intentionally exclude signed XDR. A production deployment should define retention, encryption-at-rest, backup, and access-control policies for its database.

## Contributing

Issues and pull requests are welcome. Please include a focused test for behavioral changes and run `pnpm check` before opening a pull request.

## License

Apache-2.0. See [LICENSE](./LICENSE).
