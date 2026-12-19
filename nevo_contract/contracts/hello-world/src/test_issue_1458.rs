#![cfg(test)]
//! Issues #1458 and #1809 — `get_donor_count` after a full `refund_donation`.
//!
//! #1458 reported that the donor flag and `d_count` were set on the first
//! donation and never cleared, so the count stayed at its peak after every
//! donor refunded. #1809 fixed it: a full refund removes the donor flag and
//! decrements the count, so `get_donor_count` is the number of donors that
//! currently have funds in the pool. `get_lifetime_donor_count` keeps the
//! number of distinct donors who ever contributed.

use super::*;
use crate::test_support::create_token;
use soroban_sdk::{
    testutils::{Address as _, Events as _, Ledger as _},
    token::StellarAssetClient,
    Address, Env, IntoVal, String, Val, Vec,
};

const START_SEQUENCE: u32 = 10;
/// The pool's application window is 100 s, which is 20 ledgers at 5 s each.
const APPLICATION_DEADLINE_SECS: u64 = 100;
/// Refund deadline: the first ledger at which the funding window has closed.
const REFUND_DEADLINE: u32 = START_SEQUENCE + 20;
/// First ledger at which `refund_donation` succeeds.
const PAST_GRACE: u32 = REFUND_DEADLINE + REFUND_GRACE_PERIOD_LEDGERS + 1;

/// Registers the contract, a pool with an early ledger deadline and a token
/// that is both the pool token and the platform crowdfunding token.
fn setup(env: &Env) -> (ContractClient<'_>, u32, Address) {
    env.mock_all_auths();
    env.ledger().set_sequence_number(START_SEQUENCE);
    let contract_id = env.register(Contract, ());
    let client = ContractClient::new(env, &contract_id);

    let token = create_token(env, 0, &Address::generate(env));

    let pool_id = client.create_pool(
        &Address::generate(env),
        &String::from_str(env, "Issue 1809 Pool"),
        &String::from_str(env, "Donor count after refund"),
        &10_000_000i128,
        &APPLICATION_DEADLINE_SECS,
    );
    client.set_pool_deadline(&pool_id, &REFUND_DEADLINE);
    client.set_pool_token(&pool_id, &token);

    let admin = Address::generate(env);
    client.set_admin(&admin);
    client.set_crowdfunding_token(&admin, &token);

    (client, pool_id, token)
}

fn funded_donor(env: &Env, token: &Address, amount: i128) -> Address {
    let donor = Address::generate(env);
    StellarAssetClient::new(env, token).mint(&donor, &amount);
    donor
}

/// Issue #1458, test 1 — fixed by #1809.
///
/// A single donor contributes and then fully refunds: the current count drops
/// to 0 while the lifetime count stays at 1.
#[test]
fn test_donor_count_drops_after_full_refund() {
    let env = Env::default();
    let (client, pool_id, token) = setup(&env);
    let donor = funded_donor(&env, &token, 1_000_000);

    client.donate_with_token(&pool_id, &donor, &token, &500_000i128);
    assert_eq!(client.get_donor_count(&pool_id), 1);

    env.ledger().set_sequence_number(PAST_GRACE);
    client.refund_donation(&pool_id, &donor, &token);

    assert_eq!(client.get_donor_count(&pool_id), 0);
    assert_eq!(client.get_lifetime_donor_count(&pool_id), 1);
}

/// Issue #1458, test 2 — fixed by #1809.
///
/// Two donors both fully refund: the count follows each refund down to 0.
#[test]
fn test_donor_count_is_zero_after_all_donors_refunded() {
    let env = Env::default();
    let (client, pool_id, token) = setup(&env);
    let donor_a = funded_donor(&env, &token, 500_000);
    let donor_b = funded_donor(&env, &token, 500_000);

    client.donate_with_token(&pool_id, &donor_a, &token, &400_000i128);
    client.donate_with_token(&pool_id, &donor_b, &token, &300_000i128);
    assert_eq!(client.get_donor_count(&pool_id), 2);

    env.ledger().set_sequence_number(PAST_GRACE);

    client.refund_donation(&pool_id, &donor_a, &token);
    assert_eq!(client.get_donor_count(&pool_id), 1);

    client.refund_donation(&pool_id, &donor_b, &token);
    assert_eq!(client.get_donor_count(&pool_id), 0);
    assert_eq!(client.get_lifetime_donor_count(&pool_id), 2);
}

/// Issue #1458, test 3 — fixed by #1809.
///
/// `get_contribution` and `get_donor_count` agree after a full refund: both
/// report that the donor no longer has funds in the pool.
#[test]
fn test_contribution_and_donor_count_agree_after_refund() {
    let env = Env::default();
    let (client, pool_id, token) = setup(&env);
    let donor = funded_donor(&env, &token, 1_000_000);

    client.donate_with_token(&pool_id, &donor, &token, &750_000i128);
    assert_eq!(client.get_contribution(&pool_id, &donor), 750_000i128);
    assert_eq!(client.get_donor_count(&pool_id), 1);

    env.ledger().set_sequence_number(PAST_GRACE);
    client.refund_donation(&pool_id, &donor, &token);

    assert_eq!(client.get_contribution(&pool_id, &donor), 0i128);
    assert_eq!(client.get_donor_count(&pool_id), 0);
}

