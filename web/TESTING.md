# Testing and Storybook (`web/`)

Requires Node 22.12+.

| Command | What it runs |
| --- | --- |
| `npm test` | Dependency-free unit tests (`node --test`, `*.test.js`). No install needed. |
| `npm ci && npm run test:components` | Component tests: Vitest + jsdom + Testing Library (`specs/*.spec.js`). |
| `npm run test:coverage` | The same with v8 coverage (`coverage/`, summary in CI). |
| `npm run storybook` | Storybook dev server on http://localhost:6006. |
| `npm run build-storybook` | Static Storybook in `storybook-static/`. |

## Component tests

- `specs/wallet-button.spec.js`, `deposit-form.spec.js`, `borrow-form.spec.js`:
  core flows, driven through the UI with `@testing-library/user-event`.
- Wallets are never real: `specs/mocks/freighter.js` mocks the
  `@stellar/freighter-api` module and `specs/mocks/wagmi.js` the `@wagmi/core`
  actions, both with `vi.fn()` so calls can be asserted.
- `specs/error-boundary.spec.js` forces a render crash with a throwing
  component and checks the recovery UI and the sanitized report.
- `specs/stories.spec.js` is the Storybook smoke check: every story renders
  and passes axe (colour contrast is left to the a11y addon in a browser).

## Storybook

Stories sit next to their component (`components/**/*.stories.js`). The
preview loads the design tokens, has a light/dark toolbar, and the a11y addon
fails on any axe violation.

CI (`.github/workflows/storybook.yml`) runs the smoke check, builds Storybook
and uploads it as the `storybook-static-<sha>` artifact on every PR (linked in
a PR comment). With the `CHROMATIC_PROJECT_TOKEN` secret set, it also publishes
to Chromatic for visual diffs; changes accepted on `main` become baselines.
