//! Token-backed donation helpers (issue #1645).
//!
//! `donate` moves real tokens, so a test that only needs a funded pool has to
//! configure a token and mint to the donor first. These helpers do both.

use super::*;
use soroban_sdk::{testutils::Address as _, token::StellarAssetClient};

/// Configure `token` for the pool without needing the sponsor's auth.
pub(crate) fn use_pool_token(client: &ContractClient<'_>, pool_id: &u32, token: &Address) {
    let env = &client.env;
    env.as_contract(&client.address, || {
        let key = (Symbol::new(env, POOL_TOKEN_PREFIX), *pool_id);
        env.storage().persistent().set(&key, token);
    });
}

/// Return the pool's own or the global token, registering a new pool token if
/// neither is configured.
pub(crate) fn ensure_pool_token(client: &ContractClient<'_>, pool_id: &u32) -> Address {
    let env = &client.env;
    let configured: Option<Address> = env.as_contract(&client.address, || {
        let storage = env.storage().persistent();
        storage
            .get(&(Symbol::new(env, POOL_TOKEN_PREFIX), *pool_id))
            .or_else(|| storage.get(&Symbol::new(env, CROWDFUNDING_TOKEN_KEY)))
    });
    configured.unwrap_or_else(|| {
        let token = env
            .register_stellar_asset_contract_v2(Address::generate(env))
            .address();
        use_pool_token(client, pool_id, &token);
        token
    })
}

/// Mint `amount` of the pool's token to `donor`.
pub(crate) fn fund_donor(
    client: &ContractClient<'_>,
    pool_id: &u32,
    donor: &Address,
    amount: &i128,
) {
    let token = ensure_pool_token(client, pool_id);
    StellarAssetClient::new(&client.env, &token)
        .mock_all_auths()
        .mint(donor, amount);
}

/// Mint `amount` of the pool's token to `donor`, then donate it.
pub(crate) fn donate_funded(
    client: &ContractClient<'_>,
    pool_id: &u32,
    donor: &Address,
    amount: &i128,
) {
    fund_donor(client, pool_id, donor, amount);
    client.mock_all_auths().donate(pool_id, donor, amount);
}

/// [`donate_funded`] in a token the test created itself.
pub(crate) fn donate_funded_in(
    client: &ContractClient<'_>,
    pool_id: &u32,
    donor: &Address,
    token: &Address,
    amount: &i128,
) {
    use_pool_token(client, pool_id, token);
    donate_funded(client, pool_id, donor, amount);
}
