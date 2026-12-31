// Where a line goes is shown ONE way: a square `[T] [K] [Y]` chip per leg at the composer's left edge, on the box's own
// line (the desktop app's chips), for every tab whose send has two or more legs (several channels, or one channel on
// several platforms). On = reverse video (white behind black), off = dim, the weight never changes. A click switches
// that leg for this tab and saves it (the same sendTargets the edit-channel form writes); an untouched tab sends to one
// leg; the last leg on cannot be turned off; the box keeps focus (mousedown and pointerdown are not let through). No
// channel names in the chips: each one's title has the full words. There is no separate letters tag and no row above
// the box. send-strip.js runs against send-targets.js and tab-legs.js, never re-implemented.
import { afterEach, describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Window } from 'happy-dom'
import { platformMark, platformMarkInner } from '../src/lib/palette.js'

const ml = (...p) => readFileSync(join(import.meta.dir, '..', 'src', 'multichat', ...p), 'utf8')
const BAR = ml('input.js')
const CSS = ml('styles', '11-input-composer.css')

let win
let saved
let cfg
let toasts
function rig(channel, { skip = new Set(), reply = null, ytOff = false } = {}) {
  win = new Window()
  const d = win.document
  d.body.innerHTML = '<span id="hs-mc-send-strip" hidden></span>'
  cfg = { channels: [channel] }
  saved = 0
  toasts = []
  const make = new Function(
    'hsTabLegs',
    'document',
    'config',
    'currentTab',
    'quoteState',
    'replyState',
    't',
    'legsSkipFor',
    'saveConfig',
    'updateInputPlaceholder',
    'showToast',
    'HsNotifs',
    'ytLegIsOff',
    'platformMark',
    'platformMarkInner',
    `${ml('send-targets.js')}\n${ml('tab-legs.js')}\n${ml('send-strip.js')}\nreturn { updateSendStrip, sendStripPlaceholder, sendStripKey, sendStripTab }`,
  )
  const api = make(
    globalThis.hsTabLegs,
    d,
    cfg,
    channel.id,
    null,
    reply,
    (k, a) => (a ? `${k}:${a.join(',')}` : k),
    () => skip,
    () => {
      saved++
    },
    () => api.updateSendStrip(),
    (m) => toasts.push(m),
    { emit: () => {} },
    () => ytOff,
    platformMark,
    platformMarkInner,
  )
  api.updateSendStrip()
  const host = d.getElementById('hs-mc-send-strip')
  const chip = (leg) => host.querySelector(`[data-leg="${leg}"]`)
  const click = (leg, mods = {}) => chip(leg).dispatchEvent(new win.MouseEvent('click', { bubbles: true, ...mods }))
  const add = (leg) => click(leg, { ctrlKey: true })
  const text = () =>
    [...host.children].map((b) => `${b.dataset.tile}${b.classList.contains('is-on') ? '*' : ''}`).join(' ')
  return { host, chip, click, add, text, api }
}

const TKY = { id: 'c', twitch: 'c', kick: 'ck', youtube: 'https://www.youtube.com/@c' }
afterEach(() => win?.close())

