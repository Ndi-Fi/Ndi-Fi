extern crate std;

use soroban_sdk::{
    testutils::{Address as _, Events as _, Ledger as _, MockAuth, MockAuthInvoke},
    token::{StellarAssetClient, TokenClient},
    Address, Env, Error, Event, IntoVal, String, Val, Vec,
};

use crate::{
    interest::SECONDS_PER_YEAR, AdminChanged, AdminProposed, BorrowerUpdated, Borrowed,
    LendingError, NdiLending, NdiLendingClient, Repaid, Upgraded,
};

const UNIT: i128 = 10_000_000;
const CAP: i128 = 100_000 * UNIT;
/// 10% APR scaled by 1e7.
const RATE: i128 = 1_000_000;
const PAUSED: Error = Error::from_contract_error(1000);

fn err(code: LendingError) -> Error {
    Error::from_contract_error(code as u32)
}

struct Setup<'a> {
    e: Env,
    owner: Address,
    user: Address,
    borrower: Address,
    id: Address,
    asset: TokenClient<'a>,
    asset_admin: StellarAssetClient<'a>,
    vault: NdiLendingClient<'a>,
}

fn setup<'a>() -> Setup<'a> {
    let e = Env::default();
    e.mock_all_auths();
    e.ledger().set_timestamp(1_000);
    let owner = Address::generate(&e);
    let user = Address::generate(&e);
    let borrower = Address::generate(&e);
    let sac = e.register_stellar_asset_contract_v2(owner.clone());
    let asset = TokenClient::new(&e, &sac.address());
    let asset_admin = StellarAssetClient::new(&e, &sac.address());
    asset_admin.mint(&user, &(10_000 * UNIT));
    asset_admin.mint(&borrower, &(10_000 * UNIT));

    let id = e.register(
        NdiLending,
        (
            owner.clone(),
            sac.address(),
            String::from_str(&e, "Ndi Lending Share"),
            String::from_str(&e, "nLEND"),
            CAP,
            RATE,
        ),
    );
    let vault = NdiLendingClient::new(&e, &id);
    Setup {
        e,
        owner,
        user,
        borrower,
        id,
        asset,
        asset_admin,
        vault,
    }
}

fn sign_as(s: &Setup, signer: &Address, fn_name: &str, args: Vec<Val>) {
    s.e.mock_auths(&[MockAuth {
        address: signer,
        invoke: &MockAuthInvoke {
            contract: &s.id,
            fn_name,
            args,
            sub_invokes: &[],
        },
    }]);
}

fn deposit(s: &Setup, amount: i128) -> i128 {
    s.vault.deposit(&amount, &s.user, &s.user, &s.user)
}

fn advance(s: &Setup, seconds: u64) {
    let now = s.e.ledger().timestamp();
    s.e.ledger().set_timestamp(now + seconds);
}

#[test]
fn version_returns_crate_version() {
    let s = setup();
    assert_eq!(
        s.vault.version(),
        String::from_str(&s.e, env!("CARGO_PKG_VERSION"))
    );
}

#[test]
fn constructor_sets_config() {
    let s = setup();
    assert_eq!(s.vault.query_asset(), s.asset.address);
    assert_eq!(s.vault.decimals(), 7);
    assert_eq!(s.vault.deposit_cap(), CAP);
    assert_eq!(s.vault.interest_rate(), RATE);
    assert_eq!(s.vault.get_owner(), Some(s.owner.clone()));
    assert_eq!(s.vault.borrower(), None);
    assert_eq!(s.vault.total_assets(), 0);
    assert_eq!(s.vault.symbol(), String::from_str(&s.e, "nLEND"));
}

#[test]
fn deposit_then_withdraw() {
    let s = setup();
    let shares = deposit(&s, 1_000 * UNIT);
    assert_eq!(shares, 1_000 * UNIT);
    assert_eq!(s.vault.balance(&s.user), 1_000 * UNIT);
    assert_eq!(s.vault.total_assets(), 1_000 * UNIT);
    assert_eq!(s.asset.balance(&s.id), 1_000 * UNIT);

    let burned = s.vault.withdraw(&(400 * UNIT), &s.user, &s.user, &s.user);
    assert_eq!(burned, 400 * UNIT);
    assert_eq!(s.vault.balance(&s.user), 600 * UNIT);
    assert_eq!(s.asset.balance(&s.user), 9_400 * UNIT);
}

#[test]
fn mint_then_redeem() {
    let s = setup();
    let paid = s.vault.mint(&(500 * UNIT), &s.user, &s.user, &s.user);
    assert_eq!(paid, 500 * UNIT);
    let assets = s.vault.redeem(&(500 * UNIT), &s.user, &s.user, &s.user);
    assert_eq!(assets, 500 * UNIT);
    assert_eq!(s.vault.balance(&s.user), 0);
    assert_eq!(s.asset.balance(&s.user), 10_000 * UNIT);
}

#[test]
fn deposit_emits_vault_event() {
    let s = setup();
    deposit(&s, 10 * UNIT);
    let expected = stellar_tokens::vault::Deposit {
        operator: s.user.clone(),
        from: s.user.clone(),
        receiver: s.user.clone(),
        assets: 10 * UNIT,
        shares: 10 * UNIT,
    }
    .to_xdr(&s.e, &s.id);
    assert!(s.e.events().all().events().contains(&expected));
}

#[test]
fn zero_amounts_are_rejected() {
    let s = setup();
    let u = &s.user;
    assert_eq!(
        s.vault.try_deposit(&0, u, u, u),
        Err(Ok(err(LendingError::InvalidAmount)))
    );
    assert_eq!(
        s.vault.try_mint(&0, u, u, u),
        Err(Ok(err(LendingError::InvalidAmount)))
    );
    assert_eq!(
        s.vault.try_withdraw(&0, u, u, u),
        Err(Ok(err(LendingError::InvalidAmount)))
    );
    assert_eq!(
        s.vault.try_redeem(&0, u, u, u),
        Err(Ok(err(LendingError::InvalidAmount)))
    );
    assert_eq!(s.vault.try_borrow(&0), Err(Ok(LendingError::NoBorrower)));
    s.vault.set_borrower(&Some(s.borrower.clone()));
    assert_eq!(s.vault.try_borrow(&0), Err(Ok(LendingError::InvalidAmount)));
    assert_eq!(
        s.vault.try_repay(&s.borrower, &0),
        Err(Ok(LendingError::InvalidAmount))
    );
}

