// the hover label words a drawn emote's scope ("7tv channel", "7tv global") only when the emote says it:
// the set builders stamp `scope`, the row carries it as data-scope (src/multichat/tooltips.js reads it)
import { beforeEach, describe, expect, test } from 'bun:test'
import * as mods from '../src/lib/modifiers.js'
import { EMOTE_TIER_ORDER, escapeHtml, resolveEmoteProviderWinner, unescapeHtml } from '../src/lib/utils.js'
import './emote-rungs-globals.js'
import { mainSource } from './main-src.js'

globalThis.escapeHtml = escapeHtml
globalThis.unescapeHtml = unescapeHtml
globalThis.evictChannelEmoteCaches = () => {}
globalThis.cleanup = { setIntervalIfVisible: () => {}, persistInterval: () => {} }
globalThis.HS_MOD_TOKENS = mods.HS_MOD_TOKENS
globalThis.hsModClassify = mods.hsModClassify
globalThis.hsModBuildStyleAttr = mods.hsModBuildStyleAttr
globalThis.hsModInjectWrapperStyle = mods.hsModInjectWrapperStyle
globalThis.hsModComposeFilter = mods.hsModComposeFilter
globalThis.hsModHexToHue = mods.hsModHexToHue
globalThis.hsModPeelChain = mods.hsModPeelChain
globalThis.HS_MOD_C_HEX_RE = /^c!#?([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/
globalThis.currentTab = 'chan'
globalThis.getCurrentChannel = () => 'chan'
globalThis.getLiveChannel = () => 'chan'
globalThis.linksEnabled = false
globalThis.getSetting = () => undefined
globalThis.resolveEmoteProviderWinner = resolveEmoteProviderWinner
globalThis.EMOTE_TIER_ORDER = EMOTE_TIER_ORDER

const {
  _buildChannelEmoteCache: build,
  channelEmoteCaches,
  emoteCache,
  inventoryEmotes,
  processEmotes,
  viewerPersonalEmotes,
} = await import('../src/multichat/emotes.js')
const { channelRoomNames } = globalThis // emote-rooms.js, preloaded as the bundle global it is

const stv = (name, id) => ({ name, url: `https://cdn.7tv.app/emote/${id}/2x.webp`, source: '7tv', hash: id })
const row = (text, platform) => processEmotes(text, 'chan', null, null, 1, true, null, null, platform)

beforeEach(() => {
  for (const k of Object.keys(channelEmoteCaches)) delete channelEmoteCaches[k]
  inventoryEmotes.clear()
  viewerPersonalEmotes.clear()
  emoteCache.clear()
})

const scopeOf = (html) => /data-scope="([^"]*)"/.exec(html)?.[1] ?? null

describe('a drawn emote carries the pool it came out of, for the hover label', () => {
  test('a channel emote says channel', () => {
    build('chan', [stv('catJAM', '01CHANNELEMOTE0000000000')], 'twitch')
    expect(scopeOf(row('catJAM', 'twitch'))).toBe('channel')
  })
  test('a global emote says global', () => {
    emoteCache.set('OMEGALUL', {
      url: 'https://cdn.7tv.app/emote/01GLOBALEMOTE00000000000/2x.webp',
      source: '7tv',
      state: 'global',
      scope: 'global',
    })
    expect(scopeOf(row('OMEGALUL', 'twitch'))).toBe('global')
  })
  test('an emote with no pool on record says nothing, never a guess', () => {
    emoteCache.set('Mystery', {
      url: 'https://cdn.7tv.app/emote/01MYSTERYEMOTE0000000000/2x.webp',
      source: '7tv',
      state: 'global',
    })
    expect(row('Mystery', 'twitch')).toContain('Mystery')
    expect(scopeOf(row('Mystery', 'twitch'))).toBeNull()
  })
})
