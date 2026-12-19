# Issue #1840 — Detect archived Soroban entries and restore them before signing

**Layer:** Frontend (`nevo_frontend`)  
**GitHub:** https://github.com/Web3Novalabs/Nevo/issues/1840  
**Code reference:** `nevo_frontend/hooks/useXdrTransaction.ts`, `nevo_frontend/lib/contract-service.ts` (main @ 832d01b)

---

## Problem

Soroban persistent entries (pool state, contribution records, application records) live under ledger TTLs. A quiet pool whose entries expire — whether through the TTL-handling gaps tracked in the related TTL issue, or simply a pool untouched for longer than the extension window — gets its entries archived by the network. The first transaction touching such an entry fails simulation with a `restorePreamble`, and the frontend's transaction pipeline (`useXdrTransaction` / the contract layer in `lib/contract-service.ts`) treats that like any other simulation failure: a generic error, no recovery path.

The users this strands are exactly the ones the product cannot afford to lose: a donor trying to refund from an old pool, or an approved student claiming milestone funds months after the pool went quiet. Both are stuck with an opaque error and no way to complete the action.

The fix is mechanical at the protocol level — Soroban RPC tells you a restore is needed and what it costs — the frontend just never acts on it.

---

## Required changes

### 1. Detect the restore preamble in the pipeline

In the transaction pipeline (`useXdrTransaction` / the contract call path in `lib/contract-service.ts`, or the generated client once #1838 lands):

- After simulation, check the restore condition with the SDK's simulation predicate — with `@stellar/stellar-sdk@^13` that is `Soroban.Api.isSimulationRestore(sim)`.
- Branch on it instead of falling through to the generic simulation-error path.

### 2. Build, sign, and submit the restore transaction

When a restore is required:

1. Build a `RestoreFootprint` transaction from `sim.restorePreamble` (transaction XDR plus its `minResourceFee`).
2. Present it to the user for signature through the existing signing flow, then submit and await confirmation.
3. Re-simulate the original operation and continue the normal pipeline from there.
4. If the re-simulation itself still reports a restore (concurrent expiry), fail with a specific message rather than looping.

The restore must run at most once per user action: the user signs the restore and the intended operation, never a sequence of unbounded restores.

### 3. UX for the extra signature

- Before signing, explain the extra step in plain language: the pool's data was archived by the network and must be restored, which costs about X XLM (from the preamble's fee/minResourceFee), then the original action proceeds.
- Handle explicit cancellation of the restore signature distinctly from a wallet/technical failure, and leave the user on the original intent (e.g. the refund form still filled).
- If restoration touches an archived contract instance or WASM and the preamble fee is unusually large, still proceed — but show the estimated cost before signing rather than after.

### 4. Archived contract instance and WASM

Apply the same detect-then-restore handling when the archived entry is the contract instance entry or the WASM code entry, not only pool-data entries: any `restorePreamble` surfaced by simulation takes the same path.

### 5. Tests

- Unit tests with recorded simulation responses (fixtures containing a `restorePreamble`, and control fixtures without one) asserting: detection, the built restore transaction's footprint and fee, submission order (restore confirmed before the operation is re-simulated), cancellation handling, and the no-loop bound.
- A local-network e2e test that advances ledgers past the TTL (or uses the TTL manipulation available on a local quickstart network — see #1842's local stack) to force archiving, then completes donate, refund, and claim through the UI.

---

## Acceptance criteria

| Scenario | Expected result |
|---|---|
| Donate/refund/claim on a pool with archived entries | Completes after exactly one extra signature (the restore) |
| Simulation returns a `restorePreamble` | Detected and routed to the restore flow, never a generic error |
| Restore preamble cost | Shown to the user before signing, in XLM |
| User cancels the restore signature | Original action aborted cleanly with a clear message; form state preserved |
| Archived contract instance / WASM | Same restore path applies |
| Re-simulation still requires restore | Specific error, no infinite loop |
| Normal (non-archived) flows | Behaviour identical to today; no extra prompts |

**Overall acceptance:** users can always complete donate, refund, and claim on pools whose entries were archived, with at most one extra signature.

---

## Notes

- Line references are against main @ 832d01b.
- Related issues: the TTL-side handling that reduces how often archiving occurs (contract/server layer); #1838 (pipeline migration — restore handling should live in whatever client layer is current when this lands); #1837 (refund and claim flows whose builders this pipeline carries); #1842 (local stack usable to force ledger advancement for the e2e test).
- SDK naming: with `@stellar/stellar-sdk@^13`, use `Soroban.Api.isSimulationRestore(sim)` and the `Soroban.Server` types — the pre-v12 `SorobanRpc.*` names do not exist.
