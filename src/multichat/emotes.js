// Emotes - cache, lookup, processing, picker, block/inventory

// Multichat picker provider toggles \u2014 the 7tv / bttv / ffz / hs filter chips that only show when the user
// focuses the search input. A chip that is off hides every search tile of that provider (the room's, yours and
// the remote results alike, lawPickerSearch) and stops its API; native emotes and emoji have no chip.
const mcPickerSources = (() => {
  try {
    const raw = localStorage.getItem('hs-mc-picker-sources')
    if (raw) {
      const arr = JSON.parse(raw)
      if (Array.isArray(arr) && arr.length) {
        // Migrate old 'here' entries \u2014 local matches are now implicit.
        return new Set(arr.filter((s) => s !== 'here'))
      }
    }
  } catch (_) {}
  return new Set(['7tv', 'bttv', 'ffz', 'hs'])
})()
function mcSaveSources() {
  try {
    localStorage.setItem('hs-mc-picker-sources', JSON.stringify([...mcPickerSources]))
  } catch (_) {}
}
// Remote search providers, in one place so the fetch/render loops can't drift.
// 'hs' is the native HeatSync emote directory (heatsync.org/api/emote-search).
// 'bttv' has no search of its own to call (their shared-search API went auth-only, 2026-08): it is answered by
// heatsync's catalog search (catalog-search.js) and by nothing else.
const MC_REMOTE_SOURCES = ['7tv', 'bttv', 'ffz', 'hs']
function mcHasExternalSource() {
  return !mcRoomOnly() && MC_REMOTE_SOURCES.some((s) => mcPickerSources.has(s))
}

// Which third-party provider (7tv/bttv/ffz) wins a same-name collision within
// a tier (channel or global): ffz — its API answers at once and its images
// load, so Tab and the picker lead with it. Read by
// _buildChannelEmoteCache and the global-emotes loader in loadEmotes() below.
const emoteProviderPriority = 'ffz'

// Per-provider result caches keyed per-query. AbortController cancels stale
// in-flight requests on each keystroke. Results ACCUMULATE across pages
// (load-more appends), so a buried emote past the first page is reachable.
const mcProviderResults = { '7tv': [], bttv: [], ffz: [], hs: [] }
const mcProviderLastQuery = { '7tv': '', bttv: '', ffz: '', hs: '' }
const mcProviderInFlight = { '7tv': false, bttv: false, ffz: false, hs: false }
const mcProviderPage = { '7tv': 0, bttv: 0, ffz: 0, hs: 0 } // pages loaded so far (0 = none)
const mcProviderExhausted = { '7tv': false, bttv: false, ffz: false, hs: false }
const mcProviderSeenIds = { '7tv': new Set(), bttv: new Set(), ffz: new Set(), hs: new Set() }
// The picker shows one tile per NAME, so a page of 60 'dance' emotes can be 60
// copies of the five names already shown. Per provider: the names seen, and how
// many pages in a row have been fetched on a user's behalf without adding one.
const mcProviderSeenNames = { '7tv': new Set(), bttv: new Set(), ffz: new Set(), hs: new Set() }
const mcProviderEmptyRun = { '7tv': 0, bttv: 0, ffz: 0, hs: 0 }
const MC_EMPTY_PAGES_MAX = 6
// 7tv serves a cold emote at ~1s, so 'load more' waited on a page's worth of
// them. Read one page AHEAD instead: once a page lands, fetch the next page's
// list and warm its images in the browser cache, so the click finds both ready.
// { q, page, promise } per provider; only providers in MC_PREFETCH_AHEAD use it.
const mcProviderAhead = { '7tv': null, bttv: null, ffz: null, hs: null }
const MC_PREFETCH_AHEAD = new Set(['7tv'])
// A page shorter than the provider's page size means we hit the tail. 'hs' is
// single-page (the endpoint returns top-100 by popularity, no pagination).
// 7tv: a small page. Its CDN serves a cold emote in ~1s and a page's worth of
// images queues behind six connections, so 60 a click meant a 10-15s blank grid.
const MC_PAGE_SIZE = { '7tv': 24, bttv: 100, ffz: 200, hs: 100 }
const _mcProviderAborts = { '7tv': null, bttv: null, ffz: null, hs: null }
let mcCurrentQuery = ''
// the same query as the person spelled it (the emote law leads with the spelling typed)
let mcCurrentTyped = ''
// Exact-match filter — when on, picker search shows only emotes whose name
// equals the query (drops prefix + substring), so a common stem like "xd"
// pins to the literal name. Client-side filter; no refetch needed to toggle.
let mcExactMatch = (() => {
  try {
    return localStorage.getItem('hs-mc-picker-exact') === '1'
  } catch (_) {
    return false
  }
})()
function mcSaveExact() {
  try {
    localStorage.setItem('hs-mc-picker-exact', mcExactMatch ? '1' : '0')
  } catch (_) {}
}
// Map<name, {url, provider, id}> — populated by rerenderSearch with remote
// provider results so the click handler can fire add-to-inventory before
// pasting. Bounded by # of unique provider-search names per session.
const mcRemoteEmoteIndex = new Map()

// Module-scope re-render so the async event listener can drive it.
let _mcSearchRenderedQuery = ''
function mcRerenderSearch(query) {
  const grid = document.getElementById('hs-mc-emote-grid')
  if (!grid) return
  mcRemoteEmoteIndex.clear()
  if (!query) {
    _mcSearchRenderedQuery = ''
    grid.innerHTML = renderEmoteSections(groupEmotes())
    attachChunkObserver(grid)
    markPickerDirty()
    return
  }
  // The emote law's list leads (lawPickerSearch): the same order Tab gives, so the first tile is
  // what typing the word sends. Every other picture the providers returned follows in their own
  // order (the provider setting first, 'hs' last): the picker is where another KEKW is picked.
  const found = []
  const roomOnly = mcRoomOnly()
  for (const p of roomOnly ? [] : [...emoteProviderOrder(emoteProviderPriority), 'hs']) {
    if (!mcPickerSources.has(p)) continue
    if (mcProviderLastQuery[p] !== query) continue
    // source tracks the emote's real provider (r.provider), which equals the bucket key p for
    // third-party but is 'heatsync' for the 'hs' directory
    for (const r of mcProviderResults[p]) if (r.name) found.push(r.provider ? r : { ...r, provider: p })
  }
  // the spelling as typed leads its case twin; provider caches stay keyed by the lowercased query
  const typed = mcCurrentTyped.toLowerCase() === query ? mcCurrentTyped : query
  const entries = lawPickerSearch(typed, found, mcExactMatch, roomOnly ? null : mcPickerSources, roomOnly).map((e) => {
    if (!e.remote) return { name: e.name, emote: e.raw, group: e.group }
    // state='remote': an unowned result. A click picks it for this message; the send adds it to
    // your set. Every upload is its own tile, told apart by id.
    const r = e.raw
    mcRemoteEmoteIndex.set(r.id ? `${e.name}#${r.id}` : e.name, {
      url: r.url,
      provider: r.source,
      id: r.id,
      zeroWidth: r.zeroWidth,
      cwCats: r.cwCats || null,
      ...(r.season && { season: r.season }),
    })
    return {
      name: e.name,
      emote: {
        source: r.source,
        state: 'remote',
        url: r.url,
        provider: r.source,
        variant: r.id || '',
        cwCats: r.cwCats || null,
      },
      group: e.group,
    }
  })
  // Filed the way the untyped picker is (channel, inventory, then by provider), so what the room already has reads
  // apart from what is only a search result; the law's first tile's section leads. A click routes remote emotes
  // through add-to-inventory. No result = no section, so the empty line draws.
  const sections = lawSearchSections(
    entries.map((e) => ({ group: e.group, pair: [e.name, e.emote] })),
    { ...SECTION_LABELS, channel: t('btn_tab_channel') },
  )
  // Preserve scroll position only when re-rendering the SAME query (load-more
  // appends below the fold — don't snap to top). A new query resets to top.
  const sameQuery = query === _mcSearchRenderedQuery
  const prevScroll = grid.scrollTop
  _mcSearchRenderedQuery = query
  // "no matches" never waits on a provider that here has switched off
  const asked = roomOnly ? new Set() : mcPickerSources
  grid.innerHTML = renderEmoteSections(sections, mcEmptyMsg(query, asked), { search: true })
  // `[ load more ]` tile while any enabled provider still has pages to fetch.
  // Suppressed in exact mode: deeper pages only yield more same-name dups that
  // collapse to the tiles already shown, so paging would just burn round-trips
  // on results the exact filter discards.
  const canLoadMore =
    entries.length > 0 &&
    !mcExactMatch &&
    !roomOnly &&
    MC_REMOTE_SOURCES.some((p) => mcPickerSources.has(p) && !mcProviderExhausted[p])
  if (canLoadMore) {
    const more = document.createElement('button')
    more.type = 'button'
    more.className = 'hs-mc-load-more'
    more.textContent = t('mc_emote_load_more')
    more.addEventListener('click', (e) => {
      e.stopPropagation()
      more.textContent = t('common_loading') // reset on the next results-ready rebuild
      more.disabled = true
      mcLoadMoreSearch()
    })
    grid.appendChild(more)
  }
  grid.scrollTop = sameQuery ? prevScroll : 0
  attachChunkObserver(grid)
  markPickerDirty()
}

// 7tv and ffz are searched through heatsync's catalog route only (catalog-search.js): it is the one place the
// content warnings of a result are known (our scan, 7tv's own flag). A search the server cannot answer is a FAILED
// search (the picker says so), never a direct call to the provider: that answer would carry no scan flag, and a
// flagged emote would draw as a picture. Nothing is better than unfiltered.
async function mcSearch7tvApi(q, signal, opts) {
  const page = opts && Number.isFinite(opts.page) ? opts.page : 1
  const served = await catalogPage('7tv', q, signal, page)
  if (!served) throw new Error('7tv search unavailable')
  return served
}

async function mcSearchFfzApi(q, signal, opts) {
  const page = opts && Number.isFinite(opts.page) ? opts.page : 1
  const served = await catalogPage('ffz', q, signal, page)
  if (!served) throw new Error('ffz search unavailable')
  return served
}

// BTTV: heatsync's catalog search only (BTTV's own went auth-only). No answer = no hits, exhausted at once.
async function mcSearchBttvApi(q, signal, opts) {
  const page = opts && Number.isFinite(opts.page) ? opts.page : 1
  return (await catalogPage('bttv', q, signal, page)) || []
}

// Native HeatSync emote directory. Unlike the third-party providers this hits
// heatsync.org's own search endpoint (moderation-gated: native uploads only,
// provably-scanned, popularity-ranked). Single-page by design — the endpoint
// returns the top ~100 in one shot, so page>1 resolves empty and trips the
// exhausted flag, killing load-more cleanly (no infinite same-page refetch).
async function mcSearchHsApi(q, signal, opts) {
  const page = opts && Number.isFinite(opts.page) ? opts.page : 1
  if (page > 1) return [] // no server-side pagination — tail after page 1
  // through the background: heatsync.org sends no CORS allowance for twitch,
  // kick or youtube, so a fetch from this page was refused every time
  const r = await apiFetch(`/api/emote-search?q=${encodeURIComponent(q)}&p=hs`, { auth: false })
  if (signal?.aborted) throw new DOMException('aborted', 'AbortError')
  if (!r?.ok) throw new Error(`hs ${r?.status || r?.error || 'failed'}`)
  const data = r.data?.results ? r.data : r
  const items = (data?.results && Array.isArray(data.results.hs) && data.results.hs) || []
  return items.map((e) => ({
    name: e.name,
    url: e.url, // already an absolute cdn.heatsync.org url
    // 'heatsync' is the ext's canonical source name (detectEmoteSource,
    // getEmoteState, .src-heatsync) — the 'hs' key is only the search wire
    // protocol (chip + endpoint param), so the rendered emote stays consistent.
    provider: 'heatsync',
    id: e.id,
    cwCats: cwCatsOf(e),
    // No `animated` here on purpose: the search endpoint reports false for every
    // upload, animated webp included, so the flag says nothing. Whether a heatsync
    // file moves is the file's business — deriveStaticEmoteSrc never reads the
    // flag for these urls (it always proxies a still unless animation is 'always').
  }))
}

// Provider → page-fetcher. Add a provider here + to MC_REMOTE_SOURCES and every
// loop below picks it up — no scattered ternaries to update.
const MC_PROVIDER_FETCHERS = {
  '7tv': mcSearch7tvApi,
  bttv: mcSearchBttvApi,
  ffz: mcSearchFfzApi,
  hs: mcSearchHsApi,
}

function mcResetProvider(p) {
  mcProviderResults[p] = []
  mcProviderSeenIds[p].clear()
  mcProviderSeenNames[p].clear()
  mcProviderEmptyRun[p] = 0
  mcProviderAhead[p] = null
  mcProviderPage[p] = 0
  mcProviderExhausted[p] = false
  mcProviderInFlight[p] = false
  mcProviderLastQuery[p] = mcProviderDone[p] = ''
}

// Fetch the next page for one provider and APPEND (dedup by id) to its
// accumulated results. Guarded so it's a no-op while a fetch is in flight or
// the provider is exhausted, so a load-more burst or rapid clicks can't pile
// up duplicate requests.
function mcFetchProviderPage(p, q) {
  if (!q || mcRoomOnly() || !mcPickerSources.has(p) || mcProviderExhausted[p] || mcProviderInFlight[p]) return
  const page = mcProviderPage[p] + 1
  const ac = new AbortController()
  _mcProviderAborts[p] = ac
  mcProviderInFlight[p] = true
  const fn = MC_PROVIDER_FETCHERS[p]
  if (!fn) {
    mcProviderInFlight[p] = false
    return
  }
  // the page-ahead read, if it is for exactly this query and page
  const ahead = mcProviderAhead[p]
  mcProviderAhead[p] = null
  const run = ahead && ahead.q === q && ahead.page === page ? ahead.promise : fn(q, ac.signal, { page })
  run
    .then((items) => {
      if (ac.signal.aborted || mcCurrentQuery !== q) return
      mcProviderInFlight[p] = false
      mcProviderPage[p] = page
      mcProviderLastQuery[p] = q
      // A short page means the tail — stop offering more for this provider.
      if (catalogPageIsLast(items, MC_PAGE_SIZE[p])) mcProviderExhausted[p] = true
      const seen = mcProviderSeenIds[p]
      let newNames = 0
      for (const it of items || []) {
        const key = it.id || it.name
        if (key && seen.has(key)) continue
        if (key) seen.add(key)
        mcProviderResults[p].push(it)
        // exact-name uploads each show (see mcRerenderSearch), so they count as new
        const shown = it.name && it.name.toLowerCase() === q.toLowerCase() ? key : it.name
        if (shown && !mcProviderSeenNames[p].has(shown)) {
          newNames++
          mcProviderSeenNames[p].add(shown)
        }
      }
      // A page of repeats shows the reader nothing, and 'load more' looks dead.
      // Keep going (bounded) until a page adds a name or the provider runs out.
      mcProviderEmptyRun[p] = newNames ? 0 : mcProviderEmptyRun[p] + 1
      if (!newNames && page > 1 && !mcProviderExhausted[p]) {
        if (mcProviderEmptyRun[p] >= MC_EMPTY_PAGES_MAX) mcProviderExhausted[p] = true
        else
          setTimeout(() => {
            if (mcCurrentQuery === q) mcFetchProviderPage(p, q)
          }, 0)
      }
      if (newNames && !mcProviderExhausted[p]) mcPrefetchAhead(p, q, page + 1)
      document.dispatchEvent(new CustomEvent('hs-mc-search-results-ready', { detail: { query: q, provider: p } }))
    })
    .catch((err) => {
      if (ac.signal.aborted || err?.name === 'AbortError') return
      mcProviderInFlight[p] = false
      // Stop hammering a failing provider, but keep pages already fetched.
      mcProviderExhausted[p] = true
      document.dispatchEvent(new CustomEvent('hs-mc-search-results-ready', { detail: { query: q, provider: p } }))
    })
}

// Fetch page `page` for a slow provider ahead of the click and warm its images.
// Never touches the accumulated results; a miss just means the click fetches it.
function mcPrefetchAhead(p, q, page) {
  if (!MC_PREFETCH_AHEAD.has(p) || mcProviderAhead[p]) return
  const fn = MC_PROVIDER_FETCHERS[p]
  if (!fn) return
  const promise = fn(q, new AbortController().signal, { page })
  promise
    .then((items) => {
      if (mcCurrentQuery !== q) return
      for (const it of items || []) {
        if (!it.url) continue
        const im = new Image()
        im.decoding = 'async'
        im.src = it.url
      }
    })
    .catch(() => {
      // a failed read-ahead is not an error: the click fetches the page itself
      if (mcProviderAhead[p] && mcProviderAhead[p].promise === promise) mcProviderAhead[p] = null
    })
  mcProviderAhead[p] = { q, page, promise }
}

// Initial search for a new query — reset pagination per provider (aborting any
// stale in-flight page) and fetch page 1. A provider already holding results
// for this exact query is a cache hit (skipped), so re-toggling a chip or
// re-opening the picker doesn't refetch.
function mcTriggerProviderSearches(q) {
  for (const p of MC_REMOTE_SOURCES) {
    if (!q) {
      if (_mcProviderAborts[p]) {
        try {
          _mcProviderAborts[p].abort()
        } catch (_) {}
      }
      mcResetProvider(p)
      continue
    }
    if (!mcPickerSources.has(p)) {
      // Just-disabled provider — abort any in-flight page so it can't push a
      // stale result + fire a spurious repaint. Clear inFlight here: the
      // aborted fetch's .then/.catch bail early without resetting it, so
      // without this a later re-enable would leave the guard stuck and
      // load-more silently dead for the rest of the query.
      if (_mcProviderAborts[p]) {
        try {
          _mcProviderAborts[p].abort()
        } catch (_) {}
      }
      mcProviderInFlight[p] = false
      continue
    }
    // Cache hit: same query already resolved (results, or definitively exhausted
    // with zero results — don't refetch a known-empty provider on every toggle).
    if (mcProviderLastQuery[p] === q && (mcProviderResults[p].length > 0 || mcProviderExhausted[p])) continue
    if (_mcProviderAborts[p]) {
      try {
        _mcProviderAborts[p].abort() // kill a stale page (e.g. "xd" page 2) before the new query
      } catch (_) {}
    }
    mcResetProvider(p)
    mcFetchProviderPage(p, q)
  }
}

// Load-more — pull the next page from every enabled, non-exhausted provider.
function mcLoadMoreSearch() {
  const q = mcCurrentQuery
  if (!q) return
  for (const p of MC_REMOTE_SOURCES) mcFetchProviderPage(p, q)
}

const UNICODE_EMOJI_RE = /^[\p{Extended_Pictographic}\p{Emoji_Presentation}\uFE0F\u200D]+$/u

// the glyph + one trailing 0 is an emoji overlay marker, same meaning as ":name:0"
function isRawEmojiOverlayWord(w) {
  return w.length > 1 && w.endsWith('0') && UNICODE_EMOJI_RE.test(w.slice(0, -1))
}

// touching text never shrinks an emoji: a space goes between an emoji and the characters beside it (a keycap's
// combining mark, U+20E3, is part of its emoji: 0️⃣ stays whole)
function splitEmojiEdges(s) {
  return s
    .replace(
      /([\p{Extended_Pictographic}\p{Emoji_Modifier}\uFE0F])(?=[^\s\p{Extended_Pictographic}\p{Emoji_Modifier}\uFE0F\u200D\u20E3])/gu,
      '$1 ',
    )
    .replace(/([^\s\p{Extended_Pictographic}\p{Emoji_Modifier}\uFE0F\u200D])(?=\p{Extended_Pictographic})/gu, '$1 ')
}
const WS_RE = /^\s+$/
const LINK_RE = /^(https?:\/\/\S+|[a-z0-9-]+(\.[a-z0-9-]+)+\/\S*)/i
// a word with a direction override in it is never a link: it reads as another address than the one it opens
// ("…/gpj.exe" after an override draws as "exe.jpg"). no real address holds one; the word stays text
const BIDI_CONTROL_RE = /[\u202a-\u202e\u2066-\u2069]/

// Emote size (1, 2, or 4)
let emoteSize = 1

// Animate-emotes mode (registry: animateEmotes): 'always' | 'hover' | 'never'.
// hover and never both RENDER static srcs — hover swaps a row's emotes to
// data-emote-url while the pointer is on it (listener in main.js). Static
// srcs are each CDN's native static variant (zero server load); only URLs
// with no known static form route through heatsync's emote proxy with
// static=1 (server extracts the first frame, 30-day immutable cache).
// data-emote-url keeps the ORIGINAL url for tooltips/copy/re-add.
let emoteAnimationMode = 'always'
// Mode-independent half of staticEmoteSrc below — the offscreen idle gate
// needs the static variant of a URL even while emoteAnimationMode is
// 'always' (that's the one mode staticEmoteSrc itself short-circuits on).
// The one static-url deriver; nothing else computes a static variant.
// `animated` is the emote's own flag (7TV/FFZ/BTTV metadata). 7TV and BTTV only
// host a static file for ANIMATED emotes — asking for it on a static emote is a
// 404, which the page-wide img-error fallback then retried through
// heatsync.org once per img (86 requests / 30s on one busy twitch channel; the
// bttv half was still 45 / 30s on 10-04, and the retry 404s too — a broken img).
// Unknown (inventory rows carry no flag) keeps the original url: an animated
// emote keeps animating offscreen, a static one never 404s.
function deriveStaticEmoteSrc(url, animated) {
  if (!url) return url
  if (url.indexOf('/api/emote-proxy') !== -1) return url
  // 7TV: Nx.{avif,webp,gif} → Nx_static.{avif,webp,gif} (covers avif, which
  // the old gif/webp-only regex missed on Chrome)
  if (url.includes('cdn.7tv.app')) {
    if (animated !== true) return url
    return url.replace(/\/(\dx)\.(avif|webp|gif)(\?|$)/i, '/$1_static.$2$3')
  }
  // Twitch native: /default/ format token → /static/ (extensionless URLs;
  // identical image for non-animated emotes, so no animated-detection needed)
  if (url.includes('static-cdn.jtvnw.net/emoticons/')) return url.replace('/default/', '/static/')
  // BTTV: /emote/{id}/{size} → /emote/{id}/static/{size}
  if (url.includes('cdn.betterttv.net/emote/')) {
    if (animated !== true) return url
    return url.replace(/(\/emote\/[a-f0-9]+)\//i, '$1/static/')
  }
  // Kick: extensionless /fullsize URLs have no CDN static variant — proxy
  // them (files.kick.com is allowlisted server-side; static pngs pass through)
  if (/files\.kick\.com\/emotes\//i.test(url))
    return `https://heatsync.org/api/emote-proxy?url=${encodeURIComponent(url)}&static=1`
  if (!/\.(gif|webp)(\?|$)/i.test(url)) return url
  return `https://heatsync.org/api/emote-proxy?url=${encodeURIComponent(url)}&static=1`
}
function staticEmoteSrc(url, animated) {
  if (emoteAnimationMode === 'always' || !url) return url
  return deriveStaticEmoteSrc(url, animated)
}

// ── offscreen idle gate (animateEmotes: 'always') ───────────────────────────
// 'hover'/'never' already render static srcs (see staticEmoteSrc above) — the
// only mode with a real cost is 'always', where every row's animated
// webp/avif keeps its own decoder running for as long as the img stays in
// the DOM. At DOM_RENDER_CAP=500 a busy channel means ~470 offscreen rows
// decoding animation forever. Same tax paints.js's viewport gate exists for
// (see its "viewport gate" section) — a CSS animation can be paused, a
// decoded raster image can't, so the only lever is swapping the img away
// from the animated url while it's off-screen and swapping it back with
// enough runway (rootMargin) that a scroll never uncovers a frozen frame.
//
// Reuses the render path's own primitives instead of forking a second static-url deriver or stash
// convention: data-emote-url on the wrapper (set at render time) is already the stable ORIGINAL
// animated url, so there is nothing to stash — restoring is just writing that same url back.
// The pane watcher (emote-sprite.js) is what asks this gate about a row; a scroll no longer has to.
const hsIdleEmoteRows = new Set()
let hsIdleEmoteObserver = null
let hsIdleEmoteSweepScheduled = false
let hsIdleEmoteSweepForced = false
let hsIdleEmoteLastDiscoverAt = 0
const HS_EMOTE_IDLE_DISCOVER_MIN_MS = 250

/** Swap (or restore) every animated emote img in one row. Class/src writes
 * only — no layout read, so this is safe to call straight from an IO
 * callback without fighting the chat pane's scroll-pin. */
function hsSwapRowEmotesForIdle(row, idle) {
  for (const img of row.querySelectorAll('img.hs-mc-emote')) {
    const wrap = img.closest('.hs-mc-emote-wrapper')
    const orig = wrap?.dataset?.emoteUrl
    if (!orig) continue
    if (idle) {
      // A sprite leaves with the row (emote-sprite.js); the img under it is
      // already on its static frame, so the guard below keeps it there.
      hsSpriteDrop(img, wrap)
      // Only swap a row still showing the true original — a static/avif
      // fallback already in place (hsStaticFell/hsAvifFell) or a prior idle
      // swap must not be clobbered.
      if (img.src !== orig) continue
      const staticSrc = deriveStaticEmoteSrc(orig, wrap.dataset.animated === '1')
      if (staticSrc === orig) continue // no static variant for this CDN/url
      img.src = staticSrc
    } else if (hsSpriteTry(img, wrap, orig)) {
      // Back on screen as a sprite: every copy of this emote on the wall clock
      // (emote-sprite.js). The img stays on its static frame beneath it.
    } else if (img.src !== orig) {
      img.src = orig
    }
  }
}

function ensureHsEmoteIdleObserver() {
  if (hsIdleEmoteObserver || typeof IntersectionObserver !== 'function') return hsIdleEmoteObserver
  // No root, same reasoning as paints.js's viewport gate: this module
  // doesn't know which pane a row lives in. The margin keeps a screen of
  // rows warm either side so a scroll never uncovers a frozen frame.
  hsIdleEmoteObserver = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) hsSwapRowEmotesForIdle(entry.target, !entry.isIntersecting)
    },
    { rootMargin: '150% 0px' },
  )
  return hsIdleEmoteObserver
}

/** Drop targets that left the DOM — an IntersectionObserver holds its
 * targets strongly, and the hidden-tab shed + normal trim-to-cap both remove
 * rows continuously. Bounded by the observed count, no DOM query. */
function reapHsIdleEmoteRows(io) {
  for (const row of hsIdleEmoteRows) {
    if (!row.isConnected) {
      io.unobserve(row)
      hsIdleEmoteRows.delete(row)
    }
  }
}

/** Find rows we aren't watching yet. Rows are appended at several call
 * sites (initial render, live append, history restore) with no single
 * construction hook, so — same call as paints.js's discovery — a bounded
 * document query is what actually covers every one of them. */
function discoverHsIdleEmoteRows(io) {
  hsIdleEmoteLastDiscoverAt = Date.now()
  for (const row of document.querySelectorAll('.hs-mc-msg')) {
    if (hsIdleEmoteRows.has(row)) continue
    hsIdleEmoteRows.add(row)
    io.observe(row)
  }
}

function sweepHsEmoteIdleRows(force) {
  if (emoteAnimationMode !== 'always') return
  const io = ensureHsEmoteIdleObserver()
  if (!io) return
  reapHsIdleEmoteRows(io)
  if (force || Date.now() - hsIdleEmoteLastDiscoverAt >= HS_EMOTE_IDLE_DISCOVER_MIN_MS) discoverHsIdleEmoteRows(io)
  regateHsEmoteRows(io)
}

/** One sweep per frame — see paints.js's identical scheduler for why. */
function scheduleHsEmoteIdleSweep(force) {
  if (force) hsIdleEmoteSweepForced = true
  if (hsIdleEmoteSweepScheduled || typeof requestAnimationFrame !== 'function') return
  hsIdleEmoteSweepScheduled = true
  requestAnimationFrame(() => {
    hsIdleEmoteSweepScheduled = false
    const f = hsIdleEmoteSweepForced
    hsIdleEmoteSweepForced = false
    sweepHsEmoteIdleRows(f)
  })
}

/** A settings change out of 'always' must stop cleanly: unswap every row
 * still mid-gate, disconnect, and forget them — main-settings.js's emoteAnimation
 * applier calls this before its full re-render replaces the rows anyway,
 * but a row this exact tick hasn't been rebuilt yet must not linger frozen
 * on its static src. Switching back into 'always' just lets the next
 * scroll/pin re-arm the observer from scratch (ensureHsEmoteIdleObserver). */
function teardownHsEmoteIdleGate() {
  hsSpriteDropAll()
  if (hsIdleEmoteObserver) {
    for (const row of hsIdleEmoteRows) hsSwapRowEmotesForIdle(row, false)
    hsIdleEmoteObserver.disconnect()
  }
  hsIdleEmoteObserver = null
  hsIdleEmoteRows.clear()
}

// Scroll is when visibility changes, and also when a pane autoscrolls a new
// message in (scheduleScrollPin's scrollTop write fires it too). Capture so
// it hears every pane, passive so it never delays one. Reaping is cheap (no
// query) and runs every sweep; discovery is bounded above. sweepHsEmoteIdleRows
// itself no-ops outside 'always' mode, so this listener costs one flag check
// per scroll frame in 'hover'/'never'.
if (typeof document !== 'undefined' && document.addEventListener) {
  document.addEventListener('scroll', () => scheduleHsEmoteIdleSweep(false), { capture: true, passive: true })
}

/**
 * WHICH RUNG A SCREEN ACTUALLY NEEDS.
 *
 * ⛔ The setting was the only input. Measured on the live extension in Chrome
 * 2026-09-23, a busy channel: 247 `img.hs-mc-emote`, **0 with a srcset**, every
 * src the 1x rung. On a DPR-2 laptop or a phone that is a 32px file drawn into
 * a 32px box and upscaled — the same defect the site carried until fc066d6bb.
 *
 * ⭐ It costs no layout to fix, because the emote box is CSS: `height: auto`
 * with `max-height: var(--hs-emote-size)` (styles/10-emotes.css), and
 * max-height only ever SHRINKS. A 64px file in a 32px box renders 32px tall
 * with its aspect kept — so asking for a denser rung changes the pixels and
 * nothing else.
 *
 * ⚠ A `srcset` would be the web-standard answer and is the WRONG one HERE:
 * `hsSwapRowEmotesForIdle` parks offscreen animated emotes by assigning
 * `img.src`, and a srcset candidate outranks src — the offscreen animation
 * gate would silently stop working and every parked row would keep its
 * decoder running. One url keeps that gate honest.
 */
function hsWantedRung() {
  const dpr = typeof devicePixelRatio === 'number' && devicePixelRatio >= 1.5 ? 2 : 1
  // emoteSize is 1|2|4 and dpr doubles it; 8 does not exist, so 4 is the cap.
  // At size 4 on a retina screen the top rung is already all there is — an
  // honest limit, not a rounding error.
  return Math.min(4, emoteSize * dpr)
}

