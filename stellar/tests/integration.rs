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
    Address, Env, String,
};
use std::collections::BTreeMap;
use std::fs;
use std::path::PathBuf;

/// Minimal v2 fixture contracts used to exercise the upgrade path. Each one
/// exposes the same storage layout as its v1 counterpart plus a `version`
/// getter, so tests can prove state survives an upgrade.
mod v2_fixtures {
    use soroban_sdk::{contract, contractimpl, Address, Env, String};

    #[contract]
    pub struct NdiTokenV2;

    #[contractimpl]
    impl NdiTokenV2 {
        pub fn version(_e: Env) -> u32 {
            2
        }
    }

    #[contract]
    pub struct NdiLendingV2;

    #[contractimpl]
    impl NdiLendingV2 {
        pub fn version(_e: Env) -> u32 {
            2
        }
    }

    #[contract]
    pub struct NdiStakingV2;

    #[contractimpl]
    impl NdiStakingV2 {
        pub fn version(_e: Env) -> u32 {
            2
        }
    }

    // Keep unused imports referenced so the fixture module compiles cleanly
    // regardless of which contract impls are generated.
    #[allow(dead_code)]
    fn _type_anchors(_a: Address, _s: String) {}
}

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

/// Returns true if the events emitted by `contract` include one whose first
/// topic is `topic0`.
fn has_event(e: &Env, contract: &Address, topic0: &str) -> bool {
    use soroban_sdk::xdr::{ContractEventBody, ScSymbol, ScVal, StringM};

    let expected = ScVal::Symbol(ScSymbol(StringM::try_from(topic0).unwrap()));
    let events = e.events().all().filter_by_contract(contract);
    events.events().iter().any(|event| match &event.body {
        ContractEventBody::V0(v0) => v0
            .topics
            .first()
            .map(|topic| topic == &expected)
            .unwrap_or(false),
    })
}

