//! Shared Soroban helper module for Ndi-Fi contracts — issue #376.
//!
//! All three contract crates (`ndi_token`, `ndi_staking`, `ndi_lending`)
//! previously duplicated `DAY_IN_LEDGERS`, the four TTL thresholds and their
//! respective `extend_instance` helpers. This crate is the single source of
//! truth so the values cannot drift between contracts.
#![no_std]

use soroban_sdk::Env;

// ── Ledger timing ─────────────────────────────────────────────────────────────

/// Average number of Stellar ledgers produced per day at the current
/// close time of ~5 seconds per ledger: 86 400 / 5 = 17 280.
pub const DAY_IN_LEDGERS: u32 = 17_280;

// ── Instance TTL ──────────────────────────────────────────────────────────────

/// Bump the instance TTL when the remaining lifetime drops below this many
/// ledgers (7 days).
pub const INSTANCE_TTL_THRESHOLD: u32 = 7 * DAY_IN_LEDGERS;

/// Extend the instance lifetime to this many ledgers from now (30 days).
pub const INSTANCE_TTL_EXTEND_TO: u32 = 30 * DAY_IN_LEDGERS;

// ── Persistent-entry TTL ──────────────────────────────────────────────────────

/// Bump a persistent entry when its remaining lifetime drops below this many
/// ledgers (30 days).
pub const PERSISTENT_TTL_THRESHOLD: u32 = 30 * DAY_IN_LEDGERS;

/// Extend a persistent entry to this many ledgers from now (90 days).
pub const PERSISTENT_TTL_EXTEND_TO: u32 = 90 * DAY_IN_LEDGERS;

// ── Helpers ───────────────────────────────────────────────────────────────────

/// Bump the contract's instance TTL so it stays live under normal traffic.
///
/// Every mutating entry-point should call this once before returning.  The
/// call is cheap (a single host function) and prevents the contract from
/// expiring during a temporary quiet period.
#[inline]
pub fn extend_instance(e: &Env) {
    e.storage()
        .instance()
        .extend_ttl(INSTANCE_TTL_THRESHOLD, INSTANCE_TTL_EXTEND_TO);
}

/// Bump a persistent storage entry's TTL.
///
/// Call after any read or write of a persistent key so user data outlives the
/// contract instance.
#[inline]
pub fn extend_persistent<K: soroban_sdk::TryIntoVal<Env, soroban_sdk::Val>>(
    e: &Env,
    key: &K,
) {
    e.storage()
        .persistent()
        .extend_ttl(key, PERSISTENT_TTL_THRESHOLD, PERSISTENT_TTL_EXTEND_TO);
}

/// Bump a temporary storage entry's TTL (used for short-lived cooldown
/// markers and pending-admin keys).
#[inline]
pub fn extend_temporary<K: soroban_sdk::TryIntoVal<Env, soroban_sdk::Val>>(
    e: &Env,
    key: &K,
) {
    e.storage()
        .temporary()
        .extend_ttl(key, PERSISTENT_TTL_THRESHOLD, PERSISTENT_TTL_EXTEND_TO);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn day_in_ledgers_is_correct() {
        // 86 400 s/day ÷ 5 s/ledger = 17 280
        assert_eq!(DAY_IN_LEDGERS, 86_400 / 5);
    }

    #[test]
    fn ttl_constants_are_internally_consistent() {
        // Instance threshold < instance extend-to
        assert!(INSTANCE_TTL_THRESHOLD < INSTANCE_TTL_EXTEND_TO);
        // Persistent threshold < persistent extend-to
        assert!(PERSISTENT_TTL_THRESHOLD < PERSISTENT_TTL_EXTEND_TO);
        // A persistent entry outlives the instance (by design)
        assert!(PERSISTENT_TTL_EXTEND_TO > INSTANCE_TTL_EXTEND_TO);
    }

    #[test]
    fn instance_threshold_is_seven_days() {
        assert_eq!(INSTANCE_TTL_THRESHOLD, 7 * DAY_IN_LEDGERS);
    }

    #[test]
    fn instance_extend_to_is_thirty_days() {
        assert_eq!(INSTANCE_TTL_EXTEND_TO, 30 * DAY_IN_LEDGERS);
    }

    #[test]
    fn persistent_threshold_is_thirty_days() {
        assert_eq!(PERSISTENT_TTL_THRESHOLD, 30 * DAY_IN_LEDGERS);
    }

    #[test]
    fn persistent_extend_to_is_ninety_days() {
        assert_eq!(PERSISTENT_TTL_EXTEND_TO, 90 * DAY_IN_LEDGERS);
    }
}

