#![cfg(test)]
//! Shared helpers for the contract unit tests.

use super::*;
use soroban_sdk::{
    testutils::{Address as _, Ledger},
    token::StellarAssetClient,
    Address, Env,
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
