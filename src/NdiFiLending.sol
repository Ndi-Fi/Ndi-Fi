// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {ERC20} from "lib/openzeppelin-contracts/contracts/token/ERC20/ERC20.sol";
import {Ownable} from "lib/openzeppelin-contracts/contracts/access/Ownable.sol";
import {ReentrancyGuard} from "lib/openzeppelin-contracts/contracts/utils/ReentrancyGuard.sol";
import {Pausable} from "lib/openzeppelin-contracts/contracts/utils/Pausable.sol";
import {NdiFiVault} from "./NdiFiVault.sol";
import {IERC20} from "lib/openzeppelin-contracts/contracts/token/ERC20/IERC20.sol";
import {AggregatorV3Interface} from
    "lib/chainlink-brownie-contracts/contracts/src/v0.8/shared/interfaces/AggregatorV3Interface.sol";

/// @title NdiFiLending
/// @notice Collateralized lending market backed by liquidity in `NdiFiVault`.
/// @dev Loan terms and collateral parameters are configured by the owner via `initialize` and the setter functions.
///      Ownership transfer follows a two-step propose/accept pattern to prevent accidental mis-transfers.
contract NdiFiLending is Ownable, ReentrancyGuard, Pausable {
    // -------------------------------------------------------------------------
    // Custom errors (issue #61)
    // -------------------------------------------------------------------------

    /// @dev Thrown when a proposed owner has not yet accepted the transfer.
    error OwnershipTransferPending();
    /// @dev Thrown when the caller is not the pending owner.
    error NotPendingOwner();
    /// @dev Thrown when there is no pending ownership proposal to revoke.
    error NoPendingProposal();
    /// @dev Thrown when the market is called before initialization.
    error NotInitialized();
    /// @dev Thrown when initialize is called a second time.
    error AlreadyInitialized();
    /// @dev Thrown when the caller is not the authorized liquidator.
    error NotAuthorizedLiquidator();
    /// @dev Thrown when a zero address is provided.
    error InvalidAddress();
    /// @dev Thrown when an amount is zero.
    error AmountZero();
    /// @dev Thrown when a collateral token is already registered.
    error TokenAlreadySupported();
    /// @dev Thrown when a collateral token is not registered.
    error TokenNotSupported();
    /// @dev Thrown when the collateral factor is out of range.
    error InvalidCollateralFactor();
    /// @dev Thrown when the liquidation threshold is out of range or below the collateral factor.
    error InvalidLiquidationThreshold();
    /// @dev Thrown when the origination fee rate exceeds the maximum allowed.
    error OriginationFeeRateTooHigh();
    /// @dev Thrown when the liquidation penalty exceeds the maximum allowed.
    error LiquidationPenaltyTooHigh();
    /// @dev Thrown when the borrower has no collateral deposited.
    error NoCollateralDeposited();
    /// @dev Thrown when the borrower already has an active loan.
    error ExistingLoanActive();
    /// @dev Thrown when the vault has insufficient liquidity to fulfil the loan.
    error InsufficientVaultLiquidity();
    /// @dev Thrown when the requested loan value exceeds the collateral limit.
    error LoanExceedsCollateralLimit();
    /// @dev Thrown when the borrower has insufficient collateral for the loan.
    error InsufficientCollateral();
    /// @dev Thrown when there is no active loan to repay.
    error NoActiveLoan();
    /// @dev Thrown when repayment amount does not equal total debt.
    error MustRepayFullDebt();
    /// @dev Thrown when a loan is not eligible for liquidation.
    error LoanNotLiquidatable();
    /// @dev Thrown when a price feed returns a non-positive price.
    error InvalidPrice();
    /// @dev Thrown when an ERC-20 transfer fails.
    error TransferFailed();
    /// @notice Loan record for a borrower.
    /// @dev `collateralAmount` is the token amount locked for this loan, not a USD value.
    struct Loan {
        uint256 principal; // Original borrowed amount
        uint256 originationFee; // One-time origination fee
        uint256 collateralAmount; // Actual collateral locked for this loan
        uint256 startTime; // Loan start timestamp
        bool isActive; // Loan status
    }

    /// @notice Supported collateral token and the price feed used to value it.
    struct CollateralToken {
        address tokenAddress;
        AggregatorV3Interface priceFeed;
    }

    /// @notice Configuration for a supported collateral token, including its Chainlink price feed.
    mapping(address => CollateralToken) public supportedCollateralTokens;

    /// @notice List of collateral tokens currently accepted by the market.
    address[] public supportedCollateralTokenAddresses;

    /// @notice ERC-20 token lent to borrowers.
    IERC20 public immutable lendingToken;

    /// @notice Vault that supplies loan liquidity.
    NdiFiVault public immutable vault;
    AggregatorV3Interface internal lendingTokenPriceFeed;

    /// @notice Maximum loan-to-value percentage, e.g. 75 means 75%.
    uint256 public collateralFactor;

    /// @notice Collateral value percentage at which a loan becomes liquidatable, e.g. 85 means 85%.
    uint256 public liquidationThreshold;

    /// @notice One-time origination fee rate in basis points, charged when a loan is taken.
    uint256 public originationFeeRate;

    /// @notice Liquidation penalty in basis points applied to repaid debt value.
    uint256 public liquidationPenalty;

    /// @notice Number of seconds in a year, used by interest and reward calculations.
    uint256 public constant SECONDS_PER_YEAR = 365 * 24 * 60 * 60;

    /// @notice Basis point divisor (10,000).
    uint256 public constant BASIS_POINTS = 10000;

    /// @notice Unlocked collateral balances by account and token.
    mapping(address => mapping(address => uint256)) public collateralBalances;

    /// @notice Collateral locked against active loans by account and token.
    mapping(address => mapping(address => uint256)) public lockedCollateral;

    /// @notice Active and historical loan records by borrower.
    mapping(address => Loan) public loans;

    /// @notice Total collateral deposited across all accounts.
    uint256 public totalCollateral;

    /// @notice Total principal currently borrowed across all loans.
    uint256 public totalBorrowed;

    // Initialization tracking
    bool private initialized;

    // -------------------------------------------------------------------------
    // Two-step ownership state (issue #58)
    // -------------------------------------------------------------------------

    /// @notice Address that has been proposed as the next owner but has not yet accepted.
    address public pendingOwner;

    // -------------------------------------------------------------------------
    // Events (issue #62 additions marked with *new*)
    // -------------------------------------------------------------------------

    /// @notice Emitted when a user deposits collateral.
    /// @param user Account that deposited the collateral.
    /// @param amount Amount of collateral deposited.
    event CollateralDeposited(address indexed user, uint256 amount);

    /// @notice Emitted when a user withdraws unlocked collateral.
    /// @param user Account that withdrew the collateral.
    /// @param amount Amount of collateral withdrawn.
    event CollateralWithdrawn(address indexed user, uint256 amount);

    /// @notice Emitted when a borrower takes a new loan.
    /// @param user Borrower receiving the loan.
    /// @param principal Principal amount borrowed.
    /// @param collateralLocked Amount of collateral locked for the loan.
    event LoanTaken(address indexed user, uint256 principal, uint256 collateralLocked);

    /// @notice Emitted when a borrower repays an active loan in full.
    /// @param user Borrower repaying the loan.
    /// @param amount Total amount repaid, including the origination fee.
    /// @param originationFee Origination fee included in the repayment.
    event LoanRepaid(address indexed user, uint256 amount, uint256 originationFee);

    /// @notice Emitted when an undercollateralized loan is liquidated.
    /// @param borrower Borrower whose loan was liquidated.
    /// @param liquidator Account that repaid the debt and seized collateral.
    /// @param collateralSeized Value of collateral seized, price-denominated.
    /// @param debtRepaid Amount of debt repaid by the liquidator.
    event LoanLiquidated(
        address indexed borrower, address indexed liquidator, uint256 collateralSeized, uint256 debtRepaid
    );

    /// @notice Emitted when the origination fee rate is updated.
    /// @param oldRate Previous origination fee rate in basis points.
    /// @param newRate New origination fee rate in basis points.
    event OriginationFeeRateUpdated(uint256 oldRate, uint256 newRate);

    /// @notice Emitted once when the market parameters are initialized.
    /// @param collateralFactor Initial loan-to-value percentage.
    /// @param liquidationThreshold Initial liquidation threshold percentage.
    /// @param originationFeeRate Initial origination fee rate in basis points.
    /// @param penalty Initial liquidation penalty in basis points.
    event ContractInitialized(
        uint256 collateralFactor, uint256 liquidationThreshold, uint256 originationFeeRate, uint256 penalty
    );

    // *new* events (issue #62) ------------------------------------------------

    /// @notice Emitted when the collateral factor is updated.
    /// @param oldFactor Previous loan-to-value percentage.
    /// @param newFactor New loan-to-value percentage.
    event CollateralFactorUpdated(uint256 oldFactor, uint256 newFactor);

    /// @notice Emitted when the liquidation threshold is updated.
    /// @param oldThreshold Previous liquidation threshold percentage.
    /// @param newThreshold New liquidation threshold percentage.
    event LiquidationThresholdUpdated(uint256 oldThreshold, uint256 newThreshold);

    /// @notice Emitted when the liquidation penalty is updated.
    /// @param oldPenalty Previous liquidation penalty in basis points.
    /// @param newPenalty New liquidation penalty in basis points.
    event LiquidationPenaltyUpdated(uint256 oldPenalty, uint256 newPenalty);

    /// @notice Emitted when the market is paused.
    event MarketPaused(address indexed by);

    /// @notice Emitted when the market is unpaused.
    event MarketUnpaused(address indexed by);

    /// @notice Emitted when a collateral token is added.
    /// @param tokenAddress Address of the new collateral token.
    /// @param priceFeedAddress Address of its Chainlink price feed.
    event CollateralTokenAdded(address indexed tokenAddress, address indexed priceFeedAddress);

    /// @notice Emitted when a collateral token is removed.
    /// @param tokenAddress Address of the removed collateral token.
    event CollateralTokenRemoved(address indexed tokenAddress);

    // *new* events (issue #58) ------------------------------------------------

    /// @notice Emitted when a new owner is proposed.
    /// @param currentOwner Current owner proposing the transfer.
    /// @param proposedOwner Address proposed as the next owner.
    event OwnershipTransferStarted(address indexed currentOwner, address indexed proposedOwner);

    /// @notice Emitted when the pending owner accepts and ownership changes.
    /// @param previousOwner Previous owner address.
    /// @param newOwner New owner address.
    event OwnershipTransferred2Step(address indexed previousOwner, address indexed newOwner);

    /// @notice Emitted when a pending ownership proposal is revoked.
    /// @param revokedCandidate The address whose pending proposal was cancelled.
    event OwnershipTransferRevoked(address indexed revokedCandidate);

    modifier onlyLiquidator() {
        if (msg.sender != owner()) revert NotAuthorizedLiquidator();
        _;
    }

    modifier onlyInitialized() {
        if (!initialized) revert NotInitialized();
        _;
    }

    /// @notice Deploys the lending market.
    /// @param _lendingToken ERC-20 token lent to borrowers.
    /// @param _vault Vault that holds the available liquidity.
    /// @param _lendingTokenPriceFeed Chainlink price feed for the lending token.
    constructor(IERC20 _lendingToken, NdiFiVault _vault, AggregatorV3Interface _lendingTokenPriceFeed)
        Ownable(msg.sender)
    {
        if (address(_lendingToken) == address(0)) revert InvalidAddress();
        if (address(_vault) == address(0)) revert InvalidAddress();

        lendingToken = _lendingToken;
        vault = _vault;
        lendingTokenPriceFeed = _lendingTokenPriceFeed;
    }

    /// @notice Adds a collateral token and its Chainlink price feed.
    /// @dev Only callable by the owner. The token must not already be supported.
    /// @param _tokenAddress Address of the collateral ERC-20 token.
    /// @param _priceFeedAddress Address of the token's Chainlink price feed.
    function addCollateralToken(address _tokenAddress, address _priceFeedAddress) external onlyOwner {
        if (_tokenAddress == address(0)) revert InvalidAddress();
        if (_priceFeedAddress == address(0)) revert InvalidAddress();
        if (supportedCollateralTokens[_tokenAddress].tokenAddress != address(0)) revert TokenAlreadySupported();

        supportedCollateralTokens[_tokenAddress] =
            CollateralToken({tokenAddress: _tokenAddress, priceFeed: AggregatorV3Interface(_priceFeedAddress)});
        supportedCollateralTokenAddresses.push(_tokenAddress);

        emit CollateralTokenAdded(_tokenAddress, _priceFeedAddress);
    }

    /// @notice Removes a collateral token from the supported set.
    /// @dev Only callable by the owner.
    /// @param _tokenAddress Address of the collateral token to remove.
    function removeCollateralToken(address _tokenAddress) external onlyOwner {
        if (supportedCollateralTokens[_tokenAddress].tokenAddress == address(0)) revert TokenNotSupported();

        delete supportedCollateralTokens[_tokenAddress];

        for (uint256 i = 0; i < supportedCollateralTokenAddresses.length; i++) {
            if (supportedCollateralTokenAddresses[i] == _tokenAddress) {
                supportedCollateralTokenAddresses[i] =
                    supportedCollateralTokenAddresses[supportedCollateralTokenAddresses.length - 1];
                supportedCollateralTokenAddresses.pop();
                break;
            }
        }

        emit CollateralTokenRemoved(_tokenAddress);
    }

    /// @notice Sets the initial market parameters and marks the contract initialized.
    /// @dev Only callable by the owner and only once. Emits `ContractInitialized`.
    /// @param _collateralFactor Loan-to-value percentage (1-100).
    /// @param _liquidationThreshold Liquidation threshold percentage, greater than `_collateralFactor`.
    /// @param _originationFeeRate One-time origination fee rate in basis points (max 10%).
    /// @param _liquidationPenalty Liquidation penalty in basis points (max 20%).
    function initialize(
        uint256 _collateralFactor,
        uint256 _liquidationThreshold,
        uint256 _originationFeeRate,
        uint256 _liquidationPenalty
    ) external onlyOwner {
        if (initialized) revert AlreadyInitialized();
        if (_collateralFactor == 0 || _collateralFactor > 100) revert InvalidCollateralFactor();
        if (_liquidationThreshold > 100 || _liquidationThreshold <= _collateralFactor) {
            revert InvalidLiquidationThreshold();
        }
        if (_originationFeeRate > 1000) revert OriginationFeeRateTooHigh();
        if (_liquidationPenalty > 2000) revert LiquidationPenaltyTooHigh();

        collateralFactor = _collateralFactor;
        liquidationThreshold = _liquidationThreshold;
        originationFeeRate = _originationFeeRate;
        liquidationPenalty = _liquidationPenalty;

        initialized = true;

        emit ContractInitialized(_collateralFactor, _liquidationThreshold, _originationFeeRate, _liquidationPenalty);
    }

    /// @notice Updates the maximum loan-to-value percentage.
    /// @dev Only callable by the owner after initialization; must remain below the liquidation threshold.
    /// @param _newFactor New loan-to-value percentage (1-100).
    function setCollateralFactor(uint256 _newFactor) external onlyOwner onlyInitialized {
        if (_newFactor == 0 || _newFactor > 100) revert InvalidCollateralFactor();
        if (_newFactor >= liquidationThreshold) revert InvalidCollateralFactor();
        uint256 oldFactor = collateralFactor;
        collateralFactor = _newFactor;
        emit CollateralFactorUpdated(oldFactor, _newFactor);
    }

    /// @notice Updates the collateral value percentage at which loans become liquidatable.
    /// @dev Only callable by the owner after initialization; must be greater than the collateral factor.
    /// @param _newThreshold New liquidation threshold percentage.
    function setLiquidationThreshold(uint256 _newThreshold) external onlyOwner onlyInitialized {
        if (_newThreshold > 100 || _newThreshold <= collateralFactor) revert InvalidLiquidationThreshold();
        uint256 oldThreshold = liquidationThreshold;
        liquidationThreshold = _newThreshold;
        emit LiquidationThresholdUpdated(oldThreshold, _newThreshold);
    }

    /// @notice Updates the one-time origination fee rate.
    /// @dev Only callable by the owner after initialization; emits `OriginationFeeRateUpdated`.
    /// @param _newRate New origination fee rate in basis points (max 1,000).
    function setOriginationFeeRate(uint256 _newRate) external onlyOwner onlyInitialized {
        if (_newRate > 1000) revert OriginationFeeRateTooHigh();
        uint256 oldRate = originationFeeRate;
        originationFeeRate = _newRate;
        emit OriginationFeeRateUpdated(oldRate, _newRate);
    }

    /// @notice Updates the penalty applied when a loan is liquidated.
    /// @dev Only callable by the owner after initialization.
    /// @param _newPenalty New liquidation penalty in basis points (max 2,000).
    function setLiquidationPenalty(uint256 _newPenalty) external onlyOwner onlyInitialized {
        if (_newPenalty > 2000) revert LiquidationPenaltyTooHigh();
        uint256 oldPenalty = liquidationPenalty;
        liquidationPenalty = _newPenalty;
        emit LiquidationPenaltyUpdated(oldPenalty, _newPenalty);
    }

    /// @notice Pauses deposits, withdrawals, borrowing, repayments and liquidations.
    /// @dev Only callable by the owner.
    function pause() external onlyOwner {
        _pause();
        emit MarketPaused(msg.sender);
    }

    /// @notice Resumes all paused market operations.
    /// @dev Only callable by the owner.
    function unpause() external onlyOwner {
        _unpause();
        emit MarketUnpaused(msg.sender);
    }

    /// @notice Deposits a supported collateral token on behalf of the caller.
    /// @dev Requires prior ERC-20 approval to this contract and an initialized, unpaused market.
    /// @param _tokenAddress Address of the supported collateral token.
    /// @param _amount Amount of collateral to deposit.
    function depositCollateral(address _tokenAddress, uint256 _amount)
        external
        whenNotPaused
        nonReentrant
        onlyInitialized
    {
        if (_amount == 0) revert AmountZero();
        if (supportedCollateralTokens[_tokenAddress].tokenAddress == address(0)) revert TokenNotSupported();

        collateralBalances[msg.sender][_tokenAddress] += _amount;
        totalCollateral += _amount;

        _safeTransferFrom(IERC20(_tokenAddress), msg.sender, address(this), _amount);

        emit CollateralDeposited(msg.sender, _amount);
    }

    /// @notice Withdraws collateral that is not locked against an active loan.
    /// @dev Reverts if the requested amount exceeds the unlocked balance.
    /// @param _tokenAddress Address of the collateral token.
    /// @param _amount Amount of collateral to withdraw.
    function withdrawCollateral(address _tokenAddress, uint256 _amount)
        external
        whenNotPaused
        nonReentrant
        onlyInitialized
    {
        if (_amount == 0) revert AmountZero();
        if (collateralBalances[msg.sender][_tokenAddress] < _amount) revert InsufficientCollateral();

        uint256 lockedCollateralTokens = _getLockedCollateral(msg.sender, _tokenAddress);
        uint256 availableCollateral = collateralBalances[msg.sender][_tokenAddress] - lockedCollateralTokens;
        if (_amount > availableCollateral) revert InsufficientCollateral();

        collateralBalances[msg.sender][_tokenAddress] -= _amount;
        totalCollateral -= _amount;

        _safeTransfer(IERC20(_tokenAddress), msg.sender, _amount);

        emit CollateralWithdrawn(msg.sender, _amount);
    }

    /// @notice Calculates the price-denominated value of all collateral deposited by an account.
    /// @param _user Account whose collateral is valued.
    /// @return Total collateral value across every supported token.
    function getCollateralValue(address _user) public view returns (uint256) {
        uint256 totalCollateralValue = 0;
        for (uint256 i = 0; i < supportedCollateralTokenAddresses.length; i++) {
            address tokenAddress = supportedCollateralTokenAddresses[i];
            uint256 collateralAmount = collateralBalances[_user][tokenAddress];
            if (collateralAmount > 0) {
                uint256 tokenPrice = _getLatestPrice(supportedCollateralTokens[tokenAddress].priceFeed);
                uint256 collateralDecimals = ERC20(tokenAddress).decimals();
                totalCollateralValue += (collateralAmount * tokenPrice) / (10 ** collateralDecimals);
            }
        }
        return totalCollateralValue;
    }

    /// @notice Borrows lending tokens against the caller's collateral.
    /// @dev The caller may have at most one active loan; the net proceeds are sent from the vault.
    /// @param _amount Principal amount to borrow, including the origination fee.
    function takeLoan(uint256 _amount) external whenNotPaused nonReentrant onlyInitialized {
        if (getCollateralValue(msg.sender) == 0) revert NoCollateralDeposited();
        if (_amount == 0) revert AmountZero();
        if (loans[msg.sender].isActive) revert ExistingLoanActive();

        // Calculate one-time origination fee
        uint256 originationFee = (_amount * originationFeeRate) / BASIS_POINTS;
        uint256 netLoanAmount = _amount - originationFee;

        // Check vault has sufficient liquidity
        if (vault.getAvailableLiquidity() < netLoanAmount) revert InsufficientVaultLiquidity();

        uint256 collateralValue = getCollateralValue(msg.sender);
        uint256 maxLoanValue = (collateralValue * collateralFactor) / 100;

        uint256 lendingTokenPrice = _getLatestPrice(lendingTokenPriceFeed);
        uint256 lendingDecimals = ERC20(address(lendingToken)).decimals();
        uint256 requestedLoanValue = (_amount * lendingTokenPrice) / (10 ** lendingDecimals);

        if (requestedLoanValue > maxLoanValue) revert LoanExceedsCollateralLimit();

        uint256 requiredCollateralValue = (requestedLoanValue * 100) / collateralFactor;
        if (collateralValue < requiredCollateralValue) revert InsufficientCollateral();

        uint256 lockedCollateralValue = 0;
        uint256 totalLockedCollateral = 0;

        for (uint256 i = 0; i < supportedCollateralTokenAddresses.length; i++) {
            address tokenAddress = supportedCollateralTokenAddresses[i];
            uint256 availableAmount =
                collateralBalances[msg.sender][tokenAddress] - lockedCollateral[msg.sender][tokenAddress];

            if (availableAmount > 0) {
                uint256 tokenPrice = _getLatestPrice(supportedCollateralTokens[tokenAddress].priceFeed);
                uint256 collateralDecimals = ERC20(tokenAddress).decimals();
                uint256 availableValue = (availableAmount * tokenPrice) / (10 ** collateralDecimals);

                if (availableValue > 0) {
                    uint256 amountToLock;
                    if (lockedCollateralValue + availableValue >= requiredCollateralValue) {
                        amountToLock = ((requiredCollateralValue - lockedCollateralValue) * (10 ** collateralDecimals))
                            / tokenPrice;
                    } else {
                        amountToLock = availableAmount;
                    }

                    lockedCollateral[msg.sender][tokenAddress] += amountToLock;
                    totalLockedCollateral += amountToLock;
                    lockedCollateralValue += (amountToLock * tokenPrice) / (10 ** collateralDecimals);

                    if (lockedCollateralValue >= requiredCollateralValue) {
                        break;
                    }
                }
            }
        }

        loans[msg.sender] = Loan({
            principal: _amount,
            originationFee: originationFee,
            collateralAmount: totalLockedCollateral,
            startTime: block.timestamp,
            isActive: true
        });

        totalBorrowed += _amount;

        // Get lending tokens from vault and send net amount to borrower
        vault.withdrawForLoan(msg.sender, netLoanAmount);

        emit LoanTaken(msg.sender, _amount, totalLockedCollateral);
    }

    /// @notice Repays an active loan in full and unlocks the borrower's collateral.
    /// @dev Requires ERC-20 approval for the total debt (principal plus origination fee).
    /// @param _amount Full debt amount to repay.
    function repayLoan(uint256 _amount) external whenNotPaused nonReentrant onlyInitialized {
        Loan storage userLoan = loans[msg.sender];
        if (!userLoan.isActive) revert NoActiveLoan();
        if (_amount == 0) revert AmountZero();

        uint256 totalDebt = userLoan.principal + userLoan.originationFee;
        if (_amount != totalDebt) revert MustRepayFullDebt();

        // Clear the loan state before external interaction (CEI ordering)
        userLoan.isActive = false;
        totalBorrowed -= userLoan.principal;

        for (uint256 i = 0; i < supportedCollateralTokenAddresses.length; i++) {
            address tokenAddress = supportedCollateralTokenAddresses[i];
            lockedCollateral[msg.sender][tokenAddress] = 0;
        }

        emit LoanRepaid(msg.sender, _amount, userLoan.originationFee);

        // Reset loan data
        userLoan.principal = 0;
        userLoan.originationFee = 0;

        _safeTransferFrom(lendingToken, msg.sender, address(this), _amount);
    }

    /// @notice Liquidates an undercollateralized loan and seizes the borrower's collateral.
    /// @dev Only callable by the owner; the liquidator must repay the outstanding debt first.
    /// @param _borrower Address of the borrower whose loan is liquidated.
    function liquidateLoan(address _borrower) external onlyLiquidator nonReentrant onlyInitialized {
        Loan storage loan = loans[_borrower];
        if (!loan.isActive) revert NoActiveLoan();

        uint256 healthFactor = calculateHealthFactor(_borrower);
        if (healthFactor >= 100) revert LoanNotLiquidatable();

        uint256 totalDebt = loan.principal + loan.originationFee;
        uint256 totalDebtValue =
            (totalDebt * _getLatestPrice(lendingTokenPriceFeed)) / (10 ** ERC20(address(lendingToken)).decimals());

        uint256 penaltyValue = (totalDebtValue * liquidationPenalty) / BASIS_POINTS;
        uint256 collateralToSeizeValue = totalDebtValue + penaltyValue;

        // Get collateral addresses sorted by value
        address[] memory sortedCollateral = _sortCollateral(_borrower);

        // Update global accounting & loan state before external interactions (CEI ordering)
        totalBorrowed -= loan.principal;

        loan.isActive = false;
        loan.principal = 0;
        loan.originationFee = 0;

        // Repay debt (transfer lending token from liquidator to this contract)
        _safeTransferFrom(lendingToken, msg.sender, address(this), totalDebt);

        uint256 seizedValue = 0;

        // Loop tokens; call compact helper to seize from each token
        for (uint256 i = 0; i < sortedCollateral.length && seizedValue < collateralToSeizeValue; i++) {
            (uint256 addedValue,) =
                _seizeFromToken(_borrower, sortedCollateral[i], collateralToSeizeValue - seizedValue);
            // addedValue is the USD (or price-denominated) value we added to seizedValue
            if (addedValue > 0) {
                seizedValue += addedValue;
            }
        }

        emit LoanLiquidated(_borrower, msg.sender, seizedValue, totalDebt);
    }

    function _sortCollateral(address _user) internal view returns (address[] memory) {
        address[] memory collateral = new address[](supportedCollateralTokenAddresses.length);
        uint256[] memory values = new uint256[](supportedCollateralTokenAddresses.length);

        for (uint256 i = 0; i < supportedCollateralTokenAddresses.length; i++) {
            address tokenAddress = supportedCollateralTokenAddresses[i];
            uint256 collateralAmount = collateralBalances[_user][tokenAddress];
            if (collateralAmount > 0) {
                uint256 tokenPrice = _getLatestPrice(supportedCollateralTokens[tokenAddress].priceFeed);
                uint256 collateralDecimals = ERC20(tokenAddress).decimals();
                values[i] = (collateralAmount * tokenPrice) / (10 ** collateralDecimals);
                collateral[i] = tokenAddress;
            }
        }

        for (uint256 i = 1; i < collateral.length; i++) {
            address tempAddress = collateral[i];
            uint256 tempValue = values[i];
            uint256 j = i;
            while (j > 0 && values[j - 1] < tempValue) {
                collateral[j] = collateral[j - 1];
                values[j] = values[j - 1];
                j--;
            }
            collateral[j] = tempAddress;
            values[j] = tempValue;
        }

        return collateral;
    }

    function _getLockedCollateral(address _user, address _tokenAddress) internal view returns (uint256) {
        return lockedCollateral[_user][_tokenAddress];
    }

    function _getLatestPrice(AggregatorV3Interface priceFeed) internal view returns (uint256) {
        (, int256 price,,,) = priceFeed.latestRoundData();
        if (price <= 0) revert InvalidPrice();
        // Price is returned with 8 decimals, so we convert it to 18 decimals
        return uint256(price) * 1e10;
    }

    /// @dev Performs an ERC-20 transfer and reverts if it returns false.
    function _safeTransfer(IERC20 token, address to, uint256 amount) internal {
        if (!token.transfer(to, amount)) revert TransferFailed();
    }

    /// @dev Performs an ERC-20 transferFrom and reverts if it returns false.
    function _safeTransferFrom(IERC20 token, address from, address to, uint256 amount) internal {
        if (!token.transferFrom(from, to, amount)) revert TransferFailed();
    }
    /// @dev Seizes collateral of a single token up to `remainingValueToSeize`.
    /// @param borrower Borrower whose collateral is seized.
    /// @param tokenAddress Address of the collateral token.
    /// @param remainingValueToSeize Remaining debt value to cover.
    /// @return seizedValueAdded Value (price-denominated) that was seized.
    /// @return amountSeized Token units that were removed or transferred.
    function _seizeFromToken(address borrower, address tokenAddress, uint256 remainingValueToSeize)
        internal
        returns (uint256 seizedValueAdded, uint256 amountSeized)
    {
        uint256 collateralAmount = collateralBalances[borrower][tokenAddress];
        if (collateralAmount == 0 || remainingValueToSeize == 0) {
            return (0, 0);
        }

        uint256 tokenPrice = _getLatestPrice(supportedCollateralTokens[tokenAddress].priceFeed);
        uint256 collateralDecimals = ERC20(tokenAddress).decimals();
        uint256 value = (collateralAmount * tokenPrice) / (10 ** collateralDecimals);
        if (value == 0) {
            return (0, 0);
        }

        if (value >= remainingValueToSeize) {
            // calculate token amount that equals remainingValueToSeize
            amountSeized = (remainingValueToSeize * (10 ** collateralDecimals)) / tokenPrice;
            // rounding; ensure not to exceed collateralAmount because of rounding
            if (amountSeized > collateralAmount) {
                amountSeized = collateralAmount;
            }
        } else {
            amountSeized = collateralAmount;
        }

        // Update storage and transfer to msg.sender (liquidator)
        collateralBalances[borrower][tokenAddress] -= amountSeized;
        lockedCollateral[borrower][tokenAddress] = 0;
        totalCollateral -= amountSeized;

        seizedValueAdded = (amountSeized * tokenPrice) / (10 ** collateralDecimals);

        _safeTransfer(IERC20(tokenAddress), msg.sender, amountSeized);
    }

    /// @notice Returns the price-denominated value of a borrower's active principal.
    /// @param _user Borrower to query.
    /// @return Value of the outstanding principal, or zero when no loan is active.
    function getLoanValue(address _user) public view returns (uint256) {
        Loan memory loan = loans[_user];
        if (!loan.isActive) {
            return 0;
        }
        uint256 loanAmount = loan.principal;
        uint256 tokenPrice = _getLatestPrice(lendingTokenPriceFeed);
        uint256 lendingDecimals = ERC20(address(lendingToken)).decimals();
        return (loanAmount * tokenPrice) / (10 ** lendingDecimals);
    }

    /// @notice Calculates the health factor of a borrower's loan.
    /// @dev A value below 100 means the loan is liquidatable; accounts without a loan return the maximum value.
    /// @param _borrower Borrower to query.
    /// @return Health factor scaled by 100.
    function calculateHealthFactor(address _borrower) public view returns (uint256) {
        if (!initialized) return type(uint256).max;

        Loan memory loan = loans[_borrower];
        if (!loan.isActive) return type(uint256).max;

        uint256 totalDebtValue = getLoanValue(_borrower);
        if (totalDebtValue == 0) return type(uint256).max;

        uint256 collateralValue = getCollateralValue(_borrower);
        uint256 liquidationValue = (collateralValue * liquidationThreshold) / 100;

        return (liquidationValue * 100) / totalDebtValue;
    }

    /// @notice Returns the full loan record and health information for an account.
    /// @param _user Borrower to query.
    /// @return principal Outstanding principal.
    /// @return originationFee Origination fee charged when the loan was taken.
    /// @return totalDebt Principal plus origination fee.
    /// @return collateralAmount Collateral locked for the loan.
    /// @return healthFactor Health factor scaled by 100, or the maximum value when no loan is active.
    /// @return isActive Whether the account currently has an active loan.
    function getLoanDetails(address _user)
        external
        view
        returns (
            uint256 principal,
            uint256 originationFee,
            uint256 totalDebt,
            uint256 collateralAmount,
            uint256 healthFactor,
            bool isActive
        )
    {
        if (!initialized) {
            return (0, 0, 0, 0, type(uint256).max, false);
        }

        Loan memory userLoan = loans[_user];
        uint256 totalDebtAmount = userLoan.principal + userLoan.originationFee;
        uint256 healthFactorValue = userLoan.isActive ? calculateHealthFactor(_user) : type(uint256).max;

        return (
            userLoan.principal,
            userLoan.originationFee,
            totalDebtAmount,
            userLoan.collateralAmount,
            healthFactorValue,
            userLoan.isActive
        );
    }

    /// @notice Returns aggregate market statistics.
    /// @return totalCollateralAmount Total collateral deposited across all accounts.
    /// @return totalBorrowedAmount Total principal currently borrowed.
    /// @return availableLiquidity Lending token balance available in the vault.
    /// @return utilizationRate Percentage of liquidity currently borrowed, scaled by 100.
    function getContractStats()
        external
        view
        returns (
            uint256 totalCollateralAmount,
            uint256 totalBorrowedAmount,
            uint256 availableLiquidity,
            uint256 utilizationRate
        )
    {
        uint256 liquidity = vault.getAvailableLiquidity();
        uint256 utilization = totalBorrowed == 0 ? 0 : (totalBorrowed * 100) / (totalBorrowed + liquidity);

        return (totalCollateral, totalBorrowed, liquidity, utilization);
    }

    /// @notice Reports whether the market parameters have been initialized.
    /// @return True once `initialize` has been called.
    function isInitialized() external view returns (bool) {
        return initialized;
    }

    /// @notice Transfers tokens accidentally sent to this contract to the owner.
    /// @dev Only callable by the owner.
    /// @param _token Address of the ERC-20 token to recover.
    /// @param _amount Amount of tokens to transfer.
    function emergencyWithdraw(IERC20 _token, uint256 _amount) external onlyOwner {
        _safeTransfer(_token, owner(), _amount);
    }

    // -------------------------------------------------------------------------
    // Two-step ownership transfer (issue #58)
    // -------------------------------------------------------------------------

    /// @notice Proposes a new owner.  The transfer is not effective until `acceptOwnership` is called.
    /// @dev Emits `OwnershipTransferStarted`.
    /// @param _proposed Address being proposed as the new owner.
    function proposeOwner(address _proposed) external onlyOwner {
        if (_proposed == address(0)) revert InvalidAddress();
        pendingOwner = _proposed;
        emit OwnershipTransferStarted(owner(), _proposed);
    }

    /// @notice Accepts the pending ownership proposal.
    /// @dev Must be called by the `pendingOwner`.  Emits `OwnershipTransferred2Step`.
    function acceptOwnership() external {
        if (msg.sender != pendingOwner) revert NotPendingOwner();
        address previous = owner();
        pendingOwner = address(0);
        _transferOwnership(msg.sender);
        emit OwnershipTransferred2Step(previous, msg.sender);
    }

    /// @notice Revokes a pending ownership proposal.
    /// @dev Only callable by the current owner.  Emits `OwnershipTransferRevoked`.
    function revokeOwnershipProposal() external onlyOwner {
        if (pendingOwner == address(0)) revert NoPendingProposal();
        address revoked = pendingOwner;
        pendingOwner = address(0);
        emit OwnershipTransferRevoked(revoked);
    }
}
