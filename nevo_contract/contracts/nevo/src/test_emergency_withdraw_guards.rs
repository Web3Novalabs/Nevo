#![cfg(test)]

use super::*;
use soroban_sdk::{
    testutils::{Address as _, Ledger},
    token::{StellarAssetClient, TokenClient},
    Address, Env, String,
};

const REFUND_DEADLINE: u32 = 1_000;

fn setup() -> (Env, Address, Address, Address) {
    let env = Env::default();
    env.mock_all_auths();
    // Raise the default persistent-entry TTL so the ledger-sequence jumps used
    // for refunds don't archive the contract instance / pool storage entries.
    env.ledger().with_mut(|li| {
        li.min_persistent_entry_ttl = 20_000;
    });
    let contract_id = env.register(Contract, ());
    let admin = Address::generate(&env);
    let token = env
        .register_stellar_asset_contract_v2(Address::generate(&env))
        .address();
    ContractClient::new(&env, &contract_id).set_admin(&admin);
    (env, contract_id, admin, token)
}

fn new_pool(env: &Env, client: &ContractClient<'_>) -> u32 {
    client.create_pool(
        &Address::generate(env),
        &String::from_str(env, "Emergency Pool"),
        &String::from_str(env, "Test"),
        &1_000_000_000u128,
        &100_000u64,
    )
}

fn donate(
    env: &Env,
    client: &ContractClient<'_>,
    token: &Address,
    pool_id: u32,
    amount: i128,
) -> Address {
    let donor = Address::generate(env);
    StellarAssetClient::new(env, token).mint(&donor, &amount);
    client.donate_with_token(&pool_id, &donor, token, &amount);
    donor
}

fn pool_record(env: &Env, contract_id: &Address, pool_id: u32) -> Pool {
    env.as_contract(contract_id, || {
        env.storage()
            .persistent()
            .get::<_, Pool>(&pool_id)
            .unwrap()
    })
}

fn pass_grace_period(env: &Env) {
    let now = env.ledger().timestamp();
    env.ledger().set_timestamp(now + GRACE_PERIOD_SECS);
}

fn pass_refund_deadline(env: &Env) {
    env.ledger()
        .set_sequence_number(REFUND_DEADLINE + REFUND_GRACE_PERIOD_LEDGERS);
}

// ============= ISSUE #1667: CANCEL, PAUSE WHILE PENDING, GETTER =============

#[test]
fn test_request_pauses_pool_and_getter_returns_request() {
    let (env, contract_id, admin, token) = setup();
    let client = ContractClient::new(&env, &contract_id);
    let pool_id = new_pool(&env, &client);
    donate(&env, &client, &token, pool_id, 1_000);

    assert_eq!(client.get_emergency_withdrawal(&pool_id), None);

    client.request_emergency_withdraw(&admin, &pool_id, &token, &400i128);

    let request = client.get_emergency_withdrawal(&pool_id).unwrap();
    assert_eq!(request.pool_id, pool_id);
    assert_eq!(request.amount, 400);
    assert_eq!(request.requested_by, admin);
    assert_eq!(request.token_address, token);
    assert_eq!(request.previous_state, PoolState::Active);
    assert_eq!(
        pool_record(&env, &contract_id, pool_id).state,
        PoolState::Paused
    );
}

#[test]
#[should_panic(expected = "Error(Contract, #2)")]
fn test_donation_rejected_while_emergency_withdrawal_pending() {
    let (env, contract_id, admin, token) = setup();
    let client = ContractClient::new(&env, &contract_id);
    let pool_id = new_pool(&env, &client);
    donate(&env, &client, &token, pool_id, 1_000);

    client.request_emergency_withdraw(&admin, &pool_id, &token, &1_000i128);

    donate(&env, &client, &token, pool_id, 50);
}

