use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, panic_with_error, token,
    Address, BytesN, Env, MuxedAddress, String, Vec,
};
use stellar_access::access_control::{self as access_control, AccessControl};
use stellar_contract_utils::{
    pausable::{self, Pausable},
    upgradeable::{self, Upgradeable},
};
use stellar_macros::when_not_paused;
use stellar_tokens::fungible::{
    burnable::FungibleBurnable,
    capped::{self, Capped, FungibleCapped},
    total_supply::{FungibleTotalSupply, TotalSupply},
    Base, Compose, ContractOverrides, FungibleToken,
};

/// Stellar assets conventionally use 7 decimals (the Solidity token used 18).
pub const DECIMALS: u32 = 7;
const UNIT: i128 = 10_000_000;
/// Hard cap: 1 billion tokens.
pub const MAX_SUPPLY: i128 = 1_000_000_000 * UNIT;
/// Minted to the owner at deployment: 100 million tokens.
pub const INITIAL_SUPPLY: i128 = 100_000_000 * UNIT;

const DAY_IN_LEDGERS: u32 = 17_280;
const INSTANCE_TTL_THRESHOLD: u32 = 7 * DAY_IN_LEDGERS;
const INSTANCE_TTL_EXTEND_TO: u32 = 30 * DAY_IN_LEDGERS;
const PERSISTENT_TTL_THRESHOLD: u32 = 30 * DAY_IN_LEDGERS;
const PERSISTENT_TTL_EXTEND_TO: u32 = 90 * DAY_IN_LEDGERS;

/// Errors raised by the NdiToken contract.
///
/// Codes follow the shared scheme documented in `docs/ERROR_CATALOGUE.md`:
/// every contract's error codes live in the range `1..=99` and must be unique
/// within the contract.
#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum TokenError {
    /// Amount must be greater than zero.
    InvalidAmount = 1,
    /// `recipients` and `amounts` have different lengths.
    LengthMismatch = 2,
    /// A batch call was made with no recipients.
    EmptyBatch = 3,
    /// The token cannot recover its own balance.
    CannotRecoverSelf = 4,
    /// Minting would push total supply above `MAX_SUPPLY`.
    ExceedsMaxSupply = 5,
    /// Arithmetic overflow.
    MathOverflow = 6,
    /// Operator is not the current owner.
    Unauthorized = 7,
}

/// Packed per-recipient reward metadata stored under a single persistent key.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct RewardInfo {
    pub last_reward_at: u64,
    pub total_rewarded: i128,
    pub reward_count: u32,
}

/// Storage keys. Related values are packed into a single struct to minimize
/// the number of persistent entries charged by Soroban.
#[contracttype]
enum DataKey {
    /// Packed reward metadata per recipient (one persistent key per account).
    RewardInfo(Address),
    /// Two-step admin transfer: the address that may accept ownership.
    PendingAdmin,
}

/// Emitted for every reward minted through `distribute_reward(s)`.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct RewardDistributed {
    #[topic]
    pub recipient: Address,
    pub amount: i128,
    pub reason: String,
}

/// Emitted when the owner proposes a new admin (first step of the two-step
/// admin transfer).
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct AdminProposed {
    #[topic]
    pub current_admin: Address,
    #[topic]
    pub proposed_admin: Address,
}

/// Emitted when the admin actually changes (constructor, direct transfer or
/// accepted proposal).
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct AdminChanged {
    #[topic]
    pub old_admin: Address,
    #[topic]
    pub new_admin: Address,
}

/// Emitted when the contract implementation is upgraded.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Upgraded {
    #[topic]
    pub admin: Address,
    pub new_wasm_hash: BytesN<32>,
}

/// Emitted when the owner recovers tokens sent to this contract by mistake.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct TokensRecovered {
    #[topic]
    pub token: Address,
    #[topic]
    pub to: Address,
    pub amount: i128,
}

/// Emitted for every direct mint through `mint`.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Minted {
    #[topic]
    pub to: Address,
    pub amount: i128,
}

/// Emitted for every burn through `burn` / `burn_from`.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Burned {
    #[topic]
    pub from: Address,
    pub amount: i128,
}

/// Emitted when the contract is paused.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Paused {
    #[topic]
    pub caller: Address,
}

