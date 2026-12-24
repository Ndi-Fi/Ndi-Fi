'use client';

import {
  RainbowKitProvider,
  connectorsForWallets,
  darkTheme,
  lightTheme,
  type Theme,
} from '@rainbow-me/rainbowkit';
import {
  metaMaskWallet,
  walletConnectWallet,
  coinbaseWallet,
  rainbowWallet,
  injectedWallet,
} from '@rainbow-me/rainbowkit/wallets';
import { createConfig, http, WagmiProvider } from 'wagmi';
import { mainnet, sepolia, hardhat } from 'wagmi/chains';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ReactNode, useState } from 'react';

/** Chains supported by the NdiFi dApp. */
export const SUPPORTED_CHAINS = [mainnet, sepolia, hardhat] as const;

export type SupportedChain = (typeof SUPPORTED_CHAINS)[number];

const UNSUPPORTED_CHAIN_IDS = new Set<number>();
SUPPORTED_CHAINS.forEach((c) => UNSUPPORTED_CHAIN_IDS.delete(c.id));

/** RPC transports, overridable via environment variables. */
const transports = {
  [mainnet.id]: http(process.env.NEXT_PUBLIC_MAINNET_RPC_URL ?? 'https://eth.llamarpc.com'),
  [sepolia.id]: http(process.env.NEXT_PUBLIC_SEPOLIA_RPC_URL ?? 'https://rpc.sepolia.org'),
  [hardhat.id]: http(process.env.NEXT_PUBLIC_ANVIL_RPC_URL ?? 'http://127.0.0.1:8545'),
};

/**
 * WalletConnect project ID. Get one at https://cloud.walletconnect.com
 * Falls back to a placeholder so the app renders in dev without the env var.
 */
const WALLETCONNECT_PROJECT_ID =
  process.env.NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID ?? 'dev-placeholder-project-id';

const connectors = connectorsForWallets(
  [
    {
      groupName: 'Recommended',
      wallets: [metaMaskWallet, rainbowWallet, coinbaseWallet],
    },
    {
      groupName: 'Other',
      wallets: [walletConnectWallet, injectedWallet],
    },
  ],
  { appName: 'NdiFi', projectId: WALLETCONNECT_PROJECT_ID },
);

/** Shared wagmi config with RainbowKit connectors. */
export const rainbowKitWagmiConfig = createConfig({
  chains: SUPPORTED_CHAINS,
  connectors,
  transports,
  ssr: true,
});

/** Persist the last-used connector so users reconnect automatically. */
const LAST_CONNECTOR_KEY = 'ndi-fi:last-connector';

export function persistLastConnector(connectorId: string): void {
  if (typeof localStorage !== 'undefined') {
    localStorage.setItem(LAST_CONNECTOR_KEY, connectorId);
  }
}

export function getLastConnector(): string | null {
  if (typeof localStorage !== 'undefined') {
    return localStorage.getItem(LAST_CONNECTOR_KEY);
  }
  return null;
}

export function clearLastConnector(): void {
  if (typeof localStorage !== 'undefined') {
    localStorage.removeItem(LAST_CONNECTOR_KEY);
  }
}

/** Returns true when the given chain ID is not in SUPPORTED_CHAINS. */
export function isUnsupportedChain(chainId: number | undefined): boolean {
  if (chainId == null) return false;
  return !SUPPORTED_CHAINS.some((c) => c.id === chainId);
}

function createQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: { staleTime: 30_000, refetchOnWindowFocus: false, retry: 1 },
    },
  });
}

export interface RainbowKitProvidersProps {
  children: ReactNode;
  theme?: Theme;
  queryClient?: QueryClient;
}

/**
 * App-level provider that combines WagmiProvider, QueryClientProvider and
 * RainbowKitProvider. Mount this once in app/layout.tsx.
 *
 * Usage:
 *   <RainbowKitProviders>{children}</RainbowKitProviders>
 *
 * The darkTheme preset is used by default; pass a custom theme prop to override.
 */
export function RainbowKitProviders({
  children,
  theme = darkTheme(),
  queryClient,
}: RainbowKitProvidersProps) {
  const [client] = useState(() => queryClient ?? createQueryClient());

  return (
    <WagmiProvider config={rainbowKitWagmiConfig}>
      <QueryClientProvider client={client}>
        <RainbowKitProvider theme={theme} chains={SUPPORTED_CHAINS}>
          {children}
        </RainbowKitProvider>
      </QueryClientProvider>
    </WagmiProvider>
  );
}

export { darkTheme, lightTheme };
export default RainbowKitProviders;
