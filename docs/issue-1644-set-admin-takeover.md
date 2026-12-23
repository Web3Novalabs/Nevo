# Issue #1644 — `set_admin` lets any address take over the platform admin role

**Layer:** Contract (`nevo_contract`)  
**GitHub:** https://github.com/Web3Novalabs/Nevo/issues/1644  
**Severity:** Critical — full privilege escalation with no on-chain defense  
**Code reference:** `lib.rs:532` (main @ 46d95fa)

---

## Problem

`set_admin` only requires authorization from the **incoming** admin, not the
current one:

```rust
// lib.rs:532-540
pub fn set_admin(env: Env, admin: Address) {
    admin.require_auth();                                          // ← new admin signs
    let admin_key = Symbol::new(&env, ADMIN_KEY);
    env.storage().instance().set(&admin_key, &admin);             // ← overwrites whoever held admin
    extend_instance_ttl(&env);
    env.events().publish((ADMIN_SET,), admin.clone());
}
```

Any account can call `set_admin(self)`, sign for themselves, and immediately
hold the admin role. Because the existing admin's authorization is never
checked, a successful call grants the caller the ability to:

- Register or deregister schools (`register_school`)
- Set the protocol creation fee (`set_creation_fee`)
- Claim protocol fees (`claim_protocol_fees`)
- Trigger emergency withdrawals on any pool (`request_emergency_withdrawal`)

There is also a **front-running risk on first deploy**: nothing sets an admin
during contract initialization, so the first caller of `set_admin` after
deployment unconditionally claims ownership.

---

## Root cause

No guard reads `env.storage().instance().get(&admin_key)` before the write.
The function name implies a privileged operation but it has never enforced
one.

---

## Required changes

### 1. One-shot initializer

Add a `initialize(admin: Address)` (or use a `__constructor`) that:

- Writes the admin key exactly once.
- Panics with a new `AlreadyInitialized` error on any subsequent call.

### 2. Guard `set_admin` with current-admin auth

```rust
pub fn set_admin(env: Env, new_admin: Address) {
    // Require the *current* admin to authorize the transfer
    let admin_key = Symbol::new(&env, ADMIN_KEY);
    let current_admin: Address = env
        .storage()
        .instance()
        .get(&admin_key)
        .unwrap_or_else(|| panic_with_error!(&env, ContractError::NotInitialized));
    current_admin.require_auth();

    env.storage().instance().set(&admin_key, &new_admin);
    extend_instance_ttl(&env);
    env.events().publish((ADMIN_SET,), (current_admin, new_admin));
}
```

### 3. (Recommended) Two-step transfer

To prevent accidental transfers to unreachable addresses, consider a
`propose_admin` / `accept_admin` pair:

| Function | Auth required | Storage written |
|---|---|---|
| `propose_admin(new_admin)` | Current admin | `PENDING_ADMIN_KEY` |
| `accept_admin()` | Pending admin | Promotes `PENDING_ADMIN_KEY` → `ADMIN_KEY`, clears pending |

### 4. Event payload

The existing event emits only the new admin address. After the fix it should
carry both old and new:

```rust
env.events().publish((ADMIN_SET,), (old_admin, new_admin));
```

---

## Acceptance criteria

| Scenario | Expected result |
|---|---|
| Non-admin calls `set_admin` | Fails with `UnauthorizedAdmin` |
| Admin calls `set_admin` with a valid new address | Succeeds; event carries old + new admin |
| `initialize` called a second time | Fails with `AlreadyInitialized` |
| Caller tries to take ownership before `initialize` runs | No path to claim admin |
| (If two-step) `accept_admin` called by wrong address | Fails with `UnauthorizedAdmin` |

---

## Affected tests and fixtures

Any test or deploy script that calls `set_admin` directly to bootstrap a
fixture admin must be updated to either:

- Call the new `initialize` function instead, **or**
- Call `set_admin` through the current admin's authorizing keypair once
  initialization has run.

Search for `set_admin` across all `test_*.rs` files and the deploy docs
before closing this issue.
