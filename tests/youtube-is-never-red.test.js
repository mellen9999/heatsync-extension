import { describe, expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { HS_PLAT_COLORS, platformMark } from '../src/lib/palette.js'

/**
 * Youtube is named in plain white text, never in youtube red.
 *
 * Google's api services review (2026-12-04, III.F.2) allows only the official
 * unmodified youtube icon: a homemade red [Y] or a red youtube chip is a
 * branding violation. Twitch and kick keep their colours. This pins every place
 * the extension paints youtube so a red one cannot come back.
 */

const ROOT = join(import.meta.dir, '..')
const STYLES = join(ROOT, 'src', 'multichat', 'styles')
const REDS = /^(#f00|#ff0000|red|#e62117|#cc0000|var\(--hs-danger\)|var\(--hs-red\))$/i

describe('youtube is never red', () => {
  test('the [Y] mark, both spellings of the js colour, and the css token are plain white', () => {
    expect(platformMark('youtube').color).toBe('#ffffff')
    expect(platformMark('yt').color).toBe('#ffffff')
    expect(HS_PLAT_COLORS.yt).toBe('#ffffff')
    expect(HS_PLAT_COLORS.youtube).toBe('#ffffff')
    const css = readFileSync(join(STYLES, '00-palette.css'), 'utf8')
    expect(
      css
        .match(/--hs-plat-youtube:\s*([^;]+);/)?.[1]
        .trim()
        .toLowerCase(),
    ).toBe('var(--hs-fg)') // the fg slot: white in heatsync, whatever the theme's text colour is otherwise
    // twitch and kick keep theirs
    expect(HS_PLAT_COLORS.twitch).toBe('#c8a8ff')
    expect(HS_PLAT_COLORS.kick).toBe('#00ff00')
  })

  test('no rule that names youtube paints it red', () => {
    const offenders = []
    const plat =
      readFileSync(join(STYLES, '00-palette.css'), 'utf8')
        .match(/--hs-plat-youtube:\s*([^;]+);/)?.[1]
        .trim() || ''
    for (const f of readdirSync(STYLES).filter((x) => x.endsWith('.css'))) {
      const css = readFileSync(join(STYLES, f), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
      for (const m of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
        const sel = m[1].trim()
        // a youtube PLATFORM label: -youtube / -yt on a mark, tag, chip, badge, button or tone.
        // event-yt-* banners (superchat kinds) and body/layout hooks (hs-platform-yt, hs-yt-*) are not marks.
        if (!/(youtube|[-_]yt\b|data-tone="yt")/i.test(sel)) continue
        if (/event-yt-|hs-platform-yt|#hs-yt-|hs-yt-|yt-thumb/.test(sel)) continue
        for (const d of m[2].split(';')) {
          const [prop, ...rest] = d.split(':')
          if (!/^\s*(color|background|background-color|border|border-color|outline|fill)\s*$/i.test(prop || ''))
            continue
          const val = rest
            .join(':')
            .replace(/!important/i, '')
            .trim()
          const tok = val.match(/(#[0-9a-f]{3,8}|var\(--[a-z-]+\)|\bred\b)/i)?.[1] || ''
          const resolved = tok === 'var(--hs-plat-youtube)' ? plat : tok
          if (REDS.test(resolved) || /#f00\b|#ff0000/i.test(val))
            offenders.push(`${f}: ${sel} { ${prop.trim()}: ${val} }`)
        }
      }
    }
    expect(offenders).toEqual([])
  })

  test('the card nav tone for youtube is white', () => {
    const card = readFileSync(join(STYLES, '20-card.css'), 'utf8')
    expect(card).toContain('.hs-card-nav-cell[data-tone="yt"] { color: #ffffff; }')
  })

  test('a youtube chat line carries no red default name colour', () => {
    const ws = readFileSync(join(ROOT, 'src/background/05-ws.js'), 'utf8')
    const ky = readFileSync(join(ROOT, 'src/background/10-kick-yt.js'), 'utf8')
    expect(ws).not.toMatch(/ytMsg\.color \|\| '#ff0000'/)
    expect(ky).not.toMatch(/base\.color = '#ff0000'/)
    const hm = readFileSync(join(ROOT, 'src/background/07-handle-message.js'), 'utf8')
    expect(hm).not.toMatch(/accent: '#ff0000', \/\/ doctrine: --hs-plat-youtube/)
  })
})
