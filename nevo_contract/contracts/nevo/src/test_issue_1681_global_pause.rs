//! Issue #1681 — admin-controlled global pause (circuit breaker).

use super::test_claim_support::ClaimPool;
use super::*;
use soroban_sdk::{
    testutils::{Address as _, Events, Ledger},
    vec, IntoVal, Val,
};

#[test]
fn pause_and_unpause_toggle_the_flag() {
    let pool = ClaimPool::new(1_000);
    assert!(!pool.client.is_paused());

    pool.client.pause(&pool.admin);
    assert!(pool.client.is_paused());
    assert_eq!(
        pool.client.try_pause(&pool.admin),
        Err(Ok(ContractError::ContractPaused.into()))
    );

    pool.client.unpause(&pool.admin);
    assert!(!pool.client.is_paused());
    assert_eq!(
        pool.client.try_unpause(&pool.admin),
        Err(Ok(ContractError::ContractNotPaused.into()))
    );
}

#[test]
fn only_the_admin_can_pause_and_unpause() {
    let pool = ClaimPool::new(1_000);
    let outsider = Address::generate(&pool.env);

    assert_eq!(
        pool.client.try_pause(&outsider),
        Err(Ok(ContractError::UnauthorizedAdmin.into()))
    );
    assert!(!pool.client.is_paused());

    pool.client.pause(&pool.admin);
    assert_eq!(
        pool.client.try_unpause(&outsider),
        Err(Ok(ContractError::UnauthorizedAdmin.into()))
    );

    // Naming the admin is not enough without their signature.
    pool.env.set_auths(&[]);
    assert!(pool.client.try_unpause(&pool.admin).is_err());
    assert!(pool.client.is_paused());
}

#[test]
fn pause_requires_a_configured_admin() {
    let env = Env::default();
    env.mock_all_auths();
    let client = ContractClient::new(&env, &env.register(Contract, ()));

    assert_eq!(
        client.try_pause(&Address::generate(&env)),
        Err(Ok(ContractError::AdminNotSet.into()))
    );
}

#[test]
fn pause_and_unpause_emit_events() {
    let pool = ClaimPool::new(1_000);
    let env = &pool.env;
    let contract = &pool.client.address;
    let expected = |topic: Symbol| -> Vec<(Address, Vec<Val>, Val)> {
        vec![
            env,
            (
                contract.clone(),
                vec![env, topic.into_val(env)],
                pool.admin.into_val(env),
            ),
        ]
    };

    pool.client.pause(&pool.admin);
    assert_eq!(
        env.events().all().filter_by_contract(contract),
        expected(CONTRACT_PAUSED)
    );

    pool.client.unpause(&pool.admin);
    assert_eq!(
        env.events().all().filter_by_contract(contract),
        expected(CONTRACT_UNPAUSED)
    );
}

macro_rules! assert_all_paused {
    ($($call:expr),+ $(,)?) => {
        $(
            assert_eq!(
                $call.err(),
                Some(Ok(ContractError::ContractPaused.into())),
                "not blocked: {}",
                stringify!($call)
            );
        )+
    };
}

#[test]
fn state_changes_are_blocked_while_paused() {
    let pool = ClaimPool::new(1_000);
    let student = pool.approved_student(500);
    let ClaimPool {
        env,
        client,
        admin,
        school,
        sponsor,
        donor,
        token,
        pool_id,
    } = &pool;
    let text = String::from_str(env, "text");
    let hash = BytesN::from_array(env, &[2; 32]);
    let milestones = vec![env, Milestone { amount: 500 }];
    let approved = ApplicationStatus::Approved;

    client.pause(admin);

    assert_all_paused!(
        client.try_set_admin(admin),
        client.try_register_school(school, &hash),
        client.try_create_pool(sponsor, &text, &text, &1_000, &100_000),
        client.try_create_pool_for_school(sponsor, &text, &text, &1_000, school, &100_000),
        client.try_create_pool_with_fee(sponsor, &text, &text, &1_000, &100_000, token),
        client.try_create_campaign_with_fee(sponsor, &text, &text, &1_000, &100_000, token),
        client.try_save_pool(pool_id, &text, &text, &text, &1, &vec![env, sponsor.clone()]),
        client.try_set_pool_token(pool_id, token),
        client.try_set_pool_deadline(pool_id, &50_000),
        client.try_set_pool_state(pool_id, &PoolState::Cancelled),
        client.try_close_pool(pool_id),
        client.try_donate(pool_id, donor, &100),
        client.try_donate_with_token(pool_id, donor, token, &100),
        client.try_refund_donation(pool_id, donor, token),
        client.try_apply_to_pool(pool_id, donor, &text),
        client.try_approve_application(pool_id, school, &student, &true),
        client.try_revoke_application(pool_id, school, &student),
        client.try_set_application_status(school, pool_id, &student, &approved),
        client.try_setup_application_milestones(pool_id, &student, &milestones),
        client.try_release_milestone(pool_id, school, &student, &0),
        client.try_release_milestones(pool_id, school, &student, &vec![env, 0]),
        client.try_claim_funds(&student, pool_id, &100, token),
        client.try_withdraw_unallocated_funds(pool_id, token),
        client.try_claim_protocol_fees(admin, token),
        client.try_set_creation_fee(admin, &1),
        client.try_set_crowdfunding_token(admin, token),
    );

    // Nothing moved, getters still answer, and claims resume after unpausing.
    assert_eq!(client.get_total_raised(pool_id), 1_000);
    assert_eq!(client.get_claimed_amount(pool_id, &student), 0);
    assert_eq!(pool.balance(&client.address), 1_000);
    client.unpause(admin);
    client.claim_funds(&student, pool_id, &100, token);
    assert_eq!(pool.balance(&student), 99);
}

#[test]
fn emergency_withdrawal_works_while_paused() {
    let pool = ClaimPool::new(1_000);
    pool.client.pause(&pool.admin);

    pool.client
        .request_emergency_withdraw(&pool.admin, &pool.pool_id, &pool.token, &1_000);
    pool.env
        .ledger()
        .with_mut(|ledger| ledger.timestamp += GRACE_PERIOD_SECS);
    pool.client.execute_emergency_withdraw(&pool.pool_id);

    assert_eq!(pool.balance(&pool.admin), 1_000);
    assert!(pool.client.is_paused());
}

/// `upgrade` gets past the circuit breaker: it fails on its own checks.
#[test]
fn upgrade_is_not_blocked_while_paused() {
    let pool = ClaimPool::new(1_000);
    pool.client.pause(&pool.admin);

    let result = pool.client.try_upgrade(
        &pool.admin,
        &BytesN::from_array(&pool.env, &[9; 32]),
    );
    assert!(result.is_err());
    assert_ne!(
        result.err(),
        Some(Ok(ContractError::ContractPaused.into()))
    );
}
