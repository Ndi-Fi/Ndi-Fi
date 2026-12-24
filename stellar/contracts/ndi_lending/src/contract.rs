use soroban_sdk::{
    contract, contractevent, contractimpl, contracttype, panic_with_error, token, Address, BytesN,
    Env, MuxedAddress, String,
};
use stellar_access::ownable::{self, Ownable};
use stellar_contract_utils::{
    math::{i128_fixed_point::checked_mul_div_with_rounding, Rounding},
    pausable::{self, Pausable},
    upgradeable::{self, Upgradeable},
};
use stellar_macros::{only_owner, when_not_paused, when_paused};
use stellar_tokens::{
    fungible::{
        total_supply::{total_supply, FungibleTotalSupply, TotalSupply},
        Base, Compose, FungibleToken,
    },
    vault::{emit_deposit, emit_withdraw, FungibleVault, Vault},
};
use ndi_common::extend_instance as _extend_instance;

use crate::{errors::LendingError, interest};

// TTL constants are now sourced from ndi_common (issue #376).

/// Virtual-share offset passed to the OpenZeppelin vault. 0 keeps share
/// decimals equal to the asset's decimals; the vault still adds one virtual
/// share and one virtual asset, which makes donation attacks unprofitable.
const DECIMALS_OFFSET: u32 = 0;

#[contracttype]
#[derive(Clone)]
enum DataKey {
    /// Packed contract configuration and debt state (single persistent key).
    Config,
    /// Pending admin awaiting acceptance of a two-step transfer.
    PendingAdmin,
}

/// Packed configuration and debt state stored under a single instance key to
/// minimise Soroban storage footprint (one key instead of four).
#[contracttype]
#[derive(Clone, Debug, Default, Eq, PartialEq)]
pub struct Config {
    pub deposit_cap: i128,
    pub interest_rate: i128,
    pub borrower: Option<Address>,
    pub debt: DebtState,
}

/// Outstanding borrower debt. `amount` already includes interest capitalised
/// up to `last_accrual` (ledger timestamp, seconds).
#[contracttype]
#[derive(Clone, Debug, Default, Eq, PartialEq)]
pub struct DebtState {
    pub amount: i128,
    pub last_accrual: u64,
}

/// Emitted when the borrower draws liquidity from the vault.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Borrowed {
    #[topic]
    pub borrower: Address,
    pub amount: i128,
    pub total_debt: i128,
}

/// Emitted when debt is repaid.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Repaid {
    #[topic]
    pub from: Address,
    pub amount: i128,
    pub remaining_debt: i128,
}

/// Emitted when the owner changes the authorised borrower.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct BorrowerUpdated {
    #[topic]
    pub borrower: Option<Address>,
    pub old_borrower: Option<Address>,
    pub new_borrower: Option<Address>,
}

/// Emitted when the owner changes the deposit cap.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct DepositCapUpdated {
    pub old_cap: i128,
    pub new_cap: i128,
}

/// Emitted when the owner changes the annual interest rate.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct InterestRateUpdated {
    pub old_rate: i128,
    pub new_rate: i128,
}

/// Emitted when the owner sweeps idle assets during a pause.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct EmergencyWithdrawn {
    #[topic]
    pub to: Address,
    pub amount: i128,
}

/// Emitted when a two-step admin transfer is proposed.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct AdminProposed {
    #[topic]
    pub current_admin: Address,
    pub proposed_admin: Address,
}

/// Emitted when the contract admin/owner changes.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct AdminChanged {
    #[topic]
    pub old_admin: Address,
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

/// NdiLending vault contract.
#[contract]
pub struct NdiLending;

// ---------------------------------------------------------------------------
// Internal helpers (not exported)
// ---------------------------------------------------------------------------

