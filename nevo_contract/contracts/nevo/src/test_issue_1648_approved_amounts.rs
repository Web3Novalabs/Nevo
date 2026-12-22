#![cfg(test)]
//! Issue #1648 — `set_approved_amount` guards and the pool-wide cap.
//! Claim limits are covered in `test_issue_1455`.

use super::*;
use soroban_sdk::{testutils::Address as _, Address, BytesN, Env, String};

const COLLECTED: i128 = 1_000;

struct Fixture<'a> {
    client: ContractClient<'a>,
    admin: Address,
    school: Address,
    pool_id: u32,
}

impl Fixture<'_> {
    fn apply(&self, env: &Env) -> Address {
        let student = Address::generate(env);
        self.client
            .apply_to_pool(&self.pool_id, &student, &String::from_str(env, "app"));
        student
    }

    fn set_status(&self, student: &Address, status: ApplicationStatus) {
        self.client
            .set_application_status(&self.school, &self.pool_id, student, &status);
    }

    fn approved(&self, env: &Env) -> Address {
        let student = self.apply(env);
        self.set_status(&student, ApplicationStatus::Approved);
        student
    }

    fn approved_amount(&self, student: &Address) -> i128 {
        self.client
            .get_application(&self.pool_id, student)
            .unwrap()
            .approved_amount
    }

    /// Assert that setting `amount` for `student` fails with `error` and
    /// leaves the stored amount alone.
    fn assert_rejected(&self, student: &Address, amount: i128, error: ContractError) {
        let before = self.approved_amount(student);
        assert_eq!(
            self.client
                .try_set_approved_amount(&self.school, &self.pool_id, student, &amount),
            Err(Ok(error.into()))
        );
        assert_eq!(self.approved_amount(student), before);
    }
}

fn setup(env: &Env) -> Fixture<'_> {
    env.mock_all_auths();
    let client = ContractClient::new(env, &env.register(Contract, ()));
    let admin = Address::generate(env);
    client.set_admin(&admin);
    let school = Address::generate(env);
    client.register_school(&school, &BytesN::from_array(env, &[1u8; 32]));
    let pool_id = client.create_pool_for_school(
        &Address::generate(env),
        &String::from_str(env, "Capped Pool"),
        &String::from_str(env, "Description"),
        &(COLLECTED * 10),
        &school,
        &200_000u64,
    );
    client.donate(&pool_id, &Address::generate(env), &COLLECTED);

    Fixture {
        client,
        admin,
        school,
        pool_id,
    }
}

#[test]
fn test_approvals_cannot_exceed_collected_in_total() {
    let env = Env::default();
    let f = setup(&env);
    let first = f.approved(&env);
    let second = f.approved(&env);

    f.client
        .set_approved_amount(&f.school, &f.pool_id, &first, &600);
    f.assert_rejected(&second, 401, ContractError::Insolvency);
    f.assert_rejected(&second, i128::MAX, ContractError::AmountOverflow);

    // Exactly the remainder fits.
    f.client
        .set_approved_amount(&f.school, &f.pool_id, &second, &400);
    assert_eq!(f.approved_amount(&first), 600);
    assert_eq!(f.approved_amount(&second), 400);
}

#[test]
fn test_replacing_an_amount_does_not_count_it_twice() {
    let env = Env::default();
    let f = setup(&env);
    let first = f.approved(&env);
    let second = f.approved(&env);

    f.client
        .set_approved_amount(&f.school, &f.pool_id, &first, &600);
    f.client
        .set_approved_amount(&f.school, &f.pool_id, &first, &COLLECTED);
    f.assert_rejected(&second, 1, ContractError::Insolvency);

    f.client
        .set_approved_amount(&f.school, &f.pool_id, &first, &700);
    f.client
        .set_approved_amount(&f.school, &f.pool_id, &second, &300);
}

#[test]
fn test_revoking_returns_the_amount_to_the_pool() {
    let env = Env::default();
    let f = setup(&env);
    let revoked = f.approved(&env);
    let other = f.approved(&env);

    f.client
        .set_approved_amount(&f.school, &f.pool_id, &revoked, &COLLECTED);
    f.set_status(&revoked, ApplicationStatus::Revoked);
    assert_eq!(f.approved_amount(&revoked), 0);

    f.client
        .set_approved_amount(&f.school, &f.pool_id, &other, &COLLECTED);
}

#[test]
fn test_amount_must_be_positive_and_cover_claims() {
    let env = Env::default();
    let f = setup(&env);
    let student = f.approved(&env);
    f.assert_rejected(&student, 0, ContractError::InvalidAmount);
    f.assert_rejected(&student, -1, ContractError::InvalidAmount);

    f.client
        .set_approved_amount(&f.school, &f.pool_id, &student, &500);
    let mut application = f.client.get_application(&f.pool_id, &student).unwrap();
    application.amount_claimed = 200;
    env.as_contract(&f.client.address, || {
        let key = (
            Symbol::new(&env, CLAIMED_AMOUNT_PREFIX),
            f.pool_id,
            student.clone(),
        );
        env.storage().persistent().set(&key, &application);
    });

    f.assert_rejected(&student, 199, ContractError::InvalidAmount);
    f.client
        .set_approved_amount(&f.school, &f.pool_id, &student, &200);
}

#[test]
fn test_amount_requires_an_approved_application() {
    let env = Env::default();
    let f = setup(&env);

    let pending = f.apply(&env);
    f.assert_rejected(&pending, 100, ContractError::ApplicationNotApproved);

    let rejected = f.apply(&env);
    f.set_status(&rejected, ApplicationStatus::Rejected);
    f.assert_rejected(&rejected, 100, ContractError::ApplicationNotApproved);

    assert_eq!(
        f.client.try_set_approved_amount(
            &f.school,
            &f.pool_id,
            &Address::generate(&env),
            &100
        ),
        Err(Ok(ContractError::StudentHasNotApplied.into()))
    );
}

#[test]
fn test_only_the_linked_school_can_set_an_amount() {
    let env = Env::default();
    let f = setup(&env);
    let student = f.approved(&env);

    for caller in [&Address::generate(&env), &f.admin, &student] {
        assert_eq!(
            f.client
                .try_set_approved_amount(caller, &f.pool_id, &student, &100),
            Err(Ok(ContractError::OnlyLinkedSchoolCanApprove.into()))
        );
    }
}

#[test]
fn test_amount_cannot_be_set_on_cancelled_or_closed_pool() {
    let env = Env::default();
    let f = setup(&env);
    let student = f.approved(&env);

    f.client.set_pool_state(&f.pool_id, &PoolState::Cancelled);
    f.assert_rejected(&student, 100, ContractError::InvalidPoolState);

    f.client.set_pool_state(&f.pool_id, &PoolState::Disbursed);
    f.client.close_pool(&f.pool_id);
    f.assert_rejected(&student, 100, ContractError::PoolIsClosed);
}
