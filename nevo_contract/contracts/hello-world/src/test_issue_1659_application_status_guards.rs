#![cfg(test)]
//! Issue #1659 — `set_application_status` must not bypass the guards that
//! `approve_application` enforces.
//!
//! Covers:
//! 1. Students who never applied.
//! 2. Closed and cancelled pools.
//! 3. Applications that already have claimed funds.
//! 4. Status transitions outside the documented state machine.
//! 5. Callers other than the linked school or the admin.

use super::*;
use soroban_sdk::{testutils::Address as _, Address, BytesN, Env, String};

struct Fixture<'a> {
    client: ContractClient<'a>,
    admin: Address,
    school: Address,
    student: Address,
    pool_id: u32,
}

/// A school-linked pool with one pending application from `student`.
fn setup(env: &Env) -> Fixture<'_> {
    env.mock_all_auths();
    let client = ContractClient::new(env, &env.register(Contract, ()));

    let admin = Address::generate(env);
    client.set_admin(&admin);
    let school = Address::generate(env);
    client.register_school(&school, &BytesN::from_array(env, &[1u8; 32]));
    let pool_id = client.create_pool_for_school(
        &Address::generate(env),
        &String::from_str(env, "Guarded Pool"),
        &String::from_str(env, "Description"),
        &1_000i128,
        &school,
        &200_000u64,
    );
    let student = Address::generate(env);
    client.apply_to_pool(&pool_id, &student, &String::from_str(env, "application"));

    Fixture {
        client,
        admin,
        school,
        student,
        pool_id,
    }
}

/// Record a claim directly, so the test does not depend on the claim flow.
fn record_claim(env: &Env, f: &Fixture<'_>, amount: i128) {
    let mut application = f.client.get_application(&f.pool_id, &f.student).unwrap();
    application.amount_claimed = amount;
    env.as_contract(&f.client.address, || {
        env.storage().persistent().set(
            &(
                Symbol::new(env, CLAIMED_AMOUNT_PREFIX),
                f.pool_id,
                f.student.clone(),
            ),
            &application,
        );
    });
}

// ── (1) Non-applicants ────────────────────────────────────────────────────────

#[test]
fn test_set_status_rejects_student_who_never_applied() {
    let env = Env::default();
    let f = setup(&env);
    let stranger = Address::generate(&env);

    for caller in [&f.school, &f.admin] {
        assert_eq!(
            f.client.try_set_application_status(
                caller,
                &f.pool_id,
                &stranger,
                &ApplicationStatus::Approved
            ),
            Err(Ok(ContractError::StudentHasNotApplied.into()))
        );
    }
    assert!(f.client.get_application(&f.pool_id, &stranger).is_none());
}

// ── (2) Closed and cancelled pools ────────────────────────────────────────────

#[test]
fn test_status_cannot_change_on_cancelled_pool() {
    let env = Env::default();
    let f = setup(&env);
    f.client.set_pool_state(&f.pool_id, &PoolState::Cancelled);

    for caller in [&f.school, &f.admin] {
        assert_eq!(
            f.client.try_set_application_status(
                caller,
                &f.pool_id,
                &f.student,
                &ApplicationStatus::Approved
            ),
            Err(Ok(ContractError::InvalidPoolState.into()))
        );
    }
    assert_eq!(
        f.client.get_application_status(&f.pool_id, &f.student),
        ApplicationStatus::Pending
    );
}

#[test]
fn test_status_cannot_change_on_closed_pool() {
    let env = Env::default();
    let f = setup(&env);
    f.client.set_pool_state(&f.pool_id, &PoolState::Disbursed);
    f.client.close_pool(&f.pool_id);

    for caller in [&f.school, &f.admin] {
        assert_eq!(
            f.client.try_set_application_status(
                caller,
                &f.pool_id,
                &f.student,
                &ApplicationStatus::Approved
            ),
            Err(Ok(ContractError::PoolIsClosed.into()))
        );
    }
    assert_eq!(
        f.client.get_application_status(&f.pool_id, &f.student),
        ApplicationStatus::Pending
    );
}

