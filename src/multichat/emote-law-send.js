// The overlay's end of the law's SEND (docs/emote-law-map.md, shared/emote-law.ts): what a line
// ships. The law reads { key, name, provider, id } emotes, the overlay's maps hold { url, source,
// hash } entries, so a send normalizes what it needs once (a send is rare; a row is not): the
// room of each leg, your own sets, the globals and the box's picks.

const LAW_KICK_ID = /files\.kick\.com\/emotes\/(\d+)\//
const LAW_PROVIDER = { heatsync: 'hs', inventory: 'hs' }

/**
 * What an emote kept on this device adds to its inventory row (src/lib/emote-list-store.js): `device` says whose it is, and
 * `real` is the picture's own name when the word is your private alias (the law ships the real one, never the alias).
 */
function hsDeviceFields(e) {
  return e?.device ? { device: e.device, ...(e.real ? { real: e.real } : null) } : null
}

/**
 * an overlay entry as the law's emote (the picture is `provider:id`). `raw` is the overlay's own
 * entry, so what the composer draws is the very object the caches hold (its state, its variants).
 */
function lawEmote(name, e) {
  const p = e.provider || e.source
  const provider = LAW_PROVIDER[p] || p || 'hs'
  const id = String(e.id || (provider === 'kick' && LAW_KICK_ID.exec(e.url || '')?.[1]) || e.hash || e.url || name)
  // `pic` and `hash` are how the law tells two entries are one picture (shared/emote-mark.ts samePicture):
  // the picture whatever its size, format or host, and the same upload under any host
  return {
    ...e,
    key: `${provider}:${id}`,
    name: e.name || name,
    provider,
    id,
    ...(e.url && { pic: _acPicKey(e.url) }),
    ...(e.hash && { hash: String(e.hash) }),
    raw: e,
  }
}

/**
 * The season in force, or null: the setting `holidayEmotesFirst` is on and the device's local month
 * is a season's (shared/emote-seasons.ts). The law never reads a clock, so this is its one source.
 * @param {unknown} on
 * @returns {{season: 'christmas'|'halloween'}|null} the ctx field to spread, or nothing
 */
function lawSeason(on) {
  // @ts-expect-error — multichat global (the law bundle)
  const season = on === true ? hsEmoteLaw.seasonOf(new Date().getMonth() + 1) : null
  return season ? { season } : null
}

const LAW_NO_NAMES = new Map()
const LAW_ALL = new WeakMap()
/**
 * One of the overlay's maps as the law's emotes, for the walks an offer makes. Built once and kept
 * until the map really changes: same size and every name still holding the very entry it held. A
 * picture swapped under an old name is a change, and Tab pins the picture it shows, so a kept list
 * that missed the swap would ship the old one.
 */
function lawAll(map) {
  let c = LAW_ALL.get(map)
  let same = c?.size === map.size
  if (same) {
    for (const e of c.list) {
      if (map.get(e.name) !== e.raw) {
        same = false
        break
      }
    }
  }
  if (!same) {
    const list = []
    const byKey = new Map()
    for (const [n, raw] of map) {
      const e = lawEmote(n, raw)
      e.name = n
      // an offer's row is the word and the picture: one picture a second set files under another
      // name is its own row, the same word and picture in two sets is one
      e.key = `${e.key}\n${n}`
      list.push(e)
      byKey.set(e.key, e)
    }
    c = { size: map.size, list, byKey }
    LAW_ALL.set(map, c)
  }
  return c
}

/**
 * A name -> law-emote view over one of the overlay's maps. Nothing is copied: a lookup reads the
 * live map, so a set that changed a moment ago (an add, a swap, a 7tv event) is already the answer,
 * and asking per typed word costs one `get`. A send only calls `get` and reads `size`; an offer
 * walks `values()` and asks `at(key)` for the entry behind a picture.
 */
