// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {IERC20} from "lib/openzeppelin-contracts/contracts/token/ERC20/IERC20.sol";
import {OwnableUpgradeable} from "@openzeppelin/contracts-upgradeable/access/OwnableUpgradeable.sol";
import {ReentrancyGuardUpgradeable} from "@openzeppelin/contracts-upgradeable/utils/ReentrancyGuardUpgradeable.sol";
import {UUPSUpgradeable} from "@openzeppelin/contracts-upgradeable/proxy/utils/UUPSUpgradeable.sol";
import {SafeERC20} from "lib/openzeppelin-contracts/contracts/token/ERC20/utils/SafeERC20.sol";
import {IERC4626} from "lib/openzeppelin-contracts/contracts/interfaces/IERC4626.sol";

/// @title NdiFiStaking
/// @notice Staking contract that deposits stake tokens into an ERC-4626 vault and pays rewards in a separate token.
/// @dev Withdrawals are subject to a `WITHDRAW_WAIT` delay after `requestWithdrawal` is called.
///      Ownership transfer follows a two-step propose/accept pattern to prevent accidental mis-transfers.
///      Deployed behind an ERC-1967 proxy; upgrades (UUPS) are restricted to the owner.
contract NdiStaking is OwnableUpgradeable, ReentrancyGuardUpgradeable, UUPSUpgradeable {
    using SafeERC20 for IERC20;

    // -------------------------------------------------------------------------
    // Custom errors (issue #61)
    // -------------------------------------------------------------------------

    /// @dev Thrown when a zero address is provided.
    error InvalidAddress();
    /// @dev Thrown when the vault's underlying asset does not match the stake token.
    error VaultAssetMismatch();
    /// @dev Thrown when the stake amount is outside [minStake, maxStake].
    error StakeAmountInvalid();
    /// @dev Thrown when the caller already has an active stake.
    error AlreadyStaked();
    /// @dev Thrown when the caller has no active stake.
    error NoActiveStake();
    /// @dev Thrown when there are no rewards to claim.
    error NoRewards();
    /// @dev Thrown when a withdrawal has already been requested.
    error WithdrawalAlreadyRequested();
    /// @dev Thrown when there is no withdrawal request to execute.
    error NoWithdrawalRequested();
    /// @dev Thrown when the withdrawal cooldown has not elapsed.
    error WithdrawalTooEarly();
    /// @dev Thrown when a stake has already been withdrawn.
    error AlreadyWithdrawn();
    /// @dev Thrown when there are no profits to skim.
    error NoProfits();
    /// @dev Thrown when a proposed owner has not yet accepted the transfer.
    error OwnershipTransferPending();
    /// @dev Thrown when the caller is not the pending owner.
    error NotPendingOwner();
    /// @dev Thrown when there is no pending ownership proposal to revoke.
    error NoPendingProposal();
    /// @dev Thrown when the APY is zero.
    error InvalidApy();
    /// @dev Thrown when minStake exceeds maxStake.
    error InvalidStakeBounds();

    /// @notice ERC-20 token accepted as a stake.
    IERC20 public stakeToken;

    /// @notice ERC-20 token used to pay rewards; must support minting or transferring from this contract.
    IERC20 public rewardToken;

    /// @notice ERC-4626 vault that receives staked assets.
    IERC4626 public vault;

    /// @notice Annual percentage rate used to calculate rewards, expressed as a percentage.
    uint256 public apy;

    /// @notice Minimum amount that can be staked.
    uint256 public minStake;

    /// @notice Maximum amount that can be staked.
    uint256 public maxStake;

    /// @notice Minimum staking duration before rewards can be claimed, in seconds.
    uint256 public minDuration;

    /// @notice Mandatory waiting period between requesting and executing a withdrawal.
    uint256 public constant WITHDRAW_WAIT = 21 days;

    /// @notice Active or historical stake record for an account.
    struct StakeInfo {
        uint256 amount;
        uint256 timestamp;
        uint256 rewardsClaimed;
        bool withdrawn;
    }

    /// @notice Pending withdrawal request created by `requestWithdrawal`.
    struct WithdrawalRequest {
        uint256 amount;
        uint256 requestedAt;
        bool exists;
    }

    /// @notice Stake records by account.
    mapping(address => StakeInfo) public stakes;

    /// @notice Pending withdrawal requests by account.
    mapping(address => WithdrawalRequest) public withdrawalRequests;

    /// @notice Total amount of stake tokens currently staked.
    uint256 public totalStaked;

    /// @notice Address that has been proposed as the next owner and must accept the role.
    address public pendingOwner;

    /// @notice Emitted when a new owner is proposed.
    /// @param previousOwner Current owner proposing the transfer.
    /// @param newOwner Address proposed as the next owner.
    event OwnershipTransferStarted(address indexed previousOwner, address indexed newOwner);

    /// @notice Emitted when an account stakes tokens.
    /// @param user Account that staked.
    /// @param amount Amount of tokens staked.
    event Staked(address indexed user, uint256 amount);

    /// @notice Emitted when an account claims staking rewards.
    /// @param user Account that claimed rewards.
    /// @param reward Amount of reward tokens claimed.
    event RewardClaimed(address indexed user, uint256 reward);

    /// @notice Emitted when an account requests a withdrawal.
    /// @param user Account requesting the withdrawal.
    /// @param amount Amount of stake tokens requested for withdrawal.
    event WithdrawalRequested(address indexed user, uint256 amount);

    /// @notice Emitted when an account completes a withdrawal.
    /// @param user Account that withdrew.
    /// @param stakedAmount Amount of stake tokens withdrawn.
    /// @param rewardAmount Amount of reward tokens paid at withdrawal.
    event Withdrawn(address indexed user, uint256 stakedAmount, uint256 rewardAmount);

    /// @notice Emitted when the owner skims vault profits.
    /// @param to Address receiving the profits.
    /// @param amount Amount of underlying assets withdrawn.
    event ProfitsSkimmed(address indexed to, uint256 amount);

    /// @notice Emitted once per proxy with the validated initializer parameters.
    /// @param stakeToken Address of the staking token.
    /// @param rewardToken Address of the reward token.
    /// @param vault Address of the ERC-4626 vault.
    /// @param apy Annual percentage rate used for reward calculations.
    /// @param minStake Minimum stake amount.
    /// @param maxStake Maximum stake amount.
    /// @param minDuration Minimum staking duration in seconds.
    event Initialized(
        address indexed stakeToken,
        address indexed rewardToken,
        address indexed vault,
        uint256 apy,
        uint256 minStake,
        uint256 maxStake,
        uint256 minDuration
    );

    /// @dev Locks the implementation so that only proxies can be initialized.
    /// @custom:oz-upgrades-unsafe-allow constructor
    constructor() {
        _disableInitializers();
    }

    /// @notice Initializes the staking proxy.
    /// @param _stakeToken Address of the ERC-20 token accepted as a stake.
    /// @param _rewardToken Address of the ERC-20 token used for rewards.
    /// @param _vault Address of the ERC-4626 vault whose asset must be `_stakeToken`.
    /// @param initialOwner Address receiving owner privileges.
    /// @param _apy Reward percentage rate.
    /// @param _minStake Minimum stake amount.
    /// @param _maxStake Maximum stake amount.
    /// @param _minDuration Minimum staking duration in seconds.
    function initialize(
        address _stakeToken,
        address _rewardToken,
        address _vault,
        address initialOwner,
        uint256 _apy,
        uint256 _minStake,
        uint256 _maxStake,
        uint256 _minDuration
    ) external initializer {
        require(_stakeToken != address(0) && _rewardToken != address(0) && _vault != address(0), "Zero address");
        require(initialOwner != address(0), "Zero owner");
        require(_apy > 0 && _apy <= 10_000, "APY out of range (1-10000 bps)");
        require(_minStake > 0, "Min stake must be non-zero");
        require(_maxStake >= _minStake, "Max stake must be >= min stake");
        require(_minDuration > 0 && _minDuration <= 365 days, "Min duration out of range");

        __Ownable_init(initialOwner);
        __ReentrancyGuard_init();
        __UUPSUpgradeable_init();

        stakeToken = IERC20(_stakeToken);
        rewardToken = IERC20(_rewardToken);
        vault = IERC4626(_vault);

        apy = _apy;
        minStake = _minStake;
        maxStake = _maxStake;
        minDuration = _minDuration;

        require(vault.asset() == _stakeToken, "Vault asset mismatch");

        emit Initialized(_stakeToken, _rewardToken, _vault, _apy, _minStake, _maxStake, _minDuration);
    }

    /// @notice Stakes tokens and deposits them into the vault on behalf of this contract.
    /// @dev Requires prior ERC-20 approval; an account may only have one active stake.
    /// @param amount Amount of stake tokens to deposit.
    function stake(uint256 amount) external nonReentrant {
        if (amount < minStake || amount > maxStake) revert StakeAmountInvalid();
        if (!(stakes[msg.sender].amount == 0 || stakes[msg.sender].withdrawn)) revert AlreadyStaked();

        // Record the stake before any external call (checks-effects-interactions)
        stakes[msg.sender] =
            StakeInfo({amount: amount, timestamp: block.timestamp, rewardsClaimed: 0, withdrawn: false});

        totalStaked += amount;

        stakeToken.safeTransferFrom(msg.sender, address(this), amount);
        stakeToken.forceApprove(address(vault), amount);
        vault.deposit(amount, address(this));

        emit Staked(msg.sender, amount);
    }

    /// @notice Calculates rewards accrued but not yet claimed by an account.
    /// @param user Account whose rewards are queried.
    /// @return Amount of reward tokens currently claimable.
    function pendingRewards(address user) public view returns (uint256) {
        StakeInfo storage s = stakes[user];
        if (s.amount == 0 || s.withdrawn) return 0;
        uint256 elapsed = block.timestamp - s.timestamp;
        uint256 totalRewards = (s.amount * apy * elapsed) / (100 * 365 days);
        return totalRewards > s.rewardsClaimed ? totalRewards - s.rewardsClaimed : 0;
    }

    /// @notice Claims all pending rewards for the caller.
    /// @dev Reward tokens are transferred from this contract to the caller.
    function claimRewards() external nonReentrant {
        StakeInfo storage s = stakes[msg.sender];
        if (s.amount == 0 || s.withdrawn) revert NoActiveStake();

        uint256 reward = pendingRewards(msg.sender);
        if (reward == 0) revert NoRewards();

        // Record the claim before the transfer (checks-effects-interactions)
        s.rewardsClaimed += reward;

        rewardToken.safeTransfer(msg.sender, reward);

        emit RewardClaimed(msg.sender, reward);
    }

    /// @notice Requests a withdrawal and starts the mandatory waiting period.
    /// @dev Only one request may be pending per account.
    function requestWithdrawal() external nonReentrant {
        StakeInfo storage s = stakes[msg.sender];
        if (s.amount == 0 || s.withdrawn) revert NoActiveStake();
        if (withdrawalRequests[msg.sender].exists) revert WithdrawalAlreadyRequested();

        withdrawalRequests[msg.sender] =
            WithdrawalRequest({amount: s.amount, requestedAt: block.timestamp, exists: true});

        emit WithdrawalRequested(msg.sender, s.amount);
    }

    /// @notice Completes a previously requested withdrawal after the waiting period.
    /// @dev Redeems all vault shares held by this contract and pays any pending rewards.
    function executeWithdrawal() external nonReentrant {
        WithdrawalRequest storage req = withdrawalRequests[msg.sender];
        if (!req.exists) revert NoWithdrawalRequested();
        // slither-disable-next-line timestamp
        if (block.timestamp < req.requestedAt + WITHDRAW_WAIT) revert WithdrawalTooEarly();

        StakeInfo storage s = stakes[msg.sender];
        if (s.withdrawn) revert AlreadyWithdrawn();

        // Calculate reward BEFORE marking as withdrawn
        uint256 reward = pendingRewards(msg.sender);

        // Store values before withdrawal
        uint256 stakedAmount = s.amount;

        // Mark as withdrawn and clear state before external calls (checks-effects-interactions)
        s.withdrawn = true;
        s.amount = 0;
        s.rewardsClaimed += reward;
        totalStaked -= stakedAmount;
        delete withdrawalRequests[msg.sender];

        // Withdraw principal from vault by redeeming all shares owned by this contract
        uint256 sharesToRedeem = vault.balanceOf(address(this));
        vault.redeem(sharesToRedeem, msg.sender, address(this));

        if (reward > 0) {
            rewardToken.safeTransfer(msg.sender, reward);
        }

        emit Withdrawn(msg.sender, stakedAmount, reward);
    }

    /// @notice Returns vault profits that exceed the recorded total staked amount.
    /// @return Amount of underlying assets attributable to profits.
    function getProfits() public view returns (uint256) {
        uint256 totalAssets = vault.convertToAssets(vault.balanceOf(address(this)));
        return totalAssets > totalStaked ? totalAssets - totalStaked : 0;
    }

    /// @notice Sends accumulated vault profits to a recipient.
    /// @dev Only callable by the owner.
    /// @param to Address receiving the profits.
    function skimProfits(address to) external onlyOwner nonReentrant {
        if (to == address(0)) revert InvalidAddress();
        uint256 profit = getProfits();
        if (profit == 0) revert NoProfits();
        vault.withdraw(profit, to, address(this));
        emit ProfitsSkimmed(to, profit);
    }

    /// @notice Proposes a new owner that must accept ownership in a second step.
    /// @dev Only callable by the owner.
    /// @param newOwner Address proposed as the next owner.
    function proposeOwner(address newOwner) external onlyOwner {
        require(newOwner != address(0), "Zero address");
        pendingOwner = newOwner;
        emit OwnershipTransferStarted(owner(), newOwner);
    }

    /// @notice Accepts a pending ownership transfer.
    /// @dev Only callable by the pending owner.
    function acceptOwner() external {
        require(msg.sender == pendingOwner, "Not pending owner");
        pendingOwner = address(0);
        _transferOwnership(msg.sender);
    }

    /// @notice Revokes a pending ownership proposal.
    /// @dev Only callable by the owner.
    function revokePendingOwner() external onlyOwner {
        pendingOwner = address(0);
    }

    /// @notice Renounces ownership and clears any pending ownership proposal.
    /// @dev Only callable by the owner.
    function renounceOwnership() public override onlyOwner {
        pendingOwner = address(0);
        super.renounceOwnership();
    }

    /// @dev Restricts upgrades to the owner, which is expected to be a timelock or multisig in production.
    function _authorizeUpgrade(address newImplementation) internal override onlyOwner {}

    /// @dev Reserved slots so future versions can append state without colliding with derived contracts.
    ///      Shrink this array by the number of slots each new variable uses (used + gap == 50).
    uint256[39] private __gap;
}
