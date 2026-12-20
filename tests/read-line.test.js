/**
 * The read line: leave a chat tab (switch away, or the page goes to the background) while it sits at
 * its newest row, and the line under that row turns red; `alt l` / <Space> l scrolls to it. The site
 * (chat-tile/read-line.js), the desktop app and the terminal keep the same rule, on by default.
 *
 * The real read-line.js runs on a happy-dom page, with the bundle-scope names it leans on (the tab
 * state, the buffers, the scrollback loader, the settings) as a small model.
 */
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Window } from 'happy-dom'
import { t } from './en-t.js'

const ROOT = join(import.meta.dir, '..')
const SRC = readFileSync(join(ROOT, 'src', 'multichat', 'read-line.js'), 'utf8')
const CLS = 'hs-mc-read-line'

let win
let doc
let env
let api
let ctl

const pane = () => doc.getElementById('hs-mc-messages')
const lines = () => [...doc.querySelectorAll(`.${CLS}`)]
const keys = (els) => els.map((e) => e.dataset.msgKey)

// n chat rows k1..kn, as the pane draws them
function rows(from, to) {
  const out = []
  for (let i = from; i <= to; i++) {
    const row = doc.createElement('div')
    row.className = 'hs-mc-msg'
    row.dataset.msgKey = `k${i}`
    out.push(row)
  }
  return out
}

function rig(over = {}) {
  win = new Window({ width: 1000, height: 800 })
  doc = win.document
  doc.body.innerHTML = '<div id="hs-mc-messages"></div><button id="hs-mc-new-msgs"></button>'
  env = {
    on: true,
    channels: new Set(['tab-a', 'tab-b']),
    buffers: {}, // tab id → every message it holds ({id})
    older: [], // rows drawn one step further back, per loadOlderScrollback call
    toasts: [],
    keys: new Map(),
    paused: 0,
    olderCalls: 0,
    ...over,
  }
  ctl = new AbortController()
  api = new Function(
    'document',
    'env',
    't',
    `
    let currentTab = 'tab-a'
    let isScrolledUp = false
    let isProgrammaticScroll = false
    let _olderMissAt = 0
    let editingChannel = false
    let activeProfileCard = null
    const getSetting = (k) => (k === 'hs_read_line' ? env.on : undefined)
    const getChannelById = (id) => (env.channels.has(id) ? { id } : undefined)
    const msgKeyOf = (m) => m.id
    const mergedTabSources = (id) => [env.buffers[id] || []]
    const flushHeldOlder = () => {}
    const finishFirstPaint = () => {}
    const loadOlderScrollback = () => {
      env.olderCalls++
      const more = env.older.shift()
      if (more) document.getElementById('hs-mc-messages').prepend(...more)
    }
    const pauseFollow = () => { isScrolledUp = true; env.paused++ }
    const showToast = (msg, kind) => env.toasts.push([msg, kind])
    const rafOrTimeout = (fn) => setTimeout(fn, 0)
    const registerOverlayKey = (k, fn) => env.keys.set(k, fn)
    ${SRC}
    return {
      markReadLine, paintReadLine, carryReadLine, readLineSettingChanged, jumpToReadLine, initReadLine,
      setTab: (v) => { currentTab = v },
      follow: (v) => { isScrolledUp = !v },
      paused: () => isScrolledUp,
      programmatic: () => isProgrammaticScroll,
      editing: (v) => { editingChannel = v },
      card: (v) => { activeProfileCard = v },
    }
  `,
  )(doc, env, t)
  api.initReadLine(ctl.signal)
}

beforeEach(() => rig())
afterEach(async () => {
  ctl.abort()
  await win.happyDOM.close()
})

// leave tab-a at its newest row, then come back with `more` rows below
function leaveAndReturn(more) {
  pane().replaceChildren(...rows(1, 5))
  api.markReadLine()
  const back = [...pane().children]
  pane().replaceChildren(...back, ...more)
  api.paintReadLine()
}

