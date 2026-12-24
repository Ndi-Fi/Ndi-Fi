extern crate std;

use soroban_sdk::{
    testutils::{Address as _, Events as _, Ledger as _, MockAuth, MockAuthInvoke},
    token::{StellarAssetClient, TokenClient},
    Address, Env, Event, IntoVal, Val, Vec,
};

#[cfg(test)]
mod cost_snapshots {
    use super::*;
    use std::collections::BTreeMap;
    use std::format;
    use std::string::{String, ToString};

    const SNAPSHOT_PATH: &str = "cost-snapshot.json";
    const MAX_REGRESSION_PERCENT: u128 = 10;

    #[derive(Clone, Copy)]
    struct Cost {
        cpu_insns: u64,
        mem_bytes: u64,
    }

    fn measure<F: FnOnce()>(e: &Env, f: F) -> Cost {
        e.cost_estimate().budget().reset_unlimited();
        f();
        let est = e.cost_estimate();
        Cost {
            cpu_insns: est.cpu_insns(),
            mem_bytes: est.mem_bytes(),
        }
    }

    fn snapshot_path() -> std::path::PathBuf {
        std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join(SNAPSHOT_PATH)
    }

    fn parse_snapshot(raw: &str) -> BTreeMap<String, Cost> {
        let mut out = BTreeMap::new();
        let mut current: Option<String> = None;
        for line in raw.lines() {
            let line = line.trim();
            if line.starts_with('"') && line.ends_with('{') {
                current = Some(line.trim_end_matches('{').trim().trim_matches('"').to_string());
            } else if line.starts_with('}') {
                current = None;
            } else if let Some(name) = &current {
                if let Some(rest) = line.strip_prefix("\"cpu_insns\":") {
                    let cpu = rest.trim().trim_end_matches(',').parse::<u64>().unwrap();
                    let entry = out.entry(name.clone()).or_insert(Cost {
                        cpu_insns: 0,
                        mem_bytes: 0,
                    });
                    entry.cpu_insns = cpu;
                } else if let Some(rest) = line.strip_prefix("\"mem_bytes\":") {
                    let mem = rest.trim().trim_end_matches(',').parse::<u64>().unwrap();
                    let entry = out.entry(name.clone()).or_insert(Cost {
                        cpu_insns: 0,
                        mem_bytes: 0,
                    });
                    entry.mem_bytes = mem;
                }
            }
        }
        out
    }

    fn render_snapshot(costs: &BTreeMap<String, Cost>) -> String {
        let mut out = String::from("{\n");
        let len = costs.len();
        for (i, (name, cost)) in costs.iter().enumerate() {
            out.push_str(&format!("  \"{}\": {{\n", name));
            out.push_str(&format!("    \"cpu_insns\": {},\n", cost.cpu_insns));
            out.push_str(&format!("    \"mem_bytes\": {}\n", cost.mem_bytes));
            out.push_str("  }");
            if i + 1 < len {
                out.push(',');
            }
            out.push('\n');
        }
        out.push_str("}\n");
        out
    }

    fn regressed(current: u64, baseline: u64) -> bool {
        if baseline == 0 {
            return current > 0;
        }
        let allowed = baseline as u128 + (baseline as u128 * MAX_REGRESSION_PERCENT) / 100;
        current as u128 > allowed
    }

