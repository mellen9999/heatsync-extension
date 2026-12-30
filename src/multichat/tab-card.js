// The card behind a channel tab: rest the pointer on a tab and it says what is on — for each live channel the tab
// reads its preview picture, title, category, viewers and how long it has been on; the legs that are not live are
// one dim line. The site's sidebar card (350ms dwell) and the desktop app's tab card, in the overlay.
//
// What it reads, in this order, and nothing before the card is due:
//   - a leg you follow that is live: the followed snapshot the overlay already holds (follows-view.js) — no ask
//   - any other leg, once per hover and kept 60s (a failed one is asked again after 10s): twitch from its own page
//     (the /status query: it knows when the stream began), kick and youtube from heatsync's /api/live/info
//   - a twitch preview picture is twitch's own template for the login (no ask); a kick or youtube one is what
//     /api/live/info names. Only https pictures on twitch, youtube or kick's hosts are drawn, through the
//     picture proxy for the hosts the overlay does not load directly (hsProxyImg)
// Nothing here runs on a key: the handlers are pointer ones, and nothing is asked until the dwell is up.
//
// No import/export: concatenated into the multichat bundle (build.js MULTICHAT_MODULES) — top-level declarations
// are shared globals.

const TAB_CARD_DWELL_MS = 350 // the pointer rests this long on a tab before its card comes up (the site's)
const TAB_CARD_WARM_MS = 80 // ...and this long when a card was up a moment ago: tab to tab reads one after another
const TAB_CARD_WARM_WINDOW_MS = 600
const TAB_CARD_FRESH_MS = 60 * 1000 // what a leg's lookup is kept for
const TAB_CARD_RETRY_MS = 10 * 1000 // a failed ask is made again after this
const TAB_CARD_ASK_MS = 4000 // an ask that has not answered by now is no answer
const TAB_CARD_MAX_LEGS = 8 // a tab reads a handful of channels; a hostile list is cut here
const TAB_CARD_MAX_KEPT = 64
const TAB_CARD_MAX_VIEWERS = 100_000_000
const TAB_CARD_THUMB_HOST = /(?:^|\.)(?:jtvnw\.net|ytimg\.com|kick\.com)$/i
const TAB_CARD_TWITCH_LOGIN = /^[a-z0-9_]{1,25}$/
const TAB_CARD_THUMB_WINDOW_MS = 300 * 1000 // twitch redraws a preview every few minutes under one address
const _tabCardKept = new Map() // 'platform/channel' -> { at, until, info: object|null }
const _tabCardAsking = new Map() // 'platform/channel' -> Promise<object|null>

/** one line of an upstream string, capped (titles and names are platform text, drawn as text only) */
function tabCardLine(v, max) {
  return typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : ''
}

function tabCardKey(platform, channel) {
  return `${platform}/${String(channel || '')
    .replace(/^@/, '')
    .toLowerCase()}`
}

/** a picture the card may draw: https, no credentials, twitch / youtube / kick's own hosts, bounded; else '' */
function tabCardThumb(url) {
  if (typeof url !== 'string' || url.length > 512) return ''
  let u
  try {
    u = new URL(url)
  } catch (_) {
    return ''
  }
  if (u.protocol !== 'https:' || u.username || u.password || !TAB_CARD_THUMB_HOST.test(u.hostname)) return ''
  return typeof hsProxyImg === 'function' ? hsProxyImg(u.href) : u.href
}

/** twitch's preview of a live channel, 320x180, by the template its own pages use */
function tabCardTwitchThumb(login, now = Date.now()) {
  const l = String(login || '').toLowerCase()
  if (!TAB_CARD_TWITCH_LOGIN.test(l)) return ''
  return `https://static-cdn.jtvnw.net/previews-ttv/live_user_${l}-320x180.jpg?t=${Math.floor(now / TAB_CARD_THUMB_WINDOW_MS)}`
}

