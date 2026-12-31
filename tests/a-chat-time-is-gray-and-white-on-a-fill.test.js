import { expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

// a chat line's time reads the dim gray like the desktop app and the tui draw it; white on a row with a colour behind it
// (his call, 12-29: "gray better", then "on yellow notifs white"). no DOM here, so the cascade is resolved by hand:
// the rules that name .hs-mc-ts, by class count then source order

const STYLES = join(import.meta.dir, '..', 'src', 'multichat', 'styles')
const sheet = (f) => readFileSync(join(STYLES, f), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
const TOKENS = { '--hs-dim': '#808080', '--hs-dim-stripe': '#bcbcbc', '--hs-fg': '#ffffff' }

function stampRules() {
  const rules = []
  for (const f of readdirSync(STYLES)
    .filter((x) => x.endsWith('.css'))
    .sort()) {
    for (const m of sheet(f).matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      const color = m[2].match(/(?:^|;|\s)color:\s*var\((--[a-z-]+)\)/)
      if (!color) continue
      for (const sel of m[1].split(',').map((x) => x.trim()))
        if (/(^|\s)\.hs-mc-ts$/.test(sel)) rules.push({ sel, token: color[1], order: rules.length })
    }
  }
  return rules
}

// the colour the stamp wears inside a row that carries `classes`
function stampColor(classes) {
  const row = new Set(classes)
  let best = null
  for (const r of stampRules()) {
    const need = r.sel
      .replace(/\s*\.hs-mc-ts$/, '')
      .split('.')
      .filter(Boolean)
    if (r.sel === '.hs-mc-ts' || need.every((c) => row.has(c))) {
      const weight = r.sel.split('.').length - 1
      if (!best || weight > best.weight || (weight === best.weight && r.order > best.order)) best = { ...r, weight }
    }
  }
  return TOKENS[best.token]
}

const FILL = ['hs-filled', 'hs-row-label']
test('a plain row, a chat line or a sender-less notice, wears the dim gray', () => {
  expect(stampColor(['hs-mc-msg'])).toBe('#808080')
  expect(stampColor(['hs-mc-msg', 'hs-mc-system', 'hs-mc-notice-error'])).toBe('#808080')
  expect(stampColor(['hs-mc-stream-event'])).toBe('#808080')
})
test('a zebra stripe row wears the lighter gray that reads on the stripe', () => {
  expect(stampColor(['hs-mc-msg', 'hs-mc-zebra'])).toBe('#bcbcbc')
  expect(stampColor(['hs-feed-msg', 'hs-mc-zebra'])).toBe('#bcbcbc')
})
test('every filled row wears white: olive, purple, navy, teal, green, red, rule, a notice, a stream event', () => {
  for (const f of ['olive', 'stream', 'purple', 'navy', 'teal', 'green', 'red', 'rule']) {
    expect(stampColor(['hs-mc-msg', ...FILL, `hs-fill-${f}`])).toBe('#ffffff')
    expect(stampColor(['hs-mc-stream-event', ...FILL, `hs-fill-${f}`])).toBe('#ffffff')
    expect(stampColor(['hs-mc-msg', 'hs-mc-system', ...FILL, `hs-fill-${f}`])).toBe('#ffffff')
  }
})
test('the red mention row wears white, zebra or not', () => {
  expect(stampColor(['hs-mc-msg', 'mention', 'hs-row-mention'])).toBe('#ffffff')
  expect(stampColor(['hs-mc-msg', 'mention', 'hs-row-mention', 'hs-mc-zebra'])).toBe('#ffffff')
})
