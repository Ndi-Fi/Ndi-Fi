// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {Test, Vm} from "forge-std/Test.sol";
import {ERC20} from "lib/openzeppelin-contracts/contracts/token/ERC20/ERC20.sol";
import {PausableUpgradeable} from "@openzeppelin/contracts-upgradeable/utils/PausableUpgradeable.sol";
import {OwnableUpgradeable} from "@openzeppelin/contracts-upgradeable/access/OwnableUpgradeable.sol";
import {NdiFiLending} from "../src/NdiFiLending.sol";
import {NdiFiVault} from "../src/NdiFiVault.sol";
import {ProxyDeployer} from "./utils/ProxyDeployer.sol";
import {MockPriceFeed} from "./mocks/MockPriceFeed.sol";

contract MockERC20 is ERC20 {
    uint8 private immutable _tokenDecimals;

    constructor(uint8 decimals_) ERC20("Mock Token", "MOCK") {
        _tokenDecimals = decimals_;
    }

    function decimals() public view override returns (uint8) {
        return _tokenDecimals;
    }

    function mint(address to, uint256 amount) public {
        _mint(to, amount);
    }
}

/// @dev Market fixture: DAI at $1, collateral A (18 decimals) at $2,000 and collateral B (6 decimals) at $1.
abstract contract LendingFixture is Test {
    NdiFiVault internal vault;
    NdiFiLending internal lending;
    MockERC20 internal dai;
    MockERC20 internal collateralA;
    MockERC20 internal collateralB;
    MockPriceFeed internal daiFeed;
    MockPriceFeed internal feedA;
    MockPriceFeed internal feedB;

    address internal owner = makeAddr("owner");
    address internal alice = makeAddr("alice");
    address internal bob = makeAddr("bob");

    function _deployMarket() internal {
        dai = new MockERC20(18);
        collateralA = new MockERC20(18);
        collateralB = new MockERC20(6);
        daiFeed = new MockPriceFeed(8, 1e8);
        feedA = new MockPriceFeed(8, 2_000e8);
        feedB = new MockPriceFeed(18, 1e18);

        vault = ProxyDeployer.deployVault(address(dai), owner);
        lending = ProxyDeployer.deployLending(address(dai), vault, address(daiFeed), owner);

        vm.startPrank(owner);
        vault.setAuthorizedLendingContract(address(lending));
        lending.initialize(75, 85, 100, 500);
        lending.addCollateralToken(address(collateralA), address(feedA));
        lending.addCollateralToken(address(collateralB), address(feedB));
        dai.approve(address(lending), type(uint256).max);
        vm.stopPrank();

        dai.mint(address(vault), 100_000e18);
        dai.mint(owner, 100_000e18);
    }

    function _deposit(address who, MockERC20 token, uint256 amount) internal {
        token.mint(who, amount);
        vm.startPrank(who);
        token.approve(address(lending), amount);
        lending.depositCollateral(address(token), amount);
        vm.stopPrank();
    }

    function _takeLoan(address who, uint256 amount) internal {
        vm.prank(who);
        lending.takeLoan(amount);
    }

    function _principal(address who) internal view returns (uint256 principal) {
        (principal,,,,,,) = lending.loans(who);
    }
}