/// Emitted when the contract is unpaused.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Unpaused {
    #[topic]
    pub caller: Address,
}

/// Emitted when the contract WASM is upgraded.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Upgraded {
    #[topic]
    pub operator: Address,
    pub new_wasm_hash: BytesN<32>,
}

/// Emitted when a role is granted to an account.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct RoleGranted {
    #[topic]
    pub role: soroban_sdk::Symbol,
    #[topic]
    pub account: Address,
}

/// Emitted when a role is revoked from an account.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct RoleRevoked {
    #[topic]
    pub role: soroban_sdk::Symbol,
    #[topic]
    pub account: Address,
}

/// Role allowed to mint tokens directly.
pub const MINTER_ROLE: &str = "minter";
/// Role allowed to distribute rewards.
pub const REWARD_ROLE: &str = "reward";
/// Role allowed to administer the contract (pause, upgrade, recover, roles).
pub const ADMIN_ROLE: &str = "admin";

fn require_role(e: &Env, role: &str, caller: &Address) {
    access_control::require_role(e, &soroban_sdk::Symbol::new(e, role), caller);
}

fn has_role(e: &Env, role: &str, caller: &Address) -> bool {
    access_control::has_role(e, &soroban_sdk::Symbol::new(e, role), caller).is_some()
}

/// NdiToken contract.
#[contract]
pub struct NdiToken;

fn extend_instance(e: &Env) {
    e.storage()
        .instance()
        .extend_ttl(INSTANCE_TTL_THRESHOLD, INSTANCE_TTL_EXTEND_TO);
}

fn replace_owner(e: &Env, new_owner: &Address) {
    e.storage()
        .instance()
        .remove(&ownable::OwnableStorageKey::Owner);
    e.storage()
        .instance()
        .remove(&ownable::OwnableStorageKey::PendingOwner);
    ownable::set_owner(e, new_owner);
}

fn check_room(e: &Env, amount: i128) -> Result<(), TokenError> {
    let new_supply = TotalSupply::total_supply(e)
        .checked_add(amount)
        .ok_or(TokenError::MathOverflow)?;
    if new_supply > MAX_SUPPLY {
        return Err(TokenError::ExceedsMaxSupply);
    }
    Ok(())
}

fn mint_reward(e: &Env, recipient: &Address, amount: i128, reason: &String) {
    Capped::mint(e, recipient, amount);
    let key = DataKey::RewardInfo(recipient.clone());
    let mut info = e.storage().persistent().get(&key).unwrap_or(RewardInfo {
        last_reward_at: 0,
        total_rewarded: 0,
        reward_count: 0,
    });
    info.last_reward_at = e.ledger().timestamp();
    info.total_rewarded = info.total_rewarded.saturating_add(amount);
    info.reward_count = info.reward_count.saturating_add(1);
    e.storage().persistent().set(&key, &info);
    e.storage()
        .persistent()
        .extend_ttl(&key, PERSISTENT_TTL_THRESHOLD, PERSISTENT_TTL_EXTEND_TO);
    RewardDistributed {
        recipient: recipient.clone(),
        amount,
        reason: reason.clone(),
    }
    .publish(e);
}

#[contractimpl]
impl NdiToken {
    /// Deploys the token: sets metadata ("Ndi-Point", "NDI", 7 decimals), the
    /// supply cap and the initial admin, grants the admin, minter and reward
    /// roles to `admin`, and mints `INITIAL_SUPPLY` to `admin`.
    pub fn __constructor(e: &Env, admin: Address) {
        Base::set_metadata(
            e,
            DECIMALS,
            String::from_str(e, "Ndi-Point"),
            String::from_str(e, "NDI"),
        );
        capped::set_cap(e, MAX_SUPPLY);
        access_control::set_admin(e, &admin);
        access_control::grant_role_no_auth(e, &admin, &soroban_sdk::Symbol::new(e, ADMIN_ROLE), &admin);
        access_control::grant_role_no_auth(e, &admin, &soroban_sdk::Symbol::new(e, MINTER_ROLE), &admin);
        access_control::grant_role_no_auth(e, &admin, &soroban_sdk::Symbol::new(e, REWARD_ROLE), &admin);
        Capped::mint(e, &admin, INITIAL_SUPPLY);
        extend_instance(e);
    }

