// web/wallet/network-guard.js
// Handles account/network switching, wrong-network prompts, and chain persistence.

const STORAGE_PREFIX = 'ndi:lastChain:';

/**
 * Safely access localStorage (may be unavailable in SSR or private mode).
 */
function getStorage() {
  try {
    if (typeof localStorage !== 'undefined') {
      return localStorage;
    }
  } catch (e) {
    // ignore
  }
  return null;
}

/**
 * Normalize a chain id to a lowercase hex string (e.g. "0x1").
 */
export function normalizeChainId(chainId) {
  if (chainId === null || chainId === undefined) return null;
  if (typeof chainId === 'number') {
    return '0x' + chainId.toString(16);
  }
  const str = String(chainId).trim().toLowerCase();
  if (!str) return null;
  if (str.startsWith('0x')) {
    // strip leading zeros but keep at least one digit
    const hex = str.slice(2).replace(/^0+(?=.)/, '');
    return '0x' + (hex || '0');
  }
  // decimal string
  const num = Number(str);
  if (!Number.isNaN(num) && Number.isFinite(num)) {
    return '0x' + num.toString(16);
  }
  return str;
}

/**
 * Compare two chain ids for equality after normalization.
 */
export function chainsEqual(a, b) {
  const na = normalizeChainId(a);
  const nb = normalizeChainId(b);
  if (na === null || nb === null) return false;
  return na === nb;
}

/**
 * Persist the last selected chain for a given user.
 */
export function persistLastChain(userId, chainId) {
  const storage = getStorage();
  if (!storage) return;
  const key = STORAGE_PREFIX + (userId || 'anonymous');
  try {
    if (chainId === null || chainId === undefined) {
      storage.removeItem(key);
    } else {
      storage.setItem(key, normalizeChainId(chainId));
    }
  } catch (e) {
    // ignore storage errors
  }
}

/**
 * Read the last selected chain for a given user.
 */
export function getLastChain(userId) {
  const storage = getStorage();
  if (!storage) return null;
  const key = STORAGE_PREFIX + (userId || 'anonymous');
  try {
    return storage.getItem(key);
  } catch (e) {
    return null;
  }
}

/**
 * Create a network guard that subscribes to wallet events and enforces
 * the contract registry chain.
 *
 * @param {object} options
 * @param {object} options.provider - EIP-1193 provider (e.g. window.ethereum)
 * @param {string|number} options.contractChainId - chain id the contract lives on
 * @param {function} [options.onStateChange] - called with { account, chainId, isWrongNetwork }
 * @param {function} [options.onWrongNetwork] - called with { chainId, expectedChainId }
 * @param {function} [options.onAccountChanged] - called with account
 * @param {function} [options.onChainChanged] - called with chainId
 * @param {function} [options.getUserId] - returns current user id for persistence
 * @param {object} [options.document] - document-like object for banner rendering
 * @param {function} [options.requestSwitch] - custom switch request (defaults to wallet_switchEthereumChain)
 */
