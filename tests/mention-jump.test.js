/**
 * A mention is a pointer: click it (or press Enter on it in row mode, or pick "go to line" in its
 * menu) and the chat opens the tab the line was said in, scrolls to the line and marks it for a
 * moment: reverse video, no motion. The site (mention-jump.js _jumpToMention) and the desktop
 * (jump_to_mention) do the same; when it cannot, the desktop's words: the room is not an open tab,
 * or the line has scrolled out of its tab. Never a silent jump to the wrong place.
 *
 * The real mention-jump.js runs on a happy-dom page, with the bundle-scope names it leans on
 * (the tab switch, the buffers, the scrollback loader) as a small model.
 */
import { afterEach, beforeEach, describe, expect, mock, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Window } from 'happy-dom'
import { t } from './en-t.js'

const ROOT = join(import.meta.dir, '..')
const SRC = readFileSync(join(ROOT, 'src', 'multichat', 'mention-jump.js'), 'utf8')
const MARK = 'hs-mc-jumped'
const wait = (ms) => new Promise((r) => setTimeout(r, ms))

let win
let doc
let env
let api
let ctl

// a chat line as the pane draws it: the row carries its message and its key
function line(m, inner = '<span class="hs-mc-text">hello</span>') {
  const row = doc.createElement('div')
  row.className = 'hs-mc-msg'
  row.dataset.msgKey = m.id
  row._hsMsg = m
  row.innerHTML = inner
  row.scrollIntoView = mock(() => {})
  return row
}
const pane = () => doc.getElementById('hs-mc-messages')
const marked = () => [...doc.querySelectorAll(`.${MARK}`)]

const MENTION = { id: 'm1', user: 'bob', text: 'hey @me', channel: 'forsen', time: 5 }

/**
 * env.tabs: tab id -> the rows that tab draws when it opens (and `older`: rows drawn one step
 * further back, per loadOlderScrollback call). env.buffers: tab id -> the messages it holds.
 */
function rig(over = {}) {
  win = new Window({ width: 1000, height: 800 })
  doc = win.document
  doc.body.innerHTML = '<div id="hs-mc-messages"></div><button id="hs-mc-new-msgs" style="display:none"></button>'
  env = {
    lookup: { twitch: new Map([['forsen', { id: 'tab-forsen' }]]), kick: new Map(), byId: new Map() },
    yt: new Map(),
    liveShown: false,
    tabs: { 'tab-forsen': () => [line(MENTION)] },
    buffers: { 'tab-forsen': [MENTION] },
    older: [],
    switched: [],
    toasts: [],
    paused: 0,
    resumed: 0,
    rowMode: false,
    exited: 0,
    olderCalls: 0,
    ...over,
  }
  ctl = new AbortController()
  api = new Function(
    'document',
    'window',
    'env',
    't',
    `
    let currentTab = 'mentions'
    let isScrolledUp = false
    let isProgrammaticScroll = false
    let _olderMissAt = 0
    const channelYtMessages = env.yt
    const getChannelLookup = () => env.lookup
    const msgKeyOf = (m) => m.id
    const mergedTabSources = (id) => [env.buffers[id] || []]
    const liveTabShown = () => env.liveShown
    const switchTab = (id) => {
      currentTab = id
      env.switched.push(id)
      const rows = env.tabs[id] ? env.tabs[id]() : []
      document.getElementById('hs-mc-messages').replaceChildren(...rows)
    }
    const flushHeldOlder = () => {}
    const finishFirstPaint = () => {}
    const loadOlderScrollback = () => {
      env.olderCalls++
      const more = env.older.shift()
      if (more) document.getElementById('hs-mc-messages').prepend(...more)
    }
    const pauseFollow = () => { isScrolledUp = true; env.paused++ }
    const rowModeActive = () => env.rowMode
    const exitRowMode = () => { env.rowMode = false; env.exited++ }
    const log = () => {}
    const showToast = (msg, kind) => env.toasts.push([msg, kind])
    const rafOrTimeout = (fn) => setTimeout(fn, 0)
    const cleanup = { setTimeout: (fn, ms) => setTimeout(fn, ms), clearTimeout: (id) => clearTimeout(id) }
    ${SRC}
    return {
      mentionJump, mentionJumpItem, mentionSourceTab, initMentionJump, mentionLineOf,
      setTab: (v) => { currentTab = v },
      tab: () => currentTab,
      paused: () => isScrolledUp,
      programmatic: () => isProgrammaticScroll,
    }
  `,
  )(doc, win, env, t)
  api.initMentionJump(ctl.signal)
}

// the mentions pane with one mention row in it
function mentionsPane(m = MENTION, inner) {
  const row = line(m, inner)
  pane().replaceChildren(row)
  return row
}

