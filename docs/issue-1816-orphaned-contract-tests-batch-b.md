# Issue #1816 — Port the orphaned contract test modules, batch B: lifecycle, closure, applications and upgrade (30 files)

**Layer:** Contract (`nevo_contract`)  
**GitHub:** https://github.com/Web3Novalabs/Nevo/issues/1816  
**Code reference:** `lib.rs` (main @ 832d01b)

---

## Problem

Sixty test files exist on disk but are not declared in `lib.rs`, so they never compile and never run. Batch A covered the first 30. This issue covers the remaining 30, which span pool lifecycle, closure authorization, application handling, and contract upgrade compatibility.

The absence of `test_upgrade_compatibility` from the compiled test suite is directly responsible for the broken `upgrade()` admin lookup going unnoticed.

---

## Files in scope

| Module | Notes |
|---|---|
| `test_issue_1314_cross_contract` | |
| `test_issue_1315_data_persistence` | |
| `test_issue_1316_configuration_bounds` | |
| `test_issue_1317_concurrency` | Consolidate with `test_issue_1317_concurrent_operation_safety` |
| `test_issue_1317_concurrent_operation_safety` | Consolidate into `test_issue_1317_concurrency` |
| `test_issue_1318_edge_case_combinations` | |
| `test_issue_1319_memory_usage_optimization` | |
| `test_issue_1321_business_logic_consistency` | |
| `test_issue_1322_recovery_scenarios` | |
| `test_issue_1323_docs` | Consolidate with `test_issue_1323_documentation_accuracy` |
| `test_issue_1323_documentation_accuracy` | Consolidate into `test_issue_1323_docs` |
| `test_issue_1339_pool_school_association` | |
| `test_issue_1340_set_admin_reassignment` | |
| `test_issue_1343_claimed_amount_running_total` | |
| `test_issue_1370_fee_calculation_across_changes` | |
| `test_issue_1378_emergency_withdrawal_ordering` | |
| `test_issue_1453` | Bug-documenting test — see §Known bugs below |
| `test_issue_1454` | |
| `test_issue_1456` | |
| `test_issue_1458` | Bug-documenting test — see §Known bugs below |
| `test_issue_1465_donate_with_token` | |
| `test_issue_1468_save_pool` | |
| `test_issue_1474_apply_to_pool` | |
| `test_issue_1475_approve_application` | |
| `test_pool_closure_authorization` | |
| `test_pool_closure_state_validation` | |
| `test_pool_lifecycle` | |
| `test_refund_state_1276` | |
| `test_token_address_validation` | |
| `test_upgrade_compatibility` | Requires a real second WASM fixture — see §Upgrade test below |

---

## Required changes

### 1. Declare all modules in `lib.rs`

Add a `mod` declaration for each of the 30 files (after consolidation, 28 entries) inside the `#[cfg(test)]` block at the bottom of `lib.rs`:

```rust
#[cfg(test)]
mod test_issue_1314_cross_contract;
mod test_issue_1315_data_persistence;
// ... one line per file
mod test_upgrade_compatibility;
```

### 2. Consolidate duplicate modules

Two pairs of files cover overlapping ground:

- `test_issue_1317_concurrency` and `test_issue_1317_concurrent_operation_safety` — merge into a single `test_issue_1317_concurrency.rs`. Delete the redundant file and do not add a `mod` line for it.
- `test_issue_1323_docs` and `test_issue_1323_documentation_accuracy` — merge into `test_issue_1323_docs.rs`. Same deletion rule.

Keep the most complete test from each pair; note in a comment at the top of the surviving file that the duplicate was merged.

### 3. Port and fix each module

Follow the same process used in batch A:

1. Add the `mod` declaration.
2. Run `cargo test --lib -- <module_name>` to surface compile errors.
3. Fix errors (usually outdated function signatures, renamed types, or stale field names).
4. Confirm all tests in the module pass or are explicitly `#[ignore]`d with a reason.

### 4. Upgrade test — real WASM fixture

`test_upgrade_compatibility` must not mock `update_current_contract_wasm`. Instead:

1. Build a minimal "v1" contract WASM (the current contract with a version constant bumped) and commit it to `contracts/hello-world/testdata/v1.wasm` (gitignored from the release artifact but tracked as a test fixture).
2. In the test, deploy v1, perform state-setting operations, call `upgrade()` with the v2 WASM bytes, and assert that all previously written state is still readable and that the new entry points work.

This is the only reliable way to catch the class of admin-lookup regressions that went unnoticed.

### 5. Known-bug tests

Two tests document currently broken behaviour. They must assert the **correct** behaviour (i.e., the test body reflects what the contract *should* do), be marked `#[ignore]`, and carry a comment linking to the open issue:

**`test_issue_1453`** — `set_pool_state` has no authorization check. The test should assert that calling `set_pool_state` from a non-admin address returns an `Unauthorized` error.

```rust
#[test]
#[ignore = "set_pool_state missing auth check — fix tracked in #1453"]
fn set_pool_state_requires_admin() { ... }
```

**`test_issue_1458`** — `get_donor_count` does not decrement after a full `refund_donation`. The test should assert that donor count returns to its pre-donation value after a full refund.

```rust
#[test]
#[ignore = "donor count not decremented on full refund — fix tracked in #1458"]
fn donor_count_decrements_on_full_refund() { ... }
```

Do not delete these tests. They serve as regression anchors once the underlying bugs are fixed; removing `#[ignore]` is the only change needed at that point.

---

## Acceptance criteria

| Condition | Expected result |
|---|---|
| `cargo test --lib` | All 28 modules compile; all non-ignored tests pass |
| `test_issue_1317_concurrent_operation_safety` file | Deleted; content merged into `test_issue_1317_concurrency` |
| `test_issue_1323_documentation_accuracy` file | Deleted; content merged into `test_issue_1323_docs` |
| `test_upgrade_compatibility` | Uses a real WASM fixture; catches admin-lookup regression |
| `test_issue_1453` | Present, `#[ignore]`d, asserts correct (unauthorized) behaviour |
| `test_issue_1458` | Present, `#[ignore]`d, asserts correct (decremented count) behaviour |
| Any test that cannot be fixed | Deleted with a comment in the PR description explaining why |

---

## Notes

- Do not modify contract logic in this issue. Fixes belong in their own PRs; this issue is strictly about compiling and running existing test code.
- `cargo build --release --target wasm32-unknown-unknown` must still pass after all changes.
- The WASM test fixture for `test_upgrade_compatibility` should be small — a stripped-down build is fine. Keep binary size under 200 KB to avoid bloating the repo.
