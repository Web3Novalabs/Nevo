//! Donor bookkeeping for a pool (issue #1809).
//!
//! Two counts are kept per pool:
//!
//! * **current donors** (`d_count`): donors whose recorded contribution is
//!   non-zero. A donor flag (`donor`) exists exactly while the donor has funds
//!   in the pool, so a full refund removes the flag and decrements the count.
//! * **lifetime donors** (`l_count`): donors who have ever contributed. An
//!   `ever` flag per donor makes this count monotonic, so a donor who refunds
//!   and donates again is counted once.
//!
//! `get_donor_count` returns the current count; `get_lifetime_donor_count`
//! returns the lifetime one.

use soroban_sdk::{Address, Env};

use crate::{extend_persistent_ttl, validation, ContractError};

fn current_count_key(pool_id: u32) -> (u32, &'static str) {
    (pool_id, "d_count")
}

fn lifetime_count_key(pool_id: u32) -> (u32, &'static str) {
    (pool_id, "l_count")
}

/// Number of donors who currently have a non-zero contribution.
pub fn current_count(env: &Env, pool_id: u32) -> u32 {
    let key = current_count_key(pool_id);
    let count = env.storage().persistent().get::<_, u32>(&key).unwrap_or(0);
    extend_persistent_ttl(env, &key);
    count
}

/// Number of distinct donors who have ever contributed.
pub fn lifetime_count(env: &Env, pool_id: u32) -> u32 {
    let key = lifetime_count_key(pool_id);
    let count = env.storage().persistent().get::<_, u32>(&key).unwrap_or(0);
    extend_persistent_ttl(env, &key);
    count
}

/// Record a contribution from `donor`: flag them as a current donor (and
/// count them) if they were not one already, and do the same for the lifetime
/// record. Every entry written has its TTL extended.
pub fn record_donor(env: &Env, pool_id: u32, donor: &Address) {
    let donor_key = (pool_id, "donor", donor);
    if !env.storage().persistent().has(&donor_key) {
        env.storage().persistent().set(&donor_key, &true);
        let key = current_count_key(pool_id);
        let count = env.storage().persistent().get::<_, u32>(&key).unwrap_or(0);
        env.storage()
            .persistent()
            .set(&key, &validation::checked_increment(env, count));
        extend_persistent_ttl(env, &key);
    }
    extend_persistent_ttl(env, &donor_key);

    let ever_key = (pool_id, "ever", donor);
    if !env.storage().persistent().has(&ever_key) {
        env.storage().persistent().set(&ever_key, &true);
        let key = lifetime_count_key(pool_id);
        let count = env.storage().persistent().get::<_, u32>(&key).unwrap_or(0);
        env.storage()
            .persistent()
            .set(&key, &validation::checked_increment(env, count));
        extend_persistent_ttl(env, &key);
    }
    extend_persistent_ttl(env, &ever_key);
}

/// Remove `donor` from the current donors after a full refund and return the
/// updated current count. The lifetime record is left untouched.
///
/// Panics with `AmountOverflow` if the count is already zero, which would mean
/// the flag and the counter had drifted apart.
pub fn remove_donor(env: &Env, pool_id: u32, donor: &Address) -> u32 {
    let donor_key = (pool_id, "donor", donor);
    env.storage().persistent().remove(&donor_key);

    let key = current_count_key(pool_id);
    let count = env.storage().persistent().get::<_, u32>(&key).unwrap_or(0);
    let updated = count
        .checked_sub(1)
        .unwrap_or_else(|| env.panic_with_error(ContractError::AmountOverflow));
    env.storage().persistent().set(&key, &updated);
    extend_persistent_ttl(env, &key);
    updated
}