fn extend_instance(e: &Env) {
    _extend_instance(e);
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

fn fail(e: &Env, err: LendingError) -> ! {
    panic_with_error!(e, err)
}

fn read_config(e: &Env) -> Config {
    e.storage()
        .instance()
        .get(&DataKey::Config)
        .unwrap_or_default()
}

fn write_config(e: &Env, config: &Config) {
    e.storage().instance().set(&DataKey::Config, config);
}

fn read_debt(e: &Env) -> DebtState {
    read_config(e).debt
}

fn read_rate(e: &Env) -> i128 {
    read_config(e).interest_rate
}

fn read_cap(e: &Env) -> i128 {
    read_config(e).deposit_cap
}

fn read_borrower(e: &Env) -> Option<Address> {
    read_config(e).borrower
}

fn read_pending_admin(e: &Env) -> Option<Address> {
    ndi_common::admin_transfer::read_pending(e)
}

/// Debt including interest accrued since the last write. Read-only.
fn debt_with_interest(e: &Env) -> Result<DebtState, LendingError> {
    let debt = read_debt(e);
    let now = e.ledger().timestamp();
    let elapsed = now.saturating_sub(debt.last_accrual);
    let interest = interest::accrued_interest(debt.amount, read_rate(e), elapsed)
        .ok_or(LendingError::MathOverflow)?;
    Ok(DebtState {
        amount: debt
            .amount
            .checked_add(interest)
            .ok_or(LendingError::MathOverflow)?,
        last_accrual: now,
    })
}

/// Capitalises pending interest into stored debt and returns it.
fn accrue(e: &Env) -> Result<DebtState, LendingError> {
    let debt = debt_with_interest(e)?;
    let mut config = read_config(e);
    config.debt = debt.clone();
    write_config(e, &config);
    Ok(debt)
}

/// Capitalises pending interest and returns both the updated debt and the full config.
/// This avoids a second config read in entry points that need both.
fn accrue_with_config(e: &Env) -> Result<(DebtState, Config), LendingError> {
    let debt = debt_with_interest(e)?;
    let mut config = read_config(e);
    config.debt = debt.clone();
    write_config(e, &config);
    Ok((debt, config))
}

/// Asset tokens currently held by the vault (not lent out).
fn idle_assets(e: &Env) -> i128 {
    Vault::total_assets(e)
}

/// Idle assets plus outstanding debt (with interest). This is what backs the shares.
fn managed_assets(e: &Env) -> Result<i128, LendingError> {
    let debt = debt_with_interest(e)?;
    idle_assets(e)
        .checked_add(debt.amount)
        .ok_or(LendingError::MathOverflow)
}

fn virtual_shares(e: &Env) -> Result<i128, LendingError> {
    10_i128
        .checked_pow(Vault::get_decimals_offset(e))
        .ok_or(LendingError::MathOverflow)
}

/// Same formula as the OpenZeppelin vault, but over `managed_assets`.
///
/// Rounding direction: deposits/previews round shares **down** (favoring the
/// vault), while withdrawals/mints round shares **up** (favoring the vault).
/// Callers must pass `Rounding::Floor` when minting shares for a deposit and
/// `Rounding::Ceil` when burning shares for a withdrawal.
fn to_shares(e: &Env, assets: i128, rounding: Rounding) -> Result<i128, LendingError> {
    if assets <= 0 {
        return Ok(0);
    }
    let supply = total_supply(e)
        .checked_add(virtual_shares(e)?)
        .ok_or(LendingError::MathOverflow)?;
    let backing = managed_assets(e)?
        .checked_add(1)
        .ok_or(LendingError::MathOverflow)?;
    checked_mul_div_with_rounding(e, assets, supply, backing, rounding)
        .ok_or(LendingError::MathOverflow)
}

/// Converts shares to assets. Rounding direction: redemptions/previews round
/// assets **down** (favoring the vault), while `mint` rounds assets **up**
/// (favoring the vault). A depositor withdrawing via `redeem` therefore never
/// receives more than their proportional share.
fn to_assets(e: &Env, shares: i128, rounding: Rounding) -> Result<i128, LendingError> {
    if shares <= 0 {
        return Ok(0);
    }
    let backing = managed_assets(e)?
        .checked_add(1)
        .ok_or(LendingError::MathOverflow)?;
    let supply = total_supply(e)
        .checked_add(virtual_shares(e)?)
        .ok_or(LendingError::MathOverflow)?;
    checked_mul_div_with_rounding(e, shares, backing, supply, rounding)
        .ok_or(LendingError::MathOverflow)
}

fn remaining_cap(e: &Env) -> Result<i128, LendingError> {
    read_cap(e)
        .checked_sub(managed_assets(e)?)
        .map(|remaining| remaining.max(0))
        .ok_or(LendingError::MathOverflow)
}

fn do_deposit(
    e: &Env,
    assets: i128,
    shares: i128,
    receiver: &Address,
    from: &Address,
    operator: &Address,
) {
    Vault::deposit_internal(e, receiver, assets, shares, from, operator);
    emit_deposit(e, operator, from, receiver, assets, shares);
    extend_instance(e);
}

fn do_withdraw(
    e: &Env,
    assets: i128,
    shares: i128,
    receiver: &Address,
    owner: &Address,
    operator: &Address,
) {
    Vault::withdraw_internal(e, receiver, owner, assets, shares, operator);
    emit_withdraw(e, operator, receiver, owner, assets, shares);
    extend_instance(e);
}

// ---------------------------------------------------------------------------
// Contract-specific entry points
// ---------------------------------------------------------------------------

#[contractimpl]
impl NdiLending {
    /// Deploys the vault for the SEP-41 `asset`. Share metadata is `name` /
    /// `symbol` with the asset's decimals. `deposit_cap` limits total managed
    /// assets; `interest_rate` is the borrower APR scaled by 1e7.
    pub fn __constructor(
        e: &Env,
        owner: Address,
        asset: Address,
        name: String,
        symbol: String,
        deposit_cap: i128,
        interest_rate: i128,
    ) {
        if deposit_cap <= 0 {
            fail(e, LendingError::InvalidCap);
        }
        if !interest::is_valid_rate(interest_rate) {
            fail(e, LendingError::InvalidRate);
        }
        Vault::set_asset(e, asset);
        Vault::set_decimals_offset(e, DECIMALS_OFFSET);
        Base::set_metadata(e, Vault::decimals(e), name, symbol);
        ownable::set_owner(e, &owner);
        write_config(
            e,
            &Config {
                deposit_cap,
                interest_rate,
                borrower: None,
                debt: DebtState {
                    amount: 0,
                    last_accrual: e.ledger().timestamp(),
                },
            },
        );
        extend_instance(e);
    }

    /// Draws `amount` of idle liquidity to the authorised borrower. The
    /// borrower must sign. Blocked while paused.
    ///
    /// Only the single owner-approved borrower may borrow; any other caller
    /// is rejected with `LendingError::UnauthorizedBorrower`.
    #[when_not_paused]
    pub fn borrow(e: &Env, amount: i128) -> Result<i128, LendingError> {
        let borrower = read_borrower(e).ok_or(LendingError::NoBorrower)?;
        borrower.require_auth();
        if e.current_contract_address() == borrower {
            fail(e, LendingError::UnauthorizedBorrower);
        }
        if amount <= 0 {
            return Err(LendingError::InvalidAmount);
        }
        // Read config once: accrue_with_config returns both debt and config
        let (mut debt, mut config) = accrue_with_config(e)?;
        if amount > idle_assets(e) {
            return Err(LendingError::InsufficientLiquidity);
        }
        debt.amount = debt
            .amount
            .checked_add(amount)
            .ok_or(LendingError::MathOverflow)?;
        config.debt = debt.clone();
        write_config(e, &config);

        token::Client::new(e, &Vault::query_asset(e)).transfer(
            &e.current_contract_address(),
            &borrower,
            &amount,
        );
        Borrowed {
            borrower,
            amount,
            total_debt: debt.amount,
        }
        .publish(e);
        extend_instance(e);
        Ok(debt.amount)
    }

    /// Repays up to `amount` of debt from `from` (anyone may repay). Any
    /// excess over the outstanding debt is not taken. Allowed while paused.
    /// Returns the debt still outstanding.
    pub fn repay(e: &Env, from: Address, amount: i128) -> Result<i128, LendingError> {
        from.require_auth();
        if amount <= 0 {
            return Err(LendingError::InvalidAmount);
        }
        // Read config once: accrue_with_config returns both debt and config
        let (mut debt, mut config) = accrue_with_config(e)?;
        if debt.amount == 0 {
            return Err(LendingError::NoDebt);
        }
        let paid = amount.min(debt.amount);
        debt.amount -= paid;
        config.debt = debt.clone();
        write_config(e, &config);

        token::Client::new(e, &Vault::query_asset(e)).transfer(
            &from,
            e.current_contract_address(),
            &paid,
        );
        Repaid {
            from,
            amount: paid,
            remaining_debt: debt.amount,
        }
        .publish(e);
        extend_instance(e);
        Ok(debt.amount)
    }

    /// Sets (or clears, with `None`) the single borrower allowed to call
    /// `borrow`. Owner only. Fails while debt is outstanding.
    #[only_owner]
    pub fn set_borrower(e: &Env, borrower: Option<Address>) -> Result<(), LendingError> {
        if debt_with_interest(e)?.amount > 0 {
            return Err(LendingError::DebtOutstanding);
        }
        let old_borrower = read_borrower(e);
        let mut config = read_config(e);
        config.borrower = borrower.clone();
        write_config(e, &config);
        BorrowerUpdated {
            borrower: borrower.clone(),
            old_borrower,
            new_borrower: borrower,
        }
        .publish(e);
        extend_instance(e);
        Ok(())
    }

    /// Sets the borrower APR (scaled by 1e7, max 100%). Interest up to now is
    /// accrued at the old rate first. Owner only.
    #[only_owner]
    pub fn set_interest_rate(e: &Env, rate: i128) -> Result<(), LendingError> {
        if !interest::is_valid_rate(rate) {
            return Err(LendingError::InvalidRate);
        }
        accrue(e)?;
        let old_rate = read_rate(e);
        let mut config = read_config(e);
        config.interest_rate = rate;
        write_config(e, &config);
        InterestRateUpdated {
            old_rate,
            new_rate: rate,
        }
        .publish(e);
        extend_instance(e);
        Ok(())
    }

    /// Sets the cap on total managed assets. Owner only. Must be > 0.
    #[only_owner]
    pub fn set_deposit_cap(e: &Env, cap: i128) -> Result<(), LendingError> {
        if cap <= 0 {
            return Err(LendingError::InvalidCap);
        }
        let old_cap = read_cap(e);
        let mut config = read_config(e);
        config.deposit_cap = cap;
        write_config(e, &config);
        DepositCapUpdated {
            old_cap,
            new_cap: cap,
        }
        .publish(e);
        extend_instance(e);
        Ok(())
    }

    /// Sends every idle asset to `to`. Owner only, and only while paused.
    /// Returns the amount sent.
    #[only_owner]
    #[when_paused]
    pub fn emergency_withdraw(e: &Env, to: Address) -> i128 {
        let amount = idle_assets(e);
        if amount > 0 {
            token::Client::new(e, &Vault::query_asset(e)).transfer(
                &e.current_contract_address(),
                &to,
                &amount,
            );
        }
        EmergencyWithdrawn { to, amount }.publish(e);
        amount
    }

    /// Returns the current deposit cap.
    pub fn deposit_cap(e: &Env) -> i128 {
        read_cap(e)
    }

    /// Returns the borrower APR, scaled by 1e7.
    pub fn interest_rate(e: &Env) -> i128 {
        read_rate(e)
    }

    /// Returns the authorised borrower, if any.
    pub fn borrower(e: &Env) -> Option<Address> {
        read_borrower(e)
    }

    /// Returns the outstanding debt including interest accrued up to now.
    pub fn total_debt(e: &Env) -> Result<i128, LendingError> {
        Ok(debt_with_interest(e)?.amount)
    }

    /// Returns the asset balance the vault holds right now (not lent out).
    pub fn available_liquidity(e: &Env) -> i128 {
        idle_assets(e)
    }

    /// Returns `debt / (debt + liquidity)`, scaled by 1e7.
    pub fn utilization(e: &Env) -> Result<i128, LendingError> {
        let debt = debt_with_interest(e)?.amount;
        interest::utilization(debt, idle_assets(e))
            .ok_or(LendingError::MathOverflow)
    }

    /// Returns the pending admin awaiting acceptance, if any.
    pub fn pending_admin(e: &Env) -> Option<Address> {
        ndi_common::admin_transfer::read_pending(e)
    }

    /// Returns the crate version this contract was built from.
    pub fn version(e: &Env) -> String {
        env!("CARGO_PKG_VERSION").into()
    }

    /// First step of a two-step admin transfer. Current owner only.
    /// Delegates to `ndi_common::admin_transfer::propose` (#377).
    #[only_owner]
    pub fn propose_admin(e: &Env, new_admin: Address) {
        let current_admin = ownable::get_owner(e).expect("owner not set");
        e.storage()
            .instance()
            .set(&DataKey::PendingAdmin, &new_admin);
        AdminProposed {
            current_admin,
            proposed_admin: new_admin,
        }
        .publish(e);
        extend_instance(e);
    }

    /// Second step of a two-step admin transfer. Only the pending admin may
    /// accept. Delegates to `ndi_common::admin_transfer::set` (#377).
    pub fn accept_admin(e: &Env) -> Result<(), LendingError> {
        let pending = ndi_common::admin_transfer::read_pending(e)
            .ok_or(LendingError::NoPendingAdmin)?;
        pending.require_auth();
        let old_admin = ownable::get_owner(e).expect("owner not set");
        replace_owner(e, &pending);
        e.storage().instance().remove(&DataKey::PendingAdmin);
        AdminChanged {
            old_admin,
            new_admin: pending,
        }
        .publish(e);
        extend_instance(e);
        Ok(())
    }

    /// Directly sets the admin/owner. Owner only. Emits `AdminChanged`.
    #[only_owner]
    pub fn set_admin(e: &Env, new_admin: Address) {
        let current_admin = ownable::get_owner(e).expect("owner not set");
        replace_owner(e, &new_admin);
        e.storage().instance().remove(&DataKey::PendingAdmin);
        AdminChanged {
            old_admin: current_admin,
            new_admin,
        }
        .publish(e);
        extend_instance(e);
    }
}

// ---------------------------------------------------------------------------
// SEP-41 share token
// ---------------------------------------------------------------------------

#[contractimpl(contracttrait)]
impl FungibleToken for NdiLending {
    type ContractType = Compose<(Vault, TotalSupply)>;

    /// Share decimals: the asset's decimals plus the virtual offset.
    fn decimals(e: &Env) -> u32 {
        Vault::decimals(e)
    }
}

#[contractimpl(contracttrait)]
impl FungibleTotalSupply for NdiLending {}

// ---------------------------------------------------------------------------
// Vault (ERC-4626-style) interface, with debt counted in total assets
// ---------------------------------------------------------------------------

#[contractimpl(contracttrait)]
impl FungibleVault for NdiLending {
    /// Idle assets plus outstanding borrower debt with interest.
    fn total_assets(e: &Env) -> i128 {
        managed_assets(e).unwrap_or_else(|err| fail(e, err))
    }

    /// Shares minted for `assets` (rounded down).
    fn convert_to_shares(e: &Env, assets: i128) -> i128 {
        to_shares(e, assets, Rounding::Floor).unwrap_or_else(|err| fail(e, err))
    }

    /// Assets returned for `shares` (rounded down).
    fn convert_to_assets(e: &Env, shares: i128) -> i128 {
        to_assets(e, shares, Rounding::Floor).unwrap_or_else(|err| fail(e, err))
    }

    /// Room left under the deposit cap; 0 while paused.
    fn max_deposit(e: &Env, _receiver: Address) -> i128 {
        if pausable::paused(e) {
            return 0;
        }
        remaining_cap(e).unwrap_or_else(|err| fail(e, err))
    }

    /// Shares a deposit of `assets` would mint now.
    fn preview_deposit(e: &Env, assets: i128) -> i128 {
        to_shares(e, assets, Rounding::Floor).unwrap_or_else(|err| fail(e, err))
    }

    /// Deposits `assets` from `from` and mints shares to `receiver`.
    /// `operator` must sign (it is `from`, or a spender with an allowance).
    /// Blocked while paused.
    #[when_not_paused]
    fn deposit(e: &Env, assets: i128, receiver: Address, from: Address, operator: Address) -> i128 {
        operator.require_auth();
        if assets <= 0 {
            fail(e, LendingError::InvalidAmount);
        }
        let remaining = remaining_cap(e).unwrap_or_else(|err| fail(e, err));
        if assets > remaining {
            fail(e, LendingError::DepositCapExceeded);
        }
        // Shares are rounded down (favoring the vault); a deposit that would
        // mint zero shares is rejected so no assets are accepted for nothing.
        let shares = to_shares(e, assets, Rounding::Floor).unwrap_or_else(|err| fail(e, err));
        if shares == 0 {
            fail(e, LendingError::ZeroShares);
        }
        do_deposit(e, assets, shares, &receiver, &from, &operator);
        shares
    }

    /// Largest share amount `mint` accepts right now; 0 while paused.
    fn max_mint(e: &Env, receiver: Address) -> i128 {
        to_shares(e, Self::max_deposit(e, receiver), Rounding::Floor)
            .unwrap_or_else(|err| fail(e, err))
    }

    /// Assets needed to mint `shares` now (rounded up).
    fn preview_mint(e: &Env, shares: i128) -> i128 {
        to_assets(e, shares, Rounding::Ceil).unwrap_or_else(|err| fail(e, err))
    }

    /// Mints exactly `shares` to `receiver`, pulling the needed assets from
    /// `from`. `operator` must sign. Blocked while paused.
    #[when_not_paused]
    fn mint(e: &Env, shares: i128, receiver: Address, from: Address, operator: Address) -> i128 {
        operator.require_auth();
        if shares <= 0 {
            fail(e, LendingError::InvalidAmount);
        }
        let assets = to_assets(e, shares, Rounding::Ceil).unwrap_or_else(|err| fail(e, err));
        let remaining = remaining_cap(e).unwrap_or_else(|err| fail(e, err));
        if assets > remaining {
            fail(e, LendingError::DepositCapExceeded);
        }
        do_deposit(e, assets, shares, &receiver, &from, &operator);
        assets
    }

    /// Assets `owner` can withdraw now, limited by idle liquidity; 0 while paused.
    fn max_withdraw(e: &Env, owner: Address) -> i128 {
        if pausable::paused(e) {
            return 0;
        }
        to_assets(e, Base::balance(e, &owner), Rounding::Floor)
            .unwrap_or_else(|err| fail(e, err))
            .min(idle_assets(e))
    }

    /// Shares burned to withdraw `assets` now (rounded up).
    fn preview_withdraw(e: &Env, assets: i128) -> i128 {
        to_shares(e, assets, Rounding::Ceil).unwrap_or_else(|err| fail(e, err))
    }

    /// Burns `owner`'s shares and sends exactly `assets` to `receiver`.
    /// `operator` must sign and needs a share allowance if it is not `owner`.
    /// Blocked while paused.
    #[when_not_paused]
    fn withdraw(
        e: &Env,
        assets: i128,
        receiver: Address,
        owner: Address,
        operator: Address,
    ) -> i128 {
        operator.require_auth();
        if assets <= 0 {
            fail(e, LendingError::InvalidAmount);
        }
        let owned_assets = to_assets(e, Base::balance(e, &owner), Rounding::Floor)
            .unwrap_or_else(|err| fail(e, err));
        if assets > owned_assets {
            fail(e, LendingError::InsufficientShares);
        }
        if assets > idle_assets(e) {
            fail(e, LendingError::InsufficientLiquidity);
        }
        let shares = to_shares(e, assets, Rounding::Ceil).unwrap_or_else(|err| fail(e, err));
        do_withdraw(e, assets, shares, &receiver, &owner, &operator);
        shares
    }

    /// Shares `owner` can redeem now, limited by idle liquidity; 0 while paused.
    fn max_redeem(e: &Env, owner: Address) -> i128 {
        if pausable::paused(e) {
            return 0;
        }
        let redeemable = to_shares(e, idle_assets(e), Rounding::Floor)
            .unwrap_or_else(|err| fail(e, err));
        Base::balance(e, &owner).min(redeemable)
    }

    /// Assets returned for redeeming `shares` now (rounded down).
    fn preview_redeem(e: &Env, shares: i128) -> i128 {
        to_assets(e, shares, Rounding::Floor).unwrap_or_else(|err| fail(e, err))
    }

    /// Burns exactly `shares` from `owner` and sends the assets to `receiver`.
    /// `operator` must sign and needs a share allowance if it is not `owner`.
    /// Blocked while paused.
    #[when_not_paused]
    fn redeem(e: &Env, shares: i128, receiver: Address, owner: Address, operator: Address) -> i128 {
        operator.require_auth();
        if shares <= 0 {
            fail(e, LendingError::InvalidAmount);
        }
        if shares > Base::balance(e, &owner) {
            fail(e, LendingError::InsufficientShares);
        }
        // Assets are rounded down (favoring the vault); a redemption that
        // would return zero assets is rejected.
        let assets = to_assets(e, shares, Rounding::Floor).unwrap_or_else(|err| fail(e, err));
        if assets == 0 {
            fail(e, LendingError::ZeroAssets);
        }
        if assets > idle_assets(e) {
            fail(e, LendingError::InsufficientLiquidity);
        }
        do_withdraw(e, assets, shares, &receiver, &owner, &operator);
        assets
    }
}

// ---------------------------------------------------------------------------
// Access control, pausing and upgrades
// ---------------------------------------------------------------------------

#[contractimpl(contracttrait)]
impl Ownable for NdiLending {}

#[contractimpl(contracttrait)]
impl Pausable for NdiLending {
    /// Pauses deposits, mints, withdrawals, redemptions and borrowing. Owner only.
    #[only_owner]
    fn pause(e: &Env, _caller: Address) {
        pausable::pause(e);
    }

    /// Lifts the pause. Owner only.
    #[only_owner]
    fn unpause(e: &Env, _caller: Address) {
        pausable::unpause(e);
    }
}

#[contractimpl]
impl Upgradeable for NdiLending {
    /// Replaces this contract's WASM with `new_wasm_hash` (already uploaded).
    /// Owner only, with explicit auth check.
    #[only_owner]
    fn upgrade(e: &Env, new_wasm_hash: BytesN<32>, operator: Address) {
        let admin = ownable::get_owner(e).expect("owner not set");
        if operator != admin {
            fail(e, LendingError::Unauthorized);
        }
        upgradeable::upgrade(e, &new_wasm_hash);
        Upgraded {
            admin,
            new_wasm_hash,
        }
        .publish(e);
        extend_instance(e);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::errors::LendingError;

    #[test]
    fn version_returns_crate_version() {
        let env = Env::default();
        let version = NdiLending::version(&env);
        assert_eq!(version, String::from_str(&env, env!("CARGO_PKG_VERSION")));
    }

    #[test]
    fn error_codes_are_unique_and_in_range() {
        // Documented scheme: lending error codes live in 1..=99.
        let codes = [
            LendingError::InvalidCap as u32,
            LendingError::InvalidRate as u32,
            LendingError::InvalidAmount as u32,
            LendingError::NoBorrower as u32,
            LendingError::InsufficientLiquidity as u32,
            LendingError::MathOverflow as u32,
            LendingError::NoDebt as u32,
            LendingError::DebtOutstanding as u32,
            LendingError::DepositCapExceeded as u32,
            LendingError::ZeroShares as u32,
            LendingError::InsufficientShares as u32,
            LendingError::ZeroAssets as u32,
            LendingError::NoPendingAdmin as u32,
        ];
        for (i, code) in codes.iter().enumerate() {
            assert!(
                (1..=99).contains(code),
                "error code {code} is outside the documented 1..=99 range"
            );
            for other in &codes[i + 1..] {
                assert_ne!(code, other, "duplicate error code {code}");
            }
        }
    }
}
