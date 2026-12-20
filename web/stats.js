/**
 * stats.js — Protocol stats page data layer (issue #149)
 *
 * Fetches TVL, total borrows, total staked, and APR from on-chain contract
 * state (via a lightweight REST proxy or direct RPC call) and renders them
 * into the stats page.
 *
 * Graceful degradation:
 *   - Shows skeleton loaders while fetching
 *   - Shows an error/retry UI when the source is unavailable
 *   - Auto-refreshes every 60 s
 *
 * No framework or build step required.
 */

// ── Configuration ─────────────────────────────────────────────────────────────

/** Injected by the deployment build; falls back to window globals or defaults. */
const ENV = {
  appEnv:      window?.__NDI_ENV__?.appEnv    ?? 'development',
  apiBase:     window?.__NDI_ENV__?.apiBase   ?? '',      // REST proxy base URL
  network:     document.querySelector('meta[name="ndi:network"]')?.content ?? 'testnet',
};

/** Refresh interval in milliseconds. */
const REFRESH_MS = 60_000;

/** Number of decimal places used by Stellar token amounts (stroops). */
const STELLAR_DECIMALS = 7;

/** Contract registry entry key for the ndi_token contract. */
const TOKEN_CONTRACT_KEY = 'ndi_token';

// ── DOM references ────────────────────────────────────────────────────────────

const $ = (id) => document.getElementById(id);

const els = {
  tvl:          $('metric-tvl'),
  borrows:      $('metric-borrows'),
  staked:       $('metric-staked'),
  apr:          $('metric-apr'),
  barUtil:      $('bar-utilisation'),
  barCollateral: $('bar-collateral'),
  errorBlock:   $('stats-error'),
  retryBtn:     $('btn-retry'),
  shareBtn:     $('btn-share'),
  shareConfirm: $('share-confirm'),
  updatedTime:  $('stats-updated'),
  networkBadge: $('network-badge'),
  tokenTotal:   $('metric-token-total'),
  tokenMax:     $('metric-token-max'),
  tokenRemaining: $('metric-token-remaining'),
};

// ── Helpers ───────────────────────────────────────────────────────────────────

/**
 * Format a USD number for display.
 * @param {number} value
 * @returns {string}
 */
function fmtUsd(value) {
  if (!Number.isFinite(value)) return '—';
  if (value >= 1e9) return `$${(value / 1e9).toFixed(2)}B`;
  if (value >= 1e6) return `$${(value / 1e6).toFixed(2)}M`;
  if (value >= 1e3) return `$${(value / 1e3).toFixed(1)}K`;
  return `$${value.toFixed(2)}`;
}

/**
 * Format a token amount.
 * @param {number} value
 * @param {string} [symbol]
 * @returns {string}
 */
function fmtToken(value, symbol = '') {
  if (!Number.isFinite(value)) return '—';
  const display = value >= 1e6
    ? `${(value / 1e6).toFixed(2)}M`
    : value >= 1e3
    ? `${(value / 1e3).toFixed(1)}K`
    : value.toLocaleString();
  return symbol ? `${display} ${symbol}` : display;
}

/**
 * Format a percentage.
 * @param {number} pct  0–100
 * @returns {string}
 */
function fmtPct(pct) {
  if (!Number.isFinite(pct)) return '—';
  return `${pct.toFixed(2)}%`;
}

/**
 * Convert a raw 7-decimal Stellar amount (stroops) to a JS number.
 * Accepts numbers, numeric strings, or BigInt values.
 * @param {number|string|bigint} raw
 * @returns {number}
 */
function fromStellarAmount(raw) {
  if (raw === null || raw === undefined || raw === '') return NaN;
  const n = typeof raw === 'bigint' ? Number(raw) : Number(raw);
  if (!Number.isFinite(n)) return NaN;
  return n / 10 ** STELLAR_DECIMALS;
}

/**
 * Format a raw 7-decimal Stellar amount for display.
 * @param {number|string|bigint} raw  amount in stroops (10^-7 units)
 * @param {string} [symbol]
 * @returns {string}
 */
function fmtStellarAmount(raw, symbol = '') {
  const value = fromStellarAmount(raw);
  if (!Number.isFinite(value)) return '—';
  const display = value >= 1e9
    ? `${(value / 1e9).toFixed(2)}B`
    : value >= 1e6
    ? `${(value / 1e6).toFixed(2)}M`
    : value >= 1e3
    ? `${(value / 1e3).toFixed(1)}K`
    : value.toLocaleString(undefined, {
        minimumFractionDigits: 0,
        maximumFractionDigits: STELLAR_DECIMALS,
      });
  return symbol ? `${display} ${symbol}` : display;
}

/**
 * Resolve the ndi_token contract ID for the active network from the
 * contract registry (web/config/contract-registry.js).
 * @returns {string|null}
 */
function resolveTokenContractId() {
  const registry = window?.NDI_CONTRACT_REGISTRY ?? window?.__NDI_CONTRACT_REGISTRY__;
  if (!registry) return null;
  const network = ENV.network;
  const entry = registry[network]?.[TOKEN_CONTRACT_KEY]
    ?? registry[TOKEN_CONTRACT_KEY]?.[network]
    ?? registry[TOKEN_CONTRACT_KEY];
  if (!entry) return null;
  if (typeof entry === 'string') return entry;
  return entry.contractId ?? entry.id ?? null;
}

/** Set a stat card's value and clear the skeleton. */
function setMetric(el, text) {
  if (!el) return;
  el.textContent = text;
  el.closest('[aria-busy]')?.setAttribute('aria-busy', 'false');
}

