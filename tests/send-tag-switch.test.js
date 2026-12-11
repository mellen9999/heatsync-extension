// 12-06: the [TKY] tag in the composer is the switch for each leg. A click on a letter flips that leg for this
// tab and saves it (the same sendTargets the edit-channel form writes); an off leg reads lower case; youtube
// is off until chosen; the last leg on cannot be turned off; the box keeps focus (mousedown is not let through).
// updateSendTag (send-tag.js) runs against send-targets.js, never re-implemented.
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Window } from 'happy-dom'

const read = (...p) => readFileSync(join(import.meta.dir, '..', 'src', ...p), 'utf8')
const INPUT = read('multichat', 'input.js')
const TARGETS = read('multichat', 'send-targets.js')
const UPDATE = read('multichat', 'send-tag.js')

let win
let saved
let cfg
function rig(channel) {
  win = new Window()
  const d = win.document
  d.body.innerHTML = '<span id="hs-mc-send-tag" hidden></span>'
  cfg = { channels: [channel] }
  saved = 0
  const make = new Function(
    'document',
    'config',
    'quoteState',
    't',
    'legsSkipFor',
    'saveConfig',
    'updateSendStrip',
    'sendStripTab',
    `${TARGETS}\nvar currentTab = ${JSON.stringify(channel.id)}\n${UPDATE}\nreturn { updateSendTag }`,
  )
  const api = make(
    d,
    cfg,
    null,
    (k, a) => (a ? `${k}:${a.join(',')}` : k),
    () => new Set(),
    () => {
      saved++
    },
    () => {}, // the strip of a tab with extra channels: none here
    () => null,
  )
  api.updateSendTag()
  const tag = d.getElementById('hs-mc-send-tag')
  const click = (leg) =>
    tag.querySelector(`[data-leg="${leg}"]`).dispatchEvent(new win.MouseEvent('click', { bubbles: true }))
  return { tag, click, text: () => tag.textContent, hidden: () => tag.hidden }
}

const TKY = { id: 'c', twitch: 'c', kick: 'ck', youtube: 'https://www.youtube.com/@c' }
afterEach(() => win?.close())
beforeEach(() => {})

describe('the send tag is the switch', () => {
  test('an untouched tab sends to one leg: [Tky], twitch only', () => {
    expect(rig({ ...TKY }).text()).toBe('[Tky]')
  })

  test('a click on k adds kick (twitch stays), then y; the first click writes every leg out and saves', () => {
    const r = rig({ ...TKY })
    r.click('kick')
    expect(r.text()).toBe('[TKy]')
    expect(cfg.channels[0].sendTargets).toEqual({ twitch: true, kick: true, youtube: false })
    expect(saved).toBe(1)
    r.click('youtube')
    expect(r.text()).toBe('[TKY]')
    expect(cfg.channels[0].sendTargets).toEqual({ twitch: true, kick: true, youtube: true })
    r.click('youtube')
    expect(r.text()).toBe('[TKy]')
    expect(saved).toBe(3)
  })

  test('turning twitch off on an untouched tab is the last leg: nothing changes, nothing saved', () => {
    const r = rig({ ...TKY })
    r.click('twitch')
    expect(r.text()).toBe('[Tky]')
    expect(saved).toBe(0)
  })

  test('the last leg on stays on: nothing changes, nothing saved', () => {
    const r = rig({ id: 'c', twitch: 'c', kick: 'ck', sendTargets: { twitch: true, kick: true } })
    r.click('twitch')
    expect(r.text()).toBe('[tK]')
    r.click('kick')
    expect(r.text()).toBe('[tK]')
    expect(saved).toBe(1)
  })

  test('a hand-set tab keeps what it has: youtube stays on where it was chosen', () => {
    expect(rig({ ...TKY, sendTargets: { twitch: true, kick: false, youtube: true } }).text()).toBe('[TkY]')
  })

  test('a tab with one platform shows no tag', () => {
    expect(rig({ id: 'c', twitch: 'c' }).hidden()).toBe(true)
  })

  test('mousedown on a letter is held back so the composer keeps focus', () => {
    const r = rig({ ...TKY })
    const e = new win.MouseEvent('mousedown', { bubbles: true, cancelable: true })
    r.tag.querySelector('[data-leg="kick"]').dispatchEvent(e)
    expect(e.defaultPrevented).toBe(true)
  })

  test("each letter's title says what it is and whether it is on", () => {
    const r = rig({ ...TKY })
    expect(r.tag.querySelector('[data-leg="youtube"]').title).toBe('mc_cfg_send_to_title:youtube,mc_cm_off')
    expect(r.tag.querySelector('[data-leg="twitch"]').title).toBe('mc_cfg_send_to_title:twitch,mc_cm_on')
  })
})

describe('the sources keep the rules', () => {
  test("the site's relay ask (yt:relay_send) never falls back to the api route: the server already tried it", () => {
    expect(read('background', '05-ws.js')).not.toContain('sendYoutubeViaApi')
  })
  test('a reply sends to the platform of the line it answers, for every platform (one rule, no youtube special case)', () => {
    expect(INPUT).not.toContain('replyOnYt')
    expect(INPUT).toContain("const answeredLeg = only ? '' : replyLegOf(replyState)")
  })
})
