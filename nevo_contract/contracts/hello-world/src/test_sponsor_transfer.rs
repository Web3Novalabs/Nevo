#![cfg(test)]
//! Two-step pool sponsorship transfer: propose / accept / cancel.
//!
//! `Pool.sponsor` used to be fixed at creation, leaving no safe way to rotate
//! wallets. These tests cover the happy path, wrong/expired/overwritten
//! proposals, and that the previous sponsor loses every privilege the moment a
//! proposal is accepted.

use super::*;
use soroban_sdk::{
    testutils::{Address as _, Events, Ledger, MockAuth, MockAuthInvoke},
    token::StellarAssetClient,
    Address, Env, IntoVal, Val,
};

struct SponsorFixture {
    env: Env,
    contract: Address,
    sponsor: Address,
    token: Address,
    pool: u32,
}

impl SponsorFixture {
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
        let sponsor = Address::generate(&env);
        client.set_admin(&sponsor);
        let pool = client.create_pool(
            &sponsor,
            &String::from_str(&env, "Sponsor pool"),
            &String::from_str(&env, "Two-step sponsorship"),
            &1_000_000,
            &u64::MAX,
        );
        let token = env
            .register_stellar_asset_contract_v2(sponsor.clone())
            .address();
        client.set_pool_token(&pool, &token);
        Self {
            env,
            contract,
            sponsor,
            token,
            pool,
        }
    }

    fn client(&self) -> ContractClient<'_> {
        ContractClient::new(&self.env, &self.contract)
    }

    fn fund(&self, amount: i128) {
        let donor = Address::generate(&self.env);
        StellarAssetClient::new(&self.env, &self.token).mint(&donor, &amount);
        self.client()
            .donate_with_token(&self.pool, &donor, &self.token, &amount);
    }

    fn sponsor_of(&self, pool: u32) -> Address {
        self.client().get_pool(&pool).1
    }
}

#[test]
fn propose_then_accept_transfers_sponsorship_and_emits_events() {
    let fixture = SponsorFixture::new();
    let client = fixture.client();
    let new_sponsor = Address::generate(&fixture.env);
    let expires_ledger = fixture.env.ledger().sequence() + SPONSOR_PROPOSAL_TTL_LEDGERS;

    client.propose_sponsor(&fixture.pool, &new_sponsor);

    let proposed: Vec<(Address, Vec<Val>, Val)> = soroban_sdk::vec![
        &fixture.env,
        (
            fixture.contract.clone(),
            soroban_sdk::vec![
                &fixture.env,
                SPONSOR_PROPOSED.into_val(&fixture.env),
                fixture.pool.into_val(&fixture.env),
            ],
            (fixture.sponsor.clone(), new_sponsor.clone(), expires_ledger).into_val(&fixture.env),
        ),
    ];
    assert_eq!(
        fixture
            .env
            .events()
            .all()
            .filter_by_contract(&fixture.contract),
        proposed,
    );

    client.accept_sponsor(&fixture.pool);

    let accepted: Vec<(Address, Vec<Val>, Val)> = soroban_sdk::vec![
        &fixture.env,
        (
            fixture.contract.clone(),
            soroban_sdk::vec![
                &fixture.env,
                SPONSOR_ACCEPTED.into_val(&fixture.env),
                fixture.pool.into_val(&fixture.env),
            ],
            (fixture.sponsor.clone(), new_sponsor.clone()).into_val(&fixture.env),
        ),
    ];
    assert_eq!(
        fixture
            .env
            .events()
            .all()
            .filter_by_contract(&fixture.contract),
        accepted,
    );
    assert_eq!(fixture.sponsor_of(fixture.pool), new_sponsor);
}

#[test]
#[should_panic(expected = "Error(Auth, InvalidAction)")]
fn accept_by_an_address_that_was_not_proposed_is_rejected() {
    let fixture = SponsorFixture::new();
    let client = fixture.client();
    let proposed = Address::generate(&fixture.env);
    let attacker = Address::generate(&fixture.env);

    client.propose_sponsor(&fixture.pool, &proposed);

    client
        .mock_auths(&[MockAuth {
            address: &attacker,
            invoke: &MockAuthInvoke {
                contract: &fixture.contract,
                fn_name: "accept_sponsor",
                args: (&fixture.pool,).into_val(&fixture.env),
                sub_invokes: &[],
            },
        }])
        .accept_sponsor(&fixture.pool);
}

