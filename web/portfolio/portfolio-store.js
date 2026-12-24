// web/portfolio/portfolio-store.js
//
// Portfolio aggregation store.
//
// Aggregates a user's vault shares, loans, stakes and NDI balances across
// Ethereum and Stellar into a single normalized position model, converts
// values to USD using a price source, and exposes a small observable store
// (subscribe / getState / refresh) for the portfolio dashboard view.

const DEFAULT_POLL_INTERVAL_MS = 30_000;

const CHAINS = ['ethereum', 'stellar'];

/**
 * Normalized position kinds.
 */
const POSITION_KIND = {
  VAULT_SHARE: 'vault_share',
  LOAN: 'loan',
  STAKE: 'stake',
  NDI: 'ndi',
};

/**
 * Default price source. Resolves a USD price for a given asset symbol.
 * Consumers may inject their own price source via `createPortfolioStore`.
 */
function createDefaultPriceSource() {
  const prices = {
    NDI: 1,
    USDC: 1,
    USDT: 1,
    ETH: 3000,
    XLM: 0.1,
  };
  return {
    async getPrice(symbol) {
      if (!symbol) return 0;
      const key = String(symbol).toUpperCase();
      return Object.prototype.hasOwnProperty.call(prices, key) ? prices[key] : 0;
    },
  };
}

/**
 * Safely coerce a value to a finite number.
 */
