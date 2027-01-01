// Favorite emotes: pictures you pinned. They lead the picker, and Tab when a name starts with
// what you typed (the law's favorites, shared/emote-law.ts, docs/emote-law.md on the site).
//
// The account carries the 32 most recently used: heatsync.org's synced setting `emoteFavorites`, read and
// written through /api/settings, so the site and every overlay show one list. This device keeps up to 300,
// each with the time it was added or last used (never sent), and a pin never says "full": past the limit the
// one used longest ago quietly goes (shared/emote-fav-lru.ts, the site's rule as `hsFavLru`). The account's
// copy and the device's list are kept in chrome.storage.local between loads (the picker never waits on the
// network), and signed out they simply stay on this device. It never rides ui_settings: 32 records would not
// fit beside everything else in chrome.storage.sync's 8 KB.
//
// A favorite is the picture, not the name: the same picture at another size or format is the same
// favorite, and another emote of the same name is not.

// the account's copy (32 at most, no times): what every other reader of this store (the worker, the native picker) reads
const HS_FAV_KEY = 'emote_favorites'
// this device's list, { list, base }: up to 300 with their times, and `base`, the account's copy as this device last saw it,
// so a favorite the account dropped (unpinned elsewhere) is told from one that only fell out of the copy (it stays here)
const HS_FAV_DEVICE = 'emote_favorites_device'
// a change this device made that the account has not taken yet: it is sent again at the next
// load instead of being overwritten by the account's older list
const HS_FAV_UNSENT = 'emote_favorites_unsent'
// the account the stored list belongs to
const HS_FAV_OWNER = 'emote_favorites_owner'
// how many, and how big: heatsync.org's rule (shared/emote-list.ts FAV_MAX, FAV_BYTES, FAV_KEEP; tests/favorites-lru.test.js
// holds these three to it). The account's copy is HS_FAV_MAX and HS_FAV_BYTES; a device keeps HS_FAV_KEEP.
const HS_FAV_MAX = 32
const HS_FAV_BYTES = 9000
const HS_FAV_KEEP = 300
const HS_FAV_PROVIDERS = new Set(['7tv', 'bttv', 'ffz', 'twitch', 'kick', 'youtube', 'hs'])
// emotes a platform draws itself: usable only where that platform hands them to you
const HS_FAV_NATIVE = new Set(['twitch', 'kick', 'youtube'])
const HS_FAV_HOST = [
  [/^https:\/\/cdn\.7tv\.app\//, '7tv'],
  [/^https:\/\/cdn\.betterttv\.net\//, 'bttv'],
  [/^https:\/\/cdn\.frankerfacez\.com\//, 'ffz'],
  [/^https:\/\/static-cdn\.jtvnw\.net\//, 'twitch'],
  [/^https:\/\/files\.kick\.com\//, 'kick'],
]
const HS_FAV_7TV = /^https:\/\/cdn\.7tv\.app\/emote\/([0-9A-Za-z]+)\//

// this device's list, in the order pinned, each record with `u` (when it was added or last used) once it has one
let hsFavList = []
// the account's copy as this device last saw it
let hsFavBase = []

/**
 * A stored list as records. Never trusted: the site, another device, an old build or a hand-edited
 * storage wrote it. A record that is not a name and an https picture is dropped. `clocks`: this device's
 * own list, whose records keep the time they carry (the account's copy never does).
 */
function hsFavClean(v, max = HS_FAV_MAX, clocks = false) {
  const out = []
  if (!Array.isArray(v)) return out
  for (const e of v) {
    if (out.length >= max) break
    if (!e || typeof e !== 'object' || typeof e.name !== 'string' || !e.name || e.name.length > 100) continue
    if (typeof e.url !== 'string' || e.url.length > 400 || !e.url.startsWith('https://')) continue
    const rec = { name: e.name, url: e.url, provider: HS_FAV_PROVIDERS.has(e.provider) ? e.provider : 'hs' }
    if (typeof e.id === 'string' && e.id && e.id.length <= 80) rec.id = e.id
    if (typeof e.hash === 'string' && e.hash && e.hash.length <= 128) rec.hash = e.hash
    if (e.zeroWidth === true) rec.zeroWidth = true
    if (typeof e.animated === 'boolean') rec.animated = e.animated
    const cw = cwCatsOf({ cw_cats: e.cw })
    if (cw) rec.cw = cw
    if (clocks && typeof e.u === 'number' && Number.isFinite(e.u) && e.u >= 0) rec.u = e.u
    out.push(rec)
  }
  return out
}

const HS_FAV_TWITCH = /^https:\/\/static-cdn\.jtvnw\.net\/emoticons\/v2\/([^/]+)\//
const HS_FAV_KICK = /^https:\/\/files\.kick\.com\/emotes\/(\d+)\//
/**
 * The picture behind a url: one emote is met at several (a size, a format, a still, one of our own
 * rungs), and a favorite is the picture whichever of them it was pinned from.
 */
function hsFavPic(url) {
  const u = hsOwnCanonicalUrl(url || '')
  const m = HS_FAV_TWITCH.exec(u) || HS_FAV_KICK.exec(u)
  return m ? `${u.slice(8, u.indexOf('/', 8))}/${m[1]}` : _acPicKey(u)
}
/** is `e` ({ url, hash? }) the picture the record `f` keeps: the same image, or the same upload */
const hsFavSame = (f, e) => hsFavPic(f.url) === hsFavPic(e.url) || (!!f.hash && f.hash === e.hash)
const hsFavAt = (name, e) => hsFavList.findIndex((f) => f.name === name && hsFavSame(f, e))
/** may the account take this list: never more than it carries, whatever else goes wrong */
const hsFavFits = (list) =>
  list.length <= HS_FAV_MAX && new TextEncoder().encode(JSON.stringify(list)).length <= HS_FAV_BYTES
const hsFavSig = (list) => JSON.stringify(list)
/** one favorite on two lists: the word and the picture */
const hsFavSameRec = (a, b) => a.name === b.name && hsFavSame(a, b)

/** is this picture (the word and the image) pinned */
function hsIsFavorite(name, e) {
  return !!name && !!e?.url && hsFavAt(name, e) !== -1
}

/**
 * What is kept of a picture: enough for any client to draw it, pick it and tell it from another
 * emote of its name. `e` is an overlay entry ({ url, source, id, hash, zeroWidth, animated }).
 */
function hsFavRecord(name, e) {
  const canon = hsOwnCanonicalUrl(e.url)
  const stv = HS_FAV_7TV.exec(canon)
  // the site draws webp: a 7tv picture is kept at the one url every client can show
  const url = stv ? `https://cdn.7tv.app/emote/${stv[1]}/2x.webp` : canon
  const host = HS_FAV_HOST.find(([re]) => re.test(url))
  const src = e.provider || e.source
  // "owned" says whose it was when pinned, not where the picture lives
  const provider = host ? host[1] : HS_FAV_NATIVE.has(src) ? src : 'hs'
  const id = typeof e.id === 'string' && e.id ? e.id : _AC_PIC_RE.exec(url)?.[2]
  // a content warning it carried when pinned goes with it: away from every map, the record is all that knows
  const cw = cwCatsOf(e)
  const rec = { name, url, provider, id, hash: e.hash, zeroWidth: e.zeroWidth === true, animated: e.animated, cw }
  return hsFavClean([rec])[0] || null
}

/** put a device list and the account's copy in force in this tab; redraws the picker when what it shows changed */
function hsFavSet(list, base) {
  const shown = hsFavSig(hsFavList.map(({ u, ...rec }) => rec)) !== hsFavSig(list.map(({ u, ...rec }) => rec))
  hsFavList = list
  hsFavBase = base
  if (shown && typeof markPickerDirty === 'function') markPickerDirty()
}

/** the device's store as it was written, or null: not a list at all (a bad write, an old build) is no answer, never a wipe */
function hsFavDevice(raw) {
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.list) || !Array.isArray(raw.base)) return null
  return { list: hsFavClean(raw.list, HS_FAV_KEEP, true), base: hsFavClean(raw.base) }
}

/** the account's copy changed (the worker, another tab, a load): what is removed there goes, what is new there counts as used now */
function hsFavMeet(raw, list = hsFavList, base = hsFavBase) {
  if (!Array.isArray(raw)) return { list, base }
  const remote = hsFavClean(raw)
  if (hsFavSig(remote) === hsFavSig(base)) return { list, base }
  return { list: hsFavLru.reconcile(list, remote, base, hsFavSameRec, Date.now()), base: remote }
}

/**
 * The device's list from what storage holds: the device's own store when it has one, else the account's copy
 * (a list saved before there were times: it stays exactly as it was, and every record counts as oldest in order).
 */
function hsFavRead(copy, device) {
  const dev = hsFavDevice(device)
  if (!dev) {
    const list = hsFavClean(copy)
    return { list, base: list }
  }
  return hsFavMeet(copy, dev.list, dev.base)
}

/** read the account's list; it is the list unless this device holds a change it has not sent */
async function hsFavPull() {
  const r = await apiFetch('/api/settings')
  const remote = r?.ok ? r.data?.settings?.emoteFavorites : undefined
  // the account has never had a list: this device's stays, and nothing is sent until a pin
  if (!Array.isArray(remote)) return
  // a pin made while the answer was on its way is newer than the answer
  if ((await api.storage.local.get(HS_FAV_UNSENT))[HS_FAV_UNSENT]) return
  const met = hsFavMeet(remote)
  if (met.base === hsFavBase) return
  hsFavSet(met.list, met.base)
  await api.storage.local.set({ [HS_FAV_KEY]: met.base, [HS_FAV_DEVICE]: { list: met.list, base: met.base } })
}

/** the account's copy of this device's list: its 32 most recently used that fit 9000 bytes, in order, no times */
const hsFavCopy = () => hsFavLru.syncCopy(hsFavList)

/** send the account's copy of this device's list; the unsent mark clears only when the account took it */
async function hsFavPush() {
  const copy = hsFavCopy()
  // never more than the account carries: a copy that does not fit is not sent (it stays unsent, the device keeps it)
  if (!hsFavFits(copy)) return
  const sent = hsFavSig(copy)
  const r = await apiFetch('/api/settings', { method: 'PUT', body: { patches: { emoteFavorites: copy } } })
  // it took it only when it says when: a server that does not know the setting yet answers ok
  // and stores nothing, so the list stays unsent and goes again at the next load
  if (r?.ok && typeof r.ts === 'number') {
    // a pin made while that was in flight is still unsent
    if (sent === hsFavSig(hsFavCopy())) await api.storage.local.remove(HS_FAV_UNSENT).catch(() => {})
    return
  }
  // refused outright (not a sign-in, a timeout or a rate limit): the account's list is the list
  if (r?.status >= 400 && r.status < 500 && ![401, 408, 429].includes(r.status)) {
    await api.storage.local.remove(HS_FAV_UNSENT).catch(() => {})
    await hsFavPull()
  }
}

/**
 * Pin or unpin a picture. A new favorite goes last and counts as used now: the order is the order you pinned in. It always
 * fits: past the limit the one used longest ago quietly goes, so there is never a "full".
 * Signed out the pin stays on this device (no owner, unsent) and is merged into the account at sign-in.
 * @param {string} name
 * @param {{url:string, source?:string, provider?:string, id?:string, hash?:string, zeroWidth?:boolean, animated?:boolean}} e
 * @returns {'added'|'removed'|null} null = nothing to pin
 */
function hsToggleFavorite(name, e) {
  if (!name || typeof e?.url !== 'string' || !e.url.startsWith('https://')) return null
  const at = hsFavAt(name, e)
  let next
  if (at === -1) {
    const rec = hsFavRecord(name, e)
    if (!rec) return null
    next = hsFavLru.addFav(hsFavList, rec, Date.now())
  } else {
    next = hsFavList.slice()
    next.splice(at, 1)
  }
  hsFavStore(next)
  return at === -1 ? 'added' : 'removed'
}

/**
 * Pictures that were just used (a line left with them): each favorite among them counts as used now, so it is the last
 * to go. Nothing at all when no favorite was in the line; only this device's store is written unless an older favorite
 * came back into the account's copy. Never throws: a send is not held up by a favorite's clock.
 * @param {Iterable<{name?: string, url?: string, hash?: string}>} used
 */
function hsNoteFavoritesUsed(used) {
  try {
    if (!hsFavList.length) return
    const now = Date.now()
    let list = hsFavList
    for (const p of used) {
      if (!p?.name || typeof p.url !== 'string') continue
      list = hsFavLru.useFav(
        list,
        list.findIndex((f) => f.name === p.name && hsFavSame(f, p)),
        now,
      )
    }
    if (list !== hsFavList) hsFavStore(list)
  } catch (_) {}
}

/**
 * Move a pinned picture up, down or to the front: the pinned order is the picker's and Tab's order. A move is not
 * a use: the record keeps its time.
 * @param {'up'|'down'|'first'} where
 * @returns {boolean} true when it moved
 */
function hsMoveFavorite(name, e, where) {
  const at = hsFavAt(name, e)
  if (at === -1) return false
  const to = where === 'first' ? 0 : where === 'up' ? at - 1 : at + 1
  if (to < 0 || to >= hsFavList.length || to === at) return false
  const next = hsFavList.slice()
  next.splice(to, 0, next.splice(at, 1)[0])
  hsFavStore(next)
  return true
}

/**
 * the pinned pictures as keys of your emotes (`7tv:id`, `hs:hash`), in pinned order: only a picture a list can name.
 * `account`: only what the account carries (its copy): a list code holds no more than that.
 */
function hsFavKeys({ account = false } = {}) {
  const out = []
  for (const f of account ? hsFavCopy() : hsFavList) {
    const key = hsFavListKey(f)
    if (key && !out.includes(key)) out.push(key)
  }
  return out
}

/** the key of a pinned picture in your emotes, or '' when it is not one a list can hold (a platform's own emote) */
function hsFavListKey(f) {
  if (f.provider === '7tv' || f.provider === 'bttv' || f.provider === 'ffz') {
    const id = f.id || _AC_PIC_RE.exec(f.url)?.[2]
    return id ? `${f.provider}:${id}` : ''
  }
  return f.provider === 'hs' && /^[a-f0-9]{64}$/i.test(f.hash || '') ? `hs:${f.hash.toLowerCase()}` : ''
}

/**
 * Put a new pinned list in force: this tab, the picker, and the device or the account. The account hears of it only
 * when its copy (the 32 most recently used) changed: a pin that is used again moves a clock, never the account.
 */
function hsFavStore(next) {
  const copy = hsFavLru.syncCopy(next)
  const changed = hsFavSig(copy) !== hsFavSig(hsFavBase)
  hsFavSet(next, copy)
  const device = { [HS_FAV_DEVICE]: { list: next, base: copy } }
  if (!changed) {
    api.storage.local.set(device).catch(() => {})
    return
  }
  if (hsAuthToken === false) {
    // no account: the list is this device's. Nobody owns it, so sign-in knows to merge it, never replace
    api.storage.local
      .remove(HS_FAV_OWNER)
      .then(() => api.storage.local.set({ [HS_FAV_KEY]: copy, ...device, [HS_FAV_UNSENT]: true }))
      .catch(() => {})
    return
  }
  // the mark, the list and whose it is land together: a load that sees one sees them all
  const own = hsCurrentUserId ? { [HS_FAV_OWNER]: hsCurrentUserId } : {}
  api.storage.local
    .set({ [HS_FAV_KEY]: copy, ...device, [HS_FAV_UNSENT]: true, ...own })
    .then(hsFavPush)
    .catch(() => {})
}

/**
 * Pins made while signed out meet the account's list: both kept, then sent. The account not answering
 * leaves them as they are (unowned, unsent) for the next load. The account's favorites lead, this device's
 * follow; each counts as used now unless the device already knew it, and the copy sent is the 32 most recent.
 */
async function hsFavMergeDevice(device, me) {
  const r = await apiFetch('/api/settings')
  if (!r?.ok) return
  const remote = hsFavClean(r.data?.settings?.emoteFavorites)
  const merged = hsFavLru.reconcile(device, remote, [], hsFavSameRec, Date.now())
  const copy = hsFavLru.syncCopy(merged)
  hsFavSet(merged, copy)
  await api.storage.local.set({
    [HS_FAV_KEY]: copy,
    [HS_FAV_DEVICE]: { list: merged, base: copy },
    [HS_FAV_OWNER]: me,
    [HS_FAV_UNSENT]: true,
  })
  await hsFavPush()
}

/**
 * Read the list: this device's copy first (instant), then the account's. A change this device
 * never got to send wins over the account's older list and is sent now; otherwise the account's
 * list is the list. A list another account left on this device is dropped, never sent as yours.
 */
async function hsLoadFavorites() {
  try {
    const d = await api.storage.local.get([
      HS_FAV_KEY,
      HS_FAV_DEVICE,
      HS_FAV_UNSENT,
      HS_FAV_OWNER,
      'user_info',
      'auth_token_encrypted',
      'auth_token',
    ])
    const owner = d[HS_FAV_OWNER] || null
    if (!(d.auth_token_encrypted || d.auth_token)) {
      // signed out: the device's own list; one an account left behind is not shown to the next person
      const read = owner ? { list: [], base: [] } : hsFavRead(d[HS_FAV_KEY], d[HS_FAV_DEVICE])
      hsFavSet(read.list, read.base)
      return
    }
    const me = d.user_info?.id ? String(d.user_info.id) : null
    if (me && !owner && d[HS_FAV_UNSENT]) {
      const device = hsFavRead(d[HS_FAV_KEY], d[HS_FAV_DEVICE]).list
      if (device.length) return await hsFavMergeDevice(device, me)
      await api.storage.local.remove(HS_FAV_UNSENT)
    }
    const theirs = !!me && !!owner && owner !== me
    if (theirs) await api.storage.local.remove([HS_FAV_KEY, HS_FAV_DEVICE, HS_FAV_UNSENT])
    const read = theirs ? { list: [], base: [] } : hsFavRead(d[HS_FAV_KEY], d[HS_FAV_DEVICE])
    hsFavSet(read.list, read.base)
    if (me && owner !== me) await api.storage.local.set({ [HS_FAV_OWNER]: me })
    // sent only as the account that made it: until this device knows who is signed in, it waits
    if (d[HS_FAV_UNSENT] && !theirs) {
      if (me && owner === me) await hsFavPush()
      return
    }
    await hsFavPull()
  } catch (_) {}
}

/**
 * Another tab (its device store), the worker or the account (a pin made on heatsync.org or another device: the
 * account's copy), changed the list; or someone signed in here.
 */
function hsFavStorageChanged(changes, area) {
  if (area !== 'local') return
  const dev = changes[HS_FAV_DEVICE]
  const copy = changes[HS_FAV_KEY]
  if (dev?.newValue !== undefined) {
    const next = hsFavDevice(dev.newValue)
    if (next) hsFavSet(next.list, next.base)
  } else if (dev || (copy && copy.newValue === undefined)) {
    // taken away (a sign-out): the list goes with it
    hsFavSet([], [])
  }
  // the account's copy, when it is not what this tab already holds, is news from elsewhere
  if (copy?.newValue !== undefined) {
    const met = hsFavMeet(copy.newValue)
    if (met.base !== hsFavBase) hsFavSet(met.list, met.base)
  }
  const tok = changes.auth_token_encrypted || changes.auth_token
  const who = changes.user_info
  const signedIn = tok?.newValue && !tok.oldValue
  const newPerson = who?.newValue?.id && String(who.newValue.id) !== String(who.oldValue?.id || '')
  if (signedIn || newPerson) hsLoadFavorites()
}

let hsFavWatching = false
/** startup: read the list and follow it */
function hsInitFavorites() {
  if (!hsFavWatching) {
    hsFavWatching = true
    cleanup.addListener(api.storage.onChanged, hsFavStorageChanged)
  }
  hsLoadFavorites()
}

/** the overlay entry holding a favorite's picture in one of `maps` (name -> entry), if any */
function hsFavHeld(f, maps) {
  for (const m of maps) {
    const e = m?.get(f.name)
    if (e?.url && hsFavSame(f, e)) return e
  }
  return null
}

/** the overlay's name for where a record's picture is from (its own emotes are 'heatsync') */
const hsFavSource = (f) => (f.provider === 'hs' ? 'heatsync' : f.provider)

// A favorite nothing here holds is drawn from its record, out of reach of every gate that reads the maps: its content
// warning is what the catalog says of it now (asked once a session: a flag can come after the pin), else what it
// carried when pinned. picture -> categories, [] when the catalog has it clean
const hsFavCwNow = new Map()
const hsFavCwAsked = new Set()
const HS_FAV_CW_ASK = new Set(['7tv', 'bttv', 'ffz'])

/** the content warning an away favorite carries, null when none */
function hsFavCw(f) {
  const now = hsFavCwNow.get(hsFavPic(f.url))
  if (now) return now.length ? now : null
  return f.cw || null
}

/** ask the catalog, once a session, what it says of an away favorite; the picker redraws when the answer differs */
function hsFavCwAsk(f) {
  const pic = hsFavPic(f.url)
  if (!HS_FAV_CW_ASK.has(f.provider) || hsFavCwAsked.has(pic) || typeof catalogAsk !== 'function') return
  hsFavCwAsked.add(pic)
  catalogAsk(f.name)
    .then((results) => {
      const hit = (results?.[f.provider] || []).find(
        (e) => e && (String(e.id ?? '') === f.id || (typeof e.url === 'string' && hsFavPic(e.url) === pic)),
      )
      if (!hit) return
      const was = hsFavCw(f)
      hsFavCwNow.set(pic, cwCatsOf(hit) || [])
      if (JSON.stringify(was) !== JSON.stringify(hsFavCw(f)) && typeof markPickerDirty === 'function') markPickerDirty()
    })
    .catch(() => {})
}

/** a favorite nothing here holds, as the picker tile a pick of it draws from */
const hsFavEntry = (f, i) => ({
  url: f.url,
  source: hsFavSource(f),
  state: 'remote',
  // which favorite a click on the tile means: two can share a name
  variant: `fav${i}`,
  zeroWidth: !!f.zeroWidth,
  cwCats: hsFavCw(f),
})

/**
 * The favorites row of the picker, in pin order. One this tab holds is that entry; one it does not
 * is drawn from its record and picked like a search result. A platform's own emote is shown only
 * where it is held: anywhere else it could only go out as text.
 * @param {Array<Map>} maps name -> entry, where the picker looks
 * @returns {Array<[string, object]>}
 */
function hsFavTiles(maps) {
  const out = []
  hsFavList.forEach((f, i) => {
    const held = hsFavHeld(f, maps)
    if (held) out.push([f.name, held])
    else if (!HS_FAV_NATIVE.has(f.provider)) {
      hsFavCwAsk(f)
      out.push([f.name, hsFavEntry(f, i)])
    }
  })
  return out
}

/** the favorites section of the picker: first, and omitted while empty */
function hsFavSection(maps) {
  const emotes = hsFavTiles(maps)
  return emotes.length ? { key: 'favorite', label: t('mc_picker_favorites'), emotes } : null
}

/**
 * The emote behind a picker tile nothing here holds: a search result (mcRemoteEmoteIndex), or a
 * favorite drawn from its record.
 * @returns {{url:string, provider:string, id?:string, zeroWidth?:boolean, cwCats?:string[]|null, season?:string}|undefined}
 */
function hsRemoteTile(name, variant) {
  const found = mcRemoteEmoteIndex.get(variant ? `${name}#${variant}` : name)
  if (found) return found
  const f = /^fav(\d+)$/.test(variant || '') ? hsFavList[Number(variant.slice(3))] : null
  if (f?.name !== name) return undefined
  return { url: f.url, provider: hsFavSource(f), id: f.id, zeroWidth: !!f.zeroWidth, cwCats: hsFavCw(f) }
}

/**
 * The emote a right-click landed on, as the entry a pin keeps: the tab's own copy of it when there
 * is one (a tile draws a sized or still url, the entry has the real one), a search result or an
 * away favorite from its record, an emote on a chat row from the row.
 */
function hsFavTarget({ emoteName, emoteUrl, source, wrapper, targetEl }) {
  const img = targetEl?.closest?.('.hs-mc-picker-emote-wrap')?.querySelector('img')
  if (img?.dataset.state === 'remote') return hsRemoteTile(emoteName, img.dataset.variant) || null
  const hash = wrapper?.dataset?.emoteHash || undefined
  const held = hsFavHeld({ name: emoteName, url: emoteUrl, hash }, [
    viewerPersonalEmotes,
    ...activeTabEmotePools(),
    emoteCache,
  ])
  return held || (wrapper && emoteUrl ? { url: emoteUrl, source, hash } : null)
}

/**
 * The favorites row of an emote's menu: pin it, or unpin it (signed out too: the list stays on this
 * device). None for a picture that cannot be named.
 * @returns {Array} menu items, ending in a separator
 */
function hsFavMenuItems(info) {
  if (!info?.emoteName) return []
  const e = hsFavTarget(info)
  if (!e?.url?.startsWith('https://')) return []
  const name = info.emoteName
  if (hsIsFavorite(name, e))
    return [{ act: 'unpin', label: t('mc_fav_remove'), fn: () => hsToggleFavorite(name, e) }, 'sep']
  return [{ act: 'pin', label: t('mc_fav_add'), fn: () => hsToggleFavorite(name, e) }, 'sep']
}

/**
 * The favorites as the law reads them (offer's `favorites`): each with the key its picture has
 * here. `views` are the law's name -> emote views of what is loaded (room, yours, globals).
 */
function lawFavorites(views) {
  const out = []
  for (const f of hsFavList) {
    let here = null
    for (const v of views) {
      const e = v?.get?.(f.name)
      if (e && hsFavSame(f, e.raw || e)) {
        here = e
        break
      }
    }
    // a view's emote is keyed by picture; an offer's row is the word and the picture
    if (here) out.push({ ...here, key: `${here.key}\n${f.name}` })
    else if (!HS_FAV_NATIVE.has(f.provider)) {
      hsFavCwAsk(f)
      const e = lawCatalogEmote({
        name: f.name,
        url: f.url,
        id: f.id,
        provider: hsFavSource(f),
        zeroWidth: f.zeroWidth,
        cwCats: hsFavCw(f),
      })
      if (e) out.push(e)
    }
  }
  return out
}

// the native twitch / kick page's menu (content.js, the same page and world) offers this row too: one list, one cap,
// never a second store. `info` is hsFavMenuItems's; null for a picture that cannot be named.
if (typeof window !== 'undefined') window.__hsFavKit = { row: (info) => hsFavMenuItems(info)[0] || null }
