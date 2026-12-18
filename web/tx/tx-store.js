/**
 * web/tx/tx-store.js
 *
 * Centralized transaction state store keyed by transaction hash.
 *
 * Responsibilities:
 *  - Track pending / confirmed / failed states per tx hash
 *  - Poll for receipts until a terminal state is reached
 *  - Emit subscribe/emit events so UI layers can react
 *  - Generate explorer deep links (Etherscan for EVM, Stellar Explorer for Stellar)
 *  - Dispatch toasts for submitted / confirmed / failed via the `ndi-toast` window event
 *  - Support retry / replace for stuck transactions (gas bump or resubmit)
 */

import { getExplorerTxUrl } from '../config/explorer.js';

export const TX_STATUS = Object.freeze({
  PENDING: 'pending',
  CONFIRMED: 'confirmed',
  FAILED: 'failed',
});

const DEFAULT_POLL_INTERVAL_MS = 2000;
const DEFAULT_MAX_POLL_ATTEMPTS = 60;
const DEFAULT_STUCK_THRESHOLD_MS = 60_000;
const DEFAULT_GAS_BUMP_PERCENT = 20;

/**
 * Dispatch a toast through the global `ndi-toast` window event.
 * Safe to call in non-browser environments (no-op).
 */
export function dispatchToast(detail) {
  if (typeof window === 'undefined' || typeof window.dispatchEvent !== 'function') {
    return;
  }
  try {
    const event =
      typeof CustomEvent === 'function'
        ? new CustomEvent('ndi-toast', { detail })
        : Object.assign(new Event('ndi-toast'), { detail });
    window.dispatchEvent(event);
  } catch (_err) {
    // Toast dispatch must never break tx tracking.
  }
}

function now() {
  return Date.now();
}

function normalizeHash(hash) {
  if (typeof hash !== 'string') {
    throw new TypeError('tx hash must be a string');
  }
  const trimmed = hash.trim();
  if (!trimmed) {
    throw new TypeError('tx hash must be a non-empty string');
  }
  return trimmed;
}

export class TxStore {
  /**
   * @param {object} [options]
   * @param {number} [options.pollIntervalMs]
   * @param {number} [options.maxPollAttempts]
   * @param {number} [options.stuckThresholdMs]
   * @param {number} [options.gasBumpPercent]
   * @param {(tx: object) => Promise<object|null>} [options.getReceipt]
   *        Resolves with a receipt-like object `{ status: 'confirmed'|'failed'|'pending', ... }`
   *        or `null` while still pending.
   * @param {(tx: object, opts: object) => Promise<object>} [options.resubmit]
   *        Resubmits / replaces a stuck transaction. Should resolve with
   *        `{ hash, ... }` for the replacement transaction.
   * @param {(detail: object) => void} [options.toast]
   * @param {(tx: object) => string} [options.explorerUrl]
   * @param {() => number} [options.clock]
   */
  constructor(options = {}) {
    this.pollIntervalMs = options.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS;
    this.maxPollAttempts = options.maxPollAttempts ?? DEFAULT_MAX_POLL_ATTEMPTS;
    this.stuckThresholdMs = options.stuckThresholdMs ?? DEFAULT_STUCK_THRESHOLD_MS;
    this.gasBumpPercent = options.gasBumpPercent ?? DEFAULT_GAS_BUMP_PERCENT;

    this._getReceipt = options.getReceipt ?? null;
    this._resubmit = options.resubmit ?? null;
    this._toast = options.toast ?? dispatchToast;
    this._explorerUrl = options.explorerUrl ?? ((tx) => getExplorerTxUrl(tx));
    this._clock = options.clock ?? now;

    /** @type {Map<string, object>} */
    this._txs = new Map();
    /** @type {Map<string, Set<Function>>} */
    this._listeners = new Map();
    /** @type {Map<string, ReturnType<typeof setTimeout>>} */
    this._timers = new Map();
  }

  /* ------------------------------------------------------------------ */
  /* Events                                                              */
  /* ------------------------------------------------------------------ */

