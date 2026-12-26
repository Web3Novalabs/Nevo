# Nevo Smart Contract

## Overview

Nevo is a Soroban-based smart contract that enables decentralized donation pools for educational sponsorships. The contract manages the complete lifecycle of funding pools: creation, donations, student applications, approvals, milestone-based disbursements, and fund claims.

### Key Features

- **Donation Pools**: Create and manage funding pools with specific educational goals
- **Student Applications**: Enable students to apply to pools with application data and milestones
- **School Integration**: Link pools to registered schools for application approval workflows
- **Milestone-Based Disbursements**: Support streamed payments through developer-defined milestones
- **Refund Mechanism**: Donors can request refunds after pool deadlines with grace periods
- **Admin Controls**: Platform administrators set fees, register schools, and oversee operations
- **Event System**: Comprehensive event emission for on-chain activity tracking and indexing

---

## Project Structure

```
nevo_contract/
├── contracts/
│   └── nevo/
│       ├── src/
│       │   ├── lib.rs                        # Main contract implementation
│       │   ├── test.rs                       # Core functionality tests
│       │   ├── test_issues.rs                # Issue-specific validation tests
│       │   ├── test_auth_bypass.rs           # Authorization and security tests
│       │   ├── test_numeric_overflow.rs      # Numeric overflow edge cases
│       │   ├── test_timestamp_edge_cases.rs  # Deadline and timing edge cases
│       │   └── test_token_transfer_errors.rs # Token operation error handling
│       └── Cargo.toml
├── Cargo.toml                                # Workspace configuration
├── README.md                                 # This file
├── EVENTS_REFERENCE.md                       # Event system documentation
└── EVENT_EMISSION_TESTS.md                   # Event test documentation
```

---

## Data Model

### Core Entities

#### Pool

Represents a donation pool for a specific educational cause.

```rust
pub struct Pool {
    pub sponsor: Address,              // Pool creator/administrator
    pub goal: u128,                    // Target funding amount
    pub collected: u128,               // Current amount raised
    pub is_closed: bool,               // Whether pool has been closed
    pub state: PoolState,              // Current state (Active, Paused, Completed, etc.)
    pub application_deadline: u64,     // Timestamp deadline for student applications
}
```

**Pool States:**
- `Active`: Pool is accepting donations and applications
- `Paused`: Pool temporarily halted
- `Completed`: Goal has been reached
- `Cancelled`: Pool was cancelled
- `Disbursed`: Funds have been distributed to students
- `Closed`: Pool is permanently closed

`close_pool` requires sponsor authorization and accepts `Disbursed` or
`Cancelled` pools. Creation enters `Active`, and an accounting donation that
meets the goal enters `Completed`. Claims update disbursement accounting while
keeping the current state. Only the mock `set_pool_state` currently assigns
`Disbursed` or `Cancelled`. A production workflow still needs authorized
transitions with settlement and cancellation rules before the sponsor can
close a pool through that workflow.

Student disbursements count toward a pool-wide claim total. A successful
claim makes the pool ineligible for donor refunds. For an existing pool with
no aggregate, the contract can recover earlier claims from indexed
applications. Historical claims for students without an indexed application
require reconciliation from on-chain claim events before an upgrade.

#### Application

Tracks a student's approved funding, disbursement progress and approval status.

```rust
pub struct Application {
    pub approved_amount: i128,        // Total amount approved for the student
    pub amount_claimed: i128,         // Amount already withdrawn by the student
    pub status: ApplicationStatus,    // Pending | Approved | Rejected
}
```

#### ApplicationStatus

```rust
#[contracttype]
pub enum ApplicationStatus {
    Pending,
    Approved,
    Rejected,
}
```

The status is a typed enum, so invalid values (e.g. `"approved"`) cannot be
represented. It is stored only inside `Application`; there is no separate
status storage key.

**State machine:**

| From | To | Allowed when |
|------|----|--------------|
| `Pending` | `Approved` | Linked school (or admin) approves |
| `Pending` | `Rejected` | Linked school (or admin) rejects |
| `Approved` | `Rejected` | `amount_claimed == 0` (revocation) |
| `Rejected` | `Approved` | Linked school (or admin) re-approves |
| `Approved` | `Approved` | No-op / idempotent re-approval |
| `Rejected` | `Rejected` | No-op / idempotent re-rejection |

Any other transition fails with a typed error. In particular, an application
with `amount_claimed > 0` can never be rejected or revoked, so a partially
claimed student's remaining allocation stays locked. Approve, reject and
revoke each emit a distinct event.

#### Milestone

Represents a payment milestone for streamed disbursements.

```rust
pub struct Milestone {
    pub amount: u128,  // Amount for this milestone
}
```

### Storage Key Namespacing

The contract uses a hierarchical key system to organize persistent storage:

