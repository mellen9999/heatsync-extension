/**
 * The heatsync sub badge (src/lib/sub-badge.js): the one mark an active plus member wears before their name.
 * Their logo, a 1px square ring that grows with the months subbed, the months in the hover words, one picture
 * for both the overlay's markup and native chat's element. Who is a member is the plus cache's call (plus_since,
 * present only while entitled); months are plusTenureMonths from the site's file, never made up here.
 */
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { plusTenureMonths } from '../src/lib/plus-tenure.js'
import { buildSubBadge, subBadgeHtml, subBadgeRing, subBadgeTitle } from '../src/lib/sub-badge.js'
import { escapeHtml } from '../src/lib/utils.js'
import { t } from './en-t.js'

const ROOT = join(import.meta.dir, '..')
const MONTH_MS = 2629746000
/** the ISO date of someone who has been subbed `months` whole months (and a minute over, so a clock tick cannot round it down) */
const since = (months) => new Date(Date.now() - months * MONTH_MS - 60000).toISOString()

const files = new Map([
  ['heatsync_logo_18.webp', 'chrome-extension://abc/heatsync_logo_18.webp'],
  ['heatsync_logo_72.webp', 'chrome-extension://abc/heatsync_logo_72.webp'],
])
const saved = {}
const GLOBALS = ['plusTenureMonths', 't', 'rawApi', 'escapeHtml', 'document']
beforeEach(() => {
  for (const k of GLOBALS) saved[k] = globalThis[k]
  globalThis.plusTenureMonths = plusTenureMonths
  globalThis.t = t
  globalThis.escapeHtml = escapeHtml
  globalThis.rawApi = { runtime: { getURL: (f) => files.get(f) ?? '' } }
  globalThis.document = {
    createElement: () => ({
      style: {},
      attrs: {},
      setAttribute(k, v) {
        this.attrs[k] = v
      },
    }),
  }
})
afterEach(() => {
  for (const k of GLOBALS) globalThis[k] = saved[k]
})

const ringOf = (html) => /box-shadow:0 0 0 1px (#[0-9a-f]{6})/.exec(html)?.[1] ?? ''

describe("the ring (the site's subBadgeRing, until the mirror carries it)", () => {
  test('none under 3 months, then cyan, green, yellow, magenta', () => {
    const table = [
      [0, ''],
      [1, ''],
      [2, ''],
      [3, '#00ffff'],
      [5, '#00ffff'],
      [6, '#00ff00'],
      [11, '#00ff00'],
      [12, '#ffff00'],
      [23, '#ffff00'],
      [24, '#ff00ff'],
      [120, '#ff00ff'],
    ]
    for (const [m, ring] of table) expect(subBadgeRing(m), `${m} months`).toBe(ring)
  })
  test('what is not a number is no months', () => {
    for (const bad of [undefined, null, Number.NaN, 'x', {}, -4]) expect(subBadgeRing(bad)).toBe('')
  })
})

describe('the badge for an active member', () => {
  test('at 0, 3, 6, 12 and 24 months: the logo, the ring that month earns, and its months in the title', () => {
    const rows = [
      [0, '', 'heatsync sub · new'],
      [3, '#00ffff', 'heatsync sub · 3 months'],
      [6, '#00ff00', 'heatsync sub · 6 months'],
      [12, '#ffff00', 'heatsync sub · 12 months'],
      [24, '#ff00ff', 'heatsync sub · 24 months'],
    ]
    for (const [m, ring, title] of rows) {
      const html = subBadgeHtml(since(m))
      expect(html, `${m} months`).toContain('class="hs-sub-badge"')
      expect(ringOf(html), `${m} months ring`).toBe(ring)
      expect(html, `${m} months title`).toContain(`title="${title}"`)
      expect(html).toContain(`aria-label="${title}"`)
    }
  })

  test('the picture: 18 at 1x, the 72 file for hi-dpi, no alt words (the meaning is in the title), badge size', () => {
    const html = subBadgeHtml(since(5))
    expect(html).toContain('src="chrome-extension://abc/heatsync_logo_18.webp"')
    expect(html).toContain(
      'srcset="chrome-extension://abc/heatsync_logo_18.webp 1x, chrome-extension://abc/heatsync_logo_72.webp 4x"',
    )
    expect(html).toContain('alt=""')
    expect(html).toContain('width="18" height="18"')
    expect(html).toContain('width:var(--hs-badge-img,18px)')
  })

  test("square, on a black tile so it reads on twitch's light chat too, ring only as an outline", () => {
    const html = subBadgeHtml(since(30))
    expect(html).toContain('border-radius:0')
    expect(html).toContain('background:#000')
    expect(html).not.toMatch(/border-radius:\s*[1-9]/)
    expect(subBadgeHtml(since(1))).not.toContain('box-shadow')
  })

  test('the words: a month, months, under a month', () => {
    expect(subBadgeTitle(0)).toBe('heatsync sub · new')
    expect(subBadgeTitle(1)).toBe('heatsync sub · 1 month')
    expect(subBadgeTitle(14)).toBe('heatsync sub · 14 months')
    expect(subBadgeTitle(undefined)).toBe('heatsync sub · new')
  })

  test("months are the site's plusTenureMonths, not a count of ours", () => {
    expect(plusTenureMonths(since(14))).toBe(14)
    expect(subBadgeHtml(since(14))).toContain('heatsync sub · 14 months')
    // a date from the future is no months, not a negative
    expect(subBadgeHtml(new Date(Date.now() + 9 * MONTH_MS).toISOString())).toContain('heatsync sub · new')
  })

  test('the title is escaped, whatever the translation says', () => {
    globalThis.t = () => '"><b>x</b>'
    const html = subBadgeHtml(since(4))
    expect(html).not.toContain('"><b>')
    expect(html).toContain('&quot;&gt;&lt;b&gt;')
  })
})

describe('no badge', () => {
  test('for a chatter with no plus (a lapsed member has no plus_since, the server sends it only while entitled)', () => {
    for (const none of [null, undefined, '', 0]) {
      expect(subBadgeHtml(none), String(none)).toBe('')
      expect(buildSubBadge(none), String(none)).toBeNull()
    }
  })
  test('where the picture has no address (no extension runtime), none is drawn rather than a broken one', () => {
    globalThis.rawApi = undefined
    expect(subBadgeHtml(since(5))).toBe('')
    expect(buildSubBadge(since(5))).toBeNull()
  })
})

describe('the element (native chat) is the same badge as the markup (the overlay)', () => {
  test('same picture, title, ring and tile', () => {
    const el = buildSubBadge(since(13))
    expect(el.className).toBe('hs-sub-badge')
    expect(el.src).toBe('chrome-extension://abc/heatsync_logo_18.webp')
    expect(el.srcset).toBe(
      'chrome-extension://abc/heatsync_logo_18.webp 1x, chrome-extension://abc/heatsync_logo_72.webp 4x',
    )
    expect(el.alt).toBe('')
    expect(el.title).toBe('heatsync sub · 13 months')
    expect(el.attrs['aria-label']).toBe('heatsync sub · 13 months')
    expect(el.width).toBe(18)
    expect(el.height).toBe(18)
    const html = subBadgeHtml(since(13))
    expect(el.style.cssText).toBe(/style="([^"]*)"/.exec(html)[1])
    expect(ringOf(el.style.cssText)).toBe('#ffff00')
  })
})