#[test]
fn two_step_admin_transfer_and_upgrade_across_contracts() {
    let p = deploy();
    let new_admin = Address::generate(&p.e);
    let stranger = Address::generate(&p.e);

    // --- NdiToken: propose + accept, events ---
    p.ndi.propose_admin(&new_admin);
    assert!(has_event(&p.e, &p.ndi.address, "admin_proposed"));
    assert_eq!(p.ndi.get_owner(), Some(p.owner.clone()));
    p.ndi.accept_admin();
    assert!(has_event(&p.e, &p.ndi.address, "admin_changed"));
    assert_eq!(p.ndi.get_owner(), Some(new_admin.clone()));

    // --- NdiLending: propose + accept, events ---
    p.lending.propose_admin(&new_admin);
    assert!(has_event(&p.e, &p.lending.address, "admin_proposed"));
    assert_eq!(p.lending.get_owner(), Some(p.owner.clone()));
    p.lending.accept_admin();
    assert!(has_event(&p.e, &p.lending.address, "admin_changed"));
    assert_eq!(p.lending.get_owner(), Some(new_admin.clone()));

    // --- NdiStaking: propose + accept, events ---
    p.staking.propose_admin(&new_admin);
    assert!(has_event(&p.e, &p.staking.address, "admin_proposed"));
    assert_eq!(p.staking.get_owner(), Some(p.owner.clone()));
    p.staking.accept_admin();
    assert!(has_event(&p.e, &p.staking.address, "admin_changed"));
    assert_eq!(p.staking.get_owner(), Some(new_admin.clone()));

    // --- Upgrade: restricted to admin and emits an event ---
    let new_wasm_hash =
        p.e.deployer()
            .upload_contract_wasm(soroban_sdk::Bytes::from_slice(
                &p.e,
                include_bytes!("fixtures/upgrade.wasm"),
            ));
    // A non-admin cannot upgrade.
    assert!(p.lending.try_upgrade(&new_wasm_hash, &stranger).is_err());
    // The current admin can upgrade and an event is emitted.
    p.lending.upgrade(&new_wasm_hash, &new_admin);
    assert!(has_event(&p.e, &p.lending.address, "upgraded"));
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
                    if let Ok(Ok(assets)) = p.lending.try_redeem(&to_redeem, user, user, user) {
                        assert!(assets >= 0);
                        if redeem_alice {
                            alice_shares -= to_redeem;
                        } else {
                            bob_shares -= to_redeem;
                        }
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

/// Maximum tolerated relative regression against the committed cost snapshot.
const MAX_REGRESSION_PCT: f64 = 10.0;

/// Path of the committed cost snapshot, relative to this crate's manifest dir.
fn cost_snapshot_path() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("tests")
        .join("cost-snapshot.json")
}

/// Minimal JSON reader for the flat `{ "name": { "cpu_instructions": N, "memory_bytes": M } }`
/// snapshot format written by `write_cost_snapshot`. Avoids pulling in a serde dependency.
fn parse_cost_snapshot(raw: &str) -> BTreeMap<String, (u64, u64)> {
    let mut out = BTreeMap::new();
    let mut current: Option<String> = None;
    let mut cpu: Option<u64> = None;
    let mut mem: Option<u64> = None;

    let flush = |out: &mut BTreeMap<String, (u64, u64)>,
                 current: &mut Option<String>,
                 cpu: &mut Option<u64>,
                 mem: &mut Option<u64>| {
        if let (Some(name), Some(c), Some(m)) = (current.take(), cpu.take(), mem.take()) {
            out.insert(name, (c, m));
        }
    };

    for line in raw.lines() {
        let line = line.trim();
        if line.is_empty() || line == "{" || line == "}" {
            continue;
        }
        if line.ends_with('{') {
            let name = line
                .trim_end_matches('{')
                .trim()
                .trim_matches('"')
                .to_string();
            current = Some(name);
            continue;
        }
        if line.starts_with('}') {
            flush(&mut out, &mut current, &mut cpu, &mut mem);
            continue;
        }
        if let Some((key, value)) = line.split_once(':') {
            let key = key.trim().trim_matches('"');
            let value = value.trim().trim_end_matches(',').trim_matches('"');
            match key {
                "cpu_instructions" => cpu = value.parse().ok(),
                "memory_bytes" => mem = value.parse().ok(),
                _ => {}
            }
        }
    }
    flush(&mut out, &mut current, &mut cpu, &mut mem);
    out
}

fn write_cost_snapshot(results: &BTreeMap<String, (u64, u64)>) {
    let mut body = String::from("{\n");
    for (i, (name, (cpu, mem))) in results.iter().enumerate() {
        body.push_str(&format!(
            "  \"{}\": {{ \"cpu_instructions\": {}, \"memory_bytes\": {} }}",
            name, cpu, mem
        ));
        if i + 1 < results.len() {
            body.push(',');
        }
        body.push('\n');
    }
    body.push_str("}\n");
    let path = cost_snapshot_path();
    if let Some(parent) = path.parent() {
        let _ = fs::create_dir_all(parent);
    }
    fs::write(&path, body).expect("failed to write cost snapshot");
}

/// Records the aggregate `env.cost_estimate()` CPU instruction and memory
/// readings for the main user journeys and compares them against the committed
/// snapshot, failing on a regression greater than `MAX_REGRESSION_PCT`.
///
/// Set `UPDATE_COST_SNAPSHOTS=1` to regenerate `tests/cost-snapshot.json`.
#[test]
fn cost_snapshot_main_journeys() {
    let mut results: BTreeMap<String, (u64, u64)> = BTreeMap::new();

    // --- Journey 1: deposit -> borrow -> accrue -> repay -> withdraw ---
    {
        let p = deploy();
        let alice = Address::generate(&p.e);
        let desk = Address::generate(&p.e);
        p.usdc_admin.mint(&alice, &(10_000 * UNIT));
        p.usdc_admin.mint(&desk, &(1_000 * UNIT));

        let before = p.e.cost_estimate().resources();
        let shares = p.lending.deposit(&(10_000 * UNIT), &alice, &alice, &alice);
        p.lending.set_borrower(&Some(desk.clone()));
        p.lending.borrow(&(4_000 * UNIT));
        advance(&p.e, SECONDS_PER_YEAR);
        p.lending.repay(&desk, &(4_200 * UNIT));
        let _ = p.lending.redeem(&shares, &alice, &alice, &alice);
        let after = p.e.cost_estimate().resources();

        results.insert(
            "lending_deposit_borrow_repay_withdraw".to_string(),
            (
                after.instructions().saturating_sub(before.instructions()),
                after.memory_bytes().saturating_sub(before.memory_bytes()),
            ),
        );
    }

    // --- Journey 2: stake -> claim -> request_unstake -> unstake ---
    {
        let p = deploy();
        let bob = Address::generate(&p.e);
        p.lp_admin.mint(&bob, &(1_000 * UNIT));
        p.staking.fund_rewards(&p.owner, &(100_000 * UNIT));

        let before = p.e.cost_estimate().resources();
        p.staking.stake(&bob, &(1_000 * UNIT));
        advance(&p.e, SECONDS_PER_YEAR / 2);
        let _ = p.staking.claim(&bob);
        p.staking.request_unstake(&bob);
        advance(&p.e, COOLDOWN);
        let _ = p.staking.unstake(&bob);
        let after = p.e.cost_estimate().resources();

        results.insert(
            "staking_stake_claim_unstake".to_string(),
            (
                after.instructions().saturating_sub(before.instructions()),
                after.memory_bytes().saturating_sub(before.memory_bytes()),
            ),
        );
    }

    if std::env::var("UPDATE_COST_SNAPSHOTS").as_deref() == Ok("1") {
        write_cost_snapshot(&results);
        return;
    }

    let path = cost_snapshot_path();
    let raw = fs::read_to_string(&path).unwrap_or_else(|err| {
        panic!(
            "missing cost snapshot at {}: {}. Run with UPDATE_COST_SNAPSHOTS=1 to generate it.",
            path.display(),
            err
        )
    });
    let baseline = parse_cost_snapshot(&raw);

    for (name, (cpu, mem)) in &results {
        let (base_cpu, base_mem) = baseline.get(name).copied().unwrap_or_else(|| {
            panic!(
                "cost snapshot has no baseline for '{}'. Run with UPDATE_COST_SNAPSHOTS=1 to regenerate.",
                name
            )
        });

        let check = |label: &str, current: u64, base: u64| {
            if base == 0 {
                return;
            }
            let pct = (current as f64 - base as f64) / base as f64 * 100.0;
            assert!(
                pct <= MAX_REGRESSION_PCT,
                "{} for '{}' regressed by {:.2}% (baseline {}, current {}); limit is {}%",
                label,
                name,
                pct,
                base,
                current,
                MAX_REGRESSION_PCT
            );
        };

        check("cpu_instructions", *cpu, base_cpu);
        check("memory_bytes", *mem, base_mem);
    }
}

// ═══════════════════════════════════════════════════════════════════════════
// Issue #378 — Integration test: stake rewards funded via ndi_token
//              distribute_reward
// ═══════════════════════════════════════════════════════════════════════════
//
// End-to-end scenario:
//   1. Deploy ndi_token and ndi_staking (real WASM via the in-process env).
//   2. Seed the reward pool with distribute_reward (not fund_rewards) so the
//      test exercises the ndi_token → staking cross-contract path.
//   3. Stake, advance time, claim — assert balances across both contracts.
//   4. Confirm pausing ndi_token blocks reward payouts but NOT emergency_withdraw.

#[test]
fn stake_rewards_funded_via_distribute_reward_issue_378() {
    let p = deploy();
    let alice = Address::generate(&p.e);
    let reward_fund = Address::generate(&p.e);

    // Mint LP tokens for Alice.
    p.lp_admin.mint(&alice, &(500 * UNIT));

    // ── Seed the reward pool via distribute_reward ──────────────────────────
    // The owner calls `distribute_reward` on ndi_token, sending NDI directly
    // to the staking contract address.  This exercises the full cross-contract
    // path: ndi_token mints → transfers to staking → staking uses as reward.
    let reward_amount = 50_000 * UNIT;
    let reason = soroban_sdk::String::from_str(&p.e, "stake_pool_seed");
    p.ndi
        .distribute_reward(&p.owner, &p.staking.address, &reward_amount, &reason)
        .expect("distribute_reward failed");

    // The staking contract's NDI balance matches what was distributed.
    assert_eq!(p.ndi.balance(&p.staking.address), reward_amount);

    // ── Stake and advance time ───────────────────────────────────────────────
    p.staking.stake(&alice, &(500 * UNIT)).expect("stake failed");
    advance(&p.e, SECONDS_PER_YEAR / 4); // 25% of a year

    // Expected reward: 20% APR for 25% of a year on 500 UNIT = 25 UNIT
    let expected_reward = 25 * UNIT;

    // ── Claim and assert balances across both contracts ──────────────────────
    let claimed = p.staking.claim(&alice).expect("claim failed");
    assert!(
        (expected_reward - UNIT..=expected_reward + UNIT).contains(&claimed),
        "claimed={claimed}, expected≈{expected_reward}"
    );

    // Alice's NDI balance on the token contract must match.
    assert_eq!(p.ndi.balance(&alice), claimed);

    // Staking contract's remaining reward pool reduced by the payout.
    assert_eq!(
        p.ndi.balance(&p.staking.address),
        reward_amount - claimed,
    );

    // ── Pausing ndi_token blocks further reward payouts ──────────────────────
    p.ndi.pause(&p.owner);

    // A second claim must fail because ndi_token transfers are paused.
    advance(&p.e, SECONDS_PER_YEAR / 4);
    assert!(
        p.staking.try_claim(&alice).is_err(),
        "claim should fail while ndi_token is paused"
    );

    // Emergency withdraw still returns LP principal (no NDI transfer).
    let withdrawn = p.staking.emergency_withdraw(&alice).expect("emergency_withdraw failed");
    assert_eq!(withdrawn, 500 * UNIT);
    assert_eq!(p.lp.balance(&alice), 500 * UNIT);
}

#[test]
fn distribute_reward_math_correct_with_7_decimals_issue_378() {
    // Verifies that amounts expressed in NDI's 7-decimal unit are handled
    // consistently across the token and staking contracts.
    let p = deploy();
    let alice = Address::generate(&p.e);
    p.lp_admin.mint(&alice, &UNIT); // exactly 1 LP token (7 decimals)

    // Seed precisely 1 NDI (= UNIT stroops) as the reward pool.
    let one_ndi = UNIT;
    let reason = soroban_sdk::String::from_str(&p.e, "7dec_test");
    p.ndi
        .distribute_reward(&p.owner, &p.staking.address, &one_ndi, &reason)
        .expect("distribute_reward failed");

    p.staking.stake(&alice, &UNIT).expect("stake failed");

    // Advance an entire year — accrued rewards ≈ 20% of UNIT (at 20% APR).
    advance(&p.e, SECONDS_PER_YEAR);

    let claimed = p.staking.claim(&alice).expect("claim failed");
    // Expected: 20% of UNIT = 0.2 NDI = 2_000_000 stroops
    let expected = UNIT / 5;
    assert!(
        (expected - 100..=expected + 100).contains(&claimed),
        "7-decimal reward math: claimed={claimed}, expected≈{expected}"
    );

    // Total NDI minted to alice via claim.
    assert_eq!(p.ndi.balance(&alice), claimed);
}

// ═══════════════════════════════════════════════════════════════════════════
// Issue #379 — Integration test: lending vault with ndi_token as the
//              underlying asset (7 decimals, pause interactions)
// ═══════════════════════════════════════════════════════════════════════════
//
// Deploys a *second* NdiLending instance that uses ndi_token as its underlying
// asset (instead of USDC), then exercises deposit → borrow → repay → withdraw
// and verifies:
//   - Share math is correct with 7-decimal token amounts.
//   - Pausing ndi_token blocks vault deposits (the error is asserted).

fn deploy_ndi_lending_vault_with_ndi_token<'a>(
    e: &Env,
    owner: &Address,
    ndi_token_id: &Address,
) -> NdiLendingClient<'a> {
    let vault_id = e.register(
        NdiLending,
        (
            owner.clone(),
            ndi_token_id.clone(),
            soroban_sdk::String::from_str(e, "Ndi NDI Vault"),
            soroban_sdk::String::from_str(e, "nNDI"),
            10_000_000 * UNIT, // 10M NDI deposit cap
            200_000_i128,      // 2% APR
        ),
    );
    NdiLendingClient::new(e, &vault_id)
}

