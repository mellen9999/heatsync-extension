// A went-live row reads like the terminal's mentions tab: `● went live — game` in green, then the stream's
// title; a game switch `→ switched to game` in cyan. On the chat's black, no fill, no stripe.
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { streamEventTitle, streamRowLook } from '../src/multichat/stream-line-ids.js'
import { mainSource } from './main-src.js'

const read = (...p) => readFileSync(join(import.meta.dir, '..', ...p), 'utf8')
const MAIN = mainSource()
const CSS = read('src', 'multichat', 'styles', '02-tab-bar.css')

describe('streamRowLook', () => {
  test('a went-live row is a green label with the game, and carries the title', () => {
    const l = streamRowLook('event-online', '[cyr] ◆ went live — Doom', 'speedruns all night')
    expect(l).toEqual({ kind: 'live', glyph: '●', what: 'went live — Doom', title: 'speedruns all night' })
  })
  test('a followed channel row (event-follow event-online) looks the same', () => {
    expect(streamRowLook('event-follow event-online', '[cyr] ◆ went live', 't')?.kind).toBe('live')
  })
  test('a switch is a cyan label with the game', () => {
    const l = streamRowLook('event-update', '[cyr] ◆ switched to Elden Ring', 'night two')
    expect(l).toEqual({ kind: 'switch', glyph: '→', what: 'switched to Elden Ring', title: 'night two' })
  })
  test('a row stored before titles existed draws without one', () => {
    expect(streamRowLook('event-update', '[cyr] ◆ switched to Doom')?.title).toBe('')
  })
  test('offline and every other event keep their fill', () => {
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
  test('a look row takes no fill, an escaped title and the dim dot', () => {
    expect(branch).toContain("const evFill = look ? '' : eventFill(m.eventClass)")
    expect(branch).toContain('escapeHtml(look.title)')
    expect(branch).toContain('hs-evt-sep')
  })
  test('the three producers store the title with the row', () => {
    expect(MAIN.match(/title: streamRowLook\(eventClass, text, (?:msg|e)\.title\)\?\.title \|\| ''/g)?.length).toBe(3)
  })
  test('green for live, cyan for a switch, white title, dim dot, no stripe', () => {
    expect(CSS).toMatch(/\.hs-evt-live\s+\.hs-evt-what\s*\{\s*color:\s*var\(--hs-green\)/)
    expect(CSS).toMatch(/\.hs-evt-switch\s+\.hs-evt-what\s*\{\s*color:\s*var\(--hs-cyan\)/)
    expect(CSS).toMatch(/\.hs-evt-title\s*\{\s*color:\s*var\(--hs-fg\)/)
    expect(CSS).toMatch(/\.hs-evt-sep\s*\{\s*color:\s*var\(--hs-dim\)/)
    expect(CSS).toMatch(/\.hs-evt-look\s*\{\s*border-left:\s*0/)
    expect(CSS).toMatch(/\.hs-evt-look\s*\{\s*padding-inline:\s*6px 4px/)
  })
})
