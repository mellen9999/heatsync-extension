/**
 * A badge is drawn 18 CSS px but every provider's answer is its smallest file (18px): on a screen above 1x
 * (the owner's chromium runs --force-device-scale-factor=1.25, a laptop is 1.5 to 2, browser zoom does it too)
 * that stretched 18 real pixels over 22 or more and read blurry. Every badge img now offers its files as 1x/2x/4x
 * (7tv 1x-4x) and the browser takes the one at least as dense as the screen, at the same 18px layout size.
 * Twitch is the badge the owner saw; ffz, 7tv, chatterino and heatsync's sub badge follow the same rule
 * (the desktop app's src/images/url.rs badge_rung is the same table).
 */
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Window } from 'happy-dom'
import { plusTenureMonths, SUB_BADGE_MOVING_FROM, subBadgeTier } from '../src/lib/plus-tenure.js'
import { buildSubBadge } from '../src/lib/sub-badge.js'
import { t } from './en-t.js'

const SRC = join(import.meta.dir, '..', 'src')
const read = (f) => readFileSync(join(SRC, f), 'utf8')
const { badgeSrcset } = new Function(`${read('lib/badge-hires.js')}\nreturn { badgeSrcset }`)()

const UUID = '3267646d-33f0-4b17-b3df-f923a41db1d0'
const TWITCH = `https://static-cdn.jtvnw.net/badges/v1/${UUID}`
const FFZ = 'https://cdn.frankerfacez.com/badge/2'
const STV = 'https://cdn.7tv.app/badge/01ABCDEF'
const CHAT = 'https://fourtf.com/chatterino/badges'

// each provider: an address the code is handed, the set it must offer, the pixel height of every file in the set
const CASES = [
  { name: 'twitch', from: `${TWITCH}/1`, set: `${TWITCH}/1 1x, ${TWITCH}/2 2x, ${TWITCH}/3 4x`, px: [18, 36, 72] },
  { name: 'ffz', from: `${FFZ}/2`, set: `${FFZ}/1 1x, ${FFZ}/2 2x, ${FFZ}/4 4x`, px: [18, 36, 72] },
  {
    name: 'ffz room mod',
    from: 'https://cdn.frankerfacez.com/room/123/mod/2',
    set: 'https://cdn.frankerfacez.com/room/123/mod/1 1x, https://cdn.frankerfacez.com/room/123/mod/2 2x, https://cdn.frankerfacez.com/room/123/mod/4 4x',
    px: [18, 36, 72],
  },
  {
    name: '7tv',
    from: `${STV}/1x.webp`,
    set: `${STV}/1x.webp 1x, ${STV}/2x.webp 2x, ${STV}/3x.webp 3x, ${STV}/4x.webp 4x`,
    px: [18, 36, 54, 72],
  },
  {
    name: 'chatterino',
    from: `${CHAT}/topd2x.png`,
    set: `${CHAT}/topd.png 1x, ${CHAT}/topd2x.png 2x, ${CHAT}/topd3x.png 4x`,
    px: [18, 36, 72],
  },
]

/** what chromium does with a srcset of density descriptors: the smallest density at least the screen's, else the densest */
const pick = (set, dpr) => {
  const files = set.split(', ').map((s) => ({ url: s.split(' ')[0], d: Number.parseFloat(s.split(' ')[1]) }))
  return files.find((f) => f.d >= dpr) ?? files[files.length - 1]
}

describe("each provider offers its own files as the screen's density", () => {
  for (const c of CASES)
    test(`${c.name}: ${c.from.slice(-22)}`, () => {
      expect(badgeSrcset(c.from)).toBe(c.set)
      // whichever size the api handed over, the set is the same
      for (const f of c.set.split(', ').map((s) => s.split(' ')[0])) expect(badgeSrcset(f)).toBe(c.set)
    })
})

describe('at DPR 1, 1.25 and 2 the drawn file has at least as many pixels as the screen shows', () => {
  for (const dpr of [1, 1.25, 2]) {
    for (const c of CASES) {
      test(`${c.name} at ${dpr}x`, () => {
        const set = badgeSrcset(c.from)
        const f = pick(set, dpr)
        const px = c.px[set.split(', ').findIndex((s) => s.startsWith(f.url))]
        const device = 18 * dpr
        expect(px).toBeGreaterThanOrEqual(device) // never the 18px stretched over 22.5 or 36
        if (dpr === 1) expect(px).toBe(18) // a plain screen still downloads only the 18px file
      })
    }
  }
})

