# Deep links for positions and transactions

Shareable links to a specific loan, stake or transaction, on every supported
chain.

| Route | Points at |
| --- | --- |
| `/:chain/loan/:account` | a borrower's loan |
| `/:chain/stake/:account` | a staker's position |
| `/:chain/tx/:hash` | a transaction |

Chains: `ethereum`, `sepolia`, `stellar`, `stellar-testnet`. Loans and stakes
are keyed by the owner's account on every chain, so `:account` is a `0x…`
address on EVM chains and a `G…`/`C…` strkey on Stellar. `:hash` is `0x` + 64
hex on EVM chains and 64 hex on Stellar.

| File | Role |
| --- | --- |
| `deep-links.js` | DOM-free: `parseDeepLink`, `buildDeepLink`, `resolveDeepLink`, `explorerUrlFor`, `notFoundMessage` |
| `ndi-deep-link-view.js` | `<ndi-deep-link-view>`: renders the detail panel from the URL, with loading, not-found and retryable error states |

```js
import { buildDeepLink } from './web/routes/deep-links.js';
buildDeepLink({ kind: 'loan', chain: 'ethereum', id: account });
// → '/ethereum/loan/0x…'  (throws on a malformed id, so bad links are never shared)
buildDeepLink({ kind: 'tx', chain: 'stellar', id: hash }, { hash: true });
// → '#/stellar/tx/…'      (works on any static host)
```

```html
<ndi-deep-link-view default-chain="ethereum"></ndi-deep-link-view>
<script type="module">
  import './web/routes/ndi-deep-link-view.js';
  document.querySelector('ndi-deep-link-view').loaders = {
    loan: async ({ chain, id }) => readLoan(chain, id), // return null when there is none
    stake: async ({ chain, id }) => readStake(chain, id),
    tx: async ({ chain, id }) => readTx(chain, id),
  };
</script>
```

## Not found

Links that don't resolve render a friendly panel instead of a blank page, with
a reason: `unknown-route`, `unknown-chain`, `invalid-id` (malformed for that
chain; the loader is never called) or `missing` (the loader returned `null`).
A loader that throws shows a "Try again" panel.

## Hosting

Hash links (`page.html#/ethereum/tx/0x…`) work anywhere. For path links, have
the host serve the app page for `/:chain/(loan|stake|tx)/*` (set `base-path`
if the app lives under a prefix). Chain-less links (`/loan/:account`) resolve
when `default-chain` is set.