| Key Prefix | Purpose | Example |
|-----------|---------|---------|
| `pool_count` | Total number of pools created | Counter for generating pool IDs |
| `p` | Legacy pool data (replaced by direct ID indexing) | Compatibility layer |
| `metadata` | Pool title and description | `("metadata", pool_id)` |
| `pool_school` | School linked to a pool | `("pool_school", pool_id)` |
| `a_count_*` | Application count for a pool | `("a_count_", pool_id)` |
| `a_*` | Individual applications | `("a_", pool_id, app_id)` |
| `ap_*` | Application tracking by student | `("ap_", pool_id, student)` |
| `claimed_amount` | Claimed funds tracking | `("claimed_amount", pool_id, student)` |
| `milestones` | Student milestones | `("milestones", pool_id, student)` |
| `pool_deadline_ts` | Refund deadline (timestamp, seconds) | `("pool_deadline_ts", pool_id)` |
| `pool_deadline` | Legacy refund deadline (ledger sequence, pre-#1901) | `("pool_deadline", pool_id)` |
| `school_reg` | Registered school mapping | `("school_reg", school_address)` |
| `admin` | Platform admin address | "admin" |
| `unclaimed_fees` | Accumulated protocol fees, per token | `("unclaimed_fees", token)` |
| `pool_approved` | Sum of approved amounts in a pool | `("pool_approved", pool_id)` |
| `creation_fee` | Pool creation fee | "creation_fee" |

### Storage Tiers and TTL Strategy

Soroban persistent storage entries expire after their time-to-live (TTL) elapses
and must be restored before they can be read again. To keep long-running pools
usable without manual restore operations, the contract splits state between
**instance** and **persistent** storage and actively extends TTLs.

#### Instance storage (contract-wide config)

Global configuration is stored in instance storage, which shares a single TTL
with the contract instance:

- `admin` — platform administrator address
- `creation_fee` — pool creation fee
- `crowdfunding_token` — token used for crowdfunding donations
- `pool_count` — total number of pools created (pool ID counter)

The instance TTL is extended on every write to these values, so the contract
instance stays alive as long as it is being used.

#### Persistent storage (per-entity data)

Entity data lives in persistent storage and has its own TTL per key:

- Pools (`pool`, `metadata`, `pool_school`, `pool_deadline`, ...)
- Contributions and donor markers (`contribution`, `(pool_id, "donor", donor)`)
- Applications (`a_*`, `ap_*`, `app_status`, `milestones`, `claimed_amount`)
- School registrations (`school_reg`) and accumulated fees (`unclaimed_fees`)
### Storage Key Namespacing and Tiers

Every key the contract writes, with the storage tier it lives in. **Instance**
entries share one TTL with the contract instance; **persistent** entries each
have their own TTL.

| Key | Tier | Holds | Written by |
|-----|------|-------|------------|
| `admin` | instance | Platform admin address | `set_admin` |
| `schema_version` | instance | Storage schema version | first `set_admin`, `migrate` |
| `pool_count` | instance | Pool ID counter | `create_pool` |
| `creation_fee` | instance | Fee charged on pool creation | `set_creation_fee` |
| `treasury` | instance | Recipient of claimed protocol fees (defaults to the admin) | `set_treasury` |
| `crowdfunding_token` | instance | Global donation token | `set_crowdfunding_token` |
| `unclaimed_fees` | instance | Accumulated protocol fees | `claim_funds`, `create_pool_with_fee`, `claim_protocol_fees` |
| `pool_id` (a bare `u32`) | persistent | The `Pool` record | pool lifecycle calls, `donate*`, `refund_donation`, `claim_funds` |
| `("metadata", pool_id)` | persistent | Pool title and description | `create_pool` |
| `("saved_metadata", pool_id)` | persistent | Description, URL and image hash | `save_pool` |
| `("pool_signers", pool_id)` | persistent | Multisig threshold and signers | `save_pool` |
| `("pool_school", pool_id)` | persistent | School linked to the pool | `create_pool_for_school` |
| `("pool_token", pool_id)` | persistent | Per-pool token override | `set_pool_token` |
| `("pool_deadline_ts", pool_id)` | persistent | Refund deadline (timestamp, seconds) | `set_pool_deadline` |
| `("pool_deadline", pool_id)` | persistent | Legacy refund deadline (ledger sequence, pre-#1901); removed by `set_pool_deadline` | — |
| `("pool_claimed", pool_id)` | persistent | Total claimed from the pool | `claim_funds` |
| `("emergency_withdraw", pool_id)` | persistent | Pending emergency withdrawal | `request_emergency_withdraw` |
| `("school_reg", school)` | persistent | Registered school metadata hash | `register_school` |
| `("a_count_", pool_id)` | persistent | Application count | `apply_to_pool` |
| `("a_", pool_id, index)` | persistent | Application by index | `apply_to_pool` |
| `("ap_", pool_id, student)` | persistent | Applicant marker | `apply_to_pool` |
| `("claimed_amount", pool_id, student)` | persistent | The `Application` record | `apply_to_pool`, status changes, `claim_funds` |
| `("milestones", pool_id, student)` | persistent | Milestone schedule | `setup_application_milestones` |
| released flags / total (per student) | persistent | Released milestones and amount | `setup_application_milestones`, `release_milestone(s)` |
| `(pool_id, "contribution", donor)` | persistent | Donor's current contribution | `donate*`, `refund_donation` |
| `(pool_id, "donor", donor)` | persistent | Donor currently has funds in the pool | `donate*`, removed by `refund_donation` |
| `(pool_id, "ever", donor)` | persistent | Donor has ever contributed | `donate*` |
| `(pool_id, "d_count")` | persistent | Current donor count | `donate*`, `refund_donation` |
| `(pool_id, "l_count")` | persistent | Lifetime donor count | `donate*` |

Global configuration is small, read on most calls, and must not expire while any
pool is alive, so it lives in instance storage. Anything that grows with pools,
donors or applications is persistent.

#### Moving a key between tiers

`unclaimed_fees` and `crowdfunding_token` were persistent before issue #1812.
Reads check instance storage first and fall back to the legacy persistent
entry, so a contract upgraded in place keeps working. The next write puts the
value in instance storage and removes the persistent entry, which completes the
migration for that key. A contract deployed fresh never has a persistent copy.

### TTL Strategy

Soroban entries expire when their time-to-live (TTL) elapses and must be
restored before they can be read again. To keep long-running pools usable
without manual restores:

- **Every persistent write goes through `put_persistent`**, which writes the
  entry and extends its TTL in one step. No persistent entry is written with
  only the network default TTL. Reads that touch an entry (`get_contribution`,
  `get_donor_count`, ...) extend it too.
- **Every state-changing entrypoint extends the instance TTL**, not only the
  ones that write config. A pool that only sees donations, refunds and claims
  therefore keeps the instance, and the config in it, alive.
- Extensions only happen when the remaining TTL is below the threshold, so
  repeated calls do not pay for repeated extensions.

#### Named TTL constants

| Constant | Value (ledgers) | Purpose |
|----------|-----------------|---------|
| `PERSISTENT_TTL_THRESHOLD` | 17_280 (~24 h) | Extend a persistent entry when its remaining TTL drops below this |
| `PERSISTENT_TTL_EXTEND` | 518_400 (~30 days) | TTL applied when a persistent entry is extended |
| `INSTANCE_TTL_THRESHOLD` | 17_280 (~24 h) | Extend the instance when its remaining TTL drops below this |
| `INSTANCE_TTL_EXTEND` | 518_400 (~30 days) | TTL applied when the instance is extended |

An entry that nobody touches for more than `PERSISTENT_TTL_EXTEND` ledgers needs
restoring. A pool used at least once per window never does.

#### Testing TTLs

`test_issue_1812_ttl_and_storage_tiers.rs` asserts the remaining TTL of every
entry a call writes (via `get_ttl`) and advances the ledger past
`PERSISTENT_TTL_EXTEND` with the `test_support` helpers
(`advance_almost_to_ttl_expiry`, `advance_past_persistent_extend`) to show a pool
stays usable across several windows. The test environment does not archive an
expired entry on read, so remaining TTL is the signal to assert on.

---

## Refund Behaviour

`refund_donation` lowers `pool.collected` and then **recomputes the pool state**
so it stays consistent with the collected amount:

- If the pool was `Completed` and `collected` drops below `goal`, the state
  returns to `Active`.
- If `collected` still meets or exceeds `goal`, the state remains `Completed`.

A refund is always for the donor's whole contribution, so every refund is a
**full refund**: the donor marker `(pool_id, "donor", donor)` is removed and the
pool's current donor count is decremented (checked, so it cannot underflow). The
`don_refnd` event carries the updated count. A later re-donation by the same
address counts as a current donor again; `get_lifetime_donor_count` counts them
only once. Every entry the refund writes has its TTL extended.

---

## Contract Functions

### Admin Operations

#### `set_admin(env, admin)`
Sets the platform administrator address.
- **Authorization**: Requires admin address to sign
- **Events**: Emits `ADMIN_SET` event

#### `pause(env, admin)` / `unpause(env, admin)`
Stops or resumes the whole contract (circuit breaker). While paused, every
state-changing function fails with `ContractPaused`, except the ones needed for
recovery: `unpause`, `upgrade`, `request_emergency_withdraw` and
`execute_emergency_withdraw`. Getters keep working. `set_admin` is blocked too,
so unpause first to change the admin.
- **Authorization**: Requires the stored admin to sign
- **Errors**: `AdminNotSet`, `UnauthorizedAdmin`, `ContractPaused` (already paused), `ContractNotPaused`
- **Events**: Emits `paused` / `unpaused` with the admin address

#### `is_paused(env) -> bool`
Returns whether the whole contract is paused. This is separate from a pool's own `Paused` state.

#### `migrate(env, admin)`
Runs the pending storage migrations after `upgrade` and records the new storage
schema version. Each step runs once; calling it again when storage is current
does nothing. See [Upgrading a Deployed Contract](#upgrading-a-deployed-contract).
- **Authorization**: Requires the stored admin to sign
- **Errors**: `AdminNotSet`, `UnauthorizedAdmin`, `SchemaDowngrade` (stored version is newer than the code)

#### `register_school(env, admin, school)`
Registers a school for pool linkage and application approvals.
- **Authorization**: Requires admin to sign
- **Errors**: `UnauthorizedAdmin`, `AdminNotSet`
- **Events**: Emits `SCHOOL_REG` event

#### `is_school_registered(env, school) -> bool`
Checks if a school is registered in the system.

---

### Pool Management

#### `create_pool(env, creator, title, description, goal, application_deadline) -> u32`
Creates a new donation pool.
- **Authorization**: Requires `creator` to sign (`creator.require_auth()`).
- **Fee**: Always charges the configured creation fee (if > 0) in the configured crowdfunding token (`set_crowdfunding_token`).
- **Returns**: Pool ID
- **Constraints**: Description must be ≤ 500 characters; `application_deadline` is a ledger timestamp (seconds)
- **Events**: Emits `FEE_PAID` (if fee > 0) and `POOL_CREATED` event with creator, goal, title, and description

#### `create_pool_for_school(env, creator, title, description, goal, school, application_deadline) -> u32`
Creates a pool linked to a registered school and charges the configured creation fee (if > 0).
- **Authorization**: Requires `creator` and `school` to sign
- **Errors**: `SchoolNotRegistered`, `CrowdfundingTokenNotSet`
- **Events**: Emits `FEE_PAID` (if fee > 0), `POOL_CREATED`, and `schl_lnkd`

#### `set_pool_deadline(env, pool_id, deadline)`
Sets the explicit refund deadline for a pool.
- **Authorization**: Requires pool sponsor to sign
- **Constraints**: `deadline` is a timestamp (seconds) in the future and at most `MAX_POOL_DEADLINE_SECS` ahead; `deadline >= application_deadline`; contradictory deadlines are rejected
- **Events**: Emits `ddln_set` event

#### `create_pool_with_fee(env, creator, title, description, goal, application_deadline, fee_token) -> u32` *(deprecated alias)*
Deprecated thin alias for `create_pool` (along with `create_campaign_with_fee`). Retained for backwards compatibility with existing callers; validates `fee_token` against the configured crowdfunding token when a fee is due and routes through the shared internal pool creator.
- **Authorization**: Requires `creator` to sign
- **Constraints**: A non-zero fee must be paid in the crowdfunding token set via `set_crowdfunding_token`
- **Errors**: `CrowdfundingTokenNotSet`, `InvalidTokenAddress`

#### `get_pool(env, pool_id) -> (u32, Address, u128, u128, bool, u64)`
Retrieves pool information as a tuple.
- **Returns**: (pool_id, sponsor, goal, collected, is_closed, deadline)
- **Errors**: `PoolNotFound`

#### `get_pool_metadata(env, pool_id) -> (String, String)`
Retrieves pool title and description.

#### `get_pool_school(env, pool_id) -> Address`
Retrieves the school linked to a pool.

#### `get_pool_count(env) -> u32`
Returns the total number of pools created.

#### `get_total_raised(env, pool_id) -> u128`
Returns the total amount donated to a pool.

#### Read Getters

The following read-only getters expose pool and protocol state so clients can
render it without guessing or reconstructing values from events.

##### `get_pool_token(env, pool_id) -> Address`
Returns the token address configured for a pool via `set_pool_token`.
- **Returns**: The pool's token `Address`
- **Errors**: `PoolNotFound` if the pool does not exist

##### `get_pool_state(env, pool_id) -> PoolState`
Returns the current `PoolState` of a pool (`Active`, `Paused`, `Completed`,
`Cancelled`, `Disbursed`, or `Closed`). This value is not included in
`get_pool`.
- **Returns**: The pool's `PoolState`
- **Errors**: `PoolNotFound` if the pool does not exist

##### `get_unclaimed_fees(env, token) -> i128`
Returns the protocol fees accrued in `token` that have not yet been claimed.
Fees are tracked per token, and `claim_protocol_fees(admin, token)` pays out
only that token's balance, to the treasury (see `get_treasury`).
- **Returns**: The unclaimed fee balance as `i128` (0 when none accrued)

##### `set_treasury(env, admin, treasury)`
Sets the address that receives claimed protocol fees, so revenue can go to an
address (e.g. a multisig) other than the admin.
- **Authorization**: Admin only
- **Errors**: `AdminNotSet`, `UnauthorizedAdmin`
- **Events**: Emits `trsry_set` with the treasury address

##### `get_treasury(env) -> Address`
Returns the protocol fee treasury, or the admin when no treasury has been set.
- **Errors**: `AdminNotSet` if neither a treasury nor an admin is set

##### `get_emergency_withdrawal(env, pool_id) -> EmergencyWithdrawalRequest`
Returns the pending emergency withdrawal request for a pool.
- **Returns**: The `EmergencyWithdrawalRequest` for the pool
- **Errors**: `PoolNotFound` if the pool does not exist;
  `EmergencyWithdrawalNotRequested` if no emergency withdrawal is pending

---
=======

### Donation Operations

#### `donate(env, pool_id, donor, amount)`
Donates to a pool.
- **Constraints**: Pool must be Active, not Closed
- **Tracking**: Tracks individual donor contributions
- **Events**: Emits `DONATION_MADE` event with donor, amount, and new collected total

#### `get_donor_count(env, pool_id) -> u32`
Returns the number of donors who currently have funds in the pool. A donor stops
counting after a full refund and counts again if they donate afterwards.

#### `get_lifetime_donor_count(env, pool_id) -> u32`
Returns the number of distinct donors who ever contributed, including donors who
have since been refunded. It never decreases. Pools that took donations before
this counter existed report only donors seen since the upgrade.

#### `get_contribution(env, pool_id, donor) -> u128`
Returns the total contribution amount for a specific donor in a pool.

---

### Application Management

#### `apply_to_pool(env, pool_id, student, application_data)`
Allows a student to apply to a pool.
- **Authorization**: Requires student to sign
- **Constraints**: Student can only apply once per pool
- **Status**: Sets initial status to `ApplicationStatus::Pending`
- **Errors**: `PoolNotFound`, `DuplicateApplication`
- **Events**: Emits `APPLICATION_SUBMITTED` event with student and app count

#### `approve_application(env, pool_id, school, student, approved)`
Allows the linked school (or the platform admin) to approve or reject an application.
- **Authorization**: Requires the linked school or admin to sign
- **Transitions**: Enforced per the state machine above; rejecting an application with `amount_claimed > 0` fails
- **Errors**: `OnlyLinkedSchoolCanApprove`, `StudentHasNotApplied`, invalid-transition error
- **Events**: Emits distinct approve, reject and revoke events with student and new status

#### `set_approved_amount(env, school, pool_id, student, amount)`
Sets how much an approved student may claim. Until it is called, the approved
amount is zero and nothing can be claimed.
- **Authorization**: Requires the linked school to sign
- **Constraints**: The application must be `Approved`, `amount` must be positive and at least what the student has already claimed, and the pool's approved amounts together cannot exceed `pool.collected`. Changing the amount requires setting the milestones up again
- **Errors**: `PoolNotFound`, `PoolIsClosed`, `InvalidPoolState`, `OnlyLinkedSchoolCanApprove`, `StudentHasNotApplied`, `ApplicationNotApproved`, `InvalidAmount`, `Insolvency`
- **Events**: Emits `app_amt` event with student and amount

#### `get_application_status(env, pool_id, student) -> ApplicationStatus`
Returns the typed status of a student's application (`Pending`, `Approved` or `Rejected`).
- **Errors**: `StudentHasNotApplied`

---

### Milestone & Disbursement Operations

#### `setup_application_milestones(env, pool_id, student, milestones: Vec<Milestone>)`
Sets up payment milestones for an approved student.
- **Authorization**: Requires the linked school (or the platform admin) to sign — the student cannot configure their own schedule
- **Constraints**: Sum of milestone amounts must equal the student's approved amount
- **Errors**: `PoolNotFound`, `OnlyLinkedSchoolCanApprove`
- **Events**: Emits `MILESTONES_SET` event

#### `get_milestones(env, pool_id, student) -> Vec<Milestone>`
Retrieves the milestones for a student.

#### `claim_funds(env, student, pool_id, claim_amount, token_address)`
Allows an approved student to claim funds in installments.
- **Authorization**: Requires student to sign
- **Constraints**: Can only claim up to approved_amount - amount_claimed
- **Events**: Emits `FUNDS_CLAIMED` event
- **Returns**: New claimed total

#### `get_claimed_amount(env, pool_id, student) -> i128`
Returns the total amount a student has claimed from a pool.

#### `get_application(env, pool_id, student) -> Option<Application>`
Returns the full Application record with approved and claimed amounts.

---

### Advanced Operations

#### `withdraw_unallocated_funds(env, pool_id, token_address)`
Allows pool sponsor to withdraw surplus funds not locked by active applications.
- **Authorization**: Requires pool sponsor to sign
- **Calculation**: Surplus = collected - sum(approved_amount - amount_claimed for Approved/Pending apps)
- **Constraints**: Pool must exist, surplus must be > 0
- **Events**: Updates pool state

#### `set_application_status(env, caller, pool_id, student, status: ApplicationStatus)`
Sets the approval status for a student application, under the same rules as
`approve_application`.
- **Authorization**: Requires the linked school or the platform admin to sign
- **Constraints**: The student must have applied, the pool must not be closed or cancelled, and the status cannot change once funds have been claimed
- **Errors**: `PoolNotFound`, `PoolIsClosed`, `InvalidPoolState`, `UnauthorizedAdmin`, `StudentHasNotApplied`, `InvalidStatusTransition`

---

## Error Handling

All contract errors are defined in `ContractError` enum with numeric codes. The table below shows the first codes only; see [ERRORS.md](ERRORS.md) for the full, authoritative list (codes are append-only):

| Code | Error | Description |
|------|-------|-------------|
| 1 | `PoolNotFound` | Pool with given ID does not exist |
| 2 | `InvalidPoolState` | Pool is not in the required state for operation |
| 3 | `UnauthorizedAdmin` | Caller is not the platform admin |
| 4 | `PoolIsClosed` | Operation rejected because pool is closed |
| 5 | `DuplicateApplication` | Student already applied to this pool |
| 6 | `StudentHasNotApplied` | Student has not applied to this pool |
| 7 | `OnlyLinkedSchoolCanApprove` | Only linked school can approve applications |
| 8 | `PoolNotDisbursedOrRefunded` | Pool not in required state for closure |
| 9 | `AdminNotSet` | No admin has been configured |
| 10 | `NoUnclaimedFees` | No accumulated protocol fees |
| 11 | `InvalidFee` | Fee value is invalid |
| 12 | `PoolNotExpired` | Pool deadline has not passed |
| 13 | `NoContributionToRefund` | Donor has no contribution to refund |
| 14 | `SchoolNotRegistered` | School is not registered |
| 15 | `EmergencyWithdrawalAlreadyRequested` | Emergency withdrawal already pending for this pool |
| 16 | `EmergencyWithdrawalNotRequested` | No emergency withdrawal pending for this pool |
| 17 | `InsufficientPoolFunds` | Amount exceeds the pool's remaining `collected` balance |
| 18 | `EmergencyRequesterNotAdmin` | Requesting admin was rotated out before execution |
| 19 | `InvalidAmount` | Amount must be positive |

---

## Event System

The contract emits events for all state-changing operations, enabling real-time tracking and indexing.

### Event Topics

| Event | Symbol | Emitted By |
|-------|--------|-----------|
| Pool Created | `pool_crtd` | `create_pool()` |
| Donation Made | `donation` | `donate()` |
| Contribution | `contrib` | (token-based donations) |
| Pool Closed | `pool_cls` | `close_pool()` |
| Application Submitted | `app_sub` | `apply_to_pool()` |
| Application Approved | `app_aprvd` | `approve_application()` |
| Amount Approved | `app_amt` | `set_approved_amount()` |
| Milestones Set | `mile_set` | `setup_application_milestones()` |
| Funds Claimed | `fund_clmd` | `claim_funds()` |
| Fees Claimed | `fees_clmd` | (fee claiming operations) |
| Donation Refund | `don_refnd` | (refund operations) |
| Deadline Set | `ddln_set` | (deadline setting) |
| Pool State Set | `pool_stat` | (state changes) |
| Emergency Withdrawal Cancelled | `emrg_cncl` | `cancel_emergency_withdraw()` |
| School Registered | `schl_reg` | `register_school()` |
| Admin Set | `admin_set` | `set_admin()` |
| Contract Paused | `paused` | `pause()` |
| Contract Unpaused | `unpaused` | `unpause()` |
| Fee Updated | `fee_upd` | (fee updates) |

For detailed event documentation, see [EVENTS_REFERENCE.md](./EVENTS_REFERENCE.md).

---

## Building and Testing

### Prerequisites

- Rust toolchain with Soroban support
- Soroban CLI
- `cargo` package manager

### Build

```bash
cd nevo_contract
cargo build --release --target wasm32-unknown-unknown
```

### Run Tests

#### All Tests
```bash
cargo test
```

#### Specific Test Suite
```bash
cargo test --test test_issues
cargo test --test test_auth_bypass
cargo test --test test_numeric_overflow
cargo test --test test_timestamp_edge_cases
cargo test --test test_token_transfer_errors
```

#### With Output
```bash
cargo test -- --nocapture
```

---

## Test Files

The contract includes comprehensive test coverage organized by concern:

### `test.rs` - Core Functionality Tests
Tests the main contract functionality:
- Pool creation and retrieval
- Donation operations
- Student applications and approvals
- Milestone setup and management
- Fund claiming and disbursements
- Donor tracking and contributions

### `test_issues.rs` - Issue-Specific Validation Tests
Tests for specific GitHub issues and requirements:
- Emergency withdrawal grace period validation (Issue #460)
- Numeric overflow prevention
- Deadline validation edge cases
- State transition validation
- Contribution tracking accuracy

### `test_auth_bypass.rs` - Authorization and Security Tests
Tests that security mechanisms are properly enforced:
- Admin-only function protection
- Authentication requirement validation
- Cross-user authorization prevention
- Mock auth bypass prevention
- Role-based access control

### `test_numeric_overflow.rs` - Numeric Overflow Edge Cases
Tests arithmetic overflow handling:
- Addition overflow in fund collection
- Subtraction underflow in refunds
- Multiplication overflow in calculations
- Safe arithmetic operation verification
- Boundary condition handling

### `test_timestamp_edge_cases.rs` - Deadline and Timing Edge Cases
Tests timestamp and deadline logic:
- Grace period boundary conditions
- Deadline validation (future vs. past)
- Refund eligibility timing
- Deadline overflow prevention
- Deterministic timestamp handling in tests

### `test_token_transfer_errors.rs` - Token Operation Error Handling
Tests token transfer failure scenarios:
- Insufficient balance handling
- Invalid token contract rejection
- Failed transfer state preservation
- Partial transfer prevention
- Token operation error recovery

---

## Deployment

### Deploy to Testnet

`scripts/deploy-testnet.sh` builds and optimizes the contract, deploys it to
testnet, sets the admin, and sets the crowdfunding token to the native XLM
Stellar Asset Contract (SAC).

Prerequisites:

- Rust with the `wasm32v1-none` target (`rustup target add wasm32v1-none`)
- [Stellar CLI](https://developers.stellar.org/docs/tools/cli/install-cli)

```bash
cd nevo_contract
./scripts/deploy-testnet.sh
```

The script signs with the Stellar CLI identity `nevo-testnet-deployer`, which
becomes the contract admin. If that identity does not exist, the script creates
it and funds it with Friendbot. To use another funded identity, pass its name:

```bash
./scripts/deploy-testnet.sh my-identity
```

Progress goes to stderr and the resulting env lines to stdout:

```bash
# nevo_server/.env
CONTRACT_ID=C...
TOKEN_ADDRESS=C...

# nevo_frontend/.env.local
NEXT_PUBLIC_CONTRACT_ID=C...
```

Copy them into the two files and restart both apps. Every run deploys a new
contract with empty state. If a step fails after the deploy, the script has
already printed the new contract ID, so you can finish with
`stellar contract invoke`.

### Upgrading a Deployed Contract

The contract stores a storage schema version (`schema_version`, set on the
first `set_admin`). When the code expects a newer version than the one stored,
every state-changing function fails with `MigrationRequired` until the admin
runs `migrate`. Getters keep working. An upgrade has three steps:

```bash
# 1. Upload the new WASM and note the returned hash
stellar contract upload --wasm target/wasm32v1-none/release/nevo.wasm \
  --source <admin-identity> --network testnet

# 2. Point the contract at the new code
stellar contract invoke --id <CONTRACT_ID> --source <admin-identity> --network testnet \
  -- upgrade --admin <ADMIN_ADDRESS> --new_wasm_hash <WASM_HASH>

# 3. Run the storage migrations for the new schema version
stellar contract invoke --id <CONTRACT_ID> --source <admin-identity> --network testnet \
  -- migrate --admin <ADMIN_ADDRESS>
```

`migrate` is idempotent and refuses to run when the stored version is newer than
the code (`SchemaDowngrade`). A change to the storage layout bumps
`SCHEMA_VERSION` in `lib.rs` and adds the matching step to `run_migration_step`.

---

## Common Workflows

### Creating a Pool for a School

1. **Register School** (Admin)
   ```rust
   register_school(env, admin, school_address);
   ```

2. **Create Pool** (Pool Creator)
   ```rust
   let pool_id = create_pool_for_school(
       env,
       creator,
       "STEM Scholarship Fund",
       "Support for underprivileged STEM students",
       100_000_000,  // 100 XLM in stroops
       school_address,
       deadline_timestamp
   );
   ```

3. **Track Donations** (Donors)
   ```rust
   donate(env, pool_id, donor, 5_000_000);
   ```

### Student Application and Funding Flow

1. **Student Applies**
   ```rust
   apply_to_pool(env, pool_id, student, application_data);
   ```

2. **School Approves**
   ```rust
   approve_application(env, pool_id, school, student, true);
   ```

3. **School Sets the Approved Amount** (within what the pool has collected)
   ```rust
   set_approved_amount(env, school, pool_id, student, 100_000_000);
   ```

4. **Set Up Milestones** (Linked School or Admin)
   ```rust
   let milestones = Vec::from_array(&env, [
       Milestone { amount: 25_000_000 },
       Milestone { amount: 25_000_000 },
       Milestone { amount: 25_000_000 },
       Milestone { amount: 25_000_000 },
   ]);
   setup_application_milestones(env, pool_id, student, milestones);
   ```

5. **Release Milestones** (Linked School)
   ```rust
   release_milestone(env, pool_id, school, student, 0);
   ```

6. **Claim Funds** (Student, in installments)
   ```rust
   claim_funds(env, student, pool_id, 25_000_000, token_address);
   ```

---

## Configuration Constants

Key configuration values defined in the contract:

| Constant | Value | Purpose |
|----------|-------|---------|
| `MAX_DESCRIPTION_LENGTH` | 500 | Max characters in pool description |
| `MAX_URL_LENGTH` | 256 | Max characters for URL fields |
| `MAX_IMAGE_HASH_LENGTH` | 64 | Max characters for image hash |
| `GRACE_PERIOD_SECS` | 86400 | 24-hour grace period before an emergency withdrawal can execute |
| `GRACE_PERIOD_SECS` | 86400 | 24-hour grace period (legacy, seconds) |
| `REFUND_GRACE_PERIOD_SECS` | 86400 | 24-hour grace period applied to the refund window |
| `REFUND_GRACE_PERIOD_LEDGERS` | 17280 | Grace period for legacy (pre-#1901) ledger-sequence refund deadlines |

---

## Design Note: Unified Deadline Model

All pool deadlines use a **single time base: the ledger timestamp** (seconds,
issue #1901). The `application_deadline` set at pool creation is a timestamp
that gates donations and applications, and the refund deadline
(`pool_deadline_ts`) is also a timestamp, so the refund window opens at the
right moment however fast ledgers close. Refund deadlines set before #1901 were
ledger sequences; they are still honoured in ledger terms until the sponsor
sets a new deadline, which replaces them.

- **No contradictory deadlines**: `set_pool_deadline` rejects any value with
  `pool_deadline < application_deadline`.
- **Every pool has a reachable refund window**: when no explicit refund
  deadline is set, the refund window opens at
  `application_deadline + REFUND_GRACE_PERIOD_SECS`. A pool is therefore
  always refundable after its funding deadline plus the grace period, and the
  `deadline == 0` → `PoolNotExpired` dead end no longer exists.
- **Getters and events** report the effective refund deadline (explicit value
  if set, otherwise the derived one).
| `GRACE_PERIOD_SECS` | 86400 | 24-hour grace period for refunds |
| `REFUND_GRACE_PERIOD_SECS` | 86400 | 24-hour refund grace period |
| `REFUND_GRACE_PERIOD_LEDGERS` | 17280 | Grace period for legacy ledger-sequence refund deadlines |
| `PERSISTENT_TTL_THRESHOLD` | 100 | Min remaining TTL before extending persistent entries |
| `PERSISTENT_TTL_EXTEND` | 518400 | Target TTL for persistent entries (~30 days) |
| `INSTANCE_TTL_THRESHOLD` | 100 | Min remaining TTL before extending the instance |
| `INSTANCE_TTL_EXTEND` | 518400 | Target TTL for the instance (~30 days) |

---

## Future Enhancements

Potential improvements tracked in GitHub issues:

- [ ] Dynamic fee configuration
- [ ] Batch donation processing
- [ ] Advanced milestone conditions
- [ ] Integration with external data feeds
- [ ] Multi-signature pool operations
- [ ] Pool transfer functionality
- [ ] Dispute resolution mechanisms

---

## Security Considerations

### Authorization

- All state-changing operations require the appropriate party to sign
- Admin functions are protected by the `set_admin` mechanism
- School-only functions verify school registration

### Arithmetic Safety

- All arithmetic operations use checked methods to prevent overflow
- Numeric tests verify edge cases and boundary conditions

### Deadline Validation

- All deadlines use the ledger timestamp as the single time base (legacy ledger-sequence refund deadlines are honoured until replaced)
- `pool_deadline >= application_deadline` is enforced; contradictory deadlines are rejected
- Pools without an explicit refund deadline become refundable at `application_deadline + REFUND_GRACE_PERIOD_SECS`
- Grace periods prevent manipulation of refund eligibility
- Emergency withdrawals pause the pool while pending, can be cancelled by the admin, pay out only to the current admin, and are capped at the pool's own `collected` balance; executing one moves the pool to `Cancelled` (no further donations or claims)
- After an emergency withdrawal, donors may still use `refund_donation()` under the usual deadline rules, but only while their full contribution fits in what is left in the pool; if the pool was emptied, refunds fail with `InsufficientPoolFunds` and must be settled off-chain by the admin who received the funds
- Deterministic timestamp helpers used in testing
- Deterministic ledger helpers used in testing

### Token Handling

- Token transfers are properly validated
- Failed transfers don't corrupt contract state
- Insufficient balance scenarios are handled safely

### Storage TTL

- Global config lives in instance storage; entity data in persistent storage
- TTLs are extended on read and write using the named TTL constants
- Active pools, contributions, and applications stay readable without manual restore
- Tests advance the ledger past the default TTL to verify entries remain readable

---

## Support and Documentation

- **Event System**: See [EVENTS_REFERENCE.md](./EVENTS_REFERENCE.md) for complete event documentation
- **Event Tests**: See [EVENT_EMISSION_TESTS.md](./EVENT_EMISSION_TESTS.md) for event test details
- **Soroban Docs**: [Soroban Documentation](https://soroban.stellar.org/docs)
- **Issue Tracking**: Check GitHub issues for known limitations and future work

---

## License

See the root repository LICENSE file for licensing information.