test('anything that is not a sized badge gets no set', () => {
  for (const u of [
    '',
    null,
    undefined,
    `${TWITCH}/4`,
    `${TWITCH}/1?x=1`,
    `http://static-cdn.jtvnw.net/badges/v1/${UUID}/1`,
    'https://static-cdn.jtvnw.net/emoticons/v2/25/default/dark/2.0',
    'https://cdn.betterttv.net/emote/5/1x.webp',
    'https://cdn.7tv.app/emote/01ABC/1x.webp',
    'https://heatsync.org/badges/kick/moderator.svg',
    'https://files.kick.com/badge/x.png',
    `https://evil.example/https://static-cdn.jtvnw.net/badges/v1/${UUID}/1`,
    'https://cdn.frankerfacez.com.evil.example/badge/2/2',
    'https://fourtf.com.evil.example/chatterino/badges/topd.png',
  ])
    expect(badgeSrcset(u)).toBe('')
})

describe("heatsync's own sub badge offers 18, 36 and 72", () => {
  let win
  const saved = {}
  const GLOBALS = ['plusTenureMonths', 'subBadgeTier', 'SUB_BADGE_MOVING_FROM', 't', 'CONFIG', 'document']
  beforeEach(() => {
    for (const k of GLOBALS) saved[k] = Object.getOwnPropertyDescriptor(globalThis, k)
    win = new Window({ width: 1000, height: 800 })
    Object.assign(globalThis, { plusTenureMonths, subBadgeTier, SUB_BADGE_MOVING_FROM, t, document: win.document })
    globalThis.CONFIG = { API_URL: 'https://heatsync.org' }
  })
  afterEach(async () => {
    for (const k of GLOBALS) {
      if (saved[k]) Object.defineProperty(globalThis, k, saved[k])
      else delete globalThis[k]
    }
    await win.happyDOM.close()
  })
  test('png and the moving webp alike, three steps each', () => {
    const since = new Date(Date.now() - 70 * 2629746000).toISOString()
    const pic = buildSubBadge(since)
    const art = 'https://heatsync.org/assets/badges/sub'
    const tier = String(subBadgeTier(plusTenureMonths(since))).padStart(3, '0')
    expect(pic.querySelector('img').getAttribute('srcset')).toBe(
      `${art}/sub-${tier}-18.png 1x, ${art}/sub-${tier}-36.png 2x, ${art}/sub-${tier}-72.png 4x`,
    )
    expect(pic.querySelector('source').getAttribute('srcset')).toBe(
      `${art}/sub-${tier}-18.webp 1x, ${art}/sub-${tier}-36.webp 2x, ${art}/sub-${tier}-72.webp 4x`,
    )
  })
})

describe('every place that draws a badge img carries the set', () => {
  test('the overlay: rows, the late patch, the third-party in-place patch, the 7tv in-place badge', () => {
    const api = read('multichat/twitch-api.js')
    expect(api.match(/\$\{badgeSrcsetAttr\(/g)?.length).toBe(4) // native, ffz, chatterino, 7tv
    expect(api).toMatch(/function badgeSrcsetAttr\(url\)[\s\S]*?badgeSrcset\(safeUrl\(url\)/)
    const cos = read('multichat/cosmetics.js')
    expect(cos).toContain('existingImg.srcset = badgeSrcset(safeU)')
    expect(cos).toContain('img.srcset = sharp\n') // the late native patch and the third-party badge builder
    expect(cos).toContain('img.srcset = sharp7')
  })

  test("native chat's ffz, chatterino and 7tv badges (content.js)", () => {
    const c = read('content/content.js')
    for (const v of ['sharpF', 'sharpC', 'sharp7']) expect(c).toContain(`img.srcset = ${v}`)
    expect(c).toContain('existing.srcset = badgeSrcset(url)')
  })

  test('a retry of a failed badge drops the set first, or its cache-busted src is never asked for', () => {
    const cos = read('multichat/cosmetics.js')
    const fn = cos.slice(cos.indexOf('function retryOrHideBadgeImg('))
    expect(fn.indexOf("removeAttribute('srcset')")).toBeGreaterThan(0)
    expect(fn.indexOf("removeAttribute('srcset')")).toBeLessThan(fn.indexOf('img.src ='))
  })

  test('badge-hires.js (badgeSrcset) is in every bundle that draws a badge', () => {
    const build = read('../build.js')
    expect(build.match(/'badge-hires\.js'/g)?.length).toBeGreaterThanOrEqual(2)
  })
})
