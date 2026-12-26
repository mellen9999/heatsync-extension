/**
 * The heatsync sub badge (src/lib/sub-badge.js): the one mark an active plus member wears before their name.
 * Heatsync's logo tile, and the step they have reached picks the art (new, then 1 month ... 10 years; the steps
 * from 60 months move), the months in the hover words, one drawing for the overlay's markup and native chat's
 * element. Who is a member is the plus cache's call (plus_since, present only while entitled); months are
 * plusTenureMonths from the site's file, never made up here.
 */
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Window } from 'happy-dom'
import {
  plusTenureMonths,
  plusTenureTitle,
  SUB_BADGE_MOVING_FROM,
  SUB_BADGE_TIERS,
  subBadgeTier,
} from '../src/lib/plus-tenure.js'
import { buildSubBadge, subBadgeHtml, subBadgeTitle, subBadgeUrl } from '../src/lib/sub-badge.js'
import { t } from './en-t.js'

const ROOT = join(import.meta.dir, '..')
const MONTH_MS = 2629746000
/** the ISO date of someone who has been subbed `months` whole months (and a minute over, so a clock tick cannot round it down) */
const since = (months) => new Date(Date.now() - months * MONTH_MS - 60000).toISOString()
const ART = 'https://heatsync.org/assets/badges/sub'

const saved = {}
const GLOBALS = ['plusTenureMonths', 'subBadgeTier', 'SUB_BADGE_MOVING_FROM', 't', 'CONFIG', 'document']
beforeEach(() => {
  for (const k of GLOBALS) saved[k] = globalThis[k]
  globalThis.plusTenureMonths = plusTenureMonths
  globalThis.subBadgeTier = subBadgeTier
  globalThis.SUB_BADGE_MOVING_FROM = SUB_BADGE_MOVING_FROM
  globalThis.t = t
  globalThis.CONFIG = { API_URL: 'https://heatsync.org' }
  globalThis.document = new Window().document
})
afterEach(() => {
  // one left as undefined is still in globalThis, and a later test's scope reads it
  for (const k of GLOBALS) {
    if (saved[k] === undefined) delete globalThis[k]
    else globalThis[k] = saved[k]
  }
})

describe('the steps', () => {
  test("the table is the site's: seventeen steps, new to 10 years, moving from 60 months", () => {
    expect(SUB_BADGE_TIERS).toEqual([0, 1, 2, 3, 6, 9, 12, 18, 24, 36, 48, 60, 72, 84, 96, 108, 120])
    expect(SUB_BADGE_MOVING_FROM).toBe(60)
  })
  test('subBadgeTier: the largest step the months cover', () => {
    const rows = [
      [0, 0],
      [0.9, 0],
      [1, 1],
      [2, 2],
      [3, 3],
      [5, 3],
      [6, 6],
      [11, 9],
      [12, 12],
      [23, 18],
      [24, 24],
      [35, 24],
      [59, 48],
      [60, 60],
      [119, 108],
      [120, 120],
      [999, 120],
    ]
    for (const [m, tier] of rows) expect(subBadgeTier(m), `${m} months`).toBe(tier)
    for (const step of SUB_BADGE_TIERS) expect(subBadgeTier(step), `step ${step}`).toBe(step)
  })
  test('what is not a number of months is the first step', () => {
    for (const bad of [undefined, null, Number.NaN, 'x', {}, -4, Number.NEGATIVE_INFINITY])
      expect(subBadgeTier(bad)).toBe(0)
  })
})

describe('the picture addresses', () => {
  test("heatsync.org's badge art, the step zero-padded to three digits", () => {
    expect(subBadgeUrl(0, 18, 'png')).toBe(`${ART}/sub-000-18.png`)
    expect(subBadgeUrl(60, 36, 'webp')).toBe(`${ART}/sub-060-36.webp`)
    expect(subBadgeUrl(120, 18, 'png')).toBe(`${ART}/sub-120-18.png`)
  })
  test("the origin is the extension's one (CONFIG.API_URL), the art is not bundled", () => {
    globalThis.CONFIG = { API_URL: 'https://example.test' }
    expect(subBadgeUrl(3, 18, 'png')).toBe('https://example.test/assets/badges/sub/sub-003-18.png')
    expect(readFileSync(join(ROOT, 'build.js'), 'utf8')).not.toMatch(/heatsync_logo|sub-\d{3}/)
  })
})

