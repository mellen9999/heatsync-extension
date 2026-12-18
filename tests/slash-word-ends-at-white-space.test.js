import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { SLASH_LINE_RE, slashAliasMap } from '../src/multichat/slash-registry.js'

// a line that opens with a subreddit or a path is a line of chat, not a command with an argument:
// /r/commandline was /r (whisper the last person who whispered you) with "/commandline" for the text
const SRC = readFileSync(join(import.meta.dir, '..', 'src', 'multichat', 'input.js'), 'utf8')
const s = SRC.indexOf('function resolveSlashCmd(')
const body = SRC.slice(s, SRC.indexOf('\nasync function handleSlashCommand', s))
const resolve = new Function(
  'SLASH_LINE_RE',
  'SLASH_ALIASES',
  'CHAT_MODE_OFF_FORMS',
  `${body}\nreturn resolveSlashCmd`,
)(SLASH_LINE_RE, slashAliasMap('ext'), {})

test('a slash after the word ends it as text: no command runs', () => {
  for (const line of ['/r/commandline', '/op/x', '/w/e hi', '/me/too', '/re/x', '/help/me', '/?x', '/r/']) {
    expect(resolve(line), line).toBe(null)
  }
})

test('white space or the end of the line still ends the word', () => {
  expect(resolve('/r hi')).toEqual({ cmd: 'r', rest: 'hi' })
  expect(resolve('/r\nhi')).toEqual({ cmd: 'r', rest: 'hi' })
  expect(resolve('/?')).toEqual({ cmd: 'help', rest: '' })
  expect(resolve('/help')).toEqual({ cmd: 'help', rest: '' })
  expect(resolve('/W bob  hi there')).toEqual({ cmd: 'w', rest: 'bob  hi there' })
})

test('the parse in input.js reads the registry pattern, not its own', () => {
  expect(body).toContain('text.match(SLASH_LINE_RE)')
})
