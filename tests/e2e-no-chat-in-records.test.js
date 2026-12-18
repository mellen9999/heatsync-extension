/**
 * A run's log, report and artifacts are public (a public repo). A chatter's name or a line of chat
 * never goes in them: the specs say "the chatter" and give counts, and what slips is blanked at
 * the sink (scripts/e2e/chat-scrub.ts). This reads the spec sources for the patterns that were
 * removed on 12-18, so a new spec cannot bring them back.
 */
import { describe, expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { noteChat, scrub, scrubDeep } from '../scripts/e2e/chat-scrub.ts'

const ROOT = join(import.meta.dir, '..')
const files = ['scripts/e2e', 'scripts/canary'].flatMap((d) =>
  readdirSync(join(ROOT, d))
    .filter((f) => f.endsWith('.ts'))
    .map((f) => [`${d}/${f}`, readFileSync(join(ROOT, d, f), 'utf8')]),
)

describe('what a spec may say about a chatter', () => {
  const SAYS = /\b(info|bad|badAs|ok|f\.push|seen\.push|why\.push|console\.(log|error))\(/
  const WHO = /\$\{(who|hideWho|c2?\.user|h\.user|theirs|lostBy\[0\]|who\.word|m\.header|name2)\}/

  test('no message names the chatter, quotes a line of chat or says the word', () => {
    const hits = []
    for (const [f, src] of files) {
      src.split('\n').forEach((l, i) => {
        if (SAYS.test(l) && WHO.test(l) && !/locator\(|querySelector/.test(l))
          hits.push(`${f}:${i + 1}: ${l.trim().slice(0, 120)}`)
      })
    }
    expect(hits).toEqual([])
  })

  test('a record of the panel carries the newest row as a number, never its words', () => {
    for (const [f, src] of files) {
      expect(src, f).not.toContain('lastRowText')
      expect(src, f).not.toMatch(/\b(text|sample|t): \(?r\??\.textContent[^,}]*slice\(/)
      expect(src, f).not.toMatch(/sample: .*textContent \|\| ''\)\.trim\(\)\.slice\(/)
    }
  })

  test('the verdict sinks pass what they print through the scrubber', () => {
    const lib = readFileSync(join(ROOT, 'scripts/e2e/lib.ts'), 'utf8')
    expect(lib).toMatch(/export function ok\(rawMsg: string[^)]*\) \{\n {2}const msg = scrub\(rawMsg\)/)
    expect(lib).toMatch(
      /export function bad\(rawWhat: string[^)]*\) \{\n {2}const what = scrub\(rawWhat\)\n {2}const detail = scrubDeep\(rawDetail\)/,
    )
    expect(lib).toContain('console.log(`    · ${scrub(msg)}`)')
    expect(lib).toContain('noteChat(seen)')
  })
})

describe('the net under them', () => {
  noteChat([
    ['SomeViewer99', 'buy my coins at the usual place right now friends'],
    ['kick', 'kick is the name of a site and of this chatter'],
    ['@AnotherOne_x', ''],
  ])

  test('a seen name, any case, with or without @, is blanked; a name inside a longer word is not', () => {
    expect(scrub('acting on someviewer99 now')).toBe('acting on the chatter now')
    expect(scrub('@AnotherOne_x said')).toBe('@the chatter said')
    expect(scrub('someviewer999 is another')).toBe('someviewer999 is another')
  })

  test('a stretch of a seen line is blanked, our own words are not', () => {
    // blanked a little wide on purpose: the lines are remembered in windows 4 apart
    const out = scrub('last row: "buy my coins at the usual place" ok')
    expect(out).toContain('[a row]')
    expect(out).not.toMatch(/coins|usual|place/)
    expect(scrub('chat flows, panel on screen, 40 rows')).toBe('chat flows, panel on screen, 40 rows')
  })

  test('a name that is also our word (a site, a tab) is never taken as a name', () => {
    expect(scrub('kick: the panel docks')).toBe('kick: the panel docks')
  })

  test('a finding detail is cleaned inside, keys and all, and stays valid', () => {
    const d = scrubDeep({
      rows: 3,
      who: 'SomeViewer99',
      toasts: ['hidden in this tab: someviewer99'],
      someviewer99: 1,
      n: null,
    })
    expect(d).toEqual({
      rows: 3,
      who: 'the chatter',
      toasts: ['hidden in this tab: the chatter'],
      'the chatter': 1,
      n: null,
    })
    expect(JSON.parse(JSON.stringify(d))).toEqual(d)
  })
})

describe('the net holds for short names, short lines and names seen late', () => {
  test('a 3-letter name and a 9-character line are blanked; our own short words are not', () => {
    noteChat([
      ['Bob', 'gg wp lol'],
      ['row', 'hi'],
    ])
    expect(scrub('bob said it')).toBe('the chatter said it')
    expect(scrub('then gg wp lol came in')).toBe('then [a row] came in')
    expect(scrub('GG WP LOL')).toBe('[a row]')
    expect(scrub('3 rows, the row is there')).toBe('3 rows, the row is there')
    expect(scrub('bobby and gg wp lols stay')).toBe('bobby and gg wp lols stay')
  })

  test('the report and every summary line are scrubbed when written, not only when recorded', () => {
    const lib = readFileSync(join(ROOT, 'scripts/e2e/lib.ts'), 'utf8')
    expect(lib).toContain('JSON.stringify(scrubDeep({ passes, findings, known: knownHits, ...extra })')
    const run = readFileSync(join(ROOT, 'scripts/e2e/run.ts'), 'utf8')
    expect(run).toContain('console.log(scrub(`  ✗ [${f.scenario}] ${f.what}`))')
    expect(run).toContain('summary(scrub(`- known until')
    const conf = readFileSync(join(ROOT, 'scripts/e2e/confirm-run.ts'), 'utf8')
    for (const l of conf.split('\n').filter((x) => x.includes('${f.what}'))) expect(l, l).toContain('scrub(')
  })

  test('a name seen after a check was recorded is blanked in the report written later', () => {
    const recorded = { findings: [{ scenario: 's1', what: 'late7x said hi in the room', detail: { who: 'late7x' } }] }
    noteChat([['Late7x', '']])
    const out = JSON.stringify(scrubDeep(recorded))
    expect(out).not.toContain('late7x')
    expect(out).toContain('the chatter')
  })
})

test('a note never carries the words of a pane (a pane can be a chat)', () => {
  for (const [f, src] of files) {
    expect(src, f).not.toContain('the pane said')
    expect(src, f).not.toMatch(/impSaid\.slice\(/)
    expect(src, f).not.toMatch(/paneText\([^)]*\)[^\n]*\.slice\([^)]*\)[^\n]*(rec|bad|badAs|info)\(/)
  }
})
