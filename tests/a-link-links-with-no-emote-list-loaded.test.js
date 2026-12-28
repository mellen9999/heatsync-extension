/**
 * A link is a link whether or not any emote list has loaded: processEmotes' no-list fast path hands back the
 * text untouched only when it holds no '/' (no url can be in it), so a whisper or a chat row with a url
 * still draws the <a> before the globals arrive. The whisper row's white underline is its stylesheet's
 * (a link white and underlined, pinned in a-whisper-is-an-inline-row-never-a-popup.test.js).
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import * as mods from '../src/lib/modifiers.js'
import { escapeHtml, unescapeHtml } from '../src/lib/utils.js'
import './emote-law-globals.js'
import './emote-rungs-globals.js'

Object.assign(globalThis, mods)
globalThis.escapeHtml = escapeHtml
globalThis.unescapeHtml = unescapeHtml
globalThis.cleanup = { setIntervalIfVisible: () => {}, persistInterval: () => {} }
globalThis.currentTab = 'whispers'
globalThis.getCurrentChannel = () => 'chan-a'
globalThis.getLiveChannel = () => 'chan-a'
globalThis.linksEnabled = true
globalThis.getSetting = () => undefined
globalThis.t = (k) => k
globalThis.hsXButtonHtml = () => ''
globalThis.hsRowNameColour = () => '#fff'
globalThis.knownColors = new Map()

const { processEmotes, emoteCache, channelEmoteCaches } = await import('../src/multichat/emotes.js')

const URL_TEXT = 'psst are you there https://example.org/x'
const A =
  '<a href="https://example.org/x" target="_blank" rel="noopener noreferrer" class="hs-mc-link hs-link">https://example.org/x</a>'

describe('no emote list loaded anywhere', () => {
  // the module is shared by every test file in the run: take its lists out for this file, put them back after
  let heldGlobals
  let heldRooms
  beforeAll(() => {
    heldGlobals = new Map(emoteCache)
    heldRooms = { ...channelEmoteCaches }
    emoteCache.clear()
    for (const k of Object.keys(channelEmoteCaches)) delete channelEmoteCaches[k]
    globalThis.linksEnabled = true
  })
  afterAll(() => {
    for (const [k, v] of heldGlobals) emoteCache.set(k, v)
    Object.assign(channelEmoteCaches, heldRooms)
  })
  test('the state is really empty', () => {
    expect(emoteCache.size).toBe(0)
    expect(Object.keys(channelEmoteCaches).length).toBe(0)
  })
  test('a whisper (no room, no refs) with a url draws the link', () => {
    expect(processEmotes(escapeHtml(URL_TEXT), null, null, null, undefined, true, null)).toBe(`psst are you there ${A}`)
  })
  test('a chat row with a url draws the link', () => {
    expect(processEmotes(escapeHtml(URL_TEXT), 'chan-a', null, null, undefined, true)).toBe(`psst are you there ${A}`)
  })
  test('a bare domain with a path is a link too', () => {
    expect(processEmotes('see example.org/x', null)).toContain('href="https://example.org/x"')
  })
  test('a prediction title (mentions not skipped) colours its @mention with no list loaded', () => {
    const out = processEmotes('will @Zed win', null)
    expect(out).toContain('class="hs-mc-user hs-mc-mention hs-mention"')
    expect(out).toContain('data-username="zed"')
  })
  test('a whisper (mentions skipped) leaves its @word alone', () => {
    expect(processEmotes('hey @zed', null, null, null, undefined, true)).toBe('hey @zed')
  })
  test('text with no url comes back as it is, the same string', () => {
    const plain = 'psst are you there'
    expect(processEmotes(plain, null)).toBe(plain)
  })
  test('the link class is the stylesheet one: white and underlined on a whisper row', () => {
    const css = readFileSync(join(import.meta.dir, '..', 'src', 'multichat', 'styles', '02-tab-bar.css'), 'utf8')
    expect(css).toMatch(
      /\.hs-mc-dm-inline \.hs-whisper-text a:not\(\.hs-hashtag\) \{ color: var\(--hs-fg\); text-decoration: underline/,
    )
    expect(A).toContain('class="hs-mc-link hs-link"')
  })
})
