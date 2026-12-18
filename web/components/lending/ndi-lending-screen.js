import { useEffect, useMemo, useState } from 'react';
import {
  useAccount,
  useBalance,
  useReadContract,
  useWaitForTransactionReceipt,
  useWriteContract,
} from 'wagmi';
import { formatUnits, parseUnits } from 'viem';

import NdiInput from '../ui/ndi-input';
import NdiToast from '../ui/ndi-toast';
import { NDI_VAULT_ABI, NDI_VAULT_ADDRESS } from '../../lib/contracts/ndi-vault';
import { translateContractError } from '../../lib/error-messages';

const ZERO = 0n;

function formatAmount(value, decimals = 18, precision = 6) {
  if (value === undefined || value === null) return '0';
  try {
    const formatted = formatUnits(value, decimals);
    const [whole, fraction = ''] = formatted.split('.');
    const trimmed = fraction.slice(0, precision).replace(/0+$/, '');
    return trimmed ? `${whole}.${trimmed}` : whole;
  } catch {
    return '0';
  }
}

function safeParseUnits(value, decimals) {
  if (!value || value === '.') return ZERO;
  try {
    return parseUnits(value, decimals);
  } catch {
    return null;
  }
}

export default function NdiLendingScreen() {
  const { address, isConnected } = useAccount();

  const [mode, setMode] = useState('deposit'); // 'deposit' | 'redeem'
  const [amount, setAmount] = useState('');
  const [slippageEnabled, setSlippageEnabled] = useState(false);
  const [slippageBps, setSlippageBps] = useState('50');
  const [toast, setToast] = useState(null);

  const assetAddress = useMemo(() => {
    const { data } = { data: undefined };
    return data;
  }, []);

  const {
    data: assetAddressData,
    isLoading: assetAddressLoading,
  } = useReadContract({
    address: NDI_VAULT_ADDRESS,
    abi: NDI_VAULT_ABI,
    functionName: 'asset',
    query: { enabled: Boolean(NDI_VAULT_ADDRESS) },
  });

  const resolvedAsset = assetAddressData || assetAddress;

  const {
    data: assetDecimalsData,
  } = useReadContract({
    address: resolvedAsset,
    abi: [
      {
        name: 'decimals',
        type: 'function',
        stateMutability: 'view',
        inputs: [],
        outputs: [{ name: '', type: 'uint8' }],
      },
    ],
    functionName: 'decimals',
    query: { enabled: Boolean(resolvedAsset) },
  });

  const assetDecimals = assetDecimalsData ?? 18;

  const {
    data: assetBalanceData,
    refetch: refetchAssetBalance,
  } = useBalance({
    address,
    token: resolvedAsset,
    query: { enabled: Boolean(address && resolvedAsset) },
  });

  const assetBalance = assetBalanceData?.value ?? ZERO;

  const {
    data: shareBalanceData,
    refetch: refetchShareBalance,
  } = useReadContract({
    address: NDI_VAULT_ADDRESS,
    abi: NDI_VAULT_ABI,
    functionName: 'balanceOf',
    args: address ? [address] : undefined,
    query: { enabled: Boolean(address && NDI_VAULT_ADDRESS) },
  });

  const shareBalance = shareBalanceData ?? ZERO;

  const {
    data: totalAssetsData,
  } = useReadContract({
    address: NDI_VAULT_ADDRESS,
    abi: NDI_VAULT_ABI,
    functionName: 'totalAssets',
    query: { enabled: Boolean(NDI_VAULT_ADDRESS) },
  });

  const {
    data: totalSupplyData,
  } = useReadContract({
    address: NDI_VAULT_ADDRESS,
    abi: NDI_VAULT_ABI,
    functionName: 'totalSupply',
    query: { enabled: Boolean(NDI_VAULT_ADDRESS) },
  });

  const totalAssets = totalAssetsData ?? ZERO;
  const totalSupply = totalSupplyData ?? ZERO;

  const {
    data: sharePriceData,
  } = useReadContract({
    address: NDI_VAULT_ADDRESS,
    abi: NDI_VAULT_ABI,
    functionName: 'convertToAssets',
    args: [parseUnits('1', 18)],
    query: { enabled: Boolean(NDI_VAULT_ADDRESS) },
  });

  const sharePrice = useMemo(() => {
    if (sharePriceData !== undefined) return sharePriceData;
    if (totalSupply > ZERO) {
      return (totalAssets * parseUnits('1', 18)) / totalSupply;
    }
    return parseUnits('1', 18);
  }, [sharePriceData, totalAssets, totalSupply]);

  const parsedAmount = useMemo(
    () => safeParseUnits(amount, mode === 'deposit' ? assetDecimals : 18),
    [amount, assetDecimals, mode],
  );

  const maxAmount = useMemo(() => {
    if (mode === 'deposit') return assetBalance;
    return shareBalance;
  }, [mode, assetBalance, shareBalance]);

  const maxAmountFormatted = useMemo(
    () => formatAmount(maxAmount, mode === 'deposit' ? assetDecimals : 18, 18),
    [maxAmount, mode, assetDecimals],
  );

  const slippageBpsValue = useMemo(() => {
    const parsed = Number(slippageBps);
    if (!Number.isFinite(parsed) || parsed < 0) return 0;
    return Math.min(Math.floor(parsed), 10000);
  }, [slippageBps]);

  const minSharesOut = useMemo(() => {
    if (!parsedAmount || parsedAmount === ZERO) return ZERO;
    if (!slippageEnabled) return ZERO;
    const bps = BigInt(slippageBpsValue);
    return (parsedAmount * (10000n - bps)) / 10000n;
  }, [parsedAmount, slippageEnabled, slippageBpsValue]);

  const {
    writeContract,
    data: txHash,
    isPending: isWritePending,
    error: writeError,
    reset: resetWrite,
  } = useWriteContract();

  const {
    isLoading: isConfirming,
    isSuccess: isConfirmed,
    error: receiptError,
  } = useWaitForTransactionReceipt({
    hash: txHash,
  });

  const isBusy = isWritePending || isConfirming;

  useEffect(() => {
    if (isConfirmed) {
      setToast({
        type: 'success',
        message:
          mode === 'deposit'
            ? 'Deposit confirmed. Vault shares received.'
            : 'Withdrawal confirmed. Assets redeemed.',
      });
      setAmount('');
      refetchAssetBalance?.();
      refetchShareBalance?.();
    }
  }, [isConfirmed, mode, refetchAssetBalance, refetchShareBalance]);

  useEffect(() => {
    if (writeError) {
      setToast({
        type: 'error',
        message: translateContractError(writeError),
      });
      resetWrite?.();
    }
  }, [writeError, resetWrite]);

  useEffect(() => {
    if (receiptError) {
      setToast({
        type: 'error',
        message: translateContractError(receiptError),
      });
    }
  }, [receiptError]);

  const handleMax = () => {
    setAmount(maxAmountFormatted);
  };

  const handleSubmit = (event) => {
    event.preventDefault();

    if (!isConnected || !address) {
      setToast({ type: 'error', message: 'Connect your wallet to continue.' });
      return;
    }

    if (parsedAmount === null) {
      setToast({ type: 'error', message: 'Enter a valid amount.' });
      return;
    }

    if (parsedAmount === ZERO) {
      setToast({ type: 'error', message: 'Amount must be greater than zero.' });
      return;
    }

    if (parsedAmount > maxAmount) {
      setToast({
        type: 'error',
        message:
          mode === 'deposit'
            ? 'Amount exceeds your available asset balance.'
            : 'Amount exceeds your available share balance.',
      });
      return;
    }

    try {
      if (mode === 'deposit') {
        writeContract({
          address: NDI_VAULT_ADDRESS,
          abi: NDI_VAULT_ABI,
          functionName: 'deposit',
          args: [parsedAmount, address],
        });
      } else {
        writeContract({
          address: NDI_VAULT_ADDRESS,
          abi: NDI_VAULT_ABI,
          functionName: 'redeem',
          args: [parsedAmount, address, address],
        });
      }
    } catch (error) {
      setToast({ type: 'error', message: translateContractError(error) });
    }
  };

  const sharePriceFormatted = formatAmount(sharePrice, assetDecimals, 6);
  const shareBalanceFormatted = formatAmount(shareBalance, 18, 6);
  const assetBalanceFormatted = formatAmount(assetBalance, assetDecimals, 6);

  return (
    <section className="ndi-lending-screen">
      <header className="ndi-lending-screen__header">
        <h1 className="ndi-lending-screen__title">Lending</h1>
        <p className="ndi-lending-screen__subtitle">
          Deposit assets to receive vault shares, or redeem shares to withdraw.
        </p>
      </header>

      <div className="ndi-lending-screen__stats">
        <div className="ndi-lending-screen__stat">
          <span className="ndi-lending-screen__stat-label">Share balance</span>
          <span className="ndi-lending-screen__stat-value">
            {shareBalanceFormatted}
          </span>
        </div>
        <div className="ndi-lending-screen__stat">
          <span className="ndi-lending-screen__stat-label">Share price</span>
          <span className="ndi-lending-screen__stat-value">
            {sharePriceFormatted}
          </span>
        </div>
        <div className="ndi-lending-screen__stat">
          <span className="ndi-lending-screen__stat-label">Asset balance</span>
          <span className="ndi-lending-screen__stat-value">
            {assetBalanceFormatted}
          </span>
        </div>
      </div>

      <div className="ndi-lending-screen__tabs" role="tablist">
        <button
          type="button"
          role="tab"
          aria-selected={mode === 'deposit'}
          className={`ndi-lending-screen__tab${
            mode === 'deposit' ? ' ndi-lending-screen__tab--active' : ''
          }`}
          onClick={() => setMode('deposit')}
          disabled={isBusy}
        >
          Deposit
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={mode === 'redeem'}
          className={`ndi-lending-screen__tab${
            mode === 'redeem' ? ' ndi-lending-screen__tab--active' : ''
          }`}
          onClick={() => setMode('redeem')}
          disabled={isBusy}
        >
          Withdraw
        </button>
      </div>

      <form className="ndi-lending-screen__form" onSubmit={handleSubmit}>
        <div className="ndi-lending-screen__amount">
          <NdiInput
            label={mode === 'deposit' ? 'Amount to deposit' : 'Shares to redeem'}
            value={amount}
            onChange={(event) => setAmount(event.target.value)}
            placeholder="0.0"
            inputMode="decimal"
            disabled={isBusy}
            suffix={
              <button
                type="button"
                className="ndi-lending-screen__max-button"
                onClick={handleMax}
                disabled={isBusy || maxAmount === ZERO}
              >
                MAX
              </button>
            }
          />
          <p className="ndi-lending-screen__hint">
            Available:{' '}
            {mode === 'deposit'
              ? assetBalanceFormatted
              : shareBalanceFormatted}
          </p>
        </div>

        <div className="ndi-lending-screen__slippage">
          <label className="ndi-lending-screen__slippage-toggle">
            <input
              type="checkbox"
              checked={slippageEnabled}
              onChange={(event) => setSlippageEnabled(event.target.checked)}
              disabled={isBusy}
            />
            <span>Set slippage limit</span>
          </label>

          {slippageEnabled && (
            <div className="ndi-lending-screen__slippage-input">
              <NdiInput
                label="Slippage (bps)"
                value={slippageBps}
                onChange={(event) => setSlippageBps(event.target.value)}
                placeholder="50"
                inputMode="numeric"
                disabled={isBusy}
              />
              {mode === 'deposit' && parsedAmount && parsedAmount > ZERO && (
                <p className="ndi-lending-screen__hint">
                  Minimum shares out: {formatAmount(minSharesOut, 18, 6)}
                </p>
              )}
            </div>
          )}
        </div>

        <button
          type="submit"
          className="ndi-lending-screen__submit"
          disabled={
            isBusy ||
            !isConnected ||
            assetAddressLoading ||
            parsedAmount === null ||
            parsedAmount === ZERO
          }
        >
          {isWritePending
            ? 'Confirm in wallet…'
            : isConfirming
            ? 'Waiting for confirmation…'
            : mode === 'deposit'
            ? 'Deposit'
            : 'Withdraw'}
        </button>
      </form>

      {toast && (
        <NdiToast
          type={toast.type}
          message={toast.message}
          onClose={() => setToast(null)}
        />
      )}
    </section>
  );
}