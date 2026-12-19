/**
 * Tests for the Stellar Freighter wallet hook.
 *
 * We mock @stellar/freighter-api so these tests run without the extension or
 * network. Each test resets the mock between cases.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, act, waitFor } from '@testing-library/react';
import { useFreighter, isExpectedStellarNetwork, STELLAR_NETWORKS } from './freighter';

// ---------------------------------------------------------------------------
// Mock @stellar/freighter-api
// ---------------------------------------------------------------------------

const mockFreighter = {
  isConnected: vi.fn(),
  getPublicKey: vi.fn(),
  getNetwork: vi.fn(),
  requestAccess: vi.fn(),
  signTransaction: vi.fn(),
};

vi.mock('@stellar/freighter-api', () => mockFreighter);

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const TEST_PUBLIC_KEY = 'GDQP2KPQGKIHYJGXNUIYOMHARUARCA7DJT5FO2FFOOKY3B2WSQHG4W37';
const TESTNET_PASSPHRASE = STELLAR_NETWORKS.testnet;

function setupConnected() {
  mockFreighter.isConnected.mockResolvedValue({ isConnected: true });
  mockFreighter.getPublicKey.mockResolvedValue(TEST_PUBLIC_KEY);
  mockFreighter.getNetwork.mockResolvedValue({
    network: 'TESTNET',
    networkPassphrase: TESTNET_PASSPHRASE,
  });
}

function setupNotConnected() {
  mockFreighter.isConnected.mockResolvedValue({ isConnected: false });
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

beforeEach(() => {
  vi.clearAllMocks();
});

describe('useFreighter — initial state when not connected', () => {
  it('reports isInstalled=true and isConnected=false when Freighter is present but not authorized', async () => {
    setupNotConnected();

    const { result } = renderHook(() => useFreighter());

    await waitFor(() => expect(result.current.loading).toBe(false));

    expect(result.current.isInstalled).toBe(true);
    expect(result.current.isConnected).toBe(false);
    expect(result.current.publicKey).toBeNull();
    expect(result.current.error).toBeNull();
  });
});

describe('useFreighter — initial state when already connected', () => {
  it('hydrates publicKey and networkPassphrase on mount', async () => {
    setupConnected();

    const { result } = renderHook(() => useFreighter());

    await waitFor(() => expect(result.current.loading).toBe(false));

    expect(result.current.isInstalled).toBe(true);
    expect(result.current.isConnected).toBe(true);
    expect(result.current.publicKey).toBe(TEST_PUBLIC_KEY);
    expect(result.current.networkPassphrase).toBe(TESTNET_PASSPHRASE);
    expect(result.current.error).toBeNull();
  });
});

describe('useFreighter — connect()', () => {
  it('calls requestAccess and updates state on success', async () => {
    setupNotConnected();
    mockFreighter.requestAccess.mockResolvedValue({ address: TEST_PUBLIC_KEY });
    mockFreighter.getNetwork.mockResolvedValue({
      network: 'TESTNET',
      networkPassphrase: TESTNET_PASSPHRASE,
    });

    const { result } = renderHook(() => useFreighter());
    await waitFor(() => expect(result.current.loading).toBe(false));

    await act(async () => {
      await result.current.connect();
    });

    expect(result.current.isConnected).toBe(true);
    expect(result.current.publicKey).toBe(TEST_PUBLIC_KEY);
    expect(result.current.error).toBeNull();
  });

  it('sets error when requestAccess returns an error response', async () => {
    setupNotConnected();
    mockFreighter.requestAccess.mockResolvedValue({ error: 'User rejected' });

    const { result } = renderHook(() => useFreighter());
    await waitFor(() => expect(result.current.loading).toBe(false));

    await act(async () => {
      await result.current.connect();
    });

    expect(result.current.isConnected).toBe(false);
    expect(result.current.error).toBe('User rejected');
  });
});

describe('useFreighter — disconnect()', () => {
  it('clears connection state', async () => {
    setupConnected();

    const { result } = renderHook(() => useFreighter());
    await waitFor(() => expect(result.current.isConnected).toBe(true));

    act(() => {
      result.current.disconnect();
    });

    expect(result.current.isConnected).toBe(false);
    expect(result.current.publicKey).toBeNull();
    expect(result.current.network).toBeNull();
  });
});

describe('useFreighter — signTransaction()', () => {
  it('returns signed XDR on success', async () => {
    setupConnected();
    const xdr = 'AAAA...base64xdr';
    mockFreighter.signTransaction.mockResolvedValue({ signedTxXdr: 'signed-xdr' });

    const { result } = renderHook(() => useFreighter());
    await waitFor(() => expect(result.current.loading).toBe(false));

    let signed: string | null = null;
    await act(async () => {
      signed = await result.current.signTransaction(xdr);
    });

    expect(signed).toBe('signed-xdr');
    expect(result.current.error).toBeNull();
  });

  it('sets error and returns null when signing fails', async () => {
    setupConnected();
    mockFreighter.signTransaction.mockResolvedValue({ error: 'Signing rejected' });

    const { result } = renderHook(() => useFreighter());
    await waitFor(() => expect(result.current.loading).toBe(false));

    let signed: string | null = 'initial';
    await act(async () => {
      signed = await result.current.signTransaction('some-xdr');
    });

    expect(signed).toBeNull();
    expect(result.current.error).toBe('Signing rejected');
  });
});

describe('isExpectedStellarNetwork', () => {
  it('returns true when passphrase matches', () => {
    expect(isExpectedStellarNetwork(TESTNET_PASSPHRASE, 'testnet')).toBe(true);
  });

  it('returns false when passphrase does not match', () => {
    expect(isExpectedStellarNetwork(STELLAR_NETWORKS.mainnet, 'testnet')).toBe(false);
  });

  it('returns false for null passphrase', () => {
    expect(isExpectedStellarNetwork(null, 'testnet')).toBe(false);
  });
});
