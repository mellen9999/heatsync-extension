#!/usr/bin/env bash
# Copy the site's own modules that the extension SHIPS, verbatim.
#
# Sibling of scripts/sync-paint-compiler.sh, which does the same job for the
# name-paint compiler and its runtime. Separate lists because they are separate
# contracts with separate reasons to exist — one script that syncs "some files"
# would tell a reader nothing about why any of them is here.
#
# src/lib/gif-search-remote.js is heatsync.org's gifs-tab fetch layer: the
# record shape the /api/gifs routes answer with, the TTL'd search cache, and the
# grid's keyboard model. The extension paints the same corpus in the same grid,
# so a hand-written second copy would be two answers to "what is a gif record"
# and one of them would go stale the first time the payload gained a field.
# The only seam is `base` — '' on the site, https://heatsync.org here.
#
# client/utils/emote-refs.js is the one builder of a message's `emote_refs` (the
# vouch that lets viewers who do not own an emote still see it). Feed posts from
# the extension use it so they carry the same refs a site post does.
#
# client/card/{card-time,card-model,card-render}.js + public/css/modules/card.css
# are the one user-card model/renderer/formatter/stylesheet, shared by every
# card surface on both the site and the extension (hover tooltip, overlay full
# card, profile page, popout). Same reasoning: a hand-mirrored second copy is
# how a card row (followage, note, relationship) renders differently on the
# extension than on heatsync.org the first time either side changes shape.
# card.css lands as a numbered styles/ fragment (see src/multichat/styles.js)
# rather than src/lib/ — it's CSS, not a JS module the bundle concatenates.
#
# shared/brand/tokens.gen.js + public/css/brand-tokens.css + public/css/modules/brand-rows.css are the
# ONE brand layer (palette, fills, row metrics, the filled-row styles) — generated from the site's
# shared/brand/tokens.json; the site and the extension render rows from the same bytes.
#
# client/cosmetics/animated-texture.js is the sprite rung: an animated emote decoded ONCE into a strip and
# played on the wall clock, so every copy of it shows the same frame. Its one import is a logger, so the
# build embeds it inside a function scope that hands it one (scripts/lib/scope-site-module.mjs) — the
# bundle shares one scope and the file's own top-level names (frameNow, build, layout...) would collide.
#
# client/emotes/picture-ready.js is a chip's stand-in while its picture is still downloading: the emote's name drawn
# behind the real src, so a Tab onto a slow search result is never an empty box (and no broken-image glyph). Its top-level
# names (cards, readable...) are its own, so the build wraps it in a scope (hsPictureReady, scripts/lib/scope-site-module.mjs).
# tests/a-tabbed-emote-never-draws-empty.test.js runs it through the box's real chip builders.
#
# client/utils/label-tip.js (+ pointer-kind.js, which says whether the last press was a finger) is a setting label's tip for a
# finger and a keyboard: a tap on the dotted label opens its explanation in the row, a second tap closes it, the setting does not
# flip. Their top-level names (open, close, seq) are their own, so the build wraps each in a scope (hsPointerKind, hsLabelTips,
# scripts/lib/scope-site-module.mjs); label-tip reads pointer-kind through the scope. tests/settings-label-tip.test.js runs both
# as the bundle has them, and scripts/render/settings-label-tip.ts taps a real label.
#
# scripts/lib/{inline-doctrine,strip-comments}.mjs → tests/lib/: the inline-css doctrine scanner,
# so the site and the extension judge js-built style by the same rules.
#
# client/chat/slash-signed-out.js → tests/lib/: which slash commands run with no account (and what /commands may say
# about it). Pure data, not shipped: tests/slash-signed-out.test.js holds every command it names against this
# extension's own handlers, so the app that ships and the page that lists them tell one story.
#
# tests/site-copy-parity.test.js (and the site's mirror of it) is what makes
# this stick; biome.json leaves these files unformatted so a formatter pass
# cannot break byte parity.
#
# shared/emote-law.{ts,vectors.json} + shared/emote-rank.ts are the emote law (docs/emote-law.md on the
# site): the one rule for "which emote is this word". The vectors are its contract; the extension
# runs every case against its own copy (tests/emote-law-vectors.test.ts, which builds its worlds with
# tests/helpers/emote-world.ts, copied too). They keep the site's shared/ layout so the helper's
# own imports resolve unchanged. build.js transpiles the .ts into the multichat bundle.
#
# shared/emote-fav-lru.ts (+ the favorites limits in shared/emote-list.ts) is the favorites rule: a pin never says full, past the
# limit the one used longest ago quietly goes, the account carries the 32 most recently used and each device up to 300 with their
# times. build.js bundles it as `hsFavLru` (scripts/lib/fav-lru-bundle.mjs); tests/favorites-lru.test.js runs
# tests/favorites-lru.vectors.json against that same bundle.
#
# shared/emote-mark.{ts,vectors.json} is the picker tile's who-sees-it mark and its one-name-one-tile
# rule as law data (docs/emote-law.md, offer + tile mark): the extension's picker, Tab and tile words
# read tileSays through the law bundle (`hsEmoteLaw.tileSays`), and tests/emote-mark-vectors.test.ts
# runs every case against that same bundle.
#
# shared/gif-links.ts + client/utils/chat-gifs.js are a twitch gif-keyboard line's rules: the validator (https, a giphy/tenor
# media host, a picture file, a few at most) and the frame parser, held-event ledger and caption rule that read it. The
# line's text is only a caption; the picture arrives on the record or as the id-keyed `chat:gif` room event, and a hand-made
# second validator is how a row would draw a url the site refuses. src/lib/chat-gifs.js imports '../../shared/gif-links.ts'
# by the path it has on the site, which resolves from src/lib/ here too; scripts/lib/chat-gifs-bundle.mjs bundles the pair
# as `hsChatGifs`, and tests/site-copy-parity.test.js holds both byte for byte.
#
# shared/emote-mods.vectors.json is the modifier rule as data (docs/emote-law.md, modifiers): what
# the words add up to and which emote a word changes. tests/emote-mods-vectors.test.js runs every
# row through the real row renderer.
#
# shared/emote-only.{ts,vectors.json} is the big-emote-line rule (docs/emote-law.md, "big emote-only
# lines"): a chat line of nothing but 1 to 5 pictures is drawn twice as big. The rule reads the law's
# read of the line, so processEmotes feeds it from what it already drew; tests/emote-only-vectors.test.ts
# runs every case, tests/big-emote-lines.test.js runs the same lines through the real row renderer.
# build.js bundles the .ts beside the law (scripts/lib/emote-law-bundle.mjs).
#
# shared/filter-rules.vectors.json is the chat filter rules' engine as data (the setting chatFilterRules):
# tests/filter-rules-vectors.test.js runs every case through src/multichat/filter-rules.js.
# shared/mention-match.vectors.json is the whole-word mention rule as data: tests/mention-match-vectors.test.js
# runs every case through mentionWordHit (src/multichat/mentions.js).
# shared/settings-sync.vectors.json is the account-synced settings catalog, written FROM this repo's
# registry (bun scripts/dump-settings-sync-vectors.js), copied to the site, and back here by this script;
# tests/settings-sync-vectors.test.js fails when the registry and the file differ.
#
# shared/emote-notice.vectors.json is what every app says when you add, remove, rename, swap, block or
# unblock an emote of yours: the line by id, and which line each server answer (op + http status) says.
# The panel, the picker and the native page all say it through src/lib/emote-notice.js, and
# tests/emote-notice-vectors.test.js runs every row against that lib and the en catalog; without
# the copy the extension would word a refusal its own way again.
#
# shared/send-fold.vectors.{json,history} is the send fold as data (docs/send-fold.md on the site): one send
# is one row on every client, for every viewer, on twitch + kick + youtube. tests/send-fold-vectors.test.js
# runs every case through the extension's real echo dedup, retro-fold, origin stamp and merged-tab fold.
# shared/send-targets.vectors.json is where a line typed in a tab goes (one leg until you choose more; a reply also goes
# where its line came from): tests/send-targets-vectors.test.js runs every case through src/multichat/send-targets.js.
# shared/send-limits.vectors.json is how long a line is against each platform's cap (kick: 500 graphemes and 2048 bytes):
# tests/send-limits-vectors.test.js runs every case through src/multichat/send-targets.js.
# shared/kick-leg.vectors.{json,history} is which guessed kick legs survive (a kick leg nobody typed stays only if that
# channel is a streamer): tests/kick-leg-vectors.test.js runs every case through mcKickLegVerdict (src/multichat/seed-legs.js).
# shared/kick-refusal.vectors.{json,history} is what kick's refusal of a chat line means (banned, followers only, subscribers only,
# slow mode, or nothing about you: a banned word, an emote), one law for every app. No live refusal body is on record yet and the
# file says so. tests/kick-refusal-vectors.test.js runs every case through kickRefusalCause / kickLockCode (src/lib/kick-send-wire.js).
# shared/tab-legs.{ts,vectors.json,vectors.history} is the channels a chat tab holds (the primaries, then `more`: extra legs of
# any platform, 6 in all, 2 youtube) and the t2/k2/y2 /m/ link form. build.js bundles the .ts as `hsTabLegs` (scripts/lib/tab-legs-bundle.mjs)
# so the tab, the join, the row's tile and the send all read ONE rule; tests/tab-legs-vectors.test.js runs every case against that
# same bundle and against src/multichat/layout-link.js, and the ledger line must name the file as it is.
# shared/menu-actions.vectors.json is the colour of each action word in a message menu (reply blue, mention magenta,
# copy gray, open cyan, mod yellow, delete and ban red), one map for every app. src/multichat/ctx-menu.js holds the
# ids this menu uses; tests/menu-action-colours.test.js checks them, the stylesheet's colours and every row of the
# message menu against the file.
#
# shared/box.vectors.json is the message box as data (typed keys -> what the box shows -> what the sent line shows),
# seeded with what went wrong between two apps on 2026-12-15: tests/box-vectors.test.js runs every case (the sent line,
# the Tab cycle, twitch's own box); what only a browser draws is pinned by a named test. A copy for tests: it is in no zip.
# shared/emote-ticket.vectors.json is the ticket a signed-out sender's line carries (strip + put): tests/emote-ticket-vectors.test.js
# runs every case through src/lib/emote-ticket.js and the multichat copy of it.
#
# shared/user-commands.ts is your own slash commands (`/gg` → `good game {1}`): the one rule for names, sizes, the
# {1} {2+} {input} {channel} {user} placeholders and the loop / length refusals. build.js bundles it as `hsUserCmds`
# (scripts/lib/user-commands-bundle.mjs) and src/multichat/user-commands.js asks it, so a command written on the site
# expands to the same line here; tests/user-commands.test.js runs the rule's own cases against that bundle.
#
# shared/user-regex.ts is the one regex engine for every pattern a person types (alert rules, chat filter rules,
# the search box, the filter import): a counted linear-time run, no backtracking, so no pattern can stall a page
# and a pattern the engine refuses is refused with a plain sentence. build.js bundles it as `hsUserRegex`
# (scripts/lib/user-regex-bundle.mjs) into the chat overlay and the content script, and nothing in src/ runs
# `new RegExp` on a person's pattern (tests/no-native-regex-on-a-persons-pattern.test.js holds that).
#
# shared/follow-event-filters.ts is which followed channels' event lines (went live / switched / offline) a person sees, and for
# which games a "switched to" line shows: two account settings the SERVER applies before a line is sent, and the edit rules
# every editor shares (what a click on a channel means, check all, a game added). build.js bundles the names the settings
# manager needs as `hsFollowEvt` (scripts/lib/follow-event-filters-bundle.mjs); tests/follow-events.test.js runs the rules
# against that bundle. The extension never filters: it only edits the two settings through /api/settings.
#
# shared/theme.js is the colour theme engine (eight slots in, every derived colour out, the dark clamp, the hs1: code):
# build.js embeds it in the multichat bundle as `hsTheme` (scopeSiteModule), and tests/theme-vectors.test.js runs
# shared/themes.vectors.json against that same text. A hand-made second engine is how a theme would clamp or derive
# differently here than on the site.
#
#   scripts/sync-site-copies.sh            # from ../heatsync (or $HS_SITE_DIR)
set -euo pipefail
here=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
site=${HS_SITE_DIR:-$(cd "$here/../.." 2>/dev/null && pwd)/heatsync}
[ -d "$site/client/utils" ] || site=${HS_SITE_DIR:-$HOME/projects/heatsync}
[ -f "$site/client/utils/gif-search-remote.js" ] || { echo "sync-site-copies: site repo not found at $site (set HS_SITE_DIR)" >&2; exit 1; }
for pair in \
  client/utils/gif-search-remote.js:src/lib/gif-search-remote.js \
  client/utils/emote-refs.js:src/lib/emote-refs.js \
  client/utils/emote-refs-normalize.js:src/lib/emote-refs-normalize.js \
  client/utils/stream-event-text.js:src/lib/stream-event-text.js \
  client/cosmetics/animated-texture.js:src/lib/animated-texture.js \
  client/emotes/picture-ready.js:src/lib/picture-ready.js \
  client/utils/pointer-kind.js:src/lib/pointer-kind.js \
  client/utils/label-tip.js:src/lib/label-tip.js \
  client/card/card-time.js:src/lib/card-time.js \
  client/card/card-model.js:src/lib/card-model.js \
  client/card/card-render.js:src/lib/card-render.js \
  public/css/modules/card.css:src/multichat/styles/20-card.css \
  public/css/brand-tokens.css:src/multichat/styles/01-brand-tokens.css \
  public/css/modules/brand-rows.css:src/multichat/styles/21-brand-rows.css \
  shared/brand/tokens.gen.js:src/lib/brand-tokens.js \
  scripts/lib/inline-doctrine.mjs:tests/lib/inline-doctrine.mjs \
  scripts/lib/strip-comments.mjs:tests/lib/strip-comments.mjs \
  client/chat/slash-signed-out.js:tests/lib/slash-signed-out.js \
  client/utils/chat-gifs.js:src/lib/chat-gifs.js \
  shared/gif-links.ts:shared/gif-links.ts \
  shared/emote-law.ts:shared/emote-law.ts \
  shared/emote-rank.ts:shared/emote-rank.ts \
  shared/emote-seasons.ts:shared/emote-seasons.ts \
  shared/emote-usage.ts:shared/emote-usage.ts \
  shared/emote-mark.ts:shared/emote-mark.ts \
  shared/emote-law.vectors.json:shared/emote-law.vectors.json \
  shared/emote-list.ts:shared/emote-list.ts \
  shared/emote-fav-lru.ts:shared/emote-fav-lru.ts \
  shared/emote-list.vectors.json:shared/emote-list.vectors.json \
  shared/emote-list.vectors.history:shared/emote-list.vectors.history \
  shared/emote-history.ts:shared/emote-history.ts \
  shared/emote-history.vectors.json:shared/emote-history.vectors.json \
  shared/emote-history.vectors.history:shared/emote-history.vectors.history \
  shared/emote-mark.vectors.json:shared/emote-mark.vectors.json \
  shared/emote-mods.vectors.json:shared/emote-mods.vectors.json \
  shared/emote-only.ts:shared/emote-only.ts \
  shared/emote-source-label.ts:shared/emote-source-label.ts \
  shared/emote-only.vectors.json:shared/emote-only.vectors.json \
  shared/filter-rules.vectors.json:shared/filter-rules.vectors.json \
  shared/user-regex.ts:shared/user-regex.ts \
  shared/mention-match.vectors.json:shared/mention-match.vectors.json \
  shared/settings-sync.vectors.json:shared/settings-sync.vectors.json \
  shared/emote-notice.vectors.json:shared/emote-notice.vectors.json \
  shared/send-fold.vectors.json:shared/send-fold.vectors.json \
  shared/send-fold.vectors.history:shared/send-fold.vectors.history \
  shared/send-targets.vectors.json:shared/send-targets.vectors.json \
  shared/send-limits.vectors.json:shared/send-limits.vectors.json \
  shared/kick-leg.vectors.json:shared/kick-leg.vectors.json \
  shared/kick-leg.vectors.history:shared/kick-leg.vectors.history \
  shared/kick-refusal.vectors.json:shared/kick-refusal.vectors.json \
  shared/kick-refusal.vectors.history:shared/kick-refusal.vectors.history \
  shared/tab-legs.ts:shared/tab-legs.ts \
  shared/tab-legs.vectors.json:shared/tab-legs.vectors.json \
  shared/tab-legs.vectors.history:shared/tab-legs.vectors.history \
  shared/emote-ticket.vectors.json:shared/emote-ticket.vectors.json \
  shared/box.vectors.json:shared/box.vectors.json \
  shared/user-commands.ts:shared/user-commands.ts \
  shared/follow-event-filters.ts:shared/follow-event-filters.ts \
  shared/theme.js:shared/theme.js \
  shared/themes.vectors.json:shared/themes.vectors.json \
  shared/themes.vectors.history:shared/themes.vectors.history \
  shared/menu-actions.vectors.json:shared/menu-actions.vectors.json \
  tests/helpers/emote-world.ts:tests/helpers/emote-world.ts
do
  src_rel="${pair%%:*}"
  dst_rel="${pair##*:}"
  cp "$site/$src_rel" "$here/$dst_rel"
  echo "synced $dst_rel ← $site/$src_rel"
done
