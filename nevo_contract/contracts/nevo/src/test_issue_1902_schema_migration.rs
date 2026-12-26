#![cfg(test)]
//! Storage schema version and `migrate` — issue #1902.
//!
//! A deployment that predates schema versioning is simulated by writing data
//! with the current code and then putting storage back into the pre-#1902
//! layout: no `schema_version` entry and the crowdfunding token in the legacy
//! persistent tier. That is the state an `upgrade` onto this code starts from.

use super::*;
use crate::test_support::contract_err;
use soroban_sdk::{testutils::Address as _, Address, Env, String, Symbol};

const GOAL: i128 = 1_000_000_000;
const APPLICATION_DEADLINE: u64 = 1_000;

fn stored_version(env: &Env, contract_id: &Address) -> Option<u32> {
    env.as_contract(contract_id, || {
        env.storage()
            .instance()
            .get::<_, u32>(&Symbol::new(env, SCHEMA_VERSION_KEY))
    })
}

fn set_stored_version(env: &Env, contract_id: &Address, version: Option<u32>) {
    env.as_contract(contract_id, || {
        let key = Symbol::new(env, SCHEMA_VERSION_KEY);
        match version {
            Some(v) => env.storage().instance().set(&key, &v),
            None => env.storage().instance().remove(&key),
        }
    });
}

fn create_pool(env: &Env, client: &ContractClient) -> u32 {
    client.create_pool(
        &Address::generate(env),
        &String::from_str(env, "Pool"),
        &String::from_str(env, "Description"),
        &GOAL,
        &APPLICATION_DEADLINE,
    )
}

#[test]
fn test_first_initialization_records_schema_version() {
    let env = Env::default();
    env.mock_all_auths();
    let contract_id = env.register(Contract, ());
    let client = ContractClient::new(&env, &contract_id);

    assert_eq!(stored_version(&env, &contract_id), None);
    client.set_admin(&Address::generate(&env));
    assert_eq!(stored_version(&env, &contract_id), Some(SCHEMA_VERSION));
}

#[test]
fn test_upgrade_from_unversioned_storage_requires_migrate() {
    let env = Env::default();
    env.mock_all_auths();
    let contract_id = env.register(Contract, ());
    let client = ContractClient::new(&env, &contract_id);

    let admin = Address::generate(&env);
    let token = Address::generate(&env);
    client.set_admin(&admin);
    let pool_id = create_pool(&env, &client);

    // Put storage back into the pre-#1902 layout.
    set_stored_version(&env, &contract_id, None);
    env.as_contract(&contract_id, || {
        let token_key = Symbol::new(&env, CROWDFUNDING_TOKEN_KEY);
        env.storage().persistent().set(&token_key, &token);
    });

    // State changes are blocked until the admin migrates; getters still work.
    assert_eq!(
        client
            .try_create_pool(
                &Address::generate(&env),
                &String::from_str(&env, "Pool"),
                &String::from_str(&env, "Description"),
                &GOAL,
                &APPLICATION_DEADLINE,
            )
            .err(),
        Some(Ok(contract_err(ContractError::MigrationRequired)))
    );
    assert_eq!(client.get_pool(&pool_id).0, pool_id);

    client.migrate(&admin);

    assert_eq!(stored_version(&env, &contract_id), Some(SCHEMA_VERSION));
    env.as_contract(&contract_id, || {
        let token_key = Symbol::new(&env, CROWDFUNDING_TOKEN_KEY);
        assert_eq!(
            env.storage().instance().get::<_, Address>(&token_key),
            Some(token.clone())
        );
        assert!(!env.storage().persistent().has(&token_key));
    });
    assert_eq!(client.get_crowdfunding_token(), token);
    assert_eq!(client.get_pool(&pool_id).0, pool_id);
    assert_eq!(create_pool(&env, &client), pool_id + 1);
}

#[test]
fn test_migrate_is_idempotent() {
    let env = Env::default();
    env.mock_all_auths();
    let contract_id = env.register(Contract, ());
    let client = ContractClient::new(&env, &contract_id);

    let admin = Address::generate(&env);
    client.set_admin(&admin);
    set_stored_version(&env, &contract_id, None);

    client.migrate(&admin);
    client.migrate(&admin);

    assert_eq!(stored_version(&env, &contract_id), Some(SCHEMA_VERSION));
    create_pool(&env, &client);
}

#[test]
fn test_migrate_refuses_to_run_backwards() {
    let env = Env::default();
    env.mock_all_auths();
    let contract_id = env.register(Contract, ());
    let client = ContractClient::new(&env, &contract_id);

    let admin = Address::generate(&env);
    client.set_admin(&admin);
    set_stored_version(&env, &contract_id, Some(SCHEMA_VERSION + 1));

    assert_eq!(
        client.try_migrate(&admin).err(),
        Some(Ok(contract_err(ContractError::SchemaDowngrade)))
    );
    assert_eq!(stored_version(&env, &contract_id), Some(SCHEMA_VERSION + 1));
}

#[test]
fn test_migrate_is_admin_only() {
    let env = Env::default();
    env.mock_all_auths();
    let contract_id = env.register(Contract, ());
    let client = ContractClient::new(&env, &contract_id);

    client.set_admin(&Address::generate(&env));
    set_stored_version(&env, &contract_id, None);

    assert_eq!(
        client.try_migrate(&Address::generate(&env)).err(),
        Some(Ok(contract_err(ContractError::UnauthorizedAdmin)))
    );
    assert_eq!(stored_version(&env, &contract_id), None);
}
