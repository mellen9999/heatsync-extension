# releasing

maintainer runbook. the stores and the github release are two legs of one release: **stores first, tag second.**

## when

- **once a week.** a regular release goes out 7 days after the last regular one, with everything green on main by then. fixes land on main all week and ride it.
- **an urgent fix goes out at once**, on its own release, and does not move the weekly date. urgent = chat does not load or send, a crash, lost or wrong data, a security fix, or a store rejection.
- a release in store review never holds the next one back: cancel the pending submission and submit the new version.

## the order that works

a push to main runs the fast checks only (lint, types, the unit suite, both builds, the smoke boot, secrets). the slow ones (the real-browser render suite x4, emote collisions, action counts, the live-site scenarios, heap, bun audit) run in the nightly, and **a release needs both green on the exact commit it ships.** `scripts/publish.js` checks this itself and refuses to upload otherwise.

1. pick the number: `curl -s https://addons.mozilla.org/api/v5/addons/addon/heatsync-chat/ | jq -r .current_version.version` and the newest tag (`git tag --sort=-v:refname | head -1`). amo numbers are single-use across channels, so a number amo already burned can never be reused, tag or no tag.
2. add a `## [X.Y.Z] — yyyy-mm-dd` entry to `CHANGELOG.md`. the github release notes are cut from that block, and a test fails if a released version has no entry.
3. `git diff <last tag> HEAD -- src/manifests/chrome.json` — a new permission needs its justification typed into the chrome web store dashboard (privacy practices tab) **before** publishing, or the chrome publish fails with a 400. there is no api for it.
4. `bun scripts/publish.js --version X.Y.Z` (no `--publish`: it bumps `package.json` and both manifests, builds, and uploads nothing). commit the bump and the changelog as `chore(release): X.Y.Z`, push it to main, and wait for main ci to go green on it.
5. run the nightly on that commit: `gh workflow run nightly-heap.yml --ref main -R mellen9999/heatsync-extension`, then `gh run watch` it (about 35 minutes). main must still be at that commit; if it moved, push a branch at the release commit and use `--ref <that branch>`. the scheduled 09:17Z night counts too, if it ran on that commit. a red night names what failed and the commit that did it on its job summary page (the `trace` job).
6. `bun scripts/publish.js --publish` from that landed commit. it uploads to all three stores (chrome, firefox, edge). run it without `--publish` first to see the gate's answer: it prints `would refuse a real release` and why.
7. tag the same commit and push the tag by name: `git tag -a vX.Y.Z -m vX.Y.Z && git push origin vX.Y.Z`. a lightweight tag is skipped by `git push --follow-tags`, and then no release runs.

## the release gate

`scripts/publish.js --publish` refuses, before anything is uploaded, unless all of these hold for the commit it is run on (HEAD):

- no uncommitted changes to tracked files, and HEAD is on `origin/main`
- `ci` on main is green for that commit (a push run, not a pull request)
- the nightly (`nightly-heap`, the full 09:17Z set, not the 21:17Z heartbeat) ran on that commit and is green: render x4, emotes, action counts and budget, heap, browser suites, contracts against the site, `bun audit`, the live-site shards (the reader shard is on trial and does not fail the night)
- no shard of that nightly was skipped (below), and no required shard was red (a shard on trial is a warning until its end date, below)
- `--version` is not passed with a number the commit does not already carry (a bump after the checks would ship something they never saw)

the refusal says which of these is missing and the exact command (`gh workflow run nightly-heap.yml --ref main -R mellen9999/heatsync-extension`). it needs the github cli signed in (`gh auth login`). there is no flag to skip it. a retry of a store leg with `--zip` ships the zip a gated release already put on github, so it skips the gate.

### a skipped shard is not a green shard

