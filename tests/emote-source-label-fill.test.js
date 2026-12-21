import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

/**
 * Every provider label on the emote tooltip is a SOLID plate in the provider's colour with black text that
 * reads (4.5:1), square, and the same box as the outlined one it replaced (the 1px border is the plate's own
 * colour). The colours are tokens, so this resolves them from the token files and measures what the css says.
 */
const STYLES = join(import.meta.dir, '..', 'src', 'multichat', 'styles')
const css = readFileSync(join(STYLES, '10-emotes.css'), 'utf8')
const tokens = ['00-slots.css', '00-palette.css', '01-brand-tokens.css']
  .map((f) => readFileSync(join(STYLES, f), 'utf8'))
  .join('\n')

const hexOf = (name, seen = new Set()) => {
  if (seen.has(name)) throw new Error(`token loop at ${name}`)
  seen.add(name)
  const m = new RegExp(`--${name}:\\s*([^;]+);`).exec(tokens)
  if (!m) throw new Error(`token --${name} is not defined`)
  const v = m[1].trim()
  const ref = /^var\(--([a-z0-9-]+)\)/.exec(v)
  if (ref) return hexOf(ref[1], seen)
  const hex = /^#([0-9a-f]{6})\b/i.exec(v)
  if (!hex) throw new Error(`--${name} is not a plain hex: ${v}`)
  return `#${hex[1].toLowerCase()}`
}
const lum = (hex) => {
  const c = [1, 3, 5]
    .map((i) => Number.parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]
}
const contrast = (a, b) => {
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p)
  return (x + 0.05) / (y + 0.05)
}
const rule = (provider) => {
  const m = new RegExp(`#hs-emote-tooltip \\.tooltip-source\\.src-${provider}(?:,[^{]*)?\\s*\\{([^}]*)\\}`).exec(css)
  if (!m) throw new Error(`no .tooltip-source.src-${provider} rule`)
  return m[1]
}
const tok = (v) => /var\(--([a-z0-9-]+)\)/.exec(v ?? '')?.[1] ?? ''

const PALETTE = new Set(['#000000', '#ff0000', '#00ff00', '#ffff00', '#8888ff', '#ff00ff', '#00ffff', '#ffffff'])
const BRAND = { heatsync: '#ff8700', twitch: '#c8a8ff' }
const PROVIDERS = ['heatsync', 'twitch', '7tv', 'bttv', 'ffz', 'kick', 'youtube', 'emoji']

describe('provider labels on the emote tooltip are solid plates', () => {
  for (const p of PROVIDERS) {
    describe(p, () => {
      const body = rule(p)
      const bg = tok(/background:\s*([^;]+);/.exec(body)?.[1])
      const fg = tok(/(?:^|;|\s)color:\s*([^;]+);/.exec(body)?.[1])
      const border = /border:\s*1px solid\s*([^;]+);/.exec(body)?.[1]
      test('is filled with its colour; the outline is that same colour so the box does not change', () => {
        expect(bg).not.toBe('')
        expect(tok(border)).toBe(bg)
        expect(bg).not.toBe('hs-bg')
        expect(body).not.toMatch(/border-radius/)
      })
      test('reads at 4.5:1 or better: black text, from the token values', () => {
        expect(fg).toBe('hs-bg')
        expect(contrast(hexOf(bg), hexOf(fg))).toBeGreaterThanOrEqual(4.5)
      })
      test('wears a palette colour, or its one brand exception', () => {
        const fill = hexOf(bg)
        if (BRAND[p]) expect(fill).toBe(BRAND[p])
        else expect(PALETTE.has(fill)).toBe(true)
      })
    })
  }
  test('no two providers share a colour', () => {
    const colours = PROVIDERS.map((p) => hexOf(tok(/background:\s*([^;]+);/.exec(rule(p))[1])))
    expect(new Set(colours).size).toBe(PROVIDERS.length)
  })
  test('a twitch sub label is the same plate; the base label is square', () => {
    expect(css).toMatch(/\.tooltip-source\.sub \{ background: var\(--hs-plat-twitch\)/)
    const base = /#hs-emote-tooltip \.tooltip-source \{([^}]*)\}/.exec(css)[1]
    expect(base).toMatch(/border-radius:\s*0/)
  })
})
