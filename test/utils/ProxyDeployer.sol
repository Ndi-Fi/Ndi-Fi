// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {ERC1967Proxy} from "lib/openzeppelin-contracts/contracts/proxy/ERC1967/ERC1967Proxy.sol";
import {IERC20} from "lib/openzeppelin-contracts/contracts/token/ERC20/IERC20.sol";
import {NdiFiVault} from "../../src/NdiFiVault.sol";
import {NdiFiLending} from "../../src/NdiFiLending.sol";
import {NdiStaking} from "../../src/NdiFiStaking.sol";

/// @notice Deploys the core contracts the way production does: implementation plus initialized ERC-1967 proxy.
library ProxyDeployer {
    function deployVault(address asset, address owner) internal returns (NdiFiVault) {
        bytes memory data = abi.encodeCall(NdiFiVault.initialize, (asset, owner));
        return NdiFiVault(address(new ERC1967Proxy(address(new NdiFiVault()), data)));
    }

    function deployLending(address lendingToken, NdiFiVault vault, address priceFeed, address owner)
        internal
        returns (NdiFiLending)
    {
        bytes memory data =
            abi.encodeCall(NdiFiLending.initializeProxy, (IERC20(lendingToken), vault, priceFeed, owner));
        return NdiFiLending(address(new ERC1967Proxy(address(new NdiFiLending()), data)));
    }

    function deployStaking(
        address stakeToken,
        address rewardToken,
        address vault,
        address owner,
        uint256 apy,
        uint256 minStake,
        uint256 maxStake,
        uint256 minDuration
    ) internal returns (NdiStaking) {
        bytes memory data = abi.encodeCall(
            NdiStaking.initialize, (stakeToken, rewardToken, vault, owner, apy, minStake, maxStake, minDuration)
        );
        return NdiStaking(address(new ERC1967Proxy(address(new NdiStaking()), data)));
    }
}