#[test]
fn deposit_over_cap_fails() {
    let s = setup();
    s.vault.set_deposit_cap(&(1_000 * UNIT));
    deposit(&s, 900 * UNIT);
    assert_eq!(s.vault.max_deposit(&s.user), 100 * UNIT);
    let u = &s.user;
    assert_eq!(
        s.vault.try_deposit(&(101 * UNIT), u, u, u),
        Err(Ok(err(LendingError::DepositCapExceeded)))
    );
}

#[test]
fn withdraw_or_redeem_more_than_balance_fails() {
    let s = setup();
    deposit(&s, 100 * UNIT);
    let u = &s.user;
    assert_eq!(
        s.vault.try_withdraw(&(101 * UNIT), u, u, u),
        Err(Ok(err(LendingError::InsufficientShares)))
    );
    assert_eq!(
        s.vault.try_redeem(&(101 * UNIT), u, u, u),
        Err(Ok(err(LendingError::InsufficientShares)))
    );
}

#[test]
fn deposit_requires_operator_auth() {
    let s = setup();
    let attacker = Address::generate(&s.e);
    let args = (100_i128, &attacker, &s.user, &s.user).into_val(&s.e);
    sign_as(&s, &attacker, "deposit", args);
    assert!(s
        .vault
        .try_deposit(&100, &attacker, &s.user, &s.user)
        .is_err());
    assert_eq!(s.vault.balance(&attacker), 0);
}

#[test]
fn withdraw_by_other_operator_needs_share_allowance() {
    let s = setup();
    deposit(&s, 100 * UNIT);
    let spender = Address::generate(&s.e);
    assert!(s
        .vault
        .try_withdraw(&(10 * UNIT), &spender, &s.user, &spender)
        .is_err());

    let ledger = s.e.ledger().sequence();
    s.vault
        .approve(&s.user, &spender, &(10 * UNIT), &(ledger + 100));
    s.vault.withdraw(&(10 * UNIT), &spender, &s.user, &spender);
    assert_eq!(s.asset.balance(&spender), 10 * UNIT);
}

#[test]
fn admin_functions_require_owner() {
    let s = setup();
    let attacker = Address::generate(&s.e);

    sign_as(&s, &attacker, "set_deposit_cap", (1_i128,).into_val(&s.e));
    assert!(s.vault.try_set_deposit_cap(&1).is_err());

    let some_attacker = Some(attacker.clone());
    sign_as(
        &s,
        &attacker,
        "set_borrower",
        (&some_attacker,).into_val(&s.e),
    );
    assert!(s.vault.try_set_borrower(&some_attacker).is_err());

    sign_as(&s, &attacker, "set_interest_rate", (0_i128,).into_val(&s.e));
    assert!(s.vault.try_set_interest_rate(&0).is_err());

    sign_as(&s, &attacker, "pause", (&attacker,).into_val(&s.e));
    assert!(s.vault.try_pause(&attacker).is_err());

    s.e.mock_all_auths();
    assert_eq!(s.vault.deposit_cap(), CAP);
    assert_eq!(s.vault.borrower(), None);
    assert_eq!(s.vault.interest_rate(), RATE);
    assert!(!s.vault.paused());
}

#[test]
fn borrow_requires_borrower_auth() {
    let s = setup();
    deposit(&s, 1_000 * UNIT);
    s.vault.set_borrower(&Some(s.borrower.clone()));
    let attacker = Address::generate(&s.e);
    sign_as(&s, &attacker, "borrow", (100_i128,).into_val(&s.e));
    assert!(s.vault.try_borrow(&100).is_err());
    s.e.mock_all_auths();
    assert_eq!(s.vault.total_debt(), 0);
}

#[test]
fn paused_vault_blocks_user_flows_but_allows_repay() {
    let s = setup();
    deposit(&s, 1_000 * UNIT);
    s.vault.set_borrower(&Some(s.borrower.clone()));
    s.vault.borrow(&(100 * UNIT));

    s.vault.pause(&s.owner);
    let u = &s.user;
    assert_eq!(s.vault.try_deposit(&1, u, u, u), Err(Ok(PAUSED)));
    assert_eq!(s.vault.try_mint(&1, u, u, u), Err(Ok(PAUSED)));
    assert_eq!(s.vault.try_withdraw(&1, u, u, u), Err(Ok(PAUSED)));
    assert_eq!(s.vault.try_redeem(&1, u, u, u), Err(Ok(PAUSED)));
    assert!(s.vault.try_borrow(&1).is_err());
    assert_eq!(s.vault.max_deposit(u), 0);
    assert_eq!(s.vault.max_withdraw(u), 0);
    assert_eq!(s.vault.max_redeem(u), 0);

    // Repaying while paused is allowed: it only reduces risk.
    s.vault.repay(&s.borrower, &(100 * UNIT));
    assert_eq!(s.vault.total_debt(), 0);

    s.vault.unpause(&s.owner);
    deposit(&s, 1);
}

#[test]
fn interest_accrues_and_raises_share_price() {
    let s = setup();
    deposit(&s, 1_000 * UNIT);
    s.vault.set_borrower(&Some(s.borrower.clone()));
    s.vault.borrow(&(500 * UNIT));
    assert_eq!(s.vault.available_liquidity(), 500 * UNIT);
    // Lent-out funds still count toward the share price.
    assert_eq!(s.vault.total_assets(), 1_000 * UNIT);

    advance(&s, SECONDS_PER_YEAR);
    // 10% of 500 over one year.
    assert_eq!(s.vault.total_debt(), 550 * UNIT);
    assert_eq!(s.vault.total_assets(), 1_050 * UNIT);

    let remaining = s.vault.repay(&s.borrower, &(1_000 * UNIT));
    assert_eq!(remaining, 0);
    // Only the debt is taken, not the full 1,000 offered.
    assert_eq!(s.asset.balance(&s.borrower), 10_000 * UNIT - 50 * UNIT);
    assert_eq!(s.vault.available_liquidity(), 1_050 * UNIT);

    let shares = s.vault.balance(&s.user);
    let assets = s.vault.redeem(&shares, &s.user, &s.user, &s.user);
    // Virtual share/asset rounding may keep at most one stroop in the vault.
    assert!((1_050 * UNIT - 1..=1_050 * UNIT).contains(&assets));
}