contract NdiFiLendingTest is LendingFixture {
    function setUp() public {
        _deployMarket();
    }

    // ---------------------------------------------------------------------
    // Price feeds
    // ---------------------------------------------------------------------

    function test_RevertWhen_PriceIsStale() public {
        _deposit(alice, collateralA, 1e18);
        vm.warp(block.timestamp + 1 days + 1);
        vm.expectRevert(NdiFiLending.StalePrice.selector);
        lending.getCollateralValue(alice);
    }

    function test_PriceIsFreshAtThreshold() public {
        _deposit(alice, collateralA, 1e18);
        vm.warp(block.timestamp + 1 days);
        assertEq(lending.getCollateralValue(alice), 2_000e18);
    }

    function test_StalenessThresholdIsConfigurablePerFeed() public {
        _deposit(alice, collateralA, 1e18);
        vm.prank(owner);
        lending.setFeedStalenessThreshold(address(feedA), 1 hours);
        vm.warp(block.timestamp + 1 hours + 1);
        vm.expectRevert(NdiFiLending.StalePrice.selector);
        lending.getCollateralValue(alice);
    }

    function test_RevertWhen_RoundIsIncomplete() public {
        _deposit(alice, collateralA, 1e18);
        feedA.setRound(2, 1);
        vm.expectRevert(NdiFiLending.IncompleteRound.selector);
        lending.getCollateralValue(alice);
    }

    function test_RevertWhen_PriceIsNotPositive() public {
        _deposit(alice, collateralA, 1e18);
        feedA.setAnswer(0);
        vm.expectRevert(NdiFiLending.PriceError.selector);
        lending.getCollateralValue(alice);
        feedA.setAnswer(-1);
        vm.expectRevert(NdiFiLending.PriceError.selector);
        lending.getCollateralValue(alice);
    }

    /// @dev Feeds use 8 and 18 decimals, tokens 18 and 6; values must normalize to 18 decimals.
    function test_CollateralValueAggregatesAcrossDecimals() public {
        _deposit(alice, collateralA, 2e18);
        _deposit(alice, collateralB, 500e6);
        assertEq(lending.getCollateralValue(alice), 4_500e18);
    }

    // ---------------------------------------------------------------------
    // Collateral and loans
    // ---------------------------------------------------------------------

    function test_TakeLoanLocksCollateralAndPaysNetAmount() public {
        _deposit(alice, collateralA, 5e18);
        _takeLoan(alice, 3_000e18);

        assertEq(dai.balanceOf(alice), 2_970e18, "principal minus 1% fee");
        assertEq(lending.lockedCollateral(alice, address(collateralA)), 2e18, "$4,000 locked at 75% LTV");
        assertEq(lending.totalBorrowed(), 3_000e18);
    }

    function test_TakeLoanSpansMultipleCollateralTokens() public {
        _deposit(alice, collateralA, 1e18);
        _deposit(alice, collateralB, 2_000e6);
        _takeLoan(alice, 3_000e18);

        assertEq(lending.lockedCollateral(alice, address(collateralA)), 1e18);
        assertEq(lending.lockedCollateral(alice, address(collateralB)), 2_000e6);
        assertEq(lending.calculateHealthFactor(alice), 113);
    }

    function test_RevertWhen_LoanExceedsCollateralLimit() public {
        _deposit(alice, collateralA, 1e18);
        vm.prank(alice);
        vm.expectRevert(NdiFiLending.LoanExceedsCollateralLimit.selector);
        lending.takeLoan(1_500e18 + 1e10);
    }

    function test_RevertWhen_LoanAlreadyActive() public {
        _deposit(alice, collateralA, 5e18);
        _takeLoan(alice, 1_000e18);
        vm.prank(alice);
        vm.expectRevert(NdiFiLending.ExistingLoanActive.selector);
        lending.takeLoan(1e18);
    }

    function test_RevertWhen_VaultLacksLiquidity() public {
        _deposit(alice, collateralA, 1_000e18);
        vm.prank(alice);
        vm.expectRevert(NdiFiLending.InsufficientVaultLiquidity.selector);
        lending.takeLoan(200_000e18);
    }

    function test_RevertWhen_AnyCollateralFeedIsStaleOnBorrow() public {
        vm.warp(10 days);
        feedA.setAnswer(2_000e8);
        daiFeed.setAnswer(1e8);
        feedB.setAnswer(1e18);
        _deposit(alice, collateralA, 1e18);
        _deposit(alice, collateralB, 1_000e6);
        feedB.setUpdatedAt(block.timestamp - 2 days);

        vm.prank(alice);
        vm.expectRevert(NdiFiLending.StalePrice.selector);
        lending.takeLoan(100e18);
    }

    function test_RevertWhen_WithdrawingLockedCollateral() public {
        _deposit(alice, collateralA, 5e18);
        _takeLoan(alice, 3_000e18);

        vm.startPrank(alice);
        vm.expectRevert(NdiFiLending.InsufficientCollateral.selector);
        lending.withdrawCollateral(address(collateralA), 3e18 + 1);
        lending.withdrawCollateral(address(collateralA), 3e18);
        vm.stopPrank();
        assertEq(collateralA.balanceOf(alice), 3e18);
    }

    function test_RepayClearsLoanAndUnlocksCollateral() public {
        _deposit(alice, collateralA, 5e18);
        _takeLoan(alice, 3_000e18);
        vm.warp(block.timestamp + 12 hours);

        uint256 debt = lending.getTotalDebt(alice);
        assertGt(debt, 3_030e18, "interest accrues on top of principal and fee");
        dai.mint(alice, debt);

        vm.startPrank(alice);
        dai.approve(address(lending), debt);
        vm.expectRevert("Must repay full debt amount");
        lending.repayLoan(debt - 1);
        lending.repayLoan(debt);
        lending.withdrawCollateral(address(collateralA), 5e18);
        vm.stopPrank();

        assertEq(lending.getTotalDebt(alice), 0);
        assertEq(lending.totalBorrowed(), 0);
    }

    function test_PauseBlocksUserOperations() public {
        vm.prank(owner);
        lending.pause();
        vm.startPrank(alice);
        vm.expectRevert(PausableUpgradeable.EnforcedPause.selector);
        lending.depositCollateral(address(collateralA), 1);
        vm.expectRevert(PausableUpgradeable.EnforcedPause.selector);
        lending.withdrawCollateral(address(collateralA), 1);
        vm.expectRevert(PausableUpgradeable.EnforcedPause.selector);
        lending.takeLoan(1);
        vm.expectRevert(PausableUpgradeable.EnforcedPause.selector);
        lending.repayLoan(1);
        vm.stopPrank();
    }

    // ---------------------------------------------------------------------
    // Liquidation
    // ---------------------------------------------------------------------

    /// @dev $10,000 of collateral backing a $7,500 loan, then a 15% price drop.
    function _openUnderwaterLoan() internal {
        _deposit(alice, collateralA, 5e18);
        _takeLoan(alice, 7_500e18);
        feedA.setAnswer(1_700e8);
        assertLt(lending.calculateHealthFactor(alice), 100);
    }

    function test_LiquidationIsCappedByCloseFactor() public {
        _openUnderwaterLoan();
        uint256 ownerDai = dai.balanceOf(owner);

        vm.prank(owner);
        lending.liquidateLoan(alice);

        // Half of principal + fee ($7,575), plus a 5% penalty, paid out in collateral at $1,700.
        uint256 repaid = 3_787.5e18;
        assertEq(ownerDai - dai.balanceOf(owner), repaid);
        assertApproxEqAbs(collateralA.balanceOf(owner), (repaid * 105 / 100) / 1_700, 1);
        assertEq(_principal(alice), 3_750e18);
        assertEq(lending.totalBorrowed(), 3_750e18);
        (,,,,,, bool isActive) = lending.loans(alice);
        assertTrue(isActive);
    }

    function test_PartialLiquidationPaysProportionalCollateralPlusPenalty() public {
        _openUnderwaterLoan();

        vm.prank(owner);
        lending.partialLiquidateLoan(alice, 1_000e18);

        assertApproxEqAbs(collateralA.balanceOf(owner), uint256(1_050e18) / 1_700, 1);
        assertEq(_principal(alice), 6_575e18, "fee ($75) is repaid before principal");
        assertEq(lending.totalCollateral(), 5e18 - collateralA.balanceOf(owner));
    }

    function test_RevertWhen_PartialLiquidationCoversFullDebt() public {
        _openUnderwaterLoan();
        uint256 debt = lending.getTotalDebt(alice);
        vm.prank(owner);
        vm.expectRevert("Use full liquidation for full debt");
        lending.partialLiquidateLoan(alice, debt);
    }

    function test_RevertWhen_LiquidatingHealthyLoan() public {
        _deposit(alice, collateralA, 5e18);
        _takeLoan(alice, 7_500e18);
        vm.prank(owner);
        vm.expectRevert(NdiFiLending.LoanNotLiquidatable.selector);
        lending.liquidateLoan(alice);
    }

    function test_RevertWhen_NonOwnerLiquidates() public {
        _openUnderwaterLoan();
        vm.prank(bob);
        vm.expectRevert(NdiFiLending.NotAuthorizedLiquidator.selector);
        lending.liquidateLoan(alice);
    }

    function test_RevertWhen_LiquidatingWithStaleFeed() public {
        _openUnderwaterLoan();
        vm.warp(block.timestamp + 1 days + 1);
        vm.prank(owner);
        vm.expectRevert(NdiFiLending.StalePrice.selector);
        lending.liquidateLoan(alice);
    }

    // ---------------------------------------------------------------------
    // Interest rate model
    // ---------------------------------------------------------------------

    function test_UtilizationReflectsBorrowedOverTotal() public {
        assertEq(lending.getUtilizationRate(), 0);
        _deposit(alice, collateralA, 100e18);
        _takeLoan(alice, 25_000e18);
        // 25,000 borrowed; 24,750 left the vault because the fee is withheld.
        assertEq(lending.getUtilizationRate(), uint256(25_000 * 10_000) / (25_000 + 75_250));
    }

    function test_BorrowRateAtKinksAndCap() public view {
        assertEq(lending.getBorrowRate(0), 200);
        assertEq(lending.getBorrowRate(8_000), 1_200);
        assertEq(lending.getBorrowRate(10_000), 11_200);
        assertEq(lending.getBorrowRate(type(uint256).max), 11_200);
    }

    function testFuzz_BorrowRateIsMonotonic(uint256 a, uint256 b) public view {
        a = bound(a, 0, 10_000);
        b = bound(b, a, 10_000);
        assertLe(lending.getBorrowRate(a), lending.getBorrowRate(b));
        assertLe(lending.getBorrowRate(b), lending.maxRate());
    }

    function test_SetInterestRateModel() public {
        vm.expectEmit(address(lending));
        emit NdiFiLending.InterestRateModelUpdated(100, 500, 1_000, 9_000, 2_000);
        vm.prank(owner);
        lending.setInterestRateModel(100, 500, 1_000, 9_000, 2_000);
        assertEq(lending.getBorrowRate(9_000), 600);

        vm.prank(owner);
        vm.expectRevert("Invalid optimal utilization");
        lending.setInterestRateModel(100, 500, 1_000, 10_000, 2_000);

        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(OwnableUpgradeable.OwnableUnauthorizedAccount.selector, alice));
        lending.setInterestRateModel(100, 500, 1_000, 9_000, 2_000);
    }

    // ---------------------------------------------------------------------
    // Bounded parameters
    // ---------------------------------------------------------------------

    function test_SetLiquidationPenaltyIsBounded() public {
        vm.startPrank(owner);
        vm.expectRevert("Liquidation penalty too high");
        lending.setLiquidationPenalty(2_001);
        vm.expectEmit(address(lending));
        emit NdiFiLending.LiquidationPenaltyUpdated(500, 2_000);
        lending.setLiquidationPenalty(2_000);
        vm.stopPrank();
    }

    function test_SetLiquidationThresholdMustExceedCollateralFactor() public {
        vm.startPrank(owner);
        vm.expectRevert("Invalid liquidation threshold");
        lending.setLiquidationThreshold(75);
        vm.expectEmit(address(lending));
        emit NdiFiLending.LiquidationThresholdUpdated(85, 90);
        lending.setLiquidationThreshold(90);
        vm.stopPrank();
    }

    function test_RevertWhen_MarketIsInitializedTwice() public {
        vm.prank(owner);
        vm.expectRevert(NdiFiLending.AlreadyInitialized.selector);
        lending.initialize(75, 85, 100, 500);
    }

    // ---------------------------------------------------------------------
    // Two-step ownership
    // ---------------------------------------------------------------------

    function test_ProposeAndAcceptOwnership() public {
        vm.prank(owner);
        lending.proposeOwner(bob);
        assertEq(lending.pendingOwner(), bob);
        assertEq(lending.owner(), owner);

        vm.recordLogs();
        vm.prank(bob);
        lending.acceptOwner();
        Vm.Log[] memory logs = vm.getRecordedLogs();

        assertEq(logs.length, 1, "OwnershipTransferred must be emitted exactly once");
        assertEq(lending.owner(), bob);
        assertEq(lending.pendingOwner(), address(0));
    }

    function test_RevokedOwnerCannotAccept() public {
        vm.startPrank(owner);
        lending.proposeOwner(bob);
        lending.revokePendingOwner();
        vm.stopPrank();
        vm.prank(bob);
        vm.expectRevert("Not pending owner");
        lending.acceptOwner();
    }

    function test_RenounceOwnershipClearsPendingOwner() public {
        vm.startPrank(owner);
        lending.proposeOwner(bob);
        lending.renounceOwnership();
        vm.stopPrank();
        assertEq(lending.owner(), address(0));
        assertEq(lending.pendingOwner(), address(0));
    }

    function test_RevertWhen_NonOwnerProposes() public {
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(OwnableUpgradeable.OwnableUnauthorizedAccount.selector, alice));
        lending.proposeOwner(bob);
    }
}

