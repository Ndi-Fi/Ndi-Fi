import { useCallback, useEffect, useMemo, useState } from 'react';
import { ethers } from 'ethers';

const LENDING_ABI = [
  'function getLoan(address borrower) view returns (tuple(address borrower, uint256 principal, uint256 accruedInterest, uint256 collateralAmount, uint256 collateralPrice, uint256 healthFactor, uint256 lastAccrualTime, bool active))',
  'function getCollateral(address borrower) view returns (uint256)',
  'function getAccruedInterest(address borrower) view returns (uint256)',
  'function getHealthFactor(address borrower) view returns (uint256)',
  'function getLoanCount() view returns (uint256)',
  'function getBorrowerAt(uint256 index) view returns (address)',
  'function repay(uint256 amount) returns (bool)',
  'function repayFull() returns (bool)',
  'function liquidate(address borrower) returns (bool)',
  'function collateralRatioThreshold() view returns (uint256)',
];

const ERC20_ABI = [
  'function approve(address spender, uint256 amount) returns (bool)',
  'function allowance(address owner, address spender) view returns (uint256)',
  'function balanceOf(address account) view returns (uint256)',
  'function decimals() view returns (uint8)',
];

const DEFAULT_COLLATERAL_RATIO_THRESHOLD = ethers.utils.parseUnits('1.5', 18);
const HEALTH_FACTOR_PRECISION = ethers.utils.parseUnits('1', 18);

function resolveLendingAddress(registry) {
  if (!registry) return null;
  if (typeof registry === 'string') return registry;
  if (typeof registry.getAddress === 'function') {
    return registry.getAddress('NdiFiLending') || registry.getAddress('lending') || null;
  }
  return (
    registry.NdiFiLending ||
    registry.ndifiLending ||
    registry.lending ||
    registry.LENDING ||
    null
  );
}

function resolveDebtTokenAddress(registry) {
  if (!registry || typeof registry === 'string') return null;
  if (typeof registry.getAddress === 'function') {
    return registry.getAddress('NdiFiDebtToken') || registry.getAddress('debtToken') || null;
  }
  return (
    registry.NdiFiDebtToken ||
    registry.ndifiDebtToken ||
    registry.debtToken ||
    registry.DEBT_TOKEN ||
    null
  );
}

function resolveCollateralTokenAddress(registry) {
  if (!registry || typeof registry === 'string') return null;
  if (typeof registry.getAddress === 'function') {
    return registry.getAddress('NdiFiCollateralToken') || registry.getAddress('collateralToken') || null;
  }
  return (
    registry.NdiFiCollateralToken ||
    registry.ndifiCollateralToken ||
    registry.collateralToken ||
    registry.COLLATERAL_TOKEN ||
    null
  );
}

function normalizeLoan(raw) {
  if (!raw) return null;
  const principal = raw.principal ?? raw[1] ?? ethers.BigNumber.from(0);
  const accruedInterest = raw.accruedInterest ?? raw[2] ?? ethers.BigNumber.from(0);
  const collateralAmount = raw.collateralAmount ?? raw[3] ?? ethers.BigNumber.from(0);
  const collateralPrice = raw.collateralPrice ?? raw[4] ?? ethers.BigNumber.from(0);
  const healthFactor = raw.healthFactor ?? raw[5] ?? ethers.BigNumber.from(0);
  const lastAccrualTime = raw.lastAccrualTime ?? raw[6] ?? ethers.BigNumber.from(0);
  const active = raw.active ?? raw[7] ?? false;
  const borrower = raw.borrower ?? raw[0] ?? null;

  const totalDebt = ethers.BigNumber.from(principal).add(ethers.BigNumber.from(accruedInterest));

  return {
    borrower,
    principal: ethers.BigNumber.from(principal),
    accruedInterest: ethers.BigNumber.from(accruedInterest),
    totalDebt,
    collateralAmount: ethers.BigNumber.from(collateralAmount),
    collateralPrice: ethers.BigNumber.from(collateralPrice),
    healthFactor: ethers.BigNumber.from(healthFactor),
    lastAccrualTime: ethers.BigNumber.from(lastAccrualTime),
    active: Boolean(active),
  };
}

function isLiquidatable(loan, threshold) {
  if (!loan || !loan.active) return false;
  if (loan.totalDebt.isZero()) return false;
  if (loan.healthFactor && !loan.healthFactor.isZero()) {
    return loan.healthFactor.lt(HEALTH_FACTOR_PRECISION);
  }
  if (loan.collateralAmount.isZero() || loan.collateralPrice.isZero()) return true;
  const collateralValue = loan.collateralAmount.mul(loan.collateralPrice);
  const required = loan.totalDebt.mul(threshold || DEFAULT_COLLATERAL_RATIO_THRESHOLD);
  return collateralValue.lt(required);
}

