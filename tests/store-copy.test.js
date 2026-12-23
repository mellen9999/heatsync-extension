import { describe, expect, test } from 'bun:test'
import { existsSync, readdirSync, readFileSync } from 'node:fs'

// the store-facing words say what the extension does now: you save emotes on your device with no
// account, and an account keeps them everywhere. no count of how much is stored, no slots, no
// inventory (scripts/check-copy-words.ts is the gate; this pins the live lines and their shape).
const CWS_SUMMARY_MAX = 132
const AMO_SUMMARY_MAX = 250
const root = new URL('../', import.meta.url)
const text = (p) => readFileSync(new URL(p, root), 'utf8')
const locales = readdirSync(new URL('src/_locales', root)).sort()
const read = (loc) => JSON.parse(text(`src/_locales/${loc}/messages.json`))
// a fenced block under a heading of docs/STORE-LISTING.md, as scripts/amo-update-listing.js reads it
const block = (heading) => {
  const s = text('docs/STORE-LISTING.md')
  const from = s.indexOf(heading)
  expect(from, heading).toBeGreaterThan(-1)
  const m = s.slice(from).match(/```\n([\s\S]*?)\n```/)
  return m[1]
}

const SHORT =
  'one panel for twitch, kick + youtube live chat. save your own emotes on this device and use them in any channel, no account needed'
const AMO =
  'twitch, kick + youtube live chat in one tabbed panel: tabs, mentions, whispers, no account needed to read. save your own emotes on your device for any channel, no account needed; sign in to keep them everywhere. free, open source.'
const BULLET =
  'emotes everywhere: 7tv, bttv and ffz emotes, paints and badges draw on their own, in twitch, kick and youtube chat. type a word and press tab to turn it into the picture. save your own emotes on your device and type them in any channel, no account needed; sign in to keep them everywhere.'

describe('store copy: the device list', () => {
  test('the english store summary says save on this device, no account', () => {
    expect(read('en').manifest_description.message).toBe(SHORT)
    expect(SHORT.length).toBeLessThanOrEqual(CWS_SUMMARY_MAX)
    expect(block('## name and short description')).toBe(SHORT)
  })

  test('the amo summary and the long description say the same thing', () => {
    expect(block('## AMO Summary')).toBe(AMO)
    expect(AMO.length).toBeLessThanOrEqual(AMO_SUMMARY_MAX)
    const long = block('## AMO / CWS Description')
    expect(long).toContain('saved on your device, no account')
    expect(long).toContain('sign in to keep them everywhere; uploading your own needs an account')
  })

  test('the kit long.txt carries the exact emotes bullet', () => {
    expect(text('docs/store-listing-kit/long.txt')).toContain(`• ${BULLET}\n`)
  })

  test('package.json says the same as the readme: your own saved emotes, no account', () => {
    const d = JSON.parse(text('package.json')).description
    expect(d).toContain('your own saved emotes in any channel, no account needed')
  })

  for (const loc of locales) {
    test(`${loc}: the store summary fits the chrome web store cap and is not a count`, () => {
      const m = read(loc).manifest_description.message
      expect(m.length).toBeLessThanOrEqual(CWS_SUMMARY_MAX)
      expect(m).not.toMatch(/\d/)
    })
  }

  test('every translated summary differs from the english (a locale left on the old line would not)', () => {
    for (const loc of locales.filter((l) => l !== 'en')) {
      expect(read(loc).manifest_description.message, loc).not.toBe(SHORT)
    }
  })

  test('the patch seeds cannot reintroduce a stale store line', () => {
    for (const loc of locales) {
      const p = `tools/patches/${loc}.json`
      if (!existsSync(new URL(p, root))) continue
      const seed = JSON.parse(text(p)).manifest_description
      if (seed === undefined) continue
      expect(seed, p).toBe(read(loc).manifest_description.message)
    }
  })

  test('each translated long description keeps the english shape: same bullets, no count', () => {
    const bullets = (s) => s.split('\n').filter((l) => l.startsWith('•')).length
    const want = bullets(block('## AMO / CWS Description'))
    for (const loc of locales.filter((l) => l !== 'en')) {
      const t = text(`docs/store-description/${loc}.txt`)
      expect(bullets(t), loc).toBe(want)
      expect(t, loc).not.toMatch(/(?<![\d.,])5[ ,.  ]?000(?!\d)/)
    }
  })
})
