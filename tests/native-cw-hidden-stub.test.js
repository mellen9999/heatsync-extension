// a hidden emote on twitch's and kick's own chat (content.js, overlay off) left only its word as plain text. It now
// leaves the multichat's stub (lib/emote-cw.js cwStubHtml): same box, same colours by category, hover names it, no
// picture, in everyone's lines and the viewer's own. Real code carved out of content.js, run over a happy-dom page.
import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Window } from 'happy-dom'
import { CW_SETTING_BY_CAT, cwCatsOf, cwHiddenCat, cwStubHtml } from '../src/lib/emote-cw.js'
import { escapeHtml, rankEmotePool } from '../src/lib/utils.js'

const root = join(import.meta.dir, '..')
const src = readFileSync(join(root, 'src', 'content', 'content.js'), 'utf8')
const between = (a, b) => {
  const i = src.indexOf(a)
  const j = src.indexOf(b, i)
  if (i === -1 || j === -1) throw new Error(`carve markers moved: ${a} .. ${b}`)
  return src.slice(i, j)
}
const GATE = between('  const nativeCwShow = {}', '  const NATIVE_EMOTE_IMG =')
const REBUILD = between('  function rebuildEmoteMapIfDirty() {', '  // Toast — use shared-utils if available')
const ROW = between('  let rowCwStubs = null', '  function generateEmoteElement(')

