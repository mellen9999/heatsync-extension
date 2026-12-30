/**
 * A youtube name is learned as yours only from a row youtube shows as the signed-in account's.
 *
 * The send's confirm watcher used to take the first row that loosely says our words, so a stranger's "gg wp"
 * (or the same "gg") landing first used to be read as ours: their name became self and every later line
 * of theirs was stamped with our send id and folded away. Now the name is taken only when the row's
 * author is the one named in the box's own author chip (the signed-in account, in the same chat frame).
 *
 * The real handleSendRelay (youtube-content.js), self-identity.js, hs-origins.js and merged-tab.js run;
 * input.js's echo dedup is carved as in the other own-send tests.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const MC = join(import.meta.dir, '..', 'src', 'multichat')
const read = (f) => readFileSync(join(MC, f), 'utf8')
const YTC = readFileSync(join(import.meta.dir, '..', 'src', 'content', 'youtube-content.js'), 'utf8')
const INPUT = read('input.js')
const SELFID = read('self-identity.js')
const between = (src, a, b) => src.slice(src.indexOf(a), src.indexOf(b, src.indexOf(a) + a.length))
const ECHO_DEDUP = between(INPUT, '// Echo dedup — suppress own message echoes', '// Own-reply echo bar.')
const SEND_YT = between(INPUT, 'async function sendYoutubeMessage(', '// ====')
const RELAY = between(YTC, 'async function handleSendRelay(msg) {', '// ─── Moderation Relay')

const saved = {}
const GLOBALS = [
  'document',
  'window',
  'Element',
  'InputEvent',
  'MutationObserver',
  'safeSendMessage',
  'log',
  'ytSelfName',
  'stripDupBypass',
  '_unkickEmotes',
  'hsOriginStamp',
  'isSelf',
  'selfNamesFor',
  'setSelfHsNames',
  'setSelfYtName',
  'forgetYtNameIfSignedOut',
]
const realNow = Date.now
let clock = 0 // each test starts past the 5s the box's chip is remembered for
let chip // the signed-in account's name in the box's own chip
let origins
let lib
let id
let mkInput
let relay
let fire // the observer's callback
let onClick

class FakeElement {
  constructor(author, text) {
    this.author = author
    this.text = text
  }
  querySelector(sel) {
    if (sel === '#message') return { textContent: this.text }
    if (sel === '#author-name') return { textContent: this.author }
    return null
  }
}

beforeAll(async () => {
  for (const k of GLOBALS) saved[k] = globalThis[k]
  const input = { getAttribute: () => null, focus() {}, dispatchEvent() {}, textContent: '' }
  const sendBtn = { disabled: false, click: () => onClick?.() }
  globalThis.Element = FakeElement
  globalThis.InputEvent = class {}
  globalThis.MutationObserver = class {
    constructor(cb) {
      fire = (rows) => cb([{ addedNodes: rows }])
    }
    observe() {}
    disconnect() {}
  }
  globalThis.window = { getSelection: () => ({ removeAllRanges() {}, addRange() {} }) }
  globalThis.document = {
    getElementById: () => null,
    createRange: () => ({
      selectNodeContents() {},
      collapse() {},
      insertNode() {},
      setStartAfter() {},
      setEndAfter() {},
    }),
    createTextNode: () => ({}),
    querySelector: (sel) => {
      if (sel === 'yt-live-chat-text-input-field-renderer') return { querySelector: () => input }
      if (sel === 'yt-live-chat-item-list-renderer #items') return {}
      if (sel === 'yt-live-chat-message-input-renderer yt-live-chat-author-chip')
        return chip == null ? null : { textContent: chip }
      if (sel === '#send-button button') return sendBtn
      return null
    },
  }
  Date.now = () => realNow() + clock
  globalThis.log = () => {}
  globalThis.ytSelfName = () => chip || ''
  relay = new Function(`${RELAY.replace('async function handleSendRelay', 'return async function handleSendRelay')}`)()
  const SI = new Function(
    `${SELFID}\nreturn { isSelf, selfNamesFor, setSelfHsNames, setSelfYtName, forgetYtNameIfSignedOut }`,
  )()
  Object.assign(globalThis, SI)
  const { stripDupBypass } = new Function(
    `const DUP_BYPASS_CHAR = '\\u{E0000}'\n${between(read('irc.js'), 'function stripDupBypass(', '\n}\n')}\n}\nreturn { stripDupBypass }`,
  )()
  globalThis.stripDupBypass = stripDupBypass
  globalThis._unkickEmotes = (s) => String(s ?? '')
  globalThis.safeSendMessage = (m) => {
    if (m.type === 'youtube_send_message') return Promise.resolve(globalThis.__ytResp)
    if (m.type === 'yt_session_status') return Promise.resolve({ loggedIn: globalThis.__ytSession })
    return Promise.resolve({ data: { origins: [] } })
  }
  origins = await import('../src/multichat/hs-origins.js')
  globalThis.hsOriginStamp = origins.hsOriginStamp
  lib = await import('../src/multichat/merged-tab.js')
  mkInput = new Function(
    'scope',
    `with (scope) {
      const _onceGuardsInput = {}
      ${ECHO_DEDUP}
      ${SEND_YT}
      return { trackSentMessage, peekSentId, sendYoutubeMessage }
    }`,
  )
})
afterAll(() => {
  for (const k of GLOBALS) {
    if (saved[k] === undefined) delete globalThis[k]
    else globalThis[k] = saved[k]
  }
  delete globalThis.__ytResp
  delete globalThis.__ytSession
  Date.now = realNow
})
beforeEach(() => {
  clock += 10_000
  chip = 'devownpvp'
  id = 0
  globalThis.setSelfHsNames({})
  globalThis.setSelfYtName('')
})

/** run the real confirm watcher; `rows` are what the chat list shows after our click */
const confirmWith = async (text, rows) => {
  onClick = () => setTimeout(() => fire(rows.map(([a, t]) => new FakeElement(a, t))), 0)
  return relay({ text, awaitConfirm: true })
}

