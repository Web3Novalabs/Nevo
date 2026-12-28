#![cfg(test)]
//! Per-pool / per-token solvency ledger — issue #1680.
//!
//! Every token inflow credits a pool's `PoolLedger`; every outflow is debited
//! against `available(pool)`, so no sequence of calls can move more tokens out
//! of a pool than were deposited into it. These tests exercise the debit guard
//! directly (expecting `Insolvency`) and replay a randomised sequence of
//! inflows/outflows while asserting the contract never owes more than it holds.

use super::*;
use soroban_sdk::{
    testutils::{Address as _, Ledger},
    token::{Client as TokenClient, StellarAssetClient},
    Address, Env,
};

struct LedgerFixture {
    env: Env,
    contract: Address,
    admin: Address,
    sponsor: Address,
    donor: Address,
    token: Address,
    pool: u32,
}

impl LedgerFixture {
    fn new() -> Self {
        let env = Env::default();
        env.mock_all_auths();
        env.ledger().with_mut(|ledger| {
            ledger.timestamp = 0;
            ledger.sequence_number = 0;
            ledger.min_persistent_entry_ttl = 20_000;
            ledger.max_entry_ttl = 10_000_000;
        });
        let contract = env.register(Contract, ());
        let client = ContractClient::new(&env, &contract);
        let admin = Address::generate(&env);
        let sponsor = Address::generate(&env);
        let donor = Address::generate(&env);
        client.set_admin(&admin);
        let pool = client.create_pool(
            &sponsor,
            &String::from_str(&env, "Solvency pool"),
            &String::from_str(&env, "Solvency ledger test"),
            &1_000_000,
            &10u64,
        );
        let token = env
            .register_stellar_asset_contract_v2(admin.clone())
            .address();
        client.set_pool_token(&pool, &token);
        Self {
            env,
            contract,
            admin,
            sponsor,
            donor,
            token,
            pool,
        }
    }

    fn client(&self) -> ContractClient<'_> {
        ContractClient::new(&self.env, &self.contract)
    }

    fn asset(&self) -> StellarAssetClient<'_> {
        StellarAssetClient::new(&self.env, &self.token)
    }

    fn balance(&self, address: &Address) -> i128 {
        TokenClient::new(&self.env, &self.token).balance(address)
    }

    /// Donate `amount` of the pool token, crediting the pool ledger.
    fn donate(&self, amount: i128) {
        self.asset().mint(&self.donor, &amount);
        self.client()
            .donate_with_token(&self.pool, &self.donor, &self.token, &amount);
    }

    /// Run a successful emergency withdrawal of `amount` after the grace period.
    fn emergency_withdraw(&self, amount: i128) {
        let client = self.client();
        client.request_emergency_withdraw(&self.admin, &self.pool, &self.token, &amount);
        self.env
            .ledger()
            .set_timestamp(self.env.ledger().timestamp() + GRACE_PERIOD_SECS);
        client.execute_emergency_withdraw(&self.pool);
    }
}

#[test]
fn deposits_are_recorded_in_the_pool_ledger() {
    let fixture = LedgerFixture::new();
    fixture.donate(100);

    let ledger = fixture.client().get_pool_ledger(&fixture.pool);
    assert_eq!(ledger.token, fixture.token);
    assert_eq!(ledger.deposited, 100);
    assert_eq!(ledger.claimed, 0);
    assert_eq!(ledger.refunded, 0);
    assert_eq!(ledger.withdrawn, 0);
    assert_eq!(ledger.emergency_out, 0);
    assert_eq!(available(&ledger), 100);
    assert_eq!(fixture.balance(&fixture.contract), 100);
}

#[test]
fn withdraw_debits_the_pool_ledger() {
    let fixture = LedgerFixture::new();
    fixture.donate(100);
    fixture
        .client()
        .withdraw_unallocated_funds(&fixture.pool, &fixture.token);

    let ledger = fixture.client().get_pool_ledger(&fixture.pool);
    assert_eq!(ledger.deposited, 100);
    assert_eq!(ledger.withdrawn, 100);
    assert_eq!(available(&ledger), 0);
    assert_eq!(fixture.balance(&fixture.sponsor), 100);
    assert_eq!(fixture.balance(&fixture.contract), 0);
}

#[test]
fn assert_solvency_holds_while_the_contract_backs_every_pool() {
    let fixture = LedgerFixture::new();
    fixture.donate(250);

    fixture.client().assert_solvency(&fixture.token);

    let ledger = fixture.client().get_pool_ledger(&fixture.pool);
    assert_eq!(available(&ledger), 250);
    assert!(available(&ledger) <= fixture.balance(&fixture.contract));
}

