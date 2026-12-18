#![cfg(test)]
//! Boundary tests for the pool-input limits — issue #1814.
//!
//! Every limit is exercised at `limit - 1`, `limit` and `limit + 1`:
//!
//! | input              | limit                        | over the limit             |
//! |--------------------|------------------------------|----------------------------|
//! | title              | `MAX_TITLE_LENGTH` (256)     | `TitleTooLong` (#40)       |
//! | description        | `MAX_DESCRIPTION_LENGTH`(500)| panic "exceeds maximum..." |
//! | application_data   | `MAX_APPLICATION_DATA_LENGTH`| `ApplicationDataTooLong`   |
//! | goal               | > 0                          | `InvalidPoolTarget` (#18)  |

use super::*;
use crate::test_support::contract_err;
use soroban_sdk::{testutils::Address as _, Address, Env, String};

fn setup(env: &Env) -> ContractClient<'_> {
    env.mock_all_auths();
    let contract_id = env.register(Contract, ());
    ContractClient::new(env, &contract_id)
}

fn text(env: &Env, len: usize) -> String {
    String::from_str(env, &"x".repeat(len))
}

fn try_create(
    env: &Env,
    client: &ContractClient,
    title_len: usize,
    description_len: usize,
    goal: i128,
) -> Result<u32, Result<soroban_sdk::Error, soroban_sdk::InvokeError>> {
    client
        .try_create_pool(
            &Address::generate(env),
            &text(env, title_len),
            &text(env, description_len),
            &goal,
            &200_000u64,
        )
        .map(|ok| ok.expect("create_pool returns a pool id"))
        .map_err(|e| e)
}

// ── getters ─────────────────────────────────────────────────────────────────

#[test]
fn test_limit_getters_match_constants() {
    let env = Env::default();
    let client = setup(&env);
    assert_eq!(client.get_max_title_length(), MAX_TITLE_LENGTH);
    assert_eq!(client.get_max_title_length(), 256);
    assert_eq!(client.get_max_description_length(), MAX_DESCRIPTION_LENGTH as u32);
    assert_eq!(client.get_max_description_length(), 500);
    assert_eq!(
        client.get_max_application_data_length(),
        MAX_APPLICATION_DATA_LENGTH
    );
    assert_eq!(client.get_max_application_data_length(), 1024);
}

// ── title ───────────────────────────────────────────────────────────────────

#[test]
fn test_title_boundary_limit_minus_one_accepted() {
    let env = Env::default();
    let client = setup(&env);
    assert_eq!(try_create(&env, &client, MAX_TITLE_LENGTH as usize - 1, 10, 1_000), Ok(1));
}

#[test]
fn test_title_boundary_limit_accepted() {
    let env = Env::default();
    let client = setup(&env);
    assert_eq!(try_create(&env, &client, MAX_TITLE_LENGTH as usize, 10, 1_000), Ok(1));
}

#[test]
fn test_title_boundary_limit_plus_one_rejected() {
    let env = Env::default();
    let client = setup(&env);
    assert_eq!(
        try_create(&env, &client, MAX_TITLE_LENGTH as usize + 1, 10, 1_000),
        Err(Ok(contract_err(ContractError::TitleTooLong)))
    );
}

#[test]
fn test_title_empty_rejected() {
    let env = Env::default();
    let client = setup(&env);
    assert_eq!(
        try_create(&env, &client, 0, 10, 1_000),
        Err(Ok(contract_err(ContractError::InvalidPoolName)))
    );
}

// ── description ─────────────────────────────────────────────────────────────

#[test]
fn test_description_boundary_limit_minus_one_accepted() {
    let env = Env::default();
    let client = setup(&env);
    assert_eq!(try_create(&env, &client, 5, MAX_DESCRIPTION_LENGTH - 1, 1_000), Ok(1));
}

#[test]
fn test_description_boundary_limit_accepted() {
    let env = Env::default();
    let client = setup(&env);
    assert_eq!(try_create(&env, &client, 5, MAX_DESCRIPTION_LENGTH, 1_000), Ok(1));
}

#[test]
#[should_panic(expected = "Description exceeds maximum length")]
fn test_description_boundary_limit_plus_one_rejected() {
    let env = Env::default();
    let client = setup(&env);
    // Called directly: a raw `panic!` is not surfaced as a typed error by `try_*`.
    client.create_pool(
        &Address::generate(&env),
        &text(&env, 5),
        &text(&env, MAX_DESCRIPTION_LENGTH + 1),
        &1_000i128,
        &200_000u64,
    );
}

// ── goal ────────────────────────────────────────────────────────────────────

#[test]
fn test_goal_boundary_minus_one_rejected() {
    let env = Env::default();
    let client = setup(&env);
    assert_eq!(
        try_create(&env, &client, 5, 10, -1),
        Err(Ok(contract_err(ContractError::InvalidPoolTarget)))
    );
}

#[test]
fn test_goal_boundary_zero_rejected() {
    let env = Env::default();
    let client = setup(&env);
    assert_eq!(
        try_create(&env, &client, 5, 10, 0),
        Err(Ok(contract_err(ContractError::InvalidPoolTarget)))
    );
}

#[test]
fn test_goal_boundary_one_accepted() {
    let env = Env::default();
    let client = setup(&env);
    assert_eq!(try_create(&env, &client, 5, 10, 1), Ok(1));
}

#[test]
fn test_goal_boundary_max_i128_accepted() {
    let env = Env::default();
    let client = setup(&env);
    assert_eq!(try_create(&env, &client, 5, 10, i128::MAX), Ok(1));
}

// ── application_data ────────────────────────────────────────────────────────

fn apply(env: &Env, client: &ContractClient, len: usize) -> Result<(), Result<soroban_sdk::Error, soroban_sdk::InvokeError>> {
    let pool_id = try_create(env, client, 5, 10, 1_000).unwrap();
    client
        .try_apply_to_pool(&pool_id, &Address::generate(env), &text(env, len))
        .map(|ok| ok.expect("apply_to_pool returns unit"))
}

#[test]
fn test_application_data_boundary_limit_minus_one_accepted() {
    let env = Env::default();
    let client = setup(&env);
    assert_eq!(apply(&env, &client, MAX_APPLICATION_DATA_LENGTH as usize - 1), Ok(()));
}

#[test]
fn test_application_data_boundary_limit_accepted() {
    let env = Env::default();
    let client = setup(&env);
    assert_eq!(apply(&env, &client, MAX_APPLICATION_DATA_LENGTH as usize), Ok(()));
}

#[test]
fn test_application_data_boundary_limit_plus_one_rejected() {
    let env = Env::default();
    let client = setup(&env);
    assert_eq!(
        apply(&env, &client, MAX_APPLICATION_DATA_LENGTH as usize + 1),
        Err(Ok(contract_err(ContractError::ApplicationDataTooLong)))
    );
}

#[test]
fn test_oversized_application_is_not_stored() {
    let env = Env::default();
    let client = setup(&env);
    let pool_id = try_create(&env, &client, 5, 10, 1_000).unwrap();
    let student = Address::generate(&env);
    let _ = client.try_apply_to_pool(
        &pool_id,
        &student,
        &text(&env, MAX_APPLICATION_DATA_LENGTH as usize + 1),
    );
    assert_eq!(client.get_application_count(&pool_id), 0);
}
