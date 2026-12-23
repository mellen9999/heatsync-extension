/**
 * Plus in trouble (payment failed / ending / ended): the server's `notification:new` frame of kind plus, or the
 * unread payload's plus_notice for someone who was away, becomes a toast that opens the plus page. Not a count in
 * the badge, not a row in the mentions tab. The frame validator and the tell are the background's own code (carved
 * out of the shipped source); the words are src/multichat/plus-notice.js, carved and run against stubbed globals.
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { bgSource } from './bg-src.js'

const ROOT = join(import.meta.dir, '..')
const BG = bgSource()
const mc = (f) => readFileSync(join(ROOT, 'src', 'multichat', f), 'utf8')

function carve(code, head) {
  const start = code.indexOf(head)
  if (start === -1) throw new Error(`${head} not found — source drifted`)
  const end = code.indexOf('\n}', start)
  return code.slice(start, end + 2)
}

const { plusNoticeFrame } = new Function(`${carve(BG, 'function plusNoticeFrame(')}\nreturn { plusNoticeFrame }`)()
// a message to a tab goes through tabSend (the side panel's pseudo tab gets it down its port): the real one runs here
const TELL = `${carve(BG, 'function tabSend(')}\n${carve(BG, 'async function tellPlusNotice(')}`

/** the background's tell against fake tabs: `tabs` maps a tab id to whether its content script answers */
function tellRig(tabs, { down = false } = {}) {
  const sent = []
  const fetched = []
  const scope = {
    getMatchingTabs: async () => Object.keys(tabs).map((id) => ({ id: Number(id) })),
    PANEL_TAB_ID: -2,
    panelPorts: new Set(),
    browser: {
      tabs: {
        sendMessage: (id, m) => {
          sent.push([id, m])
          return tabs[id] ? Promise.resolve() : Promise.reject(new Error('no receiver'))
        },
      },
    },
    fetch: async (url, opts) => {
      fetched.push([url, JSON.parse(opts.body)])
      if (down) throw new Error('offline')
      return { ok: true }
    },
    AbortSignal,
  }
  const { tellPlusNotice } = new Function('scope', `with (scope) { ${TELL}\nreturn { tellPlusNotice } }`)(scope)
  return { tellPlusNotice, sent, fetched }
}

describe('the frame, validated', () => {
  test('a code and a date survive; the server-made words and url do not', () => {
    expect(
      plusNoticeFrame({ code: 'payment_failed', until: '2026-12-14T00:00:00.000Z', content: 'x', url: 'https://evil' }),
    ).toEqual({
      code: 'payment_failed',
      until: '2026-12-14T00:00:00.000Z',
    })
    expect(plusNoticeFrame({ code: 'ending', until: '2026-12-14T00:00:00Z' })).toEqual({
      code: 'ending',
      until: '2026-12-14T00:00:00.000Z',
    })
    expect(plusNoticeFrame({ code: 'ended', until: '2026-12-10T00:00:00.000Z' })?.code).toBe('ended')
  })
  test('a failed payment needs no date; ending and ended without one say nothing', () => {
    expect(plusNoticeFrame({ code: 'payment_failed', until: null })).toEqual({ code: 'payment_failed', until: null })
    expect(plusNoticeFrame({ code: 'payment_failed', until: 'nonsense' })).toEqual({
      code: 'payment_failed',
      until: null,
    })
    expect(plusNoticeFrame({ code: 'ending', until: null })).toBeNull()
    expect(plusNoticeFrame({ code: 'ended', until: 'nonsense' })).toBeNull()
  })
  test('any other code, shape or value is refused', () => {
    for (const bad of [
      null,
      undefined,
      {},
      { code: 'renewed' },
      { code: 'PAYMENT_FAILED' },
      { code: 7 },
      { code: ['ended'] },
      'ended',
    ]) {
      expect(plusNoticeFrame(bad)).toBeNull()
    }
  })
})