describe('the picture ships', () => {
  test("both logo files are in chrome/ and are the build's assets", () => {
    for (const f of ['heatsync_logo_18.webp', 'heatsync_logo_72.webp']) {
      const p = join(ROOT, 'chrome', f)
      expect(existsSync(p), f).toBe(true)
      expect(statSync(p).size).toBeGreaterThan(100)
      expect(readFileSync(p).subarray(0, 4).toString(), f).toBe('RIFF')
      expect(readFileSync(join(ROOT, 'build.js'), 'utf8')).toContain(`'${f}'`)
    }
  })
  test('twitch, kick and youtube pages may load them, in both manifests', () => {
    const chrome = JSON.parse(readFileSync(join(ROOT, 'src', 'manifests', 'chrome.json'), 'utf8'))
    const firefox = JSON.parse(readFileSync(join(ROOT, 'src', 'manifests', 'firefox.json'), 'utf8'))
    const forPages = chrome.web_accessible_resources.find((r) => r.resources.includes('icon-48.png'))
    for (const f of ['heatsync_logo_18.webp', 'heatsync_logo_72.webp']) {
      expect(forPages.resources, `chrome ${f}`).toContain(f)
      expect(firefox.web_accessible_resources, `firefox ${f}`).toContain(f)
    }
  })
  test('the overlay bundle and the native-chat script both carry the module and the months', () => {
    const build = readFileSync(join(ROOT, 'build.js'), 'utf8')
    expect(build).toMatch(/lib\/sub-badge\.js/)
    const entry = build.slice(build.indexOf('const ENTRY_MODULES = {'))
    const content = /'content\.js': \[([\s\S]*?)\n {2}\],/.exec(entry)[1]
    expect(content).toContain("'lib/plus-tenure.js'")
    expect(content).toContain("'lib/sub-badge.js'")
  })
})

describe('wired into the overlay', () => {
  const read = (f) => readFileSync(join(ROOT, f), 'utf8')
  test('a plus answer that lands repaints the marks span; a restored row gets the same pass', () => {
    expect(read('src/multichat/paints.js')).toContain(
      "hsGuard('marks repaint', () => hsMarksRepaint(new Set(plusChanged)))",
    )
    expect(read('src/multichat/main-live.js')).toContain('hsMarksRepaint(new Set(plusUids))')
  })
  test('the cards draw the badge where they drew the +', () => {
    for (const f of ['src/multichat/tooltips.js', 'src/multichat/profile-card.js'])
      expect(read(f)).toContain("renderPlusBadge: typeof subBadgeHtml === 'function' ? subBadgeHtml : () => ''")
  })
  test('no flame, no +, anywhere a name is drawn', () => {
    const files = [
      'src/multichat/name-marks.js',
      'src/multichat/name-marks-data.js',
      'src/multichat/main-messages.js',
      'src/multichat/cosmetics.js',
      'src/multichat/badges.js',
      'src/multichat/styles/08-message-rows.css',
      'src/content/content.js',
    ]
    for (const f of files) {
      const code = read(f)
      expect(code, `${f} draws the flame`).not.toContain('hs-mark-flame')
      expect(code, `${f} draws the + mark`).not.toMatch(/hs-plus-tenure|renderPlusTenureToken|buildPlusTenureToken/)
    }
    expect(read('src/_locales/en/messages.json')).not.toMatch(/mc_settings_flame_mark|mc_mark_user/)
  })
})

describe('the words are in every locale', () => {
  const dir = join(ROOT, 'src', '_locales')
  for (const loc of ['en', 'de', 'ja', 'ar', 'ru', 'zh_TW', 'tl']) {
    test(loc, () => {
      const m = JSON.parse(readFileSync(join(dir, loc, 'messages.json'), 'utf8'))
      for (const k of ['mc_sub_badge_new', 'mc_sub_badge_one', 'mc_sub_badge_n']) expect(m[k]?.message, k).toBeTruthy()
      expect(m.mc_sub_badge_n.message).toContain('$COUNT$')
      expect(m.mc_sub_badge_n.placeholders.count.content).toBe('$1')
    })
  }
})
