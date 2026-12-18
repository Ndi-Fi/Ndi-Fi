import { useMemo, useState } from 'react';
import { useAccount, useReadContract, useWriteContract, useWaitForTransactionReceipt } from 'wagmi';
import { formatUnits, parseUnits } from 'viem';
import NdiInput from '../common/ndi-input';
import NdiToast from '../common/ndi-toast';
import { NDI_LENDING_ABI, NDI_LENDING_ADDRESS } from '../../lib/ndi-lending';
import { useNdiTokens } from '../../lib/ndi-tokens';
import { useNdiPrices } from '../../lib/ndi-prices';
import { useNdiTranslations } from '../../lib/ndi-i18n';

const SAFE_HEALTH_FACTOR = 1.5;
const WAD = 10n ** 18n;

function toWad(value) {
  try {
    return parseUnits(value || '0', 18);
  } catch {
    return 0n;
  }
}

function formatWad(value, decimals = 4) {
  if (value === undefined || value === null) return '—';
  const num = Number(formatUnits(value, 18));
  if (!Number.isFinite(num)) return '—';
  return num.toLocaleString(undefined, { maximumFractionDigits: decimals });
}

function formatUsd(value, decimals = 2) {
  if (value === undefined || value === null) return '—';
  const num = Number(value);
  if (!Number.isFinite(num)) return '—';
  return num.toLocaleString(undefined, {
    style: 'currency',
    currency: 'USD',
    maximumFractionDigits: decimals,
  });
}

