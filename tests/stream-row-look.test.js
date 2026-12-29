// A went-live row reads as the terminal draws it: `● went live — game` with a green dot and words (a switch's cyan), then ` · `
// and the stream's title; a game switch is the same look, `● switched to game`, no title. Both stay on the olive row.
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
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
    const l = streamRowLook('event-update', '[cyr] ◆ switched to Elden Ring', 'night two')
    expect(l).toEqual({ kind: 'switch', glyph: '●', what: 'switched to Elden Ring', title: '' })
  })
  test('a followed channel switch row never draws a title, a followed go-live keeps its own', () => {
    expect(streamRowLook('event-follow event-update', '[cyr] ◆ switched to Doom', 'rip and tear')?.title).toBe('')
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
  test('a look row keeps the olive fill and its name cutout, with an escaped title and the dim dot', () => {
    expect(branch).toContain('const evFill = eventFill(m.eventClass)')
    // the title is escaped inside streamTitleHtml (stream-title-emotes.js) before its emotes are drawn
    expect(branch).toContain('streamTitleHtml(look.title, chLc, evtPlat, titleFresh)')
    expect(branch).toContain('hs-evt-sep')
  })
  test('the three producers store the title with the row', () => {
    expect(MAIN.match(/title: streamRowLook\(eventClass, text, (?:msg|e)\.title\)\?\.title \|\| ''/g)?.length).toBe(3)
  })
  test('went live is green and a switch is cyan, dot with label and game; white title, dim separator; no red', () => {
    const rule = (kind) => CSS.match(new RegExp(`\\.hs-evt-${kind}\\s+\\.hs-evt-what\\s*\\{([^}]*)\\}`))?.[1] ?? ''
    expect(rule('live')).toMatch(/color:\s*var\(--hs-green\)/)
    expect(rule('live')).not.toContain('cyan')
    expect(rule('switch')).toMatch(/color:\s*var\(--hs-cyan\)/)
    expect(rule('switch')).not.toContain('green')
    expect(CSS).not.toContain('hs-evt-dot')
    expect(CSS).not.toMatch(/\.hs-evt-what\s*\{[^}]*--hs-red/)
    expect(CSS).toMatch(/\.hs-evt-title\s*\{\s*color:\s*var\(--hs-fg\)/)
    expect(CSS).toMatch(/\.hs-evt-sep\s*\{\s*color:\s*var\(--hs-dim\)/)
  })
})

describe('a #tag in a went-live title', () => {
  test('is rebuilt by the one DOM hashtag builder, so it is the magenta link every line has', () => {
    expect(MAIN).toContain('appendTextWithHashtags(evtTitle, rawTitle)')
    expect(MAIN).toContain('<span class="hs-evt-title">${escapeHtml(look.title)}</span>')
  })
  test('sits on a black cutout on the olive row, and nowhere else changes colour', () => {
    expect(CSS).toMatch(
      /\.hs-mc-stream-event\.hs-filled\s+\.hs-evt-title\s+\.hs-hashtag\s*\{[^}]*background:\s*var\(--hs-bg\)[^}]*padding:\s*0\s+var\(--brand-cut-pad-x\)/,
    )
    expect(CSS).not.toMatch(/\.hs-evt-title\s+\.hs-hashtag\s*\{[^}]*color:/)
  })
})

describe('both rows wear the olive fill', () => {
  test('went live, switched to, and their followed-channel twins are olive', () => {
    for (const c of ['event-online', 'event-update', 'event-follow event-online', 'event-follow event-update'])
      expect(eventFill(c)).toBe('olive')
  })
  test('the row class carries the fill and the look together', () => {
    expect(MAIN).toContain('hs-filled hs-fill-${evFill} hs-row-label')
    expect(MAIN).toContain('hs-evt-look hs-evt-${look.kind}')
    expect(MAIN).toContain('<span class="hs-evt-what">${escapeHtml(look.glyph)} ')
  })
})
