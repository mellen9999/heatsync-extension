/**
 * Your own twitch+kick send shows once when the two platforms know you by different names.
 *
 * 11-29: mellen (twitch `mellen`, kick `mellenpvp`) sent to a merged twitch+kick tab and every line
 * drew twice, both [H]: the twitch echo with his badges, kick's bare. The kick echo carried no send id
 * (its witness only runs for a row that is already known to be yours) and the by-name fold had two
 * different names and no kick self name to go on. The client made the send, so it claims the legs by
 * what it did: the words, the platforms, the time.
 *
 * The real foldSimulcastLegs (merged-tab.js) runs.
 */
import { afterAll, beforeEach, describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const MC = join(import.meta.dir, '..', 'src', 'multichat')
const IRC = readFileSync(join(MC, 'irc.js'), 'utf8')
const fn = (src, name) => {
  const start = src.indexOf(`function ${name}(`)
  return src.slice(start, src.indexOf('\n}\n', start) + 2)
}
let SELF = { twitch: ['mellen'], kick: [] }
let SENDS = []
globalThis.stripDupBypass = new Function(`const DUP_BYPASS_CHAR = '\\u{E0000}'
${fn(IRC, 'stripDupBypass')}
return stripDupBypass`)()
globalThis._unkickEmotes = (s) => String(s ?? '').replace(/\[emote:\d+:([^\]]+)\]/g, '$1')
globalThis.isSelf = (m, p) => (SELF[p] || []).includes(String(m.user || '').toLowerCase())
globalThis.selfNamesFor = (p) => [...(SELF[p] || [])]
globalThis.recentOwnSends = () => SENDS
globalThis.hsOriginStamp = () => {}
const lib = await import('../src/multichat/merged-tab.js')
afterAll(() => {
  for (const k of ['stripDupBypass', '_unkickEmotes', 'isSelf', 'selfNamesFor', 'recentOwnSends', 'hsOriginStamp'])
    delete globalThis[k]
})

const T0 = 1_795_880_948_000
const row = (platform, user, text, dt, extra) => ({
  platform: platform === 'twitch' ? undefined : platform,
  user,
  text,
  time: T0 + dt,
  id: `${platform}-${user}-${dt}`,
  channel: 'nl_kripp',
  ...extra,
})
const sent = (text, dt, extra) => ({ text, time: T0 + dt, legs: ['twitch', 'kick'], kickName: '', ...extra })
const shown = (rows) => lib.foldSimulcastLegs(rows, [])

beforeEach(() => {
  SELF = { twitch: ['mellen'], kick: [] } // the kick name is not known yet
  SENDS = []
})

describe('own send, different names', () => {
  test('twitch echo first, kick echo second: one row', () => {
    SENDS = [sent('ARENA', 0)]
    const out = shown([row('twitch', 'mellen', 'ARENA', 100), row('kick', 'mellenpvp', 'ARENA', 1000)])
    expect(out).toHaveLength(1)
    expect(out[0].user).toBe('mellen')
  })
  test('kick echo first (whole second), twitch second: one row', () => {
    SENDS = [sent('ARENA', 0)]
    const out = shown([row('kick', 'mellenpvp', 'ARENA', 0), row('twitch', 'mellen', 'ARENA', 300)])
    expect(out).toHaveLength(1)
  })
  test('the kick name is known at send time', () => {
    SELF.kick = ['someoldname'] // a stale heatsync name, the session's is the one it was posted under
    SENDS = [sent('ARENA', 0, { kickName: 'mellenpvp' })]
    expect(shown([row('twitch', 'mellen', 'ARENA', 100), row('kick', 'mellenpvp', 'ARENA', 1000)])).toHaveLength(1)
  })
  test('a stale kick name, the same account on both rows by the twitch id: one row', () => {
    SELF.kick = ['someoldname']
    SENDS = [sent('ARENA', 0)]
    const out = shown([
      row('twitch', 'mellen', 'ARENA', 100, { userId: '42' }),
      row('kick', 'mellenpvp', 'ARENA', 1000, { _uidTwitch: '42' }),
    ])
    expect(out).toHaveLength(1)
  })
  test('a send the client did not make (no record) keeps the by-name rule: two rows', () => {
    expect(shown([row('twitch', 'mellen', 'ARENA', 100), row('kick', 'mellenpvp', 'ARENA', 1000)])).toHaveLength(2)
  })
})

describe('somebody else', () => {
  test('a stranger typing the same words on kick is a second row when your kick name is known', () => {
    SELF.kick = ['mellenpvp']
    SENDS = [sent('ARENA', 0)]
    const out = shown([row('twitch', 'mellen', 'ARENA', 100), row('kick', 'randomguy', 'ARENA', 1000)])
    expect(out).toHaveLength(2)
  })
  test('your kick echo folds, the stranger beside it stays: two rows, never three or one', () => {
    SELF.kick = ['mellenpvp']
    SENDS = [sent('ARENA', 0)]
    const out = shown([
      row('twitch', 'mellen', 'ARENA', 100),
      row('kick', 'randomguy', 'ARENA', 500),
      row('kick', 'mellenpvp', 'ARENA', 1000),
    ])
    expect(out.map((m) => m.user)).toEqual(['mellen', 'randomguy'])
  })
  test('a stranger typing it on twitch while your twitch echo stands stays a row', () => {
    SENDS = [sent('ARENA', 0)]
    const out = shown([row('twitch', 'mellen', 'ARENA', 100), row('twitch', 'randomguy', 'ARENA', 200)])
    expect(out).toHaveLength(2)
  })
})

describe('the same words sent twice', () => {
  test('two identical own sends fold one to one: two rows, not one and not four', () => {
    SENDS = [sent('gm', 0), sent('gm', 8000)]
    const out = shown([
      row('twitch', 'mellen', 'gm', 100),
      row('kick', 'mellenpvp', 'gm', 1000),
      row('twitch', 'mellen', 'gm', 8100),
      row('kick', 'mellenpvp', 'gm', 9000),
    ])
    expect(out).toHaveLength(2)
  })
  test('re-rendering the same buffers gives the same answer', () => {
    SENDS = [sent('gm', 0), sent('gm', 8000)]
    const rows = [
      row('twitch', 'mellen', 'gm', 100),
      row('kick', 'mellenpvp', 'gm', 1000),
      row('twitch', 'mellen', 'gm', 8100),
      row('kick', 'mellenpvp', 'gm', 9000),
    ]
    expect(shown(rows)).toHaveLength(2)
    expect(shown(rows)).toHaveLength(2)
  })
})
