#![cfg(test)]
//! Issue #1674: `create_pool_for_school` must require the school's
//! authorization so that an arbitrary caller cannot link a registered school
//! to a pool without that school's consent.

use super::*;
use soroban_sdk::{
    testutils::{Address as _, MockAuth, MockAuthInvoke},
    Address, BytesN, Env, IntoVal, String,
};

// ── helpers ─────────────────────────────────────────────────────────────────

fn setup_env() -> (Env, Address, Address, Address, Address) {
    let env = Env::default();
    let contract_id = env.register(Contract, ());
    let admin = Address::generate(&env);
    let creator = Address::generate(&env);
    let school = Address::generate(&env);
    env.mock_all_auths();
    ContractClient::new(&env, &contract_id).set_admin(&admin);
    ContractClient::new(&env, &contract_id)
        .register_school(&school, &BytesN::from_array(&env, &[0u8; 32]));
    (env, contract_id, admin, creator, school)
}

// ── (1) Authorized call succeeds ────────────────────────────────────────────

/// Both `creator` and `school` authorizing the call must succeed.
#[test]
fn test_authorized_school_linking_succeeds() {
    let (env, contract_id, _admin, creator, school) = setup_env();
    let client = ContractClient::new(&env, &contract_id);

    let pool_id = client.create_pool_for_school(
        &creator,
        &String::from_str(&env, "School Pool"),
        &String::from_str(&env, "A pool for a registered school"),
        &1_000_000_000i128,
        &school,
        &100_000u64,
    );

    assert_eq!(client.get_pool_school(&pool_id), school);
}

// ── (2) Missing school auth fails ────────────────────────────────────────────

/// When only `creator` authorizes (and not `school`), the call must fail.
#[test]
#[should_panic(expected = "Error(Auth, InvalidAction)")]
fn test_unauthorized_school_linking_fails() {
    let env = Env::default();
    let contract_id = env.register(Contract, ());
    let client = ContractClient::new(&env, &contract_id);

    let admin = Address::generate(&env);
    let creator = Address::generate(&env);
    let school = Address::generate(&env);

    // Set admin and register school under mock_all_auths so setup succeeds.
    env.mock_all_auths();
    client.set_admin(&admin);
    client.register_school(&school, &BytesN::from_array(&env, &[0u8; 32]));

    // Now only provide creator auth — school auth is absent.
    client
        .mock_auths(&[MockAuth {
            address: &creator,
            invoke: &MockAuthInvoke {
                contract: &contract_id,
                fn_name: "create_pool_for_school",
                args: (
                    &creator,
                    &String::from_str(&env, "Pool"),
                    &String::from_str(&env, "desc"),
                    &1_000_000_000i128,
                    &school,
                    &100_000u64,
                )
                    .into_val(&env),
                sub_invokes: &[],
            },
        }])
        .create_pool_for_school(
            &creator,
            &String::from_str(&env, "Pool"),
            &String::from_str(&env, "desc"),
            &1_000_000_000i128,
            &school,
            &100_000u64,
        );
}

// ── (3) Missing creator auth fails ───────────────────────────────────────────

/// When only `school` authorizes (and not `creator`), the call must fail.
#[test]
#[should_panic(expected = "Error(Auth, InvalidAction)")]
fn test_unauthorized_creator_linking_fails() {
    let env = Env::default();
    let contract_id = env.register(Contract, ());
    let client = ContractClient::new(&env, &contract_id);

    let admin = Address::generate(&env);
    let creator = Address::generate(&env);
    let school = Address::generate(&env);

    env.mock_all_auths();
    client.set_admin(&admin);
    client.register_school(&school, &BytesN::from_array(&env, &[0u8; 32]));

    // Only provide school auth — creator auth is absent.
    client
        .mock_auths(&[MockAuth {
            address: &school,
            invoke: &MockAuthInvoke {
                contract: &contract_id,
                fn_name: "create_pool_for_school",
                args: (
                    &creator,
                    &String::from_str(&env, "Pool"),
                    &String::from_str(&env, "desc"),
                    &1_000_000_000i128,
                    &school,
                    &100_000u64,
                )
                    .into_val(&env),
                sub_invokes: &[],
            },
        }])
        .create_pool_for_school(
            &creator,
            &String::from_str(&env, "Pool"),
            &String::from_str(&env, "desc"),
            &1_000_000_000i128,
            &school,
            &100_000u64,
        );
}