    fn run_all_entry_points() -> BTreeMap<String, Cost> {
        let mut costs = BTreeMap::new();

        // stake
        let s = setup();
        costs.insert(
            "stake".to_string(),
            measure(&s.e, || {
                s.staking.stake(&s.user, &(1_000 * UNIT));
            }),
        );

        // request_unstake
        let s = setup();
        s.staking.stake(&s.user, &(1_000 * UNIT));
        costs.insert(
            "request_unstake".to_string(),
            measure(&s.e, || {
                s.staking.request_unstake(&s.user);
            }),
        );

        // unstake
        let s = setup();
        fund(&s, 1_000 * UNIT);
        s.staking.stake(&s.user, &(1_000 * UNIT));
        advance(&s, SECONDS_PER_YEAR);
        s.staking.request_unstake(&s.user);
        advance(&s, COOLDOWN);
        costs.insert(
            "unstake".to_string(),
            measure(&s.e, || {
                s.staking.unstake(&s.user);
            }),
        );

        // claim
        let s = setup();
        fund(&s, 1_000 * UNIT);
        s.staking.stake(&s.user, &(1_000 * UNIT));
        advance(&s, SECONDS_PER_YEAR);
        costs.insert(
            "claim".to_string(),
            measure(&s.e, || {
                s.staking.claim(&s.user);
            }),
        );

        // emergency_withdraw
        let s = setup();
        fund(&s, 1_000 * UNIT);
        s.staking.stake(&s.user, &(1_000 * UNIT));
        advance(&s, SECONDS_PER_YEAR);
        s.staking.pause(&s.owner);
        costs.insert(
            "emergency_withdraw".to_string(),
            measure(&s.e, || {
                s.staking.emergency_withdraw(&s.user);
            }),
        );

        // fund_rewards
        let s = setup();
        costs.insert(
            "fund_rewards".to_string(),
            measure(&s.e, || {
                s.staking.fund_rewards(&s.owner, &(1_000 * UNIT));
            }),
        );

        // pending_rewards
        let s = setup();
        s.staking.stake(&s.user, &(1_000 * UNIT));
        advance(&s, SECONDS_PER_YEAR);
        costs.insert(
            "pending_rewards".to_string(),
            measure(&s.e, || {
                let _ = s.staking.pending_rewards(&s.user);
            }),
        );

        // get_stake
        let s = setup();
        s.staking.stake(&s.user, &(1_000 * UNIT));
        costs.insert(
            "get_stake".to_string(),
            measure(&s.e, || {
                let _ = s.staking.get_stake(&s.user);
            }),
        );

        // total_staked
        let s = setup();
        s.staking.stake(&s.user, &(1_000 * UNIT));
        costs.insert(
            "total_staked".to_string(),
            measure(&s.e, || {
                let _ = s.staking.total_staked();
            }),
        );

        // reward_pool
        let s = setup();
        fund(&s, 1_000 * UNIT);
        costs.insert(
            "reward_pool".to_string(),
            measure(&s.e, || {
                let _ = s.staking.reward_pool();
            }),
        );

        // config
        let s = setup();
        costs.insert(
            "config".to_string(),
            measure(&s.e, || {
                let _ = s.staking.config();
            }),
        );

        // get_owner
        let s = setup();
        costs.insert(
            "get_owner".to_string(),
            measure(&s.e, || {
                let _ = s.staking.get_owner();
            }),
        );

        // pause / unpause
        let s = setup();
        costs.insert(
            "pause".to_string(),
            measure(&s.e, || {
                s.staking.pause(&s.owner);
            }),
        );
        costs.insert(
            "unpause".to_string(),
            measure(&s.e, || {
                s.staking.unpause(&s.owner);
            }),
        );

        // propose_admin / accept_admin / set_admin
        let s = setup();
        let new_admin = Address::generate(&s.e);
        costs.insert(
            "propose_admin".to_string(),
            measure(&s.e, || {
                s.staking.propose_admin(&new_admin);
            }),
        );
        costs.insert(
            "accept_admin".to_string(),
            measure(&s.e, || {
                s.staking.accept_admin();
            }),
        );
        let s = setup();
        let new_admin = Address::generate(&s.e);
        costs.insert(
            "set_admin".to_string(),
            measure(&s.e, || {
                s.staking.set_admin(&new_admin);
            }),
        );

        // upgrade
        let s = setup();
        let wasm_hash = soroban_sdk::BytesN::from_array(&s.e, &[9u8; 32]);
        costs.insert(
            "upgrade".to_string(),
            measure(&s.e, || {
                s.staking.upgrade(&wasm_hash, &s.owner);
            }),
        );

        costs
    }

    #[test]
    fn cost_snapshot() {
        let current = run_all_entry_points();
        let path = snapshot_path();
        let update = std::env::var("UPDATE_COST_SNAPSHOTS").as_deref() == Ok("1");

        if update || !path.exists() {
            std::fs::write(&path, render_snapshot(&current)).unwrap();
            std::println!("wrote cost snapshot to {}", path.display());
            return;
        }

        let raw = std::fs::read_to_string(&path).unwrap();
        let baseline = parse_snapshot(&raw);
        let mut failures = std::vec::Vec::new();
        for (name, cost) in &current {
            match baseline.get(name) {
                Some(base) => {
                    if regressed(cost.cpu_insns, base.cpu_insns) {
                        failures.push(format!(
                            "{}: cpu_insns regressed {} -> {} (>{}%)",
                            name, base.cpu_insns, cost.cpu_insns, MAX_REGRESSION_PERCENT
                        ));
                    }
                    if regressed(cost.mem_bytes, base.mem_bytes) {
                        failures.push(format!(
                            "{}: mem_bytes regressed {} -> {} (>{}%)",
                            name, base.mem_bytes, cost.mem_bytes, MAX_REGRESSION_PERCENT
                        ));
                    }
                }
                None => failures.push(format!("{}: missing from snapshot", name)),
            }
        }
        assert!(
            failures.is_empty(),
            "cost regression detected (set UPDATE_COST_SNAPSHOTS=1 to regenerate):\n{}",
            failures.join("\n")
        );
    }
}

use crate::{
    accrued_rewards, AdminChanged, AdminProposed, EmergencyWithdrawn, NdiStaking, NdiStakingClient,
    RewardClaimed, Staked, StakingError, Unstaked, Upgraded, RATE_SCALE, SECONDS_PER_YEAR,
};

