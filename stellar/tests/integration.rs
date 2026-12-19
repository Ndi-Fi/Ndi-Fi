//! Deploys NdiToken, NdiLending and NdiStaking side by side and runs the main
//! user journeys end to end:
//!
//! 1. deposit -> borrower draws and accrues interest -> repay -> withdraw with yield
//! 2. stake LP -> time passes -> claim NDI -> request unstake -> cooldown -> unstake

use ndi_lending::{interest::SECONDS_PER_YEAR, NdiLending, NdiLendingClient};
use ndi_staking::{accrued_rewards, NdiStaking, NdiStakingClient};
use ndi_token::{NdiToken, NdiTokenClient, INITIAL_SUPPLY};
use soroban_sdk::{
    testutils::{Address as _, Events as _, Ledger as _},
    token::{StellarAssetClient, TokenClient},
    Address, Env, IntoVal, String, Symbol, Val, Vec,
};

const UNIT: i128 = 10_000_000;
const COOLDOWN: u64 = 21 * 24 * 60 * 60;

struct Protocol<'a> {
    e: Env,
    owner: Address,
    usdc: TokenClient<'a>,
    usdc_admin: StellarAssetClient<'a>,
    lp: TokenClient<'a>,
    lp_admin: StellarAssetClient<'a>,
    ndi: NdiTokenClient<'a>,
    lending: NdiLendingClient<'a>,
    staking: NdiStakingClient<'a>,
}

fn deploy<'a>() -> Protocol<'a> {
    let e = Env::default();
    e.mock_all_auths();
    e.ledger().set_timestamp(1_700_000_000);
    let owner = Address::generate(&e);

    // Stand-ins for USDC (via the Stellar Asset Contract) and a Soroswap LP token.
    let usdc_sac = e.register_stellar_asset_contract_v2(owner.clone());
    let lp_sac = e.register_stellar_asset_contract_v2(owner.clone());

    let ndi_id = e.register(NdiToken, (owner.clone(),));
    let lending_id = e.register(
        NdiLending,
        (
            owner.clone(),
            usdc_sac.address(),
            String::from_str(&e, "Ndi USDC Vault"),
            String::from_str(&e, "nUSDC"),
            1_000_000 * UNIT,
            500_000_i128, // 5% APR
        ),
    );
    let staking_id = e.register(
        NdiStaking,
        (
            owner.clone(),
            lp_sac.address(),
            ndi_id.clone(),
            2_000_000_i128, // 20% APR in NDI
            UNIT,
            1_000_000 * UNIT,
            COOLDOWN,
        ),
    );

    Protocol {
        usdc: TokenClient::new(&e, &usdc_sac.address()),
        usdc_admin: StellarAssetClient::new(&e, &usdc_sac.address()),
        lp: TokenClient::new(&e, &lp_sac.address()),
        lp_admin: StellarAssetClient::new(&e, &lp_sac.address()),
        ndi: NdiTokenClient::new(&e, &ndi_id),
        lending: NdiLendingClient::new(&e, &lending_id),
        staking: NdiStakingClient::new(&e, &staking_id),
        e,
        owner,
    }
}

fn advance(e: &Env, seconds: u64) {
    let now = e.ledger().timestamp();
    e.ledger().set_timestamp(now + seconds);
}

#[test]
fn deposit_accrue_withdraw() {
    let p = deploy();
    let alice = Address::generate(&p.e);
    let desk = Address::generate(&p.e);
    p.usdc_admin.mint(&alice, &(10_000 * UNIT));
    p.usdc_admin.mint(&desk, &(1_000 * UNIT));

    let shares = p.lending.deposit(&(10_000 * UNIT), &alice, &alice, &alice);
    assert_eq!(shares, 10_000 * UNIT);

    p.lending.set_borrower(&Some(desk.clone()));
    p.lending.borrow(&(4_000 * UNIT));
    assert_eq!(p.usdc.balance(&desk), 5_000 * UNIT);

    advance(&p.e, SECONDS_PER_YEAR);
    // 5% on 4,000 for a year.
    assert_eq!(p.lending.total_debt(), 4_200 * UNIT);
    p.lending.repay(&desk, &(4_200 * UNIT));
    assert_eq!(p.lending.total_debt(), 0);

    let assets = p.lending.redeem(&shares, &alice, &alice, &alice);
    assert!((10_200 * UNIT - 1..=10_200 * UNIT).contains(&assets));
    assert_eq!(p.usdc.balance(&alice), assets);
    assert_eq!(p.lending.total_supply(), 0);
}

