#!/usr/bin/env bash
# Issue #1813: contract code must fail with typed `ContractError` values, never
# `panic!("...")` or `.expect("...")`, so off-chain callers can match on codes.
# Only the non-test part of src/lib.rs is checked: everything before the first
# `mod test...` / `// mod test...` / `#[cfg(test)]` line. Comment lines are ignored.
set -euo pipefail

LIB="${1:-contracts/hello-world/src/lib.rs}"

hits=$(awk '
  /^(\/\/ )?mod test/ || /^#\[cfg\(test\)\]/ { exit }
  /^[[:space:]]*\/\// { next }
  /panic!\("/ || /\.expect\("/ { printf "%s:%d: %s\n", FILENAME, FNR, $0 }
' "$LIB")

if [ -n "$hits" ]; then
  echo "String panics found in non-test contract code (use ContractError):"
  echo "$hits"
  exit 1
fi
echo "OK: no panic!(\" or .expect(\" in non-test contract code"
