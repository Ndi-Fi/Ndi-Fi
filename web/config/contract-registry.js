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
 * Minimal ABIs for the NdiFi protocol contracts. These cover the read/write
 * surface the dApp needs and are shared across all supported chains.
 */
export const CONTRACT_ABIS = Object.freeze({
  NdiFiVault: Object.freeze([
    {
      type: 'function',
      name: 'deposit',
      stateMutability: 'nonpayable',
      inputs: [
        { name: 'assets', type: 'uint256' },
        { name: 'receiver', type: 'address' },
      ],
      outputs: [{ name: 'shares', type: 'uint256' }],
    },
    {
      type: 'function',
      name: 'withdraw',
      stateMutability: 'nonpayable',
      inputs: [
        { name: 'assets', type: 'uint256' },
        { name: 'receiver', type: 'address' },
        { name: 'owner', type: 'address' },
      ],
      outputs: [{ name: 'shares', type: 'uint256' }],
    },
    {
      type: 'function',
      name: 'balanceOf',
      stateMutability: 'view',
      inputs: [{ name: 'account', type: 'address' }],
      outputs: [{ name: '', type: 'uint256' }],
    },
    {
      type: 'function',
      name: 'totalAssets',
      stateMutability: 'view',
      inputs: [],
      outputs: [{ name: '', type: 'uint256' }],
    },
  ]),
  NdiFiLending: Object.freeze([
    {
      type: 'function',
      name: 'supply',
      stateMutability: 'nonpayable',
      inputs: [
        { name: 'asset', type: 'address' },
        { name: 'amount', type: 'uint256' },
        { name: 'onBehalfOf', type: 'address' },
      ],
      outputs: [],
    },
    {
      type: 'function',
      name: 'borrow',
      stateMutability: 'nonpayable',
      inputs: [
        { name: 'asset', type: 'address' },
        { name: 'amount', type: 'uint256' },
        { name: 'onBehalfOf', type: 'address' },
      ],
      outputs: [],
    },
    {
      type: 'function',
      name: 'repay',
      stateMutability: 'nonpayable',
      inputs: [
        { name: 'asset', type: 'address' },
        { name: 'amount', type: 'uint256' },
        { name: 'onBehalfOf', type: 'address' },
      ],
      outputs: [],
    },
    {
      type: 'function',
      name: 'getUserAccountData',
      stateMutability: 'view',
      inputs: [{ name: 'user', type: 'address' }],
      outputs: [
        { name: 'totalCollateral', type: 'uint256' },
        { name: 'totalDebt', type: 'uint256' },
        { name: 'healthFactor', type: 'uint256' },
      ],
    },
  ]),
  NdiFiStaking: Object.freeze([
    {
      type: 'function',
      name: 'stake',
      stateMutability: 'nonpayable',
      inputs: [{ name: 'amount', type: 'uint256' }],
      outputs: [],
    },
    {
      type: 'function',
      name: 'unstake',
      stateMutability: 'nonpayable',
      inputs: [{ name: 'amount', type: 'uint256' }],
      outputs: [],
    },
    {
      type: 'function',
      name: 'claimRewards',
      stateMutability: 'nonpayable',
      inputs: [],
      outputs: [{ name: 'reward', type: 'uint256' }],
    },
    {
      type: 'function',
      name: 'stakedBalance',
      stateMutability: 'view',
      inputs: [{ name: 'account', type: 'address' }],
      outputs: [{ name: '', type: 'uint256' }],
    },
  ]),
  NdiPoint: Object.freeze([
    {
      type: 'function',
      name: 'balanceOf',
      stateMutability: 'view',
      inputs: [{ name: 'account', type: 'address' }],
      outputs: [{ name: '', type: 'uint256' }],
    },
    {
      type: 'function',
      name: 'totalSupply',
      stateMutability: 'view',
      inputs: [],
      outputs: [{ name: '', type: 'uint256' }],
    },
    {
      type: 'function',
      name: 'transfer',
      stateMutability: 'nonpayable',
      inputs: [
        { name: 'to', type: 'address' },
        { name: 'amount', type: 'uint256' },
      ],
      outputs: [{ name: '', type: 'bool' }],
    },
  ]),
});

export const CONTRACT_NAMES = Object.freeze(Object.keys(CONTRACT_ABIS));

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
    const address = network.addresses?.[contractName];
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

  function getContractAbi(contractName) {
    const abi = CONTRACT_ABIS[contractName];
    if (abi) {
      return abi;
    }
    const meta = PROTOCOL_CONTRACTS[contractName];
    if (meta) {
      const protocolAbi = abis[contractName] ?? abis[meta.contractName];
      if (protocolAbi) {
        return protocolAbi;
      }
      throw new Error(`No ABI registered for protocol contract "${contractName}".`);
    }
    throw new Error(
      `Unknown contract "${contractName}". Known contracts: ${CONTRACT_NAMES.join(', ')}.`,
    );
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

  /**
   * Build viem-compatible contract objects (address + abi) for every known
   * contract deployed on the given chain ID.
   */
  function getContracts(chainId) {
    const network = getNetworkConfig(chainId);
    const contracts = {};
    for (const name of CONTRACT_NAMES) {
      const address = network.addresses?.[name];
      if (!address) {
        throw new Error(`Unknown contract "${name}" for chain ID ${network.chainId}.`);
      }
      contracts[name] = Object.freeze({ address, abi: CONTRACT_ABIS[name] });
    }
    return Object.freeze(contracts);
  }

  function getContract(chainId, contractName) {
    const network = getNetworkConfig(chainId);
    const address = getContractAddress(network.chainId, contractName);
    return Object.freeze({ address, abi: getContractAbi(contractName) });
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
    getContract,
    getContracts,
    getConnectedChainAddresses,
  });
}

export { normalizeChainId };