beforeEach(() => rig())
afterEach(async () => {
  ctl.abort()
  await win.happyDOM.close()
})

const click = (el, init = {}) => {
  const ev = new win.MouseEvent('click', { bubbles: true, cancelable: true, button: 0, ...init })
  el.dispatchEvent(ev)
  return ev
}

describe('a click on a mention', () => {
  test('opens the tab it was said in, scrolls to the line, marks it, and holds the list there', async () => {
    const row = mentionsPane()
    click(row.querySelector('.hs-mc-text'))
    await wait(20)
    const at = [...pane().children]
    expect(env.switched).toEqual(['tab-forsen'])
    expect(at.length).toBe(1)
    expect(at[0].scrollIntoView).toHaveBeenCalledWith({ block: 'center', behavior: 'instant' })
    expect(marked()).toEqual(at)
    expect(api.paused()).toBe(true) // the list stops following the tail: the line stays where it was put
    expect(env.paused).toBe(1)
    expect(env.toasts).toEqual([])
  })

  test('the mark lets go by itself', async () => {
    mentionsPane()
    click(pane().firstChild)
    await wait(20)
    expect(marked().length).toBe(1)
    await wait(1000)
    expect(marked().length).toBe(0)
  })

  test('a second jump takes the mark off the first line', async () => {
    const other = { id: 'm2', user: 'amy', text: '@me hi', channel: 'forsen', time: 6 }
    const rows = [line(MENTION), line(other)]
    env.tabs['tab-forsen'] = () => rows
    env.buffers['tab-forsen'] = [MENTION, other]
    await api.mentionJump(mentionsPane())
    expect(marked()).toEqual([rows[0]])
    api.setTab('mentions')
    await api.mentionJump(mentionsPane(other))
    expect(marked()).toEqual([rows[1]])
  })

  test('a name, a link, an emote or a button is theirs: no jump', async () => {
    for (const inner of [
      '<a class="hs-mc-user" href="#">bob</a>',
      '<a href="https://x.test">link</a>',
      '<span class="hs-mc-emote-wrapper"><img class="hs-mc-emote"></span>',
      '<button>x</button>',
    ]) {
      const row = mentionsPane(MENTION, inner)
      click(row.querySelector('img, a, button'))
    }
    await wait(20)
    expect(env.switched).toEqual([])
  })

  test('reading is not tapping: a selection, a modified click or a right button never jumps', async () => {
    const row = mentionsPane()
    win.getSelection = () => 'hey @me'
    click(row)
    win.getSelection = () => ''
    click(row, { shiftKey: true })
    click(row, { ctrlKey: true })
    click(row, { button: 2 })
    await wait(20)
    expect(env.switched).toEqual([])
  })

  test('only the mentions tab: a click in a channel tab is not a jump', async () => {
    const row = mentionsPane()
    api.setTab('tab-forsen')
    click(row)
    await wait(20)
    expect(env.switched).toEqual([])
  })
})

describe('where it was said', () => {
  test('a room with no tab of yours says so, plainly, and goes nowhere', async () => {
    env.lookup.twitch.clear()
    const row = mentionsPane()
    expect(await api.mentionJump(row)).toBe(false)
    expect(env.switched).toEqual([])
    expect(env.toasts).toEqual([['forsen is not open as a tab', 'info']])
    expect(marked()).toEqual([])
  })

  test('the temp live tab counts when the line is in it', async () => {
    env.lookup.twitch.clear()
    env.liveShown = true
    env.buffers.live = [MENTION]
    env.tabs.live = () => [line(MENTION)]
    expect(await api.mentionJump(mentionsPane())).toBe(true)
    expect(env.switched).toEqual(['live'])
  })

  test('a kick line reads the kick map', () => {
    env.lookup.kick.set('xqc', { id: 'tab-xqc' })
    expect(api.mentionSourceTab({ id: 'k', channel: 'xqc', platform: 'kick' })).toBe('tab-xqc')
    expect(api.mentionSourceTab({ id: 'k', channel: 'forsen', platform: 'kick' })).toBe('')
  })

  test('a youtube line is found in the buffer of the tab it joined', () => {
    const yt = { id: 'y1', user: 'zed', channel: 'youtube', platform: 'youtube' }
    env.yt.set('yt-room', [{ id: 'y0' }, yt])
    expect(api.mentionSourceTab(yt)).toBe('yt-room')
  })

  test('a youtube line in the page channel sits in the live tab', () => {
    const yt = { id: 'y1', user: 'zed', channel: 'youtube', platform: 'youtube' }
    env.yt.set('__live_yt_auto__', [yt])
    env.liveShown = true
    expect(api.mentionSourceTab(yt)).toBe('live')
  })
})

