import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'

const SRC = readFileSync(new URL('../src/multichat/saved-view.js', import.meta.url), 'utf8')

// the module with its bundle neighbours stubbed; `calls` records what it asked for
function load({ authed = true, pages = [], del = { ok: true } } = {}) {
  const calls = { api: [], opened: [], toasts: [], unset: [] }
  let keyFn = null
  const body = {
    children: [],
    replaceChildren(...k) {
      this.children = k
    },
  }
  const el = () => ({
    children: [],
    className: '',
    textContent: '',
    append(...k) {
      this.children.push(...k)
    },
    replaceChildren(...k) {
      this.children = k
    },
    addEventListener() {},
  })
  const scope = {
    hsAuthToken: authed ? 'tok' : '',
    t: (k) => k,
    showToast: (m, k) => calls.toasts.push([m, k]),
    document: { createElement: el, getElementById: () => ({}), activeElement: null },
    window: { open: (u) => calls.opened.push(u) },
    buildPostPermalink: (id) => `https://x/share/${id}`,
    feedBookmarkSet: (id, on) => calls.unset.push([id, on]),
    activePanePanel: {},
    hsPanePanelOpenWith: (o) => {
      keyFn = o.onKey
      return body
    },
    apiFetch: async (path, o = {}) => {
      calls.api.push([path, o.method || 'GET'])
      if (o.method === 'DELETE') return del
      return pages.shift() || { ok: true, data: { bookmarks: [] } }
    },
  }
  const run = new Function('scope', `with (scope) { ${SRC}\nreturn { savedNormalize, savedAge, openSavedView } }`)(
    scope,
  )
  const key = async (k) => {
    let stopped = false
    keyFn({
      key: k,
      preventDefault() {},
      stopPropagation() {
        stopped = true
      },
    })
    await new Promise((r) => setTimeout(r, 0))
    return stopped
  }
  return { ...run, calls, key }
}

const bm = (id, extra = {}) => ({
  base36_id: id,
  content: `post ${id}`,
  author_username: 'a',
  bookmarked_at: '2026-11-29T00:00:00Z',
  ...extra,
})

describe('saved view', () => {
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
  test('signed out: says log in, loads nothing', () => {
    const m = load({ authed: false })
    expect(m.openSavedView()).toBe(false)
    expect(m.calls.toasts[0][0]).toBe('mc_social_login_first')
    expect(m.calls.api.length).toBe(0)
  })
  test('open loads page one; the end of the list pulls the next by cursor', async () => {
    const m = load({
      pages: [
        { ok: true, data: { bookmarks: [bm('a'), bm('b')], nextCursor: 'CUR' } },
        { ok: true, data: { bookmarks: [bm('b'), bm('c')], nextCursor: null } },
      ],
    })
    expect(m.openSavedView()).toBe(true)
    await new Promise((r) => setTimeout(r, 0))
    expect(m.calls.api[0][0]).toBe('/api/bookmarks?limit=50')
    await m.key('j') // onto the last row → next page
    expect(m.calls.api[1][0]).toBe('/api/bookmarks?limit=50&cursor=CUR')
    await m.key('j')
    await m.key('j')
    expect(m.calls.api.length).toBe(2) // no cursor left, no third ask
  })
  test('enter opens the permalink; x unsaves and forgets it', async () => {
    const m = load({ pages: [{ ok: true, data: { bookmarks: [bm('a'), bm('b')] } }] })
    m.openSavedView()
    await new Promise((r) => setTimeout(r, 0))
    expect(await m.key('Enter')).toBe(true)
    expect(m.calls.opened).toEqual(['https://x/share/a'])
    await m.key('x')
    expect(m.calls.api.at(-1)).toEqual(['/api/bookmarks/a', 'DELETE'])
    expect(m.calls.unset).toEqual([['a', false]])
  })
  test('a failed unsave keeps the row and says so', async () => {
    const m = load({ pages: [{ ok: true, data: { bookmarks: [bm('a')] } }], del: { ok: false, error: 'nope' } })
    m.openSavedView()
    await new Promise((r) => setTimeout(r, 0))
    await m.key('x')
    expect(m.calls.unset).toEqual([])
    expect(m.calls.toasts.at(-1)).toEqual(['nope', 'error'])
  })
  test('wired: bundle list, leader key b, alt+b', () => {
    const rd = (p) => readFileSync(new URL(p, import.meta.url), 'utf8')
    expect(rd('../build.js')).toContain("'saved-view.js'")
    const ov = rd('../src/multichat/main-overlay.js')
    expect(ov).toContain("registerOverlayKey('b', () => openSavedView())")
    expect(ov).toContain('savedKeyHandler')
  })
})
