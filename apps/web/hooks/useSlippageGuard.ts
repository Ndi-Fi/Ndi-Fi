'use client';

import { useCallback, useState } from 'react';
import type { Address } from 'viem';
import { useReadContract } from 'wagmi';
import { minimumReceived, QuoteUnavailableError, SlippageExceededError } from '@/lib/slippage';

const PREVIEW_ABI = [
  {
    type: 'function',
    name: 'previewDeposit',
    stateMutability: 'view',
    inputs: [{ name: 'assets', type: 'uint256' }],
    outputs: [{ name: 'shares', type: 'uint256' }],
  },
  {
    type: 'function',
    name: 'previewRedeem',
    stateMutability: 'view',
    inputs: [{ name: 'shares', type: 'uint256' }],
    outputs: [{ name: 'assets', type: 'uint256' }],
  },
] as const;

export interface UseSlippageGuardParameters {
  vaultAddress: Address;
  preview: 'previewDeposit' | 'previewRedeem';
  /** Input amount in base units. No quote is requested for 0. */
  amount: bigint;
  slippageBps: number;
}

/**
 * Quotes an ERC-4626 deposit or redeem and enforces the slippage tolerance.
 *
 * NdiFiVault has no minimum-output argument, so the limit cannot be enforced
 * on-chain. Instead `guard` re-reads the quote right before the wallet opens
 * and refuses to send when it is below the minimum shown to the user. A rate
 * change after signing is not covered.
 */
export function useSlippageGuard({
  vaultAddress,
  preview,
  amount,
  slippageBps,
}: UseSlippageGuardParameters) {
  const [isChecking, setIsChecking] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  const {
    data: quote,
    isLoading: isLoadingQuote,
    error: quoteError,
    refetch,
  } = useReadContract({
    address: vaultAddress,
    abi: PREVIEW_ABI,
    functionName: preview,
    args: [amount],
    query: { enabled: amount > 0n },
  });

  const minReceived = quote === undefined ? undefined : minimumReceived(quote, slippageBps);

  const guard = useCallback(
    async (send: () => void) => {
      setError(null);
      setIsChecking(true);
      try {
        const fresh = await refetch();
        if (minReceived === undefined || fresh.error || fresh.data === undefined) {
          throw new QuoteUnavailableError();
        }
        if (fresh.data < minReceived) throw new SlippageExceededError();
        send();
      } catch (err) {
        setError(err instanceof Error ? err : new QuoteUnavailableError());
      } finally {
        setIsChecking(false);
      }
    },
    [minReceived, refetch],
  );

  return { quote, minReceived, isLoadingQuote, quoteError, isChecking, error, guard };
}
