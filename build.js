#!/usr/bin/env bun

/**
 * Heatsync Extension Build Script
 *
 * Builds Chrome and Firefox versions from unified source.
 * - Bundles lib/ modules into content scripts
 * - Handles manifest differences (MV2 vs MV3)
 * - Copies assets
 *
 * Usage:
 *   bun run build.js                    # Build both
 *   bun run build.js chrome             # Chrome only
 *   bun run build.js --package          # Build + zip
 *   bun run build.js --deploy           # Build + zip + rsync to server
 */

import { execFileSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { transformSync } from 'esbuild'
import { computeBuildStamp } from './scripts/lib/build-stamp.mjs'
import { libExports, undefinedLibCalls } from './scripts/lib/bundle-lib-calls.mjs'
import { loadOrderBreaks } from './scripts/lib/bundle-load-order.mjs'
import { chatGifsSource } from './scripts/lib/chat-gifs-bundle.mjs'
import { rebindBgDebugLog, rebindDebugLog, unbindBgDebugLog, unbindDebugLog } from './scripts/lib/debug-log.mjs'
import { emojiPairsSource } from './scripts/lib/emoji-pairs.mjs'
import { emoteHistorySource } from './scripts/lib/emote-history-bundle.mjs'
import { emoteLawSource, lawIsUsed, seasonsSource } from './scripts/lib/emote-law-bundle.mjs'
import { emoteListSource } from './scripts/lib/emote-list-bundle.mjs'
import { followEventFiltersSource } from './scripts/lib/follow-event-filters-bundle.mjs'
import { scopeSiteModule } from './scripts/lib/scope-site-module.mjs'
import { tabLegsSource } from './scripts/lib/tab-legs-bundle.mjs'
import { trackedFiles } from './scripts/lib/tracked-files.mjs'
import { userCommandsSource } from './scripts/lib/user-commands-bundle.mjs'
import { userRegexSource } from './scripts/lib/user-regex-bundle.mjs'

// Build stamp — swapped into bootstrap.js's '__HS_BUILD_STAMP__' literal so
// every hs_diag_ring boot event names the code it ran. Needed because a tab
// can run a build hours older than dist: a popout froze on code whose fix had
// landed 3h earlier but was never reloaded, and the ring couldn't show that.
// A digest of the inputs, not a commit sha: see scripts/lib/build-stamp.mjs.
const BUILD_STAMP = computeBuildStamp(dirname(fileURLToPath(import.meta.url)))

// ── Pre-build guards ──────────────────────────────────────────────────────────
// All four checks run before any bundling and fail the build loudly on violation.

// Guard 1: version must match across package.json, chrome manifest, firefox manifest.
function checkVersionSync() {
  const pkg = JSON.parse(readFileSync(join(__dirname, 'package.json'), 'utf8'))
  const chrome = JSON.parse(readFileSync(join(__dirname, 'src', 'manifests', 'chrome.json'), 'utf8'))
  const firefox = JSON.parse(readFileSync(join(__dirname, 'src', 'manifests', 'firefox.json'), 'utf8'))
  const [pv, cv, fv] = [pkg.version, chrome.version, firefox.version]
  if (pv !== cv || pv !== fv) {
    throw new Error(`version mismatch: package.json=${pv} chrome=${cv} firefox=${fv}`)
  }
  console.log(`  Version sync: ${pv} ✓`)
}

// Guard 2: host permissions and content_scripts coverage must match between manifests.
// Intentional MV2/MV3 structural differences allowed: background service_worker vs scripts,
// action vs browser_action, and web_accessible_resources format. Host permission sets are
// now identical across both — no browser-only exceptions.
function checkManifestParity() {
  const chrome = JSON.parse(readFileSync(join(__dirname, 'src', 'manifests', 'chrome.json'), 'utf8'))
  const firefox = JSON.parse(readFileSync(join(__dirname, 'src', 'manifests', 'firefox.json'), 'utf8'))

  // --- host permissions ---
  // Chrome MV3: split into host_permissions[]. Firefox MV2: folded into permissions[].
  const URL_PATTERN = /^https?:\/\//

  const chromeHosts = new Set([
    ...(chrome.host_permissions || []),
    ...(chrome.permissions || []).filter((p) => URL_PATTERN.test(p)),
  ])
  const firefoxHosts = new Set((firefox.permissions || []).filter((p) => URL_PATTERN.test(p)))

  const onlyInChrome = [...chromeHosts].filter((h) => !firefoxHosts.has(h))
  const onlyInFirefox = [...firefoxHosts].filter((h) => !chromeHosts.has(h))
  if (onlyInChrome.length || onlyInFirefox.length) {
    const lines = []
    if (onlyInChrome.length) lines.push(`  chrome-only: ${onlyInChrome.join(', ')}`)
    if (onlyInFirefox.length) lines.push(`  firefox-only: ${onlyInFirefox.join(', ')}`)
    throw new Error(`manifest host_permissions diverge:\n${lines.join('\n')}`)
  }

  // --- content_scripts coverage ---
  // Canonicalize each entry to a key of matches+js+css+world+run_at+all_frames
  // (defaults normalized so absent == explicit default), then compare as sets.
  // Order-independent — coverage matters, not entry ordering.
  function csKey(entry) {
    const matches = [...(entry.matches || [])].sort().join('|')
    const excludeMatches = [...(entry.exclude_matches || [])].sort().join('|')
    const js = [...(entry.js || [])].sort().join('|')
    const css = [...(entry.css || [])].sort().join('|')
    const world = entry.world || 'ISOLATED'
    const runAt = entry.run_at || 'document_idle'
    const allFrames = entry.all_frames === true
    return `${matches}::${excludeMatches}::${js}::${css}::${world}::${runAt}::${allFrames}`
  }

  const chromeKeys = new Set((chrome.content_scripts || []).map(csKey))
  const firefoxKeys = new Set((firefox.content_scripts || []).map(csKey))

  const onlyInChromeCS = [...chromeKeys].filter((k) => !firefoxKeys.has(k))
  const onlyInFirefoxCS = [...firefoxKeys].filter((k) => !chromeKeys.has(k))
  if (onlyInChromeCS.length || onlyInFirefoxCS.length) {
    const lines = []
    if (onlyInChromeCS.length) lines.push(`  chrome-only entries:\n    ${onlyInChromeCS.join('\n    ')}`)
    if (onlyInFirefoxCS.length) lines.push(`  firefox-only entries:\n    ${onlyInFirefoxCS.join('\n    ')}`)
    throw new Error(`manifest content_scripts diverge:\n${lines.join('\n')}`)
  }

  console.log(`  Manifest parity: ${chromeHosts.size} host perms, ${chromeKeys.size} content_script entries ✓`)
}

// Guard 3: catch top-level name collisions between src/lib (outer IIFE scope)
// and src/multichat (nested block scope). const/let collisions are hard JS errors;
// function/var collisions shadow silently — warn loudly.
//
// NOTE: this is a regex-based parser. It only matches column-0 declarations so
// it works correctly for this codebase's flat style, but would miss declarations
// inside nested blocks, object literals, or continuation lines. It's a fast
// sanity check, not a full AST parse.
//
// Intentional shadows:
//   'log' — utils.js (lib, outer IIFE) declares `function log` for lib-internal use;
//            bootstrap.js (multichat, inner block) redeclares `function log` as the
//            multichat-specific logger. The inner block scope means no JS SyntaxError,
//            and the inner one takes precedence inside the block — intentional.
//   'cleanup' — cleanup.js (lib) re-exports `const cleanup = window.heatsyncCleanup`
//            so standalone bundles get a bare binding; bootstrap.js (multichat,
//            inner block) declares its own AbortController-wired `const cleanup`
//            that legally shadows it — intentional.
const SCOPE_COLLISION_ALLOWLIST = new Set(['log', 'cleanup'])

// Guard: multichat's `cleanup` is a DELIBERATE shadow of src/lib/cleanup.js's
// export. The lib object lacks addListener/setIntervalIfVisible/persistInterval,
// so if bootstrap.js's binding is ever renamed (a biome/lint "unused shadow"
// autofix did exactly this on 2026-07-19), every multichat call site silently
// retargets the lib object and throws at module load — chat dead, no build error.
// Assert the binding exists and covers every method multichat actually calls.
function checkMultichatCleanupBinding() {
  const mcDir = join(__dirname, 'src', 'multichat')
  const bootstrap = readFileSync(join(mcDir, 'bootstrap.js'), 'utf8')
  if (!/^const cleanup = \{/m.test(bootstrap)) {
    throw new Error(
      'build: src/multichat/bootstrap.js must declare top-level `const cleanup = {` — it shadows\n' +
        '       src/lib/cleanup.js (which has no addListener). Renaming it breaks multichat at load.',
    )
  }
  // Methods the bootstrap object defines (shorthand `name(...)  {` at 2-space indent)
  const defined = new Set()
  const body = bootstrap.slice(bootstrap.search(/^const cleanup = \{/m))
  for (const m of body.matchAll(/^ {2}(?:get )?([A-Za-z0-9_$]+)\s*\(/gm)) defined.add(m[1])
  const missing = new Set()
  for (const file of MULTICHAT_MODULES.concat(HOST_MODULES, MAIN_PARTS, ['main.js'])) {
    const p = join(mcDir, file)
    if (!existsSync(p)) continue
    for (const m of readFileSync(p, 'utf8').matchAll(/\bcleanup\.([A-Za-z0-9_$]+)\s*\(/g)) {
      if (!defined.has(m[1])) missing.add(m[1])
    }
  }
  if (missing.size) {
    throw new Error(
      `build: multichat calls cleanup.${[...missing].join('/')}() but bootstrap's cleanup doesn't define it`,
    )
  }
  checkMultichatOrphanedRenames(mcDir)
  checkMultichatModuleList(mcDir)
}

// Companion guard: every src/multichat/*.js must actually be in
// MULTICHAT_MODULES. Nothing enforced this — the list was complete by luck, and
// an omission is silent and fatal: the file's top-level consts simply never
// exist, so the first cross-file reference throws at load and the whole
// multichat block dies on every site, with a clean build and green tests. Same
// outage class as checkMultichatOrphanedRenames, different cause.
// The main body is eight banner-bounded parts in bundle order; main.js (init +
// startup) is the entry that closes the list. They share one scope at bundle
// time, so order here is load order: constants and load-time statements in a
// later part may read an earlier part's, never the reverse.
const MAIN_PARTS = [
  'main-state.js',
  'main-settings.js',
  'main-overlay.js',
  'main-tabs.js',
  'main-messages.js',
  'main-live.js',
  'main-storage.js',
]
const HOST_MODULES = ['twitch-host.js', 'kick-host.js', 'youtube-host.js']
const MULTICHAT_ENTRIES = new Set(['main.js', ...MAIN_PARTS, ...HOST_MODULES])
function checkMultichatModuleList(mcDir) {
  const listed = new Set(MULTICHAT_MODULES)
  const orphans = readdirSync(mcDir).filter((f) => f.endsWith('.js') && !listed.has(f) && !MULTICHAT_ENTRIES.has(f))
  if (orphans.length) {
    throw new Error(
      `build: src/multichat/${orphans.join(', ')} not in MULTICHAT_MODULES — it would be silently\n` +
        '       dropped from the bundle, and the first cross-file reference kills multichat at load.',
    )
  }
  // Data must be defined before the module that reads it: one flat bundle scope,
  // and `const` is not hoisted into a usable state.
  const before = (a, b) => MULTICHAT_MODULES.indexOf(a) < MULTICHAT_MODULES.indexOf(b)
  if (!before('slash-registry.js', 'input.js')) {
    throw new Error('build: slash-registry.js must precede input.js in MULTICHAT_MODULES')
  }
}

// Companion guard, whole-directory: EVERY multichat file shares one flat
// bundle scope (build.js concatenates them all — see MULTICHAT_MODULES), so
// a top-level function in irc.js/auth-irc.js/main.js/etc. is just as
// cross-file-callable as one in bootstrap.js. A lint autofix that prefixes an
// "unused-looking" declaration with `_` (biome did this to bootstrap's
// cleanup/hsSched/log on 2026-07-19, AND separately to auth-irc.js's
// sendIrcMessage — a real prod outage: /announce, and likely every twitch
// text send, silently no-op'd with zero visible error) leaves every OTHER
// file's caller referencing the now-dead bare name — a hard ReferenceError at
// call time that syntax checks and tests never catch. Rule: if file A
// declares `_foo` at top level and file B (any file) still references bare
// `foo`, the rename orphaned its callers.
function checkMultichatOrphanedRenames(mcDir) {
  const files = MULTICHAT_MODULES.concat(HOST_MODULES, MAIN_PARTS, ['main.js']).filter((f) =>
    existsSync(join(mcDir, f)),
  )
  const sources = new Map(files.map((f) => [f, readFileSync(join(mcDir, f), 'utf8')]))
  // name -> declaring file, for every top-level `_foo` declaration
  const underscoredBy = new Map()
  for (const [file, src] of sources) {
    for (const m of src.matchAll(
      /^(?:export\s+)?(?:async\s+)?(?:const|let|var|function|class)\s+_([A-Za-z0-9$][A-Za-z0-9_$]*)/gm,
    )) {
      if (!underscoredBy.has(m[1])) underscoredBy.set(m[1], file)
    }
  }
  if (!underscoredBy.size) return
  // Any declaration (const/let/var/function, ANY indentation — covers local
  // vars and nested functions too) of the bare name ANYWHERE in the
  // directory means a bare usage could legitimately resolve to THAT binding
  // instead of the underscored one (a same-file local var/nested fn, or an
  // unrelated same-named top-level export elsewhere) — not proof of an
  // orphan. Two real false positives hit this exact shape: a
  // `const modRow = document.createElement(...)` local var in one file
  // colliding by name with an unrelated `_modRow` function in another, and a
  // legitimately separate public `removeEmoteFromInventory` wrapping its own
  // private `_removeEmoteFromInventory` helper in the same file.
  const bareDeclaredAnywhere = new Set()
  for (const [, src] of sources) {
    for (const m of src.matchAll(
      /^\s*(?:export\s+)?(?:async\s+)?(?:const|let|var|function|class)\s+([A-Za-z0-9$][A-Za-z0-9_$]*)/gm,
    )) {
      bareDeclaredAnywhere.add(m[1])
    }
  }
  const orphans = []
  for (const [name, declFile] of underscoredBy) {
    if (bareDeclaredAnywhere.has(name)) continue
    const usageRe = new RegExp(`(?<![.\\w$])${name}\\s*[.(]`)
    for (const [file, src] of sources) {
      if (file === declFile) continue
      if (usageRe.test(src)) orphans.push(`${name} (used bare in ${file}, but ${declFile} declares _${name})`)
    }
  }
  if (orphans.length) {
    throw new Error(
      `build: a lint autofix orphaned callers by underscoring a shared declaration:\n  ${orphans.join('\n  ')}`,
    )
  }
}

function checkScopeCollisions() {
  const LIB_FILES = [
    'error-reporter.js',
    'ctx-reload.js',
    'config.js',
    'cleanup.js',
    'user-key.js',
    'emote-tier.js',
    'utils.js',
    'diag.js',
    'font-grid.js',
    'settings-schema.js',
    'browser-api.js',
    'modifiers.js',
    'undo-manager.js',
    'badge-index.js',
    'native-menu.js',
    // paint-spec.js (+ its synced-copy imports paint-core.js/scene-spec.js)
    // isn't part of readLib()'s universal bundle (only the multichat overlay
    // embeds them — see readMultichatModules), but they land in the same
    // outer scope as the lib files there, so they're checked here too.
    'paint-core.js',
    'scene-spec.js',
    'stv-paint-css.js',
    'paint-spec.js',
    'animation-phase.js',
    // Same story: the site's gifs-tab fetch layer, multichat-only, landing in
    // this scope (see readMultichatModules).
    'gif-search-remote.js',
    // The site's emote_refs builder (verbatim copy) — feed posts vouch their emotes.
    'emote-refs.js',
    // the stored shape of a line's refs ({p,id,a}): what the server files, byte copy of the site's
    'emote-refs-normalize.js',
    // What a stream event says and which stored ones a reload brings back
    // (client/utils/stream-event-text.js on the site) — one answer for both.
    'stream-event-text.js',
    // The one user-card model/renderer/formatter (client/card/*.js on the
    // site) — multichat-only for now (tooltips.js/profile-card.js consume
    // hsCardModel/hsCardHtml), same embed point as gif-search-remote.js above.
    'brand-tokens.js',
    'card-time.js',
    'card-model.js',
    'card-render.js',
    // the sub badge: multichat-only like plus-tenure.js it draws from, and content.js (native rows)
    'sub-badge.js',
  ]
  const libDir = join(__dirname, 'src', 'lib')
  const mcDir = join(__dirname, 'src', 'multichat')

  // Map name → declaration kind ('const'|'let'|'var'|'function'|'class') for each layer
  function extractDecls(dir, files) {
    const map = new Map() // name → kind
    const KIND_RE = /^(?:export\s+)?(?:(async)\s+)?(function|const|let|var|class)\s+([A-Za-z0-9_$]+)/
    for (const file of files) {
      const p = join(dir, file)
      if (!existsSync(p)) continue
      for (const line of readFileSync(p, 'utf8').split('\n')) {
        const m = KIND_RE.exec(line)
        if (!m) continue
        const kind = m[1] === 'async' ? 'function' : m[2]
        const name = m[3]
        if (!map.has(name)) map.set(name, kind)
      }
    }
    return map
  }

  // multichat layer: all MULTICHAT_MODULES + per-platform host modules + main.js
  const mcFiles = [...MULTICHAT_MODULES, ...HOST_MODULES, ...MAIN_PARTS, 'main.js']
  const libDecls = extractDecls(libDir, LIB_FILES)
  const mcDecls = extractDecls(mcDir, mcFiles)

  let hardErrors = 0
  for (const [name, mcKind] of mcDecls) {
    if (!libDecls.has(name)) continue
    if (SCOPE_COLLISION_ALLOWLIST.has(name)) continue
    const libKind = libDecls.get(name)
    const isHard = (mcKind === 'const' || mcKind === 'let') && (libKind === 'const' || libKind === 'let')
    if (isHard) {
      console.error(`  x scope collision (SyntaxError): '${name}' is ${libKind} in lib and ${mcKind} in multichat`)
      hardErrors++
    } else {
      console.warn(
        `  warn: scope shadow: '${name}' is ${libKind} in lib, ${mcKind} in multichat (function/var — JS allows, but check intent)`,
      )
    }
  }
  if (hardErrors > 0) {
    throw new Error(`checkScopeCollisions: ${hardErrors} const/let collision(s) would cause SyntaxError at runtime`)
  }
  console.log(`  Scope collisions: none (allowlist: ${[...SCOPE_COLLISION_ALLOWLIST].join(', ')}) ✓`)
}

// Guard 4: run the test suite before bundling.
// Skippable with --no-test for fast iterative rebuilds.
// Always forced on --package and --deploy.
//
// Pre-build gate: runs the unit suite (logic). tests/build.test.js validates
// dist OUTPUT and self-skips here (gated on HS_VERIFY_DIST) — it runs only in
// the post-build verification step below, against freshly built dist. That
// keeps this gate free of recursion and of stale-dist false failures.
function runTests(args) {
  const flags = new Set(args.filter((a) => a.startsWith('--')))
  const forceRun = flags.has('--package') || flags.has('--deploy')
  const skipTest = flags.has('--no-test') && !forceRun
  if (skipTest) {
    console.log('  Tests: skipped (--no-test)')
    return
  }
  console.log('  Running tests...')
  try {
    execFileSync('bun', ['test'], { stdio: 'inherit', cwd: __dirname })
  } catch (_e) {
    throw new Error('runTests: test suite failed — fix before building')
  }
  console.log('  Tests: passed ✓')
}

// Guard 5: error reporter scrub-pattern parity.
// background.js is generated: src/background/* concatenated in this order (the
// service worker cannot import, so concat is the mechanism — same as the
// multichat bundle). One scope, so a later part may read an earlier part's
// constants, never the reverse. Every file in src/background must be listed,
// or its top-level names never exist and the first reference throws at boot.
const BG_PARTS = [
  '01-core.js',
  '01-panel-page.js',
  '02-auth-live.js',
  '03-identity-cosmetics.js',
  '04-emotes.js',
  '05-ws.js',
  '06-message-gate.js',
  '06-twitch-device.js',
  '07-handle-message.js',
  '08-diag-push.js',
  '09-irc.js',
  '10-kick-yt.js',
  '10-kick-socket-host.js',
  '11-boot.js',
]
// lib files the service worker shares with the page scripts, stripExports'd and put ahead of
// the parts (one scope, so every part may read them). tests/bg-src.js mirrors this list.
const BG_LIB = [
  'emote-tier.js',
  'kick-send-wire.js',
  'kick-mod-wire.js',
  'emote-cw.js',
  'emote-ticket.js',
  'local-follows.js',
  'emote-list-store.js',
]
let bgSourceCache = null
function readBackgroundSource() {
  if (bgSourceCache != null) return bgSourceCache
  const dir = join(SRC_DIR, 'background')
  const listed = new Set(BG_PARTS)
  const orphans = readdirSync(dir).filter((f) => f.endsWith('.js') && !listed.has(f))
  if (orphans.length)
    throw new Error(
      `build: src/background/${orphans.join(', ')} not in BG_PARTS — it would be silently left out of background.js`,
    )
  const missing = BG_PARTS.filter((f) => !existsSync(join(dir, f)))
  if (missing.length) throw new Error(`build: BG_PARTS names ${missing.join(', ')} but src/background has no such file`)
  const head =
    '// background.js — generated by build.js from src/background/* (BG_PARTS order). edit the parts, not this file.\n'
  const lib = BG_LIB.map((f) => `${stripExports(readFileSync(join(SRC_DIR, 'lib', f), 'utf8'))}\n`).join('')
  bgSourceCache =
    head +
    seasonsSource(__dirname) +
    emoteListSource(__dirname) +
    emoteHistorySource(__dirname) +
    lib +
    BG_PARTS.map((f) => readFileSync(join(dir, f), 'utf8')).join('\n')
  return bgSourceCache
}

// background.js inlines a copy of the scrub logic from src/lib/error-reporter.js
// (service workers can't import lib/ modules). This guard compares the two
// canonical patterns — SENSITIVE_PARAMS and TEXT_SCRUB — so a token-format
// change in error-reporter.js that isn't mirrored in background.js fails loud.
function checkErrorReporterParity() {
  const bgSrc = readBackgroundSource()
  const erSrc = readFileSync(join(__dirname, 'src', 'lib', 'error-reporter.js'), 'utf8')

  // Extract the SENSITIVE_PARAMS regex body (between outer slashes, before /i)
  function sensitiveParams(src) {
    const m = src.match(/SENSITIVE_PARAMS\s*=\s*\n?\s*\/([\s\S]+?)\/i\b/)
    return m ? m[1] : null
  }

  // Extract TEXT_SCRUB array body with bracket-depth tracking so nested
  // character classes (e.g. [A-Za-z0-9_\-+/=]) don't prematurely end the match.
  function textScrubBody(src) {
    const idx = src.search(/TEXT_SCRUB\s*=\s*\[/)
    if (idx === -1) return null
    const open = src.indexOf('[', idx)
    let depth = 0
    for (let i = open; i < src.length; i++) {
      if (src[i] === '[') depth++
      else if (src[i] === ']') {
        depth--
        if (depth === 0)
          return src
            .slice(open + 1, i)
            .replace(/\s+/g, ' ')
            .trim()
      }
    }
    return null
  }

  const bgSP = sensitiveParams(bgSrc)
  const erSP = sensitiveParams(erSrc)
  const bgTS = textScrubBody(bgSrc)
  const erTS = textScrubBody(erSrc)

  if (!bgSP || !erSP)
    throw new Error(
      'checkErrorReporterParity: could not extract SENSITIVE_PARAMS from background.js or error-reporter.js',
    )
  if (!bgTS || !erTS)
    throw new Error('checkErrorReporterParity: could not extract TEXT_SCRUB from background.js or error-reporter.js')
  if (bgSP !== erSP)
    throw new Error(
      `checkErrorReporterParity: SENSITIVE_PARAMS drift detected\n  background.js: ${bgSP.slice(0, 80)}\n  error-reporter.js: ${erSP.slice(0, 80)}`,
    )
  if (bgTS !== erTS)
    throw new Error(
      `checkErrorReporterParity: TEXT_SCRUB drift detected\n  background.js: ${bgTS.slice(0, 120)}\n  error-reporter.js: ${erTS.slice(0, 120)}`,
    )

  console.log('  Error reporter parity: scrub patterns match ✓')
}

// Guard 6: UI-sync-blocklist parity between src/lib/utils.js and
// background.js. The service worker can't import lib/ (same reason as
// checkErrorReporterParity above) so it keeps a hand-duplicated copy of
// UI_SYNC_BLOCKLIST / DEVICE_LOCAL_KEYS / OVERFLOW_MIRROR_KEYS /
// LARGE_KEY_SYNC_MAX. A silent drift here already caused a real bug once
// (background.js's blocklist was missing 'chatFilterRules', so a value under
// that key could reach chrome.storage.sync unsanitized) — this guard fails
// the build the moment the two copies disagree.
// Extract a top-level `function name(...){...}` body, whitespace-normalized,
// for cross-file parity diffing (SW + standalone files can't share imports).
function extractFnBody(src, name) {
  const i = src.search(new RegExp(`function ${name}\\s*\\(`))
  if (i < 0) return null
  const open = src.indexOf('{', i)
  let depth = 0
  for (let j = open; j < src.length; j++) {
    if (src[j] === '{') depth++
    else if (src[j] === '}') {
      depth--
      if (depth === 0)
        return src
          .slice(open + 1, j)
          .replace(/\s+/g, ' ')
          .trim()
    }
  }
  return null
}

function checkUiSyncBlocklistParity() {
  const utilsSrc = readFileSync(join(__dirname, 'src', 'lib', 'utils.js'), 'utf8')
  const bgSrc = readBackgroundSource()

  function extractSet(src, name) {
    const m = src.match(new RegExp(`const ${name}\\s*=\\s*new Set\\(\\[([\\s\\S]*?)\\]\\)`))
    if (!m) return null
    return m[1]
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
      .sort()
      .join(',')
  }
  function extractObjectLiteral(src, name) {
    const idx = src.search(new RegExp(`const ${name}\\s*=\\s*\\{`))
    if (idx === -1) return null
    const open = src.indexOf('{', idx)
    let depth = 0
    for (let i = open; i < src.length; i++) {
      if (src[i] === '{') depth++
      else if (src[i] === '}') {
        depth--
        if (depth === 0)
          return src
            .slice(open + 1, i)
            .replace(/\s+/g, ' ')
            .trim()
      }
    }
    return null
  }
  function extractConstNumber(src, name) {
    const m = src.match(new RegExp(`const ${name}\\s*=\\s*(\\d+)`))
    return m ? m[1] : null
  }

  const checks = [
    ['UI_SYNC_BLOCKLIST', extractSet(utilsSrc, 'UI_SYNC_BLOCKLIST'), extractSet(bgSrc, 'UI_SYNC_BLOCKLIST')],
    ['DEVICE_LOCAL_KEYS', extractSet(utilsSrc, 'DEVICE_LOCAL_KEYS'), extractSet(bgSrc, 'DEVICE_LOCAL_KEYS')],
    ['RETIRED_UI_KEYS', extractSet(utilsSrc, 'RETIRED_UI_KEYS'), extractSet(bgSrc, 'RETIRED_UI_KEYS')],
    [
      'OVERFLOW_MIRROR_KEYS',
      extractObjectLiteral(utilsSrc, 'OVERFLOW_MIRROR_KEYS'),
      extractObjectLiteral(bgSrc, 'OVERFLOW_MIRROR_KEYS'),
    ],
    [
      'LARGE_KEY_SYNC_MAX',
      extractConstNumber(utilsSrc, 'LARGE_KEY_SYNC_MAX'),
      extractConstNumber(bgSrc, 'LARGE_KEY_SYNC_MAX'),
    ],
    // the consumers of those literals must also stay in lockstep (byte-identical, ungated until now)
    [
      'estimateSettingSize',
      extractFnBody(utilsSrc, 'estimateSettingSize'),
      extractFnBody(bgSrc, 'estimateSettingSize'),
    ],
    ['sanitizeUiSettings', extractFnBody(utilsSrc, 'sanitizeUiSettings'), extractFnBody(bgSrc, 'sanitizeUiSettings')],
  ]

  for (const [label, a, b] of checks) {
    if (!a || !b) throw new Error(`checkUiSyncBlocklistParity: could not extract ${label} from both files`)
    if (a !== b) {
      throw new Error(
        `checkUiSyncBlocklistParity: ${label} drift detected\n  src/lib/utils.js: ${a}\n  chrome/background.js: ${b}`,
      )
    }
  }

  console.log('  UI-sync parity: blocklist + estimateSettingSize/sanitizeUiSettings match ✓')
}

// Guard: userKey / userSetMatches are inlined in 3 files (src/lib/user-key.js,
// background.js, src/content/content.js) — the SW can't import and content.js
// must load standalone. A drift here would ship silently. Fail the build.
function checkUserKeyParity() {
  const files = [
    ['src/lib/user-key.js', readFileSync(join(__dirname, 'src', 'lib', 'user-key.js'), 'utf8')],
    ['chrome/background.js', readBackgroundSource()],
    ['src/content/content.js', readFileSync(join(__dirname, 'src', 'content', 'content.js'), 'utf8')],
  ]
  for (const name of ['userKey', 'userSetMatches']) {
    const bodies = files.map(([label, src]) => [label, extractFnBody(src, name)])
    for (const [label, body] of bodies) {
      if (!body) throw new Error(`checkUserKeyParity: could not extract ${name} from ${label}`)
    }
    if (new Set(bodies.map(([, b]) => b)).size !== 1) {
      throw new Error(
        `checkUserKeyParity: ${name} drift across copies:\n` +
          bodies.map(([label, b]) => `  ${label}: ${b}`).join('\n'),
      )
    }
  }
  console.log('  user-key parity: user-key.js ⇄ background.js ⇄ content.js match ✓')
}

// Guard: RESERVED_PATHS parity between src/lib/reserved-paths.js and the
// three hand-written files that can't import it (background.js is the SW,
// popup.js is the popup page, early-layout.js runs at document_start before
// the lib bundle exists — none share a module scope with the others). The
// bundled content scripts (content.js, heatsync-button.js, multichat-core.js)
// get the real export via LIB_ORDER/LIB_EXTRAS above, so only these three
// hand-duplicate the literal. This is the guard that keeps a tenth divergent
// copy from growing back after the nine-way split D1 fixed.
function checkReservedPathsParity() {
  const libSrc = readFileSync(join(__dirname, 'src', 'lib', 'reserved-paths.js'), 'utf8')

  function extractSet(src, name) {
    const m = src.match(new RegExp(`(?:const|let|var)\\s+${name}\\s*=\\s*new Set\\(\\[([\\s\\S]*?)\\]\\)`))
    if (!m) return null
    return m[1]
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
      .sort()
      .join(',')
  }

  const canonical = extractSet(libSrc, 'RESERVED_PATHS')
  if (!canonical) throw new Error('checkReservedPathsParity: could not extract RESERVED_PATHS from reserved-paths.js')

  const files = [
    ['chrome/background.js', join(__dirname, 'chrome', 'background.js')],
    ['src/content/popup.js', join(__dirname, 'src', 'content', 'popup.js')],
    ['src/content/early-layout.js', join(__dirname, 'src', 'content', 'early-layout.js')],
    ['src/content/kick-css-fix.js', join(__dirname, 'src', 'content', 'kick-css-fix.js')],
  ]
  for (const [label, path] of files) {
    const text = label === 'chrome/background.js' ? readBackgroundSource() : readFileSync(path, 'utf8')
    const copy = extractSet(text, 'RESERVED_PATHS')
    if (!copy) throw new Error(`checkReservedPathsParity: could not find RESERVED_PATHS in ${label}`)
    if (copy !== canonical) {
      throw new Error(
        `checkReservedPathsParity: ${label} drifted from src/lib/reserved-paths.js\n  canonical: ${canonical}\n  ${label}: ${copy}`,
      )
    }
  }
  console.log(
    '  RESERVED_PATHS parity: reserved-paths.js ⇄ background.js ⇄ popup.js ⇄ early-layout.js ⇄ kick-css-fix.js match ✓',
  )
}

// Guard 7: escapeHtml coverage.
// The one escapeHtml (src/lib/utils.js, in every bundle via LIB_CORE) must escape all five
// dangerous HTML chars; the build fails if it drops one. tests/escape-html-one-definition.test.js
// keeps it the only definition.
function checkEscapeHtmlCoverage() {
  const files = [{ label: 'src/lib/utils.js', path: join(__dirname, 'src', 'lib', 'utils.js') }]
  // Five required escape mappings: input char → at least one of the accepted output forms
  const REQUIRED = [
    { char: '&', outputs: ['&amp;'] },
    { char: '<', outputs: ['&lt;'] },
    { char: '>', outputs: ['&gt;'] },
    { char: '"', outputs: ['&quot;'] },
    { char: "'", outputs: ['&#x27;', '&#39;'] },
  ]

  // Extract the escapeHtml function body from source text.
  function extractBody(src) {
    const idx = src.search(/function escapeHtml\s*\(/)
    if (idx === -1) return null
    const open = src.indexOf('{', idx)
    let depth = 0
    for (let i = open; i < src.length; i++) {
      if (src[i] === '{') depth++
      else if (src[i] === '}') {
        depth--
        if (depth === 0) return src.slice(open + 1, i)
      }
    }
    return null
  }

  for (const { label, path } of files) {
    const src = readFileSync(path, 'utf8')
    const body = extractBody(src)
    if (!body) throw new Error(`checkEscapeHtmlCoverage: could not extract escapeHtml from ${label}`)
    for (const { char, outputs } of REQUIRED) {
      if (!outputs.some((out) => body.includes(out))) {
        throw new Error(
          `checkEscapeHtmlCoverage: ${label} escapeHtml does not escape '${char}' (expected one of: ${outputs.join(', ')})`,
        )
      }
    }
  }

  console.log('  EscapeHtml coverage: escapes all 5 chars ✓')
}

const __dirname = dirname(fileURLToPath(import.meta.url))

const SRC_DIR = join(__dirname, 'src')
// hand-written page/popup scripts live in src/content; chrome/ holds only the
// static html/css/icons plus generated manifest + _locales
const CONTENT_DIR = join(SRC_DIR, 'content')
const handSource = (file) => join(file.endsWith('.js') ? CONTENT_DIR : join(__dirname, 'chrome'), file)
const CHROME_OUT = join(__dirname, 'dist', 'chrome')
const FIREFOX_OUT = join(__dirname, 'dist', 'firefox')

// Files that need lib bundled in (content scripts)
const CONTENT_SCRIPTS = [
  'content.js',
  'multichat-core.js',
  'heatsync-button.js',
  'autocomplete-hook.js',
  'chat-injector.js',
  'youtube-content.js',
]

// The base palette every surface that is not the panel needs defined: the brand tokens (:root, generated on the
// site) and the eight slot names over them (styles/00-slots.css). Read from those two files so there is one
// spelling; a theme moves the --brand-* values on <html> and every --hs-* slot follows.
const THEME_BASE_FILES = new Set(['early-layout.js', 'theme-boot.js', 'popup.html', 'welcome.html'])
function themeBaseCss() {
  const dir = join(SRC_DIR, 'multichat', 'styles')
  const css = ['01-brand-tokens.css', '00-slots.css'].map((f) => readFileSync(join(dir, f), 'utf8')).join('\n')
  const out = css
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\s+/g, ' ')
    .replace(/\s*([{};:,])\s*/g, '$1')
    .trim()
  if (!out.includes('--brand-black:') || !out.includes('--hs-bg:'))
    throw new Error('build: theme base css lost its tokens')
  return out
}

// Files to copy as-is (no lib bundling needed)
const COPY_FILES = [
  'background.js',
  'popup.js',
  'popup.html',
  'theme-boot.js',
  'early-inject-main.js',
  'twitch-chat-intercept.js',
  'twitch-callout-token.js',
  'kick-nav-watcher.js',
  'kick-chat-intercept.js',
  'kick-socket-host.js',
  'offscreen.html',
  'youtube-keyboard-guard.js',
  'yt-data-bridge.js',
  'platform-detector.js',
  'shared-utils.js',
  'welcome.html',
  'sidepanel.html',
  'sidepanel.js',
  'welcome.js',
  'injected-message.css',
  'vi-mode.js',
  'kick-autocomplete-hook.js',
  'pcard-early.js',
  'early-layout.js',
  'kick-css-fix.js',
  'player-volume.js',
]

// Assets (images, etc)
const ASSETS = ['icon-16.png', 'icon-48.png', 'icon-96.png', 'icon-128.png', 'icon-48-black.png']

// Strip ES module syntax from bundled files
function stripExports(content) {
  return (
    content
      .replace(/^export\s+default\s+\w+\s*;?\s*$/gm, '')
      .replace(/^export\s*\{[^}]*\}\s*;?\s*$/gm, '')
      // `async` sits between `export` and `function`; without it the keyword
      // survived into the bundle and the whole content script failed to parse.
      .replace(/^export\s+(async\s+function|const|let|var|function|class)\s+/gm, '$1 ')
      // Relative imports between synced-copy modules (paint-spec.js imports
      // paint-core.js/scene-spec.js; fill-layers.js imports FILL_LAYER_CLASS/
      // FILL_WRAP_CLASS from paint-spec.js one directory up, `../utils/...`)
      // — the bundle concatenates those files into one scope in dependency
      // order, so the import lines just go. `\.\.?\/` covers both `./` and
      // `../`. Multi-line `import { a,\n b } from './x.js'` included.
      .replace(/^import\s*\{[\s\S]*?\}\s*from\s*['"]\.\.?\/[^'"]+['"];?\s*$/gm, '')
  )
}

// Lib concatenation order — dependency-sensitive:
// - diag after utils + error-reporter: hsQuery/hsQueryAll mirror qsArray/
//   qsaArray's contract and report into error-reporter's ring buffer.
// - font-grid before settings-schema: the schema's fontSize entry builds its
//   options from FONT_GRID, and these are concatenated into one scope in order.
const LIB_ORDER = [
  'error-reporter.js',
  'ctx-reload.js',
  'config.js',
  'cleanup.js',
  'user-key.js',
  'reserved-paths.js',
  'emote-tier.js',
  'utils.js',
  'diag.js',
  'palette.js',
  'font-grid.js',
  'settings-schema.js',
  'browser-api.js',
  'emote-notice.js',
  'emote-cw.js',
  'emote-ticket.js',
  'kick-send-wire.js',
  'local-follows.js',
  'native-menu.js',
  'modifiers.js',
  'undo-manager.js',
  'badge-index.js',
  'badge-hires.js',
]

// Every content script gets the core: error-reporter/diag stay universal on
// purpose (crash observability is the whole reason they exist), utils/cleanup/
// browser-api are referenced everywhere. The rest is dead parse weight in the
// thin scripts (settings-schema alone is ~70KB), so it's opt-in per entry —
// verifyLibSlim() below fails the build if an entry starts referencing a lib
// file it doesn't embed.
const LIB_CORE = new Set([
  'error-reporter.js',
  'ctx-reload.js',
  'cleanup.js',
  'emote-tier.js',
  'utils.js',
  'diag.js',
  'browser-api.js',
])

// Opt-in lib files per non-multichat content script (multichat bundles embed
// the full lib). Derived from actual symbol use — keep in sync via the guard.
const LIB_EXTRAS = {
  'content.js': [
    'config.js',
    'kick-send-wire.js',
    'user-key.js',
    'modifiers.js',
    'reserved-paths.js',
    'palette.js',
    'badge-index.js',
    'badge-hires.js',
    'emote-notice.js',
    'emote-cw.js',
    'native-menu.js',
  ],
  'youtube-content.js': ['config.js', 'modifiers.js'],
  'autocomplete-hook.js': ['modifiers.js'],
  'heatsync-button.js': ['reserved-paths.js', 'palette.js', 'emote-notice.js', 'emote-cw.js'],
  'chat-injector.js': [],
}

// Self-contained modules (no imports) a non-multichat entry embeds after its
// lib, in dependency order — the same files the multichat bundles embed, so
// there is one copy of the logic, not a fork. A missing file fails the build.
//   youtube-content.js renders HeatSync spec paints on the NATIVE yt surface:
//     ALL of the paint compiler, in order. This once appended paint-spec.js
//     alone; stripExports removes its `import { … } from './paint-core.js'`
//     lines, so every helper it leaned on (fnv1a, HEX_RE, buildSceneCss, …)
//     was undefined — 56 ReferenceErrors no typeof guard on an entry point can see.
//   content.js runs the chat filter rules on native twitch/kick rows (highlight
//     words with the overlay off) and folds the old text filters into them
//     (content/native-filter-rules.js is the content-side half), and leaves the site's own
//     text nodes in place on kick (content/site-nodes.js).
//   content.js + youtube-content.js pick your own emote's size rung (multichat/emote-rungs.js);
//   heatsync-button.js's upload form runs the overlay's upload rules (multichat/emote-upload-core.js).
//   content.js + heatsync-button.js draw their close × with the overlay's one
//     glyph (multichat/x-glyph.js), not a hand-typed character.
const ENTRY_MODULES = {
  'youtube-content.js': [
    'lib/paint-core.js',
    'lib/scene-spec.js',
    'lib/stv-paint-css.js',
    'lib/paint-spec.js',
    'multichat/emote-rungs.js',
  ],
  'content.js': [
    'lib/plus-tenure.js',
    'lib/sub-badge.js',
    'lib/kick-mod-wire.js',
    'multichat/filter-rules.js',
    'multichat/filter-rules-legacy.js',
    'content/native-filter-rules.js',
    'content/native-emote-law.js',
    'content/site-nodes.js',
    'multichat/x-glyph.js',
    'multichat/emote-rungs.js',
  ],
  'heatsync-button.js': [
    'multichat/x-glyph.js',
    'multichat/emote-upload-core.js',
    'content/native-emote-upload.js',
    'content/native-device-favs.js',
    'content/native-device-trail.js',
    'content/native-set-edit.js',
  ],
}

// Read lib files — full set by default, or core + the named extras.
function readLib(extras = null) {
  const libDir = join(SRC_DIR, 'lib')
  const files = extras === null ? LIB_ORDER : LIB_ORDER.filter((f) => LIB_CORE.has(f) || extras.includes(f))
  let combined = '// === HEATSYNC LIB (auto-bundled) ===\n'

  for (const file of files) {
    const content = readFileSync(join(libDir, file), 'utf8')
    combined += `\n// --- ${file} ---\n${stripExports(content)}\n`
  }

  combined += '// === END HEATSYNC LIB ===\n\n'
  return combined
}

// Guard for the bundles that embed the lib whole or by their own list (multichat-core.js, background.js): a lib
// function the text calls and nothing in it defines would build, pass the tests that load the lib file by
// themselves, and throw ReferenceError on the first line that reaches it (kickBadgeString: every live
// kick row dead). Fails the build, plain or minified, before the bundle is written.
let _libExportsCache = null
function verifyBundleLibCalls(bundleName, text) {
  _libExportsCache ??= libExports(join(SRC_DIR, 'lib'))
  const offenders = undefinedLibCalls(text, _libExportsCache)
  if (offenders.length)
    throw new Error(
      `build: ${bundleName} calls lib functions it does not define — add the file(s) to its lib list:\n  ${offenders.join('\n  ')}`,
    )
}

// Guard for the same two bundles: files share one scope in list order, so a top-level statement that reads a
// const, let or class a later file declares throws "Cannot access 'X' before initialization" and the bundle stops
// there (own-name.js wrote into MC_SUB_PANES: no panel on any host, every test green). Fails the build,
// plain or minified, before the bundle is written.
function verifyBundleLoadOrder(bundleName, text) {
  const breaks = loadOrderBreaks(text, bundleName)
  if (breaks.length)
    throw new Error(
      `build: ${bundleName} reads a name before the bundle declares it — move the read into a function, or the declaration earlier:\n  ${breaks.join('\n  ')}`,
    )
}

// Guard for the slim lib: if an entry's source references any top-level
// declaration from a lib file it does NOT embed, fail loudly at build time
// instead of shipping a runtime ReferenceError. Comment mentions count as
// references — conservative on purpose.
function verifyLibSlim(entryName, entrySrc, extras) {
  const libDir = join(SRC_DIR, 'lib')
  const KIND_RE = /^(?:export\s+)?(?:async\s+)?(?:function|const|let|var|class)\s+([A-Za-z0-9_$]+)/
  const dropped = LIB_ORDER.filter((f) => !LIB_CORE.has(f) && !extras.includes(f))
  const offenders = []
  for (const file of dropped) {
    for (const line of readFileSync(join(libDir, file), 'utf8').split('\n')) {
      const m = KIND_RE.exec(line)
      if (m && new RegExp(`\\b${m[1]}\\b`).test(entrySrc)) offenders.push(`${m[1]} (${file})`)
    }
  }
  if (offenders.length) {
    throw new Error(
      `build: ${entryName} references lib symbols it no longer embeds — add the file(s) to LIB_EXTRAS['${entryName}']:\n  ${offenders.join('\n  ')}`,
    )
  }
}

// Read multichat module files (only bundled into multichat-<platform>.js)
const MULTICHAT_MODULES = [
  'bootstrap.js',
  'slash-registry.js',
  'slash-available.js',
  'tab-registry.js',
  'kick-native-tap.js',
  'send-targets.js',
  'tab-legs.js',
  'send-strip.js',
  'edit-legs.js',
  'leg-unlinked.js',
  'stream-tab-light.js',
  'hype-row.js',
  'room-note.js',
  'dm-delete.js',
  'chat-lock.js',
  'emoji-tab.js',
  'list-panel.js',
  'follows-view.js',
  'omni-rows.js',
  'omni-search.js',
  'saved-local.js',
  'saved-view.js',
  'slash-go.js',
  'self-identity.js',
  'x-glyph.js',
  'pane-panel.js',
  'takeover.js',
  'notifs.js',
  'styles.js',
  'seen-state.js',
  'tab-counter.js',
  'tab-mode.js',
  'overlay-keys.js',
  'row-mode.js',
  'row-vim.js',
  'mention-jump.js',
  'read-line.js',
  'search-bar.js',
  'community-mutes.js',
  'sr-announce.js',
  'streamer.js',
  'filter-rules.js',
  'filter-rules-legacy.js',
  'user-notes.js',
  'mod-log.js',
  'mod-log-runs.js',
  'mod-log-pane.js',
  'live-search.js',
  'hs-origins.js',
  'gif-lines.js',
  'merged-tab.js',
  'stream-stats.js',
  'player-guard.js',
  'panel-guard.js',
  'sounds.js',
  'ping-mute.js',
  'mentions.js',
  'ping-gate.js',
  'irc.js',
  'native-tap.js',
  'auth-irc.js',
  'kick-send.js',
  'emote-rungs.js',
  'emote-big.js',
  'emote-sprite.js',
  'emote-rooms.js',
  'emote-outage.js',
  'emote-comeback.js',
  'emote-law-read.js',
  'emote-law-send.js',
  'emote-ticket-send.js',
  'emote-ticket-read.js',
  'live-picks.js',
  'emote-law-usage.js',
  'emote-favorites.js',
  'bidi.js',
  'season-variants.js',
  'emote-law-offer.js',
  'catalog-search.js',
  'emote-warm.js',
  'emotes.js',
  'emote-rename.js',
  'your-emotes.js',
  'emote-cache-evict.js',
  'emote-upload-core.js',
  'emote-upload.js',
  'gifs.js',
  'picker-nav.js',
  'picker-memory.js',
  'picker-room-only.js',
  'card-l10n.js',
  'tooltips.js',
  'tag-card.js',
  'tag-follow.js',
  'twitch-api.js',
  'banner-close.js',
  'platform-tabs.js',
  'ext-images.js',
  'feed-embed.js',
  'feed-engage.js',
  'feed-report.js',
  'feed-share.js',
  'feed-quote.js',
  'polled-tab.js',
  'auth-state.js',
  'local-follows.js',
  'post-tickets.js',
  'social.js',
  'feed-live-frames.js',
  'whispers.js',
  'whispers-server.js',
  'dm-groups.js',
  'dm-refs.js',
  'cross-follow.js',
  'sent-history.js',
  'user-commands.js',
  'composer-attrs.js',
  'page-bg.js',
  'theme.js',
  'composer-chip-fit.js',
  'ctx-menu.js',
  'set-command.js',
  'input.js',
  'tab-list.js',
  'profile-card.js',
  'chat-logs.js',
  'pred-view.js',
  'img-view.js',
  'paints.js',
  'cosmetics.js',
  'badges.js',
  'name-style.js',
  'fill-family.js',
  'fill-touch.js',
  'stream-line-ids.js',
  'name-marks.js',
  'name-marks-data.js',
  'mod-toolbar.js',
  'mod-panel-live.js',
  'automod-queue.js',
  'mod-log-watch.js',
  'blocked-terms.js',
  'device-consent.js',
  'mod-suite-calls.js',
  'mod-suite.js',
  'kick-mod-calls.js',
  'kick-mod-suite.js',
  'pin-bar.js',
  'tour.js',
  'hover-reply.js',
  'chat-modes.js',
  'share-callouts.js',
  'resize.js',
  'chat-position.js',
  'panel-actions.js',
  'send-status.js',
  'send-mark.js',
  'follow-event-hide.js',
  'plus-notice.js',
  'follow-events.js',
  'push-test-ui.js',
  'settings-ui.js',
  'user-commands-ui.js',
  'follow-events-ui.js',
  'filter-rules-ui.js',
  'sound-ui.js',
  'theme-ui.js',
  'mention-rules.js',
  'own-name.js',
  'layout-link.js',
  'seed-legs.js',
  'rejoin.js',
  'channel-mgmt.js',
  'hot-streams.js',
  'vod-replay.js',
  'spa-nav.js',
  'type-to-focus.js',
]

// ONE shared multichat-core.js serves all three platforms (the per-platform
// bundles were ~99.5% identical — 3×3.3MB of duplicate bytes in every zip and
// dev load, and three copies for fixes to drift across). All platform modules
// ride along: the platform-specific modules have zero top-level name collisions (verified
// 2026-08-24), declare only (native-tap's window.__hsNsStats counter object is
// the lone, harmless, top-level side effect), and every cross-platform call
// site in shared code is behind a hostPlatform/isKick branch — so twitch's
// fiber tap simply never runs on kick. Platform selection is main.js's
// location.hostname detection, the same path every dev build has always used;
// the manifest's match patterns gate injection to exactly those hostnames.
const CORE_MODULES = [...MULTICHAT_MODULES, ...HOST_MODULES, ...MAIN_PARTS]

// Escapes everything that would otherwise break out of (or interpolate into)
// the JS template literal CSS gets embedded into below: backslash first
// (else the next two replaces double-escape it), then backtick, then ${.
// This used to be a hard error on backtick/${ instead — safe for minified
// builds (comments, the only place backticks showed up, get stripped) but it
// broke ANY plain/non-minified build the moment a fragment's comment used a
// backtick (v1.3.7, and again on 09-24 in a card.css comment). Escaping
// makes both build modes safe for any CSS text, mirrored or not.
function escapeCssForTemplateLiteral(cssBody) {
  return cssBody.replace(/\\/g, '\\\\').replace(/`/g, '\\`').replace(/\$\{/g, '\\${')
}

function readMultichatModules() {
  const mcDir = join(SRC_DIR, 'multichat')
  let combined = '// === MULTICHAT MODULES (auto-bundled) ===\n'

  // emoji-data.js is NOT embedded: the isolated-world copy injected by the
  // manifest (content.js group on twitch/kick, own group on youtube) always
  // precedes the multichat bundle — same world, same run_at, earlier manifest
  // entry — so bare EMOJI_DATA references resolve through the scope chain.
  // Consumers are typeof/_emojiMap-guarded, so a missing global degrades to
  // no emoji autocomplete instead of throwing. Embedding it cost 124KB parse
  // per bundle per tab, on top of the manifest copies.

  // Paint spec compiler (src/lib/paint-spec.js) — only the multichat overlay
  // needs a CSS compiler, so it's embedded here (like emoji-data.js above)
  // rather than added to readLib()'s universal file list, which would bloat
  // every content script (autocomplete-hook, chat-injector, ...) with a
  // module none of them use.
  // Dependency order matters: paint-core (shared helpers) → scene-spec
  // (scene catalog/compiler) → paint-spec (validator/compiler, imports both).
  // stripExports drops the relative import lines; concatenation puts all
  // three in one scope, same shape the site gets from real ESM.
  // animation-phase.js is the same mirror (see scripts/sync-paint-compiler.sh):
  // the compiled `animation-delay` only phase-locks an animation that has never
  // been paused, and paints.js pauses offscreen names for CPU. It depends on
  // nothing, so its position here is free; it sits with the compiler because
  // they are synced and version-locked together.
  // fill-layers.js + glyph-mask.js are the `fill` block's composited-fill
  // runtime, synced the same way. Both used to redeclare a name that collided
  // once concatenated into this shared scope (FILL_LAYER_CLASS/FILL_WRAP_CLASS
  // against paint-spec.js's own copy, glyph-mask's internal logger against
  // bootstrap.js's `log`) — fixed at the source instead of papered over here:
  // fill-layers.js now imports the two consts from paint-spec.js (stripExports
  // drops that import line, same as paint-spec.js's own imports of
  // paint-core.js/scene-spec.js), and glyph-mask.js's logger is `maskLog`.
  // stv-paint-css.js (7TV paint → CSS for cosmetics.js getMcPaintStyle, and the
  // colour/shadow helpers paint-spec builds glow on) must precede paint-spec.
  // Every top-level name in it starts with stv, so it cannot collide here.
  for (const mod of [
    'paint-core.js',
    'scene-spec.js',
    'stv-paint-css.js',
    'paint-spec.js',
    'animation-phase.js',
    'fill-layers.js',
    'glyph-mask.js',
  ]) {
    const p = join(SRC_DIR, 'lib', mod)
    if (existsSync(p)) {
      combined += `\n// --- lib/${mod} ---\n${stripExports(readFileSync(p, 'utf8'))}\n`
    }
  }

  // Plus-tenure rules (src/lib/plus-tenure.js, the site's file) — same reasoning as
  // paint-spec.js above: the months, the badge's steps and the English words; the
  // sub badge below and every surface that draws it read them, so this lands before.
  const plusTenurePath = join(SRC_DIR, 'lib', 'plus-tenure.js')
  if (existsSync(plusTenurePath)) {
    combined += `\n// --- lib/plus-tenure.js ---\n${stripExports(readFileSync(plusTenurePath, 'utf8'))}\n`
  }
  // the sub badge (src/lib/sub-badge.js) draws from plusTenureMonths above; name-marks-data.js, main-messages.js, cosmetics.js
  // and the cards call it
  combined += `\n// --- lib/sub-badge.js ---\n${stripExports(readFileSync(join(SRC_DIR, 'lib', 'sub-badge.js'), 'utf8'))}\n`

  // The badge catalogue (src/lib/badge-catalogue.js) — verbatim site copy, same
  // reasoning as plus-tenure above: only the overlay draws badge marks, and
  // multichat/badges.js (modules loop) reads badgeById, so it lands first.
  const badgeCataloguePath = join(SRC_DIR, 'lib', 'badge-catalogue.js')
  if (existsSync(badgeCataloguePath)) {
    combined += `\n// --- lib/badge-catalogue.js ---\n${stripExports(readFileSync(badgeCataloguePath, 'utf8'))}\n`
  }

  // The gifs tab's fetch layer — another verbatim site copy
  // (scripts/sync-site-copies.sh), multichat-only for the same reason as the
  // compiler: no other content script opens the picker. gifs.js calls
  // createGifSearch/nextGridIndex, so it must land before the modules loop.
  const gifSearchPath = join(SRC_DIR, 'lib', 'gif-search-remote.js')
  if (existsSync(gifSearchPath)) {
    combined += `\n// --- lib/gif-search-remote.js ---\n${stripExports(readFileSync(gifSearchPath, 'utf8'))}\n`
  }

  // The site's emote_refs builder — verbatim copy; social.js's feed post path
  // calls buildEmoteRefs/registerRemoteEmoteRef, so it lands before the modules.
  const emoteRefsPath = join(SRC_DIR, 'lib', 'emote-refs.js')
  if (existsSync(emoteRefsPath)) {
    combined += `\n// --- lib/emote-refs.js ---\n${stripExports(readFileSync(emoteRefsPath, 'utf8'))}\n`
  }
  // the shape the server stores a line's refs in ({p,id,a}), the site's own normaliser: a send ships that
  const refsWirePath = join(SRC_DIR, 'lib', 'emote-refs-normalize.js')
  combined += `\n// --- lib/emote-refs-normalize.js ---\n${stripExports(readFileSync(refsWirePath, 'utf8'))}\n`

  // The emote law (shared/emote-law.ts, byte copy of the site's) as one namespace object. Only when a
  // multichat module names it: unused it is ~10KB of nothing.
  if (lawIsUsed(__dirname)) combined += `\n// --- shared/emote-law.ts ---\n${emoteLawSource(__dirname)}\n`

  // A twitch gif-keyboard line's rules (src/lib/chat-gifs.js + shared/gif-links.ts, byte copies of the site's) as one
  // namespace: the validator a row draws through, the room event's parser and the held-event ledger. gif-lines.js and
  // main-messages.js name it, so it lands before the modules loop.
  combined += `\n// --- lib/chat-gifs.js + shared/gif-links.ts ---\n${chatGifsSource(__dirname)}\n`

  // The channels a tab holds (shared/tab-legs.ts, a byte copy of the site's) as one namespace: the legs of a tab, the
  // canonical `more`, the /m/ link's extra segments. tab-legs.js, layout-link.js and the send read it.
  combined += `\n// --- shared/tab-legs.ts ---\n${tabLegsSource(__dirname)}\n`

  // Your own slash commands (shared/user-commands.ts, a byte copy of the site's) as one namespace: the name and size
  // rules, the {1} {2+} {input} {channel} {user} expansion, the loop refusal. user-commands.js reads it.
  combined += `\n// --- shared/user-commands.ts ---\n${userCommandsSource(__dirname)}\n`
  // A person's own patterns (shared/user-regex.ts, a byte copy of the site's) as one namespace: the chat filter
  // rules, the search box and the alert editor run them here, never on the browser's own engine.
  combined += `\n// --- shared/user-regex.ts ---\n${userRegexSource(__dirname)}\n`

  // Which followed channels show their event lines (shared/follow-event-filters.ts, a byte copy of the site's) as one
  // namespace: what a click on a channel means, check all, a game added. The server applies the filter; the settings
  // manager (follow-events.js) only edits the two settings by these rules.
  combined += `\n// --- shared/follow-event-filters.ts ---\n${followEventFiltersSource(__dirname)}\n`

  // What a stream event says and which stored ones a reload brings back
  // (scripts/sync-site-copies.sh mirror of client/utils/stream-event-text.js).
  // main.js calls streamEventBody/REPLAY_WINDOW_MS from the realtime listeners
  // and the replay path, so it must land before the modules loop. It was once
  // only in checkScopeCollisions' lint list: the bundle shipped calling a
  // function it never defined, and every stream event threw.
  const streamEventTextPath = join(SRC_DIR, 'lib', 'stream-event-text.js')
  if (existsSync(streamEventTextPath)) {
    combined += `\n// --- lib/stream-event-text.js ---\n${stripExports(readFileSync(streamEventTextPath, 'utf8'))}\n`
  }

  // The one user-card model/renderer/formatter (scripts/sync-site-copies.sh
  // mirror of client/card/*.js) — card-time before card-model before
  // card-render, matching card-render.js's own `import ... from './card-time.js'`
  // (stripExports drops that import line; dependency order is what makes the
  // concatenated scope resolve it). tooltips.js (peek) and profile-card.js
  // (panel) call hsCardModel/hsCardHtml, so this must land before the modules
  // loop below.
  for (const mod of ['brand-tokens.js', 'card-time.js', 'card-model.js', 'card-render.js']) {
    const p = join(SRC_DIR, 'lib', mod)
    if (existsSync(p)) {
      combined += `\n// --- lib/${mod} ---\n${stripExports(readFileSync(p, 'utf8'))}\n`
    }
  }

  // animated-texture.js is the site's sprite rung, copied byte for byte (sync-site-copies.sh), so
  // it cannot be edited to fit this scope and is wrapped to get one instead: its top-level names
  // (frameNow, build, layout...) would collide with the lib above, and its one import — a logger —
  // is handed in. `log` is bootstrap.js's own (a hoisted declaration, so naming it here is safe)
  // and says nothing unless MC_DEBUG: a source that cannot be a strip falls back to its <img>
  // without a word, exactly once (the module remembers every refusal).
  combined += `\n// --- lib/animated-texture.js ---\n${scopeSiteModule(
    readFileSync(join(SRC_DIR, 'lib', 'animated-texture.js'), 'utf8'),
    'hsSpriteTexture',
    { logger: '{ warn: log, debug: log }' },
  )}\n`

  // picture-ready.js is the site's stand-in for a chip whose picture is still downloading (the emote's name until it
  // lands), copied byte for byte: its names (cards, readable...) are its own, so it is wrapped like animated-texture. No imports.
  combined += `\n// --- lib/picture-ready.js ---\n${scopeSiteModule(readFileSync(join(SRC_DIR, 'lib', 'picture-ready.js'), 'utf8'), 'hsPictureReady')}\n`

  // label-tip.js is the site's setting-label tip for a finger and a keyboard (a tap opens the explanation in the row), copied byte for
  // byte; pointer-kind.js says whether the last press was a finger. Both keep names (open, close...) of their own, so each is wrapped,
  // and label-tip reads pointer-kind through its scope. No other imports.
  combined += `\n// --- lib/pointer-kind.js ---\n${scopeSiteModule(readFileSync(join(SRC_DIR, 'lib', 'pointer-kind.js'), 'utf8'), 'hsPointerKind')}\n`
  combined += `\n// --- lib/label-tip.js ---\n${scopeSiteModule(readFileSync(join(SRC_DIR, 'lib', 'label-tip.js'), 'utf8'), 'hsLabelTip', { lastPointerWasTouch: 'hsPointerKind.lastPointerWasTouch' })}\n`

  // The colour theme engine (shared/theme.js, a byte copy of the site's): its names (rgb, mix, pure, fill,
  // luminance...) mean other things in this scope, so it is wrapped like animated-texture above. No imports.
  combined += `\n// --- shared/theme.js ---\n${scopeSiteModule(readFileSync(join(__dirname, 'shared', 'theme.js'), 'utf8'), 'hsTheme')}\n`

  const modules = CORE_MODULES
  for (const file of modules) {
    const filePath = join(mcDir, file)
    if (!existsSync(filePath)) continue
    let content = readFileSync(filePath, 'utf8')
    // styles.js holds no CSS — it's split into src/multichat/styles/*.css
    // fragments (so a stray backtick in a CSS comment can't silently terminate
    // the literal and break the bundle, as it killed v1.3.7). Concatenate the
    // fragments in filename order and re-embed as the css template literal here.
    if (file === 'styles.js') {
      const stylesDir = join(mcDir, 'styles')
      const cssFrags = readdirSync(stylesDir)
        .filter((f) => f.endsWith('.css'))
        .sort()
      if (!cssFrags.length) throw new Error('build: src/multichat/styles/ has no .css fragments')
      let cssBody = cssFrags.map((f) => readFileSync(join(stylesDir, f), 'utf8')).join('')
      // Packaged builds: minify the CSS here, at embed time — minifyDist's JS
      // pass can't touch string contents, so without this the shipped bundle
      // carries the full commented stylesheet (~437KB raw → ~215KB minified).
      // Dev builds stay unminified so greps against dist css keep working.
      if (shouldMinify) {
        // charset utf8: keep glyphs literal — the default ascii mode rewrites
        // them as \NN css escapes, which are illegal octal escapes inside the
        // JS template literal this css gets embedded into.
        cssBody = transformSync(cssBody, { loader: 'css', minify: true, charset: 'utf8' }).code
      }
      cssBody = escapeCssForTemplateLiteral(cssBody)
      if (!content.includes("'__HS_STYLES_BUNDLE__'")) {
        throw new Error('build: styles.js missing __HS_STYLES_BUNDLE__ placeholder')
      }
      // function replacement avoids $-pattern interpretation in the CSS
      content = content.replace("'__HS_STYLES_BUNDLE__'", () => `\`${cssBody}\``)
    }
    combined += `\n// --- multichat/${file} ---\n${stripExports(content)}\n`
  }

  combined += '// === END MULTICHAT MODULES ===\n\n'
  return combined
}

// Inject lib at top of content script
// Lib goes at IIFE scope, original content gets a nested block scope
// so const/let declarations (DEBUG, cleanup, etc.) don't conflict
// First line of a staged bundle that minifyDistFile must wrap + tree-shake.
const FLAT_MARK = '/*HS_FLAT*/'

function bundleContentScript(srcPath, lib, mcModules) {
  let content = readFileSync(srcPath, 'utf8')

  // Check if already has lib bundled (from previous build of src file)
  if (content.includes('=== HEATSYNC LIB')) {
    content = content.replace(/\/\/ === HEATSYNC LIB[\s\S]*?\/\/ === END HEATSYNC LIB ===\n\n/, '')
  }
  if (content.includes('=== MULTICHAT MODULES')) {
    content = content.replace(/\/\/ === MULTICHAT MODULES[\s\S]*?\/\/ === END MULTICHAT MODULES ===\n\n/, '')
  }

  // Strip the module's own IIFE wrapper so its top-level declarations merge
  // into the bundle's shared block scope.
  let body = content
  const closeRe = /\}\s*\)\s*\(\s*\)\s*;?\s*$/
  if (mcModules != null) {
    // MULTICHAT bundle ONLY. Sibling modules (input.js, emotes.js, …) are
    // concatenated alongside main.js and reference its globals, so main.js's
    // wrapper MUST be stripped or every global is scope-trapped → the whole
    // bundle throws "X is not defined" and chat never loads. main.js opens
    // with `;(() => {` (biome's ASI-guard semicolon + arrow form); the old
    // gate only matched a bare `(() =>`, so the `;` slipped it past the strip
    // — that was the long-standing chat-break. Tolerate the leading `;` here.
    const stripped = content
      .replace(/^\s*\/\*[\s\S]*?\*\/\s*/, '')
      .replace(/^[\s;]+/, '')
      .trim()
    if ((stripped.startsWith('(function') || stripped.startsWith('(()')) && closeRe.test(content.trimEnd())) {
      body = content.replace(/^[\s\S]*?\((?:function\s*\(\)|(?:\(\)\s*=>))\s*\{[\s\n]*(?:'use strict';?\s*)?/, '')
      body = body.replace(closeRe, '')
      // Bulletproof: if either end survived, globals stay scope-trapped and the
      // bundle throws at runtime. Fail the build loudly instead.
      if (closeRe.test(body.trimEnd()) || body.length === content.length) {
        throw new Error(`build: IIFE wrapper not fully stripped in ${srcPath} — globals would be scope-trapped`)
      }
    }
  } else {
    // STANDALONE content scripts (chat-injector, autocomplete-hook, …) are
    // self-contained and have always run as nested IIFEs inside the lib
    // wrapper — they have no sibling modules, so there is nothing to merge
    // scopes with, and stripping them changes their scope and breaks them.
    // Keep the original conservative gate verbatim (does NOT match `;(() =>`).
    const stripped = content.replace(/^\s*\/\*[\s\S]*?\*\/\s*/, '').trim()
    if (stripped.startsWith('(function()') || stripped.startsWith('(() =>')) {
      body = content.replace(/^[\s\S]*?\((?:function\s*\(\)|(?:\(\)\s*=>))\s*\{[\s\n]*(?:'use strict';?\s*)?/, '')
      body = body.replace(closeRe, '')
    }
  }

  // Build: IIFE > lib at outer scope > content in block scope
  // Multichat modules go before body: bootstrap.js declares cleanup/log first,
  // then modules declare their state + functions, then body has state + init()
  const modules = mcModules ? `${mcModules}\n` : ''
  // Cheer-popup short-circuit: if this window was opened by heatsync's cheer
  // launcher (via window.open with name 'hs-cheer-<channel>'), skip ALL
  // heatsync content scripts so the popup runs pure twitch — chat, gem icon,
  // cheer modal all work in their native UI without heatsync's overlay
  // covering anything. Cheermote echoes still arrive in the MAIN tab's
  // multichat through the IRC stream, so renderer still fires there.
  const cheerPopupGuard = `if (typeof window !== 'undefined' && typeof window.name === 'string' && window.name.indexOf('hs-cheer-') === 0) return;`
  if (shouldMinify) {
    // Tree-shake the lib: esbuild only drops unused declarations at the TOP
    // level of what it parses, and the lib sits inside the wrapper IIFE. So a
    // minified build stages the same code unwrapped (the cheer guard becomes
    // the wrapping condition instead of an early `return`) behind FLAT_MARK;
    // minifyDistFile then minifies + shakes + wraps it in ONE esbuild pass
    // (a separate shake pass costs more in renames than the shake saves).
    const flat = `${FLAT_MARK}\n${lib}\nif (!(typeof window !== 'undefined' && typeof window.name === 'string' && window.name.indexOf('hs-cheer-') === 0)) {\n${modules}${body}\n}`
    return flat.replaceAll('__HS_BUILD_STAMP__', BUILD_STAMP)
  }
  return `(function() {\n'use strict';\n${cheerPopupGuard}\n\n${lib}\n{\n${modules}${body}\n}\n})();`.replaceAll(
    '__HS_BUILD_STAMP__',
    BUILD_STAMP,
  )
}

// Build for a specific browser — into a STAGING dir, never the live one.
// dist/chrome is what a running Chromium has loaded as the unpacked ext; the
// old clean-then-repopulate flow left that dir torn (missing/half-written
// files) for the several seconds a build takes, and an MV3 service-worker
// restart landing inside that window reads a broken extension (see the
// 08-23/24 freeze incidents). Callers minify + syntax-check the staging dir,
// then swapDist() renames it into place — the live path is never torn.
function build(browser) {
  const finalDir = browser === 'chrome' ? CHROME_OUT : FIREFOX_OUT
  const outDir = `${finalDir}.staging`
  const manifestSrc = join(SRC_DIR, 'manifests', `${browser}.json`)

  // Clean and create output dir
  if (existsSync(outDir)) {
    rmSync(outDir, { recursive: true })
  }
  mkdirSync(outDir, { recursive: true })

  // Use Chrome source as base (it has the latest fixes)
  const chromeDir = join(__dirname, 'chrome')

  // Read lib
  const lib = readLib()
  const mcSrcPath = join(SRC_DIR, 'multichat', 'main.js')

  // Self-heal: build output that used to be written into chrome/ — retired
  // bundle names (multichat.js, multichat-{twitch,kick,youtube}.js) and, since
  // the bundles stopped being tracked, multichat-core.js, background.js and
  // the two emoji-data copies. Nothing reads them from chrome/; a stale copy
  // would only be scanned by the source guards as if it were source.
  for (const stale of [
    'multichat.js',
    'multichat-twitch.js',
    'multichat-kick.js',
    'multichat-youtube.js',
    'multichat-core.js',
    'background.js',
    'emoji-data.iso.js',
    'emoji-data.main.js',
  ]) {
    const p = join(chromeDir, stale)
    if (existsSync(p)) {
      rmSync(p)
      console.log(`  Removed stale chrome/${stale}`)
    }
  }

  // Emit the shared multichat core — one bundle, all platforms
  {
    const outFile = 'multichat-core.js'
    const bundled = bundleContentScript(mcSrcPath, lib, readMultichatModules())
    verifyBundleLibCalls(outFile, bundled)
    verifyBundleLoadOrder(outFile, bundled)
    writeFileSync(join(outDir, outFile), bundled)
    console.log(`  Bundled ${outFile}`)
  }

  // Bundle remaining content scripts (non-multichat)
  for (const file of CONTENT_SCRIPTS) {
    if (file.startsWith('multichat-')) continue // already handled above
    const srcPath = handSource(file)
    if (!existsSync(srcPath)) {
      console.log(`  Skip ${file} (not found)`)
      continue
    }
    // Slim lib per entry: core + only the lib files this script references
    // (LIB_EXTRAS). verifyLibSlim fails the build if the source drifts.
    const extras = LIB_EXTRAS[file] ?? []
    verifyLibSlim(file, readFileSync(srcPath, 'utf8'), extras)
    let libFor = readLib(extras)
    // content.js runs the chat filter rules on native rows: it carries the same engine the overlay does
    if (ENTRY_MODULES[file]?.includes('multichat/filter-rules.js'))
      libFor += `\n// --- shared/user-regex.ts ---\n${userRegexSource(__dirname)}\n`
    for (const mod of ENTRY_MODULES[file] ?? []) {
      libFor = `${libFor}\n// --- ${mod} ---\n${stripExports(readFileSync(join(SRC_DIR, mod), 'utf8'))}\n`
    }
    const bundled = bundleContentScript(srcPath, libFor, null)
    writeFileSync(join(outDir, file), bundled)
    console.log(`  Bundled ${file}`)
  }

  // Copy other files
  for (const file of COPY_FILES) {
    // the four that wear the theme get the base palette written in (themeBaseCss)
    if (THEME_BASE_FILES.has(file)) {
      const srcPath = handSource(file)
      if (existsSync(srcPath)) {
        const text = readFileSync(srcPath, 'utf8')
        const mark = file.endsWith('.js') ? "'__HS_THEME_BASE__'" : '/*__HS_THEME_BASE__*/'
        if (!text.includes(mark)) throw new Error(`build: ${file} is missing its ${mark} placeholder`)
        writeFileSync(
          join(outDir, file),
          text.replace(mark, () => (file.endsWith('.js') ? JSON.stringify(themeBaseCss()) : themeBaseCss())),
        )
      }
      continue
    }
    // background.js is generated from src/background/* (BG_PARTS); the rest are hand-written (js in src/content/, html/css in chrome/).
    if (file === 'background.js') {
      verifyBundleLibCalls(file, readBackgroundSource())
      verifyBundleLoadOrder(file, readBackgroundSource())
      writeFileSync(join(outDir, file), readBackgroundSource())
      continue
    }
    const srcPath = handSource(file)
    if (!existsSync(srcPath)) continue
    cpSync(srcPath, join(outDir, file))
  }
  console.log(`  Copied ${COPY_FILES.filter((f) => existsSync(handSource(f))).length} files`)

  // emoji-data.iso.js: byte-identical copy of emoji-data.js for ISOLATED-world
  // content_scripts entries. Chrome injects a given FILE once per frame — on
  // twitch, the MAIN-world registration of emoji-data.js (autocomplete-hook
  // block) wins that dedupe and every ISOLATED entry listing the same filename
  // is silently skipped, leaving EMOJI_DATA undefined in the multichat world
  // (all consumers are typeof-guarded, so emoji autocomplete just vanished —
  // no error). Distinct filename per world sidesteps the dedupe while keeping
  // the single-parse win that 43f297b's unbundling was after.
  const emojiSrc = join(SRC_DIR, 'data', 'emoji-data.js')
  cpSync(emojiSrc, join(outDir, 'emoji-data.iso.js'))
  // The source is src/data/emoji-data.js; both shipped copies are generated
  // into dist only, so the three can never disagree.

  // emoji-data.main.js: the PAGE-world copy (twitch only), cut to [name, emoji] —
  // all autocomplete-hook.js reads. It used to load emoji-data.js whole, so every
  // twitch page parsed the 118KB dataset twice. The source itself is not shipped:
  // src/data/emoji-data.js is what both copies are made from.
  const emojiMain = emojiPairsSource(readFileSync(emojiSrc, 'utf8'))
  writeFileSync(join(outDir, 'emoji-data.main.js'), emojiMain)

  // Copy assets
  for (const file of ASSETS) {
    const srcPath = join(chromeDir, file)
    if (!existsSync(srcPath)) continue
    cpSync(srcPath, join(outDir, file))
  }
  console.log(`  Copied ${ASSETS.length} assets`)

  // Copy manifest
  cpSync(manifestSrc, join(outDir, 'manifest.json'))
  // Also write to chrome/ so unpacked extension loads the updated manifest
  if (browser === 'chrome') {
    cpSync(manifestSrc, join(__dirname, 'chrome', 'manifest.json'))
  }
  console.log(`  Copied manifest (${browser})`)

  // Copy _locales
  const localesDir = join(SRC_DIR, '_locales')
  if (existsSync(localesDir)) {
    cpSync(localesDir, join(outDir, '_locales'), { recursive: true })
    cpSync(localesDir, join(chromeDir, '_locales'), { recursive: true })
    // src stays pretty for diffs and translators; a minified build ships
    // compact json — the indentation alone was ~1.2MB across 34 locales.
    // chrome/_locales is tracked: it is compact on every build, or a plain
    // (debug/e2e) build rewrites all 34 files as a 250k-line diff
    for (const dir of new Set(shouldMinify ? [outDir, chromeDir] : [chromeDir])) {
      for (const loc of readdirSync(join(dir, '_locales'))) {
        const f = join(dir, '_locales', loc, 'messages.json')
        if (existsSync(f)) writeFileSync(f, JSON.stringify(JSON.parse(readFileSync(f, 'utf8'))))
      }
    }
    console.log(`  Copied _locales`)
  }

  console.log(`✓ Built ${browser} → ${outDir}`)
  return outDir
}

// Atomically promote a finished staging dir to the live path. Two renames —
// the live dir is missing only for the microseconds between them, instead of
// the seconds a full rebuild takes. Any crash-leftover .old is reaped first.
function swapDist(stageDir, liveDir) {
  const old = `${liveDir}.old`
  if (existsSync(old)) rmSync(old, { recursive: true })
  if (existsSync(liveDir)) renameSync(liveDir, old)
  renameSync(stageDir, liveDir)
  rmSync(old, { recursive: true, force: true })
}

// Read version from chrome manifest (single source of truth)
function getVersion() {
  const manifest = JSON.parse(readFileSync(join(SRC_DIR, 'manifests', 'chrome.json'), 'utf8'))
  return manifest.version
}

// Run `node --check` over every JS file in the built output. Catches
// template-literal termination bugs (a CSS comment with a stray backtick
// killed v1.3.7 content.js silently). Hard-fails the build on first error.
function syntaxCheck(outDir, browser) {
  const files = readdirSync(outDir).filter((f) => f.endsWith('.js'))
  let failed = 0
  for (const f of files) {
    const p = join(outDir, f)
    try {
      execFileSync('node', ['--check', p], { stdio: 'pipe' })
    } catch (e) {
      failed++
      const stderr = (e.stderr || '').toString().split('\n').slice(0, 4).join('\n')
      console.error(`  x ${browser}/${f} parse error:\n${stderr}`)
    }
  }
  if (failed > 0) {
    throw new Error(`syntaxCheck: ${failed} file(s) failed to parse in ${browser} build`)
  }
  console.log(`  Syntax check: ${files.length} files clean`)
}

// Build a source zip suitable for AMO source-code review: every file this repo is
// made of (scripts/lib/tracked-files.mjs — tracked, plus new files git does not
// ignore), so an unpacked zip holds everything `bun install && bun run build.js
// firefox --package` reads: build.js's own imports (scripts/lib), shared/, the
// tests every build runs first, the configs. The hand-kept include list it
// replaced had no scripts/ or shared/, and build.js died on its first import
// inside the zip.
function buildSourceZip() {
  const version = getVersion()
  const zipName = `heatsync-source-${version}.zip`
  const zipPath = join(__dirname, 'dist', zipName)
  if (existsSync(zipPath)) rmSync(zipPath)

  const files = trackedFiles(__dirname)
  for (const need of [
    'build.js',
    'package.json',
    'bun.lock',
    'scripts/lib/tracked-files.mjs',
    'src',
    'shared',
    'tests',
  ]) {
    if (!files.some((f) => f === need || f.startsWith(`${need}/`))) {
      throw new Error(`buildSourceZip: ${need} is missing from the source list — the zip could not rebuild`)
    }
  }
  // -X: no uid/gid extras, so the same files zip the same on any machine. names on stdin (-@).
  execFileSync('zip', ['-q', '-X', zipPath, '-@'], {
    cwd: __dirname,
    input: files.join('\n'),
    stdio: ['pipe', 'inherit', 'inherit'],
  })
  console.log(`  ${zipName} (${files.length} files)`)
  return zipPath
}

// Zip a built extension directory
function packageBrowser(browser) {
  const version = getVersion()
  const outDir = browser === 'chrome' ? CHROME_OUT : FIREFOX_OUT
  const zipName = `heatsync-${browser}-${version}.zip`
  const zipPath = join(__dirname, 'dist', zipName)

  if (!existsSync(outDir)) {
    console.error(`  ✗ ${outDir} not found — build first`)
    process.exit(1)
  }

  // Remove old zip if exists
  if (existsSync(zipPath)) rmSync(zipPath)

  // Zip from inside the build dir so paths are relative
  execFileSync('zip', ['-r', zipPath, '.'], { cwd: outDir, stdio: 'inherit' })
  console.log(`  ${zipName}`)
  return zipPath
}

// Deploy zips to production server
function deploy() {
  const distDir = join(__dirname, 'dist')
  console.log('\nDeploying to server...')
  const zips = readdirSync(distDir)
    .filter((f) => f.startsWith('heatsync-') && f.endsWith('.zip'))
    .map((f) => join(distDir, f))
  if (zips.length === 0) {
    console.error('  no zips to deploy')
    return
  }
  execFileSync('rsync', ['-avz', '--chmod=F644,D755', ...zips, 'heatsync:/opt/heatsync/dist/downloads/'], {
    stdio: 'inherit',
  })
  console.log('Deployed')
}

// Minify a content script in place inside its dist dir.
// Preserves the IIFE wrapper; safe-mode flags so we don't break runtime semantics.
function minifyDistFile(outDir, file, extraDefines) {
  const path = join(outDir, file)
  if (!existsSync(path)) return
  let src = readFileSync(path, 'utf8')
  if (file === 'multichat-core.js') src = unbindDebugLog(src)
  const bgQuiet = file === 'background.js' ? unbindBgDebugLog(src) : null
  if (bgQuiet !== null) src = bgQuiet
  const flat = src.startsWith(FLAT_MARK)
  try {
    const result = transformSync(flat ? `"use strict";\n${src}` : src, {
      loader: 'js',
      minify: true,
      target: 'es2020',
      legalComments: 'none',
      keepNames: true, // helps stack traces in prod
      // a flat bundle has no wrapper of its own: esbuild's iife output is it,
      // and tree-shaking then sees the lib as top-level declarations.
      ...(flat ? { format: 'iife', treeShaking: true } : {}),
      ...(extraDefines ? { define: extraDefines } : {}),
      // see scripts/lib/debug-log.mjs
      ...(file === 'multichat-core.js' || bgQuiet !== null ? { pure: ['log'] } : {}),
    })
    let code = result.code
    if (file === 'multichat-core.js') code = rebindDebugLog(code)
    if (bgQuiet !== null) code = rebindBgDebugLog(code)
    writeFileSync(path, code)
  } catch (e) {
    // an unwrapped bundle left on disk would leak its lib into the page's world
    if (flat) throw new Error(`build: minify+shake of ${file} failed: ${e.message?.split('\n')[0]}`)
    console.warn(`  ⚠ minify ${file} skipped: ${e.message?.split('\n')[0]}`)
  }
}

function minifyDist(outDir) {
  // the two emoji files are written from emoji-data.js before this runs; they
  // are the only emoji files shipped, so minify them too (and both stay ASCII,
  // see the guard below)
  const targets = [
    ...CONTENT_SCRIPTS,
    ...COPY_FILES.filter((f) => f.endsWith('.js')),
    'emoji-data.iso.js',
    'emoji-data.main.js',
  ]
  let bytesBefore = 0,
    bytesAfter = 0
  for (const f of targets) {
    const p = join(outDir, f)
    if (!existsSync(p)) continue
    bytesBefore += readFileSync(p).length
    // __HS_DEV_BUILD__ → false in every minified (packaged/released/store) bundle,
    // so the nonce-less dev reload relaxation in content.js is dead-code-eliminated
    // for real users. Dev builds skip minify → the identifier stays undefined →
    // content.js's `typeof` guard treats it as dev-mode-on. Fail-closed: only the
    // packaged build path (which minifies) flips it off, and that's exactly the
    // store artifact.
    // (No __HS_HOST__ define anymore: multichat-core.js is one bundle for all
    // three platforms, so platform branches must survive to runtime.)
    minifyDistFile(outDir, f, { __HS_DEV_BUILD__: 'false' })
    bytesAfter += readFileSync(p).length
  }
  // Fail-closed: every shipped script is pure ASCII. One non-ASCII char makes
  // Chrome hold the WHOLE source as UTF-16 — multichat-core.js's 1.4MB became
  // 2.9MB in every tab, for four regex literals. esbuild escapes strings and
  // templates but leaves regex literals raw, so write those with \u escapes.
  for (const f of targets) {
    const p = join(outDir, f)
    if (!existsSync(p)) continue
    const at = readFileSync(p, 'utf8').search(/[^\x00-\x7f]/)
    if (at !== -1) {
      const src = readFileSync(p, 'utf8')
      throw new Error(
        `build: ${f} has a non-ASCII char after minify (…${src.slice(Math.max(0, at - 40), at + 10)}…) — escape it as \\uXXXX in the source regex`,
      )
    }
  }
  // Fail-closed: the nonce-less dev-reload relaxation MUST be compiled out of
  // every minified (packaged/store) build. minifyDistFile swallows esbuild
  // transform errors (warn + continue), so a failed fold would silently leave
  // the raw __HS_DEV_BUILD__ identifier in content.js → devBuild=true would ship
  // to real users. Refuse to build instead of risking it.
  for (const f of ['content.js', 'background.js']) {
    const p = join(outDir, f)
    if (existsSync(p) && readFileSync(p, 'utf8').includes('__HS_DEV_BUILD__')) {
      throw new Error(
        `build: ${f} still references __HS_DEV_BUILD__ after minify — dev-reload guard not folded; refusing to ship a build a page could reload`,
      )
    }
    if (existsSync(p) && readFileSync(p, 'utf8').includes('runtime.reload(')) {
      throw new Error(`build: ${f} still calls chrome.runtime.reload() after minify — the dev-only reload hook shipped`)
    }
  }
  // Fail-closed: the page-reachable hs-dbg-* diagnostic listeners (real authed
  // chat send via hs-dbg-test-send + private-state dumps) MUST be dead-code-
  // eliminated from every packaged multichat bundle. If the __HS_DEV_BUILD__ fold
  // failed, the sentinel string survives — refuse to ship rather than expose it.
  for (const f of targets) {
    const p = join(outDir, f)
    if (existsSync(p) && readFileSync(p, 'utf8').startsWith(FLAT_MARK)) {
      throw new Error(
        `build: ${f} is still an unwrapped staging bundle — not minified, would leak globals into the page`,
      )
    }
  }
  for (const f of ['multichat-core.js']) {
    const p = join(outDir, f)
    if (existsSync(p) && readFileSync(p, 'utf8').includes('hs-dbg-test-send')) {
      throw new Error(
        `build: ${f} still contains hs-dbg-test-send after minify — dev-only diagnostic listeners not stripped; refusing to ship a bundle that lets any page script send chat as the user`,
      )
    }
  }
  if (bytesBefore > 0) {
    const pct = ((1 - bytesAfter / bytesBefore) * 100).toFixed(1)
    console.log(
      `  Minified ${targets.length} files: ${(bytesBefore / 1024).toFixed(0)}KB → ${(bytesAfter / 1024).toFixed(0)}KB (${pct}% smaller)`,
    )
  }
}

// Main
const args = process.argv.slice(2)
const flags = new Set(args.filter((a) => a.startsWith('--')))
const targets = args.filter((a) => !a.startsWith('--'))
const target = targets[0] || null
const shouldPackage = flags.has('--package') || flags.has('--deploy')
const shouldDeploy = flags.has('--deploy')
const shouldMinify = flags.has('--minify') || shouldPackage || shouldDeploy
const shouldSource = flags.has('--source') || shouldPackage

// Zero-supply-chain gate: the extension ships hand-written vanilla JS with no
// runtime dependencies. Any runtime dep is a supply-chain attack surface, so
// fail the build to keep the invariant from silently regressing.
function checkNoRuntimeDeps() {
  const pkg = JSON.parse(readFileSync(join(__dirname, 'package.json'), 'utf8'))
  const deps = Object.keys(pkg.dependencies || {})
  if (deps.length) {
    throw new Error(
      `checkNoRuntimeDeps: ${deps.length} runtime dependency(ies) present (${deps.join(', ')}); extension ships zero runtime deps`,
    )
  }
  console.log('  Zero runtime dependencies ✓')
}

// No-dynamic-code gate: we ship no eval()/new Function(). Extension-page CSP
// blocks eval, but MAIN-world scripts run under the host page's CSP, so enforce
// it at build time too. Comments are stripped before scanning.
function checkNoDynamicCode() {
  const offenders = []
  const walk = (dir) => {
    for (const ent of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, ent.name)
      if (ent.isDirectory()) walk(p)
      else if (ent.name.endsWith('.js')) {
        const code = readFileSync(p, 'utf8')
          .replace(/\/\*[\s\S]*?\*\//g, '')
          .replace(/\/\/[^\n]*/g, '')
        if (/\beval\s*\(|\bnew\s+Function\s*\(/.test(code)) offenders.push(p)
      }
    }
  }
  for (const r of ['chrome', 'src']) {
    const root = join(__dirname, r)
    if (existsSync(root)) walk(root)
  }
  if (offenders.length) {
    throw new Error(`checkNoDynamicCode: dynamic code execution found in:\n  ${offenders.join('\n  ')}`)
  }
  console.log('  No eval()/new Function() ✓')
}

console.log('Building heatsync extension...\n')

// ── Pre-build gate ────────────────────────────────────────────────────────────
console.log('Pre-build checks:')
checkVersionSync()
checkManifestParity()
checkScopeCollisions()
checkMultichatCleanupBinding()
checkErrorReporterParity()
checkUiSyncBlocklistParity()
checkUserKeyParity()
checkReservedPathsParity()
checkEscapeHtmlCoverage()
checkNoRuntimeDeps()
checkNoDynamicCode()
runTests(args)
console.log()

// Settings-registry lint — duplicate keys, invalid defaults, sync-quota
// budget, UI_SYNC_BLOCKLIST mismatches. Hard-fails before any bundling.
{
  const { SETTINGS, lintSettings } = await import('./src/lib/settings-schema.js')
  const { UI_SYNC_BLOCKLIST } = await import('./src/lib/utils.js')
  const problems = lintSettings(UI_SYNC_BLOCKLIST)
  if (problems.length) {
    for (const p of problems) console.error(`  x settings-schema: ${p}`)
    throw new Error(`settings-schema lint: ${problems.length} problem(s)`)
  }
  console.log(`Settings registry: ${SETTINGS.length} entries clean`)
}

if (!target || target === 'chrome') {
  console.log('Chrome:')
  const stage = build('chrome')
  if (shouldMinify) minifyDist(stage)
  syntaxCheck(stage, 'chrome')
  swapDist(stage, CHROME_OUT)
}

if (!target || target === 'firefox') {
  console.log('\nFirefox:')
  const stage = build('firefox')
  if (shouldMinify) minifyDist(stage)
  syntaxCheck(stage, 'firefox')
  swapDist(stage, FIREFOX_OUT)
}

if (shouldPackage) {
  console.log('\nPackaging:')
  if (!target || target === 'chrome') packageBrowser('chrome')
  if (!target || target === 'firefox') packageBrowser('firefox')
}

if (shouldSource) {
  console.log('\nSource zip:')
  buildSourceZip()
}

// ── Post-build verification ────────────────────────────────────────────────
// Validate the freshly built dist/ (required files, manifest fields, version
// sync, CSP). Runs only on a full both-target build and when tests aren't
// skipped — single-target builds leave the other dist stale, which would fail
// the cross-target assertions. Gated env var ensures tests/build.test.js runs
// ONLY here, against fresh output (never recursive, never on stale dist).
if (!target && !(flags.has('--no-test') && !shouldPackage)) {
  console.log('\nPost-build verification:')
  try {
    execFileSync('bun', ['test', 'tests/build.test.js'], {
      stdio: 'inherit',
      cwd: __dirname,
      env: { ...process.env, HS_VERIFY_DIST: '1' },
    })
  } catch (_e) {
    throw new Error('post-build verification failed — dist output invalid')
  }
}

if (shouldDeploy) deploy()

console.log('\nDone!')
