// The overlay's end of the law's OFFER (docs/emote-law-map.md R13-R14, shared/emote-law.ts): Tab,
// the `:` list and the Tab list are one ranked list over the room the line is going to: the exact
// name, names you use, the room, yours, globals, not loaded yet, emoji. People are not emotes, so
// they are set into the law's list here, the way the site does it (client/emotes/tab-offer.js).
// A match is what the composer has always been handed ({ name, url, source, type, ... }); `_c` is
// the law's candidate behind it, so a late arrival can be ranked after the cursor.

const LAW_TIER_NO = { room: 0, own: 1, global: 2 }
const LAW_PEOPLE_MAX = 50

/**
 * What an offer reads against: the room the open tab's send reaches first, your sets, the globals.
 * @param {object} [o]
 * @param {Array|null} [o.catalog] law emotes no cache holds yet (lawCatalogEmote)
 * @param {Array|null} [o.emoji]
 * @param {object|null} [o.src] a native page's holdings (lawNativeMatches): its room, not the open tab's
 * @param {object|null} [o.legs] the rooms to read in place of the open tab's (lawWarmChannel)
 */
function lawOfferCtx({ catalog, emoji, src, legs } = {}) {
  const s = src
    ? lawSendCtx({
        legs: { [src.platform]: src.channel },
        mine: src.own,
        globals: src.globals,
        caches: { [src.channel]: src.room },
        picks: null,
        follower: false,
      })
    : lawCtx(legs || lawOpenLegs(), null)
  // a tab with extra channels offers every channel's emotes: the send's first room leads, the rest follow
  const tabRooms = !src && !legs ? lawTabRooms() : null
  if (tabRooms) {
    const all = lawCtx(tabRooms, null).legs
    const lead = s.room || all[0]
    if (lead) s.room = { ...lead, names: all.reduce((a, r) => lawJoin(a, r.names), lead.names) }
  }
  const isBlocked = src ? src.blocked : _hsAcEmoteBlocked
  const frec = loadEmoteFrecency()
  const sv = lawSeason(src ? src.holidayEmotesFirst : getSetting('holidayEmotesFirst'))
  // inventory's `at` reads your whole set, the platform emotes in it too
  const views = [s.room?.names, s.own.inventory, s.globals]
  return {
    room: s.room,
    own: s.own,
    globals: s.globals,
    catalog,
    emoji,
    // your pinned pictures: a platform's own emote only where this room's platform hands it to you
    favorites: lawFavorites([s.room?.names, s.own.inventory, s.room && s.own.native[s.room.platform], s.globals]),
    usage: (n) => frec.get(n) || 0,
    // an emote you blocked, or one hidden from you, is never offered (and the law lets no
    // look-alike of its name in from the catalog)
    blocked: (key) => {
      for (const v of views) {
        const e = v?.at?.(key)
        if (e) return isBlocked(e.name, e.raw)
      }
      return false
    },
    suggestOwn: src ? src.suggestOwn : getSetting('suggestInventoryEmotes') !== false,
    // a native page hands over the setting (it reads ui_settings itself), the overlay reads its own
    ...sv,
    // the season's fetched picture of a name (season-variants.js); none known = the law is handed none
    ...(sv &&
      lawHasVariants(sv.season) && {
        variants: (name) => {
          const v = lawVariantOf(sv.season, name)
          return v ? lawCatalogEmote(v, isBlocked) : null
        },
      }),
  }
}

/** the names the law's browse holds for the room an offer reads (what the season's pictures are asked for) */
function lawRoomNames(src, legs) {
  // @ts-expect-error — multichat global (the law bundle)
  const b = hsEmoteLaw.browse({ ...lawOfferCtx({ src, legs }), favorites: null, blocked: null, suggestOwn: true }, [])
  return b.room.map((c) => c.emote.name)
}

/**
 * A channel's emote set was just built: ask for its season copies now, not at the first offer.
 * @param {string} ch the cache key
 * @param {string} platform twitch | kick | youtube
 */
function lawWarmChannel(ch, platform) {
  if (!ch) return
  lawWarmRoom(getSetting('holidayEmotesFirst'), `${platform}:${ch}`, () => lawRoomNames(null, { [platform]: ch }))
}