/// @notice Drives bounded deposit/withdraw/borrow/repay/liquidate sequences for invariant testing.
contract NdiFiLendingHandler is LendingFixture {
    address[] public actors;

    constructor() {
        _deployMarket();
        actors.push(alice);
        actors.push(bob);
        actors.push(makeAddr("carol"));
    }

    function market() external view returns (NdiFiLending, MockERC20, MockERC20) {
        return (lending, collateralA, collateralB);
    }

    function actorCount() external view returns (uint256) {
        return actors.length;
    }

    function _actor(uint256 seed) internal view returns (address) {
        return actors[seed % actors.length];
    }

    function deposit(uint256 seed, bool useA, uint256 amount) external {
        if (useA) _deposit(_actor(seed), collateralA, bound(amount, 1, 10e18));
        else _deposit(_actor(seed), collateralB, bound(amount, 1, 10_000e6));
    }

    function withdraw(uint256 seed, bool useA, uint256 amount) external {
        address actor = _actor(seed);
        address token = address(useA ? collateralA : collateralB);
        uint256 free = lending.collateralBalances(actor, token) - lending.lockedCollateral(actor, token);
        if (free == 0) return;
        vm.prank(actor);
        lending.withdrawCollateral(token, bound(amount, 1, free));
    }

    function takeLoan(uint256 seed, uint256 amount) external {
        address actor = _actor(seed);
        (,,,,,, bool isActive) = lending.loans(actor);
        uint256 limit = lending.getCollateralValue(actor) * 75 / 100;
        uint256 liquidity = vault.getAvailableLiquidity();
        if (limit > liquidity) limit = liquidity;
        if (isActive || limit < 1e18) return;
        _takeLoan(actor, bound(amount, 1e18, limit));
    }

    function repay(uint256 seed) external {
        address actor = _actor(seed);
        uint256 debt = lending.getTotalDebt(actor);
        if (debt == 0) return;
        dai.mint(actor, debt);
        vm.startPrank(actor);
        dai.approve(address(lending), debt);
        lending.repayLoan(debt);
        vm.stopPrank();
    }

    function liquidate(uint256 seed, uint256 price) external {
        address actor = _actor(seed);
        feedA.setAnswer(int256(bound(price, 1_200e8, 2_000e8)));
        if (lending.calculateHealthFactor(actor) < 100) {
            dai.mint(owner, 100_000e18);
            vm.prank(owner);
            lending.liquidateLoan(actor);
        }
        feedA.setAnswer(2_000e8);
    }

    function warp(uint256 elapsed) external {
        vm.warp(block.timestamp + bound(elapsed, 1, 30 days));
        daiFeed.setAnswer(1e8);
        feedA.setAnswer(2_000e8);
        feedB.setAnswer(1e18);
    }
}

