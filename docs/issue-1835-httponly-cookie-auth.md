# Issue #1835 — Move JWTs out of localStorage: httpOnly cookie sessions with refresh rotation

**Layer:** Backend (`nevo_server`) + Frontend (`nevo_frontend`)  
**GitHub:** https://github.com/Web3Novalabs/Nevo/issues/1835  
**Code reference:** `nevo_frontend/lib/auth-storage.ts` L88–L119, `nevo_frontend/components/ProtectedRoute.tsx`, `nevo_frontend/lib/api-client.ts`, `nevo_server/src/auth/` (main @ 832d01b)

---

## Problem

`nevo_frontend/lib/auth-storage.ts` stores the access token in `localStorage` (L88–L119). Any XSS vector — including malicious content in user-supplied pool descriptions or comments — can read the token from JS and exfiltrate it. The server issues a single JWT with a 15-minute lifetime and no refresh mechanism, forcing users to re-sign with their wallet frequently (the re-auth modal in `ProtectedRoute`). Logout calls `tokenVersion` invalidation, which revokes every session for that user simultaneously with no per-device granularity.

---

## Required changes

Per the one-layer rule the backend and frontend changes are described separately. The backend must land first; the frontend adapts once the new cookie endpoints are deployed.

### Backend (`nevo_server/`)

#### 1. Session table

Add a `sessions` table (migration required) with columns:

| Column | Type | Notes |
|---|---|---|
| `id` | uuid PK | |
| `user_id` | FK → users | |
| `token_hash` | text | SHA-256 of the refresh token |
| `family_id` | uuid | Groups rotation lineage for reuse detection |
| `created_at` | timestamptz | |
| `expires_at` | timestamptz | Configurable, default 30 days |
| `revoked_at` | timestamptz nullable | Set on logout or reuse detection |
| `user_agent` | text nullable | For the "devices" display |

#### 2. Access + refresh token issuance

On successful wallet authentication:

- Issue a short-lived access JWT (5–15 minutes, configurable) set as an `httpOnly; Secure; SameSite=Lax` cookie named `access_token`.
- Generate a cryptographically random refresh token, hash it with SHA-256, and store the hash in the `sessions` table with a new `family_id`.
- Set the refresh token as a second `httpOnly; Secure; SameSite=Lax` cookie named `refresh_token` with `Path=/auth/refresh`.

#### 3. Token refresh endpoint

`POST /auth/refresh`:

- Reads the `refresh_token` cookie.
- Looks up the hash in `sessions`; rejects if not found, expired, or revoked.
- **Reuse detection:** if the presented token's hash matches a row that is already revoked, revoke all sessions in the same `family_id` immediately (the entire device family is compromised), then return `401`.
- On valid refresh: issue a new access JWT cookie, generate and store a new refresh token (rotating it), and revoke the old refresh token row. The new row inherits the same `family_id`.

#### 4. Logout endpoints

- `POST /auth/logout` — revokes the current session only (sets `revoked_at` on the matching `sessions` row) and clears both cookies.
- `POST /auth/logout-all` — revokes all non-expired sessions for the user and clears cookies.

#### 5. CSRF protection

For all state-changing routes (anything other than `GET` and `HEAD`):

- Accept requests only from origins listed in the configured `CORS_ORIGINS` env var (strict `Origin` header check).
- Alternatively, implement the double-submit cookie pattern: set a non-`httpOnly` `csrf_token` cookie on login; require the same value in an `X-CSRF-Token` request header.
- Document the chosen approach in a comment in the guard.

#### 6. CORS configuration

Configure `CorsModule` (or the NestJS `cors` option) to:

- Allow credentials (`credentials: true`).
- Restrict `origin` to the configured `CORS_ORIGINS` list; reject all others.
- Do not use a wildcard origin when credentials are enabled.

#### 7. `JwtStrategy` update

- Read the access JWT from the `access_token` cookie first; fall back to the `Authorization: Bearer` header to preserve compatibility with API clients that cannot use cookies.
- Remove the `tokenVersion` check from `JwtStrategy` (per-session revocation via the `sessions` table replaces it).

#### 8. Tests

- Rotation: valid refresh issues new tokens and revokes the old refresh row.
- Reuse detection: presenting a revoked refresh token revokes the full session family and returns `401`.
- CSRF rejection: state-changing request from a disallowed origin is blocked.
- Cross-tab / logout-all: all sessions revoked, subsequent refresh attempts rejected.
- `JwtStrategy` cookie read and Bearer fallback.

---

### Frontend (`nevo_frontend/`)

#### 9. Remove token from storage

- Delete the `localStorage` read/write calls for `access_token` in `lib/auth-storage.ts` (L88–L119).
- Remove any in-memory token variable used to attach `Authorization` headers manually.

#### 10. API client update

- Set `credentials: 'include'` on all requests in `lib/api-client.ts` so cookies are sent automatically.
- Remove manual `Authorization: Bearer` header injection (the cookie handles it).
- On a `401` response, attempt a silent refresh via `POST /auth/refresh` (with `credentials: 'include'`), then retry the original request exactly once. If the refresh also returns `401`, redirect to the login page.

#### 11. Simplify `ProtectedRoute`

- Remove the re-auth modal that fires when the token is near expiry — the silent refresh in the API client handles this transparently.
- `ProtectedRoute` only needs to check whether the user is authenticated (presence of a valid session, not token expiry time). Remove any expiry-countdown logic.

---

## Acceptance criteria

| Scenario | Expected result |
|---|---|
| User logs in | `access_token` and `refresh_token` cookies set; nothing stored in `localStorage` or JS-accessible storage |
| `document.cookie` read from JS | Neither auth token is visible |
| Access token expires mid-session | API client silently refreshes and retries; user sees no interruption |
| Refresh token reused (stolen token replayed) | Entire session family revoked; both old and new holder get `401` |
| `POST /auth/logout` | Current session revoked; cookies cleared; other devices unaffected |
| `POST /auth/logout-all` | All sessions revoked; all devices signed out on next request |
| Request from disallowed origin | Blocked by CORS/CSRF check; `403` returned |
| API client (non-browser) using Bearer header | Still authenticated via `JwtStrategy` Bearer fallback |
| User stays signed in across days | Refresh rotation keeps the session alive without wallet re-signing |

**Overall acceptance:** no auth token is readable from JS, and users stay signed in across days without re-signing with their wallet.

---

## Notes

- Line references are against main @ 832d01b.
- `tokenVersion` in the users table becomes unused once per-session revocation is in place; it may be removed in a follow-up cleanup PR, not here.
- The frontend's `credentials: 'include'` setting interacts with the SSE hook from #1836 — that hook should also pass credentials when connecting to the event stream.
- The `SameSite=Lax` attribute provides partial CSRF protection for top-level navigations; the explicit CSRF guard (task 5) covers the remaining XHR/fetch cases.