#[test]
fn emergency_withdrawal_beyond_available_is_insolvent() {
    let fixture = LedgerFixture::new();
    fixture.donate(100);

    let client = fixture.client();
    client.request_emergency_withdraw(&fixture.admin, &fixture.pool, &fixture.token, &150);
    fixture
        .env
        .ledger()
        .set_timestamp(fixture.env.ledger().timestamp() + GRACE_PERIOD_SECS);

    assert_eq!(
        client.try_execute_emergency_withdraw(&fixture.pool),
        Err(Ok(ContractError::Insolvency.into())),
    );
    // The rejected outflow leaves the ledger and the token balance untouched.
    assert_eq!(available(&client.get_pool_ledger(&fixture.pool)), 100);
    assert_eq!(fixture.balance(&fixture.contract), 100);
}

#[test]
fn withdraw_unallocated_beyond_available_is_insolvent() {
    let fixture = LedgerFixture::new();
    fixture.donate(200);
    fixture.emergency_withdraw(50);

    let client = fixture.client();
    // `collected` (200) still exceeds `available` (150) once the emergency
    // outflow is accounted for, so the surplus cannot be withdrawn again.
    assert_eq!(
        client.try_withdraw_unallocated_funds(&fixture.pool, &fixture.token),
        Err(Ok(ContractError::Insolvency.into())),
    );
    assert_eq!(available(&client.get_pool_ledger(&fixture.pool)), 150);
}

#[test]
fn refund_beyond_available_is_insolvent() {
    let fixture = LedgerFixture::new();
    fixture.donate(200);
    fixture.emergency_withdraw(50);

    // Open the refund window: pin an explicit refund deadline, then advance the
    // ledger past it and beyond the refund grace period.
    let client = fixture.client();
    fixture.env.ledger().set_sequence_number(1_000);
    client.set_pool_deadline(&fixture.pool, &2_000u32);
    fixture
        .env
        .ledger()
        .set_sequence_number(2_000 + REFUND_GRACE_PERIOD_LEDGERS);

    // The donor contributed 200 but only 150 remains available after the 50-unit
    // emergency outflow, so the refund must be rejected as insolvent.
    assert_eq!(
        client.try_refund_donation(&fixture.pool, &fixture.donor, &fixture.token),
        Err(Ok(ContractError::Insolvency.into())),
    );
}

#[test]
fn solvency_invariant_holds_across_randomised_inflows_and_outflows() {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().with_mut(|ledger| {
        ledger.timestamp = 0;
        ledger.sequence_number = 0;
        ledger.min_persistent_entry_ttl = 20_000;
        ledger.max_entry_ttl = 10_000_000;
    });
    let contract = env.register(Contract, ());
    let client = ContractClient::new(&env, &contract);
    let admin = Address::generate(&env);
    client.set_admin(&admin);
    let token = env
        .register_stellar_asset_contract_v2(admin.clone())
        .address();
    let asset = StellarAssetClient::new(&env, &token);
    let token_client = TokenClient::new(&env, &token);

    // A creation fee accrues per-token protocol fees up front.
    client.set_creation_fee(&admin, &7);

    let mut pools = Vec::new(&env);
    for _ in 0..3u32 {
        let creator = Address::generate(&env);
        asset.mint(&creator, &50);
        let pool = client.create_pool_with_fee(
            &creator,
            &String::from_str(&env, "Randomised pool"),
            &String::from_str(&env, "Solvency invariant"),
            &1_000_000,
            &u64::MAX,
            &token,
        );
        client.set_pool_token(&pool, &token);
        pools.push_back(pool);
    }

    // Deterministic LCG so the sequence is reproducible without an external
    // property-testing dependency.
    let mut state: u64 = 0x9E37_79B9_7F4A_7C15;
    for _ in 0..300 {
        state = state
            .wrapping_mul(6_364_136_223_846_793_005)
            .wrapping_add(1_442_695_040_888_963_407);
        let pool = pools.get(((state >> 17) % 3) as u32).unwrap();

        match (state >> 33) % 4 {
            0 => {
                let donor = Address::generate(&env);
                let amount = ((state >> 5) % 100) as i128 + 1;
                asset.mint(&donor, &amount);
                let _ = client.try_donate_with_token(&pool, &donor, &token, &amount);
            }
            1 => {
                let _ = client.try_withdraw_unallocated_funds(&pool, &token);
            }
            2 => {
                let amount = ((state >> 7) % 50) as i128 + 1;
                let _ = client.try_request_emergency_withdraw(&admin, &pool, &token, &amount);
                env.ledger()
                    .with_mut(|ledger| ledger.timestamp += GRACE_PERIOD_SECS);
                let _ = client.try_execute_emergency_withdraw(&pool);
            }
            _ => {
                let _ = client.try_claim_protocol_fees(&admin, &token);
            }
        }

        // The contract must always hold enough of the token to cover every
        // pool's available balance plus unpaid protocol fees.
        client.assert_solvency(&token);

        let mut liabilities: i128 = 0;
        for index in 0..3u32 {
            liabilities += available(&client.get_pool_ledger(&pools.get(index).unwrap()));
        }
        assert!(
            liabilities <= token_client.balance(&contract),
            "available pool balances must never exceed the contract's token balance",
        );
    }
}