  /**
   * Subscribe to store events.
   * @param {string} event - 'change' | 'submitted' | 'confirmed' | 'failed' | 'replaced'
   * @param {Function} listener
   * @returns {Function} unsubscribe
   */
  subscribe(event, listener) {
    if (typeof listener !== 'function') {
      throw new TypeError('listener must be a function');
    }
    if (!this._listeners.has(event)) {
      this._listeners.set(event, new Set());
    }
    this._listeners.get(event).add(listener);
    return () => {
      const set = this._listeners.get(event);
      if (set) {
        set.delete(listener);
        if (set.size === 0) this._listeners.delete(event);
      }
    };
  }

  _emit(event, payload) {
    const set = this._listeners.get(event);
    if (!set) return;
    for (const listener of Array.from(set)) {
      try {
        listener(payload);
      } catch (_err) {
        // Listener failures must not break the store.
      }
    }
  }

  _emitChange(tx) {
    this._emit('change', tx);
  }

  /* ------------------------------------------------------------------ */
  /* Reads                                                               */
  /* ------------------------------------------------------------------ */

  get(hash) {
    if (typeof hash !== 'string') return undefined;
    return this._txs.get(hash.trim());
  }

  getAll() {
    return Array.from(this._txs.values());
  }

  getByStatus(status) {
    return this.getAll().filter((tx) => tx.status === status);
  }

  getPending() {
    return this.getByStatus(TX_STATUS.PENDING);
  }

  has(hash) {
    return this.get(hash) !== undefined;
  }

  /**
   * Returns true when a pending tx has been pending longer than the stuck threshold.
   */
  isStuck(hash) {
    const tx = this.get(hash);
    if (!tx || tx.status !== TX_STATUS.PENDING) return false;
    return this._clock() - tx.submittedAt >= this.stuckThresholdMs;
  }

  getExplorerUrl(hash) {
    const tx = this.get(hash);
    if (!tx) return null;
    return tx.explorerUrl;
  }

  /* ------------------------------------------------------------------ */
  /* Writes                                                              */
  /* ------------------------------------------------------------------ */

  /**
   * Register a newly submitted transaction.
   *
   * @param {object} params
   * @param {string} params.hash
   * @param {'evm'|'stellar'} [params.chain]
   * @param {string} [params.network]
   * @param {string} [params.label]
   * @param {object} [params.meta]
   * @param {object} [params.gas] - e.g. { maxFeePerGas, maxPriorityFeePerGas, gasPrice }
   * @param {boolean} [params.track=true] - start receipt polling
   * @returns {object} tx record
   */
  track(params = {}) {
    const hash = normalizeHash(params.hash);
    const existing = this._txs.get(hash);
    if (existing) {
      return existing;
    }

    const submittedAt = this._clock();
    const tx = {
      hash,
      chain: params.chain ?? 'evm',
      network: params.network ?? null,
      label: params.label ?? null,
      meta: params.meta ?? {},
      gas: params.gas ?? null,
      status: TX_STATUS.PENDING,
      submittedAt,
      updatedAt: submittedAt,
      confirmedAt: null,
      failedAt: null,
      receipt: null,
      error: null,
      explorerUrl: null,
      attempts: 0,
      replacedBy: null,
      replaces: params.replaces ?? null,
    };

    try {
      tx.explorerUrl = this._explorerUrl(tx);
    } catch (_err) {
      tx.explorerUrl = null;
    }

    this._txs.set(hash, tx);
    this._emitChange(tx);
    this._emit('submitted', tx);

    this._toast({
      type: 'info',
      status: TX_STATUS.PENDING,
      title: 'Transaction submitted',
      message: tx.label || `Transaction ${shortHash(hash)} submitted`,
      hash,
      explorerUrl: tx.explorerUrl,
      tx,
    });

    if (params.track !== false) {
      this._schedulePoll(hash);
    }

    return tx;
  }