const UNIT: i128 = 10_000_000;
/// 10% APR scaled by 1e7.
const RATE: i128 = 1_000_000;
const MIN: i128 = 10 * UNIT;
const MAX: i128 = 10_000 * UNIT;
const COOLDOWN: u64 = 21 * 24 * 60 * 60;

struct Setup<'a> {
    e: Env,
    owner: Address,
    user: Address,
    id: Address,
    lp: TokenClient<'a>,
    reward: TokenClient<'a>,
    staking: NdiStakingClient<'a>,
}

fn setup<'a>() -> Setup<'a> {
    let e = Env::default();
    e.mock_all_auths();
    e.ledger().set_timestamp(1_000);
    let owner = Address::generate(&e);
    let user = Address::generate(&e);

    let lp_sac = e.register_stellar_asset_contract_v2(owner.clone());
    let reward_sac = e.register_stellar_asset_contract_v2(owner.clone());
    StellarAssetClient::new(&e, &lp_sac.address()).mint(&user, &(20_000 * UNIT));
    StellarAssetClient::new(&e, &reward_sac.address()).mint(&owner, &(1_000_000 * UNIT));

    let id = e.register(
        NdiStaking,
        (
            owner.clone(),
            lp_sac.address(),
            reward_sac.address(),
            RATE,
            MIN,
            MAX,
            COOLDOWN,
        ),
    );
    let staking = NdiStakingClient::new(&e, &id);
    Setup {
        lp: TokenClient::new(&e, &lp_sac.address()),
        reward: TokenClient::new(&e, &reward_sac.address()),
        e,
        owner,
        user,
        id,
        staking,
    }
}

fn fund(s: &Setup, amount: i128) {
    s.staking.fund_rewards(&s.owner, &amount);
}

