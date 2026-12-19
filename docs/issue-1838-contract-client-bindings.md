# Issue #1838 — Migrate the frontend contract layer to the generated `@nevo/contract-client` bindings

**Layer:** Frontend (`nevo_frontend`)  
**GitHub:** https://github.com/Web3Novalabs/Nevo/issues/1838  
**Code reference:** `nevo_frontend/lib/contract-service.ts`, `nevo_frontend/hooks/useXdrTransaction.ts`, `nevo_frontend/src/store/*`, `nevo_frontend/lib/api-types.ts` (main @ 832d01b)

---

## Problem

`lib/contract-service.ts` hand-encodes every contract call:

```ts
new Contract(id).call('method_name', nativeToScVal(...))
```

and hand-decodes results — status parsing such as `parseApplicationStatus`, positional tuple indexing, and manual `scValToNative` conversions spread across helpers. This layer has already drifted from the contract in two observable ways:

- `create_pool` is called without `application_deadline`, so pool creation from the UI always fails to simulate (tracked separately as #1837).
- Decoding assumes tuple/struct shapes by position, so any contract-side reordering or field addition silently corrupts frontend data instead of failing a typecheck.

The NestJS server carries its own parallel set of hand-written builders with a different set of bugs. Once a generated bindings package (`@nevo/contract-client`, produced from the contract source) exists, both consumers should call through it — this issue scopes the frontend half.

The failure mode this migration removes: a contract signature change currently compiles cleanly in the frontend and breaks at runtime in production. With generated types, the same change must break `tsc`.

---

## Required changes

### 1. Replace `ContractService` internals with the generated `Client`

- Construct the generated `Client` from the bindings package with:
  - `networkPassphrase` — from the existing network-aware config (`lib/env.ts`);
  - `rpcUrl` — Soroban RPC URL;
  - `publicKey` — the connected wallet address;
  - `signTransaction` — a bridge to the wallet signing path already used by `lib/stellar.ts` / `app/stellar-wallets-kit.ts` (stellar-wallets-kit), so signing UX is unchanged.
- Every method on `ContractService` (`createPool`, application submission, milestone calls, getters such as `get_total_raised`, donor count, etc.) delegates to the corresponding generated client method.
- Keep `ContractService` as the public seam for the rest of the app; only its internals change.

### 2. Adopt generated types everywhere

- Import `Pool`, `Application`, `Milestone`, `PoolState`, and the bindings' error enum from `@nevo/contract-client`.
- Delete the hand-written mirrors currently duplicated between `lib/api-types.ts`, `src/store` types, and component-local interfaces. One definition per concept, sourced from the bindings.
- Update `src/store` (pools, donations, wallet stores) and components to consume the generated types directly.

### 3. Centralise contract error mapping

- Map `ContractError` codes from the generated error enum to user-facing messages in one place (extend `lib/errors.ts`).
- Remove the ad-hoc per-callsite error string matching.
- Unknown enum values must fall through to a generic actionable message, never an empty string.

### 4. Keep the transaction pipeline API stable

- `hooks/useXdrTransaction.ts` keeps its public API (state, mutate/reset shape) so pages do not change; internally it goes through the client (and gains the archived-entry restore handling tracked as #1840).
- If keeping the signature stable proves impossible for some callsites, update those pages within this same PR — do not leave mixed old/new pipelines behind.

### 5. Tests

- Jest unit tests with a mocked RPC layer asserting, per call:
  - the encoded argument vector the client sends (method name and args);
  - the decoded result returned to the caller.
- A regression test that asserts no `nativeToScVal` / raw `Contract.call` remains reachable from app code (e.g. a lint/grep guard or import-boundary test).

---

## Acceptance criteria

| Scenario | Expected result |
|---|---|
| Any contract call made from the UI | Goes through the generated `Client`; no raw `Contract.call` or `nativeToScVal` in app code |
| Contract signature changes | Frontend `tsc` / build fails until call sites are updated |
| Contract returns an error code | Single centralised mapping produces a user message |
| Wallet signing | Unchanged UX via the stellar-wallets-kit bridge |
| `useXdrTransaction` consumers | Compile and behave unchanged |

**Overall acceptance:** no raw `Contract.call` or `nativeToScVal` remains in app code, and a contract signature change breaks the frontend typecheck.

---

## Notes

- Line references are against main @ 832d01b.
- Dependency: the `@nevo/contract-client` bindings package must be published/generated from `nevo_contract` first (contract-layer issue). If it is not yet available, this issue is blocked, not partially implementable — do not add another hand-encoded path in the meantime.
- The server (`nevo_server`) has its own builders with different bugs; migrating them to the same package is desirable but is a separate backend-layer task per the one-layer-per-change rule.
- Related: #1837 (the drift this migration prevents, fixed at the builder level), #1840 (restore-preamble handling lands in this same pipeline).
- SDK naming: with `@stellar/stellar-sdk@^13`, the namespace is `Soroban` / `Soroban.Server` / `Soroban.Api` (not the pre-v12 `SorobanRpc` names).
