//! Issue #1646 — claimed funds came back as surplus the sponsor could withdraw.

use super::test_claim_support::ClaimPool;
use super::*;
use soroban_sdk::{testutils::Address as _, token::StellarAssetClient};

#[test]
fn sponsor_cannot_withdraw_claimed_funds() {
    let p = ClaimPool::new(1_000);
    let student = p.approved_student(700);
    p.client
        .claim_funds(&student, &p.pool_id, &400, &p.token);

    // 1000 donated - 400 claimed - 300 still owed to the student.
    p.client.withdraw_unallocated_funds(&p.pool_id, &p.token);
    assert_eq!(p.balance(&p.sponsor), 300);
    assert_eq!(
        p.client
            .try_withdraw_unallocated_funds(&p.pool_id, &p.token),
        Err(Ok(ContractError::NoSurplusToWithdraw.into()))
    );

    // The rest of the allocation is still there for the student.
    p.client
        .claim_funds(&student, &p.pool_id, &300, &p.token);
    assert_eq!(p.balance(&student), 396 + 297);
    // Only the protocol fees are left.
    assert_eq!(p.balance(&p.client.address), 4 + 3);
}

#[test]
fn nothing_is_withdrawable_once_the_whole_pool_is_claimed() {
    let p = ClaimPool::new(1_000);
    let student = p.approved_student(1_000);
    p.client
        .claim_funds(&student, &p.pool_id, &1_000, &p.token);

    assert_eq!(
        p.client
            .try_withdraw_unallocated_funds(&p.pool_id, &p.token),
        Err(Ok(ContractError::NoSurplusToWithdraw.into()))
    );
    assert_eq!(p.balance(&p.sponsor), 0);
}

#[test]
fn approvals_beyond_the_remaining_funds_block_withdrawal() {
    let p = ClaimPool::new(1_000);
    let student = p.approved_student(600);
    p.client
        .claim_funds(&student, &p.pool_id, &600, &p.token);
    // Only 400 is left, although `collected` still reads 1000.
    p.approved_student(500);

    assert_eq!(
        p.client
            .try_withdraw_unallocated_funds(&p.pool_id, &p.token),
        Err(Ok(ContractError::Insolvency.into()))
    );
}

/// Interleaves claims, withdrawals and donations, checking after each step that
/// the pool never pays out more than it took in and never touches the balance
/// of another pool sharing the token.
#[test]
fn outflows_never_exceed_inflows_across_claim_and_withdraw_sequences() {
    const OTHER_POOL: i128 = 900;

    let p = ClaimPool::new(1_000);
    let asset = StellarAssetClient::new(&p.env, &p.token);
    let other_pool = p.client.create_pool(
        &Address::generate(&p.env),
        &String::from_str(&p.env, "Other Pool"),
        &String::from_str(&p.env, "Shares the token"),
        &1_000_000,
        &100_000,
    );
    p.client.set_pool_token(&other_pool, &p.token);
    asset.mint(&p.donor, &OTHER_POOL);
    p.client
        .donate_with_token(&other_pool, &p.donor, &p.token, &OTHER_POOL);

    let check = |donated: i128| {
        let (claimed, fees) = p.env.as_contract(&p.client.address, || {
            let fees: i128 = p
                .env
                .storage()
                .persistent()
                .get(&Symbol::new(&p.env, UNCLAIMED_FEES))
                .unwrap_or(0);
            (pool_claimed(&p.env, p.pool_id), fees)
        });
        let withdrawn = p.balance(&p.sponsor);
        let remaining = p.client.get_total_raised(&p.pool_id) - claimed;
        assert!(remaining >= 0);
        assert_eq!(withdrawn + claimed + remaining, donated);
        assert_eq!(
            p.balance(&p.client.address),
            remaining + fees + OTHER_POOL
        );
    };
    let no_surplus = || {
        assert_eq!(
            p.client
                .try_withdraw_unallocated_funds(&p.pool_id, &p.token),
            Err(Ok(ContractError::NoSurplusToWithdraw.into()))
        );
    };
    check(1_000);

    let first = p.approved_student(500);
    p.client.claim_funds(&first, &p.pool_id, &200, &p.token);
    check(1_000);
    p.client.withdraw_unallocated_funds(&p.pool_id, &p.token);
    check(1_000);
    assert_eq!(p.balance(&p.sponsor), 500);
    no_surplus();

    p.client.claim_funds(&first, &p.pool_id, &300, &p.token);
    check(1_000);
    no_surplus();

    asset.mint(&p.donor, &250);
    p.client
        .donate_with_token(&p.pool_id, &p.donor, &p.token, &250);
    check(1_250);
    let second = p.approved_student(100);
    p.client.claim_funds(&second, &p.pool_id, &50, &p.token);
    check(1_250);
    p.client.withdraw_unallocated_funds(&p.pool_id, &p.token);
    check(1_250);
    assert_eq!(p.balance(&p.sponsor), 650);

    p.client.claim_funds(&second, &p.pool_id, &50, &p.token);
    check(1_250);
    no_surplus();
}
