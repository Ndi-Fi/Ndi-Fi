# `<ndi-borrow>` — Borrow Screen

Closes #95.

A Web Component that renders the borrow screen for opening a loan against NdiFiLending.

## Features

- **Collateral token selector** — choose from WETH, WBTC, or USDC.
- **Collateral and borrow amount inputs**.
- **Health factor display** — computed client-side from prices; colour-coded green/amber/red by risk band.
- **Liquidation price** — estimated from the submitted values.
- **Origination fee** — displayed from the `origination-fee-pct` attribute.
- **Submit disabled** when health factor ≤ 1.1 (the safe buffer).
- **Error translation** — maps revert strings to human-readable messages.

## Usage

```html
<ndi-borrow
  borrow-token="USDC"
  liquidation-threshold="0.8"
  origination-fee-pct="0.1"
  collateral-price-usd="3000"
></ndi-borrow>
```

Then wire in a wagmi handler:

```js
const el = document.querySelector('ndi-borrow');

el.onSubmit = async ({ collateralSymbol, collateralAmount, borrowAmount }) => {
  const hash = await writeContract({ ... });
  return { txHash: hash };
};
```

## Attributes

| Attribute               | Type     | Description                                              |
|-------------------------|----------|----------------------------------------------------------|
| `borrow-token`          | `string` | Token being borrowed (e.g. `USDC`)                       |
| `liquidation-threshold` | `number` | LTV ratio at which the loan is liquidated (e.g. `0.8`)   |
| `origination-fee-pct`   | `number` | Origination fee percentage to display (e.g. `0.1`)       |
| `collateral-price-usd`  | `number` | Spot price of the collateral in USD for health estimation |
| `disabled`              | boolean  | Disables all inputs and the submit button                 |

## Events

| Event              | Detail                                                       |
|--------------------|--------------------------------------------------------------|
| `ndi-borrow:submit`| `{ collateralSymbol, collateralAmount, borrowAmount }` — fired when `onSubmit` is not set |
