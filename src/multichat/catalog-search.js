// catalog-search.js — Tab's remote step and the picker's 7tv / bttv / ffz chips ask heatsync's own catalog search
// first: one request for all three providers, no login, cached an hour at the edge, and BTTV answers again (its own
// search went auth-only, so direct calls to it are dead). The answer is one page (≤300 merged, no paging), so a
// provider served from it is EXHAUSTED at once. A search the server cannot answer FAILS (emotes.js mcSearch7tvApi /
// mcSearchFfzApi throw, the picker says so): a direct call to the provider would carry no scan flag, so a flagged
// emote would draw as a picture. Nothing is better than unfiltered.
//
// No import/export: concatenated into the multichat bundle (build.js MULTICHAT_MODULES); apiFetch is a bundle global.

const CATALOG_PROVIDERS = ['7tv', 'bttv', 'ffz']
const CATALOG_ASK_MS = 4000
const CATALOG_ASKS_MAX = 20
// Tab's catalog answer is asked for while the word is still being typed, on the key itself: one request on its way
// at a time, and the word as it stands when that one lands is the next. A wait for typing to pause (250ms) meant a
// fast typist's Tab found nothing asked yet, and the chip drew the name until the answer and its picture came.
const CATALOG_PRELOAD_IMAGES = 5 // the next pictures Tab will draw
const CATALOG_PRELOADED_MAX = 200
// A shorter word's answer under this many rows is the WHOLE answer (the server's cap is 400 catalog rows / 300
// merged), so a longer word is that answer filtered, not another request.
const CATALOG_NARROW_BELOW = 300

/** query -> Promise<{results}|null>; a query is asked once for all three providers, whoever asks first */
const catalogAsks = new Map()
/** query -> providers the server answered for (so page 2 of them is the end, not a direct call) */
const catalogServed = new Map()
/** query -> { results, merged, narrowable }: what landed, and whether a longer word can be cut from it */
const catalogDone = new Map()

const catalogNameHas = (e, q) => typeof e?.name === 'string' && e.name.toLowerCase().includes(q)

/** a whole answer (nothing capped, nothing cut off) every row of which holds the word: a longer word is a subset of it */
function catalogIsNarrowable(q, results, partial) {
  if (partial) return false
  const lists = CATALOG_PROVIDERS.map((p) => results[p])
  if (!lists.every(Array.isArray)) return false
  let rows = 0
  for (const l of lists) {
    rows += l.length
    if (!l.every((e) => catalogNameHas(e, q))) return false // a tag hit: the longer word may keep one this lost
  }
  return rows < CATALOG_NARROW_BELOW
}

/** the longest shorter word's whole answer, cut to `q`; null when none can stand in */
function catalogNarrowed(q) {
  for (let n = q.length - 1; n >= 2; n--) {
    const d = catalogDone.get(q.slice(0, n))
    if (!d?.narrowable) continue
    const results = {}
    for (const p of CATALOG_PROVIDERS) results[p] = d.results[p].filter((e) => catalogNameHas(e, q))
    return { results, merged: d.merged.filter((e) => catalogNameHas(e, q)) }
  }
  return null
}

function catalogAsk(q) {
  const kept = catalogAsks.get(q)
  if (kept) return kept
  const cut = catalogNarrowed(q)
  if (cut) {
    const ask = Promise.resolve(cut.results)
    catalogServed.set(q, new Set(CATALOG_PROVIDERS))
    catalogDone.set(q, { ...cut, narrowable: true })
    catalogKeep(q, ask)
    return ask
  }
  let timer
  const ask = Promise.race([
    apiFetch(`/api/emote-search?q=${encodeURIComponent(q)}&p=${CATALOG_PROVIDERS.join(',')}`, { auth: false }),
    new Promise((resolve) => {
      timer = setTimeout(() => resolve(null), CATALOG_ASK_MS)
    }),
  ])
    .then((r) => {
      const results = r?.ok === false ? null : (r?.data?.results ?? r?.results)
      if (!results || typeof results !== 'object') {
        catalogAsks.delete(q) // not kept: the next ask tries the server again
        return null
      }
      catalogServed.set(q, new Set(CATALOG_PROVIDERS.filter((p) => Array.isArray(results[p]))))
      const data = r?.data ?? r
      catalogDone.set(q, {
        results,
        merged: Array.isArray(data?.merged) ? data.merged : [],
        narrowable: catalogIsNarrowable(q, results, !!data?.partial),
      })
      return results
    })
    .catch(() => {
      catalogAsks.delete(q)
      return null
    })
    .finally(() => clearTimeout(timer))
  catalogKeep(q, ask)
  return ask
}

function catalogKeep(q, ask) {
  if (catalogAsks.size >= CATALOG_ASKS_MAX) {
    const old = catalogAsks.keys().next().value
    catalogAsks.delete(old)
    catalogServed.delete(old)
    catalogDone.delete(old)
  }
  catalogAsks.set(q, ask)
}

/** pictures already asked for, so one is never asked twice */
const catalogPreloaded = new Set()

/**
 * Start loading the pictures a Tab is about to draw, so the press finds them decoded. Only a clean, https
 * picture (a flagged one is never fetched before the viewer has opted in), each url once.
 * @param {Array<{url?: string}|undefined>} items the next candidates, in the order Tab will reach them
 */
function catalogPreload(items) {
  if (typeof Image !== 'function') return
  let n = 0
  for (const e of items) {
    if (n >= CATALOG_PRELOAD_IMAGES) break
    const url = e?.url
    if (typeof url !== 'string' || !url.startsWith('https://')) continue
    if (cwCatsOf(e)?.length) continue
    n++
    // the file the Tab chip will draw (its rung, webp for 7tv), not the catalog's raw one: warming another
    // file left the chip waiting on its own, drawn as the name until it landed
    const src = getChatResUrl(url, /** @type {any} */ (e).variants)
    if (catalogPreloaded.has(src)) continue
    if (catalogPreloaded.size >= CATALOG_PRELOADED_MAX) catalogPreloaded.delete(catalogPreloaded.values().next().value)
    catalogPreloaded.add(src)
    const img = new Image()
    img.src = src
    img.decode?.().catch(() => {})
  }
}