  /**
   * Manually mark a transaction as confirmed.
   */
  confirm(hash, receipt = null) {
    const tx = this.get(hash);
    if (!tx) return undefined;
    if (tx.status === TX_STATUS.CONFIRMED) return tx;

    const ts = this._clock();
    tx.status = TX_STATUS.CONFIRMED;
    tx.receipt = receipt;
    tx.confirmedAt = ts;
    tx.updatedAt = ts;
    tx.error = null;

    this._clearTimer(tx.hash);
    this._emitChange(tx);
    this._emit('confirmed', tx);

    this._toast({
      type: 'success',
      status: TX_STATUS.CONFIRMED,
      title: 'Transaction confirmed',
      message: tx.label || `Transaction ${shortHash(tx.hash)} confirmed`,
      hash: tx.hash,
      explorerUrl: tx.explorerUrl,
      tx,
    });

    return tx;
  }

  /**
   * Manually mark a transaction as failed.
   */
  fail(hash, error = null) {
    const tx = this.get(hash);
    if (!tx) return undefined;
    if (tx.status === TX_STATUS.FAILED) return tx;

    const ts = this._clock();
    tx.status = TX_STATUS.FAILED;
    tx.error = error;
    tx.failedAt = ts;
    tx.updatedAt = ts;

    this._clearTimer(tx.hash);
    this._emitChange(tx);
    this._emit('failed', tx);

    this._toast({
      type: 'error',
      status: TX_STATUS.FAILED,
      title: 'Transaction failed',
      message:
        (error && (error.message || String(error))) ||
        tx.label ||
        `Transaction ${shortHash(tx.hash)} failed`,
      hash: tx.hash,
      explorerUrl: tx.explorerUrl,
      tx,
    });

    return tx;
  }

  /**
   * Remove a transaction from the store (does not affect the chain).
   */
  remove(hash) {
    const key = typeof hash === 'string' ? hash.trim() : hash;
    const tx = this._txs.get(key);
    if (!tx) return false;
    this._clearTimer(key);
    this._txs.delete(key);
    this._emitChange(tx);
    return true;
  }

  clear() {
    for (const key of Array.from(this._timers.keys())) {
      this._clearTimer(key);
    }
    this._txs.clear();
  }

  /* ------------------------------------------------------------------ */
  /* Receipt polling                                                     */
  /* ------------------------------------------------------------------ */

  _schedulePoll(hash) {
    if (!this._getReceipt) return;
    this._clearTimer(hash);
    const timer = setTimeout(() => {
      this._timers.delete(hash);
      this._poll(hash);
    }, this.pollIntervalMs);
    // Allow Node processes to exit even with pending polls.
    if (timer && typeof timer.unref === 'function') {
      timer.unref();
    }
    this._timers.set(hash, timer);
  }

  _clearTimer(hash) {
    const timer = this._timers.get(hash);
    if (timer) {
      clearTimeout(timer);
      this._timers.delete(hash);
    }
  }

  async _poll(hash) {
    const tx = this._txs.get(hash);
    if (!tx || tx.status !== TX_STATUS.PENDING) return;

    tx.attempts += 1;
    tx.updatedAt = this._clock();

    let receipt = null;
    try {
      receipt = await this._getReceipt(tx);
    } catch (err) {
      // Transient errors: keep polling until max attempts.
      tx.error = err;
      this._emitChange(tx);
      if (tx.attempts >= this.maxPollAttempts) {
        this.fail(hash, err);
        return;
      }
      this._schedulePoll(hash);
      return;
    }

    // Re-read in case the tx was removed or resolved while awaiting.
    const current = this._txs.get(hash);
    if (!current || current.status !== TX_STATUS.PENDING) return;

    if (receipt) {
      const status = normalizeReceiptStatus(receipt);
      if (status === TX_STATUS.CONFIRMED) {
        this.confirm(hash, receipt);
        return;
      }
      if (status === TX_STATUS.FAILED) {
        this.fail(hash, receipt.error || { message: 'Transaction reverted', receipt });
        return;
      }
    }

    if (current.attempts >= this.maxPollAttempts) {
      this.fail(hash, { message: 'Timed out waiting for receipt' });
      return;
    }

    this._emitChange(current);
    this._schedulePoll(hash);
  }