#[test]
fn stake_claim_unstake_with_ndi_rewards() {
    let p = deploy();
    let bob = Address::generate(&p.e);
    p.lp_admin.mint(&bob, &(1_000 * UNIT));

    // The owner seeds the NDI reward pool from the initial supply.
    p.staking.fund_rewards(&p.owner, &(100_000 * UNIT));
    assert_eq!(p.ndi.balance(&p.owner), INITIAL_SUPPLY - 100_000 * UNIT);

    p.staking.stake(&bob, &(1_000 * UNIT));
    advance(&p.e, SECONDS_PER_YEAR / 2);

    let claimed = p.staking.claim(&bob);
    assert_eq!(claimed, 100 * UNIT); // 20% APR for half a year on 1,000
    assert_eq!(p.ndi.balance(&bob), 100 * UNIT);

    p.staking.request_unstake(&bob);
    advance(&p.e, COOLDOWN);
    let (amount, reward) = p.staking.unstake(&bob);

    let total_earned = accrued_rewards(1_000 * UNIT, 2_000_000, SECONDS_PER_YEAR / 2 + COOLDOWN)
        .expect("no overflow");
    assert_eq!(amount, 1_000 * UNIT);
    assert_eq!(reward, total_earned - claimed);
    assert_eq!(p.lp.balance(&bob), 1_000 * UNIT);
    assert_eq!(p.ndi.balance(&bob), total_earned);
    assert_eq!(p.staking.total_staked(), 0);
}

#[test]
fn ndi_pause_blocks_staking_rewards() {
    let p = deploy();
    let bob = Address::generate(&p.e);
    p.lp_admin.mint(&bob, &(1_000 * UNIT));
    p.staking.fund_rewards(&p.owner, &(1_000 * UNIT));
    p.staking.stake(&bob, &(1_000 * UNIT));
    advance(&p.e, SECONDS_PER_YEAR);

    // Pausing NDI freezes transfers, so reward payouts fail...
    p.ndi.pause(&p.owner);
    assert!(p.staking.try_claim(&bob).is_err());
    // ...but emergency withdraw only moves LP tokens and still works.
    assert_eq!(p.staking.emergency_withdraw(&bob), 1_000 * UNIT);
    assert_eq!(p.lp.balance(&bob), 1_000 * UNIT);
}

/// Returns true if the most recent events emitted by `contract` include one
/// whose topics start with `topic0` (and optionally `topic1`).
fn has_event(e: &Env, contract: &Address, topic0: &Symbol, topic1: Option<&Symbol>) -> bool {
    let events = e.events().all();
    for i in 0..events.len() {
        let (addr, topics, _data) = events.get(i).unwrap();
        if &addr != contract {
            continue;
        }
        let t0: Val = topics.get(0).unwrap();
        let expected0: Val = topic0.clone().into_val(e);
        if t0.get_payload() != expected0.get_payload() {
            continue;
        }
        match topic1 {
            None => return true,
            Some(t1) => {
                if topics.len() < 2 {
                    continue;
                }
                let actual1: Val = topics.get(1).unwrap();
                let expected1: Val = t1.clone().into_val(e);
                if actual1.get_payload() == expected1.get_payload() {
                    return true;
                }
            }
        }
    }
    false
}

#[test]
fn two_step_admin_transfer_and_upgrade_across_contracts() {
    let p = deploy();
    let new_admin = Address::generate(&p.e);
    let stranger = Address::generate(&p.e);

    // --- NdiToken: propose + accept, unauthorized rejection, events ---
    p.ndi.propose_admin(&p.owner, &new_admin);
    assert!(has_event(
        &p.e,
        &p.ndi.address,
        &Symbol::new(&p.e, "admin_proposed"),
        None
    ));
    // A stranger cannot accept the pending transfer.
    assert!(p.ndi.try_accept_admin(&stranger).is_err());
    p.ndi.accept_admin(&new_admin);
    assert!(has_event(
        &p.e,
        &p.ndi.address,
        &Symbol::new(&p.e, "admin_changed"),
        None
    ));
    // Old admin can no longer propose.
    assert!(p.ndi.try_propose_admin(&p.owner, &stranger).is_err());

    // --- NdiLending: propose + accept, unauthorized rejection, events ---
    p.lending.propose_admin(&p.owner, &new_admin);
    assert!(has_event(
        &p.e,
        &p.lending.address,
        &Symbol::new(&p.e, "admin_proposed"),
        None
    ));
    assert!(p.lending.try_accept_admin(&stranger).is_err());
    p.lending.accept_admin(&new_admin);
    assert!(has_event(
        &p.e,
        &p.lending.address,
        &Symbol::new(&p.e, "admin_changed"),
        None
    ));
    assert!(p.lending.try_propose_admin(&p.owner, &stranger).is_err());

    // --- NdiStaking: propose + accept, unauthorized rejection, events ---
    p.staking.propose_admin(&p.owner, &new_admin);
    assert!(has_event(
        &p.e,
        &p.staking.address,
        &Symbol::new(&p.e, "admin_proposed"),
        None
    ));
    assert!(p.staking.try_accept_admin(&stranger).is_err());
    p.staking.accept_admin(&new_admin);
    assert!(has_event(
        &p.e,
        &p.staking.address,
        &Symbol::new(&p.e, "admin_changed"),
        None
    ));
    assert!(p.staking.try_propose_admin(&p.owner, &stranger).is_err());

    // --- Upgrade: restricted to admin and emits an event ---
    let new_wasm_hash = [7u8; 32];
    // A non-admin cannot upgrade.
    assert!(p.lending.try_upgrade(&stranger, &new_wasm_hash).is_err());
    // The current admin can upgrade and an event is emitted.
    p.lending.upgrade(&new_admin, &new_wasm_hash);
    assert!(has_event(
        &p.e,
        &p.lending.address,
        &Symbol::new(&p.e, "upgraded"),
        None
    ));
}

