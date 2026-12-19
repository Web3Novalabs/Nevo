#![cfg(test)]
//! Tests for donor count tracking accuracy — issue #1063.
//!
//! `get_donor_count` returns the value stored at the `(pool_id, "d_count")`
//! storage key, which is maintained by the `donate` and `donate_with_token`
//! functions.
//!
//! Scenarios:
//!   1. Newly created campaign starts with donor count 0.
//!   2. Querying a non-existent campaign returns PoolNotFound (Error #1).
//!
//! Counting of unique donors (first donation, repeat donations, several
//! donors) is covered by `test_issue_1271_donor_count_accuracy`.

use super::*;
use soroban_sdk::{testutils::Address as _, Address, Env, String};

// ── helper ───────────────────────────────────────────────────────────────

fn make_pool(env: &Env, client: &ContractClient) -> u32 {
    let creator = Address::generate(env);
    client.create_pool(
        &creator,
        &String::from_str(env, "Donor Count Pool"),
        &String::from_str(env, "Testing get_donor_count"),
        &10_000_000_000i128,
        &100_000u64,
    )
}

// ── Test 1: new campaign starts with donor count 0 ────────────────────────

/// A freshly created campaign must have a donor count of exactly 0 before
/// any donations are made.
#[test]
fn test_donor_count_new_campaign_is_zero() {
    let env = Env::default();
    let contract_id = env.register(Contract, ());
    let client = ContractClient::new(&env, &contract_id);

    let pool_id = make_pool(&env, &client);

    assert_eq!(
        client.get_donor_count(&pool_id),
        0u32,
        "Donor count must be 0 for a pool with no donations"
    );
}

// ── Test 2: nonexistent campaign returns PoolNotFound ─────────────────────

/// Calling `get_donor_count` with a pool ID that has never been created must
/// panic with `ContractError::PoolNotFound` (Error(Contract, #1)).
#[test]
#[should_panic(expected = "Error(Contract, #1)")]
fn test_donor_count_nonexistent_campaign_returns_not_found() {
    let env = Env::default();
    let contract_id = env.register(Contract, ());
    let client = ContractClient::new(&env, &contract_id);

    // Pool 9999 has never been created
    let _ = client.get_donor_count(&9999u32);
}
