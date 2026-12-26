//! Issue #1680 — property-based tests for the pool accounting invariants.
//!
//! Random operation sequences run against several pools that share one token,
//! and the invariants are checked after every step:
//!
//! 1. the contract's token balance covers what it owes: each pool's unclaimed
//!    funds plus the unclaimed protocol fees;
//! 2. no pool has a negative `collected`, or claims above it;
//! 3. each pool's recorded contributions equal its inflows minus its refunds.
//!
//! Some sequences break invariant 1 because of bugs that have their own issues:
//!
//! - #1646: claimed funds show up again as withdrawable surplus;
//! - #1666: an emergency withdrawal does not reduce `collected`;
//! - #1807: an emergency withdrawal can exceed the pool's own funds;
//! - #1819: a refund can exceed what a surplus withdrawal left in the pool.
//!
//! `invariants_hold_outside_known_bugs` skips exactly those steps and runs in
//! CI. `invariants_hold_for_all_sequences` skips nothing and is ignored until
//! they are fixed. Whoever fixes one should remove its check in `known_bug`,
//! and drop the `#[ignore]` once none are left.
//!
//! Donations go through `donate_with_token`, because `donate` credits a pool
//! without moving tokens (#1645).

use super::test_claim_support::approve_for_amount;
use super::*;
use core::cell::RefCell;
use proptest::{
    prelude::*,
    test_runner::{RngAlgorithm, TestRng, TestRunner},
};
use soroban_sdk::{
    testutils::{Address as _, EnvTestConfig, Ledger},
    token::{Client as TokenClient, StellarAssetClient},
};
use std::{collections::BTreeSet, vec::Vec};

/// Fixed, so every run generates the same sequences.
const SEED: [u8; 32] = *b"nevo pool accounting invariants!";
const CASES: u32 = 64;
const MAX_OPS: usize = 50;

/// Donors, and students per pool.
const ACTORS: usize = 3;
const SECS_PER_LEDGER: u64 = 5;
/// Funding deadline of each pool, in ledgers. The first pool becomes refundable
/// within a typical sequence while the second still takes donations.
const FUNDING_LEDGERS: [u32; 2] = [5_000, 500_000];

#[derive(Clone, Debug)]
enum Op {
    Donate {
        pool: usize,
        donor: usize,
        amount: i128,
    },
    Refund {
        pool: usize,
        donor: usize,
    },
    Approve {
        pool: usize,
        student: usize,
        amount: i128,
    },
    Claim {
        pool: usize,
        student: usize,
        amount: i128,
    },
    WithdrawSurplus {
        pool: usize,
    },
    RequestEmergency {
        pool: usize,
        amount: i128,
    },
    ExecuteEmergency {
        pool: usize,
    },
    ClaimFees,
    AdvanceLedgers(u32),
}

impl Op {
    fn name(&self) -> &'static str {
        match self {
            Op::Donate { .. } => "donate",
            Op::Refund { .. } => "refund",
            Op::Approve { .. } => "approve",
            Op::Claim { .. } => "claim",
            Op::WithdrawSurplus { .. } => "withdraw_surplus",
            Op::RequestEmergency { .. } => "request_emergency",
            Op::ExecuteEmergency { .. } => "execute_emergency",
            Op::ClaimFees => "claim_fees",
            Op::AdvanceLedgers(_) => "advance_ledgers",
        }
    }
}

fn op() -> impl Strategy<Value = Op> {
    let pool = 0..FUNDING_LEDGERS.len();
    let actor = 0..ACTORS;
    let amount = 1..=2_000i128;
    prop_oneof![
        5 => (pool.clone(), actor.clone(), amount.clone())
            .prop_map(|(pool, donor, amount)| Op::Donate { pool, donor, amount }),
        3 => (pool.clone(), actor.clone()).prop_map(|(pool, donor)| Op::Refund { pool, donor }),
        3 => (pool.clone(), actor.clone(), amount.clone())
            .prop_map(|(pool, student, amount)| Op::Approve { pool, student, amount }),
        4 => (pool.clone(), actor, amount.clone())
            .prop_map(|(pool, student, amount)| Op::Claim { pool, student, amount }),
        2 => pool.clone().prop_map(|pool| Op::WithdrawSurplus { pool }),
        2 => (pool.clone(), amount)
            .prop_map(|(pool, amount)| Op::RequestEmergency { pool, amount }),
        2 => pool.prop_map(|pool| Op::ExecuteEmergency { pool }),
        1 => Just(Op::ClaimFees),
        3 => (1_000..=15_000u32).prop_map(Op::AdvanceLedgers),
    ]
}

struct PoolModel {
    id: u32,
    students: Vec<Address>,
    /// Donated and refunded totals, counted outside the contract.
    inflows: i128,
    refunds: i128,
    /// Paid out by an emergency withdrawal, which `collected` misses (#1666).
    emergency_out: i128,
}

