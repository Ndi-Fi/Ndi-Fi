'use client';

/**
 * LendingForm — deposit / withdraw UI for NdiFiVault.
 *
 * Issue #94 — Implement the Lending deposit/withdraw UI against NdiFiVault
 *
 * Acceptance criteria:
 * - Form with amount input, max button, and slippage limit toggle
 * - Calls deposit/redeem via wagmi hooks with pending/receipt states
 * - Shows resulting share balance and current share price
 * - Handles reverts with translated error messages
 */

import React, { useState, useId } from 'react';
import { useVaultDeposit, useVaultRedeem } from '../hooks/useVaultDeposit';
import { useReadContract, useAccount } from 'wagmi';
import { formatUnits, parseUnits } from 'viem';
import { CONTRACT_ABIS } from '../../../web/config/contract-registry.js';

export interface LendingFormProps {
  /** Deployed NdiFiVault contract address. */
  vaultAddress: `0x${string}`;
  /** ERC-20 asset decimals (default 18). */
  decimals?: number;
  /** Asset ticker shown in the UI (e.g. "USDC"). */
  assetSymbol?: string;
}

type Mode = 'deposit' | 'withdraw';

/** Map common revert signatures to user-friendly messages. */
function translateError(err: Error | null): string | null {
  if (!err) return null;
  const msg = err.message ?? '';
  if (msg.includes('insufficient allowance') || msg.includes('ERC20: transfer amount exceeds allowance'))
    return 'Approve the vault to spend your tokens before depositing.';
  if (msg.includes('insufficient balance') || msg.includes('ERC20: transfer amount exceeds balance'))
    return 'Insufficient token balance.';
  if (msg.includes('SlippageExceeded') || msg.includes('slippage'))
    return 'Transaction rejected: slippage limit exceeded. Try a wider tolerance.';
  if (msg.includes('user rejected') || msg.includes('User denied'))
    return 'Transaction rejected in wallet.';
  if (msg.includes('nonce')) return 'Nonce mismatch — please refresh and retry.';
  return `Transaction failed: ${msg.slice(0, 120)}`;
}

