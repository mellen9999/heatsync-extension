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

test('the kick legs of words and reader read on a busy kick room, not the busiest, through one helper', () => {
  // kick's busiest room starves its own page (s25's known entry): on 12-20/21 every tour, menu and card
  // click of the words leg, and the reader's pill and composer clicks, timed out. The sixth busiest still
  // flows names to click. One helper picks it, so no leg picks its own
  const lib = read('scripts/e2e/lib.ts')
  expect(lib).toContain('export async function liveKickCalmer(n: number)')
  expect(lib).toContain("liveChannels('kick', KICK_SKIP + n)")
  expect(read('scripts/e2e/s27-locale.ts')).toContain('(await liveKickCalmer(1))[0]')
  expect(read('scripts/e2e/s20-scroll.ts')).toContain('await liveKickCalmer(3)')
  expect(read('scripts/e2e/s22-keys.ts')).toContain('await liveKickCalmer(4)')
  for (const f of ['s20-scroll', 's22-keys', 's27-locale'])
    expect(read(`scripts/e2e/${f}.ts`)).not.toContain("liveChannels('kick'")
})