// One block key per emote (rule 9): the emote's own id/hash when a pool knows it, else the
// FULL base64 of its url (what content.js files natively) — never a prefix of the url,
// which was the same 24-32 bytes for every emote on one cdn and so blocked a whole
// provider. Keys stored by older builds are such prefixes: they can't be mapped back to an
// emote, so they simply stop matching anything (the name-keyed fallback keeps the hidden
// word hidden until the user unblocks it, which files a correct key from then on).
// url -> its block key. The law asks every candidate of a Tab whether it is blocked, and a btoa per url per Tab was
// the biggest cost of the Tab's own work; a url's key never changes
const _emoteUrlKeys = new Map()
function emoteBlockKey(name, url, hash) {
  if (hash) return String(hash)
  if (typeof url === 'string' && url) {
    let key = _emoteUrlKeys.get(url)
    if (key === undefined) {
      try {
        key = btoa(url)
      } catch {
        key = btoa(unescape(encodeURIComponent(url)))
      }
      if (_emoteUrlKeys.size >= 5000) _emoteUrlKeys.delete(_emoteUrlKeys.keys().next().value)
      _emoteUrlKeys.set(url, key)
    }
    return key
  }
  return name
}

// Is THIS emote blocked? Exact (rule 9): its own key is in the block set. A name-wide block
// survives only where no key can be told apart — the stored block carries no real key, or this
// emote has no hash and no url to key by. Blocking 7tv W never hides bttv W or a friend's W.
function emoteIsBlocked(rawName, emote) {
  const hash = emote?.hash ? String(emote.hash) : ''
  if (hash && blockedEmoteHashes.has(hash)) return true
  // nothing blocked by key: the url's key is not worked out at all
  if (emote?.url && blockedEmoteHashes.size && blockedEmoteHashes.has(emoteBlockKey(rawName, emote.url))) return true
  if (!blockedEmoteNames.has(rawName)) return false
  const urlKey = emote?.url ? emoteBlockKey(rawName, emote.url) : ''
  const recs = blockedFallbacksForName(rawName)
  if (!recs.length) return !hash // no record of which emote was blocked: a hashed one the set doesn't list is not it
  for (const fb of recs) {
    const fbKey = fb.hash && fb.hash !== rawName ? String(fb.hash) : ''
    if (hash && fbKey && hash === fbKey) return true
    if (fb.url && emote?.url) {
      if (emoteAssetKey(fb.url) === emoteAssetKey(emote.url)) return true
    } else if (!hash && !urlKey) return true
    else if (!fbKey && !hash) return true
  }
  return false
}

// Is this rendered wrapper the SAME emote as (hash, url)? A block or unblock repaints only the
// emote that was acted on (rule 9/10) — never every wrapper that happens to share its name.
// Bare log <img>s carry no identity, so they keep following the name.
function wrapperIsEmote(w, hash, url) {
  if (!w || w.tagName === 'IMG') return true
  const wh = w.dataset?.emoteHash
  if (wh && hash && wh === String(hash)) return true
  // hashes are filed in different namespaces (a room's 7tv emote carries the 7tv id, a saved copy the
  // server's sha of its url): two that differ only say "unknown", so the picture itself decides
  const wu = w.dataset?.emoteUrl
  if (wu && url) return emoteAssetKey(wu) === emoteAssetKey(url)
  return !(wh && hash)
}

// The picture behind an emote url, with the size file dropped (…/ID/2x.webp → …/ID),
// so one emote fetched at two rungs compares equal and two emotes never do.
function emoteAssetKey(url) {
  if (typeof url !== 'string' || !url) return ''
  const u = url.replace(/^https?:\/\//i, '').replace(/[?#].*$/, '')
  return u.replace(/\/(?:\d+x?(?:\.(?:webp|avif|png|gif))?|default|fullsize)$/i, '')
}

// Does this picture move? The flag is 7tv's / bttv's / ffz's own, on the entries of the room's and the
// globals' pools. A record built anywhere else carries none: your inventory (the server's rows have no
// such column), a server ref, a removed copy, a kick or twitch emote. The shared clock (emote-sprite.js)
// only takes an emote stamped animated, so such a copy played raw on the browser's own clock beside the
// strips (2026-11-25 LICK; 2026-12-08 YeppersRapThis, a 7tv emote no room pool held). The pools teach
// this set by PICTURE, not name. A picture nothing called animated is UNKNOWN, never a still: stamped
// "?", and the gate asks the file; it must not ask for a `_static` file, which 7tv answers with a 404.
const hsAnimatedPictures = new Set()
function hsNoteAnimated(e) {
  if (e.animated !== true || !e.url) return
  const k = emoteAssetKey(e.url)
  if (hsAnimatedPictures.size > 4999 && !hsAnimatedPictures.has(k))
    hsAnimatedPictures.delete(hsAnimatedPictures.values().next().value)
  hsAnimatedPictures.add(k)
}
/** true: it moves. false: the record says it is a still. null: nothing says, so ask the file. */
const emoteMotion = (e, url = e?.url) =>
  typeof e?.animated === 'boolean' ? e.animated : hsAnimatedPictures.has(emoteAssetKey(url)) || null
/** The stamp the idle gate reads: "1" moves, "?" unknown, none a still. */
const hsMotionAttr = (m) => (m === null ? ' data-animated="?"' : m ? ' data-animated="1"' : '')

// Is this resolved emote the one the viewer owns under that name? Same name alone
// is not enough: the room's W and your W are two emotes (rule 10).
function isViewerEmote(name, emote) {
  if (!emote || !inventoryEmotes.has(name)) return false
  const mine = viewerPersonalEmotes.get(name)
  if (!mine) return true // inventory loaded, picture not yet — name is all there is
  if (mine === emote) return true
  if (mine.hash && emote.hash && String(mine.hash) === String(emote.hash)) return true
  // a differing hash is no proof of a different emote: a room's 7tv emote carries the 7tv id, your saved
  // copy of it the server's sha of its url (2026-12-26 HEH: the line drawn while the save was in flight
  // said "saved", every row after it "7tv"). Two files are two emotes; one file is one emote.
  const a = emoteAssetKey(mine.url)
  const b = emoteAssetKey(emote.url)
  if (a && b) return a === b
  return !(mine.hash && emote.hash)
}

// Wrapper-side form for the right-click path: a rendered wrapper carries its url and hash.
function isViewerEmoteUrl(name, url, hash) {
  return isViewerEmote(name, { url, hash })
}

// Upgrade emote URL to match current emote size setting.
// Memoized: input URLs are bounded by emote count (~few thousand). Cache
// resets when the wanted rung changes — same input → same output otherwise.
// The file itself is hsEmoteFileUrl's (emote-rungs.js): native chat rows ask the
// same function, so a copy of one picture is one url wherever it is drawn.
let _resCacheSize = 1
const _resCache = new Map()
function getChatResUrl(url, variants, big) {
  if (!url) return url
  // a big emote-only line (emote-big.js) takes the next rung up, so twice the size stays sharp
  const want = big ? hsBigRung(hsWantedRung()) : hsWantedRung()
  // An advertised-variants emote is a handful of regex steps and its answer
  // depends on the record, not just the url, so it skips the url-keyed cache.
  // A big line's rung is not the one the cache is keyed on: same skip.
  if (variants || big) return hsEmoteFileUrl(url, want, variants)
  // Keyed on the EFFECTIVE rung, not on emoteSize: dragging the window to a
  // monitor with a different pixel ratio changes the answer without the
  // setting moving, and a cache keyed on the setting would keep serving the
  // old screen's file.
  if (_resCacheSize !== want) {
    _resCache.clear()
    _resCacheSize = want
  }
  const hit = _resCache.get(url)
  if (hit !== undefined) return hit
  const out = hsEmoteFileUrl(url, want)
  _resCache.set(url, out)
  if (_resCache.size > 2000) _resCache.delete(_resCache.keys().next().value)
  return out
}

// The file a message-box chip draws: the one a chat row draws under the animate-emotes setting. The animated
// file while it is 'always' (the browser plays it, nothing is decoded per key), the still one for 'hover' and
// 'never' (the box has no row to hover). Read when the chip is built; a chip already in the box keeps its file.
function boxEmoteSrc(emote) {
  return staticEmoteSrc(getChatResUrl(emote.url, emote.variants), emoteMotion(emote) === true)
}

// Upgrade emote URL to highest resolution for tooltip
function getHighResUrl(url) {
  if (!url) return url
  // 7TV: /1x → /4x
  if (url.includes('cdn.7tv.app')) {
    return url.replace('/1x', '/4x').replace('/2x', '/4x').replace('/3x', '/4x')
  }
  // BTTV: /1x → /3x (max)
  if (url.includes('cdn.betterttv.net')) {
    return url.replace('/1x', '/3x').replace('/2x', '/3x')
  }
  // FFZ: /1 → /4
  if (url.includes('cdn.frankerfacez.com')) {
    return url.replace(/\/1(?=\.|$)/, '/4').replace(/\/2(?=\.|$)/, '/4')
  }
  // Twitch: /1.0 → /3.0 (max)
  if (url.includes('static-cdn.jtvnw.net')) {
    return url.replace('/1.0', '/3.0').replace('/2.0', '/3.0')
  }
  // our own uploads: the chat shows a smaller copy, a tooltip wants the original
  return hsOwnCanonicalUrl(url)
}

// The headings of the untyped picker's sections (the order is the law adapter's, LAW_BROWSE_ORDER).
// 'set' = anything you own (state === 'owned'), whatever provider it came from: a 7tv emote in
// your set sits with your set, not under 7TV.
const SECTION_LABELS = {
  set: 'yours',
  '7tv': '7TV',
  bttv: 'BTTV',
  ffz: 'FFZ',
  twitch: 'Twitch',
  kick: 'Kick',
  heatsync: 'Heatsync',
}

// The recents row: the pictures you sent last (emote-law-usage.js), drawn first and omitted while
// empty. A recent emote also appears in its source section below — intended, mirrors Discord.
function buildRecentSection() {
  const emotes = lawRecentTiles([viewerPersonalEmotes, ...activeTabEmotePools(), emoteCache])
  return emotes.length ? { key: 'recent', label: t('btn_recent'), emotes } : null
}

// The untyped picker: your favorites, the pictures you sent last, then the law's browse of the open
// tab (emote-law-offer.js lawBrowseSections): yours, the room's, the globals by provider.
function groupEmotes() {
  const sections = lawBrowseSections(activeTabEmotePools(), { ...SECTION_LABELS, channel: t('btn_tab_channel') })
  const recent = buildRecentSection()
  if (recent) sections.unshift(recent)
  const fav = hsFavSection([viewerPersonalEmotes, ...activeTabEmotePools(), emoteCache])
  if (fav) sections.unshift(fav)
  // one name = one picture = one tile: a picture this room answers its name with another of is not drawn
  return sections
    .map((s) => ({ ...s, emotes: s.emotes.filter(([n, e]) => !lawTileHidden(n, e)) }))
    .filter((s) => s.emotes.length)
}

// Chunked lazy render: with 2k+ emotes, building all <img> up-front blocks
// the main thread for hundreds of ms. Split each section into chunks of
// CHUNK_SIZE; render placeholder divs with estimated min-heights so the
// scrollbar is correct, then populate each chunk via IntersectionObserver
// as it nears the viewport. All emote name/url/source strings remain
// escapeHtml'd inside emoteImgHtml() at populate time.
const CHUNK_SIZE = 96
// Per-bundle-eval token for the picker click re-attach guard (see the
// picker.addEventListener block) — unique every content-script context.
const _HS_PICKER_CLICK_CTX = `ctx_${Math.random().toString(36).slice(2)}`
const _chunkStore = new Map()
/**
 * One observer PER scroll root, not one globally.
 *
 * An IntersectionObserver bakes its `root` in at construction, and a target that
 * is not a descendant of that root is never reported as intersecting. The cache
 * used to be a single observer returned for any root, so whichever scope called
 * first won: attachChunkObserver runs with the search `grid` at two sites and
 * with the whole `picker` at a third, and if the grid got there first every
 * picker-level chunk was handed an observer rooted inside the grid and could
 * never fire. Nothing threw — the chunks simply stopped lazy-filling on scroll,
 * masked by renderVisibleChunks eagerly filling the first 16.
 */
const _chunkObservers = new Map()

function clearChunkStore() {
  _chunkStore.clear()
  for (const obs of _chunkObservers.values()) obs.disconnect()
  _chunkObservers.clear()
}

// Fill one chunk placeholder from its stored emote data. Returns true if filled.
function _fillChunk(el) {
  const key = el.dataset.chunkKey
  const data = _chunkStore.get(key)
  if (!data) return false
  const pools = activeTabEmotePools()
  el.innerHTML = data.map((tile) => emoteImgHtml(tile, pools)).join('')
  el.style.minHeight = ''
  el.classList.add('hs-mc-chunk-ready')
  return true
}

function ensureChunkObserver(scrollRoot) {
  const cached = _chunkObservers.get(scrollRoot)
  if (cached) return cached
  const obs = new IntersectionObserver(
    // Second callback arg, not the outer binding: an observer should unobserve
    // through ITSELF, so this cannot drift if the cache shape changes again.
    (entries, self) => {
      for (const e of entries) {
        if (!e.isIntersecting) continue
        _fillChunk(e.target)
        self.unobserve(e.target)
      }
    },
    { root: scrollRoot, rootMargin: '300px 0px', threshold: 0 },
  )
  _chunkObservers.set(scrollRoot, obs)
  cleanup.trackObserver(obs)
  return obs
}

// The IntersectionObserver never fires while the tab is hidden/occluded (a
// background OBS popout, an unfocused window), so a picker opened there stayed
// blank forever. Immediately fill every chunk already within the scroll
// viewport (+ lookahead) on open, so the picker is never empty regardless of IO
// timing or visibility; the observer still lazy-fills the rest on scroll. Capped
// so a not-yet-laid-out grid can't force a full synchronous render.
function renderVisibleChunks(scope) {
  const scrollRoot = scope.querySelector('.hs-mc-picker-scroll') || scope
  const vh = scrollRoot.clientHeight
  if (!vh) return // no layout yet — the observer covers it once shown
  const cutoff = (scrollRoot.scrollTop || 0) + vh + 400
  let filled = 0
  for (const el of scope.querySelectorAll('.hs-mc-picker-chunk:not(.hs-mc-chunk-ready)')) {
    if (el.offsetTop > cutoff) continue
    if (_fillChunk(el)) {
      _chunkObservers.get(scrollRoot)?.unobserve(el)
      if (++filled >= 16) break
    }
  }
}

function attachChunkObserver(scope) {
  const scrollRoot = scope.querySelector('.hs-mc-picker-scroll') || scope
  const obs = ensureChunkObserver(scrollRoot)
  scope.querySelectorAll('.hs-mc-picker-chunk:not(.hs-mc-chunk-ready)').forEach((el) => {
    obs.observe(el)
  })
  renderVisibleChunks(scope)
}

function estimateChunkHeight(count) {
  const perRow = 7
  const rowHeight = 36
  return Math.ceil(count / perRow) * rowHeight
}

function renderEmoteSections(sections, emptyMsg = t('mc_emote_no_loaded'), opts) {
  clearChunkStore()
  if (!sections.length) {
    // Cold-start: personal + channel + global caches are all empty. Not the
    // "no search matches" case (that passes opts.search + its own emptyMsg)
    // — point the user at the one-click channel import instead of a dead end.
    const channel = emoteColdStartChannel(opts)
    if (channel) return renderEmoteColdStart(channel)
    return `<div class="hs-mc-picker-empty">${escapeHtml(emptyMsg)}</div>`
  }
  const rows = sections
    .map((s, si) => {
      const chunks = []
      for (let i = 0; i < s.emotes.length; i += CHUNK_SIZE) {
        chunks.push(s.emotes.slice(i, i + CHUNK_SIZE))
      }
      const chunksHtml = chunks
        .map((c, ci) => {
          const key = `${si}-${ci}`
          _chunkStore.set(key, c)
          const h = estimateChunkHeight(c.length)
          return (
            '<div class="hs-mc-picker-section-grid hs-mc-picker-chunk" data-chunk-key="' +
            key +
            '" style="min-height:' +
            h +
            'px"></div>'
          )
        })
        .join('')
      const header = `<div class="hs-mc-picker-section-header">${escapeHtml(s.label)} <span class="hs-mc-picker-section-count">${s.emotes.length}</span></div>`
      return `
      <div class="hs-mc-picker-section" role="group" aria-label="${escapeHtml(s.label)}" data-section-key="${escapeHtml(s.key)}">
        ${header}
        ${chunksHtml}
      </div>`
    })
    .join('')
  return `<div id="hs-mc-emote-list" role="listbox" aria-label="${escapeHtml(t('mc_emo_tab_emotes'))}">${rows}</div>`
}

/**
 * The channel whose import the empty picker offers, or '' for the plain empty message. Not while
 * searching, not on a youtube /watch page (getCurrentChannel() is the VIDEO id there: the channel is
 * not known until the page resolves it, and an import pointed at a video id imports nothing). Signed out it saves the
 * channel's 7tv/bttv/ffz pictures on this device.
 */
function emoteColdStartChannel(opts) {
  if (opts?.search) return ''
  const onVideo =
    location.hostname.includes('youtube.com') && parseYoutubeChannelType(location.pathname, location.search) === 'video'
  return (!onVideo && getCurrentChannel()) || ''
}

// Empty-inventory cold-start: point a fresh/logged-out-of-emotes user straight
// at the one-click channel import instead of a dead-end "no emotes" message.
// Mirrors src/content/heatsync-button.js's renderInventoryColdStart pattern; button
// reuses the existing .hs-mc-load-more style (no new button chrome).
function renderEmoteColdStart(channel) {
  const safeCh = escapeHtml(channel)
  return `
    <div class="hs-mc-picker-empty hs-mc-cold-start">
      <div class="hs-mc-cold-start-title">${escapeHtml(t('mc_emote_cold_start_title'))}</div>
      <div class="hs-mc-cold-start-sub">${escapeHtml(t('mc_emote_cold_start_sub', [channel]))}</div>
      <button type="button" class="hs-mc-load-more hs-mc-cold-start-import" data-channel="${safeCh}">${escapeHtml(t('mc_emote_cold_start_import', [channel]))}</button>
    </div>`
}

// One-click "import all of a channel's 7TV/BTTV/FFZ emotes into your set" —
// same server endpoint as src/content/heatsync-button.js's hsImportChannel.
async function hsMcImportChannelEmotes(btn, channel) {
  if (!channel || btn.disabled) return
  const noAccount = hsAuthToken === false
  if (!noAccount && hsSignedOutGate()) return
  btn.disabled = true
  const label = btn.textContent
  btn.textContent = t('mc_emote_cold_start_importing')
  try {
    if (noAccount) {
      // no account: the channel's third-party pictures are kept on this device (your-emotes.js)
      if (!(await hsYoursSaveChannel())) throw new Error('save failed')
      return
    }
    const platform = hostPlatform === 'yt' ? 'youtube' : hostPlatform || 'twitch'
    const resp = await apiFetch('/api/user/emotes/import-channel', {
      method: 'POST',
      auth: true,
      body: { channel, platform },
    })
    if (resp && resp.ok !== false) {
      const n = resp.data?.imported ?? resp.imported ?? resp.data?.count ?? '?'
      showToast(t('mc_emote_cold_start_imported', [String(n)]), 'success')
      markPickerDirty()
      await loadEmotes()
      showEmotePicker(pickerTab)
    } else {
      btn.textContent = t('mc_emote_cold_start_failed')
      if (!hsNeedsAccount(resp)) showToast(resp?.error || t('mc_emote_cold_start_failed'), 'error')
      setTimeout(() => {
        btn.textContent = label
        btn.disabled = false
      }, 2000)
    }
  } catch (_) {
    btn.textContent = t('mc_emote_cold_start_failed')
    showToast(t('mc_emote_cold_start_failed'), 'error')
    setTimeout(() => {
      btn.textContent = label
      btn.disabled = false
    }, 2000)
  }
}

// the one-letter corner mark of a picker tile: who sees the emote if sent FROM THIS ROOM, from the law's
// own function (lawTileSays, shared/emote-mark.ts) so the tile, the Tab readout, the site and both rust
// clients cannot disagree. a platform's own emote wears that platform's letter (T twitch, K kick, Y
// youtube: only its viewers see it), an addon's users-only picture that addon's (7 B F), a heatsync-only
// picture H, no mark for what everyone sees. a picture the room answers its name with another of is
// never drawn (lawTileHidden)
function emoteImgHtml([name, emote], pools) {
  // Filtered out for this viewer: the same labeled dashed box chat draws, no
  // image — you still see that the emote is in your set, just not what it is.
  const hiddenCat = hsEmoteHiddenForViewer(emote)
  if (hiddenCat) return cwStubHtml(escapeHtml(hiddenCat), escapeHtml(name))
  const isBlocked = emoteIsBlocked(name, emote) // this tile's emote, not every W of the name
  // 2-state picker: normal or blocked. `state` is still tracked on the img
  // dataset so findEmoteTarget can route blocked→unblock and the chat-row /
  // cross-user rendering pipelines that inspect it (lookupEmote, processEmotes)
  // keep working; visually the picker only renders the blocked dashed-rect or
  // nothing. The old green/orange "owned vs unadded" tier was confusing now
  // that 7TV discovery lives in tab-complete and slot fill happens silently
  // via auto-add-on-send — every emote in the picker is equally pasteable.
  const state = isBlocked ? 'blocked' : emote.state || 'global'
  // Category tell (decision surface): own-inventory entries carry cwCats
  // (server annotation, see hsOwnCwHiddenCat) — first category picks the
  // border color. Global/channel entries only ever have the nsfw bool, so
  // they fall back to the plain teal tell. Mirror of web's picker flagCat.
  const flagCat = Array.isArray(emote.cwCats) && emote.cwCats[0]
  const nsfwTag = emote.nsfw || flagCat ? ' hs-state-nsfw' : ''
  const cwAttr = flagCat ? ` data-cw="${escapeHtml(flagCat)}"` : ''
  const wrapCls = (isBlocked ? 'hs-mc-picker-emote-wrap blocked' : 'hs-mc-picker-emote-wrap') + nsfwTag
  const safeName = escapeHtml(name)
  // who sees it if you send it from here, in the Tab readout's own words (a variant = not loaded in this room)
  const says = lawTileSays(name, emote, emote.variant ? 'catalog' : emote.state === 'owned' ? 'own' : 'global')
  const who = audienceWords(says).t
  // the corner mark (one css rule reads it); the words stay in the title and the label
  const markAttr = says.mark ? ` data-mark="${escapeHtml(says.mark)}"` : ''
  // The picker grid is a FIXED 32px box (.hs-mc-picker-emote, max-height:32px)
  // — it does not move with the emote-size setting, so it asks for the rung the
  // SCREEN needs and nothing else. Same reasoning as getChatResUrl: max-height
  // only shrinks, so a denser file changes the pixels and not the layout.
  const scope = pools ? lawScopeOf(emote, pools, emoteCache) : emote.scope
  const pickerUrl = hsRungUrl(emote.url, typeof devicePixelRatio === 'number' && devicePixelRatio >= 1.5 ? 2 : 1)
  return `<span class="${wrapCls}" role="option" aria-selected="false" aria-label="${safeName} · ${escapeHtml(who)}" data-name="${safeName}"${cwAttr}${markAttr}><img src="${escapeHtml(pickerUrl)}" alt="${safeName}" title="${safeName} (${escapeHtml(emote.source)} · ${escapeHtml(who)})" class="hs-mc-picker-emote hs-emote-${escapeHtml(emote.source)}" data-name="${safeName}"${emote.variant ? ` data-variant="${escapeHtml(emote.variant)}"` : ''} data-source="${escapeHtml(emote.source)}"${scope ? ` data-scope="${escapeHtml(scope)}"` : ''} data-state="${escapeHtml(state)}" loading="lazy"></span>`
}

/**
 * Emote picker — DOM is built once and cached; subsequent opens just toggle
 * `.visible` (no innerHTML reparse). Idle prebuild after loadEmotes() makes
 * even the very first click open instantly. Cache invalidates on channel
 * switch, emote-size change, or any emote-cache reload via markPickerDirty().
 */
/**
 * The picker's tabs, in order.
 *
 * A table, not hand-written buttons: the tab bar used to live INSIDE the
 * `showTwitchTab` ternary, so a kick or youtube viewer got no tab bar at all —
 * which was invisible while twitch was the only thing on the other side of it,
 * and would have hidden the gifs tab from two platforms out of three. `when`
 * is the per-tab answer to "does this host have it", and adding a tab is one
 * entry here plus one renderer.
 */
const MC_PICKER_TABS = [
  { id: 'emotes', labelKey: 'mc_emo_tab_emotes' },
  { id: 'emoji', labelKey: 'mc_emo_tab_emoji' },
  { id: 'gifs', labelKey: 'mc_emo_tab_gifs' },
  { id: 'twitch', label: 'twitch', when: () => hostPlatform === 'twitch' },
  { id: 'kick', label: 'kick', when: () => hostPlatform === 'kick' },
  { id: 'youtube', label: 'youtube', when: () => hostPlatform === 'yt' },
]

function mcVisiblePickerTabs() {
  return MC_PICKER_TABS.filter((t) => !t.when || t.when())
}

let pickerTab = 'emotes'
let _pickerBuiltKey = null
let _pickerPrebuildScheduled = false

function pickerCacheKey() {
  // pickerTab is intentionally NOT in the key — switching the active tab
  // (emotes ↔ twitch) just toggles display, no rebuild needed.
  const ch = currentTab || getCurrentChannel() || '_'
  let chSize = 0
  for (const pool of activeTabEmotePools()) chSize += pool.size
  // _blockedRev: a cross-device block/unblock (applyBlockedHashDelta) changes
  // no size here — without it a rebuild triggered by an unrelated key change
  // would be the only thing correcting a stale cached picker DOM.
  // the recents row too: another tab on this site writes the same list
  let recent = ''
  try {
    recent = localStorage.getItem(LAW_RECENT_KEY) || ''
  } catch (_) {}
  return `${ch}|${emoteSize}|${emoteCache.size}|${chSize}|${_blockedRev}|${recent}|${followerRev}`
}

function markPickerDirty() {
  _pickerBuiltKey = null
}

function prebuildPickerIdle() {
  if (_pickerPrebuildScheduled) return
  _pickerPrebuildScheduled = true
  // Firefox requires requestIdleCallback to be called with `this === window`;
  // a bare reference loses the binding and throws "called on an object that
  // does not implement interface Window". Bind explicitly, fall back to setTimeout.
  const idle = window.requestIdleCallback ? window.requestIdleCallback.bind(window) : (cb) => setTimeout(cb, 250)
  idle(
    () => {
      _pickerPrebuildScheduled = false
      if (typeof mcSignal !== 'undefined' && mcSignal.aborted) return
      const picker = document.getElementById('hs-mc-emote-picker')
      if (!picker) return
      // Don't rebuild while the user is actively inside the picker — the
      // innerHTML swap destroys the search input element + its typed value,
      // which manifests as "I clicked an emote and the picker reset to no
      // search". Cache key stays stale; next close+reopen rebuilds fresh.
      if (picker.classList.contains('visible')) return
      if (pickerCacheKey() !== _pickerBuiltKey) showEmotePicker('__prebuild')
    },
    { timeout: 1500 },
  )
}

function syncPickerTabDisplay(picker) {
  for (const tab of MC_PICKER_TABS) {
    const el = picker.querySelector(`#hs-mc-tab-${tab.id}`)
    if (el) el.style.display = pickerTab === tab.id ? 'flex' : 'none'
  }
  picker.querySelectorAll('.hs-mc-picker-tab').forEach((b) => {
    b.classList.toggle('active', b.dataset.tab === pickerTab)
  })
}

function showEmotePicker(tab = null) {
  const picker = document.getElementById('hs-mc-emote-picker')
  if (!picker) return

  // Sentinel: prebuild path — populate DOM but do NOT toggle visible.
  const isPrebuild = tab === '__prebuild'
  if (isPrebuild) {
    // Skip if already built for the current state
    if (pickerCacheKey() === _pickerBuiltKey) return
    // Fall through to build path; visible class is left untouched at end.
  } else if (tab) {
    pickerTab = tab
  } else if (picker.classList.contains('visible')) {
    picker.classList.remove('visible')
    hideInputBar()
    return
  }

  // Twitch features tab (predictions/polls/rewards/clip/popout/mod) needs the
  // twitch.tv page context for auth + GQL proxy. Hide it on YT/Kick host.
  const showTwitchTab = hostPlatform === 'twitch'
  if (!mcVisiblePickerTabs().some((t) => t.id === pickerTab)) pickerTab = 'emotes'

  // Cache hit → no rebuild, just sync which tab content is shown.
  if (!isPrebuild && pickerCacheKey() === _pickerBuiltKey && picker.firstChild) {
    syncPickerTabDisplay(picker)
    picker.classList.add('visible')
    syncPickerBox()
    hsPickerMemFill(picker)
    // Now that the picker has layout, fill any chunks the IntersectionObserver
    // never got to (first open in a hidden/occluded tab — IO doesn't fire there).
    renderVisibleChunks(picker)
    if (pickerTab === 'twitch') renderTwitchTab()
    if (pickerTab === 'kick') renderKickTab()
    if (pickerTab === 'youtube') renderYoutubeTab()
    if (pickerTab === 'emoji') hsOnEmojiTabShown()
    if (pickerTab === 'gifs') hsOnGifTabShown()
    hsPickerMemLand(picker)
    attachPickerCloseHandler(picker)
    return
  }

  // Cache miss → build full DOM synchronously (no chunks, no popping).
  // Merge channel emotes first (keeps 'channel' state), then globals.
  // All names/urls are pre-sanitized via escapeHtml in render helpers.
  const sections = groupEmotes()
  picker.innerHTML = `
      <div class="hs-mc-tab-content" id="hs-mc-tab-emotes" style="display: ${pickerTab === 'emotes' ? 'flex' : 'none'}; flex-direction: column;">
        <div class="hs-mc-picker-header">
          <div class="hs-mc-search-wrap">
            <span class="hs-mc-search-icon hs-glyph" aria-hidden="true">⌕</span>
            <input type="text" id="hs-mc-emote-search" placeholder="${t('mc_emote_search_placeholder')}" autocomplete="off" role="combobox" aria-label="${t('mc_emote_search_placeholder')}" aria-controls="hs-mc-emote-list" aria-autocomplete="list">
          </div>
          ${mcEmoteUploadHtml()}
        </div>
        <div class="hs-mc-picker-scroll" id="hs-mc-emote-grid">
          ${renderEmoteSections(sections)}
        </div>
      </div>
      ${hsEmojiTabHtml()}
      ${hsGifTabHtml()}
      ${
        showTwitchTab
          ? `<div class="hs-mc-tab-content" id="hs-mc-tab-twitch" style="display: ${pickerTab === 'twitch' ? 'flex' : 'none'}; flex-direction: column; padding: 8px 0;">
        <div class="hs-mc-pred-loading">${t('common_loading')}</div>
      </div>`
          : ''
      }
      ${
        hostPlatform === 'kick'
          ? `<div class="hs-mc-tab-content" id="hs-mc-tab-kick" style="display: ${pickerTab === 'kick' ? 'flex' : 'none'}; flex-direction: column; padding: 8px 0;"></div>`
          : ''
      }
      ${
        hostPlatform === 'yt'
          ? `<div class="hs-mc-tab-content" id="hs-mc-tab-youtube" style="display: ${pickerTab === 'youtube' ? 'flex' : 'none'}; flex-direction: column; padding: 8px 0;"></div>`
          : ''
      }
      <div class="hs-mc-picker-tabs">
        ${mcVisiblePickerTabs()
          .map(
            (tab) =>
              `<button class="hs-mc-picker-tab ${pickerTab === tab.id ? 'active' : ''}" data-tab="${escapeHtml(tab.id)}">${escapeHtml(tab.labelKey ? t(tab.labelKey) : tab.label)}</button>`,
          )
          .join('')}
      </div>
    `

  // Inject provider filter chips INSIDE the search wrap (not as a sibling
  // below it) so they sit on the right edge of the search input. Single
  // bordered row makes it unambiguous that these chips filter the search
  // input, not the emote grid below. Always visible on the emotes tab.
  const searchWrap = picker.querySelector('.hs-mc-search-wrap')
  if (searchWrap && !searchWrap.querySelector('.hs-mc-src-chips')) {
    const chipBar = document.createElement('div')
    chipBar.className = 'hs-mc-src-chips visible'
    chipBar.title = t('mc_emo_chips_title')
    for (const src of MC_REMOTE_SOURCES) {
      const btn = document.createElement('button')
      btn.className = `hs-mc-src-chip${mcPickerSources.has(src) ? ' active' : ''}`
      btn.dataset.src = src
      btn.textContent = src
      btn.type = 'button'
      chipBar.appendChild(btn)
    }
    // Exact-match filter chip — precision toggle (exact name only). White
    // outline sets it apart from the brand-colored provider chips.
    const exactBtn = document.createElement('button')
    exactBtn.className = `hs-mc-exact-chip${mcExactMatch ? ' active' : ''}`
    exactBtn.textContent = t('mc_emote_exact')
    exactBtn.title = t('mc_emo_exact_title')
    exactBtn.type = 'button'
    chipBar.appendChild(exactBtn)
    // "here": only what works in this room without a pick (setting pickerRoomOnly, alt+h). It takes the
    // provider chips away while it is on, so what it hides has no switch left to look broken
    const hereBtn = document.createElement('button')
    hereBtn.className = 'hs-mc-here-chip'
    hereBtn.textContent = t('mc_emote_here')
    hereBtn.title = t('mc_emo_here_title')
    hereBtn.type = 'button'
    chipBar.appendChild(hereBtn)
    mcPaintRoomOnly(chipBar)
    // Clicking a chip blurs the search input; preventDefault keeps focus.
    chipBar.addEventListener('mousedown', (e) => {
      if (e.target.closest('.hs-mc-src-chip, .hs-mc-exact-chip, .hs-mc-here-chip')) e.preventDefault()
    })
    searchWrap.appendChild(chipBar)
  }

  // Source chip click handler — toggle, persist, re-search.
  // stopPropagation prevents the document-level outside-click handler from
  // firing when chips are clicked at narrow viewports where they overflow
  // the picker's visible bounds and land outside picker.contains(target).
  picker.querySelectorAll('.hs-mc-src-chip').forEach((chip) => {
    chip.addEventListener('click', (e) => {
      e.stopPropagation()
      const src = chip.dataset.src
      if (mcPickerSources.has(src)) mcPickerSources.delete(src)
      else mcPickerSources.add(src)
      chip.classList.toggle('active', mcPickerSources.has(src))
      mcSaveSources()
      const q = (document.getElementById('hs-mc-emote-search')?.value || '').toLowerCase().trim()
      if (!q) return
      if (mcHasExternalSource()) mcTriggerProviderSearches(q)
      rerenderSearch(q)
    })
  })

  picker.querySelector('.hs-mc-here-chip')?.addEventListener('click', (e) => {
    e.stopPropagation()
    mcToggleRoomOnly()
  })

  // Exact-match chip — client-side filter, no refetch (results already cached).
  picker.querySelector('.hs-mc-exact-chip')?.addEventListener('click', (e) => {
    e.stopPropagation()
    mcExactMatch = !mcExactMatch
    e.currentTarget.classList.toggle('active', mcExactMatch)
    mcSaveExact()
    const q = (document.getElementById('hs-mc-emote-search')?.value || '').toLowerCase().trim()
    if (q) rerenderSearch(q)
  })

  // Search functionality (debounced). When external chips are on the query
  // fires the provider APIs (7TV v4 / BTTV / FFZ) in parallel. Local-only
  // mode keeps the original instant filter behaviour.
  // Local matches (your set, the channel, globals) need no network, so they
  // paint on the next frame — the 200ms wait used to sit in front of them too,
  // and every keystroke showed the previous query's grid for that long. Only
  // the provider requests keep the debounce, so a typed word is one request
  // per provider, not one per letter. mcCurrentQuery moves with the keystroke:
  // a provider page for an older query is dropped on arrival (its .then
  // compares against it), and mcRerenderSearch only folds in provider
  // results recorded for exactly this query.
  let _searchTimer = null
  let _searchFrame = 0
  const searchInput = document.getElementById('hs-mc-emote-search')
  searchInput?.addEventListener('input', (e) => {
    mcCurrentTyped = e.target.value.trim()
    const query = mcCurrentTyped.toLowerCase()
    mcCurrentQuery = query
    if (!_searchFrame) {
      _searchFrame = requestAnimationFrame(() => {
        _searchFrame = 0
        rerenderSearch(mcCurrentQuery)
      })
    }
    cleanup.clearTimeout(_searchTimer)
    _searchTimer = cleanup.setTimeout(() => {
      if (mcCurrentQuery !== query) return
      mcTriggerProviderSearches(query && mcHasExternalSource() ? query : '')
    }, 200)
  })

  // rerenderSearch is now module-scope (mcRerenderSearch) so async provider
  // result callbacks can call it directly.
  const rerenderSearch = mcRerenderSearch

  hsWireGifTab(picker)
  hsWireEmojiTab(picker)
  hsWirePickerNav(picker)
  hsWirePickerMem(picker)
  mcEmoteUploadWire(picker)

  // Emote size controls
  picker.querySelectorAll('.hs-mc-size-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const size = parseInt(btn.dataset.size, 10)
      setEmoteSize(size)
      // Update active state
      picker.querySelectorAll('.hs-mc-size-btn').forEach((b) => {
        b.classList.remove('active')
      })
      btn.classList.add('active')
    })
  })

  // Tab switching
  picker.querySelectorAll('.hs-mc-picker-tab').forEach((tabBtn) => {
    tabBtn.addEventListener('click', () => {
      const newTab = tabBtn.dataset.tab
      const oldTab = pickerTab
      pickerTab = newTab
      picker.querySelectorAll('.hs-mc-picker-tab').forEach((t) => {
        t.classList.remove('active')
      })
      tabBtn.classList.add('active')
      picker.querySelectorAll('.hs-mc-tab-content').forEach((c) => {
        c.style.display = 'none'
      })
      // Every tab content is a flex column; the old ternary listed the three
      // that were and fell through to `block` for a tab that never existed.
      const el = document.getElementById(`hs-mc-tab-${newTab}`)
      if (el) el.style.display = 'flex'
      if (newTab === 'twitch') renderTwitchTab()
      if (newTab === 'kick') renderKickTab()
      if (newTab === 'youtube') renderYoutubeTab()
      if (newTab === 'emoji') hsOnEmojiTabShown()
      if (newTab === 'gifs') hsOnGifTabShown()
      if (oldTab === 'twitch' && newTab !== 'twitch') stopPredictionPoll()
      // Leaving the gifs tab drops the in-flight request on the floor: its
      // .then() would otherwise land on a grid nobody is looking at.
      if (oldTab === 'gifs' && newTab !== 'gifs') hsLeaveGifTab()
    })
  })

  // Event delegation for emote clicks (single handler, works for chunked rendering).
  // Re-attach guard: must compare a PER-CONTEXT token, not a static version.
  // dataset lives on the shared DOM and survives an extension reload while
  // the listener's isolated world dies with the old context — a static
  // version check made the fresh context skip re-attach and every picker
  // click went dead until a full page refresh (hit live 2026-07-05 after a
  // night of dev reloads). The token is minted once per bundle eval, so a
  // new context always differs (re-attaches) and the same context never
  // double-attaches — robust regardless of expando/world visibility quirks.
  if (picker._hsClickCtx !== _HS_PICKER_CLICK_CTX) {
    picker._hsClickCtx = _HS_PICKER_CLICK_CTX
    // A 7TV tile that fails (the CDN throttles a burst, or an edge node is
    // cold) is retried once through heatsync's proxy, which fetches from the
    // server's own connection. Error events do not bubble, hence capture.
    picker.addEventListener(
      'error',
      (e) => {
        const im = e.target
        if (!im || !im.classList || !im.classList.contains('hs-mc-picker-emote')) return
        if (im.dataset.hsFb || !/^https:\/\/cdn\.7tv\.app\//.test(im.src)) return
        im.dataset.hsFb = '1'
        im.src = `https://heatsync.org/api/emote-proxy?url=${encodeURIComponent(im.src)}`
      },
      true,
    )
    picker.addEventListener('click', (e) => {
      // Cold-start import CTA (empty inventory) — one-click channel import.
      const coldBtn = e.target.closest('.hs-mc-cold-start-import')
      if (coldBtn) {
        e.stopPropagation()
        hsMcImportChannelEmotes(coldBtn, coldBtn.dataset.channel)
        return
      }
      const img = e.target.closest('.hs-mc-picker-emote')
      if (!img) return
      const name = img.dataset.name
      const input = document.getElementById('hs-mc-input')
      if (!input || !name) return

      // A search result, or a favorite this tab does not hold: this message's pick of its name.
      // A click never changes what you own. The line that carries the pick adds it to your set
      // as it leaves (autoAddInputEmotes), like a Tab-completed search result and like the site;
      // a pick you delete from the box, or never send, adds nothing.
      if (img.dataset.state === 'remote') {
        const remote = hsRemoteTile(name, img.dataset.variant)
        if (remote) {
          trackCompletionForAutoAdd({
            type: 'emote',
            name,
            url: remote.url,
            source: remote.provider || '7tv',
            id: remote.id,
            zeroWidth: !!remote.zeroWidth,
            remote: true,
            // the season's own picture of the name: this line's pick, never saved (trackCompletionForAutoAdd)
            ...(remote.season && { season: remote.season }),
          })
        }
      }

      if (wysiwygEnabled || !('value' in input)) {
        pasteEmoteToInput(name)
      } else {
        const pos = input.selectionStart || input.value.length
        const before = input.value.slice(0, pos)
        const after = input.value.slice(pos)
        const space = before.length > 0 && !before.endsWith(' ') ? ' ' : ''
        input.value = `${before + space + name} ${after}`
        pendingMessage = input.value
      }
      input.focus()
      // Stay open + flash, matching the input.js paste path for owned/global/
      // channel emotes — this delegate now only receives remote search results
      // (input.js eats every other state), and closing on those made search
      // multi-add feel broken next to grid multi-add.
      flashAllEmotes(name, 'hs-flash-paste')
    })

    // Provider search results land asynchronously — re-render when each one
    // arrives so the user sees the picture filling out instead of waiting
    // for the slowest provider.
    cleanup.addEventListener(
      document,
      'hs-mc-search-results-ready',
      (ev) => {
        if (ev.detail?.query !== mcCurrentQuery) return
        mcRerenderSearch(mcSearchAnswered(ev.detail))
      },
      'mc-search-results-ready',
    )
  }

  attachChunkObserver(picker)
  wireChunkRelease(picker.querySelector('#hs-mc-emote-grid'), (grid) => _chunkObservers.get(grid))

  _pickerBuiltKey = pickerCacheKey()

  // Prebuild path stops here — DOM is ready, picker stays hidden.
  if (isPrebuild) return

  picker.classList.add('visible')
  syncPickerBox()
  hsPickerMemFill(picker)
  // Picker now has layout — force-fill the visible chunks so a first open in a
  // hidden/occluded tab (where the IntersectionObserver never fires) isn't blank.
  renderVisibleChunks(picker)

  // ONE code path decides which tab is showing, including the first paint. The
  // emotes and twitch panes used to bake `display` into their own markup — a
  // second source of truth syncPickerTabDisplay then had to keep in step, and
  // a third pane would have had to remember to join in.
  syncPickerTabDisplay(picker)

  if (pickerTab === 'twitch') renderTwitchTab()
  if (pickerTab === 'kick') renderKickTab()
  if (pickerTab === 'youtube') renderYoutubeTab()
  if (pickerTab === 'emoji') hsOnEmojiTabShown()
  if (pickerTab === 'gifs') hsOnGifTabShown()
  hsPickerMemLand(picker)

  attachPickerCloseHandler(picker)
}

