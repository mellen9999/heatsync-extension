// "said your name": the lines heatsync read that said your name (GET /api/own-name, POST /api/own-name/seen), a
// cell on the mentions tab. The real module runs on a real page with a stubbed bundle scope; a helper it starts
// using that the stub does not declare fails by name (ReferenceError).
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Window } from 'happy-dom'
import { t } from './en-t.js'

const SRC = readFileSync(join(import.meta.dir, '..', 'src', 'multichat', 'own-name.js'), 'utf8')
const REG = readFileSync(join(import.meta.dir, '..', 'src', 'multichat', 'tab-registry.js'), 'utf8')

const NOW = Date.parse('2026-12-18T04:00:00Z')
const hit = (o = {}) => ({
  id: 1,
  platform: 'twitch',
  channel: 'somechan',
  username: 'bob',
  display_name: 'Bob',
  snippet: 'hey devown',
  matched_at: new Date(NOW).toISOString(),
  url: '/logs/twitch/somechan?at=1',
  row: { message_html: '<img src=x onerror=alert(1)>' },
  ...o,
})
const view = (o = {}) => ({ state: 'done', on: true, unread: 2, seen: 0, hits: [hit()], ...o })

function load({ token = 'tok', answer = () => ({ ok: true, data: view() }), tab = 'mentions' } = {}) {
  const win = new Window()
  const document = win.document
  const asked = []
  const listeners = []
  const pane = document.createElement('div')
  pane.id = 'hs-mc-subpane'
  document.body.appendChild(pane)
  let rows = 0
  const g = {
    document,
    t,
    hsAuthToken: token,
    currentTab: tab,
    renderSubRow: () => rows++,
    apiFetch: async (path, o) => {
      asked.push([path, o?.method || 'GET', o?.body])
      return answer(path, o)
    },
    platformMark: (p) => ({ label: `[${p[0].toUpperCase()}]`, color: '#fff' }),
    formatTimeFromTs: () => '04:00',
    cleanup: { addListener: (_t, fn) => listeners.push(fn) },
    chrome: { runtime: { onMessage: {} } },
    setTimeout: (fn) => {
      fn()
      return 1
    },
  }
  const api = new Function(
    ...Object.keys(g),
    `${SRC}\nreturn { ownNameClean, ownNameLoad, ownNameCells, ownNameMarkSeen, ownNamePane, ownNameRefreshSoon, ownNameReset, view: () => ownNameView }`,
  )(...Object.values(g))
  return { ...api, asked, listeners, pane, document, rows: () => rows }
}

describe('the answer is hostile', () => {
  test('rebuilt field by field: unknown platforms, bad times and extra fields are dropped', () => {
    const a = load()
    const v = a.ownNameClean(
      view({
        hits: [
          hit(),
          hit({ platform: 'evil' }),
          hit({ matched_at: 'never' }),
          null,
          hit({ snippet: 'x'.repeat(9000), channel: 'c'.repeat(900) }),
        ],
      }),
    )
    expect(v.hits.length).toBe(2)
    expect(Object.keys(v.hits[0]).sort()).toEqual(['at', 'channel', 'name', 'platform', 'snippet', 'url'])
    expect(v.hits[1].snippet.length).toBe(500)
    expect(v.hits[1].channel.length).toBe(60)
  })
  test('at most 50 lines, unread bounded, an unknown state is no list', () => {
    const a = load()
    expect(a.ownNameClean(view({ hits: Array.from({ length: 400 }, () => hit()) })).hits.length).toBe(50)
    expect(a.ownNameClean(view({ unread: 1e9 })).unread).toBe(999)
    expect(a.ownNameClean(view({ unread: -3 })).unread).toBe(0)
    expect(a.ownNameClean(view({ state: 'admin' }))).toBeNull()
    expect(a.ownNameClean('x')).toBeNull()
  })
  test('a link goes only to heatsync.org, from a site-relative address', () => {
    const a = load()
    const urls = [
      '/logs/a',
      'https://evil.example/x',
      '//evil.example/x',
      '/\\evil.example',
      'javascript:alert(1)',
      5,
    ].map((url) => a.ownNameClean(view({ hits: [hit({ url })] })).hits[0].url)
    expect(urls).toEqual(['https://heatsync.org/logs/a', '', '', '', '', ''])
  })
})

