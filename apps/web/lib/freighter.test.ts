/**
 * Unit tests for the Stellar Freighter wallet connection hook.
 *
 * Tests use a mocked FreighterClient so the real @stellar/freighter-api
 * package is never imported.
 */

import { describe, it, expect, vi } from 'vitest';

import {
  checkFreighterInstalled,
  connectFreighter,
  createFreighterController,
  type FreighterClient,
} from './freighter';

// ── Mock helpers ─────────────────────────────────────────────────────────────

function makeClient(overrides: Partial<FreighterClient> = {}): FreighterClient {
  return {
    isConnected: vi.fn().mockResolvedValue(true),
    getPublicKey: vi.fn().mockResolvedValue('GDUMMY1234567890ABCDEF'),
    getNetwork: vi.fn().mockResolvedValue('TESTNET'),
    getNetworkDetails: vi.fn().mockResolvedValue({
      networkPassphrase: 'Test SDF Network ; September 2015',
      network: 'TESTNET',
    }),
    ...overrides,
  };
}

// ── checkFreighterInstalled ──────────────────────────────────────────────────

describe('checkFreighterInstalled', () => {
  it('returns true when isConnected resolves true', async () => {
    const client = makeClient({ isConnected: vi.fn().mockResolvedValue(true) });
    expect(await checkFreighterInstalled(client)).toBe(true);
  });

  it('returns false when isConnected resolves false', async () => {
    const client = makeClient({ isConnected: vi.fn().mockResolvedValue(false) });
    expect(await checkFreighterInstalled(client)).toBe(false);
  });

  it('returns false when the client is null (not installed)', async () => {
    expect(await checkFreighterInstalled(null)).toBe(false);
  });

  it('returns false when isConnected throws', async () => {
    const client = makeClient({
      isConnected: vi.fn().mockRejectedValue(new Error('Extension error')),
    });
    expect(await checkFreighterInstalled(client)).toBe(false);
  });
});

// ── connectFreighter ─────────────────────────────────────────────────────────

describe('connectFreighter', () => {
  it('returns publicKey and network on success', async () => {
    const client = makeClient();
    const result = await connectFreighter(client);
    expect(result.publicKey).toBe('GDUMMY1234567890ABCDEF');
    expect(result.network).toBe('TESTNET');
  });

  it('throws when getPublicKey returns empty string (user rejected)', async () => {
    const client = makeClient({ getPublicKey: vi.fn().mockResolvedValue('') });
    await expect(connectFreighter(client)).rejects.toThrow(/public key/i);
  });

  it('propagates errors from getPublicKey', async () => {
    const client = makeClient({
      getPublicKey: vi.fn().mockRejectedValue(new Error('User denied')),
    });
    await expect(connectFreighter(client)).rejects.toThrow('User denied');
  });
});

// ── createFreighterController ─────────────────────────────────────────────────

describe('createFreighterController', () => {
  it('initialize: marks not_installed when client is null', async () => {
    const ctrl = createFreighterController(null);
    const state = await ctrl.initialize();
    expect(state.status).toBe('not_installed');
    expect(state.isInstalled).toBe(false);
    expect(state.isLoading).toBe(false);
  });

  it('initialize: marks idle and isInstalled when Freighter is present', async () => {
    const client = makeClient({ isConnected: vi.fn().mockResolvedValue(true) });
    const ctrl = createFreighterController(client);
    const state = await ctrl.initialize();
    expect(state.status).toBe('idle');
    expect(state.isInstalled).toBe(true);
    expect(state.isLoading).toBe(false);
  });

  it('connect: sets connected state with publicKey and network', async () => {
    const client = makeClient();
    const ctrl = createFreighterController(client);
    const state = await ctrl.connect();
    expect(state.status).toBe('connected');
    expect(state.isConnected).toBe(true);
    expect(state.publicKey).toBe('GDUMMY1234567890ABCDEF');
    expect(state.network).toBe('TESTNET');
    expect(state.error).toBeNull();
  });

  it('connect: sets not_installed when client is null', async () => {
    const ctrl = createFreighterController(null);
    const state = await ctrl.connect();
    expect(state.status).toBe('not_installed');
    expect(state.isInstalled).toBe(false);
    expect(state.error).toMatch(/not installed/i);
  });

  it('connect: sets error state when connection is rejected', async () => {
    const client = makeClient({
      getPublicKey: vi.fn().mockRejectedValue(new Error('User denied access')),
    });
    const ctrl = createFreighterController(client);
    const state = await ctrl.connect();
    expect(state.status).toBe('error');
    expect(state.isConnected).toBe(false);
    expect(state.error).toMatch(/User denied access/);
  });

  it('initialize then connect: full happy path', async () => {
    const client = makeClient();
    const ctrl = createFreighterController(client);
    const initState = await ctrl.initialize();
    expect(initState.isInstalled).toBe(true);
    const connState = await ctrl.connect();
    expect(connState.isConnected).toBe(true);
    expect(connState.publicKey).toBe('GDUMMY1234567890ABCDEF');
  });
});