describe('when the line is not on screen', () => {
  test('older than the rows drawn: it draws further back, as scrolling to the top does', async () => {
    const old = { id: 'old', user: 'bob', text: '@me', channel: 'forsen', time: 1 }
    env.tabs['tab-forsen'] = () => [line({ id: 'x' })]
    env.buffers['tab-forsen'] = [old, { id: 'x' }]
    env.older = [[line({ id: 'y' })], [line(old)]]
    const row = mentionsPane(old)
    expect(await api.mentionJump(row)).toBe(true)
    expect(env.olderCalls).toBe(2)
    expect(marked()[0].dataset.msgKey).toBe('old')
    expect(marked()[0].scrollIntoView).toHaveBeenCalled()
    expect(api.paused()).toBe(true)
  })

  test('gone from the buffer: the tab is left open at its tail, and it says so', async () => {
    env.buffers['tab-forsen'] = [{ id: 'x' }]
    env.tabs['tab-forsen'] = () => [line({ id: 'x' })]
    const row = mentionsPane()
    expect(await api.mentionJump(row)).toBe(false)
    expect(env.switched).toEqual(['tab-forsen'])
    expect(env.toasts).toEqual([['that line has scrolled out of its tab', 'info']])
    expect(marked()).toEqual([])
    expect(api.paused()).toBe(false) // nothing was held: the tail still follows
    expect(env.olderCalls).toBe(0)
  })

  test('in the buffer but never drawn (a rule hides it): it stops asking, lets go of the pause, and says so', async () => {
    const hidden = { id: 'h', user: 'bob', text: '@me', channel: 'forsen', time: 1 }
    env.buffers['tab-forsen'] = [hidden, { id: 'x' }]
    env.tabs['tab-forsen'] = () => [line({ id: 'x' })]
    env.older = [[line({ id: 'y' })], [line({ id: 'z' })]]
    const pill = doc.getElementById('hs-mc-new-msgs')
    pill.addEventListener('click', () => {
      env.resumed++
    })
    const row = mentionsPane(hidden)
    expect(await api.mentionJump(row)).toBe(false)
    expect(env.toasts).toEqual([['that line has scrolled out of its tab', 'info']])
    expect(env.resumed).toBe(1) // the pill's own way back to the tail
    expect(marked()).toEqual([])
  })
})

describe('keyboard and the row menu', () => {
  test('leaving row mode comes first, so the cursor is not left on a row that is gone', async () => {
    env.rowMode = true
    await api.mentionJump(mentionsPane())
    expect(env.exited).toBe(1)
  })

  test('the row menu leads with "go to line" on a mentions row, and the item jumps', async () => {
    const item = api.mentionJumpItem(mentionsPane())
    expect(item.label).toBe('go to line')
    await item.fn()
    expect(env.switched).toEqual(['tab-forsen'])
    expect(marked().length).toBe(1)
  })

  test('no such item on a chat row of any other tab, or on a row with no message', () => {
    const row = mentionsPane()
    api.setTab('tab-forsen')
    expect(api.mentionJumpItem(row)).toBeNull()
    api.setTab('mentions')
    const bare = doc.createElement('div')
    bare.className = 'hs-mc-msg'
    expect(api.mentionJumpItem(bare)).toBeNull()
    expect(api.mentionJumpItem(null)).toBeNull()
  })

  test('a notice row (not a chat line) is not a mention to jump from', () => {
    const row = line({ id: 'n', type: 'notice', text: 'x' })
    expect(api.mentionLineOf(row)).toBeNull()
  })
})

describe('wired into the bundle', () => {
  const read = (...p) => readFileSync(join(ROOT, ...p), 'utf8')
  test('the file is in the bundle, after row mode', () => {
    const build = read('build.js')
    expect(build.indexOf("'mention-jump.js'")).toBeGreaterThan(build.indexOf("'row-vim.js'"))
  })

  test('the overlay hears the click, the row menu leads with the item, and Enter in row mode jumps', () => {
    expect(read('src', 'multichat', 'main-overlay.js')).toContain('initMentionJump(mcSignal)')
    expect(read('src', 'multichat', 'input.js')).toContain('mentionJumpItem(msg)')
    const rowMode = read('src', 'multichat', 'row-mode.js')
    expect(rowMode).toContain('mentionJump(')
    expect(rowMode).toContain('mc_rowmode_status_mentions')
  })

  test('the mark is the row cursor look: one rule, no colour of its own', () => {
    const css = read('src', 'multichat', 'styles', '08-message-rows.css')
    expect(css).toContain('.hs-mc-msg.hs-mc-jumped')
    expect(css).not.toMatch(/\.hs-mc-jumped\s*\{[^}]*animation/)
  })
})
