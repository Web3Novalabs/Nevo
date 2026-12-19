# Issue #1843 — Student application data is stored on-chain in plaintext: move to encrypted off-chain storage with an on-chain hash

**Layer:** Cross-layer — contract (`nevo_contract`), backend (`nevo_server`), frontend (`nevo_frontend`)  
**GitHub:** https://github.com/Web3Novalabs/Nevo/issues/1843  
**Code reference:** `lib.rs:1216`, `apply_to_pool` (main @ 832d01b)

---

## Problem

`apply_to_pool` stores `application_data: String` in two persistent ledger entries. The `get_application` and `get_application_by_index` getters return the full string to any caller — the ledger is public and permanent. The `app_sub` event carries a `public = false` flag that implies private applications are possible, but no private path exists. In practice, student applications contain names, school details, financial need statements, and sometimes document references. This data must not be on-chain.

---

## Required changes

### 1. Contract — replace `application_data` with a hash

Replace the `application_data: String` parameter in `apply_to_pool` with two new parameters:

- `application_hash: BytesN<32>` — the SHA-256 of the encrypted off-chain payload.
- `public_summary: Option<String>` — a short, non-sensitive description with a bounded length (max 140 characters, enforced by the contract with an `InvalidInput` error on overflow).

```rust
pub fn apply_to_pool(
    env: Env,
    pool_id: u32,
    student: Address,
    application_hash: BytesN<32>,
    public_summary: Option<String>,
) -> Result<u32, ContractError> { ... }
```

Update `get_application` and `get_application_by_index` to return the hash and summary instead of the raw string.

#### Storage migration

Existing pools that have `application_data` entries in persistent storage cannot be migrated automatically (the plaintext is already on-chain and permanent). Add a comment in the migration note and in the contract source explaining this, and ensure the new storage layout does not conflict with the old key scheme. The deployer for new pools uses the new layout from day one.

### 2. Server — encrypted payload storage endpoint

#### `POST /pools/:id/applications/payload`

- **Auth:** authenticated student wallet only.
- **Body:** `{ encryptedPayload: string (base64), hash: string (hex) }` — the client submits the payload it encrypted and the hash it will submit on-chain.
- The server verifies that `SHA-256(base64_decode(encryptedPayload)) === hex_decode(hash)`. Return `400` if they do not match.
- Store `encrypted_payload` as `bytea` in Postgres (or in object storage with a Postgres reference row).
- Return `{ hash }` for the client to pass to `apply_to_pool`.

#### `GET /pools/:id/applications/:studentWallet/payload`

- **Auth:** the student who submitted, the school linked to the pool, or an admin.
- Returns the raw encrypted payload. The caller is responsible for decryption.
- Return `403` for any other caller. Return `404` if no payload exists.

#### Hash verification during indexing

When the `app_sub` event is indexed, retrieve the stored payload for `(pool_id, student_wallet)` and verify that `SHA-256(payload) === application_hash` from the event. If they do not match, set a `hash_mismatch = true` flag on the application row and emit a warning log. Do not reject the event — the on-chain record is authoritative; the mismatch is a data-integrity signal for operators.

### 3. Encryption — client-side envelope encryption

Encryption happens in the browser before the payload leaves the student's device. The design is:

1. Each school registers a public X25519 key alongside its on-chain address (stored in the server's `schools` table as `encryption_pubkey`).
2. The frontend fetches the school's public key when the student opens the application form.
3. The frontend generates an ephemeral X25519 keypair, performs ECDH with the school's public key to derive a shared secret, and encrypts the payload with AES-256-GCM.
4. The encrypted payload is `{ ephemeralPubkey, iv, ciphertext }` serialised to JSON and base64-encoded before upload.
5. The school decrypts by performing ECDH with its private key and the ephemeral public key to recover the shared secret.

Document this scheme in a short design note at `docs/application-encryption.md`, linked from this doc and from the relevant code.

If a school has not yet registered an encryption key, the frontend must block submission and show an error — do not fall back to plaintext upload.

### 4. Retention and deletion policy

Add a retention policy for off-chain payloads:

- **Rejected applications:** payload is eligible for deletion 90 days after rejection. A scheduled job (or manual admin endpoint) purges eligible rows.
- **Revoked applications:** same 90-day window from revocation.
- **Approved applications:** payload is retained until the pool closes and all milestones are settled, then eligible for deletion after 1 year.

Link the policy page from `/privacy` on the frontend. A `// TODO:` stub at the route is sufficient for this issue; the full privacy page is out of scope.

---

## Acceptance criteria

| Condition | Expected result |
|---|---|
| `apply_to_pool` called with `application_data` string | Compile error — parameter no longer exists |
| `apply_to_pool` called with hash exceeding 32 bytes | `InvalidInput` contract error |
| `public_summary` longer than 140 characters | `InvalidInput` contract error |
| `POST /pools/:id/applications/payload` with mismatched hash | `400` response |
| `GET /pools/:id/applications/:wallet/payload` by unrelated wallet | `403` response |
| `app_sub` event indexed with matching hash | `hash_mismatch = false` |
| `app_sub` event indexed with mismatched hash | `hash_mismatch = true`, warning logged, row still written |
| School without encryption key | Frontend blocks submission with an error message |
| e2e: student applies → school decrypts → approve | Succeeds; no plaintext on chain |
| `cargo test --lib` | All contract tests pass |
| `npm run build` (frontend and server) | No errors |

---

## Notes

- The old `application_data` key in persistent storage must be preserved as a known-but-unused key name to avoid collisions if old pool data is ever read. Add a code comment marking it deprecated.
- The server encryption-key registration endpoint for schools is out of scope for this issue. Use a migration script or seed data to populate `encryption_pubkey` for existing schools in development.
- Do not introduce a KMS dependency in this issue. Server-held envelope keys under KMS is a valid future upgrade; note it in `docs/application-encryption.md` as a recommended production hardening step.
