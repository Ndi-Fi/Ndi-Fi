// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {Test} from "forge-std/Test.sol";
import {ReentrancyGuardUpgradeable} from "@openzeppelin/contracts-upgradeable/utils/ReentrancyGuardUpgradeable.sol";
import {IERC20} from "lib/openzeppelin-contracts/contracts/token/ERC20/IERC20.sol";
import {NdiFiVault} from "../src/NdiFiVault.sol";
import {NdiFiLending} from "../src/NdiFiLending.sol";
import {NdiStaking} from "../src/NdiFiStaking.sol";
import {ProxyDeployer} from "./utils/ProxyDeployer.sol";
import {HookToken, MaliciousReceiver} from "./mocks/ReentrancyMocks.sol";
import {MockPriceFeed} from "./mocks/MockPriceFeed.sol";

/// @notice Shared fixture. The attacker owns every contract so that owner-only paths are reachable too.
abstract contract ReentrancyFixture is Test {
    HookToken internal token;
    MaliciousReceiver internal attacker;
    NdiFiVault internal vault;
    address internal lp = makeAddr("lp");

    function _setUpVault() internal {
        token = new HookToken();
        attacker = new MaliciousReceiver();
        vault = ProxyDeployer.deployVault(address(token), address(attacker));

        token.mint(lp, 50_000e18);
        vm.startPrank(lp);
        token.approve(address(vault), type(uint256).max);
        vault.deposit(50_000e18, lp);
        vm.stopPrank();

        token.mint(address(attacker), 10_000e18);
        attacker.execute(address(token), abi.encodeCall(IERC20.approve, (address(vault), type(uint256).max)));
        token.registerHook(address(attacker));
    }

    /// @dev The hook must have fired, and the nested call must have been stopped by the guard itself.
    function _assertBlocked() internal view {
        assertTrue(attacker.attempted(), "hook never fired");
        assertFalse(attacker.succeeded(), "reentrant call succeeded");
        assertEq(
            bytes4(attacker.result()),
            ReentrancyGuardUpgradeable.ReentrancyGuardReentrantCall.selector,
            "not blocked by the reentrancy guard"
        );
    }
}

contract VaultReentrancyTest is ReentrancyFixture {
    bytes[] internal entryPoints;

    function setUp() public {
        _setUpVault();
        address a = address(attacker);
        attacker.execute(address(vault), abi.encodeCall(NdiFiVault.deposit, (1_000e18, a)));
        attacker.execute(address(vault), abi.encodeCall(NdiFiVault.setAuthorizedLendingContract, (a)));

        entryPoints.push(abi.encodeCall(NdiFiVault.deposit, (1e18, a)));
        entryPoints.push(abi.encodeCall(NdiFiVault.mint, (1e18, a)));
        entryPoints.push(abi.encodeCall(NdiFiVault.withdraw, (1e18, a, a)));
        entryPoints.push(abi.encodeCall(NdiFiVault.redeem, (1e18, a, a)));
        entryPoints.push(abi.encodeCall(NdiFiVault.withdrawForLoan, (a, 1e18)));
        entryPoints.push(abi.encodeCall(NdiFiVault.emergencyRedeem, (a, a)));
        entryPoints.push(abi.encodeCall(NdiFiVault.emergencyWithdraw, (a, a)));
    }

    /// @notice Every asset-moving entry point rejects being re-entered through every other one.
    function test_AllEntryPointPairsAreGuarded() public {
        for (uint256 i = 0; i < entryPoints.length; i++) {
            for (uint256 j = 0; j < entryPoints.length; j++) {
                uint256 snapshot = vm.snapshotState();
                attacker.attack(address(vault), entryPoints[i], address(vault), entryPoints[j]);
                _assertBlocked();
                vm.revertToState(snapshot);
            }
        }
    }

    function test_ReentrantRedeemCannotExtractExtraAssets() public {
        uint256 before = token.balanceOf(address(attacker));
        attacker.attack(address(vault), entryPoints[3], address(vault), entryPoints[3]);
        assertEq(token.balanceOf(address(attacker)) - before, 1e18);
        assertEq(vault.balanceOf(address(attacker)), 999e18);
    }
}

