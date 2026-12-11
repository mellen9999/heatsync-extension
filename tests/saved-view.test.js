import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { Window } from 'happy-dom'
import { needsAccountGlobals } from './needs-account-globals.js'

const rd = (f) => readFileSync(new URL(`../src/multichat/${f}`, import.meta.url), 'utf8')
const SRC = `${rd('list-panel.js')}\n${rd('saved-local.js')}\n${rd('saved-view.js')}`
const tick = () => new Promise((r) => setTimeout(r, 0))
const bm = (id, extra = {}) => ({
  base36_id: id,
  content: `post ${id}`,
  author_username: 'a',
  bookmarked_at: '2026-11-29T00:00:00Z',
  ...extra,
})
const page = (ids, nextCursor = null) => ({ ok: true, data: { bookmarks: ids.map((i) => bm(i)), nextCursor } })

// the real list-panel + saved-view, the pane panel and the network stubbed.
// api(path, method) answers each call; `pages` feeds GETs in order, `del` answers DELETEs
function load({ authed = true, pages = [], del = () => ({ ok: true }), device = [], posts = {} } = {}) {
  const stored = { hs_saved_posts: [...device] }
  const failing = new Set()
  const win = new Window({ url: 'https://www.twitch.tv/x' })
  const doc = win.document
  const calls = { api: [], opened: [], toasts: [], unset: [], closed: 0 }
  const h = {}
  const scope = {
    hsAuthToken: authed === null ? null : authed ? 'tok' : false,
    api: { storage: { local: { get: async (k) => ({ [k]: stored[k] }), set: async (o) => Object.assign(stored, o) } } },
    t: (k) => k,
    document: doc,
    showToast: (m, k) => calls.toasts.push([m, k]),
    window: { open: (u) => calls.opened.push(u) },
    buildPostPermalink: (id) => `https://x/share/${id}`,
    feedBookmarkSet: (id, on) => calls.unset.push([id, on]),
    activePanePanel: { finish: () => calls.closed++ },
    hsPanePanelOpenWith: (o) => {
      h.onKey = o.onKey
      h.onDone = o.onDone
      doc.body.appendChild(o.body)
      return {}
    },
    apiFetch: (path, o = {}) => {
      calls.api.push([path, o.method || 'GET'])
      const one = path.match(/^\/api\/messages\/([^/]+)$/)
      if (one) return Promise.resolve(posts[one[1]] || { ok: false, status: 404 })
      if (failing.has(o.method)) return Promise.resolve({ ok: false, status: 500 })
      if (o.method === 'DELETE') return Promise.resolve(del(path))
      if (o.method === 'POST') return Promise.resolve({ ok: true })
      const next = pages.shift()
      return Promise.resolve(typeof next === 'function' ? next() : next || { ok: true, data: { bookmarks: [] } })
    },
  }
  Object.assign(scope, needsAccountGlobals(scope.showToast, scope.t, scope.hsAuthToken))
  const run = new Function(
    'scope',
    `with (scope) { ${SRC}\nreturn { savedNormalize, savedAge, savedErr, openSavedView } }`,
  )(scope)
  const key = async (k, extra = {}) => {
    let stopped = false
    h.onKey({
      key: k,
      repeat: false,
      preventDefault() {},
      stopPropagation() {
        stopped = true
      },
      ...extra,
    })
    await tick()
    return stopped
  }
  const lines = () => [...doc.querySelectorAll('.hs-fl-row')].map((r) => r.textContent)
  const note = () => doc.querySelector('.hs-fl-note')?.textContent
  const open = async () => {
    const ok = run.openSavedView()
    await tick()
    return ok
  }
  return {
    ...run,
    stored,
    calls,
    key,
    fail: (method) => failing.add(method),
    lines,
    note,
    open,
    done: () => h.onDone?.(),
    doc,
  }
}

describe('saved view: data', () => {
  test('rows: junk dropped, text on one line, bounded', () => {
    const { savedNormalize } = load()
    const rows = savedNormalize([bm('a1', { content: 'x\n\n  y' }), { content: 'no id' }, null])
    expect(rows.map((r) => r.id)).toEqual(['a1'])
    expect(rows[0].text).toBe('x y')
    expect(savedNormalize(Array.from({ length: 700 }, (_, i) => bm(`p${i}`))).length).toBe(500)
    expect(savedNormalize(null)).toEqual([])
  })
  test('age is blank under a minute, else m / h / d', () => {
    const { savedAge } = load()
    const now = Date.parse('2026-11-29T12:00:00Z')
    expect(savedAge('2026-11-29T11:59:30Z', now)).toBe('')
    expect(savedAge('2026-11-29T11:15:00Z', now)).toBe('45m')
    expect(savedAge('2026-11-29T09:00:00Z', now)).toBe('3h')
    expect(savedAge('2026-11-26T12:00:00Z', now)).toBe('3d')
  })
  test('a failed load is told in plain words by what failed', () => {
    const { savedErr } = load()
    expect(savedErr({ ok: false, error: 'no response' })).toBe('mc_saved_err_offline')
    expect(savedErr({ ok: false, status: 429 })).toBe('mc_saved_err_busy')
    expect(savedErr({ ok: false, status: 500 })).toBe('mc_saved_err_load')
    expect(savedErr({ ok: false, status: 401 })).toBe('mc_social_login_first')
  })
})