  /**
   * Force an immediate receipt check for a pending tx.
   */
  async pollNow(hash) {
    const tx = this.get(hash);
    if (!tx || tx.status !== TX_STATUS.PENDING) return tx;
    this._clearTimer(tx.hash);
    await this._poll(tx.hash);
    return this.get(tx.hash);
  }

  /* ------------------------------------------------------------------ */
  /* Retry / replace                                                     */
  /* ------------------------------------------------------------------ */

  /**
   * Retry or replace a stuck transaction.
   *
   * If a `resubmit` handler was provided, it is invoked with the tx and
   * replacement options (gas bump). The returned replacement hash is tracked
   * as a new pending transaction and the original is linked via `replacedBy`.
   *
   * If no `resubmit` handler exists, the original tx is re-polled.
   *
   * @param {string} hash
   * @param {object} [opts]
   * @param {number} [opts.gasBumpPercent]
   * @param {object} [opts.gas] - explicit gas overrides
   * @returns {Promise<object|undefined>} the replacement (or original) tx
   */
  async retry(hash, opts = {}) {
    const tx = this.get(hash);
    if (!tx) return undefined;
    if (tx.status === TX_STATUS.CONFIRMED) return tx;

    const bumpPercent = opts.gasBumpPercent ?? this.gasBumpPercent;
    const gas = opts.gas ?? bumpGas(tx.gas, bumpPercent);

    if (typeof this._resubmit !== 'function') {
      // No resubmit handler: just re-poll the existing tx.
      if (tx.status === TX_STATUS.FAILED) {
        tx.status = TX_STATUS.PENDING;
        tx.error = null;
        tx.failedAt = null;
        tx.updatedAt = this._clock();
        this._emitChange(tx);
      }
      this._schedulePoll(tx.hash);
      return tx;
    }

    let replacement;
    try {
      replacement = await this._resubmit(tx, { gas, gasBumpPercent: bumpPercent });
    } catch (err) {
      tx.error = err;
      tx.updatedAt = this._clock();
      this._emitChange(tx);
      this._toast({
        type: 'error',
        status: TX_STATUS.FAILED,
        title: 'Retry failed',
        message: (err && (err.message || String(err))) || 'Could not replace transaction',
        hash: tx.hash,
        explorerUrl: tx.explorerUrl,
        tx,
      });
      return tx;
    }

    if (!replacement || !replacement.hash) {
      return tx;
    }

    const replacementHash = normalizeHash(replacement.hash);

    // Link original -> replacement.
    tx.replacedBy = replacementHash;
    tx.updatedAt = this._clock();
    this._clearTimer(tx.hash);
    this._emitChange(tx);
    this._emit('replaced', { original: tx, replacement });

    const newTx = this.track({
      hash: replacementHash,
      chain: replacement.chain ?? tx.chain,
      network: replacement.network ?? tx.network,
      label: replacement.label ?? tx.label,
      meta: { ...tx.meta, ...(replacement.meta || {}) },
      gas: replacement.gas ?? gas,
      replaces: tx.hash,
      track: opts.track !== false,
    });

    return newTx;
  }

  /**
   * Alias for retry() — replace a stuck transaction with a gas bump.
   */
  replace(hash, opts = {}) {
    return this.retry(hash, opts);
  }

  /**
   * Returns all pending transactions that have exceeded the stuck threshold.
   */
  getStuck() {
    return this.getPending().filter((tx) => this.isStuck(tx.hash));
  }

  /**
   * Retry every stuck transaction.
   */
  async retryStuck(opts = {}) {
    const stuck = this.getStuck();
    const results = [];
    for (const tx of stuck) {
      results.push(await this.retry(tx.hash, opts));
    }
    return results;
  }
}

/* -------------------------------------------------------------------- */
/* Helpers                                                              */
/* -------------------------------------------------------------------- */

function shortHash(hash) {
  if (typeof hash !== 'string') return '';
  if (hash.length <= 12) return hash;
  return `${hash.slice(0, 6)}…${hash.slice(-4)}`;
}

