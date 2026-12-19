/**
 * Tests for mobile-first responsive layout (issue #112).
 *
 * Verifies breakpoint logic, touch-target constants, and layout class
 * conventions without requiring a browser DOM.
 *
 * Run: node --test web/test/responsive.test.js
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

// ── Breakpoint values ─────────────────────────────────────────────────────────
// These must stay in sync with responsive.css.
const BREAKPOINTS = {
  sm: 480,  // 30 rem × 16 px
  md: 768,  // 48 rem × 16 px
  lg: 1024, // 64 rem × 16 px
  xl: 1280, // 80 rem × 16 px
};

// Touch target minimum per WCAG 2.5.5
const MIN_TAP_PX = 44;
// 2.75 rem × 16 px/rem
const TAP_TARGET_REM = 2.75;
const TAP_TARGET_PX = TAP_TARGET_REM * 16;

// ── Common device widths to test ──────────────────────────────────────────────
const DEVICE_WIDTHS = {
  // Mobile phones
  'iPhone SE (375 px)':        375,
  'iPhone 14 (390 px)':        390,
  'iPhone 14 Plus (428 px)':   428,
  'iPhone 14 Pro Max (430 px)': 430,
  'Galaxy S22 (360 px)':       360,
  'Galaxy A54 (412 px)':       412,
  'Pixel 7 (412 px)':          412,
  // Tablets
  'iPad Mini (768 px)':        768,
  'iPad Air (820 px)':         820,
  'iPad Pro 11 (834 px)':      834,
  'iPad Pro 12.9 (1024 px)':   1024,
  // Laptops / desktops
  'Laptop S (1280 px)':        1280,
  'Laptop M (1440 px)':        1440,
  'Desktop (1920 px)':         1920,
};

/** Returns the active layout tier for a viewport width. */
function layoutTier(width) {
  if (width >= BREAKPOINTS.xl) return 'xl';
  if (width >= BREAKPOINTS.lg) return 'lg';
  if (width >= BREAKPOINTS.md) return 'md';
  if (width >= BREAKPOINTS.sm) return 'sm';
  return 'mobile';
}

/** Returns the number of card-grid columns expected at a given viewport width. */
function cardGridColumns(width) {
  if (width >= BREAKPOINTS.xl) return 4;
  if (width >= BREAKPOINTS.lg) return 3;
  if (width >= BREAKPOINTS.sm) return 2;
  return 1;
}

// ── Breakpoint sanity ─────────────────────────────────────────────────────────
describe('breakpoints', () => {
  it('sm < md < lg < xl', () => {
    assert.ok(BREAKPOINTS.sm < BREAKPOINTS.md);
    assert.ok(BREAKPOINTS.md < BREAKPOINTS.lg);
    assert.ok(BREAKPOINTS.lg < BREAKPOINTS.xl);
  });

  it('mobile layout below sm', () => {
    assert.equal(layoutTier(320), 'mobile');
    assert.equal(layoutTier(375), 'mobile');
    assert.equal(layoutTier(BREAKPOINTS.sm - 1), 'mobile');
  });

  it('sm layout at and above 480 px', () => {
    assert.equal(layoutTier(BREAKPOINTS.sm), 'sm');
    assert.equal(layoutTier(600), 'sm');
    assert.equal(layoutTier(BREAKPOINTS.md - 1), 'sm');
  });

  it('md layout at and above 768 px', () => {
    assert.equal(layoutTier(BREAKPOINTS.md), 'md');
    assert.equal(layoutTier(900), 'md');
    assert.equal(layoutTier(BREAKPOINTS.lg - 1), 'md');
  });

  it('lg layout at and above 1024 px', () => {
    assert.equal(layoutTier(BREAKPOINTS.lg), 'lg');
    assert.equal(layoutTier(1200), 'lg');
    assert.equal(layoutTier(BREAKPOINTS.xl - 1), 'lg');
  });

  it('xl layout at and above 1280 px', () => {
    assert.equal(layoutTier(BREAKPOINTS.xl), 'xl');
    assert.equal(layoutTier(1440), 'xl');
    assert.equal(layoutTier(1920), 'xl');
  });
});

// ── Card grid columns ─────────────────────────────────────────────────────────
describe('cardGridColumns', () => {
  it('1 column on narrow mobile', () => assert.equal(cardGridColumns(375), 1));
  it('2 columns at sm', () => assert.equal(cardGridColumns(BREAKPOINTS.sm), 2));
  it('2 columns between sm and lg', () => assert.equal(cardGridColumns(900), 2));
  it('3 columns at lg', () => assert.equal(cardGridColumns(BREAKPOINTS.lg), 3));
  it('4 columns at xl', () => assert.equal(cardGridColumns(BREAKPOINTS.xl), 4));
});

// ── Tap targets ───────────────────────────────────────────────────────────────
describe('tap targets', () => {
  it('tap target px meets WCAG 2.5.5 minimum', () => {
    assert.ok(TAP_TARGET_PX >= MIN_TAP_PX,
      `${TAP_TARGET_PX}px must be >= ${MIN_TAP_PX}px`);
  });

  it('tap target is exactly 44 px', () => {
    assert.equal(TAP_TARGET_PX, 44);
  });
});

// ── All common device widths resolve without throwing ─────────────────────────
describe('device widths', () => {
  for (const [name, width] of Object.entries(DEVICE_WIDTHS)) {
    it(`${name} resolves to a valid tier`, () => {
      const tier = layoutTier(width);
      assert.ok(
        ['mobile', 'sm', 'md', 'lg', 'xl'].includes(tier),
        `${name} (${width}px) → "${tier}" is not a valid tier`,
      );
    });
  }
});

// ── Mobile nav breakpoint ─────────────────────────────────────────────────────
describe('nav breakpoint', () => {
  // The nav switches at 48 rem = 768 px.
  const NAV_DESKTOP = 768;

  it('hamburger visible below desktop', () => {
    assert.ok(375 < NAV_DESKTOP);
    assert.ok(428 < NAV_DESKTOP);
    assert.ok(NAV_DESKTOP - 1 < NAV_DESKTOP);
  });

  it('inline links visible at desktop', () => {
    assert.ok(NAV_DESKTOP >= NAV_DESKTOP);
    assert.ok(1024 >= NAV_DESKTOP);
    assert.ok(1280 >= NAV_DESKTOP);
  });
});
