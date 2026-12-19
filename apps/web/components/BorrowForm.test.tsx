/**
 * Component tests for BorrowForm.
 * Issue #95 — Implement the Borrow screen against NdiFiLending
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { BorrowForm } from './BorrowForm';

const mockBorrowWrite = vi.fn();

vi.mock('../hooks/useBorrow', async () => {
  const actual = await vi.importActual<typeof import('../hooks/useBorrow')>('../hooks/useBorrow');
  return {
    ...actual,
    useBorrow: () => ({
      write: mockBorrowWrite,
      isPending: false,
      isSuccess: false,
      error: null,
      txHash: undefined,
    }),
    useAccountData: () => null,
  };
});

vi.mock('wagmi', () => ({
  useAccount: () => ({ address: '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266' }),
  useWriteContract: () => ({ writeContract: vi.fn(), data: undefined, isPending: false, error: null }),
  useWaitForTransactionReceipt: () => ({ isLoading: false, isSuccess: false, error: null }),
  useReadContract: () => ({ data: undefined }),
}));

const LENDING = '0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' as `0x${string}`;
const COLLATERAL_ADDRESSES = {
  WETH: '0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb' as `0x${string}`,
  WBTC: '0xcccccccccccccccccccccccccccccccccccccccc' as `0x${string}`,
  USDC: '0xdddddddddddddddddddddddddddddddddddddddd' as `0x${string}`,
};

describe('BorrowForm rendering', () => {
  beforeEach(() => mockBorrowWrite.mockClear());

  it('renders the heading', () => {
    render(<BorrowForm lendingAddress={LENDING} collateralAddresses={COLLATERAL_ADDRESSES} />);
    expect(screen.getByRole('heading', { name: /borrow/i })).toBeInTheDocument();
  });

  it('renders collateral token selector', () => {
    render(<BorrowForm lendingAddress={LENDING} collateralAddresses={COLLATERAL_ADDRESSES} />);
    expect(screen.getByLabelText(/collateral token/i)).toBeInTheDocument();
  });

  it('renders collateral amount input', () => {
    render(<BorrowForm lendingAddress={LENDING} collateralAddresses={COLLATERAL_ADDRESSES} />);
    expect(screen.getByLabelText(/collateral amount/i)).toBeInTheDocument();
  });

  it('renders borrow amount input', () => {
    render(
      <BorrowForm
        lendingAddress={LENDING}
        collateralAddresses={COLLATERAL_ADDRESSES}
        lendingSymbol="USDC"
      />,
    );
    expect(screen.getByLabelText(/borrow amount/i)).toBeInTheDocument();
  });

  it('submit button is disabled without amounts', () => {
    render(<BorrowForm lendingAddress={LENDING} collateralAddresses={COLLATERAL_ADDRESSES} />);
    expect(screen.getByRole('button', { name: /^borrow$/i })).toBeDisabled();
  });
});

describe('BorrowForm — health factor preview', () => {
  beforeEach(() => mockBorrowWrite.mockClear());

  it('shows implied health factor when both amounts are entered', () => {
    render(<BorrowForm lendingAddress={LENDING} collateralAddresses={COLLATERAL_ADDRESSES} />);
    fireEvent.change(screen.getByLabelText(/collateral amount/i), { target: { value: '10' } });
    fireEvent.change(screen.getByLabelText(/borrow amount/i), { target: { value: '5' } });
    expect(screen.getByTestId('implied-health-factor')).toBeInTheDocument();
  });

  it('shows liquidation price when both amounts are entered', () => {
    render(<BorrowForm lendingAddress={LENDING} collateralAddresses={COLLATERAL_ADDRESSES} />);
    fireEvent.change(screen.getByLabelText(/collateral amount/i), { target: { value: '10' } });
    fireEvent.change(screen.getByLabelText(/borrow amount/i), { target: { value: '5' } });
    expect(screen.getByTestId('liquidation-price')).toBeInTheDocument();
  });

  it('shows health-factor warning when HF is too low', () => {
    render(<BorrowForm lendingAddress={LENDING} collateralAddresses={COLLATERAL_ADDRESSES} />);
    // collateral=1, borrow=5 → HF = 1*0.8/5 = 0.16, below 1.2
    fireEvent.change(screen.getByLabelText(/collateral amount/i), { target: { value: '1' } });
    fireEvent.change(screen.getByLabelText(/borrow amount/i), { target: { value: '5' } });
    expect(screen.getByTestId('hf-warning')).toBeInTheDocument();
  });

  it('disables submit when health factor is below safe level', () => {
    render(<BorrowForm lendingAddress={LENDING} collateralAddresses={COLLATERAL_ADDRESSES} />);
    fireEvent.change(screen.getByLabelText(/collateral amount/i), { target: { value: '1' } });
    fireEvent.change(screen.getByLabelText(/borrow amount/i), { target: { value: '5' } });
    expect(screen.getByRole('button', { name: /^borrow$/i })).toBeDisabled();
  });
});

describe('BorrowForm — submission', () => {
  beforeEach(() => mockBorrowWrite.mockClear());

  it('calls borrow write when form is valid and HF is safe', () => {
    render(<BorrowForm lendingAddress={LENDING} collateralAddresses={COLLATERAL_ADDRESSES} />);
    // collateral=100, borrow=50 → HF = 100*0.8/50 = 1.6, above 1.2
    fireEvent.change(screen.getByLabelText(/collateral amount/i), { target: { value: '100' } });
    fireEvent.change(screen.getByLabelText(/borrow amount/i), { target: { value: '50' } });
    fireEvent.click(screen.getByRole('button', { name: /^borrow$/i }));
    expect(mockBorrowWrite).toHaveBeenCalledOnce();
  });
});