the kick legs of the live-site shards (panel, reader, words) read on a kick room chosen at run time: from the live list past the busiest five, the first rooms that took 30 or more lines in the last minute (heatsync.org/api/recent, scripts/e2e/busy-room.ts). viewer count is not chat, so the list order alone is not trusted. when too few rooms are busy, the scenario is a loud SKIP, never a pass and never a finding: the shard's job stays green, its log says `SKIP [scenario] <reason>` with what each room took, the job summary has a "SKIPPED, not green" block, and the job carries an annotation with the same reason.

the gate reads that back (a green night's e2e-live jobs that ran the `shard skipped` step, reason from the annotation) and refuses for that shard only, printing the reason. the rest of the night stays green. dispatch the nightly again when kick has busy rooms: a later night on the same commit with nothing skipped opens the gate.

### a shard on trial

the reader and native shards are on trial (`trial: true` in the nightly's matrix): they may be red without failing the night. the gate does not let that go quiet. each has an end date, `trial_until` in its matrix entry. until that day a red trial shard is printed as `release gate: warning: ...` with its job link and does not hold the release. after it the shard is required: a red one holds the release like any other, with the reason printed. the date is read from the workflow at the commit being released.

to end a trial early (three clean runs in a row), delete `trial` and `trial_until` from the shard's entry. to extend one, move the date and say why in the commit.

## what the tag does

pushing a `v*` tag runs `.github/workflows/release.yml`:

- builds and tests, then creates the github release as a **prerelease** with `heatsync-chrome-X.Y.Z.zip`, `heatsync-chrome.zip`, `heatsync-firefox-X.Y.Z.zip`, `heatsync-source-X.Y.Z.zip` and `checksums.txt` (sha256)
- signs the self-distributed firefox xpi on amo's unlisted channel as `X.Y.Z.1` — the store submission owns the clean `X.Y.Z`, so the two never collide
- attaches `heatsync-firefox.xpi` + `updates.json` and promotes the release to latest. the README's xpi link and every self-dist install's update check read `releases/latest/download/`, so a release only becomes latest once both files are on it

if amo is down, the release stays a prerelease and nothing breaks: `release-finish.yml` retries stranded prereleases every 30 minutes, or run it by hand.

## the source zip rebuilds the release

`heatsync-source-X.Y.Z.zip` is every file the repo is made of (`scripts/lib/tracked-files.mjs`), and amo reviewers rebuild from it. to prove a zip by hand:

```bash
bun run build.js --package
d=$(mktemp -d) && cd "$d" && unzip -q ~/projects/heatsync-extension/dist/heatsync-source-X.Y.Z.zip
bun install --frozen-lockfile && bun run build.js firefox --package
diff -r dist/firefox ~/projects/heatsync-extension/dist/firefox && echo same build
```

an outsider has no site repo beside the zip: the parity tests skip there (they fail only in ci or with `HS_REQUIRE_SITE=1`).

## publish.js

`scripts/publish.js` publishes to the chrome web store, amo (firefox, listed channel) and edge add-ons. safe by default: without `--publish`, nothing is ever uploaded.

```bash
bun scripts/publish.js                                # dry-run, current version, all three stores
bun scripts/publish.js --version 1.7.24                # dry-run that bumps the version files and builds (the release commit)
bun scripts/publish.js --chrome-only --publish
bun scripts/publish.js --firefox-only --publish
bun scripts/publish.js --edge-only --publish
bun scripts/publish.js --dry-run                       # force no-network even with --publish
bun scripts/publish.js --sync-summaries --publish      # push the per-language amo listing summaries only
```

what it does:

- checks the release gate (above); a real release stops there if it is not open, a dry-run only prints what it would refuse
- bumps `package.json` + both manifests when `--version` is passed, then runs the normal `build.js --package` build
- **chrome**: refreshes an oauth access token, uploads the zip to the chrome web store, then publishes the item. review takes hours to days
- **firefox**: uploads the zip to amo's `listed` channel (deliberate — unlisted uploads never reach the public listing), polls validation, creates the version with release notes (`git log` since the last tag, cut at amo's 3000-character cap) and reviewer notes (exact build steps), then attaches the source zip. review typically takes a few days
- **edge**: uploads the chrome zip as-is to the product's draft, waits for it to process, then submits it for review with notes for the reviewers (how to test, the source tag, the commits). review takes up to 7 business days
- prints what was uploaded where and what's still pending

## when a leg fails

- **each store is its own leg.** one that fails never keeps the others from the version; the summary says `FAILED` for that store and the run exits 1. finish it alone with `--chrome-only`, `--firefox-only` or `--edge-only` plus `--publish`.
- **chrome still reviewing the last version** (`ITEM_NOT_UPDATABLE`) — publish.js cancels that review (chrome web store api v2 `cancelSubmission`) and sends the new version once more; it never waits behind the old one. needs `CWS_PUBLISHER_ID=<Publisher ID>` in `publish.env` (the id on the developer dashboard account page); without it, or if the cancel or resend fails, it says so and falls back to the hourly retry below. amo takes a new listed version while an older one awaits review, so it never blocks.
- **edge still reviewing the last version** (`InProgressSubmission`) — the edge api has no cancel, so the version waits. publish.js starts `heatsync-store-retry@<store>.timer` for you: every hour `scripts/store-retry-publish.sh <store>` downloads that version's released chrome zip from the github release (checked against its checksums, never rebuilt or re-tested), publishes once the store takes it, and switches itself off. its log is `~/.local/state/heatsync/store-retry.log`. the units live in `scripts/systemd/`; on a fresh box, once:
  ```bash
  cp scripts/systemd/heatsync-store-retry@.* ~/.config/systemd/user/ && systemctl --user daemon-reload
  ```
- **never re-run the chrome leg after main moved past the tag** — it rebuilds HEAD under the same version. submit the draft that's already uploaded from the dashboard instead.

## one-time credential setup

credentials live in `~/.config/heatsync/publish.env` (chmod 600, never committed). running `bun scripts/publish.js` with the file missing prints this exact checklist:

```
AMO_JWT_ISSUER=...
AMO_JWT_SECRET=...
CWS_CLIENT_ID=...
CWS_CLIENT_SECRET=...
CWS_REFRESH_TOKEN=...
EDGE_CLIENT_ID=...
EDGE_API_KEY=...
CWS_PUBLISHER_ID=...   # optional: lets a release cancel the chrome review still pending
```

1. **amo (firefox) api keys** — [addons.mozilla.org → Developer Hub → Manage API Keys](https://addons.mozilla.org/en-US/developers/addon/api/key/). generate credentials; keep the tab open, the secret is shown once.
2. **chrome web store api**:
   - Google Cloud Console → pick/create a project → enable **Chrome Web Store API**
   - APIs & Services → Credentials → Create Credentials → OAuth client ID → type **Web application**
   - add `http://127.0.0.1:8976` as an **Authorized redirect URI** (google blocked the old copy-paste "oob" flow, so the token exchange redirects to a local port instead)
3. **edge add-ons api** — [partner center → microsoft edge → publish api](https://partner.microsoft.com/dashboard/microsoftedge/publishapi). turn on the api (or **new api key**), keep the tab open: the key is shown once. the page lists its expiry date; an expired key answers `the api key was refused`, and the fix is a new key here.
4. `bun scripts/publish.js --set-creds` — prompts for every value with **hidden input** and writes them to `~/.config/heatsync/publish.env` (chmod 600). nothing is echoed, so a secret never lands in a shell transcript.
5. `bun scripts/publish.js --cws-auth` — opens the google consent flow, catches the redirect on `127.0.0.1:8976`, and writes `CWS_REFRESH_TOKEN` for you (never printed).

the release workflow signs the xpi with its own `AMO_JWT_ISSUER` / `AMO_JWT_SECRET` repo secrets.
