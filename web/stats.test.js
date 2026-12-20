/**
 * Tests for stats.js helper functions (issue #149)
 * Node built-in test runner — no external dependencies.
 *
 * Run: node --test web/stats.test.js
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

// ── Inline the pure helpers so we don't have to load the full stats.js
// (which accesses DOM globals on import) ──────────────────────────────────────

function fmtUsd(value) {
  if (!Number.isFinite(value)) return '—';
  if (value >= 1e9) return `$${(value / 1e9).toFixed(2)}B`;
  if (value >= 1e6) return `$${(value / 1e6).toFixed(2)}M`;
  if (value >= 1e3) return `$${(value / 1e3).toFixed(1)}K`;
  return `$${value.toFixed(2)}`;
}

function fmtToken(value, symbol = '') {
  if (!Number.isFinite(value)) return '—';
  const display = value >= 1e6
    ? `${(value / 1e6).toFixed(2)}M`
    : value >= 1e3
    ? `${(value / 1e3).toFixed(1)}K`
    : value.toLocaleString();
  return symbol ? `${display} ${symbol}` : display;
}

function fmtPct(pct) {
  if (!Number.isFinite(pct)) return '—';
  return `${pct.toFixed(2)}%`;
}

// Stellar amounts are integers in stroops (7 decimals). Accepts a raw stroop
// integer (number, bigint or numeric string) and returns a human-readable
// token amount with up to 7 decimals, trimming trailing zeros.
function fmtStellarAmount(raw, symbol = '') {
  if (raw === null || raw === undefined || raw === '') return '—';
  let stroops;
  try {
    stroops = typeof raw === 'bigint' ? raw : BigInt(String(raw).trim());
  } catch {
    return '—';
  }
  const negative = stroops < 0n;
  const abs = negative ? -stroops : stroops;
  const whole = abs / 10_000_000n;
  const frac = (abs % 10_000_000n).toString().padStart(7, '0').replace(/0+$/, '');
  const wholeStr = whole.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const display = `${negative ? '-' : ''}${wholeStr}${frac ? `.${frac}` : ''}`;
  return symbol ? `${display} ${symbol}` : display;
}

// ── fmtUsd ────────────────────────────────────────────────────────────────────
describe('fmtUsd', () => {
  it('formats billions', () => assert.equal(fmtUsd(1_500_000_000), '$1.50B'));
  it('formats millions', () => assert.equal(fmtUsd(2_400_000),   '$2.40M'));
  it('formats thousands', () => assert.equal(fmtUsd(5_300),      '$5.3K'));
  it('formats sub-thousand', () => assert.equal(fmtUsd(42.5),    '$42.50'));
  it('formats zero', () => assert.equal(fmtUsd(0),               '$0.00'));
  it('returns dash for NaN', () => assert.equal(fmtUsd(NaN),     '—'));
  it('returns dash for Infinity', () => assert.equal(fmtUsd(Infinity), '—'));
  it('returns dash for negative Infinity', () => assert.equal(fmtUsd(-Infinity), '—'));
});

// ── fmtToken ──────────────────────────────────────────────────────────────────
describe('fmtToken', () => {
  it('formats millions with symbol', () => assert.equal(fmtToken(8_500_000, 'NDI'), '8.50M NDI'));
  it('formats thousands with symbol', () => assert.equal(fmtToken(1_200, 'NDI'),    '1.2K NDI'));
  it('formats small amounts', () => assert.equal(fmtToken(42, 'NDI'),               '42 NDI'));
  it('formats without symbol', () => assert.equal(fmtToken(1_000_000),              '1.00M'));
  it('returns dash for NaN', () => assert.equal(fmtToken(NaN, 'NDI'),               '—'));
});

// ── fmtPct ────────────────────────────────────────────────────────────────────
describe('fmtPct', () => {
  it('formats integer percent', () => assert.equal(fmtPct(50),     '50.00%'));
  it('formats decimal percent', () => assert.equal(fmtPct(4.75),   '4.75%'));
  it('formats zero', () => assert.equal(fmtPct(0),                 '0.00%'));
  it('formats 100', () => assert.equal(fmtPct(100),                '100.00%'));
  it('returns dash for NaN', () => assert.equal(fmtPct(NaN),       '—'));
});

// ── Stats data shape ──────────────────────────────────────────────────────────
describe('stats data contract', () => {
  const mockData = {
    tvlUsd:              1_240_000,
    borrowsUsd:            620_000,
    stakedNdi:          8_500_000,
    aprPct:                   4.75,
    utilisationPct:          50,
    collateralFactorPct:     75,
  };

  it('TVL renders correctly', () =>
    assert.equal(fmtUsd(mockData.tvlUsd), '$1.24M'));

  it('borrows renders correctly', () =>
    assert.equal(fmtUsd(mockData.borrowsUsd), '$620.0K'));

  it('staked renders correctly', () =>
    assert.equal(fmtToken(mockData.stakedNdi, 'NDI'), '8.50M NDI'));

  it('APR renders correctly', () =>
    assert.equal(fmtPct(mockData.aprPct), '4.75%'));

  it('utilisation is within 0-100', () => {
    assert.ok(mockData.utilisationPct >= 0);
    assert.ok(mockData.utilisationPct <= 100);
  });

  it('collateral factor is within 0-100', () => {
    assert.ok(mockData.collateralFactorPct >= 0);
    assert.ok(mockData.collateralFactorPct <= 100);
  });

  it('utilisation < collateral factor (sane protocol config)', () =>
    assert.ok(mockData.utilisationPct < mockData.collateralFactorPct));
});

// ── fmtStellarAmount (7-decimal stroops) ──────────────────────────────────────
describe('fmtStellarAmount', () => {
  it('formats whole tokens', () =>
    assert.equal(fmtStellarAmount(1_000_000_000_000n, 'NDI'), '100,000 NDI'));

  it('formats fractional stroops', () =>
    assert.equal(fmtStellarAmount(12_345_678n, 'NDI'), '1.2345678 NDI'));

  it('trims trailing zeros in the fractional part', () =>
    assert.equal(fmtStellarAmount(15_000_000n, 'NDI'), '1.5 NDI'));

  it('formats a single stroop', () =>
    assert.equal(fmtStellarAmount(1n, 'NDI'), '0.0000001 NDI'));

  it('formats zero', () =>
    assert.equal(fmtStellarAmount(0n, 'NDI'), '0 NDI'));

  it('formats without a symbol', () =>
    assert.equal(fmtStellarAmount(25_000_000n), '2.5'));

  it('accepts numeric strings', () =>
    assert.equal(fmtStellarAmount('10000000', 'NDI'), '1 NDI'));

  it('accepts plain numbers', () =>
    assert.equal(fmtStellarAmount(10_000_000, 'NDI'), '1 NDI'));

  it('formats negative amounts', () =>
    assert.equal(fmtStellarAmount(-25_000_000n, 'NDI'), '-2.5 NDI'));

  it('returns dash for null', () => assert.equal(fmtStellarAmount(null, 'NDI'), '—'));
  it('returns dash for undefined', () => assert.equal(fmtStellarAmount(undefined, 'NDI'), '—'));
  it('returns dash for empty string', () => assert.equal(fmtStellarAmount('', 'NDI'), '—'));
  it('returns dash for non-numeric string', () => assert.equal(fmtStellarAmount('abc', 'NDI'), '—'));
  it('returns dash for NaN', () => assert.equal(fmtStellarAmount(NaN, 'NDI'), '—'));
  it('returns dash for fractional numbers', () => assert.equal(fmtStellarAmount(1.5, 'NDI'), '—'));
});

// ── ndi_token supply / cap / remaining data shape ─────────────────────────────
describe('ndi_token supply data contract', () => {
  const MAX_SUPPLY = 100_000_000n * 10_000_000n; // 100M NDI in stroops
  const mockSupply = {
    totalSupply:     42_500_000n * 10_000_000n,
    maxSupply:       MAX_SUPPLY,
    remainingSupply: MAX_SUPPLY - 42_500_000n * 10_000_000n,
  };

  it('total supply renders correctly', () =>
    assert.equal(fmtStellarAmount(mockSupply.totalSupply, 'NDI'), '42,500,000 NDI'));

  it('MAX_SUPPLY renders correctly', () =>
    assert.equal(fmtStellarAmount(mockSupply.maxSupply, 'NDI'), '100,000,000 NDI'));

  it('remaining supply renders correctly', () =>
    assert.equal(fmtStellarAmount(mockSupply.remainingSupply, 'NDI'), '57,500,000 NDI'));

  it('remaining supply equals cap minus total supply', () =>
    assert.equal(mockSupply.remainingSupply, mockSupply.maxSupply - mockSupply.totalSupply));

  it('total supply never exceeds MAX_SUPPLY', () =>
    assert.ok(mockSupply.totalSupply <= mockSupply.maxSupply));

  it('remaining supply is zero when fully minted', () => {
    const remaining = MAX_SUPPLY - MAX_SUPPLY;
    assert.equal(fmtStellarAmount(remaining, 'NDI'), '0 NDI');
  });

  it('handles fractional remaining supply', () => {
    const remaining = MAX_SUPPLY - (42_500_000n * 10_000_000n + 123_456n);
    assert.equal(fmtStellarAmount(remaining, 'NDI'), '57,499,999.9876544 NDI');
  });
});
