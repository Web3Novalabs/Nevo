#!/usr/bin/env bash
# Fail if a `src/test*.rs` file of the hello-world contract is not declared as a
# module in `src/lib.rs`.
#
# An undeclared test file is never compiled, so its tests silently never run
# (issue #1815). Every test file must be declared as
#
#     #[cfg(test)]
#     mod test_something;
#
# `scripts/pending_test_modules.txt` is a shrink-only baseline of files that are
# known to be undeclared and still waiting to be ported. They are tolerated, but
# the script also fails when a baseline entry is stale (the file is now declared
# or no longer exists), so the list cannot outlive the work.
#
# Usage: nevo_contract/scripts/check_test_modules.sh [src-dir]
set -euo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
src="${1:-$here/../contracts/hello-world/src}"
lib="$src/lib.rs"
pending_file="$here/pending_test_modules.txt"

if [ ! -f "$lib" ]; then
  echo "error: $lib not found" >&2
  exit 2
fi

is_declared() {
  # `mod <name>;` immediately preceded by `#[cfg(test)]`.
  awk -v mod="$1" '
    /^[[:space:]]*#\[cfg\(test\)\][[:space:]]*$/ { cfg = 1; next }
    $0 ~ "^[[:space:]]*(pub(\\([a-z]+\\))? +)?mod +" mod "[[:space:]]*;" { if (cfg) found = 1 }
    { cfg = 0 }
    END { exit !found }
  ' "$lib"
}

is_pending() {
  [ -f "$pending_file" ] && grep -Fxq "$1" "$pending_file"
}

status=0
checked=0
tolerated=0
shopt -s nullglob
for file in "$src"/test*.rs; do
  name="$(basename "$file" .rs)"
  checked=$((checked + 1))

  if is_declared "$name"; then
    if is_pending "$name"; then
      echo "error: $name is declared in lib.rs; remove it from scripts/pending_test_modules.txt" >&2
      status=1
    fi
  elif is_pending "$name"; then
    tolerated=$((tolerated + 1))
  else
    echo "error: src/$name.rs is not declared in lib.rs as '#[cfg(test)] mod $name;'" >&2
    status=1
  fi
done

if [ -f "$pending_file" ]; then
  while IFS= read -r name; do
    case "$name" in ''|'#'*) continue ;; esac
    if [ ! -f "$src/$name.rs" ]; then
      echo "error: scripts/pending_test_modules.txt lists $name, but src/$name.rs does not exist" >&2
      status=1
    fi
  done < "$pending_file"
fi

if [ "$status" -ne 0 ]; then
  echo >&2
  echo "Declare each file above in the test-modules block at the end of lib.rs," >&2
  echo "or delete it if it is obsolete." >&2
  exit "$status"
fi

echo "ok: $((checked - tolerated)) of $checked test files are declared in lib.rs ($tolerated pending in scripts/pending_test_modules.txt)"
