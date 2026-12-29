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
  expect(lib).toContain('export async function liveKickCalmer(n: number, withEmotes = false)')
  expect(lib).toContain("liveNames('kick', KICK_SKIP + n)")
  expect(read('scripts/e2e/s27-locale.ts')).toContain('(await liveKickCalmer(1))[0]')
  expect(read('scripts/e2e/s20-scroll.ts')).toContain('await liveKickCalmer(3)')
  expect(read('scripts/e2e/s22-keys.ts')).toContain('await liveKickCalmer(4)')
  for (const f of ['s20-scroll', 's22-keys', 's27-locale'])
    expect(read(`scripts/e2e/${f}.ts`)).not.toContain("liveChannels('kick'")
})

test("s26's gates before the swap pass and fail under one name, so a gate that tripped once and held on the rerun is forgiven", () => {
  // 12-19..12-21: "the old build did not hold what the scenario saved" failed the first pass of the 1.7.136 leg
  // and the rerun passed the whole leg, but the pass was named by another text, so the rerun never
  // "held" the failed check and the job went red anyway
  const s26 = read('scripts/e2e/s26-upgrade.ts')
  expect(s26).toContain('const gate = `${name}: old build holds the saved state`')
  expect(s26).toContain('badAs(gate, `the old build did not hold what the scenario saved')
  expect(s26).toContain("badAs(gate, `the old build's chat never flowed")
  expect(s26).toContain('badAs(gate, `too little chat on')
  expect(s26).toContain('keys in snapshot A)`, gate)')
})

test("s26's gate takes a tab the old build added of its own, and says which ids it held when one is missing", () => {
  const s26 = read('scripts/e2e/s26-upgrade.ts')
  expect(s26).toContain('channels.every((c) => heldIds.includes(c.id))')
  expect(s26).toContain('held: heldIds')
})

test('s20 and s22 name a crashed leg by the leg, so a crash that held on the rerun is forgiven and the known list still reads its text', () => {
  // 12-19..12-21: a kick leg that died in one step and lived on the rerun counted red, because the crash was
  // named by its step and the rerun's pass by another check
  const s20 = read('scripts/e2e/s20-scroll.ts')
  const s22 = read('scripts/e2e/s22-keys.ts')
  expect(s20).toContain('`${name}: the leg ran to the end`')
  expect(s20).toContain('bad(`${name}: the leg crashed: ')
  expect(s22).toContain('bad(`${name}: crashed in "${step}"`, errorDetail(e), `${name}: the leg ran to the end`)')
  expect(s22).toContain('ok(`${name}: the leg ran to the end`)')
})

test('s24 reads a tab B that drew no site emote at all as a quiet chat, and keeps what the unblocked new pictures were', () => {
  const s24 = read('scripts/e2e/s24-native.ts')
  expect(s24).toContain('if (!nb.length) info(`${name}: tab B held no native emote in 60s')
  expect(s24).toContain('else if (!X || !Y) bad(`${name}: the two tabs shared no native emote in 60s')
  expect(s24).toContain("rowDrawn: !!x.closest('[data-heatsync-generation]')")
})

// 12-21 nightly: s2's browse click took no navigation on the runner, the 15s URL wait timed out, and the
// channel page still on screen was judged as browse (panel shown, no no-channel class) in both rounds.
// The click falls back to kick's router like the cards do, and a page that never got there is not judged
test("s2's kick browse hop goes through the router when the click did nothing, and judges only a page at /browse", () => {
  const s2 = read('scripts/e2e/s2-spa.ts')
  expect(s2).toContain("(window as any).next?.router?.push('/browse')")
  expect(s2).toContain("if (!br.path.startsWith('/browse')) info(")
  expect(s2).toContain("wrong(br) && br.path.startsWith('/browse')")
})
