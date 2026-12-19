# Issue #1842 — One-command local dev stack: Stellar quickstart, auto-deployed contract and seeded data

**Layer:** Cross-layer (infrastructure) — changes touch `docker-compose.yml`, contract build tooling, server config, and frontend config  
**GitHub:** https://github.com/Web3Novalabs/Nevo/issues/1842  
**Code reference:** `docker-compose.yml` (main @ 832d01b)

---

## Problem

`docker-compose.yml` starts Postgres and the NestJS server, but the server points at testnet with a placeholder `CONTRACT_ID` (`CAAAA...D2KM`). Contributors working on the indexer, frontend, or contract must maintain a live testnet deployment, fund accounts manually, and generate real on-chain events before they can test cross-layer behaviour locally. This slows down every cross-layer PR and makes the development environment non-reproducible.

Issue #1682 covers a testnet deploy script. This issue is about a fully hermetic local stack that requires nothing outside the developer's machine.

---

## Required changes

### 1. Add a `stellar` service

Add a `stellar` service to `docker-compose.yml` using the official Stellar quickstart image in local mode with Soroban RPC enabled:

```yaml
stellar:
  image: stellar/quickstart:latest
  command: --local --enable-soroban-rpc
  ports:
    - "8000:8000"   # Horizon
    - "8001:8001"   # Soroban RPC
  healthcheck:
    test: ["CMD", "curl", "-sf", "http://localhost:8000"]
    interval: 5s
    timeout: 3s
    retries: 20
    start_period: 15s
```

The healthcheck must gate every downstream service — the deployer, server, and frontend must all declare `depends_on: stellar: condition: service_healthy`.

### 2. Add a `deployer` one-shot service

Add a `deployer` service that runs once after `stellar` is healthy. It is responsible for:

1. Building the contract WASM (`cargo build --release --target wasm32-unknown-unknown`).
2. Deploying the WASM to the local network using the Stellar CLI (`stellar contract deploy`).
3. Initialising the contract:
   - `set_admin` — set the demo admin keypair as contract admin.
   - `register_school` — register at least one demo school.
   - Create SAC tokens for the demo token(s).
   - `set_crowdfunding_token` — set the token the contract accepts.
4. Writing the resulting `CONTRACT_ID` and token contract IDs to a shared volume (e.g. `/shared/.env.local`) that the server and frontend services mount read-only.

The deployer must be idempotent: if the shared env file already exists and the contract is already deployed, it should exit 0 without re-deploying.

```yaml
deployer:
  build:
    context: ./nevo_contract
    dockerfile: Dockerfile.deployer
  depends_on:
    stellar:
      condition: service_healthy
  volumes:
    - shared_env:/shared
  environment:
    STELLAR_RPC_URL: http://stellar:8001
    HORIZON_URL: http://stellar:8000
    ADMIN_SECRET: <demo_funded_key>
```

### 3. Add a `seed` script

After the deployer exits successfully, a `seed` service (or a step appended to the deployer) runs a seed script that creates representative on-chain state so every UI page has data:

| State | Details |
|---|---|
| Active pool | One open pool with several donations |
| Completed pool | Goal reached, withdrawal executed |
| Cancelled pool | Cancelled before goal |
| Pool with application | Student applied; application pending |
| Pool with approved application | Application approved, milestone set |
| Refund scenario | Donor contributed; refund issued |

The seed script should log the wallet addresses and amounts it creates so contributors can track what state exists.

### 4. Server and frontend read the generated env

Both services must mount the shared volume and source `.env.local` at startup:

- **Server (`nevo_server`):** Inject `CONTRACT_ID`, `STELLAR_RPC_URL`, and token IDs as environment variables via the shared volume. The server must not start until the deployer has exited successfully (`depends_on: deployer: condition: service_completed_successfully`).
- **Frontend (`nevo_frontend`):** Mount the same volume and pass the values as `NEXT_PUBLIC_*` variables. Run in dev mode (`npm run dev`) with hot reload so contributors see changes immediately.

### 5. Optional convenience wrapper

Add a `make dev` target (or `npm run dev:stack` at the repo root) that is a thin alias for `docker compose up`. Document it in `README.md`.

### 6. Documentation in `README.md`

Add a "Local development" section to the root `README.md` covering:

- Prerequisites (Docker, Docker Compose, Rust + `wasm32-unknown-unknown` target).
- The single command to start the stack (`docker compose up` or `make dev`).
- The funded demo keypairs (public key + secret key) so contributors can import them into Freighter for manual testing.
- How to reset state (`docker compose down -v` removes the shared volume and forces a fresh deploy on next `up`).
- Expected startup time (~5 minutes from a clean clone on a typical machine).

---

## Acceptance criteria

| Condition | Expected result |
|---|---|
| `docker compose up` from a clean clone | Full stack running with deployed contract and seeded data in under ~5 minutes |
| Stellar RPC reachable | `curl http://localhost:8001` returns a response |
| `CONTRACT_ID` env var in server | Set to the deployed contract address, not the placeholder |
| Frontend loads pools page | Shows seeded pools in every state |
| `docker compose down -v` then `up` again | Clean redeploy succeeds; no stale state |
| Demo keys documented in README | At least one funded keypair listed with Freighter import instructions |

---

## Notes

- The deployer `Dockerfile.deployer` should use a Rust image with the `wasm32-unknown-unknown` target and the Stellar CLI pre-installed to keep build times predictable.
- Demo secret keys committed to the repo are for local development only and must be clearly labelled as such. They must never be reused on testnet or mainnet.
- Do not change the existing `testnet` configuration paths — the local stack should be additive, activated by a `--profile local` flag or by the absence of a `CONTRACT_ID` override in the environment.