struct Harness {
    env: Env,
    client: ContractClient<'static>,
    admin: Address,
    school: Address,
    token: Address,
    donors: Vec<Address>,
    pools: Vec<PoolModel>,
    skip_known_bugs: bool,
}

impl Harness {
    fn new(skip_known_bugs: bool) -> Self {
        // One snapshot file per generated case would be noise.
        let env = Env::new_with_config(EnvTestConfig {
            capture_snapshot_at_drop: false,
        });
        env.mock_all_auths();
        // Keep entries alive however far a sequence advances the ledger; TTLs
        // are not under test here.
        env.ledger()
            .with_mut(|ledger| ledger.min_persistent_entry_ttl = 2_000_000);

        let client = ContractClient::new(&env, &env.register(Contract, ()));
        let admin = Address::generate(&env);
        client.set_admin(&admin);
        let school = Address::generate(&env);
        client.register_school(&school, &BytesN::from_array(&env, &[1; 32]));
        let token = env
            .register_stellar_asset_contract_v2(Address::generate(&env))
            .address();
        client.set_crowdfunding_token(&admin, &token);

        let donors: Vec<Address> = (0..ACTORS).map(|_| Address::generate(&env)).collect();
        for donor in &donors {
            StellarAssetClient::new(&env, &token).mint(donor, &1_000_000);
        }

        let pools = FUNDING_LEDGERS
            .iter()
            .map(|ledgers| {
                let id = client.create_pool_for_school(
                    &Address::generate(&env),
                    &String::from_str(&env, "Pool"),
                    &String::from_str(&env, "Description"),
                    &1_000_000,
                    &school,
                    &(u64::from(*ledgers) * SECS_PER_LEDGER),
                );
                client.set_pool_deadline(&id, &(env.ledger().sequence() + ledgers));
                PoolModel {
                    id,
                    students: (0..ACTORS).map(|_| Address::generate(&env)).collect(),
                    inflows: 0,
                    refunds: 0,
                    emergency_out: 0,
                }
            })
            .collect();

        Self {
            env,
            client,
            admin,
            school,
            token,
            donors,
            pools,
            skip_known_bugs,
        }
    }

    fn collected(&self, pool: usize) -> i128 {
        self.client.get_total_raised(&self.pools[pool].id)
    }

    fn claimed(&self, pool: usize) -> i128 {
        self.env.as_contract(&self.client.address, || {
            pool_claimed(&self.env, self.pools[pool].id)
        })
    }

    /// Funds the pool still holds for its students, donors and sponsor.
    fn owed(&self, pool: usize) -> i128 {
        let mut owed = self.collected(pool) - self.claimed(pool);
        if self.skip_known_bugs {
            owed -= self.pools[pool].emergency_out;
        }
        owed
    }

    /// Whether `op` would hit one of the bugs listed in the module docs.
    fn known_bug(&self, op: &Op) -> bool {
        match *op {
            Op::Donate { .. } | Op::Approve { .. } | Op::ClaimFees | Op::AdvanceLedgers(_) => false,
            // #1666: the pool's books are wrong from here on.
            Op::Refund { pool, .. }
            | Op::Claim { pool, .. }
            | Op::WithdrawSurplus { pool }
            | Op::RequestEmergency { pool, .. }
            | Op::ExecuteEmergency { pool }
                if self.pools[pool].emergency_out > 0 =>
            {
                true
            }
            // #1819
            Op::Refund { pool, donor } => {
                let contribution = self
                    .client
                    .get_contribution(&self.pools[pool].id, &self.donors[donor]);
                contribution > self.collected(pool)
            }
            // #1646
            Op::WithdrawSurplus { pool } => self.claimed(pool) > 0,
            // #1807: checked again on execution, as the pool may have shrunk.
            Op::RequestEmergency { pool, amount } => amount > self.owed(pool),
            Op::ExecuteEmergency { pool } => self
                .client
                .try_get_emergency_withdrawal(&self.pools[pool].id)
                .is_ok_and(|request| request.unwrap().amount > self.owed(pool)),
            Op::Claim { .. } => false,
        }
    }

