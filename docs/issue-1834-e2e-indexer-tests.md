# Issue #1834 — End-to-end indexer tests against a local Stellar network in CI

**Layer:** Backend (`nevo_server`)  
**GitHub:** https://github.com/Web3Novalabs/Nevo/issues/1834  
**Code reference:** `nevo_server/src/sync/sync.service.ts` `pollHorizonEvents()`, `nevo_server/src/sync/handlers/` (main @ 832d01b)

---

## Problem

Every `SyncService` test constructs `HorizonContractEvent` objects by hand. This means the real XDR decoding path, actual event shapes emitted by the contract, and the wiring between event topics and their handlers are never exercised in CI. Contract-side event changes (such as those from #1669 and #1670) can silently break indexing because the tests never see real encoded events. The refund-marking and idempotency bugs already found are exactly the category that full end-to-end coverage would have caught.

---

## Required changes

All changes are confined to `nevo_server/` and `.github/workflows/`.

### 1. CI service containers

Add a new CI job (or extend the existing server job) with two service containers:

- `stellar/quickstart` launched with `--local --enable-soroban-rpc` flags, exposing its RPC and Horizon ports.
- `postgres` matching the version in `docker-compose.yml`.

The job must wait for both services to be healthy before running tests.

### 2. Test harness bootstrap

Write a harness (e.g. `test/e2e/indexer-harness.ts`) that runs once before all E2E specs and:

- Builds the contract (`cargo build --release --target wasm32-unknown-unknown`) and deploys it to the local network via the Soroban RPC.
- Creates a SAC test token and stores its contract address for use in flows.
- Funds test accounts via the local friendbot endpoint.
- Stores deployer and participant keypairs for use in the flow tests.

### 3. Full flow coverage

Write E2E specs that drive the following flows against the live local contract, then assert the resulting DB state via the repository layer:

| Flow | Contract calls | DB assertions |
|---|---|---|
| Pool creation | `create_pool` | Pool row present, correct goal/deadline |
| Donations | `donate_with_token` ×N | Donation rows, `total_raised` matches contract `get_total_raised` |
| Application → approve | `apply_to_pool`, `approve_application` | Application row in approved state |
| Milestones | `set_milestone`, `release_milestone` | Milestone rows, released amounts |
| Claim | `claim_milestone` | Claim recorded, balance delta |
| Refund | `refund` | Refund row, donor balance restored |
| Close | `close_pool` | Pool status `closed` |

After each flow, call `pollHorizonEvents()` in a loop until the indexer cursor catches up to the latest ledger, then run the assertions.

### 4. Restart and replay scenarios

Add specs that verify idempotency and recovery:

- Kill the poll mid-sequence (simulate by throwing inside the handler at an injected checkpoint), reset the cursor to the pre-kill ledger, re-poll, and assert no duplicate rows in pools, donations, or refunds.
- Reset the cursor to ledger 0 and re-poll the full history; assert final state is identical.

### 5. Performance budget and local run docs

- The full E2E job must complete within 10 minutes in CI. If the quickstart image startup is slow, cache it or use a pre-pulled layer.
- Add a `README` section (or `docs/e2e-indexer-tests.md` sub-doc) explaining how to run the job locally:
  - Starting the quickstart container manually.
  - Setting the required env vars (`SOROBAN_RPC_URL`, `HORIZON_URL`, `DATABASE_URL`).
  - Running `npm run test:e2e` from `nevo_server/`.

---

## Acceptance criteria

| Scenario | Expected result |
|---|---|
| Contract event-shape change that renames a topic | E2E job fails in CI before the PR merges |
| Handler wiring for a new event type missing | Failing assertion on the DB state for that flow |
| Duplicate-event replay | No duplicate rows; idempotency confirmed |
| Cursor reset and full re-poll | Final DB state matches single-pass state |
| E2E job wall-clock time | Completes within 10 minutes |

**Overall acceptance:** a contract event-shape change that breaks indexing fails CI.

---

## Notes

- Line references are against main @ 832d01b.
- Related issues: #1669 and #1670 (contract event changes that motivated this work), the dead-letter and refund-marking bugs that hand-built tests missed.
- The harness should not share state between specs; each flow test should deploy a fresh pool so failures are isolated.