function normalizeReceiptStatus(receipt) {
  if (!receipt) return TX_STATUS.PENDING;
  const raw = receipt.status;
  if (raw === true || raw === 1 || raw === '1' || raw === '0x1') {
    return TX_STATUS.CONFIRMED;
  }
  if (raw === false || raw === 0 || raw === '0' || raw === '0x0') {
    return TX_STATUS.FAILED;
  }
  if (typeof raw === 'string') {
    const lower = raw.toLowerCase();
    if (lower === 'confirmed' || lower === 'success' || lower === 'succeeded') {
      return TX_STATUS.CONFIRMED;
    }
    if (lower === 'failed' || lower === 'reverted' || lower === 'error') {
      return TX_STATUS.FAILED;
    }
    if (lower === 'pending' || lower === 'submitted') {
      return TX_STATUS.PENDING;
    }
  }
  // Stellar-style receipts may expose `successful`.
  if (receipt.successful === true) return TX_STATUS.CONFIRMED;
  if (receipt.successful === false) return TX_STATUS.FAILED;
  return TX_STATUS.PENDING;
}

function bumpGas(gas, percent) {
  if (!gas || typeof gas !== 'object') return null;
  const factor = 1 + percent / 100;
  const out = { ...gas };
  for (const key of ['maxFeePerGas', 'maxPriorityFeePerGas', 'gasPrice', 'fee']) {
    const value = gas[key];
    if (value === undefined || value === null) continue;
    if (typeof value === 'bigint') {
      out[key] = (value * BigInt(Math.round(factor * 100))) / 100n;
    } else if (typeof value === 'number') {
      out[key] = Math.ceil(value * factor);
    } else if (typeof value === 'string') {
      const parsed = Number(value);
      if (Number.isFinite(parsed)) {
        out[key] = String(Math.ceil(parsed * factor));
      }
    }
  }
  return out;
}

/* -------------------------------------------------------------------- */
/* Default singleton                                                    */
/* -------------------------------------------------------------------- */

export const txStore = new TxStore();

