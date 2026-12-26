// 2026-12-26 HEH: "also on ext i posted HEH emote and it says saved on mine but on the earlier ones in
// chat it says 7tv". A room's 7tv emote carries the 7tv id as its hash, the copy you save carries the
// server's sha of its url, so the two hashes never match. isViewerEmote / wrapperIsEmote trusted the
// mismatch: the line drawn while the save was in flight (copy without a hash yet) read 'owned', every
// row after the save finished read 'channel', and the add never repainted the rows already drawn.
// One picture is one emote, whatever the hash says; two pictures stay two.
import { expect, test } from 'bun:test'
import * as mods from '../src/lib/modifiers.js'
import { escapeHtml, unescapeHtml } from '../src/lib/utils.js'
import { mainSource } from './main-src.js'
import './emote-rungs-globals.js'

globalThis.escapeHtml = escapeHtml
globalThis.unescapeHtml = unescapeHtml
globalThis.cleanup = { setIntervalIfVisible: () => {}, persistInterval: () => {} }
globalThis.HS_MOD_TOKENS = mods.HS_MOD_TOKENS
globalThis.hsModClassify = mods.hsModClassify
globalThis.hsModBuildStyleAttr = mods.hsModBuildStyleAttr
globalThis.hsModInjectWrapperStyle = mods.hsModInjectWrapperStyle
globalThis.hsModComposeFilter = mods.hsModComposeFilter
globalThis.hsModHexToHue = mods.hsModHexToHue
globalThis.HS_MOD_C_HEX_RE = /^c!#?([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/
globalThis.currentTab = 'chan-a'
globalThis.getCurrentChannel = () => 'chan-a'
globalThis.getLiveChannel = () => 'chan-a'
globalThis.linksEnabled = false
globalThis.getSetting = () => undefined

const { processEmotes, channelEmoteCaches, inventoryEmotes, isViewerEmote, viewerPersonalEmotes, wrapperIsEmote } =
  await import('../src/multichat/emotes.js')

const ROOM = 'https://cdn.7tv.app/emote/01HEHROOM00000000000000000/2x.webp'
const OTHER = 'https://cdn.7tv.app/emote/01HEHOTHER0000000000000000/2x.webp'
const ID = '01HEHROOM00000000000000000'
const SHA = 'a'.repeat(64)

const states = (html) => [...html.matchAll(/data-state="([^"]*)"/g)].map((m) => m[1])

function world(mine, fn) {
  channelEmoteCaches['chan-x'] = new Map([
    ['HEH', { url: ROOM, source: '7tv', state: 'channel', hash: ID, scope: 'channel' }],
  ])
  inventoryEmotes.add('HEH')
  viewerPersonalEmotes.set('HEH', mine)
  try {
    fn()
  } finally {
    inventoryEmotes.delete('HEH')
    viewerPersonalEmotes.delete('HEH')
    delete channelEmoteCaches['chan-x']
  }
}

test("your saved copy of the room's 7tv HEH is that emote, whatever hash the server filed it under", () => {
  world({ url: ROOM, source: '7tv', state: 'owned', hash: SHA }, () => {
    expect(isViewerEmote('HEH', { url: ROOM, hash: ID })).toBe(true)
    expect(isViewerEmote('HEH', { url: OTHER, hash: '01HEHOTHER0000000000000000' })).toBe(false)
  })
})

test("your line and everyone else's say the same about a HEH you saved", () => {
  // the copy in flight (no hash yet) and the copy the server answered for must read the same
  for (const mine of [
    { url: ROOM, source: '7tv', state: 'owned' },
    { url: ROOM, source: '7tv', state: 'owned', hash: SHA },
  ]) {
    world(mine, () => {
      const others = states(processEmotes('HEH', 'chan-x', null, null, 1))
      const own = states(processEmotes('HEH', 'chan-x', null, viewerPersonalEmotes, undefined))
      expect(others.length).toBeGreaterThan(0)
      expect(new Set([...others, ...own])).toEqual(new Set(['owned']))
    })
  }
})

test("a different HEH you saved never marks the room's HEH, with or without a hash", () => {
  for (const mine of [
    { url: OTHER, source: '7tv', state: 'owned' },
    { url: OTHER, source: '7tv', state: 'owned', hash: SHA },
  ]) {
    world(mine, () => {
      const html = processEmotes('HEH', 'chan-x', null, null, 1)
      expect(html).toContain('01HEHROOM')
      expect(new Set(states(html))).toEqual(new Set(['channel']))
    })
  }
})

test('the add repaints the rows already drawn: a wrapper is the saved emote by its picture, not its hash', () => {
  const w = (hash, url) => ({ tagName: 'SPAN', dataset: { emoteHash: hash, emoteUrl: url } })
  expect(wrapperIsEmote(w(ID, ROOM), SHA, ROOM)).toBe(true)
  expect(wrapperIsEmote(w('01HEHOTHER0000000000000000', OTHER), SHA, ROOM)).toBe(false)
  expect(wrapperIsEmote(w(ID, ROOM), ID, ROOM)).toBe(true)
  expect(wrapperIsEmote(w(ID, ''), SHA, '')).toBe(false)
})