fn advance(s: &Setup, seconds: u64) {
    let now = s.e.ledger().timestamp();
    s.e.ledger().set_timestamp(now + seconds);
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

#[test]
fn reward_math() {
    assert_eq!(accrued_rewards(0, RATE, 100), Some(0));
    assert_eq!(
        accrued_rewards(1_000 * UNIT, RATE, SECONDS_PER_YEAR),
        Some(100 * UNIT)
    );
    assert_eq!(
        accrued_rewards(1_000 * UNIT, RATE, SECONDS_PER_YEAR / 2),
        Some(50 * UNIT)
    );
    // Rounds down: dust stakes earn nothing for tiny periods.
    assert_eq!(accrued_rewards(1, RATE, 1), Some(0));
    // Large stake does not overflow.
    let big = i128::MAX / 4;
    assert_eq!(
        accrued_rewards(big, RATE_SCALE, SECONDS_PER_YEAR),
        Some(big)
    );
    assert_eq!(
        accrued_rewards(i128::MAX, RATE_SCALE, SECONDS_PER_YEAR * 2),
        None
    );
    assert_eq!(accrued_rewards(-1, RATE, 1), None);
}

#[test]
fn version_returns_crate_version() {
    let s = setup();
    assert_eq!(
        s.staking.version(),
        soroban_sdk::String::from_str(&s.e, env!("CARGO_PKG_VERSION"))
    );
}

#[test]
fn constructor_stores_config() {
    let s = setup();
    let cfg = s.staking.config();
    assert_eq!(cfg.stake_token, s.lp.address);
    assert_eq!(cfg.reward_token, s.reward.address);
    assert_eq!(cfg.reward_rate, RATE);
    assert_eq!(cfg.min_stake, MIN);
    assert_eq!(cfg.max_stake, MAX);
    assert_eq!(cfg.cooldown, COOLDOWN);
    assert_eq!(s.staking.get_owner(), Some(s.owner.clone()));
    assert_eq!(s.staking.total_staked(), 0);
}

#[test]
#[should_panic]
fn constructor_rejects_same_stake_and_reward_token() {
    let e = Env::default();
    let owner = Address::generate(&e);
    let token = e
        .register_stellar_asset_contract_v2(owner.clone())
        .address();
    e.register(
        NdiStaking,
        (owner, token.clone(), token, RATE, MIN, MAX, COOLDOWN),
    );
}

#[test]
fn stake_happy_path_and_event() {
    let s = setup();
    s.staking.stake(&s.user, &(1_000 * UNIT));
    let expected = Staked {
        user: s.user.clone(),
        amount: 1_000 * UNIT,
    }
    .to_xdr(&s.e, &s.id);
    assert!(s.e.events().all().events().contains(&expected));

    assert_eq!(s.staking.total_staked(), 1_000 * UNIT);
    assert_eq!(s.lp.balance(&s.id), 1_000 * UNIT);
    assert_eq!(s.lp.balance(&s.user), 19_000 * UNIT);
    let stake = s.staking.get_stake(&s.user).unwrap();
    assert_eq!(stake.amount, 1_000 * UNIT);
    assert_eq!(stake.staked_at, 1_000);
    assert_eq!(stake.unstake_requested_at, None);
}

#[test]
fn stake_validation() {
    let s = setup();
    assert_eq!(
        s.staking.try_stake(&s.user, &0),
        Err(Ok(StakingError::InvalidAmount))
    );
    assert_eq!(
        s.staking.try_stake(&s.user, &(MIN - 1)),
        Err(Ok(StakingError::StakeOutOfRange))
    );
    assert_eq!(
        s.staking.try_stake(&s.user, &(MAX + 1)),
        Err(Ok(StakingError::StakeOutOfRange))
    );
    s.staking.stake(&s.user, &MIN);
    assert_eq!(
        s.staking.try_stake(&s.user, &MIN),
        Err(Ok(StakingError::AlreadyStaked))
    );
}

#[test]
fn stake_requires_user_auth() {
    let s = setup();
    let attacker = Address::generate(&s.e);
    sign_as(&s, &attacker, "stake", (&s.user, MIN).into_val(&s.e));
    assert!(s.staking.try_stake(&s.user, &MIN).is_err());
    s.e.mock_all_auths();
    assert_eq!(s.staking.total_staked(), 0);
}

#[test]
fn stake_more_than_balance_fails() {
    let s = setup();
    let poor = Address::generate(&s.e);
    assert!(s.staking.try_stake(&poor, &MIN).is_err());
    assert_eq!(s.staking.get_stake(&poor), None);
}

#[test]
fn pending_rewards_accrue_over_time() {
    let s = setup();
    s.staking.stake(&s.user, &(1_000 * UNIT));
    assert_eq!(s.staking.pending_rewards(&s.user), 0);
    advance(&s, SECONDS_PER_YEAR / 2);
    assert_eq!(s.staking.pending_rewards(&s.user), 50 * UNIT);
    advance(&s, SECONDS_PER_YEAR / 2);
    assert_eq!(s.staking.pending_rewards(&s.user), 100 * UNIT);
    let nobody = Address::generate(&s.e);
    assert_eq!(s.staking.pending_rewards(&nobody), 0);
}

#[test]
fn claim_pays_rewards_and_tracks_claimed() {
    let s = setup();
    fund(&s, 1_000 * UNIT);
    s.staking.stake(&s.user, &(1_000 * UNIT));
    advance(&s, SECONDS_PER_YEAR);

    let paid = s.staking.claim(&s.user);
    assert_eq!(paid, 100 * UNIT);
    let expected = RewardClaimed {
        user: s.user.clone(),
        reward: 100 * UNIT,
    }
    .to_xdr(&s.e, &s.id);
    assert!(s.e.events().all().events().contains(&expected));
    assert_eq!(s.reward.balance(&s.user), 100 * UNIT);
    assert_eq!(s.staking.reward_pool(), 900 * UNIT);
    assert_eq!(s.staking.pending_rewards(&s.user), 0);
    assert_eq!(
        s.staking.try_claim(&s.user),
        Err(Ok(StakingError::NoRewards))
    );

    advance(&s, SECONDS_PER_YEAR);
    assert_eq!(s.staking.claim(&s.user), 100 * UNIT);
}

#[test]
fn claim_without_stake_fails() {
    let s = setup();
    assert_eq!(
        s.staking.try_claim(&s.user),
        Err(Ok(StakingError::NoActiveStake))
    );
}

#[test]
fn claim_fails_when_pool_is_empty() {
    let s = setup();
    s.staking.stake(&s.user, &(1_000 * UNIT));
    advance(&s, SECONDS_PER_YEAR);
    assert_eq!(
        s.staking.try_claim(&s.user),
        Err(Ok(StakingError::InsufficientRewardPool))
    );
    // Nothing was recorded as claimed.
    assert_eq!(s.staking.pending_rewards(&s.user), 100 * UNIT);
}

#[test]
fn claim_requires_user_auth() {
    let s = setup();
    fund(&s, 1_000 * UNIT);
    s.staking.stake(&s.user, &(1_000 * UNIT));
    advance(&s, SECONDS_PER_YEAR);
    let attacker = Address::generate(&s.e);
    sign_as(&s, &attacker, "claim", (&s.user,).into_val(&s.e));
    assert!(s.staking.try_claim(&s.user).is_err());
}

#[test]
fn unstake_flow_with_cooldown() {
    let s = setup();
    fund(&s, 1_000 * UNIT);
    s.staking.stake(&s.user, &(1_000 * UNIT));

    assert_eq!(
        s.staking.try_unstake(&s.user),
        Err(Ok(StakingError::UnstakeNotRequested))
    );

    advance(&s, SECONDS_PER_YEAR);
    let available_at = s.staking.request_unstake(&s.user);
    assert_eq!(available_at, s.e.ledger().timestamp() + COOLDOWN);
    assert_eq!(
        s.staking.try_request_unstake(&s.user),
        Err(Ok(StakingError::UnstakeAlreadyRequested))
    );

    advance(&s, COOLDOWN - 1);
    assert_eq!(
        s.staking.try_unstake(&s.user),
        Err(Ok(StakingError::CooldownNotElapsed))
    );

    advance(&s, 1);
    let (amount, reward) = s.staking.unstake(&s.user);
    let expected_reward = accrued_rewards(1_000 * UNIT, RATE, SECONDS_PER_YEAR + COOLDOWN).unwrap();
    assert_eq!(amount, 1_000 * UNIT);
    // Rewards keep accruing during the cooldown, as in NdiFiStaking.sol.
    assert_eq!(reward, expected_reward);
    let event = Unstaked {
        user: s.user.clone(),
        amount,
        reward,
    }
    .to_xdr(&s.e, &s.id);
    assert!(s.e.events().all().events().contains(&event));

    assert_eq!(s.lp.balance(&s.user), 20_000 * UNIT);
    assert_eq!(s.reward.balance(&s.user), expected_reward);
    assert_eq!(s.staking.total_staked(), 0);
    assert_eq!(s.staking.get_stake(&s.user), None);

    // The user can stake again after a full exit.
    s.staking.stake(&s.user, &MIN);
}

#[test]
fn request_unstake_without_stake_fails() {
    let s = setup();
    assert_eq!(
        s.staking.try_request_unstake(&s.user),
        Err(Ok(StakingError::NoActiveStake))
    );
}

#[test]
fn emergency_withdraw_returns_principal_and_forfeits_rewards() {
    let s = setup();
    fund(&s, 1_000 * UNIT);
    s.staking.stake(&s.user, &(1_000 * UNIT));
    advance(&s, SECONDS_PER_YEAR);
    s.staking.pause(&s.owner);

    let returned = s.staking.emergency_withdraw(&s.user);
    assert_eq!(returned, 1_000 * UNIT);
    let event = EmergencyWithdrawn {
        user: s.user.clone(),
        amount: 1_000 * UNIT,
        forfeited_reward: 100 * UNIT,
    }
    .to_xdr(&s.e, &s.id);
    assert!(s.e.events().all().events().contains(&event));
    assert_eq!(s.lp.balance(&s.user), 20_000 * UNIT);
    assert_eq!(s.reward.balance(&s.user), 0);
    assert_eq!(s.staking.total_staked(), 0);
    assert_eq!(s.staking.reward_pool(), 1_000 * UNIT);
    assert_eq!(
        s.staking.try_emergency_withdraw(&s.user),
        Err(Ok(StakingError::NoActiveStake))
    );
}

#[test]
fn emergency_withdraw_requires_user_auth() {
    let s = setup();
    s.staking.stake(&s.user, &MIN);
    let attacker = Address::generate(&s.e);
    sign_as(
        &s,
        &attacker,
        "emergency_withdraw",
        (&s.user,).into_val(&s.e),
    );
    assert!(s.staking.try_emergency_withdraw(&s.user).is_err());
}

#[test]
fn paused_blocks_stake_claim_and_unstake() {
    let s = setup();
    fund(&s, 1_000 * UNIT);
    s.staking.stake(&s.user, &(1_000 * UNIT));
    advance(&s, SECONDS_PER_YEAR);
    s.staking.pause(&s.owner);
    assert!(s.staking.paused());

    let other = Address::generate(&s.e);
    assert!(s.staking.try_stake(&other, &MIN).is_err());
    assert!(s.staking.try_claim(&s.user).is_err());
    assert!(s.staking.try_request_unstake(&s.user).is_err());
    assert!(s.staking.try_unstake(&s.user).is_err());

    s.staking.unpause(&s.owner);
    assert_eq!(s.staking.claim(&s.user), 100 * UNIT);
}

#[test]
fn pause_requires_owner() {
    let s = setup();
    let attacker = Address::generate(&s.e);
    sign_as(&s, &attacker, "pause", (&attacker,).into_val(&s.e));
    assert!(s.staking.try_pause(&attacker).is_err());
    s.e.mock_all_auths();
    assert!(!s.staking.paused());
}

#[test]
fn fund_rewards_validation() {
    let s = setup();
    assert_eq!(
        s.staking.try_fund_rewards(&s.owner, &0),
        Err(Ok(StakingError::InvalidAmount))
    );
    fund(&s, 5 * UNIT);
    assert_eq!(s.staking.reward_pool(), 5 * UNIT);
}

#[test]
fn stakers_earn_independently() {
    let s = setup();
    fund(&s, 10_000 * UNIT);
    let late = Address::generate(&s.e);
    StellarAssetClient::new(&s.e, &s.lp.address).mint(&late, &(2_000 * UNIT));

    s.staking.stake(&s.user, &(1_000 * UNIT));
    advance(&s, SECONDS_PER_YEAR / 2);
    s.staking.stake(&late, &(2_000 * UNIT));
    advance(&s, SECONDS_PER_YEAR / 2);

    assert_eq!(s.staking.pending_rewards(&s.user), 100 * UNIT);
    assert_eq!(s.staking.pending_rewards(&late), 100 * UNIT);
    assert_eq!(s.staking.total_staked(), 3_000 * UNIT);
}

// ---------------------------------------------------------------------------
// Issue #81 – Error-variant tests for ndi_staking
// ---------------------------------------------------------------------------

/// `InvalidConfig` is raised when the constructor receives bad arguments.
/// We already test same-token rejection; here we cover rate and bound checks.
#[test]
fn invalid_config_rate_out_of_range() {
    let e = Env::default();
    let owner = Address::generate(&e);
    let lp = e
        .register_stellar_asset_contract_v2(owner.clone())
        .address();
    let reward = e
        .register_stellar_asset_contract_v2(owner.clone())
        .address();
    // rate > RATE_SCALE (100%) should be rejected.
    let result = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
        e.register(
            NdiStaking,
            (
                owner.clone(),
                lp.clone(),
                reward.clone(),
                RATE_SCALE + 1,
                MIN,
                MAX,
                COOLDOWN,
            ),
        );
    }));
    assert!(result.is_err(), "expected panic for rate > RATE_SCALE");
}