/** the setting was turned on: every room whose set is already built is asked for now */
function lawWarmAllRooms() {
  for (const c of config.channels) {
    if (c.twitch) lawWarmChannel(c.twitch, 'twitch')
    if (c.kick) lawWarmChannel(c.kick, 'kick')
    if (c.youtube) lawWarmChannel(lawYtKey(c.youtube), 'youtube')
  }
}

/**
 * a catalog search hit as the law's emote; null when it must never be offered: blocked, or carrying a content warning
 * the viewer has not opted in to (a search answer is not in any map the room's gates read, so it is asked here)
 */
function lawCatalogEmote(it, blocked = _hsAcEmoteBlocked) {
  if (!it?.name || !it.url || blocked(it.name, null)) return null
  const cwCats = Array.isArray(it.cwCats) && it.cwCats.length ? it.cwCats : null
  if (cwCats && hsOwnCwHiddenCat({ cwCats })) return null
  const provider = it.provider || '7tv'
  const id = String(it.id || _acPicKey(it.url))
  const zeroWidth = !!it.zeroWidth
  return {
    key: `${provider}:${id}\n${it.name}`,
    name: it.name,
    provider,
    id,
    url: it.url,
    zeroWidth,
    pop: it.uses || 0,
    // the season's fetched picture of a name says its season (the law's `Emote.season`); a search hit has none
    ...(it.season && { season: it.season }),
    raw: {
      url: it.url,
      source: provider,
      id: it.id,
      zeroWidth,
      ...(it.season && { season: it.season }),
      ...(cwCats && { cwCats }),
    },
  }
}

/** a law candidate as the match the composer inserts */
function lawMatchOf(c) {
  const e = c.emote
  const raw = e.raw || e
  const m =
    c.tier === 'emoji'
      ? raw
      : {
          name: e.name,
          url: raw.url,
          source: raw.source || raw.provider || e.provider,
          id: raw.id,
          hash: raw.hash,
          animated: raw.animated,
          priority: c.match > 1 ? 1 : 0,
          tier: LAW_TIER_NO[c.tier],
          type: 'emote',
          sub: !!raw.subscription,
          zeroWidth: !!raw.zeroWidth,
          ...(c.tier === 'catalog' && { remote: true }),
          ...(c.shadowed && { shadowed: true }),
        }
  m._c = c
  return m
}

const lawMatchKey = (m) => (m._c ? m._c.emote.key : `chatter:${m.name}`)

/** 7tv's "name0": the base emote read as an overlay, offered when no emote is literally named that */
function lawOverlayOf(base) {
  const c = base._c
  const name = `${base.name}0`
  return {
    ...base,
    name,
    _synthOverlay: true,
    _c: { ...c, emote: { ...c.emote, name, key: `${c.emote.key}0`, zeroWidth: true } },
  }
}

const lawByRecency = (a, b) =>
  (a.recencyRank ?? 1e9) - (b.recencyRank ?? 1e9) ||
  a._b - b._b ||
  a.name.length - b.name.length ||
  hsEmoteLaw.cmpCp(a.name, b.name)

/**
 * The room's people for a bare word, inserted as the plain name (no @ was typed, so no ping is
 * forced): recent talkers first, then the closest name, the shortest, a-z.
 */
function lawPeople(q) {
  const out = []
  const recency = getRecencyMap()
  for (const [lower, display] of _ucDisplay) {
    if (!lower.includes(q) || _isBlockedAnyPlat(lower)) continue
    const name = display.replace(/^@/, '')
    out.push({
      name,
      url: null,
      priority: 0,
      type: 'user',
      recencyRank: recency.get(lower),
      _b: hsEmoteLaw.matchBucket(name, q),
    })
  }
  return out.sort(lawByRecency).slice(0, LAW_PEOPLE_MAX)
}

