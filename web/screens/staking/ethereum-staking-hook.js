import { useCallback, useEffect, useMemo, useState } from 'react';
import { ethers } from 'ethers';

const ZERO_ADDRESS = '0x0000000000000000000000000000000000000000';

const ERC721_ABI = [
  'function balanceOf(address owner) view returns (uint256)',
  'function ownerOf(uint256 tokenId) view returns (address)',
  'function tokenOfOwnerByIndex(address owner, uint256 index) view returns (uint256)',
  'function totalSupply() view returns (uint256)',
];

const POSITION_MANAGER_ABI = [
  'function balanceOf(address owner) view returns (uint256)',
  'function tokenOfOwnerByIndex(address owner, uint256 index) view returns (uint256)',
  'function positions(uint256 tokenId) view returns (uint96 nonce, address operator, address token0, address token1, uint24 fee, int24 tickLower, int24 tickUpper, uint128 liquidity, uint256 feeGrowthInside0LastX128, uint256 feeGrowthInside1LastX128, uint128 tokensOwed0, uint128 tokensOwed1)',
  'function ownerOf(uint256 tokenId) view returns (address)',
];

const STAKING_ABI = [
  'function stake(uint256 tokenId)',
  'function claim(uint256 tokenId)',
  'function unstake(uint256 tokenId)',
  'function emergencyWithdraw(uint256 tokenId)',
  'function stakedOwner(uint256 tokenId) view returns (address)',
  'function isStaked(uint256 tokenId) view returns (bool)',
  'function stakedAt(uint256 tokenId) view returns (uint256)',
  'function accruedRewards(uint256 tokenId) view returns (uint256)',
  'function pendingRewards(uint256 tokenId) view returns (uint256)',
  'function cooldownRemaining(uint256 tokenId) view returns (uint256)',
  'function cooldownPeriod() view returns (uint256)',
  'function stakedTokenIds(address owner) view returns (uint256[] memory)',
];

export class StakingError extends Error {
  constructor(code, message, details) {
    super(message);
    this.name = 'StakingError';
    this.code = code;
    this.details = details;
  }
}

export const StakingErrorCode = {
  NOT_CONNECTED: 'NOT_CONNECTED',
  INVALID_TOKEN_ID: 'INVALID_TOKEN_ID',
  NOT_OWNED: 'NOT_OWNED',
  ALREADY_STAKED: 'ALREADY_STAKED',
  NOT_STAKED: 'NOT_STAKED',
  COOLDOWN_ACTIVE: 'COOLDOWN_ACTIVE',
  NO_PROVIDER: 'NO_PROVIDER',
  TRANSACTION_FAILED: 'TRANSACTION_FAILED',
  READ_FAILED: 'READ_FAILED',
};

function normalizeTokenId(value) {
  if (value === null || value === undefined) return null;
  const str = String(value).trim();
  if (!str) return null;
  if (!/^\d+$/.test(str)) return null;
  try {
    const bn = ethers.BigNumber.from(str);
    if (bn.lt(0)) return null;
    return bn;
  } catch {
    return null;
  }
}

function toNumberOrNull(value) {
  if (value === null || value === undefined) return null;
  try {
    const bn = ethers.BigNumber.isBigNumber(value)
      ? value
      : ethers.BigNumber.from(value);
    return bn.toNumber();
  } catch {
    return null;
  }
}

/**
 * Hook for the Ethereum staking screen against the NdiFiStaking contract.
 *
 * @param {object} params
 * @param {object} params.provider - ethers provider (read-only or signer-backed)
 * @param {object} [params.signer] - ethers signer for write transactions
 * @param {string} [params.account] - connected wallet address
 * @param {string} params.stakingAddress - NdiFiStaking contract address
 * @param {string} params.positionManagerAddress - Uniswap V3 NonfungiblePositionManager address
 * @param {function} [params.onTransaction] - optional callback invoked with tx response
 */
