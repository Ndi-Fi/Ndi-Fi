/**
 * @typedef {object} NetworkConfig
 * @property {number} chainId
 * @property {string} rpcUrl
 * @property {string} explorerUrl
 * @property {Readonly<{ ndiPoint: string, ndiFiVault: string, ndiFiLending: string, ndiStaking: string, uniswapV3PositionManager: string }>} addresses
 */

/**
 * @typedef {object} WagmiChainConfig
 * @property {number} id
 * @property {string} name
 * @property {string} rpcUrl
 * @property {Readonly<{ default: { http: string } }>} rpcUrls
 * @property {Readonly<{ default: { name: string, url: string } }>} blockExplorers
 * @property {Readonly<{ decimals: number, symbol: string }>} nativeCurrency
 */

/**
 * @typedef {object} StellarNetworkConfig
 * @property {string} network
 * @property {string} sorobanRpcUrl
 * @property {string} networkPassphrase
 */

/**
 * @typedef {object} StellarConfig
 * @property {{ public: StellarNetworkConfig, testnet: StellarNetworkConfig }} networks
 * @property {Readonly<{ installUrl: string }>} freighter
 */

/**
 * @typedef {object} StellarContractsConfig
 * @property {string} networkPassphrase
 * @property {string} rpcUrl
 * @property {Readonly<{ ndiStaking: string }>} contracts
 */

/**
 * @typedef {object} ClientConfig
 * @property {{ mainnet: NetworkConfig, testnet: NetworkConfig, anvil: NetworkConfig }} networks
 * @property {Readonly<{ chains: ReadonlyArray<WagmiChainConfig>, lastConnectorStorageKey: string, borrowHealthFactorBuffer: number }>} wallet
 * @property {StellarConfig} stellar
 * @property {{ testnet: StellarContractsConfig, mainnet: StellarContractsConfig }} stellarContracts
 */

const ANVIL_CHAIN_ID = 31337;
const ANVIL_RPC_URL = 'http://127.0.0.1:8545';

const PUBLIC_ENV = Object.freeze({
  mainnet: Object.freeze({
    chainId: 'NEXT_PUBLIC_MAINNET_CHAIN_ID',
    rpcUrl: 'NEXT_PUBLIC_MAINNET_RPC_URL',
    explorerUrl: 'NEXT_PUBLIC_MAINNET_EXPLORER_URL',
    addresses: Object.freeze({
      ndiPoint: 'NEXT_PUBLIC_MAINNET_NDI_POINT_ADDRESS',
      ndiFiVault: 'NEXT_PUBLIC_MAINNET_NDI_FI_VAULT_ADDRESS',
      ndiFiLending: 'NEXT_PUBLIC_MAINNET_NDI_FI_LENDING_ADDRESS',
      ndiStaking: 'NEXT_PUBLIC_MAINNET_NDI_STAKING_ADDRESS',
      uniswapV3PositionManager: 'NEXT_PUBLIC_MAINNET_UNISWAP_V3_POSITION_MANAGER_ADDRESS',
    }),
  }),
  testnet: Object.freeze({
    chainId: 'NEXT_PUBLIC_TESTNET_CHAIN_ID',
    rpcUrl: 'NEXT_PUBLIC_TESTNET_RPC_URL',
    explorerUrl: 'NEXT_PUBLIC_TESTNET_EXPLORER_URL',
    addresses: Object.freeze({
      ndiPoint: 'NEXT_PUBLIC_TESTNET_NDI_POINT_ADDRESS',
      ndiFiVault: 'NEXT_PUBLIC_TESTNET_NDI_FI_VAULT_ADDRESS',
      ndiFiLending: 'NEXT_PUBLIC_TESTNET_NDI_FI_LENDING_ADDRESS',
      ndiStaking: 'NEXT_PUBLIC_TESTNET_NDI_STAKING_ADDRESS',
      uniswapV3PositionManager: 'NEXT_PUBLIC_TESTNET_UNISWAP_V3_POSITION_MANAGER_ADDRESS',
    }),
  }),
});