#[test]
fn accepting_after_expiry_is_rejected() {
    let fixture = SponsorFixture::new();
    let client = fixture.client();
    let proposed = Address::generate(&fixture.env);
    client.propose_sponsor(&fixture.pool, &proposed);

    fixture
        .env
        .ledger()
        .set_sequence_number(fixture.env.ledger().sequence() + SPONSOR_PROPOSAL_TTL_LEDGERS + 1);

    assert_eq!(
        client.try_accept_sponsor(&fixture.pool),
        Err(Ok(ContractError::SponsorProposalExpired.into())),
    );
    assert_eq!(fixture.sponsor_of(fixture.pool), fixture.sponsor);
}

#[test]
fn reproposing_overwrites_the_pending_proposal() {
    let fixture = SponsorFixture::new();
    let client = fixture.client();
    let first = Address::generate(&fixture.env);
    let second = Address::generate(&fixture.env);

    client.propose_sponsor(&fixture.pool, &first);
    client.propose_sponsor(&fixture.pool, &second);

    // The overwritten proposal's sponsor can no longer accept.
    let rejected = client
        .mock_auths(&[MockAuth {
            address: &first,
            invoke: &MockAuthInvoke {
                contract: &fixture.contract,
                fn_name: "accept_sponsor",
                args: (&fixture.pool,).into_val(&fixture.env),
                sub_invokes: &[],
            },
        }])
        .try_accept_sponsor(&fixture.pool);
    assert!(rejected.is_err());

    // The latest proposed sponsor can.
    fixture.env.mock_all_auths();
    client.accept_sponsor(&fixture.pool);
    assert_eq!(fixture.sponsor_of(fixture.pool), second);
}

#[test]
fn previous_sponsor_loses_all_rights_after_acceptance() {
    let fixture = SponsorFixture::new();
    let client = fixture.client();
    fixture.fund(100);
    let new_sponsor = Address::generate(&fixture.env);

    client.propose_sponsor(&fixture.pool, &new_sponsor);
    client.accept_sponsor(&fixture.pool);
    assert_eq!(fixture.sponsor_of(fixture.pool), new_sponsor);

    // The old sponsor can no longer withdraw the surplus.
    let withdraw = client
        .mock_auths(&[MockAuth {
            address: &fixture.sponsor,
            invoke: &MockAuthInvoke {
                contract: &fixture.contract,
                fn_name: "withdraw_unallocated_funds",
                args: (&fixture.pool, &fixture.token).into_val(&fixture.env),
                sub_invokes: &[],
            },
        }])
        .try_withdraw_unallocated_funds(&fixture.pool, &fixture.token);
    assert!(withdraw.is_err());

    // Nor update pool settings.
    let deadline = fixture.env.ledger().sequence() + 100;
    let set_deadline = client
        .mock_auths(&[MockAuth {
            address: &fixture.sponsor,
            invoke: &MockAuthInvoke {
                contract: &fixture.contract,
                fn_name: "set_pool_deadline",
                args: (&fixture.pool, &deadline).into_val(&fixture.env),
                sub_invokes: &[],
            },
        }])
        .try_set_pool_deadline(&fixture.pool, &deadline);
    assert!(set_deadline.is_err());

    // Nor propose a new sponsor.
    let repropose = client
        .mock_auths(&[MockAuth {
            address: &fixture.sponsor,
            invoke: &MockAuthInvoke {
                contract: &fixture.contract,
                fn_name: "propose_sponsor",
                args: (&fixture.pool, &new_sponsor).into_val(&fixture.env),
                sub_invokes: &[],
            },
        }])
        .try_propose_sponsor(&fixture.pool, &new_sponsor);
    assert!(repropose.is_err());
}

#[test]
fn current_sponsor_can_cancel_a_pending_proposal() {
    let fixture = SponsorFixture::new();
    let client = fixture.client();
    let proposed = Address::generate(&fixture.env);

    client.propose_sponsor(&fixture.pool, &proposed);
    client.cancel_sponsor_proposal(&fixture.pool);

    let cancelled: Vec<(Address, Vec<Val>, Val)> = soroban_sdk::vec![
        &fixture.env,
        (
            fixture.contract.clone(),
            soroban_sdk::vec![
                &fixture.env,
                SPONSOR_CANCELLED.into_val(&fixture.env),
                fixture.pool.into_val(&fixture.env),
            ],
            (fixture.sponsor.clone(), proposed.clone()).into_val(&fixture.env),
        ),
    ];
    assert_eq!(
        fixture
            .env
            .events()
            .all()
            .filter_by_contract(&fixture.contract),
        cancelled,
    );

    // With the proposal cleared there is nothing left to accept.
    assert_eq!(
        client.try_accept_sponsor(&fixture.pool),
        Err(Ok(ContractError::NoSponsorProposal.into())),
    );
    assert_eq!(fixture.sponsor_of(fixture.pool), fixture.sponsor);
}
