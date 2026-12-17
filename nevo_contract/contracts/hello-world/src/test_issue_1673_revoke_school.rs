//! Issue #1673 — the admin can revoke a school's registration.

use super::test_claim_support::ClaimPool;
use super::*;
use soroban_sdk::{
    testutils::{Address as _, Events, MockAuth, MockAuthInvoke},
    IntoVal, Val,
};

fn applicant(p: &ClaimPool) -> Address {
    let student = Address::generate(&p.env);
    p.client.apply_to_pool(
        &p.pool_id,
        &student,
        &String::from_str(&p.env, "application"),
    );
    student
}

fn revoke_as(p: &ClaimPool, caller: &Address) -> bool {
    p.client
        .mock_auths(&[MockAuth {
            address: caller,
            invoke: &MockAuthInvoke {
                contract: &p.client.address,
                fn_name: "revoke_school",
                args: (&p.school,).into_val(&p.env),
                sub_invokes: &[],
            },
        }])
        .try_revoke_school(&p.school)
        .is_ok()
}

#[test]
fn only_the_admin_can_revoke_a_school() {
    let p = ClaimPool::new(1_000);

    assert!(!revoke_as(&p, &p.school));
    assert!(!revoke_as(&p, &p.sponsor));
    assert!(p.client.is_school_registered(&p.school));

    assert!(revoke_as(&p, &p.admin));
    assert!(!p.client.is_school_registered(&p.school));
}

#[test]
fn revoking_emits_an_event_with_the_removed_metadata() {
    let p = ClaimPool::new(1_000);
    p.client.revoke_school(&p.school);

    let expected: Vec<(Address, Vec<Val>, Val)> = soroban_sdk::vec![
        &p.env,
        (
            p.client.address.clone(),
            soroban_sdk::vec![
                &p.env,
                SCHOOL_REVOKED.into_val(&p.env),
                p.school.into_val(&p.env)
            ],
            BytesN::from_array(&p.env, &[1; 32]).into_val(&p.env),
        ),
    ];
    assert_eq!(
        p.env.events().all().filter_by_contract(&p.client.address),
        expected
    );
}

#[test]
fn unregistered_or_already_revoked_schools_cannot_be_revoked() {
    let p = ClaimPool::new(1_000);
    let not_registered = Err(Ok(ContractError::SchoolNotRegistered.into()));

    assert_eq!(
        p.client.try_revoke_school(&Address::generate(&p.env)),
        not_registered
    );
    p.client.revoke_school(&p.school);
    assert_eq!(p.client.try_revoke_school(&p.school), not_registered);
}

#[test]
fn revoked_school_cannot_be_linked_to_a_new_pool() {
    let p = ClaimPool::new(1_000);
    p.client.revoke_school(&p.school);

    assert_eq!(
        p.client.try_create_pool_for_school(
            &p.sponsor,
            &String::from_str(&p.env, "New Pool"),
            &String::from_str(&p.env, "Description"),
            &1_000,
            &p.school,
            &100_000,
        ),
        Err(Ok(ContractError::SchoolNotRegistered.into()))
    );
}

#[test]
fn revoked_school_cannot_approve_applications() {
    let p = ClaimPool::new(1_000);
    let student = applicant(&p);
    p.client.revoke_school(&p.school);

    assert_eq!(
        p.client
            .try_approve_application(&p.pool_id, &p.school, &student, &true),
        Err(Ok(ContractError::SchoolNotRegistered.into()))
    );
    // The same decision through the generic setter.
    assert_eq!(
        p.client.try_set_application_status(
            &p.school,
            &p.pool_id,
            &student,
            &ApplicationStatus::Approved,
        ),
        Err(Ok(ContractError::SchoolNotRegistered.into()))
    );
    assert_eq!(
        p.client.get_application_status(&p.pool_id, &student),
        ApplicationStatus::Pending
    );
}

#[test]
fn admin_can_still_decide_applications_of_a_revoked_school() {
    let p = ClaimPool::new(1_000);
    let student = applicant(&p);
    p.client.revoke_school(&p.school);

    p.client.set_application_status(
        &p.admin,
        &p.pool_id,
        &student,
        &ApplicationStatus::Approved,
    );
    assert_eq!(
        p.client.get_application_status(&p.pool_id, &student),
        ApplicationStatus::Approved
    );
}

#[test]
fn registering_again_reinstates_the_school() {
    let p = ClaimPool::new(1_000);
    let student = applicant(&p);
    p.client.revoke_school(&p.school);
    p.client
        .register_school(&p.school, &BytesN::from_array(&p.env, &[2; 32]));

    p.client.set_application_status(
        &p.school,
        &p.pool_id,
        &student,
        &ApplicationStatus::Approved,
    );
}
