import { useCallback, useEffect, useRef, useState } from 'react';
import {
  isConnected as freighterIsConnected,
  getAddress as freighterGetAddress,
  getNetwork as freighterGetNetwork,
  requestAccess as freighterRequestAccess,
  setAllowed as freighterSetAllowed,
} from '@stellar/freighter-api';
import { STELLAR_CONFIG } from '../client-config';

const DEFAULT_NETWORK = STELLAR_CONFIG?.network || 'TESTNET';
const DEFAULT_NETWORK_PASSPHRASE =
  STELLAR_CONFIG?.networkPassphrase ||
  (DEFAULT_NETWORK === 'PUBLIC'
    ? 'Public Global Stellar Network ; September 2015'
    : 'Test SDF Network ; September 2015');

/**
 * Normalize the various response shapes returned by @stellar/freighter-api
 * across versions (boolean | { isConnected } | { error }).
 */
function normalizeResult(result) {
  if (result == null) {
    return { ok: false, value: undefined, error: 'No response from Freighter' };
  }
  if (typeof result === 'boolean') {
    return { ok: result, value: result, error: result ? null : 'Freighter unavailable' };
  }
  if (typeof result === 'string') {
    return { ok: true, value: result, error: null };
  }
  if (typeof result === 'object') {
    if (result.error) {
      return { ok: false, value: undefined, error: result.error };
    }
    if ('isConnected' in result) {
      return {
        ok: Boolean(result.isConnected),
        value: result.isConnected,
        error: result.isConnected ? null : 'Freighter unavailable',
      };
    }
    if ('address' in result) {
      return { ok: Boolean(result.address), value: result.address, error: null };
    }
    if ('network' in result) {
      return { ok: Boolean(result.network), value: result.network, error: null };
    }
    return { ok: true, value: result, error: null };
  }
  return { ok: true, value: result, error: null };
}

function isUserRejection(error) {
  const message = typeof error === 'string' ? error : error?.message || '';
  return /reject|denied|cancel|declined|user declined/i.test(message);
}

function isNetworkMismatch(network) {
  if (!network) return false;
  return String(network).toUpperCase() !== String(DEFAULT_NETWORK).toUpperCase();
}

/**
 * Hook for connecting to the Freighter Stellar wallet.
 *
 * Exposes:
 *  - isInstalled: whether Freighter is available in the browser
 *  - isConnected: whether a Stellar account is currently connected
 *  - account / address: the connected Stellar public key
 *  - network: the network reported by Freighter
 *  - networkMismatch: true when Freighter's network differs from client-config
 *  - error: last error message (e.g. user rejection)
 *  - showInstallPrompt: true when Freighter is not installed
 *  - connect / disconnect / dismissInstallPrompt
 */