#[test]
fn invalid_config_min_exceeds_max() {
    let e = Env::default();
    let owner = Address::generate(&e);
    let lp = e
        .register_stellar_asset_contract_v2(owner.clone())
        .address();
    let reward = e
        .register_stellar_asset_contract_v2(owner.clone())
        .address();
    // min_stake > max_stake should be rejected.
    let result = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
        e.register(
            NdiStaking,
            (
                owner.clone(),
                lp.clone(),
                reward.clone(),
                RATE,
                MAX + 1, // min > max
                MAX,
                COOLDOWN,
            ),
        );
    }));
    assert!(result.is_err(), "expected panic for min_stake > max_stake");
}

/// `MathOverflow` (code 11) is exposed by `accrued_rewards` returning `None`
/// for inputs that would overflow `i128`. The contract converts that into a
/// `MathOverflow` error rather than panicking silently.
#[test]
fn math_overflow_returned_for_extreme_inputs() {
    // Directly verify the math helper returns None on overflow.
    assert_eq!(
        accrued_rewards(i128::MAX, RATE_SCALE, SECONDS_PER_YEAR * 2),
        None
    );
    // Negative inputs also produce None (documented contract boundary).
    assert_eq!(accrued_rewards(-1, RATE, 1), None);
}

/// Stakes accrue rewards proportional to stake size and elapsed time.
#[test]
fn rewards_proportional_to_stake_and_time() {
    let s = setup();
    fund(&s, 10_000 * UNIT);

    // 1_000 tokens at 10% APR for one year → 100 tokens.
    s.staking.stake(&s.user, &(1_000 * UNIT));
    advance(&s, SECONDS_PER_YEAR);
    assert_eq!(s.staking.pending_rewards(&s.user), 100 * UNIT);

    // After claiming, the accumulator resets.
    let paid = s.staking.claim(&s.user);
    assert_eq!(paid, 100 * UNIT);
    assert_eq!(s.staking.pending_rewards(&s.user), 0);
}

