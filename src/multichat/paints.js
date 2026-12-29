// HeatSync-native name paints — batch fetch + single injected stylesheet.
//
// Mirrors the site's client/chat/paint-cosmetics.js pipeline, adapted for the
// multichat overlay's IIFE/global-scope bundling (no ES module imports at
// runtime — see build.js's readMultichatModules, which embeds lib/paint-spec.js
// right before this file so compilePaintCss/hashPaintSpec/paintNeedsSpans
// are already free variables in this scope by the time these functions run).
//
// ID-SPACE SAFETY (read before touching call sites): paints are keyed by
// HEATSYNC-side ids, which live in per-platform NAMESPACES: bare numeric ids
// are twitch-space; kick-origin ids are `kick_<kickid>` (server migration 200,
// 2026-07-05). Kick and Twitch numeric ids COLLIDE (a kick numeric id can
// equal an unrelated twitch numeric id), so the guard here is structural, not a value check: the
// bare/raw platform-native id must NEVER reach queuePaintLookup — every id it
// receives must already be either a resolved twitch id or a `kick_`/`yt_`-
// prefixed namespaced id. The call sites, all correct:
//   1. queueMcCosmeticsLookup (cosmetics.js) — the same choke point 7TV cosmetics
//      uses. Twitch chatters reach it with their native twitch id (that IS
//      twitch-id-space). Kick chatters reach it only with a RESOLVED twitch
//      id (see flushYtNameLookups in cosmetics.js, which sets m.userId to
//      the linked twitch id returned by the 7TV youtube lookup) — never a
//      bare kick/yt id.
//   2. flushKickNameLookups (cosmetics.js) — mints `kick_` + the numeric kick
//      id returned by BG's get_kick_user_cosmetics and calls queuePaintLookup
//      directly with that namespaced string, bypassing queueMcCosmeticsLookup
//      entirely (that function is twitch-space only; sending it a `kick_` id
//      would misroute it into the 7TV/twitch cosmetics pipeline). The bare
//      numeric kick id from that response is used ONLY to build the
//      namespaced string — it never reaches queuePaintLookup on its own.
//   3. social.js's youtube_chat_message handler — mints `yt_` + the author's
//      UC… channel id directly off the incoming message (msg.authorChannelId)
//      and calls queuePaintLookup with that namespaced string as soon as the
//      message arrives, before any twitch-link resolution. This is why
//      flushYtNameLookups' own 7TV-cosmetics fallback (cosmetics.js) reuses
//      the exact same `yt_<UCid>` string as its mcUserCosmetics key instead
//      of minting a second namespace for the same identity.
//   4. hsNameQueue (name-style.js) — only ever handed ids hsNameUid already
//      namespaced, and routes twitch-space ones through call site 1.
//   5. invalidateHsCosmetics (below) — re-queues ids this pane already resolved.
// Do not add a call site without the same guarantee, and never widen any of
// the above to accept an unnamespaced platform-native id.
//
// Pipeline:
//   1. queuePaintLookup(uid) batches ids (debounced, <=50/batch) and asks the
//      BG service worker (fetch_paints) — content scripts never fetch
//      heatsync.org directly (Cloudflare edge 503s those; see fetch_recent_messages
//      in background.js for the exact reasoning).
//   2. compilePaintCss() once per distinct spec hash, appended to a single
//      <style id="hs-mc-paints"> sheet (never re-injected for a hash already
//      present — many users can and will share identical specs).
//   3. hsPaintRender(uid, rawText) is the single render-time helper every
//      username surface uses: returns null when no HS paint is cached (caller
//      keeps its existing 7TV/plain-color rendering), or { cls, html, splitAttr }
//      when one is — callers add `cls` to the element's class list and skip
//      any competing inline color/7TV-paint style (heatsync paint wins).

// content.js (native twitch/kick rows) shares this isolated world and paints
// with the same compiler instead of embedding its own ~90KB copy.
try {
  window.__hsPaintKit = {
    compilePaintCss,
    hashPaintSpec,
    paintNameHtmlFor,
    paintMarkupMode,
    paintPhaseNow,
    NAME_BOX_CLASS,
  }
} catch (_) {}

const HS_PAINT_CACHE_MAX = 500
const HS_PAINT_BATCH_SIZE = 50
// 2s window — was 100ms, which on a busy channel's chatter churn meant a
// fresh /api/paints request roughly every 100-120ms (HS_PAINT_BACKLOG_DELAY
// below) until the backlog drained: a real burst rate far above the ~1/s
// steady-state average, and most of it wasted on requests too small to
// justify their own round trip. 50 ids/2s is still well within TTL freshness
// budgets (paints don't change mid-stream) and cuts request volume sharply
// with no visible latency cost — a name paints in within 2s of first render,
// not 100ms.
const HS_PAINT_BATCH_DELAY = 2000
// The 2s is a spacing between requests, not a wait before the first: after a quiet spell
// (a refresh, a tab switch) the first batch goes out once this much of the burst has queued,
// so names paint at once instead of 2s late. Steady state keeps the 2s spacing.
const HS_PAINT_FIRST_DELAY = 60
let hsPaintLastFlushAt = 0
const hsPaintFlushDelay = () => Math.max(HS_PAINT_FIRST_DELAY, HS_PAINT_BATCH_DELAY - (Date.now() - hsPaintLastFlushAt))
// Mirrors MC_COSMETICS_PENDING_MAX (cosmetics.js) — a very busy/firehose channel
// can queue unique uids faster than the batch drain rate; cap so the pending
// Set can't grow unbounded between flushes.
const HS_PAINT_PENDING_MAX = 3000
// Backlog pacing. A firehose channel queues hundreds of distinct chatters, and
// a 500ms gap between batches left the tail of the queue waiting ~10s — names
// sat on their djb2 placeholder colour and paints "took forever to load". The
// API caches each uid 60s server-side, so 50 uids per 120ms is cheap and
// drains the same backlog ~3x faster.
const HS_PAINT_BACKLOG_DELAY = 120

const hsPaintCache = new Map() // uid -> { spec: object|null, hash: string|null }
// ── WHY THESE CACHES EXPIRE ──────────────────────────────────────────────
// They used to be permanent: once a uid resolved, this pane never asked again.
// background.js's own paint cache has a 60s TTL, but that never helped —
// the pane short-circuits before it ever reaches the service worker.
//
// `cosmetic:changed` covers a user EDITING a paint. Two cases have no write to
// announce:
//
//   1. ENTITLEMENT LAPSE. A paint (and the Plus tenure token) renders only
//      while its owner is Plus — GET /api/paints re-checks that on every read.
//      Nobody writes anything when a subscription simply expires, so the
//      server stopped serving it while the overlay kept painting it, on that
//      user's NEW messages too. A permanent cache turns a paid, time-limited
//      perk into a permanent one for anyone who leaves a tab open.
//   2. A MISSED PUSH. A pane whose service worker socket dropped never sees
//      the broadcasts it was away for.
const HS_COSMETIC_TTL = 5 * 60 * 1000
const hsResolvedAt = new Map() // uid -> ms at last successful resolve

/** Has this uid been resolved recently enough to trust without asking again? */
function isHsCosmeticFresh(uid) {
  const at = hsResolvedAt.get(uid)
  return at !== undefined && Date.now() - at < HS_COSMETIC_TTL
}

/**
 * Mark uids for re-resolution on their next render, WITHOUT dropping what we
 * have — the name keeps its current paint until the new answer lands instead
 * of flashing unpainted, and the flush can still see the previous hash to
 * decide whether anything actually changed.
 */
function markHsCosmeticsStale(uids) {
  for (const id of uids) hsResolvedAt.delete(id)
}

/** Test seam: the freshness predicate is internal, but its behaviour is the
 *  whole point of the TTL and deserves to be asserted directly. */
function isHsCosmeticFreshForTests(uid) {
  return isHsCosmeticFresh(uid)
}

/** Everything cached is suspect — used when the socket reconnects. */
function markAllHsCosmeticsStale() {
  hsResolvedAt.clear()
}
const hsPaintInjectedHashes = new Set()
/** hash -> its <style> node, so a rule can be dropped without touching others. */
const hsPaintRuleNodes = new Map()
/** hash -> the spec its rule was compiled from, so the rule can be drawn again when paint motion is switched. */
const hsPaintRuleSpecs = new Map()
/** `hsp-<hash>` class -> how its composited `fill` mounts (see the runtime
 * section below), so the mask sweep knows which painted names are worth
 * building letterforms for. Cleared per-hash alongside hsPaintRuleNodes —
 * mirrors the site's compositedPaintClasses (client/chat/paint-cosmetics.js). */
const hsCompositedPaintClasses = new Map()
/** The legacy paint-slot fill's composited form (pre-`fill`-block sweeps —
 * pan/conic/hue/pulse/glint/stripes/stardust): one box per glyph, masked per
 * glyph. A `fill` spec (compositedFillPlan) says its own shape instead. */
const HS_LEGACY_FILL_PLAN = { mode: 'glyph', layers: 1, wrapper: false, legacy: true }
const hsPaintPending = new Set()
// Priority lane — the viewer's OWN identities (primeSelfHsCosmetics). Drained
// before hsPaintPending and exempt from HS_PAINT_PENDING_MAX: plain FIFO left
// your own name unpainted behind every stranger in the channel, and once the
// pending cap was hit your uid was dropped outright.
const hsPaintPriority = new Set()
let hsPaintBatchTimer = null
let hsPaintSheetEl = null

// ── plus tenure (the sub badge before an active Plus member's name) ─────────
// Rides the same /api/paints batch (server now returns a `plus` map of
// per-id ISO plus_since). Identity signal, not a cosmetic — resolves
// regardless of the showNamePaints setting, mirrors queueNameColorLookup's
// un-gated queueing below. See lib/sub-badge.js for the badge itself.
const hsPlusCache = new Map() // uid -> ISO plus_since string | null (cached-negative)

// ── picked name colour (users.color) ────────────────────────────────────────
// Rides the same /api/paints batch (server now returns a `colors` map). Applied
// to youtube + kick names ONLY — never twitch, whose custom name colour is the
// prime/turbo paid perk (overriding it would free-trump twitch's model, same
// reasoning as not free-trumping 7TV's paid paints). A resolved HS paint still
// wins over any colour. Youtube (no native colour) also gets a deterministic
// djb2 palette colour at render time so its names aren't monochrome red.
const hsColorCache = new Map() // uid (yt_<UCid> / kick_<id>) -> "#RRGGBB" | null