/// Issue #1809: donate -> refund -> donate counts the donor as current again,
/// but only once in the lifetime count.
#[test]
fn test_donate_refund_donate_counts_current_donor_but_not_a_new_lifetime_donor() {
    let env = Env::default();
    let (client, pool_id, token) = setup(&env);
    let donor = funded_donor(&env, &token, 1_000_000);

    client.donate_with_token(&pool_id, &donor, &token, &400_000i128);
    assert_eq!(client.get_donor_count(&pool_id), 1);
    assert_eq!(client.get_lifetime_donor_count(&pool_id), 1);

    env.ledger().set_sequence_number(PAST_GRACE);
    client.refund_donation(&pool_id, &donor, &token);
    assert_eq!(client.get_donor_count(&pool_id), 0);

    // The pool is past its deadline, so reopen the funding window by moving
    // the deadline forward before the re-donation.
    client.set_pool_deadline(&pool_id, &(PAST_GRACE + 100_000));
    client.donate_with_token(&pool_id, &donor, &token, &250_000i128);

    assert_eq!(client.get_donor_count(&pool_id), 1);
    assert_eq!(client.get_lifetime_donor_count(&pool_id), 1);
    assert_eq!(client.get_contribution(&pool_id, &donor), 250_000i128);
}

/// Several donations by the same donor count once, and a second donor's refund
/// does not affect the first donor.
#[test]
fn test_repeat_donations_count_once_and_refunds_are_independent() {
    let env = Env::default();
    let (client, pool_id, token) = setup(&env);
    let donor_a = funded_donor(&env, &token, 1_000_000);
    let donor_b = funded_donor(&env, &token, 1_000_000);

    client.donate_with_token(&pool_id, &donor_a, &token, &100_000i128);
    client.donate_with_token(&pool_id, &donor_a, &token, &100_000i128);
    client.donate_with_token(&pool_id, &donor_b, &token, &100_000i128);
    assert_eq!(client.get_donor_count(&pool_id), 2);

    env.ledger().set_sequence_number(PAST_GRACE);
    client.refund_donation(&pool_id, &donor_b, &token);

    assert_eq!(client.get_donor_count(&pool_id), 1);
    assert_eq!(client.get_contribution(&pool_id, &donor_a), 200_000i128);
}

/// A second refund by the same donor is rejected and must not decrement the
/// count again.
#[test]
fn test_second_refund_does_not_decrement_count_again() {
    let env = Env::default();
    let (client, pool_id, token) = setup(&env);
    let donor_a = funded_donor(&env, &token, 1_000_000);
    let donor_b = funded_donor(&env, &token, 1_000_000);

    client.donate_with_token(&pool_id, &donor_a, &token, &100_000i128);
    client.donate_with_token(&pool_id, &donor_b, &token, &100_000i128);

    env.ledger().set_sequence_number(PAST_GRACE);
    client.refund_donation(&pool_id, &donor_a, &token);
    assert_eq!(client.get_donor_count(&pool_id), 1);

    assert_eq!(
        client.try_refund_donation(&pool_id, &donor_a, &token),
        Err(Ok(crate::test_support::contract_err(
            ContractError::NoContributionToRefund
        )))
    );
    assert_eq!(client.get_donor_count(&pool_id), 1);
}

/// The refund event carries the updated donor count as its third field.
#[test]
fn test_refund_event_includes_updated_donor_count() {
    let env = Env::default();
    let (client, pool_id, token) = setup(&env);
    let donor_a = funded_donor(&env, &token, 1_000_000);
    let donor_b = funded_donor(&env, &token, 1_000_000);

    client.donate_with_token(&pool_id, &donor_a, &token, &100_000i128);
    client.donate_with_token(&pool_id, &donor_b, &token, &200_000i128);

    env.ledger().set_sequence_number(PAST_GRACE);
    client.refund_donation(&pool_id, &donor_a, &token);

    let expected: Vec<(Address, Vec<Val>, Val)> = soroban_sdk::vec![
        &env,
        (
            client.address.clone(),
            soroban_sdk::vec![&env, DONATION_REFUND.into_val(&env), pool_id.into_val(&env)],
            (donor_a.clone(), 100_000i128, 1u32).into_val(&env),
        )
    ];
    assert_eq!(env.events().all().filter_by_contract(&client.address), expected);
}

/// Every entry `refund_donation` writes keeps a live TTL: after a refund and a
/// long ledger advance the donor count and contribution are still readable.
#[test]
fn test_refund_extends_ttl_of_entries_it_writes() {
    let env = Env::default();
    let (client, pool_id, token) = setup(&env);
    let donor_a = funded_donor(&env, &token, 1_000_000);
    let donor_b = funded_donor(&env, &token, 1_000_000);

    client.donate_with_token(&pool_id, &donor_a, &token, &100_000i128);
    client.donate_with_token(&pool_id, &donor_b, &token, &100_000i128);

    env.ledger().set_sequence_number(PAST_GRACE);
    client.refund_donation(&pool_id, &donor_a, &token);

    // Move beyond the default test-env minimum TTL but inside the extension
    // applied by the refund.
    crate::test_support::advance_ledger(&env, PERSISTENT_TTL_THRESHOLD + 1);

    assert_eq!(client.get_donor_count(&pool_id), 1);
    assert_eq!(client.get_contribution(&pool_id, &donor_a), 0i128);
    assert_eq!(client.get_contribution(&pool_id, &donor_b), 100_000i128);
}