describe('signed out: nothing', () => {
  test('no request, no cell, no error', async () => {
    const a = load({ token: false })
    expect(await a.ownNameLoad()).toBeNull()
    expect(a.asked).toEqual([])
    expect(a.ownNameCells()).toEqual([])
  })
})

describe('the cell', () => {
  test('a list that exists shows two cells, mentions home first, with the unread count', async () => {
    const a = load()
    await a.ownNameLoad()
    expect(a.asked).toEqual([['/api/own-name', 'GET', undefined]])
    expect(a.ownNameCells()).toEqual([
      { id: 'mentions', labelKey: 'mc_tab_mentions' },
      { id: 'name', label: 'your name 2' },
    ])
  })
  test('switch off, no name, setting up, or a failed read: no cell', async () => {
    for (const state of ['off', 'no-name', 'setting-up']) {
      const a = load({ answer: () => ({ ok: true, data: view({ state }) }) })
      await a.ownNameLoad()
      expect(a.ownNameCells()).toEqual([])
    }
    const a = load({ answer: () => ({ ok: false, status: 500 }) })
    await a.ownNameLoad()
    expect(a.ownNameCells()).toEqual([])
  })
  test('the mentions tab asks for the cells: the registry shows the 2nd row only then', async () => {
    const a = load()
    await a.ownNameLoad()
    const reg = (cells) => new Function('ownNameCells', `${REG}\nreturn { mcSubCells, mcShowsRow }`)(cells)
    expect(reg(a.ownNameCells).mcShowsRow('mentions')).toBe(true)
    expect(reg(a.ownNameCells).mcSubCells('mentions')[1].id).toBe('name')
    expect(reg(() => []).mcShowsRow('mentions')).toBe(false)
    // before the module is in the bundle there is nothing to ask
    expect(new Function(`${REG}\nreturn mcSubCells('mentions')`)()).toEqual([])
  })
  test('a read that lands while on the mentions tab redraws the row', async () => {
    const a = load()
    await a.ownNameLoad()
    expect(a.rows()).toBe(1)
    const b = load({ tab: 'feed' })
    await b.ownNameLoad()
    expect(b.rows()).toBe(0)
  })
})