export function createNetworkGuard(options = {}) {
  const {
    provider,
    contractChainId,
    onStateChange,
    onWrongNetwork,
    onAccountChanged,
    onChainChanged,
    getUserId,
    document: doc,
    requestSwitch,
  } = options;

  const expectedChainId = normalizeChainId(contractChainId);

  let currentAccount = null;
  let currentChainId = null;
  let bannerEl = null;
  let destroyed = false;

  function resolveUserId() {
    try {
      if (typeof getUserId === 'function') return getUserId();
    } catch (e) {
      // ignore
    }
    return 'anonymous';
  }

  function isWrongNetwork() {
    if (!expectedChainId) return false;
    if (!currentChainId) return false;
    return !chainsEqual(currentChainId, expectedChainId);
  }

  function emitState() {
    const state = {
      account: currentAccount,
      chainId: currentChainId,
      expectedChainId,
      isWrongNetwork: isWrongNetwork(),
    };
    if (typeof onStateChange === 'function') {
      try {
        onStateChange(state);
      } catch (e) {
        // ignore callback errors
      }
    }
    return state;
  }

  function showBanner() {
    if (!doc || typeof doc.createElement !== 'function') return;
    if (bannerEl) return;
    const el = doc.createElement('div');
    el.className = 'ndi-notice-banner';
    el.setAttribute('role', 'alert');
    el.textContent =
      'Wrong network detected. Please switch to the required network to continue.';
    const btn = doc.createElement('button');
    btn.type = 'button';
    btn.className = 'ndi-notice-banner__action';
    btn.textContent = 'Switch network';
    btn.addEventListener('click', () => {
      promptSwitchNetwork();
    });
    el.appendChild(btn);
    if (doc.body && typeof doc.body.appendChild === 'function') {
      doc.body.appendChild(el);
    }
    bannerEl = el;
  }

  function hideBanner() {
    if (!bannerEl) return;
    if (bannerEl.parentNode && typeof bannerEl.parentNode.removeChild === 'function') {
      bannerEl.parentNode.removeChild(bannerEl);
    }
    bannerEl = null;
  }

  function updateBanner() {
    if (isWrongNetwork()) {
      showBanner();
    } else {
      hideBanner();
    }
  }

  async function promptSwitchNetwork() {
    if (!provider || !expectedChainId) return false;
    try {
      if (typeof requestSwitch === 'function') {
        await requestSwitch(expectedChainId);
        return true;
      }
      if (typeof provider.request === 'function') {
        await provider.request({
          method: 'wallet_switchEthereumChain',
          params: [{ chainId: expectedChainId }],
        });
        return true;
      }
    } catch (e) {
      // 4902: chain not added; surface via callback if provided
      if (typeof onWrongNetwork === 'function') {
        try {
          onWrongNetwork({
            chainId: currentChainId,
            expectedChainId,
            error: e,
          });
        } catch (err) {
          // ignore
        }
      }
    }
    return false;
  }

  function handleAccountChanged(accounts) {
    if (destroyed) return;
    const next = Array.isArray(accounts) ? accounts[0] || null : accounts || null;
    currentAccount = next;
    if (typeof onAccountChanged === 'function') {
      try {
        onAccountChanged(currentAccount);
      } catch (e) {
        // ignore
      }
    }
    emitState();
  }

  function handleChainChanged(chainId) {
    if (destroyed) return;
    currentChainId = normalizeChainId(chainId);
    persistLastChain(resolveUserId(), currentChainId);
    if (typeof onChainChanged === 'function') {
      try {
        onChainChanged(currentChainId);
      } catch (e) {
        // ignore
      }
    }
    updateBanner();
    if (isWrongNetwork() && typeof onWrongNetwork === 'function') {
      try {
        onWrongNetwork({
          chainId: currentChainId,
          expectedChainId,
        });
      } catch (e) {
        // ignore
      }
    }
    emitState();
  }

  function subscribe() {
    if (!provider || typeof provider.on !== 'function') return;
    provider.on('accountsChanged', handleAccountChanged);
    provider.on('accountChanged', handleAccountChanged);
    provider.on('chainChanged', handleChainChanged);
  }

  function unsubscribe() {
    if (!provider || typeof provider.removeListener !== 'function') return;
    provider.removeListener('accountsChanged', handleAccountChanged);
    provider.removeListener('accountChanged', handleAccountChanged);
    provider.removeListener('chainChanged', handleChainChanged);
  }

  async function init() {
    if (provider && typeof provider.request === 'function') {
      try {
        const accounts = await provider.request({ method: 'eth_accounts' });
        currentAccount = Array.isArray(accounts) ? accounts[0] || null : null;
      } catch (e) {
        currentAccount = null;
      }
      try {
        const chainId = await provider.request({ method: 'eth_chainId' });
        currentChainId = normalizeChainId(chainId);
      } catch (e) {
        currentChainId = null;
      }
    }
    if (currentChainId) {
      persistLastChain(resolveUserId(), currentChainId);
    }
    subscribe();
    updateBanner();
    if (isWrongNetwork()) {
      await promptSwitchNetwork();
    }
    return emitState();
  }

  function destroy() {
    destroyed = true;
    unsubscribe();
    hideBanner();
  }

  /**
   * Guard a contract write. Throws if on the wrong network.
   */
  function guardWrite(fn) {
    if (isWrongNetwork()) {
      showBanner();
      const err = new Error(
        `Cannot write: wrong network (current ${currentChainId}, expected ${expectedChainId})`
      );
      err.code = 'WRONG_NETWORK';
      throw err;
    }
    return fn();
  }

  return {
    init,
    destroy,
    guardWrite,
    promptSwitchNetwork,
    isWrongNetwork,
    getState: () => ({
      account: currentAccount,
      chainId: currentChainId,
      expectedChainId,
      isWrongNetwork: isWrongNetwork(),
    }),
    handleAccountChanged,
    handleChainChanged,
  };
}

export default createNetworkGuard;
```

```javascript
// web/wallet/network-guard.test.js
import { describe, it, expect, beforeEach, vi } from 'vitest';
import {
  createNetworkGuard,
  normalizeChainId,
  chainsEqual,
  persistLastChain,
  getLastChain,
} from './network-guard.js';

function createMockProvider(initial = {}) {
  const listeners = {};
  const provider = {
    _accounts: initial.accounts || [],
    _chainId: initial.chainId || '0x1',
    request: vi.fn(async ({ method }) => {
      if (method === 'eth_accounts') return provider._accounts;
      if (method === 'eth_chainId') return provider._chainId;
      if (method === 'wallet_switchEthereumChain') return null;
      return null;
    }),
    on: vi.fn((event, cb) => {
      listeners[event] = listeners[event] || [];
      listeners[event].push(cb);
    }),
    removeListener: vi.fn((event, cb) => {
      if (!listeners[event]) return;
      listeners[event] = listeners[event].filter((fn) => fn !== cb);
    }),
    emit(event, payload) {
      (listeners[event] || []).forEach((cb) => cb(payload));
    },
  };
  return provider;
}

