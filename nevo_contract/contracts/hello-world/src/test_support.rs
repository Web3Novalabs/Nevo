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

/// Number of events published by the last invocation, across all contracts.
pub fn all_event_count(env: &Env) -> u32 {
    use soroban_sdk::testutils::Events as _;
    env.events().all().events().len() as u32
}

/// Number of events published by `contract_id` in the last invocation.
pub fn event_count(env: &Env, contract_id: &Address) -> u32 {
    use soroban_sdk::testutils::Events as _;
    env.events().all().filter_by_contract(contract_id).events().len() as u32
}

/// The most recent event published by `contract_id` in the last invocation, as
/// `(contract, topics, data)`.
pub fn last_event(
    env: &Env,
    contract_id: &Address,
) -> (Address, soroban_sdk::Vec<soroban_sdk::Val>, soroban_sdk::Val) {
    use soroban_sdk::testutils::Events as _;
    use soroban_sdk::{xdr, TryFromVal, Val};
    let events = env.events().all().filter_by_contract(contract_id);
    let event = events
        .events()
        .last()
        .expect("the contract published no events in the last invocation");
    let xdr::ContractEventBody::V0(body) = &event.body;
    let mut topics = soroban_sdk::Vec::<Val>::new(env);
    for topic in body.topics.iter() {
        topics.push_back(Val::try_from_val(env, topic).expect("topic converts to Val"));
    }
    let data = Val::try_from_val(env, &body.data).expect("data converts to Val");
    (contract_id.clone(), topics, data)
}

/// Make `token` the crowdfunding token, as `donate_with_token` requires one
/// (`CrowdfundingTokenNotSet` #39 otherwise). Registers a fresh admin.
pub fn use_funding_token(env: &Env, client: &ContractClient<'_>, token: &Address) {
    let admin = Address::generate(env);
    client.set_admin(&admin);
    client.set_crowdfunding_token(&admin, token);
}
