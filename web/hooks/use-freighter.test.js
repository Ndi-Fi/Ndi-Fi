import { renderHook, act, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// Mock the Freighter client module before importing the hook.
vi.mock('@freighter/client', () => {
  const isConnected = vi.fn();
  const getPublicKey = vi.fn();
  const getNetwork = vi.fn();
  const getNetworkDetails = vi.fn();
  const requestAccess = vi.fn();
  const setAllowed = vi.fn();
  const isAllowed = vi.fn();
  const onAccountChange = vi.fn();
  const onNetworkChange = vi.fn();
  const removeListener = vi.fn();

  return {
    default: {
      isConnected,
      getPublicKey,
      getNetwork,
      getNetworkDetails,
      requestAccess,
      setAllowed,
      isAllowed,
      onAccountChange,
      onNetworkChange,
      removeListener,
    },
    isConnected,
    getPublicKey,
    getNetwork,
    getNetworkDetails,
    requestAccess,
    setAllowed,
    isAllowed,
    onAccountChange,
    onNetworkChange,
    removeListener,
  };
});

import * as freighterClient from '@freighter/client';
import { useFreighter } from './use-freighter';

const getMock = (name) => {
  const mod = freighterClient;
  if (mod && typeof mod[name] === 'function') return mod[name];
  if (mod?.default && typeof mod.default[name] === 'function') {
    return mod.default[name];
  }
  return undefined;
};

describe('useFreighter', () => {
  let mocks;

  beforeEach(() => {
    vi.clearAllMocks();

    mocks = {
      isConnected: getMock('isConnected'),
      getPublicKey: getMock('getPublicKey'),
      getNetwork: getMock('getNetwork'),
      getNetworkDetails: getMock('getNetworkDetails'),
      requestAccess: getMock('requestAccess'),
      setAllowed: getMock('setAllowed'),
      isAllowed: getMock('isAllowed'),
      onAccountChange: getMock('onAccountChange'),
      onNetworkChange: getMock('onNetworkChange'),
      removeListener: getMock('removeListener'),
    };

    // Default happy-path behavior.
    mocks.isConnected?.mockResolvedValue(true);
    mocks.isAllowed?.mockResolvedValue(true);
    mocks.getPublicKey?.mockResolvedValue('GABC123PUBLICKEY');
    mocks.getNetwork?.mockResolvedValue('TESTNET');
    mocks.getNetworkDetails?.mockResolvedValue({
      network: 'TESTNET',
      networkPassphrase: 'Test SDF Network ; September 2015',
    });
    mocks.requestAccess?.mockResolvedValue('GABC123PUBLICKEY');
    mocks.setAllowed?.mockResolvedValue(undefined);
    mocks.onAccountChange?.mockReturnValue(vi.fn());
    mocks.onNetworkChange?.mockReturnValue(vi.fn());
    mocks.removeListener?.mockResolvedValue(undefined);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('detects an installed Freighter wallet', async () => {
    mocks.isConnected.mockResolvedValue(true);

    const { result } = renderHook(() => useFreighter());

    await waitFor(() => {
      expect(result.current.isInstalled).toBe(true);
    });

    expect(result.current.isNotInstalled).toBe(false);
    expect(result.current.showInstallPrompt).toBe(false);
    expect(mocks.isConnected).toHaveBeenCalled();
  });

  it('detects a not-installed Freighter wallet and exposes install prompt state', async () => {
    mocks.isConnected.mockResolvedValue(false);

    const { result } = renderHook(() => useFreighter());

    await waitFor(() => {
      expect(result.current.isInstalled).toBe(false);
    });

    expect(result.current.isNotInstalled).toBe(true);
    expect(result.current.showInstallPrompt).toBe(true);
    expect(result.current.installUrl).toMatch(/freighter/i);
  });

  it('handles isConnected throwing as not installed', async () => {
    mocks.isConnected.mockRejectedValue(new Error('Freighter not found'));

    const { result } = renderHook(() => useFreighter());

    await waitFor(() => {
      expect(result.current.isInstalled).toBe(false);
    });

    expect(result.current.showInstallPrompt).toBe(true);
  });

  it('connects and exposes the connected Stellar account and network', async () => {
    mocks.isConnected.mockResolvedValue(true);
    mocks.requestAccess.mockResolvedValue('GABC123PUBLICKEY');
    mocks.getPublicKey.mockResolvedValue('GABC123PUBLICKEY');
    mocks.getNetwork.mockResolvedValue('TESTNET');
    mocks.getNetworkDetails.mockResolvedValue({
      network: 'TESTNET',
      networkPassphrase: 'Test SDF Network ; September 2015',
    });

    const { result } = renderHook(() => useFreighter());

    await waitFor(() => {
      expect(result.current.isInstalled).toBe(true);
    });

    await act(async () => {
      await result.current.connect();
    });

    await waitFor(() => {
      expect(result.current.isConnected).toBe(true);
    });

    expect(result.current.publicKey).toBe('GABC123PUBLICKEY');
    expect(result.current.account).toBe('GABC123PUBLICKEY');
    expect(result.current.network).toBe('TESTNET');
    expect(result.current.networkPassphrase).toBe(
      'Test SDF Network ; September 2015',
    );
    expect(mocks.requestAccess).toHaveBeenCalled();
  });

  it('sets error state when connect is rejected', async () => {
    mocks.isConnected.mockResolvedValue(true);
    mocks.requestAccess.mockRejectedValue(new Error('User declined access'));

    const { result } = renderHook(() => useFreighter());

    await waitFor(() => {
      expect(result.current.isInstalled).toBe(true);
    });

    await act(async () => {
      await result.current.connect();
    });

    await waitFor(() => {
      expect(result.current.error).toBeTruthy();
    });

    expect(result.current.isConnected).toBe(false);
    expect(result.current.publicKey).toBeNull();
  });

  it('disconnects and clears the exposed account and network', async () => {
    mocks.isConnected.mockResolvedValue(true);
    mocks.requestAccess.mockResolvedValue('GABC123PUBLICKEY');
    mocks.getPublicKey.mockResolvedValue('GABC123PUBLICKEY');
    mocks.getNetwork.mockResolvedValue('TESTNET');

    const { result } = renderHook(() => useFreighter());

    await waitFor(() => {
      expect(result.current.isInstalled).toBe(true);
    });

    await act(async () => {
      await result.current.connect();
    });

    await waitFor(() => {
      expect(result.current.isConnected).toBe(true);
    });

    await act(async () => {
      await result.current.disconnect();
    });

    await waitFor(() => {
      expect(result.current.isConnected).toBe(false);
    });

    expect(result.current.publicKey).toBeNull();
    expect(result.current.account).toBeNull();
    expect(result.current.network).toBeNull();
  });

  it('updates the account when an account change event fires', async () => {
    let accountChangeHandler;
    mocks.onAccountChange.mockImplementation((handler) => {
      accountChangeHandler = handler;
      return vi.fn();
    });

    mocks.isConnected.mockResolvedValue(true);
    mocks.requestAccess.mockResolvedValue('GABC123PUBLICKEY');
    mocks.getPublicKey.mockResolvedValue('GABC123PUBLICKEY');

    const { result } = renderHook(() => useFreighter());

    await waitFor(() => {
      expect(result.current.isInstalled).toBe(true);
    });

    await act(async () => {
      await result.current.connect();
    });

    await waitFor(() => {
      expect(result.current.isConnected).toBe(true);
    });

    expect(typeof accountChangeHandler).toBe('function');

    await act(async () => {
      accountChangeHandler('GNEW456PUBLICKEY');
    });

    await waitFor(() => {
      expect(result.current.publicKey).toBe('GNEW456PUBLICKEY');
    });

    expect(result.current.account).toBe('GNEW456PUBLICKEY');
  });

  it('updates the network when a network change event fires', async () => {
    let networkChangeHandler;
    mocks.onNetworkChange.mockImplementation((handler) => {
      networkChangeHandler = handler;
      return vi.fn();
    });

    mocks.isConnected.mockResolvedValue(true);
    mocks.requestAccess.mockResolvedValue('GABC123PUBLICKEY');
    mocks.getPublicKey.mockResolvedValue('GABC123PUBLICKEY');
    mocks.getNetwork.mockResolvedValue('TESTNET');

    const { result } = renderHook(() => useFreighter());

    await waitFor(() => {
      expect(result.current.isInstalled).toBe(true);
    });

    await act(async () => {
      await result.current.connect();
    });

    await waitFor(() => {
      expect(result.current.isConnected).toBe(true);
    });

    expect(typeof networkChangeHandler).toBe('function');

    await act(async () => {
      networkChangeHandler('PUBLIC');
    });

    await waitFor(() => {
      expect(result.current.network).toBe('PUBLIC');
    });
  });

  it('clears the account when an account change event reports null', async () => {
    let accountChangeHandler;
    mocks.onAccountChange.mockImplementation((handler) => {
      accountChangeHandler = handler;
      return vi.fn();
    });

    mocks.isConnected.mockResolvedValue(true);
    mocks.requestAccess.mockResolvedValue('GABC123PUBLICKEY');
    mocks.getPublicKey.mockResolvedValue('GABC123PUBLICKEY');

    const { result } = renderHook(() => useFreighter());

    await waitFor(() => {
      expect(result.current.isInstalled).toBe(true);
    });

    await act(async () => {
      await result.current.connect();
    });

    await waitFor(() => {
      expect(result.current.isConnected).toBe(true);
    });

    await act(async () => {
      accountChangeHandler(null);
    });

    await waitFor(() => {
      expect(result.current.publicKey).toBeNull();
    });

    expect(result.current.account).toBeNull();
  });

  it('cleans up event listeners on unmount', async () => {
    const removeAccountListener = vi.fn();
    const removeNetworkListener = vi.fn();

    mocks.onAccountChange.mockReturnValue(removeAccountListener);
    mocks.onNetworkChange.mockReturnValue(removeNetworkListener);
    mocks.isConnected.mockResolvedValue(true);

    const { result, unmount } = renderHook(() => useFreighter());

    await waitFor(() => {
      expect(result.current.isInstalled).toBe(true);
    });

    await act(async () => {
      await result.current.connect();
    });

    await waitFor(() => {
      expect(result.current.isConnected).toBe(true);
    });

    unmount();

    expect(
      removeAccountListener.mock.calls.length > 0 ||
        mocks.removeListener.mock.calls.length > 0,
    ).toBe(true);
  });
});