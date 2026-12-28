/**
 * A kick ban or timeout says who did it.
 *
 * Kick's own realtime socket names the banned person and nobody else, so the line read "x was banned" with no
 * moderator, while the server's kick-moderation frame (a webhook, only for channels whose broadcaster authorised
 * heatsync) carries `moderator` and the site shows it. The frame is now read: it is paired with the line kick's
 * socket drew (a moderator it names reaches that line), or draws the line when kick's socket never told it.
 * Never two lines for one action. Worker half: the real service worker. Panel half: the shipped methods.
 */
import { afterEach, describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { bootSw, disposeAll } from './harness/sw.js'

afterEach(disposeAll)

const AUTH = { name: 'auth', value: 'tok-1', domain: 'heatsync.org' }
const got = async (frame) => {
  const sw = await bootSw({ cookies: [AUTH], tabs: [{ id: 7, url: 'https://kick.com/zq7' }], sockets: 'open' })
  sw.socket().receive(frame)
  await sw.settle()
  return sw.broadcasts('kick_moderation').map((m) => m.message)
}

describe('the server frame reaches the tabs', () => {
  const frame = {
    type: 'kick-moderation',
    platform: 'kick',
    channel: 'zq7',
    action: 'timeout',
    username: 'troll',
    userId: 99,
    durationSec: 600,
    moderator: 'modguy',
    timestamp: 1,
  }
  test('as the tap event shape, with who did it and where it came from', async () => {
    expect(await got(frame)).toEqual([
      {
        type: 'kick_moderation',
        action: 'timeout',
        channel: 'zq7',
        targetUser: 'troll',
        targetUserId: '99',
        banDuration: 600,
        moderator: 'modguy',
        fromServer: true,
      },
    ])
  })
  test('a ban has no duration', async () => {
    const [m] = await got({ ...frame, action: 'ban', durationSec: 0 })
    expect(m).toMatchObject({ action: 'ban', banDuration: 0, moderator: 'modguy' })
  })
  test("a delete (no moderator, kick's socket carries it), a bad room or no name reaches nobody", async () => {
    expect(await got({ ...frame, action: 'delete', messageId: 'm1' })).toEqual([])
    expect(await got({ ...frame, channel: '../x' })).toEqual([])
    expect(await got({ ...frame, username: '' })).toEqual([])
  })
  test('hostile names are cut and stripped of control characters', async () => {
    const [m] = await got({ ...frame, moderator: `a\u0007${'b'.repeat(80)}`, username: 'x\u0000y' })
    expect(m.moderator).toBe(`a b${'b'.repeat(37)}`)
    expect(m.targetUser).toBe('x y')
  })
})

describe('the panel pairs the two witnesses', () => {
  const IRC = readFileSync(join(import.meta.dir, '..', 'src', 'multichat', 'irc.js'), 'utf8')
  const methods = IRC.slice(IRC.indexOf('  ingestModeration(message, opts) {'), IRC.indexOf('  _startWatchdog() {'))

  function rig() {
    const emitted = []
    const tr = (k, a = []) => `${k}:${a.join('|')}`
    const K = new Function(
      't',
      'modLenWords',
      'emitted',
      `let tick = 0
       const visualNowOrd = () => ++tick
       class K {
         constructor() {
           this.kept = []
           this.channels = new Map([['zq7', { getAll: () => [], push: (m) => this.kept.push(m) }]])
           this._modPairs = new Map()
         }
         emit(ev, m) { emitted.push([ev, m, m.text]) }
         _consumeSelfMod() { return false }
         ${methods}
       }
       return K`,
    )(tr, (n) => String(n), emitted)
    const k = new K()
    const kinds = () => emitted.map(([ev, , text]) => (ev === 'message' ? `draw:${text}` : `by:${text}`))
    return { k, emitted, kinds }
  }
  const tap = { type: 'kick_moderation', channel: 'zq7', action: 'timeout', targetUser: 'troll', banDuration: 598 }
  const srv = { ...tap, banDuration: 600, moderator: 'modguy', fromServer: true }

  test("kick's socket first: its line is drawn, then learns the moderator; nothing is drawn twice", () => {
    const r = rig()
    r.k.ingestModeration(tap)
    r.k.ingestModeration(srv)
    expect(r.kinds()).toEqual(['draw:mc_ircx_timed_out_dur:troll|598', 'by:mc_ircx_timed_out_by:troll|600|modguy'])
    expect(r.emitted[0][1]).toBe(r.emitted[1][1]) // the very line on screen
  })
  test("the server's frame first: it draws the line with the moderator, kick's socket then adds nothing", () => {
    const r = rig()
    r.k.ingestModeration(srv)
    r.k.ingestModeration(tap)
    expect(r.kinds()).toEqual(['draw:mc_ircx_timed_out_by:troll|600|modguy'])
  })
  test("the server's frame alone (kick's socket never told it) still draws the line", () => {
    const r = rig()
    r.k.ingestModeration({ ...srv, action: 'ban', banDuration: 0 })
    expect(r.kinds()).toEqual(['draw:mc_ircx_banned_by:troll|modguy'])
  })
  test('a ban the server names no moderator for leaves the line as it was', () => {
    const r = rig()
    r.k.ingestModeration(tap)
    r.k.ingestModeration({ ...srv, moderator: '' })
    expect(r.kinds()).toEqual(['draw:mc_ircx_timed_out_dur:troll|598'])
  })
  test("a drawn line is kept in the room's buffer, where a tab of several chats reads it", () => {
    const r = rig()
    r.k.ingestModeration(tap)
    expect(r.k.kept.map((m) => m.noticeType)).toEqual(['timeout_success'])
    r.k.ingestModeration({ ...srv, moderator: '' }) // its other witness draws nothing and keeps nothing
    expect(r.k.kept).toHaveLength(1)
  })
  test('a second timeout of the same person from the same source is a second action, drawn', () => {
    const r = rig()
    r.k.ingestModeration(tap)
    r.k.ingestModeration(tap)
    expect(r.kinds()).toHaveLength(2)
    expect(r.kinds().every((k) => k.startsWith('draw:'))).toBe(true)
  })
  test('a ban is not the timeout it follows, and another person is another action', () => {
    const r = rig()
    r.k.ingestModeration(tap)
    r.k.ingestModeration({ ...srv, action: 'ban', banDuration: 0 })
    r.k.ingestModeration({ ...srv, targetUser: 'other' })
    expect(r.kinds().filter((k) => k.startsWith('draw:'))).toHaveLength(3)
  })
  test('after a minute the pairing is forgotten', () => {
    const r = rig()
    const real = Date.now
    r.k.ingestModeration(tap)
    Date.now = () => real() + 61_000
    try {
      r.k.ingestModeration(srv)
    } finally {
      Date.now = real
    }
    expect(r.kinds().filter((k) => k.startsWith('draw:'))).toHaveLength(2)
  })
  test('the page patches the line on screen', () => {
    const main = readFileSync(join(import.meta.dir, '..', 'src', 'multichat', 'main.js'), 'utf8')
    expect(main).toContain("kickChat.on('notice-by', patchModNoticeBy)")
  })
})