/** `@` typed: people only, recent talkers first */
function lawAtPeople(q) {
  const out = []
  const recency = getRecencyMap()
  const prefetch = []
  for (const username of usernameCache) {
    if (!username) continue
    const userLower = username.toLowerCase()
    // youtube names arrive as "@handle": matched and inserted on the bare name, or '@' + '@handle'
    // would insert '@@'
    const bare = userLower.startsWith('@') ? userLower.slice(1) : userLower
    if (_isBlockedAnyPlat(bare)) continue
    let color = (typeof knownColors !== 'undefined' && knownColors.get(userLower)) || null
    if (!color && _hsUserColorCache.has(userLower)) color = _hsUserColorCache.get(userLower) || null
    if (!color) prefetch.push(bare)
    if (!bare.startsWith(q)) continue
    out.push({
      name: `@${username.replace(/^@/, '')}`,
      url: null,
      priority: 0,
      type: 'user',
      recencyRank: recency.get(bare),
      _b: 1,
    })
  }
  if (prefetch.length) {
    try {
      hsPrefetchUserColors(prefetch.slice(0, 30))
    } catch {}
  }
  return out.sort(lawByRecency)
}

/**
 * The law's list with the people set in, at the two seams the law names (offerSeams): exact names
 * are both kinds (the emote, then the person typed whole), then the names you use and the room's
 * emotes, the other people, the rest. Never by reading tiers: a name you use or pinned keeps its
 * tier and stands ahead of the room.
 */
function lawWithPeople(list, people, seams = { exact: 0, room: 0 }) {
  if (!people?.length) return list
  const exact = people.filter((p) => p._b === 0)
  const rest = people.filter((p) => p._b !== 0)
  return [
    ...list.slice(0, seams.exact),
    ...exact,
    ...list.slice(seams.exact, seams.room),
    ...rest,
    ...list.slice(seams.room),
  ]
}

/** the law's offer without the emotes this room overrides; `exact` and `room` count what is left */
function lawOneCopy(o) {
  const keep = o.list.map((c) => !lawTileHidden(c.emote.name, c.emote.raw))
  const upto = (n) => keep.slice(0, n).filter(Boolean).length
  return { list: o.list.filter((_, i) => keep[i]), exact: upto(o.exact), room: upto(o.room) }
}

/**
 * One Tab cycle's matches for `typed`. With `prev` + `cursor` it is a late arrival (a catalog
 * answer): everything up to the cursor stays where it is, the rest is the fresh ranking minus it.
 */
function lawTabList(
  typed,
  { catalog, emoji, people, prev, cursor = -1, emojiFirst = false, emojiOnly = false, emojiExact = false, src } = {},
) {
  const offered = hsEmoteLaw.offerSeams(typed, {
    ...lawOfferCtx({ catalog, emoji, src }),
    emojiFirst,
    emojiOnly,
    emojiExact,
  })
  // one name = one candidate: a copy this room answers its name with another picture of is not offered
  // (a native page's holdings are its own room's: nothing to drop there). the seams move with the list
  const fresh = src ? offered : lawOneCopy(offered)
  const all = lawWithPeople(fresh.list.map(lawMatchOf), people, fresh)
  if (!prev) return all
  const head = prev.slice(0, cursor + 1)
  const have = new Set(head.map(lawMatchKey))
  // a picture the cursor already passed is not offered again when its other copy arrives (your saved copy
  // under the cursor, then the room's set lands): the law's extendOffer rule
  const passed = (m) =>
    !!m._c &&
    head.some((h) => h._c && h._c.emote.name === m._c.emote.name && hsEmoteLaw.samePicture(h._c.emote, m._c.emote))
  return [...head, ...all.filter((m) => !have.has(lawMatchKey(m)) && !passed(m))]
}

// the picker with nothing typed, after favorites and recents: yours, the room's, the globals by provider
const LAW_BROWSE_ORDER = ['set', 'channel', '7tv', 'bttv', 'ffz', 'twitch', 'kick', 'heatsync']

/**
 * The picker with nothing typed, read by the law's browse over the room the open tab's line goes
 * to: each section most used first, then a-z, in any load order. Every copy of a name keeps its own
 * tile (your KEKW beside the room's: a click pins the picture under it). A blocked emote keeps its
 * tile too: that tile is where it is unblocked. `pools` are the other channel sets the tab covers
 * (a merged tab, a second platform): what the room does not already hold follows it, a-z.
 * @param {Array<Map>} pools name -> entry
 * @param {Record<string,string>} labels section key -> heading
 * @returns {Array<{key:string, label:string, emotes:Array<[string, object]>}>}
 */
