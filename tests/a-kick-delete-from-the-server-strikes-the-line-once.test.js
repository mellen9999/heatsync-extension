/**
 * A deleted kick line is struck from either witness.
 *
 * Kick's own realtime socket tells the delete, and so does the server's kick-moderation frame (the site strikes the
 * line from the frame). A lull on kick's socket must not leave a deleted line standing, and the two must never
 * strike or note it twice. Worker half: the real service worker. Panel half: the shipped method.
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
    action: 'delete',
    messageId: 'm1',
    timestamp: 1,
  }
  test('as the tap event shape, naming the line by its id', async () => {
    expect(await got(frame)).toEqual([
      { type: 'kick_moderation', action: 'delete', channel: 'zq7', targetMsgId: 'm1', fromServer: true },
    ])
  })
  test('a bad room or no id reaches nobody', async () => {
    expect(await got({ ...frame, channel: '../x' })).toEqual([])
    expect(await got({ ...frame, messageId: '' })).toEqual([])
    expect(await got({ ...frame, messageId: undefined })).toEqual([])
  })
})

describe('the panel strikes the line once', () => {
  const IRC = readFileSync(join(import.meta.dir, '..', 'src', 'multichat', 'irc.js'), 'utf8')
  const methods = IRC.slice(IRC.indexOf('  ingestModeration(message, opts) {'), IRC.indexOf('  _startWatchdog() {'))
  function rig() {
    const emitted = []
    const lines = [
      { id: 'm1', user: 'kira' },
      { id: 'm2', user: 'leo' },
    ]
    const K = new Function(
      't',
      'modLenWords',
      'emitted',
      'lines',
      `let tick = 0
       const visualNowOrd = () => ++tick
       class K {
         constructor() {
           this.channels = new Map([['zq7', { getAll: () => lines, push: () => {} }]])
           this._modPairs = new Map()
         }
         emit(ev, m) { emitted.push([ev, m]) }
         _consumeSelfMod() { return false }
         ${methods}
       }
       return K`,
    )(
      (k) => k,
      (n) => String(n),
      emitted,
      lines,
    )
    return { k: new K(), emitted, lines }
  }
  const tap = { type: 'kick_moderation', channel: 'zq7', action: 'delete', targetMsgId: 'm1' }
  const srv = { ...tap, fromServer: true }

  test("the server's frame alone strikes the line (kick's socket never told it)", () => {
    const r = rig()
    r.k.ingestModeration(srv)
    expect(r.lines.map((m) => !!m.cleared)).toEqual([true, false])
    expect(r.lines[0].clearedReason).toBe('deleted')
  })
  test("kick's socket first, then the server's frame: struck once, the second says nothing", () => {
    const r = rig()
    r.k.ingestModeration(tap)
    const after = r.emitted.length
    r.k.ingestModeration(srv)
    expect(r.emitted).toHaveLength(after)
    expect(r.lines[0].clearedReason).toBe('deleted')
  })
  test("the server's frame first, then kick's socket: the same", () => {
    const r = rig()
    r.k.ingestModeration(srv)
    const after = r.emitted.length
    r.k.ingestModeration(tap)
    expect(r.emitted).toHaveLength(after)
  })
  test('another line is another delete', () => {
    const r = rig()
    r.k.ingestModeration(srv)
    r.k.ingestModeration({ ...srv, targetMsgId: 'm2' })
    expect(r.lines.every((m) => m.cleared)).toBe(true)
  })
})