/** heatsync's /api/live/info answer as a card's words; null = not an answer */
function tabCardFromLive(d) {
  if (!d || typeof d !== 'object' || Array.isArray(d)) return null
  const live = d.isLive === true && d.exists !== false
  const viewers = Math.min(Math.max(Number(d.viewerCount) || 0, 0), TAB_CARD_MAX_VIEWERS)
  return {
    live,
    name: tabCardLine(d.displayName, 40),
    viewers: live ? viewers : 0,
    since: 0,
    title: tabCardLine(d.title, 140),
    game: tabCardLine(d.gameName, 80),
    thumb: live ? tabCardThumb(d.thumbnailUrl) : '',
  }
}

/** twitch's own page for a channel (the /status query's `user`) as a card's words; null = not an answer */
function tabCardFromTwitch(user, login, now = Date.now()) {
  if (!user || typeof user !== 'object') return null
  const s = user.stream && user.stream.type === 'live' ? user.stream : null
  const since = s ? Date.parse(s.createdAt) : 0
  return {
    live: !!s,
    name: tabCardLine(user.displayName, 40),
    viewers: s ? Math.min(Math.max(Number(s.viewersCount) || 0, 0), TAB_CARD_MAX_VIEWERS) : 0,
    since: Number.isFinite(since) && since > 0 && since <= now ? since : 0,
    title: tabCardLine(user.broadcastSettings?.title, 140),
    game: s ? tabCardLine(s.game?.name, 80) : '',
    thumb: s ? tabCardTwitchThumb(login, now) : '',
  }
}

/** a row of the followed snapshot (follows-view.js) as a card's words: it is live, or it would not be there */
function tabCardFromFollow(f, now = Date.now()) {
  if (!f) return null
  const since = Date.parse(f.startedAt || '')
  return {
    live: true,
    name: tabCardLine(f.name, 40),
    viewers: Math.min(Math.max(Number(f.viewers) || 0, 0), TAB_CARD_MAX_VIEWERS),
    since: Number.isFinite(since) && since > 0 && since <= now ? since : 0,
    title: tabCardLine(f.title, 140),
    game: tabCardLine(f.game, 80),
    thumb: f.platform === 'twitch' ? tabCardTwitchThumb(f.username, now) : '',
  }
}

/** the followed snapshot's row for a leg, or null */
function tabCardFollowOf(leg) {
  if (typeof followsSnap === 'undefined') return null
  const name = String(leg.channel || '')
    .replace(/^@/, '')
    .toLowerCase()
  return followsSnap.find((f) => f.platform === leg.platform && f.username === name) || null
}

/**
 * The card's content from what each leg said: live blocks in the tab's order, then the legs that are not live as one
 * line (each leg's platform and name) with what the first of them last said. `state` says why a card has no block at all.
 * @param {{platform: string, channel: string}[]} legs the tab's channels
 * @param {(leg: object) => object|null|undefined} infoOf what a leg said (undefined: never asked)
 * @param {{watching: (n: string) => string, now?: number}} words
 */
function tabCardBuild(legs, infoOf, words) {
  const now = words.now ?? Date.now()
  /** @type {{live: {platform: string, name: string, title: string, game: string, meta: string, thumb: string}[], off: {platform: string, name: string}[], last: string, state: string}} */
  const card = { live: [], off: [], last: '', state: 'loading' }
  let asked = false
  let answered = false
  for (const leg of legs) {
    const info = infoOf(leg)
    if (info === undefined) continue
    asked = true
    if (!info) continue
    answered = true
    if (info.live) {
      const meta = []
      if (info.viewers > 0) meta.push(words.watching(followsAbbrev(info.viewers)))
      const up = info.since ? followsUptime(new Date(info.since).toISOString(), now) : ''
      if (up) meta.push(up)
      card.live.push({
        platform: leg.platform,
        name: info.name || String(leg.channel).replace(/^@/, ''),
        title: info.title,
        game: info.game,
        meta: meta.join(' · '),
        thumb: info.thumb,
      })
    } else {
      card.off.push({ platform: leg.platform, name: info.name || String(leg.channel).replace(/^@/, '') })
      if (!card.last && (info.title || info.game)) {
        card.last = [info.title ? `"${info.title}"` : '', info.game].filter(Boolean).join(' · ')
      }
    }
  }
  card.state = answered ? 'known' : asked ? 'unknown' : 'loading'
  return card
}

const TAB_CARD_TILE = { twitch: '[T]', kick: '[K]', youtube: '[Y]' }

