// the twitch mod tools said "sign in to heatsync again" to people who never signed in. the words now
// say what is true: the heatsync-side tools need an account linked to twitch; ban, timeout and delete
// run on the browser's own twitch session and work without one.
import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const en = JSON.parse(readFileSync(join(import.meta.dir, '..', 'src', '_locales', 'en', 'messages.json'), 'utf8'))

test('the mod-tool account words never say "again" and name what still works without one', () => {
  const m = en.mc_mod_needs_account.message
  expect(m).not.toMatch(/again/)
  expect(m).toMatch(/heatsync account/)
  for (const w of ['ban', 'timeout', 'delete']) expect(m).toContain(w)
})

test('the held-message words do not claim a lapsed session either', () => {
  expect(en.mc_automod_signin.message).not.toMatch(/again|sign in/)
})
