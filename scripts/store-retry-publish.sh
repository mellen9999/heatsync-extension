#!/bin/bash
# Retry one store's leg of a release until the store takes it.
#
# The chrome web store and edge add-ons each hold ONE version in review at a time,
# so publishing X.Y.Z while the last one is still in review is refused
# (chrome: ITEM_NOT_UPDATABLE, edge: InProgressSubmission). That is a "come back
# later", not an error: publish.js arms heatsync-store-retry@<store>.timer when it
# meets the lock (or any other failure of that leg), this runs hourly, and it switches its own
# timer off once the store takes the version.
#
# The other legs and the tag are done by publish.js; this only ever runs
# --<store>-only, uploading the release's own chrome zip (checked against its checksums).
#
# Usage: store-retry-publish.sh chrome|edge [version]
#   version: the newer of the one publish.js armed it for (store-retry-<store>.version beside the log) and main's package.json
set -uo pipefail

REPO=/home/mellen/projects/heatsync-extension
LOG=/home/mellen/.local/state/heatsync/store-retry.log
STORE="${1:-}"
case "$STORE" in
  chrome) LOCKED='ITEM_NOT_UPDATABLE' ;;
  edge) LOCKED='InProgressSubmission' ;;
  *) echo "usage: $0 chrome|edge [version]" >&2; exit 2 ;;
esac
TIMER="heatsync-store-retry@$STORE.timer"

mkdir -p "$(dirname "$LOG")"
say() { echo "$(date -Is) $STORE $*" >>"$LOG"; }
done_now() {
  say "$1 — disabling $TIMER"
  systemctl --user disable --now "$TIMER" 2>>"$LOG"
  # spent: a later run, armed by hand or not, goes by main
  rm -f "$ARMED"
  command -v notify-send >/dev/null && notify-send "heatsync" "$STORE: $1"
  rm -f "$FAILS"
  # the downloaded assets go once no other store still waits on them
  systemctl --user list-units 'heatsync-store-retry@*.timer' --state=active --no-legend | grep -q . \
    || rm -rf "$ASSETS"
  exit 0
}
cd "$REPO" || { say "repo missing"; exit 1; }

ARMED="$(dirname "$LOG")/store-retry-$STORE.version"
# the newer of the armed version and main's: a store refuses any version not above the one it holds,
# so an older one can only fail (a timer started by hand once pushed a spent 1.7.203 for 3 hours
# after 1.7.206 shipped). main may not hold the release commit yet at arm time, so the armed one counts
MAIN_VERSION=$(git show origin/main:package.json 2>/dev/null | grep -m1 '"version"' | cut -d'"' -f4)
VERSION="${2:-$(printf '%s\n' "$(cat "$ARMED" 2>/dev/null)" "$MAIN_VERSION" | grep -E '^[0-9]+(\.[0-9]+)+$' | sort -V | tail -1)}"
VERSION="${VERSION:-$(grep -m1 '"version"' package.json | cut -d'"' -f4)}"

# Upload the zip the release already shipped (the github release asset), never a rebuild: the
# retry fires days later, and a rebuild re-runs the whole suite against a moving world (the site
# checkout's shared files, the changelog) — it went red for 15 hours on a version that was fine.
TAG="v$VERSION"
ASSETS="$(dirname "$LOG")/store-retry-assets/$TAG"
ZIP="$ASSETS/heatsync-chrome-$VERSION.zip"
fail() {
  say "FAILED: $1"
  # first failure, then every 6th hour: one ping, not an hourly drumbeat
  n=$(( $(cat "$FAILS" 2>/dev/null || echo 0) + 1 )); echo "$n" >"$FAILS"
  if [ "$n" -eq 1 ] || [ $(( n % 6 )) -eq 0 ]; then
    "$HOME/.local/bin/sync-bin/alert" "heatsync $STORE retry" "$VERSION failed x$n — see $LOG" high 2>>"$LOG"
    command -v notify-send >/dev/null && notify-send "heatsync" "$STORE publish retry failed — see $LOG"
  fi
  exit 1
}
FAILS="$(dirname "$LOG")/store-retry-$STORE.fails"
# chrome and edge can fire together on one tag: one fetches at a time
exec 9>"$REPO/.worktrees/.release-$TAG.lock"
flock 9
if [ ! -f "$ZIP" ]; then
  mkdir -p "$ASSETS" || fail "cannot make $ASSETS"
  gh release download "$TAG" -R mellen9999/heatsync-extension -D "$ASSETS" --clobber \
    -p checksums.txt -p "heatsync-chrome-$VERSION.zip" >/dev/null 2>>"$LOG" \
    || { rm -rf "$ASSETS"; fail "no release assets for $TAG (is the github release published?)"; }
fi
# the zip must be the one the release recorded
(cd "$ASSETS" && grep " heatsync-chrome-$VERSION.zip\$" checksums.txt | sha256sum -c --status) \
  || { rm -rf "$ASSETS"; fail "$ZIP does not match the release checksums"; }

# publish.js runs from the main checkout (it knows --zip); the zip and the tag give it everything else
out=$(bun "$REPO/scripts/publish.js" --version "$VERSION" "--$STORE-only" --zip "$ZIP" --publish 2>&1)
rc=$?

# the store's own summary line, not the whole output
if [ $rc -eq 0 ] && grep -qE "^  $STORE *: published" <<<"$out"; then
  done_now "$VERSION submitted (pending review)"
fi
if grep -qE "^  $STORE *: already holds this version" <<<"$out"; then
  done_now "$VERSION already there"
fi

if grep -q "$LOCKED" <<<"$out"; then
  rm -f "$FAILS"
  say "$VERSION: still locked (last version under review) — will retry"
  exit 0
fi

# CWS refuses an upload whose manifest version is not GREATER than the published
# one. When the published version it names is the very version we are pushing,
# the review cleared between runs and the goal state is reached.
if [ "$STORE" = chrome ] && grep -q 'PKG_INVALID_VERSION_NUMBER' <<<"$out" && grep -q "published package: ${VERSION}" <<<"$out"; then
  done_now "$VERSION already live"
fi

# Anything else is a real failure worth surfacing rather than retrying blindly.
# no summary line means publish.js stopped before it (build, tests, network): log its last
# lines so the reason is in the log, not lost
why=$(grep -E "^  $STORE *:" <<<"$out" | tail -1 | tr -s ' ')
[ -n "$why" ] || why=$(grep -v '^[[:space:]]*$' <<<"$out" | tail -3 | tr -s ' ' | tr '\n' '|')
fail "(rc=$rc) ${why:-no output}"
