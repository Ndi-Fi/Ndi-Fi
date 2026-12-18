import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

// ---------------------------------------------------------------------------
// Mocks
// ---------------------------------------------------------------------------

// Mock wagmi connector
const mockConnector = {
  id: 'injected',
  name: 'Injected',
  type: 'injected',
  ready: true,
  connect: vi.fn(),
  disconnect: vi.fn(),
  getAccounts: vi.fn(),
  getChainId: vi.fn(),
  onAccountsChanged: vi.fn(),
  onChainChanged: vi.fn(),
  onDisconnect: vi.fn(),
};

vi.mock('wagmi', () => ({
  createConfig: vi.fn(() => ({})),
  connect: vi.fn(),
  disconnect: vi.fn(),
  getAccount: vi.fn(),
  watchAccount: vi.fn(),
  watchChainId: vi.fn(),
  switchChain: vi.fn(),
}));

// Mock RainbowKit
vi.mock('@rainbow-me/rainbowkit', () => ({
  getDefaultConfig: vi.fn(() => ({})),
  connectorsForWallets: vi.fn(() => [mockConnector]),
  injectedWallet: vi.fn(() => ({ id: 'injected', name: 'Injected' })),
  metaMaskWallet: vi.fn(() => ({ id: 'metaMask', name: 'MetaMask' })),
  walletConnectWallet: vi.fn(() => ({ id: 'walletConnect', name: 'WalletConnect' })),
  RainbowKitProvider: vi.fn(),
  ConnectButton: vi.fn(),
}));

// Mock localStorage
const localStorageMock = (() => {
  let store = {};
  return {
    getItem: vi.fn((key) => (key in store ? store[key] : null)),
    setItem: vi.fn((key, value) => {
      store[key] = String(value);
    }),
    removeItem: vi.fn((key) => {
      delete store[key];
    }),
    clear: vi.fn(() => {
      store = {};
    }),
    get length() {
      return Object.keys(store).length;
    },
    key: vi.fn((index) => Object.keys(store)[index] ?? null),
  };
})();

Object.defineProperty(globalThis, 'localStorage', {
  value: localStorageMock,
  writable: true,
});

// ---------------------------------------------------------------------------
// Wallet flow helpers (mirrors the behaviour wired up in the app)
// ---------------------------------------------------------------------------

const LAST_CONNECTOR_KEY = 'wallet.lastUsedConnector';

const SUPPORTED_CHAINS = {
  mainnet: 1,
  testnet: 11155111, // Sepolia
};

function isSupportedChain(chainId) {
  return Object.values(SUPPORTED_CHAINS).includes(chainId);
}

function persistLastConnector(connectorId) {
  localStorage.setItem(LAST_CONNECTOR_KEY, connectorId);
}

function getLastConnector() {
  return localStorage.getItem(LAST_CONNECTOR_KEY);
}

function clearLastConnector() {
  localStorage.removeItem(LAST_CONNECTOR_KEY);
}

/**
 * Simulates the wallet connection flow:
 *  - connects using the given connector
 *  - persists the connector id
 *  - registers account/chain/disconnect listeners
 */
async function connectWallet(connector, { onAccountChange, onChainChange, onDisconnect } = {}) {
  await connector.connect();
  persistLastConnector(connector.id);

  connector.onAccountsChanged((accounts) => {
    onAccountChange?.(accounts);
  });

  connector.onChainChanged((chainId) => {
    onChainChange?.(chainId);
  });

  connector.onDisconnect(() => {
    onDisconnect?.();
  });

  return connector;
}

async function disconnectWallet(connector) {
  await connector.disconnect();
  clearLastConnector();
}

/**
 * Handles an unsupported network by prompting the user to switch.
 * Returns true if a switch was requested.
 */
async function handleUnsupportedNetwork(chainId, switchChain) {
  if (isSupportedChain(chainId)) {
    return false;
  }
  await switchChain({ chainId: SUPPORTED_CHAINS.mainnet });
  return true;
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('wallet connection flow (smoke test)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorageMock.clear();
    mockConnector.connect.mockResolvedValue({ accounts: ['0xabc'] });
    mockConnector.disconnect.mockResolvedValue(undefined);
  });

  afterEach(() => {
    localStorageMock.clear();
  });

  it('connects to a wallet and persists the last-used connector', async () => {
    const connector = await connectWallet(mockConnector);

    expect(mockConnector.connect).toHaveBeenCalledTimes(1);
    expect(connector.id).toBe('injected');
    expect(localStorage.setItem).toHaveBeenCalledWith(LAST_CONNECTOR_KEY, 'injected');
    expect(getLastConnector()).toBe('injected');
  });

  it('restores the last-used connector from localStorage on startup', () => {
    localStorage.setItem(LAST_CONNECTOR_KEY, 'metaMask');

    const restored = getLastConnector();

    expect(restored).toBe('metaMask');
    expect(localStorage.getItem).toHaveBeenCalledWith(LAST_CONNECTOR_KEY);
  });

  it('disconnects the wallet and clears the persisted connector', async () => {
    await connectWallet(mockConnector);
    expect(getLastConnector()).toBe('injected');

    await disconnectWallet(mockConnector);

    expect(mockConnector.disconnect).toHaveBeenCalledTimes(1);
    expect(localStorage.removeItem).toHaveBeenCalledWith(LAST_CONNECTOR_KEY);
    expect(getLastConnector()).toBeNull();
  });

  it('handles account-change events', async () => {
    const onAccountChange = vi.fn();
    await connectWallet(mockConnector, { onAccountChange });

    expect(mockConnector.onAccountsChanged).toHaveBeenCalledTimes(1);

    const handler = mockConnector.onAccountsChanged.mock.calls[0][0];
    handler(['0xdef']);

    expect(onAccountChange).toHaveBeenCalledWith(['0xdef']);
  });

  it('handles disconnect events', async () => {
    const onDisconnect = vi.fn();
    await connectWallet(mockConnector, { onDisconnect });

    expect(mockConnector.onDisconnect).toHaveBeenCalledTimes(1);

    const handler = mockConnector.onDisconnect.mock.calls[0][0];
    handler();

    expect(onDisconnect).toHaveBeenCalledTimes(1);
  });

  it('does not prompt to switch when on a supported chain', async () => {
    const switchChain = vi.fn();

    const switched = await handleUnsupportedNetwork(SUPPORTED_CHAINS.mainnet, switchChain);

    expect(switched).toBe(false);
    expect(switchChain).not.toHaveBeenCalled();
  });

  it('prompts to switch when on an unsupported network', async () => {
    const switchChain = vi.fn().mockResolvedValue(undefined);
    const unsupportedChainId = 999999;

    const switched = await handleUnsupportedNetwork(unsupportedChainId, switchChain);

    expect(switched).toBe(true);
    expect(switchChain).toHaveBeenCalledWith({ chainId: SUPPORTED_CHAINS.mainnet });
  });

  it('handles chain-change events and flags unsupported networks', async () => {
    const onChainChange = vi.fn();
    await connectWallet(mockConnector, { onChainChange });

    expect(mockConnector.onChainChanged).toHaveBeenCalledTimes(1);

    const handler = mockConnector.onChainChanged.mock.calls[0][0];
    handler(999999);

    expect(onChainChange).toHaveBeenCalledWith(999999);
    expect(isSupportedChain(999999)).toBe(false);
  });
});