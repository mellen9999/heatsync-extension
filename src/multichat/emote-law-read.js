// The overlay's end of the emote law (docs/emote-law-map.md, shared/emote-law.ts): which emote is
// this word on a chat row. processEmotes owns the markup, overlays and sizes; this owns only the
// answer, from the law, over the maps the overlay already holds.
//
// The law reads name -> emote maps. The overlay's maps are those (the channel's, the globals, a
// sender's set), so nothing is rebuilt per row: a view over a set only filters what a lookup may
// return (the inventory-time gate), the way the site's client/emotes/law.js sorts its maps once.

const LAW_NONE = new Map()

/** a sender's set as two law tiers: 7tv/bttv personal sets read above the room, everything else
 *  they hold (their heatsync emotes, natives) below it. `gate` is the time window they owned it. */
function lawSenderViews(set, named, gate) {
  const mine = (n, personal) => {
    const e = gate(set?.get(n))
    return e && (e.personal === true) === personal ? e : undefined
  }
  const size = (set?.size || 0) + (named?.size || 0)
  return {
    personal: { size, get: (n) => mine(n, true) },
    // a server name-match (hsEmotes) is the sender's emote, never a pick: it reads below the room
    inventory: { size, get: (n) => named?.get(n) ?? mine(n, false) },
  }
}

/**
 * Everything one row reads against.
 * @param {object} p
 * @param {Map|null} p.room        the row's channel emotes (name -> entry), null when none loaded
 * @param {string} [p.platform]    the row's platform
 * @param {Map} p.globals
 * @param {Map|null} p.tags        the platform's own emotes on this line, keyed by the ESCAPED word
 * @param {Map|null} p.refs        this line's refs, keyed by escaped word; `named` ones are server name-matches
 * @param {Map|null} p.sender      the sender's set (viewer's own on their own line)
 * @param {(e:object)=>object|null} p.gate  inventory-time gate for the sender's entries
 * @param {(s:string)=>string} p.unesc
 */
function lawReadCtx({ room, platform, globals, tags, refs, sender, gate, unesc }) {
  // what the sender's app shipped with the line: a plain object, so a word called __proto__ is a name
  const picks = Object.create(null)
  const named = new Map()
  for (const [k, v] of tags || LAW_NONE) picks[unesc(k)] = v
  for (const [k, v] of refs || LAW_NONE) {
    if (v.named) named.set(unesc(k), v)
    else picks[unesc(k)] = v
  }
  const s = lawSenderViews(sender, named, gate)
  return {
    room: room ? { platform: channelLeg(platform) || 'twitch', channel: '', loaded: true, names: room } : null,
    refs: picks,
    sender: { inventory: s.inventory, personal: s.personal, native: {} },
    globals,
    fold: false,
    tags,
  }
}

/**
 * What a word draws: { e, inv, overlay, stripped } or null. `word` is the escaped token. `inv` marks a hit that
 * draws BECAUSE of an inventory (the sender's, or a server name-match), the tooltip's attribution.
 */
function lawReadWord(word, ctx, unesc) {
  const raw = word.indexOf('&') === -1 ? word : unesc(word)
  const hit = hsEmoteLaw.readWord(raw, ctx)
  if (!hit?.emote) return null
  const e = hit.emote
  const fromTag = hit.from === 'pick' && ctx.tags?.get(word) === e
  // the law reads a literal name first and strips one trailing 0 only when there is none: the strip
  // shows as an overlay on an emote that is not zero-width by itself, or one whose literal is absent
  const stripped = hit.overlay && raw.length > 1 && raw.endsWith('0') && !lawHasLiteral(raw, ctx)
  return {
    e,
    inv: !fromTag && hit.from !== 'room' && hit.from !== 'global',
    overlay: hit.overlay,
    stripped,
    from: hit.from,
  }
}

// ── where an emote sits ────────────────────────────────────────────────────────────────────────
// The hover card words "7tv channel" / "7tv global" from the emote's `scope`, which the set builders
// stamp on the room's and the globals' entries. A copy of the same picture that came another way (a
// sender's pick, a saved copy, a composer chip, a picker tile) carries none, and the card fell back to
// "7tv". The scope of such a copy is the one of the same PICTURE in the room, then in the globals:
// found by what the picture is (provider + the provider's own id), never by its name or a guess.
// What neither pool holds stays unscoped: the provider alone.

const SCOPE_POOLS = new WeakMap()
// twitch's own tiers (sub, follower, bits) and kick's sub emotes are kept OUT of a room's pool (a viewer may not send
// them), so a copy that shows up on a row (a twitch tag, a kick token) finds its tier here: the picture's id -> tier.
// A twitch or kick emote id belongs to one channel's tier for good, so one map serves every room.
const TIER_PICS = new Map()
const lawPicId = (e) => hsEmoteLaw.emotePicId(e?.url)

/** note a tier emote (twitch emote_type, kick subscribers-only) that a room's pool leaves out */
function lawNoteTier(e) {
  const t =
    e?.emote_type === 'subscriptions'
      ? 'sub'
      : e?.emote_type === 'follower'
        ? 'follower'
        : e?.emote_type === 'bitstier'
          ? 'bits'
          : e?.tier || e?.subscribersOnly
            ? 'sub'
            : ''
  const id = lawPicId(e)
  if (!t || !id) return
  if (TIER_PICS.size > 20000) TIER_PICS.delete(TIER_PICS.keys().next().value)
  TIER_PICS.set(id, t)
}

