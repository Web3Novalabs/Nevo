import { Buffer } from "buffer";
import { Address } from "@stellar/stellar-sdk";
import {
  AssembledTransaction,
  Client as ContractClient,
  ClientOptions as ContractClientOptions,
  MethodOptions,
  Result,
  Spec as ContractSpec,
} from "@stellar/stellar-sdk/contract";
import type {
  u32,
  i32,
  u64,
  i64,
  u128,
  i128,
  u256,
  i256,
  Option,
  Timepoint,
  Duration,
} from "@stellar/stellar-sdk/contract";
export * from "@stellar/stellar-sdk";
export * as contract from "@stellar/stellar-sdk/contract";
export * as rpc from "@stellar/stellar-sdk/rpc";

if (typeof window !== "undefined") {
  //@ts-ignore Buffer exists
  window.Buffer = window.Buffer || Buffer;
}





/**
 * Milestone for streaming disbursements
 */
export interface Milestone {
  amount: i128;
}

/**
 * Pool state machine enum representing the lifecycle of a donation pool.
 * 
 * # State Machine
 * 
 * The pool progresses through states as follows:
 * - **Active** (initial state): Pool accepts donations and applications
 * - **Paused**: Pool temporarily halted, donations and applications rejected
 * - **Completed**: Funding goal reached
 * - **Cancelled**: Pool was cancelled by sponsor or admin
 * - **Disbursed**: Funds have been distributed to approved students
 * - **Closed**: Pool is permanently closed, no further operations allowed
 * 
 * # State Transitions
 * 
 * Current state transition functions:
 * - `create_pool()` / `create_pool_for_school()`: Initializes pool to `Active`
 * - `donate()`: Moves an active pool to `Completed` when it reaches its goal
 * - `close_pool()`: Requires pool to be `Disbursed` or `Cancelled` before closing
 * 
 * # Validation Rules
 * 
 * - `donate()` only accepts donations if state is `Active`
 * - `close_pool()` only allows closing from `Disbursed` or `Cancelled` states
 * - The mock state setter is the only path into `Disbursed` or `Cance
 */
export type PoolState = {tag: "Active", values: void} | {tag: "Paused", values: void} | {tag: "Completed", values: void} | {tag: "Cancelled", values: void} | {tag: "Disbursed", values: void} | {tag: "Closed", values: void};


/**
 * Tracks a student's approved funding and how much has been streamed so far.
 * 
 * `amount_claimed` starts at zero and increments with each partial withdrawal,
 * allowing the contract to enforce the invariant:
 * amount_claimed + new_claim <= approved_amount
 */
export interface Application {
  /**
 * Running total of funds already disbursed to the student.
 * Starts at 0; incremented on every successful partial claim.
 */
amount_claimed: i128;
  application_data: string;
  /**
 * The total amount the student is approved to receive from this pool.
 */
approved_amount: i128;
  pool_id: u32;
  status: ApplicationStatus;
  student: string;
}

/**
 * All contract-level error conditions, encoded as XDR for off-chain callers.
 * 
 * Use `env.panic_with_error(ContractError::Variant)` instead of
 * `panic!("string literal")` for these conditions so that the error is
 * stable across contract versions and machine-readable.
 */
export const ContractError = {
  /**
   * Pool with the given ID does not exist in storage.
   */
  1: {message:"PoolNotFound"},
  /**
   * Pool is not in the state required for this operation.
   */
  2: {message:"InvalidPoolState"},
  /**
   * Caller is not the stored platform admin.
   */
  3: {message:"UnauthorizedAdmin"},
  /**
   * Operation rejected because the pool is already closed.
   */
  4: {message:"PoolIsClosed"},
  /**
   * Student has already submitted an application for this pool.
   */
  5: {message:"DuplicateApplication"},
  /**
   * Student has not applied to this pool.
   */
  6: {message:"StudentHasNotApplied"},
  /**
   * Only the school linked to the pool may approve applications.
   */
  7: {message:"OnlyLinkedSchoolCanApprove"},
  /**
   * Pool must be in Disbursed or Cancelled state before it can be closed.
   */
  8: {message:"PoolNotDisbursedOrRefunded"},
  /**
   * No admin address has been configured in storage.
   */
  9: {message:"AdminNotSet"},
  /**
   * There are no accumulated protocol fees to claim.
   */
  10: {message:"NoUnclaimedFees"},
  /**
   * Fee value is invalid (e.g. negative).
   */
  11: {message:"InvalidFee"},
  /**
   * Pool deadline has not yet passed (or grace period not elapsed).
   */
  12: {message:"PoolNotExpired"},
  /**
   * Donor has no recorded contribution in this pool to refund.
   */
  13: {message:"NoContributionToRefund"},
  /**
   * School address has not been registered by an admin.
   */
  14: {message:"SchoolNotRegistered"},
  /**
   * Pool has no linked school.
   */
  15: {message:"PoolHasNoLinkedSchool"},
  /**
   * Pool has already been closed and cannot be closed again.
   */
  16: {message:"PoolAlreadyClosed"},
  /**
   * Pool title/name is empty.
   */
  17: {message:"InvalidPoolName"},
  /**
   * Pool funding goal is zero.
   */
  18: {message:"InvalidPoolTarget"},
  /**
   * Pool application deadline is zero or already in the past.
   */
  19: {message:"InvalidPoolDeadline"},
  /**
   * Donation attempted at or after the pool's application deadline.
   */
  20: {message:"CampaignExpired"},
  /**
   * No emergency withdrawal request exists for the pool.
   */
  21: {message:"EmergencyWithdrawalNotRequested"},
  /**
   * Emergency withdrawal grace period has not yet elapsed.
   */
  22: {message:"GracePeriodNotElapsed"},
  /**
   * Claim amount is zero or negative.
   */
  23: {message:"InvalidClaimAmount"},
  /**
   * Student has no application status record for this pool.
   */
  24: {message:"ApplicationStatusNotFound"},
  /**
   * Application status is not "Approved", so funds cannot be claimed.
   */
  25: {message:"ApplicationNotApproved"},
  /**
   * Claim would exceed the collected funds available to the pool.
   */
  26: {message:"OverdrawAttempt"},
  /**
   * Donation amount must be positive (greater than zero).
   */
  27: {message:"InvalidAmount"},
  /**
   * Token address does not match the pool's configured token.
   */
  28: {message:"TokenTransferFailed"},
  /**
   * Token address is invalid (e.g., contract's own address).
   */
  29: {message:"InvalidTokenAddress"},
  /**
   * The requested application status transition is not permitted.
   */
  30: {message:"InvalidStatusTransition"},
  /**
   * The refund deadline would precede the funding (application) deadline.
   */
  31: {message:"InvalidRefundDeadline"},
  /**
   * A monetary amount could not be converted without loss (e.g. a value
   * outside the `i128` range).
   */
  34: {message:"AmountOverflow"},
  /**
   * Milestone total does not match the student's approved amount.
   */
  35: {message:"MilestoneTotalMismatch"},
  /**
   * Claim would exceed the total amount released for the student.
   */
  32: {message:"MilestonesNotReleased"},
  /**
   * A Cancelled pool still holds donor funds that must be refunded first.
   */
  33: {message:"PoolHasUnrefundedFunds"},
  /**
   * Arithmetic overflow while summing locked funds in
   * `withdraw_unallocated_funds`.
   */
  36: {message:"LockedFundsOverflow"},
  /**
   * A pool's locked (approved + pending) funds exceed its collected total.
   */
  37: {message:"Insolvency"},
  /**
   * `withdraw_unallocated_funds` called when no unallocated surplus remains.
   */
  38: {message:"NoSurplusToWithdraw"},
  39: {message:"CrowdfundingTokenNotSet"}
}

/**
 * Lifecycle status of a student's application to a pool.
 * 
 * # State Machine
 * 
 * - `Pending` (initial state, set by `apply_to_pool`)
 * - `Pending -> Approved` (school/admin approves)
 * - `Pending -> Rejected` (school/admin rejects)
 * - `Approved -> Revoked` (only while `amount_claimed == 0`)
 * - `Rejected -> Approved` (re-approval by the school/admin)
 * 
 * Any other transition is rejected with
 * `ContractError::InvalidStatusTransition`.
 */
export type ApplicationStatus = {tag: "Pending", values: void} | {tag: "Approved", values: void} | {tag: "Rejected", values: void} | {tag: "Revoked", values: void};


/**
 * Pending emergency withdrawal of tokens from a pool.
 * 
 * Created by `request_emergency_withdraw` and stored until
 * `execute_emergency_withdraw` runs after the grace period elapses.
 * Tokens are sent to `requested_by`, not necessarily the caller who executes.
 */
export interface EmergencyWithdrawalRequest {
  /**
 * Amount of tokens to withdraw, in the token's smallest unit.
 */
amount: i128;
  /**
 * The pool from which the emergency withdrawal was requested.
 */
pool_id: u32;
  /**
 * Ledger timestamp when the request was recorded; used for the grace-period check.
 */
request_timestamp: u64;
  /**
 * Address that requested the withdrawal and will receive the tokens.
 */
requested_by: string;
  /**
 * Token contract to transfer when the withdrawal is executed.
 */
token_address: string;
}

export interface Client {
  /**
   * Construct and simulate a donate transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Donate to an existing pool.
   * 
   * **Note:** This function does **not** require donor authentication (`donor.require_auth()`) and only updates internal accounting. It does not perform a token transfer. Use `donate_with_token()` for token-backed donations that include donor auth.
   */
  donate: ({pool_id, donor, amount}: {pool_id: u32, donor: string, amount: i128}, options?: MethodOptions) => Promise<AssembledTransaction<null>>

  /**
   * Construct and simulate a upgrade transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Upgrade the contract's WASM code to `new_wasm_hash`.
   * 
   * Only the platform admin (set via [`Contract::set_admin`]) may call
   * this. The new code is installed with
   * `env.deployer().update_current_contract_wasm`, and a
   * `ContractUpgraded` event carrying the new hash is emitted.
   * 
   * # Panics
   * - `ContractError::AdminNotSet` if no admin has been configured
   * - `ContractError::UnauthorizedAdmin` if `admin` is not the stored admin
   */
  upgrade: ({admin, new_wasm_hash}: {admin: string, new_wasm_hash: Buffer}, options?: MethodOptions) => Promise<AssembledTransaction<null>>

  /**
   * Construct and simulate a version transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Return the current contract release version.
   * 
   * The value is bumped on every release so off-chain clients can detect
   * which contract build is deployed.
   */
  version: (options?: MethodOptions) => Promise<AssembledTransaction<u32>>

  /**
   * Construct and simulate a get_pool transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Get pool information as a tuple (id, creator, goal, collected, is_closed).
   */
  get_pool: ({pool_id}: {pool_id: u32}, options?: MethodOptions) => Promise<AssembledTransaction<readonly [u32, string, i128, i128, boolean, u64]>>

  /**
   * Construct and simulate a save_pool transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Save mutable pool metadata and its multi-signature configuration.
   * 
   * Updates the pool's metadata (description, URL, and image hash) and configures
   * the multi-signature requirements for pool operations. Only the pool sponsor
   * may call this function.
   * 
   * # Constraints
   * - `description` must not exceed `MAX_DESCRIPTION_LENGTH` (500 bytes)
   * - `url` must not exceed `MAX_URL_LENGTH` (256 bytes)
   * - `image_hash` must not exceed `MAX_IMAGE_HASH_LENGTH` (64 bytes)
   * - `signers` must not be empty
   * - `required_signatures` must be greater than zero
   * - `required_signatures` must not exceed the number of signers
   * - All signers must be unique (no duplicates allowed)
   * 
   * # Panics
   * - `ContractError::PoolNotFound` if pool_id is invalid
   * - `"Description exceeds maximum length"` if description length > 500
   * - `"URL exceeds maximum length"` if url length > 256
   * - `"Image hash exceeds maximum length"` if image_hash length > 64
   * - `"Empty signers list"` if signers vector is empty
   * - `"Zero required_signatures"` if required_signatures is 0
   * - `"required_signa
   */
  save_pool: ({pool_id, description, url, image_hash, required_signatures, signers}: {pool_id: u32, description: string, url: string, image_hash: string, required_signatures: u32, signers: Array<string>}, options?: MethodOptions) => Promise<AssembledTransaction<null>>

  /**
   * Construct and simulate a set_admin transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Set the platform admin address.
   */
  set_admin: ({admin}: {admin: string}, options?: MethodOptions) => Promise<AssembledTransaction<null>>

  /**
   * Construct and simulate a close_pool transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Close a donation pool.
   */
  close_pool: ({pool_id}: {pool_id: u32}, options?: MethodOptions) => Promise<AssembledTransaction<null>>

  /**
   * Construct and simulate a claim_funds transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Claim funds: allows an approved student to receive a partial or full
   * disbursement from a pool.
   * 
   * Uses `Application` to persist `amount_claimed` across calls, enabling
   * streamed / milestone-based withdrawals where the student draws down
   * their approved allocation incrementally.
   * 
   * # Arguments
   * * `env`           - The contract environment
   * * `student`       - The student address receiving funds (must authorize)
   * * `pool_id`       - The ID of the pool to claim from
   * * `claim_amount`  - The amount to claim this call (must be > 0)
   * * `token_address` - The token used for the transfer
   * 
   * # Panics
   * - `ContractError::InvalidClaimAmount` if `claim_amount <= 0`
   * - `ContractError::ApplicationStatusNotFound` if no status has been set
   * - `ContractError::ApplicationNotApproved` if status != "Approved"
   * - `ContractError::PoolIsClosed` if the pool is closed
   * - `ContractError::InvalidPoolState` if the pool is cancelled or disbursed
   * - `ContractError::OverdrawAttempt` if the claim exceeds the pool's unclaimed funds
   * - `ContractError::TokenTransfe
   */
  claim_funds: ({student, pool_id, claim_amount, token_address}: {student: string, pool_id: u32, claim_amount: i128, token_address: string}, options?: MethodOptions) => Promise<AssembledTransaction<null>>

  /**
   * Construct and simulate a create_pool transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Create a new donation / sponsorship pool.
   * 
   * # Authorization
   * Requires `creator` to authorize the call (`creator.require_auth()`).
   * Always charges the configured creation fee (if > 0) in the configured
   * crowdfunding token.
   */
  create_pool: ({creator, title, description, goal, application_deadline}: {creator: string, title: string, description: string, goal: i128, application_deadline: u64}, options?: MethodOptions) => Promise<AssembledTransaction<u32>>

  /**
   * Construct and simulate a has_applied transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Returns true if the student has already applied to the given pool.
   */
  has_applied: ({pool_id, student}: {pool_id: u32, student: string}, options?: MethodOptions) => Promise<AssembledTransaction<boolean>>

  /**
   * Construct and simulate a apply_to_pool transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Student applies to a school-linked pool.
   * 
   * Records a student's application to a pool. The pool must be in Active state
   * and not closed. A student may only apply once per pool; duplicate applications
   * are rejected.
   * 
   * # Panics
   * - `ContractError::PoolNotFound` if pool_id is invalid
   * - `ContractError::PoolIsClosed` if the pool has been closed
   * - `ContractError::InvalidPoolState` if the pool is not in Active state
   * - `ContractError::DuplicateApplication` if the student has already applied to this pool
   * - `ContractError::CampaignExpired` if the application deadline has passed
   */
  apply_to_pool: ({pool_id, student, application_data}: {pool_id: u32, student: string, application_data: string}, options?: MethodOptions) => Promise<AssembledTransaction<null>>

  /**
   * Construct and simulate a get_milestones transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Get student milestones for a pool.
   */
  get_milestones: ({pool_id, student}: {pool_id: u32, student: string}, options?: MethodOptions) => Promise<AssembledTransaction<Array<Milestone>>>

  /**
   * Construct and simulate a get_pool_count transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Get the total number of pools.
   */
  get_pool_count: (options?: MethodOptions) => Promise<AssembledTransaction<u32>>

  /**
   * Construct and simulate a get_pool_state transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Get the current lifecycle state of a pool.
   * 
   * Unlike [`Contract::get_pool`], which omits the state, this getter exposes
   * the pool's [`PoolState`] (Active, Paused, Completed, Cancelled, Disbursed
   * or Closed) directly.
   * 
   * # Arguments
   * * `env`     - The contract environment
   * * `pool_id` - The ID of the pool to query
   * 
   * # Returns
   * The pool's current [`PoolState`].
   * 
   * # Panics
   * - `ContractError::PoolNotFound` if no pool with `pool_id` exists
   */
  get_pool_state: ({pool_id}: {pool_id: u32}, options?: MethodOptions) => Promise<AssembledTransaction<PoolState>>

  /**
   * Construct and simulate a get_pool_token transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Get the token address configured for a pool via [`Contract::set_pool_token`].
   * 
   * # Arguments
   * * `env`     - The contract environment
   * * `pool_id` - The ID of the pool to query
   * 
   * # Returns
   * The `Address` of the token accepted by token-backed donations for the pool.
   * 
   * # Panics
   * - `ContractError::PoolNotFound` if no pool with `pool_id` exists
   * - `ContractError::PoolNotFound` if the pool exists but no token has been
   * configured for it
   */
  get_pool_token: ({pool_id}: {pool_id: u32}, options?: MethodOptions) => Promise<AssembledTransaction<string>>

  /**
   * Construct and simulate a set_pool_state transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  set_pool_state: ({pool_id, state}: {pool_id: u32, state: PoolState}, options?: MethodOptions) => Promise<AssembledTransaction<null>>

  /**
   * Construct and simulate a set_pool_token transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Configure the token accepted by token-backed donations for a pool.
   */
  set_pool_token: ({pool_id, token_address}: {pool_id: u32, token_address: string}, options?: MethodOptions) => Promise<AssembledTransaction<null>>

  /**
   * Construct and simulate a get_application transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Get the full Application record for a student in a pool.
   * Returns `None` if the student has not applied to the pool.
   */
  get_application: ({pool_id, student}: {pool_id: u32, student: string}, options?: MethodOptions) => Promise<AssembledTransaction<Option<Application>>>

  /**
   * Construct and simulate a get_donor_count transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Get the number of unique donors for a pool.
   */
  get_donor_count: ({pool_id}: {pool_id: u32}, options?: MethodOptions) => Promise<AssembledTransaction<u32>>

  /**
   * Construct and simulate a get_pool_school transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Get the school linked to a pool.
   */
  get_pool_school: ({pool_id}: {pool_id: u32}, options?: MethodOptions) => Promise<AssembledTransaction<string>>

  /**
   * Construct and simulate a refund_donation transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Refund a donor's contribution from an expired pool.
   * 
   * Issue #1664: ledger sequence is the single time base. The effective
   * refund deadline is the explicit `pool_deadline` if set, otherwise the
   * pool's funding deadline plus `REFUND_GRACE_PERIOD_LEDGERS`, so every
   * pool is refundable.
   * 
   * A refund is only permitted when ALL of the following hold:
   * 1. The current ledger is strictly after the effective deadline.
   * 2. The grace period has elapsed
   * (`current_ledger >= deadline + REFUND_GRACE_PERIOD_LEDGERS`).
   * 3. The pool is open and no student funds have been disbursed.
   * 
   * # Panics
   * - `ContractError::PoolNotFound` if pool_id is invalid
   * - `ContractError::PoolIsClosed` if the pool is closed
   * - `ContractError::InvalidPoolState` if the pool is disbursed or a student has claimed funds
   * - `ContractError::PoolNotExpired` if the deadline has not passed (or grace not elapsed)
   * - `ContractError::NoContributionToRefund` if the donor has no recorded contribution
   */
  refund_donation: ({pool_id, donor, token_address}: {pool_id: u32, donor: string, token_address: string}, options?: MethodOptions) => Promise<AssembledTransaction<null>>