// ── Admin transfer module (#377) ──────────────────────────────────────────────

pub mod admin_transfer {
    //! Two-step admin transfer for Soroban contracts — issue #377.
    //!
    //! All three contracts (`ndi_token`, `ndi_staking`, `ndi_lending`)
    //! previously contained copy-pasted `propose_admin` / `accept_admin` /
    //! `set_admin` / `pending_admin` implementations that had drifted in
    //! storage tier (token used temporary; staking used instance; lending used
    //! instance) and error handling. This module provides one implementation
    //! with:
    //!   - A single **instance** storage tier for the pending-admin key.
    //!   - Typed `AdminTransferError` with canonical error codes.
    //!   - Three functions covering every entry-point pattern the contracts need.

    use soroban_sdk::{contracttype, contracterror, Address, Env};
    use stellar_access::ownable;

    // ── Storage key ───────────────────────────────────────────────────────────

    #[contracttype]
    #[derive(Clone)]
    enum Key {
        /// The address waiting to accept ownership.
        PendingAdmin,
    }

    // ── Typed errors ──────────────────────────────────────────────────────────

    /// Errors that can arise from the two-step admin transfer helpers.
    ///
    /// Error codes live in the range 200–299 so they cannot collide with any
    /// contract's own 1–99 codes.
    #[contracterror]
    #[derive(Copy, Clone, Debug, Eq, PartialEq)]
    #[repr(u32)]
    pub enum AdminTransferError {
        /// `accept_admin` was called but no proposal is in flight.
        NoPendingAdmin = 200,
        /// The caller of `accept_admin` is not the pending admin.
        Unauthorized = 201,
    }

    // ── Helpers ───────────────────────────────────────────────────────────────

    /// Read the pending admin from instance storage, or `None`.
    pub fn read_pending(e: &Env) -> Option<Address> {
        e.storage().instance().get(&Key::PendingAdmin)
    }

    /// Store the pending admin in instance storage.
    pub fn write_pending(e: &Env, addr: &Address) {
        e.storage().instance().set(&Key::PendingAdmin, addr);
    }

    /// Remove the pending admin entry from instance storage.
    pub fn clear_pending(e: &Env) {
        e.storage().instance().remove(&Key::PendingAdmin);
    }

    // ── Public entry-point helpers ────────────────────────────────────────────

    /// **Step 1** — record `new_admin` as the pending admin.
    ///
    /// The current owner must have already been verified by the caller (e.g.
    /// via `#[only_owner]` or `ownable::get_owner(e).require_auth()`).
    pub fn propose(e: &Env, new_admin: &Address) {
        write_pending(e, new_admin);
    }

    /// **Step 2** — accept the pending transfer.
    ///
    /// Returns the new owner address on success. The caller must pass the
    /// auth-check themselves; this function only validates that a proposal
    /// exists and that `acceptor` matches it.
    ///
    /// # Errors
    /// - `NoPendingAdmin`  — no proposal is in flight.
    /// - `Unauthorized`    — `acceptor` does not match the pending admin.
    pub fn accept(
        e: &Env,
        acceptor: &Address,
    ) -> Result<(Address, Address), AdminTransferError> {
        let pending = read_pending(e).ok_or(AdminTransferError::NoPendingAdmin)?;
        if pending != *acceptor {
            return Err(AdminTransferError::Unauthorized);
        }
        acceptor.require_auth();
        let old = ownable::get_owner(e);
        clear_pending(e);
        ownable::set_owner(e, acceptor);
        Ok((old, pending))
    }

    /// **Direct transfer** — immediately replace the owner without a proposal.
    ///
    /// Any pending proposal is cancelled as a side-effect so orphaned pending
    /// entries cannot be accepted after a direct transfer.
    ///
    /// The caller is responsible for authorising the current owner before
    /// calling this.
    pub fn set(e: &Env, new_admin: &Address) -> Address {
        let old = ownable::get_owner(e);
        clear_pending(e);
        ownable::set_owner(e, new_admin);
        old
    }
}