function lawView(map, only) {
  if (!map?.size) return LAW_NO_NAMES
  // `at` runs once per candidate of an offer, and checking the kept list against the whole map on each was a pass
  // over the map per emote (a first Tab on a room of a few thousand took a tenth of a second or more). A walk
  // (`values`) checks it and the lookups after it read that list: a view is made for one offer or one send
  let all = null
  return {
    size: map.size,
    get(n) {
      const e = map.get(n)
      return e && (!only || only(e)) ? lawEmote(n, e) : undefined
    },
    *values() {
      all = lawAll(map)
      for (const e of all.list) if (!only || only(e.raw)) yield e
    },
    at: (key) => (all ||= lawAll(map)).byKey.get(key),
  }
}

// A twitch room's FOLLOWER emotes: yours to use in that one room while you follow the streamer. They are
// the signed-in viewer's own twitch emotes scoped to the room (the law's own.native.twitch, widened for
// that room below), so they are never in viewerPersonalEmotes: no other room offers or
// ships them, and a word that is theirs elsewhere is plain text. Asked of the service worker once per
// room on first use (it keeps the server's answer 5 minutes); signed out answers nothing.

const FOLLOWER_HELD_MS = 5 * 60 * 1000
const FOLLOWER_HELD_MAX = 200
// channel (lowercase) -> { at, map: name -> entry } | { at, map: null, asking: true }
const followerHeld = new Map()
// bumped when a room's list changes: the picker's built-for key reads it
let followerRev = 0

/** a name -> entry Map of this room's follower emotes, or null when none are known yet */
function followerEmotesOf(channel) {
  const ch = String(channel || '').toLowerCase()
  if (!ch) return null
  const held = followerHeld.get(ch)
  if (held && (held.asking || Date.now() - held.at < FOLLOWER_HELD_MS)) return held.map
  if (typeof browser === 'undefined' || !browser?.runtime?.sendMessage) return held?.map || null
  if (!held && followerHeld.size >= FOLLOWER_HELD_MAX) followerHeld.delete(followerHeld.keys().next().value)
  followerHeld.set(ch, { at: Date.now(), map: held?.map || null, asking: true })
  Promise.resolve(browser.runtime.sendMessage({ type: 'follower_emotes', login: ch }))
    .then((r) => {
      const list = Array.isArray(r?.emotes) ? r.emotes : []
      let map = null
      if (list.length) {
        map = new Map()
        for (const e of list) {
          if (e?.name && e.url && !map.has(e.name)) {
            map.set(e.name, { url: e.url, source: 'twitch', state: 'owned', hash: e.hash || undefined, follower: true })
          }
        }
      }
      const changed =
        (map?.size || 0) !== (held?.map?.size || 0) ||
        (map && [...map.keys()].some((n) => held?.map?.get(n)?.url !== map.get(n).url))
      followerHeld.set(ch, { at: Date.now(), map })
      if (changed) {
        followerRev++
        // the picker was built without them: rebuilt at the next idle, or when it next opens
        if (typeof markPickerDirty === 'function') markPickerDirty()
        // @ts-expect-error — a bundle-scope function of emotes.js, absent in a rig that loads this file alone
        if (typeof prebuildPickerIdle === 'function') prebuildPickerIdle()
      }
    })
    .catch(() => followerHeld.set(ch, { at: Date.now(), map: held?.map || null }))
  return held?.map || null
}

/** two law views as one, `a` first: a name `a` holds is never answered by `b`. Nothing is copied. */
function lawJoin(a, b) {
  if (!b?.size) return a
  return {
    size: a.size + b.size,
    get: (n) => a.get(n) ?? b.get(n),
    *values() {
      yield* a.values()
      for (const e of b.values()) if (!a.get(e.name)) yield e
    },
    at: (key) => a.at?.(key) ?? b.at?.(key),
  }
}

