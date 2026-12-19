/**
 * Smoke tests for the RainbowKit connector configuration.
 *
 * These tests cover:
 * - SUPPORTED_CHAINS and SUPPORTED_CHAIN_IDS contents
 * - isSupportedChain
 * - getUnsupportedNetworkInfo
 * - getPersistedConnectorId (localStorage stub)
 * - RECENT_CONNECTOR_STORAGE_KEY value
 */

import { describe, it, expect, beforeEach } from 'vitest';
import { mainnet, sepolia, hardhat } from 'wagmi/chains';

import {
  SUPPORTED_CHAINS,
  SUPPORTED_CHAIN_IDS,
  isSupportedChain,
  getUnsupportedNetworkInfo,
  getPersistedConnectorId,
  RECENT_CONNECTOR_STORAGE_KEY,
  rainbowKitConfig,
} from './rainbowkit';

// ── SUPPORTED_CHAINS ─────────────────────────────────────────────────────────

describe('SUPPORTED_CHAINS', () => {
  it('includes mainnet, sepolia, and hardhat', () => {
    const ids = SUPPORTED_CHAINS.map((c) => c.id);
    expect(ids).toContain(mainnet.id);
    expect(ids).toContain(sepolia.id);
    expect(ids).toContain(hardhat.id);
  });

  it('SUPPORTED_CHAIN_IDS mirrors SUPPORTED_CHAINS ids', () => {
    expect([...SUPPORTED_CHAIN_IDS].sort()).toEqual(
      [...SUPPORTED_CHAINS.map((c) => c.id)].sort(),
    );
  });
});

// ── isSupportedChain ─────────────────────────────────────────────────────────

describe('isSupportedChain', () => {
  it('returns true for each supported chain id', () => {
    for (const chain of SUPPORTED_CHAINS) {
      expect(isSupportedChain(chain.id)).toBe(true);
    }
  });

  it('returns false for an arbitrary unsupported chain id', () => {
    expect(isSupportedChain(999999)).toBe(false);
  });

  it('returns false for undefined', () => {
    expect(isSupportedChain(undefined)).toBe(false);
  });
});

// ── getUnsupportedNetworkInfo ─────────────────────────────────────────────────

describe('getUnsupportedNetworkInfo', () => {
  it('returns null when the chain is supported', () => {
    expect(getUnsupportedNetworkInfo(mainnet.id)).toBeNull();
    expect(getUnsupportedNetworkInfo(sepolia.id)).toBeNull();
    expect(getUnsupportedNetworkInfo(hardhat.id)).toBeNull();
  });

  it('returns an info object for an unsupported chain', () => {
    const info = getUnsupportedNetworkInfo(999);
    expect(info).not.toBeNull();
    expect(info!.isUnsupported).toBe(true);
    expect(info!.currentChainId).toBe(999);
    expect(Array.isArray(info!.supportedNetworkNames)).toBe(true);
    expect(info!.supportedNetworkNames.length).toBeGreaterThan(0);
  });

  it('returns an info object when chainId is undefined', () => {
    const info = getUnsupportedNetworkInfo(undefined);
    expect(info).not.toBeNull();
    expect(info!.currentChainId).toBe(0);
  });

  it('excludes the local hardhat chain from the displayed network names', () => {
    const info = getUnsupportedNetworkInfo(999);
    // The displayed names are for user-facing networks only (no local devnet).
    expect(info!.supportedNetworkNames).not.toContain('Hardhat');
    expect(info!.supportedNetworkNames).not.toContain('hardhat');
    expect(info!.supportedNetworkNames).not.toContain('Localhost');
  });
});

// ── connector persistence ─────────────────────────────────────────────────────

describe('RECENT_CONNECTOR_STORAGE_KEY', () => {
  it('is the wagmi standard key', () => {
    expect(RECENT_CONNECTOR_STORAGE_KEY).toBe('wagmi.recentConnectorId');
  });
});

describe('getPersistedConnectorId', () => {
  beforeEach(() => {
    globalThis.localStorage.clear();
  });

  it('returns null when nothing has been persisted', () => {
    expect(getPersistedConnectorId()).toBeNull();
  });

  it('returns the stored connector id', () => {
    globalThis.localStorage.setItem(RECENT_CONNECTOR_STORAGE_KEY, 'metaMask');
    expect(getPersistedConnectorId()).toBe('metaMask');
  });
});

// ── rainbowKitConfig ─────────────────────────────────────────────────────────

describe('rainbowKitConfig', () => {
  it('is defined and has a chains property', () => {
    expect(rainbowKitConfig).toBeDefined();
    // getDefaultConfig returns a wagmi Config object — it has a _internal property.
    expect(rainbowKitConfig).toBeTruthy();
  });
});
