# Ndi-Fi Frontend Design System

This directory is the UI/UX design specification for the Ndi-Fi frontend. It
covers the four screens that together form the public product surface:

| Spec | Issue | What it covers |
|---|---|---|
| [01 — Landing page & protocol overview](01-landing-page.md) | #136 | Hero, feature sections, stats strip, how-it-works, responsive layout |
| [02 — Lending flow screens](02-lending-flows.md) | #137 | Deposit / withdraw / borrow / repay / liquidate, state map, health-factor & risk viz, handoff |
| [03 — Staking flow screens](03-staking-flows.md) | #138 | Stake / claim / unstake / emergency-withdraw, cooldown, penalties, rewards viz, ETH ↔ Stellar parity |
| [04 — Wallet connection states & flows](04-wallet-connection.md) | #140 | Connect states, network switch, account menu, mobile wallet patterns |
| [05 — Dark mode & WCAG AA contrast](05-dark-mode.md) | #147 | Dark-first theming, contrast audit of every colour pair per screen, no-flash theme switching |
| [06 — Onboarding & first-run experience](06-onboarding.md) | #152 | Guided tour, contextual hints, when to prompt for a wallet, borrowing risk education, skip/replay |
| [Error states & recovery guidance](../../web/components/error/README.md) | #145 | Templates for contract reverts, network and wallet errors; en/es/fr copy; `<ndi-error>` |
| [Icons & iconography guidelines](../../web/components/icon/README.md) | #146 | 46-icon SVG set, sizing/alignment/colour rules, accessibility, `<ndi-icon>` |

Specs 05–06 and the error/icon guides ship with working, tested code in
`web/` (`web/design-tokens/`, `web/theme/`, `web/components/`). For colour
values, the tokens in `web/design-tokens/` are the implemented source of truth.

These are **design specs**, not implementation. There is no frontend codebase
yet; the deliverable is wireframes, state maps, visualization specs and
handoff notes an engineer can build from. Every numeric value, error and
status referenced in the flows is grounded in the contracts in `src/` and
`stellar/contracts/`, so the handoff is buildable as written.

## Scope: two chains, one product

Ndi-Fi runs on Ethereum (Solidity, `src/`) and Stellar (Soroban,
`stellar/contracts/`). The frontend must present both as one coherent product
while respecting the differences that matter to users:

- **Lending — Ethereum** has two contracts: `NdiFiVault` (ERC-4626
  deposit/withdraw into `nzETH` shares) and `NdiFiLending` (collateralized
  borrow/repay with Chainlink price feeds, health factor and liquidation).
- **Lending — Stellar** is a single ERC-4626-style vault (`ndi_lending`) over a
  SEP-41 asset (XLM or USDC) where one owner-approved borrower draws liquidity
  at a fixed APR, raising the share price for depositors. There is no
  per-user collateralized borrow on Stellar in the MVP.
- **Staking — Ethereum** stakes Uniswap V3 NFT positions (`NdiStaking`); the
  `NdiFiStaking` variant stakes an ERC-20 into an ERC-4626 vault for a linear
  APY in NDI.
- **Staking — Stellar** stakes a SEP-41 LP token and earns NDI; unstake needs a
  cooldown, or `emergency_withdraw` forfeits pending rewards.

Designs mark chain-specific behaviour explicitly. Anything not marked is
shared and identical across chains.

## Design tokens

The protocol has no published brand. The tokens below are the **proposed**
visual language for the frontend. They are intentionally small, dark-first
(DeFi default) and high-contrast for accessibility. Pick them up verbatim in
the build; do not invent new values per screen.

### Color