function lawBrowseSections(pools, labels) {
  const b = hsEmoteLaw.browse({ ...lawOfferCtx(), favorites: null, blocked: null, suggestOwn: true }, [])
  lawWantVariants(lawSeason(getSetting('holidayEmotesFirst')), '', [], JSON.stringify(lawOpenLegs()), () =>
    b.room.map((c) => c.emote.name),
  )
  const groups = {}
  const have = new Set()
  const file = (key, name, raw) => {
    const pic = `${name}\n${_acPicKey(raw.url)}`
    if (!raw?.url || have.has(pic)) return
    have.add(pic)
    if (!groups[key]) groups[key] = []
    groups[key].push([name, raw])
  }
  // the season's fetched picture of a name (a catalog tile, the only one here) is filed with the plain copy it stands before
  // and picked like a search answer
  const tile = (c) => {
    const r = c.emote.raw
    if (c.tier !== 'catalog') return r
    // @ts-expect-error — emotes.js global
    mcRemoteEmoteIndex.set(`${c.emote.name}#${r.id}`, {
      url: r.url,
      provider: r.source,
      id: r.id,
      zeroWidth: r.zeroWidth,
      ...(r.season && { season: r.season }),
    })
    return {
      source: r.source,
      state: 'remote',
      url: r.url,
      provider: r.source,
      variant: r.id,
      zeroWidth: r.zeroWidth,
      cwCats: r.cwCats || null,
    }
  }
  const home = (list, i, of) => (list[i].tier === 'catalog' ? list[i + 1] && of(list[i + 1]) : of(list[i]))
  b.room.forEach((c, i) => {
    if (home(b.room, i, () => 'channel')) file('channel', c.emote.name, tile(c))
  })
  const more = []
  for (const m of pools || []) for (const [n, e] of m) more.push([n, e])
  more.sort((x, y) => hsEmoteLaw.cmpCp(x[0].toLowerCase(), y[0].toLowerCase()) || hsEmoteLaw.cmpCp(x[0], y[0]))
  for (const [n, e] of more) file('channel', n, e)
  const held = [...b.own, ...b.global]
  const kind = (c) => (c.emote.raw.state === 'owned' ? 'set' : c.emote.raw.source || 'heatsync')
  held.forEach((c, i) => {
    const key = home(held, i, kind)
    if (key) file(key, c.emote.name, tile(c))
  })
  return LAW_BROWSE_ORDER.filter((k) => groups[k]?.length).map((k) => ({
    key: k,
    label: labels[k] || k,
    emotes: groups[k],
  }))
}

/**
 * Whether a picker source chip lets a provider's tile show: its chip is on, or the provider has none.
 * heatsync's own emotes ('heatsync', or the directory's 'hs') are the hs chip.
 * @param {string|undefined} source
 * @param {Set<string>} chips
 */
function lawChipOn(source, chips) {
  const chip = source === 'heatsync' ? 'hs' : source
  return !['7tv', 'bttv', 'ffz', 'hs'].includes(chip ?? '') || chips.has(chip ?? '')
}

/**
 * The picker's search. The law's list leads, so its first tile is what typing the word sends. The
 * law keeps one search result per name and none for a name you already reach (right for Tab, which
 * must not offer a look-alike); the picker is also where a picture is found, so every other picture
 * the search returned follows, in the search's own order.
 * @param {string} typed the query as spelled
 * @param {Array} found provider hits ({ name, url, id, provider, zeroWidth, uses })
 * @param {boolean} exact keep only names equal to the query (any case)
 * @param {Set<string>|null} [chips] the source chips that are ON (7tv/bttv/ffz/hs); a tile whose provider has a chip
 *   that is off is hidden, local or remote, any section. no chip (twitch, kick, youtube, emoji) always shows; null = no chips
 * @param {boolean} [roomOnly] the picker's "here" switch: only what works in this room without a pick (the room's,
 *   the globals, yours); every catalog tile (a search result, a season's fetched picture) is dropped
 * @returns {Array<{name:string, raw:object, remote:boolean, group:string}>} `raw` is the cache's own entry, or
 *   the hit ({ url, source, id, zeroWidth }) when `remote`
 */