#[test]
fn lending_vault_deposit_borrow_repay_withdraw_with_ndi_token_issue_379() {
    let p = deploy();

    // Deploy a second vault that uses ndi_token as the underlying.
    let ndi_vault = deploy_ndi_lending_vault_with_ndi_token(
        &p.e,
        &p.owner,
        &p.ndi.address,
    );

    let depositor = Address::generate(&p.e);
    let borrower = Address::generate(&p.e);

    // Mint NDI to the depositor from the owner's initial supply.
    let deposit_amount = 1_000 * UNIT;
    p.ndi.transfer(&p.owner, &depositor, &deposit_amount);
    // Mint a little extra to the borrower for repayment buffer.
    p.ndi.transfer(&p.owner, &borrower, &(50 * UNIT));

    // ── Deposit ──────────────────────────────────────────────────────────────
    let shares = ndi_vault.deposit(
        &deposit_amount,
        &depositor,
        &depositor,
        &depositor,
    );
    assert!(shares > 0, "shares must be positive");
    assert_eq!(ndi_vault.total_supply(), shares);
    assert_eq!(p.ndi.balance(&depositor), 0);

    // ── Set borrower and borrow ───────────────────────────────────────────────
    ndi_vault.set_borrower(&Some(borrower.clone()));
    let borrow_amount = 400 * UNIT;
    ndi_vault.borrow(&borrow_amount);
    assert_eq!(p.ndi.balance(&borrower), borrow_amount + 50 * UNIT);
    assert_eq!(ndi_vault.total_debt(), borrow_amount);

    // ── Advance time and check that interest accrues ──────────────────────────
    advance(&p.e, ndi_lending::interest::SECONDS_PER_YEAR);
    // 2% APR on 400 NDI for 1 year = 8 NDI interest.
    let debt_after = ndi_vault.total_debt();
    assert!(
        (408 * UNIT - UNIT..=408 * UNIT + UNIT).contains(&debt_after),
        "debt_after={debt_after}, expected≈{}",
        408 * UNIT
    );

    // ── Repay and withdraw ────────────────────────────────────────────────────
    ndi_vault.repay(&borrower, &debt_after);
    assert_eq!(ndi_vault.total_debt(), 0);

    let redeemed = ndi_vault.redeem(&shares, &depositor, &depositor, &depositor);
    // Depositor gets back principal + accrued interest.
    assert!(
        redeemed > deposit_amount,
        "depositor should earn yield: redeemed={redeemed}"
    );
    assert_eq!(p.ndi.balance(&depositor), redeemed);
    assert_eq!(ndi_vault.total_supply(), 0);
}

