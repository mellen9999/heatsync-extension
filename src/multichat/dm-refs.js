// The emotes of a heatsync DM. A DM has no room (emote law: platform token -> the line's own pick/refs ->
// the sender's own emotes on the sender's lines -> globals), so what it ships is the law's roomless send
// (lawShip with no legs) and what it draws starts from the refs that came with it. The server keeps them
// encrypted beside the body and hands them back as `emote_refs` on every dm (GET /api/dm/:id, dm:new,
// dm:message); a twitch whisper has none, twitch's api carries only text.

const DM_REFS_MAX = 48
const DM_REF_NAME_MAX = 100
const DM_REF_URL_MAX = 512
const DM_REF_PROVIDER = /^[a-z0-9_-]{1,16}$/
const DM_REF_CW = /^[a-z_]{1,24}$/

/**
 * What a dm line ships: the law's refs for `text` with no room (your own set, the globals, this box's
 * picks; a platform emote you cannot use is never one). A line with no emote ships none.
 * @param {string} text
 * @param {Element|null} box the composer the line was typed in
 * @returns {{refs: Record<string, object>|undefined, used: Array<{name:string,url:string}>, text: string}} `text` is the line as it goes out: a word you renamed is the picture's own name
 */
function dmRefsShip(text, box) {
  const shipped = lawShip(text, {}, box)
  return { refs: shipped.refs, used: shipped.used, text: shipped.sent ?? text }
}

/**
 * The refs of a dm as the row keeps them: only the words of the line that hold one, at most
 * DM_REFS_MAX, each reduced to what a picture needs, its url on the emote hosts the server allows.
 * Read for what arrives (the server's answer, a frame) and for what this device ships, so a row only
 * ever holds the one shape. null when nothing is left.
 * @param {unknown} refs
 * @param {string} text the line they belong to
 * @returns {Record<string, {url: string, provider: string, zeroWidth: boolean, animated?: boolean, nsfw?: boolean, cw?: string, cw_cats?: string[]}>|null}
 */
function dmRefsClean(refs, text) {
  if (!refs || typeof refs !== 'object' || Array.isArray(refs) || typeof text !== 'string') return null
  const words = new Set(text.split(/\s+/))
  let out = null
  let n = 0
  for (const name of Object.keys(refs)) {
    // a ref belongs to a word of this line: the name, or the name before a trailing 0
    if (!name || name.length > DM_REF_NAME_MAX || (!words.has(name) && !words.has(`${name}0`))) continue
    const r = refs[name]
    if (!r || typeof r !== 'object') continue
    const provider = typeof r.provider === 'string' && DM_REF_PROVIDER.test(r.provider) ? r.provider : ''
    /** @type {Record<string, any>|null} */
    let value = null
    if (typeof r.url === 'string' && r.url) {
      // the server's own emote-host allowlist (EMOTE_CDN_HOSTS), the one the sprite reader holds
      if (r.url.length > DM_REF_URL_MAX || !HS_SPRITE_HOSTS.test(r.url) || /[\s"'<>]/.test(r.url)) continue
      value = { url: r.url, provider: provider || 'heatsync', zeroWidth: r.zeroWidth === true }
      if (typeof r.animated === 'boolean') value.animated = r.animated
      if (r.nsfw === true) value.nsfw = true
    } else if (typeof r.cw === 'string' && DM_REF_CW.test(r.cw)) {
      // a content-warning stub: the server held the picture back for this viewer
      value = { url: '', provider: provider || 'heatsync', zeroWidth: false, cw: r.cw }
    } else continue
    const cats = cwCatsOf(r)
    if (cats) value.cw_cats = cats
    // a name can be anything, __proto__ included: defined, never assigned
    out ??= {}
    Object.defineProperty(out, name, { value, enumerable: true, writable: true, configurable: true })
    if (++n >= DM_REFS_MAX) break
  }
  return out
}

/** the `refs` field of a row, or nothing: what a dm's `emote_refs` leave after dmRefsClean */
function dmRowRefs(refs, text) {
  const clean = dmRefsClean(refs, text)
  return clean ? { refs: clean } : null
}

/**
 * The set a dm row's words read as their sender's own: your own set on your own line (a dm or a twitch whisper), and on an incoming
 * twitch whisper (no refs travel with it, twitch's api carries text) the set of the twitch account it
 * came from, asked for if this tab has not met them yet (the row draws again when it arrives).
 * @param {{platform?:string, userId?:string|number, self?:boolean, outgoing?:boolean}} m
 */
function dmSenderSet(m) {
  const mine = m.self === true || m.outgoing === true
  if (mine) return m.platform === 'heatsync' || m.platform === 'twitch' ? viewerPersonalEmotes : undefined
  if (m.platform !== 'twitch' || !m.userId || typeof resolveSenderEmoteKey !== 'function') return undefined
  const key = resolveSenderEmoteKey({ platform: 'twitch', userId: m.userId })
  if (!key) return undefined
  queueSenderEmoteFetch(key, m)
  return getSenderEmotes(key)
}

/**
 * A dm line's words as html: the line's own refs first, then the sender's own set (yours on your own dm,
 * theirs on an incoming twitch whisper), then the globals, and last the any-loaded-channel fallback every
 * whisper still has. A twitch whisper carries no refs, and what you wrote to twitch is plain text to them.
 * @param {{text:string, platform?:string, refs?:object|null, self?:boolean, outgoing?:boolean, time?:number, userId?:string|number}} m a timeline row or an inline-dm row
 */
function dmBodyHtml(m) {
  const dm = m.platform === 'heatsync'
  const sender = dmSenderSet(m)
  return highlightHashtagsInHtml(
    highlightMentionsInHtml(
      processEmotes(
        escapeHtml(m.text),
        null,
        null,
        sender,
        sender ? m.time : undefined,
        true,
        /** @type {any} */ (dm ? hsMsgRefsMap(m.refs) : null),
        hsAnyChannelEmotes(),
      ),
      m.platform,
    ),
  )
}
