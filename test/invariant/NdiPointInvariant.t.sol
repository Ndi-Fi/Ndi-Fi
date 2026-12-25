// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {Test} from "forge-std/Test.sol";
import {StdInvariant} from "forge-std/StdInvariant.sol";

import {NdiPoint} from "../../src/NdiPoint.sol";

/// @title NdiPointHandler
/// @notice Handler contract that exposes bounded mint and distributeRewards actions
///         against an NdiPoint instance for invariant fuzzing.
contract NdiPointHandler is Test {
    NdiPoint public immutable ndiPoint;

    address public immutable owner;
    address[] public actors;

    uint256 public mintCalls;
    uint256 public distributeRewardsCalls;

    constructor(NdiPoint _ndiPoint, address _owner, address[] memory _actors) {
        ndiPoint = _ndiPoint;
        owner = _owner;
        actors = _actors;
    }

    /// @notice Mints a bounded amount of tokens to a random actor.
    /// @param amount The amount to mint, bounded by the handler.
    /// @param actorSeed Seed used to pick the recipient actor.
    function mint(uint256 amount, uint256 actorSeed) external {
        address to = actors[actorSeed % actors.length];
        amount = bound(amount, 1, 1_000_000 ether);

        vm.prank(owner);
        try ndiPoint.mint(to, amount) {
            mintCalls++;
        } catch {}
    }

    /// @notice Distributes rewards to a random actor with a bounded amount.
    /// @param amount The reward amount, bounded by the handler.
    /// @param actorSeed Seed used to pick the recipient actor.
    function distributeRewards(uint256 amount, uint256 actorSeed) external {
        address to = actors[actorSeed % actors.length];
        amount = bound(amount, 1, 1_000_000 ether);

        address[] memory recipients = new address[](1);
        recipients[0] = to;
        uint256[] memory amounts = new uint256[](1);
        amounts[0] = amount;

        vm.prank(owner);
        try ndiPoint.distributeRewards(recipients, amounts, "invariant") {
            distributeRewardsCalls++;
        } catch {}
    }

    /// @notice Returns the list of actors used by the handler.
    function getActors() external view returns (address[] memory) {
        return actors;
    }
}

/// @title NdiPointInvariantTest
/// @notice Invariant test asserting that totalSupply() never exceeds maxSupply()
///         across arbitrary sequences of mint and distributeRewards calls.
contract NdiPointInvariantTest is StdInvariant, Test {
    NdiPoint public ndiPoint;
    NdiPointHandler public handler;

    address public owner;
    address[] public actors;

    function setUp() public {
        owner = makeAddr("owner");

        actors.push(makeAddr("actor1"));
        actors.push(makeAddr("actor2"));
        actors.push(makeAddr("actor3"));

        ndiPoint = new NdiPoint(owner);
        handler = new NdiPointHandler(ndiPoint, owner, actors);

        targetContract(address(handler));
    }

    /// @notice Invariant: totalSupply never exceeds maxSupply.
    function invariant_totalSupplyNeverExceedsMaxSupply() public view {
        assertLe(ndiPoint.totalSupply(), ndiPoint.maxSupply(), "totalSupply exceeds maxSupply");
    }
}
