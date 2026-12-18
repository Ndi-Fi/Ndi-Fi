// web/hooks/use-contract-hooks.ts
'use client';

import {
  useAccount,
  useReadContract,
  useReadContracts,
  useWriteContract,
  useWaitForTransactionReceipt,
  type UseReadContractParameters,
  type UseReadContractsParameters,
  type UseWriteContractParameters,
} from 'wagmi';
import { useCallback, useMemo, useState } from 'react';
import type { Abi, Address, ContractFunctionArgs, ContractFunctionName, Hash } from 'viem';

/**
 * Centralized, TypeScript-safe contract hooks for all protocol contracts.
 *
 * These hooks wrap wagmi's typed primitives (which are backed by the generated
 * bindings in `web/contracts/generated.ts` produced via the wagmi CLI / abitype)
 * and expose a consistent, typed `{ data, loading, error }` surface so that
 * components stay clean and fully typed.
 *
 * Usage:
 *   const { data, loading, error, deposit } = useVaultDeposit();
 *   await deposit({ args: [amount] });
 */

// ---------------------------------------------------------------------------
// Generated bindings
// ---------------------------------------------------------------------------
// The wagmi CLI generates strongly-typed ABIs and contract definitions. Import
// them here so every hook below is statically checked against the real ABI.
//
// Example generated output (web/contracts/generated.ts):
//   export const vaultAbi = [...] as const;
//   export const lendingAbi = [...] as const;
//   export const stakingAbi = [...] as const;
//   export const vaultAddress = { 1: '0x...', 31337: '0x...' } as const;
//
// Replace the imports below with the actual generated module once available.
import {
  vaultAbi,
  lendingAbi,
  stakingAbi,
  vaultAddress,
  lendingAddress,
  stakingAddress,
} from '../contracts/generated';

// ---------------------------------------------------------------------------
// Shared types
// ---------------------------------------------------------------------------

/** Standardized async state returned by every hook. */
export interface ContractHookState<TData, TError = Error> {
  data: TData | undefined;
  loading: boolean;
  error: TError | null;
}

/** Standardized write-hook result including the transaction hash. */
export interface ContractWriteState<TData, TError = Error> extends ContractHookState<TData, TError> {
  hash: Hash | undefined;
  isPending: boolean;
  isConfirming: boolean;
  isSuccess: boolean;
  reset: () => void;
}

/** Arguments accepted by a typed write hook. */
export interface WriteHookArgs<
  TAbi extends Abi,
  TFunctionName extends ContractFunctionName<TAbi, 'nonpayable' | 'payable'>,
> {
  args?: ContractFunctionArgs<TAbi, 'nonpayable' | 'payable', TFunctionName>;
  value?: bigint;
  account?: Address;
  chainId?: number;
}

/** Arguments accepted by a typed read hook. */
export interface ReadHookArgs<
  TAbi extends Abi,
  TFunctionName extends ContractFunctionName<TAbi, 'pure' | 'view'>,
> {
  args?: ContractFunctionArgs<TAbi, 'pure' | 'view', TFunctionName>;
  address?: Address;
  chainId?: number;
  enabled?: boolean;
}

// ---------------------------------------------------------------------------
// Generic factories
// ---------------------------------------------------------------------------

/**
 * Build a typed read hook for a given contract ABI + function.
 *
 * Returns `{ data, loading, error }` where `data` is inferred from the ABI.
 */
export function createReadHook<
  TAbi extends Abi,
  TFunctionName extends ContractFunctionName<TAbi, 'pure' | 'view'>,