describe('what the confirm watcher says is ours', () => {
  test("our own row, the chip's name: learned", async () => {
    const r = await confirmWith('gg', [['devownpvp', 'gg']])
    expect(r.ok).toBe(true)
    expect(r.ytSelf).toBe('devownpvp')
  })
  test('a stranger\'s "gg wp" and nothing of ours: not confirmed, never called sent', async () => {
    const r = await confirmWith('gg', [['somebody', 'gg wp']])
    expect(r).toEqual({ ok: false, error: 'send_not_confirmed' })
  }, 8000)
  test('a stranger\'s "hi" or "hiya" is not our "hi" landing', async () => {
    const r = await confirmWith('hi', [
      ['somebody', 'hi'],
      ['other', 'hiya'],
    ])
    expect(r).toEqual({ ok: false, error: 'send_not_confirmed' })
  }, 8000)
  test('a stranger first, then our own row: confirmed on ours', async () => {
    const r = await confirmWith('hi', [
      ['somebody', 'hi'],
      ['devownpvp', 'hi'],
    ])
    expect(r.ok).toBe(true)
    expect(r.ytSelf).toBe('devownpvp')
  })
  test('an emote-only stranger row (no text) never confirms a send', async () => {
    const r = await confirmWith('hi', [['somebody', '']])
    expect(r.ok).toBe(false)
  }, 8000)
  test('a stranger posting the identical words before ours: only ours is learned', async () => {
    const r = await confirmWith('gg', [
      ['somebody', 'gg'],
      ['devownpvp', 'gg'],
    ])
    expect(r.ytSelf).toBe('devownpvp')
  })
  test('no chip on the page (signed out, no input chip): nothing learned', async () => {
    chip = null
    const r = await confirmWith('gg', [['devownpvp', 'gg']])
    expect(r.ytSelf).toBeUndefined()
  })
})

