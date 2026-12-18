import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseTimeoutArgs, timeoutSecFor } from '../src/multichat/slash-registry.js'

// "/timeout bob 2m" was ten minutes with the reason "2m": a length reads 90, 90s, 10m, 2h, 1d, 1w, and one
// that does not read is refused with the usage line, never guessed
const SRC = readFileSync(join(import.meta.dir, '..', 'src', 'multichat', 'input.js'), 'utf8')
const from = SRC.indexOf("if (cmd === 'timeout') {")
const block = SRC.slice(SRC.indexOf('\n', from) + 1, SRC.indexOf('const r = _hasTk', from))
const run = new Function(
  'rest',
  '_twitchModName',
  '_kickModSlug',
  'parseTimeoutArgs',
  'timeoutSecFor',
  'showToast',
  't',
  `${block}\nreturn { target, reason, sec }`,
)

const go = (rest, twitch = 'chan', kick = null) => {
  const toasts = []
  const out = run(
    rest,
    twitch,
    kick,
    parseTimeoutArgs,
    timeoutSecFor,
    (m) => toasts.push(m),
    (k) => k,
  )
  return { out, toasts }
}

test('a length word is the length, the rest is the reason', () => {
  expect(go('bob 2m').out).toEqual({ target: 'bob', reason: undefined, sec: 120 })
  expect(go('@Bob 1h spamming a lot').out).toEqual({ target: 'Bob', reason: 'spamming a lot', sec: 3600 })
  expect(go('bob 90s').out.sec).toBe(90)
  expect(go('bob 45').out.sec).toBe(45)
  expect(go('bob 1w').out.sec).toBe(604800)
})

test('no length: ten minutes, and the words are the reason', () => {
  expect(go('bob').out).toEqual({ target: 'bob', reason: undefined, sec: 600 })
  expect(go('bob spamming links').out).toEqual({ target: 'bob', reason: 'spamming links', sec: 600 })
})

test('a length that does not read is refused with the usage line', () => {
  for (const rest of ['bob 10x', 'bob 1.5h', 'bob 0', 'bob 0m', 'bob 5mins', '']) {
    const { out, toasts } = go(rest)
    expect(out, rest).toBe(true)
    expect(toasts, rest).toEqual(['mc_input_usage_timeout'])
  }
})

test("each platform's own limits: twitch two weeks; kick whole minutes, a minute to a week", () => {
  expect(go('bob 4w').out.sec).toBe(1209600)
  // a kick-only tab passes what was typed: the kick leg clamps (and says so), see kick-leg-timeout-is-kicks-own-length
  expect(go('bob 90s', null, 'chan').out.sec).toBe(90)
  expect(go('bob 5s', null, 'chan').out.sec).toBe(5)
  expect(go('bob 2w', null, 'chan').out.sec).toBe(1209600)
  expect(timeoutSecFor('kick', 90)).toBe(120)
  expect(timeoutSecFor('kick', 5)).toBe(60)
  expect(timeoutSecFor('kick', 1209600)).toBe(604800)
})
