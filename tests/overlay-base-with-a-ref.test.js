// A base word with a pick draws as its emote when the overlay after it (`waga0`) resolves to nothing for this
// viewer: dongblob's "icecreamsogood waga0" in nl_kripp (2026-12-08) showed mellen the base as text. When the
// overlay does resolve (its own ref, or the room), it stacks on the base.

import { describe, expect, test } from 'bun:test'
import * as mods from '../src/lib/modifiers.js'
import { escapeHtml, unescapeHtml } from '../src/lib/utils.js'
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
globalThis.t = (k) => k
globalThis.hsXButtonHtml = () => ''

const { processEmotes, channelEmoteCaches } = await import('../src/multichat/emotes.js')

const url = (id) => `https://cdn.7tv.app/emote/${id}/1x.webp`
const ICE = '01H55ZZKHR0001KZFCFR2TRJ9K'
const WAGA = '01JA78H1M8000E34SZ69AYAM77'
const ref = (id) => ({ url: url(id), provider: '7tv', zeroWidth: false })
const draws = (out, id) => out.includes(id)

function inRoom(fn) {
  channelEmoteCaches['chan-x'] = new Map([
    ['Kappa', { url: url('01ROOM0000000000000000000'), source: '7tv', state: 'channel' }],
  ])
  try {
    return fn()
  } finally {
    delete channelEmoteCaches['chan-x']
  }
}

describe('a base with a ref beside an overlay', () => {
  test('the overlay resolves to nothing: the base still draws, the overlay word stays text', () =>
    inRoom(() => {
      const refs = new Map([['icecreamsogood', ref(ICE)]])
      const out = processEmotes('icecreamsogood waga0', 'chan-x', null, undefined, undefined, true, refs)
      expect(draws(out, ICE)).toBe(true)
      expect(out).toContain('waga0')
    }))

  test('the base alone draws', () =>
    inRoom(() => {
      const refs = new Map([['icecreamsogood', ref(ICE)]])
      expect(draws(processEmotes('icecreamsogood', 'chan-x', null, undefined, undefined, true, refs), ICE)).toBe(true)
    }))

  test('the overlay has its own ref: both draw, stacked', () =>
    inRoom(() => {
      const refs = new Map([
        ['icecreamsogood', ref(ICE)],
        ['waga', ref(WAGA)],
      ])
      const out = processEmotes('icecreamsogood waga0', 'chan-x', null, undefined, undefined, true, refs)
      expect(draws(out, ICE)).toBe(true)
      expect(draws(out, WAGA)).toBe(true)
      expect(out).toContain('hs-mc-emote-stack')
    }))
})
