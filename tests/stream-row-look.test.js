// A went-live row reads as the terminal draws it: `● went live — game` with a green dot and words (a switch's cyan), then ` · `
// and the stream's title; a game switch is the same look, `● switched — game`, no title. Both stay on the stream row (#5f5f00).
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { BRAND } from '../src/lib/brand-tokens.js'
import { streamEventTitle, streamRowLook } from '../src/multichat/stream-line-ids.js'
import { mainSource } from './main-src.js'

const read = (...p) => readFileSync(join(import.meta.dir, '..', ...p), 'utf8')
const MAIN = mainSource()
const eventFill = new Function(`${read('src', 'multichat', 'fill-family.js')}\nreturn eventFill`)()
const CSS = read('src', 'multichat', 'styles', '02-tab-bar.css')

describe('streamRowLook', () => {
  test('a went-live row is a dot, a label and game (all green), and carries the title', () => {
    const l = streamRowLook('event-online', '[cyr] ◆ went live — Doom', 'speedruns all night')
    expect(l).toEqual({ kind: 'live', glyph: '●', what: 'went live — Doom', title: 'speedruns all night' })
  })
  test('a followed channel row (event-follow event-online) looks the same', () => {
    expect(streamRowLook('event-follow event-online', '[cyr] ◆ went live', 't')?.kind).toBe('live')
  })
  test('a switch is the same dot and label with the game and no title', () => {
    const l = streamRowLook('event-update', '[cyr] ◆ switched — Elden Ring', 'night two')
    expect(l).toEqual({ kind: 'switch', glyph: '●', what: 'switched — Elden Ring', title: '' })
  })
  test('a switch reads like a go-live: the em dash, no "to" (a row stored with the old wording draws the same)', () => {
    const live = streamRowLook('event-online', '[cyr] ◆ went live — Just Chatting')
    for (const text of ['[cyr] ◆ switched to Just Chatting', '[cyr] ◆ switched — Just Chatting']) {
      const sw = streamRowLook('event-update', text)
      expect(sw?.what).toBe('switched — Just Chatting')
      expect(sw?.what.replace('switched', 'went live')).toBe(live?.what)
      expect(sw?.what).not.toContain(' to ')
    }
    expect(streamRowLook('event-update', '[cyr] ◆ switched Just Chatting')).toBeNull()
  })
  test('a followed channel switch row never draws a title, a followed go-live keeps its own', () => {
    expect(streamRowLook('event-follow event-update', '[cyr] ◆ switched — Doom', 'rip and tear')?.title).toBe('')
    expect(streamRowLook('event-follow event-online', '[cyr] ◆ went live — Doom', 'rip and tear')?.title).toBe(
      'rip and tear',
    )
  })
  test('a row stored before titles existed draws without one', () => {
    expect(streamRowLook('event-online', '[cyr] ◆ went live — Doom')?.title).toBe('')
  })
  test('offline and every other event are not this look', () => {
    expect(streamRowLook('event-offline', '[cyr] ◆ went offline')).toBeNull()
    expect(streamRowLook('event-raid', '[cyr] ◆ raided x', 'y')).toBeNull()
    expect(streamRowLook('event-online', '[cyr] ◆ something else')).toBeNull()
    expect(streamRowLook('', '')).toBeNull()
  })
  test('a title is one capped line', () => {
    expect(streamEventTitle('  a\n\n b   c ')).toBe('a b c')
    expect(streamEventTitle('x'.repeat(500))).toHaveLength(140)
    expect(streamEventTitle(7)).toBe('')
  })
})