// djb2 → palette. MUST stay byte-identical to the website
// (client/utils/color-utils.js usernameColor + server chat-log-permalinks.ts)
// so a chatter is the same colour in the extension, on heatsync.org, and on
// SSR /search/logs pages.
const HS_USERNAME_PALETTE = [
  '#ff7a7a',
  '#ff9d4d',
  '#ffd24d',
  '#b3e833',
  '#5fd75f',
  '#33d9b2',
  '#5fbfd7',
  '#69a8ff',
  '#a675ff',
  '#d76bcb',
  '#ff6e9c',
  '#ff8fc0',
  '#e57373',
  '#f0a23a',
  '#7bc46c',
]
function hsUsernameColor(username) {
  let h = 5381
  const s = String(username || '').toLowerCase()
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0
  return HS_USERNAME_PALETTE[Math.abs(h) % HS_USERNAME_PALETTE.length]
}

/**
 * The last rung of the name-colour ladder (the site's resolveNameColor): a twitch or kick chatter who
 * never set a colour (46% of twitch lines) is given the palette colour for their login, the same one
 * heatsync.org and the desktop app draw, instead of flat white / kick green. A colour they did set,
 * a picked colour and a paint all arrive here already resolved and win.
 * @param {string} plat 'twitch' | 'kick' | 'yt' | ...
 * @param {string} colour the colour resolved so far ('' = none)
 * @param {string} name the login (or name) to hash
 */
function hsRowNameColour(plat, colour, name) {
  if (colour && HS_COLOUR_RE.test(String(colour).trim())) return colour
  return plat === 'twitch' || plat === 'kick' ? hsUsernameColor(name) : colour
}

const HS_COLOUR_RE = /^#([0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/
const HS_HEX_RE = /^#[0-9a-fA-F]{6}$/
function setHsColorEntry(uid, color) {
  if (!hsColorCache.has(uid)) evictOldestPaintEntry(hsColorCache, HS_PAINT_CACHE_MAX)
  // Validate here so every cached colour is a safe #RRGGBB — callers can then
  // apply it to style.color without re-sanitizing (sanitizeColor is scoped to
  // main.js and not reachable from cosmetics.js).
  hsColorCache.set(uid, typeof color === 'string' && HS_HEX_RE.test(color) ? color : null)
}

/** @returns {string|null} the user's picked #hex colour, or null if none / not
 * yet resolved. Callers treat null as "no picked colour". */
function getHsPickedColor(uid) {
  return hsColorCache.get(uid) ?? null
}

function setHsPlusEntry(uid, since) {
  if (!hsPlusCache.has(uid)) evictOldestPaintEntry(hsPlusCache, HS_PAINT_CACHE_MAX)
  hsPlusCache.set(uid, since || null)
}

/** @returns {string|undefined|null} ISO plus_since if `uid` is an active Plus
 * member, null if looked-up-and-not, undefined if not yet looked up. Callers
 * use undefined to decide whether to trigger an async lookup (queuePlusTenureLookup). */
function getHsPlusTenureSince(uid) {
  if (!hsPlusCache.has(uid)) return undefined
  return hsPlusCache.get(uid)
}

// ── pure helpers (unit-testable without DOM/network) ────────────────────────

/**
 * Evict the oldest entry from `map` if it is at/over `max` capacity.
 * Map iteration order is insertion order, so `.keys().next()` is oldest.
 */
function evictOldestPaintEntry(map, max) {
  if (map.size >= max) {
    const oldest = map.keys().next().value
    if (oldest !== undefined) map.delete(oldest)
  }
}

/**
 * Split `queue` (a Set/iterable of ids) into the next batch (<=batchSize,
 * newest-queued first — the user is looking at the bottom of the buffer, so
 * the visible viewport resolves before off-screen/scrolled-away chatters,
 * mirroring flushMcCosmeticsBatch's drain order) and the remainder. Pure —
 * does not mutate the input.
 */
function partitionPaintBatch(queue, batchSize) {
  const all = [...queue]
  return { batch: all.slice(-batchSize), rest: all.slice(0, Math.max(0, all.length - batchSize)) }
}

/**
 * THE MARKUP COMES FROM THE MIRRORED COMPILER, NOT FROM A COPY OF IT.
 *
 * A local re-implementation of paintNameHtmlFor once lived here, because the
 * ext bundle escapes through its own escapeHtml. It had already been caught
 * missing the `+N` plane-box suffix; then the site gave the name its own box
 * (`.hs-name`) and moved EVERY compiled rule onto `.hsp-<hash>>.hs-name`, and
 * the copy — which never emitted that box — stopped matching a single one of
 * its own rules: every heatsync name paint in the extension rendered as plain
 * text.
 *
 * lib/paint-spec.js is mirrored from the site BYTE FOR BYTE and is already in
 * scope here (build.js embeds it ahead of this file), so the function that
 * emits the markup and the function that compiles the CSS against it are
 * the same pair the site runs. A copy of a contract is a copy that drifts; the
 * parity test fences lib/ and would not have covered a copy in this file.
 */
function hsPaintNameHtml(rawText, spec) {
  return paintNameHtmlFor(rawText, paintMarkupMode(spec))
}

// ── settings gate (guarded — this module is imported standalone in tests) ───

function hsPaintsEnabled() {
  if (typeof getSetting !== 'function') return true
  return getSetting('showNamePaints') !== false
}

// ── stylesheet management ────────────────────────────────────────────────────

// ── hover chip ──────────────────────────────────────────────────────────────
// The chip's overrides for names matched by `sel` (`:hover`, or the echo below).
// background-clip goes back to border-box (was `text`, see compilePaintCss) so
// `color` fills solid; `transform:none !important` beats animation-applied
// transforms, so a letter wave or coin spin sits flat. Scene layers (pseudo
// plates, the `> i` planes of lib/scene-spec.js planeRules) and composited fill
// boxes (lib/fill-layers.js) are hidden, not removed, so their animations keep
// their place on the clock.
function hsChipRules(sel) {
  const at = `[class*="hsp-"]${sel}`
  return (
    `${at},${at} span{background:#fff !important;-webkit-background-clip:border-box !important;background-clip:border-box !important;color:#000 !important;-webkit-text-fill-color:#000 !important;transform:none !important;opacity:1 !important;text-shadow:none !important;filter:none !important;}` +
    `${at}::before,${at}::after,${at}>i,${at} .hs-name i{visibility:hidden !important;}` +
    `${at} .hs-name,${at} .hs-name span{-webkit-mask-image:none !important;mask-image:none !important;}`
  )
}

// Hovering one painted name chips every copy of it, by writing ONE rule that
// matches its paint class (and its username where the copy carries one; a
// mention chip has none). One style write, no per-copy work: the old echo
// classed every visible copy and re-seeked their animations on release.
let hsPaintEchoEl = null
let hsPaintEchoKey = ''

function hsPaintEchoFor(el) {
  const cls = [...el.classList].find((c) => c.startsWith('hsp-'))
  if (!cls || typeof CSS === 'undefined') return ''
  const name = (el.dataset?.username || '').toLowerCase()
  const same = `.${CSS.escape(cls)}`
  return name ? `${same}:is([data-username="${CSS.escape(name)}" i],:not([data-username]))` : same
}

function setHsPaintEcho(key) {
  if (key === hsPaintEchoKey) return
  hsPaintEchoKey = key
  if (!hsPaintEchoEl) {
    if (!key) return
    hsPaintEchoEl = document.createElement('style')
    const tracked =
      typeof cleanup !== 'undefined' && cleanup.trackNode ? cleanup.trackNode(hsPaintEchoEl) : hsPaintEchoEl
    document.head.appendChild(tracked)
  }
  hsPaintEchoEl.textContent = key ? `@media (hover: hover){${hsChipRules(key)}}` : ''
}

function installHsPaintEcho() {
  if (typeof document.addEventListener !== 'function') return
  const on = (type, fn) => {
    if (typeof cleanup !== 'undefined' && typeof cleanup.addEventListener === 'function') {
      cleanup.addEventListener(document, type, fn, { passive: true })
    } else document.addEventListener(type, fn, { passive: true })
  }
  on('mouseover', (e) => {
    const t = e.target instanceof Element ? e.target.closest('[class*="hsp-"]') : null
    setHsPaintEcho(t ? hsPaintEchoFor(t) : '')
  })
  on('mouseout', (e) => {
    if (!(e.relatedTarget instanceof Element) || !e.relatedTarget.closest('[class*="hsp-"]')) setHsPaintEcho('')
  })
}

function ensureHsPaintSheet() {
  if (hsPaintSheetEl?.isConnected) return hsPaintSheetEl
  hsPaintSheetEl = document.getElementById('hs-mc-paints')
  if (!hsPaintSheetEl) {
    hsPaintSheetEl = document.createElement('style')
    hsPaintSheetEl.id = 'hs-mc-paints'
    // Single kill-switch: every hsp_* animation pauses when the user turns
    // paint motion off, regardless of how many per-hash rules get appended.
    //
    // Gated on the animatePaints SETTING, not prefers-reduced-motion — the same
    // call already made for emote modifiers (see 10-emotes.css). A paint is
    // content its owner chose and paid for, and the media query is a browser
    // flag, not a per-site preference: a chromium run with
    // --force-prefers-reduced-motion made this rule permanently true, so EVERY
    // paint on the page froze at frame 0 forever with no setting that could
    // turn it back on. Measured on a live channel: 50 animated layers, all 50
    // paused. That also parked each paint's top scene layer (::after,
    // z-index:1) as a static sprite sitting ON the glyphs, which is what read
    // as "the username is blurry / not bitmap" — the layer is meant to sweep
    // past, not sit there.
    //
    // animation-delay:0s too: paints are paused-not-removed, and the phase-lock
    // delay (--hsp-t fold, see lib/paint-spec.js syncDelayCalc) would otherwise
    // freeze each copy at a different mid-cycle pose — zeroing it pins every
    // paused paint at frame 0.
    hsPaintSheetEl.textContent =
      'html[data-hs-paint-anim="never"] [class*="hsp-"],html[data-hs-paint-anim="never"] [class*="hsp-"] *,html[data-hs-paint-anim="never"] [class*="hsp-"]::before,html[data-hs-paint-anim="never"] [class*="hsp-"]::after{animation-play-state:paused !important;animation-delay:0s !important;}' +
      // Hover: the plain white/black chip (hsChipRules), drawn by overrides
      // alone — the paint's animations keep running underneath, nothing is
      // paused, removed or recreated, so there is no phase to resync. Freezing
      // used to pause, rebuild and re-seek every copy in the mouseout task:
      // ~1s main-thread stall with a dozen scene paints on screen.
      // (hover: hover): a real pointer only — a tap sticks :hover until the next
      // tap, which left a phone's tapped name as a plain chip (the site's rule).
      `@media (hover: hover){${hsChipRules(':hover')}}` +
      // Off-screen paints stop animating. Measured on the site with the same
      // compiler (scripts/paint-perf.mjs there): the cost of a scene is purely
      // how MANY names animate at once — a full pane of STATIC scene holds
      // 60fps, 250 animating ones is ~20. Multichat is the densest surface
      // there is, two or three panes of 100 rows side by side, so it needs the
      // gate more than the site does.
      //
      // `hs-mc-idle`, deliberately outside the `hsp-` namespace: getHsPaintClass
      // identifies a paint by that prefix, so a marker inside it would make an
      // unpainted name read as painted.
      '.hs-mc-idle,.hs-mc-idle *,.hs-mc-idle::before,.hs-mc-idle::after{animation-play-state:paused !important;}'
    const tracked =
      typeof cleanup !== 'undefined' && cleanup.trackNode ? cleanup.trackNode(hsPaintSheetEl) : hsPaintSheetEl
    document.head.appendChild(tracked)
    installHsPaintEcho()
  }
  return hsPaintSheetEl
}

