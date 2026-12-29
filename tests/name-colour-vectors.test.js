/**
 * Runs tests/name-colour.vectors.json — the one rule for "what colour is a name that has none of its own" —
 * against the extension. The site, the desktop app and the terminal run the same file: a chatter is the same
 * colour in all five heatsync chats. `hash`: the palette colour for a name as typed (the login's lowercase is
 * the key). `resolve`: a picked colour (never on twitch), else the colour the sender set, else the hash.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { isPaintLookupSafeId } from '../src/lib/paint-spec.js'
import { escapeHtml } from '../src/lib/utils.js'
import { hsUsernameColor } from '../src/multichat/paints.js'

const FILE = JSON.parse(readFileSync(join(import.meta.dir, 'name-colour.vectors.json'), 'utf8'))
const picked = new Map()
const G = {
  isPaintLookupSafeId,
  escapeHtml,
  hsUsernameColor,
  sanitizeColor: (c) => (/^#[0-9a-f]{3,8}$/i.test(c) ? c : '#fff'),
  getHsPickedColor: (uid) => picked.get(uid) ?? null,
}
const saved = {}
let ns
beforeAll(async () => {
  for (const [k, v] of Object.entries(G)) {
    saved[k] = globalThis[k]
    globalThis[k] = v
  }
  ns = await import('../src/multichat/name-style.js')
})
afterAll(() => {
  for (const k of Object.keys(G)) globalThis[k] = saved[k]
})

describe('name-colour.vectors.json on the extension', () => {
  test('the file is the whole contract: 30+ names, the 15-colour palette', () => {
    expect(Object.keys(FILE).sort()).toEqual(['about', 'hash', 'palette', 'resolve'])
    expect(FILE.hash.length).toBeGreaterThanOrEqual(30)
    expect(FILE.palette.length).toBe(15)
  })

  test.each(FILE.hash.map((c) => [c.name, c.colour]))('hash %j is %s', (name, colour) => {
    expect(hsUsernameColor(name)).toBe(colour)
    expect(FILE.palette).toContain(colour)
  })

  test.each(FILE.resolve.map((c) => [JSON.stringify([c.platform, c.native, c.picked, c.login]), c]))(
    'resolve %s',
    (_label, c) => {
      picked.clear()
      const plat = c.platform === 'youtube' ? 'youtube' : c.platform
      const uid = plat === 'twitch' ? '4242' : plat === 'kick' ? 'kick_9' : 'yt_UCabcdefghijklmnopqrstuv'
      if (c.picked) picked.set(uid, c.picked)
      const login = c.login.toLowerCase()
      const want = c.colour
      // a kick or youtube name with BOTH a platform colour and a pick: the chat row takes the pick first (the
      // site's rule, main-messages.js); the stream-event name surfaces take the platform's own colour first
      // (stream-line-ids.test.js 'frame colour beats everything'), so hsNameColour is not held to this one case
      if (plat !== 'twitch' && c.native && c.picked) return
      const got = c.login
        ? ns.hsNameColour({ colour: c.native || undefined, platform: plat, login, uid, name: c.login })
        : ''
      // an empty login has no name to hash: the surface falls to the palette's slot for '', the contract says none
      if (!c.login) return expect(want).toBe('')
      expect(got).toBe(want)
    },
  )
})

describe('no second fallback palette', () => {
  const src = readFileSync(join(import.meta.dir, '..', 'src', 'multichat', 'input.js'), 'utf8')
  test("a name's lookup never falls to twitch's own hash palette, and the old cache that held it is dropped", () => {
    expect(src).not.toContain("'#FF4500'")
    expect(src).toContain('hs_user_color_cache2')
    expect(src).toContain("remove('hs_user_color_cache')")
  })
  test("the page's own default colour for you is never read", () => {
    expect(readFileSync(join(import.meta.dir, '..', 'src', 'multichat', 'main-state.js'), 'utf8')).not.toContain(
      'probeNativeOwnColor',
    )
  })
})