function toNumber(value) {
  if (value === null || value === undefined) return 0;
  if (typeof value === 'number') return Number.isFinite(value) ? value : 0;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

/**
 * Normalize a raw position record into the unified position model.
 */
function normalizePosition(raw, chain, kind) {
  const amount = toNumber(raw.amount ?? raw.balance ?? raw.shares ?? raw.principal);
  const asset = raw.asset || raw.symbol || (kind === POSITION_KIND.NDI ? 'NDI' : 'NDI');
  return {
    id: raw.id || `${chain}:${kind}:${raw.contract || raw.address || asset}`,
    chain,
    kind,
    asset,
    amount,
    // Optional metadata preserved for the view.
    contract: raw.contract || raw.address || null,
    apy: raw.apy !== undefined ? toNumber(raw.apy) : null,
    // Populated during USD conversion.
    priceUsd: 0,
    valueUsd: 0,
  };
}

/**
 * Resolve the contract registry for a chain. The registry is expected to
 * expose per-chain contract accessors. We defensively support a few shapes.
 */
function getChainContracts(registry, chain) {
  if (!registry) return null;
  if (typeof registry.getChain === 'function') {
    return registry.getChain(chain);
  }
  if (registry[chain]) return registry[chain];
  return null;
}

/**
 * Fetch raw positions for a single chain from the configured contracts.
 * Each contract accessor is optional; missing accessors simply yield no
 * positions for that category.
 */
async function fetchChainPositions(registry, chain, userAddress) {
  const contracts = getChainContracts(registry, chain);
  if (!contracts) return [];

  const results = [];

  const collectors = [
    {
      kind: POSITION_KIND.VAULT_SHARE,
      fn: contracts.vault && contracts.vault.getShares,
    },
    {
      kind: POSITION_KIND.LOAN,
      fn: contracts.lending && contracts.lending.getLoans,
    },
    {
      kind: POSITION_KIND.STAKE,
      fn: contracts.staking && contracts.staking.getStakes,
    },
    {
      kind: POSITION_KIND.NDI,
      fn: contracts.ndi && contracts.ndi.getBalance,
    },
  ];

  for (const { kind, fn } of collectors) {
    if (typeof fn !== 'function') continue;
    try {
      const raw = await fn.call(
        kind === POSITION_KIND.VAULT_SHARE
          ? contracts.vault
          : kind === POSITION_KIND.LOAN
          ? contracts.lending
          : kind === POSITION_KIND.STAKE
          ? contracts.staking
          : contracts.ndi,
        userAddress
      );
      const list = Array.isArray(raw) ? raw : raw ? [raw] : [];
      for (const item of list) {
        if (!item) continue;
        results.push(normalizePosition(item, chain, kind));
      }
    } catch (err) {
      // A single failing contract should not break the whole portfolio.
      // Surface the error on the position list as a warning entry.
      results.push({
        id: `${chain}:${kind}:error`,
        chain,
        kind,
        asset: null,
        amount: 0,
        contract: null,
        apy: null,
        priceUsd: 0,
        valueUsd: 0,
        error: err && err.message ? err.message : String(err),
      });
    }
  }

  return results;
}

/**
 * Convert positions to USD using the price source.
 */
async function applyPrices(positions, priceSource) {
  const priceCache = new Map();
  const priced = [];

  for (const position of positions) {
    if (position.error) {
      priced.push(position);
      continue;
    }
    const symbol = position.asset;
    let price = priceCache.get(symbol);
    if (price === undefined) {
      try {
        price = toNumber(await priceSource.getPrice(symbol));
      } catch (_err) {
        price = 0;
      }
      priceCache.set(symbol, price);
    }
    priced.push({
      ...position,
      priceUsd: price,
      valueUsd: position.amount * price,
    });
  }

  return priced;
}

/**
 * Aggregate positions into per-kind and per-chain totals plus a grand total.
 */
function aggregate(positions) {
  const totalsByKind = {
    [POSITION_KIND.VAULT_SHARE]: 0,
    [POSITION_KIND.LOAN]: 0,
    [POSITION_KIND.STAKE]: 0,
    [POSITION_KIND.NDI]: 0,
  };
  const totalsByChain = {};
  for (const chain of CHAINS) totalsByChain[chain] = 0;

  let totalUsd = 0;

  for (const position of positions) {
    if (position.error) continue;
    const value = toNumber(position.valueUsd);
    totalUsd += value;
    if (totalsByKind[position.kind] !== undefined) {
      totalsByKind[position.kind] += value;
    }
    if (totalsByChain[position.chain] !== undefined) {
      totalsByChain[position.chain] += value;
    }
  }

  return { totalUsd, totalsByKind, totalsByChain };
}

/**
 * Create a portfolio store.
 *
 * @param {object} options
 * @param {object} options.registry      Contract registry (per-chain contracts).
 * @param {string} options.userAddress   User address to aggregate for.
 * @param {object} [options.priceSource] Price source with getPrice(symbol).
 * @param {number} [options.pollIntervalMs] Poll interval in ms.
 * @param {boolean} [options.autoStart]  Start polling immediately.
 */
function createPortfolioStore(options = {}) {
  const {
    registry,
    userAddress,
    priceSource = createDefaultPriceSource(),
    pollIntervalMs = DEFAULT_POLL_INTERVAL_MS,
    autoStart = false,
  } = options;

  const listeners = new Set();
  let pollTimer = null;
  let inFlight = null;

  let state = {
    loading: false,
    error: null,
    positions: [],
    totalUsd: 0,
    totalsByKind: {
      [POSITION_KIND.VAULT_SHARE]: 0,
      [POSITION_KIND.LOAN]: 0,
      [POSITION_KIND.STAKE]: 0,
      [POSITION_KIND.NDI]: 0,
    },
    totalsByChain: { ethereum: 0, stellar: 0 },
    isEmpty: true,
    lastUpdated: null,
  };

  function setState(patch) {
    state = { ...state, ...patch };
    for (const listener of listeners) {
      try {
        listener(state);
      } catch (_err) {
        // Listener errors must not break the store.
      }
    }
  }

  function getState() {
    return state;
  }

  function subscribe(listener) {
    if (typeof listener !== 'function') {
      throw new TypeError('subscribe requires a listener function');
    }
    listeners.add(listener);
    // Immediately emit current state to the new subscriber.
    try {
      listener(state);
    } catch (_err) {
      // ignore
    }
    return function unsubscribe() {
      listeners.delete(listener);
    };
  }

  async function doRefresh() {
    setState({ loading: true, error: null });

    try {
      const perChain = await Promise.all(
        CHAINS.map((chain) => fetchChainPositions(registry, chain, userAddress))
      );
      const rawPositions = perChain.flat();
      const priced = await applyPrices(rawPositions, priceSource);
      const totals = aggregate(priced);

      const isEmpty = priced.filter((p) => !p.error).length === 0;

      setState({
        loading: false,
        error: null,
        positions: priced,
        totalUsd: totals.totalUsd,
        totalsByKind: totals.totalsByKind,
        totalsByChain: totals.totalsByChain,
        isEmpty,
        lastUpdated: Date.now(),
      });

      return state;
    } catch (err) {
      setState({
        loading: false,
        error: err && err.message ? err.message : String(err),
      });
      return state;
    }
  }

  /**
   * Refresh the portfolio. Coalesces concurrent refreshes so that a poll
   * tick and a post-transaction refresh do not race.
   */
  function refresh() {
    if (inFlight) return inFlight;
    inFlight = doRefresh().finally(() => {
      inFlight = null;
    });
    return inFlight;
  }

  function startPolling() {
    if (pollTimer !== null) return;
    if (!pollIntervalMs || pollIntervalMs <= 0) return;
    pollTimer = setInterval(() => {
      refresh();
    }, pollIntervalMs);
    // Allow Node timers to be unref'd so tests can exit cleanly.
    if (pollTimer && typeof pollTimer.unref === 'function') {
      pollTimer.unref();
    }
  }

  function stopPolling() {
    if (pollTimer !== null) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
  }

  if (autoStart) {
    startPolling();
  }

  return {
    getState,
    subscribe,
    refresh,
    startPolling,
    stopPolling,
    // Expose internals for testing.
    _internals: {
      normalizePosition,
      aggregate,
      applyPrices,
      fetchChainPositions,
      POSITION_KIND,
    },
  };
}

module.exports = {
  createPortfolioStore,
  createDefaultPriceSource,
  normalizePosition,
  aggregate,
  applyPrices,
  fetchChainPositions,
  POSITION_KIND,
  CHAINS,
  DEFAULT_POLL_INTERVAL_MS,
};
```

File: web/portfolio/portfolio-store.test.js

```js
// web/portfolio/portfolio-store.test.js
//
// Unit tests for the portfolio aggregation store.

const assert = require('assert');
const {
  createPortfolioStore,
  createDefaultPriceSource,
  normalizePosition,
  aggregate,
  applyPrices,
  POSITION_KIND,
} = require('./portfolio-store');

function makeRegistry(overrides = {}) {
  return {
    ethereum: {
      vault: {
        getShares: async () => [
          { id: 'eth-vault-1', asset: 'NDI', amount: 100, contract: '0xvault' },
        ],
      },
      lending: {
        getLoans: async () => [
          { id: 'eth-loan-1', asset: 'USDC', amount: 500, contract: '0xlend' },
        ],
      },
      staking: {
        getStakes: async () => [
          { id: 'eth-stake-1', asset: 'NDI', amount: 50, contract: '0xstake' },
        ],
      },
      ndi: {
        getBalance: async () => ({ id: 'eth-ndi', asset: 'NDI', amount: 200 }),
      },
    },
    stellar: {
      vault: {
        getShares: async () => [
          { id: 'xlm-vault-1', asset: 'NDI', amount: 25, contract: 'CVAULT' },
        ],
      },
      lending: {
        getLoans: async () => [],
      },
      staking: {
        getStakes: async () => [
          { id: 'xlm-stake-1', asset: 'XLM', amount: 1000, contract: 'CSTAKE' },
        ],
      },
      ndi: {
        getBalance: async () => ({ id: 'xlm-ndi', asset: 'NDI', amount: 75 }),
      },
    },
    ...overrides,
  };
}

async function runTests() {
  let passed = 0;
  const tests = [];

  function test(name, fn) {
    tests.push({ name, fn });
  }

  test('normalizePosition produces unified model', () => {
    const p = normalizePosition(
      { id: 'a', asset: 'NDI', amount: '10', contract: '0x1', apy: '5' },
      'ethereum',
      POSITION_KIND.VAULT_SHARE
    );
    assert.strictEqual(p.id, 'a');
    assert.strictEqual(p.chain, 'ethereum');
    assert.strictEqual(p.kind, POSITION_KIND.VAULT_SHARE);
    assert.strictEqual(p.asset, 'NDI');
    assert.strictEqual(p.amount, 10);
    assert.strictEqual(p.apy, 5);
    assert.strictEqual(p.valueUsd, 0);
  });

  test('aggregate sums totals by kind and chain', () => {
    const positions = [
      { chain: 'ethereum', kind: POSITION_KIND.VAULT_SHARE, valueUsd: 100 },
      { chain: 'ethereum', kind: POSITION_KIND.LOAN, valueUsd: 500 },
      { chain: 'stellar', kind: POSITION_KIND.STAKE, valueUsd: 100 },
      { chain: 'stellar', kind: POSITION_KIND.NDI, valueUsd: 75 },
    ];
    const totals = aggregate(positions);
    assert.strictEqual(totals.totalUsd, 775);
    assert.strictEqual(totals.totalsByKind[POSITION_KIND.VAULT_SHARE], 100);
    assert.strictEqual(totals.totalsByKind[POSITION_KIND.LOAN], 500);
    assert.strictEqual(totals.totalsByKind[POSITION_KIND.STAKE], 100);
    assert.strictEqual(totals.totalsByKind[POSITION_KIND.NDI], 75);
    assert.strictEqual(totals.totalsByChain.ethereum, 600);
    assert.strictEqual(totals.totalsByChain.stellar, 175);
  });

  test('applyPrices converts using price source', async () => {
    const positions = [
      { chain: 'ethereum', kind: POSITION_KIND.NDI, asset: 'NDI', amount: 10 },
      { chain: 'ethereum', kind: POSITION_KIND.STAKE, asset: 'ETH', amount: 2 },
    ];
    const priced = await applyPrices(positions, createDefaultPriceSource());
    assert.strictEqual(priced[0].priceUsd, 1);
    assert.strictEqual(priced[0].valueUsd, 10);
    assert.strictEqual(priced[1].priceUsd, 3000);
    assert.strictEqual(priced[1].valueUsd, 6000);
  });

  test('store aggregates across both chains and computes USD totals', async () => {
    const store = createPortfolioStore({
      registry: makeRegistry(),
      userAddress: '0xuser',
      priceSource: createDefaultPriceSource(),
    });

    const state = await store.refresh();

    assert.strictEqual(state.loading, false);
    assert.strictEqual(state.error, null);
    assert.strictEqual(state.isEmpty, false);
    // NDI: 100 + 50 + 200 + 25 + 75 = 450 @ $1
    // USDC: 500 @ $1
    // XLM: 1000 @ $0.1 = 100
    assert.strictEqual(state.totalUsd, 450 + 500 + 100);
    assert.strictEqual(state.totalsByKind[POSITION_KIND.VAULT_SHARE], 125);
    assert.strictEqual(state.totalsByKind[POSITION_KIND.LOAN], 500);
    assert.strictEqual(state.totalsByKind[POSITION_KIND.STAKE], 150);
    assert.strictEqual(state.totalsByKind[POSITION_KIND.NDI], 275);
    assert.ok(state.lastUpdated > 0);
  });

  test('empty state when user has no positions', async () => {
    const emptyRegistry = {
      ethereum: {
        vault: { getShares: async () => [] },
        lending: { getLoans: async () => [] },
        staking: { getStakes: async () => [] },
        ndi: { getBalance: async () => null },
      },
      stellar: {
        vault: { getShares: async () => [] },
        lending: { getLoans: async () => [] },
        staking: { getStakes: async () => [] },
        ndi: { getBalance: async () => null },
      },
    };
    const store = createPortfolioStore({
      registry: emptyRegistry,
      userAddress: '0xempty',
    });
    const state = await store.refresh();
    assert.strictEqual(state.isEmpty, true);
    assert.strictEqual(state.totalUsd, 0);
    assert.strictEqual(state.positions.length, 0);
  });

  test('subscribe receives state updates and can unsubscribe', async () => {
    const store = createPortfolioStore({
      registry: makeRegistry(),
      userAddress: '0xuser',
    });
    const seen = [];
    const unsubscribe = store.subscribe((s) => seen.push(s));
    assert.strictEqual(seen.length, 1); // immediate emit

    await store.refresh();
    assert.ok(seen.length >= 2);
    assert.strictEqual(seen[seen.length - 1].isEmpty, false);

    unsubscribe();
    const before = seen.length;
    await store.refresh();
    assert.strictEqual(seen.length, before);
  });

  test('refresh coalesces concurrent calls', async () => {
    let calls = 0;
    const registry = {
      ethereum: {
        vault: {
          getShares: async () => {
            calls += 1;
            return [];
          },
        },
      },
      stellar: {},
    };
    const store = createPortfolioStore({
      registry,
      userAddress: '0xuser',
    });
    await Promise.all([store.refresh(), store.refresh(), store.refresh()]);
    assert.strictEqual(calls, 1);
  });

  test('contract errors are captured without breaking aggregation', async () => {
    const registry = {
      ethereum: {
        vault: {
          getShares: async () => {
            throw new Error('rpc down');
          },
        },
        ndi: {
          getBalance: async () => ({ id: 'ndi', asset: 'NDI', amount: 10 }),
        },
      },
      stellar: {},
    };
    const store = createPortfolioStore({
      registry,
      userAddress: '0xuser',
    });
    const state = await store.refresh();
    assert.strictEqual(state.error, null);
    assert.strictEqual(state.totalUsd, 10);
    const errored = state.positions.find((p) => p.error);
    assert.ok(errored);
    assert.strictEqual(errored.error, 'rpc down');
  });

  test('polling refreshes on interval and stops cleanly', async () => {
    let calls = 0;
    const registry = {
      ethereum: {
        ndi: {
          getBalance: async () => {
            calls += 1;
            return { id: 'ndi', asset: 'NDI', amount: 1 };
          },
        },
      },
      stellar: {},
    };
    const store = createPortfolioStore({
      registry,
      userAddress: '0xuser',
      pollIntervalMs: 20,
    });
    store.startPolling();
    await new Promise((r) => setTimeout(r, 70));
    store.stopPolling();
    const callsAfterStop = calls;
    await new Promise((r) => setTimeout(r, 50));
    assert.ok(calls >= 2, `expected >=2 polls, got ${calls}`);
    assert.strictEqual(calls, callsAfterStop);
  });

  for (const { name, fn } of tests) {
    try {
      await fn();
      passed += 1;
      console.log(`  ok - ${name}`);
    } catch (err) {
      console.error(`  FAIL - ${name}`);
      console.error(err);
      process.exitCode = 1;
    }
  }

  console.log(`\n${passed}/${tests.length} tests passed`);
}

runTests();