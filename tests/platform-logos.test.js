/**
 * The platform logos (src/lib/platform-logos.js): twitch's glitch, the K of kick's wordmark and youtube's official
 * 18px icon, as the bundled files in chrome/logos (the site's own, public/img/platform). The art is the platforms':
 * the files are pinned by sha256, nothing recolours or crops them, the widths are their own shape at the badge
 * height, and youtube's icon is a link drawn only with a valid video or channel id (its rule), the letter [Y] otherwise.
 */
import { describe, expect, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { platformMark, platformMarkHtml, platformMarkInner, platformMarksHtml } from '../src/lib/palette.js'
import {
  canDrawLogo,
  hasPlatformLogo,
  LOGO_PX,
  PLATFORM_LOGOS,
  platformLogoHtml,
  youtubeHref,
} from '../src/lib/platform-logos.js'

const ROOT = join(import.meta.dir, '..')
const file = (f) => readFileSync(join(ROOT, 'chrome', f))
const VIDEO = 'dQw4w9WgXcQ'
const REF = { videoId: VIDEO }

describe('the logo files', () => {
  test('are the recorded bytes (the same files as the site)', () => {
    const sums = readFileSync(join(ROOT, 'tests/fixtures/platform-logos/SHA256SUMS'), 'utf8').trim().split('\n')
    expect(sums).toHaveLength(3)
    for (const l of sums) {
      const [sum, name] = l.split(/\s+/)
      expect(
        createHash('sha256')
          .update(file(`logos/${name}`))
          .digest('hex'),
      ).toBe(sum)
    }
  })
  test('each carries its platform colour, none is recoloured', () => {
    expect(file('logos/twitch.svg').toString()).toContain('#9146FF')
    expect(file('logos/kick.svg').toString()).toContain('#53fc18')
    expect(file('logos/youtube-18.svg').toString()).toContain('#f03')
  })
  test('the declared width is the file shape at the badge height, never stretched', () => {
    for (const k of ['twitch', 'kick', 'youtube']) {
      const l = PLATFORM_LOGOS[k]
      const vb = file(l.file)
        .toString()
        .match(/viewBox="0 0 ([\d.]+) ([\d.]+)"/)
      expect(l.w).toBeCloseTo((Number(vb[1]) / Number(vb[2])) * LOGO_PX, 1)
    }
  })
  test('youtube is the 18px small-use file and the badge height is 18', () => {
    expect(LOGO_PX).toBe(18)
    expect(PLATFORM_LOGOS.youtube.file).toBe('logos/youtube-18.svg')
    expect(LOGO_PX).toBeGreaterThanOrEqual(12) // youtube's api floor
  })
})

describe('youtube link rule', () => {
  test('only a valid video id makes a link; nothing else is ever put in the address', () => {
    expect(youtubeHref({ videoId: VIDEO })).toBe(`https://www.youtube.com/watch?v=${VIDEO}`)
    expect(youtubeHref({ channelId: `UC${'a'.repeat(22)}` })).toBe(
      `https://www.youtube.com/channel/UC${'a'.repeat(22)}`,
    ) // no video: the channel page
    for (const bad of ['', 'short', `${VIDEO}x`, '@handle', 'a b c d e f g', '"><script>', null, 5])
      expect(youtubeHref({ videoId: bad })).toBe('')
    expect(youtubeHref(null)).toBe('')
  })
  test('the icon is a link with no valid id it is not drawn: the letter stays', () => {
    expect(platformLogoHtml('youtube', { ref: REF })).toMatch(/^<a [^>]*href="https:\/\/www\.youtube\.com\/watch\?v=/)
    expect(platformLogoHtml('youtube', { ref: REF })).toContain('rel="noopener noreferrer"')
    expect(platformLogoHtml('youtube')).toBe('')
    expect(canDrawLogo('youtube', null)).toBe(false)
    expect(platformMarkHtml('youtube')).toContain('[Y]')
    expect(platformMarkHtml('youtube')).not.toContain('<img')
    expect(platformMarkHtml('youtube', { ref: REF })).toContain('<img')
  })
  test('twitch and kick are not links', () => {
    expect(platformLogoHtml('twitch')).not.toContain('<a ')
    expect(platformLogoHtml('kick')).not.toContain('<a ')
  })
})

describe('the mark in a row', () => {
  test('is an img of the platform file at the badge height and its own width, empty alt, the name as hover', () => {
    for (const [p, name] of [
      ['twitch', 'Twitch'],
      ['kick', 'Kick'],
    ]) {
      const h = platformMarkHtml(p)
      expect(h).toContain(`src="logos/${p}.svg"`)
      expect(h).toContain('alt=""')
      expect(h).toContain(`height="${LOGO_PX}"`)
      expect(h).toContain(`width="${PLATFORM_LOGOS[p].w}"`)
      expect(h).toContain(`title="${name}"`)
      expect(h).not.toMatch(/<svg|color:|filter:|opacity:/)
    }
  })
  test('the letters stay in the row, hidden: a copied line says [T]', () => {
    const h = platformMarkHtml('twitch', { leg: '2' })
    expect(h).toContain('data-mark="[T2]"')
    // a row's badge is font-size 0 with its letters as plain text: no element per row for the page to restyle on a resize
    expect(h).toContain('font-size:0')
    expect(h).toContain('<span class="hs-plat-leg">2</span>')
    expect(h).not.toContain('hs-plat-hide')
    const text = h.replace(/<[^>]*>/g, '')
    expect(text).toBe('[T2]')
    expect(platformMarkHtml('kick').replace(/<[^>]*>/g, '')).toBe('[K]')
  })
  test('a tag outside a row keeps its letters in hidden spans (nothing there is font-size 0)', () => {
    const h = platformMarkInner(platformMark('twitch'), { num: '2' })
    expect(h).toContain('<span class="hs-plat-hide">[T</span>')
    expect(h).toContain('2<span class="hs-plat-hide">]</span>')
  })
  test('the title is escaped', () => {
    expect(platformMarkHtml('twitch', { leg: '2', title: '"><b>' })).not.toContain('<b>')
    expect(platformLogoHtml('twitch', { title: '"><b>' })).not.toContain('<b>')
  })
  test('heatsync draws no mark (the [H] tag is gone); an unknown platform stays its letter', () => {
    expect(hasPlatformLogo('heatsync')).toBe(false)
    expect(platformMarkHtml('heatsync')).toBe('')
    expect(platformMarkInner(platformMark('mixer'))).toBe('[?]')
  })
  test("the platform-badges setting still hides the page's own platform's mark", () => {
    expect(platformMarkHtml('twitch', { enabled: false, host: 'twitch' })).toBe('')
    expect(platformMarkHtml('twitch', { enabled: false, host: 'kick' })).toContain('<img')
  })
  test('a send on several chats draws each logo side by side, nothing between them and nothing before', () => {
    const h = platformMarksHtml(['twitch', 'kick', 'youtube'], { ref: REF })
    expect([...h.matchAll(/data-mark="([^"]*)"/g)].map((x) => x[1])).toEqual(['[T]', '[K]', '[Y]'])
    expect(h).not.toContain('[H]')
    expect(platformMarksHtml([])).toBe('')
    // the badges' own 2px after each, no margin before
    expect(platformMarkHtml('twitch')).toContain('margin-right:2px')
    expect(platformMarkHtml('twitch')).not.toContain('margin-left')
  })
})
