/**
 * The slot colours (--hs-*) are written into a page by early-layout.js (top frames of twitch, kick, youtube) or
 * by theme-boot.js. A content script that paints with them in a document neither reaches gets transparent
 * boxes and unset text, so every manifest group that runs where early-layout does not carries theme-boot.js:
 * the youtube live chat frame (all_frames) and heatsync.org.
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'

for (const browser of ['chrome', 'firefox']) {
  describe(`${browser} manifest`, () => {
    const m = JSON.parse(readFileSync(new URL(`../src/manifests/${browser}.json`, import.meta.url), 'utf8'))
    const groups = m.content_scripts.filter((g) => (g.js || []).includes('shared-utils.js'))

    test('every shared-utils group outside early-layout reach also loads theme-boot.js', () => {
      const early = m.content_scripts.find((g) => (g.js || []).includes('early-layout.js'))
      const reach = new Set(early.matches)
      const outside = groups.filter((g) => g.all_frames || g.matches.some((x) => !reach.has(x)))
      expect(outside.length).toBeGreaterThan(1)
      for (const g of outside) expect(g.js).toContain('theme-boot.js')
    })

    test('theme-boot.js runs before the scripts that paint', () => {
      for (const g of groups.filter((x) => x.js.includes('theme-boot.js')))
        expect(g.js.indexOf('theme-boot.js')).toBeLessThan(g.js.indexOf('shared-utils.js'))
    })
  })
}