/** Size the open picker to exactly the message list's box.
 *
 * The picker used to be a fixed `min(400px, 60vh)` panel that the message list
 * shrank to make room for — on a tall chat that left a useless one-inch strip of
 * messages above a picker that still had to scroll. It now covers the whole chat
 * body instead: same top/height as #hs-mc-overlay, so the tab bar and the
 * composer stay visible and nothing has to reserve space for it.
 *
 * Mirroring the overlay's measured box (rather than per-layout top/bottom math)
 * is what makes this correct for every tab position, popout, and platform at
 * once — the overlay's box is already the answer to "where does chat live".
 */
function syncPickerBox() {
  const picker = document.getElementById('hs-mc-emote-picker')
  if (!picker?.classList.contains('visible')) return
  const overlay = document.getElementById('hs-mc-overlay')
  // No laid-out overlay (chat hidden, pre-mount) — leave the CSS box alone
  // rather than pinning height:0 and rendering an invisible picker.
  if (!overlay?.offsetHeight) return
  // offsetTop/offsetHeight are both relative to #hs-mc-container, which is the
  // picker's offsetParent too — no coordinate conversion, no reflow of others.
  picker.style.top = `${overlay.offsetTop}px`
  picker.style.height = `${overlay.offsetHeight}px`
  // !important: the per-tab-position layout rules pin `bottom` (some of them
  // with !important, which outranks a plain inline value), and top+height+bottom
  // together would over-constrain the box.
  picker.style.setProperty('bottom', 'auto', 'important')
}

// Blocked emotes: stored by HASH (matches background.js/server)
// blockedEmoteHashes = Set of hashes from storage
// blockedEmoteNames = Set of names (derived via hashToName lookup, for processEmotes)
let blockedEmoteHashes = new Set()
const blockedEmoteNames = new Set()
// Monotonic counter bumped whenever a name-resolvable block/unblock lands via
// applyBlockedHashDelta (cross-device push) — folded into pickerCacheKey so a
// picker rebuild triggered by an unrelated cache-key change (channel switch,
// emote count) doesn't serve pre-delta picker DOM. Local blockEmote/
// unblockEmote already patch picker wraps in place, so they don't need this.
let _blockedRev = 0

function rebuildBlockedNames() {
  blockedEmoteNames.clear()
  for (const hash of blockedEmoteHashes) {
    const name = hashToName.get(hash)
    if (name) blockedEmoteNames.add(name)
  }
  // Names persisted at block time — survive refresh even when hashToName can't
  // map the hash (blocked emote removed from set / not in any loaded cache).
  for (const [key, rec] of blockedEmoteFallback) blockedEmoteNames.add(rec.name || key)
  log(
    'Blocked names rebuilt:',
    blockedEmoteNames.size,
    'from',
    blockedEmoteHashes.size,
    'hashes +',
    blockedEmoteFallback.size,
    'fallback',
  )
}

async function loadBlockedEmotes() {
  try {
    const data = await browser.storage.local.get(['blocked_emotes'])
    blockedEmoteHashes = new Set(data.blocked_emotes || [])
    rebuildBlockedNames()
    log('Loaded', blockedEmoteHashes.size, 'blocked emote hashes')
  } catch (e) {
    log('Error loading blocked emotes:', e)
  }
}

// A blocked emote on a logs surface becomes a dashed box of EXACTLY the size the
// emote had (wide or skinny), so nothing around it moves. The pixel swap in css
// would collapse the width, so the size is pinned here before the state flips.
function hsPinLogEmoteSize(el, on) {
  const img = el.tagName === 'IMG' ? el : el.querySelector?.('img')
  if (!img || !img.closest('.hs-card-log-body, .hs-cl-list')) return
  if (!on) {
    img.style.removeProperty('--hs-lock-w')
    img.style.removeProperty('--hs-lock-h')
    return
  }
  const r = img.getBoundingClientRect()
  if (r.width > 2) img.style.setProperty('--hs-lock-w', `${r.width}px`)
  if (r.height > 2) img.style.setProperty('--hs-lock-h', `${r.height}px`)
}

// Diff-apply blocked changes from storage WITHOUT re-rendering the whole tab.
// The full-rerender path in the storage onChanged listener was the source of
// the right-click flicker (only at scroll-bottom, since renderMessages was
// gated on !isScrolledUp) and could revert a fresh optimistic toggle if
// storage hadn't caught up yet. This applies only the actual hash deltas.
function applyBlockedHashDelta(newHashesArr) {
  const newSet = new Set(newHashesArr || [])
  const toBlock = []
  for (const h of newSet) if (!blockedEmoteHashes.has(h)) toBlock.push(h)
  const toUnblock = []
  for (const h of blockedEmoteHashes) if (!newSet.has(h)) toUnblock.push(h)
  if (toBlock.length === 0 && toUnblock.length === 0) return
  const changedNames = []

  for (const hash of toBlock) {
    const name = hashToName.get(hash)
    blockedEmoteHashes.add(hash)
    if (!name) continue
    blockedEmoteNames.add(name)
    changedNames.push(name)
    // Persist the name (+url when resolvable) to the block fallback so a
    // cross-device block survives reload even when hashToName can't resolve the
    // hash next session (e.g. a sender-personal 7TV emote in no loaded cache).
    // Mirrors blockEmote's local path; persist is debounced/single-flight.
    {
      const _be = lookupEmote(name)
      const _u = typeof _be?.url === 'string' && /^https?:\/\//i.test(_be.url) ? _be.url : ''
      rememberBlockedEmote(name, _u, _be?.source || 'heatsync', _be?.zeroWidth, hash)
    }
    queryEmoteWrappers(name).forEach((w) => {
      if (w.classList.contains('hs-state-blocked') || !wrapperIsEmote(w, hash, '')) return
      hsPinLogEmoteSize(w, true)
      w.classList.remove(
        'hs-state-global',
        'hs-state-channel',
        'hs-state-owned',
        'hs-state-unadded',
        'hs-emote-highlight',
      )
      w.closest?.('.hs-mc-emote-stack')?.classList.remove('hs-stack-hl')
      w.classList.add('hs-state-blocked')
      w.dataset.state = 'blocked'
      const img = w.querySelector('img')
      if (img) {
        img.classList.remove('hs-emote-global', 'hs-emote-channel', 'hs-emote-owned', 'hs-emote-unadded')
        img.classList.add('hs-emote-blocked')
        img.dataset.state = 'blocked'
      }
    })
    // Cross-device block also has to reach the picker grid — mirrors
    // blockEmote's picker patch (the local-block path); without this a
    // WS-pushed block from another device leaves the picker tile pasteable.
    try {
      document.querySelectorAll(`.hs-mc-picker-emote-wrap[data-name="${CSS.escape(name)}"]`).forEach((w) => {
        w.classList.add('blocked')
        const img = w.querySelector('img')
        if (img) img.dataset.state = 'blocked'
      })
    } catch {}
    applyInputEmoteBlockState(name)
  }

  for (const hash of toUnblock) {
    const name = hashToName.get(hash)
    blockedEmoteHashes.delete(hash)
    if (!name) continue
    blockedEmoteNames.delete(name)
    changedNames.push(name)
    // Drop the persisted fallback too, else rebuildBlockedNames re-seeds this
    // name from blockedEmoteFallback on the next reload and the emote re-blocks
    // itself. Mirrors unblockEmote's cleanup; persist is debounced.
    if (forgetBlockedFallback(name, hash)) persistBlockedFallback()
    const emote = lookupEmote(name)
    const realUrl = emote?.url || ''
    // 2-state model: block never dropped this from the set (server preserves
    // user_emotes through block now), so restore to the natural state per
    // current inventory membership — owned if still in the slot map, channel/
    // global otherwise. No special-cased "heatsync→unadded" branch.
    const src = emote?.source || 'heatsync'
    const newState = getEmoteState(name, src)
    queryEmoteWrappers(name).forEach((w) => {
      if (w.classList.contains(`hs-state-${newState}`) || !wrapperIsEmote(w, hash, '')) return
      w.classList.remove(
        'hs-state-global',
        'hs-state-channel',
        'hs-state-owned',
        'hs-state-blocked',
        'hs-state-unadded',
        'hs-emote-highlight',
      )
      w.closest?.('.hs-mc-emote-stack')?.classList.remove('hs-stack-hl')
      w.classList.add(`hs-state-${newState}`)
      w.dataset.state = newState
      w.style.outline = ''
      hsPinLogEmoteSize(w, false)
      const img = w.querySelector('img')
      if (img && realUrl) {
        img.src = realUrl
        img.style.width = ''
        img.style.height = ''
        img.classList.remove(
          'hs-emote-global',
          'hs-emote-channel',
          'hs-emote-owned',
          'hs-emote-blocked',
          'hs-emote-unadded',
        )
        img.classList.add(`hs-emote-${newState}`)
        img.dataset.state = newState
      }
    })
    // Cross-device unblock — mirrors unblockEmote's picker patch.
    try {
      document.querySelectorAll(`.hs-mc-picker-emote-wrap[data-name="${CSS.escape(name)}"]`).forEach((w) => {
        w.classList.remove('blocked')
        const img = w.querySelector('img')
        if (img) img.dataset.state = newState
      })
    } catch {}
    applyInputEmoteBlockState(name)
  }

  if (changedNames.length) _blockedRev++

  // Cached _renderedHtml on buffered messages bakes in `hs-state-blocked` from
  // the moment the message was first processed. Without invalidation, any later
  // re-render (clicking "new messages", tab switch, scroll resume) replays the
  // stale state for non-heatsync emotes — the post-render correction loop only
  // touches data-source="heatsync" wrappers. Invalidate ONLY the messages that
  // reference the changed emotes (no global epoch bump → no whole-chat rebuild
  // flash); live DOM was already corrected in-place above.
  invalidateRenderedForEmotes(changedNames)
}

// Flash all wrappers for a given emote name. Also touches multichat input
// chips (.hs-input-emote IMGs) so the user gets the same red/green ring
// feedback on the emote they just blocked/unblocked from the input.
function flashAllEmotes(emoteName, flashClass) {
  const wrappers = queryEmoteWrappers(emoteName)
  const inputImgs = []
  for (const img of document.querySelectorAll('img.hs-input-emote')) {
    if (img.alt === emoteName || img.dataset.emoteName === emoteName) inputImgs.push(img)
  }
  const targets = wrappers.length === 0 ? inputImgs : [...wrappers, ...inputImgs]
  if (targets.length === 0) return
  // Batch read/write to avoid per-element reflow
  for (const t of targets) {
    t.classList.remove('hs-flash-paste', 'hs-flash-add', 'hs-flash-block', 'hs-flash-unblock', 'hs-flash-remove')
  }
  // Single reflow trigger for all elements
  void document.body.offsetWidth
  for (const t of targets) {
    t.classList.add(flashClass)
    const clear = () => t.classList.remove(flashClass)
    t.addEventListener('animationend', clear, { once: true })
    // animationend never fires if the tab is backgrounded / the animation is
    // throttled mid-run, leaving a stuck glow that reads as jitter. Force-clear
    // just past the 0.4s animation window so the flash can never persist.
    cleanup.setTimeout(clear, 600)
  }
}

// Create emote <img> for WYSIWYG input. Resolves zero-width + "name0"
// overlay convention so img.src points at the actual emote (TriHard) while
// alt/dataset preserves the typed name (TriHard0) for round-trip on send.
function createInputEmoteImg(emoteName) {
  const resolved = lookupEmoteWithOverlay(emoteName)
  if (!resolved) return null
  const { emote, isOverlay, key } = resolved
  if (hsEmoteHiddenForViewer(emote)) return null
  const img = document.createElement('img')
  img.className = 'hs-input-emote'
  img.alt = emoteName
  // a bttv emote taller than the baseline draws taller in a chat row (--hs-os): the chip draws the same
  const os = _hsEmoteOversize(emote)
  if (os) img.style.setProperty('--hs-os', os)
  // a picture still on its way shows the name in its place, never an empty box (hsPictureReady)
  hsPictureReady.pictureWhenReady(img, boxEmoteSrc(emote))
  img.dataset.emoteName = emoteName
  img.draggable = false
  // State + source + the picture's own url and hash ride on the chip: a right-click on it
  // (input.js findEmoteTarget) acts on THIS picture, as it does on a chat line. Its own field
  // names, so the page script's [data-emote-hash] passes never take a chip for a chat emote.
  const _resolvedSource = emote.source || detectEmoteSource(emote.url)
  img.dataset.source = _resolvedSource
  const _sc = lawScopeOf(emote, activeTabEmotePools(), emoteCache)
  if (_sc) img.dataset.scope = _sc
  hsChipIs(img, emote.url, emote.hash, key)
  // Yours = this very picture (rule 10), not the name: the room's emote under a name you also
  // own read 'owned', and a right-click on its chip removed YOUR copy.
  img.dataset.state = isViewerEmote(key || emoteName, emote)
    ? 'owned'
    : (emote.state !== 'owned' && emote.state) || 'global'
  img.classList.add(`hs-state-${img.dataset.state}`)
  // Category tell follows the emote into the input chip (decision surface) —
  // same cwCats source the picker cell reads, first category wins.
  const _chipFlagCat = Array.isArray(emote.cwCats) && emote.cwCats[0]
  if (emote.nsfw || _chipFlagCat) {
    img.classList.add('hs-state-nsfw') // v1.6 cyan dashed
    if (_chipFlagCat) img.dataset.cw = _chipFlagCat
  }
  if (isOverlay) img.dataset.zeroWidth = '1'
  // Broken-image recovery — shared helper in input.js (cache-bust retry then
  // text fallback). Defined later in the bundle but function declarations
  // hoist to IIFE scope so it's available when this runs.
  if (typeof attachInputEmoteErrorRecovery === 'function') attachInputEmoteErrorRecovery(img)
  // If the emote was already blocked before this paste, apply the dashed
  // state from creation so the user never sees the live image flash.
  // "name0" resolving to a blocked base ("TriHard0" -> blocked "TriHard") must
  // also render blocked — only when there's no literal "name0" emote of its
  // own (mirrors _synthOverlay in findEmoteMatches/_applyInputBlock, input.js).
  // emoteIsBlocked reads the picture's own hash first: the same asset under another alias.
  const _chipBlockedByBase =
    isOverlay &&
    emoteName.length > 1 &&
    emoteName.endsWith('0') &&
    !lookupEmoteRenderOrder(emoteName) &&
    blockedEmoteNames.has(emoteName.slice(0, -1))
  if (emoteIsBlocked(emoteName, emote) || _chipBlockedByBase) markInputEmoteBlocked(img, true)
  hsAttachInputEmoteSnap(img)
  return img
}

// 1×1 transparent gif — swap src to this so the IMG box stays paintable
// (visibility:hidden / opacity:0 would also drop the outline).
const HS_TRANSPARENT_PX = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7'

function markInputEmoteBlocked(img, blocked) {
  if (!img) return
  if (blocked) {
    if (img.dataset.hsInputBlocked === '1') return
    img.dataset.hsInputBlocked = '1'
    if (img.src && !img.src.startsWith('data:')) img.dataset.hsOrigSrc = img.src
    img.src = HS_TRANSPARENT_PX
    img.classList.add('hs-state-blocked')
    // Stash the real ownership state so unblock can restore it, instead of
    // leaving the chip stateless (findEmoteTarget would then default to 'global'
    // and mis-route the right-click/hover menu on an owned emote).
    if (img.dataset.state && img.dataset.state !== 'blocked') img.dataset.hsPrevState = img.dataset.state
    // dataset.state lets findEmoteTarget (input.js) and the chrome content.js
    // hover-overlay color picker route through the blocked branch even when
    // src is the transparent placeholder.
    img.dataset.state = 'blocked'
  } else {
    if (img.dataset.hsInputBlocked !== '1') return
    const orig = img.dataset.hsOrigSrc
    if (orig) img.src = orig
    delete img.dataset.hsInputBlocked
    delete img.dataset.hsOrigSrc
    img.classList.remove('hs-state-blocked')
    if (img.dataset.hsPrevState) {
      img.dataset.state = img.dataset.hsPrevState
      delete img.dataset.hsPrevState
    } else {
      delete img.dataset.state
    }
  }
}

// Update every .hs-input-emote IMG matching the name across both the
// multichat input and any cycling/preview imgs that share the class. Match
// by alt + dataset.emoteName (both set at creation; alt may be the typed
// overlay name like "TriHard0" while dataset is identical).
function applyInputEmoteBlockState(emoteName) {
  if (!emoteName) return
  const inputs = document.querySelectorAll('img.hs-input-emote')
  for (const img of inputs) {
    if (img.alt !== emoteName && img.dataset.emoteName !== emoteName && img.dataset.hsKey !== emoteName) continue
    // the chip's own picture decides (rule 9): blocking the room's W dashed a chip of YOUR W
    const blocked = emoteIsBlocked(emoteName, { url: img.dataset.hsUrl, hash: img.dataset.hsHash })
    // Render the dashed box in place — same as chat/picker. The chip keeps its
    // alt/dataset.emoteName so getInputText still serializes the name on send
    // (recipient renders the emote unless they too blocked it). Removing the
    // chip instead left the contenteditable with a stale caret/draft, which
    // showed up as doubled overlapping text.
    markInputEmoteBlocked(img, blocked)
  }
}

// Stack a zero-width emote onto a base emote/stack in the input.
// Tags the new overlay child with hs-input-overlay so CSS can render it at
// native size (chat parity) while the base stays clamped to emote-size.
function stackInputEmote(baseEl, overlayImg) {
  overlayImg.classList.add('hs-input-overlay')
  if (baseEl.classList.contains('hs-input-stack')) {
    baseEl.appendChild(overlayImg)
    return baseEl
  }
  const stack = document.createElement('span')
  stack.className = 'hs-input-stack'
  // Atomic inline unit — cursor can't enter, typed text stays on the
  // outside line instead of getting trapped as a child grid cell.
  stack.setAttribute('contenteditable', 'false')
  baseEl.parentNode.insertBefore(stack, baseEl)
  stack.appendChild(baseEl)
  stack.appendChild(overlayImg)
  return stack
}