/// Bounded adversarial loop asserting share/asset accounting parity for the
/// lending vault: total assets must always cover the sum of redeemable shares
/// and no account may ever hold a negative share balance.
#[test]
fn lending_share_asset_parity_invariant_loop() {
    let p = deploy();
    let alice = Address::generate(&p.e);
    let bob = Address::generate(&p.e);
    let desk = Address::generate(&p.e);

    p.usdc_admin.mint(&alice, &(50_000 * UNIT));
    p.usdc_admin.mint(&bob, &(50_000 * UNIT));
    p.usdc_admin.mint(&desk, &(20_000 * UNIT));
    p.lending.set_borrower(&Some(desk.clone()));

    let mut alice_shares: i128 = 0;
    let mut bob_shares: i128 = 0;

    // Deterministic pseudo-random sequence, bounded to keep the test fast.
    let mut seed: u64 = 0x9E37_79B9_7F4A_7C15;
    let mut next = || {
        seed ^= seed << 13;
        seed ^= seed >> 7;
        seed ^= seed << 17;
        seed
    };

    for _ in 0..64 {
        let op = next() % 4;
        match op {
            0 => {
                // Deposit from a random user.
                let amount = ((next() % 5_000) + 1) as i128 * UNIT;
                if next() % 2 == 0 {
                    let shares = p.lending.deposit(&amount, &alice, &alice, &alice);
                    alice_shares += shares;
                } else {
                    let shares = p.lending.deposit(&amount, &bob, &bob, &bob);
                    bob_shares += shares;
                }
            }
            1 => {
                // Borrower draws against the vault.
                let amount = ((next() % 2_000) + 1) as i128 * UNIT;
                let _ = p.lending.try_borrow(&amount);
            }
            2 => {
                // Borrower repays part of the debt.
                let debt = p.lending.total_debt();
                if debt > 0 {
                    let amount = (debt / 2).max(UNIT);
                    let _ = p.lending.try_repay(&desk, &amount);
                }
            }
            _ => {
                // A random user redeems part of their shares.
                let redeem_alice = next() % 2 == 0;
                let (shares, user) = if redeem_alice {
                    (alice_shares, &alice)
                } else {
                    (bob_shares, &bob)
                };
                if shares > 0 {
                    let to_redeem = (shares / 2).max(1);
                    let assets = p.lending.redeem(&to_redeem, user, user, user);
                    assert!(assets >= 0);
                    if redeem_alice {
                        alice_shares -= to_redeem;
                    } else {
                        bob_shares -= to_redeem;
                    }
                }
            }
        }

        // Invariant 1: shares are non-negative.
        assert!(alice_shares >= 0);
        assert!(bob_shares >= 0);
        assert!(p.lending.total_supply() >= 0);

        // Invariant 2: total assets cover the sum of redeemable shares.
        let total_assets = p.lending.total_assets();
        let sum_redeemable = alice_shares + bob_shares;
        assert!(
            total_assets >= sum_redeemable,
            "total_assets {} < sum_redeemable {}",
            total_assets,
            sum_redeemable
        );

        // Advance time so interest accrues between operations.
        advance(&p.e, 3_600);
    }

    // Final sanity: the vault's accounting still balances.
    assert!(p.lending.total_assets() >= alice_shares + bob_shares);
}

// ── Issue #83: multi-depositor and multi-staker scenarios ────────────────────

