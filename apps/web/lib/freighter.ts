/**
 * Stellar Freighter wallet integration.
 *
 * Freighter is a browser extension that provides access to Stellar accounts.
 * This module wraps @stellar/freighter-api with a typed React hook and
 * utility functions so the dApp can work with both Ethereum (wagmi) and
 * Stellar (Freighter) wallets.
 *
 * Issue #93 — Add Stellar Freighter wallet connection
 */

'use client';

import { useCallback, useEffect, useState } from 'react';

/** Stellar network passphrase constants. */
export const STELLAR_NETWORKS = Object.freeze({
  mainnet: 'Public Global Stellar Network ; September 2015',
  testnet: 'Test SDF Network ; September 2015',
  futurenet: 'Test SDF Future Network ; October 2022',
} as const);

export type StellarNetworkName = keyof typeof STELLAR_NETWORKS;
export type StellarNetworkPassphrase = (typeof STELLAR_NETWORKS)[StellarNetworkName];

/**
 * Minimal interface we expect from @stellar/freighter-api.
 * Using an interface instead of importing directly so this module can be
 * loaded in environments where the package is not installed (the hook
 * detects the missing package at runtime).
 */
interface FreighterApi {
  isConnected(): Promise<{ isConnected: boolean }>;
  getPublicKey(): Promise<string>;
  getNetwork(): Promise<{ network: string; networkPassphrase: string }>;
  requestAccess(): Promise<{ address: string } | { error: string }>;
  signTransaction(
    xdr: string,
    opts?: { network?: string; networkPassphrase?: string; accountToSign?: string },
  ): Promise<{ signedTxXdr: string } | { error: string }>;
  addEventListeners?: (handlers: {
    noAccessEventHandler?: () => void;
  }) => () => void;
}

type FreighterModule = FreighterApi;

async function loadFreighterApi(): Promise<FreighterModule | null> {
  try {
    // Dynamic import so the dApp builds without @stellar/freighter-api installed.
    const mod = await import('@stellar/freighter-api' as string);
    return mod as FreighterModule;
  } catch {
    return null;
  }
}

export interface FreighterState {
  /** Whether the Freighter extension is installed in the browser. */
  isInstalled: boolean;
  /** Whether the user has granted access to their Stellar account. */
  isConnected: boolean;
  /** The user's Stellar public key (G…), or null when not connected. */
  publicKey: string | null;
  /** Network name reported by Freighter (e.g. "TESTNET"). */
  network: string | null;
  /** Full network passphrase reported by Freighter. */
  networkPassphrase: string | null;
  /** True while an async operation (connect / disconnect / sign) is in flight. */
  loading: boolean;
  /** Last error message, if any. Cleared on the next successful operation. */
  error: string | null;
}

export interface FreighterActions {
  /** Prompt the user to grant access (shows the Freighter popup). */
  connect: () => Promise<void>;
  /** Clear the locally cached connection state. */
  disconnect: () => void;
  /** Sign an XDR-encoded transaction and return the signed XDR. */
  signTransaction: (
    xdr: string,
    opts?: { networkPassphrase?: string; accountToSign?: string },
  ) => Promise<string | null>;
}

export type UseFreighterReturn = FreighterState & FreighterActions;

const INITIAL_STATE: FreighterState = {
  isInstalled: false,
  isConnected: false,
  publicKey: null,
  network: null,
  networkPassphrase: null,
  loading: true,
  error: null,
};

/**
 * React hook for Stellar Freighter wallet connectivity.
 *
 * Usage:
 *   const { isInstalled, isConnected, publicKey, connect, disconnect } = useFreighter();
 *
 * - On mount, checks whether Freighter is installed and already connected.
 * - `connect()` calls `requestAccess()` which opens the Freighter popup.
 * - `disconnect()` clears local state (Freighter has no revoke API).
 * - `signTransaction()` delegates to Freighter's signing flow.
 *
 * To unit-test, mock `@stellar/freighter-api` using vitest's `vi.mock()`.
 */
export function useFreighter(): UseFreighterReturn {
  const [state, setState] = useState<FreighterState>(INITIAL_STATE);
  const [api, setApi] = useState<FreighterModule | null>(null);

  // Load the Freighter API and check initial connection status.
  useEffect(() => {
    let cancelled = false;

    async function init() {
      const freighter = await loadFreighterApi();
      if (cancelled) return;

      if (!freighter) {
        setState((s) => ({ ...s, isInstalled: false, loading: false }));
        return;
      }

      setApi(freighter);

      try {
        const { isConnected } = await freighter.isConnected();
        if (cancelled) return;

        if (!isConnected) {
          setState((s) => ({ ...s, isInstalled: true, isConnected: false, loading: false }));
          return;
        }

        // Already connected — hydrate public key and network.
        const [publicKey, networkInfo] = await Promise.all([
          freighter.getPublicKey(),
          freighter.getNetwork(),
        ]);
        if (cancelled) return;

        setState((s) => ({
          ...s,
          isInstalled: true,
          isConnected: true,
          publicKey,
          network: networkInfo.network,
          networkPassphrase: networkInfo.networkPassphrase,
          loading: false,
        }));
      } catch (err) {
        if (cancelled) return;
        setState((s) => ({
          ...s,
          isInstalled: true,
          loading: false,
          error: err instanceof Error ? err.message : String(err),
        }));
      }
    }

    init();
    return () => {
      cancelled = true;
    };
  }, []);

  const connect = useCallback(async () => {
    if (!api) {
      setState((s) => ({
        ...s,
        error: 'Freighter is not installed. Please install the Freighter browser extension.',
      }));
      return;
    }

    setState((s) => ({ ...s, loading: true, error: null }));
    try {
      const result = await api.requestAccess();

      if ('error' in result) {
        setState((s) => ({ ...s, loading: false, error: result.error }));
        return;
      }

      const networkInfo = await api.getNetwork();
      setState((s) => ({
        ...s,
        isConnected: true,
        publicKey: result.address,
        network: networkInfo.network,
        networkPassphrase: networkInfo.networkPassphrase,
        loading: false,
        error: null,
      }));
    } catch (err) {
      setState((s) => ({
        ...s,
        loading: false,
        error: err instanceof Error ? err.message : String(err),
      }));
    }
  }, [api]);

  const disconnect = useCallback(() => {
    setState((s) => ({
      ...s,
      isConnected: false,
      publicKey: null,
      network: null,
      networkPassphrase: null,
      error: null,
    }));
  }, []);

  const signTransaction = useCallback(
    async (
      xdr: string,
      opts?: { networkPassphrase?: string; accountToSign?: string },
    ): Promise<string | null> => {
      if (!api) {
        setState((s) => ({ ...s, error: 'Freighter is not installed.' }));
        return null;
      }

      setState((s) => ({ ...s, loading: true, error: null }));
      try {
        const result = await api.signTransaction(xdr, opts);

        if ('error' in result) {
          setState((s) => ({ ...s, loading: false, error: result.error }));
          return null;
        }

        setState((s) => ({ ...s, loading: false }));
        return result.signedTxXdr;
      } catch (err) {
        setState((s) => ({
          ...s,
          loading: false,
          error: err instanceof Error ? err.message : String(err),
        }));
        return null;
      }
    },
    [api],
  );

  return { ...state, connect, disconnect, signTransaction };
}

/**
 * Returns true when the connected Stellar network passphrase matches the
 * expected network, so the UI can warn the user if they are on the wrong network.
 */
export function isExpectedStellarNetwork(
  connected: string | null,
  expected: StellarNetworkName,
): boolean {
  if (!connected) return false;
  return connected === STELLAR_NETWORKS[expected];
}
