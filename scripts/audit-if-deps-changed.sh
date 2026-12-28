#!/usr/bin/env bash
# audit-if-deps-changed.sh <base> — `bun audit` (high and critical) on a change only when the change
# touched the dependencies. A new advisory shows up on a day nobody changed anything, so the nightly
# audits every night and a push audits only when package.json or bun.lock moved: an advisory used to
# redden whichever innocent commit came next. With no usable base (a hand dispatch, a new branch, a
# force push) it audits: when in doubt, look.
set -euo pipefail
cd "$(dirname "$0")/.."
base="${1:-}"
if [ -n "$base" ] && ! [[ "$base" =~ ^0+$ ]] && git cat-file -e "$base^{commit}" 2>/dev/null; then
  if git diff --quiet "$base" HEAD -- package.json bun.lock; then
    echo "package.json and bun.lock are the same as ${base:0:9}: bun audit is left to the nightly"
    exit 0
  fi
  echo "the dependencies changed since ${base:0:9}: auditing"
fi
exec scripts/audit-high.sh
