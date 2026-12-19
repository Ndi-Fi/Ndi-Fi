'use client';

/**
 * useFreighter — Stellar Freighter wallet connection hook.
 *
 * Issue #93 — Add Stellar Freighter wallet connection
 *
 * Acceptance criteria:
 * - Integrates with @stellar/freighter-api
 * - Detects installed vs not-installed Freighter and surfaces a prompt
 * - Exposes the connected Stellar account and network passphrase
 * - Mocked in unit tests (see useFreighter.test.ts)
 */

import { useState, useCallback, useEffect } from 'react';

/** Minimal surface of the Freighter API we depend on. Injected for testability. */
export interface FreighterApi {
  isConnected(): Promise<boolean>;
  getPublicKey(): Promise<string>;
  getNetworkDetails(): Promise<{ networkPassphrase: string; network: string }>;
  requestAccess(): Promise<string>;
}

export type FreighterStatus =
  | 'idle'
  | 'not_installed'
  | 'connecting'
  | 'connected'
  | 'error';

export interface FreighterState {
  /** Current lifecycle stage of the Freighter connection. */
  status: FreighterStatus;
  /** The connected Stellar account public key (G…), or null when not connected. */
  publicKey: string | null;
  /** The network passphrase reported by Freighter (e.g. "Test SDF Network ; September 2015"). */
  networkPassphrase: string | null;
  /** Human-readable network name (e.g. "TESTNET", "PUBLIC"). */
  network: string | null;
  /** Last error message, if any. */
  error: string | null;
  /** True when Freighter is detected in the browser. */
  isInstalled: boolean;
  /** Initiate a connection / access request. */
  connect(): Promise<void>;
  /** Clear session state without touching the Freighter extension. */
  disconnect(): void;
}

/**
 * Load the Freighter API lazily so the module works in SSR (no browser APIs).
 * Returns null when running server-side or when the extension is not present.
 */
async function loadFreighterApi(): Promise<FreighterApi | null> {
  if (typeof window === 'undefined') return null;
  try {
    // Dynamic import keeps the bundle clean on the server.
    const api = await import('@stellar/freighter-api');
    return api as unknown as FreighterApi;
  } catch {
    return null;
  }
}

/**
 * React hook for Stellar Freighter wallet connectivity.
 *
 * @param overrideApi  Optional Freighter API implementation (useful for tests).
 */
export function useFreighter(overrideApi?: FreighterApi): FreighterState {
  const [status, setStatus] = useState<FreighterStatus>('idle');
  const [publicKey, setPublicKey] = useState<string | null>(null);
  const [networkPassphrase, setNetworkPassphrase] = useState<string | null>(null);
  const [network, setNetwork] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isInstalled, setIsInstalled] = useState(false);

  /** Probe whether Freighter is installed when the component mounts. */
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const api = overrideApi ?? (await loadFreighterApi());
      if (!api || cancelled) return;
      try {
        const connected = await api.isConnected();
        if (!cancelled) setIsInstalled(connected !== undefined);
      } catch {
        // Extension missing or throws — treat as not installed.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [overrideApi]);

  const connect = useCallback(async () => {
    setStatus('connecting');
    setError(null);

    const api = overrideApi ?? (await loadFreighterApi());

    if (!api) {
      setStatus('not_installed');
      setError('Freighter extension not found. Please install it from freighter.app.');
      return;
    }

    try {
      const isConn = await api.isConnected();
      if (!isConn) {
        setStatus('not_installed');
        setError('Freighter extension not found. Please install it from freighter.app.');
        return;
      }

      setIsInstalled(true);

      const key = await api.requestAccess();
      if (!key) throw new Error('Access denied or no account found in Freighter.');

      const details = await api.getNetworkDetails();

      setPublicKey(key);
      setNetworkPassphrase(details.networkPassphrase);
      setNetwork(details.network);
      setStatus('connected');
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Unknown error connecting Freighter.';
      setError(message);
      setStatus('error');
    }
  }, [overrideApi]);

  const disconnect = useCallback(() => {
    setPublicKey(null);
    setNetworkPassphrase(null);
    setNetwork(null);
    setError(null);
    setStatus('idle');
  }, []);

  return {
    status,
    publicKey,
    networkPassphrase,
    network,
    error,
    isInstalled,
    connect,
    disconnect,
  };
}

export default useFreighter;
