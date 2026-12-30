/**
 * The three platform logos that stand where [T] [K] [Y] stood: the art is the brand files' own, unmodified; the
 * size and clear space meet youtube's api branding rules; youtube's is a link; heatsync and unknown stay letters.
 * The fixtures are the official files (twitch brand kit, kick's wordmark svg as the site holds it, youtube's
 * small-use pack 18px red icon); SHA256SUMS next to them pins the bytes.
 */
import { describe, expect, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { platformMark, platformMarkHtml, platformMarkInner } from '../src/lib/palette.js'
import {
  hasPlatformLogo,
  LOGO_CLEAR_PX,
  LOGO_PX,
  logoBoxPx,
  PLATFORM_LOGOS,
  platformLogoSvg,
} from '../src/lib/platform-logos.js'

const FIX = join(import.meta.dir, 'fixtures', 'platform-logos')
const fx = (f) => readFileSync(join(FIX, f), 'utf8')
const attrs = (s, a) => [...s.matchAll(new RegExp(`\\b${a}="([^"]+)"`, 'g'))].map((m) => m[1])
const norm = (s) => s.replace(/\s+/g, '')

describe('the fixtures are the official bytes', () => {
  test('every file matches its recorded sha256', () => {
    for (const line of fx('SHA256SUMS').trim().split('\n')) {
      const [sum, name] = line.split(/\s+/)
      expect(
        createHash('sha256')
          .update(readFileSync(join(FIX, name)))
          .digest('hex'),
        name,
      ).toBe(sum)
    }
  })
})

describe('the drawn art is those files, unmodified', () => {
  test('twitch: the glitch, purple, every shape of the kit file', () => {
    const f = fx('twitch-glitch-purple.svg')
    const b = PLATFORM_LOGOS.twitch.body
    expect(PLATFORM_LOGOS.twitch.vb).toEqual([2400, 2800])
    for (const d of attrs(f, 'd')) expect(norm(b)).toContain(norm(d))
    for (const p of attrs(f, 'points')) expect(b).toContain(p.trim())
    expect(b).toContain('#9146FF')
  })
  test("kick: the K is the wordmark file's first glyph, path byte for byte, its own green", () => {
    const f = fx('kick-wordmark-green-site.svg')
    const glyph = attrs(f, 'd')[0].split('ZM')[0]
    expect(PLATFORM_LOGOS.kick.body).toContain(`d="${glyph}Z"`)
    expect(PLATFORM_LOGOS.kick.body).toContain('#53fc18')
    // the glyph's own box: 484.72 x 545.32 (the wordmark's cap height), nothing cropped or stretched
    expect(PLATFORM_LOGOS.kick.vb).toEqual([484.72, 545.32])
  })
  test("youtube: the small-use pack's 18px red icon, path and triangle as shipped", () => {
    const f = fx('youtube-icon-red-18.svg')
    expect(PLATFORM_LOGOS.youtube.vb).toEqual([25.7, 18])
    expect(f).toContain('viewBox="0 0 25.7 18"')
    for (const d of attrs(f, 'd')) expect(PLATFORM_LOGOS.youtube.body).toContain(d)
    for (const p of attrs(f, 'points')) expect(PLATFORM_LOGOS.youtube.body).toContain(p)
    expect(PLATFORM_LOGOS.youtube.body).toContain('fill="#f03"')
    expect(PLATFORM_LOGOS.youtube.body).toContain('fill="#fff"')
  })
})

describe("youtube's api branding rules", () => {
  test('the icon is at least 12px tall (the data api minimum)', () => {
    expect(LOGO_PX).toBeGreaterThanOrEqual(12)
  })
  test('clear space each side is at least the triangle inside the icon', () => {
    const tri = fx('youtube-icon-red-18.svg')
      .match(/points="([^"]+)"/)[1]
      .trim()
      .split(/\s+/)
      .map(Number)
    const ys = tri.filter((_, i) => i % 2)
    const triangle = (Math.max(...ys) - Math.min(...ys)) * (LOGO_PX / 18)
    expect(LOGO_CLEAR_PX).toBeGreaterThanOrEqual(triangle)
    expect(LOGO_CLEAR_PX - triangle).toBeLessThan(0.5) // strictly what the rule needs, not more
  })
  test('never stretched: every logo keeps its file ratio', () => {
    for (const k of ['twitch', 'kick', 'youtube']) {
      const svg = platformLogoSvg(k)
      const w = Number(svg.match(/ width="([\d.]+)"/)[1])
      const h = Number(svg.match(/ height="([\d.]+)"/)[1])
      expect(h).toBe(LOGO_PX)
      expect(w / h).toBeCloseTo(PLATFORM_LOGOS[k].vb[0] / PLATFORM_LOGOS[k].vb[1], 2)
    }
  })
  test('the youtube logo is a link to youtube; twitch and kick are not links', () => {
    expect(platformLogoSvg('youtube')).toMatch(/^<a [^>]*href="https:\/\/www\.youtube\.com\/"/)
    expect(platformLogoSvg('youtube')).toContain('rel="noopener noreferrer"')
    expect(platformLogoSvg('twitch')).not.toContain('<a ')
    expect(platformLogoSvg('kick')).not.toContain('<a ')
  })
  test('no recolour: the mark span sets no colour and no filter or opacity on a logo', () => {
    for (const p of ['twitch', 'kick', 'youtube']) {
      const h = platformMarkHtml(p)
      expect(h).not.toMatch(/color:|filter:|opacity:/)
    }
  })
})

