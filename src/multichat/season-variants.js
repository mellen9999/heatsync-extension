// The season's own picture of an emote name, fetched: the santa-hat KEKW that 7tv also calls KEKW. Mirror of
// the site's client/emotes/season-variants.js. Asked only while "holiday emotes first" is on and a season is in
// force, kept for the session, never waited for: an answer that lands late joins the open list the way a catalog
// answer does (the `hs-season-variants` event, heard at the bottom). The law reads what is kept here through its
// `variants` ctx field (emote-law-offer.js lawOfferCtx). The ask goes through the background
// (fetch_season_variants): a content script's own fetch of heatsync.org is a cross-origin one.

const SV_BATCH = 100
const SV_COOL = 60000
const SV_WARM_NAMES = 300
const SV_NAME = /^[A-Za-z0-9_\-:.]{1,50}$/
// a picture the overlay draws comes from 7tv's cdn and nowhere else
const SV_CDN = /^https:\/\/cdn\.7tv\.app\//
// `${season}\n${name}` -> the emote record, or null (this name has none)
const svKnown = new Map()
// `${season}\n${name}` -> when it may be asked again: set while a name is on its way, kept when its ask failed
const svCooling = new Map()
const svWithOne = new Set()
const svWarmed = new Set()

/** the season's picture of `name` as the server answered it, or null (none, or not asked yet) */
const lawVariantOf = (season, name) => svKnown.get(`${season}\n${name}`) ?? null

/** has anything been learned for this season: the law is handed no `variants` before that, so nothing changes */
const lawHasVariants = (season) => svWithOne.has(season)

/**
 * Ask for the names nothing is known about yet, in batches of 100. Resolves true when something new was
 * learned. Never throws: an ask that failed is logged and tried again a minute later.
 * @param {string} season
 * @param {Iterable<string>} names
 * @returns {Promise<boolean>}
 */
async function lawAskVariants(season, names) {
  const now = Date.now()
  const todo = []
  for (const n of new Set(names)) {
    const k = `${season}\n${n}`
    if (SV_NAME.test(n) && !svKnown.has(k) && !(svCooling.get(k) > now)) {
      svCooling.set(k, now + SV_COOL)
      todo.push(n)
    }
  }
  let learned = false
  for (let i = 0; i < todo.length; i += SV_BATCH) {
    const batch = todo.slice(i, i + SV_BATCH)
    try {
      const resp = await safeSendMessage({ type: 'fetch_season_variants', season, names: batch })
      const variants = resp?.variants
      if (!variants || typeof variants !== 'object') throw new Error(resp?.error || 'no answer')
      for (const n of batch) {
        // a whole answer (not `partial`) that leaves a name out has none for it: the site's backstop answers
        // `{ variants: {} }` while no time zone is in the season, and a name so answered is plain, not asked again
        const has = Object.hasOwn(variants, n)
        if (!has && resp.partial === true) continue
        const v = has ? variants[n] : null
        const ok = v && v.name === n && v.season === season && typeof v.url === 'string' && SV_CDN.test(v.url)
        svKnown.set(`${season}\n${n}`, ok ? v : null)
        svCooling.delete(`${season}\n${n}`)
        if (ok) {
          learned = true
          svWithOne.add(season)
        }
      }
    } catch (err) {
      log('season-variants ask failed:', err?.message)
    }
  }
  return learned
}

const svDone = (learned) => learned && document.dispatchEvent(new Event('hs-season-variants'))

/**
 * An offer about to be shown asks for the season's pictures of what it is about: the word typed and the
 * names the list holds for it, and (once per room) the room's busiest names. A fresh answer re-offers.
 * @param {{season:string}|null} sv lawSeason()
 * @param {string} term the word typed (bare, no colon or at sign)
 * @param {Array} list the offer's matches (lawMatchOf)
 * @param {string} where the room asked about, any stable string
 * @param {() => string[]} room the room's names, read once per room
 */
function lawWantVariants(sv, term, list, where, room) {
  if (!sv) return
  const names = [term]
  for (const m of list)
    if (m._c && m._c.tier !== 'emoji' && m._c.tier !== 'catalog' && names.length < SV_BATCH) names.push(m.name)
  const near = lawAskVariants(sv.season, term ? names : room().slice(0, SV_BATCH))
  near.then(svDone)
  const wk = `${sv.season}:${where}`
  if (!svWarmed.has(wk)) {
    svWarmed.add(wk)
    near.then(() => lawAskVariants(sv.season, room().slice(0, SV_WARM_NAMES))).then(svDone)
  }
}

/**
 * Ask for a room's busiest names the moment its emote set is ready, before any offer: the first Tab
 * then already knows the season's copies. Once per room; nothing when the setting is off or no season
 * is in force. A room with no names yet is not counted as asked.
 * @param {unknown} on the setting `holidayEmotesFirst`
 * @param {string} where the room, any stable string
 * @param {() => string[]} room the room's names, busiest first
 */
