/**
 * Your reply to a twitch chatter, sent to twitch and kick, shows as one row, the earliest leg standing. Kick's copy
 * lands first about half the time and carries no reply (the chatter is on twitch), so the row had no gray "@name"
 * line above it whenever kick stood (ennortix to wollip, 12-06). The twitch leg folded into the row lends the context
 * the standing copy lacks; view-level like the badges: a kick-only view draws kick's own copy as kick sent it.
 */
import { afterAll, expect, test } from 'bun:test'

globalThis.isSelf = () => false
globalThis._unkickEmotes = (s) => String(s ?? '')
const lib = await import('../src/multichat/merged-tab.js')
afterAll(() => {
  delete globalThis.isSelf
  delete globalThis._unkickEmotes
})

const T0 = 1_700_000_000_000
const REPLY = { id: 'parent-1', user: 'wollip', text: 'well, if it is not', userId: '77' }
const line = (platform, dt, extra = {}) => ({
  platform,
  user: 'ennortix',
  channel: 'room',
  text: '@wollip more for me',
  time: T0 + dt,
  hsSendId: 'send-1',
  ...extra,
})

test('the kick leg stands; the twitch leg folded into it lends the reply it carries', () => {
  const kick = line('kick', 0)
  const twitch = line('twitch', 40, { replyTo: REPLY })
  expect(lib.foldSimulcastLegs([kick, twitch])).toEqual([kick])
  expect(lib.legTraitsOf(kick)?.replyTo).toEqual(REPLY)
  expect(kick.replyTo).toBeUndefined() // the buffer's copy is not touched
})

test('the twitch leg stands with its own reply: nothing is lent', () => {
  const twitch = line('twitch', 0, { replyTo: REPLY })
  const kick = line('kick', 40)
  expect(lib.foldSimulcastLegs([twitch, kick])).toEqual([twitch])
  expect(lib.legTraitsOf(twitch)).toBeNull()
})

test('a line that is no reply lends none, and a leg of another send lends nothing', () => {
  const kick = line('kick', 0)
  const twitch = line('twitch', 40)
  lib.foldSimulcastLegs([kick, twitch])
  expect(lib.legTraitsOf(kick)).toBeNull()
  const other = line('twitch', 60, { hsSendId: 'send-2', replyTo: REPLY })
  expect(lib.foldSimulcastLegs([line('kick', 0), other])).toHaveLength(2)
})

test('a leg already dropped from the pane (hidden) still lends its reply', () => {
  const kick = line('kick', 0)
  const dropped = line('twitch', 40, { replyTo: REPLY, hidden: true })
  expect(lib.foldSimulcastLegs([kick], [dropped])).toEqual([kick])
  expect(lib.legTraitsOf(kick)?.replyTo).toEqual(REPLY)
})

test("a /me on the twitch leg keeps its action look when kick's plain copy stands", () => {
  const kick = line('kick', 0)
  const twitch = line('twitch', 40, { isAction: true })
  expect(lib.foldSimulcastLegs([kick, twitch])).toEqual([kick])
  expect(lib.legTraitsOf(kick)?.isAction).toBe(true)
  expect(kick.isAction).toBeUndefined()
})
