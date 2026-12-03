/**
 * Your own youtube leg folds by its stamp however late youtube's echo comes back.
 *
 * 11-29: a send to a merged twitch + youtube tab drew twice, both [H]: the twitch echo with the owner's
 * badges, youtube's echo (`@mellenpvp`, the youtube name) bare. youtube's chat reaches the pane by poll,
 * 5-25s after the send; the own-echo witness asked for the send's id only inside the 10s dedup window,
 * so a late echo got no id, was never stamped and stayed a second row. The witness now matches the echo
 * on its own time (nearest send of those words within a minute), notes the stamp at once, and the youtube
 * name is learned from the send's own answer.
 *
 * The real foldSimulcastLegs, hs-origins.js and input.js's echo dedup (carved) run; the social.js
 * handler's witness line is pinned by a source check.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const MC = join(import.meta.dir, '..', 'src', 'multichat')
const read = (f) => readFileSync(join(MC, f), 'utf8')
const INPUT = read('input.js')
const IRC = read('irc.js')
const between = (src, a, b) => src.slice(src.indexOf(a), src.indexOf(b, src.indexOf(a) + a.length))
const ECHO_DEDUP = between(INPUT, '// Echo dedup — suppress own message echoes', '// Own-reply echo bar.')
const fn = (src, name) => {
  const start = src.indexOf(`function ${name}(`)
  return src.slice(start, src.indexOf('\n}\n', start) + 2)
}
const STRIP = `const DUP_BYPASS_CHAR = '\\u{E0000}'\n${fn(IRC, 'stripDupBypass')}`

let SELF
let posted
const saved = {}
const GLOBALS = [
  'stripDupBypass',
  '_unkickEmotes',
  'isSelf',
  'selfNamesFor',
  'hsOriginStamp',
  'hsYtRealId',
  'hsYtSupersedes',
  'safeSendMessage',
  'document',
]
let origins
let lib
let mk

beforeAll(async () => {
  for (const k of GLOBALS) saved[k] = globalThis[k]
  globalThis.stripDupBypass = new Function(`${STRIP}\nreturn stripDupBypass`)()
  globalThis._unkickEmotes = (s) => String(s ?? '')
  globalThis.isSelf = (m, p) =>
    (SELF[p] || []).includes(
      String(m.user || '')
        .toLowerCase()
        .replace(/^@/, ''),
    )
  globalThis.selfNamesFor = (p) => [...(SELF[p] || [])]
  globalThis.safeSendMessage = (m) => {
    if (m.type === 'api_fetch' && m.method === 'POST') posted.push(m.body)
    return Promise.resolve({ data: { origins: [] } })
  }
  globalThis.document = { getElementById: () => null }
  origins = await import('../src/multichat/hs-origins.js')
  globalThis.hsOriginStamp = origins.hsOriginStamp
  globalThis.hsYtRealId = origins.hsYtRealId
  globalThis.hsYtSupersedes = origins.hsYtSupersedes
  lib = await import('../src/multichat/merged-tab.js')
  mk = new Function(
    'scope',
    `with (scope) {
      const _onceGuardsInput = {}
      ${STRIP}
      ${ECHO_DEDUP}
      return { trackSentMessage, peekSentId }
    }`,
  )
})
afterAll(() => {
  for (const k of GLOBALS) {
    if (saved[k] === undefined) delete globalThis[k]
    else globalThis[k] = saved[k]
  }
})

let n = 0
const row = (platform, user, text, at, extra) => ({
  platform: platform === 'twitch' ? undefined : platform,
  user,
  text,
  time: at,
  id: `y${++n}`,
  channel: 'nl_kripp',
  ...extra,
})
const users = (rows) => lib.foldSimulcastLegs(rows, []).map((m) => m.user)

// what social.js does with a youtube line: the witness, with the echo's own time
const witness = (d, m) => {
  if (globalThis.isSelf(m, 'youtube'))
    origins.hsWitnessOwnEcho('youtube', m.originKey, m.id, d.peekSentId(m.text, m.time))
}

beforeEach(() => {
  SELF = { twitch: ['mellen'], kick: [], youtube: [] }
  posted = []
})

test("the social handler asks for the id on the echo's own time", () => {
  expect(read('social.js')).toContain('peekSentId(ytMsg.text, Date.now(), ytMsg.id, ytMsg.time)')
})

describe('a youtube echo that comes back late', () => {
  test('18s after the send, youtube name learned: stamped, one row', () => {
    SELF.youtube = ['mellenpvp']
    const d = mk(globalThis)
    d.trackSentMessage('ya just hit 40', 'twitch', 'syn-1', 2, false, 's-y1', undefined, ['twitch', 'youtube'])
    const entryTime = Date.now()
    const t = row('twitch', 'mellen', 'ya just hit 40', entryTime + 200)
    origins.hsOriginNote('twitch', t.id, 's-y1')
    const y = row('youtube', '@mellenpvp', 'ya just hit 40', entryTime + 18_000, { originKey: 'nl_kripp' })
    witness(d, y)
    expect(users([t, y])).toEqual(['mellen'])
    expect(posted.map((b) => [b.platform, b.send_id])).toEqual([['youtube', 's-y1']])
  })
  test('a tab with no origins key still folds locally (a watch?v= url has none)', () => {
    SELF.youtube = ['mellenpvp']
    const d = mk(globalThis)
    d.trackSentMessage('no key', 'twitch', 'syn-2', 2, false, 's-y2', undefined, ['twitch', 'youtube'])
    const at = Date.now()
    const t = row('twitch', 'mellen', 'no key', at + 100)
    origins.hsOriginNote('twitch', t.id, 's-y2')
    const y = row('youtube', '@mellenpvp', 'no key', at + 12_000)
    witness(d, y)
    expect(users([t, y])).toEqual(['mellen'])
    expect(posted).toEqual([])
  })
  test('two identical sends a half minute apart: each echo takes the nearest send', () => {
    SELF.youtube = ['mellenpvp']
    const d = mk(globalThis)
    const at = Date.now()
    d.trackSentMessage('gm', 'twitch', 'syn-3', 2, false, 's-y3', undefined, ['twitch', 'youtube'])
    const e1 = d.peekSentId('gm', at + 15_000, undefined, at + 15_000)
    expect(e1).toBe('s-y3')
  })
  test('a line of the same words long after any send gets no id', () => {
    SELF.youtube = ['mellenpvp']
    const d = mk(globalThis)
    d.trackSentMessage('old words', 'twitch', 'syn-4', 2, false, 's-y4', undefined, ['twitch', 'youtube'])
    expect(d.peekSentId('old words', Date.now() + 5 * 60_000, undefined, Date.now() + 5 * 60_000)).toBe('')
  })
  test('your youtube name unknown and nothing stamped: two rows, never a guess', () => {
    const d = mk(globalThis)
    d.trackSentMessage('who am i', 'twitch', 'syn-5', 2, false, 's-y5', undefined, ['twitch', 'youtube'])
    const at = Date.now()
    const t = row('twitch', 'mellen', 'who am i', at + 100)
    origins.hsOriginNote('twitch', t.id, 's-y5')
    const y = row('youtube', '@mellenpvp', 'who am i', at + 9000, { originKey: 'nl_kripp' })
    witness(d, y)
    expect(users([t, y])).toHaveLength(2)
  })
  test('a stranger with the same words and no stamp stays visible', () => {
    SELF.youtube = ['mellenpvp']
    const d = mk(globalThis)
    d.trackSentMessage('lol', 'twitch', 'syn-6', 2, false, 's-y6', undefined, ['twitch', 'youtube'])
    const at = Date.now()
    const t = row('twitch', 'mellen', 'lol', at + 100)
    origins.hsOriginNote('twitch', t.id, 's-y6')
    const stranger = row('youtube', '@somebody', 'lol', at + 9000, { originKey: 'nl_kripp' })
    witness(d, stranger)
    expect(users([t, stranger])).toHaveLength(2)
  })

  // 12-03: youtube's page shows a send under a short placeholder id at once, then the poller delivers the
  // line under youtube's real id (40-char "Ch..."). The placeholder took the send's claim, so the real
  // echo got no id and drew as a second bare [H] row beside the twitch one.
  test('a placeholder id then the real id: the real echo takes the send too, one row', () => {
    SELF.youtube = ['mellenpvp']
    const d = mk(globalThis)
    d.trackSentMessage('lets get it', 'twitch', 'syn-7', 2, false, 's-y7', undefined, ['twitch', 'youtube'])
    const at = Date.now()
    const t = row('twitch', 'mellen', 'lets get it', at + 100)
    origins.hsOriginNote('twitch', t.id, 's-y7')
    const mkY = (id, ms) => row('youtube', '@mellenpvp', 'lets get it', at + ms, { id, originKey: 'nl_kripp' })
    const early = mkY('pending_local_echo_id_27ch', 50)
    const real = mkY(`ChwKGkNOe${'a'.repeat(31)}`, 5000)
    for (const y of [early, real]) {
      const sid = d.peekSentId(y.text, y.time, y.id, y.time)
      origins.hsWitnessOwnEcho('youtube', y.originKey, y.id, sid)
    }
    expect(users([t, early, real])).toEqual(['mellen'])
  })
})
