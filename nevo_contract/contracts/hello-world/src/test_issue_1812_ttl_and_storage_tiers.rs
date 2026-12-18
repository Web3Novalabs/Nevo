#![cfg(test)]
//! TTL and storage-tier tests — issue #1812.
//!
//! Every persistent write goes through `put_persistent`, which extends the
//! entry to `PERSISTENT_TTL_EXTEND`. The test environment does not archive an
//! expired entry on read, so these tests assert the *remaining TTL* of each
//! entry a call writes (`get_ttl`): an entry written without an extension has
//! only the ledger's default minimum TTL (4,095 here) and fails the check.
//!
//! They also advance the ledger past `PERSISTENT_TTL_EXTEND` to show that a
//! pool used once per TTL window stays alive indefinitely, assert that the
//! crowdfunding token and `UNCLAIMED_FEES` live in instance storage (with
//! values written by the pre-#1812 contract still read and moved on the next
//! write), and that `upgrade` reads the admin from the tier `set_admin` writes.

use super::*;
use crate::test_support::{
    advance_almost_to_ttl_expiry, assert_extended, contract_err, create_token, instance_ttl,
    persistent_ttl, TTL_MARGIN_AFTER_ADVANCE,
};
use soroban_sdk::{
    testutils::{Address as _, Ledger as _},
    token::StellarAssetClient,
    Address, BytesN, Env, String, Symbol,
};

const GOAL: i128 = 1_000_000_000;
/// A funding window of 1,000 s (200 ledgers) keeps refund deadlines inside the
/// contract's allowed horizon.
const APPLICATION_DEADLINE: u64 = 1_000;

struct Fixture<'a> {
    client: ContractClient<'a>,
    contract_id: Address,
    admin: Address,
    token: Address,
    pool_id: u32,
}

fn setup(env: &Env) -> Fixture<'_> {
    env.mock_all_auths();
    let contract_id = env.register(Contract, ());
    let client = ContractClient::new(env, &contract_id);

    let admin = Address::generate(env);
    client.set_admin(&admin);
    let token = create_token(env, 0, &Address::generate(env));
    client.set_crowdfunding_token(&admin, &token);

    let pool_id = client.create_pool(
        &Address::generate(env),
        &String::from_str(env, "Long-lived pool"),
        &String::from_str(env, "Must stay usable"),
        &GOAL,
        &APPLICATION_DEADLINE,
    );
    Fixture { client, contract_id, admin, token, pool_id }
}

fn mint(env: &Env, token: &Address, to: &Address, amount: i128) {
    StellarAssetClient::new(env, token).mint(to, &amount);
}

fn sym(env: &Env, name: &str) -> Symbol {
    Symbol::new(env, name)
}

// ── the measurement itself ──────────────────────────────────────────────────

/// Control: the TTL reading follows ledger time, so a pool left untouched for
/// almost a full window is about to lapse. This is what the tests below rely on.
#[test]
fn test_remaining_ttl_shrinks_as_the_ledger_advances() {
    let env = Env::default();
    let f = setup(&env);
    assert_extended(&env, &f.contract_id, "the pool", &f.pool_id);

    advance_almost_to_ttl_expiry(&env);

    let remaining = persistent_ttl(&env, &f.contract_id, &f.pool_id);
    assert_eq!(remaining, TTL_MARGIN_AFTER_ADVANCE);
    assert!(remaining < PERSISTENT_TTL_THRESHOLD);
}

// ── long-lived pools ────────────────────────────────────────────────────────

