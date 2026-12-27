# Nevo Contract Error & Panic Catalogue

This document provides a comprehensive reference of all error conditions and panic messages in the Nevo smart contract. It's intended for off-chain integrators (frontend, server, indexers) to understand what can go wrong and how to handle it.

## Overview

The Nevo contract uses two error mechanisms:

1. **Typed Errors** (`#[contracterror]` enum): Machine-readable error codes that are XDR-encoded and stable across contract versions
2. **String Panics**: Ad-hoc panic messages (legacy, not recommended for new code)

For robust integrations, always handle typed errors first, then add fallbacks for string panic messages.

---

## Typed Errors

These errors are encoded as numeric codes and returned via `env.panic_with_error()`. They are the recommended way to signal error conditions.

### Error Enum Reference

| Code | Variant | HTTP Analogy | Description |
|------|---------|--------------|-------------|
| 1 | `PoolNotFound` | 404 | Operation on a pool ID that does not exist |
| 2 | `InvalidPoolState` | 422 | Operation not allowed in the pool's current state (e.g. donating to a non-Active pool) |
| 3 | `UnauthorizedAdmin` | 403 | Caller is not the registered platform administrator |
| 4 | `PoolIsClosed` | 410 | Operation rejected because the pool is permanently closed |
| 5 | `DuplicateApplication` | 409 | Student already applied to this pool |
| 6 | `StudentHasNotApplied` | 404 | Operation requires an application, but the student has not applied |
| 7 | `OnlyLinkedSchoolCanApprove` | 403 | Caller is not the school linked to this pool |
| 8 | `PoolNotDisbursedOrRefunded` | 422 | Pool must be Disbursed or Cancelled before it can be closed |
| 9 | `AdminNotSet` | 409 | No platform administrator has been configured |
| 10 | `NoUnclaimedFees` | 404 | No accumulated protocol fees to claim |
| 11 | `InvalidFee` | 400 | Fee value is invalid (negative, or above `MAX_CREATION_FEE`) |
| 12 | `PoolNotExpired` | 422 | Pool deadline (or its refund grace period) has not passed |
| 13 | `NoContributionToRefund` | 404 | Donor has no recorded contribution to refund |
| 14 | `SchoolNotRegistered` | 404 | School address is not registered in the system |
| 15 | `EmergencyWithdrawalAlreadyRequested` | 409 | An emergency withdrawal is already pending for the pool |
| 16 | `EmergencyWithdrawalNotRequested` | 404 | No emergency withdrawal is pending for the pool |
| 17 | `InsufficientPoolFunds` | 422 | Amount exceeds the pool's own remaining `collected` balance |
| 18 | `EmergencyRequesterNotAdmin` | 403 | The admin who requested the emergency withdrawal has since been replaced |
| 19 | `InvalidAmount` | 400 | Amount must be strictly positive |
| 15 | `PoolAlreadyClosed` | 409 | Attempted to close a pool that is already closed |
| 20 | `InvalidClaimAmount` | 400 | Claim amount is zero or negative |
| 21 | `ApplicationStatusNotFound` | 404 | Student has no application status record for this pool; student must apply first |
| 22 | `ApplicationNotApproved` | 403 | Application status is not "Approved"; school must approve before claiming |
| 23 | `OverdrawAttempt` | 422 | Claim would exceed the pool's collected funds |
| 24 | `ApplicationStatusNotFound` | 404 | Reserved alias — see note below; use code 21 |
| 26 | `EmergencyWithdrawalNotRequested` | 404 | No pending emergency withdrawal request exists for this pool |
| 27 | `EmergencyWithdrawalAlreadyRequested` | 409 | An emergency withdrawal request is already pending for this pool |
| 28 | `TokenTransferFailed` | 502 | Token transfer between contract and account failed |
| 29 | `InvalidTokenAddress` | 400 | Provided token address is invalid or not a valid contract address |
| 39 | `CrowdfundingTokenNotSet` | 503 | Neither a pool token nor the global crowdfunding token is configured |
| 60 | `ContractPaused` | 503 | The admin has paused the whole contract; retry after `is_paused()` returns false |
| 61 | `ContractNotPaused` | 409 | `unpause()` called while the contract is not paused |