/**
 * Everything a send reads against.
 * @param {object} p
 * @param {{twitch?:string|string[],kick?:string|string[],youtube?:string|string[]}} p.legs the cache key of each platform this send reaches, in send order (a tab sending to
 *   several channels of one platform names them all: each is its own room)
 * @param {Map} p.mine        your own set (inventory + the platform emotes you can use)
 * @param {Map} p.globals
 * @param {object} p.caches   channel caches by key
 * @param {{picked:Map,remote:Map}|null} p.picks this box's picks
 * @param {boolean} [p.follower] the twitch room's follower emotes join yours (the overlay; a native page has twitch's own)
 */
function lawSendCtx({ legs, mine, globals, caches, picks, follower = true }) {
  const rooms = []
  for (const platform of ['twitch', 'kick', 'youtube']) {
    for (const key of [legs?.[platform]].flat()) {
      if (!key) continue
      // the room of THIS platform inside the channel's set: a kick leg never ships twitch's emote
      const set = channelRoomNames(caches[key] || caches[String(key).toLowerCase()], platform)
      rooms.push({ platform, channel: key, loaded: !!set, names: lawView(set) })
    }
  }
  const held = picks && (picks.picked.size || picks.remote.size) ? new Map([...picks.remote, ...picks.picked]) : null
  // a pick of one of your saved emotes is that entry: its alias travels with it, so the line ships the picture's own name
  // (law v9) however the word reached the box
  if (held && mine?.size) {
    for (const [name, ref] of held) {
      const own = mine.get(name)
      if (own?.real && !ref.real && ref.url && _acPicKey(own.url) === _acPicKey(ref.url))
        held.set(name, { ...ref, real: own.real, device: own.device })
    }
  }
  return {
    room: rooms[0] || null,
    legs: rooms,
    own: {
      inventory: lawView(mine, (e) => e.source !== 'twitch' && e.source !== 'kick'),
      personal: LAW_NO_NAMES,
      native: {
        // a twitch room's follower emotes are yours in that room alone (followerEmotesOf)
        twitch: lawJoin(
          lawView(mine, (e) => e.source === 'twitch'),
          follower ? lawView(followerEmotesOf([legs?.twitch].flat()[0])) : null,
        ),
        kick: lawView(mine, (e) => e.source === 'kick'),
      },
    },
    globals: lawView(globals),
    picks: held ? lawView(held) : null,
    fold: false,
  }
}

/** the composer: the one box a chat line is written in */
const lawBox = () => document.getElementById('hs-mc-input')

/**
 * The room of each platform a send from the open tab reaches, by cache key: the same resolution
 * the send makes (composerLegs), so the chip is judged against the room the line will go to.
 */
function lawOpenLegs() {
  return lawRoomlessLine() ? {} : lawTabLegs()
}

/**
 * A /w, /dm or /r line goes to a person, not a room: no room's emote is offered, drawn in the box or
 * shipped for it, whatever tab it was typed in (the law's "no room, no room rule"). Offering the open
 * tab's own `oh` for a whisper the row then drew from yours was a different picture sent than tabbed.
 */
function lawRoomlessLine() {
  const box = lawBox()
  if (!box || (box.value ?? box.textContent)?.[0] !== '/') return false
  return ['w', 'dm', 'r'].includes(resolveSlashCmd(getInputText())?.cmd)
}

/** the rooms of the open tab: the send's own resolution of where a line typed there goes */
function lawTabLegs() {
  let ch = null
  if (currentTab === 'live') {
    const live = String(getLiveChannel() || '')
    const lower = live.toLowerCase()
    ch = lower
      ? config.channels.find((c) => c.twitch?.toLowerCase() === lower || c.kick?.toLowerCase() === lower) || null
      : null
    if (!ch) {
      return {
        twitch: hostPlatform === 'twitch' ? live : '',
        kick: hostPlatform === 'kick' ? live : '',
        youtube: hostPlatform === 'yt' ? live : '',
      }
    }
  } else {
    ch = config.channels.find((c) => c.id === currentTab) || null
  }
  if (!ch) return {}
  const st = sendLegsOf(ch, replyLegOf(replyState))
  // a tab with extra channels: every channel the line goes to is a room of its own
  if (ch.more?.length) return tabSendRooms(tabPickSendLegs(ch, st))
  return {
    twitch: ch.twitch && st.twitch ? ch.twitch : '',
    kick: ch.kick && st.kick ? ch.kick : '',
    youtube: ch.youtube && st.youtube ? lawYtKey(ch.youtube) : '',
  }
}