/// A pool used at least once per TTL window outlives several multiples of
/// `PERSISTENT_TTL_EXTEND`: each use renews the pool, the donor's entries and
/// the contract instance, and the data is intact at the end.
#[test]
fn test_pool_stays_usable_across_several_ttl_windows() {
    let env = Env::default();
    let f = setup(&env);
    let donor = Address::generate(&env);
    mint(&env, &f.token, &donor, 10_000);
    let contribution_key = (f.pool_id, "contribution", donor.clone());

    let mut expected: i128 = 0;
    for _ in 0..4 {
        advance_almost_to_ttl_expiry(&env);
        // The window is nearly over for everything written so far...
        assert!(persistent_ttl(&env, &f.contract_id, &f.pool_id) < PERSISTENT_TTL_THRESHOLD);
        assert!(instance_ttl(&env, &f.contract_id) < INSTANCE_TTL_THRESHOLD);

        f.client.donate_with_token(&f.pool_id, &donor, &f.token, &100i128);
        expected += 100;

        // ...and one call renews it all.
        assert_extended(&env, &f.contract_id, "the pool", &f.pool_id);
        assert_extended(&env, &f.contract_id, "the contribution", &contribution_key);
        assert_eq!(instance_ttl(&env, &f.contract_id), INSTANCE_TTL_EXTEND);
    }

    // More than 3 x PERSISTENT_TTL_EXTEND has passed in total.
    assert!(env.ledger().sequence() > 3 * PERSISTENT_TTL_EXTEND);
    assert_eq!(f.client.get_total_raised(&f.pool_id), expected);
    assert_eq!(f.client.get_contribution(&f.pool_id, &donor), expected);
    assert_eq!(f.client.get_donor_count(&f.pool_id), 1);
    assert_eq!(f.client.get_crowdfunding_token(), f.token);
}

// ── every write path extends the TTL ────────────────────────────────────────

#[test]
fn test_create_pool_extends_ttl() {
    let env = Env::default();
    let f = setup(&env);
    assert_extended(&env, &f.contract_id, "the pool", &f.pool_id);
}

/// `donate_with_token` used to write the donor flag, the donor count and the
/// contribution without extending any of them.
#[test]
fn test_donate_with_token_extends_every_entry_it_writes() {
    let env = Env::default();
    let f = setup(&env);
    let donor = Address::generate(&env);
    mint(&env, &f.token, &donor, 1_000);

    f.client.donate_with_token(&f.pool_id, &donor, &f.token, &250i128);

    let id = &f.contract_id;
    assert_extended(&env, id, "the pool", &f.pool_id);
    assert_extended(&env, id, "the contribution", &(f.pool_id, "contribution", donor.clone()));
    assert_extended(&env, id, "the donor flag", &(f.pool_id, "donor", donor.clone()));
    assert_extended(&env, id, "the lifetime flag", &(f.pool_id, "ever", donor.clone()));
    assert_extended(&env, id, "the donor count", &(f.pool_id, "d_count"));
    assert_extended(&env, id, "the lifetime count", &(f.pool_id, "l_count"));
}

#[test]
fn test_refund_extends_every_entry_it_writes() {
    let env = Env::default();
    let f = setup(&env);
    let donor_a = Address::generate(&env);
    let donor_b = Address::generate(&env);
    mint(&env, &f.token, &donor_a, 1_000);
    mint(&env, &f.token, &donor_b, 1_000);
    f.client.donate_with_token(&f.pool_id, &donor_a, &f.token, &100i128);
    f.client.donate_with_token(&f.pool_id, &donor_b, &f.token, &100i128);

    // An explicit refund deadline lets the refund window open once the ledger
    // has advanced; then run every entry written so far down to almost nothing
    // so only a write by `refund_donation` can renew them.
    f.client.set_pool_deadline(&f.pool_id, &(env.ledger().sequence() + 300));
    advance_almost_to_ttl_expiry(&env);
    let id = &f.contract_id;
    let contribution_a = (f.pool_id, "contribution", donor_a.clone());
    assert_eq!(persistent_ttl(&env, id, &contribution_a), TTL_MARGIN_AFTER_ADVANCE);
    assert_eq!(persistent_ttl(&env, id, &(f.pool_id, "d_count")), TTL_MARGIN_AFTER_ADVANCE);

    f.client.refund_donation(&f.pool_id, &donor_a, &f.token);

    assert_extended(&env, id, "the pool", &f.pool_id);
    assert_extended(&env, id, "the zeroed contribution", &contribution_a);
    assert_extended(&env, id, "the donor count", &(f.pool_id, "d_count"));
    assert_eq!(f.client.get_donor_count(&f.pool_id), 1);
}

#[test]
fn test_set_pool_token_extends_ttl() {
    let env = Env::default();
    let f = setup(&env);
    let pool_token = create_token(&env, 0, &Address::generate(&env));
    f.client.set_pool_token(&f.pool_id, &pool_token);

    assert_extended(
        &env,
        &f.contract_id,
        "the pool token",
        &(sym(&env, POOL_TOKEN_PREFIX), f.pool_id),
    );
}

