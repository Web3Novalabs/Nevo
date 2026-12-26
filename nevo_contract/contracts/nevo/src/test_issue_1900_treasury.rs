#![cfg(test)]
//! Issue #1900: protocol fees are paid to a configurable treasury.
//!
//! Scenarios:
//!   1. With no treasury set, `get_treasury` is the admin and fees go to it.
//!   2. With a treasury set, fees go to the treasury, not the admin, and the
//!      `fees_clmd` event names the treasury as recipient.
//!   3. `set_treasury` emits `trsry_set`.
//!   4. A non-admin cannot call `set_treasury` (UnauthorizedAdmin).

use super::*;
use soroban_sdk::{
    testutils::Address as _, token::StellarAssetClient, Address, Env, IntoVal, String, TryFromVal,
};

const FEE: i128 = 500;

fn setup_with_accrued_fees(env: &Env) -> (Address, ContractClient<'_>, Address) {
    let contract_id = env.register(Contract, ());
    let client = ContractClient::new(env, &contract_id);

    let admin = Address::generate(env);
    client.set_admin(&admin);
    client.set_creation_fee(&admin, &FEE);

    let creator = Address::generate(env);
    let token = env
        .register_stellar_asset_contract_v2(Address::generate(env))
        .address();
    StellarAssetClient::new(env, &token).mint(&creator, &FEE);
    client.set_crowdfunding_token(&admin, &token);
    client.create_pool_with_fee(
        &creator,
        &String::from_str(env, "Fee Pool"),
        &String::from_str(env, "Accrues protocol fees"),
        &1_000_000_000i128,
        &200_000u64,
        &token,
    );

    (admin, client, token)
}

#[test]
fn unset_treasury_defaults_to_admin() {
    let env = Env::default();
    env.mock_all_auths();
    let (admin, client, token) = setup_with_accrued_fees(&env);

    assert_eq!(client.get_treasury(), admin);
    assert_eq!(client.claim_protocol_fees(&admin, &token), FEE);
    assert_eq!(
        soroban_sdk::token::Client::new(&env, &token).balance(&admin),
        FEE
    );
}

#[test]
fn set_treasury_receives_fees() {
    let env = Env::default();
    env.mock_all_auths();
    let (admin, client, token) = setup_with_accrued_fees(&env);

    let treasury = Address::generate(&env);
    client.set_treasury(&admin, &treasury);
    assert_eq!(client.get_treasury(), treasury);

    assert_eq!(client.claim_protocol_fees(&admin, &token), FEE);

    let (_, topics, data) = crate::test_support::last_event(&env, &client.address);
    assert_eq!(
        topics,
        soroban_sdk::vec![&env, FEES_CLAIMED.into_val(&env), admin.into_val(&env)]
    );
    let (recipient, amount) = <(Address, i128)>::try_from_val(&env, &data).unwrap();
    assert_eq!(recipient, treasury);
    assert_eq!(amount, FEE);

    let token_client = soroban_sdk::token::Client::new(&env, &token);
    assert_eq!(token_client.balance(&treasury), FEE);
    assert_eq!(token_client.balance(&admin), 0);
}

#[test]
fn set_treasury_emits_event() {
    let env = Env::default();
    env.mock_all_auths();
    let (admin, client, _) = setup_with_accrued_fees(&env);

    let treasury = Address::generate(&env);
    client.set_treasury(&admin, &treasury);

    let (_, topics, data) = crate::test_support::last_event(&env, &client.address);
    assert_eq!(topics, soroban_sdk::vec![&env, TREASURY_SET.into_val(&env)]);
    let emitted = Address::try_from_val(&env, &data).unwrap();
    assert_eq!(emitted, treasury);
}

#[test]
#[should_panic(expected = "Error(Contract, #3)")]
fn non_admin_cannot_set_treasury() {
    let env = Env::default();
    env.mock_all_auths();
    let (_, client, _) = setup_with_accrued_fees(&env);

    let attacker = Address::generate(&env);
    client.set_treasury(&attacker, &attacker);
}
