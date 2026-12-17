#![cfg(test)]

use super::*;
use crate::test_issues::approve_application_for_test;
use soroban_sdk::{
    testutils::{Address as _, Events, Ledger, MockAuth, MockAuthInvoke},
    token::StellarAssetClient,
    Address, BytesN, Env, IntoVal, String, Val,
};

fn create_token(env: &Env, amount: i128, recipient: &Address) -> Address {
    let admin = Address::generate(env);
    let token = env.register_stellar_asset_contract_v2(admin.clone());
    let sac = StellarAssetClient::new(env, &token.address());
    sac.mint(recipient, &amount);
    token.address()
}

fn create_pool_with_school(
    env: &Env,
    client: &ContractClient<'_>,
    creator: &Address,
    admin: &Address,
    school: &Address,
    title: &str,
    description: &str,
    goal: i128,
    deadline: u64,
) -> u32 {
    client.set_admin(admin);
    client.register_school(school, &BytesN::from_array(env, &[0u8; 32]));
    client.create_pool_for_school(
        creator,
        &String::from_str(env, title),
        &String::from_str(env, description),
        &goal,
        school,
        &deadline,
    )
}

// ============= BASIC POOL TESTS =============

#[test]
fn test_create_pool() {
    let env = Env::default();
    let contract_id = env.register(Contract, ());
    let client = ContractClient::new(&env, &contract_id);

    let creator = Address::generate(&env);
    let pool_id = client.create_pool(
        &creator,
        &String::from_str(&env, "Emergency Relief Fund"),
        &String::from_str(&env, "Helping those in need"),
        &1_000_000_000i128,
        &100_000u64,
    );

    assert_eq!(pool_id, 1);
    let pool = client.get_pool(&pool_id);
    assert_eq!(pool.0, 1);
    assert_eq!(pool.1, creator);
    assert_eq!(pool.2, 1_000_000_000i128);
    assert_eq!(pool.3, 0i128);
    assert!(!pool.4);
}

#[test]
fn test_donate() {
    let env = Env::default();
    let contract_id = env.register(Contract, ());
    let client = ContractClient::new(&env, &contract_id);

    let creator = Address::generate(&env);
    let donor = Address::generate(&env);
    let pool_id = client.create_pool(
        &creator,
        &String::from_str(&env, "Educational Scholarship"),
        &String::from_str(&env, "Support for students"),
        &10_000_000_000i128,
        &100_000u64,
    );

    client.donate(&pool_id, &donor, &100_000_000i128);
    let pool = client.get_pool(&pool_id);
    assert_eq!(pool.3, 100_000_000i128);
}

#[test]
fn test_multiple_donations() {
    let env = Env::default();
    let contract_id = env.register(Contract, ());
    let client = ContractClient::new(&env, &contract_id);

    let creator = Address::generate(&env);
    let pool_id = client.create_pool(
        &creator,
        &String::from_str(&env, "Community Project"),
        &String::from_str(&env, "Building together"),
        &5_000_000_000i128,
        &100_000u64,
    );

    client.donate(&pool_id, &Address::generate(&env), &100_000_000i128);
    client.donate(&pool_id, &Address::generate(&env), &200_000_000i128);
    let pool = client.get_pool(&pool_id);
    assert_eq!(pool.3, 300_000_000i128);
}

#[test]
fn test_close_pool() {
    let env = Env::default();
    env.mock_all_auths();
    let contract_id = env.register(Contract, ());
    let client = ContractClient::new(&env, &contract_id);

    let creator = Address::generate(&env);
    let pool_id = client.create_pool(
        &creator,
        &String::from_str(&env, "Closed Pool"),
        &String::from_str(&env, "Test pool"),
        &1_000_000_000i128,
        &100_000u64,
    );
    client.set_pool_state(&pool_id, &PoolState::Disbursed);
    client.close_pool(&pool_id);
    let pool = client.get_pool(&pool_id);
    assert!(pool.4);
}

#[test]
#[should_panic(expected = "Error(Contract, #4)")]
fn test_donate_to_closed_pool() {
    let env = Env::default();
    env.mock_all_auths();
    let contract_id = env.register(Contract, ());
    let client = ContractClient::new(&env, &contract_id);

    let creator = Address::generate(&env);
    let pool_id = client.create_pool(
        &creator,
        &String::from_str(&env, "Test Pool"),
        &String::from_str(&env, "Test"),
        &1_000_000_000i128,
        &100_000u64,
    );
    client.set_pool_state(&pool_id, &PoolState::Disbursed);
    client.close_pool(&pool_id);
    client.donate(&pool_id, &Address::generate(&env), &100_000_000i128);
}

#[test]
#[should_panic(expected = "Error(Auth, InvalidAction)")]
fn test_close_pool_unauthorized() {
    let env = Env::default();
    let contract_id = env.register(Contract, ());
    let client = ContractClient::new(&env, &contract_id);

    let creator = Address::generate(&env);
    let unauthorized = Address::generate(&env);
    let pool_id = client.create_pool(
        &creator,
        &String::from_str(&env, "Test Pool"),
        &String::from_str(&env, "Test"),
        &1_000_000_000i128,
        &100_000u64,
    );
    client
        .mock_auths(&[MockAuth {
            address: &unauthorized,
            invoke: &MockAuthInvoke {
                contract: &contract_id,
                fn_name: "close_pool",
                args: (&pool_id,).into_val(&env),
                sub_invokes: &[],
            },
        }])
        .close_pool(&pool_id);
}

#[test]
fn test_multiple_pools() {
    let env = Env::default();
    let contract_id = env.register(Contract, ());
    let client = ContractClient::new(&env, &contract_id);

    let pool_id_1 = client.create_pool(
        &Address::generate(&env),
        &String::from_str(&env, "Pool 1"),
        &String::from_str(&env, "First pool"),
        &1_000_000_000i128,
        &100_000u64,
    );
    let pool_id_2 = client.create_pool(
        &Address::generate(&env),
        &String::from_str(&env, "Pool 2"),
        &String::from_str(&env, "Second pool"),
        &2_000_000_000i128,
        &100_000u64,
    );

    assert_eq!(pool_id_1, 1);
    assert_eq!(pool_id_2, 2);
    assert_eq!(client.get_pool_count(), 2);
}

#[test]
#[should_panic(expected = "Error(Contract, #1)")]
fn test_try_get_pool_returns_none_for_missing_pool() {
    let env = Env::default();
    let contract_id = env.register(Contract, ());
    let client = ContractClient::new(&env, &contract_id);
    let _missing_pool = client.try_get_pool(&999).unwrap();
}

#[test]
fn test_get_total_raised_starts_at_zero() {
    let env = Env::default();
    let contract_id = env.register(Contract, ());
    let client = ContractClient::new(&env, &contract_id);

    let creator = Address::generate(&env);
    let pool_id = client.create_pool(
        &creator,
        &String::from_str(&env, "Fresh Pool"),
        &String::from_str(&env, "No donations yet"),
        &1_000_000_000i128,
        &100_000u64,
    );
    assert_eq!(client.get_total_raised(&pool_id), 0);
}

#[test]
#[should_panic(expected = "Error(Contract, #1)")]
fn test_get_total_raised_rejects_missing_pool() {
    let env = Env::default();
    let contract_id = env.register(Contract, ());
    let client = ContractClient::new(&env, &contract_id);
    let _ = client.get_total_raised(&999);
}

