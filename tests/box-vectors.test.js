/**
 * Runs shared/box.vectors.json (the site's contract, held here byte for byte) against the extension: typed
 * keys -> what the box shows -> what the sent line shows. The site and the desktop app run the same cases.
 *
 * Sent line: processEmotes, the multichat row. Tab: the offer the cycle takes (findEmoteMatches over the
 * room, the catalog's answer folded in as the panel folds it), one press = the next offer. Twitch's own
 * box: the overlay-name reader carved out of content.js. The panel's drawn chips are a browser's: a part a
 * unit cannot run is pinned by a named test (file + title must exist, so a renamed test turns it red).
 * A field a runner does not know is a failure, never a skip.
 */
import { describe, expect, test } from 'bun:test'
import { existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { Window } from 'happy-dom'
import * as mods from '../src/lib/modifiers.js'
import { escapeHtml, unescapeHtml } from '../src/lib/utils.js'
import './emote-law-globals.js'
import './emote-rungs-globals.js'
import { lawOfferRig } from './helpers/law-offer-rig.js'
import { siteDir } from './site-dir.js'

Object.assign(globalThis, mods)
globalThis.escapeHtml = escapeHtml
globalThis.unescapeHtml = unescapeHtml
globalThis.cleanup = { setIntervalIfVisible: () => {}, persistInterval: () => {} }
globalThis.HS_MOD_C_HEX_RE = /^c!#?([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/
globalThis.currentTab = 'chan-box'
globalThis.getCurrentChannel = () => 'chan-box'
globalThis.getLiveChannel = () => 'chan-box'
globalThis.linksEnabled = false
globalThis.getSetting = () => undefined
globalThis.t = (k) => k
globalThis.hsXButtonHtml = () => ''
globalThis.hsModClassify = mods.hsModClassify
globalThis.hsModSide = mods.hsModSide
const { processEmotes, channelEmoteCaches } = await import('../src/multichat/emotes.js')

const HERE = resolve(import.meta.dir, '..')
const FILE = JSON.parse(readFileSync(join(HERE, 'shared', 'box.vectors.json'), 'utf8'))
const APP = 'ext'
const APPS = ['site', 'ext', 'desktop']
const known = (obj, allowed, where) => {
  for (const k of Object.keys(obj))
    if (!allowed.includes(k)) throw new Error(`${where}: "${k}" is not a field this runner understands`)
}
// one value for every app, or {site, ext, desktop, all}; undefined = this app is not asked
const mine = (v) => {
  if (
    v === null ||
    typeof v !== 'object' ||
    Array.isArray(v) ||
    !Object.keys(v).length ||
    !Object.keys(v).every((k) => [...APPS, 'all'].includes(k))
  )
    return v
  return v[APP] !== undefined ? v[APP] : v.all
}
const plainQuotes = (s) => s.replace(/\\(.)/g, '$1')
const pinned = ({ file, title }) => {
  expect(existsSync(join(HERE, file)), `${file} is gone: the vector names it`).toBe(true)
  expect(
    plainQuotes(readFileSync(join(HERE, file), 'utf8')).includes(plainQuotes(title)),
    `${file} has no test titled "${title}"`,
  ).toBe(true)
}

// ── the sent line ──
const entry = (n, zw) => ({
  url: `https://cdn.7tv.app/emote/${n}/1x.webp`,
  source: '7tv',
  state: 'channel',
  zeroWidth: zw,
  animated: false,
  width: 32,
  height: 32,
})
function row(line, world) {
  channelEmoteCaches['chan-box'] = new Map(
    [...world.room, ...world.catalog].map((n) => [n, entry(n, world.zeroWidth.includes(n))]),
  )
  try {
    const out = { read: [], big: false, yt: null }
    const html = processEmotes(escapeHtml(line), 'chan-box', null, null, null, true, null, null, 'twitch', out)
    const root = new Window().document.createElement('div')
    root.innerHTML = html
    const stacks = []
    for (const el of root.children) {
      if (el.classList.contains('hs-mc-emote-wrapper')) stacks.push({ emoji: null, pics: 1, over: [] })
      if (!el.classList.contains('hs-mc-emote-stack')) continue
      const s = { emoji: null, pics: 0, over: [] }
      for (const [i, m] of [...el.querySelector('.hs-mc-emote-stack-emotes').children].entries()) {
        if (!m.classList.contains('hs-mc-emoji')) s.pics++
        else if (i === 0) s.emoji = m.textContent
        else s.over.push(m.textContent)
      }
      stacks.push(s)
    }
    return { stacks, shows: root.textContent.replace(/\s+/g, ' ').trim() }
  } finally {
    delete channelEmoteCaches['chan-box']
  }
}

// ── Tab: the cycle takes the next offer ──
function runTabs(c) {
  const held = new Map(
    c.world.room.map((n) => [n, { url: `https://cdn.test/7tv/${n}.webp`, source: '7tv', id: n, state: 'global' }]),
  )
  const rig = lawOfferRig({ channelEmoteCaches: { 'chan-a': held } })
  const hit = (n) =>
    rig.lawCatalogEmote({ name: n, url: `https://cdn.7tv.app/emote/${n}/1x.webp`, id: n, provider: '7tv' })
  const words = []
  let offers = []
  let at = -1
  for (const [i, s] of c.steps.entries()) {
    const where = `${c.id} step ${i + 1}`
    known(s, ['type', 'key', 'caret', 'land', 'box', 'text', 'strip'], where)
    if (s.type !== undefined) {
      words.push(...s.type.split(' ').filter(Boolean))
      offers = []
    } else if (s.key) {
      if (!offers.length) {
        const w = words.at(-1)
        // the first Tab reads what is held; a word nothing held answers to waits for the catalog (its base too, for a name ending in 0)
        offers = rig.findEmoteMatches(w)
        if (!offers.length) {
          const base = w.endsWith('0')
            ? c.world.catalog.filter((n) => n.toLowerCase() === w.slice(0, -1).toLowerCase())
            : []
          const search = c.world.catalog.filter((n) => n.toLowerCase().includes(w.toLowerCase()))
          offers = rig.findEmoteMatches(w, {
            catalog: search.map(hit),
            baseCatalog: base.map(hit),
            prev: [],
            cursor: -1,
          })
        }
        at = s.key === 'Tab' ? -1 : 0
      }
      expect(offers.length, `${where}: the word has an offer`).toBeGreaterThan(0)
      at = (at + (s.key === 'Tab' ? 1 : -1) + offers.length) % offers.length
      words[words.length - 1] = offers[at].name
    }
    const text = mine(s.text)
    if (text !== undefined) expect(words.join(' '), `${where}: the box's text`).toBe(text)
    const box = mine(s.box)
    // an overlay offer joins the emote before it; an emote really named so is a picture of its own
    if (Array.isArray(box))
      expect(!!offers[at]._synthOverlay, `${where}: drawn as ${box[0].pics > 1 ? 'a stack' : 'itself'}`).toBe(
        box[0].pics > 1,
      )
  }
}

// ── twitch's own box: is this word an overlay? ──
const SRC = readFileSync(join(HERE, 'src', 'content', 'content.js'), 'utf8')
const cut = (from, to) => {
  const a = SRC.indexOf(from)
  const b = SRC.indexOf(to, a)
  if (a === -1 || b === -1) throw new Error(`carve markers not found: ${from}`)
  return SRC.slice(a, b)
}
const SETS = cut('  const HS_KNOWN_OVERLAY_NAMES', '  function applyInputModifiersToAllEditors')
const ZW = cut('  function isZeroWidthEmote(', '  // Post-process message to stack overlay emotes')
const isOverlay = ({ word, held, marked }) => {
  const all = new Map(held.map((n) => [n, { name: n }]))
  const document = { getElementById: () => ({ dataset: { overlayNames: marked.join(' ') } }) }
  return new Function('cachedAllEmotes', 'document', `${ZW}\n${SETS}\nreturn _hsIsLikelyOverlayName`)(
    all,
    document,
  )(word)
}

describe('shared/box.vectors.json on the extension', () => {
  test('a version and cases', () => {
    expect(FILE.version).toBe(1)
    expect(FILE.cases.length).toBeGreaterThanOrEqual(10)
  })
  for (const c of FILE.cases) {
    known(c, ['id', 'name', 'world', 'steps', 'sent', 'apps', 'native', 'archive'], c.id)
    const mineApp = c.apps?.[APP] ?? {}
    known(mineApp, ['na', 'gap', 'by', 'parked', 'neverBroken'], `${c.id} ${APP}`)
    describe(c.id, () => {
      test('its pins and parked notes exist', () => {
        for (const p of mineApp.by ?? []) pinned(p)
        const site = siteDir('docs/PARITY.md')
        if (mineApp.parked && site)
          expect(
            readFileSync(join(site, mineApp.parked.doc), 'utf8').includes(mineApp.parked.text),
            `${mineApp.parked.doc} lost "${mineApp.parked.text}"`,
          ).toBe(true)
      })
      if (mineApp.na)
        return test(`is not the extension's (${mineApp.na})`, () => expect(mineApp.na.length).toBeGreaterThan(8))
      if (c.sent)
        test('the sent line draws as the vector says', () => {
          const got = row(c.sent.line, c.world)
          expect(got.stacks).toEqual(c.sent.stacks)
          if (c.sent.shows) expect(got.shows).toBe(c.sent.shows)
        })
      for (const n of c.native ?? [])
        test(`twitch's own box reads ${n.word} among [${n.held}] marked [${n.marked}] as ${n.overlay ? 'an overlay' : 'itself'}`, () =>
          expect(isOverlay(n)).toBe(n.overlay))
      // the panel's chips are a browser's (pinned); what the Tab cycle offers is run here
      if (c.steps?.some((s) => s.key) && c.world.room.length + c.world.catalog.length)
        test('the Tab cycle', () => runTabs(c))
    })
  }
})
