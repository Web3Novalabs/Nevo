# Issue #1829 — Index the application lifecycle and expose applications through the API

**Layer:** Backend (`nevo_server`)  
**GitHub:** https://github.com/Web3Novalabs/Nevo/issues/1829  
**Code reference:** `SyncService` (main @ 832d01b)

---

## Problem

The contract emits five application-related events, but the server handles
none of them meaningfully:

| Event | Current handler |
|---|---|
| `app_sub` | Logs a debug line, no DB write |
| `app_aprvd` | No handler |
| `app_rjctd` | No handler |
| `app_rvk` | No handler |
| `mile_set` | No handler |

There is no `applications` table, so the server cannot answer basic
questions — which applications are pending for a school, or what is the
status of a student's application — without reading the chain directly for
each request.

---

## Required changes

### 1. Database migration — `applications` table

```sql
CREATE TABLE applications (
  id              SERIAL PRIMARY KEY,
  pool_id         INTEGER       NOT NULL,
  student_wallet  VARCHAR(64)   NOT NULL,
  app_index       INTEGER       NOT NULL,
  status          VARCHAR(16)   NOT NULL DEFAULT 'pending',
                  -- values: pending | approved | rejected | revoked
  approved_amount BIGINT,
  amount_claimed  BIGINT        NOT NULL DEFAULT 0,
  submitted_tx    VARCHAR(128),
  updated_tx      VARCHAR(128),
  created_at      TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
  updated_at      TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
  UNIQUE (pool_id, student_wallet)
);
```

The `UNIQUE (pool_id, student_wallet)` constraint supports idempotent upserts
keyed on those two fields (see §3).

### 2. NestJS entity

Create `src/applications/application.entity.ts` mirroring the table above.
Add a `ApplicationsModule` with the entity registered via `TypeOrmModule.forFeature`.

### 3. Event handlers

Add one handler per event inside `SyncService` (or a dedicated
`ApplicationSyncService`). Every handler must be **idempotent** — keyed on
`(pool_id, student_wallet)` — so replaying events doesn't create duplicates.

#### `app_sub` — application submitted

1. Decode `pool_id`, `student_wallet`, `app_index` from the event payload.
2. If the payload is missing `application_data` or `approved_amount`, call
   `get_application(pool_id, student_wallet)` on the RPC node and record
   which fields came from the chain read vs. the event.
3. Upsert a row with `status = 'pending'`, `submitted_tx = tx_hash`.

#### `app_aprvd` — application approved

Upsert: set `status = 'approved'`, `approved_amount` from payload (or chain
read if absent), `updated_tx = tx_hash`.

#### `app_rjctd` — application rejected

Upsert: set `status = 'rejected'`, `updated_tx = tx_hash`.

#### `app_rvk` — application revoked

Upsert: set `status = 'revoked'`, `updated_tx = tx_hash`.

#### `mile_set` — milestone set

Write a row to the `milestones` table (see Issue #1830 for the full
milestones schema). At minimum record `pool_id`, `student_wallet`,
`app_index`, `amount`, `tx_hash`.

### 4. API endpoints

#### `GET /pools/:id/applications`

- **Auth:** school that owns the pool, or pool sponsor. Return `403` for
  anyone else.
- **Query params:** `status` (filter by `pending | approved | rejected |
  revoked`), `cursor` (opaque pagination cursor), `limit` (default 20,
  max 100).
- **Response shape:**

```json
{
  "data": [
    {
      "studentWallet": "G...",
      "appIndex": 0,
      "status": "approved",
      "approvedAmount": 500000000,
      "amountClaimed": 250000000,
      "submittedTx": "...",
      "updatedTx": "...",
      "createdAt": "2026-03-01T10:00:00Z",
      "updatedAt": "2026-03-10T14:30:00Z"
    }
  ],
  "nextCursor": "..."
}
```

The `application_data` field (school-visible only) must be stripped from
responses to any caller who is not the linked school.

#### `GET /users/me/applications`

- **Auth:** authenticated student wallet.
- Returns all applications for the calling wallet across all pools, same
  pagination shape as above.
- Does **not** expose `application_data`.

### 5. Idempotency

The handlers in this issue share the same per-event idempotency requirement
described in Issue #1830: each processed event should be recorded by
`event_id` so that a replay of the event stream doesn't double-write.
Coordinate the idempotency key strategy with that issue before implementing.

---

## Acceptance criteria

| Scenario | Expected result |
|---|---|
| `app_sub` event processed | Row created with `status = 'pending'` |
| Same `app_sub` event replayed | No duplicate row; existing row unchanged |
| `app_aprvd` processed after `app_sub` | Row updated to `status = 'approved'` with `approved_amount` set |
| `app_rjctd` processed | Row updated to `status = 'rejected'` |
| `app_rvk` processed | Row updated to `status = 'revoked'` |
| `GET /pools/:id/applications` called by linked school | Returns paginated applications with `application_data` |
| Same endpoint called by unrelated wallet | Returns `403` |
| `GET /users/me/applications` called by student | Returns only that student's applications, no `application_data` |
| API status matches chain within one poll interval | Verified by e2e test against testnet fixture |

---

## Test requirements

- **Unit tests:** one per handler covering the happy path and idempotent
  replay.
- **e2e tests:** cover both endpoints, including the auth boundary (school
  vs. non-school vs. student).
- Use real decoded event fixtures captured from testnet rather than
  hand-crafted mocks where possible.