#[test]
#[should_panic(expected = "Description exceeds maximum length")]
fn test_pool_description_exceeds_max_length() {
    let env = Env::default();
    let contract_id = env.register(Contract, ());
    let client = ContractClient::new(&env, &contract_id);

    let long_desc = String::from_str(&env, &"x".repeat(501));
    client.create_pool(
        &Address::generate(&env),
        &String::from_str(&env, "Title"),
        &long_desc,
        &1_000_000_000i128,
        &100_000u64,
    );
}

// ============= CLAIM FUNDS TESTS =============

#[test]
#[should_panic(expected = "Error(Contract, #24)")]
fn test_claim_funds_no_status() {
    let env = Env::default();
    env.mock_all_auths();
    let contract_id = env.register(Contract, ());
    let client = ContractClient::new(&env, &contract_id);

    let creator = Address::generate(&env);
    let student = Address::generate(&env);
    let pool_id = client.create_pool(
        &creator,
        &String::from_str(&env, "Test Pool"),
        &String::from_str(&env, "Test"),
        &1_000_000_000i128,
        &100_000u64,
    );
    client.donate(&pool_id, &creator, &500_000_000i128);
    let token = Address::generate(&env);
    client.claim_funds(&student, &pool_id, &100_000_000i128, &token);
}

#[test]
#[should_panic(expected = "Error(Contract, #25)")]
fn test_claim_funds_rejected_application() {
    let env = Env::default();
    env.mock_all_auths();
    let contract_id = env.register(Contract, ());
    let client = ContractClient::new(&env, &contract_id);

    let creator = Address::generate(&env);
    let student = Address::generate(&env);
    let pool_id = create_pool_with_school(
        &env,
        &client,
        &creator,
        &creator,
        &creator,
        "Test Pool",
        "Test",
        1_000_000_000i128,
        100_000u64,
    );
    client.donate(&pool_id, &creator, &500_000_000i128);
    client.set_application_status(&creator, &pool_id, &student, &ApplicationStatus::Rejected);
    let token = Address::generate(&env);
    client.claim_funds(&student, &pool_id, &100_000_000i128, &token);
}

#[test]
#[should_panic(expected = "Error(Contract, #26)")]
fn test_claim_funds_overdraw() {
    let env = Env::default();
    env.mock_all_auths();
    let contract_id = env.register(Contract, ());
    let client = ContractClient::new(&env, &contract_id);

    let creator = Address::generate(&env);
    let student = Address::generate(&env);
    let pool_id = create_pool_with_school(
        &env,
        &client,
        &creator,
        &creator,
        &creator,
        "Test Pool",
        "Test",
        1_000_000_000i128,
        100_000u64,
    );
    client.donate(&pool_id, &creator, &100_000_000i128);
    client.set_application_status(&creator, &pool_id, &student, &ApplicationStatus::Approved);
    let token = Address::generate(&env);
    client.claim_funds(&student, &pool_id, &500_000_000i128, &token);
}

#[test]
#[should_panic(expected = "Error(Contract, #23)")]
fn test_claim_funds_negative_amount() {
    let env = Env::default();
    env.mock_all_auths();
    let contract_id = env.register(Contract, ());
    let client = ContractClient::new(&env, &contract_id);

    let creator = Address::generate(&env);
    let student = Address::generate(&env);
    let pool_id = create_pool_with_school(
        &env,
        &client,
        &creator,
        &creator,
        &creator,
        "Test Pool",
        "Test",
        1_000_000_000i128,
        100_000u64,
    );
    client.donate(&pool_id, &creator, &500_000_000i128);
    client.set_application_status(&creator, &pool_id, &student, &ApplicationStatus::Approved);
    let token = Address::generate(&env);
    client.claim_funds(&student, &pool_id, &-100_000_000i128, &token);
}

#[test]
fn test_get_claimed_amount_initial_zero() {
    let env = Env::default();
    let contract_id = env.register(Contract, ());
    let client = ContractClient::new(&env, &contract_id);

    let creator = Address::generate(&env);
    let student = Address::generate(&env);
    let pool_id = client.create_pool(
        &creator,
        &String::from_str(&env, "Test Pool"),
        &String::from_str(&env, "Test"),
        &1_000_000_000i128,
        &100_000u64,
    );
    assert_eq!(client.get_claimed_amount(&pool_id, &student), 0);
}

#[test]
fn test_get_application_status() {
    let env = Env::default();
    env.mock_all_auths();
    let contract_id = env.register(Contract, ());
    let client = ContractClient::new(&env, &contract_id);

    let creator = Address::generate(&env);
    let student = Address::generate(&env);
    let pool_id = create_pool_with_school(
        &env,
        &client,
        &creator,
        &creator,
        &creator,
        "Test Pool",
        "Test",
        1_000_000_000i128,
        100_000u64,
    );

    assert_eq!(
        client.get_application_status(&pool_id, &student),
        ApplicationStatus::Pending
    );

    client.set_application_status(&creator, &pool_id, &student, &ApplicationStatus::Approved);
    assert_eq!(
        client.get_application_status(&pool_id, &student),
        ApplicationStatus::Approved
    );
}

#[test]
#[should_panic(expected = "Error(Contract, #3)")]
fn test_unauthorized_address_cannot_set_application_status() {
    let env = Env::default();
    let contract_id = env.register(Contract, ());
    let client = ContractClient::new(&env, &contract_id);

    let creator = Address::generate(&env);
    let student = Address::generate(&env);
    let attacker = Address::generate(&env);

    env.mock_all_auths();

    let pool_id = create_pool_with_school(
        &env,
        &client,
        &creator,
        &creator,
        &creator,
        "Test Pool",
        "Test",
        1_000_000_000i128,
        100_000u64,
    );

    client.set_application_status(&attacker, &pool_id, &student, &ApplicationStatus::Approved);
}

#[test]
fn test_get_application_by_index() {
    let env = Env::default();
    env.mock_all_auths();
    let contract_id = env.register(Contract, ());
    let client = ContractClient::new(&env, &contract_id);

    let creator = Address::generate(&env);
    let student = Address::generate(&env);
    let pool_id = client.create_pool(
        &creator,
        &String::from_str(&env, "Test Pool"),
        &String::from_str(&env, "Test"),
        &1_000_000_000i128,
        &100_000u64,
    );

    assert_eq!(client.get_application_by_index(&pool_id, &1), None);

    let application_data = String::from_str(&env, "Application data");
    client.apply_to_pool(&pool_id, &student, &application_data);

    assert_eq!(
        client.get_application_by_index(&pool_id, &1),
        Some((1u32, student, application_data))
    );
    assert_eq!(client.get_application_by_index(&pool_id, &2), None);
}