describe('the chips are the switch', () => {
  test('an untouched tab sends to one leg: [T]* [K] [Y], twitch only', () => {
    expect(rig({ ...TKY }).text()).toBe('[T]* [K] [Y]')
  })

  test('a tab of one channel on twitch + kick (no extras) gets the same chips, no letters tag', () => {
    const r = rig({ id: 'c', twitch: 'c', kick: 'c' })
    expect(r.text()).toBe('[T]* [K]')
    expect(win.document.getElementById('hs-mc-send-tag')).toBeNull()
    expect(BAR).not.toContain('hs-mc-send-tag')
    expect(BAR).toContain('id="hs-mc-send-strip"')
  })

  test('ctrl+click on K adds kick (twitch stays), then Y; the first one writes every leg out and saves', () => {
    const r = rig({ ...TKY })
    r.add('kick')
    expect(r.text()).toBe('[T]* [K]* [Y]')
    expect(cfg.channels[0].sendTargets).toEqual({ twitch: true, kick: true, youtube: false })
    expect(saved).toBe(1)
    r.add('youtube')
    expect(r.text()).toBe('[T]* [K]* [Y]*')
    expect(cfg.channels[0].sendTargets).toEqual({ twitch: true, kick: true, youtube: true })
    r.add('youtube')
    expect(r.text()).toBe('[T]* [K]* [Y]')
    expect(saved).toBe(3)
  })

  test('the last leg on stays on: ctrl+click on it says so, nothing changes, nothing saved', () => {
    const r = rig({ ...TKY })
    r.add('twitch')
    expect(r.text()).toBe('[T]* [K] [Y]')
    expect(saved).toBe(0)
    expect(toasts).toEqual(['mc_send_one_stays'])
  })

  test('a hand-set tab keeps what it has: youtube stays on where it was chosen', () => {
    expect(rig({ ...TKY, sendTargets: { twitch: true, kick: false, youtube: true } }).text()).toBe('[T]* [K] [Y]*')
  })

  test('a tab with one platform and no extras shows no chips', () => {
    const r = rig({ id: 'c', twitch: 'c' })
    expect(r.host.hidden).toBe(true)
    expect(r.api.sendStripPlaceholder(cfg.channels[0])).toBe('')
  })

  test('two twitch channels wear [T1] [T2]; the second is off until chosen', () => {
    expect(rig({ id: 'c', twitch: 'a', more: [{ twitch: 'b' }] }).text()).toBe('[T1]* [T2]')
  })

  test('the box keeps focus: mousedown and pointerdown on a chip are held back', () => {
    const r = rig({ ...TKY })
    for (const type of ['mousedown', 'pointerdown']) {
      const e = new win.Event(type, { bubbles: true, cancelable: true })
      r.chip('kick').dispatchEvent(e)
      expect(e.defaultPrevented).toBe(true)
    }
  })

  test('a channel you are not linked on asks to be linked, and never switches', () => {
    const r = rig({ ...TKY }, { skip: new Set(['kick']) })
    expect(r.chip('kick').classList.contains('is-unlinked')).toBe(true)
    r.click('kick')
    expect(saved).toBe(0)
  })
})

describe('the chips carry the words, not names', () => {
  test('a chip is its tile and nothing else; its title and aria-label are the full words, platform:channel and the key', () => {
    const r = rig({ ...TKY })
    expect([...r.host.children].map((b) => b.dataset.tile).join('')).toBe('[T][K][Y]')
    expect(r.chip('twitch').title).toBe('mc_send_chip_here_only:twitch:c')
    expect(r.chip('kick').title).toBe('mc_send_chip_here_off:kick:ck,2')
    expect(r.chip('kick').getAttribute('aria-label')).toBe(r.chip('kick').title)
    r.add('kick')
    expect(r.chip('kick').title).toBe('mc_send_chip_here_on:kick:ck,2')
  })

  test('the platform rides on data-platform, never a colour class', () => {
    const r = rig({ ...TKY })
    expect([...r.host.children].map((b) => b.dataset.platform)).toEqual(['twitch', 'kick', 'youtube'])
    expect(r.host.innerHTML).not.toMatch(/hs-mc-pb-/)
  })

  test('the box says where the line goes', () => {
    const r = rig({ ...TKY })
    expect(r.api.sendStripPlaceholder(cfg.channels[0])).toBe('mc_ph_send_to:c')
    r.add('kick')
    expect(r.api.sendStripPlaceholder(cfg.channels[0])).toBe('mc_ph_send_to_many:2,c, ck')
  })

  test('alt+shift+2 switches the second chip, from the box or a chip', () => {
    const r = rig({ ...TKY })
    const e = { altKey: true, shiftKey: true, ctrlKey: false, metaKey: false, isComposing: false, code: 'Digit2' }
    expect(r.api.sendStripKey(e)).toBe(true)
    expect(r.text()).toBe('[T]* [K]* [Y]')
  })
})

