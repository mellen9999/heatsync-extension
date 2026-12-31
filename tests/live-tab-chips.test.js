// The live tab (the page's own channel, no saved entry) draws a chip for every chat it reads lines from, the same rule as a
// saved tab: reads => chip. A chat it can only read (a send from the live tab goes to the page's own chat, or through the
// saved twin's choice) is struck and says "read only here"; a plain click on it switches nothing. send-strip.js runs
// against send-targets.js and tab-legs.js, never re-implemented.
import { afterEach, describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Window } from 'happy-dom'
import { platformMark, platformMarkInner } from '../src/lib/palette.js'

const ml = (...p) => readFileSync(join(import.meta.dir, '..', 'src', 'multichat', ...p), 'utf8')
let win
let toasts
let saved
let cfg

function rig({
  host = 'twitch',
  channels = [],
  names = { twitch: 'c', kick: 'c', youtube: '' },
  kickRows = 0,
  ytRows = 0,
  ytOff = false,
} = {}) {
  win = new Window()
  const d = win.document
  d.body.innerHTML = '<span id="hs-mc-send-strip" hidden></span>'
  cfg = { channels }
  toasts = []
  saved = 0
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
    'hostPlatform',
    'getLivePlatformNames',
    'getLiveChannel',
    'irc',
    'kickChat',
    'channelYtMessages',
    'youtubeLinks',
    `${ml('send-targets.js')}\n${ml('tab-legs.js')}\n${ml('send-strip.js')}\nreturn { updateSendStrip }`,
  )
  const rows = (n) => Array.from({ length: n }, () => ({}))
  const api = make(
    globalThis.hsTabLegs,
    d,
    cfg,
    'live',
    null,
    null,
    (k, a) => (a ? `${k}:${a.join(',')}` : k),
    () => new Set(),
    () => {
      saved++
    },
    () => api.updateSendStrip(),
    (m) => toasts.push(m),
    { emit: () => {} },
    () => ytOff,
    platformMark,
    platformMarkInner,
    host,
    () => names,
    () => names.twitch || names.kick,
    { getTail: () => rows(host === 'twitch' ? 1 : 1) },
    { getTail: () => rows(kickRows) },
    new Map(ytRows ? [['__live_yt_auto__', rows(ytRows)]] : []),
    new Map(ytRows ? [['__live_yt_auto__', { channelName: 'cyt' }]] : []),
  )
  api.updateSendStrip()
  const el = d.getElementById('hs-mc-send-strip')
  const chip = (leg) => el.querySelector(`[data-leg="${leg}"]`)
  const text = () =>
    [...el.children]
      .map(
        (b) =>
          `${b.dataset.tile}${b.classList.contains('is-on') ? '*' : ''}${b.classList.contains('is-read-only') ? '~' : ''}`,
      )
      .join(' ')
  const click = (leg) => chip(leg).dispatchEvent(new win.MouseEvent('click', { bubbles: true }))
  return { el, chip, text, click }
}

afterEach(() => win?.close())

describe('the live tab shows a chip for every chat it reads', () => {
  test('a twitch page that only reads twitch shows none', () => {
    expect(rig().el.hidden).toBe(true)
  })

  test('a youtube chat that has said something gets a chip: the page twitch one is on, youtube is read only', () => {
    const r = rig({ ytRows: 3 })
    expect(r.text()).toBe('[T]* [Y]~')
    expect(r.chip('youtube').title).toBe('mc_send_chip_read_only:youtube:cyt')
    expect(r.chip('youtube').classList.contains('is-read-only')).toBe(true)
  })

  test('kick that has said something joins it; a kick room that has said nothing does not', () => {
    expect(rig({ kickRows: 2 }).text()).toBe('[T]* [K]~')
    expect(rig({ kickRows: 0 }).el.hidden).toBe(true)
  })

  test('a youtube chat that is not on air keeps saying so first', () => {
    const r = rig({ ytRows: 1, ytOff: true })
    expect(r.chip('youtube').title).toBe('mc_social_yt_not_live · mc_send_chip_read_only:youtube:cyt')
    expect(r.chip('youtube').classList.contains('is-off-air')).toBe(true)
  })

  test('a click on a read only chip switches nothing, saves nothing and says why', () => {
    const r = rig({ ytRows: 1, kickRows: 1 })
    expect(r.text()).toBe('[T]* [K]~ [Y]~')
    r.click('youtube')
    expect(r.text()).toBe('[T]* [K]~ [Y]~')
    expect(saved).toBe(0)
    expect(toasts).toEqual(['mc_send_chip_read_only:youtube:cyt'])
  })

  test('a saved twin keeps its own chips and choice; a youtube chat it lacks is added read only', () => {
    const twin = { id: 'c', twitch: 'c', kick: 'c', sendTargets: { twitch: true, kick: true } }
    const r = rig({ channels: [twin], ytRows: 2 })
    expect(r.text()).toBe('[T]* [K]* [Y]~')
    r.click('kick')
    expect(cfg.channels[0].sendTargets).toEqual({ twitch: false, kick: true, youtube: false })
    expect(saved).toBe(1)
  })

  test('a saved twin that holds youtube shows no second youtube chip', () => {
    const twin = { id: 'c', twitch: 'c', youtube: 'https://www.youtube.com/@cyt' }
    expect(rig({ channels: [twin], ytRows: 2 }).text()).toBe('[T]* [Y]')
  })

  test('a saved twin without kick gets the kick chat the page reads as a read only chip', () => {
    const twin = { id: 'c', twitch: 'c', youtube: 'https://www.youtube.com/@cyt' }
    expect(rig({ channels: [twin], kickRows: 2 }).text()).toBe('[T]* [Y] [K]~')
  })

  test('a youtube page with a twitch override reads two chats: youtube is the page, twitch read only', () => {
    const r = rig({ host: 'yt', names: { twitch: 'c', kick: '', youtube: '' }, ytRows: 1 })
    expect(r.text()).toBe('[T]~ [Y]*')
  })
})
