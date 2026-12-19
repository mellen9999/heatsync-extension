// twitch's and kick's own chat with the overlay off (content.js) had no content-warning gate at all: a room's 7tv emote
// 7tv flags sexual, a scanner-flagged one, a sender's flagged personal emote or pick all drew as images. The page now
// reads the same viewer_show_* settings the overlay reads (lib/emote-cw.js): a hidden emote is left out of every map a
// row reads (its word stays text), the senders' sets drop it at intake, and switching a category off covers what is
// already drawn. Real code carved out of content.js, run over a happy-dom page.
import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Window } from 'happy-dom'
import { CW_SETTING_BY_CAT, cwCatsOf, cwHiddenCat, cwStubHtml } from '../src/lib/emote-cw.js'
import { escapeHtml, rankEmotePool } from '../src/lib/utils.js'

const src = readFileSync(join(import.meta.dir, '..', 'src', 'content', 'content.js'), 'utf8')
const between = (a, b) => {
  const i = src.indexOf(a)
  const j = src.indexOf(b, i)
  if (i === -1 || j === -1) throw new Error(`carve markers moved: ${a} .. ${b}`)
  return src.slice(i, j)
}
const GATE = between('  const nativeCwShow = {}', '  const NATIVE_EMOTE_IMG =')
const REBUILD = between('  function rebuildEmoteMapIfDirty() {', '  // Toast — use shared-utils if available')

function page(stored) {
  const window = new Window()
  const document = window.document
  const state = {
    emoteInventory: [],
    channelEmotes: [],
    globalEmotes: [],
    bridged: 0,
  }
  const api = new Function(
    'browser',
    'document',
    'state',
    'cwHiddenCat',
    'cwCatsOf',
    'CW_SETTING_BY_CAT',
    'rankEmotePool',
    'cwStubHtml',
    'escapeHtml',
    'DOMParser',
    `let emoteGeneration = 0
    const debouncedProcessExistingMessages = () => {}
    let allEmotesDirty = true, cachedAllEmotes = null, cachedAllEmoteVariants = null, cachedRoomEmotes = null,
      cachedInventoryEmotes = null, cachedGlobalEmotes = null, cachedOfferOwn = null, twitchOwnNames = null,
      cachedNonInventoryEmotes = null, cachedOwnEmotes = null, inventoryHashSet = null, globalNameSet = null,
      cachedEmotesByHash = null, warmOfferRoom = null
    const API_URL = 'https://heatsync.org'
    const senderHeatsyncEmotes = new Map([['twitch:1', new Map()]])
    const senderEmoteFetchedAt = new Map([['twitch:1', 1]])
    const updateEmoteBridge = () => void state.bridged++
    const { emoteInventory, channelEmotes, globalEmotes } = state
    ${GATE}
    ${REBUILD}
    return {
      nativeCwHidden, applyNativeCw,
      room: () => { rebuildEmoteMapIfDirty(); return cachedRoomEmotes },
      all: () => { rebuildEmoteMapIfDirty(); return cachedAllEmotes },
      senders: () => senderHeatsyncEmotes.size,
    }`,
  )(
    { storage: { local: { get: async () => stored } } },
    document,
    state,
    cwHiddenCat,
    cwCatsOf,
    CW_SETTING_BY_CAT,
    rankEmotePool,
    cwStubHtml,
    escapeHtml,
    window.DOMParser,
  )
  return { api, state, document }
}
const tick = () => new Promise((r) => setTimeout(r, 0))
const stv = (name, more) => ({
  name,
  url: `https://cdn.7tv.app/emote/${name}/1x.avif`,
  source: '7tv',
  hash: name,
  ...more,
})

test("a room's flagged emote is not a word the row reads until its category is opted in", async () => {
  const { api, state } = page({})
  state.channelEmotes.push(
    stv('Lewd', { flags: 65536 }),
    stv('Gun', { cw_cats: ['weapons'] }),
    stv('KEKW', { flags: 256 }),
  )
  state.globalEmotes.push(stv('Mine', { nsfw: true }))
  await tick()
  expect([...api.all().keys()].sort()).toEqual(['KEKW'])
  api.applyNativeCw({ viewer_show_sexual: true })
  expect([...api.all().keys()].sort()).toEqual(['KEKW', 'Lewd', 'Mine'])
})

test('nothing flagged draws before the settings are read', () => {
  const { api } = page({ viewer_show_sexual: true })
  expect(api.nativeCwHidden({ nsfw: true })).toBe(true) // the read has not landed yet
  expect(api.nativeCwHidden({ name: 'clean' })).toBe(false)
})

test('a flip re-asks the senders, refreshes the bridge, and covers a drawn emote it now hides', async () => {
  const { api, state, document } = page({ viewer_show_gore: true })
  await tick()
  document.body.innerHTML =
    '<p><span class="heatsync-emote-wrapper" data-emote-name="Blood" data-hs-cw="gore"><img></span> ' +
    '<span class="heatsync-emote-wrapper" data-emote-name="Lewd" data-hs-cw="sexual,gore"><img></span> ' +
    '<span class="heatsync-emote-wrapper" data-emote-name="KEKW"><img></span></p>'
  api.applyNativeCw({ viewer_show_gore: false })
  // a hidden emote leaves its stub (native-cw-hidden-stub.test.js), not the picture
  expect(document.querySelectorAll('.hs-native-cw').length).toBe(2)
  expect(document.querySelectorAll('.heatsync-emote-wrapper').length).toBe(1)
  expect(api.senders()).toBe(0)
  expect(state.bridged).toBe(2)
})

test('every place a native row takes an emote from asks the gate', () => {
  expect(src).toMatch(/const _addVariant = \(emote, source\) => \{\n\s+if \(nativeCwHidden\(emote\)\) \{/)
  expect(src).toMatch(/if \(nativeCwHidden\(data\)\) \{/) // a sender's set
  expect(src).toMatch(/if \(nativeCwHidden\(message\.emoteData\)\) break/) // a pick told live
  expect(src).toMatch(/const isBridgeBlocked = \(e\) =>[^\n]*\n[^\n]*nativeCwHidden\(e\)/) // the site's own Tab
})