#[test]
fn test_revoke_rejected_on_cancelled_pool() {
    let env = Env::default();
    let f = setup(&env);
    f.client
        .approve_application(&f.pool_id, &f.school, &f.student, &true);
    f.client.set_pool_state(&f.pool_id, &PoolState::Cancelled);

    assert_eq!(
        f.client
            .try_revoke_application(&f.pool_id, &f.school, &f.student),
        Err(Ok(ContractError::InvalidPoolState.into()))
    );
}

// ── (3) Already claimed ───────────────────────────────────────────────────────

#[test]
fn test_status_cannot_change_after_claim() {
    let env = Env::default();
    let f = setup(&env);
    f.client.set_application_status(
        &f.school,
        &f.pool_id,
        &f.student,
        &ApplicationStatus::Approved,
    );
    record_claim(&env, &f, 1);

    for status in [
        ApplicationStatus::Pending,
        ApplicationStatus::Approved,
        ApplicationStatus::Rejected,
        ApplicationStatus::Revoked,
    ] {
        assert_eq!(
            f.client
                .try_set_application_status(&f.school, &f.pool_id, &f.student, &status),
            Err(Ok(ContractError::InvalidStatusTransition.into()))
        );
    }
    assert_eq!(
        f.client.get_application_status(&f.pool_id, &f.student),
        ApplicationStatus::Approved
    );
}

// ── (4) Invalid transitions ───────────────────────────────────────────────────

#[test]
fn test_invalid_transitions_rejected() {
    let env = Env::default();
    let f = setup(&env);
    let set = |status: ApplicationStatus| {
        f.client
            .try_set_application_status(&f.school, &f.pool_id, &f.student, &status)
    };
    let invalid = Err(Ok(ContractError::InvalidStatusTransition.into()));

    // From Pending.
    assert_eq!(set(ApplicationStatus::Pending), invalid);
    assert_eq!(set(ApplicationStatus::Revoked), invalid);

    // From Rejected.
    assert!(set(ApplicationStatus::Rejected).is_ok());
    assert_eq!(set(ApplicationStatus::Pending), invalid);
    assert_eq!(set(ApplicationStatus::Revoked), invalid);

    // From Approved.
    assert!(set(ApplicationStatus::Approved).is_ok());
    assert_eq!(set(ApplicationStatus::Pending), invalid);
    assert_eq!(set(ApplicationStatus::Rejected), invalid);

    // Revoked is terminal.
    assert!(set(ApplicationStatus::Revoked).is_ok());
    assert_eq!(set(ApplicationStatus::Approved), invalid);
}

// ── (5) Callers ───────────────────────────────────────────────────────────────

#[test]
fn test_unrelated_caller_cannot_set_or_revoke_status() {
    let env = Env::default();
    let f = setup(&env);
    let attacker = Address::generate(&env);

    assert_eq!(
        f.client.try_set_application_status(
            &attacker,
            &f.pool_id,
            &f.student,
            &ApplicationStatus::Approved
        ),
        Err(Ok(ContractError::UnauthorizedAdmin.into()))
    );

    f.client
        .approve_application(&f.pool_id, &f.school, &f.student, &true);
    assert_eq!(
        f.client
            .try_revoke_application(&f.pool_id, &attacker, &f.student),
        Err(Ok(ContractError::UnauthorizedAdmin.into()))
    );
}

/// Both entry points used to authorize the school twice in one invocation,
/// which the host rejects, so neither could succeed under normal auth.
#[test]
fn test_approve_and_revoke_authorize_school_once() {
    let env = Env::default();
    let f = setup(&env);

    f.client
        .approve_application(&f.pool_id, &f.school, &f.student, &true);
    assert_eq!(
        f.client.get_application_status(&f.pool_id, &f.student),
        ApplicationStatus::Approved
    );

    f.client
        .revoke_application(&f.pool_id, &f.school, &f.student);
    assert_eq!(
        f.client.get_application_status(&f.pool_id, &f.student),
        ApplicationStatus::Revoked
    );
}