export default function NdiBorrowScreen() {
  const { address, isConnected } = useAccount();
  const { t } = useNdiTranslations();
  const { tokens } = useNdiTokens();
  const { getPrice } = useNdiPrices();

  const [collateralToken, setCollateralToken] = useState('');
  const [collateralAmount, setCollateralAmount] = useState('');
  const [borrowAmount, setBorrowAmount] = useState('');
  const [toast, setToast] = useState(null);

  const selectedToken = useMemo(
    () => tokens?.find((token) => token.address === collateralToken) || null,
    [tokens, collateralToken],
  );

  const { data: originationFeeBps } = useReadContract({
    address: NDI_LENDING_ADDRESS,
    abi: NDI_LENDING_ABI,
    functionName: 'originationFeeBps',
  });

  const { data: ltvBps } = useReadContract({
    address: NDI_LENDING_ADDRESS,
    abi: NDI_LENDING_ABI,
    functionName: 'ltvBps',
    args: selectedToken ? [selectedToken.address] : undefined,
    query: { enabled: Boolean(selectedToken) },
  });

  const { data: liquidationThresholdBps } = useReadContract({
    address: NDI_LENDING_ADDRESS,
    abi: NDI_LENDING_ABI,
    functionName: 'liquidationThresholdBps',
    args: selectedToken ? [selectedToken.address] : undefined,
    query: { enabled: Boolean(selectedToken) },
  });

  const { data: borrowToken } = useReadContract({
    address: NDI_LENDING_ADDRESS,
    abi: NDI_LENDING_ABI,
    functionName: 'borrowToken',
  });

  const { writeContract, data: txHash, isPending: isWritePending, error: writeError } =
    useWriteContract();

  const { isLoading: isConfirming, isSuccess: isConfirmed } = useWaitForTransactionReceipt({
    hash: txHash,
  });

  const collateralPrice = selectedToken ? getPrice(selectedToken.address) : null;
  const borrowPrice = borrowToken ? getPrice(borrowToken) : null;

  const collateralValueUsd = useMemo(() => {
    const amount = Number(collateralAmount || 0);
    if (!Number.isFinite(amount) || !collateralPrice) return 0;
    return amount * collateralPrice;
  }, [collateralAmount, collateralPrice]);

  const borrowValueUsd = useMemo(() => {
    const amount = Number(borrowAmount || 0);
    if (!Number.isFinite(amount) || !borrowPrice) return 0;
    return amount * borrowPrice;
  }, [borrowAmount, borrowPrice]);

  const originationFeeUsd = useMemo(() => {
    if (!originationFeeBps) return 0;
    return (borrowValueUsd * Number(originationFeeBps)) / 10000;
  }, [borrowValueUsd, originationFeeBps]);

  const impliedHealthFactor = useMemo(() => {
    if (!liquidationThresholdBps || borrowValueUsd <= 0) return null;
    const threshold = Number(liquidationThresholdBps) / 10000;
    const collateralWeighted = collateralValueUsd * threshold;
    if (collateralWeighted <= 0) return null;
    return collateralWeighted / borrowValueUsd;
  }, [collateralValueUsd, borrowValueUsd, liquidationThresholdBps]);

  const liquidationPrice = useMemo(() => {
    if (!liquidationThresholdBps || !selectedToken || !borrowPrice) return null;
    const amount = Number(collateralAmount || 0);
    if (!Number.isFinite(amount) || amount <= 0) return null;
    const threshold = Number(liquidationThresholdBps) / 10000;
    if (threshold <= 0) return null;
    return borrowValueUsd / (amount * threshold);
  }, [liquidationThresholdBps, selectedToken, borrowPrice, collateralAmount, borrowValueUsd]);

  const maxBorrowUsd = useMemo(() => {
    if (!ltvBps) return 0;
    return (collateralValueUsd * Number(ltvBps)) / 10000;
  }, [collateralValueUsd, ltvBps]);

  const exceedsLtv = borrowValueUsd > maxBorrowUsd && maxBorrowUsd > 0;
  const belowSafeBuffer =
    impliedHealthFactor !== null && impliedHealthFactor < SAFE_HEALTH_FACTOR;

  const canSubmit =
    isConnected &&
    Boolean(selectedToken) &&
    toWad(collateralAmount) > 0n &&
    toWad(borrowAmount) > 0n &&
    !exceedsLtv &&
    !belowSafeBuffer &&
    !isWritePending &&
    !isConfirming;

  const errorMessage = useMemo(() => {
    if (!writeError) return null;
    const message = writeError.message || '';
    if (/health/i.test(message)) return t('borrow.errors.healthFactor');
    if (/ltv|collateral/i.test(message)) return t('borrow.errors.ltv');
    if (/paused/i.test(message)) return t('borrow.errors.paused');
    if (/insufficient/i.test(message)) return t('borrow.errors.insufficient');
    if (/rejected|denied/i.test(message)) return t('borrow.errors.rejected');
    return t('borrow.errors.generic');
  }, [writeError, t]);

  const handleBorrow = () => {
    if (!canSubmit || !selectedToken) return;
    try {
      writeContract({
        address: NDI_LENDING_ADDRESS,
        abi: NDI_LENDING_ABI,
        functionName: 'borrow',
        args: [
          selectedToken.address,
          toWad(collateralAmount),
          toWad(borrowAmount),
        ],
      });
      setToast({ type: 'pending', message: t('borrow.toast.pending') });
    } catch (err) {
      setToast({ type: 'error', message: t('borrow.errors.generic') });
    }
  };

  if (isConfirmed && toast?.type === 'pending') {
    setToast({ type: 'success', message: t('borrow.toast.success') });
  }

  return (
    <div className="ndi-borrow-screen">
      <h1 className="ndi-borrow-screen__title">{t('borrow.title')}</h1>

      <div className="ndi-borrow-screen__field">
        <label className="ndi-borrow-screen__label" htmlFor="collateral-token">
          {t('borrow.collateralToken')}
        </label>
        <select
          id="collateral-token"
          className="ndi-borrow-screen__select"
          value={collateralToken}
          onChange={(event) => setCollateralToken(event.target.value)}
        >
          <option value="">{t('borrow.selectToken')}</option>
          {(tokens || []).map((token) => (
            <option key={token.address} value={token.address}>
              {token.symbol}
            </option>
          ))}
        </select>
      </div>

      <div className="ndi-borrow-screen__field">
        <label className="ndi-borrow-screen__label" htmlFor="collateral-amount">
          {t('borrow.collateralAmount')}
        </label>
        <NdiInput
          id="collateral-amount"
          type="number"
          min="0"
          step="any"
          value={collateralAmount}
          onChange={(event) => setCollateralAmount(event.target.value)}
          placeholder="0.0"
          suffix={selectedToken?.symbol}
        />
      </div>

      <div className="ndi-borrow-screen__field">
        <label className="ndi-borrow-screen__label" htmlFor="borrow-amount">
          {t('borrow.borrowAmount')}
        </label>
        <NdiInput
          id="borrow-amount"
          type="number"
          min="0"
          step="any"
          value={borrowAmount}
          onChange={(event) => setBorrowAmount(event.target.value)}
          placeholder="0.0"
          suffix={borrowToken ? t('borrow.lendingToken') : undefined}
        />
      </div>

      <div className="ndi-borrow-screen__summary">
        <div className="ndi-borrow-screen__row">
          <span>{t('borrow.collateralValue')}</span>
          <span>{formatUsd(collateralValueUsd)}</span>
        </div>
        <div className="ndi-borrow-screen__row">
          <span>{t('borrow.borrowValue')}</span>
          <span>{formatUsd(borrowValueUsd)}</span>
        </div>
        <div className="ndi-borrow-screen__row">
          <span>{t('borrow.maxBorrow')}</span>
          <span>{formatUsd(maxBorrowUsd)}</span>
        </div>
        <div className="ndi-borrow-screen__row">
          <span>{t('borrow.originationFee')}</span>
          <span>{formatUsd(originationFeeUsd)}</span>
        </div>
        <div className="ndi-borrow-screen__row">
          <span>{t('borrow.healthFactor')}</span>
          <span>
            {impliedHealthFactor !== null ? impliedHealthFactor.toFixed(2) : '—'}
          </span>
        </div>
        <div className="ndi-borrow-screen__row">
          <span>{t('borrow.liquidationPrice')}</span>
          <span>{liquidationPrice !== null ? formatUsd(liquidationPrice) : '—'}</span>
        </div>
      </div>

      {belowSafeBuffer && (
        <p className="ndi-borrow-screen__warning" role="alert">
          {t('borrow.warnings.healthBuffer', { buffer: SAFE_HEALTH_FACTOR })}
        </p>
      )}

      {exceedsLtv && (
        <p className="ndi-borrow-screen__warning" role="alert">
          {t('borrow.warnings.ltv')}
        </p>
      )}

      {errorMessage && (
        <p className="ndi-borrow-screen__error" role="alert">
          {errorMessage}
        </p>
      )}

      <button
        type="button"
        className="ndi-borrow-screen__submit"
        disabled={!canSubmit}
        onClick={handleBorrow}
      >
        {isWritePending || isConfirming
          ? t('borrow.submitting')
          : t('borrow.submit')}
      </button>

      {toast && (
        <NdiToast
          type={toast.type}
          message={toast.message}
          onClose={() => setToast(null)}
        />
      )}
    </div>
  );
}