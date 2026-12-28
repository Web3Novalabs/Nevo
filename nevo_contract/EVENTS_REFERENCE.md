# Nevo Contract Events Reference Guide

## Quick Reference

This document provides a quick reference for all events emitted by the Nevo smart contract.

---

## Event Topics

| Event Name | Symbol | Description |
|------------|--------|-------------|
| Pool Created | `pool_crtd` | Emitted when a new pool is created |
| Donation Made | `contrib` | Emitted by every donation path (`donate`, `donate_with_token`) |
| Pool Closed | `pool_cls` | Emitted when a pool is closed |
| Application Submitted | `app_sub` | Emitted when a student applies to a pool |
| Pool Token Set | `pool_tok` | Emitted when a pool's accepted token is configured via `set_pool_token` |
| Pool Saved | `pool_saved` | Emitted when pool metadata/multi-sig config is updated via `save_pool` |
| Pool School Linked | `schl_lnkd` | Emitted when a school is linked to a pool via `create_pool_for_school` |
| Funds Withdrawn | `funds_wdwn` | Emitted when unallocated surplus funds are withdrawn via `withdraw_unallocated_funds` |
| Donation Refunded | `don_refnd` | Emitted when a donor is refunded in full after a pool's refund window opens |

---

## Event Details

### 1. POOL_CREATED

**Emitted by**: `create_pool()`, `create_pool_for_school()`

**Topics**:
- `[0]`: Event symbol (`pool_crtd`)
- `[1]`: Pool ID (u32)

**Data**:
```rust
(
    creator: Address,      // Address of pool creator
    goal: u128,           // Funding goal
    title: String,        // Pool title
    description: String   // Pool description
)
```

**Example Usage**:
```rust
// Listen for pool creation
let events = env.events().all();
for event in events {
    if event.topics[0] == symbol_short!("pool_crtd") {
        let pool_id = event.topics[1];
        // Process pool creation...
    }
}
```

---

### 2. CONTRIBUTION (donation made)

