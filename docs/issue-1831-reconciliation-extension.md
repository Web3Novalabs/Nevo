# Issue #1831 — Extend reconciliation to pool status, non-Active pools and per-donor contributions, and persist its runs

**Layer:** Backend (`nevo_server`)  
**GitHub:** https://github.com/Web3Novalabs/Nevo/issues/1831  
**Code reference:** `ReconciliationService` (main @ 832d01b)

---

## Problem

The current `ReconciliationService` has four gaps that limit its usefulness:

1. **Scope is too narrow.** `nextBatch` only fetches pools with DB status
   `Active`, so Completed and Cancelled pools — the ones most affected by
   refunds — are never reconciled.

2. **Status drift is invisible.** If a pool closes on-chain but the indexer
   missed the state event, the DB keeps it `Active` forever and it stays in
   the reconciliation queue indefinitely. Conversely, a pool wrongly marked
   non-Active is excluded from every future run.

3. **Per-donor totals are never verified.** The contract exposes
   `get_contribution(pool_id, donor)`, but `ReconciliationService` never
   compares the DB's `sum(donations - refunds)` per donor against that
   value.

4. **Run history is ephemeral.** Stats live in `this.stats` (process
   memory), so they reset on deploy and differ across instances.

---

## Required changes

### 1. Broaden the pool scope

Replace the `Active`-only query with:

- All pools with status other than `Closed`.
- Plus `Closed` pools whose `updated_at` falls within the last **N** days
  (make N configurable, suggested default: 7).

```typescript
// Pseudocode
const pools = await poolRepo.find({
  where: [
    { status: Not('Closed') },
    { status: 'Closed', updatedAt: MoreThan(daysAgo(config.closedLookbackDays)) },
  ],
});
```

### 2. Reconcile status against the chain

After fetching each pool's on-chain summary via `get_pool_state` (or
`get_pool_summary`), compare the returned state to the DB value. If they
differ:

- Apply the same conditional-update pattern already used for the `raised`
  field (read-then-write with an optimistic lock or `WHERE status = $old`
  to prevent race conditions with the indexer).
- Record the drift in the run's stats.

### 3. Per-donor contribution check (deep mode)

Add an optional `deepMode: boolean` flag to the reconciliation run trigger.
When enabled, for every pool that shows any drift:

1. Fetch all distinct donor addresses from the DB for that pool.
2. For each donor, compare `sum(donations) - sum(refunds)` from DB rows
   against the value returned by `get_contribution(pool_id, donor)` on the
   RPC node.
3. Record any mismatches in the run stats (do not auto-correct — flag for
   manual review).

Deep mode is opt-in because it generates one RPC call per donor and can be
expensive for large pools.

### 4. `reconciliation_runs` table

```sql
CREATE TABLE reconciliation_runs (
  id              SERIAL PRIMARY KEY,
  started_at      TIMESTAMPTZ   NOT NULL,
  finished_at     TIMESTAMPTZ,
  pools_checked   INTEGER       NOT NULL DEFAULT 0,
  raised_drifts   INTEGER       NOT NULL DEFAULT 0,
  status_drifts   INTEGER       NOT NULL DEFAULT 0,
  donor_drifts    INTEGER       NOT NULL DEFAULT 0,
  errors          INTEGER       NOT NULL DEFAULT 0,
  deep_mode       BOOLEAN       NOT NULL DEFAULT FALSE,
  status          VARCHAR(16)   NOT NULL DEFAULT 'running',
                  -- running | completed | failed
  error_detail    TEXT
);
```

`ReconciliationService` must write a row at the start of each run and update
it on completion or failure. In-progress stats should be persisted
incrementally (e.g. after each batch) so a crash mid-run leaves a partial
but useful record.

### 5. `GET /admin/reconciliation`

Update (or create) the admin reconciliation endpoint to read from
`reconciliation_runs` instead of `this.stats`.

- **Auth:** admin only.
- **Query params:** `limit` (default 10, max 100), `cursor`.
- **Response:** newest runs first, each including `startedAt`, `finishedAt`,
  `poolsChecked`, `raisedDrifts`, `statusDrifts`, `donorDrifts`, `errors`,
  `deepMode`, `status`.

### 6. RPC rate limiting

Add a concurrency cap (configurable, suggested default: 5 simultaneous RPC
calls) and exponential backoff on HTTP 429 responses. This applies to both
the `get_pool_state` calls for status checks and the `get_contribution` calls
in deep mode.

---

## Acceptance criteria

| Scenario | Expected result |
|---|---|
| Pool closed on-chain but `Active` in DB | Status drift detected and DB corrected |
| Pool `Completed` in DB | Included in reconciliation run |
| `Closed` pool updated within lookback window | Included in reconciliation run |
| `Closed` pool older than lookback window | Skipped |
| `raised` drift detected | Corrected with conditional update; recorded in run stats |
| Deep mode: donor sum differs from `get_contribution` | Mismatch flagged in run stats, not auto-corrected |
| Run completes | Row in `reconciliation_runs` with `status = 'completed'` and accurate counts |
| Server restarts between runs | Previous run history intact in DB |
| `GET /admin/reconciliation` called | Returns persisted run history, not in-memory stats |
| RPC node returns 429 | Service backs off and retries; run eventually completes |

---

## Test requirements

- One test per drift type: `raised` drift, `status` drift, per-donor drift
  (deep mode).
- Test that run history survives a service restart (write a row, re-instantiate
  the service, read back via the endpoint).
- Test RPC rate limiting: mock a 429 response and assert the service retries
  with backoff.
