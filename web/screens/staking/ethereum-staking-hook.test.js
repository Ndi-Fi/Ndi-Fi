import { renderHook, act, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';

// ---------------------------------------------------------------------------
// Mocks
// ---------------------------------------------------------------------------

const mockReadContract = vi.fn();
const mockWriteContract = vi.fn();
const mockWaitForTransactionReceipt = vi.fn();
const mockGetPublicClient = vi.fn();

vi.mock('wagmi', () => ({
  useAccount: vi.fn(() => ({ address: '0x1111111111111111111111111111111111111111', isConnected: true })),
  usePublicClient: vi.fn(() => ({
    readContract: mockReadContract,
    waitForTransactionReceipt: mockWaitForTransactionReceipt,
  })),
  useWalletClient: vi.fn(() => ({
    data: { writeContract: mockWriteContract },
  })),
  useChainId: vi.fn(() => 1),
}));

vi.mock('@wagmi/core', () => ({
  getPublicClient: (...args) => mockGetPublicClient(...args),
}));

vi.mock('viem', async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    formatUnits: actual.formatUnits,
    parseUnits: actual.parseUnits,
  };
});

// ---------------------------------------------------------------------------
// Module under test
// ---------------------------------------------------------------------------

import { useEthereumStaking } from './ethereum-staking-hook';
import {
  validateTokenId,
  formatAccruedRewards,
  formatCooldownRemaining,
  STAKING_CONTRACT_ADDRESS,
  STAKING_ABI,
  ERC721_ABI,
} from './ethereum-staking-hook';

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const OWNER = '0x1111111111111111111111111111111111111111';
const OTHER = '0x2222222222222222222222222222222222222222';
const NFT_ADDRESS = '0x3333333333333333333333333333333333333333';
const TX_HASH = '0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';

const makePosition = (tokenId, overrides = {}) => ({
  tokenId: BigInt(tokenId),
  owner: OWNER,
  ...overrides,
});

// ---------------------------------------------------------------------------
// Validation logic
// ---------------------------------------------------------------------------

describe('validateTokenId', () => {
  it('accepts a positive integer token id', () => {
    expect(validateTokenId('42')).toEqual({ valid: true, tokenId: 42n });
  });

  it('accepts a bigint token id', () => {
    expect(validateTokenId(7n)).toEqual({ valid: true, tokenId: 7n });
  });

  it('rejects empty input', () => {
    const result = validateTokenId('');
    expect(result.valid).toBe(false);
    expect(result.error).toMatch(/enter a token id/i);
  });

  it('rejects non-numeric input', () => {
    const result = validateTokenId('abc');
    expect(result.valid).toBe(false);
    expect(result.error).toMatch(/valid token id/i);
  });

  it('rejects zero and negative token ids', () => {
    expect(validateTokenId('0').valid).toBe(false);
    expect(validateTokenId('-5').valid).toBe(false);
  });

  it('rejects fractional token ids', () => {
    expect(validateTokenId('1.5').valid).toBe(false);
  });

  it('rejects a token id that is not owned by the connected account', () => {
    const result = validateTokenId('42', { owner: OTHER, account: OWNER });
    expect(result.valid).toBe(false);
    expect(result.error).toMatch(/not owned/i);
  });

  it('rejects a token id that is already staked', () => {
    const result = validateTokenId('42', { owner: OWNER, account: OWNER, staked: true });
    expect(result.valid).toBe(false);
    expect(result.error).toMatch(/already staked/i);
  });

  it('accepts an owned, unstaked token id', () => {
    const result = validateTokenId('42', { owner: OWNER, account: OWNER, staked: false });
    expect(result).toEqual({ valid: true, tokenId: 42n });
  });
});

// ---------------------------------------------------------------------------
// Formatting helpers
// ---------------------------------------------------------------------------

describe('formatAccruedRewards', () => {
  it('formats wei rewards with 18 decimals', () => {
    expect(formatAccruedRewards(1_500_000_000_000_000_000n)).toBe('1.5');
  });

  it('formats zero rewards', () => {
    expect(formatAccruedRewards(0n)).toBe('0');
  });

  it('handles undefined/null gracefully', () => {
    expect(formatAccruedRewards(undefined)).toBe('0');
    expect(formatAccruedRewards(null)).toBe('0');
  });

  it('truncates to a readable precision', () => {
    expect(formatAccruedRewards(1_234_567_890_123_456_789n)).toBe('1.2346');
  });
});