// ── (4) Unregistered school fails (even with auth) ───────────────────────────

/// A school that is not registered must still be rejected, even if it signs.
#[test]
#[should_panic(expected = "Error(Contract, #14)")]
fn test_unregistered_school_fails_even_with_auth() {
    let env = Env::default();
    env.mock_all_auths();
    let contract_id = env.register(Contract, ());
    let client = ContractClient::new(&env, &contract_id);

    let creator = Address::generate(&env);
    let unregistered_school = Address::generate(&env);

    client.create_pool_for_school(
        &creator,
        &String::from_str(&env, "Pool"),
        &String::from_str(&env, "desc"),
        &1_000_000_000i128,
        &unregistered_school,
        &100_000u64,
    );
}

// ── (5) pool_school_linked event is emitted on success ────────────────────────

/// A successful `create_pool_for_school` call must emit a `schl_lnkd` event
/// carrying the pool id and the school address.
#[test]
fn test_school_linked_event_emitted() {
    let (env, contract_id, _admin, creator, school) = setup_env();
    let client = ContractClient::new(&env, &contract_id);

    let pool_id = client.create_pool_for_school(
        &creator,
        &String::from_str(&env, "School Pool"),
        &String::from_str(&env, "desc"),
        &1_000_000_000i128,
        &school,
        &100_000u64,
    );

    let events = env.events().all();
    // Find the schl_lnkd event
    let linked_event = events.iter().find(|(_, topics, _)| {
        if let Some(sym) = topics.get(0) {
            if let Ok(s) = soroban_sdk::Symbol::try_from_val(&env, &sym) {
                return s == symbol_short!("schl_lnkd");
            }
        }
        false
    });

    assert!(
        linked_event.is_some(),
        "Expected a schl_lnkd event to be emitted"
    );

    let (_, topics, data) = linked_event.unwrap();
    // topics[1] is pool_id
    let emitted_pool_id: u32 = soroban_sdk::Val::try_from_val(&env, &topics.get(1).unwrap())
        .unwrap();
    assert_eq!(emitted_pool_id, pool_id);

    // data[0] is school address
    let emitted_school: Address =
        soroban_sdk::Val::try_from_val(&env, &data.get(0).unwrap()).unwrap();
    assert_eq!(emitted_school, school);
}

// ── (6) Attacker cannot link school without school's signature ───────────────

/// An attacker who is neither the creator nor the school must not be able to
/// link a registered school to any pool.
#[test]
#[should_panic(expected = "Error(Auth, InvalidAction)")]
fn test_attacker_cannot_link_school() {
    let env = Env::default();
    let contract_id = env.register(Contract, ());
    let client = ContractClient::new(&env, &contract_id);

    let admin = Address::generate(&env);
    let school = Address::generate(&env);
    let attacker = Address::generate(&env);

    env.mock_all_auths();
    client.set_admin(&admin);
    client.register_school(&school, &BytesN::from_array(&env, &[0u8; 32]));

    // The attacker authorizes their own call but provides school's address.
    client
        .mock_auths(&[MockAuth {
            address: &attacker,
            invoke: &MockAuthInvoke {
                contract: &contract_id,
                fn_name: "create_pool_for_school",
                args: (
                    &attacker,
                    &String::from_str(&env, "Stolen Pool"),
                    &String::from_str(&env, "desc"),
                    &500_000i128,
                    &school,
                    &100_000u64,
                )
                    .into_val(&env),
                sub_invokes: &[],
            },
        }])
        .create_pool_for_school(
            &attacker,
            &String::from_str(&env, "Stolen Pool"),
            &String::from_str(&env, "desc"),
            &500_000i128,
            &school,
            &100_000u64,
        );
}