// Find last emote element (img or stack) walking backwards, skipping whitespace
function findLastInputEmote(input) {
  let node = input.lastChild
  while (node) {
    if (node.nodeType === Node.TEXT_NODE && node.textContent.trim() === '') {
      node = node.previousSibling
      continue
    }
    if (node.nodeType === Node.ELEMENT_NODE) {
      if (node.tagName === 'IMG' && node.classList.contains('hs-input-emote')) return node
      if (node.classList?.contains('hs-input-stack')) return node
      // Emoji span is a valid overlay base (chat stacks overlays onto emoji).
      if (node.classList?.contains('hs-mc-emoji')) return node
    }
    break
  }
  return null
}

// Move cursor to end of input
function cursorToEnd(input) {
  const range = document.createRange()
  range.selectNodeContents(input)
  range.collapse(false)
  const sel = window.getSelection()
  sel.removeAllRanges()
  sel.addRange(range)
}

// Parse a space-separated modifier-word string ("w! h! c!#888") into
// canonical {mods, hue, words}; skips tokens that don't classify as modifiers
// so a stray non-modifier word can't poison the result.
function _hsMcParseModWords(s) {
  const mods = []
  let hue = null
  const words = []
  for (const w of (s || '').trim().split(/\s+/).filter(Boolean)) {
    const c = hsModClassify(w, { allowPrefix: false })
    if (c.kind !== 'modifier') continue
    if (c.mods) for (const m of c.mods) mods.push(m)
    if (c.hue != null) hue = c.hue
    if (c.words) for (const ww of c.words) words.push(ww)
  }
  return { mods, hue, words }
}

// Paste emote name to input. Optional modWords ("w! h!") restores the
// exact dimensions from a source chip — left-click on an emote nest passes
// each wrapper's wire words so paste→send produces identical sizing.
function pasteEmoteToInput(emoteName, modWords) {
  const input = document.getElementById('hs-mc-input')
  if (!input) return
  const _applyMods = (img) => {
    if (!img || !modWords) return
    const { mods, hue, words } = _hsMcParseModWords(modWords)
    if (mods.length || hue != null || words.length) {
      hsModApplyToImg(img, mods, hue, words)
    }
  }
  if (wysiwygEnabled || !('value' in input)) {
    const img = createInputEmoteImg(emoteName)
    if (img) {
      _applyMods(img)
      // createInputEmoteImg already resolved overlay status (zeroWidth flag
      // OR "name0" convention) and tagged the img — reuse it for parity with
      // the typed live-replace path.
      const isZeroWidth = img.dataset.zeroWidth === '1'

      if (isZeroWidth) {
        const target = findLastInputEmote(input)
        if (target) {
          // Remove trailing whitespace between target and end
          let next = target.nextSibling
          while (next) {
            if (next.nodeType === Node.TEXT_NODE && next.textContent.trim() === '') {
              const rm = next
              next = next.nextSibling
              rm.remove()
            } else break
          }
          stackInputEmote(target, img)
          input.appendChild(document.createTextNode('\u00A0'))
          cursorToEnd(input)
          pendingMessage = getInputText()
          input.focus()
          return
        }
      }

      // Regular emote: append img + space
      input.appendChild(img)
      input.appendChild(document.createTextNode('\u00A0'))
      cursorToEnd(input)
    } else {
      // Fallback: emote not in cache, insert as text
      const text = input.textContent || ''
      const space = text.length > 0 && !text.endsWith(' ') ? ' ' : ''
      input.textContent = `${text + space + hsModChipText(emoteName, modWords)} `
      cursorToEnd(input)
    }
    pendingMessage = getInputText()
  } else {
    const pos = input.selectionStart || input.value.length
    const before = input.value.slice(0, pos)
    const after = input.value.slice(pos)
    const space = before.length > 0 && !before.endsWith(' ') ? ' ' : ''
    // each word where it stays this emote's own, as a chip writes it (`w! Kappa`, `Kappa ffzX`)
    const insert = `${hsModChipText(emoteName, modWords)} `
    input.value = before + space + insert + after
    pendingMessage = input.value
    input.selectionStart = input.selectionEnd = pos + space.length + insert.length
  }
  input.focus()
}

// Paste an emoji span (from a chat-rendered nest) into the input. asOverlay
// stacks onto the previous chip so the nest's base+overlay composition is
// reproduced — getInputText then emits ":name:0" for overlay emojis on send.
// Chat-rendered emoji spans carry the shortcode in title=":name:" (no
// data-emoji-name) so we recover it from there; raw unicode emojis have no
// title and round-trip as the unicode char.
function pasteEmojiSpanFromNestToInput(srcSpan, asOverlay) {
  const input = document.getElementById('hs-mc-input')
  if (!input || !srcSpan) return
  const span = document.createElement('span')
  span.className = 'hs-mc-emoji'
  span.textContent = srcSpan.textContent || ''
  span.setAttribute('contenteditable', 'false')
  const t = srcSpan.getAttribute('title') || ''
  const m = t.match(/^:([a-z0-9_+-]+):$/i)
  if (m) {
    span.setAttribute('data-emoji-name', m[1])
    span.title = t
  }
  const wireWords = srcSpan.dataset?.hsWords || srcSpan.getAttribute('data-hs-words') || ''
  if (wireWords) span.setAttribute('data-hs-words', wireWords)
  if (asOverlay) {
    const target = findLastInputEmote(input)
    if (target) {
      let next = target.nextSibling
      while (next) {
        if (next.nodeType === Node.TEXT_NODE && next.textContent.trim() === '') {
          const rm = next
          next = next.nextSibling
          rm.remove()
        } else break
      }
      stackInputEmote(target, span)
      input.appendChild(document.createTextNode(' '))
      cursorToEnd(input)
      pendingMessage = getInputText()
      return
    }
  }
  // Base insert — pad away from any preceding chip so chip-merge safeguards
  // don't collapse adjacent emoji spans back into plain text.
  const last = input.lastChild
  const needPad =
    last &&
    (last.nodeType === Node.ELEMENT_NODE || (last.nodeType === Node.TEXT_NODE && !/\s$/.test(last.textContent || '')))
  if (needPad) input.appendChild(document.createTextNode(' '))
  input.appendChild(span)
  input.appendChild(document.createTextNode(' '))
  cursorToEnd(input)
  pendingMessage = getInputText()
}

// Right-click an owned emote in multichat removes it from your HS inventory and
// the name falls back to its next-in-line source (channel/global) or plain text —
// mirroring heatsync.org. The call site (input.js) gates this to genuine inventory
// emotes (state==='owned' && inventoryEmotes.has) so subs / channel / bits are
// never removable, and removal is reversible (30-day recovery on the backend) —
// which is what made the old accidental-vanish concern safe to revisit.
// Resolves true when the server dropped it (or it was already gone), false when
// it stayed (everything put back, the reason toasted). opts.silent: no
// "removed" toast — a swap speaks once, at the end, in its own words.
async function removeEmoteFromInventory(emoteName, targetEl, opts) {
  if (!emoteName) return false
  pendingEmoteOps.add(emoteName)
  try {
    return await _removeEmoteFromInventory(emoteName, targetEl, opts)
  } finally {
    pendingEmoteOps.delete(emoteName)
  }
}

async function _removeEmoteFromInventory(emoteName, targetEl, opts) {
  const wrapper = targetEl?.closest?.('.hs-mc-emote-wrapper') || targetEl
  // Where the cursor sits, taken before the row re-renders: the hovered node is
  // replaced, and the open tooltip would keep the old "inventory" label until
  // the pointer moved off and back.
  const r = wrapper?.getBoundingClientRect?.()
  const pt = r && r.width ? { x: r.left + r.width / 2, y: r.top + r.height / 2 } : null
  const emoteHash =
    inventoryHashes.get(emoteName) ||
    wrapper?.dataset?.emoteHash ||
    emoteHashes.get(emoteName) ||
    lookupEmote(emoteName)?.hash ||
    emoteName
  // Optimistic: the server DELETE takes seconds, and the row/tooltip must flip
  // the instant you right-click. Local state goes first; a failure puts it back.
  const undo = applyLocalRemoval(emoteName, pt)
  try {
    const response = await new Promise((resolve, reject) => {
      chrome.runtime.sendMessage({ type: 'remove_from_inventory', emoteHash, emoteName }, (resp) => {
        if (chrome.runtime.lastError) reject(new Error(chrome.runtime.lastError.message))
        else resolve(resp)
      })
    })
    // The server's status picks the line (src/lib/emote-notice.js). A slot already empty reads as
    // removed, so a stale 'owned' state can't trap you looping on a failing remove.
    const n = emoteNoticeOf('remove', response, emoteName)
    if (n.id === 'remove.ok') {
      if (!opts?.silent) showToast(n.text, n.kind)
      return true
    }
    undo(pt)
    showToast(n.text, n.kind)
  } catch (_) {
    undo(pt)
    const n = emoteNotice('remove', 0, emoteName)
    showToast(n.text, n.kind)
  }
  return false
}

// Re-run the hover on whatever a re-render left under the cursor, so an open
// tooltip relabels (inventory → 7TV/channel) without a rehover. The row swap runs
// 50 rows per frame, so the hovered row may not be rewritten yet: wait (bounded)
// while the emote under the cursor still reads the OLD state — owned after a
// removal, not-owned after a rollback.
function rehoverAt(pt, ownedNow) {
  if (!pt || !emoteTooltip?.classList.contains('visible')) return
  let frames = 0
  const rehover = () => {
    const under = document.elementFromPoint(pt.x, pt.y)
    if (!under) return hideEmoteTooltip()
    const stale = (under.closest?.('.hs-mc-emote-wrapper')?.dataset.state === 'owned') !== ownedNow
    if (stale && frames++ < 12) return requestAnimationFrame(rehover)
    under.dispatchEvent(new MouseEvent('mouseover', { bubbles: true, clientX: pt.x, clientY: pt.y }))
  }
  requestAnimationFrame(rehover)
}

function applyLocalRemoval(emoteName, pt) {
  // Capture BEFORE the delete below strips the entry — keeps this emote's
  // history resolvable so the viewer's own past messages that used it still
  // render the image (as unadded, not owned) instead of raw text after a
  // refresh. Mirrors blockEmote's capture-before-mutate pattern; this entry
  // is guaranteed present here since the only caller (input.js) gates the
  // remove path on inventoryEmotes.has(emoteName).
  const _re = viewerPersonalEmotes.get(emoteName)
  const _hash = inventoryHashes.get(emoteName)
  rememberLeftOwnEmote(emoteName, _re)
  inventoryEmotes.delete(emoteName)
  inventoryHashes.delete(emoteName)
  viewerPersonalEmotes.delete(emoteName)
  localRemovals.set(emoteName, Date.now())
  // The shared heatsync pool entry was stamped 'owned' when the emote joined the
  // set (inventory_update / add). Your own rows resolve to it once the personal
  // entry is gone, so left alone they keep rendering — and labelling — 'owned'.
  const _pool = emoteCache.get(emoteName)
  const _poolWasOwned = _pool?.state === 'owned'
  if (_poolWasOwned) _pool.state = getEmoteState(emoteName, _pool.source)
  // Drop from the tab-complete auto-add registry so re-posting doesn't silently re-add it.
  if (typeof recentRemoteCompletions !== 'undefined') recentRemoteCompletions.delete(emoteName)
  // Vanish the picker thumbnail(s) + keep section counts truthful; rebuild on reopen.
  try {
    const wraps = document.querySelectorAll(`.hs-mc-picker-emote-wrap[data-name="${CSS.escape(emoteName)}"]`)
    const sections = new Set()
    wraps.forEach((w) => {
      const sec = w.closest('.hs-mc-picker-section')
      if (sec) sections.add(sec)
      w.remove()
    })
    for (const sec of sections) {
      const count = sec.querySelector('.hs-mc-picker-section-count')
      if (count) {
        const n = parseInt(count.textContent, 10)
        if (!Number.isNaN(n) && n > 0) count.textContent = String(n - 1)
      }
    }
  } catch {}
  markPickerDirty()
  // Re-resolve the name in rendered chat. Dropping it from viewerPersonalEmotes
  // (above) makes processEmotes fall through to channel/global, or plain text if
  // nothing else is named that. We intentionally leave channel/global caches intact
  // so the fallback emote still resolves. Invalidate cached renders + reprocess
  // visible rows so existing messages update in place instead of keeping the
  // removed image.
  invalidateRenderedForEmotes([emoteName])
  reprocessEmoteTextInPlace()
  // The box: a pick of the removed picture is no pick any more, and its chip is read again by
  // what the word sends now (the room's emote, a global, or text). It kept your removed picture.
  if (_re?.url) dropPick({ name: emoteName, url: _re.url }, lawBox())
  rereadInputChips()
  rehoverAt(pt, false)
  // Failure path: put every cache back exactly as it was and re-render.
  return (undoPt) => {
    localRemovals.delete(emoteName)
    inventoryEmotes.add(emoteName)
    if (_poolWasOwned && emoteCache.get(emoteName) === _pool) _pool.state = 'owned'
    if (_hash) inventoryHashes.set(emoteName, _hash)
    if (_re) viewerPersonalEmotes.set(emoteName, _re)
    if (removedEmoteFallback.delete(emoteName)) persistRemovedFallback()
    markPickerDirty()
    invalidateRenderedForEmotes([emoteName])
    reprocessEmoteTextInPlace()
    rereadInputChips()
    rehoverAt(undoPt, true)
  }
}

function blockAllEmotesInStack(stack) {
  const wrappers = stack.querySelectorAll('.hs-mc-emote-wrapper')
  let count = 0
  wrappers.forEach((w) => {
    const name = w.dataset.emoteName
    if (name && w.dataset.state !== 'blocked') {
      blockEmote(name, w.dataset.emoteUrl || w.querySelector('img')?.src, w.dataset.source)
      count++
    }
  })
  if (count > 0) showToast(t('mc_emote_blocked_count', [String(count)]), 'success')
  stack.classList.remove('expanded')
  stack.setAttribute('title', t('mc_emo_stack_expand'))
}

// opts.skipSync: don't hit the API (used when this call IS the rollback of a
// failed unblock — reversing it must not fire another server write).
// opts.silent: suppress the success toast (a rollback speaks through the error
// toast at the failure site, not a second "blocked" line).
function blockEmote(emoteName, clickedUrl, clickedSource, opts) {
  if (!emoteName) return

  // Capture url/source BEFORE the deletes below strip the emote from caches —
  // persists the name so the dashed box renders after refresh, and the url so
  // unblock + re-add can restore the real image. Prefer a cache hit, then the
  // url of the element that was clicked to block (a visible emote always has a
  // real url) — without this, blocking an emote that lookupEmote can't resolve
  // stored no url, leaving it un-re-addable (renders blank on re-add).
  const _be = lookupEmote(emoteName)
  const _httpOk = (u) => typeof u === 'string' && /^https?:\/\//i.test(u)
  // Prefer the CLICKED element's url (the actually-rendered image — channel
  // version when a name exists both channel + global) over lookupEmote, which
  // returns the global cache first and would otherwise capture the wrong image
  // for unblock/re-add.
  const capturedUrl = _httpOk(clickedUrl) ? clickedUrl : _httpOk(_be?.url) ? _be.url : ''
  // Hash for API - prefer known hash, then url-derived (capturedUrl covers
  // the case lookupEmote misses), last resort the name.
  // the clicked emote's own key; the name's last-registered hash may belong to ANOTHER emote
  // of the same name (rule 9)
  const hash =
    opts?.hash || (capturedUrl ? emoteBlockKey(emoteName, capturedUrl) : emoteHashes.get(emoteName) || emoteName)
  rememberBlockedEmote(emoteName, capturedUrl, _be?.source || clickedSource, _be?.zeroWidth, hash)

  // 2-state model: block is a render-preference, not an inventory mutation.
  // Preserve inventoryEmotes / inventoryHashes / viewerPersonalEmotes so an
  // immediate unblock returns the emote to "set" instead of falling through
  // to global. Server-side matches (blocking.ts no longer DELETEs the
  // user_emotes row), so this local preservation stays consistent across
  // tab restarts + inventory refetches.
  blockedEmoteNames.add(emoteName)

  blockedEmoteHashes.add(hash)

  // Sync to heatsync.org API via background.js (it handles storage). The
  // success/failure toast now lives INSIDE syncBlockToAPI — the DOM update
  // above is optimistic, and a confirmed server rejection rolls it back there
  // rather than leaving a "blocked ✓" the next inventory refetch silently
  // undoes. Pass the captured url/source so a failed-unblock rollback can
  // restore the real image.
  if (!opts?.skipSync)
    syncBlockToAPI(emoteName, true, {
      url: capturedUrl,
      source: _be?.source || clickedSource,
      silent: opts?.silent,
      hash,
    })

  // Instant DOM update - CSS visibility:hidden hides the img, no src swap needed
  queryEmoteWrappers(emoteName).forEach((w) => {
    if (!wrapperIsEmote(w, hash, capturedUrl)) return
    hsPinLogEmoteSize(w, true)
    w.classList.remove(
      'hs-state-global',
      'hs-state-channel',
      'hs-state-owned',
      'hs-state-unadded',
      'hs-emote-highlight',
    )
    w.closest?.('.hs-mc-emote-stack')?.classList.remove('hs-stack-hl')
    w.classList.add('hs-state-blocked')
    w.dataset.state = 'blocked'
    const img = w.querySelector('img')
    if (img) {
      img.classList.remove('hs-emote-global', 'hs-emote-channel', 'hs-emote-owned', 'hs-emote-unadded')
      img.classList.add('hs-emote-blocked')
      img.dataset.state = 'blocked'
    }
  })

  // Update any picker thumbnails for this emote (the existing wrapper update
  // path only touches chat messages, not the picker grid). Toggling state on
  // the img too so the global right-click handler reads it as 'blocked' and
  // routes to unblockEmote on the next right-click.
  try {
    document.querySelectorAll(`.hs-mc-picker-emote-wrap[data-name="${CSS.escape(emoteName)}"]`).forEach((w) => {
      w.classList.add('blocked')
      const img = w.querySelector('img')
      if (img) img.dataset.state = 'blocked'
    })
  } catch {}

  applyInputEmoteBlockState(emoteName)

  refreshEmoteTooltip(emoteName, 'blocked')
  // The toast fires from syncBlockToAPI on the server's answer. skipSync is only the rollback
  // of a refused sync, and says nothing here.
  flashAllEmotes(emoteName, 'hs-flash-block')
  // Surgical: only re-key messages that reference this emote (no epoch bump →
  // no whole-chat rebuild flash). Live DOM already updated in-place above.
  invalidateRenderedForEmotes(emoteName)
}

// Re-apply current state to all rendered wrappers for `emoteName`. Use after
// inventory changes to keep the wrapper's hs-state-* class in sync with the
// current owned/global/channel resolution (visually identical under 2-state,
// but the dataset.state attr drives auto-add-on-send gating downstream).
// Never overrides hs-state-blocked — that branch is owned by block/unblock.
function refreshEmoteWrappersState(emoteName) {
  if (!emoteName) return
  const emote = lookupEmote(emoteName)
  const newState = emote ? getEmoteState(emoteName, emote.source) : 'unadded'
  queryEmoteWrappers(emoteName).forEach((w) => {
    if (w.classList.contains('hs-state-blocked')) return
    // 'owned' is the exact emote you hold, not every wrapper sharing its name (rule 10): leave
    // another emote's wrapper as the render drew it.
    if (
      newState === 'owned' &&
      w.tagName !== 'IMG' &&
      !isViewerEmoteUrl(emoteName, w.dataset?.emoteUrl, w.dataset?.emoteHash)
    )
      return
    w.classList.remove('hs-state-global', 'hs-state-channel', 'hs-state-owned', 'hs-state-unadded')
    w.closest?.('.hs-mc-emote-stack')?.classList.remove('hs-stack-hl')
    w.classList.add(`hs-state-${newState}`)
    w.dataset.state = newState
    const img = w.querySelector('img')
    if (img) {
      img.classList.remove('hs-emote-global', 'hs-emote-channel', 'hs-emote-owned', 'hs-emote-unadded')
      img.classList.add(`hs-emote-${newState}`)
      img.dataset.state = newState
    }
  })
}

function unblockEmote(emoteName, opts) {
  if (!emoteName) return

  // Update local tracking
  // The fallback remembers the hash the block was filed under; read it before
  // the entry is dropped. After a refresh nothing else can name this emote. The clicked
  // emote's own key (opts.hash) picks THE record when a name has several blocked emotes.
  const _bfEmote =
    (opts?.hash && blockedFallbacksForName(emoteName).find((r) => String(r.hash) === String(opts.hash))) ||
    blockedFallbackForName(emoteName)
  const hash =
    opts?.hash ||
    _bfEmote?.hash ||
    (_bfEmote?.url ? emoteBlockKey(emoteName, _bfEmote.url) : '') ||
    emoteHashes.get(emoteName) ||
    emoteBlockKey(emoteName, lookupEmote(emoteName)?.url)
  blockedEmoteHashes.delete(hash)
  // Drop the persisted block fallback so it can't re-seed blockedEmoteNames on
  // the next refresh (which would re-hide an emote the user just unblocked).
  if (_bfEmote) {
    for (const [k, r] of blockedEmoteFallback) if (r === _bfEmote) blockedEmoteFallback.delete(k)
    persistBlockedFallback()
  }
  // the name stays blocked while another emote of that name is
  if (!blockedFallbacksForName(emoteName).length) blockedEmoteNames.delete(emoteName)

  // Sync to heatsync.org API via background.js. Toast + optimistic-rollback
  // live in syncBlockToAPI (see blockEmote). Carry the fallback url/source so a
  // failed-block rollback (i.e. this unblock reversing a block) is redundant,
  // but a failed UNBLOCK rollback re-blocks and needs them.
  if (!opts?.skipSync)
    syncBlockToAPI(emoteName, false, { url: _bfEmote?.url || '', source: _bfEmote?.source, silent: opts?.silent, hash })

  // Instant DOM update - restore images. After refresh the emote is in no live
  // cache, so lookupEmote misses — fall back to the persisted block url.
  const emote = lookupEmote(emoteName)
  const realUrl = emote?.url || _bfEmote?.url || ''
  // 2-state model: unblock returns the emote to whatever its natural state is
  // now (owned if it's in the viewer's inventory, channel if scoped to the
  // current channel, global otherwise). The old code forced 'unadded' (orange)
  // as a middle tier on the ladder; with the ladder gone, unblock is simply
  // "stop hiding this," and the natural state restores green-equivalent
  // highlight color across chat-row + picker.
  const newState = getEmoteState(emoteName, emote?.source)
  queryEmoteWrappers(emoteName).forEach((w) => {
    if (!wrapperIsEmote(w, hash, _bfEmote?.url || realUrl)) return
    w.classList.remove(
      'hs-state-global',
      'hs-state-channel',
      'hs-state-owned',
      'hs-state-blocked',
      'hs-state-unadded',
      'hs-emote-highlight',
    )
    w.closest?.('.hs-mc-emote-stack')?.classList.remove('hs-stack-hl')
    // The wrapper's own picture comes back, in its own state. The name's did: under a name you
    // also own, the room's emote came back as YOUR copy's picture and marked yours.
    const own = w.dataset?.emoteUrl
    const url = own || realUrl
    const state =
      own && newState === 'owned' && !isViewerEmoteUrl(emoteName, own, w.dataset.emoteHash)
        ? getEmoteState('', w.dataset.source)
        : newState
    w.classList.add(`hs-state-${state}`)
    w.dataset.state = state
    w.style.outline = ''
    hsPinLogEmoteSize(w, false)
    const img = w.querySelector('img')
    if (img && url) {
      img.src = url
      img.style.width = ''
      img.style.height = ''
      img.classList.remove(
        'hs-emote-global',
        'hs-emote-channel',
        'hs-emote-owned',
        'hs-emote-blocked',
        'hs-emote-unadded',
      )
      img.classList.add(`hs-emote-${state}`)
      img.dataset.state = state
    }
  })

  // Also drop the dashed outline on any picker thumbnails for this emote so
  // they go back to looking like normal pasteable emotes.
  try {
    document.querySelectorAll(`.hs-mc-picker-emote-wrap[data-name="${CSS.escape(emoteName)}"]`).forEach((w) => {
      w.classList.remove('blocked')
      const img = w.querySelector('img')
      if (img) img.dataset.state = newState
    })
  } catch {}

  applyInputEmoteBlockState(emoteName)

  refreshEmoteTooltip(emoteName, newState)
  flashAllEmotes(emoteName, 'hs-flash-unblock')
  invalidateRenderedForEmotes(emoteName)
}

// Add emote to inventory (click-to-add for unadded emotes).
// zeroWidth: optional — pass true for 7TV overlay emotes (wavE, SnowTime…) so
// the server persists the stack flag. Falsy default triggers a best-effort
// lookup across mcRemoteEmoteIndex + zeroWidthFromAnyCache so all callers
// (picker, chat-row click, auto-add-on-send, chip-paste) inherit the flag
// without each having to plumb it through their own state.
// replace: re-point a name you already own to this emote in one server call (the
// same-name swap); the server refuses it when the owned one is your own upload.
async function addEmoteToInventory(emoteName, emoteUrl, emoteSource, _targetEl, zeroWidth, silent, replace) {
  if (!emoteName) return false
  if (zeroWidth == null) {
    const remote = mcRemoteEmoteIndex.get(emoteName)
    zeroWidth = !!(remote?.zeroWidth || zeroWidthFromAnyCache(emoteName))
  }
  // Guard: never persist a placeholder/data URI. A blocked emote renders with
  // a transparent px, and the click-to-readd path can hand us that src — adding
  // it would store a blank emote that renders empty forever (and the server
  // rejects non-https anyway). Reject early with a clear toast.
  if (!emoteUrl || !/^https?:\/\//i.test(emoteUrl)) {
    if (!silent) showToast(t('mc_emote_add_unavailable', [emoteName]), 'error')
    return false
  }
  let _added = false
  pendingEmoteOps.add(emoteName)
  try {
    // Generate a hash from the URL for the API
    // The same per-emote key as blocks and ownership (the emote's own hash, else the full url key);
    // the server's sourceId allows 200 chars.
    const emoteHash = emoteBlockKey(
      emoteName,
      emoteUrl,
      _targetEl?.closest?.('[data-emote-hash]')?.dataset?.emoteHash,
    ).slice(0, 200)

    // Send to background script for API call with auth
    const response = await new Promise((resolve) => {
      chrome.runtime.sendMessage(
        {
          type: 'add_to_inventory',
          emoteName: emoteName,
          emoteHash: emoteHash,
          emoteUrl: emoteUrl,
          zeroWidth: !!zeroWidth,
          ...(replace ? { replace: true } : {}),
        },
        (resp) => {
          // Read lastError so Chrome doesn't log an "unchecked runtime.lastError"
          // warning on context invalidation / BG crash; treat as a failed add
          // (resp stays undefined → response?.success is falsy below).
          if (chrome.runtime.lastError) resolve(undefined)
          else resolve(resp)
        },
      )
    })

    if (response?.success) {
      _added = true
      // Update local cache - change from unadded to owned
      // Adding and blocking are mutually exclusive
      blockedEmoteNames.delete(emoteName)
      // No longer "removed" or blocked — drop the stale render fallback entries.
      if (removedEmoteFallback.delete(emoteName)) persistRemovedFallback()
      if (forgetBlockedFallback(emoteName, response.hash || emoteHash)) persistBlockedFallback()
      localRemovals.delete(emoteName)
      const serverHash = response.hash || emoteHash
      inventoryEmotes.add(emoteName)
      inventoryHashes.set(emoteName, serverHash)
      viewerPersonalEmotes.set(emoteName, {
        url: emoteUrl,
        source: emoteSource || 'heatsync',
        state: 'owned',
        hash: serverHash,
        slot: response.slot,
        zeroWidth: !!zeroWidth,
        addedAt: Date.now(),
      })
      if (emoteCache.has(emoteName)) {
        const cached = emoteCache.get(emoteName)
        cached.state = 'owned'
        if (!cached.hash) cached.hash = serverHash
      }
      // Update hash lookup maps (bounded to emoteCache size)
      emoteHashes.set(emoteName, serverHash)
      hashToName.set(serverHash, emoteName)
      while (emoteHashes.size > 2000) {
        emoteHashes.delete(emoteHashes.keys().next().value)
      }
      while (hashToName.size > 2000) {
        hashToName.delete(hashToName.keys().next().value)
      }

      // Update all wrappers in DOM (no full re-render)
      queryEmoteWrappers(emoteName).forEach((w) => {
        if (!wrapperIsEmote(w, serverHash, emoteUrl)) return // the one just added, not every W
        // stale too: once it is in your set, the channel dropping its 7TV copy
        // no longer matters, and a leftover ghost class kept the row dimmed
        w.classList.remove('hs-state-global', 'hs-state-unadded', 'hs-state-blocked', 'hs-state-stale')
        w.classList.add('hs-state-owned')
        w.dataset.state = 'owned'
      })

      refreshEmoteTooltip(emoteName, 'owned')
      if (!silent) {
        // a word another saved picture held comes in as `word2`: the line says the word it was saved as
        const n = emoteNoticeOf('add', response, response.word || emoteName)
        showToast(n.text, n.kind)
        flashAllEmotes(emoteName, 'hs-flash-add')
      }
    } else if (response?.reason === 'platform') {
      // a platform's own emote is yours wherever the platform hands it to you: there is no picture to save
      if (!silent) showToast(t('mc_yours_save_platform', [emoteName]), 'info')
    } else {
      // A failed add is loud even for the silent auto-add on send: only the
      // success toast is skipped. Staying quiet left "my emote is text" with no
      // clue why. The server's status picks the line (src/lib/emote-notice.js), never
      // its words. Logged-out is the common case, not a failure — a gentle info toast
      // (statusbar dedupes to ×N) plus the one-click login banner. Under replace this
      // add is a swap, and says the swap's own lines.
      const n = emoteNoticeOf(replace ? 'swap' : 'add', response, emoteName)
      if (response?.error) log('add emote refused:', response.error)
      showToast(n.text, n.kind)
      if (n.id === 'add.login') showEmoteLoginNudge()
    }
  } catch (e) {
    log('Add emote error:', e)
    // an error after the add landed is not a failed add: the emote is in your set
    if (!_added) {
      const n = emoteNotice(replace ? 'swap' : 'add', 0, emoteName)
      showToast(n.text, n.kind)
    }
  } finally {
    pendingEmoteOps.delete(emoteName)
  }
  return _added
}

// Swap what you own under a name for a different emote — the same-name pick (the
// channel's IDK vs another IDK). ONE add carrying replace:true: the server re-points
// the same slot atomically, so you are never left with neither. It refuses when the
// emote you own under that name is your own upload (the add toasts why). The new one
// is seeded locally first so the line being sent right now, whose echo is back in a
// blink, still draws it; a refusal puts the old entry back. Resolves true when the
// new one is yours.
async function swapEmoteInInventory(emoteName, emoteUrl, emoteSource, zeroWidth) {
  const old = viewerPersonalEmotes.get(emoteName)
  if (!emoteName || !old?.url) return false
  viewerPersonalEmotes.set(emoteName, {
    url: emoteUrl,
    source: emoteSource || 'heatsync',
    state: 'owned',
    zeroWidth: !!zeroWidth,
    addedAt: Date.now(),
  })
  if (await addEmoteToInventory(emoteName, emoteUrl, emoteSource, null, zeroWidth, true, true)) {
    if (old.hash && hashToName.get(old.hash) === emoteName) hashToName.delete(old.hash)
    const n = emoteNotice('swap', 200, emoteName)
    showToast(n.text, n.kind)
    return true
  }
  viewerPersonalEmotes.set(emoteName, old)
  return false
}

