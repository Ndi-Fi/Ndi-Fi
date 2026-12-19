# `<ndi-lending>` — Lending Deposit/Withdraw Screen

Closes #94.

A Web Component that renders the primary lending screen for depositing an asset into NdiFiVault and withdrawing by redeeming shares.

## Features

- **Deposit / Withdraw tabs** — switch action without reloading.
- **Amount input with MAX button** — fires `ndi-lending:max` so the host can fill in the connected wallet balance.
- **Slippage presets** — 0.1 %, 0.5 %, 1 % (default 0.5 %).
- **Share balance and share price** display driven by attributes.
- **Pending state** — submit button updates while the wallet prompt is open.
- **Receipt** — displays the transaction hash on success.
- **Error translation** — maps revert strings to human-readable messages.

## Usage

```html
<ndi-lending
  share-balance="1234.56"
  share-price="1.000425"
  asset-symbol="USDC"
></ndi-lending>
```

Then wire in a wagmi handler:

```js
const el = document.querySelector('ndi-lending');

// Callback called on submit — receives { action, amount, slippageBps }
el.onSubmit = async ({ action, amount, slippageBps }) => {
  if (action === 'deposit') {
    const hash = await writeContract({ ... });
    return { txHash: hash };
  }
  // withdraw
  const hash = await writeContract({ ... });
  return { txHash: hash };
};

// Fill MAX amount from wallet balance
el.addEventListener('ndi-lending:max', async () => {
  el.querySelector('.ndi-lending__amount-input').value = walletBalance;
});
```

## Attributes

| Attribute       | Type     | Description                          |
|-----------------|----------|--------------------------------------|
| `share-balance` | `string` | Current vault share balance to show  |
| `share-price`   | `string` | Current share price to show          |
| `asset-symbol`  | `string` | Token symbol (e.g. `USDC`)           |
| `disabled`      | boolean  | Disables all interactions            |

## Events

| Event                | Detail                                   |
|----------------------|------------------------------------------|
| `ndi-lending:submit` | `{ action, amount, slippageBps }` — fired when `onSubmit` is not set |
| `ndi-lending:max`    | `{ action }` — fired when the MAX button is clicked |
