/**
 * One send to twitch and kick shows as one row, and the kept leg is usually kick's copy (it relays
 * through this extension). The row's room is the twitch leg's, so its words read there. The names in
 * it must read there too: a typed @chatterX is a twitch chatter, and the row looked her up under
 * kick, found no id, so the name drew flat while the same name in a twitch-only row wore her 7tv paint.
 *
 * Runs the real fold (merged-tab.js), the real row text (computeMessageText) and the real mention
 * pass (highlightMentionsInHtml) over stubs for the rest of the pane's state.
 */
import { afterAll, expect, test } from 'bun:test'
import { userKey } from '../src/lib/user-key.js'
import { escapeHtml, outsideTags } from '../src/lib/utils.js'
import { hsCutReplyMention } from './helpers/reply-mention.js'
import { mainSource } from './main-src.js'

const SRC = mainSource()
function fn(name) {
  const start = SRC.indexOf(`function ${name}(`)
  if (start === -1) throw new Error(`"${name}" not found`)
  return SRC.slice(start, SRC.indexOf('\n}\n', start) + 2)
}

const UID = '4242'
const PAINT = 'background-image:linear-gradient(red,blue)'
const knownUserIds = new Map([[userKey('chatterx', 'twitch'), UID]])
const knownColors = new Map([['chatterx', '#ff0000']])
const resolved = []

Object.assign(globalThis, {
  escapeHtml,
  isSelf: () => true,
  currentTab: 'chan',
  getCurrentChannel: () => 'chan',
  getLiveChannel: () => 'chan',
  getSetting: () => undefined,
})

const lib = await import('../src/multichat/merged-tab.js')

const highlightMentionsInHtml = new Function(
  'outsideTags',
  'escapeHtml',
  'knownColors',
  '_ucDisplay',
  '_spokeIn',
  'knownUserIds',
  'userKey',
  'sanitizeColor',
  'mentionColor',
  'resolveMentionColor',
  'mcCosmeticsNeedLookup',
  'queueMcCosmeticsLookup',
  'queuePaintLookup',
  'hsPaintRender',
  'getMcPaintStyle',
  'paintPhaseNow',
  '_hsUserIdCache',
  'taggedName',
  'hsNameColourDecl',
  'BARE_MENTION_STOPWORDS',
  `${fn('highlightMentionsInHtml')}\nreturn highlightMentionsInHtml`,
)(
  outsideTags,
  escapeHtml,
  knownColors,
  new Map([['chatterx', 'chatterX']]),
  new Map(),
  knownUserIds,
  userKey,
  (c) => c,
  (lower) => knownColors.get(lower) || '#fff',
  (lower) => resolved.push(lower),
  () => false,
  () => {},
  () => {},
  () => null,
  (uid) => (uid === UID ? PAINT : ''),
  () => '0s',
  new Map(),
  (n) => n,
  () => '',
  new Set(),
)

const computeMessageText = new Function(
  'isSelf',
  'viewerBadgesPerChannel',
  'lookupEmote',
  'escapeHtml',
  'resolveSenderEmoteKey',
  'hsSenderKeys',
  'getSenderEmotes',
  'queueSenderEmoteFetch',
  'warnIdentityMismatch',
  'viewerPersonalEmotes',
  'ytEmoteUrls',
  'hsBigLine',
  'processEmotes',
  'processYtEmotes',
  'highlightMentionsInHtml',
  'highlightHashtagsInHtml',
  'highlightThreadRefsInHtml',
  'linksEnabled',
  'linkifyPartialLinks',
  'renderCheermotesInText',
  'legBadgesOf',
  'hsCutReplyMention',
  `${fn('computeMessageText')}\nreturn computeMessageText`,
)(
  () => true,
  new Map(),
  () => null,
  escapeHtml,
  () => null,
  null,
  () => null,
  () => {},
  () => {},
  new Map(),
  () => null,
  () => false,
  (html) => html,
  (html) => html,
  highlightMentionsInHtml,
  (h) => h,
  (h) => h,
  false,
  (h) => h,
  (h) => h,
  lib.legBadgesOf,
  hsCutReplyMention,
)

afterAll(() => {
  for (const k of ['escapeHtml', 'isSelf', 'currentTab', 'getCurrentChannel', 'getLiveChannel', 'getSetting']) {
    delete globalThis[k]
  }
})

const T0 = 1_700_000_000_000
const line = (platform, over = {}) => ({
  platform,
  user: 'devown',
  channel: 'somechan',
  text: 'hey @chatterX look',
  time: T0,
  hsSendId: 'send-1',
  ...over,
})

test('a folded send: the kick copy stands and a twitch chatter named in it wears her paint', () => {
  const kick = line('kick', { id: 'k1' })
  const tw = line('twitch', { id: 't1', time: T0 + 400, badges: 'moderator/1' })
  expect(lib.foldSimulcastLegs([kick, tw])).toEqual([kick])
  const html = computeMessageText(kick)
  expect(html).toContain(`data-uid="${UID}"`)
  expect(html).toContain(PAINT)
})

test('a kick-only view keeps kick as the platform: the same name carries no twitch id', () => {
  const kick = line('kick', { id: 'k2', hsSendId: 'send-2' })
  const html = computeMessageText(kick)
  expect(html).not.toContain('data-uid=')
})

test('a late id lands on the anchor by its own platform, not the folded row it sits in', () => {
  const start = SRC.indexOf('function resolveMentionColor(lower) {')
  const body = SRC.slice(start, start + 4200)
  expect(body).toContain("(a.getAttribute('data-platform') || row?._hsMsg?.platform || 'twitch') !== 'twitch'")
})

// a reply's `@parent ` is already named by its bar: the draw leaves it off the screen but keeps it in the row for copy
// and search (reply-mention.js; nl_kripp 12-29, BazaarInfo answering dongblob)
test('a reply is drawn without its leading @parent, which stays in the row unseen', () => {
  const hidden = '<span class="hs-mc-reply-at" hidden>@chatterX </span>'
  const said = line('twitch', {
    id: 'r1',
    hsSendId: '',
    text: '@chatterX mellen, breathe.',
    replyTo: { user: 'ChatterX', login: 'chatterx' },
  })
  const html = computeMessageText(said)
  expect(html.startsWith(hidden)).toBe(true)
  expect(html.slice(hidden.length)).not.toContain('@chatterX')
  expect(html).toContain('mellen, breathe.')
  // the memo of the cut draw is not handed to the same line once its bar is gone, nor the reverse
  said.replyTo = null
  expect(computeMessageText(said)).toContain('@chatterX')
  expect(computeMessageText(said)).not.toContain('hs-mc-reply-at')
  // a later name, and another name in front, stay
  const other = line('twitch', { id: 'r2', hsSendId: '', text: '@carol hi', replyTo: { user: 'ChatterX' } })
  expect(computeMessageText(other)).not.toContain('hs-mc-reply-at')
  expect(computeMessageText(other)).toContain('carol')
})