  /**
   * Construct and simulate a register_school transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Register a school's on-chain identity mapping.
   * 
   * Only the root protocol admin (set via [`Contract::set_admin`]) may call
   * this. The `metadata_hash` is a 32-byte digest of the accredited body's
   * off-chain metadata and is written to persistent ledger storage keyed by
   * `school_addr`. Registering an already-registered school overwrites its
   * metadata hash, allowing efficient in-place updates.
   */
  register_school: ({school_addr, metadata_hash}: {school_addr: string, metadata_hash: Buffer}, options?: MethodOptions) => Promise<AssembledTransaction<null>>

  /**
   * Construct and simulate a get_contribution transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Get the total contribution of a specific donor to a specific pool.
   */
  get_contribution: ({pool_id, donor}: {pool_id: u32, donor: string}, options?: MethodOptions) => Promise<AssembledTransaction<i128>>

  /**
   * Construct and simulate a get_creation_fee transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Get the current pool creation fee.
   * Returns `0` if no fee has been set.
   */
  get_creation_fee: (options?: MethodOptions) => Promise<AssembledTransaction<i128>>

  /**
   * Construct and simulate a get_pool_signers transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Return the multi-signature threshold and signer list saved for a pool.
   */
  get_pool_signers: ({pool_id}: {pool_id: u32}, options?: MethodOptions) => Promise<AssembledTransaction<readonly [u32, Array<string>]>>

  /**
   * Construct and simulate a get_total_raised transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Get the total amount raised for a pool.
   */
  get_total_raised: ({pool_id}: {pool_id: u32}, options?: MethodOptions) => Promise<AssembledTransaction<i128>>

  /**
   * Construct and simulate a set_creation_fee transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Set the pool creation fee (in stroops / smallest token unit).
   * 
   * Only the stored admin may call this function.
   * A fee of zero is valid (disables the creation fee).
   * 
   * Emits exactly one `fee_upd` (`FEE_UPDATED`) event on success.
   * 
   * # Panics
   * - `ContractError::AdminNotSet` if no admin has been configured
   * - `ContractError::UnauthorizedAdmin` if `admin` does not match the stored admin
   * - `ContractError::InvalidFee` if `fee` is negative
   */
  set_creation_fee: ({admin, fee}: {admin: string, fee: i128}, options?: MethodOptions) => Promise<AssembledTransaction<null>>

  /**
   * Construct and simulate a donate_with_token transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Donate to a pool using a specific token.
   * 
   * Transfers tokens from the donor to the contract and updates the pool's
   * collected amount. The token must match the pool's configured token if one
   * has been set via [`set_pool_token`].
   * 
   * # Panics
   * - `ContractError::PoolNotFound` if pool_id is invalid
   * - `ContractError::PoolIsClosed` if the pool has been closed
   * - `ContractError::InvalidPoolState` if the pool is not in Active state
   * - `ContractError::CampaignExpired` if the current timestamp is at or after the pool's application deadline
   * - `ContractError::InvalidAmount` if amount is zero or negative
   * - `ContractError::TokenTransferFailed` if token_address does not match the pool's configured token
   */
  donate_with_token: ({pool_id, donor, token_address, amount}: {pool_id: u32, donor: string, token_address: string, amount: i128}, options?: MethodOptions) => Promise<AssembledTransaction<null>>

  /**
   * Construct and simulate a get_all_campaigns transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Return campaign ids in creation order.
   */
  get_all_campaigns: (options?: MethodOptions) => Promise<AssembledTransaction<Array<u32>>>

  /**
   * Construct and simulate a get_campaign_goal transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Return the funding goal for a campaign (pool).
   * 
   * # Panics
   * - `ContractError::PoolNotFound` (error #1) if no campaign with `campaign_id` exists.
   */
  get_campaign_goal: ({campaign_id}: {campaign_id: u32}, options?: MethodOptions) => Promise<AssembledTransaction<i128>>

  /**
   * Construct and simulate a get_pool_deadline transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Get the effective refund deadline ledger for a pool.
   * 
   * Issue #1664: if no explicit refund deadline has been set, the refund
   * window is derived from the funding deadline plus the grace period, so
   * every pool has a reachable refund window.
   * 
   * # Panics
   * - `ContractError::PoolNotFound` if pool_id is invalid
   */
  get_pool_deadline: ({pool_id}: {pool_id: u32}, options?: MethodOptions) => Promise<AssembledTransaction<u32>>

  /**
   * Construct and simulate a get_pool_metadata transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Get pool metadata as a tuple (title, description).
   * Returns empty strings if the pool exists but has no metadata.
   * 
   * # Panics
   * - `ContractError::PoolNotFound` if pool_id is invalid
   */
  get_pool_metadata: ({pool_id}: {pool_id: u32}, options?: MethodOptions) => Promise<AssembledTransaction<readonly [string, string]>>

  /**
   * Construct and simulate a release_milestone transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Release a single milestone for a student. Only the pool's linked
   * school (or the platform admin) may release milestones.
   * 
   * Releasing a milestone increases the student's released total, which
   * caps how much they may claim via [`Contract::claim_funds`].
   * 
   * # Panics
   * - `ContractError::PoolNotFound` if pool_id is invalid
   * - `ContractError::UnauthorizedAdmin` if the caller is neither the
   * linked school nor the platform admin
   * - `ContractError::StudentHasNotApplied` if the student never applied
   * - `"Milestone index out of bounds"` if `index` is not a valid milestone
   * - `"Milestone already released"` if the milestone was already released
   */
  release_milestone: ({pool_id, school, student, index}: {pool_id: u32, school: string, student: string, index: u32}, options?: MethodOptions) => Promise<AssembledTransaction<null>>

  /**
   * Construct and simulate a set_pool_deadline transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Set the refund deadline (as a ledger sequence number) for a pool.
   * 
   * Only the pool sponsor may call this.
   * The deadline must be in the future (greater than the current ledger)
   * and no more than `MAX_POOL_DEADLINE_LEDGERS` ledgers ahead of it.
   * 
   * Issue #1664: ledger sequence is the single time base for refunds. The
   * refund deadline must not precede the pool's funding deadline, so a pool
   * can never be refundable while donations are still being accepted.
   * 
   * # Panics
   * - `ContractError::PoolNotFound` if pool_id is invalid
   * - `"Error(Auth, InvalidAction)"` if caller is not the pool sponsor
   * - `"Deadline must be in the future"` if deadline <= current ledger
   * - `"Deadline too far in the future"` if the deadline exceeds the maximum horizon
   * - `ContractError::InvalidRefundDeadline` if the deadline precedes the
   * pool's funding deadline
   */
  set_pool_deadline: ({pool_id, deadline}: {pool_id: u32, deadline: u32}, options?: MethodOptions) => Promise<AssembledTransaction<null>>

  /**
   * Construct and simulate a get_claimed_amount transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Get claimed amount for a student in a pool.
   */
  get_claimed_amount: ({pool_id, student}: {pool_id: u32, student: string}, options?: MethodOptions) => Promise<AssembledTransaction<i128>>

  /**
   * Construct and simulate a get_released_flags transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Return the per-milestone released flags for a student in a pool.
   */
  get_released_flags: ({pool_id, student}: {pool_id: u32, student: string}, options?: MethodOptions) => Promise<AssembledTransaction<Array<boolean>>>

  /**
   * Construct and simulate a get_released_total transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Return the total amount released for a student in a pool.
   */
  get_released_total: ({pool_id, student}: {pool_id: u32, student: string}, options?: MethodOptions) => Promise<AssembledTransaction<i128>>

  /**
   * Construct and simulate a get_unclaimed_fees transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Get the total amount of accumulated, unclaimed protocol fees.
   * 
   * Fees accrue from operations such as `claim_funds` and
   * `create_pool_with_fee`, and are paid out via
   * [`Contract::claim_protocol_fees`].
   * 
   * # Arguments
   * * `env` - The contract environment
   * 
   * # Returns
   * The accumulated fee amount in the token's smallest unit, or `0` if no
   * fees have accrued yet.
   */
  get_unclaimed_fees: (options?: MethodOptions) => Promise<AssembledTransaction<i128>>

  /**
   * Construct and simulate a release_milestones transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Release several milestones for a student in one call.
   * 
   * Each index is released via [`Contract::release_milestone`] semantics;
   * the caller must be the linked school or the platform admin.
   */
  release_milestones: ({pool_id, school, student, indexes}: {pool_id: u32, school: string, student: string, indexes: Array<u32>}, options?: MethodOptions) => Promise<AssembledTransaction<null>>

  /**
   * Construct and simulate a revoke_application transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Revoke a previously approved application.
   * 
   * Only the linked school (or admin) may revoke. Revocation is only
   * permitted while the student has not yet claimed any funds
   * (`amount_claimed == 0`); otherwise the transition fails with
   * `ContractError::InvalidStatusTransition`.
   * 
   * # Panics
   * - `ContractError::PoolNotFound` if pool_id is invalid
   * - `ContractError::StudentHasNotApplied` if the student never applied
   * - `ContractError::InvalidStatusTransition` if the application is not
   * `Approved` or the student has already claimed funds
   */
  revoke_application: ({pool_id, school, student}: {pool_id: u32, school: string, student: string}, options?: MethodOptions) => Promise<AssembledTransaction<null>>

  /**
   * Construct and simulate a approve_application transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * School approves or rejects a student's application.
   * 
   * Requires authorization from `school` (`school.require_auth()`), and
   * `school` must be the school linked to the pool. Sets the application
   * status to approved or rejected according to `approved` and emits an
   * `app_aprvd` event.
   * 
   * The pool must not be closed and must be in an appropriate state for approvals.
   * 
   * # Panics
   * - `ContractError::PoolNotFound` if pool_id is invalid
   * - `ContractError::PoolIsClosed` if the pool has been closed
   * - `ContractError::InvalidPoolState` if the pool is in Cancelled state
   * - `ContractError::OnlyLinkedSchoolCanApprove` if `school` is not the
   * school linked to the pool
   * - `ContractError::StudentHasNotApplied` if the student never applied
   * to the pool
   */
  approve_application: ({pool_id, school, student, approved}: {pool_id: u32, school: string, student: string, approved: boolean}, options?: MethodOptions) => Promise<AssembledTransaction<null>>

  /**
   * Construct and simulate a claim_protocol_fees transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Claim accumulated protocol fees on behalf of the protocol/treasury.
   * 
   * Allows Protocol Admins to retrieve all accumulated fees from operations.
   * This function separates fee tracking cleanly from active token allocations.
   * 
   * # Arguments
   * * `env`           - The contract environment
   * * `admin`         - The admin address claiming fees (must authorize)
   * * `token_address` - The token to transfer fees as
   * 
   * # Panics
   * - `ContractError::UnauthorizedAdmin` if the caller is not the stored admin address
   * - `ContractError::NoUnclaimedFees` if there are no accumulated fees to claim
   */
  claim_protocol_fees: ({admin, token_address}: {admin: string, token_address: string}, options?: MethodOptions) => Promise<AssembledTransaction<i128>>

  /**
   * Construct and simulate a get_school_metadata transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Return the metadata hash recorded for a registered school.
   */
  get_school_metadata: ({school}: {school: string}, options?: MethodOptions) => Promise<AssembledTransaction<Buffer>>

  /**
   * Construct and simulate a create_pool_with_fee transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * @deprecated Alias for `create_pool`. Retained for backwards compatibility.
   */
  create_pool_with_fee: ({creator, title, description, goal, application_deadline, fee_token}: {creator: string, title: string, description: string, goal: i128, application_deadline: u64, fee_token: string}, options?: MethodOptions) => Promise<AssembledTransaction<u32>>

  /**
   * Construct and simulate a get_campaign_balance transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Get the campaign balance (total amount raised) for a pool.
   * 
   * Issue #1269: Returns the total collected donation balance for the specified campaign.
   * Panics with `ContractError::PoolNotFound` if the campaign does not exist.
   */
  get_campaign_balance: ({pool_id}: {pool_id: u32}, options?: MethodOptions) => Promise<AssembledTransaction<i128>>

  /**
   * Construct and simulate a get_last_donation_at transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Get the ledger timestamp of the most recent contribution to a pool.
   * Returns 0 if the pool has never received a donation.
   */
  get_last_donation_at: ({pool_id}: {pool_id: u32}, options?: MethodOptions) => Promise<AssembledTransaction<u64>>

  /**
   * Construct and simulate a is_school_registered transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Check if a school has been registered.
   */
  is_school_registered: ({school}: {school: string}, options?: MethodOptions) => Promise<AssembledTransaction<boolean>>

  /**
   * Construct and simulate a get_application_count transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Get the number of applications submitted to a pool.
   */
  get_application_count: ({pool_id}: {pool_id: u32}, options?: MethodOptions) => Promise<AssembledTransaction<u32>>

  /**
   * Construct and simulate a create_pool_for_school transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Create a new sponsorship pool linked to a registered school.
   */
  create_pool_for_school: ({creator, title, description, goal, school, application_deadline}: {creator: string, title: string, description: string, goal: i128, school: string, application_deadline: u64}, options?: MethodOptions) => Promise<AssembledTransaction<u32>>

  /**
   * Construct and simulate a get_application_status transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Get application status for a student in a pool.
   * 
   * Returns `ApplicationStatus::Pending` if the student has not applied.
   * 
   * # Panics
   * - `ContractError::PoolNotFound` if pool_id is invalid
   */
  get_application_status: ({pool_id, student}: {pool_id: u32, student: string}, options?: MethodOptions) => Promise<AssembledTransaction<ApplicationStatus>>

  /**
   * Construct and simulate a get_crowdfunding_token transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Get the currently configured global crowdfunding token.
   * 
   * # Panics
   * - `"Crowdfunding token not set"` if `set_crowdfunding_token` has never
   * succeeded. This is a plain `.expect()` panic, unlike the typed
   * `ContractError::AdminNotSet` used by `set_crowdfunding_token` for its
   * own admin lookup.
   * 
   * Follow-up (issue #1483): replace the `.expect()` with a typed
   * `ContractError` variant, consistent with `ContractError::AdminNotSet`
   * and `ContractError::SchoolNotRegistered`, and document the new code in
   * `nevo_contract/ERRORS.md`. The panic text is locked in by
   * `test_issue_1483_crowdfunding_token_unset` so that change has to be
   * deliberate.
   */
  get_crowdfunding_token: (options?: MethodOptions) => Promise<AssembledTransaction<string>>

  /**
   * Construct and simulate a set_application_status transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Set application status for a student in a pool.
   * 
   * The status is stored only inside the `Application` record. The
   * transition is validated against the documented state machine
   * (see [`ApplicationStatus`]) and rejected with
   * `ContractError::InvalidStatusTransition` when not permitted.
   */
  set_application_status: ({caller, pool_id, student, status}: {caller: string, pool_id: u32, student: string, status: ApplicationStatus}, options?: MethodOptions) => Promise<AssembledTransaction<null>>

  /**
   * Construct and simulate a set_crowdfunding_token transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Configure the global crowdfunding token.
   * 
   * # Authorization
   * Only the currently configured admin may call this.
   * 
   * # Panics
   * - `ContractError::AdminNotSet` if no admin has been configured
   * - `ContractError::UnauthorizedAdmin` if `admin` does not match the stored admin
   * - `"InvalidTokenAddress"` if token address is invalid (e.g. contract's own address)
   */
  set_crowdfunding_token: ({admin, token}: {admin: string, token: string}, options?: MethodOptions) => Promise<AssembledTransaction<null>>

  /**
   * Construct and simulate a get_saved_pool_metadata transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Get saved description, URL, and image hash metadata.
   * Returns empty strings if the pool exists but has no saved metadata.
   * 
   * # Panics
   * - `ContractError::PoolNotFound` if pool_id is invalid
   */
  get_saved_pool_metadata: ({pool_id}: {pool_id: u32}, options?: MethodOptions) => Promise<AssembledTransaction<readonly [string, string, string]>>

  /**
   * Construct and simulate a create_campaign_with_fee transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Alias for `create_pool_with_fee`.
   */
  create_campaign_with_fee: ({creator, title, description, goal, application_deadline, fee_token}: {creator: string, title: string, description: string, goal: i128, application_deadline: u64, fee_token: string}, options?: MethodOptions) => Promise<AssembledTransaction<u32>>

  /**
   * Construct and simulate a get_application_by_index transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Returns the stored application tuple (app_count, applicant, data) for a given pool and index, if it exists.
   */
  get_application_by_index: ({pool_id, index}: {pool_id: u32, index: u32}, options?: MethodOptions) => Promise<AssembledTransaction<Option<readonly [u32, string, string]>>>

  /**
   * Construct and simulate a get_emergency_withdrawal transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Get the pending emergency withdrawal request for a pool, if any.
   * 
   * Requests are created by [`Contract::request_emergency_withdraw`] and
   * removed by [`Contract::execute_emergency_withdraw`].
   * 
   * # Arguments
   * * `env`     - The contract environment
   * * `pool_id` - The ID of the pool to query
   * 
   * # Returns
   * The stored [`EmergencyWithdrawalRequest`] for the pool.
   * 
   * # Panics
   * - `ContractError::PoolNotFound` if no pool with `pool_id` exists
   * - `ContractError::EmergencyWithdrawalNotRequested` if the pool exists but
   * has no pending emergency withdrawal request
   */
  get_emergency_withdrawal: ({pool_id}: {pool_id: u32}, options?: MethodOptions) => Promise<AssembledTransaction<EmergencyWithdrawalRequest>>

  /**
   * Construct and simulate a execute_emergency_withdraw transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Execute a pending emergency withdrawal after the grace period elapses.
   * 
   * Any caller may invoke this — not only the original requester — once
   * `GRACE_PERIOD_SECS` (24 hours) has passed since the request was stored.
   * Tokens are transferred to `requested_by` and the stored request is removed.
   * 
   * # Panics
   * - `ContractError::EmergencyWithdrawalNotRequested` if no request exists for `pool_id`
   * - `ContractError::GracePeriodNotElapsed` if fewer than `GRACE_PERIOD_SECS` have passed
   */
  execute_emergency_withdraw: ({pool_id}: {pool_id: u32}, options?: MethodOptions) => Promise<AssembledTransaction<null>>

  /**
   * Construct and simulate a get_max_description_length transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Return the maximum allowed length for pool descriptions.
   * 
   * This corresponds to the compile-time constant `MAX_DESCRIPTION_LENGTH`
   * (currently 500 bytes). Off-chain integrators should call this getter
   * rather than hard-coding the value so they remain correct if the constant
   * is ever updated.
   */
  get_max_description_length: (options?: MethodOptions) => Promise<AssembledTransaction<u32>>

