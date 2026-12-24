import test from 'node:test';
import assert from 'node:assert/strict';

import {
  useRepayLoan,
  useLiquidateLoan,
  calculateRepayAmounts,
  filterLiquidatableLoans,
  encodeRepayAndSeize,
} from './lending-hooks.js';

// ---------------------------------------------------------------------------
// Test helpers: fake provider / signer / contract plumbing
// ---------------------------------------------------------------------------

function createFakeProvider(overrides = {}) {
  const calls = [];
  const provider = {
    calls,
    async call(tx) {
      calls.push(tx);
      if (overrides.call) return overrides.call(tx);
      return { data: '0x' };
    },
    async getBlockNumber() {
      if (overrides.getBlockNumber) return overrides.getBlockNumber();
      return 1234;
    },
  };
  return provider;
}

function createFakeSigner(overrides = {}) {
  const sent = [];
  const signer = {
    sent,
    async sendTransaction(tx) {
      sent.push(tx);
      if (overrides.sendTransaction) return overrides.sendTransaction(tx);
      return { hash: '0xdeadbeef', wait: async () => ({ status: 1 }) };
    },
    async getAddress() {
      if (overrides.getAddress) return overrides.getAddress();
      return '0x00000000000000000000000000000000000000aa';
    },
  };
  return signer;
}

function createFakeContract(overrides = {}) {
  const calls = [];
  const contract = {
    calls,
    async repayLoan(loanId, amount, opts) {
      calls.push({ fn: 'repayLoan', loanId, amount, opts });
      if (overrides.repayLoan) return overrides.repayLoan(loanId, amount, opts);
      return { hash: '0xrepay' };
    },
    async liquidateLoan(loanId, repayAmount, opts) {
      calls.push({ fn: 'liquidateLoan', loanId, repayAmount, opts });
      if (overrides.liquidateLoan) return overrides.liquidateLoan(loanId, repayAmount, opts);
      return { hash: '0xliquidate' };
    },
    async getLoan(loanId) {
      calls.push({ fn: 'getLoan', loanId });
      if (overrides.getLoan) return overrides.getLoan(loanId);
      return null;
    },
    async getCollateral(loanId) {
      calls.push({ fn: 'getCollateral', loanId });
      if (overrides.getCollateral) return overrides.getCollateral(loanId);
      return null;
    },
  };
  return contract;
}

