#![cfg(test)]
//! Issue #1811 — explicit `cancel_pool` / `finalize_pool` transitions.

use super::test_support_pool_flow::{flow, GOAL};
use super::*;
use soroban_sdk::testutils::{Address as _, Events as _};

fn code<T: core::fmt::Debug, E: core::fmt::Debug>(
    r: Result<Result<T, E>, Result<soroban_sdk::Error, soroban_sdk::InvokeError>>,
) -> ContractError {
    match r {
        Err(Ok(e)) => ContractError::try_from(e).expect("contract error"),
        other => panic!("expected contract error, got {other:?}"),
    }
}

#[test]
fn transition_table_is_exactly_the_documented_one() {
    use PoolState::*;
    let all = [Active, Paused, Completed, Cancelled, Disbursed, Closed];
    let allowed = [
        (Active, Paused),
        (Active, Completed),
        (Active, Cancelled),
        (Active, Disbursed),
        (Paused, Active),
        (Paused, Cancelled),
        (Completed, Cancelled),
        (Completed, Disbursed),
        (Cancelled, Closed),
        (Disbursed, Closed),
    ];
    for from in &all {
        for to in &all {
            let expect = allowed.iter().any(|(a, b)| a == from && b == to);
            assert_eq!(pool_transition_allowed(from, to), expect, "{from:?} -> {to:?}");
        }
    }
}

#[test]
fn full_lifecycle_fund_approve_release_claim_finalize_close() {
    let f = flow();
    assert_eq!(f.client.get_pool_state(&f.pool_id), PoolState::Active);

    let student = f.approved_student(GOAL);
    f.client
        .setup_application_milestones(&f.pool_id, &student, &f.milestones(&[GOAL]));

    // Nothing claimed yet: cannot finalize.
    let r = f.client.try_finalize_pool(&f.sponsor, &f.pool_id);
    assert_eq!(code(r), ContractError::UnclaimedAllocationsRemain);

    f.client.release_milestone(&f.pool_id, &f.school, &student, &0);
    f.client.claim_funds(&student, &f.pool_id, &GOAL, &f.token);

    f.client.finalize_pool(&f.sponsor, &f.pool_id);
    assert_eq!(f.client.get_pool_state(&f.pool_id), PoolState::Disbursed);

    f.client.close_pool(&f.pool_id);
    assert_eq!(f.client.get_pool_state(&f.pool_id), PoolState::Closed);
}

#[test]
fn finalize_is_blocked_by_pending_applications() {
    let f = flow();
    let student = f.approved_student(GOAL);
    f.client
        .setup_application_milestones(&f.pool_id, &student, &f.milestones(&[GOAL]));
    f.client.release_milestone(&f.pool_id, &f.school, &student, &0);
    f.client.claim_funds(&student, &f.pool_id, &GOAL, &f.token);

    let waiting = Address::generate(&f.env);
    f.client
        .apply_to_pool(&f.pool_id, &waiting, &String::from_str(&f.env, "waiting"));
    let r = f.client.try_finalize_pool(&f.sponsor, &f.pool_id);
    assert_eq!(code(r), ContractError::PendingApplicationsRemain);
}

#[test]
fn finalize_requires_an_authorized_caller() {
    let f = flow();
    let stranger = Address::generate(&f.env);
    let r = f.client.try_finalize_pool(&stranger, &f.pool_id);
    assert_eq!(code(r), ContractError::UnauthorizedCaller);
}

#[test]
fn cancelled_pool_with_unrefunded_funds_cannot_be_closed_yet() {
    let f = flow();
    f.client.cancel_pool(&f.sponsor, &f.pool_id);
    assert_eq!(f.client.get_pool_state(&f.pool_id), PoolState::Cancelled);
    let r = f.client.try_close_pool(&f.pool_id);
    assert_eq!(code(r), ContractError::PoolHasUnrefundedFunds);
}

#[test]
fn cancelled_pool_refunds_donor_and_then_closes() {
    let env = soroban_sdk::Env::default();
    env.mock_all_auths();
    let contract_id = env.register(Contract, ());
    let client = ContractClient::new(&env, &contract_id);
    let admin = Address::generate(&env);
    client.set_admin(&admin);
    let token_admin = Address::generate(&env);
    let token = env.register_stellar_asset_contract_v2(token_admin).address();
    client.set_crowdfunding_token(&admin, &token);
    let sponsor = Address::generate(&env);
    let pool_id = client.create_pool(
        &sponsor,
        &String::from_str(&env, "Cancel"),
        &String::from_str(&env, "Cancel flow"),
        &GOAL,
        &200_000u64,
    );
    let donor = Address::generate(&env);
    client.donate(&pool_id, &donor, &300);
    soroban_sdk::token::StellarAssetClient::new(&env, &token).mint(&contract_id, &300);

    client.cancel_pool(&sponsor, &pool_id);
    client.refund_donation(&pool_id, &donor, &token);
    assert_eq!(client.get_total_raised(&pool_id), 0);
    client.close_pool(&pool_id);
    assert_eq!(client.get_pool_state(&pool_id), PoolState::Closed);
}

#[test]
fn sponsor_cannot_cancel_after_a_release_but_admin_can() {
    let f = flow();
    let student = f.approved_student(GOAL);
    f.client
        .setup_application_milestones(&f.pool_id, &student, &f.milestones(&[GOAL]));
    f.client.release_milestone(&f.pool_id, &f.school, &student, &0);

    let r = f.client.try_cancel_pool(&f.sponsor, &f.pool_id);
    assert_eq!(code(r), ContractError::UnauthorizedCaller);

    f.client.cancel_pool(&f.admin, &f.pool_id);
    assert_eq!(f.client.get_pool_state(&f.pool_id), PoolState::Cancelled);
}

#[test]
fn cancel_rejects_strangers_and_disbursed_pools() {
    let f = flow();
    let stranger = Address::generate(&f.env);
    let r = f.client.try_cancel_pool(&stranger, &f.pool_id);
    assert_eq!(code(r), ContractError::UnauthorizedCaller);

    f.client.set_pool_state(&f.pool_id, &PoolState::Disbursed);
    let r = f.client.try_cancel_pool(&f.admin, &f.pool_id);
    assert_eq!(code(r), ContractError::InvalidPoolTransition);
}

#[test]
fn transitions_emit_pool_stat_events() {
    let f = flow();
    f.client.cancel_pool(&f.sponsor, &f.pool_id);
    let events = format!("{:?}", f.env.events().all());
    assert!(events.contains("pool_stat"), "{events}");
}