  /**
   * Construct and simulate a request_emergency_withdraw transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Request an emergency withdrawal for a pool.
   * 
   * Only the currently configured admin may submit this request. The function
   * stores an `EmergencyWithdrawalRequest` keyed by the pool id, including the
   * token address, amount, ledger timestamp, and the admin who requested it.
   * 
   * # Panics
   * - `ContractError::AdminNotSet` if no admin has been configured
   * - `ContractError::UnauthorizedAdmin` if the caller is not the stored admin
   * - `ContractError::PoolNotFound` if the pool does not exist
   * - `ContractError::PoolIsClosed` if the pool is closed
   * - `ContractError::InvalidPoolState` if the pool is not `Active`
   * - `"EmergencyWithdrawalAlreadyRequested"` if a request already exists for the pool
   */
  request_emergency_withdraw: ({admin, pool_id, token_address, amount}: {admin: string, pool_id: u32, token_address: string, amount: i128}, options?: MethodOptions) => Promise<AssembledTransaction<null>>

  /**
   * Construct and simulate a withdraw_unallocated_funds transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Withdraw surplus funds not locked by active applications.
   * 
   * Locked funds = sum of (approved_amount - amount_claimed) for every
   * application whose status is `Approved` or `Pending`.
   * Surplus = pool.collected - locked_funds.
   * 
   * # Panics
   * - `ContractError::PoolNotFound` if pool_id is invalid
   * - `ContractError::LockedFundsOverflow` if summing locked funds overflows
   * - `ContractError::Insolvency` if locked > collected
   * - `ContractError::NoSurplusToWithdraw` if surplus == 0
   */
  withdraw_unallocated_funds: ({pool_id, token_address}: {pool_id: u32, token_address: string}, options?: MethodOptions) => Promise<AssembledTransaction<null>>

  /**
   * Construct and simulate a setup_application_milestones transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Set application milestones and enforce sum(amounts) == approved_amount.
   * 
   * Issue #1661: milestone totals are validated against the student's
   * `approved_amount` rather than the pool goal, so several students can
   * share one pool. Milestones start unreleased; the linked school must
   * call [`Contract::release_milestone`] before the student can claim.
   * 
   * # Panics
   * - `ContractError::PoolNotFound` if pool_id is invalid
   * - `ContractError::StudentHasNotApplied` if the student never applied
   * - `"Application is not approved"` if the application has not been
   * approved via `approve_application` (Issue #1345)
   * - `ContractError::MilestoneTotalMismatch` if the sum of milestone
   * amounts does not equal the student's approved amount
   */
  setup_application_milestones: ({pool_id, student, milestones}: {pool_id: u32, student: string, milestones: Array<Milestone>}, options?: MethodOptions) => Promise<AssembledTransaction<null>>

  /**
   * Construct and simulate a get_emergency_grace_period_secs transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Return the number of seconds an admin must wait after
   * `request_emergency_withdraw()` before `execute_emergency_withdraw()`
   * will succeed.
   * 
   * This corresponds to the compile-time constant `GRACE_PERIOD_SECS`
   * (currently 86 400 seconds, i.e. 24 hours). Off-chain integrators
   * should call this getter rather than hard-coding the value so they
   * remain correct if the constant is ever updated.
   */
  get_emergency_grace_period_secs: (options?: MethodOptions) => Promise<AssembledTransaction<u64>>

