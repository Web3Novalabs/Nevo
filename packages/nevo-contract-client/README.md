# @nevo/contract-client

Generated TypeScript bindings for the Nevo Soroban contract (`nevo_contract`).
Do not edit `src/index.ts` by hand.

## Regenerating

Requires `stellar-cli` >= 25.2.0 and the `wasm32v1-none` Rust target.

    npm run generate:contract-bindings   # from the repo root

CI runs `npm run check:contract-bindings`, which regenerates and fails if `src/index.ts` changed.
