/**
 * A line never draws the room's picture and then the sender's pick of the same word (the plain KEKW, then the
 * christmas one a beat later). The pick is filed by the server when it witnesses the line, so it can land after
 * the line did; a live line of a known heatsync sender with a word the room draws now waits a beat for it
 * (live-picks.js pickHeld) and draws once.
 *
 * The loop: a pane that paints a row whenever the real isMsgFiltered-side gate (pickHeld) lets it, reading the
 * word through the law as the row does (emote-law-read.js), recording every picture the row ever showed.
 * Real code: live-picks.js (pickMayCome, pickHeld, hsLivePick), the law's read. Stubs: the bundle's globals.
 */
import { afterEach, beforeEach, expect, setSystemTime, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const SRC = readFileSync(join(import.meta.dir, '..', 'src', 'multichat', 'live-picks.js'), 'utf8')
const PLAIN = 'https://cdn.7tv.app/emote/plain1/1x.webp'
const SANTA = 'https://cdn.7tv.app/emote/santa1/1x.webp'
const XMAS_REF = { url: SANTA, provider: '7tv', zeroWidth: false }

let known
let isSelfNow
let renders
let reprocess
let api

function load(room = { KEKW: { url: PLAIN } }) {
  renders = 0
  reprocess = 0
  known = new Set(['7'])
  isSelfNow = false
  const rows = []
  const lookupPublicEmote = (w) => room[w]
  api = new Function(
    'irc',
    'queueImmediateReprocess',
    'scheduleMergedRender',
    'hsMarksKnown',
    'isSelf',
    'lookupPublicEmote',
    `${SRC}\nreturn { pickHeld, hsLivePick, PICK_HOLD_MS }`,
  )(
    { getMessages: () => rows },
    () => reprocess++,
    () => renders++,
    (uid) => known.has(uid),
    () => isSelfNow,
    lookupPublicEmote,
  )
  api.rows = rows
}

beforeEach(() => {
  setSystemTime(new Date('2026-12-23T12:00:00Z'))
  load()
})
afterEach(() => setSystemTime())

const line = (over = {}) => ({
  id: 'm1',
  text: 'KEKW gm',
  user: 'zed',
  userId: '7',
  platform: 'twitch',
  time: Date.now(),
  ...over,
})

// what the pane draws for the word: the pick the row holds, else the room's picture
const drawn = (m) => (m.hsEmotes?.KEKW && !m.hsEmotes.KEKW.nm ? m.hsEmotes.KEKW.url : PLAIN)

/** the pane: ask to paint the row; paints only when not held; every paint is recorded */
function pane(m, seen) {
  return () => {
    if (api.pickHeld(m)) return false
    seen.push(drawn(m))
    return true
  }
}

test('the pick lands after the line: the row draws once, as the pick (no plain copy first)', () => {
  const m = line()
  api.rows.push(m)
  const seen = []
  const paint = pane(m, seen)
  expect(paint()).toBe(false) // arrives, waits
  expect(seen).toEqual([])
  api.hsLivePick({ channel: 'x', id: 'm1', hsEmotes: { KEKW: XMAS_REF } })
  expect(renders).toBe(1) // the held row is asked to draw now
  expect(paint()).toBe(true)
  expect(seen).toEqual([SANTA])
})

test('no pick comes: the row draws once, plain, when the wait is over', () => {
  const m = line()
  api.rows.push(m)
  const seen = []
  const paint = pane(m, seen)
  expect(paint()).toBe(false)
  setSystemTime(new Date(Date.now() + api.PICK_HOLD_MS + 5))
  expect(paint()).toBe(true)
  expect(paint()).toBe(true)
  expect(seen).toEqual([PLAIN, PLAIN])
})

test('a pick that lands after the wait still repaints the row (late, but kept)', () => {
  const m = line()
  api.rows.push(m)
  const seen = []
  const paint = pane(m, seen)
  paint()
  setSystemTime(new Date(Date.now() + api.PICK_HOLD_MS + 5))
  paint()
  api.hsLivePick({ channel: 'x', id: 'm1', hsEmotes: { KEKW: XMAS_REF } })
  expect(reprocess).toBe(1)
  expect(m._renderedHtml).toBeNull()
})

test('a line that cannot have a pick never waits', () => {
  const cases = {
    'your own line': () => (isSelfNow = true),
    'a sender not known to use heatsync': () => known.clear(),
    'a line with no word the room draws': () => {},
  }
  for (const [name, setup] of Object.entries(cases)) {
    load()
    setup()
    const m = name.startsWith('a line with no') ? line({ text: 'hello there' }) : line()
    expect([name, api.pickHeld(m)]).toEqual([name, false])
  }
  load()
  expect(api.pickHeld(line({ time: Date.now() - 60_000 }))).toBe(false) // history
  expect(api.pickHeld(line({ platform: 'kick' }))).toBe(false)
  expect(api.pickHeld(line({ type: 'notice' }))).toBe(false)
  expect(api.pickHeld(line({ hsEmotes: { KEKW: XMAS_REF } }))).toBe(false) // born with its pick
  expect(api.pickHeld(null)).toBe(false)
})

test('a server name-match is not a pick: the line still waits for the real one', () => {
  expect(api.pickHeld(line({ hsEmotes: { KEKW: { url: PLAIN, nm: true } } }))).toBe(true)
})

test('the pane holds the line through the real gate: isMsgFiltered asks pickHeld', () => {
  const gate = readFileSync(join(import.meta.dir, '..', 'src', 'multichat', 'main-messages.js'), 'utf8')
  expect(gate).toContain('if (pickHeld(m)) return true')
})