    /// Mints `amount` new tokens to `to`. Requires the minter role; blocked
    /// while paused.
    #[when_not_paused]
    pub fn mint(e: &Env, to: Address, amount: i128) -> Result<(), TokenError> {
        let caller = to.clone();
        require_role(e, MINTER_ROLE, &caller);
        if amount <= 0 {
            return Err(TokenError::InvalidAmount);
        }
        check_room(e, amount)?;
        Capped::mint(e, &to, amount);
        Minted { to, amount }.publish(e);
        extend_instance(e);
        Ok(())
    }

    /// Mints `amount` new tokens to `to` on behalf of `caller`. Requires the
    /// minter role; blocked while paused.
    #[when_not_paused]
    pub fn mint_as(e: &Env, caller: Address, to: Address, amount: i128) -> Result<(), TokenError> {
        require_role(e, MINTER_ROLE, &caller);
        if amount <= 0 {
            return Err(TokenError::InvalidAmount);
        }
        check_room(e, amount)?;
        Capped::mint(e, &to, amount);
        Minted { to, amount }.publish(e);
        extend_instance(e);
        Ok(())
    }

    /// Mints a single reward to `recipient`, records the reward time and emits
    /// `RewardDistributed`. Requires the reward role; blocked while paused.
    #[when_not_paused]
    pub fn distribute_reward(
        e: &Env,
        caller: Address,
        recipient: Address,
        amount: i128,
        reason: String,
    ) -> Result<(), TokenError> {
        require_role(e, REWARD_ROLE, &caller);
        if amount <= 0 {
            return Err(TokenError::InvalidAmount);
        }
        check_room(e, amount)?;
        mint_reward(e, &recipient, amount, &reason);
        extend_instance(e);
        Ok(())
    }

    /// Mints rewards to many recipients in one call. The whole batch fails if
    /// any amount is zero or the total would exceed the supply cap. Requires
    /// the reward role; blocked while paused.
    #[when_not_paused]
    pub fn distribute_rewards(
        e: &Env,
        caller: Address,
        recipients: Vec<Address>,
        amounts: Vec<i128>,
        reason: String,
    ) -> Result<(), TokenError> {
        require_role(e, REWARD_ROLE, &caller);
        if recipients.len() != amounts.len() {
            return Err(TokenError::LengthMismatch);
        }
        if recipients.is_empty() {
            return Err(TokenError::EmptyBatch);
        }
        let mut total: i128 = 0;
        for amount in amounts.iter() {
            if amount <= 0 {
                return Err(TokenError::InvalidAmount);
            }
            total = total.checked_add(amount).ok_or(TokenError::MathOverflow)?;
        }
        check_room(e, total)?;
        for (recipient, amount) in recipients.iter().zip(amounts.iter()) {
            mint_reward(e, &recipient, amount, &reason);
        }
        extend_instance(e);
        Ok(())
    }

    /// Grants `role` to `account`. Requires the admin role.
    pub fn grant_role(e: &Env, caller: Address, role: soroban_sdk::Symbol, account: Address) {
        require_role(e, ADMIN_ROLE, &caller);
        access_control::grant_role(e, &caller, &role, &account);
        RoleGranted { role, account }.publish(e);
    }

    /// Revokes `role` from `account`. Requires the admin role.
    pub fn revoke_role(e: &Env, caller: Address, role: soroban_sdk::Symbol, account: Address) {
        require_role(e, ADMIN_ROLE, &caller);
        access_control::revoke_role(e, &caller, &role, &account);
        RoleRevoked { role, account }.publish(e);
    }

    /// Returns whether `account` holds `role`.
    pub fn has_role(e: &Env, role: soroban_sdk::Symbol, account: Address) -> bool {
        access_control::has_role(e, &role, &account).is_some()
    }

    /// Returns the current admin.
    pub fn admin(e: &Env) -> Address {
        access_control::get_admin(e)
    }

    /// Transfers the admin role to `new_admin`. Requires the admin role.
    pub fn set_admin(e: &Env, caller: Address, new_admin: Address) {
        require_role(e, ADMIN_ROLE, &caller);
        access_control::set_admin(e, &new_admin);
        RoleGranted {
            role: soroban_sdk::Symbol::new(e, ADMIN_ROLE),
            account: new_admin,
        }
        .publish(e);
    }

