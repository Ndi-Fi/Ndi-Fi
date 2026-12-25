# Ndi-Fi dApp (`apps/web`)

The Ndi-Fi dApp is the React/Next.js frontend for the Ndi-Fi lending and staking
protocol. It connects to on-chain contracts via wagmi and displays real-time
position data, health factors, and transaction flows.

---

## Prerequisites

| Tool | Minimum version |
|---|---|
| Node.js | 18 |
| pnpm | 8 (or npm ≥ 9 / yarn ≥ 1.22) |
| A wallet | MetaMask or any WalletConnect-compatible wallet |

---

## Quickstart

```bash
# 1. Install dependencies (from the repo root, monorepo-friendly)
pnpm install

# 2. Configure environment variables
cp apps/web/.env.example apps/web/.env.local
# then edit apps/web/.env.local (see Environment variables below)

# 3. Start the dev server
pnpm --filter web dev
```

The app starts at `http://localhost:3000`. Hot-reload is enabled by default.

---

## Install

```bash
# From the repo root
pnpm install

# Or inside this directory
cd apps/web
pnpm install
```

---

## Development

```bash
pnpm dev
```

The app starts at `http://localhost:3000`. Hot-reload is enabled by default.

---

## Build

```bash
pnpm build
```

Output is written to `.next/`. Preview the production bundle with:

```bash
pnpm start
```

---

## Lint & format

```bash
pnpm lint      # ESLint (next/core-web-vitals + TypeScript rules)
pnpm format    # Prettier write
```

---

## Tests

```bash
# Run all unit and component tests (Vitest)
pnpm test

# Watch mode
pnpm test:watch

# Coverage report
pnpm test:coverage
```

End-to-end tests (Playwright) live in `e2e/` and require a local stack:

```bash
pnpm test:e2e
```

The wagmi/viem smoke test connects to a local Anvil node and is skipped unless
`ANVIL_RPC_URL` is set:

```bash
anvil
ANVIL_RPC_URL=http://127.0.0.1:8545 pnpm test -- wagmi
```

---

## Internationalization

UI strings live in `messages/<locale>.json` and are read with next-intl
(`useTranslations` in components, `getTranslations` on the server). English
(`en`) is the default locale and the source catalog; it is served without a
prefix (`/`), other locales with one (`/fr`). The `LanguageSwitcher` component
switches locale and keeps the current page.

To add a string, add its key to `messages/en.json` and to every other catalog.
Keys are type-checked against `en.json`. `npm run i18n:check` (run in CI)
fails when a catalog is missing a key or has an empty value.

To add a locale, add it to `locales` in `i18n/routing.ts` and add
`messages/<locale>.json`.

---

## On-chain reads and caching

Reads go through TanStack Query: identical reads made at the same time share
one RPC request, and results are cached for a stale time that depends on the
kind of data (`lib/query-cache.ts`).

```ts
// Balances refetch after 12 s; token metadata is cached forever.
const { data } = useCachedReadContract({ address, abi, functionName: 'balanceOf', args: [user], kind: 'balance' });

// Refresh a contract's reads after a transaction succeeds.
const { data: hash, writeContract } = useWriteContract();
useInvalidateOnTxSuccess({ hash, addresses: [vaultAddress, tokenAddress] });

// Refresh on user action ("Refresh" button).
const invalidate = useInvalidateContractReads();
invalidate([vaultAddress]);

// Track the chain block by block where it matters (e.g. health factor).
useRefetchOnBlock({ addresses: [lendingAddress] });
```

---

## Loading, error and empty states

Every view that reads async data renders all three, from `components/ui/`:

- `SkeletonCards` / `SkeletonTable` while the first read is in flight.
- `ErrorState` with `onRetry` when a read fails. Wrap the view in
  `ErrorBoundary` for render errors and queries that use `throwOnError`.
- `EmptyState` with a primary action when there is nothing to show.

## Notifications

`useToast().showToast({ type, title, description, action, duration })` shows an
`info`, `success`, `warning` or `error` toast. Errors stay open until dismissed.
Reuse an `id` to update a toast in place. For transactions use `useTxToast`,
which follows one from signature to receipt.

## Settings and slippage

`/settings` stores slippage, gas and notification preferences in localStorage
(`lib/settings.ts`); read them with `useSettings`. Spread
`gasOverrides(settings)` into every `writeContract` call.

`NdiFiVault` has no minimum-output argument, so slippage cannot be enforced
on-chain. `useSlippageGuard` re-reads the quote right before the wallet opens
and refuses to send if it fell below the minimum shown. A rate change after
signing is not covered.

## Protocol stats

`/stats` is server-rendered and regenerated at most once a minute; the browser
then refreshes from `/api/stats` every minute. Each metric is read separately
(`lib/stats.ts`), so a failing contract shows as unavailable without hiding the
rest. TVL is the vault's asset balance, which already includes staked tokens;
it excludes loaned-out funds and lending collateral. Set `NEXT_PUBLIC_CHAIN_ID`
and that network's RPC URL and contract addresses (see the root `.env.example`).

---

## Formatting

Use `lib/format.ts` for every amount shown to users:

```ts
formatTokenAmount(1234567890000000000000n, 18);             // "1,234.5679"
formatTokenAmount(1n, 18, { symbol: 'NDI' });               // "<0.0001 NDI"
formatUsd(12_345_678);                                      // "$12.35M"
formatUsd(0.0004);                                          // "<$0.01"
```

