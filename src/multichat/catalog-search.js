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

/** query -> Promise<{results}|null>; a query is asked once for all three providers, whoever asks first */
const catalogAsks = new Map()
/** query -> providers the server answered for (so page 2 of them is the end, not a direct call) */
const catalogServed = new Map()

function catalogAsk(q) {
  const kept = catalogAsks.get(q)
  if (kept) return kept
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
      return results
    })
    .catch(() => {
      catalogAsks.delete(q)
      return null
    })
    .finally(() => clearTimeout(timer))
  if (catalogAsks.size >= CATALOG_ASKS_MAX) {
    const old = catalogAsks.keys().next().value
    catalogAsks.delete(old)
    catalogServed.delete(old)
  }
  catalogAsks.set(q, ask)
  return ask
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
