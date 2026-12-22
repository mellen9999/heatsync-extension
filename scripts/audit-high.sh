#!/usr/bin/env bash
# audit-high.sh — `bun audit --audit-level=high` with the accepted advisories
# in scripts/audit-allowlist.txt as `--ignore` flags. Fails on any high or
# critical finding not on that list, and on a malformed list (never audits
# without it).
set -euo pipefail
cd "$(dirname "$0")/.."
ignore_flags=$(bun scripts/audit-ignore-args.ts) || {
  echo "::error::scripts/audit-allowlist.txt is malformed — fix the line(s) above"
  exit 1
}
read -r -a ignore <<< "$ignore_flags"
bun audit "${ignore[@]}" --audit-level=high || {
  echo "high/critical advisory — bun audit fix (in range) or bun audit fix --latest (across majors)"
  echo "no fix yet and safe to wait? accept it with an expiry in scripts/audit-allowlist.txt"
  exit 1
}