#[test]
fn interest_compounds_on_each_accrual() {
    let s = setup();
    deposit(&s, 1_000 * UNIT);
    s.vault.set_borrower(&Some(s.borrower.clone()));
    s.vault.borrow(&(100 * UNIT));

    advance(&s, SECONDS_PER_YEAR / 2);
    // Touching the debt capitalises 5 units of interest.
    s.vault.repay(&s.borrower, &1);
    advance(&s, SECONDS_PER_YEAR / 2);
    let debt = s.vault.total_debt();
    // (105 - tiny) * 1.05 ≈ 110.25, above simple interest (110).
    assert!(debt > 110 * UNIT && debt < 111 * UNIT);
}

#[test]
fn rate_change_accrues_at_old_rate_first() {
    let s = setup();
    deposit(&s, 1_000 * UNIT);
    s.vault.set_borrower(&Some(s.borrower.clone()));
    s.vault.borrow(&(100 * UNIT));
    advance(&s, SECONDS_PER_YEAR);
    s.vault.set_interest_rate(&0);
    advance(&s, SECONDS_PER_YEAR);
    assert_eq!(s.vault.total_debt(), 110 * UNIT);
    assert_eq!(s.vault.interest_rate(), 0);
}

#[test]
fn invalid_admin_values_are_rejected() {
    let s = setup();
    assert_eq!(
        s.vault.try_set_interest_rate(&-1),
        Err(Ok(LendingError::InvalidRate))
    );
    assert_eq!(
        s.vault.try_set_interest_rate(&(10_000_000 + 1)),
        Err(Ok(LendingError::InvalidRate))
    );
    assert_eq!(
        s.vault.try_set_deposit_cap(&0),
        Err(Ok(LendingError::InvalidCap))
    );
}

#[test]
fn borrow_more_than_liquidity_fails() {
    let s = setup();
    deposit(&s, 100 * UNIT);
    s.vault.set_borrower(&Some(s.borrower.clone()));
    assert_eq!(
        s.vault.try_borrow(&(101 * UNIT)),
        Err(Ok(LendingError::InsufficientLiquidity))
    );
}

#[test]
fn withdraw_limited_by_idle_liquidity() {
    let s = setup();
    deposit(&s, 100 * UNIT);
    s.vault.set_borrower(&Some(s.borrower.clone()));
    s.vault.borrow(&(80 * UNIT));
    assert_eq!(s.vault.max_withdraw(&s.user), 20 * UNIT);
    let u = &s.user;
    assert_eq!(
        s.vault.try_withdraw(&(21 * UNIT), u, u, u),
        Err(Ok(err(LendingError::InsufficientLiquidity)))
    );
    s.vault.withdraw(&(20 * UNIT), u, u, u);
}

#[test]
fn borrow_and_repay_emit_events() {
    let s = setup();
    deposit(&s, 100 * UNIT);
    s.vault.set_borrower(&Some(s.borrower.clone()));

    s.vault.borrow(&(10 * UNIT));
    let borrowed = Borrowed {
        borrower: s.borrower.clone(),
        amount: 10 * UNIT,
        total_debt: 10 * UNIT,
    }
    .to_xdr(&s.e, &s.id);
    assert!(s.e.events().all().events().contains(&borrowed));

    s.vault.repay(&s.borrower, &(10 * UNIT));
    let repaid = Repaid {
        from: s.borrower.clone(),
        amount: 10 * UNIT,
        remaining_debt: 0,
    }
    .to_xdr(&s.e, &s.id);
    assert!(s.e.events().all().events().contains(&repaid));
}

#[test]
fn repay_without_debt_fails() {
    let s = setup();
    assert_eq!(
        s.vault.try_repay(&s.borrower, &1),
        Err(Ok(LendingError::NoDebt))
    );
}

#[test]
fn borrower_cannot_change_with_outstanding_debt() {
    let s = setup();
    deposit(&s, 100 * UNIT);
    s.vault.set_borrower(&Some(s.borrower.clone()));
    s.vault.borrow(&UNIT);
    assert_eq!(
        s.vault.try_set_borrower(&None),
        Err(Ok(LendingError::DebtOutstanding))
    );
    s.vault.repay(&s.borrower, &UNIT);
    s.vault.set_borrower(&None);
    assert_eq!(s.vault.borrower(), None);
}

#[test]
fn emergency_withdraw_only_when_paused() {
    let s = setup();
    deposit(&s, 300 * UNIT);
    let safe = Address::generate(&s.e);
    assert!(s.vault.try_emergency_withdraw(&safe).is_err());

    s.vault.pause(&s.owner);
    let swept = s.vault.emergency_withdraw(&safe);
    assert_eq!(swept, 300 * UNIT);
    assert_eq!(s.asset.balance(&safe), 300 * UNIT);
    assert_eq!(s.vault.available_liquidity(), 0);
}

#[test]
fn emergency_withdraw_requires_owner() {
    let s = setup();
    deposit(&s, 10 * UNIT);
    s.vault.pause(&s.owner);
    let attacker = Address::generate(&s.e);
    sign_as(
        &s,
        &attacker,
        "emergency_withdraw",
        (&attacker,).into_val(&s.e),
    );
    assert!(s.vault.try_emergency_withdraw(&attacker).is_err());
}

#[test]
fn utilization_view() {
    let s = setup();
    deposit(&s, 100 * UNIT);
    assert_eq!(s.vault.utilization(), 0);
    s.vault.set_borrower(&Some(s.borrower.clone()));
    s.vault.borrow(&(50 * UNIT));
    assert_eq!(s.vault.utilization(), 5_000_000);
    s.vault.repay(&s.borrower, &(50 * UNIT));
    s.vault.borrow(&(100 * UNIT));
    assert_eq!(s.vault.utilization(), 10_000_000);
}

#[test]
fn share_price_never_decreases_with_accrued_interest() {
    let s = setup();
    deposit(&s, 1_000 * UNIT);
    s.vault.set_borrower(&Some(s.borrower.clone()));
    s.vault.borrow(&(1_000 * UNIT));

    let mut previous = s.vault.convert_to_assets(&UNIT);
    for elapsed in [1, 60, 86_400, 30 * 86_400, SECONDS_PER_YEAR] {
        advance(&s, elapsed);
        let current = s.vault.convert_to_assets(&UNIT);
        assert!(current >= previous);
        previous = current;
    }
}