// Sync block/unblock to heatsync.org API via background script, then RECONCILE.
// The background handler reports an HTTP failure by RESOLVING with
// {success:false} (not rejecting), so the old fire-and-forget `.catch()` never
// saw it: a 500 / rate-limit / expired-token block showed "blocked ✓", silently
// wasn't persisted, and reverted on the next inventory refetch with no signal.
// Now we await the outcome and, on a confirmed failure, roll the optimistic
// local change back (reverse op, skipSync so it doesn't re-write the server)
// and say so. On success we finally emit the toast the UI used to fire blind. No answer at all
// (the worker did not reply) is a failure too: a block nobody confirmed is not a block.
async function syncBlockToAPI(emoteName, block, ctx) {
  const silent = !!ctx?.silent
  let resp
  try {
    // Background script expects message.hash - use emoteHashes (most complete mapping)
    const hash = ctx?.hash || emoteHashes.get(emoteName) || emoteBlockKey(emoteName, lookupEmote(emoteName)?.url)
    resp = await browser.runtime.sendMessage({
      type: block ? 'block_emote' : 'unblock_emote',
      hash: hash,
      emoteName: emoteName,
    })
  } catch (e) {
    // A rejected sendMessage is almost always "extension context invalidated"
    // (reload/update) — treat it as a confirmed failure so we don't leave a
    // lie on screen, same as a {success:false} body.
    resp = { success: false, status: 0, error: e?.message || 'context' }
  }
  if (!resp?.success) {
    log('block sync rejected:', resp?.error)
    console.warn('[heatsync] emote block refused:', emoteName, ctx?.hash, resp?.error)
    // Roll back the optimistic local change. This is a rollback of a rollback-
    // free op, so pass skipSync (don't re-hit the server) + silent (the error
    // toast below is the only message this failure gets).
    if (block) unblockEmote(emoteName, { skipSync: true, silent: true })
    else blockEmote(emoteName, ctx?.url, ctx?.source, { skipSync: true, silent: true, hash: ctx?.hash })
  }
  // The line is the contract's, by the server's status: blocked / unblocked on a confirmed
  // answer (or the logged-out local one), couldn't block / couldn't unblock on a refusal.
  if (!silent) {
    const n = emoteNoticeOf(block ? 'block' : 'unblock', resp, emoteName)
    showToast(n.text, n.kind)
  }
}

// Emote cache (loaded from storage)
// Format: Map<name, {url, source, state}>
// States: 'owned' (in inventory), 'global' (third-party), 'unadded' (heatsync, not owned)
const emoteCache = new Map() // Globals only — heatsync globals + 7TV globals + native Twitch (NO viewer inventory, NO channel)
const channelEmoteCaches = {} // Per-channel emotes: { channelName: Map<name, emoteData> }
const inventoryEmotes = new Set() // Names of emotes in user's inventory
// Viewer's personal set — separated from emoteCache so it does NOT bleed into
// OTHER users' rendered messages. Used as senderEmotes only when sender == viewer.
const viewerPersonalEmotes = new Map() // Map<name, emoteData>
// Render fallback for emotes the viewer REMOVED from their set. Removing purges
// the emote from inventory/caches, so after a refresh the viewer's own past
// messages that used it would resolve to nothing and render as raw text. This
// bounded, persisted map keeps the URL resolvable so those messages still draw
// the image (as unadded/orange — not owned). Gated to the viewer's own messages
// in processEmotes so it never bleeds into other senders' rendering.
const removedEmoteFallback = new Map() // Map<name, {url, source, zeroWidth}>
// Names removed from the set a moment ago, while the server DELETE may still be
// in flight. A background inventory poll that started before the delete lands
// after it with the old list and would put the name straight back (label flips
// to "inventory" again). inventory_update skips these until the server agrees.
const LOCAL_REMOVAL_GRACE_MS = 20000
const localRemovals = new Map() // Map<name, removedAtMs>
function isLocallyRemoved(name) {
  const at = localRemovals.get(name)
  if (at === undefined) return false
  if (Date.now() - at < LOCAL_REMOVAL_GRACE_MS) return true
  localRemovals.delete(name)
  return false
}
const REMOVED_FALLBACK_CAP = 1000
// Every stretch of time the viewer owned an emote and then gave it up:
// name -> [{url, source, zeroWidth, from, to}]. A re-add (or an unblock that
// puts it back) opens a NEW interval but never erases these, so a line posted
// while the emote was in the inventory keeps its image for good, and a line
// posted in a gap (not owned) stays text. Own messages only; persisted.
const pastOwnership = new Map()
const PAST_OWNERSHIP_CAP = 500
const PAST_INTERVALS_PER_NAME = 8
let _pastOwnershipPersistTimer = null
function persistPastOwnership() {
  if (_pastOwnershipPersistTimer) return
  _pastOwnershipPersistTimer = cleanup.setPageTimeout(() => {
    _pastOwnershipPersistTimer = null
    const obj = {}
    for (const [name, list] of pastOwnership) obj[name] = list
    try {
      chrome.storage.local.set({ hs_own_emote_past: obj })
    } catch {}
  }, 1000)
}
function rememberPastOwnership(name, entry, to) {
  if (!name || !entry?.url) return
  const list = pastOwnership.get(name) || []
  pastOwnership.delete(name)
  list.push({
    url: entry.url,
    source: entry.source || 'heatsync',
    zeroWidth: !!entry.zeroWidth,
    from: Number(entry.addedAt) || 0,
    to,
  })
  while (list.length > PAST_INTERVALS_PER_NAME) list.shift()
  pastOwnership.set(name, list)
  while (pastOwnership.size > PAST_OWNERSHIP_CAP) pastOwnership.delete(pastOwnership.keys().next().value)
  persistPastOwnership()
}
function pastOwnershipAt(name, msgTime) {
  if (typeof msgTime !== 'number') return null
  const list = pastOwnership.get(name)
  if (!list) return null
  for (let i = list.length - 1; i >= 0; i--) {
    const iv = list[i]
    if (msgTime >= iv.from - EMOTE_OWN_SKEW_MS && msgTime < iv.to) {
      return { url: iv.url, source: iv.source, zeroWidth: iv.zeroWidth, state: 'unadded' }
    }
  }
  return null
}
// One of your own emotes left your set, however it left (your right-click, the page's menu, the site,
// another device): the lines you sent while you held it keep its picture, live and after a restart
// (the site's rule: removing is no eraser, only a takedown is). Both records are bounded + persisted.
function rememberLeftOwnEmote(name, entry) {
  if (!entry?.url) return
  rememberRemovedEmote(name, entry.url, entry.source, entry.zeroWidth)
  rememberPastOwnership(name, entry, Date.now())
}
// The inventory list no longer holds these names: drop each from your set and remember what it was.
// An optimistic seed (a just-picked emote no poll has listed yet: no slot, no hash) never was in your
// set, so leaving is no removal of it.
function dropLeftOwnEmotes() {
  const left = []
  for (const [name, e] of viewerPersonalEmotes) {
    if (inventoryEmotes.has(name)) continue
    if (e?.slot != null || e?.hash) rememberLeftOwnEmote(name, e)
    left.push({ name, url: e?.url })
  }
  for (const { name } of left) viewerPersonalEmotes.delete(name)
  return left.map((l) => l.name)
}
// The same, for a removal that came from elsewhere (another app, the site): what a right-click here does
// beside the list itself. Rows drawn keep what they drew; the next draw of one reads the remembered copy;
// the box's chips read their word again. One pass per inventory read, never on a keystroke.
function applyLeftOwnEmotes() {
  const picks = []
  for (const [name, e] of viewerPersonalEmotes)
    if (!inventoryEmotes.has(name) && e?.url) picks.push({ name, url: e.url })
  const left = dropLeftOwnEmotes()
  if (!left.length) return left
  try {
    if (typeof invalidateRenderedForEmotes === 'function') invalidateRenderedForEmotes(left)
    if (typeof dropPick === 'function' && typeof lawBox === 'function') for (const p of picks) dropPick(p, lawBox())
    if (typeof rereadInputChips === 'function') rereadInputChips()
  } catch {}
  return left
}
// Read back what a restart keeps: the removed-emote fallback and the ownership intervals. A name this
// page already holds stays as it is: a removal a second ago is not yet on disk (the write waits a
// second), and a reload in that second must not lose it.
function restoreOwnRemovalHistory(rf, po) {
  if (rf && typeof rf === 'object') {
    for (const [name, e] of Object.entries(rf)) {
      if (e?.url && !removedEmoteFallback.has(name))
        removedEmoteFallback.set(name, {
          url: e.url,
          source: e.source || 'heatsync',
          zeroWidth: !!e.zeroWidth,
          state: 'unadded',
          removedAt: Number(e.removedAt) || 0,
        })
    }
  }
  if (po && typeof po === 'object') {
    for (const [name, list] of Object.entries(po)) {
      if (!Array.isArray(list) || pastOwnership.has(name)) continue
      const ok = list.filter((iv) => iv?.url && Number.isFinite(iv.to))
      if (ok.length) pastOwnership.set(name, ok)
    }
  }
}
let _removedFallbackPersistTimer = null
function persistRemovedFallback() {
  if (_removedFallbackPersistTimer) return
  _removedFallbackPersistTimer = cleanup.setPageTimeout(() => {
    _removedFallbackPersistTimer = null
    const obj = {}
    for (const [name, e] of removedEmoteFallback) obj[name] = e
    try {
      chrome.storage.local.set({ hs_removed_emote_fallback: obj })
    } catch {}
  }, 1000)
}
function rememberRemovedEmote(name, url, source, zeroWidth) {
  if (!name || !url) return
  removedEmoteFallback.delete(name) // re-insert to refresh LRU position
  // removedAt: gate processEmotes so the fallback only fills in messages
  // that pre-date the removal (preserves past-history rendering, per intent).
  // Newly-sent own messages stay raw — removing means "I don't want this in
  // chat anymore", so a re-post shouldn't silently re-render the image.
  removedEmoteFallback.set(name, {
    url,
    source: source || 'heatsync',
    zeroWidth: !!zeroWidth,
    state: 'unadded',
    removedAt: Date.now(),
  })
  while (removedEmoteFallback.size > REMOVED_FALLBACK_CAP) {
    removedEmoteFallback.delete(removedEmoteFallback.keys().next().value)
  }
  persistRemovedFallback()
}

// Block-state render fallback. Blocking strips the emote from inventory/caches,
// and blockedEmoteNames is otherwise reconstructed from blockedEmoteHashes via
// hashToName — which can't recover a name after refresh when the emote is in no
// loaded cache (removed from set, foreign channel). The name is then unknown, so
// the blocked-box render branch never fires and the token leaks as raw text. This
// bounded, persisted map keeps the NAME (and url/source, for inline unblock-restore)
// so the 2px dashed box survives refresh. Mirror of removedEmoteFallback.
// Keyed by the emote's own block key (its hash, else btoa(url)) — NOT by name — so blocking two
// different W keeps both records (rule 9). A record: {name, url, source, zeroWidth, hash}. A
// record with no `name` is a legacy name-keyed one: its key is the name.
const blockedEmoteFallback = new Map()
const BLOCKED_FALLBACK_CAP = 1000
let _blockedFallbackPersistTimer = null
function persistBlockedFallback() {
  if (_blockedFallbackPersistTimer) return
  _blockedFallbackPersistTimer = cleanup.setPageTimeout(() => {
    _blockedFallbackPersistTimer = null
    const obj = {}
    for (const [key, e] of blockedEmoteFallback) obj[key] = e
    try {
      chrome.storage.local.set({ hs_blocked_emote_fallback: obj })
    } catch {}
  }, 1000)
}
// Every record for a name, oldest first.
function blockedFallbacksForName(name) {
  const out = []
  if (!blockedEmoteFallback.size) return out
  for (const [key, rec] of blockedEmoteFallback) if ((rec.name || key) === name) out.push(rec)
  return out
}
// The newest record for a name (what name-only lookups — the dashed box, a url to restore — need).
function blockedFallbackForName(name) {
  const all = blockedFallbacksForName(name)
  return all.length ? all[all.length - 1] : undefined
}
// Drop one emote's record by key; or, with no key, the name's newest. True if something went.
function forgetBlockedFallback(name, key) {
  if (key && blockedEmoteFallback.delete(String(key))) return true
  if (key) {
    for (const [k, rec] of blockedEmoteFallback) {
      if ((rec.name || k) === name && rec.hash && String(rec.hash) === String(key))
        return blockedEmoteFallback.delete(k)
    }
    return false
  }
  const rec = blockedFallbackForName(name)
  if (!rec) return false
  for (const [k, r] of blockedEmoteFallback) if (r === rec) return blockedEmoteFallback.delete(k)
  return false
}
function rememberBlockedEmote(name, url, source, zeroWidth, hash) {
  if (!name) return // url optional — a name with no resolvable url still needs the box
  // hash: the exact id the server holds this block under. After a refresh the
  // emote is in no live cache, so unblock can't re-derive it — without it the
  // DELETE goes out under the bare name, the server refuses, and the block sticks.
  let key = hash ? String(hash) : ''
  let keep = key
  if (!key) {
    // no key given: the same picture already on file keeps its key
    const same = blockedFallbacksForName(name).find((r) => r.url && url && emoteAssetKey(r.url) === emoteAssetKey(url))
    keep = same?.hash || ''
    key = keep || (url ? emoteBlockKey(name, url) : name)
  }
  blockedEmoteFallback.delete(key) // re-insert to refresh LRU position
  blockedEmoteFallback.set(key, {
    name,
    url: url || '',
    source: source || 'heatsync',
    zeroWidth: !!zeroWidth,
    hash: keep,
  })
  while (blockedEmoteFallback.size > BLOCKED_FALLBACK_CAP) {
    blockedEmoteFallback.delete(blockedEmoteFallback.keys().next().value)
  }
  persistBlockedFallback()
}
// Viewer's per-channel Twitch IRC badges. Populated from USERSTATE messages
// (sent on JOIN + after every viewer PRIVMSG). Used to gate Twitch native
// sub-emote clicks: no `subscriber`/`founder` badge → render as locked.
// Map<channel, Set<badgeName>>.
const viewerBadgesPerChannel = new Map()
// Per-sender fetched 7TV/BTTV personal sets — write-once-per-(key, name), persistent across sessions.
// Map<"platform:platform_user_id", Map<name, emoteData>>. Empty inner Map = sender has no personal set (cached miss).
// Platform prefixes: "twitch:", "kick:", "ytc:" (youtube, keyed by UC… channel
// id — resolves the sender's own set even before twitch-link completes),
// "yt:" (display-name fallback, only when no channel id is known yet). A
// youtube sender uses "twitch:" instead of either once cross-platform link resolves.
// Loaded fully at boot from chrome.storage.local["sender_emote_sets"] BEFORE first render → survives hard refresh.
const senderEmoteSets = new Map()
// LRU cap. Was 5000 which dominated heap growth on the busiest channels
// (thousands of unique chatters firing per session × ~50-100 names each =
// hundreds of thousands of Map entries). 500 covers the realistic
// sender-set re-render window; evicted senders get re-fetched on next
// message (small API hit, big memory win). Heap growth on a busy channel dropped
// from ~14 MB/sec to a fraction of that.
const SENDER_EMOTE_LRU_MAX = 500
// Per-sender name cap — the outer LRU bounds sender COUNT but a single
// sender's inner Map was open-ended, the same one-level-down shape as the
// 5000-sender regression above. Real 7TV+BTTV personal sets top out around
// 100-150 names; 300 changes nothing for legit senders and bounds a
// malformed/hostile batch payload. Insert-order eviction: oldest-known name
// goes first, re-fetched on the sender's next message like outer eviction.
const SENDER_EMOTE_NAMES_MAX = 300
// Blobs persisted before the fetch path switched from merge to authoritative
// replace can carry names the sender never/no-longer owns (merge-era bleed) —
// loading them paints wrong emotes for a fetch round-trip on every boot.
// Bump to discard incompatible persisted data once; sets rebuild fresh.
// v3: an entry says whether it is a 7tv/bttv personal emote (`personal`), which the
// emote law reads above the room. A v2 entry has no mark and would read below it
// until its sender was refetched: a picture that flips twice for no reason.
const SENDER_EMOTE_SETS_VERSION = 3
// Clock-drift pad for the inventory-time render gate (_sGate): a message's
// platform timestamp (tmi-sent-ts / kick / yt) and the server's added_at come
// from different clocks. Without the pad, collect-then-send-within-seconds
// could gate the sender's OWN first use off. Retro-flips this is meant to stop
// are minutes-to-days old, so 2min of slack costs nothing.
const EMOTE_ADDED_SKEW_MS = 120000
// The viewer's own set: tight, so a line sent right BEFORE you add an emote (it was
// text then) does not flip to the image. Not tighter than the send→commit gap: an
// emote auto-added by the very line that first uses it gets the server's added_at
// a second or two AFTER that line, and after a refresh that stamp is all there is.
const EMOTE_OWN_SKEW_MS = 15000
let _senderEmotePersistTimer = null
let _senderEmoteDirty = false

function _scheduleSenderEmotePersist() {
  if (_senderEmotePersistTimer || !_senderEmoteDirty) return
  // Was 500ms debounce — on busy channels this fired 2× per second, each
  // serializing the whole 500-entry Map to JSON + storage write (~30-100ms
  // of main-thread work each). Now 4000ms: still catches a session's worth
  // of additions on tab close, doesn't spam during heavy chat. Persist also
  // runs on visibilitychange below so unsynced state is flushed when the
  // user navigates away.
  _senderEmotePersistTimer = cleanup.setPageTimeout(() => {
    _senderEmotePersistTimer = null
    if (!_senderEmoteDirty) return
    _senderEmoteDirty = false
    // Build the persist payload inside requestIdleCallback so the JSON
    // serialization + storage write don't compete with chat render frames.
    const writeIt = () => {
      const out = {}
      for (const [k, m] of senderEmoteSets) {
        out[k] = Object.fromEntries(m)
      }
      try {
        chrome.storage.local.set({ sender_emote_sets: out, sender_emote_sets_v: SENDER_EMOTE_SETS_VERSION })
      } catch {}
    }
    if (typeof requestIdleCallback === 'function') {
      requestIdleCallback(writeIt, { timeout: 5000 })
    } else {
      writeIt()
    }
  }, 4000)
}

// Keep the EARLIEST known ownership start when a fresh fetch updates an entry.
// A re-collected emote gets a NEW server added_at; taking it verbatim would
// gate off (retro-textify) rows rendered under the original interval —
// "rendered forever" wins, so the earliest start is preserved. The fresh data
// carries no removedAt (the sender owns it NOW), which correctly clears any
// tombstone left by a broadcast removal.
function _carryEmoteInterval(prev, data) {
  if (prev?.addedAt && data?.addedAt && prev.addedAt < data.addedAt) {
    return { ...data, addedAt: prev.addedAt }
  }
  return data
}

// Merge a sender's fetched set, UPDATING entries whose url/state/source changed
// (a re-fetch picks up emotes the sender added AND state/label corrections). Names
// absent from a fetch are kept — an empty/partial fetch never wipes known emotes.
// The set keeps rendering throughout; only changed names trigger a re-render.
function mergeSenderEmotes(senderKey, nameToEmote) {
  if (!senderKey) return false
  let inner = senderEmoteSets.get(senderKey)
  if (!inner) {
    inner = new Map()
    senderEmoteSets.set(senderKey, inner)
    // LRU evict oldest senders if over cap (preserves all names per kept sender)
    if (senderEmoteSets.size > SENDER_EMOTE_LRU_MAX) {
      senderEmoteSets.delete(senderEmoteSets.keys().next().value)
    }
  } else {
    // Re-insert to bump LRU recency
    senderEmoteSets.delete(senderKey)
    senderEmoteSets.set(senderKey, inner)
  }
  let changed = false
  if (nameToEmote) {
    for (const [name, data] of Object.entries(nameToEmote)) {
      const prev = inner.get(name)
      if (
        !prev ||
        prev.url !== data.url ||
        prev.state !== data.state ||
        prev.source !== data.source ||
        prev.addedAt !== data.addedAt ||
        prev.removedAt !== data.removedAt ||
        prev.untilAt !== data.untilAt
      ) {
        inner.set(name, _carryEmoteInterval(prev, data))
        changed = true
        if (inner.size > SENDER_EMOTE_NAMES_MAX) inner.delete(inner.keys().next().value)
      }
    }
  }
  if (changed) {
    _senderEmoteDirty = true
    _scheduleSenderEmotePersist()
  }
  return changed
}

function getSenderEmotes(senderKey) {
  return senderKey ? senderEmoteSets.get(senderKey) : undefined
}

// Tombstone an emote NAME in every cached sender set. Called when a WS
// emote:removed broadcast arrives — the actor's user_emote_set on the server
// dropped the name. Stamping removedAt (instead of deleting) closes the
// ownership interval: rows sent BEFORE the removal keep rendering forever
// (_sGate), rows sent after stay text. Match by name is fine: a sender can
// only have one emote per name, so tombstoning by name targets the right
// entry without needing the actor's twitch ID. Innocent senders who own a
// same-named emote get tombstoned too — the freshness bust in the broadcast
// handler refetches them and the fresh entry (no removedAt) clears it.
function dropEmoteFromAllSenders(emoteName) {
  if (!emoteName) return false
  let changed = false
  const now = Date.now()
  for (const [, set] of senderEmoteSets) {
    const e = set?.get?.(emoteName)
    if (e && !e.removedAt) {
      e.removedAt = now
      changed = true
    }
  }
  if (changed) {
    _senderEmoteDirty = true
    _scheduleSenderEmotePersist()
  }
  return changed
}

// Precise sibling: drop a name from ONLY the given sender keys (a live push
// carries the exact keys the sender resolves as). No innocent same-named
// emote on another sender gets stripped, so no compensating global
// freshness-bust is needed afterward.
function dropEmoteFromSenders(senderKeys, emoteName) {
  if (!emoteName || !Array.isArray(senderKeys)) return false
  let changed = false
  for (const key of senderKeys) {
    if (senderEmoteSets.get(key)?.delete?.(emoteName)) changed = true
  }
  if (changed) {
    _senderEmoteDirty = true
    _scheduleSenderEmotePersist()
  }
  return changed
}

// Highest emote-inventory version seen per sender key (push `ver` or batch
// `vers`). Versions are a server counter, so a batch response older than one we
// already saw is a CDN-stale snapshot — applying it would drop a just-added
// emote until the cached entry expires. Counters only; a wall-clock fallback
// ver (server's redis-down Date.now()) is ignored so it can't outrank the real
// counter forever.
const senderEmoteHighVer = new Map()
const SENDER_VER_MAX = 1e12
function noteSenderVer(senderKey, ver) {
  const n = Number(ver)
  if (!senderKey || !Number.isFinite(n) || n < 0 || n >= SENDER_VER_MAX) return
  if (n <= (senderEmoteHighVer.get(senderKey) ?? -1)) return
  senderEmoteHighVer.delete(senderKey)
  senderEmoteHighVer.set(senderKey, n)
  if (senderEmoteHighVer.size > SENDER_EMOTE_LRU_MAX) senderEmoteHighVer.delete(senderEmoteHighVer.keys().next().value)
}
// True → the batch reply for this key is older than a version already seen:
// keep the current set. Absent/bad ver → false (old server, apply as before).
function senderSetIsStale(senderKey, ver) {
  const n = Number(ver)
  if (ver == null || !Number.isFinite(n)) return false
  const high = senderEmoteHighVer.get(senderKey)
  return high != null && n < high
}

// Replace a sender's set with an AUTHORITATIVE fresh fetch — drops any
// cached names absent from the new data. Use ONLY when the response is
// known good (HTTP 200, not a transient error). mergeSenderEmotes is the
// additive sibling for cases where we don't trust empty responses.
// Returns { changed, dropped } — dropped means a cached name was REMOVED,
// i.e. an already-painted row may be showing an emote the sender no longer
// owns and needs an immediate (not debounced) downgrade to text.
function replaceSenderEmotes(senderKey, nameToEmote) {
  if (!senderKey) return { changed: false, dropped: false }
  const fresh = nameToEmote || {}
  let inner = senderEmoteSets.get(senderKey)
  if (!inner) {
    // First time we see this sender — same path as merge, but tracked.
    inner = new Map()
    senderEmoteSets.set(senderKey, inner)
    if (senderEmoteSets.size > SENDER_EMOTE_LRU_MAX) {
      senderEmoteSets.delete(senderEmoteSets.keys().next().value)
    }
  } else {
    senderEmoteSets.delete(senderKey)
    senderEmoteSets.set(senderKey, inner)
  }
  let changed = false
  let dropped = false
  // Names absent from the authoritative fetch: entries with an inventory
  // stamp (addedAt) were CONFIRMED owned earlier, so close their interval
  // with a tombstone instead of deleting — rows rendered while owned keep
  // rendering forever (_sGate), future rows fall to text. Unstamped entries
  // (7TV/BTTV set churn, pre-stamp caches) keep the old delete semantics.
  // Existing tombstones pass through untouched. `dropped` stays true either
  // way — callers use it to trigger the immediate re-render, and the gate
  // decides per-row from there.
  for (const name of [...inner.keys()]) {
    if (!(name in fresh)) {
      const prev = inner.get(name)
      if (prev?.removedAt) continue
      if (prev?.addedAt) {
        prev.removedAt = Date.now()
      } else {
        inner.delete(name)
      }
      changed = true
      dropped = true
    }
  }
  // Add/update fresh names
  for (const [name, data] of Object.entries(fresh)) {
    // Validate cross-user emote urls before caching. These come from other
    // viewers' sets (public /api/users/emotes/batch) and are otherwise only
    // escapeHtml'd at render — never scheme-checked. Reject non-http(s) so a
    // crafted javascript:/data:/blob: url can't become an <img src> beacon or
    // feed the data-emote-url window.open sink on every viewer who renders it.
    if (data?.url) {
      let u = String(data.url)
      if (u.startsWith('//')) u = `https:${u}`
      if (!safeUrl(u)) {
        if (inner.delete(name)) {
          changed = true
          dropped = true
        }
        continue
      }
    }
    const prev = inner.get(name)
    if (
      !prev ||
      prev.url !== data.url ||
      prev.state !== data.state ||
      prev.source !== data.source ||
      prev.cw !== data.cw ||
      prev.animated !== data.animated ||
      prev.addedAt !== data.addedAt ||
      prev.removedAt !== data.removedAt ||
      prev.untilAt !== data.untilAt
    ) {
      inner.set(name, _carryEmoteInterval(prev, data))
      changed = true
      if (inner.size > SENDER_EMOTE_NAMES_MAX) inner.delete(inner.keys().next().value)
    }
  }
  if (changed) {
    _senderEmoteDirty = true
    _scheduleSenderEmotePersist()
  }
  return { changed, dropped }
}

async function loadSenderEmoteSets() {
  try {
    const stored = await browser.storage.local.get(['sender_emote_sets', 'sender_emote_sets_v'])
    senderEmoteSets.clear()
    // Version gate — see SENDER_EMOTE_SETS_VERSION. A mismatched blob is
    // discarded rather than rendered-then-corrected.
    if (stored.sender_emote_sets && stored.sender_emote_sets_v !== SENDER_EMOTE_SETS_VERSION) {
      try {
        chrome.storage.local.remove(['sender_emote_sets'])
      } catch {}
      log('Discarded sender_emote_sets: version', stored.sender_emote_sets_v, '!=', SENDER_EMOTE_SETS_VERSION)
      return
    }
    // Load the persisted cache so senders render IMMEDIATELY on boot. Staleness
    // is handled non-destructively: the in-memory freshness map is empty after a
    // reload, so every sender is re-fetched once this session, and mergeSenderEmotes
    // UPDATES changed entries in place (no discard → no text gap while refreshing).
    //
    // CAP THE LOAD: prior versions persisted up to ~5000 senders. Loading all
    // of them brought the in-memory map to its old size at boot, eating 100s
    // of MB before any chat fired. Cap to SENDER_EMOTE_LRU_MAX. Truncation keeps the LAST
    // (most-recent) entries since Object.entries preserves insertion order
    // and the persist also writes in insertion order.
    const obj = stored.sender_emote_sets || {}
    const entries = Object.entries(obj)
    const truncated = entries.length > SENDER_EMOTE_LRU_MAX ? entries.slice(-SENDER_EMOTE_LRU_MAX) : entries
    for (const [k, names] of truncated) {
      if (!names || typeof names !== 'object') continue
      senderEmoteSets.set(k, new Map(Object.entries(names)))
    }
    if (entries.length > SENDER_EMOTE_LRU_MAX) {
      // Persist the truncation back so the storage shrinks too.
      _senderEmoteDirty = true
      _scheduleSenderEmotePersist()
    }
  } catch (e) {
    log('Error loading sender_emote_sets:', e)
  }
}

// Channel-emote pools for the ACTIVE TAB. Pools are keyed by the FETCHED
// owner name (e.g. 'some_name'), but a merged-identity tab's id is the
// heatsync handle (e.g. 'somename') and on yt pages currentTab/currentChannel
// are a videoId/@handle — none of which are pool keys. Every currentTab-keyed
// lookup (picker grid, input preview chip, tab-complete, hover) silently lost
// the ENTIRE channel set on those tabs (a 1051-emote pool sat unused
// under 'some_name' while the chain probed 'somename'). Resolve the tab's
// twitch/kick slot names + yt handle as pool keys, deduped, empties skipped.
function activeTabEmotePools() {
  const pools = []
  const seen = new Set()
  const push = (k) => {
    if (!k) return
    const m = channelEmoteCaches[k] || channelEmoteCaches[String(k).toLowerCase()]
    if (m?.size && !seen.has(m)) {
      seen.add(m)
      pools.push(m)
    }
  }
  push(currentTab)
  const ch = typeof getChannelById === 'function' ? getChannelById(currentTab) : null
  push(ch?.twitch)
  push(ch?.kick)
  const ytHandle = typeof ch?.youtube === 'string' ? ch.youtube.match(/\/@([^/?]+)/)?.[1] : null
  if (ytHandle) {
    push(`@${ytHandle}`)
    push(ytHandle)
  }
  push(typeof getLiveChannel === 'function' ? getLiveChannel() : null)
  push(typeof getCurrentChannel === 'function' ? getCurrentChannel() : null)
  return pools
}
function activeTabChannelEmote(name) {
  for (const m of activeTabEmotePools()) {
    const hit = m.get(name)
    if (hit) return hit
  }
  return undefined
}