    /// Returns the ledger timestamp of the last reward minted to `account`, or 0.
    pub fn last_reward_at(e: &Env, account: Address) -> u64 {
        let key = DataKey::RewardInfo(account);
        let value: Option<RewardInfo> = e.storage().persistent().get(&key);
        if value.is_some() {
            e.storage().persistent().extend_ttl(
                &key,
                PERSISTENT_TTL_THRESHOLD,
                PERSISTENT_TTL_EXTEND_TO,
            );
        }
        value.map(|info| info.last_reward_at).unwrap_or(0)
    }

    /// Returns the packed reward metadata for `account` (zeroed if none).
    pub fn reward_info(e: &Env, account: Address) -> RewardInfo {
        let key = DataKey::RewardInfo(account);
        let value: Option<RewardInfo> = e.storage().persistent().get(&key);
        if value.is_some() {
            e.storage().persistent().extend_ttl(
                &key,
                PERSISTENT_TTL_THRESHOLD,
                PERSISTENT_TTL_EXTEND_TO,
            );
        }
        value.unwrap_or(RewardInfo {
            last_reward_at: 0,
            total_rewarded: 0,
            reward_count: 0,
        })
    }

    /// Returns the pending admin address, if a transfer is in progress.
    pub fn pending_admin(e: &Env) -> Option<Address> {
        e.storage().instance().get(&DataKey::PendingAdmin)
    }

    /// First step of the two-step admin transfer. Owner only. Stores the
    /// proposed admin in instance storage and emits `AdminProposed`.
    #[only_owner]
    pub fn propose_admin(e: &Env, new_admin: Address) {
        let current = ownable::get_owner(e).expect("owner not set");
        e.storage()
            .instance()
            .set(&DataKey::PendingAdmin, &new_admin);
        AdminProposed {
            current_admin: current,
            proposed_admin: new_admin,
        }
        .publish(e);
        extend_instance(e);
    }

    /// Second step of the two-step admin transfer. Only the pending admin may
    /// accept. Emits `AdminChanged`.
    pub fn accept_admin(e: &Env) {
        let pending: Address = e
            .storage()
            .instance()
            .get(&DataKey::PendingAdmin)
            .expect("no pending admin");
        pending.require_auth();
        let old_admin = ownable::get_owner(e).expect("owner not set");
        e.storage().instance().remove(&DataKey::PendingAdmin);
        replace_owner(e, &pending);
        AdminChanged {
            old_admin,
            new_admin: pending,
        }
        .publish(e);
        extend_instance(e);
    }

    /// Directly transfers ownership. Owner only. Emits `AdminChanged`.
    #[only_owner]
    pub fn set_admin(e: &Env, new_admin: Address) {
        let old_admin = ownable::get_owner(e).expect("owner not set");
        replace_owner(e, &new_admin);
        AdminChanged {
            old_admin,
            new_admin,
        }
        .publish(e);
        extend_instance(e);
    }

    /// Returns the crate version this contract was built from.
    pub fn version(e: &Env) -> String {
        String::from_str(e, env!("CARGO_PKG_VERSION"))
    }

    /// Returns the maximum supply (`MAX_SUPPLY`).
    pub fn max_supply(_e: &Env) -> i128 {
        MAX_SUPPLY
    }

    /// Returns how many tokens can still be minted before hitting the cap.
    pub fn remaining_supply(e: &Env) -> i128 {
        MAX_SUPPLY - TotalSupply::total_supply(e)
    }

    /// Sends other SEP-41 tokens that were sent here by mistake to `to`.
    /// Requires the admin role. The token's own balance cannot be recovered.
    pub fn recover_tokens(
        e: &Env,
        caller: Address,
        token: Address,
        to: Address,
        amount: i128,
    ) -> Result<(), TokenError> {
        require_role(e, ADMIN_ROLE, &caller);
        if token == e.current_contract_address() {
            return Err(TokenError::CannotRecoverSelf);
        }
        if amount <= 0 {
            return Err(TokenError::InvalidAmount);
        }
        token::Client::new(e, &token).transfer(&e.current_contract_address(), &to, &amount);
        TokensRecovered { token, to, amount }.publish(e);
        Ok(())
    }
}

#[contractimpl(contracttrait)]
impl FungibleToken for NdiToken {
    type ContractType = Compose<(Capped, TotalSupply)>;

