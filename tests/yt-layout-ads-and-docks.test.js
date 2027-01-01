// Two youtube layout holds, found on real live pages in a headless chromium (1.7.235 and main alike):
//  1. an ad on a livestream took ytp-live off the time display, so a shown panel read "not live" for the
//     ad's whole length: hs-offline on, youtube's chat back, the layout jumped twice around every ad
//     on a stream with no chat flowing yet
//  2. a top/bottom dock in theatre left the player box at the row's left edge with a black slab beside it

import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const read = (...p) => readFileSync(join(import.meta.dir, '..', 'src', 'multichat', ...p), 'utf8')
const storage = read('main-storage.js')
const css = read('styles', '17-platform-position.css')

// the real decision, carved out of checkYtLive and run against a fake page
const start = storage.indexOf('      const ytPlayerLive =')
const decision = storage.slice(start, storage.indexOf('const liveChatFramePresent', start))
const live = ({ timeLive = false, ad = false, panelUp = true } = {}) =>
  new Function('document', `${decision}; return ytPlayerLive`)({
    querySelector: (sel) =>
      sel === '#movie_player .ytp-time-display.ytp-live' ? timeLive : sel === '#movie_player.ad-showing' ? ad : null,
    body: { classList: { contains: (c) => c === 'hs-offline' && !panelUp } },
  })

describe('an ad does not flip the panel off', () => {
  test('a live time display says live, ad or not', () => {
    expect(live({ timeLive: true, panelUp: false })).toBe(true)
    expect(live({ timeLive: true, ad: true })).toBe(true)
  })

  test('during an ad the panel keeps what it was doing', () => {
    expect(live({ ad: true, panelUp: true })).toBe(true) // shown stays shown
    expect(live({ ad: true, panelUp: false })).toBe(false) // down stays down: an ad proves nothing about a past stream
  })

  test('no ad, no ytp-live: not live', () => {
    expect(live({ panelUp: true })).toBe(false)
  })

  test('it runs before hs-offline is toggled from the same tick', () => {
    expect(start).toBeGreaterThan(0)
    expect(start).toBeLessThan(storage.indexOf("document.body.classList.toggle('hs-offline', !showYtChat)"))
  })
})

describe('a top or bottom dock in theatre centres the player', () => {
  const rule = css.match(
    /^.*hs-chat-top, \.hs-chat-bottom\)\.hs-mode-theatre ytd-watch-flexy\[theater\]:not\(\[fullscreen\]\) #player-container \{[^}]*\}/m,
  )

  test('the rule exists, is gated on the panel being up and leaves fullscreen to youtube', () => {
    expect(rule).not.toBeNull()
    expect(rule[0]).toContain(':not(.hs-offline)')
    expect(rule[0]).toContain('hs-platform-yt')
  })

  test('it centres with left/right 0 and auto margins, never a transform', () => {
    const body = rule[0].slice(rule[0].indexOf('{'))
    expect(body).toContain('left: 0 !important')
    expect(body).toContain('right: 0 !important')
    expect(body).toContain('margin-inline: auto !important')
    expect(body).not.toContain('transform')
  })
})
