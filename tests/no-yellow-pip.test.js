import { expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

/**
 * No yellow pip. A small round dot is for live (red) and nothing else: a yellow one read as
 * "first time seeing someone" and said nothing. The session-first bar and the dead
 * connection dot are gone; this keeps a new one from coming back under another name.
 */

const SRC = join(import.meta.dir, '..', 'src')
const YELLOW = /var\(--hs-(?:yellow|warn|mention|gold|heat)\b|#ffff00\b|\byellow\b/i

function walk(dir, out = []) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name)
    if (e.isDirectory()) {
      if (e.name !== '_locales') walk(p, out)
    } else if (/\.(css|js)$/.test(e.name)) out.push(p)
  }
  return out
}

const files = walk(SRC).map((p) => ({ p, s: readFileSync(p, 'utf8') }))

test('the sources are really being read', () => {
  expect(files.length).toBeGreaterThan(100)
})

test('no round dot (border-radius 50%) is painted yellow, in a stylesheet or an inline style', () => {
  const bad = []
  for (const { p, s } of files) {
    // a css block, or one js line, that holds both a 50% radius and a yellow paint
    for (const m of s.matchAll(/\{[^{}]*\}/g)) {
      if (/border-radius:\s*50%/.test(m[0]) && YELLOW.test(m[0])) bad.push(`${p}: ${m[0].slice(0, 80)}`)
    }
    for (const line of s.split('\n')) {
      if (/border-radius:\s*50%/.test(line) && YELLOW.test(line)) bad.push(`${p}: ${line.trim().slice(0, 80)}`)
    }
  }
  expect(bad).toEqual([])
})

test('the dead connection dot is gone: nothing draws or styles a status dot', () => {
  for (const { p, s } of files) {
    expect(s.includes('heatsync-status-dot'), p).toBe(false)
    expect(s.includes('heatsync-connection-status'), p).toBe(false)
  }
})

test('the session-first marker is gone: no class, rule or flag names it', () => {
  for (const { p, s } of files) {
    expect(/hs-row-seen|isSeenBefore|sessionFirst|firstSeenGlow/.test(s), p).toBe(false)
  }
})
