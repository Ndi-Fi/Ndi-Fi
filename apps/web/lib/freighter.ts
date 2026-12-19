'use client';

/**
 * Stellar Freighter wallet connection hook for the Ndi-Fi dApp.
 *
 * Issue #93 — Add Stellar Freighter wallet connection
 *
 * - Integrates @stellar/freighter-api for Stellar interactions.
 * - Detects whether Freighter is installed; exposes a prompt-to-install flag.
 * - Exposes the connected Stellar account (public key) and active network.
 * - Provides a pure hook factory so unit tests can inject a mocked client.
 */

// ── Freighter client interface ───────────────────────────────────────────────

/**
 * Minimal surface of the Freighter browser extension API that this module
 * uses. Keeping it as an interface lets tests inject a mock without depending
 * on the real @stellar/freighter-api package.
 */
export interface FreighterClient {
  /** Returns true when the Freighter extension is installed. */
  isConnected(): Promise<boolean>;
  /** Returns the user's public key after they approve access. */
  getPublicKey(): Promise<string>;
  /** Returns the network the wallet is currently set to, e.g. "MAINNET". */
  getNetwork(): Promise<string>;
  /** Returns the network passphrase, e.g. the Stellar mainnet passphrase. */
  getNetworkDetails(): Promise<{ networkPassphrase: string; network: string }>;
}

// ── Hook state ───────────────────────────────────────────────────────────────

export type FreighterStatus =
  | 'idle'
  | 'checking'
  | 'not_installed'
  | 'connecting'
  | 'connected'
  | 'error';

export interface FreighterState {
  /** Current lifecycle status. */
  status: FreighterStatus;
  /** True when Freighter is installed in the browser. */
  isInstalled: boolean;
  /** True while an async operation is in flight. */
  isLoading: boolean;
  /** True once the user has approved the connection. */
  isConnected: boolean;
  /** The user's Stellar public key, or null when not connected. */
  publicKey: string | null;
  /** The network name reported by Freighter, e.g. "MAINNET" or "TESTNET". */
  network: string | null;
  /** The last error message, or null. */
  error: string | null;
}

// ── Default real Freighter client loader ──────────────────────────────────────

/**
 * Lazily load the real @stellar/freighter-api package at runtime.  We import
 * dynamically so that server-side rendering does not fail when the package is
 * absent, and so tests can skip it entirely by passing a mock client.
 */
async function loadRealFreighterClient(): Promise<FreighterClient | null> {
  if (typeof window === 'undefined') return null;
  try {
    // @stellar/freighter-api is an optional peer dependency.
    const mod = await import('@stellar/freighter-api');
    return {
      isConnected: mod.isConnected,
      getPublicKey: mod.getPublicKey,
      getNetwork: mod.getNetwork,
      getNetworkDetails: mod.getNetworkDetails,
    };
  } catch {
    // Package not installed in this environment.
    return null;
  }
}

// ── Core connection logic (framework-agnostic) ───────────────────────────────

/**
 * Check whether Freighter is installed by calling `isConnected()`.
 * Returns `false` when the client cannot be loaded (SSR, extension absent).
 */
export async function checkFreighterInstalled(
  client: FreighterClient | null,
): Promise<boolean> {
  if (!client) return false;
  try {
    return await client.isConnected();
  } catch {
    return false;
  }
}

/**
 * Request access to the user's Stellar account via Freighter.
 * Returns `{ publicKey, network }` on success, or throws with a descriptive
 * message so callers can surface the error in the UI.
 */
export async function connectFreighter(
  client: FreighterClient,
): Promise<{ publicKey: string; network: string }> {
  const publicKey = await client.getPublicKey();
  if (!publicKey) {
    throw new Error('Freighter did not return a public key. The user may have rejected the request.');
  }
  const network = await client.getNetwork();
  return { publicKey, network };
}

// ── Hook factory ─────────────────────────────────────────────────────────────

/**
 * Create a `useFreighter`-compatible hook backed by the provided client.
 * Pass a real client for production use or a mock for tests.
 *
 * @example (React usage — simplified)
 * ```tsx
 * import { useFreighterHook } from './freighter';
 *
 * // In a React component:
 * const { isInstalled, publicKey, connect } = useFreighterHook();
 * ```
 *
 * This factory returns a plain async object so it can be exercised in pure
 * Node / Vitest environments without needing React hooks.
 */
export function createFreighterController(client: FreighterClient | null): {
  /**
   * Check whether Freighter is installed. Must be called before `connect`.
   * Returns the updated `FreighterState`.
   */
  initialize(): Promise<FreighterState>;
  /**
   * Connect to Freighter and retrieve the user's public key and network.
   * Returns the updated `FreighterState`.
   */
  connect(): Promise<FreighterState>;
} {
  let state: FreighterState = {
    status: 'idle',
    isInstalled: false,
    isLoading: false,
    isConnected: false,
    publicKey: null,
    network: null,
    error: null,
  };

  async function initialize(): Promise<FreighterState> {
    state = { ...state, status: 'checking', isLoading: true, error: null };
    const installed = await checkFreighterInstalled(client);
    state = {
      ...state,
      status: installed ? 'idle' : 'not_installed',
      isInstalled: installed,
      isLoading: false,
    };
    return { ...state };
  }

  async function connect(): Promise<FreighterState> {
    if (!client) {
      state = {
        ...state,
        status: 'not_installed',
        isInstalled: false,
        error: 'Freighter is not installed. Please install the browser extension.',
      };
      return { ...state };
    }

    state = { ...state, status: 'connecting', isLoading: true, error: null };
    try {
      const { publicKey, network } = await connectFreighter(client);
      state = {
        ...state,
        status: 'connected',
        isInstalled: true,
        isLoading: false,
        isConnected: true,
        publicKey,
        network,
        error: null,
      };
    } catch (err) {
      state = {
        ...state,
        status: 'error',
        isLoading: false,
        isConnected: false,
        error: err instanceof Error ? err.message : String(err),
      };
    }
    return { ...state };
  }

  return { initialize, connect };
}

// ── Default export (real client) ─────────────────────────────────────────────

/**
 * Create a FreighterController backed by the real @stellar/freighter-api.
 * Returns a promise because the real client is loaded lazily.
 */
export async function createDefaultFreighterController(): Promise<
  ReturnType<typeof createFreighterController>
> {
  const client = await loadRealFreighterClient();
  return createFreighterController(client);
}
