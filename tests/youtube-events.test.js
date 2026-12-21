import { expect, test } from 'bun:test'
import { classifyYtMembership, classifyYtRendererType, parseYtGiftCount, ytGiftNotice } from '../src/lib/utils.js'

// ── classifyYtRendererType ────────────────────────────────────────────────────
// Tag names verified against src/content/youtube-content.js's SUPPORTED_RENDERERS
// allowlist + real yt-live-chat DOM renderer tags.

test('classifyYtRendererType: text message renderer falls to default text type', () => {
  expect(classifyYtRendererType('YT-LIVE-CHAT-TEXT-MESSAGE-RENDERER')).toBe('text')
})

test('classifyYtRendererType: paid message renderer is superchat', () => {
  expect(classifyYtRendererType('YT-LIVE-CHAT-PAID-MESSAGE-RENDERER')).toBe('superchat')
})

test('classifyYtRendererType: paid sticker renderer is supersticker', () => {
  expect(classifyYtRendererType('YT-LIVE-CHAT-PAID-STICKER-RENDERER')).toBe('supersticker')
})

test('classifyYtRendererType: membership item renderer is membership', () => {
  expect(classifyYtRendererType('YT-LIVE-CHAT-MEMBERSHIP-ITEM-RENDERER')).toBe('membership')
})

test('classifyYtRendererType: gift purchase announcement renderer is giftpurchase', () => {
  expect(classifyYtRendererType('YT-LIVE-CHAT-SPONSORSHIPS-GIFT-PURCHASE-ANNOUNCEMENT-RENDERER')).toBe('giftpurchase')
})

test('classifyYtRendererType: gift redemption announcement renderer is giftredemption', () => {
  expect(classifyYtRendererType('YT-LIVE-CHAT-SPONSORSHIPS-GIFT-REDEMPTION-ANNOUNCEMENT-RENDERER')).toBe(
    'giftredemption',
  )
})

test('classifyYtRendererType: sponsorships header renderer is giftheader', () => {
  expect(classifyYtRendererType('YT-LIVE-CHAT-SPONSORSHIPS-HEADER-RENDERER')).toBe('giftheader')
})

test('classifyYtRendererType: unknown/deleted-message renderer falls to default text type', () => {
  expect(classifyYtRendererType('YT-LIVE-CHAT-DELETED-MESSAGE-RENDERER')).toBe('text')
  expect(classifyYtRendererType('')).toBe('text')
  expect(classifyYtRendererType(undefined)).toBe('text')
})

// ── classifyYtMembership ──────────────────────────────────────────────────────

test('classifyYtMembership: welcome text is a new-member join', () => {
  expect(classifyYtMembership('Welcome to Tier 2!')).toBe('join')
  expect(classifyYtMembership('welcome to the channel!')).toBe('join')
})

test('classifyYtMembership: "member for N months/years" is a milestone', () => {
  expect(classifyYtMembership('Member for 11 months')).toBe('milestone')
  expect(classifyYtMembership('Member for 2 years')).toBe('milestone')
})

test('classifyYtMembership: bare duration mention without "member for" still counts as milestone', () => {
  expect(classifyYtMembership('6 months as a member')).toBe('milestone')
})

test('classifyYtMembership: empty/unrecognized text defaults to join (new member is the common case)', () => {
  expect(classifyYtMembership('')).toBe('join')
  expect(classifyYtMembership(null)).toBe('join')
  expect(classifyYtMembership(undefined)).toBe('join')
  expect(classifyYtMembership('some unrelated header text')).toBe('join')
})

test('classifyYtMembership: is case-insensitive', () => {
  expect(classifyYtMembership('WELCOME TO THE CLUB')).toBe('join')
  expect(classifyYtMembership('MEMBER FOR 3 YEARS')).toBe('milestone')
})

// ── parseYtGiftCount ───────────────────────────────────────────────────────────

test('parseYtGiftCount: extracts count from "gifted N ... memberships"', () => {
  expect(parseYtGiftCount('CoolViewer gifted 5 Channel memberships')).toBe(5)
  expect(parseYtGiftCount('CoolViewer gifted 25 Tier 3 memberships')).toBe(25)
})

test('parseYtGiftCount: falls back to any embedded number when "gifted N" pattern is absent', () => {
  expect(parseYtGiftCount('shared 3 gift memberships')).toBe(3)
})

