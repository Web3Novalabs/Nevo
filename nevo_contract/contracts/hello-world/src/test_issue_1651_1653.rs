#![cfg(test)]
//! #1651: `donate` and `donate_with_token` produce identical pool state.
//! #1653: `apply_to_pool` requires a school-linked pool.

use super::*;
use soroban_sdk::{
    testutils::Address as _, token::StellarAssetClient, Address, BytesN, Env, String,
};

fn create_token(env: &Env, amount: i128, recipient: &Address) -> Address {
    let admin = Address::generate(env);
    let token = env.register_stellar_asset_contract_v2(admin);
    StellarAssetClient::new(env, &token.address()).mint(recipient, &amount);
    token.address()
}

fn setup(env: &Env) -> (ContractClient<'_>, Address) {
    env.mock_all_auths();
    let contract_id = env.register(Contract, ());
    let client = ContractClient::new(env, &contract_id);
    let admin = Address::generate(env);
    client.set_admin(&admin);
    (client, admin)
}

fn plain_pool(env: &Env, client: &ContractClient, goal: i128) -> u32 {
    client.create_pool(
        &Address::generate(env),
        &String::from_str(env, "Pool"),
        &String::from_str(env, "Desc"),
        &goal,
        &500u64,
    )
}

#[test]
fn donate_with_token_reaching_goal_completes_pool() {
    let env = Env::default();
    let (client, _admin) = setup(&env);
    let pool_id = plain_pool(&env, &client, 1_000);
    let donor = Address::generate(&env);
    let token = create_token(&env, 2_000, &donor);
    client.set_pool_token(&pool_id, &token);

    client.donate_with_token(&pool_id, &donor, &token, &400);
    assert_eq!(client.get_pool_state(&pool_id), PoolState::Active);
    client.donate_with_token(&pool_id, &donor, &token, &600);
    assert_eq!(client.get_pool_state(&pool_id), PoolState::Completed);
    assert_eq!(client.get_donor_count(&pool_id), 1);
}

#[test]
fn donate_and_donate_with_token_yield_same_state() {
    let env = Env::default();
    let (client, _admin) = setup(&env);
    let donor = Address::generate(&env);

    let plain = plain_pool(&env, &client, 1_000);
    client.donate(&plain, &donor, &1_000);

    let tokenized = plain_pool(&env, &client, 1_000);
    let token = create_token(&env, 1_000, &donor);
    client.set_pool_token(&tokenized, &token);
    client.donate_with_token(&tokenized, &donor, &token, &1_000);

    assert_eq!(client.get_pool_state(&plain), client.get_pool_state(&tokenized));
    assert_eq!(client.get_donor_count(&plain), client.get_donor_count(&tokenized));
    assert_eq!(
        client.get_last_donation_at(&plain),
        client.get_last_donation_at(&tokenized)
    );
}

#[test]
fn donations_rejected_once_pool_completed_on_both_paths() {
    let env = Env::default();
    let (client, _admin) = setup(&env);
    let pool_id = plain_pool(&env, &client, 1_000);
    let donor = Address::generate(&env);
    let token = create_token(&env, 3_000, &donor);
    client.set_pool_token(&pool_id, &token);
    client.donate_with_token(&pool_id, &donor, &token, &1_000);

    assert!(client.try_donate(&pool_id, &donor, &1).is_err());
    assert!(client
        .try_donate_with_token(&pool_id, &donor, &token, &1)
        .is_err());
}

#[test]
fn apply_to_pool_without_linked_school_is_rejected() {
    let env = Env::default();
    let (client, _admin) = setup(&env);
    let pool_id = plain_pool(&env, &client, 1_000);
    let student = Address::generate(&env);

    let res = client.try_apply_to_pool(&pool_id, &student, &String::from_str(&env, "app"));
    assert_eq!(res.unwrap_err().unwrap(), soroban_sdk::Error::from_contract_error(ContractError::PoolHasNoLinkedSchool as u32));
    assert!(!client.has_applied(&pool_id, &student));
}

#[test]
fn apply_to_pool_with_linked_school_succeeds() {
    let env = Env::default();
    let (client, _admin) = setup(&env);
    let school = Address::generate(&env);
    client.register_school(&school, &BytesN::from_array(&env, &[0u8; 32]));
    let pool_id = client.create_pool_for_school(
        &Address::generate(&env),
        &String::from_str(&env, "School Pool"),
        &String::from_str(&env, "Desc"),
        &1_000,
        &school,
        &500u64,
    );
    let student = Address::generate(&env);

    assert!(!client.has_applied(&pool_id, &student));
    client.apply_to_pool(&pool_id, &student, &String::from_str(&env, "app"));
    assert!(client.has_applied(&pool_id, &student));
}
