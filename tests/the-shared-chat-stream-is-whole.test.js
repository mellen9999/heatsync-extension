/**
 * The one recorded chat stream every app draws (tests/fixtures/chat-parity.json): the real-browser run
 * (scripts/render-chat-parity.ts, nightly) compares what the panel draws to its rows; the desktop app and the
 * terminal hold a byte copy and compare theirs. This is the fast half: the file is whole, so a half-edited
 * stream or a row list that lost a step fails here, not a night later.
 */
import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'

const FX = JSON.parse(readFileSync(new URL('./fixtures/chat-parity.json', import.meta.url), 'utf8'))

test('every step has its own id, and a twitch step has its raw irc line too', () => {
  const ids = FX.frames.map((f) => f.id)
  expect(new Set(ids).size).toBe(ids.length)
  for (const f of FX.frames) {
    expect(typeof f.frame).toBe('object')
    if (f.frame.type === 'irc:message') {
      expect(f.irc.length).toBeGreaterThan(0)
      for (const l of f.irc) expect(l).toContain('@T@')
    }
  }
})

test('the stream covers every kind of row the apps promise', () => {
  const ids = new Set(FX.frames.map((f) => f.id))
  for (const id of [
    't-plain',
    't-action',
    't-reply',
    't-emotes',
    't-first',
    't-mention',
    't-cheer',
    't-redeem',
    't-sub',
    't-subgift',
    't-raid',
    't-announce',
    't-delete',
    't-timeout',
    'k-plain',
    'k-emote',
    'k-sub',
    'y-plain',
    'y-super',
    's-live',
    's-switch',
    'w-whisper',
  ]) {
    expect(ids.has(id)).toBe(true)
  }
})

test('the golden rows come one per drawn line and name what each is', () => {
  expect(FX.rows.length).toBeGreaterThan(20)
  for (const r of FX.rows) {
    expect(['chat', 'action', 'notice', 'event']).toContain(r.kind)
    expect(['T', 'K', 'Y']).toContain(r.mark)
  }
  expect(FX.whispers.length).toBe(1)
})

test('every settled difference says which app, what it does to which row, and why', () => {
  for (const o of FX.settled) {
    expect(['ext', 'tui', 'desktop']).toContain(o.app)
    expect(['set', 'drop', 'insert']).toContain(o.op)
    expect(Number.isInteger(o.at) && o.at >= 0 && o.at <= FX.rows.length).toBe(true)
    expect(o.why.length).toBeGreaterThan(20)
    if (o.op !== 'drop') expect(typeof o.row).toBe('object')
    // a row only an app draws stands before a golden row; a change names a row that exists
    if (o.op !== 'insert') expect(o.at).toBeLessThan(FX.rows.length)
  }
  // an app has one change to a golden row, so the compare never has to choose between two
  const keys = FX.settled.filter((o) => o.op !== 'insert').map((o) => `${o.app}:${o.at}`)
  expect(new Set(keys).size).toBe(keys.length)
})

test("the three label lines read as the site's words: first and redeem take a glyph, highlight none", () => {
  const labels = FX.rows.filter((r) => r.label).map((r) => `${r.flags.join(',')}=${r.label}`)
  expect(labels).toEqual([
    'first=◇ first message in this channel',
    'highlight=highlighted message',
    'redeem=◆ channel point redeem',
  ])
})