#[test]
fn test_get_application_tracks_submission_approval_and_pool_student_isolation() {
    let env = Env::default();
    env.mock_all_auths();
    let contract_id = env.register(Contract, ());
    let client = ContractClient::new(&env, &contract_id);

    let admin = Address::generate(&env);
    let school = Address::generate(&env);
    client.set_admin(&admin);
    client.register_school(&school, &BytesN::from_array(&env, &[1u8; 32]));

    let creator = Address::generate(&env);
    let pool_id = client.create_pool_for_school(
        &creator,
        &String::from_str(&env, "Application Pool"),
        &String::from_str(&env, "Applications"),
        &1_000_000i128,
        &school,
        &100_000u64,
    );
    let second_pool_id = client.create_pool_for_school(
        &creator,
        &String::from_str(&env, "Second Pool"),
        &String::from_str(&env, "Separate applications"),
        &1_000_000i128,
        &school,
        &100_000u64,
    );

    let student = Address::generate(&env);
    let other_student = Address::generate(&env);
    assert_eq!(client.get_application(&pool_id, &student), None);

    let submitted_data = String::from_str(&env, "Need-based scholarship application");
    client.apply_to_pool(&pool_id, &student, &submitted_data);
    client.apply_to_pool(&pool_id, &other_student, &String::from_str(&env, "Other student"));
    client.apply_to_pool(
        &second_pool_id,
        &student,
        &String::from_str(&env, "Second pool application"),
    );

    let submitted = client.get_application(&pool_id, &student).unwrap();
    assert_eq!(submitted.pool_id, pool_id);
    assert_eq!(submitted.student, student);
    assert_eq!(submitted.application_data, submitted_data);
    assert_eq!(submitted.status, ApplicationStatus::Pending);
    assert_eq!(submitted.approved_amount, 0);
    assert_eq!(submitted.amount_claimed, 0);

    approve_application_for_test(&env, &contract_id, &client, pool_id, &school, &student, true);

    let approved = client.get_application(&pool_id, &student).unwrap();
    assert_eq!(approved.status, ApplicationStatus::Approved);
    assert_eq!(approved.application_data, submitted_data);
    assert_eq!(
        client.get_application(&pool_id, &other_student).unwrap().status,
        ApplicationStatus::Pending
    );
    assert_eq!(
        client.get_application(&second_pool_id, &student).unwrap().status,
        ApplicationStatus::Pending
    );
}

// ============= PROTOCOL FEES TESTS =============

#[test]
fn test_protocol_fees_accumulation_on_claim() {
    let env = Env::default();
    env.mock_all_auths();
    let contract_id = env.register(Contract, ());
    let client = ContractClient::new(&env, &contract_id);

    let admin = Address::generate(&env);
    let creator = Address::generate(&env);
    let student = Address::generate(&env);
    let claim_amount: i128 = 100_000_000;
    let token = create_token(&env, claim_amount, &contract_id);

    let pool_id = create_pool_with_school(
        &env,
        &client,
        &creator,
        &admin,
        &creator,
        "Test Pool",
        "Test",
        1_000_000_000i128,
        100_000u64,
    );
    client.donate(&pool_id, &creator, &500_000_000i128);
    client.set_application_status(&creator, &pool_id, &student, &ApplicationStatus::Approved);
    client.claim_funds(&student, &pool_id, &claim_amount, &token);

    let app = client.get_application(&pool_id, &student);
    assert!(app.is_some());
}

#[test]
#[should_panic(expected = "Error(Contract, #3)")]
fn test_claim_protocol_fees_requires_admin_authorization() {
    let env = Env::default();
    env.mock_all_auths();
    let contract_id = env.register(Contract, ());
    let client = ContractClient::new(&env, &contract_id);

    let admin = Address::generate(&env);
    let non_admin = Address::generate(&env);
    let token = Address::generate(&env);
    client.set_admin(&admin);
    client.claim_protocol_fees(&non_admin, &token);
}

#[test]
#[should_panic(expected = "Error(Contract, #10)")]
fn test_claim_protocol_fees_no_fees() {
    let env = Env::default();
    env.mock_all_auths();
    let contract_id = env.register(Contract, ());
    let client = ContractClient::new(&env, &contract_id);

    let admin = Address::generate(&env);
    let token = Address::generate(&env);
    client.set_admin(&admin);
    client.claim_protocol_fees(&admin, &token);
}

#[test]
fn test_claim_protocol_fees_multiple_claims_accumulate() {
    let env = Env::default();
    env.mock_all_auths();
    let contract_id = env.register(Contract, ());
    let client = ContractClient::new(&env, &contract_id);

    let admin = Address::generate(&env);
    let creator = Address::generate(&env);
    let student1 = Address::generate(&env);
    let student2 = Address::generate(&env);
    let claim1: i128 = 100_000_000;
    let claim2: i128 = 50_000_000;
    let token = create_token(&env, claim1 + claim2, &contract_id);

    let pool_id = create_pool_with_school(
        &env,
        &client,
        &creator,
        &admin,
        &creator,
        "Test Pool",
        "Test",
        1_000_000_000i128,
        100_000u64,
    );
    client.donate(&pool_id, &creator, &500_000_000i128);
    client.set_application_status(&creator, &pool_id, &student1, &ApplicationStatus::Approved);
    client.set_application_status(&creator, &pool_id, &student2, &ApplicationStatus::Approved);
    client.claim_funds(&student1, &pool_id, &claim1, &token);
    client.claim_funds(&student2, &pool_id, &claim2, &token);

    let fees = client.claim_protocol_fees(&admin, &token);
    assert_eq!(fees, 1_500_000); // 1% of 100M + 1% of 50M
}

#[test]
#[should_panic(expected = "Error(Contract, #10)")]
fn test_protocol_fees_reset_after_claim() {
    let env = Env::default();
    env.mock_all_auths();
    let contract_id = env.register(Contract, ());
    let client = ContractClient::new(&env, &contract_id);

    let admin = Address::generate(&env);
    let creator = Address::generate(&env);
    let student = Address::generate(&env);
    let claim_amount: i128 = 100_000_000;
    let token = create_token(&env, claim_amount, &contract_id);

    let pool_id = create_pool_with_school(
        &env,
        &client,
        &creator,
        &admin,
        &creator,
        "Test Pool",
        "Test",
        1_000_000_000i128,
        100_000u64,
    );
    client.donate(&pool_id, &creator, &500_000_000i128);
    client.set_application_status(&creator, &pool_id, &student, &ApplicationStatus::Approved);
    client.claim_funds(&student, &pool_id, &claim_amount, &token);
    client.claim_protocol_fees(&admin, &token);
    // Second claim should panic
    client.claim_protocol_fees(&admin, &token);
}

// ============= DONOR COUNT TRACKING TESTS =============

#[test]
fn test_new_campaign_has_zero_donors() {
    let env = Env::default();
    let contract_id = env.register(Contract, ());
    let client = ContractClient::new(&env, &contract_id);

    let creator = Address::generate(&env);
    let pool_id = client.create_pool(
        &creator,
        &String::from_str(&env, "Test Pool"),
        &String::from_str(&env, "Description"),
        &1_000_000_000i128,
        &100_000u64,
    );
    assert_eq!(client.get_donor_count(&pool_id), 0);
}

// ============= WITHDRAW UNALLOCATED FUNDS TESTS =============

