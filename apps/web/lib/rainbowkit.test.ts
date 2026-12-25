/**
 * Tests for the RainbowKit wallet connector configuration.
 *
 * Issue #92 — Add RainbowKit wallet connector configuration
 */

import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  SUPPORTED_CHAINS,
  isUnsupportedChain,
  persistLastConnector,
  getLastConnector,
  clearLastConnector,
  rainbowKitWagmiConfig,
} from './rainbowkit';
import { mainnet, sepolia, hardhat } from 'wagmi/chains';

// ---------------------------------------------------------------------------
// SUPPORTED_CHAINS
// ---------------------------------------------------------------------------

describe('SUPPORTED_CHAINS', () => {
  it('includes mainnet, sepolia, and hardhat', () => {
    const ids = SUPPORTED_CHAINS.map((c) => c.id);
    expect(ids).toContain(mainnet.id);
    expect(ids).toContain(sepolia.id);
    expect(ids).toContain(hardhat.id);
  });
});

// ---------------------------------------------------------------------------
// isUnsupportedChain
// ---------------------------------------------------------------------------

describe('isUnsupportedChain', () => {
  it('returns false for all supported chain IDs', () => {
    for (const chain of SUPPORTED_CHAINS) {
      expect(isUnsupportedChain(chain.id)).toBe(false);
    }
  });

  it('returns true for an unknown chain ID', () => {
    expect(isUnsupportedChain(999_999)).toBe(true);
  });

  it('returns false for undefined', () => {
    expect(isUnsupportedChain(undefined)).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Last-used connector persistence
// ---------------------------------------------------------------------------

describe('persistLastConnector / getLastConnector / clearLastConnector', () => {
  const store: Record<string, string> = {};

  beforeAll(() => {
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: {
        getItem: (key: string) => store[key] ?? null,
        setItem: (key: string, value: string) => { store[key] = value; },
        removeItem: (key: string) => { delete store[key]; },
      },
    });
  });

  afterEach(() => {
    clearLastConnector();
  });

  it('persists and retrieves the last connector id', () => {
    persistLastConnector('metaMask');
    expect(getLastConnector()).toBe('metaMask');
  });

  it('clearLastConnector removes the stored value', () => {
    persistLastConnector('coinbaseWallet');
    clearLastConnector();
    expect(getLastConnector()).toBeNull();
  });

  it('getLastConnector returns null before anything is persisted', () => {
    expect(getLastConnector()).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// wagmi config shape
// ---------------------------------------------------------------------------

describe('rainbowKitWagmiConfig', () => {
  it('exposes the expected chains', () => {
    const chainIds = rainbowKitWagmiConfig.chains.map((c: { id: number }) => c.id);
    expect(chainIds).toContain(mainnet.id);
    expect(chainIds).toContain(sepolia.id);
    expect(chainIds).toContain(hardhat.id);
  });
});
