// your emotes (src/multichat/your-emotes.js): the overlay panel is in the bundle, every line it says exists in the
// catalog, and the signed-out edges that matter are held at source (the list itself is tested in emote-list-store.test.js).
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const ROOT = join(import.meta.dir, '..')
const read = (p) => readFileSync(join(ROOT, p), 'utf8')
const en = JSON.parse(read('src/_locales/en/messages.json'))

describe('your emotes in the overlay', () => {
  test('the panel is a module of the multichat bundle, after the rename prompt it uses', () => {
    const build = read('build.js')
    const at = build.indexOf("'your-emotes.js'")
    expect(at).toBeGreaterThan(build.indexOf("'emote-rename.js'"))
  })

  test('every mc_yours line the overlay says is in the catalog, in every language', () => {
    const used = new Set()
    for (const f of ['your-emotes.js', 'emotes.js', 'emote-rename.js', 'emote-upload.js'])
      for (const m of read(`src/multichat/${f}`).matchAll(/mc_yours_[a-z_]+/g)) used.add(m[0])
    expect(used.size).toBeGreaterThan(20)
    for (const k of used) expect(en[k], k).toBeDefined()
  })

  test('nothing is posted by the question itself: only the "yes" answer calls bring', () => {
    const src = read('src/multichat/your-emotes.js')
    const ask = src.slice(src.indexOf('async function hsYoursMaybeAsk'))
    expect(ask.match(/op: 'bring'/g)).toHaveLength(1)
    expect(ask).toContain("if (answer === 'yes')")
  })

  test('the keys line names the keys the panel answers', () => {
    const keys = en.mc_yours_keys.message
    for (const k of ['j k', 'r ', 'x ', 'p ', 'u d f', 'c ', 'v ', 'b ']) expect(keys).toContain(k)
  })
})

describe("a picture kept on this device is nobody else's vouch", () => {
  test('the native box never announces a device emote (its hash there is made up)', () => {
    expect(read('src/content/content.js')).toContain('if (!emote.hash || emote.device) continue')
  })
  test('a hashless device row still counts as a change of the inventory', () => {
    expect(read('src/content/content.js')).toContain('emoteInventory.map((e) => e.hash || e.url)')
  })
})

describe("the account's warm cache is never overwritten by the device list", () => {
  const auth = read('src/background/02-auth-live.js')
  test('the first poll with no token keeps the warm cache as it is (it may not be loaded yet)', () => {
    const at = auth.indexOf('keeping warm cache (fail 1/2)')
    expect(at).toBeGreaterThan(0)
    expect(auth.slice(at, auth.indexOf('return', at))).not.toContain('elRebuild')
  })
  test('the second poll and a 401 put the device list beside what is held, never in place of it', () => {
    // the account's part is never the thing handed over: no argument = what is held stays
    expect(auth.match(/await elRebuild\(\)/g)).toHaveLength(2)
    expect(auth).not.toContain('await elRebuild([])')
  })
})