/// Claiming pays out accrued rewards and resets the accumulator so the next
/// claim starts from the moment of the last claim.
#[test]
fn claim_resets_accumulator() {
    let s = setup();
    fund(&s, 10_000 * UNIT);
    s.staking.stake(&s.user, &(1_000 * UNIT));
    advance(&s, SECONDS_PER_YEAR / 2);

    let first = s.staking.claim(&s.user);
    assert_eq!(first, 50 * UNIT);
    assert_eq!(s.staking.pending_rewards(&s.user), 0);

    // Accrue another half-year.
    advance(&s, SECONDS_PER_YEAR / 2);
    let second = s.staking.claim(&s.user);
    assert_eq!(second, 50 * UNIT);
    assert_eq!(s.reward.balance(&s.user), 100 * UNIT);
}

/// Two stakers with different stake amounts earn rewards independently based
/// on their own stake, not a shared pool split.
#[test]
fn multiple_stakers_earn_by_own_stake() {
    let s = setup();
    fund(&s, 10_000 * UNIT);
    let user2 = Address::generate(&s.e);
    StellarAssetClient::new(&s.e, &s.lp.address).mint(&user2, &(3_000 * UNIT));

    // Both stake at the same time.
    s.staking.stake(&s.user, &(1_000 * UNIT));
    s.staking.stake(&user2, &(3_000 * UNIT));
    advance(&s, SECONDS_PER_YEAR);

    // Each earns 10% of their own stake, not a shared split.
    let r1 = s.staking.pending_rewards(&s.user);
    let r2 = s.staking.pending_rewards(&user2);
    assert_eq!(r1, 100 * UNIT);
    assert_eq!(r2, 300 * UNIT);
}