| Token | Value | Use |
|---|---|---|
| `--bg-base` | `#0B0E11` | App background |
| `--bg-surface` | `#141921` | Cards, panels, inputs |
| `--bg-surface-raised` | `#1B2230` | Hover, dropdowns, modals |
| `--border-subtle` | `#232B38` | Card borders, dividers |
| `--text-primary` | `#F5F7FA` | Body copy, headings |
| `--text-secondary` | `#9AA6B2` | Labels, metadata |
| `--text-muted` | `#5C6773` | Disabled, hints |
| `--accent` | `#5B8DEF` | Primary actions, links, focus ring |
| `--accent-strong` | `#3F6FD9` | Primary button hover/press |
| `--positive` | `#2EBA8A` | Safe health factor, success, APR up |
| `--warning` | `#E8A33D` | Caution, cooldown active, near threshold |
| `--negative` | `#E5534E` | Liquidatable, error, loss |
| `--ndi` | `#A06BFF` | NDI token accent (rewards branding only) |

Semantic aliases keep screen code readable: `--health-safe` = `--positive`,
`--health-caution` = `--warning`, `--health-danger` = `--negative`.

### Typography

```
font-family: "Inter", system-ui, -apple-system, "Segoe UI", sans-serif;
font-family mono (addresses, amounts, hashes): "JetBrains Mono", ui-monospace, monospace;
```

| Style | Size / weight | Line height | Used for |
|---|---|---|---|
| Display | 48 / 700 | 1.05 | Hero headline |
| H1 | 32 / 700 | 1.15 | Page titles |
| H2 | 24 / 700 | 1.2 | Section titles |
| H3 | 18 / 600 | 1.3 | Card titles |
| Body | 16 / 400 | 1.5 | Paragraphs |
| Label | 13 / 600 | 1.2 | Field labels, tags (uppercase, letter-spacing 0.04em) |
| Mono | 14 / 500 | 1.4 | Addresses, amounts, IDs |

### Spacing, radius, elevation

4px base scale: `4 / 8 / 12 / 16 / 24 / 32 / 48 / 64`. Card radius `12px`,
button/input radius `8px`, pill radius `999px`. Elevation is two steps only:
`--shadow-card` (`0 1px 0 rgba(255,255,255,0.03), 0 8px 24px rgba(0,0,0,0.35)`)
and `--shadow-modal` (same plus `0 0 0 1px var(--border-subtle)`). No drop
shadows on text.

### Motion

- State transitions (hover, focus, enabled→disabled): `120ms ease-out`.
- Modal/sheet enter: `200ms ease-out`; exit `150ms ease-in`.
- Loading shimmer: `1.2s` linear infinite, `--bg-surface` → `--bg-surface-raised`.
- Under `prefers-reduced-motion: reduce`, remove shimmer and nonessential
  transitions; skeletons remain static and progress is communicated in text.
- Countdown/progress: animate width over the real remaining duration, never a
  fake spinner.

### Number formatting

- Native token amounts: up to 6 significant decimals, thousands separators.
- Stellar amounts: contracts work in the asset's smallest unit (XLM = 7-decimal
  stroops; USDC = 6 decimals). Show the human amount in inputs, never the raw
  smallest unit. See `02-lending-flows.md` §units.
- Health factor: render as `1.23x` (contract returns an integer where `100` =
  `1.00x` on Ethereum; Stellar has no per-user health factor).
- Percentages: one decimal. APR vs APY must never be swapped — NdiFiStaking is
  APY, `ndi_lending` and `ndi_staking` rates are APR.
- Addresses: `0x1234…abcd` truncation with full value on click (see
  `04-wallet-connection.md` §account-menu).

## Shared components

These recur across all four specs; define them once here.

- **`<AmountInput>`** — numeric input with a right-aligned asset picker, a
  "Max" button (fills `maxWithdraw` / `maxRedeem` / wallet balance as
  appropriate), and a live "≈ X.XX shares" preview underneath. Rejects
  negative, non-numeric, and values above the on-chain max.
- **`<HealthGauge>`** — semi-circular gauge, green/amber/red by threshold. See
  `02-lending-flows.md` §risk.
- **`<StatChip>`** — label + value, mono value, secondary label. Used by the
  stats strip and per-screen positions.