describe('saved view: list', () => {
  test('login still being read (null): says it needs an account, loads nothing', async () => {
    const m = load({ authed: null })
    expect(await m.open()).toBe(false)
    expect(m.calls.toasts[0]).toEqual(['mc_needs_account', 'info'])
    expect(m.calls.api.length).toBe(0)
  })
  test('signed out: the device list opens as saved · this device, rows come from the public post route', async () => {
    const post = (id, who) => ({
      ok: true,
      data: { base36_id: id, username: who, content: `post ${id}`, created_at: '2026-11-29T00:00:00Z' },
    })
    const m = load({ authed: false, device: ['b', 'a'], posts: { a: post('a', 'ann'), b: post('b', 'bob') } })
    expect(await m.open()).toBe(true)
    expect(m.calls.api.map((c) => c[0]).sort()).toEqual(['/api/messages/a', '/api/messages/b'])
    expect(m.calls.api.some((c) => c[0].startsWith('/api/bookmarks'))).toBe(false)
    expect(m.lines()).toHaveLength(2)
    expect(m.lines()[0]).toContain('bob')
    expect(m.doc.body.textContent).toContain('mc_saved_title_device')
  })
  test('signed out: x unsaves on the device only, u puts it back', async () => {
    const post = (id) => ({ ok: true, data: { base36_id: id, username: 'ann', content: `post ${id}` } })
    const m = load({ authed: false, device: ['a'], posts: { a: post('a') } })
    await m.open()
    await m.key('x')
    expect(m.stored.hs_saved_posts).toEqual([])
    expect(m.calls.api.some((c) => c[1] === 'DELETE')).toBe(false)
    await m.key('u')
    expect(m.stored.hs_saved_posts).toEqual(['a'])
    expect(m.calls.api.some((c) => c[1] === 'POST')).toBe(false)
  })
  test('signed out: a post that is gone leaves the device list; nothing saved is the empty note', async () => {
    const m = load({ authed: false, device: ['gone1'] })
    await m.open()
    await tick()
    expect(m.stored.hs_saved_posts).toEqual([])
    expect(m.note()).toBe('mc_saved_empty')
  })
  test('signed out: pages of 20 by the device list, the end pulls the next', async () => {
    const ids = Array.from({ length: 25 }, (_, i) => `p${i}`)
    const posts = Object.fromEntries(
      ids.map((id) => [id, { ok: true, data: { base36_id: id, username: 'u', content: id } }]),
    )
    const m = load({ authed: false, device: ids, posts })
    await m.open()
    expect(m.lines()).toHaveLength(20)
    for (let i = 0; i < 20; i++) await m.key('j')
    await tick()
    expect(m.lines()).toHaveLength(25)
  })
  test('page one on open; the end of the list pulls the next by cursor, once', async () => {
    const m = load({ pages: [page(['a', 'b'], 'CUR'), page(['b', 'c'])] })
    await m.open()
    expect(m.calls.api[0][0]).toBe('/api/bookmarks?limit=50')
    await m.key('j')
    expect(m.calls.api[1][0]).toBe('/api/bookmarks?limit=50&cursor=CUR')
    expect(m.lines().length).toBe(3)
    await m.key('j')
    await m.key('j')
    expect(m.calls.api.length).toBe(2)
  })
  test('enter opens the permalink, a held enter does not open it again', async () => {
    const m = load({ pages: [page(['a', 'b'])] })
    await m.open()
    await m.key('Enter')
    await m.key('Enter', { repeat: true })
    expect(m.calls.opened).toEqual(['https://x/share/a'])
  })
})

