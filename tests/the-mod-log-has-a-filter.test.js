/**
 * The mod-log tab draws the site's two filter controls (an action select and a word box) above its
 * rows, and a chosen action and a typed word narrow them by the same rule the site uses
 * (filterModLog: the action, and the word in the target or the channel). An empty answer says
 * which kind of empty it is. mod-log-pane.js runs for real on a happy-dom page.
 */
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Window } from 'happy-dom'
import { filterModLog, modLogBy, modLogLine } from '../src/multichat/mod-log.js'
import { foldModLogRuns, modLogRunHeader } from '../src/multichat/mod-log-runs.js'
import { t } from './en-t.js'

const SRC = readFileSync(join(import.meta.dir, '..', 'src', 'multichat', 'mod-log-pane.js'), 'utf8')
const wait = (ms) => new Promise((r) => setTimeout(r, ms))

let n = 0
const ev = (action, target, channel = 'chan_a') => ({
  id: `${action}:${channel}:${target}:${n++}`,
  action,
  target,
  channel,
  platform: 'twitch',
  time: 1000 + n,
  durationSec: 60,
})

describe('the mod-log filter', () => {
  let win
  let doc
  let tab
  beforeEach(() => {
    win = new Window({ width: 800, height: 600 })
    doc = win.document
    doc.body.innerHTML = '<div id="hs-mc-messages"></div>'
    tab = 'modlog'
  })
  afterEach(async () => {
    await win.happyDOM.close()
  })

  function pane(log) {
    const g = {
      document: doc,
      t,
      CSS: { escape: (s) => s },
      hsPanePanelOpen: () => false,
      modActionLog: log,
      foldModLogRuns,
      modLogRunHeader,
      modLogLine,
      modLogBy,
      filterModLog,
      cleanup: { setTimeout, clearTimeout },
      currentTab: undefined,
    }
    // currentTab is read live, so the test moves it by name
    const api = new Function(
      ...Object.keys(g).filter((k) => k !== 'currentTab'),
      'getTab',
      `${SRC.replace(/currentTab/g, 'getTab()')}\nreturn { renderModLogTab, modLogPaneKey, modLogFilter }`,
    )(
      ...Object.entries(g)
        .filter(([k]) => k !== 'currentTab')
        .map(([, v]) => v),
      () => tab,
    )
    api.renderModLogTab()
    return api
  }
  const root = () => doc.getElementById('hs-mc-messages')
  const sel = () => root().querySelector('select.hs-modlog-filter-select')
  const box = () => root().querySelector('input.hs-modlog-filter-input')
  const rows = () => [...root().querySelectorAll('.hs-modlog-row')]
  const type = async (v) => {
    box().value = v
    box().dispatchEvent(new win.Event('input', { bubbles: true }))
    await wait(220)
  }
  const pick = (v) => {
    sel().value = v
    sel().dispatchEvent(new win.Event('change', { bubbles: true }))
  }
  const key = (k, target) => {
    const e = new win.KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true })
    Object.defineProperty(e, 'target', { value: target })
    return e
  }
  const LOG = [
    // no two timeouts or bans side by side: those fold into one button (mod-log-runs.js)
    ev('timeout', 'aaa', 'chan_a'),
    ev('delete', 'bbb', 'chan_a'),
    ev('ban', 'ccc', 'chan_b'),
    ev('delete', 'ddd', 'chan_b'),
    ev('ban', 'eee', 'chan_a'),
  ]

  test('draws the select and the box, in the site order, with the site words', () => {
    pane(LOG)
    expect([...sel().options].map((o) => [o.value, o.textContent])).toEqual([
      ['', 'all'],
      ['ban', 'ban'],
      ['timeout', 'timeout'],
      ['delete', 'delete'],
    ])
    expect(sel().getAttribute('aria-label')).toBe('filter mod-log by action')
    expect(box().placeholder).toBe('filter by user or channel')
    expect(box().getAttribute('aria-label')).toBe('filter mod-log by user or channel')
    expect(rows().length).toBe(5)
  })

  test('a chosen action narrows the rows', () => {
    pane(LOG)
    pick('delete')
    expect(rows().map((r) => r.className)).toEqual(['hs-modlog-row hs-modlog-delete', 'hs-modlog-row hs-modlog-delete'])
  })

  test('a typed word narrows by the target or the channel, and with an action, by both', async () => {
    pane(LOG)
    await type('chan_b')
    expect(rows().length).toBe(2)
    await type('aaa')
    expect(rows().length).toBe(1)
    await type('chan_b')
    pick('delete')
    expect(rows().length).toBe(1)
    expect(rows()[0].textContent).toContain('chan_b')
  })

  test('the box keeps its place and its text through the redraws it causes', async () => {
    pane(LOG)
    const first = box()
    first.focus()
    await type('chan_a')
    expect(box()).toBe(first)
    expect(box().value).toBe('chan_a')
    expect(doc.activeElement).toBe(first)
  })

  test('nothing matching says so; an empty log says that instead', async () => {
    pane(LOG)
    await type('zzz')
    expect(root().querySelector('.hs-mc-empty').textContent).toBe('no matching mod actions')
    doc.body.innerHTML = '<div id="hs-mc-messages"></div>'
    pane([])
    expect(root().querySelector('.hs-mc-empty').textContent).toBe(t('mc_social_no_mod_actions'))
    expect(box()).not.toBeNull()
  })

  test('/ goes to the box, escape clears it first and lets go second', async () => {
    const api = pane(LOG)
    const slash = key('/', doc.body)
    api.modLogPaneKey(slash)
    expect(doc.activeElement).toBe(box())
    expect(slash.defaultPrevented).toBe(true)
    await type('aaa')
    const esc = key('Escape', box())
    api.modLogPaneKey(esc)
    expect(box().value).toBe('')
    expect(rows().length).toBe(5)
    expect(doc.activeElement).toBe(box())
    api.modLogPaneKey(key('Escape', box()))
    expect(doc.activeElement).not.toBe(box())
  })

  test('/ while typing somewhere, or on another tab, is left alone', () => {
    const api = pane(LOG)
    const typing = key('/', sel())
    api.modLogPaneKey(typing)
    expect(typing.defaultPrevented).toBe(false)
    tab = 'feed'
    const other = key('/', doc.body)
    api.modLogPaneKey(other)
    expect(other.defaultPrevented).toBe(false)
  })

  test('the pane keeps its one key listener on the page signal, and the css squares the controls', () => {
    expect(SRC).toContain("addEventListener('keydown', modLogPaneKey")
    const css = readFileSync(join(import.meta.dir, '..', 'src', 'multichat', 'styles', '16-social-feed.css'), 'utf8')
    expect(css).toMatch(/\.hs-modlog-filter-select, \.hs-modlog-filter-input \{[^}]*border-radius: 0/)
  })
})
