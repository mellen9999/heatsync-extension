/**
 * Hovering heatsync's sub badge opens the big badge preview, as every other badge does (12-25: it showed only the
 * browser's title words). Both previews keyed on a class the sub badge's img never had: the overlay's on
 * img.hs-mc-badge-img, native chat's on .hs-cosmetic-badge. They now also take the img inside the badge's
 * <picture class="hs-sub-badge">, show the file the <picture> chose (the moving webp unless motion is reduced),
 * and swap it for the site's 72px art (36px if that fails).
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
const TIPS = read('multichat/tooltips.js')
const CONTENT = read('content/content.js')
const carve = (text, name) => {
  const s = text.indexOf(`function ${name}(`)
  if (s < 0) throw new Error(`carve: ${name}`)
  return text.slice(s, text.indexOf('\n}\n', s) + 3)
}
const { hiResBadgeCandidates } = new Function(`${read('lib/badge-hires.js')}\nreturn { hiResBadgeCandidates }`)()

const ART = 'https://heatsync.org/assets/badges/sub'
const MONTH_MS = 2629746000
const since = (months) => new Date(Date.now() - months * MONTH_MS - 60000).toISOString()

const saved = {}
const GLOBALS = ['plusTenureMonths', 'subBadgeTier', 'SUB_BADGE_MOVING_FROM', 't', 'CONFIG', 'document']
let win
beforeEach(() => {
  for (const k of GLOBALS) saved[k] = Object.getOwnPropertyDescriptor(globalThis, k)
  win = new Window({ width: 1000, height: 800 })
  Object.assign(globalThis, { plusTenureMonths, subBadgeTier, SUB_BADGE_MOVING_FROM, t, document: win.document })
  globalThis.CONFIG = { API_URL: 'https://heatsync.org' }
})
afterEach(async () => {
  // a name that was not there before goes again: one left as undefined is still `in globalThis`, and a later
  // file's scope proxy reads it instead of its stub (nav-keeps-picked-tab: CONFIG.SELECTORS of undefined)
  for (const k of GLOBALS) {
    if (saved[k]) Object.defineProperty(globalThis, k, saved[k])
    else delete globalThis[k]
  }
  await win.happyDOM.close()
})

describe("the preview's bigger file", () => {
  test("a sub badge step's 18px art asks for its 72px, then its 36px, png and webp alike", () => {
    expect(hiResBadgeCandidates(`${ART}/sub-007-18.png`)).toEqual([`${ART}/sub-007-72.png`, `${ART}/sub-007-36.png`])
    expect(hiResBadgeCandidates(`${ART}/sub-014-18.webp`)).toEqual([`${ART}/sub-014-72.webp`, `${ART}/sub-014-36.webp`])
  })

  test('other heatsync files and other badges are not read as sub badge art', () => {
    expect(hiResBadgeCandidates('https://heatsync.org/assets/logo-18.png')).toEqual([])
    expect(hiResBadgeCandidates('https://cdn.betterttv.net/badge/1.png')).toEqual([])
    expect(hiResBadgeCandidates('https://static-cdn.jtvnw.net/badges/v1/abc/1')[0]).toEndWith('/3')
  })
})

describe('the overlay', () => {
  const api = () =>
    new Function(
      'document',
      'seen',
      `let badgeTooltip = null
       const cleanup = { trackNode: (n) => n }
       const hsAppendLastIfNeeded = () => {}
       const positionTooltipAtElement = () => {}
       const requestAnimationFrame = () => {}
       const upgradeBadgeImg = (img, src) => seen.push(src)
       ${['isBadgeImg', 'ensureBadgeTooltip', 'showBadgeTooltip'].map((n) => carve(TIPS, n)).join('\n')}
       return { isBadgeImg, showBadgeTooltip }`,
    )(win.document, [])

  test("the sub badge's img is a badge to preview; its <picture> and a plain img are not", () => {
    const { isBadgeImg } = api()
    const pic = buildSubBadge(since(7))
    win.document.body.appendChild(pic)
    expect(isBadgeImg(pic.querySelector('img'))).toBe(true)
    expect(isBadgeImg(pic)).toBe(false)
    expect(isBadgeImg(win.document.createElement('img'))).toBe(false)
    const chat = win.document.createElement('img')
    chat.className = 'hs-mc-badge-img'
    expect(isBadgeImg(chat)).toBe(true)
  })

  test('hovering it shows the preview with its months and asks for the bigger art', () => {
    const seen = []
    const { showBadgeTooltip } = new Function(
      'document',
      'seen',
      `let badgeTooltip = null
       const cleanup = { trackNode: (n) => n }
       const hsAppendLastIfNeeded = () => {}
       const positionTooltipAtElement = () => {}
       const requestAnimationFrame = () => {}
       const upgradeBadgeImg = (img, src) => seen.push(src)
       ${['ensureBadgeTooltip', 'showBadgeTooltip'].map((n) => carve(TIPS, n)).join('\n')}
       return { showBadgeTooltip }`,
    )(win.document, seen)
    const pic = buildSubBadge(since(7))
    win.document.body.appendChild(pic)
    const img = pic.querySelector('img')
    showBadgeTooltip(img, img.title)
    const tip = win.document.getElementById('hs-badge-tooltip')
    expect(tip.classList.contains('visible')).toBe(true)
    expect(tip.querySelector('.tooltip-name').textContent).toBe('7 months on heatsync plus')
    expect(seen).toEqual([`${ART}/sub-${String(subBadgeTier(7)).padStart(3, '0')}-18.png`])
  })

  test('the hover, the leave and the stray-move check all use the one test', () => {
    const handlers = TIPS.slice(TIPS.indexOf('function setupEmoteTooltipHandlers('))
    expect(handlers).not.toContain("classList.contains('hs-mc-badge-img')")
    expect(handlers).not.toContain("classList?.contains('hs-mc-badge-img')")
    expect(handlers.match(/isBadgeImg\(target\)/g)?.length).toBe(3)
  })
})

describe('native chat', () => {
  const tip = CONTENT.match(/const BADGE_TIP = '([^']+)'/)

  test('its preview takes the sub badge img as well as the cosmetic badges', () => {
    expect(tip).not.toBeNull()
    const pic = buildSubBadge(since(30))
    const cosmetic = win.document.createElement('img')
    cosmetic.className = 'hs-7tv-badge hs-cosmetic-badge'
    win.document.body.append(pic, cosmetic)
    expect(pic.querySelector('img').closest(tip[1])).toBe(pic.querySelector('img'))
    expect(cosmetic.closest(tip[1])).toBe(cosmetic)
    expect(pic.closest(tip[1])).toBeNull()
  })

  test('the hover and the leave both read that selector', () => {
    const block = CONTENT.slice(CONTENT.indexOf('function setupBadgeTooltipDelegation('))
    expect(block.slice(0, 600).match(/closest\(BADGE_TIP\)/g)?.length).toBe(2)
  })

  test('both previews show the file the <picture> chose', () => {
    expect(carve(TIPS, 'showBadgeTooltip')).toContain('badgeImg.currentSrc || badgeImg.src')
    expect(
      CONTENT.slice(CONTENT.indexOf('function showBadgeTooltip('), CONTENT.indexOf('function hideBadgeTooltip(')),
    ).toContain('badgeImg.currentSrc || badgeImg.src')
  })
})