describe('saved view: unsave and undo', () => {
  const dels = (m, method) => m.calls.api.filter((c) => c[1] === method).map((c) => c[0])
  test('x sends the DELETE at once and strikes the row', async () => {
    const m = load({ pages: [page(['a', 'b'])] })
    await m.open()
    await m.key('x')
    expect(dels(m, 'DELETE')).toEqual(['/api/bookmarks/a'])
    expect(m.calls.unset).toEqual([['a', false]])
    expect(m.lines()[0]).toContain('mc_saved_removed')
  })
  test('a held x removes one row, not row after row', async () => {
    const m = load({ pages: [page(['a', 'b', 'c'])] })
    await m.open()
    await m.key('x')
    await m.key('x', { repeat: true })
    await m.key('x', { repeat: true })
    expect(dels(m, 'DELETE').length).toBe(1)
  })
  test('x twice on a row in flight sends one DELETE', async () => {
    let finish
    const m = load({ pages: [page(['a'])], del: () => new Promise((r) => (finish = r)) })
    await m.open()
    await m.key('x')
    await m.key('x')
    expect(dels(m, 'DELETE').length).toBe(1)
    finish({ ok: true })
  })
  test('u saves it again with a POST, no matter how many rows went since', async () => {
    const m = load({ pages: [page(['a', 'b'])] })
    await m.open()
    await m.key('x')
    await m.key('j')
    await m.key('x')
    await m.key('u') // the cursor is on a struck row: that one
    expect(dels(m, 'POST')).toEqual(['/api/bookmarks/b'])
    expect(m.lines()[1]).toContain('post b')
    expect(m.calls.unset.at(-1)).toEqual(['b', true])
    await m.key('k') // off it: the last one struck is a
    await m.key('u')
    expect(dels(m, 'POST')).toEqual(['/api/bookmarks/b', '/api/bookmarks/a'])
    expect(m.lines()[0]).toContain('post a')
  })
  test('u on an unstruck row undoes the most recent removal', async () => {
    const m = load({ pages: [page(['a', 'b'])] })
    await m.open()
    await m.key('x')
    await m.key('j') // b, not struck
    await m.key('u')
    expect(dels(m, 'POST')).toEqual(['/api/bookmarks/a'])
  })
  test('a failed undo leaves the row struck and says it could not restore', async () => {
    const m = load({ pages: [page(['a'])] })
    await m.open()
    await m.key('x')
    m.fail('POST')
    await m.key('u')
    expect(m.lines()[0]).toContain('mc_saved_restore_failed')
    expect(m.calls.unset).toEqual([['a', false]])
  })
  test('a failed delete brings the row back and says so', async () => {
    const m = load({ pages: [page(['a'])], del: () => ({ ok: false, error: 'nope' }) })
    await m.open()
    await m.key('x')
    expect(m.calls.unset).toEqual([])
    expect(m.calls.toasts.at(-1)).toEqual(['nope', 'error'])
    expect(m.lines()[0]).toContain('post a')
  })
  test('a page landing while a row is removed does not bring it back', async () => {
    let land
    const m = load({ pages: [page(['a', 'b'], 'CUR'), () => new Promise((r) => (land = r))] })
    await m.open()
    await m.key('j') // end → asks page two, held
    await m.key('k')
    await m.key('x')
    land(page(['a', 'c']))
    await tick()
    await tick()
    expect(m.lines().filter((l) => l.includes('post a')).length).toBe(0)
    expect(m.lines().length).toBe(3) // a (struck), b, c
  })
  test('a page that lands after the panel closed touches nothing', async () => {
    let land
    const m = load({ pages: [() => new Promise((r) => (land = r))] })
    await m.open()
    m.done()
    land(page(['a']))
    await tick()
    expect(m.lines()).toEqual([])
  })
})

describe('saved view: typing', () => {
  test('letters typed in a text box reach the box and do nothing to the list', async () => {
    const m = load({ pages: [page(['a', 'b'])] })
    await m.open()
    const box = m.doc.createElement('input')
    for (const k of ['x', 'u', 'r', 'j', 'k', 'w', 'Enter']) {
      expect(await m.key(k, { target: box })).toBe(false)
    }
    const ed = m.doc.createElement('div')
    Object.defineProperty(ed, 'isContentEditable', { value: true })
    expect(await m.key('x', { target: ed })).toBe(false)
    expect(await m.key('x', { isComposing: true })).toBe(false)
    expect(await m.key('x', { keyCode: 229 })).toBe(false)
    expect(m.calls.api.filter((c) => c[1] !== 'GET').length).toBe(0)
    expect(m.calls.opened.length).toBe(0)
    expect(await m.key('x')).toBe(true) // the list still takes its own keys
  })
})

describe('saved view: a failed load', () => {
  test('says why, not "nothing saved"; r retries; only an empty 200 says nothing saved', async () => {
    const m = load({
      pages: [
        { ok: false, status: 429 },
        { ok: true, data: { bookmarks: [] } },
      ],
    })
    await m.open()
    expect(m.note()).toBe('mc_saved_err_busy')
    await m.key('r')
    expect(m.note()).toBe('mc_saved_empty')
  })
  test('offline reads as offline', async () => {
    const m = load({ pages: [{ ok: false, error: 'no response' }] })
    await m.open()
    expect(m.note()).toBe('mc_saved_err_offline')
  })
})

describe('saved view: wired', () => {
  test('bundle list, leader key b only (no alt+b)', () => {
    expect(readFileSync(new URL('../build.js', import.meta.url), 'utf8')).toContain("'saved-view.js'")
    const ov = rd('main-overlay.js')
    expect(ov).toContain("registerOverlayKey('b', () => openSavedView())")
    expect(ov).not.toContain('savedKeyHandler')
    expect(rd('saved-view.js')).not.toContain('KeyB')
  })
})