#[test]
fn test_register_school_extends_ttl() {
    let env = Env::default();
    let f = setup(&env);
    let school = Address::generate(&env);
    f.client.register_school(&school, &BytesN::from_array(&env, &[7u8; 32]));

    assert_extended(
        &env,
        &f.contract_id,
        "the school registration",
        &(sym(&env, SCHOOL_REG_PREFIX), school),
    );
}

#[test]
fn test_request_emergency_withdraw_extends_ttl() {
    let env = Env::default();
    let f = setup(&env);
    f.client.request_emergency_withdraw(&f.admin, &f.pool_id, &f.token, &500i128);

    assert_extended(
        &env,
        &f.contract_id,
        "the withdrawal request",
        &(sym(&env, EMERGENCY_WITHDRAWAL_PREFIX), f.pool_id),
    );
}

#[test]
fn test_set_pool_deadline_extends_ttl() {
    let env = Env::default();
    let f = setup(&env);
    f.client.set_pool_deadline(&f.pool_id, &(env.ledger().sequence() + 300));

    assert_extended(
        &env,
        &f.contract_id,
        "the refund deadline",
        &(sym(&env, POOL_DEADLINE_PREFIX), f.pool_id),
    );
}

#[test]
fn test_setup_application_milestones_extends_ttl() {
    use crate::test_issue_1469_milestone_setup_panics::setup_approved_application;

    let env = Env::default();
    env.mock_all_auths();
    let (client, pool_id, student, _school) = setup_approved_application(&env, 600_000);
    let milestones = soroban_sdk::vec![
        &env,
        Milestone { amount: 200_000 },
        Milestone { amount: 400_000 },
    ];
    client.setup_application_milestones(&pool_id, &student, &milestones);

    assert_extended(
        &env,
        &client.address,
        "the milestones",
        &(sym(&env, MILESTONES_PREFIX), pool_id, student),
    );
}

#[test]
fn test_apply_to_pool_extends_ttl() {
    let env = Env::default();
    let f = setup(&env);
    let student = Address::generate(&env);
    f.client.apply_to_pool(&f.pool_id, &student, &String::from_str(&env, "please"));

    let id = &f.contract_id;
    assert_extended(
        &env,
        id,
        "the applicant marker",
        &(sym(&env, APPLICANT_PREFIX), f.pool_id, student),
    );
    assert_extended(
        &env,
        id,
        "the application count",
        &(sym(&env, APPLICATION_COUNT_PREFIX), f.pool_id),
    );
}

// ── instance tier ───────────────────────────────────────────────────────────

fn instance_has(env: &Env, contract_id: &Address, key: &str) -> bool {
    env.as_contract(contract_id, || {
        env.storage().instance().has(&Symbol::new(env, key))
    })
}

fn persistent_has(env: &Env, contract_id: &Address, key: &str) -> bool {
    env.as_contract(contract_id, || {
        env.storage().persistent().has(&Symbol::new(env, key))
    })
}

#[test]
fn test_crowdfunding_token_lives_in_instance_storage() {
    let env = Env::default();
    let f = setup(&env);

    assert!(instance_has(&env, &f.contract_id, CROWDFUNDING_TOKEN_KEY));
    assert!(!persistent_has(&env, &f.contract_id, CROWDFUNDING_TOKEN_KEY));
}

#[test]
fn test_unclaimed_fees_live_in_instance_storage() {
    let env = Env::default();
    let f = setup(&env);
    f.client.set_creation_fee(&f.admin, &40i128);
    let creator = Address::generate(&env);
    mint(&env, &f.token, &creator, 40);

    f.client.create_pool_with_fee(
        &creator,
        &String::from_str(&env, "Fee pool"),
        &String::from_str(&env, "Pays a fee"),
        &GOAL,
        &APPLICATION_DEADLINE,
        &f.token,
    );

    assert_eq!(f.client.get_unclaimed_fees(), 40i128);
    assert!(instance_has(&env, &f.contract_id, UNCLAIMED_FEES));
    assert!(!persistent_has(&env, &f.contract_id, UNCLAIMED_FEES));
}

