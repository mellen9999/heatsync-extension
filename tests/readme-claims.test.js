// the README can't drift: every key, command and flag it names exists in src/ or build.js, nothing in
// it ages (versions, dates, sizes), the one number it promises is the code's, and its links resolve.
import { describe, expect, test } from 'bun:test'
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { CONFIG } from '../src/lib/config.js'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const readme = readFileSync(join(ROOT, 'README.md'), 'utf8')
// everything outside fenced code blocks: the prose a reader trusts to stay true
const prose = readme.replace(/^```[^\n]*\n[\s\S]*?^```[ \t]*$/gm, '')
const ticks = [...prose.matchAll(/`([^`\n]+)`/g)].map((m) => m[1])

function walk(dir) {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f)
    return statSync(p).isDirectory() ? walk(p) : p.endsWith('.js') ? [p] : []
  })
}
const src = walk(join(ROOT, 'src'))
  .map((p) => readFileSync(p, 'utf8').toLowerCase())
  .join('\n')
const buildJs = readFileSync(join(ROOT, 'build.js'), 'utf8')
const registry = readFileSync(join(ROOT, 'src/multichat/slash-registry.js'), 'utf8')
const scripts = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).scripts

const keyCombos = ticks.filter((t) => /^(alt|ctrl|cmd|shift)\+/i.test(t) || /^f\d{1,2}$/i.test(t))
const slashCmds = ticks.filter((t) => /^\/[a-z][a-z0-9]*$/.test(t))
const flags = [...readme.matchAll(/(?<![\w-])--[a-z][a-z-]*/g)].map((m) => m[0])
const paths = ticks
  .filter((t) => !t.startsWith('dist/'))
  .filter((t) => /^(src|docs|scripts|tests|shared)\//.test(t) || /^[\w.-]+\/?[\w./-]*\.(sh|js|ts|md|json)$/.test(t))
const runScripts = [...readme.matchAll(/bun run ([\w:.-]+)/g)].map((m) => m[1])

describe('readme claims: named things exist', () => {
  test('the extractor finds something to check', () => {
    expect(keyCombos.length).toBeGreaterThan(0)
    expect(slashCmds.length).toBeGreaterThan(0)
    expect(flags.length).toBeGreaterThan(0)
  })
  test.each(keyCombos)('key %s is bound in src/', (k) => {
    const needle = k.toLowerCase()
    const word = /^f\d+$/.test(needle) ? new RegExp(`\\b${needle}\\b`) : null
    expect(word ? word.test(src) : src.includes(needle)).toBe(true)
  })
  test.each(slashCmds)('slash command %s is in the registry', (c) => {
    const name = c.slice(1)
    const inRegistry = registry.includes(`cmd: '${name}'`) || new RegExp(`alias: \\[[^\\]]*'${name}'`).test(registry)
    expect(inRegistry).toBe(true)
  })
  test.each([...new Set(flags)])('build flag %s is read by build.js', (f) => {
    expect(buildJs.includes(`'${f}'`)).toBe(true)
  })
  test.each([...new Set(runScripts)])('bun run %s is a real script', (s) => {
    expect(s in scripts || existsSync(join(ROOT, s))).toBe(true)
  })
  test.each(paths)('path %s exists', (p) => {
    expect(existsSync(join(ROOT, p))).toBe(true)
  })
})

describe('readme claims: nothing ages', () => {
  test('no version number outside a code block', () => {
    expect(prose.match(/\b\d+\.\d+\.\d+\b/g) ?? []).toEqual([])
  })
  test('no date outside a code block', () => {
    expect(prose.match(/\b\d{4}-\d{2}-\d{2}\b/g) ?? []).toEqual([])
  })
  test('no size outside a code block', () => {
    expect(prose.match(/\b\d+(\.\d+)?\s?(kb|mb|gb|tb)\b/gi) ?? []).toEqual([])
  })
  test('the only large number is the slot promise, and it is the code constant', () => {
    const nums = (prose.match(/\b\d{1,3}(?:,\d{3})+\b|\b\d{4,}\b/g) ?? []).map((n) => Number(n.replace(/,/g, '')))
    expect(nums.length).toBeGreaterThan(0)
    for (const n of nums) expect(n).toBe(CONFIG.LIMITS.MAX_EMOTES_PER_SOURCE)
  })
})

describe('readme claims: links resolve', () => {
  const targets = [...readme.matchAll(/\]\(([^)\s]+)\)|(?:src|href)="([^"]+)"/g)]
    .map((m) => m[1] ?? m[2])
    .filter((l) => !/^([a-z]+:|#|\/\/)/i.test(l))
    .map((l) => l.split('#')[0])
    .filter(Boolean)
  test('there are relative links to check', () => expect(targets.length).toBeGreaterThan(0))
  test.each([...new Set(targets)])('%s exists', (l) => {
    expect(existsSync(join(ROOT, l))).toBe(true)
  })
})