export function useEthereumStaking({
  provider,
  signer,
  account,
  stakingAddress,
  positionManagerAddress,
  onTransaction,
} = {}) {
  const [ownedPositions, setOwnedPositions] = useState([]);
  const [stakedTokenIds, setStakedTokenIds] = useState([]);
  const [selectedTokenId, setSelectedTokenId] = useState('');
  const [positionStatus, setPositionStatus] = useState(null);
  const [accruedRewards, setAccruedRewards] = useState(null);
  const [cooldownRemaining, setCooldownRemaining] = useState(null);
  const [cooldownPeriod, setCooldownPeriod] = useState(null);
  const [loadingPositions, setLoadingPositions] = useState(false);
  const [loadingStatus, setLoadingStatus] = useState(false);
  const [pendingAction, setPendingAction] = useState(null);
  const [error, setError] = useState(null);
  const [lastTx, setLastTx] = useState(null);

  const readProvider = useMemo(() => provider || null, [provider]);

  const stakingContract = useMemo(() => {
    if (!readProvider || !stakingAddress) return null;
    try {
      return new ethers.Contract(stakingAddress, STAKING_ABI, readProvider);
    } catch {
      return null;
    }
  }, [readProvider, stakingAddress]);

  const positionManager = useMemo(() => {
    if (!readProvider || !positionManagerAddress) return null;
    try {
      return new ethers.Contract(
        positionManagerAddress,
        POSITION_MANAGER_ABI,
        readProvider
      );
    } catch {
      return null;
    }
  }, [readProvider, positionManagerAddress]);

  const stakingContractWithSigner = useMemo(() => {
    if (!signer || !stakingAddress) return null;
    try {
      return new ethers.Contract(stakingAddress, STAKING_ABI, signer);
    } catch {
      return null;
    }
  }, [signer, stakingAddress]);

  const normalizedAccount = useMemo(() => {
    if (!account) return null;
    try {
      return ethers.utils.getAddress(account);
    } catch {
      return account;
    }
  }, [account]);

  const refreshPositions = useCallback(async () => {
    if (!normalizedAccount || !positionManager) {
      setOwnedPositions([]);
      return [];
    }
    setLoadingPositions(true);
    try {
      const balanceBn = await positionManager.balanceOf(normalizedAccount);
      const count = balanceBn.toNumber();
      const ids = [];
      for (let i = 0; i < count; i += 1) {
        // eslint-disable-next-line no-await-in-loop
        const tokenIdBn = await positionManager.tokenOfOwnerByIndex(
          normalizedAccount,
          i
        );
        ids.push(tokenIdBn.toString());
      }

      const enriched = [];
      for (let i = 0; i < ids.length; i += 1) {
        const tokenId = ids[i];
        let staked = false;
        if (stakingContract) {
          try {
            // eslint-disable-next-line no-await-in-loop
            staked = await stakingContract.isStaked(tokenId);
          } catch {
            staked = false;
          }
        }
        enriched.push({ tokenId, staked });
      }

      setOwnedPositions(enriched);
      return enriched;
    } catch (err) {
      setError(
        new StakingError(
          StakingErrorCode.READ_FAILED,
          'Failed to load owned Uniswap V3 positions.',
          err
        )
      );
      setOwnedPositions([]);
      return [];
    } finally {
      setLoadingPositions(false);
    }
  }, [normalizedAccount, positionManager, stakingContract]);

  const refreshStakedTokenIds = useCallback(async () => {
    if (!normalizedAccount || !stakingContract) {
      setStakedTokenIds([]);
      return [];
    }
    try {
      const ids = await stakingContract.stakedTokenIds(normalizedAccount);
      const normalized = (ids || []).map((id) => id.toString());
      setStakedTokenIds(normalized);
      return normalized;
    } catch {
      setStakedTokenIds([]);
      return [];
    }
  }, [normalizedAccount, stakingContract]);

  const refreshCooldownPeriod = useCallback(async () => {
    if (!stakingContract) {
      setCooldownPeriod(null);
      return null;
    }
    try {
      const period = await stakingContract.cooldownPeriod();
      const seconds = toNumberOrNull(period);
      setCooldownPeriod(seconds);
      return seconds;
    } catch {
      setCooldownPeriod(null);
      return null;
    }
  }, [stakingContract]);

  const refreshPositionStatus = useCallback(
    async (tokenIdInput) => {
      const tokenIdBn = normalizeTokenId(tokenIdInput);
      if (!tokenIdBn) {
        setPositionStatus(null);
        setAccruedRewards(null);
        setCooldownRemaining(null);
        return null;
      }
      if (!stakingContract || !positionManager) {
        setPositionStatus(null);
        setAccruedRewards(null);
        setCooldownRemaining(null);
        return null;
      }

      setLoadingStatus(true);
      try {
        const tokenId = tokenIdBn.toString();

        let owner = null;
        try {
          owner = await positionManager.ownerOf(tokenId);
        } catch {
          owner = null;
        }

        const isOwnedByAccount =
          !!owner &&
          !!normalizedAccount &&
          owner.toLowerCase() === normalizedAccount.toLowerCase();

        let staked = false;
        try {
          staked = await stakingContract.isStaked(tokenId);
        } catch {
          staked = false;
        }

        let stakedOwner = null;
        if (staked) {
          try {
            stakedOwner = await stakingContract.stakedOwner(tokenId);
          } catch {
            stakedOwner = null;
          }
        }

        const isStakedByAccount =
          staked &&
          !!stakedOwner &&
          !!normalizedAccount &&
          stakedOwner.toLowerCase() === normalizedAccount.toLowerCase();

        let rewards = null;
        if (staked) {
          try {
            const pending = await stakingContract.pendingRewards(tokenId);
            rewards = pending.toString();
          } catch {
            try {
              const accrued = await stakingContract.accruedRewards(tokenId);
              rewards = accrued.toString();
            } catch {
              rewards = null;
            }
          }
        }

        let cooldown = null;
        if (staked) {
          try {
            const remaining = await stakingContract.cooldownRemaining(tokenId);
            cooldown = toNumberOrNull(remaining);
          } catch {
            cooldown = null;
          }
        }

        const status = {
          tokenId,
          owner,
          isOwnedByAccount,
          staked,
          stakedOwner,
          isStakedByAccount,
          canStake: isOwnedByAccount && !staked,
          canClaim: isStakedByAccount,
          canUnstake:
            isStakedByAccount && (cooldown === null || cooldown <= 0),
          canEmergencyWithdraw: isStakedByAccount,
        };

        setPositionStatus(status);
        setAccruedRewards(rewards);
        setCooldownRemaining(cooldown);
        return status;
      } catch (err) {
        setPositionStatus(null);
        setAccruedRewards(null);
        setCooldownRemaining(null);
        setError(
          new StakingError(
            StakingErrorCode.READ_FAILED,
            'Failed to load staking status for this token ID.',
            err
          )
        );
        return null;
      } finally {
        setLoadingStatus(false);
      }
    },
    [stakingContract, positionManager, normalizedAccount]
  );

  const refreshAll = useCallback(
    async (tokenIdInput) => {
      await Promise.all([
        refreshPositions(),
        refreshStakedTokenIds(),
        refreshCooldownPeriod(),
      ]);
      const target = tokenIdInput !== undefined ? tokenIdInput : selectedTokenId;
      if (target) {
        await refreshPositionStatus(target);
      }
    },
    [
      refreshPositions,
      refreshStakedTokenIds,
      refreshCooldownPeriod,
      refreshPositionStatus,
      selectedTokenId,
    ]
  );

  useEffect(() => {
    if (!normalizedAccount || !positionManager) {
      setOwnedPositions([]);
      return;
    }
    refreshPositions();
  }, [normalizedAccount, positionManager, refreshPositions]);

  useEffect(() => {
    if (!normalizedAccount || !stakingContract) {
      setStakedTokenIds([]);
      return;
    }
    refreshStakedTokenIds();
  }, [normalizedAccount, stakingContract, refreshStakedTokenIds]);

  useEffect(() => {
    if (!stakingContract) {
      setCooldownPeriod(null);
      return;
    }
    refreshCooldownPeriod();
  }, [stakingContract, refreshCooldownPeriod]);

  useEffect(() => {
    if (!selectedTokenId) {
      setPositionStatus(null);
      setAccruedRewards(null);
      setCooldownRemaining(null);
      return;
    }
    refreshPositionStatus(selectedTokenId);
  }, [selectedTokenId, refreshPositionStatus]);

  const selectTokenId = useCallback((tokenId) => {
    setError(null);
    setSelectedTokenId(tokenId === null || tokenId === undefined ? '' : String(tokenId));
  }, []);

  const validateTokenId = useCallback(
    async (tokenIdInput, { requireOwned = true, requireStaked = false } = {}) => {
      if (!normalizedAccount) {
        throw new StakingError(
          StakingErrorCode.NOT_CONNECTED,
          'Connect a wallet before interacting with staking.'
        );
      }
      if (!stakingContract || !positionManager) {
        throw new StakingError(
          StakingErrorCode.NO_PROVIDER,
          'Staking contracts are not configured.'
        );
      }
      const tokenIdBn = normalizeTokenId(tokenIdInput);
      if (!tokenIdBn) {
        throw new StakingError(
          StakingErrorCode.INVALID_TOKEN_ID,
          'Enter a valid numeric token ID.'
        );
      }
      const tokenId = tokenIdBn.toString();

      let owner = null;
      try {
        owner = await positionManager.ownerOf(tokenId);
      } catch {
        owner = null;
      }

      const isOwned =
        !!owner && owner.toLowerCase() === normalizedAccount.toLowerCase();

      let staked = false;
      try {
        staked = await stakingContract.isStaked(tokenId);
      } catch {
        staked = false;
      }

      let stakedOwner = null;
      if (staked) {
        try {
          stakedOwner = await stakingContract.stakedOwner(tokenId);
        } catch {
          stakedOwner = null;
        }
      }

      const isStakedByAccount =
        staked &&
        !!stakedOwner &&
        stakedOwner.toLowerCase() === normalizedAccount.toLowerCase();

      if (requireOwned && !isOwned) {
        throw new StakingError(
          StakingErrorCode.NOT_OWNED,
          `Token ID ${tokenId} is not owned by the connected wallet.`,
          { tokenId, owner }
        );
      }

      if (requireStaked) {
        if (!staked) {
          throw new StakingError(
            StakingErrorCode.NOT_STAKED,
            `Token ID ${tokenId} is not staked.`,
            { tokenId }
          );
        }
        if (!isStakedByAccount) {
          throw new StakingError(
            StakingErrorCode.NOT_OWNED,
            `Token ID ${tokenId} is staked by a different wallet.`,
            { tokenId, stakedOwner }
          );
        }
      }

      return { tokenId, owner, staked, stakedOwner, isOwned, isStakedByAccount };
    },
    [normalizedAccount, stakingContract, positionManager]
  );

  const sendTransaction = useCallback(
    async (actionName, buildTx) => {
      if (!stakingContractWithSigner) {
        throw new StakingError(
          StakingErrorCode.NO_PROVIDER,
          'A connected signer is required to send transactions.'
        );
      }
      setPendingAction(actionName);
      setError(null);
      try {
        const tx = await buildTx(stakingContractWithSigner);
        if (typeof onTransaction === 'function') {
          try {
            onTransaction(tx, actionName);
          } catch {
            // ignore callback errors
          }
        }
        setLastTx({ action: actionName, hash: tx.hash });
        const receipt = await tx.wait();
        await refreshAll();
        return receipt;
      } catch (err) {
        if (err instanceof StakingError) {
          setError(err);
          throw err;
        }
        const wrapped = new StakingError(
          StakingErrorCode.TRANSACTION_FAILED,
          `Failed to ${actionName}.`,
          err
        );
        setError(wrapped);
        throw wrapped;
      } finally {
        setPendingAction(null);
      }
    },
    [stakingContractWithSigner, onTransaction, refreshAll]
  );

  const stake = useCallback(
    async (tokenIdInput) => {
      const tokenId = tokenIdInput !== undefined ? tokenIdInput : selectedTokenId;
      const info = await validateTokenId(tokenId, { requireOwned: true });
      if (info.staked) {
        throw new StakingError(
          StakingErrorCode.ALREADY_STAKED,
          `Token ID ${info.tokenId} is already staked.`,
          { tokenId: info.tokenId, stakedOwner: info.stakedOwner }
        );
      }
      return sendTransaction('stake', (contract) => contract.stake(info.tokenId));
    },
    [selectedTokenId, validateTokenId, sendTransaction]
  );

  const claim = useCallback(
    async (tokenIdInput) => {
      const tokenId = tokenIdInput !== undefined ? tokenIdInput : selectedTokenId;
      const info = await validateTokenId(tokenId, {
        requireOwned: false,
        requireStaked: true,
      });
      return sendTransaction('claim', (contract) => contract.claim(info.tokenId));
    },
    [selectedTokenId, validateTokenId, sendTransaction]
  );

  const unstake = useCallback(
    async (tokenIdInput) => {
      const tokenId = tokenIdInput !== undefined ? tokenIdInput : selectedTokenId;
      const info = await validateTokenId(tokenId, {
        requireOwned: false,
        requireStaked: true,
      });
      let remaining = null;
      try {
        remaining = toNumberOrNull(
          await stakingContract.cooldownRemaining(info.tokenId)
        );
      } catch {
        remaining = null;
      }
      if (remaining !== null && remaining > 0) {
        throw new StakingError(
          StakingErrorCode.COOLDOWN_ACTIVE,
          `Cooldown is still active for token ID ${info.tokenId}.`,
          { tokenId: info.tokenId, cooldownRemaining: remaining }
        );
      }
      return sendTransaction('unstake', (contract) =>
        contract.unstake(info.tokenId)
      );
    },
    [selectedTokenId, validateTokenId, stakingContract, sendTransaction]
  );

  const emergencyWithdraw = useCallback(
    async (tokenIdInput) => {
      const tokenId = tokenIdInput !== undefined ? tokenIdInput : selectedTokenId;
      const info = await validateTokenId(tokenId, {
        requireOwned: false,
        requireStaked: true,
      });
      return sendTransaction('emergencyWithdraw', (contract) =>
        contract.emergencyWithdraw(info.tokenId)
      );
    },
    [selectedTokenId, validateTokenId, sendTransaction]
  );

  const clearError = useCallback(() => setError(null), []);

  const availablePositions = useMemo(
    () => ownedPositions.filter((p) => !p.staked),
    [ownedPositions]
  );

  return {
    // state
    ownedPositions,
    availablePositions,
    stakedTokenIds,
    selectedTokenId,
    positionStatus,
    accruedRewards,
    cooldownRemaining,
    cooldownPeriod,
    loadingPositions,
    loadingStatus,
    pendingAction,
    error,
    lastTx,

    // derived
    isConnected: !!normalizedAccount,
    canStake: !!positionStatus && positionStatus.canStake,
    canClaim: !!positionStatus && positionStatus.canClaim,
    canUnstake: !!positionStatus && positionStatus.canUnstake,
    canEmergencyWithdraw:
      !!positionStatus && positionStatus.canEmergencyWithdraw,

    // actions
    selectTokenId,
    refreshPositions,
    refreshStakedTokenIds,
    refreshPositionStatus,
    refreshAll,
    stake,
    claim,
    unstake,
    emergencyWithdraw,
    clearError,
  };
}

export default useEthereumStaking;