- **`<TxToast>`** — queued / pending / success / failed states with a link to
  the explorer (Etherscan / Stellar Expert) and a "view in wallet" action.
- **`<ChainBadge>`** — small pill showing the active chain + network, reused
  by the wallet button and every action confirm sheet.
- **`<EmptyState>`** — icon, one-line title, one-line hint, optional CTA.
- **`<ErrorState>`** — icon, plain-English cause, the raw contract code for
  power users, and a single recovery action.

## Responsiveness

Mobile-first. Breakpoints:

- `< 640px` — single column, bottom action sheet replaces modals, hero stacks
  vertically, stats strip becomes a 2×2 grid.
- `640–1024px` — two-column where it helps, hero side-by-side.
- `> 1024px` — full desktop grid; max content width `1200px`, centred.

Every wireframe below ships a desktop and a mobile variant. Touch targets
`≥ 44px`. No hover-dependent affordances on `< 1024px` — always pair hover
states with a visible control.

## Accessibility (applies to all screens and shared components)

Target **WCAG 2.2 Level AA**. Treat these as design and implementation
requirements; verify the actual rendered color pairs and interactions rather
than assuming token names guarantee compliance.

### Keyboard and focus

- Every action, menu, tab, and form control works with a keyboard. Use native
  controls where possible; preserve a logical tab order and never use positive
  `tabindex`.
- Show a persistent focus indicator on every interactive control: at least a
  `2px` outline with `2px` offset, using a color that contrasts with adjacent
  surfaces in both themes. Do not remove the browser outline without an
  equivalent replacement. Check focus in forced-colors mode too.
- On opening a dialog, move focus into it and keep Tab navigation inside until
  it closes. Escape closes it unless the action is explicitly non-dismissible;
  restore focus to the opener and prevent interaction with the background.
- Do not communicate hover-only actions. Touch targets are at least `44 ×
  44px` where practical, as specified under Responsiveness.

### Screen readers and semantics

- Use landmarks, a single descriptive page-level heading, correctly nested
  headings, native buttons/links, and programmatically associated form labels.
  Associate field errors and hints with their inputs; move focus to an error
  summary after failed form submission when appropriate.
- Use `aria-busy="true"` on the region being loaded, not the whole page, and
  provide a concise textual loading status. Hide purely decorative skeleton
  shapes from the accessibility tree.
- Announce meaningful asynchronous changes, not every animation tick or poll.
  Use a persistent `role="status"` / `aria-live="polite"` region for routine
  updates and `role="alert"` / assertive announcements only for urgent errors.
  Avoid duplicate announcements when the same message is already visible.
- **Dialogs:** use `role="dialog"` (or `alertdialog` only for urgent,
  interruptive decisions), `aria-modal="true"`, and an accessible name via
  `aria-labelledby` or `aria-label`. Include visible title text and the focus
  behavior above.
- **Toasts:** routine success, pending, and informational messages use
  `role="status"` with polite announcements; reserve `role="alert"` for
  urgent failures. Do not move focus to a toast. Give any dismiss/action
  controls accessible names and enough time to read; important transaction
  outcomes must also remain available in the page.
- `aria-live` is for changes that need announcing, not static content. Do not
  put rapidly updating amounts, countdowns, or polling values in a live region
  on every tick; announce a completed action or a meaningful state change.

### Contrast, color, and motion

- Normal text meets **4.5:1** contrast; large text (at least 24px regular or
  18.66px bold) meets **3:1**. Meaningful icons, control boundaries, and focus
  indicators meet **3:1** against adjacent colors. Check every theme and state,
  including disabled, hover, error, and loading.
- Never rely on color alone for meaning. Pair status colors with visible text
  and/or a distinct icon or pattern (for example, “Confirmed” with a check,
  not just a green indicator).
- Respect `prefers-reduced-motion`: remove shimmer and nonessential movement;
  keep state changes understandable without animation. Show countdown and
  progress values in text even when a visual progress indicator is present.