/// The instance is renewed by ordinary pool activity, not only by `set_admin`
/// and `create_pool`, so config held there outlives a long-lived pool.
#[test]
fn test_pool_activity_renews_the_instance() {
    let env = Env::default();
    let f = setup(&env);
    let donor = Address::generate(&env);
    mint(&env, &f.token, &donor, 1_000);

    advance_almost_to_ttl_expiry(&env);
    assert!(instance_ttl(&env, &f.contract_id) < INSTANCE_TTL_THRESHOLD);

    f.client.donate_with_token(&f.pool_id, &donor, &f.token, &10i128);

    assert_eq!(instance_ttl(&env, &f.contract_id), INSTANCE_TTL_EXTEND);
}

// ── migration of pre-#1812 persistent values ────────────────────────────────

/// Simulate the pre-#1812 layout: the value sits under the same key in
/// persistent storage and not in instance storage.
fn seed_legacy<V: soroban_sdk::IntoVal<Env, soroban_sdk::Val>>(
    env: &Env,
    contract_id: &Address,
    key: &str,
    value: &V,
) {
    env.as_contract(contract_id, || {
        env.storage().instance().remove(&Symbol::new(env, key));
        env.storage().persistent().set(&Symbol::new(env, key), value);
    });
}

#[test]
fn test_legacy_persistent_crowdfunding_token_is_still_read() {
    let env = Env::default();
    let f = setup(&env);
    let legacy_token = create_token(&env, 0, &Address::generate(&env));
    seed_legacy(&env, &f.contract_id, CROWDFUNDING_TOKEN_KEY, &legacy_token);

    assert_eq!(f.client.get_crowdfunding_token(), legacy_token);

    // A donation (which resolves the token) works against the legacy value.
    let donor = Address::generate(&env);
    mint(&env, &legacy_token, &donor, 100);
    f.client.donate_with_token(&f.pool_id, &donor, &legacy_token, &100i128);
    assert_eq!(f.client.get_total_raised(&f.pool_id), 100);
}

#[test]
fn test_next_write_moves_legacy_crowdfunding_token_to_instance() {
    let env = Env::default();
    let f = setup(&env);
    let legacy_token = create_token(&env, 0, &Address::generate(&env));
    seed_legacy(&env, &f.contract_id, CROWDFUNDING_TOKEN_KEY, &legacy_token);

    let new_token = create_token(&env, 0, &Address::generate(&env));
    f.client.set_crowdfunding_token(&f.admin, &new_token);

    assert_eq!(f.client.get_crowdfunding_token(), new_token);
    assert!(instance_has(&env, &f.contract_id, CROWDFUNDING_TOKEN_KEY));
    assert!(
        !persistent_has(&env, &f.contract_id, CROWDFUNDING_TOKEN_KEY),
        "the legacy persistent entry must be removed by the migration"
    );
}

#[test]
fn test_legacy_unclaimed_fees_are_read_and_then_migrated_on_next_fee() {
    let env = Env::default();
    let f = setup(&env);
    seed_legacy(&env, &f.contract_id, UNCLAIMED_FEES, &500i128);
    assert_eq!(f.client.get_unclaimed_fees(), 500i128);

    f.client.set_creation_fee(&f.admin, &40i128);
    let creator = Address::generate(&env);
    mint(&env, &f.token, &creator, 40);
    f.client.create_pool_with_fee(
        &creator,
        &String::from_str(&env, "Fee pool"),
        &String::from_str(&env, "Pays a fee"),
        &GOAL,
        &APPLICATION_DEADLINE,
        &f.token,
    );

    assert_eq!(f.client.get_unclaimed_fees(), 540i128, "legacy balance is kept");
    assert!(instance_has(&env, &f.contract_id, UNCLAIMED_FEES));
    assert!(!persistent_has(&env, &f.contract_id, UNCLAIMED_FEES));
}

// ── admin is read from the tier set_admin writes ────────────────────────────

/// `upgrade` used to read the admin from persistent storage while `set_admin`
/// writes it to instance storage, so it always failed with `AdminNotSet`.
/// With the admin read from instance storage a stranger is `UnauthorizedAdmin`.
#[test]
fn test_upgrade_finds_the_admin_set_by_set_admin() {
    let env = Env::default();
    let f = setup(&env);
    let stranger = Address::generate(&env);

    assert_eq!(
        f.client.try_upgrade(&stranger, &BytesN::from_array(&env, &[1u8; 32])),
        Err(Ok(contract_err(ContractError::UnauthorizedAdmin)))
    );
}