/** One paint's rule. `still` (animatePaints = never) is the site's own still compile
 * (showNamePaints 'static'): no effect runs, the scene sits at its rest. Pausing the
 * moving rule instead stopped a swing on its first keyframe, a tilted name. */
function compileHsPaintRule(spec, hash, still) {
  return compilePaintCss(spec, `.hsp-${hash}`, { hash, static: still })
}

/** The motion switch moved: draw every rule already on the page in the mode now in force.
 * A rule already in that mode is not touched. */
function refreshHsPaintMotion() {
  const still = hsPaintAnimOff()
  for (const [hash, node] of hsPaintRuleNodes) {
    if ((node.dataset.hsStill === '1') === still) continue
    const spec = hsPaintRuleSpecs.get(hash)
    const css = spec && compileHsPaintRule(spec, hash, still)
    if (!css) continue
    node.textContent = css
    if (still) node.dataset.hsStill = '1'
    else delete node.dataset.hsStill
  }
}

/**
 * Compile + append the CSS for `hash` if not already present. Idempotent.
 *
 * One <style> node per paint, not one shared sheet appended to with
 * `textContent +=`. That append read the whole sheet into a JS string,
 * concatenated, and wrote it back — a full re-serialize and CSS reparse of
 * every paint seen so far, on each new one, so the cost grew with the square of
 * the number of distinct paints in a channel. It also had no way back out: the
 * sheet only ever grew, while hsPaintCache LRU-evicts at HS_PAINT_CACHE_MAX, so
 * the CSS outlived the cache that described it.
 *
 * Per-hash nodes make an insert cost only its own rule and make eviction a node
 * removal. They are appended after the base sheet, so a per-paint rule still
 * wins an !important tie against the hover/pause rules exactly as before.
 */
function ensureHsPaintRule(spec, hash) {
  if (hsPaintInjectedHashes.has(hash)) return
  ensureHsPaintSheet()
  const still = hsPaintAnimOff()
  const css = compileHsPaintRule(spec, hash, still)
  if (!css) return
  const node = document.createElement('style')
  node.dataset.hsPaint = hash
  if (still) node.dataset.hsStill = '1'
  node.textContent = css
  document.head.appendChild(typeof cleanup !== 'undefined' && cleanup.trackNode ? cleanup.trackNode(node) : node)
  hsPaintRuleNodes.set(hash, node)
  hsPaintRuleSpecs.set(hash, spec)
  hsPaintInjectedHashes.add(hash)
  // Whether this paint got a composited fill is a property of what the
  // compiler actually emitted — asking the spec again would be a second
  // opinion that could drift from the CSS just injected. Read once, per hash.
  // Guarded like MAX_ANIMATED_LAYERS below: these are bundle-scope free
  // variables (readMultichatModules embeds lib/fill-layers.js + glyph-mask.js
  // ahead of this file), absent from a standalone-module test that hasn't
  // stubbed them — the honest degradation there is no composited plan, same
  // as today's behaviour, not a ReferenceError.
  const plan =
    (typeof compositedFillPlan === 'function' && compositedFillPlan(spec)) ||
    (typeof compiledCssHasCompositedFill === 'function' && compiledCssHasCompositedFill(css)
      ? HS_LEGACY_FILL_PLAN
      : null)
  if (plan) hsCompositedPaintClasses.set(`hsp-${hash}`, plan)
}

/** Drop the rule for `hash` — but only once no cached uid still wants it.
 * Several uids share a hash whenever they wear the same paint, so evicting one
 * of them must not un-style the others. The scan is bounded by the cache cap
 * and only runs on eviction. */
function dropHsPaintRule(hash) {
  if (!hash || !hsPaintInjectedHashes.has(hash)) return
  for (const e of hsPaintCache.values()) if (e?.hash === hash) return
  const node = hsPaintRuleNodes.get(hash)
  if (node?.parentNode) node.parentNode.removeChild(node)
  hsPaintRuleNodes.delete(hash)
  hsPaintRuleSpecs.delete(hash)
  hsPaintInjectedHashes.delete(hash)
  hsCompositedPaintClasses.delete(`hsp-${hash}`)
}

// A name already on screen wears its paint class for as long as its row lives (up to the scrollback,
// in any tab), long after its uid has left the 500-entry cache below. Dropping the rule with the uid
// left that row unstyled: paints dropped off names on any chat with more than 500 chatters. The rules
// are bounded on their own, by a count well past what a tab shows; a uid that speaks again re-injects.
const HS_PAINT_RULE_MAX = 1500

/** Evict the oldest paint cache entry; its rule stays until the rule cap (see above). */
function evictOldestHsPaintEntry() {
  if (hsPaintCache.size < HS_PAINT_CACHE_MAX) return
  const oldest = hsPaintCache.keys().next().value
  if (oldest === undefined) return
  hsPaintCache.delete(oldest)
  // oldest rule first (Map order); a rule some cached uid still wears is skipped by dropHsPaintRule
  if (hsPaintRuleNodes.size <= HS_PAINT_RULE_MAX) return
  for (const hash of [...hsPaintRuleNodes.keys()]) {
    if (hsPaintRuleNodes.size <= HS_PAINT_RULE_MAX) break
    dropHsPaintRule(hash)
  }
}

/** Toggle-off hygiene: drop the injected sheet + hash tracking so a later
 * toggle-on recompiles clean rather than leaving stale/duplicate CSS. Cache
 * entries (spec/hash per uid) are kept — no need to re-fetch, only re-inject. */
function clearHsPaintSheet() {
  if (hsPaintSheetEl?.parentNode) hsPaintSheetEl.parentNode.removeChild(hsPaintSheetEl)
  hsPaintSheetEl = null
  for (const node of hsPaintRuleNodes.values()) {
    if (node?.parentNode) node.parentNode.removeChild(node)
  }
  hsPaintRuleNodes.clear()
  hsPaintRuleSpecs.clear()
  hsPaintInjectedHashes.clear()
  hsCompositedPaintClasses.clear()
}

// Toggle-on recovery: rebuild the sheet from every cached spec. clearHsPaintSheet
// dropped the rules but kept the cache (and rows still carry the hsp-<hash> class
// via getHsPaintClass), so without re-injecting, painted names render UNSTYLED
// after off->on until a fresh fetch — which never comes for already-cached uids.
function reinjectHsPaintSheet() {
  for (const entry of hsPaintCache.values()) {
    if (entry?.spec && entry.hash) ensureHsPaintRule(entry.spec, entry.hash)
  }
}

// ── public cache API ─────────────────────────────────────────────────────────

// ── per-user paint hide (viewer-side) ───────────────────────────────────────
// Same key + shape as heatsync.org's hiddenPaintUsers (synced array of paint
// uids — twitch/heatsync ids as-is, kick_/yt_ namespaced), so the list
// follows the account through the ui-state channel. Gated inside
// getHsPaintClass/getHsPaintSpec — the only two reads any renderer makes — so
// a hidden user's name falls back to its platform colour everywhere at once.

function isHsPaintHiddenForUser(userId) {
  if (!userId || typeof getSetting !== 'function') return false
  const hidden = getSetting('hiddenPaintUsers')
  return Array.isArray(hidden) && hidden.includes(userId)
}

/** Flip the hide for `userId`; returns the new hidden state. */
function toggleHsPaintHidden(userId) {
  if (!userId || typeof getSetting !== 'function') return false
  const stored = getSetting('hiddenPaintUsers')
  const list = Array.isArray(stored) ? [...stored] : []
  const at = list.indexOf(userId)
  if (at === -1) list.push(userId)
  else list.splice(at, 1)
  setSetting('hiddenPaintUsers', list)
  // Strip or re-apply on the rows already on screen (a uid with no readable
  // paint is stripped by the in-place pass), instead of waiting for new rows.
  if (typeof updateHsPaintsInPlace === 'function') updateHsPaintsInPlace([userId])
  return at === -1
}

/** The paint uid a chat row's name is (or would be) painted with: the
 * twitch-space uid first, the kick_/yt_ namespaced one as fallback — the same
 * precedence buildMessageDiv renders with. Only uids that have a paint. */
function hsPaintUidOfMsg(m) {
  if (!m) return null
  const own = (m.platform === 'kick' ? m._uidTwitch : m.userId) || ''
  for (const uid of [own, m.hsPaintUid]) {
    if (uid && hsPaintCache.get(uid)?.spec) return uid
  }
  return null
}

/** @returns {string} the `hsp-<hash>` class to add to the element, or '' if none. */
function getHsPaintClass(userId) {
  if (!hsPaintsEnabled() || isHsPaintHiddenForUser(userId)) return ''
  const entry = hsPaintCache.get(userId)
  if (!entry?.hash) return ''
  return `hsp-${String(entry.hash).replace(/[^a-z0-9]/gi, '')}`
}

/** @returns {object|null} the raw validated spec (for paintNeedsSpans checks). */
function getHsPaintSpec(userId) {
  if (!hsPaintsEnabled() || isHsPaintHiddenForUser(userId)) return null
  return hsPaintCache.get(userId)?.spec ?? null
}

