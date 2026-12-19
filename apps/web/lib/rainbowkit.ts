'use client';

/**
 * RainbowKit wallet connector configuration for the Ndi-Fi dApp.
 *
 * Issue #92 — Add RainbowKit wallet connector configuration
 *
 * - Configures RainbowKit with mainnet/testnet (Sepolia) chains.
 * - Persists the last-used connector in localStorage via wagmi's built-in
 *   storage layer (key: "wagmi.recentConnectorId").
 * - Exposes a helper that detects and handles unsupported networks and
 *   prompts the user to switch.
 */

import { mainnet, sepolia, hardhat } from 'wagmi/chains';
import { createConfig, http } from 'wagmi';
import {
  connectorsForWallets,
  getDefaultConfig,
  RainbowKitProvider,
} from '@rainbow-me/rainbowkit';
import {
  metaMaskWallet,
  walletConnectWallet,
  coinbaseWallet,
  rainbowWallet,
} from '@rainbow-me/rainbowkit/wallets';

// ── Supported chains ────────────────────────────────────────────────────────

export const SUPPORTED_CHAINS = [mainnet, sepolia, hardhat] as const;

export type SupportedChain = (typeof SUPPORTED_CHAINS)[number];

export const SUPPORTED_CHAIN_IDS: readonly number[] = SUPPORTED_CHAINS.map((c) => c.id);

// ── RPC URLs ─────────────────────────────────────────────────────────────────

export const rpcUrls = {
  [mainnet.id]: process.env.NEXT_PUBLIC_MAINNET_RPC_URL ?? 'https://eth.llamarpc.com',
  [sepolia.id]: process.env.NEXT_PUBLIC_SEPOLIA_RPC_URL ?? 'https://rpc.sepolia.org',
  [hardhat.id]: process.env.NEXT_PUBLIC_ANVIL_RPC_URL ?? 'http://127.0.0.1:8545',
} as const;

// ── WalletConnect project ID ─────────────────────────────────────────────────

const walletConnectProjectId =
  process.env.NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID ?? 'ndi-fi-dev';

// ── RainbowKit wagmi config ──────────────────────────────────────────────────

/**
 * Wagmi config built through RainbowKit's `getDefaultConfig` so that
 * RainbowKit can inject its connectors and manage connector metadata.
 *
 * The last-used connector is persisted automatically in localStorage under
 * the key `wagmi.recentConnectorId` by wagmi's default storage layer.
 */
export const rainbowKitConfig = getDefaultConfig({
  appName: 'Ndi-Fi',
  projectId: walletConnectProjectId,
  chains: SUPPORTED_CHAINS,
  transports: {
    [mainnet.id]: http(rpcUrls[mainnet.id]),
    [sepolia.id]: http(rpcUrls[sepolia.id]),
    [hardhat.id]: http(rpcUrls[hardhat.id]),
  },
  ssr: true,
});

// ── Network support utilities ────────────────────────────────────────────────

/**
 * Check whether the given chain ID is one of the supported networks.
 */
export function isSupportedChain(chainId: number | undefined): boolean {
  if (chainId === undefined) return false;
  return (SUPPORTED_CHAIN_IDS as number[]).includes(chainId);
}

export interface UnsupportedNetworkInfo {
  /** The chain ID the wallet is currently on. */
  currentChainId: number;
  /** Human-readable names of the supported networks. */
  supportedNetworkNames: string[];
  /** Whether the user is on an unsupported chain. */
  isUnsupported: true;
}

/**
 * Build an informational object for displaying an "unsupported network" prompt.
 * Returns `null` when the chain is supported.
 */
export function getUnsupportedNetworkInfo(
  chainId: number | undefined,
): UnsupportedNetworkInfo | null {
  if (isSupportedChain(chainId)) return null;

  return {
    currentChainId: chainId ?? 0,
    supportedNetworkNames: SUPPORTED_CHAINS.filter((c) => c.id !== hardhat.id).map((c) => c.name),
    isUnsupported: true,
  };
}

// ── localStorage connector persistence key ───────────────────────────────────

/**
 * The localStorage key wagmi uses to persist the most recently connected
 * connector so the dApp can reconnect on the next page load without asking
 * the user again.
 *
 * Exported for use in tests and for the account-change smoke test helper.
 */
export const RECENT_CONNECTOR_STORAGE_KEY = 'wagmi.recentConnectorId';

/**
 * Read the last-used connector ID from localStorage, or `null` when nothing
 * has been persisted yet.  Safe to call during SSR (returns `null`).
 */
export function getPersistedConnectorId(): string | null {
  if (typeof globalThis.localStorage === 'undefined') return null;
  return globalThis.localStorage.getItem(RECENT_CONNECTOR_STORAGE_KEY);
}

// Re-export RainbowKitProvider for convenience in app/layout.tsx.
export { RainbowKitProvider };
