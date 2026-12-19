# Issue #1830 — Index milestones, releases, claims and fees, and expose a pool transparency feed

**Layer:** Backend (`nevo_server`)  
**GitHub:** https://github.com/Web3Novalabs/Nevo/issues/1830  
**Code reference:** `SyncService` (main @ 832d01b)

---

## Problem

Nevo's core value proposition is on-chain transparency of how donations are
spent. The indexer currently ignores every outflow event:

| Event | Meaning | Indexed? |
|---|---|---|
| `mile_set` | Milestone created | ✗ |
| `mile_rel` | Milestone funds released | ✗ |
| `fund_clmd` | Student claimed funds | ✗ |
| `fees_clmd` | Protocol fees claimed | ✗ |
| `fee_paid` | Creation fee paid | ✗ |
| `emerg_req` | Emergency withdrawal requested | ✗ |
| `emerg_exe` | Emergency withdrawal executed | ✗ |
| `ddln_set` | Deadline updated | ✗ |

Only inflows (`contrib`) and refunds are recorded, so neither the API nor
the UI can show where a pool's money went.

---

## Required changes

### 1. Database migrations

#### `pool_ledger_entries` table

```sql
CREATE TABLE pool_ledger_entries (
  id           SERIAL PRIMARY KEY,
  pool_id      INTEGER       NOT NULL,
  kind         VARCHAR(32)   NOT NULL,
               -- donation | refund | milestone_set | milestone_release
               -- claim | fee | emergency | withdraw
  actor        VARCHAR(64),  -- address that triggered the action
  counterparty VARCHAR(64),  -- recipient (student, admin, etc.)
  amount       BIGINT,
  token        VARCHAR(64),
  event_id     VARCHAR(128)  NOT NULL UNIQUE,  -- idempotency key
  tx_hash      VARCHAR(128),
  ledger       INTEGER,
  created_at   TIMESTAMPTZ   NOT NULL DEFAULT NOW()
);

CREATE INDEX ON pool_ledger_entries (pool_id, created_at DESC);
CREATE INDEX ON pool_ledger_entries (pool_id, kind);
```

The `event_id` unique constraint provides idempotent writes: handlers use an
upsert (or insert-if-not-exists) keyed on `event_id`, so replaying the event
stream never double-writes.

#### `milestones` table

```sql
CREATE TABLE milestones (
  id          SERIAL PRIMARY KEY,
  pool_id     INTEGER       NOT NULL,
  student     VARCHAR(64)   NOT NULL,
  index       INTEGER       NOT NULL,
  amount      BIGINT        NOT NULL,
  description TEXT,
  released_at TIMESTAMPTZ,
  release_tx  VARCHAR(128),
  created_at  TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
  UNIQUE (pool_id, student, index)
);
```

### 2. Event handlers

Add a handler per event in `SyncService` (or a dedicated
`TransparencyIndexService`). Each handler writes one `pool_ledger_entries`
row and, where applicable, updates the `milestones` table.

| Event | `kind` value | Additional writes |
|---|---|---|
| `mile_set` | `milestone_set` | Insert/upsert `milestones` row |
| `mile_rel` | `milestone_release` | Set `milestones.released_at` + `release_tx` |
| `fund_clmd` | `claim` | — |
| `fees_clmd` | `fee` | — |
| `fee_paid` | `fee` | — |
| `emerg_req` | `emergency` | — |
| `emerg_exe` | `emergency` | — |
| `ddln_set` | `withdraw` | — |

All writes must be idempotent via the `event_id` unique key.

### 3. API endpoints

#### `GET /pools/:id/activity`

- **Auth:** public (no authentication required).
- **Query params:**
  - `kind` — optional filter, comma-separated values from the `kind` enum.
  - `cursor` — opaque pagination cursor (encodes `created_at` + `id`).
  - `limit` — default 20, max 100.
- **Order:** newest first.
- **Response shape:**

```json
{
  "data": [
    {
      "kind": "milestone_release",
      "actor": "G...",
      "counterparty": "G...",
      "amount": 250000000,
      "token": "USDC",
      "txHash": "...",
      "ledger": 123456,
      "createdAt": "2026-04-01T12:00:00Z"
    }
  ],
  "nextCursor": "..."
}
```

#### `GET /pools/:id/milestones`

- **Auth:** public.
- Returns all milestones for the pool ordered by `index` ascending.
- Each entry includes `index`, `amount`, `description`, `releasedAt`,
  `releaseTx`.

### 4. `disbursed` and `available` on the pool response

Add two computed fields to the existing pool response:

| Field | Definition |
|---|---|
| `disbursed` | Sum of `amount` for ledger entries with `kind IN ('milestone_release', 'claim', 'emergency')` |
| `available` | `pool.collected - disbursed - fees` |

These values should be periodically checked against the chain via a
reconciliation pass (see Issue #1831) to detect drift.

### 5. OpenAPI documentation

Document both new endpoints in the project's OpenAPI spec, including:

- Full request parameter schemas with valid `kind` enum values.
- Response schemas for `pool_ledger_entries` and `milestones`.
- Example responses using real decoded event fixtures from testnet.

---

## Acceptance criteria

| Scenario | Expected result |
|---|---|
| `mile_set` event processed | `pool_ledger_entries` row + `milestones` row written |
| `mile_rel` processed | Ledger row written; matching `milestones` row updated with `released_at` |
| `fund_clmd` processed | Ledger row with `kind = 'claim'` written |
| `fees_clmd` / `fee_paid` processed | Ledger row with `kind = 'fee'` written |
| `emerg_req` / `emerg_exe` processed | Ledger row with `kind = 'emergency'` written |
| Any event replayed | No new row; existing row unchanged (idempotent by `event_id`) |
| `GET /pools/:id/activity` called | Returns all entry kinds in newest-first order |
| `GET /pools/:id/activity?kind=claim` | Returns only claim entries |
| `GET /pools/:id/milestones` | Returns milestones in index order with release info |
| Pool response `disbursed` | Equals sum of released/claimed/emergency amounts |
| For any pool, activity feed accounts for every token that entered or left | Verified by cross-referencing chain totals |

---

## Test requirements

- One handler unit test per event type, covering the happy path and
  idempotent replay.
- e2e tests for both endpoints, including pagination and `kind` filtering.
- Use real decoded event fixtures captured from testnet rather than
  hand-crafted mocks where possible.