/** True if `userId` has a resolved (non-null) HeatSync paint right now. Used
 * by the 7TV cosmetics path to yield precedence — a HeatSync paint is the
 * user's own choice on our platform and always wins over their 7TV paint. */
function hasResolvedHsPaint(userId) {
  return !!getHsPaintSpec(userId)
}

/** True when the cache holds nothing for `userId` (evicted past 500 chatters, never answered) — as opposed to
 * knowing they wear no paint. A name on screen outlives its entry, so absent is not "gone". */
function hsPaintLeftCache(userId) {
  return hsPaintsEnabled() && !hsPaintCache.has(userId)
}

function setHsPaintEntry(userId, spec) {
  // hsResolvedAt shadows hsPaintCache, so it is pruned on the same beat —
  // otherwise it outgrows the LRU it describes over a long session.
  if (hsResolvedAt.size > HS_PAINT_CACHE_MAX) evictOldestPaintEntry(hsResolvedAt, HS_PAINT_CACHE_MAX)
  if (!spec) {
    if (!hsPaintCache.has(userId)) evictOldestHsPaintEntry()
    hsPaintCache.set(userId, { spec: null, hash: null })
    return
  }
  // A saved paint renders as its fill upgrade (renderSpecOf) wherever the
  // composited runtime can actually mount it — moving on the compositor
  // instead of in steps() — but only there: without the runtime an upgraded
  // fill is its own still rest frame, and the legacy clip-text at least moves.
  // Mirrors the site's setPaintEntry (client/chat/paint-cosmetics.js).
  const shown = canCompositeHsFills() && typeof renderSpecOf === 'function' ? renderSpecOf(spec) : spec
  const hash = hashPaintSpec(shown)
  ensureHsPaintRule(shown, hash)
  if (!hsPaintCache.has(userId)) evictOldestHsPaintEntry()
  hsPaintCache.set(userId, { spec: shown, hash })
}

// ── survive a refresh ────────────────────────────────────────────────────────
// Everything above is in-memory, so a refresh redrew every name plain and then
// painted them as the first batch answered. The answers are saved (newest 300 of
// each kind, 7 days) and put back before the first row renders. They are NOT marked
// fresh (hsResolvedAt stays empty), so each uid still re-resolves on first sight: the
// saved paint is what shows until the server's answer lands, and a paint that went
// away (cleared, Plus lapsed) comes off through the usual changed-hash path.
const HS_PERSIST_KEY = 'hs_cosmetics_v1'
const HS_PERSIST_MAX = 300
const HS_PERSIST_TTL = 7 * 24 * 60 * 60 * 1000
const hsRawSpecs = new Map() // uid -> the spec exactly as the server sent it (positives only)
let hsPersistTimer = null

function scheduleHsCosmeticSave() {
  if (hsPersistTimer) return
  hsPersistTimer = cleanup.setPageTimeout(() => {
    hsPersistTimer = null
    const newest = (m, keep) => [...m].filter(keep).slice(-HS_PERSIST_MAX)
    const blob = {
      at: Date.now(),
      paints: newest(hsRawSpecs, ([, v]) => !!v),
      colors: newest(hsColorCache, ([, v]) => !!v),
      plus: newest(hsPlusCache, ([, v]) => !!v),
      badges: newest(hsBadgeCache, ([, v]) => !!v),
    }
    try {
      browser.storage.local.set({ [HS_PERSIST_KEY]: blob }).catch(() => {})
    } catch (_) {}
  }, 3000)
}

async function hydrateHsCosmetics() {
  try {
    const blob = (await browser.storage.local.get(HS_PERSIST_KEY))?.[HS_PERSIST_KEY]
    if (!blob || Date.now() - (blob.at || 0) > HS_PERSIST_TTL) return
    for (const [uid, color] of blob.colors || []) if (!hsColorCache.has(uid)) setHsColorEntry(uid, color)
    for (const [uid, since] of blob.plus || []) if (!hsPlusCache.has(uid)) setHsPlusEntry(uid, since)
    for (const [uid, id] of blob.badges || []) if (!hsBadgeCache.has(uid)) setHsBadgeEntry(uid, id)
    if (!hsPaintsEnabled()) return
    for (const [uid, spec] of blob.paints || []) {
      if (hsPaintCache.has(uid) || !spec || typeof spec !== 'object') continue
      hsRawSpecs.set(uid, spec)
      setHsPaintEntry(uid, spec)
    }
  } catch (_) {}
}

/**
 * Queue a resolved-twitch-space uid for a paint lookup. Debounced + batched.
 * See the ID-SPACE SAFETY note at the top of this file — never call this with
 * a raw kick/YouTube id.
 */
function queuePaintLookup(userId) {
  if (!userId) return
  if (hsPaintCache.has(userId) && isHsCosmeticFresh(userId)) return
  if (!hsPaintsEnabled()) return
  if (hsPaintPending.size >= HS_PAINT_PENDING_MAX) return
  hsPaintPending.add(userId)
  if (!hsPaintBatchTimer) hsPaintBatchTimer = cleanup.setPageTimeout(flushHsPaintBatch, hsPaintFlushDelay())
}

/**
 * Queue a youtube/kick uid for its PICKED name colour. Un-gated by the paint
 * setting — a picked colour is a base colour, not a cosmetic paint, so it must
 * resolve even with name-paints off. Rides the same batch/flush as paints
 * (colours piggyback on the /api/paints response). Deduped via hsColorCache.
 */
function queueNameColorLookup(uid) {
  if (!uid) return
  if (hsColorCache.has(uid) && isHsCosmeticFresh(uid)) return
  if (hsPaintPending.size >= HS_PAINT_PENDING_MAX) return
  hsPaintPending.add(uid)
  if (!hsPaintBatchTimer) hsPaintBatchTimer = cleanup.setPageTimeout(flushHsPaintBatch, hsPaintFlushDelay())
}

/**
 * Queue a uid for a PLUS TENURE lookup. Un-gated by the name-paint setting —
 * tenure is a membership badge, not a cosmetic, so it must resolve even with
 * paints off (mirrors queueNameColorLookup). Rides the same batch/flush as
 * paints + picked colour (all three ride the same /api/paints response).
 */
function queuePlusTenureLookup(uid) {
  if (!uid) return
  if (hsPlusCache.has(uid) && isHsCosmeticFresh(uid)) return
  if (hsPaintPending.size >= HS_PAINT_PENDING_MAX) return
  hsPaintPending.add(uid)
  if (!hsPaintBatchTimer) hsPaintBatchTimer = cleanup.setPageTimeout(flushHsPaintBatch, hsPaintFlushDelay())
}

/**
 * Prime the VIEWER'S OWN cosmetics as soon as the heatsync identity is known,
 * before the channel's backlog floods the queue. Seeds the picked colour from
 * the stored user_info (so your own name never renders the placeholder colour
 * and then flips), and puts every id you can speak as into the priority lane.
 * @param {object} ui  storage user_info (background fetchUserInfo)
 */
function primeSelfHsCosmetics(ui) {
  if (!ui) return
  const ids = new Set()
  if (ui.id) ids.add(String(ui.id))
  if (ui.twitch_id) ids.add(String(ui.twitch_id))
  if (ui.kick_id) ids.add(`kick_${ui.kick_id}`)
  if (ui.youtube_channel_id) ids.add(`yt_${ui.youtube_channel_id}`)
  for (const id of ids) {
    // Server truth overwrites on flush; this only covers the pre-flush window.
    if (!hsColorCache.has(id)) setHsColorEntry(id, ui.color || null)
    if (hsPaintCache.has(id)) continue
    hsPaintPending.delete(id)
    hsPaintPriority.add(id)
  }
  if (hsPaintPriority.size && !hsPaintBatchTimer) {
    hsPaintBatchTimer = cleanup.setPageTimeout(flushHsPaintBatch, hsPaintFlushDelay())
  }
}

/** One repaint step that fails must not end the pass: the cache already holds the answer, and the
 *  uids after it in the batch still have rows on screen to draw. Said out loud, never swallowed. */
function hsGuard(what, fn) {
  try {
    return fn()
  } catch (e) {
    if (typeof log === 'function') log(` ${what} failed:`, e?.message)
  }
}

