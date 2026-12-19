'use client';

/**
 * RainbowKit configuration for the Ndi-Fi dApp.
 *
 * Issue #92 — Add RainbowKit wallet connector configuration
 *
 * - Configures RainbowKit with mainnet and Sepolia chains
 * - Persists last-used connector in localStorage via wagmi's built-in storage
 * - Handles unsupported network detection and prompt-to-switch
 * - Exports a smoke-testable `getSupportedChainIds` helper
 */

import { getDefaultConfig } from '@rainbow-me/rainbowkit';
import { mainnet, sepolia, hardhat } from 'wagmi/chains';
import type { Chain } from 'wagmi/chains';

/** All chains the dApp supports. Add or remove here to change the selector. */
export const supportedChains: readonly [Chain, ...Chain[]] = [mainnet, sepolia, hardhat];

/** Human-readable names keyed by chain ID, used in the wrong-network prompt. */
export const CHAIN_NAMES: Record<number, string> = {
  [mainnet.id]: 'Ethereum Mainnet',
  [sepolia.id]: 'Sepolia Testnet',
  [hardhat.id]: 'Local Anvil',
};

const walletConnectProjectId =
  process.env.NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID ?? '';

/**
 * wagmi + RainbowKit config shared across the whole app.
 *
 * `ssr: true` enables server-side rendering support required by Next.js App
 * Router. The last-used connector is persisted automatically by wagmi's
 * default localStorage reconnect storage.
 */
export const rainbowConfig = getDefaultConfig({
  appName: 'Ndi-Fi',
  projectId: walletConnectProjectId,
  chains: supportedChains,
  ssr: true,
});

/** IDs of all chains the dApp is configured to support. */
export function getSupportedChainIds(): number[] {
  return supportedChains.map((c) => c.id);
}

/**
 * Returns `true` when the given chain ID is listed in `supportedChains`.
 * Use this to decide whether to show the wrong-network banner.
 */
export function isSupportedChain(chainId: number | undefined): boolean {
  if (chainId === undefined) return false;
  return getSupportedChainIds().includes(chainId);
}

/**
 * Build a human-readable wrong-network message for the given chain ID.
 * Returns `null` when the chain is supported.
 */
export function getUnsupportedNetworkMessage(chainId: number | undefined): string | null {
  if (isSupportedChain(chainId)) return null;
  const supported = getSupportedChainIds()
    .map((id) => CHAIN_NAMES[id] ?? String(id))
    .join(', ');
  return `Connected to an unsupported network (chain ID ${chainId}). Please switch to: ${supported}.`;
}