/**
 * Every channel of the open tab, joined legs all on: what Tab reads when the tab holds extra channels (an offer
 * reads the whole tab, the send still goes only where the strip says). null for a tab with no extras.
 */
function lawTabRooms() {
  const ch = currentTab === 'live' ? null : config.channels.find((c) => c.id === currentTab)
  if (!ch?.more?.length) return null
  return tabSendRooms(tabPickSendLegs(ch, tabJoinedLegs(ch)))
}

/** the cache key of a youtube room: its @handle, filed with or without the @ */
function lawYtKey(url) {
  const h = typeof url === 'string' ? url.match(/\/@([^/?]+)/)?.[1] : null
  if (!h) return ''
  return channelEmoteCaches[`@${h}`] ? `@${h}` : h
}

/**
 * A Tab step, a picker tile or a clicked emote is this message's pick of that name (send rule 1):
 * filed on the composer's own draft, so it dies with the message and never reaches another.
 * @param {string} name
 * @param {{url?:string, source?:string, provider?:string, id?:string, hash?:string, zeroWidth?:boolean, animated?:boolean, season?:string, _c?:any}} e
 */
function lawPin(name, e) {
  const box = lawBox()
  if (!box || !name || !e?.url) return
  // refOf (inside the pin) keeps only what is really there: a hash, a string id, a boolean animated
  const { url, zeroWidth, hash, id, animated } = e
  // a pick of the season's own picture says its season: a line brought back later reads it (hsSentHistoryPicks)
  const season = e.season || e._c?.emote?.season
  pinPickedEmote(
    {
      name,
      url,
      provider: e.provider || e.source,
      zeroWidth,
      hash,
      id,
      animated,
      // the plain copy it stood beside rides on the pick, as the site's does (lawFilePlain files it for the send)
      ...(season && { season, plain: lawPlainOf({ name, url }) }),
    },
    box,
  )
  followPicks()
}

// One draft, one meaning per name: a line carries one ref per name, so a pick answers every copy
// of its name in the line. A chip drawn before the pick kept its old picture: the box showed two
// pictures of one name, and the line shipped the older one for both. The box is read again once
// the step that pinned (or put a name back) has drawn its own chip.
const followPicks = () => queueMicrotask(rereadInputChips)

/**
 * A draft's picks as the send reads them now: a season's own picture taken while its season was in force is a
 * pick only while it still is (a box left open over new year's midnight sends the plain word). The draft is
 * never touched and nothing is saved or dropped; a copy is made only when a pick has died.
 * @param {any} picks
 */
const lawLivePicks = (picks) => {
  const dead = (e) => e.season && e.season !== lawSeason(getSetting('holidayEmotesFirst'))?.season
  const live = (m) => (m && [...m.values()].some(dead) ? new Map([...m].filter(([, e]) => !dead(e))) : m)
  return picks && { ...picks, picked: live(picks.picked), remote: live(picks.remote) }
}

/** lawSendCtx over the overlay's own sets: your emotes, the globals, every channel's */
const lawCtx = (legs, picks) =>
  lawSendCtx({
    legs,
    mine: viewerPersonalEmotes,
    globals: emoteCache,
    caches: channelEmoteCaches,
    picks: lawLivePicks(picks),
  })

/**
 * The picture a word is in the open tab's room: what typing it sends, no picks. One name = one
 * picture = one tile: a tile whose picture is not that one is never offered (picker, Tab), so a
 * click can never pin a picture the room would override. Read per microtask, like the law ctx.
 */
let tileCtx = null
const lawTileCtx = () =>
  (tileCtx ||=
    (queueMicrotask(() => (tileCtx = null)),
    { ...lawCtx(lawOpenLegs(), null), ...lawSeason(getSetting('holidayEmotesFirst')) }))