/// Two independent depositors deposit different amounts, the borrower draws and
/// repays, and each depositor then withdraws their proportional share of the
/// accrued yield.
#[test]
fn multi_depositor_deposit_borrow_repay_withdraw() {
    let p = deploy();
    let alice = Address::generate(&p.e);
    let bob = Address::generate(&p.e);
    let desk = Address::generate(&p.e);

    p.usdc_admin.mint(&alice, &(6_000 * UNIT));
    p.usdc_admin.mint(&bob, &(4_000 * UNIT));
    p.usdc_admin.mint(&desk, &(5_000 * UNIT));

    // Alice and Bob deposit concurrently.
    let alice_shares = p.lending.deposit(&(6_000 * UNIT), &alice, &alice, &alice);
    let bob_shares = p.lending.deposit(&(4_000 * UNIT), &bob, &bob, &bob);
    assert_eq!(p.lending.total_supply(), alice_shares + bob_shares);
    assert_eq!(p.lending.total_assets(), 10_000 * UNIT);

    // Desk (borrower) draws 5,000 USDC.
    p.lending.set_borrower(&Some(desk.clone()));
    p.lending.borrow(&(5_000 * UNIT));
    assert_eq!(p.usdc.balance(&desk), 10_000 * UNIT);

    // 5% APR for one year on 5,000 USDC = 250 USDC of interest.
    advance(&p.e, SECONDS_PER_YEAR);
    assert_eq!(p.lending.total_debt(), 5_250 * UNIT);
    p.lending.repay(&desk, &(5_250 * UNIT));
    assert_eq!(p.lending.total_debt(), 0);

    // Total assets are now 10,250 USDC. Alice holds 60 % of shares, Bob 40 %.
    let total_assets_after = p.lending.total_assets();
    assert!((10_250 * UNIT - 1..=10_250 * UNIT).contains(&total_assets_after));

    let alice_assets = p.lending.redeem(&alice_shares, &alice, &alice, &alice);
    let bob_assets = p.lending.redeem(&bob_shares, &bob, &bob, &bob);

    // Each depositor receives their proportional share of interest (tolerance: 1 stroop).
    let expected_alice = 10_250 * UNIT * 6 / 10;
    let expected_bob = 10_250 * UNIT * 4 / 10;
    assert!((expected_alice - 2..=expected_alice + 2).contains(&alice_assets));
    assert!((expected_bob - 2..=expected_bob + 2).contains(&bob_assets));
    assert_eq!(p.lending.total_supply(), 0);
}

/// Two stakers stake different amounts, time advances, each claims rewards
/// independently, and then both unstake after the cooldown period.
#[test]
fn multi_staker_concurrent_stake_claim_unstake() {
    let p = deploy();
    let alice = Address::generate(&p.e);
    let bob = Address::generate(&p.e);

    p.lp_admin.mint(&alice, &(2_000 * UNIT));
    p.lp_admin.mint(&bob, &(3_000 * UNIT));

    // Seed the reward pool from the NDI initial supply.
    p.staking.fund_rewards(&p.owner, &(500_000 * UNIT));

    // Both stake at the same ledger timestamp.
    p.staking.stake(&alice, &(2_000 * UNIT));
    p.staking.stake(&bob, &(3_000 * UNIT));
    assert_eq!(p.staking.total_staked(), 5_000 * UNIT);

    // Advance six months; both have been staking the full period.
    advance(&p.e, SECONDS_PER_YEAR / 2);

    // Claims are proportional: 20% APR for 0.5 yr on 2,000 and 3,000 respectively.
    let claimed_alice = p.staking.claim(&alice);
    let claimed_bob = p.staking.claim(&bob);
    assert_eq!(claimed_alice, 200 * UNIT); // 20% * 0.5 * 2,000
    assert_eq!(claimed_bob, 300 * UNIT); // 20% * 0.5 * 3,000

    // Both request unstake and wait out the cooldown.
    p.staking.request_unstake(&alice);
    p.staking.request_unstake(&bob);
    advance(&p.e, COOLDOWN);

    let (a_amount, a_reward) = p.staking.unstake(&alice);
    let (b_amount, b_reward) = p.staking.unstake(&bob);

    assert_eq!(a_amount, 2_000 * UNIT);
    assert_eq!(b_amount, 3_000 * UNIT);

    // Each gets residual rewards for the cooldown period after the claim.
    let total_a = accrued_rewards(2_000 * UNIT, 2_000_000, SECONDS_PER_YEAR / 2 + COOLDOWN)
        .expect("no overflow");
    let total_b = accrued_rewards(3_000 * UNIT, 2_000_000, SECONDS_PER_YEAR / 2 + COOLDOWN)
        .expect("no overflow");
    assert_eq!(a_reward, total_a - claimed_alice);
    assert_eq!(b_reward, total_b - claimed_bob);

    assert_eq!(p.staking.total_staked(), 0);
    assert_eq!(p.lp.balance(&alice), 2_000 * UNIT);
    assert_eq!(p.lp.balance(&bob), 3_000 * UNIT);
}