    /// Run `op`, returning whether the contract accepted it. Rejections are
    /// fine: the invariants have to hold either way.
    fn apply(&mut self, op: &Op) -> bool {
        let client = &self.client;
        match *op {
            Op::Donate {
                pool,
                donor,
                amount,
            } => {
                let model = &mut self.pools[pool];
                let accepted = client
                    .try_donate_with_token(&model.id, &self.donors[donor], &self.token, &amount)
                    .is_ok();
                if accepted {
                    model.inflows += amount;
                }
                accepted
            }
            Op::Refund { pool, donor } => {
                let model = &mut self.pools[pool];
                let donor = &self.donors[donor];
                let before = TokenClient::new(&self.env, &self.token).balance(donor);
                let accepted = client
                    .try_refund_donation(&model.id, donor, &self.token)
                    .is_ok();
                // What the donor received, not what the contract recorded.
                model.refunds += TokenClient::new(&self.env, &self.token).balance(donor) - before;
                accepted
            }
            Op::Approve {
                pool,
                student,
                amount,
            } => {
                let model = &self.pools[pool];
                let student = &model.students[student];
                let applied = client
                    .try_apply_to_pool(&model.id, student, &String::from_str(&self.env, "app"))
                    .is_ok();
                if applied {
                    approve_for_amount(&self.env, client, model.id, &self.school, student, amount);
                }
                applied
            }
            Op::Claim {
                pool,
                student,
                amount,
            } => {
                let model = &self.pools[pool];
                client
                    .try_claim_funds(&model.students[student], &model.id, &amount, &self.token)
                    .is_ok()
            }
            Op::WithdrawSurplus { pool } => client
                .try_withdraw_unallocated_funds(&self.pools[pool].id, &self.token)
                .is_ok(),
            Op::RequestEmergency { pool, amount } => client
                .try_request_emergency_withdraw(
                    &self.admin,
                    &self.pools[pool].id,
                    &self.token,
                    &amount,
                )
                .is_ok(),
            Op::ExecuteEmergency { pool } => {
                let model = &mut self.pools[pool];
                let before = TokenClient::new(&self.env, &self.token).balance(&self.admin);
                let accepted = client.try_execute_emergency_withdraw(&model.id).is_ok();
                model.emergency_out +=
                    TokenClient::new(&self.env, &self.token).balance(&self.admin) - before;
                accepted
            }
            Op::ClaimFees => client
                .try_claim_protocol_fees(&self.admin, &self.token)
                .is_ok(),
            Op::AdvanceLedgers(ledgers) => {
                self.env.ledger().with_mut(|ledger| {
                    ledger.sequence_number += ledgers;
                    ledger.timestamp += u64::from(ledgers) * SECS_PER_LEDGER;
                });
                true
            }
        }
    }

    fn check_invariants(&self) -> Result<(), TestCaseError> {
        let mut obligations = self.client.get_unclaimed_fees();
        for (index, pool) in self.pools.iter().enumerate() {
            let collected = self.collected(index);
            let claimed = self.claimed(index);
            prop_assert!(collected >= 0, "pool {index}: collected is {collected}");
            prop_assert!(
                claimed <= collected,
                "pool {index}: claimed {claimed} of {collected} collected"
            );

            let contributions: i128 = self
                .donors
                .iter()
                .map(|donor| self.client.get_contribution(&pool.id, donor))
                .sum();
            prop_assert_eq!(
                contributions,
                pool.inflows - pool.refunds,
                "pool {}: contributions differ from inflows minus refunds",
                index
            );

            obligations += self.owed(index);
        }

        let balance = TokenClient::new(&self.env, &self.token).balance(&self.client.address);
        prop_assert!(
            balance >= obligations,
            "contract holds {balance} but owes {obligations}"
        );
        Ok(())
    }
}

/// Run the suite and return the names of the operations that succeeded at
/// least once.
fn run(skip_known_bugs: bool) -> BTreeSet<&'static str> {
    let succeeded = RefCell::new(BTreeSet::new());
    let config = ProptestConfig {
        cases: CASES,
        failure_persistence: None,
        ..ProptestConfig::default()
    };
    let rng = TestRng::from_seed(RngAlgorithm::ChaCha, &SEED);

    TestRunner::new_with_rng(config, rng)
        .run(&prop::collection::vec(op(), 10..=MAX_OPS), |ops| {
            let mut harness = Harness::new(skip_known_bugs);
            for op in &ops {
                if skip_known_bugs && harness.known_bug(op) {
                    continue;
                }
                if harness.apply(op) {
                    succeeded.borrow_mut().insert(op.name());
                }
                harness.check_invariants()?;
            }
            Ok(())
        })
        .unwrap_or_else(|failure| panic!("{failure}"));

    succeeded.into_inner()
}

#[test]
fn invariants_hold_outside_known_bugs() {
    let succeeded = run(true);

    // Guard against a suite that passes because the contract rejects everything.
    for name in [
        "donate",
        "refund",
        "approve",
        "claim",
        "withdraw_surplus",
        "request_emergency",
        "execute_emergency",
        "claim_fees",
    ] {
        assert!(succeeded.contains(name), "{name} never succeeded");
    }
}

#[test]
#[ignore = "fails until #1646, #1666, #1807 and #1819 are fixed"]
fn invariants_hold_for_all_sequences() {
    run(false);
}
