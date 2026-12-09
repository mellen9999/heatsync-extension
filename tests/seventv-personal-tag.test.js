// a 7tv personal set is tagged `personal: true` when captured: the emote law reads those above the room
// (everything else a sender holds reads below it), and a tag nobody sets would quietly demote them.

import { expect, test } from 'bun:test'
import { bgSource } from './bg-src.js'

const SRC = bgSource()
const a = SRC.indexOf('async function capture7TVPersonalEntitlement(')
const f0 = SRC.indexOf('const STV_PERSONAL_FLAGS_MAX')
const body = SRC.slice(f0, SRC.indexOf('\n}\n', a) + 3)

// the capture, run on its own: `flagsAnswer` is what /api/emote-flags says (a function of the asked ids, or a status)
function harness(set, flagsAnswer = () => ({ flags: {}, gone: [] })) {
  const asked = []
  const run = new Function(
    'fetchWithTimeout',
    'stvCheckShape',
    'log',
    'API_URL',
    `const seventvPersonalSets = new Map()\nconst _stvSetFetchAt = new Map()\n${body}\nreturn { seventvPersonalSets, capture7TVPersonalEntitlement }`,
  )
  const got = run(
    async (url) => {
      if (url.includes('/api/emote-flags')) {
        asked.push(url)
        const a = flagsAnswer(new URL(url).searchParams.get('ids').split(','))
        return typeof a === 'number' ? { ok: false, status: a } : { ok: true, json: async () => a }
      }
      return { ok: true, json: async () => set }
    },
    () => {},
    () => {},
    'https://hs.test',
  )
  return { ...got, asked }
}
const grant = (setId, uid) => ({
  object: { kind: 'EMOTE_SET', ref_id: setId, user: { connections: [{ platform: 'TWITCH', id: uid }] } },
})

test('a captured 7tv personal set marks every entry personal', async () => {
  const set = { emotes: [{ id: '01ABCDEFGHJKMNPQRSTVWXYZ00', name: 'Donk', flags: 0, data: { animated: false } }] }
  const { seventvPersonalSets, capture7TVPersonalEntitlement } = harness(set)
  await capture7TVPersonalEntitlement(grant('set1', '123'))
  const got = seventvPersonalSets.get('123')
  expect(got.Donk.personal).toBe(true)
  expect(got.Donk.source).toBe('7tv')
})

// 7tv's own sexual flag (bit 16 of the emote's flags, on the emote or its data; an active zero-width flag beside it
// must not hide it) is the warning the set itself carries
test("a captured 7tv personal set carries 7tv's sexual flag as nsfw", async () => {
  const set = {
    emotes: [
      { id: '01ABCDEFGHJKMNPQRSTVWXYZ01', name: 'Lewd', flags: 1, data: { flags: 65536 } },
      { id: '01ABCDEFGHJKMNPQRSTVWXYZ02', name: 'Lewd2', flags: 65536, data: {} },
      { id: '01ABCDEFGHJKMNPQRSTVWXYZ03', name: 'Clean', flags: 1, data: { flags: 256 } },
    ],
  }
  const { seventvPersonalSets, capture7TVPersonalEntitlement } = harness(set)
  await capture7TVPersonalEntitlement(grant('set2', '456'))
  const got = seventvPersonalSets.get('456')
  expect([got.Lewd.nsfw, got.Lewd2.nsfw, got.Clean.nsfw]).toEqual([true, true, false])
  expect(got.Lewd.zeroWidth).toBe(true)
})

// heatsync's scanner and mod flags (GET /api/emote-flags, one batched ask) hide a personal emote 7tv does not flag
test("a personal set carries heatsync's flags: labelled, always-blocked dropped, one ask for the whole set", async () => {
  const set = {
    emotes: [
      { id: 'FLAGGEDAAAA', name: 'Gory', flags: 0, data: {} },
      { id: 'BLOCKEDBBBB', name: 'Bad', flags: 0, data: {} },
      { id: 'CLEANCCCCCC', name: 'Fine', flags: 0, data: {} },
    ],
  }
  const { seventvPersonalSets, capture7TVPersonalEntitlement, asked } = harness(set, () => ({
    flags: { FLAGGEDAAAA: { cw_cats: ['gore'], nsfw: false } },
    gone: ['BLOCKEDBBBB'],
  }))
  await capture7TVPersonalEntitlement(grant('set3', '789'))
  const got = seventvPersonalSets.get('789')
  expect(got.Gory).toMatchObject({ nsfw: true, cw_cats: ['gore'] })
  expect(got.Bad).toBeUndefined()
  expect(got.Fine.nsfw).toBe(false)
  expect(got.Fine.cw_cats).toBeUndefined()
  expect(asked).toHaveLength(1)
})

test('flags unreadable: the set is not held at all (words, not pictures), and the failure is not re-asked at once', async () => {
  const set = { emotes: [{ id: 'CLEANCCCCCC', name: 'Fine', flags: 0, data: {} }] }
  for (const down of [503, () => ({ nope: 1 })]) {
    const { seventvPersonalSets, capture7TVPersonalEntitlement, asked } = harness(set, down)
    await capture7TVPersonalEntitlement(grant('set4', '1'))
    await capture7TVPersonalEntitlement(grant('set5', '2'))
    expect(seventvPersonalSets.size).toBe(0)
    expect(asked).toHaveLength(1)
  }
})

test('a set too big to check whole is not held, and ids not shaped like 7tv ids never reach the url', async () => {
  const big = {
    emotes: Array.from({ length: 501 }, (_, i) => ({
      id: `ID${String(i).padStart(8, '0')}`,
      name: `e${i}`,
      flags: 0,
      data: {},
    })),
  }
  const a = harness(big)
  await a.capture7TVPersonalEntitlement(grant('set6', '3'))
  expect(a.seventvPersonalSets.size).toBe(0)
  const odd = {
    emotes: [
      { id: 'x/../y&z', name: 'Odd', flags: 0, data: {} },
      { id: 'GOODIDGOODID', name: 'Ok', flags: 0, data: {} },
    ],
  }
  const b = harness(odd)
  await b.capture7TVPersonalEntitlement(grant('set7', '4'))
  expect(Object.keys(b.seventvPersonalSets.get('4'))).toEqual(['Ok'])
  expect(b.asked[0]).toBe('https://hs.test/api/emote-flags?p=7tv&ids=GOODIDGOODID')
})
