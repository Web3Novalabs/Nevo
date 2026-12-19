# Issue #1844 — Make donation receipts verifiable: server-signed receipts with an on-chain proof and a public verify endpoint

**Layer:** Cross-layer — backend (`nevo_server`) and frontend (`nevo_frontend`)  
**GitHub:** https://github.com/Web3Novalabs/Nevo/issues/1844  
**Code reference:** `app/donations/receipt/page.tsx` (main @ 832d01b)

---

## Problem

`app/donations/receipt/page.tsx` builds a receipt by calling `history.find(d => d.txHash === txHash)` against the client-side donation history. The receipt only works for the signed-in donor on the device that holds that history, nothing confirms it is genuine, and it breaks entirely for anyone else — including employers or tax authorities who need to verify the donation independently. Refunded donations are not reflected.

---

## Required changes

### 1. Server — `GET /receipts/:txHash`

Build a canonical receipt from indexed data and confirm the donation event exists on-chain before signing it.

**Steps:**

1. Look up the donation by `txHash` in the `donations` table.
2. Call `getTransaction` or `getEvents` on the Soroban RPC to confirm the event exists on-chain and has not been rolled back.
3. If the transaction is not found on-chain, return `404`.
4. Build the canonical receipt object:

```json
{
  "txHash": "...",
  "poolId": 42,
  "donorWallet": "G...",
  "amount": 500000000,
  "token": "C...",
  "ledger": 1234567,
  "timestamp": "2026-03-15T10:00:00Z",
  "eventId": "...",
  "contractId": "C...",
  "network": "testnet",
  "status": "confirmed",
  "issuedAt": "2026-12-18T09:00:00Z"
}
```

5. If the donation has been refunded (check the `donations` table `refunded_at` column, or re-query on-chain events), set `"status": "refunded"` and include `"refundedAt"`.
6. Serialise the canonical JSON deterministically (sorted keys), sign with the server's Ed25519 receipt key, and return:

```json
{
  "receipt": { ...canonical fields... },
  "signature": "<base64-encoded Ed25519 signature over SHA-256(canonical JSON)>",
  "keyId": "2026-01"
}
```

**Auth:** No authentication required — receipts are public by design once you have the `txHash`.

### 2. Server — receipt signing key management

- Generate an Ed25519 keypair for receipt signing. Store the private key in an environment variable (`RECEIPT_SIGNING_KEY`, base64-encoded seed). Never log it.
- Publish the corresponding public key at `GET /.well-known/nevo-receipt-keys.json`:

```json
{
  "keys": [
    {
      "keyId": "2026-01",
      "algorithm": "Ed25519",
      "publicKey": "<base64-encoded public key>",
      "validFrom": "2026-01-01T00:00:00Z"
    }
  ]
}
```

- The `keyId` is an opaque string (e.g. year-month of key creation). Include all active and recently rotated keys in the array so old receipts remain verifiable after a rotation.
- Key rotation: generate a new keypair, add it to the well-known list, update `RECEIPT_SIGNING_KEY`. Old receipts carry their `keyId` and can be re-verified against the matching entry in the well-known list.

### 3. Server — `POST /receipts/verify`

A public endpoint that independently verifies a receipt without requiring a database lookup (the receipt is self-contained).

**Request body:**

```json
{
  "receipt": { ...canonical fields... },
  "signature": "...",
  "keyId": "2026-01"
}
```

**Steps:**

1. Fetch the public key for `keyId` from the well-known list (use an in-memory cache with a short TTL).
2. Verify the Ed25519 signature over `SHA-256(canonical JSON)`.
3. Re-confirm the on-chain event via `getTransaction` / `getEvents`.
4. Return a structured result:

```json
{
  "valid": true,
  "signatureValid": true,
  "onChainConfirmed": true,
  "status": "confirmed",
  "checkedAt": "2026-12-18T09:05:00Z"
}
```

If any check fails, `valid` is `false` and the relevant field explains why (`signatureValid: false` or `onChainConfirmed: false`).

### 4. Frontend — receipt page overhaul

Replace the client-side `history.find` lookup with an API call to `GET /receipts/:txHash`.

**Changes to `app/donations/receipt/page.tsx`:**

- Fetch the signed receipt from the server on mount. Show a loading state while fetching.
- Display the canonical receipt fields in a clean, printable layout.
- If `status === "refunded"`, show a prominent "Refunded" banner with the refund date instead of hiding the receipt.
- Add a "Print / Save as PDF" button that triggers `window.print()` with a print-specific CSS class that hides navigation.

**New route — `app/donations/receipt/verify/page.tsx`:**

- Accepts the full receipt payload as a URL-encoded query parameter (`?receipt=<base64>`) or reads it from `localStorage` for the shareable link case.
- Calls `POST /receipts/verify` and displays the result.
- Works without the user being logged in — this is the third-party verification path.
- Add a "Copy verify link" button to the receipt page that constructs the shareable URL.

---

## Test requirements

| Scenario | Expected result |
|---|---|
| `GET /receipts/:txHash` for a valid confirmed donation | Returns signed receipt with `status: "confirmed"` |
| `GET /receipts/:txHash` for a refunded donation | Returns signed receipt with `status: "refunded"` and `refundedAt` |
| `GET /receipts/:txHash` for an unknown txHash | `404` |
| `POST /receipts/verify` with valid receipt and signature | `{ valid: true, signatureValid: true, onChainConfirmed: true }` |
| `POST /receipts/verify` with tampered `amount` | `{ valid: false, signatureValid: false }` |
| `POST /receipts/verify` after key rotation | Old receipt verifies against archived key in well-known list |
| Receipt page loaded with txHash of refunded donation | "Refunded" banner shown; receipt still displays |
| Verify page loaded without login | Renders and calls verify endpoint successfully |

---

## Acceptance criteria

Anyone holding a receipt link can independently confirm that the donation happened on-chain, as stated, without logging in and without trusting the Nevo frontend.

---

## Notes

- The `RECEIPT_SIGNING_KEY` environment variable must be added to `.env.example` with a placeholder value and a comment explaining how to generate a key (`openssl genpkey -algorithm Ed25519`).
- The well-known endpoint must respond with `Cache-Control: max-age=3600` to allow CDN caching.
- Do not add PDF generation libraries in this issue — `window.print()` with print CSS is sufficient. A dedicated PDF export is a future enhancement.