/**
 * What a picker tile (or a Tab candidate) says if sent from the open tab: who sees it (`mark`, `kind`,
 * `as`), the tier it sits in once the room has answered, and whether it is offered at all. One name =
 * one picture = one tile: a tile whose picture is not the room's answer for its name is not offered.
 * The rule is the law's (shared/emote-mark.ts tileSays: one function, vectors, four clients); this only
 * hands it the overlay's entry as the law's emote.
 * @param {string} name
 * @param {object} e the overlay's entry
 * @param {string} tier where the tile sits (room, own, global, catalog)
 * @returns {{offered:boolean, mark:string, kind:string, as:string, tier:string}}
 */
const lawTileSays = (name, e, tier) => hsEmoteLaw.tileSays(lawTileCtx(), lawEmote(name, e), tier)

/** true = this room answers `name` with another picture than `e`'s: the tile is not drawn here */
const lawTileHidden = (name, e) => !!e?.url && !lawTileSays(name, e, 'global').offered

/**
 * Where an inventory row's picture is drawn from. A twitch emote the viewer may use (the server's
 * get-user-emotes rows: subscriptions, bits tiers, follower, turbo, carried as `subscription`) is
 * twitch's own: twitch draws that word for every twitch viewer, so the row is `twitch`, never an
 * upload of theirs. A saved copy of the same picture (id at any size or theme) under the entitled
 * word is that emote too; the same picture under another word is not (twitch would show the bare
 * word), nor is one they are not entitled to.
 * @param {{name?:string,url?:string,subscription?:boolean}[]} rows the whole list, entitlement included
 * @returns {(e:{name?:string,url?:string,subscription?:boolean}) => 'twitch'|'heatsync'}
 */
