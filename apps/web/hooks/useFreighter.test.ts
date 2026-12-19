/**
 * Unit tests for the useFreighter hook.
 * Issue #93 — Add Stellar Freighter wallet connection
 *
 * The Freighter browser extension is mocked via the overrideApi parameter
 * so these tests run in Node without a browser wallet.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { useFreighter, FreighterApi } from './useFreighter';

const TEST_PUBLIC_KEY = 'GDQP2KPQGKIHYJGXNUIYOMHARUARCA7DJT5FO2FFOOKY3B2WSQHG4W37';
const TEST_NETWORK = 'TESTNET';
const TEST_PASSPHRASE = 'Test SDF Network ; September 2015';

function makeApi(overrides: Partial<FreighterApi> = {}): FreighterApi {
  return {
    isConnected: vi.fn().mockResolvedValue(true),
    getPublicKey: vi.fn().mockResolvedValue(TEST_PUBLIC_KEY),
    getNetworkDetails: vi
      .fn()
      .mockResolvedValue({ networkPassphrase: TEST_PASSPHRASE, network: TEST_NETWORK }),
    requestAccess: vi.fn().mockResolvedValue(TEST_PUBLIC_KEY),
    ...overrides,
  };
}

describe('useFreighter — initial state', () => {
  it('starts with idle status and no account', () => {
    const api = makeApi();
    const { result } = renderHook(() => useFreighter(api));
    expect(result.current.status).toBe('idle');
    expect(result.current.publicKey).toBeNull();
    expect(result.current.network).toBeNull();
    expect(result.current.error).toBeNull();
  });
});

describe('useFreighter — successful connect', () => {
  it('transitions to connected and exposes public key + network', async () => {
    const api = makeApi();
    const { result } = renderHook(() => useFreighter(api));

    await act(async () => {
      await result.current.connect();
    });

    expect(result.current.status).toBe('connected');
    expect(result.current.publicKey).toBe(TEST_PUBLIC_KEY);
    expect(result.current.network).toBe(TEST_NETWORK);
    expect(result.current.networkPassphrase).toBe(TEST_PASSPHRASE);
    expect(result.current.error).toBeNull();
  });

  it('calls requestAccess once per connect invocation', async () => {
    const api = makeApi();
    const { result } = renderHook(() => useFreighter(api));

    await act(async () => {
      await result.current.connect();
    });

    expect(api.requestAccess).toHaveBeenCalledTimes(1);
  });
});

describe('useFreighter — not installed', () => {
  it('sets not_installed status when isConnected returns false', async () => {
    const api = makeApi({ isConnected: vi.fn().mockResolvedValue(false) });
    const { result } = renderHook(() => useFreighter(api));

    await act(async () => {
      await result.current.connect();
    });

    expect(result.current.status).toBe('not_installed');
    expect(result.current.error).toMatch(/not found/i);
  });
});

describe('useFreighter — access denied / error', () => {
  it('sets error status when requestAccess throws', async () => {
    const api = makeApi({
      requestAccess: vi.fn().mockRejectedValue(new Error('User rejected')),
    });
    const { result } = renderHook(() => useFreighter(api));

    await act(async () => {
      await result.current.connect();
    });

    expect(result.current.status).toBe('error');
    expect(result.current.error).toMatch(/User rejected/);
    expect(result.current.publicKey).toBeNull();
  });

  it('sets error status when requestAccess returns empty string', async () => {
    const api = makeApi({ requestAccess: vi.fn().mockResolvedValue('') });
    const { result } = renderHook(() => useFreighter(api));

    await act(async () => {
      await result.current.connect();
    });

    expect(result.current.status).toBe('error');
    expect(result.current.publicKey).toBeNull();
  });
});

describe('useFreighter — disconnect', () => {
  it('resets state to idle after a successful connect', async () => {
    const api = makeApi();
    const { result } = renderHook(() => useFreighter(api));

    await act(async () => {
      await result.current.connect();
    });
    expect(result.current.status).toBe('connected');

    act(() => {
      result.current.disconnect();
    });

    expect(result.current.status).toBe('idle');
    expect(result.current.publicKey).toBeNull();
    expect(result.current.network).toBeNull();
    expect(result.current.error).toBeNull();
  });
});
