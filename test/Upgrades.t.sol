// SPDX-License-Identifier: MIT
pragma solidity ^0.8.22;

import {Test} from "forge-std/Test.sol";
import {Initializable} from "@openzeppelin/contracts-upgradeable/proxy/utils/Initializable.sol";
import {UUPSUpgradeable} from "@openzeppelin/contracts-upgradeable/proxy/utils/UUPSUpgradeable.sol";
import {OwnableUpgradeable} from "@openzeppelin/contracts-upgradeable/access/OwnableUpgradeable.sol";
import {ERC1967Utils} from "@openzeppelin/contracts/proxy/ERC1967/ERC1967Utils.sol";
import {IERC1967} from "@openzeppelin/contracts/interfaces/IERC1967.sol";
import {TimelockController} from "@openzeppelin/contracts/governance/TimelockController.sol";
import {
    NonUpgradeableMock,
    UUPSUnsupportedProxiableUUID
} from "@openzeppelin/contracts/mocks/proxy/UUPSUpgradeableMock.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {NdiFiVault} from "../src/NdiFiVault.sol";
import {NdiFiLending} from "../src/NdiFiLending.sol";
import {NdiStaking} from "../src/NdiFiStaking.sol";
import {ProxyDeployer} from "./utils/ProxyDeployer.sol";
import {HookToken} from "./mocks/ReentrancyMocks.sol";
import {MockPriceFeed} from "./mocks/MockPriceFeed.sol";

contract NdiFiVaultV2 is NdiFiVault {
    uint256 public addedInV2;

    function initializeV2(uint256 value) external reinitializer(2) {
        addedInV2 = value;
    }
}

contract NdiFiLendingV2 is NdiFiLending {
    uint256 public addedInV2;

    function initializeV2(uint256 value) external reinitializer(2) {
        addedInV2 = value;
    }
}

contract NdiStakingV2 is NdiStaking {
    uint256 public addedInV2;

    function initializeV2(uint256 value) external reinitializer(2) {
        addedInV2 = value;
    }
}

interface IV2 {
    function addedInV2() external view returns (uint256);
    function initializeV2(uint256 value) external;
}

/// @notice Upgrade-path checks that must hold for every core contract.
abstract contract UpgradeTestBase is Test {
    address internal owner = makeAddr("owner");
    address internal user = makeAddr("user");
    HookToken internal token;
    UUPSUpgradeable internal proxy;
    address internal v2;

    function _seedState() internal virtual;
    function _assertStatePreserved() internal view virtual;
    function _reinitializeCall() internal view virtual returns (bytes memory);

    function _implementation() internal view returns (address) {
        return address(uint160(uint256(vm.load(address(proxy), ERC1967Utils.IMPLEMENTATION_SLOT))));
    }

    function test_UpgradePreservesStateAndRunsMigration() public {
        _seedState();

        vm.expectEmit(address(proxy));
        emit IERC1967.Upgraded(v2);
        vm.prank(owner);
        proxy.upgradeToAndCall(v2, abi.encodeCall(IV2.initializeV2, (42)));

        assertEq(_implementation(), v2);
        assertEq(IV2(address(proxy)).addedInV2(), 42);
        assertEq(OwnableUpgradeable(address(proxy)).owner(), owner);
        _assertStatePreserved();

        vm.expectRevert(Initializable.InvalidInitialization.selector);
        IV2(address(proxy)).initializeV2(43);
    }

    /// @notice V1 state plus its gap fills exactly 50 slots, so derived state starts at slot 50.
    function test_StorageGapReservesFiftySlots() public {
        vm.prank(owner);
        proxy.upgradeToAndCall(v2, abi.encodeCall(IV2.initializeV2, (42)));
        assertEq(uint256(vm.load(address(proxy), bytes32(uint256(50)))), 42);
    }

    function test_RevertWhen_NonOwnerUpgrades() public {
        vm.prank(user);
        vm.expectRevert(abi.encodeWithSelector(OwnableUpgradeable.OwnableUnauthorizedAccount.selector, user));
        proxy.upgradeToAndCall(v2, "");
    }

    function test_RevertWhen_ProxyIsReinitialized() public {
        vm.prank(owner);
        (bool ok, bytes memory ret) = address(proxy).call(_reinitializeCall());
        assertFalse(ok);
        assertEq(bytes4(ret), Initializable.InvalidInitialization.selector);
    }

    function test_RevertWhen_ImplementationIsInitializedDirectly() public {
        (bool ok, bytes memory ret) = _implementation().call(_reinitializeCall());
        assertFalse(ok);
        assertEq(bytes4(ret), Initializable.InvalidInitialization.selector);
    }

    function test_RevertWhen_UpgradeIsCalledOnImplementation() public {
        UUPSUpgradeable implementation = UUPSUpgradeable(_implementation());
        vm.expectRevert(UUPSUpgradeable.UUPSUnauthorizedCallContext.selector);
        implementation.upgradeToAndCall(v2, "");
    }

    function test_RevertWhen_NewImplementationIsNotUUPS() public {
        address bad = address(new NonUpgradeableMock());
        vm.prank(owner);
        vm.expectRevert(abi.encodeWithSelector(ERC1967Utils.ERC1967InvalidImplementation.selector, bad));
        proxy.upgradeToAndCall(bad, "");
    }

    function test_RevertWhen_NewImplementationHasWrongUUID() public {
        address bad = address(new UUPSUnsupportedProxiableUUID());
        vm.prank(owner);
        vm.expectRevert(
            abi.encodeWithSelector(UUPSUpgradeable.UUPSUnsupportedProxiableUUID.selector, keccak256("invalid UUID"))
        );
        proxy.upgradeToAndCall(bad, "");
    }

    /// @notice Governance path: once a timelock owns the proxy, upgrades must wait out its delay.
    function test_TimelockOwnerCanUpgradeAfterDelay() public {
        address[] memory actors = new address[](1);
        actors[0] = user;
        TimelockController timelock = new TimelockController(2 days, actors, actors, address(0));
        vm.prank(owner);
        OwnableUpgradeable(address(proxy)).transferOwnership(address(timelock));

        vm.prank(owner);
        vm.expectRevert(abi.encodeWithSelector(OwnableUpgradeable.OwnableUnauthorizedAccount.selector, owner));
        proxy.upgradeToAndCall(v2, "");

        bytes memory data = abi.encodeCall(UUPSUpgradeable.upgradeToAndCall, (v2, ""));
        vm.startPrank(user);
        timelock.schedule(address(proxy), 0, data, 0, 0, 2 days);
        vm.expectRevert();
        timelock.execute(address(proxy), 0, data, 0, 0);
        vm.warp(block.timestamp + 2 days);
        timelock.execute(address(proxy), 0, data, 0, 0);
        vm.stopPrank();

        assertEq(_implementation(), v2);
    }
}