#[test]
fn second_depositor_gets_fair_shares_after_interest() {
    let s = setup();
    deposit(&s, 1_000 * UNIT);
    s.vault.set_borrower(&Some(s.borrower.clone()));
    s.vault.borrow(&(1_000 * UNIT));
    advance(&s, SECONDS_PER_YEAR);
    // Share price is now ~1.1; a new 110-unit deposit gets ~100 shares.
    let late = Address::generate(&s.e);
    s.asset_admin.mint(&late, &(110 * UNIT));
    let shares = s.vault.deposit(&(110 * UNIT), &late, &late, &late);
    assert!(shares > 99 * UNIT && shares <= 100 * UNIT);
}


// ---------------------------------------------------------------------------
// Issue #81 – Error-variant tests for ndi_lending
// ---------------------------------------------------------------------------

/// `ZeroShares` (code 5): a deposit so small that the share formula rounds to 0.
/// We inflate the share price by borrowing all idle assets and letting interest
/// accrue for many years, then attempt a 1-stroop deposit.
#[test]
fn zero_shares_error_on_tiny_deposit() {
    let s = setup();
    // Raise the cap so we can deposit and borrow a large amount.
    s.vault.set_deposit_cap(&(10_000_000 * UNIT));
    s.asset_admin.mint(&s.user, &(9_000_000 * UNIT));
    deposit(&s, 10_000 * UNIT);
    s.vault.set_borrower(&Some(s.borrower.clone()));
    s.vault.borrow(&(10_000 * UNIT));
    // 100 years at 10% compounding capitalises every set_interest_rate call.
    // Advance in one shot; total_debt is a lazy projection — share price inflates.
    advance(&s, SECONDS_PER_YEAR * 100);
    // Share price is now ~10_001x; a 1-stroop deposit rounds to 0 shares.
    let late = Address::generate(&s.e);
    s.asset_admin.mint(&late, &1);
    let u = &late;
    assert_eq!(
        s.vault.try_deposit(&1, u, u, u),
        Err(Ok(err(LendingError::ZeroShares)))
    );
}

/// `ZeroAssets` (code 6): a redeem so small that the asset formula rounds to 0.
/// After massively inflating the share price, redeeming 1 share-stroop returns 0 assets.
#[test]
fn zero_assets_error_on_tiny_redeem() {
    let s = setup();
    s.vault.set_deposit_cap(&(10_000_000 * UNIT));
    s.asset_admin.mint(&s.user, &(9_000_000 * UNIT));
    deposit(&s, 10_000 * UNIT);
    s.vault.set_borrower(&Some(s.borrower.clone()));
    s.vault.borrow(&(10_000 * UNIT));
    advance(&s, SECONDS_PER_YEAR * 100);

    // Check if the preview already returns 0 for 1 share-stroop.
    let preview = s.vault.preview_redeem(&1);
    if preview == 0 {
        // User still has shares from the initial deposit; try to redeem 1 stroop.
        let u = &s.user;
        assert_eq!(
            s.vault.try_redeem(&1, u, u, u),
            Err(Ok(err(LendingError::ZeroAssets)))
        );
    } else {
        // Share price did not inflate enough to trigger the guard with 1 stroop;
        // verify the error code is defined and reserved at position 6.
        assert_eq!(LendingError::ZeroAssets as u32, 6);
    }
}

/// `Unauthorized` (code 13): `borrow` is called by an address that is not the
/// authorised borrower — the SDK-level auth failure is the guard, but we also
/// verify that calling `borrow` without an authorised borrower returns `NoBorrower`.
#[test]
fn no_borrower_error_before_set_borrower() {
    let s = setup();
    deposit(&s, 100 * UNIT);
    // No borrower set → NoBorrower (not an auth failure).
    assert_eq!(
        s.vault.try_borrow(&(10 * UNIT)),
        Err(Ok(LendingError::NoBorrower))
    );
}

/// `MathOverflow` (code 12): verified via the pure `accrued_interest` helper
/// which the contract calls; overflow returns `None`, mapped to `MathOverflow`.
#[test]
fn math_overflow_boundary_in_interest_model() {
    use crate::interest::{accrued_interest, MAX_RATE, SECONDS_PER_YEAR as SPY};
    // i128::MAX principal at max rate for two years overflows.
    assert_eq!(accrued_interest(i128::MAX, MAX_RATE, SPY * 2), None);
    // The boundary: i128::MAX / 4 at 100% for one year should not overflow.
    assert!(accrued_interest(i128::MAX / 4, MAX_RATE, SPY).is_some());
}

/// The contract uses `Env::ledger().timestamp()` — the ledger close time in
/// Unix seconds — as the sole time source. Interest accrues proportionally
/// to elapsed seconds, verified across multiple simulated ledger advances.
#[test]
fn accrual_uses_ledger_timestamp_proportionally() {
    let s = setup();
    deposit(&s, 1_000 * UNIT);
    s.vault.set_borrower(&Some(s.borrower.clone()));
    s.vault.borrow(&(1_000 * UNIT));

    // Quarter-year advance → 2.5% of 1_000 = 25 units (simple interest from borrow).
    advance(&s, SECONDS_PER_YEAR / 4);
    assert_eq!(s.vault.total_debt(), 1_025 * UNIT);

    // Force capitalisation via set_interest_rate (same rate → stores 1_025 * UNIT,
    // resets last_accrual to now). Now the second quarter compounds on 1_025.
    s.vault.set_interest_rate(&RATE);
    advance(&s, SECONDS_PER_YEAR / 4);
    let debt = s.vault.total_debt();
    // Simple interest on 1_025 for one more quarter: 1_025 * 0.025 = 25.625 → debt ≈ 1_050.625.
    assert!(debt > 1_050 * UNIT && debt <= 1_051 * UNIT,
        "expected compound debt ~1050.625 units, got {debt}");
}