async function flushHsPaintBatch() {
  hsPaintBatchTimer = null
  hsPaintLastFlushAt = Date.now()
  if (!hsPaintPending.size && !hsPaintPriority.size) return
  // Own identities drain first — see hsPaintPriority.
  const { batch, rest } = partitionPaintBatch([...hsPaintPriority, ...hsPaintPending], HS_PAINT_BATCH_SIZE)
  hsPaintPriority.clear()
  hsPaintPending.clear()
  for (const id of rest) hsPaintPending.add(id)

  let paints = null
  let colors = null
  let plus = null
  let badges = null
  try {
    const resp = await safeSendMessage({ type: 'fetch_paints', userIds: batch })
    if (resp?.paints && typeof resp.paints === 'object') paints = resp.paints
    if (resp?.colors && typeof resp.colors === 'object') colors = resp.colors
    if (resp?.plus && typeof resp.plus === 'object') plus = resp.plus
    if (resp?.badges && typeof resp.badges === 'object') badges = resp.badges
  } catch (_) {
    paints = null
  }

  // Picked name colours ride the same response. Cache + apply independently of
  // the paint path (colour resolves even with paints off). Only the confirmed
  // batch is cached here; ids absent from `colors` simply have no picked colour.
  if (colors) {
    const colorChanged = []
    for (const id of batch) {
      // Was `if (!hsColorCache.has(id))` — a refresh could never update a
      // colour that had already resolved once.
      const prev = hsColorCache.get(id) ?? null
      setHsColorEntry(id, colors[id] || null)
      if ((hsColorCache.get(id) ?? null) !== prev) colorChanged.push(id)
    }
    if (colorChanged.length && typeof updateHsColorsInPlace === 'function')
      hsGuard('colour repaint', () => updateHsColorsInPlace(colorChanged))
  }

  // Plus tenure rides the same response too — identity signal, cached +
  // applied independently of the paint/colour outcome. Only the confirmed
  // batch is cached; ids absent from `plus` simply aren't active Plus members.
  if (plus) {
    const plusChanged = []
    for (const id of batch) {
      const prev = hsPlusCache.get(id) ?? null
      setHsPlusEntry(id, plus[id] || null)
      // Reports a tenure that went AWAY as well as one that arrived — a lapsed
      // membership has to take its token back off.
      if ((hsPlusCache.get(id) ?? null) !== prev) plusChanged.push(id)
    }
    if (plusChanged.length && typeof applyHsPlusTenureToVisible === 'function')
      hsGuard('plus repaint', () => applyHsPlusTenureToVisible(plusChanged))
    // the sub badge sits in the row's marks span (name-marks-data.js): it arrives, or goes, with the tenure
    if (plusChanged.length && typeof hsMarksRepaint === 'function')
      hsGuard('marks repaint', () => hsMarksRepaint(new Set(plusChanged)))
  }

  // The heatsync badge rides the same response (badges.js). An older server
  // sends no `badges` map at all, in which case nobody has one. Placed by the
  // same pass as the plus mark, which also covers a badge that went away.
  if (badges || plus) {
    const badgeChanged = []
    for (const id of batch) {
      const prev = hsBadgeCache.get(id) ?? null
      setHsBadgeEntry(id, badges?.[id])
      if ((hsBadgeCache.get(id) ?? null) !== prev) badgeChanged.push(id)
    }
    if (badgeChanged.length && typeof applyHsPlusTenureToVisible === 'function')
      hsGuard('badge repaint', () => applyHsPlusTenureToVisible(badgeChanged))
  }

  if (paints) {
    // BG only includes a key for ids it has a CONFIRMED answer for (positive
    // spec, or a confirmed negative) — see the fetch_paints handler in
    // background.js. An id absent from `paints` means BG couldn't
    // resolve it this round (transient failure); requeue it instead of
    // caching a false negative that would mask a real paint until reload.
    const changed = []
    for (const id of batch) {
      if (Object.hasOwn(paints, id)) {
        // Compare against what we had: truthiness alone cannot see a paint
        // that went AWAY (cleared, or its Plus lapsed), which is exactly the
        // case that left a dead paint on screen. A first-time "no paint" still
        // reports no change — every plain chatter resolves that way.
        const prevHash = hsPaintCache.get(id)?.hash ?? null
        setHsPaintEntry(id, paints[id])
        if (paints[id]) {
          hsRawSpecs.delete(id) // re-insert last: the newest-300 cut keeps what was seen most recently
          hsRawSpecs.set(id, paints[id])
          if (hsRawSpecs.size > HS_PERSIST_MAX * 2) hsRawSpecs.delete(hsRawSpecs.keys().next().value)
        } else hsRawSpecs.delete(id)
        hsResolvedAt.set(id, Date.now())
        if ((hsPaintCache.get(id)?.hash ?? null) !== prevHash) changed.push(id)
      } else {
        hsPaintPending.add(id)
      }
    }
    if (changed.length && typeof updateHsPaintsInPlace === 'function')
      hsGuard('paint repaint', () => updateHsPaintsInPlace(changed))
  } else {
    // BG unreachable entirely — put the whole batch back so the next flush
    // retries instead of silently caching everyone in it as "no paint".
    for (const id of batch) hsPaintPending.add(id)
  }

  if (paints || colors || plus || badges) scheduleHsCosmeticSave()
  if ((hsPaintPending.size > 0 || hsPaintPriority.size > 0) && !hsPaintBatchTimer) {
    hsPaintBatchTimer = cleanup.setPageTimeout(flushHsPaintBatch, HS_PAINT_BACKLOG_DELAY)
  }
}

/**
 * Single render-time helper every username surface (sender row, inline
 * @mention, reply-context bar) calls. Returns null when no HeatSync paint is
 * cached for `userId` — the caller falls back to its existing 7TV/plain-color
 * rendering unchanged. Returns `{ cls, html, splitAttr }` when one is active:
 * `cls` goes on the element's class list, `html` replaces the escaped-name
 * text (already in whatever span shape the spec needs, escaped), `splitAttr`
 * is a ready-to-splice ` data-hs-paint-split="1"` marker so a later in-place
 * repaint (updateHsPaintsInPlace) doesn't re-split already-split text.
 */
function hsPaintRender(userId, rawText) {
  if (!userId) return null
  const cls = getHsPaintClass(userId)
  if (!cls) return null
  hsAnyPaintedNameSeen = true
  const spec = getHsPaintSpec(userId)
  return {
    cls,
    html: hsPaintNameHtml(rawText, spec),
    splitAttr: paintMarkupMode(spec) === 'none' ? '' : ' data-hs-paint-split="1"',
  }
}

/**
 * The chatter's own name colour as a custom property declaration, for a
 * painted name. A paint owns the fill, so a painted name carries no inline
 * `color` (it would beat the class's `color:transparent`); a paint with an
 * underlay still shows the chatter's colour through its transparent stops,
 * reading `var(--hs-name-c,#ffffff)`. Accepts a hex colour or the
 * `rgb()` form a browser serialises an inline colour back as; anything else
 * yields '' so nothing can ride into the style attribute.
 * Mirrors names/name-el.js NAME_COLOUR_VAR on the site, including its floor: a
 * colour under 3:1 against the chat background is lifted to it, because the
 * site's paint validator scores an underlay against exactly that. The bound is
 * UNDERLAY_NAME_MIN_LUM from lib/paint-core.js (PAINT_MIN_CONTRAST over
 * PAINT_BG), the one the validator derives its scoring grey from. This file's
 * own readableNames boost is not enough: it measures gamma-space luminance,
 * which lets #404040 through.
 */
const HS_NAME_COLOUR_RE =
  /^(?:#[0-9a-f]{3,4}|#[0-9a-f]{6}|#[0-9a-f]{8}|rgba?\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}\s*(?:,\s*(?:0|1|0?\.\d+)\s*)?\))$/i
const hsLinear = (v) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
const hsLum = ([r, g, b]) => 0.2126 * hsLinear(r) + 0.7152 * hsLinear(g) + 0.0722 * hsLinear(b)
/** `c` (already shape-checked) as [r,g,b], alpha dropped. */
function hsRgbOf(c) {
  if (c[0] !== '#')
    return c
      .match(/\d+/g)
      .slice(0, 3)
      .map((n) => Math.min(255, Number(n)))
  const h = c.length <= 5 ? c.slice(1, 4).replace(/./g, '$&$&') : c.slice(1, 7)
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16))
}
/** Mix toward white until the colour clears the floor; the colour itself, in
 *  the spelling it came in, when it already does. */
function hsLiftToFloor(c) {
  const rgb = hsRgbOf(c)
  if (hsLum(rgb) >= UNDERLAY_NAME_MIN_LUM - CONTRAST_EPS) return c
  let lo = 0
  let hi = 1
  for (let i = 0; i < 16; i++) {
    const mid = (lo + hi) / 2
    if (hsLum(rgb.map((v) => v + (255 - v) * mid)) >= UNDERLAY_NAME_MIN_LUM - CONTRAST_EPS) hi = mid
    else lo = mid
  }
  return `#${rgb
    .map((v) =>
      Math.ceil(v + (255 - v) * hi)
        .toString(16)
        .padStart(2, '0'),
    )
    .join('')}`
}
function hsNameColourDecl(colour) {
  const c = typeof colour === 'string' ? colour.trim() : ''
  return HS_NAME_COLOUR_RE.test(c) ? `--hs-name-c:${hsLiftToFloor(c)};` : ''
}

/** In-place DOM application shared by updateHsPaintsInPlace (cosmetics.js) — adds
 * the hsp-<hash> class (dropping any stale one), clears the element's inline
 * style attribute (precedence: a HeatSync paint always wins over whatever
 * 7TV inline style/plain color a prior render or cosmetics batch set — an
 * inline style has higher specificity than any class rule, so it MUST be
 * cleared or the class-based paint would silently lose), and letter-splits
 * the text once if the spec needs it and it hasn't been split yet. */
function applyHsPaintToElement(el, userId) {
  if (!el) return
  const cls = getHsPaintClass(userId)
  const spec = getHsPaintSpec(userId)
  if (!cls || !spec) return
  hsAnyPaintedNameSeen = true
  if (!el.classList.contains(cls)) {
    for (const c of [...el.classList]) {
      if (c.startsWith('hsp-')) el.classList.remove(c)
    }
    el.classList.add(cls)
    // A different spec can want a different markup SHAPE. The split marker
    // records "already shaped", so keeping it across a spec change froze the
    // name in the previous spec's markup.
    delete el.dataset.hsPaintSplit
  }
  // Preserve any already-stamped mount time across the style-attribute clear
  // below — a second resolution of the same uid on an already-painted element
  // (e.g. a background cache refresh re-running this) must not re-phase an
  // already-mounted copy out of sync with its siblings (lib/paint-spec.js
  // syncDelayCalc folds --hsp-t onto every compiled animation's cycle).
  const existingPhase = el.style ? el.style.getPropertyValue('--hsp-t') : ''
  // Same for the name colour: the style clear below would take it, and an
  // underlay needs it. Read from the inline colour a prior render or a 7TV
  // paint wrote, or the property an earlier paint pass already kept.
  const keptColour = el.style
    ? el.style.color || el.style.getPropertyValue('color') || el.style.getPropertyValue('--hs-name-c')
    : ''
  if (el.hasAttribute('style')) el.removeAttribute('style')
  // Belt-and-suspenders against any future race that hands us an element
  // whose text was already cleared/moved by something else (e.g. a nested-
  // anchor DOM-correction, a mid-flight rebuild): splitting '' is a silent
  // no-op that would still mark the node as "split" and leave it permanently
  // blank. Never touch innerHTML when there's no text to split.
  // ── THE NAME BOX IS NOT OPTIONAL ──────────────────────────────────────────
  // Every compiled rule addresses `.hsp-<hash>>.hs-name`, so an element
  // carrying the class with no box under it paints nothing. This asked
  // paintNeedsSpans — a DIFFERENT question, "does it need one span per LETTER"
  // — which is false for a solid or gradient paint, i.e. most of them. Asking
  // whether the box is THERE is also idempotent in a way the marker was not:
  // after the first write the child exists and every later pass skips it.
  const mode = paintMarkupMode(spec)
  const boxed = el.firstElementChild && el.firstElementChild.classList.contains(NAME_BOX_CLASS)
  const shaped = mode === 'none' || el.dataset.hsPaintSplit
  if ((!boxed || !shaped) && el.textContent) {
    el.innerHTML = hsPaintNameHtml(el.textContent, spec)
    if (mode === 'none') delete el.dataset.hsPaintSplit
    else el.dataset.hsPaintSplit = '1'
  }
  // The fill moves off the repaint path only if every glyph has a letterform
  // to be masked by. Asked after shaping, because it reads the spans (or box)
  // that just got (re)built.
  if (hsCompositedPaintClasses.has(cls)) applyHsGlyphMasks(el, hsCompositedPaintClasses.get(cls))
  // Mount stamp for phase-locking — restore the preserved value, or stamp a
  // fresh one for an element that never had one (in-place resolve, hover-
  // freeze repaint, restored history; a synchronous render-path element
  // already carries one from buildMessageDiv/mention/reply-bar, so this is
  // idempotent for it too).
  if (el.style) {
    el.style.setProperty('--hsp-t', existingPhase || paintPhaseNow())
    const kept = hsNameColourDecl(keptColour)
    if (kept) el.style.setProperty('--hs-name-c', kept.slice('--hs-name-c:'.length, -1))
  }
  // The class swap and the letter-split above both change how many animations
  // this name runs, which is the dial's unit.
  invalidateHsPaintMeasurement(el)
  anchorSoon(el)
  // Freshly painted, so gate it now instead of waiting for the next scroll.
  scheduleHsPaintSweep(true)
}

