//! NdiToken: the Ndi-Fi reward and governance token on Stellar.
//!
//! Soroban port of `src/NdiPoint.sol`. It is a SEP-41 fungible token built on
//! OpenZeppelin Stellar Contracts with a hard supply cap, role-gated minting
//! and reward distribution, burning, pausing, and native WASM upgrades.
#![no_std]

mod contract;
#[cfg(test)]
mod test;

pub use contract::{
    AdminChanged, AdminProposed, Burned, Minted, NdiToken, NdiTokenClient, Paused, RewardDistributed,
    TokenError, TokensRecovered, Unpaused, Upgraded, ADMIN_ROLE, DECIMALS, INITIAL_SUPPLY,
    MAX_SUPPLY, MINTER_ROLE, REWARD_ROLE,
};
