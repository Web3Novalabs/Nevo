//! Issue #1647 — claims of all students together, protocol fees included,
//! never exceed what the pool collected.
//!
//! Students are approved for more than the pool holds, so only the pool-wide
//! cap can stop them.

use super::test_claim_support::ClaimPool;
use super::*;

fn total_claimed(pool: &ClaimPool) -> i128 {
    pool.env.as_contract(&pool.client.address, || {
        pool_claimed(&pool.env, pool.pool_id)
    })
}

fn assert_overdraw(pool: &ClaimPool, student: &Address, amount: i128) {
    assert_eq!(
        pool.client
            .try_claim_funds(student, &pool.pool_id, &amount, &pool.token),
        Err(Ok(ContractError::OverdrawAttempt.into()))
    );
}

#[test]
fn students_can_claim_exactly_what_the_pool_collected() {
    let pool = ClaimPool::new(1_000);
    let first = pool.approved_student(1_000);
    let second = pool.approved_student(1_000);

    pool.client
        .claim_funds(&first, &pool.pool_id, &600, &pool.token);
    pool.client
        .claim_funds(&second, &pool.pool_id, &400, &pool.token);

    // Payouts plus the 1% fees add up to the collected amount, so the fees
    // left in the contract are fully backed.
    assert_eq!(total_claimed(&pool), 1_000);
    assert_eq!(pool.balance(&first), 594);
    assert_eq!(pool.balance(&second), 396);
    assert_eq!(pool.client.get_unclaimed_fees(), 10);
    assert_eq!(pool.balance(&pool.client.address), 10);

    assert_overdraw(&pool, &first, 1);
    assert_overdraw(&pool, &second, 1);
}

#[test]
fn claim_one_over_the_remaining_funds_is_rejected() {
    let pool = ClaimPool::new(1_000);
    let first = pool.approved_student(1_000);
    let second = pool.approved_student(1_000);
    pool.client
        .claim_funds(&first, &pool.pool_id, &600, &pool.token);

    // The fee does not stretch the limit: 401 pays out only 397, but the full
    // amount counts against the 400 left.
    assert_overdraw(&pool, &second, 401);
    assert_eq!(total_claimed(&pool), 600);
    assert_eq!(pool.balance(&second), 0);
    assert_eq!(pool.client.get_unclaimed_fees(), 6);

    pool.client
        .claim_funds(&second, &pool.pool_id, &400, &pool.token);
}

#[test]
fn second_student_cannot_claim_the_whole_pool_again() {
    let pool = ClaimPool::new(1_000);
    let first = pool.approved_student(1_000);
    let second = pool.approved_student(1_000);
    // Tokens that belong to other pools must stay out of reach.
    token::StellarAssetClient::new(&pool.env, &pool.token).mint(&pool.client.address, &5_000);

    pool.client
        .claim_funds(&first, &pool.pool_id, &1_000, &pool.token);
    assert_overdraw(&pool, &second, 1_000);
    assert_overdraw(&pool, &second, 1);
    assert_eq!(pool.balance(&second), 0);
}