describe('leaving a tab at its newest row', () => {
  test('marks that row: what came in since lands below the line', () => {
    leaveAndReturn(rows(6, 8))
    expect(keys(lines())).toEqual(['k5'])
    expect(pane().children[4].classList.contains(CLS)).toBe(true)
  })

  test('the line is on the row at the moment of leaving, so a hidden page shows it at once', () => {
    pane().replaceChildren(...rows(1, 5))
    api.markReadLine()
    expect(keys(lines())).toEqual(['k5'])
  })

  test('a second leave moves the line to the new newest row', () => {
    leaveAndReturn(rows(6, 8))
    api.markReadLine()
    expect(keys(lines())).toEqual(['k8'])
  })

  test('left scrolled up, the old line stays', () => {
    leaveAndReturn(rows(6, 8))
    api.follow(false)
    api.markReadLine()
    expect(keys(lines())).toEqual(['k5'])
  })

  test('each tab keeps its own line', () => {
    pane().replaceChildren(...rows(1, 5))
    api.markReadLine()
    api.setTab('tab-b')
    pane().replaceChildren(...rows(11, 14))
    api.markReadLine()
    expect(keys(lines())).toEqual(['k14'])
    api.setTab('tab-a')
    pane().replaceChildren(...rows(1, 8))
    api.paintReadLine()
    expect(keys(lines())).toEqual(['k5'])
  })

  test('only a chat tab has one: not settings, mentions or the feed', () => {
    api.setTab('settings')
    pane().replaceChildren(...rows(1, 5))
    api.markReadLine()
    expect(lines()).toEqual([])
  })

  test('the temp live tab has one', () => {
    api.setTab('live')
    pane().replaceChildren(...rows(1, 5))
    api.markReadLine()
    expect(keys(lines())).toEqual(['k5'])
  })

  test('an edit form or a profile card in the pane is not a list of rows', () => {
    pane().replaceChildren(...rows(1, 5))
    api.editing(true)
    api.markReadLine()
    api.editing(false)
    api.card({ username: 'x' })
    api.markReadLine()
    expect(lines()).toEqual([])
  })

  test('a pane with no rows marks nothing', () => {
    api.markReadLine()
    expect(lines()).toEqual([])
  })

  test('a trailing notice that is not a chat row is skipped: the line goes on the last row', () => {
    const note = doc.createElement('div')
    note.className = 'hs-mc-note'
    pane().replaceChildren(...rows(1, 3), note)
    api.markReadLine()
    expect(keys(lines())).toEqual(['k3'])
  })
})

describe('painting', () => {
  test('one line at a time: a tab that never left has none, and a stale class is taken off', () => {
    const r = rows(1, 5)
    r[1].classList.add(CLS)
    pane().replaceChildren(...r)
    api.paintReadLine()
    expect(lines()).toEqual([])
  })

  test('a row older than what is drawn gets the line when it lands (nothing found, nothing painted)', () => {
    leaveAndReturn(rows(6, 8))
    pane().replaceChildren(...rows(6, 8)) // first paint: the newest rows only
    api.paintReadLine()
    expect(lines()).toEqual([])
    pane().prepend(...rows(1, 5)) // the older chunk mounts
    api.paintReadLine()
    expect(keys(lines())).toEqual(['k5'])
  })

  test('a row rebuilt in its own slot keeps the line', () => {
    leaveAndReturn(rows(6, 8))
    const old = lines()[0]
    const fresh = doc.createElement('div')
    fresh.className = 'hs-mc-msg'
    fresh.dataset.msgKey = 'k5'
    api.carryReadLine(old, fresh)
    old.replaceWith(fresh)
    expect(lines()).toEqual([fresh])
  })
})

describe('the switch', () => {
  test('off: no line is drawn, and none comes back when it is turned on again', () => {
    leaveAndReturn(rows(6, 8))
    env.on = false
    api.readLineSettingChanged()
    expect(lines()).toEqual([])
    api.markReadLine()
    expect(lines()).toEqual([])
    env.on = true
    api.readLineSettingChanged()
    expect(lines()).toEqual([])
  })

  test('off: the jump key is not ours', () => {
    env.on = false
    expect(api.jumpToReadLine()).toBe(false)
    expect(env.toasts).toEqual([])
  })
})

describe('the page going to the background', () => {
  const vis = (hidden) => {
    Object.defineProperty(doc, 'hidden', { value: hidden, configurable: true })
    doc.dispatchEvent(new win.Event('visibilitychange'))
  }

  test('hidden: the newest row becomes the last read; shown again, the line is still there', () => {
    pane().replaceChildren(...rows(1, 5))
    vis(true)
    expect(keys(lines())).toEqual(['k5'])
    pane().append(...rows(6, 7))
    vis(false)
    expect(keys(lines())).toEqual(['k5'])
  })

  test('hidden while scrolled up: no new line', () => {
    pane().replaceChildren(...rows(1, 5))
    api.follow(false)
    vis(true)
    expect(lines()).toEqual([])
  })
})