describe('a plain click sends to that chat alone; ctrl or shift adds', () => {
  test('a plain click on K switches to kick alone: twitch goes off, saved once, aria-pressed follows', () => {
    const r = rig({ ...TKY })
    r.click('kick')
    expect(r.text()).toBe('[T] [K]* [Y]')
    expect(cfg.channels[0].sendTargets).toEqual({ twitch: false, kick: true, youtube: false })
    expect(saved).toBe(1)
    expect(['twitch', 'kick', 'youtube'].map((l) => r.chip(l).getAttribute('aria-pressed'))).toEqual([
      'false',
      'true',
      'false',
    ])
    r.click('youtube')
    expect(r.text()).toBe('[T] [K] [Y]*')
    expect(saved).toBe(2)
  })

  test('a plain click pops out two chats that were on: only the clicked one stays', () => {
    const r = rig({ ...TKY, sendTargets: { twitch: true, kick: true, youtube: false } })
    r.click('twitch')
    expect(r.text()).toBe('[T]* [K] [Y]')
    expect(cfg.channels[0].sendTargets).toEqual({ twitch: true, kick: false, youtube: false })
  })

  test('a plain click on the only chat on changes nothing, saves nothing, says nothing', () => {
    const r = rig({ ...TKY })
    r.click('twitch')
    expect(r.text()).toBe('[T]* [K] [Y]')
    expect(saved).toBe(0)
    expect(toasts).toEqual([])
  })

  test('ctrl+click, shift+click and meta+click add a second chat, and take one out again', () => {
    for (const mods of [{ ctrlKey: true }, { shiftKey: true }, { metaKey: true }]) {
      const r = rig({ ...TKY })
      r.click('kick', mods)
      expect(r.text()).toBe('[T]* [K]* [Y]')
      r.click('kick', mods)
      expect(r.text()).toBe('[T]* [K] [Y]')
    }
  })

  test('ctrl+click never leaves zero: the last one on stays, and says so', () => {
    const r = rig({ ...TKY })
    r.click('kick')
    r.click('kick', { shiftKey: true })
    expect(r.text()).toBe('[T] [K]* [Y]')
    expect(toasts).toEqual(['mc_send_one_stays'])
  })

  test('a struck chip behaves as it did: a plain click toggles it in beside the rest, no switch-alone', () => {
    const r = rig({ ...TKY }, { ytOff: true })
    r.click('youtube')
    expect(r.text()).toBe('[T]* [K] [Y]*')
    expect(cfg.channels[0].sendTargets).toEqual({ twitch: true, kick: false, youtube: true })
    // its words are the old ones too: a plain click does not promise "here only" on a struck chip
    expect(r.chip('youtube').title).toContain('mc_send_chip_on:youtube')
    const un = rig({ ...TKY }, { skip: new Set(['kick']) })
    un.click('kick')
    expect(saved).toBe(0)
    expect(un.text()).toBe('[T]* [K] [Y]')
  })

  test('the keys are the add path as before: alt+shift+2 adds, alt+t switches alone', () => {
    const r = rig({ ...TKY })
    const e = { altKey: true, shiftKey: true, ctrlKey: false, metaKey: false, isComposing: false, code: 'Digit2' }
    expect(r.api.sendStripKey(e)).toBe(true)
    expect(r.text()).toBe('[T]* [K]* [Y]')
    expect(r.api.sendStripKey({ altKey: true, code: 'KeyT' })).toBe(true)
    expect(r.text()).toBe('[T] [K]* [Y]')
  })

  test('the words say so in english: click here only, ctrl/shift+click add', () => {
    const en = JSON.parse(readFileSync(join(import.meta.dir, '..', 'src', '_locales', 'en', 'messages.json'), 'utf8'))
    expect(en.mc_send_chip_here_off.message).toContain('click: send here only · ctrl/shift+click: add')
    expect(en.mc_send_chip_here_on.message).toContain('click: send here only · ctrl/shift+click: remove')
    expect(en.mc_send_chip_here_only.message).toContain('ctrl/shift+click another to add')
  })
})

