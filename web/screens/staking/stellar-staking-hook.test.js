import { renderHook, act, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// ---------------------------------------------------------------------------
// Mocks
// ---------------------------------------------------------------------------

const mockFreighter = {
  isConnected: vi.fn(),
  getPublicKey: vi.fn(),
  signTransaction: vi.fn(),
  getNetwork: vi.fn(),
};

vi.mock('@stellar/freighter-api', () => ({
  default: mockFreighter,
  isConnected: (...args) => mockFreighter.isConnected(...args),
  getPublicKey: (...args) => mockFreighter.getPublicKey(...args),
  signTransaction: (...args) => mockFreighter.signTransaction(...args),
  getNetwork: (...args) => mockFreighter.getNetwork(...args),
}));

const mockServer = {
  getAccount: vi.fn(),
  simulateTransaction: vi.fn(),
  sendTransaction: vi.fn(),
  getTransaction: vi.fn(),
  prepareTransaction: vi.fn(),
};

vi.mock('@stellar/stellar-sdk', async () => {
  const actual = await vi.importActual('@stellar/stellar-sdk');
  return {
    ...actual,
    Horizon: {
      ...actual.Horizon,
      Server: vi.fn(() => mockServer),
    },
    SorobanRpc: {
      ...actual.SorobanRpc,
      Server: vi.fn(() => mockServer),
    },
    TransactionBuilder: vi.fn(),
    Contract: vi.fn(),
    nativeToScVal: vi.fn((v) => ({ type: 'scval', value: v })),
    scValToNative: vi.fn((v) => v?.value ?? v),
    Address: vi.fn((a) => ({ address: a })),
    Networks: actual.Networks,
    BASE_FEE: actual.BASE_FEE,
    Keypair: actual.Keypair,
  };
});

const mockContractClient = {
  stake: vi.fn(),
  unstake: vi.fn(),
  claim: vi.fn(),
  getStakedBalance: vi.fn(),
  getPendingRewards: vi.fn(),
  getApr: vi.fn(),
  getCooldown: vi.fn(),
};

vi.mock('../../../lib/stellar/ndiStaking', () => ({
  createNdiStakingClient: vi.fn(() => mockContractClient),
  NDI_STAKING_CONTRACT_ID: 'CDNDISTAKINGCONTRACTID0000000000000000000000000000000000',
  STAKING_TOKEN_ID: 'CDNDITOKENID000000000000000000000000000000000000000000',
}));

// ---------------------------------------------------------------------------
// Subject under test (imported after mocks)
// ---------------------------------------------------------------------------

import { useStellarStaking } from './stellar-staking-hook';
import * as StellarSdk from '@stellar/stellar-sdk';
import * as freighter from '@stellar/freighter-api';

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const USER_PUBLIC_KEY = 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF';
const TX_HASH = 'a'.repeat(64);

const makeFakeTx = () => ({
  toXDR: vi.fn(() => 'AAAA_FAKE_XDR'),
  sign: vi.fn(),
  hash: vi.fn(() => Buffer.from(TX_HASH, 'hex')),
});

const makeFakeBuilder = () => {
  const tx = makeFakeTx();
  const builder = {
    addOperation: vi.fn(() => builder),
    setTimeout: vi.fn(() => builder),
    build: vi.fn(() => tx),
  };
  return { builder, tx };
};

const setupHappyPath = () => {
  mockFreighter.isConnected.mockResolvedValue({ isConnected: true });
  mockFreighter.getPublicKey.mockResolvedValue({ publicKey: USER_PUBLIC_KEY });
  mockFreighter.getNetwork.mockResolvedValue({ network: 'TESTNET', networkPassphrase: 'Test SDF Network ; September 2015' });
  mockFreighter.signTransaction.mockResolvedValue({ signedTxXdr: 'AAAA_SIGNED_XDR' });

  mockServer.getAccount.mockResolvedValue({
    accountId: () => USER_PUBLIC_KEY,
    sequenceNumber: () => '100',
    incrementSequenceNumber: vi.fn(),
  });
  mockServer.prepareTransaction.mockImplementation(async (tx) => tx);
  mockServer.simulateTransaction.mockResolvedValue({ results: [{ retval: { value: '0' } }] });
  mockServer.sendTransaction.mockResolvedValue({ hash: TX_HASH, status: 'PENDING' });
  mockServer.getTransaction.mockResolvedValue({ status: 'SUCCESS', hash: TX_HASH });

  const { builder, tx } = makeFakeBuilder();
  StellarSdk.TransactionBuilder.mockImplementation(() => builder);

  mockContractClient.getStakedBalance.mockResolvedValue('1000000000');
  mockContractClient.getPendingRewards.mockResolvedValue('25000000');
  mockContractClient.getApr.mockResolvedValue(12.5);
  mockContractClient.getCooldown.mockResolvedValue(604800);
  mockContractClient.stake.mockResolvedValue({ xdr: 'AAAA_STAKE_XDR' });
  mockContractClient.unstake.mockResolvedValue({ xdr: 'AAAA_UNSTAKE_XDR' });
  mockContractClient.claim.mockResolvedValue({ xdr: 'AAAA_CLAIM_XDR' });

  return { builder, tx };
};

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('useStellarStaking', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setupHappyPath();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('initialization and reads', () => {
    it('connects to Freighter and loads staking state on mount', async () => {
      const { result } = renderHook(() => useStellarStaking());

      await waitFor(() => {
        expect(result.current.isLoading).toBe(false);
      });

      expect(freighter.isConnected).toHaveBeenCalled();
      expect(freighter.getPublicKey).toHaveBeenCalled();
      expect(result.current.publicKey).toBe(USER_PUBLIC_KEY);
      expect(result.current.stakedBalance).toBe('1000000000');
      expect(result.current.pendingRewards).toBe('25000000');
      expect(result.current.apr).toBe(12.5);
      expect(result.current.cooldownSeconds).toBe(604800);
      expect(result.current.error).toBeNull();
    });

    it('exposes fixed APR from the contract', async () => {
      mockContractClient.getApr.mockResolvedValue(8.25);

      const { result } = renderHook(() => useStellarStaking());

      await waitFor(() => {
        expect(result.current.apr).toBe(8.25);
      });
    });

    it('exposes current accrued rewards from the contract', async () => {
      mockContractClient.getPendingRewards.mockResolvedValue('777000000');

      const { result } = renderHook(() => useStellarStaking());

      await waitFor(() => {
        expect(result.current.pendingRewards).toBe('777000000');
      });
    });

    it('reports an error when Freighter is unavailable', async () => {
      mockFreighter.isConnected.mockResolvedValue({ isConnected: false });

      const { result } = renderHook(() => useStellarStaking());

      await waitFor(() => {
        expect(result.current.isLoading).toBe(false);
      });

      expect(result.current.isFreighterAvailable).toBe(false);
      expect(result.current.error).toMatch(/freighter/i);
      expect(result.current.publicKey).toBeNull();
    });

    it('handles Freighter connection throwing', async () => {
      mockFreighter.isConnected.mockRejectedValue(new Error('extension not found'));

      const { result } = renderHook(() => useStellarStaking());

      await waitFor(() => {
        expect(result.current.isLoading).toBe(false);
      });

      expect(result.current.isFreighterAvailable).toBe(false);
      expect(result.current.error).toMatch(/extension not found/i);
    });

    it('handles errors while reading contract state', async () => {
      mockContractClient.getStakedBalance.mockRejectedValue(new Error('rpc unavailable'));

      const { result } = renderHook(() => useStellarStaking());

      await waitFor(() => {
        expect(result.current.isLoading).toBe(false);
      });

      expect(result.current.error).toMatch(/rpc unavailable/i);
    });
  });

  describe('stake', () => {
    it('builds, signs and submits a stake transaction', async () => {
      const { result } = renderHook(() => useStellarStaking());

      await waitFor(() => expect(result.current.isLoading).toBe(false));

      await act(async () => {
        await result.current.stake('500000000');
      });

      expect(mockContractClient.stake).toHaveBeenCalledWith(
        expect.objectContaining({ amount: '500000000' })
      );
      expect(StellarSdk.TransactionBuilder).toHaveBeenCalled();
      expect(freighter.signTransaction).toHaveBeenCalledWith(
        'AAAA_FAKE_XDR',
        expect.objectContaining({ networkPassphrase: expect.any(String) })
      );
      expect(mockServer.sendTransaction).toHaveBeenCalled();
      expect(mockServer.getTransaction).toHaveBeenCalledWith(TX_HASH);
      expect(result.current.txStatus).toBe('success');
      expect(result.current.txHash).toBe(TX_HASH);
    });

    it('transitions status through signing, submitting and success', async () => {
      const statuses = [];
      const { result } = renderHook(() => useStellarStaking());

      await waitFor(() => expect(result.current.isLoading).toBe(false));

      const originalSign = freighter.signTransaction;
      freighter.signTransaction.mockImplementation(async (...args) => {
        statuses.push(result.current.txStatus);
        return originalSign(...args);
      });

      await act(async () => {
        await result.current.stake('100000000');
      });

      expect(statuses).toContain('signing');
      expect(result.current.txStatus).toBe('success');
    });

    it('surfaces an error when the user rejects signing', async () => {
      mockFreighter.signTransaction.mockRejectedValue(new Error('User declined access'));

      const { result } = renderHook(() => useStellarStaking());

      await waitFor(() => expect(result.current.isLoading).toBe(false));

      await act(async () => {
        await result.current.stake('100000000');
      });

      expect(result.current.txStatus).toBe('error');
      expect(result.current.error).toMatch(/declined/i);
      expect(mockServer.sendTransaction).not.toHaveBeenCalled();
    });

    it('surfaces an error when Freighter is unavailable at stake time', async () => {
      const { result } = renderHook(() => useStellarStaking());

      await waitFor(() => expect(result.current.isLoading).toBe(false));

      mockFreighter.isConnected.mockResolvedValue({ isConnected: false });

      await act(async () => {
        await result.current.stake('100000000');
      });

      expect(result.current.txStatus).toBe('error');
      expect(result.current.error).toMatch(/freighter/i);
      expect(freighter.signTransaction).not.toHaveBeenCalled();
    });

    it('surfaces an error when the transaction fails on chain', async () => {
      mockServer.getTransaction.mockResolvedValue({ status: 'FAILED', hash: TX_HASH });

      const { result } = renderHook(() => useStellarStaking());

      await waitFor(() => expect(result.current.isLoading).toBe(false));

      await act(async () => {
        await result.current.stake('100000000');
      });

      expect(result.current.txStatus).toBe('error');
      expect(result.current.error).toMatch(/failed/i);
    });

    it('rejects invalid amounts before building a transaction', async () => {
      const { result } = renderHook(() => useStellarStaking());

      await waitFor(() => expect(result.current.isLoading).toBe(false));

      await act(async () => {
        await result.current.stake('0');
      });

      expect(result.current.txStatus).toBe('error');
      expect(mockContractClient.stake).not.toHaveBeenCalled();
      expect(freighter.signTransaction).not.toHaveBeenCalled();
    });
  });

  describe('claim', () => {
    it('builds, signs and submits a claim transaction', async () => {
      const { result } = renderHook(() => useStellarStaking());

      await waitFor(() => expect(result.current.isLoading).toBe(false));

      await act(async () => {
        await result.current.claim();
      });

      expect(mockContractClient.claim).toHaveBeenCalled();
      expect(freighter.signTransaction).toHaveBeenCalled();
      expect(mockServer.sendTransaction).toHaveBeenCalled();
      expect(result.current.txStatus).toBe('success');
      expect(result.current.txHash).toBe(TX_HASH);
    });

    it('handles user rejection on claim', async () => {
      mockFreighter.signTransaction.mockRejectedValue(new Error('User declined access'));

      const { result } = renderHook(() => useStellarStaking());

      await waitFor(() => expect(result.current.isLoading).toBe(false));

      await act(async () => {
        await result.current.claim();
      });

      expect(result.current.txStatus).toBe('error');
      expect(result.current.error).toMatch(/declined/i);
    });
  });

  describe('unstake', () => {
    it('builds, signs and submits an unstake transaction', async () => {
      const { result } = renderHook(() => useStellarStaking());

      await waitFor(() => expect(result.current.isLoading).toBe(false));

      await act(async () => {
        await result.current.unstake('250000000');
      });

      expect(mockContractClient.unstake).toHaveBeenCalledWith(
        expect.objectContaining({ amount: '250000000' })
      );
      expect(freighter.signTransaction).toHaveBeenCalled();
      expect(mockServer.sendTransaction).toHaveBeenCalled();
      expect(result.current.txStatus).toBe('success');
    });

    it('exposes cooldown information for unstaking', async () => {
      mockContractClient.getCooldown.mockResolvedValue(86400);

      const { result } = renderHook(() => useStellarStaking());

      await waitFor(() => {
        expect(result.current.cooldownSeconds).toBe(86400);
      });
    });

    it('handles user rejection on unstake', async () => {
      mockFreighter.signTransaction.mockRejectedValue(new Error('User declined access'));

      const { result } = renderHook(() => useStellarStaking());

      await waitFor(() => expect(result.current.isLoading).toBe(false));

      await act(async () => {
        await result.current.unstake('250000000');
      });

      expect(result.current.txStatus).toBe('error');
      expect(result.current.error).toMatch(/declined/i);
      expect(mockServer.sendTransaction).not.toHaveBeenCalled();
    });
  });

  describe('refresh', () => {
    it('re-reads balances and rewards', async () => {
      const { result } = renderHook(() => useStellarStaking());

      await waitFor(() => expect(result.current.isLoading).toBe(false));

      mockContractClient.getStakedBalance.mockResolvedValue('2000000000');
      mockContractClient.getPendingRewards.mockResolvedValue('50000000');

      await act(async () => {
        await result.current.refresh();
      });

      expect(result.current.stakedBalance).toBe('2000000000');
      expect(result.current.pendingRewards).toBe('50000000');
    });
  });
});