> **Note on codes 24 and 26/27:** `TokenTransferFailed` and `InvalidTokenAddress` previously reused codes 21 and 24, which caused a Rust `E0081` duplicate-discriminant compile error. They now use the next free codes, 28 and 29. If you have persisted or hard-coded the old values, migrate: `TokenTransferFailed` 21 → 28, `InvalidTokenAddress` 24 → 29. Code 24 is no longer emitted by the contract.
| 14 | `SchoolNotRegistered` | 404 | School address is not registered |
| 15 | `PoolHasNoLinkedSchool` | 422 | Pool has no linked school |
| 16 | `PoolAlreadyClosed` | 409 | Pool is already closed |
| 17 | `InvalidPoolName` | 400 | Pool title is empty |
| 18 | `InvalidPoolTarget` | 400 | Pool goal is zero or negative |
| 19 | `InvalidPoolDeadline` | 400 | Pool application deadline is zero |
| 20 | `CampaignExpired` | 410 | Campaign deadline has passed |
| 21 | `EmergencyWithdrawalNotRequested` | 404 | No pending emergency withdrawal request exists for this pool |
| 22 | `GracePeriodNotElapsed` | 425 | Emergency withdrawal grace period has not elapsed |
| 23 | `InvalidClaimAmount` | 400 | Claim amount is zero or negative |
| 24 | `ApplicationStatusNotFound` | 404 | Student has no application status record for this pool |
| 25 | `ApplicationNotApproved` | 403 | Application is not Approved |
| 26 | `OverdrawAttempt` | 422 | Claim would exceed the funds available to the application or pool |
| 27 | `InvalidAmount` | 400 | Amount is zero or negative (donations and emergency withdrawal requests) |
| 28 | `TokenTransferFailed` | 502 | Token transfer between the contract and an account failed |
| 29 | `InvalidTokenAddress` | 400 | Token address is invalid |
| 30 | `InvalidStatusTransition` | 422 | Pool state transition is not allowed |
| 31 | `InvalidRefundDeadline` | 400 | Refund deadline is earlier than the funding deadline |
| 32 | `MilestonesNotReleased` | 422 | Milestones have not all been released |
| 33 | `PoolHasUnrefundedFunds` | 422 | Pool still holds funds that have not been refunded |
| 34 | `AmountOverflow` | 422 | A checked arithmetic operation on an amount or counter would overflow |
| 35 | `MilestoneTotalMismatch` | 422 | Milestone amounts do not sum to the application's approved amount (or it is not set) |
| 36 | `LockedFundsOverflow` | 422 | Sum of locked funds overflowed |
| 37 | `Insolvency` | 422 | Contract balance cannot cover recorded obligations |
| 38 | `NoSurplusToWithdraw` | 404 | No unallocated surplus to withdraw |
| 39 | `CrowdfundingTokenNotSet` | 409 | No crowdfunding token has been configured (`set_crowdfunding_token`) |
| 40 | `TitleTooLong` | 400 | Pool title is longer than `MAX_TITLE_LENGTH` (256 bytes) — issue #1814 |
| 41 | `ApplicationDataTooLong` | 400 | Application data is longer than `MAX_APPLICATION_DATA_LENGTH` (1024 bytes) — issue #1814 |
| 42 | `MigrationRequired` | 503 | Stored storage schema is older than the code; the admin must call `migrate()` after `upgrade()` — issue #1902 |
| 43 | `SchemaDowngrade` | 409 | `migrate()` called while the stored schema version is newer than the code — issue #1902 |

> The table above is the full set of codes in `ContractError`. Codes 32 and 33 are declared after 34 and 35 in the source; the numbers are what matter.