export function createLendingClient({ provider, signer, registry, lendingAddress } = {}) {
  const resolvedAddress = lendingAddress || resolveLendingAddress(registry);
  if (!resolvedAddress) {
    throw new Error('NdiFiLending address not found in contract registry');
  }
  const readProvider = provider || signer || null;
  if (!readProvider) {
    throw new Error('A provider or signer is required');
  }

  const lendingRead = new ethers.Contract(resolvedAddress, LENDING_ABI, readProvider);
  const lendingWrite = signer
    ? new ethers.Contract(resolvedAddress, LENDING_ABI, signer)
    : null;

  const debtTokenAddress = resolveDebtTokenAddress(registry);
  const collateralTokenAddress = resolveCollateralTokenAddress(registry);

  const debtTokenRead = debtTokenAddress
    ? new ethers.Contract(debtTokenAddress, ERC20_ABI, readProvider)
    : null;
  const debtTokenWrite = debtTokenAddress && signer
    ? new ethers.Contract(debtTokenAddress, ERC20_ABI, signer)
    : null;

  const collateralTokenRead = collateralTokenAddress
    ? new ethers.Contract(collateralTokenAddress, ERC20_ABI, readProvider)
    : null;

  async function getSignerAddress() {
    if (!signer) throw new Error('Signer is required for write operations');
    if (typeof signer.getAddress === 'function') return signer.getAddress();
    return signer.address;
  }

  async function fetchLoan(borrower) {
    const raw = await lendingRead.getLoan(borrower);
    return normalizeLoan(raw);
  }

  async function fetchCollateral(borrower) {
    if (typeof lendingRead.getCollateral === 'function') {
      const amount = await lendingRead.getCollateral(borrower);
      return ethers.BigNumber.from(amount);
    }
    const loan = await fetchLoan(borrower);
    return loan ? loan.collateralAmount : ethers.BigNumber.from(0);
  }

  async function fetchAccruedInterest(borrower) {
    if (typeof lendingRead.getAccruedInterest === 'function') {
      const interest = await lendingRead.getAccruedInterest(borrower);
      return ethers.BigNumber.from(interest);
    }
    const loan = await fetchLoan(borrower);
    return loan ? loan.accruedInterest : ethers.BigNumber.from(0);
  }

  async function fetchHealthFactor(borrower) {
    if (typeof lendingRead.getHealthFactor === 'function') {
      const hf = await lendingRead.getHealthFactor(borrower);
      return ethers.BigNumber.from(hf);
    }
    const loan = await fetchLoan(borrower);
    return loan ? loan.healthFactor : ethers.BigNumber.from(0);
  }

  async function fetchThreshold() {
    if (typeof lendingRead.collateralRatioThreshold === 'function') {
      try {
        const t = await lendingRead.collateralRatioThreshold();
        return ethers.BigNumber.from(t);
      } catch (_) {
        return DEFAULT_COLLATERAL_RATIO_THRESHOLD;
      }
    }
    return DEFAULT_COLLATERAL_RATIO_THRESHOLD;
  }

  async function fetchLoanState(borrower) {
    const [loan, collateral, accruedInterest, healthFactor] = await Promise.all([
      fetchLoan(borrower),
      fetchCollateral(borrower),
      fetchAccruedInterest(borrower),
      fetchHealthFactor(borrower),
    ]);
    return {
      loan,
      collateral,
      accruedInterest,
      healthFactor,
      totalDebt: loan ? loan.totalDebt : ethers.BigNumber.from(0),
    };
  }

  async function ensureAllowance(amount) {
    if (!debtTokenWrite || !debtTokenRead) return;
    const owner = await getSignerAddress();
    const current = await debtTokenRead.allowance(owner, resolvedAddress);
    if (ethers.BigNumber.from(current).lt(amount)) {
      const tx = await debtTokenWrite.approve(resolvedAddress, amount);
      if (tx && typeof tx.wait === 'function') await tx.wait();
    }
  }

  async function buildRepayCall({ borrower, amount, full = false } = {}) {
    if (!lendingWrite) throw new Error('Signer is required to repay');
    const target = borrower || (await getSignerAddress());
    const state = await fetchLoanState(target);
    const totalDebt = state.totalDebt;

    if (!state.loan || !state.loan.active || totalDebt.isZero()) {
      throw new Error('No active loan to repay');
    }

    const isFull = full || (amount != null && ethers.BigNumber.from(amount).gte(totalDebt));
    const repayAmount = isFull ? totalDebt : ethers.BigNumber.from(amount);

    if (repayAmount.lte(0)) throw new Error('Repay amount must be greater than zero');
    if (repayAmount.gt(totalDebt)) throw new Error('Repay amount exceeds total debt');

    await ensureAllowance(repayAmount);

    const send = async () => {
      const tx = isFull
        ? await lendingWrite.repayFull()
        : await lendingWrite.repay(repayAmount);
      const receipt = tx && typeof tx.wait === 'function' ? await tx.wait() : tx;
      const refreshed = await fetchLoanState(target);
      return {
        tx,
        receipt,
        amount: repayAmount,
        full: isFull,
        state: refreshed,
      };
    };

    return {
      borrower: target,
      amount: repayAmount,
      full: isFull,
      totalDebt,
      accruedInterest: state.accruedInterest,
      send,
    };
  }

  async function buildLiquidateCall({ borrower } = {}) {
    if (!lendingWrite) throw new Error('Signer is required to liquidate');
    if (!borrower) throw new Error('Borrower address is required to liquidate');

    const threshold = await fetchThreshold();
    const state = await fetchLoanState(borrower);

    if (!state.loan || !state.loan.active) {
      throw new Error('Loan is not active');
    }
    if (!isLiquidatable(state.loan, threshold)) {
      throw new Error('Loan is not liquidatable');
    }

    const send = async () => {
      const tx = await lendingWrite.liquidate(borrower);
      const receipt = tx && typeof tx.wait === 'function' ? await tx.wait() : tx;
      const refreshed = await fetchLoanState(borrower);
      return {
        tx,
        receipt,
        borrower,
        state: refreshed,
      };
    };

    return {
      borrower,
      totalDebt: state.totalDebt,
      collateral: state.collateral,
      healthFactor: state.healthFactor,
      send,
    };
  }

  async function listLiquidatableLoans() {
    const threshold = await fetchThreshold();
    const count = await lendingRead.getLoanCount();
    const total = ethers.BigNumber.from(count).toNumber();
    const borrowers = [];

    for (let i = 0; i < total; i += 1) {
      const borrower = await lendingRead.getBorrowerAt(i);
      borrowers.push(borrower);
    }

    const states = await Promise.all(
      borrowers.map(async (borrower) => {
        try {
          const state = await fetchLoanState(borrower);
          return { borrower, ...state };
        } catch (_) {
          return null;
        }
      })
    );

    return states
      .filter((entry) => entry && isLiquidatable(entry.loan, threshold))
      .map((entry) => ({
        borrower: entry.borrower,
        loan: entry.loan,
        collateral: entry.collateral,
        totalDebt: entry.totalDebt,
        healthFactor: entry.healthFactor,
      }));
  }

  return {
    address: resolvedAddress,
    debtTokenAddress,
    collateralTokenAddress,
    fetchLoan,
    fetchCollateral,
    fetchAccruedInterest,
    fetchHealthFactor,
    fetchThreshold,
    fetchLoanState,
    buildRepayCall,
    buildLiquidateCall,
    listLiquidatableLoans,
    isLiquidatable,
  };
}

