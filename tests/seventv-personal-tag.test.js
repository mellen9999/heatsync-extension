// a 7tv personal set is tagged `personal: true` when captured: the emote law reads those above the room
// (everything else a sender holds reads below it), and a tag nobody sets would quietly demote them.

import { expect, test } from 'bun:test'
import { bgSource } from './bg-src.js'

const SRC = bgSource()
const a = SRC.indexOf('async function capture7TVPersonalEntitlement(')
const body = SRC.slice(a, SRC.indexOf('\n}\n', a) + 3)

test('a captured 7tv personal set marks every entry personal', async () => {
  const run = new Function(
    'fetchWithTimeout',
    'stvCheckShape',
    'log',
    `const seventvPersonalSets = new Map()\nconst _stvSetFetchAt = new Map()\n${body}\nreturn { seventvPersonalSets, capture7TVPersonalEntitlement }`,
  )
  const set = { emotes: [{ id: '01ABCDEFGHJKMNPQRSTVWXYZ00', name: 'Donk', flags: 0, data: { animated: false } }] }
  const { seventvPersonalSets, capture7TVPersonalEntitlement } = run(
    async () => ({ ok: true, json: async () => set }),
    () => {},
    () => {},
  )
  await capture7TVPersonalEntitlement({
    object: { kind: 'EMOTE_SET', ref_id: 'set1', user: { connections: [{ platform: 'TWITCH', id: '123' }] } },
  })
  const got = seventvPersonalSets.get('123')
  expect(got.Donk.personal).toBe(true)
  expect(got.Donk.source).toBe('7tv')
})

// a sender's 7tv personal set is fetched straight from 7tv, so 7tv's own sexual flag (bit 16 of the emote's flags,
// on the emote or its data; an active zero-width flag beside it must not hide it) is the only warning it carries
test("a captured 7tv personal set carries 7tv's sexual flag as nsfw", async () => {
  const run = new Function(
    'fetchWithTimeout',
    'stvCheckShape',
    'log',
    `const seventvPersonalSets = new Map()\nconst _stvSetFetchAt = new Map()\n${body}\nreturn { seventvPersonalSets, capture7TVPersonalEntitlement }`,
  )
  const set = {
    emotes: [
      { id: '01ABCDEFGHJKMNPQRSTVWXYZ01', name: 'Lewd', flags: 1, data: { flags: 65536 } },
      { id: '01ABCDEFGHJKMNPQRSTVWXYZ02', name: 'Lewd2', flags: 65536, data: {} },
      { id: '01ABCDEFGHJKMNPQRSTVWXYZ03', name: 'Clean', flags: 1, data: { flags: 256 } },
    ],
  }
  const { seventvPersonalSets, capture7TVPersonalEntitlement } = run(
    async () => ({ ok: true, json: async () => set }),
    () => {},
    () => {},
  )
  await capture7TVPersonalEntitlement({
    object: { kind: 'EMOTE_SET', ref_id: 'set2', user: { connections: [{ platform: 'TWITCH', id: '456' }] } },
  })
  const got = seventvPersonalSets.get('456')
  expect([got.Lewd.nsfw, got.Lewd2.nsfw, got.Clean.nsfw]).toEqual([true, true, false])
  expect(got.Lewd.zeroWidth).toBe(true)
})