/**
 * The card as nodes: every value goes in as text (they are upstream platform strings), every picture through
 * tabCardThumb. `tr` words the fixed copy.
 * @param {object} card tabCardBuild's answer
 * @param {(key: string) => string} tr
 * @returns {HTMLElement}
 */
function tabCardEl(card, tr) {
  const root = document.createElement('div')
  root.className = 'hs-card hs-card-peek hs-tabcard'
  const text = (cls, v) => {
    const d = document.createElement('div')
    d.className = cls
    d.textContent = v
    return d
  }
  for (const b of card.live) {
    const pic = document.createElement('div')
    pic.className = 'hs-tabcard-pic'
    const none = () => {
      pic.textContent = tr('mc_tabcard_no_preview')
    }
    if (b.thumb) {
      const img = document.createElement('img')
      img.alt = ''
      img.decoding = 'async'
      img.addEventListener('error', () => (img.remove(), none()), { once: true })
      img.src = b.thumb
      pic.appendChild(img)
    } else none()
    root.appendChild(pic)
    const meta = document.createElement('div')
    meta.className = 'hs-tabcard-meta'
    meta.appendChild(text('hs-tabcard-head', `${TAB_CARD_TILE[b.platform] || ''} ${b.name}`.trim()))
    meta.appendChild(text('hs-tabcard-title', b.title || tr('mc_tabcard_untitled')))
    if (b.game) meta.appendChild(text('hs-tabcard-game', b.game))
    if (b.meta) meta.appendChild(text('hs-tabcard-dim', b.meta))
    root.appendChild(meta)
  }
  if (card.off.length || !card.live.length) {
    const meta = document.createElement('div')
    meta.className = 'hs-tabcard-meta'
    const names = card.off.map((o) => `${TAB_CARD_TILE[o.platform] || ''} ${o.name}`.trim()).join(' · ')
    const what = card.state === 'known' ? tr('mc_tabcard_offline') : tr('mc_tabcard_no_answer')
    meta.appendChild(text('hs-tabcard-dim', names ? `${names} · ${what}` : what))
    if (card.last) meta.appendChild(text('hs-tabcard-dim', card.last))
    root.appendChild(meta)
  }
  return root
}

function tabCardPut(key, info, now = Date.now()) {
  _tabCardKept.delete(key)
  _tabCardKept.set(key, { at: now, until: now + (info ? TAB_CARD_FRESH_MS : TAB_CARD_RETRY_MS), info })
  while (_tabCardKept.size > TAB_CARD_MAX_KEPT) _tabCardKept.delete(_tabCardKept.keys().next().value)
}

/** one leg, asked: twitch at its own page then heatsync's, the rest at heatsync's. Never throws */
async function tabCardAsk(leg) {
  if (leg.platform === 'twitch' && typeof twitchGql === 'function' && TAB_CARD_TWITCH_LOGIN.test(leg.channel)) {
    try {
      const login = String(leg.channel).toLowerCase()
      const r = await twitchGql(
        `{ user(login:"${login}") { displayName stream { type viewersCount createdAt game { name } } broadcastSettings { title } } }`,
      )
      const info = tabCardFromTwitch(r?.data?.user, login)
      if (info) return info
    } catch (_) {}
  }
  try {
    const name = encodeURIComponent(String(leg.channel).replace(/^@/, '').toLowerCase())
    const r = await apiFetch(`/api/live/info?platform=${leg.platform}&channel=${name}`)
    return r?.ok ? tabCardFromLive(r.data) : null
  } catch (_) {
    return null
  }
}

/** what a leg said, from the cache when it is fresh, else asked once (a second hover waits on the same ask) */
function tabCardLeg(leg, now = Date.now()) {
  const key = tabCardKey(leg.platform, leg.channel)
  const held = _tabCardKept.get(key)
  if (held && now < held.until) return Promise.resolve(held.info)
  let p = _tabCardAsking.get(key)
  if (!p) {
    p = Promise.race([tabCardAsk(leg), new Promise((r) => setTimeout(() => r(null), TAB_CARD_ASK_MS))])
      .then((info) => {
        tabCardPut(key, info, now)
        return info
      })
      .finally(() => _tabCardAsking.delete(key))
    _tabCardAsking.set(key, p)
  }
  return p
}