test('parseYtGiftCount: singular phrasing with no number defaults to 1', () => {
  expect(parseYtGiftCount('CoolViewer gifted a membership')).toBe(1)
})

test('parseYtGiftCount: empty/missing text defaults to 1', () => {
  expect(parseYtGiftCount('')).toBe(1)
  expect(parseYtGiftCount(null)).toBe(1)
  expect(parseYtGiftCount(undefined)).toBe(1)
})

test('parseYtGiftCount: zero or negative-looking numbers still coerce to a sane minimum of 1', () => {
  expect(parseYtGiftCount('gifted 0 memberships')).toBe(1)
})

// ── ytGiftNotice: a jewel gift / giving donation line (the server's `gift` type) ──

test('ytGiftNotice: a jewel gift splits into the sender and what they sent', () => {
  expect(ytGiftNotice('CoolViewer', 'CoolViewer sent Treat')).toEqual({ name: 'CoolViewer', text: 'sent Treat' })
})

test('ytGiftNotice: a name with a space is kept whole', () => {
  expect(ytGiftNotice('Cool Viewer', 'Cool Viewer sent Treat')).toEqual({ name: 'Cool Viewer', text: 'sent Treat' })
})

test('ytGiftNotice: a donation keeps its amount and the nonprofit it went to', () => {
  expect(ytGiftNotice('cfh4208', 'cfh4208 donated $5.00 to Chain of Hope Kc')).toEqual({
    name: 'cfh4208',
    text: 'donated $5.00 to Chain of Hope Kc',
  })
})

test('ytGiftNotice: an anonymous donation (no user) names "Anonymous", as the line does', () => {
  expect(ytGiftNotice('', 'Anonymous donated $50.00 to Chain of Hope Kc')).toEqual({
    name: 'Anonymous',
    text: 'donated $50.00 to Chain of Hope Kc',
  })
})

test('ytGiftNotice: a line with nothing after the name draws no row', () => {
  expect(ytGiftNotice('x', 'x')).toBeNull()
  expect(ytGiftNotice('', '')).toBeNull()
  expect(ytGiftNotice('x', undefined)).toBeNull()
})

// the real dispatchers, cut out of social.js and run against stubs: what each kind puts on screen
const SOCIAL = await Bun.file(new URL('../src/multichat/social.js', import.meta.url)).text()

function cut(name) {
  const start = SOCIAL.indexOf(`function ${name}(`)
  let depth = 0
  for (let i = SOCIAL.indexOf('{', start); i < SOCIAL.length; i++) {
    if (SOCIAL[i] === '{') depth++
    else if (SOCIAL[i] === '}' && --depth === 0) return SOCIAL.slice(start, i + 1)
  }
  throw new Error(`no ${name}`)
}

function rig(toggles = { ytGiftMemberships: true, poll: true }) {
  const out = { live: [], replay: [], activity: [], lit: [] }
  const scope = {
    window: {},
    hermesToggles: toggles,
    t: (k, a = []) => `${k}${a.join(',')}`,
    parseYtGiftCount,
    classifyYtMembership,
    ytGiftNotice,
    ingestReplayYtMsg: (_c, m) => out.replay.push(m),
    enqueueYtForPacing: (_c, m) => out.live.push(m),
    pushActivityEvent: (e) => out.activity.push(e),
    currentTab: 'x',
    ytTabOf: () => 'tab',
    litStreamTab: (t) => out.lit.push(t),
    tabBarElement: null,
  }
  const names = Object.keys(scope)
  const make = (name) => new Function(...names, `${cut(name)}\nreturn ${name}`)(...names.map((n) => scope[n]))
  return { out, event: make('dispatchYtStreamEvent'), notice: make('dispatchYtNotice') }
}

// a youtube money event is a row, never a yellow tab: yellow is the stream-event light (game switch, went live,
// offline, raid, hype start), and a twitch sub, gift or cheer never lights one either
test('a superchat, sticker, membership, gift and jewel gift on a background tab leave the tab unlit, the row still draws', () => {
  const { out, event } = rig({
    ytSuperchat: true,
    ytSupersticker: true,
    ytMembership: true,
    ytMilestone: true,
    ytGiftMemberships: true,
  })
  const kinds = [
    { msgType: 'superchat', amount: '$5', id: 's1' },
    { msgType: 'supersticker', amount: '$2', id: 's2' },
    { msgType: 'membership', systemMsg: 'New member', id: 'm1' },
    { msgType: 'giftpurchase', systemMsg: 'zed gifted 5 memberships', id: 'p1' },
    { msgType: 'gift', systemMsg: 'zed sent Treat', id: 'g1' },
  ]
  for (const k of kinds) event('tab1', { user: 'zed', time: 5, ...k })
  expect(out.live).toHaveLength(kinds.length)
  expect(out.lit).toHaveLength(0)
})

