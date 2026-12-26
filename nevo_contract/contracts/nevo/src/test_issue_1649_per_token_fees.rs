#![cfg(test)]
//! Issue #1649 — protocol fees are tracked and claimed per token, and the
//! creation fee must be paid in the crowdfunding token.

use super::*;
use soroban_sdk::{
    testutils::Address as _,
    token::{Client as TokenClient, StellarAssetClient},
    Address, BytesN, Env, String,
};

const CREATION_FEE: i128 = 500;

struct Fixture<'a> {
    client: ContractClient<'a>,
    admin: Address,
    school: Address,
    creator: Address,
}

fn setup(env: &Env) -> Fixture<'_> {
    env.mock_all_auths();
    let client = ContractClient::new(env, &env.register(Contract, ()));
    let admin = Address::generate(env);
    client.set_admin(&admin);
    client.set_creation_fee(&admin, &CREATION_FEE);
    let school = Address::generate(env);
    client.register_school(&school, &BytesN::from_array(env, &[1u8; 32]));

    Fixture {
        client,
        admin,
        school,
        creator: Address::generate(env),
    }
}

fn create_token(env: &Env, recipient: &Address, amount: i128) -> Address {
    let token = env
        .register_stellar_asset_contract_v2(Address::generate(env))
        .address();
    StellarAssetClient::new(env, &token).mint(recipient, &amount);
    token
}

fn pay_creation_fee(env: &Env, f: &Fixture<'_>, token: &Address) {
    f.client.create_pool_with_fee(
        &f.creator,
        &String::from_str(env, "Fee Pool"),
        &String::from_str(env, "Pays the creation fee"),
        &1_000i128,
        &200_000u64,
        token,
    );
}

/// Fund a pool in `token` and have a student claim `amount`, which accrues a
/// 1% fee in that token.
fn claim_from_pool(env: &Env, f: &Fixture<'_>, token: &Address, amount: i128) {
    let pool_id = f.client.create_pool_for_school(
        &f.creator,
        &String::from_str(env, "Claim Pool"),
        &String::from_str(env, "Pays a claim fee"),
        &(amount * 2), // stays Active after the donation, so students can apply
        &f.school,
        &200_000u64,
    );
    f.client.set_pool_token(&pool_id, token);
    f.client
        .donate_with_token(&pool_id, &f.creator, token, &amount);

    let student = Address::generate(env);
    f.client
        .apply_to_pool(&pool_id, &student, &String::from_str(env, "app"));
    f.client
        .set_application_status(&f.school, &pool_id, &student, &ApplicationStatus::Approved);
    f.client
        .set_approved_amount(&f.school, &pool_id, &student, &amount);
    f.client.setup_application_milestones(
        &pool_id,
        &student,
        &soroban_sdk::vec![env, Milestone { amount }],
    );
    f.client
        .release_milestone(&pool_id, &f.school, &student, &0);
    f.client.claim_funds(&student, &pool_id, &amount, token);
}

#[test]
fn test_fees_accrue_and_are_claimed_per_token() {
    let env = Env::default();
    let f = setup(&env);
    let token_a = create_token(&env, &f.creator, 1_000_000);
    let token_b = create_token(&env, &f.creator, 1_000_000);
    f.client.set_crowdfunding_token(&f.admin, &token_a);

    // Token A accrues a creation fee and a claim fee; token B a claim fee only.
    pay_creation_fee(&env, &f, &token_a);
    claim_from_pool(&env, &f, &token_a, 10_000);
    claim_from_pool(&env, &f, &token_b, 70_000);
    assert_eq!(f.client.get_unclaimed_fees(&token_a), CREATION_FEE + 100);
    assert_eq!(f.client.get_unclaimed_fees(&token_b), 700);

    // Claiming A pays out A only and leaves B's counter alone.
    assert_eq!(
        f.client.claim_protocol_fees(&f.admin, &token_a),
        CREATION_FEE + 100
    );
    assert_eq!(
        TokenClient::new(&env, &token_a).balance(&f.admin),
        CREATION_FEE + 100
    );
    assert_eq!(TokenClient::new(&env, &token_b).balance(&f.admin), 0);
    assert_eq!(f.client.get_unclaimed_fees(&token_a), 0);
    assert_eq!(f.client.get_unclaimed_fees(&token_b), 700);

    assert_eq!(f.client.claim_protocol_fees(&f.admin, &token_b), 700);
    assert_eq!(TokenClient::new(&env, &token_b).balance(&f.admin), 700);
    assert_eq!(f.client.get_unclaimed_fees(&token_b), 0);
}

#[test]
fn test_fees_in_one_token_cannot_be_claimed_in_another() {
    let env = Env::default();
    let f = setup(&env);
    let token_a = create_token(&env, &f.creator, CREATION_FEE);
    // The contract holds B, but none of it is protocol fees.
    let token_b = create_token(&env, &f.client.address, 1_000_000);
    f.client.set_crowdfunding_token(&f.admin, &token_a);
    pay_creation_fee(&env, &f, &token_a);

    assert_eq!(
        f.client.try_claim_protocol_fees(&f.admin, &token_b),
        Err(Ok(ContractError::NoUnclaimedFees.into()))
    );
    assert_eq!(TokenClient::new(&env, &token_b).balance(&f.admin), 0);
    assert_eq!(f.client.get_unclaimed_fees(&token_a), CREATION_FEE);
}

fn try_create(env: &Env, f: &Fixture<'_>, token: &Address) -> Option<soroban_sdk::Error> {
    f.client
        .try_create_pool_with_fee(
            &f.creator,
            &String::from_str(env, "Fee Pool"),
            &String::from_str(env, "Pays the creation fee"),
            &1_000i128,
            &200_000u64,
            token,
        )
        .err()
        .map(|err| err.unwrap())
}

#[test]
fn test_creation_fee_rejects_other_tokens() {
    let env = Env::default();
    let f = setup(&env);
    let crowdfunding_token = create_token(&env, &f.creator, 1_000_000);
    let worthless = create_token(&env, &f.creator, 1_000_000);
    f.client
        .set_crowdfunding_token(&f.admin, &crowdfunding_token);

    assert_eq!(
        try_create(&env, &f, &worthless),
        Some(ContractError::InvalidTokenAddress.into())
    );
    assert_eq!(f.client.get_pool_count(), 0);
    assert_eq!(f.client.get_unclaimed_fees(&worthless), 0);
    assert_eq!(
        TokenClient::new(&env, &worthless).balance(&f.creator),
        1_000_000
    );

    assert_eq!(try_create(&env, &f, &crowdfunding_token), None);
}

#[test]
fn test_creation_fee_requires_a_configured_token() {
    let env = Env::default();
    let f = setup(&env);
    let token = create_token(&env, &f.creator, 1_000_000);

    assert_eq!(
        try_create(&env, &f, &token),
        Some(ContractError::CrowdfundingTokenNotSet.into())
    );

    // With no fee due, the token is unused and does not need to be configured.
    f.client.set_creation_fee(&f.admin, &0);
    assert_eq!(try_create(&env, &f, &token), None);
}
