// 12-06: the T K Y squares of the tab edit form (send to + show) are full colour. ON = a solid block of the platform's
// colour with a black capital letter; OFF = an outline of the same colour with the lower case letter, so youtube's
// white no longer reads the same on and off. The classes and letters come from channel-mgmt.js (real source, carved),
// the look from 13-platform-filter-picker.css (read as text: no layout engine here).
import { afterEach, describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Window } from 'happy-dom'

const SRC = join(import.meta.dir, '..', 'src', 'multichat')
const CHANNEL = readFileSync(join(SRC, 'channel-mgmt.js'), 'utf8')
const TARGETS = readFileSync(join(SRC, 'send-targets.js'), 'utf8')
const CSS = readFileSync(join(SRC, 'styles', '13-platform-filter-picker.css'), 'utf8')

const fn = (name) => {
  const start = CHANNEL.indexOf(`function ${name}(`)
  if (start === -1) throw new Error(`"${name}" not found`)
  return CHANNEL.slice(start, CHANNEL.indexOf('\n}\n', start) + 2)
}

let win
afterEach(() => win?.close())

function rows(channel, filter = { twitch: true, kick: true, youtube: true }) {
  win = new Window()
  const api = new Function(
    'document',
    't',
    'saveConfig',
    'legsSkipFor',
    'getPlatformFilter',
    'togglePlatformFilter',
    'renderMessages',
    `${TARGETS}\n${fn('makeSendTargetsRow')}\n${fn('makePlatformFilterRow')}\nreturn { makeSendTargetsRow, makePlatformFilterRow }`,
  )(
    win.document,
    (k) => k,
    () => {},
    () => new Set(),
    () => filter,
    () => {},
    () => {},
  )
  const squares = (row) => [...row.querySelectorAll('.hs-mc-st-btn')].map((b) => [b.className, b.textContent])
  return { api, squares, send: api.makeSendTargetsRow(channel), show: api.makePlatformFilterRow(channel) }
}

const TKY = { id: 'c', twitch: 'c', kick: 'ck', youtube: 'https://www.youtube.com/@c' }

describe('the tab edit squares', () => {
  test('send to: the leg a send reaches is a capital on a solid square, the others a lower case outline', () => {
    const r = rows({ ...TKY })
    expect(r.squares(r.send)).toEqual([
      ['hs-mc-st-btn hs-mc-st-twitch', 'T'],
      ['hs-mc-st-btn hs-mc-st-kick off', 'k'],
      ['hs-mc-st-btn hs-mc-st-youtube off', 'y'],
    ])
  })

  test('a click flips the square: the capital and the solid fill follow the choice', () => {
    const r = rows({ ...TKY })
    r.send.querySelector('.hs-mc-st-youtube').click()
    expect(r.squares(r.send).map((s) => s[1])).toEqual(['T', 'k', 'Y'])
    expect(r.send.querySelector('.hs-mc-st-youtube').classList.contains('off')).toBe(false)
  })

  test('show: the same squares, from the tab filter', () => {
    const r = rows({ ...TKY }, { twitch: true, kick: false, youtube: true })
    expect(r.squares(r.show)).toEqual([
      ['hs-mc-st-btn hs-mc-st-twitch', 'T'],
      ['hs-mc-st-btn hs-mc-st-kick off', 'k'],
      ['hs-mc-st-btn hs-mc-st-youtube', 'Y'],
    ])
  })
})

describe('the squares are drawn in full colour', () => {
  const rule = (sel) => {
    const at = CSS.indexOf(`${sel} {`)
    if (at === -1) throw new Error(`no rule for ${sel}`)
    return CSS.slice(at, CSS.indexOf('}', at))
  }

  test('on: the platform colour as fill and border, a black glyph', () => {
    const on = rule('.hs-mc-st-btn')
    expect(on).toContain('background: var(--st) !important')
    expect(on).toContain('border-color: var(--st) !important')
    expect(on).toContain('color: var(--hs-bg) !important')
    for (const p of ['twitch', 'kick', 'youtube'])
      expect(rule(`.hs-mc-st-btn.hs-mc-st-${p}`)).toContain(`--st: var(--hs-plat-${p})`)
  })

  test('off: transparent, the glyph and the border in the platform colour (never a shared gray or white)', () => {
    const off = rule('.hs-mc-st-btn.off')
    expect(off).toContain('background: transparent !important')
    expect(off).toContain('color: var(--st) !important')
    expect(off).not.toContain('--hs-border')
  })

  test('hover and active: white block, black text, on or off', () => {
    const at = CSS.indexOf('.hs-mc-st-btn:hover')
    const hover = CSS.slice(at, CSS.indexOf('}', at))
    expect(hover).toContain('.hs-mc-st-btn.off:active')
    expect(hover).toContain('background: var(--hs-fg) !important')
    expect(hover).toContain('color: var(--hs-bg) !important')
  })

  test('square corners, no gradients, no rounding', () => {
    const block = CSS.slice(CSS.indexOf('.hs-mc-st-btn {'), CSS.indexOf('Emote picker panel'))
    expect(block).not.toMatch(/border-radius|gradient|box-shadow/)
  })
})
