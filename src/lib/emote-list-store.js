// Your emotes, kept on this device (the site's docs/planning/device-emotes-2026-12-21.md, shared/emote-list.ts).
//
// One list for everyone, signed out first: a saved picture and an optional name of your own. It lives in
// chrome.storage.local (never storage.sync: that rides a google account) as the list's own plain-text code, so one
// parser reads the stored list, a pasted code and a file. Nothing here asks a network and nothing is posted: a
// signed-out person's list never touches a server. Signed in, the account's list is the source and this one holds
// only what the person chose to keep here (elBring runs the sign-in union, once, after a question).
//
// Background only, the service worker's one writer: every write is a read-change-write that waits for the one
// before it, so two tabs saving at once never lose either. The overlay and the page scripts read the list through the
// inventory the worker broadcasts (an entry is an inventory emote with `device` and, under a private alias, `real`)
// and change it through the `emote_list` message. build.js puts `hsEmoteList` (shared/emote-list.ts) ahead of this.
//
// A picture on the list is `{p, id}`: 7tv, bttv or ffz by the provider's own id, or a heatsync copy by its content hash.
// The list holds no address (a client builds it from p + id, so a hostile code can never point one at another host); the
// one address it cannot build is a heatsync picture's, so those met here are kept apart (emote_list_urls) and an entry
// nobody here has seen stays in the list and draws once its picture is met.

const EL_KEY = 'emote_list'
const EL_BAD = 'emote_list_bad' // an unreadable stored list, kept whole before anything can overwrite it
const EL_TRAIL = 'emote_history' // what undo, redo, removed pictures and named sets keep (shared/emote-history.ts)
const EL_TRAIL_BAD = 'emote_history_bad' // unreadable trail text, kept whole before anything can overwrite it
const EL_URLS = 'emote_list_urls' // { hash: address } of the heatsync pictures the list holds
const EL_ASKED = 'emote_list_asked' // the account id asked once about bringing the list
const EL_URLS_MAX = 5000
const EL_IMPORT_BATCH = 1000

