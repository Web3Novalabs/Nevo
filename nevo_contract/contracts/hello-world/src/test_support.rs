#![cfg(test)]
//! Shared helpers for the contract unit tests.

use super::*;
use soroban_sdk::{
    testutils::{Address as _, Ledger},
    token::StellarAssetClient,
    Address, Env, Symbol,
};

/// The `soroban_sdk::Error` a `try_*` client call yields for a contract error,
/// for use in `assert_eq!(client.try_x(..), Err(Ok(contract_err(..))))`.
pub fn contract_err(error: ContractError) -> soroban_sdk::Error {
    soroban_sdk::Error::from_contract_error(error as u32)
}

/// Register a Stellar asset contract and mint `amount` of it to `recipient`.
pub fn create_token(env: &Env, amount: i128, recipient: &Address) -> Address {
    let admin = Address::generate(env);
    let token = env.register_stellar_asset_contract_v2(admin);
    StellarAssetClient::new(env, &token.address()).mint(recipient, &amount);
    token.address()
}

/// Advance the ledger sequence by `delta` ledgers.
pub fn advance_ledger(env: &Env, delta: u32) {
    env.ledger().with_mut(|li| li.sequence_number += delta);
}

/// The contract exposes no public entrypoint that sets an application's
/// `approved_amount` (it stays 0 until the first claim), so milestone setup
/// cannot be reached through the public API alone. Seed the value directly in
/// contract storage so the milestone validation itself can be exercised.
pub fn seed_approved_amount(
    env: &Env,
    contract_id: &Address,
    pool_id: u32,
    student: &Address,
    approved_amount: i128,
) {
    env.as_contract(contract_id, || {
        let key = (
            Symbol::new(env, CLAIMED_AMOUNT_PREFIX),
            pool_id,
            student.clone(),
        );
        let mut application: Application = env.storage().persistent().get(&key).unwrap();
        application.approved_amount = approved_amount;
        env.storage().persistent().set(&key, &application);
    });
}
