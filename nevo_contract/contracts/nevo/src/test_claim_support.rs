//! Shared setup for tests that need a student who can actually claim.

use super::*;
use soroban_sdk::{testutils::Address as _, token::StellarAssetClient};

/// A school-linked pool holding `donated` tokens.
pub struct ClaimPool {
    pub env: Env,
    pub client: ContractClient<'static>,
    pub admin: Address,
    pub school: Address,
    pub sponsor: Address,
    pub donor: Address,
    pub token: Address,
    pub pool_id: u32,
}

impl ClaimPool {
    pub fn new(donated: i128) -> Self {
        let env = Env::default();
        env.mock_all_auths();
        let client = ContractClient::new(&env, &env.register(Contract, ()));

        let admin = Address::generate(&env);
        client.set_admin(&admin);
        let school = Address::generate(&env);
        client.register_school(&school, &BytesN::from_array(&env, &[1; 32]));

        let sponsor = Address::generate(&env);
        let pool_id = client.create_pool_for_school(
            &sponsor,
            &String::from_str(&env, "Claim Pool"),
            &String::from_str(&env, "Description"),
            &1_000_000,
            &school,
            &100_000,
        );

        let token = env
            .register_stellar_asset_contract_v2(Address::generate(&env))
            .address();
        client.set_pool_token(&pool_id, &token);
        let donor = Address::generate(&env);
        StellarAssetClient::new(&env, &token).mint(&donor, &donated);
        client.donate_with_token(&pool_id, &donor, &token, &donated);

        Self {
            env,
            client,
            admin,
            school,
            sponsor,
            donor,
            token,
            pool_id,
        }
    }

    /// A student who has applied and may claim up to `amount`.
    pub fn approved_student(&self, amount: i128) -> Address {
        let student = Address::generate(&self.env);
        self.client.apply_to_pool(
            &self.pool_id,
            &student,
            &String::from_str(&self.env, "application"),
        );
        approve_for_amount(
            &self.env,
            &self.client,
            self.pool_id,
            &self.school,
            &student,
            amount,
        );
        student
    }

    pub fn balance(&self, account: &Address) -> i128 {
        token::Client::new(&self.env, &self.token).balance(account)
    }
}

/// Approve an applicant for `amount` and release all of it as one milestone.
///
/// TODO: call the contract once it can set an approved amount (#1648). Until
/// then nothing writes `approved_amount`, so it is stored directly.
pub fn approve_for_amount(
    env: &Env,
    client: &ContractClient<'_>,
    pool_id: u32,
    school: &Address,
    student: &Address,
    amount: i128,
) {
    client.set_application_status(school, &pool_id, student, &ApplicationStatus::Approved);

    let mut application = client.get_application(&pool_id, student).unwrap();
    application.approved_amount = amount;
    env.as_contract(&client.address, || {
        let key = (
            Symbol::new(env, CLAIMED_AMOUNT_PREFIX),
            pool_id,
            student.clone(),
        );
        env.storage().persistent().set(&key, &application);
    });

    client.setup_application_milestones(
        &pool_id,
        student,
        &soroban_sdk::vec![env, Milestone { amount }],
    );
    client.release_milestone(&pool_id, school, student, &0);
}