contract NdiFiLendingInvariantTest is Test {
    NdiFiLendingHandler internal handler;
    NdiFiLending internal lending;
    MockERC20[2] internal collateral;

    function setUp() public {
        handler = new NdiFiLendingHandler();
        (lending, collateral[0], collateral[1]) = handler.market();
        targetContract(address(handler));
    }

    /// @notice Collateral held equals the sum of user balances, and locks never exceed balances.
    function invariant_CollateralIsFullyBacked() public view {
        uint256 total;
        for (uint256 t = 0; t < 2; t++) {
            uint256 sum;
            for (uint256 i = 0; i < handler.actorCount(); i++) {
                uint256 balance = lending.collateralBalances(handler.actors(i), address(collateral[t]));
                assertLe(lending.lockedCollateral(handler.actors(i), address(collateral[t])), balance);
                sum += balance;
            }
            assertEq(collateral[t].balanceOf(address(lending)), sum);
            total += sum;
        }
        assertEq(lending.totalCollateral(), total);
    }

    /// @notice `totalBorrowed` equals the sum of outstanding principals.
    function invariant_TotalBorrowedMatchesLoans() public view {
        uint256 sum;
        for (uint256 i = 0; i < handler.actorCount(); i++) {
            (uint256 principal,,,,,,) = lending.loans(handler.actors(i));
            sum += principal;
        }
        assertEq(lending.totalBorrowed(), sum);
    }
}