>(config: {
  abi: TAbi;
  functionName: TFunctionName;
  address: Address | Record<number, Address>;
}) {
  return function useRead(
    args: ReadHookArgs<TAbi, TFunctionName> = {},
  ): ContractHookState<
    UseReadContractParameters<TAbi, TFunctionName> extends { query?: infer Q }
      ? Q extends { select?: (...a: any[]) => infer R }
        ? R
        : unknown
      : unknown
  > {
    const resolvedAddress =
      typeof args.address !== 'undefined'
        ? args.address
        : typeof config.address === 'string'
          ? config.address
          : (config.address as Record<number, Address>)[args.chainId ?? 0];

    const query = useReadContract({
      abi: config.abi,
      address: resolvedAddress,
      functionName: config.functionName,
      args: args.args,
      chainId: args.chainId,
      query: {
        enabled: args.enabled ?? Boolean(resolvedAddress),
      },
    } as UseReadContractParameters<TAbi, TFunctionName>);

    return {
      data: query.data as any,
      loading: query.isLoading,
      error: (query.error as Error | null) ?? null,
    };
  };
}

/**
 * Build a typed write hook for a given contract ABI + function.
 *
 * Returns `{ data, loading, error, hash, isPending, isConfirming, isSuccess, reset }`
 * plus a `write` function that accepts typed args.
 */
export function createWriteHook<
  TAbi extends Abi,
  TFunctionName extends ContractFunctionName<TAbi, 'nonpayable' | 'payable'>,
>(config: {
  abi: TAbi;
  functionName: TFunctionName;
  address: Address | Record<number, Address>;
}) {
  return function useWrite(args: WriteHookArgs<TAbi, TFunctionName> = {}) {
    const { address: connectedAddress } = useAccount();
    const [localError, setLocalError] = useState<Error | null>(null);

    const resolvedAddress =
      typeof args.address !== 'undefined'
        ? args.address
        : typeof config.address === 'string'
          ? config.address
          : (config.address as Record<number, Address>)[args.chainId ?? 0];

    const writeContract = useWriteContract({} as UseWriteContractParameters);

    const receipt = useWaitForTransactionReceipt({
      hash: writeContract.data,
      query: { enabled: Boolean(writeContract.data) },
    });

    const write = useCallback(
      async (overrides: WriteHookArgs<TAbi, TFunctionName> = {}) => {
        setLocalError(null);
        try {
          const hash = await writeContract.writeContractAsync({
            abi: config.abi,
            address: overrides.address ?? resolvedAddress,
            functionName: config.functionName,
            args: overrides.args ?? args.args,
            value: overrides.value ?? args.value,
            account: overrides.account ?? connectedAddress,
            chainId: overrides.chainId ?? args.chainId,
          } as any);
          return hash;
        } catch (err) {
          const error = err instanceof Error ? err : new Error(String(err));
          setLocalError(error);
          throw error;
        }
      },
      [
        writeContract,
        config.abi,
        config.functionName,
        resolvedAddress,
        args.args,
        args.value,
        args.chainId,
        connectedAddress,
      ],
    );

    const error =
      localError ??
      (writeContract.error as Error | null) ??
      (receipt.error as Error | null) ??
      null;

    const loading =
      writeContract.isPending || receipt.isLoading || receipt.isFetching;

    return {
      data: receipt.data,
      loading,
      error,
      hash: writeContract.data,
      isPending: writeContract.isPending,
      isConfirming: receipt.isLoading,
      isSuccess: receipt.isSuccess,
      reset: () => {
        setLocalError(null);
        writeContract.reset();
      },
      write,
    };
  };
}

// ---------------------------------------------------------------------------
// Vault hooks
// ---------------------------------------------------------------------------

/** Read vault total assets. */
export const useVaultTotalAssets = createReadHook({
  abi: vaultAbi,
  functionName: 'totalAssets',
  address: vaultAddress,
});

/** Read vault balance for an account. */
export const useVaultBalanceOf = createReadHook({
  abi: vaultAbi,
  functionName: 'balanceOf',
  address: vaultAddress,
});

/** Read vault share price / convertToAssets. */
export const useVaultConvertToAssets = createReadHook({
  abi: vaultAbi,
  functionName: 'convertToAssets',
  address: vaultAddress,
});

/** Write: deposit assets into the vault. */
export const useVaultDeposit = createWriteHook({
  abi: vaultAbi,
  functionName: 'deposit',
  address: vaultAddress,
});

