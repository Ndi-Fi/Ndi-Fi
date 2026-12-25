/** Data states, slippage and toasts of the vault and borrow views, with wagmi mocked. */
import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS, updateSettings } from '@/lib/settings';
import { renderWithProviders } from '@/test/render';
import { BorrowScreen } from './BorrowScreen';
import { VaultDepositWithdraw } from './VaultDepositWithdraw';

const ONE = 10n ** 18n;
const user = '0x00000000000000000000000000000000000000aa';
const contract = '0x00000000000000000000000000000000000000bb';
const HASH = `0x${'1'.repeat(64)}`;

type Read = { data?: unknown; error?: Error; isLoading?: boolean };
const chain = vi.hoisted(() => ({
  reads: {} as Record<string, unknown>,
  /** What refetch returns, when it differs from the rendered value. */
  fresh: {} as Record<string, unknown>,
  refetch: vi.fn(),
  write: vi.fn(),
  writeError: null as Error | null,
  receipt: {} as Record<string, unknown>,
}));

vi.mock('wagmi', async () => {
  const { useState } = await import('react');
  return {
    useAccount: () => ({
      address: user,
      chain: { blockExplorers: { default: { url: 'https://explorer.test' } } },
    }),
    useReadContract: ({ functionName, query }: any) => {
      const read = (query?.enabled === false ? {} : chain.reads[functionName] ?? {}) as Read;
      return {
        error: null,
        isLoading: false,
        isFetching: false,
        ...read,
        refetch: async () => {
          chain.refetch(functionName);
          return { error: null, ...((chain.fresh[functionName] ?? read) as Read) };
        },
      };
    },
    useWriteContract: () => {
      const [state, setState] = useState<{ data?: string; error: Error | null }>({ error: null });
      return {
        ...state,
        isPending: false,
        writeContract: (request: unknown) => {
          chain.write(request);
          setState(chain.writeError ? { error: chain.writeError } : { data: HASH, error: null });
        },
      };
    },
    useWaitForTransactionReceipt: ({ hash }: any) =>
      hash
        ? { isLoading: false, isSuccess: false, error: null, ...chain.receipt }
        : { isLoading: false, isSuccess: false, error: null },
  };
});

const vault = (
  <VaultDepositWithdraw vaultAddress={contract} assetAddress={contract} assetSymbol="DAI" />
);
const borrow = (
  <BorrowScreen
    lendingAddress={contract}
    collateralOptions={[{ address: contract, symbol: 'WETH' }]}
  />
);

beforeEach(() => {
  updateSettings(DEFAULT_SETTINGS);
  vi.clearAllMocks();
  chain.fresh = {};
  chain.writeError = null;
  chain.receipt = { isSuccess: true };
  chain.reads = {
    balanceOf: { data: 10n * ONE },
    totalAssets: { data: 100n * ONE },
    convertToAssets: { data: ONE },
    allowance: { data: 1_000n * ONE },
    previewRedeem: { data: 2n * ONE },
    previewDeposit: { data: 2n * ONE },
    getUserAccountData: { data: [ONE, 0n, 2n * ONE] },
  };
});

function openWithdraw(amount = '2') {
  renderWithProviders(vault);
  fireEvent.click(screen.getByRole('button', { name: 'Withdraw' }));
  fireEvent.change(screen.getByRole('spinbutton'), { target: { value: amount } });
}
const submit = async (name = 'Withdraw') => {
  const buttons = screen.getAllByRole('button', { name });
  await act(async () => void fireEvent.click(buttons[buttons.length - 1]));
};

