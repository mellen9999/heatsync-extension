import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { Window } from 'happy-dom'

const rd = (f) => readFileSync(new URL(`../src/multichat/${f}`, import.meta.url), 'utf8')
const SRC = `${rd('list-panel.js')}\n${rd('saved-view.js')}`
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
function load({ authed = true, pages = [], del = () => ({ ok: true }) } = {}) {
  const win = new Window({ url: 'https://www.twitch.tv/x' })
  const doc = win.document
  const calls = { api: [], opened: [], toasts: [], unset: [], closed: 0 }
  const h = {}
  const scope = {
    hsAuthToken: authed ? 'tok' : '',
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
      if (o.method === 'DELETE') return Promise.resolve(del(path))
      const next = pages.shift()
      return Promise.resolve(typeof next === 'function' ? next() : next || { ok: true, data: { bookmarks: [] } })
    },
  }
  const run = new Function(
    'scope',
    `with (scope) { ${SRC}\nreturn { savedNormalize, savedAge, savedErr, openSavedView } }`,
  )(scope)
  const key = async (k, extra = {}) => {
    let stopped = false
    h.onKey({ key: k, repeat: false, preventDefault() {}, stopPropagation: () => (stopped = true), ...extra })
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
  return { ...run, calls, key, lines, note, open, done: () => h.onDone?.(), doc }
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
  test('signed out: says log in, loads nothing', async () => {
    const m = load({ authed: false })
    expect(await m.open()).toBe(false)
    expect(m.calls.toasts[0][0]).toBe('mc_social_login_first')
    expect(m.calls.api.length).toBe(0)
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
  test('x strikes the row and waits; u puts it back with no request', async () => {
    const m = load({ pages: [page(['a', 'b'])] })
    await m.open()
    await m.key('x')
    expect(m.lines()[0]).toContain('mc_saved_removed')
    await m.key('u')
    expect(m.lines()[0]).toContain('post a')
    expect(m.calls.api.filter((c) => c[1] === 'DELETE').length).toBe(0)
  })
  test('a held x removes one row, not row after row', async () => {
    const m = load({ pages: [page(['a', 'b', 'c'])] })
    await m.open()
    await m.key('x')
    await m.key('x', { repeat: true })
    await m.key('x', { repeat: true })
    expect(m.lines().filter((l) => l.includes('mc_saved_removed')).length).toBe(1)
    expect(m.calls.api.filter((c) => c[1] === 'DELETE').length).toBe(0)
  })
  test('removing a second row sends the first one for real; closing sends the last', async () => {
    const m = load({ pages: [page(['a', 'b'])] })
    await m.open()
    await m.key('x')
    await m.key('j')
    await m.key('x')
    expect(m.calls.api.filter((c) => c[1] === 'DELETE')).toEqual([['/api/bookmarks/a', 'DELETE']])
    expect(m.calls.unset).toEqual([['a', false]])
    m.done()
    await tick()
    expect(m.calls.api.filter((c) => c[1] === 'DELETE').map((c) => c[0])).toEqual([
      '/api/bookmarks/a',
      '/api/bookmarks/b',
    ])
  })
  test('a page landing while a row is removed does not bring it back', async () => {
    let land
    const m = load({
      pages: [page(['a', 'b'], 'CUR'), () => new Promise((r) => (land = r))],
    })
    await m.open()
    await m.key('j') // end → asks page two, held
    await m.key('k')
    await m.key('x') // a removed while page two is in flight
    land(page(['a', 'c']))
    await tick()
    await tick()
    expect(m.lines().filter((l) => l.includes('post a')).length).toBe(0)
    expect(m.lines().length).toBe(3) // a (struck), b, c
  })
  test('a failed delete brings the row back and says so', async () => {
    const m = load({ pages: [page(['a'])], del: () => ({ ok: false, error: 'nope' }) })
    await m.open()
    await m.key('x')
    m.done()
    await tick()
    expect(m.calls.unset).toEqual([])
    expect(m.calls.toasts.at(-1)).toEqual(['nope', 'error'])
    expect(m.lines()[0]).toContain('post a')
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
  test('bundle list, leader key b, alt+b by physical key', () => {
    expect(readFileSync(new URL('../build.js', import.meta.url), 'utf8')).toContain("'saved-view.js'")
    const ov = rd('main-overlay.js')
    expect(ov).toContain("registerOverlayKey('b', () => openSavedView())")
    expect(ov).toContain('savedKeyHandler')
    expect(rd('saved-view.js')).toContain("e.code !== 'KeyB'")
  })
})