describe('the badge for an active member', () => {
  const pic = (months) => buildSubBadge(since(months))

  test('a still step: a picture with one png pair and no moving source', () => {
    const el = pic(7) // 6-month step
    expect(el.tagName).toBe('PICTURE')
    expect(el.className).toBe('hs-sub-badge')
    expect(el.querySelectorAll('source')).toHaveLength(0)
    const img = el.querySelector('img')
    expect(img.getAttribute('src')).toBe(`${ART}/sub-006-18.png`)
    expect(img.getAttribute('srcset')).toBe(
      `${ART}/sub-006-18.png 1x, ${ART}/sub-006-36.png 2x, ${ART}/sub-006-72.png 4x`,
    )
  })

  test('the step just under the moving ones is still', () => {
    expect(pic(59).querySelectorAll('source')).toHaveLength(0)
    expect(pic(59).querySelector('img').getAttribute('src')).toBe(`${ART}/sub-048-18.png`)
  })

  test('a moving step: one source, webp, offered only without reduced motion, before the img', () => {
    for (const [months, tier] of [
      [60, '060'],
      [100, '096'],
      [120, '120'],
      [999, '120'],
    ]) {
      const el = pic(months)
      const sources = el.querySelectorAll('source')
      expect(sources, `${months} months`).toHaveLength(1)
      expect(sources[0].getAttribute('media')).toBe('(prefers-reduced-motion: no-preference)')
      expect(sources[0].getAttribute('type')).toBe('image/webp')
      expect(sources[0].getAttribute('srcset')).toBe(
        `${ART}/sub-${tier}-18.webp 1x, ${ART}/sub-${tier}-36.webp 2x, ${ART}/sub-${tier}-72.webp 4x`,
      )
      expect(el.firstElementChild.tagName).toBe('SOURCE')
      expect(el.lastElementChild.tagName).toBe('IMG')
      // the png behind it is what reduced motion (and a browser with no webp) shows
      expect(el.querySelector('img').getAttribute('src')).toBe(`${ART}/sub-${tier}-18.png`)
    }
  })

  test("at 0, 3, 6, 12 and 24 months: that step's art and its months in the title", () => {
    const rows = [
      [0, '000', 'heatsync plus member'],
      [3, '003', '3 months on heatsync plus'],
      [6, '006', '6 months on heatsync plus'],
      [12, '012', '1 year on heatsync plus'],
      [24, '024', '2 years on heatsync plus'],
    ]
    for (const [m, tier, title] of rows) {
      const img = pic(m).querySelector('img')
      expect(img.getAttribute('src'), `${m} months`).toBe(`${ART}/sub-${tier}-18.png`)
      expect(img.getAttribute('title'), `${m} months`).toBe(title)
      expect(img.getAttribute('aria-label')).toBe(title)
    }
  })

  test('the img: 18 square, no alt words (the meaning is in the title), square corners, no ring', () => {
    const el = pic(14)
    const img = el.querySelector('img')
    expect(img.getAttribute('alt')).toBe('')
    expect(img.getAttribute('width')).toBe('18')
    expect(img.getAttribute('height')).toBe('18')
    const style = img.getAttribute('style')
    expect(style.replace(/\s/g, '')).toContain('width:var(--hs-badge-img,18px)')
    expect(style).toContain('border-radius: 0')
    expect(style).not.toMatch(/box-shadow|outline|border:|background/)
  })

  test("the words are the site's: member, months, years and months", () => {
    const rows = [
      [0, 'heatsync plus member'],
      [1, '1 month on heatsync plus'],
      [2, '2 months on heatsync plus'],
      [7, '7 months on heatsync plus'],
      [11, '11 months on heatsync plus'],
      [12, '1 year on heatsync plus'],
      [14, '1 year 2mo on heatsync plus'],
      [24, '2 years on heatsync plus'],
      [27, '2 years 3mo on heatsync plus'],
      [120, '10 years on heatsync plus'],
      [undefined, 'heatsync plus member'],
    ]
    for (const [m, words] of rows) expect(subBadgeTitle(m), `${m}`).toBe(words)
    // and never a second set of words: the site's file (plusTenureTitle) says the same for every month
    for (let m = 0; m <= 130; m++) expect(subBadgeTitle(m), `${m}`).toBe(plusTenureTitle(m))
  })

  test("months are the site's plusTenureMonths, not a count of ours", () => {
    expect(plusTenureMonths(since(14))).toBe(14)
    expect(pic(14).querySelector('img').getAttribute('title')).toBe('1 year 2mo on heatsync plus')
    // a date from the future is no months, not a negative
    const future = buildSubBadge(new Date(Date.now() + 9 * MONTH_MS).toISOString())
    expect(future.querySelector('img').getAttribute('src')).toBe(`${ART}/sub-000-18.png`)
  })

  test('a hostile translation stays inside the title attribute when the markup is read back', () => {
    globalThis.t = () => '"><b>x</b>'
    const host = document.createElement('div')
    host.innerHTML = subBadgeHtml(since(4))
    expect(host.querySelector('b')).toBeNull()
    expect(host.querySelector('img').getAttribute('title')).toBe('"><b>x</b>')
  })
})