/** a pool's pictures -> the scope each entry was stamped with. Kept per pool; rebuilt when its size or first entry changes */
function lawPoolPics(pool) {
  let first
  for (const v of pool.values()) {
    first = v
    break
  }
  const hit = SCOPE_POOLS.get(pool)
  if (hit && hit.size === pool.size && hit.first === first) return hit.ids
  const ids = new Map()
  for (const v of pool.values()) {
    const id = lawPicId(v)
    if (id && v.scope && !ids.has(id)) ids.set(id, v.scope)
  }
  SCOPE_POOLS.set(pool, { size: pool.size, first, ids })
  return ids
}

/**
 * The scope of an emote: what it carries, else the scope the same picture was stamped with in the room's pool
 * (the room first: a typed word in a room is the room's), then the globals', else '' (unknown).
 * @param {object|null|undefined} e
 * @param {Array<Map|null|undefined>} rooms the room pools the row or tile reads
 * @param {Map|null|undefined} globals
 * @returns {'channel'|'global'|'sub'|'follower'|'bits'|'personal'|''}
 */
function lawScopeOf(e, rooms, globals) {
  if (!e) return ''
  if (e.scope) return e.scope
  // a personal set is its owner's, whatever room it is drawn in
  if (e.personal === true && (e.source === '7tv' || e.source === 'bttv')) return 'personal'
  const id = lawPicId(e)
  if (!id) return ''
  for (const room of rooms || []) {
    const sc = room?.size ? lawPoolPics(room).get(id) : undefined
    if (sc) return sc
  }
  return (globals?.size && lawPoolPics(globals).get(id)) || TIER_PICS.get(id) || ''
}

/** a read's answer, its emote carrying the scope of its picture (a copy: the pools' own entries are never touched) */
function lawScopedHit(hit, rooms, globals) {
  if (!hit?.e || hit.e.scope) return hit
  const scope = lawScopeOf(hit.e, rooms, globals)
  return scope ? { ...hit, e: { ...hit.e, scope } } : hit
}

function lawHasLiteral(raw, ctx) {
  return !!(
    ctx.refs[raw] ||
    ctx.sender.personal.get(raw) ||
    ctx.room?.names.get(raw) ||
    ctx.sender.inventory.get(raw) ||
    ctx.globals.get(raw)
  )
}

/**
 * A row's refs (the server's `hsEmotes`, a dm's cleaned `emote_refs`: name -> {url, provider, zeroWidth, ...})
 * as the map processEmotes reads: keyed by the ESCAPED name, since the line it reads is escapeHtml(text).
 * Renders the sender's pictures without any per-sender fetch.
 * @param {Record<string, any>|null|undefined} hsEmotes
 * @returns {Map<string, object>|null}
 */
function hsMsgRefsMap(hsEmotes) {
  let hsMsgRefs = null
  if (hsEmotes && typeof hsEmotes === 'object') {
    for (const name in hsEmotes) {
      const r = hsEmotes[name]
      if (!r) continue
      // a pick taken down since the line was sent: the word is text, and no other emote of the
      // name takes its place (emote law). kept as a marker so the read stops here
      if (r.gone) {
        ;(hsMsgRefs ||= new Map()).set(escapeHtml(name), { gone: true })
        continue
      }
      // cw stub — server hid a filter-flagged emote for THIS viewer and sent
      // {name, cw} with no url (mirrors background.js's get_sender_emotes
      // stub handling, see cw-stub-passthrough.test.js). `!r.url` alone used
      // to drop these entirely, so the name fell through to the next lookup
      // tier (sender/global cache) and rendered the REAL image — exactly the
      // leak the server-side cw filter exists to stop. Keep the stub so
      // processEmotes' emote.cw check (emotes.js) paints the
      // dashed-cyan placeholder instead of nothing.
      const isStub = !r.url && typeof r.cw === 'string' && r.cw
      if (!r.url && !isStub) continue
      ;(hsMsgRefs ||= new Map()).set(escapeHtml(name), {
        url: r.url || '',
        source: r.provider || 'heatsync',
        state: isStub ? 'cw' : 'global',
        zeroWidth: !!r.zeroWidth,
        cw: isStub ? r.cw : null,
        // the content warning the ref carries (own inventory, a sender's pick from
        // history or live, a ticket): camelCase for hsOwnCwHiddenCat (emotes.js);
        // the server sends cw_cats snake_case, 7tv's own flag as nsfw
        cwCats: cwCatsOf(r),
        nsfw: !!r.nsfw,
        // the flag the sender's app shipped with its pick; absent is unknown, never false
        ...(typeof r.animated === 'boolean' ? { animated: r.animated } : {}),
        // a name the server (or the sender's app) only matched to a word reads below the room; what
        // the sender's app shipped as its pick (no nm) is the picture they chose, above it
        named: !!r.nm,
      })
    }
  }
  return hsMsgRefs
}