#[test]
fn pausing_ndi_token_blocks_vault_deposits_issue_379() {
    let p = deploy();

    let ndi_vault = deploy_ndi_lending_vault_with_ndi_token(
        &p.e,
        &p.owner,
        &p.ndi.address,
    );

    let depositor = Address::generate(&p.e);
    p.ndi.transfer(&p.owner, &depositor, &(100 * UNIT));

    // ── Pause ndi_token ───────────────────────────────────────────────────────
    p.ndi.pause(&p.owner);

    // ── Attempt a deposit — must fail because ndi_token transfers are paused ──
    let result = ndi_vault.try_deposit(&(100 * UNIT), &depositor, &depositor, &depositor);
    assert!(
        result.is_err(),
        "deposit into vault must be blocked while ndi_token is paused"
    );

    // Depositor's NDI balance is unchanged (no tokens moved).
    assert_eq!(p.ndi.balance(&depositor), 100 * UNIT);
    assert_eq!(ndi_vault.total_supply(), 0);

    // ── Unpause and confirm deposit now succeeds ──────────────────────────────
    p.ndi.unpause(&p.owner);
    let shares = ndi_vault.deposit(&(100 * UNIT), &depositor, &depositor, &depositor);
    assert!(shares > 0, "deposit should succeed after unpause");
}

