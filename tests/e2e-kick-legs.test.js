import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8')
const run = read('scripts/e2e/run.ts')

// the nightly shards pick scenarios by family (--only s5 takes s5-kick), so a leg that is
// registered runs at night: these two must stay registered, and must go to kick
test('the outage and the locale read each have a kick leg in the runner', () => {
  expect(run).toContain("['s5-kick', s5Kick]")
  expect(run).toContain("['s27-kick', s27Kick]")
})

test('the kick legs open kick, not twitch', () => {
  const s5 = read('scripts/e2e/s5-outage.ts')
  const s27 = read('scripts/e2e/s27-locale.ts')
  expect(s5).toContain("export const s5Kick = () => s5('kick')")
  expect(s5).toContain('https://kick.com/${ch}')
  expect(s27).toContain("export const s27Kick = () => s27('kick')")
  expect(s27).toContain('https://kick.com/${ch}')
  // the twitch legs are unchanged in name, so the shards and the known-issue list still find them
  expect(run).toContain("['s5-outage', s5Outage]")
  expect(run).toContain("['s27-locale', s27Locale]")
})

test('the kick outage also takes kick.com and its file host down', () => {
  const s5 = read('scripts/e2e/s5-outage.ts')
  expect(s5).toContain("const KICK_HOSTS = ['kick.com']")
  expect(s5).toContain('files\\.kick\\.com')
})

test("s27's quiet checks pass and fail under one name, so a flake on a fresh profile is forgiven", () => {
  // the rerun forgives a finding only when it sees a check of the SAME name pass; "the page threw" /
  // "no page errors" were two names, so one stray watchdog line counted red with a quiet rerun
  const s27 = read('scripts/e2e/s27-locale.ts')
  expect(s27).toContain('badAs(`${tag}: watchdog ring quiet`')
  expect(s27).toContain('ok(`${tag}: watchdog ring quiet`)')
  expect(s27).toContain('badAs(`${tag}: no page errors`')
  expect(s27).toContain('ok(`${tag}: no page errors`)')
})

test("s27's kick leg reads words on a busy kick room, not the busiest", () => {
  // kick's busiest room starves its own page (s25's known entry): on 12-20/21 every tour, menu and card
  // click of the kick leg timed out or landed on a row that had slid away, twice in a row, and said
  // nothing about the words. The sixth busiest still flows names to click
  const s27 = read('scripts/e2e/s27-locale.ts')
  expect(s27).toContain("plat === 'kick' ? await calmerKick()")
  expect(s27).toContain("liveChannels('kick', 6)")
})