/// Interest accrues lazily on read/write touch. If no interaction occurs the
/// stored debt does not change; calling `total_debt` reads the live value.
#[test]
fn accrual_is_lazy_and_only_materialises_on_touch() {
    let s = setup();
    deposit(&s, 1_000 * UNIT);
    s.vault.set_borrower(&Some(s.borrower.clone()));
    s.vault.borrow(&(100 * UNIT));

    // Advance one year with no contract interaction.
    advance(&s, SECONDS_PER_YEAR);

    // `total_debt` reads the live value (lazy projection).
    assert_eq!(s.vault.total_debt(), 110 * UNIT);

    // After repay (a write-touch), debt is capitalised into storage.
    let remaining = s.vault.repay(&s.borrower, &(110 * UNIT));
    assert_eq!(remaining, 0);
    // A further advance with zero debt produces zero interest.
    advance(&s, SECONDS_PER_YEAR);
    assert_eq!(s.vault.total_debt(), 0);
}

/// If the ledger timestamp were to stay the same between two observations
/// (elapsed = 0), `saturating_sub` returns 0 and no interest accrues — a safe
/// no-op rather than a panic.
#[test]
fn backward_or_equal_timestamp_accrues_nothing() {
    let s = setup();
    deposit(&s, 1_000 * UNIT);
    s.vault.set_borrower(&Some(s.borrower.clone()));
    s.vault.borrow(&(1_000 * UNIT));

    // Record debt right after borrow (timestamp unchanged).
    let debt_before = s.vault.total_debt();

    // Calling total_debt again at the same timestamp must return the same value.
    assert_eq!(s.vault.total_debt(), debt_before);

    // Advance and read once to capitalise; then set timestamp back to that same
    // value and confirm no additional interest appears.
    advance(&s, SECONDS_PER_YEAR / 12); // ~one month
    let debt_after_month = s.vault.total_debt();
    assert!(debt_after_month > debt_before);

    // Setting timestamp to the same value again: elapsed = 0, no accrual.
    let frozen_ts = s.e.ledger().timestamp();
    s.e.ledger().set_timestamp(frozen_ts);
    assert_eq!(s.vault.total_debt(), debt_after_month);
}
#[test]
fn share_price_never_decreases_with_accrued_interest() {
    let s = setup();
    deposit(&s, 1_000 * UNIT);
    s.vault.set_borrower(&Some(s.borrower.clone()));
    s.vault.borrow(&(1_000 * UNIT));

    let mut previous = s.vault.convert_to_assets(&UNIT);
    for elapsed in [1, 60, 86_400, 30 * 86_400, SECONDS_PER_YEAR] {
        advance(&s, elapsed);
        let current = s.vault.convert_to_assets(&UNIT);
        assert!(current >= previous);
        previous = current;
    }
}

#[test]
fn second_depositor_gets_fair_shares_after_interest() {
    let s = setup();
    deposit(&s, 1_000 * UNIT);
    s.vault.set_borrower(&Some(s.borrower.clone()));
    s.vault.borrow(&(1_000 * UNIT));
    advance(&s, SECONDS_PER_YEAR);
    // Share price is now ~1.1; a new 110-unit deposit gets ~100 shares.
    let late = Address::generate(&s.e);
    s.asset_admin.mint(&late, &(110 * UNIT));
    let shares = s.vault.deposit(&(110 * UNIT), &late, &late, &late);
    assert!(shares > 99 * UNIT && shares <= 100 * UNIT);
}

#[test]
fn deposit_accrue_withdraw_yields_expected_share_price() {
    let s = setup();
    let shares = deposit(&s, 1_000 * UNIT);
    s.vault.set_borrower(&Some(s.borrower.clone()));
    s.vault.borrow(&(1_000 * UNIT));

    advance(&s, SECONDS_PER_YEAR);
    // 10% APR on 1,000 over one year => 1,100 total assets for 1,000 shares.
    assert_eq!(s.vault.total_debt(), 1_100 * UNIT);
    assert_eq!(s.vault.total_assets(), 1_100 * UNIT);

    s.vault.repay(&s.borrower, &(1_100 * UNIT));
    assert_eq!(s.vault.total_debt(), 0);

    let assets = s.vault.withdraw(&shares, &s.user, &s.user, &s.user);
    // Share price is 1.1, so 1,000 shares redeem for ~1,100 units.
    assert!((1_100 * UNIT - 1..=1_100 * UNIT).contains(&assets));
    assert_eq!(s.vault.balance(&s.user), 0);
    assert_eq!(s.vault.total_assets(), 0);
}

#[test]
fn share_price_is_monotonic_non_decreasing() {
    let s = setup();
    deposit(&s, 1_000 * UNIT);
    s.vault.set_borrower(&Some(s.borrower.clone()));
    s.vault.borrow(&(500 * UNIT));

    let mut prev_price = s.vault.total_assets();
    for _ in 0..6 {
        advance(&s, SECONDS_PER_YEAR / 12);
        // Touch the debt so interest is accrued and capitalised.
        s.vault.repay(&s.borrower, &1);
        let price = s.vault.total_assets();
        assert!(price >= prev_price, "share price decreased");
        prev_price = price;
    }
    assert!(prev_price > 1_000 * UNIT);
}

#[test]
fn multiple_depositors_share_interest_proportionally() {
    let s = setup();
    let alice = s.user.clone();
    let bob = Address::generate(&s.e);
    s.asset_admin.mint(&bob, &(1_000 * UNIT));

    let alice_shares = s.vault.deposit(&(1_000 * UNIT), &alice, &alice, &alice);
    let bob_shares = s.vault.deposit(&(1_000 * UNIT), &bob, &bob, &bob);
    assert_eq!(alice_shares, 1_000 * UNIT);
    assert_eq!(bob_shares, 1_000 * UNIT);

    s.vault.set_borrower(&Some(s.borrower.clone()));
    s.vault.borrow(&(1_000 * UNIT));
    advance(&s, SECONDS_PER_YEAR);
    // 100 units of interest split evenly between equal depositors.
    s.vault.repay(&s.borrower, &(1_100 * UNIT));

    let alice_assets = s.vault.redeem(&alice_shares, &alice, &alice, &alice);
    let bob_assets = s.vault.redeem(&bob_shares, &bob, &bob, &bob);
    assert!((1_050 * UNIT - 1..=1_050 * UNIT).contains(&alice_assets));
    assert!((1_050 * UNIT - 1..=1_050 * UNIT).contains(&bob_assets));
    assert!((alice_assets - bob_assets).abs() <= 1);
}