// ── the composited fill's runtime half ──────────────────────────────────────
//
// Mirrors client/chat/paint-cosmetics.js's own composited-fill section. The
// compiler (lib/paint-spec.js) emits the masked rules behind MASKED_CLASS;
// this is what decides a name has earned it — mounting the letterform masks
// (lib/glyph-mask.js) and the moving fill boxes (lib/fill-layers.js) onto the
// name it was compiled for. Everything here is best-effort by design: a
// browser without mask-image, a webfont still loading, a glyph the masker
// refuses — any of them just leaves the gate class off, and the name renders
// exactly as it did before this existed (its clip-text rest frame).

setLoggerOnGlyphMask()
function setLoggerOnGlyphMask() {
  // Injected, not imported — glyph-mask.js is a leaf synced verbatim from the
  // site (scripts/sync-paint-compiler.sh) and takes its logger only through
  // setLogger. `log` is the multichat-wide logger (bootstrap.js), a bare
  // function rather than an object, hence the tiny adapter. Guarded: a
  // standalone import of this module in a test has neither binding.
  if (typeof setLogger === 'function' && typeof log === 'function') {
    setLogger({ debug: (...args) => log(...args) })
  }
}

/** hypot() sizes a spinning layer's square; an engine without it would drop
 * the width, and a zero-size box under the mask is a name with no fill at
 * all. Asked once. */
let hsFillLayersSupported = null
function canMountHsFillLayers() {
  if (hsFillLayersSupported === null) {
    hsFillLayersSupported =
      typeof CSS !== 'undefined' &&
      typeof CSS.supports === 'function' &&
      CSS.supports('width', 'calc(hypot(1px, 1px) * 2)')
  }
  return hsFillLayersSupported
}

/** Whether a `fill`'s motion can render here at all — mask-image support and
 * the geometry the boxes are sized with. Exported so setHsPaintEntry can
 * decide whether a saved paint's fill-upgrade (renderSpecOf) is worth taking:
 * without the runtime, an upgraded fill is its own still rest frame, and the
 * legacy clip-text at least moves. */
function canCompositeHsFills() {
  return typeof supported === 'function' && supported() && canMountHsFillLayers()
}

/** The span box every painted name shares, measured once. A per-row
 * getComputedStyle on the firehose is the cost this whole change exists to
 * avoid paying, so it is read on the first masked name and reused. Dropped
 * whenever the masks are (webfont landing, mode change). */
let hsGlyphBox = null

function readHsGlyphBox(el) {
  if (typeof getComputedStyle !== 'function') return null
  const cs = getComputedStyle(el)
  // `font` is the shorthand the canvas wants, but it comes back empty in some
  // engines — rebuild it from the longhands rather than rasterise with a
  // default face, which would mask every glyph with the wrong letterform.
  const font = cs.font || `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize}/${cs.lineHeight} ${cs.fontFamily}`.trim()
  const h = parseFloat(cs.height) || parseFloat(cs.lineHeight) || parseFloat(cs.fontSize) * 1.5
  if (!font || !(h > 0)) return null
  // The EXACT ratio, capped — a resampled letterform is a soft one, and a 4x
  // phone rasterising four times the pixels buys nothing visible at 13px.
  return { font, h, dpr: hsGlyphDpr() }
}

/** The ratio masks are rastered at, capped: a 4x phone buys nothing visible at 13px. */
function hsGlyphDpr() {
  return Math.min(3, Math.max(1, (typeof window !== 'undefined' && window.devicePixelRatio) || 1))
}

/** The composited plan for whatever `hsp-` class `el` wears, or undefined. */
function hsPlanFor(el) {
  if (!el?.classList) return undefined
  for (const c of el.classList) {
    if (c.startsWith('hsp-')) return hsCompositedPaintClasses.get(c)
  }
  return undefined
}

/** Mount the composited fill on one painted name, if its paint has one and
 * everything it needs is here. Best-effort: any refusal leaves the clip-text
 * rest frame, never a half-masked name. */
function applyHsGlyphMasks(el, plan) {
  if (!plan || typeof supported !== 'function' || !supported()) return
  // Paint motion off: unmountAllHsFillLayers dropped every mounted fill because
  // nothing moves, and a mount here would put them straight back.
  if (hsPaintAnimOff()) return
  // The legacy per-glyph sweep and the `fill` block are two different
  // populations (see HS_LEGACY_FILL_PLAN) — only the latter needs the full
  // canCompositeHsFills gate (mask-image AND the layer-sizing geometry).
  if (plan.legacy ? false : !canCompositeHsFills()) return
  const box = el?.querySelector?.(`.${NAME_BOX_CLASS}`)
  if (!box || box.classList.contains(MASKED_CLASS)) return
  const probe = box.querySelector?.(':scope > span') || box
  // The cached box carries the dpr its masks are rastered at: page zoom changes
  // it, and a mask drawn at 1x on a 3x screen is a soft letterform.
  if (hsGlyphBox && hsGlyphBox.dpr !== hsGlyphDpr()) hsGlyphBox = null
  if (!hsGlyphBox) hsGlyphBox = readHsGlyphBox(probe)
  if (!hsGlyphBox) return
  const geom = hsGlyphBox
  // A CLASS, not an inline url() — the bytes live once in the mask sheet
  // (lib/glyph-mask.js); a copy per span would move the cost into style
  // recalc instead of removing the repaint this exists to remove.
  if (!mountFillLayers(box, plan, { maskedClass: MASKED_CLASS, ...geom, maskFor, maskForText })) return
  // The fill layers' animations start HERE, not with the row — anchor the host
  // so the name, its glyphs and these fills run on one clock (as the site does).
  anchorSoon(el)
  // This mount may have pushed another name's mask out of the cache (below).
  scheduleHsFillRepair()
}

/** Paint motion is switched off (settings: animatePaints = never). */
function hsPaintAnimOff() {
  return typeof document !== 'undefined' && document.documentElement?.dataset?.hsPaintAnim === 'never'
}

// ── a name that lost its fill is put back ───────────────────────────────────
//
// The masks are an LRU (lib/glyph-mask.js: 256 whole names, 512 glyphs), and an
// evicted mask takes the `hs-masked` gate off every name still wearing it — by
// design, a layer with no letterform to cut it would be a solid block. The name
// falls back to the compiler's clip-text rest frame, which does not move. On a
// busy chat that is a name on screen going still after a few hundred other
// painted names have mounted, and nothing mounted it again: a name is adopted
// once, and the font-landing remount only visited names that STILL carried the
// gate, which is exactly what an eviction (or clearAll) had just taken off.
//
// So the gate is re-checked wherever it can have been lost: after any mount
// (the cache only changes then), and when names come into view (one that lost
// its mask while off screen). Only visible names — an offscreen one is
// repaired the frame it scrolls in, and costs nothing until then.
let hsFillRepairScheduled = false
let hsFillRepairing = false

function repairHsFillLayers() {
  hsFillRepairing = true
  try {
    for (const el of hsVisiblePainted) {
      if (!el.isConnected) continue
      const plan = hsPlanFor(el)
      if (plan) applyHsGlyphMasks(el, plan)
    }
  } finally {
    hsFillRepairing = false
  }
}

/** One repair pass per frame. A repair's own mounts never schedule another —
 * more visible names than the cache holds would otherwise re-mount every frame. */
function scheduleHsFillRepair() {
  if (hsFillRepairScheduled || hsFillRepairing || typeof requestAnimationFrame !== 'function') return
  hsFillRepairScheduled = true
  requestAnimationFrame(() => {
    hsFillRepairScheduled = false
    repairHsFillLayers()
  })
}

/** Test seam — the real call sites (discoverHsPaintedNames, applyHsPaintToElement)
 * only ever reach this through an already-cached hsp- class, which a test has
 * no easy way to fabricate; this lets a test drive the mount directly against
 * a plan it built with compositedFillPlan. */
function _applyHsGlyphMasksForTests(el, plan) {
  applyHsGlyphMasks(el, plan)
}

/** Drop every mounted fill's boxes + mask gate, without rebuilding them.
 * A composited fill only costs anything while it is actually compositing, so
 * keeping the mask/layers mounted while data-hs-paint-anim="never" freezes
 * every animation is pure overhead for zero visual gain — the paint still
 * reads correctly off its clip-text rest frame underneath. Cheap to reverse:
 * hsCompositedPaintClasses (what each hsp- class is entitled to) never
 * changes with the mode, so remountAllHsFillLayers rebuilds from it exactly. */
function unmountAllHsFillLayers() {
  for (const box of [...document.querySelectorAll(`.${NAME_BOX_CLASS}.${MASKED_CLASS}`)]) {
    unmountFillLayers(box, MASKED_CLASS)
  }
}

/** Unmount + remount the fill of every painted name, against whatever plan its
 * host still carries. Used when webfonts land — every mask was drawn against
 * the wrong face — and when paint-anim flips back to 'always' after
 * unmountAllHsFillLayers dropped them. Walks the painted names, not the masked
 * boxes: both of those moments are exactly when no box carries the gate. */
function remountAllHsFillLayers() {
  hsGlyphBox = null
  if (hsPaintAnimOff()) return
  for (const host of document.querySelectorAll('[class*="hsp-"]')) {
    const plan = hsPlanFor(host)
    const box = plan && host.querySelector(`.${NAME_BOX_CLASS}`)
    if (!box) continue
    unmountFillLayers(box, MASKED_CLASS)
    applyHsGlyphMasks(host, plan)
  }
}

