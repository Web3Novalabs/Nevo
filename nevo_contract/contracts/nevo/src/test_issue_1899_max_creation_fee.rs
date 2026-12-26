#![cfg(test)]
//! Issue #1899: `set_creation_fee` rejects fees above `MAX_CREATION_FEE`.

use super::*;
use soroban_sdk::{testutils::Address as _, Address, Env};

fn setup(env: &Env) -> (ContractClient<'_>, Address) {
    let contract_id = env.register(Contract, ());
    let client = ContractClient::new(env, &contract_id);
    let admin = Address::generate(env);
    client.set_admin(&admin);
    (client, admin)
}

#[test]
fn get_max_creation_fee_returns_constant() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _) = setup(&env);

    assert_eq!(client.get_max_creation_fee(), MAX_CREATION_FEE);
}

#[test]
fn fee_at_the_bound_is_accepted() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, admin) = setup(&env);

    client.set_creation_fee(&admin, &MAX_CREATION_FEE);
    assert_eq!(client.get_creation_fee(), MAX_CREATION_FEE);
}

#[test]
fn fee_one_above_the_bound_is_rejected() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, admin) = setup(&env);

    assert_eq!(
        client.try_set_creation_fee(&admin, &(MAX_CREATION_FEE + 1)),
        Err(Ok(crate::test_support::contract_err(
            ContractError::InvalidFee
        )))
    );
    assert_eq!(client.get_creation_fee(), 0);
}
