# Reentrancy audit (Solidity contracts)

Review of every function in `src/` that transfers tokens or makes an external
call, covering issue #66. No contract in `src/` sends or accepts ETH in its own
logic, so the only reentrancy vector is a token (or token hook) that calls back
into the protocol, for example an ERC-777-style asset.

Regression tests: [`test/Reentrancy.t.sol`](../test/Reentrancy.t.sol). They use
`HookToken`, which calls senders and recipients during a transfer, and
`MaliciousReceiver`, which makes a nested call from that hook.

## Results

"CEI" means state is updated before the external call
(checks-effects-interactions).

### `NdiFiVault`

The vault previously had no reentrancy guard.

| Function | External call | Guard | Ordering |
|---|---|---|---|
| `deposit`, `mint` | asset `transferFrom` | **added** | OpenZeppelin ERC-4626: pull assets, then mint |
| `withdraw`, `redeem` | asset `transfer` | **added** | OpenZeppelin ERC-4626: burn, then pay |
| `withdrawForLoan` | asset `transfer` | **added** | No vault state to update |
| `emergencyWithdraw` | asset `transfer` | **added** | No vault state to update |
| `emergencyRedeem` | asset `transfer` | **added** | Burn, then pay |

### `NdiStaking`

| Function | External call | Guard | Ordering |
|---|---|---|---|
| `stake` | `transferFrom`, vault `deposit` | already present | **Fixed:** the stake was recorded after the calls |
| `claimRewards` | reward `transfer` | already present | **Fixed:** `rewardsClaimed` was updated after the transfer |
| `executeWithdrawal` | vault `redeem`, reward `transfer` | already present | CEI |
| `skimProfits` | vault `withdraw` | already present | No staking state to update |
| `requestWithdrawal` | none | already present | n/a |

### `NdiFiLending`

| Function | External call | Guard | Ordering |
|---|---|---|---|
| `depositCollateral`, `withdrawCollateral` | collateral transfer | already present | CEI |
| `takeLoan` | vault `withdrawForLoan` | already present | CEI |
| `repayLoan` | lending token `transferFrom` | already present | CEI |
| `liquidateLoan`, `partialLiquidateLoan` | `transferFrom`, then one transfer per seized token | already present | Debt is updated first. Collateral is updated per token, just before that token's transfer, so the guard is required here |
| `emergencyWithdraw` | any token `transfer` | **added** | No accounting is updated |

### `NdiPoint` and `NdiPointIntegrationExample`

| Function | External call | Guard | Ordering |
|---|---|---|---|
| `NdiPoint.recoverTokens` | any token `transfer` | already present | No state to update |
| `NdiPoint.distributeRewards` | none (mints only) | already present | n/a |
| `NdiPoint.mint`, `distributeReward` | none (mints only) | not needed | n/a |
| `NdiPointIntegrationExample` reward paths | `NdiPoint.distributeReward` | not needed: `NdiPoint` never calls out | `_updateRewards` **changed** to reset the accrual clock before the call |

## Residual risks

- **Read-only reentrancy.** Guards do not protect `view` functions. During a
  vault withdrawal the shares are already burned but the assets have not left,
  so `convertToAssets` briefly reads high. Do not use the vault share price as an
  oracle if the asset has transfer hooks.
- **Guards are per contract.** Lending, staking and the vault each have their
  own lock. A callback from a vault payout can still call staking or lending
  functions that do not need the vault.
- **Listing policy.** Avoid hook-bearing tokens as the vault asset or as
  collateral even though the known paths are guarded.
- **Upgrades.** A new implementation can drop a guard. Run
  `test/Reentrancy.t.sol` against every new implementation.

## Out of scope: known non-reentrancy issue

`NdiStaking.executeWithdrawal` redeems **all** vault shares held by the staking
contract to the first staker who withdraws. The guard does not affect this. It
is tracked in [`stellar/MIGRATION.md`](stellar/MIGRATION.md) §4 item 19 and must
be fixed before any mainnet use.
