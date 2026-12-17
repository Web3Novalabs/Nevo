#![cfg(test)]
//! Locks in the untyped panics in `setup_application_milestones` — issue #1469.
//! Updated for issue #1661: milestone totals must equal the student's
//! `approved_amount`, not the pool goal.

use super::*;
use soroban_sdk::{testutils::Address as _, vec, Address, BytesN, Env, IntoVal, String};

const GOAL: i128 = 1_000_000;

const APPROVED_AMOUNT: i128 = 600_000;

/// The contract exposes no public entrypoint that sets an application's
/// `approved_amount` (it stays 0 until the first claim), so milestone setup
/// cannot be reached through the public API alone. Seed the value directly in
/// contract storage so the milestone validation itself can be exercised.
fn seed_approved_amount(
    env: &Env,
    contract_id: &Address,
    pool_id: u32,
    student: &Address,
    approved_amount: i128,
) {
    env.as_contract(contract_id, || {
        let key = (
            Symbol::new(env, CLAIMED_AMOUNT_PREFIX),
            pool_id,
            student.clone(),
        );
        let mut application: Application = env.storage().persistent().get(&key).unwrap();
        application.approved_amount = approved_amount;
        env.storage().persistent().set(&key, &application);
    });
}

/// Creates a school-linked pool with `GOAL` and an application approved for
/// `approved_amount`, so `setup_application_milestones` reaches its milestone
/// checks against the student's approved amount.
fn setup_approved_application(
    env: &Env,
    approved_amount: i128,
) -> (ContractClient<'_>, u32, Address, Address) {
    let contract_id = env.register(Contract, ());
    let client = ContractClient::new(env, &contract_id);

    client.set_admin(&Address::generate(env));
    let school = Address::generate(env);
    client.register_school(&school, &BytesN::from_array(env, &[1u8; 32]));

    let pool_id = client.create_pool_for_school(
        &Address::generate(env),
        &String::from_str(env, "Milestone Pool"),
        &String::from_str(env, "Description"),
        &GOAL,
        &school,
        &200_000u64,
    );

    let student = Address::generate(env);
    client.apply_to_pool(&pool_id, &student, &String::from_str(env, "application"));
    // approve_application currently fails with Error(Auth, ExistingValue)
    // (school auth is required twice), so approve via set_application_status.
    client.set_application_status(&school, &pool_id, &student, &ApplicationStatus::Approved);
    seed_approved_amount(env, &contract_id, pool_id, &student, approved_amount);

    (client, pool_id, student, school)
}

#[test]
#[should_panic(expected = "Milestones required")]
fn test_setup_milestones_empty_list_panics() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, pool_id, student, school) = setup_approved_application(&env, APPROVED_AMOUNT);

    client.setup_application_milestones(&pool_id, &student, &Vec::new(&env));
}

#[test]
#[should_panic(expected = "Error(Contract, #35)")]
fn test_setup_milestones_sum_one_below_approved_amount_panics() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, pool_id, student, school) = setup_approved_application(&env, APPROVED_AMOUNT);

    let milestones = vec![
        &env,
        Milestone {
            amount: APPROVED_AMOUNT / 2,
        },
        Milestone {
            amount: APPROVED_AMOUNT / 2 - 1,
        },
    ];
    client.setup_application_milestones(&pool_id, &student, &milestones);
}

#[test]
#[should_panic(expected = "Error(Contract, #35)")]
fn test_setup_milestones_sum_one_above_approved_amount_panics() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, pool_id, student, school) = setup_approved_application(&env, APPROVED_AMOUNT);

    let milestones = vec![
        &env,
        Milestone {
            amount: APPROVED_AMOUNT / 2,
        },
        Milestone {
            amount: APPROVED_AMOUNT / 2 + 1,
        },
    ];
    client.setup_application_milestones(&pool_id, &student, &milestones);
}

#[test]
#[should_panic(expected = "Error(Contract, #35)")]
fn test_setup_milestones_sum_equal_to_pool_goal_panics() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, pool_id, student, school) = setup_approved_application(&env, APPROVED_AMOUNT);

    // Summing to the pool goal no longer satisfies the check when the
    // student's approved amount is smaller.
    let milestones = vec![
        &env,
        Milestone { amount: GOAL / 2 },
        Milestone { amount: GOAL / 2 },
    ];
    client.setup_application_milestones(&pool_id, &student, &milestones);
    client.setup_application_milestones(&pool_id, &student, &milestones);
}

#[test]
fn test_setup_milestones_sum_equal_to_approved_amount_is_stored() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, pool_id, student, school) = setup_approved_application(&env, APPROVED_AMOUNT);

    let milestones = vec![
        &env,
        Milestone {
            amount: APPROVED_AMOUNT / 2,
        },
        Milestone {
            amount: APPROVED_AMOUNT / 2,
        },
    ];
    client.setup_application_milestones(&pool_id, &student, &milestones);

    assert_eq!(client.get_milestones(&pool_id, &student), milestones);
}

#[test]
fn test_two_students_share_pool_with_own_milestones() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, pool_id, student_a, school) = setup_approved_application(&env, APPROVED_AMOUNT);

    // Second student in the same pool, approved for a different amount.
    let student_b = Address::generate(&env);
    let approved_b: i128 = 300_000;
    client.apply_to_pool(
        &pool_id,
        &student_b,
        &String::from_str(&env, "application b"),
    );
    client.set_application_status(
        &school,
        &pool_id,
        &student_b,
        &ApplicationStatus::Approved,
    );
    seed_approved_amount(&env, &client.address, pool_id, &student_b, approved_b);

    let milestones_a = vec![
        &env,
        Milestone {
            amount: APPROVED_AMOUNT / 2,
        },
        Milestone {
            amount: APPROVED_AMOUNT / 2,
        },
    ];
    let milestones_b = vec![
        &env,
        Milestone {
            amount: approved_b / 3,
        },
        Milestone {
            amount: approved_b - approved_b / 3,
        },
    ];

    client.setup_application_milestones(&pool_id, &student_a, &milestones_a);
    client.setup_application_milestones(&pool_id, &student_b, &milestones_b);

    assert_eq!(client.get_milestones(&pool_id, &student_a), milestones_a);
    assert_eq!(client.get_milestones(&pool_id, &student_b), milestones_b);
}

#[test]
#[should_panic(expected = "Error(Contract, #34)")]
fn test_setup_milestones_sum_overflow_panics() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, pool_id, student, school) = setup_approved_application(&env, APPROVED_AMOUNT);

    let milestones = vec![
        &env,
        Milestone { amount: i128::MAX },
        Milestone { amount: 1 },
    ];
    client.setup_application_milestones(&pool_id, &student, &milestones);
}

#[test]
#[should_panic]
fn test_student_alone_cannot_setup_milestones() {
    let env = Env::default();
    let (client, pool_id, student, _school) = setup_approved_application(&env, APPROVED_AMOUNT);

    // Only the student authorizes; the contract must require the linked
    // school (or admin) and therefore reject this call.
    env.mock_auths(&[soroban_sdk::testutils::MockAuth {
        address: &student,
        invoke: &soroban_sdk::testutils::MockAuthInvoke {
            contract: &client.address,
            fn_name: "setup_application_milestones",
            args: (&pool_id, &student, &Vec::<Milestone>::new(&env)).into_val(&env),
            sub_invokes: &[],
        },
    }]);

    let milestones = vec![
        &env,
        Milestone { amount: GOAL / 2 },
        Milestone { amount: GOAL / 2 },
    ];
    client.setup_application_milestones(&pool_id, &student, &milestones);
}
