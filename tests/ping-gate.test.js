// "no pings" in the panel: a line from someone on the list still shows, but never pings — no mention mark
// (a reply to you included), no highlight-rule alert, no sound, no desktop notice, nothing in mentions.
// A blocked sender never pings either. Every ping path asks the one senderMayPing (ping-gate.js).
// The gate, isMention and ruleAlertsMention run from the real source; the call sites are read.

import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { gateRig } from './helpers/ping-gate-rig.js'

const ROOT = join(import.meta.dir, '..')
const read = (...p) => readFileSync(join(ROOT, ...p), 'utf8')
const GATE = read('src/multichat/ping-gate.js')
// the real row-namer of the menu (ctx-menu.js): it says where the name sits in the row's words
const CTX = read('src/multichat/ctx-menu.js')
const NAMED = CTX.slice(CTX.indexOf('function hsCtxNamed('), CTX.indexOf('/** A menu row whose action changed'))
const MENTIONS = read('src/multichat/mentions.js')
const MC = (f) => read('src/multichat', f)

const matcher = ({ blocked = () => false, ignores = [] } = {}) => {
  const rig = gateRig({ blocked, ignores })
  const g = {
    currentUsername: 'devown',
    selfKickName: '',
    selfYoutubeName: () => '',
    authState: { nick: null },
    isEnabled: () => true,
  }
  const api = new Function(
    ...Object.keys(g),
    'senderMayPing',
    `${MENTIONS.slice(MENTIONS.indexOf('function mentionWordHit('), MENTIONS.indexOf('// Browser notifications'))}
     return { isMention }`,
  )(...Object.values(g), rig.senderMayPing)
  const ruleSrc = MENTIONS.slice(MENTIONS.indexOf('function ruleAlertsMention('), MENTIONS.indexOf('// viaRule:'))
  const ruleAlertsMention = new Function('isEnabled', 'senderMayPing', `${ruleSrc}\nreturn ruleAlertsMention`)(
    () => true,
    rig.senderMayPing,
  )
  return { ...api, ruleAlertsMention, rig }
}
const line = (o = {}) => ({ user: 'someone', text: 'hey @devown', platform: 'twitch', ...o })

describe('senderMayPing', () => {
  test('anyone may, until they are on the list', () => {
    const g = gateRig({ ignores: ['twitch:bob'] })
    expect(g.senderMayPing(line({ user: 'amy' }))).toBe(true)
    expect(g.senderMayPing(line({ user: 'bob' }))).toBe(false)
    expect(g.senderMayPing(null)).toBe(true)
    expect(g.senderMayPing(undefined)).toBe(true)
  })

  test('one login on one platform: kick bob and youtube bob are other people; a twitch line has no platform field', () => {
    const g = gateRig({ ignores: ['twitch:bob'] })
    expect(g.senderMayPing({ user: 'bob' })).toBe(false) // twitch, as the panel reads a bare line
    expect(g.senderMayPing({ user: 'Bob', platform: 'twitch' })).toBe(false)
    expect(g.senderMayPing({ user: 'bob', platform: 'kick' })).toBe(true)
    expect(g.senderMayPing({ user: '@bob', platform: 'youtube' })).toBe(true)
  })

  test('a youtube handle is matched with or without its @, and yt is youtube', () => {
    const g = gateRig({ ignores: ['youtube:amy'] })
    expect(g.senderMayPing({ user: '@Amy', platform: 'youtube' })).toBe(false)
    expect(g.senderMayPing({ user: 'amy', platform: 'yt' })).toBe(false)
  })

  test('a blocked sender never may, on the platform they are blocked on', () => {
    const g = gateRig({ blocked: (u, p) => u === 'troll' && p === 'kick' })
    expect(g.senderMayPing({ user: 'troll', platform: 'kick' })).toBe(false)
    expect(g.senderMayPing({ user: 'troll', platform: 'twitch' })).toBe(true)
  })

  test('a feed post or a notification (no list for its platform) is never swallowed', () => {
    const g = gateRig({ ignores: ['twitch:heatsync', 'twitch:bob'] })
    expect(g.senderMayPing({ user: 'bob', platform: 'heatsync' })).toBe(true)
    expect(g.pingIgnoreKey('bob', 'heatsync')).toBe('')
  })
})