export function useLendingHooks({ provider, signer, registry, lendingAddress } = {}) {
  const client = useMemo(() => {
    if (!registry && !lendingAddress) return null;
    if (!provider && !signer) return null;
    try {
      return createLendingClient({ provider, signer, registry, lendingAddress });
    } catch (_) {
      return null;
    }
  }, [provider, signer, registry, lendingAddress]);

  const [loanState, setLoanState] = useState(null);
  const [liquidatableLoans, setLiquidatableLoans] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);

  const refreshLoan = useCallback(
    async (borrower) => {
      if (!client) return null;
      const target = borrower || (signer && (await signer.getAddress?.())) || null;
      if (!target) return null;
      const state = await client.fetchLoanState(target);
      setLoanState(state);
      return state;
    },
    [client, signer]
  );

  const refreshLiquidatable = useCallback(async () => {
    if (!client) return [];
    const list = await client.listLiquidatableLoans();
    setLiquidatableLoans(list);
    return list;
  }, [client]);

  const repay = useCallback(
    async ({ borrower, amount, full = false } = {}) => {
      if (!client) throw new Error('Lending client is not configured');
      setLoading(true);
      setError(null);
      try {
        const call = await client.buildRepayCall({ borrower, amount, full });
        const result = await call.send();
        setLoanState(result.state);
        return result;
      } catch (err) {
        setError(err);
        throw err;
      } finally {
        setLoading(false);
      }
    },
    [client]
  );

  const liquidate = useCallback(
    async ({ borrower } = {}) => {
      if (!client) throw new Error('Lending client is not configured');
      setLoading(true);
      setError(null);
      try {
        const call = await client.buildLiquidateCall({ borrower });
        const result = await call.send();
        await refreshLiquidatable();
        return result;
      } catch (err) {
        setError(err);
        throw err;
      } finally {
        setLoading(false);
      }
    },
    [client, refreshLiquidatable]
  );

  useEffect(() => {
    if (!client) return;
    let cancelled = false;
    (async () => {
      try {
        const list = await client.listLiquidatableLoans();
        if (!cancelled) setLiquidatableLoans(list);
      } catch (_) {
        // ignore initial load errors
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [client]);

  return {
    client,
    loanState,
    liquidatableLoans,
    loading,
    error,
    refreshLoan,
    refreshLiquidatable,
    repay,
    liquidate,
  };
}

export default useLendingHooks;