const PUBLIC_STELLAR_ENV = Object.freeze({
  testnet: Object.freeze({
    networkPassphrase: 'NEXT_PUBLIC_STELLAR_TESTNET_NETWORK_PASSPHRASE',
    rpcUrl: 'NEXT_PUBLIC_STELLAR_TESTNET_RPC_URL',
    contracts: Object.freeze({
      ndiStaking: 'NEXT_PUBLIC_STELLAR_TESTNET_NDI_STAKING_CONTRACT_ID',
    }),
  }),
  mainnet: Object.freeze({
    networkPassphrase: 'NEXT_PUBLIC_STELLAR_MAINNET_NETWORK_PASSPHRASE',
    rpcUrl: 'NEXT_PUBLIC_STELLAR_MAINNET_RPC_URL',
    contracts: Object.freeze({
      ndiStaking: 'NEXT_PUBLIC_STELLAR_MAINNET_NDI_STAKING_CONTRACT_ID',
    }),
  }),
  anvil: Object.freeze({
    chainId: 'NEXT_PUBLIC_ANVIL_CHAIN_ID',
    rpcUrl: 'NEXT_PUBLIC_ANVIL_RPC_URL',
    addresses: Object.freeze({
      ndiPoint: 'NEXT_PUBLIC_ANVIL_NDI_POINT_ADDRESS',
      ndiFiVault: 'NEXT_PUBLIC_ANVIL_NDI_FI_VAULT_ADDRESS',
      ndiFiLending: 'NEXT_PUBLIC_ANVIL_NDI_FI_LENDING_ADDRESS',
      ndiStaking: 'NEXT_PUBLIC_ANVIL_NDI_STAKING_ADDRESS',
    }),
  }),
});

const WALLET_CHAIN_METADATA = Object.freeze({
  mainnet: Object.freeze({
    name: 'NdiFi Mainnet',
    explorerName: 'NdiFi Explorer',
    nativeCurrency: Object.freeze({ decimals: 18, symbol: 'ETH' }),
  }),
  testnet: Object.freeze({
    name: 'NdiFi Testnet',
    explorerName: 'NdiFi Testnet Explorer',
    nativeCurrency: Object.freeze({ decimals: 18, symbol: 'ETH' }),
  }),
});

const STELLAR_ENV = Object.freeze({
  public: Object.freeze({
    network: 'NEXT_PUBLIC_STELLAR_PUBLIC_NETWORK',
    sorobanRpcUrl: 'NEXT_PUBLIC_STELLAR_PUBLIC_SOROBAN_RPC_URL',
    networkPassphrase: 'NEXT_PUBLIC_STELLAR_PUBLIC_NETWORK_PASSPHRASE',
  }),
  testnet: Object.freeze({
    network: 'NEXT_PUBLIC_STELLAR_TESTNET_NETWORK',
    sorobanRpcUrl: 'NEXT_PUBLIC_STELLAR_TESTNET_SOROBAN_RPC_URL',
    networkPassphrase: 'NEXT_PUBLIC_STELLAR_TESTNET_NETWORK_PASSPHRASE',
  }),
});

const STELLAR_DEFAULTS = Object.freeze({
  public: Object.freeze({
    network: 'PUBLIC',
    sorobanRpcUrl: 'https://soroban-rpc.stellar.org',
    networkPassphrase: 'Public Global Stellar Network ; September 2015',
  }),
  testnet: Object.freeze({
    network: 'TESTNET',
    sorobanRpcUrl: 'https://soroban-testnet.stellar.org',
    networkPassphrase: 'Test SDF Network ; September 2015',
  }),
});

const FREIGHTER_INSTALL_URL = 'https://www.freighter.app/';

const LAST_CONNECTOR_STORAGE_KEY = 'ndifi.wallet.lastConnector';

const BORROW_HEALTH_FACTOR_BUFFER = 1.5;

function requiredValue(env, key) {
  const value = env[key]?.trim();
  if (!value) throw new Error(`Missing required environment variable: ${key}`);
  return value;
}

function parseChainId(env, key) {
  const value = requiredValue(env, key);
  if (!/^[1-9]\d*$/.test(value)) {
    throw new Error(`${key} must be a positive integer`);
  }
  return Number(value);
}

function parseRpcUrl(env, key) {
  const value = requiredValue(env, key);
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new Error(`${key} must be a valid HTTPS URL`);
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    throw new Error(`${key} must use HTTPS`);
  }
  if (url.protocol === 'http:' && !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) {
    throw new Error(`${key} must use HTTPS outside localhost`);
  }
  return url.href;
}