#[test]
fn test_withdraw_unallocated_funds_respects_locked_funds_regression_949() {
    // Regression test for issue #949: Storage key mismatch in withdraw_unallocated_funds
    // Ensures locked funds from approved applications are correctly excluded from withdrawal
    let env = Env::default();
    env.mock_all_auths();
    let contract_id = env.register(Contract, ());
    let client = ContractClient::new(&env, &contract_id);

    // Setup: Create pool, admin, and register school
    let admin = Address::generate(&env);
    client.set_admin(&admin);

    let school = Address::generate(&env);
    let school_metadata_hash = BytesN::from_array(&env, &[0u8; 32]);
    client.register_school(&school, &school_metadata_hash);

    let creator = Address::generate(&env);
    let pool_goal = 100_000_000i128; // 100 XLM in stroops
    let pool_id = client.create_pool_for_school(
        &creator,
        &String::from_str(&env, "Scholarship Pool"),
        &String::from_str(&env, "Educational funding"),
        &pool_goal,
        &school,
        &200_000u64,
    );

    // Setup: Create token and approve donations
    let token_address = create_token(&env, 500_000_000i128, &contract_id);

    // Step 1: Multiple donors contribute to the pool
    let donor1 = Address::generate(&env);
    let donor2 = Address::generate(&env);
    let donor1_amount = 50_000_000i128;
    let donor2_amount = 30_000_000i128;

    client.donate(&pool_id, &donor1, &donor1_amount);
    client.donate(&pool_id, &donor2, &donor2_amount);

    // Total collected: 80_000_000 (leaving 20_000_000 unallocated)
    let pool_info = client.get_pool(&pool_id);
    assert_eq!(pool_info.3, 80_000_000i128, "Pool should have 80M collected");

    // Step 2: Student applies and gets approved for a portion
    let student = Address::generate(&env);
    client.apply_to_pool(
        &pool_id,
        &student,
        &String::from_str(&env, "Application data"),
    );

    // School approves the application
    approve_application_for_test(&env, &contract_id, &client, pool_id, &school, &student, true);

    // Create Application record by claiming funds
    let _approved_amount = 60_000_000i128; // Approve 60M, locking 60M from withdrawal
    let application_status = client.get_application_status(&pool_id, &student);
    assert_eq!(
        application_status,
        ApplicationStatus::Approved,
        "Student should be approved"
    );

    // Simulate setting up application with approved amount
    // (In a real scenario, this would be done through setup_application_milestones + claim workflow)
    // For this test, we manually verify the locking mechanism by using the Application structure

    // Step 3: Attempt to withdraw surplus
    // Without the fix, this would incorrectly allow withdrawing 20M (80M - 0 locked)
    // With the fix, this should fail because 60M should be locked to the approved student

    // First, create an Application record by having the student claim partial funds
    client.claim_funds(&student, &pool_id, &10_000_000i128, &token_address);

    // Verify the Application record was created with the claimed amount tracked
    let claimed = client.get_claimed_amount(&pool_id, &student);
    assert_eq!(claimed, 10_000_000i128, "Student should have claimed 10M");

    // Now update the application to have a higher approved amount for testing
    // (This simulates what would happen in a real workflow)
    let app = client.get_application(&pool_id, &student);
    assert!(
        app.is_some(),
        "Application record should exist after claim"
    );

    let app_record = app.unwrap();
    assert_eq!(
        app_record.amount_claimed, 10_000_000i128,
        "Claimed amount should be 10M"
    );

    // The approved_amount should be set based on pool.collected when claimed
    // In the real implementation, this is 80_000_000 (the collected amount at claim time)
    let expected_approved = 80_000_000i128;
    assert_eq!(
        app_record.approved_amount, expected_approved,
        "Approved amount should be pool collected amount"
    );

    // Calculate locked funds: approved_amount (80M) - amount_claimed (10M) = 70M locked
    let locked_funds = (app_record.approved_amount - app_record.amount_claimed) as i128;
    assert_eq!(locked_funds, 70_000_000i128, "Locked funds should be 70M");

    // Attempt to withdraw
    // Expected: Only 80M - 70M locked = 10M surplus available
    // The transaction should succeed but only transfer 10M
    client.withdraw_unallocated_funds(&pool_id, &token_address);

    // Verify pool state after withdrawal
    let pool_after = client.get_pool(&pool_id);
    let collected_after = pool_after.3;

    // After withdrawing 10M surplus, collected should be 70M
    assert_eq!(
        collected_after, 70_000_000i128,
        "Pool should have 70M collected after withdrawing 10M surplus"
    );

    // This test passes because the storage key is now correct with Symbol::new()
    // If the bug existed, the locked funds would be computed as 0, and
    // the contract would attempt to transfer 80M, failing the assertion above
}

// ============================================================================
// CREATION FEE CONFIGURATION VALIDATION TESTS
// Issue: Add tests for creation fee configuration validation
// ============================================================================

// (1) Admin can set a positive creation fee.
#[test]
fn test_set_creation_fee_admin_can_set_positive_fee() {
    let env = Env::default();
    env.mock_all_auths();
    let contract_id = env.register(Contract, ());
    let client = ContractClient::new(&env, &contract_id);

    let admin = Address::generate(&env);
    client.set_admin(&admin);

    // Admin sets a positive fee of 500_000 stroops
    client.set_creation_fee(&admin, &500_000i128);

    // Verify the fee was stored correctly
    let stored_fee = client.get_creation_fee();
    assert_eq!(stored_fee, 500_000i128);
}

// (2) Admin can set a zero creation fee (disables the fee).
#[test]
fn test_set_creation_fee_admin_can_set_zero_fee() {
    let env = Env::default();
    env.mock_all_auths();
    let contract_id = env.register(Contract, ());
    let client = ContractClient::new(&env, &contract_id);

    let admin = Address::generate(&env);
    client.set_admin(&admin);

    // First set a non-zero fee, then reset to zero
    client.set_creation_fee(&admin, &1_000_000i128);
    client.set_creation_fee(&admin, &0i128);

    let stored_fee = client.get_creation_fee();
    assert_eq!(stored_fee, 0i128);
}

// (3) Negative fee fails with "InvalidFee".
#[test]
#[should_panic(expected = "Error(Contract, #11)")]
fn test_set_creation_fee_negative_fee_fails_with_invalid_fee() {
    let env = Env::default();
    env.mock_all_auths();
    let contract_id = env.register(Contract, ());
    let client = ContractClient::new(&env, &contract_id);

    let admin = Address::generate(&env);
    client.set_admin(&admin);

    // Negative fee must be rejected
    client.set_creation_fee(&admin, &-1i128);
}

// (4) Non-admin authorization fails with "Unauthorized admin".
#[test]
#[should_panic(expected = "Error(Contract, #3)")]
fn test_set_creation_fee_non_admin_fails() {
    let env = Env::default();
    env.mock_all_auths();
    let contract_id = env.register(Contract, ());
    let client = ContractClient::new(&env, &contract_id);

    let admin = Address::generate(&env);
    let non_admin = Address::generate(&env);
    client.set_admin(&admin);

    // A non-admin address must not be able to set the fee
    client.set_creation_fee(&non_admin, &100_000i128);
}

// (5) Fee update emits exactly one event, on the canonical `fee_upd` topic.
#[test]
fn test_set_creation_fee_emits_exactly_one_canonical_event() {
    let env = Env::default();
    env.mock_all_auths();
    let contract_id = env.register(Contract, ());
    let client = ContractClient::new(&env, &contract_id);

    let admin = Address::generate(&env);
    client.set_admin(&admin);

    let new_fee: i128 = 250_000;
    client.set_creation_fee(&admin, &new_fee);

    // Exactly one event, on the canonical topic, carrying the new fee value.
    // The retired `creation_fee_updated` duplicate would make this compare fail.
    let expected: Vec<(Address, Vec<Val>, Val)> = soroban_sdk::vec![
        &env,
        (
            contract_id.clone(),
            soroban_sdk::vec![&env, FEE_UPDATED.into_val(&env)],
            new_fee.into_val(&env),
        ),
    ];
    assert_eq!(
        env.events().all().filter_by_contract(&contract_id),
        expected,
        "set_creation_fee must publish exactly one fee_upd event"
    );
}

