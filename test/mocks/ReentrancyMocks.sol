// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {ERC20} from "lib/openzeppelin-contracts/contracts/token/ERC20/ERC20.sol";

interface ITokenHooks {
    function onTokenTransfer() external;
}

/// @notice ERC-20 with ERC-777-style hooks: registered senders are called before a transfer moves
///         balances, registered recipients after.
contract HookToken is ERC20 {
    mapping(address => bool) public hooked;

    constructor() ERC20("Hook Token", "HOOK") {}

    function mint(address to, uint256 amount) external {
        _mint(to, amount);
    }

    function registerHook(address account) external {
        hooked[account] = true;
    }

    function _update(address from, address to, uint256 value) internal override {
        bool isTransfer = from != address(0) && to != address(0);
        if (isTransfer && hooked[from]) ITokenHooks(from).onTokenTransfer();
        super._update(from, to, value);
        if (isTransfer && hooked[to]) ITokenHooks(to).onTokenTransfer();
    }
}

/// @notice Malicious account that makes one armed call from inside a token hook and records the outcome.
contract MaliciousReceiver is ITokenHooks {
    address public target;
    bytes public payload;
    bool public armed;
    bool public attempted;
    bool public succeeded;
    bytes public result;

    /// @notice Performs `data` on `to` as this contract, bubbling reverts.
    function execute(address to, bytes memory data) public {
        (bool ok, bytes memory ret) = to.call(data);
        if (!ok) {
            assembly {
                revert(add(ret, 32), mload(ret))
            }
        }
    }

    /// @notice Runs `outer` on `outerTarget`, calling `inner` on `innerTarget` from the first token hook.
    function attack(address outerTarget, bytes calldata outer, address innerTarget, bytes calldata inner) external {
        target = innerTarget;
        payload = inner;
        armed = true;
        attempted = false;
        succeeded = false;
        execute(outerTarget, outer);
    }

    /// @notice Arms the hook for a call that someone else will trigger.
    function arm(address innerTarget, bytes calldata inner) external {
        target = innerTarget;
        payload = inner;
        armed = true;
        attempted = false;
        succeeded = false;
    }

    function onTokenTransfer() external override {
        if (!armed) return;
        armed = false;
        attempted = true;
        (succeeded, result) = target.call(payload);
    }
}
