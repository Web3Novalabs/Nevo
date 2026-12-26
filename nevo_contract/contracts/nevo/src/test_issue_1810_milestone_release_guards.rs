#![cfg(test)]
//! Issue #1810 — `release_milestone` must respect application and pool state,
//! and re-running setup must not wipe release history.

use super::test_support_pool_flow::{flow, GOAL};
use super::*;
use soroban_sdk::testutils::Address as _;

fn code<T: core::fmt::Debug, E: core::fmt::Debug>(
    r: Result<Result<T, E>, Result<soroban_sdk::Error, soroban_sdk::InvokeError>>,
) -> ContractError {
    match r {
        Err(Ok(e)) => ContractError::try_from(e).expect("contract error"),
        other => panic!("expected contract error, got {other:?}"),
    }
}

#[test]
fn released_milestone_is_recorded_and_setup_cannot_wipe_it() {
    let f = flow();
    let student = f.approved_student(GOAL);
    f.client
        .setup_application_milestones(&f.pool_id, &student, &f.milestones(&[400, 600]));
    f.client.release_milestone(&f.pool_id, &f.school, &student, &0);
    assert_eq!(f.client.get_released_total(&f.pool_id, &student), 400);

    let r = f
        .client
        .try_setup_application_milestones(&f.pool_id, &student, &f.milestones(&[500, 500]));
    assert_eq!(code(r), ContractError::MilestonesAlreadyReleased);
    assert_eq!(f.client.get_released_total(&f.pool_id, &student), 400);
    assert_eq!(f.client.get_released_flags(&f.pool_id, &student).get(0), Some(true));
}

#[test]
fn setup_is_allowed_again_while_nothing_is_released() {
    let f = flow();
    let student = f.approved_student(GOAL);
    f.client
        .setup_application_milestones(&f.pool_id, &student, &f.milestones(&[400, 600]));
    f.client
        .setup_application_milestones(&f.pool_id, &student, &f.milestones(&[500, 500]));
    assert_eq!(f.client.get_milestones(&f.pool_id, &student).len(), 2);
}

#[test]
fn revoked_student_cannot_receive_a_release() {
    let f = flow();
    let student = f.approved_student(GOAL);
    f.client
        .setup_application_milestones(&f.pool_id, &student, &f.milestones(&[GOAL]));
    f.revoke(&student);
    let r = f.client.try_release_milestone(&f.pool_id, &f.school, &student, &0);
    assert_eq!(code(r), ContractError::ApplicationNotApproved);
    assert_eq!(f.client.get_released_total(&f.pool_id, &student), 0);
}

#[test]
fn rejected_student_cannot_receive_a_release() {
    let f = flow();
    let student = f.approved_student(GOAL);
    f.client
        .setup_application_milestones(&f.pool_id, &student, &f.milestones(&[GOAL]));
    let contract_id = f.client.address.clone();
    f.env.as_contract(&contract_id, || {
        let key = (Symbol::new(&f.env, CLAIMED_AMOUNT_PREFIX), f.pool_id, student.clone());
        let mut app: Application = f.env.storage().persistent().get(&key).unwrap();
        app.status = ApplicationStatus::Rejected;
        f.env.storage().persistent().set(&key, &app);
    });
    let r = f.client.try_release_milestone(&f.pool_id, &f.school, &student, &0);
    assert_eq!(code(r), ContractError::ApplicationNotApproved);
}

#[test]
fn release_rejected_for_cancelled_paused_and_closed_pools() {
    for state in [PoolState::Cancelled, PoolState::Paused, PoolState::Disbursed, PoolState::Closed] {
        let f = flow();
        let student = f.approved_student(GOAL);
        f.client
            .setup_application_milestones(&f.pool_id, &student, &f.milestones(&[GOAL]));
        f.client.set_pool_state(&f.pool_id, &state);
        let r = f.client.try_release_milestone(&f.pool_id, &f.school, &student, &0);
        assert_eq!(code(r), ContractError::InvalidPoolState, "state {state:?}");
    }
}

#[test]
fn release_allowed_for_active_and_completed_pools() {
    for state in [PoolState::Active, PoolState::Completed] {
        let f = flow();
        let student = f.approved_student(GOAL);
        f.client
            .setup_application_milestones(&f.pool_id, &student, &f.milestones(&[GOAL]));
        f.client.set_pool_state(&f.pool_id, &state);
        f.client.release_milestone(&f.pool_id, &f.school, &student, &0);
        assert_eq!(f.client.get_released_total(&f.pool_id, &student), GOAL);
    }
}

#[test]
fn out_of_bounds_and_double_release_use_typed_errors() {
    let f = flow();
    let student = f.approved_student(GOAL);
    f.client
        .setup_application_milestones(&f.pool_id, &student, &f.milestones(&[GOAL]));
    let r = f.client.try_release_milestone(&f.pool_id, &f.school, &student, &5);
    assert_eq!(code(r), ContractError::MilestoneIndexOutOfBounds);
    f.client.release_milestone(&f.pool_id, &f.school, &student, &0);
    let r = f.client.try_release_milestone(&f.pool_id, &f.school, &student, &0);
    assert_eq!(code(r), ContractError::MilestoneAlreadyReleased);
}

#[test]
fn batch_release_rejects_duplicate_indexes_without_releasing_anything() {
    let f = flow();
    let student = f.approved_student(GOAL);
    f.client
        .setup_application_milestones(&f.pool_id, &student, &f.milestones(&[400, 600]));
    let mut idx = Vec::new(&f.env);
    idx.push_back(0u32);
    idx.push_back(0u32);
    let r = f.client.try_release_milestones(&f.pool_id, &f.school, &student, &idx);
    assert_eq!(code(r), ContractError::DuplicateMilestoneIndex);
    assert_eq!(f.client.get_released_total(&f.pool_id, &student), 0);

    let mut ok = Vec::new(&f.env);
    ok.push_back(1u32);
    f.client.release_milestones(&f.pool_id, &f.school, &student, &ok);
    assert_eq!(f.client.get_released_total(&f.pool_id, &student), 600);
}

#[test]
fn setup_requires_milestones_and_an_approved_application() {
    let f = flow();
    let student = f.approved_student(GOAL);
    let r = f
        .client
        .try_setup_application_milestones(&f.pool_id, &student, &f.milestones(&[]));
    assert_eq!(code(r), ContractError::MilestonesRequired);

    let pending = Address::generate(&f.env);
    f.client
        .apply_to_pool(&f.pool_id, &pending, &String::from_str(&f.env, "pending"));
    let r = f
        .client
        .try_setup_application_milestones(&f.pool_id, &pending, &f.milestones(&[GOAL]));
    assert_eq!(code(r), ContractError::ApplicationNotApproved);
}
