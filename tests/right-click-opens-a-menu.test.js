/**
 * No right-click acts without a menu (mellen 2026-12-28). Every `contextmenu` listener in the extension is either
 * one that opens a menu / picker, or is named below with why it may stay. A new listener fails this until it is
 * one or the other. The page emote handlers (twitch, kick, youtube) are checked to open page-menu.js and to
 * call no block, unblock or remove themselves.
 */
import { describe, expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const SRC = join(import.meta.dir, '..', 'src')
const files = []
for (const d of ['content', 'multichat', 'lib']) {
  for (const f of readdirSync(join(SRC, d))) if (f.endsWith('.js')) files.push(`${d}/${f}`)
}
const read = (f) => readFileSync(join(SRC, f), 'utf8')

// file → how many times it names `'contextmenu'` (a listener, a guard on a menu of ours, a raised event), and why none acts at once
const ALLOWED = {
  'content/content.js': [
    6, // native emote menu, wrapper emote menu, stack emote menu, message menu, username colour picker, the menu's own guard
    'every one opens a menu or the colour picker (a chooser, nothing applied until you pick)',
  ],
  'content/youtube-content.js': [1, 'the youtube emote menu'],
  'content/heatsync-button.js': [3, 'the H button opens heatsync.org (no change to anything), two picker emote menus'],
  'content/popup.js': [1, "the extension popup's error counter: right-click clears the list it shows, nothing in chat"],
  'multichat/input.js': [2, 'the emote / emoji menu, the user / row menu'],
  'multichat/main-messages.js': [2, 'the row menu and its dismiss'],
  'multichat/main-overlay.js': [
    1,
    'the tab menu (clears the tab dot only when a dot is lit, otherwise opens the menu)',
  ],
  'multichat/notifs.js': [1, 'a toast: right-click dismisses it, a convention of every toast and chip'],
  'multichat/ctx-menu.js': [3, 'a menu shutting itself and the one under it'],
  'multichat/row-mode.js': [3, 'the long-press that raises the same row menu'],
  'content/page-menu.js': [1, 'the page menu keeps the browser menu off itself'],
}

describe('every contextmenu listener opens a menu or is named', () => {
  test('the list matches the code', () => {
    const seen = {}
    for (const f of files) {
      const n = (read(f).match(/'contextmenu'/g) || []).length
      if (n) seen[f] = n
    }
    const named = Object.fromEntries(Object.entries(ALLOWED).map(([f, [n]]) => [f, n]))
    expect(seen).toEqual(named)
  })
})

describe('a page emote right-click opens the page menu', () => {
  test('twitch and kick: native, wrapper and stack emotes', () => {
    const src = read('content/content.js')
    for (const marker of ["'native-twitch-block-contextmenu'", "'emote-contextmenu'"]) {
      const end = src.indexOf(marker)
      const start = src.lastIndexOf("'contextmenu'", end)
      const body = src.slice(start, end)
      expect(body).toMatch(/hsPageMenu\(|openPageEmoteMenu\(/)
      expect(body).not.toMatch(/safeSendMessage|storage\.local\.set|removeOwnedEmote|blockedEmotes\.(add|delete)/)
    }
    const stackStart = src.indexOf("if (!hsGateOn('right-click-block')) return")
    const stackBody = src.slice(stackStart, src.indexOf('{ capture: true, signal },', stackStart))
    expect(stackBody).toContain('openPageEmoteMenu(e, wrapper')
    expect(stackBody).not.toMatch(/safeSendMessage|blockedEmotes\.(add|delete)/)
  })

  test('youtube: the block is a row, the handler only opens the menu', () => {
    const src = read('content/youtube-content.js')
    const start = src.indexOf("'contextmenu',", src.indexOf('Right-click menu on YT emotes'))
    const handler = src.slice(start, src.indexOf('{ capture: true, signal },', start))
    expect(handler).toContain('hsPageMenu(')
    expect(handler.indexOf('const toggle')).toBeGreaterThan(-1)
    expect(handler.indexOf('hsPageMenu(')).toBeGreaterThan(handler.indexOf('const toggle'))
    expect(handler).toContain('fn: toggle')
  })

  test('the page menu is in the content.js and youtube bundles', () => {
    const build = readFileSync(join(import.meta.dir, '..', 'build.js'), 'utf8')
    expect(build.match(/'content\/page-menu\.js'/g)?.length).toBe(2)
  })
})