describe('data states', () => {
  it('vault: loading', () => {
    chain.reads.totalAssets = { isLoading: true };
    renderWithProviders(vault);
    expect(screen.getByText('Loading vault data')).toBeTruthy();
  });

  it('vault: failed read with retry of that read only', () => {
    chain.reads.totalAssets = { error: new Error('rpc') };
    renderWithProviders(vault);
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(chain.refetch.mock.calls).toEqual([['totalAssets']]);
  });

  it('vault: nothing to withdraw leads to a deposit', () => {
    chain.reads.balanceOf = { data: 0n };
    renderWithProviders(vault);
    fireEvent.click(screen.getByRole('button', { name: 'Withdraw' }));
    fireEvent.click(screen.getByRole('button', { name: 'Make a deposit' }));
    expect(screen.getByRole('spinbutton', { name: 'DAI amount' })).toBeTruthy();
  });

  it('borrow: loading, error and empty', () => {
    chain.reads.getUserAccountData = { isLoading: true };
    const loading = renderWithProviders(borrow);
    expect(screen.getByText('Loading your position')).toBeTruthy();
    loading.unmount();

    chain.reads.getUserAccountData = { error: new Error('rpc') };
    const failed = renderWithProviders(borrow);
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(chain.refetch).toHaveBeenCalledWith('getUserAccountData');
    failed.unmount();

    renderWithProviders(<BorrowScreen lendingAddress={contract} collateralOptions={[]} />);
    expect(screen.getByText('No collateral available')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'View protocol stats' })).toBeTruthy();
  });
});

describe('slippage', () => {
  it('shows the minimum received at the stored tolerance', () => {
    updateSettings({ slippageBps: 100 });
    openWithdraw();
    expect(screen.getByText('1.98 DAI')).toBeTruthy();
  });

  it('sends when the fresh quote is within tolerance', async () => {
    chain.fresh.previewRedeem = { data: (199n * ONE) / 100n };
    openWithdraw();
    await submit();
    expect(chain.write).toHaveBeenCalledWith(expect.objectContaining({ functionName: 'redeem' }));
  });

  it.each([
    ['the rate fell too far', { data: ONE }, /Slippage limit exceeded/],
    ['the quote cannot be confirmed', { error: new Error('rpc') }, /Nothing was sent/],
  ])('does not send when %s', async (_name, fresh, message) => {
    chain.fresh.previewRedeem = fresh;
    openWithdraw();
    await submit();
    expect(chain.write).not.toHaveBeenCalled();
    expect(await screen.findByText(message)).toBeTruthy();
  });

  it('also guards deposits', async () => {
    chain.fresh.previewDeposit = { data: ONE };
    renderWithProviders(vault);
    fireEvent.change(screen.getByRole('spinbutton'), { target: { value: '2' } });
    await submit('Deposit');
    expect(chain.write).not.toHaveBeenCalled();
  });
});

describe('transactions', () => {
  it('sends custom gas fees', async () => {
    updateSettings({ gasMode: 'custom', maxFeeGwei: '20', priorityFeeGwei: '2' });
    openWithdraw();
    await submit();
    expect(chain.write).toHaveBeenCalledWith(
      expect.objectContaining({
        maxFeePerGas: 20_000_000_000n,
        maxPriorityFeePerGas: 2_000_000_000n,
      }),
    );
  });

  it('toasts a confirmed transaction with an explorer link', async () => {
    openWithdraw();
    await submit();
    expect(await screen.findByText('Withdrawal: confirmed')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'View on explorer' }).getAttribute('href')).toBe(
      `https://explorer.test/tx/${HASH}`,
    );
  });

  it('toasts a reverted transaction as an error', async () => {
    chain.receipt = { error: new Error('execution reverted') };
    openWithdraw();
    await submit();
    expect(await screen.findByText('Withdrawal: failed')).toBeTruthy();
  });

  it('toasts a wallet rejection, and does not reopen it once dismissed', async () => {
    chain.writeError = new Error('User rejected the request.');
    openWithdraw();
    await submit();
    await screen.findByText('Withdrawal: rejected in wallet');
    fireEvent.click(screen.getByRole('button', { name: /^Dismiss/ }));
    fireEvent.change(screen.getByRole('spinbutton'), { target: { value: '3' } });
    await waitFor(() => expect(screen.queryByText('Withdrawal: rejected in wallet')).toBeNull());
  });
});