#[test]
fn test_cancel_clears_request_restores_pool_and_emits_event() {
    let (env, contract_id, admin, token) = setup();
    let client = ContractClient::new(&env, &contract_id);
    let pool_id = new_pool(&env, &client);
    donate(&env, &client, &token, pool_id, 1_000);

    client.request_emergency_withdraw(&admin, &pool_id, &token, &1_000i128);
    client.cancel_emergency_withdraw(&pool_id);

    assert!(
        !env.events().all().is_empty(),
        "Expected an event after cancel_emergency_withdraw"
    );
    assert_eq!(client.get_emergency_withdrawal(&pool_id), None);
    assert_eq!(
        pool_record(&env, &contract_id, pool_id).state,
        PoolState::Active
    );

    // Donations are accepted again and nothing left the contract.
    donate(&env, &client, &token, pool_id, 50);
    assert_eq!(client.get_total_raised(&pool_id), 1_050);
    assert_eq!(TokenClient::new(&env, &token).balance(&contract_id), 1_050);

    // Executing a cancelled request is rejected.
    pass_grace_period(&env);
    assert!(client.try_execute_emergency_withdraw(&pool_id).is_err());
}

#[test]
fn test_cancel_restores_non_active_previous_state() {
    let (env, contract_id, admin, token) = setup();
    let client = ContractClient::new(&env, &contract_id);
    let pool_id = new_pool(&env, &client);
    donate(&env, &client, &token, pool_id, 1_000);
    client.set_pool_state(&pool_id, &PoolState::Completed);

    client.request_emergency_withdraw(&admin, &pool_id, &token, &1_000i128);
    assert_eq!(
        pool_record(&env, &contract_id, pool_id).state,
        PoolState::Paused
    );

    client.cancel_emergency_withdraw(&pool_id);
    assert_eq!(
        pool_record(&env, &contract_id, pool_id).state,
        PoolState::Completed
    );
}

#[test]
#[should_panic(expected = "Error(Contract, #16)")]
fn test_cancel_without_pending_request_fails() {
    let (env, contract_id, _admin, _token) = setup();
    let client = ContractClient::new(&env, &contract_id);
    let pool_id = new_pool(&env, &client);

    client.cancel_emergency_withdraw(&pool_id);
}

#[test]
#[should_panic(expected = "InvalidAction")]
fn test_cancel_requires_admin_auth() {
    let (env, contract_id, admin, token) = setup();
    let client = ContractClient::new(&env, &contract_id);
    let pool_id = new_pool(&env, &client);
    donate(&env, &client, &token, pool_id, 1_000);
    client.request_emergency_withdraw(&admin, &pool_id, &token, &1_000i128);

    // Drop the blanket auth mock: the stored admin has not signed this call.
    env.set_auths(&[]);
    client.cancel_emergency_withdraw(&pool_id);
}

#[test]
#[should_panic(expected = "Error(Contract, #17)")]
fn test_request_exceeding_pool_collected_fails() {
    let (env, contract_id, admin, token) = setup();
    let client = ContractClient::new(&env, &contract_id);
    let pool_id = new_pool(&env, &client);
    let other_pool = new_pool(&env, &client);
    donate(&env, &client, &token, pool_id, 100);
    donate(&env, &client, &token, other_pool, 10_000);

    // The contract holds 10_100 tokens, but this pool only owns 100 of them.
    client.request_emergency_withdraw(&admin, &pool_id, &token, &101i128);
}

#[test]
#[should_panic(expected = "Error(Contract, #19)")]
fn test_request_non_positive_amount_fails() {
    let (env, contract_id, admin, token) = setup();
    let client = ContractClient::new(&env, &contract_id);
    let pool_id = new_pool(&env, &client);
    donate(&env, &client, &token, pool_id, 100);

    client.request_emergency_withdraw(&admin, &pool_id, &token, &0i128);
}

#[test]
#[should_panic(expected = "Error(Contract, #16)")]
fn test_execute_without_request_fails() {
    let (env, contract_id, _admin, _token) = setup();
    let client = ContractClient::new(&env, &contract_id);
    let pool_id = new_pool(&env, &client);

    client.execute_emergency_withdraw(&pool_id);
}

// ============= ISSUE #1668: ADMIN ROTATION BETWEEN REQUEST AND EXECUTION =============