> **Note on codes 24, 28 and 29:** `TokenTransferFailed` and `InvalidTokenAddress` previously reused codes 21 and 24, which caused a Rust `E0081` duplicate-discriminant compile error. They now use the next free codes, 28 and 29. If you have persisted or hard-coded the old values, migrate: `TokenTransferFailed` 21 → 28, `InvalidTokenAddress` 24 → 29. Code 24 is no longer emitted by the contract.

### Functions by Error

#### `PoolNotFound` (Code 1)

**Raised by:**
- `get_pool()` - Pool ID doesn't exist
- `get_total_raised()` - Pool ID doesn't exist
- `close_pool()` - Pool ID doesn't exist
- `donate()` - Pool ID doesn't exist
- `apply_to_pool()` - Pool ID doesn't exist
- `get_pool_school()` - Pool ID doesn't exist
- `setup_application_milestones()` - Pool ID doesn't exist
- `claim_funds()` - Pool ID doesn't exist
- `withdraw_unallocated_funds()` - Pool ID doesn't exist
- `request_emergency_withdrawal()` - Pool ID doesn't exist
- `confirm_emergency_withdrawal()` - Pool ID doesn't exist
- `set_pool_state()` - Pool ID doesn't exist

**Meaning:** The pool ID referenced does not exist in contract storage. Verify the pool ID is correct and the pool has been created.