contract StakingReentrancyTest is ReentrancyFixture {
    NdiStaking internal staking;
    HookToken internal reward;

    function setUp() public {
        _setUpVault();
        reward = new HookToken();
        staking = ProxyDeployer.deployStaking(
            address(token), address(reward), address(vault), address(attacker), 15, 1e18, 1_000e18, 20 days
        );
        reward.mint(address(staking), 1_000_000e18);
        reward.registerHook(address(attacker));
        attacker.execute(address(token), abi.encodeCall(IERC20.approve, (address(staking), type(uint256).max)));
    }

    function _stake() internal {
        attacker.execute(address(staking), abi.encodeCall(NdiStaking.stake, (100e18)));
    }

    function _attack(bytes memory outer, bytes memory inner) internal {
        attacker.attack(address(staking), outer, address(staking), inner);
    }

    function test_StakeIsGuarded() public {
        bytes memory call = abi.encodeCall(NdiStaking.stake, (100e18));
        _attack(call, call);
        _assertBlocked();
        assertEq(staking.totalStaked(), 100e18);
    }

    /// @notice Checks-effects-interactions: the stake is already recorded when the sender hook runs.
    function test_StakeRecordsStateBeforeTransfer() public {
        _attack(abi.encodeCall(NdiStaking.stake, (100e18)), abi.encodeWithSignature("totalStaked()"));
        assertTrue(attacker.succeeded());
        assertEq(abi.decode(attacker.result(), (uint256)), 100e18);
    }

    function test_ClaimRewardsIsGuarded() public {
        _stake();
        vm.warp(block.timestamp + 365 days);
        bytes memory call = abi.encodeCall(NdiStaking.claimRewards, ());
        _attack(call, call);
        _assertBlocked();
        assertEq(reward.balanceOf(address(attacker)), 15e18);
    }

    /// @notice Checks-effects-interactions: no rewards are pending any more when the receiver hook runs.
    function test_ClaimRewardsRecordsStateBeforeTransfer() public {
        _stake();
        vm.warp(block.timestamp + 365 days);
        _attack(
            abi.encodeCall(NdiStaking.claimRewards, ()), abi.encodeCall(NdiStaking.pendingRewards, (address(attacker)))
        );
        assertTrue(attacker.succeeded());
        assertEq(abi.decode(attacker.result(), (uint256)), 0);
    }

    function test_ExecuteWithdrawalIsGuarded() public {
        _stake();
        attacker.execute(address(staking), abi.encodeCall(NdiStaking.requestWithdrawal, ()));
        vm.warp(block.timestamp + 21 days);
        bytes memory call = abi.encodeCall(NdiStaking.executeWithdrawal, ());
        _attack(call, call);
        _assertBlocked();
        assertEq(token.balanceOf(address(attacker)), 10_000e18);
    }

    function test_SkimProfitsIsGuarded() public {
        _stake();
        token.mint(address(vault), 1_000e18);
        bytes memory call = abi.encodeCall(NdiStaking.skimProfits, (address(attacker)));
        _attack(call, call);
        _assertBlocked();
    }
}