// Look up emote — viewer-perspective fallback chain (used by picker, hover preview, etc.)
function lookupEmote(name) {
  // removed/blocked fallbacks last: keep a removed-or-blocked emote's URL
  // resolvable so unblock + re-add (and re-renders) draw the real image and
  // never re-add the transparent placeholder a blocked render shows.
  return (
    viewerPersonalEmotes.get(name) ||
    emoteCache.get(name) ||
    activeTabChannelEmote(name) ||
    removedEmoteFallback.get(name) ||
    blockedFallbackForName(name)
  )
}
// In-set lookup: only emotes the viewer actually owns (heatsync inventory +
// their native Twitch subs). Excludes channel/global/3rd-party pools — those
// are words a viewer never deliberately added (e.g. a channel's lowercase
// "what" 7TV emote), so silently imagifying them mid-sentence is hostile.
function lookupOwnedEmote(name) {
  return viewerPersonalEmotes.get(name)
}
// "Does anything here answer to this name": inventory, the open tab's channel, globals, then
// the removed/blocked fallbacks (a blocked emote still resolves its real url for the
// dashed-box preview). Not what a word sends or draws: that is the law's (lawChip, lawShip).
function lookupEmoteRenderOrder(name) {
  return (
    viewerPersonalEmotes.get(name) ||
    activeTabChannelEmote(name) ||
    emoteCache.get(name) ||
    removedEmoteFallback.get(name) ||
    blockedFallbackForName(name)
  )
}
// Someone else's bare word (a feed post, a line with no ref): channel, then globals — never
// your inventory, which is yours alone (rule 4).
function lookupPublicEmote(name) {
  return activeTabChannelEmote(name) || emoteCache.get(name)
}
// True if ANY cache knows this emote name is 7TV zero-width. The owned set
// (viewerPersonalEmotes) and the heatsync server cache don't carry 7TV's
// zeroWidth flag, and viewerPersonalEmotes is resolved FIRST — so an overlay
// emote you OWN (e.g. "Wave") otherwise resolves zeroWidth:false and renders
// inline. The channel/global caches fetch the flag straight from 7TV, so
// consult them to recover it.
function zeroWidthFromAnyCache(name) {
  // Caches are keyed by RAW names; callers may pass an HTML-escaped chat token
  // (`&gt;:3`). Unescape so specials resolve. Identity for names without `&`.
  const raw = name.indexOf('&') === -1 ? name : unescapeHtml(name)
  if (emoteCache.get(raw)?.zeroWidth) return true
  // for-in over the live object instead of Object.values() — this runs once
  // per rendered emote whose own zeroWidth flag is falsy (nearly all of
  // them), and a fresh array allocation on every call was pure per-render
  // churn. for-in reads channelEmoteCaches directly (no snapshot to go
  // stale), so a newly-loaded channel cache is always seen immediately.
  for (const k in channelEmoteCaches) {
    const m = channelEmoteCaches[k]
    if (m && typeof m.get === 'function' && m.get(raw)?.zeroWidth) return true
  }
  return false
}
// Provider asset id parsed from a CDN url — the emote's identity across size
// variants (1x/2x) and formats (.avif/.webp). Null for non-provider urls.
function _hsEmoteAssetId(url) {
  if (!url) return null
  const m = /(?:cdn\.7tv\.app|cdn\.betterttv\.net|cdn\.frankerfacez\.com)\/emote\/([^/]+)/.exec(url)
  return m ? m[1] : null
}
// Identity-checked zero-width recovery for a PICKED emote (name + url): true
// only when a cache entry under this name carries zeroWidth AND is the same
// provider asset as the pick. Owned/inventory copies have 7TV's zeroWidth flag
// stripped (see zeroWidthFromAnyCache) — same asset id proves the flagged
// channel/global entry IS the picked emote, so the flag is recoverable. A
// same-NAME different-ASSET entry is a collision and must not stack the pick
// onto the preceding chip.
function zeroWidthForSameAsset(name, url) {
  const id = _hsEmoteAssetId(url)
  if (!id) return false
  const check = (e) => !!(e?.zeroWidth && _hsEmoteAssetId(e.url) === id)
  // Own set too: auto-add-on-send and the picker DO stamp zeroWidth on
  // viewerPersonalEmotes entries, so an inventory-only overlay (added via 7TV
  // search, absent from the current channel's caches) still recovers.
  if (check(viewerPersonalEmotes.get(name))) return true
  if (check(emoteCache.get(name))) return true
  for (const k in channelEmoteCaches) {
    const m = channelEmoteCaches[k]
    if (m && typeof m.get === 'function' && check(m.get(name))) return true
  }
  return false
}
// Resolve a typed emote name to {emote, isOverlay, displayName}.
// Handles zeroWidth flag AND the 7TV-style "name0" overlay convention
// ("TriHard0" → looks up "TriHard" and treats as overlay) so the input
// preview matches how the chat renderer resolves the same word.
// ownedOnly restricts resolution to the viewer's own set — used by the LIVE
// type-word-then-space auto-convert so only your emotes imagify as you type.
// Channel/global emotes still render via Tab-complete (which omits the flag).
function lookupEmoteWithOverlay(name, { ownedOnly = false } = {}) {
  const endsWithZero = name.length > 1 && name.endsWith('0')
  // as-you-type only turns a word you own into a chip; what the chip draws is still the send's answer
  if (ownedOnly && !lookupOwnedEmote(name) && !(endsWithZero && lookupOwnedEmote(name.slice(0, -1)))) return null
  // The chip is what a send from this tab would ship (the law's sendWord): this message's pick,
  // then the room, then yours, then globals. A literal "name0" is tried before the overlay
  // reading of "name" inside the law, so an emote really named "lerolero0" stays standalone.
  const hit = lawChip(name)
  if (hit) {
    // owned copies have 7tv's zero-width flag stripped: recover it from any cache under the name
    const isOverlay = hit.overlay || (!hit.e.zeroWidth && zeroWidthFromAnyCache(hit.key))
    return { emote: hit.e, isOverlay, displayName: name, key: hit.key }
  }
  if (ownedOnly) return null
  // nothing ships for this word. An emote you blocked still shows its dashed box. One you removed
  // is text, as it ships: it kept its picture here while the line went out as a plain word
  const gone = blockedFallbackForName
  const emote = gone(name)
  if (emote) return { emote, isOverlay: !!emote.zeroWidth || zeroWidthFromAnyCache(name), displayName: name }
  if (endsWithZero) {
    const base = gone(name.slice(0, -1))
    if (base) return { emote: base, isOverlay: true, displayName: name }
  }
  return null
}
const inventoryHashes = new Map() // name → hash for remove_from_inventory
const emoteHashes = new Map() // name → hash for ALL emotes (block/unblock API)
const hashToName = new Map() // hash → name (reverse lookup for loading blocked from storage)

// Detect emote source from URL
function detectEmoteSource(url, hint = null) {
  if (!url) return hint || 'unknown'
  if (url.includes('cdn.7tv.app')) return '7tv'
  if (url.includes('cdn.betterttv.net')) return 'bttv'
  if (url.includes('cdn.frankerfacez.com')) return 'ffz'
  if (url.includes('static-cdn.jtvnw.net')) return 'twitch'
  if (url.includes('kick.com') || url.includes('kick-static')) return 'kick'
  if (url.includes('heatsync.org')) return 'heatsync'
  return hint || 'unknown'
}

// Oversized BTTV emotes — BTTV declares per-emote 1x height and native BTTV
// renders taller-than-baseline emotes (NaM = 40px vs the 28px baseline) at
// their true height. The BG stamps `os` (height/28, >1 only) on entries whose
// fetch saw the height. Registry keyed by BTTV CDN id so copies of the same
// emote arriving WITHOUT dimensions (heatsync-inventory adds, sender personal
// sets) still resolve — the id in the url is the identity.
const _hsBttvOversize = new Map() // bttv emote id → height/28 ratio (>1 only)
function _hsBttvId(url) {
  const m = /cdn\.betterttv\.net\/emote\/([^/]+)\//.exec(url || '')
  return m ? m[1] : null
}
function _hsRegisterOversize(e) {
  if (!(e?.os > 1)) return
  const id = _hsBttvId(e.url)
  if (id) _hsBttvOversize.set(id, e.os)
}
// Ratio for a pool entry (0 = normal). Falls back to the registry by CDN id,
// and registers entries that carry their own os so later id-only copies hit.
function _hsEmoteOversize(entry) {
  if (!entry) return 0
  if (entry.os > 1) {
    _hsRegisterOversize(entry)
    return entry.os
  }
  const id = _hsBttvId(entry.url)
  return (id && _hsBttvOversize.get(id)) || 0
}

// Determine emote state: owned > global > unadded
function getEmoteState(name, source) {
  if (inventoryEmotes.has(name)) return 'owned'
  // Third-party emotes are always "global" (can't add to heatsync inventory)
  if (['7tv', 'bttv', 'ffz', 'twitch', 'kick'].includes(source)) return 'global'
  // Heatsync emotes not in inventory are "unadded"
  return 'unadded'
}

// Build a single channel's emote cache from a flat emotes array. Shared
// between loadEmotes (cold-start from storage) and the live broadcast handler
// in main.js so a channel_emotes_update lands directly in channelEmoteCaches
// — no waiting on the BG storage.set, no race where a partial broadcast
// triggers loadEmotes against still-stale storage.
function _buildChannelEmoteCache(ch, emotes, platform) {
  if (!ch || !Array.isArray(emotes)) return
  platform = channelLeg(platform) || 'twitch'
  // One set per BARE channel name (every consumer reads bare), one list per platform inside
  // it. A same-name twitch+kick simulcast keeps BOTH lists whole: an update replaces only its
  // own platform's, and a name both have is each platform's own emote on that platform's rows
  // (emote-rooms.js). The set itself reads twitch first, then kick, then youtube.
  let chCache = channelEmoteCaches[ch]
  if (!(chCache instanceof Map)) {
    chCache = new Map()
    channelEmoteCaches[ch] = chCache
  }
  const leg = new Map()
  for (const e of emotes) {
    if (!e.name || !e.url) continue
    if (
      e.source === 'twitch' &&
      (e.tier || e.emote_type === 'subscriptions' || e.emote_type === 'follower' || e.emote_type === 'bitstier')
    ) {
      lawNoteTier(e) // out of the pool, but a row's copy of it still says which tier
      continue
    }
    // Same gating for Kick: subscribers_only emotes can't be sent/rendered by
    // non-subs, so they're excluded from the usable pool exactly like
    // tier-gated Twitch emotes above (no per-viewer sub-status to check here).
    if (e.source === 'kick' && e.subscribersOnly) {
      lawNoteTier(e)
      continue
    }
    const source = e.source || detectEmoteSource(e.url, '7tv')
    const state = inventoryEmotes.has(e.name) ? 'owned' : 'channel'
    _hsRegisterOversize(e)
    // Channel 7TV sets are fetched raw from 7tv.io (not the heatsync server's
    // filtered /api/emotes), so they carry the 7TV flags bitmask instead of a
    // pre-computed nsfw bool. Bit 16 (65536) = EmoteFlagsContentSexual — carry
    // it through so render can hide it per the viewer's own setting (see
    // hsChannelNsfwHidden in processEmotes).
    const entry = {
      url: e.url,
      source,
      state,
      // the pool it came out of: the hover card words "7tv channel" for what a room's own list holds, "kick global" for kick's own global set
      scope: e.scope === 'global' ? 'global' : 'channel',
      zeroWidth: !!e.zeroWidth,
      animated: e.animated === true,
      os: e.os,
      _plat: platform,
      hash: e.hash || undefined,
      // our own uploads: smaller copies + natural size (emote-rungs.js)
      ...(source === 'heatsync' ? { variants: e.variants, width: e.width, height: e.height } : null),
      nsfw: !!(e.flags & 65536),
      // the law's season (7tv tag, set where the emote is parsed): only a tagged emote carries one
      ...(e.season ? { season: e.season } : null),
      // heatsync's own scan (weapons/drugs/gore/hate/sexual), stamped on by the
      // background from /api/channel/:c/emotes — the render gate hides the
      // category the viewer turned off, same as an own-inventory annotation
      cwCats: Array.isArray(e.cw_cats) && e.cw_cats.length ? e.cw_cats : null,
    }
    hsNoteAnimated(entry)
    // Same-name collision between two third-party providers (7tv/bttv/ffz):
    // emoteProviderPriority decides the winner instead of plain array-order
    // last-write-wins. Every other pairing (heatsync, twitch, kick, or a
    // same-provider refresh) is untouched — see resolveEmoteProviderWinner.
    leg.set(e.name, resolveEmoteProviderWinner(leg.get(e.name), entry, EMOTE_TIER_ORDER.channel))
    if (e.hash) {
      emoteHashes.set(e.name, e.hash)
      hashToName.set(e.hash, e.name)
    }
  }
  // Ceiling on a platform's list — every other cache in this file has one, this (the
  // authoritative path) trusted upstream response size. Real channels combine to a few hundred
  // names; 2000 only ever bites a malformed/hostile payload. Oldest-inserted evicts first.
  while (leg.size > 2000) leg.delete(leg.keys().next().value)
  channelLegPut(chCache, platform, leg)
  if (typeof lawWarmChannel === 'function') lawWarmChannel(ch, platform)
  // Self-heal the stale-emote ghost registry: any name back in this channel's
  // live set was re-added (perhaps while we missed the event) — drop it so old
  // messages stop rendering ghosted. The render path also guards on the live
  // set, so this is housekeeping, but it keeps the registry honest.
  try {
    const sreg = window._hsStaleEmotes
    const sm = sreg?.get((ch || '').toLowerCase())
    if (sm) {
      for (const name of [...sm.keys()]) {
        if (chCache.has(name)) sm.delete(name)
      }
      if (sm.size === 0) sreg.delete((ch || '').toLowerCase())
    }
  } catch (_) {}
  evictChannelEmoteCaches(ch)
}

let _channelMapSeeded = false // loadEmotes pulled the background's channel sets once
let _loadEmotesInFlight = false
let _loadEmotesRerun = false
async function loadEmotes() {
  // Concurrency guard: the storage read is async (100–500ms on a cold SW). Two
  // overlapping calls would each clear viewerPersonalEmotes mid-populate, wiping
  // the other's partial state → messages render with no personal emotes. Serialize;
  // if events arrived during a run, rerun once to pick up the latest storage.
  if (_loadEmotesInFlight) {
    _loadEmotesRerun = true
    return
  }
  _loadEmotesInFlight = true
  try {
    try {
      const stored = await browser.storage.local.get([
        'global_emotes',
        'emote_inventory',
        'native_twitch_emotes',
        'hs_removed_emote_fallback',
        'hs_blocked_emote_fallback',
        'hs_own_emote_past',
      ])
      // Restore removed-emote render fallback (persists across refresh).
      restoreOwnRemovalHistory(stored.hs_removed_emote_fallback, stored.hs_own_emote_past)
      // Restore block-state render fallback so the dashed box survives refresh
      // (rebuildBlockedNames at the tail of this fn seeds blockedEmoteNames from it).
      blockedEmoteFallback.clear()
      const bf = stored.hs_blocked_emote_fallback
      if (bf && typeof bf === 'object') {
        for (const [key, e] of Object.entries(bf)) {
          if (e)
            blockedEmoteFallback.set(key, {
              name: typeof e.name === 'string' && e.name ? e.name : key,
              url: e.url || '',
              source: e.source || 'heatsync',
              zeroWidth: !!e.zeroWidth,
              hash: typeof e.hash === 'string' ? e.hash : '',
            })
        }
      }
      emoteCache.clear()
      // Don't wipe channelEmoteCaches — live broadcasts may have direct-
      // populated a channel that storage hasn't persisted yet (BG writes
      // storage AFTER the final broadcast). Wiping would clobber it; the
      // loop below refreshes each channel that storage knows about.
      // Preserve in-flight optimistic preregister entries (autoAddInputEmotes
      // sets viewerPersonalEmotes BEFORE the server add resolves so the IRC
      // echo of "wavE" renders the image, not the bare word). Without this
      // snapshot, an unrelated storage change (channel emote refresh, global
      // update) racing the add wipes the optimistic entry before the echo
      // arrives → message renders as plain text. pendingEmoteOps tracks names
      // whose addEmoteToInventory is still in flight; restored at the bottom.
      const _inflight = new Map()
      for (const name of pendingEmoteOps) {
        const e = viewerPersonalEmotes.get(name)
        if (e) _inflight.set(name, e)
      }
      inventoryEmotes.clear()
      viewerPersonalEmotes.clear()
      inventoryHashes.clear()
      emoteHashes.clear()
      hashToName.clear()

      // Helper to register hash<->name mapping
      const registerHash = (name, hash) => {
        if (name && hash) {
          emoteHashes.set(name, hash)
          hashToName.set(hash, name)
        }
      }

      // First, build inventory set (emotes user owns)
      ;(stored.emote_inventory || []).forEach((e) => {
        if (e.name) {
          inventoryEmotes.add(e.name)
          if (e.hash) {
            inventoryHashes.set(e.name, e.hash)
            registerHash(e.name, e.hash)
          }
        }
      })

      // Add global emotes (heatsync globals - may or may not be in inventory)
      ;(stored.global_emotes || []).forEach((e) => {
        if (e.name && e.url) {
          const source = e.source || detectEmoteSource(e.url, 'heatsync')
          const state = getEmoteState(e.name, source)
          _hsRegisterOversize(e)
          const entry = {
            url: e.url,
            source,
            state,
            // this list IS the global sets: the hover card says "7tv global" from it
            scope: 'global',
            zeroWidth: !!e.zeroWidth,
            animated: e.animated === true,
            hash: e.hash || undefined,
            nsfw: !!e.nsfw,
            os: e.os,
            ...(e.season ? { season: e.season } : null),
            // what heatsync says it is flagged as (/api/emotes): the render gate hides it until opted in
            cwCats: Array.isArray(e.cw_cats) && e.cw_cats.length ? e.cw_cats : null,
          }
          hsNoteAnimated(entry)
          // See _buildChannelEmoteCache — same 7tv/bttv/ffz collision rule
          // applied to the global-tier pool.
          emoteCache.set(e.name, resolveEmoteProviderWinner(emoteCache.get(e.name), entry, EMOTE_TIER_ORDER.global))
          while (emoteCache.size > 2000) {
            emoteCache.delete(emoteCache.keys().next().value)
          }
          if (e.hash) registerHash(e.name, e.hash)
        }
      })

      // Add inventory emotes (definitely owned) → viewerPersonalEmotes ONLY.
      // Keeping these out of emoteCache (the global fallback) is what prevents
      // viewer's personal '67' from bleeding into other users' messages.
      // Render path passes viewerPersonalEmotes as senderEmotes for own outgoing,
      // and lookupEmote() composes both for picker/hover/UI use cases.
      const sourceOf = inventorySourceOf(stored.emote_inventory || [])
      ;(stored.emote_inventory || []).forEach((e) => {
        if (e.name && e.url) {
          const source = e.source || sourceOf(e)
          // server returns zero_width (snake_case from postgres column), older
          // payloads may carry zeroWidth — accept either; falsy default is fine.
          viewerPersonalEmotes.set(e.name, {
            url: e.url,
            source,
            state: 'owned',
            zeroWidth: !!(e.zero_width ?? e.zeroWidth),
            variants: Array.isArray(e.variants) ? e.variants : undefined,
            subscription: !!e.subscription,
            hash: e.hash || undefined,
            slot: e.slot,
            nsfw: !!e.nsfw,
            // BG-normalized epoch ms (emoteAddedAtMs) — inventory-time render gate
            addedAt: e.addedAt || 0,
            // server CW annotation — own msgs hide these at render when the
            // owner's own viewer_show_* toggles say so (picker unaffected)
            cwCats: Array.isArray(e.cw_cats) && e.cw_cats.length ? e.cw_cats : null,
            // kept on this device (emote-list-store.js): `real` is the picture's own name when the word is your private alias
            // (law v9 ships the real one), `device` says it is the device's, not the account's
            ...hsDeviceFields(e),
          })
        }
      })

      // Load per-channel emotes into separate caches (prevents cross-channel leaking)
      // The sets live in the background's IndexedDB. Pull them once per page
      // (cold start); after that the channel_emotes_update broadcast keeps
      // channelEmoteCaches current, so reruns of this function skip the fetch.
      let map = {}
      if (!_channelMapSeeded) {
        try {
          const resp = await browser.runtime.sendMessage({ type: 'get_channel_emotes_map' })
          if (resp?.map && typeof resp.map === 'object') {
            map = resp.map
            _channelMapSeeded = true
          }
        } catch {}
      }
      for (const [k, emotes] of Object.entries(map)) {
        if (!Array.isArray(emotes)) continue // skip 'loading' sentinels
        // Keys are "platform/channel" — split so the cache merges both platforms'
        // sets under the bare channel name (per-platform tagged, no overwrite).
        const slash = k.indexOf('/')
        const platform = slash >= 0 ? k.slice(0, slash) : 'twitch'
        const bare = slash >= 0 ? k.slice(slash + 1) : k
        _buildChannelEmoteCache(bare, emotes, platform)
      }
      // Native Twitch emotes — sub emotes carry e.owner (broadcaster login),
      // true Twitch globals do not. Globals → emoteCache (everyone can render them).
      // Subs → viewerPersonalEmotes: same gate as heatsync inventory — surfaced
      // for picker/autocomplete/own outgoing, kept out of the global render
      // fallback so they don't bleed into other senders' messages.
      ;(stored.native_twitch_emotes || []).forEach((e) => {
        if (!e.name || !e.url) return
        const isSub = !!e.owner
        if (isSub) {
          if (!viewerPersonalEmotes.has(e.name)) {
            viewerPersonalEmotes.set(e.name, {
              url: e.url,
              source: 'twitch',
              state: 'owned',
              scope: 'sub',
              subscription: true,
              owner: e.owner,
            })
            if (e.hash) registerHash(e.name, e.hash)
          }
          return
        }
        if (emoteCache.has(e.name)) return
        emoteCache.set(e.name, { url: e.url, source: 'twitch', state: 'global', scope: 'global' })
        while (emoteCache.size > 2000) {
          emoteCache.delete(emoteCache.keys().next().value)
        }
        if (e.hash) registerHash(e.name, e.hash)
      })

      // Restore in-flight optimistic preregister entries that the clear()
      // above wiped — server hasn't confirmed yet, so they're not in stored.
      // Without this, the IRC echo of an auto-add emote misses the lookup
      // and the message renders as plain text instead of the image.
      for (const [name, e] of _inflight) {
        if (!viewerPersonalEmotes.has(name)) viewerPersonalEmotes.set(name, e)
      }

      // Rebuild blockedEmoteNames from loaded hashes
      rebuildBlockedNames()
    } catch (e) {
      log('Error loading emotes:', e)
    }

    // Also scan DOM for third-party emotes (BTTV, FFZ, 7TV)
    scanDomForEmotes()

    // Picker DOM is now stale — schedule an idle prebuild so the very first
    // click after page load opens the picker instantly (no parse on click).
    markPickerDirty()
    prebuildPickerIdle()
    emoteWarmSchedule() // the pictures a first Tab lands on, at idle (emote-warm.js)
  } finally {
    _loadEmotesInFlight = false
    if (_loadEmotesRerun) {
      _loadEmotesRerun = false
      loadEmotes()
    }
  }
}

// Scan DOM for emotes rendered in chat — route to the current channel's cache, not global
function scanDomForEmotes() {
  const ch = getCurrentChannel()
  if (!ch) return

  // Ensure channel cache exists
  if (!channelEmoteCaches[ch]) channelEmoteCaches[ch] = new Map()
  evictChannelEmoteCaches(ch) // never the active channel: reading cache.size below would throw
  const cache = channelEmoteCaches[ch]

  // Cap per-channel to prevent unbounded growth. 2300 = the authoritative
  // path's 2000 ceiling + scan allowance; the old 5000 was a 25MB phantom
  // worst-case across 20 channels for a path that only ever adds
  // heatsync/unknown stragglers (twitch + 7tv/bttv/ffz excluded below).
  if (cache.size >= 2300) return

  // Single combined selector — one DOM scan instead of 7 separate querySelectorAll calls
  const combinedSelector =
    '.chat-line__message img[alt], [class*="chat-line"] img[alt], .seventv-emote, .bttv-emote, .ffz-emote, img.emote, img[data-a-target="emote-name"]'

  let found = 0
  for (const img of document.querySelectorAll(combinedSelector)) {
    if (cache.size >= 2300) break
    const name = img.alt || img.getAttribute('data-emote-name')
    const url = img.src
    if (name && url && !cache.has(name) && !emoteCache.has(name)) {
      const source = detectEmoteSource(url)
      // Twitch native emotes are entitlement-gated server-side and arrive
      // per-message via the IRC emotes= tag (twitchExtra). Skipping them
      // here prevents non-entitled senders' text from re-imagifying via
      // this fallback cache.
      if (source === 'twitch') continue
      // 7TV/BTTV/FFZ channel emotes are authoritatively fetched by the
      // background's fetchChannelOwnerEmotes. The DOM scan would otherwise
      // capture other browser extensions' renders of personal emotes (e.g.
      // 7TV browser ext rendering the viewer's own posted emote) and stamp
      // them into channelEmoteCaches as if they were channel-wide. That
      // leaks the viewer's set into every sender's message in this channel.
      if (source === '7tv' || source === 'bttv' || source === 'ffz') continue
      channelScanPut(cache, name, { url, source, state: getEmoteState(name, source), zeroWidth: false })
      found++
    }
  }

  if (found > 0) {
    log('Scanned', found, 'emotes from DOM ->', ch, ', total:', cache.size)
    // Channel cache grew → picker is stale; queue an idle rebuild so the
    // next open already reflects the new emotes.
    markPickerDirty()
    prebuildPickerIdle()
  }
}

// Periodically scan for new emotes
cleanup.persistInterval(cleanup.setIntervalIfVisible(scanDomForEmotes, 10000))

// Process text and replace emote codes with images.
// Supports 7TV zero-width (overlay) emotes that stack on base emotes.
// Resolution priority: this message's server-verified refs > senderEmotes (the sender's own set, the emote they picked) > channel > extraCache (native twitch IRC) > emoteCache (globals) — see _lookup below
// - extraCache: optional Map<name, emoteData> for per-message Twitch IRC tag emotes
// - senderEmotes: optional Map<name, emoteData> — sender's personal set frozen at first sight.
//   For viewer's own outgoing messages, caller passes viewerPersonalEmotes here.
//   For others' messages, caller passes their fetched 7TV/BTTV personal set (or empty Map if not yet known).
// FFZ/BTTV-style modifier helpers — bridged to lib/modifiers.js
// (HS_MOD_TOKENS, hsModClassify, hsModBuildStyleAttr, hsModInjectWrapperStyle,
// hsModComposeFilter, hsModHexToHue) are bundled by build.js.
// Static list — hoisted out of the per-word inline-suffix peel so it isn't
// reallocated for every non-resolved word on the message hot path. DERIVED from
// HS_MOD_TOKENS, never hand-listed: the hand-written version had drifted and was
// missing r!/p!/s!/ffzW and every animated ffz* token, so "KappaffzLeave" (space
// eaten by an upstream send pipeline) resolved to nothing. Longest-first so a
// long token wins over any shorter one that ends the same way.
const HS_INLINE_MOD_SUFFIXES = Object.keys(HS_MOD_TOKENS).sort((a, b) => b.length - a.length)
// Every modifier word starts with one of its tokens, and those are `x!` or
// `ffz…`: a word that is neither is never asked the longer question (this runs
// for every word of every line).
const _isModWord = (w) => (w.charCodeAt(1) === 33 || w.startsWith('ffz')) && hsModClassify(w).kind === 'modifier'