/** Write: withdraw assets from the vault. */
export const useVaultWithdraw = createWriteHook({
  abi: vaultAbi,
  functionName: 'withdraw',
  address: vaultAddress,
});

/** Write: redeem shares from the vault. */
export const useVaultRedeem = createWriteHook({
  abi: vaultAbi,
  functionName: 'redeem',
  address: vaultAddress,
});

// ---------------------------------------------------------------------------
// Lending hooks
// ---------------------------------------------------------------------------

/** Read lending market info for an asset. */
export const useLendingMarketInfo = createReadHook({
  abi: lendingAbi,
  functionName: 'getMarketInfo',
  address: lendingAddress,
});

/** Read user's debt for an asset. */
export const useLendingDebtOf = createReadHook({
  abi: lendingAbi,
  functionName: 'debtOf',
  address: lendingAddress,
});

/** Read user's collateral for an asset. */
export const useLendingCollateralOf = createReadHook({
  abi: lendingAbi,
  functionName: 'collateralOf',
  address: lendingAddress,
});

/** Write: borrow an asset from the lending pool. */
export const useLendingBorrow = createWriteHook({
  abi: lendingAbi,
  functionName: 'borrow',
  address: lendingAddress,
});

/** Write: repay debt for an asset. */
export const useLendingRepay = createWriteHook({
  abi: lendingAbi,
  functionName: 'repay',
  address: lendingAddress,
});

/** Write: supply collateral to the lending pool. */
export const useLendingSupply = createWriteHook({
  abi: lendingAbi,
  functionName: 'supply',
  address: lendingAddress,
});

/** Write: withdraw collateral from the lending pool. */
export const useLendingWithdraw = createWriteHook({
  abi: lendingAbi,
  functionName: 'withdraw',
  address: lendingAddress,
});

// ---------------------------------------------------------------------------
// Staking hooks
// ---------------------------------------------------------------------------

/** Read staked balance for an account. */
export const useStakingBalanceOf = createReadHook({
  abi: stakingAbi,
  functionName: 'balanceOf',
  address: stakingAddress,
});

/** Read pending rewards for an account. */
export const useStakingEarned = createReadHook({
  abi: stakingAbi,
  functionName: 'earned',
  address: stakingAddress,
});

/** Read total staked supply. */
export const useStakingTotalSupply = createReadHook({
  abi: stakingAbi,
  functionName: 'totalSupply',
  address: stakingAddress,
});

/** Write: stake tokens. */
export const useStakingStake = createWriteHook({
  abi: stakingAbi,
  functionName: 'stake',
  address: stakingAddress,
});

/** Write: unstake tokens. */
export const useStakingUnstake = createWriteHook({
  abi: stakingAbi,
  functionName: 'unstake',
  address: stakingAddress,
});

/** Write: claim staking rewards. */
export const useStakingClaim = createWriteHook({
  abi: stakingAbi,
  functionName: 'claim',
  address: stakingAddress,
});

// ---------------------------------------------------------------------------
// Batch read helper
// ---------------------------------------------------------------------------

/**
 * Batch multiple typed reads into a single multicall.
 * Returns `{ data, loading, error }` where `data` is a tuple of results.
 */
export function useBatchRead<
  const TContracts extends readonly {
    abi: Abi;
    address: Address;
    functionName: string;
    args?: readonly unknown[];
  }[],
>(contracts: TContracts, options: { enabled?: boolean; chainId?: number } = {}) {
  const query = useReadContracts({
    contracts: contracts as any,
    query: { enabled: options.enabled ?? true },
    chainId: options.chainId,
  } as UseReadContractsParameters);

  return {
    data: query.data as any,
    loading: query.isLoading,
    error: (query.error as Error | null) ?? null,
  };
}

// ---------------------------------------------------------------------------
// Re-exports for convenience
// ---------------------------------------------------------------------------

export type { Address, Hash };
export { vaultAbi, lendingAbi, stakingAbi, vaultAddress, lendingAddress, stakingAddress };