#[test]
#[should_panic(expected = "Error(Contract, #18)")]
fn test_execute_rejects_rotated_out_admin() {
    let (env, contract_id, old_admin, token) = setup();
    let client = ContractClient::new(&env, &contract_id);
    let pool_id = new_pool(&env, &client);
    donate(&env, &client, &token, pool_id, 1_000);

    client.request_emergency_withdraw(&old_admin, &pool_id, &token, &1_000i128);

    let new_admin = Address::generate(&env);
    client.set_admin(&new_admin);
    pass_grace_period(&env);

    client.execute_emergency_withdraw(&pool_id);
}

#[test]
fn test_new_admin_cancels_stale_request_and_re_requests() {
    let (env, contract_id, old_admin, token) = setup();
    let client = ContractClient::new(&env, &contract_id);
    let token_client = TokenClient::new(&env, &token);
    let pool_id = new_pool(&env, &client);
    donate(&env, &client, &token, pool_id, 1_000);

    client.request_emergency_withdraw(&old_admin, &pool_id, &token, &1_000i128);

    let new_admin = Address::generate(&env);
    client.set_admin(&new_admin);
    pass_grace_period(&env);

    assert!(client.try_execute_emergency_withdraw(&pool_id).is_err());
    assert_eq!(token_client.balance(&old_admin), 0);
    assert_eq!(token_client.balance(&contract_id), 1_000);

    client.cancel_emergency_withdraw(&pool_id);
    client.request_emergency_withdraw(&new_admin, &pool_id, &token, &1_000i128);
    pass_grace_period(&env);
    client.execute_emergency_withdraw(&pool_id);

    assert_eq!(token_client.balance(&old_admin), 0);
    assert_eq!(token_client.balance(&new_admin), 1_000);
    assert_eq!(token_client.balance(&contract_id), 0);
}

// ============= ISSUE #1666: ACCOUNTING, TERMINAL STATE, REFUNDS AND CLAIMS =============

#[test]
fn test_execute_updates_collected_and_cancels_pool() {
    let (env, contract_id, admin, token) = setup();
    let client = ContractClient::new(&env, &contract_id);
    let token_client = TokenClient::new(&env, &token);
    let pool_id = new_pool(&env, &client);
    let other_pool = new_pool(&env, &client);
    donate(&env, &client, &token, pool_id, 1_000);
    donate(&env, &client, &token, other_pool, 500);

    client.request_emergency_withdraw(&admin, &pool_id, &token, &400i128);
    pass_grace_period(&env);
    client.execute_emergency_withdraw(&pool_id);

    let pool = pool_record(&env, &contract_id, pool_id);
    assert_eq!(pool.collected, 600);
    assert_eq!(pool.state, PoolState::Cancelled);
    assert_eq!(client.get_emergency_withdrawal(&pool_id), None);

    assert_eq!(token_client.balance(&admin), 400);
    // Contract balance equals the sum of what every pool still records.
    assert_eq!(token_client.balance(&contract_id), 600 + 500);
    assert_eq!(client.get_total_raised(&other_pool), 500);

    // A cancelled pool rejects further donations.
    let donor = Address::generate(&env);
    StellarAssetClient::new(&env, &token).mint(&donor, &10);
    assert!(client
        .try_donate_with_token(&pool_id, &donor, &token, &10i128)
        .is_err());
}

#[test]
fn test_refund_after_full_emergency_withdrawal_cannot_drain_other_pools() {
    let (env, contract_id, admin, token) = setup();
    let client = ContractClient::new(&env, &contract_id);
    let token_client = TokenClient::new(&env, &token);
    let pool_id = new_pool(&env, &client);
    let other_pool = new_pool(&env, &client);
    let donor = donate(&env, &client, &token, pool_id, 1_000);
    donate(&env, &client, &token, other_pool, 5_000);
    client.set_pool_deadline(&pool_id, &REFUND_DEADLINE);

    client.request_emergency_withdraw(&admin, &pool_id, &token, &1_000i128);
    pass_grace_period(&env);
    client.execute_emergency_withdraw(&pool_id);
    assert_eq!(client.get_total_raised(&pool_id), 0);

    pass_refund_deadline(&env);
    assert!(client
        .try_refund_donation(&pool_id, &donor, &token)
        .is_err());

    assert_eq!(token_client.balance(&donor), 0);
    assert_eq!(token_client.balance(&admin), 1_000);
    assert_eq!(token_client.balance(&contract_id), 5_000);
    assert_eq!(client.get_total_raised(&other_pool), 5_000);
}

