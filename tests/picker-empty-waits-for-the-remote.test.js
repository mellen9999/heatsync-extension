// The emote tab said "no matches" the moment a query had no local hit, while 7tv / ffz / hs were still being
// asked, then flipped when they answered: a wrong answer shown first. It says "searching..." until every enabled
// provider has answered the query (hits, none or failed), and "no matches" only after.
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const dir = join(import.meta.dir, '..', 'src', 'multichat')
const outage = readFileSync(join(dir, 'emote-outage.js'), 'utf8')
const emotes = readFileSync(join(dir, 'emotes.js'), 'utf8')

// the two helpers, run against fake picker state
const make = (enabled, done) => {
  const body = outage.slice(outage.indexOf('const mcProviderDone'))
  const run = new Function(
    't',
    `${body}\nObject.assign(mcProviderDone, ${JSON.stringify(done)})\nreturn { mcEmptyMsg, mcSearchAnswered }`,
  )
  const m = run((k) => k)
  return { ...m, enabled: new Set(enabled), msg: (q) => m.mcEmptyMsg(q, new Set(enabled)) }
}

describe('emote picker, an empty search', () => {
  test('says searching while an enabled provider has not answered', () => {
    const m = make(['7tv', 'ffz', 'hs'], { '7tv': 'abc', ffz: 'abc' })
    expect(m.msg('abc')).toBe('mc_gif_searching')
  })
  test('says no matches once every enabled provider answered, a disabled one never holds it', () => {
    const m = make(['7tv', 'ffz'], { '7tv': 'abc', ffz: 'abc' })
    expect(m.msg('abc')).toBe('common_no_matches')
  })
  test('an answer for an older query does not count', () => {
    const m = make(['7tv'], { '7tv': 'ab' })
    expect(m.msg('abc')).toBe('mc_gif_searching')
  })
  test('an answer is recorded and redraws', () => {
    const m = make(['7tv'], {})
    expect(m.mcSearchAnswered({ provider: '7tv', query: 'abc' })).toBe('abc')
    expect(m.msg('abc')).toBe('common_no_matches')
  })
  test('the picker draws through it and a reset forgets the answer', () => {
    expect(emotes).toContain(
      'renderEmoteSections(flatSection, mcEmptyMsg(query, mcPickerSources), { noHeaders: true })',
    )
    expect(emotes).toContain('mcRerenderSearch(mcSearchAnswered(ev.detail))')
    expect(emotes).toMatch(/mcProviderLastQuery\[p\] = mcProviderDone\[p\] = ''/)
  })
})
