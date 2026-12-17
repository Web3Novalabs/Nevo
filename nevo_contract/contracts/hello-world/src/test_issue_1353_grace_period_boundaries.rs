#![cfg(test)]
//! Grace period boundary conditions — issue #1353.
//!
//! Covers is_within_grace_period / validate_deadline / set_deadline and the
//! derived refund window, all expressed in ledger-timestamp seconds:
//!   (1) Ledger exactly at the deadline (grace inclusive, deadline exclusive).
//!   (2) One ledger before/after the grace period boundary.
//!   (3) Zero grace_period_ledgers.
//!   (4) validate_deadline rejects deadlines at or before the current ledger.
//!   (5) current_timestamp is used consistently across all deadline checks.
//!   (6) The refund window is derived from the funding deadline + grace
//!       (contract level, ledger-sequence base).

use super::*;
use soroban_sdk::{testutils::{Address as _, Ledger}, Address, Env, String};

// ── (1) Ledger exactly at the deadline ──────────────────────────────────────

#[test]
fn test_deadline_equal_to_now_is_within_grace_period() {
    let now = current_timestamp();
    assert!(
        is_within_grace_period(now, GRACE_PERIOD_SECS),
        "A deadline equal to now has elapsed by zero ledgers and is inside the grace period"
    );
}

#[test]
fn test_deadline_equal_to_now_is_rejected_by_validate_and_set() {
    let now = current_timestamp();
    assert_eq!(validate_deadline(now), Err("Deadline in past or now"));
    assert_eq!(set_deadline(now), Err("Deadline must be in future"));
}

// ── (2) One ledger before / after the grace boundary ────────────────────────

#[test]
fn test_one_ledger_before_grace_boundary_is_within() {
    let deadline = current_timestamp() - (GRACE_PERIOD_SECS - 1);
    assert!(is_within_grace_period(deadline, GRACE_PERIOD_SECS));
}

#[test]
fn test_exactly_on_grace_boundary_is_within() {
    let deadline = current_timestamp() - GRACE_PERIOD_SECS;
    assert!(is_within_grace_period(deadline, GRACE_PERIOD_SECS));
}

#[test]
fn test_one_ledger_after_grace_boundary_is_outside() {
    let deadline = current_timestamp() - (GRACE_PERIOD_SECS + 1);
    assert!(!is_within_grace_period(deadline, GRACE_PERIOD_SECS));
}

#[test]
fn test_future_deadline_is_not_within_grace_period() {
    let deadline = current_timestamp() + 1;
    assert!(
        !is_within_grace_period(deadline, GRACE_PERIOD_SECS),
        "The grace period only starts once the deadline has passed"
    );
}

// ── (3) Zero grace period ───────────────────────────────────────────────────

#[test]
fn test_zero_grace_period_only_covers_the_deadline_itself() {
    let now = current_timestamp();
    assert!(is_within_grace_period(now, 0), "Zero grace still includes the exact deadline");
    assert!(
        !is_within_grace_period(now - 1, 0),
        "With zero grace, one ledger past the deadline is outside"
    );
    assert!(!is_within_grace_period(now + 1, 0));
}

// ── (4) validate_deadline rejects past deadlines ────────────────────────────

#[test]
fn test_validate_deadline_rejects_past_deadlines() {
    let now = current_timestamp();
    assert_eq!(validate_deadline(now - 1), Err("Deadline in past or now"));
    assert_eq!(validate_deadline(0), Err("Deadline in past or now"));
}

#[test]
fn test_validate_deadline_accepts_next_ledger() {
    assert_eq!(validate_deadline(current_timestamp() + 1), Ok(()));
}

#[test]
fn test_set_deadline_rejects_past_deadlines() {
    assert_eq!(set_deadline(current_timestamp() - 1), Err("Deadline must be in future"));
    assert_eq!(set_deadline(current_timestamp() + 1), Ok(()));
}

// ── (5) current_timestamp is used consistently ─────────────────────────────────

#[test]
fn test_all_deadline_checks_agree_on_current_timestamp() {
    let now = current_timestamp();
    assert_eq!(now, current_timestamp(), "current_timestamp must be stable across calls");

    // At `now`: elapsed for the grace check, not in the future for the setters.
    assert!(is_within_grace_period(now, 0));
    assert!(validate_deadline(now).is_err());
    assert!(set_deadline(now).is_err());

    // At `now + 1`: in the future for every check.
    assert!(!is_within_grace_period(now + 1, GRACE_PERIOD_SECS));
    assert!(validate_deadline(now + 1).is_ok());
    assert!(set_deadline(now + 1).is_ok());
}

// ── (6) Derived refund window ───────────────────────────────────────────────

fn pool_with_deadline(env: &Env, client: &ContractClient, application_deadline: u64) -> u32 {
    let creator = Address::generate(env);
    client.create_pool(
        &creator,
        &String::from_str(env, "Pool"),
        &String::from_str(env, "Description"),
        &1_000_000i128,
        &application_deadline,
    )
}

#[test]
fn test_refund_window_is_derived_from_funding_deadline() {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().set_timestamp(1_000);
    env.ledger().set_sequence_number(10);
    let client = ContractClient::new(&env, &env.register(Contract, ()));

    // 500 seconds = 100 ledgers at 5 s/ledger.
    let pool_id = pool_with_deadline(&env, &client, 1_500);

    assert_eq!(
        client.get_pool_deadline(&pool_id),
        10 + 100 + REFUND_GRACE_PERIOD_LEDGERS,
        "The refund window opens after the funding deadline plus the grace period"
    );
}

#[test]
fn test_explicit_refund_deadline_before_funding_deadline_is_rejected() {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().set_timestamp(1_000);
    env.ledger().set_sequence_number(10);
    let client = ContractClient::new(&env, &env.register(Contract, ()));
    let pool_id = pool_with_deadline(&env, &client, 1_500);

    // Funding deadline elapses at ledger 110.
    assert_eq!(
        client.try_set_pool_deadline(&pool_id, &109u32),
        Err(Ok(test_support::contract_err(ContractError::InvalidRefundDeadline)))
    );
    client.set_pool_deadline(&pool_id, &110u32);
    assert_eq!(client.get_pool_deadline(&pool_id), 110);
    client.set_pool_deadline(&pool_id, &111u32);
    assert_eq!(client.get_pool_deadline(&pool_id), 111);
}
