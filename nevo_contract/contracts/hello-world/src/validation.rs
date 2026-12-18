//! Input validation shared by every pool-creation and application path
//! (issue #1814). All failures are typed `ContractError`s except the two
//! description checks, whose panic strings are part of the documented
//! interface (`ERRORS.md`) and are locked in by existing tests.

use soroban_sdk::{Env, String};

use crate::{
    ContractError, MAX_APPLICATION_DATA_LENGTH, MAX_DESCRIPTION_LENGTH, MAX_TITLE_LENGTH,
};

/// Validate the user-supplied inputs of a new pool.
///
/// - `title` must be non-empty and at most `MAX_TITLE_LENGTH` bytes
/// - `description` must be non-empty and at most `MAX_DESCRIPTION_LENGTH` bytes
/// - `goal` must be strictly positive (zero *and* negative goals are rejected)
/// - `application_deadline` must be non-zero
pub fn validate_pool_input(
    env: &Env,
    title: &String,
    description: &String,
    goal: i128,
    application_deadline: u64,
) {
    if title.len() == 0 {
        env.panic_with_error(ContractError::InvalidPoolName);
    }
    if title.len() > MAX_TITLE_LENGTH {
        env.panic_with_error(ContractError::TitleTooLong);
    }
    if description.len() == 0 {
        panic!("Description cannot be empty");
    }
    if description.len() > MAX_DESCRIPTION_LENGTH as u32 {
        panic!("Description exceeds maximum length");
    }
    if goal <= 0 {
        env.panic_with_error(ContractError::InvalidPoolTarget);
    }
    if application_deadline == 0 {
        env.panic_with_error(ContractError::InvalidPoolDeadline);
    }
}

/// Validate the free-form application payload a student submits.
///
/// It is stored twice (index tuple and `Application`), so an unbounded value
/// would grow storage rent without limit.
pub fn validate_application_data(env: &Env, application_data: &String) {
    if application_data.len() > MAX_APPLICATION_DATA_LENGTH {
        env.panic_with_error(ContractError::ApplicationDataTooLong);
    }
}

/// Reject zero and negative token amounts.
pub fn validate_positive_amount(env: &Env, amount: i128) {
    if amount <= 0 {
        env.panic_with_error(ContractError::InvalidAmount);
    }
}

/// `a + b` for `i128` accumulators, surfacing `AmountOverflow` on overflow.
pub fn checked_add_amount(env: &Env, a: i128, b: i128) -> i128 {
    a.checked_add(b)
        .unwrap_or_else(|| env.panic_with_error(ContractError::AmountOverflow))
}

/// `a + 1` for `u32` counters, surfacing `AmountOverflow` on overflow.
pub fn checked_increment(env: &Env, a: u32) -> u32 {
    a.checked_add(1)
        .unwrap_or_else(|| env.panic_with_error(ContractError::AmountOverflow))
}
