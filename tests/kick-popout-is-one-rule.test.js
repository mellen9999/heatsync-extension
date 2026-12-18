/**
 * "This window is all chat" on kick: one rule for the files that ask. Kick serves one chat-only url, the popout
 * our popout button opens (/popout/<slug>/chat: 200 with chat; /embed/<slug>/chat and /<slug>/chatroom answer 404 and
 * error JSON, checked 12-18). Before: main.js knew popout and embed, the gate knew chatroom as well, and early-layout.js
 * (the prepaint, which runs before the page paints) had neither a prepaint for it nor embed, so kick's own chat flashed in
 * the popout window until the panel mounted. isKickPopout (src/lib/reserved-paths.js) is the rule; early-layout.js
 * carries a literal copy of its pattern (it cannot import) that this test keeps from drifting.
 */
import { afterEach, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { Window } from 'happy-dom'
import { isKickChannelRoute, isKickPopout, KICK_POPOUT_PATH } from '../src/lib/reserved-paths.js'

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8')
const EARLY = read('src/content/early-layout.js')

test('the popout url is a popout, and nothing else is', () => {
  for (const p of ['/popout/somechannel/chat', '/popout/Some_Streamer-1/chat/']) expect(isKickPopout(p)).toBe(true)
  for (const p of [
    '/embed/somechannel/chat',
    '/somechannel/chatroom',
    '/somechannel',
    '/popout/oauth/chat',
    '/popout/somechannel',
    '/',
    '',
  ])
    expect(isKickPopout(p)).toBe(false)
})

test('the overlay gate: a channel and the popout mount; the urls kick 404s do not', () => {
  for (const p of ['/somechannel', '/somechannel/', '/popout/somechannel/chat'])
    expect(isKickChannelRoute(p)).toBe(true)
  for (const p of ['/embed/somechannel/chat', '/somechannel/chatroom', '/popout/oauth/chat', '/somechannel/videos/123'])
    expect(isKickChannelRoute(p)).toBe(false)
})

test('early-layout.js carries the same pattern as the rule', () => {
  expect(EARLY).toContain(`const KICK_POPOUT_PATH = ${KICK_POPOUT_PATH.toString()}`)
})

test('main.js asks the rule, not its own pattern', () => {
  const main = read('src/multichat/main.js')
  expect(main).toContain('isPopout = isKickPopout(location.pathname)')
  expect(main).not.toMatch(/isPopout = \/\^\\\/\(\?:popout\|embed\)/)
})

let win
afterEach(() => win?.close?.())
/** the real early-layout.js at document_start on a kick url, then the body arrives */
async function early(path) {
  win = new Window({ url: `https://kick.com${path}` })
  const document = win.document
  document.body.remove()
  new Function(
    'window',
    'document',
    'location',
    'localStorage',
    'sessionStorage',
    'MutationObserver',
    'setTimeout',
    EARLY,
  )(win, document, win.location, win.localStorage, win.sessionStorage, win.MutationObserver, (fn, ms) =>
    setTimeout(fn, ms),
  )
  const b = document.createElement('body')
  document.documentElement.appendChild(b)
  await new Promise((r) => setTimeout(r, 20))
  return {
    prepaint: document.documentElement.classList.contains('hs-prepaint-active'),
    popout: b.classList.contains('hs-popout'),
  }
}

test('the popout window is prepainted and is a popout from the first paint', async () => {
  expect(await early('/popout/somechannel/chat')).toEqual({ prepaint: true, popout: true })
})

test('a channel is prepainted but is not a popout; the 404 urls are neither', async () => {
  expect(await early('/somechannel')).toEqual({ prepaint: true, popout: false })
  expect(await early('/embed/somechannel/chat')).toEqual({ prepaint: false, popout: false })
  expect(await early('/somechannel/chatroom')).toEqual({ prepaint: false, popout: false })
})
