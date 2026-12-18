import { describe, expect, it, vi } from 'vitest';
import { screen } from '@testing-library/dom';
import userEvent from '@testing-library/user-event';
import '../components/forms/ndi-borrow-form.js';
import { healthFactor, maxBorrowable, parseAmount } from '../components/forms/amount.js';

// $1,000 collateral at an 80% threshold with $200 debt: HF 4.00.
// Limit at HF 1.1: 1000*0.8/1.1 - 200 = 527.2727272 USDC.
function mount(attrs = {}) {
  const el = document.createElement('ndi-borrow-form');
  const defaults = {
    token: 'USDC', price: '1', 'collateral-value': '1000', 'debt-value': '200', 'liquidation-threshold': '0.8',
  };
  for (const [k, v] of Object.entries({ ...defaults, ...attrs })) el.setAttribute(k, v);
  document.body.append(el);
  return el;
}

describe('<ndi-borrow-form>', () => {
  it('previews the health factor as the amount changes', async () => {
    mount();
    expect(screen.getByText('Health factor after borrowing: 4.00')).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText('Borrow amount'), '200');
    expect(screen.getByText('Health factor after borrowing: 2.00')).toBeInTheDocument();
  });

  it('shows the borrow limit for the minimum health factor', () => {
    mount();
    expect(screen.getByText('Available borrow limit: 527.2727272 USDC')).toBeInTheDocument();
  });

  it('submits a safe borrow', async () => {
    const el = mount();
    el.onSubmit = vi.fn(async () => {});
    const onBorrow = vi.fn();
    el.addEventListener('ndi-borrow', (e) => onBorrow(e.detail));

    await userEvent.type(screen.getByLabelText('Borrow amount'), '100');
    await userEvent.click(screen.getByRole('button', { name: 'Borrow' }));

    expect(await screen.findByRole('status')).toHaveTextContent('Borrowed 100 USDC.');
    expect(el.onSubmit).toHaveBeenCalledWith('100');
    expect(onBorrow).toHaveBeenCalledWith({ amount: '100', token: 'USDC' });
  });

  it('refuses a borrow above the limit and flags the risk', async () => {
    const el = mount();
    el.onSubmit = vi.fn();
    await userEvent.type(screen.getByLabelText('Borrow amount'), '600');
    expect(el).toHaveAttribute('data-risky');

    await userEvent.click(screen.getByRole('button', { name: 'Borrow' }));

    expect(screen.getByRole('alert')).toHaveTextContent('more than your borrow limit');
    expect(el.onSubmit).not.toHaveBeenCalled();
  });

  it('refuses a borrow that would break a custom minimum health factor', async () => {
    const el = mount({ 'min-health-factor': '2' });
    el.onSubmit = vi.fn();
    await userEvent.type(screen.getByLabelText('Borrow amount'), '250');
    await userEvent.click(screen.getByRole('button', { name: 'Borrow' }));
    expect(screen.getByRole('alert')).toHaveTextContent('more than your borrow limit of 200 USDC');
    expect(el.onSubmit).not.toHaveBeenCalled();
  });

  it('caps the limit by pool liquidity and fills it with Max', async () => {
    mount({ liquidity: '50' });
    expect(screen.getByText('Available borrow limit: 50 USDC')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Use maximum borrow limit' }));
    expect(screen.getByLabelText('Borrow amount')).toHaveValue('50');
  });

  it('accounts for the token price', () => {
    mount({ token: 'XLM', price: '0.5' });
    expect(screen.getByText('Available borrow limit: 1,054.5454545 XLM')).toBeInTheDocument();
  });

  it('updates when the position changes', () => {
    const el = mount();
    el.setAttribute('debt-value', '0');
    expect(screen.getByText('Health factor after borrowing: ∞')).toBeInTheDocument();
  });
});

describe('amount helpers', () => {
  it('computes health factor and borrow capacity', () => {
    expect(healthFactor({ collateralValue: 1000, debtValue: 400, liquidationThreshold: 0.8 })).toBe(2);
    expect(healthFactor({ collateralValue: 1000, debtValue: 0, liquidationThreshold: 0.8 })).toBe(Infinity);
    expect(maxBorrowable({
      collateralValue: 1000, debtValue: 900, liquidationThreshold: 0.8, price: 1, minHealthFactor: 1.1,
    })).toBe(0);
  });

  it('accepts thousands separators', () => {
    expect(parseAmount('1,000.5')).toEqual({ ok: true, value: '1000.5', amount: 1000.5 });
  });
});
