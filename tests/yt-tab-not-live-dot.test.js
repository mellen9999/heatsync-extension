// The server answers an offline youtube channel with status `not-live` — its
// commonest answer, since tabs auto-guess a youtube handle. The tab dot only
// cleared on `ended` / `error`, so a youtube-only tab lit by an earlier
// `connected` kept its red dot through every later "not live" until a reload.
import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const SOCIAL = readFileSync(join(import.meta.dir, '..', 'src', 'multichat', 'social.js'), 'utf8')

test('a not-live answer turns a youtube-only tab dark', () => {
  const at = SOCIAL.indexOf("if (msg.type === 'youtube_status')")
  const block = SOCIAL.slice(at, SOCIAL.indexOf('upsertNotice', at))
  expect(block).toMatch(/msg\.status === 'not-live'\)\s*\{\s*if \(isYtOnly\) tabEl\.dataset\.live = 'false'/)
})

// a replayed line lit a youtube-only tab of a channel that ended days before (12-26: the background replays its
// buffer, every line `replay`, to each surface that subscribes), until the server's next not-live answer
const ytRowSaysLive = (() => {
  const at = SOCIAL.indexOf('const YT_LIVE_ROW_FRESH_MS')
  const end = SOCIAL.indexOf('const _ytPaceLastEmit', at)
  return new Function(`${SOCIAL.slice(at, end)}; return ytRowSaysLive`)()
})()

test('a replayed or old youtube line is not a live signal; a fresh one is', () => {
  const now = 1_800_000_000_000
  expect(ytRowSaysLive({ replay: true, time: now }, now)).toBe(false)
  expect(ytRowSaysLive({ time: now - 3 * 86400_000 }, now)).toBe(false)
  expect(ytRowSaysLive({ time: now - 121_000 }, now)).toBe(false)
  expect(ytRowSaysLive({ time: now - 5_000 }, now)).toBe(true)
  expect(ytRowSaysLive({}, now)).toBe(true)
  expect(ytRowSaysLive(null, now)).toBe(false)
})

test('the youtube-only tab lights only from a line that says live', () => {
  const at = SOCIAL.indexOf('Instant-live signal for YT-only tabs')
  const block = SOCIAL.slice(at, SOCIAL.indexOf("tabEl.dataset.live = 'true'", at))
  expect(block).toContain('ytRowSaysLive(msg, Date.now())')
})