describe('the mark in a row', () => {
  test('twitch, kick and youtube draw their logo; the letters ride on data-mark; the hover is the name', () => {
    for (const [p, letters, name] of [
      ['twitch', '[T]', 'Twitch'],
      ['kick', '[K]', 'Kick'],
      ['youtube', '[Y]', 'YouTube'],
    ]) {
      const h = platformMarkHtml(p)
      expect(h).toContain('<svg')
      expect(h).toContain(`data-mark="${letters}"`)
      expect(h).toContain(`title="${name}"`)
      expect(h).not.toContain(`>${letters}<`)
      expect(platformMark(p).logo).toBe(true)
    }
  })
  test('a leg number follows the logo', () => {
    expect(platformMarkHtml('twitch', { leg: '2' })).toContain('<span class="hs-plat-leg">2</span>')
    expect(platformMarkHtml('twitch', { leg: '2' })).toContain('data-mark="[T2]"')
  })
  test('heatsync and an unknown platform stay letters', () => {
    expect(hasPlatformLogo('heatsync')).toBe(false)
    expect(platformMarkHtml('heatsync')).toContain('[H]')
    expect(platformMarkHtml('heatsync')).not.toContain('<svg')
    expect(platformMarkInner(platformMark('mixer'))).toBe('[?]')
  })
  test("the platform-badges setting still hides the page's own platform's mark", () => {
    expect(platformMarkHtml('twitch', { enabled: false, host: 'twitch' })).toBe('')
    expect(platformMarkHtml('twitch', { enabled: false, host: 'kick' })).toContain('<svg')
  })
  test('all three sit in one box of the same width, so a name starts at the same x; margin outside it is the badge spacing', () => {
    const box = (p) => platformMarkHtml(p).match(/hs-plat-box" style="[^"]*width:([\d.]+)px/)[1]
    expect(box('twitch')).toBe(box('kick'))
    expect(box('kick')).toBe(box('youtube'))
    expect(Number(box('twitch'))).toBe(logoBoxPx())
    // the box holds the widest logo (youtube) and its clear space each side, nothing more
    const yt = PLATFORM_LOGOS.youtube.vb
    expect(logoBoxPx()).toBeCloseTo((LOGO_PX * yt[0]) / yt[1] + 2 * LOGO_CLEAR_PX, 1)
    for (const p of ['twitch', 'kick', 'youtube']) expect(platformMarkHtml(p)).toContain('margin-right:2px')
  })
})