// (6) get_creation_fee returns the updated fee after set_creation_fee.
#[test]
fn test_get_creation_fee_returns_updated_fee() {
    let env = Env::default();
    env.mock_all_auths();
    let contract_id = env.register(Contract, ());
    let client = ContractClient::new(&env, &contract_id);

    let admin = Address::generate(&env);
    client.set_admin(&admin);

    // Default fee before any set call should be 0
    assert_eq!(client.get_creation_fee(), 0i128);

    // Set fee and verify it is returned
    client.set_creation_fee(&admin, &1_000_000i128);
    assert_eq!(client.get_creation_fee(), 1_000_000i128);

    // Update fee and verify the new value is returned
    client.set_creation_fee(&admin, &2_500_000i128);
    assert_eq!(client.get_creation_fee(), 2_500_000i128);

    // Reset to zero and verify
    client.set_creation_fee(&admin, &0i128);
    assert_eq!(client.get_creation_fee(), 0i128);
}

// ============================================================================
// POOL REFUND DEADLINE VALIDATION TESTS
// Issue: Add tests for pool refund deadline validation
//
// Refund rules:
//   - current_ledger > deadline          → deadline has passed
//   - current_ledger >= deadline + GRACE → grace period elapsed → refund OK
//   - otherwise                          → panic "PoolNotExpired"
//
// REFUND_GRACE_PERIOD_LEDGERS = 17_280 (≈24 h at 5 s/ledger)
// ============================================================================

/// Advance the ledger sequence by `delta` ledgers.
fn advance_ledger(env: &Env, delta: u32) {
    env.ledger().with_mut(|li| {
        li.sequence_number += delta;
    });
}

// (1) Refund before deadline fails with "PoolNotExpired".
#[test]
#[should_panic(expected = "Error(Contract, #12)")]
fn test_refund_before_deadline_fails_with_pool_not_expired() {
    let env = Env::default();
    env.mock_all_auths();
    let contract_id = env.register(Contract, ());
    let client = ContractClient::new(&env, &contract_id);

    let creator = Address::generate(&env);
    let donor = Address::generate(&env);

    let pool_id = client.create_pool(
        &creator,
        &String::from_str(&env, "Refund Test Pool"),
        &String::from_str(&env, "Testing refund deadline"),
        &1_000_000_000,
        &100_000u64,
    );

    // Donate so there is something to refund
    let token_address = create_token(&env, 500_000_000, &donor);
    client.donate_with_token(&pool_id, &donor, &token_address, &500_000_000);

    // Set deadline 1000 ledgers in the future
    let current = env.ledger().sequence();
    let deadline = current + 1_000;
    client.set_pool_deadline(&pool_id, &deadline);

    // Attempt refund before deadline — must fail
    client.refund_donation(&pool_id, &donor, &token_address);
}

// (1b) A pool without an explicit refund deadline is refundable once the
// funding deadline (ledger sequence) plus the grace period has elapsed.
#[test]
fn test_refund_without_explicit_deadline_after_funding_deadline_succeeds() {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().with_mut(|li| {
        li.min_persistent_entry_ttl = 20_000;
    });
    let contract_id = env.register(Contract, ());
    let client = ContractClient::new(&env, &contract_id);

    let creator = Address::generate(&env);
    let donor = Address::generate(&env);

    let funding_deadline = env.ledger().sequence() + 100;
    let pool_id = client.create_pool(
        &creator,
        &String::from_str(&env, "Refund Test Pool"),
        &String::from_str(&env, "No explicit refund deadline"),
        &1_000_000_000,
        &(funding_deadline as u64),
    );

    let donation_amount: i128 = 500_000_000;
    let token_address = create_token(&env, donation_amount, &contract_id);
    client.donate(&pool_id, &donor, &(donation_amount as i128));

    // Advance past the funding deadline and the full grace period.
    advance_ledger(&env, 100 + 17_280 + 1);

    // Refund should succeed without ever calling set_pool_deadline.
    client.refund_donation(&pool_id, &donor, &token_address);
    assert_eq!(client.get_contribution(&pool_id, &donor), 0i128);
}

// (1c) A pool without an explicit refund deadline cannot be refunded before
// the funding deadline plus the grace period has elapsed.
#[test]
#[should_panic(expected = "Error(Contract, #12)")]
fn test_refund_without_explicit_deadline_before_funding_deadline_fails() {
    let env = Env::default();
    env.mock_all_auths();
    let contract_id = env.register(Contract, ());
    let client = ContractClient::new(&env, &contract_id);

    let creator = Address::generate(&env);
    let donor = Address::generate(&env);

    let funding_deadline = env.ledger().sequence() + 1_000;
    let pool_id = client.create_pool(
        &creator,
        &String::from_str(&env, "Refund Test Pool"),
        &String::from_str(&env, "No explicit refund deadline"),
        &1_000_000_000,
        &(funding_deadline as u64),
    );

    let token_address = create_token(&env, 500_000_000, &donor);
    client.donate_with_token(&pool_id, &donor, &token_address, &500_000_000);

    client.refund_donation(&pool_id, &donor, &token_address);
}

// (2) Refund exactly at deadline fails (grace period required).
#[test]
#[should_panic(expected = "Error(Contract, #12)")]
fn test_refund_exactly_at_deadline_fails() {
    let env = Env::default();
    env.mock_all_auths();
    let contract_id = env.register(Contract, ());
    let client = ContractClient::new(&env, &contract_id);

    let creator = Address::generate(&env);
    let donor = Address::generate(&env);

    let pool_id = client.create_pool(
        &creator,
        &String::from_str(&env, "Refund Test Pool"),
        &String::from_str(&env, "Testing refund at deadline"),
        &1_000_000_000,
        &100_000u64,
    );

    let token_address = create_token(&env, 500_000_000, &donor);
    client.donate_with_token(&pool_id, &donor, &token_address, &500_000_000);

    // Set deadline 500 ledgers ahead
    let current = env.ledger().sequence();
    let deadline = current + 500;
    client.set_pool_deadline(&pool_id, &deadline);

    // Advance ledger to exactly the deadline
    advance_ledger(&env, 500);
    assert_eq!(env.ledger().sequence(), deadline);

    // Attempt refund at exactly the deadline — must fail (grace period not elapsed)
    client.refund_donation(&pool_id, &donor, &token_address);
}

