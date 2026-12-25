# Changelog

All notable changes to Ndi-Fi are documented in this file.

Format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/). Versions follow [Semantic Versioning](https://semver.org/spec/v2.0.0.html): `MAJOR.MINOR.PATCH`. Breaking changes (new required storage, changed function signatures, incompatible ABI) increment `MAJOR`. New features that are backward-compatible increment `MINOR`. Bug fixes and documentation-only changes increment `PATCH`.

---

## [Unreleased]

### Added
- `NdiFiVault`, `NdiFiLending` and `NdiStaking` are UUPS-upgradeable behind ERC-1967 proxies, with owner-only upgrades, storage gaps and upgrade-path tests — closes #65
- Reentrancy audit (`docs/REENTRANCY_AUDIT.md`) and regression tests with a malicious receiver — closes #66
- NdiFiVault: `Deposited(address indexed caller, address indexed receiver, uint256 amount)`, `Redeemed(address indexed caller, address indexed receiver, uint256 shares)`, and `Minted(address indexed caller, address indexed receiver, uint256 shares)` events now carry caller/receiver as indexed topics so logs can be filtered by user — closes #396
- NdiFiStaking: `ProfitsSkimmed` event now indexes the `to` recipient — closes #397
- NdiPoint: Foundry invariant test suite (`NdiPointSupplyCapInvariantTest`) asserting `totalSupply` never exceeds `maxSupply` across bounded `mint`, `distributeRewards`, and `burn` sequences — closes #398

### Changed
- **Breaking (deployment):** the three core contracts are initialized through a proxy (`initialize` / `NdiFiLending.initializeProxy`) instead of a constructor (#65)
- `NdiFiVault`: all asset-moving functions are `nonReentrant`; `NdiFiLending.emergencyWithdraw` too (#66)
- `NdiStaking`: `stake` and `claimRewards` update state before external calls (#66)
- `NdiFiLending`: removed the duplicate ownership functions `acceptOwnership` and `revokeOwnershipProposal`, which never compiled; use `acceptOwner` and `revokePendingOwner`
- Solidity optimizer enabled (200 runs); unoptimized `NdiFiLending` exceeds the 24,576-byte contract size limit
- NdiFiVault: all custom errors and events renamed to PascalCase (`UnderMaintenance`, `StakingCapExceeded`, `OnlyOwnerAction`, `InvalidAddress`, `InvalidDepositAmount`, `InvalidWithdrawAmount`, `InvalidAmount`, `UnauthorizedCaller`, `WithdrawSuccessful`, `Deposited`, `Redeemed`, `Minted`) — **ABI-breaking change** — closes #395

---

### Added
- CI/CD pipeline documentation (`docs/CICD.md`) — closes #198
- Protocol incident runbook (`docs/RUNBOOK.md`) — closes #197
- Troubleshooting FAQ (`docs/FAQ.md`) — closes #201
- Changelog and release process (`CHANGELOG.md`, `docs/RELEASE.md`) — closes #199
- Error states: `<ndi-error>` plus a template catalogue that maps protocol reverts, wallet and network errors to en/es/fr copy with retry / switch-network / connect-wallet actions (`web/components/error/`) — closes #145
- Icon set: 46 SVG icons, `<ndi-icon>`, `iconSvg()` and iconography guidelines (`web/components/icon/`, `web/icons.html`) — closes #146
- Dark mode to WCAG AA: contrast audit and CI test for every token pair, no-flash theme runtime (`web/design-tokens/contrast.js`, `web/theme/`, `docs/design/05-dark-mode.md`) — closes #147
- Onboarding: guided tour, contextual hints, wallet prompts and borrowing risk acknowledgement (`web/components/onboarding/`, `docs/design/06-onboarding.md`) — closes #152
- Theme toggle: `<ndi-theme-toggle>`, Tailwind `class` dark mode, system/cross-tab theme sync, no-flash init script on every page (`web/theme/`) — closes #106
- Governance preview: read-only proposal list and detail with vote breakdown, skeleton and empty states (`web/governance/`, `web/governance.html`) — closes #114
- Onboarding tour localised in English, Spanish and French, with arrow-key navigation (`web/components/onboarding/onboarding-locales.js`) — closes #115
- Deep links: `/:chain/loan/:account`, `/:chain/stake/:account`, `/:chain/tx/:hash` on every chain, with `<ndi-deep-link-view>` and not-found handling (`web/routes/`, `web/deep-link.html`) — closes #116

### Changed
- Tailwind `darkMode` switched from `['selector', '[data-theme="dark"]']` to `'class'`; `theme.js` keeps `.dark`/`.light` on `<html>` in step with the resolved theme (#106)
- Light-theme `success`, `warning`, `info` and `focus-ring` tokens darkened to meet WCAG AA (#147)
- **Breaking (ABI):** `NdiFiVault` custom errors and events renamed from camelCase to PascalCase (e.g. `underMaintenance()` → `UnderMaintenance()`, `deposited()` → `Deposited()`) to match the rest of the codebase and Solidity style; tests and `docs/SOLIDITY_API.md` updated — closes #395

---

## [0.2.0] — 2024-11-21

### Added
- Stellar / Soroban implementation: `NdiToken`, `NdiLending`, `NdiStaking` contracts in `stellar/contracts/`
- Stellar deployment script: `stellar/scripts/deploy_testnet.sh`
- Architecture and migration notes: `docs/stellar/ARCHITECTURE.md`, `docs/stellar/MIGRATION.md`
- GitHub Actions workflow for Soroban: `.github/workflows/stellar.yml`

### Changed
- `NdiLending` on Stellar uses a fixed-APR model with simple interest capitalised on each borrow/repay/rate-change call, replacing the Chainlink-based collateral model (deferred to a future release)
- Staking principal is held in the staking contract directly; the Solidity vault hook is replaced by an owner-approved borrower pattern

---

## [0.1.0] — 2024-10-01

### Added
- EVM smart contracts: `NdiFiVault`, `NdiFiLending`, `NdiFiStaking`, `NdiPoint`
- Foundry test suite and deployment scripts
- GitHub Actions CI workflow: `.github/workflows/test.yml`
- Protocol documentation: `README.md`, `NdiFiStaking_README.md`, `NdiPoint_README.md`, `Tokenomics.md`, `Roadmap.md`

---

## Release process

See [docs/RELEASE.md](docs/RELEASE.md) for the full release checklist, versioning policy, and automation details.