## Loading and skeleton states

Use the smallest loading treatment that keeps context and geometry stable.
Loading is distinct from empty, error, and unavailable states; replace it with
the appropriate state once the request completes.

| Pattern | Use when | Presentation |
|---|---|---|
| **Skeleton** | First load of a content region with a known layout and several values or rows. | Match the loaded content’s structure and dimensions; do not make placeholder shapes interactive. |
| **Spinner** | A short, indeterminate action is underway, such as connecting a wallet or submitting a transaction. | Keep it beside the action’s label or in the action surface, and state what is happening in text. Never show a spinner by itself. |
| **Inline status** | A small independent value is recalculating, or existing content is being refreshed. | Keep the surrounding content visible; show a concise “Updating…” / pending status near the affected value or control. |

### Skeleton shapes

Build placeholders from the same layout wrappers, spacing, and responsive
breakpoints as their loaded components. Match line count and approximate
content widths, reserve media dimensions, and keep the final content from
changing card or page height when it arrives.

| Component | Placeholder shape |
|---|---|
| Hero | Headline and supporting-copy lines, CTA-sized blocks, and a reserved illustration/stat panel. |
| `<StatChip>` / stats strip | Label line, value line sized for the expected number, and secondary line; retain the final grid slots. |
| Position / pool cards | Card title, label-value rows, and any chart or gauge area at its final aspect ratio. |
| Action form | Title, asset/amount control, helper/preview lines, and button-sized block; preserve form height and do not imply placeholder controls can be used. |
| Data table / asset list | Header and representative rows with the same column widths, row heights, and responsive stacking as real items. |
| Wallet picker / connection state | Wallet-row blocks matching icon, name, and status columns; once a wallet is selected, use a labelled spinner for the connection action instead. |

### Preventing layout shift

- Reserve the final component dimensions and grid slots before data arrives.
  Keep labels, headings, card padding, row heights, and chart aspect ratios
  constant between loading and loaded states.
- For a background refresh, retain the last successful data and show an inline
  updating indicator instead of replacing the content with skeletons.
- For initial loads, replace the skeleton in place; do not append results below
  it or change the surrounding layout. Prefer tabular numerals or a stable
  value area when figures change width.
- Mark the affected region busy and expose a concise status to assistive
  technology. Skeleton decoration itself is hidden from screen readers.
- Shimmer uses the motion token above and becomes a static placeholder when
  reduced motion is requested. Do not use flashing or high-contrast shimmer.

## How to use these specs to build

1. Implement the tokens and shared components above first.
2. Build wallet connection (#140) — every other screen depends on it.
3. Build the landing page (#136) — it links into lending and staking.
4. Build lending (#137) and staking (#138) positions; they share the same
   "position card" skeleton and the same state map vocabulary.
5. Wire each action to the exact contract calls listed in the **Handoff**
   section of its spec.

## Status

Design draft for review. Open questions are flagged inline with **Q:**.
Acceptance criteria for each issue are reproduced at the end of its spec with
checkboxes.

## Acceptance criteria — #151 and #144

### #151 — Accessibility guidelines

- [x] Keyboard, screen reader, focus, and WCAG AA contrast standards — §Accessibility.
- [x] ARIA patterns for dialogs, toasts, busy regions, and live announcements — §Screen readers and semantics.
- [x] Reduced-motion and color-not-only rules — §Contrast, color, and motion.
- [x] Accessibility checklist added to the pull request template.

### #144 — Loading and skeleton states

- [x] Skeleton shapes defined for major screen and component types — §Skeleton shapes.
- [x] Shimmer and reduced-motion behavior specified — §Motion and §Skeleton shapes.
- [x] Spinner vs skeleton vs inline status usage defined — §Loading and skeleton states.
- [x] Stable component geometry and in-place loading-to-content transitions specified — §Preventing layout shift.
