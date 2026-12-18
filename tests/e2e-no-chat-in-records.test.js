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
