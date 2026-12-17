#![cfg(test)]

//! Issue #1459 — `set_pool_token` overwrites POOL_TOKEN_PREFIX with no guard
//! against existing collected balance or a previously different token.

use super::*;
use soroban_sdk::{
    testutils::{Address as _, Ledger},
    token::StellarAssetClient,
    Address, BytesN, Env, String, Symbol,
};

fn create_token(env: &Env, amount: i128, recipient: &Address) -> Address {
    let admin = Address::generate(env);
    let token = env.register_stellar_asset_contract_v2(admin.clone());
    let sac = StellarAssetClient::new(env, &token.address());
    sac.mint(recipient, &amount);
    token.address()
}

fn stored_pool_token(env: &Env, contract_id: &Address, pool_id: u32) -> Option<Address> {
    env.as_contract(contract_id, || {
        let key = (Symbol::new(env, "pool_token"), pool_id);
        env.storage().persistent().get::<_, Address>(&key)
    })
}

fn approved(_env: &Env) -> ApplicationStatus {
    ApplicationStatus::Approved
}

#[test]
fn test_token_swap_after_donation_is_rejected_and_refund_still_works() {
    // 100 seconds at 5 seconds per ledger.
    const FUNDING_LEDGERS: u32 = 20;

    let env = Env::default();
    env.mock_all_auths();
    env.ledger()
        .with_mut(|ledger| ledger.min_persistent_entry_ttl = 20_000);

    let contract_id = env.register(Contract, ());
    let client = ContractClient::new(&env, &contract_id);

    let creator = Address::generate(&env);
    let donor = Address::generate(&env);
    let token_a = create_token(&env, 1_000_000, &donor);
    let token_b = create_token(&env, 1_000_000, &creator);

    let pool_id = client.create_pool(
        &creator,
        &String::from_str(&env, "1459 Refund Pool"),
        &String::from_str(&env, "Token swap then refund"),
        &(1_000_000i128),
        &100u64,
    );

    client.set_pool_deadline(&pool_id, &FUNDING_LEDGERS);
    client.set_pool_token(&pool_id, &token_a);
    client.donate_with_token(&pool_id, &donor, &token_a, &500_000i128);
    assert_eq!(
        client.try_set_pool_token(&pool_id, &token_b),
        Err(Ok(ContractError::PoolTokenLocked.into()))
    );
    env.ledger()
        .set_sequence_number(FUNDING_LEDGERS + REFUND_GRACE_PERIOD_LEDGERS);
    client.refund_donation(&pool_id, &donor, &token_a);
    assert_eq!(
        soroban_sdk::token::Client::new(&env, &token_a).balance(&donor),
        1_000_000
    );
}

#[test]
fn test_claim_funds_rejects_unrelated_token() {
    let env = Env::default();
    env.mock_all_auths();

    let contract_id = env.register(Contract, ());
    let client = ContractClient::new(&env, &contract_id);

    let creator = Address::generate(&env);
    let student = Address::generate(&env);
    let admin = Address::generate(&env);
    let school = Address::generate(&env);
    let token_a = create_token(&env, 1_000_000, &contract_id);
    let token_b = create_token(&env, 1_000_000, &contract_id);
    // The donor needs A to fund the pool through donate_with_token.
    StellarAssetClient::new(&env, &token_a).mint(&creator, &500_000i128);

    client.set_admin(&admin);
    client.register_school(&school, &BytesN::from_array(&env, &[0u8; 32]));
    let pool_id = client.create_pool_for_school(
        &creator,
        &String::from_str(&env, "1459 Claim Pool"),
        &String::from_str(&env, "Claim in unrelated token"),
        &1_000_000i128,
        &school,
        &100_000u64,
    );

    client.set_pool_token(&pool_id, &token_a);
    client.donate_with_token(&pool_id, &creator, &token_a, &500_000i128);
    client.apply_to_pool(
        &pool_id,
        &student,
        &String::from_str(&env, "application"),
    );
    client.set_application_status(&admin, &pool_id, &student, &approved(&env));

    assert_eq!(
        client.try_claim_funds(&student, &pool_id, &100_000i128, &token_b),
        Err(Ok(ContractError::TokenTransferFailed.into()))
    );

    let student_balance_b =
        soroban_sdk::token::Client::new(&env, &token_b).balance(&student);
    assert_eq!(student_balance_b, 0);

    let stored = stored_pool_token(&env, &contract_id, pool_id);
    assert_eq!(stored, Some(token_a));
}
