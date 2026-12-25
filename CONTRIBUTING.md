# Contributing

Thanks for helping improve Stellar TxKit.

## Before opening an issue

- Search existing issues for duplicates.
- Include a minimal reproduction and relevant versions.
- Never include secret keys, seed phrases, signed production XDR, or credentials.

## Development setup

- Node.js 20+
- pnpm 9+

```bash
pnpm install
pnpm typecheck
pnpm test
pnpm build
```

## Pull requests

- Keep changes focused and explain the user-facing behavior.
- Add or update tests for behavioral changes.
- Update documentation when public APIs change.
- Do not introduce automatic transaction resubmission after ambiguous network failures.
- Do not persist secret material by default.
