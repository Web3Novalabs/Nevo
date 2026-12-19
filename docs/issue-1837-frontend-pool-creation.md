# Issue #1837 — Pool creation from the frontend always fails: `create_pool` is called without `application_deadline`

**Layer:** Frontend (`nevo_frontend`)  
**GitHub:** https://github.com/Web3Novalabs/Nevo/issues/1837  
**Code reference:** `nevo_frontend/lib/contract-service.ts` `buildCreatePoolTransaction` (~L168), `nevo_frontend/lib/pool-creation-validation.ts`, `nevo_frontend/app/pools/new` (main @ 832d01b)

---

## Problem

`buildCreatePoolTransaction` in `lib/contract-service.ts` invokes the contract as:

```
create_pool(creator, title, description, goal)
```

but the contract's signature is:

```rust
create_pool(creator, title, description, goal, application_deadline: u64)
```

The extra `application_deadline` argument is never encoded, so simulation of the transaction fails and no pool can be created from the UI at all.

Even with the argument fixed, the creation flow is incomplete relative to the contract:

| Contract capability | Used by the UI today |
|---|---|
| `create_pool_for_school` — school-linked pools | ✗ |
| `set_pool_token` — pool token selection | ✗ |
| `create_pool_with_fee` — creation fee payment | ✗ |
| `set_pool_deadline` — refund deadline | ✗ |
| `save_pool` — pool URL and image | ✗ |

School linkage is not optional polish: `apply_to_pool` accepts applications against pools with no linked school, and those applications can never be approved (see #1653). Any pool intended to accept student applications must be created with `create_pool_for_school`, which the UI currently cannot do.

---

## Required changes

All changes are confined to `nevo_frontend/`. Where the generated contract bindings from the migration issue (#1838) land first, prefer calling through them instead of hand-encoding args — but this issue must not silently depend on that one; hand-encoding the corrected arguments is acceptable.

### 1. Application deadline picker

- Add a deadline field to the pool creation form (`app/pools/new`) with a date/time picker.
- Convert the picked date to a ledger timestamp (Unix seconds, `u64`/`i128` as the contract expects) and encode it as the fifth `create_pool` argument.
- Validation in `lib/pool-creation-validation.ts`:
  - deadline must be in the future;
  - deadline must not exceed the contract's configured maximum. Read the bound with the relevant contract getter (configuration bounds are covered by contract-side tests; see `nevo_contract/CONFIGURATION_BOUNDS_TESTS.md`).
- Surface validation errors inline before any transaction is built.

### 2. School-linked pool creation

- Add an optional registered-school selector to the form.
- Validate the selected school against `is_school_registered` before building the transaction; show an error if it is not registered.
- When a school is selected, build `create_pool_for_school` instead of `create_pool`. When it is not, keep plain `create_pool` (with the deadline argument).

### 3. Token selection and post-creation setup

- Let the creator choose the pool token (XLM or USDC SAC).
- After the create transaction confirms, chain the follow-up calls — `set_pool_token` and `save_pool` (URL, image) — either as one multi-step signing flow with progress UI ("Step 2 of 3: setting pool token…") or batched where the SDK allows.
- Read `get_creation_fee` and display it on the form. When the fee is non-zero, use the fee-paying entrypoint (`create_pool_with_fee` / `create_pool_for_school` fee variant as the contract defines) so the create call cannot fail on fee grounds.

### 4. Redirect using the real pool id

- Read the new pool id from the simulated return value of the create call, or from the `pool_crtd` event in the transaction result.
- Redirect to `app/pools/[id]` using that id, not an assumed/local counter.

### 5. Validation parity and tests

- Align `lib/pool-creation-validation.ts` limits with the contract's actual bounds (title/description lengths, goal amount, deadline window).
- Add unit tests for the transaction builders asserting the encoded argument vector, including:
  - plain `create_pool` with deadline;
  - `create_pool_for_school` with deadline;
  - fee path when `get_creation_fee` is non-zero;
  - rejection of past deadlines and deadlines past the configured maximum.

---

## Acceptance criteria

| Scenario | Expected result |
|---|---|
| User creates a pool with a deadline from the UI | Transaction simulates and succeeds on testnet; pool visible on-chain |
| User selects a registered school | `create_pool_for_school` is invoked and the pool accepts student applications |
| Fee configured on the contract | Fee shown on the form and paid via the fee entrypoint |
| Token chosen (XLM/USDC) | `set_pool_token` executed post-creation; `save_pool` stores URL/image |
| Create succeeds | Redirect targets the real on-chain pool id |
| Deadline in the past / past max | Blocked client-side with an inline error before signing |

**Overall acceptance:** a user can create a school-linked, token-configured pool end to end on testnet from the UI.

---

## Notes

- Line references are against main @ 832d01b.
- Cross-issue context: #1653 (unapprovable applications on non-school pools), #1838 (generated bindings migration — preferred long-term home for the builders changed here). The server has its own builders with different bugs; those are out of scope for this frontend-layer issue.
