#!/usr/bin/env bash
#
# Build, optimize, deploy and initialize the Nevo contract on Stellar testnet.
#
# Usage: ./scripts/deploy-testnet.sh [identity]
#
#   identity  Stellar CLI identity that signs and becomes the contract admin.
#             Defaults to "nevo-testnet-deployer", which is created and funded
#             with Friendbot if it does not exist.
#
# Progress goes to stderr; only the resulting env lines go to stdout.

set -euo pipefail

readonly NETWORK="testnet"
readonly DEFAULT_IDENTITY="nevo-testnet-deployer"
readonly WASM_TARGET="wasm32v1-none"
readonly WASM_NAME="hello_world"

log() { printf '==> %s\n' "$*" >&2; }
die() {
  printf 'error: %s\n' "$*" >&2
  exit 1
}

if [[ "${1:-}" == "-h" || "${1:-}" == "--help" ]]; then
  echo "Usage: $0 [identity]   (default: $DEFAULT_IDENTITY)"
  exit 0
fi
[[ $# -le 1 ]] || die "expected at most one argument; see --help"

IDENTITY="${1:-$DEFAULT_IDENTITY}"

command -v stellar >/dev/null 2>&1 ||
  die "the Stellar CLI is not installed: https://developers.stellar.org/docs/tools/cli/install-cli"
command -v cargo >/dev/null 2>&1 || die "cargo is not installed: https://rustup.rs"

# Paths below are relative to nevo_contract/, wherever the script is run from.
cd "$(dirname "${BASH_SOURCE[0]}")/.."

is_contract_id() { [[ "$1" =~ ^C[A-Z2-7]{55}$ ]]; }

invoke() {
  stellar contract invoke \
    --id "$CONTRACT_ID" \
    --source-account "$IDENTITY" \
    --network "$NETWORK" \
    -- "$@" >&2
}

# ── Identity ─────────────────────────────────────────────────────────────────

if ! ADMIN_ADDRESS="$(stellar keys address "$IDENTITY" 2>/dev/null)"; then
  # Only the default identity is created, so a typo does not become a new admin.
  [[ "$IDENTITY" == "$DEFAULT_IDENTITY" ]] ||
    die "no Stellar CLI identity named '$IDENTITY'; list them with: stellar keys ls"
  log "Creating and funding identity '$IDENTITY'"
  stellar keys generate "$IDENTITY" --network "$NETWORK" --fund >&2
  ADMIN_ADDRESS="$(stellar keys address "$IDENTITY")"
fi
log "Deployer and admin: $ADMIN_ADDRESS ($IDENTITY)"

# ── Build and optimize ───────────────────────────────────────────────────────

WASM="${CARGO_TARGET_DIR:-target}/$WASM_TARGET/release/$WASM_NAME.wasm"

BUILD_HELP="$(stellar contract build --help 2>&1 || true)"
if [[ "$BUILD_HELP" == *"--optimize"* ]]; then
  log "Building and optimizing the contract"
  stellar contract build --optimize >&2
else
  # Older CLI releases optimize in a separate step that writes a second file.
  log "Building the contract"
  stellar contract build >&2
  log "Optimizing the contract"
  stellar contract optimize --wasm "$WASM" >&2
  WASM="${WASM%.wasm}.optimized.wasm"
fi
[[ -f "$WASM" ]] || die "build finished but $WASM was not found"

# ── Deploy ───────────────────────────────────────────────────────────────────

log "Deploying to $NETWORK"
CONTRACT_ID="$(stellar contract deploy \
  --wasm "$WASM" \
  --source-account "$IDENTITY" \
  --network "$NETWORK")"
is_contract_id "$CONTRACT_ID" || die "unexpected deploy output: $CONTRACT_ID"
log "Contract deployed: $CONTRACT_ID"

# ── Initialize ───────────────────────────────────────────────────────────────

log "Setting the admin"
invoke set_admin --admin "$ADMIN_ADDRESS"

XLM_SAC="$(stellar contract id asset --asset native --network "$NETWORK")"
is_contract_id "$XLM_SAC" || die "unexpected native asset contract ID: $XLM_SAC"

log "Setting the crowdfunding token to the native XLM contract: $XLM_SAC"
invoke set_crowdfunding_token --admin "$ADMIN_ADDRESS" --token "$XLM_SAC"

# ── Env lines ────────────────────────────────────────────────────────────────

log "Done. Copy these lines into the env files:"
cat <<ENV
# nevo_server/.env
CONTRACT_ID=$CONTRACT_ID
TOKEN_ADDRESS=$XLM_SAC

# nevo_frontend/.env.local
NEXT_PUBLIC_CONTRACT_ID=$CONTRACT_ID
ENV