function createMockDocument() {
  const body = {
    children: [],
    appendChild(el) {
      el.parentNode = body;
      body.children.push(el);
      return el;
    },
    removeChild(el) {
      body.children = body.children.filter((c) => c !== el);
      el.parentNode = null;
      return el;
    },
  };
  return {
    body,
    createElement(tag) {
      const el = {
        tagName: tag.toUpperCase(),
        className: '',
        textContent: '',
        type: '',
        attributes: {},
        children: [],
        parentNode: null,
        setAttribute(k, v) {
          el.attributes[k] = v;
        },
        addEventListener() {},
        appendChild(child) {
          child.parentNode = el;
          el.children.push(child);
          return child;
        },
      };
      return el;
    },
  };
}

describe('normalizeChainId', () => {
  it('normalizes numbers and hex strings', () => {
    expect(normalizeChainId(1)).toBe('0x1');
    expect(normalizeChainId('0x01')).toBe('0x1');
    expect(normalizeChainId('1')).toBe('0x1');
    expect(normalizeChainId('0x89')).toBe('0x89');
    expect(normalizeChainId(null)).toBeNull();
  });
});

describe('chainsEqual', () => {
  it('compares normalized chain ids', () => {
    expect(chainsEqual('0x01', 1)).toBe(true);
    expect(chainsEqual('0x1', '0x89')).toBe(false);
    expect(chainsEqual(null, '0x1')).toBe(false);
  });
});

describe('chain persistence', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('persists and reads last chain per user', () => {
    persistLastChain('alice', '0x89');
    persistLastChain('bob', '0x1');
    expect(getLastChain('alice')).toBe('0x89');
    expect(getLastChain('bob')).toBe('0x1');
    expect(getLastChain('carol')).toBeNull();
  });
});

describe('createNetworkGuard', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('refreshes state on accountChanged and chainChanged', async () => {
    const provider = createMockProvider({ accounts: ['0xabc'], chainId: '0x1' });
    const onStateChange = vi.fn();
    const guard = createNetworkGuard({
      provider,
      contractChainId: '0x1',
      onStateChange,
      getUserId: () => 'alice',
    });

    await guard.init();
    expect(guard.getState().account).toBe('0xabc');
    expect(guard.getState().chainId).toBe('0x1');

    provider.emit('accountChanged', ['0xdef']);
    expect(guard.getState().account).toBe('0xdef');

    provider.emit('chainChanged', '0x89');
    expect(guard.getState().chainId).toBe('0x89');
    expect(onStateChange).toHaveBeenCalled();
    guard.destroy();
  });

  it('prompts wallet to switch when on wrong network', async () => {
    const provider = createMockProvider({ accounts: ['0xabc'], chainId: '0x89' });
    const onWrongNetwork = vi.fn();
    const guard = createNetworkGuard({
      provider,
      contractChainId: '0x1',
      onWrongNetwork,
      getUserId: () => 'alice',
    });

    await guard.init();
    expect(guard.isWrongNetwork()).toBe(true);
    expect(provider.request).toHaveBeenCalledWith({
      method: 'wallet_switchEthereumChain',
      params: [{ chainId: '0x1' }],
    });
    expect(onWrongNetwork).toHaveBeenCalled();
    guard.destroy();
  });

  it('blocks contract writes on wrong network and shows banner', async () => {
    const provider = createMockProvider({ accounts: ['0xabc'], chainId: '0x89' });
    const doc = createMockDocument();
    const guard = createNetworkGuard({
      provider,
      contractChainId: '0x1',
      document: doc,
      getUserId: () => 'alice',
    });

    await guard.init();
    expect(() => guard.guardWrite(() => 'ok')).toThrow(/wrong network/i);
    const banner = doc.body.children.find((c) =>
      c.className.includes('ndi-notice-banner')
    );
    expect(banner).toBeTruthy();
    guard.destroy();
  });

  it('allows contract writes on correct network', async () => {
    const provider = createMockProvider({ accounts: ['0xabc'], chainId: '0x1' });
    const guard = createNetworkGuard({
      provider,
      contractChainId: '0x1',
      getUserId: () => 'alice',
    });

    await guard.init();
    expect(guard.guardWrite(() => 'ok')).toBe('ok');
    guard.destroy();
  });

  it('persists last chain selection per user on chainChanged', async () => {
    const provider = createMockProvider({ accounts: ['0xabc'], chainId: '0x1' });
    const guard = createNetworkGuard({
      provider,
      contractChainId: '0x1',
      getUserId: () => 'alice',
    });

    await guard.init();
    provider.emit('chainChanged', '0x89');
    expect(getLastChain('alice')).toBe('0x89');
    guard.destroy();
  });
});