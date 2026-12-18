import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseAnnounceArgs } from '../src/multichat/slash-registry.js'

// "/announce blue hi" posts in blue like "/announceblue hi" (the desktop app reads it the same way); a colour
// word with nothing after it is the message. The one reading lives in the registry, shared with the site.
const SRC = readFileSync(join(import.meta.dir, '..', 'src', 'multichat', 'input.js'), 'utf8')

test('a leading colour word is the colour; alone, or not a colour, it is the message', () => {
  expect(parseAnnounceArgs('announce', 'blue hi there')).toEqual({ color: 'blue', message: 'hi there' })
  expect(parseAnnounceArgs('announce', 'PURPLE  hi')).toEqual({ color: 'purple', message: 'hi' })
  expect(parseAnnounceArgs('announce', 'blue')).toEqual({ color: 'primary', message: 'blue' })
  expect(parseAnnounceArgs('announce', 'blueberry pie')).toEqual({ color: 'primary', message: 'blueberry pie' })
  expect(parseAnnounceArgs('announce', '  ')).toEqual({ color: 'primary', message: '' })
})

test('the colour in the command word wins and its message is left whole', () => {
  expect(parseAnnounceArgs('announcegreen', 'blue hi')).toEqual({ color: 'green', message: 'blue hi' })
  expect(parseAnnounceArgs('announceblue', 'hi')).toEqual({ color: 'blue', message: 'hi' })
})

test('the composer sends the colour the reading gives, upper case, and refuses an empty message', () => {
  expect(SRC).toContain('const { color, message } = parseAnnounceArgs(cmd, rest)')
  expect(SRC).toContain('announceTwitchChat(_twitchModName, message, color.toUpperCase())')
})
