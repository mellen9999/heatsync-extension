/**
 * Kick keeps <video>s it never shows: its ad player sits on every channel page, live or offline
 * (display:none, and from 12-14 on an offline channel drawn at banner height inside an opacity-0
 * overlay: a box and nothing to see), and in-page nav leaves the old page's player in a hidden copy. "Any <video> on the
 * page" read every offline kick channel as live within seconds (live dot lit, channel added to
 * the live set every 10s, 11-16), and the player guard measured a hidden video instead of the
 * one on screen. Runs the real shownVideo and playerEl from src/multichat/player-guard.js and
 * the real checkKickLive from src/multichat/main-storage.js.
 */
import { afterEach, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Window } from 'happy-dom'
import { kickPageKind } from '../src/lib/reserved-paths.js'

const read = (f) => readFileSync(join(import.meta.dir, '..', 'src', 'multichat', f), 'utf8')
const carve = (src, head, end) => {
  const s = src.indexOf(head)
  if (s === -1) throw new Error(`not found: ${head}`)
  return src.slice(s, src.indexOf(end, s) + end.length)
}
const GUARD = read('player-guard.js')
const STORAGE = read('main-storage.js')

let win
afterEach(() => win?.happyDOM.close())

/** A kick channel page: hidden ad player first in the DOM, then the page's own player, then the panel. */
function kickPage({ player, drawnAd = false, path = '/somechannel' }) {
  win = new Window()
  const document = win.document
  // happy-dom does no layout, so it has no checkVisibility: this answers the question the browser
  // does, from inline styles up the chain (not rendered, fully transparent). visibility is not asked: see shownVideo
  win.HTMLElement.prototype.checkVisibility = function () {
    for (let e = this; e; e = e.parentElement) {
      const css = (n) => e.style?.getPropertyValue(n)
      if (css('display') === 'none' || css('opacity') === '0') return false
    }
    return true
  }
  document.body.innerHTML = `
    <div style="display: none;"><div class="ad"><video src="https://static.kick.com/ads/black_2s.mp4"></video></div></div>
    ${drawnAd ? '<div id="frame" style="height: 134px; overflow-y: hidden;"><div class="absolute inset-0 z-[250] bg-black pointer-events-none opacity-0 overlay" style="opacity: 0;"><video id="ad" class="absolute inset-0 size-full object-contain"></video></div></div>' : ''}
    <div id="page"><div class="player">${player ? '<video id="live"></video>' : '<img alt="offline">'}</div></div>
    <div id="hs-mc-container"><div class="hs-mc-tab" data-tab="live"></div><div class="hs-mc-media"><video id="embed"></video></div></div>`
  const live = new Set()
  const api = new Function(
    'document',
    'tabBarElement',
    'getCurrentChannel',
    'liveChannelSet',
    'liveKey',
    'kickPageKind',
    'location',
    `let kickLiveFound = false
     ${carve(GUARD, 'function shownVideo(', '\n}\n')}
     ${carve(GUARD, 'function playerEl(', '\n}\n')}
     ${carve(STORAGE, 'function checkKickLive(', '\n    }\n')}
     return { shownVideo, playerEl, checkKickLive, found: () => kickLiveFound }`,
  )(
    document,
    document.getElementById('hs-mc-container'),
    () => 'SomeChannel',
    live,
    (p, c) => `${p}/${c}`,
    kickPageKind,
    { pathname: path },
  )
  return { document, api, live, dot: () => document.querySelector('[data-tab="live"]').dataset.live }
}

test('an offline channel with only the hidden ad player reads offline', () => {
  const k = kickPage({ player: false })
  k.api.checkKickLive()
  expect(k.dot()).toBe('false')
  expect([...k.live]).toEqual([])
  expect(k.api.found()).toBe(false)
})

test('a live channel reads live from the player on screen', () => {
  const k = kickPage({ player: true })
  k.api.checkKickLive()
  expect(k.dot()).toBe('true')
  expect([...k.live]).toEqual(['kick/somechannel'])
  expect(k.api.found()).toBe(true)
})

test('the panel own media embeds never count as the page player', () => {
  const k = kickPage({ player: false })
  expect(k.api.shownVideo()).toBe(null)
})

test('a page kick hid on in-page nav keeps its player, which no longer counts', () => {
  const k = kickPage({ player: true })
  k.document.getElementById('page').setAttribute('style', 'display: none !important;')
  k.api.checkKickLive()
  expect(k.dot()).toBe('false')
})

test('the player guard measures the player on screen, not the hidden ad player before it', () => {
  const k = kickPage({ player: true })
  expect(k.api.playerEl()).toBe(k.document.querySelector('#page .player'))
})

// kick, 12-14: an offline channel reached in-page draws its ad player in the 134px banner frame,
// inside an opacity-0 overlay. It has a box; nobody sees it. Read live by the e2e for 3 nights.
test('an offline channel whose ad player is drawn but fully transparent reads offline', () => {
  const k = kickPage({ player: false, drawnAd: true })
  k.api.checkKickLive()
  expect(k.api.shownVideo()).toBe(null)
  expect(k.dot()).toBe('false')
  expect([...k.live]).toEqual([])
  expect(k.api.found()).toBe(false)
})

// kick, measured 12-15: the live player is drawn at full opacity from its first frame, with no source
// and readyState 0 until the stream attaches (~1.5s in); the ad shell is the same empty video but
// transparent. Keying on "has a source" would flash a live channel offline for those seconds.
test('a live channel still reads live with the transparent ad player drawn beside its player, also while its own video is still empty', () => {
  const k = kickPage({ player: true, drawnAd: true })
  k.api.checkKickLive()
  expect(k.api.shownVideo()).toBe(k.document.getElementById('live'))
  expect(k.dot()).toBe('true')
  expect(k.api.found()).toBe(true)
})

// measured 12-15: kick's real player is visibility:hidden for its first ~0.7s, then shown. Asking
// for visibility would read a live channel offline across that window (and live to live hops).
test('a live player still under visibility:hidden (its first 0.7s) counts', () => {
  const k = kickPage({ player: true, drawnAd: true })
  k.document.getElementById('live').setAttribute('style', 'visibility: hidden;')
  k.api.checkKickLive()
  expect(k.dot()).toBe('true')
})

test('a seen ad (an ad playing, opacity 1) is a video the page shows', () => {
  const k = kickPage({ player: false, drawnAd: true })
  k.document.querySelector('.overlay').setAttribute('style', 'opacity: 1;')
  expect(k.api.shownVideo()).toBe(k.document.getElementById('ad'))
})

test('a vod or a clip plays a video too, and is not the channel being live (soft nav onto it)', () => {
  for (const path of [
    '/somechannel/videos/2f1c0a3e-9b7d-4c1e-8a55-0d3f6b7a9c11',
    '/somechannel/clips/clip_01HZX9K2',
    '/clips/clip_01HZX9K2',
  ]) {
    const k = kickPage({ player: true, path })
    k.api.checkKickLive()
    expect(k.dot()).toBe('false')
    expect([...k.live]).toEqual([])
    expect(k.api.found()).toBe(false)
  }
})