describe('the jump', () => {
  const layout = () => {
    // happy-dom lays nothing out: the pane is 400 tall and the line's row bottom sits at 900
    const msgsEl = pane()
    Object.defineProperty(msgsEl, 'clientHeight', { value: 400, configurable: true })
    msgsEl.getBoundingClientRect = () => ({ top: 100, bottom: 500 })
    msgsEl.scrollTop = 0
    for (const el of msgsEl.children) el.getBoundingClientRect = () => ({ top: 880, bottom: 900 })
  }

  test('the vi leader key is l, and alt l runs the same function', () => {
    expect(env.keys.has('l')).toBe(true)
  })

  test('scrolls the line a quarter down the view and holds the list there', () => {
    leaveAndReturn(rows(6, 8))
    layout()
    expect(api.jumpToReadLine()).toBe(true)
    // row bottom 900 - pane top 100 = 800 down; a quarter of 400 stays above it
    expect(pane().scrollTop).toBe(700)
    expect(api.paused()).toBe(true) // the list stops following the tail
    expect(api.programmatic()).toBe(true)
    expect(env.toasts).toEqual([])
  })

  test('the vi leader runs it', () => {
    leaveAndReturn(rows(6, 8))
    layout()
    expect(env.keys.get('l')()).toBe(true)
    expect(pane().scrollTop).toBe(700)
  })

  test('no line yet: says how to set one, and goes nowhere', () => {
    pane().replaceChildren(...rows(1, 5))
    expect(api.jumpToReadLine()).toBe(true)
    expect(env.toasts).toEqual([[t('mc_readline_none'), 'info']])
    expect(api.paused()).toBe(false)
  })

  test('nothing came in since: says so, and does not scroll', () => {
    pane().replaceChildren(...rows(1, 5))
    api.markReadLine()
    layout()
    expect(api.jumpToReadLine()).toBe(true)
    expect(env.toasts).toEqual([[t('mc_readline_caught_up'), 'info']])
    expect(pane().scrollTop).toBe(0)
  })

  test('its row older than what is drawn: draws further back until it is there', () => {
    leaveAndReturn(rows(6, 8))
    env.buffers['tab-a'] = rows(1, 8).map((r) => ({ id: r.dataset.msgKey }))
    pane().replaceChildren(...rows(6, 8))
    env.older = [rows(3, 5), rows(1, 2)]
    layout()
    expect(api.jumpToReadLine()).toBe(true)
    expect(env.olderCalls).toBe(1) // k5 came in the first step
    expect(keys(lines())).toEqual(['k5'])
    expect(env.toasts).toEqual([])
  })

  test('its row gone from the tab: says so once, never a jump to the wrong place', () => {
    leaveAndReturn(rows(6, 8))
    env.buffers['tab-a'] = rows(6, 8).map((r) => ({ id: r.dataset.msgKey })) // k5 aged out
    pane().replaceChildren(...rows(6, 8))
    expect(api.jumpToReadLine()).toBe(true)
    expect(env.olderCalls).toBe(0) // not held: nothing to draw further back for
    expect(env.toasts).toEqual([[t('mc_readline_gone'), 'info']])
    env.toasts.length = 0
    expect(api.jumpToReadLine()).toBe(true)
    expect(env.toasts).toEqual([[t('mc_readline_none'), 'info']]) // the dead mark was dropped
  })

  test('on a tab that is not chat the key is not ours', () => {
    api.setTab('settings')
    expect(api.jumpToReadLine()).toBe(false)
    expect(env.toasts).toEqual([])
  })
})

describe('wired into the page', () => {
  const read = (...p) => readFileSync(join(ROOT, ...p), 'utf8')
  const tabs = read('src', 'multichat', 'main-tabs.js')

  test('a tab switch marks the leaving tab (its newest row is the same whole or half drawn) and paints the arriving one after its render', () => {
    expect(tabs).toContain('  markReadLine()')
    expect(tabs.indexOf('markReadLine()')).toBeLessThan(
      tabs.indexOf('finishFirstPaint()\n  flushHeldOlder()\n  snapshotTabState(currentTab)'),
    )
    expect(tabs).toContain('    renderMessages(id)\n    paintReadLine()')
  })

  test('rows that mount later (held older rows, the first paint filling) and rows rebuilt in place keep it', () => {
    const state = read('src', 'multichat', 'main-state.js')
    expect(state.match(/paintReadLine\(\)/g)?.length).toBe(3)
    expect(read('src', 'multichat', 'main-live.js')).toContain('carryReadLine(existing, nd)')
  })

  test('the module is in the build, the key is bound, and the switch is a setting with an applier', () => {
    expect(read('build.js')).toContain("'read-line.js',")
    expect(read('src', 'multichat', 'main-overlay.js')).toContain('initReadLine(mcSignal)')
    expect(read('src', 'multichat', 'main-settings.js')).toContain('readLine: () => readLineSettingChanged()')
    const schema = read('src', 'lib', 'settings-schema.js')
    expect(schema).toMatch(/key: 'hs_read_line',\s+type: 'bool',\s+default: true,\s+scope: 'local'/)
    expect(schema).toContain("apply: 'readLine'")
  })

  test('the line is drawn by the rows stylesheet, red, on every row but the newest', () => {
    const css = read('src', 'multichat', 'styles', '08-message-rows.css')
    expect(css).toContain('.hs-mc-msg.hs-mc-read-line:not(:last-child) { box-shadow: inset 0 -1px 0 var(--hs-red); }')
  })

  test('every new word is in all 34 catalogs', () => {
    const dirs = readdirSync(join(ROOT, 'src', '_locales'))
    expect(dirs.length).toBe(34)
    for (const d of dirs) {
      const cat = JSON.parse(read('src', '_locales', d, 'messages.json'))
      for (const k of [
        'mc_settings_read_line',
        'mc_settings_read_line_desc',
        'mc_set_h_readline',
        'mc_readline_none',
        'mc_readline_gone',
        'mc_readline_caught_up',
      ])
        expect(cat[k]?.message, `${d}.${k}`).toBeTruthy()
    }
  })
})