function _hsMcApplyMods(html, mods, hue) {
  if (!mods?.length && hue == null) return html
  // Stamp the ORDERED effect list on the wrapper so the hover tooltip can show
  // what was applied and in what sequence. Only the composed transform/filter
  // survives otherwise, which can't be read back into "wide, then cursed".
  // Tokens come from HS_MOD_CLASS_TO_TOKEN, so a synonym (ffzW vs w!) displays
  // as its canonical spelling — the EFFECT and its order are always exact.
  let modsAttr = ''
  try {
    const words = hsModWordsFromState(mods || [], hue)
    if (words.length) modsAttr = ` data-hs-mods="${escapeHtml(words.join(' '))}"`
  } catch {}
  const imgFilter = hsModComposeFilter(mods, hue)
  const hasImg = /<img(\s|>)/.test(html)
  // Emoji spans have no <img> — fold the filter into the wrapper span style
  // (transform + margins always go on the wrapper anyway).
  const wrapperStyle = hsModBuildStyleAttr(mods, null) + (!hasImg && imgFilter ? `filter:${imgFilter} !important;` : '')
  let out = html
  if (modsAttr) out = out.replace(/^(<span\b)/, `$1${modsAttr}`)
  if (wrapperStyle) out = hsModInjectWrapperStyle(out, wrapperStyle)
  if (imgFilter && hasImg) {
    out = out.replace(/<img(\s)/, `<img style="filter:${imgFilter} !important;"$1`)
  }
  // Animated effects (party/shake/rainbow/bounce/jam/spin/slide/arrive/leave)
  // ride on hs-fx-* classes (keyframes in the emote CSS) so they compose with
  // the static transform/filter above. Merge into the img's existing class.
  const animClasses = hsModComposeAnimClasses(mods)
  if (animClasses.length) {
    const cls = animClasses.join(' ')
    if (hasImg) {
      out = /<img\b[^>]*\sclass="/.test(out)
        ? out.replace(/(<img\b[^>]*\sclass=")/, `$1${cls} `)
        : out.replace(/<img\b/, `<img class="${cls}"`)
    } else {
      // No <img> means an emoji base: the glyph IS the wrapper span, so the
      // effect class has to land there instead. Without this the class was
      // simply never emitted for emoji — the static half of a modifier applied
      // (it rides the style attr, folded in above) and the animated half
      // silently did nothing, so `p!` on an emoji read as a frozen tint.
      out = /^<span\b[^>]*\sclass="/.test(out)
        ? out.replace(/^(<span\b[^>]*\sclass=")/, `$1${cls} `)
        : out.replace(/^<span\b/, `<span class="${cls}"`)
    }
  }
  // Stamp the scale factors so the load-time snap can reserve horizontal/vertical
  // space sized to the emote's REAL width (hsModBuildStyleAttr's static margins
  // assume a 28px base and under-reserve for natively-wide emotes like WideBirdge:
  // scaleX(2) makes an 88px emote 176px but only ~28px is reserved → it overflows
  // and overlaps its neighbours). Parsed from the transform we just built.
  const _scaleM = wrapperStyle.match(/transform:\s*scale\(\s*([-\d.]+)\s*,\s*([-\d.]+)\s*\)/)
  if (_scaleM && (Math.abs(+_scaleM[1]) > 1 || Math.abs(+_scaleM[2]) > 1)) {
    out = out.replace(/^(<span\b[^>]*?)(>)/, (m, p1, gt) =>
      / data-hs-mod-sx=/.test(p1) ? m : `${p1} data-hs-mod-sx="${_scaleM[1]}" data-hs-mod-sy="${_scaleM[2]}"${gt}`,
    )
  }
  // Stash wire words on the wrapper so left-clicking a nested emote can
  // round-trip modifiers ("w! h! c!#888") into the input on paste.
  const wireWords = hsModWordsFromState(mods, hue).join(' ')
  if (wireWords) {
    const safe = wireWords.replace(/"/g, '&quot;')
    out = out.replace(/^(<span\b[^>]*?)(>)/, (m, p1, gt) =>
      / data-hs-words=/.test(p1) ? m : `${p1} data-hs-words="${safe}"${gt}`,
    )
  }
  return out
}

const _hsEmoteBoxW = new Map() // chat url -> integer px (ceil of natural box width)

// The widths are only learned once an image has decoded, so after a refresh every emote in
// the first paint had none: each image loaded at width 0 and pushed the text after it
// sideways, row after row, as they trickled in. They are saved (newest 1500, 30 days) and
// read back before the first row renders, so a returning emote reserves its box from frame one.
// v2: the v1 widths were learned at a full 32px for every emote, a small one now draws at its own size
const HS_BOXW_KEY = 'hs_emote_boxw_v2'
const HS_BOXW_SAVE_MAX = 1500
const HS_BOXW_TTL = 30 * 24 * 60 * 60 * 1000
let _hsBoxWSaveTimer = null
function scheduleEmoteBoxWSave() {
  if (_hsBoxWSaveTimer) return
  _hsBoxWSaveTimer = cleanup.setPageTimeout(() => {
    _hsBoxWSaveTimer = null
    try {
      browser.storage.local
        .set({
          [HS_BOXW_KEY]: {
            at: Date.now(),
            items: [..._hsEmoteBoxW].slice(-HS_BOXW_SAVE_MAX),
            nat: [..._hsEmoteNat].slice(-HS_BOXW_SAVE_MAX),
          },
        })
        .catch(() => {})
    } catch (_) {}
  }, 5000)
}
async function hydrateEmoteBoxWidths() {
  try {
    const blob = (await browser.storage.local.get(HS_BOXW_KEY))?.[HS_BOXW_KEY]
    if (!blob || Date.now() - (blob.at || 0) > HS_BOXW_TTL) return
    for (const [url, w] of blob.items || []) {
      if (typeof url === 'string' && Number.isInteger(w) && w > 0 && w < 600 && !_hsEmoteBoxW.has(url))
        _hsEmoteBoxW.set(url, w)
    }
    for (const [url, n] of /** @type {any} */ (blob).nat || []) {
      if (typeof url === 'string' && n > 0 && n < 1 && !_hsEmoteNat.has(url)) _hsEmoteNat.set(url, n)
    }
  } catch (_) {}
}

// A row's text html is kept from its first render, so an old line keeps the emotes it was
// sent with. An emote that had never loaded at that moment (its first sighting) has no box
// width in that html: the row redrawn from it later (a closed card, older rows loaded, a
// cold tab) was laid out with the emote at width 0, then re-wrapped a beat later when the
// picture landed, and a reader scrolled up watched their place slide down by a line for
// every such row above it (real twitch: 184px). The widths learned since
// go on here, by the same rule a fresh render follows: a plain wrapper only (a stack sizes
// itself from its members, a modifier and a kick crop carry their own box).
function hsReserveEmoteBoxes(root) {
  // a big emote-only line (emote-big.js) is reserved by its imgs' own width/height, never by a normal-size width
  if (!_hsEmoteBoxW.size || root.classList?.contains('hs-emote-big')) return
  for (const w of root.querySelectorAll('.hs-mc-emote-wrapper[data-emote-url]')) {
    if (w.style.width || w.dataset.hsModSx) continue
    if (w.classList.contains('hs-kick-crop') || w.classList.contains('hs-mc-emote-cw')) continue
    if (w.closest('.hs-mc-emote-stack')) continue
    const px = _hsEmoteBoxW.get(w.dataset.emoteUrl)
    if (px) w.style.width = `${px}px`
  }
}

// Kick serves every emote on a square canvas, so a wide one (…KEKWIDE) arrives
// as a strip of art in the middle of transparent padding and drew at a third of
// the size of any other wide emote. Measure where the art actually is (one
// fetch per emote id, files.kick.com allows CORS) and, for clearly wide art,
// crop the wrapper to it. Tall or squarish art stays as Kick drew it.
const _kickCrop = new Map() // emote id -> { w, h, x, y, sw, sh } | null (no crop)
const _kickCropPending = new Set()
const KICK_CROP_MIN_ASPECT = 1.5

async function _measureKickEmote(id) {
  const res = await fetch(`https://files.kick.com/emotes/${id}/fullsize`)
  if (!res.ok) return null
  const bmp = await createImageBitmap(await res.blob())
  const sw = bmp.width
  const sh = bmp.height
  const cv = new OffscreenCanvas(sw, sh)
  const cx = cv.getContext('2d', { willReadFrequently: true })
  cx.drawImage(bmp, 0, 0)
  bmp.close?.()
  const d = cx.getImageData(0, 0, sw, sh).data
  let x0 = sw
  let x1 = -1
  let y0 = sh
  let y1 = -1
  for (let y = 0; y < sh; y++) {
    for (let x = 0; x < sw; x++) {
      if (d[(y * sw + x) * 4 + 3] > 16) {
        if (x < x0) x0 = x
        if (x > x1) x1 = x
        if (y < y0) y0 = y
        if (y > y1) y1 = y
      }
    }
  }
  if (x1 < 0) return null
  const w = x1 - x0 + 1
  const h = y1 - y0 + 1
  if (w / h < KICK_CROP_MIN_ASPECT) return null
  return { w, h, x: x0, y: y0, sw, sh }
}

function _kickCropStyle(c) {
  return `--kc-ar:${(c.w / c.h).toFixed(4)};--kc-x:${(c.x / c.w).toFixed(4)};--kc-y:${(c.y / c.h).toFixed(4)};--kc-sh:${(c.sh / c.h).toFixed(4)}`
}

// Measure once per id, then restyle every wrapper of it already on screen;
// later renders read the cache and come out cropped from the start.
function _kickCropRequest(id) {
  if (_kickCrop.has(id) || _kickCropPending.has(id)) return
  _kickCropPending.add(id)
  _measureKickEmote(id)
    .catch(() => null)
    .then((c) => {
      _kickCropPending.delete(id)
      _kickCrop.set(id, c)
      if (_kickCrop.size > 1500) _kickCrop.delete(_kickCrop.keys().next().value)
      if (!c) return
      for (const w of document.querySelectorAll(`.hs-mc-emote-wrapper[data-kick-id="${id}"]`)) {
        w.classList.add('hs-kick-crop')
        w.setAttribute('style', _kickCropStyle(c))
      }
    })
}
const _hsSnapQueue = new Set()
let _hsSnapScheduled = false
const HS_SNAP_QUEUE_CAP = 200
function hsAttachInputEmoteSnap(img) {
  if (!img) return
  img.addEventListener('load', () => hsSnapEmoteBox(img))
  // A cached image fires no load event — that path stayed blurry without this.
  if (img.complete && img.naturalWidth) hsSnapEmoteBox(img)
}

function hsSnapEmoteBox(img) {
  // Input-composer chips are bare IMGs (no wrapper/stack) that sit inline with typed text, so they
  // contribute the same fractional advance that smeared post-emote text in chat rows.
  if (!img?.classList) return
  if (!img.classList.contains('hs-mc-emote') && !img.classList.contains('hs-input-emote')) return
  // A hidden tab has no layout to fix — enqueuing here would leak every emote
  // img appended for the whole backgrounded stream (rAF never fires while
  // hidden, so _hsSnapScheduled latches true), then drain in ONE frame of N
  // offsetWidth reads on refocus ("came back to the tab and it froze"). The
  // visibilitychange handler below re-snaps whatever's mounted on return.
  if (document.hidden) return
  _hsSnapQueue.add(img)
  // Belt-and-suspenders cap: some backgrounding paths (OS tab discard, devtools
  // throttling) don't flip document.hidden. Drop the oldest rather than grow
  // unbounded — a dropped img self-heals on its next sighting (re-render, or
  // the visibilitychange re-snap).
  if (_hsSnapQueue.size > HS_SNAP_QUEUE_CAP) {
    const oldest = _hsSnapQueue.values().next().value
    _hsSnapQueue.delete(oldest)
  }
  if (_hsSnapScheduled) return
  _hsSnapScheduled = true
  cleanup.raf(() => {
    _hsSnapScheduled = false
    const items = []
    for (const im of _hsSnapQueue) {
      // Round the OUTERMOST emote box — the overlay stack when present, else
      // the bare wrapper. That box contributes the inline advance the
      // following text starts after.
      // Bare input chip: the IMG itself is the outermost box.
      const box =
        im.closest('.hs-mc-emote-stack') ||
        im.closest('.hs-mc-emote-wrapper') ||
        (im.classList.contains('hs-input-emote') ? im : null)
      const off = im.closest('.hs-emote-big, .hs-card-log-body, .hs-mc-gigantified .hs-mc-emote-wrapper:last-of-type')
      if (box?.isConnected && !off) items.push({ box, im })
    }
    _hsSnapQueue.clear()
    // Read every width first, then write — one layout pass per frame. Use
    // offsetWidth, NOT getBoundingClientRect: a wide/tall modifier (w!/ffzW/h!)
    // applies a CSS transform:scale to the box, and getBoundingClientRect INCLUDES
    // that scale. Pinning the scaled value as style.width would re-scale it every
    // render (2x → 4x → runs off-screen — the reported "WideBirdge ffzW even more
    // off-screen after refresh"). offsetWidth is the untransformed layout width,
    // which is also what the following text actually flows after (transforms don't
    // move siblings), so it's the correct measure for the box-reservation too.
    // a small emote draws at its own size (emote-own-size.js): learnt and set on its wrapper before the widths are read
    for (const { im } of items) if (hsNatLearn(im)) scheduleEmoteBoxWSave()
    for (const it of items) {
      it.w = hsEmoteBoxWidth(it.box, it.im)
      // The img's own wrapper — inside a stack it's a grid item under
      // place-items:center (shrink-to-fit), so its width IS the emote's solo
      // width. Read it here for the stack-member caching below.
      const mw = it.im.closest('.hs-mc-emote-wrapper')
      if (mw) {
        it.selfWrap = mw
        it.selfW = mw.offsetWidth
      }
      // A modifier scale (w!/ffzW/h!) must reserve space sized to the emote's
      // REAL untransformed width — capture its own wrapper's box now, apply below.
      if (mw?.dataset.hsModSx) {
        it.modWrap = mw
        it.modW = mw.offsetWidth
        it.modH = mw.offsetHeight
      }
    }
    let fitBox = null
    for (const it of items) {
      // Skip a mid-flight / fallback-swapping image: measuring + caching its box
      // now would pin a width from a transitional (or not-yet-decoded) asset under
      // the stable emote-url key, and a later render would apply that wrong width.
      if (!it.w || !it.im.complete || !it.im.naturalWidth) continue
      const px = `${it.w}px`
      if (it.box.style.width !== px) it.box.style.width = px
      // a modified chip's room is its painted box, known now that its picture has a size
      if (it.im.dataset.hsMods && it.im.classList.contains('hs-input-emote')) fitBox = it.im.closest('#hs-mc-input')
      // Accurate modifier space reservation: the static margins in
      // hsModBuildStyleAttr assume a 28px base, so a natively-wide emote scaled
      // by w!/ffzW overflows + overlaps. Now that the emote is loaded we know its
      // real width — reserve exactly (width * (scale-1) / 2) on each side so a run
      // of wide/tall-modified emotes tiles cleanly instead of stacking on top of
      // each other. Overrides the fallback margins (setProperty important).
      if (it.modWrap) {
        const sx = Math.abs(parseFloat(it.modWrap.dataset.hsModSx) || 1)
        const sy = Math.abs(parseFloat(it.modWrap.dataset.hsModSy) || 1)
        if (sx > 1 && it.modW) {
          const m = `${Math.round((it.modW * (sx - 1)) / 2)}px`
          it.modWrap.style.setProperty('margin-left', m, 'important')
          it.modWrap.style.setProperty('margin-right', m, 'important')
        }
        if (sy > 1 && it.modH) {
          const m = `${Math.round((it.modH * (sy - 1)) / 2)}px`
          it.modWrap.style.setProperty('margin-top', m, 'important')
          it.modWrap.style.setProperty('margin-bottom', m, 'important')
        }
      }
      // Stack members (base AND overlay): the OUTER stack box width is the
      // widest child, never cacheable under any single url. But each member's
      // own wrapper (grid item, shrink-to-fit) IS that emote's solo width —
      // cache it, so renderEmoteStack can reserve the stack's inline advance
      // on the NEXT sighting before any decode (the emoji+overlay decode
      // re-wrap was the reported chat jank). Skip mod-scaled wrappers: their
      // margins distort the box.
      if (it.box.classList.contains('hs-mc-emote-stack') || it.im.classList.contains('hs-mc-overlay-emote')) {
        if (it.selfWrap && !it.selfWrap.dataset.hsModSx && it.selfW) {
          const surl = it.selfWrap.dataset?.emoteUrl || it.im.getAttribute('src')
          if (surl && !_hsEmoteBoxW.has(surl)) {
            _hsEmoteBoxW.set(surl, it.selfW)
            scheduleEmoteBoxWSave()
            if (_hsEmoteBoxW.size > 2000) _hsEmoteBoxW.delete(_hsEmoteBoxW.keys().next().value)
          }
        }
        continue
      }
      const url = it.im.closest('.hs-mc-emote-wrapper')?.dataset?.emoteUrl || it.im.getAttribute('src')
      if (url) {
        if (_hsEmoteBoxW.get(url) !== it.w) scheduleEmoteBoxWSave()
        _hsEmoteBoxW.set(url, it.w)
        // FIFO cap — a long multi-channel session measures thousands of unique
        // emote URLs; without eviction this Map grows unbounded for the tab's life.
        if (_hsEmoteBoxW.size > 2000) _hsEmoteBoxW.delete(_hsEmoteBoxW.keys().next().value)
      }
    }
    if (fitBox) hsFitComposerChips(fitBox)
  })
}
// hsSnapEmoteBox skips enqueuing entirely while hidden (no layout to fix), so
// nothing accumulates during a backgrounded stream — but that also means any
// emote img appended while hidden never gets snapped. Re-arm on hide (a
// scheduled-but-never-fired rAF would otherwise latch _hsSnapScheduled true
// forever, silently no-oping every enqueue attempt after return — see the
// project invariant that document.hidden freezes render) and re-snap every
// emote currently mounted once the tab is visible again.
// Guarded: this file is also `import`ed directly by unit tests running under
// bun (no DOM, no window) that stub only the specific cleanup methods each
// test exercises — skip registration there rather than requiring every such
// test to also stub addEventListener.
if (typeof document !== 'undefined' && typeof cleanup?.addEventListener === 'function') {
  cleanup.addEventListener(document, 'visibilitychange', () => {
    if (document.hidden) {
      _hsSnapQueue.clear()
      _hsSnapScheduled = false
      return
    }
    for (const im of document.querySelectorAll('img.hs-mc-emote, img.hs-input-emote')) {
      if (im.isConnected) hsSnapEmoteBox(im)
    }
  })
}

// @param {boolean} skipMentions  Skip this function's own plain @mention→<a>
//   wrap (still emits the word as plain escaped text). Pass true when the
//   caller runs highlightMentionsInHtml (main-messages.js) on the result afterward —
//   that is the single source of truth for mention anchors (uid resolution,
//   HeatSync-paint/7TV precedence, letter-split). Without this flag, a chat
//   message containing "@name" gets wrapped HERE first (plain <a>, no uid)
//   and then AGAIN by highlightMentionsInHtml around the same text, producing
//   a nested <a>…<a>…</a></a>. Nested anchors are invalid HTML5 — browsers
//   auto-close the outer one the instant the inner <a> opens, leaving a
//   permanently EMPTY sibling anchor (no uid, no paint class, no text) right
//   next to the real one — verified live via Chrome DOM inspection. That
//   empty husk is exactly the "painted username renders blank" bug: it
//   carries a normal-looking inline color style (set by this function) but
//   zero content, because the real text/uid/paint ended up on its orphaned
//   sibling instead. Callers
//   that do NOT run highlightMentionsInHtml afterward (whispers.js,
//   twitch-api.js prediction/outcome titles, main.js's compact/system-line
//   render) must keep skipMentions=false — this function's own wrap is the
//   only mention coloring those surfaces get.

// Own-inventory emotes (never stubbed by the server), search results, favourites and refs carry cwCats. The
// viewer's viewer_show_* toggles decide (lib/emote-cw.js: only `true` opts in): the first category not opted in to
// wins and the emote paints the same dashed-cyan placeholder as a cross-user cw stub.
const hsCwSetting = (key) => typeof getSetting === 'function' && getSetting(key)
function hsOwnCwHiddenCat(emote) {
  return cwHiddenCat(emote?.cwCats, hsCwSetting)
}

// Channel 7TV sets are fetched directly from 7tv.io (_buildChannelEmoteCache),
// bypassing the heatsync server's content filter entirely — unlike the
// server-served global/inventory pools, a channel-set sexual emote's `nsfw`
// flag is unfiltered and has to be checked against the viewer's OWN setting
// at render time. Server-filtered pools never reach here with nsfw:true while
// the setting is off (the server already swapped those for a cw stub), so
// this is a no-op for them — safe to apply unconditionally.
function hsChannelNsfwHidden(emote) {
  return !!emote?.nsfw && cwHiddenCat(['sexual'], hsCwSetting) !== ''
}

// A flagged emote the viewer's own filters hide (underage / unverified / the
// category toggled off). Decision surfaces — picker cell, composer chip,
// tab-complete — must not draw its image either: a border "tell" around a
// visible image still puts the image on screen. One answer for all of them.
function hsEmoteHiddenForViewer(emote) {
  return hsOwnCwHiddenCat(emote) || (hsChannelNsfwHidden(emote) ? 'sexual' : '')
}

// "Why does this name not draw in THIS tab?" — console: __hsWhy('gg'). Reads
// the same stores and gates processEmotes does and says which layer holds the
// name and which gate (block, filter, setting) would stop it. Read-only.
function whyEmote(name) {
  const raw = String(name || '').trim()
  const brief = (e) =>
    e ? { source: e.source, state: e.state, hash: e.hash || null, nsfw: !!e.nsfw, plat: e._plat || null } : null
  const here = typeof getCurrentChannel === 'function' ? getCurrentChannel() : null
  const channels = {}
  for (const k of Object.keys(channelEmoteCaches)) {
    const hit = channelEmoteCaches[k]?.get(raw)
    channels[k] = { size: channelEmoteCaches[k]?.size || 0, entry: brief(hit) }
  }
  const resolved = (here && channelEmoteCaches[here]?.get(raw)) || emoteCache.get(raw) || viewerPersonalEmotes.get(raw)
  const gates = {
    blockedByName: blockedEmoteNames.has(raw),
    blockedByHash: !!(resolved?.hash && blockedEmoteHashes.has(String(resolved.hash))),
    hiddenByOwnFilter: resolved ? hsOwnCwHiddenCat(resolved) || null : null,
    hiddenByChannelNsfw: resolved ? hsChannelNsfwHidden(resolved) : false,
    inventoryRenderOff: typeof getSetting === 'function' && getSetting('renderInventoryEmotes') === false,
    staleGhost: !!window._hsStaleEmotes?.get((here || '').toLowerCase())?.has(raw),
  }
  const stopped = Object.entries(gates).find(([k, v]) => v && k !== 'inventoryRenderOff')
  const verdict = !resolved
    ? `"${raw}" is in no emote store for this tab (channel ${here || '?'} has ${channels[here]?.size || 0} emotes)`
    : stopped
      ? `found, but held back by ${stopped[0]}`
      : 'found and would draw'
  return {
    name: raw,
    channel: here,
    verdict,
    channels,
    global: brief(emoteCache.get(raw)),
    viewerPersonal: brief(viewerPersonalEmotes.get(raw)),
    inInventory: inventoryEmotes.has(raw),
    gates,
  }
}
// The bundle runs in the extension's isolated world, so a page console cannot
// call it directly. early-inject-main.js defines the console-side __hsWhy: it
// fires this event and reads the answer back off <html> — synchronous both ways.
if (typeof document !== 'undefined' && document?.addEventListener) {
  document.addEventListener('hs-why-ask', (e) => {
    try {
      document.documentElement.setAttribute('data-hs-why', JSON.stringify(whyEmote(e.detail)))
    } catch (_) {}
  })
}

// cw stub markup for every render branch that can hit a filter-hidden emote (generic + kick [emote:id:name] +
// the picker): cwStubHtml in lib/emote-cw.js, shared with twitch's and kick's own chat. boxW is a previously-observed
// rendered box width for this emote URL (_hsEmoteBoxW), so a filter-pref toggle shifts nothing.

// `line` (optional) is how a big emote-only line (emote-big.js) is read and drawn: `read` is filled with one
// kind per word drawn (shared/emote-only.ts), `big` draws every picture at the next rung up, `yt` holds the
// escaped names of the youtube pictures a later pass draws over this text.
function processEmotes(
  text,
  channel,
  extraCache,
  senderEmotes,
  msgTime,
  skipMentions = false,
  msgRefs = null,
  platform = undefined,
  line = null,
) {
  if (
    emoteCache.size === 0 &&
    !channelEmoteCaches[channel] &&
    !extraCache?.size &&
    !senderEmotes?.size &&
    !msgRefs?.size &&
    !/[/@]/.test(text) // no '/', no link; no '@', no mention: both still draw with no emote list loaded
  )
    return text
  // Removed-emote render fallback applies ONLY to the viewer's own messages
  // (main.js passes viewerPersonalEmotes by reference for isOwn). Keeps removed
  // heatsync emotes drawing in the viewer's history without leaking into others.
  // Gated additionally by msgTime: fallback applies only to messages that
  // pre-date the removal — newly-sent posts after remove stay raw.
  // Inventory renders are opt-out: off, every inventory-resolved name stays
  // plain text (yours and every other sender's). Channel/global/native pools
  // are untouched — those render for everyone on the platform anyway, so
  // silencing them here would just desync this client from what was sent.
  const _invRender = getSetting('renderInventoryEmotes') !== false
  const _rf = _invRender && senderEmotes === viewerPersonalEmotes ? removedEmoteFallback : null
  const _rfGate = (entry) => {
    if (!entry) return null
    if (typeof msgTime !== 'number' || !entry.removedAt) return entry // unknown time → preserve old behavior
    return msgTime < entry.removedAt ? entry : null
  }
  // Inventory-time gate for per-sender sets (and own inventory): a heatsync
  // emote renders only in messages sent while the sender actually owned it —
  // addedAt ≤ msgTime < removedAt. History is frozen at send-time truth: a
  // fresh collect doesn't retro-imagify older messages, and an uncollect
  // doesn't retro-textify rows that were legitimately rendered (tombstoned
  // entries keep their interval, see dropEmoteFromAllSenders). Entries with
  // no stamps (7TV/BTTV personal sets, pre-stamp caches) and messages with
  // no timestamp render ungated. The skew pad absorbs server-vs-platform
  // clock drift on the collect→send fast path.
  const _personalOn = getSetting('personalEmotes') !== false
  const _sGate = (entry) => {
    // the 7tv personal-emotes switch: off, a sender's 7tv personal set is plain text
    if (entry?.personal && entry.source === '7tv' && !_personalOn) return null
    if (!entry || typeof msgTime !== 'number') return entry || null
    if (
      entry.addedAt &&
      msgTime < entry.addedAt - (senderEmotes === viewerPersonalEmotes ? EMOTE_OWN_SKEW_MS : EMOTE_ADDED_SKEW_MS)
    )
      return null
    if (entry.removedAt && msgTime >= entry.removedAt) return null
    // A historical pairing's upper bound (untilAt, see the BG batch loop): past
    // it the word means nothing again. Same skew pad as addedAt, server clock.
    if (entry.untilAt && msgTime >= entry.untilAt + EMOTE_ADDED_SKEW_MS) return null
    return entry
  }
  // Which emote is this word: the law's READ order (emote-law-read.js), over the row's own room. A
  // hit marks `inv` when it draws because of an inventory (the sender's, or a server name-match):
  // the tooltip attributes those to the inventory instead of the emote's original provider.
  // Past ownership and the removed-emote fallback come after: the law has no clock to ask.
  const _lawCtx = lawReadCtx({
    room: (channel && channelRoomNames(channelEmoteCaches[channel], platform)) || null,
    platform,
    globals: emoteCache,
    tags: extraCache,
    refs: msgRefs,
    sender: _invRender ? senderEmotes : null,
    gate: _sGate,
    unesc: unescapeHtml,
  })
  // every copy a row draws (a pick, a saved or past copy) says where its picture sits (lawScopedHit)
  const _lookup = (name) => lawScopedHit(_lookupWord(name), [_lawCtx.room?.names], emoteCache)
  const _lookupWord = (name) => {
    const hit = lawReadWord(name, _lawCtx, unescapeHtml)
    if (hit) return hit
    // `name` is an HTML-escaped token; the removed/past-ownership stores are keyed by RAW names
    const raw = name.indexOf('&') === -1 ? name : unescapeHtml(name)
    // a pick taken down since the line was sent is text: no past copy of it, no look-alike
    if (_lawCtx.refs[raw]?.gone) return null
    const e = _rfGate(_rf?.get(raw)) || (_rf ? pastOwnershipAt(raw, msgTime) : null)
    return e ? { e, inv: true } : null
  }

  // Kick emote splits gated by indexOf — Kick text is <5% of overall msg volume;
  // skipping 3 replaces on Twitch/YT messages saves allocations per message.
  // Unicode emoji split always applies: separate emoji from adjacent non-emoji.
  // Multi-codepoint sequences (skin tone, ZWJ, VS16) stay intact.
  let pre = text
  // Kick wraps native emotes as [emote:ID:name]; the per-word match below is
  // gated on this flag so Twitch/YT traffic (~95% of volume, zero [emote:
  // tokens) skips the regex on every word. The space-inserting replaces only
  // add/remove whitespace around an existing [emote: literal, never the literal
  // itself, so the flag stays valid for the tokenized `pre`.
  const hasKickEmote = pre.indexOf('[emote:') !== -1
  if (hasKickEmote) {
    pre = pre
      .replace(/\]\[emote:/g, '] [emote:')
      .replace(/([^\s[])\[emote:/g, '$1 [emote:')
      .replace(/\]([^\s\]])/g, '] $1')
  }
  // ASCII fast-path: skip the two Unicode-property emoji-split regexes when
  // the message has no high-byte characters. Pure-ASCII messages are the
  // overwhelming majority of Twitch/Kick traffic; the /gu lookbehind regex
  // is the single most expensive per-message operation otherwise.
  let words
  let asciiOnly = true
  for (let i = 0; i < pre.length; i++) {
    if (pre.charCodeAt(i) > 127) {
      asciiOnly = false
      break
    }
  }
  if (asciiOnly) {
    words = pre.split(/(\s+)/)
  } else {
    // a word that is an emoji + one 0 stays whole: it is the overlay marker, not an emoji with a 0 touching it
    words = pre.includes('0')
      ? pre
          .split(/(\s+)/)
          .map((w) => (isRawEmojiOverlayWord(w) ? w : splitEmojiEdges(w)))
          .join('')
          .split(/(\s+)/)
      : splitEmojiEdges(pre).split(/(\s+)/)
  }
  const result = []
  const _read = line?.read
  const _big = !!line?.big
  // the platform's own tokens on this line (youtube emoji): never re-read as a word
  const _yt = line?.yt
  // pendingStack tracks an items list. Each item (base OR overlay) has its
  // OWN mods/hue. Modifier tokens attach to the LAST item — so
  // "Kappa RainTime w!" makes RainTime wide, not Kappa.
  let pendingStack = null // { items: [{ kind, raw, mods, hue }] }
  let pendingWhitespace = ''
  let pendingMods = []
  let pendingHue = null

  const _lastItem = () => (pendingStack?.items.length ? pendingStack.items[pendingStack.items.length - 1] : null)

  const _flushStackToResult = () => {
    if (!pendingStack?.items.length) {
      pendingStack = null
      return
    }
    const items = pendingStack.items
    const baseHtml = _hsMcApplyMods(items[0].raw, items[0].mods, items[0].hue)
    const overlays = items.slice(1).map((it) => _hsMcApplyMods(it.raw, it.mods, it.hue))
    result.push(renderEmoteStack({ base: baseHtml, overlays }))
    pendingStack = null
  }

  // An emoji drawn from either spelling (":name:0" or the glyph + 0) goes one of two ways:
  // on top of the stack open right before it, or as a fresh base of its own.
  const _pushEmojiOverlay = (raw) => {
    const itemMods = pendingMods.slice()
    const itemHue = pendingHue
    pendingMods = []
    pendingHue = null
    // marked so a copy of the row writes the 0 back (data-hs-overlay)
    const marked = raw.replace('<span class="hs-mc-emoji"', '<span class="hs-mc-emoji" data-hs-overlay="1"')
    pendingStack.items.push({ kind: 'overlay', raw: marked, mods: itemMods, hue: itemHue })
    pendingWhitespace = ''
  }
  const _startEmojiBase = (raw) => {
    _flushStackToResult()
    if (pendingWhitespace) {
      result.push(pendingWhitespace)
      pendingWhitespace = ''
    }
    const startMods = pendingMods.slice()
    const startHue = pendingHue
    pendingMods = []
    pendingHue = null
    pendingStack = { items: [{ kind: 'base', raw, mods: startMods, hue: startHue }] }
  }

  for (let _wIdx = 0; _wIdx < words.length; _wIdx++) {
    const word = words[_wIdx]
    // Whitespace - accumulate, don't flush yet (overlays are space-separated)
    if (WS_RE.test(word)) {
      pendingWhitespace += word
      continue
    }

    // ── Modifier binding ────────────────────────────────────────────────
    // BTTV and FFZ disagree, verified against both providers' own APIs/docs:
    //   BTTV (c! w! h! v! z! l! r! p! s!) modifies the FOLLOWING emote
    //   FFZ  (ffzX ffzW ffzY ffzCursed …) modifies the PRECEDING emote
    //   7TV  zero-width overlays also attach to the PRECEDING emote
    // So each token binds in ITS OWN provider's canonical direction FIRST. The
    // opposite direction is only a fallback for when the canonical side has no
    // emote — that ordering matters: if the fallback could win, then
    // "Kappa c! Keepo" would modify Kappa for us and Keepo for every BTTV
    // user, and multi-emote runs are exactly where interop breaks visibly.
    // A token with an emote on NEITHER side stays literal text (never
    // swallowed — that regression is why the orphan guard exists below).
    // Which emote: hsModSide (lib/modifiers.js), the rule every app runs from
    // emote-mods.vectors.json. A chain (`w!h!ffzX`, a heatsync-ism no provider
    // parses) goes the way of the word it is led by.
    // Is there an emote ahead before any plain word? Skips intervening
    // modifiers, chains included, so "c! ffzX Kappa" lands both on Kappa.
    const _emoteComesNext = (from) => {
      for (let j = from; j < words.length; j++) {
        const w = words[j]
        if (WS_RE.test(w)) continue
        if (_isModWord(w)) continue
        if (hasKickEmote && /^\[emote:\d+:[^\]]+\]$/.test(w)) return true
        return !!_lookup(w)?.e
      }
      return false
    }

    // A modifier with an emote on NEITHER side is ORPHANED: it must render as
    // literal text (or as the emote of that name), NOT be silently swallowed.
    // Swallowing it dropped the reported "WideBirdge ffzW ..." to a plain
    // "WideBirdge" repeated when the base failed to resolve from a cold cache,
    // every ffzW eaten. So the word is only consumed when it has an emote to
    // change; otherwise it falls through to the text path below.
    const _cls = _isModWord(word) ? hsModClassify(word) : null
    const _side = _cls && hsModSide(word, !!_lastItem(), () => _emoteComesNext(_wIdx + 1))
    if (_side === 'next') {
      // ride pendingMods onto the emote that follows
      for (const m of _cls.mods) pendingMods.push(m)
      if (_cls.hue != null) pendingHue = _cls.hue
      pendingWhitespace = ''
      _read?.push('mod')
      continue
    }
    if (_side === 'last') {
      _read?.push('mod')
      const target = _lastItem()
      for (const m of _cls.mods) target.mods.push(m)
      if (_cls.hue != null) target.hue = _cls.hue
      pendingWhitespace = ''
      continue
    }

    // Kick emote format: [emote:ID:NAME] -> render as image from Kick CDN.
    // When the name matches a known 7TV/BTTV/FFZ/heatsync entry, prefer that
    // entry's URL (animated/full-quality), carry its hash (for block/add),
    // and honor zero-width so overlay stacking matches Twitch parity.
    const kickEmoteMatch = hasKickEmote ? word.match(/^\[emote:(\d+):([^\]]+)\]$/) : null
    if (kickEmoteMatch) {
      const [, emoteId, emoteName] = kickEmoteMatch
      const kickUrl = `https://files.kick.com/emotes/${emoteId}/fullsize`
      // _lookup applies the inventory-time gate here too (sender path was
      // previously ungated on kick tokens — an oversight vs the twitch path).
      // The token is exact (rule 1): only the SAME kick emote's richer copy (its hash is
      // the kick id, or its url is that id's file) may stand in for it; a same-name
      // 7tv/bttv/ffz emote is a different picture and never replaces it.
      const _kickHit = _lookup(emoteName)
      const _kickHitE = _kickHit?.e
      const _isThisKick =
        !!_kickHitE &&
        (String(_kickHitE.hash) === String(emoteId) ||
          (typeof _kickHitE.url === 'string' && _kickHitE.url.includes(`/emotes/${emoteId}/`)))
      const cached = _isThisKick ? _kickHitE : null
      const cachedInv = _isThisKick && !!_kickHit?.inv
      const useCachedUrl = !!(cached?.url && !/^https?:\/\/files\.kick\.com\//i.test(cached.url))
      const finalUrl = useCachedUrl ? cached.url : kickUrl
      const provider = cached?.source || 'kick'
      const isOverlay = !!cached?.zeroWidth || (cached && zeroWidthFromAnyCache(emoteName))
      // emoteName is extracted from escaped text — check raw form against the
      // raw-keyed blocked/inventory stores and escape from raw (no double).
      // Guard: escapeHtml is identity for names without specials, so skip the
      // unescape when there's nothing to undo (runs once per Kick emote token).
      const rawEmoteName = emoteName.indexOf('&') === -1 ? emoteName : unescapeHtml(emoteName)
      // hash check catches the same asset re-listed under a different alias —
      // the kick numeric id IS the stored hash (background.js hash: String(e.id)).
      const isBlocked =
        blockedEmoteHashes.has(String(emoteId)) || emoteIsBlocked(rawEmoteName, { hash: cached?.hash, url: finalUrl })
      let state = isBlocked ? 'blocked' : cached?.state || 'channel'
      if (state === 'unadded' && (inventoryEmotes.has(emoteName) || inventoryEmotes.has(rawEmoteName))) state = 'owned'
      const safeName = escapeHtml(rawEmoteName)
      const chatUrl = getChatResUrl(finalUrl, cached?.variants, _big)
      const safeUrlAttr = escapeHtml(chatUrl)
      const kickMotion = emoteMotion(cached, finalUrl)
      const safeSrc = escapeHtml(staticEmoteSrc(chatUrl, kickMotion === true))
      const animAttr = hsMotionAttr(kickMotion)
      const safeProvider = escapeHtml(provider)
      const safeHash = cached?.hash ? escapeHtml(cached.hash) : ''
      const ownerAttr = cached?.ownerDisplay ? ` data-owner="${escapeHtml(cached.ownerDisplay)}"` : ''
      const _ks = cached?.scope || lawScopeOf({ url: kickUrl, source: 'kick' }, [_lawCtx.room?.names], emoteCache)
      const scopeAttr = _ks ? ` data-scope="${escapeHtml(_ks)}"` : ''
      const nsfwClass = cached?.nsfw ? ' hs-state-nsfw' : ''
      // a big line's box: twice the width learned for this picture at the normal rung, if it was ever seen there
      const _boxW = _big
        ? hsBigBoxW(_hsEmoteBoxW.get(getChatResUrl(finalUrl, cached?.variants)))
        : _hsEmoteBoxW.get(chatUrl)
      // a kick-CDN emote with wide art crops to it (see _kickCrop); a 7TV copy has its own aspect
      const _crop = useCachedUrl ? null : _kickCrop.get(emoteId)
      if (!useCachedUrl && _crop === undefined) _kickCropRequest(emoteId)
      const wAttr = hsNatStyle(
        _crop ? ` style="${_kickCropStyle(_crop)}"` : _boxW ? ` style="width:${_boxW}px"` : '',
        chatUrl,
      )
      const cropClass = _crop ? ' hs-kick-crop' : ''
      const _os = useCachedUrl ? _hsEmoteOversize(cached) : 0
      const osAttr = _os ? ` style="--hs-os:${_os}"` : ''
      // Only inventory-attributed when the inventory URL actually renders.
      const invAttr = cachedInv && useCachedUrl ? ' data-inv="1"' : ''
      // cw gate — mirror the generic branch: a resolved cached emote carrying
      // a cw category (server stub or the viewer's own hidden-category toggle)
      // renders the dashed placeholder box, never the image.
      const _kickCwRaw =
        (cached && typeof cached.cw === 'string' && cached.cw) ||
        hsOwnCwHiddenCat(cached) ||
        (hsChannelNsfwHidden(cached) ? 'sexual' : '')
      const kickCwCat = _kickCwRaw ? escapeHtml(_kickCwRaw) : ''
      const imgHtmlRaw = kickCwCat
        ? cwStubHtml(kickCwCat, safeName, _boxW)
        : `<span class="hs-mc-emote-wrapper hs-state-${state}${nsfwClass}${cropClass}" data-kick-id="${emoteId}" data-emote-name="${safeName}" data-emote-url="${safeUrlAttr}" data-state="${state}" data-source="${safeProvider}"${ownerAttr}${scopeAttr}${invAttr}${animAttr}${safeHash ? ` data-emote-hash="${safeHash}"` : ''}${wAttr}><img src="${safeSrc}" alt="${safeName}"${hsEmoteDimAttr(cached)} class="hs-mc-emote hs-emote-${state}"${osAttr} data-emote-name="${safeName}" data-state="${state}" data-source="${safeProvider}"${ownerAttr}${invAttr} loading="lazy" decoding="async"></span>`
      // a hidden (blocked) or covered (content filter) emote draws a box, not a picture
      _read?.push(isBlocked || kickCwCat ? 'text' : isOverlay && pendingStack ? 'overlay' : 'emote')
      if (isOverlay && pendingStack) {
        const itemMods = pendingMods.slice()
        const itemHue = pendingHue
        pendingMods = []
        pendingHue = null
        pendingStack.items.push({ kind: 'overlay', raw: imgHtmlRaw, mods: itemMods, hue: itemHue })
        pendingWhitespace = ''
      } else {
        _flushStackToResult()
        if (pendingWhitespace) {
          result.push(pendingWhitespace)
          pendingWhitespace = ''
        }
        pendingStack = { items: [{ kind: 'base', raw: imgHtmlRaw, mods: pendingMods.slice(), hue: pendingHue }] }
        pendingMods = []
        pendingHue = null
      }
      continue
    }

    // Resolve the emote. A literal full-name hit ALWAYS wins — an emote
    // actually named "lerolero0" is a standalone emote, NOT the "lerolero"
    // overlay. Only when the literal name doesn't exist do we apply the
    // 7TV-style "name0" convention (strip the trailing 0 and overlay the
    // base). This MUST match lookupEmoteWithOverlay (input preview) so the
    // input chip and the rendered message agree.
    // Priority: msg refs > senderEmotes > channel > extraCache (twitch IRC native) > emoteCache (globals).
    // The per-sender set (viewer inventory on own msgs, the sender's set on
    // others') is the sender's own pick, so it beats the channel's same-name
    // emote; the channel still fills every name the sender doesn't carry.
    let emote = null
    let emoteFromInv = false
    let isOverlayEmote = false
    let overlayBaseName = null
    const endsWithZero = word.endsWith('0') && word.length > 1
    const _hit = _lookup(word)
    if (_hit) {
      emote = _hit.e
      emoteFromInv = _hit.inv
      // the law strips one trailing 0 when no emote is named so: the base, drawn as an overlay
      if (_hit.stripped) {
        isOverlayEmote = true
        overlayBaseName = word.slice(0, -1)
      }
    }
    // blockedEmoteFallback last, own messages only: resolves a blocked emote to
    // its real url+dims so it renders the dashed box at the emote's true
    // rectangle via the normal path, instead of the square 1×1-placeholder
    // branch below. Only when a real url is stored (url-less blocks — name-as-
    // hash — still fall through to the square box). Another sender who never
    // had the emote typed plain text, and a block must not conjure the emote
    // for them — the fallback knows the name, not who may use it.
    if (!emote && senderEmotes === viewerPersonalEmotes) {
      // blockedEmoteFallback is keyed by RAW names (picker/server side); the
      // escaped `word` misses for specials (`>:3`) — try the raw form too.
      // Guard the unescape call: this runs for EVERY non-emote word (the
      // common case), and word.indexOf('&') === -1 (no specials) means the
      // raw form is identical — skip the redundant unescape + second .get.
      const _bf =
        blockedFallbackForName(word) || (word.indexOf('&') !== -1 && blockedFallbackForName(unescapeHtml(word)))
      if (_bf?.url) emote = _bf
    }
    if (emote) {
      // Real literal hit: overlay ONLY via the zeroWidth flag, never the
      // trailing-0 heuristic. Own outgoing messages resolve via senderEmotes
      // (viewerPersonalEmotes), which lacks the 7TV flag — recover it from
      // channel/global caches so an overlay emote you own still stacks.
      if (!_hit?.stripped) {
        isOverlayEmote = !!emote.zeroWidth
        if (!isOverlayEmote && zeroWidthFromAnyCache(word)) isOverlayEmote = true
      }
    } else if (endsWithZero) {
      // No literal "name0" emote — strip the 0 and overlay the base.
      const baseName = word.slice(0, -1)
      const _baseHit = _lookup(baseName)
      if (_baseHit) {
        emote = _baseHit.e
        emoteFromInv = _baseHit.inv
      }
      if (emote) {
        isOverlayEmote = true
        overlayBaseName = baseName
      }
    }
    // FFZ-style fallback: token like "Kappaw!" or "KappaffzX" — when the
    // upstream send pipeline strips the space between emote and modifier,
    // try peeling a known modifier suffix and re-resolving the base name.
    // Only consider modifier suffixes (not random emote-name endings).
    let _hsInlineModSuffix = null
    if (!emote && word.length > 2) {
      for (const suf of HS_INLINE_MOD_SUFFIXES) {
        if (word.endsWith(suf) && word.length > suf.length + 1) {
          const baseGuess = word.slice(0, word.length - suf.length)
          const candHit = _lookup(baseGuess)
          if (candHit) {
            emote = candHit.e
            emoteFromInv = candHit.inv
            isOverlayEmote = !!emote.zeroWidth
            _hsInlineModSuffix = HS_MOD_TOKENS[suf] || null
            // resolved from the peeled base — a block on the base must hide
            // "Basew!" too, same as the trailing-0 overlay path
            overlayBaseName = baseGuess
            break
          }
        }
      }
      // c!#hex inline (KappaC!#888 — also try)
      if (!emote) {
        const inlineColor = word.match(/^(.+?)(c!#?[0-9a-fA-F]{3}(?:[0-9a-fA-F]{3})?)$/)
        if (inlineColor) {
          const baseGuess = inlineColor[1]
          const candHit = _lookup(baseGuess)
          if (candHit) {
            emote = candHit.e
            emoteFromInv = candHit.inv
            isOverlayEmote = !!emote.zeroWidth
            overlayBaseName = baseGuess
            const m = inlineColor[2].match(HS_MOD_C_HEX_RE)
            if (m) _hsInlineModSuffix = { hue: hsModHexToHue(m[1]) }
          }
        }
      }
    }
    if (emote) {
      // `word` is an already-escaped token (&lt;3 for <3). Blocked/inventory
      // stores hold RAW names (picker/server side), so check the raw form too
      // — and escape from raw so attrs aren't double-escaped (&amp;lt;3 alt).
      // Guard: skip the unescape when word has no specials (the common case,
      // runs per resolved emote) — the raw form would just equal word.
      const rawWord = word.indexOf('&') === -1 ? word : unescapeHtml(word)
      // trailing-0 overlay resolved from the BASE name — a block on the base
      // must hide the overlay too ("name0" itself is never in the block set)
      // hash check catches the same underlying asset re-listed under a
      // different alias (7tv per-set alias, kick re-list) — name-only checks
      // miss that case entirely.
      const isBlocked =
        emoteIsBlocked(rawWord, emote) ||
        (overlayBaseName !== null &&
          (blockedEmoteNames.has(overlayBaseName) ||
            (overlayBaseName.indexOf('&') !== -1 && blockedEmoteNames.has(unescapeHtml(overlayBaseName)))))
      let state = isBlocked ? 'blocked' : emote.state || 'global'
      // A cached entry (channel / global / sender pool) is stamped 'owned' by NAME when it
      // is built, so another W beside the one you own carries the stamp too. Owned is the
      // exact emote in your inventory (or a sub emote) right now — anything else resolves from its source, as getEmoteState does.
      if (state === 'owned' && !emote.subscription && !isViewerEmote(rawWord, emote))
        state = emote.source === 'heatsync' ? 'unadded' : 'global'
      // Upgrade to 'owned' when the viewer actually has this name in their
      // inventory — whoever posted it and however it resolved (a sender's set
      // resolves as 'global'). Visually identical under 2-state, but downstream
      // auto-add-on-send + cross-user rendering gates read dataset.state, and
      // the tooltip says "in your set" instead of a sender's provider.
      // Ownership is the exact emote, never the name (rule 10): owning W must not make
      // another chatter's channel W read as yours, or right-click removes YOUR W.
      if (
        (state === 'unadded' || state === 'global' || state === 'channel') &&
        (inventoryEmotes.has(word) || inventoryEmotes.has(rawWord)) &&
        isViewerEmote(rawWord, emote)
      )
        state = 'owned'
      const source = escapeHtml(emote.source || 'unknown')
      const rawChatUrl = getChatResUrl(emote.url, emote.variants, _big)
      const imgSrc = escapeHtml(rawChatUrl)
      const motion = emoteMotion(emote)
      const staticSrc = escapeHtml(staticEmoteSrc(rawChatUrl, motion === true))
      const animAttr = hsMotionAttr(motion)
      const safeHash = emote.hash ? escapeHtml(emote.hash) : ''
      const displayName = escapeHtml(rawWord)
      const ownerAttr = emote.ownerDisplay ? ` data-owner="${escapeHtml(emote.ownerDisplay)}"` : ''
      const scopeAttr = emote.scope ? ` data-scope="${escapeHtml(emote.scope)}"` : ''
      // Stale-emote ghost: an emote is stale only if THIS message's channel
      // removed it AND it isn't in the channel's current set. The live set is
      // the source of truth — a name present in channelEmoteCaches[channel]
      // can never be stale. That self-heals re-adds whose event we missed and
      // stops a removal in one channel from ghosting the same name in another
      // (the stream is merged, so every channel shares one render path).
      let staleClass = '',
        staleAttr = ''
      try {
        const chKey = (channel || '').toLowerCase()
        // A heatsync or inventory copy of the name is still usable by the viewer
        // after the channel drops its 7TV one, so it is never a ghost: not when
        // the sender's own set supplied it, and not when it is in YOUR set.
        const ownedByViewer = inventoryEmotes.has(rawWord) || viewerPersonalEmotes.has(rawWord)
        const meta =
          chKey && window._hsStaleEmotes && emote.source !== 'heatsync' && !emoteFromInv && !ownedByViewer
            ? window._hsStaleEmotes.get(chKey)?.get(word)
            : null
        if (meta) {
          const liveSet = channelRoomNames(channelEmoteCaches[chKey] || channelEmoteCaches[channel], platform)
          const liveNow = !!liveSet?.has(word)
          // Identity: only ghost the emote that was actually removed. Trust the
          // hash when both sides have one; else require the same provider —
          // removal events only cover 7TV channel emotes, so a same-name global
          // or BTTV emote of different art stays normal.
          const sameEmote =
            meta.hash && emote.hash ? meta.hash === emote.hash : (emote.source || '7tv') === (meta.provider || '7tv')
          if (!liveNow && sameEmote) {
            staleClass = ' hs-state-stale'
            if (meta.actor) staleAttr += ` data-stale-actor="${escapeHtml(meta.actor)}"`
            if (meta.at) staleAttr += ` data-stale-at="${meta.at}"`
          }
        }
      } catch (_) {}
      const nsfwClass = emote.nsfw ? ' hs-state-nsfw' : ''
      const _boxW = _big
        ? hsBigBoxW(_hsEmoteBoxW.get(getChatResUrl(emote.url, emote.variants)))
        : _hsEmoteBoxW.get(rawChatUrl)
      const wAttr = hsNatStyle(_boxW ? ` style="width:${_boxW}px"` : '', rawChatUrl)
      const _os = _hsEmoteOversize(emote)
      const osAttr = _os ? ` style="--hs-os:${_os}"` : ''
      // Inventory provenance for the hover tooltip — see _lookup above.
      const invAttr = emoteFromInv ? ' data-inv="1"' : ''
      // cw stub — server replaced a filter-hidden emote with {name, cw}. No
      // img (there is no url); a labeled dashed-cyan box marks the spot so
      // the message reads as "emote hidden here", not silently as raw text.
      // Own-inventory entries are never stubbed (server annotates cwCats
      // instead) — honor the OWNER's own toggles at render so their own
      // posted emotes hide too. Picker/composer keep the real image.
      // hsChannelNsfwHidden covers channel 7tv sets, which fetch straight from
      // 7tv.io and carry an unfiltered nsfw flag (see _buildChannelEmoteCache).
      const _cwRaw =
        (typeof emote.cw === 'string' && emote.cw) ||
        hsOwnCwHiddenCat(emote) ||
        (hsChannelNsfwHidden(emote) ? 'sexual' : '')
      const cwCat = _cwRaw ? escapeHtml(_cwRaw) : ''
      const imgHtmlRaw = cwCat
        ? cwStubHtml(cwCat, displayName, _boxW)
        : `<span class="hs-mc-emote-wrapper hs-state-${state}${staleClass}${nsfwClass}" data-emote-name="${displayName}" data-emote-url="${imgSrc}" data-state="${state}" data-source="${source}"${ownerAttr}${scopeAttr}${invAttr}${animAttr}${safeHash ? ` data-emote-hash="${safeHash}"` : ''}${staleAttr}${wAttr}><img src="${staticSrc}" alt="${displayName}"${hsEmoteDimAttr(emote)} class="hs-mc-emote hs-emote-${state}"${osAttr} data-emote-name="${displayName}" data-state="${state}" data-source="${source}"${ownerAttr}${invAttr} loading="lazy" decoding="async"></span>`

      // Build the new item — inline-glued suffix mod attaches to THIS emote
      // (e.g. "RainTimew!" → wide RainTime, not wide whatever-was-base).
      const itemMods = []
      let itemHue = null
      if (_hsInlineModSuffix) {
        if (typeof _hsInlineModSuffix === 'string') itemMods.push(_hsInlineModSuffix)
        else if (_hsInlineModSuffix.hue != null) itemHue = _hsInlineModSuffix.hue
      }
      _read?.push(isBlocked || cwCat ? 'text' : isOverlayEmote && pendingStack ? 'overlay' : 'emote')
      if (isOverlayEmote && pendingStack) {
        // Append as overlay item in the current group; floating mods (none yet
        // typically) drain onto this overlay
        for (const m of pendingMods) itemMods.push(m)
        if (pendingHue != null && itemHue == null) itemHue = pendingHue
        pendingMods = []
        pendingHue = null
        pendingStack.items.push({ kind: 'overlay', raw: imgHtmlRaw, mods: itemMods, hue: itemHue })
        pendingWhitespace = ''
      } else {
        // New group — base (or overlay-without-base which becomes promoted base)
        _flushStackToResult()
        if (pendingWhitespace) {
          result.push(pendingWhitespace)
          pendingWhitespace = ''
        }
        for (const m of pendingMods) itemMods.push(m)
        if (pendingHue != null && itemHue == null) itemHue = pendingHue
        pendingMods = []
        pendingHue = null
        pendingStack = { items: [{ kind: 'base', raw: imgHtmlRaw, mods: itemMods, hue: itemHue }] }
      }
    } else {
      // Emoji :shortcode: — stackable base, OR ":shortcode:0" overlay marker.
      // Mirrors the emote "name0" convention: a trailing 0 makes the emoji an
      // overlay that sits ON TOP of the previous token instead of beside it.
      if (typeof EMOJI_BY_NAME !== 'undefined' && word.startsWith(':') && word.length > 2) {
        const emojiOverlay = word.endsWith(':0') && word.length > 3
        const core = emojiOverlay ? word.slice(0, -1) : word // ":smile:0" -> ":smile:"
        if (core.endsWith(':') && core.length > 2) {
          const emojiName = core.slice(1, -1)
          const emojiEntry = EMOJI_BY_NAME.get(emojiName)
          if (emojiEntry) {
            const emojiHtmlRaw = `<span class="hs-mc-emoji" title=":${escapeHtml(emojiName)}:">${emojiEntry.emoji}</span>`
            if (emojiOverlay && pendingStack) {
              _read?.push('overlay')
              _pushEmojiOverlay(emojiHtmlRaw)
            } else {
              _read?.push('emoji')
              _startEmojiBase(emojiHtmlRaw)
            }
            continue
          }
        }
      }
      // Unicode emoji — stackable base, OR the glyph + one trailing "0" as an overlay marker
      // (same meaning as ":name:0"). A platform's own token is never re-read as one.
      const rawOverlay = !_yt?.has(word) && isRawEmojiOverlayWord(word)
      if (rawOverlay || UNICODE_EMOJI_RE.test(word)) {
        const glyph = rawOverlay ? word.slice(0, -1) : word
        const emojiHtmlRaw = `<span class="hs-mc-emoji">${escapeHtml(glyph)}</span>`
        if (rawOverlay && pendingStack) {
          _read?.push('overlay')
          _pushEmojiOverlay(emojiHtmlRaw)
        } else {
          if (_read) hsReadEmoji(_read, glyph)
          _startEmojiBase(emojiHtmlRaw)
        }
        continue
      }
      // Blocked emote whose URL didn't resolve in this context (removed from set,
      // wrong channel, foreign personal emote, etc.) — still render the blocked
      // box (2px dashed outline) instead of leaking the raw name as text. Matches
      // by exact name, so only emotes the user actually blocked are boxed. Own
      // messages only: elsewhere the sender's access decides, and a sender with
      // none wrote plain text.
      if (senderEmotes === viewerPersonalEmotes && blockedEmoteNames.has(word)) {
        _read?.push('text')
        _flushStackToResult()
        pendingMods = []
        pendingHue = null
        if (pendingWhitespace) {
          result.push(pendingWhitespace)
          pendingWhitespace = ''
        }
        const dn = escapeHtml(word)
        result.push(
          `<span class="hs-mc-emote-wrapper hs-state-blocked" data-emote-name="${dn}" data-state="blocked" data-source="heatsync"><img src="${HS_TRANSPARENT_PX}" alt="${dn}" class="hs-mc-emote hs-emote-blocked" style="width:var(--hs-emote-size,32px);height:var(--hs-emote-size,32px)" data-emote-name="${dn}" data-state="blocked" data-source="heatsync"></span>`,
        )
        continue
      }
      // Text - flush stack and add text. Drop any pending mods/hue (they had no anchor).
      _read?.push(_yt?.has(word) ? 'emote' : 'text')
      _flushStackToResult()
      pendingMods = []
      pendingHue = null
      if (pendingWhitespace) {
        result.push(pendingWhitespace)
        pendingWhitespace = ''
      }
      // Color @mentions — always hoverable for profile cards. Unknown users
      // resolve a color asynchronously (mentionColor) instead of flat white.
      // Skipped when the caller (computeMessageText) is about to run
      // highlightMentionsInHtml over this output anyway — see skipMentions
      // doc comment on this function's signature for why a double-wrap here
      // is a real (not theoretical) blank-username bug.
      if (!skipMentions && word.startsWith('@') && word.length > 1) {
        const name = word
          .slice(1)
          .replace(/[,.:!?]+$/, '')
          .toLowerCase()
        const color =
          typeof mentionColor === 'function'
            ? mentionColor(name)
            : hsRowNameColour('twitch', knownColors.get(name), name)
        // skipMentions=false only ever reaches here for twitch prediction/
        // outcome titles (twitch-api.js) — the only processEmotes() callers
        // that don't pass skipMentions=true — so twitch is not a guess here.
        result.push(
          `<a href="https://heatsync.org/user/${encodeURIComponent(name)}" target="_blank" rel="noopener noreferrer" class="hs-mc-user hs-mc-mention hs-mention" data-username="${name}" data-platform="twitch" style="color:${color};font-weight:bold">${word}</a>`,
        )
      } else if (linksEnabled && LINK_RE.test(word) && !BIDI_CONTROL_RE.test(word)) {
        // Validate URL protocol before creating link (block javascript:, data:, etc.)
        const hasProtocol = /^https?:\/\//i.test(word)
        const fullUrl = hasProtocol ? word : `https://${word}`
        if (/^https?:\/\//i.test(fullUrl)) {
          // word arrives PRE-ESCAPED (every caller runs escapeHtml first — see
          // the raw push in the else branch below). Escaping again turned a
          // url's &amp; into &amp;amp;: corrupted href params + visible &amp;
          // in the link text. Entities inside an href attr decode correctly.
          result.push(
            `<a href="${fullUrl}" target="_blank" rel="noopener noreferrer" class="hs-mc-link hs-link">${word}</a>`,
          )
        } else {
          result.push(word)
        }
      } else {
        result.push(word)
      }
    }
  }

  // Flush any remaining stack
  _flushStackToResult()
  if (pendingWhitespace) {
    result.push(pendingWhitespace)
  }

  return result.join('')
}

// Render an emote stack (base + overlays)
function renderEmoteStack(stack) {
  if (stack.overlays.length === 0) {
    return stack.base
  }
  const overlayHtml = stack.overlays
    .map((o) =>
      // Strip any stale cached inline width from the overlay wrapper. The snap
      // measures the outer stack element (not the wrapper) and caches that against
      // the overlay URL — applying it as wAttr constrains the wrapper to the base
      // emote's width. With place-items:center the oversized img then bleeds left,
      // making the overlay visually appear before the base. Strip it so the wrapper
      // always sizes to the img's intrinsic width naturally.
      o
        .replace(/ style="width:\d+(?:\.\d+)?px"/, '')
        .replace('class="hs-mc-emote ', 'class="hs-mc-emote hs-mc-overlay-emote '),
    )
    .join('')
  const count = stack.overlays.length + 1
  // Reserve the stack's inline advance BEFORE any member decodes: the stack
  // sizes to its widest member, and without a reservation the row's text
  // re-wraps when a lazy overlay materializes width (worst with an emoji
  // base: the box jumps from glyph-width to overlay-width \u2014 the reported
  // "chat goes jank on emoji + overlay combos"). min-width, not width, so a
  // first-sighting member (no cached measurement yet) can still grow the box
  // once; hsSnapEmoteBox then pins the exact integer width on load.
  let _reserve = 0
  const _urlRe = /data-emote-url="([^"]+)"/g
  for (const html of [stack.base, overlayHtml]) {
    let m
    while ((m = _urlRe.exec(html))) {
      const w = _hsEmoteBoxW.get(m[1].replace(/&amp;/g, '&'))
      if (w > _reserve) _reserve = w
    }
    _urlRe.lastIndex = 0
  }
  const _resAttr = _reserve ? ` style="min-width:${_reserve}px"` : ''
  return `<span class="hs-mc-emote-stack" data-stack-count="${count}" title="${t('mc_emo_stack_expand')}"${_resAttr}><span class="hs-mc-emote-stack-emotes">${stack.base}${overlayHtml}</span>${hsXButtonHtml('hs-mc-stack-collapse hs-x-inline', t('mc_emo_stack_collapse'), `title="${t('mc_emo_stack_collapse')}"`)}<span class="hs-mc-stack-block-all" title="${t('mc_emo_stack_block_all')}">\u2298</span></span>`
}

export {
  _buildChannelEmoteCache,
  activeTabEmotePools,
  applyLeftOwnEmotes,
  blockedEmoteFallback,
  blockedEmoteNames,
  blockedFallbackForName,
  blockedFallbacksForName,
  boxEmoteSrc,
  channelEmoteCaches,
  deriveStaticEmoteSrc,
  detectEmoteSource,
  dropEmoteFromAllSenders,
  dropLeftOwnEmotes,
  emoteBlockKey,
  emoteCache,
  emoteImgHtml,
  emoteIsBlocked,
  ensureHsEmoteIdleObserver,
  getChatResUrl,
  getEmoteState,
  getSenderEmotes,
  hsOwnCwHiddenCat,
  hsSnapEmoteBox,
  hsSwapRowEmotesForIdle,
  hydrateEmoteBoxWidths,
  inventoryEmotes,
  isViewerEmote,
  isViewerEmoteUrl,
  loadSenderEmoteSets,
  lookupEmote,
  lookupEmoteRenderOrder,
  lookupEmoteWithOverlay,
  lookupOwnedEmote,
  lookupPublicEmote,
  markPickerDirty,
  mergeSenderEmotes,
  pastOwnership,
  pastOwnershipAt,
  pickerTab,
  processEmotes,
  reapHsIdleEmoteRows,
  rememberBlockedEmote,
  rememberLeftOwnEmote,
  removedEmoteFallback,
  replaceSenderEmotes,
  restoreOwnRemovalHistory,
  scheduleHsEmoteIdleSweep,
  senderEmoteSets,
  showEmotePicker,
  staticEmoteSrc,
  sweepHsEmoteIdleRows,
  teardownHsEmoteIdleGate,
  viewerPersonalEmotes,
  whyEmote,
  wrapperIsEmote,
  zeroWidthFromAnyCache,
}