function parseAddress(env, key) {
  const value = requiredValue(env, key);
  if (!/^0x[a-fA-F0-9]{40}$/.test(value) || /^0x0{40}$/i.test(value)) {
    throw new Error(`${key} must be a non-zero 20-byte EVM address`);
  }
  return value;
}

function parseOptionalUrl(env, key, fallback) {
  const raw = env[key]?.trim();
  if (!raw) return fallback;
  let url;
  try {
    url = new URL(raw);
  } catch {
    throw new Error(`${key} must be a valid URL`);
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    throw new Error(`${key} must use HTTPS`);
  }
  if (url.protocol === 'http:' && !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) {
    throw new Error(`${key} must use HTTPS outside localhost`);
  }
  return url.href.replace(/\/$/, '');
}

function parseOptionalString(env, key, fallback) {
  const raw = env[key]?.trim();
  return raw || fallback;
}

function buildWagmiChain(name, network) {
  const metadata = WALLET_CHAIN_METADATA[name];
  return Object.freeze({
    id: network.chainId,
    name: metadata.name,
    rpcUrl: network.rpcUrl,
    rpcUrls: Object.freeze({ default: Object.freeze({ http: network.rpcUrl }) }),
    blockExplorers: Object.freeze({
      default: Object.freeze({ name: metadata.explorerName, url: network.explorerUrl }),
    }),
    nativeCurrency: metadata.nativeCurrency,
  });
}

function buildStellarConfig(env) {
  const networks = {};
  for (const [name, keys] of Object.entries(STELLAR_ENV)) {
    const defaults = STELLAR_DEFAULTS[name];
    networks[name] = Object.freeze({
      network: parseOptionalString(env, keys.network, defaults.network),
      sorobanRpcUrl: parseOptionalUrl(env, keys.sorobanRpcUrl, defaults.sorobanRpcUrl),
      networkPassphrase: parseOptionalString(env, keys.networkPassphrase, defaults.networkPassphrase),
    });
  }
  return Object.freeze({
    networks: Object.freeze(networks),
    freighter: Object.freeze({ installUrl: FREIGHTER_INSTALL_URL }),
  });
}

function parseNetworkPassphrase(env, key) {
  const value = requiredValue(env, key);
  if (value.length < 8) {
    throw new Error(`${key} must be a valid Stellar network passphrase`);
  }
  return value;
}

function parseContractId(env, key) {
  const value = requiredValue(env, key);
  if (!/^C[A-Z2-7]{55}$/.test(value)) {
    throw new Error(`${key} must be a valid Soroban contract ID`);
  }
  return value;
}

function buildStellarContracts(env) {
  const stellarContracts = {};
  for (const [name, keys] of Object.entries(PUBLIC_STELLAR_ENV)) {
    const contracts = Object.fromEntries(
      Object.entries(keys.contracts).map(([contract, envKey]) => [contract, parseContractId(env, envKey)]),
    );

    stellarContracts[name] = Object.freeze({
      networkPassphrase: parseNetworkPassphrase(env, keys.networkPassphrase),
      rpcUrl: parseRpcUrl(env, keys.rpcUrl),
      contracts: Object.freeze(contracts),
    });
  }
  return Object.freeze(stellarContracts);
}

/**
 * Load and validate the public frontend configuration.
 *
 * @param {Record<string, string | undefined>} env
 * @returns {Readonly<ClientConfig>}
 */
