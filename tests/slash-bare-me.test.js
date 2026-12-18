import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

// a bare "/me" has no action to send: it went out as the text "/me" on every leg. Its row says usage and
// the text stays. "/me/too" is no /me either: it is an unknown command like any word that is not one.
const SRC = readFileSync(join(import.meta.dir, '..', 'src', 'multichat', 'input.js'), 'utf8')
const from = SRC.indexOf('    else if (/^\\/me\\s*$/i.test(text) ||')
const cond = SRC.slice(from + '    else if ('.length, SRC.indexOf(') {', from))
const refused = new Function('text', `return ${cond}`)

test('a bare /me is refused, with its usage line', () => {
  expect(from).toBeGreaterThan(0)
  for (const line of ['/me', '/ME', '/me   ']) expect(refused(line), line).toBe(true)
  expect(SRC).toContain("t('mc_input_usage_me')")
})

test('/me with an action goes out; /me/too and any unknown word is refused; text is text', () => {
  expect(refused('/me waves')).toBe(false)
  expect(refused('/me\nwaves')).toBe(false)
  expect(refused('/me/too')).toBe(true)
  expect(refused('/nothere x')).toBe(true)
  expect(refused('hello')).toBe(false)
  expect(refused('//x')).toBe(false)
})

test('every language has the usage line', () => {
  for (const code of ['en', 'de', 'ja', 'pt_BR', 'zh_TW']) {
    const m = JSON.parse(readFileSync(join(import.meta.dir, '..', 'src', '_locales', code, 'messages.json'), 'utf8'))
    expect(m.mc_input_usage_me.message, code).toContain('/me')
  }
})
