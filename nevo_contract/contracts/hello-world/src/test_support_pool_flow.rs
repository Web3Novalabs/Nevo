#![cfg(test)]
//! Shared fixture for the pool lifecycle / milestone tests (#1810, #1811).

use super::*;
use soroban_sdk::{
    testutils::{Address as _, MockAuth, MockAuthInvoke},
    token::StellarAssetClient,
    Address, BytesN, Env, IntoVal, String,
};

pub const GOAL: i128 = 1_000;

pub struct Flow<'a> {
    pub env: Env,
    pub client: ContractClient<'a>,
    pub admin: Address,
    pub school: Address,
    pub sponsor: Address,
    pub token: Address,
    pub pool_id: u32,
}

/// Pool linked to a registered school (goal `2 * GOAL`, so it stays `Active`
/// and keeps accepting applications), funded with `GOAL` (tokens minted to the
/// contract so claims and refunds can transfer).
pub fn flow<'a>() -> Flow<'a> {
    let env = Env::default();
    env.mock_all_auths();
    let contract_id = env.register(Contract, ());
    let client = ContractClient::new(&env, &contract_id);

    let admin = Address::generate(&env);
    client.set_admin(&admin);
    let token_admin = Address::generate(&env);
    let token = env.register_stellar_asset_contract_v2(token_admin).address();
    client.set_crowdfunding_token(&admin, &token);

    let school = Address::generate(&env);
    client.register_school(&school, &BytesN::from_array(&env, &[9u8; 32]));
    let sponsor = Address::generate(&env);
    let pool_id = client.create_pool_for_school(
        &sponsor,
        &String::from_str(&env, "Lifecycle"),
        &String::from_str(&env, "Pool lifecycle tests"),
        &(GOAL * 2),
        &school,
        &200_000u64,
    );
    client.donate(&pool_id, &Address::generate(&env), &GOAL);
    StellarAssetClient::new(&env, &token).mint(&contract_id, &GOAL);

    Flow { env, client, admin, school, sponsor, token, pool_id }
}

impl<'a> Flow<'a> {
    /// Apply and approve a student, then record `approved_amount` directly in
    /// storage (the contract only sets it lazily on first claim).
    pub fn approved_student(&self, approved_amount: i128) -> Address {
        let student = Address::generate(&self.env);
        self.client.apply_to_pool(
            &self.pool_id,
            &student,
            &String::from_str(&self.env, "application"),
        );
        // `approve_application` authorizes the school twice (directly and via
        // `set_application_status`), which `mock_all_auths` rejects as a
        // duplicate, so mock both entries explicitly.
        let approved = true;
        let invoke = MockAuthInvoke {
            contract: &self.client.address,
            fn_name: "approve_application",
            args: (&self.pool_id, &self.school, &student, &approved).into_val(&self.env),
            sub_invokes: &[],
        };
        self.client
            .mock_auths(&[
                MockAuth { address: &self.school, invoke: &invoke },
                MockAuth { address: &self.school, invoke: &invoke },
            ])
            .approve_application(&self.pool_id, &self.school, &student, &approved);
        self.env.mock_all_auths();
        let contract_id = self.client.address.clone();
        self.env.as_contract(&contract_id, || {
            let key = (
                Symbol::new(&self.env, CLAIMED_AMOUNT_PREFIX),
                self.pool_id,
                student.clone(),
            );
            let mut app: Application = self.env.storage().persistent().get(&key).unwrap();
            app.approved_amount = approved_amount;
            self.env.storage().persistent().set(&key, &app);
        });
        student
    }

    /// Revoke an approved application (double-auth, like `approve_application`).
    pub fn revoke(&self, student: &Address) {
        let invoke = MockAuthInvoke {
            contract: &self.client.address,
            fn_name: "revoke_application",
            args: (&self.pool_id, &self.school, student).into_val(&self.env),
            sub_invokes: &[],
        };
        self.client
            .mock_auths(&[
                MockAuth { address: &self.school, invoke: &invoke },
                MockAuth { address: &self.school, invoke: &invoke },
            ])
            .revoke_application(&self.pool_id, &self.school, student);
        self.env.mock_all_auths();
    }

    pub fn milestones(&self, amounts: &[i128]) -> Vec<Milestone> {
        let mut v = Vec::new(&self.env);
        for a in amounts {
            v.push_back(Milestone { amount: *a });
        }
        v
    }
}