describe('no badge', () => {
  test('for a chatter with no plus (a lapsed member has no plus_since, the server sends it only while entitled)', () => {
    for (const none of [null, undefined, '', 0]) {
      expect(subBadgeHtml(none), String(none)).toBe('')
      expect(buildSubBadge(none), String(none)).toBeNull()
    }
  })
})

describe('the markup (the overlay) is the element (native chat)', () => {
  test('one drawing', () => {
    for (const m of [0, 12, 60, 120]) {
      const s = since(m)
      expect(subBadgeHtml(s)).toBe(buildSubBadge(s).outerHTML)
    }
    expect(subBadgeHtml(since(60))).toMatch(/^<picture class="hs-sub-badge"><source /)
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

const TITLE_KEYS_SITE = {
  mc_sub_badge_member: 'web_common_plus_member',
  mc_sub_badge_month_one: 'web_common_plus_month_one',
  mc_sub_badge_month_many: 'web_common_plus_month_many',
  mc_sub_badge_year_one: 'web_common_plus_year_one',
  mc_sub_badge_year_many: 'web_common_plus_year_many',
  mc_sub_badge_year_month_one: 'web_common_plus_year_month_one',
  mc_sub_badge_year_month_many: 'web_common_plus_year_month_many',
}
const TITLE_KEYS = Object.keys(TITLE_KEYS_SITE)
/** the site checkout next to this one, when there is one (sibling mains are on disk in dev and ci) */
const SITE = join(ROOT, '..', 'heatsync')

describe('the words are in every locale', () => {
  const dir = join(ROOT, 'src', '_locales')
  for (const loc of ['en', 'de', 'ja', 'ar', 'ru', 'zh_TW', 'tl']) {
    test(loc, () => {
      const m = JSON.parse(readFileSync(join(dir, loc, 'messages.json'), 'utf8'))
      for (const k of TITLE_KEYS) expect(m[k]?.message, k).toBeTruthy()
      expect(m.mc_sub_badge_month_many.message).toContain('$1')
      expect(m.mc_sub_badge_year_month_many.message).toMatch(/\$1.*\$2|\$2.*\$1/)
      // the same words as the site's, language for language
      const site = join(SITE, 'public', '_locales', loc, 'messages.json')
      if (existsSync(site)) {
        const sm = JSON.parse(readFileSync(site, 'utf8'))
        for (const [ek, sk] of Object.entries(TITLE_KEYS_SITE))
          expect(m[ek].message, `${loc} ${ek}`).toBe(sm[sk].message)
      }
    })
  }
})
