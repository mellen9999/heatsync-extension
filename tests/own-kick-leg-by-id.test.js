/**
 * Your own kick leg folds by kick's message id, never by guessing from words.
 *
 * 11-29: mellen (twitch `mellen`, kick `mellenpvp`) sent to a merged twitch+kick tab and every line drew
 * twice. Kick answers our POST with the posted message's id and sender; the extension stamps that id
 * with the send's id at once, so the kick echo folds exactly whenever it lands and under whatever name,
 * and the kick login is learned from that answer, nowhere else. An unknown self name never lets a
 * stranger's identical line be folded or dropped: a brief double beats a hidden line.
 *
 * The real foldSimulcastLegs, hs-origins.js and input.js's echo dedup (carved) run.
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
let kickNameSet
let posted
const saved = {}
const GLOBALS = [
  'stripDupBypass',
  '_unkickEmotes',
  'isSelf',
  'selfNamesFor',
  'hsOriginStamp',
  'safeSendMessage',
  'setSelfKickName',
  'document',
]
let origins
let lib
let mk

beforeAll(async () => {
  for (const k of GLOBALS) saved[k] = globalThis[k]
  const { stripDupBypass } = new Function(`${STRIP}\nreturn { stripDupBypass }`)()
  globalThis.stripDupBypass = stripDupBypass
  globalThis._unkickEmotes = (s) => String(s ?? '').replace(/\[emote:\d+:([^\]]+)\]/g, '$1')
  globalThis.isSelf = (m, p) => (SELF[p] || []).includes(String(m.user || '').toLowerCase())
  globalThis.selfNamesFor = (p) => [...(SELF[p] || [])]
  globalThis.safeSendMessage = (m) => {
    if (m.type === 'api_fetch' && m.method === 'POST') posted.push(m.body)
    return Promise.resolve({ data: { origins: [] } })
  }
  globalThis.setSelfKickName = (n) => {
    kickNameSet = n
    SELF.kick = n ? [String(n).toLowerCase()] : []
  }
  globalThis.document = { getElementById: () => null }
  origins = await import('../src/multichat/hs-origins.js')
  globalThis.hsOriginStamp = origins.hsOriginStamp
  lib = await import('../src/multichat/merged-tab.js')
  mk = new Function(
    'scope',
    `with (scope) {
      const _onceGuardsInput = {}
      ${STRIP}
      ${ECHO_DEDUP}
      return { trackSentMessage, isSentEcho, noteKickReply, entries: () => _recentSentMessages }
    }`,
  )
})
afterAll(() => {
  for (const k of GLOBALS) {
    if (saved[k] === undefined) delete globalThis[k]
    else globalThis[k] = saved[k]
  }
})

const T0 = 1_795_880_948_000
let n = 0
const row = (platform, user, text, dt, extra) => ({
  platform: platform === 'twitch' ? undefined : platform,
  user,
  text,
  time: T0 + dt,
  id: `m${++n}`,
  channel: 'nl_kripp',
  ...extra,
})
const shown = (rows) => lib.foldSimulcastLegs(rows, [])
const users = (rows) => shown(rows).map((m) => m.user)

beforeEach(() => {
  SELF = { twitch: ['mellen'], kick: [] } // the kick name is not known
  kickNameSet = undefined
  posted = []
})

describe("the fold, by the stamp kick's answer gives the echo", () => {
  test('stamp known before the rows: one row, whatever the kick name', () => {
    const t = row('twitch', 'mellen', 'ARENA', 100)
    const k = row('kick', 'mellenpvp', 'ARENA', 1000)
    origins.hsOriginNote('twitch', t.id, 's-a')
    origins.hsOriginNote('kick', k.id, 's-a')
    expect(users([t, k])).toEqual(['mellen'])
  })
  test('rows first, the stamp lands after: the next fold joins them', () => {
    const t = row('twitch', 'mellen', 'ARENA2', 100)
    const k = row('kick', 'mellenpvp', 'ARENA2', 1000)
    expect(users([t, k])).toHaveLength(2)
    origins.hsOriginNote('twitch', t.id, 's-b')
    origins.hsOriginNote('kick', k.id, 's-b')
    expect(users([t, k])).toEqual(['mellen'])
  })
  test('no stamp ever and the kick name unknown: two rows, a brief double', () => {
    expect(users([row('twitch', 'mellen', 'gm1', 100), row('kick', 'mellenpvp', 'gm1', 1000)])).toHaveLength(2)
  })
  test('a stranger with the same words, no stamp: stays visible, your stamped echo folds', () => {
    const t = row('twitch', 'mellen', 'gm2', 100)
    const stranger = row('kick', 'randomguy', 'gm2', 500)
    const mine = row('kick', 'mellenpvp', 'gm2', 1000)
    origins.hsOriginNote('twitch', t.id, 's-c')
    origins.hsOriginNote('kick', mine.id, 's-c')
    expect(users([t, stranger, mine])).toEqual(['mellen', 'randomguy'])
    expect(users([t, mine, stranger])).toEqual(['mellen', 'randomguy'])
  })
  test('your account on both rows (the twitch id kick resolved) folds with no stamp', () => {
    expect(
      users([
        row('twitch', 'mellen', 'gm3', 100, { userId: '42' }),
        row('kick', 'mellenpvp', 'gm3', 1000, { _uidTwitch: '42' }),
      ]),
    ).toEqual(['mellen'])
    expect(
      users([
        row('twitch', 'mellen', 'gm4', 100, { userId: '42' }),
        row('kick', 'randomguy', 'gm4', 1000, { _uidTwitch: '77' }),
      ]),
    ).toHaveLength(2)
  })
  test('a known kick name still folds by name', () => {
    SELF.kick = ['mellenpvp']
    expect(users([row('twitch', 'mellen', 'gm5', 100), row('kick', 'mellenpvp', 'gm5', 1000)])).toEqual(['mellen'])
  })
})

describe("kick's answer to the send", () => {
  test('an echo drawn before the answer is asked to fold the moment the stamp exists', () => {
    let asked = 0
    globalThis.scheduleMergedRender = () => asked++
    origins.hsKickSendAck('nl_kripp', { messageId: 'kick-late', username: null }, 's-i', 'late')
    delete globalThis.scheduleMergedRender
    expect(asked).toBe(1)
  })
  test('stamps the message, posts the origin now and teaches the kick login', () => {
    origins.hsKickSendAck('NL_Kripp', { messageId: 'kick-uuid-1', username: 'mellenpvp' }, 's-d', 'ARENA')
    expect(kickNameSet).toBe('mellenpvp')
    const echo = { platform: 'kick', id: 'kick-uuid-1', user: 'whoever', text: 'ARENA', channel: 'nl_kripp', time: T0 }
    origins.hsOriginStamp(echo)
    expect(echo.hsSendId).toBe('s-d')
    expect(posted.map((b) => [b.platform, b.channel, b.message_id, b.send_id])).toEqual([
      ['kick', 'nl_kripp', 'kick-uuid-1', 's-d'],
    ])
  })
  test('an answer with no message id teaches nothing it was not told and posts nothing', () => {
    origins.hsKickSendAck('x', { username: null }, 's-e', 'hi')
    expect(kickNameSet).toBeUndefined()
    expect(posted).toEqual([])
  })
})

describe("kick's reply gave no message id", () => {
  const echo = (platform, user, text, id) => ({ platform, user, text, id, channel: 'nl_kripp', time: Date.now() })
  const sendTwoLegs = (d, text, sid) => {
    globalThis.noteKickReply = d.noteKickReply
    d.trackSentMessage(text, 'twitch', `syn-${sid}`, 2, false, sid)
    d.isSentEcho(text, 'twitch', echo('twitch', 'mellen', text, `tw-${sid}`))
  }
  test('an unknown self name keeps the old text match for that kick leg', () => {
    const d = mk(globalThis)
    sendTwoLegs(d, 'no id here', 's-j')
    origins.hsKickSendAck('nl_kripp', { messageId: null, username: null }, 's-j', 'no id here')
    expect(d.isSentEcho('no id here', 'kick', echo('kick', 'mellenpvp', 'no id here', 'k-j'))).toBe(true)
    delete globalThis.noteKickReply
  })
  test('a reply with an id is strict: a stranger is never dropped', () => {
    const d = mk(globalThis)
    sendTwoLegs(d, 'has id', 's-k')
    origins.hsKickSendAck('nl_kripp', { messageId: 'k-mine-k', username: null }, 's-k', 'has id')
    expect(d.isSentEcho('has id', 'kick', echo('kick', 'randomguy', 'has id', 'k-str'))).toBe(false)
    expect(d.isSentEcho('has id', 'kick', echo('kick', 'mellenpvp', 'has id', 'k-mine-k'))).toBe(true)
    delete globalThis.noteKickReply
  })
  test('a known name that is not the sender is unchanged: shown', () => {
    SELF.kick = ['someoneelse']
    const d = mk(globalThis)
    sendTwoLegs(d, 'known name', 's-l')
    origins.hsKickSendAck('nl_kripp', { messageId: null, username: null }, 's-l', 'known name')
    expect(d.isSentEcho('known name', 'kick', echo('kick', 'mellenpvp', 'known name', 'k-l'))).toBe(false)
    delete globalThis.noteKickReply
  })
})

describe('the live drop', () => {
  const echo = (platform, user, text, id) => ({ platform, user, text, id, channel: 'nl_kripp', time: Date.now() })
  test('a stranger is never dropped while your name is unknown; your stamped echo is', () => {
    const d = mk(globalThis)
    d.trackSentMessage('hello there', 'twitch', 'syn-1', 2, false, 's-f')
    const twitchEcho = echo('twitch', 'mellen', 'hello there', 'tw-f')
    expect(d.isSentEcho('hello there', 'twitch', twitchEcho)).toBe(false) // the first echo draws
    const stranger = echo('kick', 'randomguy', 'hello there', 'k-stranger')
    expect(d.isSentEcho('hello there', 'kick', stranger)).toBe(false)
    origins.hsOriginNote('kick', 'k-mine', 's-f')
    const mine = echo('kick', 'mellenpvp', 'hello there', 'k-mine')
    expect(d.isSentEcho('hello there', 'kick', mine)).toBe(true)
  })
  test('the send id beats a stale kick name: the stamped echo is ours', () => {
    SELF.kick = ['oldaccount']
    const d = mk(globalThis)
    d.trackSentMessage('account switch', 'twitch', 'syn-3', 2, false, 's-h')
    d.isSentEcho('account switch', 'twitch', echo('twitch', 'mellen', 'account switch', 'tw-h'))
    origins.hsOriginNote('kick', 'k-h', 's-h')
    expect(d.isSentEcho('account switch', 'kick', echo('kick', 'mellenpvp', 'account switch', 'k-h'))).toBe(true)
    expect(d.isSentEcho('account switch', 'kick', echo('kick', 'mellenpvp', 'account switch', 'k-other'))).toBe(false)
  })
  test('a known name that is not the sender is still never dropped', () => {
    SELF.kick = ['mellenpvp']
    const d = mk(globalThis)
    d.trackSentMessage('hello again', 'twitch', 'syn-2', 2, false, 's-g')
    d.isSentEcho('hello again', 'twitch', echo('twitch', 'mellen', 'hello again', 'tw-g'))
    expect(d.isSentEcho('hello again', 'kick', echo('kick', 'randomguy', 'hello again', 'k-r'))).toBe(false)
    expect(d.isSentEcho('hello again', 'kick', echo('kick', 'mellenpvp', 'hello again', 'k-m'))).toBe(true)
  })
})
