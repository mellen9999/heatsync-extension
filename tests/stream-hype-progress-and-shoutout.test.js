// A connected streamer's hype train progress and shoutouts, as the server fans them out (stream:hype-progress,
// stream:shoutout). The worker hands them to the tabs as stream_event; the multichat draws a shoutout as an olive row
// on the raid switch, and rewrites the ONE hype row with the level and percent (hype-row.js) instead of adding a row
// per tick. Same switches as the start and end rows: hype for the train, raid for a shoutout.
import { afterEach, describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { bootSw, disposeAll } from './harness/sw.js'

afterEach(disposeAll)

const src = (...p) => readFileSync(join(import.meta.dir, '..', 'src', ...p), 'utf8')
const AUTH = { name: 'auth', value: 'tok-1', domain: 'heatsync.org' }
const got = async (frame) => {
  const sw = await bootSw({ cookies: [AUTH], tabs: [{ id: 7, url: 'https://www.twitch.tv/vorbo' }], sockets: 'open' })
  sw.socket().receive(frame)
  await sw.settle()
  return sw.broadcasts('stream_event').map((m) => m.message)
}

describe('worker -> tabs', () => {
  test('a hype train standing reaches the tabs with its level and percent', async () => {
    const [m] = await got({ type: 'stream:hype-progress', platform: 'twitch', channel: 'vorbo', level: 3, percent: 62 })
    expect(m).toMatchObject({
      eventType: 'stream:hype-progress',
      platform: 'twitch',
      channel: 'vorbo',
      level: 3,
      percent: 62,
    })
  })
  test('a shoutout either way reaches the tabs, the direction held to two words and the name capped', async () => {
    const [out] = await got({
      type: 'stream:shoutout',
      platform: 'twitch',
      channel: 'vorbo',
      dir: 'out',
      user: 'Beta',
      viewers: 120,
    })
    expect(out).toMatchObject({ eventType: 'stream:shoutout', dir: 'out', user: 'Beta', viewers: 120 })
    const [inn] = await got({
      type: 'stream:shoutout',
      platform: 'twitch',
      channel: 'vorbo',
      dir: 'in',
      user: 'G'.repeat(200),
    })
    expect(inn.dir).toBe('in')
    expect(inn.user.length).toBe(40)
    const [odd] = await got({ type: 'stream:shoutout', platform: 'twitch', channel: 'vorbo', dir: 'sideways', user: 5 })
    expect(odd).toMatchObject({ dir: 'out', user: '' })
  })
})

function hypeRows() {
  return new Function(
    `${src('multichat', 'hype-row.js')}; return { noteHypeRow, dropHypeRow, rewriteHypeRow, hypeRows }`,
  )()
}
const ring = (...items) => ({ tail: (n) => items.slice(-n) })

describe('the one hype row (hype-row.js)', () => {
  test('rewrites the row where it sits and moves its revision, so the diff rebuilds just that line', () => {
    const { noteHypeRow, rewriteHypeRow } = hypeRows()
    const row = { type: 'stream-event', text: '[a] hype train started' }
    noteHypeRow('a', row)
    expect(rewriteHypeRow('a', '[a] hype train level 2 · 5%', [ring({ x: 1 }, row)])).toBe(true)
    expect(row).toMatchObject({ text: '[a] hype train level 2 · 5%', _rev: 1 })
    rewriteHypeRow('a', '[a] hype train level 2 · 9%', [ring(row)])
    expect(row._rev).toBe(2)
  })
  test('says no for a row that is not tracked, left its buffer, or has no buffer, and touches nothing', () => {
    const { noteHypeRow, rewriteHypeRow, dropHypeRow } = hypeRows()
    const row = { text: 'x' }
    expect(rewriteHypeRow('a', 'y', [ring(row)])).toBe(false)
    noteHypeRow('a', row)
    expect(rewriteHypeRow('a', 'y', [ring({ other: 1 })])).toBe(false)
    expect(rewriteHypeRow('a', 'y', [undefined, null])).toBe(false)
    expect(row).toEqual({ text: 'x' })
    dropHypeRow('a')
    expect(rewriteHypeRow('a', 'y', [ring(row)])).toBe(false)
  })
  test('rooms keep their own row, and the table is bounded', () => {
    const { noteHypeRow, rewriteHypeRow, hypeRows: rows } = hypeRows()
    const a = { text: 'a' },
      b = { text: 'b' }
    noteHypeRow('a', a)
    noteHypeRow('b', b)
    rewriteHypeRow('b', 'b2', [ring(a, b)])
    expect([a.text, b.text]).toEqual(['a', 'b2'])
    for (let i = 0; i < 500; i++) noteHypeRow(`c${i}`, { text: 'c' })
    expect(rows.size).toBeLessThanOrEqual(200)
  })
})

describe('the multichat wiring (read from its callers)', () => {
  const main = src('multichat', 'main.js')
  test('hype progress is gated on the hype switch, bounded, and rewrites before it dedups or draws', () => {
    expect(main).toMatch(
      /stream:hype-progress'\) \{[\s\S]{0,400}!hermesToggles\?\.hype[\s\S]{0,200}mc_main_ev_hype_progress/,
    )
    expect(main.indexOf('rewriteHypeRow(channel, text')).toBeGreaterThan(0)
    expect(main.indexOf('rewriteHypeRow(channel, text')).toBeLessThan(main.indexOf('const dedupKey'))
    expect(main).toMatch(/noteHypeRow\(channel, evt\)/)
    expect(main).toMatch(/dropHypeRow\(channel\)/)
  })
  test('a shoutout is gated on the raid switch and worded by direction', () => {
    expect(main).toMatch(
      /stream:shoutout'\) \{[\s\S]{0,300}!hermesToggles\?\.raid[\s\S]{0,300}mc_main_ev_shoutout_in' : 'mc_main_ev_shoutout_out'/,
    )
    expect(src('multichat', 'main-messages.js')).toContain("'event-shoutout': 'raid'")
  })
  test('the row is olive, a shoutout lights the tab and a progress tick does not, and the diff rebuilds a re-worded row', () => {
    const fills = src('multichat', 'fill-family.js')
    expect(fills).toMatch(/event-\(\?:update\|online\)\\b\/, 'stream'/)
    expect(fills).toMatch(/event-\(\?:offline\|hype\|poll\|pred\|emote\|shoutout\)\\b\/, 'olive'/)
    const light = src('multichat', 'stream-tab-light.js')
    expect(light).toContain("'stream:shoutout'")
    expect(light).not.toContain('hype-progress')
    expect(src('multichat', 'main-live.js')).toContain("existing.dataset.hsRev || ''")
    expect(src('multichat', 'main-messages.js')).toContain('div.dataset.hsRev')
    expect(readFileSync(join(import.meta.dir, '..', 'build.js'), 'utf8')).toContain("'hype-row.js'")
  })
})