// ── Issue #83: borrow/repay/withdraw integration flow ───────────────────────

/// Full end-to-end flow: depositor supplies liquidity, borrower draws and repays
/// with accrued interest, and the depositor redeems their shares getting the yield.
#[test]
fn borrow_repay_withdraw_integration() {
    let p = deploy();
    let lender = Address::generate(&p.e);
    let borrower = Address::generate(&p.e);

    p.usdc_admin.mint(&lender, &(20_000 * UNIT));
    p.usdc_admin.mint(&borrower, &(5_000 * UNIT));

    // Lender deposits 20,000 USDC.
    let shares = p.lending.deposit(&(20_000 * UNIT), &lender, &lender, &lender);
    assert_eq!(p.lending.total_assets(), 20_000 * UNIT);

    // Borrower draws 10,000 USDC; they already hold 5,000 so they reach 15,000.
    p.lending.set_borrower(&Some(borrower.clone()));
    p.lending.borrow(&(10_000 * UNIT));
    assert_eq!(p.usdc.balance(&borrower), 15_000 * UNIT);

    // 5% APR for 2 years on 10,000 USDC = 1,000 USDC interest.
    advance(&p.e, SECONDS_PER_YEAR * 2);
    let debt = p.lending.total_debt();
    assert_eq!(debt, 11_000 * UNIT);
    p.lending.repay(&borrower, &debt);
    assert_eq!(p.lending.total_debt(), 0);

    // Lender redeems all shares; vault has 20,000 principal + 1,000 interest.
    let assets = p.lending.redeem(&shares, &lender, &lender, &lender);
    assert!((21_000 * UNIT - 1..=21_000 * UNIT).contains(&assets));
    assert_eq!(p.lending.total_supply(), 0);
}

// ── Issue #83: cooldown-unstake and emergency-withdraw scenario ──────────────

/// Verifies that a staker can go through the full cooldown-unstake path:
/// stake → wait → request → wait for cooldown → unstake.
#[test]
fn cooldown_unstake_full_path() {
    let p = deploy();
    let carol = Address::generate(&p.e);
    p.lp_admin.mint(&carol, &(500 * UNIT));
    p.staking.fund_rewards(&p.owner, &(10_000 * UNIT));

    p.staking.stake(&carol, &(500 * UNIT));
    assert_eq!(p.staking.total_staked(), 500 * UNIT);

    // 90 days pass and Carol requests unstake before claiming rewards.
    let stake_duration: u64 = 90 * 24 * 3_600;
    advance(&p.e, stake_duration);
    p.staking.request_unstake(&carol);

    // Trying to unstake before the cooldown expires must fail.
    assert!(p.staking.try_unstake(&carol).is_err());

    // Wait the full cooldown; now unstake succeeds.
    advance(&p.e, COOLDOWN);
    let (returned_lp, rewards) = p.staking.unstake(&carol);

    assert_eq!(returned_lp, 500 * UNIT);
    assert!(rewards > 0, "staker must receive non-zero rewards");
    assert_eq!(p.lp.balance(&carol), 500 * UNIT);
    assert_eq!(p.staking.total_staked(), 0);
}

/// Emergency withdrawal transfers LP tokens back immediately without paying NDI
/// rewards, even when the NDI token is paused.
#[test]
fn emergency_withdraw_skips_reward_payout() {
    let p = deploy();
    let dave = Address::generate(&p.e);
    p.lp_admin.mint(&dave, &(1_000 * UNIT));
    p.staking.fund_rewards(&p.owner, &(500 * UNIT));

    p.staking.stake(&dave, &(1_000 * UNIT));
    advance(&p.e, SECONDS_PER_YEAR);

    // Pause NDI so reward transfers would fail.
    p.ndi.pause(&p.owner);
    assert!(p.staking.try_claim(&dave).is_err());

    // Emergency withdraw must still succeed: returns LP, no rewards.
    let returned_lp = p.staking.emergency_withdraw(&dave);
    assert_eq!(returned_lp, 1_000 * UNIT);
    assert_eq!(p.lp.balance(&dave), 1_000 * UNIT);
    // Dave received no NDI rewards.
    assert_eq!(p.ndi.balance(&dave), 0);
    assert_eq!(p.staking.total_staked(), 0);
}

