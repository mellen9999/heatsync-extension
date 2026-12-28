/**
 * Report a feed post from its row menu: the site's seven reasons, the pick is the ask, one plain
 * answer, never on your own post, once per post per session. feed-report.js runs for real; the menu
 * is the real ctx-menu.js on a happy-dom page, and the wiring is the real openUserCtxMenu.
 */
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Window } from 'happy-dom'
import { t } from './en-t.js'
import { needsAccountGlobals } from './needs-account-globals.js'

const SRC = join(import.meta.dir, '..', 'src', 'multichat')
const read = (f) => readFileSync(join(SRC, f), 'utf8')
const REPORT = read('feed-report.js')
const MENU = ['overlay-keys.js', 'ctx-menu.js'].map(read).join('\n')
const INPUT = read('input.js')
const CAPS = `${read('menu-caps.js')}\n${read('menu-order.js')}`
const SLICE = INPUT.slice(
  INPUT.indexOf('function openUserCtxMenu('),
  INPUT.indexOf('// Expand a username/platform pair'),
)

const tick = () => new Promise((r) => setTimeout(r, 5))
let win
let doc
let calls
let toasts
let reply

function load({ auth = true } = {}) {
  win = new Window({ width: 1000, height: 800 })
  doc = win.document
  doc.body.innerHTML = '<button id="opener">row</button>'
  calls = []
  toasts = []
  const g = {
    document: doc,
    window: win,
    t,
    HS_DIR: () => 'ltr',
    hsAuthToken: auth,
    isOwnFeedPost: (m) => !!m.own,
    showToast: (m, k) => toasts.push([m, k]),
    apiFetch: async (path, opts = {}) => {
      calls.push({ path, method: opts.method, auth: opts.auth, body: opts.body })
      return reply(path)
    },
  }
  Object.assign(g, needsAccountGlobals(g.showToast, g.t, auth))
  const names =
    '{ showHsCtxMenu, initOwnedKeyups, FEED_REPORT_REASONS, feedReportable, feedReportItem, feedReportMenu, feedReportSend }'
  const api = new Function(...Object.keys(g), `${MENU}\n${REPORT}\nreturn ${names}`)(...Object.values(g))
  return api
}

let ctl
beforeEach(() => {
  reply = () => ({ ok: true, data: { success: true } })
})
afterEach(async () => {
  ctl?.abort()
  doc?.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
  await win?.happyDOM.close()
})

const post = (extra = {}) => ({ base36_id: 'abc12', username: 'bob', ...extra })
const menu = () => doc.getElementById('hs-mc-msg-ctx')
const rows = () => [...menu().querySelectorAll('[role="menuitem"]')]
const labels = () => rows().map((r) => r.querySelector('.hs-mc-em-label').textContent)
const press = (key) => doc.dispatchEvent(new win.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }))

describe('the reasons', () => {
  test('exactly the site reasons, in its order, in the viewer words', async () => {
    const a = load()
    ctl = new AbortController()
    a.initOwnedKeyups(ctl.signal)
    a.feedReportMenu(post(), 10, 10, true)
    await tick()
    expect(a.FEED_REPORT_REASONS).toEqual(['spam', 'harassment', 'csam', 'ncii', 'impersonation', 'doxxing', 'other'])
    expect(labels()).toEqual(['spam', 'harassment', 'csam', 'ncii', 'impersonation', 'doxxing', 'other'])
    expect(menu().getAttribute('aria-label')).toBe('actions for report')
  })

  test('a keyboard owner: the digit picks a reason and that is the one request sent', async () => {
    const a = load()
    ctl = new AbortController()
    a.initOwnedKeyups(ctl.signal)
    a.feedReportMenu(post(), 10, 10, true)
    await tick()
    press('2')
    await tick()
    expect(calls).toEqual([
      {
        path: '/api/report',
        method: 'POST',
        auth: true,
        body: { content_id: 'abc12', content_type: 'message', reason: 'harassment' },
      },
    ])
    expect(toasts).toEqual([['reported', 'success']])
  })

  test('esc sends nothing', async () => {
    const a = load()
    ctl = new AbortController()
    a.initOwnedKeyups(ctl.signal)
    a.feedReportMenu(post(), 10, 10, true)
    await tick()
    press('Escape')
    await tick()
    expect(calls).toEqual([])
    expect(toasts).toEqual([])
  })
})

