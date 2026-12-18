import { expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

// "//x" sends the line "/x": the way to start a line with a slash (the terminal and the site do the same).
// No command word is read in it, /me included, and the refusal row for an unknown word says so.
const SRC = readFileSync(join(import.meta.dir, '..', 'src', 'multichat', 'input.js'), 'utf8')

test('two slashes drop one and skip the command block, the refusal and the /me wire form', () => {
  expect(SRC).toContain(
    "const escaped = !handoff && text.startsWith('//')\n  if (escaped) text = text.slice(1)\n  if (!handoff && !escaped && text.startsWith('/')) {",
  )
  expect(SRC).toContain('const meMatch = escaped ? null :')
  // the same lines, run: "//x" -> "/x", "//" -> "/", a retry is never escaped
  const run = (text, handoff = false) =>
    new Function(
      'text',
      'handoff',
      `const escaped = !handoff && text.startsWith('//')\nif (escaped) text = text.slice(1)\nreturn { escaped, text }`,
    )(text, handoff)
  expect(run('//x')).toEqual({ escaped: true, text: '/x' })
  expect(run('//me waves')).toEqual({ escaped: true, text: '/me waves' })
  expect(run('//')).toEqual({ escaped: true, text: '/' })
  expect(run('/x')).toEqual({ escaped: false, text: '/x' })
  expect(run('//x', true).escaped).toBe(false)
})

test('the refusal row tells about //, naming the word typed', () => {
  expect(SRC).toContain("t('mc_input_unknown_escape', [text.slice(1).split(/\\s/)[0]])")
  const word = (text) => text.slice(1).split(/\s/)[0]
  expect(word('/r/commandline hi')).toBe('r/commandline')
  expect(word('/nothere x y')).toBe('nothere')
})

test('every language has the hint, with its word in it', () => {
  const dir = join(import.meta.dir, '..', 'src', '_locales')
  const codes = readdirSync(dir)
  expect(codes.length).toBe(34)
  for (const code of codes) {
    const m = JSON.parse(readFileSync(join(dir, code, 'messages.json'), 'utf8')).mc_input_unknown_escape
    expect(m.message, code).toContain('//$WORD$')
    expect(m.placeholders.word.content, code).toBe('$1')
  }
})
