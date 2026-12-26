/**
 * The panel is drawn as the desktop app draws chat (heatsync-chat src/ui): the system monospace face, tab
 * labels bold when unread or active and the idle gray when read, rows edge to edge (a 2px edge, 4px padding),
 * a flat input box. Each rule is read from the shipped css / source, not restated.
 */
import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { SETTINGS } from '../src/lib/settings-schema.js'
import { mainSource } from './main-src.js'

const STYLES = join(import.meta.dir, '..', 'src', 'multichat', 'styles')
const css = (f) => readFileSync(join(STYLES, f), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
const TABS = css('02-tab-bar.css')
// the declarations of the rule whose selector is exactly `selector` (comments already stripped)
const decls = (src, selector) => {
  const esc = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const m = new RegExp(`(?:^|\\n)\\s*${esc}\\s*\\{([^}]*)\\}`).exec(src)
  if (!m) throw new Error(`no rule for ${selector}`)
  return m[1]
}

// ── font ────────────────────────────────────────────────────────────────────
test('the panel draws the system monospace unless a pick says otherwise; a saved pick wins', () => {
  const def = SETTINGS.find((d) => d.key === 'fontFamily')
  expect(def.options.map((o) => o.value)).toEqual(['monospace', 'twitch', 'custom'])
  const src = mainSource()
  const start = src.indexOf('function resolveFontStack(')
  const resolve = new Function(
    'location',
    `${src.slice(start, src.indexOf('\n}\n', start) + 2)}; return resolveFontStack`,
  )({ hostname: 'www.twitch.tv' })
  expect(resolve('monospace', '')).toBe('monospace')
  expect(resolve(undefined, '')).toBe('monospace')
  expect(resolve('twitch', '')).toContain('Inter')
  expect(resolve('custom', 'My Face')).toBe("'My Face', monospace")
  expect(resolve('custom', '')).toBe('monospace')
})

// ── tabs ────────────────────────────────────────────────────────────────────
test('tab labels: unread and active are bold, a read tab keeps the idle gray at normal weight', () => {
  expect(decls(TABS, '.hs-mc-tab')).toMatch(/font-weight:\s*400\s*!important/)
  expect(decls(TABS, '.hs-mc-tab')).toMatch(/color:\s*var\(--hs-dim\)/)
  for (const sel of ['.hs-mc-tab.has-new', '.hs-mc-tab.has-mentions', '.hs-mc-tab.has-whispers', '.hs-mc-tab.has-stream-event', '.hs-mc-tab.active']) {
    expect(decls(TABS, sel)).toMatch(/font-weight:\s*700\s*!important/)
  }
  // mentions / whispers carry has-new with nothing unread: they read as read
  const quiet = TABS.slice(TABS.indexOf('.hs-mc-tab[data-tab="mentions"].has-new:not(.has-mentions)'))
  expect(quiet.slice(0, quiet.indexOf('}'))).toMatch(/font-weight:\s*400\s*!important/)
  // the selected live tab is bold as well
  expect(TABS).toMatch(/\[data-tab="live"\]\.active \{ font-weight: 700 !important; \}/)
})

test('white background and black text stay the hover and active look', () => {
  expect(decls(TABS, '.hs-mc-tab.active')).toMatch(/background:\s*var\(--hs-fg\)/)
  expect(decls(TABS, '.hs-mc-tab.active')).toMatch(/color:\s*var\(--hs-bg\)/)
})

test('a long channel name still ends in an ellipsis inside its cap', () => {
  const base = decls(TABS, '.hs-mc-tab')
  expect(base).toMatch(/max-width:\s*200px/)
  expect(base).toMatch(/overflow:\s*hidden/)
  expect(base).toMatch(/text-overflow:\s*ellipsis/)
})

// ── rows ────────────────────────────────────────────────────────────────────
test('rows run edge to edge: 6px at the left (2px edge + 4px), 4px at the right', () => {
  const slots = css('21-site-slots.css')
  expect(slots).toMatch(/#hs-mc-container \.hs-mc-msg,\s*#hs-mc-container \.hs-filled\s*\{\s*padding-inline:\s*6px 4px/)
  // the session-first bar is the same 2px edge the desktop draws
  expect(css('21-brand-rows.css')).toMatch(/\.hs-row-seen\s*\{\s*box-shadow:\s*inset 2px 0 0 var\(--brand-yellow\)/)
})

// ── input ───────────────────────────────────────────────────────────────────
test('the input box is flat: no visible frame at rest, in focus or when locked', () => {
  const input = css('11-input-composer.css')
  expect(decls(input, '#hs-mc-input')).toMatch(/border:\s*1px solid transparent/)
  expect(decls(input, '#hs-mc-input:focus')).toMatch(/border-color:\s*transparent/)
  expect(input).not.toMatch(/#hs-mc-input\.hs-mc-lock-(out|rule)\s*\{\s*border-color/)
  // a lock is still said, in the hint's colour, as the desktop says it
  expect(input).toMatch(/lock-out::placeholder \{ color: var\(--hs-red\)/)
  expect(input).toMatch(/lock-rule::placeholder \{ color: var\(--hs-yellow\)/)
  // the over-limit overlay mirrors the box glyph for glyph
  expect(decls(input, '#hs-mc-input')).toMatch(/padding:\s*5px 4px/)
  expect(decls(input, '#hs-mc-input-highlight')).toMatch(/padding:\s*5px 4px/)
})
