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
- The default in-memory journal stores hashes and lifecycle metadata, not secret keys or signed XDR.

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
- In-memory journal interface
- Typed lifecycle events
- Tests for ambiguous submission, transient `NOT_FOUND`, and final states

Planned next: persistent SQLite journal, restart recovery, structured diagnostics, retry/backoff policy for read-only RPC calls, and Testnet integration tests.

## Security

Never commit secrets, seed phrases, private keys, signed XDR, or production credentials. The default journal intentionally excludes signed XDR. A production persistence adapter should define retention, encryption-at-rest, and access-control policies before storing any sensitive transaction material.

## Contributing

Issues and pull requests are welcome. Please include a focused test for behavioral changes and run `pnpm check` before opening a pull request.

## License

Apache-2.0. See [LICENSE](./LICENSE).
