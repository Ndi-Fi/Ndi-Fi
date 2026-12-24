// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import "forge-std/Script.sol";
import "../src/NdiFiVault.sol";
import "../src/NdiFiLending.sol";
import "../src/NdiFiStaking.sol";

/// @title Deploy
/// @notice Deploys NdiFiVault, NdiFiLending and NdiFiStaking and logs the
///         validated constructor parameters so they can be verified on-chain.
/// @dev Reads configuration from environment variables. Required vars are
///      listed in .env.example. Run with:
///
///        forge script script/Deploy.s.sol --rpc-url $RPC_URL \
///          --broadcast --verify -vvvv
///
///      A local dry-run (no broadcast) works with:
///
///        forge script script/Deploy.s.sol --rpc-url http://localhost:8545 -vvvv
contract Deploy is Script {
    function run() external {
        uint256 deployerKey = vm.envUint("PRIVATE_KEY");
        address deployer = vm.addr(deployerKey);

        // ── Required addresses ────────────────────────────────────────────
        address daiToken = vm.envAddress("DAI_TOKEN_ADDRESS");
        address rewardToken = vm.envAddress("REWARD_TOKEN_ADDRESS");
        address lendingPriceFeed = vm.envAddress("LENDING_PRICE_FEED");

        // ── Staking parameters (with sane defaults) ───────────────────────
        uint256 apy = vm.envOr("STAKING_APY_BPS", uint256(1_000)); // 10% APR default
        uint256 minStake = vm.envOr("STAKING_MIN_STAKE", uint256(1e18)); // 1 token
        uint256 maxStake = vm.envOr("STAKING_MAX_STAKE", uint256(1_000_000e18)); // 1M tokens
        uint256 minDuration = vm.envOr("STAKING_MIN_DURATION", uint256(7 days));

        require(daiToken != address(0), "DAI_TOKEN_ADDRESS not set");
        require(rewardToken != address(0), "REWARD_TOKEN_ADDRESS not set");
        require(lendingPriceFeed != address(0), "LENDING_PRICE_FEED not set");

        console.log("=== Ndi-Fi Deployment ===");
        console.log("Deployer:         ", deployer);
        console.log("DAI token:        ", daiToken);
        console.log("Reward token:     ", rewardToken);
        console.log("Lending price feed:", lendingPriceFeed);
        console.log("Staking APY (bps):", apy);
        console.log("Min stake:        ", minStake);
        console.log("Max stake:        ", maxStake);
        console.log("Min duration (s): ", minDuration);

        vm.startBroadcast(deployerKey);

        // 1. Vault — NdiFiVault validates that DaiTokenAddress and initialOwner
        //    are non-zero and emits an Initialized event with the staking cap.
        NdiFiVault vault = new NdiFiVault(daiToken, deployer);
        console.log("NdiFiVault deployed:  ", address(vault));
        console.log("  staking cap:        ", vault.stakingCap());

        // 2. Lending — constructor validates all three addresses are non-zero
        //    and emits an Initialized event with lendingToken, vault, priceFeed.
        NdiFiLending lending = new NdiFiLending(IERC20(daiToken), vault, lendingPriceFeed);
        console.log("NdiFiLending deployed:", address(lending));

        // Authorize the lending contract to draw from the vault.
        vault.setAuthorizedLendingContract(address(lending));
        console.log("  lending contract authorized in vault");

        // 3. Staking — constructor validates address non-zero, apy 1-10000 bps,
        //    minStake > 0, maxStake >= minStake, 0 < minDuration <= 365 days.
        //    It also emits an Initialized event with all parameters.
        NdiStaking staking = new NdiStaking(
            daiToken,
            rewardToken,
            address(vault),
            deployer,
            apy,
            minStake,
            maxStake,
            minDuration
        );
        console.log("NdiFiStaking deployed:", address(staking));
        console.log("  apy (bps):          ", staking.apy());
        console.log("  min stake:          ", staking.minStake());
        console.log("  max stake:          ", staking.maxStake());
        console.log("  min duration (s):   ", staking.minDuration());

        vm.stopBroadcast();

        console.log("=== Deployment complete ===");
    }
}