describe('formatCooldownRemaining', () => {
  const now = 1_700_000_000n;

  it('returns null when no cooldown is active', () => {
    expect(formatCooldownRemaining(0n, now)).toBeNull();
  });

  it('returns null when cooldown has elapsed', () => {
    expect(formatCooldownRemaining(now - 10n, now)).toBeNull();
  });

  it('formats remaining seconds', () => {
    expect(formatCooldownRemaining(now + 45n, now)).toBe('45s');
  });

  it('formats remaining minutes and seconds', () => {
    expect(formatCooldownRemaining(now + 125n, now)).toBe('2m 5s');
  });

  it('formats remaining hours and minutes', () => {
    expect(formatCooldownRemaining(now + 3_725n, now)).toBe('1h 2m');
  });

  it('formats remaining days and hours', () => {
    expect(formatCooldownRemaining(now + 90_000n, now)).toBe('1d 1h');
  });
});

// ---------------------------------------------------------------------------
// Hook behaviour
// ---------------------------------------------------------------------------

describe('useEthereumStaking', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockWaitForTransactionReceipt.mockResolvedValue({ status: 'success' });
    mockWriteContract.mockResolvedValue(TX_HASH);
  });

  describe('owned-position enumeration', () => {
    it('enumerates owned positions from the NFT contract', async () => {
      mockReadContract.mockImplementation(async ({ functionName, args }) => {
        if (functionName === 'balanceOf') return 2n;
        if (functionName === 'tokenOfOwnerByIndex') {
          return args[1] === 0n ? 10n : 20n;
        }
        if (functionName === 'isStaked') return false;
        return 0n;
      });

      const { result } = renderHook(() => useEthereumStaking());

      await waitFor(() => expect(result.current.ownedPositions).toHaveLength(2));

      expect(result.current.ownedPositions.map((p) => p.tokenId)).toEqual([10n, 20n]);
      expect(result.current.ownedPositions.every((p) => p.staked === false)).toBe(true);
    });

    it('marks already-staked positions in the picker list', async () => {
      mockReadContract.mockImplementation(async ({ functionName, args }) => {
        if (functionName === 'balanceOf') return 2n;
        if (functionName === 'tokenOfOwnerByIndex') {
          return args[1] === 0n ? 10n : 20n;
        }
        if (functionName === 'isStaked') return args[0] === 10n;
        return 0n;
      });

      const { result } = renderHook(() => useEthereumStaking());

      await waitFor(() => expect(result.current.ownedPositions).toHaveLength(2));

      const staked = result.current.ownedPositions.find((p) => p.tokenId === 10n);
      const unstaked = result.current.ownedPositions.find((p) => p.tokenId === 20n);
      expect(staked.staked).toBe(true);
      expect(unstaked.staked).toBe(false);
    });

    it('returns an empty list when the account owns no positions', async () => {
      mockReadContract.mockImplementation(async ({ functionName }) => {
        if (functionName === 'balanceOf') return 0n;
        return 0n;
      });

      const { result } = renderHook(() => useEthereumStaking());

      await waitFor(() => expect(result.current.isLoadingPositions).toBe(false));
      expect(result.current.ownedPositions).toEqual([]);
    });

    it('returns an empty list when no account is connected', async () => {
      const wagmi = await import('wagmi');
      wagmi.useAccount.mockReturnValueOnce({ address: undefined, isConnected: false });

      const { result } = renderHook(() => useEthereumStaking());

      await waitFor(() => expect(result.current.isLoadingPositions).toBe(false));
      expect(result.current.ownedPositions).toEqual([]);
    });
  });

  describe('token id validation against chain state', () => {
    it('rejects a token id owned by someone else', async () => {
      mockReadContract.mockImplementation(async ({ functionName }) => {
        if (functionName === 'ownerOf') return OTHER;
        if (functionName === 'isStaked') return false;
        return 0n;
      });

      const { result } = renderHook(() => useEthereumStaking());

      await act(async () => {
        await result.current.validateTokenIdOnChain('42');
      });

      expect(result.current.tokenIdError).toMatch(/not owned/i);
    });

    it('rejects an already-staked token id', async () => {
      mockReadContract.mockImplementation(async ({ functionName }) => {
        if (functionName === 'ownerOf') return OWNER;
        if (functionName === 'isStaked') return true;
        return 0n;
      });

      const { result } = renderHook(() => useEthereumStaking());

      await act(async () => {
        await result.current.validateTokenIdOnChain('42');
      });

      expect(result.current.tokenIdError).toMatch(/already staked/i);
    });

    it('accepts an owned, unstaked token id', async () => {
      mockReadContract.mockImplementation(async ({ functionName }) => {
        if (functionName === 'ownerOf') return OWNER;
        if (functionName === 'isStaked') return false;
        return 0n;
      });

      const { result } = renderHook(() => useEthereumStaking());

      await act(async () => {
        await result.current.validateTokenIdOnChain('42');
      });

      expect(result.current.tokenIdError).toBeNull();
    });

    it('handles a non-existent token id without throwing', async () => {
      mockReadContract.mockImplementation(async ({ functionName }) => {
        if (functionName === 'ownerOf') throw new Error('ERC721: invalid token ID');
        return 0n;
      });

      const { result } = renderHook(() => useEthereumStaking());

      await act(async () => {
        await result.current.validateTokenIdOnChain('999');
      });

      expect(result.current.tokenIdError).toMatch(/does not exist|not owned/i);
    });
  });

  describe('accrued rewards and cooldown display', () => {
    it('loads and formats accrued rewards for a staked position', async () => {
      mockReadContract.mockImplementation(async ({ functionName }) => {
        if (functionName === 'accruedRewards') return 2_500_000_000_000_000_000n;
        if (functionName === 'cooldownEnd') return 0n;
        return 0n;
      });

      const { result } = renderHook(() => useEthereumStaking());

      await act(async () => {
        await result.current.loadPositionStatus(42n);
      });

      expect(result.current.accruedRewards).toBe('2.5');
    });

    it('formats cooldown remaining when a cooldown is active', async () => {
      const nowSec = BigInt(Math.floor(Date.now() / 1000));
      mockReadContract.mockImplementation(async ({ functionName }) => {
        if (functionName === 'accruedRewards') return 0n;
        if (functionName === 'cooldownEnd') return nowSec + 120n;
        return 0n;
      });

      const { result } = renderHook(() => useEthereumStaking());

      await act(async () => {
        await result.current.loadPositionStatus(42n);
      });

      expect(result.current.cooldownRemaining).toMatch(/^1m 5\ds$|^2m 0s$|^1m 59s$/);
    });

    it('reports no cooldown when cooldown has elapsed', async () => {
      const nowSec = BigInt(Math.floor(Date.now() / 1000));
      mockReadContract.mockImplementation(async ({ functionName }) => {
        if (functionName === 'accruedRewards') return 0n;
        if (functionName === 'cooldownEnd') return nowSec - 60n;
        return 0n;
      });

      const { result } = renderHook(() => useEthereumStaking());

      await act(async () => {
        await result.current.loadPositionStatus(42n);
      });

      expect(result.current.cooldownRemaining).toBeNull();
    });
  });

  describe('stake', () => {
    it('constructs the stake call and refreshes after confirmation', async () => {
      mockReadContract.mockImplementation(async ({ functionName }) => {
        if (functionName === 'ownerOf') return OWNER;
        if (functionName === 'isStaked') return false;
        if (functionName === 'balanceOf') return 1n;
        if (functionName === 'tokenOfOwnerByIndex') return 42n;
        return 0n;
      });

      const { result } = renderHook(() => useEthereumStaking());

      await act(async () => {
        await result.current.stake(42n);
      });

      expect(mockWriteContract).toHaveBeenCalledWith(
        expect.objectContaining({
          address: STAKING_CONTRACT_ADDRESS,
          abi: STAKING_ABI,
          functionName: 'stake',
          args: [42n],
        }),
      );
      expect(mockWaitForTransactionReceipt).toHaveBeenCalledWith({ hash: TX_HASH });
      // refresh after tx
      expect(mockReadContract).toHaveBeenCalledWith(
        expect.objectContaining({ functionName: 'balanceOf' }),
      );
    });

    it('does not send a transaction for a non-owned token id', async () => {
      mockReadContract.mockImplementation(async ({ functionName }) => {
        if (functionName === 'ownerOf') return OTHER;
        if (functionName === 'isStaked') return false;
        return 0n;
      });

      const { result } = renderHook(() => useEthereumStaking());

      await act(async () => {
        await result.current.stake(42n);
      });

      expect(mockWriteContract).not.toHaveBeenCalled();
      expect(result.current.error).toMatch(/not owned/i);
    });

    it('does not send a transaction for an already-staked token id', async () => {
      mockReadContract.mockImplementation(async ({ functionName }) => {
        if (functionName === 'ownerOf') return OWNER;
        if (functionName === 'isStaked') return true;
        return 0n;
      });

      const { result } = renderHook(() => useEthereumStaking());

      await act(async () => {
        await result.current.stake(42n);
      });

      expect(mockWriteContract).not.toHaveBeenCalled();
      expect(result.current.error).toMatch(/already staked/i);
    });
  });

  describe('claim', () => {
    it('constructs the claim call and refreshes after confirmation', async () => {
      mockReadContract.mockImplementation(async ({ functionName }) => {
        if (functionName === 'accruedRewards') return 1_000_000_000_000_000_000n;
        return 0n;
      });

      const { result } = renderHook(() => useEthereumStaking());

      await act(async () => {
        await result.current.claim(42n);
      });

      expect(mockWriteContract).toHaveBeenCalledWith(
        expect.objectContaining({
          address: STAKING_CONTRACT_ADDRESS,
          abi: STAKING_ABI,
          functionName: 'claim',
          args: [42n],
        }),
      );
      expect(mockWaitForTransactionReceipt).toHaveBeenCalledWith({ hash: TX_HASH });
      expect(mockReadContract).toHaveBeenCalledWith(
        expect.objectContaining({ functionName: 'accruedRewards' }),
      );
    });
  });

  describe('unstake', () => {
    it('constructs the unstake call and refreshes after confirmation', async () => {
      mockReadContract.mockImplementation(async ({ functionName }) => {
        if (functionName === 'isStaked') return true;
        if (functionName === 'cooldownEnd') return 0n;
        return 0n;
      });

      const { result } = renderHook(() => useEthereumStaking());

      await act(async () => {
        await result.current.unstake(42n);
      });

      expect(mockWriteContract).toHaveBeenCalledWith(
        expect.objectContaining({
          address: STAKING_CONTRACT_ADDRESS,
          abi: STAKING_ABI,
          functionName: 'unstake',
          args: [42n],
        }),
      );
      expect(mockWaitForTransactionReceipt).toHaveBeenCalledWith({ hash: TX_HASH });
      expect(mockReadContract).toHaveBeenCalledWith(
        expect.objectContaining({ functionName: 'isStaked' }),
      );
    });

    it('blocks unstake while cooldown is still active', async () => {
      const nowSec = BigInt(Math.floor(Date.now() / 1000));
      mockReadContract.mockImplementation(async ({ functionName }) => {
        if (functionName === 'isStaked') return true;
        if (functionName === 'cooldownEnd') return nowSec + 600n;
        return 0n;
      });

      const { result } = renderHook(() => useEthereumStaking());

      await act(async () => {
        await result.current.unstake(42n);
      });

      expect(mockWriteContract).not.toHaveBeenCalled();
      expect(result.current.error).toMatch(/cooldown/i);
    });
  });

  describe('emergencyWithdraw', () => {
    it('constructs the emergencyWithdraw call and refreshes after confirmation', async () => {
      mockReadContract.mockImplementation(async ({ functionName }) => {
        if (functionName === 'isStaked') return true;
        return 0n;
      });

      const { result } = renderHook(() => useEthereumStaking());

      await act(async () => {
        await result.current.emergencyWithdraw(42n);
      });

      expect(mockWriteContract).toHaveBeenCalledWith(
        expect.objectContaining({
          address: STAKING_CONTRACT_ADDRESS,
          abi: STAKING_ABI,
          functionName: 'emergencyWithdraw',
          args: [42n],
        }),
      );
      expect(mockWaitForTransactionReceipt).toHaveBeenCalledWith({ hash: TX_HASH });
      expect(mockReadContract).toHaveBeenCalledWith(
        expect.objectContaining({ functionName: 'isStaked' }),
      );
    });
  });

  describe('error handling', () => {
    it('surfaces a rejected transaction error', async () => {
      mockReadContract.mockImplementation(async ({ functionName }) => {
        if (functionName === 'ownerOf') return OWNER;
        if (functionName === 'isStaked') return false;
        return 0n;
      });
      mockWriteContract.mockRejectedValueOnce(new Error('User rejected the request'));

      const { result } = renderHook(() => useEthereumStaking());

      await act(async () => {
        await result.current.stake(42n);
      });

      expect(result.current.error).toMatch(/user rejected/i);
      expect(result.current.isPending).toBe(false);
    });

    it('clears the error on a subsequent successful action', async () => {
      mockReadContract.mockImplementation(async ({ functionName }) => {
        if (functionName === 'ownerOf') return OWNER;
        if (functionName === 'isStaked') return false;
        return 0n;
      });
      mockWriteContract.mockRejectedValueOnce(new Error('boom'));

      const { result } = renderHook(() => useEthereumStaking());

      await act(async () => {
        await result.current.stake(42n);
      });
      expect(result.current.error).toBeTruthy();

      await act(async () => {
        await result.current.stake(42n);
      });
      expect(result.current.error).toBeNull();
    });
  });

  describe('contract constants', () => {
    it('exposes the staking contract address and ABIs', () => {
      expect(STAKING_CONTRACT_ADDRESS).toMatch(/^0x[a-fA-F0-9]{40}$/);
      expect(Array.isArray(STAKING_ABI)).toBe(true);
      expect(Array.isArray(ERC721_ABI)).toBe(true);
    });
  });
});