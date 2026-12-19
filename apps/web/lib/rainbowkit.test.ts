/**
 * Smoke tests for the RainbowKit / wagmi configuration helpers.
 * Issue #92 — Add RainbowKit wallet connector configuration
 *
 * These tests run without a live network or browser wallet.
 */

import { describe, it, expect } from 'vitest';
import {
  getSupportedChainIds,
  isSupportedChain,
  getUnsupportedNetworkMessage,
  CHAIN_NAMES,
  supportedChains,
  rainbowConfig,
} from './rainbowkit';
import { mainnet, sepolia, hardhat } from 'wagmi/chains';

describe('getSupportedChainIds', () => {
  it('includes mainnet, sepolia, and hardhat', () => {
    const ids = getSupportedChainIds();
    expect(ids).toContain(mainnet.id);
    expect(ids).toContain(sepolia.id);
    expect(ids).toContain(hardhat.id);
  });

  it('returns at least two chains', () => {
    expect(getSupportedChainIds().length).toBeGreaterThanOrEqual(2);
  });
});

describe('isSupportedChain', () => {
  it('returns true for every supported chain', () => {
    for (const chain of supportedChains) {
      expect(isSupportedChain(chain.id)).toBe(true);
    }
  });

  it('returns false for an arbitrary unsupported chain', () => {
    expect(isSupportedChain(999_999)).toBe(false);
  });

  it('returns false when chain ID is undefined', () => {
    expect(isSupportedChain(undefined)).toBe(false);
  });
});

describe('getUnsupportedNetworkMessage', () => {
  it('returns null for a supported chain', () => {
    expect(getUnsupportedNetworkMessage(mainnet.id)).toBeNull();
    expect(getUnsupportedNetworkMessage(sepolia.id)).toBeNull();
  });

  it('returns a non-empty string for an unsupported chain', () => {
    const msg = getUnsupportedNetworkMessage(999_999);
    expect(typeof msg).toBe('string');
    expect(msg!.length).toBeGreaterThan(0);
    expect(msg).toContain('999999');
  });

  it('mentions at least one supported network name in the message', () => {
    const msg = getUnsupportedNetworkMessage(999_999)!;
    const supportedNames = Object.values(CHAIN_NAMES);
    const mentionsOne = supportedNames.some((name) => msg.includes(name));
    expect(mentionsOne).toBe(true);
  });

  it('returns null when chain ID is for a supported chain', () => {
    expect(getUnsupportedNetworkMessage(hardhat.id)).toBeNull();
  });
});

describe('rainbowConfig', () => {
  it('is defined and has the expected shape', () => {
    expect(rainbowConfig).toBeDefined();
    expect(typeof rainbowConfig).toBe('object');
  });
});

describe('CHAIN_NAMES', () => {
  it('has an entry for every supported chain', () => {
    for (const chain of supportedChains) {
      expect(CHAIN_NAMES[chain.id]).toBeTruthy();
    }
  });
});
