// the "who's here" button in the strip's utility row (⚙ ⛶ $ beside it): on twitch it presses twitch's own
// viewer-list button, which sits in the chat header we hide. The header stays hidden; the button is ours.
// 12-26: a viewer asked where "who is in the channel" went — the header carrying it has been hidden since
// the first release, so nothing ever drew it in the panel.
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const SRC = join(import.meta.dir, '..', 'src')
const read = (f) => readFileSync(join(SRC, f), 'utf8')
const OVERLAY = read('multichat/main-overlay.js')
const ACTIONS = read('multichat/panel-actions.js')
const REGISTRY = read('multichat/tab-registry.js')
const TABS = read('multichat/main-tabs.js')
const SHELL = read('multichat/styles/04-native-chat-shell.css')
const EN = JSON.parse(read('_locales/en/messages.json'))

const block = ACTIONS.slice(
  ACTIONS.indexOf('const WHO_NATIVE_SEL'),
  ACTIONS.indexOf('// Platform subscribe deep-links'),
)

// the block, run against a stand-in page
function run({
  host = 'twitch',
  pos = 'right',
  popout = false,
  tab = { twitch: 'streamer' },
  page = 'streamer',
  native = true,
} = {}) {
  const btn = { hidden: true }
  const calls = []
  const classes = new Set(popout ? ['hs-popout'] : [])
  const label = { textContent: 'Stream Chat' }
  const nativeBtn = native
    ? {
        click: () => {
          calls.push('native-click')
          label.textContent = label.textContent === 'Community' ? 'Stream Chat' : 'Community'
        },
      }
    : null
  const listeners = []
  const doc = {
    body: {
      classList: { contains: (c) => classes.has(c), add: (c) => classes.add(c), remove: (c) => classes.delete(c) },
    },
    querySelector: (s) => (s.includes('viewer-list') ? nativeBtn : s.includes('header-label') ? label : null),
    addEventListener: (type, fn, o) => listeners.push({ type, fn, o }),
  }
  let channel = page
  const intervals = []
  const cleanup = {
    setInterval: (fn) => {
      intervals.push(fn)
      return intervals.length
    },
    clearInterval: () => {},
    persistInterval: () => {},
    setTimeout: (fn) => fn(),
  }
  const fn = new Function(
    'hostPlatform',
    'chatPosition',
    'resolvePopoutContext',
    'getCurrentChannel',
    'tabBarElement',
    'document',
    'log',
    'cleanup',
    'setNativeChatHidden',
    `${block}\nreturn { WHO_NATIVE_SEL, whoHereAvailable, updateWhoBtnVisibility, openWhoHere, closeWhoHere, open: () => !!_whoOpen }`,
  )
  const api = fn(
    host,
    pos,
    () => tab,
    () => channel,
    { querySelector: () => btn },
    doc,
    () => {},
    cleanup,
    (hidden) => calls.push(`native-hidden:${hidden}`),
  )
  return { api, btn, calls, classes, label, listeners, intervals, go: (c) => (channel = c) }
}

describe('who-here button markup', () => {
  test('a hidden utility button in the strip, not a tab, titled from the locale', () => {
    const row = OVERLAY.match(/<button[^>]*data-tab="who"[^>]*>/)
    expect(row, 'no who button').toBeTruthy()
    expect(row[0]).toContain('hs-mc-util-btn')
    expect(row[0]).toContain('hs-mc-who-btn')
    expect(row[0]).toContain('hidden')
    expect(row[0]).not.toContain('role="tab"')
    expect(row[0]).toContain("t('mc_main_who_title')")
    expect(EN.mc_main_who_title.message).toBe("who's here")
  })
  test('sits in the same row as the cog, pop-out and $', () => {
    const rowAt = OVERLAY.indexOf('class="hs-mc-util-row"')
    const end = OVERLAY.indexOf('</div>', rowAt)
    const row = OVERLAY.slice(rowAt, end)
    for (const id of ['settings', 'popout', 'who', 'subscribe']) expect(row).toContain(`data-tab="${id}"`)
  })
  test('is a reserved id, so no channel tab can take it', () => {
    expect(REGISTRY).toMatch(/\{ id: 'who', util: true \}/)
  })
  test('the click opens it; every tab switch re-reads its visibility', () => {
    expect(OVERLAY).toMatch(/tabId === 'who'[\s\S]{0,40}openWhoHere\(tab\)/)
    expect(TABS).toContain('updateWhoBtnVisibility()')
  })
  test('looks like its neighbours: the util-btn square, no style of its own', () => {
    const css = read('multichat/styles/02-tab-bar.css')
    expect(css).toContain('.hs-mc-util-btn:hover')
    expect(css).not.toContain('hs-mc-who-btn')
  })
})

