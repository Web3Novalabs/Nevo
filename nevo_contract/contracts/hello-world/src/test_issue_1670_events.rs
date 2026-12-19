#![cfg(test)]
//! Issue #1670: event emissions for state/fund-changing operations that
//! previously emitted no events.
//!
//! Covers:
//!   (1) `withdraw_unallocated_funds` → `funds_wdwn`
//!   (2) `set_pool_token`             → `pool_tok`
//!   (3) `save_pool`                  → `pool_saved`
//!   (4) `create_pool_for_school`     → `schl_lnkd` (school-pool linking)

use super::*;
use soroban_sdk::{
    testutils::Address as _,
    token::StellarAssetClient,
    Address, BytesN, Env, String, Symbol, Vec,
};

// ── helpers ─────────────────────────────────────────────────────────────────

fn setup(env: &Env) -> (Address, Address, Address) {
    let contract_id = env.register(Contract, ());
    let admin = Address::generate(env);
    let client = ContractClient::new(env, &contract_id);
    client.set_admin(&admin);
    (contract_id, admin, Address::generate(env))
}

fn create_token(env: &Env, recipient: &Address, amount: i128) -> Address {
    let token_admin = Address::generate(env);
    let token = env.register_stellar_asset_contract_v2(token_admin.clone());
    let sac = StellarAssetClient::new(env, &token.address());
    sac.mint(recipient, &amount);
    token.address()
}

/// Find the first event whose first topic matches the given symbol name.
fn find_event<'a>(
    env: &'a Env,
    events: &'a soroban_sdk::Vec<(Address, soroban_sdk::Vec<soroban_sdk::Val>, soroban_sdk::Val)>,
    sym_name: &str,
) -> Option<(soroban_sdk::Vec<soroban_sdk::Val>, soroban_sdk::Val)> {
    let target = Symbol::new(env, sym_name);
    for (_, topics, data) in events.iter() {
        if let Some(first) = topics.get(0) {
            if let Ok(s) = Symbol::try_from_val(env, &first) {
                if s == target {
                    return Some((topics.clone(), data.clone()));
                }
            }
        }
    }
    None
}

// ── (1) withdraw_unallocated_funds emits funds_wdwn ─────────────────────────

#[test]
fn test_withdraw_unallocated_funds_emits_event() {
    let env = Env::default();
    env.mock_all_auths();
    let (contract_id, _admin, sponsor) = setup(&env);
    let client = ContractClient::new(&env, &contract_id);

    let pool_id = client.create_pool(
        &sponsor,
        &String::from_str(&env, "Fund Pool"),
        &String::from_str(&env, "desc"),
        &1_000_000_000i128,
        &200_000u64,
    );
    client.donate(&pool_id, &sponsor, &100_000_000i128);

    // Create token and mint to contract so the transfer succeeds.
    let token = create_token(&env, &contract_id, 100_000_000);
    client.set_pool_token(&pool_id, &token);

    client.withdraw_unallocated_funds(&pool_id, &token);

    let events = env.events().all();
    let event = find_event(&env, &events, "funds_wdwn");
    assert!(
        event.is_some(),
        "Expected a funds_wdwn event to be emitted by withdraw_unallocated_funds"
    );

    let (topics, _data) = event.unwrap();
    // topics[1] is pool_id
    let emitted_pool_id: u32 =
        soroban_sdk::Val::try_from_val(&env, &topics.get(1).unwrap()).unwrap();
    assert_eq!(emitted_pool_id, pool_id);
}

#[test]
fn test_withdraw_unallocated_funds_event_contains_sponsor_and_amount() {
    let env = Env::default();
    env.mock_all_auths();
    let (contract_id, _admin, sponsor) = setup(&env);
    let client = ContractClient::new(&env, &contract_id);

    let pool_id = client.create_pool(
        &sponsor,
        &String::from_str(&env, "Fund Pool"),
        &String::from_str(&env, "desc"),
        &1_000_000_000i128,
        &200_000u64,
    );
    client.donate(&pool_id, &sponsor, &80_000_000i128);

    let token = create_token(&env, &contract_id, 80_000_000);
    client.set_pool_token(&pool_id, &token);

    client.withdraw_unallocated_funds(&pool_id, &token);

    let events = env.events().all();
    let (_, data) = find_event(&env, &events, "funds_wdwn")
        .expect("funds_wdwn event must be emitted");

    // data is a tuple (sponsor, surplus_amount, remaining_collected)
    let emitted_sponsor: Address =
        soroban_sdk::Val::try_from_val(&env, &data.get(0).unwrap()).unwrap();
    assert_eq!(emitted_sponsor, sponsor);

    let surplus: i128 =
        soroban_sdk::Val::try_from_val(&env, &data.get(1).unwrap()).unwrap();
    assert_eq!(surplus, 80_000_000i128);
}