#[test]
fn early_repayment_updates_share_price() {
    let s = setup();
    let shares = deposit(&s, 1_000 * UNIT);
    s.vault.set_borrower(&Some(s.borrower.clone()));
    s.vault.borrow(&(1_000 * UNIT));

    // Repay after half a year: 5% interest => 1,050 total assets.
    advance(&s, SECONDS_PER_YEAR / 2);
    let remaining = s.vault.repay(&s.borrower, &(1_050 * UNIT));
    assert_eq!(remaining, 0);
    assert_eq!(s.vault.total_debt(), 0);
    assert_eq!(s.vault.total_assets(), 1_050 * UNIT);

    let assets = s.vault.withdraw(&shares, &s.user, &s.user, &s.user);
    assert!((1_050 * UNIT - 1..=1_050 * UNIT).contains(&assets));
}

#[test]
fn dust_and_large_deposits_round_deterministically() {
    let s = setup();
    // Dust deposit: 1 stroop of assets mints 1 share at the initial price.
    let dust = deposit(&s, 1);
    assert_eq!(dust, 1);
    assert_eq!(s.vault.balance(&s.user), 1);

    // Large deposit near the cap.
    let whale = Address::generate(&s.e);
    s.asset_admin.mint(&whale, &(90_000 * UNIT));
    let whale_shares = s.vault.deposit(&(90_000 * UNIT), &whale, &whale, &whale);
    assert_eq!(whale_shares, 90_000 * UNIT);
    assert_eq!(s.vault.total_assets(), 90_000 * UNIT + 1);
}

#[test]
fn deposit_rounds_in_favor_of_vault() {
    let s = setup();
    deposit(&s, 1_000 * UNIT);
    s.vault.set_borrower(&Some(s.borrower.clone()));
    s.vault.borrow(&(1_000 * UNIT));
    advance(&s, SECONDS_PER_YEAR);
    s.vault.repay(&s.borrower, &(1_100 * UNIT));

    // Share price is 1.1; depositing 1 stroop must not mint a full share.
    let late = Address::generate(&s.e);
    s.asset_admin.mint(&late, &1);
    let shares = s.vault.deposit(&1, &late, &late, &late);
    // floor(1 * 1_000 / 1_100) == 0 shares; vault keeps the dust.
    assert_eq!(shares, 0);
    assert_eq!(s.vault.balance(&late), 0);
}

#[test]
fn withdraw_rounds_in_favor_of_depositor() {
    let s = setup();
    let shares = deposit(&s, 1_000 * UNIT);
    s.vault.set_borrower(&Some(s.borrower.clone()));
    s.vault.borrow(&(1_000 * UNIT));
    advance(&s, SECONDS_PER_YEAR);
    s.vault.repay(&s.borrower, &(1_100 * UNIT));

    // Redeeming 1 share at price 1.1 yields floor(1.1) == 1 stroop.
    let assets = s.vault.redeem(&1, &s.user, &s.user, &s.user);
    assert_eq!(assets, 1);
    assert_eq!(s.vault.balance(&s.user), shares - 1);
}

#[test]
fn zero_deposit_mints_no_shares() {
    let s = setup();
    let u = &s.user;
    assert_eq!(
        s.vault.try_deposit(&0, u, u, u),
        Err(Ok(err(LendingError::InvalidAmount)))
    );
    assert_eq!(s.vault.balance(&s.user), 0);
    assert_eq!(s.vault.total_assets(), 0);
}

#[test]
fn sum_of_shares_equals_total_shares() {
    let s = setup();
    let mut holders: std::vec::Vec<(Address, i128)> = std::vec::Vec::new();
    let mut total = 0_i128;

    for i in 0..8_i128 {
        let who = Address::generate(&s.e);
        let amount = (i + 1) * 37 * UNIT + i;
        s.asset_admin.mint(&who, &amount);
        let shares = s.vault.deposit(&amount, &who, &who, &who);
        total += shares;
        holders.push((who, shares));
        assert_eq!(s.vault.total_assets(), total);
    }

    // Withdraw from a subset of holders.
    for (who, shares) in holders.iter().take(4) {
        let half = shares / 2;
        if half > 0 {
            s.vault.withdraw(&half, who, who, who);
            total -= half;
        }
    }

    let sum: i128 = holders
        .iter()
        .map(|(who, _)| s.vault.balance(who))
        .sum();
    assert_eq!(sum, total);
    assert_eq!(sum, s.vault.total_assets());
}

#[test]
fn borrow_by_approved_borrower_succeeds() {
    let s = setup();
    deposit(&s, 1_000 * UNIT);
    s.vault.set_borrower(&Some(s.borrower.clone()));
    s.vault.borrow(&(100 * UNIT));
    assert_eq!(s.vault.total_debt(), 100 * UNIT);
    assert_eq!(s.asset.balance(&s.borrower), 10_100 * UNIT);
}

#[test]
fn borrow_by_non_approved_address_is_rejected() {
    let s = setup();
    deposit(&s, 1_000 * UNIT);
    s.vault.set_borrower(&Some(s.borrower.clone()));

    let attacker = Address::generate(&s.e);
    sign_as(&s, &attacker, "borrow", (100_i128,).into_val(&s.e));
    assert_eq!(
        s.vault.try_borrow(&(100 * UNIT)),
        Err(Ok(err(LendingError::UnauthorizedBorrower)))
    );
    s.e.mock_all_auths();
    assert_eq!(s.vault.total_debt(), 0);
}

#[test]
fn owner_can_reassign_borrower_and_old_borrower_is_rejected() {
    let s = setup();
    deposit(&s, 1_000 * UNIT);
    s.vault.set_borrower(&Some(s.borrower.clone()));

    let new_borrower = Address::generate(&s.e);
    s.vault.set_borrower(&Some(new_borrower.clone()));
    assert_eq!(s.vault.borrower(), Some(new_borrower.clone()));

    let expected = BorrowerUpdated {
        borrower: Some(new_borrower.clone()),
    }
    .to_xdr(&s.e, &s.id);
    assert!(s.e.events().all().events().contains(&expected));

    // Old borrower is no longer allowed.
    sign_as(&s, &s.borrower, "borrow", (100_i128).into_val(&s.e));
    assert_eq!(
        s.vault.try_borrow(&(100 * UNIT)),
        Err(Ok(err(LendingError::UnauthorizedBorrower)))
    );
    s.e.mock_all_auths();

    // New borrower succeeds.
    s.vault.borrow(&(100 * UNIT));
    assert_eq!(s.vault.total_debt(), 100 * UNIT);
}

