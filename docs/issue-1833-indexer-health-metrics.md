# Issue #1833 — Add indexer health checks and Prometheus metrics

**Layer:** Backend (`nevo_server`)  
**GitHub:** https://github.com/Web3Novalabs/Nevo/issues/1833  
**Code reference:** `nevo_server/src/sync/sync.service.ts`, `nevo_server/src/app.module.ts`, `docker-compose.yml`, `Dockerfile` (main @ 832d01b)

---

## Problem

There is no external signal for whether the indexer is functioning. A stuck cursor, an RPC outage, and a failed advisory lock acquisition are all indistinguishable from outside the process — the only observable signals are log lines and in-memory reconciliation stats. Operators cannot alert on lag or error rate, and the `docker-compose.yml` healthcheck cannot query a meaningful endpoint. This gap means silent indexer failures go undetected until a user notices stale data.

---

## Required changes

All changes are confined to `nevo_server/`.

### 1. Health endpoint (`GET /health`)

Implement using `@nestjs/terminus`. The endpoint must perform three checks and return `200` when all pass, `503` when any fail:

| Check | Healthy condition |
|---|---|
| **Database** | Successful ping to Postgres (terminus `TypeOrmHealthIndicator` or a raw `SELECT 1`) |
| **RPC** | `getHealth()` call to the Stellar Soroban RPC returns a non-error response |
| **Indexer lag** | `latest_ledger − cursor_ledger ≤ LAG_THRESHOLD` where `LAG_THRESHOLD` is a configurable env var (default: `100` ledgers) |

The response body must follow the standard terminus shape so existing tooling (Docker, Kubernetes, uptime monitors) can parse it.

`SyncService` must expose the current cursor ledger so the health indicator can read it without a DB round-trip on every check. Store it in memory and update it at the end of each successful poll.

### 2. Metrics endpoint (`GET /metrics`)

Implement using `prom-client`. The endpoint may be on a separate port (configurable via `METRICS_PORT` env var) or protected by an internal IP allowlist — do not expose raw Prometheus metrics to the public internet without authentication.

Register the following metrics:

| Metric name | Type | Labels | Description |
|---|---|---|---|
| `nevo_indexer_lag_ledgers` | Gauge | — | `latest_ledger − cursor_ledger` at time of last poll |
| `nevo_indexer_events_total` | Counter | `topic`, `outcome` (`processed`, `skipped`, `error`) | Cumulative events handled by the indexer |
| `nevo_indexer_poll_duration_seconds` | Histogram | — | Wall time for each `pollHorizonEvents()` call |
| `nevo_dead_letters` | Gauge | — | Current count of unprocessed dead-letter rows |
| `nevo_reconciliation_drift_total` | Counter | — | Cumulative reconciliation drift events detected |
| `nevo_rpc_requests_total` | Counter | `method`, `status` (`ok`, `error`) | All outbound Soroban RPC calls |
| HTTP request histogram | Histogram | `method`, `route`, `status_code` | Standard HTTP request metrics via `prom-client` default registry or `nestjs-prometheus` middleware |

Use the `prom-client` default registry so the `/metrics` endpoint exposes Node.js default metrics (event loop lag, GC, heap) in addition to the custom ones above.

### 3. Last-successful-poll timestamp

Record the wall-clock time of the last poll that completed without error. Expose it:

- As a `nevo_indexer_last_success_timestamp_seconds` Gauge (Unix epoch seconds) in `/metrics`.
- As a field `lastSuccessAt` (ISO 8601 string) in the `/health` response body under the `indexer` check detail.

### 4. Docker integration

Update `docker-compose.yml` to add a `healthcheck` on the server service:

```yaml
healthcheck:
  test: ["CMD", "curl", "-f", "http://localhost:3000/health"]
  interval: 30s
  timeout: 5s
  retries: 3
  start_period: 10s
```

Add the same `HEALTHCHECK` instruction to the server `Dockerfile` so the container is marked unhealthy when the endpoint returns `503`.

### 5. Tests

- **Healthy state:** mock DB ping success, RPC `getHealth` success, and lag within threshold → `/health` returns `200` with all checks passing.
- **DB failure:** mock DB ping rejection → `/health` returns `503` with the `db` check marked down.
- **RPC failure:** mock `getHealth` rejection → `/health` returns `503` with the `rpc` check marked down.
- **Lag exceeded:** set cursor ledger such that lag exceeds `LAG_THRESHOLD` → `/health` returns `503` with the `indexer` check marked down.
- **Metrics snapshot:** after simulating several polls and events, assert that the Prometheus registry contains the expected metric names with correct label sets and plausible values.

---

## Acceptance criteria

| Scenario | Expected result |
|---|---|
| All systems healthy | `GET /health` returns `200`; all three checks pass |
| Postgres unreachable | `GET /health` returns `503`; `db` check marked down |
| Stellar RPC unreachable | `GET /health` returns `503`; `rpc` check marked down |
| Indexer cursor stalled beyond threshold | `GET /health` returns `503`; `indexer` check marked down with lag value |
| `GET /metrics` scraped by Prometheus | All seven custom metrics present with correct label sets |
| docker-compose `healthcheck` | Container transitions to `unhealthy` state when endpoint returns `503` |
| Operator alert on lag or error rate | Achievable using the exposed Prometheus metrics without reading logs |

**Overall acceptance:** operators can alert on indexer lag and error rate using standard Prometheus alerting rules, without reading server logs.

---

## Notes

- Line references are against main @ 832d01b.
- `@nestjs/terminus` must be at a version compatible with NestJS 11 (check the peer dependency before installing; see the NestJS version compatibility table in `AGENTS.md`).
- The lag threshold default of 100 ledgers is approximately 5 minutes at the Stellar ledger rate (~5 s/ledger); adjust the default if the target poll interval changes.
- Do not expose `/metrics` without access control in production. The separate-port approach (binding `METRICS_PORT` to an internal network interface) is preferred over path-based protection.