const EL_CDN = {
  '7tv': (id) => `https://cdn.7tv.app/emote/${id}/2x.webp`,
  bttv: (id) => `https://cdn.betterttv.net/emote/${id}/2x.webp`,
  ffz: (id) => `https://cdn.frankerfacez.com/emote/${id}/2`,
}
// the provider's own id is in its CDN path; heatsync mirrors the same pictures under /e/<provider>/<id>
/** @type {Array<[string, RegExp]>} */
const EL_CDN_ID = [
  ['7tv', /^https:\/\/cdn\.7tv\.app\/emote\/([0-9A-Za-z]{24,26})\//],
  ['bttv', /^https:\/\/cdn\.betterttv\.net\/emote\/([a-f0-9]{24})\//],
  ['ffz', /^https:\/\/cdn\.frankerfacez\.com\/(?:emote|emoticon)\/([0-9]{1,9})\//],
  ['mirror', /^https:\/\/(?:cdn\.)?heatsync\.org\/e\/(7tv|bttv|ffz)\/([0-9A-Za-z]+)(?:[./?#]|$)/],
]
const EL_HS_HOST = /^https:\/\/(?:cdn\.)?heatsync\.org\//

const elStore = () => browser.storage.local
/** a word's case-insensitive spelling: one entry a name, whatever the case */
const elFold = (s) => s.toLowerCase()

/**
 * The picture an emote is: `{p, id}` for 7tv, bttv, ffz or heatsync, or null when it is nothing a ref can carry (a
 * platform's own emote, an emoji, anything with no id).
 * @param {{url?: string, hash?: string}} e
 * @returns {{p: string, id: string}|null}
 */
function elPictureOf(e) {
  const url = typeof e?.url === 'string' ? e.url : ''
  for (const [p, re] of EL_CDN_ID) {
    const m = re.exec(url)
    if (!m) continue
    return p === 'mirror' ? { p: m[1], id: m[2] } : { p, id: m[1] }
  }
  const hash = typeof e?.hash === 'string' ? e.hash : ''
  // a heatsync copy or upload: the content hash is the picture
  if (/^[a-f0-9]{64}$/i.test(hash) && EL_HS_HOST.test(url)) return { p: 'hs', id: hash.toLowerCase() }
  return null
}

/**
 * The list's record for an emote the overlay holds, or null when it cannot be one. `real` is the picture's own name
 * when the emote already carries a private alias.
 */
function elEntryOf(e) {
  const pic = elPictureOf(e)
  const name = e?.real || e?.name
  if (!pic || !hsEmoteList.isWord(name)) return null
  return (
    hsEmoteList.cleanEntry({
      p: pic.p,
      id: pic.id,
      n: name,
      z: e.zeroWidth === true || e.zero_width === true || undefined,
    })?.entry ?? null
  )
}

/** the list's word for an entry: its alias, else the picture's own name */
const elWordOf = (entry) => hsEmoteList.entryWord(entry)

// ── storage ──────────────────────────────────────────────────────────────────

/**
 * The stored list. A list that will not read is never overwritten unseen: its text is kept whole under another key
 * first, and the list reads as empty (never a throw).
 * @returns {Promise<object[]>} entries
 */
async function elRead() {
  const got = await elStore().get([EL_KEY, EL_BAD])
  const raw = got[EL_KEY]
  if (!raw) return []
  // our own text is never refused for its size: a full list is longer than a code another device would take
  const d = hsEmoteList.decodeCode(raw, { maxChars: Infinity })
  if (d.ok) return d.list.entries
  if (got[EL_BAD] == null)
    await elStore()
      .set({ [EL_BAD]: raw })
      .catch(() => {})
  return []
}

/**
 * The trail: undo, redo, removed pictures and named sets (hsEmoteHistory). Never trusted: what does not read is dropped,
 * and text that is no state at all is kept whole under another key before anything can write over it.
 * @returns {Promise<{h: object, text: string|null, bad: boolean}>}
 */
async function elReadTrail() {
  const got = await elStore().get([EL_TRAIL, EL_TRAIL_BAD])
  const text = /** @type {string | null} */ (got[EL_TRAIL] ?? null)
  const d = hsEmoteHistory.decodeHistory(text)
  if (d.bad && got[EL_TRAIL_BAD] == null)
    await elStore()
      .set({ [EL_TRAIL_BAD]: text })
      .catch(() => {})
  return { h: d.h, text, bad: d.bad }
}

/**
 * Write the list, and with it the trail, in ONE storage write (so a list and its trail never disagree). `before` is the
 * list this change came from: it is kept for undo. `forget` is entries that left for the account: what the trail kept of
 * them goes (sets stay). Neither = the list alone (a flag turned on). false = the browser refused, nothing changed.
 * @param {object[]} entries
 * @param {{before?: object[], forget?: boolean}} [how]
 */
async function elWrite(entries, how = {}) {
  try {
    const out = { [EL_KEY]: hsEmoteList.encodeCode({ entries, favs: [] }) }
    if (how.before || how.forget) {
      const t = await elReadTrail()
      const next = how.forget ? hsEmoteHistory.forgetTrail(t.h) : hsEmoteHistory.record(t.h, how.before, entries)
      out[EL_TRAIL] = hsEmoteHistory.encodeHistory(next)
    }
    await elStore().set(out)
    return true
  } catch (err) {
    log(' your emotes would not write:', err?.message)
    return false
  }
}

/** write the list and an already-made trail together; false = refused, nothing changed */
async function elWriteBoth(entries, h) {
  try {
    await elStore().set({
      [EL_KEY]: hsEmoteList.encodeCode({ entries, favs: [] }),
      [EL_TRAIL]: hsEmoteHistory.encodeHistory(h),
    })
    return true
  } catch (err) {
    log(' your emotes would not write:', err?.message)
    return false
  }
}

/** write the trail alone (a set made or dropped); false = refused */
async function elWriteTrail(h) {
  try {
    await elStore().set({ [EL_TRAIL]: hsEmoteHistory.encodeHistory(h) })
    return true
  } catch (err) {
    log(' your emotes would not write:', err?.message)
    return false
  }
}

let elQueue = Promise.resolve()
/**
 * run `fn` after every change before it: the list is read and written by one change at a time
 * @template T
 * @param {() => Promise<T>} fn
 * @returns {Promise<T>}
 */
function elMutate(fn) {
  const run = /** @type {Promise<any>} */ (elQueue.then(fn, fn))
  elQueue = run.catch(() => {})
  return run
}

/** the heatsync addresses met here, as { hash: url } */
async function elReadUrls() {
  const got = (await elStore().get(EL_URLS))[EL_URLS]
  return got && typeof got === 'object' && !Array.isArray(got) ? got : {}
}

/** remember where a heatsync picture is drawn from (only for hashes the list holds; trimmed to them at every write) */
async function elLearnUrl(hash, url) {
  if (typeof hash !== 'string' || !/^[a-f0-9]{64}$/i.test(hash) || typeof url !== 'string' || !EL_HS_HOST.test(url))
    return
  const urls = await elReadUrls()
  const k = hash.toLowerCase()
  if (urls[k] === url) return
  urls[k] = url
  await elStore()
    .set({ [EL_URLS]: urls })
    .catch(() => {})
}

/** drop addresses of pictures the list no longer holds */
async function elTrimUrls(entries) {
  const urls = await elReadUrls()
  const held = new Set(entries.filter((e) => e.p === 'hs').map((e) => e.id))
  // a picture undo or a restore can bring back keeps its address too
  const { h } = await elReadTrail()
  for (const e of [...h.removed, ...h.undo.flat(), ...h.redo.flat()]) if (e.p === 'hs') held.add(e.id)
  let n = 0
  const keep = {}
  for (const k of Object.keys(urls)) {
    if (held.has(k) && n < EL_URLS_MAX) {
      keep[k] = urls[k]
      n++
    }
  }
  if (Object.keys(keep).length !== Object.keys(urls).length)
    await elStore()
      .set({ [EL_URLS]: keep })
      .catch(() => {})
}

// ── the picture an entry names ───────────────────────────────────────────────

/** the address an entry draws from, or null when no heatsync picture of that hash was met here */
function elUrlOf(entry, urls) {
  return entry.p === 'hs' ? (urls[entry.id] ?? null) : (EL_CDN[entry.p]?.(entry.id) ?? null)
}

/**
 * The inventory emote for an entry (the shape fetchEmoteInventory gives an account's rows, plus `device`, and `real`
 * when the word is a private alias: law v9 ships the picture's own name, never the alias). null = its picture is not
 * known yet.
 */
function elItemOf(entry, urls) {
  const url = elUrlOf(entry, urls)
  if (!url) return null
  return {
    name: elWordOf(entry),
    url,
    ...(entry.p === 'hs' ? { hash: entry.id } : {}),
    zero_width: !!entry.z,
    // a device entry carries no server stamp: it was never retro-gated, so it draws on your own older lines too
    addedAt: 0,
    ...(entry.a !== undefined ? { real: entry.n } : {}),
    device: { p: entry.p, id: entry.id, n: entry.n },
  }
}

/** the inventory emotes of this device's list, skipping any whose word `heldWords` (the account's) already holds */
async function elItems(heldWords) {
  const [entries, urls] = await Promise.all([elRead(), elReadUrls()])
  const held = new Set((heldWords || []).map(elFold))
  const out = []
  for (const entry of entries) {
    const item = elItemOf(entry, urls)
    if (item && !held.has(elFold(item.name))) out.push(item)
  }
  return out
}

/** the account's part of the inventory: everything that is not a device entry */
const elAccountPart = (inv) => inv.filter((e) => !e.device)

/**
 * Put this device's list on the inventory beside the account's (what an account holds under a word wins that word)
 * and tell every page. `account` replaces the account's part (a sign-out empties it); omitted, it stays as it is.
 */
async function elRebuild(account) {
  const mine = account ?? elAccountPart(emoteInventory)
  const dev = await elItems(mine.map((e) => e.name))
  const next = sanitizeEmoteList([...mine, ...dev])
  // a rebuild that changes nothing tells nobody (an empty inventory is told once, so a page knows the read is done)
  const same = next.length === emoteInventory.length && JSON.stringify(next) === JSON.stringify(emoteInventory)
  if (same && (next.length > 0 || lastBroadcastWasEmpty)) return next
  emoteInventory = next
  lastBroadcastWasEmpty = next.length === 0
  broadcastToTabs({ type: 'inventory_update', emotes: emoteInventory })
  return next
}

// ── what a person does to the list ───────────────────────────────────────────

const elWords = (entries, except) =>
  new Set(entries.filter((e) => `${e.p}:${e.id}` !== except).map((e) => elFold(elWordOf(e))))

/** the entry under another word of yours (its own name when that is the word) */
function elNamed(e, word) {
  const out = { p: e.p, id: e.id, n: e.n }
  if (word !== e.n) out.a = word
  if (e.z) out.z = true
  return out
}

/**
 * Save a picture to this device. A word another saved picture holds is not taken from it: the new one comes in as
 * `name2` (never a loss, the same rule a sign-in union holds). `takeWord` is a pick you sent (your latest explicit
 * choice): it takes the word and the picture that held it keeps its place under `name2`. A full list says so and
 * keeps everything.
 * @param {{name: string, url: string, hash?: string, zeroWidth?: boolean}} emote
 * @returns {Promise<{result: 'saved'|'have'|'full'|'platform'|'failed', word?: string, hash?: string}>}
 */
function elSave(emote, { takeWord = false } = {}) {
  return elMutate(async () => {
    const entry = elEntryOf(emote)
    if (!entry) return { result: 'platform' }
    const entries = await elRead()
    const key = `${entry.p}:${entry.id}`
    const have = entries.find((x) => `${x.p}:${x.id}` === key)
    if (have) return { result: 'have', word: elWordOf(have), ...(have.p === 'hs' ? { hash: have.id } : {}) }
    if (entries.length >= hsEmoteList.LIST_MAX) return { result: 'full' }
    const taken = elWords(entries)
    let list = entries
    let out = entry
    if (taken.has(elFold(entry.n))) {
      if (takeWord) {
        const holder = entries.find((x) => elFold(elWordOf(x)) === elFold(entry.n))
        const spare = hsEmoteList.freeWord(taken, elWordOf(holder))
        list = entries.map((x) => (x === holder ? elNamed(x, spare) : x))
      } else out = elNamed(entry, hsEmoteList.freeWord(taken, entry.n))
    }
    if (!(await elWrite([...list, out], { before: entries }))) return { result: 'failed' }
    if (out.p === 'hs') await elLearnUrl(out.id, emote.url)
    return { result: 'saved', word: elWordOf(out), ...(out.p === 'hs' ? { hash: out.id } : {}) }
  })
}

/**
 * Save many pictures at once (a channel's set): one read, one write. A picture already saved is kept as it is, a word
 * another holds comes in as `name2`, a full list stops taking more and says how many were left out.
 * @param {Array<{name: string, url: string, hash?: string, zeroWidth?: boolean}>} emotes
 */
function elSaveMany(emotes) {
  return elMutate(async () => {
    const incoming = emotes.map(elEntryOf).filter(Boolean)
    const skipped = emotes.length - incoming.length
    const entries = await elRead()
    const plan = hsEmoteList.planUnion({ entries }, { entries: incoming })
    const out = { result: 'saved', added: plan.post.length, have: plan.counts.have, left: plan.counts.left, skipped }
    if (!plan.post.length) return out
    if (!(await elWrite(plan.entries, { before: entries }))) return { ...out, result: 'failed', added: 0 }
    for (const e of emotes) if (e.hash) await elLearnUrl(e.hash, e.url)
    return out
  })
}

/** the key of a device item (`p:id`), or '' */
const elKeyOfItem = (e) => (e?.device ? `${e.device.p}:${e.device.id}` : '')

/** take a picture off this device. @returns {Promise<boolean>} true when it was there and is gone */
function elRemove(key) {
  return elMutate(async () => {
    const entries = await elRead()
    const next = entries.filter((e) => `${e.p}:${e.id}` !== key)
    if (next.length === entries.length) return false
    if (!(await elWrite(next, { before: entries }))) return false
    await elTrimUrls(next)
    return true
  })
}

/**
 * Give a saved picture a name of your own (or clear it by naming it what the picture is called).
 * @returns {Promise<'ok'|'same'|'taken'|'bad'|'missing'|'failed'>}
 */
function elRename(key, word) {
  return elMutate(async () => {
    const entries = await elRead()
    const at = entries.findIndex((e) => `${e.p}:${e.id}` === key)
    if (at < 0) return 'missing'
    const w = String(word ?? '').trim()
    if (!hsEmoteList.isWord(w)) return 'bad'
    if (w === elWordOf(entries[at])) return 'same'
    if (elWords(entries, key).has(elFold(w))) return 'taken'
    const list = entries.slice()
    list[at] = elNamed(entries[at], w)
    return (await elWrite(list, { before: entries })) ? 'ok' : 'failed'
  })
}

// ── your list as a code, and a code as your list ─────────────────────────────

/** the code for the list and the pinned pictures' keys */
async function elCode(favs) {
  const entries = await elRead()
  return { code: hsEmoteList.encodeCode({ entries, favs: favs || [] }), count: entries.length }
}

/** what the account holds right now, as list entries (the inventory's account part: signed out there is none) */
const elHeldByAccount = () =>
  hsEmoteList.cleanList(elAccountPart(emoteInventory).map(elEntryOf).filter(Boolean)).entries

/**
 * What a pasted code would do, before it does it. Never changes anything. A pasted code is another device: the list
 * you hold keeps its words.
 */
async function elPreview(text) {
  const d = hsEmoteList.decodeCode(text)
  if (!d.ok) return { ok: false, kind: d.kind }
  const device = await elRead()
  const mine = hsEmoteList.planUnion({ entries: elHeldByAccount() }, { entries: device }).entries
  const plan = hsEmoteList.planUnion({ entries: mine }, d.list)
  return { ok: true, counts: plan.counts, favs: d.list.favs, add: plan.post.length }
}

/** put a code's new pictures on this device's list (signed in too: a pasted code is another device's list) */
function elApply(text) {
  return elMutate(async () => {
    const d = hsEmoteList.decodeCode(text)
    if (!d.ok) return { ok: false, kind: d.kind }
    const device = await elRead()
    const mine = hsEmoteList.planUnion({ entries: elHeldByAccount() }, { entries: device }).entries
    const plan = hsEmoteList.planUnion({ entries: mine }, d.list)
    const next = hsEmoteList.cleanList([...device, ...plan.post], hsEmoteList.LIST_MAX).entries
    if (!(await elWrite(next, { before: device }))) return { ok: false, kind: 'failed' }
    return { ok: true, counts: plan.counts, added: plan.post.length, favs: d.list.favs }
  })
}

// ── signing in with a list on this device ────────────────────────────────────
// Bringing the list into the account is one plain question, asked once per account (the overlay asks it); the answer
// "bring them" runs elBring. What is posted is what the account's own routes already take: pictures with no alias in
// batches to /api/user/emotes/import (it skips what is held and is undoable), an aliased picture as an add under its
// REAL name and then the rename. The server files an add's name as the picture's own row, which vouches for it to
// every anonymous sender: an alias there would be a name that vouches for itself. Each entry the account is then seen to
// hold leaves the device; one that failed stays, and the next load tries it again.

/** an account's rows (GET /api/user/emotes) as list entries */
function elAccountEntries(rows) {
  const out = []
  for (const r of Array.isArray(rows) ? rows : []) {
    const word = r?.custom_name
    // the address names the picture; a third-party row the address does not name falls back to the provider's own id
    let pic = elPictureOf({ url: typeof r?.url === 'string' ? r.url : '', hash: r?.hash })
    if (
      !pic &&
      (r?.source === '7tv' || r?.source === 'bttv' || r?.source === 'ffz') &&
      typeof r.source_id === 'string'
    ) {
      pic = { p: r.source, id: r.source_id }
    }
    if (pic && hsEmoteList.isWord(word))
      out.push({ p: pic.p, id: pic.id, n: word, ...(r.zero_width ? { z: true } : {}) })
  }
  return hsEmoteList.cleanList(out).entries
}

/**
 * Which of the entries a sign-in can post as a batch, which need the add-then-rename pair, and which stay on the
 * device. An aliased entry is added under its REAL name, so a real name the account already holds (or a batch entry is
 * about to) cannot go: the add would be refused or would swap the account's own emote out. It stays, counted, and
 * nothing is lost. `held` is the words the account holds.
 */
function elSplitPost(post, urls, held) {
  const batch = []
  const aliased = []
  const stays = []
  const taken = new Set((held || []).map(elFold))
  for (const e of post) if (e.p !== 'hs' && elUrlOf(e, urls) && e.a === undefined) taken.add(elFold(e.n))
  for (const e of post) {
    if (e.p === 'hs' || !elUrlOf(e, urls)) stays.push(e)
    else if (e.a === undefined) batch.push(e)
    else if (taken.has(elFold(e.n))) stays.push(e)
    else {
      aliased.push(e)
      taken.add(elFold(e.n))
    }
  }
  return { batch, aliased, stays }
}

/** a call to the account with the login (Bearer only: the cookie would make the server ask for a CSRF token) */
async function elApi(method, path, body) {
  const token = await getAuthCookie()
  if (!token) throw new Error('not signed in')
  const res = await fetchWithTimeout(`${API_URL}${path}`, {
    method,
    credentials: 'omit',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    ...(body ? { body: JSON.stringify(body) } : {}),
  })
  const data = await res.json().catch(() => null)
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  return data || {}
}

/** the account's list as entries, with its rows' words (never throws: null = could not read) */
async function elReadAccount() {
  try {
    return elAccountEntries((await elApi('GET', '/api/user/emotes')).emotes)
  } catch (err) {
    log(' the account list would not read:', err?.message)
    return null
  }
}

/**
 * Bring this device's list into the account. Reads the account's list, plans the union, posts, reads the account
 * again and takes off the device exactly what the account is now seen to hold. Idempotent: a retry after a dropped
 * connection changes nothing twice.
 * @returns {Promise<{brought: number, left: number, notes: object[], failed: boolean}>}
 */
function elBring() {
  return elMutate(async () => {
    const device = await elRead()
    if (!device.length) return { brought: 0, left: 0, notes: [], failed: false }
    const mine = await elReadAccount()
    if (!mine) return { brought: 0, left: device.length, notes: [], failed: true }
    const urls = await elReadUrls()
    const plan = hsEmoteList.planUnion({ entries: mine }, { entries: device })
    const { batch, aliased } = elSplitPost(plan.post, urls, mine.map(elWordOf))
    let failed = false
    for (let i = 0; i < batch.length; i += EL_IMPORT_BATCH) {
      try {
        await elApi('POST', '/api/user/emotes/import', {
          emotes: batch.slice(i, i + EL_IMPORT_BATCH).map((e) => ({
            name: e.n,
            url: elUrlOf(e, urls),
            provider: e.p,
            id: e.id,
            ...(e.z ? { zeroWidth: true } : {}),
          })),
          source: 'device',
        })
      } catch (err) {
        failed = true
        log(' a batch was refused:', err?.message)
      }
    }
    for (const e of aliased) {
      try {
        const added = await elApi('POST', '/api/user/emotes', {
          emoteUrl: elUrlOf(e, urls),
          emoteName: e.n,
          customName: e.n,
          source: e.p,
          sourceId: e.id,
          zeroWidth: !!e.z,
        })
        await elApi('PUT', `/api/user/emotes/${added.slot}/rename`, { newName: e.a })
      } catch (err) {
        failed = true
        log(' an add was refused:', err?.message)
      }
    }
    // what the account holds now is the answer: an entry it holds leaves the device, whatever the posts said
    const now = await elReadAccount()
    let brought = 0
    let rest = device
    if (now) {
      const held = new Set(now.map((e) => `${e.p}:${e.id}`))
      rest = device.filter((e) => !held.has(`${e.p}:${e.id}`))
      brought = device.length - rest.length
      if (rest.length !== device.length) {
        if (await elWrite(rest, { forget: true })) await elTrimUrls(rest)
        else failed = true
      }
    }
    return { brought, left: rest.length, notes: plan.notes, failed: failed || now == null }
  })
}

/** the account ids this device was already asked about (one question each, ever) */
async function elAsked() {
  return (await elStore().get(EL_ASKED))[EL_ASKED] ?? null
}

// ── undo, redo, removed pictures and named sets (hsEmoteHistory) ──────────────
// The trail lives beside the list and is changed with it. Every move is one change at a time (elMutate) and ends in a
// rebuild, so every page sees the list the move left. Nothing here asks a network; nothing is posted.

/** what the page needs to draw undo, redo, removed and the sets */
async function elTrailState() {
  const [{ h }, urls] = await Promise.all([elReadTrail(), elReadUrls()])
  return {
    ok: true,
    canUndo: h.undo.length > 0,
    canRedo: h.redo.length > 0,
    removed: h.removed.map((e) => ({
      key: `${e.p}:${e.id}`,
      word: elWordOf(e),
      real: e.a !== undefined ? e.n : '',
      item: elItemOf(e, urls),
    })),
    sets: h.sets.map((x) => ({ name: x.name, count: x.entries.length })),
  }
}

/** undo (`again` false) or redo: the list the trail holds, the one it replaces kept for the other way */
function elStep(again) {
  return elMutate(async () => {
    const [entries, { h }] = await Promise.all([elRead(), elReadTrail()])
    const step = again ? hsEmoteHistory.redo(h, entries) : hsEmoteHistory.undo(h, entries)
    if (!step) return { ok: false, result: 'nothing' }
    if (!(await elWriteBoth(step.entries, step.h))) return { ok: false, result: 'failed' }
    await elTrimUrls(step.entries)
    await elRebuild()
    return { ok: true, result: again ? 'redone' : 'undone' }
  })
}

/** a removed picture back on the list, by its key; a word another picture holds is not taken (it comes back as `word2`) */
function elRestore(key) {
  return elMutate(async () => {
    const [entries, { h }] = await Promise.all([elRead(), elReadTrail()])
    const r = hsEmoteHistory.restore(h, entries, String(key), hsEmoteList.LIST_MAX)
    if (!r.ok) return { ok: false, result: r.why }
    if (!(await elWriteBoth(r.entries, r.h))) return { ok: false, result: 'failed' }
    await elRebuild()
    return { ok: true, result: 'restored', word: r.word, renamed: r.renamed }
  })
}

/** keep the list as a named set */
function elSetSave(name) {
  return elMutate(async () => {
    const [entries, { h }] = await Promise.all([elRead(), elReadTrail()])
    const r = hsEmoteHistory.saveSet(h, entries, name)
    if (!r.ok) return { ok: false, result: r.why }
    if (!(await elWriteTrail(r.h))) return { ok: false, result: 'failed' }
    return { ok: true, result: 'saved', name: r.h.sets[r.h.sets.length - 1].name, count: entries.length }
  })
}

/** a set's pictures added to the list: a union, nothing replaced */
function elSetApply(name) {
  return elMutate(async () => {
    const [entries, { h }] = await Promise.all([elRead(), elReadTrail()])
    const r = hsEmoteHistory.applySet(h, entries, String(name), hsEmoteList.LIST_MAX)
    if (!r.ok) return { ok: false, result: r.why }
    if (!(await elWriteBoth(r.entries, r.h))) return { ok: false, result: 'failed' }
    await elRebuild()
    return { ok: true, result: 'applied', added: r.added, have: r.have, renamed: r.renamed, left: r.left }
  })
}

/** forget a set; the pictures it named stay wherever they are */
function elSetDelete(name) {
  return elMutate(async () => {
    const { h } = await elReadTrail()
    const r = hsEmoteHistory.deleteSet(h, String(name))
    if (!r.ok) return { ok: false, result: 'missing' }
    if (!(await elWriteTrail(r.h))) return { ok: false, result: 'failed' }
    return { ok: true, result: 'deleted' }
  })
}

// ── what the page asks of the list ───────────────────────────────────────────

/**
 * The answer of an `add_to_inventory` with no account (and of the panel's save): what the account's add answers, in the
 * same shape ({ success, status, hash? }), so the overlay says the one notice line for either. `replace` is a pick you
 * sent over a word you held (it takes the word; the picture that held it keeps its place under `word2`).
 */
async function elAddAnswer({ emoteName, emoteHash, emoteUrl, zeroWidth, replace }) {
  const emote = { name: emoteName, url: emoteUrl, hash: emoteHash, zeroWidth: !!zeroWidth }
  const r = await elSave(emote, { takeWord: !!replace })
  if (r.result === 'saved' || r.result === 'have') {
    // the overlay's probe finds an overlay flag later: a stack flag only ever turns on
    if (r.result === 'have' && zeroWidth) await elMarkZeroWidth(emote)
    await elRebuild()
    return {
      success: true,
      status: 200,
      device: true,
      word: r.word,
      hash: r.hash,
      ...(r.result === 'have' ? { alreadyExists: true } : {}),
    }
  }
  if (r.result === 'full') return { success: false, status: 403, error: 'your list is full' }
  if (r.result === 'platform')
    return { success: false, status: 400, reason: 'platform', error: 'a platform emote is not saved' }
  return { success: false, status: 500, error: 'could not save' }
}

/** a saved picture turns out to be zero-width: the flag only ever turns on */
function elMarkZeroWidth(emote) {
  return elMutate(async () => {
    const entry = elEntryOf({ ...emote, zeroWidth: true })
    if (!entry) return
    const entries = await elRead()
    const at = entries.findIndex((e) => `${e.p}:${e.id}` === `${entry.p}:${entry.id}`)
    if (at < 0 || entries[at].z) return
    const list = entries.slice()
    list[at] = { ...entries[at], z: true }
    await elWrite(list)
  })
}

/** the device item (an inventory emote with `device`) a name or hash points at, or undefined */
const elFindItem = (name, hash) =>
  emoteInventory.find((e) => e.device && ((hash && e.hash === hash) || (name && e.name === name)))

/** take a saved picture off this device by its word (or hash). The answer is the account remove's shape. */
async function elRemoveAnswer(name, hash) {
  const item = elFindItem(name, hash)
  if (!item) return { success: false, status: 404, error: 'not on this device' }
  if (!(await elRemove(elKeyOfItem(item)))) return { success: false, status: 500, error: 'could not remove' }
  await elRebuild()
  return { success: true, status: 200, device: true }
}

/**
 * The `emote_list` message: what the overlay's panel and menus ask of the list. Every answer is plain data.
 * @param {{op: string, [k: string]: unknown}} m
 */
async function elHandle(m) {
  switch (m?.op) {
    case 'state': {
      const [entries, urls, asked] = await Promise.all([elRead(), elReadUrls(), elAsked()])
      const rows = entries.map((e) => ({ key: `${e.p}:${e.id}`, entry: e, item: elItemOf(e, urls) }))
      return { ok: true, rows, asked, accountId: m.accountId ?? null }
    }
    case 'save':
      return elAddAnswer(/** @type {any} */ (m))
    case 'save_many': {
      const list = Array.isArray(m.emotes) ? m.emotes.slice(0, hsEmoteList.LIST_MAX) : []
      const r = await elSaveMany(
        list.map((e) => ({
          name: String(e?.name ?? ''),
          url: String(e?.url ?? ''),
          hash: e?.hash,
          zeroWidth: !!e?.zeroWidth,
        })),
      )
      await elRebuild()
      return { ok: r.result === 'saved', ...r }
    }
    case 'remove':
      return elRemoveAnswer(m.name, m.hash)
    case 'rename': {
      const item = elFindItem(m.oldName)
      if (!item) return { ok: false, result: 'missing' }
      const result = await elRename(elKeyOfItem(item), m.word)
      if (result === 'ok') await elRebuild()
      return { ok: result === 'ok', result }
    }
    case 'code':
      return { ok: true, ...(await elCode(Array.isArray(m.favs) ? m.favs : [])) }
    case 'preview':
      return elPreview(String(m.text ?? ''))
    case 'apply': {
      const r = await elApply(String(m.text ?? ''))
      if (r.ok) await elRebuild()
      return r
    }
    case 'bring': {
      const r = await elBring()
      // the account's list is what the page shows now: read it again, and the device's part follows
      lastInventoryFetch = 0
      await fetchEmoteInventory().catch(() => {})
      return { ok: true, ...r }
    }
    case 'trail_state':
      return elTrailState()
    case 'undo':
      return elStep(false)
    case 'redo':
      return elStep(true)
    case 'restore':
      return elRestore(m.key)
    case 'set_save':
      return elSetSave(m.name)
    case 'set_apply':
      return elSetApply(m.name)
    case 'set_delete':
      return elSetDelete(m.name)
    case 'asked':
      // one question per account: "keep on this device" is remembered, and nothing is posted
      if (m.accountId != null) await elStore().set({ [EL_ASKED]: String(m.accountId) })
      return { ok: true }
    default:
      return { ok: false, error: 'unknown op' }
  }
}
