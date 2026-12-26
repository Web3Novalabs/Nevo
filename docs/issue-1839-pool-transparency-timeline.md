# Issue #1839 — Pool transparency timeline: show where every donated token went

**Layer:** Frontend (`nevo_frontend`)  
**GitHub:** https://github.com/Web3Novalabs/Nevo/issues/1839  
**Code reference:** `nevo_frontend/app/pools/[id]/page.tsx` (main @ 832d01b)

---

## Problem

The pool detail page (`app/pools/[id]/page.tsx`) shows amount raised, the goal, and the donor list — and nothing about outflows. Milestones, milestone releases, student claims, protocol fees, refunds, and emergency withdrawals are all invisible. On-chain transparency of spending is the product's core promise, and the pool page currently cannot express it.

This is deliberately sequenced behind the backend indexer issue (#1830, `docs/issue-1830-pool-transparency-feed.md`): the server must first expose `GET /pools/:id/activity` and `GET /pools/:id/milestones` from indexed outflow events. Once those endpoints exist, this issue builds the UI that presents them.

Per the one-layer rule, this issue touches `nevo_frontend/` only. The activity and milestone endpoints are consumed as-is; if they are not yet deployed, develop against their documented response shapes (see the #1830 doc) behind a clearly marked `// TODO: replace with real implementation` stub.

---

## Required changes

### 1. Activity tab on the pool detail page

Add an "Activity" tab to `app/pools/[id]/page.tsx` rendering a transaction timeline:

- Infinite scroll backed by the `cursor` pagination of `GET /pools/:id/activity` (newest first, `limit` up to 100).
- Entries grouped by day with sticky day headers.
- An icon and colour per entry `kind` — donation, refund, milestone_set, milestone_release, claim, fee, emergency, withdraw — consistent between timeline and breakdown chart.
- Amounts rendered in the pool's token, with the same decimal handling the donor list already uses.
- Every entry links to its transaction on Stellar Expert, network-aware (testnet vs mainnet base URL from the existing network config in `lib/env.ts`), using the entry's `txHash`.
- `kind` filter chips mapping to the endpoint's comma-separated `kind` query param.

### 2. Funds breakdown chart

Add a breakdown of the pool's funds alongside the timeline:

- Segments: donated, refunded, released (milestone releases), claimed (student claims), fees, and available.
- Totals must reconcile with the pool response's computed fields (`disbursed`, `available`, collected) — the chart is derived data, not a second source of truth.
- Show the pool token on every amount.

### 3. Milestone tracker

- Per approved student application (pseudonymised wallet label, consistent with how donor privacy is handled elsewhere), render that student's milestones from `GET /pools/:id/milestones` ordered by index.
- Each milestone shows amount, description where present, and released vs pending state (`releasedAt` / `releaseTx` present ⇒ released, with the Stellar Expert link).

### 4. "Verify on-chain" action

- A control on the pool summary that reads the pool's totals directly from the chain via RPC using the contract getters (`get_pool_summary`, `get_total_raised`) — through the contract client layer (`lib/contract-service.ts`, or the generated bindings once #1838 lands).
- Compares the on-chain values to the API-reported values and displays the result: match confirmation, or a warning naming the diverging field and both values.
- Handle RPC failure distinctly from a mismatch (network error vs data drift), and surface drift wording that points at reconciliation (#1831) rather than implying user error.

### 5. States, themes, responsiveness, a11y

- Empty state (no activity yet), loading skeletons, and error/retry states for all three surfaces.
- Light and dark themes via the existing theme store tokens; no hardcoded colours for the per-kind palette — define them once per theme.
- Mobile layout: timeline collapses to a single column, breakdown chart stacks.
- Keyboard navigation: tabs, filter chips, timeline entries, and the verify action are reachable and operable by keyboard, with visible focus states.

### 6. Tests

- Component tests (Jest/RTL) with mocked API data covering: rendering of each entry kind, day grouping, cursor-based loading of the next page, kind filtering, breakdown reconciliation, milestone released/pending states, and the verify-on-chain match/mismatch/network-error paths.
- One Playwright spec against the pools detail page with the API mocked, asserting the tab renders the timeline and loads a second page on scroll.

---

## Acceptance criteria

| Scenario | Expected result |
|---|---|
| Visitor opens a pool with outflows | Activity tab shows every inflow and outflow entry |
| Timeline scrolled to the bottom | Next cursor page fetched and appended; no duplicates |
| Entry clicked | Opens the transaction on Stellar Expert for the correct network |
| Breakdown compared to pool response | Donated + refunded + released + claimed + fees + available totals match |
| Milestone tracker for an approved student | Shows released and pending milestones with amounts in pool token |
| "Verify on-chain" with matching chain data | Confirms the API values |
| "Verify on-chain" with diverging data | Warning naming the field and both values |
| Empty pool / API error / loading | Dedicated states; retry recovers |
| Mobile, dark theme, keyboard-only use | Fully usable |

**Overall acceptance:** a visitor can trace every token in and out of a pool without leaving the page, and verify the totals against the chain.

---

## Notes

- Line references are against main @ 832d01b.
- Backend dependencies (out of scope here): #1830 (`GET /pools/:id/activity`, `GET /pools/:id/milestones`, `disbursed`/`available` fields — see `docs/issue-1830-pool-transparency-feed.md`), #1831 (reconciliation for drift), #1829 (application approval state feeding the milestone tracker).
