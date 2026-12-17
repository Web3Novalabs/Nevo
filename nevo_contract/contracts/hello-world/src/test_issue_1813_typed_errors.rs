#![cfg(test)]
//! Issue #1813 — every user-reachable failure is a typed `ContractError` with
//! a unique, stable code.

use super::test_support_pool_flow::flow;
use super::*;
use soroban_sdk::{testutils::Address as _, Env};

fn code<T: core::fmt::Debug, E: core::fmt::Debug>(
    r: Result<Result<T, E>, Result<soroban_sdk::Error, soroban_sdk::InvokeError>>,
) -> u32 {
    match r {
        Err(Ok(e)) => ContractError::try_from(e).expect("contract error") as u32,
        other => panic!("expected contract error, got {other:?}"),
    }
}

#[test]
fn error_codes_are_unique_and_previously_deployed_codes_are_unchanged() {
    use ContractError::*;
    let all: &[(ContractError, u32)] = &[
        (PoolNotFound, 1),
        (InvalidPoolState, 2),
        (UnauthorizedAdmin, 3),
        (PoolIsClosed, 4),
        (DuplicateApplication, 5),
        (StudentHasNotApplied, 6),
        (OnlyLinkedSchoolCanApprove, 7),
        (PoolNotDisbursedOrRefunded, 8),
        (AdminNotSet, 9),
        (NoUnclaimedFees, 10),
        (InvalidFee, 11),
        (PoolNotExpired, 12),
        (NoContributionToRefund, 13),
        (SchoolNotRegistered, 14),
        (PoolHasNoLinkedSchool, 15),
        (PoolAlreadyClosed, 16),
        (InvalidPoolName, 17),
        (InvalidPoolTarget, 18),
        (InvalidPoolDeadline, 19),
        (CampaignExpired, 20),
        (EmergencyWithdrawalNotRequested, 21),
        (GracePeriodNotElapsed, 22),
        (InvalidClaimAmount, 23),
        (ApplicationStatusNotFound, 24),
        (ApplicationNotApproved, 25),
        (OverdrawAttempt, 26),
        (InvalidAmount, 27),
        (TokenTransferFailed, 28),
        (InvalidTokenAddress, 29),
        (InvalidStatusTransition, 30),
        (InvalidRefundDeadline, 31),
        (MilestonesNotReleased, 32),
        (PoolHasUnrefundedFunds, 33),
        (AmountOverflow, 34),
        (MilestoneTotalMismatch, 35),
        (LockedFundsOverflow, 36),
        (Insolvency, 37),
        (NoSurplusToWithdraw, 38),
        (CrowdfundingTokenNotSet, 39),
        (DescriptionEmpty, 40),
        (DescriptionTooLong, 41),
        (UrlTooLong, 42),
        (ImageHashTooLong, 43),
        (EmptySignersList, 44),
        (ZeroRequiredSignatures, 45),
        (RequiredSignaturesExceedSigners, 46),
        (DuplicateSigners, 47),
        (DeadlineNotInFuture, 48),
        (DeadlineTooFar, 49),
        (MilestonesRequired, 50),
        (MilestoneIndexOutOfBounds, 51),
        (MilestoneAlreadyReleased, 52),
        (EmergencyWithdrawalAlreadyRequested, 53),
        (CollectedAmountOverflow, 54),
        (MilestonesAlreadyReleased, 55),
        (DuplicateMilestoneIndex, 56),
        (InvalidPoolTransition, 57),
        (PendingApplicationsRemain, 58),
        (UnclaimedAllocationsRemain, 59),
        (UnauthorizedCaller, 60),
    ];
    let mut seen = std::collections::BTreeSet::new();
    for (variant, expected) in all {
        assert_eq!(variant.clone() as u32, *expected, "{variant:?}");
        assert!(seen.insert(*expected), "duplicate code {expected}");
    }
}

#[test]
fn create_pool_description_errors() {
    let env = Env::default();
    env.mock_all_auths();
    let client = ContractClient::new(&env, &env.register(Contract, ()));
    let creator = Address::generate(&env);
    let title = String::from_str(&env, "T");
    let r = client.try_create_pool(&creator, &title, &String::from_str(&env, ""), &10, &100);
    assert_eq!(code(r), 40);
    let long = String::from_str(&env, &"x".repeat(MAX_DESCRIPTION_LENGTH + 1));
    let r = client.try_create_pool(&creator, &title, &long, &10, &100);
    assert_eq!(code(r), 41);
}

#[test]
fn save_pool_validation_errors() {
    let f = flow();
    let s = |t: &str| String::from_str(&f.env, t);
    let one = |a: &Address| {
        let mut v = Vec::new(&f.env);
        v.push_back(a.clone());
        v
    };
    let a = Address::generate(&f.env);
    let id = f.pool_id;

    let r = f.client.try_save_pool(&id, &s(&"x".repeat(MAX_DESCRIPTION_LENGTH + 1)), &s("u"), &s("h"), &1, &one(&a));
    assert_eq!(code(r), 41);
    let r = f.client.try_save_pool(&id, &s("d"), &s(&"x".repeat(MAX_URL_LENGTH + 1)), &s("h"), &1, &one(&a));
    assert_eq!(code(r), 42);
    let r = f.client.try_save_pool(&id, &s("d"), &s("u"), &s(&"x".repeat(MAX_IMAGE_HASH_LENGTH + 1)), &1, &one(&a));
    assert_eq!(code(r), 43);
    let r = f.client.try_save_pool(&id, &s("d"), &s("u"), &s("h"), &1, &Vec::new(&f.env));
    assert_eq!(code(r), 44);
    let r = f.client.try_save_pool(&id, &s("d"), &s("u"), &s("h"), &0, &one(&a));
    assert_eq!(code(r), 45);
    let r = f.client.try_save_pool(&id, &s("d"), &s("u"), &s("h"), &2, &one(&a));
    assert_eq!(code(r), 46);
    let mut dup = one(&a);
    dup.push_back(a.clone());
    let r = f.client.try_save_pool(&id, &s("d"), &s("u"), &s("h"), &1, &dup);
    assert_eq!(code(r), 47);
}

#[test]
fn deadline_errors() {
    use soroban_sdk::testutils::Ledger as _;
    let f = flow();
    f.env.ledger().set_sequence_number(100);
    let r = f.client.try_set_pool_deadline(&f.pool_id, &50);
    assert_eq!(code(r), 48);
    let r = f.client.try_set_pool_deadline(&f.pool_id, &u32::MAX);
    assert_eq!(code(r), 49);
}

#[test]
fn crowdfunding_token_unset_is_typed() {
    let env = Env::default();
    let client = ContractClient::new(&env, &env.register(Contract, ()));
    assert_eq!(code(client.try_get_crowdfunding_token()), 39);
}

#[test]
fn donate_with_token_overflow_is_typed() {
    let f = flow();
    let contract_id = f.client.address.clone();
    f.env.as_contract(&contract_id, || {
        let mut pool: Pool = f.env.storage().persistent().get(&f.pool_id).unwrap();
        pool.collected = i128::MAX - 1;
        pool.state = PoolState::Active;
        f.env.storage().persistent().set(&f.pool_id, &pool);
    });
    let donor = Address::generate(&f.env);
    soroban_sdk::token::StellarAssetClient::new(&f.env, &f.token).mint(&donor, &10);
    let r = f.client.try_donate_with_token(&f.pool_id, &donor, &f.token, &10);
    assert_eq!(code(r), 54);
}
