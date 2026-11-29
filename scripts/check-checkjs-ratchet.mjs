#!/usr/bin/env node
/**
 * checkJs error count over ALL of src/ (tsconfig.checkjs.json), held to a
 * baseline that only falls. tsconfig.json leaves out src/multichat/ and runs
 * checkJs:false, so ~150k lines had no type signal at all; this counts what
 * tsc would say about them and refuses any rise, per top-level dir and in total.
 *
 * Fix errors, then lower scripts/checkjs-baseline.json to the printed numbers
 * in the same commit. Never raise it.
 *
 *   node scripts/check-checkjs-ratchet.mjs          gate
 *   node scripts/check-checkjs-ratchet.mjs --write  rewrite the baseline (only ever lower)
 */
import { spawnSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'

// a stale generated d.ts hides new "cannot find name" errors, so it fails first
const gen = spawnSync('node', ['scripts/gen-bundle-globals.mjs', '--check'], { encoding: 'utf8' })
if (gen.status !== 0) {
  console.error(gen.stderr || gen.stdout)
  process.exit(1)
}

const BASELINE = 'scripts/checkjs-baseline.json'
// tsc recurses per nesting level; node's default stack overflows on the big multichat files
const r = spawnSync('node', ['--stack-size=8000', '--max-old-space-size=6144', 'node_modules/typescript/lib/tsc.js', '-p', 'tsconfig.checkjs.json', '--pretty', 'false'], {
  encoding: 'utf8',
  maxBuffer: 256 * 1024 * 1024,
})
const out = `${r.stdout ?? ''}${r.stderr ?? ''}`
if (/Maximum call stack size exceeded/.test(out)) {
  console.error('checkjs ratchet: tsc crashed (stack overflow) — the count is not real')
  process.exit(2)
}
const errors = out.split('\n').filter((l) => /^\S.*: error TS\d+:/.test(l))
if (r.status !== 0 && errors.length === 0) {
  console.error(out.slice(0, 4000))
  console.error('checkjs ratchet: tsc failed without an error line — treat as red')
  process.exit(2)
}
const dirs = {}
for (const l of errors) {
  const d = /^src\/([^/]+)\//.exec(l)?.[1] ?? 'other'
  dirs[d] = (dirs[d] ?? 0) + 1
}
const now = { total: errors.length, dirs: Object.fromEntries(Object.entries(dirs).sort(([a], [b]) => a.localeCompare(b))) }

const base = JSON.parse(readFileSync(BASELINE, 'utf8'))
if (process.argv.includes('--write')) {
  if (now.total > base.total) {
    console.error(`checkjs ratchet: ${now.total} is above baseline ${base.total} — refusing to raise it`)
    process.exit(1)
  }
  writeFileSync(BASELINE, `${JSON.stringify(now, null, 2)}\n`)
  console.log(`checkjs ratchet: baseline written, ${now.total}`)
  process.exit(0)
}

const rose = []
if (now.total > base.total) rose.push(`total ${base.total} -> ${now.total}`)
for (const d of new Set([...Object.keys(base.dirs), ...Object.keys(now.dirs)])) {
  const a = base.dirs[d] ?? 0
  const b = now.dirs[d] ?? 0
  if (b > a) rose.push(`${d} ${a} -> ${b}`)
}
if (rose.length) {
  console.error(errors.slice(-40).join('\n'))
  console.error(`\ncheckjs ratchet: errors ROSE (${rose.join(', ')}). fix the new ones (last 40 listed above); never raise the baseline`)
  process.exit(1)
}
const fell = now.total < base.total || Object.keys(now.dirs).some((d) => now.dirs[d] < (base.dirs[d] ?? 0))
if (fell) console.log(`checkjs ratchet: ${now.total} errors (baseline ${base.total}) — lower the baseline to ${now.total}: node scripts/check-checkjs-ratchet.mjs --write`)
else console.log(`checkjs ratchet: ${now.total} errors, at baseline ✓`)