/**
 * The words of every leg of a tab: a followed live leg from the snapshot at once (a kick or youtube one still asks
 * for its picture, the snapshot has none), any other asked once. In the tab's order.
 * @returns {Promise<Map<string, object|null>>} 'platform/channel' -> words (null: no answer)
 */
async function tabCardGather(legs, now = Date.now()) {
  const out = new Map()
  await Promise.all(
    legs.map(async (leg) => {
      const key = tabCardKey(leg.platform, leg.channel)
      const f = tabCardFromFollow(tabCardFollowOf(leg), now)
      if (f && leg.platform === 'twitch') return void out.set(key, f)
      const asked = await tabCardLeg(leg, now)
      out.set(key, f ? { ...f, thumb: asked?.thumb || '' } : asked)
    }),
  )
  return out
}

function setupTabCardHandlers() {
  if (_onceGuardsTooltips.tabCardSetup) return
  _onceGuardsTooltips.tabCardSetup = true

  let hovered = null // the tab the pointer rests on
  let held = null // a click, a scroll or a blur sent the card away: it stays away until the pointer leaves the tab
  let timer = null
  let shown = null
  let warmUntil = 0
  let lastTouch = 0

  function hide() {
    if (shown && _userTooltipTarget === shown) hideUserTooltip()
    if (shown) warmUntil = Date.now() + TAB_CARD_WARM_WINDOW_MS
    shown = null
  }

  function cancel() {
    if (timer) cleanup.clearTimeout(timer)
    timer = null
    hide()
    if (hovered) held = hovered
  }

  async function show(target) {
    const ch = getChannelById(target.dataset.tab)
    if (!ch) return
    const legs = tabLegList(ch).slice(0, TAB_CARD_MAX_LEGS)
    if (!legs.length) return
    const now = Date.now()
    const got = await tabCardGather(legs, now)
    if (hovered !== target || held === target || !document.contains(target)) return
    const card = tabCardBuild(legs, (l) => got.get(tabCardKey(l.platform, l.channel)), {
      watching: (n) => t('mc_omni_watching', [n]),
      now,
    })
    const tooltip = ensureUserTooltip()
    ++_profileGen
    _userTooltipTarget = target
    tooltip.replaceChildren(tabCardEl(card, t))
    tooltip.classList.add('visible')
    shown = target
    positionTooltipAtElement(hsExtTooltipPositionTarget(tooltip), target)
  }

  cleanup.addEventListener(document, 'touchstart', () => (lastTouch = Date.now()), { passive: true })
  // a click, a scroll, the page losing focus: the card goes
  cleanup.addEventListener(document, 'pointerdown', () => hovered && cancel(), { capture: true, passive: true })
  cleanup.addEventListener(document, 'wheel', () => hovered && cancel(), { passive: true })
  cleanup.addEventListener(window, 'blur', () => hovered && cancel())

  cleanup.addEventListener(
    document,
    'mouseover',
    (e) => {
      const target = e.target.closest?.('.hs-mc-tab[data-tab]')
      if (!target || target === hovered) return
      if (hovered) {
        if (timer) cleanup.clearTimeout(timer)
        timer = null
        hide()
      }
      hovered = target
      held = null
      if (e.sourceCapabilities?.firesTouchEvents || Date.now() - lastTouch < 1000) return
      if (!getChannelById(target.dataset.tab)) return
      const wait = Date.now() < warmUntil ? TAB_CARD_WARM_MS : TAB_CARD_DWELL_MS
      timer = cleanup.setTimeout(() => {
        timer = null
        if (hovered === target && held !== target) show(target)
      }, wait)
    },
    'mc-tab-card-mouseover',
  )

  cleanup.addEventListener(
    document,
    'mouseout',
    (e) => {
      const target = e.target.closest?.('.hs-mc-tab[data-tab]')
      if (!target || target !== hovered) return
      // moving between children of the same tab is not leaving it
      if (e.relatedTarget && target.contains(e.relatedTarget)) return
      if (timer) cleanup.clearTimeout(timer)
      timer = null
      hide()
      hovered = null
      held = null
    },
    'mc-tab-card-mouseout',
  )
}