Token amounts are formatted from base units with bigint arithmetic, so no
precision is lost. Pass the user's locale for local separators.

---

## Environment variables

Copy `.env.example` to `.env.local` and fill in the values before starting the
dev server.

| Variable | Required | Description |
|---|---|---|
| `NEXT_PUBLIC_CHAIN_ID` | Yes | Target chain ID (`1` = mainnet, `11155111` = Sepolia) |
| `NEXT_PUBLIC_VAULT_ADDRESS` | Yes | Deployed `NdiFiVault` contract address |
| `NEXT_PUBLIC_LENDING_ADDRESS` | Yes | Deployed `NdiFiLending` contract address |
| `NEXT_PUBLIC_STAKING_ADDRESS` | Yes | Deployed `NdiFiStaking` contract address |
| `NEXT_PUBLIC_NDI_TOKEN_ADDRESS` | Yes | Deployed `NdiPoint` (NDI token) contract address |
| `NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID` | Yes | WalletConnect Cloud project ID |
| `NEXT_PUBLIC_ALCHEMY_API_KEY` | No | Alchemy RPC key (falls back to public RPC) |

All `NEXT_PUBLIC_*` variables are embedded into the client bundle at build time.
Never store private keys or secrets in `NEXT_PUBLIC_*` variables.

---

## Project structure

```
apps/web/
├── app/                  # Next.js App Router pages and layouts
│   ├── layout.tsx        # Root layout (providers, fonts, metadata)
│   ├── page.tsx          # Landing / dashboard
│   ├── globals.css       # Tailwind entry point
│   ├── providers/        # WagmiProvider + QueryClientProvider
│   ├── lend/             # Lending flows (deposit collateral, borrow, repay)
│   └── stake/            # Staking flows (stake, claim rewards, withdraw)
├── components/           # Shared UI components (see Conventions below)
│   ├── ui/               # Primitive design-system pieces (Button, Input, …)
│   └── protocol/         # Protocol-aware composites (HealthFactorBadge, …)
├── hooks/                # Custom React hooks (see Conventions below)
├── lib/                  # Non-React utilities (contract ABIs, formatters, …)
│   ├── abis/             # JSON ABIs auto-generated from Foundry output
│   ├── contracts.ts      # Contract addresses + ABI bindings
│   ├── format.ts         # Token amount and USD formatting
│   ├── query-cache.ts    # Stale times and cache invalidation for on-chain reads
│   └── wagmi.tsx         # wagmi config, chains, public client and Providers
├── i18n/                 # next-intl routing (locales) and request config
├── messages/             # Message catalogs, one JSON file per locale
├── middleware.ts         # Locale detection and routing
├── e2e/                  # Playwright end-to-end tests
├── public/               # Static assets
├── tailwind.config.ts    # Tailwind configuration
├── tsconfig.json         # TypeScript config with `@/*` path alias
├── .eslintrc.json        # ESLint config
├── .prettierrc           # Prettier config
└── .env.example          # Template for required environment variables
```

### Path alias

Imports use the `@/*` alias, which maps to the `apps/web` root:

```ts
import { wagmiConfig } from '@/lib/wagmi';
import { Button } from '@/components/ui/Button';
```

### Stack

- **Next.js** (App Router) with **TypeScript**
- **Tailwind CSS** for styling
- **wagmi + viem** for typed Ethereum connectivity (mainnet + Sepolia)
- **ESLint** and **Prettier** for linting and formatting
- **Vitest** for unit tests, **Playwright** for end-to-end tests

---

## Conventions

### Hooks

- One hook per file, named `use<Concept>.ts` (e.g. `useVaultBalance.ts`).
- Hooks that read contract state use `useContractRead` / `useReadContract` from
  wagmi and return `{ data, isLoading, error }` so callers handle all states.
- Hooks that write to contracts use `useWriteContract` and expose a `write`
  function together with `isPending` and `isSuccess`.
- Do not fetch the same data in multiple places; lift shared reads into a
  context provider under `app/providers/`.

### Components

- Use the `components/ui/` primitives for every interactive element so styling
  is consistent.
- Protocol components in `components/protocol/` may import wagmi hooks directly
  but must not embed raw `fetch` calls.
- Prop types are defined with TypeScript interfaces in the same file as the
  component, exported as `<ComponentName>Props`.
- Every interactive component has an accessible name (`aria-label` or visible
  `<label>`).

### Tests

- Unit tests live next to the file they test: `useVaultBalance.test.ts` beside
  `useVaultBalance.ts`.
- Use `@testing-library/react` for component tests; avoid snapshot tests for
  protocol components whose output changes with chain state.
- Mock wagmi hooks with `vi.mock` at the top of the test file — do not connect
  to a live network in unit tests.
- End-to-end tests in `e2e/` use a local Anvil fork of Sepolia (see
  `e2e/setup.ts`).

---

## Design system

The app uses the Ndi-Fi shared design system (Storybook). To browse components:

```bash
pnpm storybook
```

The Storybook is also published to GitHub Pages on every merge to `main`.
See [`.github/workflows/`](../../.github/workflows/) for the publish workflow.

---

## Related docs

- [Protocol overview](../../README.md)
- [Interest rate model](../../docs/interest-rate-model.md)
- [Risk disclosures](../../docs/risk-disclosures.md)
- [Contributing guide](../../CONTRIBUTING.md)
- [Deployment scripts](../../script/)
