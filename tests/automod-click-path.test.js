// automod-queue.js click path (allow/deny on a held line), shipped source over a fake buffer and
// background: what is sent, what each answer does to the row, and what a repeat click does
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const SRC = readFileSync(join(import.meta.dir, '..', 'src', 'multichat', 'automod-queue.js'), 'utf8')
const fn = (name) => {
  const a = SRC.indexOf(`function ${name}(`)
  if (a === -1) throw new Error(`${name} moved`)
  return SRC.slice(a, SRC.indexOf('\n}\n', a) + 3)
}
const CODE = [
  'findAutomodChannel',
  'findAutomodRow',
  'markAutomodResolved',
  'clearAutomodExpiry',
  'resolveAutomodRow',
  'handleAutomodActionClick',
]
  .map(fn)
  .join('\n')

const flush = () => new Promise((r) => setTimeout(r, 0))

function load({ answer = { ok: true }, enabled = true, rows } = {}) {
  const sent = []
  const patched = []
  const store = {}
  const row = { type: 'automod-hold', msgId: 'm1', status: 'pending', errorText: null }
  const g = {
    config: { channels: [{ twitch: 'Chan' }] },
    irc: { channels: new Map([['chan', { getAll: () => rows ?? [row] }]]) },
    isEnabled: () => enabled,
    safeSendMessage: (m) => {
      sent.push(m)
      return typeof answer === 'function' ? answer(m) : Promise.resolve(answer)
    },
    patchAutomodRowDom: (r) => patched.push(r.status),
    t: (k) => k,
    cleanup: { clearTimeout() {} },
    localStorage: { getItem: (k) => store[k] ?? null, setItem: (k, v) => (store[k] = v) },
    AUTOMOD_RESOLVED_KEY: 'k',
    AUTOMOD_RESOLVED_TTL_MS: 1e9,
    _automodExpireTimers: new Map(),
  }
  const click = new Function(...Object.keys(g), `${CODE}\nreturn handleAutomodActionClick`)(...Object.values(g))
  const el = (id = 'm1', ch = 'CHAN') => ({ dataset: { msgId: id, msgChannel: ch } })
  return { click, el, sent, patched, row, store }
}

describe('automod allow/deny', () => {
  test('allow sends one automod_action, the row goes resolving then approved', async () => {
    const r = load()
    r.click(r.el(), 'allow')
    expect(r.row.status).toBe('resolving')
    await flush()
    expect(r.sent).toEqual([{ type: 'automod_action', msgId: 'm1', action: 'allow' }])
    expect(r.row.status).toBe('approved')
    expect(r.store.k).toContain('m1')
  })
  test('deny ends denied', async () => {
    const r = load()
    r.click(r.el(), 'deny')
    await flush()
    expect(r.sent[0].action).toBe('deny')
    expect(r.row.status).toBe('denied')
  })
  test('gone (twitch already decided) expires the row and remembers it resolved', async () => {
    const r = load({ answer: { ok: false, error: 'gone' } })
    r.click(r.el(), 'allow')
    await flush()
    expect(r.row.status).toBe('expired')
    expect(r.store.k).toContain('m1')
  })
  test('each refusal has its own sentence and keeps the buttons (error status)', async () => {
    for (const [error, text] of [
      ['relink_required', 'mc_automod_relink_toast'],
      ['auth_required', 'mc_automod_signin'],
      ['boom', 'mc_automod_error'],
    ]) {
      const r = load({ answer: { ok: false, error } })
      r.click(r.el(), 'allow')
      await flush()
      expect(r.row.status).toBe('error')
      expect(r.row.errorText).toBe(text)
    }
  })
  test('a rejected send lands in error too, never stuck on resolving', async () => {
    const r = load({ answer: () => Promise.reject(new Error('x')) })
    r.click(r.el(), 'allow')
    await flush()
    expect(r.row.status).toBe('error')
  })
  test('after an error the same row can be tried again', async () => {
    let n = 0
    const r = load({ answer: () => Promise.resolve(++n === 1 ? { ok: false, error: 'boom' } : { ok: true }) })
    r.click(r.el(), 'allow')
    await flush()
    r.click(r.el(), 'allow')
    await flush()
    expect(r.row.status).toBe('approved')
    expect(r.sent.length).toBe(2)
  })
  test('subsystem off, no ids, unknown hold or unknown channel: nothing is sent', async () => {
    const off = load({ enabled: false })
    off.click(off.el(), 'allow')
    const none = load()
    none.click({ dataset: {} }, 'allow')
    none.click(none.el('nope'), 'allow')
    none.click(none.el('m1', 'other'), 'allow')
    await flush()
    expect(off.sent.length + none.sent.length).toBe(0)
  })
  test('the channel is matched case-blind, the hold by exact id', async () => {
    const r = load()
    r.click(r.el('M1', 'chan'), 'allow')
    expect(r.sent.length).toBe(0)
    r.click(r.el('m1', 'chan'), 'allow')
    expect(r.sent.length).toBe(1)
  })
  test('a second click while the first is still out sends nothing more', async () => {
    const r = load({ answer: () => new Promise(() => {}) })
    r.click(r.el(), 'allow')
    r.click(r.el(), 'deny')
    expect(r.sent.length).toBe(1)
  })
  test('a click on a hold already approved sends nothing', async () => {
    const r = load()
    r.click(r.el(), 'allow')
    await flush()
    r.click(r.el(), 'deny')
    expect(r.sent.length).toBe(1)
  })
  test('a click on an expired hold sends nothing', async () => {
    const r = load({ answer: { ok: false, error: 'gone' } })
    r.click(r.el(), 'allow')
    await flush()
    r.click(r.el(), 'allow')
    expect(r.sent.length).toBe(1)
  })
})