function createFakeLoan(overrides = {}) {
  return {
    id: '1',
    principal: 1000n,
    interestRateBps: 1000n, // 10%
    accruedInterest: 100n,
    collateralAmount: 2000n,
    collateralPrice: 1n,
    status: 'active',
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// calculateRepayAmounts
// ---------------------------------------------------------------------------

test('calculateRepayAmounts computes full repayment including accrued interest', () => {
  const loan = createFakeLoan({ principal: 1000n, accruedInterest: 100n });
  const result = calculateRepayAmounts(loan, { mode: 'full' });

  assert.equal(result.principal, 1000n);
  assert.equal(result.interest, 100n);
  assert.equal(result.total, 1100n);
  assert.equal(result.isFull, true);
});

test('calculateRepayAmounts computes partial repayment with proportional interest', () => {
  const loan = createFakeLoan({ principal: 1000n, accruedInterest: 100n });
  const result = calculateRepayAmounts(loan, { mode: 'partial', amount: 500n });

  assert.equal(result.principal, 500n);
  assert.equal(result.interest, 50n);
  assert.equal(result.total, 550n);
  assert.equal(result.isFull, false);
});

test('calculateRepayAmounts clamps partial amount to outstanding principal', () => {
  const loan = createFakeLoan({ principal: 1000n, accruedInterest: 100n });
  const result = calculateRepayAmounts(loan, { mode: 'partial', amount: 5000n });

  assert.equal(result.principal, 1000n);
  assert.equal(result.interest, 100n);
  assert.equal(result.total, 1100n);
  assert.equal(result.isFull, true);
});

test('calculateRepayAmounts handles zero accrued interest', () => {
  const loan = createFakeLoan({ principal: 1000n, accruedInterest: 0n });
  const result = calculateRepayAmounts(loan, { mode: 'full' });

  assert.equal(result.principal, 1000n);
  assert.equal(result.interest, 0n);
  assert.equal(result.total, 1000n);
});

test('calculateRepayAmounts rejects negative or zero partial amounts', () => {
  const loan = createFakeLoan();
  assert.throws(() => calculateRepayAmounts(loan, { mode: 'partial', amount: 0n }));
  assert.throws(() => calculateRepayAmounts(loan, { mode: 'partial', amount: -5n }));
});

// ---------------------------------------------------------------------------
// filterLiquidatableLoans
// ---------------------------------------------------------------------------

test('filterLiquidatableLoans returns only under-collateralized active loans', () => {
  const loans = [
    // healthy: collateral value 2000 >= debt 1100
    createFakeLoan({ id: '1', principal: 1000n, accruedInterest: 100n, collateralAmount: 2000n, collateralPrice: 1n }),
    // unhealthy: collateral value 500 < debt 1100
    createFakeLoan({ id: '2', principal: 1000n, accruedInterest: 100n, collateralAmount: 500n, collateralPrice: 1n }),
    // unhealthy but already repaid
    createFakeLoan({ id: '3', principal: 1000n, accruedInterest: 100n, collateralAmount: 100n, collateralPrice: 1n, status: 'repaid' }),
    // unhealthy but liquidated
    createFakeLoan({ id: '4', principal: 1000n, accruedInterest: 100n, collateralAmount: 100n, collateralPrice: 1n, status: 'liquidated' }),
  ];

  const result = filterLiquidatableLoans(loans);
  assert.deepEqual(result.map((l) => l.id), ['2']);
});

test('filterLiquidatableLoans respects custom liquidation threshold', () => {
  const loans = [
    // collateral value 1200, debt 1100 -> ratio ~1.09
    createFakeLoan({ id: '1', principal: 1000n, accruedInterest: 100n, collateralAmount: 1200n, collateralPrice: 1n }),
  ];

  // threshold 1.2 => 1200 < 1100*1.2=1320 => liquidatable
  const result = filterLiquidatableLoans(loans, { thresholdBps: 12000n });
  assert.deepEqual(result.map((l) => l.id), ['1']);

  // threshold 1.0 => 1200 >= 1100 => healthy
  const healthy = filterLiquidatableLoans(loans, { thresholdBps: 10000n });
  assert.deepEqual(healthy.map((l) => l.id), []);
});

test('filterLiquidatableLoans returns empty array for empty input', () => {
  assert.deepEqual(filterLiquidatableLoans([]), []);
});

// ---------------------------------------------------------------------------
// encodeRepayAndSeize
// ---------------------------------------------------------------------------

test('encodeRepayAndSeize encodes repay-and-seize call data', () => {
  const encoded = encodeRepayAndSeize('42', 1100n);
  assert.equal(typeof encoded, 'string');
  assert.ok(encoded.startsWith('0x'));
  // deterministic encoding: same inputs -> same output
  assert.equal(encoded, encodeRepayAndSeize('42', 1100n));
  // different loan id -> different output
  assert.notEqual(encoded, encodeRepayAndSeize('43', 1100n));
  // different amount -> different output
  assert.notEqual(encoded, encodeRepayAndSeize('42', 1200n));
});

test('encodeRepayAndSeize rejects invalid inputs', () => {
  assert.throws(() => encodeRepayAndSeize('', 1100n));
  assert.throws(() => encodeRepayAndSeize('42', 0n));
  assert.throws(() => encodeRepayAndSeize('42', -1n));
});

// ---------------------------------------------------------------------------
// useRepayLoan hook
// ---------------------------------------------------------------------------

test('useRepayLoan performs full repayment and refreshes state', async () => {
  const provider = createFakeProvider();
  const signer = createFakeSigner();
  const contract = createFakeContract();
  const loan = createFakeLoan({ id: '1', principal: 1000n, accruedInterest: 100n });

  let refreshCount = 0;
  const refresh = async () => {
    refreshCount += 1;
  };

  const repay = useRepayLoan({ provider, signer, contract, refresh });
  const result = await repay({ loan, mode: 'full' });

  assert.equal(result.principal, 1000n);
  assert.equal(result.interest, 100n);
  assert.equal(result.total, 1100n);

  const repayCall = contract.calls.find((c) => c.fn === 'repayLoan');
  assert.ok(repayCall, 'repayLoan should be called');
  assert.equal(repayCall.loanId, '1');
  assert.equal(repayCall.amount, 1100n);

  assert.equal(refreshCount, 1, 'refresh should be invoked once after success');
});

test('useRepayLoan performs partial repayment with proportional interest', async () => {
  const provider = createFakeProvider();
  const signer = createFakeSigner();
  const contract = createFakeContract();
  const loan = createFakeLoan({ id: '7', principal: 1000n, accruedInterest: 100n });

  let refreshCount = 0;
  const refresh = async () => {
    refreshCount += 1;
  };

  const repay = useRepayLoan({ provider, signer, contract, refresh });
  const result = await repay({ loan, mode: 'partial', amount: 400n });

  assert.equal(result.principal, 400n);
  assert.equal(result.interest, 40n);
  assert.equal(result.total, 440n);

  const repayCall = contract.calls.find((c) => c.fn === 'repayLoan');
  assert.equal(repayCall.loanId, '7');
  assert.equal(repayCall.amount, 440n);
  assert.equal(refreshCount, 1);
});

test('useRepayLoan propagates errors and does not refresh on failure', async () => {
  const provider = createFakeProvider();
  const signer = createFakeSigner();
  const contract = createFakeContract({
    repayLoan: async () => {
      throw new Error('insufficient allowance');
    },
  });
  const loan = createFakeLoan({ id: '1' });

  let refreshCount = 0;
  const refresh = async () => {
    refreshCount += 1;
  };

  const repay = useRepayLoan({ provider, signer, contract, refresh });

  await assert.rejects(() => repay({ loan, mode: 'full' }), /insufficient allowance/);
  assert.equal(refreshCount, 0, 'refresh must not be invoked when transaction fails');
});

test('useRepayLoan requires a loan', async () => {
  const provider = createFakeProvider();
  const signer = createFakeSigner();
  const contract = createFakeContract();

  const repay = useRepayLoan({ provider, signer, contract, refresh: async () => {} });
  await assert.rejects(() => repay({ loan: null, mode: 'full' }));
});

// ---------------------------------------------------------------------------
// useLiquidateLoan hook
// ---------------------------------------------------------------------------

test('useLiquidateLoan triggers repay-and-seize and refreshes state', async () => {
  const provider = createFakeProvider();
  const signer = createFakeSigner();
  const contract = createFakeContract();
  const loan = createFakeLoan({
    id: '9',
    principal: 1000n,
    accruedInterest: 100n,
    collateralAmount: 500n,
    collateralPrice: 1n,
  });

  let refreshCount = 0;
  const refresh = async () => {
    refreshCount += 1;
  };

  const liquidate = useLiquidateLoan({ provider, signer, contract, refresh });
  const result = await liquidate({ loan });

  assert.equal(result.loanId, '9');
  assert.equal(result.repayAmount, 1100n);
  assert.equal(typeof result.data, 'string');
  assert.ok(result.data.startsWith('0x'));

  const liquidateCall = contract.calls.find((c) => c.fn === 'liquidateLoan');
  assert.ok(liquidateCall, 'liquidateLoan should be called');
  assert.equal(liquidateCall.loanId, '9');
  assert.equal(liquidateCall.repayAmount, 1100n);

  assert.equal(refreshCount, 1, 'refresh should be invoked once after success');
});

test('useLiquidateLoan rejects healthy loans', async () => {
  const provider = createFakeProvider();
  const signer = createFakeSigner();
  const contract = createFakeContract();
  const healthyLoan = createFakeLoan({
    id: '10',
    principal: 1000n,
    accruedInterest: 100n,
    collateralAmount: 5000n,
    collateralPrice: 1n,
  });

  let refreshCount = 0;
  const refresh = async () => {
    refreshCount += 1;
  };

  const liquidate = useLiquidateLoan({ provider, signer, contract, refresh });

  await assert.rejects(() => liquidate({ loan: healthyLoan }), /not liquidatable/i);
  assert.equal(contract.calls.filter((c) => c.fn === 'liquidateLoan').length, 0);
  assert.equal(refreshCount, 0);
});

test('useLiquidateLoan propagates errors and does not refresh on failure', async () => {
  const provider = createFakeProvider();
  const signer = createFakeSigner();
  const contract = createFakeContract({
    liquidateLoan: async () => {
      throw new Error('liquidation reverted');
    },
  });
  const loan = createFakeLoan({
    id: '11',
    principal: 1000n,
    accruedInterest: 100n,
    collateralAmount: 100n,
    collateralPrice: 1n,
  });

  let refreshCount = 0;
  const refresh = async () => {
    refreshCount += 1;
  };

  const liquidate = useLiquidateLoan({ provider, signer, contract, refresh });

  await assert.rejects(() => liquidate({ loan }), /liquidation reverted/);
  assert.equal(refreshCount, 0, 'refresh must not be invoked when transaction fails');
});

test('useLiquidateLoan requires a loan', async () => {
  const provider = createFakeProvider();
  const signer = createFakeSigner();
  const contract = createFakeContract();

  const liquidate = useLiquidateLoan({ provider, signer, contract, refresh: async () => {} });
  await assert.rejects(() => liquidate({ loan: null }));
});