describe('who-here visibility rule', () => {
  test('shows on twitch, on the channel the page shows, case aside', () => {
    for (const o of [{}, { tab: { twitch: 'StreamER' } }]) {
      const { api, btn } = run(o)
      api.updateWhoBtnVisibility()
      expect(btn.hidden).toBe(false)
    }
  })
  test('hides for another channel, a tab with no twitch leg and no tab at all', () => {
    for (const o of [{ tab: { twitch: 'other' } }, { tab: { twitch: '', kick: 'streamer' } }, { tab: null }]) {
      const { api, btn } = run(o)
      btn.hidden = false
      api.updateWhoBtnVisibility()
      expect(btn.hidden).toBe(true)
    }
  })
  test('hides on kick and youtube pages: no official list to open', () => {
    for (const host of ['kick', 'yt']) {
      const { api, btn } = run({ host, tab: { twitch: 'streamer', kick: 'streamer', youtube: 'streamer' } })
      btn.hidden = false
      api.updateWhoBtnVisibility()
      expect(btn.hidden).toBe(true)
    }
  })
  test('hides where twitch column is folded away (docked left, top, bottom); a pop-out has it', () => {
    for (const pos of ['left', 'top', 'bottom']) {
      const { api, btn } = run({ pos })
      btn.hidden = false
      api.updateWhoBtnVisibility()
      expect(btn.hidden).toBe(true)
    }
    const { api, btn } = run({ pos: 'bottom', popout: true })
    api.updateWhoBtnVisibility()
    expect(btn.hidden).toBe(false)
  })
})

describe('who-here open and close', () => {
  test('presses twitch own viewer-list button, by its stable test selector, and hands the column over', () => {
    const { api, calls, classes } = run()
    expect(api.WHO_NATIVE_SEL).toBe('button[data-test-selector="chat-viewer-list"]')
    api.openWhoHere(null)
    expect(calls).toEqual(['native-hidden:false', 'native-click'])
    expect(classes.has('hs-who-open')).toBe(true)
    expect(api.open()).toBe(true)
  })
  test('a second press closes: column back, twitch pane shut, panel returns', () => {
    const { api, calls, classes, label } = run()
    api.openWhoHere(null)
    api.openWhoHere(null)
    expect(calls).toEqual(['native-hidden:false', 'native-click', 'native-click', 'native-hidden:true'])
    expect(classes.has('hs-who-open')).toBe(false)
    expect(label.textContent).toBe('Stream Chat')
    expect(api.open()).toBe(false)
  })
  test('twitch own button shutting the pane does not press it again', () => {
    const { api, calls, label } = run()
    api.openWhoHere(null)
    label.textContent = 'Stream Chat' // twitch handled its own click
    api.closeWhoHere(true)
    expect(calls).toEqual(['native-hidden:false', 'native-click', 'native-hidden:true'])
  })
  test('Escape and a page change both close it', () => {
    const a = run()
    a.api.openWhoHere(null)
    a.listeners.find((l) => l.type === 'keydown').fn({ key: 'Escape' })
    expect(a.api.open()).toBe(false)
    const b = run()
    b.api.openWhoHere(null)
    b.go('someone-else')
    b.intervals[0]()
    expect(b.api.open()).toBe(false)
    expect(b.classes.has('hs-who-open')).toBe(false)
  })
  test('a page that moved to another channel since the button was drawn lists nothing and hides it', () => {
    const { api, btn, calls, go } = run()
    btn.hidden = false
    go('someone-else')
    api.openWhoHere(btn)
    expect(btn.hidden).toBe(true)
    expect(calls).toEqual([])
  })
  test('twitch without its button: hides itself and does nothing else, no throw', () => {
    const { api, btn, calls, classes } = run({ native: false })
    btn.hidden = false
    api.openWhoHere(btn)
    expect(btn.hidden).toBe(true)
    expect(calls).toEqual([])
    expect(classes.has('hs-who-open')).toBe(false)
  })
})

describe('who-here page rules', () => {
  test('while open: panel out, twitch header (its own button) showing; both beat the header hide rule', () => {
    expect(SHELL).toContain('body.hs-who-open #hs-mc-container { display: none !important; }')
    expect(SHELL).toContain('body.hs-who-open .stream-chat-header { display: flex !important; }')
    expect(SHELL).toContain('body.hs-who-open .stream-chat-header [data-a-target="chat-room-header-label"]')
    // readable on the panel's black: twitch's own header text and button drew dark on it, so nobody could see how to close
    expect(SHELL).toContain('body.hs-who-open .stream-chat-header * { color: var(--hs-fg) !important; }')
  })
  test('the header stays hidden the rest of the time', () => {
    const content = readFileSync(join(SRC, 'content', 'content.js'), 'utf8')
    expect(content).toContain('enableHeaderHiding()')
  })
  test('never talks to twitch: no network call or gql in the block', () => {
    expect(block).not.toMatch(/fetch\(|gql|sendMessage|XMLHttpRequest|WebSocket/i)
  })
})