function lawPickerSearch(typed, found, exact, chips = null, roomOnly = false) {
  const q = typed.toLowerCase()
  const catalog = []
  for (const it of found) {
    const e = lawCatalogEmote(it)
    if (e) catalog.push(e)
  }
  const out = []
  // one tile per word and picture, whatever size or format the picture came in
  const have = new Set()
  const add = (e, remote, group) => {
    const pic = `${e.name}\n${_acPicKey(e.raw.url)}`
    if (have.has(pic) || (exact && e.name.toLowerCase() !== q) || lawTileHidden(e.name, e.raw)) return
    if (roomOnly && remote) return
    if (chips && !lawChipOn(e.raw.source, chips)) return
    have.add(pic)
    out.push({ name: e.name, raw: e.raw, remote, group })
  }
  // @ts-expect-error — multichat global (the law bundle)
  const offered = hsEmoteLaw.offer(typed, lawOfferCtx({ catalog }))
  lawWantVariants(
    lawSeason(getSetting('holidayEmotesFirst')),
    typed,
    offered.map((c) => ({ name: c.emote.name, _c: c })),
    JSON.stringify(lawOpenLegs()),
    () => [],
  )
  // the section each tile files under, as the untyped picker files it (lawBrowseSections): the room's, yours, or its
  // provider's. a season's fetched picture (a catalog tile standing before the copy it replaces) files with that copy
  const kind = (c) =>
    c.tier === 'room' ? 'channel' : c.emote.raw.state === 'owned' ? 'set' : c.emote.raw.source || 'heatsync'
  offered.forEach((c, i) => {
    const next = offered[i + 1]
    const home = c.tier === 'catalog' && next && next.tier !== 'catalog' && next.emote.name === c.emote.name ? next : c
    add(c.emote, c.tier === 'catalog', kind(home))
  })
  for (const e of catalog) add(e, true, e.raw.source || 'heatsync')
  return out
}

/**
 * The typed search drawn in sections, so what is already the room's reads apart from what is only a search
 * result: the same sections and order as the untyped picker (LAW_BROWSE_ORDER), except that the section of the
 * law's first tile leads, which keeps that tile first, the one typing the word sends.
 * @param {Array<{group:string, pair:[string, object]}>} entries lawPickerSearch's tiles, in its order
 * @param {Record<string,string>} labels section key -> heading
 * @returns {Array<{key:string, label:string, emotes:Array<[string, object]>}>}
 */
function lawSearchSections(entries, labels) {
  const groups = {}
  for (const e of entries) (groups[e.group] ||= []).push(e.pair)
  const order = [entries[0]?.group, ...LAW_BROWSE_ORDER, ...Object.keys(groups)]
  return order
    .filter((k, i) => k && groups[k] && order.indexOf(k) === i)
    .map((k) => ({ key: k, label: labels[k] || k, emotes: groups[k] }))
}

/**
 * What Tab, the `:` list and the Tab list offer for the word under the caret.
 * `@word` = people only. `:word` = emotes and emoji. A bare word = emotes with the room's people.
 * @param {string} search the word as typed
 * @param {{catalog?:Array, baseCatalog?:Array|null, prev?:Array, cursor?:number}} [more] a late arrival, see lawTabList
 * @param {object} [src] a native page's holdings (lawNativeMatches); none = the open tab's room
 */
