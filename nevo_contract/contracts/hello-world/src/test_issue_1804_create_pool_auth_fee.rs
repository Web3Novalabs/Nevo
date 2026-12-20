//! Issue #1804: `create_pool` and `create_pool_for_school` must require
//! `creator` authorization and always charge the configured creation fee in
//! the configured crowdfunding token.

use super::*;
use soroban_sdk::{testutils::Address as _, token, Env, String};

fn setup_contract(env: &Env) -> (Address, ContractClient<'_>, Address, Address) {
    env.mock_all_auths();
    let contract_id = env.register(Contract, ());
    let client = ContractClient::new(env, &contract_id);
    let admin = Address::generate(env);
    client.set_admin(&admin);

    let token_admin = Address::generate(env);
    let sac = env.register_stellar_asset_contract_v2(token_admin);
    let token_id = sac.address();
    client.set_crowdfunding_token(&admin, &token_id);

    (contract_id, client, admin, token_id)
}

#[test]
#[should_panic]
fn test_create_pool_requires_creator_auth() {
    let env = Env::default();
    // Do NOT mock auths — unauthenticated creation must fail.
    let contract_id = env.register(Contract, ());
    let client = ContractClient::new(&env, &contract_id);
    let creator = Address::generate(&env);

    client.create_pool(
        &creator,
        &String::from_str(&env, "Unauth Pool"),
        &String::from_str(&env, "Should fail without creator auth"),
        &1_000_000,
        &100_000,
    );
}

#[test]
#[should_panic]
fn test_create_pool_for_school_requires_auth() {
    let env = Env::default();
    let contract_id = env.register(Contract, ());
    let client = ContractClient::new(&env, &contract_id);
    let creator = Address::generate(&env);
    let school = Address::generate(&env);

    client.create_pool_for_school(
        &creator,
        &String::from_str(&env, "Unauth School Pool"),
        &String::from_str(&env, "Should fail without auth"),
        &1_000_000,
        &school,
        &100_000,
    );
}

#[test]
fn test_create_pool_charges_configured_fee() {
    let env = Env::default();
    let (contract_id, client, admin, token_id) = setup_contract(&env);
    let creator = Address::generate(&env);
    let fee: i128 = 50_000_000;
    client.set_creation_fee(&admin, &fee);

    let token_admin_client = token::StellarAssetClient::new(&env, &token_id);
    token_admin_client.mint(&creator, &200_000_000);
    let token_client = token::Client::new(&env, &token_id);

    let pool_id = client.create_pool(
        &creator,
        &String::from_str(&env, "Paid Pool"),
        &String::from_str(&env, "Charges fee"),
        &1_000_000,
        &100_000,
    );
    assert_eq!(pool_id, 1);
    assert_eq!(token_client.balance(&creator), 150_000_000);
    assert_eq!(token_client.balance(&contract_id), fee);
    assert_eq!(client.get_unclaimed_fees(&token_id), fee);
}

#[test]
fn test_create_pool_for_school_charges_configured_fee() {
    let env = Env::default();
    let (contract_id, client, admin, token_id) = setup_contract(&env);
    let creator = Address::generate(&env);
    let school = Address::generate(&env);
    client.register_school(&school, &BytesN::from_array(&env, &[1u8; 32]));

    let fee: i128 = 25_000_000;
    client.set_creation_fee(&admin, &fee);

    let token_admin_client = token::StellarAssetClient::new(&env, &token_id);
    token_admin_client.mint(&creator, &100_000_000);
    let token_client = token::Client::new(&env, &token_id);

    let pool_id = client.create_pool_for_school(
        &creator,
        &String::from_str(&env, "School Pool"),
        &String::from_str(&env, "Charges fee too"),
        &1_000_000,
        &school,
        &100_000,
    );
    assert_eq!(pool_id, 1);
    assert_eq!(token_client.balance(&creator), 75_000_000);
    assert_eq!(token_client.balance(&contract_id), fee);
    assert_eq!(client.get_unclaimed_fees(&token_id), fee);
}

#[test]
fn test_create_pool_zero_fee_no_transfer() {
    let env = Env::default();
    let (contract_id, client, _admin, token_id) = setup_contract(&env);
    let creator = Address::generate(&env);

    // Fee defaults to 0; creator has 0 balance and no transfer happens.
    let token_client = token::Client::new(&env, &token_id);
    let pool_id = client.create_pool(
        &creator,
        &String::from_str(&env, "Free Pool"),
        &String::from_str(&env, "Zero fee"),
        &1_000_000,
        &100_000,
    );
    assert_eq!(pool_id, 1);
    assert_eq!(token_client.balance(&creator), 0);
    assert_eq!(token_client.balance(&contract_id), 0);
    assert_eq!(client.get_unclaimed_fees(&token_id), 0);
}
