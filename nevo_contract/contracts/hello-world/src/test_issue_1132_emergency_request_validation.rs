//! Issue #1132 — `request_emergency_withdraw` validates the pool first.

use super::*;
use soroban_sdk::testutils::Address as _;

struct Setup {
    env: Env,
    client: ContractClient<'static>,
    admin: Address,
    pool_id: u32,
}

fn setup() -> Setup {
    let env = Env::default();
    env.mock_all_auths();
    let client = ContractClient::new(&env, &env.register(Contract, ()));
    let admin = Address::generate(&env);
    client.set_admin(&admin);
    let pool_id = client.create_pool(
        &Address::generate(&env),
        &String::from_str(&env, "Pool"),
        &String::from_str(&env, "Description"),
        &1_000,
        &100_000,
    );
    Setup {
        env,
        client,
        admin,
        pool_id,
    }
}

impl Setup {
    fn assert_rejected(&self, pool_id: u32, error: ContractError) {
        assert_eq!(
            self.client.try_request_emergency_withdraw(
                &self.admin,
                &pool_id,
                &Address::generate(&self.env),
                &100,
            ),
            Err(Ok(error.into()))
        );
        let stored = self.env.as_contract(&self.client.address, || {
            let key = (
                Symbol::new(&self.env, EMERGENCY_WITHDRAWAL_PREFIX),
                pool_id,
            );
            self.env.storage().persistent().has(&key)
        });
        assert!(!stored, "a rejected request must not be stored");
    }
}

#[test]
fn nonexistent_pool_is_rejected_with_pool_not_found() {
    let s = setup();
    s.assert_rejected(s.pool_id + 1, ContractError::PoolNotFound);
}

#[test]
fn closed_pool_is_rejected_with_pool_is_closed() {
    let s = setup();
    s.client.set_pool_state(&s.pool_id, &PoolState::Disbursed);
    s.client.close_pool(&s.pool_id);
    s.assert_rejected(s.pool_id, ContractError::PoolIsClosed);
}

#[test]
fn inactive_pool_is_rejected_with_invalid_pool_state() {
    let s = setup();
    for state in [
        PoolState::Paused,
        PoolState::Completed,
        PoolState::Cancelled,
        PoolState::Disbursed,
    ] {
        s.client.set_pool_state(&s.pool_id, &state);
        s.assert_rejected(s.pool_id, ContractError::InvalidPoolState);
    }
}