// Webfonts landed: every mask was drawn with the wrong face. Guarded exactly
// like setLoggerOnGlyphMask above — a standalone import has neither binding.
if (typeof setOnReady === 'function') setOnReady(remountAllHsFillLayers)

// Page zoom changes devicePixelRatio and fires `resize`. Masks already mounted
// were drawn for the old ratio; redraw them when it differs.
let hsGlyphDprSeen = hsGlyphDpr()
function hsGlyphDprChanged() {
  const d = hsGlyphDpr()
  if (d === hsGlyphDprSeen) return
  hsGlyphDprSeen = d
  remountAllHsFillLayers()
}
if (typeof cleanup !== 'undefined' && typeof cleanup.addEventListener === 'function') {
  cleanup.addEventListener(window, 'resize', hsGlyphDprChanged, { passive: true })
}

// ── the crowd dial ──────────────────────────────────────────────────────────
//
// The compiler already emits `body.hs-paint-chunky` / `body.hs-paint-chunkier`
// timing overrides beside every animation it writes (lib/paint-core.js
// CROWD_TIERS, lib/scene-spec.js crowdTierRules) — and until this existed
// NOTHING in the overlay ever put either class on <body>. Every one of those
// rules was unreachable, so ext paints ran at FULL rate at any crowd size while
// the site they mirror has coarsened since 8839cd015. The compiler half was
// mirrored (scripts/sync-paint-compiler.sh, four byte-identical files); the
// runtime half lives in the site's client/chat/paint-cosmetics.js, which is a
// port rather than a mirror, and the port never carried the dial across.
//
// What it does: when a lot is moving at once, EVERYTHING moves in coarser steps
// instead of anything stopping. One class flip retimes every painted name and
// every scene plane on the page together. Not a divisor on the period — same
// speed, fewer redraws.
//
// The site's mobile animation shed (PAINT_ANIMATION_BUDGET, newest-N floor) is
// deliberately NOT ported: it early-returns on desktop there, and a multichat
// overlay is a desktop surface. The dial is the half that runs on both.

/** el → its last-measured weight. `getAnimations({subtree:true})` walks the
 * whole descendant tree, and this pass runs over every visible name on each
 * dial frame — on the site that exact call once sat on the critical path a
 * keystroke's paint was queued behind. A name's live-animation count is fixed
 * by its spec's layer/letter-span shape, not by scroll position, so it only
 * needs remeasuring when that markup is rebuilt. */
const hsWeightCache = new WeakMap()

/** The visible painted names, maintained by the viewport gate below — the same
 * entries it already partitions, so the dial costs no extra observation. */
const hsVisiblePainted = new Set()
let hsDialScheduled = false

/**
 * The thresholds, read LAZILY and written as a product of the compiler's own
 * per-name cap.
 *
 * A product, never literals: both times the site's dial drifted it was because
 * a literal stood in for the product and the unit moved underneath it. 3 full
 * names to chunky, 6 to chunkier — the site's numbers, because the CSS they
 * switch is the same compiled CSS.
 *
 * Lazy + guarded because MAX_ANIMATED_LAYERS is a bundle-scope free variable
 * (build.js concatenates lib/paint-spec.js ahead of this file). A standalone
 * `import` of this module in a test has no such binding, and the honest
 * degradation is NO dial — today's behaviour — rather than NaN thresholds that
 * would silently never engage while looking like they had.
 */
function hsCrowdThresholds() {
  const full = typeof MAX_ANIMATED_LAYERS === 'number' ? MAX_ANIMATED_LAYERS : 0
  if (!(full > 0)) return null
  return { chunky: 3 * full, chunkier: 6 * full }
}

/**
 * How many live CSS animations this one name is responsible for — itself plus
 * every descendant (letter spans, scene ::before/::after planes).
 *
 * Count EFFECTS, not animation instances. A letter-split paint puts the same
 * fill animation on one span per glyph, so counting instances charges a name by
 * how many LETTERS it has — the glyphs partition the name, they do not multiply
 * it. That bug tripped the site's dial at three names instead of six.
 *
 * `hsq_` animations are skipped: a composited transform on a promoted layer is
 * a GPU quad blit, not a main-thread repaint, and charging one a unit each would
 * put a scene name at nine instead of three.
 *
 * Zero is a real answer and is NOT cached — it is also what an element reports
 * before its animations have started, and this first runs inside a rAF.
 */
function hsAnimatingWeight(el) {
  const cached = hsWeightCache.get(el)
  if (cached !== undefined) return cached
  const composited = typeof COMPOSITED_ANIM_PREFIX === 'string' ? COMPOSITED_ANIM_PREFIX : ''
  let weight = 0
  if (typeof el.getAnimations === 'function') {
    try {
      const effects = new Set()
      for (const a of el.getAnimations({ subtree: true })) {
        const n = a?.animationName
        if (typeof n !== 'string') {
          weight++
          continue
        } // no identity to fold on
        if (composited && n.startsWith(composited)) continue
        effects.add(n)
      }
      weight += effects.size
    } catch {
      weight = 0
    }
  }
  if (weight > 0) hsWeightCache.set(el, weight)
  return weight
}

/** Forget what this element measured. Called wherever the paint markup is
 * rewritten or removed — the two events that change the animation count. */
function invalidateHsPaintMeasurement(el) {
  if (el) hsWeightCache.delete(el)
}

/** Sum the visible weight and set the tier. Detached names are dropped here
 * rather than by a separate reaper: this walk already visits every one. */
function applyHsCrowdDial() {
  const t = hsCrowdThresholds()
  const cls = typeof document !== 'undefined' ? document.body?.classList : null
  if (!t || !cls) return
  let weight = 0
  for (const el of hsVisiblePainted) {
    if (!el.isConnected) {
      hsVisiblePainted.delete(el)
      continue
    }
    weight += hsAnimatingWeight(el)
  }
  cls.toggle('hs-paint-chunky', weight > t.chunky && weight <= t.chunkier)
  cls.toggle('hs-paint-chunkier', weight > t.chunkier)
}

/** One dial pass per frame. Visibility changes arrive in bursts while a pane
 * scrolls, and the tier is one decision about the whole page. */
function scheduleHsCrowdDial() {
  if (hsDialScheduled || typeof requestAnimationFrame !== 'function') return
  hsDialScheduled = true
  requestAnimationFrame(() => {
    hsDialScheduled = false
    applyHsCrowdDial()
  })
}

/** Test seams. The thresholds are a product and the weight is its unit, so both
 * are worth asserting directly rather than only through which tier lands. */
function _hsCrowdThresholdsForTests() {
  return hsCrowdThresholds()
}
/** The real visible set, so a test can drive the SHIPPING observer source into
 *  it and then read the tier off the SHIPPING dial — rather than proving the
 *  governor against a set nothing in production writes. */
function _hsVisiblePaintedForTests() {
  return hsVisiblePainted
}
function _hsAnimatingWeightForTests(el) {
  return hsAnimatingWeight(el)
}
function _resetHsCrowdDialForTests() {
  hsVisiblePainted.clear()
  hsDialScheduled = false
  document.body?.classList?.remove('hs-paint-chunky', 'hs-paint-chunkier')
}

// ── viewport gate ───────────────────────────────────────────────────────────

/** Targets handed to the observer, so a sweep can skip them and drop the
 * detached ones — an IntersectionObserver holds its targets strongly and a
 * multichat pane trims to 100 rows continuously. */
const hsObservedNames = new Set()
let hsVisibilityObserver = null
let hsSweepScheduled = false

function ensureHsVisibilityObserver() {
  if (hsVisibilityObserver || typeof IntersectionObserver !== 'function') return hsVisibilityObserver
  // No root: the gate should hold for whichever pane is scrolling without this
  // module knowing which container a name lives in. The margin keeps a screen
  // of rows warm either side so a scroll never uncovers a frozen name.
  hsVisibilityObserver = new IntersectionObserver(
    (entries) => {
      // The class alone is not enough. `animation-play-state:paused` freezes
      // currentTime and resuming ticks on from the frozen value — the negative
      // `animation-delay` that phase-locks the paint is consumed once, at
      // start, and never re-read. So a name came back offset by exactly how
      // long it had been scrolled away, and after a few scrolls every copy of
      // one paint ran on its own timing. regateInPhase (lib/animation-phase.js,
      // the site's, byte for byte) records startTime before the pause and
      // writes the phase back before the release, so the restore is exact and
      // an `alternate` plane's direction comes back with it.
      const pause = []
      const resume = []
      for (const entry of entries) (entry.isIntersecting ? resume : pause).push(entry.target)
      // The crowd dial reads exactly this partition — the tier is about what is
      // ON SCREEN, and a paused offscreen name costs nothing to coarsen.
      for (const el of resume) hsVisiblePainted.add(el)
      for (const el of pause) hsVisiblePainted.delete(el)
      scheduleHsCrowdDial()
      if (resume.length) scheduleHsFillRepair()
      regateInPhase(
        { pause, resume },
        {
          onPause: (el) => el.classList.add('hs-mc-idle'),
          onResume: (el) => el.classList.remove('hs-mc-idle'),
        },
      )
    },
    { rootMargin: '150% 0px' },
  )
  return hsVisibilityObserver
}

/**
 * Put every painted name currently in the overlay under the viewport gate.
 *
 * A sweep rather than a hook on each render path: rows are built as HTML
 * strings with the paint class already in them (hsPaintRender), so a hook
 * would have to be added at every construction site and would still miss the
 * next one. An element the sweep has not reached simply animates — the
 * behaviour that shipped before this — so missing one degrades to the status
 * quo and can never break a paint.
 */
/**
 * Strip OUR paint off an element, restoring the plain name.
 *
 * Deliberately NOT folded into applyHsPaintToElement: that one is also called
 * from the render path and from the kick/yt fallback lane, where "no spec for
 * this uid" is the normal case and must stay a no-op — clearing there would
 * let a namespaced uid wipe a paint the row's primary uid had already applied.
 * Only updateHsPaintsInPlace, which knows a uid was actually cleared, calls it.
 *
 * The hsp- class is the marker of ownership, so a name we never painted (or a
 * 7TV paint, which owns its own inline style) is left untouched.
 */
