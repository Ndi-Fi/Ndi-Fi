import { getDefaultConfig } from '@rainbow-me/rainbowkit';
import { mainnet, sepolia, polygon, amoy, optimism, optimismSepolia } from 'wagmi/chains';
import { injected, walletConnect, coinbaseWallet, metaMask } from 'wagmi/connectors';
import { createConfig, http } from 'wagmi';
import { clientConfig } from './client-config';

const STORAGE_KEY = 'wallet.lastConnectorId';

/**
 * Supported mainnet chains.
 */
export const MAINNET_CHAINS = [mainnet, polygon, optimism];

/**
 * Supported testnet chains.
 */
export const TESTNET_CHAINS = [sepolia, amoy, optimismSepolia];

/**
 * All chains supported by the wallet configuration.
 */
export const SUPPORTED_CHAINS = [...MAINNET_CHAINS, ...TESTNET_CHAINS];

/**
 * Resolve the active chain set from client-config.
 * Falls back to mainnet chains when no environment is configured.
 */
export function getActiveChains() {
  const env =
    (clientConfig && (clientConfig.network || clientConfig.environment || clientConfig.chainEnv)) ||
    'mainnet';

  const normalized = String(env).toLowerCase();
  if (normalized === 'testnet' || normalized === 'sepolia' || normalized === 'development') {
    return TESTNET_CHAINS;
  }
  return MAINNET_CHAINS;
}

/**
 * Resolve the default chain id from client-config, falling back to the first active chain.
 */
export function getDefaultChain() {
  const chains = getActiveChains();
  const configuredId =
    clientConfig && (clientConfig.chainId || clientConfig.defaultChainId || clientConfig.chain?.id);

  if (configuredId) {
    const match = chains.find((chain) => chain.id === Number(configuredId));
    if (match) return match;
  }
  return chains[0];
}

/**
 * Build the wagmi connector list.
 */
export function getConnectors() {
  const projectId =
    (clientConfig && (clientConfig.walletConnectProjectId || clientConfig.projectId)) || '';

  const connectors = [injected({ shimDisconnect: true }), metaMask(), coinbaseWallet({ appName: 'App' })];

  if (projectId) {
    connectors.push(
      walletConnect({
        projectId,
        showQrModal: true,
      })
    );
  }

  return connectors;
}

/**
 * Create the wagmi config used by RainbowKit.
 */
export function createWalletConfig() {
  const chains = getActiveChains();
  const defaultChain = getDefaultChain();
  const projectId =
    (clientConfig && (clientConfig.walletConnectProjectId || clientConfig.projectId)) || '';

  const transports = chains.reduce((acc, chain) => {
    acc[chain.id] = http();
    return acc;
  }, {});

  return getDefaultConfig({
    appName: (clientConfig && clientConfig.appName) || 'App',
    projectId,
    chains,
    transports,
    ssr: false,
    initialChain: defaultChain,
  });
}

/**
 * Fallback wagmi config factory (used when RainbowKit config is not desired).
 */
export function createWagmiConfig() {
  const chains = getActiveChains();
  const transports = chains.reduce((acc, chain) => {
    acc[chain.id] = http();
    return acc;
  }, {});

  return createConfig({
    chains,
    connectors: getConnectors(),
    transports,
  });
}

/**
 * Persist the last-used connector id in localStorage.
 */
export function persistConnectorId(connectorId) {
  if (!connectorId || typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(STORAGE_KEY, String(connectorId));
  } catch (err) {
    // Ignore storage failures (private mode, quota, etc.)
  }
}

/**
 * Read the persisted connector id from localStorage.
 */
export function getPersistedConnectorId() {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage.getItem(STORAGE_KEY);
  } catch (err) {
    return null;
  }
}

/**
 * Clear the persisted connector id.
 */
export function clearPersistedConnectorId() {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(STORAGE_KEY);
  } catch (err) {
    // Ignore storage failures
  }
}

/**
 * Restore the previously used connector from the available connector list.
 * Returns the matching connector or null.
 */
export function restoreConnector(connectors = []) {
  const persistedId = getPersistedConnectorId();
  if (!persistedId || !Array.isArray(connectors) || connectors.length === 0) {
    return null;
  }
  return (
    connectors.find((connector) => connector.id === persistedId) ||
    connectors.find((connector) => connector.uid === persistedId) ||
    null
  );
}

/**
 * Determine whether a chain id is supported by the active configuration.
 */
export function isSupportedChain(chainId) {
  if (chainId === undefined || chainId === null) return false;
  const chains = getActiveChains();
  return chains.some((chain) => chain.id === Number(chainId));
}

/**
 * Build the chain-guard state for the current chain.
 * Returns an object describing whether the network is unsupported and the
 * prompt state used to ask the user to switch.
 */
export function getChainGuardState(chainId) {
  const chains = getActiveChains();
  const supported = isSupportedChain(chainId);
  const targetChain = getDefaultChain();

  return {
    chainId: chainId === undefined || chainId === null ? null : Number(chainId),
    supported,
    unsupported: !supported,
    shouldPromptSwitch: !supported,
    targetChainId: targetChain.id,
    targetChain,
    supportedChainIds: chains.map((chain) => chain.id),
    message: supported
      ? null
      : `Unsupported network. Please switch to ${targetChain.name}.`,
  };
}

/**
 * Request a network switch to the target chain (defaults to the configured default chain).
 * Returns true when the switch succeeded, false otherwise.
 */
export async function requestNetworkSwitch(walletClient, targetChainId) {
  const chains = getActiveChains();
  const targetId = targetChainId ?? getDefaultChain().id;
  const targetChain = chains.find((chain) => chain.id === Number(targetId));

  if (!targetChain) {
    return false;
  }

  if (!walletClient || typeof walletClient.switchChain !== 'function') {
    return false;
  }

  try {
    await walletClient.switchChain({ id: targetChain.id });
    return true;
  } catch (err) {
    // Some wallets require adding the chain first.
    if (typeof walletClient.addChain === 'function') {
      try {
        await walletClient.addChain({ chain: targetChain });
        await walletClient.switchChain({ id: targetChain.id });
        return true;
      } catch (addErr) {
        return false;
      }
    }
    return false;
  }
}

/**
 * Default wallet config instance.
 */
export const walletConfig = createWalletConfig();

export default walletConfig;