#[test]
fn test_refund_after_partial_emergency_withdrawal_paid_from_remaining_balance() {
    let (env, contract_id, admin, token) = setup();
    let client = ContractClient::new(&env, &contract_id);
    let token_client = TokenClient::new(&env, &token);
    let pool_id = new_pool(&env, &client);
    let other_pool = new_pool(&env, &client);
    let big_donor = donate(&env, &client, &token, pool_id, 600);
    let small_donor = donate(&env, &client, &token, pool_id, 400);
    donate(&env, &client, &token, other_pool, 5_000);
    client.set_pool_deadline(&pool_id, &REFUND_DEADLINE);

    client.request_emergency_withdraw(&admin, &pool_id, &token, &500i128);
    pass_grace_period(&env);
    client.execute_emergency_withdraw(&pool_id);
    assert_eq!(client.get_total_raised(&pool_id), 500);

    pass_refund_deadline(&env);

    // 600 no longer fits in the 500 left in the pool.
    assert!(client
        .try_refund_donation(&pool_id, &big_donor, &token)
        .is_err());

    client.refund_donation(&pool_id, &small_donor, &token);
    assert_eq!(token_client.balance(&small_donor), 400);
    assert_eq!(client.get_total_raised(&pool_id), 100);

    assert_eq!(token_client.balance(&admin), 500);
    assert_eq!(token_client.balance(&contract_id), 100 + 5_000);
    assert_eq!(client.get_total_raised(&other_pool), 5_000);
}

#[test]
fn test_execute_is_bounded_by_refunds_made_while_pending() {
    let (env, contract_id, admin, token) = setup();
    let client = ContractClient::new(&env, &contract_id);
    let token_client = TokenClient::new(&env, &token);
    let pool_id = new_pool(&env, &client);
    let other_pool = new_pool(&env, &client);
    let refunding_donor = donate(&env, &client, &token, pool_id, 600);
    donate(&env, &client, &token, pool_id, 400);
    donate(&env, &client, &token, other_pool, 5_000);
    client.set_pool_deadline(&pool_id, &REFUND_DEADLINE);

    client.request_emergency_withdraw(&admin, &pool_id, &token, &1_000i128);

    pass_refund_deadline(&env);
    client.refund_donation(&pool_id, &refunding_donor, &token);
    assert_eq!(client.get_total_raised(&pool_id), 400);

    pass_grace_period(&env);
    client.execute_emergency_withdraw(&pool_id);

    // Only the 400 the pool still owned was withdrawn, not the requested 1_000.
    assert_eq!(token_client.balance(&admin), 400);
    assert_eq!(token_client.balance(&refunding_donor), 600);
    assert_eq!(client.get_total_raised(&pool_id), 0);
    assert_eq!(token_client.balance(&contract_id), 5_000);
    assert_eq!(client.get_total_raised(&other_pool), 5_000);
}

#[test]
fn test_claim_rejected_after_emergency_withdrawal() {
    let (env, contract_id, admin, token) = setup();
    let client = ContractClient::new(&env, &contract_id);
    let token_client = TokenClient::new(&env, &token);
    let pool_id = new_pool(&env, &client);
    donate(&env, &client, &token, pool_id, 1_000);

    let student = Address::generate(&env);
    client.set_application_status(&pool_id, &student, &String::from_str(&env, "Approved"));

    client.request_emergency_withdraw(&admin, &pool_id, &token, &400i128);
    pass_grace_period(&env);
    client.execute_emergency_withdraw(&pool_id);

    assert!(client
        .try_claim_funds(&student, &pool_id, &100i128, &token)
        .is_err());
    assert_eq!(token_client.balance(&student), 0);
    assert_eq!(token_client.balance(&contract_id), 600);
}