function lawWarmRoom(on, where, room) {
  const sv = lawSeason(on)
  const wk = sv && `${sv.season}:${where}`
  if (!sv || svWarmed.has(wk)) return
  const names = room().slice(0, SV_WARM_NAMES)
  if (!names.length) return
  svWarmed.add(wk)
  lawAskVariants(sv.season, names).then(svDone)
}

/**
 * The plain copy a picked season copy stands beside: the search answer of the same name with no season (the site's
 * `plain` on the pick). Only a search answer counts: a copy the room, you or the globals hold needs no slot. From the
 * offer's own matches (Tab), else the picker's tiles (it has no cycle). None known = null.
 * @param {{name:string, url:string}} pick the season copy
 * @returns {{name:string, url:string, provider:string, zeroWidth:boolean}|null}
 */
function lawPlainOf(pick) {
  const same = (m) => m.name === pick.name && m.url !== pick.url && !(m._c?.emote?.season || m.season)
  const held = findEmoteMatches(pick.name, { catalog: acState._catalog || null }).find(same)
  let plain = held?.remote ? held : null
  if (!held) {
    // @ts-expect-error — emotes.js global
    for (const [k, v] of mcRemoteEmoteIndex) {
      if (k.startsWith(`${pick.name}#`) && !v.season && v.url !== pick.url) {
        plain = { url: v.url, source: v.provider, zeroWidth: v.zeroWidth }
        break
      }
    }
  }
  const provider = plain?.source
  if (!plain?.url || !['7tv', 'bttv', 'ffz', 'heatsync'].includes(provider)) return null
  return { name: pick.name, url: plain.url, provider, zeroWidth: !!plain.zeroWidth }
}

/**
 * A season copy was picked (Tab or the picker): it ships as the line's ref, and what the send saves is its plain copy
 * (lawPlainOf), filed under the name with the pick's own url so the send still finds its pick. One you own is never
 * swapped (no `variant`). No plain copy known = nothing is saved. The normal rules of the add (blocks, signed-out device
 * list) run at the send.
 * @param {{name:string, url:string}} pick the season copy
 * @param {Map<string, object>} filed trackCompletionForAutoAdd's record of what a send saves
 */
function lawFilePlain(pick, filed) {
  filed.delete(pick.name)
  const plain = lawPlainOf(pick)
  if (plain)
    filed.set(pick.name, { url: plain.url, source: plain.provider, zeroWidth: plain.zeroWidth, pickUrl: pick.url })
}

/**
 * The cycle is still on its first pick, the box still holds it, and the season's copy of that very
 * name now leads the list: it takes the first slot, so the name inserted stays the same and only its
 * picture changes. Anything else keeps the rule below: nothing up to the cursor moves.
 */
function lawSwapFirstPick() {
  if (acState.index !== 0 || !acState.matches.length) return false
  const input = document.getElementById('hs-mc-input')
  if (!caretOnActiveCompletion(input)) return false
  const fresh = findEmoteMatches(acState.search, { catalog: acState._catalog || null }).slice(0, AC_REMOTE_MAX_MATCHES)
  const [head] = fresh
  const was = acState.matches[0]
  // the season's own copy of the word typed (the law's twin: it leads group 0), same name, a different picture
  if (!head?._c?.emote?.season || head.name.toLowerCase() !== acState.search.toLowerCase()) return false
  if (head.name !== was.name || head.url === was.url) return false
  acState.matches = fresh
  insertCompletionKeepOpen(head)
  showCycleTooltip()
  return true
}

/** a late answer joins what is on screen: nothing up to the cursor moves (the law's extendOffer) */
function lawFoldVariants() {
  if (acState.active && acState.search && !acState.search.startsWith('@') && !lawSwapFirstPick()) {
    const merged = findEmoteMatches(acState.search, {
      catalog: acState._catalog || null,
      baseCatalog: acState._baseCatalog || null,
      prev: acState.matches,
      cursor: acState.matches.length ? acState.index : -1,
    }).slice(0, AC_REMOTE_MAX_MATCHES)
    if (merged.length > acState.matches.length) {
      acState.matches = merged
      showCycleTooltip()
    }
  }
  if (emojiAcState.active) {
    const word = emojiAcState.plain ? emojiAcState.query : `:${emojiAcState.query}`
    const catalog = emojiAcState.plain ? null : colonKeptRows(emojiAcState.query)
    const merged = findEmoteMatches(word, { catalog, prev: emojiAcState.matches, cursor: emojiAcState.index }).slice(
      0,
      EMOJI_DROPDOWN_MAX,
    )
    if (merged.length > emojiAcState.matches.length) {
      emojiAcState.matches = merged
      showEmojiDropdown(merged, emojiAcState.index)
    }
  }
  // the picker, unless it was scrolled: it would jump
  const grid = document.getElementById('hs-mc-emote-grid')
  // @ts-expect-error — emotes.js globals
  if (grid?.offsetParent && !grid.scrollTop) mcRerenderSearch(_mcSearchRenderedQuery)
}
if (typeof document !== 'undefined') document.addEventListener('hs-season-variants', lawFoldVariants)
