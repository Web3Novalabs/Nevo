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

/// Ledgers left before `ADVANCE_ALMOST` runs out; small enough that an entry
/// extended by a write is nearly expired but not yet below the ledger's own
/// bookkeeping.
pub const TTL_MARGIN_AFTER_ADVANCE: u32 = 1_000;

/// Advance the ledger to just short of the end of the TTL a write grants
/// (`PERSISTENT_TTL_EXTEND`): every entry written without an extension is
/// long past its default TTL, and every extended entry has
/// `TTL_MARGIN_AFTER_ADVANCE` ledgers left.
pub fn advance_almost_to_ttl_expiry(env: &Env) {
    advance_ledger(env, PERSISTENT_TTL_EXTEND - TTL_MARGIN_AFTER_ADVANCE);
}

/// Advance the ledger past `PERSISTENT_TTL_EXTEND`, the longest TTL any single
/// write grants. Anything not touched again in the meantime has outlived it.
pub fn advance_past_persistent_extend(env: &Env) {
    advance_ledger(env, PERSISTENT_TTL_EXTEND + 1);
}

/// Remaining TTL, in ledgers, of a persistent entry of `contract_id`.
///
/// The test environment does not archive expired entries on read, so the
/// remaining TTL is the observable signal that a write extended its entry.
pub fn persistent_ttl<K: soroban_sdk::IntoVal<Env, soroban_sdk::Val>>(
    env: &Env,
    contract_id: &Address,
    key: &K,
) -> u32 {
    use soroban_sdk::testutils::storage::Persistent as _;
    env.as_contract(contract_id, || env.storage().persistent().get_ttl(key))
}

/// Remaining TTL, in ledgers, of the contract instance.
pub fn instance_ttl(env: &Env, contract_id: &Address) -> u32 {
    use soroban_sdk::testutils::storage::Instance as _;
    env.as_contract(contract_id, || env.storage().instance().get_ttl())
}

/// Assert a persistent entry was extended to the full `PERSISTENT_TTL_EXTEND`
/// by the call that wrote it.
pub fn assert_extended<K: soroban_sdk::IntoVal<Env, soroban_sdk::Val>>(
    env: &Env,
    contract_id: &Address,
    label: &str,
    key: &K,
) {
    assert_eq!(
        persistent_ttl(env, contract_id, key),
        PERSISTENT_TTL_EXTEND,
        "{label} must be extended to PERSISTENT_TTL_EXTEND when written"
    );
}