**Frontend Handling:**
```javascript
try {
  pool = await contract.getPool(poolId);
} catch (e) {
  if (e.errorCode === 1) {
    showError(`Pool #${poolId} does not exist`);
  }
}
```

---

#### `InvalidPoolState` (Code 2)

**Raised by:**
- `donate()` - Pool state is not `Active`
- `request_emergency_withdrawal()` - Pool state is not `Active`

**Meaning:** The operation cannot proceed because the pool is in an incompatible state. Donations and emergency withdrawals only work on `Active` pools.

**Pool States:** `Active`, `Paused`, `Completed`, `Cancelled`, `Disbursed`, `Closed`

**Frontend Handling:**
```javascript
try {
  await contract.donate(poolId, donor, amount);
} catch (e) {
  if (e.errorCode === 2) {
    const pool = await contract.getPool(poolId);
    showError(`Cannot donate to pool in ${pool.state} state`);
  }
}
```

---

#### `UnauthorizedAdmin` (Code 3)

**Raised by:**
- `register_school()` - Caller is not the admin address
- `claim_protocol_fees()` - Caller is not the admin address
- `set_creation_fee()` - Caller is not the admin address
- `request_refund()` - Caller is not the admin (when called by admin)
- `admin_confirm_emergency_withdrawal()` - Caller is not the admin

**Meaning:** The operation requires administrator authorization, but the caller is not registered as the platform admin. Only the address set via `set_admin()` can perform admin-only operations.

**Frontend Handling:**
```javascript
try {
  await contract.registerSchool(admin, schoolAddr);
} catch (e) {
  if (e.errorCode === 3) {
    showError("Only the platform administrator can perform this action");
  }
}
```

---

#### `PoolIsClosed` (Code 4)

**Raised by:**
- `donate()` - Pool's `is_closed` flag is true
- `request_emergency_withdrawal()` - Pool's `is_closed` flag is true

**Meaning:** The pool has been permanently closed and no further operations (donations, withdrawals, etc.) are allowed. Check with the pool creator if this was intentional.

**Frontend Handling:**
```javascript
try {
  await contract.donate(poolId, donor, amount);
} catch (e) {
  if (e.errorCode === 4) {
    showError("This pool has been closed and is no longer accepting donations");
  }
}
```

---

#### `DuplicateApplication` (Code 5)

**Raised by:**
- `apply_to_pool()` - Student has already applied to this pool

**Meaning:** A student attempted to submit a second application to the same pool. Each student can only have one application per pool. If they want to modify their application, they must request a withdrawal or start a new pool cycle.

**Frontend Handling:**
```javascript
try {
  await contract.applyToPool(poolId, student, appData);
} catch (e) {
  if (e.errorCode === 5) {
    const status = await contract.getApplicationStatus(poolId, student);
    showError(`You already applied to this pool (status: ${status})`);
  }
}
```

---

#### `StudentHasNotApplied` (Code 6)

**Raised by:**
- `approve_application()` - Student has no application record for this pool
- `setup_application_milestones()` - Student has no application record for this pool

**Meaning:** Attempted to approve or set milestones for a student who has not applied to this pool. Verify the student address is correct or have the student apply first.

**Frontend Handling:**
```javascript
try {
  await contract.approveApplication(poolId, school, student, approved);
} catch (e) {
  if (e.errorCode === 6) {
    showError(`Student has not applied to this pool`);
  }
}
```

---

#### `OnlyLinkedSchoolCanApprove` (Code 7)

**Raised by:**
- `approve_application()` - Caller school is not linked to this pool

**Meaning:** Only the school explicitly linked to a pool can approve applications for it. Other schools cannot approve students even if they are registered.

**Frontend Handling:**
```javascript
try {
  await contract.approveApplication(poolId, school, student, true);
} catch (e) {
  if (e.errorCode === 7) {
    const linkedSchool = await contract.getPoolSchool(poolId);
    showError(`Only ${linkedSchool} can approve applications for this pool`);
  }
}
```

---

#### `PoolNotDisbursedOrRefunded` (Code 8)

**Raised by:**
- `close_pool()` - Pool state is not `Disbursed` or `Cancelled`

**Meaning:** A pool can only be closed after funds have been disbursed to students (state = `Disbursed`) or the pool has been cancelled (state = `Cancelled`). The pool must reach one of these terminal states before closure.

**Frontend Handling:**
```javascript
try {
  await contract.closePool(poolId);
} catch (e) {
  if (e.errorCode === 8) {
    showError("Pool must be in Disbursed or Cancelled state before closing");
  }
}
```

---

#### `AdminNotSet` (Code 9)

**Raised by:**
- `register_school()` - Admin address has not been set
- `claim_protocol_fees()` - Admin address has not been set
- `set_creation_fee()` - Admin address has not been set
- `set_pool_state()` - Admin address has not been set

**Meaning:** The contract has not been initialized with an admin address. Call `set_admin(admin_address)` first to configure the platform administrator.

**Frontend Handling:**
```javascript
try {
  await contract.registerSchool(admin, schoolAddr);
} catch (e) {
  if (e.errorCode === 9) {
    showError("Platform not initialized. Admin must call set_admin() first");
  }
}
```

---

#### `NoUnclaimedFees` (Code 10)

**Raised by:**
- `claim_protocol_fees()` - No accumulated fees in storage

**Meaning:** There are no protocol fees available to claim. Fees accumulate only when students claim funds. If fees are expected but this error occurs, fees may have already been claimed or not yet accumulated.

**Frontend Handling:**
```javascript
try {
  await contract.claimProtocolFees(admin);
} catch (e) {
  if (e.errorCode === 10) {
    showError("No protocol fees have been accumulated yet");
  }
}
```

---

#### `InvalidFee` (Code 11)

**Raised by:**
- `set_creation_fee()` - Fee value is negative
- `set_creation_fee()` - Fee value exceeds `MAX_CREATION_FEE` (100 000 000 000, i.e. 10 000 tokens at 7 decimals; read it with `get_max_creation_fee()`)

**Meaning:** The fee value provided is invalid. Fees must be non-negative integers no greater than `MAX_CREATION_FEE`.

**Frontend Handling:**
```javascript
try {
  await contract.setCreationFee(admin, feeAmount);
} catch (e) {
  if (e.errorCode === 11) {
    showError("Fee must be between 0 and the maximum creation fee");
  }
}
```

---

#### `PoolNotExpired` (Code 12)

**Raised by:**
- `request_refund()` - Pool deadline hasn't passed or grace period hasn't elapsed

**Meaning:** Refund requests can only be made after the pool's application deadline has passed AND a grace period has elapsed (24 hours). This prevents premature refunds while the pool is still active.

**Frontend Handling:**
```javascript
try {
  await contract.requestRefund(poolId, donor);
} catch (e) {
  if (e.errorCode === 12) {
    const pool = await contract.getPool(poolId);
    const deadline = new Date(pool.deadline * 1000);
    showError(`Cannot refund yet. Pool deadline: ${deadline.toISOString()}`);
  }
}
```

---

#### `NoContributionToRefund` (Code 13)

**Raised by:**
- `request_refund()` - Donor has no recorded contribution to this pool

**Meaning:** The donor address has no contribution record for this pool, so there's nothing to refund. Verify the donor address is correct or that a donation was actually made.

**Frontend Handling:**
```javascript
try {
  await contract.requestRefund(poolId, donor);
} catch (e) {
  if (e.errorCode === 13) {
    showError("You have no contribution to refund from this pool");
  }
}
```

---

#### `SchoolNotRegistered` (Code 14)

**Raised by:**
- `create_pool_for_school()` - School address is not registered

**Meaning:** The school address provided has not been registered by the platform admin. Only registered schools can be linked to pools. Have the admin call `register_school(school_address)` first.

**Frontend Handling:**
```javascript
try {
  await contract.createPoolForSchool(creator, title, desc, goal, school, deadline);
} catch (e) {
  if (e.errorCode === 14) {
    showError("This school is not registered with the platform");
  }
}
```

---

#### Emergency withdrawal errors (Codes 15–19)

**Raised by:**
- `request_emergency_withdraw()` - `InvalidAmount` (amount ≤ 0), `EmergencyWithdrawalAlreadyRequested` (a request is already pending), `InsufficientPoolFunds` (amount > pool `collected`)
- `execute_emergency_withdraw()` - `EmergencyWithdrawalNotRequested`, `EmergencyRequesterNotAdmin` (admin rotated after the request)
- `cancel_emergency_withdraw()` - `EmergencyWithdrawalNotRequested`
- `refund_donation()` - `InsufficientPoolFunds` (contribution exceeds what is left in the pool, e.g. after an emergency withdrawal)

**Meaning:** A pending request pauses the pool. Executing it moves the pool to `Cancelled` and withdraws at most the pool's own `collected` balance. If the admin changed after the request, the new admin must `cancel_emergency_withdraw()` and request again. After an emergency withdrawal, donors can be refunded on-chain only from what is left in the pool.

---

#### `Insolvency` (Code 37)

**Raised by:**
- `claim_funds()` - The claim would push a pool's outflows beyond its available funds
- `withdraw_unallocated_funds()` - The pool's locked funds exceed its collected total
- `refund_donation()` - The refund would exceed the pool's available (unspent) funds
- `execute_emergency_withdraw()` - The emergency outflow would exceed the pool's available funds
- `claim_protocol_fees()` - The fee claim would exceed the accrued protocol fees
- `assert_solvency()` - The sum of all pools' available balances plus unpaid fees exceeds the contract's token balance

**Meaning:** A per-pool (or contract-wide) ledger check failed: the contract never lets an outflow exceed the funds a pool actually holds, so over-withdrawing is rejected before any token transfer. This is the on-chain solvency guard.

**Frontend Handling:**
```javascript
try {
  await contract.claimFunds(poolId, student, amount);
} catch (e) {
  if (e.errorCode === 37) {
    showError("This pool does not have enough available funds for that amount.");
  }
}
```

**Server Handling:** Treat as a permanent (non-retryable) failure. Log the pool ID, token and requested amount; surface the shortfall to the caller.

---

#### `NoSurplusToWithdraw` (Code 38)

**Raised by:**
- `withdraw_unallocated_funds()` - No unallocated surplus remains (surplus == 0)

**Meaning:** The pool has no withdrawable surplus left after accounting for locked (approved + pending) funds.

**Frontend Handling:**
```javascript
try {
  await contract.withdrawUnallocatedFunds(poolId);
} catch (e) {
  if (e.errorCode === 38) {
    showError("There are no unallocated funds to withdraw from this pool.");
  }
}
```

**Server Handling:** Treat as a validation error (HTTP 404 analogy). No retry; the surplus is already zero.

---

#### `CrowdfundingTokenNotSet` (Code 39)

**Raised by:**
- Any operation that resolves a pool's token (e.g. `donate()`, `claim_funds()`, `get_crowdfunding_token()`) when neither a pool-specific token nor the global crowdfunding token is configured.

**Meaning:** The pool has no token set via `set_pool_token()` and the global crowdfunding token was never configured with `set_crowdfunding_token()`. A token must be configured before the pool can accept or pay out funds.

**Frontend Handling:**
```javascript
try {
  await contract.donate(poolId, donor, amount);
} catch (e) {
  if (e.errorCode === 39) {
    showError("No crowdfunding token is configured for this pool yet.");
  }
}
```

**Server Handling:** Treat as a configuration error (HTTP 503 analogy). Surface it to an operator; do not retry automatically.

---

#### `NoSponsorProposal` (Code 40)

**Raised by:**
- `accept_sponsor()` - No pending sponsorship proposal exists for the pool
- `cancel_sponsor_proposal()` - No pending sponsorship proposal exists for the pool

**Meaning:** There is no pending two-step sponsorship transfer to act on for this pool. A proposal must first be created with `propose_sponsor()`.

**Frontend Handling:**
```javascript
try {
  await contract.acceptSponsor(poolId);
} catch (e) {
  if (e.errorCode === 40) {
    showError("There is no pending sponsorship transfer for this pool.");
  }
}
```

**Server Handling:** Treat as a validation error (HTTP 404 analogy). No retry.

---

#### `SponsorProposalExpired` (Code 41)

**Raised by:**
- `accept_sponsor()` - The pending proposal's `expires_ledger` has passed

**Meaning:** The two-step sponsorship transfer was not accepted before its ledger-based expiry window elapsed. The proposed sponsor can no longer accept; the current sponsor must propose again.

**Frontend Handling:**
```javascript
try {
  await contract.acceptSponsor(poolId);
} catch (e) {
  if (e.errorCode === 41) {
    showError("This sponsorship proposal has expired. Ask the current sponsor to propose again.");
  }
}
```

**Server Handling:** Treat as a permanent failure (HTTP 422 analogy). No retry; a fresh proposal is required.

---

## String Panic Messages

These are ad-hoc panic messages (not part of the `#[contracterror]` enum). While they should be replaced with typed errors over time, integrators should be aware of them as they may be encountered in production.