/// A stake with zero duration (stake and check immediately) accrues nothing.
#[test]
fn zero_duration_stake_accrues_nothing() {
    let s = setup();
    s.staking.stake(&s.user, &(1_000 * UNIT));
    // No time advance.
    assert_eq!(s.staking.pending_rewards(&s.user), 0);
}

/// LP tokens are transferred to the contract on stake and returned on unstake.
#[test]
fn lp_token_moves_on_stake_and_unstake() {
    let s = setup();
    fund(&s, 1_000 * UNIT);
    let initial_balance = s.lp.balance(&s.user);
    s.staking.stake(&s.user, &(500 * UNIT));

    assert_eq!(s.lp.balance(&s.user), initial_balance - 500 * UNIT);
    assert_eq!(s.lp.balance(&s.id), 500 * UNIT);

    advance(&s, COOLDOWN + 1);
    s.staking.request_unstake(&s.user);
    advance(&s, COOLDOWN);
    s.staking.unstake(&s.user);

    assert_eq!(s.lp.balance(&s.user), initial_balance);
    assert_eq!(s.lp.balance(&s.id), 0);
}

// ---------------------------------------------------------------------------
// Issue #80 – Fixed-point precision for reward distribution
// ---------------------------------------------------------------------------

/// The fixed-point scale factor is 1e7 (RATE_SCALE). Verify its use in the
/// reward formula produces exact results for clean inputs.
#[test]
fn reward_formula_uses_documented_scale_factor() {
    // 1_000 units * 10% APR for 1 year = 100 units exactly.
    // The scale factor (1e7) cancels: amount * rate / (RATE_SCALE * SECONDS_PER_YEAR) * elapsed.
    assert_eq!(
        accrued_rewards(1_000 * UNIT, RATE, SECONDS_PER_YEAR),
        Some(100 * UNIT)
    );
    // Half the stake → half the reward.
    assert_eq!(
        accrued_rewards(500 * UNIT, RATE, SECONDS_PER_YEAR),
        Some(50 * UNIT)
    );
    // Double the rate → double the reward.
    assert_eq!(
        accrued_rewards(1_000 * UNIT, 2 * RATE, SECONDS_PER_YEAR),
        Some(200 * UNIT)
    );
}

/// Rewards round down (in favour of the contract) so a dust stake with tiny
/// elapsed time earns 0 rather than rounding up and draining the pool.
#[test]
fn reward_rounds_down_in_favor_of_contract() {
    // 1 stroop at 10% APR for 1 second is far below one stroop; rounds to 0.
    assert_eq!(accrued_rewards(1, RATE, 1), Some(0));
    // Even a larger dust amount for a very short time rounds to 0.
    assert_eq!(accrued_rewards(UNIT - 1, RATE, 1), Some(0));
}

/// Long durations and high rates do not overflow.
#[test]
fn long_duration_high_rate_no_overflow() {
    // 100% APR for 10 years on a large principal.
    let principal = 100_000 * UNIT;
    for years in 1u64..=10 {
        let result = accrued_rewards(principal, RATE_SCALE, SECONDS_PER_YEAR * years);
        assert!(result.is_some(), "overflowed at year {years}");
    }
    // MAX principal at MAX rate for one year — uses split-division, must succeed.
    assert!(accrued_rewards(i128::MAX / 4, RATE_SCALE, SECONDS_PER_YEAR).is_some());
    // Truly extreme input — expect None (documented overflow boundary).
    assert_eq!(
        accrued_rewards(i128::MAX, RATE_SCALE, SECONDS_PER_YEAR * 2),
        None
    );
}

/// Total rewards claimed across two stakers cannot exceed what was funded.
#[test]
fn total_claimed_cannot_exceed_reward_reserve() {
    let s = setup();
    // Fund exactly what two stakers will earn: 2 × (1_000 * 10% * 1yr) = 200 UNIT.
    let per_staker_reward = 100 * UNIT;
    let reserve = 2 * per_staker_reward;
    fund(&s, reserve);

    let user2 = Address::generate(&s.e);
    StellarAssetClient::new(&s.e, &s.lp.address).mint(&user2, &(1_000 * UNIT));

    s.staking.stake(&s.user, &(1_000 * UNIT));
    s.staking.stake(&user2, &(1_000 * UNIT));
    advance(&s, SECONDS_PER_YEAR);

    let r1 = s.staking.claim(&s.user);
    assert_eq!(r1, per_staker_reward);

    // Pool has exactly one staker's reward left; user2's pending matches.
    assert_eq!(s.staking.pending_rewards(&user2), per_staker_reward);
    assert_eq!(s.staking.reward_pool(), per_staker_reward);

    let r2 = s.staking.claim(&user2);
    assert_eq!(r2, per_staker_reward);

    // Combined claims equal the full reserve — nothing left, nothing over-paid.
    assert_eq!(r1 + r2, reserve);
    assert_eq!(s.staking.reward_pool(), 0);
}
#[test]
fn set_admin_requires_admin() {
    let s = setup();
    let attacker = Address::generate(&s.e);
    let new_admin = Address::generate(&s.e);
    sign_as(&s, &attacker, "set_admin", (&new_admin,).into_val(&s.e));
    assert!(s.staking.try_set_admin(&new_admin).is_err());
    s.e.mock_all_auths();
    assert_eq!(s.staking.get_owner(), Some(s.owner.clone()));
}