    /// Transfers `amount` from `from` to `to`. Blocked while paused.
    #[when_not_paused]
    fn transfer(e: &Env, from: Address, to: MuxedAddress, amount: i128) {
        Self::ContractType::transfer(e, &from, &to, amount);
    }

    /// Transfers `amount` from `from` to `to` using `spender`'s allowance.
    /// Blocked while paused.
    #[when_not_paused]
    fn transfer_from(e: &Env, spender: Address, from: Address, to: Address, amount: i128) {
        Self::ContractType::transfer_from(e, &spender, &from, &to, amount);
    }
}

#[contractimpl(contracttrait)]
impl FungibleTotalSupply for NdiToken {}

#[contractimpl(contracttrait)]
impl FungibleCapped for NdiToken {}

#[contractimpl(contracttrait)]
impl FungibleBurnable for NdiToken {
    /// Burns `amount` from `from`. Callable by the holder or an authorized
    /// burner (admin/minter role). Blocked while paused.
    #[when_not_paused]
    fn burn(e: &Env, from: Address, amount: i128) {
        Self::ContractType::burn(e, &from, amount);
        Burned { from, amount }.publish(e);
    }

    /// Burns `amount` from `from` using `spender`'s allowance. Blocked while paused.
    #[when_not_paused]
    fn burn_from(e: &Env, spender: Address, from: Address, amount: i128) {
        Self::ContractType::burn_from(e, &spender, &from, amount);
        Burned { from, amount }.publish(e);
    }
}

#[contractimpl(contracttrait)]
impl AccessControl for NdiToken {}

#[contractimpl(contracttrait)]
impl Ownable for NdiToken {
    /// Transfers ownership directly. Owner only. Emits `AdminChanged`.
    #[only_owner]
    fn transfer_ownership(e: &Env, new_owner: Address) {
        let old_admin = ownable::get_owner(e);
        ownable::set_owner(e, &new_owner);
        AdminChanged {
            old_admin,
            new_admin: new_owner,
        }
        .publish(e);
        extend_instance(e);
    }
}

#[contractimpl(contracttrait)]
impl Pausable for NdiToken {
    /// Pauses transfers, burns, mints and reward distribution. Admin only.
    fn pause(e: &Env, caller: Address) {
        require_role(e, ADMIN_ROLE, &caller);
        pausable::pause(e);
        Paused { caller }.publish(e);
    }

    /// Lifts the pause. Admin only.
    fn unpause(e: &Env, caller: Address) {
        require_role(e, ADMIN_ROLE, &caller);
        pausable::unpause(e);
        Unpaused { caller }.publish(e);
    }
}

#[contractimpl]
impl Upgradeable for NdiToken {
    /// Replaces this contract's WASM with `new_wasm_hash` (already uploaded).
    /// Admin only. Emits `Upgraded`.
    #[only_owner]
    fn upgrade(e: &Env, new_wasm_hash: BytesN<32>, operator: Address) {
        require_role(e, ADMIN_ROLE, &operator);
        let admin = ownable::get_owner(e).expect("owner not set");
        if operator != admin {
            panic_with_error!(e, TokenError::Unauthorized);
        }
        upgradeable::upgrade(e, &new_wasm_hash);
        Upgraded {
            operator,
            new_wasm_hash,
        }
        .publish(e);
        extend_instance(e);
    }
}

#[cfg(test)]
mod error_code_tests {
    use super::TokenError;

    /// Every `TokenError` variant, kept in sync with the enum above.
    const ALL_ERRORS: &[TokenError] = &[
        TokenError::InvalidAmount,
        TokenError::LengthMismatch,
        TokenError::EmptyBatch,
        TokenError::CannotRecoverSelf,
        TokenError::ExceedsMaxSupply,
        TokenError::MathOverflow,
    ];

    #[test]
    fn error_codes_are_unique_and_in_range() {
        let mut seen = std::collections::BTreeSet::new();
        for err in ALL_ERRORS {
            let code = *err as u32;
            assert!(
                (1..=99).contains(&code),
                "error code {code} for {err:?} is outside the documented 1..=99 range"
            );
            assert!(
                seen.insert(code),
                "duplicate error code {code} for {err:?}"
            );
        }
    }
}