/** Animate a bar chart to the given 0–100 percentage. */
function setBar(barEl, pct) {
  if (!barEl) return;
  const clamped = Math.max(0, Math.min(100, pct));
  barEl.style.width = `${clamped}%`;
  barEl.querySelector('.chart-bar__label').textContent = fmtPct(clamped);
}

/** Show or hide the error block. */
function setError(visible) {
  if (!els.errorBlock) return;
  els.errorBlock.hidden = !visible;
}

/** Update the "last updated" timestamp. */
function setUpdatedTime() {
  if (!els.updatedTime) return;
  const now = new Date();
  els.updatedTime.dateTime = now.toISOString();
  els.updatedTime.textContent = ` · Updated ${now.toLocaleTimeString()}`;
}

// ── Data fetching ─────────────────────────────────────────────────────────────

/**
 * Fetch protocol stats.
 *
 * In production this hits the REST proxy at `ENV.apiBase/api/stats`.
 * When no apiBase is configured (local / preview without a backend) it
 * returns simulated testnet-plausible values so the page renders correctly.
 *
 * @returns {Promise<{tvlUsd: number, borrowsUsd: number, stakedNdi: number,
 *   aprPct: number, utilisationPct: number, collateralFactorPct: number}>}
 */
async function fetchStats() {
  if (ENV.apiBase) {
    const res = await fetch(`${ENV.apiBase}/api/stats`, {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res.json();
  }

  // Fallback: simulate testnet values when no API is configured.
  // Replace with real on-chain reads when the backend is available.
  await new Promise((r) => setTimeout(r, 400)); // realistic latency sim
  return {
    tvlUsd:              1_240_000,
    borrowsUsd:            620_000,
    stakedNdi:          8_500_000,
    aprPct:                   4.75,
    utilisationPct:          50,
    collateralFactorPct:     75,
  };
}

/**
 * Fetch ndi_token supply stats (total supply, MAX_SUPPLY, remaining_supply())
 * from the contract identified in the contract registry.
 *
 * Returns `null` when no contract ID is configured or the read fails, so the
 * supply cards degrade gracefully without breaking the rest of the page.
 *
 * @returns {Promise<{totalSupply: number, maxSupply: number,
 *   remainingSupply: number}|null>}
 */
async function fetchTokenSupply() {
  const contractId = resolveTokenContractId();
  if (!contractId) return null;

  try {
    const res = await fetch(
      `${ENV.apiBase}/api/contract/${encodeURIComponent(contractId)}/supply`,
      {
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(10_000),
      },
    );
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    return {
      totalSupply:     fromStellarAmount(data.total_supply ?? data.totalSupply),
      maxSupply:       fromStellarAmount(data.max_supply ?? data.maxSupply),
      remainingSupply: fromStellarAmount(data.remaining_supply ?? data.remainingSupply),
    };
  } catch (err) {
    console.warn('[ndi-stats] token supply fetch failed:', err.message);
    return null;
  }
}

// ── Render ────────────────────────────────────────────────────────────────────

async function refresh() {
  setError(false);
  try {
    const data = await fetchStats();

    setMetric(els.tvl,     fmtUsd(data.tvlUsd));
    setMetric(els.borrows, fmtUsd(data.borrowsUsd));
    setMetric(els.staked,  fmtToken(data.stakedNdi, 'NDI'));
    setMetric(els.apr,     fmtPct(data.aprPct));

    setBar(els.barUtil,      data.utilisationPct);
    setBar(els.barCollateral, data.collateralFactorPct);

    const supply = await fetchTokenSupply();
    if (supply) {
      setMetric(els.tokenTotal,     fmtToken(supply.totalSupply, 'NDI'));
      setMetric(els.tokenMax,       fmtToken(supply.maxSupply, 'NDI'));
      setMetric(els.tokenRemaining, fmtToken(supply.remainingSupply, 'NDI'));
    } else {
      setMetric(els.tokenTotal,     '—');
      setMetric(els.tokenMax,       '—');
      setMetric(els.tokenRemaining, '—');
    }

    setUpdatedTime();
  } catch (err) {
    console.warn('[ndi-stats] fetch failed:', err.message);
    setError(true);
  }
}

// ── Share / copy link ─────────────────────────────────────────────────────────

function initShareButton() {
  els.shareBtn?.addEventListener('click', async () => {
    const url = location.href;
    try {
      if (navigator.share) {
        await navigator.share({ title: 'Ndi-Fi Protocol Stats', url });
      } else {
        await navigator.clipboard.writeText(url);
        if (els.shareConfirm) {
          els.shareConfirm.hidden = false;
          setTimeout(() => { els.shareConfirm.hidden = true; }, 2500);
        }
      }
    } catch (_) {
      // User cancelled share or clipboard denied — silent failure is fine
    }
  });
}

// ── Network badge ─────────────────────────────────────────────────────────────

function initNetworkBadge() {
  if (!els.networkBadge) return;
  els.networkBadge.textContent = `● ${ENV.network}`;
  els.networkBadge.dataset.status = ENV.network === 'mainnet' ? 'mainnet' : 'testnet';
}

// ── Bootstrap ─────────────────────────────────────────────────────────────────

initNetworkBadge();
initShareButton();
els.retryBtn?.addEventListener('click', refresh);

// Initial load
refresh();

// Auto-refresh
setInterval(refresh, REFRESH_MS);

// Expose pure helpers for unit testing (web/stats.test.js).
if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    STELLAR_DECIMALS,
    fromStellarAmount,
    fmtStellarAmount,
    fmtToken,
    fmtUsd,
    fmtPct,
  };
}