const _TWITCH_PIC_ID = /^https:\/\/static-cdn\.jtvnw\.net\/emoticons\/v2\/([^/?#]+)\//
function inventorySourceOf(rows) {
  const idOf = (u) => _TWITCH_PIC_ID.exec(u || '')?.[1] || ''
  const entitled = new Map()
  for (const e of rows) if (e?.subscription && idOf(e.url)) entitled.set(idOf(e.url), e.name)
  return (e) => (e.subscription || (idOf(e.url) && entitled.get(idOf(e.url)) === e.name) ? 'twitch' : 'heatsync')
}

/** a pick as an overlay entry, for a picture no cache holds (a catalog hit) */
const LAW_SOURCE = { hs: 'heatsync' }
function lawPickEntry(e) {
  return {
    url: e.url,
    source: LAW_SOURCE[e.provider] || e.provider || 'heatsync',
    state: 'global',
    zeroWidth: !!e.zeroWidth,
    ...(e.hash ? { hash: e.hash } : {}),
  }
}

/**
 * What a word draws in the composer: the answer a send from the open tab would give (the law's
 * sendWord), so the chip, what ships and your own row are one answer.
 * @param {string} word as typed
 * @param {object|null} [legs] default: the open tab's
 * @returns {{e:object, overlay:boolean, key:string, from:string}|null} `e` is the overlay's own entry
 */
function lawChip(word, legs) {
  const hit = hsEmoteLaw.sendWord(word, lawCtx(legs || lawOpenLegs(), draftPicks(lawBox())))
  if (!hit) return null
  const e = hit.emote
  // a pick is a bare record: draw the cache's own entry when it is that very picture, else the pick
  const own = e.raw && e.raw.state ? e.raw : lawPickEntry(e)
  return { e: own, overlay: hit.overlay, key: hit.key, from: hit.from }
}

/**
 * What a chat line ships, from the law: the text each leg receives and the refs that travel with
 * it. `legs` names the cache key of each platform reached; `box` is the input the line was typed in.
 * A ref carries only what is true of the picture: the provider's own id (never the key the law made
 * up for an entry that holds none) and a hash only for a copy you own, since a hash is how the
 * server checks "the sender owns this". `picked` names the refs that are this message's picks: the
 * ones your own row cannot read back from the room or your set, so the echo is handed them. `used`
 * is every emote the line carries, by name and picture: what a send counts as used (lawNoteSent).
 * `chosen` is the picks a recall of this line brings back (sent-history.js).
 * @returns {{sent:string, wire:object, legWire:Record<string,string>, refs:object|undefined, picked:string[]|undefined, used:Array<{name:string,url:string}>, chosen:Array<[string, object]>|undefined, draft:object}}
 */
function lawShip(text, legs, box) {
  const held = draftPicks(box)
  let ctx = lawCtx(legs, held)
  // Enter ships what the box shows. A chip is drawn by this same answer and read again when the
  // tab or its emotes change, but whatever a chip still shows as the line leaves is what goes
  // out, as this line's own pick. Read here alone: it never joins the draft, so nothing is added
  // to your set and nothing is remembered with the line. A dashed box shows no picture (an emote
  // you blocked, which may ship nothing at all): it is left to the send.
  let shown
  for (const img of box?.querySelectorAll?.('img.hs-input-emote') || []) {
    const d = img.dataset
    if (!d.hsUrl || d.hsInputBlocked === '1') continue
    if (hsEmoteLaw.sendWord(d.emoteName, ctx)?.emote.url === d.hsUrl) continue
    const name = d.hsKey || d.emoteName
    ;(shown ||= new Map(held.picked)).set(name, {
      name,
      url: d.hsUrl,
      provider: d.source,
      hash: d.hsHash,
      zeroWidth: d.zeroWidth === '1',
    })
  }
  if (shown) ctx = lawCtx(legs, { picked: shown, remote: held.remote })
  const sent = hsEmoteLaw.sendLine(text, ctx)
  // what each shipped name answered when it was TYPED: a rewritten word is filed under the picture's own name, and where
  // the line holds a pick or a saved emote it is that word's answer, not the shipped name's, that says how it got here
  const answers = new Map()
  const was = text.match(/\S+/g) || []
  const now = (sent.sent || text).match(/\S+/g) || []
  was.forEach((w, i) => {
    const hit = hsEmoteLaw.sendWord(w, ctx)
    const out = now[i] ?? w
    const name = hit?.overlay && out.endsWith('0') ? out.slice(0, -1) : out
    if (hit && !answers.has(name)) answers.set(name, hit)
  })
  // a name can be anything, __proto__ included: file a ref by definition, never by `=`
  let refs
  let picked
  for (const k in sent.refs) {
    const e = sent.refs[k]
    const from = (answers.get(k) ?? hsEmoteLaw.sendWord(k, ctx))?.from
    // a saved emote with a private name reaches a reader as a pick (its echo draws it: no set of yours holds the real name); with
    // no account every saved word is one (a reader holds none of yours, the ticket carries it)
    const device = e.raw?.device
    if (from === 'pick' || (device && (e.raw.real || hsSignedOutKnown()))) (picked ||= []).push(k)
    const yours = viewerPersonalEmotes.get(k)
    const hash = yours?.hash && yours.url === e.url ? yours.hash : device ? e.raw.hash : undefined
    refs ||= {}
    Object.defineProperty(refs, k, {
      // the row and the wire speak the overlay's own source names ('heatsync'), not the law's ('hs')
      value: refOf({
        ...e,
        // a private name never travels: the ref is the picture's own
        ...(e.raw?.real ? { name: k } : null),
        provider: e.raw?.provider || e.raw?.source || e.provider,
        hash,
        id: e.raw?.id,
      }),
      enumerable: true,
      writable: true,
      configurable: true,
    })
  }
  // the usage ranks the names you typed (a rewritten word and its alias are one use of the one you typed)
  const used = []
  for (const name of sent.used || []) {
    const hit = hsEmoteLaw.sendWord(name, ctx)
    if (hit?.emote.url) used.push({ name, url: hit.emote.url })
  }
  // the copies you chose: a pick that changed what its word sends. A Tab that took the room's own
  // emote is no choice, and kept with the line it would ship this room's emote in the next one.
  // [name, ref] rows, a catalog pick and a pin of one name both (the pin last: it is the final word)
  const draft = picked && draftPicks(box)
  const plain = { ...ctx, picks: null }
  const words = new Set(text.split(/\s+/))
  const chosen =
    draft &&
    [...draft.remote, ...draft.picked].filter(
      ([k, e]) => (words.has(k) || words.has(`${k}0`)) && hsEmoteLaw.sendWord(k, plain)?.emote.url !== e.url,
    )
  // draft: the picks this line shipped with, so the same line can be shipped again after the box is clear (a handoff to
  // the next leg when the first answers "not logged in")
  return {
    // the text that ships: the typed text with each private name written as the picture's own (law v9)
    sent: sent.sent ?? text,
    wire: sent.wire,
    legWire: sent.legWire,
    refs,
    picked,
    used,
    chosen,
    draft: { picked: shown ?? held.picked, remote: held.remote },
  }
}

/**
 * The box writes to another tab now, or this tab's emotes changed: each chip is read again by
 * the answer a send from here gives (lawChip, through createInputEmoteImg). A pick answers
 * itself and stays; any other chip takes this room's picture, or is text again where it is no
 * emote here. The box kept the last tab's picture while the line shipped this tab's emote of
 * the name. Plain words are left alone: as you type, only Tab and your own set draw.
 */
function rereadInputChips() {
  const input = document.getElementById('hs-mc-input')
  if (!input?.isContentEditable) return
  for (const img of input.querySelectorAll('img.hs-input-emote')) {
    // the second picture of a stack already put back as words
    if (!img.isConnected) continue
    if (createInputEmoteImg(img.dataset.emoteName || '')?.src === img.src) continue
    // back to its words (a stack whole, modifiers kept), and those words drawn as they are here
    const chip = img.closest('.hs-input-stack') || img
    const words = document.createTextNode(chipToText(chip) || '')
    // a caret right behind the chip (no text between) fell in front of what replaced it, and the
    // next Backspace ate the space before the emote: it is put back behind
    const sel = getSelection()
    const box = chip.parentNode
    const next = chip.nextSibling
    const behind = sel?.isCollapsed && sel.anchorNode === box && box.childNodes[sel.anchorOffset - 1] === chip
    chip.replaceWith(words)
    imagifyValidWordsInTextNode(words)
    if (behind) sel.collapse(box, next ? [...box.childNodes].indexOf(next) : box.childNodes.length)
  }
}

// The picture a box chip shows, named on the chip itself: its url, its hash where it has one, and
// the name it is filed under when that is not the word typed (an overlay typed as name0 is its
// base name's emote). Every writer of a chip's picture passes here, so a reused chip (a Tab step)
// never keeps the last picture's identity.
function hsChipIs(img, url, hash, key) {
  const d = img.dataset
  d.hsUrl = url
  if (hash) d.hsHash = hash
  else delete d.hsHash
  if (key && key !== d.emoteName) d.hsKey = key
  else delete d.hsKey
}

// What a right-clicked emote is to you, judged at the click. Yours = this exact emote, not the
// name: another chatter's channel W under a W you own is blocked, never a removal of yours (rule
// 10). A box chip is judged as it stands now: the room's picture under a name you own is not yours
// (its chip read 'owned' and the right-click removed YOUR copy), and your own copy put in by Tab
// (a chip with no state of its own) is.
function emoteClickState(info, hash) {
  let state = info.state
  if (state !== 'blocked' && (info.wrapper || info.chip)) {
    const mine = isViewerEmoteUrl(info.emoteName, info.emoteUrl, hash)
    if (mine ? info.chip : state === 'owned') state = mine ? 'owned' : 'global'
  }
  return state
}

/** a line's refs in the shape the server stores ({p,id,a}); undefined when none of them can be stored */
function lawStored(refs) {
  if (!refs) return undefined
  const out = normalizeEmoteRefsForSend(refs)
  for (const _ in out) return out
  return undefined
}