describe('the mention mark, the mentions list and the notice (isMention)', () => {
  test('a line from someone on the list that names you, or replies to you, is not a mention', () => {
    const { isMention } = matcher({ ignores: ['twitch:bob'] })
    expect(isMention(line({ user: 'bob' }))).toBe(false)
    expect(isMention(line({ user: 'bob', text: 'yeah agreed', replyTo: { user: 'devown' } }))).toBe(false)
  })

  test('everyone else still pings', () => {
    const { isMention } = matcher({ ignores: ['twitch:bob'] })
    expect(isMention(line({ user: 'amy' }))).toBe(true)
    expect(isMention(line({ user: 'amy', text: 'ok', replyTo: { user: 'devown' } }))).toBe(true)
    expect(isMention(line({ user: 'bob', platform: 'kick' }))).toBe(true)
  })

  test('a blocked sender cannot ping either', () => {
    const { isMention } = matcher({ blocked: (u) => u === 'troll' })
    expect(isMention(line({ user: 'troll' }))).toBe(false)
  })

  test('taking them off the list lets their next line ping', () => {
    const { isMention, rig } = matcher({ ignores: ['twitch:bob'] })
    expect(isMention(line({ user: 'bob' }))).toBe(false)
    rig.set([])
    expect(isMention(line({ user: 'bob' }))).toBe(true)
  })
})

describe('a highlight rule that asks to notify (ruleAlertsMention)', () => {
  test('lands in mentions for anyone but a no-pings sender', () => {
    const { ruleAlertsMention } = matcher({ ignores: ['twitch:bob'] })
    expect(ruleAlertsMention(line({ user: 'amy' }), { notify: true })).toBe(true)
    expect(ruleAlertsMention(line({ user: 'bob' }), { notify: true })).toBe(false)
  })
})

describe('every ping path asks the one question', () => {
  test("the rule's sound, on twitch, kick and youtube, asks before it plays", () => {
    expect(MC('main.js')).toMatch(/_frTw\?\.sound &&\s+senderMayPing\(msg\)/)
    expect(MC('main.js')).toMatch(/_frKi\?\.sound &&\s+senderMayPing\(msg\)/)
    expect(MC('social.js')).toMatch(/_frYt\?\.sound &&\s+senderMayPing\(ytMsg\)/)
  })

  test("isMention, a rule's notify and the backlog scan all use it, not a block check of their own", () => {
    expect(MENTIONS).toContain('if (!senderMayPing(msg)) return false')
    expect(MENTIONS).toContain('return senderMayPing(msg)')
    expect(MENTIONS).toContain('senderMayPing({ user: username, platform: rowPlatform })')
    expect(MENTIONS).not.toMatch(/isUserBlocked/)
  })

  test("a rule that alerts draws no accent on a no-pings sender's row; a plain colour rule still does", () => {
    expect(MC('main-messages.js')).toContain(
      'if (_frHL.highlight && !m.replay && !((_frHL.sound || _frHL.notify) && !senderMayPing(m)))',
    )
  })

  test('the native page: no mention mark and no background notice for a no-pings author', () => {
    const c = read('src/content/content.js')
    const fn = c.slice(c.indexOf('function highlightUserMentions('), c.indexOf('// Color @username mentions AND'))
    const gate = fn.indexOf('pingIgnores.has(userKey(messageAuthor')
    expect(gate).toBeGreaterThan(0)
    expect(gate).toBeLessThan(fn.indexOf("classList.add('hs-mentioned')"))
    expect(gate).toBeLessThan(fn.indexOf("type: 'mention_detected'"))
  })

  test('the file is in the bundle, after mentions.js', () => {
    const b = read('build.js')
    expect(b.indexOf("'ping-gate.js'")).toBeGreaterThan(b.indexOf("'mentions.js'"))
  })
})

describe('the list follows storage', () => {
  function load(initial) {
    const listeners = []
    const g = {
      api: {
        storage: {
          local: { get: async () => ({ ping_ignores: initial }) },
          onChanged: { add: (f) => listeners.push(f) },
        },
      },
      cleanup: { addListener: (ev, f) => ev.add(f) },
      canonPlatform: (p) => (p === 'yt' ? 'youtube' : p),
      isUserBlocked: () => false,
      currentTab: 'chat',
      renderSettingsTab: () => {},
      safeSendMessage: async () => ({ ok: true }),
      showToast: () => {},
      t: (k) => k,
    }
    const rig = new Function(
      ...Object.keys(g),
      `${GATE}\nreturn { senderMayPing, isPingIgnored, size: () => pingIgnores.size }`,
    )(...Object.values(g))
    return {
      rig,
      change: (v) => {
        for (const f of listeners) f({ ping_ignores: { newValue: v } }, 'local')
      },
    }
  }

  test('read at load, then every change the background writes', async () => {
    const { rig, change } = load(['twitch:bob', 7, null])
    await Promise.resolve()
    await Promise.resolve()
    expect(rig.size()).toBe(1) // junk entries dropped
    expect(rig.senderMayPing({ user: 'bob' })).toBe(false)
    change(['kick:amy'])
    expect(rig.senderMayPing({ user: 'bob' })).toBe(true)
    expect(rig.senderMayPing({ user: 'amy', platform: 'kick' })).toBe(false)
    change(undefined)
    expect(rig.size()).toBe(0)
  })
})