let catalogWarmBusy = false
/** the word reader of a key pressed while an ask was on its way: read when that ask lands */
let catalogWarmNext = null
/**
 * Ask for the catalog's answer for the word being typed, on the key: at once when no ask is on its way, else once
 * the one on its way lands, for the word as it is then (never a queue: a burst of keys is at most one request per
 * answer, and a longer word is often cut from the shorter word's answer with no request at all).
 * @param {() => string} readWord the word under the caret, null/'' = nothing to ask
 */
function catalogWarm(readWord) {
  if (catalogWarmBusy) {
    catalogWarmNext = readWord
    return
  }
  catalogWarmNext = null
  const word = readWord()
  if (!word) return
  catalogWarmBusy = true
  catalogAsk(word)
    .then((results) => {
      if (!results) return
      const merged = catalogDone.get(word)?.merged
      const rows = merged?.length ? merged : CATALOG_PROVIDERS.flatMap((p) => results[p] || [])
      // a shorter word's answer often holds the emote the word typed now lands on: its rows that hold the word as
      // it is THEN load first, so the longer word's own answer finds its first pictures in hand
      const now = (catalogWarmNext || readWord)()?.toLowerCase()
      catalogPreload(now && now !== word ? rows.filter((e) => catalogNameHas(e, now)) : rows)
    })
    .catch(() => {})
    .finally(() => {
      catalogWarmBusy = false
      if (catalogWarmNext) catalogWarm(catalogWarmNext)
    })
}

let tabWarmBooked = false
/**
 * The room's own pictures the first Tab presses would land on for the word being typed, loading on the key, not on
 * the press: a room emote no row has drawn yet was a name in the box until its file came. Read once a frame (a
 * timer beside the frame, so a frame the browser never draws cannot leave it booked for good), and through the same
 * lookup the chip makes (createInputEmoteImg), so the file warmed is the file drawn.
 * @param {() => string} readWord
 */
function tabWarmLocal(readWord) {
  if (tabWarmBooked) return
  tabWarmBooked = true
  let frame = 0
  let timer = 0
  const run = () => {
    if (!tabWarmBooked) return
    tabWarmBooked = false
    if (frame && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(frame)
    clearTimeout(timer)
    const word = readWord()
    if (!word) return
    const picks = []
    for (const m of findEmoteMatches(word)) {
      if (picks.length >= CATALOG_PRELOAD_IMAGES) break
      if (m?.type === 'emoji') continue
      const emote = lookupEmoteWithOverlay(m.name)?.emote
      if (emote && !hsEmoteHiddenForViewer(emote)) picks.push(emote)
    }
    catalogPreload(picks)
  }
  if (typeof requestAnimationFrame === 'function') frame = requestAnimationFrame(run)
  timer = setTimeout(run, 100)
}

/**
 * One provider's page as the picker and Tab read it, from the server's single page: `exhausted` is set, so neither
 * asks for another. null = the server could not answer (the caller fails the search). Page 2 of a provider the
 * server answered is empty: the server's page is the whole answer.
 * @param {'7tv'|'bttv'|'ffz'} p
 * @param {string} q
 * @param {AbortSignal|undefined} signal
 * @param {number} page
 */
async function catalogPage(p, q, signal, page) {
  /** @type {any} */
  let items = null
  if (page > 1) {
    if (catalogServed.get(q)?.has(p)) items = []
  } else {
    const results = await catalogAsk(q)
    if (signal?.aborted) throw new DOMException('aborted', 'AbortError')
    const list = results?.[p]
    if (Array.isArray(list)) {
      items = list
        .filter((e) => e && typeof e.name === 'string' && typeof e.url === 'string' && e.url.startsWith('https://'))
        .map((e) => ({
          name: e.name,
          url: e.url,
          provider: p,
          id: String(e.id ?? ''),
          animated: !!e.animated,
          zeroWidth: !!e.zeroWidth,
          // the server's content warning (its scan and 7tv's own flag): the overlay's gate hides it until opted in
          cwCats: cwCatsOf(e),
        }))
    }
  }
  if (items) items.exhausted = true
  return items
}

/** a page is the last when it is short, or the server's single page */
/** @param {any} items */
function catalogPageIsLast(items, pageSize) {
  return !!items?.exhausted || !Array.isArray(items) || items.length < pageSize
}

// The word the catalog search is warmed for when typing pauses: the one under the caret, when Tab would search it
// and no cycle is already open on it. '' = nothing to warm.
// the alphabet /api/emote-search takes (the site's server/routes/emote-search.ts): a /command or a link asked on
// the key was a 400
const CATALOG_SEARCHABLE = /^[a-z0-9_\-:.]{2,50}$/i
function acWarmWord() {
  if (acState.active) return ''
  const input = document.getElementById('hs-mc-input')
  if (!input || document.activeElement !== input) return ''
  const word = getCurrentWord(input)
  return CATALOG_SEARCHABLE.test(word) && acRemoteEligible(word) ? word : ''
}

/** the pictures the next Tab presses will draw, loading before the press */
function catalogPreloadAhead() {
  const { matches, index } = acState
  if (!matches?.length) return
  const ahead = []
  for (let i = 1; i <= CATALOG_PRELOAD_IMAGES && i < matches.length; i++)
    ahead.push(matches[(index + i) % matches.length])
  catalogPreload(ahead)
}