// ── (2) set_pool_token emits pool_tok ────────────────────────────────────────

#[test]
fn test_set_pool_token_emits_event() {
    let env = Env::default();
    env.mock_all_auths();
    let (contract_id, _admin, sponsor) = setup(&env);
    let client = ContractClient::new(&env, &contract_id);

    let pool_id = client.create_pool(
        &sponsor,
        &String::from_str(&env, "Token Pool"),
        &String::from_str(&env, "desc"),
        &1_000_000_000i128,
        &200_000u64,
    );

    let token_admin = Address::generate(&env);
    let token = env
        .register_stellar_asset_contract_v2(token_admin)
        .address();

    client.set_pool_token(&pool_id, &token);

    let events = env.events().all();
    let event = find_event(&env, &events, "pool_tok");
    assert!(
        event.is_some(),
        "Expected a pool_tok event to be emitted by set_pool_token"
    );

    let (topics, _data) = event.unwrap();
    let emitted_pool_id: u32 =
        soroban_sdk::Val::try_from_val(&env, &topics.get(1).unwrap()).unwrap();
    assert_eq!(emitted_pool_id, pool_id);
}

#[test]
fn test_set_pool_token_event_contains_sponsor_and_token() {
    let env = Env::default();
    env.mock_all_auths();
    let (contract_id, _admin, sponsor) = setup(&env);
    let client = ContractClient::new(&env, &contract_id);

    let pool_id = client.create_pool(
        &sponsor,
        &String::from_str(&env, "Token Pool"),
        &String::from_str(&env, "desc"),
        &1_000_000_000i128,
        &200_000u64,
    );

    let token_admin = Address::generate(&env);
    let token = env
        .register_stellar_asset_contract_v2(token_admin)
        .address();

    client.set_pool_token(&pool_id, &token);

    let events = env.events().all();
    let (_, data) = find_event(&env, &events, "pool_tok")
        .expect("pool_tok event must be emitted");

    // data[0] = sponsor, data[1] = token_address
    let emitted_sponsor: Address =
        soroban_sdk::Val::try_from_val(&env, &data.get(0).unwrap()).unwrap();
    let emitted_token: Address =
        soroban_sdk::Val::try_from_val(&env, &data.get(1).unwrap()).unwrap();

    assert_eq!(emitted_sponsor, sponsor);
    assert_eq!(emitted_token, token);
}

// ── (3) save_pool emits pool_saved ────────────────────────────────────────────

#[test]
fn test_save_pool_emits_event() {
    let env = Env::default();
    env.mock_all_auths();
    let (contract_id, _admin, sponsor) = setup(&env);
    let client = ContractClient::new(&env, &contract_id);

    let pool_id = client.create_pool(
        &sponsor,
        &String::from_str(&env, "Meta Pool"),
        &String::from_str(&env, "desc"),
        &1_000_000_000i128,
        &200_000u64,
    );

    let signer1 = Address::generate(&env);
    let signer2 = Address::generate(&env);
    let mut signers = Vec::new(&env);
    signers.push_back(signer1);
    signers.push_back(signer2);

    client.save_pool(
        &pool_id,
        &String::from_str(&env, "Updated desc"),
        &String::from_str(&env, "https://example.com"),
        &String::from_str(&env, "abc123"),
        &1u32,
        &signers,
    );

    let events = env.events().all();
    let event = find_event(&env, &events, "pool_saved");
    assert!(
        event.is_some(),
        "Expected a pool_saved event to be emitted by save_pool"
    );

    let (topics, _data) = event.unwrap();
    let emitted_pool_id: u32 =
        soroban_sdk::Val::try_from_val(&env, &topics.get(1).unwrap()).unwrap();
    assert_eq!(emitted_pool_id, pool_id);
}