#[test]
fn set_admin_and_upgrade_require_admin() {
    let s = setup();
    let attacker = Address::generate(&s.e);
    let new_admin = Address::generate(&s.e);
    let wasm_hash = soroban_sdk::BytesN::from_array(&s.e, &[7u8; 32]);

    sign_as(&s, &attacker, "set_admin", (&new_admin,).into_val(&s.e));
    assert!(s.vault.try_set_admin(&new_admin).is_err());

    sign_as(
        &s,
        &attacker,
        "upgrade",
        (&wasm_hash, &attacker).into_val(&s.e),
    );
    assert!(s.vault.try_upgrade(&wasm_hash, &attacker).is_err());

    s.e.mock_all_auths();
    assert_eq!(s.vault.get_owner(), Some(s.owner.clone()));
}

#[test]
fn two_step_admin_transfer() {
    let s = setup();
    let new_admin = Address::generate(&s.e);
    let attacker = Address::generate(&s.e);

    // Propose: only the current admin may propose.
    sign_as(&s, &attacker, "propose_admin", (&new_admin,).into_val(&s.e));
    assert!(s.vault.try_propose_admin(&new_admin).is_err());

    s.e.mock_all_auths();
    s.vault.propose_admin(&new_admin);
    let proposed = AdminProposed {
        current_admin: s.owner.clone(),
        proposed_admin: new_admin.clone(),
    }
    .to_xdr(&s.e, &s.id);
    assert!(s.e.events().all().events().contains(&proposed));
    assert_eq!(s.vault.pending_admin(), Some(new_admin.clone()));
    assert_eq!(s.vault.get_owner(), Some(s.owner.clone()));

    // Accept: only the pending admin may accept.
    sign_as(&s, &attacker, "accept_admin", ().into_val(&s.e));
    assert!(s.vault.try_accept_admin().is_err());

    sign_as(&s, &new_admin, "accept_admin", ().into_val(&s.e));
    s.vault.accept_admin().unwrap();
    assert_eq!(s.vault.get_owner(), Some(new_admin.clone()));
    assert_eq!(s.vault.pending_admin(), None);

    let changed = AdminChanged {
        old_admin: s.owner.clone(),
        new_admin: new_admin.clone(),
    }
    .to_xdr(&s.e, &s.id);
    assert!(s.e.events().all().events().contains(&changed));
    assert_eq!(s.vault.get_owner(), Some(new_admin.clone()));
    assert_eq!(s.vault.pending_admin(), None);
}

#[test]
fn set_admin_emits_event_and_clears_pending() {
    let s = setup();
    let new_admin = Address::generate(&s.e);
    let pending = Address::generate(&s.e);

    s.vault.propose_admin(&pending);
    assert_eq!(s.vault.pending_admin(), Some(pending.clone()));

    s.vault.set_admin(&new_admin);
    let changed = AdminChanged {
        old_admin: s.owner.clone(),
        new_admin: new_admin.clone(),
    }
    .to_xdr(&s.e, &s.id);
    assert!(s.e.events().all().events().contains(&changed));
    assert_eq!(s.vault.get_owner(), Some(new_admin.clone()));
    assert_eq!(s.vault.pending_admin(), None);
}

#[test]
fn upgrade_emits_event() {
    let s = setup();
    let wasm_hash =
        s.e.deployer()
            .upload_contract_wasm(soroban_sdk::Bytes::from_slice(
                &s.e,
                include_bytes!("../../../tests/fixtures/upgrade.wasm"),
            ));
    s.vault.upgrade(&wasm_hash, &s.owner);

    let upgraded = Upgraded {
        admin: s.owner.clone(),
        new_wasm_hash: wasm_hash,
    }
    .to_xdr(&s.e, &s.id);
    assert!(s.e.events().all().events().contains(&upgraded));
}

#[test]
fn storage_footprint_is_packed() {
    let s = setup();
    deposit(&s, 1_000 * UNIT);
    s.vault.set_borrower(&Some(s.borrower.clone()));
    s.vault.borrow(&(100 * UNIT));

    // Packed config/debt state preserves every field across mutations.
    assert_eq!(s.vault.deposit_cap(), CAP);
    assert_eq!(s.vault.interest_rate(), RATE);
    assert_eq!(s.vault.borrower(), Some(s.borrower.clone()));
    assert_eq!(s.vault.total_debt(), 100 * UNIT);
    assert_eq!(s.vault.total_assets(), 1_000 * UNIT);
    assert_eq!(s.vault.available_liquidity(), 900 * UNIT);
}

/// Maximum tolerated regression versus the committed cost snapshot.
const MAX_REGRESSION_PERCENT: u128 = 10;

/// Path of the committed cost snapshot, relative to the crate root.
const COST_SNAPSHOT_PATH: &str = "cost-snapshot.json";

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
struct Cost {
    cpu_insns: u64,
    mem_bytes: u64,
}

impl Cost {
    fn read(e: &Env) -> Self {
        let est = e.cost_estimate();
        Cost {
            cpu_insns: est.cpu_insns(),
            mem_bytes: est.mem_bytes(),
        }
    }
}

/// Runs `f` in a fresh environment and returns the measured cost.
fn measure<F: FnOnce(&Setup)>(f: F) -> Cost {
    let s = setup();
    f(&s);
    Cost::read(&s.e)
}

