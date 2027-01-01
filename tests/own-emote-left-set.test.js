/**
 * An emote of yours leaves your set (your right-click, the page's menu, the site, another device:
 * the inventory list just stops naming it). The lines you sent while you held it keep its picture,
 * live and after a restart; a line sent after, and a room's own emote of the name, behave as before.
 * The site's rule: removing is no eraser, only a takedown pulls a picture from history.
 */

import { afterAll, beforeEach, describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import * as mods from '../src/lib/modifiers.js'
import { escapeHtml, unescapeHtml } from '../src/lib/utils.js'
import './emote-rungs-globals.js'

globalThis.escapeHtml = escapeHtml
globalThis.unescapeHtml = unescapeHtml
// the writes wait a second in the page; here they run at once and land in `disk`
const disk = {}
const realChrome = globalThis.chrome
globalThis.chrome = { storage: { local: { set: (o) => Object.assign(disk, JSON.parse(JSON.stringify(o))) } } }
globalThis.cleanup = {
  setIntervalIfVisible: () => {},
  persistInterval: () => {},
  setTimeout: () => 0,
  setPageTimeout: (fn) => {
    fn()
    return 0
  },
}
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

const {
  channelEmoteCaches,
  dropLeftOwnEmotes,
  emoteCache,
  inventoryEmotes,
  pastOwnership,
  processEmotes,
  removedEmoteFallback,
  restoreOwnRemovalHistory,
  viewerPersonalEmotes,
} = await import('../src/multichat/emotes.js')

const SRC = readFileSync(join(import.meta.dir, '..', 'src', 'multichat', 'main-storage.js'), 'utf8')
const MINE = 'https://cdn.7tv.app/emote/01J6R1MC200004C8HA5QGJ27J8/2x.webp'
const MINE_ID = '01J6R1MC200004C8HA5QGJ27J8' // the picture, at whatever size the row asks
const ROOMS = 'https://cdn.7tv.app/emote/01ROOM00000000000000000000/2x.webp'
const ROOMS_ID = '01ROOM00000000000000000000'
const H = 3_600_000
const SENT = Date.now() - 2 * H // a line you sent while you held it
const addedAt = Date.now() - 5 * H

// a row of the account's inventory like mellen's: a 7tv picture, source 'extension', keyed by its heatsync hash
const row = () => ({
  url: MINE,
  source: 'extension',
  state: 'owned',
  hash: 'a'.repeat(64),
  slot: 3,
  addedAt,
  zeroWidth: false,
})

const mine = (text, time) => processEmotes(text, 'chan-x', null, viewerPersonalEmotes, time)
const theirs = (text, time) => processEmotes(text, 'chan-x', null, new Map(), time)

function reset() {
  for (const k of Object.keys(disk)) delete disk[k]
  removedEmoteFallback.clear()
  pastOwnership.clear()
  viewerPersonalEmotes.clear()
  inventoryEmotes.clear()
  emoteCache.clear()
  for (const k of Object.keys(channelEmoteCaches)) delete channelEmoteCaches[k]
  // a loaded globals cache: processEmotes returns raw text while every cache is empty
  emoteCache.set('Kappa', { url: 'https://cdn.7tv.app/emote/k/1x.webp', source: '7tv', state: 'global' })
}
beforeEach(reset)
afterAll(() => {
  reset()
  globalThis.chrome = realChrome
})

/** the inventory list stops naming "cards" */
function leaves() {
  viewerPersonalEmotes.set('cards', row())
  if (!channelEmoteCaches['chan-x']) expect(mine('cards', SENT)).toContain(MINE_ID) // held: the picture
  dropLeftOwnEmotes()
  expect(viewerPersonalEmotes.has('cards')).toBe(false)
}

describe('your line keeps the picture of an emote that left your set', () => {
  test('a line sent while you held it, at once', () => {
    leaves()
    const out = mine('hi cards', SENT)
    expect(out).toContain('<img')
    expect(out).toContain(MINE_ID)
  })

  test('a line sent after it left is the plain word', () => {
    leaves()
    const out = mine('cards', Date.now() + 1000)
    expect(out).not.toContain('<img')
    expect(out).toContain('cards')
  })

  test('someone else’s line of the word was never yours to draw', () => {
    leaves()
    const out = theirs('cards', SENT)
    expect(out).not.toContain('<img')
  })

  test('a name the inventory still lists is left alone', () => {
    viewerPersonalEmotes.set('cards', row())
    inventoryEmotes.add('cards')
    expect(dropLeftOwnEmotes()).toEqual([])
    expect(viewerPersonalEmotes.has('cards')).toBe(true)
    expect(pastOwnership.size + removedEmoteFallback.size).toBe(0)
  })

  test('a just-picked emote no poll has listed yet (no slot, no hash) leaves nothing behind', () => {
    viewerPersonalEmotes.set('cards', { url: MINE, source: 'heatsync', state: 'owned', addedAt })
    dropLeftOwnEmotes()
    expect(viewerPersonalEmotes.has('cards')).toBe(false)
    expect(pastOwnership.size + removedEmoteFallback.size).toBe(0)
    expect(mine('cards', SENT)).not.toContain('<img')
  })
})

describe('the room’s own emote of the same name is not touched', () => {
  test('a channel emote named cards still draws for everyone after yours is gone', () => {
    channelEmoteCaches['chan-x'] = new Map([['cards', { url: ROOMS, source: '7tv', state: 'channel' }]])
    leaves()
    expect(theirs('cards', SENT)).toContain(ROOMS_ID)
    expect(theirs('cards', Date.now() + 1000)).toContain(ROOMS_ID)
    // your own line reads the room's emote first (the law), so it is the room's picture, never yours
    expect(mine('cards', SENT)).toContain(ROOMS_ID)
    expect(mine('cards', SENT)).not.toContain(MINE_ID)
  })
})

describe('a restart shows the same', () => {
  test('what was written to disk brings the picture back on the same lines', () => {
    leaves()
    const live = { before: mine('cards', SENT), after: mine('cards', Date.now() + 1000) }
    expect(disk.hs_removed_emote_fallback.cards.url).toBe(MINE)
    expect(disk.hs_own_emote_past.cards[0].url).toBe(MINE)
    // a new page: nothing in memory, the two keys read back
    removedEmoteFallback.clear()
    pastOwnership.clear()
    restoreOwnRemovalHistory(disk.hs_removed_emote_fallback, disk.hs_own_emote_past)
    expect(mine('cards', SENT)).toBe(live.before)
    expect(mine('cards', Date.now() + 1000)).toBe(live.after)
    expect(live.before).toContain(MINE_ID)
  })

  test('a reload a moment after the removal, before the write, keeps it', () => {
    leaves()
    restoreOwnRemovalHistory({}, {}) // the disk is still the old one
    expect(mine('cards', SENT)).toContain(MINE_ID)
  })
})

describe('wiring', () => {
  test('the inventory update drops names through the one function, not a bare delete', () => {
    expect(SRC).toContain('applyLeftOwnEmotes()')
    expect(SRC).not.toContain('if (!inventoryEmotes.has(name)) viewerPersonalEmotes.delete(name)')
  })
})
