#![cfg(test)]

use super::*;
use crate::test_donate_support::donate_funded;
use soroban_sdk::{
    testutils::Address as _,
    Address, Env, String, Symbol,
};

fn seed_application(
    env: &Env,
    contract_id: &Address,
    pool_id: u32,
    index: u32,
    student: &Address,
    status: ApplicationStatus,
    approved_amount: i128,
    amount_claimed: i128,
) {
    env.as_contract(contract_id, || {
        let app_key = (Symbol::new(env, APPLICATION_PREFIX), pool_id, index);
        env.storage().persistent().set(
            &app_key,
            &(index, student.clone(), String::from_str(env, "application")),
        );

        let claim_key = (
            Symbol::new(env, CLAIMED_AMOUNT_PREFIX),
            pool_id,
            student.clone(),
        );
        env.storage().persistent().set(
            &claim_key,
            &Application {
                pool_id,
                student: student.clone(),
                application_data: String::from_str(env, "application"),
                status,
                approved_amount,
                amount_claimed,
            },
        );

        let count_key = (Symbol::new(env, APPLICATION_COUNT_PREFIX), pool_id);
        env.storage().persistent().set(&count_key, &index);
    });
}

#[test]
fn test_withdraw_unallocated_funds_with_no_applications_withdraws_entire_surplus() {
    let env = Env::default();
    env.mock_all_auths();
    let contract_id = env.register(Contract, ());
    let client = ContractClient::new(&env, &contract_id);

    let sponsor = Address::generate(&env);
    let pool_id = client.create_pool(
        &sponsor,
        &String::from_str(&env, "No Applications"),
        &String::from_str(&env, "All funds should be withdrawable"),
        &100_000_000i128,
        &200_000u64,
    );
    donate_funded(&client, &pool_id, &sponsor, &100_000_000i128);

    let token_address = client.get_pool_token(&pool_id);
    client.withdraw_unallocated_funds(&pool_id, &token_address);

    let pool_after = client.get_pool(&pool_id);
    assert_eq!(pool_after.3, 0i128);
}

#[test]
fn test_withdraw_unallocated_funds_excludes_locked_approved_application_funds() {
    let env = Env::default();
    env.mock_all_auths();
    let contract_id = env.register(Contract, ());
    let client = ContractClient::new(&env, &contract_id);

    let sponsor = Address::generate(&env);
    let pool_id = client.create_pool(
        &sponsor,
        &String::from_str(&env, "Locked Funds"),
        &String::from_str(&env, "Approved funds stay reserved"),
        &100_000_000i128,
        &200_000u64,
    );
    donate_funded(&client, &pool_id, &sponsor, &100_000_000i128);

    let student = Address::generate(&env);
    seed_application(
        &env,
        &contract_id,
        pool_id,
        1,
        &student,
        ApplicationStatus::Approved,
        80_000_000i128,
        20_000_000i128,
    );

    let token_address = client.get_pool_token(&pool_id);
    client.withdraw_unallocated_funds(&pool_id, &token_address);

    let pool_after = client.get_pool(&pool_id);
    assert_eq!(
        pool_after.3, 80_000_000i128,
        "Only the 20M surplus should be withdrawn: 20M was claimed and 60M is still owed"
    );
}

#[test]
#[should_panic(expected = "Error(Contract, #37)")]
fn test_withdraw_unallocated_funds_panics_when_locked_funds_exceed_collected() {
    let env = Env::default();
    env.mock_all_auths();
    let contract_id = env.register(Contract, ());
    let client = ContractClient::new(&env, &contract_id);

    let sponsor = Address::generate(&env);
    let pool_id = client.create_pool(
        &sponsor,
        &String::from_str(&env, "Insolvent Pool"),
        &String::from_str(&env, "Locked funds exceed total collected"),
        &100_000_000i128,
        &200_000u64,
    );
    donate_funded(&client, &pool_id, &sponsor, &50_000_000i128);

    let student = Address::generate(&env);
    seed_application(
        &env,
        &contract_id,
        pool_id,
        1,
        &student,
        ApplicationStatus::Approved,
        60_000_000i128,
        0i128,
    );

    let token_address = client.get_pool_token(&pool_id);
    client.withdraw_unallocated_funds(&pool_id, &token_address);
}
