#![cfg(test)]
//! Issue #1808 — refund policy: a pool that met its goal can't be drained by
//! refunds unless it is explicitly cancelled.
//!
//! Table-driven over every `PoolState` x {goal met, goal not met} x
//! {before, after the refund grace period}.

use super::*;
use soroban_sdk::{
    testutils::{Address as _, Ledger as _},
    token::StellarAssetClient,
    Address, BytesN, Env, String,
};

const GOAL: i128 = 1_000;

fn code<T: core::fmt::Debug, E: core::fmt::Debug>(
    r: Result<Result<T, E>, Result<soroban_sdk::Error, soroban_sdk::InvokeError>>,
) -> ContractError {
    match r {
        Err(Ok(e)) => ContractError::try_from(e).expect("contract error"),
        other => panic!("expected contract error, got {other:?}"),
    }
}

struct Fixture<'a> {
    env: Env,
    client: ContractClient<'a>,
    token: Address,
    pool_id: u32,
    donor: Address,
}

fn fixture<'a>(goal_met: bool, state: PoolState) -> Fixture<'a> {
    let env = Env::default();
    env.mock_all_auths();
    let contract_id = env.register(Contract, ());
    let client = ContractClient::new(&env, &contract_id);

    let admin = Address::generate(&env);
    client.set_admin(&admin);
    let token_admin = Address::generate(&env);
    let token = env.register_stellar_asset_contract_v2(token_admin).address();
    client.set_crowdfunding_token(&admin, &token);

    let school = Address::generate(&env);
    client.register_school(&school, &BytesN::from_array(&env, &[7u8; 32]));
    let pool_id = client.create_pool_for_school(
        &Address::generate(&env),
        &String::from_str(&env, "Refund policy"),
        &String::from_str(&env, "Table-driven"),
        &GOAL,
        &school,
        &200_000u64,
    );

    let donor = Address::generate(&env);
    let amount = if goal_met { GOAL } else { GOAL / 2 };
    client.donate(&pool_id, &donor, &amount);
    // Explicit refund deadline: the derived one (funding deadline + grace) is
    // measured from the *current* ledger, so it never elapses on its own.
    client.set_pool_deadline(&pool_id, &50_000u32);
    // The contract must hold the tokens it would refund.
    StellarAssetClient::new(&env, &token).mint(&contract_id, &amount);
    // Force the state under test (donate moves a goal-met pool to Completed).
    client.set_pool_state(&pool_id, &state);

    Fixture { env, client, token, pool_id, donor }
}

#[derive(Debug, PartialEq)]
enum Expect {
    Refunded,
    Err(ContractError),
}

fn expected(state: &PoolState, goal_met: bool, after_grace: bool) -> Expect {
    match state {
        PoolState::Cancelled => Expect::Refunded,
        PoolState::Active if goal_met => Expect::Err(ContractError::InvalidPoolState),
        PoolState::Active if after_grace => Expect::Refunded,
        PoolState::Active => Expect::Err(ContractError::PoolNotExpired),
        PoolState::Closed => Expect::Err(ContractError::PoolIsClosed),
        PoolState::Paused | PoolState::Completed | PoolState::Disbursed => {
            Expect::Err(ContractError::InvalidPoolState)
        }
    }
}

#[test]
fn refund_policy_matrix() {
    let states = [
        PoolState::Active,
        PoolState::Paused,
        PoolState::Completed,
        PoolState::Cancelled,
        PoolState::Disbursed,
        PoolState::Closed,
    ];
    for state in states {
        for goal_met in [true, false] {
            for after_grace in [false, true] {
                let f = fixture(goal_met, state.clone());
                if after_grace {
                    f.env.ledger().set_sequence_number(100_000);
                }
                let result = f.client.try_refund_donation(&f.pool_id, &f.donor, &f.token);
                let actual = match result {
                    Ok(Ok(())) => Expect::Refunded,
                    Err(Ok(e)) => Expect::Err(ContractError::try_from(e).expect("contract error")),
                    other => panic!("unexpected result {other:?}"),
                };
                assert_eq!(
                    actual,
                    expected(&state, goal_met, after_grace),
                    "state={state:?} goal_met={goal_met} after_grace={after_grace}"
                );
            }
        }
    }
}

#[test]
fn completed_pool_cannot_be_drained_by_refunds() {
    let f = fixture(true, PoolState::Active);
    // `donate` already moved the pool to Completed.
    f.client.set_pool_state(&f.pool_id, &PoolState::Completed);
    f.env.ledger().set_sequence_number(100_000);
    let err = f.client.try_refund_donation(&f.pool_id, &f.donor, &f.token);
    assert_eq!(code(err), ContractError::InvalidPoolState);
    assert_eq!(f.client.get_total_raised(&f.pool_id), GOAL);
}

#[test]
fn cancelled_pool_refunds_before_deadline() {
    let f = fixture(true, PoolState::Active);
    let admin_cancel = f.client.try_cancel_pool(&f.donor, &f.pool_id);
    // The donor is neither sponsor nor admin.
    assert_eq!(code(admin_cancel), ContractError::UnauthorizedCaller);
    f.client.set_pool_state(&f.pool_id, &PoolState::Cancelled);
    f.client.refund_donation(&f.pool_id, &f.donor, &f.token);
    assert_eq!(f.client.get_total_raised(&f.pool_id), 0);
}

#[test]
fn active_pool_with_locked_allocation_is_not_refundable() {
    let f = fixture(false, PoolState::Active);
    let student = Address::generate(&f.env);
    f.client
        .apply_to_pool(&f.pool_id, &student, &String::from_str(&f.env, "app"));
    let contract_id = f.client.address.clone();
    f.env.as_contract(&contract_id, || {
        let key = (Symbol::new(&f.env, CLAIMED_AMOUNT_PREFIX), f.pool_id, student.clone());
        let mut app: Application = f.env.storage().persistent().get(&key).unwrap();
        app.status = ApplicationStatus::Approved;
        app.approved_amount = 100;
        f.env.storage().persistent().set(&key, &app);
    });
    f.env.ledger().set_sequence_number(100_000);
    let err = f.client.try_refund_donation(&f.pool_id, &f.donor, &f.token);
    assert_eq!(code(err), ContractError::InvalidPoolState);
}
