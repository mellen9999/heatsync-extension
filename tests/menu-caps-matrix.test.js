/**
 * The row menu against who can really use it (src/multichat/menu-caps.js). Runs the real openUserCtxMenu
 * (sliced out of input.js) over every context: own row or someone else's, you mod the room or not, signed out
 * of heatsync or in, twitch / kick / youtube, a chat row or a feed post. Each action id the menu may show is
 * held to a table written here, apart from the code: a row shown where it cannot work fails, and so does a row
 * hidden where it works (the table lists both sides).
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const src = (f) => readFileSync(join(import.meta.dir, '..', 'src', 'multichat', f), 'utf8')
const INPUT = src('input.js')
const SLICE = INPUT.slice(
  INPUT.indexOf('function openUserCtxMenu('),
  INPUT.indexOf('// Expand a username/platform pair'),
)
const CAPS = `${src('menu-caps.js')}\n${src('menu-order.js')}`

let lastShown = []
function actsFor({ own, mod, signedOut, platform, feed }) {
  let shown = null
  const over = {
    t: (k) => k,
    showHsCtxMenu: (_x, _y, _h, items) => {
      shown = items
    },
    isModForSync: () => mod,
    isKickModForSync: () => mod,
    isYtModForSync: () => mod,
    isSelf: () => own,
    isOwnFeedPost: () => own,
    hsAuthToken: signedOut ? false : 'token',
    feedBookmarks: new Map(),
    feedLinkItems: () => [],
    feedReportable: () => !own, // feed-report.js: never your own post
    feedReportItem: () => ({ act: 'report', label: 'report' }),
    isUserBlocked: () => false,
    isUserMuted: () => false,
    pingMenuItems: (_u, _p, feedPost) => (feedPost ? [] : [{ act: 'no_pings', label: 'no pings' }]),
    getChannelLookup: () => null,
    gateAtBoot: () => true,
    pinRoomOfRow: () => ({ platform: 'twitch', channel: 'chan', room: 'twitch/chan' }),
    pinCanAct: () => true,
    pinState: { pins: new Map() },
    modToolsItem: () => ({ act: 'mod_tools', label: 'mod tools' }),
    isLiveSearchTab: () => true,
    getLiveChannel: () => null, // no tab on screen: another test file may leave one on globalThis
    rowReplyState: (m) => (m?.dataset?.msgId ? { msgId: m.dataset.msgId } : null),
    EDIT_WINDOW_MS: 600000,
    resolveIdentity: undefined,
  }
  const scope = new Proxy(over, {
    has: (_, k) => typeof k === 'string' && k !== 'items' && k !== 'msg',
    get: (o, k) => (k in o ? o[k] : k in globalThis ? globalThis[k] : () => undefined),
  })
  const row = {
    dataset: { msgId: 'm1', msgChannel: 'chan', msgPlatform: platform, msgLogin: 'someone', msgUser: 'someone' },
  }
  const run = new Function('scope', `with (scope) { ${CAPS}; ${SLICE}; return openUserCtxMenu }`)(scope)
  const ctx = feed ? { feedDiv: {}, feedMsg: { base36_id: 'f1', created_at: new Date().toISOString() } } : { msg: row }
  run(0, 0, 'someone', platform, ctx)
  lastShown = shown
  return new Set(shown.filter((i) => i !== 'sep').map((i) => i.act))
}

// what each action needs, from what its call needs (not read off the menu code)
const ONLY_OTHERS = ['follow', 'block', 'mute', 'no_pings', 'hide_in_tab', 'whisper', 'mention']
const ALWAYS = ['copy_name', 'card', 'note', 'logs']

function expectFor({ own, mod, signedOut, platform, feed }) {
  const yes = new Set(ALWAYS)
  const add = (ok, ...ids) => {
    if (ok) for (const i of ids) yes.add(i)
  }
  const other = !own
  add(other, ...ONLY_OTHERS.filter((i) => !(feed && i === 'no_pings'))) // a feed post carries no ping row
  add(other && !signedOut, 'dm') // a heatsync dm needs an account
  add(!feed, 'reply', 'copy_message', 'copy_to_input')
  add(feed, 'bookmark')
  add(feed && other && !signedOut, 'upvote')
  add(feed && other, 'report')
  add(feed && own, 'edit', 'delete')
  add(!feed && other && platform === 'twitch', 'viewer_card')
  // moderation: you mod the room and it is not your own line (twitch refuses a delete of a moderator's own)
  const m = !feed && mod && other
  add(m, 'delete_message', 'timeout', 'ban', 'unban')
  add(m && platform !== 'youtube', 'mod_tools')
  add(m && platform === 'twitch', 'warn', 'blocked_terms')
  add(!feed && !signedOut, 'pin') // the pin goes through a heatsync login (any mod, any line of the room)
  return yes
}

const CHECKED = [
  ...ONLY_OTHERS,
  'dm',
  'reply',
  'copy_name',
  'copy_message',
  'copy_to_input',
  'card',
  'note',
  'logs',
  'viewer_card',
  'bookmark',
  'upvote',
  'report',
  'edit',
  'delete',
  'delete_message',
  'timeout',
  'ban',
  'unban',
  'mod_tools',
  'warn',
  'blocked_terms',
  'pin',
]

for (const platform of ['twitch', 'kick', 'youtube'])
  for (const feed of [false, true])
    for (const own of [false, true])
      for (const mod of [false, true])
        for (const signedOut of [false, true]) {
          if (feed && (mod || platform !== 'twitch')) continue // a feed post is no room's line
          const c = { own, mod, signedOut, platform, feed }
          test(`${platform} ${feed ? 'feed post' : 'chat row'} · ${own ? 'own' : 'theirs'} · ${mod ? 'mod' : 'no mod'} · ${signedOut ? 'signed out' : 'signed in'}`, () => {
            const got = actsFor(c)
            const want = expectFor(c)
            const wrong = CHECKED.filter((a) => got.has(a) !== want.has(a)).map((a) =>
              got.has(a) ? `${a} shown but cannot work` : `${a} hidden but works`,
            )
            expect(wrong).toEqual([])
          })
        }

test('your own row offers no one to follow, block, mute, whisper, dm or mention, and no moderation of yourself', () => {
  const got = actsFor({ own: true, mod: true, signedOut: false, platform: 'twitch', feed: false })
  for (const a of [...ONLY_OTHERS, 'dm', 'delete_message', 'timeout', 'ban']) expect(got.has(a)).toBe(false)
  expect(got.has('reply')).toBe(true)
})

// docs/MENUS.md of the site, written out again here (not read from the code): the order every app's row menu keeps
const LIST = [
  'held_allow held_deny delete_message timeout purge ban unban warn shoutout blocked_terms chat_modes shield mod_tools vip unvip mod unmod pin unpin',
  'reply mention whisper dm',
  'copy_name copy_message copy_link copy_thread copy_to_input quote',
  'follow unfollow block unblock mute unmute no_pings allow_pings hide_in_tab unhide_in_tab paint_hide paint_show',
  'card profile logs filter viewer_card note',
].map((g) => g.split(' '))

describe('a chat row lists its items in the shared order', () => {
  for (const platform of ['twitch', 'kick', 'youtube'])
    for (const mod of [false, true])
      test(`${platform} · ${mod ? 'mod' : 'no mod'}`, () => {
        actsFor({ own: false, mod, signedOut: false, platform, feed: false })
        const group = (act) => LIST.findIndex((g) => g.includes(act))
        const at = (act) => LIST[group(act)].indexOf(act)
        let prev = null
        let sep = false
        for (const item of lastShown) {
          if (item === 'sep') {
            expect(prev).not.toBeNull() // never first
            expect(sep).toBe(false) // never doubled
            sep = true
            continue
          }
          expect(group(item.act)).toBeGreaterThan(-1) // a row the list names
          if (prev) {
            expect(group(item.act) >= group(prev.act)).toBe(true)
            if (group(item.act) === group(prev.act)) expect(sep).toBe(false)
            else expect(sep).toBe(true) // one separator between groups
            if (group(item.act) === group(prev.act)) expect(at(item.act) >= at(prev.act)).toBe(true)
          }
          prev = item
          sep = false
        }
        expect(sep).toBe(false) // never last
      })
})