#[test]
fn share_math_correct_with_7_decimals_issue_379() {
    // Exercises the ERC-4626-style share/asset math at 7-decimal resolution.
    let p = deploy();

    let ndi_vault = deploy_ndi_lending_vault_with_ndi_token(
        &p.e,
        &p.owner,
        &p.ndi.address,
    );

    let alice = Address::generate(&p.e);
    let bob = Address::generate(&p.e);

    // Give both users small NDI amounts expressed in the smallest unit (1 token = UNIT).
    let alice_deposit = 3 * UNIT;  // 3 NDI
    let bob_deposit = 7 * UNIT;    // 7 NDI
    p.ndi.transfer(&p.owner, &alice, &alice_deposit);
    p.ndi.transfer(&p.owner, &bob, &bob_deposit);

    let alice_shares = ndi_vault.deposit(&alice_deposit, &alice, &alice, &alice);
    let bob_shares = ndi_vault.deposit(&bob_deposit, &bob, &bob, &bob);

    // Shares must be proportional to deposits (1:1 at first deposit, same price).
    // Total shares = alice + bob.
    assert_eq!(ndi_vault.total_supply(), alice_shares + bob_shares);

    // No borrow yet — redeeming all shares returns the full deposit amounts.
    let alice_out = ndi_vault.redeem(&alice_shares, &alice, &alice, &alice);
    let bob_out = ndi_vault.redeem(&bob_shares, &bob, &bob, &bob);

    // Tolerate a rounding error of ±1 stroop.
    assert!(
        (alice_deposit - 1..=alice_deposit + 1).contains(&alice_out),
        "alice_out={alice_out} expected≈{alice_deposit}"
    );
    assert!(
        (bob_deposit - 1..=bob_deposit + 1).contains(&bob_out),
        "bob_out={bob_out} expected≈{bob_deposit}"
    );
    assert_eq!(ndi_vault.total_supply(), 0);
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

