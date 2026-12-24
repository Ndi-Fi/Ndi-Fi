# `<ndi-nav>` — Responsive Navigation

A sticky, mobile-first navigation bar implemented as a custom element.

## Features

- **Mobile** (< 768 px): collapsible vertical drawer behind a hamburger button.
- **Desktop** (≥ 768 px): inline horizontal link list.
- All interactive elements have a **minimum 44 × 44 px** touch target (WCAG 2.5.5).
- Closes on `Escape`, focus-out, and viewport resize to desktop width.
- Marks the active link with `aria-current="page"` based on `window.location.pathname`.
- Respects `prefers-reduced-motion` and `prefers-color-scheme` / `data-theme`.
- Safe-area insets for iPhone notch / home bar.

## Usage

```html
<link rel="stylesheet" href="./design-tokens/tokens.css" />
<link rel="stylesheet" href="./components/nav/ndi-nav.css" />
<script type="module" src="./components/nav/ndi-nav.js"></script>

<ndi-nav logo-href="/" logo-label="Ndi-Fi">
  <a href="/lending" data-nav-item>Lending</a>
  <a href="/staking" data-nav-item>Staking</a>
  <a href="/stats"   data-nav-item>Stats</a>
</ndi-nav>
```

## Attributes

| Attribute    | Type   | Default  | Description                                     |
|---|---|---|---|
| `logo-href`  | string | `/`      | `href` for the brand link.                      |
| `logo-label` | string | `Ndi-Fi` | Accessible name for the brand link.             |

## Slots

Add links with `[data-nav-item]` as direct children. They are cloned into both
the desktop inline list and the mobile drawer.

## CSS Custom Properties

| Property               | Default            | Description                        |
|---|---|---|
| `--ndi-nav-bg`         | surface token      | Bar background colour.             |
| `--ndi-nav-fg`         | foreground token   | Text colour.                       |
| `--ndi-nav-accent`     | primary token      | Active / hover accent.             |
| `--ndi-nav-height`     | `3.5rem` (56 px)   | Bar height.                        |
| `--ndi-nav-tap-target` | `2.75rem` (44 px)  | Minimum interactive element size.  |
| `--ndi-nav-z`          | `100`              | `z-index` for the sticky bar.      |
| `--ndi-nav-max-width`  | `72rem`            | Content max-width.                 |

## Breakpoints

| Viewport   | Layout                              |
|---|---|
| < 48 rem (767 px)  | Hamburger button + collapsible drawer |
| ≥ 48 rem (768 px)  | Inline horizontal link list            |

## Accessibility

- Uses `role="navigation"` / `aria-label="Main navigation"`.
- Hamburger button uses `aria-expanded` and `aria-controls`.
- Drawer uses `aria-hidden` when closed.
- All links support `:focus-visible` outlines.
- Closes on `Escape` key.
- Focus returns to the toggle button when the drawer closes.

## Testing

```bash
node --test web/components/nav/ndi-nav.test.js
```