function clearHsPaintFromElement(el) {
  if (!el?.classList) return
  const ours = [...el.classList].filter((c) => c.startsWith('hsp-'))
  if (!ours.length) return
  for (const c of ours) el.classList.remove(c)
  // The paint is what was animating; whatever this name weighs now, it is not
  // what the dial last measured.
  invalidateHsPaintMeasurement(el)
  if (el.dataset.hsPaintSplit) {
    // Assigning the plain text back collapses the per-letter spans in one
    // step, leaving the name exactly as it started. Via a local so it reads as
    // "replace the children with this text" rather than a self-assignment.
    const plain = el.textContent
    el.textContent = plain
    delete el.dataset.hsPaintSplit
  }
  if (el.style) {
    // A painted name carries no `color` (it would beat the paint class); the row's colour rides --hs-name-c.
    // Hand it back as the colour, or the link is left with none and draws in the browser's own link colour.
    const own = el.style.getPropertyValue('--hs-name-c')
    if (own && !el.style.color) el.style.color = own
    el.style.removeProperty('--hsp-t')
    el.style.removeProperty('--hs-name-c')
  }
}

/**
 * A live cosmetic change arrived for these uids (background.js forwards the
 * server's `cosmetic:changed` push as `cosmetic_changed`). Drop what we cached
 * and re-resolve, so an open chat updates without a reload.
 *
 * Only uids THIS PANE HAS ALREADY RESOLVED are re-queued. The push is a
 * broadcast to every connected client, so re-fetching blindly would have every
 * open chat pull cosmetics for someone it has never displayed. A cached
 * NEGATIVE counts as resolved — that is what makes a user's FIRST paint appear
 * live.
 *
 * @param {string[]} ids paint-space uids that changed
 * @returns {string[]} the uids actually re-queued
 */
function invalidateHsCosmetics(ids) {
  const list = Array.isArray(ids) ? ids : [ids]
  const known = []
  for (const raw of list) {
    if (!raw) continue
    const id = String(raw)
    if (!hsPaintCache.has(id) && !hsColorCache.has(id) && !hsPlusCache.has(id)) continue
    known.push(id)
  }
  if (!known.length) return []

  markHsCosmeticsStale(known)
  for (const id of known) {
    queuePaintLookup(id)
    queueNameColorLookup(id)
    queuePlusTenureLookup(id)
  }
  return known
}

// Minimum gap between DISCOVERY passes driven by scrolling. Discovery is a
// `[class*=]` query, the one selector form no browser index can serve — it is a
// full document tree walk. Running it per animation frame for the whole
// duration of every scroll (on someone else's React page, with our own listener
// in the capture phase so it hears every pane) made it the most expensive
// recurring work in the extension.
//
// A 250ms bound is invisible: the observer's rootMargin already keeps a screen
// of rows warm either side, so a name cannot scroll into view inside the gap
// and find itself ungated. Freshly painted elements bypass the bound entirely.
const HSP_DISCOVER_MIN_MS = 250
let hsLastDiscoverAt = 0
let hsSweepForced = false

// Sticky — never reset. A paint's own render path (hsPaintRender for
// HTML-string rows, applyHsPaintToElement for the direct-DOM path) flips
// this the moment a paint actually exists anywhere, overlay or not (7TV
// chat-logs pages render painted names without an overlay ever mounting).
// Discovery below skips its full-document walk until this is true, so a
// pane with zero painted names doesn't pay it every scroll frame — and
// because the flag is set at paint-render time rather than by discovery
// itself, an unforced sweep can never be the only path that would have
// set it, which is what would starve discovery permanently.
let hsAnyPaintedNameSeen = false

/** Drop targets that left the DOM. An IntersectionObserver holds its targets
 * strongly and a pane trims rows continuously, so this is what stops the set
 * from pinning detached nodes. Bounded by the observed count — no DOM query. */
function reapHsObservedNames(io) {
  for (const el of hsObservedNames) {
    if (!el.isConnected) {
      io.unobserve(el)
      hsObservedNames.delete(el)
      hsVisiblePainted.delete(el)
      invalidateHsPaintMeasurement(el)
    }
  }
}

// A name's `--hsp-t` stamp lands it within a frame of the shared clock; the frame
// that actually starts its animations (a history hydrate is one long one, a
// live message a short one) is its leftover error — and it is paid again every
// time a name is rebuilt in place. That put an author and a mention of the same
// person on different phases. Every new or rebuilt painted name goes through
// here: one microtask batch, one style flush, then a seek to the wall clock.
const hsPendingAnchor = new Set()
function anchorSoon(el) {
  if (!el?.style?.getPropertyValue('--hsp-t') || typeof anchorWhenStarted !== 'function') return
  hsPendingAnchor.add(el)
  if (hsPendingAnchor.size > 1) return
  queueMicrotask(() => {
    const els = [...hsPendingAnchor]
    hsPendingAnchor.clear()
    anchorWhenStarted(els.filter((e) => e.isConnected))
  })
}

/** Find painted names we aren't watching yet. Rows built as HTML strings carry
 * their hsp- class inline (hsPaintRender) and never pass through
 * applyHsPaintToElement, so there is no element handle to observe at creation
 * time — they can only be discovered by query. */
function discoverHsPaintedNames(io) {
  hsLastDiscoverAt = Date.now()
  for (const el of document.querySelectorAll('[class*="hsp-"]')) adoptHsPaintedName(el, io)
}

/** First sight of a painted name: put it on the clock, give it its composited
 * fill and its viewport gate. A no-op for one already adopted. */
function adoptHsPaintedName(el, io) {
  if (hsObservedNames.has(el)) return
  hsObservedNames.add(el)
  anchorSoon(el)
  // A renderer that had the paint cached baked the class straight into its
  // HTML (hsPaintRender) and never went through applyHsPaintToElement, so
  // first sight here is the only place such a row can be given its
  // composited fill.
  const plan = hsPlanFor(el)
  if (plan) applyHsGlyphMasks(el, plan)
  io.observe(el)
}

// ── a started animation is the moment a phase is decided ────────────────────
//
// Discovery above runs on scroll, and an HTML-built row is invisible to
// everything else. A pane that is not scrolling — held still under the cursor,
// or scrolled up reading — still takes new rows, and none of them were ever
// anchored or gated: each kept the error of the frame that mounted it (117 to
// 508ms measured live, every copy on its own phase) until the reader happened
// to scroll. Any animation restart had the same hole — a re-inserted node, a
// rebuilt mention — because a stamp only lands right on an animation that
// starts the instant it was written.
//
// `animationstart` is that instant, for every one of these, whatever put the
// name on the page. A painted name is adopted the first time one of its
// animations starts, and re-anchored every time one restarts.
//
// Collected per frame: each event is its own callback with a microtask
// checkpoint after it, and a name starts a dozen animations at once — handing
// each to anchorSoon would flush style once per animation. Animation events are
// sent before the frame's rAF callbacks, so the batch still lands this frame.
const hsStartedHosts = new Set()
function onHsAnimationStart(e) {
  if (typeof e.animationName !== 'string' || !e.animationName.startsWith('hs')) return
  const host = e.target instanceof Element ? e.target.closest('[class*="hsp-"]') : null
  if (!host) return
  hsStartedHosts.add(host)
  if (hsStartedHosts.size > 1) return
  requestAnimationFrame(() => {
    const io = ensureHsVisibilityObserver()
    for (const el of hsStartedHosts) {
      if (!el.isConnected) continue
      if (io && !hsObservedNames.has(el)) adoptHsPaintedName(el, io)
      else anchorSoon(el)
    }
    hsStartedHosts.clear()
  })
}

function sweepHsPaintedNames(force) {
  const io = ensureHsVisibilityObserver()
  if (!io) return
  reapHsObservedNames(io)
  // Nothing has ever painted — skip the full-document walk. `force` (a paint
  // just landed) always bypasses this, so the gate can't outlive its reason.
  if (!force && !hsAnyPaintedNameSeen) return
  if (force || Date.now() - hsLastDiscoverAt >= HSP_DISCOVER_MIN_MS) discoverHsPaintedNames(io)
}

/** One sweep per frame — scrolling fires continuously and the observer does
 * the real visibility work asynchronously anyway. `force` skips the discovery
 * bound for a caller that knows a new painted element exists right now. */
function scheduleHsPaintSweep(force) {
  if (force) hsSweepForced = true
  if (hsSweepScheduled || typeof requestAnimationFrame !== 'function') return
  hsSweepScheduled = true
  requestAnimationFrame(() => {
    hsSweepScheduled = false
    const f = hsSweepForced
    hsSweepForced = false
    sweepHsPaintedNames(f)
  })
}

// Scroll is when visibility changes, and also when a pane autoscrolls a new
// message in. Capture so it hears every pane, passive so it never delays one.
// Reaps every frame (cheap, no query); discovery is bounded above.
if (typeof document !== 'undefined' && document.addEventListener) {
  document.addEventListener('scroll', () => scheduleHsPaintSweep(false), { capture: true, passive: true })
  document.addEventListener('animationstart', onHsAnimationStart, { capture: true, passive: true })
}

export {
  _applyHsGlyphMasksForTests,
  _hsAnimatingWeightForTests,
  _hsCrowdThresholdsForTests,
  _hsVisiblePaintedForTests,
  _resetHsCrowdDialForTests,
  applyHsCrowdDial,
  applyHsPaintToElement,
  canCompositeHsFills,
  clearHsPaintFromElement,
  clearHsPaintSheet,
  evictOldestPaintEntry,
  flushHsPaintBatch as _flushHsPaintBatchForTests,
  getHsPaintClass,
  getHsPaintSpec,
  getHsPickedColor,
  getHsPlusTenureSince,
  hasResolvedHsPaint,
  hsGuard,
  hsNameColourDecl,
  hsPaintLeftCache,
  hsPaintRender,
  hsPaintUidOfMsg,
  hsRowNameColour,
  hsUsernameColor,
  hydrateHsCosmetics,
  invalidateHsCosmetics,
  isHsCosmeticFreshForTests,
  isHsPaintHiddenForUser,
  markAllHsCosmeticsStale,
  partitionPaintBatch,
  primeSelfHsCosmetics,
  queueNameColorLookup,
  queuePaintLookup,
  queuePlusTenureLookup,
  refreshHsPaintMotion,
  reinjectHsPaintSheet,
  remountAllHsFillLayers,
  repairHsFillLayers,
  scheduleHsPaintSweep,
  setHsColorEntry,
  setHsPaintEntry,
  setHsPlusEntry,
  sweepHsPaintedNames,
  toggleHsPaintHidden,
  unmountAllHsFillLayers,
}