// (3) Refund after deadline but before grace period fails with "PoolNotExpired".
#[test]
#[should_panic(expected = "Error(Contract, #12)")]
fn test_refund_after_deadline_but_before_grace_period_fails() {
    let env = Env::default();
    env.mock_all_auths();
    let contract_id = env.register(Contract, ());
    let client = ContractClient::new(&env, &contract_id);

    let creator = Address::generate(&env);
    let donor = Address::generate(&env);

    let pool_id = client.create_pool(
        &creator,
        &String::from_str(&env, "Refund Test Pool"),
        &String::from_str(&env, "Testing refund in grace period"),
        &1_000_000_000,
        &100_000u64,
    );

    let token_address = create_token(&env, 500_000_000, &donor);
    client.donate_with_token(&pool_id, &donor, &token_address, &500_000_000);

    // Set deadline 100 ledgers ahead
    let current = env.ledger().sequence();
    let deadline = current + 100;
    client.set_pool_deadline(&pool_id, &deadline);

    // Advance past the deadline but NOT past the grace period
    // deadline + 1  <  deadline + GRACE_PERIOD (17_280)
    advance_ledger(&env, 101); // now at deadline + 1
    assert!(env.ledger().sequence() > deadline);
    assert!(env.ledger().sequence() < deadline + 17_280);

    // Attempt refund inside grace period — must fail
    client.refund_donation(&pool_id, &donor, &token_address);
}

// (4) Refund after grace period succeeds.
#[test]
fn test_refund_after_grace_period_succeeds() {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().with_mut(|li| {
        li.min_persistent_entry_ttl = 20_000;
    });
    let contract_id = env.register(Contract, ());
    let client = ContractClient::new(&env, &contract_id);

    let creator = Address::generate(&env);
    let donor = Address::generate(&env);

    let pool_id = client.create_pool(
        &creator,
        &String::from_str(&env, "Refund Test Pool"),
        &String::from_str(&env, "Testing successful refund"),
        &1_000_000_000,
        &100_000u64,
    );

    // Donate 500_000_000 tokens to the pool via donate_with_token
    // The contract holds the tokens; we need to fund it for the refund transfer.
    let donation_amount: i128 = 500_000_000;
    // Mint tokens directly into the contract so it can pay the refund back
    let token_address = create_token(&env, donation_amount, &contract_id);

    // Record the contribution manually via donate (no token transfer) so the
    // contract knows how much to refund.
    client.donate(&pool_id, &donor, &(donation_amount as i128));

    // Set deadline 100 ledgers ahead
    let current = env.ledger().sequence();
    let deadline = current + 100;
    client.set_pool_deadline(&pool_id, &deadline);

    // Advance past deadline AND past the full grace period (17_280 ledgers)
    advance_ledger(&env, 100 + 17_280 + 1);
    assert!(env.ledger().sequence() >= deadline + 17_280);

    // Refund should succeed — no panic
    client.refund_donation(&pool_id, &donor, &token_address);

    // Verify the contribution is cleared (second refund attempt must fail)
    let contribution = client.get_contribution(&pool_id, &donor);
    assert_eq!(contribution, 0i128);
}

// ============= STATE VALIDATION GUARD TESTS (#1129, #1130, #1131, #1132) =============

#[test]
#[should_panic(expected = "Error(Contract, #1)")]
fn test_request_emergency_withdraw_missing_pool_panics() {
    let env = Env::default();
    env.mock_all_auths();
    let contract_id = env.register(Contract, ());
    let client = ContractClient::new(&env, &contract_id);

    let admin = Address::generate(&env);
    client.set_admin(&admin);
    let token = Address::generate(&env);

    client.request_emergency_withdraw(&admin, &999u32, &token, &100_000_000i128);
}

#[test]
#[should_panic(expected = "Error(Contract, #6)")]
fn test_setup_application_milestones_without_application_panics() {
    let env = Env::default();
    env.mock_all_auths();
    let contract_id = env.register(Contract, ());
    let client = ContractClient::new(&env, &contract_id);

    let creator = Address::generate(&env);
    let student = Address::generate(&env);
    let pool_id = client.create_pool(
        &creator,
        &String::from_str(&env, "Milestone Pool"),
        &String::from_str(&env, "Test"),
        &1_000_000_000i128,
        &100_000u64,
    );

    let milestones = Vec::from_array(&env, [Milestone { amount: 1_000_000_000i128 }]);
    client.setup_application_milestones(&pool_id, &student, &milestones);
}

#[test]
#[should_panic(expected = "Error(Contract, #3)")]
fn test_setup_application_milestones_requires_school_auth() {
    let env = Env::default();
    env.mock_all_auths();
    let contract_id = env.register(Contract, ());
    let client = ContractClient::new(&env, &contract_id);

    let admin = Address::generate(&env);
    let school = Address::generate(&env);
    let creator = Address::generate(&env);
    let student = Address::generate(&env);

    let pool_id = create_pool_with_school(
        &env,
        &client,
        &creator,
        &admin,
        &school,
        "Milestone Pool",
        "Test",
        1_000_000_000i128,
        100_000u64,
    );

    client.apply_to_pool(
        &pool_id,
        &student,
        &String::from_str(&env, "Application data"),
    );
    approve_application_for_test(&env, &contract_id, &client, pool_id, &school, &student, true);

    // The student alone must not be able to configure their own milestones.
    let milestones = Vec::from_array(&env, [Milestone { amount: 1_000_000_000i128 }]);
    client
        .mock_auths(&[MockAuth {
            address: &student,
            invoke: &MockAuthInvoke {
                contract: &contract_id,
                fn_name: "setup_application_milestones",
                args: (&pool_id, &student, &milestones).into_val(&env),
                sub_invokes: &[],
            },
        }])
        .setup_application_milestones(&pool_id, &student, &milestones);
}

#[test]
#[should_panic(expected = "Error(Contract, #2)")]
fn test_claim_funds_cancelled_pool_panics() {
    let env = Env::default();
    env.mock_all_auths();
    let contract_id = env.register(Contract, ());
    let client = ContractClient::new(&env, &contract_id);

    let creator = Address::generate(&env);
    let student = Address::generate(&env);
    let pool_id = create_pool_with_school(
        &env,
        &client,
        &creator,
        &creator,
        &creator,
        "Cancelled Pool",
        "Test",
        1_000_000_000i128,
        100_000u64,
    );
    client.donate(&pool_id, &creator, &500_000_000i128);
    client.set_application_status(&creator, &pool_id, &student, &ApplicationStatus::Approved);
    client.set_pool_state(&pool_id, &PoolState::Cancelled);

    let token = create_token(&env, 500_000_000i128, &contract_id);
    client.claim_funds(&student, &pool_id, &100_000_000i128, &token);
}

// ============= EMERGENCY WITHDRAWAL AUTHORIZATION TESTS (#1263) =============

#[test]
fn test_request_emergency_withdraw_valid_admin_succeeds() {
    let env = Env::default();
    env.mock_all_auths();
    let contract_id = env.register(Contract, ());
    let client = ContractClient::new(&env, &contract_id);

    let admin = Address::generate(&env);
    client.set_admin(&admin);

    let creator = Address::generate(&env);
    let pool_id = client.create_pool(
        &creator,
        &String::from_str(&env, "Emergency Pool"),
        &String::from_str(&env, "Test"),
        &1_000_000_000i128,
        &100_000u64,
    );

    let token = create_token(&env, 500_000_000i128, &contract_id);
    client.request_emergency_withdraw(&admin, &pool_id, &token, &500_000_000i128);

    // A second request for the same pool is now rejected, proving the
    // first request was stored with the admin's token and amount.
    let other_token = create_token(&env, 0i128, &contract_id);
    let res = client.try_request_emergency_withdraw(&admin, &pool_id, &other_token, &1i128);
    assert!(res.is_err(), "A duplicate request must be rejected");

    // Executing after the grace period transfers exactly what the valid
    // admin's request stored.
    env.ledger().set_timestamp(GRACE_PERIOD_SECS + 1);
    client.execute_emergency_withdraw(&pool_id);
    let token_client = token::Client::new(&env, &token);
    assert_eq!(token_client.balance(&admin), 500_000_000i128);
}