describe('what the composer does with the answer', () => {
  test('only ytSelf teaches the name; ytUsername alone never does', async () => {
    const d = mkInput(globalThis)
    globalThis.__ytResp = { ok: true, ytUsername: 'somebody' }
    await d.sendYoutubeMessage('gg', 'vid')
    expect(globalThis.selfNamesFor('youtube')).not.toContain('somebody')
    globalThis.__ytResp = { ok: true, ytUsername: 'devownpvp', ytSelf: 'devownpvp' }
    await d.sendYoutubeMessage('gg', 'vid')
    expect(globalThis.selfNamesFor('youtube')).toContain('devownpvp')
  })
  test('another heatsync account forgets it', () => {
    chip = null
    globalThis.setSelfYtName('devownpvp')
    expect(globalThis.selfNamesFor('youtube')).toContain('devownpvp')
    globalThis.setSelfHsNames({ username: 'someoneelse' })
    expect(globalThis.selfNamesFor('youtube')).not.toContain('devownpvp')
  })
  test('the page signing in as another youtube account forgets it', () => {
    chip = null
    globalThis.setSelfYtName('devownpvp')
    expect(globalThis.selfNamesFor('youtube')).toContain('devownpvp')
    chip = 'newaccount'
    clock += 10_000
    globalThis.selfNamesFor('youtube') // reads the chip
    expect(globalThis.selfNamesFor('youtube')).not.toContain('devownpvp')
  })
})

describe('an empty chip and a changed account', () => {
  const settle = () => new Promise((r) => setTimeout(r, 0))
  test('an empty chip is no verdict: the name stays, nothing matches the empty', () => {
    globalThis.setSelfYtName('devownpvp')
    chip = ''
    clock += 10_000
    expect(globalThis.selfNamesFor('youtube')).toContain('devownpvp')
    expect(globalThis.isSelf({ user: '' }, 'youtube')).toBe(false)
  })
  test('empty, then a different account: the old name is gone', () => {
    chip = 'devownpvp'
    globalThis.setSelfYtName('devownpvp')
    clock += 10_000
    chip = ''
    expect(globalThis.selfNamesFor('youtube')).toContain('devownpvp')
    clock += 10_000
    chip = 'newaccount'
    expect(globalThis.selfNamesFor('youtube')).not.toContain('devownpvp')
  })
  test('an empty chip with the youtube session gone is signed out: the name is forgotten', async () => {
    globalThis.setSelfYtName('devownpvp')
    chip = ''
    clock += 10_000
    globalThis.__ytSession = false
    globalThis.forgetYtNameIfSignedOut()
    await settle()
    expect(globalThis.selfNamesFor('youtube')).not.toContain('devownpvp')
  })
  test('an empty chip with the session still there (slow mode, members-only) keeps it', async () => {
    globalThis.setSelfYtName('devownpvp')
    chip = ''
    clock += 10_000
    globalThis.__ytSession = true
    globalThis.forgetYtNameIfSignedOut()
    await settle()
    expect(globalThis.selfNamesFor('youtube')).toContain('devownpvp')
  })
})