### Error Catalogue

| Panic Message | Function | Cause | Resolution |
|---------------|----------|-------|-----------|
| `"Description exceeds maximum length"` | `create_pool()` | Pool description > 500 characters | Shorten description to ≤ 500 characters |
| `"Milestones required"` | `setup_application_milestones()` | Empty milestones vector provided | Provide at least one milestone |
| `"Milestone total must equal pool goal"` | `setup_application_milestones()` | Sum of milestone amounts ≠ pool goal | Ensure milestone amounts sum to exactly pool goal |
| `"No surplus to withdraw"` | `withdraw_unallocated_funds()` | No unallocated funds (surplus = 0) | Check pool has unallocated funds before withdrawing |
| `"Claim amount must be positive"` | `claim_funds()` | Claim amount ≤ 0 | Use a positive claim amount |
| `"Application status not found"` | `claim_funds()` | Student has no application status record | Student must apply to pool first |
| `"Application is not approved"` | `claim_funds()` | Application status is not "Approved" | School must approve application before student can claim |
| `"Overdraw attempt"` | `claim_funds()` | `amount_claimed + claim_amount > collected` | Cannot claim more than available collected funds |
| `"Deadline must be in the future"` | `set_pool_deadline()` | Deadline ≤ current ledger timestamp | Use a future timestamp |
| `"InvalidAmount"` | `set_pool_state()` | Amount argument is ≤ 0 | Provide positive amount |
| `"Error(Auth, InvalidAction)"` | `admin_confirm_emergency_withdrawal()` | Caller is not the admin (legacy error) | Only admin can perform this action |
| `"Grace period not elapsed"` | `execute_emergency_withdraw()` | Less than 24 hours have elapsed since request | Wait for grace period to complete |
| `"Insolvency: locked funds exceed collected"` | `withdraw_unallocated_funds()` | Pool accounting is inconsistent | This should never happen; report as bug |
None remain. Every user-reachable failure in non-test contract code is a typed `ContractError` (issue #1813), and CI enforces it with `nevo_contract/scripts/check-no-string-panics.sh` (no `panic!("` or `.expect("` outside tests).

The former string panics map to these codes:

| Former panic message | Function | Now |
|----------------------|----------|-----|
| `"Description cannot be empty"` | `create_pool()` | `DescriptionEmpty` (40) |
| `"Description exceeds maximum length"` | `create_pool()`, `save_pool()` | `DescriptionTooLong` (41) |
| `"URL exceeds maximum length"` | `save_pool()` | `UrlTooLong` (42) |
| `"Image hash exceeds maximum length"` | `save_pool()` | `ImageHashTooLong` (43) |
| `"Empty signers list"` | `save_pool()` | `EmptySignersList` (44) |
| `"Zero required_signatures"` | `save_pool()` | `ZeroRequiredSignatures` (45) |
| `"required_signatures exceeds signer count"` | `save_pool()` | `RequiredSignaturesExceedSigners` (46) |
| `"Mismatched multi-signature parameters"` | `save_pool()` | `DuplicateSigners` (47) |
| `"Deadline must be in the future"` | `set_pool_deadline()` | `DeadlineNotInFuture` (48) |
| `"Deadline too far in the future"` | `set_pool_deadline()` | `DeadlineTooFar` (49) |
| `"Milestones required"` | `setup_application_milestones()` | `MilestonesRequired` (50) |
| `"Application is not approved"` | `setup_application_milestones()` | `ApplicationNotApproved` (25) |
| `"Milestone index out of bounds"` | `release_milestone()` | `MilestoneIndexOutOfBounds` (51) |
| `"Milestone already released"` | `release_milestone()` | `MilestoneAlreadyReleased` (52) |
| `"EmergencyWithdrawalAlreadyRequested"` | `request_emergency_withdraw()` | `EmergencyWithdrawalAlreadyRequested` (53) |
| `.expect("Collected amount overflow")` | `donate_with_token()` | `CollectedAmountOverflow` (54) |
| `.expect("Crowdfunding token not set")` | `get_crowdfunding_token()` | `CrowdfundingTokenNotSet` (39) |

### New lifecycle / milestone errors

| Code | Variant | Raised by |
|------|---------|-----------|
| 55 | `MilestonesAlreadyReleased` | `setup_application_milestones()` once any milestone has been released (issue #1810) |
| 56 | `DuplicateMilestoneIndex` | `release_milestones()` when an index repeats (issue #1810) |
| 57 | `InvalidPoolTransition` | `cancel_pool()`, `finalize_pool()` and any state change outside the allowed table (issue #1811) |
| 58 | `PendingApplicationsRemain` | `finalize_pool()` while an application is pending |
| 59 | `UnclaimedAllocationsRemain` | `finalize_pool()` with no approved allocation or one not fully claimed |
| 60 | `UnauthorizedCaller` | `cancel_pool()` / `finalize_pool()` for a caller that is not allowed; the sponsor cancelling after a release |

`release_milestone()` now also fails with `InvalidPoolState` (2) unless the pool is `Active` or `Completed`, and with `ApplicationNotApproved` (25) unless the student's application is `Approved`. `refund_donation()` returns `InvalidPoolState` (2) for pools that must not be refunded; see the refund policy in the README.

---

## Error Handling Best Practices

### Frontend Integration

1. **Distinguish Error Types**
   ```javascript
   async function handleContractError(error, context) {
     if (error.errorCode) {
       // Typed error - machine-readable and stable
       handleTypedError(error.errorCode, context);
     } else if (error.message.includes("Description exceeds")) {
       // String panic - handle as fallback
       handleStringPanic(error.message);
     } else {
       // Unknown error
       showGenericError(error);
     }
   }
   ```

2. **Implement Retry Logic**
   ```javascript
   // Typed errors usually indicate permanent failures, don't retry
   if ([1, 5, 6, 7].includes(error.errorCode)) {
     return fail(error);
   }
   
   // Some errors may be transient (server overload, ledger sync)
   if ([2, 12].includes(error.errorCode)) {
     return retry(delay);
   }
   ```

3. **User-Friendly Messages**
   ```javascript
   const userMessages = {
     1: "This pool doesn't exist. Check the pool ID.",
     3: "You don't have permission to do this.",
     5: "You've already applied to this pool.",
     12: "It's too early to request a refund. Please wait.",
   };
   ```

### Server/Backend Integration

1. **Log with Context**
   ```rust
   error!(
     error_code = error_code,
     pool_id = pool_id,
     user = user_address,
     operation = "donate",
     "Contract operation failed"
   );
   ```

2. **Implement Monitoring**
   ```rust
   metrics::counter!(
     "contract_error",
     "error_code" => error_code.to_string()
   ).increment(1);
   ```

3. **Handle Partial Failures**
   Some operations may fail mid-transaction. Always check post-condition state:
   ```javascript
   await contract.donate(poolId, donor, amount);
   const newTotal = await contract.getTotalRaised(poolId);
   if (!newTotal.includes(previousTotal + amount)) {
     // Donation failed despite no explicit error
     // Retry or investigate
   }
   ```

---

## Related Documentation

- [Contract README](./README.md) - Main contract documentation
- [EVENTS_REFERENCE.md](./EVENTS_REFERENCE.md) - Events emitted by operations
- [PoolState Enum](./README.md#data-model) - Pool state machine documentation
- [Soroban SDK Docs](https://soroban.stellar.org/docs) - Official Soroban documentation

---

## Updating This Catalogue

When adding new functions or modifying error handling:

1. **Add to typed errors** if it's a recoverable, well-defined condition
2. **Document in this file** immediately (before merging)
3. **Include error codes** in contract comments
4. **Update integration tests** to verify error codes

See the Contributing Guide for details.

---

## Version History

| Version | Date | Changes |
|---------|------|---------|
| 1.0.0 | July 29, 2026 | Initial error catalogue creation |
| 1.1.0 | — | Issue #1813: replaced all string panics with typed errors (codes 40–54), fixed the 36 collision (`CrowdfundingTokenNotSet` → 39), added lifecycle/milestone codes 55–60 and regenerated the enum table from the contract. |
| 1.0.1 | — | Fixed duplicate discriminants: `TokenTransferFailed` moved 21 → 28, `InvalidTokenAddress` moved 24 → 29 (issue #1639). Documented codes 26, 27, 28, 29. |
| 1.0.2 | — | Fixed duplicate discriminant: `CrowdfundingTokenNotSet` moved 36 → 39 (36 is `LockedFundsOverflow`). Added codes 60 and 61 for the global pause (issue #1681). |
| 1.0.2 | — | Regenerated the error table from `ContractError`; added codes 39 (`CrowdfundingTokenNotSet`, previously a duplicate of 36), 40 (`TitleTooLong`) and 41 (`ApplicationDataTooLong`) (issue #1814). |
| 1.0.3 | — | Added codes 42 (`MigrationRequired`) and 43 (`SchemaDowngrade`) for storage schema migrations (issue #1902). |
