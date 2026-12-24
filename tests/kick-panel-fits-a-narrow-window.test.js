/**
 * The panel on kick kept its saved width (10-800) whatever the window: at 900px wide the 340px panel covered
 * 38% of the video, at 600px more than half, and the page grew a sideways scrollbar (live, 12-18: scroll width 1240 in a
 * 900px window, 940 in 600px). Twitch refits the chat to the window on resize and zoom; kick does now, with the
 * same rule: the video keeps 300px (or half of what is left in a window too small for that), and the width the
 * person saved comes back when the window widens. Runs the real getKickMaxChatWidth / applyKickChatWidth from
 * src/multichat/kick-host.js and fitChatWidth from resize.js.
 */
import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const read = (f) => readFileSync(join(import.meta.dir, '..', 'src', 'multichat', f), 'utf8')
const fn = (src, name) => {
  const s = src.indexOf(`function ${name}(`)
  return s === -1 ? '' : src.slice(s, src.indexOf('\n}\n', s) + 3)
}
const KICK = read('kick-host.js')
const RESIZE = read('resize.js')

/** the panel's width logic on a window `vw` wide; `sidebar` is kick's sidebar there */
function kick({ vw, sidebar = 0, saved = 340, pos = 'right', tabs = 'top' }) {
  const state = { vars: {}, chatroomWidth: '' }
  const win = { innerWidth: vw }
  const api = new Function(
    'window',
    'document',
    'tabPosition',
    'chatPosition',
    'MIN_CHAT_WIDTH',
    'MAX_CHAT_WIDTH',
    'getKickSidebarWidth',
    'kickChatroom',
    'syncKickSidebarVar',
    'saved',
    `let chatWidth = saved
let _chatWidthSqueezedFrom = 0, _chatWidthSqueezedTo = 0
${fn(RESIZE, 'fitChatWidth')}
${fn(KICK, 'getKickMaxChatWidth')}
${fn(KICK, 'applyKickChatWidth')}
return { getKickMaxChatWidth, applyKickChatWidth, width: () => chatWidth, set: (w) => { chatWidth = w } }`,
  )(
    win,
    {
      documentElement: { clientWidth: vw, style: { setProperty: (k, v) => (state.vars[k] = v) } },
    },
    tabs,
    pos,
    10,
    800,
    () => sidebar,
    () => ({ style: { setProperty: (_k, v) => (state.chatroomWidth = v) } }),
    () => {},
    saved,
  )
  return { ...api, state, resize: (w) => (win.innerWidth = w) }
}

test('a wide window keeps the saved width', () => {
  const k = kick({ vw: 1600, sidebar: 256 })
  expect(k.getKickMaxChatWidth()).toBe(800)
  k.applyKickChatWidth()
  expect(k.width()).toBe(340)
  expect(k.state.vars['--hs-kick-chat-width']).toBe('340px')
})

test('900px: the video keeps its 300px, a 340px panel still fits', () => {
  const k = kick({ vw: 900 })
  expect(k.getKickMaxChatWidth()).toBe(600)
  k.applyKickChatWidth()
  expect(k.width()).toBe(340)
})

test('600px: the panel is squeezed to leave the video 300px, and the page reads the squeezed width', () => {
  const k = kick({ vw: 600 })
  expect(k.getKickMaxChatWidth()).toBe(300)
  k.applyKickChatWidth()
  expect(k.width()).toBe(300)
  expect(k.state.vars['--hs-kick-chat-width']).toBe('300px')
  expect(k.state.chatroomWidth).toBe('300px')
})

test('a window too small for 300px of video splits what is left in half', () => {
  const k = kick({ vw: 400 })
  expect(k.getKickMaxChatWidth()).toBe(200)
  k.applyKickChatWidth()
  expect(k.width()).toBe(200)
})

test('kick sidebar and a vertical tab strip come off what the panel may take', () => {
  expect(kick({ vw: 1100, sidebar: 256 }).getKickMaxChatWidth()).toBe(544)
  expect(kick({ vw: 1100, tabs: 'right' }).getKickMaxChatWidth()).toBe(710)
})

test('the saved width comes back when the window widens again, and a drag in between is the new saved width', () => {
  const k = kick({ vw: 1600 })
  k.applyKickChatWidth()
  expect(k.width()).toBe(340)
  k.resize(600)
  k.applyKickChatWidth()
  expect(k.width()).toBe(300)
  k.resize(1600)
  k.applyKickChatWidth()
  expect(k.width()).toBe(340)
  // squeezed, then dragged: the drag is what they chose, it is not given back as 340
  k.resize(600)
  k.applyKickChatWidth()
  k.set(250)
  k.resize(1600)
  k.applyKickChatWidth()
  expect(k.width()).toBe(250)
})

test('a panel docked at the top or bottom is not squeezed: its width is not the page width', () => {
  for (const pos of ['top', 'bottom']) {
    const k = kick({ vw: 600, pos })
    k.applyKickChatWidth()
    expect(k.width()).toBe(340)
  }
})

test('wired: a resize refits it, the drag stops at the same limit, and the page may not grow past the window', () => {
  const src = read('kick-host.js')
  expect(fn(src, 'watchKickViewportClamp')).toContain('applyKickChatWidth()')
  // the same limit, read once when the drag starts (resize-drag-measures-once.test.js)
  expect(src).toContain('dragMax = getKickMaxChatWidth()')
  expect(src).toContain('Math.min(dragMax, Math.max(MIN_CHAT_WIDTH, startWidth + delta))')
  expect(read('styles/16-social-feed.css')).toContain(
    'max-width: calc(100vw - var(--hs-kick-chat-width, 340px) - var(--hs-kick-sidebar-w, 0px)) !important;',
  )
})
