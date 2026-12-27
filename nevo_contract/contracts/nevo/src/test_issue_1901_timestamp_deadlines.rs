#![cfg(test)]
//! Issue #1901 — refund deadlines use timestamps, not ledger sequences.
//!
//! The refund window must open at the right moment no matter how fast
//! ledgers close, so these tests move the ledger timestamp and the ledger
//! sequence at different rates.

use super::*;
use soroban_sdk::{
    testutils::{Address as _, Ledger as _},
    token::StellarAssetClient,
    Address, BytesN, Env, String, Symbol,
};

const GOAL: i128 = 1_000;
const FUNDING_DEADLINE: u64 = 200_000;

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
    contract_id: Address,
    client: ContractClient<'a>,
    token: Address,
    pool_id: u32,
    donor: Address,
}

/// An Active pool below its goal, with one donation the contract can refund.
fn fixture<'a>() -> Fixture<'a> {
    let env = Env::default();
    env.mock_all_auths();
    let contract_id = env.register(Contract, ());
    let client = ContractClient::new(&env, &contract_id);

    let admin = Address::generate(&env);
    client.set_admin(&admin);
    let token_admin = Address::generate(&env);
    let token = env
        .register_stellar_asset_contract_v2(token_admin)
        .address();
    client.set_crowdfunding_token(&admin, &token);

    let school = Address::generate(&env);
    client.register_school(&school, &BytesN::from_array(&env, &[9u8; 32]));
    let pool_id = client.create_pool_for_school(
        &Address::generate(&env),
        &String::from_str(&env, "Timestamp deadlines"),
        &String::from_str(&env, "Issue 1901"),
        &GOAL,
        &school,
        &FUNDING_DEADLINE,
    );

    let donor = Address::generate(&env);
    let amount = GOAL / 2;
    client.donate(&pool_id, &donor, &amount);
    StellarAssetClient::new(&env, &token).mint(&contract_id, &amount);

    Fixture {
        env,
        contract_id,
        client,
        token,
        pool_id,
        donor,
    }
}

#[test]
fn grace_period_getter_returns_seconds() {
    let f = fixture();
    assert_eq!(f.client.get_refund_grace_period_secs(), 86_400u64);
    assert_eq!(
        f.client.get_refund_grace_period_secs(),
        REFUND_GRACE_PERIOD_SECS
    );
}

#[test]
fn derived_deadline_is_funding_deadline_plus_grace_seconds() {
    let f = fixture();
    let expected = FUNDING_DEADLINE + REFUND_GRACE_PERIOD_SECS;
    assert_eq!(f.client.get_pool_deadline(&f.pool_id), expected);

    // The derived deadline does not move as ledgers close.
    f.env.ledger().set_sequence_number(5_000_000);
    assert_eq!(f.client.get_pool_deadline(&f.pool_id), expected);
}

#[test]
fn set_pool_deadline_validates_against_timestamps() {
    let f = fixture();
    f.env.ledger().set_timestamp(1_000);

    assert_eq!(
        code(f.client.try_set_pool_deadline(&f.pool_id, &1_000u64)),
        ContractError::DeadlineNotInFuture
    );
    assert_eq!(
        code(
            f.client
                .try_set_pool_deadline(&f.pool_id, &(1_000 + MAX_POOL_DEADLINE_SECS + 1))
        ),
        ContractError::DeadlineTooFar
    );
    assert_eq!(
        code(
            f.client
                .try_set_pool_deadline(&f.pool_id, &(FUNDING_DEADLINE - 1))
        ),
        ContractError::InvalidRefundDeadline
    );

    f.client.set_pool_deadline(&f.pool_id, &FUNDING_DEADLINE);
    assert_eq!(f.client.get_pool_deadline(&f.pool_id), FUNDING_DEADLINE);
}