export function loadClientConfig(env) {
  if (!env || typeof env !== 'object') {
    throw new TypeError('An environment-variable object is required');
  }

  const networks = {};
  const chainIds = new Set();
  for (const [name, keys] of Object.entries(PUBLIC_ENV)) {
    const chainId = parseChainId(env, keys.chainId);
    if (chainIds.has(chainId)) {
      throw new Error(`Chain ID ${chainId} is configured more than once`);
    }
    chainIds.add(chainId);

    const rpcUrl = parseRpcUrl(env, keys.rpcUrl);
    if (name === 'anvil') {
      if (chainId !== ANVIL_CHAIN_ID) {
        throw new Error(`${keys.chainId} must be ${ANVIL_CHAIN_ID} for the local anvil network`);
      }
      if (rpcUrl !== ANVIL_RPC_URL) {
        throw new Error(`${keys.rpcUrl} must be ${ANVIL_RPC_URL} for the local anvil network`);
      }
    }

    const addresses = Object.fromEntries(
      Object.entries(keys.addresses).map(([contract, envKey]) => [contract, parseAddress(env, envKey)]),
    );

    const explorerUrl = parseOptionalUrl(env, keys.explorerUrl, rpcUrl);

    networks[name] = Object.freeze({
      chainId,
      rpcUrl,
      explorerUrl,
      addresses: Object.freeze(addresses),
    });
  }

  const frozenNetworks = Object.freeze(networks);
  const chains = Object.freeze(
    Object.entries(frozenNetworks).map(([name, network]) => buildWagmiChain(name, network)),
  );

  return Object.freeze({
    networks: frozenNetworks,
    wallet: Object.freeze({
      chains,
      lastConnectorStorageKey: LAST_CONNECTOR_STORAGE_KEY,
      borrowHealthFactorBuffer: BORROW_HEALTH_FACTOR_BUFFER,
    }),
    stellar: buildStellarConfig(env),
    stellarContracts: buildStellarContracts(env),
  });
}

let cachedClientConfig = null;

/**
 * Resolve the public client configuration once from the inlined Next.js
 * environment. Throws immediately when required variables are missing or
 * invalid so misconfiguration fails fast.
 *
 * @returns {Readonly<ClientConfig>}
 */
export function getClientConfig() {
  if (!cachedClientConfig) {
    cachedClientConfig = loadClientConfig(readPublicEnvironment());
  }
  return cachedClientConfig;
}

/**
 * Reset the cached configuration (useful for tests).
 */
export function resetClientConfig() {
  cachedClientConfig = null;
}

/**
 * Read explicitly referenced public variables so Next.js can inline them in
 * client bundles. Only NEXT_PUBLIC values belong in this module.
 */
