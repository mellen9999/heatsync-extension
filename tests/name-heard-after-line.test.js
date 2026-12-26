/**
 * A bare name in a line is a mention once the person has been HEARD (highlightMentionsInHtml), and a line's
 * html is drawn once and kept. A line drawn before its named chatter first spoke kept the name as plain white
 * text for good. addUsername now notes a first-heard name; after the burst settles every drawn line that
 * carries it as a word is cleared and redrawn in place (reprocessEmoteTextInPlace with just those lines).
 *
 * Runs the real addUsername + noteChatterHeard (main-state.js) and redrawLinesNaming (main-tabs.js).
 */
import { expect, test } from 'bun:test'
import { mainSource } from './main-src.js'

const SRC = mainSource()
function fn(name) {
  const start = SRC.indexOf(`function ${name}(`)
  if (start === -1) throw new Error(`"${name}" not found`)
  return SRC.slice(start, SRC.indexOf('\n}\n', start) + 2)
}
const between = (a, b) => SRC.slice(SRC.indexOf(a), SRC.indexOf(b, SRC.indexOf(a)))

function rig() {
  const timers = []
  const redrawn = []
  const mk = (text, html = '<span>x</span>') => ({ text, _renderedHtml: html })
  const lines = [mk('ennortix hi'), mk('hello there'), mk('rusticatedcharm what u making'), mk('ennortix', null)]
  const body = `
    const usernameCache = new Set()
    const USERNAME_CACHE_MAX = 5000
    const BARE_MENTION_STOPWORDS = new Set(['what', 'chat'])
    ${between('const _heardNames = new Set()', '// Username → color map')}
    ${fn('addUsername')}
    ${between('const _NAME_WORD_RE', '// First-emote-load handler')}
    return { addUsername }
  `
  const run = new Function(
    '_ucDisplay',
    'cleanup',
    'irc',
    'kickChat',
    'mentionsBuffer',
    'document',
    'reprocessEmoteTextInPlace',
    body,
  )(
    new Map(),
    { setPageTimeout: (f, ms) => timers.push([f, ms]) },
    { channels: new Map([['c', 1]]), getMessages: () => lines },
    null,
    [],
    { getElementById: () => null },
    (only) => redrawn.push(only),
  )
  return { ...run, timers, redrawn, lines }
}

test('a line naming a chatter who has just first spoken is cleared and redrawn in place', () => {
  const r = rig()
  r.addUsername('Ennortix')
  r.addUsername('RusticatedCharm')
  expect(r.timers.length).toBe(1) // one timer for the burst
  r.timers[0][0]()
  expect(r.redrawn.length).toBe(1)
  const only = r.redrawn[0]
  expect(only.has(r.lines[0])).toBe(true)
  expect(only.has(r.lines[2])).toBe(true)
  expect(r.lines[0]._renderedHtml).toBe(null)
  expect(r.lines[2]._renderedHtml).toBe(null)
  // a line that names nobody new keeps what it drew
  expect(only.has(r.lines[1])).toBe(false)
  expect(r.lines[1]._renderedHtml).not.toBe(null)
})

test('a name already known, or an everyday word, redraws nothing', () => {
  const r = rig()
  r.addUsername('Ennortix')
  r.timers[0][0]()
  r.redrawn.length = 0
  r.timers.length = 0
  r.addUsername('ennortix') // same chatter again
  r.addUsername('what') // an account called what: the word is never a mention
  expect(r.timers.length).toBe(0)
})

test('a burst of new names waits out its tail (600ms) and is one pass', () => {
  const r = rig()
  for (const n of ['alpha1', 'beta22', 'gamma3']) r.addUsername(n)
  expect(r.timers.length).toBe(1)
  expect(r.timers[0][1]).toBe(600)
})