**Emitted by**: `donate()`, `donate_with_token()` (issue #1669)

**Topics**:
- `[0]`: Event symbol (`contrib`)
- `[1]`: Pool ID (u32)

**Data**:
```rust
(
    donor: Address,          // Address of donor
    amount: i128,            // Donation amount in base units
    new_collected: i128,     // Pool total after this donation
    token: Option<Address>,  // Some(token) for donate_with_token, None for donate
)
```

Both donation paths publish this exact shape. `donate` is accounting-only and
therefore carries `None`; `donate_with_token` carries the token contract address
used for the transfer. Consumers should read the token from `data[3]` instead of
inferring it from the transaction envelope.

**Example Usage**:
```rust
// Track every donation to a specific pool
let pool_id = 1;
for event in env.events().all() {
    if event.topics[0] == symbol_short!("contrib")
       && event.topics[1] == pool_id {
        let (donor, amount, collected, token): (Address, i128, i128, Option<Address>) =
            event.data;
        // Process donation...
    }
}
```

---

### 4. POOL_CLOSED

**Emitted by**: `close_pool()`

**Topics**:
- `[0]`: Event symbol (`pool_cls`)
- `[1]`: Pool ID (u32)

**Data**:
```rust
(
    sponsor: Address,     // Pool creator/sponsor
    collected: u128       // Final amount collected
)
```

**Example Usage**:
```rust
// Monitor pool closures
for event in env.events().all() {
    if event.topics[0] == symbol_short!("pool_cls") {
        let pool_id = event.topics[1];
        // Process pool closure...
    }
}
```

---

### 5. APPLICATION_SUBMITTED

**Emitted by**: `apply_to_pool()`

**Topics**:
- `[0]`: Event symbol (`app_sub`)
- `[1]`: Pool ID (u32)

**Data**:
```rust
(
    student: Address,      // Student applicant address
    app_count: u32,       // Application number
    privacy_flag: bool    // false = public application
)
```

**Privacy**: Public (privacy_flag = false)

**Example Usage**:
```rust
// Track applications to a pool
let pool_id = 1;
for event in env.events().all() {
    if event.topics[0] == symbol_short!("app_sub") 
       && event.topics[1] == pool_id {
        // Process application...
    }
}
```

---

### 6. POOL_TOKEN_SET

**Emitted by**: `set_pool_token()`

**Symbol constant**: `POOL_TOKEN_SET` (`pool_tok`)

**Topics**:
- `[0]`: Event symbol (`pool_tok`)
- `[1]`: Pool ID (u32)

**Data**:
```rust
(
    sponsor: Address,       // Pool sponsor/creator
    token_address: Address  // Token contract address configured for the pool
)
```

**Example**:
```rust
// Detect when a pool's accepted token is configured or changed
for event in env.events().all() {
    if event.topics[0] == symbol_short!("pool_tok") {
        let pool_id: u32 = event.topics[1];
        let (sponsor, token): (Address, Address) = event.data;
    }
}
```

---

### 7. POOL_SAVED

**Emitted by**: `save_pool()`

**Symbol constant**: `POOL_SAVED` (`pool_saved`)

**Topics**:
- `[0]`: Event symbol (`pool_saved`)
### 6. DONATION_REFUND

**Emitted by**: `refund_donation()`

**Topics**:
- `[0]`: Event symbol (`don_refnd`)
- `[1]`: Pool ID (u32)

**Data**:
```rust
(
    sponsor: Address,            // Pool sponsor/creator
    description: String,         // Updated description
    url: String,                 // Updated URL
    image_hash: String,          // Updated image hash
    required_signatures: u32,    // Updated multi-sig threshold
    signer_count: usize,         // Number of signers configured
)
```

**Example**:
```rust
// Track pool metadata updates
for event in env.events().all() {
    if event.topics[0] == symbol_short!("pool_saved") {
        let pool_id: u32 = event.topics[1];
        let (sponsor, description, url, image_hash, req_sigs, signer_count) = event.data;
    }
}
```

---

### 8. POOL_SCHOOL_LINKED

**Emitted by**: `create_pool_for_school()`

**Symbol constant**: `POOL_SCHOOL_LINKED` (`schl_lnkd`)

**Topics**:
- `[0]`: Event symbol (`schl_lnkd`)
- `[1]`: Pool ID (u32)

**Data**:
```rust
(
    school: Address  // School address linked to this pool
)
```

**Note**: `create_pool_for_school` emits **two** events in sequence:
  1. `pool_crtd` from the internal `create_pool` call
  2. `schl_lnkd` after the school is linked

**Example**:
```rust
// Detect school-pool associations
for event in env.events().all() {
    if event.topics[0] == symbol_short!("schl_lnkd") {
        let pool_id: u32 = event.topics[1];
        let (school,): (Address,) = event.data;
    }
}
```

---

### 9. FUNDS_WITHDRAWN

**Emitted by**: `withdraw_unallocated_funds()`

**Symbol constant**: `FUNDS_WITHDRAWN` (`funds_wdwn`)

**Topics**:
- `[0]`: Event symbol (`funds_wdwn`)
- `[1]`: Pool ID (u32)

**Data**:
```rust
(
    sponsor: Address,          // Pool sponsor who received the surplus
    surplus_amount: i128,      // Amount transferred to the sponsor
    remaining_collected: i128  // Pool's collected balance after the withdrawal
)
```

**Example**:
```rust
// Monitor surplus withdrawals
for event in env.events().all() {
    if event.topics[0] == symbol_short!("funds_wdwn") {
        let pool_id: u32 = event.topics[1];
        let (sponsor, surplus, remaining): (Address, i128, i128) = event.data;
    donor: Address,        // Donor who was refunded
    amount: i128,          // Amount refunded (the donor's whole contribution)
    donor_count: u32       // Current donor count after this refund (issue #1809)
)
```

`donor_count` is the same value `get_donor_count(pool_id)` returns immediately
after the refund: the number of donors that still have funds in the pool. It is
never an unsigned underflow, because a refund only succeeds for a donor who is
counted. Use `get_lifetime_donor_count(pool_id)` for the number of distinct
donors who ever contributed.

Earlier versions emitted only `(donor, amount)`. Consumers that read the first
two fields positionally keep working; the third field is additive.

**Privacy**: Public (donor address visible)

**Example Usage**:
```rust
for event in env.events().all() {
    if event.topics[0] == symbol_short!("don_refnd") {
        let (donor, amount, donor_count): (Address, i128, u32) = event.data;
        // Process refund...
    }
}
```

---

## Event Filtering Examples

### Filter by Event Type
```rust
fn get_pool_creation_events(env: &Env) -> Vec<Event> {
    env.events().all()
        .into_iter()
        .filter(|e| e.topics[0] == symbol_short!("pool_crtd"))
        .collect()
}
```

### Filter by Pool ID
```rust
fn get_pool_events(env: &Env, pool_id: u32) -> Vec<Event> {
    env.events().all()
        .into_iter()
        .filter(|e| e.topics.len() > 1 && e.topics[1] == pool_id)
        .collect()
}
```

### Filter Donations That Used a Token
```rust
fn get_token_contributions(env: &Env) -> Vec<Event> {
    env.events().all()
        .into_iter()
        .filter(|e| {
            e.topics[0] == symbol_short!("contrib")
            // data[3] is Some(token) for donate_with_token, None for donate
        })
        .collect()
}
```

---

## Donation Payload Fields

| Operation | `data[3]` token | Visibility |
|-----------|-----------------|------------|
| `donate()` | `None` | Public (donor visible) |
| `donate_with_token()` | `Some(token_address)` | Public (donor visible) |
| `apply_to_pool()` | N/A (`app_sub` event) | Public (student visible, `privacy_flag = false`) |

**Note**: Donations no longer encode privacy as a boolean. Both paths use the
same `contrib` topic and payload; the token field tells consumers which asset
backed the donation.

---

## Event Ordering

Events are emitted in the order operations occur:

1. **Pool Creation** → `POOL_CREATED`
2. **Donations** → `CONTRIBUTION` (both `donate` and `donate_with_token`)
3. **Applications** → `APPLICATION_SUBMITTED`
4. **Sponsorship** → `SPONSOR_PROPOSED`, `SPONSOR_ACCEPTED`, or `SPONSOR_CANCELLED`
5. **Pool Closure** → `POOL_CLOSED`

Multiple events of the same type maintain chronological order.

---

## Best Practices

### For Frontend Developers

1. **Subscribe to Events**: Use event listeners to update UI in real-time
2. **Cache Events**: Store events locally to reduce RPC calls
3. **Filter Efficiently**: Use topic filtering at the RPC level when possible
4. **Handle Privacy**: Respect privacy flags in UI display

### For Indexers

1. **Index by Pool ID**: Create indexes on `topics[1]` for fast pool queries
2. **Track Privacy**: Maintain separate indexes for public/private contributions
3. **Aggregate Data**: Calculate totals from events for analytics
4. **Monitor Order**: Ensure events are processed in chronological order

### For Smart Contract Developers

1. **Emit After State Changes**: Always emit events after state is updated
2. **Include Relevant Data**: Provide all data needed to reconstruct state
3. **Use Consistent Structure**: Maintain consistent topic/data structure
4. **Document Changes**: Update this reference when adding new events

---

## Testing Events

### Basic Event Test Pattern
```rust
#[test]
fn test_event_emission() {
    let env = Env::default();
    let contract_id = env.register(Contract, ());
    let client = ContractClient::new(&env, &contract_id);
    
    let before = env.events().all().len();
    
    // Perform operation
    client.create_pool(...);
    
    let after = env.events().all().len();
    assert_eq!(after, before + 1, "Should emit one event");
    
    let event = env.events().all().last().unwrap();
    assert_eq!(event.topics[0], symbol_short!("pool_crtd"));
}
```

---

## Troubleshooting

### Event Not Emitted
- Check if operation completed successfully
- Verify event emission code is after state changes
- Ensure no panic occurred before emission

### Wrong Event Data
- Verify data tuple matches expected structure
- Check data types match event definition
- Ensure variables are in correct order

### Missing Events in Tests
- Use `env.events().all()` to get all events
- Check event count before and after operation
- Verify test environment is properly initialized

---

## Version History

| Version | Date | Changes |
|---------|------|---------|
| 1.0.0 | May 29, 2026 | Initial event system implementation |
| 1.1.0 | — | Issue #1670: added `pool_tok`, `pool_saved`, `schl_lnkd`, `funds_wdwn` events for previously un-instrumented state-changing operations |
| 1.1.0 | — | Documented `don_refnd`; it now carries the updated donor count as a third field (issue #1809). |
| 1.2.0 | — | Issue #1669: unified `donation` and `contrib` into one `contrib` event with an `Option<Address>` token field. |

---

## Related Documentation

- [Event Emission Tests](./EVENT_EMISSION_TESTS.md) - Comprehensive test documentation
- [Contract README](./README.md) - Main contract documentation
- [Soroban Events Guide](https://soroban.stellar.org/docs/learn/events) - Official Soroban documentation

---

## Support

For questions or issues related to events:
1. Check test files in `src/test.rs`
2. Review event emission code in `src/lib.rs`
3. Consult Soroban SDK documentation
4. Open an issue in the project repository