describe('the answer is one plain line, and "reported" only when the site took it', () => {
  test('a refusal says report failed, never reported', async () => {
    const a = load()
    reply = () => ({ ok: false, status: 400, error: 'bad' })
    await a.feedReportSend('abc12', 'spam')
    expect(toasts).toEqual([['report failed — try again', 'error']])
    // not recorded: they may try again
    expect(a.feedReportItem(post(), 0, 0, false).label).toBe('report')
  })

  test('rate limited says so', async () => {
    const a = load()
    reply = () => ({ ok: false, status: 429, error: 'x' })
    await a.feedReportSend('abc12', 'spam')
    expect(toasts).toEqual([['slow down, try again in a minute', 'error']])
  })

  test('a lapsed sign-in says to log in', async () => {
    const a = load()
    reply = () => ({ ok: false, status: 401, error: 'x' })
    await a.feedReportSend('abc12', 'spam')
    expect(toasts).toEqual([[t('mc_needs_account'), 'info']])
  })

  test('signed out: csam and ncii go to the no-account door, no token, and the answer is the same line', async () => {
    for (const reason of ['csam', 'ncii']) {
      const a = load({ auth: false })
      await a.feedReportSend('abc12', reason)
      expect(calls).toEqual([
        {
          path: '/api/report/csam',
          method: 'POST',
          auth: false,
          body: { content_id: 'abc12', content_type: 'message', reason },
        },
      ])
      expect(toasts).toEqual([['reported', 'success']])
      expect(a.feedReportItem(post(), 0, 0, false)).toEqual({ act: 'report', label: 'reported', disabled: true })
      await win.happyDOM.close()
    }
  })

  test('signed out, a refusal is never "reported", and no login line either', async () => {
    const a = load({ auth: false })
    reply = () => ({ ok: false, status: 429, error: 'too many reports' })
    await a.feedReportSend('abc12', 'ncii')
    expect(toasts).toEqual([['slow down, try again in a minute', 'error']])
    expect(a.feedReportItem(post(), 0, 0, false).label).toBe('report')
  })

  test("signed out, only the two reasons today's door takes are offered, and the others are never sent", async () => {
    const a = load({ auth: false })
    ctl = new AbortController()
    a.initOwnedKeyups(ctl.signal)
    a.feedReportMenu(post(), 10, 10, true)
    await tick()
    expect(labels()).toEqual(['csam', 'ncii'])
    for (const reason of ['spam', 'harassment', 'impersonation', 'doxxing', 'other'])
      await a.feedReportSend('abc12', reason)
    expect(calls).toEqual([])
    expect(toasts).toEqual([])
  })

  test('before the sign-in state is known the row is not offered', () => {
    expect(load({ auth: null }).feedReportable(post())).toBe(false)
  })

  test('a reason the site does not know is never sent', async () => {
    const a = load()
    await a.feedReportSend('abc12', 'rude')
    expect(calls).toEqual([])
  })
})

describe('once per post per session', () => {
  test('after the site took it the row says reported and cannot be used; a second send is dropped', async () => {
    const a = load()
    await a.feedReportSend('abc12', 'spam')
    await a.feedReportSend('abc12', 'other')
    expect(calls).toHaveLength(1)
    const item = a.feedReportItem(post(), 0, 0, false)
    expect(item).toEqual({ act: 'report', label: 'reported', disabled: true })
  })

  test('two fast picks are one request', async () => {
    const a = load()
    await Promise.all([a.feedReportSend('abc12', 'spam'), a.feedReportSend('abc12', 'spam')])
    expect(calls).toHaveLength(1)
  })
})

describe('who is offered it', () => {
  test('not your own post, not a removed one; signed out is offered it too', () => {
    const a = load()
    expect(a.feedReportable(post())).toBe(true)
    expect(a.feedReportable(post({ own: true }))).toBe(false)
    expect(a.feedReportable(post({ removed: { kind: 'spam' } }))).toBe(false)
    expect(a.feedReportable({})).toBe(false)
    expect(load({ auth: false }).feedReportable(post())).toBe(true)
  })

  function menuLabels(m, auth = true) {
    const a = load({ auth })
    let shown = null
    const over = {
      t: (k) => k,
      showHsCtxMenu: (_x, _y, _h, items) => {
        shown = items
      },
      hsAuthToken: auth,
      isOwnFeedPost: (p) => !!p.own,
      feedBookmarks: new Map(),
      feedReportable: a.feedReportable,
      feedReportItem: a.feedReportItem,
      feedLinkItems: () => [],
      isModForSync: () => false,
      isKickModForSync: () => false,
      isYtModForSync: () => false,
      isSelf: () => false,
      isUserBlocked: () => false,
      isUserMuted: () => false,
      pingMenuItems: () => [],
      getChannelLookup: () => null,
      gateAtBoot: () => true,
      pinRoomOfRow: () => null,
      resolveIdentity: undefined,
    }
    const scope = new Proxy(over, {
      has: (_, k) => typeof k === 'string' && k !== 'items' && k !== 'msg',
      get: (o, k) => (k in o ? o[k] : k === 'document' ? doc : k in globalThis ? globalThis[k] : () => undefined),
    })
    new Function('scope', `with (scope) { ${CAPS}; ${SLICE}; return openUserCtxMenu }`)(scope)(
      5,
      6,
      'bob',
      'heatsync',
      {
        feedDiv: {},
        feedMsg: m,
      },
    )
    return shown.filter((i) => i !== 'sep').map((i) => i.label)
  }

  test("someone else's post carries report, in the row menu", () => {
    expect(menuLabels(post())).toContain('report')
  })
  test('your own post does not', () => {
    expect(menuLabels(post({ own: true }))).not.toContain('report')
  })
  test('signed out carries it too', () => {
    expect(menuLabels(post(), false)).toContain('report')
  })
})