describe('the pane', () => {
  test('lines are drawn as text, the link is real, the page is not given the server html', async () => {
    const a = load({
      answer: () => ({ ok: true, data: view({ hits: [hit({ snippet: '<img src=x onerror=alert(1)>' })] }) }),
    })
    await a.ownNameLoad()
    await a.ownNamePane(a.pane)
    expect(a.pane.querySelectorAll('img').length).toBe(0)
    const row = a.pane.querySelector('a.hs-ownname-row')
    expect(row.getAttribute('href')).toBe('https://heatsync.org/logs/twitch/somechan?at=1')
    expect(row.getAttribute('rel')).toBe('noopener noreferrer')
    expect(row.textContent).toContain('<img src=x onerror=alert(1)>')
    expect(row.textContent).toContain('Bob:')
  })
  test('opening it is a look: one POST, the count restarts, the new lines were bold on open', async () => {
    const a = load({
      answer: (p) =>
        p === '/api/own-name/seen' ? { ok: true, data: { ok: true } } : { ok: true, data: view({ seen: 5 }) },
    })
    await a.ownNameLoad()
    await a.ownNamePane(a.pane)
    expect(a.asked.filter((x) => x[0] === '/api/own-name/seen')).toEqual([['/api/own-name/seen', 'POST', {}]])
    expect(a.view().unread).toBe(0)
    expect(a.pane.querySelector('.hs-ownname-fresh')).not.toBeNull()
    expect(a.ownNameCells()[1].label).toBe('your name')
  })
  test('nothing unread: no POST', async () => {
    const a = load({ answer: () => ({ ok: true, data: view({ unread: 0 }) }) })
    await a.ownNameLoad()
    await a.ownNameMarkSeen()
    expect(a.asked.filter((x) => x[1] === 'POST')).toEqual([])
  })
  test('empty, pending and timeout say so in words', async () => {
    const say = async (state, hits) => {
      const a = load({ answer: () => ({ ok: true, data: view({ state, hits }) }) })
      await a.ownNameLoad()
      await a.ownNamePane(a.pane)
      return a.pane.querySelector('.hs-ownname-note')?.textContent
    }
    expect(await say('done', [])).toBe(t('mc_ownname_empty'))
    expect(await say('pending', [])).toBe(t('mc_ownname_pending'))
    expect(await say('timeout', [])).toBe(t('mc_ownname_timeout'))
  })
  test('it is the pane of cell "name", named in the table and not written into it at load', () => {
    const overlay = readFileSync(join(import.meta.dir, '..', 'src', 'multichat', 'main-overlay.js'), 'utf8')
    const panes = overlay.match(/const MC_SUB_PANES = \{([\s\S]*?)\n\}\n/)?.[1] || ''
    expect(panes).toMatch(/\n {2}name: \(pane\) => ownNamePane\(pane\),/)
    // own-name.js loads before main-overlay.js: a top-level write to the table stops the whole bundle
    expect(SRC).not.toMatch(/^MC_SUB_PANES\b/m)
  })
})

describe('live', () => {
  test('the worker frame reads the list again; signed out ignores it', async () => {
    const a = load()
    a.listeners[0]({ type: 'own_name_changed' })
    await new Promise((r) => setTimeout(r, 5))
    expect(a.asked.filter((x) => x[0] === '/api/own-name').length).toBe(1)
    const b = load({ token: false })
    b.listeners[0]({ type: 'own_name_changed' })
    await new Promise((r) => setTimeout(r, 5))
    expect(b.asked).toEqual([])
    a.listeners[0]({ type: 'something_else' })
  })
  test('a frame on a tab that is not looking at the list reads nothing; the list is read when the mentions tab asks', async () => {
    const away = load({ tab: 'feed' })
    away.listeners[0]({ type: 'own_name_changed' })
    away.listeners[0]({ type: 'own_name_changed' })
    await new Promise((r) => setTimeout(r, 5))
    expect(away.asked).toEqual([])
    expect(away.ownNameCells()).toEqual([]) // asked from another tab (the registry does that): still nothing read
    expect(away.asked).toEqual([])
    const on = load() // the mentions tab: its row is asked for, and the stale list is read
    expect(on.ownNameCells()).toEqual([])
    await new Promise((r) => setTimeout(r, 5))
    expect(on.asked.filter((x) => x[0] === '/api/own-name').length).toBe(1)
    expect(on.ownNameCells().length).toBe(2) // fresh now: asking again reads nothing more
    expect(on.asked.filter((x) => x[0] === '/api/own-name').length).toBe(1)
  })
  test("a login forgets the last account's list and does not read until it is looked at", async () => {
    const a = load({ tab: 'feed' })
    await a.ownNameLoad()
    expect(a.view()).not.toBeNull()
    a.ownNameReset()
    expect(a.view()).toBeNull()
    expect(a.asked.length).toBe(1)
  })
  test('it is in the bundle, after the mention rules, and signing in resets it', () => {
    const build = readFileSync(join(import.meta.dir, '..', 'build.js'), 'utf8')
    expect(build.indexOf("'own-name.js'")).toBeGreaterThan(build.indexOf("'mention-rules.js'"))
    expect(readFileSync(join(import.meta.dir, '..', 'src', 'multichat', 'auth-state.js'), 'utf8')).toContain(
      'ownNameReset()',
    )
  })
})