describe('the row wears it', () => {
  const branch = MAIN.slice(
    MAIN.indexOf("if (m.type === 'stream-event') {"),
    MAIN.indexOf("if (m.type === 'feed-post') {"),
  )
  test('a look row keeps the stream fill and its name cutout, with an escaped title and the white dot', () => {
    expect(branch).toContain('const evFill = eventFill(m.eventClass)')
    expect(branch).toContain('escapeHtml(look.title)')
    expect(branch).toContain('hs-evt-sep')
  })
  test('the three producers store the title with the row', () => {
    expect(MAIN.match(/title: streamRowLook\(eventClass, text, (?:msg|e)\.title\)\?\.title \|\| ''/g)?.length).toBe(3)
  })
  test('went live is green and a switch is cyan, dot with label and game; white title, white separator; no red', () => {
    const rule = (kind) => CSS.match(new RegExp(`\\.hs-evt-${kind}\\s+\\.hs-evt-what\\s*\\{([^}]*)\\}`))?.[1] ?? ''
    expect(rule('live')).toMatch(/color:\s*var\(--hs-green\)/)
    expect(rule('live')).not.toContain('cyan')
    expect(rule('switch')).toMatch(/color:\s*var\(--hs-cyan\)/)
    expect(rule('switch')).not.toContain('green')
    expect(CSS).not.toContain('hs-evt-dot')
    expect(CSS).not.toMatch(/\.hs-evt-what\s*\{[^}]*--hs-red/)
    expect(CSS).toMatch(/\.hs-evt-title\s*\{\s*color:\s*var\(--hs-fg\)/)
    expect(CSS).toMatch(/\.hs-evt-sep\s*\{\s*color:\s*var\(--hs-fg\)/)
  })
})

describe('a #tag in a went-live title', () => {
  test('is rebuilt by the one DOM hashtag builder, so it is the magenta link every line has', () => {
    expect(MAIN).toContain('appendTextWithHashtags(evtTitle, rawTitle)')
    expect(MAIN).toContain('<span class="hs-evt-title">${escapeHtml(look.title)}</span>')
  })
  test('sits on a black cutout on the stream row, and nowhere else changes colour', () => {
    expect(CSS).toMatch(
      /\.hs-mc-stream-event\.hs-filled\s+\.hs-evt-title\s+\.hs-hashtag\s*\{[^}]*background:\s*var\(--hs-bg\)[^}]*padding:\s*0\s+var\(--brand-cut-pad-x\)/,
    )
    expect(CSS).not.toMatch(/\.hs-evt-title\s+\.hs-hashtag\s*\{[^}]*color:/)
  })
})

describe('both rows wear the stream fill', () => {
  test('went live, switched, and their followed-channel twins are the stream fill; the other event rows stay olive', () => {
    for (const c of ['event-online', 'event-update', 'event-follow event-online', 'event-follow event-update'])
      expect(eventFill(c)).toBe('stream')
    for (const c of ['event-offline', 'event-hype', 'event-poll', 'event-pred', 'event-emote', 'event-shoutout'])
      expect(eventFill(c)).toBe('olive')
  })
  test('the stream fill is #5f5f00 with a white label, and the olive token is still #808000', () => {
    const tokens = readFileSync(new URL('../src/multichat/styles/01-brand-tokens.css', import.meta.url), 'utf8')
    expect(tokens).toMatch(/--brand-fill-stream:\s*#5f5f00;/)
    expect(tokens).toMatch(/--brand-label-stream:\s*#ffffff;/)
    expect(tokens).toMatch(/--brand-fill-olive:\s*#808000;/)
    expect(BRAND.fills.stream).toBe('#5f5f00')
    expect(BRAND.fills.olive).toBe('#808000')
    expect(readFileSync(new URL('../src/multichat/styles/21-brand-rows.css', import.meta.url), 'utf8')).toMatch(
      /\.hs-fill-stream\s*\{\s*background:\s*var\(--brand-fill-stream\)/,
    )
  })
  test('the row class carries the fill and the look together', () => {
    expect(MAIN).toContain('hs-filled hs-fill-${evFill} hs-row-label')
    expect(MAIN).toContain('hs-evt-look hs-evt-${look.kind}')
    expect(MAIN).toContain('<span class="hs-evt-what">${escapeHtml(look.glyph)} ')
  })
})
