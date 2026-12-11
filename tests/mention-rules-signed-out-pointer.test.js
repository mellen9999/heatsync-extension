// signed out, the mention-rules line says what needs the account and points at what works on the device:
// word alerts live in filter rules. The pointer names the group by its own (translated) title.
import { expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const ROOT = join(import.meta.dir, '..', 'src', '_locales')
const load = (c) => JSON.parse(readFileSync(join(ROOT, c, 'messages.json'), 'utf8'))

test('english: names the account need, then the on-device word alerts and where they are', () => {
  const m = load('en').mc_mr_signin.message
  expect(m).toMatch(/needs? a heatsync account/)
  expect(m).toContain('word alerts on this device')
  expect(m).toContain(load('en').mc_settings_filter_rules.message)
})

test('every language points at filter rules by that language’s own name for them', () => {
  for (const c of readdirSync(ROOT)) {
    const d = load(c)
    expect(d.mc_mr_signin.message).toContain(d.mc_settings_filter_rules.message)
  }
})