test('a jewel gift draws as an event banner naming the sender and what they sent', () => {
  const { out, event } = rig()
  event('tab1', { msgType: 'gift', user: 'zed', systemMsg: 'zed sent Treat', id: 'g1', time: 5 })
  expect(out.live).toHaveLength(1)
  expect(out.live[0]).toMatchObject({
    type: 'stream-event',
    eventClass: 'event-yt-gift',
    actor: 'zed',
    text: 'sent Treat',
    platform: 'youtube',
  })
})

test('an anonymous giving donation draws too, named "Anonymous" as youtube names it', () => {
  const { out, event } = rig()
  event('tab1', {
    msgType: 'gift',
    user: '',
    systemMsg: 'Anonymous donated $50.00 to Chain of Hope Kc',
    id: 'd1',
    time: 5,
  })
  expect(out.live[0]).toMatchObject({
    eventClass: 'event-yt-gift',
    actor: 'Anonymous',
    text: 'donated $50.00 to Chain of Hope Kc',
  })
})

test('two jewel gifts of the same kind a few seconds apart both draw (their ids differ)', () => {
  const { out, event } = rig()
  event('tab1', { msgType: 'gift', user: 'zed', systemMsg: 'zed sent Treat', id: 'g1', time: 5 })
  event('tab1', { msgType: 'gift', user: 'zed', systemMsg: 'zed sent Treat', id: 'g2', time: 6 })
  event('tab1', { msgType: 'gift', user: 'zed', systemMsg: 'zed sent Treat', id: 'g2', time: 6 })
  expect(out.live).toHaveLength(2)
})

test('a gift answers the gifted-memberships switch', () => {
  const { out, event } = rig({ ytGiftMemberships: false })
  event('tab1', { msgType: 'gift', user: 'zed', systemMsg: 'zed sent Treat', id: 'g1' })
  expect(out.live).toHaveLength(0)
})

test("a room mode change is a mode notice row in youtube's own words, a replay goes to the replay path", () => {
  const { out, notice } = rig()
  notice('tab1', {
    msgType: 'mode',
    id: 'm1',
    systemMsg: 'Slow mode is on — Viewers can post every 30 seconds',
    time: 9,
  })
  notice('tab1', { msgType: 'mode', id: 'm0', systemMsg: 'Members-only mode is off', time: 8, replay: true })
  expect(out.live[0]).toMatchObject({
    type: 'notice',
    noticeType: 'mode_change',
    user: '',
    platform: 'youtube',
    systemMsg: 'Slow mode is on — Viewers can post every 30 seconds',
  })
  expect(out.replay[0]).toMatchObject({ noticeType: 'mode_change', systemMsg: 'Members-only mode is off' })
})

test('a poll draws once, answers the poll switch, and an empty one draws nothing', () => {
  const on = rig()
  const poll = { msgType: 'poll', id: 'poll-1', systemMsg: 'poll: tacos or pizza? — tacos / pizza' }
  on.notice('tab1', poll)
  on.notice('tab1', poll)
  on.notice('tab1', { msgType: 'poll', id: 'poll-2', systemMsg: '  ' })
  expect(on.out.live).toHaveLength(1)
  expect(on.out.live[0]).toMatchObject({ type: 'notice', noticeType: 'poll', systemMsg: poll.systemMsg })
  const off = rig({ poll: false })
  off.notice('tab1', poll)
  expect(off.out.live).toHaveLength(0)
})

test('the youtube handler sends gift, poll and mode to their dispatchers before the plain chat path', () => {
  expect(SOCIAL).toMatch(
    /msg\.msgType === 'giftpurchase' \|\|\s*msg\.msgType === 'gift'\s*\) \{\s*dispatchYtStreamEvent/,
  )
  expect(SOCIAL).toMatch(/msg\.msgType === 'poll' \|\| msg\.msgType === 'mode'\) \{\s*dispatchYtNotice/)
})
