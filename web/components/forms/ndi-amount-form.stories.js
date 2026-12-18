import './ndi-deposit-form.js';
import './ndi-borrow-form.js';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

function form(tag, attrs, { fail = false } = {}) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) if (v !== undefined && v !== false) el.setAttribute(k, v === true ? '' : v);
  el.onSubmit = async () => {
    await wait(800);
    if (fail) throw new Error('execution reverted: insufficient liquidity');
  };
  return el;
}

export default {
  title: 'Forms/Amount forms',
};

export const Deposit = {
  args: { token: 'XLM', balance: '250.5', fail: false, disabled: false },
  render: ({ token, balance, fail, disabled }) => form('ndi-deposit-form', { token, balance, disabled }, { fail }),
};

export const DepositFails = { ...Deposit, args: { ...Deposit.args, fail: true } };

export const Borrow = {
  args: {
    token: 'USDC', price: '1', collateralValue: '1000', debtValue: '200', liquidationThreshold: '0.8',
    minHealthFactor: '1.1', fail: false,
  },
  render: ({ token, price, collateralValue, debtValue, liquidationThreshold, minHealthFactor, fail }) =>
    form('ndi-borrow-form', {
      token,
      price,
      'collateral-value': collateralValue,
      'debt-value': debtValue,
      'liquidation-threshold': liquidationThreshold,
      'min-health-factor': minHealthFactor,
    }, { fail }),
};

export const BorrowNearLimit = { ...Borrow, args: { ...Borrow.args, debtValue: '700' } };