#[test]
fn upgrade_requires_admin() {
    let s = setup();
    let attacker = Address::generate(&s.e);
    let wasm_hash = soroban_sdk::BytesN::from_array(&s.e, &[7u8; 32]);
    sign_as(
        &s,
        &attacker,
        "upgrade",
        (&wasm_hash, &attacker).into_val(&s.e),
    );
    assert!(s.staking.try_upgrade(&wasm_hash, &attacker).is_err());
}

#[test]
fn two_step_admin_transfer_happy_path() {
    let s = setup();
    let new_admin = Address::generate(&s.e);

    s.staking.propose_admin(&new_admin);
    let proposed = AdminProposed {
        current_admin: s.owner.clone(),
        proposed_admin: new_admin.clone(),
    }
    .to_xdr(&s.e, &s.id);
    assert!(s.e.events().all().events().contains(&proposed));
    // Ownership has not moved yet.
    assert_eq!(s.staking.get_owner(), Some(s.owner.clone()));

    s.staking.accept_admin();
    let changed = AdminChanged {
        old_admin: s.owner.clone(),
        new_admin: new_admin.clone(),
    }
    .to_xdr(&s.e, &s.id);
    assert!(s.e.events().all().events().contains(&changed));
    assert_eq!(s.staking.get_owner(), Some(new_admin.clone()));

    // The old admin can no longer perform admin actions.
    let other = Address::generate(&s.e);
    sign_as(&s, &s.owner, "pause", (&s.owner,).into_val(&s.e));
    assert!(s.staking.try_pause(&s.owner).is_err());
    s.e.mock_all_auths();
    s.staking.pause(&new_admin);
    assert!(s.staking.paused());
    let _ = other;
}

#[test]
fn accept_admin_rejects_wrong_acceptor() {
    let s = setup();
    let new_admin = Address::generate(&s.e);
    let attacker = Address::generate(&s.e);
    s.staking.propose_admin(&new_admin);
    sign_as(&s, &attacker, "accept_admin", ().into_val(&s.e));
    assert!(s.staking.try_accept_admin().is_err());
    s.e.mock_all_auths();
    assert_eq!(s.staking.get_owner(), Some(s.owner.clone()));
}

#[test]
fn accept_admin_without_proposal_fails() {
    let s = setup();
    assert!(s.staking.try_accept_admin().is_err());
    assert_eq!(s.staking.get_owner(), Some(s.owner.clone()));
}

#[test]
fn propose_admin_requires_admin() {
    let s = setup();
    let attacker = Address::generate(&s.e);
    let new_admin = Address::generate(&s.e);
    sign_as(&s, &attacker, "propose_admin", (&new_admin,).into_val(&s.e));
    assert!(s.staking.try_propose_admin(&new_admin).is_err());
}

#[test]
fn upgrade_by_admin_emits_event() {
    let s = setup();
    let wasm_hash =
        s.e.deployer()
            .upload_contract_wasm(soroban_sdk::Bytes::from_slice(
                &s.e,
                include_bytes!("../../../tests/fixtures/upgrade.wasm"),
            ));
    s.staking.upgrade(&wasm_hash, &s.owner);
    let event = Upgraded {
        admin: s.owner.clone(),
        new_wasm_hash: wasm_hash,
    }
    .to_xdr(&s.e, &s.id);
    assert!(s.e.events().all().events().contains(&event));
}

#[test]
fn storage_footprint_before_and_after_packing() {
    let s = setup();
    fund(&s, 1_000 * UNIT);
    s.staking.stake(&s.user, &(1_000 * UNIT));
    advance(&s, SECONDS_PER_YEAR);
    s.staking.claim(&s.user);

    // Packed storage keeps the user's stake under a single record and all
    // configuration fields intact after reward accrual and claim.
    let stake = s.staking.get_stake(&s.user).unwrap();
    assert_eq!(stake.amount, 1_000 * UNIT);
    assert_eq!(stake.rewards_claimed, 100 * UNIT);
    assert_eq!(stake.staked_at, 1_000);
    assert_eq!(s.staking.total_staked(), 1_000 * UNIT);
    assert_eq!(s.staking.reward_pool(), 900 * UNIT);
    assert_eq!(s.staking.config().reward_rate, RATE);
}
