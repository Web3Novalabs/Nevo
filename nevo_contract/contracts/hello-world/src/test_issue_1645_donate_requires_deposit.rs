//! Issue #1645 — `donate` credited contributions without moving any tokens, so
//! `refund_donation` paid them out of other pools' deposits.

use super::*;
use soroban_sdk::{
    testutils::{Address as _, Ledger},
    token::{Client as TokenClient, StellarAssetClient},
};

/// Seconds until each pool stops accepting donations, and the same in ledgers.
const FUNDING_SECS: u64 = 100;
const FUNDING_LEDGERS: u32 = 20;

struct Setup {
    env: Env,
    client: ContractClient<'static>,
    admin: Address,
    sponsor: Address,
    token: Address,
}

impl Setup {
    fn new() -> Self {
        let env = Env::default();
        env.mock_all_auths();
        env.ledger()
            .with_mut(|ledger| ledger.min_persistent_entry_ttl = 20_000);
        let client = ContractClient::new(&env, &env.register(Contract, ()));
        let admin = Address::generate(&env);
        client.set_admin(&admin);
        let setup = Self {
            sponsor: Address::generate(&env),
            token: new_token(&env),
            admin,
            client,
            env,
        };
        setup.client.set_crowdfunding_token(&setup.admin, &setup.token);
        setup
    }

    fn pool(&self) -> u32 {
        self.client.create_pool(
            &self.sponsor,
            &String::from_str(&self.env, "Pool"),
            &String::from_str(&self.env, "Description"),
            &1_000,
            &FUNDING_SECS,
        )
    }

    fn donor(&self, balance: i128) -> Address {
        let donor = Address::generate(&self.env);
        StellarAssetClient::new(&self.env, &self.token).mint(&donor, &balance);
        donor
    }

    fn balance(&self, account: &Address) -> i128 {
        TokenClient::new(&self.env, &self.token).balance(account)
    }

    /// Move past the pool's refund deadline and grace period.
    fn open_refunds(&self, pool_id: u32) {
        let deadline = self.env.ledger().sequence() + FUNDING_LEDGERS;
        self.client.set_pool_deadline(&pool_id, &deadline);
        self.env
            .ledger()
            .set_sequence_number(deadline + REFUND_GRACE_PERIOD_LEDGERS);
    }
}

fn new_token(env: &Env) -> Address {
    env.register_stellar_asset_contract_v2(Address::generate(env))
        .address()
}

/// The drain from the issue: donate without depositing, wait out the deadline
/// and grace period, then collect a "refund" funded by another pool.
#[test]
fn donating_without_a_deposit_cannot_drain_another_pool() {
    let s = Setup::new();
    let victim_pool = s.pool();
    s.client.donate(&victim_pool, &s.donor(900), &900);

    let attacker = s.donor(0);
    let pool_id = s.pool();
    assert!(s.client.try_donate(&pool_id, &attacker, &900).is_err());
    assert_eq!(s.client.get_contribution(&pool_id, &attacker), 0);
    assert_eq!(s.client.get_total_raised(&pool_id), 0);
    assert_eq!(s.client.get_donor_count(&pool_id), 0);

    s.open_refunds(pool_id);
    assert_eq!(
        s.client.try_refund_donation(&pool_id, &attacker, &s.token),
        Err(Ok(ContractError::NoContributionToRefund.into()))
    );
    assert_eq!(s.balance(&attacker), 0);
    assert_eq!(s.balance(&s.client.address), 900);
}

#[test]
fn donate_transfers_the_tokens_and_refund_returns_exactly_that_amount() {
    let s = Setup::new();
    let pool_id = s.pool();
    let donor = s.donor(500);

    s.client.donate(&pool_id, &donor, &300);
    assert_eq!(s.balance(&donor), 200);
    assert_eq!(s.balance(&s.client.address), 300);
    assert_eq!(s.client.get_contribution(&pool_id, &donor), 300);

    s.open_refunds(pool_id);
    s.client.refund_donation(&pool_id, &donor, &s.token);
    assert_eq!(s.balance(&donor), 500);
    assert_eq!(s.balance(&s.client.address), 0);
    assert_eq!(s.client.get_total_raised(&pool_id), 0);
}

