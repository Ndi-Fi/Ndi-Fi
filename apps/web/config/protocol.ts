/** Network and contract addresses the server reads protocol data from. */

import { isAddress, type Address, type Chain } from 'viem';
import { mainnet, sepolia } from 'viem/chains';

export interface ProtocolConfig {
  chain: Chain;
  rpcUrl: string | undefined;
  vault: Address | undefined;
  lending: Address | undefined;
  staking: Address | undefined;
}

function address(value: string | undefined): Address | undefined {
  return value && isAddress(value) ? value : undefined;
}

/** Uses mainnet when NEXT_PUBLIC_CHAIN_ID is 1 and Sepolia otherwise. */
export function getProtocolConfig(): ProtocolConfig {
  // Next replaces NEXT_PUBLIC_* only where the full name is written out.
  if (process.env.NEXT_PUBLIC_CHAIN_ID === String(mainnet.id)) {
    return {
      chain: mainnet,
      rpcUrl: process.env.NEXT_PUBLIC_MAINNET_RPC_URL || undefined,
      vault: address(process.env.NEXT_PUBLIC_MAINNET_NDI_FI_VAULT_ADDRESS),
      lending: address(process.env.NEXT_PUBLIC_MAINNET_NDI_FI_LENDING_ADDRESS),
      staking: address(process.env.NEXT_PUBLIC_MAINNET_NDI_STAKING_ADDRESS),
    };
  }
  return {
    chain: sepolia,
    rpcUrl: process.env.NEXT_PUBLIC_TESTNET_RPC_URL || undefined,
    vault: address(process.env.NEXT_PUBLIC_TESTNET_NDI_FI_VAULT_ADDRESS),
    lending: address(process.env.NEXT_PUBLIC_TESTNET_NDI_FI_LENDING_ADDRESS),
    staking: address(process.env.NEXT_PUBLIC_TESTNET_NDI_STAKING_ADDRESS),
  };
}
