# Issue #1836 — Stream live pool updates to the frontend with server-sent events

**Layer:** Backend (`nevo_server`) + Frontend (`nevo_frontend`)  
**GitHub:** https://github.com/Web3Novalabs/Nevo/issues/1836  
**Code reference:** `nevo_server/src/sync/sync.service.ts`, `nevo_frontend/src/store/poolsStore.ts`, `nevo_frontend/src/store/donationsStore.ts`, `nevo_frontend/app/pools/[id]/page.tsx` (main @ 832d01b)

---

## Problem

The pool detail page and pool list only refresh on navigation or after the current user's own transaction (#1736). Donations from other users, refunds, state transitions, and milestone releases are invisible until the page is manually reloaded. For a live fundraising progress bar — the product's primary real-time signal — this is a significant gap. The fix is a server-sent event stream so the frontend receives updates within one poll interval of the indexer committing them.

Per the one-layer rule each layer's changes are described separately below. They may be implemented in separate PRs; the backend stream must land before the frontend hook can be fully wired, but the frontend may develop against a stub `EventSource`.

---

## Required changes

### Backend (`nevo_server/`)

#### 1. In-process domain event bus

After `SyncService` commits an indexed event to the database, publish a typed domain event to an in-process bus. Use Postgres `LISTEN/NOTIFY` as the transport so the bus fans out correctly across multiple server instances (horizontal scaling).

Domain event types to publish:

| Type | Trigger |
|---|---|
| `pool.updated` | Any change to a pool row (status, `total_raised`, `goal`) |
| `donation.created` | A new donation committed |
| `pool.status` | Pool status transitions (active → closed, paused, etc.) |
| `ledger.entry` | New ledger entry recorded |

The `NOTIFY` payload must be a JSON object with at minimum `{ type, poolId, ledger }` so subscribers can filter without a second DB query.

#### 2. SSE endpoints

Expose two SSE endpoints:

**`GET /pools/:id/events`** — streams events for a single pool.  
**`GET /events/pools`** — streams events for all pools (used by the pool list page).

Both endpoints must:

- Send a `heartbeat` comment (`: heartbeat`) every 15 seconds to keep connections alive through proxies.
- Support `Last-Event-ID` resumption: on reconnect, replay events from the ledger entries table that occurred after the supplied `Last-Event-ID` (a ledger sequence number), then switch to live streaming. This ensures no updates are lost during a brief disconnect.
- Enforce a per-IP connection limit (configurable, default 5) to prevent resource exhaustion. Return `429 Too Many Requests` when the limit is exceeded.
- Set response headers: `Content-Type: text/event-stream`, `Cache-Control: no-cache`, `X-Accel-Buffering: no`.

Each SSE event must follow the format:

```
id: <ledger-sequence>
event: <domain-event-type>
data: <JSON payload>
```

#### 3. Tests

- Unit tests for the SSE controller: verify heartbeat emission, `Last-Event-ID` replay, connection limit enforcement, and clean connection teardown on client disconnect.
- Integration test for the multi-instance fan-out path: two server instances subscribing to the same Postgres `LISTEN` channel both receive a `NOTIFY` triggered by the other.

---

### Frontend (`nevo_frontend/`)

#### 4. `usePoolEvents` hook

Create `hooks/usePoolEvents.ts` with the signature `usePoolEvents(poolId: string | null)`. The hook must:

- Open an `EventSource` to `GET /pools/:id/events` (or `GET /events/pools` when `poolId` is `null`).
- On each received event, dispatch a targeted patch to the relevant Zustand store:
  - `pool.updated` and `pool.status` → `poolsStore`
  - `donation.created` → `donationsStore`
- Reconnect automatically on connection loss using exponential backoff (initial delay 1 s, max 30 s).
- Pause the connection when the browser tab is hidden (`document.visibilityState === 'hidden'`) and resume when it becomes visible again, sending the last received `id` as `Last-Event-ID` on reconnect.
- Clean up the `EventSource` on unmount.

Pass `credentials: 'include'` on the `EventSource` so authenticated sessions work once #1835 lands.

#### 5. UI updates

- **Progress bar:** animate `total_raised` changes on `pool.updated` events using a CSS transition rather than a jump. Use the existing progress bar component in the pool detail page.
- **Donor list:** prepend new donors on `donation.created` without a full list refetch. Cap the displayed list at the current limit and show a "and N more" label when it overflows.
- **State change toast:** on `pool.status` events, show a toast notification (using the existing toast/notification system) naming the new status.

#### 6. Tests

- Unit tests for `usePoolEvents` with a mocked `EventSource`: verify store patches on each event type, reconnect with backoff, visibility pause/resume with correct `Last-Event-ID`, and cleanup on unmount.
- Confirm the progress bar animation and donor list prepend render correctly with mocked event data.

---

## Acceptance criteria

| Scenario | Expected result |
|---|---|
| Donation submitted in another browser | Progress bar and donor list update on the open pool page within one poll interval, no reload |
| Pool status changes (e.g. closed) | Toast notification appears on any open pool page |
| Browser tab hidden then restored | Connection paused while hidden; resumes with `Last-Event-ID`; no missed updates |
| Client disconnects briefly | Reconnects with backoff; `Last-Event-ID` replay delivers events missed during the gap |
| More than 5 SSE connections from one IP | Sixth connection receives `429`; existing connections unaffected |
| Two server instances running | Both receive `NOTIFY` from a single `SyncService` commit and both forward to their connected clients |

**Overall acceptance:** a donation made in another browser appears on an open pool page within one poll interval, without reloading.

---

## Notes

- Line references are against main @ 832d01b.
- #1736 is the prior work that introduced post-own-transaction refresh; this issue replaces that polling approach for other users' events.
- The `Last-Event-ID` replay relies on the ledger entries table already being populated by the indexer; ensure the SSE endpoint query uses the same table the indexer writes to.
- The frontend hook should not import directly from `nevo_server/` source — consume the HTTP endpoint only.