#[test]
fn donate_requires_the_donors_authorization() {
    let s = Setup::new();
    let pool_id = s.pool();
    let donor = s.donor(300);

    assert!(s
        .client
        .mock_auths(&[])
        .try_donate(&pool_id, &donor, &300)
        .is_err());
    assert_eq!(s.client.get_contribution(&pool_id, &donor), 0);
    assert_eq!(s.balance(&donor), 300);
}

#[test]
fn donate_rejects_non_positive_amounts() {
    let s = Setup::new();
    let pool_id = s.pool();
    let donor = s.donor(300);

    for amount in [0, -1, i128::MIN] {
        assert_eq!(
            s.client.try_donate(&pool_id, &donor, &amount),
            Err(Ok(ContractError::InvalidAmount.into()))
        );
    }
}

#[test]
fn donate_without_a_configured_token_is_rejected() {
    let env = Env::default();
    env.mock_all_auths();
    let client = ContractClient::new(&env, &env.register(Contract, ()));
    let pool_id = client.create_pool(
        &Address::generate(&env),
        &String::from_str(&env, "Pool"),
        &String::from_str(&env, "Description"),
        &1_000,
        &FUNDING_SECS,
    );

    assert_eq!(
        client.try_donate(&pool_id, &Address::generate(&env), &1),
        Err(Ok(ContractError::CrowdfundingTokenNotSet.into()))
    );
}

/// Without the lock, a sponsor could deposit a worthless token, switch the pool
/// to a valuable one and collect the refund in that.
#[test]
fn pool_token_cannot_change_after_a_donation() {
    let s = Setup::new();
    let pool_id = s.pool();
    let worthless = new_token(&s.env);
    s.client.set_pool_token(&pool_id, &worthless);

    let attacker = Address::generate(&s.env);
    StellarAssetClient::new(&s.env, &worthless).mint(&attacker, &900);
    s.client.donate(&pool_id, &attacker, &900);

    assert_eq!(
        s.client.try_set_pool_token(&pool_id, &s.token),
        Err(Ok(ContractError::PoolTokenLocked.into()))
    );
    assert_eq!(s.client.get_pool_token(&pool_id), worthless);
    s.client.set_pool_token(&pool_id, &worthless);
}

#[test]
fn changing_the_global_token_does_not_affect_a_funded_pool() {
    let s = Setup::new();
    let pool_id = s.pool();
    let donor = s.donor(300);
    s.client.donate(&pool_id, &donor, &300);

    let replacement = new_token(&s.env);
    s.client.set_crowdfunding_token(&s.admin, &replacement);

    s.open_refunds(pool_id);
    assert_eq!(
        s.client.try_refund_donation(&pool_id, &donor, &replacement),
        Err(Ok(ContractError::TokenTransferFailed.into()))
    );
    s.client.refund_donation(&pool_id, &donor, &s.token);
    assert_eq!(s.balance(&donor), 300);
}

/// Once the sponsor has withdrawn a donation as surplus, refunding it would
/// spend another pool's tokens.
#[test]
fn refund_cannot_exceed_what_the_pool_still_holds() {
    let s = Setup::new();
    let other_pool = s.pool();
    s.client.donate(&other_pool, &s.donor(900), &900);

    let pool_id = s.pool();
    let donor = s.donor(300);
    s.client.donate(&pool_id, &donor, &300);
    s.client.withdraw_unallocated_funds(&pool_id, &s.token);

    s.open_refunds(pool_id);
    assert_eq!(
        s.client.try_refund_donation(&pool_id, &donor, &s.token),
        Err(Ok(ContractError::Insolvency.into()))
    );
    assert_eq!(s.balance(&donor), 0);
    assert_eq!(s.balance(&s.client.address), 900);
}

#[test]
fn donate_that_reaches_the_goal_completes_the_pool() {
    let s = Setup::new();
    let pool_id = s.pool();
    s.client.donate(&pool_id, &s.donor(1_000), &1_000);
    assert_eq!(s.client.get_pool_state(&pool_id), PoolState::Completed);
}