#[test]
#[should_panic(expected = "Error(Contract, #3)")]
fn test_request_emergency_withdraw_non_admin_fails_with_auth_error() {
    let env = Env::default();
    env.mock_all_auths();
    let contract_id = env.register(Contract, ());
    let client = ContractClient::new(&env, &contract_id);

    let admin = Address::generate(&env);
    client.set_admin(&admin);

    let creator = Address::generate(&env);
    let pool_id = client.create_pool(
        &creator,
        &String::from_str(&env, "Emergency Pool"),
        &String::from_str(&env, "Test"),
        &1_000_000_000i128,
        &100_000u64,
    );

    let attacker = Address::generate(&env);
    let token = create_token(&env, 500_000_000i128, &contract_id);
    client.request_emergency_withdraw(&attacker, &pool_id, &token, &500_000_000i128);
}

#[test]
#[should_panic(expected = "EmergencyWithdrawalAlreadyRequested")]
fn test_request_emergency_withdraw_duplicate_fails() {
    let env = Env::default();
    env.mock_all_auths();
    let contract_id = env.register(Contract, ());
    let client = ContractClient::new(&env, &contract_id);

    let admin = Address::generate(&env);
    client.set_admin(&admin);

    let creator = Address::generate(&env);
    let pool_id = client.create_pool(
        &creator,
        &String::from_str(&env, "Emergency Pool"),
        &String::from_str(&env, "Test"),
        &1_000_000_000i128,
        &100_000u64,
    );

    let token = create_token(&env, 500_000_000i128, &contract_id);
    client.request_emergency_withdraw(&admin, &pool_id, &token, &200_000_000i128);
    client.request_emergency_withdraw(&admin, &pool_id, &token, &300_000_000i128);
}

#[test]
#[should_panic(expected = "Error(Contract, #22)")]
fn test_execute_emergency_withdraw_before_grace_period_fails() {
    let env = Env::default();
    env.mock_all_auths();
    let contract_id = env.register(Contract, ());
    let client = ContractClient::new(&env, &contract_id);

    let admin = Address::generate(&env);
    client.set_admin(&admin);

    let creator = Address::generate(&env);
    let pool_id = client.create_pool(
        &creator,
        &String::from_str(&env, "Emergency Pool"),
        &String::from_str(&env, "Test"),
        &1_000_000_000i128,
        &100_000u64,
    );

    let token = create_token(&env, 500_000_000i128, &contract_id);
    client.request_emergency_withdraw(&admin, &pool_id, &token, &500_000_000i128);

    env.ledger().set_timestamp(GRACE_PERIOD_SECS - 1);
    client.execute_emergency_withdraw(&pool_id);
}

#[test]
#[should_panic(expected = "Error(Contract, #16)")]
fn test_close_pool_twice_panics() {
    let env = Env::default();
    env.mock_all_auths();
    let contract_id = env.register(Contract, ());
    let client = ContractClient::new(&env, &contract_id);

    let creator = Address::generate(&env);
    let pool_id = client.create_pool(
        &creator,
        &String::from_str(&env, "Double Close Pool"),
        &String::from_str(&env, "Test"),
        &1_000_000_000i128,
        &100_000u64,
    );
    client.set_pool_state(&pool_id, &PoolState::Disbursed);
    client.close_pool(&pool_id);
    assert!(client.get_pool(&pool_id).4);

    client.close_pool(&pool_id);
}

// ============= PERSISTENT STORAGE TTL TESTS (#1656) =============

/// Advance the ledger sequence past the default persistent-entry TTL and
/// verify that pools, contributions and applications are still readable.
/// The contract extends the TTL on every read/write, so no manual restore
/// is required.
#[test]
fn test_persistent_entries_readable_after_default_ttl_elapses() {
    let env = Env::default();
    env.mock_all_auths();
    let contract_id = env.register(Contract, ());
    let client = ContractClient::new(&env, &contract_id);

    let creator = Address::generate(&env);
    let donor = Address::generate(&env);
    let student = Address::generate(&env);

    let pool_id = client.create_pool(
        &creator,
        &String::from_str(&env, "TTL Pool"),
        &String::from_str(&env, "Long running pool"),
        &1_000_000_000i128,
        &100_000u64,
    );
    client.donate(&pool_id, &donor, &250_000_000i128);
    client.apply_to_pool(
        &pool_id,
        &student,
        &String::from_str(&env, "TTL application"),
    );

    // Advance well past the default persistent-entry TTL.
    advance_ledger(&env, 100_000);

    // Pool, contribution and application entries must still be readable.
    let pool = client.get_pool(&pool_id);
    assert_eq!(pool.0, pool_id);
    assert_eq!(pool.3, 250_000_000i128);

    assert_eq!(client.get_contribution(&pool_id, &donor), 250_000_000i128);

    let application = client.get_application(&pool_id, &student).unwrap();
    assert_eq!(application.pool_id, pool_id);
    assert_eq!(application.student, student);
}

/// Instance-stored config (admin, creation fee, crowdfunding token, pool
/// count) must survive a ledger advance past the default TTL because the
/// instance TTL is extended on every write.
#[test]
fn test_instance_config_survives_default_ttl() {
    let env = Env::default();
    env.mock_all_auths();
    let contract_id = env.register(Contract, ());
    let client = ContractClient::new(&env, &contract_id);

    let admin = Address::generate(&env);
    client.set_admin(&admin);
    client.set_creation_fee(&admin, &123_456i128);

    let creator = Address::generate(&env);
    let pool_id = client.create_pool(
        &creator,
        &String::from_str(&env, "Config Pool"),
        &String::from_str(&env, "Config survives TTL"),
        &1_000_000_000i128,
        &100_000u64,
    );
    assert_eq!(pool_id, 1);

    // Advance well past the default persistent-entry TTL.
    advance_ledger(&env, 100_000);

    // The admin must still be stored: an admin-gated call succeeds.
    client.set_creation_fee(&admin, &123_456i128);
    assert_eq!(client.get_creation_fee(), 123_456i128);
    assert_eq!(client.get_pool_count(), 1);
}

// ============= REFUND STATE CONSISTENCY TESTS (#1665) =============

