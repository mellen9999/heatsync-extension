import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { SETTINGS } from '../src/lib/settings-schema.js'
import { mainSource } from './main-src.js'

// the 12-24 settings audit: what was cut or merged, and that nothing still reads or writes what is gone.
const src = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8')
const keys = new Set(SETTINGS.map((d) => d.key))
const strings = (code) => code.replace(/\/\/.*$/gm, '')

describe('weapons switch (viewer_show_weapon)', () => {
  test('is gone from the registry, the worker, the cw tables and the embed gate', () => {
    expect(keys.has('viewer_show_weapon')).toBe(false)
    for (const p of [
      'src/background/01-core.js',
      'src/background/02-auth-live.js',
      'src/background/03-identity-cosmetics.js',
      'src/lib/emote-cw.js',
      'src/multichat/feed-embed.js',
    ])
      expect(strings(src(p)), p).not.toMatch(/viewer_show_weapon|viewerShowWeapon|include_weapons/)
  })
  test('an old device lets go of the stored value', () => {
    const fn = mainSource()
    expect(fn).toMatch(/ORPHAN_LOCAL_KEYS = \[[^\]]*'viewer_show_weapon'/)
    expect(fn).toContain('browser.storage.local.remove(ORPHAN_LOCAL_KEYS)')
  })
})
