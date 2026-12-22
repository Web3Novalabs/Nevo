//! Issue #1130 — an approved student cannot claim from a cancelled pool.

use super::test_claim_support::ClaimPool;
use super::*;

#[test]
fn approved_student_cannot_claim_after_cancellation() {
    let pool = ClaimPool::new(1_000);
    let student = pool.approved_student(500);

    // The same claim works before the cancellation, so the rejection below can
    // only come from the pool state.
    pool.client
        .claim_funds(&student, &pool.pool_id, &100, &pool.token);
    assert_eq!(pool.balance(&student), 99);

    pool.client
        .set_pool_state(&pool.pool_id, &PoolState::Cancelled);
    assert_eq!(
        pool.client
            .try_claim_funds(&student, &pool.pool_id, &100, &pool.token),
        Err(Ok(ContractError::InvalidPoolState.into()))
    );

    assert_eq!(pool.client.get_claimed_amount(&pool.pool_id, &student), 100);
    assert_eq!(pool.balance(&student), 99);
    assert_eq!(pool.balance(&pool.client.address), 901);
}
