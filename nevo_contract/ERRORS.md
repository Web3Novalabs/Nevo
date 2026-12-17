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

| Code | Variant | Description |
|------|---------|-------------|
| 1 | `PoolNotFound` | Pool with the given ID does not exist in storage. |
| 2 | `InvalidPoolState` | Pool is not in the state required for this operation. |
| 3 | `UnauthorizedAdmin` | Caller is not the stored platform admin. |
| 4 | `PoolIsClosed` | Operation rejected because the pool is already closed. |
| 5 | `DuplicateApplication` | Student has already submitted an application for this pool. |
| 6 | `StudentHasNotApplied` | Student has not applied to this pool. |
| 7 | `OnlyLinkedSchoolCanApprove` | Only the school linked to the pool may approve applications. |
| 8 | `PoolNotDisbursedOrRefunded` | Pool must be in Disbursed or Cancelled state before it can be closed. |
| 9 | `AdminNotSet` | No admin address has been configured in storage. |
| 10 | `NoUnclaimedFees` | There are no accumulated protocol fees to claim. |
| 11 | `InvalidFee` | Fee value is invalid (e.g. negative). |
| 12 | `PoolNotExpired` | Pool deadline has not yet passed (or grace period not elapsed). |
| 13 | `NoContributionToRefund` | Donor has no recorded contribution in this pool to refund. |
| 14 | `SchoolNotRegistered` | School address has not been registered by an admin. |
| 15 | `PoolHasNoLinkedSchool` | Pool has no linked school. |
| 16 | `PoolAlreadyClosed` | Pool has already been closed and cannot be closed again. |
| 17 | `InvalidPoolName` | Pool title/name is empty. |
| 18 | `InvalidPoolTarget` | Pool funding goal is zero. |
| 19 | `InvalidPoolDeadline` | Pool application deadline is zero or already in the past. |
| 20 | `CampaignExpired` | Donation attempted at or after the pool's application deadline. |
| 21 | `EmergencyWithdrawalNotRequested` | No emergency withdrawal request exists for the pool. |
| 22 | `GracePeriodNotElapsed` | Emergency withdrawal grace period has not yet elapsed. |
| 23 | `InvalidClaimAmount` | Claim amount is zero or negative. |
| 24 | `ApplicationStatusNotFound` | Student has no application status record for this pool. |
| 25 | `ApplicationNotApproved` | Application status is not "Approved", so funds cannot be claimed. |
| 26 | `OverdrawAttempt` | Claim would exceed the collected funds available to the pool. |
| 27 | `InvalidAmount` | Donation amount must be positive (greater than zero). |
| 28 | `TokenTransferFailed` | Token address does not match the pool's configured token. |
| 29 | `InvalidTokenAddress` | Token address is invalid (e.g., contract's own address). |
| 30 | `InvalidStatusTransition` | The requested application status transition is not permitted. |
| 31 | `InvalidRefundDeadline` | The refund deadline would precede the funding (application) deadline. |
| 32 | `MilestonesNotReleased` | Claim would exceed the total amount released for the student. |
| 33 | `PoolHasUnrefundedFunds` | A Cancelled pool still holds donor funds that must be refunded first. |
| 34 | `AmountOverflow` | A monetary amount could not be converted without loss (e.g. a value outside the `i128` range). |
| 35 | `MilestoneTotalMismatch` | Milestone total does not match the student's approved amount. |
| 36 | `LockedFundsOverflow` | Arithmetic overflow while summing locked funds in `withdraw_unallocated_funds`. |
| 37 | `Insolvency` | A pool's locked (approved + pending) funds exceed its collected total. |
| 38 | `NoSurplusToWithdraw` | `withdraw_unallocated_funds` called when no unallocated surplus remains. |
| 39 | `CrowdfundingTokenNotSet` | No crowdfunding token has been configured. Code 36 is already taken by `LockedFundsOverflow`, so this variant uses a fresh code (#1813). |
| 40 | `DescriptionEmpty` | Pool description is empty. |
| 41 | `DescriptionTooLong` | Pool description exceeds `MAX_DESCRIPTION_LENGTH`. |
| 42 | `UrlTooLong` | Pool URL exceeds `MAX_URL_LENGTH`. |
| 43 | `ImageHashTooLong` | Pool image hash exceeds `MAX_IMAGE_HASH_LENGTH`. |
| 44 | `EmptySignersList` | The multi-signature signer list is empty. |
| 45 | `ZeroRequiredSignatures` | `required_signatures` is zero. |
| 46 | `RequiredSignaturesExceedSigners` | `required_signatures` is larger than the number of signers. |
| 47 | `DuplicateSigners` | The signer list contains a duplicate address. |
| 48 | `DeadlineNotInFuture` | The requested deadline ledger is not in the future. |
| 49 | `DeadlineTooFar` | The requested deadline ledger is beyond the maximum horizon. |
| 50 | `MilestonesRequired` | A milestone schedule must contain at least one milestone. |
| 51 | `MilestoneIndexOutOfBounds` | The milestone index is outside the student's schedule. |
| 52 | `MilestoneAlreadyReleased` | The milestone has already been released. |
| 53 | `EmergencyWithdrawalAlreadyRequested` | An emergency withdrawal is already pending for this pool. |
| 54 | `CollectedAmountOverflow` | Adding a donation would overflow the pool's collected total. |
| 55 | `MilestonesAlreadyReleased` | The milestone schedule cannot be replaced once a milestone is released. |
| 56 | `DuplicateMilestoneIndex` | The same milestone index appears more than once in a batch release. |
| 57 | `InvalidPoolTransition` | The requested pool state transition is not in the allowed table. |
| 58 | `PendingApplicationsRemain` | `finalize_pool` called while applications are still pending. |
| 59 | `UnclaimedAllocationsRemain` | `finalize_pool` called while approved allocations are not fully claimed. |
| 60 | `UnauthorizedCaller` | Caller is neither the pool sponsor nor the platform admin, or the sponsor tried to cancel after a milestone was released. |

> **Code stability (issue #1813):** codes are append-only. Codes 1–38 are unchanged from earlier releases. `CrowdfundingTokenNotSet` previously collided with `LockedFundsOverflow` on 36 (a Rust `E0081` error); it now uses **39**. Codes 40–60 are new and replace the former string panics. Earlier catalogue revisions listed some variants under codes that do not match the contract (for example 21–27); this table is generated from `ContractError` in `src/lib.rs` and is authoritative.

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

**Meaning:** The fee value provided is invalid. Fees must be non-negative integers.

**Frontend Handling:**
```javascript
try {
  await contract.setCreationFee(admin, feeAmount);
} catch (e) {
  if (e.errorCode === 11) {
    showError("Fee must be a non-negative number");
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

#### `PoolAlreadyClosed` (Code 15)

**Raised by:**
- `close_pool()` - Pool has already been closed

**Meaning:** The pool's `is_closed` flag is already set, so it cannot be closed a second time.

---

#### `TokenTransferFailed` (Code 28)

**Raised by:**
- Any operation that moves tokens via the configured crowdfunding token (e.g. `donate()`, `claim_funds()`, `request_refund()`, `withdraw_unallocated_funds()`, `claim_protocol_fees()`) when the underlying token transfer returns an error.

**Meaning:** The contract invoked the token contract's transfer and the transfer did not succeed. Common causes: insufficient balance or allowance on the source account, a frozen or deauthorized token holder, or a misconfigured token address. The transaction is rolled back, so no partial state change persists.

**Frontend Handling:**
```javascript
try {
  await contract.donate(poolId, donor, amount);
} catch (e) {
  if (e.errorCode === 28) {
    showError("Token transfer failed. Check your balance and token authorization, then retry.");
  }
}
```

**Server Handling:** Treat as a client/account-level failure (HTTP 502 analogy). Log the token address, source account and amount; do not blindly retry — surface the failure to the caller.

---

#### `InvalidTokenAddress` (Code 29)

**Raised by:**
- `set_crowdfunding_token()` - The supplied token address is not a valid contract address (e.g. malformed or not a contract).

**Meaning:** The token address passed to the contract cannot be used as a token contract. Verify the address is a deployed token contract on the same network.

**Frontend Handling:**
```javascript
try {
  await contract.setCrowdfundingToken(admin, tokenAddress);
} catch (e) {
  if (e.errorCode === 29) {
    showError("That token address is invalid. Double-check the contract ID and network.");
  }
}
```

**Server Handling:** Treat as a validation error (HTTP 400 analogy). Validate the address format before submitting the transaction.

---

## String Panic Messages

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

