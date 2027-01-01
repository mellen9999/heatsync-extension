/**
 * An emote removed from your set in another app or on the site reaches this one at once, signed in:
 * the push is read now (not at the 60s poll, not behind the 10s throttle), a worker that reconnects reads
 * once, and the panel treats the name like a right-click here does (the box re-reads its chips, the
 * rows' next draw reads the kept copy). Wiring checks on the three files the path runs through.
 */

import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const src = (f) => readFileSync(join(import.meta.dir, '..', 'src', f), 'utf8')
const WS = src('background/05-ws.js')
const CORE = src('background/01-core.js')
const PANEL = src('multichat/emotes.js')

describe('the push is read at once', () => {
  test('a removal with a slot, an emote deleted for everyone, and a bulk refresh all schedule a read', () => {
    const removed = WS.slice(WS.indexOf("case 'emote:removed':"), WS.indexOf("case 'emote:added':"))
    expect(removed).toContain('msg.slot !== undefined || msg.hardDeleted')
    expect(removed).toContain('scheduleInventoryRefresh()')
    expect(WS).toMatch(/case 'emotes:refresh':[\s\S]{0,400}scheduleInventoryRefresh\(\)/)
  })

  test('the read skips the 10s throttle, waits for one already out, and is debounced under a second', () => {
    const fn = CORE.slice(CORE.indexOf('function scheduleInventoryRefresh()'))
    expect(fn.slice(0, 600)).toContain('await inventoryFetchPromise')
    expect(fn.slice(0, 600)).toContain('lastInventoryFetch = 0')
    expect(Number(/\}, (\d+)\)\n\}/.exec(fn)?.[1])).toBeLessThan(1000)
  })
})

describe('a reconnect catches up', () => {
  test('every auth after the first reads the set once, in the worker (not per tab)', () => {
    const authed = WS.slice(WS.indexOf("case 'authenticated':"), WS.indexOf("case 'account:changed':"))
    expect(authed).toMatch(/if \(wsAuthedOnce\) \{[\s\S]*scheduleInventoryRefresh\(\)[\s\S]*\}\s*wsAuthedOnce = true/)
  })
})

describe('the panel', () => {
  test('applies a name that left the list like a right-click: rows invalidated, box chips read again', () => {
    const fn = PANEL.slice(
      PANEL.indexOf('function applyLeftOwnEmotes()'),
      PANEL.indexOf('// Read back what a restart keeps'),
    )
    expect(fn).toContain('invalidateRenderedForEmotes(left)')
    expect(fn).toContain('rereadInputChips()')
    expect(fn).toContain('dropPick(p, lawBox())')
    // one pass per read, never a reprocess of every row
    expect(fn).not.toContain('reprocessEmoteTextInPlace')
  })
})