#[test]
fn test_save_pool_event_contains_sponsor() {
    let env = Env::default();
    env.mock_all_auths();
    let (contract_id, _admin, sponsor) = setup(&env);
    let client = ContractClient::new(&env, &contract_id);

    let pool_id = client.create_pool(
        &sponsor,
        &String::from_str(&env, "Meta Pool"),
        &String::from_str(&env, "desc"),
        &1_000_000_000i128,
        &200_000u64,
    );

    let signer = Address::generate(&env);
    let mut signers = Vec::new(&env);
    signers.push_back(signer);

    client.save_pool(
        &pool_id,
        &String::from_str(&env, "Updated"),
        &String::from_str(&env, "https://url.com"),
        &String::from_str(&env, "hash"),
        &1u32,
        &signers,
    );

    let events = env.events().all();
    let (_, data) = find_event(&env, &events, "pool_saved")
        .expect("pool_saved event must be emitted");

    let emitted_sponsor: Address =
        soroban_sdk::Val::try_from_val(&env, &data.get(0).unwrap()).unwrap();
    assert_eq!(emitted_sponsor, sponsor);
}

// ── (4) create_pool_for_school emits schl_lnkd ───────────────────────────────

#[test]
fn test_create_pool_for_school_emits_school_linked_event() {
    let env = Env::default();
    env.mock_all_auths();
    let (contract_id, admin, creator) = setup(&env);
    let client = ContractClient::new(&env, &contract_id);
    let school = Address::generate(&env);

    client.set_admin(&admin);
    client.register_school(&school, &BytesN::from_array(&env, &[0u8; 32]));

    let pool_id = client.create_pool_for_school(
        &creator,
        &String::from_str(&env, "School Pool"),
        &String::from_str(&env, "desc"),
        &1_000_000_000i128,
        &school,
        &100_000u64,
    );

    let events = env.events().all();
    let event = find_event(&env, &events, "schl_lnkd");
    assert!(
        event.is_some(),
        "Expected a schl_lnkd event to be emitted by create_pool_for_school"
    );

    let (topics, data) = event.unwrap();
    let emitted_pool_id: u32 =
        soroban_sdk::Val::try_from_val(&env, &topics.get(1).unwrap()).unwrap();
    assert_eq!(emitted_pool_id, pool_id);

    let emitted_school: Address =
        soroban_sdk::Val::try_from_val(&env, &data.get(0).unwrap()).unwrap();
    assert_eq!(emitted_school, school);
}

#[test]
fn test_create_pool_for_school_emits_pool_crtd_and_schl_lnkd() {
    let env = Env::default();
    env.mock_all_auths();
    let (contract_id, admin, creator) = setup(&env);
    let client = ContractClient::new(&env, &contract_id);
    let school = Address::generate(&env);

    client.set_admin(&admin);
    client.register_school(&school, &BytesN::from_array(&env, &[0u8; 32]));

    client.create_pool_for_school(
        &creator,
        &String::from_str(&env, "School Pool"),
        &String::from_str(&env, "desc"),
        &1_000_000_000i128,
        &school,
        &100_000u64,
    );

    let events = env.events().all();
    // Both pool_crtd and schl_lnkd must be present.
    assert!(
        find_event(&env, &events, "pool_crtd").is_some(),
        "pool_crtd event must be emitted by create_pool_for_school"
    );
    assert!(
        find_event(&env, &events, "schl_lnkd").is_some(),
        "schl_lnkd event must be emitted by create_pool_for_school"
    );
}

// ── (5) Events are emitted even after multiple operations ─────────────────────

#[test]
fn test_set_pool_token_multiple_updates_emit_events() {
    let env = Env::default();
    env.mock_all_auths();
    let (contract_id, _admin, sponsor) = setup(&env);
    let client = ContractClient::new(&env, &contract_id);

    let pool_id = client.create_pool(
        &sponsor,
        &String::from_str(&env, "Pool"),
        &String::from_str(&env, "desc"),
        &1_000_000_000i128,
        &200_000u64,
    );

    let token1_admin = Address::generate(&env);
    let token2_admin = Address::generate(&env);
    let token1 = env.register_stellar_asset_contract_v2(token1_admin).address();
    let token2 = env.register_stellar_asset_contract_v2(token2_admin).address();

    client.set_pool_token(&pool_id, &token1);
    client.set_pool_token(&pool_id, &token2);

    // Both updates must have emitted pool_tok events (at least 2 total).
    let events = env.events().all();
    let count = events
        .iter()
        .filter(|(_, topics, _)| {
            if let Some(first) = topics.get(0) {
                if let Ok(s) = Symbol::try_from_val(&env, &first) {
                    return s == Symbol::new(&env, "pool_tok");
                }
            }
            false
        })
        .count();
    assert!(count >= 2, "Expected at least 2 pool_tok events, got {count}");
}