describe('a stranger is never stamped or folded', () => {
  const row = (platform, user, text, at, extra) => ({
    platform: platform === 'twitch' ? undefined : platform,
    user,
    text,
    time: at,
    id: `r${++id}`,
    channel: 'nl_vorbo',
    ...extra,
  })
  const witness = (d, m) => {
    if (globalThis.isSelf(m, 'youtube'))
      origins.hsWitnessOwnEcho('youtube', m.originKey, m.id, d.peekSentId(m.text, m.arrive ?? m.time, m.id, m.time))
  }
  const users = (rows) => lib.foldSimulcastLegs(rows, []).map((m) => m.user)

  test('the stranger who tried to be learned stays visible beside our line', async () => {
    await confirmWith('gg', [['somebody', 'gg wp']])
    const d = mkInput(globalThis)
    d.trackSentMessage('gg', 'twitch', 'syn-a', 2, false, 's-a', undefined, ['twitch', 'youtube'])
    const at = Date.now()
    const t = row('twitch', 'devown', 'gg', at + 100)
    origins.hsOriginNote('twitch', t.id, 's-a')
    const stranger = row('youtube', 'somebody', 'gg', at + 4000, { originKey: 'nl_vorbo' })
    witness(d, stranger)
    expect(stranger.hsSendId).toBeUndefined()
    expect(users([t, stranger])).toHaveLength(2)
  })

  test('two identical sends 2s apart: the two echoes pair one to one, two rows in all', () => {
    globalThis.setSelfYtName('devownpvp')
    const d = mkInput(globalThis)
    const at = Date.now()
    d.trackSentMessage('gg', 'twitch', 'syn-b1', 2, false, 's-b1', undefined, ['twitch', 'youtube'])
    d.trackSentMessage('gg', 'twitch', 'syn-b2', 2, false, 's-b2', undefined, ['twitch', 'youtube'])
    const entries = [at, at + 2000]
    // the two sends carry their own times
    const t1 = row('twitch', 'devown', 'gg', entries[0] + 100)
    const t2 = row('twitch', 'devown', 'gg', entries[1] + 100)
    origins.hsOriginNote('twitch', t1.id, 's-b1')
    origins.hsOriginNote('twitch', t2.id, 's-b2')
    const y1 = row('youtube', '@devownpvp', 'gg', at + 9000, { originKey: 'nl_vorbo' })
    const y2 = row('youtube', '@devownpvp', 'gg', at + 11000, { originKey: 'nl_vorbo' })
    witness(d, y1)
    witness(d, y2)
    witness(d, y1) // the same echo asking again gets the same answer
    origins.hsOriginStamp(y1)
    origins.hsOriginStamp(y2)
    expect([y1.hsSendId, y2.hsSendId].sort()).toEqual(['s-b1', 's-b2'])
    expect(users([t1, y1, t2, y2])).toHaveLength(2)
  })

  test('a send that went to twitch only pairs with no native youtube line', () => {
    globalThis.setSelfYtName('devownpvp')
    const d = mkInput(globalThis)
    d.trackSentMessage('gg', 'twitch', 'syn-d', 2, false, 's-d', undefined, ['twitch'])
    const at = Date.now()
    const t = row('twitch', 'devown', 'gg', at + 100)
    origins.hsOriginNote('twitch', t.id, 's-d')
    const native = row('youtube', '@devownpvp', 'gg', at + 20_000, { originKey: 'nl_vorbo' })
    witness(d, native)
    origins.hsOriginStamp(native)
    expect(native.hsSendId).toBeUndefined()
    expect(users([t, native])).toHaveLength(2)
  })
  test("a local clock 20s ahead of youtube's still folds once", () => {
    globalThis.setSelfYtName('devownpvp')
    const d = mkInput(globalThis)
    d.trackSentMessage('gg', 'twitch', 'syn-e', 2, false, 's-e', undefined, ['twitch', 'youtube'])
    const at = Date.now()
    const t = row('twitch', 'devown', 'gg', at + 100)
    origins.hsOriginNote('twitch', t.id, 's-e')
    // arrives 9s after the send on the pane's clock; youtube's own stamp reads 11s before the send
    const y = row('youtube', '@devownpvp', 'gg', at - 11_000, { originKey: 'nl_vorbo', arrive: at + 9000 })
    witness(d, y)
    expect(users([t, y])).toHaveLength(1)
  })
  test('a five-minute-old line with the same words on page load pairs with nothing', () => {
    globalThis.setSelfYtName('devownpvp')
    const d = mkInput(globalThis)
    d.trackSentMessage('gg', 'twitch', 'syn-f', 2, false, 's-f', undefined, ['twitch', 'youtube'])
    const at = Date.now()
    const old = row('youtube', '@devownpvp', 'gg', at - 300_000, { originKey: 'nl_vorbo', arrive: at + 2000 })
    witness(d, old)
    origins.hsOriginStamp(old)
    expect(old.hsSendId).toBeUndefined()
  })
  test('an echo stamped well before the send cannot match it', () => {
    const d = mkInput(globalThis)
    d.trackSentMessage('hello', 'twitch', 'syn-c', 2, false, 's-c', undefined, ['twitch', 'youtube'])
    expect(d.peekSentId('hello', Date.now() - 20_000, 'e-early', Date.now() - 20_000)).toBe('')
    expect(d.peekSentId('hello', Date.now() + 3_000, 'e-skew', Date.now() - 3_000)).toBe('s-c')
  })
})