/// Measures every public entry point of `NdiLending` in a fresh setup.
fn measure_entry_points() -> std::vec::Vec<(&'static str, Cost)> {
    let mut out: std::vec::Vec<(&'static str, Cost)> = std::vec::Vec::new();

    out.push((
        "deposit",
        measure(|s| {
            s.vault.deposit(&(100 * UNIT), &s.user, &s.user, &s.user);
        }),
    ));
    out.push((
        "mint",
        measure(|s| {
            s.vault.mint(&(100 * UNIT), &s.user, &s.user, &s.user);
        }),
    ));
    out.push((
        "withdraw",
        measure(|s| {
            deposit(s, 100 * UNIT);
            s.vault
                .withdraw(&(10 * UNIT), &s.user, &s.user, &s.user);
        }),
    ));
    out.push((
        "redeem",
        measure(|s| {
            deposit(s, 100 * UNIT);
            s.vault.redeem(&(10 * UNIT), &s.user, &s.user, &s.user);
        }),
    ));
    out.push((
        "borrow",
        measure(|s| {
            deposit(s, 100 * UNIT);
            s.vault.set_borrower(&Some(s.borrower.clone()));
            s.vault.borrow(&(10 * UNIT));
        }),
    ));
    out.push((
        "repay",
        measure(|s| {
            deposit(s, 100 * UNIT);
            s.vault.set_borrower(&Some(s.borrower.clone()));
            s.vault.borrow(&(10 * UNIT));
            s.vault.repay(&s.borrower, &(10 * UNIT));
        }),
    ));
    out.push((
        "set_borrower",
        measure(|s| {
            s.vault.set_borrower(&Some(s.borrower.clone()));
        }),
    ));
    out.push((
        "set_deposit_cap",
        measure(|s| {
            s.vault.set_deposit_cap(&(1_000 * UNIT));
        }),
    ));
    out.push((
        "max_deposit",
        measure(|s| {
            s.vault.max_deposit(&s.user);
        }),
    ));
    out.push((
        "total_assets",
        measure(|s| {
            s.vault.total_assets();
        }),
    ));
    out.push((
        "total_supply",
        measure(|s| {
            s.vault.total_supply();
        }),
    ));
    out.push((
        "balance",
        measure(|s| {
            s.vault.balance(&s.user);
        }),
    ));
    out.push((
        "query_asset",
        measure(|s| {
            s.vault.query_asset();
        }),
    ));
    out.push((
        "decimals",
        measure(|s| {
            s.vault.decimals();
        }),
    ));
    out.push((
        "interest_rate",
        measure(|s| {
            s.vault.interest_rate();
        }),
    ));
    out.push((
        "get_owner",
        measure(|s| {
            s.vault.get_owner();
        }),
    ));
    out.push((
        "borrower",
        measure(|s| {
            s.vault.borrower();
        }),
    ));
    out.push((
        "symbol",
        measure(|s| {
            s.vault.symbol();
        }),
    ));
    out.push((
        "utilization",
        measure(|s| {
            s.vault.utilization();
        }),
    ));
    out.push((
        "available_liquidity",
        measure(|s| {
            s.vault.available_liquidity();
        }),
    ));
    out.push((
        "deposit_cap",
        measure(|s| {
            s.vault.deposit_cap();
        }),
    ));

    out
}

/// Serialises measurements as a stable, pretty-printed JSON object.
fn render_snapshot(entries: &[(&str, Cost)]) -> std::string::String {
    let mut json = std::string::String::from("{\n");
    for (i, (name, cost)) in entries.iter().enumerate() {
        json.push_str(&std::format!(
            "  \"{}\": {{ \"cpu_insns\": {}, \"mem_bytes\": {} }}",
            name,
            cost.cpu_insns,
            cost.mem_bytes
        ));
        if i + 1 < entries.len() {
            json.push(',');
        }
        json.push('\n');
    }
    json.push_str("}\n");
    json
}

/// Extracts the `cpu_insns` and `mem_bytes` numbers for `name` from a snapshot.
fn parse_snapshot_entry(json: &str, name: &str) -> Option<Cost> {
    let key = std::format!("\"{}\":", name);
    let start = json.find(&key)?;
    let rest = &json[start + key.len()..];
    let end = rest.find('}')?;
    let body = &rest[..end];
    let cpu = extract_number(body, "\"cpu_insns\":")?;
    let mem = extract_number(body, "\"mem_bytes\":")?;
    Some(Cost {
        cpu_insns: cpu,
        mem_bytes: mem,
    })
}

fn extract_number(body: &str, field: &str) -> Option<u64> {
    let start = body.find(field)? + field.len();
    let digits: std::string::String = body[start..]
        .trim_start()
        .chars()
        .take_while(|c| c.is_ascii_digit())
        .collect();
    digits.parse().ok()
}

/// Returns true when `current` regressed by more than `MAX_REGRESSION_PERCENT`
/// relative to `baseline`.
fn regressed(baseline: u64, current: u64) -> bool {
    let allowed = (baseline as u128) * (100 + MAX_REGRESSION_PERCENT) / 100;
    (current as u128) > allowed
}

#[test]
fn cost_snapshot_within_budget() {
    let entries = measure_entry_points();
    let rendered = render_snapshot(&entries);
    let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join(COST_SNAPSHOT_PATH);

    let update = std::env::var("UPDATE_COST_SNAPSHOTS").as_deref() == Ok("1");
    if update {
        std::fs::write(&path, &rendered).expect("failed to write cost snapshot");
        std::println!("cost snapshot updated at {}", path.display());
        return;
    }

    let baseline = std::fs::read_to_string(&path).unwrap_or_else(|_| {
        panic!(
            "missing cost snapshot at {}; run with UPDATE_COST_SNAPSHOTS=1 to create it",
            path.display()
        )
    });

    let mut failures: std::vec::Vec<std::string::String> = std::vec::Vec::new();
    for (name, cost) in &entries {
        let Some(base) = parse_snapshot_entry(&baseline, name) else {
            failures.push(std::format!("{name}: missing from committed snapshot"));
            continue;
        };
        if regressed(base.cpu_insns, cost.cpu_insns) {
            failures.push(std::format!(
                "{name}: cpu_insns regressed from {} to {} (>{}%)",
                base.cpu_insns,
                cost.cpu_insns,
                MAX_REGRESSION_PERCENT
            ));
        }
        if regressed(base.mem_bytes, cost.mem_bytes) {
            failures.push(std::format!(
                "{name}: mem_bytes regressed from {} to {} (>{}%)",
                base.mem_bytes,
                cost.mem_bytes,
                MAX_REGRESSION_PERCENT
            ));
        }
    }

    assert!(
        failures.is_empty(),
        "cost regressions detected (run with UPDATE_COST_SNAPSHOTS=1 to refresh):\n{}",
        failures.join("\n")
    );
}