contract LendingReentrancyTest is ReentrancyFixture {
    NdiFiLending internal lending;
    HookToken internal collateral;
    MockPriceFeed internal collateralFeed;
    address internal borrower = makeAddr("borrower");

    function setUp() public {
        _setUpVault();
        collateral = new HookToken();
        collateralFeed = new MockPriceFeed(8, 2_000e8);
        lending =
            ProxyDeployer.deployLending(address(token), vault, address(new MockPriceFeed(8, 1e8)), address(attacker));

        attacker.execute(address(vault), abi.encodeCall(NdiFiVault.setAuthorizedLendingContract, (address(lending))));
        _exec(abi.encodeWithSelector(NdiFiLending.initialize.selector, 75, 85, 100, 500));
        _exec(abi.encodeCall(NdiFiLending.addCollateralToken, (address(collateral), address(collateralFeed))));

        attacker.execute(address(token), abi.encodeCall(IERC20.approve, (address(lending), type(uint256).max)));
        attacker.execute(address(collateral), abi.encodeCall(IERC20.approve, (address(lending), type(uint256).max)));
        collateral.mint(address(attacker), 100e18);
        collateral.registerHook(address(attacker));
        _exec(abi.encodeCall(NdiFiLending.depositCollateral, (address(collateral), 10e18)));
    }

    function _exec(bytes memory data) internal {
        attacker.execute(address(lending), data);
    }

    function _attack(bytes memory outer, bytes memory inner) internal {
        attacker.attack(address(lending), outer, address(lending), inner);
    }

    function _openUnderwaterLoan() internal {
        collateral.mint(borrower, 5e18);
        vm.startPrank(borrower);
        collateral.approve(address(lending), 5e18);
        lending.depositCollateral(address(collateral), 5e18);
        lending.takeLoan(7_500e18);
        vm.stopPrank();
        collateralFeed.setAnswer(1_700e8);
    }

    function test_DepositCollateralIsGuarded() public {
        bytes memory call = abi.encodeCall(NdiFiLending.depositCollateral, (address(collateral), 1e18));
        _attack(call, call);
        _assertBlocked();
        assertEq(lending.totalCollateral(), 11e18);
    }

    function test_WithdrawCollateralIsGuarded() public {
        bytes memory call = abi.encodeCall(NdiFiLending.withdrawCollateral, (address(collateral), 1e18));
        _attack(call, call);
        _assertBlocked();
        assertEq(lending.totalCollateral(), 9e18);
    }

    function test_TakeLoanIsGuarded() public {
        bytes memory call = abi.encodeCall(NdiFiLending.takeLoan, (1_000e18));
        _attack(call, call);
        _assertBlocked();
        assertEq(lending.totalBorrowed(), 1_000e18);
    }

    /// @notice Loan proceeds cannot be used to re-enter the vault while it is paying them out.
    function test_TakeLoanCannotReenterVault() public {
        attacker.attack(
            address(lending),
            abi.encodeCall(NdiFiLending.takeLoan, (1_000e18)),
            address(vault),
            abi.encodeCall(NdiFiVault.deposit, (1e18, address(attacker)))
        );
        _assertBlocked();
    }

    function test_RepayLoanIsGuarded() public {
        _exec(abi.encodeCall(NdiFiLending.takeLoan, (1_000e18)));
        bytes memory repay = abi.encodeCall(NdiFiLending.repayLoan, (1_010e18));
        _attack(repay, abi.encodeCall(NdiFiLending.takeLoan, (1_000e18)));
        _assertBlocked();
        assertEq(lending.totalBorrowed(), 0);
    }

    function test_LiquidateLoanIsGuarded() public {
        _openUnderwaterLoan();
        bytes memory call = abi.encodeCall(NdiFiLending.liquidateLoan, (borrower));
        _attack(call, call);
        _assertBlocked();
    }

    function test_PartialLiquidateLoanIsGuarded() public {
        _openUnderwaterLoan();
        bytes memory call = abi.encodeCall(NdiFiLending.partialLiquidateLoan, (borrower, 1_000e18));
        _attack(call, call);
        _assertBlocked();
    }

    function test_EmergencyWithdrawIsGuarded() public {
        bytes memory call = abi.encodeCall(NdiFiLending.emergencyWithdraw, (IERC20(address(collateral)), 1e18));
        _attack(call, call);
        _assertBlocked();
        assertEq(collateral.balanceOf(address(lending)), 9e18);
    }
}