function findEmoteMatches(search, more, src) {
  // an ffz-style modifier token ("w!") never completes, even when an emote is literally named that
  if (hsModClassify(search, { allowPrefix: false }).kind === 'modifier') return []
  const isUserSearch = search.startsWith('@')
  // a colon and one character (":3", ":D") is a word, as the `:` list reads it (it opens at two): read as a search
  // for "3", Tab put "<3" in for a ":3" the whispers tab holds none of
  const isColonSearch = !isUserSearch && search.length > 2 && search.startsWith(':')
  const term = isUserSearch || isColonSearch ? search.slice(1) : search
  const q = term.toLowerCase()
  if (isUserSearch) return src ? [] : lawAtPeople(q)
  if (!q) return []

  let emoji = null
  if (isColonSearch && typeof EMOJI_DATA !== 'undefined') {
    emoji = []
    for (const entry of EMOJI_DATA) {
      if (!entry.name.includes(q)) continue
      const name = `:${entry.name}:`
      emoji.push({
        key: `emoji:${entry.name}`,
        // the law matches the bare word typed after the colon, so `:cat` names the emoji `cat`
        name: entry.name,
        provider: 'emoji',
        id: entry.name,
        raw: { name, url: null, priority: entry.name.startsWith(q) ? 0 : 1, type: 'emoji', emoji: entry.emoji },
      })
    }
  }
  // "`:` list shows": emoji first and emoji only are the `:` list's own; Tab and the Tab list never ask for them.
  // emoji first is the default; a value this build does not know is emotes first
  const order = isColonSearch && !src ? getSetting('colonListOrder') : null
  const emojiFirst = isColonSearch && (src ? !!src.emojiFirst : order === 'emoji')
  const emojiOnly = isColonSearch && (src ? !!src.emojiOnly : order === 'emojiOnly')
  // a native box keeps its own recent-talker lead (people are not emotes); the emotes are this list
  const people = isColonSearch || src ? null : lawPeople(q)
  // an emoji named exactly what was typed leads the `:` list too (emojiExact); Tab never asks
  const list = lawTabList(term, { ...more, emoji, emojiFirst, emojiOnly, emojiExact: isColonSearch, people, src })
  // a late answer re-offers (lawFoldVariants), it does not ask again
  if (!more?.prev) {
    const sv = lawSeason(src ? src.holidayEmotesFirst : getSetting('holidayEmotesFirst'))
    if (sv)
      lawWantVariants(sv, term, list, src ? `${src.platform}:${src.channel}` : JSON.stringify(lawOpenLegs()), () =>
        lawRoomNames(src),
      )
  }
  // "TriHard0" + Tab confirms TriHard as an overlay though nothing is named TriHard0; an emote that
  // IS literally named that is standalone and is already in the list
  const isEmote = (m, n) => m.type === 'emote' && m.name.toLowerCase() === n
  // a base only the catalog has arrives late (`more.baseCatalog`, the catalog's answer for the word without its 0): the
  // overlay joins right after the cursor, so nothing the user has passed moves
  if (
    (!more?.prev || more.baseCatalog) &&
    !isColonSearch &&
    q.length > 2 &&
    q.endsWith('0') &&
    !list.some((m) => isEmote(m, q))
  ) {
    const baseQ = q.slice(0, -1)
    const base = lawTabList(term.slice(0, -1), { src, catalog: more?.baseCatalog }).find((m) => isEmote(m, baseQ))
    if (base) list.splice(Math.max(0, (more?.cursor ?? -1) + 1), 0, lawOverlayOf(base))
  }
  return list
}

/**
 * Twitch's and kick's own boxes (heatsync chat off: nothing else of this file runs there) ask the
 * same list over what their page holds. `src` is the page's channel, the one that box sends to:
 * { platform, channel, room, own, globals } (name -> entry maps), `blocked(name, raw)`,
 * `suggestOwn`, `emojiFirst` / `emojiOnly` (the `:` list's setting; Tab never passes it). The answer is the
 * overlay's own match list (`_c` is the law's candidate behind each).
 */
function lawNativeMatches(search, src) {
  hsInitFavorites()
  return findEmoteMatches(search, undefined, src)
}

/** a native page's room set is in: its season copies are asked for before the first Tab (lawWarmRoom) */
function lawWarmNative(src) {
  hsInitFavorites()
  lawWarmRoom(src.holidayEmotesFirst, `${src.platform}:${src.channel}`, () => lawRoomNames(src))
}
if (typeof window !== 'undefined') {
  window.heatsyncLawOffer = lawNativeMatches
  window.heatsyncLawWarm = lawWarmNative
}
