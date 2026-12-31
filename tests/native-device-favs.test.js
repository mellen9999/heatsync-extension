// the native picker's "mine" tab signed out shows the favourites kept on this device (chrome.storage.local
// `emote_favorites`), not only a login wall. Real code: native-device-favs.js; the picker wiring is read from source.
import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const read = (p) => readFileSync(join(import.meta.dir, '..', p), 'utf8')
const SRC = read('src/content/native-device-favs.js')

function load(stored, throws = false, device) {
  const browser = {
    storage: {
      local: {
        get: async (k) => {
          if (throws) throw new Error('storage gone')
          // `stored` is the account's copy; `device` is this device's own store, when it has one
          const keys = [].concat(k)
          const out = {}
          if (stored !== undefined && keys.includes('emote_favorites')) out.emote_favorites = stored
          if (device !== undefined && keys.includes('emote_favorites_device')) out.emote_favorites_device = device
          return out
        },
      },
    },
  }
  return new Function('browser', `${SRC}\nreturn { hsNativeDeviceFavs, hsNativeDeviceFavsLoad }`)(browser)
}

const fav = (over = {}) => ({ name: 'KEKW', url: 'https://cdn.7tv.app/emote/abc/1x.webp', provider: '7tv', ...over })

test('stored favourites come back as picker emotes, in order', async () => {
  const m = load([fav(), fav({ name: 'Pog', hash: 'h1', zeroWidth: true, animated: false })])
  const got = await m.hsNativeDeviceFavsLoad()
  expect(got.map((e) => e.name)).toEqual(['KEKW', 'Pog'])
  expect(got[1]).toMatchObject({ hash: 'h1', zeroWidth: true, animated: false })
})

test('nothing stored, a bad shape, or a storage failure is an empty list, never a throw', async () => {
  expect(await load(undefined).hsNativeDeviceFavsLoad()).toEqual([])
  expect(await load('junk').hsNativeDeviceFavsLoad()).toEqual([])
  expect(await load([], true).hsNativeDeviceFavsLoad()).toEqual([])
})

test('a record that is not a name and an https picture is dropped; the list is capped at 32', () => {
  const m = load()
  const bad = [
    null,
    5,
    { name: '', url: 'https://x/y' },
    fav({ url: 'http://x/y' }),
    fav({ url: 'javascript:1' }),
    fav({ name: 'n'.repeat(101) }),
  ]
  expect(m.hsNativeDeviceFavs(bad)).toEqual([])
  const many = Array.from({ length: 40 }, (_, i) => fav({ name: `e${i}` }))
  expect(m.hsNativeDeviceFavs(many)).toHaveLength(32)
})

test('the picker reads them only signed out, shows them on the mine tab, and the build embeds the module', () => {
  const btn = read('src/content/heatsync-button.js')
  expect(btn).toContain('if (cachedAuthToken === null) deviceFavsCache = await hsNativeDeviceFavsLoad()')
  expect(btn).toContain('pickerShown(isLoggedIn ? inventoryEmotesCache : deviceFavsCache)')
  expect(btn).toMatch(/currentTab === 'mine' && !isLoggedIn\) \{\n\s*const note/)
  expect(read('build.js')).toContain("'content/native-device-favs.js'")
})

test("the device's own list shows whole (past the account's 32), and a store that is no list falls back to the copy", async () => {
  const many = Array.from({ length: 40 }, (_, i) => fav({ name: `e${i}`, u: i }))
  const got = await load([fav({ name: 'copy' })], false, { list: many, base: [] }).hsNativeDeviceFavsLoad()
  expect(got).toHaveLength(40)
  expect(got[39].name).toBe('e39')
  expect(got[0]).not.toHaveProperty('u')
  const junk = await load([fav({ name: 'copy' })], false, 'junk').hsNativeDeviceFavsLoad()
  expect(junk.map((e) => e.name)).toEqual(['copy'])
})