  /**
   * Construct and simulate a get_refund_grace_period_ledgers transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Return the number of ledgers a donor must wait after a pool's deadline
   * before `refund_donation()` will succeed.
   * 
   * This corresponds to the compile-time constant `REFUND_GRACE_PERIOD_LEDGERS`
   * (currently 17 280 ledgers, ≈ 24 hours at a 5-second ledger cadence).
   * Off-chain integrators should call this getter rather than hard-coding the
   * value so they remain correct if the constant is ever updated.
   */
  get_refund_grace_period_ledgers: (options?: MethodOptions) => Promise<AssembledTransaction<u32>>

}
export class Client extends ContractClient {
  static async deploy<T = Client>(
    /** Options for initializing a Client as well as for calling a method, with extras specific to deploying. */
    options: MethodOptions &
      Omit<ContractClientOptions, "contractId"> & {
        /** The hash of the Wasm blob, which must already be installed on-chain. */
        wasmHash: Buffer | string;
        /** Salt used to generate the contract's ID. Passed through to {@link Operation.createCustomContract}. Default: random. */
        salt?: Buffer | Uint8Array;
        /** The format used to decode `wasmHash`, if it's provided as a string. */
        format?: "hex" | "base64";
      }
  ): Promise<AssembledTransaction<T>> {
    return ContractClient.deploy(null, options)
  }
  constructor(public readonly options: ContractClientOptions) {
    super(
      new ContractSpec([ "AAAAAAAAARFEb25hdGUgdG8gYW4gZXhpc3RpbmcgcG9vbC4KCioqTm90ZToqKiBUaGlzIGZ1bmN0aW9uIGRvZXMgKipub3QqKiByZXF1aXJlIGRvbm9yIGF1dGhlbnRpY2F0aW9uIChgZG9ub3IucmVxdWlyZV9hdXRoKClgKSBhbmQgb25seSB1cGRhdGVzIGludGVybmFsIGFjY291bnRpbmcuIEl0IGRvZXMgbm90IHBlcmZvcm0gYSB0b2tlbiB0cmFuc2Zlci4gVXNlIGBkb25hdGVfd2l0aF90b2tlbigpYCBmb3IgdG9rZW4tYmFja2VkIGRvbmF0aW9ucyB0aGF0IGluY2x1ZGUgZG9ub3IgYXV0aC4AAAAAAAAGZG9uYXRlAAAAAAADAAAAAAAAAAdwb29sX2lkAAAAAAQAAAAAAAAABWRvbm9yAAAAAAAAEwAAAAAAAAAGYW1vdW50AAAAAAALAAAAAA==",
        "AAAAAAAAAZ5VcGdyYWRlIHRoZSBjb250cmFjdCdzIFdBU00gY29kZSB0byBgbmV3X3dhc21faGFzaGAuCgpPbmx5IHRoZSBwbGF0Zm9ybSBhZG1pbiAoc2V0IHZpYSBbYENvbnRyYWN0OjpzZXRfYWRtaW5gXSkgbWF5IGNhbGwKdGhpcy4gVGhlIG5ldyBjb2RlIGlzIGluc3RhbGxlZCB3aXRoCmBlbnYuZGVwbG95ZXIoKS51cGRhdGVfY3VycmVudF9jb250cmFjdF93YXNtYCwgYW5kIGEKYENvbnRyYWN0VXBncmFkZWRgIGV2ZW50IGNhcnJ5aW5nIHRoZSBuZXcgaGFzaCBpcyBlbWl0dGVkLgoKIyBQYW5pY3MKLSBgQ29udHJhY3RFcnJvcjo6QWRtaW5Ob3RTZXRgIGlmIG5vIGFkbWluIGhhcyBiZWVuIGNvbmZpZ3VyZWQKLSBgQ29udHJhY3RFcnJvcjo6VW5hdXRob3JpemVkQWRtaW5gIGlmIGBhZG1pbmAgaXMgbm90IHRoZSBzdG9yZWQgYWRtaW4AAAAAAAd1cGdyYWRlAAAAAAIAAAAAAAAABWFkbWluAAAAAAAAEwAAAAAAAAANbmV3X3dhc21faGFzaAAAAAAAA+4AAAAgAAAAAA==",
        "AAAAAAAAAJRSZXR1cm4gdGhlIGN1cnJlbnQgY29udHJhY3QgcmVsZWFzZSB2ZXJzaW9uLgoKVGhlIHZhbHVlIGlzIGJ1bXBlZCBvbiBldmVyeSByZWxlYXNlIHNvIG9mZi1jaGFpbiBjbGllbnRzIGNhbiBkZXRlY3QKd2hpY2ggY29udHJhY3QgYnVpbGQgaXMgZGVwbG95ZWQuAAAAB3ZlcnNpb24AAAAAAAAAAAEAAAAE",
        "AAAAAQAAACVNaWxlc3RvbmUgZm9yIHN0cmVhbWluZyBkaXNidXJzZW1lbnRzAAAAAAAAAAAAAAlNaWxlc3RvbmUAAAAAAAABAAAAAAAAAAZhbW91bnQAAAAAAAs=",
        "AAAAAgAABABQb29sIHN0YXRlIG1hY2hpbmUgZW51bSByZXByZXNlbnRpbmcgdGhlIGxpZmVjeWNsZSBvZiBhIGRvbmF0aW9uIHBvb2wuCgojIFN0YXRlIE1hY2hpbmUKClRoZSBwb29sIHByb2dyZXNzZXMgdGhyb3VnaCBzdGF0ZXMgYXMgZm9sbG93czoKLSAqKkFjdGl2ZSoqIChpbml0aWFsIHN0YXRlKTogUG9vbCBhY2NlcHRzIGRvbmF0aW9ucyBhbmQgYXBwbGljYXRpb25zCi0gKipQYXVzZWQqKjogUG9vbCB0ZW1wb3JhcmlseSBoYWx0ZWQsIGRvbmF0aW9ucyBhbmQgYXBwbGljYXRpb25zIHJlamVjdGVkCi0gKipDb21wbGV0ZWQqKjogRnVuZGluZyBnb2FsIHJlYWNoZWQKLSAqKkNhbmNlbGxlZCoqOiBQb29sIHdhcyBjYW5jZWxsZWQgYnkgc3BvbnNvciBvciBhZG1pbgotICoqRGlzYnVyc2VkKio6IEZ1bmRzIGhhdmUgYmVlbiBkaXN0cmlidXRlZCB0byBhcHByb3ZlZCBzdHVkZW50cwotICoqQ2xvc2VkKio6IFBvb2wgaXMgcGVybWFuZW50bHkgY2xvc2VkLCBubyBmdXJ0aGVyIG9wZXJhdGlvbnMgYWxsb3dlZAoKIyBTdGF0ZSBUcmFuc2l0aW9ucwoKQ3VycmVudCBzdGF0ZSB0cmFuc2l0aW9uIGZ1bmN0aW9uczoKLSBgY3JlYXRlX3Bvb2woKWAgLyBgY3JlYXRlX3Bvb2xfZm9yX3NjaG9vbCgpYDogSW5pdGlhbGl6ZXMgcG9vbCB0byBgQWN0aXZlYAotIGBkb25hdGUoKWA6IE1vdmVzIGFuZCBhY3RpdmUgcG9vbCB0byBHQ0xBU0VfVVJMX0xFTkdUSGAgKDI1NiBieXRlcykKLSBgaW1hZ2VfaGFzaGAgbXVzdCBub3QgZXhjZWVkIGBNQVhfSU1BR0VfSEFTSF9MRU5HVEhgICg2NCBieXRlcykKLSBgc2lnbmVyc2AgbXVzdCBub3QgYmUgZW1wdHkKLSBgcmVxdWlyZWRfc2lnbmF0dXJlc2AgbXVzdCBiZSBncmVhdGVyIHRoYW4gemVybwotIGByZXF1aXJlZF9zaWduYXR1cmVzYCBtdXN0IG5vdCBleGNlZWQgdGhlIG51bWJlciBvZiBzaWduZXJzCi0gQWxsIHNpZ25lcnMgbXVzdCBiZSB1bmlxdWUgKG5vIGR1cGxpY2F0ZXMgYWxsb3dlZCkKCiMgUGFuaWNzCi0gYENvbnRyYWN0RXJyb3I6OlBvb2xOb3RGb3VuZGAgaWYgcG9vbF9pZCBpcyBpbnZhbGlkCi0gYENvbnRyYWN0RXJyb3I6OlBvb2xJc0Nsb3NlZGAgaWYgdGhlIHBvb2wgaGFzIGJlZW4gY2xvc2VkCi0gYENvbnRyYWN0RXJvcjo6SW52YWxpZFBvb2xTdGF0ZWAgaWYgdGhlIHBvb2wgaXMgaW4gQ2FuY2VsbGVkIHN0YXRlCi0gYENvbnRyYWN0RXJyb3I6Ok9ubHlMaW5rZWRTY2hvb2xDYW5BcHByb3ZlYCBpZiB0aGUgcG9vbCBleGlzdHMgYnV0IG5vIHRva2VuIGhhcyBiZWVuIGNsbG9zZWQKLSBgQ29udHJhY3RFcnJvcjo6U3R1ZGVudEhhc05vdEFwcGxpZWRgIGlmIHRoZSBzdHVkZW50IG5ldmVyIGFwcGxpZWQKdG8gdGhlIHBvb2wAAAAAABNhcHByb3ZlX2FwcGxpY2F0aW9uAAAAAAQAAAAAAAAAB3Bvb2xfaWQAAAAABAAAAAAAAAAGc2Nob29sAAAAAAATAAAAAAAAAAdzdHVkZW50AAAAABMAAAAA",
        "AAAAAAAAACZDaGVjayBpZiBhIHNjaG9vbCBoYXMgYmVlbiByZWdpc3RlcmVkLgAAAAAAFGlzX3NjaG9vbF9yZWdpc3RlcmVkAAAAAQAAAAAAAAAGc2Nob29sAAAAAAATAAAAAQAAAAE=",
        "AAAAAAAAADNHZXQgdGhlIG51bWJlciBvZiBhcHBsaWNhdGlvbnMgc3VibWl0dGVkIHRvIGEgcG9vbC4AAAAAFWdldF9hcHBsaWNhdGlvbl9jb3VudAAAAAAAAAEAAAAAAAAAB3Bvb2xfaWQAAAAABAAAAAEAAAAE",
        "AAAAAAAAADxDcmVhdGUgYSBuZXcgc3BvbnNvcnNoaXAgcG9vbCBsaW5rZWQgdG8gYSByZWd
        "AAAAAQAAACVNaWxlc3RvbmUgZm9yIHN0cmVhbWluZyBkaXNidXJzZW1lbnRzAAAAAAAAAAAAAAlNaWxlc3RvbmUAAAAAAAABAAAAAAAAAAZhbW91bnQAAAAAAAs=",
        "AAAAAgAABABQb29sIHN0YXRlIG1hY2hpbmUgZW51bSByZXByZXNlbnRpbmcgdGhlIGxpZmVjeWNsZSBvZiBhIGRvbmF0aW9uIHBvb2wuCgojIFN0YXRlIE1hY2hpbmUKClRoZSBwb29sIHByb2dyZXNzZXMgdGhyb3VnaCBzdGF0ZXMgYXMgZm9sbG93czoKLSAqKkFjdGl2ZSoqIChpbml0aWFsIHN0YXRlKTogUG9vbCBhY2NlcHRzIGRvbmF0aW9ucyBhbmQgYXBwbGljYXRpb25zCi0gKipQYXVzZWQqKjogUG9vbCB0ZW1wb3JhcmlseSBoYWx0ZWQsIGRvbmF0aW9ucyBhbmQgYXBwbGljYXRpb25zIHJlamVjdGVkCi0gKipDb21wbGV0ZWQqKjogRnVuZGluZyBnb2FsIHJlYWNoZWQKLSAqKkNhbmNlbGxlZCoqOiBQb29sIHdhcyBjYW5jZWxsZWQgYnkgc3BvbnNvciBvciBhZG1pbgotICoqRGlzYnVyc2VkKio6IEZ1bmRzIGhhdmUgYmVlbiBkaXN0cmlidXRlZCB0byBhcHByb3ZlZCBzdHVkZW50cwotICoqQ2xvc2VkKio6IFBvb2wgaXMgcGVybWFuZW50bHkgY2xvc2VkLCBubyBmdXJ0aGVyIG9wZXJhdGlvbnMgYWxsb3dlZAoKIyBTdGF0ZSBUcmFuc2l0aW9ucwoKQ3VycmVudCBzdGF0ZSB0cmFuc2l0aW9uIGZ1bmN0aW9uczoKLSBgY3JlYXRlX3Bvb2woKWAgLyBgY3JlYXRlX3Bvb2xfZm9yX3NjaG9vbCgpYDogSW5pdGlhbGl6ZXMgcG9vbCB0byBgQWN0aXZlYAotIGBkb25hdGUoKWA6IE1vdmVzIGFuIGFjdGl2ZSBwb29sIHRvIGBDb21wbGV0ZWRgIHdoZW4gaXQgcmVhY2hlcyBpdHMgZ29hbAotIGBjbG9zZV9wb29sKClgOiBSZXF1aXJlcyBwb29sIHRvIGJlIGBEaXNidXJzZWRgIG9yIGBDYW5jZWxsZWRgIGJlZm9yZSBjbG9zaW5nCgojIFZhbGlkYXRpb24gUnVsZXMKCi0gYGRvbmF0ZSgpYCBvbmx5IGFjY2VwdHMgZG9uYXRpb25zIGlmIHN0YXRlIGlzIGBBY3RpdmVgCi0gYGNsb3NlX3Bvb2woKWAgb25seSBhbGxvd3MgY2xvc2luZyBmcm9tIGBEaXNidXJzZWRgIG9yIGBDYW5jZWxsZWRgIHN0YXRlcwotIFRoZSBtb2NrIHN0YXRlIHNldHRlciBpcyB0aGUgb25seSBwYXRoIGludG8gYERpc2J1cnNlZGAgb3IgYENhbmNlAAAAAAAAAAlQb29sU3RhdGUAAAAAAAAGAAAAAAAAAEBQb29sIGlzIGFjdGl2ZSBhbmQgYWNjZXB0aW5nIGRvbmF0aW9ucyBhbmQgc3R1ZGVudCBhcHBsaWNhdGlvbnMuAAAABkFjdGl2ZQAAAAAAAAAAAERQb29sIGlzIHRlbXBvcmFyaWx5IHBhdXNlZDsgZG9uYXRpb25zIGFuZCBhcHBsaWNhdGlvbnMgYXJlIHJlamVjdGVkLgAAAAZQYXVzZWQAAAAAAAAAAAAeRnVuZGluZyBnb2FsIGhhcyBiZWVuIHJlYWNoZWQuAAAAAAAJQ29tcGxldGVkAAAAAAAAAAAAAElQb29sIGhhcyBiZWVuIGNhbmNlbGxlZCBhbmQgaXMgbm8gbG9uZ2VyIGFjY2VwdGluZyBmdW5kcyBvciBhcHBsaWNhdGlvbnMuAAAAAAAACUNhbmNlbGxlZAAAAAAAAAAAAABNRnVuZHMgaGF2ZSBiZWVuIGRpc3BlcnNlZCB0byBhcHByb3ZlZCBzdHVkZW50czsgbm8gbmV3IGRpc2J1cnNlbWVudHMgYWxsb3dlZC4AAAAAAAAJRGlzYnVyc2VkAAAAAAAAAAAAAEBQb29sIGlzIHBlcm1hbmVudGx5IGNsb3NlZDsgbm8gZnVydGhlciBvcGVyYXRpb25zIGFyZSBwZXJtaXR0ZWQuAAAABkNsb3NlZAAA",
        "AAAAAAAAAEpHZXQgcG9vbCBpbmZvcm1hdGlvbiBhcyBhIHR1cGxlIChpZCwgY3JlYXRvciwgZ29hbCwgY29sbGVjdGVkLCBpc19jbG9zZWQpLgAAAAAACGdldF9wb29sAAAAAQAAAAAAAAAHcG9vbF9pZAAAAAAEAAAAAQAAA+0AAAAGAAAABAAAABMAAAALAAAACwAAAAEAAAAG",
        "AAAAAAAABABTYXZlIG11dGFibGUgcG9vbCBtZXRhZGF0YSBhbmQgaXRzIG11bHRpLXNpZ25hdHVyZSBjb25maWd1cmF0aW9uLgoKVXBkYXRlcyB0aGUgcG9vbCdzIG1ldGFkYXRhIChkZXNjcmlwdGlvbiwgVVJMLCBhbmQgaW1hZ2UgaGFzaCkgYW5kIGNvbmZpZ3VyZXMKdGhlIG11bHRpLXNpZ25hdHVyZSByZXF1aXJlbWVudHMgZm9yIHBvb2wgb3BlcmF0aW9ucy4gT25seSB0aGUgcG9vbCBzcG9uc29yCm1heSBjYWxsIHRoaXMgZnVuY3Rpb24uCgojIENvbnN0cmFpbnRzCi0gYGRlc2NyaXB0aW9uYCBtdXN0IG5vdCBleGNlZWQgYE1BWF9ERVNDUklQVElPTl9MRU5HVEhgICg1MDAgYnl0ZXMpCi0gYHVybGAgbXVzdCBub3QgZXhjZWVkIGBNQVhfVVJMX0xFTkdUSGAgKDI1NiBieXRlcykKLSBgaW1hZ2VfaGFzaGAgbXVzdCBub3QgZXhjZWVkIGBNQVhfSU1BR0VfSEFTSF9MRU5HVEhgICg2NCBieXRlcykKLSBgc2lnbmVyc2AgbXVzdCBub3QgYmUgZW1wdHkKLSBgcmVxdWlyZWRfc2lnbmF0dXJlc2AgbXVzdCBiZSBncmVhdGVyIHRoYW4gemVybwotIGByZXF1aXJlZF9zaWduYXR1cmVzYCBtdXN0IG5vdCBleGNlZWQgdGhlIG51bWJlciBvZiBzaWduZXJzCi0gQWxsIHNpZ25lcnMgbXVzdCBiZSB1bmlxdWUgKG5vIGR1cGxpY2F0ZXMgYWxsb3dlZCkKCiMgUGFuaWNzCi0gYENvbnRyYWN0RXJyb3I6OlBvb2xOb3RGb3VuZGAgaWYgcG9vbF9pZCBpcyBpbnZhbGlkCi0gYCJEZXNjcmlwdGlvbiBleGNlZWRzIG1heGltdW0gbGVuZ3RoImAgaWYgZGVzY3JpcHRpb24gbGVuZ3RoID4gNTAwCi0gYCJVUkwgZXhjZWVkcyBtYXhpbXVtIGxlbmd0aCJgIGlmIHVybCBsZW5ndGggPiAyNTYKLSBgIkltYWdlIGhhc2ggZXhjZWVkcyBtYXhpbXVtIGxlbmd0aCJgIGlmIGltYWdlX2hhc2ggbGVuZ3RoID4gNjQKLSBgIkVtcHR5IHNpZ25lcnMgbGlzdCJgIGlmIHNpZ25lcnMgdmVjdG9yIGlzIGVtcHR5Ci0gYCJaZXJvIHJlcXVpcmVkX3NpZ25hdHVyZXMiYCBpZiByZXF1aXJlZF9zaWduYXR1cmVzIGlzIDAKLSBgInJlcXVpcmVkX3NpZ25hAAAACXNhdmVfcG9vbAAAAAAAAAYAAAAAAAAAB3Bvb2xfaWQAAAAABAAAAAAAAAALZGVzY3JpcHRpb24AAAAAEAAAAAAAAAADdXJsAAAAABAAAAAAAAAACmltYWdlX2hhc2gAAAAAABAAAAAAAAAAE3JlcXVpcmVkX3NpZ25hdHVyZXMAAAAABAAAAAAAAAAHc2lnbmVycwAAAAPqAAAAEwAAAAA=",
        "AAAAAAAAAB9TZXQgdGhlIHBsYXRmb3JtIGFkbWluIGFkZHJlc3MuAAAAAAlzZXRfYWRtaW4AAAAAAAABAAAAAAAAAAVhZG1pbgAAAAAAABMAAAAA",
        "AAAAAQAAAPZUcmFja3MgYSBzdHVkZW50J3MgYXBwcm92ZWQgZnVuZGluZyBhbmQgaG93IG11Y2ggaGFzIGJlZW4gc3RyZWFtZWQgc28gZmFyLgoKYGFtb3VudF9jbGFpbWVkYCBzdGFydHMgYXQgemVybyBhbmQgaW5jcmVtZW50cyB3aXRoIGVhY2ggcGFydGlhbCB3aXRoZHJhd2FsLAphbGxvd2luZyB0aGUgY29udHJhY3QgdG8gZW5mb3JjZSB0aGUgaW52YXJpYW50OgphbW91bnRfY2xhaW1lZCArIG5ld19jbGFpbSA8PSBhcHByb3ZlZF9hbW91bnQAAAAAAAAAAAALQXBwbGljYXRpb24AAAAABgAAAHRSdW5uaW5nIHRvdGFsIG9mIGZ1bmRzIGFscmVhZHkgZGlzYnVyc2VkIHRvIHRoZSBzdHVkZW50LgpTdGFydHMgYXQgMDsgaW5jcmVtZW50ZWQgb24gZXZlcnkgc3VjY2Vzc2Z1bCBwYXJ0aWFsIGNsYWltLgAAAA5hbW91bnRfY2xhaW1lZAAAAAAACwAAAAAAAAAQYXBwbGljYXRpb25fZGF0YQAAABAAAABDVGhlIHRvdGFsIGFtb3VudCB0aGUgc3R1ZGVudCBpcyBhcHByb3ZlZCB0byByZWNlaXZlIGZyb20gdGhpcyBwb29sLgAAAAAPYXBwcm92ZWRfYW1vdW50AAAAAAsAAAAAAAAAB3Bvb2xfaWQAAAAABAAAAAAAAAAGc3RhdHVzAAAAAAfQAAAAEUFwcGxpY2F0aW9uU3RhdHVzAAAAAAAAAAAAAAdzdHVkZW50AAAAABM=",
        "AAAAAAAAABZDbG9zZSBhIGRvbmF0aW9uIHBvb2wuAAAAAAAKY2xvc2VfcG9vbAAAAAAAAQAAAAAAAAAHcG9vbF9pZAAAAAAEAAAAAA==",
        "AAAAAAAABABDbGFpbSBmdW5kczogYWxsb3dzIGFuIGFwcHJvdmVkIHN0dWRlbnQgdG8gcmVjZWl2ZSBhIHBhcnRpYWwgb3IgZnVsbApkaXNidXJzZW1lbnQgZnJvbSBhIHBvb2wuCgpVc2VzIGBBcHBsaWNhdGlvbmAgdG8gcGVyc2lzdCBgYW1vdW50X2NsYWltZWRgIGFjcm9zcyBjYWxscywgZW5hYmxpbmcKc3RyZWFtZWQgLyBtaWxlc3RvbmUtYmFzZWQgd2l0aGRyYXdhbHMgd2hlcmUgdGhlIHN0dWRlbnQgZHJhd3MgZG93bgp0aGVpciBhcHByb3ZlZCBhbGxvY2F0aW9uIGluY3JlbWVudGFsbHkuCgojIEFyZ3VtZW50cwoqIGBlbnZgICAgICAgICAgICAtIFRoZSBjb250cmFjdCBlbnZpcm9ubWVudAoqIGBzdHVkZW50YCAgICAgICAtIFRoZSBzdHVkZW50IGFkZHJlc3MgcmVjZWl2aW5nIGZ1bmRzIChtdXN0IGF1dGhvcml6ZSkKKiBgcG9vbF9pZGAgICAgICAgLSBUaGUgSUQgb2YgdGhlIHBvb2wgdG8gY2xhaW0gZnJvbQoqIGBjbGFpbV9hbW91bnRgICAtIFRoZSBhbW91bnQgdG8gY2xhaW0gdGhpcyBjYWxsIChtdXN0IGJlID4gMCkKKiBgdG9rZW5fYWRkcmVzc2AgLSBUaGUgdG9rZW4gdXNlZCBmb3IgdGhlIHRyYW5zZmVyCgojIFBhbmljcwotIGBDb250cmFjdEVycm9yOjpJbnZhbGlkQ2xhaW1BbW91bnRgIGlmIGBjbGFpbV9hbW91bnQgPD0gMGAKLSBgQ29udHJhY3RFcnJvcjo6QXBwbGljYXRpb25TdGF0dXNOb3RGb3VuZGAgaWYgbm8gc3RhdHVzIGhhcyBiZWVuIHNldAotIGBDb250cmFjdEVycm9yOjpBcHBsaWNhdGlvbk5vdEFwcHJvdmVkYCBpZiBzdGF0dXMgIT0gIkFwcHJvdmVkIgotIGBDb250cmFjdEVycm9yOjpQb29sSXNDbG9zZWRgIGlmIHRoZSBwb29sIGlzIGNsb3NlZAotIGBDb250cmFjdEVycm9yOjpJbnZhbGlkUG9vbFN0YXRlYCBpZiB0aGUgcG9vbCBpcyBjYW5jZWxsZWQgb3IgZGlzYnVyc2VkCi0gYENvbnRyYWN0RXJyb3I6Ok92ZXJkcmF3QXR0ZW1wdGAgaWYgdGhlIGNsYWltIGV4Y2VlZHMgdGhlIHBvb2wncyB1bmNsYWltZWQgZnVuZHMKLSBgQ29udHJhY3RFcnJvcjo6VG9rZW5UcmFuc2ZlAAAAC2NsYWltX2Z1bmRzAAAAAAQAAAAAAAAAB3N0dWRlbnQAAAAAEwAAAAAAAAAHcG9vbF9pZAAAAAAEAAAAAAAAAAxjbGFpbV9hbW91bnQAAAALAAAAAAAAAA10b2tlbl9hZGRyZXNzAAAAAAAAEwAAAAA=",
        "AAAAAAAAAUxDcmVhdGUgYSBuZXcgZG9uYXRpb24gLyBzcG9uc29yc2hpcCBwb29sLgoKIyBBdXRob3JpemF0aW9uClRoaXMgZnVuY3Rpb24gZG9lcyAqKm5vdCoqIHJlcXVpcmUgdGhlIGBjcmVhdG9yYCBhZGRyZXNzIHRvIGF1dGhvcml6ZSB0aGUKY2FsbCAoYGNyZWF0b3IucmVxdWlyZV9hdXRoKClgIGlzIG5ldmVyIGNhbGxlZCkuIEFueSBhZGRyZXNzIGNhbiBjcmVhdGUKYSBwb29sICJhcyIgYW55IG90aGVyIGFkZHJlc3MuIEZvciBhdXRob3JpemF0aW9uLCB1c2UKW2BjcmVhdGVfcG9vbF9mb3Jfc2Nob29sYF0gd2hpY2ggdmFsaWRhdGVzIHRoYXQgdGhlIGNhbGxlciBpcyBhdXRob3JpemVkLgAAAAtjcmVhdGVfcG9vbAAAAAAFAAAAAAAAAAdjcmVhdG9yAAAAABMAAAAAAAAABXRpdGxlAAAAAAAAEAAAAAAAAAALZGVzY3JpcHRpb24AAAAAEAAAAAAAAAAEZ29hbAAAAAsAAAAAAAAAFGFwcGxpY2F0aW9uX2RlYWRsaW5lAAAABgAAAAEAAAAE",
        "AAAAAAAAAEJSZXR1cm5zIHRydWUgaWYgdGhlIHN0dWRlbnQgaGFzIGFscmVhZHkgYXBwbGllZCB0byB0aGUgZ2l2ZW4gcG9vbC4AAAAAAAtoYXNfYXBwbGllZAAAAAACAAAAAAAAAAdwb29sX2lkAAAAAAQAAAAAAAAAB3N0dWRlbnQAAAAAEwAAAAEAAAAB",
        "AAAABAAAAQRBbGwgY29udHJhY3QtbGV2ZWwgZXJyb3IgY29uZGl0aW9ucywgZW5jb2RlZCBhcyBYRFIgZm9yIG9mZi1jaGFpbiBjYWxsZXJzLgoKVXNlIGBlbnYucGFuaWNfd2l0aF9lcnJvcihDb250cmFjdEVycm9yOjpWYXJpYW50KWAgaW5zdGVhZCBvZgpgcGFuaWMhKCJzdHJpbmcgbGl0ZXJhbCIpYCBmb3IgdGhlc2UgY29uZGl0aW9ucyBzbyB0aGF0IHRoZSBlcnJvciBpcwpzdGFibGUgYWNyb3NzIGNvbnRyYWN0IHZlcnNpb25zIGFuZCBtYWNoaW5lLXJlYWRhYmxlLgAAAAAAAAANQ29udHJhY3RFcnJvcgAAAAAAACcAAAAxUG9vbCB3aXRoIHRoZSBnaXZlbiBJRCBkb2VzIG5vdCBleGlzdCBpbiBzdG9yYWdlLgAAAAAAAAxQb29sTm90Rm91bmQAAAABAAAANVBvb2wgaXMgbm90IGluIHRoZSBzdGF0ZSByZXF1aXJlZCBmb3IgdGhpcyBvcGVyYXRpb24uAAAAAAAAEEludmFsaWRQb29sU3RhdGUAAAACAAAAKENhbGxlciBpcyBub3QgdGhlIHN0b3JlZCBwbGF0Zm9ybSBhZG1pbi4AAAARVW5hdXRob3JpemVkQWRtaW4AAAAAAAADAAAANk9wZXJhdGlvbiByZWplY3RlZCBiZWNhdXNlIHRoZSBwb29sIGlzIGFscmVhZHkgY2xvc2VkLgAAAAAADFBvb2xJc0Nsb3NlZAAAAAQAAAA7U3R1ZGVudCBoYXMgYWxyZWFkeSBzdWJtaXR0ZWQgYW4gYXBwbGljYXRpb24gZm9yIHRoaXMgcG9vbC4AAAAAFER1cGxpY2F0ZUFwcGxpY2F0aW9uAAAABQAAACVTdHVkZW50IGhhcyBub3QgYXBwbGllZCB0byB0aGlzIHBvb2wuAAAAAAAAFFN0dWRlbnRIYXNOb3RBcHBsaWVkAAAABgAAADxPbmx5IHRoZSBzY2hvb2wgbGlua2VkIHRvIHRoZSBwb29sIG1heSBhcHByb3ZlIGFwcGxpY2F0aW9ucy4AAAAaT25seUxpbmtlZFNjaG9vbENhbkFwcHJvdmUAAAAAAAcAAABFUG9vbCBtdXN0IGJlIGluIERpc2J1cnNlZCBvciBDYW5jZWxsZWQgc3RhdGUgYmVmb3JlIGl0IGNhbiBiZSBjbG9zZWQuAAAAAAAAGlBvb2xOb3REaXNidXJzZWRPclJlZnVuZGVkAAAAAAAIAAAAME5vIGFkbWluIGFkZHJlc3MgaGFzIGJlZW4gY29uZmlndXJlZCBpbiBzdG9yYWdlLgAAAAtBZG1pbk5vdFNldAAAAAAJAAAAMFRoZXJlIGFyZSBubyBhY2N1bXVsYXRlZCBwcm90b2NvbCBmZWVzIHRvIGNsYWltLgAAAA9Ob1VuY2xhaW1lZEZlZXMAAAAACgAAACVGZWUgdmFsdWUgaXMgaW52YWxpZCAoZS5nLiBuZWdhdGl2ZSkuAAAAAAAACkludmFsaWRGZWUAAAAAAAsAAAA/UG9vbCBkZWFkbGluZSBoYXMgbm90IHlldCBwYXNzZWQgKG9yIGdyYWNlIHBlcmlvZCBub3QgZWxhcHNlZCkuAAAAAA5Qb29sTm90RXhwaXJlZAAAAAAADAAAADpEb25vciBoYXMgbm8gcmVjb3JkZWQgY29udHJpYnV0aW9uIGluIHRoaXMgcG9vbCB0byByZWZ1bmQuAAAAAAAWTm9Db250cmlidXRpb25Ub1JlZnVuZAAAAAAADQAAADNTY2hvb2wgYWRkcmVzcyBoYXMgbm90IGJlZW4gcmVnaXN0ZXJlZCBieSBhbiBhZG1pbi4AAAAAE1NjaG9vbE5vdFJlZ2lzdGVyZWQAAAAADgAAABpQb29sIGhhcyBubyBsaW5rZWQgc2Nob29sLgAAAAAAFVBvb2xIYXNOb0xpbmtlZFNjaG9vbAAAAAAAAA8AAAA4UG9vbCBoYXMgYWxyZWFkeSBiZWVuIGNsb3NlZCBhbmQgY2Fubm90IGJlIGNsb3NlZCBhZ2Fpbi4AAAARUG9vbEFscmVhZHlDbG9zZWQAAAAAAAAQAAAAGVBvb2wgdGl0bGUvbmFtZSBpcyBlbXB0eS4AAAAAAAAPSW52YWxpZFBvb2xOYW1lAAAAABEAAAAaUG9vbCBmdW5kaW5nIGdvYWwgaXMgemVyby4AAAAAABFJbnZhbGlkUG9vbFRhcmdldAAAAAAAABIAAAA5UG9vbCBhcHBsaWNhdGlvbiBkZWFkbGluZSBpcyB6ZXJvIG9yIGFscmVhZHkgaW4gdGhlIHBhc3QuAAAAAAAAE0ludmFsaWRQb29sRGVhZGxpbmUAAAAAEwAAAD9Eb25hdGlvbiBhdHRlbXB0ZWQgYXQgb3IgYWZ0ZXIgdGhlIHBvb2wncyBhcHBsaWNhdGlvbiBkZWFkbGluZS4AAAAAD0NhbXBhaWduRXhwaXJlZAAAAAAUAAAANE5vIGVtZXJnZW5jeSB3aXRoZHJhd2FsIHJlcXVlc3QgZXhpc3RzIGZvciB0aGUgcG9vbC4AAAAfRW1lcmdlbmN5V2l0aGRyYXdhbE5vdFJlcXVlc3RlZAAAAAAVAAAANkVtZXJnZW5jeSB3aXRoZHJhd2FsIGdyYWNlIHBlcmlvZCBoYXMgbm90IHlldCBlbGFwc2VkLgAAAAAAFUdyYWNlUGVyaW9kTm90RWxhcHNlZAAAAAAAABYAAAAhQ2xhaW0gYW1vdW50IGlzIHplcm8gb3IgbmVnYXRpdmUuAAAAAAAAEkludmFsaWRDbGFpbUFtb3VudAAAAAAAFwAAADdTdHVkZW50IGhhcyBubyBhcHBsaWNhdGlvbiBzdGF0dXMgcmVjb3JkIGZvciB0aGlzIHBvb2wuAAAAABlBcHBsaWNhdGlvblN0YXR1c05vdEZvdW5kAAAAAAAAGAAAAEFBcHBsaWNhdGlvbiBzdGF0dXMgaXMgbm90ICJBcHByb3ZlZCIsIHNvIGZ1bmRzIGNhbm5vdCBiZSBjbGFpbWVkLgAAAAAAABZBcHBsaWNhdGlvbk5vdEFwcHJvdmVkAAAAAAAZAAAAPUNsYWltIHdvdWxkIGV4Y2VlZCB0aGUgY29sbGVjdGVkIGZ1bmRzIGF2YWlsYWJsZSB0byB0aGUgcG9vbC4AAAAAAAAPT3ZlcmRyYXdBdHRlbXB0AAAAABoAAAA1RG9uYXRpb24gYW1vdW50IG11c3QgYmUgcG9zaXRpdmUgKGdyZWF0ZXIgdGhhbiB6ZXJvKS4AAAAAAAANSW52YWxpZEFtb3VudAAAAAAAABsAAAA5VG9rZW4gYWRkcmVzcyBkb2VzIG5vdCBtYXRjaCB0aGUgcG9vbCdzIGNvbmZpZ3VyZWQgdG9rZW4uAAAAAAAAE1Rva2VuVHJhbnNmZXJGYWlsZWQAAAAAHAAAADhUb2tlbiBhZGRyZXNzIGlzIGludmFsaWQgKGUuZy4sIGNvbnRyYWN0J3Mgb3duIGFkZHJlc3MpLgAAABNJbnZhbGlkVG9rZW5BZGRyZXNzAAAAAB0AAAA9VGhlIHJlcXVlc3RlZCBhcHBsaWNhdGlvbiBzdGF0dXMgdHJhbnNpdGlvbiBpcyBub3QgcGVybWl0dGVkLgAAAAAAABdJbnZhbGlkU3RhdHVzVHJhbnNpdGlvbgAAAAAeAAAARVRoZSByZWZ1bmQgZGVhZGxpbmUgd291bGQgcHJlY2VkZSB0aGUgZnVuZGluZyAoYXBwbGljYXRpb24pIGRlYWRsaW5lLgAAAAAAABVJbnZhbGlkUmVmdW5kRGVhZGxpbmUAAAAAAAAfAAAAXkEgbW9uZXRhcnkgYW1vdW50IGNvdWxkIG5vdCBiZSBjb252ZXJ0ZWQgd2l0aG91dCBsb3NzIChlLmcuIGEgdmFsdWUKb3V0c2lkZSB0aGUgYGkxMjhgIHJhbmdlKS4AAAAAAA5BbW91bnRPdmVyZmxvdwAAAAAAIgAAAD1NaWxlc3RvbmUgdG90YWwgZG9lcyBub3QgbWF0Y2ggdGhlIHN0dWRlbnQncyBhcHByb3ZlZCBhbW91bnQuAAAAAAAAFk1pbGVzdG9uZVRvdGFsTWlzbWF0Y2gAAAAAACMAAAA9Q2xhaW0gd291bGQgZXhjZWVkIHRoZSB0b3RhbCBhbW91bnQgcmVsZWFzZWQgZm9yIHRoZSBzdHVkZW50LgAAAAAAABVNaWxlc3RvbmVzTm90UmVsZWFzZWQAAAAAAAAgAAAARUEgQ2FuY2VsbGVkIHBvb2wgc3RpbGwgaG9sZHMgZG9ub3IgZnVuZHMgdGhhdCBtdXN0IGJlIHJlZnVuZGVkIGZpcnN0LgAAAAAAABZQb29sSGFzVW5yZWZ1bmRlZEZ1bmRzAAAAAAAhAAAAT0FyaXRobWV0aWMgb3ZlcmZsb3cgd2hpbGUgc3VtbWluZyBsb2NrZWQgZnVuZHMgaW4KYHdpdGhkcmF3X3VuYWxsb2NhdGVkX2Z1bmRzYC4AAAAAE0xvY2tlZEZ1bmRzT3ZlcmZsb3cAAAAAJAAAAEZBIHBvb2wncyBsb2NrZWQgKGFwcHJvdmVkICsgcGVuZGluZykgZnVuZHMgZXhjZWVkIGl0cyBjb2xsZWN0ZWQgdG90YWwuAAAAAAAKSW5zb2x2ZW5jeQAAAAAAJQAAAEhgd2l0aGRyYXdfdW5hbGxvY2F0ZWRfZnVuZHNgIGNhbGxlZCB3aGVuIG5vIHVuYWxsb2NhdGVkIHN1cnBsdXMgcmVtYWlucy4AAAATTm9TdXJwbHVzVG9XaXRoZHJhdwAAAAAmAAAAAAAAABdDcm93ZGZ1bmRpbmdUb2tlbk5vdFNldAAAAAAn",
        "AAAAAAAAAjdTdHVkZW50IGFwcGxpZXMgdG8gYSBzY2hvb2wtbGlua2VkIHBvb2wuCgpSZWNvcmRzIGEgc3R1ZGVudCdzIGFwcGxpY2F0aW9uIHRvIGEgcG9vbC4gVGhlIHBvb2wgbXVzdCBiZSBpbiBBY3RpdmUgc3RhdGUKYW5kIG5vdCBjbG9zZWQuIEEgc3R1ZGVudCBtYXkgb25seSBhcHBseSBvbmNlIHBlciBwb29sOyBkdXBsaWNhdGUgYXBwbGljYXRpb25zCmFyZSByZWplY3RlZC4KCiMgUGFuaWNzCi0gYENvbnRyYWN0RXJyb3I6OlBvb2xOb3RGb3VuZGAgaWYgcG9vbF9pZCBpcyBpbnZhbGlkCi0gYENvbnRyYWN0RXJyb3I6OlBvb2xJc0Nsb3NlZGAgaWYgdGhlIHBvb2wgaGFzIGJlZW4gY2xvc2VkCi0gYENvbnRyYWN0RXJyb3I6OkludmFsaWRQb29sU3RhdGVgIGlmIHRoZSBwb29sIGlzIG5vdCBpbiBBY3RpdmUgc3RhdGUKLSBgQ29udHJhY3RFcnJvcjo6RHVwbGljYXRlQXBwbGljYXRpb25gIGlmIHRoZSBzdHVkZW50IGhhcyBhbHJlYWR5IGFwcGxpZWQgdG8gdGhpcyBwb29sCi0gYENvbnRyYWN0RXJyb3I6OkNhbXBhaWduRXhwaXJlZGAgaWYgdGhlIGFwcGxpY2F0aW9uIGRlYWRsaW5lIGhhcyBwYXNzZWQAAAAADWFwcGx5X3RvX3Bvb2wAAAAAAAADAAAAAAAAAAdwb29sX2lkAAAAAAQAAAAAAAAAB3N0dWRlbnQAAAAAEwAAAAAAAAAQYXBwbGljYXRpb25fZGF0YQAAABAAAAAA",
        "AAAAAAAAACJHZXQgc3R1ZGVudCBtaWxlc3RvbmVzIGZvciBhIHBvb2wuAAAAAAAOZ2V0X21pbGVzdG9uZXMAAAAAAAIAAAAAAAAAB3Bvb2xfaWQAAAAABAAAAAAAAAAHc3R1ZGVudAAAAAATAAAAAQAAA+oAAAfQAAAACU1pbGVzdG9uZQAAAA==",
        "AAAAAAAAAB5HZXQgdGhlIHRvdGFsIG51bWJlciBvZiBwb29scy4AAAAAAA5nZXRfcG9vbF9jb3VudAAAAAAAAAAAAAEAAAAE",
        "AAAAAAAAAapHZXQgdGhlIGN1cnJlbnQgbGlmZWN5Y2xlIHN0YXRlIG9mIGEgcG9vbC4KClVubGlrZSBbYENvbnRyYWN0OjpnZXRfcG9vbGBdLCB3aGljaCBvbWl0cyB0aGUgc3RhdGUsIHRoaXMgZ2V0dGVyIGV4cG9zZXMKdGhlIHBvb2wncyBbYFBvb2xTdGF0ZWBdIChBY3RpdmUsIFBhdXNlZCwgQ29tcGxldGVkLCBDYW5jZWxsZWQsIERpc2J1cnNlZApvciBDbG9zZWQpIGRpcmVjdGx5LgoKIyBBcmd1bWVudHMKKiBgZW52YCAgICAgLSBUaGUgY29udHJhY3QgZW52aXJvbm1lbnQKKiBgcG9vbF9pZGAgLSBUaGUgSUQgb2YgdGhlIHBvb2wgdG8gcXVlcnkKCiMgUmV0dXJucwpUaGUgcG9vbCdzIGN1cnJlbnQgW2BQb29sU3RhdGVgXS4KCiMgUGFuaWNzCi0gYENvbnRyYWN0RXJyb3I6OlBvb2xOb3RGb3VuZGAgaWYgbm8gcG9vbCB3aXRoIGBwb29sX2lkYCBleGlzdHMAAAAAAA5nZXRfcG9vbF9zdGF0ZQAAAAAAAQAAAAAAAAAHcG9vbF9pZAAAAAAEAAAAAQAAB9AAAAAJUG9vbFN0YXRlAAAA",
        "AAAAAAAAAahHZXQgdGhlIHRva2VuIGFkZHJlc3MgY29uZmlndXJlZCBmb3IgYSBwb29sIHZpYSBbYENvbnRyYWN0OjpzZXRfcG9vbF90b2tlbmBdLgoKIyBBcmd1bWVudHMKKiBgZW52YCAgICAgLSBUaGUgY29udHJhY3QgZW52aXJvbm1lbnQKKiBgcG9vbF9pZGAgLSBUaGUgSUQgb2YgdGhlIHBvb2wgdG8gcXVlcnkKCiMgUmV0dXJucwpUaGUgYEFkZHJlc3NgIG9mIHRoZSB0b2tlbiBhY2NlcHRlZCBieSB0b2tlbi1iYWNrZWQgZG9uYXRpb25zIGZvciB0aGUgcG9vbC4KCiMgUGFuaWNzCi0gYENvbnRyYWN0RXJyb3I6OlBvb2xOb3RGb3VuZGAgaWYgbm8gcG9vbCB3aXRoIGBwb29sX2lkYCBleGlzdHMKLSBgQ29udHJhY3RFcnJvcjo6UG9vbE5vdEZvdW5kYCBpZiB0aGUgcG9vbCBleGlzdHMgYnV0IG5vIHRva2VuIGhhcyBiZWVuCmNvbmZpZ3VyZWQgZm9yIGl0AAAADmdldF9wb29sX3Rva2VuAAAAAAABAAAAAAAAAAdwb29sX2lkAAAAAAQAAAABAAAAEw==",
        "AAAAAAAAAAAAAAAOc2V0X3Bvb2xfc3RhdGUAAAAAAAIAAAAAAAAAB3Bvb2xfaWQAAAAABAAAAAAAAAAFc3RhdGUAAAAAAAfQAAAACVBvb2xTdGF0ZQAAAAAAAAA=",
        "AAAAAAAAAEJDb25maWd1cmUgdGhlIHRva2VuIGFjY2VwdGVkIGJ5IHRva2VuLWJhY2tlZCBkb25hdGlvbnMgZm9yIGEgcG9vbC4AAAAAAA5zZXRfcG9vbF90b2tlbgAAAAAAAgAAAAAAAAAHcG9vbF9pZAAAAAAEAAAAAAAAAA10b2tlbl9hZGRyZXNzAAAAAAAAEwAAAAA=",
        "AAAAAAAAAHNHZXQgdGhlIGZ1bGwgQXBwbGljYXRpb24gcmVjb3JkIGZvciBhIHN0dWRlbnQgaW4gYSBwb29sLgpSZXR1cm5zIGBOb25lYCBpZiB0aGUgc3R1ZGVudCBoYXMgbm90IGFwcGxpZWQgdG8gdGhlIHBvb2wuAAAAAA9nZXRfYXBwbGljYXRpb24AAAAAAgAAAAAAAAAHcG9vbF9pZAAAAAAEAAAAAAAAAAdzdHVkZW50AAAAABMAAAABAAAD6AAAB9AAAAALQXBwbGljYXRpb24A",
        "AAAAAAAAACtHZXQgdGhlIG51bWJlciBvZiB1bmlxdWUgZG9ub3JzIGZvciBhIHBvb2wuAAAAAA9nZXRfZG9ub3JfY291bnQAAAAAAQAAAAAAAAAHcG9vbF9pZAAAAAAEAAAAAQAAAAQ=",
        "AAAAAAAAACBHZXQgdGhlIHNjaG9vbCBsaW5rZWQgdG8gYSBwb29sLgAAAA9nZXRfcG9vbF9zY2hvb2wAAAAAAQAAAAAAAAAHcG9vbF9pZAAAAAAEAAAAAQAAABM=",
        "AAAAAAAAA61SZWZ1bmQgYSBkb25vcidzIGNvbnRyaWJ1dGlvbiBmcm9tIGFuIGV4cGlyZWQgcG9vbC4KCklzc3VlICMxNjY0OiBsZWRnZXIgc2VxdWVuY2UgaXMgdGhlIHNpbmdsZSB0aW1lIGJhc2UuIFRoZSBlZmZlY3RpdmUKcmVmdW5kIGRlYWRsaW5lIGlzIHRoZSBleHBsaWNpdCBgcG9vbF9kZWFkbGluZWAgaWYgc2V0LCBvdGhlcndpc2UgdGhlCnBvb2wncyBmdW5kaW5nIGRlYWRsaW5lIHBsdXMgYFJFRlVORF9HUkFDRV9QRVJJT0RfTEVER0VSU2AsIHNvIGV2ZXJ5CnBvb2wgaXMgcmVmdW5kYWJsZS4KCkEgcmVmdW5kIGlzIG9ubHkgcGVybWl0dGVkIHdoZW4gQUxMIG9mIHRoZSBmb2xsb3dpbmcgaG9sZDoKMS4gVGhlIGN1cnJlbnQgbGVkZ2VyIGlzIHN0cmljdGx5IGFmdGVyIHRoZSBlZmZlY3RpdmUgZGVhZGxpbmUuCjIuIFRoZSBncmFjZSBwZXJpb2QgaGFzIGVsYXBzZWQKKGBjdXJyZW50X2xlZGdlciA+PSBkZWFkbGluZSArIFJFRlVORF9HUkFDRV9QRVJJT0RfTEVER0VSU2ApLgozLiBUaGUgcG9vbCBpcyBvcGVuIGFuZCBubyBzdHVkZW50IGZ1bmRzIGhhdmUgYmVlbiBkaXNidXJzZWQuCgojIFBhbmljcwotIGBDb250cmFjdEVycm9yOjpQb29sTm90Rm91bmRgIGlmIHBvb2xfaWQgaXMgaW52YWxpZAotIGBDb250cmFjdEVycm9yOjpQb29sSXNDbG9zZWRgIGlmIHRoZSBwb29sIGlzIGNsb3NlZAotIGBDb250cmFjdEVycm9yOjpJbnZhbGlkUG9vbFN0YXRlYCBpZiB0aGUgcG9vbCBpcyBkaXNidXJzZWQgb3IgYSBzdHVkZW50IGhhcyBjbGFpbWVkIGZ1bmRzCi0gYENvbnRyYWN0RXJyb3I6OlBvb2xOb3RFeHBpcmVkYCBpZiB0aGUgZGVhZGxpbmUgaGFzIG5vdCBwYXNzZWQgKG9yIGdyYWNlIG5vdCBlbGFwc2VkKQotIGBDb250cmFjdEVycm9yOjpOb0NvbnRyaWJ1dGlvblRvUmVmdW5kYCBpZiB0aGUgZG9ub3IgaGFzIG5vIHJlY29yZGVkIGNvbnRyaWJ1dGlvbgAAAAAAAA9yZWZ1bmRfZG9uYXRpb24AAAAAAwAAAAAAAAAHcG9vbF9pZAAAAAAEAAAAAAAAAAVkb25vcgAAAAAAABMAAAAAAAAADXRva2VuX2FkZHJlc3MAAAAAAAATAAAAAA==",
        "AAAAAAAAAYFSZWdpc3RlciBhIHNjaG9vbCdzIG9uLWNoYWluIGlkZW50aXR5IG1hcHBpbmcuCgpPbmx5IHRoZSByb290IHByb3RvY29sIGFkbWluIChzZXQgdmlhIFtgQ29udHJhY3Q6OnNldF9hZG1pbmBdKSBtYXkgY2FsbAp0aGlzLiBUaGUgYG1ldGFkYXRhX2hhc2hgIGlzIGEgMzItYnl0ZSBkaWdlc3Qgb2YgdGhlIGFjY3JlZGl0ZWQgYm9keSdzCm9mZi1jaGFpbiBtZXRhZGF0YSBhbmQgaXMgd3JpdHRlbiB0byBwZXJzaXN0ZW50IGxlZGdlciBzdG9yYWdlIGtleWVkIGJ5CmBzY2hvb2xfYWRkcmAuIFJlZ2lzdGVyaW5nIGFuIGFscmVhZHktcmVnaXN0ZXJlZCBzY2hvb2wgb3ZlcndyaXRlcyBpdHMKbWV0YWRhdGEgaGFzaCwgYWxsb3dpbmcgZWZmaWNpZW50IGluLXBsYWNlIHVwZGF0ZXMuAAAAAAAAD3JlZ2lzdGVyX3NjaG9vbAAAAAACAAAAAAAAAAtzY2hvb2xfYWRkcgAAAAATAAAAAAAAAA1tZXRhZGF0YV9oYXNoAAAAAAAD7gAAACAAAAAA",
        "AAAAAgAAAaJMaWZlY3ljbGUgc3RhdHVzIG9mIGEgc3R1ZGVudCdzIGFwcGxpY2F0aW9uIHRvIGEgcG9vbC4KCiMgU3RhdGUgTWFjaGluZQoKLSBgUGVuZGluZ2AgKGluaXRpYWwgc3RhdGUsIHNldCBieSBgYXBwbHlfdG9fcG9vbGApCi0gYFBlbmRpbmcgLT4gQXBwcm92ZWRgIChzY2hvb2wvYWRtaW4gYXBwcm92ZXMpCi0gYFBlbmRpbmcgLT4gUmVqZWN0ZWRgIChzY2hvb2wvYWRtaW4gcmVqZWN0cykKLSBgQXBwcm92ZWQgLT4gUmV2b2tlZGAgKG9ubHkgd2hpbGUgYGFtb3VudF9jbGFpbWVkID09IDBgKQotIGBSZWplY3RlZCAtPiBBcHByb3ZlZGAgKHJlLWFwcHJvdmFsIGJ5IHRoZSBzY2hvb2wvYWRtaW4pCgpBbnkgb3RoZXIgdHJhbnNpdGlvbiBpcyByZWplY3RlZCB3aXRoCmBDb250cmFjdEVycm9yOjpJbnZhbGlkU3RhdHVzVHJhbnNpdGlvbmAuAAAAAAAAAAAAEUFwcGxpY2F0aW9uU3RhdHVzAAAAAAAABAAAAAAAAAArQXBwbGljYXRpb24gc3VibWl0dGVkLCBhd2FpdGluZyBhIGRlY2lzaW9uLgAAAAAHUGVuZGluZwAAAAAAAAAAMkFwcGxpY2F0aW9uIGFwcHJvdmVkOyB0aGUgc3R1ZGVudCBtYXkgY2xhaW0gZnVuZHMuAAAAAAAIQXBwcm92ZWQAAAAAAAAANkFwcGxpY2F0aW9uIHJlamVjdGVkOyB0aGUgc3R1ZGVudCBtYXkgbm90IGNsYWltIGZ1bmRzLgAAAAAACFJlamVjdGVkAAAAAAAAAFtQcmV2aW91c2x5IGFwcHJvdmVkIGFwcGxpY2F0aW9uIHdob3NlIGFwcHJvdmFsIHdhcyB3aXRoZHJhd24KYmVmb3JlIGFueSBmdW5kcyB3ZXJlIGNsYWltZWQuAAAAAAdSZXZva2VkAA==",
        "AAAAAAAAAEJHZXQgdGhlIHRvdGFsIGNvbnRyaWJ1dGlvbiBvZiBhIHNwZWNpZmljIGRvbm9yIHRvIGEgc3BlY2lmaWMgcG9vbC4AAAAAABBnZXRfY29udHJpYnV0aW9uAAAAAgAAAAAAAAAHcG9vbF9pZAAAAAAEAAAAAAAAAAVkb25vcgAAAAAAABMAAAABAAAACw==",
        "AAAAAAAAAEZHZXQgdGhlIGN1cnJlbnQgcG9vbCBjcmVhdGlvbiBmZWUuClJldHVybnMgYDBgIGlmIG5vIGZlZSBoYXMgYmVlbiBzZXQuAAAAAAAQZ2V0X2NyZWF0aW9uX2ZlZQAAAAAAAAABAAAACw==",
        "AAAAAAAAAEZSZXR1cm4gdGhlIG11bHRpLXNpZ25hdHVyZSB0aHJlc2hvbGQgYW5kIHNpZ25lciBsaXN0IHNhdmVkIGZvciBhIHBvb2wuAAAAAAAQZ2V0X3Bvb2xfc2lnbmVycwAAAAEAAAAAAAAAB3Bvb2xfaWQAAAAABAAAAAEAAAPtAAAAAgAAAAQAAAPqAAAAEw==",
        "AAAAAAAAACdHZXQgdGhlIHRvdGFsIGFtb3VudCByYWlzZWQgZm9yIGEgcG9vbC4AAAAAEGdldF90b3RhbF9yYWlzZWQAAAABAAAAAAAAAAdwb29sX2lkAAAAAAQAAAABAAAACw==",
        "AAAAAAAAAatTZXQgdGhlIHBvb2wgY3JlYXRpb24gZmVlIChpbiBzdHJvb3BzIC8gc21hbGxlc3QgdG9rZW4gdW5pdCkuCgpPbmx5IHRoZSBzdG9yZWQgYWRtaW4gbWF5IGNhbGwgdGhpcyBmdW5jdGlvbi4KQSBmZWUgb2YgemVybyBpcyB2YWxpZCAoZGlzYWJsZXMgdGhlIGNyZWF0aW9uIGZlZSkuCgpFbWl0cyBleGFjdGx5IG9uZSBgZmVlX3VwZGAgKGBGRUVfVVBEQVRFRGApIGV2ZW50IG9uIHN1Y2Nlc3MuCgojIFBhbmljcwotIGBDb250cmFjdEVycm9yOjpBZG1pbk5vdFNldGAgaWYgbm8gYWRtaW4gaGFzIGJlZW4gY29uZmlndXJlZAotIGBDb250cmFjdEVycm9yOjpVbmF1dGhvcml6ZWRBZG1pbmAgaWYgYGFkbWluYCBkb2VzIG5vdCBtYXRjaCB0aGUgc3RvcmVkIGFkbWluCi0gYENvbnRyYWN0RXJyb3I6OkludmFsaWRGZWVgIGlmIGBmZWVgIGlzIG5lZ2F0aXZlAAAAABBzZXRfY3JlYXRpb25fZmVlAAAAAgAAAAAAAAAFYWRtaW4AAAAAAAATAAAAAAAAAANmZWUAAAAACwAAAAA=",
        "AAAAAAAAAq9Eb25hdGUgdG8gYSBwb29sIHVzaW5nIGEgc3BlY2lmaWMgdG9rZW4uCgpUcmFuc2ZlcnMgdG9rZW5zIGZyb20gdGhlIGRvbm9yIHRvIHRoZSBjb250cmFjdCBhbmQgdXBkYXRlcyB0aGUgcG9vbCdzCmNvbGxlY3RlZCBhbW91bnQuIFRoZSB0b2tlbiBtdXN0IG1hdGNoIHRoZSBwb29sJ3MgY29uZmlndXJlZCB0b2tlbiBpZiBvbmUKaGFzIGJlZW4gc2V0IHZpYSBbYHNldF9wb29sX3Rva2VuYF0uCgojIFBhbmljcwotIGBDb250cmFjdEVycm9yOjpQb29sTm90Rm91bmRgIGlmIHBvb2xfaWQgaXMgaW52YWxpZAotIGBDb250cmFjdEVycm9yOjpQb29sSXNDbG9zZWRgIGlmIHRoZSBwb29sIGhhcyBiZWVuIGNsb3NlZAotIGBDb250cmFjdEVycm9yOjpJbnZhbGlkUG9vbFN0YXRlYCBpZiB0aGUgcG9vbCBpcyBub3QgaW4gQWN0aXZlIHN0YXRlCi0gYENvbnRyYWN0RXJyb3I6OkNhbXBhaWduRXhwaXJlZGAgaWYgdGhlIGN1cnJlbnQgdGltZXN0YW1wIGlzIGF0IG9yIGFmdGVyIHRoZSBwb29sJ3MgYXBwbGljYXRpb24gZGVhZGxpbmUKLSBgQ29udHJhY3RFcnJvcjo6SW52YWxpZEFtb3VudGAgaWYgYW1vdW50IGlzIHplcm8gb3IgbmVnYXRpdmUKLSBgQ29udHJhY3RFcnJvcjo6VG9rZW5UcmFuc2ZlckZhaWxlZGAgaWYgdG9rZW5fYWRkcmVzcyBkb2VzIG5vdCBtYXRjaCB0aGUgcG9vbCdzIGNvbmZpZ3VyZWQgdG9rZW4AAAAAEWRvbmF0ZV93aXRoX3Rva2VuAAAAAAAABAAAAAAAAAAHcG9vbF9pZAAAAAAEAAAAAAAAAAVkb25vcgAAAAAAABMAAAAAAAAADXRva2VuX2FkZHJlc3MAAAAAAAATAAAAAAAAAAZhbW91bnQAAAAAAAsAAAAA",
        "AAAAAAAAACZSZXR1cm4gY2FtcGFpZ24gaWRzIGluIGNyZWF0aW9uIG9yZGVyLgAAAAAAEWdldF9hbGxfY2FtcGFpZ25zAAAAAAAAAAAAAAEAAAPqAAAABA==",
        "AAAAAAAAAI1SZXR1cm4gdGhlIGZ1bmRpbmcgZ29hbCBmb3IgYSBjYW1wYWlnbiAocG9vbCkuCgojIFBhbmljcwotIGBDb250cmFjdEVycm9yOjpQb29sTm90Rm91bmRgIChlcnJvciAjMSkgaWYgbm8gY2FtcGFpZ24gd2l0aCBgY2FtcGFpZ25faWRgIGV4aXN0cy4AAAAAAAARZ2V0X2NhbXBhaWduX2dvYWwAAAAAAAABAAAAAAAAAAtjYW1wYWlnbl9pZAAAAAAEAAAAAQAAAAs=",
        "AAAAAAAAASpHZXQgdGhlIGVmZmVjdGl2ZSByZWZ1bmQgZGVhZGxpbmUgbGVkZ2VyIGZvciBhIHBvb2wuCgpJc3N1ZSAjMTY2NDogaWYgbm8gZXhwbGljaXQgcmVmdW5kIGRlYWRsaW5lIGhhcyBiZWVuIHNldCwgdGhlIHJlZnVuZAp3aW5kb3cgaXMgZGVyaXZlZCBmcm9tIHRoZSBmdW5kaW5nIGRlYWRsaW5lIHBsdXMgdGhlIGdyYWNlIHBlcmlvZCwgc28KZXZlcnkgcG9vbCBoYXMgYSByZWFjaGFibGUgcmVmdW5kIHdpbmRvdy4KCiMgUGFuaWNzCi0gYENvbnRyYWN0RXJyb3I6OlBvb2xOb3RGb3VuZGAgaWYgcG9vbF9pZCBpcyBpbnZhbGlkAAAAAAARZ2V0X3Bvb2xfZGVhZGxpbmUAAAAAAAABAAAAAAAAAAdwb29sX2lkAAAAAAQAAAABAAAABA==",
        "AAAAAAAAALBHZXQgcG9vbCBtZXRhZGF0YSBhcyBhIHR1cGxlICh0aXRsZSwgZGVzY3JpcHRpb24pLgpSZXR1cm5zIGVtcHR5IHN0cmluZ3MgaWYgdGhlIHBvb2wgZXhpc3RzIGJ1dCBoYXMgbm8gbWV0YWRhdGEuCgojIFBhbmljcwotIGBDb250cmFjdEVycm9yOjpQb29sTm90Rm91bmRgIGlmIHBvb2xfaWQgaXMgaW52YWxpZAAAABFnZXRfcG9vbF9tZXRhZGF0YQAAAAAAAAEAAAAAAAAAB3Bvb2xfaWQAAAAABAAAAAEAAAPtAAAAAgAAABAAAAAQ",
        "AAAAAAAAAnNSZWxlYXNlIGEgc2luZ2xlIG1pbGVzdG9uZSBmb3IgYSBzdHVkZW50LiBPbmx5IHRoZSBwb29sJ3MgbGlua2VkCnNjaG9vbCAob3IgdGhlIHBsYXRmb3JtIGFkbWluKSBtYXkgcmVsZWFzZSBtaWxlc3RvbmVzLgoKUmVsZWFzaW5nIGEgbWlsZXN0b25lIGluY3JlYXNlcyB0aGUgc3R1ZGVudCdzIHJlbGVhc2VkIHRvdGFsLCB3aGljaApjYXBzIGhvdyBtdWNoIHRoZXkgbWF5IGNsYWltIHZpYSBbYENvbnRyYWN0OjpjbGFpbV9mdW5kc2BdLgoKIyBQYW5pY3MKLSBgQ29udHJhY3RFcnJvcjo6UG9vbE5vdEZvdW5kYCBpZiBwb29sX2lkIGlzIGludmFsaWQKLSBgQ29udHJhY3RFcnJvcjo6VW5hdXRob3JpemVkQWRtaW5gIGlmIHRoZSBjYWxsZXIgaXMgbmVpdGhlciB0aGUKbGlua2VkIHNjaG9vbCBub3IgdGhlIHBsYXRmb3JtIGFkbWluCi0gYENvbnRyYWN0RXJyb3I6OlN0dWRlbnRIYXNOb3RBcHBsaWVkYCBpZiB0aGUgc3R1ZGVudCBuZXZlciBhcHBsaWVkCi0gYCJNaWxlc3RvbmUgaW5kZXggb3V0IG9mIGJvdW5kcyJgIGlmIGBpbmRleGAgaXMgbm90IGEgdmFsaWQgbWlsZXN0b25lCi0gYCJNaWxlc3RvbmUgYWxyZWFkeSByZWxlYXNlZCJgIGlmIHRoZSBtaWxlc3RvbmUgd2FzIGFscmVhZHkgcmVsZWFzZWQAAAAAEXJlbGVhc2VfbWlsZXN0b25lAAAAAAAABAAAAAAAAAAHcG9vbF9pZAAAAAAEAAAAAAAAAAZzY2hvb2wAAAAAABMAAAAAAAAAB3N0dWRlbnQAAAAAEwAAAAAAAAAFaW5kZXgAAAAAAAAEAAAAAA==",
        "AAAAAAAAAzRTZXQgdGhlIHJlZnVuZCBkZWFkbGluZSAoYXMgYSBsZWRnZXIgc2VxdWVuY2UgbnVtYmVyKSBmb3IgYSBwb29sLgoKT25seSB0aGUgcG9vbCBzcG9uc29yIG1heSBjYWxsIHRoaXMuClRoZSBkZWFkbGluZSBtdXN0IGJlIGluIHRoZSBmdXR1cmUgKGdyZWF0ZXIgdGhhbiB0aGUgY3VycmVudCBsZWRnZXIpCmFuZCBubyBtb3JlIHRoYW4gYE1BWF9QT09MX0RFQURMSU5FX0xFREdFUlNgIGxlZGdlcnMgYWhlYWQgb2YgaXQuCgpJc3N1ZSAjMTY2NDogbGVkZ2VyIHNlcXVlbmNlIGlzIHRoZSBzaW5nbGUgdGltZSBiYXNlIGZvciByZWZ1bmRzLiBUaGUKcmVmdW5kIGRlYWRsaW5lIG11c3Qgbm90IHByZWNlZGUgdGhlIHBvb2wncyBmdW5kaW5nIGRlYWRsaW5lLCBzbyBhIHBvb2wKY2FuIG5ldmVyIGJlIHJlZnVuZGFibGUgd2hpbGUgZG9uYXRpb25zIGFyZSBzdGlsbCBiZWluZyBhY2NlcHRlZC4KCiMgUGFuaWNzCi0gYENvbnRyYWN0RXJyb3I6OlBvb2xOb3RGb3VuZGAgaWYgcG9vbF9pZCBpcyBpbnZhbGlkCi0gYCJFcnJvcihBdXRoLCBJbnZhbGlkQWN0aW9uKSJgIGlmIGNhbGxlciBpcyBub3QgdGhlIHBvb2wgc3BvbnNvcgotIGAiRGVhZGxpbmUgbXVzdCBiZSBpbiB0aGUgZnV0dXJlImAgaWYgZGVhZGxpbmUgPD0gY3VycmVudCBsZWRnZXIKLSBgIkRlYWRsaW5lIHRvbyBmYXIgaW4gdGhlIGZ1dHVyZSJgIGlmIHRoZSBkZWFkbGluZSBleGNlZWRzIHRoZSBtYXhpbXVtIGhvcml6b24KLSBgQ29udHJhY3RFcnJvcjo6SW52YWxpZFJlZnVuZERlYWRsaW5lYCBpZiB0aGUgZGVhZGxpbmUgcHJlY2VkZXMgdGhlCnBvb2wncyBmdW5kaW5nIGRlYWRsaW5lAAAAEXNldF9wb29sX2RlYWRsaW5lAAAAAAAAAgAAAAAAAAAHcG9vbF9pZAAAAAAEAAAAAAAAAAhkZWFkbGluZQAAAAQAAAAA",
        "AAAAAAAAACtHZXQgY2xhaW1lZCBhbW91bnQgZm9yIGEgc3R1ZGVudCBpbiBhIHBvb2wuAAAAABJnZXRfY2xhaW1lZF9hbW91bnQAAAAAAAIAAAAAAAAAB3Bvb2xfaWQAAAAABAAAAAAAAAAHc3R1ZGVudAAAAAATAAAAAQAAAAs=",
        "AAAAAAAAAEBSZXR1cm4gdGhlIHBlci1taWxlc3RvbmUgcmVsZWFzZWQgZmxhZ3MgZm9yIGEgc3R1ZGVudCBpbiBhIHBvb2wuAAAAEmdldF9yZWxlYXNlZF9mbGFncwAAAAAAAgAAAAAAAAAHcG9vbF9pZAAAAAAEAAAAAAAAAAdzdHVkZW50AAAAABMAAAABAAAD6gAAAAE=",
        "AAAAAAAAADlSZXR1cm4gdGhlIHRvdGFsIGFtb3VudCByZWxlYXNlZCBmb3IgYSBzdHVkZW50IGluIGEgcG9vbC4AAAAAAAASZ2V0X3JlbGVhc2VkX3RvdGFsAAAAAAACAAAAAAAAAAdwb29sX2lkAAAAAAQAAAAAAAAAB3N0dWRlbnQAAAAAEwAAAAEAAAAL",
        "AAAAAAAAAVxHZXQgdGhlIHRvdGFsIGFtb3VudCBvZiBhY2N1bXVsYXRlZCwgdW5jbGFpbWVkIHByb3RvY29sIGZlZXMuCgpGZWVzIGFjY3J1ZSBmcm9tIG9wZXJhdGlvbnMgc3VjaCBhcyBgY2xhaW1fZnVuZHNgIGFuZApgY3JlYXRlX3Bvb2xfd2l0aF9mZWVgLCBhbmQgYXJlIHBhaWQgb3V0IHZpYQpbYENvbnRyYWN0OjpjbGFpbV9wcm90b2NvbF9mZWVzYF0uCgojIEFyZ3VtZW50cwoqIGBlbnZgIC0gVGhlIGNvbnRyYWN0IGVudmlyb25tZW50CgojIFJldHVybnMKVGhlIGFjY3VtdWxhdGVkIGZlZSBhbW91bnQgaW4gdGhlIHRva2VuJ3Mgc21hbGxlc3QgdW5pdCwgb3IgYDBgIGlmIG5vCmZlZXMgaGF2ZSBhY2NydWVkIHlldC4AAAASZ2V0X3VuY2xhaW1lZF9mZWVzAAAAAAAAAAAAAQAAAAs=",
        "AAAAAAAAALhSZWxlYXNlIHNldmVyYWwgbWlsZXN0b25lcyBmb3IgYSBzdHVkZW50IGluIG9uZSBjYWxsLgoKRWFjaCBpbmRleCBpcyByZWxlYXNlZCB2aWEgW2BDb250cmFjdDo6cmVsZWFzZV9taWxlc3RvbmVgXSBzZW1hbnRpY3M7CnRoZSBjYWxsZXIgbXVzdCBiZSB0aGUgbGlua2VkIHNjaG9vbCBvciB0aGUgcGxhdGZvcm0gYWRtaW4uAAAAEnJlbGVhc2VfbWlsZXN0b25lcwAAAAAABAAAAAAAAAAHcG9vbF9pZAAAAAAEAAAAAAAAAAZzY2hvb2wAAAAAABMAAAAAAAAAB3N0dWRlbnQAAAAAEwAAAAAAAAAHaW5kZXhlcwAAAAPqAAAABAAAAAA=",
        "AAAAAAAAAgpSZXZva2UgYSBwcmV2aW91c2x5IGFwcHJvdmVkIGFwcGxpY2F0aW9uLgoKT25seSB0aGUgbGlua2VkIHNjaG9vbCAob3IgYWRtaW4pIG1heSByZXZva2UuIFJldm9jYXRpb24gaXMgb25seQpwZXJtaXR0ZWQgd2hpbGUgdGhlIHN0dWRlbnQgaGFzIG5vdCB5ZXQgY2xhaW1lZCBhbnkgZnVuZHMKKGBhbW91bnRfY2xhaW1lZCA9PSAwYCk7IG90aGVyd2lzZSB0aGUgdHJhbnNpdGlvbiBmYWlscyB3aXRoCmBDb250cmFjdEVycm9yOjpJbnZhbGlkU3RhdHVzVHJhbnNpdGlvbmAuCgojIFBhbmljcwotIGBDb250cmFjdEVycm9yOjpQb29sTm90Rm91bmRgIGlmIHBvb2xfaWQgaXMgaW52YWxpZAotIGBDb250cmFjdEVycm9yOjpTdHVkZW50SGFzTm90QXBwbGllZGAgaWYgdGhlIHN0dWRlbnQgbmV2ZXIgYXBwbGllZAotIGBDb250cmFjdEVycm9yOjpJbnZhbGlkU3RhdHVzVHJhbnNpdGlvbmAgaWYgdGhlIGFwcGxpY2F0aW9uIGlzIG5vdApgQXBwcm92ZWRgIG9yIHRoZSBzdHVkZW50IGhhcyBhbHJlYWR5IGNsYWltZWQgZnVuZHMAAAAAABJyZXZva2VfYXBwbGljYXRpb24AAAAAAAMAAAAAAAAAB3Bvb2xfaWQAAAAABAAAAAAAAAAGc2Nob29sAAAAAAATAAAAAAAAAAdzdHVkZW50AAAAABMAAAAA",
        "AAAAAAAAAtZTY2hvb2wgYXBwcm92ZXMgb3IgcmVqZWN0cyBhIHN0dWRlbnQncyBhcHBsaWNhdGlvbi4KClJlcXVpcmVzIGF1dGhvcml6YXRpb24gZnJvbSBgc2Nob29sYCAoYHNjaG9vbC5yZXF1aXJlX2F1dGgoKWApLCBhbmQKYHNjaG9vbGAgbXVzdCBiZSB0aGUgc2Nob29sIGxpbmtlZCB0byB0aGUgcG9vbC4gU2V0cyB0aGUgYXBwbGljYXRpb24Kc3RhdHVzIHRvIGFwcHJvdmVkIG9yIHJlamVjdGVkIGFjY29yZGluZyB0byBgYXBwcm92ZWRgIGFuZCBlbWl0cyBhbgpgYXBwX2FwcnZkYCBldmVudC4KClRoZSBwb29sIG11c3Qgbm90IGJlIGNsb3NlZCBhbmQgbXVzdCBiZSBpbiBhbiBhcHByb3ByaWF0ZSBzdGF0ZSBmb3IgYXBwcm92YWxzLgoKIyBQYW5pY3MKLSBgQ29udHJhY3RFcnJvcjo6UG9vbE5vdEZvdW5kYCBpZiBwb29sX2lkIGlzIGludmFsaWQKLSBgQ29udHJhY3RFcnJvcjo6UG9vbElzQ2xvc2VkYCBpZiB0aGUgcG9vbCBoYXMgYmVlbiBjbG9zZWQKLSBgQ29udHJhY3RFcnJvcjo6SW52YWxpZFBvb2xTdGF0ZWAgaWYgdGhlIHBvb2wgaXMgaW4gQ2FuY2VsbGVkIHN0YXRlCi0gYENvbnRyYWN0RXJyb3I6Ok9ubHlMaW5rZWRTY2hvb2xDYW5BcHByb3ZlYCBpZiBgc2Nob29sYCBpcyBub3QgdGhlCnNjaG9vbCBsaW5rZWQgdG8gdGhlIHBvb2wKLSBgQ29udHJhY3RFcnJvcjo6U3R1ZGVudEhhc05vdEFwcGxpZWRgIGlmIHRoZSBzdHVkZW50IG5ldmVyIGFwcGxpZWQKdG8gdGhlIHBvb2wAAAAAABNhcHByb3ZlX2FwcGxpY2F0aW9uAAAAAAQAAAAAAAAAB3Bvb2xfaWQAAAAABAAAAAAAAAAGc2Nob29sAAAAAAATAAAAAAAAAAdzdHVkZW50AAAAABMAAAAAAAAACGFwcHJvdmVkAAAAAQAAAAA=",
        "AAAAAAAAAjRDbGFpbSBhY2N1bXVsYXRlZCBwcm90b2NvbCBmZWVzIG9uIGJlaGFsZiBvZiB0aGUgcHJvdG9jb2wvdHJlYXN1cnkuCgpBbGxvd3MgUHJvdG9jb2wgQWRtaW5zIHRvIHJldHJpZXZlIGFsbCBhY2N1bXVsYXRlZCBmZWVzIGZyb20gb3BlcmF0aW9ucy4KVGhpcyBmdW5jdGlvbiBzZXBhcmF0ZXMgZmVlIHRyYWNraW5nIGNsZWFubHkgZnJvbSBhY3RpdmUgdG9rZW4gYWxsb2NhdGlvbnMuCgojIEFyZ3VtZW50cwoqIGBlbnZgICAgICAgICAgICAtIFRoZSBjb250cmFjdCBlbnZpcm9ubWVudAoqIGBhZG1pbmAgICAgICAgICAtIFRoZSBhZG1pbiBhZGRyZXNzIGNsYWltaW5nIGZlZXMgKG11c3QgYXV0aG9yaXplKQoqIGB0b2tlbl9hZGRyZXNzYCAtIFRoZSB0b2tlbiB0byB0cmFuc2ZlciBmZWVzIGFzCgojIFBhbmljcwotIGBDb250cmFjdEVycm9yOjpVbmF1dGhvcml6ZWRBZG1pbmAgaWYgdGhlIGNhbGxlciBpcyBub3QgdGhlIHN0b3JlZCBhZG1pbiBhZGRyZXNzCi0gYENvbnRyYWN0RXJyb3I6Ok5vVW5jbGFpbWVkRmVlc2AgaWYgdGhlcmUgYXJlIG5vIGFjY3VtdWxhdGVkIGZlZXMgdG8gY2xhaW0AAAATY2xhaW1fcHJvdG9jb2xfZmVlcwAAAAACAAAAAAAAAAVhZG1pbgAAAAAAABMAAAAAAAAADXRva2VuX2FkZHJlc3MAAAAAAAATAAAAAQAAAAs=",
        "AAAAAAAAADpSZXR1cm4gdGhlIG1ldGFkYXRhIGhhc2ggcmVjb3JkZWQgZm9yIGEgcmVnaXN0ZXJlZCBzY2hvb2wuAAAAAAATZ2V0X3NjaG9vbF9tZXRhZGF0YQAAAAABAAAAAAAAAAZzY2hvb2wAAAAAABMAAAABAAAD7gAAACA=",
        "AAAAAAAAAQJDcmVhdGUgYSBuZXcgZG9uYXRpb24gLyBzcG9uc29yc2hpcCBwb29sIHdpdGggY3JlYXRpb24gZmVlIGRlZHVjdGlvbi4KCklmIGNyZWF0aW9uIGZlZSA+IDAsIGZlZSBpcyB0cmFuc2ZlcnJlZCBmcm9tIGBjcmVhdG9yYCB0byB0aGUgY29udHJhY3QgYW5kCmEgYGZlZV9wYWlkYCBldmVudCBpcyBlbWl0dGVkLgpJZiBjcmVhdGlvbiBmZWUgPT0gMCwgY3JlYXRpb24gcHJvY2VlZHMgd2l0aG91dCB0b2tlbiB0cmFuc2ZlciBvciBiYWxhbmNlIGNoZWNrcy4AAAAAABRjcmVhdGVfcG9vbF93aXRoX2ZlZQAAAAYAAAAAAAAAB2NyZWF0b3IAAAAAEwAAAAAAAAAFdGl0bGUAAAAAAAAQAAAAAAAAAAtkZXNjcmlwdGlvbgAAAAAQAAAAAAAAAARnb2FsAAAACwAAAAAAAAAUYXBwbGljYXRpb25fZGVhZGxpbmUAAAAGAAAAAAAAAAlmZWVfdG9rZW4AAAAAAAATAAAAAQAAAAQ=",
        "AAAAAAAAANtHZXQgdGhlIGNhbXBhaWduIGJhbGFuY2UgKHRvdGFsIGFtb3VudCByYWlzZWQpIGZvciBhIHBvb2wuCgpJc3N1ZSAjMTI2OTogUmV0dXJucyB0aGUgdG90YWwgY29sbGVjdGVkIGRvbmF0aW9uIGJhbGFuY2UgZm9yIHRoZSBzcGVjaWZpZWQgY2FtcGFpZ24uClBhbmljcyB3aXRoIGBDb250cmFjdEVycm9yOjpQb29sTm90Rm91bmRgIGlmIHRoZSBjYW1wYWlnbiBkb2VzIG5vdCBleGlzdC4AAAAAFGdldF9jYW1wYWlnbl9iYWxhbmNlAAAAAQAAAAAAAAAHcG9vbF9pZAAAAAAEAAAAAQAAAAs=",
        "AAAAAAAAAHhHZXQgdGhlIGxlZGdlciB0aW1lc3RhbXAgb2YgdGhlIG1vc3QgcmVjZW50IGNvbnRyaWJ1dGlvbiB0byBhIHBvb2wuClJldHVybnMgMCBpZiB0aGUgcG9vbCBoYXMgbmV2ZXIgcmVjZWl2ZWQgYSBkb25hdGlvbi4AAAAUZ2V0X2xhc3RfZG9uYXRpb25fYXQAAAABAAAAAAAAAAdwb29sX2lkAAAAAAQAAAABAAAABg==",
        "AAAAAAAAACZDaGVjayBpZiBhIHNjaG9vbCBoYXMgYmVlbiByZWdpc3RlcmVkLgAAAAAAFGlzX3NjaG9vbF9yZWdpc3RlcmVkAAAAAQAAAAAAAAAGc2Nob29sAAAAAAATAAAAAQAAAAE=",
        "AAAAAAAAADNHZXQgdGhlIG51bWJlciBvZiBhcHBsaWNhdGlvbnMgc3VibWl0dGVkIHRvIGEgcG9vbC4AAAAAFWdldF9hcHBsaWNhdGlvbl9jb3VudAAAAAAAAAEAAAAAAAAAB3Bvb2xfaWQAAAAABAAAAAEAAAAE",
        "AAAAAAAAADxDcmVhdGUgYSBuZXcgc3BvbnNvcnNoaXAgcG9vbCBsaW5rZWQgdG8gYSByZWdpc3RlcmVkIHNjaG9vbC4AAAAWY3JlYXRlX3Bvb2xfZm9yX3NjaG9vbAAAAAAABgAAAAAAAAAHY3JlYXRvcgAAAAATAAAAAAAAAAV0aXRsZQAAAAAAABAAAAAAAAAAC2Rlc2NyaXB0aW9uAAAAABAAAAAAAAAABGdvYWwAAAALAAAAAAAAAAZzY2hvb2wAAAAAABMAAAAAAAAAFGFwcGxpY2F0aW9uX2RlYWRsaW5lAAAABgAAAAEAAAAE",
        "AAAAAAAAALVHZXQgYXBwbGljYXRpb24gc3RhdHVzIGZvciBhIHN0dWRlbnQgaW4gYSBwb29sLgoKUmV0dXJucyBgQXBwbGljYXRpb25TdGF0dXM6OlBlbmRpbmdgIGlmIHRoZSBzdHVkZW50IGhhcyBub3QgYXBwbGllZC4KCiMgUGFuaWNzCi0gYENvbnRyYWN0RXJyb3I6OlBvb2xOb3RGb3VuZGAgaWYgcG9vbF9pZCBpcyBpbnZhbGlkAAAAAAAAFmdldF9hcHBsaWNhdGlvbl9zdGF0dXMAAAAAAAIAAAAAAAAAB3Bvb2xfaWQAAAAABAAAAAAAAAAHc3R1ZGVudAAAAAATAAAAAQAAB9AAAAARQXBwbGljYXRpb25TdGF0dXMAAAA=",
        "AAAAAAAAAnVHZXQgdGhlIGN1cnJlbnRseSBjb25maWd1cmVkIGdsb2JhbCBjcm93ZGZ1bmRpbmcgdG9rZW4uCgojIFBhbmljcwotIGAiQ3Jvd2RmdW5kaW5nIHRva2VuIG5vdCBzZXQiYCBpZiBgc2V0X2Nyb3dkZnVuZGluZ190b2tlbmAgaGFzIG5ldmVyCnN1Y2NlZWRlZC4gVGhpcyBpcyBhIHBsYWluIGAuZXhwZWN0KClgIHBhbmljLCB1bmxpa2UgdGhlIHR5cGVkCmBDb250cmFjdEVycm9yOjpBZG1pbk5vdFNldGAgdXNlZCBieSBgc2V0X2Nyb3dkZnVuZGluZ190b2tlbmAgZm9yIGl0cwpvd24gYWRtaW4gbG9va3VwLgoKRm9sbG93LXVwIChpc3N1ZSAjMTQ4Myk6IHJlcGxhY2UgdGhlIGAuZXhwZWN0KClgIHdpdGggYSB0eXBlZApgQ29udHJhY3RFcnJvcmAgdmFyaWFudCwgY29uc2lzdGVudCB3aXRoIGBDb250cmFjdEVycm9yOjpBZG1pbk5vdFNldGAKYW5kIGBDb250cmFjdEVycm9yOjpTY2hvb2xOb3RSZWdpc3RlcmVkYCwgYW5kIGRvY3VtZW50IHRoZSBuZXcgY29kZSBpbgpgbmV2b19jb250cmFjdC9FUlJPUlMubWRgLiBUaGUgcGFuaWMgdGV4dCBpcyBsb2NrZWQgaW4gYnkKYHRlc3RfaXNzdWVfMTQ4M19jcm93ZGZ1bmRpbmdfdG9rZW5fdW5zZXRgIHNvIHRoYXQgY2hhbmdlIGhhcyB0byBiZQpkZWxpYmVyYXRlLgAAAAAAABZnZXRfY3Jvd2RmdW5kaW5nX3Rva2VuAAAAAAAAAAAAAQAAABM=",
        "AAAAAAAAARdTZXQgYXBwbGljYXRpb24gc3RhdHVzIGZvciBhIHN0dWRlbnQgaW4gYSBwb29sLgoKVGhlIHN0YXR1cyBpcyBzdG9yZWQgb25seSBpbnNpZGUgdGhlIGBBcHBsaWNhdGlvbmAgcmVjb3JkLiBUaGUKdHJhbnNpdGlvbiBpcyB2YWxpZGF0ZWQgYWdhaW5zdCB0aGUgZG9jdW1lbnRlZCBzdGF0ZSBtYWNoaW5lCihzZWUgW2BBcHBsaWNhdGlvblN0YXR1c2BdKSBhbmQgcmVqZWN0ZWQgd2l0aApgQ29udHJhY3RFcnJvcjo6SW52YWxpZFN0YXR1c1RyYW5zaXRpb25gIHdoZW4gbm90IHBlcm1pdHRlZC4AAAAAFnNldF9hcHBsaWNhdGlvbl9zdGF0dXMAAAAAAAQAAAAAAAAABmNhbGxlcgAAAAAAEwAAAAAAAAAHcG9vbF9pZAAAAAAEAAAAAAAAAAdzdHVkZW50AAAAABMAAAAAAAAABnN0YXR1cwAAAAAH0AAAABFBcHBsaWNhdGlvblN0YXR1cwAAAAAAAAA=",
        "AAAAAAAAAVlDb25maWd1cmUgdGhlIGdsb2JhbCBjcm93ZGZ1bmRpbmcgdG9rZW4uCgojIEF1dGhvcml6YXRpb24KT25seSB0aGUgY3VycmVudGx5IGNvbmZpZ3VyZWQgYWRtaW4gbWF5IGNhbGwgdGhpcy4KCiMgUGFuaWNzCi0gYENvbnRyYWN0RXJyb3I6OkFkbWluTm90U2V0YCBpZiBubyBhZG1pbiBoYXMgYmVlbiBjb25maWd1cmVkCi0gYENvbnRyYWN0RXJyb3I6OlVuYXV0aG9yaXplZEFkbWluYCBpZiBgYWRtaW5gIGRvZXMgbm90IG1hdGNoIHRoZSBzdG9yZWQgYWRtaW4KLSBgIkludmFsaWRUb2tlbkFkZHJlc3MiYCBpZiB0b2tlbiBhZGRyZXNzIGlzIGludmFsaWQgKGUuZy4gY29udHJhY3QncyBvd24gYWRkcmVzcykAAAAAAAAWc2V0X2Nyb3dkZnVuZGluZ190b2tlbgAAAAAAAgAAAAAAAAAFYWRtaW4AAAAAAAATAAAAAAAAAAV0b2tlbgAAAAAAABMAAAAA",
        "AAAAAAAAALhHZXQgc2F2ZWQgZGVzY3JpcHRpb24sIFVSTCwgYW5kIGltYWdlIGhhc2ggbWV0YWRhdGEuClJldHVybnMgZW1wdHkgc3RyaW5ncyBpZiB0aGUgcG9vbCBleGlzdHMgYnV0IGhhcyBubyBzYXZlZCBtZXRhZGF0YS4KCiMgUGFuaWNzCi0gYENvbnRyYWN0RXJyb3I6OlBvb2xOb3RGb3VuZGAgaWYgcG9vbF9pZCBpcyBpbnZhbGlkAAAAF2dldF9zYXZlZF9wb29sX21ldGFkYXRhAAAAAAEAAAAAAAAAB3Bvb2xfaWQAAAAABAAAAAEAAAPtAAAAAwAAABAAAAAQAAAAEA==",
        "AAAAAAAAACFBbGlhcyBmb3IgYGNyZWF0ZV9wb29sX3dpdGhfZmVlYC4AAAAAAAAYY3JlYXRlX2NhbXBhaWduX3dpdGhfZmVlAAAABgAAAAAAAAAHY3JlYXRvcgAAAAATAAAAAAAAAAV0aXRsZQAAAAAAABAAAAAAAAAAC2Rlc2NyaXB0aW9uAAAAABAAAAAAAAAABGdvYWwAAAALAAAAAAAAABRhcHBsaWNhdGlvbl9kZWFkbGluZQAAAAYAAAAAAAAACWZlZV90b2tlbgAAAAAAABMAAAABAAAABA==",
        "AAAAAAAAAGtSZXR1cm5zIHRoZSBzdG9yZWQgYXBwbGljYXRpb24gdHVwbGUgKGFwcF9jb3VudCwgYXBwbGljYW50LCBkYXRhKSBmb3IgYSBnaXZlbiBwb29sIGFuZCBpbmRleCwgaWYgaXQgZXhpc3RzLgAAAAAYZ2V0X2FwcGxpY2F0aW9uX2J5X2luZGV4AAAAAgAAAAAAAAAHcG9vbF9pZAAAAAAEAAAAAAAAAAVpbmRleAAAAAAAAAQAAAABAAAD6AAAA+0AAAADAAAABAAAABMAAAAQ",
        "AAAAAAAAAh1HZXQgdGhlIHBlbmRpbmcgZW1lcmdlbmN5IHdpdGhkcmF3YWwgcmVxdWVzdCBmb3IgYSBwb29sLCBpZiBhbnkuCgpSZXF1ZXN0cyBhcmUgY3JlYXRlZCBieSBbYENvbnRyYWN0OjpyZXF1ZXN0X2VtZXJnZW5jeV93aXRoZHJhd2BdIGFuZApyZW1vdmVkIGJ5IFtgQ29udHJhY3Q6OmV4ZWN1dGVfZW1lcmdlbmN5X3dpdGhkcmF3YF0uCgojIEFyZ3VtZW50cwoqIGBlbnZgICAgICAtIFRoZSBjb250cmFjdCBlbnZpcm9ubWVudAoqIGBwb29sX2lkYCAtIFRoZSBJRCBvZiB0aGUgcG9vbCB0byBxdWVyeQoKIyBSZXR1cm5zClRoZSBzdG9yZWQgW2BFbWVyZ2VuY3lXaXRoZHJhd2FsUmVxdWVzdGBdIGZvciB0aGUgcG9vbC4KCiMgUGFuaWNzCi0gYENvbnRyYWN0RXJyb3I6OlBvb2xOb3RGb3VuZGAgaWYgbm8gcG9vbCB3aXRoIGBwb29sX2lkYCBleGlzdHMKLSBgQ29udHJhY3RFcnJvcjo6RW1lcmdlbmN5V2l0aGRyYXdhbE5vdFJlcXVlc3RlZGAgaWYgdGhlIHBvb2wgZXhpc3RzIGJ1dApoYXMgbm8gcGVuZGluZyBlbWVyZ2VuY3kgd2l0aGRyYXdhbCByZXF1ZXN0AAAAAAAAGGdldF9lbWVyZ2VuY3lfd2l0aGRyYXdhbAAAAAEAAAAAAAAAB3Bvb2xfaWQAAAAABAAAAAEAAAfQAAAAGkVtZXJnZW5jeVdpdGhkcmF3YWxSZXF1ZXN0AAA=",
        "AAAAAQAAAPtQZW5kaW5nIGVtZXJnZW5jeSB3aXRoZHJhd2FsIG9mIHRva2VucyBmcm9tIGEgcG9vbC4KCkNyZWF0ZWQgYnkgYHJlcXVlc3RfZW1lcmdlbmN5X3dpdGhkcmF3YCBhbmQgc3RvcmVkIHVudGlsCmBleGVjdXRlX2VtZXJnZW5jeV93aXRoZHJhd2AgcnVucyBhZnRlciB0aGUgZ3JhY2UgcGVyaW9kIGVsYXBzZXMuClRva2VucyBhcmUgc2VudCB0byBgcmVxdWVzdGVkX2J5YCwgbm90IG5lY2Vzc2FyaWx5IHRoZSBjYWxsZXIgd2hvIGV4ZWN1dGVzLgAAAAAAAAAAGkVtZXJnZW5jeVdpdGhkcmF3YWxSZXF1ZXN0AAAAAAAFAAAAO0Ftb3VudCBvZiB0b2tlbnMgdG8gd2l0aGRyYXcsIGluIHRoZSB0b2tlbidzIHNtYWxsZXN0IHVuaXQuAAAAAAZhbW91bnQAAAAAAAsAAAA7VGhlIHBvb2wgZnJvbSB3aGljaCB0aGUgZW1lcmdlbmN5IHdpdGhkcmF3YWwgd2FzIHJlcXVlc3RlZC4AAAAAB3Bvb2xfaWQAAAAABAAAAFBMZWRnZXIgdGltZXN0YW1wIHdoZW4gdGhlIHJlcXVlc3Qgd2FzIHJlY29yZGVkOyB1c2VkIGZvciB0aGUgZ3JhY2UtcGVyaW9kIGNoZWNrLgAAABFyZXF1ZXN0X3RpbWVzdGFtcAAAAAAAAAYAAABCQWRkcmVzcyB0aGF0IHJlcXVlc3RlZCB0aGUgd2l0aGRyYXdhbCBhbmQgd2lsbCByZWNlaXZlIHRoZSB0b2tlbnMuAAAAAAAMcmVxdWVzdGVkX2J5AAAAEwAAADtUb2tlbiBjb250cmFjdCB0byB0cmFuc2ZlciB3aGVuIHRoZSB3aXRoZHJhd2FsIGlzIGV4ZWN1dGVkLgAAAAANdG9rZW5fYWRkcmVzcwAAAAAAABM=",
        "AAAAAAAAAdpFeGVjdXRlIGEgcGVuZGluZyBlbWVyZ2VuY3kgd2l0aGRyYXdhbCBhZnRlciB0aGUgZ3JhY2UgcGVyaW9kIGVsYXBzZXMuCgpBbnkgY2FsbGVyIG1heSBpbnZva2UgdGhpcyDigJQgbm90IG9ubHkgdGhlIG9yaWdpbmFsIHJlcXVlc3RlciDigJQgb25jZQpgR1JBQ0VfUEVSSU9EX1NFQ1NgICgyNCBob3VycykgaGFzIHBhc3NlZCBzaW5jZSB0aGUgcmVxdWVzdCB3YXMgc3RvcmVkLgpUb2tlbnMgYXJlIHRyYW5zZmVycmVkIHRvIGByZXF1ZXN0ZWRfYnlgIGFuZCB0aGUgc3RvcmVkIHJlcXVlc3QgaXMgcmVtb3ZlZC4KCiMgUGFuaWNzCi0gYENvbnRyYWN0RXJyb3I6OkVtZXJnZW5jeVdpdGhkcmF3YWxOb3RSZXF1ZXN0ZWRgIGlmIG5vIHJlcXVlc3QgZXhpc3RzIGZvciBgcG9vbF9pZGAKLSBgQ29udHJhY3RFcnJvcjo6R3JhY2VQZXJpb2ROb3RFbGFwc2VkYCBpZiBmZXdlciB0aGFuIGBHUkFDRV9QRVJJT0RfU0VDU2AgaGF2ZSBwYXNzZWQAAAAAABpleGVjdXRlX2VtZXJnZW5jeV93aXRoZHJhdwAAAAAAAQAAAAAAAAAHcG9vbF9pZAAAAAAEAAAAAA==",
        "AAAAAAAAAR9SZXR1cm4gdGhlIG1heGltdW0gYWxsb3dlZCBsZW5ndGggZm9yIHBvb2wgZGVzY3JpcHRpb25zLgoKVGhpcyBjb3JyZXNwb25kcyB0byB0aGUgY29tcGlsZS10aW1lIGNvbnN0YW50IGBNQVhfREVTQ1JJUFRJT05fTEVOR1RIYAooY3VycmVudGx5IDUwMCBieXRlcykuIE9mZi1jaGFpbiBpbnRlZ3JhdG9ycyBzaG91bGQgY2FsbCB0aGlzIGdldHRlcgpyYXRoZXIgdGhhbiBoYXJkLWNvZGluZyB0aGUgdmFsdWUgc28gdGhleSByZW1haW4gY29ycmVjdCBpZiB0aGUgY29uc3RhbnQKaXMgZXZlciB1cGRhdGVkLgAAAAAaZ2V0X21heF9kZXNjcmlwdGlvbl9sZW5ndGgAAAAAAAAAAAABAAAABA==",
        "AAAAAAAAAqJSZXF1ZXN0IGFuIGVtZXJnZW5jeSB3aXRoZHJhd2FsIGZvciBhIHBvb2wuCgpPbmx5IHRoZSBjdXJyZW50bHkgY29uZmlndXJlZCBhZG1pbiBtYXkgc3VibWl0IHRoaXMgcmVxdWVzdC4gVGhlIGZ1bmN0aW9uCnN0b3JlcyBhbiBgRW1lcmdlbmN5V2l0aGRyYXdhbFJlcXVlc3RgIGtleWVkIGJ5IHRoZSBwb29sIGlkLCBpbmNsdWRpbmcgdGhlCnRva2VuIGFkZHJlc3MsIGFtb3VudCwgbGVkZ2VyIHRpbWVzdGFtcCwgYW5kIHRoZSBhZG1pbiB3aG8gcmVxdWVzdGVkIGl0LgoKIyBQYW5pY3MKLSBgQ29udHJhY3RFcnJvcjo6QWRtaW5Ob3RTZXRgIGlmIG5vIGFkbWluIGhhcyBiZWVuIGNvbmZpZ3VyZWQKLSBgQ29udHJhY3RFcnJvcjo6VW5hdXRob3JpemVkQWRtaW5gIGlmIHRoZSBjYWxsZXIgaXMgbm90IHRoZSBzdG9yZWQgYWRtaW4KLSBgQ29udHJhY3RFcnJvcjo6UG9vbE5vdEZvdW5kYCBpZiB0aGUgcG9vbCBkb2VzIG5vdCBleGlzdAotIGBDb250cmFjdEVycm9yOjpQb29sSXNDbG9zZWRgIGlmIHRoZSBwb29sIGlzIGNsb3NlZAotIGBDb250cmFjdEVycm9yOjpJbnZhbGlkUG9vbFN0YXRlYCBpZiB0aGUgcG9vbCBpcyBub3QgYEFjdGl2ZWAKLSBgIkVtZXJnZW5jeVdpdGhkcmF3YWxBbHJlYWR5UmVxdWVzdGVkImAgaWYgYSByZXF1ZXN0IGFscmVhZHkgZXhpc3RzIGZvciB0aGUgcG9vbAAAAAAAGnJlcXVlc3RfZW1lcmdlbmN5X3dpdGhkcmF3AAAAAAAEAAAAAAAAAAVhZG1pbgAAAAAAABMAAAAAAAAAB3Bvb2xfaWQAAAAABAAAAAAAAAANdG9rZW5fYWRkcmVzcwAAAAAAABMAAAAAAAAABmFtb3VudAAAAAAACwAAAAA=",
        "AAAAAAAAAc9XaXRoZHJhdyBzdXJwbHVzIGZ1bmRzIG5vdCBsb2NrZWQgYnkgYWN0aXZlIGFwcGxpY2F0aW9ucy4KCkxvY2tlZCBmdW5kcyA9IHN1bSBvZiAoYXBwcm92ZWRfYW1vdW50IC0gYW1vdW50X2NsYWltZWQpIGZvciBldmVyeQphcHBsaWNhdGlvbiB3aG9zZSBzdGF0dXMgaXMgYEFwcHJvdmVkYCBvciBgUGVuZGluZ2AuClN1cnBsdXMgPSBwb29sLmNvbGxlY3RlZCAtIGxvY2tlZF9mdW5kcy4KCiMgUGFuaWNzCi0gYENvbnRyYWN0RXJyb3I6OlBvb2xOb3RGb3VuZGAgaWYgcG9vbF9pZCBpcyBpbnZhbGlkCi0gYENvbnRyYWN0RXJyb3I6OkxvY2tlZEZ1bmRzT3ZlcmZsb3dgIGlmIHN1bW1pbmcgbG9ja2VkIGZ1bmRzIG92ZXJmbG93cwotIGBDb250cmFjdEVycm9yOjpJbnNvbHZlbmN5YCBpZiBsb2NrZWQgPiBjb2xsZWN0ZWQKLSBgQ29udHJhY3RFcnJvcjo6Tm9TdXJwbHVzVG9XaXRoZHJhd2AgaWYgc3VycGx1cyA9PSAwAAAAABp3aXRoZHJhd191bmFsbG9jYXRlZF9mdW5kcwAAAAAAAgAAAAAAAAAHcG9vbF9pZAAAAAAEAAAAAAAAAA10b2tlbl9hZGRyZXNzAAAAAAAAEwAAAAA=",
        "AAAAAAAAAsVTZXQgYXBwbGljYXRpb24gbWlsZXN0b25lcyBhbmQgZW5mb3JjZSBzdW0oYW1vdW50cykgPT0gYXBwcm92ZWRfYW1vdW50LgoKSXNzdWUgIzE2NjE6IG1pbGVzdG9uZSB0b3RhbHMgYXJlIHZhbGlkYXRlZCBhZ2FpbnN0IHRoZSBzdHVkZW50J3MKYGFwcHJvdmVkX2Ftb3VudGAgcmF0aGVyIHRoYW4gdGhlIHBvb2wgZ29hbCwgc28gc2V2ZXJhbCBzdHVkZW50cyBjYW4Kc2hhcmUgb25lIHBvb2wuIE1pbGVzdG9uZXMgc3RhcnQgdW5yZWxlYXNlZDsgdGhlIGxpbmtlZCBzY2hvb2wgbXVzdApjYWxsIFtgQ29udHJhY3Q6OnJlbGVhc2VfbWlsZXN0b25lYF0gYmVmb3JlIHRoZSBzdHVkZW50IGNhbiBjbGFpbS4KCiMgUGFuaWNzCi0gYENvbnRyYWN0RXJyb3I6OlBvb2xOb3RGb3VuZGAgaWYgcG9vbF9pZCBpcyBpbnZhbGlkCi0gYENvbnRyYWN0RXJyb3I6OlN0dWRlbnRIYXNOb3RBcHBsaWVkYCBpZiB0aGUgc3R1ZGVudCBuZXZlciBhcHBsaWVkCi0gYCJBcHBsaWNhdGlvbiBpcyBub3QgYXBwcm92ZWQiYCBpZiB0aGUgYXBwbGljYXRpb24gaGFzIG5vdCBiZWVuCmFwcHJvdmVkIHZpYSBgYXBwcm92ZV9hcHBsaWNhdGlvbmAgKElzc3VlICMxMzQ1KQotIGBDb250cmFjdEVycm9yOjpNaWxlc3RvbmVUb3RhbE1pc21hdGNoYCBpZiB0aGUgc3VtIG9mIG1pbGVzdG9uZQphbW91bnRzIGRvZXMgbm90IGVxdWFsIHRoZSBzdHVkZW50J3MgYXBwcm92ZWQgYW1vdW50AAAAAAAAHHNldHVwX2FwcGxpY2F0aW9uX21pbGVzdG9uZXMAAAADAAAAAAAAAAdwb29sX2lkAAAAAAQAAAAAAAAAB3N0dWRlbnQAAAAAEwAAAAAAAAAKbWlsZXN0b25lcwAAAAAD6gAAB9AAAAAJTWlsZXN0b25lAAAAAAAAAA==",
        "AAAAAAAAAX5SZXR1cm4gdGhlIG51bWJlciBvZiBzZWNvbmRzIGFuIGFkbWluIG11c3Qgd2FpdCBhZnRlcgpgcmVxdWVzdF9lbWVyZ2VuY3lfd2l0aGRyYXcoKWAgYmVmb3JlIGBleGVjdXRlX2VtZXJnZW5jeV93aXRoZHJhdygpYAp3aWxsIHN1Y2NlZWQuCgpUaGlzIGNvcnJlc3BvbmRzIHRvIHRoZSBjb21waWxlLXRpbWUgY29uc3RhbnQgYEdSQUNFX1BFUklPRF9TRUNTYAooY3VycmVudGx5IDg2IDQwMCBzZWNvbmRzLCBpLmUuIDI0IGhvdXJzKS4gT2ZmLWNoYWluIGludGVncmF0b3JzCnNob3VsZCBjYWxsIHRoaXMgZ2V0dGVyIHJhdGhlciB0aGFuIGhhcmQtY29kaW5nIHRoZSB2YWx1ZSBzbyB0aGV5CnJlbWFpbiBjb3JyZWN0IGlmIHRoZSBjb25zdGFudCBpcyBldmVyIHVwZGF0ZWQuAAAAAAAfZ2V0X2VtZXJnZW5jeV9ncmFjZV9wZXJpb2Rfc2VjcwAAAAAAAAAAAQAAAAY=",
        "AAAAAAAAAYtSZXR1cm4gdGhlIG51bWJlciBvZiBsZWRnZXJzIGEgZG9ub3IgbXVzdCB3YWl0IGFmdGVyIGEgcG9vbCdzIGRlYWRsaW5lCmJlZm9yZSBgcmVmdW5kX2RvbmF0aW9uKClgIHdpbGwgc3VjY2VlZC4KClRoaXMgY29ycmVzcG9uZHMgdG8gdGhlIGNvbXBpbGUtdGltZSBjb25zdGFudCBgUkVGVU5EX0dSQUNFX1BFUklPRF9MRURHRVJTYAooY3VycmVudGx5IDE3IDI4MCBsZWRnZXJzLCDiiYggMjQgaG91cnMgYXQgYSA1LXNlY29uZCBsZWRnZXIgY2FkZW5jZSkuCk9mZi1jaGFpbiBpbnRlZ3JhdG9ycyBzaG91bGQgY2FsbCB0aGlzIGdldHRlciByYXRoZXIgdGhhbiBoYXJkLWNvZGluZyB0aGUKdmFsdWUgc28gdGhleSByZW1haW4gY29ycmVjdCBpZiB0aGUgY29uc3RhbnQgaXMgZXZlciB1cGRhdGVkLgAAAAAfZ2V0X3JlZnVuZF9ncmFjZV9wZXJpb2RfbGVkZ2VycwAAAAAAAAAAAQAAAAQ=" ]),
      options
    )
  }
  public readonly fromJSON = {
    donate: this.txFromJSON<null>,
        upgrade: this.txFromJSON<null>,
        version: this.txFromJSON<u32>,
        get_pool: this.txFromJSON<readonly [u32, string, i128, i128, boolean, u64]>,
        save_pool: this.txFromJSON<null>,
        set_admin: this.txFromJSON<null>,
        close_pool: this.txFromJSON<null>,
        claim_funds: this.txFromJSON<null>,
        create_pool: this.txFromJSON<u32>,
        has_applied: this.txFromJSON<boolean>,
        apply_to_pool: this.txFromJSON<null>,
        get_milestones: this.txFromJSON<Array<Milestone>>,
        get_pool_count: this.txFromJSON<u32>,
        get_pool_state: this.txFromJSON<PoolState>,
        get_pool_token: this.txFromJSON<string>,
        set_pool_state: this.txFromJSON<null>,
        set_pool_token: this.txFromJSON<null>,
        get_application: this.txFromJSON<Option<Application>>,
        get_donor_count: this.txFromJSON<u32>,
        get_pool_school: this.txFromJSON<string>,
        refund_donation: this.txFromJSON<null>,
        register_school: this.txFromJSON<null>,
        get_contribution: this.txFromJSON<i128>,
        get_creation_fee: this.txFromJSON<i128>,
        get_pool_signers: this.txFromJSON<readonly [u32, Array<string>]>,
        get_total_raised: this.txFromJSON<i128>,
        set_creation_fee: this.txFromJSON<null>,
        donate_with_token: this.txFromJSON<null>,
        get_all_campaigns: this.txFromJSON<Array<u32>>,
        get_campaign_goal: this.txFromJSON<i128>,
        get_pool_deadline: this.txFromJSON<u32>,
        get_pool_metadata: this.txFromJSON<readonly [string, string]>,
        release_milestone: this.txFromJSON<null>,
        set_pool_deadline: this.txFromJSON<null>,
        get_claimed_amount: this.txFromJSON<i128>,
        get_released_flags: this.txFromJSON<Array<boolean>>,
        get_released_total: this.txFromJSON<i128>,
        get_unclaimed_fees: this.txFromJSON<i128>,
        release_milestones: this.txFromJSON<null>,
        revoke_application: this.txFromJSON<null>,
        approve_application: this.txFromJSON<null>,
        claim_protocol_fees: this.txFromJSON<i128>,
        get_school_metadata: this.txFromJSON<Buffer>,
        create_pool_with_fee: this.txFromJSON<u32>,
        get_campaign_balance: this.txFromJSON<i128>,
        get_last_donation_at: this.txFromJSON<u64>,
        is_school_registered: this.txFromJSON<boolean>,
        get_application_count: this.txFromJSON<u32>,
        create_pool_for_school: this.txFromJSON<u32>,
        get_application_status: this.txFromJSON<ApplicationStatus>,
        get_crowdfunding_token: this.txFromJSON<string>,
        set_application_status: this.txFromJSON<null>,
        set_crowdfunding_token: this.txFromJSON<null>,
        get_saved_pool_metadata: this.txFromJSON<readonly [string, string, string]>,
        create_campaign_with_fee: this.txFromJSON<u32>,
        get_application_by_index: this.txFromJSON<Option<readonly [u32, string, string]>>,
        get_emergency_withdrawal: this.txFromJSON<EmergencyWithdrawalRequest>,
        execute_emergency_withdraw: this.txFromJSON<null>,
        get_max_description_length: this.txFromJSON<u32>,
        request_emergency_withdraw: this.txFromJSON<null>,
        withdraw_unallocated_funds: this.txFromJSON<null>,
        setup_application_milestones: this.txFromJSON<null>,
        get_emergency_grace_period_secs: this.txFromJSON<u64>,
        get_refund_grace_period_ledgers: this.txFromJSON<u32>
  }
}