contract VaultUpgradeTest is UpgradeTestBase {
    NdiFiVault internal vault;

    function setUp() public {
        token = new HookToken();
        vault = ProxyDeployer.deployVault(address(token), owner);
        proxy = vault;
        v2 = address(new NdiFiVaultV2());
    }

    function _seedState() internal override {
        token.mint(user, 100e18);
        vm.startPrank(user);
        token.approve(address(vault), 100e18);
        vault.deposit(100e18, user);
        vm.stopPrank();
        vm.startPrank(owner);
        vault.setStakingCap(777e18);
        vault.setAuthorizedLendingContract(address(0xBEEF));
        vm.stopPrank();
    }

    function _assertStatePreserved() internal view override {
        assertEq(vault.name(), "NDITOKEN");
        assertEq(vault.asset(), address(token));
        assertEq(vault.balanceOf(user), 100e18);
        assertEq(vault.totalAssets(), 100e18);
        assertEq(vault.stakingCap(), 777e18);
        assertEq(vault.authorizedLendingContract(), address(0xBEEF));
    }

    function _reinitializeCall() internal view override returns (bytes memory) {
        return abi.encodeCall(NdiFiVault.initialize, (address(token), user));
    }
}

contract StakingUpgradeTest is UpgradeTestBase {
    NdiStaking internal staking;
    NdiFiVault internal vault;

    function setUp() public {
        token = new HookToken();
        vault = ProxyDeployer.deployVault(address(token), owner);
        staking = ProxyDeployer.deployStaking(
            address(token), address(token), address(vault), owner, 15, 1e18, 1_000e18, 20 days
        );
        proxy = staking;
        v2 = address(new NdiStakingV2());
    }

    function _seedState() internal override {
        token.mint(user, 100e18);
        vm.startPrank(user);
        token.approve(address(staking), 100e18);
        staking.stake(100e18);
        staking.requestWithdrawal();
        vm.stopPrank();
    }

    function _assertStatePreserved() internal view override {
        (uint256 amount,,, bool withdrawn) = staking.stakes(user);
        assertEq(amount, 100e18);
        assertFalse(withdrawn);
        (,, bool exists) = staking.withdrawalRequests(user);
        assertTrue(exists);
        assertEq(staking.totalStaked(), 100e18);
        assertEq(address(staking.vault()), address(vault));
        assertEq(staking.apy(), 15);
        assertEq(staking.maxStake(), 1_000e18);
    }

    function _reinitializeCall() internal view override returns (bytes memory) {
        return abi.encodeCall(
            NdiStaking.initialize, (address(token), address(token), address(vault), user, 15, 1e18, 1_000e18, 20 days)
        );
    }
}

contract LendingUpgradeTest is UpgradeTestBase {
    NdiFiLending internal lending;
    NdiFiVault internal vault;
    HookToken internal collateral;
    address internal feed;

    function setUp() public {
        token = new HookToken();
        collateral = new HookToken();
        feed = address(new MockPriceFeed(8, 1e8));
        vault = ProxyDeployer.deployVault(address(token), owner);
        lending = ProxyDeployer.deployLending(address(token), vault, feed, owner);
        proxy = lending;
        v2 = address(new NdiFiLendingV2());
    }

    function _seedState() internal override {
        token.mint(address(vault), 10_000e18);
        collateral.mint(user, 1_000e18);
        vm.startPrank(owner);
        vault.setAuthorizedLendingContract(address(lending));
        lending.initialize(75, 85, 100, 500);
        lending.addCollateralToken(address(collateral), feed);
        vm.stopPrank();
        vm.startPrank(user);
        collateral.approve(address(lending), 1_000e18);
        lending.depositCollateral(address(collateral), 1_000e18);
        lending.takeLoan(300e18);
        vm.stopPrank();
    }

    function _assertStatePreserved() internal view override {
        assertTrue(lending.isInitialized());
        assertEq(address(lending.lendingToken()), address(token));
        assertEq(address(lending.vault()), address(vault));
        assertEq(lending.closeFactor(), 5_000);
        assertEq(lending.collateralFactor(), 75);
        assertEq(lending.totalCollateral(), 1_000e18);
        assertEq(lending.totalBorrowed(), 300e18);
        assertEq(lending.lockedCollateral(user, address(collateral)), 400e18);
        assertEq(lending.getTotalDebt(user), 303e18);
    }

    function _reinitializeCall() internal view override returns (bytes memory) {
        return abi.encodeCall(NdiFiLending.initializeProxy, (IERC20(address(token)), vault, feed, user));
    }
}
