// What a side or top dock does to the youtube and kick player, found on the real hosts 12-13:
//  - youtube's #player-container-inner keeps the 16:9 box as padding-top and the sizing code writes its
//    height as well, so it was twice the player tall: the column scrolled a whole player, its scrollbar
//    cropped 7px off each side of the video, and the wheel over the video moved it out of sight
//  - fullscreen kept the px sizes worked out for the room beside the panel (black band right + bottom)
//  - theatre on the left: the row was a panel wider than the window (sideways scroll) and the title row
//    sat under the panel; theatre on either side showed a sliver of the related column
//  - chat on top: the bar youtube keeps above the player was not counted, the player ran past the bottom
// scripts/render/dock-fit.ts drives the youtube half in a real browser; this holds the rules in place.

import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const ROOT = join(import.meta.dir, '..', 'src', 'multichat')
const CSS = readFileSync(join(ROOT, 'styles', '17-platform-position.css'), 'utf8')
const POS = readFileSync(join(ROOT, 'chat-position.js'), 'utf8')
const HOST = readFileSync(join(ROOT, 'youtube-host.js'), 'utf8')

/** the declarations of the one rule whose selector list contains `sel` */
const rule = (sel) => {
  const at = CSS.indexOf(sel)
  expect(at).toBeGreaterThan(-1)
  const open = CSS.indexOf('{', at)
  return CSS.slice(open, CSS.indexOf('}', open))
}

describe('youtube docks', () => {
  test('the player box keeps one height: border-box on #player-container-inner, every dock, not fullscreen', () => {
    const sel =
      'body:not(.hs-player-safe).hs-platform-yt:not(.hs-offline):is(.hs-chat-right, .hs-chat-left, .hs-chat-top, .hs-chat-bottom) ytd-watch-flexy:not([fullscreen]) #player-container-inner'
    expect(rule(sel)).toContain('box-sizing: border-box !important')
  })

  test('fullscreen takes our player sizes off, and its flip puts them back', () => {
    const at = POS.indexOf(
      "document.body.classList.contains('hs-offline') || document.querySelector('ytd-watch-flexy[fullscreen]')",
    )
    expect(at).toBeGreaterThan(-1)
    expect(POS.slice(at, at + 700)).toContain('e.style.removeProperty(p)')
    expect(HOST).toContain("flexy.hasAttribute('fullscreen')")
    expect(HOST.slice(HOST.indexOf('function watchYtLayoutAttrs'))).toContain('applyPlatformPositionOverrides()')
  })

  test('theatre on the left: the row fits the window, the title row starts after the panel', () => {
    const left =
      'body:not(.hs-player-safe).hs-platform-yt.hs-mode-theatre.hs-chat-left ytd-watch-flexy[theater] #full-bleed-container'
    expect(rule(left)).toContain('box-sizing: border-box !important')
    const cols = rule('.hs-chat-left ytd-watch-flexy[theater] #columns {')
    expect(cols).toContain('padding-left: var(--hs-chat-w, 340px) !important')
    expect(cols).toContain('justify-content: flex-start !important')
  })

  test('theatre on a side dock: the related column makes no sliver beside the title row, unless the strip is on', () => {
    const sel = ':not(.hs-yt-suggestions):is(.hs-chat-left, .hs-chat-right) ytd-watch-flexy[theater] #secondary {'
    expect(rule(sel)).toContain('display: none !important')
  })

  test('chat on top: the bar youtube keeps above the player is counted, since the page pushes it down under the panel', () => {
    expect(POS).toContain(
      "'yt:masthead',\n              'bar',\n              Math.round(document.querySelector('#masthead-container')",
    )
    expect(CSS).toContain('top: calc(var(--hs-chat-h, 35vh) + 5px) !important')
  })
})
