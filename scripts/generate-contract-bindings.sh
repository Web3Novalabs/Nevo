#!/usr/bin/env bash
# Regenerates packages/nevo-contract-client from nevo_contract. Requires stellar-cli >= 25.2.0.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
OUT="$ROOT/packages/nevo-contract-client"
WASM="$ROOT/nevo_contract/target/wasm32v1-none/release/hello_world.wasm"

(cd "$ROOT/nevo_contract" && stellar contract build)

# Keep hand-written package files; only the generated sources are overwritten.
TMP="$(mktemp -d)"
GEN="$TMP/nevo-contract-client"
stellar contract bindings typescript --wasm "$WASM" --output-dir "$GEN" --overwrite
mkdir -p "$OUT/src"
cp "$GEN/src/index.ts" "$OUT/src/index.ts"
rm -rf "$TMP"