function page(stored = {}) {
  const window = new Window()
  const document = window.document
  const state = { emoteInventory: [], channelEmotes: [], globalEmotes: [] }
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
    const senderHeatsyncEmotes = new Map()
    const senderEmoteFetchedAt = new Map()
    const updateEmoteBridge = () => {}
    const { emoteInventory, channelEmotes, globalEmotes } = state
    const HS_WS_SPLIT = /(\\s+)/
    const _uiPrefs = { emoteModifiers: false }
    const UNICODE_EMOJI_RE = /^$/
    const log = () => {}
    const isZeroWidthEmote = () => false
    const hsModBind = () => new Map()
    const generateEmoteElement = (emote) => {
      const el = document.createElement('span')
      el.className = 'heatsync-emote-wrapper'
      el.dataset.emoteName = emote.name
      return el
    }
    ${GATE}
    ${REBUILD}
    ${ROW}
    return {
      applyNativeCw,
      room: () => { rebuildEmoteMapIfDirty(); return cachedAllEmotes },
      stubs: nativeCwStubs,
      senders: senderHeatsyncEmotes,
      draw: (el, all, sender) => {
        rowCwStubs = sender || null
        replaceEmotesWithStacking(el, all)
      },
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
const line = (document, text) => {
  const p = document.createElement('p')
  p.textContent = text
  document.body.append(p)
  return p
}

test('a hidden room emote draws the stub where its word is, in anyone line, own included', async () => {
  const { api, state, document } = page()
  state.channelEmotes.push(stv('Lewd', { flags: 65536 }), stv('KEKW', { flags: 256 }))
  state.emoteInventory.push(stv('MyGore', { cw_cats: ['gore'] }))
  state.globalEmotes.push(stv('Weed', { cw_cats: ['drugs'] }))
  await tick()
  const all = api.room()
  const p = line(document, 'hi Lewd KEKW MyGore Weed bye')
  api.draw(p, all)
  const stubs = [...p.querySelectorAll('.hs-native-cw')]
  expect(stubs.map((s) => s.dataset.cw)).toEqual(['sexual', 'gore', 'drugs'])
  expect(stubs.map((s) => s.textContent)).toEqual(['sexual', 'gore', 'drugs'])
  expect(stubs.map((s) => s.getAttribute('title'))).toEqual(['Lewd', 'MyGore', 'Weed'])
  expect(stubs.every((s) => s.classList.contains('hs-mc-emote-cw') && !s.querySelector('img'))).toBe(true)
  expect(p.textContent).toContain('hi ')
  expect(p.textContent).toContain(' bye')
})

test('flags still loading is not hidden: no stub, the emote draws', async () => {
  const { api, state, document } = page()
  state.channelEmotes.push(stv('Maybe', {}))
  await tick()
  expect(api.room().has('Maybe')).toBe(true)
  expect(api.stubs.size).toBe(0)
  const p = line(document, 'a Maybe b Unknown c')
  api.draw(p, api.room())
  expect(p.querySelector('.hs-native-cw')).toBeNull()
  expect(p.querySelector('.heatsync-emote-wrapper')?.dataset.emoteName).toBe('Maybe')
  expect(p.textContent).toContain('Unknown') // a word nothing knows stays text
})

test("a sender's own hidden emote is a stub in their line only; a visible word of the same name wins", async () => {
  const { api, state, document } = page({ viewer_show_gore: true })
  await tick()
  const sender = new Map([['Blood', { cat: 'drugs', w: 40 }]])
  const mine = line(document, 'x Blood y')
  api.draw(mine, api.room(), sender)
  const stub = mine.querySelector('.hs-native-cw')
  expect(stub?.dataset.cw).toBe('drugs')
  expect(stub?.style.minWidth).toBe('40px') // the emote's width when known; the label can still widen it
  const other = line(document, 'x Blood y')
  api.draw(other, api.room(), null)
  expect(other.querySelector('.hs-native-cw')).toBeNull()
  state.channelEmotes.push(stv('Blood', { flags: 256 }))
  api.applyNativeCw({ viewer_show_gore: true, viewer_show_sexual: false })
  const seen = line(document, 'Blood')
  api.draw(seen, api.room(), sender)
  expect(seen.querySelector('.hs-native-cw')).toBeNull()
  expect(seen.querySelector('.heatsync-emote-wrapper')).not.toBeNull()
})

test('opting a category in turns its stubs back into the word', async () => {
  const { api, state, document } = page()
  state.channelEmotes.push(stv('Lewd', { flags: 65536 }))
  await tick()
  const p = line(document, 'Lewd')
  api.draw(p, api.room())
  expect(p.querySelectorAll('.hs-native-cw').length).toBe(1)
  api.applyNativeCw({ viewer_show_sexual: true })
  expect(p.querySelectorAll('.hs-native-cw').length).toBe(0)
  expect(p.textContent).toBe('Lewd')
})

test('native colours are the multichat colours, category for category', () => {
  const mc = readFileSync(join(root, 'src', 'multichat', 'styles', '10-emotes.css'), 'utf8')
  const palette = readFileSync(join(root, 'src', 'multichat', 'styles', '00-palette.css'), 'utf8')
  // the panel's aliases resolved to the slot they stand for
  const alias = (v) => {
    const m = palette.match(new RegExp(`--${v}:\\s*var\\(--([a-z-]+)\\)`))
    return m ? m[1] : v
  }
  const panel = (cat) => {
    const m = mc.match(
      new RegExp(`\\.hs-mc-emote-cw\\[data-cw="${cat}"\\]\\s*\\{\\s*border-color:\\s*var\\(--([a-z-]+)\\)`),
    )
    return m ? alias(m[1]) : null
  }
  const native = (cat) => {
    const m = src.match(
      new RegExp(`\\.hs-native-cw\\[data-cw="${cat}"\\]\\s*\\{\\s*border-color:\\s*var\\(--([a-z-]+)\\)`),
    )
    return m ? m[1] : null
  }
  for (const cat of ['sexual', 'gore', 'drugs', 'hate']) {
    expect(native(cat)).toBe(panel(cat) === 'hs-fg' ? 'hs-fg' : panel(cat))
    expect(native(cat)).not.toBeNull()
  }
  expect(src).toMatch(/\.hs-native-cw \{[^}]*border: 2px dashed var\(--hs-cyan\)[^}]*border-radius: 0/)
})