export default txStore;
```

```js
/**
 * web/tx/tx-store.test.js
 *
 * Unit tests for the centralized transaction store.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { TxStore, TX_STATUS, txStore, dispatchToast } from './tx-store.js';

const HASH_A = '0x' + 'a'.repeat(64);
const HASH_B = '0x' + 'b'.repeat(64);
const HASH_C = '0x' + 'c'.repeat(64);

function makeStore(overrides = {}) {
  const toasts = [];
  const store = new TxStore({
    pollIntervalMs: 5,
    maxPollAttempts: 3,
    stuckThresholdMs: 1000,
    toast: (detail) => toasts.push(detail),
    explorerUrl: (tx) =>
      tx.chain === 'stellar'
        ? `https://stellar.expert/explorer/public/tx/${tx.hash}`
        : `https://etherscan.io/tx/${tx.hash}`,
    ...overrides,
  });
  return { store, toasts };
}

function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

describe('TxStore', () => {
  let store;
  let toasts;

  beforeEach(() => {
    ({ store, toasts } = makeStore());
  });

  afterEach(() => {
    store.clear();
    vi.restoreAllMocks();
  });

  describe('tracking', () => {
    it('tracks a new transaction as pending keyed by hash', () => {
      const tx = store.track({ hash: HASH_A, label: 'Send ETH' });

      expect(tx.hash).toBe(HASH_A);
      expect(tx.status).toBe(TX_STATUS.PENDING);
      expect(store.get(HASH_A)).toBe(tx);
      expect(store.has(HASH_A)).toBe(true);
      expect(store.getPending()).toHaveLength(1);
    });

    it('is idempotent for an already-tracked hash', () => {
      const first = store.track({ hash: HASH_A });
      const second = store.track({ hash: HASH_A });
      expect(second).toBe(first);
      expect(store.getAll()).toHaveLength(1);
    });

    it('rejects invalid hashes', () => {
      expect(() => store.track({ hash: '' })).toThrow(TypeError);
      expect(() => store.track({ hash: '   ' })).toThrow(TypeError);
      expect(() => store.track({ hash: 123 })).toThrow(TypeError);
      expect(() => store.track({})).toThrow(TypeError);
    });

    it('trims whitespace from hashes', () => {
      const tx = store.track({ hash: `  ${HASH_A}  ` });
      expect(tx.hash).toBe(HASH_A);
      expect(store.get(HASH_A)).toBe(tx);
    });

    it('does not poll when track=false', async () => {
      const getReceipt = vi.fn(async () => ({ status: 'confirmed' }));
      const { store: s } = makeStore({ getReceipt });

      s.track({ hash: HASH_A, track: false });
      await wait(30);

      expect(getReceipt).not.toHaveBeenCalled();
      expect(s.get(HASH_A).status).toBe(TX_STATUS.PENDING);
      s.clear();
    });
  });

  describe('explorer deep links', () => {
    it('generates an Etherscan link for EVM transactions', () => {
      const tx = store.track({ hash: HASH_A, chain: 'evm' });
      expect(tx.explorerUrl).toBe(`https://etherscan.io/tx/${HASH_A}`);
      expect(store.getExplorerUrl(HASH_A)).toBe(tx.explorerUrl);
    });

    it('generates a Stellar Explorer link for Stellar transactions', () => {
      const tx = store.track({ hash: HASH_B, chain: 'stellar' });
      expect(tx.explorerUrl).toBe(
        `https://stellar.expert/explorer/public/tx/${HASH_B}`
      );
    });

    it('returns null for unknown hashes', () => {
      expect(store.getExplorerUrl('0xdeadbeef')).toBeNull();
    });

    it('survives an explorer URL generator that throws', () => {
      const { store: s } = makeStore({
        explorerUrl: () => {
          throw new Error('boom');
        },
      });
      const tx = s.track({ hash: HASH_A });
      expect(tx.explorerUrl).toBeNull();
      s.clear();
    });
  });

  describe('toasts', () => {
    it('emits a submitted toast on track', () => {
      store.track({ hash: HASH_A, label: 'Send ETH' });
      expect(toasts).toHaveLength(1);
      expect(toasts[0]).toMatchObject({
        type: 'info',
        status: TX_STATUS.PENDING,
        hash: HASH_A,
        title: 'Transaction submitted',
        message: 'Send ETH',
      });
      expect(toasts[0].explorerUrl).toContain(HASH_A);
    });

    it('emits a confirmed toast on confirm', () => {
      store.track({ hash: HASH_A });
      store.confirm(HASH_A, { status: 1 });

      const last = toasts[toasts.length - 1];
      expect(last).toMatchObject({
        type: 'success',
        status: TX_STATUS.CONFIRMED,
        hash: HASH_A,
        title: 'Transaction confirmed',
      });
    });

    it('emits a failed toast on fail', () => {
      store.track({ hash: HASH_A });
      store.fail(HASH_A, new Error('reverted'));

      const last = toasts[toasts.length - 1];
      expect(last).toMatchObject({
        type: 'error',
        status: TX_STATUS.FAILED,
        hash: HASH_A,
        title: 'Transaction failed',
        message: 'reverted',
      });
    });

    it('does not emit duplicate toasts for repeated terminal transitions', () => {
      store.track({ hash: HASH_A });
      store.confirm(HASH_A);
      store.confirm(HASH_A);
      expect(toasts.filter((t) => t.status === TX_STATUS.CONFIRMED)).toHaveLength(1);
    });
  });

  describe('subscribe / emit', () => {
    it('notifies subscribers on submitted, confirmed and failed', () => {
      const submitted = vi.fn();
      const confirmed = vi.fn();
      const failed = vi.fn();
      const change = vi.fn();

      store.subscribe('submitted', submitted);
      store.subscribe('confirmed', confirmed);
      store.subscribe('failed', failed);
      store.subscribe('change', change);

      store.track({ hash: HASH_A });
      store.confirm(HASH_A);
      store.track({ hash: HASH_B });
      store.fail(HASH_B, new Error('nope'));

      expect(submitted).toHaveBeenCalledTimes(2);
      expect(confirmed).toHaveBeenCalledTimes(1);
      expect(failed).toHaveBeenCalledTimes(1);
      expect(change).toHaveBeenCalled();
    });

    it('returns an unsubscribe function', () => {
      const listener = vi.fn();
      const unsubscribe = store.subscribe('submitted', listener);

      store.track({ hash: HASH_A });
      expect(listener).toHaveBeenCalledTimes(1);

      unsubscribe();
      store.track({ hash: HASH_B });
      expect(listener).toHaveBeenCalledTimes(1);
    });

    it('isolates listener errors', () => {
      const good = vi.fn();
      store.subscribe('submitted', () => {
        throw new Error('bad listener');
      });
      store.subscribe('submitted', good);

      expect(() => store.track({ hash: HASH_A })).not.toThrow();
      expect(good).toHaveBeenCalledTimes(1);
    });

    it('throws for non-function listeners', () => {
      expect(() => store.subscribe('submitted', null)).toThrow(TypeError);
    });
  });

  describe('receipt polling', () => {
    it('confirms a transaction when the receipt reports success', async () => {
      const getReceipt = vi.fn(async () => ({ status: 1 }));
      const { store: s, toasts: t } = makeStore({ getReceipt });

      s.track({ hash: HASH_A });
      await wait(30);

      expect(getReceipt).toHaveBeenCalled();
      expect(s.get(HASH_A).status).toBe(TX_STATUS.CONFIRMED);
      expect(s.get(HASH_A).receipt).toEqual({ status: 1 });
      expect(t.some((x) => x.status === TX_STATUS.CONFIRMED)).toBe(true);
      s.clear();
    });

    it('fails a transaction when the receipt reports reverted', async () => {
      const getReceipt = vi.fn(async () => ({ status: 0 }));
      const { store: s } = makeStore({ getReceipt });

      s.track({ hash: HASH_A });
      await wait(30);

      expect(s.get(HASH_A).status).toBe(TX_STATUS.FAILED);
      s.clear();
    });

    it('handles Stellar-style receipts via `successful`', async () => {
      const getReceipt = vi.fn(async () => ({ successful: true }));
      const { store: s } = makeStore({ getReceipt });

      s.track({ hash: HASH_B, chain: 'stellar' });
      await wait(30);

      expect(s.get(HASH_B).status).toBe(TX_STATUS.CONFIRMED);
      s.clear();
    });

    it('keeps polling while the receipt is null', async () => {
      let calls = 0;
      const getReceipt = vi.fn(async () => {
        calls += 1;
        return calls >= 2 ? { status: 1 } : null;
      });
      const { store: s } = makeStore({ getReceipt });

      s.track({ hash: HASH_A });
      await wait(60);

      expect(calls).toBeGreaterThanOrEqual(2);
      expect(s.get(HASH_A).status).toBe(TX_STATUS.CONFIRMED);
      s.clear();
    });

    it('fails after max poll attempts are exhausted', async () => {
      const getReceipt = vi.fn(async () => null);
      const { store: s } = makeStore({ getReceipt, maxPollAttempts: 2 });

      s.track({ hash: HASH_A });
      await wait(80);

      expect(s.get(HASH_A).status).toBe(TX_STATUS.FAILED);
      expect(s.get(HASH_A).error.message).toMatch(/timed out/i);
      s.clear();
    });

    it('keeps polling on transient receipt errors until max attempts', async () => {
      const getReceipt = vi.fn(async () => {
        throw new Error('network down');
      });
      const { store: s } = makeStore({ getReceipt, maxPollAttempts: 2 });

      s.track({ hash: HASH_A });
      await wait(80);

      expect(s.get(HASH_A).status).toBe(TX_STATUS.FAILED);
      expect(s.get(HASH_A).error.message).toBe('network down');
      s.clear();
    });

    it('stops polling once a transaction is confirmed', async () => {
      const getReceipt = vi.fn(async () => ({ status: 1 }));
      const { store: s } = makeStore({ getReceipt });

      s.track({ hash: HASH_A });
      await wait(40);
      const callsAfterConfirm = getReceipt.mock.calls.length;
      await wait(40);

      expect(getReceipt.mock.calls.length).toBe(callsAfterConfirm);
      s.clear();
    });

    it('pollNow forces an immediate receipt check', async () => {
      const getReceipt = vi.fn(async () => ({ status: 1 }));
      const { store: s } = makeStore({ getReceipt, pollIntervalMs: 10_000 });

      s.track({ hash: HASH_A });
      const result = await s.pollNow(HASH_A);

      expect(getReceipt).toHaveBeenCalledTimes(1);
      expect(result.status).toBe(TX_STATUS.CONFIRMED);
      s.clear();
    });
  });

  describe('stuck detection and retry/replace', () => {
    it('detects stuck transactions past the threshold', () => {
      let clock = 0;
      const { store: s } = makeStore({ clock: () => clock });

      s.track({ hash: HASH_A, track: false });
      expect(s.isStuck(HASH_A)).toBe(false);

      clock = 1500;
      expect(s.isStuck(HASH_A)).toBe(true);
      expect(s.getStuck()).toHaveLength(1);
      s.clear();
    });

    it('does not consider confirmed transactions stuck', () => {
      let clock = 0;
      const { store: s } = makeStore({ clock: () => clock });

      s.track({ hash: HASH_A, track: false });
      s.confirm(HASH_A);
      clock = 5000;

      expect(s.isStuck(HASH_A)).toBe(false);
      expect(s.getStuck()).toHaveLength(0);
      s.clear();
    });

    it('replaces a stuck transaction with a gas bump', async () => {
      const resubmit = vi.fn(async (tx, opts) => ({
        hash: HASH_B,
        gas: opts.gas,
      }));
      const { store: s } = makeStore({ resubmit });

      s.track({
        hash: HASH_A,
        track: false,
        gas: { maxFeePerGas: 100, maxPriorityFeePerGas: 10 },
      });

      const replacement = await s.retry(HASH_A);

      expect(resubmit).toHaveBeenCalledTimes(1);
      const [, opts] = resubmit.mock.calls[0];
      expect(opts.gasBumpPercent).toBe(20);
      expect(opts.gas.maxFeePerGas).toBe(120);
      expect(opts.gas.maxPriorityFeePerGas).toBe(12);

      expect(replacement.hash).toBe(HASH_B);
      expect(replacement.status).toBe(TX_STATUS.PENDING);
      expect(replacement.replaces).toBe(HASH_A);
      expect(s.get(HASH_A).replacedBy).toBe(HASH_B);
      s.clear();
    });

    it('supports a custom gas bump percentage', async () => {
      const resubmit = vi.fn(async (tx, opts) => ({ hash: HASH_B, gas: opts.gas }));
      const { store: s } = makeStore({ resubmit });

      s.track({ hash: HASH_A, track: false, gas: { gasPrice: 100 } });
      await s.retry(HASH_A, { gasBumpPercent: 50 });

      expect(resubmit.mock.calls[0][1].gas.gasPrice).toBe(150);
      s.clear();
    });

    it('supports explicit gas overrides', async () => {
      const resubmit = vi.fn(async (tx, opts) => ({ hash: HASH_B, gas: opts.gas }));
      const { store: s } = makeStore({ resubmit });

      s.track({ hash: HASH_A, track: false, gas: { gasPrice: 100 } });
      await s.retry(HASH_A, { gas: { gasPrice: 999 } });

      expect(resubmit.mock.calls[0][1].gas.gasPrice).toBe(999);
      s.clear();
    });

    it('emits a replaced event', async () => {
      const resubmit = vi.fn(async () => ({ hash: HASH_B }));
      const { store: s } = makeStore({ resubmit });
      const replaced = vi.fn();
      s.subscribe('replaced', replaced);

      s.track({ hash: HASH_A, track: false });
      await s.retry(HASH_A);

      expect(replaced).toHaveBeenCalledTimes(1);
      expect(replaced.mock.calls[0][0].original.hash).toBe(HASH_A);
      s.clear();
    });

    it('re-polls the original tx when no resubmit handler is configured', async () => {
      const getReceipt = vi.fn(async () => ({ status: 1 }));
      const { store: s } = makeStore({ getReceipt, pollIntervalMs: 5 });

      s.track({ hash: HASH_A, track: false });
      s.fail(HASH_A, new Error('