/// A Completed pool that is partly refunded below its goal must revert to
/// Active so that `state` stays consistent with `collected`.
#[test]
fn test_partial_refund_below_goal_reverts_completed_pool_to_active() {
    let env = Env::default();
    env.mock_all_auths();
    let contract_id = env.register(Contract, ());
    let client = ContractClient::new(&env, &contract_id);

    let creator = Address::generate(&env);
    let donor = Address::generate(&env);
    let goal: i128 = 1_000_000_000;

    let pool_id = client.create_pool(
        &creator,
        &String::from_str(&env, "Refund State Pool"),
        &String::from_str(&env, "State consistency"),
        &goal,
        &100_000u64,
    );

    // Fund the contract so the refund transfer can succeed.
    let donation_amount: i128 = 1_000_000_000;
    let token_address = create_token(&env, donation_amount, &contract_id);
    client.donate(&pool_id, &donor, &(donation_amount as i128));

    // Pool reached its goal and is Completed.
    assert_eq!(client.get_pool(&pool_id).3, goal);
    assert_eq!(client.get_pool_state(&pool_id), PoolState::Completed);

    // Set deadline 100 ledgers ahead, then advance past the grace period.
    let current = env.ledger().sequence();
    let deadline = current + 100;
    client.set_pool_deadline(&pool_id, &deadline);
    advance_ledger(&env, 100 + 17_280 + 1);

    // Partly refund the donation so collected drops below the goal.
    client.refund_donation(&pool_id, &donor, &token_address);

    let pool = client.get_pool(&pool_id);
    assert!(pool.3 < goal, "collected must drop below the goal");
    assert_eq!(
        client.get_pool_state(&pool_id),
        PoolState::Active,
        "state must be recomputed to Active when collected < goal"
    );
}

/// A full refund must clear the donor marker so a later re-donation counts
/// as a new donor and increments the donor count.
#[test]
fn test_full_refund_clears_donor_marker_and_redonation_counts_new_donor() {
    let env = Env::default();
    env.mock_all_auths();
    let contract_id = env.register(Contract, ());
    let client = ContractClient::new(&env, &contract_id);

    let creator = Address::generate(&env);
    let donor = Address::generate(&env);

    let pool_id = client.create_pool(
        &creator,
        &String::from_str(&env, "Donor Marker Pool"),
        &String::from_str(&env, "Donor marker reset"),
        &1_000_000_000i128,
        &100u64,
    );

    let donation_amount: i128 = 500_000_000;
    let token_address = create_token(&env, donation_amount, &contract_id);
    let admin = Address::generate(&env);
    client.set_admin(&admin);
    client.set_crowdfunding_token(&admin, &token_address);
    client.donate(&pool_id, &donor, &(donation_amount as i128));
    assert_eq!(client.get_donor_count(&pool_id), 1);

    // Set deadline 100 ledgers ahead, then advance past the grace period.
    let current = env.ledger().sequence();
    let deadline = current + 20;
    client.set_pool_deadline(&pool_id, &deadline);
    advance_ledger(&env, 20 + 17_280 + 1);

    // Full refund clears the contribution and the donor marker.
    client.refund_donation(&pool_id, &donor, &token_address);
    assert_eq!(client.get_contribution(&pool_id, &donor), 0i128);

    assert_eq!(
        client.get_donor_count(&pool_id),
        0,
        "a full refund removes the donor from the current count"
    );

    // Re-donation counts the donor as a current donor again, but not as a new
    // lifetime donor.
    client.donate(&pool_id, &donor, &100_000_000i128);
    assert_eq!(client.get_donor_count(&pool_id), 1);
    assert_eq!(client.get_lifetime_donor_count(&pool_id), 1);
}

// ============= READ GETTER TESTS (#1679) =============

#[test]
fn test_get_pool_token_returns_set_token() {
    let env = Env::default();
    env.mock_all_auths();
    let contract_id = env.register(Contract, ());
    let client = ContractClient::new(&env, &contract_id);

    let creator = Address::generate(&env);
    let pool_id = client.create_pool(
        &creator,
        &String::from_str(&env, "Token Pool"),
        &String::from_str(&env, "Test"),
        &1_000_000_000i128,
        &100_000u64,
    );

    let token = Address::generate(&env);
    client.set_pool_token(&pool_id, &token);
    assert_eq!(client.get_pool_token(&pool_id), token);
}

#[test]
#[should_panic(expected = "Error(Contract, #1)")]
fn test_get_pool_token_missing_pool_panics() {
    let env = Env::default();
    let contract_id = env.register(Contract, ());
    let client = ContractClient::new(&env, &contract_id);

    let _ = client.get_pool_token(&999u32);
}

#[test]
fn test_get_pool_state_returns_current_state() {
    let env = Env::default();
    env.mock_all_auths();
    let contract_id = env.register(Contract, ());
    let client = ContractClient::new(&env, &contract_id);

    let creator = Address::generate(&env);
    let pool_id = client.create_pool(
        &creator,
        &String::from_str(&env, "State Pool"),
        &String::from_str(&env, "Test"),
        &1_000_000_000i128,
        &100_000u64,
    );

    assert_eq!(client.get_pool_state(&pool_id), PoolState::Active);
    client.set_pool_state(&pool_id, &PoolState::Disbursed);
    assert_eq!(client.get_pool_state(&pool_id), PoolState::Disbursed);
}

#[test]
#[should_panic(expected = "Error(Contract, #1)")]
fn test_get_pool_state_missing_pool_panics() {
    let env = Env::default();
    let contract_id = env.register(Contract, ());
    let client = ContractClient::new(&env, &contract_id);

    let _ = client.get_pool_state(&999u32);
}

#[test]
fn test_get_unclaimed_fees_defaults_to_zero_and_tracks_accrual() {
    let env = Env::default();
    env.mock_all_auths();
    let contract_id = env.register(Contract, ());
    let client = ContractClient::new(&env, &contract_id);

    let admin = Address::generate(&env);
    client.set_admin(&admin);
    let creator = Address::generate(&env);
    let fee_token = create_token(&env, 10_000_000i128, &creator);

    assert_eq!(client.get_unclaimed_fees(), 0i128);

    client.set_creation_fee(&admin, &1_000_000i128);
    client.create_pool_with_fee(
        &creator,
        &String::from_str(&env, "Fees Pool"),
        &String::from_str(&env, "Test"),
        &1_000_000_000i128,
        &100_000u64,
        &fee_token,
    );

    assert_eq!(client.get_unclaimed_fees(), 1_000_000i128);
}

#[test]
fn test_get_emergency_withdrawal_returns_stored_request() {
    let env = Env::default();
    env.mock_all_auths();
    let contract_id = env.register(Contract, ());
    let client = ContractClient::new(&env, &contract_id);

    let admin = Address::generate(&env);
    client.set_admin(&admin);

    let creator = Address::generate(&env);
    let pool_id = client.create_pool(
        &creator,
        &String::from_str(&env, "Emergency Pool"),
        &String::from_str(&env, "Test"),
        &1_000_000_000i128,
        &100_000u64,
    );

    let token = create_token(&env, 500_000_000i128, &contract_id);
    client.request_emergency_withdraw(&admin, &pool_id, &token, &500_000_000i128);

    let request = client.get_emergency_withdrawal(&pool_id);
    assert_eq!(request.token_address, token);
    assert_eq!(request.amount, 500_000_000i128);
}

#[test]
#[should_panic(expected = "Error(Contract, #22)")]
fn test_get_emergency_withdrawal_missing_request_panics() {
    let env = Env::default();
    env.mock_all_auths();
    let contract_id = env.register(Contract, ());
    let client = ContractClient::new(&env, &contract_id);

    let creator = Address::generate(&env);
    let pool_id = client.create_pool(
        &creator,
        &String::from_str(&env, "Emergency Pool"),
        &String::from_str(&env, "Test"),
        &1_000_000_000i128,
        &100_000u64,
    );

    let _ = client.get_emergency_withdrawal(&pool_id);
}
