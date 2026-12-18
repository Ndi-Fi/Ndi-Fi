import { describe, expect, it, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/dom';
import userEvent from '@testing-library/user-event';
import '../components/forms/ndi-deposit-form.js';
import { createErrorReporter, setErrorReporter } from '../errors/error-reporter.js';

function mount(attrs = {}) {
  const el = document.createElement('ndi-deposit-form');
  for (const [k, v] of Object.entries({ token: 'XLM', balance: '100', ...attrs })) el.setAttribute(k, v);
  document.body.append(el);
  return el;
}

describe('<ndi-deposit-form>', () => {
  it('submits a valid amount and confirms it', async () => {
    const el = mount();
    el.onSubmit = vi.fn(async () => {});
    const onDeposit = vi.fn();
    el.addEventListener('ndi-deposit', (e) => onDeposit(e.detail));

    await userEvent.type(screen.getByLabelText('Deposit amount'), '25.5');
    await userEvent.click(screen.getByRole('button', { name: 'Deposit' }));

    expect(await screen.findByRole('status')).toHaveTextContent('Deposited 25.5 XLM.');
    expect(el.onSubmit).toHaveBeenCalledWith('25.5');
    expect(onDeposit).toHaveBeenCalledWith({ amount: '25.5', token: 'XLM' });
    expect(screen.getByLabelText('Deposit amount')).toHaveValue('');
  });

  it('shows the available balance and fills it with Max', async () => {
    mount({ balance: '42.75' });
    expect(screen.getByText('Available balance: 42.75 XLM')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Use maximum balance' }));
    expect(screen.getByLabelText('Deposit amount')).toHaveValue('42.75');
  });

  it.each([
    ['', 'Enter an amount.'],
    ['abc', 'Enter a valid number'],
    ['0', 'greater than 0'],
    ['1.123456789', 'at most 7 decimal places'],
    ['150', 'more than your balance of 100 XLM'],
  ])('rejects %j', async (value, message) => {
    const el = mount();
    el.onSubmit = vi.fn();
    const input = screen.getByLabelText('Deposit amount');
    if (value) await userEvent.type(input, value);
    await userEvent.click(screen.getByRole('button', { name: 'Deposit' }));

    expect(screen.getByRole('alert')).toHaveTextContent(message);
    expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(input).toHaveFocus();
    expect(el.onSubmit).not.toHaveBeenCalled();
  });

  it('clears the error once the user edits the amount', async () => {
    mount();
    await userEvent.click(screen.getByRole('button', { name: 'Deposit' }));
    expect(screen.getByRole('alert')).toBeVisible();
    await userEvent.type(screen.getByLabelText('Deposit amount'), '1');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByLabelText('Deposit amount')).not.toHaveAttribute('aria-invalid');
  });

  it('disables the form while the transaction is pending', async () => {
    const el = mount();
    let finish;
    el.onSubmit = () => new Promise((resolve) => { finish = resolve; });
    await userEvent.type(screen.getByLabelText('Deposit amount'), '5');
    await userEvent.click(screen.getByRole('button', { name: 'Deposit' }));

    const pending = screen.getByRole('button', { name: 'Depositing…' });
    expect(pending).toBeDisabled();
    expect(screen.getByLabelText('Deposit amount')).toBeDisabled();
    finish();
    await screen.findByRole('button', { name: 'Deposit' });
  });

  it('shows a friendly error and reports it when the transaction fails', async () => {
    const transport = vi.fn(async () => {});
    setErrorReporter(createErrorReporter({ endpoint: 'https://errors.example/ingest', transport }));
    const el = mount();
    el.onSubmit = vi.fn(async () => {
      throw new Error('User rejected the request.');
    });

    await userEvent.type(screen.getByLabelText('Deposit amount'), '5');
    await userEvent.click(screen.getByRole('button', { name: 'Deposit' }));

    expect(await screen.findByRole('alert')).not.toBeEmptyDOMElement();
    expect(screen.getByLabelText('Deposit amount')).toHaveValue('5');
    await waitFor(() => expect(transport).toHaveBeenCalledOnce());
    expect(transport.mock.calls[0][1].context).toEqual({ source: 'ndi-deposit-form' });
  });

  it('respects the disabled attribute', () => {
    mount({ disabled: '' });
    expect(screen.getByRole('button', { name: 'Deposit' })).toBeDisabled();
    expect(screen.getByLabelText('Deposit amount')).toBeDisabled();
  });
});