describe('the chips cost no row', () => {
  test('the chips sit in the bar before the box: no row of their own, no letters tag', () => {
    expect(BAR.indexOf('id="hs-mc-send-strip"')).toBeLessThan(BAR.indexOf('${inputHtml}'))
    expect(BAR).not.toMatch(/hs-mc-send-(tag|lead|note)/)
  })

  test('every chip is one width: the strip is equal columns, a chip centres its letters (a real browser measures it in the render check)', () => {
    const rule = CSS.match(/#hs-mc-send-strip \{[^}]*\}/)[0]
    expect(rule).toMatch(/display: grid/)
    expect(rule).toMatch(/grid-auto-flow: column/)
    expect(rule).toMatch(/grid-auto-columns: 1fr/)
    expect(rule).not.toMatch(/display: flex/)
    const chip = CSS.match(/\.hs-mc-send-chip \{[^}]*\}/)[0]
    expect(chip).toMatch(/justify-content: center/)
    expect(chip).not.toMatch(/(?<!min-)width:/)
  })

  test('one line that scrolls in its own span when six do not fit, square, 15px like the desktop app, never bold', () => {
    const rule = CSS.match(/#hs-mc-send-strip \{[^}]*\}/)[0]
    expect(rule).not.toMatch(/flex-wrap|flex: 1 0 100%/)
    expect(rule).toMatch(/overflow-x: auto/)
    expect(rule).toMatch(/font-size: var\(--hs-mc-base-size, 15px\)/)
    expect(CSS).not.toMatch(/\.hs-mc-send-(lead|note)|#hs-mc-send-tag/)
    const chips = CSS.split('\n')
      .filter((l) => /\.hs-mc-send-chip/.test(l))
      .join('\n')
    expect(chips).not.toMatch(/font-weight|border-radius: [1-9]/)
    expect(chips).toMatch(/\.hs-mc-send-chip\.is-on \{ background: var\(--hs-fg\); color: var\(--hs-bg\); \}/)
  })
})

describe('a chip is struck through while its line cannot go there', () => {
  const struck = (r, leg) =>
    r.chip(leg).classList.contains('is-unlinked') || r.chip(leg).classList.contains('is-off-air')
  const size = (r, leg) => {
    const b = r.chip(leg)
    return `${b.dataset.tile}|${b.className.replace(/ is-(unlinked|off-air)/g, '')}`
  }
  test('struck when unlinked, struck when youtube is not on air, plain when linked and live', () => {
    const live = rig({ ...TKY })
    expect(struck(live, 'youtube')).toBe(false)
    const unlinked = rig({ ...TKY }, { skip: new Set(['youtube']) })
    expect(unlinked.chip('youtube').classList.contains('is-unlinked')).toBe(true)
    const off = rig({ ...TKY }, { ytOff: true })
    expect(off.chip('youtube').classList.contains('is-off-air')).toBe(true)
    expect(off.chip('youtube').title).toContain('mc_social_yt_not_live')
    // only [Y] is ever struck for youtube's word: twitch and kick chats work with the stream off
    expect(struck(off, 'twitch') || struck(off, 'kick')).toBe(false)
  })
  test('the strike changes no size: the same tile and the same classes but the strike, and the rule is a decoration only', () => {
    const [a, b, c] = [
      rig({ ...TKY }),
      rig({ ...TKY }, { skip: new Set(['youtube']) }),
      rig({ ...TKY }, { ytOff: true }),
    ]
    expect(size(b, 'youtube')).toBe(size(a, 'youtube'))
    expect(size(c, 'youtube')).toBe(size(a, 'youtube'))
    const rule = CSS.match(/\.hs-mc-send-chip\.is-unlinked, \.hs-mc-send-chip\.is-off-air\s*\{([^}]*)\}/)
    expect(
      rule[1]
        .split(';')
        .map((d) => d.trim())
        .filter(Boolean),
    ).toEqual(['text-decoration: line-through'])
  })
  test("it is read from youtube's last word, set when that word comes (the poll), not per key", () => {
    const SOCIAL = ml('social.js')
    expect(ml('yt-leg-status.js')).toContain("return s === 'not-live' || s === 'ended'")
    expect(SOCIAL).toContain('ytLegSet(targetChannelId, msg.status)')
    expect(ml('yt-leg-status.js')).toContain('ytLegStatus.set(tabId, status)')
    // redrawn when the word flips, nowhere else: no listener of the strip's reads it on a typed key
    expect(SOCIAL).toContain('if (wasOff !== ytLegIsOff(targetChannelId)')
    expect(ml('send-strip.js')).not.toMatch(/ytLegStatus|keyup|'input'/)
  })
})
