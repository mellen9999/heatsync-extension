// colon-catalog.js — the `:` list's catalog top-up: ":desert" lists what the room, you and the globals hold the
// moment you stop typing, and heatsync's emote search (the one route Tab asks: catalog-search.js catalogAsk, plus
// heatsync's own uploads, mcSearchHsApi) joins the END of the list when it answers. The rules are the site's
// emoji-dropdown top-up and the desktop app's (suggest/top.rs): 3+ letters (two stay off the network), never in
// the emoji-only list, only while the local rows leave room, one ask once typing has rested 100ms (never per
// key, never on the keystroke path), an answer kept 60s per word, a late answer for a word the caret has left
// is dropped, a list you closed with Esc stays closed. A row is a candidate and nothing more: it reaches the
// line only by being picked (insertEmojiFromDropdown), like Tab's. Signed out is the same: the route needs no
// login.
//
// No import/export: concatenated into the multichat bundle (build.js MULTICHAT_MODULES) after input.js; the
// helpers it calls (findEmoteMatches, emojiAcState, showEmojiDropdown, catalogPage, mcSearchHsApi) resolve at
// call time.

const COLON_MIN_CHARS = 3
const COLON_REST_MS = 100
const COLON_KEEP_MS = 60000
const COLON_KEEP_MAX = 20
// the order two of one name arrive in (the law's: ffz, 7tv, bttv; heatsync's own after them)
/** @type {Array<'ffz'|'7tv'|'bttv'>} */
const COLON_PROVIDERS = ['ffz', '7tv', 'bttv']

/** word (lowercase) -> { at, rows }: the answers kept, as the law's emotes */
const colonKept = new Map()
/** words asked and not answered yet: typing back to one never asks it twice */
const colonOut = new Set()
let colonRestTimer = null

/**
 * The name a `:` list row shows: an emoji is its shortcode between single colons. The law's emoji already carries
 * its colons (raw.name is ':desert:', which Tab and the pick use as is), so they are never added twice.
 * @param {{type?: string, name: string}} entry
 */
function colonRowLabel(entry) {
  return entry.type === 'emoji' ? `:${entry.name.replace(/^:|:$/g, '')}:` : entry.name
}

/** the catalog's rows for a word that are still fresh, as the law's emotes; null = none held */
function colonKeptRows(query) {
  const k = colonKept.get(String(query).toLowerCase())
  if (!k) return null
  if (Date.now() - k.at >= COLON_KEEP_MS) {
    colonKept.delete(String(query).toLowerCase())
    return null
  }
  return k.rows
}

/**
 * The `:` list for a word: the law's offer over what is here, with the catalog rows already held for that word
 * joined at the end.
 * @param {string} query the word after the colon
 */
function colonList(query) {
  const catalog = colonKeptRows(query)
  return findEmoteMatches(`:${query}`, catalog ? { catalog } : undefined).slice(0, EMOJI_DROPDOWN_MAX)
}

/** the word the list is for, when the catalog should be asked about it: null = not now */
function colonAskWord() {
  const input = document.getElementById('hs-mc-input')
  if (!input || document.activeElement !== input || acState.active) return null
  if (getSetting('colonListOrder') === 'emojiOnly') return null
  const q = getEmojiColonContext(input)?.query.toLowerCase()
  return q && q.length >= COLON_MIN_CHARS && CATALOG_SEARCHABLE.test(q) ? q : null
}

/** a key went into the box: the rest starts over, and the word under the caret is asked when it ends */
function colonRest() {
  clearTimeout(colonRestTimer)
  colonRestTimer = setTimeout(colonAsk, COLON_REST_MS)
}

async function colonAsk() {
  colonRestTimer = null
  const q = colonAskWord()
  if (!q) return
  if (colonKeptRows(q)) return colonFold(q) // typing came back to a word already answered
  if (colonOut.has(q)) return
  let shown = emojiAcState.active && emojiAcState.query.toLowerCase() === q
  if (shown && emojiAcState.matches.length >= EMOJI_DROPDOWN_MAX) return
  // each leg joins as it lands: the catalog's three providers are one request (catalogAsk), heatsync's uploads another
  const rows = []
  const land = (items) => {
    for (const it of items || []) {
      // the route also answers by tag: only a name that holds the word is a match here (desktop's novel())
      if (!it?.name?.toLowerCase().includes(q)) continue
      const e = lawCatalogEmote(it)
      if (e) rows.push(e)
    }
    if (!rows.length) return
    colonKept.delete(q)
    if (colonKept.size >= COLON_KEEP_MAX) colonKept.delete(colonKept.keys().next().value)
    colonKept.set(q, { at: Date.now(), rows: [...rows] })
    colonFold(q, shown)
    shown = emojiAcState.active && emojiAcState.query.toLowerCase() === q
  }
  colonOut.add(q)
  await Promise.allSettled([
    Promise.all(COLON_PROVIDERS.map((p) => catalogPage(p, q, undefined, 1))).then((pages) =>
      land(pages.flat().filter(Boolean)),
    ),
    // @ts-expect-error — emotes.js global (heatsync's own uploads, through the background)
    mcSearchHsApi(q, undefined).then(land),
  ])
  colonOut.delete(q)
}

/**
 * An answer landed: its rows join the end of the list under the caret, when the caret is still on that word.
 * The pick and everything up to the end of what was listed stay where they are; a list that was closed since
 * (Esc, a pick) is not opened again.
 * @param {string} q the word the answer is for (lowercase)
 * @param {boolean} [had] a list for the word was open when it was asked
 */
function colonFold(q, had = emojiAcState.active && emojiAcState.query.toLowerCase() === q) {
  const input = document.getElementById('hs-mc-input')
  const ctx = input && getEmojiColonContext(input)
  if (!ctx || ctx.query.toLowerCase() !== q || acState.active) return
  const open = emojiAcState.active && emojiAcState.query.toLowerCase() === q
  if (had && !open) return
  const prev = open ? emojiAcState.matches : []
  const merged = findEmoteMatches(`:${ctx.query}`, {
    catalog: colonKeptRows(q),
    ...(prev.length && { prev, cursor: prev.length - 1 }),
  }).slice(0, EMOJI_DROPDOWN_MAX)
  if (merged.length <= prev.length) return
  Object.assign(emojiAcState, { active: true, matches: merged, query: ctx.query, plain: false })
  if (!open) emojiAcState.index = 0
  showEmojiDropdown(merged, emojiAcState.index)
}
