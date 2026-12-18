function normalizeChainId(value) {
  let chainId = value;
  if (typeof chainId === 'string') {
    if (/^0x[0-9a-f]+$/i.test(chainId)) {
      chainId = Number.parseInt(chainId.slice(2), 16);
    } else if (/^\d+$/.test(chainId)) {
      chainId = Number(chainId);
    }
  } else if (typeof chainId === 'bigint' && chainId <= BigInt(Number.MAX_SAFE_INTEGER)) {
    chainId = Number(chainId);
  }

  if (!Number.isSafeInteger(chainId) || chainId < 1) {
    throw new TypeError(`Invalid chain ID: ${String(value)}`);
  }
  return chainId;
}

/**
 * Protocol contract metadata used by the centralized typed hooks.
 * Each entry maps a logical contract key to the registry contract name and
 * the ABI/type reference consumed by the generated bindings.
 */
export const PROTOCOL_CONTRACTS = Object.freeze({
  vault: Object.freeze({
    key: 'vault',
    contractName: 'Vault',
    abiRef: 'abis/vault',
    typeRef: 'types/vault',
  }),
  lending: Object.freeze({
    key: 'lending',
    contractName: 'LendingPool',
    abiRef: 'abis/lending',
    typeRef: 'types/lending',
  }),
  staking: Object.freeze({
    key: 'staking',
    contractName: 'Staking',
    abiRef: 'abis/staking',
    typeRef: 'types/staking',
  }),
  token: Object.freeze({
    key: 'token',
    contractName: 'Token',
    abiRef: 'abis/token',
    typeRef: 'types/token',
  }),
});

/**
 * Create lookups for the configured networks and their deployed contracts.
 * The wallet's connected chain is authoritative; there is no silent fallback.
 */
export function createContractRegistry(config) {
  if (!config?.networks || typeof config.networks !== 'object') {
    throw new TypeError('A valid client configuration is required');
  }

  const networks = new Map(
    Object.values(config.networks).map((network) => [normalizeChainId(network.chainId), network]),
  );
  const supportedChainIds = [...networks.keys()].sort((a, b) => a - b);
  const abis = config.abis && typeof config.abis === 'object' ? config.abis : {};

  function getNetworkConfig(chainId) {
    const id = normalizeChainId(chainId);
    const network = networks.get(id);
    if (!network) {
      throw new Error(
        `Unsupported chain ID ${id}. Supported chain IDs: ${supportedChainIds.join(', ')}.`,
      );
    }
    return network;
  }

  function getContractAddress(chainId, contractName) {
    const network = getNetworkConfig(chainId);
    const address = network.addresses[contractName];
    if (!address) {
      throw new Error(`Unknown contract "${contractName}" for chain ID ${network.chainId}.`);
    }
    return address;
  }

  function getProtocolContractMeta(contractKey) {
    const meta = PROTOCOL_CONTRACTS[contractKey];
    if (!meta) {
      throw new Error(
        `Unknown protocol contract "${contractKey}". Known contracts: ${Object.keys(
          PROTOCOL_CONTRACTS,
        ).join(', ')}.`,
      );
    }
    return meta;
  }

  function getContractAbi(contractKey) {
    const meta = getProtocolContractMeta(contractKey);
    const abi = abis[contractKey] ?? abis[meta.contractName];
    if (!abi) {
      throw new Error(`No ABI registered for protocol contract "${contractKey}".`);
    }
    return abi;
  }

  /**
   * Resolve the address, ABI and type metadata for a protocol contract on a chain.
   * Used by the centralized typed hooks so components never hardcode addresses.
   */
  function getProtocolContract(chainId, contractKey) {
    const meta = getProtocolContractMeta(contractKey);
    const network = getNetworkConfig(chainId);
    const address = getContractAddress(chainId, meta.contractName);
    return Object.freeze({
      chainId: network.chainId,
      key: meta.key,
      contractName: meta.contractName,
      address,
      abi: getContractAbi(contractKey),
      abiRef: meta.abiRef,
      typeRef: meta.typeRef,
    });
  }

  function getProtocolContracts(chainId) {
    const network = getNetworkConfig(chainId);
    const result = {};
    for (const contractKey of Object.keys(PROTOCOL_CONTRACTS)) {
      const meta = PROTOCOL_CONTRACTS[contractKey];
      if (network.addresses?.[meta.contractName]) {
        result[contractKey] = getProtocolContract(chainId, contractKey);
      }
    }
    return Object.freeze(result);
  }

  async function getConnectedChainAddresses(provider) {
    if (!provider || typeof provider.request !== 'function') {
      throw new TypeError('A wallet provider with an EIP-1193 request method is required');
    }
    const chainId = await provider.request({ method: 'eth_chainId' });
    const network = getNetworkConfig(chainId);
    return Object.freeze({
      chainId: network.chainId,
      rpcUrl: network.rpcUrl,
      addresses: network.addresses,
    });
  }

  return Object.freeze({
    supportedChainIds: Object.freeze(supportedChainIds),
    getNetworkConfig,
    getContractAddress,
    getContractAbi,
    getProtocolContract,
    getProtocolContracts,
    getConnectedChainAddresses,
  });
}

export { normalizeChainId };
