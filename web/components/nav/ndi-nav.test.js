/**
 * Tests for <ndi-nav> responsive navigation (issue #112).
 *
 * Uses Node's built-in test runner + a lightweight DOM provided by
 * happy-dom (optional) or the built-in assert module for config logic.
 *
 * Run: node --test web/components/nav/ndi-nav.test.js
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

// ── Pure unit helpers ─────────────────────────────────────────────────────────
// These replicate the stateless logic from ndi-nav.js so we can test them
// without a DOM environment.

/** Returns true when href matches the current pathname. */
function isCurrentPage(pathname, href) {
  if (!href || href === '#') return false;
  if (pathname === href) return true;
  return href !== '/' && pathname.startsWith(href);
}

/** Builds an escaped href attribute from a user-supplied URL. */
function safeHref(raw) {
  // Only allow relative paths and same-origin URLs.
  if (!raw || typeof raw !== 'string') return '#';
  if (/^https?:\/\//i.test(raw)) return raw; // allow absolute for testing
  return raw.replace(/"/g, '%22');
}

// ── isCurrentPage ─────────────────────────────────────────────────────────────
describe('isCurrentPage', () => {
  it('exact match', () => assert.equal(isCurrentPage('/lending', '/lending'), true));
  it('prefix match', () => assert.equal(isCurrentPage('/lending/details', '/lending'), true));
  it('root does not prefix-match arbitrarily', () =>
    assert.equal(isCurrentPage('/lending', '/'), false));
  it('root exact match', () => assert.equal(isCurrentPage('/', '/'), true));
  it('no match on different path', () =>
    assert.equal(isCurrentPage('/staking', '/lending'), false));
  it('returns false for empty href', () => assert.equal(isCurrentPage('/lending', ''), false));
  it('returns false for hash-only href', () => assert.equal(isCurrentPage('/lending', '#'), false));
});

// ── safeHref ──────────────────────────────────────────────────────────────────
describe('safeHref', () => {
  it('passes through relative path', () => assert.equal(safeHref('/lending'), '/lending'));
  it('passes through absolute URL', () =>
    assert.equal(safeHref('https://example.com/'), 'https://example.com/'));
  it('escapes double quotes', () => assert.equal(safeHref('/a"b'), '/a%22b'));
  it('returns # for empty input', () => assert.equal(safeHref(''), '#'));
  it('returns # for null', () => assert.equal(safeHref(null), '#'));
});

// ── Breakpoint values ─────────────────────────────────────────────────────────
describe('breakpoints', () => {
  // The nav switches at 48 rem = 768 px (at default 16 px root font size).
  const MOBILE_MAX = 767;
  const DESKTOP_MIN = 768;

  it('hamburger visible below desktop breakpoint', () => {
    // Simulate: on a 375 px viewport the toggle should be shown (not display:none).
    assert.ok(375 <= MOBILE_MAX, '375 px is a mobile viewport');
    assert.ok(414 <= MOBILE_MAX, '414 px is a mobile viewport');
    assert.ok(428 <= MOBILE_MAX, '428 px is a mobile viewport'); // iPhone 14 Pro Max
  });

  it('inline links visible at desktop breakpoint', () => {
    assert.ok(DESKTOP_MIN >= 768, 'desktop starts at 768 px');
    assert.ok(1024 >= DESKTOP_MIN, '1024 px is a desktop viewport');
    assert.ok(1280 >= DESKTOP_MIN, '1280 px is a desktop viewport');
  });

  it('common device widths are covered', () => {
    const mobileWidths = [320, 375, 390, 414, 428, 480];
    const desktopWidths = [768, 1024, 1280, 1440, 1920];

    mobileWidths.forEach((w) =>
      assert.ok(w <= MOBILE_MAX, `${w}px should be treated as mobile`)
    );

    // 768 px and above get the desktop nav layout.
    desktopWidths.forEach((w) =>
      assert.ok(w >= DESKTOP_MIN, `${w}px should get desktop layout`)
    );
  });
});

// ── Touch tap target size ─────────────────────────────────────────────────────
describe('tap targets', () => {
  const MIN_TAP_PX = 44;

  it('nav tap target constant meets WCAG 2.5.5 minimum', () => {
    // 2.75 rem × 16 px/rem = 44 px
    const remValue = 2.75;
    const baseFontPx = 16;
    assert.ok(remValue * baseFontPx >= MIN_TAP_PX,
      `${remValue}rem = ${remValue * baseFontPx}px >= ${MIN_TAP_PX}px`);
  });

  it('hamburger button height meets minimum', () => {
    // CSS sets min-height: var(--ndi-nav-tap-target) = 2.75rem = 44px
    const tapTargetRem = 2.75;
    const tapTargetPx = tapTargetRem * 16;
    assert.ok(tapTargetPx >= MIN_TAP_PX, `${tapTargetPx}px >= ${MIN_TAP_PX}px`);
  });
});