#[test]
fn fast_ledgers_do_not_open_the_refund_window_early() {
    let f = fixture();
    let deadline = FUNDING_DEADLINE + 1_000;
    f.client.set_pool_deadline(&f.pool_id, &deadline);

    // Ledgers close far faster than 5 s: the sequence races ahead while the
    // timestamp is still before the funding deadline.
    f.env.ledger().set_sequence_number(10_000_000);
    f.env.ledger().set_timestamp(FUNDING_DEADLINE - 1);
    assert_eq!(
        code(f.client.try_refund_donation(&f.pool_id, &f.donor, &f.token)),
        ContractError::PoolNotExpired
    );

    // Past the deadline but inside the grace period: still closed.
    f.env
        .ledger()
        .set_timestamp(deadline + REFUND_GRACE_PERIOD_SECS - 1);
    assert_eq!(
        code(f.client.try_refund_donation(&f.pool_id, &f.donor, &f.token)),
        ContractError::PoolNotExpired
    );
}

#[test]
fn slow_ledgers_do_not_delay_the_refund_window() {
    let f = fixture();
    let deadline = FUNDING_DEADLINE + 1_000;
    f.client.set_pool_deadline(&f.pool_id, &deadline);

    // Ledgers close far slower than 5 s: the timestamp passes the deadline
    // plus grace while the sequence barely moves.
    f.env.ledger().set_sequence_number(10);
    f.env
        .ledger()
        .set_timestamp(deadline + REFUND_GRACE_PERIOD_SECS);
    f.client.refund_donation(&f.pool_id, &f.donor, &f.token);
}

#[test]
fn derived_window_opens_on_timestamp_only() {
    let f = fixture();
    let deadline = FUNDING_DEADLINE + REFUND_GRACE_PERIOD_SECS;

    f.env.ledger().set_sequence_number(10_000_000);
    f.env
        .ledger()
        .set_timestamp(deadline + REFUND_GRACE_PERIOD_SECS - 1);
    assert_eq!(
        code(f.client.try_refund_donation(&f.pool_id, &f.donor, &f.token)),
        ContractError::PoolNotExpired
    );

    f.env
        .ledger()
        .set_timestamp(deadline + REFUND_GRACE_PERIOD_SECS);
    f.client.refund_donation(&f.pool_id, &f.donor, &f.token);
}

fn seed_legacy_deadline(f: &Fixture, deadline: u32) {
    f.env.as_contract(&f.contract_id, || {
        let key = (Symbol::new(&f.env, POOL_DEADLINE_PREFIX), f.pool_id);
        f.env.storage().persistent().set(&key, &deadline);
    });
}

#[test]
fn legacy_ledger_deadline_is_still_honoured() {
    let f = fixture();
    seed_legacy_deadline(&f, 1_000);

    f.env
        .ledger()
        .set_sequence_number(1_000 + REFUND_GRACE_PERIOD_LEDGERS - 1);
    assert_eq!(
        code(f.client.try_refund_donation(&f.pool_id, &f.donor, &f.token)),
        ContractError::PoolNotExpired
    );

    f.env
        .ledger()
        .set_sequence_number(1_000 + REFUND_GRACE_PERIOD_LEDGERS);
    f.client.refund_donation(&f.pool_id, &f.donor, &f.token);
}

#[test]
fn setting_a_deadline_replaces_the_legacy_one() {
    let f = fixture();
    seed_legacy_deadline(&f, 1_000);

    let deadline = FUNDING_DEADLINE + 1_000;
    f.client.set_pool_deadline(&f.pool_id, &deadline);

    // The legacy window would be open here, but the timestamp one is not.
    f.env
        .ledger()
        .set_sequence_number(1_000 + REFUND_GRACE_PERIOD_LEDGERS);
    assert_eq!(
        code(f.client.try_refund_donation(&f.pool_id, &f.donor, &f.token)),
        ContractError::PoolNotExpired
    );

    f.env.as_contract(&f.contract_id, || {
        let key = (Symbol::new(&f.env, POOL_DEADLINE_PREFIX), f.pool_id);
        assert!(!f.env.storage().persistent().has(&key));
    });
}