describe('the row menu and the click', () => {
  function world({ ignores = [], reply = { ok: true } } = {}) {
    const sent = []
    const toasts = []
    const g = {
      canonPlatform: (p) => (p === 'yt' ? 'youtube' : p),
      isUserBlocked: () => false,
      t: (k, a) => `${k}${a ? `:${a}` : ''}`,
      safeSendMessage: async (m) => {
        sent.push(m)
        return reply
      },
      showToast: (m, kind) => toasts.push([m, kind]),
    }
    const api = new Function(
      ...Object.keys(g),
      `${NAMED}${GATE.slice(0, GATE.indexOf('function _readPingIgnores'))}${GATE.slice(GATE.indexOf('// Flip one person.'))}
       pingIgnores = new Set(${JSON.stringify(ignores)})
       return { pingMenuItems, setPingIgnore }`,
    )(...Object.values(g))
    return { ...api, sent, toasts }
  }

  test('"no pings from x" for someone who pings, "allow pings from x" for someone who does not', () => {
    const off = world().pingMenuItems('bob', 'twitch', false)[0]
    expect(off.label).toBe('mc_input_ping_off:bob')
    // the menu's colour map: each way of the switch is its own action, the name is marked as a name
    expect(off.act).toBe('no_pings')
    expect(off.label.slice(...off.extra)).toBe('bob')
    expect(world({ ignores: ['twitch:bob'] }).pingMenuItems('bob', 'twitch', false)[0].act).toBe('allow_pings')
    expect(world({ ignores: ['twitch:bob'] }).pingMenuItems('bob', 'twitch', false)[0].label).toBe(
      'mc_input_ping_on:bob',
    )
  })

  test('no item for a feed post or a platform with no list', () => {
    expect(world().pingMenuItems('bob', 'twitch', true)).toEqual([])
    expect(world().pingMenuItems('bob', 'heatsync', false)).toEqual([])
  })

  test('the item sits right after mute in the row menu', () => {
    const src = MC('input.js')
    const menu = src.slice(src.indexOf('function openUserCtxMenu('))
    const mute = menu.indexOf('_toggleMcMute(username, platform)')
    const ping = menu.indexOf('...pingMenuItems(username, platform, !!feedDiv)')
    const hide = menu.indexOf("t('mc_input_unhide_in_tab')")
    expect(mute).toBeGreaterThan(0)
    expect(ping).toBeGreaterThan(mute)
    expect(ping).toBeLessThan(hide)
  })

  test('the click asks the background, then confirms', async () => {
    const w = world()
    await w.pingMenuItems('Bob', 'twitch', false)[0].fn()
    expect(w.sent).toEqual([{ type: 'ping_ignore_set', username: 'bob', platform: 'twitch', on: true }])
    expect(w.toasts).toEqual([['mc_ping_off_done:Bob', 'success']])
    const back = world({ ignores: ['kick:amy'] })
    await back.pingMenuItems('amy', 'kick', false)[0].fn()
    expect(back.sent[0]).toMatchObject({ on: false })
    expect(back.toasts).toEqual([['mc_ping_on_done:amy', 'success']])
  })

  test('a refusal is said out loud, a full list in its own words', async () => {
    const fail = world({ reply: { ok: false, error: 'failed' } })
    await fail.pingMenuItems('bob', 'twitch', false)[0].fn()
    expect(fail.toasts).toEqual([['mc_ping_save_failed', 'error']])
    const full = world({ reply: { ok: false, error: 'list_full' } })
    await full.pingMenuItems('bob', 'twitch', false)[0].fn()
    expect(full.toasts).toEqual([['mc_ping_list_full', 'error']])
  })
})

describe('settings: the list, one remove control per entry', () => {
  test('it sits right after the muted list in the system pane, and removing asks the background', () => {
    const s = MC('settings-ui.js')
    expect(s.indexOf('_renderPingIgnoreGroup() +')).toBeGreaterThan(s.indexOf('_renderMutedGroup() +'))
    expect(s).toContain('setPingIgnore(_pk[1], _pk[0], false)')
    const group = s.slice(s.indexOf('function _renderPingIgnoreGroup('), s.indexOf('// Action rows'))
    expect(group).toContain('hs-mc-ping-allow-btn')
    expect(group).toContain('mc_settings_no_ping_ignores')
  })
})