describe('the tell', () => {
  const notice = { code: 'ending', until: '2026-12-14T00:00:00.000Z' }
  test('every open tab gets the notice, and the server is told it was shown', async () => {
    const r = tellRig({ 1: true, 2: true })
    await r.tellPlusNotice(notice)
    expect(r.sent).toEqual([
      [1, { type: 'plus_notice', ...notice }],
      [2, { type: 'plus_notice', ...notice }],
    ])
    expect(r.fetched).toEqual([['https://heatsync.org/api/notifications/mark-read', { type: 'plus' }]])
  })
  test('with no tab that took it the notice stays unread, for the site or the next reconnect', async () => {
    const none = tellRig({})
    await none.tellPlusNotice(notice)
    expect(none.fetched).toEqual([])
    const dead = tellRig({ 7: false })
    await dead.tellPlusNotice(notice)
    expect(dead.fetched).toEqual([])
  })
  test('one tab that took it is enough', async () => {
    const r = tellRig({ 1: false, 2: true })
    await r.tellPlusNotice(notice)
    expect(r.fetched.length).toBe(1)
  })
  test('a refused frame sends nothing; a failing server is not an error', async () => {
    const r = tellRig({ 1: true })
    await r.tellPlusNotice(null)
    expect(r.sent).toEqual([])
    const down = tellRig({ 1: true }, { down: true })
    await expect(down.tellPlusNotice(notice)).resolves.toBeUndefined()
    expect(down.fetched.length).toBe(1)
  })
})

describe('wired', () => {
  test('a plus frame is a toast and never a count or a row', () => {
    expect(BG).toMatch(
      /case 'notification:new':\s*\n\s*log\([^\n]*\n(?:\s*\/\/[^\n]*\n)+\s*if \(msg\.kind === 'plus'\) \{\s*\n\s*void tellPlusNotice\(plusNoticeFrame\(msg\)\)\s*\n\s*break\s*\n\s*\}\s*\n\s*unreadNotifCount\+\+/,
    )
  })
  test('the unread payload answers for someone who was away', () => {
    expect(BG).toMatch(/if \(data\?\.plus_notice\) void tellPlusNotice\(plusNoticeFrame\(data\.plus_notice\)\)/)
  })
  test('the overlay turns the message into the toast', () => {
    expect(mc('main-storage.js')).toMatch(
      /if \(msg\.type === 'plus_notice'\) \{\s*\n\s*try \{\s*\n\s*hsPlusNoticeIn\(msg\)/,
    )
  })
  test('the toast: the warn look, 20 seconds, the whole of it opens the fixed plus page', () => {
    const notifs = mc('notifs.js')
    const block = carve(notifs, "  registerType('plus-notice', {").replace(/\n {2}\}\)\n$/, '')
    expect(block).toMatch(/layer: 'toast-stack'/)
    expect(block).toMatch(/timeout: 20000/)
    expect(block).toMatch(/hs-notif-toast-warn/)
    expect(block).toMatch(/window\.open\(HS_PLUS_URL, '_blank', 'noopener'\)/)
    expect(mc('plus-notice.js')).toMatch(/const HS_PLUS_URL = 'https:\/\/heatsync\.org\/plus'/)
  })
})

describe('the words', () => {
  function rig() {
    const emitted = []
    const scope = {
      t: (k, a) => (a ? `${k}[${a.join('|')}]` : k),
      HsNotifs: { emit: (type, data) => emitted.push([type, data]) },
    }
    const api = new Function(
      'scope',
      `with (scope) { ${mc('plus-notice.js')}\nreturn { hsPlusNoticeText, hsPlusNoticeIn, HS_PLUS_URL } }`,
    )(scope)
    return { ...api, emitted }
  }
  test('three sentences, the two with a date carry it in the reader’s format', () => {
    const r = rig()
    const date = new Date('2026-12-14T12:00:00.000Z').toLocaleDateString(undefined, {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
    })
    expect(r.hsPlusNoticeText('payment_failed', null)).toBe('mc_plus_payment_failed')
    expect(r.hsPlusNoticeText('ending', '2026-12-14T12:00:00.000Z')).toBe(`mc_plus_ending[${date}]`)
    expect(r.hsPlusNoticeText('ended', '2026-12-14T12:00:00.000Z')).toBe(`mc_plus_ended[${date}]`)
  })
  test('another code makes no sentence and no toast', () => {
    const r = rig()
    expect(r.hsPlusNoticeText('renewed', null)).toBe('')
    expect(r.hsPlusNoticeIn({ code: 'renewed' })).toBe(false)
    expect(r.hsPlusNoticeIn(null)).toBe(false)
    expect(r.emitted).toEqual([])
  })
  test('a notice is one toast keyed by what it is about', () => {
    const r = rig()
    expect(r.hsPlusNoticeIn({ code: 'ending', until: '2026-12-14T12:00:00.000Z', url: 'https://evil' })).toBe(true)
    expect(r.emitted.length).toBe(1)
    expect(r.emitted[0][0]).toBe('plus-notice')
    expect(r.emitted[0][1].key).toBe('ending|2026-12-14T12:00:00.000Z')
    expect(JSON.stringify(r.emitted[0][1])).not.toContain('evil')
  })
})
