#![cfg(test)]

//! Tests for Issue #1455, fixed by #1648 — `claim_funds` used to derive
//! `approved_amount` from `pool.collected`, so one student could drain the
//! pool and every approved student saw the whole pool as theirs.
//!
//! `approved_amount` now only comes from `set_approved_amount`.

use super::*;
use soroban_sdk::{
    testutils::Address as _,
    token::{Client as TokenClient, StellarAssetClient},
    Address, BytesN, Env, String,
};

const GOAL: i128 = 900_000_000;
const COLLECTED: i128 = 500_000_000;

struct Fixture<'a> {
    client: ContractClient<'a>,
    school: Address,
    token: Address,
    pool_id: u32,
}

/// A school-linked pool that has raised `COLLECTED` of `GOAL`, with the tokens
/// held by the contract.
fn setup(env: &Env) -> Fixture<'_> {
    env.mock_all_auths();
    let contract_id = env.register(Contract, ());
    let client = ContractClient::new(env, &contract_id);

    client.set_admin(&Address::generate(env));
    let school = Address::generate(env);
    client.register_school(&school, &BytesN::from_array(env, &[0u8; 32]));

    let creator = Address::generate(env);
    let pool_id = client.create_pool_for_school(
        &creator,
        &String::from_str(env, "Issue 1455 Pool"),
        &String::from_str(env, "Claims are capped by the approved amount"),
        &GOAL,
        &school,
        &100_000u64,
    );

    let token = env
        .register_stellar_asset_contract_v2(Address::generate(env))
        .address();
    StellarAssetClient::new(env, &token).mint(&contract_id, &COLLECTED);
    client.set_pool_token(&pool_id, &token);
    client.donate(&pool_id, &creator, &COLLECTED);

    Fixture {
        client,
        school,
        token,
        pool_id,
    }
}

/// An approved student with no approved amount yet.
fn approved_student(env: &Env, f: &Fixture<'_>) -> Address {
    let student = Address::generate(env);
    f.client
        .apply_to_pool(&f.pool_id, &student, &String::from_str(env, "application"));
    f.client.set_application_status(
        &f.school,
        &f.pool_id,
        &student,
        &ApplicationStatus::Approved,
    );
    student
}

/// Approve `amount` and release all of it as a single milestone.
fn approve_and_release(env: &Env, f: &Fixture<'_>, student: &Address, amount: i128) {
    f.client
        .set_approved_amount(&f.school, &f.pool_id, student, &amount);
    f.client.setup_application_milestones(
        &f.pool_id,
        student,
        &soroban_sdk::vec![env, Milestone { amount }],
    );
    f.client
        .release_milestone(&f.pool_id, &f.school, student, &0);
}

/// Part 1: the first claimant can no longer drain `pool.collected`.
#[test]
fn test_claimant_is_capped_by_approved_amount_not_collected() {
    let env = Env::default();
    let f = setup(&env);
    let student = approved_student(&env, &f);
    approve_and_release(&env, &f, &student, 200_000_000);

    for over_claim in [200_000_001, COLLECTED] {
        assert_eq!(
            f.client
                .try_claim_funds(&student, &f.pool_id, &over_claim, &f.token),
            Err(Ok(ContractError::OverdrawAttempt.into()))
        );
    }

    f.client
        .claim_funds(&student, &f.pool_id, &200_000_000, &f.token);
    let application = f.client.get_application(&f.pool_id, &student).unwrap();
    assert_eq!(application.approved_amount, 200_000_000);
    assert_eq!(application.amount_claimed, 200_000_000);

    assert_eq!(
        f.client
            .try_claim_funds(&student, &f.pool_id, &1, &f.token),
        Err(Ok(ContractError::OverdrawAttempt.into()))
    );
}

/// Part 2: two approved students each see only their own share, and one
/// claiming in full does not affect the other.
#[test]
fn test_two_approved_students_each_claim_their_own_share() {
    let env = Env::default();
    let f = setup(&env);
    let student_a = approved_student(&env, &f);
    let student_b = approved_student(&env, &f);
    approve_and_release(&env, &f, &student_a, 300_000_000);
    approve_and_release(&env, &f, &student_b, 200_000_000);

    assert_eq!(
        f.client
            .try_claim_funds(&student_a, &f.pool_id, &COLLECTED, &f.token),
        Err(Ok(ContractError::OverdrawAttempt.into()))
    );

    f.client
        .claim_funds(&student_a, &f.pool_id, &300_000_000, &f.token);
    f.client
        .claim_funds(&student_b, &f.pool_id, &200_000_000, &f.token);

    // Each student receives their share less the 1% protocol fee.
    let token = TokenClient::new(&env, &f.token);
    assert_eq!(token.balance(&student_a), 297_000_000);
    assert_eq!(token.balance(&student_b), 198_000_000);
    assert_eq!(f.client.get_unclaimed_fees(&f.token), 5_000_000);
}

/// A zero approved amount means nothing can be claimed, not everything.
#[test]
fn test_approved_student_without_amount_cannot_claim() {
    let env = Env::default();
    let f = setup(&env);
    let student = approved_student(&env, &f);

    assert_eq!(
        f.client
            .try_claim_funds(&student, &f.pool_id, &1, &f.token),
        Err(Ok(ContractError::OverdrawAttempt.into()))
    );
    let application = f.client.get_application(&f.pool_id, &student).unwrap();
    assert_eq!(application.approved_amount, 0);
    assert_eq!(application.amount_claimed, 0);
}
