#!/bin/sh
# Rebuilds vendor/treegen.js from the pinned TreeGen commit:
#   sh scripts/vendor.sh
set -eu
commit=39400a2620d0b6c8db4d5d06a0174115b97958e3
here=$(cd "$(dirname "$0")/.." && pwd)
source=${TREEGEN_SOURCE:-}
if [ -z "$source" ]; then
  source=$(mktemp -d)
  trap 'rm -rf "$source"' EXIT
  git -C "$source" init -q
  git -C "$source" fetch -q --depth 1 https://github.com/SamG-Coder/ProcThreeTree.git $commit
  git -C "$source" checkout -q FETCH_HEAD
fi
[ "$(git -C "$source" rev-parse HEAD)" = $commit ] || { echo "Expected commit $commit" >&2; exit 1; }
(cd "$source" && npm ci --ignore-scripts --no-fund --no-audit >&2)
node "$here/scripts/bundle.mjs" "$source" "$commit"