export function useFreighter() {
  const [isInstalled, setIsInstalled] = useState(false);
  const [isConnected, setIsConnected] = useState(false);
  const [account, setAccount] = useState(null);
  const [network, setNetwork] = useState(null);
  const [error, setError] = useState(null);
  const [isConnecting, setIsConnecting] = useState(false);
  const [showInstallPrompt, setShowInstallPrompt] = useState(false);

  const mountedRef = useRef(true);
  const listenersRef = useRef([]);

  const safeSet = useCallback((setter, value) => {
    if (mountedRef.current) setter(value);
  }, []);

  const refreshAccount = useCallback(async () => {
    try {
      const addressResult = normalizeResult(await freighterGetAddress());
      if (addressResult.ok && addressResult.value) {
        safeSet(setAccount, addressResult.value);
        safeSet(isConnected, true);
        return addressResult.value;
      }
      safeSet(setAccount, null);
      safeSet(isConnected, false);
      return null;
    } catch (err) {
      safeSet(setAccount, null);
      safeSet(isConnected, false);
      return null;
    }
  }, [safeSet]);

  const refreshNetwork = useCallback(async () => {
    try {
      const networkResult = normalizeResult(await freighterGetNetwork());
      if (networkResult.ok && networkResult.value) {
        safeSet(setNetwork, networkResult.value);
        return networkResult.value;
      }
      return null;
    } catch (err) {
      return null;
    }
  }, [safeSet]);

  const detectInstallation = useCallback(async () => {
    try {
      const result = normalizeResult(await freighterIsConnected());
      const installed = Boolean(result.ok);
      safeSet(setIsInstalled, installed);
      safeSet(setShowInstallPrompt, !installed);
      return installed;
    } catch (err) {
      safeSet(setIsInstalled, false);
      safeSet(setShowInstallPrompt, true);
      return false;
    }
  }, [safeSet]);

  const connect = useCallback(async () => {
    safeSet(setError, null);
    setIsConnecting(true);
    try {
      const installed = await detectInstallation();
      if (!installed) {
        safeSet(setShowInstallPrompt, true);
        safeSet(setError, 'Freighter wallet is not installed');
        return null;
      }

      // Request access (prompts the user to approve the connection).
      const accessResult = normalizeResult(await freighterRequestAccess());
      if (!accessResult.ok) {
        const message = accessResult.error || 'Failed to connect to Freighter';
        if (isUserRejection(message)) {
          safeSet(setError, 'Connection request was rejected');
        } else {
          safeSet(setError, message);
        }
        safeSet(setIsConnected, false);
        safeSet(setAccount, null);
        return null;
      }

      // Fallback: ensure the site is allowed and fetch the address.
      try {
        await freighterSetAllowed();
      } catch (err) {
        // setAllowed may not be supported in all versions; ignore.
      }

      const address = await refreshAccount();
      const currentNetwork = await refreshNetwork();

      if (!address) {
        safeSet(setError, 'No Stellar account available');
        return null;
      }

      if (isNetworkMismatch(currentNetwork)) {
        safeSet(
          setError,
          `Network mismatch: Freighter is on ${currentNetwork}, expected ${DEFAULT_NETWORK}`
        );
      }

      return address;
    } catch (err) {
      const message = err?.message || 'Failed to connect to Freighter';
      safeSet(
        setError,
        isUserRejection(message) ? 'Connection request was rejected' : message
      );
      safeSet(setIsConnected, false);
      safeSet(setAccount, null);
      return null;
    } finally {
      if (mountedRef.current) setIsConnecting(false);
    }
  }, [detectInstallation, refreshAccount, refreshNetwork, safeSet]);

  const disconnect = useCallback(() => {
    safeSet(setAccount, null);
    safeSet(setIsConnected, false);
    safeSet(setError, null);
  }, [safeSet]);

  const dismissInstallPrompt = useCallback(() => {
    safeSet(setShowInstallPrompt, false);
  }, [safeSet]);

  // Initial detection and account/network hydration.
  useEffect(() => {
    mountedRef.current = true;

    (async () => {
      const installed = await detectInstallation();
      if (!installed) return;

      try {
        const connectedResult = normalizeResult(await freighterIsConnected());
        if (connectedResult.ok) {
          await refreshAccount();
          await refreshNetwork();
        }
      } catch (err) {
        // Ignore hydration errors; user can connect manually.
      }
    })();

    return () => {
      mountedRef.current = false;
    };
  }, [detectInstallation, refreshAccount, refreshNetwork]);

  // Subscribe to account/network changes when the API supports events.
  useEffect(() => {
    if (!isInstalled) return undefined;

    const handleAccountChange = (nextAddress) => {
      if (nextAddress) {
        safeSet(setAccount, nextAddress);
        safeSet(setIsConnected, true);
      } else {
        safeSet(setAccount, null);
        safeSet(setIsConnected, false);
      }
    };

    const handleNetworkChange = (nextNetwork) => {
      safeSet(setNetwork, nextNetwork);
      if (isNetworkMismatch(nextNetwork)) {
        safeSet(
          setError,
          `Network mismatch: Freighter is on ${nextNetwork}, expected ${DEFAULT_NETWORK}`
        );
      } else {
        safeSet(setError, null);
      }
    };

    const unsubscribers = [];

    try {
      if (typeof window !== 'undefined' && window.freighterApi?.onAccountChange) {
        const unsub = window.freighterApi.onAccountChange(handleAccountChange);
        if (typeof unsub === 'function') unsubscribers.push(unsub);
      }
      if (typeof window !== 'undefined' && window.freighterApi?.onNetworkChange) {
        const unsub = window.freighterApi.onNetworkChange(handleNetworkChange);
        if (typeof unsub === 'function') unsubscribers.push(unsub);
      }
      if (typeof window !== 'undefined' && window.freighterApi?.on) {
        const unsubAccount = window.freighterApi.on('accountChanged', handleAccountChange);
        if (typeof unsubAccount === 'function') unsubscribers.push(unsubAccount);
        const unsubNetwork = window.freighterApi.on('networkChanged', handleNetworkChange);
        if (typeof unsubNetwork === 'function') unsubscribers.push(unsubNetwork);
      }
    } catch (err) {
      // Event subscription is best-effort.
    }

    listenersRef.current = unsubscribers;

    return () => {
      unsubscribers.forEach((unsub) => {
        try {
          unsub();
        } catch (err) {
          // ignore
        }
      });
      listenersRef.current = [];
    };
  }, [isInstalled, safeSet]);

  return {
    isInstalled,
    isConnected,
    isConnecting,
    account,
    address: account,
    network,
    networkPassphrase: DEFAULT_NETWORK_PASSPHRASE,
    expectedNetwork: DEFAULT_NETWORK,
    networkMismatch: isNetworkMismatch(network),
    error,
    showInstallPrompt,
    connect,
    disconnect,
    dismissInstallPrompt,
    refreshAccount,
    refreshNetwork,
  };
}

export default useFreighter;