export function readPublicEnvironment() {
  if (typeof process === 'undefined') return {};

  return {
    NEXT_PUBLIC_MAINNET_CHAIN_ID: process.env.NEXT_PUBLIC_MAINNET_CHAIN_ID,
    NEXT_PUBLIC_MAINNET_RPC_URL: process.env.NEXT_PUBLIC_MAINNET_RPC_URL,
    NEXT_PUBLIC_MAINNET_EXPLORER_URL: process.env.NEXT_PUBLIC_MAINNET_EXPLORER_URL,
    NEXT_PUBLIC_MAINNET_NDI_POINT_ADDRESS: process.env.NEXT_PUBLIC_MAINNET_NDI_POINT_ADDRESS,
    NEXT_PUBLIC_MAINNET_NDI_FI_VAULT_ADDRESS: process.env.NEXT_PUBLIC_MAINNET_NDI_FI_VAULT_ADDRESS,
    NEXT_PUBLIC_MAINNET_NDI_FI_LENDING_ADDRESS: process.env.NEXT_PUBLIC_MAINNET_NDI_FI_LENDING_ADDRESS,
    NEXT_PUBLIC_MAINNET_NDI_STAKING_ADDRESS: process.env.NEXT_PUBLIC_MAINNET_NDI_STAKING_ADDRESS,
    NEXT_PUBLIC_MAINNET_UNISWAP_V3_POSITION_MANAGER_ADDRESS:
      process.env.NEXT_PUBLIC_MAINNET_UNISWAP_V3_POSITION_MANAGER_ADDRESS,
    NEXT_PUBLIC_TESTNET_CHAIN_ID: process.env.NEXT_PUBLIC_TESTNET_CHAIN_ID,
    NEXT_PUBLIC_TESTNET_RPC_URL: process.env.NEXT_PUBLIC_TESTNET_RPC_URL,
    NEXT_PUBLIC_TESTNET_EXPLORER_URL: process.env.NEXT_PUBLIC_TESTNET_EXPLORER_URL,
    NEXT_PUBLIC_TESTNET_NDI_POINT_ADDRESS: process.env.NEXT_PUBLIC_TESTNET_NDI_POINT_ADDRESS,
    NEXT_PUBLIC_TESTNET_NDI_FI_VAULT_ADDRESS: process.env.NEXT_PUBLIC_TESTNET_NDI_FI_VAULT_ADDRESS,
    NEXT_PUBLIC_TESTNET_NDI_FI_LENDING_ADDRESS: process.env.NEXT_PUBLIC_TESTNET_NDI_FI_LENDING_ADDRESS,
    NEXT_PUBLIC_TESTNET_NDI_STAKING_ADDRESS: process.env.NEXT_PUBLIC_TESTNET_NDI_STAKING_ADDRESS,
    NEXT_PUBLIC_TESTNET_UNISWAP_V3_POSITION_MANAGER_ADDRESS:
      process.env.NEXT_PUBLIC_TESTNET_UNISWAP_V3_POSITION_MANAGER_ADDRESS,
    NEXT_PUBLIC_STELLAR_TESTNET_NETWORK_PASSPHRASE: process.env.NEXT_PUBLIC_STELLAR_TESTNET_NETWORK_PASSPHRASE,
    NEXT_PUBLIC_STELLAR_TESTNET_RPC_URL: process.env.NEXT_PUBLIC_STELLAR_TESTNET_RPC_URL,
    NEXT_PUBLIC_STELLAR_TESTNET_NDI_STAKING_CONTRACT_ID:
      process.env.NEXT_PUBLIC_STELLAR_TESTNET_NDI_STAKING_CONTRACT_ID,
    NEXT_PUBLIC_STELLAR_MAINNET_NETWORK_PASSPHRASE: process.env.NEXT_PUBLIC_STELLAR_MAINNET_NETWORK_PASSPHRASE,
    NEXT_PUBLIC_STELLAR_MAINNET_RPC_URL: process.env.NEXT_PUBLIC_STELLAR_MAINNET_RPC_URL,
    NEXT_PUBLIC_STELLAR_MAINNET_NDI_STAKING_CONTRACT_ID:
      process.env.NEXT_PUBLIC_STELLAR_MAINNET_NDI_STAKING_CONTRACT_ID,
    NEXT_PUBLIC_ANVIL_CHAIN_ID: process.env.NEXT_PUBLIC_ANVIL_CHAIN_ID,
    NEXT_PUBLIC_ANVIL_RPC_URL: process.env.NEXT_PUBLIC_ANVIL_RPC_URL,
    NEXT_PUBLIC_ANVIL_NDI_POINT_ADDRESS: process.env.NEXT_PUBLIC_ANVIL_NDI_POINT_ADDRESS,
    NEXT_PUBLIC_ANVIL_NDI_FI_VAULT_ADDRESS: process.env.NEXT_PUBLIC_ANVIL_NDI_FI_VAULT_ADDRESS,
    NEXT_PUBLIC_ANVIL_NDI_FI_LENDING_ADDRESS: process.env.NEXT_PUBLIC_ANVIL_NDI_FI_LENDING_ADDRESS,
    NEXT_PUBLIC_ANVIL_NDI_STAKING_ADDRESS: process.env.NEXT_PUBLIC_ANVIL_NDI_STAKING_ADDRESS,
    NEXT_PUBLIC_STELLAR_PUBLIC_NETWORK: process.env.NEXT_PUBLIC_STELLAR_PUBLIC_NETWORK,
    NEXT_PUBLIC_STELLAR_PUBLIC_SOROBAN_RPC_URL: process.env.NEXT_PUBLIC_STELLAR_PUBLIC_SOROBAN_RPC_URL,
    NEXT_PUBLIC_STELLAR_PUBLIC_NETWORK_PASSPHRASE: process.env.NEXT_PUBLIC_STELLAR_PUBLIC_NETWORK_PASSPHRASE,
    NEXT_PUBLIC_STELLAR_TESTNET_NETWORK: process.env.NEXT_PUBLIC_STELLAR_TESTNET_NETWORK,
    NEXT_PUBLIC_STELLAR_TESTNET_SOROBAN_RPC_URL: process.env.NEXT_PUBLIC_STELLAR_TESTNET_SOROBAN_RPC_URL,
    NEXT_PUBLIC_STELLAR_TESTNET_NETWORK_PASSPHRASE: process.env.NEXT_PUBLIC_STELLAR_TESTNET_NETWORK_PASSPHRASE,
  };
}
