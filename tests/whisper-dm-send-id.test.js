/**
 * A dm line carries one send id from the press of send until it goes up (the site's rule, server/lib/dm-send-once):
 * a retry of the same line (refused, or the answer was lost) reuses it so the server answers it instead of storing
 * it twice; a different line, another person, or the same words after the first went up gets a new one.
 * Harness: the shipped dm id helpers and sendWhisperMessage, with the network edge stubbed.
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const SRC = readFileSync(join(import.meta.dir, '..', 'src', 'multichat', 'whispers.js'), 'utf8')
const start = SRC.indexOf('const hsDmPending = new Map()')
const end = SRC.indexOf('\nfunction retryAuthFailedWhispers() {', start)
const CODE = SRC.slice(start, end)

function harness(answers) {
  const sent = []
  const stubs = {
    whisperUsers: new Map([
      ['hs:7', { platform: 'heatsync', userId: '7', displayName: 'a', color: '#fff' }],
      ['hs:8', { platform: 'heatsync', userId: '8', displayName: 'b', color: '#fff' }],
    ]),
    whisperTimeline: [],
    trimWhisperTimeline: () => {},
    lastWhisperKey: null,
    currentTab: 'whispers',
    renderWhispersTab: () => {},
    injectInlineNotif: () => {},
    whisperSaveDebounced: () => {},
    sendTwitchWhisper: async () => ({ ok: true }),
    apiFetch: async (_path, o) => {
      sent.push(o.body)
      const a = answers.shift()
      if (a instanceof Error) throw a
      return a ?? { ok: true }
    },
    showToast: () => {},
    dmRefsShip: () => ({ refs: undefined, used: [] }),
    dmRefsClean: () => null,
    lawNoteSent: () => {},
    t: (k) => k,
    document: { querySelectorAll: () => [], createElement: () => ({}) },
  }
  const names = Object.keys(stubs)
  const send = new Function(...names, `${CODE}\nreturn sendWhisperMessage`)(...names.map((n) => stubs[n]))
  return { send, sent }
}
const FAIL = { ok: false, error: 'nope' }

describe('a dm line keeps its send id until it goes up', () => {
  test('every dm carries an id the server accepts', async () => {
    const { send, sent } = harness([])
    await send('hs:7', 'hello')
    expect(sent[0].sendId).toMatch(/^[A-Za-z0-9-]{1,64}$/)
  })
  test('a retry after a refused or lost send reuses the id', async () => {
    const { send, sent } = harness([FAIL, new Error('timeout')])
    await send('hs:7', 'hello')
    await send('hs:7', 'hello')
    await send('hs:7', 'hello')
    expect(sent[1].sendId).toBe(sent[0].sendId)
    expect(sent[2].sendId).toBe(sent[0].sendId)
  })
  test('a newly typed line, or the same words to someone else, is another dm', async () => {
    const { send, sent } = harness([FAIL, FAIL, FAIL])
    await send('hs:7', 'hello')
    await send('hs:7', 'hello there')
    await send('hs:8', 'hello')
    expect(new Set(sent.map((b) => b.sendId)).size).toBe(3)
  })
  test('two lines in flight keep their own ids', async () => {
    const { send, sent } = harness([FAIL, FAIL])
    await send('hs:7', 'one')
    await send('hs:7', 'two')
    await send('hs:7', 'one')
    await send('hs:7', 'two')
    expect(sent[2].sendId).toBe(sent[0].sendId)
    expect(sent[3].sendId).toBe(sent[1].sendId)
    expect(sent[1].sendId).not.toBe(sent[0].sendId)
  })
  test('the same words again after the first went up is a new dm', async () => {
    const { send, sent } = harness([])
    await send('hs:7', 'ok')
    await send('hs:7', 'ok')
    expect(sent[1].sendId).not.toBe(sent[0].sendId)
  })
})