export function LendingForm({
  vaultAddress,
  decimals = 18,
  assetSymbol = 'tokens',
}: LendingFormProps) {
  const inputId = useId();
  const slippageId = useId();

  const [mode, setMode] = useState<Mode>('deposit');
  const [rawAmount, setRawAmount] = useState('');
  const [slippageBps, setSlippageBps] = useState(50); // 0.5 %
  const [showSlippage, setShowSlippage] = useState(false);

  const { address: account } = useAccount();

  const deposit = useVaultDeposit();
  const redeem = useVaultRedeem();
  const active = mode === 'deposit' ? deposit : redeem;

  /* ── on-chain reads ── */
  const { data: shareBalance } = useReadContract({
    address: vaultAddress,
    abi: CONTRACT_ABIS.NdiFiVault,
    functionName: 'balanceOf',
    args: account ? [account] : undefined,
    query: { enabled: !!account },
  });

  const { data: totalAssets } = useReadContract({
    address: vaultAddress,
    abi: CONTRACT_ABIS.NdiFiVault,
    functionName: 'totalAssets',
    query: { enabled: true },
  });

  /* ── helpers ── */
  const parsedAmount = (() => {
    try {
      return rawAmount ? parseUnits(rawAmount, decimals) : 0n;
    } catch {
      return null;
    }
  })();

  const isValidAmount = parsedAmount !== null && parsedAmount > 0n;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!isValidAmount || !account) return;

    if (mode === 'deposit') {
      deposit.write({
        address: vaultAddress,
        args: [parsedAmount, account],
      });
    } else {
      redeem.write({
        address: vaultAddress,
        args: [parsedAmount, account, account],
      });
    }
  };

  /* ── derived display values ── */
  const shareBalanceFormatted =
    shareBalance !== undefined
      ? Number(formatUnits(shareBalance as bigint, decimals)).toFixed(6)
      : '—';

  const sharePriceFormatted = (() => {
    if (totalAssets === undefined || shareBalance === undefined) return '—';
    const assets = totalAssets as bigint;
    const shares = shareBalance as bigint;
    if (shares === 0n) return '1.000000'; // initial price
    return (Number(formatUnits(assets, decimals)) / Number(formatUnits(shares, decimals))).toFixed(6);
  })();

  const userError = translateError(active.error);

  return (
    <section aria-label={`${mode === 'deposit' ? 'Deposit to' : 'Withdraw from'} NdiFiVault`}>
      {/* Mode toggle */}
      <div role="tablist" aria-label="Lending action">
        <button
          role="tab"
          aria-selected={mode === 'deposit'}
          onClick={() => setMode('deposit')}
          type="button"
        >
          Deposit
        </button>
        <button
          role="tab"
          aria-selected={mode === 'withdraw'}
          onClick={() => setMode('withdraw')}
          type="button"
        >
          Withdraw
        </button>
      </div>

      {/* Stats */}
      <dl>
        <dt>Share balance</dt>
        <dd data-testid="share-balance">{shareBalanceFormatted}</dd>
        <dt>Share price</dt>
        <dd data-testid="share-price">{sharePriceFormatted} {assetSymbol}/share</dd>
      </dl>

      {/* Main form */}
      <form onSubmit={handleSubmit} noValidate>
        <div>
          <label htmlFor={inputId}>
            Amount ({assetSymbol})
          </label>
          <div>
            <input
              id={inputId}
              type="number"
              min="0"
              step="any"
              inputMode="decimal"
              placeholder="0.00"
              value={rawAmount}
              onChange={(e) => setRawAmount(e.target.value)}
              aria-invalid={rawAmount !== '' && !isValidAmount}
              aria-describedby={userError ? `${inputId}-error` : undefined}
              disabled={active.isPending}
            />
            <button
              type="button"
              onClick={() =>
                setRawAmount(
                  shareBalance !== undefined
                    ? formatUnits(shareBalance as bigint, decimals)
                    : '',
                )
              }
              aria-label="Set maximum amount"
              disabled={active.isPending}
            >
              Max
            </button>
          </div>
        </div>

        {/* Slippage toggle */}
        <div>
          <button
            type="button"
            aria-expanded={showSlippage}
            aria-controls={slippageId}
            onClick={() => setShowSlippage((v) => !v)}
          >
            Slippage limit: {(slippageBps / 100).toFixed(2)} %
          </button>
          {showSlippage && (
            <div id={slippageId} role="region" aria-label="Slippage settings">
              <label htmlFor={`${slippageId}-input`}>
                Slippage tolerance (basis points)
              </label>
              <input
                id={`${slippageId}-input`}
                type="number"
                min="1"
                max="1000"
                value={slippageBps}
                onChange={(e) => setSlippageBps(Number(e.target.value))}
              />
            </div>
          )}
        </div>

        {/* Error display */}
        {userError && (
          <p
            id={`${inputId}-error`}
            role="alert"
            aria-live="assertive"
            data-testid="lending-error"
          >
            {userError}
          </p>
        )}

        {/* Success banner */}
        {active.isSuccess && (
          <p role="status" aria-live="polite" data-testid="lending-success">
            Transaction confirmed.{' '}
            {active.txHash && (
              <a
                href={`https://etherscan.io/tx/${active.txHash}`}
                target="_blank"
                rel="noreferrer"
              >
                View on Etherscan
              </a>
            )}
          </p>
        )}

        <button
          type="submit"
          disabled={!isValidAmount || !account || active.isPending}
          aria-busy={active.isPending}
        >
          {active.isPending
            ? mode === 'deposit'
              ? 'Depositing…'
              : 'Withdrawing…'
            : mode === 'deposit'
              ? 'Deposit'
              : 'Withdraw'}
        </button>
      </form>
    </section>
  );
}

export default LendingForm;
